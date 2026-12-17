import { describe, expect, it } from 'vitest';

import {
  assertConnectedDatabase,
  databaseNameFrom,
  PROJECT_DATABASE_NAME,
  planRaceRun,
  RACE_DATABASE_NAME,
  RACE_DB_REQUIRED,
} from '../../../../scripts/lib/race-database.js';

/**
 * The gate's own behaviour, as a pure unit test.
 *
 * No database is contacted and no fixture is created: every case passes an `env` object
 * explicitly, so this suite runs in an ordinary `npm test` on a machine with no PostgreSQL
 * at all. That is the point — the thing being tested is a decision about a *string*, and it
 * should be provable without the resource the decision is about.
 *
 * Passing `env` explicitly is not by itself proof that the gate *reads* it. The last group
 * here closes that gap by setting an ambient `DATABASE_URL` to a valid disposable name and
 * calling `planRaceRun({})`, which must still refuse.
 */

const TEMP_NAME = 'topos_race_9d4ded05';
const TEMP_URL = `postgresql://user:pw@localhost:5432/${TEMP_NAME}`;

describe('databaseNameFrom reads the name and nothing else', () => {
  it('extracts the database from a connection string', () => {
    expect(databaseNameFrom(TEMP_URL)).toBe(TEMP_NAME);
  });

  it('ignores query parameters', () => {
    expect(databaseNameFrom(`${TEMP_URL}?schema=public&sslmode=require`)).toBe(
      TEMP_NAME,
    );
  });

  it('answers null for anything that is not a connection string', () => {
    for (const value of [undefined, null, '', 42, {}, 'not a url', '://']) {
      expect(databaseNameFrom(value), JSON.stringify(value)).toBeNull();
    }
  });

  it('answers null for a URL with no database path', () => {
    expect(databaseNameFrom('postgresql://localhost:5432')).toBeNull();
    expect(databaseNameFrom('postgresql://localhost:5432/')).toBeNull();
  });
});

describe('the accepted name is strict', () => {
  it("accepts exactly the runner's scheme", () => {
    expect(RACE_DATABASE_NAME.test('topos_race_9d4ded05')).toBe(true);
    expect(RACE_DATABASE_NAME.test('topos_race_00000000')).toBe(true);
    expect(RACE_DATABASE_NAME.test('topos_race_abcdef12')).toBe(true);
  });

  it('rejects anything that only resembles it', () => {
    const nearMisses = [
      'topos_race_9D4DED05', // uppercase hex
      'topos_race_9d4ded0', // seven characters
      'topos_race_9d4ded055', // nine characters
      'topos_race_9d4ded0g', // not hex
      'topos_race_', // no suffix
      'topos_race', // no underscore
      'topos_race_9d4ded05_extra', // trailing text
      'x_topos_race_9d4ded05', // leading text
      'topos_race_9d4ded05 ',
      'public',
      'postgres',
    ];

    for (const name of nearMisses) {
      expect(RACE_DATABASE_NAME.test(name), name).toBe(false);
    }
  });

  it('reads the name only from a PostgreSQL connection string', () => {
    /*
     * The pattern alone would accept a URL whose *path* ends in a disposable-looking name while
     * being no database at all. That is not a confinement hole — every writer additionally
     * requires `current_database()` to match — but it would let `TOPOS_RACE_DB_REQUIRED=1` be
     * satisfied by a scheme that cannot connect, turning a configuration mistake into a
     * confusing driver error.
     */
    const wrongSchemes = [
      'file:///topos_race_c0de0001',
      'http://localhost:5432/topos_race_c0de0001',
      'https://localhost/topos_race_c0de0001',
      'mysql://user:pw@localhost:3306/topos_race_c0de0001',
      'redis://localhost:6379/topos_race_c0de0001',
    ];

    for (const url of wrongSchemes) {
      expect(databaseNameFrom(url), url).toBeNull();
    }

    // The two schemes that do reach PostgreSQL are both read.
    expect(
      databaseNameFrom('postgresql://u:p@h:5432/topos_race_c0de0001'),
    ).toBe('topos_race_c0de0001');
    expect(databaseNameFrom('postgres://u:p@h:5432/topos_race_c0de0001')).toBe(
      'topos_race_c0de0001',
    );
  });

  it('reads the path, never the query string', () => {
    /*
     * The gate compares `url.pathname`, so a query parameter cannot rename the target it
     * accepts. That is only safe because the driver agrees: `pg-connection-string` copies the
     * query parameters into its config and then assigns `config.database` from the pathname
     * unconditionally, so `?dbname=` cannot redirect the connection either. Verified against
     * the installed `pg` / `pg-connection-string`; `assertConnectedDatabase` remains the
     * backstop, since it asks the server rather than a string.
     */
    expect(
      databaseNameFrom(
        'postgresql://u:p@h:5432/topos_race_c0de0001?dbname=ofppt-issam',
      ),
    ).toBe('topos_race_c0de0001');
    expect(
      databaseNameFrom(
        'postgresql://u:p@h:5432/topos_race_c0de0001?database=ofppt-issam',
      ),
    ).toBe('topos_race_c0de0001');
    expect(
      databaseNameFrom(
        'postgresql://u:p@h:5432/topos_race_c0de0001?schema=public&sslmode=require',
      ),
    ).toBe('topos_race_c0de0001');
  });

  it('fails closed on every form that only nearly names the database', () => {
    // Each of these resolves to something the anchored pattern rejects, so the gate refuses
    // rather than guessing. Percent-encoding is the interesting one: `pathname` keeps it
    // encoded, so `%35` for the final `5` never becomes a match.
    const rejected = [
      'postgresql://u:p@h:5432/topos_race_c0de0001/',
      'postgresql://u:p@h:5432/topos_race_c0de0001/extra',
      'postgresql://u:p@h:5432//topos_race_c0de0001',
      'postgresql://u:p@h:5432/topos_race_c0de000%31',
      'postgresql://u:p@h:5432/public',
    ];

    for (const url of rejected) {
      expect(databaseNameFrom(url), url).not.toBe('topos_race_c0de0001');
    }
  });
});

describe('an ordinary run skips rather than fails', () => {
  it('skips when there is no DATABASE_URL', () => {
    const plan = planRaceRun({});

    expect(plan.run).toBe(false);
    expect(plan.required).toBe(false);
    expect(plan.reason).toMatch(/absent/);
  });

  it('skips when DATABASE_URL points at the project database', () => {
    // The developer's `.env`, which is the case that made this gate necessary: the old
    // `skipIf(!dbUp)` probe saw a reachable server and ran the suites against it.
    const plan = planRaceRun({
      DATABASE_URL: `postgresql://postgres:pw@localhost:5432/${PROJECT_DATABASE_NAME}`,
    });

    expect(plan.run).toBe(false);
    expect(plan.reason).toContain(PROJECT_DATABASE_NAME);
  });

  it('skips when DATABASE_URL points at some other database', () => {
    const plan = planRaceRun({
      DATABASE_URL: 'postgresql://postgres:pw@localhost:5432/test',
    });

    expect(plan.run).toBe(false);
    expect(plan.reason).toContain('test');
  });

  it('skips when DATABASE_URL names no database', () => {
    const plan = planRaceRun({ DATABASE_URL: 'postgresql://localhost:5432' });

    expect(plan.run).toBe(false);
    expect(plan.reason).toMatch(/absent/);
  });

  it('does not fail the run for a name it refuses', () => {
    // The whole point of conditioning the throw on the mode: an ordinary `npm test` on a
    // developer machine must not break because their `.env` names the project database.
    expect(() =>
      planRaceRun({
        DATABASE_URL: `postgresql://postgres:pw@localhost:5432/${PROJECT_DATABASE_NAME}`,
      }),
    ).not.toThrow();
  });

  it('ignores an opt-in value other than "1"', () => {
    for (const value of ['0', 'true', 'yes', '', undefined]) {
      const plan = planRaceRun({
        [RACE_DB_REQUIRED]: value,
        DATABASE_URL: `postgresql://postgres:pw@localhost:5432/${PROJECT_DATABASE_NAME}`,
      });

      expect(plan.run, String(value)).toBe(false);
    }
  });
});

describe('an explicit opt-in must run or fail', () => {
  const required = (env) => () =>
    planRaceRun({ [RACE_DB_REQUIRED]: '1', ...env });

  it('fails when DATABASE_URL is missing', () => {
    expect(required({})).toThrow(/requires these suites to run/);
  });

  it('fails when DATABASE_URL is empty', () => {
    expect(required({ DATABASE_URL: '' })).toThrow(
      /absent, empty, or not a connection string/,
    );
  });

  it('fails when DATABASE_URL is not a connection string at all', () => {
    // Genuinely unparseable, so this reaches the `catch` in `databaseNameFrom`. The obvious
    // candidate — `'localhost:5432/ofppt-issam'` — does NOT test this branch: `new URL`
    // accepts it and reads `localhost:` as the scheme, so it lands on the name mismatch
    // instead, and a bare `toThrow()` would pass either way.
    for (const value of ['not a url', '://', 'postgresql://']) {
      expect(required({ DATABASE_URL: value }), value).toThrow(
        /absent, empty, or not a connection string/,
      );
    }
  });

  it('fails when the URL names no database', () => {
    for (const value of [
      'postgresql://localhost:5432',
      'postgresql://localhost:5432/',
    ]) {
      expect(required({ DATABASE_URL: value }), value).toThrow(
        /absent, empty, or not a connection string/,
      );
    }
  });

  it('fails when the name does not match the pattern', () => {
    for (const name of [
      'test',
      'topos_race_9D4DED05',
      'topos_race_9d4ded0',
      '',
    ]) {
      expect(
        required({ DATABASE_URL: `postgresql://u:p@localhost:5432/${name}` }),
        name,
      ).toThrow();
    }
  });

  it('fails on the project database, by name', () => {
    expect(
      required({
        DATABASE_URL: `postgresql://u:p@localhost:5432/${PROJECT_DATABASE_NAME}`,
      }),
    ).toThrow(new RegExp(PROJECT_DATABASE_NAME));
  });

  it('names the flag in the message, so the reader knows what to change', () => {
    expect(required({})).toThrow(new RegExp(RACE_DB_REQUIRED));
  });
});

describe('a failure never repeats the connection string', () => {
  const SECRET = 'sup3r-s3cret-pw';
  const HOST = 'private-host.internal';

  const messages = () => {
    const collected = [];
    try {
      planRaceRun({
        [RACE_DB_REQUIRED]: '1',
        DATABASE_URL: `postgresql://appuser:${SECRET}@${HOST}:5432/${PROJECT_DATABASE_NAME}`,
      });
    } catch (error) {
      collected.push(error.message);
    }
    try {
      planRaceRun({
        [RACE_DB_REQUIRED]: '1',
        DATABASE_URL: `postgresql://appuser:${SECRET}@${HOST}:5432/not_disposable`,
      });
    } catch (error) {
      collected.push(error.message);
    }
    return collected;
  };

  it('produced a message to inspect', () => {
    // A guard on the guard: if neither call threw, the assertions below would pass while
    // proving nothing.
    expect(messages()).toHaveLength(2);
  });

  it('omits the password', () => {
    for (const message of messages()) {
      expect(message).not.toContain(SECRET);
      expect(message).not.toContain('appuser');
    }
  });

  it('omits the host', () => {
    for (const message of messages()) {
      expect(message).not.toContain(HOST);
    }
  });

  it('says so, rather than leaving the omission unexplained', () => {
    for (const message of messages()) {
      expect(message).toMatch(/connection string is deliberately not included/);
    }
  });
});

describe('a valid temporary database is accepted in both modes', () => {
  it('runs with the flag set', () => {
    const plan = planRaceRun({
      [RACE_DB_REQUIRED]: '1',
      DATABASE_URL: TEMP_URL,
    });

    expect(plan).toEqual({
      run: true,
      required: true,
      name: TEMP_NAME,
      reason: null,
    });
  });

  it('runs without the flag too, so a developer can point at their own database', () => {
    const plan = planRaceRun({ DATABASE_URL: TEMP_URL });

    expect(plan.run).toBe(true);
    expect(plan.name).toBe(TEMP_NAME);
  });
});

describe('the server is asked to confirm the name before any fixture', () => {
  it('accepts the matching disposable database', () => {
    expect(() => assertConnectedDatabase(TEMP_NAME, TEMP_NAME)).not.toThrow();
  });

  it('refuses when the server reports a different database', () => {
    expect(() =>
      assertConnectedDatabase(TEMP_NAME, 'topos_race_deadbeef'),
    ).toThrow(/configuration named/);
  });

  it('refuses when the server reports a non-disposable database', () => {
    // The connection string said one thing; the server is the authority. This is the case a
    // name check alone cannot catch.
    for (const actual of [PROJECT_DATABASE_NAME, 'test', 'postgres']) {
      expect(() => assertConnectedDatabase(TEMP_NAME, actual), actual).toThrow(
        /not a disposable/,
      );
    }
  });

  it('refuses when the server reports nothing usable', () => {
    for (const actual of [undefined, null, '', 42]) {
      expect(
        () => assertConnectedDatabase(TEMP_NAME, actual),
        String(actual),
      ).toThrow(/not a disposable/);
    }
  });

  it("says no fixture was written, because that is the reader's next question", () => {
    expect(() =>
      assertConnectedDatabase(TEMP_NAME, PROJECT_DATABASE_NAME),
    ).toThrow(/No fixture has been written/);
  });
});

describe('the gate reads the environment it is given, not the ambient one', () => {
  it('refuses an empty argument even when process.env holds a valid target', () => {
    // The distinguishing case. Every other test in this file passes `env` explicitly, which a
    // gate that ignored its argument and read `process.env` would also satisfy on a machine
    // whose `.env` names a non-disposable database. Here the ambient value is one the gate
    // would accept, so only an implementation that honours the argument answers `run: false`.
    const saved = process.env.DATABASE_URL;
    process.env.DATABASE_URL = TEMP_URL;

    try {
      expect(planRaceRun({}).run).toBe(false);
      // The ambient value is genuinely acceptable, so the case above is not passing by
      // accident.
      expect(planRaceRun().run).toBe(true);
    } finally {
      if (saved === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = saved;
    }
  });
});
