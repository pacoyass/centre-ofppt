import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { USERS } from '../fixtures/data.js';
import { cleanupTestData, seedTestData } from '../helpers/api.js';

/**
 * Journey 6 — Teacher Area (A-1-i).
 *
 * Runs against the local development database only, using the e2e fixture
 * accounts from the test seed routes. The SUPERADMIN fixture receives TEACHER
 * through the supported A-1-h CLI (`npm run role:assign`), which is exactly how
 * a real multi-role account is provisioned. No owner account is touched.
 *
 * Sign-in is performed once per account and the session is reused, so the
 * backend's per-IP login limiter is never tripped by the suite.
 */
const BACKEND_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);
const BACKEND_ORIGIN =
  process.env.E2E_BACKEND_ORIGIN || 'http://127.0.0.1:5401';
// Second frontend instance pointed at the degraded API proxy.
const DEGRADED_ORIGIN =
  process.env.E2E_DEGRADED_ORIGIN || 'http://127.0.0.1:3100';

let multiRoleState;
let regularUserState;

async function signIn(page, email, password, landing) {
  // Signing in while already authenticated lands on the console instead of the
  // form, so start from a clean cookie jar.
  await page.context().clearCookies();
  await page.goto('/auth/login');
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page).toHaveURL(landing, { timeout: 30000 });
  return page.context().storageState();
}

async function useSession(page, state) {
  await page.context().clearCookies();
  await page.context().addCookies(state.cookies);
}

async function backendCollection(page, pathName) {
  const cookies = await page.context().cookies();
  const accessToken = cookies.find((c) => c.name === 'accessToken')?.value;
  expect(accessToken).toBeTruthy();

  const res = await page.request.get(`${BACKEND_ORIGIN}/api${pathName}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).data;
}

test.describe('Journey 6 — Teacher Area', () => {
  const multiRole = USERS.superadmin;

  test.beforeAll(async ({ browser }) => {
    await cleanupTestData();
    await seedTestData();
    execFileSync(
      process.execPath,
      [
        'scripts/assign-role.js',
        '--email',
        multiRole.email,
        '--role',
        'TEACHER',
      ],
      { cwd: BACKEND_ROOT, stdio: 'pipe' },
    );

    const context = await browser.newContext({
      baseURL: process.env.E2E_FRONTEND_ORIGIN || 'http://127.0.0.1:3401',
    });
    const page = await context.newPage();
    multiRoleState = await signIn(
      page,
      multiRole.email,
      multiRole.password,
      /\/superadmin/,
    );
    regularUserState = await signIn(
      page,
      USERS.existing.email,
      USERS.existing.password,
      /\/account/,
    );
    await context.close();
  });

  test.afterAll(async () => {
    await cleanupTestData();
  });

  test('multi-role account signs in and keeps the SUPERADMIN console', async ({
    page,
  }) => {
    await useSession(page, multiRoleState);
    await page.goto('/superadmin');

    await expect(page).toHaveURL(/\/superadmin$/, { timeout: 30000 });
    // The console renders `Platform Overview` (its metadata title and its first
    // nav entry). `Admin Console` appears nowhere in the console source, so the
    // old assertion could never pass.
    await expect(
      page.getByRole('link', { name: 'Platform Overview' }),
    ).toBeVisible();
  });

  test('renders /teacher for a SUPERADMIN+TEACHER account', async ({
    page,
  }) => {
    await useSession(page, multiRoleState);
    await page.goto('/teacher');

    await expect(page).toHaveURL(/\/teacher$/, { timeout: 30000 });
    await expect(
      page.getByRole('heading', { name: /Welcome, E2E/ }),
    ).toBeVisible();
    // `/teacher` renders no role badges, and `not available yet` belongs to the
    // public landing `RoleMap` rather than to this workspace. What the page does
    // carry is its own identity — `eyebrow="Teacher Area"`.
    await expect(page.getByText('Teacher Area').first()).toBeVisible();
    await expect(page.getByText(/could not be loaded/)).toHaveCount(0);
  });

  test('loads /teacher/security with real backend state', async ({ page }) => {
    await useSession(page, multiRoleState);
    await page.goto('/teacher/security');

    await expect(page).toHaveURL(/\/teacher\/security$/, { timeout: 30000 });
    await expect(
      page.getByRole('heading', { name: 'Active Sessions' }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Security Keys (Passkeys)' }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Recent Events' }),
    ).toBeVisible();

    // Counts must equal what the backend reports for this session.
    const devices = await backendCollection(page, '/auth/devices');
    await expect(
      page.getByText(new RegExp(`${devices.length} devices?`)),
    ).toBeVisible();

    const passkeys = await backendCollection(page, '/auth/passkeys');
    // The page expresses the passkey count as the "Passkeys" stat tile
    // (`components/ui/stat-tile.jsx`, `data-slot="stat-tile"`, value rendered
    // verbatim), not as an "N Registered" string — no screen in the product renders
    // that text, so the previous assertion could never pass on any stack. The
    // behavioural purpose is unchanged: the count shown must equal what the backend
    // reports for this session.
    const passkeyTile = page.locator('[data-slot="stat-tile"]', {
      hasText: 'Passkeys',
    });
    await expect(passkeyTile).toContainText(String(passkeys.length));
    if (passkeys.length === 0) {
      await expect(page.getByText('No passkeys registered yet.')).toBeVisible();
    }

    // MFA status comes from the real profile (fixture account has it disabled).
    await expect(page.getByText('2-Factor Auth')).toBeVisible();
    await expect(page.getByText('Increased risk detected')).toBeVisible();

    // Real activity was rendered, not an empty log.
    await expect(page.getByText('No recent activity recorded.')).toHaveCount(0);
    await expect(page.getByText(/could not be loaded/)).toHaveCount(0);
  });

  /**
   * A SUPERADMIN + TEACHER account reaches the teacher workspace from the console.
   *
   * The route exists, but not as a nav item: the console's `NAV` deliberately has
   * no teacher entry, because the console is the administration surface and
   * embedding another workspace's navigation in it would blur the two. The
   * supported path is the **workspace switcher** in the rail footer
   * (`components/layout/WorkspaceSwitcher.jsx`), which `getAvailableWorkspaces`
   * populates from the session's own roles.
   *
   * The switcher renders its entries only after the disclosure button is pressed
   * (`variant="rail"` mounts the menu on `open`), and those entries carry an
   * explicit `role="menuitem"` that **overrides** the implicit link role — so
   * they are queried as menu items, never as links.
   *
   * Switching is explicit and grants nothing: the links set a UI-preference
   * cookie and navigate, while `/teacher` keeps its own `requireRole` gate on the
   * server. This test therefore proves reachability, not authorisation — the
   * "blocks a USER without TEACHER" case below covers the gate.
   */
  test('reaches the teacher workspace from the SUPERADMIN console switcher', async ({
    page,
  }) => {
    await useSession(page, multiRoleState);
    await page.goto('/superadmin');
    await expect(page).toHaveURL(/\/superadmin$/, { timeout: 30000 });

    // Nothing is offered until the disclosure is opened.
    await expect(
      page.getByRole('menuitem', { name: 'Teacher area' }),
    ).toHaveCount(0);

    await page.getByRole('button', { name: 'Switch workspace' }).click();

    const teachingItem = page.getByRole('menuitem', { name: 'Teacher area' });
    await expect(teachingItem).toBeVisible({ timeout: 10000 });
    await expect(teachingItem).toHaveAttribute('href', '/teacher');

    await teachingItem.click();
    await expect(page).toHaveURL(/\/teacher$/, { timeout: 30000 });
  });

  test('navigates between teacher pages without a redirect loop', async ({
    page,
  }) => {
    await useSession(page, multiRoleState);
    await page.goto('/teacher');
    await expect(page).toHaveURL(/\/teacher$/, { timeout: 30000 });

    await page
      .getByRole('link', { name: 'Security', exact: true })
      .first()
      .click();
    await expect(page).toHaveURL(/\/teacher\/security$/, { timeout: 30000 });

    await page.reload();
    await expect(page).toHaveURL(/\/teacher\/security$/, { timeout: 30000 });

    // The old F-32 path: /account gates on USER, so a teacher is sent to the
    // teacher security page instead of looping.
    await page.goto('/account/security');
    // SUPERADMIN keeps precedence for the legacy console URL, and the page the
    // user lands on is stable (no loop) rather than bouncing forever.
    await expect(page).toHaveURL(/\/(superadmin|teacher)\/security$/, {
      timeout: 30000,
    });
    await page.reload();
    await expect(page).toHaveURL(/\/(superadmin|teacher)\/security$/, {
      timeout: 30000,
    });
    await expect(page.getByText(/could not be loaded/)).toHaveCount(0);
  });

  /**
   * PREREQUISITE — this test needs a second frontend instance.
   *
   * It navigates to `DEGRADED_ORIGIN` (`http://localhost:3100` by default), a
   * second frontend wired to `e2e/fixtures/degraded-api.mjs` so the security APIs
   * fail on purpose. `playwright.config.js` starts no `webServer` at all, so
   * without that instance the test fails with `ERR_CONNECTION_REFUSED` — which
   * reads as a product failure but is missing infrastructure.
   *
   * Skipped unless the operator declares the instance, so the suite reports the
   * prerequisite instead of a red test that means nothing.
   */
  test('shows an honest unavailable state when the security API fails', async ({
    page,
  }) => {
    test.skip(
      !process.env.E2E_DEGRADED_ORIGIN,
      'Set E2E_DEGRADED_ORIGIN and run the degraded-API frontend instance (e2e/fixtures/degraded-api.mjs) to exercise this journey.',
    );

    test.slow();

    await useSession(page, multiRoleState);
    const response = await page.goto(`${DEGRADED_ORIGIN}/teacher/security`, {
      timeout: 60000,
    });
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL(/\/teacher\/security$/, { timeout: 30000 });

    await expect(
      page.getByText(/Active sessions could not be loaded/),
    ).toBeVisible();
    await expect(page.getByText(/Passkeys could not be loaded/)).toBeVisible();
    await expect(
      page.getByText(/Recent events could not be loaded/),
    ).toBeVisible();

    // Never a false empty state.
    await expect(page.getByText('No active sessions reported.')).toHaveCount(0);
    await expect(page.getByText('No passkeys registered yet.')).toHaveCount(0);
    await expect(page.getByText('No recent activity recorded.')).toHaveCount(0);
  });

  test('blocks a USER without TEACHER from the teacher area', async ({
    page,
  }) => {
    await useSession(page, regularUserState);
    await page.goto('/teacher');

    await expect(page).toHaveURL(/\/account\/security$/, { timeout: 30000 });
    // The redirect target is `/account/security`, which legitimately renders the
    // shared account shell — and that shell's navigation includes "Assessments"
    // (`app/account/layout.jsx`), so asserting on that name contradicted the shell
    // rather than testing the boundary. What must be absent is the **teacher**
    // workspace's own navigation, which is teacher-only: "Classes" and "Students"
    // exist in `app/teacher/layout.jsx` and nowhere in the account shell. Anchoring
    // on the teacher href keeps the original purpose — the teacher area did not
    // render — without colliding with shared chrome.
    await expect(page.locator('a[href="/teacher/classes"]')).toHaveCount(0);
    await expect(page.locator('a[href="/teacher/students"]')).toHaveCount(0);
    await expect(page.locator('a[href="/teacher/appeals"]')).toHaveCount(0);
  });

  test('redirects an unauthenticated visitor to login', async ({ page }) => {
    await page.context().clearCookies();

    await page.goto('/teacher/security');

    await expect(page).toHaveURL(/\/auth\/login/, { timeout: 30000 });
  });
});
