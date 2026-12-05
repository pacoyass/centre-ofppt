import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import prisma from '../../src/core/config/prisma.js';
import { seedTestData } from '../helpers/api.js';
import {
  buildFixtures,
  STUDENT_PASSWORD,
  TEACHER,
  TEST_PASSWORD,
  verifyFixtures,
} from '../helpers/slice10-fixtures.mjs';

/**
 * Journey 7 — the authenticated assessment lifecycle (Slice 10).
 *
 * find → start → answer (autosave) → submit → unpublished score hidden →
 * teacher publishes results → student sees the score and files an appeal →
 * teacher decides → student sees the final result and the appeal status.
 *
 * Every screen is reached through the real login form and a real session: no cookie
 * or token is injected and no auth check is bypassed. Only the preconditions (class,
 * student, enrollment, assessment, question, publish) are fixtures, built by
 * `../helpers/slice10-fixtures.mjs`.
 *
 * ## Must run against a production build
 *
 * `next dev` on this machine renders but does not hydrate — its HMR websocket
 * handshake fails, so React handlers never attach and nothing typed reaches
 * `onChange`. A journey run against the dev server reads a successful autosave as a
 * failure. Build with `NEXT_DIST_DIR=.next-e2e` and serve with `next start`.
 *
 * ## Required environment — deliberately NOT defaulted to the dev stack
 *
 * `E2E_FRONTEND_ORIGIN` (default `http://127.0.0.1:3401`) and `E2E_BACKEND_ORIGIN`
 * (default `http://127.0.0.1:5401`) point at the isolated stack. The defaults are
 * the isolated ports on purpose: this journey writes real rows (answer, submission,
 * publication, appeal, decision), so a default that silently targeted the
 * development stack would write to development data. Unset, it fails loudly against
 * an absent isolated stack rather than quietly against dev.
 */

const BASE = process.env.E2E_FRONTEND_ORIGIN || 'http://127.0.0.1:3401';
const BACKEND_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..',
);

/** Grants a role with the supported CLI, as journey 06 and 08 do. */
function grantRole(email, role) {
  execFileSync(
    process.execPath,
    ['scripts/assign-role.js', '--email', email, '--role', role],
    { cwd: BACKEND_ROOT, stdio: 'pipe' },
  );
}

let fx;

test.describe.configure({ mode: 'serial' });
test.setTimeout(300_000);

test.beforeAll(async () => {
  // Self-sufficient on a fresh disposable database, like journeys 01-06.
  //
  // Two prerequisites used to be satisfied by hand in the shell, which made this
  // spec unrunnable on its own:
  //  1. `seedTestData()` creates `e2e-superadmin@test.com`, the account
  //     `buildFixtures()` signs in as.
  //  2. That account needs TEACHER, because the fixture helper calls
  //     `POST /api/classes`, which requires it.
  await seedTestData();
  grantRole(TEACHER.email, 'TEACHER');

  fx = await buildFixtures();
  const verified = await verifyFixtures(fx);
  expect(verified.assessmentStatus).toBe('PUBLISHED');
  expect(verified.activeEnrollment).toBe(true);
  expect(verified.studentSetupComplete).toBe(true);
});

async function signIn(page, email, password, landing) {
  await page.goto(`${BASE}/auth/login`);
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page).toHaveURL(landing, { timeout: 45000 });
}

test('lifecycle: submit, publish, appeal', async ({ browser }) => {
  const studentCtx = await browser.newContext({ baseURL: BASE });
  const teacherCtx = await browser.newContext({ baseURL: BASE });
  const student = await studentCtx.newPage();
  const teacher = await teacherCtx.newPage();
  let attemptId;

  try {
    await test.step('a. student finds the assessment', async () => {
      await signIn(student, fx.studentEmail, STUDENT_PASSWORD, /\/account/);
      await student.goto(`${BASE}/account/assessments`);
      await expect(
        student.getByRole('heading', { name: fx.assessmentTitle }),
      ).toBeVisible({ timeout: 45000 });

      // Regression (Slice 11, issue A): Start alone must reach the runner. This used
      // to need a second click on "Resume", because the action's own
      // `revalidatePath` swapped this row's control and unmounted the component whose
      // effect called `router.push`. The action now redirects, so clicking Resume
      // here would hide a regression — the assertion below is what proves it.
      const start = student.getByRole('button', { name: 'Start', exact: true });
      await expect(start.first()).toBeVisible({ timeout: 45000 });
      await start.first().click();

      const runnerUrl = new RegExp(`/account/assessments/${fx.versionId}$`);
      await expect(student).toHaveURL(runnerUrl, { timeout: 45000 });
      await expect(
        student.getByRole('link', { name: 'Resume', exact: true }),
      ).toHaveCount(0);
    });

    await test.step('b. autosave persists and the attempt submits', async () => {
      const answer = student.getByLabel('Your answer');
      await answer.click();
      await answer.pressSequentially('DNS', { delay: 60 });
      await expect(answer).toHaveValue('DNS');

      await student.waitForTimeout(6000);
      await student.reload();
      await expect(student.getByLabel('Your answer')).toHaveValue('DNS', {
        timeout: 45000,
      });

      await student
        .getByRole('button', { name: 'Submit attempt', exact: true })
        .click();
      await expect(student.getByText('Submitted', { exact: true })).toBeVisible(
        {
          timeout: 45000,
        },
      );
    });

    await test.step('c. unpublished score hidden (deterministic)', async () => {
      const attempt = await prisma.attempt.findFirst({
        where: { assessmentVersionId: fx.versionId },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      expect(attempt?.id).toBeTruthy();
      attemptId = attempt.id;

      // The database state is the precondition: nothing is published yet.
      const before = await prisma.attemptResult.findFirst({
        where: { attemptId },
        select: { publishedAt: true },
      });
      expect(before?.publishedAt ?? null).toBeNull();

      await student.goto(`${BASE}/account/results/${attemptId}`);
      // Regression (Slice 11, issue B): exactly ONE copy of the unpublished notice.
      // A count is stronger than `.first()`, which tolerated the duplicate the
      // Slice 10 strict-mode reading suggested. Live measurement could not reproduce
      // that duplicate (one form, one heading, one notice, and the two `scope` radios
      // are the appeal form's own two options), so this pins the settled state and
      // would catch a genuine double render.
      await expect(
        student.getByText('The result has not been published yet'),
      ).toHaveCount(1, { timeout: 60000 });
      // Privacy assertion: no score, no percentage, no Published badge.
      await expect(student.getByText('Published', { exact: true })).toHaveCount(
        0,
      );
      await expect(student.getByText(/%/)).toHaveCount(0);
    });

    await test.step('d. teacher publishes results', async () => {
      await signIn(teacher, TEACHER.email, TEST_PASSWORD, /\/superadmin/);
      await teacher.goto(
        `${BASE}/teacher/assessments/${fx.assessmentId}/submissions`,
      );
      await expect(
        teacher.getByRole('heading', { name: 'Results', level: 1 }),
      ).toBeVisible({ timeout: 45000 });
      await teacher
        .getByRole('button', { name: /Publish results/i })
        .first()
        .click();
      await expect(
        teacher.getByText('Published', { exact: true }).first(),
      ).toBeVisible({ timeout: 45000 });

      // The write really landed.
      const after = await prisma.attemptResult.findFirst({
        where: { attemptId },
        select: { publishedAt: true },
      });
      expect(after?.publishedAt).toBeTruthy();
    });

    await test.step('e. student files an appeal (diagnosis)', async () => {
      await student.goto(`${BASE}/account/results/${attemptId}`);
      // Two `Published` pills legitimately exist (run header and score summary), so
      // this waits on the first; the count assertions below cover the duplication
      // question itself.
      await expect(
        student.getByText('Published', { exact: true }).first(),
      ).toBeVisible({ timeout: 60000 });

      // Regression (Slice 11, issue B): exactly ONE appeal form and one heading.
      // Live measurement could NOT reproduce the duplicate that the Slice 10
      // strict-mode reading suggested — the settled DOM holds one form, one heading
      // and one notice, and `input[name="scope"]` matches exactly two elements
      // because the form offers two scopes (OVERALL and QUESTION). The counts below
      // pin that, so a genuine double render would fail here.
      const appealForm = student
        .locator('form')
        .filter({ has: student.locator('input[name="scope"]') });
      await expect(appealForm).toHaveCount(1, { timeout: 45000 });
      await expect(student.getByText('Appeal this result')).toHaveCount(1);
      await expect(student.locator('input[name="scope"]')).toHaveCount(2);

      // The form is `required` + `minLength=20`, so an empty explanation is stopped by
      // native constraint validation and the action is never dispatched. Fill both
      // parts the student must supply.
      await appealForm.locator('input[name="scope"][value="OVERALL"]').check();
      await appealForm
        .locator('textarea[name="message"]')
        .fill('The accepted answer should also credit the full service name.');
      await expect(appealForm.locator('textarea[name="message"]')).toHaveValue(
        /service name/,
      );

      await appealForm.getByRole('button', { name: /File an appeal/i }).click();

      // Deterministic: wait for the button to leave its pending label, then poll the
      // database for the row. This host is slow (a login takes ~2 s), so a fixed
      // sleep or a short poll reads a successful filing as a failure.
      await expect(
        appealForm.getByRole('button', { name: /File an appeal/i }),
      ).toBeEnabled({ timeout: 120000 });

      await expect
        .poll(
          async () =>
            prisma.appeal.count({
              where: { attemptId },
            }),
          { timeout: 90000, intervals: [500, 1000, 2000] },
        )
        .toBe(1);
    });

    await test.step('f. teacher decides the appeal', async () => {
      const appeal = await prisma.appeal.findFirst({
        where: { attemptId },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      expect(appeal?.id).toBeTruthy();

      await teacher.goto(`${BASE}/teacher/appeals/${appeal.id}`);
      await expect(
        teacher.getByRole('button', { name: /Save decision/i }),
      ).toBeVisible({ timeout: 60000 });

      // REJECTED is a valid terminal decision and needs no score adjustment; the
      // explanation is required by the action.
      // `force` because the native input is visually hidden behind the styled control;
      // the accessible radio is the target, and a plain `check()` waits forever for
      // visibility it will never have.
      await teacher
        .getByRole('radio', { name: /reject/i })
        .check({ force: true });
      await teacher
        .locator('textarea[name="decisionMessage"]')
        .fill(
          'Reviewed against the accepted answer; the awarded marks are correct.',
        );
      await teacher.getByRole('button', { name: /Save decision/i }).click();

      await expect
        .poll(
          async () =>
            (
              await prisma.appeal.findUnique({
                where: { id: appeal.id },
                select: { status: true },
              })
            )?.status ?? null,
          { timeout: 90000, intervals: [500, 1000, 2000] },
        )
        .not.toBe('SUBMITTED');
    });

    await test.step('g. student sees the final result and appeal status', async () => {
      await student.goto(`${BASE}/account/results/${attemptId}`);
      await expect(
        student.getByText('Published', { exact: true }).first(),
      ).toBeVisible({ timeout: 60000 });

      const appeal = await prisma.appeal.findFirst({
        where: { attemptId },
        orderBy: { createdAt: 'desc' },
        select: { id: true, status: true },
      });
      await student.goto(`${BASE}/account/appeals/${appeal.id}`);
      await expect(
        student
          .getByText(
            new RegExp(
              appeal.status === 'REJECTED' ? 'rejected' : 'accepted',
              'i',
            ),
          )
          .first(),
      ).toBeVisible({ timeout: 60000 });
    });
  } finally {
    await studentCtx.close().catch(() => {});
    await teacherCtx.close().catch(() => {});
  }
});
