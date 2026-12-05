import { request } from '@playwright/test';

/**
 * Shared HTTP helpers for the journeys — fixtures only, never a UI shortcut.
 *
 * ## Origins come from the environment, and default to the isolated stack
 *
 * Both defaults point at the disposable loopback environment (`:5401` API, `:3401`
 * frontend) for the same reason as `playwright.config.js`: every helper here can
 * write to the database it talks to, so a default aimed at the development stack
 * would be a way to write development data by accident. One pair of variables
 * (`E2E_BACKEND_ORIGIN`, `E2E_FRONTEND_ORIGIN`) configures the whole suite.
 *
 * ## What these helpers are allowed to do
 *
 * `seedTestData`, `cleanupTestData` and `getBackendToken` call the **test-only**
 * `/api/auth/test/*` routes, which exist only when `ENABLE_TEST_ROUTES=true` and
 * `NODE_ENV !== 'production'`. They create the deterministic fixture accounts and
 * read the verification/reset tokens a browser journey cannot otherwise obtain.
 *
 * `loginViaApi` exists for *fixture setup* (creating scaffolding as the shared
 * teacher account). It is not a substitute for a browser sign-in: every journey that
 * asserts authenticated UI must drive the real login form, and none of these helpers
 * may be used to inject a session into a browser context.
 */

const BACKEND = process.env.E2E_BACKEND_ORIGIN || 'http://127.0.0.1:5401';

/** Exported so a spec can assert against the same origin the helpers use. */
export const FRONTEND_ORIGIN =
  process.env.E2E_FRONTEND_ORIGIN || 'http://127.0.0.1:3401';

export async function getBackendToken(email, type = 'verification') {
  const ctx = await request.newContext({ baseURL: BACKEND });
  const suffix = type === 'verification' ? 'verification-token' : 'reset-token';
  const res = await ctx.get(
    `/api/auth/test/${suffix}/${encodeURIComponent(email)}`,
  );
  if (!res.ok()) return null;
  const body = await res.json();
  await ctx.dispose();
  return body.token;
}

export async function seedTestData() {
  const ctx = await request.newContext({ baseURL: BACKEND });
  const res = await ctx.get('/api/auth/test/seed');
  if (!res.ok()) {
    const body = await res.text();
    await ctx.dispose();
    throw new Error(`Seed failed: ${res.status()} ${body}`);
  }
  const body = await res.json();
  await ctx.dispose();
  return body;
}

export async function cleanupTestData() {
  const ctx = await request.newContext({ baseURL: BACKEND });
  try {
    await ctx.get('/api/auth/test/cleanup');
  } catch {
    // ignore
  }
  await ctx.dispose();
}

export async function loginViaApi(email, password) {
  const ctx = await request.newContext({ baseURL: BACKEND });
  const csrfRes = await ctx.get('/api/auth/csrf', {
    headers: {
      'x-action-secret':
        process.env.INTERNAL_ACTION_SECRET ||
        'test-internal-action-secret-thirty-two-chars-min',
    },
  });
  const csrfBody = await csrfRes.json();
  const csrfToken = csrfBody.csrfToken;

  // The CSRF handshake also sets the anti-CSRF cookie, and Playwright's request
  // context replays stored cookies for this origin, so no `Cookie` header is
  // hand-rolled: `set-cookie` comes back newline-joined, which is an illegal header
  // value.
  const loginRes = await ctx.post('/api/auth/login', {
    data: { email, password },
    headers: { 'x-csrf-token': csrfToken },
  });
  const body = await loginRes.json().catch(() => ({}));
  await ctx.dispose();
  return {
    csrfToken,
    status: loginRes.status(),
    body,
    // The tokens arrive in the login body; this backend sets no auth cookie itself.
    accessToken: body?.data?.accessToken ?? null,
  };
}
