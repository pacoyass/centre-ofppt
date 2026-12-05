import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `GET /api/classes/:classId/students` — the teacher-facing class roster.
 *
 * ## What this file proves
 * The roster is a read endpoint on someone else's academic data, so the
 * assertions are grouped around the invariants rather than the happy path:
 *
 * - **Ownership (`DEC-1`).** A foreign class is reported exactly as a missing
 *   one (`404 'Class not found'`), never `403`, so class ids cannot be probed.
 *   Ownership is orthogonal to lifecycle: an archived foreign class is still
 *   `404`.
 * - **Scoping.** Every query is constrained by `classGroupId`, and the `count`
 *   uses the *same* `where` as the page, so `total` can never describe a
 *   different set than `items`.
 * - **Permission.** `students:read` is required; holding `classes:read` instead
 *   is not enough. `authorize` and `requirePermission` are the real
 *   middlewares.
 * - **BR-1.6 `[P]`.** An `ARCHIVED` class still answers the roster — archiving
 *   stops new work, it does not hide history.
 * - **BR-10.3 / BR-10.6 / BR-10.7 `[P]`.** `gradedAttempts` and `average` count
 *   only graded **and published** results, display to one decimal, and report
 *   `"—"` rather than `0` when there is nothing graded.
 * - **No leakage.** No password, hash, `temporaryPasswordHash`, setup token or
 *   internal authentication field can appear, and a `.invalid` placeholder is
 *   never presented as a contact address (owner decision, 2026-11-05).
 * - **Contract.** Rejects an out-of-range `limit` or an unknown enum value with
 *   the same `400` shape the rest of the API uses, and paginates with the
 *   documented `{ items, total, page, limit, totalPages }` envelope.
 *
 * ## Isolation
 * Prisma is replaced by an in-memory mock, so importing the router constructs no
 * client and no pool and no query ever reaches a database. Only the `students`
 * and `classes` routers are mounted.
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

  return {
    prismaMock: {
      classGroup: model(),
      enrollment: model(),
      attempt: model(),
    },
    state: { user: undefined },
  };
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
const { toRosterStudentDTO, toClassRosterDTO } = await import(
  '../modules/academics/serializers/student.serializer.js'
);

const TEACHER_ID = 'teacher-0000-0000-0000-000000000001';
const OTHER_TEACHER_ID = 'teacher-0000-0000-0000-000000000002';
const CLASS_ID = 'class-0000-0000-0000-000000000001';
const PLACEHOLDER = 'k3m9x2qp7rt4vwza@student.invalid';

const teacherContext = (permissions = ['students:read']) => ({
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

const enrollmentRow = (overrides = {}) => ({
  id: 'enr-1',
  studentProfileId: 'prof-1',
  status: 'ACTIVE',
  enrolledAt: new Date('2026-09-05T09:00:00.000Z'),
  studentProfile: {
    firstName: 'Yassine',
    lastName: 'El Amrani',
    studentNumber: 'STU-7K4M2QC9',
    user: { email: 'y.elamrani@ofppt.ma' },
  },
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
      // Mirrors the production envelope for route-level tests. The real
      // `errorHandler` is exercised directly in error-contract-p1.test.js.
      ...(Array.isArray(error.details) && error.details.length > 0
        ? { errors: error.details }
        : {}),
    });
  });
  return app;
}

const rosterUrl = (query = '') =>
  `/api/classes/${CLASS_ID}/students${query ? `?${query}` : ''}`;

const listCall = () => prismaMock.enrollment.findMany.mock.calls[0][0];

beforeEach(() => {
  vi.clearAllMocks();
  state.user = teacherContext();
  prismaMock.classGroup.findUnique.mockResolvedValue(ownedClass());
  prismaMock.enrollment.findMany.mockResolvedValue([enrollmentRow()]);
  prismaMock.enrollment.count.mockResolvedValue(1);
  prismaMock.attempt.findMany.mockResolvedValue([]);
});

describe('GET /api/classes/:classId/students — response contract', () => {
  it('returns one page of the roster in the documented shape', async () => {
    prismaMock.attempt.findMany.mockResolvedValue([
      { enrollmentId: 'enr-1', result: { percentage: '14.25' } },
      { enrollmentId: 'enr-1', result: { percentage: '11.75' } },
    ]);

    const res = await request(createApp()).get(rosterUrl());

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: 'success',
      data: {
        items: [
          {
            enrollmentId: 'enr-1',
            studentProfileId: 'prof-1',
            firstName: 'Yassine',
            lastName: 'El Amrani',
            email: 'y.elamrani@ofppt.ma',
            studentNumber: 'STU-7K4M2QC9',
            status: 'ACTIVE',
            enrolledAt: '2026-09-05T09:00:00.000Z',
            gradedAttempts: 2,
            // (14.25 + 11.75) / 2 = 13, displayed to one decimal (BR-10.7).
            average: '13.0',
          },
        ],
        total: 1,
        page: 1,
        limit: 50,
        totalPages: 1,
      },
    });
  });

  it('returns an empty page with a stable shape when the class has nobody', async () => {
    prismaMock.enrollment.findMany.mockResolvedValue([]);
    prismaMock.enrollment.count.mockResolvedValue(0);

    const res = await request(createApp()).get(rosterUrl());

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      items: [],
      total: 0,
      page: 1,
      limit: 50,
      totalPages: 0,
    });
    // No page means no attempts to summarise: the second query is skipped.
    expect(prismaMock.attempt.findMany).not.toHaveBeenCalled();
  });

  it('keeps nullable fields present rather than dropping them', async () => {
    prismaMock.enrollment.findMany.mockResolvedValue([
      enrollmentRow({
        studentProfile: {
          firstName: null,
          lastName: null,
          studentNumber: null,
          user: null,
        },
      }),
    ]);

    const res = await request(createApp()).get(rosterUrl());

    expect(res.status).toBe(200);
    expect(res.body.data.items[0]).toMatchObject({
      firstName: null,
      lastName: null,
      studentNumber: null,
      email: null,
      gradedAttempts: 0,
      average: '—',
    });
  });
});

describe('grading summary — BR-10.3 / BR-10.6 / BR-10.7', () => {
  it('reports "—" and zero attempts when nothing is graded', async () => {
    const res = await request(createApp()).get(rosterUrl());

    expect(res.body.data.items[0]).toMatchObject({
      gradedAttempts: 0,
      average: '—',
    });
  });

  it('counts only GRADED and published results', async () => {
    await request(createApp()).get(rosterUrl());

    const { where } = prismaMock.attempt.findMany.mock.calls[0][0];

    expect(where.status).toBe('GRADED');
    expect(where.result).toEqual({ publishedAt: { not: null } });
    expect(where.enrollmentId).toEqual({ in: ['enr-1'] });
  });

  it('summarises the whole page in one query, never one per row', async () => {
    prismaMock.enrollment.findMany.mockResolvedValue([
      enrollmentRow({ id: 'enr-1' }),
      enrollmentRow({ id: 'enr-2', studentProfileId: 'prof-2' }),
      enrollmentRow({ id: 'enr-3', studentProfileId: 'prof-3' }),
    ]);
    prismaMock.enrollment.count.mockResolvedValue(3);
    prismaMock.attempt.findMany.mockResolvedValue([
      { enrollmentId: 'enr-2', result: { percentage: '10.00' } },
    ]);

    const res = await request(createApp()).get(rosterUrl());

    expect(prismaMock.attempt.findMany).toHaveBeenCalledTimes(1);
    expect(prismaMock.attempt.findMany.mock.calls[0][0].select).toBeDefined();
    expect(
      prismaMock.attempt.findMany.mock.calls[0][0].where.enrollmentId,
    ).toEqual({ in: ['enr-1', 'enr-2', 'enr-3'] });
    // Only the second student has a published grade; the others are "—".
    expect(res.body.data.items.map((item) => item.average)).toEqual([
      '—',
      '10.0',
      '—',
    ]);
    expect(res.body.data.items.map((item) => item.gradedAttempts)).toEqual([
      0, 1, 0,
    ]);
  });

  it('ignores a graded attempt whose result row is missing', async () => {
    prismaMock.attempt.findMany.mockResolvedValue([
      { enrollmentId: 'enr-1', result: null },
    ]);

    const res = await request(createApp()).get(rosterUrl());

    expect(res.body.data.items[0]).toMatchObject({
      gradedAttempts: 0,
      average: '—',
    });
  });

  it('averages the percentage, not a raw score, and rounds once at the end', async () => {
    prismaMock.attempt.findMany.mockResolvedValue([
      { enrollmentId: 'enr-1', result: { percentage: '33.33' } },
      { enrollmentId: 'enr-1', result: { percentage: '33.33' } },
      { enrollmentId: 'enr-1', result: { percentage: '33.34' } },
    ]);

    const res = await request(createApp()).get(rosterUrl());

    // (33.33 + 33.33 + 33.34) / 3 = 33.333… → one decimal, from the stored
    // two-decimal values rather than from pre-rounded inputs.
    expect(res.body.data.items[0].average).toBe('33.3');
    expect(res.body.data.items[0].gradedAttempts).toBe(3);
  });
});

describe('ownership — leak-free 404', () => {
  it('answers 404 for a class owned by another teacher', async () => {
    prismaMock.classGroup.findUnique.mockResolvedValue(
      ownedClass({ teacherId: OTHER_TEACHER_ID }),
    );

    const res = await request(createApp()).get(rosterUrl());

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      status: 'error',
      message: 'Class not found',
      code: null,
    });
    // Fails closed before any academic row is read.
    expect(prismaMock.enrollment.findMany).not.toHaveBeenCalled();
    expect(prismaMock.enrollment.count).not.toHaveBeenCalled();
  });

  it('answers the identical 404 for a class that does not exist', async () => {
    prismaMock.classGroup.findUnique.mockResolvedValue(null);

    const res = await request(createApp()).get(rosterUrl());

    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Class not found');
  });

  it('still answers 404 when the foreign class is ARCHIVED', async () => {
    prismaMock.classGroup.findUnique.mockResolvedValue(
      ownedClass({ teacherId: OTHER_TEACHER_ID, status: 'ARCHIVED' }),
    );

    const res = await request(createApp()).get(rosterUrl());

    expect(res.status).toBe(404);
    expect(prismaMock.enrollment.findMany).not.toHaveBeenCalled();
  });

  it('scopes the page and the count to the requested class', async () => {
    prismaMock.enrollment.count.mockResolvedValue(42);

    await request(createApp()).get(rosterUrl());

    expect(listCall().where).toEqual({
      classGroupId: CLASS_ID,
      status: 'ACTIVE',
    });
    // The count uses the same `where`, so `total` cannot describe another set.
    expect(prismaMock.enrollment.count.mock.calls[0][0].where).toEqual(
      listCall().where,
    );
  });
});

describe('lifecycle — BR-1.6 keeps archived classes readable', () => {
  it('serves the roster of an ARCHIVED class', async () => {
    prismaMock.classGroup.findUnique.mockResolvedValue(
      ownedClass({ status: 'ARCHIVED' }),
    );

    const res = await request(createApp()).get(rosterUrl());

    expect(res.status).toBe(200);
    expect(res.body.data.items).toHaveLength(1);
  });
});

describe('enrollment status filtering', () => {
  it('defaults to ACTIVE membership (BR-2.6)', async () => {
    await request(createApp()).get(rosterUrl());

    expect(listCall().where.status).toBe('ACTIVE');
  });

  it.each(['WITHDRAWN', 'COMPLETED'])('filters on %s', async (status) => {
    await request(createApp()).get(rosterUrl(`status=${status}`));

    expect(listCall().where.status).toBe(status);
  });

  it('drops the status filter entirely for ALL, so history stays reachable', async () => {
    await request(createApp()).get(rosterUrl('status=ALL'));

    expect(listCall().where).toEqual({ classGroupId: CLASS_ID });
    expect(listCall().where).not.toHaveProperty('status');
  });

  it('preserves withdrawn rows in the payload rather than hiding them', async () => {
    prismaMock.enrollment.findMany.mockResolvedValue([
      enrollmentRow({ status: 'WITHDRAWN' }),
    ]);
    prismaMock.enrollment.count.mockResolvedValue(1);

    const res = await request(createApp()).get(rosterUrl('status=ALL'));

    expect(res.body.data.items[0].status).toBe('WITHDRAWN');
  });
});

describe('search', () => {
  it('searches names, email and the normalized student number', async () => {
    await request(createApp()).get(rosterUrl('search=El Amrani'));

    const { OR } = listCall().where.studentProfile;

    expect(OR).toEqual([
      { firstName: { contains: 'El Amrani', mode: 'insensitive' } },
      { lastName: { contains: 'El Amrani', mode: 'insensitive' } },
      { studentNumberNormalized: { contains: 'EL AMRANI' } },
      { user: { email: { contains: 'El Amrani', mode: 'insensitive' } } },
    ]);
  });

  it('normalizes a lower-case student number before matching (BR-2.12)', async () => {
    await request(createApp()).get(rosterUrl('search=stu-7k4m2qc9'));

    expect(listCall().where.studentProfile.OR[2]).toEqual({
      studentNumberNormalized: { contains: 'STU-7K4M2QC9' },
    });
  });

  it('adds no profile filter when search is absent or blank', async () => {
    await request(createApp()).get(rosterUrl());

    expect(listCall().where).not.toHaveProperty('studentProfile');
  });

  it('ignores a blank search instead of matching everything', async () => {
    await request(createApp()).get(rosterUrl('search=%20%20'));

    expect(listCall().where).not.toHaveProperty('studentProfile');
  });
});

describe('pagination and sorting', () => {
  it('translates a page into skip and take', async () => {
    prismaMock.enrollment.count.mockResolvedValue(25);

    const res = await request(createApp()).get(rosterUrl('page=3&limit=10'));

    expect(listCall().skip).toBe(20);
    expect(listCall().take).toBe(10);
    expect(res.body.data).toMatchObject({
      page: 3,
      limit: 10,
      total: 25,
      totalPages: 3,
    });
  });

  it('defaults to family name ascending with an id tiebreaker', async () => {
    await request(createApp()).get(rosterUrl());

    expect(listCall().orderBy).toEqual([
      { studentProfile: { lastName: 'asc' } },
      { studentProfile: { firstName: 'asc' } },
      { id: 'asc' },
    ]);
  });

  it('sorts by enrolledAt newest first when asked', async () => {
    await request(createApp()).get(rosterUrl('sort=enrolledAt'));

    expect(listCall().orderBy).toEqual([{ enrolledAt: 'desc' }, { id: 'asc' }]);
  });

  it('reports totalPages 0 for an empty result instead of dividing by zero', async () => {
    prismaMock.enrollment.findMany.mockResolvedValue([]);
    prismaMock.enrollment.count.mockResolvedValue(0);

    const res = await request(createApp()).get(rosterUrl('limit=5'));

    expect(res.body.data.totalPages).toBe(0);
  });
});

describe('query validation', () => {
  it.each([
    ['limit=1000', 'query.limit', 'Limit must be at most 100'],
    ['limit=0', 'query.limit', 'Limit must be at least 1'],
    ['page=0', 'query.page', 'Page must be at least 1'],
    ['page=abc', 'query.page', undefined],
    ['limit=abc', 'query.limit', undefined],
  ])('rejects ?%s with 400 and a field-level VALIDATION_FAILED detail', async (query, field, message) => {
    const res = await request(createApp()).get(rosterUrl(query));

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.message).toBe('Invalid request data');

    const detail = res.body.errors?.find((entry) => entry.field === field);
    expect(detail).toBeDefined();
    if (message) expect(detail.message).toBe(message);

    expect(prismaMock.enrollment.findMany).not.toHaveBeenCalled();
  });

  it.each([
    'status=NOPE',
    'sort=nope',
  ])('rejects ?%s with 400', async (query) => {
    const res = await request(createApp()).get(rosterUrl(query));

    expect(res.status).toBe(400);
    expect(prismaMock.enrollment.findMany).not.toHaveBeenCalled();
  });

  it('ignores an undocumented query parameter rather than failing', async () => {
    const res = await request(createApp()).get(rosterUrl('teacherId=someone'));

    expect(res.status).toBe(200);
    // Ownership still comes only from the session, never from the query.
    expect(prismaMock.classGroup.findUnique.mock.calls[0][0].where).toEqual({
      id: CLASS_ID,
    });
  });
});

describe('permission and authentication gates', () => {
  it('refuses a caller without students:read', async () => {
    state.user = teacherContext([]);

    const res = await request(createApp()).get(rosterUrl());

    expect(res.status).toBe(403);
    expect(prismaMock.enrollment.findMany).not.toHaveBeenCalled();
  });

  it('does not accept classes:read as a substitute for students:read', async () => {
    state.user = teacherContext(['classes:read']);

    const res = await request(createApp()).get(rosterUrl());

    expect(res.status).toBe(403);
    expect(prismaMock.enrollment.findMany).not.toHaveBeenCalled();
  });

  it('refuses an unauthenticated request', async () => {
    state.user = undefined;

    const res = await request(createApp()).get(rosterUrl());

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(prismaMock.enrollment.findMany).not.toHaveBeenCalled();
  });
});

describe('no credential, hash or placeholder leakage', () => {
  it('never exposes the synthetic placeholder as a contact address', async () => {
    prismaMock.enrollment.findMany.mockResolvedValue([
      enrollmentRow({
        studentProfile: {
          firstName: 'Salma',
          lastName: 'Bennani',
          studentNumber: 'STU-11111111',
          user: { email: PLACEHOLDER },
        },
      }),
    ]);

    const res = await request(createApp()).get(rosterUrl());

    expect(res.status).toBe(200);
    expect(res.body.data.items[0].email).toBeNull();
    expect(JSON.stringify(res.body)).not.toContain('student.invalid');
  });

  it('emits only the allow-listed fields, whatever the row carries', async () => {
    prismaMock.enrollment.findMany.mockResolvedValue([
      enrollmentRow({
        createdByUserId: 'teacher-secret',
        studentProfileId: 'prof-1',
        studentProfile: {
          firstName: 'Yassine',
          lastName: 'El Amrani',
          studentNumber: 'STU-7K4M2QC9',
          studentNumberNormalized: 'STU-7K4M2QC9',
          userId: 'user-1',
          user: {
            email: 'y.elamrani@ofppt.ma',
            password: '$argon2id$v=19$stored-hash',
            temporaryPasswordHash: '$argon2id$v=19$temp-hash',
            failedLoginAttempts: 4,
            lockUntil: new Date('2026-11-06T01:00:00.000Z'),
            deletedAt: null,
          },
        },
      }),
    ]);

    const res = await request(createApp()).get(rosterUrl());

    // The serializer spreads nothing: a new column on either row cannot reach
    // the payload by accident.
    expect(Object.keys(res.body.data.items[0]).sort()).toEqual([
      'average',
      'email',
      'enrolledAt',
      'enrollmentId',
      'firstName',
      'gradedAttempts',
      'lastName',
      'status',
      'studentNumber',
      'studentProfileId',
    ]);

    const serialized = JSON.stringify(res.body);
    for (const forbidden of [
      'stored-hash',
      'temp-hash',
      'temporaryPassword',
      'password',
      'setupToken',
      'failedLoginAttempts',
      'lockUntil',
      'studentNumberNormalized',
      'createdByUserId',
      'teacher-secret',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });
});

describe('serializer units', () => {
  it('reports null for a placeholder and the address otherwise', () => {
    const profileWith = (email) => ({
      id: 'enr-1',
      studentProfileId: 'prof-1',
      status: 'ACTIVE',
      enrolledAt: null,
      studentProfile: { user: { email } },
    });

    expect(toRosterStudentDTO(profileWith(PLACEHOLDER)).email).toBeNull();
    expect(toRosterStudentDTO(profileWith('y.elamrani@ofppt.ma')).email).toBe(
      'y.elamrani@ofppt.ma',
    );
    expect(toRosterStudentDTO(profileWith(undefined)).email).toBeNull();
    expect(toRosterStudentDTO(null)).toBeNull();
  });

  it('defaults the average to the sentinel, never to zero', () => {
    const dto = toRosterStudentDTO({
      id: 'enr-1',
      studentProfileId: 'prof-1',
      status: 'ACTIVE',
    });

    expect(dto.average).toBe('—');
    expect(dto.gradedAttempts).toBe(0);
    expect(dto.enrolledAt).toBeNull();
  });

  it('computes totalPages from the page size and never divides by zero', () => {
    expect(
      toClassRosterDTO({ items: [], total: 0, page: 1, limit: 0 }),
    ).toEqual({
      items: [],
      total: 0,
      page: 1,
      limit: 0,
      totalPages: 0,
    });
    expect(
      toClassRosterDTO({ items: [], total: 25, page: 2, limit: 10 }).totalPages,
    ).toBe(3);
  });
});
