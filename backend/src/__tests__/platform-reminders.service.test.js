import crypto from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `PlatformRemindersService` - the administrative reminder operations.
 *
 * Everything outside the service is mocked: the database, `TokenService`, the
 * queue, the logger and the mailer. No PostgreSQL, no Redis and no SMTP is
 * involved, and the mailer is mocked so that "no direct send" is an assertion
 * rather than a claim.
 */
const m = vi.hoisted(() => ({
  userFindFirst: vi.fn(),
  tokenDeleteMany: vi.fn(),
  createVerificationToken: vi.fn(),
  isReady: vi.fn(),
  enqueue: vi.fn(),
  addNotificationJob: vi.fn(),
  auditFindMany: vi.fn(),
  auditCreate: vi.fn(),
}));

vi.mock('../core/config/prisma.js', () => ({
  default: {
    user: { findFirst: m.userFindFirst },
    verificationToken: { deleteMany: m.tokenDeleteMany },
    auditLog: { findMany: m.auditFindMany, create: m.auditCreate },
  },
}));

vi.mock('../core/utils/token.service.js', async () => {
  const nodeCrypto = await import('node:crypto');
  return {
    TokenService: {
      createVerificationToken: m.createVerificationToken,
      // The real digest, so the cleanup assertion names the hash the service
      // actually computed rather than a placeholder.
      hashToken: (raw) =>
        nodeCrypto.createHash('sha256').update(raw).digest('hex'),
    },
  };
});

vi.mock('../queues/notification.queue.js', () => ({
  isNotificationQueueReady: m.isReady,
  enqueueReminderNotification: m.enqueue,
  // Declared so a route through the offline-capable API is visible: it is the
  // one entry point that can reach SMTP from inside a request.
  addNotificationJob: m.addNotificationJob,
}));

vi.mock('../core/utils/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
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

    sendEmail: vi.fn(),
    sendVerificationEmail: vi.fn(),
    sendMfaReminder: vi.fn(),
    sendMfaAlert: vi.fn(),
  },
}));

const { PlatformRemindersService } = await import(
  '../modules/auth/services/platform-reminders.service.js'
);
const { logger } = await import('../core/utils/logger.js');
const { EmailService } = await import('../core/utils/email.service.js');

const SUPERADMIN = { userId: 'sa-1', roles: ['SUPERADMIN'] };
const USER_ID = 'user-1';
const EMAIL = 'member@example.org';
const RAW_TOKEN = 'raw-verification-token';

const hashOf = (raw) => crypto.createHash('sha256').update(raw).digest('hex');

/** The normal reminder target: active, unverified, without 2FA. */
const UNVERIFIED = {
  id: USER_ID,
  email: EMAIL,
  isActive: true,
  emailVerified: null,
  mfaEnabled: false,
};

const QUEUED = { status: 'queued', jobId: 'job-1' };

beforeEach(() => {
  vi.clearAllMocks();
  m.isReady.mockReturnValue(true);
  m.userFindFirst.mockResolvedValue(UNVERIFIED);
  m.createVerificationToken.mockResolvedValue({ token: RAW_TOKEN });
  m.enqueue.mockResolvedValue(QUEUED);
  m.tokenDeleteMany.mockResolvedValue({ count: 1 });
  // No prior reminder by default, so the cooldown lets the call through.
  m.auditFindMany.mockResolvedValue([]);
  m.auditCreate.mockResolvedValue({});
});

describe('authorization is enforced at the service layer', () => {
  it('refuses a caller without the SUPERADMIN role, before touching anything', async () => {
    const actor = { userId: 'admin-1', roles: ['ADMIN'] };

    await expect(
      PlatformRemindersService.resendVerificationEmail(USER_ID, actor),
    ).rejects.toMatchObject({ statusCode: 403 });

    // Nothing read, nothing queued, nothing minted.
    expect(m.isReady).not.toHaveBeenCalled();
    expect(m.userFindFirst).not.toHaveBeenCalled();
    expect(m.createVerificationToken).not.toHaveBeenCalled();
    expect(m.enqueue).not.toHaveBeenCalled();
  });

  it('refuses an absent actor rather than treating it as privileged', async () => {
    await expect(
      PlatformRemindersService.sendMfaReminder(USER_ID, undefined),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(m.enqueue).not.toHaveBeenCalled();
  });

  it('accepts a superadmin supplied as a bare role list', async () => {
    await expect(
      PlatformRemindersService.sendMfaReminder(USER_ID, ['SUPERADMIN']),
    ).resolves.toMatchObject({ success: true });
  });
});

describe('target validation', () => {
  it('answers 404 for a missing or soft-deleted account', async () => {
    m.userFindFirst.mockResolvedValue(null);

    await expect(
      PlatformRemindersService.resendVerificationEmail(USER_ID, SUPERADMIN),
    ).rejects.toMatchObject({ statusCode: 404 });

    // Deleted rows are excluded by the query itself, the same way every user
    // list excludes them.
    expect(m.userFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: USER_ID, deletedAt: null } }),
    );
    expect(m.createVerificationToken).not.toHaveBeenCalled();
    expect(m.enqueue).not.toHaveBeenCalled();
  });

  it('answers 409 for a suspended account', async () => {
    m.userFindFirst.mockResolvedValue({ ...UNVERIFIED, isActive: false });

    await expect(
      PlatformRemindersService.resendVerificationEmail(USER_ID, SUPERADMIN),
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(m.createVerificationToken).not.toHaveBeenCalled();
    expect(m.enqueue).not.toHaveBeenCalled();
  });

  it('answers 409 when the address is already verified', async () => {
    m.userFindFirst.mockResolvedValue({
      ...UNVERIFIED,
      emailVerified: new Date(),
    });

    await expect(
      PlatformRemindersService.resendVerificationEmail(USER_ID, SUPERADMIN),
    ).rejects.toMatchObject({ statusCode: 409 });

    // No second token for an address that needs none.
    expect(m.createVerificationToken).not.toHaveBeenCalled();
    expect(m.enqueue).not.toHaveBeenCalled();
  });

  it('answers 409 when two-factor authentication is already enabled', async () => {
    m.userFindFirst.mockResolvedValue({ ...UNVERIFIED, mfaEnabled: true });

    await expect(
      PlatformRemindersService.sendMfaReminder(USER_ID, SUPERADMIN),
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(m.enqueue).not.toHaveBeenCalled();
  });
});

describe('the queue preflight fails closed', () => {
  it('refuses before creating a token or reading the target', async () => {
    m.isReady.mockReturnValue(false);

    await expect(
      PlatformRemindersService.resendVerificationEmail(USER_ID, SUPERADMIN),
    ).rejects.toMatchObject({ statusCode: 503 });

    // The whole point: no side effect to undo, so no token exists to revoke.
    expect(m.createVerificationToken).not.toHaveBeenCalled();
    expect(m.enqueue).not.toHaveBeenCalled();
    expect(m.tokenDeleteMany).not.toHaveBeenCalled();
    // Readiness is checked before the target read as well.
    expect(m.userFindFirst).not.toHaveBeenCalled();
  });

  it('refuses the reminder the same way, without reading the target', async () => {
    m.isReady.mockReturnValue(false);

    await expect(
      PlatformRemindersService.sendMfaReminder(USER_ID, SUPERADMIN),
    ).rejects.toMatchObject({ statusCode: 503 });
    expect(m.userFindFirst).not.toHaveBeenCalled();
    expect(m.enqueue).not.toHaveBeenCalled();
  });
});

describe('resending verification', () => {
  it('mints a GENERAL token and queues the link the worker expects', async () => {
    const result = await PlatformRemindersService.resendVerificationEmail(
      USER_ID,
      SUPERADMIN,
    );

    expect(m.createVerificationToken).toHaveBeenCalledWith(USER_ID);
    expect(m.enqueue).toHaveBeenCalledTimes(1);

    const [type, payload] = m.enqueue.mock.calls[0];
    expect(type).toBe('email:verification');
    // Exactly the two fields the worker's `email:verification` case reads.
    expect(Object.keys(payload).sort()).toEqual(['link', 'to']);
    expect(payload.to).toBe(EMAIL);
    expect(payload.link).toMatch(
      new RegExp(`/auth/verify-email\\?token=${RAW_TOKEN}$`),
    );

    // Queue acceptance only: the wording must not claim a delivery.
    expect(result).toEqual({
      success: true,
      message: expect.stringContaining('queued'),
    });
    expect(result.message).not.toMatch(/sent|delivered/i);
    expect(m.tokenDeleteMany).not.toHaveBeenCalled();
  });

  it('revokes exactly the minted token when the queue went away after the preflight', async () => {
    m.enqueue.mockResolvedValue({ status: 'unavailable', jobId: null });

    await expect(
      PlatformRemindersService.resendVerificationEmail(USER_ID, SUPERADMIN),
    ).rejects.toMatchObject({ statusCode: 503 });

    expect(m.tokenDeleteMany).toHaveBeenCalledTimes(1);
    expect(m.tokenDeleteMany).toHaveBeenCalledWith({
      where: { token: hashOf(RAW_TOKEN), action: 'GENERAL' },
    });
  });

  it('revokes exactly the minted token when the queue rejects the job', async () => {
    m.enqueue.mockResolvedValue({ status: 'enqueue_failed', jobId: null });

    await expect(
      PlatformRemindersService.resendVerificationEmail(USER_ID, SUPERADMIN),
    ).rejects.toMatchObject({ statusCode: 503 });

    expect(m.tokenDeleteMany).toHaveBeenCalledWith({
      where: { token: hashOf(RAW_TOKEN), action: 'GENERAL' },
    });
  });

  it('never deletes by account, so recovery tokens survive', async () => {
    m.enqueue.mockResolvedValue({ status: 'enqueue_failed', jobId: null });

    await expect(
      PlatformRemindersService.resendVerificationEmail(USER_ID, SUPERADMIN),
    ).rejects.toMatchObject({ statusCode: 503 });

    // `deleteMany({ userId })` would take the account's MFA recovery token with
    // it. The criterion must name the token and its flow, never the account.
    expect(m.tokenDeleteMany).toHaveBeenCalledTimes(1);
    const [args] = m.tokenDeleteMany.mock.calls[0];
    expect(args.where).not.toHaveProperty('userId');
    expect(args.where.action).toBe('GENERAL');
  });

  it('treats an unrecognised enqueue status as not queued', async () => {
    m.enqueue.mockResolvedValue({ status: 'something_new', jobId: 'job-9' });

    await expect(
      PlatformRemindersService.resendVerificationEmail(USER_ID, SUPERADMIN),
    ).rejects.toMatchObject({ statusCode: 503 });

    expect(m.tokenDeleteMany).toHaveBeenCalledTimes(1);
    // The unexpected status is recorded, and it is not token material.
    expect(logger.error).toHaveBeenCalledWith(
      '[Reminders] Unexpected enqueue status',
      { status: 'something_new' },
    );
  });
});

describe('sending the two-factor reminder', () => {
  it('queues the payload the worker expects and mints nothing', async () => {
    const result = await PlatformRemindersService.sendMfaReminder(
      USER_ID,
      SUPERADMIN,
    );

    expect(m.enqueue).toHaveBeenCalledTimes(1);
    const [type, payload] = m.enqueue.mock.calls[0];
    expect(type).toBe('email:mfa-reminder');
    expect(Object.keys(payload).sort()).toEqual(['to', 'userId']);
    expect(payload).toEqual({ to: EMAIL, userId: USER_ID });

    expect(result).toEqual({
      success: true,
      message: expect.stringContaining('queued'),
    });
    expect(result.message).not.toMatch(/sent|delivered/i);

    // A reminder is not a recovery: no token of any kind is created.
    expect(m.createVerificationToken).not.toHaveBeenCalled();
    expect(m.tokenDeleteMany).not.toHaveBeenCalled();
  });

  it('answers 503 when the queue rejects the reminder', async () => {
    m.enqueue.mockResolvedValue({ status: 'enqueue_failed', jobId: null });

    await expect(
      PlatformRemindersService.sendMfaReminder(USER_ID, SUPERADMIN),
    ).rejects.toMatchObject({ statusCode: 503 });

    expect(m.createVerificationToken).not.toHaveBeenCalled();
    expect(m.tokenDeleteMany).not.toHaveBeenCalled();
  });
});

describe('no route to a direct send, and nothing sensitive leaks', () => {
  it('never uses the offline-capable entry point', async () => {
    await PlatformRemindersService.resendVerificationEmail(USER_ID, SUPERADMIN);
    await PlatformRemindersService.sendMfaReminder(USER_ID, SUPERADMIN);

    // `addNotificationJob` is the entry point with an SMTP fallback; a reminder
    // must not be able to reach it.
    expect(m.addNotificationJob).not.toHaveBeenCalled();
  });

  it('does not send mail from inside the request', async () => {
    await PlatformRemindersService.resendVerificationEmail(USER_ID, SUPERADMIN);
    await PlatformRemindersService.sendMfaReminder(USER_ID, SUPERADMIN);

    for (const method of Object.values(EmailService)) {
      expect(method).not.toHaveBeenCalled();
    }
  });

  it('returns no token and no link', async () => {
    const verification = await PlatformRemindersService.resendVerificationEmail(
      USER_ID,
      SUPERADMIN,
    );
    const reminder = await PlatformRemindersService.sendMfaReminder(
      USER_ID,
      SUPERADMIN,
    );

    for (const result of [verification, reminder]) {
      expect(Object.keys(result).sort()).toEqual(['message', 'success']);
      const serialised = JSON.stringify(result);
      expect(serialised).not.toContain(RAW_TOKEN);
      expect(serialised).not.toContain('/auth/verify-email');
      expect(serialised).not.toContain(EMAIL);
    }
  });

  it('logs no token, link or address', async () => {
    m.enqueue.mockResolvedValue({ status: 'enqueue_failed', jobId: null });
    await expect(
      PlatformRemindersService.resendVerificationEmail(USER_ID, SUPERADMIN),
    ).rejects.toMatchObject({ statusCode: 503 });

    const logged = JSON.stringify([
      logger.info.mock.calls,
      logger.warn.mock.calls,
      logger.error.mock.calls,
    ]);
    expect(logged).not.toContain(RAW_TOKEN);
    expect(logged).not.toContain(EMAIL);
    expect(logged).not.toContain('/auth/verify-email');
  });
});

const DAY_MS = 24 * 60 * 60 * 1000;

/** A queued reminder already in the trail, as `recordReminder` would leave it. */
const priorReminder = (targetUserId, outcome = 'queued') => ({
  details: { targetUserId, outcome },
});

describe('the 24-hour cooldown comes from the audit trail', () => {
  it('refuses a second verification resend inside the window', async () => {
    m.auditFindMany.mockResolvedValue([priorReminder(USER_ID)]);

    await expect(
      PlatformRemindersService.resendVerificationEmail(USER_ID, SUPERADMIN),
    ).rejects.toMatchObject({ statusCode: 429 });

    // Refused before anything was minted or queued.
    expect(m.createVerificationToken).not.toHaveBeenCalled();
    expect(m.enqueue).not.toHaveBeenCalled();
  });

  it('refuses a second MFA reminder inside the window', async () => {
    m.auditFindMany.mockResolvedValue([priorReminder(USER_ID)]);

    await expect(
      PlatformRemindersService.sendMfaReminder(USER_ID, SUPERADMIN),
    ).rejects.toMatchObject({ statusCode: 429 });
    expect(m.enqueue).not.toHaveBeenCalled();
  });

  it('scopes the window to the operation, so one does not block the other', async () => {
    await PlatformRemindersService.resendVerificationEmail(USER_ID, SUPERADMIN);
    await PlatformRemindersService.sendMfaReminder(USER_ID, SUPERADMIN);

    const actions = m.auditFindMany.mock.calls.map(
      ([args]) => args.where.action,
    );
    expect(actions).toEqual([
      'VERIFICATION_RESEND_REQUESTED',
      'MFA_REMINDER_REQUESTED',
    ]);
  });

  it('lets a different account through', async () => {
    m.auditFindMany.mockResolvedValue([priorReminder('someone-else')]);

    await expect(
      PlatformRemindersService.sendMfaReminder(USER_ID, SUPERADMIN),
    ).resolves.toMatchObject({ success: true });
  });

  it('does not count an attempt the queue refused', async () => {
    // A refused enqueue never reached the account, so it must not block the
    // retry that would.
    m.auditFindMany.mockResolvedValue([
      priorReminder(USER_ID, 'enqueue_failed'),
    ]);

    await expect(
      PlatformRemindersService.sendMfaReminder(USER_ID, SUPERADMIN),
    ).resolves.toMatchObject({ success: true });
  });

  it('reads one indexed window instead of filtering the target in SQL', async () => {
    await PlatformRemindersService.sendMfaReminder(USER_ID, SUPERADMIN);

    const [args] = m.auditFindMany.mock.calls[0];
    expect(args.where.action).toBe('MFA_REMINDER_REQUESTED');
    expect(args.where.createdAt.gte).toBeInstanceOf(Date);
    expect(
      Date.now() - args.where.createdAt.gte.getTime(),
    ).toBeGreaterThanOrEqual(DAY_MS - 5000);
    // Only the JSON is selected: `action` and `createdAt` are indexed, a JSON
    // path is not, and this query shape is what keeps the read bounded.
    expect(args.select).toEqual({ details: true });
    expect(Object.keys(args.where).sort()).toEqual(['action', 'createdAt']);
  });

  it('is checked after the status guards, so 409 beats 429', async () => {
    m.userFindFirst.mockResolvedValue({ ...UNVERIFIED, mfaEnabled: true });
    m.auditFindMany.mockResolvedValue([priorReminder(USER_ID)]);

    await expect(
      PlatformRemindersService.sendMfaReminder(USER_ID, SUPERADMIN),
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(m.auditFindMany).not.toHaveBeenCalled();
  });
});

describe('every attempt is recorded in the audit trail', () => {
  it('records the actor, the target and the outcome - and nothing else', async () => {
    await PlatformRemindersService.resendVerificationEmail(USER_ID, SUPERADMIN);

    expect(m.auditCreate).toHaveBeenCalledTimes(1);
    const { data } = m.auditCreate.mock.calls[0][0];
    // `userId` is the actor, which is what that column has always meant.
    expect(data.userId).toBe('sa-1');
    expect(data.action).toBe('VERIFICATION_RESEND_REQUESTED');
    expect(data.details).toEqual({ targetUserId: USER_ID, outcome: 'queued' });

    // The row is read by operators: nothing that authenticates belongs in it.
    const serialised = JSON.stringify(data);
    expect(serialised).not.toContain(RAW_TOKEN);
    expect(serialised).not.toContain(EMAIL);
    expect(serialised).not.toContain('/auth/verify-email');
  });

  it('names the operation, never a delivery', async () => {
    await PlatformRemindersService.sendMfaReminder(USER_ID, SUPERADMIN);

    const { data } = m.auditCreate.mock.calls[0][0];
    expect(data.action).toBe('MFA_REMINDER_REQUESTED');
    expect(data.action).not.toMatch(/SENT|DELIVERED/);
  });

  it('records the failure outcome when the queue refused the job', async () => {
    m.enqueue.mockResolvedValue({ status: 'enqueue_failed', jobId: null });

    await expect(
      PlatformRemindersService.resendVerificationEmail(USER_ID, SUPERADMIN),
    ).rejects.toMatchObject({ statusCode: 503 });

    const { data } = m.auditCreate.mock.calls[0][0];
    expect(data.details.outcome).toBe('enqueue_failed');
    // Still revoked: the audit row and the cleanup are independent.
    expect(m.tokenDeleteMany).toHaveBeenCalledTimes(1);
  });

  it('writes after the enqueue, so the outcome it records is the real one', async () => {
    await PlatformRemindersService.sendMfaReminder(USER_ID, SUPERADMIN);

    expect(m.enqueue.mock.invocationCallOrder[0]).toBeLessThan(
      m.auditCreate.mock.invocationCallOrder[0],
    );
  });

  it('carries a null actor id when the caller supplied only roles', async () => {
    await PlatformRemindersService.sendMfaReminder(USER_ID, ['SUPERADMIN']);

    const { data } = m.auditCreate.mock.calls[0][0];
    expect(data.userId).toBeNull();
  });

  it('records nothing when a guard refused the request', async () => {
    m.userFindFirst.mockResolvedValue(null);

    await expect(
      PlatformRemindersService.sendMfaReminder(USER_ID, SUPERADMIN),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(m.auditCreate).not.toHaveBeenCalled();
  });
});
