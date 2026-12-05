/**
 * `POST /api/attempts/:attemptId/submit` — the submission vertical slice.
 *
 * Focused, DB-free and leak-aware. The shared Prisma client is replaced by a
 * mock, so importing the router constructs no client and opens no pool; the real
 * router, the real `authorize`, the real `validate` and the real central error
 * handler all run, and only `authenticate` and the logger are stubbed. The real
 * handler matters: a toy renderer would let a leak pass, because the envelope —
 * not the controller — decides what reaches the wire.
 *
 * The suite pins six things beyond the happy path:
 *
 * 1. **The submission is graded, not accepted as claimed.** The grade rows,
 *    the result row and the CAS that finalises the attempt are asserted on the
 *    transaction client, so a controller that merely echoed a status could not
 *    pass.
 * 2. **No score before publication (BR-7.3 [C]).** A fresh submission answers
 *    `result: null` and the whole JSON body contains no score, percentage or
 *    awarded value — the assertion is made against the serialized body, not
 *    against a field list, so an added field would be caught.
 * 3. **The gate is conditional, not blanket.** A published result *does* carry
 *    `score`/`maxScore`/`percentage`, which is what makes the previous point a
 *    rule about publication rather than a permanently missing feature.
 * 4. **Idempotency writes nothing.** A `GRADED` attempt with a stored result
 *    answers `alreadySubmitted: true`, and no grade row, result row or CAS is
 *    issued on that path.
 * 5. **Ownership is non-disclosing.** Another student's attempt and a missing one
 *    answer the same `404` and the same message, so attempt ids cannot be probed.
 * 6. **`GRADING_UNAVAILABLE` leaks nothing and is diagnosable.** The `503` body
 *    carries no `errors[]`, no question id and no score, while the internal log
 *    line carries the attempt id, the request id of the response, and the
 *    undecidable question ids — and nothing from the student's answers.
 *
 * The `503` is produced by rejecting with the service's own error class rather
 * than by exhausting the engine: the route passes no cover budget, so the real
 * budget cannot be reached with a small fixture. The engine-to-error mapping
 * itself is proven against the real engine in `grading-service.test.js`, and this
 * suite proves what the HTTP layer does with that error once it exists.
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
    attempt: model(),
    answer: model(),
    answerGrade: model(),
    attemptResult: model(),
    auditLog: model(),
    studentProfile: model(),
    $transaction: vi.fn(),
  };

  // The transaction client is deliberately a different object from the global
  // one. The grading write must go through `tx`: a row that fell back to `prisma`
  // would be caught here instead of silently escaping the transaction.
  const tx = {
    attempt: { findUnique: vi.fn(), updateMany: vi.fn() },
    attemptResult: { findUnique: vi.fn(), create: vi.fn() },
    answerGrade: { create: vi.fn() },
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

// The logger is stubbed for two reasons: the central handler would otherwise
// write a line per failed case, and the `GRADING_UNAVAILABLE` diagnostic has to
// be *observable* to be asserted at all.
vi.mock('../../../core/utils/logger.js', () => ({ logger: loggerMock }));

vi.mock(
  '../../../core/middlewares/auth.middleware.js',
  async (importOriginal) => {
    const actual = await importOriginal();

    return {
      ...actual,
      // Only the token check is replaced. `authorize` stays real, so a role
      // regression still fails here, and an unauthenticated request still gets
      // the real `401` from `authorize`.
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
import attemptRoutes from '../routes/attempt.routes.js';
import {
  GradingService,
  GradingUnavailableError,
} from '../services/grading.service.js';

const { Decimal } = Prisma;

const ATTEMPT_ID = 'attempt-0000-0000-0000-0000000000a1';
const PROFILE_ID = 'profile-0000-0000-0000-0000000000b2';
const OTHER_PROFILE_ID = 'profile-0000-0000-0000-0000000000c3';
const USER_ID = 'user-0000-0000-0000-0000000000d4';
const OTHER_USER_ID = 'user-0000-0000-0000-0000000000e5';

const NOW = new Date('2026-12-02T10:00:00.000Z');
const SUBMITTED_AT = new Date('2026-12-02T09:45:00.000Z');
const PUBLISHED_AT = new Date('2026-12-05T08:00:00.000Z');

const state = { user: undefined, attempt: null, existingResult: null };

/** Mounts the real router under the real error handler. */
function createApp() {
  const app = express();
  app.use(requestIdMiddleware);
  app.use(express.json());
  app.use('/api/attempts', attemptRoutes);
  app.use('/api', notFoundHandler);
  app.use(errorHandler);

  return app;
}

const app = createApp();
const submitUrl = `/api/attempts/${ATTEMPT_ID}/submit`;

const submit = (body) =>
  body === undefined
    ? request(app).post(submitUrl)
    : request(app).post(submitUrl).send(body);

/** A published version with one short-text question worth 4.00. */
function version(overrides = {}) {
  return {
    id: 'v1',
    publishedAt: new Date('2026-12-01T00:00:00.000Z'),
    totalPoints: new Decimal('4.00'),
    questions: [
      {
        id: 'q1',
        position: 1,
        type: 'SHORT_TEXT',
        points: new Decimal('4.00'),
        gradingConfig: { trimWhitespace: true, caseSensitive: false },
        options: [],
        accepted: [{ value: 'OSPF' }],
      },
    ],
    ...overrides,
  };
}

/** The row shape `loadAttemptForGrading` selects, as a student's own attempt. */
function attemptRow(overrides = {}) {
  return {
    id: ATTEMPT_ID,
    status: 'IN_PROGRESS',
    revision: 3,
    studentProfileId: PROFILE_ID,
    assessmentVersionId: 'v1',
    submittedAt: null,
    // An hour out, so the deadline never interferes with a test that is not
    // about it; the deadline tests pass their own value.
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    assessmentVersion: version(),
    answers: [
      { id: 'ans-1', questionId: 'q1', textAnswer: ' ospf ', selections: [] },
    ],
    ...overrides,
  };
}

function storedResult(overrides = {}) {
  return {
    id: 'result-1',
    attemptId: ATTEMPT_ID,
    studentProfileId: PROFILE_ID,
    assessmentVersionId: 'v1',
    score: new Decimal('4.00'),
    maxScore: new Decimal('4.00'),
    percentage: new Decimal('100.00'),
    gradingEngineVersion: '1',
    computedAt: NOW,
    publishedAt: null,
    ...overrides,
  };
}

const resultCreateCall = () => txMock.attemptResult.create.mock.calls[0]?.[0];
const updateManyCall = () => txMock.attempt.updateMany.mock.calls[0]?.[0];

beforeEach(() => {
  vi.restoreAllMocks();
  loggerMock.warn.mockReset();
  loggerMock.error.mockReset();
  loggerMock.info.mockReset();

  for (const model of Object.values(prismaMock)) {
    if (typeof model !== 'function') {
      for (const method of Object.values(model)) method.mockReset();
    }
  }
  for (const model of Object.values(txMock)) {
    for (const method of Object.values(model)) method.mockReset();
  }
  prismaMock.$transaction.mockReset();

  state.user = { userId: USER_ID, role: 'USER', roles: ['USER'] };
  state.attempt = attemptRow();
  state.existingResult = null;

  // The submit path pre-reads the attempt on the global client to decide whether
  // the deadline has passed before it opens the grading transaction.
  prismaMock.attempt.findUnique.mockImplementation(async () => state.attempt);

  prismaMock.studentProfile.findUnique.mockResolvedValue({
    id: PROFILE_ID,
    userId: USER_ID,
    firstName: 'Amine',
    lastName: 'El Idrissi',
    studentNumber: 'STU-0001',
  });
  prismaMock.auditLog.create.mockResolvedValue({ id: 'audit-1' });

  txMock.attempt.findUnique.mockImplementation(async () => state.attempt);
  txMock.attemptResult.findUnique.mockImplementation(
    async () => state.existingResult,
  );
  txMock.answerGrade.create.mockResolvedValue({ id: 'grade-1' });
  txMock.attemptResult.create.mockImplementation(async ({ data }) => ({
    id: 'result-1',
    ...data,
  }));
  txMock.attempt.updateMany.mockResolvedValue({ count: 1 });

  prismaMock.$transaction.mockImplementation(async (callback) =>
    callback(txMock),
  );
});

describe('POST /api/attempts/:attemptId/submit — the happy path', () => {
  it('grades the attempt, finalises it, and answers the submission state', async () => {
    const res = await submit({ confirm: true });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('success');
    expect(res.body.data).toMatchObject({
      attemptId: ATTEMPT_ID,
      status: 'GRADED',
      alreadySubmitted: false,
      result: null,
    });
    // `submittedAt` is the instant the service stamped. The attempt had none, so
    // the service's single `now` reached both `AttemptResult.computedAt` and
    // `Attempt.submittedAt`; the response must report that same instant, not a
    // second one read from the clock here.
    expect(res.body.data.submittedAt).toBe(
      resultCreateCall().data.computedAt.toISOString(),
    );
    expect(updateManyCall().data.submittedAt).toBe(
      resultCreateCall().data.computedAt,
    );

    // It really graded: one grade row for the answer, one result, one CAS.
    expect(txMock.answerGrade.create).toHaveBeenCalledTimes(1);
    expect(txMock.answerGrade.create.mock.calls[0][0].data).toMatchObject({
      attemptId: ATTEMPT_ID,
      answerId: 'ans-1',
      questionId: 'q1',
      source: 'AUTO',
    });
    expect(
      txMock.answerGrade.create.mock.calls[0][0].data.awardedPoints.toString(),
    ).toBe('4');

    expect(resultCreateCall().data).toMatchObject({
      attemptId: ATTEMPT_ID,
      studentProfileId: PROFILE_ID,
      // A submission never publishes (BR-7.1/§ 7 is a separate decision).
      publishedAt: null,
    });
    expect(updateManyCall().data.status).toBe('GRADED');
    expect(updateManyCall().where).toMatchObject({
      id: ATTEMPT_ID,
      revision: 3,
    });
  });

  it('writes the audit row outside the transaction, after the commit', async () => {
    await submit();

    // The transaction client has no `auditLog` delegate at all, so this can only
    // have gone through the global client — i.e. after the transaction resolved.
    expect(prismaMock.auditLog.create).toHaveBeenCalledTimes(1);
    expect(prismaMock.auditLog.create.mock.calls[0][0].data).toMatchObject({
      action: 'ATTEMPT_GRADED',
      userId: USER_ID,
    });
  });

  it('accepts a body-less submission, which the contract makes optional', async () => {
    const res = await submit();

    expect(res.status).toBe(200);
    expect(res.body.data.alreadySubmitted).toBe(false);
  });

  it('never accepts points from the client', async () => {
    const spy = vi.spyOn(GradingService, 'submitAndGrade');

    const res = await submit({ score: 100, awardedPoints: 4 });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(res.body.errors)).toMatch(/score|awardedPoints/);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('POST /api/attempts/:attemptId/submit — BR-7.3 disclosure gate', () => {
  it('discloses no score, percentage or awarded value while unpublished', async () => {
    const res = await submit();

    expect(res.status).toBe(200);
    // Asserted against the serialized body: a field added later is caught here
    // even if no assertion in this file names it.
    expect(JSON.stringify(res.body)).not.toMatch(/score|percent|awarded/i);
    expect(res.body.data.result).toBeNull();
  });

  it('discloses the result once it is published', async () => {
    state.attempt = attemptRow({
      status: 'GRADED',
      submittedAt: SUBMITTED_AT,
    });
    state.existingResult = storedResult({ publishedAt: PUBLISHED_AT });

    const res = await submit();

    expect(res.status).toBe(200);
    expect(res.body.data.result).toEqual({
      score: '4.00',
      maxScore: '4.00',
      percentage: '100.00',
      published: true,
    });
  });
});

describe('POST /api/attempts/:attemptId/submit — idempotency (BR-6.5)', () => {
  it('returns the stored state for an already graded attempt and writes nothing', async () => {
    state.attempt = attemptRow({
      status: 'GRADED',
      submittedAt: SUBMITTED_AT,
    });
    state.existingResult = storedResult();

    const res = await submit();

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      attemptId: ATTEMPT_ID,
      status: 'GRADED',
      alreadySubmitted: true,
      // The stored submission timestamp is returned, not the recomputed one.
      submittedAt: SUBMITTED_AT.toISOString(),
    });

    expect(txMock.answerGrade.create).not.toHaveBeenCalled();
    expect(txMock.attemptResult.create).not.toHaveBeenCalled();
    expect(txMock.attempt.updateMany).not.toHaveBeenCalled();
    // An idempotent read is not a graded attempt: no audit row.
    expect(prismaMock.auditLog.create).not.toHaveBeenCalled();
  });
});

describe('POST /api/attempts/:attemptId/submit — ownership and state guards', () => {
  it("answers the same 404 for another student's attempt and a missing one", async () => {
    state.attempt = attemptRow({ studentProfileId: OTHER_PROFILE_ID });
    const foreign = await submit();

    state.attempt = null;
    const missing = await submit();

    expect(foreign.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(foreign.body.code).toBe('NOT_FOUND');
    expect(foreign.body.message).toBe('Attempt not found');
    // Same status, same code, same message: nothing distinguishes "exists but is
    // not yours" from "does not exist".
    expect({ ...foreign.body, requestId: null }).toEqual({
      ...missing.body,
      requestId: null,
    });

    expect(txMock.answerGrade.create).not.toHaveBeenCalled();
    expect(txMock.attempt.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a void attempt as not submittable', async () => {
    state.attempt = attemptRow({ status: 'VOID' });

    const res = await submit();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ATTEMPT_NOT_SUBMITTABLE');
    expect(txMock.answerGrade.create).not.toHaveBeenCalled();
    expect(txMock.attemptResult.create).not.toHaveBeenCalled();
  });

  it('refuses an attempt started against an unpublished version', async () => {
    state.attempt = attemptRow({
      assessmentVersion: version({ publishedAt: null }),
    });

    const res = await submit();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ATTEMPT_VERSION_NOT_PUBLISHED');
  });

  it('reports a lost compare-and-set as a conflict', async () => {
    // Nothing is asserted about the writes: the mock cannot roll back, so
    // "no rows" is PostgreSQL's guarantee (grading-service.test.js asserts the
    // transaction is abandoned). What this pins is the HTTP mapping.
    txMock.attempt.updateMany.mockResolvedValue({ count: 0 });

    const res = await submit();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ATTEMPT_SUBMIT_RACE');
  });

  it('refuses a teacher: submission is the student act', async () => {
    state.user = { userId: OTHER_USER_ID, role: 'TEACHER', roles: ['TEACHER'] };

    const res = await submit();

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ROLE_NOT_ALLOWED');
    expect(prismaMock.studentProfile.findUnique).not.toHaveBeenCalled();
  });

  it('refuses an unauthenticated caller before any grading work', async () => {
    state.user = undefined;

    const res = await submit();

    expect(res.status).toBe(401);
    expect(txMock.attempt.findUnique).not.toHaveBeenCalled();
  });
});

describe('POST /api/attempts/:attemptId/submit — GRADING_UNAVAILABLE', () => {
  const EXHAUSTED = ['q-undecidable-1'];

  beforeEach(() => {
    vi.spyOn(GradingService, 'submitAndGrade').mockRejectedValue(
      new GradingUnavailableError(EXHAUSTED),
    );
  });

  it('answers 503 with the contract code and the standard envelope', async () => {
    const res = await submit();

    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({
      status: 'error',
      code: 'GRADING_UNAVAILABLE',
    });
    expect(typeof res.body.message).toBe('string');
    expect(res.body.message.length).toBeGreaterThan(0);
    // No field-level detail: the middleware only copies array-shaped `details`,
    // and this error carries none.
    expect(res.body.errors).toBeUndefined();
  });

  it('leaks no question id and no score into the response', async () => {
    const res = await submit();

    // The envelope carries exactly four keys: no `errors[]`, and no `data` for a
    // score — or anything else — to hide in.
    expect(Object.keys(res.body).sort()).toEqual([
      'code',
      'message',
      'requestId',
      'status',
    ]);
    expect(res.body).not.toHaveProperty('data');
    expect(res.body).not.toHaveProperty('errors');

    const wire = JSON.stringify(res.body);
    expect(wire).not.toContain('q-undecidable-1');
    expect(wire).not.toMatch(/exhaustedQuestionIds/);
  });

  it('logs the undecidable ids with the attempt id and the response request id', async () => {
    const res = await submit();

    // The diagnostic is the one log line that names the failure.
    const diagnostic = loggerMock.warn.mock.calls.find(
      ([, meta]) => meta?.event === 'GRADING_UNAVAILABLE',
    );

    expect(diagnostic).toBeDefined();
    const [message, meta] = diagnostic;
    expect(message).toBe('Grading could not complete');
    expect(meta).toMatchObject({
      attemptId: ATTEMPT_ID,
      exhaustedQuestionIds: EXHAUSTED,
    });
    // Correlatable with the response the student received.
    expect(meta.requestId).toBe(res.headers['x-request-id']);
    expect(typeof meta.requestId).toBe('string');
    // Nothing from the student's work, and nothing that scores it.
    expect(JSON.stringify(meta)).not.toMatch(/ospf|textAnswer|selection/i);
    expect(JSON.stringify(meta)).not.toMatch(/score|percent|awarded/i);
  });
});
