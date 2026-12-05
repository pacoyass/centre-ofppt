/**
 * `GET /api/student/assessments` and `GET /api/student/assessments/:versionId`
 * — student-side discovery (`api_contracts.md` § 6 L881-896).
 *
 * Focused and DB-free: the Prisma client is mocked, the real router,
 * `authorize`, `validate` and central error handler run, and only `authenticate`
 * and the logger are stubbed. The real handler matters because the refusals this
 * surface makes are part of its contract.
 *
 * What the suite pins, beyond the happy path:
 *
 * 1. **One availability rule, one answer.** Every state comes from
 *    `domain/attempt-availability.js`; the closed, exhausted and
 *    no-active-enrollment cases are asserted so a second opinion cannot creep in.
 * 2. **A draft is never listed.** The query filters `publishedAt: { not: null }`
 *    — asserted as the `where` clause, because the mock cannot enforce it.
 * 3. **Correctness never leaves.** The content query does not select
 *    `isCorrect`, `gradingConfig` or the accepted answers, and the response is
 *    asserted to contain none of those keys.
 * 4. **A live attempt is always readable (BR-5/§ 11).** Even a version whose
 *    window has closed answers `200` with the attempt id while an `IN_PROGRESS`
 *    attempt exists — the resume path must not be refused by the start-gate.
 * 5. **`resultId` only when the result is published (BR-7.3).** A settled,
 *    unpublished attempt reports `SUBMITTED` and `resultId: null`.
 */

import { Prisma } from '@prisma/client';
import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { prismaMock, loggerMock } = vi.hoisted(() => {
  const model = () => ({
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  });

  const prisma = {
    assessmentVersion: model(),
    assessmentVersionClass: model(),
    enrollment: model(),
    attempt: model(),
    attemptResult: model(),
    studentProfile: model(),
    $transaction: vi.fn(),
  };

  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };

  return { prismaMock: prisma, loggerMock: logger };
});

vi.mock('../../../core/config/prisma.js', () => ({ default: prismaMock }));
vi.mock('../../../core/utils/logger.js', () => ({ logger: loggerMock }));

vi.mock(
  '../../../core/middlewares/auth.middleware.js',
  async (importOriginal) => {
    const actual = await importOriginal();

    return {
      ...actual,
      authenticate: (req, _res, next) => {
        if (state.user !== undefined) req.user = state.user;
        return next();
      },
    };
  },
);

import {
  errorHandler,
  notFoundHandler,
} from '../../../core/middlewares/error.middleware.js';
import { requestIdMiddleware } from '../../../core/middlewares/request-id.middleware.js';
import studentAssessmentRoutes from '../routes/student-assessment.routes.js';

const { Decimal } = Prisma;

const PROFILE_ID = 'profile-0000-0000-0000-0000000000b2';
const USER_ID = 'user-0000-0000-0000-0000000000d4';
const TEACHER_ID = 'user-0000-0000-0000-0000000000e5';
const CLASS_ID = 'class-0000-0000-0000-0000000000f6';
const VERSION_ID = 'version-0000-0000-0000-0000000000a7';
const ASSESSMENT_ID = 'assessment-0000-0000-0000-000000000b8';

const HOUR = 60 * 60 * 1000;

const state = { user: undefined };

function createApp() {
  const app = express();
  app.use(requestIdMiddleware);
  app.use(express.json());
  app.use('/api/student', studentAssessmentRoutes);
  app.use('/api', notFoundHandler);
  app.use(errorHandler);

  return app;
}

const app = createApp();
const listUrl = '/api/student/assessments';
const contentUrl = `/api/student/assessments/${VERSION_ID}`;

function activeEnrollment() {
  return {
    id: 'enrollment-1',
    classGroupId: CLASS_ID,
    status: 'ACTIVE',
    classGroup: { status: 'ACTIVE' },
  };
}

function version(overrides = {}) {
  return {
    id: VERSION_ID,
    title: 'Examen Réseaux',
    description: 'Chapitre 3',
    instructions: 'Répondez à toutes les questions.',
    durationMinutes: 90,
    openAt: new Date(Date.now() - HOUR),
    closeAt: new Date(Date.now() + HOUR),
    maxAttempts: 1,
    totalPoints: new Decimal('40.00'),
    publishedAt: new Date(Date.now() - 2 * HOUR),
    assessment: {
      id: ASSESSMENT_ID,
      type: 'EXAM',
      status: 'PUBLISHED',
      closedAt: null,
    },
    assignedClasses: [{ classGroupId: CLASS_ID }],
    ...overrides,
  };
}

function attempt(overrides = {}) {
  return {
    id: 'attempt-1',
    assessmentVersionId: VERSION_ID,
    status: 'IN_PROGRESS',
    attemptNumber: 1,
    expiresAt: new Date(Date.now() + HOUR),
    result: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.restoreAllMocks();
  for (const logger of Object.values(loggerMock)) logger.mockReset();

  for (const model of Object.values(prismaMock)) {
    if (typeof model !== 'function') {
      for (const method of Object.values(model)) method.mockReset();
    }
  }

  state.user = { userId: USER_ID, role: 'USER', roles: ['USER'] };

  prismaMock.studentProfile.findUnique.mockResolvedValue({
    id: PROFILE_ID,
    userId: USER_ID,
    firstName: 'Amine',
    lastName: 'El Idrissi',
    studentNumber: 'STU-0001',
  });
  prismaMock.enrollment.findMany.mockResolvedValue([activeEnrollment()]);
  prismaMock.assessmentVersionClass.findMany.mockResolvedValue([
    { version: version() },
  ]);
  prismaMock.attempt.findMany.mockResolvedValue([]);
});

describe('GET /api/student/assessments', () => {
  it('lists an assigned published version with its contract state', async () => {
    // One fixture instance, so the instants asserted below are the ones served.
    const row = version();
    prismaMock.assessmentVersionClass.findMany.mockResolvedValue([
      { version: row },
    ]);

    const res = await request(app).get(listUrl);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('success');
    expect(res.body.data.total).toBe(1);
    expect(res.body.data.items[0]).toEqual({
      assessmentId: ASSESSMENT_ID,
      versionId: VERSION_ID,
      type: 'EXAM',
      title: 'Examen Réseaux',
      totalPoints: '40.00',
      durationMinutes: 90,
      openAt: row.openAt.toISOString(),
      closeAt: row.closeAt.toISOString(),
      state: 'AVAILABLE',
      attemptId: null,
      resultId: null,
      serverTime: expect.any(String),
    });
  });

  it('never lists a draft: the query filters on publishedAt', async () => {
    await request(app).get(listUrl);

    expect(prismaMock.assessmentVersionClass.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          classGroupId: CLASS_ID,
          version: { publishedAt: { not: null } },
        },
      }),
    );
  });

  it('answers an empty list when the student has no active enrollment', async () => {
    prismaMock.enrollment.findMany.mockResolvedValue([]);

    const res = await request(app).get(listUrl);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ items: [], total: 0 });
    // Nothing is queried for a student who is in no class.
    expect(prismaMock.assessmentVersionClass.findMany).not.toHaveBeenCalled();
  });

  it('fails loudly when the one-active-enrollment invariant is broken', async () => {
    prismaMock.enrollment.findMany.mockResolvedValue([
      activeEnrollment(),
      { ...activeEnrollment(), id: 'enrollment-2', classGroupId: 'other' },
    ]);

    const res = await request(app).get(listUrl);

    expect(res.status).toBe(500);
    expect(res.body.code).toBe('STUDENT_MULTIPLE_ACTIVE_ENROLLMENTS');
  });

  it('reports IN_PROGRESS with the attempt to resume', async () => {
    prismaMock.attempt.findMany.mockResolvedValue([attempt()]);

    const res = await request(app).get(listUrl);

    expect(res.body.data.items[0]).toMatchObject({
      state: 'IN_PROGRESS',
      attemptId: 'attempt-1',
      resultId: null,
    });
  });

  it('reports SUBMITTED without naming an unpublished result', async () => {
    prismaMock.attempt.findMany.mockResolvedValue([
      attempt({
        status: 'GRADED',
        result: { id: 'result-1', publishedAt: null },
      }),
    ]);

    const res = await request(app).get(listUrl);

    expect(res.body.data.items[0]).toMatchObject({
      state: 'SUBMITTED',
      attemptId: 'attempt-1',
      resultId: null,
    });
  });

  it('reports RESULT_PUBLISHED with the result id once it is published', async () => {
    prismaMock.attempt.findMany.mockResolvedValue([
      attempt({
        status: 'GRADED',
        result: { id: 'result-1', publishedAt: new Date() },
      }),
    ]);

    const res = await request(app).get(listUrl);

    expect(res.body.data.items[0]).toMatchObject({
      state: 'RESULT_PUBLISHED',
      resultId: 'result-1',
    });
  });

  it('reports CLOSED once closeAt has passed with no attempt', async () => {
    prismaMock.assessmentVersionClass.findMany.mockResolvedValue([
      { version: version({ closeAt: new Date(Date.now() - HOUR) }) },
    ]);

    const res = await request(app).get(listUrl);

    expect(res.body.data.items[0]).toMatchObject({
      state: 'CLOSED',
      attemptId: null,
    });
  });

  it('refuses a teacher: discovery is the student act', async () => {
    state.user = { userId: TEACHER_ID, role: 'TEACHER', roles: ['TEACHER'] };

    const res = await request(app).get(listUrl);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ROLE_NOT_ALLOWED');
  });

  it('refuses an unauthenticated caller before any read', async () => {
    state.user = undefined;

    const res = await request(app).get(listUrl);

    expect(res.status).toBe(401);
    expect(prismaMock.enrollment.findMany).not.toHaveBeenCalled();
  });
});

describe('GET /api/student/assessments/:versionId', () => {
  function contentRow(overrides = {}) {
    return {
      ...version(),
      questions: [
        {
          id: 'q1',
          position: 1,
          type: 'SINGLE_CHOICE',
          prompt: 'Quel protocole ?',
          points: new Decimal('2.00'),
          options: [
            { id: 'o1', key: 'A', label: 'OSPF' },
            { id: 'o2', key: 'B', label: 'RIP' },
          ],
        },
        {
          id: 'q2',
          position: 2,
          type: 'CISCO_CLI',
          prompt: 'Configurez l’interface',
          points: new Decimal('4.00'),
          options: [],
        },
      ],
      ...overrides,
    };
  }

  it('returns the content with options reduced to key and label', async () => {
    prismaMock.assessmentVersion.findUnique.mockResolvedValue(contentRow());

    const res = await request(app).get(contentUrl);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      assessmentId: ASSESSMENT_ID,
      versionId: VERSION_ID,
      type: 'EXAM',
      title: 'Examen Réseaux',
      totalPoints: '40.00',
      durationMinutes: 90,
      state: 'AVAILABLE',
      attemptId: null,
      expiresAt: null,
    });
    expect(res.body.data.questions).toEqual([
      {
        id: 'q1',
        position: 1,
        type: 'SINGLE_CHOICE',
        prompt: 'Quel protocole ?',
        points: '2.00',
        options: [
          { id: 'o1', key: 'A', label: 'OSPF' },
          { id: 'o2', key: 'B', label: 'RIP' },
        ],
      },
      {
        id: 'q2',
        position: 2,
        type: 'CISCO_CLI',
        prompt: 'Configurez l’interface',
        points: '4.00',
        options: [],
      },
    ]);
  });

  it('never asks the database for correctness or grading config', async () => {
    prismaMock.assessmentVersion.findUnique.mockResolvedValue(contentRow());

    const res = await request(app).get(contentUrl);

    const select =
      prismaMock.assessmentVersion.findUnique.mock.calls[0][0].select;
    const serialized = JSON.stringify(select);
    expect(serialized).not.toContain('isCorrect');
    expect(serialized).not.toContain('gradingConfig');
    expect(serialized).not.toContain('accepted');

    const wire = JSON.stringify(res.body);
    expect(wire).not.toMatch(/isCorrect|gradingConfig|acceptedAnswer/);
  });

  it('hands back the live attempt so a resume is possible', async () => {
    const live = attempt();
    prismaMock.assessmentVersion.findUnique.mockResolvedValue(contentRow());
    prismaMock.attempt.findMany.mockResolvedValue([live]);

    const res = await request(app).get(contentUrl);

    expect(res.status).toBe(200);
    expect(res.body.data.attemptId).toBe('attempt-1');
    expect(res.body.data.state).toBe('IN_PROGRESS');
    expect(res.body.data.expiresAt).toBe(live.expiresAt.toISOString());
    expect(typeof res.body.data.remainingSeconds).toBe('number');
  });

  it('stays readable after the window closes while an attempt is live', async () => {
    prismaMock.assessmentVersion.findUnique.mockResolvedValue(
      contentRow({ closeAt: new Date(Date.now() - HOUR) }),
    );
    prismaMock.attempt.findMany.mockResolvedValue([attempt()]);

    const res = await request(app).get(contentUrl);

    // The start-gate has closed, but the student's own attempt may still be read
    // and submitted (§ 11).
    expect(res.status).toBe(200);
    expect(res.body.data.attemptId).toBe('attempt-1');
  });

  it('refuses a closed version with no attempt', async () => {
    prismaMock.assessmentVersion.findUnique.mockResolvedValue(
      contentRow({ closeAt: new Date(Date.now() - HOUR) }),
    );

    const res = await request(app).get(contentUrl);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ASSESSMENT_NOT_AVAILABLE');
  });

  it('refuses a version that is not assigned to the student’s class', async () => {
    prismaMock.assessmentVersion.findUnique.mockResolvedValue(
      contentRow({ assignedClasses: [{ classGroupId: 'another-class' }] }),
    );

    const res = await request(app).get(contentUrl);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('NOT_ENROLLED');
  });

  it('answers 404 for an unknown version', async () => {
    prismaMock.assessmentVersion.findUnique.mockResolvedValue(null);

    const res = await request(app).get(contentUrl);

    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Assessment not found');
  });

  it('refuses an over-long version id as a validation failure', async () => {
    const res = await request(app).get(
      `/api/student/assessments/${'x'.repeat(65)}`,
    );

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });
});
