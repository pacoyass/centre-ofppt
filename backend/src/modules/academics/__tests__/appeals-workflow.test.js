/**
 * `POST /api/appeals/:appealId/messages` and
 * `POST /api/appeals/:appealId/withdraw` — the two writes the owner ratified on
 * 2026-12-03.
 *
 * DB-free: Prisma is mocked, the real router, `authorize`, `requirePermission`,
 * `validate`, `loadStudentProfile` / `loadAttemptActor`, the write limiter and the
 * central error handler all run; only `authenticate` and the logger are stubbed.
 *
 * What the suite pins, in the decisions' own terms:
 *
 * 1. **1–4 000 characters**, measured at 0 / 1 / 4 000 / 4 001.
 * 2. **Both sides write only while the appeal is open** — `SUBMITTED` or
 *    `UNDER_REVIEW` — and a terminal appeal answers `409 APPEAL_NOT_DECIDABLE`.
 * 3. **Visibility is enforced by side**: a student's message is always
 *    `STUDENT_VISIBLE`, and asking for `INTERNAL` is refused rather than
 *    downgraded; a teacher may write either.
 * 4. **`authorSide` and identity come from the session**, never the body.
 * 5. **Withdrawal is `SUBMITTED`-only**, terminal, and frees no scope; a refusal
 *    is `409 APPEAL_NOT_WITHDRAWABLE` and writes no audit row.
 * 6. **A withdrawal and a decision cannot both win**, and a committed withdrawal
 *    audits exactly once.
 *
 * The limiter has its own file (`appeals-rate-limit.test.js`) so its in-memory
 * counter cannot leak into these tests.
 */

import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { prismaMock, txMock, loggerMock, auditMock } = vi.hoisted(() => {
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
    appealMessage: model(),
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

  // A different object from the global client, so a write that escaped the
  // transaction is caught rather than hidden.
  const tx = {
    appeal: { findUnique: vi.fn(), updateMany: vi.fn() },
    appealMessage: { create: vi.fn() },
    $queryRaw: vi.fn(),
  };

  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };

  const audit = { log: vi.fn() };

  return {
    prismaMock: prisma,
    txMock: tx,
    loggerMock: logger,
    auditMock: audit,
  };
});

vi.mock('../../../core/config/prisma.js', () => ({ default: prismaMock }));
vi.mock('../../../core/utils/logger.js', () => ({ logger: loggerMock }));
vi.mock('../../../core/utils/audit.service.js', () => ({
  AuditAction: new Proxy({}, { get: (_t, key) => String(key) }),
  AuditService: auditMock,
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

// The write limiter is proven on its own, against the real router, in
// `appeals-rate-limit.test.js`. Here it is a pass-through: this file is about
// message and withdrawal behaviour, and a ten-per-hour budget shared by every
// request in one file would turn the eleventh assertion into a `429` and hide
// what it was actually testing.
vi.mock('../middlewares/appeal-write-limiter.middleware.js', () => ({
  APPEAL_WRITE_LIMIT: { windowMs: 60 * 60 * 1000, max: 10 },
  appealWriteLimiter: (_req, _res, next) => next(),
}));

import {
  errorHandler,
  notFoundHandler,
} from '../../../core/middlewares/error.middleware.js';
import { requestIdMiddleware } from '../../../core/middlewares/request-id.middleware.js';
import appealsRoutes from '../routes/appeals.routes.js';

const PROFILE_ID = 'profile-0000-0000-0000-0000000000a1';
const OTHER_PROFILE_ID = 'profile-0000-0000-0000-0000000000a2';
const USER_ID = 'user-0000-0000-0000-0000000000b1';
const TEACHER_ID = 'teacher-0000-0000-0000-0000000000c1';
const OTHER_TEACHER_ID = 'teacher-0000-0000-0000-0000000000c2';
const APPEAL_ID = 'appeal-0000-0000-0000-0000000000e1';
const ATTEMPT_ID = 'attempt-0000-0000-0000-0000000000d1';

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

const teacher = (permissions = ['assessments:write']) => ({
  userId: TEACHER_ID,
  role: 'TEACHER',
  roles: ['TEACHER'],
  permissions,
});

/** The appeal row `addMessage`/`withdrawAppeal` read inside the transaction. */
function appealRow(overrides = {}) {
  return {
    id: APPEAL_ID,
    status: 'SUBMITTED',
    attemptId: ATTEMPT_ID,
    studentProfileId: PROFILE_ID,
    attempt: {
      assessmentVersion: {
        assessment: { id: 'assessment-1', teacherId: TEACHER_ID },
      },
    },
    ...overrides,
  };
}

const messagesUrl = `/api/appeals/${APPEAL_ID}/messages`;
const withdrawUrl = `/api/appeals/${APPEAL_ID}/withdraw`;

const postMessage = (body) => request(app).post(messagesUrl).send(body);

beforeEach(() => {
  vi.restoreAllMocks();
  for (const logger of Object.values(loggerMock)) logger.mockReset();
  auditMock.log.mockReset();
  auditMock.log.mockResolvedValue(undefined);

  for (const model of Object.values(prismaMock)) {
    if (typeof model !== 'function') {
      for (const method of Object.values(model)) method.mockReset();
    }
  }
  for (const model of Object.values(txMock)) {
    if (typeof model === 'function') {
      model.mockReset();
      continue;
    }
    for (const method of Object.values(model)) method.mockReset();
  }

  state.user = student();

  prismaMock.studentProfile.findUnique.mockResolvedValue({
    id: PROFILE_ID,
    userId: USER_ID,
    firstName: 'Amine',
    lastName: 'El Idrissi',
    studentNumber: 'STU-0001',
  });
  prismaMock.$transaction.mockImplementation(async (callback) =>
    callback(txMock),
  );

  // Inside the transaction: the appeal, then the re-read of its status after the
  // attempt lock.
  txMock.appeal.findUnique.mockResolvedValue(appealRow());
  txMock.appeal.updateMany.mockResolvedValue({ count: 1 });
  txMock.appealMessage.create.mockImplementation(async ({ data }) => ({
    id: 'message-1',
    body: data.body,
    visibility: data.visibility,
    authorSide: data.authorSide,
    createdAt: data.createdAt,
  }));

  // Outside it: the appeal as the read path returns it, for a withdraw response.
  prismaMock.appeal.findUnique.mockResolvedValue(null);
});

describe('POST /:appealId/messages — the bound is 1–4 000 (owner decision)', () => {
  it('refuses an empty message', async () => {
    const res = await postMessage({ body: '' });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(txMock.appealMessage.create).not.toHaveBeenCalled();
  });

  it('refuses a whitespace-only message, which trims to nothing', async () => {
    const res = await postMessage({ body: '    ' });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });

  it('accepts one character', async () => {
    const res = await postMessage({ body: '?' });

    expect(res.status).toBe(201);
    expect(txMock.appealMessage.create).toHaveBeenCalledTimes(1);
  });

  it('accepts exactly 4 000 characters', async () => {
    const res = await postMessage({ body: 'a'.repeat(4000) });

    expect(res.status).toBe(201);
    expect(txMock.appealMessage.create.mock.calls[0][0].data.body).toHaveLength(
      4000,
    );
  });

  it('refuses 4 001 characters', async () => {
    const res = await postMessage({ body: 'a'.repeat(4001) });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(txMock.appealMessage.create).not.toHaveBeenCalled();
  });
});

describe('POST /:appealId/messages — who writes what', () => {
  it("records the student's side and identity from the session", async () => {
    const res = await postMessage({ body: 'Pouvez-vous revérifier ?' });

    expect(res.status).toBe(201);
    expect(txMock.appealMessage.create.mock.calls[0][0].data).toMatchObject({
      appealId: APPEAL_ID,
      authorUserId: USER_ID,
      authorSide: 'STUDENT',
      visibility: 'STUDENT_VISIBLE',
      body: 'Pouvez-vous revérifier ?',
    });
    expect(res.body.data.message).toMatchObject({
      authorSide: 'STUDENT',
      visibility: 'STUDENT_VISIBLE',
    });
  });

  it('refuses INTERNAL from a student instead of downgrading it', async () => {
    const res = await postMessage({
      body: 'note',
      visibility: 'INTERNAL',
    });

    expect(res.status).toBe(403);
    expect(txMock.appealMessage.create).not.toHaveBeenCalled();
  });

  it('refuses a body that tries to name its own author side', async () => {
    const res = await postMessage({
      body: 'hello',
      authorSide: 'TEACHER',
      authorUserId: 'someone-else',
    });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(txMock.appealMessage.create).not.toHaveBeenCalled();
  });

  it('lets the owning teacher write a student-visible message', async () => {
    state.user = teacher();

    const res = await postMessage({ body: 'Je regarde cela.' });

    expect(res.status).toBe(201);
    expect(txMock.appealMessage.create.mock.calls[0][0].data).toMatchObject({
      authorUserId: TEACHER_ID,
      authorSide: 'TEACHER',
      visibility: 'STUDENT_VISIBLE',
    });
  });

  it('lets the owning teacher write an INTERNAL note (BR-8.15)', async () => {
    state.user = teacher();

    const res = await postMessage({
      body: 'Note interne : vérifier le barème.',
      visibility: 'INTERNAL',
    });

    expect(res.status).toBe(201);
    expect(txMock.appealMessage.create.mock.calls[0][0].data).toMatchObject({
      authorSide: 'TEACHER',
      visibility: 'INTERNAL',
    });
  });

  it("answers 404 for another student's appeal", async () => {
    txMock.appeal.findUnique.mockResolvedValue(
      appealRow({ studentProfileId: OTHER_PROFILE_ID }),
    );

    const res = await postMessage({ body: 'hello' });

    expect(res.status).toBe(404);
    expect(txMock.appealMessage.create).not.toHaveBeenCalled();
  });

  it('answers 404 for a teacher who does not own the assessment', async () => {
    state.user = teacher();
    txMock.appeal.findUnique.mockResolvedValue(
      appealRow({
        attempt: {
          assessmentVersion: {
            assessment: { id: 'assessment-1', teacherId: OTHER_TEACHER_ID },
          },
        },
      }),
    );

    const res = await postMessage({ body: 'hello' });

    expect(res.status).toBe(404);
    expect(txMock.appealMessage.create).not.toHaveBeenCalled();
  });
});

describe('POST /:appealId/messages — only while the appeal is open', () => {
  it('accepts a message while UNDER_REVIEW from either side', async () => {
    state.user = teacher();
    txMock.appeal.findUnique.mockResolvedValue(
      appealRow({ status: 'UNDER_REVIEW' }),
    );

    const res = await postMessage({ body: 'Encore une question.' });

    expect(res.status).toBe(201);
  });

  for (const status of ['ACCEPTED', 'REJECTED', 'WITHDRAWN', 'CLOSED']) {
    it(`refuses a message on a ${status} appeal`, async () => {
      txMock.appeal.findUnique.mockResolvedValue(appealRow({ status }));

      const res = await postMessage({ body: 'trop tard' });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('APPEAL_NOT_DECIDABLE');
      expect(txMock.appealMessage.create).not.toHaveBeenCalled();
    });
  }

  it('re-reads the status inside the transaction, after the attempt lock', async () => {
    // The first read (authorization) says SUBMITTED; the re-read — which happens
    // after the lock — says the teacher already decided. A message must not slip
    // in behind a decision that is committing.
    txMock.appeal.findUnique
      .mockResolvedValueOnce(appealRow())
      .mockResolvedValueOnce({ status: 'ACCEPTED' });

    const res = await postMessage({ body: 'trop tard' });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('APPEAL_NOT_DECIDABLE');

    // The lock is taken before the re-read, which is what orders the two.
    const lockOrder = txMock.$queryRaw.mock.invocationCallOrder[0];
    const reReadOrder = txMock.appeal.findUnique.mock.invocationCallOrder[1];
    expect(lockOrder).toBeLessThan(reReadOrder);
  });
});

describe('POST /:appealId/withdraw', () => {
  it('withdraws a SUBMITTED appeal and audits once after the commit', async () => {
    const res = await request(app).post(withdrawUrl).send({});

    expect(res.status).toBe(200);
    expect(txMock.appeal.updateMany).toHaveBeenCalledWith({
      where: { id: APPEAL_ID, status: 'SUBMITTED' },
      data: { status: 'WITHDRAWN' },
    });

    expect(auditMock.log).toHaveBeenCalledTimes(1);
    expect(auditMock.log.mock.calls[0][0]).toMatchObject({
      action: 'APPEAL_WITHDRAWN',
      userId: USER_ID,
      details: { appealId: APPEAL_ID },
    });
  });

  it('does not free the scope: the appeal row is updated, never deleted', async () => {
    await request(app).post(withdrawUrl).send({});

    // The only write is the status transition — no delete anywhere, so
    // `@@unique([attemptId, scope, answerId])` still refuses a second appeal for
    // the same scope, which is O-12's default ("no re-appeal").
    expect(txMock.appeal.updateMany).toHaveBeenCalledTimes(1);
    expect(txMock.appeal.updateMany.mock.calls[0][0].data).toEqual({
      status: 'WITHDRAWN',
    });
    // A withdrawal also leaves no decision behind: those columns mean a teacher
    // decided, and this was the student.
    expect(txMock.appeal.updateMany.mock.calls[0][0].data).not.toHaveProperty(
      'decidedAt',
    );
    expect(txMock.appeal.updateMany.mock.calls[0][0].data).not.toHaveProperty(
      'decisionMessage',
    );
  });

  it('refuses to withdraw an appeal that is no longer SUBMITTED', async () => {
    for (const status of [
      'UNDER_REVIEW',
      'ACCEPTED',
      'REJECTED',
      'WITHDRAWN',
    ]) {
      txMock.appeal.findUnique.mockResolvedValue(appealRow({ status }));

      const res = await request(app).post(withdrawUrl).send({});

      expect(res.status, status).toBe(409);
      expect(res.body.code).toBe('APPEAL_NOT_WITHDRAWABLE');
    }

    expect(txMock.appeal.updateMany).not.toHaveBeenCalled();
    // A refused withdrawal is not an event.
    expect(auditMock.log).not.toHaveBeenCalled();
  });

  it('loses the race against a decision without writing or auditing', async () => {
    // The status still reads SUBMITTED when it is loaded, but the compare-and-set
    // affects no row: the decision committed first.
    txMock.appeal.updateMany.mockResolvedValue({ count: 0 });

    const res = await request(app).post(withdrawUrl).send({});

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('APPEAL_NOT_WITHDRAWABLE');
    expect(auditMock.log).not.toHaveBeenCalled();
  });

  it("answers 404 for another student's appeal", async () => {
    txMock.appeal.findUnique.mockResolvedValue(
      appealRow({ studentProfileId: OTHER_PROFILE_ID }),
    );

    const res = await request(app).post(withdrawUrl).send({});

    expect(res.status).toBe(404);
    expect(txMock.appeal.updateMany).not.toHaveBeenCalled();
    expect(auditMock.log).not.toHaveBeenCalled();
  });

  it('refuses a teacher: withdrawal is the student act', async () => {
    state.user = teacher();

    const res = await request(app).post(withdrawUrl).send({});

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ROLE_NOT_ALLOWED');
    expect(txMock.appeal.updateMany).not.toHaveBeenCalled();
  });

  it('writes no audit row when the transaction rolls back', async () => {
    txMock.appeal.updateMany.mockRejectedValue(new Error('boom'));

    const res = await request(app).post(withdrawUrl).send({});

    expect(res.status).toBe(500);
    expect(auditMock.log).not.toHaveBeenCalled();
  });
});
