import rateLimit from 'express-rate-limit';

import {
  createStore,
  deriveScopedKey,
  hashedAddressKey,
  sendRateLimitedResponse,
} from '../../../core/middlewares/rate-limit.middleware.js';

/**
 * Rate limit for autosave — `POST /api/attempts/:attemptId/answers`.
 *
 * ## The policy
 *
 * 120 requests per minute, the pair `api_contracts.md` § 11 publishes for
 * `autosaveLimiter` (L1132) and § 6 repeats on the endpoint (L917). Nothing here
 * chooses a number.
 *
 * ## Why the partition is the account, not the address
 *
 * The contract writes the budget as `createRateLimiter(60*1000, 120)`, whose key
 * is the client address. That partition is wrong for this endpoint for the reason
 * `attemptStartLimiter` records: students reach the platform through one
 * institutional address, so an address-keyed bucket would be shared by a whole
 * class — thirty students autosaving four times a minute each would exhaust a
 * 120-request budget between them and the rest would be refused mid-exam. The
 * protected resource is one student's ability to save their own answers, so the
 * account is both the correctly scoped partition and the unspoofable one. The
 * numbers stay the documented ones; only the dimension differs, and the deviation
 * is recorded in `api_contracts.md`.
 *
 * `req.user.userId` only, set by `authenticate` from the verified PASETO access
 * token. No header, no body field, no `:attemptId` — a caller cannot move itself
 * into a fresh bucket.
 *
 * ## Store and refusal
 *
 * `createStore('attempt-autosave')` — the project's own factory, Redis-backed
 * when Redis is required and in-process otherwise. Refusals answer the shared
 * Stage 2 envelope through `sendRateLimitedResponse`, so a `429` here is
 * indistinguishable in shape from every other limiter's.
 *
 * ## Mounting
 *
 * After `authenticate` (it reads `req.user`) and before `validate` and the
 * controller, so a refused request never reaches the service's transaction.
 *
 * @type {import('express').RequestHandler}
 */
export const autosaveLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  keyGenerator: async (req, res) => {
    const userId = req.user?.userId;

    if (typeof userId === 'string' && userId.length > 0) {
      return deriveScopedKey('account', userId);
    }

    return hashedAddressKey(req, res);
  },
  handler: (req, res, _next, options) =>
    sendRateLimitedResponse(req, res, options),
  standardHeaders: true,
  legacyHeaders: false,
  store: createStore('attempt-autosave'),
});
