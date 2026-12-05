import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Turn 306 — `GET /api/superadmin/academic-overview`.
 *
 * ## What this file proves
 *
 * The endpoint is the *only* place a SUPERADMIN can observe academic data, so
 * the assertions are about meaning rather than shape:
 *
 * - **Correct domain model per metric.** "Students" must come from
 *   `StudentProfile` (the student domain model), never from a `USER`-role
 *   account count. "Teachers" comes from a `TEACHER` role assignment, and the
 *   compound unique `(userId, roleId)` is what makes that a distinct-account
 *   count. Each `where` clause is asserted verbatim, because the `where` clause
 *   *is* the definition of the metric.
 * - **Real relationships, not field guesses.** Classes-without-students uses the
 *   `enrollments: { none: ... }` relation filter against ACTIVE enrollments, and
 *   recent activity comes from the persisted `submittedAt` timestamp.
 * - **VOID attempts are excluded** from every attempt figure, so
 *   `total === inProgress + submitted + graded + expired` holds by construction.
 * - **One transaction, no writes.** All seventeen counts run in a single
 *   `$transaction`, and no write method on any delegate is ever invoked.
 * - **No record-level data.** Every leaf in the response is a number, apart from
 *   the `generatedAt` timestamp.
 * - **Authorization.** The route is exercised through the *real* `authenticate`
 *   and `authorize('SUPERADMIN')` middleware and the *real* error handler, so the
 *   401/403/200 outcomes are produced by production code rather than by a test
 *   double. Only the token verification, the session row and the user lookup are
 *   stubbed — the authorization decision itself is not.
 *
 * ## Isolation
 *
 * `../core/config/prisma.js` is replaced by an in-memory stub that models only
 * the delegates this feature touches. It performs no I/O and constructs no
 * client, so this suite never reaches the owner's database.
 */

const MODEL_DELEGATES = [
  'studentProfile',
  'userRoleAssignment',
  'classGroup',
  'enrollment',
  'assessment',
  'attempt',
];

const { prismaMock, setCounts, WRITE_OPS } = vi.hoisted(() => {
  // Declared inside the hoisted block: `vi.hoisted` runs before the module
  // body, so a module-scope `const` would still be in its temporal dead zone.
  const WRITE_OPS = [
    'create',
    'createMany',
    'update',
    'updateMany',
    'upsert',
    'delete',
    'deleteMany',
  ];

  /** Per-delegate queue of values the next `count()` calls resolve to. */
  const values = {};

  const makeDelegate = (name) => {
    const delegate = {
      count: vi.fn(() => {
        const queue = values[name] ?? [];
        if (queue.length === 0) return Promise.resolve(0);
        // The final value repeats, so a single-entry queue pins every call.
        return Promise.resolve(queue.length === 1 ? queue[0] : queue.shift());
      }),
    };
    for (const op of WRITE_OPS) delegate[op] = vi.fn();
    return delegate;
  };

  const prismaMock = {
    studentProfile: makeDelegate('studentProfile'),
    userRoleAssignment: makeDelegate('userRoleAssignment'),
    classGroup: makeDelegate('classGroup'),
    enrollment: makeDelegate('enrollment'),
    assessment: makeDelegate('assessment'),
    attempt: makeDelegate('attempt'),
    refreshToken: { findUnique: vi.fn() },
    $transaction: vi.fn((operations) => Promise.all(operations)),
  };

  return {
    prismaMock,
    WRITE_OPS,
    setCounts: (next) => {
      for (const key of Object.keys(values)) delete values[key];
      // Copy each queue: `count()` consumes entries with `shift()`, and sharing
      // the caller's array would drain the fixture for every later test.
      for (const [key, queue] of Object.entries(next)) values[key] = [...queue];
    },
  };
});

vi.mock('../core/config/prisma.js', () => ({ default: prismaMock }));

// The token/session/user layer is stubbed so a request can be authenticated
// without a live database. `authenticate` and `authorize` themselves stay real.
vi.mock('../core/utils/auth.js', async (importOriginal) => ({
  ...(await importOriginal()),
  verifyAccessToken: vi.fn(),
}));

vi.mock('../core/security/role-assignment-loader.js', () => ({
  findUserWithRoleAssignments: vi.fn(),
}));

const { errorHandler } = await import(
  '../core/middlewares/error.middleware.js'
);
const { findUserWithRoleAssignments } = await import(
  '../core/security/role-assignment-loader.js'
);
const { verifyAccessToken } = await import('../core/utils/auth.js');
const { default: superadminRoutes } = await import(
  '../modules/auth/routes/superadmin.routes.js'
);
const { SuperAdminService } = await import(
  '../modules/auth/services/superadmin.service.js'
);

const ENDPOINT = '/api/superadmin/academic-overview';

/** The `where` clause of every `count()` call on a delegate, in call order. */
const wheres = (delegate) =>
  prismaMock[delegate].count.mock.calls.map(([args]) => args?.where);

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

const POPULATED = {
  studentProfile: [11],
  userRoleAssignment: [3],
  classGroup: [7, 5, 2, 1],
  enrollment: [40, 33],
  assessment: [9, 4, 6],
  attempt: [20, 2, 3, 14, 1, 5],
};

const ALL_ZERO = Object.fromEntries(MODEL_DELEGATES.map((name) => [name, [0]]));

const expectedSnapshot = {
  people: { students: 11, teachers: 3 },
  classes: { total: 7, active: 5, archived: 2 },
  enrollments: { total: 40, active: 33, classesWithoutStudents: 1 },
  learning: { exercises: 9, exams: 4, published: 6 },
  attempts: {
    total: 20,
    inProgress: 2,
    submitted: 3,
    graded: 14,
    expired: 1,
    submittedLast7Days: 5,
  },
};

/** Every `[dottedPath, value]` leaf of a nested plain object. */
function leaves(value, path = '') {
  if (value === null || typeof value !== 'object') return [[path, value]];
  return Object.entries(value).flatMap(([key, child]) =>
    leaves(child, path ? `${path}.${key}` : key),
  );
}

const allWriteCalls = () =>
  MODEL_DELEGATES.flatMap((name) =>
    WRITE_OPS.map((op) => [name, op, prismaMock[name][op]]),
  ).filter(([, , spy]) => spy.mock.calls.length > 0);

/** An authenticated actor holding exactly the given roles. */
const actorWithRoles = (roleNames) => ({
  id: 'u-1',
  name: 'Actor',
  email: 'actor@example.test',
  isActive: true,
  deletedAt: null,
  mfaRecoveryPending: false,
  roleAssignments: roleNames.map((name, index) => ({
    role: { id: `role-${index}`, name, permissions: [] },
  })),
});

/** Drives the real `authenticate` middleware with a controllable session. */
function authenticateAs({ roles = [], token = 'access-token' } = {}) {
  verifyAccessToken.mockResolvedValue({
    userId: 'u-1',
    sessionId: 's-1',
    exp: Math.floor(Date.now() / 1000) + 3600,
  });
  prismaMock.refreshToken.findUnique.mockResolvedValue({
    id: 's-1',
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  findUserWithRoleAssignments.mockResolvedValue(actorWithRoles(roles));
  return token;
}

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/superadmin', superadminRoutes);
  app.use(errorHandler);
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
  setCounts(POPULATED);
  prismaMock.$transaction.mockImplementation((operations) =>
    Promise.all(operations),
  );
});

describe('Turn 306 — academic overview service', () => {
  it('derives each metric from the domain model that owns it', async () => {
    await SuperAdminService.getAcademicOverview();

    // Students are `StudentProfile` rows, not `User` accounts.
    expect(wheres('studentProfile')).toEqual([undefined]);
    // Teachers are TEACHER role assignments. The compound unique
    // (userId, roleId) is what keeps this a distinct-account count.
    expect(wheres('userRoleAssignment')).toEqual([
      { role: { name: 'TEACHER' } },
    ]);
    // Classes split on the ClassStatus enum, and the "no students" figure is a
    // relation filter over ACTIVE enrollments - not a field guess.
    expect(wheres('classGroup')).toEqual([
      undefined,
      { status: 'ACTIVE' },
      { status: 'ARCHIVED' },
      { enrollments: { none: { status: 'ACTIVE' } } },
    ]);
    // Enrollments split on the EnrollmentStatus enum.
    expect(wheres('enrollment')).toEqual([undefined, { status: 'ACTIVE' }]);
    // Learning content splits on AssessmentType, plus the PUBLISHED status.
    expect(wheres('assessment')).toEqual([
      { type: 'EXERCISE' },
      { type: 'EXAM' },
      { status: 'PUBLISHED' },
    ]);
  });

  it('excludes VOID attempts and reads recency from the stored timestamp', async () => {
    const before = Date.now();
    await SuperAdminService.getAcademicOverview();

    expect(wheres('attempt')).toEqual([
      { status: { not: 'VOID' } },
      { status: 'IN_PROGRESS' },
      { status: 'SUBMITTED' },
      { status: 'GRADED' },
      { status: 'EXPIRED' },
      { status: { not: 'VOID' }, submittedAt: { gte: expect.any(Date) } },
    ]);

    const window = wheres('attempt')[5].submittedAt.gte;
    expect(before - SEVEN_DAYS_MS).toBeLessThanOrEqual(window.getTime());
    expect(window.getTime()).toBeLessThanOrEqual(Date.now() - SEVEN_DAYS_MS);
  });

  it('maps the transaction results onto the response contract', async () => {
    const snapshot = await SuperAdminService.getAcademicOverview();

    expect(snapshot).toEqual({
      generatedAt: expect.any(String),
      ...expectedSnapshot,
    });
    expect(Number.isNaN(Date.parse(snapshot.generatedAt))).toBe(false);
  });

  it('keeps the attempt parts equal to the non-void total', async () => {
    const { attempts } = await SuperAdminService.getAcademicOverview();
    const parts =
      attempts.inProgress +
      attempts.submitted +
      attempts.graded +
      attempts.expired;

    expect(parts).toBe(attempts.total);
  });

  it('returns valid zero aggregates on an empty database', async () => {
    setCounts(ALL_ZERO);

    const snapshot = await SuperAdminService.getAcademicOverview();

    expect(snapshot.people).toEqual({ students: 0, teachers: 0 });
    expect(snapshot.classes).toEqual({ total: 0, active: 0, archived: 0 });
    expect(snapshot.enrollments).toEqual({
      total: 0,
      active: 0,
      classesWithoutStudents: 0,
    });
    expect(snapshot.learning).toEqual({ exercises: 0, exams: 0, published: 0 });
    expect(snapshot.attempts).toEqual({
      total: 0,
      inProgress: 0,
      submitted: 0,
      graded: 0,
      expired: 0,
      submittedLast7Days: 0,
    });
    expect(Number.isNaN(Date.parse(snapshot.generatedAt))).toBe(false);
  });

  it('runs every count in one transaction and performs no write', async () => {
    await SuperAdminService.getAcademicOverview();

    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    const [operations] = prismaMock.$transaction.mock.calls[0];
    expect(operations).toHaveLength(17);
    expect(operations.every((entry) => entry instanceof Promise)).toBe(true);

    expect(allWriteCalls()).toEqual([]);
  });

  it('exposes numbers only - no record, identifier or personal field', async () => {
    const snapshot = await SuperAdminService.getAcademicOverview();

    const allowedPaths = [
      'generatedAt',
      ...Object.entries(expectedSnapshot).flatMap(([section, metrics]) =>
        Object.keys(metrics).map((metric) => `${section}.${metric}`),
      ),
    ].sort();

    const actual = leaves(snapshot);
    expect(actual.map(([path]) => path).sort()).toEqual(allowedPaths);

    for (const [path, value] of actual) {
      if (path === 'generatedAt') expect(typeof value).toBe('string');
      else expect(typeof value).toBe('number');
    }

    // No identifier-shaped or personal keys can appear at any depth.
    const serialized = JSON.stringify(snapshot);
    for (const forbidden of [
      'id',
      'email',
      'name',
      'studentNumber',
      'firstName',
      'lastName',
      'token',
      'hash',
    ]) {
      expect(serialized).not.toContain(`"${forbidden}"`);
    }
  });
});

describe('Turn 306 — academic overview route authorization', () => {
  it('rejects an unauthenticated request with the existing auth behaviour', async () => {
    const response = await request(createApp()).get(ENDPOINT);

    expect(response.status).toBe(401);
    expect(response.body.code).toBe('AUTH_MISSING');
    // The credential was rejected before any role decision or query.
    expect(verifyAccessToken).not.toHaveBeenCalled();
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    'TEACHER',
    'ADMIN',
    'USER',
  ])('rejects an authenticated %s with 403', async (role) => {
    authenticateAs({ roles: [role] });

    const response = await request(createApp())
      .get(ENDPOINT)
      .set('Authorization', 'Bearer access-token');

    expect(response.status).toBe(403);
    expect(response.body.code).toBe('ROLE_NOT_ALLOWED');
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('allows SUPERADMIN and returns the aggregate envelope', async () => {
    authenticateAs({ roles: ['SUPERADMIN'] });

    const response = await request(createApp())
      .get(ENDPOINT)
      .set('Authorization', 'Bearer access-token');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: 'success',
      data: { generatedAt: expect.any(String), ...expectedSnapshot },
    });
  });

  it('is read-only: no other method is handled on this path', async () => {
    authenticateAs({ roles: ['SUPERADMIN'] });

    const response = await request(createApp())
      .post(ENDPOINT)
      .set('Authorization', 'Bearer access-token')
      .send({});

    expect(response.status).toBe(404);
    expect(allWriteCalls()).toEqual([]);
  });
});
