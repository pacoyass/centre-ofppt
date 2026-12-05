import { expect, test } from '@playwright/test';
import { NEW_USER } from '../fixtures/data.js';
import { cleanupTestData, seedTestData } from '../helpers/api.js';

test.describe('Journey 1 — Verify Email → Login', () => {
  const user = NEW_USER;

  test.beforeAll(async () => {
    await cleanupTestData();
    await seedTestData();
  });

  test.afterAll(async () => {
    await cleanupTestData();
  });

  /**
   * Public self-registration was removed from the product: `/auth/signup` no
   * longer exists, and the frontend suite (`signup-removal.test.js`) enforces
   * that no public surface advertises it. This test used to fill that form; it
   * now guards the removal, which is the behaviour that matters today.
   *
   * Deliberately makes no assumption about *how* the route is gone — a redirect
   * to sign-in and a not-found page are both acceptable. The single fact under
   * test is that no registration form can be reached.
   */
  test('no registration form is reachable', async ({ page }) => {
    await page.goto('/auth/signup');

    await expect(
      page.getByRole('button', { name: /create account/i }),
    ).toHaveCount(0, { timeout: 15000 });
    await expect(page.locator('input[name="name"]')).toHaveCount(0);
  });

  test('should redirect unauthenticated users to login', async ({ page }) => {
    await page.goto('/account/security');
    await expect(page).toHaveURL(/\/auth\/login/, { timeout: 10000 });
  });

  test('should reject login with wrong password', async ({ page }) => {
    await page.goto('/auth/login');
    await page.locator('input[name="email"]').fill(user.email);
    await page.locator('input[name="password"]').fill('wrong-password-123');
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await expect(page.getByText(/invalid/i)).toBeVisible({ timeout: 10000 });
  });
});
