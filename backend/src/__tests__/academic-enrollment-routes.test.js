import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `POST /api/classes/:classId/enrollments` — enroll an existing student.
 *
 * ## What this file proves
 * The endpoint's job is narrow, so the assertions concentrate on the things
 * that could go wrong around it:
 *
 * - **Create-only (BR-2.2 / BR-2.3).** `(studentProfileId, classGroupId)` is
 *   unique unconditionally, so *any* pre-existing row — `ACTIVE`, `WITHDRAWN` or
 *   `COMPLETED` — is `409 DUPLICATE_ENROLLMENT`. Reactivation is `PATCH`'s job.
 * - **History is never rewritten (BR-2.4).** No path updates, deletes or
 *   overwrites an enrollment, and no attempt/result row is touched at all.
 * - **Ownership (BR-2.9 `[C]`).** A student is reachable only through an
 *   enrollment in a class owned by the acting teacher; a foreign or unknown
 *   profile answers the identical `404` so profiles cannot be enumerated. A
 *   foreign class is `404`, never `403`.
 * - **Lifecycle (BR-1.6 `[P]`).** An `ARCHIVED` class refuses a new enrollment
 *   with `409 CLASS_ARCHIVED`, and ownership is decided *before* lifecycle so a
 *   foreign class cannot be fingerprinted by its state.
 * - **Race safety.** The pre-check and the insert are not atomic, so a `P2002`
 *   on the enrollment pair is translated to the same `409`; a `P2002` on any
 *   other index is not misreported as a duplicate enrollment.
 * - **No leakage.** A strict body rejects a client-supplied `teacherId` or
 *   `status` instead of ignoring it, and the response is an allow-list with no
 *   credential, hash or setup token anywhere in it.
 *
 * ## Isolation
 * Prisma is replaced by an in-memory mock, so importing the router constructs no
 * client and no pool. `$transaction` runs its callback against the same mock, so
 * the enrollment and its audit row are observed exactly as the service writes
 * them.
 */

const { prismaMock, state } = vi.hoisted(() => {
  const model = () => ({
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    deleteMany: vi.fn(),
    updateMany: vi.fn(),
  });

  const prismaMock = {
    classGroup: model(),
    enrollment: model(),
    attempt: model(),
    studentProfile: model(),
    user: model(),
    auditLog: model(),
    $transaction: vi.fn(),
  };

  prismaMock.$transaction.mockImplementation(async (callback) =>
    callback(prismaMock),
  );

  return { prismaMock, state: { user: undefined } };
});

vi.mock('../core/config/prisma.js', () => ({ default: prismaMock }));

// `authenticate` is stubbed so each test chooses its request context;
// `authorize` and `requirePermission` stay real so both gates are exercised.
vi.mock('../core/middlewares/auth.middleware.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    authenticate: (req, _res, next) => {
      req.user = state.user;
      next();
    },
  };
});

const { default: classRoutes } = await import(
  '../modules/academics/routes/class.routes.js'
);
const { toEnrollmentSummaryDTO } = await import(
  '../modules/academics/serializers/student.serializer.js'
);

const TEACHER_ID = 'teacher-0000-0000-0000-000000000001';
const OTHER_TEACHER_ID = 'teacher-0000-0000-0000-000000000002';
const CLASS_ID = 'class-0000-0000-0000-000000000001';
const PROFILE_ID = 'profile-0000-0000-0000-0000000000a1';
const ENROLLMENT_ID = 'enrollment-0000-0000-0000-0000000b';

const teacherContext = (permissions = ['enrollments:write']) => ({
  userId: TEACHER_ID,
  roles: ['TEACHER'],
  role: 'TEACHER',
  permissions,
});

const ownedClass = (overrides = {}) => ({
  id: CLASS_ID,
  teacherId: TEACHER_ID,
  name: 'Réseaux 1',
  status: 'ACTIVE',
  ...overrides,
});

const createdEnrollment = (overrides = {}) => ({
  id: ENROLLMENT_ID,
  studentProfileId: PROFILE_ID,
  classGroupId: CLASS_ID,
  status: 'ACTIVE',
  enrolledAt: new Date('2026-11-06T09:00:00.000Z'),
  endedAt: null,
  ...overrides,
});

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/classes', classRoutes);
  app.use((error, _req, res, _next) => {
    res.status(error.statusCode ?? 500).json({
      status: 'error',
      message: error.message,
      code: error.code ?? null,
    });
  });
  return app;
}

const enrollUrl = () => `/api/classes/${CLASS_ID}/enrollments`;

const post = (body = { studentProfileId: PROFILE_ID }, app = createApp()) =>
  request(app).post(enrollUrl()).send(body);

const createCall = () => prismaMock.enrollment.create.mock.calls[0][0];

beforeEach(() => {
  vi.clearAllMocks();

  // `clearAllMocks()` keeps implementations, so anything a test redefines with
  // `mockResolvedValueOnce` / `mockRejectedValueOnce` must be reset explicitly.
  for (const model of [
    'classGroup',
    'enrollment',
    'attempt',
    'studentProfile',
    'user',
    'auditLog',
  ]) {
    for (const method of Object.keys(prismaMock[model])) {
      prismaMock[model][method].mockReset();
    }
  }

  state.user = teacherContext();
  prismaMock.classGroup.findUnique.mockResolvedValue(ownedClass());
  // The student is reachable through one of this teacher's classes.
  prismaMock.enrollment.findFirst.mockResolvedValue({ id: 'enr-existing' });
  // …and is not yet enrolled in the target class.
  prismaMock.enrollment.findUnique.mockResolvedValue(null);
  prismaMock.enrollment.create.mockImplementation(async ({ data }) =>
    createdEnrollment({
      studentProfileId: data.studentProfileId,
      classGroupId: data.classGroupId,
      status: data.status,
    }),
  );
  prismaMock.auditLog.create.mockResolvedValue({ id: 'audit-1' });
});

describe('POST /api/classes/:classId/enrollments — success contract', () => {
  it('answers 201 with the created enrollment under `data.enrollment`', async () => {
    const res = await post();

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      status: 'success',
      data: {
        enrollment: {
          id: ENROLLMENT_ID,
          studentProfileId: PROFILE_ID,
          classGroupId: CLASS_ID,
          status: 'ACTIVE',
          enrolledAt: '2026-11-06T09:00:00.000Z',
          endedAt: null,
        },
      },
    });
  });

  it('creates exactly one ACTIVE enrollment attributed to the session teacher', async () => {
    await post();

    expect(prismaMock.enrollment.create).toHaveBeenCalledTimes(1);
    expect(createCall().data).toEqual({
      studentProfileId: PROFILE_ID,
      classGroupId: CLASS_ID,
      status: 'ACTIVE',
      createdByUserId: TEACHER_ID,
    });
  });

  it('never provisions an account or a profile — this is not POST /api/students', async () => {
    await post();

    expect(prismaMock.user.create).not.toHaveBeenCalled();
    expect(prismaMock.studentProfile.create).not.toHaveBeenCalled();
    expect(prismaMock.studentProfile.update).not.toHaveBeenCalled();
    expect(prismaMock.studentProfile.delete).not.toHaveBeenCalled();
  });

  it('runs the write and its ledger entry inside one transaction, enrollment first', async () => {
    await post();

    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(prismaMock.auditLog.create).toHaveBeenCalledTimes(1);
    expect(
      prismaMock.enrollment.create.mock.invocationCallOrder[0],
    ).toBeLessThan(prismaMock.auditLog.create.mock.invocationCallOrder[0]);
  });
});

describe('ownership — leak-free 404', () => {
  it('answers 404 for a class owned by another teacher and writes nothing', async () => {
    prismaMock.classGroup.findUnique.mockResolvedValue(
      ownedClass({ teacherId: OTHER_TEACHER_ID }),
    );

    const res = await post();

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      status: 'error',
      message: 'Class not found',
      code: null,
    });
    expect(prismaMock.enrollment.findFirst).not.toHaveBeenCalled();
    expect(prismaMock.enrollment.create).not.toHaveBeenCalled();
  });

  it('answers the identical 404 for a class that does not exist', async () => {
    prismaMock.classGroup.findUnique.mockResolvedValue(null);

    const res = await post();

    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Class not found');
  });

  it('resolves the class from the session alone, never from the body', async () => {
    await post();

    expect(prismaMock.classGroup.findUnique.mock.calls[0][0].where).toEqual({
      id: CLASS_ID,
    });
  });

  it('decides ownership before lifecycle, so a foreign ARCHIVED class is still 404', async () => {
    prismaMock.classGroup.findUnique.mockResolvedValue(
      ownedClass({ teacherId: OTHER_TEACHER_ID, status: 'ARCHIVED' }),
    );

    const res = await post();

    expect(res.status).toBe(404);
    expect(res.body.code).toBeNull();
  });
});

describe('archived class — BR-1.6', () => {
  it('rejects a new enrollment into an owned ARCHIVED class with 409', async () => {
    prismaMock.classGroup.findUnique.mockResolvedValue(
      ownedClass({ status: 'ARCHIVED' }),
    );

    const res = await post();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('CLASS_ARCHIVED');
    expect(prismaMock.enrollment.create).not.toHaveBeenCalled();
    expect(prismaMock.auditLog.create).not.toHaveBeenCalled();
  });

  it('refuses the archived class before naming any student', async () => {
    prismaMock.classGroup.findUnique.mockResolvedValue(
      ownedClass({ status: 'ARCHIVED' }),
    );

    await post();

    expect(prismaMock.enrollment.findFirst).not.toHaveBeenCalled();
  });
});

describe('student eligibility — BR-2.9 ownership chain', () => {
  it('answers 404 when the profile is not reachable through this teacher', async () => {
    prismaMock.enrollment.findFirst.mockResolvedValue(null);

    const res = await post();

    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Student not found');
    expect(prismaMock.enrollment.create).not.toHaveBeenCalled();
  });

  it('scopes reachability by the acting teacher, not by the client', async () => {
    await post();

    expect(prismaMock.enrollment.findFirst.mock.calls[0][0].where).toEqual({
      studentProfileId: PROFILE_ID,
      classGroup: { teacherId: TEACHER_ID },
    });
  });

  it('accepts any enrollment status as proof of reachability', async () => {
    await post();

    // A WITHDRAWN or COMPLETED enrollment in another class must still make the
    // student reachable, so no status filter may be applied here.
    expect(
      prismaMock.enrollment.findFirst.mock.calls[0][0].where,
    ).not.toHaveProperty('status');
  });

  it('answers the same 404 for a foreign profile as for an unknown one', async () => {
    // A profile owned by another teacher and a profile that does not exist are
    // indistinguishable to the reachability query, so the two responses must be
    // byte-identical — otherwise the endpoint enumerates foreign profiles.
    prismaMock.enrollment.findFirst.mockResolvedValue(null);

    const foreign = await post({ studentProfileId: 'profile-owned-elsewhere' });
    const unknown = await post({
      studentProfileId: 'profile-that-does-not-exist',
    });

    expect(foreign.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(foreign.body).toEqual(unknown.body);
  });
});

describe('duplicate enrollment — BR-2.2 / BR-2.3', () => {
  it.each([
    'ACTIVE',
    'WITHDRAWN',
    'COMPLETED',
  ])('answers 409 DUPLICATE_ENROLLMENT for an existing %s enrollment', async (status) => {
    prismaMock.enrollment.findUnique.mockResolvedValue({
      id: 'enr-existing',
      status,
    });

    const res = await post();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('DUPLICATE_ENROLLMENT');
    expect(prismaMock.enrollment.create).not.toHaveBeenCalled();
  });

  it('names reactivation as the next step when the existing row is not ACTIVE', async () => {
    prismaMock.enrollment.findUnique.mockResolvedValue({
      id: 'enr-existing',
      status: 'WITHDRAWN',
    });

    const res = await post();

    expect(res.body.message).toMatch(/reactivate/i);
  });

  it('looks the duplicate up by the unique pair, not by a single column', async () => {
    await post();

    expect(prismaMock.enrollment.findUnique.mock.calls[0][0].where).toEqual({
      studentProfileId_classGroupId: {
        studentProfileId: PROFILE_ID,
        classGroupId: CLASS_ID,
      },
    });
  });

  it('translates a lost race (P2002 on the pair) into the same 409', async () => {
    prismaMock.enrollment.create.mockRejectedValue(
      Object.assign(new Error('Unique constraint failed'), {
        code: 'P2002',
        meta: { target: ['studentProfileId', 'classGroupId'] },
      }),
    );

    const res = await post();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('DUPLICATE_ENROLLMENT');
  });

  it('also recognises the constraint-name shape of the same violation', async () => {
    prismaMock.enrollment.create.mockRejectedValue(
      Object.assign(new Error('Unique constraint failed'), {
        code: 'P2002',
        meta: { target: 'enrollments_studentProfileId_classGroupId_key' },
      }),
    );

    const res = await post();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('DUPLICATE_ENROLLMENT');
  });

  it('does not misreport a P2002 on an unrelated index as a duplicate enrollment', async () => {
    prismaMock.enrollment.create.mockRejectedValue(
      Object.assign(new Error('Unique constraint failed'), {
        code: 'P2002',
        meta: { target: ['someOtherIndex'] },
      }),
    );

    const res = await post();

    expect(res.status).toBe(500);
    expect(res.body.code).not.toBe('DUPLICATE_ENROLLMENT');
  });

  it('propagates a non-unique database failure untouched', async () => {
    prismaMock.enrollment.create.mockRejectedValue(
      new Error('database is down'),
    );

    const res = await post();

    expect(res.status).toBe(500);
    expect(res.body.message).toBe('database is down');
    expect(res.body.code).toBeNull();
  });
});

describe('history and attempts are preserved — BR-2.4', () => {
  it('never updates, deletes or overwrites an enrollment on the success path', async () => {
    await post();

    expect(prismaMock.enrollment.update).not.toHaveBeenCalled();
    expect(prismaMock.enrollment.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.enrollment.delete).not.toHaveBeenCalled();
    expect(prismaMock.enrollment.deleteMany).not.toHaveBeenCalled();
  });

  it('leaves an existing enrollment completely untouched on a duplicate', async () => {
    prismaMock.enrollment.findUnique.mockResolvedValue({
      id: 'enr-existing',
      status: 'WITHDRAWN',
    });

    await post();

    expect(prismaMock.enrollment.create).not.toHaveBeenCalled();
    expect(prismaMock.enrollment.update).not.toHaveBeenCalled();
    expect(prismaMock.enrollment.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.enrollment.delete).not.toHaveBeenCalled();
    expect(prismaMock.enrollment.deleteMany).not.toHaveBeenCalled();
  });

  it('touches no attempt or result row on any path', async () => {
    await post();
    prismaMock.enrollment.create.mockRejectedValue(
      Object.assign(new Error('Unique constraint failed'), {
        code: 'P2002',
        meta: { target: ['studentProfileId', 'classGroupId'] },
      }),
    );
    await post();

    for (const method of Object.keys(prismaMock.attempt)) {
      expect(prismaMock.attempt[method]).not.toHaveBeenCalled();
    }
  });
});

describe('audit — ENROLLMENT_CREATED', () => {
  it('records the enrollment once, attributed to the acting teacher', async () => {
    await post();

    expect(prismaMock.auditLog.create).toHaveBeenCalledTimes(1);

    const { data } = prismaMock.auditLog.create.mock.calls[0][0];

    expect(data.action).toBe('ENROLLMENT_CREATED');
    expect(data.userId).toBe(TEACHER_ID);
    expect(data.details).toEqual({
      enrollmentId: ENROLLMENT_ID,
      studentProfileId: PROFILE_ID,
      classGroupId: CLASS_ID,
    });
  });

  it('carries no credential, hash or setup token in the audit row', async () => {
    await post();

    const { data } = prismaMock.auditLog.create.mock.calls[0][0];
    const serialized = JSON.stringify(data);

    for (const forbidden of [
      'password',
      'temporaryPassword',
      'hash',
      'setupToken',
      'student.invalid',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it.each([
    ['an archived class', () => ownedClass({ status: 'ARCHIVED' })],
    ['a foreign class', () => ownedClass({ teacherId: OTHER_TEACHER_ID })],
  ])('writes no audit row when %s is refused', async (_label, makeClass) => {
    prismaMock.classGroup.findUnique.mockResolvedValue(makeClass());

    await post();

    expect(prismaMock.auditLog.create).not.toHaveBeenCalled();
  });

  it('writes no audit row for a duplicate or an unreachable student', async () => {
    prismaMock.enrollment.findUnique.mockResolvedValue({
      id: 'enr-existing',
      status: 'ACTIVE',
    });
    await post();
    expect(prismaMock.auditLog.create).not.toHaveBeenCalled();

    prismaMock.enrollment.findUnique.mockResolvedValue(null);
    prismaMock.enrollment.findFirst.mockResolvedValue(null);
    await post();
    expect(prismaMock.auditLog.create).not.toHaveBeenCalled();
  });
});

describe('permission and authentication gates', () => {
  it('refuses a caller without enrollments:write', async () => {
    state.user = teacherContext([]);

    const res = await post();

    expect(res.status).toBe(403);
    expect(prismaMock.enrollment.create).not.toHaveBeenCalled();
  });

  it.each([
    ['enrollments:read'],
    ['classes:write'],
    ['students:write'],
  ])('does not accept %s as a substitute for enrollments:write', async (permission) => {
    state.user = teacherContext([permission]);

    const res = await post();

    expect(res.status).toBe(403);
    expect(prismaMock.enrollment.create).not.toHaveBeenCalled();
  });

  it('refuses an unauthenticated request', async () => {
    state.user = undefined;

    const res = await post();

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(prismaMock.enrollment.create).not.toHaveBeenCalled();
  });
});

describe('body validation', () => {
  it.each([
    ['a missing studentProfileId', {}],
    ['an empty studentProfileId', { studentProfileId: '' }],
    ['a blank studentProfileId', { studentProfileId: '   ' }],
    ['a non-string studentProfileId', { studentProfileId: 42 }],
    ['an over-long studentProfileId', { studentProfileId: 'x'.repeat(65) }],
  ])('rejects %s with 400', async (_label, body) => {
    const res = await post(body);

    expect(res.status).toBe(400);
    expect(prismaMock.enrollment.create).not.toHaveBeenCalled();
  });

  it.each([
    [
      'teacherId',
      { studentProfileId: PROFILE_ID, teacherId: OTHER_TEACHER_ID },
    ],
    ['status', { studentProfileId: PROFILE_ID, status: 'WITHDRAWN' }],
    [
      'endedAt',
      { studentProfileId: PROFILE_ID, endedAt: new Date().toISOString() },
    ],
    ['classGroupId', { studentProfileId: PROFILE_ID, classGroupId: 'other' }],
    ['an unknown field', { studentProfileId: PROFILE_ID, anything: true }],
  ])('rejects a client-supplied %s instead of silently ignoring it', async (_l, body) => {
    const res = await post(body);

    expect(res.status).toBe(400);
    expect(prismaMock.enrollment.create).not.toHaveBeenCalled();
  });

  it('reaches no model at all when the body is invalid', async () => {
    await post({});

    expect(prismaMock.classGroup.findUnique).not.toHaveBeenCalled();
  });
});

describe('response serialization', () => {
  it('exposes only the allow-listed enrollment fields', async () => {
    const res = await post();

    expect(Object.keys(res.body.data.enrollment).sort()).toEqual([
      'classGroupId',
      'endedAt',
      'enrolledAt',
      'id',
      'status',
      'studentProfileId',
    ]);
  });

  it('carries no credential, hash, setup token or placeholder email anywhere', async () => {
    const res = await post();

    const serialized = JSON.stringify(res.body);

    for (const forbidden of [
      'password',
      'temporaryPasswordHash',
      'setupToken',
      'hash',
      'student.invalid',
      'failedLoginAttempts',
      'lockUntil',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('reuses the established enrollment DTO rather than inventing a shape', () => {
    expect(toEnrollmentSummaryDTO(createdEnrollment())).toEqual({
      id: ENROLLMENT_ID,
      studentProfileId: PROFILE_ID,
      classGroupId: CLASS_ID,
      status: 'ACTIVE',
      enrolledAt: '2026-11-06T09:00:00.000Z',
      endedAt: null,
    });
    expect(toEnrollmentSummaryDTO(null)).toBeNull();
  });
});

describe('documented error codes', () => {
  it('pins the exported codes to the values api_contracts.md names', async () => {
    const { CLASS_ARCHIVED_CODE, DUPLICATE_ENROLLMENT_CODE } = await import(
      '../modules/academics/services/enrollment.service.js'
    );

    // The wire values are asserted literally throughout this file; this pins the
    // reusable constants to those same values so the two cannot drift.
    expect(DUPLICATE_ENROLLMENT_CODE).toBe('DUPLICATE_ENROLLMENT');
    expect(CLASS_ARCHIVED_CODE).toBe('CLASS_ARCHIVED');
  });
});
