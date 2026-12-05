import Redis from 'ioredis';
import { logger } from '../utils/logger.js';
import { config } from './index.js';

/**
 * Shared Redis client for rate limiting, the MFA challenge store and health
 * checks.
 *
 * Lifecycle policy (single-instance dev and multi-instance production):
 * - config.redis.enabled=false  → no client is ever created; callers see null.
 * - config.redis.enabled=true   → the client retries forever with capped
 *   backoff, so a Redis outage or slow start never becomes a terminal state.
 *   Callers fail closed while the client is not 'ready' (MFA challenge store
 *   returns/denies 503; readiness reports 503 degraded); nothing falls back to
 *   in-memory substitutes silently.
 * - config.redis.required=true  → readiness additionally reports
 *   { redis: 'unavailable' } via isRedisAvailable() and /health returns 503
 *   until Redis recovers; liveness stays independent of Redis. It is also what
 *   makes the rate limiters build Redis-backed stores from boot instead of
 *   falling back to memory, so production never depends on the client happening
 *   to be `ready` at import time (see `createStore` in
 *   `core/middlewares/rate-limit.middleware.js`).
 */

let redisClient = null;

const MAX_BACKOFF_MS = 5000;

/**
 * Whether a connection error is a credentials problem rather than an outage.
 *
 * `NOAUTH` and `WRONGPASS` (and ioredis's wording for a server that requires a
 * password none was supplied for) fail identically on every attempt: the retry
 * loop cannot fix them, only an environment change can. Retrying is still the
 * right behaviour - a corrected `REDIS_URL` takes effect without a restart, and
 * `retryStrategy` must never return null - but logging one line per attempt
 * buries every other message within seconds, which is how a missing password in
 * `REDIS_URL` looks like a mysterious flood instead of a one-line problem.
 */
const REDIS_AUTH_FAILURE =
  /NOAUTH|WRONGPASS|invalid username-password|without any password configured/i;

/** Reported once per failure episode, reset by a successful `ready`. */
let authFailureReported = false;

/**
 * Whether an error says "the server is not reachable" rather than "one command
 * failed".
 *
 * A Redis outage produces one of these every retry - the strategy is capped at
 * five seconds, so roughly one per second across the client's attempts. Logging
 * each attempt is the same flood the credential case already avoids: measured at
 * 32 lines in a 35-second outage, which crowds out everything else the process
 * has to say. The retry loop cannot report anything the first line did not.
 */
const CONNECTION_FAILURE =
  /ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EPIPE|ECONNABORTED|Socket closed|Connection is closed/i;

/** Reported once per outage, reset by the same `ready`. */
let connectionFailureReported = false;

export function getRedisClient() {
  if (redisClient) return redisClient;

  if (!config.redis.enabled) return null;

  const redisUrl =
    config.redis.url ||
    `redis://${config.redis.password ? `:${encodeURIComponent(config.redis.password)}@` : ''}${config.redis.host}:${config.redis.port}`;

  try {
    redisClient = new Redis(redisUrl, {
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
      // Connect eagerly (not lazyConnect) so recovery and readiness state
      // track the real server from process start. retryStrategy never
      // returns null: a failed/lost connection keeps retrying with capped
      // backoff for the process lifetime instead of entering ioredis's
      // terminal 'end' state, which was previously unrecoverable without a
      // process restart.
      retryStrategy: (times) =>
        Math.min(times === 1 ? 0 : times * 50, MAX_BACKOFF_MS),
    });

    redisClient.on('error', (err) => {
      // Rate limiting, MFA challenges and readiness handle unavailability
      // through isRedisAvailable(); log without claiming a memory fallback.
      if (REDIS_AUTH_FAILURE.test(err.message)) {
        if (authFailureReported) return;
        authFailureReported = true;
        logger.error(
          '[Redis] Authentication failed: the server requires a password that ' +
            'REDIS_URL does not carry. Put it in the URL ' +
            '(redis://:password@host:6379) - a separate REDIS_PASSWORD is ' +
            'ignored while REDIS_URL is set. Still retrying.',
        );
        return;
      }

      if (CONNECTION_FAILURE.test(err.message)) {
        if (connectionFailureReported) return;
        connectionFailureReported = true;
        logger.warn(`[Redis] Unreachable: ${err.message}. Still retrying.`);
        return;
      }

      logger.warn(`[Redis] Connection error: ${err.message}`);
    });

    redisClient.on('connect', () => {
      logger.info('[Redis] Connected successfully');
    });

    redisClient.on('ready', () => {
      // A working connection ends both episodes: if either breaks again, that is
      // new information and is worth reporting again.
      authFailureReported = false;
      connectionFailureReported = false;
      logger.info('[Redis] Ready (rate limiting, MFA challenges, health)');
    });

    redisClient.on('end', () => {
      // Terminal state must never be reached while retryStrategy keeps
      // returning a delay; if it ever is, recreate the client so callers
      // holding the singleton do not hold a dead object forever.
      logger.error('[Redis] Connection ended unexpectedly');
      redisClient = null;
    });

    return redisClient;
  } catch (err) {
    logger.error(`[Redis] Initialization failed: ${err.message}`);
    return null;
  }
}

export function isRedisAvailable() {
  return redisClient !== null && redisClient.status === 'ready';
}

export async function closeRedisClient() {
  if (!redisClient) return;
  // Intentional shutdown must not look like an unexpected terminal state.
  redisClient.removeAllListeners('end');
  await redisClient.quit().catch(() => redisClient.disconnect());
  redisClient = null;
}
