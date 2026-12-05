import { Worker } from 'bullmq';
import { EmailService } from '../../core/utils/email.service.js';
import { logger } from '../../core/utils/logger.js';
import { isRedisAvailable, redisConnection } from '../connection.js';

const QUEUE_NAME = 'notificationQueue';

/**
 * The worker starts when Redis is ready, not when the process starts.
 *
 * `initNotificationWorker` used to read `isRedisAvailable` once, at boot, and
 * give up if it was false - so a process that started before Redis was reachable
 * never processed anything again, and every queued job waited for a restart.
 * That is the failure the log showed 555 times. The connection itself was never
 * the problem: `retryStrategy` in `connection.js` retries forever, which is why
 * the client recovers on its own.
 *
 * Three module-level facts keep this correct:
 *
 * - `notificationWorker` - at most one worker, ever. Each `new Worker` makes
 *   BullMQ `duplicate()` the shared client for its blocking reads (bullmq
 *   5.78, `worker.js:119-128`), so a second worker is a second Redis
 *   connection, not a harmless duplicate.
 * - `listeningForReady` - the `ready` listener is attached once, however many
 *   times initialisation is asked for.
 * - `stopped` - set by `closeNotificationWorker`, so a `ready` that arrives
 *   during shutdown cannot build a worker the process is about to lose.
 */
let notificationWorker = null;
let listeningForReady = false;
let stopped = false;

/** A failure that means "Redis is unreachable", not "this job went wrong". */
const CONNECTION_FAILURE =
  /ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EPIPE|ECONNABORTED|Socket closed|Connection is closed/i;

/**
 * Whether the current connection-failure episode has already been reported.
 *
 * One line per outage instead of one per retry: the retry loop cannot say
 * anything new, and a six-minute outage produced 402 identical `error` lines
 * before this existed. Reset by the worker's own `ready`, which it emits on
 * every reconnect.
 */
let connectionFailureReported = false;

/**
 * One job. Throws on a delivery failure so BullMQ records the failure and
 * applies the job's retry policy.
 */
async function processNotification(job) {
  const { name, data } = job;
  logger.info(`Processing Notification Job: ${name} (${job.id})`);

  try {
    switch (name) {
      case 'email:new-login':
        await EmailService.sendNewLoginAlert(
          data.to,
          data.deviceInfo,
          data.userId,
        );
        break;
      case 'email:mfa-alert':
        await EmailService.sendMfaAlert(data.to, data.enabled, data.userId);
        break;
      case 'email:mfa-reminder':
        // `data.to` and `data.userId` only. A reminder carries no token, so
        // there is nothing else for it to carry.
        await EmailService.sendMfaReminder(data.to, data.userId);
        break;
      case 'email:verification':
        await EmailService.sendVerificationEmail(data.to, data.link);
        break;
      case 'email:password-reset':
        await EmailService.sendPasswordResetEmail(data.to, data.link);
        break;
      case 'email:invitation':
        await EmailService.sendTeamInvitation(
          data.to,
          data.roleName,
          data.link,
          data.userId,
        );
        break;
      default:
        logger.warn(`[WORKER] Unknown job type: ${name}`);
    }
  } catch (err) {
    logger.error(`[WORKER] Job ${job.id} failed: ${err.message}`);
    throw err;
  }
}

/** Builds the worker if it can, and returns it; otherwise null. Idempotent. */
const startNotificationWorker = () => {
  if (stopped || notificationWorker || !isRedisAvailable) return null;

  try {
    const worker = new Worker(QUEUE_NAME, processNotification, {
      // The shared client. BullMQ marks a supplied instance `shared` for the
      // command connection (`queue-base.js:38`), so closing this worker never
      // disconnects it, and duplicates it for the blocking one.
      connection: redisConnection,
    });

    worker.on('completed', (job) => {
      logger.info(`[WORKER] Job ${job.id} has completed!`);
    });

    worker.on('failed', (job, err) => {
      logger.error(`[WORKER] Job ${job.id} has failed with ${err.message}`);
    });

    // Without a listener the process does not crash - `QueueBase.emit` catches
    // the unhandled event and falls back to `console.error` (`queue-base.js:89`)
    // - but the error leaves the structured log entirely: no timestamp, no
    // service field, nothing an operator can search. With a listener, the same
    // error is a log record instead.
    //
    // A connection failure is reported **once per episode**. While Redis is
    // unreachable the blocking connection retries every second or two, and
    // logging each attempt put 402 error lines in a six-minute outage - which
    // buries everything else and reads like a storm rather than the one fact it
    // carries. `ready` re-arms it, so the next outage is reported again.
    worker.on('error', (error) => {
      if (CONNECTION_FAILURE.test(error.message)) {
        if (connectionFailureReported) return;
        connectionFailureReported = true;
        logger.error(
          `[WORKER] Cannot reach Redis: ${error.message}. Still retrying.`,
        );
        return;
      }

      logger.error(`[WORKER] Worker error: ${error.message}`);
    });

    worker.on('ready', () => {
      // A working connection ends the episode: a later outage is new information
      // and worth a line of its own.
      connectionFailureReported = false;
    });

    notificationWorker = worker;
    logger.info('[WORKER] Notification worker started');
    return worker;
  } catch (error) {
    // Constructing a worker must never take the process down. Both call sites
    // are unguarded by the caller - one runs inside the `app.listen` callback,
    // the other inside an EventEmitter listener - so a throw here would surface
    // as an uncaughtException and the shutdown handler would exit the process
    // instead of leaving it degraded with the rest of the API still serving.
    //
    // Returning null leaves the `ready` listener attached, so the next time
    // Redis announces itself the attempt is repeated. No timer, no extra state.
    logger.error('[WORKER] Could not create the notification worker', {
      error,
    });
    return null;
  }
};

/**
 * Starts the worker now if Redis is ready, otherwise as soon as it becomes ready.
 *
 * Registers the listener rather than polling: `isRedisAvailable` is a live
 * binding, so `startNotificationWorker` sees the new value whenever it runs.
 *
 * @returns {import('bullmq').Worker|null} the worker, or null while waiting
 */
export const initNotificationWorker = () => {
  if (stopped) return null;

  const worker = startNotificationWorker();
  if (worker) return worker;

  if (!listeningForReady) {
    listeningForReady = true;
    // `on`, not `once`: a reconnect fires `ready` again. The guard inside
    // `startNotificationWorker` is what keeps that to a single worker.
    redisConnection.on('ready', startNotificationWorker);
  }

  logger.info(
    '[QUEUES] Redis is not ready yet; the notification worker will start when it is.',
  );
  return null;
};

/**
 * Stops the worker and detaches the listener that would otherwise rebuild it.
 *
 * `close()` waits for the job in flight instead of abandoning it, so a
 * deployment does not cut a send in half. The listener is removed because
 * shutdown is terminal: a `ready` arriving afterwards must not create a worker
 * whose connection is about to be closed.
 */
export const closeNotificationWorker = async () => {
  stopped = true;
  redisConnection.removeListener('ready', startNotificationWorker);
  listeningForReady = false;

  const worker = notificationWorker;
  notificationWorker = null;
  if (!worker) return;

  await worker.close();
  logger.info('[WORKER] Notification worker stopped');
};
