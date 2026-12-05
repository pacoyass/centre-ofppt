import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { seedTestData } from '../helpers/api.js';

import {
  buildFixtures,
  STUDENT_PASSWORD,
} from '../helpers/slice10-fixtures.mjs';

/**
 * Journey 8 — the ADMIN and SUPERADMIN consoles (Slice 12).
 *
 * ## What it proves, and what it deliberately does not
 *
 * It proves that a real ADMIN account reaches the admin console and its
 * user/role surfaces, that a real SUPERADMIN reaches the superadmin console and its
 * user/audit/role surfaces, that one **reversible** management action works on each
 * (suspend → activate; add blacklist entry → remove it), and that the role
 * boundaries hold in both directions.
 *
 * It does **not** claim these consoles are complete or production-ready: it visits
 * the routes named below, not every control on them.
 *
 * ## Fixtures — inspected, not assumed
 *
 * `/api/auth/test/seed` creates exactly three accounts:
 * `e2e-superadmin@test.com` (SUPERADMIN), `e2e-existing@test.com` (USER) and
 * `e2e-mfa@test.com` (USER). Two details were read from the source rather than
 * assumed, and both changed the plan:
 *
 * 1. **There is no ADMIN account**, so one is granted with the supported
 *    `scripts/assign-role.js`, which **appends** a role rather than replacing the set.
 * 2. **`e2e-mfa` cannot be used for this.** `test.routes.js:108-119` creates it with
 *    `mfaEnabled: true` and an `mfaSecret`, so a password-only login diverts to the
 *    MFA challenge and never reaches a console. It is the MFA-lifecycle fixture.
 *
 * So the ADMIN base is `e2e-existing` (a plain USER with a password and no second
 * factor), and the non-admin boundary account is a **disposable student** created by
 * the existing Slice 10 fixture helper, with TEACHER appended:
 *
 *   `e2e-existing`   → USER + ADMIN    (admin console; must NOT reach /superadmin)
 *   `e2e-superadmin` → SUPERADMIN      (superadmin console; must NOT reach /admin)
 *   created student  → USER + TEACHER  (must reach neither console)
 *
 * No account is created for the consoles and no auth path is edited.
 *
 * ## Why the SUPERADMIN/admin boundary is asserted the way it is
 *
 * `lib/auth/roles.js#hasRole` is a strict membership test — there is no
 * SUPERADMIN-implies-ADMIN bypass — and `app/admin/layout.jsx` gates the whole
 * `/admin` tree on `["ADMIN"]`. Individual admin pages accept ADMIN or SUPERADMIN,
 * but the layout refuses first, so a SUPERADMIN-only account is redirected out of
 * `/admin`. The assertions below pin that actual behaviour rather than an assumed
 * hierarchy.
 *
 * ## Product build required
 *
 * `next dev` on this machine does not hydrate (HMR websocket handshake fails), so
 * this must run against `next build` + `next start` on the isolated stack. Origins
 * deliberately default to the isolated ports so a missing stack fails loudly rather
 * than writing to the development database.
 */

const BACKEND_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);
const BASE = process.env.E2E_FRONTEND_ORIGIN || 'http://127.0.0.1:3401';

const PASSWORD = 'TestP@ss123!';

const ADMIN = { email: 'e2e-existing@test.com' };
const SUPERADMIN = { email: 'e2e-superadmin@test.com' };

/** The disposable non-admin account, created below by the Slice 10 helper. */
let boundary = { email: '', password: '' };

test.describe.configure({ mode: 'serial' });
test.setTimeout(300_000);

function grantRole(email, role) {
  execFileSync(
    process.execPath,
    ['scripts/assign-role.js', '--email', email, '--role', role],
    { cwd: BACKEND_ROOT, stdio: 'pipe' },
  );
}

test.beforeAll(async () => {
  // The shared helper, which *restores* fixture credentials and the base role set,
  // not merely creates the accounts. That is what makes this spec's grants safe: a
  // later journey's own seed resets them, so **nothing may rely on the grants made
  // here**, and this spec in turn inherits no role state from an earlier journey.
  await seedTestData();

  // `buildFixtures()` creates its class/assessment scaffolding **as**
  // `e2e-superadmin@test.com`, and `POST /api/classes` requires TEACHER, so that
  // account needs TEACHER before the helper runs. Journey 07 relied on the same
  // grant being made by hand; it is made explicitly here so this spec is
  // reproducible against a fresh disposable database. TEACHER does not weaken the
  // assertions below — the `/admin` gate requires ADMIN specifically.
  grantRole(SUPERADMIN.email, 'TEACHER');
  grantRole(ADMIN.email, 'ADMIN');

  // A disposable account for the non-admin boundary and for the reversible
  // suspend/activate action, so neither touches an account another journey relies on.
  const fixtures = await buildFixtures();
  boundary = { email: fixtures.studentEmail, password: STUDENT_PASSWORD };
  grantRole(boundary.email, 'TEACHER');
});

/** Signs in through the real form and waits to leave the login page. */
async function signIn(page, email, password = PASSWORD) {
  await page.goto(`${BASE}/auth/login`);
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/auth/login'), {
    timeout: 45000,
  });
}

test('ADMIN console: dashboard, users, roles, and a reversible action', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ baseURL: BASE });
  const page = await ctx.newPage();

  try {
    await test.step('signs in and lands on the admin console', async () => {
      await signIn(page, ADMIN.email);
      await expect(page).toHaveURL(/\/admin$/, { timeout: 45000 });
      // The dashboard's h1 is personalised ("Welcome, <name>.") with an "Admin Panel"
      // eyebrow, so both are asserted rather than guessing a literal title.
      await expect(
        page.getByRole('heading', { level: 1, name: /welcome/i }),
      ).toBeVisible({ timeout: 45000 });
      // "Admin Panel" also labels the console rail, so the eyebrow is scoped to the
      // page region to avoid a strict-mode ambiguity that is not a page defect.
      await expect(
        page.getByRole('main').getByText('Admin Panel'),
      ).toBeVisible();
    });

    await test.step('renders the user and role management routes', async () => {
      await page.goto(`${BASE}/admin/users`);
      await expect(
        page.getByRole('heading', { level: 1, name: /users/i }),
      ).toBeVisible({ timeout: 45000 });

      await page.goto(`${BASE}/admin/roles`);
      await expect(
        page.getByRole('heading', { level: 1, name: /roles/i }),
      ).toBeVisible({ timeout: 45000 });
    });

    await test.step('suspends and reactivates a disposable account', async () => {
      await page.goto(`${BASE}/admin/users`);

      // Target the fixture account's row, not an arbitrary one.
      const row = page.locator('tr', { hasText: boundary.email }).first();
      await expect(row).toBeVisible({ timeout: 45000 });

      const suspend = row.getByRole('button', { name: 'Suspend', exact: true });
      await expect(suspend).toBeVisible({ timeout: 30000 });
      await suspend.click();

      // The control flips to Activate once the write lands.
      const activate = row.getByRole('button', {
        name: 'Activate',
        exact: true,
      });
      await expect(activate).toBeVisible({ timeout: 45000 });

      // Reverse it, so the fixture is left as it was found.
      await activate.click();
      await expect(
        row.getByRole('button', { name: 'Suspend', exact: true }),
      ).toBeVisible({ timeout: 45000 });
    });

    await test.step('cannot reach the superadmin console', async () => {
      await page.goto(`${BASE}/superadmin`);
      // ADMIN is not SUPERADMIN, and the superadmin layout gates strictly.
      await expect(page).toHaveURL(/\/admin(\/|$)/, { timeout: 45000 });
    });
  } finally {
    await ctx.close().catch(() => {});
  }
});

test('SUPERADMIN console: dashboard, users, audit logs, roles, and a reversible action', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ baseURL: BASE });
  const page = await ctx.newPage();

  try {
    await test.step('signs in and lands on the superadmin console', async () => {
      await signIn(page, SUPERADMIN.email);
      await expect(page).toHaveURL(/\/superadmin$/, { timeout: 45000 });
      await expect(
        page.getByRole('heading', { level: 1, name: 'Platform Overview' }),
      ).toBeVisible({ timeout: 45000 });
    });

    await test.step('renders the user, audit and role routes', async () => {
      // Exact titles read from each client component: `Users`, `Audit Logs`,
      // `Roles & Permissions`.
      for (const [route, name] of [
        ['/superadmin/users', 'Users'],
        ['/superadmin/audit-logs', 'Audit Logs'],
        ['/superadmin/roles', 'Roles & Permissions'],
      ]) {
        await page.goto(`${BASE}${route}`);
        await expect(page.getByRole('heading', { level: 1, name })).toBeVisible(
          { timeout: 45000 },
        );
      }
    });

    await test.step('adds and removes a blacklist entry (reversible, no email)', async () => {
      await page.goto(`${BASE}/superadmin/blacklist`);
      await expect(
        page.getByRole('heading', { level: 1, name: 'Security Blacklist' }),
      ).toBeVisible({ timeout: 45000 });

      // A documentation-range address so the entry can never collide with a real
      // client, and a value this spec owns.
      const blocked = '203.0.113.77';

      // The add form is not always mounted: it is revealed by the header's
      // "Add entry" toggle (`isAdding`), so the toggle has to be clicked first.
      await page
        .getByRole('button', { name: 'Add entry', exact: true })
        .click();

      // Asserting the form first turns "the form is missing" into a fast, explicit
      // failure instead of a locator that silently waits until the test times out.
      const addForm = page
        .locator('form')
        .filter({ has: page.locator('select[name="type"]') });
      await expect(addForm).toHaveCount(1, { timeout: 60000 });

      await addForm.locator('select[name="type"]').selectOption('IP');
      await addForm.locator('input[name="value"]').fill(blocked);
      await addForm
        .locator('input[name="reason"]')
        .fill('Slice 12 e2e fixture');
      await addForm.getByRole('button').first().click();

      const entryRow = page.locator('tr', { hasText: blocked }).first();
      await expect(entryRow).toBeVisible({ timeout: 45000 });

      // Reverse it: the remove control opens a confirmation dialog.
      await entryRow
        .getByRole('button', { name: /remove|delete/i })
        .first()
        .click();
      await page
        .getByRole('dialog')
        .getByRole('button', { name: /remove|delete|confirm/i })
        .first()
        .click();

      await expect(page.locator('tr', { hasText: blocked })).toHaveCount(0, {
        timeout: 45000,
      });
    });

    await test.step('cannot reach the admin console', async () => {
      await page.goto(`${BASE}/admin`);
      // Strict ADMIN membership: SUPERADMIN alone is refused and sent to its own
      // security page.
      await expect(page).toHaveURL(/\/superadmin(\/|$)/, { timeout: 45000 });
    });
  } finally {
    await ctx.close().catch(() => {});
  }
});

test('a USER+TEACHER account reaches neither console', async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: BASE });
  const page = await ctx.newPage();

  try {
    await signIn(page, boundary.email, boundary.password);

    for (const route of [
      '/admin',
      '/admin/users',
      '/superadmin',
      '/superadmin/users',
    ]) {
      await page.goto(`${BASE}${route}`);
      await expect(page).not.toHaveURL(new RegExp(`${route}$`), {
        timeout: 45000,
      });
    }

    // …while its own workspace is reachable, which is what makes the refusal above
    // a boundary rather than a broken session.
    await page.goto(`${BASE}/teacher`);
    await expect(page).toHaveURL(/\/teacher/, { timeout: 45000 });
  } finally {
    await ctx.close().catch(() => {});
  }
});
