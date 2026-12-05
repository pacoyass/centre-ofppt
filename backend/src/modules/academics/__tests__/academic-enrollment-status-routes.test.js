/**
 * `PATCH /api/enrollments/:enrollmentId` — the enrollment lifecycle (BR-2.3).
 *
 * Focused, DB-free and leak-aware. The shared Prisma client is replaced by a
 * mock, so importing the router constructs no client and opens no pool; the real
 * `authorize`/`requirePermission` run, and only `authenticate` is stubbed.
 *
 * The suite pins six things beyond the happy path, because they are the parts
 * of this slice that are easiest to get subtly wrong:
 *
 * 1. **The transition graph is exactly the approved Option 2's.** `COMPLETED` is
 *    terminal, so `COMPLETED → ACTIVE` and `COMPLETED → WITHDRAWN` must stay
 *    refused, as must `WITHDRAWN → COMPLETED`; allowing either would reopen a
 *    closed lifecycle.
 * 2. **The write is a compare-and-set.** The predicate must carry the status this
 *    request read and the ownership scope, an affected-row count of zero must
 *    fail the request, and a concurrent transition must survive rather than be
 *    overwritten.
 * 3. **Nothing historical is written.** Every attempt, answer, grade, result and
 *    appeal model is asserted *never called*, and the update payload is asserted
 *    to contain only `status`, `endedAt` and `updatedAt`, so `enrolledAt` and the
 *    unique pair cannot be rewritten.
 * 4. **Everything is written through the transaction client.** `txMock` below is
 *    deliberately a different object from `prismaMock`, so an enrollment write or
 *    an audit row that fell back to the global client fails the suite instead of
 *    silently hiding a lost transaction.
 * 5. **A request that changes nothing writes no audit row** — neither a no-op nor
 *    a refused transition nor a lost race.
 * 6. **The audit row follows the confirmed write, and is strict.** Its insert is
 *    ordered after the affected-row count, and because the lifecycle opts into
 *    `{ strict: true }` an insert failure rejects the transaction instead of
 *    being swallowed: a transactional mock with real rollback semantics proves
 *    the status change is discarded with it and no `200` is returned. That
 *    proves this service's ordering and opt-in, not PostgreSQL's `ROLLBACK`,
 *    which no DB-backed test here verifies.
 */

import { readFile } from 'node:fs/promises';
import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { prismaMock, txMock } = vi.hoisted(() => {
  const model = () => ({
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    delete: vi.fn(),
    deleteMany: vi.fn(),
  });

  const mock = {
    enrollment: model(),
    classGroup: model(),
    studentProfile: model(),
    attempt: model(),
    answer: model(),
    answerGrade: model(),
    attemptResult: model(),
    gradeHistory: model(),
    appeal: model(),
    appealMessage: model(),
    auditLog: model(),
    user: model(),
    $transaction: vi.fn(),
  };

  // The transaction client. Every spy is *distinct* from the global client's,
  // so a write that fell back to `prisma` instead of `tx` would be caught rather
  // than hidden. `updateMany` is the compare-and-set the lifecycle uses, and
  // `findUnique` is how it re-reads the row it just wrote.
  const tx = {
    enrollment: { updateMany: vi.fn(), findUnique: vi.fn() },
    auditLog: { create: vi.fn() },
  };

  return { prismaMock: mock, txMock: tx };
});

vi.mock('../../../core/config/prisma.js', () => ({ default: prismaMock }));

vi.mock(
  '../../../core/middlewares/auth.middleware.js',
  async (importOriginal) => {
    const actual = await importOriginal();

    return {
      ...actual,
      // Only the token check is replaced. `authorize` and `requirePermission` are
      // the real implementations, so a permission regression still fails here.
      authenticate: (req, _res, next) => {
        if (state.user === undefined) {
          const error = new Error('Authentication is required');
          error.name = 'UnauthorizedError';
          error.statusCode = 401;
          return next(error);
        }

        req.user = state.user;
        return next();
      },
    };
  },
);

import enrollmentRoutes from '../routes/enrollment.routes.js';
import { toEnrollmentSummaryDTO } from '../serializers/student.serializer.js';
import {
  ENROLLMENT_TRANSITIONS,
  EnrollmentService,
} from '../services/enrollment.service.js';

const TEACHER_ID = 'teacher-0000-0000-0000-000000000001';
const OTHER_TEACHER_ID = 'teacher-0000-0000-0000-000000000002';
const CLASS_ID = 'class-0000-0000-0000-000000000001';
const PROFILE_ID = 'profile-0000-0000-0000-0000000000a1';
const ENROLLMENT_ID = 'enrollment-0000-0000-0000-0000000b';
const ENROLLED_AT = new Date('2026-11-06T08:00:00.000Z');
const ENDED_AT = new Date('2026-11-06T10:00:00.000Z');

/** Models this endpoint must never write, on any path. */
const HISTORY_MODELS = /** @type {const} */ ([
  'attempt',
  'answer',
  'answerGrade',
  'attemptResult',
  'gradeHistory',
  'appeal',
  'appealMessage',
]);

const state = { user: undefined };

/** The transaction-scoped spies — see the header. */
const auditCreate = txMock.auditLog.create;
const enrollmentUpdateMany = txMock.enrollment.updateMany;
const enrollmentFindUnique = txMock.enrollment.findUnique;

function teacherContext(permissions = ['enrollments:write']) {
  return { userId: TEACHER_ID, role: 'TEACHER', permissions };
}

function ownedEnrollment(status = 'ACTIVE', teacherId = TEACHER_ID) {
  return {
    id: ENROLLMENT_ID,
    studentProfileId: PROFILE_ID,
    classGroupId: CLASS_ID,
    status,
    enrolledAt: ENROLLED_AT,
    endedAt: status === 'ACTIVE' ? null : ENDED_AT,
    classGroup: { id: CLASS_ID, teacherId, status: 'ACTIVE' },
  };
}

function currentRow(status) {
  const row = ownedEnrollment(status);

  return {
    id: row.id,
    studentProfileId: row.studentProfileId,
    classGroupId: row.classGroupId,
    status: row.status,
    enrolledAt: row.enrolledAt,
    endedAt: row.endedAt,
  };
}

/** Mounts the real router with a renderer shaped like the app's error handler. */
function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/enrollments', enrollmentRoutes);
  app.use((error, _req, res, _next) => {
    res.status(error.statusCode || 500).json({
      status: 'error',
      message: error.message,
      code: error.code ?? null,
    });
  });

  return app;
}

const app = createApp();
const statusUrl = `/api/enrollments/${ENROLLMENT_ID}`;

const patch = (body = { status: 'WITHDRAWN' }) =>
  request(app).patch(statusUrl).send(body);

/** The compare-and-set the service issued, as `{ where, data }`. */
const updateManyCall = () => enrollmentUpdateMany.mock.calls[0]?.[0];

beforeEach(() => {
  vi.clearAllMocks();

  // `clearAllMocks` does not remove implementations, so every method is reset
  // explicitly before the defaults are re-applied.
  for (const model of Object.values(prismaMock)) {
    if (typeof model !== 'function') {
      for (const method of Object.values(model)) method.mockReset();
    }
  }

  prismaMock.$transaction.mockReset();
  auditCreate.mockReset();

  state.user = teacherContext();

  prismaMock.enrollment.findUnique.mockResolvedValue(ownedEnrollment('ACTIVE'));

  // The compare-and-set reports one affected row by default, so the happy paths
  // only need to override `count` when they are testing the losing side of a
  // race.
  enrollmentUpdateMany.mockReset();
  enrollmentUpdateMany.mockResolvedValue({ count: 1 });

  // The re-read mirrors read-your-own-write: it returns the row as the update
  // just left it, derived from the recorded `data` rather than hardcoded, so a
  // response assertion cannot pass against a stale status.
  enrollmentFindUnique.mockReset();
  enrollmentFindUnique.mockImplementation(async () => {
    const { data } = updateManyCall() ?? {};

    return {
      id: ENROLLMENT_ID,
      studentProfileId: PROFILE_ID,
      classGroupId: CLASS_ID,
      enrolledAt: ENROLLED_AT,
      ...data,
    };
  });

  auditCreate.mockResolvedValue({ id: 'audit-1' });
  prismaMock.$transaction.mockImplementation(async (callback) =>
    callback(txMock),
  );
});

describe('lifecycle transitions', () => {
  it('withdraws an active enrollment and stamps endedAt', async () => {
    const res = await patch({ status: 'WITHDRAWN' });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('success');
    expect(res.body.data.enrollment.status).toBe('WITHDRAWN');
    expect(updateManyCall().data.endedAt).toBeInstanceOf(Date);
    expect(res.body.data.enrollment.endedAt).toBe(
      updateManyCall().data.endedAt.toISOString(),
    );
  });

  it('completes an active enrollment and stamps endedAt', async () => {
    const res = await patch({ status: 'COMPLETED' });

    expect(res.status).toBe(200);
    expect(res.body.data.enrollment.status).toBe('COMPLETED');
    expect(updateManyCall().data.endedAt).toBeInstanceOf(Date);
  });

  it('reactivates a withdrawn enrollment and clears endedAt', async () => {
    prismaMock.enrollment.findUnique.mockResolvedValue(
      ownedEnrollment('WITHDRAWN'),
    );

    const res = await patch({ status: 'ACTIVE' });

    expect(res.status).toBe(200);
    expect(res.body.data.enrollment.status).toBe('ACTIVE');
    expect(res.body.data.enrollment.endedAt).toBeNull();
    expect(updateManyCall().data.endedAt).toBeNull();
  });

  it('refuses to reactivate a completed enrollment, because COMPLETED is terminal', async () => {
    prismaMock.enrollment.findUnique.mockResolvedValue(
      ownedEnrollment('COMPLETED'),
    );

    const res = await patch({ status: 'ACTIVE' });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('INVALID_ENROLLMENT_TRANSITION');
    expect(enrollmentUpdateMany).not.toHaveBeenCalled();
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it('targets the enrollment named by the URL, not one supplied in the body', async () => {
    await patch({ status: 'WITHDRAWN' });

    expect(prismaMock.enrollment.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: ENROLLMENT_ID } }),
    );
    expect(updateManyCall().where.id).toBe(ENROLLMENT_ID);
  });

  it('answers 200 with the established enrollment DTO shape', async () => {
    const res = await patch({ status: 'WITHDRAWN' });

    expect(Object.keys(res.body.data.enrollment).sort()).toEqual([
      'classGroupId',
      'endedAt',
      'enrolledAt',
      'id',
      'status',
      'studentProfileId',
    ]);
    expect(res.body.data.enrollment.studentProfileId).toBe(PROFILE_ID);
    expect(res.body.data.enrollment.classGroupId).toBe(CLASS_ID);
    expect(res.body.data.enrollment.enrolledAt).toBe(ENROLLED_AT.toISOString());
  });

  it('transitions only once and touches no other enrollment', async () => {
    await patch({ status: 'WITHDRAWN' });

    expect(enrollmentUpdateMany).toHaveBeenCalledTimes(1);
    expect(prismaMock.enrollment.updateMany).not.toHaveBeenCalled();
    // The write went through the transaction client, never the global one.
    expect(prismaMock.enrollment.update).not.toHaveBeenCalled();
  });
});

describe('conditional update and concurrency', () => {
  it.each([
    ['ACTIVE', 'WITHDRAWN'],
    ['ACTIVE', 'COMPLETED'],
    ['WITHDRAWN', 'ACTIVE'],
  ])('pins %s → %s on the status it read, so a stale write cannot match', async (from, to) => {
    prismaMock.enrollment.findUnique.mockResolvedValue(ownedEnrollment(from));

    await patch({ status: to });

    expect(updateManyCall().where).toMatchObject({
      id: ENROLLMENT_ID,
      status: from,
    });
  });

  it('repeats the ownership scope inside the write predicate', async () => {
    await patch({ status: 'WITHDRAWN' });

    // Ownership is not only a guard decision: the class must still belong to the
    // acting teacher at the moment of the write.
    expect(updateManyCall().where.classGroup).toEqual({
      teacherId: TEACHER_ID,
    });
  });

  it('carries exactly the three predicate fields and no more', async () => {
    await patch({ status: 'WITHDRAWN' });

    expect(Object.keys(updateManyCall().where).sort()).toEqual([
      'classGroup',
      'id',
      'status',
    ]);
  });

  it('succeeds when exactly one row is affected', async () => {
    enrollmentUpdateMany.mockResolvedValue({ count: 1 });

    const res = await patch({ status: 'WITHDRAWN' });

    expect(res.status).toBe(200);
    expect(res.body.data.enrollment.status).toBe('WITHDRAWN');
    expect(auditCreate).toHaveBeenCalledTimes(1);
  });

  it('answers 409 and writes no audit row when no row is affected', async () => {
    enrollmentUpdateMany.mockResolvedValue({ count: 0 });

    const res = await patch({ status: 'WITHDRAWN' });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('INVALID_ENROLLMENT_TRANSITION');
    expect(auditCreate).not.toHaveBeenCalled();
    expect(prismaMock.auditLog.create).not.toHaveBeenCalled();
    // Nothing was read back either: the failure is decided by the row count.
    expect(enrollmentFindUnique).not.toHaveBeenCalled();
  });

  it('never names the status that won the race', async () => {
    // The request observed ACTIVE and asked for WITHDRAWN; a concurrent request
    // moved the row to COMPLETED first. The caller must not learn that.
    enrollmentUpdateMany.mockResolvedValue({ count: 0 });

    const res = await patch({ status: 'WITHDRAWN' });

    expect(res.body.message).toContain('no longer ACTIVE');
    expect(res.body.message).not.toContain('COMPLETED');
    expect(JSON.stringify(res.body)).not.toContain('classGroup');
  });

  it('loses the race against a concurrent transition instead of overwriting it', async () => {
    // A transactional mock with real commit/rollback semantics: writes land in a
    // draft that only reaches `committed` when the callback resolves. Without
    // this, "the stale write cannot succeed" would be an untested claim.
    // The concurrent winner has already committed COMPLETED; this request is
    // still holding the ACTIVE row its guard read.
    const committed = { status: 'COMPLETED', endedAt: ENDED_AT };
    let draft = { ...committed };

    prismaMock.$transaction.mockImplementation(async (callback) => {
      // The compare-and-set the real driver performs, including the re-check
      // after a lock wait: the predicate is evaluated against the row as it is
      // now, not as this request last saw it.
      const tx = {
        enrollment: {
          updateMany: async ({ where, data }) => {
            if (where.id !== ENROLLMENT_ID) return { count: 0 };
            if (draft.status !== where.status) return { count: 0 };
            draft = { ...draft, ...data };
            return { count: 1 };
          },
          findUnique: async () => ({
            id: ENROLLMENT_ID,
            studentProfileId: PROFILE_ID,
            classGroupId: CLASS_ID,
            enrolledAt: ENROLLED_AT,
            ...draft,
          }),
        },
        auditLog: { create: async () => ({ id: 'audit-1' }) },
      };

      try {
        const result = await callback(tx);
        Object.assign(committed, draft);
        return result;
      } catch (error) {
        draft = { ...committed };
        throw error;
      }
    });

    // The guard read ACTIVE; by the time the write runs the row is COMPLETED.
    prismaMock.enrollment.findUnique.mockResolvedValue(
      ownedEnrollment('ACTIVE'),
    );

    const res = await patch({ status: 'WITHDRAWN' });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('INVALID_ENROLLMENT_TRANSITION');
    // The concurrent transition survives untouched, and no audit row claims a
    // change this request did not make.
    expect(committed.status).toBe('COMPLETED');
    expect(committed.endedAt).toBe(ENDED_AT);
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it('rolls the status update back when the strict audit insert fails', async () => {
    // The lifecycle passes `{ strict: true }`, so the insert failure propagates
    // out of `AuditService.log`, the transaction callback rejects, and the status
    // change is discarded with it. The transactional mock below is what makes
    // "rolled back" observable: writes land in a draft that only reaches
    // `committed` when the callback resolves.
    //
    // This proves the service's ordering and its opt-in, not the driver: real
    // `ROLLBACK` on PostgreSQL is unverified because no database-backed test is
    // permitted here.
    const committed = { status: 'ACTIVE', endedAt: null };
    let draft = { ...committed };
    const inserted = [];

    prismaMock.$transaction.mockImplementation(async (callback) => {
      const tx = {
        enrollment: {
          updateMany: async ({ where, data }) => {
            if (draft.status !== where.status) return { count: 0 };
            draft = { ...draft, ...data };
            return { count: 1 };
          },
          findUnique: async () => ({
            id: ENROLLMENT_ID,
            studentProfileId: PROFILE_ID,
            classGroupId: CLASS_ID,
            enrolledAt: ENROLLED_AT,
            ...draft,
          }),
        },
        auditLog: {
          create: async ({ data }) => {
            inserted.push(data);
            throw new Error('audit insert failed');
          },
        },
      };

      try {
        const result = await callback(tx);
        Object.assign(committed, draft);
        return result;
      } catch (error) {
        draft = { ...committed };
        throw error;
      }
    });

    const res = await patch({ status: 'WITHDRAWN' });

    // The insert was attempted, after the confirmed update…
    expect(inserted).toHaveLength(1);
    expect(inserted[0].action).toBe('ENROLLMENT_WITHDRAWN');
    // …and its failure aborted the change instead of being swallowed.
    expect(res.status).toBe(500);
    expect(committed.status).toBe('ACTIVE');
    expect(committed.endedAt).toBeNull();
  });

  it('returns no successful enrollment payload when the audit insert fails', async () => {
    // The rejected transaction must not be papered over by the error renderer:
    // a client that sees an error must not also receive the new state.
    const error = new Error('audit insert failed');
    auditCreate.mockRejectedValue(error);

    const res = await patch({ status: 'WITHDRAWN' });

    expect(res.status).toBe(500);
    expect(res.body.data).toBeUndefined();
    expect(res.body.enrollment).toBeUndefined();
  });

  it('does not audit before the conditional update is confirmed', async () => {
    // Zero affected rows means the state this request observed is gone; the
    // audit insert must never be reached, so no row can describe a change that
    // did not happen.
    enrollmentUpdateMany.mockResolvedValue({ count: 0 });

    const res = await patch({ status: 'WITHDRAWN' });

    expect(res.status).toBe(409);
    expect(auditCreate).not.toHaveBeenCalled();
    expect(enrollmentFindUnique).not.toHaveBeenCalled();
  });
});

describe('ownership', () => {
  it("answers 404 for another teacher's enrollment", async () => {
    prismaMock.enrollment.findUnique.mockResolvedValue(
      ownedEnrollment('ACTIVE', OTHER_TEACHER_ID),
    );

    const res = await patch();

    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Enrollment not found');
  });

  it('answers 404 for an unknown enrollment', async () => {
    prismaMock.enrollment.findUnique.mockResolvedValue(null);

    const res = await patch();

    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Enrollment not found');
  });

  it('cannot be used to tell a foreign enrollment from a missing one', async () => {
    prismaMock.enrollment.findUnique.mockResolvedValue(null);
    const unknown = await patch();

    prismaMock.enrollment.findUnique.mockResolvedValue(
      ownedEnrollment('ACTIVE', OTHER_TEACHER_ID),
    );
    const foreign = await patch();

    expect(unknown.status).toBe(404);
    expect(foreign.status).toBe(404);
    expect(foreign.body).toEqual(unknown.body);
  });

  it('resolves ownership through the class, never through the body', async () => {
    await patch({ status: 'WITHDRAWN' });

    expect(prismaMock.enrollment.findUnique).toHaveBeenCalledWith({
      where: { id: ENROLLMENT_ID },
      select: {
        id: true,
        studentProfileId: true,
        classGroupId: true,
        status: true,
        enrolledAt: true,
        endedAt: true,
        classGroup: { select: { id: true, teacherId: true, status: true } },
      },
    });
  });

  it('writes nothing when ownership fails', async () => {
    prismaMock.enrollment.findUnique.mockResolvedValue(
      ownedEnrollment('ACTIVE', OTHER_TEACHER_ID),
    );

    await patch();

    expect(enrollmentUpdateMany).not.toHaveBeenCalled();
    expect(auditCreate).not.toHaveBeenCalled();
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a client-supplied teacherId instead of honouring it', async () => {
    const res = await patch({
      status: 'WITHDRAWN',
      teacherId: OTHER_TEACHER_ID,
    });

    expect(res.status).toBe(400);
    expect(enrollmentUpdateMany).not.toHaveBeenCalled();
  });

  it('re-checks ownership inside the service, not only in the guard', async () => {
    // Reachable only by calling the service directly, so it pins the
    // defence-in-depth branch the HTTP guard would otherwise mask.
    await expect(
      EnrollmentService.updateEnrollmentStatus({
        teacherId: TEACHER_ID,
        enrollment: ownedEnrollment('ACTIVE', OTHER_TEACHER_ID),
        data: { status: 'WITHDRAWN' },
      }),
    ).rejects.toThrow('Enrollment not found');

    expect(enrollmentUpdateMany).not.toHaveBeenCalled();
  });
});

describe('permissions and authentication', () => {
  it('refuses a teacher without enrollments:write', async () => {
    state.user = teacherContext([]);

    const res = await patch();

    expect(res.status).toBe(403);
    expect(prismaMock.enrollment.findUnique).not.toHaveBeenCalled();
  });

  it.each([
    ['enrollments:read'],
    ['classes:write'],
    ['students:write'],
  ])('does not accept %s as a substitute', async (permission) => {
    state.user = teacherContext([permission]);

    const res = await patch();

    expect(res.status).toBe(403);
    expect(enrollmentUpdateMany).not.toHaveBeenCalled();
  });

  it('requires authentication', async () => {
    state.user = undefined;

    const res = await patch();

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(prismaMock.enrollment.findUnique).not.toHaveBeenCalled();
  });
});

describe('repeated and invalid transitions', () => {
  it.each([
    ['ACTIVE'],
    ['WITHDRAWN'],
    ['COMPLETED'],
  ])('treats %s → itself as a no-op', async (status) => {
    prismaMock.enrollment.findUnique.mockResolvedValue(ownedEnrollment(status));

    const res = await patch({ status });

    expect(res.status).toBe(200);
    expect(res.body.data.enrollment.status).toBe(status);
    expect(enrollmentUpdateMany).not.toHaveBeenCalled();
  });

  it('leaves the original endedAt untouched on a repeated withdrawal', async () => {
    prismaMock.enrollment.findUnique.mockResolvedValue(
      ownedEnrollment('WITHDRAWN'),
    );

    const res = await patch({ status: 'WITHDRAWN' });

    expect(res.body.data.enrollment.endedAt).toBe(ENDED_AT.toISOString());
  });

  it('writes no audit row for a request that changes nothing', async () => {
    prismaMock.enrollment.findUnique.mockResolvedValue(
      ownedEnrollment('WITHDRAWN'),
    );

    await patch({ status: 'WITHDRAWN' });

    expect(auditCreate).not.toHaveBeenCalled();
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('refuses to move a withdrawn enrollment to completed', async () => {
    prismaMock.enrollment.findUnique.mockResolvedValue(
      ownedEnrollment('WITHDRAWN'),
    );

    const res = await patch({ status: 'COMPLETED' });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('INVALID_ENROLLMENT_TRANSITION');
    expect(enrollmentUpdateMany).not.toHaveBeenCalled();
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it('refuses to move a completed enrollment to withdrawn', async () => {
    prismaMock.enrollment.findUnique.mockResolvedValue(
      ownedEnrollment('COMPLETED'),
    );

    const res = await patch({ status: 'WITHDRAWN' });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('INVALID_ENROLLMENT_TRANSITION');
    expect(enrollmentUpdateMany).not.toHaveBeenCalled();
  });

  it('encodes exactly the Option 2 transitions, with COMPLETED terminal', () => {
    // The absence of these edges is a requirement, not an omission: the owner
    // approved COMPLETED as terminal, so `WITHDRAWN → ACTIVE` is the only way
    // back and nothing leaves COMPLETED. The empty entry is asserted rather than
    // assumed, because a missing key would change how a same-status request is
    // recognised.
    expect(ENROLLMENT_TRANSITIONS).toEqual({
      ACTIVE: {
        WITHDRAWN: 'ENROLLMENT_WITHDRAWN',
        COMPLETED: 'ENROLLMENT_COMPLETED',
      },
      WITHDRAWN: { ACTIVE: 'ENROLLMENT_REACTIVATED' },
      COMPLETED: {},
    });
    expect(ENROLLMENT_TRANSITIONS.WITHDRAWN.COMPLETED).toBeUndefined();
    expect(ENROLLMENT_TRANSITIONS.COMPLETED.WITHDRAWN).toBeUndefined();
    expect(ENROLLMENT_TRANSITIONS.COMPLETED.ACTIVE).toBeUndefined();
  });
});

describe('historical data preservation', () => {
  it.each([
    ['WITHDRAWN'],
    ['COMPLETED'],
    ['ACTIVE'],
  ])('writes only status, endedAt and updatedAt on the %s path', async (status) => {
    prismaMock.enrollment.findUnique.mockResolvedValue(
      ownedEnrollment(status === 'ACTIVE' ? 'WITHDRAWN' : 'ACTIVE'),
    );

    await patch({ status });

    // `updatedAt` is in the list because a bulk `updateMany` does not fire
    // `@updatedAt`; the service sets it by hand so this write keeps maintaining
    // the column the previous `update` maintained.
    expect(Object.keys(updateManyCall().data).sort()).toEqual([
      'endedAt',
      'status',
      'updatedAt',
    ]);
    expect(updateManyCall().data).not.toHaveProperty('enrolledAt');
    expect(updateManyCall().data).not.toHaveProperty('studentProfileId');
    expect(updateManyCall().data).not.toHaveProperty('classGroupId');
    expect(updateManyCall().data).not.toHaveProperty('id');
  });

  it('never touches attempts, answers, grades, results or appeals', async () => {
    for (const status of ['WITHDRAWN', 'COMPLETED', 'ACTIVE']) {
      prismaMock.enrollment.findUnique.mockResolvedValue(
        ownedEnrollment(status === 'ACTIVE' ? 'WITHDRAWN' : 'ACTIVE'),
      );

      const res = await patch({ status });
      expect(res.status).toBe(200);
    }

    expect(enrollmentUpdateMany).toHaveBeenCalledTimes(3);

    for (const name of HISTORY_MODELS) {
      for (const method of Object.values(prismaMock[name])) {
        expect(method).not.toHaveBeenCalled();
      }
    }
  });

  it('never deletes an enrollment', async () => {
    await patch({ status: 'WITHDRAWN' });

    expect(prismaMock.enrollment.delete).not.toHaveBeenCalled();
    expect(prismaMock.enrollment.deleteMany).not.toHaveBeenCalled();
  });

  it('appends to the audit log without ever rewriting it', async () => {
    await patch({ status: 'WITHDRAWN' });

    expect(auditCreate).toHaveBeenCalledTimes(1);
    expect(prismaMock.auditLog.create).not.toHaveBeenCalled();
    expect(prismaMock.auditLog.update).not.toHaveBeenCalled();
    expect(prismaMock.auditLog.delete).not.toHaveBeenCalled();
    expect(prismaMock.auditLog.deleteMany).not.toHaveBeenCalled();
  });

  it('cannot violate the (studentProfileId, classGroupId) unique key', async () => {
    // The update writes `status`/`endedAt` only, so neither column of the sole
    // unique key is ever in play — a P2002 is unreachable on this endpoint.
    await patch({ status: 'WITHDRAWN' });

    const { data } = updateManyCall();

    expect(Object.keys(data).sort()).toEqual([
      'endedAt',
      'status',
      'updatedAt',
    ]);
    expect(data).not.toHaveProperty('studentProfileId');
    expect(data).not.toHaveProperty('classGroupId');
    expect(prismaMock.enrollment.findFirst).not.toHaveBeenCalled();
  });
});

describe('audit behaviour', () => {
  const cases = [
    ['ACTIVE', 'WITHDRAWN', 'ENROLLMENT_WITHDRAWN'],
    ['ACTIVE', 'COMPLETED', 'ENROLLMENT_COMPLETED'],
    ['WITHDRAWN', 'ACTIVE', 'ENROLLMENT_REACTIVATED'],
  ];

  it.each(cases)('records %s → %s as %s', async (from, to, action) => {
    prismaMock.enrollment.findUnique.mockResolvedValue(ownedEnrollment(from));

    await patch({ status: to });

    expect(auditCreate).toHaveBeenCalledTimes(1);
    expect(auditCreate.mock.calls[0][0].data).toMatchObject({
      userId: TEACHER_ID,
      action,
      details: {
        enrollmentId: ENROLLMENT_ID,
        studentProfileId: PROFILE_ID,
        classGroupId: CLASS_ID,
        from,
        to,
      },
    });
  });

  it('records the supplied reason and null when none is given', async () => {
    await patch({ status: 'WITHDRAWN', reason: 'Abandon en cours de module' });

    expect(auditCreate.mock.calls[0][0].data.details.reason).toBe(
      'Abandon en cours de module',
    );

    auditCreate.mockClear();
    prismaMock.enrollment.findUnique.mockResolvedValue(
      ownedEnrollment('ACTIVE'),
    );

    await patch({ status: 'WITHDRAWN' });

    expect(auditCreate.mock.calls[0][0].data.details.reason).toBeNull();
  });

  it('logs the transition through the transaction client, after the write', async () => {
    await patch({ status: 'WITHDRAWN' });

    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    // Every statement went through `tx`, never the global client.
    expect(enrollmentUpdateMany).toHaveBeenCalledTimes(1);
    expect(enrollmentFindUnique).toHaveBeenCalledTimes(1);
    expect(auditCreate).toHaveBeenCalledTimes(1);
    expect(prismaMock.enrollment.update).not.toHaveBeenCalled();
    expect(prismaMock.enrollment.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.enrollment.findUnique).toHaveBeenCalledTimes(1);
    expect(prismaMock.auditLog.create).not.toHaveBeenCalled();
  });

  it('orders the audit row after the conditional update, not merely alongside it', async () => {
    await patch({ status: 'WITHDRAWN' });

    // updateMany → (read back) → audit. The audit row may not precede the write
    // it describes, and the service must not log a transition it has not yet
    // confirmed by an affected-row count.
    expect(enrollmentUpdateMany.mock.invocationCallOrder[0]).toBeLessThan(
      enrollmentFindUnique.mock.invocationCallOrder[0],
    );
    expect(enrollmentFindUnique.mock.invocationCallOrder[0]).toBeLessThan(
      auditCreate.mock.invocationCallOrder[0],
    );
  });

  it('writes no audit row when the request is refused', async () => {
    prismaMock.enrollment.findUnique.mockResolvedValue(null);
    await patch();

    prismaMock.enrollment.findUnique.mockResolvedValue(
      ownedEnrollment('WITHDRAWN'),
    );
    await patch({ status: 'COMPLETED' });

    prismaMock.enrollment.findUnique.mockResolvedValue(
      ownedEnrollment('ACTIVE'),
    );
    enrollmentUpdateMany.mockRejectedValue(new Error('database is down'));
    await patch({ status: 'WITHDRAWN' });

    expect(auditCreate).not.toHaveBeenCalled();
    expect(prismaMock.auditLog.create).not.toHaveBeenCalled();
  });

  it('carries no credential, hash or token into the audit trail', async () => {
    await patch({ status: 'WITHDRAWN', reason: 'Retrait administratif' });

    const serialized = JSON.stringify(auditCreate.mock.calls).toLowerCase();

    for (const forbidden of [
      'password',
      'temporarypasswordhash',
      'setuptoken',
      'hash',
      'student.invalid',
      'failedloginattempts',
      'lockuntil',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });
});

describe('failure handling', () => {
  it('propagates a database failure without logging success', async () => {
    enrollmentUpdateMany.mockRejectedValue(new Error('database is down'));

    const res = await patch({ status: 'WITHDRAWN' });

    expect(res.status).toBe(500);
    expect(res.body.message).toBe('database is down');
    expect(res.body.code).toBeNull();
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it('rejects an impossible status coming from the row itself', async () => {
    // Fail closed: a status outside BR-2.3's graph is never written through.
    prismaMock.enrollment.findUnique.mockResolvedValue(
      ownedEnrollment('SUSPENDED'),
    );

    const res = await patch({ status: 'ACTIVE' });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('INVALID_ENROLLMENT_TRANSITION');
    expect(enrollmentUpdateMany).not.toHaveBeenCalled();
  });
});

describe('validation', () => {
  it.each([
    ['a missing status', {}],
    ['an unknown status', { status: 'SUSPENDED' }],
    ['a lower-case status', { status: 'withdrawn' }],
    ['a non-string status', { status: 3 }],
    ['a null status', { status: null }],
  ])('rejects %s with 400', async (_label, body) => {
    const res = await patch(body);

    expect(res.status).toBe(400);
    expect(prismaMock.enrollment.findUnique).not.toHaveBeenCalled();
    expect(enrollmentUpdateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['endedAt', { endedAt: '2026-01-01T00:00:00.000Z' }],
    ['enrolledAt', { enrolledAt: '2026-01-01T00:00:00.000Z' }],
    ['teacherId', { teacherId: OTHER_TEACHER_ID }],
    ['studentProfileId', { studentProfileId: PROFILE_ID }],
    ['classGroupId', { classGroupId: CLASS_ID }],
    ['id', { id: 'someone-elses-enrollment' }],
    ['an unknown field', { admin: true }],
  ])('rejects a client-supplied %s', async (_label, extra) => {
    const res = await patch({ status: 'WITHDRAWN', ...extra });

    expect(res.status).toBe(400);
    expect(prismaMock.enrollment.findUnique).not.toHaveBeenCalled();
    expect(enrollmentUpdateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['an empty reason', ''],
    ['a whitespace-only reason', '   '],
    ['an over-long reason', 'r'.repeat(1001)],
  ])('rejects %s', async (_label, reason) => {
    const res = await patch({ status: 'WITHDRAWN', reason });

    expect(res.status).toBe(400);
    expect(enrollmentUpdateMany).not.toHaveBeenCalled();
  });

  it('accepts a reason at the documented upper bound', async () => {
    const res = await patch({ status: 'WITHDRAWN', reason: 'r'.repeat(1000) });

    expect(res.status).toBe(200);
  });
});

describe('response serialization', () => {
  it('reuses the established enrollment DTO', () => {
    expect(toEnrollmentSummaryDTO(currentRow('WITHDRAWN'))).toEqual({
      id: ENROLLMENT_ID,
      studentProfileId: PROFILE_ID,
      classGroupId: CLASS_ID,
      status: 'WITHDRAWN',
      enrolledAt: ENROLLED_AT.toISOString(),
      endedAt: ENDED_AT.toISOString(),
    });
    expect(toEnrollmentSummaryDTO(null)).toBeNull();
  });

  it('leaks nothing internal in a lifecycle response', async () => {
    const res = await patch({ status: 'WITHDRAWN' });

    const serialized = JSON.stringify(res.body);

    for (const forbidden of [
      'password',
      'temporaryPasswordHash',
      'setupToken',
      'hash',
      'student.invalid',
      'failedLoginAttempts',
      'lockUntil',
      'teacherId',
      // The quoted key, so the bare substring inside `classGroupId` is not a
      // false positive.
      '"classGroup"',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }

    // The guard selects the owning class to prove ownership; it must never
    // survive into the response.
    expect(Object.keys(res.body.data.enrollment)).not.toContain('classGroup');
  });
});

describe('application wiring', () => {
  // This suite mounts the router directly, which would keep passing even if the
  // application never registered it. These two assertions cover the endpoint's
  // reachability in the running app.
  it('mounts the enrollment router at /api/enrollments', async () => {
    const indexSource = await readFile(
      new URL('../../../index.js', import.meta.url),
      'utf8',
    );

    expect(indexSource).toMatch(
      /from '\.\/modules\/academics\/routes\/enrollment\.routes\.js'/,
    );
    expect(indexSource).toMatch(
      /app\.use\('\/api\/enrollments', enrollmentRoutes\)/,
    );
  });

  it('exposes only the lifecycle PATCH, with no create or delete path', async () => {
    const source = await readFile(
      new URL('../routes/enrollment.routes.js', import.meta.url),
      'utf8',
    );

    // Biome wraps the call across lines, so the method and the path segment are
    // asserted separately rather than as one literal line.
    expect(source).toMatch(/router\.patch\(/);
    expect(source).toMatch(/'\/:enrollmentId'/);
    // Creation stays on `POST /api/classes/:classId/enrollments`, and BR-1.8
    // keeps every hard delete absent.
    expect(source).not.toMatch(/router\.(post|put|delete)\(/);
  });
});
