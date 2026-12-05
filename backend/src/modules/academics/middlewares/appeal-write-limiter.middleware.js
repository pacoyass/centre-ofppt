import rateLimit from 'express-rate-limit';

import {
  createStore,
  deriveScopedKey,
  hashedAddressKey,
  sendRateLimitedResponse,
} from '../../../core/middlewares/rate-limit.middleware.js';

/**
 * Write limit for the appeal family — `api_contracts.md` § 8 and § 11.
 *
 * ## The numbers, read from the contract rather than chosen
 *
 * § 8 publishes `createRateLimiter(60*60*1000, 10)` on `POST /api/appeals`, and
 * § 11 repeats the pair as `appealWriteLimiter` (1 h, 10) for the appeal writes.
 * Ten requests per hour, unchanged. `APPEAL_WRITE_LIMIT` is the single place both
 * numbers are written down, so a test asserts them against one source.
 *
 * ## The partition is the authenticated account (owner decision, 2026-12-03)
 *
 * This limiter **used** the factory's default — the client address — and that is
 * wrong for this surface for the reason the two attempt limiters already record:
 * students reach the platform through one institutional NAT, so ten requests per
 * hour would be a **class** budget rather than a student's, and eleven students
 * appealing in the same hour would refuse the twelfth's legitimate appeal.
 *
 * `req.user.userId` only, set by `authenticate` from the verified PASETO access
 * token. No header, no body field, no `:appealId` — a caller cannot move itself
 * into a fresh bucket. A request that arrives without an authenticated user falls
 * back to the hashed address, so an unauthenticated flood is still bounded by the
 * dimension that is available; that fallback is never the primary partition.
 *
 * **Residual risk, stated rather than hidden:** an attacker holding several
 * accounts gets one bucket per account. Bounding that needs a second,
 * address-keyed limiter mounted alongside this one, which is a separate decision.
 *
 * ## Its own store, and why that is not optional
 *
 * `createStore('appeal-write')` — the project's own factory, Redis-backed when
 * Redis is required and in-process otherwise, under its own prefix. Two limiters
 * that share a prefix share one Redis counter in production, which is exactly the
 * defect `createRateLimiter` refuses to build without a prefix to avoid.
 *
 * ## Refusal
 *
 * `sendRateLimitedResponse`, the shared handler: `429`, `code: 'RATE_LIMITED'`,
 * `Retry-After` and the request id — the Stage 2 envelope every limiter uses.
 *
 * ## Mounting
 *
 * After `authenticate` (it reads `req.user`) and before the controller, so a
 * refused request costs no database work. It guards the three appeal writes the
 * contract groups: filing, adding a message and withdrawing.
 *
 * @type {import('express').RequestHandler}
 */
export const APPEAL_WRITE_LIMIT = Object.freeze({
  /** `60 * 60 * 1000` — one hour, as § 8 and § 11 publish. */
  windowMs: 60 * 60 * 1000,
  /** Ten requests per window. */
  max: 10,
});

export const appealWriteLimiter = rateLimit({
  windowMs: APPEAL_WRITE_LIMIT.windowMs,
  max: APPEAL_WRITE_LIMIT.max,
  keyGenerator: async (req, res) => {
    const userId = req.user?.userId;

    // The account partition, when the session provides one. The store prefix
    // already names the limiter, so the key reads
    // `rl:appeal-write:account:<digest>`.
    if (typeof userId === 'string' && userId.length > 0) {
      return deriveScopedKey('account', userId);
    }

    // No authenticated user: fall back to the address bucket, never to a
    // request-supplied value.
    return hashedAddressKey(req, res);
  },
  handler: (req, res, _next, options) =>
    sendRateLimitedResponse(req, res, options),
  standardHeaders: true,
  legacyHeaders: false,
  store: createStore('appeal-write'),
});
