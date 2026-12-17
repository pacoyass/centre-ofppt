import { describe, expect, it, vi } from 'vitest';

import {
  FIXTURE_USER,
  seedRaceFixture,
} from '../../scripts/seed-race-fixture.mjs';

/**
 * The race database's fixture seed.
 *
 * ## Why a seed exists at all
 *
 * `packet-tracer-lock.integration.test.js` locks one existing row and fails when the table is
 * empty, so a freshly migrated database cannot run it. One user row is the minimum that makes
 * the suite meaningful, and it is created here rather than inside the suite so the fixture is
 * deterministic, auditable, and — crucially — **owned by exactly one module**.
 *
 * ## The property that matters most
 *
 * The seed refuses any database that is not disposable, and it refuses it **before the first
 * write**. The gate it shares with the suites is the same code, so a seed run against the
 * project's database fails the same way a suite run does. Every test below passes a fake
 * client, so this suite contacts no database and can run in an ordinary `npm test`.
 *
 * ## Why nothing is cleaned up
 *
 * The database itself is the unit of teardown: CI drops the whole service at the end of the
 * job. A seed that also deleted rows would be a second, weaker guarantee — and the one that
 * can go wrong, because a deletion predicate assembled at runtime is how a test removes
 * records it did not create.
 */

const TEMP_NAME = 'topos_race_c0de0001';
const TEMP_URL = `postgresql://user:pw@localhost:5432/${TEMP_NAME}`;

/**
 * A `pg`-client stand-in.
 *
 * Answers the identity probe and the insert, and records every statement so a test can assert
 * what was and was not issued.
 */
function fakeClient({ currentDatabase = TEMP_NAME, inserted = 1 } = {}) {
  const calls = [];

  const query = vi.fn(async (text, params) => {
    calls.push({ text, params });

    if (/current_database\(\)/i.test(text)) {
      return { rows: [{ db: currentDatabase }], rowCount: 1 };
    }

    if (/insert into users/i.test(text)) {
      return { rows: [], rowCount: inserted };
    }

    throw new Error(`the seed issued an unexpected statement: ${text}`);
  });

  return { calls, query };
}

const inserts = (client) =>
  client.calls.filter((call) => /insert into users/i.test(call.text));

describe('the fixture is deterministic', () => {
  it('has a hard-coded id and email', () => {
    // Hard-coded rather than generated: the lock suite needs the row to be there, and a
    // random id would make "is this row ours?" a question about a value nobody recorded.
    expect(FIXTURE_USER.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(FIXTURE_USER.email).toMatch(/@test\.invalid$/);
  });

  it('uses a reserved domain, so the row cannot collide with a real account', () => {
    expect(FIXTURE_USER.email.endsWith('@test.invalid')).toBe(true);
  });
});

describe('it refuses any database that is not disposable', () => {
  const refuses = (env) => seedRaceFixture({ client: fakeClient(), env });

  it('refuses when DATABASE_URL is absent', async () => {
    await expect(refuses({})).rejects.toThrow(
      /absent, empty, or not a connection string/,
    );
  });

  it('refuses an empty DATABASE_URL', async () => {
    await expect(refuses({ DATABASE_URL: '' })).rejects.toThrow();
  });

  it('refuses an unparseable DATABASE_URL', async () => {
    await expect(refuses({ DATABASE_URL: 'not a url' })).rejects.toThrow();
  });

  it('refuses a name that does not match the pattern', async () => {
    for (const name of [
      'topos_ci_disposable',
      'test',
      'topos_race_C0DE0001',
      'topos_race_c0de000',
      'topos_race_c0de00012',
      'topos_race_c0de000g',
    ]) {
      await expect(
        refuses({ DATABASE_URL: `postgresql://u:p@localhost:5432/${name}` }),
        name,
      ).rejects.toThrow();
    }
  });

  it('refuses the project database by name', async () => {
    await expect(
      refuses({ DATABASE_URL: 'postgresql://u:p@localhost:5432/ofppt-issam' }),
    ).rejects.toThrow(/ofppt-issam/);
  });

  it('refuses before it opens a connection', async () => {
    const client = fakeClient();

    await expect(
      seedRaceFixture({
        client,
        env: { DATABASE_URL: 'postgresql://u:p@localhost:5432/test' },
      }),
    ).rejects.toThrow();

    // The gate is consulted first, so a refused configuration issues no statement at all —
    // not even the identity probe.
    expect(client.calls).toEqual([]);
  });
});

describe('it confirms the connection before it writes', () => {
  it('asks the server which database it is on', async () => {
    const client = fakeClient();

    await seedRaceFixture({ client, env: { DATABASE_URL: TEMP_URL } });

    expect(client.calls[0].text).toMatch(/current_database\(\)/i);
  });

  it('refuses when the server reports a different disposable database', async () => {
    // The connection string is a claim; the server decides. A name that satisfies the pattern
    // but lands somewhere else must not be seeded.
    const client = fakeClient({ currentDatabase: 'topos_race_deadbeef' });

    await expect(
      seedRaceFixture({ client, env: { DATABASE_URL: TEMP_URL } }),
    ).rejects.toThrow(/configuration named/);
  });

  it('refuses when the server reports a non-disposable database', async () => {
    for (const actual of [
      'ofppt-issam',
      'topos_ci_disposable',
      'postgres',
      'test',
    ]) {
      const client = fakeClient({ currentDatabase: actual });

      await expect(
        seedRaceFixture({ client, env: { DATABASE_URL: TEMP_URL } }),
        actual,
      ).rejects.toThrow(/not a disposable/);
    }
  });

  it('issues no INSERT when the identity check failed', async () => {
    const client = fakeClient({ currentDatabase: 'ofppt-issam' });

    await expect(
      seedRaceFixture({ client, env: { DATABASE_URL: TEMP_URL } }),
    ).rejects.toThrow();

    expect(inserts(client)).toEqual([]);
  });
});

describe('it inserts exactly one row, idempotently', () => {
  it('inserts once and reports that it created the row', async () => {
    const client = fakeClient();

    const result = await seedRaceFixture({
      client,
      env: { DATABASE_URL: TEMP_URL },
    });

    expect(result).toEqual({ created: true });
    expect(inserts(client)).toHaveLength(1);
  });

  it('binds the id and the email rather than interpolating them', async () => {
    const client = fakeClient();

    await seedRaceFixture({ client, env: { DATABASE_URL: TEMP_URL } });

    const statement = inserts(client)[0];
    expect(statement.text).not.toContain(FIXTURE_USER.email);
    expect(statement.params).toContain(FIXTURE_USER.id);
    expect(statement.params).toContain(FIXTURE_USER.email);
  });

  it('names every NOT NULL column that has no database default', async () => {
    /*
     * `users."updatedAt"` is the only NOT NULL column on the table without a DEFAULT
     * (`migrations/20261113120404_new_migrations/migration.sql`), and Prisma's `@updatedAt` is
     * applied by the *client*. Every other writer goes through `prisma.user.create` and never
     * notices; a raw INSERT that omits the column fails with SQLSTATE 23502.
     *
     * This assertion exists because the first version of the seed omitted it, and the fake
     * client below — which pattern-matches statements and returns a canned `rowCount` — happily
     * reported success. A stub cannot see a NOT NULL constraint, so the column list has to be
     * asserted directly.
     */
    const client = fakeClient();

    await seedRaceFixture({ client, env: { DATABASE_URL: TEMP_URL } });

    const statement = inserts(client)[0];
    expect(statement.text).toMatch(/"updatedAt"/);
    expect(statement.text).toMatch(/now\(\)/i);
  });

  it('does nothing on a second run, so a re-run cannot duplicate the row', async () => {
    // `ON CONFLICT ... DO NOTHING` reporting zero rows affected is what makes the seed safe
    // to run twice — which matters because the lock suite asserts against a single row.
    const client = fakeClient({ inserted: 0 });

    const result = await seedRaceFixture({
      client,
      env: { DATABASE_URL: TEMP_URL },
    });

    expect(result).toEqual({ created: false });
  });

  it('lets the database resolve the conflict, rather than pre-reading', async () => {
    const client = fakeClient();

    await seedRaceFixture({ client, env: { DATABASE_URL: TEMP_URL } });

    // A "select then insert" would be a second statement whose result the seed has to trust.
    // Untargeted `DO NOTHING` also covers the id, which a targeted `(email)` clause would not:
    // a row already holding the fixture id under another email would raise 23505 instead of
    // no-opping. The unique indexes are the authority either way.
    expect(inserts(client)[0].text).toMatch(/on conflict do nothing/i);
  });
});

describe('it never prints a connection string', () => {
  const SECRET = 'sup3r-s3cret';
  const HOST = 'private-host.internal';
  const URL_WITH_SECRET = `postgresql://appuser:${SECRET}@${HOST}:5432/ofppt-issam`;

  const messages = async () => {
    const collected = [];

    // The refusal path that carries a connection string: the gate names the database and
    // never the URL it read it from.
    try {
      await seedRaceFixture({
        client: fakeClient(),
        env: { DATABASE_URL: URL_WITH_SECRET },
      });
    } catch (error) {
      collected.push(error.message);
    }

    // The identity-mismatch path. Its actual value is a database name — the safe thing to
    // print — so the case uses a name rather than the host.
    try {
      await seedRaceFixture({
        client: fakeClient({ currentDatabase: 'topos_ci_disposable' }),
        env: { DATABASE_URL: TEMP_URL },
      });
    } catch (error) {
      collected.push(error.message);
    }

    return collected;
  };

  it('produced messages to inspect', async () => {
    // A guard on the guard: with no messages the assertions below would pass vacuously.
    expect(await messages()).toHaveLength(2);
  });

  it('omits the password, the user and the host', async () => {
    for (const message of await messages()) {
      expect(message).not.toContain(SECRET);
      expect(message).not.toContain('appuser');
      expect(message).not.toContain(HOST);
    }
  });
});
