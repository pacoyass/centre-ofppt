import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

// ─── Prisma ORM 7 test isolation ────────────────────────────────────────────
// `config/prisma.js` is replaced by a STRICT in-memory fake with no network:
// the real v7 surface (one argument object per statement, object-shaped
// `select`, `{ count }` from the bulk terminals, array- and callback-form
// `$transaction`). The refresh-token compare-and-set that AA-2 depends on is
// the fake's real match-then-mutate, evaluated against the live store, so the
// rotation race is genuinely exercised rather than simulated by a bespoke store.
const v7 = vi.hoisted(() => ({ store: {}, calls: [], failOn: undefined }));

vi.mock('../../../core/config/prisma.js', async () => {
  const { createV7DbFake } = await import(
    '../../../__tests__/helpers/v7-db-fake.js'
  );
  return { default: createV7DbFake(v7).prisma };
});

const { notificationCreates } = vi.hoisted(() => ({
  notificationCreates: vi.fn().mockResolvedValue({}),
}));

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
    sendSecurityAlert: vi.fn(),
    sendSuspensionEmail: vi.fn(),
  },
}));

vi.mock('../../../core/utils/geo.service.js', () => ({
  GeoService: { getLocation: vi.fn().mockResolvedValue({ city: 'X' }) },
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

vi.mock('../services/notification.service.js', () => ({
  NotificationService: { create: notificationCreates },
}));

vi.mock('../services/security.service.js', () => ({
  default: { checkBlacklist: vi.fn().mockResolvedValue(undefined) },
}));

vi.mock('../../../core/utils/hibp.service.js', () => ({
  checkPasswordBreach: vi.fn().mockResolvedValue({ isBreached: false }),
}));

// Real PASETO sign/verify and hashing; only the argon2 comparison is stubbed.
vi.mock('../../../core/utils/auth.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    comparePassword: vi.fn().mockResolvedValue(true),
  };
});

import { MfaChallengeStore } from '../../../core/security/mfa-challenge-store.js';
import {
  generateRefreshToken,
  hashToken,
  verifyRefreshToken,
} from '../../../core/utils/auth.js';
import { AuthService } from '../services/auth.service.js';
import { encryptSecret, MfaService } from '../services/mfa.service.js';

const callsFor = (model, op) =>
  v7.calls.filter((call) => call.model === model && call.op === op);
const refreshTokens = () => v7.store.RefreshToken ?? [];

const mfaUser = (overrides = {}) => ({
  id: 'mfa-user-1',
  email: 'mfa@test.local',
  name: 'MFA User',
  password: 'argon2-hashed',
  isActive: true,
  emailVerified: new Date(),
  mfaEnabled: true,
  mfaSecret: encryptSecret('test-mfa-secret'),
  mfaRecoveryPending: false,
  mfaRecoveryCodes: [],
  failedLoginAttempts: 0,
  lockUntil: null,
  deletedAt: null,
  roleId: 'role-user',
  userRole: { id: 'role-user', name: 'USER' },
  phone: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

const deviceInfo = { ip: '127.0.0.1', ua: 'vitest', fingerprint: 'fp-1' };

beforeEach(() => {
  vi.clearAllMocks();
  for (const model of Object.keys(v7.store)) delete v7.store[model];
  v7.calls.length = 0;
});

afterAll(() => {
  vi.restoreAllMocks();
});

// ─────────────────────────────────────────────────────────────────────────────
// AA-1 — MFA completion must be bound to a server-issued challenge from a
// prior successful credential check (mfa_required response).
// ─────────────────────────────────────────────────────────────────────────────
describe('AA-1: MFA challenge binding', () => {
  it('login for an MFA user returns mfa_required with a server-issued challenge', async () => {
    v7.store.User = [mfaUser()];

    const result = await AuthService.login(
      { email: 'mfa@test.local', password: 'whatever' },
      deviceInfo,
      false,
    );

    expect(result.status).toBe('mfa_required');
    expect(typeof result.mfaChallenge).toBe('string');
    expect(result.mfaChallenge.length).toBeGreaterThanOrEqual(16);
  });

  it('verifyMfa rejects a completion without any challenge (direct endpoint hit)', async () => {
    vi.spyOn(MfaService, 'verifyToken').mockReturnValue(true);
    v7.store.User = [mfaUser()];

    await expect(
      AuthService.verifyMfa('mfa-user-1', { token: '123456' }, deviceInfo),
    ).rejects.toThrow(/MFA challenge/i);

    expect(refreshTokens()).toHaveLength(0);
  });

  it('verifyMfa accepts a valid TOTP paired with the issued challenge and mints one session', async () => {
    v7.store.User = [mfaUser()];
    const loginResult = await AuthService.login(
      { email: 'mfa@test.local', password: 'whatever' },
      deviceInfo,
      false,
    );
    expect(loginResult.status).toBe('mfa_required');

    vi.spyOn(MfaService, 'verifyToken').mockReturnValue(true);

    const result = await AuthService.verifyMfa(
      'mfa-user-1',
      { token: '123456', mfaChallenge: loginResult.mfaChallenge },
      deviceInfo,
    );

    expect(result).toHaveProperty('accessToken');
    expect(result).toHaveProperty('refreshToken');
    expect(refreshTokens()).toHaveLength(1);
  });

  it('challenge is one-time: reuse is rejected', async () => {
    v7.store.User = [mfaUser()];
    const loginResult = await AuthService.login(
      { email: 'mfa@test.local', password: 'whatever' },
      deviceInfo,
      false,
    );

    vi.spyOn(MfaService, 'verifyToken').mockReturnValue(true);

    await AuthService.verifyMfa(
      'mfa-user-1',
      { token: '123456', mfaChallenge: loginResult.mfaChallenge },
      deviceInfo,
    );

    await expect(
      AuthService.verifyMfa(
        'mfa-user-1',
        { token: '123456', mfaChallenge: loginResult.mfaChallenge },
        deviceInfo,
      ),
    ).rejects.toThrow(/MFA challenge/i);
  });

  it('challenge issued for user A is rejected for user B', async () => {
    v7.store.User = [mfaUser()];
    const loginResult = await AuthService.login(
      { email: 'mfa@test.local', password: 'whatever' },
      deviceInfo,
      false,
    );

    vi.spyOn(MfaService, 'verifyToken').mockReturnValue(true);
    v7.store.User = [mfaUser({ id: 'victim-2', email: 'victim@test.local' })];

    await expect(
      AuthService.verifyMfa(
        'victim-2',
        { token: '123456', mfaChallenge: loginResult.mfaChallenge },
        deviceInfo,
      ),
    ).rejects.toThrow(/MFA challenge/i);
  });

  it('challenge expires after its TTL', async () => {
    // Pin the memory store explicitly: the default store follows
    // config.redis.enabled, so with a live REDIS_URL challenges live in Redis
    // and expiry follows Redis server time — which Vitest fake timers cannot
    // advance. This test targets the memory-mode TTL path deterministically;
    // Redis-mode TTL expiry is covered against a real server in
    // mfa-challenge-store.test.js.
    const originalStore = AuthService.mfaChallenges;
    AuthService.mfaChallenges = new MfaChallengeStore({ mode: 'memory' });
    vi.useFakeTimers();
    try {
      v7.store.User = [mfaUser()];
      const loginResult = await AuthService.login(
        { email: 'mfa@test.local', password: 'whatever' },
        deviceInfo,
        false,
      );

      vi.setSystemTime(Date.now() + 6 * 60 * 1000);
      vi.spyOn(MfaService, 'verifyToken').mockReturnValue(true);

      await expect(
        AuthService.verifyMfa(
          'mfa-user-1',
          { token: '123456', mfaChallenge: loginResult.mfaChallenge },
          deviceInfo,
        ),
      ).rejects.toThrow(/MFA challenge/i);
    } finally {
      vi.useRealTimers();
      AuthService.mfaChallenges = originalStore;
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// AA-2 — refresh-token rotation must be atomic: a replayed/concurrent use of
// the same refresh token may never mint a second session.
// ─────────────────────────────────────────────────────────────────────────────
describe('AA-2: atomic refresh rotation', () => {
  const sessionUser = (userId) => ({
    id: userId,
    email: 'session@test.local',
    name: 'Session User',
    phone: null,
    password: 'argon2-hashed',
    isActive: true,
    emailVerified: new Date(),
    mfaEnabled: false,
    mfaSecret: null,
    mfaRecoveryPending: false,
    failedLoginAttempts: 0,
    lockUntil: null,
    deletedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  const seedSession = async (userId = 'session-user-1') => {
    const oldRefreshToken = await generateRefreshToken({ userId });
    v7.store.User = [sessionUser(userId)];
    v7.store.RefreshToken = [
      {
        id: 'session-old',
        tokenHash: hashToken(oldRefreshToken),
        userId,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        ipAddress: '127.0.0.1',
        userAgent: 'vitest',
        fingerprint: 'fp-1',
        rememberMe: false,
        createdAt: new Date(),
        lastUsedAt: new Date(),
      },
    ];
    return oldRefreshToken;
  };

  const liveSessions = () =>
    refreshTokens().filter((row) => !row.tokenHash.startsWith('consumed:'));

  it('a single legitimate refresh rotates the session exactly once', async () => {
    const oldToken = await seedSession();

    const result = await AuthService.refresh(oldToken, deviceInfo);

    expect(result).toHaveProperty('accessToken');
    expect(result).toHaveProperty('refreshToken');
    expect(result.refreshToken).not.toBe(oldToken);
    expect(liveSessions()).toHaveLength(1);
    expect(callsFor('BlacklistedToken', 'create')).toHaveLength(0);
  });

  it('rotation inherits the parent deadline instead of granting a fresh window', async () => {
    // The fixture is the point: the parent row has one hour left while the
    // configured session window for `rememberMe: false` is twelve. A recomputed
    // deadline is therefore impossible to miss — it would land ~12h out.
    const oldToken = await seedSession();
    const parentExpiresAt = v7.store.RefreshToken[0].expiresAt.getTime();

    const result = await AuthService.refresh(oldToken, deviceInfo);

    const [rotated] = liveSessions();
    expect(rotated.expiresAt.getTime()).toBe(parentExpiresAt);
    expect(rotated.expiresAt.getTime()).toBeLessThan(
      Date.now() + 2 * 60 * 60 * 1000,
    );

    // The token's own `exp` points at the same instant, so it cannot outlive the
    // row it belongs to. Real PASETO here: only the argon2 comparison is stubbed.
    const decoded = await verifyRefreshToken(result.refreshToken);
    expect(
      Math.abs(new Date(decoded.exp).getTime() - parentExpiresAt),
    ).toBeLessThan(2000);
  });

  it('a rotation is not a sliding window across repeated refreshes', async () => {
    let token = await seedSession();
    const parentExpiresAt = v7.store.RefreshToken[0].expiresAt.getTime();

    for (let round = 0; round < 3; round += 1) {
      const result = await AuthService.refresh(token, deviceInfo);
      token = result.refreshToken;
    }

    const [rotated] = liveSessions();
    expect(rotated.expiresAt.getTime()).toBe(parentExpiresAt);
  });

  it('concurrent replay of the same token mints exactly one session', async () => {
    const oldToken = await seedSession();

    const [a, b] = await Promise.allSettled([
      AuthService.refresh(oldToken, deviceInfo),
      AuthService.refresh(oldToken, deviceInfo),
    ]);

    const fulfilled = [a, b].filter((r) => r.status === 'fulfilled');
    const rejected = [a, b].filter((r) => r.status === 'rejected');

    // Exactly one request wins the compare-and-set and mints the successor
    // session; the loser is rejected without creating anything.
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(String(rejected[0].reason?.message)).toMatch(
      /Invalid or expired refresh token/i,
    );

    // No blacklist entry: the pre-existing critical reuse policy is reserved
    // for genuinely blacklisted tokens, not for a losing concurrent refresh.
    expect(callsFor('BlacklistedToken', 'create')).toHaveLength(0);

    const survivors = refreshTokens().filter(
      (row) =>
        row.userId === 'session-user-1' &&
        row.expiresAt > new Date() &&
        !row.tokenHash.startsWith('consumed:'),
    );
    expect(survivors).toHaveLength(1);
  });

  it('sequential replay of an already-rotated token is rejected and mints nothing', async () => {
    const oldToken = await seedSession();
    await AuthService.refresh(oldToken, deviceInfo);

    await expect(AuthService.refresh(oldToken, deviceInfo)).rejects.toThrow(
      /Invalid or expired refresh token/i,
    );

    expect(liveSessions()).toHaveLength(1);
  });
});
