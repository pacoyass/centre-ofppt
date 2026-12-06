import crypto from 'node:crypto';
import rateLimit from 'express-rate-limit';
import RedisStore from 'rate-limit-redis';
import { config } from '../config/index.js';
import { DEVELOPMENT_RATE_LIMIT_KEY_SECRET } from '../config/rate-limit-key-secret.js';
import { getRedisClient, isRedisAvailable } from '../config/redis.js';
import { clientKey } from '../utils/client-identity.js';
import { logger } from '../utils/logger.js';
import {
  deriveForgotPasswordRateLimitKey,
  deriveInvitationRateLimitKey,
  derivePasswordResetTokenRateLimitKey,
  deriveScopedKey,
} from '../utils/rate-limit-key.js';

/**
 * Re-exported so a limiter outside `core/` can reach every primitive it needs
 * from one module: a store, an address bucket, and the generic scoped-key
 * derivation. The import above is what keeps this a re-export rather than a
 * second copy — the derivation lives in `utils/rate-limit-key.js` and nowhere
 * else.
 */
export { deriveScopedKey };

/**
 * Creates a rate limiter store - Redis-backed, or the default in-memory one.
 *
 * The condition is deliberately `required === true || isRedisAvailable()`, and
 * both halves are load-bearing:
 *
 * - **Production** sets `REDIS_REQUIRED=true` (`docker-compose.prod.yml`), so the
 *   client object alone is enough and a Redis store is built even while the
 *   connection is still `connecting`. ioredis queues commands until it is ready,
 *   which is what makes that safe at boot.
 * - **Development** normally runs `REDIS_REQUIRED=false` with `REDIS_URL` set.
 *   A Redis store is then chosen only if the client is already `ready` when this
 *   module is evaluated - and it never is: this function is what creates the
 *   client, seconds before it can become ready. Every limiter therefore keeps the
 *   in-memory store for the life of the process: counters that are per-process,
 *   are not shared between instances, and reset on restart.
 *
 * The development outcome is **accepted on purpose, not overlooked** (owner
 * decision). It is not a production gap - production takes the first branch, and
 * `required: true` also makes a missing Redis visible in `/health`. Changing the
 * condition to `if (redis)` would make development behave like production, and
 * what that costs was measured rather than guessed: the counters then live in
 * Redis for the whole window, so suites asserting "N requests, then 429" pass on
 * a first run and fail on an immediate re-run (`password-reset-rate-limit`,
 * `invitation-rate-limit`). Isolating those suites is a prerequisite for that
 * change, not a detail of it.
 *
 * Called once per limiter at module evaluation, so the choice is fixed for the
 * process: there is no upgrade to Redis after it becomes ready.
 */
export function createStore(prefix) {
  const redis = getRedisClient();

  if (config.redis?.required === true && !redis) {
    throw new Error(
      `Redis is required for production rate limiting (${prefix})`,
    );
  }

  if (redis && (config.redis?.required === true || isRedisAvailable())) {
    logger.info(`[RateLimit] Using Redis-backed store for ${prefix}`);
    return new RedisStore({
      sendCommand: async (...args) => redis.call(args[0], ...args.slice(1)),
      prefix: `rl:${prefix}:`,
    });
  }

  logger.info(
    `[RateLimit] Using memory store for ${prefix} (Redis unavailable)`,
  );
  return undefined; // Falls back to default memory store
}

/**
 * The bucket used whenever a limiter's primary partition is absent or unusable.
 *
 * `clientKey` prefers a verified client identity (`req.clientIp`, set by
 * `client-identity.middleware.js` when the Next.js server signed the real
 * address) and otherwise falls back to `ipKeyGenerator`, which normalises IPv6
 * subnets; `req.ip` alone would let a single client rotate through its own /64.
 * Under the default `TRUST_PROXY=false` the fallback reads the socket address,
 * so a client-supplied forwarding header cannot mint a new bucket; see the note
 * below about what trusting a proxy would change.
 *
 * The `ip:` prefix keeps an address bucket from colliding with a derived key.
 *
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @returns {Promise<string>}
 */
export async function hashedAddressKey(req, res) {
  const ip = await clientKey(req, res);
  return `ip:${crypto.createHash('sha256').update(String(ip)).digest('hex')}`;
}

const RATE_LIMITED_CODE = 'RATE_LIMITED';
const DEFAULT_RETRY_AFTER_SECONDS = 60;

// Announced once, at import: development runs on a documented constant so a
// fresh checkout works, and that must be visible rather than implicit. The value
// itself is never logged — only the fact that the default is in use. Production
// cannot reach this branch, because the resolver refuses to start without a real
// secret.
if (
  config.env !== 'production' &&
  config.rateLimit?.keySecret === DEVELOPMENT_RATE_LIMIT_KEY_SECRET
) {
  logger.warn(
    '[RateLimit] RATE_LIMIT_KEY_SECRET is unset: using the documented ' +
      'development-only key for invitation and password-reset rate-limit ' +
      'derivation. Set a strong random value (at least 32 characters) before ' +
      'deploying.',
  );
}

/**
 * Resolves the number of seconds a client should wait. A limiter that already
 * published `Retry-After` wins; otherwise the library's own reset time is used,
 * and the configured window is the last resort so the header is always valid.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {{windowMs?: number}} options
 * @returns {number}
 */
function resolveRetryAfterSeconds(req, res, options) {
  const fromHeader = Number.parseInt(String(res.getHeader('Retry-After')), 10);
  if (Number.isFinite(fromHeader) && fromHeader > 0) return fromHeader;

  const resetTime = req?.rateLimit?.resetTime;
  if (resetTime) {
    const remainingMs = new Date(resetTime).getTime() - Date.now();
    if (Number.isFinite(remainingMs))
      return Math.max(1, Math.ceil(remainingMs / 1000));
  }

  const windowMs = Number(options?.windowMs);
  if (Number.isFinite(windowMs) && windowMs > 0) {
    return Math.ceil(windowMs / 1000);
  }

  return DEFAULT_RETRY_AFTER_SECONDS;
}

/**
 * The single rate-limit rejection response. Every active limiter answers the
 * Stage 2 envelope with `code: 'RATE_LIMITED'` and an explicit `Retry-After`,
 * so limiters differ by window only — never by response shape. Callers keep
 * their own thresholds, windows and keys untouched.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {{statusCode?: number, windowMs?: number}} options
 */
export function sendRateLimitedResponse(req, res, options = {}) {
  res.setHeader(
    'Retry-After',
    String(resolveRetryAfterSeconds(req, res, options)),
  );
  res.status(options.statusCode ?? 429).json({
    status: 'error',
    code: RATE_LIMITED_CODE,
    message: 'Too many requests. Please try again later.',
    requestId: req?.requestId ?? null,
  });
}

/**
 * Strict rate limiter for authentication endpoints.
 * Prevents brute-force attacks by limiting requests from a single IP.
 */
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // Limit each IP to 10 login attempts per window
  /**
   * The Playwright suite signs in from one host, so every journey draws from the
   * same ten-per-window budget: a suite of six journeys reached twelve login
   * attempts and the last one failed on a `429` that had nothing to do with the
   * code under test. Skipping the limiter while test routes are enabled keeps
   * each journey's result independent of how many ran before it.
   *
   * This cannot weaken production. `config.testRoutesEnabled` is
   * `NODE_ENV !== 'production' && ENABLE_TEST_ROUTES === true`, and
   * `core/config/index.js` throws at boot when `ENABLE_TEST_ROUTES` is set while
   * `NODE_ENV === 'production'` — so the flag is unreachable outside development.
   *
   * Login throttling itself stays covered by the dedicated rate-limit suites,
   * which run with test routes disabled and therefore exercise this limiter.
   */
  skip: () => config.testRoutesEnabled === true,
  keyGenerator: async (req, res) => {
    const ip = await clientKey(req, res);
    return crypto.createHash('sha256').update(String(ip)).digest('hex');
  },
  handler: (req, res, _next, options) =>
    sendRateLimitedResponse(req, res, options),
  standardHeaders: true,
  legacyHeaders: false,
  store: createStore('auth'),
});

/**
 * Rate limiter for the public invitation-completion endpoint.
 *
 * Partitioned by invitation, not by caller address.
 *
 * The browser never reaches Express directly: the Next.js server performs the
 * call, so every invitee's request arrives from one address. Keying on that
 * address would therefore put the whole platform in a single bucket, and ten
 * attempts by one invitee would deny every other invitee for the rest of the
 * window — the exact defect this limiter exists to remove.
 *
 * A forwarding header cannot repair that by itself. Nothing between Next.js
 * and Express is authenticated today, so honouring an `X-Forwarded-For` header
 * would let any caller present a new value per request and never hit the cap.
 * The invitation token is the one value a caller must already hold to use this
 * endpoint, and the invitation is the resource being protected, so it is the
 * partition that is both unspoofable and correctly scoped. Requests that carry
 * no token fall back to the caller's address.
 *
 * The policy is unchanged from `authLimiter`: 10 requests per 15 minutes.
 *
 * The bucket is derived with HMAC-SHA-256 under `RATE_LIMIT_KEY_SECRET` rather
 * than a bare SHA-256 of the token, so the Redis key space is not computable
 * from a token alone. Every instance sharing the store must use the same secret;
 * rotating it renames every bucket and therefore resets the counters in flight.
 */
export const invitationCompletionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: async (req, res) => {
    const token =
      typeof req.body?.token === 'string' ? req.body.token.trim() : '';

    if (token) {
      return deriveInvitationRateLimitKey(token);
    }

    return hashedAddressKey(req, res);
  },
  handler: (req, res, _next, options) =>
    sendRateLimitedResponse(req, res, options),
  standardHeaders: true,
  legacyHeaders: false,
  store: createStore('invitation-completion'),
});

/**
 * Limits appeal-link inspection and exchange by the opaque credential itself.
 * Next is the only browser-facing caller, so an IP bucket would be shared by
 * every visitor behind the frontend server. The grant and link token are each
 * unguessable; HMAC-derived keys keep their values out of the Redis key space.
 */
export const suspensionAppealLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: async (req, res) => {
    const token =
      (typeof req.body?.token === 'string' && req.body.token.trim()) ||
      (typeof req.body?.grantToken === 'string' && req.body.grantToken.trim());

    if (token) return deriveInvitationRateLimitKey(token);
    return hashedAddressKey(req, res);
  },
  handler: (req, res, _next, options) =>
    sendRateLimitedResponse(req, res, options),
  standardHeaders: true,
  legacyHeaders: false,
  store: createStore('suspension-appeal'),
});

// Page rendering revalidates the HttpOnly grant on every request. Give that
// high-entropy cookie a separate, higher read budget so ordinary reloads do not
// exhaust the stricter link-inspection / one-time-exchange budget above.
export const suspensionAppealGrantReadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  keyGenerator: async (req, res) => {
    const token =
      typeof req.body?.grantToken === 'string'
        ? req.body.grantToken.trim()
        : '';
    if (token) return deriveInvitationRateLimitKey(token);
    return hashedAddressKey(req, res);
  },
  handler: (req, res, _next, options) =>
    sendRateLimitedResponse(req, res, options),
  standardHeaders: true,
  legacyHeaders: false,
  store: createStore('suspension-appeal-grant-read'),
});

/**
 * Permissive rate limiter for token refresh endpoint.
 * Allows frequent legitimate refresh attempts from authenticated users.
 * Scoped by session (refresh token) to prevent cross-device coupling.
 */
export const refreshLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 100, // Relaxed to 100 to support multi-device development testing (4+ devices)
  keyGenerator: async (req, res) => {
    const token = req.cookies?.refreshToken;
    if (token) {
      // Hash the token to use it as a safe/anonymous key for Redis/Memory mapping
      return crypto.createHash('sha256').update(token).digest('hex');
    }
    // Fallback to hashed IP using the library's helper to ensure IPv6 compatibility
    // @ts-expect-error - The library helper expects (req, res), but the editor is confused about types
    const ip = await clientKey(req, res);
    return crypto.createHash('sha256').update(String(ip)).digest('hex');
  },
  handler: (req, res, _next, options) =>
    sendRateLimitedResponse(req, res, options),
  standardHeaders: true,
  legacyHeaders: false,
  store: createStore('refresh'),
});

/**
 * Strict rate limiter for email verification endpoint.
 * Prevents brute-force of verification tokens.
 */
export const verifyEmailLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5, // Limit each IP to 5 verification attempts per hour
  keyGenerator: async (req, res) => {
    const ip = await clientKey(req, res);
    return crypto.createHash('sha256').update(String(ip)).digest('hex');
  },
  handler: (req, res, _next, options) =>
    sendRateLimitedResponse(req, res, options),
  store: createStore('verify-email'),
});

/**
 * Very strict rate limiter for password-reset requests.
 *
 * Partitioned by the account the request names, not by caller address.
 *
 * The same topology argument as invitation completion applies: the browser never
 * reaches Express directly — the Next.js server performs the call — so every
 * caller's request arrives from one address, and an address-keyed bucket is one
 * platform-wide bucket. Three requests from anywhere would deny password resets
 * to every account for the rest of the window.
 *
 * Keying on the account is correctly scoped: a header cannot rename an account,
 * one account exhausting its allowance cannot deny another, and the normalisation
 * below matches what the service does to the address, so padding an address
 * cannot mint a second bucket. The address itself is never written to a key or a
 * log — only an HMAC digest under `RATE_LIMIT_KEY_SECRET` is.
 *
 * The trade-off it accepts: the identifier is caller-supplied, so a caller who
 * names someone else's account spends *that* account's allowance. Per-account
 * keying protects every other account from being denied; it does not prevent a
 * targeted 3-per-hour denial of one named account. Closing that would need either
 * an address-keyed floor (which re-creates the platform-wide bucket this split
 * exists to remove) or a global mail-send ceiling — both are policy decisions, so
 * neither was invented here.
 *
 * Requests with no usable identifier fall back to the caller's address.
 *
 * Policy is unchanged: 3 requests per hour, now per account.
 */
export const forgotPasswordLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 3, // Limit each account to 3 requests per hour
  keyGenerator: async (req, res) => {
    // Normalised here, exactly once, so "the same account" has a single
    // definition. `trim` is what stops a padded address from being a fresh
    // bucket; the service's own lookup is untouched.
    const identifier =
      typeof req.body?.email === 'string'
        ? req.body.email.trim().toLowerCase()
        : '';

    if (identifier) {
      return deriveForgotPasswordRateLimitKey(identifier);
    }

    return hashedAddressKey(req, res);
  },
  handler: (req, res, _next, options) =>
    sendRateLimitedResponse(req, res, options),
  store: createStore('pwd-forgot'),
});

/**
 * The shape of a reset token this platform actually issues.
 *
 * `TokenService.generateRandomToken(bytes = 32)` is
 * `crypto.randomBytes(bytes).toString('hex')`: 32 random bytes rendered as
 * lowercase hex, so exactly 64 characters. Anything that does not match is a
 * value the service could not have issued, which is what lets the limiter below
 * refuse to give it a bucket of its own.
 *
 * Tied to the generator on purpose. If the token format ever changes, this
 * pattern changes with it — otherwise real tokens would fall through to the
 * address bucket and the per-token partition would quietly become per-address.
 */
const RESET_TOKEN_SHAPE = /^[0-9a-f]{64}$/;

/**
 * Very strict rate limiter for password-reset completion.
 *
 * Partitioned by the reset token, not by caller address — the same reasoning and
 * the same partition as invitation completion. The token is the one value a
 * caller must already hold to use this endpoint, and the reset it authorises is
 * the resource being protected, so it is both unspoofable and correctly scoped.
 *
 * The bucket is `reset-token:HMAC-SHA-256(RATE_LIMIT_KEY_SECRET, token)`, not a
 * bare SHA-256 of the token: the database stores an unkeyed SHA-256 digest in
 * `password_reset_tokens.token`, so an unkeyed bucket name would be byte-for-byte
 * the value in that column. The keyed digest keeps the Redis key space from
 * being matchable against the table, and the database lookup is unchanged.
 *
 * Requests with no usable token fall back to the caller's address.
 *
 * Key cardinality. A token-scoped partition cannot tell a real token from an
 * invented one, so any string would mint a bucket of its own. Three things bound
 * that:
 *
 * 1. this route's **shape gate** — only a value shaped like the tokens
 *    `TokenService.generateRandomToken(32)` issues (32 random bytes rendered as
 *    lowercase hex, exactly 64 characters) gets a token bucket. Anything else,
 *    including a plausible-looking invented string, falls back to the caller's
 *    address, so invented values collapse into the address bucket instead of each
 *    buying a fresh one;
 * 2. the per-client budget mounted in front of this route
 *    (`authActionLimiter`, 10/hour), which bounds how many buckets one client can
 *    reach at all;
 * 3. the store's window — an abandoned bucket expires with it.
 *
 * An earlier version of this comment cited the global `/api` limiter as the bound,
 * and used it to argue that an address floor here was deliberately unnecessary.
 * Neither half holds now. The global limiter was one bucket for the whole platform
 * at the time (every address-keyed key generator produced `"[object Object]"`,
 * fixed in Turn 333), so it bounded nothing per caller; and with the key source
 * verified the address floor it refused is exactly what the client budget became
 * (Turn 357).
 *
 * Policy is unchanged: 3 requests per hour, per reset token.
 */
export const resetPasswordLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 3, // Limit each reset token to 3 requests per hour
  keyGenerator: async (req, res) => {
    const token =
      typeof req.body?.token === 'string' ? req.body.token.trim() : '';

    if (RESET_TOKEN_SHAPE.test(token)) {
      return derivePasswordResetTokenRateLimitKey(token);
    }

    return hashedAddressKey(req, res);
  },
  handler: (req, res, _next, options) =>
    sendRateLimitedResponse(req, res, options),
  store: createStore('pwd-reset'),
});

/**
 * Very strict rate limiter for MFA recovery requests (Magic Links).
 */
export const recoveryRequestLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 3, // Limit each IP to 3 recovery requests per hour
  keyGenerator: async (req, res) => {
    const ip = await clientKey(req, res);
    return crypto.createHash('sha256').update(String(ip)).digest('hex');
  },
  handler: (req, res, _next, options) =>
    sendRateLimitedResponse(req, res, options),
  store: createStore('mfa-recovery-req'),
});

/**
 * Strict rate limiter for MFA recovery token verification.
 */
export const recoveryVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // Limit each IP to 5 attempts to prevent brute-forcing the token
  keyGenerator: async (req, res) => {
    const ip = await clientKey(req, res);
    return crypto.createHash('sha256').update(String(ip)).digest('hex');
  },
  handler: (req, res, _next, options) =>
    sendRateLimitedResponse(req, res, options),
  store: createStore('mfa-recovery-verify'),
});

/**
 * Moderate rate limiter for logout endpoint.
 * Prevents abuse while allowing legitimate logout from multiple devices.
 */
export const logoutLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20,
  keyGenerator: async (req, res) => {
    const ip = await clientKey(req, res);
    return crypto.createHash('sha256').update(String(ip)).digest('hex');
  },
  handler: (req, res, _next, options) =>
    sendRateLimitedResponse(req, res, options),
  store: createStore('logout'),
});

/**
 * Strict rate limiter for MFA setup initiation and verification.
 * Authenticated endpoint — keyed by user ID when available, falls back to IP.
 */
export const mfaSetupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // Limit to 5 MFA setup/verify attempts per window
  keyGenerator: async (req, res) => {
    const userId = req.user?.userId;
    if (userId) {
      return crypto
        .createHash('sha256')
        .update(`mfa-setup:${userId}`)
        .digest('hex');
    }
    const ip = await clientKey(req, res);
    return crypto
      .createHash('sha256')
      .update(`mfa-setup-ip:${ip || ''}`)
      .digest('hex');
  },
  handler: (req, res, _next, options) =>
    sendRateLimitedResponse(req, res, options),
  standardHeaders: true,
  legacyHeaders: false,
  store: createStore('mfa-setup'),
});

/**
 * Moderate rate limiter for MFA disable requests.
 * Prevents attackers from rapidly toggling MFA if they gain temporary session access.
 */
export const mfaDisableLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 3, // Limit to 3 MFA disable attempts per hour
  keyGenerator: async (req, res) => {
    const userId = req.user?.userId;
    if (userId) {
      return crypto
        .createHash('sha256')
        .update(`mfa-disable:${userId}`)
        .digest('hex');
    }
    const ip = await clientKey(req, res);
    return crypto
      .createHash('sha256')
      .update(`mfa-disable-ip:${ip || ''}`)
      .digest('hex');
  },
  handler: (req, res, _next, options) =>
    sendRateLimitedResponse(req, res, options),
  standardHeaders: true,
  legacyHeaders: false,
  store: createStore('mfa-disable'),
});

/**
 * Rate limiter for the administrative reminder endpoints.
 *
 * Keyed on the **authenticated actor**, not the target account. The 24-hour
 * per-target cooldown in `PlatformRemindersService` already bounds what any one
 * account can receive, so the abuse left open is one operator walking the user
 * list; the bucket that stops that is the operator. Keying on the target instead
 * would let an operator spend another account's allowance and let one account's
 * traffic deny everybody else's.
 *
 * Same shape as `mfaDisableLimiter`: a derived hash under a scope prefix, the
 * actor id when there is one, and the caller's address otherwise. The fallback
 * exists so a request that somehow reached this middleware without an actor
 * still shares one bucket instead of getting a fresh one per call. Neither the
 * id nor the address is ever stored or logged raw.
 *
 * 30 per hour is deliberately loose next to the 3-5 per hour limiters above: it
 * is a volume ceiling for an operator doing real work across many accounts, and
 * each of those 30 can still only reach an account the cooldown has cleared. The
 * two controls are independent - this one bounds the operator, that one bounds
 * the recipient.
 */
export const reminderDispatchLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 30, // Limit each operator to 30 reminder dispatches per hour
  keyGenerator: async (req, res) => {
    const userId = req.user?.userId;
    if (userId) {
      return crypto
        .createHash('sha256')
        .update(`reminder-send:${userId}`)
        .digest('hex');
    }
    const ip = await clientKey(req, res);
    return crypto
      .createHash('sha256')
      .update(`reminder-send-ip:${ip || ''}`)
      .digest('hex');
  },
  handler: (req, res, _next, options) =>
    sendRateLimitedResponse(req, res, options),
  standardHeaders: true,
  legacyHeaders: false,
  store: createStore('reminder-send'),
});

/**
 * General API rate limiter.
 * Scoped by session (Authorization header or refresh token) to prevent cross-device coupling.
 */
export const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5000, // Increased for heavy multi-device development usage
  skip: (req) => {
    const url = req.originalUrl || req.url || '';
    return url.split('?')[0] === '/api/auth/csrf';
  },
  keyGenerator: async (req, res) => {
    // 1. Try Refresh Token (Session Persistence)
    const refreshToken = req.cookies?.refreshToken;
    if (refreshToken) {
      return crypto.createHash('sha256').update(refreshToken).digest('hex');
    }

    // 2. Try Authorization Header (Stateless Access Token)
    const authHeader = req.headers?.authorization;
    if (authHeader) {
      return crypto.createHash('sha256').update(authHeader).digest('hex');
    }

    // 3. Fallback to hashed IP (Anonymous)
    // @ts-expect-error - The library helper expects (req, res), but the editor is confused about types
    const ip = await clientKey(req, res);
    return crypto.createHash('sha256').update(String(ip)).digest('hex');
  },
  handler: (req, res, _next, options) =>
    sendRateLimitedResponse(req, res, options),
  store: createStore('api'),
});
