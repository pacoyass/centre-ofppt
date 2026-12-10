import request from 'supertest';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

/**
 * I-1 / I-2 — the version routes and the template-file route.
 *
 * These two surfaces had **zero** test coverage before this file, which is why
 * they are written against the real application (`src/index.js`) rather than
 * against a router mounted in isolation: the question is not whether the handlers
 * behave, it is whether the *chain* in front of them does.
 *
 * ## What is real and what is stubbed
 *
 * Real: the global CSRF gate, the real `authorize` and `requirePermission`, the
 * real `authenticateAdapter`, the real routers and controllers.
 *
 * Stubbed: `authenticate` only. Identity is the one thing a test cannot obtain
 * honestly — a real session needs a PASETO access token plus a `refreshToken` row
 * plus role assignments — and stubbing identity is what lets the **real**
 * authorization layer be exercised instead of a fake one. Every other middleware
 * in the chain runs as it does in production.
 *
 * Prisma and the artifact store are stubbed so nothing touches a database or the
 * filesystem.
 *
 * ## The properties that matter
 *
 * A student session must not reach any of these routes; a teacher must not reach
 * another teacher's version; and a *teacher* session must not satisfy the adapter
 * chain — the two credentials are not interchangeable in either direction.
 */

const TEST_ADAPTER_TOKEN = 'version-routes-test-adapter-token';
const ORIGINAL_ADAPTER_TOKEN = process.env.PACKET_TRACER_ADAPTER_TOKEN;
process.env.PACKET_TRACER_ADAPTER_TOKEN = TEST_ADAPTER_TOKEN;

const OWN_VERSION = '22222222-2222-4222-8222-222222222222';
const FOREIGN_VERSION = '33333333-3333-4333-8333-333333333333';
const ASSESSMENT_ID = '44444444-4444-4444-8444-444444444444';
const TEMPLATE_ID = '55555555-5555-4555-8555-555555555555';

const state = {
  /** Whatever the stubbed `authenticate` should put on `req.user`. */
  user: undefined,
  /** Set to answer `assessmentVersion.findFirst` — the ownership predicate. */
  ownedVersion: null,
  /** Set to answer `packetTracerTemplate.findFirst`. */
  templateRow: null,
};

vi.mock('../core/middlewares/auth.middleware.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    // Identity is injected; `authorize` and `requirePermission` below are the
    // real implementations, so the role and permission gates are under test.
    authenticate: (req, _res, next) => {
      if (state.user !== undefined) req.user = state.user;
      return next();
    },
  };
});

vi.mock('../core/config/prisma.js', () => {
  const delegates = new Map();
  const emptyResultFor = (method) => {
    if (method === 'findMany' || method === 'groupBy') return [];
    if (method === 'count') return 0;
    if (method === 'updateMany' || method === 'deleteMany') return { count: 0 };
    return null;
  };
  const delegate = () =>
    new Proxy(
      {},
      {
        get: (_t, method) =>
          typeof method === 'string'
            ? vi.fn().mockResolvedValue(emptyResultFor(method))
            : undefined,
      },
    );
  const prisma = new Proxy(
    {},
    {
      get: (_t, prop) => {
        if (typeof prop !== 'string') return undefined;
        if (prop === 'assessmentVersion') {
          return {
            findFirst: vi.fn(() => Promise.resolve(state.ownedVersion)),
            findUnique: vi.fn(() => Promise.resolve(state.ownedVersion)),
            update: vi.fn(() => Promise.resolve(state.ownedVersion)),
          };
        }
        if (prop === 'packetTracerTemplate') {
          return {
            findFirst: vi.fn(() => Promise.resolve(state.templateRow)),
            findMany: vi.fn(() => Promise.resolve([])),
          };
        }
        if (prop === '$transaction') return vi.fn((arg) => arg(prisma));
        if (prop.startsWith('$')) return vi.fn().mockResolvedValue(null);
        if (!delegates.has(prop)) delegates.set(prop, delegate());
        return delegates.get(prop);
      },
    },
  );
  return { default: prisma };
});

vi.mock('../core/config/redis.js', () => ({
  isRedisAvailable: () => false,
  getRedisClient: vi.fn().mockReturnValue(null),
  closeRedisClient: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../queues/connection.js', () => ({
  isRedisAvailable: false,
  redisConnection: {},
  closeRedisConnection: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../queues/workers/notification.worker.js', () => ({
  initNotificationWorker: vi.fn().mockReturnValue(null),
  closeNotificationWorker: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../queues/workers/packet-tracer.worker.js', () => ({
  initPacketTracerWorker: vi.fn().mockReturnValue(null),
  closePacketTracerWorker: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../core/config/index.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    config: {
      ...actual.config,
      redis: { ...actual.config.redis, enabled: false, required: false },
    },
  };
});

// The artifact store is stubbed so the template-file route serves known bytes
// without reading a real file.
const ARTIFACT_BYTES = Buffer.from('a-known-template-artifact');
vi.mock('../modules/packet-tracer/services/artifact-store.js', async () => {
  const limits = await import(
    '../modules/packet-tracer/domain/artifact-limits.js'
  );
  return {
    ...limits,
    artifactExists: vi.fn().mockResolvedValue(true),
    computeArtifactDigest: vi.fn().mockResolvedValue('f'.repeat(64)),
    readArtifact: vi
      .fn()
      .mockResolvedValue(Buffer.from('a-known-template-artifact')),
    writeArtifact: vi.fn(),
    removeArtifact: vi.fn(),
  };
});

vi.mock('../core/utils/logger.js', async (importOriginal) => {
  const actual = await importOriginal();
  const silent = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    trace: vi.fn(),
    fatal: vi.fn(),
  };
  return {
    ...actual,
    logger: silent,
    httpLogger: (_req, _res, next) => next(),
  };
});

let app;

beforeAll(async () => {
  app = (await import('../index.js')).default;
});

const TEACHER = {
  userId: 'teacher-1',
  role: 'TEACHER',
  roles: ['TEACHER'],
  permissions: ['assessments:read', 'assessments:write'],
};
const STUDENT = {
  userId: 'student-1',
  role: 'USER',
  roles: ['USER'],
  permissions: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  process.env.PACKET_TRACER_ADAPTER_TOKEN = TEST_ADAPTER_TOKEN;
  state.user = undefined;
  state.ownedVersion = null;
  state.templateRow = null;
});

afterAll(() => {
  if (ORIGINAL_ADAPTER_TOKEN === undefined) {
    delete process.env.PACKET_TRACER_ADAPTER_TOKEN;
  } else {
    process.env.PACKET_TRACER_ADAPTER_TOKEN = ORIGINAL_ADAPTER_TOKEN;
  }
});

const versionPath = (versionId, suffix = '') =>
  `/api/assessments/${ASSESSMENT_ID}/versions/${versionId}/packet-tracer${suffix}`;

/**
 * A CSRF token bound to this agent's anonymous cookie.
 *
 * The global gate protects every teacher mutation, and it runs **before**
 * authentication — so a mutation without a token is refused as `403
 * EBADCSRFTOKEN` whatever the identity is. Any test of the authorization layer on
 * a mutation therefore has to carry a token, or it would be measuring CSRF.
 */
async function csrfFor(agent) {
  const response = await agent.get('/get-csrf-token');
  const token = response.body?.csrfToken ?? response.headers['x-csrf-token'];
  expect(token, 'a CSRF token must be obtainable for this test').toBeTruthy();
  return token;
}

/** A version the acting teacher owns, shaped as `VERSION_SELECT` would return it. */
const ownedVersion = () => ({
  id: OWN_VERSION,
  assessmentId: ASSESSMENT_ID,
  publishedAt: null,
  packetTracerTemplateId: null,
  packetTracerSpec: null,
  assessment: { id: ASSESSMENT_ID, teacherId: 'teacher-1', type: 'EXAM' },
  packetTracerTemplate: null,
});

describe('I-1 — the read routes require a teacher', () => {
  const readRoutes = [
    ['GET', versionPath(OWN_VERSION)],
    ['GET', versionPath(OWN_VERSION, '/definition')],
  ];

  it.each(
    readRoutes,
  )('refuses %s %s with no identity at all', async (_m, path) => {
    state.user = undefined;
    const response = await request(app).get(path);

    expect(response.status).toBe(401);
  });

  it.each(
    readRoutes,
  )('refuses %s %s for a student session', async (_m, path) => {
    state.user = STUDENT;
    const response = await request(app).get(path);

    // `authorize('TEACHER')` is a role gate, not a permission gate.
    expect(response.status).toBe(403);
    expect(response.body.code).toBe('ROLE_NOT_ALLOWED');
  });

  it('refuses a teacher who lacks the academic permission', async () => {
    state.user = { ...TEACHER, permissions: [] };
    const response = await request(app).get(versionPath(OWN_VERSION));

    expect(response.status).toBe(403);
    expect(response.body.code).toBe('PERMISSION_DENIED');
  });
});

describe('I-1 — the mutation routes require a teacher AND a CSRF token', () => {
  it('refuses a mutation with no CSRF token before it ever reaches the role gate', async () => {
    // Ordering, asserted rather than assumed: CSRF is a global gate mounted before
    // every router, so the answer is the same for a student, a teacher or nobody.
    state.user = TEACHER;
    const response = await request(app)
      .patch(versionPath(OWN_VERSION))
      .send({ templateId: TEMPLATE_ID });

    expect(response.status).toBe(403);
    expect(response.body.code).toBe('EBADCSRFTOKEN');
  });

  it('refuses a student session on PATCH once the CSRF token is supplied', async () => {
    state.user = STUDENT;
    const agent = request.agent(app);
    const token = await csrfFor(agent);

    const response = await agent
      .patch(versionPath(OWN_VERSION))
      .set('X-CSRF-Token', token)
      .send({ templateId: TEMPLATE_ID });

    expect(response.status).toBe(403);
    expect(response.body.code).toBe('ROLE_NOT_ALLOWED');
  });

  it('refuses a student session on POST /test once the CSRF token is supplied', async () => {
    state.user = STUDENT;
    const agent = request.agent(app);
    const token = await csrfFor(agent);

    const response = await agent
      .post(versionPath(OWN_VERSION, '/test'))
      .set('X-CSRF-Token', token)
      .send({});

    expect(response.status).toBe(403);
    expect(response.body.code).toBe('ROLE_NOT_ALLOWED');
  });

  it('refuses a read-only teacher on PATCH', async () => {
    state.user = { ...TEACHER, permissions: ['assessments:read'] };
    const agent = request.agent(app);
    const token = await csrfFor(agent);

    const response = await agent
      .patch(versionPath(OWN_VERSION))
      .set('X-CSRF-Token', token)
      .send({ templateId: TEMPLATE_ID });

    expect(response.status).toBe(403);
    expect(response.body.code).toBe('PERMISSION_DENIED');
  });
});

describe('I-1 — cross-teacher ownership', () => {
  it('answers 404 for a read of a version the teacher does not own, never 403', async () => {
    state.user = TEACHER;
    // The ownership predicate lives inside the query, so a foreign row simply
    // matches nothing — the same answer a missing version gets, so the response
    // cannot be used to probe which ids exist.
    state.ownedVersion = null;

    for (const path of [
      versionPath(FOREIGN_VERSION),
      versionPath(FOREIGN_VERSION, '/definition'),
    ]) {
      expect((await request(app).get(path)).status).toBe(404);
    }
  });

  it('answers 404 for a mutation on a foreign version once CSRF is satisfied', async () => {
    state.user = TEACHER;
    state.ownedVersion = null;
    const agent = request.agent(app);
    const token = await csrfFor(agent);

    const response = await agent
      .post(versionPath(FOREIGN_VERSION, '/test'))
      .set('X-CSRF-Token', token)
      .send({});

    expect(response.status).toBe(404);
  });

  it('answers 200 with the safe state when the teacher does own it', async () => {
    state.user = TEACHER;
    state.ownedVersion = ownedVersion();

    const response = await request(app).get(versionPath(OWN_VERSION));

    expect(response.status).toBe(200);
    expect(response.body.data.template).toBeNull();
    expect(response.body.data.latestRun).toBeNull();
  });

  it('refuses to write to an already published version', async () => {
    state.user = TEACHER;
    state.ownedVersion = { ...ownedVersion(), publishedAt: new Date() };
    const agent = request.agent(app);
    const token = await csrfFor(agent);

    const response = await agent
      .patch(versionPath(OWN_VERSION))
      .set('X-CSRF-Token', token)
      .send({ templateId: TEMPLATE_ID });

    expect(response.status).toBe(409);
  });

  it('validates the route params as UUIDs', async () => {
    state.user = TEACHER;

    const response = await request(app).get(
      `/api/assessments/${ASSESSMENT_ID}/versions/not-a-uuid/packet-tracer`,
    );

    expect(response.status).toBe(400);
  });
});

describe('I-2 — the template-file route is adapter-only', () => {
  const filePath = `/api/packet-tracer/templates/${TEMPLATE_ID}/file`;

  it('refuses an unauthenticated caller', async () => {
    const response = await request(app).get(filePath);

    expect(response.status).toBe(401);
    expect(response.body.code).toBe('ADAPTER_AUTH_MISSING');
  });

  it('refuses a teacher session — the two credentials are not interchangeable', async () => {
    // A teacher is the most privileged identity that could plausibly try this, and
    // the adapter chain is a separate credential entirely. The value below stands
    // in for a real PASETO access token: it is a valid `Bearer` header, so the
    // adapter middleware *compares* it rather than reporting it missing, and the
    // comparison fails.
    state.user = TEACHER;
    const response = await request(app)
      .get(filePath)
      .set('Authorization', 'Bearer v4.local.a-paseto-access-token');

    expect(response.status).toBe(401);
    expect(response.body.code).toBe('ADAPTER_AUTH_INVALID');
  });

  it('refuses a student session', async () => {
    state.user = STUDENT;
    const response = await request(app)
      .get(filePath)
      .set('Authorization', 'Bearer v4.local.a-paseto-access-token');

    expect(response.status).toBe(401);
    expect(response.body.code).toBe('ADAPTER_AUTH_INVALID');
  });

  it('answers 404 for a template that does not exist', async () => {
    state.templateRow = null;
    const response = await request(app)
      .get(filePath)
      .set('Authorization', `Bearer ${TEST_ADAPTER_TOKEN}`);

    expect(response.status).toBe(404);
  });

  it('serves the bytes with the digest header for a template that does exist', async () => {
    state.templateRow = {
      key: 'mqtt-basic',
      sha256: 'f'.repeat(64),
      storageKey: 'a5/2d/abc.pka',
    };

    const response = await request(app)
      .get(filePath)
      .set('Authorization', `Bearer ${TEST_ADAPTER_TOKEN}`);

    expect(response.status).toBe(200);
    expect(response.headers['x-content-sha256']).toBe('f'.repeat(64));
    expect(response.headers['content-disposition']).toContain('mqtt-basic.pka');
    // Not cacheable: the digest, not the URL, is the identity.
    expect(response.headers['cache-control']).toBe('no-store');
    expect(Buffer.from(response.body).toString()).toBe(
      ARTIFACT_BYTES.toString(),
    );
  });

  it('does not answer the teacher catalogue to an adapter credential either', async () => {
    // The adapter token must not satisfy the teacher chain: the catalogue is
    // teacher-scoped, and a service credential is not a teacher.
    //
    // The exact error code is deliberately not pinned here. This suite stubs
    // `authenticate` to inject identity, so the token is never put through PASETO
    // verification and the refusal comes from "no identity" rather than from
    // "invalid access token". What the assertion does establish is the property
    // that matters: presenting the adapter secret grants nothing.
    const response = await request(app)
      .get('/api/packet-tracer/templates')
      .set('Authorization', `Bearer ${TEST_ADAPTER_TOKEN}`);

    expect(response.status).toBe(401);
    expect(['AUTH_MISSING', 'AUTH_INVALID', 'UNAUTHORIZED']).toContain(
      response.body.code,
    );
  });
});
