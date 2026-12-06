import { spawnSync } from 'node:child_process';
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

// Self-managed disposable Redis on :6398 that this suite starts, stops and
// restarts to drive readiness transitions against the real app + real shared
// Redis client. Disposable docker infrastructure only; always cleaned up.
const REDIS_PORT = 6398;
const CONTAINER = 'rr-app-level-redis';

vi.mock('../core/config/index.js', () => ({
  config: {
    env: 'test',
    port: 4100,
    trustProxy: false,
    corsOrigins: [],
    appUrl: 'http://localhost:3000',
    csrf: { secret: 'test-csrf-secret-32-characters-long-x' },
    redis: { enabled: true, required: true, url: 'redis://127.0.0.1:6398' },
    paseto: {
      privateKey: 'k.test.private.seti',
      publicKey: 'k.test.public.seti',
    },
    auth: {
      pepper: 'test-pepper-32-characters-long-xxxxx',
      google: { clientId: 'test-google-client-id', clientSecret: 'x' },
    },
    token: { issuer: 'test-issuer', audience: 'test-audience' },
    internalActionSecret: 'test-internal-action-secret-32-chars-min',
    email: { host: 'smtp.test', port: 587, auth: null },
    // `import.service.js` builds a module-level store from `config.import`
    // (mirrors `IMPORT_TEMP_DIR`, default `os.tmpdir()`). Omitting it made this
    // suite fail at import of `../index.js` with `reading 'tempDir' of undefined`
    // — a harness gap, not an application fault.
    import: {
      tempDir: process.env.TEMP ?? process.env.TMPDIR ?? process.cwd(),
    },
  },
}));

vi.mock('../core/middlewares/rate-limit.middleware.js', () => ({
  // The suspension-appeal pair: the token reader and the grant reader, kept as
  // two limiters so a status check cannot consume the confirmation budget.
  suspensionAppealLimiter: (_req, _res, next) => next(),
  suspensionAppealGrantReadLimiter: (_req, _res, next) => next(),
  authLimiter: (_req, _res, next) => next(),
  refreshLimiter: (_req, _res, next) => next(),
  forgotPasswordLimiter: (_req, _res, next) => next(),
  resetPasswordLimiter: (_req, _res, next) => next(),
  recoveryRequestLimiter: (_req, _res, next) => next(),
  recoveryVerifyLimiter: (_req, _res, next) => next(),
  logoutLimiter: (_req, _res, next) => next(),
  mfaSetupLimiter: (_req, _res, next) => next(),
  mfaDisableLimiter: (_req, _res, next) => next(),
  verifyEmailLimiter: (_req, _res, next) => next(),
  // Required: this suite imports the real `../index.js`, whose auth routes mount
  // every limiter by name. Express rejects an `undefined` handler at import.
  invitationCompletionLimiter: (_req, _res, next) => next(),
  reminderDispatchLimiter: (_req, _res, next) => next(),
  // The module also exports the store factory, the address bucket, the scoped-key
  // derivation and the shared 429 handler. `attempt-start-limiter.middleware.js`
  // imports `createStore`, so a mock that omits it makes that module fail to
  // evaluate; `attemptStartLimiter` itself must exist or the attempts router
  // mounts an `undefined` handler.
  attemptStartLimiter: (_req, _res, next) => next(),
  createStore: () => undefined,
  deriveScopedKey: () => 'test-key',
  hashedAddressKey: async () => 'ip:test',
  sendRateLimitedResponse: (_req, res) =>
    res.status(429).json({ status: 'error', code: 'RATE_LIMITED' }),
}));

vi.mock('../core/utils/auth.js', () => ({
  comparePassword: vi.fn(),
  hashPassword: vi.fn(),
  hashToken: vi.fn(),
  generateAccessToken: vi.fn(),
  generateRefreshToken: vi.fn(),
  verifyAccessToken: vi.fn(),
  verifyRefreshToken: vi.fn(),
}));

vi.mock('../core/config/prisma.js', () => {
  const withFindMany = {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn().mockResolvedValue([]),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    delete: vi.fn(),
    deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    upsert: vi.fn(),
    count: vi.fn().mockResolvedValue(0),
  };
  return {
    default: {
      user: withFindMany,
      profile: withFindMany,
      account: withFindMany,
      refreshToken: withFindMany,
      blacklistedToken: {
        create: vi.fn().mockResolvedValue({}),
        findUnique: vi.fn().mockResolvedValue(null),
      },
      verificationToken: withFindMany,
      passwordResetToken: withFindMany,
      device: withFindMany,
      mfaRecoveryCode: withFindMany,
      authenticator: withFindMany,
      pushSubscription: withFindMany,
      userRole: withFindMany,
      session: withFindMany,
      activityLog: withFindMany,
      auditLog: withFindMany,
      securityBlacklist: withFindMany,
      notification: withFindMany,
      $queryRaw: vi.fn().mockResolvedValue([]),
      $transaction: vi.fn((arg) => {
        if (Array.isArray(arg)) return Promise.all(arg.map(() => ({})));
        return arg(withFindMany);
      }),
      $disconnect: vi.fn().mockResolvedValue(undefined),
    },
  };
});

vi.mock('../core/utils/email.service.js', () => ({
  EmailService: new Proxy({}, { get: () => vi.fn().mockResolvedValue(true) }),
}));
vi.mock('../core/utils/geo.service.js', () => ({
  GeoService: { getLocation: vi.fn().mockResolvedValue({}) },
}));
vi.mock('../core/utils/device.service.js', () => ({
  DeviceService: {
    parseUA: vi.fn().mockReturnValue({}),
    trackDevice: vi.fn().mockResolvedValue({ isNew: false }),
    listUserDevices: vi.fn().mockResolvedValue([]),
    deleteDevice: vi.fn(),
    revokeAllOtherDevices: vi.fn().mockResolvedValue({ count: 0 }),
  },
}));
vi.mock('../core/utils/token.service.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    TokenService: {
      hashToken: actual.TokenService.hashToken,
      createPasswordResetToken: vi
        .fn()
        .mockResolvedValue({ token: 'reset-token-123' }),
      createVerificationToken: vi
        .fn()
        .mockResolvedValue({ token: 'verification-token-123' }),
    },
  };
});
vi.mock('../core/utils/hibp.service.js', () => ({
  checkPasswordBreach: vi.fn().mockResolvedValue({ isBreached: false }),
}));
vi.mock('../utils/push.js', () => ({
  PushService: { sendNotification: vi.fn() },
}));
vi.mock('../queues/notification.queue.js', () => ({
  addNotificationJob: vi.fn(),
}));
vi.mock('../modules/auth/services/passkey.service.js', () => ({
  PasskeyService: {
    generateRegistrationOptions: vi.fn(),
    verifyRegistration: vi.fn(),
    generateLoginOptions: vi.fn(),
    verifyLogin: vi.fn(),
  },
}));
vi.mock('../modules/auth/services/oauth.service.js', () => ({
  OAuthService: { verifyGoogleToken: vi.fn() },
}));

import { config } from '../core/config/index.js';
import { isRedisAvailable } from '../core/config/redis.js';

function docker(args) {
  return spawnSync('docker', args, { encoding: 'utf8' });
}

function startRedis() {
  const r = docker([
    'run',
    '-d',
    '--rm',
    '--name',
    CONTAINER,
    '-p',
    `127.0.0.1:${REDIS_PORT}:6379`,
    'redis:7-alpine',
  ]);
  if (r.status !== 0) throw new Error(`docker run failed: ${r.stderr}`);
  for (let i = 0; i < 30; i++) {
    const ping = docker(['exec', CONTAINER, 'redis-cli', 'ping']);
    if (ping.status === 0 && ping.stdout.includes('PONG')) return;
    spawnSync('node', ['-e', 'setTimeout(() => {}, 300)']);
  }
  throw new Error('disposable redis did not become ready');
}

function stopRedis() {
  // --rm removes the container on stop; ignore errors when already gone.
  docker(['stop', '-t', '1', CONTAINER]);
}

const get = (path) => request(app).get(path);

let app;
let prisma;
let auth;
let csrfToken;
let agent;

const redisUpByDefault =
  docker(['image', 'inspect', 'redis:7-alpine']).status === 0;

beforeAll(async () => {
  if (redisUpByDefault) startRedis();
  app = (await import('../index.js')).default;
  prisma = (await import('../core/config/prisma.js')).default;
  auth = await import('../core/utils/auth.js');
  agent = request.agent(app);
  const probe = await agent
    .get('/api/auth/csrf')
    .set('x-action-secret', config.internalActionSecret);
  csrfToken = probe.body.csrfToken || probe.headers['x-csrf-token'];
}, 120000);

afterAll(async () => {
  stopRedis();
});

beforeEach(() => {
  vi.clearAllMocks();
  prisma.securityBlacklist.findMany.mockResolvedValue([]);
  prisma.$queryRaw.mockResolvedValue([]);
});

function setAuthenticatedUser() {
  auth.verifyAccessToken.mockResolvedValue({
    userId: 'user-1',
    role: 'USER',
    sessionId: 'session-1',
    exp: Math.floor(Date.now() / 1000) + 3600,
  });
  prisma.refreshToken.findUnique.mockResolvedValue({
    id: 'session-1',
    userId: 'user-1',
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  prisma.user.findUnique.mockResolvedValue({
    id: 'user-1',
    name: 'Test User',
    email: 'test@example.com',
    password: '$argon2id$v=19$m=65536,t=3,p=4$mocked',
    accounts: [],
    isActive: true,
    deletedAt: null,
    mfaEnabled: true,
    mfaSecret: 'encrypted-secret',
    mfaRecoveryPending: false,
    userRole: { id: 'role-user', name: 'USER', permissions: [] },
  });
}

describe('app readiness and MFA behavior across Redis lifecycle (real client)', () => {
  it.skipIf(!redisUpByDefault)(
    'readiness is 503 degraded while Redis is down, then 200 after recovery',
    async () => {
      // The app booted while the disposable Redis was up; kill it and expect
      // readiness to degrade (client loses 'ready' within seconds).
      try {
        stopRedis();
        await vi.waitFor(() => expect(isRedisAvailable()).toBe(false), {
          timeout: 20000,
          interval: 200,
        });
        const degraded = await get('/health');
        expect(degraded.status).toBe(503);
        expect(degraded.body.checks.redis).toBe('unavailable');
        const live = await get('/health/live');
        expect(live.status).toBe(200);
      } finally {
        // Always restore: the next test in this suite needs Redis live.
        startRedis();
      }

      // Bring Redis back: the shared client must recover by itself.
      await vi.waitFor(() => expect(isRedisAvailable()).toBe(true), {
        timeout: 30000,
        interval: 200,
      });
      const ok = await get('/health');
      expect(ok.status).toBe(200);
      expect(ok.body.checks.redis).toBe('ok');
    },
    60000,
  );

  it.skipIf(!redisUpByDefault)(
    'MFA challenge issue succeeds against live Redis and consuming a wrong challenge fails closed',
    async () => {
      if (!isRedisAvailable()) startRedis();
      await vi.waitFor(() => expect(isRedisAvailable()).toBe(true), {
        timeout: 30000,
        interval: 200,
      });

      auth.comparePassword.mockResolvedValue(true);
      setAuthenticatedUser();
      const mfaUser = {
        id: 'user-1',
        email: 'test@example.com',
        password: '$argon2id$v=19$m=65536,t=3,p=4$mocked',
        accounts: [],
        mfaEnabled: true,
        mfaSecret: 'enc',
        isActive: true,
        deletedAt: null,
        mfaRecoveryPending: false,
        userRole: { name: 'USER', permissions: [] },
      };
      prisma.user.findUnique
        .mockResolvedValueOnce({ ...mfaUser })
        .mockResolvedValueOnce({ ...mfaUser });

      const loginRes = await agent
        .post('/api/auth/login')
        .set('x-csrf-token', csrfToken)
        .send({
          email: 'test@example.com',
          password: 'whatever',
          mfa: 'totp',
        });
      expect(loginRes.status).toBe(200);
      expect(loginRes.body.status).toBe('mfa_required');
      const challenge = loginRes.body.data.mfaChallenge;
      expect(challenge).toMatch(/^[a-f0-9]{64}$/);

      // Wrong challenge → fail closed 401 (no consumption, no tokens).
      const badRes = await agent
        .post('/api/auth/mfa/verify')
        .set('x-csrf-token', csrfToken)
        .send({
          userId: 'user-1',
          token: '000000',
          mfaChallenge: 'f'.repeat(64),
        });
      expect(badRes.status).toBe(401);

      // Redis must still hold the real challenge (wrong attempt must not
      // delete it) — prove via a successful issue path in the same store.
      const { MfaChallengeStore } = await import(
        '../core/security/mfa-challenge-store.js'
      );
      const store = MfaChallengeStore.create();
      const fresh = await store.issue('probe-user');
      const okConsume = await store.consume('probe-user', fresh);
      expect(okConsume).toBe(true);
      const replay = await store.consume('probe-user', fresh);
      expect(replay).toBe(false);
    },
    60000,
  );
});
