import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { configDefaults, defineConfig } from 'vitest/config';

/**
 * A throwaway directory for the logger's file transports, one per run.
 *
 * Never `logs/`: that directory holds real incident evidence, and the suites that
 * import the application stack would otherwise append fixture data to it.
 */
const TEST_LOG_DIR = mkdtempSync(join(tmpdir(), 'topos-test-logs-'));

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.js'],
    /**
     * CI split for the one destructive suite.
     *
     * `src/__tests__/a1h-role-seed.test.js` spawns the role-seed CLI against a live
     * database and can DELETE users, audit rows and refresh tokens
     * (`:204-206`, `:292-296`, `:409`, `:448`, `:555-556`). It must not share a
     * database with the rest of the suite, so the main Redis-mode job sets
     * `VITEST_EXCLUDE_A1H=1` and the file runs in its own job against its own
     * freshly provisioned database, where `A1H_DISPOSABLE_DB=1` is scoped to that
     * single invocation.
     *
     * `configDefaults.exclude` is spread first on purpose: a bare `exclude` would
     * REPLACE Vitest's defaults and send the runner scanning `node_modules`.
     *
     * Unset locally, so a developer's `npm test` still includes the file — and its
     * destructive case stays skipped there, because the flag is never set outside
     * that one CI invocation.
     */
    exclude: [
      ...configDefaults.exclude,
      ...(process.env.VITEST_EXCLUDE_A1H === '1'
        ? ['src/__tests__/a1h-role-seed.test.js']
        : []),
    ],
    fileParallelism: false,
    hookTimeout: 30000,
    // Three suites import the real `src/index.js` (`integration`,
    // `passkey-integration`, `redis-recovery-app`), and `index.js:58` calls
    // `Sentry.init` at module load - outside the `NODE_ENV !== 'test'` guard that
    // stops the port bind. `Sentry.init({ dsn: process.env.SENTRY_DSN || '' })`
    // therefore picked up whatever `.env` supplied, and a 5xx raised inside a
    // test would have been delivered to the real project.
    //
    // An empty DSN is the SDK's own off switch: with no DSN it creates no
    // transport (`@sentry/core` `client.js:100-105`), and both `_isEnabled()`
    // (`:492`, needs a transport) and `sendEnvelope` (`:406`) are false - so this
    // disables delivery without touching any application code or mocking the SDK.
    //
    // Tests only. `vitest.config.js` is not loaded by `dev`/`start`/`start:prod`,
    // and `dotenv` does not overwrite an existing key (`dotenv/lib/main.js:383`),
    // so this value survives `core/config/index.js:9`'s `dotenv.config()`.
    env: {
      SENTRY_DSN: '',
      // 91 of 130 test files import the application stack without mocking the
      // logger, so one full run appended ~680 KB of fixture data to the real
      // `logs/` — including a synthetic `postgresql://user:pass@host` emitted by a
      // redaction test. Point the file transports at a per-run temporary directory
      // instead. `LOG_DIR` is unset in production, where the path is exactly what it
      // was, and the transports stay real so a transport failure still surfaces here.
      LOG_DIR: TEST_LOG_DIR,
      // Pinned empty so a developer's `.env` cannot decide whether the suites run the
      // adapter directly or under the job-object supervisor. The dispatch tests that
      // care pass `env` explicitly; this only stops the ambient value from changing
      // what the default path does. `dotenv` does not overwrite an existing key, so
      // this wins over `.env`.
      PACKET_TRACER_SUPERVISE_ADAPTER: '',
    },
    // Phase 5.4: the DB-backed suites spawn `seed-roles.js` / `assign-role.js`
    // as child processes and each such test takes ~11.5s. Without an explicit
    // value the Vitest 5000ms default applied, so those suites failed with
    // "Test timed out in 5000ms" unless every caller passed --testTimeout by
    // hand. 60000 is the value ARCHITECTURE.md section 6 already mandates.
    testTimeout: 60000,
    server: {
      deps: {
        fallbackCJS: true,
      },
    },
  },
});
