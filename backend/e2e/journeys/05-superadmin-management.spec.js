import { expect, test } from '@playwright/test';
import { USERS } from '../fixtures/data.js';
import { cleanupTestData, seedTestData } from '../helpers/api.js';

test.describe('Journey 5 — SuperAdmin Management', () => {
  const admin = USERS.superadmin;

  test.beforeAll(async () => {
    await cleanupTestData();
    await seedTestData();
  });

  test.afterAll(async () => {
    await cleanupTestData();
  });

  test('should log in as SUPERADMIN and access the users management page', async ({
    page,
  }) => {
    await page.context().clearCookies();
    await page.goto('/auth/login');

    await page.locator('input[name="email"]').fill(admin.email);
    await page.locator('input[name="password"]').fill(admin.password);
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();

    await page.waitForURL(/\/superadmin/, { timeout: 15000 });

    await page.goto('/superadmin/users');
    await expect(page).toHaveURL(/\/superadmin\/users/, { timeout: 15000 });
  });

  test('should block regular user from accessing superadmin pages', async ({
    page,
  }) => {
    await page.context().clearCookies();
    await page.goto('/auth/login');
    await page.locator('input[name="email"]').fill(USERS.existing.email);
    await page.locator('input[name="password"]').fill(USERS.existing.password);
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await page.waitForURL(/\/account/, { timeout: 15000 });

    await page.goto('/superadmin/users');
    await expect(page).toHaveURL(/\/auth\/login|\/account/, { timeout: 15000 });
  });

  test('should redirect unauthenticated user on admin route', async ({
    page,
  }) => {
    await page.context().clearCookies();
    await page.goto('/superadmin/users');
    await expect(page).toHaveURL(/\/auth\/login/, { timeout: 15000 });
  });
});
