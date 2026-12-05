import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

// ─── In-memory token stores with TRUE atomic consume semantics ──────────────
// vi.hoisted keeps these usable inside the hoisted vi.mock factory.
// passwordResetToken.deleteMany({ where: { token, expiresAt: { gt } } }) is
// modeled as a single atomic DELETE ... WHERE (row-lock equivalent), so the
// single-use consumption contract is genuinely exercised.
const { verifyRows, resetRows } = vi.hoisted(() => {
  const makeStore = (idPrefix) => {
    const rows = new Map(); // keyed by the stored token value (hash after AA-3)
    let seq = 0;
    return {
      rows,
      async findUnique({ where }) {
        return rows.get(where.token) ?? null;
      },
      async findFirst({ where }) {
        return rows.get(where.token) ?? null;
      },
      async delete({ where }) {
        for (const [key, row] of [...rows.entries()]) {
          if (row.id === where.id) {
            rows.delete(key);
            return row;
          }
        }
        const err = new Error('Record to delete does not exist.');
        err.code = 'P2025';
        throw err;
      },
      async deleteMany({ where } = {}) {
        // Atomic consume gate: one synchronous check+delete (models row lock).
        if (where && where.token !== undefined) {
          const row = rows.get(where.token);
          if (!row) return { count: 0 };
          if (!(row.expiresAt > where.expiresAt.gt)) return { count: 0 };
          rows.delete(where.token);
          return { count: 1 };
        }
        if (where && where.userId !== undefined) {
          let count = 0;
          for (const [key, row] of [...rows.entries()]) {
            if (row.userId === where.userId) {
              rows.delete(key);
              count += 1;
            }
          }
          return { count };
        }
        if (where && where.email !== undefined) {
          let count = 0;
          for (const [key, row] of [...rows.entries()]) {
            if (row.email === where.email) {
              rows.delete(key);
              count += 1;
            }
          }
          return { count };
        }
        return { count: 0 };
      },
      async create({ data }) {
        const row = { id: `${idPrefix}-${seq++}`, ...data };
        rows.set(row.token, row);
        return row;
      },
    };
  };
  return { verifyRows: makeStore('vt'), resetRows: makeStore('prt') };
});

vi.mock('../../../core/config/prisma.js', () => ({
  default: {
    user: {
      findUnique: vi.fn(),
      update: vi.fn().mockResolvedValue({}),
    },
    refreshToken: {
      deleteMany: vi.fn().mockResolvedValue({ count: 3 }),
    },
    passwordResetToken: {
      findUnique: vi.fn((...args) => resetRows.findUnique(...args)),
      findFirst: vi.fn((...args) => resetRows.findFirst(...args)),
      delete: vi.fn((...args) => resetRows.delete(...args)),
      deleteMany: vi.fn((...args) => resetRows.deleteMany(...args)),
      create: vi.fn((...args) => resetRows.create(...args)),
    },
    verificationToken: {
      findUnique: vi.fn((...args) => verifyRows.findUnique(...args)),
      findFirst: vi.fn((...args) => verifyRows.findFirst(...args)),
      delete: vi.fn((...args) => verifyRows.delete(...args)),
      deleteMany: vi.fn((...args) => verifyRows.deleteMany(...args)),
      create: vi.fn((...args) => verifyRows.create(...args)),
    },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
    activityLog: {
      create: vi.fn().mockResolvedValue({}),
      count: vi.fn().mockResolvedValue(0),
      findMany: vi.fn().mockResolvedValue([]),
    },
    $transaction: vi.fn(async (arg) => {
      if (Array.isArray(arg)) return Promise.all(arg);
      return arg({});
    }),
  },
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
  NotificationService: { create: vi.fn().mockResolvedValue({}) },
}));

vi.mock('../services/security.service.js', () => ({
  default: { checkBlacklist: vi.fn().mockResolvedValue(undefined) },
}));

vi.mock('../../../core/utils/hibp.service.js', () => ({
  checkPasswordBreach: vi.fn().mockResolvedValue({ isBreached: false }),
}));

// Real sha256 hashing (hashToken) and argon2 hashPassword; stub only argon2 compare.
vi.mock('../../../core/utils/auth.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    comparePassword: vi.fn().mockResolvedValue(true),
  };
});

import prisma from '../../../core/config/prisma.js';
import { hashToken } from '../../../core/utils/auth.js';
import { EmailService } from '../../../core/utils/email.service.js';
import { TokenService } from '../../../core/utils/token.service.js';
import testRoutes from '../routes/test.routes.js';
import { AuthService } from '../services/auth.service.js';

const savedEnv = {
  NODE_ENV: process.env.NODE_ENV,
  ENABLE_TEST_ROUTES: process.env.ENABLE_TEST_ROUTES,
};

beforeEach(() => {
  vi.clearAllMocks();
  verifyRows.rows.clear();
  resetRows.rows.clear();
  prisma.user.findUnique.mockReset();
  prisma.user.update.mockReset().mockResolvedValue({});
  prisma.refreshToken.deleteMany.mockReset().mockResolvedValue({ count: 3 });
});

afterAll(() => {
  process.env.NODE_ENV = savedEnv.NODE_ENV;
  process.env.ENABLE_TEST_ROUTES = savedEnv.ENABLE_TEST_ROUTES;
});

const future = (ms) => new Date(Date.now() + ms);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

describe('AA-3: token hashing (hash at rest, lookup by hash)', () => {
  it('createVerificationToken stores only the SHA-256 hash, never the raw token', async () => {
    const { token: raw } = await TokenService.createVerificationToken('u1');

    expect(raw).toMatch(/^[a-f0-9]{64}$/);
    const data = prisma.verificationToken.create.mock.calls[0][0].data;
    expect(data.token).toBe(hashToken(raw));
    expect(data.token).not.toBe(raw);
    expect(data.userId).toBe('u1');
    // The flow is written at creation, not inherited: the email-verification
    // reader filters on `GENERAL`, and the recovery flow stores `MFA_RECOVERY` in
    // the same table, so this is what keeps the two from being interchangeable.
    expect(data.action).toBe('GENERAL');
    expect(data.expiresAt.getTime()).toBeGreaterThanOrEqual(
      Date.now() + DAY - 5000,
    );
  });

  it('createPasswordResetToken stores only the SHA-256 hash, never the raw token', async () => {
    const { token: raw } =
      await TokenService.createPasswordResetToken('r@test.com');

    expect(raw).toMatch(/^[a-f0-9]{64}$/);
    const data = prisma.passwordResetToken.create.mock.calls[0][0].data;
    expect(data.token).toBe(hashToken(raw));
    expect(data.token).not.toBe(raw);
    expect(data.email).toBe('r@test.com');
    expect(data.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + HOUR);
  });

  it('verifyEmail completes with a valid raw token and looks the hash up', async () => {
    const { token: raw } = await TokenService.createVerificationToken('u1');

    const res = await AuthService.verifyEmail(raw);

    expect(res.success).toBe(true);
    // The lookup names the token's flow. `verification_token` also holds MFA
    // recovery tokens, and both are stored the same way, so an unfiltered hash
    // lookup would accept a recovery link here and verify the address with it.
    expect(prisma.verificationToken.findFirst).toHaveBeenCalledWith({
      where: { token: hashToken(raw), action: 'GENERAL' },
    });
    expect(prisma.verificationToken.deleteMany).toHaveBeenCalledWith({
      where: {
        token: hashToken(raw),
        action: 'GENERAL',
        expiresAt: expect.any(Object),
      },
    });
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { emailVerified: expect.any(Date), isActive: true },
    });
  });

  it('resetPassword completes with a valid raw token and looks the hash up', async () => {
    const { token: raw } =
      await TokenService.createPasswordResetToken('r@test.com');
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', email: 'r@test.com' });

    const res = await AuthService.resetPassword(raw, {
      password: 'NewStr0ng!Pass',
      ip: '127.0.0.1',
      ua: 'test',
    });

    expect(res.success).toBe(true);
    expect(prisma.passwordResetToken.findFirst).toHaveBeenCalledWith({
      where: { token: hashToken(raw) },
    });
    // Session revocation preserved: every refresh token for the user is dropped.
    expect(prisma.refreshToken.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'u1' },
    });
    // All outstanding reset tokens for the email are invalidated.
    expect(prisma.passwordResetToken.deleteMany).toHaveBeenCalledWith({
      where: { email: 'r@test.com' },
    });
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { email: 'r@test.com' },
      data: { password: expect.any(String) },
    });
  });

  it('forgotPassword → email link → resetPassword roundtrip; raw token only in the email channel', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'u1',
      email: 'round@test.com',
    });

    const fp = await AuthService.forgotPassword('round@test.com');
    expect(fp.success).toBe(true);
    expect(fp.message).toBe('If an account exists, a reset link has been sent');
    expect(fp.token).toBeUndefined();

    const link = EmailService.sendPasswordResetEmail.mock.calls[0][1];
    const raw = link.match(/token=([^&]+)/)[1];

    const res = await AuthService.resetPassword(raw, {
      password: 'NewStr0ng!Pass',
    });
    expect(res.success).toBe(true);
  });
});

describe('AA-3: fail-closed consumption', () => {
  it('rejects a wrong verification token', async () => {
    await expect(AuthService.verifyEmail('f'.repeat(64))).rejects.toThrow(
      'Invalid or expired verification token',
    );
  });

  it('rejects an expired verification token', async () => {
    const { token: raw } = await TokenService.createVerificationToken('u1');
    const row = [...verifyRows.rows.values()].find((r) => r.userId === 'u1');
    row.expiresAt = new Date(Date.now() - 1000);

    await expect(AuthService.verifyEmail(raw)).rejects.toThrow(
      'Invalid or expired verification token',
    );
  });

  it('rejects an already-consumed verification token', async () => {
    const { token: raw } = await TokenService.createVerificationToken('u1');
    prisma.user.update.mockResolvedValue({});
    await AuthService.verifyEmail(raw);

    await expect(AuthService.verifyEmail(raw)).rejects.toThrow(
      'Invalid or expired verification token',
    );
    // Account effects applied exactly once.
    expect(prisma.user.update).toHaveBeenCalledTimes(1);
  });

  it('rejects a wrong reset token', async () => {
    await expect(
      AuthService.resetPassword('f'.repeat(64), { password: 'NewStr0ng!Pass' }),
    ).rejects.toThrow('Invalid or expired reset token');
  });

  it('rejects an expired reset token', async () => {
    const { token: raw } =
      await TokenService.createPasswordResetToken('r@test.com');
    const row = [...resetRows.rows.values()].find(
      (r) => r.email === 'r@test.com',
    );
    row.expiresAt = new Date(Date.now() - 1000);

    await expect(
      AuthService.resetPassword(raw, { password: 'NewStr0ng!Pass' }),
    ).rejects.toThrow('Invalid or expired reset token');
  });

  it('rejects an already-consumed reset token', async () => {
    const { token: raw } =
      await TokenService.createPasswordResetToken('r@test.com');
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', email: 'r@test.com' });
    await AuthService.resetPassword(raw, { password: 'NewStr0ng!Pass' });

    await expect(
      AuthService.resetPassword(raw, { password: 'NewStr0ng!Pass' }),
    ).rejects.toThrow('Invalid or expired reset token');
    expect(prisma.user.update).toHaveBeenCalledTimes(1);
  });

  it('legacy plaintext rows (pre-migration leftovers) are not accepted', async () => {
    // Simulates a plaintext row as it existed before the one-shot migration:
    // the stored value IS the raw token string.
    verifyRows.rows.set('legacy-plaintext-token', {
      id: 'vt-legacy',
      userId: 'u1',
      token: 'legacy-plaintext-token',
      expiresAt: future(DAY),
      action: 'GENERAL',
    });
    resetRows.rows.set('legacy-plaintext-reset', {
      id: 'prt-legacy',
      email: 'l@test.com',
      token: 'legacy-plaintext-reset',
      expiresAt: future(DAY),
    });

    await expect(
      AuthService.verifyEmail('legacy-plaintext-token'),
    ).rejects.toThrow('Invalid or expired verification token');
    await expect(
      AuthService.resetPassword('legacy-plaintext-reset', {
        password: 'NewStr0ng!Pass',
      }),
    ).rejects.toThrow('Invalid or expired reset token');
  });
});

describe('AA-3: atomic single-use consumption under concurrency', () => {
  it('concurrent verifyEmail with the same token succeeds exactly once', async () => {
    // Seeded through the real issuance path so the test is honest pre/post fix.
    const { token: raw } = await TokenService.createVerificationToken('u1');
    prisma.user.update.mockResolvedValue({});

    const results = await Promise.allSettled([
      AuthService.verifyEmail(raw),
      AuthService.verifyEmail(raw),
    ]);

    const successes = results.filter((r) => r.status === 'fulfilled');
    const failures = results.filter((r) => r.status === 'rejected');
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    expect(failures[0].reason.message).toBe(
      'Invalid or expired verification token',
    );
    // Account activated exactly once.
    expect(prisma.user.update).toHaveBeenCalledTimes(1);
  });

  it('concurrent resetPassword with the same token succeeds exactly once; sessions revoked', async () => {
    const { token: raw } =
      await TokenService.createPasswordResetToken('c@test.com');
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', email: 'c@test.com' });

    const results = await Promise.allSettled([
      AuthService.resetPassword(raw, { password: 'NewStr0ng!Pass' }),
      AuthService.resetPassword(raw, { password: 'OtherStr0ng!Pass' }),
    ]);

    const successes = results.filter((r) => r.status === 'fulfilled');
    const failures = results.filter((r) => r.status === 'rejected');
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    expect(failures[0].reason.message).toBe('Invalid or expired reset token');
    // Password changed exactly once — the loser must not apply user effects.
    expect(prisma.user.update).toHaveBeenCalledTimes(1);
    // Session revocation still happens for the winner.
    expect(prisma.refreshToken.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'u1' },
    });
  });
});

describe('AA-3: dev-only E2E token issuance routes', () => {
  let server;
  let baseUrl;

  beforeAll(async () => {
    const express = (await import('express')).default;
    const app = express();
    app.use(express.json());
    app.use('/api/auth/test', testRoutes);
    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('verification-token route issues a raw token that completes the real flow; store keeps only the hash', async () => {
    process.env.ENABLE_TEST_ROUTES = 'true';
    prisma.user.findUnique.mockResolvedValue({
      id: 'u1',
      email: 'route@test.com',
    });

    const res = await fetch(
      `${baseUrl}/api/auth/test/verification-token/${encodeURIComponent('route@test.com')}`,
    );
    expect(res.status).toBe(200);
    const { token } = await res.json();
    expect(typeof token).toBe('string');

    // Only the hash is stored; the raw token is never read back from the DB.
    const stored = verifyRows.rows.get(hashToken(token));
    expect(stored).toBeDefined();
    expect(stored.token).not.toBe(token);

    // The issued raw token completes the real verification flow.
    const verified = await AuthService.verifyEmail(token);
    expect(verified.success).toBe(true);
  });

  it('reset-token route issues a raw token that completes the real flow; store keeps only the hash', async () => {
    process.env.ENABLE_TEST_ROUTES = 'true';
    prisma.user.findUnique.mockResolvedValue({
      id: 'u1',
      email: 'route2@test.com',
    });

    const res = await fetch(
      `${baseUrl}/api/auth/test/reset-token/${encodeURIComponent('route2@test.com')}`,
    );
    expect(res.status).toBe(200);
    const { token } = await res.json();

    const stored = resetRows.rows.get(hashToken(token));
    expect(stored).toBeDefined();
    expect(stored.token).not.toBe(token);

    const reset = await AuthService.resetPassword(token, {
      password: 'NewStr0ng!Pass',
    });
    expect(reset.success).toBe(true);
    expect(prisma.refreshToken.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'u1' },
    });
  });

  it('routes 404 when ENABLE_TEST_ROUTES is not enabled, and in production', async () => {
    delete process.env.ENABLE_TEST_ROUTES;
    let res = await fetch(
      `${baseUrl}/api/auth/test/verification-token/x@test.com`,
    );
    expect(res.status).toBe(404);

    process.env.NODE_ENV = 'production';
    process.env.ENABLE_TEST_ROUTES = 'true';
    res = await fetch(`${baseUrl}/api/auth/test/verification-token/x@test.com`);
    expect(res.status).toBe(404);
    res = await fetch(`${baseUrl}/api/auth/test/reset-token/x@test.com`);
    expect(res.status).toBe(404);
  });
});
