/**
 * `GET /api/dashboard/teacher` — `api_contracts.md` § 9, `business_rules.md` § 10.
 *
 * DB-free: Prisma is mocked, the real router, `authorize`, `requirePermission`
 * and the central error handler run, and only `authenticate` and the logger are
 * stubbed.
 *
 * What the suite pins, in the rules' own terms:
 *
 * 1. **Every query is owner-scoped** (BR-10.1) — the `where` clauses are asserted,
 *    not merely the output, because a number can be right by accident on a
 *    single-teacher fixture.
 * 2. **"Students" is distinct** (BR-10.2) — a student in two of the teacher's
 *    classes counts once.
 * 3. **Averages use published results only** (BR-10.3) and are rounded to 1
 *    decimal from the stored 2-decimal value (BR-10.7), from the exact stored
 *    values rather than from rounded inputs.
 * 4. **`null`, never `0`** for a class with nothing to average (BR-10.6).
 * 5. **`VOID` is excluded** from the statistics (BR-5.7).
 * 6. **Pending appeals** are the two open statuses (BR-10.4).
 * 7. **A student cannot reach this** — it is a teacher surface, and a caller
 *    without the permission is refused before any query runs.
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
    groupBy: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  });

  const prisma = {
    classGroup: model(),
    enrollment: model(),
    attempt: model(),
    assessment: model(),
    appeal: model(),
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
import dashboardRoutes from '../routes/dashboard.routes.js';

const { Decimal } = Prisma;

const TEACHER_ID = 'teacher-0000-0000-0000-000000000001';
const OTHER_TEACHER_ID = 'teacher-0000-0000-0000-000000000002';
const CLASS_A = 'class-0000-0000-0000-00000000000a';
const CLASS_B = 'class-0000-0000-0000-00000000000b';

const state = { user: undefined };

function createApp() {
  const app = express();
  app.use(requestIdMiddleware);
  app.use(express.json());
  app.use('/api/dashboard', dashboardRoutes);
  app.use('/api', notFoundHandler);
  app.use(errorHandler);

  return app;
}

const app = createApp();
const url = '/api/dashboard/teacher';

const teacher = (permissions = ['assessments:read']) => ({
  userId: TEACHER_ID,
  role: 'TEACHER',
  roles: ['TEACHER'],
  permissions,
});

/**
 * The service issues two different `attempt.findMany` reads — the per-class
 * graded attempts and the recent submissions — so the mock dispatches on the
 * `where` clause instead of returning one fixture to both.
 */
const GRADED_QUERY = (args) => args.where.status === 'GRADED';

/**
 * Installs the two attempt reads.
 *
 * @param {{graded?: object[], recent?: object[]}} rows
 */
function mockAttemptReads({ graded = [], recent = [] } = {}) {
  prismaMock.attempt.findMany.mockImplementation(async (args) =>
    GRADED_QUERY(args) ? graded : recent,
  );
}

/** The `where` of the graded-attempts read, whatever index it landed at. */
const gradedWhere = () =>
  prismaMock.attempt.findMany.mock.calls
    .map((call) => call[0])
    .find(GRADED_QUERY)?.where;

/** The `where` of the recent-submissions read. */
const recentArgs = () => {
  const args = prismaMock.attempt.findMany.mock.calls
    .map((call) => call[0])
    .find((candidate) => !GRADED_QUERY(candidate));
  return args;
};

beforeEach(() => {
  vi.restoreAllMocks();
  for (const logger of Object.values(loggerMock)) logger.mockReset();

  for (const model of Object.values(prismaMock)) {
    if (typeof model !== 'function') {
      for (const method of Object.values(model)) method.mockReset();
    }
  }

  state.user = teacher();

  prismaMock.classGroup.findMany.mockResolvedValue([
    { id: CLASS_A, name: 'SIO 1A' },
    { id: CLASS_B, name: 'SIO 1B' },
  ]);
  // Two students, one of them enrolled in both classes — `distinct` collapses it.
  prismaMock.enrollment.findMany.mockResolvedValue([
    { classGroupId: CLASS_A, studentProfileId: 'student-1' },
    { classGroupId: CLASS_A, studentProfileId: 'student-2' },
    { classGroupId: CLASS_B, studentProfileId: 'student-1' },
  ]);
  mockAttemptReads();
  prismaMock.attempt.count.mockResolvedValue(0);
  prismaMock.assessment.groupBy.mockResolvedValue([]);
  prismaMock.assessment.count.mockResolvedValue(0);
  prismaMock.appeal.count.mockResolvedValue(0);
  prismaMock.appeal.findMany.mockResolvedValue([]);
});

describe('GET /api/dashboard/teacher — scope (BR-10.1)', () => {
  it('scopes every query to the signed-in teacher', async () => {
    await request(app).get(url);

    // The class population the whole page is built from.
    expect(prismaMock.classGroup.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { teacherId: TEACHER_ID, status: 'ACTIVE' },
      }),
    );

    // Classes first, then everything downstream is scoped by their ids.
    expect(prismaMock.enrollment.findMany.mock.calls[0][0].where).toMatchObject(
      {
        status: 'ACTIVE',
        classGroupId: { in: [CLASS_A, CLASS_B] },
      },
    );

    // Assessment counts are owned by the teacher directly.
    expect(prismaMock.assessment.groupBy.mock.calls[0][0].where).toMatchObject({
      teacherId: TEACHER_ID,
      status: 'PUBLISHED',
    });
    expect(prismaMock.assessment.count.mock.calls[0][0].where).toMatchObject({
      teacherId: TEACHER_ID,
      status: 'DRAFT',
    });

    // Appeals and ungraded attempts reach the teacher through the assessment.
    expect(prismaMock.appeal.count.mock.calls[0][0].where).toMatchObject({
      attempt: {
        assessmentVersion: { assessment: { teacherId: TEACHER_ID } },
      },
    });
    expect(prismaMock.attempt.count.mock.calls[0][0].where).toMatchObject({
      assessmentVersion: { assessment: { teacherId: TEACHER_ID } },
    });

    // Recent submissions: same owner, VOID excluded, only real submissions.
    const recent = recentArgs();
    expect(recent.where).toMatchObject({
      status: { not: 'VOID' },
      submittedAt: { not: null },
      assessmentVersion: { assessment: { teacherId: TEACHER_ID } },
    });
    expect(recent.orderBy).toEqual([{ submittedAt: 'desc' }, { id: 'asc' }]);
    expect(recent.take).toBe(10);
  });

  it('takes no identifier from the request', async () => {
    await request(app).get(`${url}?teacherId=${OTHER_TEACHER_ID}`);

    // A query parameter cannot widen or redirect the view.
    const where = prismaMock.classGroup.findMany.mock.calls[0][0].where;
    expect(where.teacherId).toBe(TEACHER_ID);
    expect(JSON.stringify(where)).not.toContain(OTHER_TEACHER_ID);
  });
});

describe('GET /api/dashboard/teacher — authorization', () => {
  it('refuses a student: this is not a student surface', async () => {
    state.user = {
      userId: 'user-1',
      role: 'USER',
      roles: ['USER'],
      permissions: [],
    };

    const res = await request(app).get(url);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ROLE_NOT_ALLOWED');
    expect(prismaMock.classGroup.findMany).not.toHaveBeenCalled();
  });

  it('refuses a teacher without assessments:read', async () => {
    state.user = teacher([]);

    const res = await request(app).get(url);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PERMISSION_DENIED');
    expect(prismaMock.classGroup.findMany).not.toHaveBeenCalled();
  });

  it('refuses an unauthenticated caller before any query', async () => {
    state.user = undefined;

    const res = await request(app).get(url);

    expect(res.status).toBe(401);
    expect(prismaMock.classGroup.findMany).not.toHaveBeenCalled();
  });
});

describe('GET /api/dashboard/teacher — totals (BR-10.2, § 9)', () => {
  it('counts distinct students, not enrollments', async () => {
    const res = await request(app).get(url);

    expect(res.status).toBe(200);
    // Three enrollments, two distinct students: student-1 sits in both classes.
    expect(res.body.data.totals.students).toBe(2);
    expect(res.body.data.totals.classes).toBe(2);
  });

  it('asks the database for distinct students rather than de-duplicating later', async () => {
    await request(app).get(url);

    expect(prismaMock.enrollment.findMany.mock.calls[0][0].distinct).toEqual([
      'studentProfileId',
    ]);
  });

  it('splits published assessments by type and counts drafts separately', async () => {
    prismaMock.assessment.groupBy.mockResolvedValue([
      { type: 'EXERCISE', _count: { _all: 22 } },
      { type: 'EXAM', _count: { _all: 6 } },
    ]);
    prismaMock.assessment.count.mockResolvedValue(3);

    const res = await request(app).get(url);

    expect(res.body.data.totals).toMatchObject({
      exercises: 22,
      exams: 6,
      draftAssessments: 3,
    });
  });

  it('reports the pending-appeal and ungraded counts from the database', async () => {
    prismaMock.appeal.count.mockResolvedValue(4);
    prismaMock.attempt.count.mockResolvedValue(2);

    const res = await request(app).get(url);

    expect(res.body.data.totals).toMatchObject({
      pendingAppeals: 4,
      ungradedAttempts: 2,
    });
    // BR-10.4: the two open statuses, not every appeal.
    expect(prismaMock.appeal.count.mock.calls[0][0].where.status).toEqual({
      in: ['SUBMITTED', 'UNDER_REVIEW'],
    });
  });

  it('answers zeroes, not nulls, for a teacher with nothing', async () => {
    prismaMock.classGroup.findMany.mockResolvedValue([]);
    prismaMock.enrollment.findMany.mockResolvedValue([]);

    const res = await request(app).get(url);

    expect(res.body.data.totals).toEqual({
      classes: 0,
      students: 0,
      exercises: 0,
      exams: 0,
      draftAssessments: 0,
      pendingAppeals: 0,
      ungradedAttempts: 0,
    });
    expect(res.body.data.classes).toEqual([]);
    expect(res.body.data.recentSubmissions).toEqual([]);
    expect(res.body.data.pendingAppeals).toEqual([]);

    // Nothing is queried for classes when the teacher has none.
    expect(prismaMock.classGroup.findMany).toHaveBeenCalledTimes(1);
    expect(prismaMock.enrollment.findMany).toHaveBeenCalledTimes(1);
  });
});

describe('GET /api/dashboard/teacher — class averages (BR-10.3, BR-10.6, BR-10.7)', () => {
  /** One graded attempt in class A, with the stored 2-dp percentage. */
  function gradedAttempt({
    classGroupId = CLASS_A,
    percentage = '74.20',
    published = true,
    status = 'GRADED',
  } = {}) {
    return {
      status,
      enrollment: { classGroupId },
      result: {
        percentage: new Decimal(percentage),
        publishedAt: published ? new Date() : null,
      },
    };
  }

  it('averages the stored values and rounds the result to 1 decimal', async () => {
    mockAttemptReads({
      graded: [
        gradedAttempt({ percentage: '74.20' }),
        gradedAttempt({ percentage: '75.30' }),
      ],
    });

    const res = await request(app).get(url);

    // (74.20 + 75.30) / 2 = 74.75 → 74.8 at 1 dp.
    expect(res.body.data.classes[0]).toMatchObject({
      id: CLASS_A,
      students: 2,
      gradedAttempts: 2,
      averagePercentage: 74.8,
    });
  });

  it('excludes an unpublished result from the average (BR-10.3)', async () => {
    mockAttemptReads({
      graded: [
        gradedAttempt({ percentage: '60.00', published: true }),
        gradedAttempt({ percentage: '100.00', published: false }),
      ],
    });

    const res = await request(app).get(url);

    // Only the published 60.00 counts; the 100.00 is invisible, so the average
    // is 60.0 and not 80.0.
    expect(res.body.data.classes[0]).toMatchObject({
      gradedAttempts: 2,
      averagePercentage: 60,
    });
  });

  it('reports null — never 0 — when there is nothing to average (BR-10.6)', async () => {
    const res = await request(app).get(url);

    expect(res.body.data.classes[0].averagePercentage).toBeNull();
    expect(res.body.data.classes[0].averagePercentage).not.toBe(0);
  });

  it('reports null when every graded attempt is still unpublished', async () => {
    mockAttemptReads({
      graded: [gradedAttempt({ percentage: '88.00', published: false })],
    });

    const res = await request(app).get(url);

    // BR-10.3 forbids averaging an unpublished score, so there is no average —
    // while the count still shows the work exists.
    expect(res.body.data.classes[0]).toMatchObject({
      gradedAttempts: 1,
      averagePercentage: null,
    });
  });

  it('rounds half-up from the exact stored values, not from rounded inputs', async () => {
    // 74.25 and 74.25 → 74.25 → 74.3 half-up. A float route would risk 74.2.
    mockAttemptReads({
      graded: [
        gradedAttempt({ percentage: '74.25' }),
        gradedAttempt({ percentage: '74.25' }),
      ],
    });

    const res = await request(app).get(url);

    expect(res.body.data.classes[0].averagePercentage).toBe(74.3);
  });

  it('keeps each class on its own average and asks for GRADED only', async () => {
    mockAttemptReads({
      graded: [
        gradedAttempt({ classGroupId: CLASS_A, percentage: '50.00' }),
        gradedAttempt({ classGroupId: CLASS_B, percentage: '90.00' }),
        gradedAttempt({ classGroupId: CLASS_B, percentage: '80.00' }),
      ],
    });

    const res = await request(app).get(url);

    expect(res.body.data.classes[0]).toMatchObject({ averagePercentage: 50 });
    expect(res.body.data.classes[1]).toMatchObject({
      gradedAttempts: 2,
      averagePercentage: 85,
    });
    expect(gradedWhere().status).toBe('GRADED');
  });
});

describe('GET /api/dashboard/teacher — recent submissions and the queue', () => {
  it('maps a submission with its score, publication state and title', async () => {
    mockAttemptReads({
      recent: [
        {
          id: 'attempt-1',
          submittedAt: new Date('2026-12-03T09:00:00.000Z'),
          studentProfile: { firstName: 'Youssef', lastName: 'El Amrani' },
          assessmentVersion: { title: 'Examen Réseaux' },
          result: {
            score: new Decimal('31.50'),
            maxScore: new Decimal('40.00'),
            percentage: new Decimal('78.75'),
            publishedAt: null,
          },
        },
      ],
    });

    const res = await request(app).get(url);

    expect(res.body.data.recentSubmissions[0]).toEqual({
      attemptId: 'attempt-1',
      studentName: 'Youssef El Amrani',
      assessmentTitle: 'Examen Réseaux',
      submittedAt: '2026-12-03T09:00:00.000Z',
      // Stored decimals stay strings; the aggregate percentage is a number,
      // which is the shape § 9 publishes.
      score: '31.50',
      maxScore: '40.00',
      percentage: 78.75,
      published: false,
    });
  });

  it('reports an ungraded submission without inventing a score', async () => {
    mockAttemptReads({
      recent: [
        {
          id: 'attempt-2',
          submittedAt: new Date('2026-12-03T09:30:00.000Z'),
          studentProfile: { firstName: 'Salma', lastName: 'Benali' },
          assessmentVersion: { title: 'Exercice VLAN' },
          result: null,
        },
      ],
    });

    const res = await request(app).get(url);

    expect(res.body.data.recentSubmissions[0]).toMatchObject({
      score: null,
      maxScore: null,
      percentage: null,
      published: false,
    });
  });

  it('lists the pending appeals oldest first, with names and scope', async () => {
    prismaMock.appeal.findMany.mockResolvedValue([
      {
        id: 'appeal-1',
        scope: 'QUESTION',
        createdAt: new Date('2026-12-02T08:00:00.000Z'),
        studentProfile: { firstName: 'Amine', lastName: 'El Idrissi' },
        attempt: { assessmentVersion: { title: 'Examen Réseaux' } },
      },
    ]);

    const res = await request(app).get(url);

    expect(res.body.data.pendingAppeals[0]).toEqual({
      appealId: 'appeal-1',
      studentName: 'Amine El Idrissi',
      assessmentTitle: 'Examen Réseaux',
      scope: 'QUESTION',
      createdAt: '2026-12-02T08:00:00.000Z',
    });
    // A queue is worked oldest first, and the same open statuses as the count.
    expect(prismaMock.appeal.findMany.mock.calls[0][0].orderBy).toEqual([
      { createdAt: 'asc' },
      { id: 'asc' },
    ]);
    expect(prismaMock.appeal.findMany.mock.calls[0][0].where.status).toEqual({
      in: ['SUBMITTED', 'UNDER_REVIEW'],
    });
  });
});
