import crypto from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `verification_token` stores two unrelated flows in one table: email
 * verification (`GENERAL`) and MFA email recovery (`MFA_RECOVERY`). Both are
 * opaque SHA-256 hashes, so `action` is the only thing telling them apart.
 *
 * If either reader ignores `action`, the tokens are interchangeable: an MFA
 * recovery link would satisfy email verification (marking the address verified
 * and activating the account), and a verification link would pass an MFA
 * recovery challenge (disabling the account's second factor).
 *
 * The mock below applies `where.action` for real instead of recording it. A stub
 * that returns rows regardless of the filter would let these tests pass with or
 * without the fix, which is the one thing they exist to distinguish.
 */
const db = vi.hoisted(() => {
  const tokens = [];

  const matches = (row, where = {}) => {
    if (where.userId !== undefined && row.userId !== where.userId) return false;
    if (where.token !== undefined && row.token !== where.token) return false;
    if (where.action !== undefined && row.action !== where.action) return false;
    if (where.expiresAt?.gt && !(row.expiresAt > where.expiresAt.gt)) {
      return false;
    }
    return true;
  };

  return {
    tokens,
    verificationToken: {
      findFirst: async ({ where } = {}) =>
        tokens.find((row) => matches(row, where)) ?? null,
      findMany: async ({ where } = {}) =>
        tokens.filter((row) => matches(row, where)),
      create: async ({ data }) => {
        const row = { id: `vt-${tokens.length + 1}`, ...data };
        tokens.push(row);
        return row;
      },
      deleteMany: async ({ where } = {}) => {
        const kept = tokens.filter((row) => !matches(row, where));
        const count = tokens.length - kept.length;
        tokens.splice(0, tokens.length, ...kept);
        return { count };
      },
    },
  };
});

const noop = async () => ({});

vi.mock('../core/config/prisma.js', () => ({
  default: {
    verificationToken: db.verificationToken,
    user: {
      update: vi.fn(noop),
      findUnique: vi.fn(noop),
      findFirst: vi.fn(noop),
    },
    refreshToken: { deleteMany: vi.fn(noop), findMany: vi.fn(async () => []) },
    activityLog: { create: vi.fn(noop) },
    auditLog: { create: vi.fn(noop) },
    securityBlacklist: { findFirst: vi.fn(async () => null) },
    device: { upsert: vi.fn(noop) },
    account: { findFirst: vi.fn(async () => null), create: vi.fn(noop) },
    userRole: { findUnique: vi.fn(async () => null) },
  },
}));

vi.mock('../core/utils/activity.service.js', () => ({
  ActivityLogService: { log: vi.fn(noop) },
}));

vi.mock('../core/utils/email.service.js', () => ({
  EmailService: {
    bestEffort: vi.fn(async (_label, send) => {
      try {
        return await send();
      } catch {
        return false;
      }
    }),

    sendVerificationEmail: vi.fn(noop),
    sendNewLoginAlert: vi.fn(noop),
    sendPasswordResetEmail: vi.fn(noop),
  },
}));

// `requestEmailRecovery` sends through the mailer directly, not the queue. No
// test here may reach it.
vi.mock('../utils/mailer.js', () => ({ sendEmail: vi.fn(noop) }));

const { AuthService } = await import(
  '../modules/auth/services/auth.service.js'
);
const { MfaService } = await import('../modules/auth/services/mfa.service.js');

const hash = (raw) => crypto.createHash('sha256').update(raw).digest('hex');
const raw = () => crypto.randomBytes(32).toString('hex');

const USER_ID = 'user-1';
const IN_AN_HOUR = () => new Date(Date.now() + 60 * 60 * 1000);

/** A row as the table would hold it. The raw token is never stored. */
const seedToken = (action, rawToken = raw()) => {
  const row = {
    id: `vt-seed-${db.tokens.length + 1}`,
    userId: USER_ID,
    token: hash(rawToken),
    action,
    expiresAt: IN_AN_HOUR(),
  };
  db.tokens.push(row);
  return { rawToken, row };
};

const actionsInStore = () => db.tokens.map((row) => row.action).sort();

beforeEach(() => {
  db.tokens.splice(0, db.tokens.length);
  vi.clearAllMocks();
});

describe('email verification accepts only GENERAL', () => {
  it('completes with a GENERAL token', async () => {
    const { rawToken } = seedToken('GENERAL');

    await expect(AuthService.verifyEmail(rawToken)).resolves.toMatchObject({
      success: true,
    });

    // Single use: the row it validated is the row it removed.
    expect(db.tokens).toHaveLength(0);
  });

  it('verifies a suspended account email without reactivating the account', async () => {
    const { rawToken } = seedToken('GENERAL');
    const { default: prisma } = await import('../core/config/prisma.js');
    prisma.user.findUnique.mockResolvedValue({ isActive: false });

    await expect(AuthService.verifyEmail(rawToken)).resolves.toMatchObject({
      success: true,
    });

    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: USER_ID },
      data: { emailVerified: expect.any(Date) },
    });
    expect(db.tokens).toHaveLength(0);
  });

  it('refuses an MFA_RECOVERY token, and consumes nothing', async () => {
    const { rawToken } = seedToken('MFA_RECOVERY');

    await expect(AuthService.verifyEmail(rawToken)).rejects.toThrow(
      /Invalid or expired verification token/,
    );

    // The rejection must not be destructive: an MFA recovery link the account
    // holder is still waiting to use is left alone.
    expect(actionsInStore()).toEqual(['MFA_RECOVERY']);
    // ...and the account was not verified as a side effect.
    const { default: prisma } = await import('../core/config/prisma.js');
    expect(prisma.user.update).not.toHaveBeenCalled();
  });
});

describe('MFA recovery accepts only MFA_RECOVERY', () => {
  it('completes with an MFA_RECOVERY token', async () => {
    const { rawToken } = seedToken('MFA_RECOVERY');

    await expect(
      MfaService.verifyEmailRecovery(USER_ID, rawToken),
    ).resolves.toBe(true);

    expect(db.tokens).toHaveLength(0);
  });

  it('refuses a GENERAL token, and consumes nothing', async () => {
    const { rawToken } = seedToken('GENERAL');

    await expect(
      MfaService.verifyEmailRecovery(USER_ID, rawToken),
    ).resolves.toBe(false);

    // A verification link must not be able to disable the second factor.
    expect(actionsInStore()).toEqual(['GENERAL']);
    const { default: prisma } = await import('../core/config/prisma.js');
    expect(prisma.user.update).not.toHaveBeenCalled();
  });
});

describe("deleting one flow's tokens leaves the other flow alone", () => {
  it("requesting recovery keeps the account's GENERAL token", async () => {
    const general = seedToken('GENERAL');

    await MfaService.requestEmailRecovery(
      { id: USER_ID, email: 'member@example.org' },
      { ip: '127.0.0.1', headers: { 'user-agent': 'vitest' } },
    );

    // The verification link survives, and the recovery request added exactly
    // one token of its own.
    expect(actionsInStore()).toEqual(['GENERAL', 'MFA_RECOVERY']);
    expect(db.tokens.find((row) => row.action === 'GENERAL').token).toBe(
      general.row.token,
    );
  });

  it('requesting recovery still replaces the previous MFA_RECOVERY token', async () => {
    seedToken('MFA_RECOVERY');
    seedToken('MFA_RECOVERY');

    await MfaService.requestEmailRecovery(
      { id: USER_ID, email: 'member@example.org' },
      { ip: '127.0.0.1', headers: { 'user-agent': 'vitest' } },
    );

    // Isolation must not turn into accumulation: the old recovery tokens go.
    expect(actionsInStore()).toEqual(['MFA_RECOVERY']);
  });

  it("completing recovery keeps the account's GENERAL token", async () => {
    seedToken('GENERAL');
    const { rawToken } = seedToken('MFA_RECOVERY');

    await expect(
      MfaService.verifyEmailRecovery(USER_ID, rawToken),
    ).resolves.toBe(true);

    expect(actionsInStore()).toEqual(['GENERAL']);
  });
});
