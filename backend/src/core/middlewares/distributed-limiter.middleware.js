import crypto from 'node:crypto';
import rateLimit from 'express-rate-limit';
import RedisStore from 'rate-limit-redis';
import { redisConnection } from '../../queues/connection.js';
import { config } from '../config/index.js';
import { clientKey } from '../utils/client-identity.js';
import { logger } from '../utils/logger.js';
import { sendRateLimitedResponse } from './rate-limit.middleware.js';

/**
 * Distributed Rate Limiter with Local Fallback.
 *
 * Callers choose a window, a limit and a **store prefix**: a rejection always
 * answers the shared Stage 2 rate-limit envelope via `sendRateLimitedResponse`,
 * so the distributed and in-process limiters cannot drift apart.
 *
 * The prefix is required rather than defaulted. `rate-limit-redis` falls back to
 * `"rl:"` when none is given, and this module's key generator is
 * `sha256(clientKey(req))` for every caller - the same string `globalApiLimiter`
 * produces. Two limiters built without a prefix therefore share one Redis key
 * and one counter: the 10/hour client budget and the 2000/15 min global budget
 * would read and write the same number, so any client that made ten ordinary
 * API calls would be refused a password reset. The in-memory store hides this
 * completely, because each limiter gets its own instance there - it is a
 * production-only collision.
 */
export const createRateLimiter = (windowMs, max, prefix) => {
  if (!prefix) {
    throw new Error(
      'createRateLimiter requires a store prefix: without one, limiters that ' +
        'share a key generator share a single Redis counter in production.',
    );
  }

  const limiterOptions = {
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: async (req, res) => {
      const ip = await clientKey(req, res);
      return crypto.createHash('sha256').update(String(ip)).digest('hex');
    },
    handler: (req, res, _next, options) => {
      logger.warn(
        `Rate limit exceeded for IP: ${req.ip} on ${req.originalUrl}`,
      );
      sendRateLimitedResponse(req, res, options);
    },
  };

  if (config.redis.required) {
    limiterOptions.store = new RedisStore({
      // @ts-expect-error
      sendCommand: (...args) => redisConnection.call(...args),
      prefix: `rl:${prefix}:`,
    });
  } else {
    logger.info('Redis unavailable, using memory-based rate limiting');
  }

  return rateLimit(limiterOptions);
};

// Common Limiters
export const globalApiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 2000,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => {
    const url = req.originalUrl || req.url || '';
    return url.includes('/auth/session-status') || url.includes('/auth/test/');
  },
  keyGenerator: async (req, res) => {
    const ip = await clientKey(req, res);
    return crypto.createHash('sha256').update(String(ip)).digest('hex');
  },
  handler: (req, res, _next, options) => {
    logger.warn(`Rate limit exceeded for IP: ${req.ip} on ${req.originalUrl}`);
    sendRateLimitedResponse(req, res, options);
  },
  store: config.redis.required
    ? new RedisStore({
        sendCommand: (...args) => redisConnection.call(...args),
      })
    : undefined,
});
/**
 * Per-client budget for the password-reset pair: 10 requests per hour, keyed on
 * `clientKey` - the signed, verified client address, never the account or the
 * token.
 *
 * This is the ceiling the resource partitions cannot provide on their own. The
 * account bucket on `/forgot-password` and the token bucket on
 * `/reset-password` bound what one *victim* can be made to receive; they say
 * nothing about how many different resources one caller may touch. Ten per hour
 * is the value already documented for this purpose (`authActionLimiter`'s own
 * `createRateLimiter(...)` call, and the unmounted 10/hour precedent the Turn
 * 319 design cites); no new number is introduced.
 *
 * Mounted on exactly two routes - see `auth.routes.js`. C2 (adding an account
 * dimension to `authLimiter`) stays deferred, so login keeps its address-only
 * budget and no new account-lockout risk is introduced.
 */
export const authActionLimiter = createRateLimiter(
  60 * 60 * 1000,
  10,
  'auth-action',
);

/**
 * Per-client budget for the class-import upload: ten per fifteen minutes, the
 * value `api_contracts.md` § 4 publishes for `importLimiter`.
 *
 * Built with `createRateLimiter` — the factory the contract names — under its own
 * `import` prefix. The prefix is not cosmetic here: `authLimiter` carries the
 * identical window and ceiling (15 min / 10) and this module's key generator is
 * `sha256(clientKey(req))` for every caller, so without it ten uploads would
 * spend the login budget and refuse a legitimate sign-in.
 */
export const importLimiter = createRateLimiter(15 * 60 * 1000, 10, 'import');
