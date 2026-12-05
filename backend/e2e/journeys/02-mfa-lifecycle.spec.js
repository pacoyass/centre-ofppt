import { expect, test } from '@playwright/test';
import { generateSync } from 'otplib';
import { USERS } from '../fixtures/data.js';
import { cleanupTestData, seedTestData } from '../helpers/api.js';

test.describe('Journey 2 — MFA Lifecycle', () => {
  const user = USERS.existing;

  test.beforeAll(async () => {
    await cleanupTestData();
    await seedTestData();
  });

  test.afterAll(async () => {
    await cleanupTestData();
  });

  test('should enable, challenge, and verify MFA', async ({ page }) => {
    const logs = [];
    page.on('console', (msg) => logs.push(msg.text()));

    await page.goto('/auth/login');
    const loginTitle = await page.evaluate(
      () => document.querySelector('h2')?.textContent || 'no h2',
    );
    console.log('=== LOGIN PAGE ===', loginTitle);
    await page.locator('input[name="email"]').fill(user.email);
    await page.locator('input[name="password"]').fill(user.password);
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await page.waitForTimeout(3000);
    console.log('=== AFTER SIGN IN ===');
    console.log('URL:', page.url());
    const afterText = await page.evaluate(() =>
      document.body.innerText.substring(0, 1000),
    );
    console.log('PAGE TEXT:', afterText);
    await page.waitForURL(/\/account/, { timeout: 15000 });

    await page.goto('/account/security');
    await page.waitForURL(/\/account\/security/, { timeout: 10000 });

    await page.getByRole('button', { name: /activate.*mfa/i }).click();

    const secretContainer = page.locator('text=Manual Secret').locator('..');
    // 8s was too tight: both this step and the recovery-codes step below are server
    // round trips (enrol, then activate), and under a loaded machine — the backend
    // suite, Postgres, Redis and two Next instances sharing one host — they
    // intermittently exceeded it. Release verification observed exactly that: one
    // full-suite run failed here at 8s, and the immediate re-run passed in 35s. The
    // waits were already condition-based; only the budget was unrealistic.
    await expect(secretContainer).toBeVisible({ timeout: 30000 });
    const mfaSecret = (
      (await secretContainer.locator('.font-mono').textContent()) || ''
    ).trim();

    const code = generateSync({ secret: mfaSecret });
    await page.locator('input[placeholder="000000"]').fill(code);

    await page.getByRole('button', { name: /verify.*activate/i }).click();

    await expect(page.getByText('Recovery Codes', { exact: true })).toBeVisible(
      // Same reasoning as the enrolment step above: an activation round trip, not a
      // render. 10s flaked under load; the wait itself is unchanged.
      { timeout: 30000 },
    );

    await page.getByRole('button', { name: /saved/i }).click();
    await page.waitForLoadState('networkidle');

    await page.context().clearCookies();
    await page.goto('/auth/login');
    await page.waitForURL(/\/auth\/login/, { timeout: 10000 });

    await page.locator('input[name="email"]').fill(user.email);
    await page.locator('input[name="password"]').fill(user.password);
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await page.waitForTimeout(2000);

    await expect(page.getByText('Authenticator Code')).toBeVisible({
      timeout: 10000,
    });

    const totpCode = generateSync({ secret: mfaSecret });
    await page.locator('input#token').fill(totpCode);
    await page.waitForTimeout(500);

    await page.getByRole('button', { name: 'Verify Code' }).click();
    await page.waitForTimeout(2000);

    // Check page text
    const pageText = await page.evaluate(() =>
      document.body.innerText.substring(0, 800),
    );
    console.log('=== PAGE TEXT AFTER VERIFY ===', pageText);

    await page.waitForURL(/\/account/, { timeout: 15000 });

    const cookies = await page.context().cookies();
    expect(cookies.find((c) => c.name === 'accessToken')).toBeDefined();
    expect(cookies.find((c) => c.name === 'refreshToken')).toBeDefined();
  });
});
