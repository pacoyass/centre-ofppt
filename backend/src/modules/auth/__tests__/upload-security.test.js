import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

// Mirrors the proven harness in integration.test.js: mocked auth/prisma and
// peripheral services, but the real app, real CSRF stack and real multer.
vi.mock('../../../core/middlewares/rate-limit.middleware.js', () => ({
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

vi.mock('../../../core/utils/auth.js', () => ({
  comparePassword: vi.fn(),
  hashPassword: vi.fn(),
  hashToken: vi.fn(),
  generateAccessToken: vi.fn(),
  generateRefreshToken: vi.fn(),
  verifyAccessToken: vi.fn(),
  verifyRefreshToken: vi.fn(),
}));

vi.mock('../../../core/config/prisma.js', () => {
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
      // Request authentication reloads the assignment tree through
      // `role-assignment-loader.js`, which reads these three delegates.
      userRoleAssignment: withFindMany,
      rolePermission: withFindMany,
      permission: withFindMany,
      session: withFindMany,
      activityLog: withFindMany,
      auditLog: withFindMany,
      securityBlacklist: withFindMany,
      notification: withFindMany,
      $transaction: vi.fn((arg) => {
        if (Array.isArray(arg)) {
          return Promise.all(arg.map(() => ({})));
        }
        return arg(withFindMany);
      }),
    },
  };
});

vi.mock('../../../core/utils/email.service.js', () => ({
  EmailService: {
    bestEffort: async (_label, send) => {
      try {
        return await send();
      } catch {
        return false;
      }
    },
    sendWelcomeEmail: vi.fn(),
    sendVerificationEmail: vi.fn(),
    sendPasswordResetEmail: vi.fn(),
    sendNewLoginAlert: vi.fn(),
    sendMfaAlert: vi.fn(),
    sendMfaRecoveryEmail: vi.fn(),
    sendInvitationEmail: vi.fn(),
    sendAccountDeletionConfirmation: vi.fn(),
  },
}));

vi.mock('../../../core/utils/geo.service.js', () => ({
  GeoService: { getLocation: vi.fn().mockResolvedValue({}) },
}));

vi.mock('../../../core/utils/device.service.js', () => ({
  DeviceService: {
    parseUA: vi.fn().mockReturnValue({}),
    trackDevice: vi.fn().mockResolvedValue({ isNew: false }),
    listUserDevices: vi.fn().mockResolvedValue([]),
    deleteDevice: vi.fn(),
    revokeAllOtherDevices: vi.fn().mockResolvedValue({ count: 0 }),
  },
}));

vi.mock('../../../core/utils/token.service.js', async (importOriginal) => {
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

vi.mock('../../../core/utils/hibp.service.js', () => ({
  checkPasswordBreach: vi.fn().mockResolvedValue({ isBreached: false }),
}));

vi.mock('../../../utils/push.js', () => ({
  PushService: { sendNotification: vi.fn() },
}));

vi.mock('../../../queues/notification.queue.js', () => ({
  addNotificationJob: vi.fn(),
}));

vi.mock('../services/passkey.service.js', () => ({
  PasskeyService: {
    generateRegistrationOptions: vi.fn(),
    verifyRegistration: vi.fn(),
    generateLoginOptions: vi.fn(),
    verifyLogin: vi.fn(),
  },
}));

vi.mock('../services/oauth.service.js', () => ({
  OAuthService: {
    verifyGoogleToken: vi.fn(),
  },
}));

import { config } from '../../../core/config/index.js';
import { validateUploadedFile } from '../../../core/middlewares/upload.middleware.js';
import { updateProfileSchema } from '../schemas/user.schemas.js';

const UPLOADS_DIR = path.resolve(process.cwd(), 'public', 'uploads');
const API = '/api/auth';

let app;
let agent;
let csrfToken;
let prisma;
let auth;
let tmpDir;
let uploadsSnapshot;

// ---- helpers ----------------------------------------------------------------

function listUploads() {
  if (!fs.existsSync(UPLOADS_DIR)) return [];
  return fs.readdirSync(UPLOADS_DIR);
}

// Test vectors
function pngBytes() {
  return Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    0x49, 0x48, 0x44, 0x52,
  ]);
}

function jpegBytes() {
  return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
}

function htmlBytes() {
  return Buffer.from('<html><script>alert(1)</script></html>');
}

// Matches the pre-fix WEBP signature check ('RIFF' only) but is NOT a webp
// file: bytes 8-11 are not 'WEBP'. Represents HTML smuggled in a RIFF header.
function fakeRiffNotWebp() {
  const b = Buffer.alloc(64, 0x41);
  b.write('RIFF', 0, 'ascii');
  return b;
}

function genuineWebp() {
  const b = Buffer.alloc(32, 0x00);
  b.write('RIFF', 0, 'ascii');
  b.write('WEBP', 8, 'ascii');
  return b;
}

// Leading three zero bytes (pre-fix MP4 "signature") but the first box is a
// 'free' box, not a valid 'ftyp' MP4 start.
function fakeBoxNonFtyp() {
  const b = Buffer.alloc(64, 0x00);
  b.writeUInt32BE(64, 0);
  b.write('free', 4, 'ascii');
  return b;
}

function genuineMp4() {
  const b = Buffer.alloc(64, 0x00);
  b.writeUInt32BE(64, 0);
  b.write('ftyp', 4, 'ascii');
  b.write('isom', 8, 'ascii');
  return b;
}

function setAuthenticatedUser() {
  auth.verifyAccessToken.mockResolvedValue({
    userId: 'user-1',
    role: 'USER',
    sessionId: 'session-1',
    exp: Math.floor(Date.now() / 1000) + 3600,
  });
  // This suite shares one `findUnique` mock across every Prisma model, so the
  // session lookup and the user lookup must resolve the same merged object.
  const authed = {
    id: 'user-1',
    name: 'Test User',
    email: 'test@example.com',
    isActive: true,
    deletedAt: null,
    mfaRecoveryPending: false,
    userRole: { id: 'role-user', name: 'USER', permissions: [] },
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  };
  prisma.refreshToken.findUnique.mockResolvedValue(authed);
  prisma.user.findUnique.mockResolvedValue(authed);
}

// ---- lifecycle ---------------------------------------------------------------

beforeAll(async () => {
  app = (await import('../../../index.js')).default;
  prisma = (await import('../../../core/config/prisma.js')).default;
  auth = await import('../../../core/utils/auth.js');

  agent = request.agent(app);
  const probe = await agent
    .get(`${API}/csrf`)
    .set('x-action-secret', config.internalActionSecret);
  csrfToken = probe.body.csrfToken || probe.headers['x-csrf-token'];
  expect(csrfToken, 'csrf probe must return a token').toBeTruthy();
});

afterAll(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  vi.clearAllMocks();
  prisma.securityBlacklist.findMany.mockResolvedValue([]);
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'upload-sec-'));
  uploadsSnapshot = new Set(listUploads());
});

afterEach(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  // Remove any files the test stored in the real uploads dir; never touch
  // files that existed before the test run.
  for (const name of listUploads()) {
    if (!uploadsSnapshot.has(name)) {
      fs.rmSync(path.join(UPLOADS_DIR, name), { force: true });
    }
  }
});

// ---- validateUploadedFile: magic-byte validation ----------------------------

describe('validateUploadedFile magic-byte checks', () => {
  it('accepts a real PNG', () => {
    const p = path.join(tmpDir, 'x.png');
    fs.writeFileSync(p, pngBytes());
    expect(() => validateUploadedFile(p, 'image/png')).not.toThrow();
  });

  it('accepts a real JPEG', () => {
    const p = path.join(tmpDir, 'x.jpeg');
    fs.writeFileSync(p, jpegBytes());
    expect(() => validateUploadedFile(p, 'image/jpeg')).not.toThrow();
  });

  it('accepts a genuine RIFF/WEBP file', () => {
    const p = path.join(tmpDir, 'x.webp');
    fs.writeFileSync(p, genuineWebp());
    expect(() => validateUploadedFile(p, 'image/webp')).not.toThrow();
  });

  it('accepts a genuine ftyp MP4', () => {
    const p = path.join(tmpDir, 'x.mp4');
    fs.writeFileSync(p, genuineMp4());
    expect(() => validateUploadedFile(p, 'video/mp4')).not.toThrow();
  });

  it('rejects a WEBP-declared file whose bytes are RIFF-but-not-WEBP and deletes it', () => {
    const p = path.join(tmpDir, 'x.webp');
    fs.writeFileSync(p, fakeRiffNotWebp());
    expect(() => validateUploadedFile(p, 'image/webp')).toThrow(
      /does not match its declared MIME type/,
    );
    expect(fs.existsSync(p)).toBe(false);
  });

  it('rejects an MP4-declared file whose first box is not ftyp and deletes it', () => {
    const p = path.join(tmpDir, 'x.mp4');
    fs.writeFileSync(p, fakeBoxNonFtyp());
    expect(() => validateUploadedFile(p, 'video/mp4')).toThrow(
      /does not match its declared MIME type/,
    );
    expect(fs.existsSync(p)).toBe(false);
  });

  it('rejects HTML declared as PNG', () => {
    const p = path.join(tmpDir, 'x.png');
    fs.writeFileSync(p, htmlBytes());
    expect(() => validateUploadedFile(p, 'image/png')).toThrow();
  });
});

// ---- POST /api/users/avatar: filename safety --------------------------------

describe('avatar filename handling', () => {
  it('stores a legit PNG uploaded as evil.html under a safe generated name', async () => {
    // Pre-fix the stored extension came from originalname, so this upload
    // landed on disk as avatar-<ts>-<rand>.html and /uploads served it as
    // text/html (verified empirically) — stored XSS on the API origin.
    setAuthenticatedUser();
    const res = await agent
      .post('/api/users/avatar')
      .set('Cookie', 'accessToken=mock-token')
      .set('x-csrf-token', csrfToken)
      .attach('avatar', pngBytes(), {
        filename: 'evil.html',
        contentType: 'image/png',
      });

    expect(res.status).toBe(200);
    const avatarUrl = res.body?.data?.avatarUrl;
    expect(avatarUrl).toMatch(/^\/uploads\/avatar-\d+-\d+\.png$/);
  });

  it('serves stored uploads without text/html content type and with nosniff', async () => {
    setAuthenticatedUser();
    const res = await agent
      .post('/api/users/avatar')
      .set('Cookie', 'accessToken=mock-token')
      .set('x-csrf-token', csrfToken)
      .attach('avatar', pngBytes(), {
        filename: 'evil.html',
        contentType: 'image/png',
      });
    expect(res.status).toBe(200);

    const served = await agent.get(res.body.data.avatarUrl);
    expect(served.status).toBe(200);
    expect(served.headers['x-content-type-options']).toBe('nosniff');
    expect(String(served.headers['content-type'])).not.toMatch(/text\/html/i);
  });

  it('never stores the client-controlled extension (shell.php5 becomes .png)', async () => {
    // With content-derived extensions, a hostile filename carrying valid PNG
    // bytes declared as image/png is stored safely as avatar-*.png — the
    // invariant is that originalname never reaches disk, not rejection.
    setAuthenticatedUser();
    const res = await agent
      .post('/api/users/avatar')
      .set('Cookie', 'accessToken=mock-token')
      .set('x-csrf-token', csrfToken)
      .attach('avatar', pngBytes(), {
        filename: 'shell.php5',
        contentType: 'image/png',
      });
    expect(res.status).toBe(200);
    expect(res.body?.data?.avatarUrl).toMatch(
      /^\/uploads\/avatar-\d+-\d+\.png$/,
    );
  });

  it('neutralizes a traversal-shaped originalname (regression guard)', async () => {
    // The stored name is fully generated, so a traversal-shaped originalname
    // must never influence the path; assert nothing escaped the uploads dir.
    setAuthenticatedUser();
    const res = await agent
      .post('/api/users/avatar')
      .set('Cookie', 'accessToken=mock-token')
      .set('x-csrf-token', csrfToken)
      .attach('avatar', pngBytes(), {
        filename: '../evil.png',
        contentType: 'image/png',
      });
    expect(res.status).toBe(200);
    expect(res.body?.data?.avatarUrl).toMatch(
      /^\/uploads\/avatar-\d+-\d+\.png$/,
    );
    expect(fs.existsSync(path.resolve(UPLOADS_DIR, '..', 'evil.png'))).toBe(
      false,
    );
  });
});

// ---- POST /api/users/avatar: content and access control ---------------------

describe('avatar upload content and access control', () => {
  it('requires authentication (401 without token)', async () => {
    const res = await agent
      .post('/api/users/avatar')
      .set('x-csrf-token', csrfToken)
      .attach('avatar', pngBytes(), 'a.png');
    expect(res.status).toBe(401);
  });

  it('rejects HTML bytes declared as PNG with 400 and stores nothing', async () => {
    setAuthenticatedUser();
    const res = await agent
      .post('/api/users/avatar')
      .set('Cookie', 'accessToken=mock-token')
      .set('x-csrf-token', csrfToken)
      .attach('avatar', htmlBytes(), 'a.png');
    expect(res.status).toBe(400);

    const leftovers = listUploads().filter((f) => !uploadsSnapshot.has(f));
    expect(leftovers).toEqual([]);
  });

  it('rejects a PNG above the 5MB image limit with 400 and stores nothing', async () => {
    setAuthenticatedUser();
    const big = Buffer.concat([
      pngBytes(),
      Buffer.alloc(6 * 1024 * 1024, 0x00),
    ]);
    const res = await agent
      .post('/api/users/avatar')
      .set('Cookie', 'accessToken=mock-token')
      .set('x-csrf-token', csrfToken)
      .attach('avatar', big, 'big.png');
    expect(res.status).toBe(400);

    const leftovers = listUploads().filter((f) => !uploadsSnapshot.has(f));
    expect(leftovers).toEqual([]);
  });

  it('rejects text/plain uploads', async () => {
    setAuthenticatedUser();
    const res = await agent
      .post('/api/users/avatar')
      .set('Cookie', 'accessToken=mock-token')
      .set('x-csrf-token', csrfToken)
      .attach('avatar', Buffer.from('hello'), {
        filename: 'a.txt',
        contentType: 'text/plain',
      });
    expect(res.status).toBe(400);
  });

  it('returns 404 for unknown upload filenames (no directory listing/enumeration)', async () => {
    const res = await agent.get('/uploads/definitely-not-here-123.png');
    expect(res.status).toBe(404);
  });
});

// ---- updateProfileSchema avatarUrl constraint --------------------------------

describe('updateProfileSchema avatarUrl constraint', () => {
  const accepts = (body) => updateProfileSchema.safeParse({ body }).success;

  it('accepts the avatar URL produced by POST /avatar', () => {
    expect(accepts({ avatarUrl: '/uploads/avatar-1-2.png' })).toBe(true);
  });

  it('accepts absolute http(s) URLs (frontend resolveAvatarUrl compatibility)', () => {
    expect(accepts({ avatarUrl: 'https://cdn.example.com/a.png' })).toBe(true);
    expect(accepts({ avatarUrl: 'http://localhost:5000/uploads/a.jpg' })).toBe(
      true,
    );
  });

  it('accepts null (clearing the avatar)', () => {
    expect(accepts({ avatarUrl: null })).toBe(true);
  });

  it('rejects javascript: and data: URLs', () => {
    expect(accepts({ avatarUrl: 'javascript:alert(1)' })).toBe(false);
    expect(accepts({ avatarUrl: 'data:text/html;base64,PHNjcmlwdD4=' })).toBe(
      false,
    );
  });

  it('rejects other non-http absolute schemes such as ftp:', () => {
    expect(accepts({ avatarUrl: 'ftp://files.example.com/a.png' })).toBe(false);
  });

  it('rejects non-string avatarUrl', () => {
    expect(accepts({ avatarUrl: { set: null } })).toBe(false);
    expect(accepts({ avatarUrl: 42 })).toBe(false);
  });
});
