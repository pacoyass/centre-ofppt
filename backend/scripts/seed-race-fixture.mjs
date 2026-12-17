/**
 * `scripts/seed-race-fixture.mjs` — the one row the lock integration suite needs.
 *
 * ## Why a seed exists at all
 *
 * `packet-tracer-lock.integration.test.js` takes `SELECT … FOR UPDATE` on one existing row and
 * fails outright when the table is empty, so a freshly migrated database cannot run it. One
 * `users` row is the minimum that makes the suite meaningful. It is created here rather than
 * inside the suite so the fixture is deterministic, auditable, and owned by exactly one module.
 *
 * ## Why the identity is checked before the insert
 *
 * A connection string is a claim; the server is the authority. The gate validates the *name* in
 * `DATABASE_URL`, and then this script asks the connection what it is actually on — so a
 * `DATABASE_URL` that satisfies the pattern but lands elsewhere is refused **before** the first
 * write, not after it.
 *
 * ## Why there is no teardown
 *
 * The database is the unit of cleanup: the CI job's PostgreSQL service is dropped with the
 * runner, and a local operator drops the database itself. A seed that also deleted rows would
 * be a second, weaker guarantee — and the dangerous one, because a deletion predicate assembled
 * at runtime is how a test removes records it did not create. Nothing here deletes anything.
 *
 * ## Usage
 *
 *     DATABASE_URL=postgresql://…/topos_race_c0de0001 node scripts/seed-race-fixture.mjs
 *
 * Exits non-zero and prints a reason (never the connection string) when the target is not a
 * disposable database.
 */

import { pathToFileURL } from 'node:url';

import 'dotenv/config';
import pg from 'pg';

import { assertConnectedDatabase, planRaceRun } from './lib/race-database.js';

/**
 * The fixture row.
 *
 * Both fields are hard-coded, and the email is on the reserved `test.invalid` domain — which is
 * what keeps the row from colliding with a real account and lets an operator recognise it on
 * sight. The id is fixed rather than generated so "is this row ours?" is answerable from the
 * file instead of from a value nobody recorded.
 */
export const FIXTURE_USER = Object.freeze({
  id: '00000000-0000-4000-8000-0000000000fa',
  email: 'race-lock-fixture@test.invalid',
});

/**
 * Creates the fixture row, if it is not already there.
 *
 * @param {object} params
 * @param {{query: (text: string, params?: unknown[]) => Promise<{rows: object[], rowCount: number}>}} params.client
 * @param {Record<string, string|undefined>} [params.env]
 * @returns {Promise<{created: boolean}>} `true` when this call inserted the row
 * @throws {Error} when the configured database is not a disposable one
 */
export async function seedRaceFixture({ client, env = process.env }) {
  /*
   * The gate first, before the client is used at all.
   *
   * `planRaceRun` throws on its own when the required flag is set and the configuration is
   * unusable. This branch covers the other direction — no flag, still not disposable — because
   * a seed has no legitimate reason to run anywhere else, flag or no flag.
   */
  const plan = planRaceRun(env);

  if (!plan.run) {
    throw new Error(
      `Refusing to seed: ${plan.reason}. This fixture belongs in a disposable ` +
        'topos_race_ database. The connection string is deliberately not included in ' +
        'this message.',
    );
  }

  // The server's own answer, not the string's claim. Throws on a mismatch, and it throws
  // before the insert below — so a misconfigured target is refused with nothing written.
  const identity = await client.query('SELECT current_database() AS db');
  assertConnectedDatabase(plan.name, identity.rows?.[0]?.db);

  /*
   * `ON CONFLICT … DO NOTHING` rather than a read followed by a write.
   *
   * The unique index on `email` is the authority, so a second run reports `rowCount: 0`
   * instead of duplicating the row — and the seed stays safe to re-run, which matters because
   * the lock suite asserts against a single row. The values travel as bind parameters; nothing
   * is interpolated into the statement.
   *
   * ## Why `"updatedAt"` is named explicitly
   *
   * It is the **only** NOT NULL column on `users` with no database default
   * (`migrations/20261113120404_new_migrations/migration.sql`: every other one carries
   * `DEFAULT …`, and `"updatedAt" TIMESTAMP(3) NOT NULL` does not). Prisma's `@updatedAt` is
   * applied by the *client*, so every other writer in this repository goes through
   * `prisma.user.create` and never notices. Raw SQL does, and omitting the column fails the
   * insert with SQLSTATE `23502` — a failure that would have landed on the first CI run of
   * this job and stopped it before either suite executed.
   */
  const inserted = await client.query(
    `INSERT INTO users (id, email, "updatedAt")
          VALUES ($1, $2, NOW())
     ON CONFLICT DO NOTHING`,
    [FIXTURE_USER.id, FIXTURE_USER.email],
  );

  return { created: inserted.rowCount === 1 };
}

/** Runs the seed against `DATABASE_URL` when this file is executed rather than imported. */
async function main() {
  /*
   * The gate runs **before** a client is constructed, so a `DATABASE_URL` naming anything but a
   * disposable database never reaches `pg` at all. `seedRaceFixture` checks again for library
   * callers — that check is the one the tests exercise — but by then a connection would already
   * exist, and opening an authenticated session against the project's database is exactly what
   * this refuses to do.
   */
  const plan = planRaceRun();

  if (!plan.run) {
    throw new Error(
      `Refusing to seed: ${plan.reason}. No connection was opened. The connection ` +
        'string is deliberately not included in this message.',
    );
  }

  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });

  try {
    await client.connect();
    const { created } = await seedRaceFixture({ client });

    // Reports the outcome, never the connection string.
    console.log(
      created
        ? `Seeded the race fixture (${FIXTURE_USER.email}).`
        : `The race fixture already exists (${FIXTURE_USER.email}).`,
    );
  } finally {
    await client.end().catch(() => {});
  }
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error) => {
    /*
     * A driver error's `code`, but never its `message`.
     *
     * `pg` produces text like `connect ECONNREFUSED 10.0.0.5:5432` or `password authentication
     * failed for user "svc_race"` — a host and a role, in a world-readable CI log. It never
     * echoes a password, but the contract this file states is narrower than that, so the
     * message is dropped on the one path where it could carry either. The code is kept because
     * it is what an operator acts on (`23502`, `28P01`, `ECONNREFUSED`).
     *
     * Our own refusals carry no `code`; their message names a database and never a URL, so it
     * is printed in full.
     */
    const detail = error.code
      ? ` (${error.code}) — see the seed's source for what this code means`
      : `: ${error.message}`;

    console.error(`[seed-race-fixture] FAILED${detail}`);
    process.exitCode = 1;
  });
}
