/**
 * `GET` and `PATCH /api/students/:studentProfileId` — the last two Phase 2
 * deliverables (`implementation_roadmap.md`:102), per `api_contracts.md` § 3.
 *
 * Focused, DB-free and leak-aware. The shared Prisma client is replaced by a mock,
 * so importing the router constructs no client and opens no pool; the real
 * `authorize` and `requirePermission` run, and only `authenticate` is stubbed.
 *
 * The suite pins seven things beyond the happy path:
 *
 * 1. **The ownership chain is the one in the schema.** A profile has no owner
 *    column (`DEC-1`, BR-2.1), so ownership is `StudentProfile → Enrollment →
 *    ClassGroup.teacherId`. The mock applies that filter the way the database
 *    would, which is what makes the BOLA cases below real assertions rather than
 *    assertions about a hand-written stub.
 * 2. **A foreign student and a missing student are the same response.** Both
 *    `404`, with byte-identical bodies, so the status and the payload together
 *    cannot be used to enumerate other teachers' students.
 * 3. **Nothing is published that the guard did not select.** `userId`,
 *    `studentNumberNormalized` and a credential hash are present on the row the
 *    service receives and must be absent from every response — the serializer is
 *    the last line of defence, not the query.
 * 4. **Ownership scoping is what keeps another teacher's class out of the
 *    response**, asserted both on the query the guard builds and on the body.
 * 5. **`PATCH` writes only the three editable columns.** The write payload is
 *    asserted key by key, so `studentNumber` (BR-2.12), the account email, the
 *    setup state and `updatedAt` cannot slip in — and every history model is
 *    asserted never written.
 * 6. **The audit row is in the transaction but is not strict.** A failing insert
 *    is logged and swallowed, so the primary operation still succeeds: this
 *    endpoint must not inherit the enrollment lifecycle's abort behaviour.
 * 7. **A refused request mutates nothing.** A foreign, missing, unauthenticated
 *    or unauthorised `PATCH` never reaches `$transaction`, the update or the
 *    audit insert.
 */

import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { prismaMock, txMock, state } = vi.hoisted(() => {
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
    studentProfile: model(),
    enrollment: model(),
    classGroup: model(),
    attempt: model(),
    attemptResult: model(),
    answer: model(),
    answerGrade: model(),
    gradeHistory: model(),
    appeal: model(),
    appealMessage: model(),
    auditLog: model(),
    user: model(),
    $transaction: vi.fn(),
  };

  // The transaction client. Every spy is *distinct* from the global client's, so a
  // write that fell back to `prisma` instead of `tx` is caught rather than hidden.
  const tx = {
    studentProfile: { update: vi.fn() },
    auditLog: { create: vi.fn() },
  };

  return {
    prismaMock: mock,
    txMock: tx,
    state: { user: undefined, profile: undefined },
  };
});

vi.mock('../core/config/prisma.js', () => ({ default: prismaMock }));

vi.mock('../core/utils/email.service.js', () => ({
  EmailService: {
    bestEffort: vi.fn(async (_label, send) => {
      try {
        return await send();
      } catch {
        return false;
      }
    }),

    sendEmail: vi.fn(async () => true),
    getBaseTemplate: (content) => `<html>${content}</html>`,
  },
}));

vi.mock('../core/middlewares/auth.middleware.js', async (importOriginal) => {
  const actual = await importOriginal();
  const { UnauthorizedError } = await import('../core/errors/errors.js');

  return {
    ...actual,
    // Only the token check is replaced. `authorize` and `requirePermission` are
    // the real implementations, so a permission regression still fails here.
    authenticate: (req, _res, next) => {
      if (state.user === undefined) {
        return next(
          new UnauthorizedError('Authentication is required', 'AUTH_MISSING'),
        );
      }

      req.user = state.user;
      return next();
    },
  };
});

const { default: studentRoutes } = await import(
  '../modules/academics/routes/student.routes.js'
);

const TEACHER_ID = 'teacher-0000-0000-0000-000000000001';
const OTHER_TEACHER_ID = 'teacher-0000-0000-0000-000000000002';
const PROFILE_ID = 'profile-0000-0000-0000-0000000000a1';
const UNKNOWN_PROFILE_ID = 'profile-0000-0000-0000-0000000000ff';
const USER_ID = 'user-0000-0000-0000-0000000000b1';
const CLASS_ID = 'class-0000-0000-0000-000000000001';
const OTHER_CLASS_ID = 'class-0000-0000-0000-000000000002';
const ENROLLMENT_ID = 'enrollment-0000-0000-0000-0000000b';
const OTHER_ENROLLMENT_ID = 'enrollment-0000-0000-0000-0000000c';
const STUDENT_NUMBER = 'STU-7K4M2QC9';
const PASSWORD_HASH = '$argon2id$v=19$m=65536,t=3,p=4$leaked-hash-value';
const CONTRACT_EMAIL = 'y.elamrani@ofppt.ma';
const PLACEHOLDER_EMAIL = 'a1b2c3d4e5f6g7h8@student.invalid';
const CREATED_AT = new Date('2026-09-05T09:00:00.000Z');
const UPDATED_AT = new Date('2026-09-06T09:00:00.000Z');
const ENROLLED_AT = new Date('2026-09-05T09:00:00.000Z');
const ENDED_AT = new Date('2026-11-06T10:00:00.000Z');
const ACTOR_USER_AGENT = 'vitest/student-detail';

/** Models this endpoint must never write, on any path. */
const HISTORY_MODELS = /** @type {const} */ ([
  'enrollment',
  'attempt',
  'attemptResult',
  'answer',
  'answerGrade',
  'gradeHistory',
  'appeal',
  'appealMessage',
]);

const MUTATING_METHODS = /** @type {const} */ ([
  'create',
  'update',
  'updateMany',
  'delete',
  'deleteMany',
]);

const auditCreate = txMock.auditLog.create;
const studentUpdate = txMock.studentProfile.update;
const profileFindUnique = prismaMock.studentProfile.findUnique;

function teacherContext(permissions = ['students:read', 'students:write']) {
  return { userId: TEACHER_ID, role: 'TEACHER', permissions };
}

function enrollmentRow({
  id = ENROLLMENT_ID,
  classGroupId = CLASS_ID,
  teacherId = TEACHER_ID,
  status = 'ACTIVE',
  classStatus = 'ACTIVE',
} = {}) {
  return {
    id,
    studentProfileId: PROFILE_ID,
    classGroupId,
    status,
    enrolledAt: ENROLLED_AT,
    endedAt: status === 'ACTIVE' ? null : ENDED_AT,
    classGroup: { id: classGroupId, teacherId, status: classStatus },
  };
}

/**
 * The row the ownership guard hands the service.
 *
 * It deliberately carries fields the guard never selects (`userId`,
 * `studentNumberNormalized`) and a credential hash, so the "sensitive fields
 * never appear" assertions test the serializer's allow-list rather than the
 * query's `select`.
 */
function profileRow(overrides = {}) {
  return {
    id: PROFILE_ID,
    studentNumber: STUDENT_NUMBER,
    firstName: 'Yassine',
    lastName: 'El Amrani',
    notes: null,
    createdAt: CREATED_AT,
    updatedAt: UPDATED_AT,
    user: { email: CONTRACT_EMAIL },
    enrollments: [enrollmentRow()],
    userId: USER_ID,
    studentNumberNormalized: 'STU7K4M2QC9',
    temporaryPasswordHash: PASSWORD_HASH,
    ...overrides,
  };
}

/** What `PATCH` returns: the profile projection with the update applied. */
function updatedProjection(data = {}) {
  return {
    id: PROFILE_ID,
    studentNumber: STUDENT_NUMBER,
    firstName: 'Yassine',
    lastName: 'El Amrani',
    notes: null,
    createdAt: CREATED_AT,
    updatedAt: UPDATED_AT,
    user: { email: CONTRACT_EMAIL },
    ...data,
  };
}

/** Mounts the real router with a renderer shaped like the app's error handler. */
function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/students', studentRoutes);
  app.use((error, _req, res, _next) => {
    res.status(error.statusCode || 500).json({
      status: 'error',
      message: error.message,
      code: error.code ?? null,
      // The real handler publishes `details` as `errors` when the error carries
      // structured field errors, and never adds an empty array.
      ...(error.details?.length ? { errors: error.details } : {}),
    });
  });

  return app;
}

const app = createApp();
const detailUrl = `/api/students/${PROFILE_ID}`;

const get = () => request(app).get(detailUrl);
const patch = (body) =>
  request(app).patch(detailUrl).set('User-Agent', ACTOR_USER_AGENT).send(body);

/** Every key name anywhere in a JSON payload, at any depth. */
function collectKeys(value, keys = new Set()) {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, keys);
    return keys;
  }

  if (value && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value)) {
      keys.add(key);
      collectKeys(nested, keys);
    }
  }

  return keys;
}

const updatePayload = () => studentUpdate.mock.calls[0]?.[0]?.data;
/** `AuditService.log` hands `auditLog.create` a `{ data }` envelope. */
const auditPayload = () => auditCreate.mock.calls[0]?.[0]?.data;

beforeEach(() => {
  vi.clearAllMocks();

  // `clearAllMocks` does not remove implementations, so every method is reset
  // explicitly before the defaults are reapplied.
  for (const model of Object.values(prismaMock)) {
    if (typeof model !== 'function') {
      for (const method of Object.values(model)) method.mockReset();
    }
  }

  prismaMock.$transaction.mockReset();
  studentUpdate.mockReset();
  auditCreate.mockReset();

  state.user = teacherContext();
  state.profile = profileRow();

  // A faithful stand-in for the query the guard builds: it applies the same
  // `classGroup.teacherId` filter the database would, so a foreign teacher sees an
  // empty enrollment set — and therefore the same `404` as a missing profile.
  profileFindUnique.mockReset();
  profileFindUnique.mockImplementation(async ({ select } = {}) => {
    if (!state.profile) return null;

    const actingTeacherId = select?.enrollments?.where?.classGroup?.teacherId;
    const enrollments = (state.profile.enrollments ?? []).filter(
      (enrollment) => enrollment.classGroup?.teacherId === actingTeacherId,
    );

    return { ...state.profile, enrollments };
  });

  prismaMock.attempt.findMany.mockResolvedValue([]);
  prismaMock.appeal.count.mockResolvedValue(0);

  studentUpdate.mockImplementation(async ({ data }) => updatedProjection(data));
  auditCreate.mockResolvedValue({ id: 'audit-1' });

  prismaMock.$transaction.mockImplementation(async (callback) =>
    callback(txMock),
  );
});

describe('GET /api/students/:studentProfileId — retrieval', () => {
  it('returns the profile, its enrollments and the summary', async () => {
    const res = await get();

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('success');
    expect(res.body.data.student).toMatchObject({
      id: PROFILE_ID,
      studentNumber: STUDENT_NUMBER,
      firstName: 'Yassine',
      lastName: 'El Amrani',
      notes: null,
      email: CONTRACT_EMAIL,
    });
    expect(res.body.data.student.createdAt).toBe(CREATED_AT.toISOString());
    expect(res.body.data.enrollments).toEqual([
      {
        id: ENROLLMENT_ID,
        studentProfileId: PROFILE_ID,
        classGroupId: CLASS_ID,
        status: 'ACTIVE',
        enrolledAt: ENROLLED_AT.toISOString(),
        endedAt: null,
      },
    ]);
    expect(res.body.data.summary).toEqual({
      attempts: 0,
      average: '—',
      openAppeals: 0,
    });
  });

  it('scopes the enrollment relation to the acting teacher', async () => {
    await get();

    const { select } = profileFindUnique.mock.calls[0][0];

    expect(select.enrollments.where).toEqual({
      classGroup: { teacherId: TEACHER_ID },
    });
    // The client cannot assert ownership: nothing in the request is consulted.
    expect(profileFindUnique.mock.calls[0][0].where).toEqual({
      id: PROFILE_ID,
    });
  });

  it("never publishes another teacher's class, even when the student has one", async () => {
    state.profile = profileRow({
      enrollments: [
        enrollmentRow(),
        enrollmentRow({
          id: OTHER_ENROLLMENT_ID,
          classGroupId: OTHER_CLASS_ID,
          teacherId: OTHER_TEACHER_ID,
        }),
      ],
    });

    const res = await get();

    expect(res.status).toBe(200);
    expect(res.body.data.enrollments).toHaveLength(1);
    expect(res.body.data.enrollments[0].classGroupId).toBe(CLASS_ID);
    expect(JSON.stringify(res.body)).not.toContain(OTHER_CLASS_ID);
    expect(JSON.stringify(res.body)).not.toContain(OTHER_TEACHER_ID);
  });

  it('reports an enrollment history that includes non-active states', async () => {
    state.profile = profileRow({
      enrollments: [
        enrollmentRow({ status: 'WITHDRAWN' }),
        enrollmentRow({ id: OTHER_ENROLLMENT_ID, status: 'COMPLETED' }),
      ],
    });

    const res = await get();

    expect(res.body.data.enrollments.map((row) => row.status)).toEqual([
      'WITHDRAWN',
      'COMPLETED',
    ]);
    expect(res.body.data.enrollments[0].endedAt).toBe(ENDED_AT.toISOString());
  });

  it('reads a student whose only class is archived (BR-1.6)', async () => {
    state.profile = profileRow({
      enrollments: [enrollmentRow({ classStatus: 'ARCHIVED' })],
    });

    const res = await get();

    expect(res.status).toBe(200);
    expect(res.body.data.enrollments).toHaveLength(1);
  });

  it('reports a synthetic placeholder address as null, never as an address', async () => {
    state.profile = profileRow({
      user: { email: PLACEHOLDER_EMAIL },
    });

    const res = await get();

    expect(res.body.data.student.email).toBeNull();
    expect(JSON.stringify(res.body)).not.toContain(PLACEHOLDER_EMAIL);
    expect(JSON.stringify(res.body)).not.toContain('student.invalid');
  });

  it('computes the summary from graded, published attempts only', async () => {
    prismaMock.attempt.findMany.mockResolvedValue([
      { result: { percentage: '10.00' } },
      { result: { percentage: '20.00' } },
      { result: { percentage: '15.00' } },
    ]);
    prismaMock.appeal.count.mockResolvedValue(2);

    const res = await get();

    expect(res.body.data.summary).toEqual({
      attempts: 3,
      average: '15.0',
      openAppeals: 2,
    });
  });

  it('scopes the attempt summary to the owned enrollments and to BR-10.3', async () => {
    await get();

    expect(prismaMock.attempt.findMany).toHaveBeenCalledExactlyOnceWith({
      where: {
        enrollmentId: { in: [ENROLLMENT_ID] },
        status: 'GRADED',
        result: { publishedAt: { not: null } },
      },
      select: { result: { select: { percentage: true } } },
    });
  });

  it('counts only open appeals, scoped to the student and the owned enrollments', async () => {
    await get();

    expect(prismaMock.appeal.count).toHaveBeenCalledExactlyOnceWith({
      where: {
        studentProfileId: PROFILE_ID,
        status: { in: ['SUBMITTED', 'UNDER_REVIEW'] },
        attempt: { enrollmentId: { in: [ENROLLMENT_ID] } },
      },
    });
  });

  it('answers "—" and zero attempts when nothing is graded (BR-10.6)', async () => {
    const res = await get();

    expect(res.body.data.summary.attempts).toBe(0);
    expect(res.body.data.summary.average).toBe('—');
  });

  it('issues one query per concern, never one per enrollment', async () => {
    state.profile = profileRow({
      enrollments: [
        enrollmentRow(),
        enrollmentRow({ id: OTHER_ENROLLMENT_ID }),
        enrollmentRow({ id: 'enrollment-0000-0000-0000-0000000d' }),
      ],
    });

    await get();

    expect(profileFindUnique).toHaveBeenCalledTimes(1);
    expect(prismaMock.attempt.findMany).toHaveBeenCalledTimes(1);
    expect(prismaMock.appeal.count).toHaveBeenCalledTimes(1);
  });

  it('exposes no internal or credential field', async () => {
    const res = await get();
    const keys = collectKeys(res.body);
    const body = JSON.stringify(res.body);

    for (const forbidden of [
      'userId',
      'studentNumberNormalized',
      'temporaryPasswordHash',
      'password',
      'passwordHash',
      'role',
      'permissions',
      'classGroup',
      'teacherId',
      'user',
    ]) {
      expect(keys.has(forbidden)).toBe(false);
    }

    for (const secret of [PASSWORD_HASH, USER_ID, 'argon2id', 'hash']) {
      expect(body).not.toContain(secret);
    }
  });

  it('publishes the profile, enrollment and summary at the documented path', async () => {
    const res = await get();

    expect(Object.keys(res.body.data).sort()).toEqual([
      'enrollments',
      'student',
      'summary',
    ]);
  });
});

describe('GET /api/students/:studentProfileId — ownership and access', () => {
  it("answers 404 for another teacher's student", async () => {
    state.user = {
      userId: OTHER_TEACHER_ID,
      role: 'TEACHER',
      permissions: ['students:read'],
    };

    const res = await get();

    expect(res.status).toBe(404);
    expect(res.body.status).toBe('error');
    expect(JSON.stringify(res.body)).not.toContain('Yassine');
    expect(JSON.stringify(res.body)).not.toContain(STUDENT_NUMBER);
    // The guard did run its query: the refusal is an ownership decision, not a
    // short-circuit that skipped the lookup.
    expect(profileFindUnique).toHaveBeenCalledTimes(1);
  });

  it('answers 404 identically for an unknown and a foreign identifier', async () => {
    state.profile = null;
    const unknown = await request(app).get(
      `/api/students/${UNKNOWN_PROFILE_ID}`,
    );

    // The row exists; it simply is not this caller's.
    state.profile = profileRow();
    state.user = {
      userId: OTHER_TEACHER_ID,
      role: 'TEACHER',
      permissions: ['students:read'],
    };
    const foreign = await request(app).get(
      `/api/students/${UNKNOWN_PROFILE_ID}`,
    );

    expect(unknown.status).toBe(404);
    expect(foreign.status).toBe(404);
    expect(foreign.body).toEqual(unknown.body);
  });

  it("answers 404 for a profile with no enrollment in the caller's classes", async () => {
    state.profile = profileRow({
      enrollments: [
        enrollmentRow({
          classGroupId: OTHER_CLASS_ID,
          teacherId: OTHER_TEACHER_ID,
        }),
      ],
    });

    const res = await get();

    expect(res.status).toBe(404);
  });

  it('answers 404, not 400, for a malformed identifier', async () => {
    state.profile = null;

    const res = await request(app).get(
      '/api/students/not-a-uuid-but-plausible',
    );

    expect(res.status).toBe(404);
    expect(profileFindUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'not-a-uuid-but-plausible' } }),
    );
  });

  it('answers 400 for an identifier beyond the documented bound', async () => {
    const res = await request(app).get(`/api/students/${'x'.repeat(65)}`);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.errors[0].field).toBe('params.studentProfileId');
    expect(profileFindUnique).not.toHaveBeenCalled();
  });

  it('answers 401 without a session', async () => {
    state.user = undefined;

    const res = await get();

    expect(res.status).toBe(401);
    expect(res.body.code).toBe('AUTH_MISSING');
    expect(profileFindUnique).not.toHaveBeenCalled();
  });

  it('answers 403 for a non-teaching role', async () => {
    state.user = {
      userId: TEACHER_ID,
      role: 'USER',
      permissions: ['students:read'],
    };

    const res = await get();

    expect(res.status).toBe(403);
    expect(profileFindUnique).not.toHaveBeenCalled();
  });

  it('answers 403 for a teacher without students:read', async () => {
    state.user = teacherContext(['classes:read']);

    const res = await get();

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PERMISSION_DENIED');
    expect(profileFindUnique).not.toHaveBeenCalled();
  });

  it('is not reachable with a write permission alone', async () => {
    state.user = teacherContext(['students:write']);

    const res = await get();

    expect(res.status).toBe(403);
  });
});

describe('PATCH /api/students/:studentProfileId — update', () => {
  it('updates a first name and returns the profile', async () => {
    const res = await patch({ firstName: 'Amine' });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('success');
    expect(res.body.data.student.firstName).toBe('Amine');
    expect(res.body.data.student.studentNumber).toBe(STUDENT_NUMBER);
    expect(updatePayload()).toEqual({ firstName: 'Amine' });
  });

  it('trims the values it writes', async () => {
    await patch({ firstName: '  Amine  ', lastName: '  Bennani ' });

    expect(updatePayload()).toEqual({
      firstName: 'Amine',
      lastName: 'Bennani',
    });
  });

  it('writes only the fields the caller supplied', async () => {
    await patch({ lastName: 'Bennani' });

    expect(Object.keys(updatePayload())).toEqual(['lastName']);
  });

  it('does not hand-set updatedAt, because @updatedAt fires on update', async () => {
    await patch({ firstName: 'Amine' });

    expect(updatePayload()).not.toHaveProperty('updatedAt');
    expect(studentUpdate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ where: { id: PROFILE_ID } }),
    );
  });

  it('sets notes and clears them again', async () => {
    await patch({ notes: 'Repeat year' });
    expect(updatePayload()).toEqual({ notes: 'Repeat year' });

    studentUpdate.mockClear();
    await patch({ notes: null });
    expect(updatePayload()).toEqual({ notes: null });

    studentUpdate.mockClear();
    await patch({ notes: '' });
    expect(updatePayload()).toEqual({ notes: null });
  });

  it('updates all three editable fields at once', async () => {
    const res = await patch({
      firstName: 'Amine',
      lastName: 'Bennani',
      notes: 'Transferred in',
    });

    expect(res.status).toBe(200);
    expect(updatePayload()).toEqual({
      firstName: 'Amine',
      lastName: 'Bennani',
      notes: 'Transferred in',
    });
    expect(res.body.data.student.lastName).toBe('Bennani');
    expect(res.body.data.student.notes).toBe('Transferred in');
  });

  it('writes through the transaction client, not the global one', async () => {
    await patch({ firstName: 'Amine' });

    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(studentUpdate).toHaveBeenCalledTimes(1);
    expect(prismaMock.studentProfile.update).not.toHaveBeenCalled();
  });

  it('audits the correction once, with the changed field names', async () => {
    const res = await patch({ firstName: 'Amine', notes: 'Repeat year' });

    expect(res.status).toBe(200);
    expect(auditCreate).toHaveBeenCalledTimes(1);
    expect(auditPayload()).toEqual({
      userId: TEACHER_ID,
      action: 'STUDENT_UPDATED',
      ipAddress: expect.any(String),
      userAgent: ACTOR_USER_AGENT,
      details: {
        studentProfileId: PROFILE_ID,
        fields: ['firstName', 'notes'],
      },
    });
    // The audit row travels with the update, in the same transaction: the spy that
    // fired is the transaction client's, and the global client's never did.
    expect(prismaMock.auditLog.create).not.toHaveBeenCalled();
  });

  it('never puts a value in the audit details', async () => {
    await patch({
      firstName: 'Amine',
      notes: 'Sensitive free text about the student',
    });

    const serialized = JSON.stringify(auditPayload());

    expect(serialized).not.toContain('Amine');
    expect(serialized).not.toContain('Sensitive free text');
    expect(serialized).not.toContain(STUDENT_NUMBER);
  });

  it('keeps the update when the audit insert fails, because this call is not strict', async () => {
    auditCreate.mockRejectedValue(new Error('audit insert failed'));

    const res = await patch({ firstName: 'Amine' });

    expect(res.status).toBe(200);
    expect(res.body.data.student.firstName).toBe('Amine');
    expect(studentUpdate).toHaveBeenCalledTimes(1);
  });

  it('exposes no internal or credential field in the update response', async () => {
    const res = await patch({ firstName: 'Amine' });
    const keys = collectKeys(res.body);

    expect(keys.has('userId')).toBe(false);
    expect(keys.has('temporaryPasswordHash')).toBe(false);
    expect(keys.has('studentNumberNormalized')).toBe(false);
    expect(Object.keys(res.body.data).sort()).toEqual(['student']);
    expect(Object.keys(res.body.data.student).sort()).toEqual([
      'createdAt',
      'email',
      'firstName',
      'id',
      'lastName',
      'notes',
      'studentNumber',
      'updatedAt',
    ]);
  });

  it('touches no enrollment and no academic history', async () => {
    await patch({ firstName: 'Amine' });

    for (const model of HISTORY_MODELS) {
      for (const method of MUTATING_METHODS) {
        expect(
          prismaMock[model][method],
          `${model}.${method} must not be called`,
        ).not.toHaveBeenCalled();
      }
    }

    expect(prismaMock.enrollment.findMany).not.toHaveBeenCalled();
    expect(prismaMock.attempt.findMany).not.toHaveBeenCalled();
    expect(prismaMock.appeal.count).not.toHaveBeenCalled();
  });

  it('never writes the account row', async () => {
    await patch({ firstName: 'Amine', lastName: 'Bennani' });

    for (const method of MUTATING_METHODS) {
      expect(prismaMock.user[method]).not.toHaveBeenCalled();
    }
  });
});

describe('PATCH /api/students/:studentProfileId — validation', () => {
  it('answers 400 for an empty body', async () => {
    const res = await patch({});

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.errors[0].message).toBe(
      'At least one field must be provided',
    );
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('rejects studentNumber rather than ignoring it (BR-2.12)', async () => {
    const res = await patch({ studentNumber: 'STU-ZZZZZZZZ' });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    // Zod's `unrecognized_keys` issue carries the strict object's own path, so the
    // reported field is `body` and not the offending key. That is the same shape
    // `POST /api/students` already answers for the same rule, so this endpoint
    // stays consistent with it rather than diverging.
    expect(res.body.errors[0].field).toBe('body');
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    ['email', { email: 'other@ofppt.ma' }],
    ['userId', { userId: OTHER_TEACHER_ID }],
    ['role', { role: 'TEACHER' }],
    ['status', { status: 'ACTIVE' }],
    ['classGroupId', { classGroupId: OTHER_CLASS_ID }],
    ['id', { id: OTHER_TEACHER_ID }],
    ['studentNumberNormalized', { studentNumberNormalized: 'STUZZZ' }],
    ['an unknown field', { nickname: 'Yass' }],
  ])('rejects a server-controlled field: %s', async (_label, body) => {
    const res = await patch(body);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(studentUpdate).not.toHaveBeenCalled();
  });

  it('rejects a blank name', async () => {
    const res = await patch({ firstName: '   ' });

    expect(res.status).toBe(400);
    expect(res.body.errors[0].field).toBe('body.firstName');
  });

  it('rejects an over-long name', async () => {
    const res = await patch({ lastName: 'x'.repeat(101) });

    expect(res.status).toBe(400);
    expect(res.body.errors[0].field).toBe('body.lastName');
  });

  it('rejects over-long notes', async () => {
    const res = await patch({ notes: 'x'.repeat(2001) });

    expect(res.status).toBe(400);
    expect(res.body.errors[0].field).toBe('body.notes');
  });

  it('accepts notes at the documented bound', async () => {
    const res = await patch({ notes: 'x'.repeat(2000) });

    expect(res.status).toBe(200);
    expect(updatePayload().notes).toHaveLength(2000);
  });

  it('answers 400 for an identifier beyond the documented bound', async () => {
    const res = await request(app)
      .patch(`/api/students/${'x'.repeat(65)}`)
      .send({ firstName: 'Amine' });

    expect(res.status).toBe(400);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('rejects a malformed JSON body without writing', async () => {
    const res = await request(app)
      .patch(detailUrl)
      .set('Content-Type', 'application/json')
      .send('{"firstName":');

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });
});

describe('PATCH /api/students/:studentProfileId — ownership and access', () => {
  it("answers 404 for another teacher's student and mutates nothing", async () => {
    state.user = {
      userId: OTHER_TEACHER_ID,
      role: 'TEACHER',
      permissions: ['students:write'],
    };

    const res = await patch({ firstName: 'Hijacked' });

    expect(res.status).toBe(404);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(studentUpdate).not.toHaveBeenCalled();
    expect(auditCreate).not.toHaveBeenCalled();
    expect(prismaMock.studentProfile.update).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown student and mutates nothing', async () => {
    state.profile = null;

    const res = await patch({ firstName: 'Hijacked' });

    expect(res.status).toBe(404);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(studentUpdate).not.toHaveBeenCalled();
  });

  it('answers 404, not 400, for a malformed identifier', async () => {
    state.profile = null;

    const res = await request(app)
      .patch('/api/students/not-a-uuid-but-plausible')
      .send({ firstName: 'Amine' });

    expect(res.status).toBe(404);
    expect(studentUpdate).not.toHaveBeenCalled();
  });

  it('answers 401 without a session', async () => {
    state.user = undefined;

    const res = await patch({ firstName: 'Amine' });

    expect(res.status).toBe(401);
    expect(profileFindUnique).not.toHaveBeenCalled();
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('answers 403 for a non-teaching role', async () => {
    state.user = {
      userId: TEACHER_ID,
      role: 'USER',
      permissions: ['students:write'],
    };

    const res = await patch({ firstName: 'Amine' });

    expect(res.status).toBe(403);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('answers 403 for a teacher without students:write', async () => {
    state.user = teacherContext(['students:read']);

    const res = await patch({ firstName: 'Amine' });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PERMISSION_DENIED');
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('is not reachable with a read permission alone', async () => {
    state.user = teacherContext(['classes:read']);

    const res = await patch({ firstName: 'Amine' });

    expect(res.status).toBe(403);
  });
});

describe("BOLA — teacher B against teacher A's student", () => {
  const asTeacherB = () => {
    state.user = {
      userId: OTHER_TEACHER_ID,
      role: 'TEACHER',
      permissions: ['students:read', 'students:write'],
    };
  };

  it('serves teacher A normally, then refuses teacher B on both endpoints', async () => {
    const owned = await get();
    expect(owned.status).toBe(200);
    expect(owned.body.data.student.firstName).toBe('Yassine');

    asTeacherB();

    const read = await get();
    const write = await patch({ firstName: 'Hijacked' });

    expect(read.status).toBe(404);
    expect(write.status).toBe(404);
    expect(read.body).toEqual(write.body);
    expect(JSON.stringify(read.body)).not.toContain('Yassine');
  });

  it("lets teacher B see only their own enrollment, never teacher A's", async () => {
    state.profile = profileRow({
      enrollments: [
        enrollmentRow(),
        enrollmentRow({
          id: OTHER_ENROLLMENT_ID,
          classGroupId: OTHER_CLASS_ID,
          teacherId: OTHER_TEACHER_ID,
        }),
      ],
    });

    asTeacherB();

    const res = await get();

    expect(res.status).toBe(200);
    expect(res.body.data.enrollments).toHaveLength(1);
    expect(res.body.data.enrollments[0].classGroupId).toBe(OTHER_CLASS_ID);
    expect(res.body.data.enrollments[0].id).toBe(OTHER_ENROLLMENT_ID);
    expect(JSON.stringify(res.body)).not.toContain(CLASS_ID);
  });

  it("does not let teacher B mutate teacher A's student through a valid body", async () => {
    asTeacherB();

    await patch({ firstName: 'Hijacked', lastName: 'Hijacked', notes: 'x' });

    expect(studentUpdate).not.toHaveBeenCalled();
    expect(auditCreate).not.toHaveBeenCalled();
    expect(prismaMock.$transaction).not.toHaveBeenCalled();

    for (const method of MUTATING_METHODS) {
      expect(prismaMock.studentProfile[method]).not.toHaveBeenCalled();
    }
  });
});
