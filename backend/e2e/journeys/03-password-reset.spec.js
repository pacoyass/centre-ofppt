import { expect, test } from '@playwright/test';
import { USERS } from '../fixtures/data.js';
import {
  cleanupTestData,
  getBackendToken,
  seedTestData,
} from '../helpers/api.js';

test.describe('Journey 3 — Password Reset', () => {
  const user = USERS.existing;
  const NEW_PASSWORD = 'NewStr0ng!Pass';

  test.beforeAll(async () => {
    await cleanupTestData();
    await seedTestData();
  });

  test.afterAll(async () => {
    await cleanupTestData();
  });

  test('should reset password, log in with new password, and reject old password', async ({
    page,
  }) => {
    await page.goto('/auth/forgot-password');

    await page.locator('input[name="email"]').fill(user.email);
    await page.getByRole('button', { name: 'Send Reset Link' }).click();

    await expect(page.getByText(/check.*inbox/i)).toBeVisible({
      timeout: 10000,
    });

    const resetToken = await getBackendToken(user.email, 'reset');
    expect(resetToken).toBeTruthy();

    await page.goto(`/auth/reset-password?token=${resetToken}`);

    await page.locator('input[type="password"]').fill(NEW_PASSWORD);
    await page.getByRole('button', { name: /save changes/i }).click();

    await expect(page.getByText(/password.*changed successfully/i)).toBeVisible(
      { timeout: 10000 },
    );

    await page.context().clearCookies();
    await page.goto('/auth/login');
    await page.locator('input[name="email"]').fill(user.email);
    await page.locator('input[name="password"]').fill(NEW_PASSWORD);
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await page.waitForURL(/\/account/, { timeout: 15000 });

    await page.context().clearCookies();
    await page.goto('/auth/login');
    await page.locator('input[name="email"]').fill(user.email);
    await page.locator('input[name="password"]').fill(USERS.existing.password);
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await expect(page.getByText(/invalid/i)).toBeVisible({ timeout: 10000 });
  });
});
