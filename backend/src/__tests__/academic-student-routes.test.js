import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `POST /api/students` and the temporary-credential first-login flow.
 *
 * ## What this file proves
 * The owner-approved contract for student creation is a set of *invariants*, not
 * a happy path, so the assertions are grouped accordingly:
 *
 * - **Atomicity (BR-2.14 `[C]`).** `User`, `StudentProfile` and `Enrollment` are
 *   written through one `$transaction`; a failure at any step surfaces as an
 *   error and never as a partially created student.
 * - **Number allocation (BR-2.10 / BR-2.11 `[C]`).** The shape is `STU-` + 8
 *   characters from the documented alphabet, a collision on
 *   `studentNumberNormalized` is retried, and five collisions yield
 *   `503 STUDENT_NUMBER_ALLOCATION_FAILED`.
 * - **Credential handling.** Only an Argon2id hash is persisted, the plaintext
 *   appears exactly once (creation response) and only when the teacher must hand
 *   it over, and no response or audit row ever carries a secret.
 * - **Ownership and state.** A foreign class is `404` (never `403`), an archived
 *   class is `409 CLASS_ARCHIVED`, and a client-supplied `studentNumber` is
 *   `400`.
 * - **Mandatory setup.** First login yields a setup token and no session; the
 *   temporary credential stops verifying once setup clears its hash.
 *
 * ## Isolation
 * Both services under test drive the one Prisma ORM 7 singleton
 * (`../core/config/prisma.js`), so a single mock replaces it. That mock is a
 * hybrid: a delegate method an individual test pins answers from the spy, and
 * every other method answers from the shared in-memory table
 * (`./helpers/v7-db-fake.js`). Neither path constructs a client or a pool.
 * `hashPassword`/`comparePassword` stay **real** (Argon2id)
 * so the hashing assertions test the production utility rather than a stub.
 * Only the PASETO setup-token helpers are stubbed, because the token payload is
 * asserted separately against the real implementation.
 */

const { prismaMock, v7, state } = vi.hoisted(() => {
  /* ---------------------------------------------------------------------
   * Prisma ORM 7 stand-in.
   *
   * Both services under test drive the one v7 singleton, so this file now has a
   * single client. Each delegate read/write falls through to the shared
   * in-memory fake (`helpers/v7-db-fake.js`), which evaluates the recorded
   * `where` object against live rows and mutates them. A delegate an individual
   * test pins with `mockResolvedValue`/`mockImplementation` wins over the table,
   * which keeps this suite's call-argument assertions intact.
   * ------------------------------------------------------------------ */
  const model = () => ({
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    createMany: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    delete: vi.fn(),
    deleteMany: vi.fn(),
    upsert: vi.fn(),
  });

  const prismaMock = {
    userRole: model(),
    userRoleAssignment: model(),
    classGroup: model(),
    user: model(),
    studentProfile: model(),
    enrollment: model(),
    auditLog: model(),
    activityLog: model(),
    refreshToken: model(),
    $transaction: vi.fn(),
  };

  const failures = new Map();

  const v7 = {
    store: {},
    calls: [],
    /** One-shot injected failures, keyed `<Model>:<op>`. */
    failOn: ({ model: modelName, op }) => {
      const queue = failures.get(`${modelName}:${op}`);
      return queue && queue.length > 0 ? queue.shift() : undefined;
    },
    /** Inserts (or replaces, by id) a row the fake can then match. */
    seed: (modelName, row) => {
      if (!v7.store[modelName]) v7.store[modelName] = [];
      const rows = v7.store[modelName];
      const index =
        row.id === undefined
          ? -1
          : rows.findIndex((candidate) => candidate.id === row.id);

      if (index >= 0) rows[index] = { ...row };
      else rows.push({ ...row });

      return row;
    },
    clear: (modelName) => {
      v7.store[modelName] = [];
    },
    failNext: (modelName, operation, error) => {
      const key = `${modelName}:${operation}`;
      const queue = failures.get(key) ?? [];
      queue.push(error);
      failures.set(key, queue);
    },
    reset: () => {
      for (const modelName of Object.keys(v7.store)) delete v7.store[modelName];
      v7.calls.length = 0;
      failures.clear();
      for (const delegate of Object.values(prismaMock)) {
        if (!delegate || typeof delegate !== 'object') continue;
        for (const spy of Object.values(delegate)) spy.mockReset();
      }
    },
  };

  return {
    prismaMock,
    v7,
    state: { user: undefined, emailDelivered: true },
  };
});

/** Every statement the shared fake recorded, filtered by model + operation. */
const callsFor = (modelName, operation) =>
  v7.calls.filter((call) => call.model === modelName && call.op === operation);

/** The most recent matching statement, for payload assertions. */
const lastCall = (modelName, operation) =>
  callsFor(modelName, operation).at(-1);

/**
 * One client, two callers.
 *
 * `student.service.js` and `student-credential.service.js` both drive the v7
 * singleton now, so a single mock serves both. Each method defers to a spy an
 * individual test pinned; otherwise the shared in-memory table answers.
 * `config/index.js` calls `dotenv.config()` on import, so this mock is also the
 * guarantee that nothing here can construct a pool.
 */
// `completeSetup` now runs the blocking breach control. HIBP is a third-party
// network call, so it is stubbed here rather than left to reach the internet.
vi.mock('../core/utils/hibp.service.js', () => ({
  checkPasswordBreach: vi.fn().mockResolvedValue({
    isBreached: false,
    breachCount: 0,
    error: null,
  }),
}));

vi.mock('../core/config/prisma.js', async () => {
  const { createV7DbFake } = await import('./helpers/v7-db-fake.js');
  const { prisma } = createV7DbFake(v7);

  const resolveOperation = (delegate, operation) => {
    const spy = prismaMock[delegate]?.[operation];
    const table = prisma[delegate]?.[operation];

    return (...args) => {
      if (
        typeof spy?.getMockImplementation === 'function' &&
        spy.getMockImplementation()
      ) {
        return spy(...args);
      }

      if (typeof table !== 'function') {
        throw new Error(
          `prisma v7 fake: ${delegate}.${operation} is not modelled`,
        );
      }

      return table(...args);
    };
  };

  const client = new Proxy(
    {},
    {
      get: (_target, property) => {
        if (typeof property !== 'string' || property === 'then') {
          return undefined;
        }

        if (property === '$transaction') {
          return (...args) =>
            prismaMock.$transaction.getMockImplementation()
              ? prismaMock.$transaction(...args)
              : prisma.$transaction(...args);
        }

        if (property.startsWith('$')) {
          const actual = prisma[property];
          if (typeof actual === 'function') return actual.bind(prisma);

          throw new Error(`prisma v7 fake: ${property} is not modelled`);
        }

        return new Proxy(
          {},
          {
            get: (_delegate, operation) =>
              resolveOperation(property, String(operation)),
          },
        );
      },
    },
  );

  // Interactive transactions hand their callback this same client, so a
  // `tx.studentProfile.findFirst(...)` read-back sees the rows the earlier
  // `tx.*.create(...)` statements wrote into the shared table.
  v7.client = client;

  return { default: client };
});

vi.mock('../core/utils/email.service.js', () => ({
  EmailService: {
    // The real guard, so this suite keeps exercising the production path: a
    // provider failure is absorbed here and reported as `false`.
    bestEffort: async (_label, send) => {
      try {
        return await send();
      } catch {
        return false;
      }
    },
    sendEmail: vi.fn(async () => state.emailDelivered),
    getBaseTemplate: (content) => `<html>${content}</html>`,
  },
}));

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

// The PASETO setup token is replaced with a deterministic stand-in. The real
// implementation is asserted separately in the last test block.
vi.mock('../core/utils/auth.js', async (importOriginal) => {
  const actual = await importOriginal();
  const { UnauthorizedError } = await import('../core/errors/errors.js');

  return {
    ...actual,
    generateSetupToken: vi.fn(async (userId) => `setup-token-for:${userId}`),
    verifySetupToken: vi.fn(async (token) => {
      if (typeof token !== 'string' || !token.startsWith('setup-token-for:')) {
        throw new UnauthorizedError(
          'Invalid or expired setup token',
          'AUTH_INVALID',
        );
      }
      return { userId: token.slice('setup-token-for:'.length) };
    }),
  };
});

const { default: studentRoutes } = await import(
  '../modules/academics/routes/student.routes.js'
);
const { StudentService } = await import(
  '../modules/academics/services/student.service.js'
);
const { StudentCredentialService } = await import(
  '../modules/auth/services/student-credential.service.js'
);
const { toStudentSummaryDTO } = await import(
  '../modules/academics/serializers/student.serializer.js'
);
const { EmailService } = await import('../core/utils/email.service.js');
const { comparePassword } = await import('../core/utils/auth.js');

const TEACHER_ID = 'teacher-0000-0000-0000-000000000001';
const CLASS_ID = 'class-0000-0000-0000-000000000001';
const ROLE_ID = 'role-user-0000-0000-0000-00000000001';
const STUDENT_NUMBER_PATTERN = /^STU-[0-9A-HJKMNP-TV-Z]{8}$/;

const teacherContext = (permissions = ['students:write']) => ({
  userId: TEACHER_ID,
  roles: ['TEACHER'],
  role: 'TEACHER',
  permissions,
});

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/students', studentRoutes);
  app.use((error, _req, res, _next) => {
    console.error('DEBUG_ERR', error);
    res.status(error.statusCode ?? 500).json({
      status: 'error',
      message: error.message,
      code: error.code ?? null,
    });
  });
  return app;
}

function activeClass(overrides = {}) {
  return {
    id: CLASS_ID,
    teacherId: TEACHER_ID,
    status: 'ACTIVE',
    ...overrides,
  };
}

const validBody = {
  firstName: 'Salma',
  lastName: 'Bennani',
  classGroupId: CLASS_ID,
};

const STUDENT_USER_ID = 'user-1';
const STUDENT_PROFILE_ID = 'profile-1';

/**
 * Seeds the two rows `student-credential.service.js` reads.
 *
 * `studentProfile.findFirst({ include: { user: true } })` joins on `userId`, so
 * the fixture is two flat rows rather than one pre-joined object: the shared
 * fake resolves the relation itself. Seeding by `id` replaces, so a test can
 * override a field without leaving a stale duplicate behind.
 */
function seedStudentAccount({
  hash,
  email = 'salma@example.com',
  account = {},
  profile = {},
} = {}) {
  v7.seed('User', {
    id: STUDENT_USER_ID,
    email,
    isActive: true,
    deletedAt: null,
    failedLoginAttempts: 0,
    lockUntil: null,
    temporaryPasswordHash: hash,
    ...account,
  });

  v7.seed('StudentProfile', {
    id: STUDENT_PROFILE_ID,
    userId: STUDENT_USER_ID,
    studentNumber: 'STU-7K4M2QC9',
    studentNumberNormalized: 'STU-7K4M2QC9',
    ...profile,
  });
}

/**
 * The error Prisma raises for a duplicate-key violation on `users.email`.
 *
 * The service must translate exactly this code into 409 `STUDENT_EMAIL_TAKEN`
 * and rethrow anything else, so the shape has to match the client's contract.
 */
function uniqueEmailViolation() {
  const error = new Error('Unique constraint failed on the fields: (`email`)');
  error.code = 'P2002';
  error.meta = { target: ['email'] };
  return error;
}

beforeEach(() => {
  vi.clearAllMocks();
  // `clearAllMocks` clears calls but not implementations, so the shared table,
  // its recorder, any queued failure and every pinned spy are rebuilt per test.
  v7.reset();
  state.user = teacherContext();
  state.emailDelivered = true;

  prismaMock.userRole.findFirst.mockResolvedValue({ id: ROLE_ID });
  prismaMock.classGroup.findUnique.mockResolvedValue(activeClass());

  // No write is pinned. `createStudent` writes inside one transaction and then
  // reads the profile back through `studentProfile.findFirst({ include: { user
  // } })`, so the account, profile and enrollment must land in the same
  // in-memory table the read-back queries.
  // The service uses the callback form; the array form is accepted so a stray
  // `$transaction([...])` in any service still settles instead of hanging.
  prismaMock.$transaction.mockImplementation(async (arg) =>
    Array.isArray(arg) ? Promise.all(arg) : arg(v7.client ?? prismaMock),
  );
});

describe('POST /api/students — authorization', () => {
  it('rejects an unauthenticated request', async () => {
    state.user = undefined;
    const res = await request(createApp())
      .post('/api/students')
      .send(validBody);

    expect(res.status).toBe(401);
    expect(callsFor('User', 'create')).toHaveLength(0);
  });

  it('rejects a non-teacher account', async () => {
    state.user = { ...teacherContext(), roles: ['USER'], role: 'USER' };
    const res = await request(createApp())
      .post('/api/students')
      .send(validBody);

    expect(res.status).toBe(403);
    expect(callsFor('User', 'create')).toHaveLength(0);
  });

  it('rejects a teacher without students:write', async () => {
    state.user = teacherContext([]);
    const res = await request(createApp())
      .post('/api/students')
      .send(validBody);

    expect(res.status).toBe(403);
    expect(res.body.message).toContain('students:write');
    expect(callsFor('User', 'create')).toHaveLength(0);
  });
});

describe('POST /api/students — validation', () => {
  it('rejects a client-supplied studentNumber (BR-2.12)', async () => {
    const res = await request(createApp())
      .post('/api/students')
      .send({ ...validBody, studentNumber: 'STU-AAAAAAAA' });

    expect(res.status).toBe(400);
    expect(callsFor('User', 'create')).toHaveLength(0);
  });

  it('rejects a missing first name', async () => {
    const res = await request(createApp())
      .post('/api/students')
      .send({ lastName: 'Bennani', classGroupId: CLASS_ID });

    expect(res.status).toBe(400);
  });

  it('rejects a malformed email', async () => {
    const res = await request(createApp())
      .post('/api/students')
      .send({ ...validBody, email: 'not-an-email' });

    expect(res.status).toBe(400);
  });

  it('rejects an email on the reserved placeholder domain', async () => {
    const res = await request(createApp())
      .post('/api/students')
      .send({ ...validBody, email: 'abc@student.invalid' });

    expect(res.status).toBe(400);
  });
});

describe('POST /api/students — ownership and class state', () => {
  it('answers 404 for a class owned by another teacher', async () => {
    prismaMock.classGroup.findUnique.mockResolvedValue(
      activeClass({ teacherId: 'somebody-else' }),
    );

    const res = await request(createApp())
      .post('/api/students')
      .send(validBody);

    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Class not found');
    expect(callsFor('User', 'create')).toHaveLength(0);
  });

  it('answers 404 for a class that does not exist', async () => {
    prismaMock.classGroup.findUnique.mockResolvedValue(null);

    const res = await request(createApp())
      .post('/api/students')
      .send(validBody);

    expect(res.status).toBe(404);
  });

  it('answers 409 CLASS_ARCHIVED for an archived class', async () => {
    prismaMock.classGroup.findUnique.mockResolvedValue(
      activeClass({ status: 'ARCHIVED' }),
    );

    const res = await request(createApp())
      .post('/api/students')
      .send(validBody);

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('CLASS_ARCHIVED');
    expect(callsFor('User', 'create')).toHaveLength(0);
  });

  it('answers 500 before writing when the USER role is not seeded', async () => {
    prismaMock.userRole.findFirst.mockResolvedValue(null);

    const res = await request(createApp())
      .post('/api/students')
      .send(validBody);

    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ROLE_NOT_SEEDED');
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });
});

describe('POST /api/students — creation without an email', () => {
  it('creates the student and returns the one-time credential', async () => {
    const res = await request(createApp())
      .post('/api/students')
      .send(validBody);

    expect(res.status).toBe(201);
    expect(res.body.data.student.studentNumber).toMatch(STUDENT_NUMBER_PATTERN);
    expect(res.body.data.student.firstName).toBe('Salma');
    expect(res.body.data.enrollment.status).toBe('ACTIVE');
    expect(res.body.data.credentials.emailed).toBe(false);
    expect(res.body.data.credentials.requiresEmailAtSetup).toBe(true);
    expect(res.body.data.credentials.emailOnFile).toBeNull();
    expect(typeof res.body.data.temporaryPassword).toBe('string');
    expect(res.body.data.temporaryPassword.length).toBeGreaterThanOrEqual(12);
    expect(EmailService.sendEmail).not.toHaveBeenCalled();
  });

  it('persists only a hash of the temporary password', async () => {
    const res = await request(createApp())
      .post('/api/students')
      .send(validBody);
    const plaintext = res.body.data.temporaryPassword;

    const { data } = lastCall('User', 'create');

    expect(data.temporaryPasswordHash).toBeTruthy();
    expect(data.temporaryPasswordHash).not.toBe(plaintext);
    expect(data.temporaryPasswordHash).not.toContain(plaintext);
    expect(await comparePassword(plaintext, data.temporaryPasswordHash)).toBe(
      true,
    );
  });

  it('creates the account active, with the USER role and an unusable password', async () => {
    await request(createApp()).post('/api/students').send(validBody);

    const { data } = lastCall('User', 'create');
    expect(data.isActive).toBe(true);
    expect(data.password).toBeTruthy();

    // The grant is an `upsert` now: `createAccount` grants idempotently so a
    // replayed call cannot fail on the `@@unique([userId, roleId])` key. The
    // payload it writes is unchanged.
    const { create: assignment } = lastCall('UserRoleAssignment', 'upsert');
    expect(assignment.roleId).toBe(ROLE_ID);
    expect(assignment.assignedById).toBe(TEACHER_ID);

    // The stored password must not be the temporary credential, or the normal
    // login path would accept a credential that is supposed to expire.
    expect(await comparePassword('anything', data.password)).toBe(false);
  });

  it('creates a Profile for the new account, so the student can open the app', async () => {
    // The defect this guards: provisioning wrote `User` + grant + `StudentProfile`
    // but no `Profile`. `GET /api/users/profile` read that row on every guarded
    // layout, answered 400 without it, `fetchUser()` returned null, and the account
    // was redirected to the sign-in page it had just come from.
    await request(createApp()).post('/api/students').send(validBody);

    const profileCalls = callsFor('Profile', 'create');

    expect(profileCalls).toHaveLength(1);
    expect(profileCalls[0].data.userId).toEqual(expect.any(String));
    // One profile per one account, pointing at it.
    expect(callsFor('User', 'create')).toHaveLength(1);
  });

  it('never returns the hash in any response field', async () => {
    const res = await request(createApp())
      .post('/api/students')
      .send(validBody);
    const serialized = JSON.stringify(res.body);

    expect(serialized).not.toContain('temporaryPasswordHash');
    expect(serialized).not.toContain('$argon2');
    expect(res.body.data.student.studentNumberNormalized).toBeUndefined();
    expect(res.body.data.student.userId).toBeUndefined();
  });

  it('records an audit entry that carries no secret', async () => {
    const res = await request(createApp())
      .post('/api/students')
      .send(validBody);
    const { data } = lastCall('AuditLog', 'create');

    expect(data.action).toBe('STUDENT_CREATED');
    expect(data.userId).toBe(TEACHER_ID);
    expect(data.details.hasRealEmail).toBe(false);

    const serialized = JSON.stringify(data.details);
    expect(serialized).not.toContain(res.body.data.temporaryPassword);
    expect(serialized).not.toContain('argon2');
  });

  it('allocates a number from the documented ambiguity-free alphabet', async () => {
    for (let i = 0; i < 12; i += 1) {
      const res = await request(createApp())
        .post('/api/students')
        .send(validBody);
      expect(res.body.data.student.studentNumber).toMatch(
        STUDENT_NUMBER_PATTERN,
      );
    }
    expect(StudentService).toBeDefined();
  });
});

describe('POST /api/students — the credential response is never cacheable', () => {
  // BR-3.25a **[C]**: "the view is not cacheable — the same `Cache-Control:
  // no-store` treatment the project already applies to one-time secrets".
  // `credential_handoff_contract.md` § 6.1 recorded that this header existed
  // nowhere in the backend and named this exact response as one of the two
  // one-time-secret views missing it. The import view was fixed with it; this
  // one is the remaining half.
  it('sets no-store and Pragma on the response that carries the plaintext', async () => {
    const res = await request(createApp())
      .post('/api/students')
      .send(validBody);

    expect(res.status).toBe(201);
    // The body really does carry a credential, so the header is not vacuous.
    expect(typeof res.body.data.temporaryPassword).toBe('string');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers.pragma).toBe('no-cache');
  });

  it('sets them even when the credential was emailed and the field is null', async () => {
    // The header is unconditional on purpose, matching `import.controller.js`
    // L139-144: a header applied on one branch is a header that eventually gets
    // forgotten on the other.
    const res = await request(createApp())
      .post('/api/students')
      .send({ ...validBody, email: 'Salma@Example.com' });

    expect(res.status).toBe(201);
    expect(res.body.data.temporaryPassword).toBeNull();
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers.pragma).toBe('no-cache');
  });
});

describe('POST /api/students — creation with an email', () => {
  it('emails the credentials and withholds the plaintext', async () => {
    const res = await request(createApp())
      .post('/api/students')
      .send({ ...validBody, email: 'Salma@Example.com ' });

    expect(res.status).toBe(201);
    expect(res.body.data.temporaryPassword).toBeNull();
    expect(res.body.data.credentials.emailed).toBe(true);
    expect(res.body.data.credentials.emailOnFile).toBe('salma@example.com');
    expect(res.body.data.credentials.requiresEmailAtSetup).toBe(false);
    expect(EmailService.sendEmail).toHaveBeenCalledTimes(1);

    const [to, subject, html] = EmailService.sendEmail.mock.calls[0];
    expect(to).toBe('salma@example.com');
    expect(subject).toContain('TOPOS');
    // The email is the one place the credential is intentionally delivered.
    expect(html).toContain('STU-');
  });

  it('falls back to returning the credential when delivery fails', async () => {
    state.emailDelivered = false;

    const res = await request(createApp())
      .post('/api/students')
      .send({ ...validBody, email: 'salma@example.com' });

    expect(res.status).toBe(201);
    expect(res.body.data.credentials.emailed).toBe(false);
    expect(typeof res.body.data.temporaryPassword).toBe('string');
  });

  it('answers 409 when the email already belongs to a user', async () => {
    prismaMock.user.findFirst.mockResolvedValue({ id: 'existing-user' });

    const res = await request(createApp())
      .post('/api/students')
      .send({ ...validBody, email: 'taken@example.com' });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('STUDENT_EMAIL_TAKEN');
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });
});

describe('POST /api/students — atomicity and number allocation', () => {
  it('regenerates the number when studentNumberNormalized collides', async () => {
    const collision = Object.assign(new Error('unique'), {
      code: 'P2002',
      meta: { target: ['studentNumberNormalized'] },
    });

    prismaMock.$transaction
      .mockImplementationOnce(async () => {
        throw collision;
      })
      .mockImplementation(async (fn) => fn(v7.client));

    const res = await request(createApp())
      .post('/api/students')
      .send(validBody);

    expect(res.status).toBe(201);
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(2);
  });

  it('answers 503 after five number collisions', async () => {
    const collision = Object.assign(new Error('unique'), {
      code: 'P2002',
      meta: { target: ['studentNumberNormalized'] },
    });
    prismaMock.$transaction.mockImplementation(async () => {
      throw collision;
    });

    const res = await request(createApp())
      .post('/api/students')
      .send(validBody);

    expect(res.status).toBe(503);
    expect(res.body.code).toBe('STUDENT_NUMBER_ALLOCATION_FAILED');
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(5);
  });

  it('does not retry an email conflict as a number collision', async () => {
    prismaMock.$transaction.mockImplementation(async () => {
      throw Object.assign(new Error('unique'), {
        code: 'P2002',
        meta: { target: ['email'] },
      });
    });

    const res = await request(createApp())
      .post('/api/students')
      .send(validBody);

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('STUDENT_EMAIL_TAKEN');
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
  });

  it('surfaces an enrollment failure instead of reporting success', async () => {
    prismaMock.enrollment.create.mockRejectedValue(
      new Error('enrollment rejected by the database'),
    );

    const res = await request(createApp())
      .post('/api/students')
      .send(validBody);

    expect(res.status).toBe(500);
    expect(res.body.status).toBe('error');
    // The audit row is written inside the same transaction, so it must not have
    // been reached before the enrollment write.
    expect(callsFor('AuditLog', 'create')).toHaveLength(0);
  });
});

describe('StudentCredentialService.login', () => {
  const actor = { ipAddress: '127.0.0.1', userAgent: 'vitest' };

  beforeEach(() => {
    seedStudentAccount({ hash: '$argon2id$placeholder' });
  });

  it('issues a setup token and no session for valid credentials', async () => {
    const { hashPassword } = await import('../core/utils/auth.js');
    const hash = await hashPassword('TempPassw0rd!x');

    seedStudentAccount({ hash });

    const result = await StudentCredentialService.login({
      studentNumber: 'stu-7k4m2qc9',
      temporaryPassword: 'TempPassw0rd!x',
      actor,
    });

    expect(result.setupRequired).toBe(true);
    expect(result.setupToken).toBe('setup-token-for:user-1');
    expect(result.studentNumber).toBe('STU-7K4M2QC9');
    // No session artefact of any kind.
    expect(result.accessToken).toBeUndefined();
    expect(result.refreshToken).toBeUndefined();
    expect(result.sessionId).toBeUndefined();
  });

  it('normalizes the student number before lookup (DEC-2)', async () => {
    v7.clear('StudentProfile');

    await expect(
      StudentCredentialService.login({
        studentNumber: '  stu-7k4m2qc9 ',
        temporaryPassword: 'x',
        actor,
      }),
    ).rejects.toMatchObject({ statusCode: 401 });

    // The criterion is the normalized column, and the account comes through the
    // `user` relation — `{ where, include: { user: true } }`.
    const lookup = lastCall('StudentProfile', 'findFirst');
    expect(lookup?.where).toEqual({
      studentNumberNormalized: 'STU-7K4M2QC9',
    });
    expect(lookup?.include).toEqual({ user: true });
  });

  it('rejects an unknown student number with the generic message', async () => {
    await expect(
      StudentCredentialService.login({
        studentNumber: 'STU-NOPE',
        temporaryPassword: 'x',
        actor,
      }),
    ).rejects.toMatchObject({
      statusCode: 401,
      message: 'Invalid credentials',
    });
  });

  it('rejects an account that has no temporary credential left', async () => {
    seedStudentAccount({ hash: null });

    await expect(
      StudentCredentialService.login({
        studentNumber: 'STU-7K4M2QC9',
        temporaryPassword: 'x',
        actor,
      }),
    ).rejects.toMatchObject({
      statusCode: 401,
      message: 'Invalid credentials',
    });
  });

  it('increments the failure counter on a wrong temporary password', async () => {
    const { hashPassword } = await import('../core/utils/auth.js');
    const hash = await hashPassword('TempPassw0rd!x');

    seedStudentAccount({ hash });

    await expect(
      StudentCredentialService.login({
        studentNumber: 'STU-7K4M2QC9',
        temporaryPassword: 'wrong',
        actor,
      }),
    ).rejects.toMatchObject({ statusCode: 401 });

    // The counter moves on the account row itself, addressed by its id.
    const update = lastCall('User', 'update');
    expect(update?.data.failedLoginAttempts).toBe(1);
    expect(update?.data.lockUntil).toBeNull();
    expect(update?.where).toEqual({ id: 'user-1' });
  });

  it('rejects an inactive account', async () => {
    seedStudentAccount({ hash: 'h', account: { isActive: false } });

    await expect(
      StudentCredentialService.login({
        studentNumber: 'STU-7K4M2QC9',
        temporaryPassword: 'x',
        actor,
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe('StudentCredentialService.completeSetup', () => {
  const actor = { ipAddress: '127.0.0.1', userAgent: 'vitest' };

  it('sets the permanent password and invalidates the temporary one', async () => {
    seedStudentAccount({ hash: 'old-hash' });

    const result = await StudentCredentialService.completeSetup({
      setupToken: 'setup-token-for:user-1',
      password: 'BrandNewPassw0rd!',
      actor,
    });

    expect(result.userId).toBe('user-1');

    const update = lastCall('User', 'update');
    expect(update?.data.temporaryPasswordHash).toBeNull();
    expect(update?.data.password).toBeTruthy();
    expect(
      await comparePassword('BrandNewPassw0rd!', update.data.password),
    ).toBe(true);
    expect(update?.data.failedLoginAttempts).toBe(0);
    // The setup lookup is a unique read on the account plus the relation the
    // audit entry reads the profile id from.
    expect(update?.where).toEqual({ id: 'user-1' });
    const lookup = lastCall('User', 'findUnique');
    expect(lookup?.where).toEqual({ id: 'user-1' });
    expect(lookup?.include).toEqual({ studentProfile: true });
  });

  it('requires an email when the account has only a placeholder', async () => {
    seedStudentAccount({
      hash: 'old-hash',
      email: 'abcd1234@student.invalid',
    });

    await expect(
      StudentCredentialService.completeSetup({
        setupToken: 'setup-token-for:user-1',
        password: 'BrandNewPassw0rd!',
        actor,
      }),
    ).rejects.toMatchObject({ statusCode: 400 });

    expect(callsFor('User', 'update')).toHaveLength(0);
  });

  it('accepts an email supplied at setup and stores it', async () => {
    seedStudentAccount({
      hash: 'old-hash',
      email: 'abcd1234@student.invalid',
    });

    await StudentCredentialService.completeSetup({
      setupToken: 'setup-token-for:user-1',
      password: 'BrandNewPassw0rd!',
      email: 'Salma@Example.com',
      actor,
    });

    const update = lastCall('User', 'update');
    expect(update?.data.email).toBe('salma@example.com');
    // The conflict pre-check is a flat `{ id: true }` projection.
    const preCheck = lastCall('User', 'findFirst');
    expect(preCheck?.where).toEqual({ email: 'salma@example.com' });
    expect(preCheck?.select).toEqual({ id: true });
  });

  it('refuses to replay a completed setup', async () => {
    seedStudentAccount({ hash: null });

    await expect(
      StudentCredentialService.completeSetup({
        setupToken: 'setup-token-for:user-1',
        password: 'BrandNewPassw0rd!',
        actor,
      }),
    ).rejects.toMatchObject({ statusCode: 409 });

    expect(callsFor('User', 'update')).toHaveLength(0);
  });

  it('rejects a malformed setup token', async () => {
    await expect(
      StudentCredentialService.completeSetup({
        setupToken: 'not-a-token',
        password: 'BrandNewPassw0rd!',
        actor,
      }),
    ).rejects.toMatchObject({ statusCode: 401 });
  });
});

describe('the placeholder address is never presented as contact information', () => {
  /**
   * Owner decision, ratified 2026-11-05: keep `users.email` NOT NULL UNIQUE and
   * satisfy it with a synthetic `.invalid` address, but never show that address
   * as though it were the student's real one.
   */
  const profileWith = (email) => ({
    id: 'p1',
    studentNumber: 'STU-7K4M2QC9',
    firstName: 'Salma',
    lastName: 'Bennani',
    notes: null,
    createdAt: null,
    updatedAt: null,
    user: { email },
  });

  it('reports null for a placeholder instead of the synthetic address', () => {
    const dto = toStudentSummaryDTO(
      profileWith('k3m9x2qp7rt4vwza@student.invalid'),
    );

    expect(dto.email).toBeNull();
  });

  it('reports a real address unchanged', () => {
    const dto = toStudentSummaryDTO(profileWith('salma@example.com'));

    expect(dto.email).toBe('salma@example.com');
  });

  it('handles a profile whose user was not included', () => {
    const dto = toStudentSummaryDTO(profileWith(undefined));

    expect(dto.email).toBeNull();
  });

  it('never leaks the synthetic address in the creation response', async () => {
    const res = await request(createApp())
      .post('/api/students')
      .send(validBody);

    expect(res.status).toBe(201);
    // The row really does hold a placeholder …
    const { data } = lastCall('User', 'create');
    expect(data.email).toMatch(/@student\.invalid$/);

    // … and the API does not report it as an address.
    expect(res.body.data.student.email).toBeNull();
    expect(res.body.data.credentials.emailOnFile).toBeNull();
    expect(res.body.data.credentials.requiresEmailAtSetup).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain('student.invalid');
  });
});

describe('StudentCredentialService.completeSetup — email conflicts', () => {
  const actor = { ipAddress: '127.0.0.1', userAgent: 'vitest' };

  beforeEach(() => {
    seedStudentAccount({
      hash: 'old-hash',
      email: 'abcd1234@student.invalid',
    });
  });

  it('translates a concurrent uniqueness violation to 409, not 500', async () => {
    // The pre-check passes, then a concurrent account wins the race and the
    // write violates the unique index. That must not surface as a 500.
    v7.failNext('User', 'update', uniqueEmailViolation());

    await expect(
      StudentCredentialService.completeSetup({
        setupToken: 'setup-token-for:user-1',
        password: 'BrandNewPassw0rd!',
        email: 'taken@example.com',
        actor,
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: 'STUDENT_EMAIL_TAKEN',
    });

    // The pre-check really did run against the account table and found nothing,
    // and the write really was attempted exactly once.
    const preCheck = lastCall('User', 'findFirst');
    expect(preCheck?.where).toEqual({ email: 'taken@example.com' });
    expect(preCheck?.select).toEqual({ id: true });
    expect(callsFor('User', 'update')).toHaveLength(1);
  });

  it('still refuses an address already visible at check time', async () => {
    v7.seed('User', { id: 'another-user', email: 'taken@example.com' });

    await expect(
      StudentCredentialService.completeSetup({
        setupToken: 'setup-token-for:user-1',
        password: 'BrandNewPassw0rd!',
        email: 'taken@example.com',
        actor,
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: 'STUDENT_EMAIL_TAKEN',
    });

    const preCheck = lastCall('User', 'findFirst');
    expect(preCheck?.where).toEqual({ email: 'taken@example.com' });
    expect(preCheck?.select).toEqual({ id: true });
    expect(callsFor('User', 'update')).toHaveLength(0);
  });

  it('does not mistake an unrelated write failure for a conflict', async () => {
    v7.failNext('User', 'update', new Error('database is down'));

    await expect(
      StudentCredentialService.completeSetup({
        setupToken: 'setup-token-for:user-1',
        password: 'BrandNewPassw0rd!',
        email: 'salma@example.com',
        actor,
      }),
    ).rejects.toThrow('database is down');
  });
});

describe('setup token is not a session', () => {
  /**
   * The boundary is `authenticate`, not `verifyAccessToken`.
   *
   * `verifyAccessToken` is a signature/addressing check: a correctly signed
   * PASETO with the right `iss`/`aud` passes it, and a first assertion here
   * confirms that the setup token *does* pass — which is the whole reason the
   * next check exists. `authenticate` then enforces the C-10 invariant that a
   * token must be bound to a session, and refuses a token carrying no
   * `sessionId` with `AUTH_NO_SESSION` **before** it looks anything up.
   *
   * Asserting the rejection at the wrong layer would have produced a green test
   * that proved nothing; this is the guarantee that actually keeps a
   * setup-only student out of every protected route.
   */
  it('is refused by authenticate with AUTH_NO_SESSION', async () => {
    const realAuthUtils = await vi.importActual('../core/utils/auth.js');
    const realMiddleware = await vi.importActual(
      '../core/middlewares/auth.middleware.js',
    );

    const token = await realAuthUtils.generateSetupToken('user-1');

    // Signature and addressing are valid: the token is genuine, not tampered.
    const decoded = await realAuthUtils.verifyAccessToken(token);
    expect(decoded.userId).toBe('user-1');
    expect(decoded.sessionId).toBeUndefined();

    const req = {
      headers: { authorization: `Bearer ${token}` },
      cookies: {},
      originalUrl: '/api/students',
      path: '/api/students',
    };

    const error = await new Promise((resolve) => {
      realMiddleware.authenticate(req, {}, resolve);
    });

    expect(error.statusCode).toBe(401);
    expect(error.code).toBe('AUTH_NO_SESSION');
    // Fails closed before touching the session table: no statement against
    // `RefreshToken` reaches the fake at all.
    expect(callsFor('RefreshToken', 'findUnique')).toHaveLength(0);
    expect(
      v7.calls.filter((call) => call.model === 'RefreshToken'),
    ).toHaveLength(0);
  });
});
