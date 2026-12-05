import rateLimit from 'express-rate-limit';

import {
  createStore,
  deriveScopedKey,
  hashedAddressKey,
  sendRateLimitedResponse,
} from '../../../core/middlewares/rate-limit.middleware.js';

/**
 * Rate limit for starting an attempt — `POST /api/attempts`.
 *
 * ## The policy
 *
 * Twenty requests per fifteen minutes, the value `api_contracts.md` § 11
 * publishes for `attemptStartLimiter` (L1099). Nothing here chooses a new
 * number: the window and the ceiling are the documented pair, and the limiter
 * exists so that value is enforced rather than merely written down.
 *
 * ## Why the partition is the account and not the address
 *
 * `hashedAddressKey` — the bucket every other limiter in this codebase uses —
 * is the wrong partition for this endpoint. Students sit inside an institutional
 * network and reach the platform through one public address, so an address-keyed
 * bucket would be shared by a whole class: thirty students starting the same
 * exam would spend a twenty-request budget between them and the rest would be
 * refused. The resource being protected is one student's ability to start
 * attempts, so the student is the partition that is both correctly scoped and
 * unspoofable.
 *
 * This is the same argument `invitationCompletionLimiter` records for keying on
 * the invitation rather than the caller (`rate-limit.middleware.js` L183-195):
 * *"keying on that address would therefore put the whole platform in a single
 * bucket"*. The value that limiter keys on is a token the caller must hold; the
 * value here is the session's own user id, which the client cannot mint.
 *
 * ## Where the identity comes from, and what cannot influence it
 *
 * `req.user.userId` only, set by `authenticate` from the verified PASETO access
 * token (`auth.middleware.js` L131-142). **No header is consulted**: not
 * `X-Forwarded-For`, not the signed `x-client-ip` used by `clientKey`, not a body
 * field. A caller therefore cannot move itself into a fresh bucket by changing
 * anything it controls — the id is what the token says it is.
 *
 * The address bucket remains as the fallback for a request that arrives without
 * an authenticated user, which is exactly the shape `invitationCompletionLimiter`
 * uses (`hashedAddressKey` when its primary partition is absent). It keeps the
 * limiter total: an unauthenticated flood is still bounded, just by the
 * dimension that is available.
 *
 * **Residual risk, stated rather than hidden**: an attacker holding several
 * accounts gets one bucket per account. Bounding that needs a second,
 * address-keyed limiter mounted alongside this one, which is a separate decision
 * and not part of this file.
 *
 * ## Store
 *
 * `createStore('attempt-start')` — the project's own factory. It answers a
 * `RedisStore` under the prefix `rl:attempt-start:` when Redis is required or
 * already ready, and `undefined` (the library's in-process memory store)
 * otherwise; in production `REDIS_REQUIRED=true` makes the first branch
 * unconditional and a missing Redis a boot-time failure. No store is constructed
 * here, and no configuration is read.
 *
 * ## Refusal
 *
 * `sendRateLimitedResponse` is the shared handler, so a rejection answers the
 * same Stage 2 envelope as every other limiter — `429`, `code: 'RATE_LIMITED'`,
 * a `Retry-After` header and the request id — instead of a second shape invented
 * for this route.
 *
 * ## Mounting
 *
 * It must run **after** `authenticate` (it reads `req.user`) and **before**
 * `validate` and the controller, so a refused request never reaches the
 * service's transaction.
 *
 * @type {import('express').RequestHandler}
 */
export const attemptStartLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyGenerator: async (req, res) => {
    const userId = req.user?.userId;

    // The account partition, when the session provides one.
    if (typeof userId === 'string' && userId.length > 0) {
      // `account` names the dimension; the store prefix already names the
      // limiter, so the final key reads `rl:attempt-start:account:<digest>`.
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
  store: createStore('attempt-start'),
});
