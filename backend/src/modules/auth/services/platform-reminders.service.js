import { config } from '../../../core/config/index.js';
import prisma from '../../../core/config/prisma.js';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../../core/errors/errors.js';
import { toRoleNames } from '../../../core/security/roles.js';
import {
  AuditAction,
  AuditService,
} from '../../../core/utils/audit.service.js';
import { logger } from '../../../core/utils/logger.js';
import { TokenService } from '../../../core/utils/token.service.js';
import {
  enqueueReminderNotification,
  isNotificationQueueReady,
} from '../../../queues/notification.queue.js';

/**
 * Administrative reminders a SUPERADMIN sends to an account holder.
 *
 * ## What this service can and cannot promise
 *
 * It can promise that a job was **accepted by the queue**. It cannot promise
 * that an email was sent, or delivered: the queue worker performs the send, and
 * a `queued` result says nothing about what happened after the job was accepted.
 * Every message it returns therefore says "queued for delivery", never "sent".
 *
 * ## Why it refuses when the queue is down, instead of trying anyway
 *
 * `addNotificationJob` has an offline branch that sends over SMTP from inside
 * the request. A reminder must never take that branch: it would turn an
 * HTTP handler into a mail sender and report success for a send nobody recorded.
 * So this service checks `isNotificationQueueReady()` before it does anything
 * with a side effect and fails closed with 503, and it only ever calls
 * `enqueueReminderNotification`, which has no SMTP path at all.
 *
 * Readiness can change between that check and the enqueue, which is why the
 * enqueue's own result is handled too: `unavailable` and `enqueue_failed` mean
 * nothing was queued, and a verification token minted for that attempt is
 * revoked again rather than left behind.
 *
 * ## What it deliberately does not do
 *
 * No cooldown and no audit event: both are deferred and belong to their own
 * change. Nothing here reports a count of recipients, and no method accepts a
 * batch - one call reminds one account.
 */

/** The job type the worker already consumes for email verification. */
const VERIFICATION_JOB = 'email:verification';

/** The reminder job type, consumed by the notification worker. */
const MFA_REMINDER_JOB = 'email:mfa-reminder';

const QUEUE_DOWN_MESSAGE =
  'Notifications are temporarily unavailable, so no reminder was queued. Please try again shortly.';

/**
 * Reminders are a SUPERADMIN operation.
 *
 * Fails closed on an absent or unrecognised actor: `toRoleNames(undefined)` is
 * an empty list, which is not a superadmin.
 */
function assertSuperadmin(actor) {
  const roles = toRoleNames(actor);
  if (!roles.includes('SUPERADMIN')) {
    throw new ForbiddenError('Only a superadmin can send account reminders');
  }
}

/**
 * The preflight. Runs before any token is created or any other write, so a
 * request that cannot be queued leaves no trace to clean up.
 */
function assertQueueReady() {
  if (!isNotificationQueueReady()) {
    throw new AppError(QUEUE_DOWN_MESSAGE, 503);
  }
}

/**
 * The account a reminder may be sent to, after authorization and readiness.
 *
 * Soft-deleted accounts are excluded the same way every user list and count
 * excludes them, so a deleted account answers 404 rather than being reminded.
 * A suspended account (`isActive: false`) answers 409: it cannot sign in to act
 * on the reminder, and mailing it would be noise.
 *
 * Note that an account awaiting email verification is **active** here: both
 * paths that create accounts (`invitation.service.js`, `academic student
 * provisioning`) set `isActive: true` at creation, and `verifyEmail` sets it
 * again. So the suspended guard does not hide the unverified accounts this
 * service exists to remind.
 */
async function loadReminderTarget(userId) {
  const target = await prisma.user.findFirst({
    where: { id: userId, deletedAt: null },
    select: {
      id: true,
      email: true,
      isActive: true,
      emailVerified: true,
      mfaEnabled: true,
    },
  });

  if (!target) {
    throw new NotFoundError(`User '${userId}' not found`);
  }

  if (!target.isActive) {
    throw new ConflictError('That account is suspended');
  }

  return target;
}

/**
 * Revokes exactly the token this call minted.
 *
 * The criterion is the token's own hash plus its flow (`GENERAL`), never
 * `deleteMany({ userId })`: the same table holds the account's `MFA_RECOVERY`
 * token, and the verification flow has no authority over it.
 *
 * A failure here is logged and swallowed rather than replacing the 503. The raw
 * token was never handed to anyone - the enqueue that would have delivered it
 * failed - so a row that survives is unusable; reporting the enqueue failure is
 * more useful than reporting the cleanup.
 */
async function revokeVerificationToken(rawToken) {
  try {
    await prisma.verificationToken.deleteMany({
      where: { token: TokenService.hashToken(rawToken), action: 'GENERAL' },
    });
  } catch (error) {
    // No token, no link, no address: only the fact and the driver's message.
    logger.error('[Reminders] Failed to revoke an unqueued token', {
      message: error.message,
    });
  }
}

/** One reminder per account per operation per day. */
const REMINDER_COOLDOWN_MS = 24 * 60 * 60 * 1000;

const COOLDOWN_MESSAGE =
  'That account was already sent this reminder in the last 24 hours.';

/**
 * Refuses a reminder this account already received recently.
 *
 * The cooldown is read from the audit trail rather than from a column of its
 * own, which is what keeps this change migration-free. `audit_logs` has no
 * target column and no index on a JSON path, so the query deliberately does not
 * try to filter the target in SQL: it takes the **24-hour window** for this one
 * action - both `action` and `createdAt` are indexed - and matches the target in
 * memory. Per account per day the window holds a handful of rows, and the bound
 * does not grow with the table.
 *
 * Only rows whose outcome was `queued` count. A reminder the queue refused
 * never reached the account, so it must not block the retry that would.
 *
 * A read failure is not caught: without the window there is no cooldown, and
 * proceeding on a guess would remove the only control this feature has.
 *
 * @param {string} targetUserId
 * @param {string} action the audit action for this operation
 */
async function assertNotOnCooldown(targetUserId, action) {
  const since = new Date(Date.now() - REMINDER_COOLDOWN_MS);

  const recent = await prisma.auditLog.findMany({
    where: { action, createdAt: { gte: since } },
    select: { details: true },
  });

  const alreadyQueued = recent.some(
    (row) =>
      row.details?.targetUserId === targetUserId &&
      row.details?.outcome === 'queued',
  );

  if (alreadyQueued) {
    throw new AppError(COOLDOWN_MESSAGE, 429);
  }
}

/**
 * Records one reminder attempt, whatever came of it.
 *
 * `userId` is the **actor** - the column has always meant "who did this" - and
 * the account that was reminded travels in `details.targetUserId`. Nothing else
 * travels: no token, no verification link and no address, because an audit row
 * is read by operators and is not a place for anything that authenticates.
 *
 * Written **after** the enqueue so the recorded outcome is the real one. The
 * write is not `strict`: a throw here would surface as a 500 for a reminder that
 * is already queued, and the operator's natural response - retry - would send
 * the second mail this cooldown exists to prevent. The cost of that choice is
 * stated in the report: if the audit write is swallowed, the next attempt is not
 * blocked by it.
 *
 * @param {object} actor the authenticated caller
 * @param {string} targetUserId the account the reminder was about
 * @param {string} action the audit action for this operation
 * @param {string} outcome the enqueue status
 */
async function recordReminder(actor, targetUserId, action, outcome) {
  await AuditService.log({
    userId: actor?.userId ?? null,
    action,
    details: { targetUserId, outcome },
  });
}

export class PlatformRemindersService {
  /**
   * Re-issues an email-verification link and queues it.
   *
   * The token is created only after both guards have passed, and is revoked
   * again if the queue does not accept the job.
   *
   * @param {string} userId the account to remind
   * @param {object} actor the authenticated caller (roles are read from it)
   * @returns {Promise<{success: true, message: string}>} queue acceptance only
   */
  static async resendVerificationEmail(userId, actor) {
    assertSuperadmin(actor);
    assertQueueReady();

    const target = await loadReminderTarget(userId);

    if (target.emailVerified) {
      throw new ConflictError('That email address is already verified');
    }

    await assertNotOnCooldown(
      target.id,
      AuditAction.VERIFICATION_RESEND_REQUESTED,
    );

    const { token } = await TokenService.createVerificationToken(target.id);
    const link = `${config.appUrl}/auth/verify-email?token=${encodeURIComponent(token)}`;

    const outcome = await enqueueReminderNotification(VERIFICATION_JOB, {
      to: target.email,
      link,
    });

    await recordReminder(
      actor,
      target.id,
      AuditAction.VERIFICATION_RESEND_REQUESTED,
      outcome.status,
    );

    if (outcome.status === 'queued') {
      return {
        success: true,
        message: 'Verification email queued for delivery.',
      };
    }

    // `unavailable`: Redis went away between the preflight and the enqueue.
    // `enqueue_failed`: the queue refused the job. Any other status is treated
    // the same way, because only `queued` is evidence that something was
    // accepted.
    if (
      outcome.status !== 'unavailable' &&
      outcome.status !== 'enqueue_failed'
    ) {
      logger.error('[Reminders] Unexpected enqueue status', {
        status: outcome.status,
      });
    }

    await revokeVerificationToken(token);
    throw new AppError(QUEUE_DOWN_MESSAGE, 503);
  }

  /**
   * Reminds an account holder to turn on two-factor authentication.
   *
   * No token of any kind is created: this is a reminder, not a recovery, and it
   * carries no secret and no link that authenticates anything.
   *
   * @param {string} userId the account to remind
   * @param {object} actor the authenticated caller (roles are read from it)
   * @returns {Promise<{success: true, message: string}>} queue acceptance only
   */
  static async sendMfaReminder(userId, actor) {
    assertSuperadmin(actor);
    assertQueueReady();

    const target = await loadReminderTarget(userId);

    if (target.mfaEnabled) {
      throw new ConflictError(
        'That account already has two-factor authentication enabled',
      );
    }

    await assertNotOnCooldown(target.id, AuditAction.MFA_REMINDER_REQUESTED);

    const outcome = await enqueueReminderNotification(MFA_REMINDER_JOB, {
      to: target.email,
      userId: target.id,
    });

    await recordReminder(
      actor,
      target.id,
      AuditAction.MFA_REMINDER_REQUESTED,
      outcome.status,
    );

    if (outcome.status === 'queued') {
      return {
        success: true,
        message: 'Two-factor reminder queued for delivery.',
      };
    }

    if (
      outcome.status !== 'unavailable' &&
      outcome.status !== 'enqueue_failed'
    ) {
      logger.error('[Reminders] Unexpected enqueue status', {
        status: outcome.status,
      });
    }

    // Nothing was created for this operation, so there is nothing to revoke.
    throw new AppError(QUEUE_DOWN_MESSAGE, 503);
  }
}
