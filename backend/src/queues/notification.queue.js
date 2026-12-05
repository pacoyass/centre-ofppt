import { Queue } from 'bullmq';
import { EmailService } from '../core/utils/email.service.js';
import { logger } from '../core/utils/logger.js';
import { isRedisAvailable, redisConnection } from './connection.js';

let notificationQueue = null;

/**
 * The queue, built on first use and reused afterwards; null when it cannot be.
 *
 * Null is the single answer for "no queue": Redis not ready, or construction
 * failed. Callers already branch on null - `enqueueReminderNotification`
 * reports `unavailable`, `addNotificationJob` takes the offline branch - so a
 * construction failure needs no separate path. It must not throw: the reminder
 * route calls `isNotificationQueueReady()` straight from a request, and a throw
 * there becomes a 500 for an operator who only asked for a reminder.
 *
 * Nothing is cached on failure, so the next call tries again.
 */
const getQueue = () => {
  if (!isRedisAvailable) return null;
  if (notificationQueue) return notificationQueue;

  try {
    const queue = new Queue('notificationQueue', {
      connection: redisConnection,
    });

    // Without a listener the process does not crash - `QueueBase.emit` catches
    // the unhandled event and falls back to `console.error`
    // (`queue-base.js:89`) - but the error leaves the structured log entirely.
    queue.on('error', (error) => {
      logger.error(`[Queue] Queue error: ${error.message}`);
    });

    notificationQueue = queue;
    return notificationQueue;
  } catch (error) {
    logger.error('[Queue] Could not create the notification queue', { error });
    return null;
  }
};

/**
 * Retry policy for every notification job, and how long its record is kept.
 *
 * Shared by both senders so the two cannot drift into different retry
 * behaviour. `attempts`/`backoff` are unchanged from the inline literal
 * `addNotificationJob` used before this constant existed.
 *
 * **Retention is not optional.** BullMQ keeps completed and failed jobs unless
 * told otherwise, and nothing here was telling it: every send left its `data`
 * behind for the lifetime of the Redis instance. For `email:verification` and
 * `email:password-reset` that payload is `{ to, link }` - a link carrying a
 * live token - so the queue accumulated usable credentials alongside the
 * counters it shares the instance with.
 *
 * The link duplicates a token that also lives in Postgres, which stays the
 * system of record for it; Redis is not where it should linger.
 *
 * - completed: an hour, capped at 1000. The record only says a send was queued
 *   and attempted - enough for an operator to see it, not worth keeping.
 * - failed: a day, capped at 5000. That one is evidence: it is the only record
 *   of a job that exhausted its attempts.
 */
const JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5000 },
  removeOnComplete: { age: 3600, count: 1000 },
  removeOnFail: { age: 86400, count: 5000 },
};

/**
 * True when `addNotificationJob` would hand this job to the queue rather than
 * take the offline branch that sends over SMTP inline.
 *
 * A **preflight check, not a guarantee**. It reads the same condition
 * `getQueue()` reads - `isRedisAvailable` is a live binding, not a boot
 * snapshot - so it cannot disagree with the branch the next send takes. It says
 * nothing about whether `queue.add` will succeed: Redis can still be lost
 * between this call and the add, and `addNotificationJob` swallows that failure.
 * A caller that must not email a member unless the send is queued checks this
 * first and refuses when it is false; a caller that reports the outcome must
 * report "queued" or "requested", never "sent" or "delivered".
 *
 * Only the queued branch is retryable and observable. The inline branch is the
 * one to avoid: it reaches SMTP directly, from a request.
 */
export const isNotificationQueueReady = () => getQueue() !== null;

/**
 * Queues a reminder notification and reports what actually happened.
 *
 * `addNotificationJob` answers `undefined` in all three cases - queued, Redis
 * missing (where it sends over SMTP from the request), or rejected by the queue -
 * so its caller cannot record an outcome it was never told. A reminder must not
 * take the inline branch at all, and its caller must know whether anything was
 * queued, so this entry point reports the result:
 *
 * - `{ status: 'unavailable', jobId: null }` - the queue is not ready. Nothing
 *   was queued and nothing was sent; the caller should refuse the request.
 * - `{ status: 'queued', jobId }` - `queue.add` resolved. `jobId` is the id
 *   BullMQ returned, or `null` when it returned none. A missing id is **not** a
 *   failed enqueue, and no id is ever invented.
 * - `{ status: 'enqueue_failed', jobId: null }` - `queue.add` rejected.
 *
 * It never calls `sendDirectly`, so a reminder cannot reach SMTP from inside a
 * request. `queued` is not `delivered`: the job can still fail in the worker.
 *
 * The readiness gate is `getQueue()`, the same condition
 * `isNotificationQueueReady()` reports, read once here so the queue that is
 * checked is the queue that receives the job.
 *
 * @param {string} type job type, e.g. `email:verification`
 * @param {object} payload job payload; never logged
 * @returns {Promise<{status: 'queued'|'unavailable'|'enqueue_failed', jobId: string|null}>}
 */
export const enqueueReminderNotification = async (type, payload) => {
  const queue = getQueue();
  if (!queue) return { status: 'unavailable', jobId: null };

  try {
    const job = await queue.add(type, payload, JOB_OPTIONS);
    return { status: 'queued', jobId: job?.id ?? null };
  } catch (err) {
    // The job type and the error message only. A reminder payload carries the
    // recipient's address and the link's token, and neither belongs in a log.
    logger.error(`[Queue] Reminder enqueue failed: ${type}`, {
      message: err.message,
    });
    return { status: 'enqueue_failed', jobId: null };
  }
};

export const addNotificationJob = async (type, payload) => {
  try {
    const queue = getQueue();
    if (!queue) {
      logger.info(`[OFFLINE MODE] Skipping Queue, sending directly: ${type}`);
      await sendDirectly(type, payload);
      return;
    }

    await queue.add(type, payload, JOB_OPTIONS);
    logger.info(`Notification Job Added: ${type}`);
  } catch (err) {
    logger.error(`Failed to add notification job: ${err.message}`);
  }
};

async function sendDirectly(type, payload) {
  try {
    switch (type) {
      case 'email:new-login':
        await EmailService.sendNewLoginAlert(
          payload.to,
          payload.deviceInfo,
          payload.userId,
        );
        break;
      case 'email:mfa-alert':
        await EmailService.sendMfaAlert(
          payload.to,
          payload.enabled,
          payload.userId,
        );
        break;
      case 'email:verification':
        await EmailService.sendVerificationEmail(payload.to, payload.link);
        break;
      case 'email:password-reset':
        await EmailService.sendPasswordResetEmail(payload.to, payload.link);
        break;
      case 'email:invitation':
        await EmailService.sendTeamInvitation(
          payload.to,
          payload.roleName,
          payload.link,
          payload.userId,
        );
        break;
      default:
        logger.warn(`[DIRECT] Unknown type: ${type}`);
    }
  } catch (err) {
    logger.error(`[DIRECT] Failed to send ${type}: ${err.message}`);
  }
}
