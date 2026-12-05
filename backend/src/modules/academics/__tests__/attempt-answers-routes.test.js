/**
 * `POST /api/attempts/:attemptId/answers` — the autosave vertical slice.
 *
 * Focused, DB-free and leak-aware. The shared Prisma client is replaced by a
 * mock, so importing the router constructs no client and opens no pool; the real
 * router, the real `authorize`, the real `validate`, the real limiter and the
 * real central error handler all run, and only `authenticate` and the logger are
 * stubbed.
 *
 * The suite pins the clauses of `business_rules.md` § 5.1 that a happy-path test
 * would leave untested:
 *
 * 1. **The batch is atomic (BR-5.10).** An unknown question id, a bad option, a
 *    text answer on a choice question or a duplicate entry answers `400` and
 *    leaves no write behind — no answer row, no selection, and no revision bump.
 * 2. **Saving is an idempotent upsert (BR-5.13).** The same batch twice updates
 *    one row through `answer.upsert` on the compound key and never inserts a
 *    second; selections are deleted before they are re-created, so a re-save
 *    replaces rather than appends.
 * 3. **Clearing deletes (BR-5.13).** An empty text or an empty selection set
 *    removes the answer row instead of storing an empty one.
 * 4. **The revision advances once per accepted batch (BR-5.14).** A stale
 *    `baseRevision` is still accepted and merely reported as `conflict: true` —
 *    optimistic rejection is what the rule forbids — and the increment is guarded
 *    on the status, never on the revision.
 * 5. **Ownership is non-disclosing.** Another student's attempt and a missing one
 *    answer the same `404`, so attempt ids cannot be probed (this is where the
 *    contract's `403` would have leaked existence).
 * 6. **No grading data crosses either way.** `score`, `points`,
 *    `awardedPoints`-style fields are refused at the edge, and the response
 *    carries state only — no answer text, no selection, no correctness
 *    (BR-5.15).
 *
 * The suite also pins one **known gap** deliberately: BR-5.9's
 * `expiresAt + ATTEMPT_SUBMIT_GRACE_SECONDS` deadline is not enforced, because
 * the grace value does not exist in the configuration and there is no
 * on-demand finalization path. The test that records it will fail the day that
 * limit is introduced, which is exactly what should happen.
 */

import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { prismaMock, txMock, loggerMock, calls } = vi.hoisted(() => {
  const record = [];

  const model = () => ({
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    createMany: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    upsert: vi.fn(),
    delete: vi.fn(),
    deleteMany: vi.fn(),
  });

  const prisma = {
    attempt: model(),
    answer: model(),
    answerSelection: model(),
    answerGrade: model(),
    attemptResult: model(),
    auditLog: model(),
    studentProfile: model(),
    $transaction: vi.fn(),
  };

  // A different object from the global client, so a write that fell back to
  // `prisma` inside the transaction would be caught instead of hidden.
  const tx = {
    attempt: { findUnique: vi.fn(), updateMany: vi.fn() },
    answer: { upsert: vi.fn(), deleteMany: vi.fn() },
    answerSelection: { deleteMany: vi.fn(), createMany: vi.fn() },
    attemptResult: { findUnique: vi.fn(), create: vi.fn() },
    answerGrade: { create: vi.fn() },
    // SELECT … FOR UPDATE at the top of the finalization transaction.
    $queryRaw: vi.fn(),
  };

  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };

  return { prismaMock: prisma, txMock: tx, loggerMock: logger, calls: record };
});

vi.mock('../../../core/config/prisma.js', () => ({ default: prismaMock }));
vi.mock('../../../core/utils/logger.js', () => ({ logger: loggerMock }));

vi.mock(
  '../../../core/middlewares/auth.middleware.js',
  async (importOriginal) => {
    const actual = await importOriginal();

    return {
      ...actual,
      // Only the token check. `authorize` stays real, so a role regression still
      // fails here and an unauthenticated request still gets its real `401`.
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
import { GradingService } from '../services/grading.service.js';

const ATTEMPT_ID = 'attempt-0000-0000-0000-0000000000a1';
const PROFILE_ID = 'profile-0000-0000-0000-0000000000b2';
const OTHER_PROFILE_ID = 'profile-0000-0000-0000-0000000000c3';
const USER_ID = 'user-0000-0000-0000-0000000000d4';
const OTHER_USER_ID = 'user-0000-0000-0000-0000000000e5';

const STORED_REVISION = 4;
// Relative to the real clock: the deadline is now enforced, so a fixed date in
// the past would make every batch in this suite late. The runner itself is
// tested either side of the boundary in ttempt-deadline.test.js and
// grading-service.test.js, with an injected clock.
const EXPIRES_AT = new Date(Date.now() + 60 * 60 * 1000);
const PAST_DEADLINE = new Date(Date.now() - 60 * 60 * 1000);

const state = { user: undefined, attempt: null };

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
const autosaveUrl = `/api/attempts/${ATTEMPT_ID}/answers`;

const save = (body) => request(app).post(autosaveUrl).send(body);

/** One question of each answer shape this suite exercises. */
function questions() {
  return [
    {
      id: 'q-single',
      type: 'SINGLE_CHOICE',
      options: [{ id: 'o1' }, { id: 'o2' }],
    },
    {
      id: 'q-multi',
      type: 'MULTIPLE_CHOICE',
      options: [{ id: 'o3' }, { id: 'o4' }, { id: 'o5' }],
    },
    {
      id: 'q-text',
      type: 'CISCO_CLI',
      options: [],
    },
    {
      id: 'q-tf',
      type: 'TRUE_FALSE',
      options: [{ id: 'o6' }, { id: 'o7' }],
    },
  ];
}

function attemptRow(overrides = {}) {
  return {
    id: ATTEMPT_ID,
    status: 'IN_PROGRESS',
    revision: STORED_REVISION,
    studentProfileId: PROFILE_ID,
    expiresAt: EXPIRES_AT,
    assessmentVersion: { id: 'v1', questions: questions() },
    ...overrides,
  };
}

const upsertCall = () => txMock.answer.upsert.mock.calls[0]?.[0];
const updateManyCall = () => txMock.attempt.updateMany.mock.calls[0]?.[0];
// The finalization runs in its own transaction and is exercised directly in
// `grading-service.test.js`; here the route contract is only that a late save
// *asks* for it, so the method is stubbed and the call is measured.
let spyFinalize;

const selectionCreate = () =>
  txMock.answerSelection.createMany.mock.calls[0]?.[0];

beforeEach(() => {
  vi.restoreAllMocks();
  calls.length = 0;
  for (const logger of Object.values(loggerMock)) logger.mockReset();

  for (const model of Object.values(prismaMock)) {
    if (typeof model !== 'function') {
      for (const method of Object.values(model)) method.mockReset();
    }
  }
  for (const model of Object.values(txMock)) {
    // `$queryRaw` is a function of its own, not a model of methods.
    if (typeof model === 'function') {
      model.mockReset();
      continue;
    }
    for (const method of Object.values(model)) method.mockReset();
  }
  // Re-armed after `restoreAllMocks`, and stubbed: this suite asserts that the
  // request *asks* for finalization, not what finalization itself writes.
  spyFinalize = vi
    .spyOn(GradingService, 'finalizeExpiredAttempt')
    .mockResolvedValue({ outcome: 'finalized' });
  prismaMock.$transaction.mockReset();

  state.user = { userId: USER_ID, role: 'USER', roles: ['USER'] };
  state.attempt = attemptRow();

  prismaMock.studentProfile.findUnique.mockResolvedValue({
    id: PROFILE_ID,
    userId: USER_ID,
    firstName: 'Amine',
    lastName: 'El Idrissi',
    studentNumber: 'STU-0001',
  });

  txMock.attempt.findUnique.mockImplementation(async () => state.attempt);

  // The write order is what proves "replace, never append", so every step is
  // recorded as it happens rather than asserted from `mock.calls` order alone.
  txMock.answer.upsert.mockImplementation(async (args) => {
    calls.push({ method: 'answer.upsert', args });
    return { id: 'answer-row-1' };
  });
  txMock.answer.deleteMany.mockImplementation(async (args) => {
    calls.push({ method: 'answer.deleteMany', args });
    return { count: 1 };
  });
  txMock.answerSelection.deleteMany.mockImplementation(async (args) => {
    calls.push({ method: 'answerSelection.deleteMany', args });
    return { count: 1 };
  });
  txMock.answerSelection.createMany.mockImplementation(async (args) => {
    calls.push({ method: 'answerSelection.createMany', args });
    return { count: args.data.length };
  });
  txMock.attempt.updateMany.mockImplementation(async (args) => {
    calls.push({ method: 'attempt.updateMany', args });
    return { count: 1 };
  });

  prismaMock.$transaction.mockImplementation(async (callback) =>
    callback(txMock),
  );
});

describe('POST /api/attempts/:attemptId/answers — the happy path', () => {
  it('stores a text answer and returns the new revision state', async () => {
    const res = await save({
      baseRevision: STORED_REVISION,
      answers: [{ questionId: 'q-text', textAnswer: 'interface Gi0/1' }],
    });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('success');
    expect(res.body.data).toEqual({
      revision: STORED_REVISION + 1,
      savedAt: updateManyCall().data.lastSavedAt.toISOString(),
      expiresAt: EXPIRES_AT.toISOString(),
      conflict: false,
      rejected: [],
    });

    // The upsert is keyed on the compound unique, which is what makes a repeat
    // an update rather than a second row.
    expect(upsertCall().where).toEqual({
      attemptId_questionId: { attemptId: ATTEMPT_ID, questionId: 'q-text' },
    });
    expect(upsertCall().create).toMatchObject({
      attemptId: ATTEMPT_ID,
      questionId: 'q-text',
      textAnswer: 'interface Gi0/1',
    });
    expect(upsertCall().update).toEqual({ textAnswer: 'interface Gi0/1' });

    // BR-5.14: one increment per accepted batch, guarded on the status only.
    expect(updateManyCall().where).toEqual({
      id: ATTEMPT_ID,
      status: 'IN_PROGRESS',
    });
    expect(updateManyCall().data.revision).toEqual({ increment: 1 });
  });

  it('stores a selection answer and clears any text on that row', async () => {
    await save({
      baseRevision: STORED_REVISION,
      answers: [{ questionId: 'q-single', selectedOptionIds: ['o1'] }],
    });

    expect(upsertCall().create.textAnswer).toBeNull();
    expect(calls.map((call) => call.method)).toEqual([
      'answer.upsert',
      'answerSelection.deleteMany',
      'answerSelection.createMany',
      'attempt.updateMany',
    ]);
    expect(selectionCreate().data).toEqual([
      { answerId: 'answer-row-1', optionId: 'o1' },
    ]);
  });

  it('stores a subset for a multiple-choice question', async () => {
    await save({
      baseRevision: STORED_REVISION,
      answers: [{ questionId: 'q-multi', selectedOptionIds: ['o5', 'o3'] }],
    });

    expect(selectionCreate().data.map((row) => row.optionId)).toEqual([
      'o5',
      'o3',
    ]);
  });

  it('accepts an empty batch as a no-op that still advances the revision', async () => {
    const res = await save({ baseRevision: STORED_REVISION, answers: [] });

    expect(res.status).toBe(200);
    expect(res.body.data.revision).toBe(STORED_REVISION + 1);
    expect(txMock.answer.upsert).not.toHaveBeenCalled();
    expect(txMock.answer.deleteMany).not.toHaveBeenCalled();
    // BR-5.14 counts batches, not changed rows.
    expect(txMock.attempt.updateMany).toHaveBeenCalledTimes(1);
  });
});

describe('POST /api/attempts/:attemptId/answers — idempotency (BR-5.13)', () => {
  it('updates one row for a repeated batch instead of inserting a second', async () => {
    const batch = {
      answers: [{ questionId: 'q-text', textAnswer: 'interface Gi0/1' }],
    };

    await save({ baseRevision: STORED_REVISION, ...batch });

    // The stored row now carries the new revision, as the database would.
    state.attempt = attemptRow({ revision: STORED_REVISION + 1 });

    const second = await save({ baseRevision: STORED_REVISION + 1, ...batch });

    expect(second.status).toBe(200);
    expect(second.body.data.revision).toBe(STORED_REVISION + 2);
    expect(txMock.answer.upsert).toHaveBeenCalledTimes(2);
    // Both saves address the same compound key: no second row is possible.
    expect(txMock.answer.upsert.mock.calls[0][0].where).toEqual(
      txMock.answer.upsert.mock.calls[1][0].where,
    );
    // The global client was never used to create an answer row.
    expect(prismaMock.answer.create).not.toHaveBeenCalled();
  });

  it('replaces selections rather than appending them', async () => {
    await save({
      baseRevision: STORED_REVISION,
      answers: [{ questionId: 'q-multi', selectedOptionIds: ['o3', 'o4'] }],
    });

    const order = calls.map((call) => call.method);
    expect(order.indexOf('answerSelection.deleteMany')).toBeLessThan(
      order.indexOf('answerSelection.createMany'),
    );
    expect(txMock.answerSelection.deleteMany).toHaveBeenCalledWith({
      where: { answerId: 'answer-row-1' },
    });
  });

  it('clears stale selections for a text answer without inserting any', async () => {
    await save({
      baseRevision: STORED_REVISION,
      answers: [{ questionId: 'q-text', textAnswer: 'show ip route' }],
    });

    // A fresh text answer still clears stale selections, but inserts none.
    expect(txMock.answerSelection.deleteMany).toHaveBeenCalledTimes(1);
    expect(txMock.answerSelection.createMany).not.toHaveBeenCalled();
  });
});

describe('POST /api/attempts/:attemptId/answers — clearing (BR-5.13)', () => {
  it('deletes the answer row when the text is cleared', async () => {
    const res = await save({
      baseRevision: STORED_REVISION,
      answers: [{ questionId: 'q-text', textAnswer: '' }],
    });

    expect(res.status).toBe(200);
    expect(txMock.answer.deleteMany).toHaveBeenCalledWith({
      where: { attemptId: ATTEMPT_ID, questionId: 'q-text' },
    });
    expect(txMock.answer.upsert).not.toHaveBeenCalled();
    expect(res.body.data.revision).toBe(STORED_REVISION + 1);
  });

  it('deletes the answer row when the selections are cleared', async () => {
    await save({
      baseRevision: STORED_REVISION,
      answers: [{ questionId: 'q-single', selectedOptionIds: [] }],
    });

    expect(txMock.answer.deleteMany).toHaveBeenCalledWith({
      where: { attemptId: ATTEMPT_ID, questionId: 'q-single' },
    });
    expect(txMock.answer.upsert).not.toHaveBeenCalled();
  });
});

describe('POST /api/attempts/:attemptId/answers — the batch is atomic (BR-5.10)', () => {
  it('rejects a question that is not part of this attempt, and writes nothing', async () => {
    const res = await save({
      baseRevision: STORED_REVISION,
      answers: [
        { questionId: 'q-text', textAnswer: 'show ip route' },
        { questionId: 'q-from-another-version', textAnswer: 'x' },
      ],
    });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('QUESTION_NOT_IN_VERSION');
    expect(JSON.stringify(res.body.errors)).toContain('q-from-another-version');

    // The valid entry was not saved either.
    expect(txMock.answer.upsert).not.toHaveBeenCalled();
    expect(txMock.answer.deleteMany).not.toHaveBeenCalled();
    expect(txMock.attempt.updateMany).not.toHaveBeenCalled();
  });

  it('reports every violation of one batch in a single response', async () => {
    const res = await save({
      baseRevision: STORED_REVISION,
      answers: [
        { questionId: 'q-single', selectedOptionIds: ['o1', 'o2'] },
        { questionId: 'q-text', selectedOptionIds: ['o3'] },
      ],
    });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.errors).toEqual([
      {
        field: 'answers.0.selectedOptionIds',
        message: 'This question accepts at most one option',
      },
      {
        field: 'answers.1.selectedOptionIds',
        message: 'A text question accepts no selected options',
      },
    ]);
    expect(txMock.answer.upsert).not.toHaveBeenCalled();
  });

  it('refuses an option that does not belong to the question', async () => {
    const res = await save({
      baseRevision: STORED_REVISION,
      answers: [{ questionId: 'q-single', selectedOptionIds: ['o5'] }],
    });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.errors).toEqual([
      {
        field: 'answers.0.selectedOptionIds.0',
        message: 'This option does not belong to the question',
      },
    ]);
  });

  it('refuses a text answer on a choice question', async () => {
    const res = await save({
      baseRevision: STORED_REVISION,
      answers: [{ questionId: 'q-tf', textAnswer: 'true' }],
    });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.errors[0].field).toBe('answers.0.textAnswer');
  });

  it('refuses the same question twice in one batch', async () => {
    const res = await save({
      baseRevision: STORED_REVISION,
      answers: [
        { questionId: 'q-text', textAnswer: 'a' },
        { questionId: 'q-text', textAnswer: 'b' },
      ],
    });

    expect(res.status).toBe(400);
    expect(res.body.errors[0]).toMatchObject({
      field: 'answers.1.questionId',
      message: 'The same question appears twice in one batch',
    });
  });

  it('refuses a duplicated option id', async () => {
    const res = await save({
      baseRevision: STORED_REVISION,
      answers: [{ questionId: 'q-multi', selectedOptionIds: ['o3', 'o3'] }],
    });

    expect(res.status).toBe(400);
    expect(res.body.errors[0].message).toBe('The same option appears twice');
  });
});

describe('POST /api/attempts/:attemptId/answers — no grading data crosses (BR-6.6)', () => {
  it('refuses points inside an answer entry before the service runs', async () => {
    const res = await save({
      baseRevision: STORED_REVISION,
      answers: [
        { questionId: 'q-single', selectedOptionIds: ['o1'], points: 2 },
      ],
    });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(txMock.attempt.findUnique).not.toHaveBeenCalled();
  });

  it('refuses a score at the top level of the body', async () => {
    const res = await save({
      baseRevision: STORED_REVISION,
      answers: [],
      score: 20,
    });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });

  it('requires baseRevision rather than defaulting it', async () => {
    const res = await save({ answers: [] });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });

  it('echoes state only, never the answers or any correctness', async () => {
    const res = await save({
      baseRevision: STORED_REVISION,
      answers: [{ questionId: 'q-text', textAnswer: 'interface Gi0/1' }],
    });

    expect(Object.keys(res.body.data).sort()).toEqual([
      'conflict',
      'expiresAt',
      'rejected',
      'revision',
      'savedAt',
    ]);
    const wire = JSON.stringify(res.body);
    expect(wire).not.toContain('Gi0/1');
    expect(wire).not.toMatch(/isCorrect|awarded|score/i);
  });
});

describe('POST /api/attempts/:attemptId/answers — revision and conflict (BR-5.14)', () => {
  it('accepts a stale baseRevision and reports the conflict', async () => {
    const res = await save({
      baseRevision: STORED_REVISION - 2,
      answers: [{ questionId: 'q-text', textAnswer: 'show ip route' }],
    });

    expect(res.status).toBe(200);
    expect(res.body.data.conflict).toBe(true);
    // The rule is explicit: the save is kept, not rejected.
    expect(txMock.answer.upsert).toHaveBeenCalledTimes(1);
    expect(txMock.attempt.updateMany).toHaveBeenCalledTimes(1);
  });

  it('reports a baseRevision ahead of the server as a conflict too', async () => {
    const res = await save({
      baseRevision: STORED_REVISION + 5,
      answers: [{ questionId: 'q-text', textAnswer: 'show ip route' }],
    });

    expect(res.status).toBe(200);
    expect(res.body.data.conflict).toBe(true);
  });

  it('reports no conflict when the client is in step', async () => {
    const res = await save({
      baseRevision: STORED_REVISION,
      answers: [{ questionId: 'q-text', textAnswer: 'show ip route' }],
    });

    expect(res.body.data.conflict).toBe(false);
  });

  it('refuses the batch when the attempt left IN_PROGRESS mid-write', async () => {
    // The status-guarded increment affects no row, which is how a concurrent
    // submission wins. That the answer write is then rolled back is PostgreSQL's
    // guarantee, not the mock's — the same caveat `grading-service.test.js`
    // records for its own race case.
    txMock.attempt.updateMany.mockResolvedValue({ count: 0 });

    const res = await save({
      baseRevision: STORED_REVISION,
      answers: [{ questionId: 'q-text', textAnswer: 'show ip route' }],
    });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ALREADY_SUBMITTED');
  });
});

describe('POST /api/attempts/:attemptId/answers — ownership and state guards', () => {
  it("answers the same 404 for another student's attempt and a missing one", async () => {
    state.attempt = attemptRow({ studentProfileId: OTHER_PROFILE_ID });
    const foreign = await save({ baseRevision: 0, answers: [] });

    state.attempt = null;
    const missing = await save({ baseRevision: 0, answers: [] });

    expect(foreign.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(foreign.body.message).toBe('Attempt not found');
    expect({ ...foreign.body, requestId: null }).toEqual({
      ...missing.body,
      requestId: null,
    });
  });

  it('refuses a submitted attempt', async () => {
    state.attempt = attemptRow({ status: 'SUBMITTED' });

    const res = await save({ baseRevision: STORED_REVISION, answers: [] });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ALREADY_SUBMITTED');
    expect(txMock.attempt.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a graded attempt', async () => {
    state.attempt = attemptRow({ status: 'GRADED' });

    const res = await save({ baseRevision: STORED_REVISION, answers: [] });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ALREADY_SUBMITTED');
  });

  it('refuses an expired attempt', async () => {
    state.attempt = attemptRow({ status: 'EXPIRED' });

    const res = await save({ baseRevision: STORED_REVISION, answers: [] });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ATTEMPT_EXPIRED');
  });

  it('refuses a void attempt', async () => {
    state.attempt = attemptRow({ status: 'VOID' });

    const res = await save({ baseRevision: STORED_REVISION, answers: [] });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ATTEMPT_NOT_SUBMITTABLE');
  });

  it('still saves inside the grace window', async () => {
    // BR-5.9: `now <= expiresAt + grace` is accepted. Ten seconds past the
    // deadline is still inside the 30-second window.
    state.attempt = attemptRow({ expiresAt: new Date(Date.now() - 10 * 1000) });

    const res = await save({
      baseRevision: STORED_REVISION,
      answers: [{ questionId: 'q-text', textAnswer: 'just in time' }],
    });

    expect(res.status).toBe(200);
    expect(txMock.answer.upsert).toHaveBeenCalledTimes(1);
  });

  it('refuses a save past the grace window and finalizes the attempt', async () => {
    // A minute late: the window closed 30 seconds ago.
    state.attempt = attemptRow({ expiresAt: PAST_DEADLINE });

    const res = await save({
      baseRevision: STORED_REVISION,
      answers: [{ questionId: 'q-text', textAnswer: 'late answer' }],
    });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ATTEMPT_EXPIRED');

    // The batch was not written…
    expect(txMock.answer.upsert).not.toHaveBeenCalled();
    expect(txMock.answer.deleteMany).not.toHaveBeenCalled();
    // …and the attempt was finalized, which is what BR-5.9 requires.
    expect(spyFinalize).toHaveBeenCalledTimes(1);
    expect(spyFinalize.mock.calls[0][0]).toMatchObject({
      attemptId: ATTEMPT_ID,
      studentProfileId: PROFILE_ID,
    });
  });

  it('finalizes only once when a late save is retried', async () => {
    state.attempt = attemptRow({ expiresAt: PAST_DEADLINE });

    const first = await save({ baseRevision: STORED_REVISION, answers: [] });
    const second = await save({ baseRevision: STORED_REVISION, answers: [] });

    expect(first.status).toBe(409);
    expect(second.status).toBe(409);
    // Both late requests asked for finalization; the service is what makes the
    // second a no-op, and that is proven in `grading-service.test.js`.
    expect(spyFinalize).toHaveBeenCalledTimes(2);
  });

  it('reports an attempt already marked EXPIRED without writing', async () => {
    // Defensive: `EXPIRED` is transient inside a transaction in this build, but a
    // row in that state must still be refused rather than edited.
    state.attempt = attemptRow({ status: 'EXPIRED' });

    const res = await save({ baseRevision: STORED_REVISION, answers: [] });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ATTEMPT_EXPIRED');
    expect(spyFinalize).not.toHaveBeenCalled();
    expect(txMock.attempt.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a teacher before any profile lookup', async () => {
    state.user = { userId: OTHER_USER_ID, role: 'TEACHER', roles: ['TEACHER'] };

    const res = await save({ baseRevision: 0, answers: [] });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ROLE_NOT_ALLOWED');
    expect(prismaMock.studentProfile.findUnique).not.toHaveBeenCalled();
  });

  it('refuses an unauthenticated caller before any attempt read', async () => {
    state.user = undefined;

    const res = await save({ baseRevision: 0, answers: [] });

    expect(res.status).toBe(401);
    expect(txMock.attempt.findUnique).not.toHaveBeenCalled();
  });
});
