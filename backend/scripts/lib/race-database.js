/**
 * The gate in front of the real-PostgreSQL integration suites, and the seed they depend on.
 *
 * ## Why this lives under `scripts/lib/`
 *
 * Two callers need it and they live in different trees: the two integration suites under
 * `src/modules/packet-tracer/__tests__/`, and `scripts/seed-race-fixture.mjs`, which
 * provisions the row the lock suite locks. A production-adjacent script importing from a
 * `__tests__` directory would be the wrong direction, so the shared module sits beside
 * `scripts/lib/bootstrap-cli.js` — the repository's existing home for a helper that more than
 * one entry point uses.
 *
 * ## The problem this exists for
 *
 * `vitest.config.js` collects `src/**\/*.test.js`, so a file named `*.integration.test.js`
 * runs during an ordinary `npm test`. Both suites here need a real server, and both were
 * guarded by a probe that only asked *whether the database answers* — `describe.skipIf(!dbUp)`.
 * On a developer machine `DATABASE_URL` comes from `.env` and answers perfectly well, so the
 * probe passed and those suites ran **against the project's own database**.
 *
 * Their `skipIf` was therefore the wrong question. "Can I connect?" is not "may I touch
 * this?" — and a suite that quietly skips is, in CI, indistinguishable from one that passed.
 * Both halves matter: a run that cannot connect must not be reported as green when the test
 * was explicitly required, and a run that *can* connect must not be allowed to treat the
 * project's data as a sandbox.
 *
 * ## The two modes
 *
 * **Unset (the default).** The suites skip. `npm test` stays usable with no integration
 * database, and each suite prints this module's `reason` as a warning — `describe.skipIf`
 * takes no reason parameter, so a `console.warn` is the only way the explanation survives
 * into the output.
 *
 * **`TOPOS_RACE_DB_REQUIRED=1`.** The suites must run. If the configuration is missing,
 * unparseable, or points anywhere but a disposable database, this module **throws** — the test
 * file fails to load, which is loud in a way a skip is not. The `race-integration` CI job sets
 * this, which is what makes a skipped suite fail the build there instead of passing quietly.
 *
 * ## Who creates a database matching the pattern
 *
 * The `race-integration` job in `.github/workflows/ci.yml`: it declares a PostgreSQL service
 * named `topos_race_c0de0001`, applies `prisma migrate deploy` to it, seeds one fixture row,
 * and runs the two suites against it. Locally, an operator does the same by hand — nothing in
 * this repository provisions one on a developer machine, and the pattern is the contract both
 * paths are held to.
 *
 * ## What is never a valid target
 *
 * `topos_race_<8 hex>` is the only name the gate accepts, and it is applied in both modes — so
 * no value of `TOPOS_RACE_DB_REQUIRED` can make the project's own database pass. That is
 * checked again against the server's own `current_database()` before any fixture is written,
 * because a connection string is a claim and the server is the authority.
 */

/**
 * The naming scheme a database must match to be treated as disposable.
 *
 * Eight lowercase hex characters after `topos_race_`, and nothing else. Deliberately stricter
 * than it needs to be: a name that merely *resembles* a disposable one is refused rather than
 * guessed at, so an operator who mistypes lands on a refusal instead of on a live database.
 */
export const RACE_DATABASE_NAME = /^topos_race_[0-9a-f]{8}$/;

/** The project's own database. Never a valid target, in any mode. */
export const PROJECT_DATABASE_NAME = 'ofppt-issam';

/** Set to `1` to require the integration suites rather than skip them. */
export const RACE_DB_REQUIRED = 'TOPOS_RACE_DB_REQUIRED';

/**
 * The schemes that actually reach a PostgreSQL server.
 *
 * Checked because the name pattern alone would accept a `file://` or `http://` URL whose path
 * happens to end in a disposable-looking name — which satisfies `TOPOS_RACE_DB_REQUIRED=1`
 * while being no database at all, turning a configuration mistake into a confusing connect
 * failure. It is not a safety boundary (the identity check below is), just an early, honest
 * refusal.
 */
const POSTGRES_PROTOCOLS = new Set(['postgres:', 'postgresql:']);

/**
 * The database a connection string names, or `null`.
 *
 * Returns the **name only**. The URL is never returned, echoed, or included in a message: it
 * carries a password, and an error report is the last place that should appear.
 *
 * @param {unknown} connectionString
 * @returns {string|null}
 */
export function databaseNameFrom(connectionString) {
  if (typeof connectionString !== 'string' || connectionString.length === 0) {
    return null;
  }

  try {
    const url = new URL(connectionString);

    if (!POSTGRES_PROTOCOLS.has(url.protocol)) return null;

    const name = url.pathname.replace(/^\//, '');
    return name.length > 0 ? name : null;
  } catch {
    // Not a URL, or not one. The reason is reported as "absent or unparseable" without
    // repeating it.
    return null;
  }
}

/**
 * Whether the integration suites should run, and why not when they should not.
 *
 * @param {Record<string, string|undefined>} [env]
 * @returns {{run: boolean, required: boolean, name: string|null, reason: string|null}}
 * @throws {Error} when the mode is required and the configuration is not usable
 */
export function planRaceRun(env = process.env) {
  const required = env[RACE_DB_REQUIRED] === '1';
  const name = databaseNameFrom(env.DATABASE_URL);

  if (name !== null && RACE_DATABASE_NAME.test(name)) {
    return { run: true, required, name, reason: null };
  }

  const reason =
    name === null
      ? 'DATABASE_URL is absent, empty, or not a connection string'
      : name === PROJECT_DATABASE_NAME
        ? `DATABASE_URL points at the project database "${PROJECT_DATABASE_NAME}", which must never be used as a test target`
        : `DATABASE_URL points at "${name}", which is not a disposable "topos_race_" database`;

  /*
   * Failing loudly is conditioned on the mode, deliberately.
   *
   * A developer's `.env` points `DATABASE_URL` at the project database, so throwing on that
   * name unconditionally would make every ordinary `npm test` fail at load. The rule the guard
   * has to keep is that a non-disposable database never *runs* the suites — and a skip is not a
   * run. `run: false` below is what enforces it; each suite prints `reason`, so the skip says
   * which database was refused rather than looking like a missing server.
   */
  if (required) {
    throw new Error(
      [
        `${RACE_DB_REQUIRED}=1 requires these suites to run, but ${reason}.`,
        'Point DATABASE_URL at a database named topos_race_<8 hex characters>, or unset ' +
          'the flag to skip them.',
        'The connection string is deliberately not included in this message.',
      ].join(' '),
    );
  }

  return { run: false, required, name: null, reason };
}

/**
 * Confirms the server agrees with the connection string, before any fixture exists.
 *
 * The gate reads a URL; this reads the server. They are different authorities, and the second
 * one is the one that decides where a write would land — so a name that satisfies the pattern
 * but does not match what `current_database()` reports is treated as a failure rather than
 * trusted.
 *
 * @param {string} expected the name the gate accepted
 * @param {unknown} actual what `current_database()` returned
 * @throws {Error} when the two disagree, or the actual name is not disposable
 */
export function assertConnectedDatabase(expected, actual) {
  if (typeof actual !== 'string' || !RACE_DATABASE_NAME.test(actual)) {
    throw new Error(
      `Refusing to run: expected to be connected to "${expected}", but the server reports ` +
        `current_database() = ${JSON.stringify(actual)}, which is not a disposable ` +
        'topos_race_ database. No fixture has been written.',
    );
  }

  if (actual !== expected) {
    throw new Error(
      `Refusing to run: the configuration named "${expected}" but the connection reports ` +
        `"${actual}". No fixture has been written.`,
    );
  }
}
