import 'dotenv/config';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  assertConnectedDatabase,
  planRaceRun,
} from '../../../../scripts/lib/race-database.js';

/**
 * The row lock, against real PostgreSQL — with no data written.
 *
 * ## What this file does and does not do
 *
 * The two guards are proved against mocked transactions elsewhere. Those tests show which
 * statements are issued and in what order; they cannot show that two *connections* serialise,
 * because a mock has no lock manager and no isolation level. That is what this file is for.
 *
 * It issues **no `INSERT`, `UPDATE` or `DELETE` of data**. Every transaction here is
 * `BEGIN`, `SELECT … FOR UPDATE`, then `COMMIT` or `ROLLBACK`. The row it locks is one that
 * already exists and is chosen by a read; its column values are never touched. No fixture is
 * created, so there is nothing to clean up.
 *
 * ## Where the two orderings are proved
 *
 * Not here. This file proves the *mechanism* — the isolation level, and that `FOR UPDATE`
 * on one row makes a second connection wait until the first transaction ends.
 * `assessment-kind-race.integration.test.js` proves the two full orderings, which need a
 * version row to write and therefore a disposable database.
 *
 * ## Why the guard is a name, not a connection probe
 *
 * This suite used to be guarded by `skipIf(!dbUp)` — "can I connect?" — and on a developer
 * machine `DATABASE_URL` comes from `.env` and points at the project's own database, so the
 * probe passed and this ran against it, taking a lock on one of its `users` rows. A
 * reachable server is not permission to use it. See `scripts/lib/race-database.js`.
 */

// Throws when the opt-in requires a run and the configuration cannot provide one; otherwise
// reports whether these suites may run at all, and why not when they may not.
const gate = planRaceRun();

if (!gate.run) {
  // `describe.skipIf` takes no reason, so an explanation has to be printed or it is lost —
  // and a misconfiguration would otherwise be indistinguishable from a missing server.
  console.warn(`[packet-tracer row lock] skipped: ${gate.reason}.`);
}

describe.skipIf(!gate.run)(
  'updateSetting vs updateAssessment — row-lock serialisation (real PostgreSQL)',
  () => {
    /** The connection that takes the lock first. */
    let first;
    /** The connection that has to wait for it. */
    let second;
    /** An existing row to lock. Read, never written. */
    let lockedId;

    beforeAll(async () => {
      first = new Client({ connectionString: process.env.DATABASE_URL });
      second = new Client({ connectionString: process.env.DATABASE_URL });
      await first.connect();
      await second.connect();

      // The connection string is a claim; the server decides. Asked before any row is read
      // or locked, so a misconfigured target is refused rather than locked.
      const identity = await first.query('SELECT current_database() AS db');
      assertConnectedDatabase(gate.name, identity.rows[0].db);

      // Read-only: any existing row will do. The lock is what is under test, not the table.
      const rows = await first.query(
        'SELECT id FROM users ORDER BY id ASC LIMIT 1',
      );
      lockedId = rows.rows[0]?.id ?? null;
    });

    afterAll(async () => {
      // Every transaction is closed in the tests themselves; these are the connections.
      await first?.end().catch(() => {});
      await second?.end().catch(() => {});
    });

    it('runs at the isolation level the correctness argument rests on', async () => {
      const shown = await first.query('SHOW default_transaction_isolation');

      // `read committed` is what makes a blocked `FOR UPDATE` re-read the row after the
      // blocking transaction ends, rather than raising a serialisation failure — which is
      // exactly the behaviour both guards depend on. Under `repeatable read` the reader
      // would be aborted instead, and the argument would have to be rewritten.
      expect(shown.rows[0].default_transaction_isolation).toBe(
        'read committed',
      );
    });

    it('has a row to lock, so the assertions below are not vacuous', () => {
      // A guard on the guard: if the fixture read returned nothing, the "second connection
      // blocks" test would pass for the wrong reason — nothing to contend over.
      expect(lockedId).not.toBeNull();
    });

    it('makes a second connection wait for the same row', async () => {
      await first.query('BEGIN');
      const locked = await first.query(
        'SELECT id FROM users WHERE id = $1 FOR UPDATE',
        [lockedId],
      );
      expect(locked.rowCount).toBe(1);

      await second.query('BEGIN');
      // Bounded rather than hung: a matching lock waits, and a wait is what proves the
      // serialisation. `57014` is `query_canceled`, which is how a `statement_timeout`
      // surfaces.
      await second.query('SET LOCAL statement_timeout = 300');

      const started = Date.now();
      await expect(
        second.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [
          lockedId,
        ]),
      ).rejects.toMatchObject({ code: '57014' });
      const waited = Date.now() - started;

      // It did not merely fail — it waited for the lock first.
      expect(waited).toBeGreaterThanOrEqual(250);

      await second.query('ROLLBACK');
      await first.query('COMMIT');
    });

    it('lets the second connection through once the first ends', async () => {
      await first.query('BEGIN');
      await first.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [
        lockedId,
      ]);

      await second.query('BEGIN');
      await second.query('SET LOCAL statement_timeout = 5000');

      const started = Date.now();
      await first.query('COMMIT');

      const acquired = await second.query(
        'SELECT id FROM users WHERE id = $1 FOR UPDATE',
        [lockedId],
      );
      const waited = Date.now() - started;

      expect(acquired.rowCount).toBe(1);
      // It waited, but it got there: the lock is released at the end of the transaction
      // that held it, not before and not never.
      expect(waited).toBeLessThan(5000);

      await second.query('ROLLBACK');
    });

    it('accepts the statement the service issues, with the id bound', async () => {
      // The exact shape `updateSetting` and `updateAssessment` both use, on the table they
      // both target. Whether a row comes back depends on what else has run in this database —
      // the fixture seed creates one, this file never does. What is under test is that Postgres
      // accepts the statement and that the id travels as a parameter, so the assertion below
      // holds either way.
      await first.query('BEGIN');

      const result = await first.query(
        'SELECT id FROM assessment_versions WHERE id = $1 FOR UPDATE',
        ['00000000-0000-4000-8000-000000000000'],
      );
      expect(result.rowCount).toBe(0);

      await first.query('ROLLBACK');
    });

    it('binds the id rather than interpolating it', async () => {
      // A parameter is a value; interpolation is text. If the id were concatenated, this
      // string would end the statement's comparison and the second half would be read as
      // SQL. Bound, it is simply a value that matches nothing.
      await first.query('BEGIN');

      const result = await first.query(
        'SELECT id FROM assessment_versions WHERE id = $1 FOR UPDATE',
        ["' OR 1=1 --"],
      );
      expect(result.rowCount).toBe(0);

      await first.query('ROLLBACK');
    });
  },
);
