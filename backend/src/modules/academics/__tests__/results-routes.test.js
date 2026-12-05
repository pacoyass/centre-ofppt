/**
 * Results — teacher review and publication, plus the student's published view.
 *
 * `api_contracts.md` § 7 and `business_rules.md` § 7. DB-free: the Prisma client
 * is mocked, the real routers, `authorize`, `requirePermission`, `validate` and
 * the central error handler run, and only `authenticate` and the logger are
 * stubbed.
 *
 * What the suite pins:
 *
 * 1. **Ownership is a `where` clause.** Another teacher's assessment answers the
 *    same `404` a missing one does, on the read and on the publish.
 * 2. **Publication is one atomic, guarded update.** Only `GRADED` attempts'
 *    results are touched, the update is scoped to `publishedAt: null`, and the
 *    write goes through the transaction client.
 * 3. **The audit row follows the commit, and only a real change.** A repeat call
 *    that publishes nothing writes nothing; a rolled-back publish writes nothing.
 * 4. **BR-7.3 before and after.** The student's list filters on
 *    `publishedAt: { not: null }` in the query; the single read refuses an
 *    unpublished result with `403 RESULT_NOT_PUBLISHED` and a body that carries
 *    no score, percentage or award.
 * 5. **A published result discloses exactly what BR-7.4 allows** — award, answer
 *    key and breakdown — and no more.
 */

import { Prisma } from '@prisma/client';
import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { prismaMock, txMock, loggerMock } = vi.hoisted(() => {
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
    assessment: model(),
    assessmentVersion: model(),
    attempt: model(),
    attemptResult: model(),
    answerGrade: model(),
    studentProfile: model(),
    auditLog: model(),
    $transaction: vi.fn(),
  };

  const tx = {
    assessment: model(),
    assessmentVersion: model(),
    attempt: model(),
    attemptResult: model(),
  };

  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };

  return { prismaMock: prisma, txMock: tx, loggerMock: logger };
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
import assessmentRoutes from '../routes/assessment.routes.js';
import resultsRoutes from '../routes/results.routes.js';

const { Decimal } = Prisma;

const TEACHER_ID = 'teacher-0000-0000-0000-000000000001';
const OTHER_TEACHER_ID = 'teacher-0000-0000-0000-000000000002';
const ASSESSMENT_ID = 'assessment-0000-0000-0000-0000000000a1';
const VERSION_ID = 'version-0000-0000-0000-0000000000b2';
const ATTEMPT_ID = 'attempt-0000-0000-0000-0000000000c3';
const PROFILE_ID = 'profile-0000-0000-0000-0000000000d4';
const USER_ID = 'user-0000-0000-0000-0000000000e5';

const state = { user: undefined };

function createApp() {
  const app = express();
  app.use(requestIdMiddleware);
  app.use(express.json());
  app.use('/api/assessments', assessmentRoutes);
  app.use('/api/results', resultsRoutes);
  app.use('/api', notFoundHandler);
  app.use(errorHandler);

  return app;
}

const app = createApp();

const submissionsUrl = `/api/assessments/${ASSESSMENT_ID}/submissions`;
const reviewUrl = `/api/assessments/${ASSESSMENT_ID}/attempts/${ATTEMPT_ID}`;
const publishUrl = `/api/assessments/${ASSESSMENT_ID}/versions/${VERSION_ID}/publish-results`;
const resultsUrl = '/api/results';
const resultUrl = `/api/results/${ATTEMPT_ID}`;

const teacher = (permissions = ['assessments:read', 'assessments:write']) => ({
  userId: TEACHER_ID,
  role: 'TEACHER',
  roles: ['TEACHER'],
  permissions,
});

const student = () => ({
  userId: USER_ID,
  role: 'USER',
  roles: ['USER'],
  permissions: [],
});

function questionRow(overrides = {}) {
  return {
    id: 'q1',
    position: 1,
    type: 'MULTIPLE_CHOICE',
    prompt: 'Quels protocoles ?',
    points: new Decimal('4.00'),
    options: [
      {
        id: 'o1',
        key: 'A',
        label: 'OSPF',
        isCorrect: true,
        position: 1,
      },
      { id: 'o2', key: 'B', label: 'RIP', isCorrect: false, position: 2 },
    ],
    ...overrides,
  };
}

function reviewRow(overrides = {}) {
  return {
    id: ATTEMPT_ID,
    status: 'GRADED',
    submittedAt: new Date('2026-12-02T10:30:00.000Z'),
    expiresAt: null,
    studentProfile: {
      id: PROFILE_ID,
      firstName: 'Amine',
      lastName: 'El Idrissi',
      studentNumber: 'STU-0001',
    },
    assessmentVersion: {
      id: VERSION_ID,
      title: 'Examen Réseaux',
      versionNumber: 1,
      totalPoints: new Decimal('40.00'),
    },
    result: {
      id: 'result-1',
      score: new Decimal('31.50'),
      maxScore: new Decimal('40.00'),
      percentage: new Decimal('78.75'),
      revision: 1,
      publishedAt: null,
      computedAt: new Date('2026-12-02T10:30:02.000Z'),
      gradingEngineVersion: '1',
    },
    answers: [
      {
        questionId: 'q1',
        textAnswer: null,
        selections: [{ optionId: 'o1' }],
        grade: {
          awardedPoints: new Decimal('2.67'),
          maxPoints: new Decimal('4.00'),
          gradingStrategy: 'MULTIPLE_CHOICE_V1',
          gradingEngineVersion: '1',
          breakdown: [{ ruleId: 'COVER_PARTIAL', points: 2.67 }],
          source: 'AUTO',
          gradedAt: new Date('2026-12-02T10:30:02.000Z'),
        },
        question: questionRow(),
      },
    ],
    gradeHistory: [],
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
  for (const model of Object.values(txMock)) {
    for (const method of Object.values(model)) method.mockReset();
  }

  prismaMock.$transaction.mockReset();
  prismaMock.$transaction.mockImplementation(async (callback) =>
    callback(txMock),
  );

  state.user = teacher();

  prismaMock.assessment.findFirst.mockResolvedValue({
    id: ASSESSMENT_ID,
    type: 'EXAM',
  });
  prismaMock.attempt.findMany.mockResolvedValue([
    {
      id: ATTEMPT_ID,
      status: 'GRADED',
      submittedAt: new Date('2026-12-02T10:30:00.000Z'),
      studentProfile: {
        id: PROFILE_ID,
        firstName: 'Amine',
        lastName: 'El Idrissi',
      },
      result: {
        score: new Decimal('31.50'),
        maxScore: new Decimal('40.00'),
        percentage: new Decimal('78.75'),
        publishedAt: null,
        revision: 1,
      },
    },
  ]);
  prismaMock.attempt.count.mockResolvedValue(1);
  prismaMock.attempt.findFirst.mockResolvedValue(reviewRow());

  prismaMock.studentProfile.findUnique.mockResolvedValue({
    id: PROFILE_ID,
    userId: USER_ID,
    firstName: 'Amine',
    lastName: 'El Idrissi',
    studentNumber: 'STU-0001',
  });

  prismaMock.auditLog.create.mockResolvedValue({ id: 'audit-1' });

  txMock.assessmentVersion.findFirst.mockResolvedValue({
    id: VERSION_ID,
    publishedAt: new Date('2026-12-01T00:00:00.000Z'),
    resultsVisibility: 'MANUAL',
  });
  txMock.attempt.findMany.mockResolvedValue([{ id: ATTEMPT_ID }]);
  txMock.attemptResult.updateMany.mockResolvedValue({ count: 1 });
  txMock.attemptResult.count.mockResolvedValue(3);
});

describe('GET /api/assessments/:assessmentId/submissions', () => {
  it("lists the teacher's own submissions with scores", async () => {
    const res = await request(app).get(submissionsUrl);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      total: 1,
      page: 1,
      items: [
        {
          attemptId: ATTEMPT_ID,
          status: 'GRADED',
          score: '31.50',
          maxScore: '40.00',
          percentage: '78.75',
          publishedAt: null,
          resultRevision: 1,
        },
      ],
    });
    expect(res.body.data.items[0].student).toMatchObject({
      firstName: 'Amine',
      lastName: 'El Idrissi',
    });
  });

  it("answers 404 for another teacher's assessment", async () => {
    state.user = {
      userId: OTHER_TEACHER_ID,
      role: 'TEACHER',
      roles: ['TEACHER'],
      permissions: ['assessments:read'],
    };
    prismaMock.assessment.findFirst.mockResolvedValue(null);

    const res = await request(app).get(submissionsUrl);

    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Assessment not found');
    // Ownership is part of the query, not a decision made afterwards.
    expect(prismaMock.assessment.findFirst).toHaveBeenCalledWith({
      where: { id: ASSESSMENT_ID, teacherId: OTHER_TEACHER_ID },
      select: { id: true, type: true },
    });
  });

  it('requires assessments:read', async () => {
    state.user = teacher([]);

    const res = await request(app).get(submissionsUrl);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PERMISSION_DENIED');
  });
});

describe('GET /api/assessments/:assessmentId/attempts/:attemptId', () => {
  it('returns the answers, the grades and the answer key for review', async () => {
    const res = await request(app).get(reviewUrl);

    expect(res.status).toBe(200);
    const submission = res.body.data.submission;

    expect(submission).toMatchObject({
      attemptId: ATTEMPT_ID,
      status: 'GRADED',
      result: { score: '31.50', percentage: '78.75', publishedAt: null },
    });
    expect(submission.questions[0]).toMatchObject({
      questionId: 'q1',
      awarded: '2.67',
      maxPoints: '4.00',
      selectedOptionIds: ['o1'],
      gradingStrategy: 'MULTIPLE_CHOICE_V1',
    });
    // The teacher may see the key; the student read below may not, before
    // publication.
    expect(submission.questions[0].options[0]).toMatchObject({
      id: 'o1',
      isCorrect: true,
    });
    expect(submission.version).toMatchObject({
      id: VERSION_ID,
      totalPoints: '40.00',
    });
  });

  it('answers 404 when the attempt belongs to another assessment', async () => {
    prismaMock.attempt.findFirst.mockResolvedValue(null);

    const res = await request(app).get(reviewUrl);

    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Attempt not found');
    expect(prismaMock.attempt.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: ATTEMPT_ID,
          assessmentVersion: { assessmentId: ASSESSMENT_ID },
        },
      }),
    );
  });
});

describe('POST /api/assessments/:assessmentId/versions/:versionId/publish-results', () => {
  it('publishes the graded results and audits once, after the commit', async () => {
    const res = await request(app).post(publishUrl);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ published: 1, skipped: 2 });

    // Only publishedAt moves, only for graded attempts, only when still null.
    const update = txMock.attemptResult.updateMany.mock.calls[0][0];
    expect(update.where).toMatchObject({
      assessmentVersionId: VERSION_ID,
      publishedAt: null,
      attemptId: { in: [ATTEMPT_ID] },
    });
    expect(update.where.attemptId.in).toEqual([ATTEMPT_ID]);
    expect(Object.keys(update.data)).toEqual(['publishedAt']);

    expect(prismaMock.auditLog.create).toHaveBeenCalledTimes(1);
    expect(prismaMock.auditLog.create.mock.calls[0][0].data).toMatchObject({
      action: 'RESULT_PUBLISHED',
      userId: TEACHER_ID,
      details: expect.objectContaining({
        assessmentId: ASSESSMENT_ID,
        versionId: VERSION_ID,
        published: 1,
      }),
    });
  });

  it('is idempotent: a repeat that publishes nothing writes no audit row', async () => {
    txMock.attemptResult.updateMany.mockResolvedValue({ count: 0 });

    const res = await request(app).post(publishUrl);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ published: 0, publishedAt: null });
    expect(prismaMock.auditLog.create).not.toHaveBeenCalled();
  });

  it('writes no audit row when the transaction rolls back', async () => {
    txMock.attemptResult.updateMany.mockRejectedValue(new Error('boom'));

    const res = await request(app).post(publishUrl);

    expect(res.status).toBe(500);
    expect(res.body.code).toBe('INTERNAL_ERROR');
    expect(prismaMock.auditLog.create).not.toHaveBeenCalled();
  });

  it('refuses a version whose results publish themselves (BR-7.1)', async () => {
    txMock.assessmentVersion.findFirst.mockResolvedValue({
      id: VERSION_ID,
      publishedAt: new Date('2026-12-01T00:00:00.000Z'),
      resultsVisibility: 'IMMEDIATE',
    });

    const res = await request(app).post(publishUrl);

    expect(res.status).toBe(409);
    expect(txMock.attemptResult.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.auditLog.create).not.toHaveBeenCalled();
  });

  it('refuses an unpublished version', async () => {
    txMock.assessmentVersion.findFirst.mockResolvedValue({
      id: VERSION_ID,
      publishedAt: null,
      resultsVisibility: 'MANUAL',
    });

    const res = await request(app).post(publishUrl);

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ASSESSMENT_NOT_EDITABLE');
  });

  it("answers 404 for another teacher's assessment", async () => {
    prismaMock.assessment.findFirst.mockResolvedValue(null);

    const res = await request(app).post(publishUrl);

    expect(res.status).toBe(404);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('requires assessments:write', async () => {
    state.user = teacher(['assessments:read']);

    const res = await request(app).post(publishUrl);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PERMISSION_DENIED');
  });
});

describe('GET /api/results', () => {
  const publishedRow = {
    id: 'result-1',
    attemptId: ATTEMPT_ID,
    score: new Decimal('31.50'),
    maxScore: new Decimal('40.00'),
    percentage: new Decimal('78.75'),
    publishedAt: new Date('2026-12-02T11:00:00.000Z'),
    revision: 1,
    attempt: {
      status: 'GRADED',
      submittedAt: new Date('2026-12-02T10:30:00.000Z'),
      assessmentVersion: {
        id: VERSION_ID,
        title: 'Examen Réseaux',
        versionNumber: 1,
      },
    },
  };

  it('lists only published results, filtering in the query (BR-7.3)', async () => {
    state.user = student();
    prismaMock.attemptResult.findMany.mockResolvedValue([publishedRow]);
    prismaMock.attemptResult.count.mockResolvedValue(1);

    const res = await request(app).get(resultsUrl);

    expect(res.status).toBe(200);
    expect(res.body.data.items[0]).toMatchObject({
      resultId: 'result-1',
      assessmentTitle: 'Examen Réseaux',
      score: '31.50',
      percentage: '78.75',
      publishedAt: '2026-12-02T11:00:00.000Z',
    });

    const where = prismaMock.attemptResult.findMany.mock.calls[0][0].where;
    expect(where).toEqual({
      studentProfileId: PROFILE_ID,
      publishedAt: { not: null },
    });
  });

  it('refuses a teacher: this is the student surface', async () => {
    const res = await request(app).get(resultsUrl);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ROLE_NOT_ALLOWED');
  });

  it('refuses an unauthenticated caller before any read', async () => {
    state.user = undefined;

    const res = await request(app).get(resultsUrl);

    expect(res.status).toBe(401);
    expect(prismaMock.attemptResult.findMany).not.toHaveBeenCalled();
  });
});

describe('GET /api/results/:attemptId', () => {
  function studentResultRow(publishedAt) {
    return {
      id: ATTEMPT_ID,
      status: 'GRADED',
      submittedAt: new Date('2026-12-02T10:30:00.000Z'),
      assessmentVersion: {
        id: VERSION_ID,
        title: 'Examen Réseaux',
        versionNumber: 1,
        totalPoints: new Decimal('40.00'),
      },
      result: {
        id: 'result-1',
        score: new Decimal('31.50'),
        maxScore: new Decimal('40.00'),
        percentage: new Decimal('78.75'),
        revision: 1,
        publishedAt,
        computedAt: new Date('2026-12-02T10:30:02.000Z'),
        gradingEngineVersion: '1',
      },
      answers: [
        {
          questionId: 'q1',
          textAnswer: null,
          selections: [{ optionId: 'o1' }],
          grade: {
            awardedPoints: new Decimal('2.67'),
            maxPoints: new Decimal('4.00'),
            breakdown: [{ ruleId: 'COVER_PARTIAL', points: 2.67 }],
            gradingStrategy: 'MULTIPLE_CHOICE_V1',
          },
          question: questionRow(),
        },
      ],
      gradeHistory: [],
    };
  }

  it('returns the score, the award and the key once published', async () => {
    state.user = student();
    prismaMock.attempt.findFirst.mockResolvedValue(
      studentResultRow(new Date('2026-12-02T11:00:00.000Z')),
    );

    const res = await request(app).get(resultUrl);

    expect(res.status).toBe(200);
    const result = res.body.data.result;

    expect(result.result).toMatchObject({
      score: '31.50',
      maxScore: '40.00',
      percentage: '78.75',
      publishedAt: '2026-12-02T11:00:00.000Z',
    });
    expect(result.questions[0]).toMatchObject({
      questionId: 'q1',
      awarded: '2.67',
      maxPoints: '4.00',
      correctOptionIds: ['o1'],
      selectedOptionIds: ['o1'],
    });
    expect(result.questions[0].breakdown).toEqual([
      { ruleId: 'COVER_PARTIAL', points: 2.67 },
    ]);
  });

  it('refuses an unpublished result without leaking a score (BR-7.3)', async () => {
    state.user = student();
    prismaMock.attempt.findFirst.mockResolvedValue(studentResultRow(null));

    const res = await request(app).get(resultUrl);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('RESULT_NOT_PUBLISHED');

    const wire = JSON.stringify(res.body);
    expect(wire).not.toMatch(/score|percentage|awarded|31\.50|78\.75/);
    expect(res.body).not.toHaveProperty('data');
  });

  it("answers 404 for another student's attempt", async () => {
    state.user = student();
    prismaMock.attempt.findFirst.mockResolvedValue(null);

    const res = await request(app).get(resultUrl);

    expect(res.status).toBe(404);
    expect(prismaMock.attempt.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: ATTEMPT_ID, studentProfileId: PROFILE_ID },
      }),
    );
  });

  it('answers 404 when the attempt has no result yet', async () => {
    state.user = student();
    prismaMock.attempt.findFirst.mockResolvedValue(
      studentResultRow(null) && {
        ...studentResultRow(null),
        result: null,
      },
    );

    const res = await request(app).get(resultUrl);

    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Result not found');
  });
});
