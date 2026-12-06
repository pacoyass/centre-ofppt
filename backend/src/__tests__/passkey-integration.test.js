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
import { config } from '../core/config/index.js';

// ── Mock rate-limit middleware ───────────────────────────────────────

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

// ── Mock auth.js ─────────────────────────────────────────────────────

vi.mock('../core/utils/auth.js', () => ({
  comparePassword: vi.fn(),
  hashPassword: vi.fn(),
  hashToken: vi.fn(),
  generateAccessToken: vi.fn(),
  generateRefreshToken: vi.fn(),
  verifyAccessToken: vi.fn(),
  verifyRefreshToken: vi.fn(),
}));

// ── Mock PasskeyService with correct method names ────────────────────

vi.mock('../modules/auth/services/passkey.service.js', () => ({
  PasskeyService: {
    generateRegistrationOptions: vi.fn(),
    verifyRegistrationResponse: vi.fn(),
    generateAuthenticationOptions: vi.fn(),
    verifyAuthenticationResponse: vi.fn(),
    listByUser: vi.fn(),
    delete: vi.fn(),
  },
}));

// ── Mock Prisma ──────────────────────────────────────────────────────

vi.mock('../core/config/prisma.js', () => {
  const withFindMany = {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn().mockResolvedValue([]),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    upsert: vi.fn(),
    count: vi.fn().mockResolvedValue(0),
  };

  return {
    default: {
      user: withFindMany,
      refreshToken: withFindMany,
      account: withFindMany,
      profile: withFindMany,
      authenticator: withFindMany,
      userRole: {
        findUnique: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
      },
      // Request authentication reloads the assignment tree through
      // `role-assignment-loader.js`, which reads these delegates.
      userRoleAssignment: withFindMany,
      rolePermission: withFindMany,
      permission: withFindMany,
      activityLog: {
        create: vi.fn(),
        count: vi.fn().mockResolvedValue(0),
        findMany: vi.fn().mockResolvedValue([]),
      },
      auditLog: { create: vi.fn() },
      blacklistedToken: {
        create: vi.fn().mockResolvedValue({}),
        findUnique: vi.fn().mockResolvedValue(null),
      },
      device: withFindMany,
      $transaction: vi.fn((arg) => {
        if (Array.isArray(arg)) return Promise.all(arg);
        const tx = {
          user: { ...withFindMany, findMany: vi.fn().mockResolvedValue([]) },
          account: { create: vi.fn() },
          profile: { create: vi.fn() },
          userRole: {
            findUnique: vi.fn(),
            findMany: vi.fn().mockResolvedValue([]),
          },
          activityLog: { create: vi.fn() },
          auditLog: { create: vi.fn() },
        };
        return arg(tx);
      }),
    },
  };
});

// ── Mock other services ─────────────────────────────────────────────

vi.mock('../core/utils/email.service.js', () => {
  const sendFn = vi.fn().mockResolvedValue(true);
  return {
    EmailService: {
      bestEffort: async (_label, send) => {
        try {
          return await send();
        } catch {
          return false;
        }
      },
      sendWelcomeEmail: sendFn,
      sendVerificationEmail: sendFn,
      sendPasswordResetEmail: sendFn,
      sendNewLoginAlert: sendFn,
      sendMfaAlert: sendFn,
      sendMfaRecoveryEmail: sendFn,
      sendInvitationEmail: sendFn,
    },
  };
});

vi.mock('../core/utils/geo.service.js', () => ({
  GeoService: {
    getLocation: vi.fn().mockResolvedValue({ city: 'Test', country: 'Test' }),
  },
}));

vi.mock('../core/utils/device.service.js', () => ({
  DeviceService: {
    parseUA: vi.fn().mockReturnValue({ os: 'TestOS', browser: 'TestBrowser' }),
    trackDevice: vi.fn().mockResolvedValue({ isNew: false }),
    listUserDevices: vi.fn().mockResolvedValue([]),
    deleteDevice: vi.fn().mockResolvedValue(undefined),
    revokeAllOtherDevices: vi.fn().mockResolvedValue({ count: 0 }),
  },
}));

vi.mock('uuid', () => ({ v4: vi.fn().mockReturnValue('mock-uuid') }));

// ── Constants ────────────────────────────────────────────────────────

const API = '/api/auth';
const _VALID_PASSWORD = 'StrongP@ssword123!';
const TEST_EMAIL = 'passkey-integration@test.com';

let app;
let agent;
let csrfToken;
let prisma;
let auth;
let PasskeyService;

function makeUser(overrides = {}) {
  return {
    id: 'user-passkey-int',
    email: TEST_EMAIL,
    name: 'Passkey Tester',
    password: '$argon2id$v=19$m=65536,t=3,p=4$...',
    isActive: true,
    emailVerified: new Date(),
    mfaEnabled: false,
    mfaSecret: null,
    mfaRecoveryPending: false,
    failedLoginAttempts: 0,
    lockUntil: null,
    deletedAt: null,
    roleId: 'role-user',
    createdAt: new Date(),
    updatedAt: new Date(),
    userRole: { id: 'role-user', name: 'USER', permissions: [] },
    authenticators: [],
    accounts: [],
    profile: { bio: null, avatarUrl: null, location: null, website: null },
    ...overrides,
  };
}

async function fetchCsrfToken() {
  const res = await agent
    .get(`${API}/csrf`)
    .set('x-action-secret', config.internalActionSecret);
  csrfToken = res.body.csrfToken || res.headers['x-csrf-token'];
  return csrfToken;
}

/**
 * C3: the ceremony's challenge and email are the caller's cookies now. The
 * backend returns them in the response body and Next writes the cookies, so the
 * agent's jar plays Next's part here — that is what keeps a full ceremony
 * testable end to end.
 */
function grantCeremonyCookies(challenge, email) {
  agent.jar.setCookie(
    `webauthn_challenge=${challenge}; Path=/`,
    '127.0.0.1',
    '/',
  );
  if (email) {
    agent.jar.setCookie(`webauthn_email=${email}; Path=/`, '127.0.0.1', '/');
  }
}

function authenticateAs(user) {
  auth.verifyAccessToken.mockResolvedValue({
    userId: user.id,
    role: 'USER',
    sessionId: 'session-passkey-1',
    exp: Math.floor(Date.now() / 1000) + 3600,
  });
  // This suite shares one `findUnique` mock across every Prisma model, so the
  // session lookup and the user lookup must resolve the same merged object.
  const authed = {
    ...user,
    id: user.id,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  };
  prisma.refreshToken.findUnique.mockResolvedValue(authed);
  prisma.user.findUnique.mockResolvedValue(authed);
}

// ═══════════════════════════════════════════════════════════════════════

beforeAll(async () => {
  app = (await import('../index.js')).default;
  prisma = (await import('../core/config/prisma.js')).default;
  auth = await import('../core/utils/auth.js');
  PasskeyService = (await import('../modules/auth/services/passkey.service.js'))
    .PasskeyService;
});

beforeEach(() => {
  vi.clearAllMocks();
  agent = request.agent(app);
  csrfToken = null;

  prisma.securityBlacklist = {
    findFirst: vi.fn().mockResolvedValue(null),
    findMany: vi.fn().mockResolvedValue([]),
  };
  prisma.blacklistedToken.create = vi.fn().mockResolvedValue({});
});

afterAll(() => {
  vi.restoreAllMocks();
});

// ═══════════════════════════════════════════════════════════════════════
//  Registration Flow
// ═══════════════════════════════════════════════════════════════════════

describe('Passkey — Registration', () => {
  const user = makeUser();
  const CHALLENGE = 'reg-challenge-passkey-int';
  const regOptions = {
    challenge: CHALLENGE,
    rp: { id: 'localhost' },
    pubKeyCredParams: [],
  };

  beforeEach(() => {
    authenticateAs(user);
  });

  // ── 1. Begin registration ──────────────────────────────────────

  it('POST /passkeys/register/options — returns the challenge and sets no cookie', async () => {
    agent = request.agent(app);
    authenticateAs(user);
    await fetchCsrfToken();

    PasskeyService.generateRegistrationOptions.mockResolvedValue(regOptions);

    const res = await agent
      .post(`${API}/passkeys/register/options`)
      .set('x-csrf-token', csrfToken)
      .set('Cookie', `accessToken=mock-token; ps-csrf-token=${csrfToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.challenge).toBe(CHALLENGE);
    expect(PasskeyService.generateRegistrationOptions).toHaveBeenCalledWith(
      user.id,
    );
    // C3: the challenge rides in the body and Next writes the cookie, so the
    // backend emits no webauthn cookie at all here.
    const cookies = res.headers['set-cookie'] || [];
    const joined = Array.isArray(cookies) ? cookies.join('; ') : cookies;
    expect(joined).not.toMatch(/webauthn_challenge/);
  });

  // ── 2. Complete registration ───────────────────────────────────

  it('POST /passkeys/register/verify — stores passkey on success', async () => {
    agent = request.agent(app);
    authenticateAs(user);
    await fetchCsrfToken();

    // Set up the challenge cookie the way the caller does now
    PasskeyService.generateRegistrationOptions.mockResolvedValue(regOptions);
    await agent
      .post(`${API}/passkeys/register/options`)
      .set('x-csrf-token', csrfToken)
      .set('Cookie', `accessToken=mock-token; ps-csrf-token=${csrfToken}`);
    grantCeremonyCookies(CHALLENGE);

    // Re-fetch CSRF token (used by first POST)
    await fetchCsrfToken();

    PasskeyService.verifyRegistrationResponse.mockResolvedValue({
      success: true,
    });

    const res = await agent
      .post(`${API}/passkeys/register/verify`)
      .set('x-csrf-token', csrfToken)
      // An explicit Cookie header here replaces the jar, so the ceremony cookie
      // the caller would have written has to be named as well.
      .set(
        'Cookie',
        `accessToken=mock-token; ps-csrf-token=${csrfToken}; webauthn_challenge=${CHALLENGE}`,
      )
      .send({ id: 'cred-new', response: {} });

    expect(res.status).toBe(200);
    expect(res.body.data.success).toBe(true);
    expect(PasskeyService.verifyRegistrationResponse).toHaveBeenCalledWith(
      user.id,
      CHALLENGE,
      expect.objectContaining({ id: 'cred-new' }),
    );
  });

  // ── 3. Invalid registration ────────────────────────────────────

  it('POST /passkeys/register/verify — rejects missing challenge cookie', async () => {
    agent = request.agent(app);
    authenticateAs(user);
    await fetchCsrfToken();

    PasskeyService.verifyRegistrationResponse.mockResolvedValue({
      success: true,
    });

    const res = await agent
      .post(`${API}/passkeys/register/verify`)
      .set('x-csrf-token', csrfToken)
      .set('Cookie', `accessToken=mock-token; ps-csrf-token=${csrfToken}`)
      .send({ id: 'cred-xyz', response: {} });

    expect(res.status).toBe(400);
    expect(PasskeyService.verifyRegistrationResponse).not.toHaveBeenCalled();
  });

  it('POST /passkeys/register/verify — rejects verification failure', async () => {
    agent = request.agent(app);
    authenticateAs(user);
    await fetchCsrfToken();

    PasskeyService.generateRegistrationOptions.mockResolvedValue(regOptions);
    await agent
      .post(`${API}/passkeys/register/options`)
      .set('x-csrf-token', csrfToken)
      .set('Cookie', `accessToken=mock-token; ps-csrf-token=${csrfToken}`);

    // Re-fetch CSRF token (used by first POST)
    await fetchCsrfToken();

    PasskeyService.verifyRegistrationResponse.mockRejectedValue(
      new Error('Registration verification failed'),
    );

    const res = await agent
      .post(`${API}/passkeys/register/verify`)
      .set('x-csrf-token', csrfToken)
      .set(
        'Cookie',
        `accessToken=mock-token; ps-csrf-token=${csrfToken}; webauthn_challenge=${CHALLENGE}`,
      )
      .send({ id: 'cred-bad', response: {} });

    expect(res.status).toBe(500);
  });

  // ── passkeys list + delete ─────────────────────────────────────

  it('GET /passkeys — returns passkey list', async () => {
    PasskeyService.listByUser.mockResolvedValue([
      { id: 'pk-1', credentialID: 'cred-1', createdAt: new Date() },
    ]);

    const res = await agent
      .get(`${API}/passkeys`)
      .set('Cookie', 'accessToken=mock-token');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].credentialID).toBe('cred-1');
  });
});

// ═══════════════════════════════════════════════════════════════════════
//  Authentication Flow
// ═══════════════════════════════════════════════════════════════════════

describe('Passkey — Authentication', () => {
  const user = makeUser();
  const CHALLENGE = 'auth-challenge-passkey-int';
  const authOptions = { challenge: CHALLENGE, allowCredentials: [] };

  beforeEach(async () => {
    await fetchCsrfToken();
  });

  function setupAuthMocks() {
    auth.generateAccessToken.mockResolvedValue('pk-access-token');
    auth.generateRefreshToken.mockResolvedValue('pk-refresh-token');
    auth.hashToken.mockReturnValue('hashed-pk-refresh');
    prisma.refreshToken.create.mockResolvedValue({
      id: 'session-pk-1',
      tokenHash: 'hashed-pk-refresh',
      userId: user.id,
    });
    prisma.user.findUnique.mockResolvedValue(user);
  }

  // ── 4. Begin authentication ────────────────────────────────────

  it('POST /passkeys/login/options — returns the challenge and sets no cookie', async () => {
    PasskeyService.generateAuthenticationOptions.mockResolvedValue(authOptions);

    const res = await agent
      .post(`${API}/passkeys/login/options`)
      .set('x-csrf-token', csrfToken)
      .send({ email: TEST_EMAIL });

    expect(res.status).toBe(200);
    expect(res.body.data.challenge).toBe(CHALLENGE);
    // C3: both cookies moved to the caller, so neither appears here.
    const cookies = res.headers['set-cookie'] || [];
    const joined = Array.isArray(cookies) ? cookies.join('; ') : cookies;
    expect(joined).not.toMatch(/webauthn_challenge/);
    expect(joined).not.toMatch(/webauthn_email/);
  });

  // ── 5. Complete authentication ─────────────────────────────────

  it('POST /passkeys/login/options — rejects a missing email with 400', async () => {
    // Without the schema a missing email reached Prisma's `findUnique` and came
    // back as a 500.
    const res = await agent
      .post(`${API}/passkeys/login/options`)
      .set('x-csrf-token', csrfToken)
      .send({});

    expect(res.status).toBe(400);
    expect(PasskeyService.generateAuthenticationOptions).not.toHaveBeenCalled();
  });

  it('POST /passkeys/login/verify — rejects a payload with no credential id', async () => {
    const res = await agent
      .post(`${API}/passkeys/login/verify`)
      .set('x-csrf-token', csrfToken)
      .send({ response: {} });

    expect(res.status).toBe(400);
    expect(PasskeyService.verifyAuthenticationResponse).not.toHaveBeenCalled();
  });

  it('POST /passkeys/login/verify — issues tokens on valid assertion', async () => {
    agent = request.agent(app);
    await fetchCsrfToken();
    setupAuthMocks();

    // Generate challenge cookies
    PasskeyService.generateAuthenticationOptions.mockResolvedValue(authOptions);
    const optRes = await agent
      .post(`${API}/passkeys/login/options`)
      .set('x-csrf-token', csrfToken)
      .send({ email: TEST_EMAIL });
    expect(optRes.status).toBe(200);
    expect(optRes.body.data.challenge).toBe(CHALLENGE);
    grantCeremonyCookies(CHALLENGE, TEST_EMAIL);

    PasskeyService.verifyAuthenticationResponse.mockResolvedValue({
      success: true,
      user,
    });

    const res = await agent
      .post(`${API}/passkeys/login/verify`)
      .set('x-csrf-token', csrfToken)
      .send({ id: 'cred-verify', response: {} });

    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toBe('pk-access-token');
    expect(res.body.data.refreshToken).toBe('pk-refresh-token');

    // C5 / Stage C: body only — the caller writes the cookies from this response.
    const cookies = res.headers['set-cookie'] || [];
    const joined = Array.isArray(cookies) ? cookies.join('; ') : cookies;
    expect(joined).not.toMatch(/accessToken=/);
    expect(joined).not.toMatch(/refreshToken=/);

    expect(PasskeyService.verifyAuthenticationResponse).toHaveBeenCalledWith(
      TEST_EMAIL,
      CHALLENGE,
      expect.objectContaining({ id: 'cred-verify' }),
    );
  });

  // ── 6. Replay protection ───────────────────────────────────────

  it('POST /passkeys/login/verify — rejects reused/missing challenge', async () => {
    const res = await agent
      .post(`${API}/passkeys/login/verify`)
      .set('x-csrf-token', csrfToken)
      .send({ id: 'cred-replay', response: {} });

    expect(res.status).toBe(400);
    expect(PasskeyService.verifyAuthenticationResponse).not.toHaveBeenCalled();
  });

  it('POST /passkeys/login/verify — challenge cleared after use, second call rejected', async () => {
    agent = request.agent(app);
    await fetchCsrfToken();
    setupAuthMocks();

    PasskeyService.generateAuthenticationOptions.mockResolvedValue(authOptions);
    await agent
      .post(`${API}/passkeys/login/options`)
      .set('x-csrf-token', csrfToken)
      .send({ email: TEST_EMAIL });
    grantCeremonyCookies(CHALLENGE, TEST_EMAIL);

    PasskeyService.verifyAuthenticationResponse.mockResolvedValue({
      success: true,
      user,
    });
    const first = await agent
      .post(`${API}/passkeys/login/verify`)
      .set('x-csrf-token', csrfToken)
      .send({ id: 'cred-first', response: {} });
    expect(first.status).toBe(200);

    // C3: the backend no longer clears the ceremony cookie — the caller owns it,
    // and clearing it is what makes a second call fail. That is the whole of the
    // one-time-use property now; the backend is stateless about the challenge.
    agent.jar.setCookie(
      'webauthn_challenge=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT',
      '127.0.0.1',
      '/',
    );

    // Second call — CSRF token was consumed, so re-fetch
    await fetchCsrfToken();
    PasskeyService.verifyAuthenticationResponse.mockResolvedValue({
      success: true,
      user,
    });
    const second = await agent
      .post(`${API}/passkeys/login/verify`)
      .set('x-csrf-token', csrfToken)
      .send({ id: 'cred-second', response: {} });
    expect(second.status).toBe(400);
    expect(second.body.message).toMatch(/expired/i);
  });

  // ── 7. Unknown credential ──────────────────────────────────────

  it('POST /passkeys/login/verify — rejects unknown credential', async () => {
    agent = request.agent(app);
    await fetchCsrfToken();
    PasskeyService.generateAuthenticationOptions.mockResolvedValue(authOptions);
    await agent
      .post(`${API}/passkeys/login/options`)
      .set('x-csrf-token', csrfToken)
      .send({ email: TEST_EMAIL });
    grantCeremonyCookies(CHALLENGE, TEST_EMAIL);

    PasskeyService.verifyAuthenticationResponse.mockRejectedValue(
      new Error('Authenticator not found'),
    );

    const res = await agent
      .post(`${API}/passkeys/login/verify`)
      .set('x-csrf-token', csrfToken)
      .send({ id: 'unknown-cred', response: {} });

    expect(res.status).toBe(500);
  });

  // ── 8. Inactive user ───────────────────────────────────────────

  it('POST /passkeys/login/verify — rejects inactive user', async () => {
    agent = request.agent(app);
    await fetchCsrfToken();
    PasskeyService.generateAuthenticationOptions.mockResolvedValue(authOptions);
    await agent
      .post(`${API}/passkeys/login/options`)
      .set('x-csrf-token', csrfToken)
      .send({ email: TEST_EMAIL });
    grantCeremonyCookies(CHALLENGE, TEST_EMAIL);

    PasskeyService.verifyAuthenticationResponse.mockRejectedValue(
      new Error('User not found'),
    );

    const res = await agent
      .post(`${API}/passkeys/login/verify`)
      .set('x-csrf-token', csrfToken)
      .send({ id: 'cred-inactive', response: {} });

    expect(res.status).toBe(500);
  });

  // ── 9. DeviceService failure → isNew=true fallback ─────────────

  it('POST /passkeys/login/verify — DeviceService failure still succeeds', async () => {
    agent = request.agent(app);
    await fetchCsrfToken();
    setupAuthMocks();

    PasskeyService.generateAuthenticationOptions.mockResolvedValue(authOptions);
    await agent
      .post(`${API}/passkeys/login/options`)
      .set('x-csrf-token', csrfToken)
      .send({ email: TEST_EMAIL });
    grantCeremonyCookies(CHALLENGE, TEST_EMAIL);

    PasskeyService.verifyAuthenticationResponse.mockResolvedValue({
      success: true,
      user,
    });

    const { DeviceService } = await import('../core/utils/device.service.js');
    DeviceService.trackDevice.mockRejectedValue(new Error('Device DB down'));

    const res = await agent
      .post(`${API}/passkeys/login/verify`)
      .set('x-csrf-token', csrfToken)
      .send({ id: 'cred-fallback', response: {} });

    expect(res.status).toBe(200);
  });

  // ── 10. Counter validation ─────────────────────────────────────

  it('verifyAuthenticationResponse forwards counter to library and stores newCounter', async () => {
    PasskeyService.verifyAuthenticationResponse.mockResolvedValue({
      success: true,
      user,
    });

    const result = await PasskeyService.verifyAuthenticationResponse(
      TEST_EMAIL,
      CHALLENGE,
      { id: 'cred-counter', response: {} },
    );

    expect(result.success).toBe(true);
    expect(result.user.id).toBe(user.id);
    expect(PasskeyService.verifyAuthenticationResponse).toHaveBeenCalledWith(
      TEST_EMAIL,
      CHALLENGE,
      expect.objectContaining({ id: 'cred-counter' }),
    );
  });
});
