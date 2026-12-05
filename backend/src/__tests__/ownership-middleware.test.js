import { readFile } from 'node:fs/promises';
import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Roadmap item 1.5 — academic ownership guards.
 *
 * Covers all three chains: a class (`:classId` → `ClassGroup.teacherId`), an
 * enrollment (`:enrollmentId` → `Enrollment.classGroup.teacherId`) and a student
 * profile (`:studentProfileId` → `StudentProfile → Enrollment →
 * ClassGroup.teacherId`).
 *
 * Isolated from PostgreSQL and Redis: the shared Prisma client is replaced by
 * a mock, so importing the middleware never constructs a client or a pool, and
 * no seed, migration or write is reachable from this suite.
 */

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    classGroup: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      findMany: vi.fn(),
    },
    enrollment: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      findMany: vi.fn(),
    },
    studentProfile: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      findMany: vi.fn(),
    },
  },
}));

vi.mock('../core/config/prisma.js', () => ({ default: prismaMock }));

const {
  requireTeacherOwnsClass,
  loadOwnedClass,
  loadOwnedEnrollment,
  loadOwnedStudent,
} = await import('../modules/academics/middlewares/ownership.middleware.js');
const { errorHandler } = await import(
  '../core/middlewares/error.middleware.js'
);
const { requestIdMiddleware } = await import(
  '../core/middlewares/request-id.middleware.js'
);

const TEACHER_A = 'teacher-a-id';
const TEACHER_B = 'teacher-b-id';
const CLASS_ID = '11111111-1111-4111-8111-111111111111';
const UNKNOWN_CLASS_ID = '33333333-3333-4333-8333-333333333333';
const MALFORMED_ID = 'not-a-uuid';
const ENROLLMENT_ID = '22222222-2222-4222-8222-222222222222';
const UNKNOWN_ENROLLMENT_ID = '44444444-4444-4444-8444-444444444444';
const STUDENT_PROFILE_ID = '55555555-5555-4555-8555-555555555555';
const UNKNOWN_STUDENT_PROFILE_ID = '66666666-6666-4666-8666-666666666666';

let state;

const classRow = (overrides = {}) => ({
  id: CLASS_ID,
  teacherId: TEACHER_A,
  name: 'Réseaux 1',
  nameNormalized: 'réseaux 1',
  code: 'R1',
  description: null,
  status: 'ACTIVE',
  academicYearId: null,
  archivedAt: null,
  createdAt: new Date('2026-11-01T00:00:00.000Z'),
  updatedAt: new Date('2026-11-01T00:00:00.000Z'),
  ...overrides,
});

// The enrollment guard selects an allow-list, so the row it sees carries exactly
// these fields plus the owning class.
const enrollmentRow = (overrides = {}) => ({
  id: ENROLLMENT_ID,
  studentProfileId: 'profile-1',
  classGroupId: CLASS_ID,
  status: 'ACTIVE',
  enrolledAt: new Date('2026-11-01T00:00:00.000Z'),
  endedAt: null,
  classGroup: { id: CLASS_ID, teacherId: TEACHER_A, status: 'ACTIVE' },
  ...overrides,
});

// The student guard selects the same enrollment projection, scoped to the acting
// teacher, plus the profile and its account email.
const studentProfileRow = (overrides = {}) => ({
  id: STUDENT_PROFILE_ID,
  studentNumber: 'STU-7K4M2QC9',
  firstName: 'Yassine',
  lastName: 'El Amrani',
  notes: null,
  createdAt: new Date('2026-11-01T00:00:00.000Z'),
  updatedAt: new Date('2026-11-01T00:00:00.000Z'),
  user: { email: 'y.elamrani@ofppt.ma' },
  enrollments: [enrollmentRow({ studentProfileId: STUDENT_PROFILE_ID })],
  ...overrides,
});

// Stands in for `authenticate`, so each test can choose the request context
// (`undefined` reproduces a request that never authenticated).
const app = express();
app.use(requestIdMiddleware);
app.use(express.json());
app.use((req, _res, next) => {
  req.user = state.user;
  next();
});

app.get('/api/classes/:classId', requireTeacherOwnsClass, (req, res) => {
  res.json({
    status: 'success',
    data: { classId: req.params.classId, owned: true },
  });
});

app.post('/api/classes/:classId', requireTeacherOwnsClass, (_req, res) => {
  res.json({ status: 'success', data: { owned: true } });
});

app.get('/api/owned/classes/:classId', loadOwnedClass, (req, res) => {
  res.json({ status: 'success', data: { domain: req.domain } });
});

app.get(
  '/api/domain/classes/:classId',
  (req, _res, next) => {
    req.domain = { assessment: { id: 'assessment-1' } };
    next();
  },
  loadOwnedClass,
  (req, res) => {
    res.json({ status: 'success', data: { domain: req.domain } });
  },
);

// A route with no `:classId` segment, to exercise a missing identifier.
app.get('/api/classes-without-id', requireTeacherOwnsClass, (_req, res) => {
  res.json({ status: 'success', data: { owned: true } });
});

app.get(
  '/api/owned/enrollments/:enrollmentId',
  loadOwnedEnrollment,
  (req, res) => {
    res.json({ status: 'success', data: { domain: req.domain } });
  },
);

app.get(
  '/api/domain/enrollments/:enrollmentId',
  (req, _res, next) => {
    req.domain = { assessment: { id: 'assessment-1' } };
    next();
  },
  loadOwnedEnrollment,
  (req, res) => {
    res.json({ status: 'success', data: { domain: req.domain } });
  },
);

// A route with no `:enrollmentId` segment, to exercise a missing identifier.
app.get('/api/enrollments-without-id', loadOwnedEnrollment, (_req, res) => {
  res.json({ status: 'success', data: { owned: true } });
});

app.get(
  '/api/owned/students/:studentProfileId',
  loadOwnedStudent,
  (req, res) => {
    res.json({ status: 'success', data: { domain: req.domain } });
  },
);

app.get(
  '/api/domain/students/:studentProfileId',
  (req, _res, next) => {
    req.domain = { assessment: { id: 'assessment-1' } };
    next();
  },
  loadOwnedStudent,
  (req, res) => {
    res.json({ status: 'success', data: { domain: req.domain } });
  },
);

// A route with no `:studentProfileId` segment, to exercise a missing identifier.
app.get('/api/students-without-id', loadOwnedStudent, (_req, res) => {
  res.json({ status: 'success', data: { owned: true } });
});

app.use(errorHandler);

const get = (path, options) =>
  request(app)
    .get(path)
    .set(options?.headers ?? {});

beforeEach(() => {
  vi.clearAllMocks();
  state = { user: { userId: TEACHER_A } };
  prismaMock.classGroup.findUnique.mockResolvedValue(classRow());
  prismaMock.enrollment.findUnique.mockResolvedValue(enrollmentRow());
  prismaMock.studentProfile.findUnique.mockResolvedValue(studentProfileRow());
});

describe('requireTeacherOwnsClass', () => {
  it('allows the teacher who owns the class', async () => {
    const response = await get(`/api/classes/${CLASS_ID}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: 'success',
      data: { classId: CLASS_ID, owned: true },
    });
  });

  it('looks the class up by the route identifier only', async () => {
    await get(`/api/classes/${CLASS_ID}`);

    expect(prismaMock.classGroup.findUnique).toHaveBeenCalledTimes(1);
    expect(prismaMock.classGroup.findUnique).toHaveBeenCalledWith({
      where: { id: CLASS_ID },
    });
  });

  it('denies a teacher who does not own the class and does not run the handler', async () => {
    state.user = { userId: TEACHER_B };

    const response = await get(`/api/classes/${CLASS_ID}`);

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      status: 'error',
      code: 'NOT_FOUND',
      message: 'Class not found',
      requestId: expect.any(String),
    });
  });

  it('answers another teacher identically to a class that does not exist', async () => {
    state.user = { userId: TEACHER_B };
    const otherTeachersClass = await get(`/api/classes/${CLASS_ID}`);

    prismaMock.classGroup.findUnique.mockResolvedValue(null);
    const missing = await get(`/api/classes/${UNKNOWN_CLASS_ID}`);

    expect(otherTeachersClass.status).toBe(404);
    expect(missing.status).toBe(404);
    // Each request carries its own correlation ID, so indistinguishability is
    // asserted on the rest of the envelope.
    const { requestId: _otherId, ...otherBody } = otherTeachersClass.body;
    const { requestId: _missingId, ...missingBody } = missing.body;
    expect(otherBody).toEqual(missingBody);
  });

  it('returns 404 for an unknown class id', async () => {
    prismaMock.classGroup.findUnique.mockResolvedValue(null);

    const response = await get(`/api/classes/${UNKNOWN_CLASS_ID}`);

    expect(response.status).toBe(404);
    expect(response.body.message).toBe('Class not found');
  });

  it('returns 404 for a malformed identifier', async () => {
    prismaMock.classGroup.findUnique.mockResolvedValue(null);

    const response = await get(`/api/classes/${MALFORMED_ID}`);

    expect(response.status).toBe(404);
    expect(prismaMock.classGroup.findUnique).toHaveBeenCalledWith({
      where: { id: MALFORMED_ID },
    });
  });

  it('returns 400 when the route carries no class identifier', async () => {
    const response = await get('/api/classes-without-id');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      status: 'error',
      code: 'BAD_REQUEST',
      message: 'A class identifier is required',
      requestId: expect.any(String),
    });
  });

  it('returns 401 when there is no authenticated context', async () => {
    state.user = undefined;

    const response = await get(`/api/classes/${CLASS_ID}`);

    expect(response.status).toBe(401);
    expect(response.body).toEqual({
      status: 'error',
      message: 'Authentication is required to access this class',
      code: 'AUTH_MISSING',
      requestId: expect.any(String),
    });
  });

  it('returns 401 when the authenticated context carries no user id', async () => {
    state.user = { roles: ['TEACHER'] };

    const response = await get(`/api/classes/${CLASS_ID}`);

    expect(response.status).toBe(401);
  });

  it('does not bypass ownership for a SUPERADMIN holding TEACHER', async () => {
    prismaMock.classGroup.findUnique.mockResolvedValue(
      classRow({ teacherId: TEACHER_B }),
    );
    // A-1-g: this is the owner's account shape, and `requirePermission`
    // bypasses it, so ownership must be the effective gate.
    state.user = {
      userId: TEACHER_A,
      role: 'SUPERADMIN',
      roles: ['SUPERADMIN', 'TEACHER'],
    };

    const response = await get(`/api/classes/${CLASS_ID}`);

    expect(response.status).toBe(404);
  });

  it('does not bypass ownership for an ADMIN', async () => {
    prismaMock.classGroup.findUnique.mockResolvedValue(
      classRow({ teacherId: TEACHER_B }),
    );
    state.user = { userId: TEACHER_A, role: 'ADMIN', roles: ['ADMIN'] };

    const response = await get(`/api/classes/${CLASS_ID}`);

    expect(response.status).toBe(404);
  });

  it('ignores a teacherId supplied in the request body', async () => {
    state.user = { userId: TEACHER_B };
    prismaMock.classGroup.findUnique.mockResolvedValue(
      classRow({ teacherId: TEACHER_A }),
    );

    const response = await request(app).post(`/api/classes/${CLASS_ID}`).send({
      teacherId: TEACHER_B,
      userId: TEACHER_B,
      ownerTeacherId: TEACHER_B,
    });

    expect(response.status).toBe(404);
    expect(response.body.message).toBe('Class not found');
  });

  it('denies even when the body claims the very id the session holds is wrong', async () => {
    // Reverse direction: the session owns the class, the body claims another
    // teacher. Access must follow the session, not the body.
    state.user = { userId: TEACHER_A };
    prismaMock.classGroup.findUnique.mockResolvedValue(
      classRow({ teacherId: TEACHER_A }),
    );

    const response = await request(app)
      .post(`/api/classes/${CLASS_ID}`)
      .send({ teacherId: TEACHER_B, ownerTeacherId: TEACHER_B });

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({ owned: true });
  });

  it('ignores a teacherId supplied in the query string', async () => {
    state.user = { userId: TEACHER_B };
    prismaMock.classGroup.findUnique.mockResolvedValue(
      classRow({ teacherId: TEACHER_A }),
    );

    const response = await get(
      `/api/classes/${CLASS_ID}?teacherId=${TEACHER_B}&userId=${TEACHER_B}`,
    );

    expect(response.status).toBe(404);
  });

  it('ignores ownership asserted through request headers', async () => {
    state.user = { userId: TEACHER_B };
    prismaMock.classGroup.findUnique.mockResolvedValue(
      classRow({ teacherId: TEACHER_A }),
    );

    const response = await get(`/api/classes/${CLASS_ID}`, {
      headers: {
        'x-teacher-id': TEACHER_B,
        'x-user-id': TEACHER_B,
        'x-owner-id': TEACHER_B,
      },
    });

    expect(response.status).toBe(404);
  });

  it('matches ownership on the authenticated id, not on the looked-up row', async () => {
    prismaMock.classGroup.findUnique.mockResolvedValue(
      classRow({ teacherId: TEACHER_B }),
    );

    const response = await get(`/api/classes/${CLASS_ID}`);

    expect(response.status).toBe(404);
  });
});

describe('loadOwnedClass', () => {
  it('allows the owning teacher and attaches the verified row', async () => {
    const response = await get(`/api/owned/classes/${CLASS_ID}`);

    expect(response.status).toBe(200);
    expect(response.body.data.domain.classGroup).toMatchObject({
      id: CLASS_ID,
      teacherId: TEACHER_A,
      name: 'Réseaux 1',
      status: 'ACTIVE',
    });
  });

  it('exposes the resolved row so a handler need not re-query by url id', async () => {
    await get(`/api/owned/classes/${CLASS_ID}`);

    expect(prismaMock.classGroup.findUnique).toHaveBeenCalledTimes(1);
  });

  it('merges into an existing req.domain instead of replacing it', async () => {
    const response = await get(`/api/domain/classes/${CLASS_ID}`);

    expect(response.status).toBe(200);
    expect(response.body.data.domain.assessment).toEqual({
      id: 'assessment-1',
    });
    expect(response.body.data.domain.classGroup.id).toBe(CLASS_ID);
  });

  it('denies a non-owner with the same 404 and attaches nothing', async () => {
    state.user = { userId: TEACHER_B };

    const response = await get(`/api/owned/classes/${CLASS_ID}`);

    expect(response.status).toBe(404);
    expect(response.body.status).toBe('error');
    expect(response.body.data).toBeUndefined();
  });

  it('returns 401 without an authenticated context', async () => {
    state.user = undefined;

    const response = await get(`/api/owned/classes/${CLASS_ID}`);

    expect(response.status).toBe(401);
    expect(response.body.code).toBe('AUTH_MISSING');
  });

  it('returns 400 without a class identifier', async () => {
    const response = await get('/api/classes-without-id');

    expect(response.status).toBe(400);
  });

  it('returns 404 for an unknown class without attaching anything', async () => {
    prismaMock.classGroup.findUnique.mockResolvedValue(null);

    const response = await get(`/api/owned/classes/${UNKNOWN_CLASS_ID}`);

    expect(response.status).toBe(404);
    expect(response.body.data).toBeUndefined();
  });
});

describe('database access', () => {
  it('issues exactly one read and no writes', async () => {
    await get(`/api/classes/${CLASS_ID}`);

    expect(prismaMock.classGroup.findUnique).toHaveBeenCalledTimes(1);
    expect(prismaMock.classGroup.findMany).not.toHaveBeenCalled();
    expect(prismaMock.classGroup.create).not.toHaveBeenCalled();
    expect(prismaMock.classGroup.update).not.toHaveBeenCalled();
    expect(prismaMock.classGroup.delete).not.toHaveBeenCalled();
  });

  it('performs no lookup when the request is unauthenticated', async () => {
    state.user = undefined;

    await get(`/api/classes/${CLASS_ID}`);

    expect(prismaMock.classGroup.findUnique).not.toHaveBeenCalled();
  });

  it('performs no lookup when the identifier is missing', async () => {
    await get('/api/classes-without-id');

    expect(prismaMock.classGroup.findUnique).not.toHaveBeenCalled();
  });

  it('performs no lookup for a denied request beyond the single ownership read', async () => {
    state.user = { userId: TEACHER_B };
    prismaMock.classGroup.findUnique.mockResolvedValue(
      classRow({ teacherId: TEACHER_A }),
    );

    await get(`/api/classes/${CLASS_ID}`);

    expect(prismaMock.classGroup.findUnique).toHaveBeenCalledTimes(1);
  });
});

describe('loadOwnedEnrollment', () => {
  const enrollmentUrl = `/api/owned/enrollments/${ENROLLMENT_ID}`;

  it('allows the teacher who owns the enrollment through its class', async () => {
    const response = await get(enrollmentUrl);

    expect(response.status).toBe(200);
    expect(response.body.data.domain.enrollment.id).toBe(ENROLLMENT_ID);
  });

  it('looks the enrollment up by the route identifier only, as an allow-list', async () => {
    await get(enrollmentUrl);

    expect(prismaMock.enrollment.findUnique).toHaveBeenCalledTimes(1);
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
    // `DEC-1`: there is no enrollment owner column, so the class is the proof.
    expect(prismaMock.classGroup.findUnique).not.toHaveBeenCalled();
  });

  it('exposes the fields the lifecycle service needs, without re-reading', async () => {
    const response = await get(enrollmentUrl);
    const { enrollment } = response.body.data.domain;

    expect(enrollment).toMatchObject({
      id: ENROLLMENT_ID,
      studentProfileId: 'profile-1',
      classGroupId: CLASS_ID,
      status: 'ACTIVE',
      endedAt: null,
    });
    expect(enrollment.enrolledAt).toBe('2026-11-01T00:00:00.000Z');
  });

  it("denies another teacher's enrollment and does not run the handler", async () => {
    state.user = { userId: TEACHER_B };

    const response = await get(enrollmentUrl);

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      status: 'error',
      code: 'NOT_FOUND',
      message: 'Enrollment not found',
      requestId: expect.any(String),
    });
  });

  it('answers another teacher identically to an enrollment that does not exist', async () => {
    state.user = { userId: TEACHER_B };
    const otherTeachers = await get(enrollmentUrl);

    prismaMock.enrollment.findUnique.mockResolvedValue(null);
    const missing = await get(
      `/api/owned/enrollments/${UNKNOWN_ENROLLMENT_ID}`,
    );

    expect(otherTeachers.status).toBe(404);
    expect(missing.status).toBe(404);
    const { requestId: _otherId, ...otherBody } = otherTeachers.body;
    const { requestId: _missingId, ...missingBody } = missing.body;
    expect(otherBody).toEqual(missingBody);
  });

  it('returns 404 for a malformed identifier', async () => {
    prismaMock.enrollment.findUnique.mockResolvedValue(null);

    const response = await get(`/api/owned/enrollments/${MALFORMED_ID}`);

    expect(response.status).toBe(404);
    expect(prismaMock.enrollment.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: MALFORMED_ID } }),
    );
  });

  it('fails closed when the owning class is absent from the row', async () => {
    prismaMock.enrollment.findUnique.mockResolvedValue(
      enrollmentRow({ classGroup: null }),
    );

    const response = await get(enrollmentUrl);

    expect(response.status).toBe(404);
    expect(response.body.message).toBe('Enrollment not found');
  });

  it('is ownership only, so an archived class still resolves', async () => {
    // BR-1.6 gates *new* enrollments, and that rule belongs to the service; the
    // guard must not become a second, divergent lifecycle gate.
    prismaMock.enrollment.findUnique.mockResolvedValue(
      enrollmentRow({
        status: 'WITHDRAWN',
        classGroup: { id: CLASS_ID, teacherId: TEACHER_A, status: 'ARCHIVED' },
      }),
    );

    const response = await get(enrollmentUrl);

    expect(response.status).toBe(200);
    expect(response.body.data.domain.enrollment.status).toBe('WITHDRAWN');
  });

  it('merges into an existing req.domain instead of replacing it', async () => {
    const response = await get(`/api/domain/enrollments/${ENROLLMENT_ID}`);

    expect(response.status).toBe(200);
    expect(response.body.data.domain).toEqual({
      assessment: { id: 'assessment-1' },
      enrollment: expect.objectContaining({ id: ENROLLMENT_ID }),
    });
  });

  it('returns 400 when the route carries no enrollment identifier', async () => {
    const response = await get('/api/enrollments-without-id');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      status: 'error',
      code: 'BAD_REQUEST',
      message: 'An enrollment identifier is required',
      requestId: expect.any(String),
    });
  });

  it('returns 401 when there is no authenticated context', async () => {
    state.user = undefined;

    const response = await get(enrollmentUrl);

    expect(response.status).toBe(401);
    expect(response.body).toEqual({
      status: 'error',
      message: 'Authentication is required to access this enrollment',
      code: 'AUTH_MISSING',
      requestId: expect.any(String),
    });
  });

  it('returns 401 when the authenticated context carries no user id', async () => {
    state.user = { roles: ['TEACHER'] };

    const response = await get(enrollmentUrl);

    expect(response.status).toBe(401);
    expect(prismaMock.enrollment.findUnique).not.toHaveBeenCalled();
  });

  it('does not bypass ownership for a SUPERADMIN holding TEACHER', async () => {
    prismaMock.enrollment.findUnique.mockResolvedValue(
      enrollmentRow({
        classGroup: { id: CLASS_ID, teacherId: TEACHER_B, status: 'ACTIVE' },
      }),
    );
    state.user = {
      userId: TEACHER_A,
      role: 'SUPERADMIN',
      roles: ['SUPERADMIN', 'TEACHER'],
    };

    const response = await get(enrollmentUrl);

    expect(response.status).toBe(404);
  });
});

describe('loadOwnedStudent', () => {
  const studentUrl = `/api/owned/students/${STUDENT_PROFILE_ID}`;

  it('allows the teacher who owns an enrollment of the student', async () => {
    const response = await get(studentUrl);

    expect(response.status).toBe(200);
    expect(response.body.data.domain.student).toEqual(
      expect.objectContaining({ id: STUDENT_PROFILE_ID }),
    );
  });

  it('proves ownership through the enrollment chain, never a profile column', async () => {
    await get(studentUrl);

    expect(prismaMock.studentProfile.findUnique).toHaveBeenCalledTimes(1);
    expect(prismaMock.studentProfile.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: STUDENT_PROFILE_ID },
        select: expect.objectContaining({
          // The filter the database applies: only this teacher's classes. Without
          // it a foreign profile would come back with enrollments and pass.
          enrollments: expect.objectContaining({
            where: { classGroup: { teacherId: TEACHER_A } },
          }),
        }),
      }),
    );
  });

  it('merges into req.domain instead of replacing it', async () => {
    const response = await get(`/api/domain/students/${STUDENT_PROFILE_ID}`);

    expect(response.status).toBe(200);
    expect(response.body.data.domain.assessment).toEqual({
      id: 'assessment-1',
    });
    expect(response.body.data.domain.student.id).toBe(STUDENT_PROFILE_ID);
  });

  it('denies a teacher with no enrollment in their classes (BOLA)', async () => {
    // What the scoped query returns for a foreign teacher: the profile exists, but
    // the enrollment set filtered to their classes is empty.
    prismaMock.studentProfile.findUnique.mockResolvedValue(
      studentProfileRow({ enrollments: [] }),
    );

    const response = await get(studentUrl);

    expect(response.status).toBe(404);
    expect(response.body.status).toBe('error');
  });

  it('answers the same non-disclosing 404 for a foreign and an unknown student', async () => {
    const shape = ({ status, message, code }) => ({ status, message, code });

    prismaMock.studentProfile.findUnique.mockResolvedValue(
      studentProfileRow({ enrollments: [] }),
    );
    const foreign = await get(studentUrl);

    prismaMock.studentProfile.findUnique.mockResolvedValue(null);
    const unknown = await get(
      `/api/owned/students/${UNKNOWN_STUDENT_PROFILE_ID}`,
    );

    expect(foreign.status).toBe(404);
    expect(unknown.status).toBe(404);
    // `requestId` legitimately differs; the status, code and message must not.
    expect(shape(foreign.body)).toEqual(shape(unknown.body));
  });

  it('returns 400 when the route carries no student identifier', async () => {
    const response = await get('/api/students-without-id');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      status: 'error',
      code: 'BAD_REQUEST',
      message: 'A student identifier is required',
      requestId: expect.any(String),
    });
    expect(prismaMock.studentProfile.findUnique).not.toHaveBeenCalled();
  });

  it('returns 401 when there is no authenticated context', async () => {
    state.user = undefined;

    const response = await get(studentUrl);

    expect(response.status).toBe(401);
    expect(prismaMock.studentProfile.findUnique).not.toHaveBeenCalled();
  });
});

describe('module contract', () => {
  // Comments are stripped so these assertions inspect real code, not prose.
  async function readCode() {
    const source = await readFile(
      new URL(
        '../modules/academics/middlewares/ownership.middleware.js',
        import.meta.url,
      ),
      'utf8',
    );

    return source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^[ \t]*\/\/.*$/gm, '');
  }

  it('exports exactly the four documented guards', async () => {
    const module = await import(
      '../modules/academics/middlewares/ownership.middleware.js'
    );

    expect(Object.keys(module).sort()).toEqual([
      'loadOwnedClass',
      'loadOwnedEnrollment',
      'loadOwnedStudent',
      'requireTeacherOwnsClass',
    ]);
  });

  it('reuses the shared Prisma singleton instead of constructing a client', async () => {
    const code = await readCode();

    expect(code).toMatch(/from '\.\.\/\.\.\/\.\.\/core\/config\/prisma\.js'/);
    expect(code).not.toMatch(/PrismaClient/);
    expect(code).not.toMatch(/new\s+Prisma/);
    expect(code).not.toMatch(/\$connect|\$disconnect/);
  });

  it('reads no ownership field from the client-visible request', async () => {
    const code = await readCode();

    expect(code).not.toMatch(/req\.body/);
    expect(code).not.toMatch(/req\.query/);
    expect(code).not.toMatch(/req\.headers/);
    expect(code).toMatch(/req\.user\?\.userId/);
  });

  it('contains no role gate that could bypass ownership', async () => {
    const code = await readCode();

    expect(code).not.toMatch(/ADMIN/);
    expect(code).not.toMatch(/SUPERADMIN/);
    // Match the call form: `UnauthorizedError` itself contains "authorize".
    expect(code).not.toMatch(/\bauthorize\(/);
    expect(code).not.toMatch(/\brequirePermission\(/);
  });

  it('issues no write operation', async () => {
    const code = await readCode();

    expect(code).not.toMatch(/\.create\(|\.update\(|\.delete\(|\$transaction/);
  });
});
