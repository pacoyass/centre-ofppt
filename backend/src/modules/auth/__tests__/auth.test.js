import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { hashPassword } from '../../../core/utils/auth.js';
import { checkPasswordBreach } from '../../../core/utils/hibp.service.js';
import { TokenService } from '../../../core/utils/token.service.js';
import { encryptSecret } from '../services/mfa.service.js';

// ─── Prisma ORM 7 test isolation ────────────────────────────────────────────
// `config/prisma.js` is the single client, and it is replaced by the shared
// in-memory v7 fake: one argument object per statement, object-shaped `select`,
// `{ count }` from the bulk terminals, and both forms of `$transaction`. It
// evaluates the recorded `where` object against live rows and mutates them, so
// the session/MFA/recovery writes below change real state instead of a stub —
// and nothing can touch a socket.
const v7 = vi.hoisted(() => ({ store: {}, calls: [], failOn: undefined }));

// The breach control now runs inside `resetPassword`. HIBP is a third-party
// network call, so a unit suite must never be allowed to reach it — an
// unreachable service would silently flip every case to the fail-open branch.
vi.mock('../../../core/utils/hibp.service.js', () => ({
  checkPasswordBreach: vi.fn().mockResolvedValue({
    isBreached: false,
    breachCount: 0,
    error: null,
  }),
}));

vi.mock('../../../core/config/prisma.js', async () => {
  const { createV7DbFake } = await import(
    '../../../__tests__/helpers/v7-db-fake.js'
  );
  return { default: createV7DbFake(v7).prisma };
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
  },
}));

vi.mock('../../../core/utils/geo.service.js', () => ({
  GeoService: {
    getLocation: vi
      .fn()
      .mockResolvedValue({ city: 'Test City', country: 'Test Country' }),
  },
}));

vi.mock('../../../core/utils/device.service.js', () => ({
  DeviceService: {
    trackDevice: vi.fn().mockResolvedValue({ isNew: false }),
    parseUA: vi.fn().mockReturnValue({ os: 'TestOS', browser: 'TestBrowser' }),
  },
}));

vi.mock('../../../utils/push.js', () => ({
  PushService: { sendNotification: vi.fn() },
}));

vi.mock('../../../core/utils/auth.js', () => ({
  comparePassword: vi.fn().mockResolvedValue(true),
  hashPassword: vi.fn().mockResolvedValue('hashed-password'),
  generateAccessToken: vi.fn().mockReturnValue('mock-access-token'),
  generateRefreshToken: vi.fn().mockReturnValue('mock-refresh-token'),
  hashToken: vi.fn().mockReturnValue('hashed-token'),
  verifyRefreshToken: vi.fn().mockReturnValue({ userId: 'user-1' }),
}));

vi.mock('uuid', () => ({ v4: vi.fn().mockReturnValue('mock-uuid') }));

vi.mock('../../../queues/notification.queue.js', () => ({
  addNotificationJob: vi.fn(),
}));

let AuthService;
let MfaService;
let UserService;
let _EmailService;

const callsFor = (model, op) =>
  v7.calls.filter((call) => call.model === model && call.op === op);

/** Row shaped exactly like the columns the service selects. */
const mockUser = (overrides) => ({
  id: 'user-1',
  name: 'Test User',
  email: 'test@example.com',
  phone: null,
  password: 'hashed-password',
  isActive: true,
  emailVerified: new Date('2026-01-01T00:00:00Z'),
  mfaEnabled: false,
  mfaSecret: null,
  mfaRecoveryPending: false,
  failedLoginAttempts: 0,
  lockUntil: null,
  deletedAt: null,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
  ...overrides,
});

beforeAll(async () => {
  AuthService = (await import('../services/auth.service.js')).AuthService;
  MfaService = (await import('../services/mfa.service.js')).MfaService;
  UserService = (await import('../services/user.service.js')).UserService;
  _EmailService = (await import('../../../core/utils/email.service.js'))
    .EmailService;
});

beforeEach(() => {
  vi.clearAllMocks();
  v7.failOn = undefined;
  for (const model of Object.keys(v7.store)) delete v7.store[model];
  v7.calls.length = 0;
  v7.store.User = [mockUser()];
});

describe('AuthService', () => {
  describe('register (removed in Phase 3)', () => {
    it('exposes no public registration method', () => {
      expect(AuthService.register).toBeUndefined();
    });
  });

  describe('login', () => {
    it('should login successfully without MFA', async () => {
      const result = await AuthService.login(
        { email: 'test@example.com', password: 'Str0ng!Pass' },
        { ip: '127.0.0.1', ua: 'test', fingerprint: 'fp1' },
      );

      expect(result).toHaveProperty('accessToken');
      expect(result).toHaveProperty('refreshToken');
      // The session is really persisted, and the credential columns the v7
      // `include` would have dragged along never reach the response.
      expect(v7.store.RefreshToken).toHaveLength(1);
      expect(JSON.stringify(result)).not.toContain('hashed-password');
    });

    it('should return mfa_required when MFA is enabled', async () => {
      v7.store.User = [
        mockUser({ mfaEnabled: true, mfaRecoveryPending: false }),
      ];

      const result = await AuthService.login(
        { email: 'test@example.com', password: 'Str0ng!Pass' },
        { ip: '127.0.0.1', ua: 'test' },
      );

      expect(result.status).toBe('mfa_required');
    });
  });

  describe('setupMfa / finalizeMfa / disableMfa', () => {
    it('should generate MFA setup data', async () => {
      const result = await AuthService.setupMfa('user-1');
      expect(result).toHaveProperty('secret');
      expect(result).toHaveProperty('qrCode');
    });

    it('should finalize MFA setup and return recovery codes', async () => {
      vi.spyOn(MfaService, 'verifyToken').mockReturnValue(true);

      const result = await AuthService.finalizeMfa(
        'user-1',
        'test-secret',
        '123456',
      );

      expect(result).toHaveProperty('recoveryCodes');
      expect(result.recoveryCodes).toHaveLength(10);
      // The decomposed transaction wrote the flag and one row per hashed code.
      expect(v7.store.User[0].mfaEnabled).toBe(true);
      expect(v7.store.MfaRecoveryCode).toHaveLength(10);
    });

    it('should disable MFA', async () => {
      v7.store.MfaRecoveryCode = [
        { id: 'mrc-1', userId: 'user-1', codeHash: 'h', used: false },
      ];
      v7.store.User = [mockUser({ mfaEnabled: true, mfaSecret: 'enc' })];

      await expect(AuthService.disableMfa('user-1')).resolves.not.toThrow();

      expect(v7.store.User[0].mfaEnabled).toBe(false);
      expect(v7.store.User[0].mfaSecret).toBeNull();
      expect(v7.store.MfaRecoveryCode).toHaveLength(0);
    });
  });

  describe('verifyMfa', () => {
    it('should verify TOTP token and login', async () => {
      // Completions require a challenge issued by a preceding successful
      // credential check (see authn-audit-fixes.test.js AA-1).
      const mfaChallenge = await AuthService.issueMfaChallenge('user-1');

      vi.spyOn(MfaService, 'verifyToken').mockReturnValue(true);
      v7.store.User = [
        mockUser({ mfaEnabled: true, mfaSecret: encryptSecret('test-secret') }),
      ];

      const result = await AuthService.verifyMfa(
        'user-1',
        { token: '123456', mfaChallenge },
        { ip: '127.0.0.1', ua: 'test' },
      );

      expect(result).toHaveProperty('accessToken');
      expect(result).toHaveProperty('refreshToken');
      expect(JSON.stringify(result)).not.toContain('hashed-password');
    });

    it('should reject invalid TOTP token', async () => {
      const mfaChallenge = await AuthService.issueMfaChallenge('user-1');

      vi.spyOn(MfaService, 'verifyToken').mockReturnValue(false);
      v7.store.User = [
        mockUser({ mfaEnabled: true, mfaSecret: encryptSecret('test-secret') }),
      ];

      await expect(
        AuthService.verifyMfa(
          'user-1',
          { token: '000000', mfaChallenge },
          { ip: '127.0.0.1', ua: 'test' },
        ),
      ).rejects.toThrow('Invalid verification code');
    });
  });
});

describe('resetPassword', () => {
  const resetTokenRow = (overrides = {}) => ({
    id: 'prt-1',
    email: 'test@example.com',
    token: TokenService.hashToken('raw-aa3-token'),
    expiresAt: new Date(Date.now() + 3600000),
    createdAt: new Date(),
    ...overrides,
  });

  it('should revoke all refresh tokens after password reset', async () => {
    v7.store.PasswordResetToken = [resetTokenRow()];
    v7.store.RefreshToken = [
      {
        id: 'rt-1',
        tokenHash: 'live-hash',
        userId: 'user-1',
        expiresAt: new Date(Date.now() + 3600000),
        rememberMe: false,
        createdAt: new Date(),
        lastUsedAt: new Date(),
      },
    ];
    vi.mocked(hashPassword).mockResolvedValue('new-hashed-password');

    await AuthService.resetPassword('raw-aa3-token', {
      password: 'NewStr0ng!Pass',
      ip: '127.0.0.1',
      ua: 'test',
    });

    // Same three effects the assertions pin, read off the ORM 7 calls:
    // password change, outstanding reset links revoked, sessions revoked.
    expect(callsFor('User', 'update')[0]?.where).toEqual({
      email: 'test@example.com',
    });
    expect(callsFor('User', 'update')[0]?.data).toEqual({
      password: 'new-hashed-password',
    });
    // Two distinct deletions, in the original order: first the single-use
    // consumption of the presented token (compare-and-set on token + expiry,
    // outside the transaction), then every other outstanding link for that
    // address inside the transaction.
    const resetDeletes = callsFor('PasswordResetToken', 'deleteMany');
    expect(resetDeletes[0]?.where.token).toBe(resetTokenRow().token);
    expect(resetDeletes[0]?.where.expiresAt.gt).toBeInstanceOf(Date);
    expect(resetDeletes[1]?.where).toEqual({ email: 'test@example.com' });
    expect(callsFor('RefreshToken', 'deleteMany')[0]?.where).toEqual({
      userId: 'user-1',
    });

    // …and the store reflects them.
    expect(v7.store.User[0].password).toBe('new-hashed-password');
    expect(v7.store.PasswordResetToken).toHaveLength(0);
    expect(v7.store.RefreshToken).toHaveLength(0);
  });

  it('refuses a known-breached password and leaves the reset link usable', async () => {
    v7.store.PasswordResetToken = [resetTokenRow()];
    vi.mocked(checkPasswordBreach).mockResolvedValueOnce({
      isBreached: true,
      breachCount: 4821,
      error: null,
    });

    await expect(
      AuthService.resetPassword('raw-aa3-token', {
        password: 'Breached!Pass123',
      }),
    ).rejects.toThrow(
      'This password appeared in a known data breach. Choose a different one.',
    );

    // The control runs BEFORE the single-use token is consumed, so the user can
    // retry on the same link instead of requesting a new reset email.
    expect(callsFor('PasswordResetToken', 'deleteMany')).toHaveLength(0);
    expect(callsFor('User', 'update')).toHaveLength(0);
    expect(v7.store.PasswordResetToken).toHaveLength(1);
  });

  it('fails open when HIBP is unreachable, so an outage never blocks a reset', async () => {
    v7.store.PasswordResetToken = [resetTokenRow()];
    vi.mocked(checkPasswordBreach).mockResolvedValueOnce({
      isBreached: false,
      breachCount: null,
      error: 'HIBP request failed',
    });
    vi.mocked(hashPassword).mockResolvedValue('new-hashed-password');

    await AuthService.resetPassword('raw-aa3-token', {
      password: 'NewStr0ng!Pass',
    });

    expect(callsFor('User', 'update')[0]?.data).toEqual({
      password: 'new-hashed-password',
    });
  });

  it('should throw on expired reset token', async () => {
    v7.store.PasswordResetToken = [
      resetTokenRow({
        id: 'prt-2',
        token: TokenService.hashToken('expired-hash'),
        expiresAt: new Date(Date.now() - 3600000),
      }),
    ];

    await expect(
      AuthService.resetPassword('expired-hash', {
        password: 'NewStr0ng!Pass',
      }),
    ).rejects.toThrow('Invalid or expired reset token');
  });

  it('should return identical error for deleted user (prevents enumeration)', async () => {
    v7.store.User = [];
    v7.store.PasswordResetToken = [
      resetTokenRow({
        id: 'prt-3',
        email: 'deleted@example.com',
        token: TokenService.hashToken('valid-hash-for-deleted-user'),
      }),
    ];

    await expect(
      AuthService.resetPassword('valid-hash-for-deleted-user', {
        password: 'NewStr0ng!Pass',
      }),
    ).rejects.toThrow('Invalid or expired reset token');
  });

  it('should return identical error for both expired token and deleted user', async () => {
    v7.store.PasswordResetToken = [
      resetTokenRow({
        id: 'prt-2',
        token: TokenService.hashToken('expired-hash'),
        expiresAt: new Date(Date.now() - 3600000),
      }),
    ];

    const expiredError = await AuthService.resetPassword('expired-hash', {
      password: 'NewStr0ng!Pass',
    }).catch((e) => e.message);

    v7.store.User = [];
    v7.store.PasswordResetToken = [
      resetTokenRow({
        id: 'prt-4',
        email: 'deleted2@example.com',
        token: TokenService.hashToken('valid-hash'),
      }),
    ];

    const deletedError = await AuthService.resetPassword('valid-hash', {
      password: 'NewStr0ng!Pass',
    }).catch((e) => e.message);

    expect(expiredError).toBe(deletedError);
  });
});

describe('MfaService', () => {
  describe('generateSecret / verifyToken', () => {
    it('should generate a valid secret', () => {
      const result = MfaService.generateSecret('test@example.com');
      expect(result).toHaveProperty('secret');
      expect(result).toHaveProperty('otpauth');
    });

    it('should generate recovery codes', () => {
      const codes = MfaService.generateRecoveryCodes();
      expect(codes).toHaveLength(10);
    });
  });
});

describe('UserService', () => {
  describe('getProfile / updateProfile', () => {
    it('returns an empty profile instead of throwing when the row is missing', async () => {
      // No Profile row is seeded. The account still exists, and every
      // authenticated screen reads a profile, so refusing here sent `fetchUser()`
      // to null and bounced the caller back to the sign-in page they had just
      // come from. `user-1` is the seeded account.
      const result = await UserService.getProfile('user-1');

      expect(result.userId).toBe('user-1');
      expect(result.id).toBeNull();
      expect(result.bio).toBeNull();
      expect(result.avatarUrl).toBeNull();
      expect(result.user.id).toBe('user-1');
    });

    it('still refuses an id that names no user at all', async () => {
      // An absent account is a different answer from an absent profile row.
      await expect(UserService.getProfile('no-such-user')).rejects.toThrow(
        'User not found',
      );
    });

    it('should update profile', async () => {
      v7.store.Profile = [{ userId: 'user-1', bio: null }];

      const result = await UserService.updateProfile('user-1', {
        bio: 'updated',
      });

      const upsert = callsFor('Profile', 'upsert')[0];
      expect(upsert?.where).toEqual({ userId: 'user-1' });
      // The same fields travel in `update` and in `create`, so the row is created
      // complete when it was missing rather than as an empty shell.
      expect(upsert?.update).toMatchObject({ bio: 'updated' });
      expect(upsert?.create).toMatchObject({
        userId: 'user-1',
        bio: 'updated',
      });
      expect(result.bio).toBe('updated');
    });

    it('creates the profile row when the account has none', async () => {
      // The defect this closes: an account created without a Profile could sign in
      // and browse, but could not save a bio — `profile.update` answered P2025,
      // which surfaced as a 500. `upsert` creates the row it was missing.
      v7.store.Profile = [];

      const result = await UserService.updateProfile('user-1', {
        bio: 'first',
        location: 'Casablanca',
      });

      expect(v7.store.Profile).toHaveLength(1);
      expect(v7.store.Profile[0]).toMatchObject({
        userId: 'user-1',
        bio: 'first',
        location: 'Casablanca',
      });
      expect(result.bio).toBe('first');
    });
  });
});
