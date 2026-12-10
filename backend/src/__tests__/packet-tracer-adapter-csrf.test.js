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

import {
  MAX_ARTIFACT_BASE64_CHARS,
  REPORT_JSON_LIMIT_BYTES,
} from '../modules/packet-tracer/domain/artifact-limits.js';

/**
 * The CSRF exemption for the two adapter POSTs, exercised against the **real**
 * application.
 *
 * ## Why this suite imports `src/index.js`
 *
 * The defect it pins was not in the Packet Tracer module at all: the global CSRF
 * gate in `src/index.js` runs before every router, so it answered
 * `403 EBADCSRFTOKEN` to `POST /api/packet-tracer/runs/claim` and
 * `POST /api/packet-tracer/runs/:runId/report` before `authenticateAdapter` ever
 * saw them. A test that mounted the Packet Tracer router on its own would have
 * passed while the product was broken. So this suite builds the real chain —
 * `setAnonCookie` → `setCsrfCookie` → the gate → the real router →
 * `authenticateAdapter` — and changes nothing about it.
 *
 * `src/index.js` binds a port only when `NODE_ENV !== 'test'` (`index.js:274`),
 * which is the same guard the `integration`, `passkey-integration` and
 * `redis-recovery-app` suites already rely on.
 *
 * ## What is mocked, and what deliberately is not
 *
 * Mocked: Prisma, Redis, the queue connection, both workers, the rate limiters and
 * the logger. Nothing here may touch a database, a Redis key or a real queue.
 *
 * **Not** mocked: the CSRF middleware, the gate and its exemption, the
 * Packet Tracer router, `authenticateAdapter`, and the controller. Those are the
 * subject.
 *
 * ## The property under test
 *
 * Exactly two paths are exempt, and only for `POST`. Every near miss — a longer
 * path, a trailing slash, a different case, another method, any other
 * `/api/packet-tracer` path, and every teacher route — must still be refused by
 * CSRF. The credential check must remain mandatory on both exempt paths.
 *
 * No run is created and no row is written: `claimNextRun` reads through the
 * mocked Prisma and finds nothing, which is the honest empty-queue answer.
 */

// Set before `src/index.js` is imported so the config module's `dotenv.config()`
// cannot replace it with the operator's real secret (dotenv never overwrites an
// existing key). Tests below swap this value to exercise each auth outcome; the
// real token is never read, asserted on, or printed.
const TEST_ADAPTER_TOKEN = 'integration-test-adapter-token';
const ORIGINAL_ADAPTER_TOKEN = process.env.PACKET_TRACER_ADAPTER_TOKEN;
process.env.PACKET_TRACER_ADAPTER_TOKEN = TEST_ADAPTER_TOKEN;

const RUN_ID = '8f14e45f-ceea-467a-9e2b-4f6a1c2d3e40';

const { prismaMock } = vi.hoisted(() => {
  /**
   * A Prisma stand-in that answers every model call with the empty result its own
   * shape implies, so a route that reads finds nothing rather than crashing.
   */
  const emptyResultFor = (method) => {
    if (method === 'findMany' || method === 'groupBy') return [];
    if (method === 'count') return 0;
    if (
      method === 'updateMany' ||
      method === 'deleteMany' ||
      method === 'createMany'
    )
      return { count: 0 };
    if (method === 'aggregate') return {};
    return null;
  };

  const delegates = new Map();
  const delegate = () =>
    new Proxy(
      {},
      {
        get: (_target, method) =>
          typeof method === 'string'
            ? vi.fn().mockResolvedValue(emptyResultFor(method))
            : undefined,
      },
    );

  const prisma = new Proxy(
    {},
    {
      get: (_target, prop) => {
        if (typeof prop !== 'string') return undefined;
        if (prop === '$transaction') {
          return vi.fn((arg) =>
            typeof arg === 'function' ? arg(prisma) : Promise.all(arg ?? []),
          );
        }
        if (prop.startsWith('$')) return vi.fn().mockResolvedValue(null);
        if (!delegates.has(prop)) delegates.set(prop, delegate());
        return delegates.get(prop);
      },
    },
  );

  return { prismaMock: prisma };
});

vi.mock('../core/config/prisma.js', () => ({ default: prismaMock }));

// The application's Redis mode is forced off, so the suite touches no Redis and
// depends on no `.env` value. That matters beyond speed: `MfaChallengeStore.create`
// runs in a static initializer inside `auth.service.js` and throws a 503 when
// `config.redis.enabled` is true and no client exists — so a client-less mock of
// the redis module cannot get past the import. With Redis disabled the store
// builds its in-memory variant, which is a real deployment mode rather than a test
// fiction. Every rate limiter takes its memory store for the same reason.
// Everything else in `config` stays real.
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

// Redis is mocked as unavailable rather than merely absent, so the rate limiters
// in the real app fall back to their in-memory store instead of opening a socket.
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

// The rate limiters are deliberately left **real**. They fall back to their
// in-memory store because `core/config/redis.js` is mocked as unavailable above,
// and the suite relies on their `RateLimit-Limit` header as direct evidence of
// which bucket a request was charged to (I-6). Mocking `globalApiLimiter` away
// would delete that evidence for every non-adapter route.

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

beforeEach(() => {
  vi.clearAllMocks();
  process.env.PACKET_TRACER_ADAPTER_TOKEN = TEST_ADAPTER_TOKEN;
});

afterAll(() => {
  if (ORIGINAL_ADAPTER_TOKEN === undefined) {
    delete process.env.PACKET_TRACER_ADAPTER_TOKEN;
  } else {
    process.env.PACKET_TRACER_ADAPTER_TOKEN = ORIGINAL_ADAPTER_TOKEN;
  }
});

/**
 * Runs `body` with the server-side adapter token replaced, then restores it, so
 * the two "no credential configured" cases cannot leak into another test.
 */
async function withServerToken(value, body) {
  const previous = process.env.PACKET_TRACER_ADAPTER_TOKEN;
  if (value === undefined) delete process.env.PACKET_TRACER_ADAPTER_TOKEN;
  else process.env.PACKET_TRACER_ADAPTER_TOKEN = value;
  try {
    return await body();
  } finally {
    process.env.PACKET_TRACER_ADAPTER_TOKEN = previous;
  }
}

/** A body the report route's Zod schema accepts. Carries no artifact. */
const validReportBody = { report: {}, generatorVersion: 'topos-pt-test/1.0.0' };

const CLAIM = '/api/packet-tracer/runs/claim';
const reportPath = (runId) => `/api/packet-tracer/runs/${runId}/report`;

describe('the two exempt paths reach the handler without a CSRF token', () => {
  it('POST /runs/claim with a valid adapter token answers 204, not 403', async () => {
    const response = await request(app)
      .post(CLAIM)
      .set('Authorization', `Bearer ${TEST_ADAPTER_TOKEN}`);

    // 204 is `claimRun`'s designed "nothing queued" answer. Reaching the
    // controller at all is the proof that the gate let it through.
    expect(response.status).toBe(204);
    expect(response.body.code).not.toBe('EBADCSRFTOKEN');
  });

  it('POST /runs/:runId/report with a valid adapter token answers 404, not 403', async () => {
    const response = await request(app)
      .post(reportPath(RUN_ID))
      .set('Authorization', `Bearer ${TEST_ADAPTER_TOKEN}`)
      .send(validReportBody);

    // 404 is the service's "no such run" for a mocked Prisma. It proves three
    // things at once: the gate passed, the credential passed, and the schema
    // passed — none of which is reachable when CSRF answers first.
    expect(response.status).toBe(404);
    expect(response.body.code).not.toBe('EBADCSRFTOKEN');
  });
});

describe('the credential check stays mandatory on both exempt paths', () => {
  it('rejects /runs/claim with no Authorization header as 401', async () => {
    const response = await request(app).post(CLAIM);

    expect(response.status).toBe(401);
    expect(response.body.code).toBe('ADAPTER_AUTH_MISSING');
  });

  it('rejects /runs/:runId/report with no Authorization header as 401', async () => {
    const response = await request(app)
      .post(reportPath(RUN_ID))
      .send(validReportBody);

    expect(response.status).toBe(401);
    expect(response.body.code).toBe('ADAPTER_AUTH_MISSING');
  });

  it('rejects a wrong token on /runs/claim as 401 and never reaches the controller', async () => {
    const response = await request(app)
      .post(CLAIM)
      .set('Authorization', 'Bearer not-the-right-token');

    expect(response.status).toBe(401);
    expect(response.body.code).toBe('ADAPTER_AUTH_INVALID');
  });

  it('rejects a wrong token on /runs/:runId/report as 401', async () => {
    const response = await request(app)
      .post(reportPath(RUN_ID))
      .set('Authorization', 'Bearer not-the-right-token')
      .send(validReportBody);

    expect(response.status).toBe(401);
    expect(response.body.code).toBe('ADAPTER_AUTH_INVALID');
  });

  it('fails closed with 503 when the server has no token, rather than opening the route', async () => {
    await withServerToken(undefined, async () => {
      const response = await request(app)
        .post(CLAIM)
        .set('Authorization', 'Bearer anything');

      // The exemption must not become a bypass: with no configured secret the
      // route still refuses, and it refuses with its own code rather than a CSRF
      // one.
      expect(response.status).toBe(503);
      expect(response.body.code).not.toBe('EBADCSRFTOKEN');
    });
  });

  it('rejects an empty bearer value as 401', async () => {
    const response = await request(app)
      .post(CLAIM)
      .set('Authorization', 'Bearer ');

    expect(response.status).toBe(401);
    expect(response.body.code).toBe('ADAPTER_AUTH_MISSING');
  });
});

describe('every near miss is still refused by CSRF', () => {
  const refused = async (method, path) => {
    const agent = request(app)[method](path);
    const response = await agent.set(
      'Authorization',
      `Bearer ${TEST_ADAPTER_TOKEN}`,
    );
    expect(response.status).toBe(403);
    expect(response.body.code).toBe('EBADCSRFTOKEN');
    return response;
  };

  it('does not exempt a longer path under /runs/claim', async () => {
    await refused('post', `${CLAIM}/extra`);
  });

  it('does not exempt a deeper run path, because [^/]+ is one segment', async () => {
    await refused('post', '/api/packet-tracer/runs/a/b/report');
  });

  it('does not exempt a trailing-slash variant, because the pattern is anchored', async () => {
    await refused('post', `${CLAIM}/`);
  });

  it('does not exempt an upper-case variant, so the boundary fails closed', async () => {
    await refused('post', '/api/packet-tracer/RUNS/CLAIM');
  });

  it('does not exempt another method on the same path', async () => {
    // The exemption is POST-only; PATCH has no route, but CSRF must still answer
    // before routing does.
    await refused('patch', CLAIM);
  });

  it('does not exempt the rest of the /api/packet-tracer prefix', async () => {
    await refused('post', '/api/packet-tracer/anything-else');
  });

  it('does not exempt the teacher catalogue route', async () => {
    await refused('post', '/api/packet-tracer/templates');
  });

  it('still protects an ordinary teacher POST', async () => {
    await refused('post', '/api/assessments');
  });
});

describe('reads are unaffected', () => {
  it('leaves the adapter payload GET behind its own credential check', async () => {
    const response = await request(app).get(
      `/api/packet-tracer/runs/${RUN_ID}/payload`,
    );

    // GET is not a mutation, so CSRF never applied here; the adapter chain must
    // still refuse it without a bearer token.
    expect(response.status).toBe(401);
    expect(response.body.code).toBe('ADAPTER_AUTH_MISSING');
  });

  it('leaves the teacher catalogue GET behind the session chain', async () => {
    const response = await request(app).get('/api/packet-tracer/templates');

    expect(response.status).toBe(401);
    expect(response.body.code).toBe('AUTH_MISSING');
  });
});

/**
 * H-1 — the report body must be able to carry a real artifact.
 *
 * The defect this pins was found by arithmetic, not by a test: the adapter sends
 * the whole `.pka` Base64-encoded, the registered template is 803,328 bytes, and
 * the global parser accepted 1 MB. 1,071,104 bytes of Base64 therefore came back
 * `413` before the route ran, and no verdict could ever be recorded. These tests
 * assert the three limits now agree — and, just as importantly, that widening the
 * report limit did **not** widen anything else or make a large body reachable
 * without a credential.
 */
describe('H-1 — report body size', () => {
  const REGISTERED_TEMPLATE_BYTES = 803328;
  const REGISTERED_BASE64_CHARS = 4 * Math.ceil(REGISTERED_TEMPLATE_BYTES / 3);

  /** A body whose Base64 payload is `chars` long, wrapped as the adapter sends it. */
  const reportBodyWith = (chars) => ({
    report: {},
    generatorVersion: 'topos-pt-test/1.0.0',
    artifactBase64: 'A'.repeat(chars),
  });

  it('accepts a report the size of the registered template (the old 413)', async () => {
    expect(REGISTERED_BASE64_CHARS).toBe(1071104);
    // The premise: this body is larger than the global 1 MB limit, which is what
    // made the request fail before the parser was split.
    expect(REGISTERED_BASE64_CHARS).toBeGreaterThan(1024 * 1024);

    const response = await request(app)
      .post(reportPath(RUN_ID))
      .set('Authorization', `Bearer ${TEST_ADAPTER_TOKEN}`)
      .send(reportBodyWith(REGISTERED_BASE64_CHARS));

    // 404 is the mocked-Prisma "no such run": the body was parsed, authenticated
    // and schema-validated, which is exactly what 413 prevented.
    expect(response.status).toBe(404);
    expect(response.body.code).not.toBe('EBADCSRFTOKEN');
  });

  it('refuses an artifact one byte above the documented ceiling, as a controlled 400', async () => {
    const response = await request(app)
      .post(reportPath(RUN_ID))
      .set('Authorization', `Bearer ${TEST_ADAPTER_TOKEN}`)
      .send(reportBodyWith(MAX_ARTIFACT_BASE64_CHARS + 1));

    // The schema cap, not the parser: the transport is sized with 1 MiB of
    // headroom above the ceiling, so an over-ceiling artifact is a validation
    // failure rather than an opaque transport error.
    expect(response.status).toBe(400);
  });

  it('refuses a body above the report parser limit as a controlled 413', async () => {
    const response = await request(app)
      .post(reportPath(RUN_ID))
      .set('Authorization', `Bearer ${TEST_ADAPTER_TOKEN}`)
      .send({
        report: {},
        generatorVersion: 'x',
        artifactBase64: 'A'.repeat(REPORT_JSON_LIMIT_BYTES),
      });

    expect(response.status).toBe(413);
  });

  it('refuses an anonymous large body without buffering it, and never as a 413', async () => {
    // The whole reason the parser sits on the route rather than at the app level.
    //
    // The observable is a connection reset rather than a tidy 401: the server
    // answers before reading the body and Node discards the unread upload. That
    // *is* the property under test — nothing buffered it — so the assertion accepts
    // either outcome and excludes the one that would mean the parser ran first.
    const outcome = await request(app)
      .post(reportPath(RUN_ID))
      .send(reportBodyWith(REGISTERED_BASE64_CHARS))
      .then((response) => response.status)
      .catch((error) => error.code ?? 'reset');

    expect(outcome).not.toBe(413);
    expect([401, 'ECONNRESET']).toContain(outcome);
  });

  it('gives the contrast that proves the ordering: the same oversized body IS a 413 elsewhere', async () => {
    // Identical shape, different route: the global parser runs before routing, so
    // it refuses. On the report route the credential check answers first. The pair
    // is the evidence that the two paths really are parsed at different points.
    const oversized = { pad: 'y'.repeat(REPORT_JSON_LIMIT_BYTES) };

    const generic = await request(app).post('/api/assessments').send(oversized);
    expect(generic.status).toBe(413);

    await request(app)
      .post(reportPath(RUN_ID))
      .send(oversized)
      .then((response) => expect(response.status).toBe(401))
      .catch((error) => expect(error.code).toBe('ECONNRESET'));
  });

  it('keeps every unrelated POST on the global 1 MB limit', async () => {
    const response = await request(app)
      .post('/api/assessments')
      .send({ pad: 'y'.repeat(1_100_000) });

    // 413 from the global parser, before CSRF and before routing — unchanged.
    expect(response.status).toBe(413);
  });

  it('answers malformed JSON on the report route with a controlled 400', async () => {
    const response = await request(app)
      .post(reportPath(RUN_ID))
      .set('Authorization', `Bearer ${TEST_ADAPTER_TOKEN}`)
      .set('Content-Type', 'application/json')
      .send('{"report":');

    expect(response.status).toBe(400);
    expect(response.body.status).toBe('error');
  });
});

/**
 * I-3 — malformed Authorization headers are refused consistently.
 *
 * Every variant collapses to the same client-facing failure, so the response
 * never distinguishes "you sent the wrong scheme" from "your token is wrong" —
 * which would be a free oracle for an attacker probing the adapter surface.
 */
describe('I-3 — malformed Authorization headers', () => {
  const variants = [
    ['no Bearer prefix at all', 'not-a-bearer-value'],
    ['wrong scheme', 'Basic YWJjOjEyMw=='],
    ['lowercase scheme', `bearer ${TEST_ADAPTER_TOKEN}`],
    ['scheme with no space', 'Bearer'],
    ['empty value after the scheme', 'Bearer '],
    ['empty header', ''],
  ];

  it.each(
    variants,
  )('refuses %s on /runs/claim as 401', async (_label, value) => {
    const response = await request(app).post(CLAIM).set('Authorization', value);

    expect(response.status).toBe(401);
    expect(response.body.code).toBe('ADAPTER_AUTH_MISSING');
  });

  it.each(
    variants,
  )('refuses %s on the report route as 401', async (_label, value) => {
    const response = await request(app)
      .post(reportPath(RUN_ID))
      .set('Authorization', value)
      .send(validReportBody);

    expect(response.status).toBe(401);
    expect(response.body.code).toBe('ADAPTER_AUTH_MISSING');
  });

  it('accepts a leading space, because HTTP strips it before the server sees it', async () => {
    // Not an exception to the rule above: RFC 9110 lets a recipient trim optional
    // whitespace around a field value, and Node does. So `" Bearer <token>"` is the
    // *same credential* by the time it arrives. Asserted rather than assumed,
    // because a test claiming this is refused would be documenting a falsehood.
    const response = await request(app)
      .post(CLAIM)
      .set('Authorization', ` Bearer ${TEST_ADAPTER_TOKEN}`);

    expect(response.status).toBe(204);
  });

  it('never echoes the supplied credential back in the error body', async () => {
    const secret = 'a-credential-that-must-not-be-echoed';
    const response = await request(app)
      .post(CLAIM)
      .set('Authorization', `Bearer ${secret}`);

    expect(JSON.stringify(response.body)).not.toContain(secret);
  });
});

/**
 * I-4 — student mutations stay CSRF-protected.
 *
 * The academic route suites mount their routers directly, so they never exercise
 * the global gate. This is the only place the real chain is present for these
 * paths, and a valid student session must still need the CSRF token.
 */
describe('I-4 — student mutations remain CSRF-protected', () => {
  const ATTEMPT_ID = '11111111-1111-4111-8111-111111111111';

  it.each([
    ['answers autosave', `/api/attempts/${ATTEMPT_ID}/answers`],
    ['submit', `/api/attempts/${ATTEMPT_ID}/submit`],
    ['attempt start', '/api/attempts'],
  ])('refuses %s without a CSRF token as 403', async (_label, path) => {
    const response = await request(app).post(path).send({});

    expect(response.status).toBe(403);
    expect(response.body.code).toBe('EBADCSRFTOKEN');
  });
});

/**
 * I-6 — the adapter's rate-limit bucket is isolated from the general one.
 *
 * `express-rate-limit` reports the bucket's ceiling in `RateLimit-Limit`, and the
 * two limiters are configured with different maxima — so the header is direct
 * evidence of which counter a request was charged to. This is what proves the
 * teacher catalogue and its student traffic cannot consume the adapter's
 * allowance, and it is also the regression test for a predicate written against
 * the wrong path base (Express strips a mount prefix, so `req.path` inside
 * `app.use('/api', …)` is *not* the full path).
 */
describe('I-6 — adapter rate-limit isolation', () => {
  const limitFor = async (path) => {
    const response = await request(app).get(path);
    return response.headers['ratelimit-limit'];
  };

  it('charges the adapter run surface to its own larger bucket', async () => {
    expect(await limitFor(`/api/packet-tracer/runs/${RUN_ID}/payload`)).toBe(
      '3000',
    );
  });

  it('charges the adapter template download to the same adapter bucket', async () => {
    expect(await limitFor(`/api/packet-tracer/templates/${RUN_ID}/file`)).toBe(
      '3000',
    );
  });

  it('leaves the teacher catalogue in the general bucket', async () => {
    // `/templates` without a trailing segment is a teacher route; only
    // `/templates/<id>/…` belongs to the adapter.
    expect(await limitFor('/api/packet-tracer/templates')).toBe('2000');
  });

  it('leaves ordinary API traffic in the general bucket', async () => {
    expect(await limitFor('/api/assessments')).toBe('2000');
  });
});
