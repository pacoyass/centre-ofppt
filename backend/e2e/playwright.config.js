import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright configuration for the E2E journeys.
 *
 * ## The default target is the ISOLATED stack, not the dev server
 *
 * `E2E_FRONTEND_ORIGIN` defaults to the isolated production-build instance on
 * `127.0.0.1:3401`. That default is deliberate and safety-critical: these journeys
 * write real rows (accounts, classes, assessments, submissions, appeals, blacklist
 * entries), so a default that silently pointed at the development stack would write
 * to development data. Pointed at an absent isolated stack they fail loudly instead.
 *
 * `E2E_BACKEND_ORIGIN` (default `http://127.0.0.1:5401`) is read by
 * `helpers/api.js` and `fixtures/degraded-api.mjs`, so one pair of variables covers
 * every journey and helper.
 *
 * ## Requirements to run the suite
 *
 * - a disposable PostgreSQL bound to loopback with no persistent storage, with the
 *   migrations applied and the role catalogue seeded;
 * - a Redis if the journey needs queue mode (none currently do);
 * - the API on `E2E_BACKEND_ORIGIN` with `ENABLE_TEST_ROUTES=true` (journeys 01-06
 *   use `/api/auth/test/*` to seed fixtures and read verification tokens);
 * - a **production build** of the frontend (`NEXT_DIST_DIR=.next-e2e` + `next start`)
 *   on `E2E_FRONTEND_ORIGIN`. `next dev` on this machine does not hydrate, so React
 *   handlers never attach and typing/autosave stay untested.
 */
export default defineConfig({
  testDir: './journeys',
  timeout: 60000,
  expect: { timeout: 10000 },
  fullyParallel: false,
  retries: 1,
  workers: 1,
  // `npm run test:e2e` uses these reporters, so the HTML report is written on every
  // real run. The output folder is deliberately `../playwright-report` (the backend
  // root): a relative path is resolved against THIS config's directory, and
  // `'playwright-report'` therefore landed a generated ~565 KB bundle of embedded
  // JavaScript inside `e2e/`, which `npm run lint:e2e` then tried to lint — turning a
  // green lint into a flood of diagnostics about minified vendor code. Generated
  // artifacts must not live in the linted tree.
  reporter: [['html', { outputFolder: '../playwright-report' }], ['list']],
  use: {
    baseURL: process.env.E2E_FRONTEND_ORIGIN || 'http://127.0.0.1:3401',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
