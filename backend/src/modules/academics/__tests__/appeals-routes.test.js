/**
 * Appeals — `api_contracts.md` § 8, `business_rules.md` § 8.
 *
 * DB-free: Prisma is mocked, the real routers, `authorize`, `requirePermission`,
 * `validate`, `loadStudentProfile`/`loadAttemptActor` and the central error
 * handler run, and only `authenticate` and the logger are stubbed.
 *
 * What the suite pins, in the owner's terms:
 *
 * 1. **Filing works and is audited after the commit** — and a refused filing
 *    writes no appeal and no audit row.
 * 2. **The window, the duplicates and the non-appealable states** are refused with
 *    the documented codes (`APPEAL_WINDOW_CLOSED`, `APPEAL_ALREADY_OPEN`), and an
 *    unpublished result or a `VOID` attempt with the ones § 7/BR-8.2 give.
 * 3. **Nobody reads another's appeal** — student or teacher — and the answer is
 *    the same `404` a missing one produces.
 * 4. **A rejection changes no score and writes no ledger row.**
 * 5. **Acceptance without a change** is a decision (audited) with no ledger row.
 * 6. **Acceptance with a change** writes exactly one `GradeHistory` row carrying
 *    the previous and new values, updates `AnswerGrade`, recomputes the result and
 *    bumps its revision.
 * 7. **A rolled-back decision leaves nothing and audits nothing.**
 */

import { Prisma } from '@prisma/client';
import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { prismaMock, txMock, loggerMock, notificationMock } = vi.hoisted(() => {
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
    appeal: model(),
    answer: model(),
    answerGrade: model(),
    attempt: model(),
    attemptResult: model(),
    gradeHistory: model(),
    studentProfile: model(),
    auditLog: model(),
    notification: model(),
    $transaction: vi.fn(),
  };

  const tx = {
    appeal: model(),
    answer: model(),
    answerGrade: model(),
    attempt: model(),
    attemptResult: model(),
    gradeHistory: model(),
    $queryRaw: vi.fn(),
  };

  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };

  const notification = { create: vi.fn() };

  return {
    prismaMock: prisma,
    txMock: tx,
    loggerMock: logger,
    notificationMock: notification,
  };
});

vi.mock('../../../core/config/prisma.js', () => ({ default: prismaMock }));
vi.mock('../../../core/utils/logger.js', () => ({ logger: loggerMock }));
vi.mock('../../auth/services/notification.service.js', () => ({
  NotificationService: notificationMock,
}));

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
import appealsRoutes from '../routes/appeals.routes.js';

const { Decimal } = Prisma;

const PROFILE_ID = 'profile-0000-0000-0000-0000000000a1';
const OTHER_PROFILE_ID = 'profile-0000-0000-0000-0000000000a2';
const USER_ID = 'user-0000-0000-0000-0000000000b1';
const TEACHER_ID = 'teacher-0000-0000-0000-0000000000c1';
const OTHER_TEACHER_ID = 'teacher-0000-0000-0000-0000000000c2';
const ATTEMPT_ID = 'attempt-0000-0000-0000-0000000000d1';
const APPEAL_ID = 'appeal-0000-0000-0000-0000000000e1';
const ANSWER_ID = 'answer-0000-0000-0000-0000000000f1';
const OTHER_ANSWER_ID = 'answer-0000-0000-0000-0000000000f2';
const VERSION_ID = 'version-0000-0000-0000-0000000000g1';

const DAY = 24 * 60 * 60 * 1000;

const state = { user: undefined };

function createApp() {
  const app = express();
  app.use(requestIdMiddleware);
  app.use(express.json());
  app.use('/api/appeals', appealsRoutes);
  app.use('/api', notFoundHandler);
  app.use(errorHandler);

  return app;
}

const app = createApp();

const student = () => ({
  userId: USER_ID,
  role: 'USER',
  roles: ['USER'],
  permissions: [],
});

const teacher = (permissions = ['assessments:write', 'assessments:read']) => ({
  userId: TEACHER_ID,
  role: 'TEACHER',
  roles: ['TEACHER'],
  permissions,
});

function attemptRow(overrides = {}) {
  return {
    id: ATTEMPT_ID,
    status: 'GRADED',
    studentProfileId: PROFILE_ID,
    assessmentVersion: {
      id: VERSION_ID,
      appealWindowDays: 7,
      title: 'Examen Réseaux',
      versionNumber: 1,
      assessment: { id: 'assessment-1', teacherId: TEACHER_ID },
    },
    result: {
      id: 'result-1',
      publishedAt: new Date(Date.now() - DAY),
      score: new Decimal('31.50'),
      maxScore: new Decimal('40.00'),
      revision: 1,
    },
    ...overrides,
  };
}

function appealRow(overrides = {}) {
  return {
    id: APPEAL_ID,
    attemptId: ATTEMPT_ID,
    studentProfileId: PROFILE_ID,
    scope: 'QUESTION',
    answerId: ANSWER_ID,
    questionId: 'q1',
    status: 'SUBMITTED',
    studentMessage: 'Selon le cours, cette commande est correcte.',
    decisionMessage: null,
    decidedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    resolutionGradeHistoryId: null,
    studentProfile: {
      id: PROFILE_ID,
      firstName: 'Amine',
      lastName: 'El Idrissi',
    },
    question: { id: 'q1', position: 1, prompt: 'Configurez' },
    // The disputed answer and its grade, as loadAppeal selects them.
    answer: {
      id: ANSWER_ID,
      questionId: 'q1',
      textAnswer: 'int gi0/1',
      selections: [{ optionId: 'o2' }, { optionId: 'o1' }],
      grade: {
        awardedPoints: new Decimal('2.00'),
        maxPoints: new Decimal('4.00'),
        gradingStrategy: 'COMMAND_V1',
        gradingEngineVersion: '1',
        breakdown: [{ ruleId: 'TOKEN_GROUP_MISSING', points: 0 }],
        source: 'AUTO',
        gradedAt: new Date('2026-12-02T10:30:02.000Z'),
      },
    },
    attempt: {
      id: ATTEMPT_ID,
      status: 'GRADED',
      studentProfileId: PROFILE_ID,
      assessmentVersionId: VERSION_ID,
      assessmentVersion: {
        id: VERSION_ID,
        title: 'Examen Réseaux',
        versionNumber: 1,
        totalPoints: new Decimal('40.00'),
        assessment: { id: 'assessment-1', teacherId: TEACHER_ID },
      },
      submittedAt: new Date('2026-12-02T10:30:00.000Z'),
      result: {
        id: 'result-1',
        score: new Decimal('31.50'),
        maxScore: new Decimal('40.00'),
        percentage: new Decimal('78.75'),
        revision: 1,
        // Published, as BR-8.2 requires before an appeal can exist.
        publishedAt: new Date('2026-12-02T11:00:00.000Z'),
        // BR-8.16 snapshot; `null` until an appeal changes this attempt.
        previousScore: null,
      },
    },
    messages: [],
    ...overrides,
  };
}

const createBody = (overrides = {}) => ({
  attemptId: ATTEMPT_ID,
  scope: 'QUESTION',
  answerId: ANSWER_ID,
  message: 'Selon le cours, cette commande est correcte.',
  ...overrides,
});

beforeEach(() => {
  vi.restoreAllMocks();
  for (const logger of Object.values(loggerMock)) logger.mockReset();

  for (const model of Object.values(prismaMock)) {
    if (typeof model !== 'function') {
      for (const method of Object.values(model)) method.mockReset();
    }
  }
  for (const model of Object.values(txMock)) {
    if (typeof model !== 'function') {
      for (const method of Object.values(model)) method.mockReset();
    }
  }

  notificationMock.create.mockReset();
  notificationMock.create.mockResolvedValue({ id: 'n1' });

  prismaMock.$transaction.mockReset();
  prismaMock.$transaction.mockImplementation(async (callback) =>
    callback(txMock),
  );

  state.user = student();

  prismaMock.studentProfile.findUnique.mockResolvedValue({
    id: PROFILE_ID,
    userId: USER_ID,
    firstName: 'Amine',
    lastName: 'El Idrissi',
    studentNumber: 'STU-0001',
  });

  prismaMock.auditLog.create.mockResolvedValue({ id: 'audit-1' });
  prismaMock.appeal.findUnique.mockResolvedValue(appealRow());

  // Inside the transaction.
  txMock.attempt.findUnique.mockResolvedValue(attemptRow());
  txMock.appeal.findMany.mockResolvedValue([]);
  txMock.appeal.create.mockResolvedValue({ id: APPEAL_ID });
  txMock.appeal.findUnique.mockResolvedValue(appealRow());
  txMock.appeal.update.mockResolvedValue({ id: APPEAL_ID });
  txMock.answer.findFirst.mockResolvedValue({
    id: ANSWER_ID,
    questionId: 'q1',
    grade: { id: 'grade-1' },
  });
  txMock.gradeHistory.create.mockResolvedValue({ id: 'history-1' });
  txMock.attemptResult.update.mockResolvedValue({ id: 'result-1' });
  txMock.$queryRaw.mockResolvedValue([{ id: ATTEMPT_ID }]);
});

describe('POST /api/appeals', () => {
  it('files an appeal, notifies the teacher and audits after the commit', async () => {
    const res = await request(app).post('/api/appeals').send(createBody());

    expect(res.status).toBe(201);
    expect(res.body.data.appeal).toMatchObject({
      appealId: APPEAL_ID,
      status: 'SUBMITTED',
      scope: 'QUESTION',
      answerId: ANSWER_ID,
    });

    // The row is created through the transaction client.
    expect(txMock.appeal.create).toHaveBeenCalledTimes(1);
    expect(txMock.appeal.create.mock.calls[0][0].data).toMatchObject({
      attemptId: ATTEMPT_ID,
      studentProfileId: PROFILE_ID,
      scope: 'QUESTION',
      answerId: ANSWER_ID,
      questionId: 'q1',
      status: 'SUBMITTED',
    });

    // Lock taken on the attempt row (BR-8.4).
    expect(txMock.$queryRaw).toHaveBeenCalledTimes(1);

    expect(notificationMock.create).toHaveBeenCalledTimes(1);
    expect(prismaMock.auditLog.create.mock.calls[0][0].data).toMatchObject({
      action: 'APPEAL_SUBMITTED',
      userId: USER_ID,
      details: expect.objectContaining({ appealId: APPEAL_ID }),
    });
  });

  it('refuses an appeal outside the window and writes nothing', async () => {
    txMock.attempt.findUnique.mockResolvedValue(
      attemptRow({
        result: {
          id: 'result-1',
          publishedAt: new Date(Date.now() - 30 * DAY),
          score: new Decimal('31.50'),
          maxScore: new Decimal('40.00'),
          revision: 1,
        },
      }),
    );

    const res = await request(app).post('/api/appeals').send(createBody());

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('APPEAL_WINDOW_CLOSED');
    expect(txMock.appeal.create).not.toHaveBeenCalled();
    expect(prismaMock.auditLog.create).not.toHaveBeenCalled();
  });

  it('refuses a duplicate while one is open', async () => {
    txMock.appeal.findMany.mockResolvedValue([
      { id: 'appeal-old', status: 'SUBMITTED' },
    ]);

    const res = await request(app).post('/api/appeals').send(createBody());

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('APPEAL_ALREADY_OPEN');
    expect(txMock.appeal.create).not.toHaveBeenCalled();
  });

  it('refuses a re-appeal after a decision (O-12 default: not allowed)', async () => {
    txMock.appeal.findMany.mockResolvedValue([
      { id: 'appeal-old', status: 'REJECTED' },
    ]);

    const res = await request(app).post('/api/appeals').send(createBody());

    expect(res.status).toBe(409);
    expect(txMock.appeal.create).not.toHaveBeenCalled();
  });

  it("refuses another student's attempt with the same 404 a missing one gets", async () => {
    txMock.attempt.findUnique.mockResolvedValue(
      attemptRow({ studentProfileId: OTHER_PROFILE_ID }),
    );

    const res = await request(app).post('/api/appeals').send(createBody());

    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Attempt not found');
    expect(txMock.appeal.create).not.toHaveBeenCalled();
  });

  it('refuses an unpublished result', async () => {
    txMock.attempt.findUnique.mockResolvedValue(
      attemptRow({
        result: {
          id: 'result-1',
          publishedAt: null,
          score: new Decimal('31.50'),
          maxScore: new Decimal('40.00'),
          revision: 1,
        },
      }),
    );

    const res = await request(app).post('/api/appeals').send(createBody());

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('RESULT_NOT_PUBLISHED');
  });

  it('refuses a void or ungraded attempt', async () => {
    txMock.attempt.findUnique.mockResolvedValue(attemptRow({ status: 'VOID' }));

    const voided = await request(app).post('/api/appeals').send(createBody());
    expect(voided.status).toBe(403);

    txMock.attempt.findUnique.mockResolvedValue(
      attemptRow({ status: 'SUBMITTED' }),
    );

    const ungraded = await request(app).post('/api/appeals').send(createBody());
    expect(ungraded.status).toBe(403);
    expect(txMock.appeal.create).not.toHaveBeenCalled();
  });

  it('rejects an overall appeal that carries an answer', async () => {
    const res = await request(app)
      .post('/api/appeals')
      .send(createBody({ scope: 'OVERALL' }));

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(txMock.appeal.create).not.toHaveBeenCalled();
  });

  it('requires an explanation of at least 20 characters', async () => {
    const res = await request(app)
      .post('/api/appeals')
      .send(createBody({ message: 'trop court' }));

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });
});

describe('GET /api/appeals', () => {
  it("scopes a student's list to their own appeals", async () => {
    prismaMock.appeal.findMany.mockResolvedValue([
      {
        id: APPEAL_ID,
        attemptId: ATTEMPT_ID,
        scope: 'QUESTION',
        status: 'SUBMITTED',
        createdAt: new Date(),
        decidedAt: null,
        studentProfile: { id: PROFILE_ID, firstName: 'Amine', lastName: 'El' },
        question: null,
        attempt: { assessmentVersion: { title: 'Examen', id: VERSION_ID } },
      },
    ]);
    prismaMock.appeal.count.mockResolvedValue(1);

    const res = await request(app).get('/api/appeals');

    expect(res.status).toBe(200);
    expect(res.body.data.items[0]).toMatchObject({
      appealId: APPEAL_ID,
      status: 'SUBMITTED',
    });
    // The student's own row carries no other student's identity.
    expect(res.body.data.items[0].student).toBeNull();
    expect(prismaMock.appeal.findMany.mock.calls[0][0].where).toEqual({
      studentProfileId: PROFILE_ID,
    });
  });

  it("scopes a teacher's list to the assessments they own", async () => {
    state.user = teacher();
    prismaMock.appeal.findMany.mockResolvedValue([]);
    prismaMock.appeal.count.mockResolvedValue(0);

    await request(app).get('/api/appeals');

    expect(prismaMock.appeal.findMany.mock.calls[0][0].where).toEqual({
      attempt: {
        assessmentVersion: { assessment: { teacherId: TEACHER_ID } },
      },
    });
  });
});

describe('GET /api/appeals/:appealId', () => {
  it('hides INTERNAL messages from the student reader', async () => {
    await request(app).get(`/api/appeals/${APPEAL_ID}`);

    const select = prismaMock.appeal.findUnique.mock.calls[0][0].select;
    expect(select.messages.where).toEqual({ visibility: 'STUDENT_VISIBLE' });
  });

  it('lets the owning teacher read the thread, including INTERNAL notes', async () => {
    state.user = teacher();

    const res = await request(app).get(`/api/appeals/${APPEAL_ID}`);

    expect(res.status).toBe(200);
    // Two loads: the visibility probe, then the teacher's full read.
    const calls = prismaMock.appeal.findUnique.mock.calls;
    expect(calls[calls.length - 1][0].select.messages.where).toEqual({});
    expect(res.body.data.actions).toMatchObject({ canDecide: true });
  });

  it("answers 404 for another student's appeal and for a foreign teacher", async () => {
    prismaMock.appeal.findUnique.mockResolvedValue(
      appealRow({ studentProfileId: OTHER_PROFILE_ID }),
    );

    const asStudent = await request(app).get(`/api/appeals/${APPEAL_ID}`);
    expect(asStudent.status).toBe(404);

    state.user = teacher(['assessments:read']);
    prismaMock.appeal.findUnique.mockResolvedValue(
      appealRow({
        attempt: {
          id: ATTEMPT_ID,
          status: 'GRADED',
          assessmentVersion: {
            id: VERSION_ID,
            title: 'Examen',
            versionNumber: 1,
            assessment: { id: 'assessment-1', teacherId: OTHER_TEACHER_ID },
          },
        },
      }),
    );

    const asTeacher = await request(app).get(`/api/appeals/${APPEAL_ID}`);
    expect(asTeacher.status).toBe(404);
  });
});

describe('PATCH /api/appeals/:appealId', () => {
  const decideBody = (overrides = {}) => ({
    status: 'REJECTED',
    decisionMessage: 'La commande abrégée n’est pas acceptée par l’équipement.',
    ...overrides,
  });

  it('rejects an appeal without touching the score', async () => {
    state.user = teacher();

    const res = await request(app)
      .patch(`/api/appeals/${APPEAL_ID}`)
      .send(decideBody());

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      scoreChanged: false,
      gradeHistoryId: null,
    });
    expect(txMock.gradeHistory.create).not.toHaveBeenCalled();
    // A rejection changes no grade at all, not merely no ledger row.
    expect(txMock.answerGrade.update).not.toHaveBeenCalled();
    expect(txMock.attemptResult.update).not.toHaveBeenCalled();
    expect(txMock.appeal.update.mock.calls[0][0].data).toMatchObject({
      status: 'REJECTED',
    });
    expect(prismaMock.auditLog.create.mock.calls[0][0].data).toMatchObject({
      action: 'APPEAL_DECIDED',
      details: expect.objectContaining({
        status: 'REJECTED',
        scoreChanged: false,
      }),
    });
  });

  it('accepts without a change: decided and audited, no ledger row', async () => {
    state.user = teacher();

    const res = await request(app)
      .patch(`/api/appeals/${APPEAL_ID}`)
      .send(decideBody({ status: 'ACCEPTED' }));

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ scoreChanged: false });
    expect(txMock.gradeHistory.create).not.toHaveBeenCalled();
    expect(txMock.answerGrade.update).not.toHaveBeenCalled();
    expect(prismaMock.auditLog.create).toHaveBeenCalledTimes(1);
  });

  it("accepts with a change: one ledger row carrying the decision's before/after totals", async () => {
    state.user = teacher();

    txMock.answerGrade.findFirst.mockResolvedValue({
      id: 'grade-1',
      questionId: 'q1',
      awardedPoints: new Decimal('2.67'),
      maxPoints: new Decimal('4.00'),
      previousPoints: null,
    });
    txMock.answerGrade.findMany.mockResolvedValue([
      { awardedPoints: new Decimal('4.00') },
      { awardedPoints: new Decimal('31.50') },
    ]);

    const res = await request(app)
      .patch(`/api/appeals/${APPEAL_ID}`)
      .send(
        decideBody({
          status: 'ACCEPTED',
          adjustments: [
            {
              answerId: ANSWER_ID,
              awardedPoints: '4.00',
              reason: 'Commande équivalente',
            },
          ],
        }),
      );

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      scoreChanged: true,
      gradeHistoryId: 'history-1',
    });

    const gradeUpdate = txMock.answerGrade.update.mock.calls[0][0];
    expect(gradeUpdate.data).toMatchObject({
      source: 'APPEAL_ACCEPTED',
      lastModifiedByUserId: TEACHER_ID,
    });
    // BR-8.16: the first appeal-driven change records the original award.
    expect(gradeUpdate.data.previousPoints.toString()).toBe('2.67');

    const history = txMock.gradeHistory.create.mock.calls[0][0].data;
    expect(history).toMatchObject({
      attemptId: ATTEMPT_ID,
      answerId: ANSWER_ID,
      source: 'APPEAL_ACCEPTED',
      resultRevisionAfter: 2,
      appealId: APPEAL_ID,
      actorUserId: TEACHER_ID,
      reason: 'Commande équivalente',
    });
    // Per-answer points, and the decision's attempt totals (BR-8.16).
    expect(history.previousPoints.toString()).toBe('2.67');
    expect(history.newPoints.toString()).toBe('4');
    expect(history.previousScore.toString()).toBe('31.5');
    expect(history.newScore.toString()).toBe('35.5');

    const resultUpdate = txMock.attemptResult.update.mock.calls[0][0];
    expect(resultUpdate.data.score.toString()).toBe('35.5');
    expect(resultUpdate.data.revision).toEqual({ increment: 1 });
    // Set once: `null` → the pre-decision total (BR-8.16).
    expect(resultUpdate.data.previousScore.toString()).toBe('31.5');
    // A human adjustment is not an engine version.
    expect(resultUpdate.data).not.toHaveProperty('gradingEngineVersion');

    expect(txMock.appeal.update.mock.calls[0][0].data).toMatchObject({
      status: 'ACCEPTED',
      resolutionGradeHistoryId: 'history-1',
    });
  });

  it('records one row per adjustment, all sharing the decision totals and revision', async () => {
    state.user = teacher();

    // Two answers of the same attempt, awarded 2.67 and 1.00 of 4.00 each.
    txMock.answerGrade.findFirst.mockImplementation(async ({ where }) => ({
      id: `grade-${where.answerId}`,
      questionId: `q-${where.answerId}`,
      awardedPoints:
        where.answerId === ANSWER_ID
          ? new Decimal('2.67')
          : new Decimal('1.00'),
      maxPoints: new Decimal('4.00'),
      previousPoints: null,
    }));
    // The whole attempt after both updates: 4.00 + 3.00 + 31.50 = 38.50.
    txMock.answerGrade.findMany.mockResolvedValue([
      { awardedPoints: new Decimal('4.00') },
      { awardedPoints: new Decimal('3.00') },
      { awardedPoints: new Decimal('31.50') },
    ]);

    const res = await request(app)
      .patch(`/api/appeals/${APPEAL_ID}`)
      .send(
        decideBody({
          status: 'ACCEPTED',
          adjustments: [
            { answerId: ANSWER_ID, awardedPoints: '4.00', reason: 'Première' },
            {
              answerId: OTHER_ANSWER_ID,
              awardedPoints: '3.00',
              reason: 'Seconde',
            },
          ],
        }),
      );

    expect(res.status).toBe(200);
    expect(txMock.gradeHistory.create).toHaveBeenCalledTimes(2);

    const [first, second] = txMock.gradeHistory.create.mock.calls.map(
      (call) => call[0].data,
    );

    // One row per grade change, both belonging to the same decision.
    expect(first.appealId).toBe(APPEAL_ID);
    expect(second.appealId).toBe(APPEAL_ID);
    expect(first.answerId).toBe(ANSWER_ID);
    expect(second.answerId).toBe(OTHER_ANSWER_ID);

    // The revision is the decision's, not the row's.
    expect(first.resultRevisionAfter).toBe(2);
    expect(second.resultRevisionAfter).toBe(2);

    // Per-answer points differ; the attempt totals are the decision's and are
    // therefore identical on both rows — the FINAL total, not a running one.
    expect(first.previousPoints.toString()).toBe('2.67');
    expect(first.newPoints.toString()).toBe('4');
    expect(second.previousPoints.toString()).toBe('1');
    expect(second.newPoints.toString()).toBe('3');
    expect(first.previousScore.toString()).toBe('31.5');
    expect(second.previousScore.toString()).toBe('31.5');
    expect(first.newScore.toString()).toBe('38.5');
    expect(second.newScore.toString()).toBe('38.5');

    // The result is written once, with the final total and one increment.
    expect(txMock.attemptResult.update).toHaveBeenCalledTimes(1);
    expect(
      txMock.attemptResult.update.mock.calls[0][0].data.score.toString(),
    ).toBe('38.5');

    // BR-8.13: the appeal anchors the first row.
    expect(txMock.appeal.update.mock.calls[0][0].data).toMatchObject({
      resolutionGradeHistoryId: 'history-1',
    });
  });

  it('keeps the original snapshot when a later decision touches the same answer', async () => {
    state.user = teacher();

    // The attempt already carries the snapshot an earlier decision wrote.
    const base = appealRow();
    txMock.appeal.findUnique.mockResolvedValue({
      ...base,
      attempt: {
        ...base.attempt,
        result: {
          ...base.attempt.result,
          previousScore: new Decimal('28.00'),
        },
      },
    });

    // Both snapshots are already written by an earlier decision.
    txMock.answerGrade.findFirst.mockResolvedValue({
      id: 'grade-1',
      questionId: 'q1',
      awardedPoints: new Decimal('2.67'),
      maxPoints: new Decimal('4.00'),
      previousPoints: new Decimal('1.50'),
    });
    txMock.answerGrade.findMany.mockResolvedValue([
      { awardedPoints: new Decimal('4.00') },
    ]);

    await request(app)
      .patch(`/api/appeals/${APPEAL_ID}`)
      .send(
        decideBody({
          status: 'ACCEPTED',
          adjustments: [{ answerId: ANSWER_ID, awardedPoints: '4.00' }],
        }),
      );

    // The grade's stored "before" is untouched, even though the award moved.
    expect(
      txMock.answerGrade.update.mock.calls[0][0].data.previousPoints.toString(),
    ).toBe('1.5');

    // The attempt's "before" is the one already on the row, not 31.50.
    expect(
      txMock.attemptResult.update.mock.calls[0][0].data.previousScore.toString(),
    ).toBe('28');
  });

  it('writes nothing and audits nothing when the transaction rolls back', async () => {
    state.user = teacher();

    // A valid grade, so the flow reaches the ledger insert — which is what fails.
    txMock.answerGrade.findFirst.mockResolvedValue({
      id: 'grade-1',
      questionId: 'q1',
      awardedPoints: new Decimal('2.67'),
      maxPoints: new Decimal('4.00'),
    });
    txMock.gradeHistory.create.mockRejectedValue(new Error('boom'));

    const res = await request(app)
      .patch(`/api/appeals/${APPEAL_ID}`)
      .send(
        decideBody({
          status: 'ACCEPTED',
          adjustments: [{ answerId: ANSWER_ID, awardedPoints: '4.00' }],
        }),
      );

    expect(res.status).toBe(500);
    expect(res.body.code).toBe('INTERNAL_ERROR');
    // The result write happens after the ledger row, so it never ran.
    expect(txMock.attemptResult.update).not.toHaveBeenCalled();
    expect(prismaMock.auditLog.create).not.toHaveBeenCalled();
  });

  it('refuses a decision on an appeal that is already decided', async () => {
    state.user = teacher();
    txMock.appeal.findUnique
      .mockResolvedValueOnce(appealRow())
      .mockResolvedValueOnce({ status: 'REJECTED' });

    const res = await request(app)
      .patch(`/api/appeals/${APPEAL_ID}`)
      .send(decideBody());

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('APPEAL_NOT_DECIDABLE');
  });

  it("answers 404 for a foreign teacher's appeal, before any state check", async () => {
    state.user = teacher();
    txMock.appeal.findUnique.mockResolvedValue(
      appealRow({
        attempt: {
          id: ATTEMPT_ID,
          status: 'GRADED',
          assessmentVersion: {
            id: VERSION_ID,
            title: 'Examen',
            versionNumber: 1,
            assessment: { id: 'assessment-1', teacherId: OTHER_TEACHER_ID },
          },
        },
      }),
    );

    const res = await request(app)
      .patch(`/api/appeals/${APPEAL_ID}`)
      .send(decideBody());

    expect(res.status).toBe(404);
    expect(txMock.appeal.update).not.toHaveBeenCalled();
  });

  it('refuses an adjustment outside the answer maximum', async () => {
    state.user = teacher();
    txMock.answerGrade.findFirst.mockResolvedValue({
      id: 'grade-1',
      questionId: 'q1',
      awardedPoints: new Decimal('2.67'),
      maxPoints: new Decimal('4.00'),
    });

    const res = await request(app)
      .patch(`/api/appeals/${APPEAL_ID}`)
      .send(
        decideBody({
          status: 'ACCEPTED',
          adjustments: [{ answerId: ANSWER_ID, awardedPoints: '9.00' }],
        }),
      );

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(txMock.attemptResult.update).not.toHaveBeenCalled();
  });

  it('refuses a rejection that tries to change the score', async () => {
    state.user = teacher();

    const res = await request(app)
      .patch(`/api/appeals/${APPEAL_ID}`)
      .send(
        decideBody({
          adjustments: [{ answerId: ANSWER_ID, awardedPoints: '4.00' }],
        }),
      );

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });

  it('requires assessments:write', async () => {
    state.user = teacher(['assessments:read']);

    const res = await request(app)
      .patch(`/api/appeals/${APPEAL_ID}`)
      .send(decideBody());

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PERMISSION_DENIED');
  });

  it('refuses a student: decisions are the teacher act', async () => {
    state.user = student();

    const res = await request(app)
      .patch(`/api/appeals/${APPEAL_ID}`)
      .send(decideBody());

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ROLE_NOT_ALLOWED');
  });
});

/**
 * `GET /api/appeals/:appealId` — the disputed answer, its breakdown and the
 * attempt context, which `api_contracts.md` § 8 requires and the DTO did not
 * return before this slice.
 *
 * The disclosure rules are the point of these tests, not the mapping: a student
 * reads their own answer and the grade it got, a teacher reads the same plus the
 * `INTERNAL` notes, and neither can reach an appeal that is not theirs.
 */
describe('GET /api/appeals/:appealId — disputed answer and context', () => {
  it('returns the disputed answer with its grade and breakdown', async () => {
    const res = await request(app).get(`/api/appeals/${APPEAL_ID}`);

    expect(res.status).toBe(200);
    const { disputedAnswer } = res.body.data;

    expect(disputedAnswer).toMatchObject({
      answerId: ANSWER_ID,
      questionId: 'q1',
      textAnswer: 'int gi0/1',
      grade: {
        awardedPoints: '2',
        maxPoints: '4',
        gradingStrategy: 'COMMAND_V1',
        gradingEngineVersion: '1',
        source: 'AUTO',
      },
    });

    // The breakdown is the engine's own rule-level record, passed through as
    // stored rather than re-described here (BR-6.2).
    expect(disputedAnswer.grade.breakdown).toEqual([
      { ruleId: 'TOKEN_GROUP_MISSING', points: 0 },
    ]);

    // Selections are sorted, so two reads of one answer never differ.
    expect(disputedAnswer.selectedOptionIds).toEqual(['o1', 'o2']);
  });

  it('returns the attempt context the appeal is argued against', async () => {
    const res = await request(app).get(`/api/appeals/${APPEAL_ID}`);

    expect(res.body.data.attempt).toMatchObject({
      attemptId: ATTEMPT_ID,
      status: 'GRADED',
      submittedAt: '2026-12-02T10:30:00.000Z',
      result: {
        publishedAt: '2026-12-02T11:00:00.000Z',
        published: true,
      },
    });
    // Published, so the numbers are disclosed (BR-7.4).
    expect(res.body.data.attempt.result.score.toString()).toBe('31.5');
    expect(res.body.data.attempt.result.percentage.toString()).toBe('78.75');
  });

  it('has no disputed answer for an overall appeal', async () => {
    prismaMock.appeal.findUnique.mockResolvedValue(
      appealRow({ scope: 'OVERALL', answerId: null, answer: null }),
    );

    const res = await request(app).get(`/api/appeals/${APPEAL_ID}`);

    expect(res.status).toBe(200);
    expect(res.body.data.disputedAnswer).toBeNull();
    // The overall grade is still the context, and it is still published.
    expect(res.body.data.attempt.result.published).toBe(true);
  });

  it('withholds the score if the result is somehow unpublished (BR-7.3)', async () => {
    // BR-8.2 makes this unreachable through the API; the serializer enforces it
    // anyway, so the guarantee does not rest on that precondition holding.
    const base = appealRow();
    prismaMock.appeal.findUnique.mockResolvedValue({
      ...base,
      attempt: {
        ...base.attempt,
        result: { ...base.attempt.result, publishedAt: null },
      },
    });

    const res = await request(app).get(`/api/appeals/${APPEAL_ID}`);

    expect(res.status).toBe(200);
    expect(res.body.data.attempt.result).toMatchObject({
      score: null,
      maxScore: null,
      percentage: null,
      revision: null,
      published: false,
    });
    // The disputed answer's own award is still the student's own grade, and the
    // appeal could not exist without it.
    expect(res.body.data.disputedAnswer.grade.awardedPoints).toBe('2');
  });

  it('still refuses another student, so no answer is disclosed by this route', async () => {
    prismaMock.appeal.findUnique.mockResolvedValue(
      appealRow({ studentProfileId: OTHER_PROFILE_ID }),
    );

    const res = await request(app).get(`/api/appeals/${APPEAL_ID}`);

    expect(res.status).toBe(404);
    expect(res.body).not.toHaveProperty('data');
    expect(JSON.stringify(res.body)).not.toContain('int gi0/1');
  });

  it('gives the owning teacher the same answer, and the internal notes too', async () => {
    state.user = teacher();
    prismaMock.appeal.findUnique.mockImplementation(async (args) =>
      args.select.messages.where.visibility === undefined
        ? appealRow({
            messages: [
              {
                id: 'm-internal',
                body: 'Note interne',
                visibility: 'INTERNAL',
                authorSide: 'TEACHER',
                createdAt: new Date('2026-12-02T12:00:00.000Z'),
              },
            ],
          })
        : appealRow(),
    );

    const res = await request(app).get(`/api/appeals/${APPEAL_ID}`);

    expect(res.status).toBe(200);
    expect(res.body.data.disputedAnswer).toMatchObject({
      answerId: ANSWER_ID,
      textAnswer: 'int gi0/1',
    });
    expect(res.body.data.thread.map((message) => message.id)).toContain(
      'm-internal',
    );
  });

  it('hides an internal note from the student reading the same appeal', async () => {
    prismaMock.appeal.findUnique.mockResolvedValue(appealRow());

    const res = await request(app).get(`/api/appeals/${APPEAL_ID}`);

    expect(res.status).toBe(200);
    expect(res.body.data.thread).toEqual([]);
    expect(JSON.stringify(res.body)).not.toContain('Note interne');
  });
});
