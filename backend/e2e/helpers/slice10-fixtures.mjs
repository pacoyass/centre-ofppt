import { request } from '@playwright/test';

import prisma from '../../src/core/config/prisma.js';
import { hashPassword } from '../../src/core/utils/auth.js';

/**
 * Slice 10 fixture bootstrap — preconditions that are NOT the behaviour under test.
 *
 * The journey under test is: discover → start → answer → autosave → submit →
 * (unpublished score hidden) → publish results → appeal → decide → final result.
 * Everything before that is scaffolding, and the reviewer asked for it to be
 * fixtures rather than more browser authoring, because authoring a class, a student
 * and an assessment through the UI is a separate journey with its own coverage.
 *
 * ## Why these specific mechanisms
 *
 * The scaffolding is created through the product's **own HTTP API**, not raw SQL.
 * That was not a style choice — the rules forced it:
 *
 * - `EnrollmentService.createEnrollment` refuses with `404` unless the student is
 *   **already linked to a class owned by the acting teacher**
 *   (`assertStudentReachable`). So a first enrollment cannot be inserted directly
 *   into an empty database: it has to come from `POST /api/students`, which the
 *   controller documents as creating `User + StudentProfile + first enrollment`
 *   atomically (BR-2.14). Inserting rows by hand would have fabricated a state the
 *   real onboarding path can never produce.
 * - `StudentProfile.studentNumber` is backend-generated (DEC-4) with a unique
 *   normalised twin, so it comes from the API too.
 *
 * ## The one direct write, and why it is honest
 *
 * `POST /api/students` issues a **one-time temporary password** and leaves
 * `temporaryPasswordHash` set, which means "mandatory first-login setup is still
 * pending". The journey needs a student who can use the ordinary `/auth/login` form
 * — the same form the teacher uses — so this helper completes that setup with the
 * product's own `hashPassword`, exactly as the real setup path would, and clears the
 * pending flag. The browser still performs a real credential login; nothing is
 * injected into the session and no auth check is bypassed.
 */

const BACKEND = process.env.E2E_BACKEND_ORIGIN || 'http://127.0.0.1:5401';
const INTERNAL_ACTION_SECRET =
  process.env.INTERNAL_ACTION_SECRET ||
  'test-internal-action-secret-thirty-two-chars-min';

/** Seeded fixtures and their shared test password (test-only, loopback DB). */
export const TEACHER = { email: 'e2e-superadmin@test.com' };
export const TEST_PASSWORD = 'TestP@ss123!';
/** The permanent password this bootstrap sets for the created student. */
export const STUDENT_PASSWORD = 'Slice10!Student#2026';

/**
 * Signs in over the API and returns a session for fixture calls.
 *
 * This is scaffolding, not a bypass: it is the same CSRF handshake and login
 * endpoint the browser uses. Both *browser* logins in the journey still go through
 * the real form.
 *
 * The tokens arrive in the login **body** (`data.accessToken`) — this backend sets
 * no auth cookie of its own; the browser gets its cookies from the Next layer. A
 * cookie-jar-only client answers `AUTH_MISSING`, which is what the first attempt did.
 */
async function apiLogin() {
  const ctx = await request.newContext({ baseURL: BACKEND });
  const csrfRes = await ctx.get('/api/auth/csrf', {
    headers: { 'x-action-secret': INTERNAL_ACTION_SECRET },
  });
  const { csrfToken } = await csrfRes.json();

  // No hand-rolled `Cookie` header: `set-cookie` comes back as a joined value with
  // newlines, which is an illegal header character, and the request context already
  // replays the cookies it stored.
  const loginRes = await ctx.post('/api/auth/login', {
    data: { email: TEACHER.email, password: TEST_PASSWORD },
    headers: { 'x-csrf-token': csrfToken },
  });
  if (!loginRes.ok()) {
    throw new Error(`fixture teacher login failed: ${loginRes.status()}`);
  }

  const accessToken = (await loginRes.json().catch(() => ({})))?.data
    ?.accessToken;
  if (!accessToken) throw new Error('fixture login returned no access token');

  return { ctx, csrfToken, accessToken };
}

/** One authenticated backend call. */
async function api(session, method, path, data) {
  const { ctx, csrfToken, accessToken } = session;
  const res = await ctx[method](`${BACKEND}${path}`, {
    data,
    headers: {
      'x-csrf-token': csrfToken,
      Authorization: `Bearer ${accessToken}`,
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok()) {
    throw new Error(
      `${method.toUpperCase()} ${path} -> ${res.status()} ${JSON.stringify(body).slice(0, 300)}`,
    );
  }
  return body;
}

/**
 * Creates the scaffolding and returns everything the journey needs, including the
 * student's email and password for the real browser login.
 */
export async function buildFixtures() {
  const stamp = Date.now().toString(36);
  const session = await apiLogin();

  try {
    const classBody = await api(session, 'post', '/api/classes', {
      name: `Slice 10 class ${stamp}`,
      code: `S10-${stamp}`.slice(0, 20),
      description: 'Disposable fixture class for the Slice 10 journey.',
    });
    const classId = classBody.data?.class?.id ?? classBody.data?.id;
    if (!classId) throw new Error('class creation returned no id');

    // BR-2.14: this is the only path that produces a first enrollment.
    const studentEmail = `s10-student-${stamp}@test.com`;
    const studentBody = await api(session, 'post', '/api/students', {
      firstName: 'E2E',
      lastName: `Student${stamp}`.slice(0, 24),
      email: studentEmail,
      // The create contract names the class `classGroupId`; the UI form's hidden
      // field is only called `classId` before the action maps it.
      classGroupId: classId,
    });
    const student = studentBody.data?.student;
    const studentProfileId = student?.id;
    if (!studentProfileId) {
      throw new Error(
        `student creation returned no profile: ${JSON.stringify(studentBody).slice(0, 300)}`,
      );
    }

    // Complete the mandatory first-login setup the way the real path would, so the
    // journey can use the ordinary login form. See the file header.
    const studentUser = await prisma.studentProfile.findUnique({
      where: { id: studentProfileId },
      select: { userId: true },
    });
    if (!studentUser?.userId)
      throw new Error('created student has no user row');
    await prisma.user.update({
      where: { id: studentUser.userId },
      data: {
        password: await hashPassword(STUDENT_PASSWORD),
        temporaryPasswordHash: null,
        isActive: true,
      },
    });

    const assessmentBody = await api(session, 'post', '/api/assessments', {
      // ASSESSMENT_TYPES is EXERCISE|EXAM — there is no QUIZ type.
      type: 'EXERCISE',
      title: `Slice 10 assessment ${stamp}`,
      description:
        'Fixture assessment for the authenticated lifecycle journey.',
      instructions: 'Answer the single question, then submit.',
      durationMinutes: 30,
      // Publish validation: MAX_ATTEMPTS_UNSUPPORTED unless exactly 1.
      maxAttempts: 1,
      classGroupIds: [classId],
    });
    const assessmentId =
      assessmentBody.data?.assessment?.id ?? assessmentBody.data?.id;
    if (!assessmentId) throw new Error('assessment creation returned no id');

    const questionBody = await api(
      session,
      'post',
      `/api/assessments/${assessmentId}/draft/questions`,
      {
        type: 'SHORT_TEXT',
        prompt: 'Which protocol resolves names to IP addresses on a network?',
        points: 4,
        gradingConfig: {
          // Publish validation requires exactly this matchMode for SHORT_TEXT;
          // anything else reports QUESTION_UNGRADEABLE.
          matchMode: 'EXACT_AFTER_NORMALIZATION',
          caseSensitive: false,
          trimWhitespace: true,
          normalizeWhitespace: true,
        },
        acceptedAnswers: [{ value: 'DNS' }],
        explanation: 'DNS is the Domain Name System.',
      },
    );
    const questionId = questionBody.data?.question?.id ?? questionBody.data?.id;

    const publishBody = await api(
      session,
      'post',
      `/api/assessments/${assessmentId}/publish`,
      {},
    );
    const versionId =
      publishBody.data?.versionId ??
      publishBody.data?.publishedVersionId ??
      publishBody.data?.version?.id ??
      publishBody.data?.assessment?.publishedVersionId;

    if (!versionId) {
      throw new Error(
        `publish returned no version id: ${JSON.stringify(publishBody).slice(0, 300)}`,
      );
    }

    return {
      classId,
      assessmentId,
      versionId,
      questionId,
      studentProfileId,
      studentEmail,
      assessmentTitle: `Slice 10 assessment ${stamp}`,
      studentName: `Student${stamp}`.slice(0, 24),
    };
  } finally {
    await session.ctx.dispose();
  }
}

/**
 * Reads the records back so the bootstrap is **verified**, not assumed. Returns
 * plain values for the caller to assert on.
 */
export async function verifyFixtures(fixtures) {
  const assessment = await prisma.assessment.findUnique({
    where: { id: fixtures.assessmentId },
    // `Assessment` carries no `publishedVersionId`: the published version is the one
    // whose `draftKey` is null, and its own `publishedAt` is the authority.
    select: { status: true },
  });
  const version = await prisma.assessmentVersion.findUnique({
    where: { id: fixtures.versionId },
    select: { publishedAt: true },
  });
  const enrollment = await prisma.enrollment.findFirst({
    where: {
      studentProfileId: fixtures.studentProfileId,
      classGroupId: fixtures.classId,
      status: 'ACTIVE',
    },
    select: { id: true },
  });
  const profile = await prisma.studentProfile.findUnique({
    where: { id: fixtures.studentProfileId },
    select: { userId: true },
  });
  const studentUser = profile?.userId
    ? await prisma.user.findUnique({
        where: { id: profile.userId },
        select: { password: true, temporaryPasswordHash: true },
      })
    : null;

  return {
    assessmentStatus: assessment?.status ?? null,
    publishedVersionId: assessment?.publishedVersionId ?? null,
    versionPublishedAt: version?.publishedAt ?? null,
    activeEnrollment: Boolean(enrollment),
    studentSetupComplete:
      Boolean(studentUser?.password) && !studentUser?.temporaryPasswordHash,
  };
}
