import { expect, test } from '@playwright/test';
import { USERS } from '../fixtures/data.js';
import { cleanupTestData, seedTestData } from '../helpers/api.js';

test.describe('Journey 4 — OAuth Login', () => {
  /**
   * Opt-in, because this journey cannot obey the suite's session rules.
   *
   * A real Google round trip cannot be automated, so this spec mints a session
   * through the **test-only** `/api/auth/test/oauth-login` route and injects the
   * returned `accessToken`/`refreshToken` as cookies. Every other journey signs in
   * through the real login form and injects nothing. Rather than weaken the rule
   * suite-wide or delete the coverage, the journey runs only when explicitly asked:
   *
   *     E2E_ENABLE_OAUTH_ROUTE=true npx playwright test --config e2e/playwright.config.js \
   *       e2e/journeys/04-oauth-login.spec.js
   *
   * Treat a pass here as coverage of the *frontend's handling of an OAuth-issued
   * session*, not as evidence that a real OAuth sign-in works.
   */
  test.skip(
    process.env.E2E_ENABLE_OAUTH_ROUTE !== 'true',
    'Journey 04 requires the test-only OAuth route and cookie injection; set E2E_ENABLE_OAUTH_ROUTE=true to run it.',
  );

  test.beforeAll(async () => {
    await cleanupTestData();
    await seedTestData();
  });

  test.afterAll(async () => {
    await cleanupTestData();
  });

  async function getOAuthTokens(page, payload) {
    const BACKEND = process.env.E2E_BACKEND_ORIGIN || 'http://127.0.0.1:5401';
    // `/api/auth/test` is exempt from the CSRF *token* (index.js L146) but not
    // from the origin check that guards those exempt paths (L150-170): with
    // neither `Origin` nor `Referer` matching the app URL the API answers
    // `403 FORBIDDEN`. `page.request.post` sends neither, so the suite sends the
    // frontend origin explicitly — the same origin a browser would send.
    const APP_ORIGIN =
      process.env.E2E_APP_ORIGIN ||
      process.env.E2E_FRONTEND_ORIGIN ||
      'http://127.0.0.1:3401';
    const loginRes = await page.request.post(
      `${BACKEND}/api/auth/test/oauth-login`,
      {
        data: payload,
        headers: { Origin: APP_ORIGIN },
      },
    );
    expect(loginRes.status()).toBe(200);
    const body = await loginRes.json();
    expect(body.data.accessToken).toBeTruthy();
    return {
      accessToken: body.data.accessToken,
      refreshToken: body.data.refreshToken || null,
    };
  }

  async function setAuthCookies(page, { accessToken, refreshToken }) {
    await page.goto('/auth/login');
    await page.waitForURL(/\/auth\/login/, { timeout: 10000 });
    // Derived from the origin under test rather than hardcoded to `localhost`: on the
    // isolated stack the frontend is served from `127.0.0.1`, and a cookie scoped to
    // `localhost` is simply never sent, which made this journey dev-host-only.
    const host = new URL(
      process.env.E2E_FRONTEND_ORIGIN || 'http://127.0.0.1:3401',
    ).hostname;
    await page.context().addCookies([
      { name: 'accessToken', value: accessToken, domain: host, path: '/' },
      ...(refreshToken
        ? [
            {
              name: 'refreshToken',
              value: refreshToken,
              domain: host,
              path: '/',
            },
          ]
        : []),
    ]);
  }

  test('should issue cookies and load dashboard after direct OAuth login', async ({
    page,
  }) => {
    const tokens = await getOAuthTokens(page, {
      provider: 'google',
      email: USERS.existing.email,
      name: 'E2E Existing User',
      providerAccountId: 'google-12345',
    });

    await setAuthCookies(page, tokens);

    await page.goto('/account/security');
    await expect(page).toHaveURL(/\/account\/security/, { timeout: 10000 });

    const cookies = await page.context().cookies();
    expect(cookies.find((c) => c.name === 'accessToken')).toBeDefined();
    expect(cookies.find((c) => c.name === 'refreshToken')).toBeDefined();
  });

  test('should create a new account via OAuth and verify dashboard access', async ({
    page,
  }) => {
    const tokens = await getOAuthTokens(page, {
      provider: 'google',
      email: 'oauth-new-e2e@test.com',
      name: 'OAuth New User',
      providerAccountId: 'google-new-67890',
    });

    await setAuthCookies(page, tokens);

    await page.goto('/account/security');
    await expect(page).toHaveURL(/\/account\/security/, { timeout: 10000 });
  });
});
