import { timingSafeEqual } from 'node:crypto';
import {
  ServiceUnavailableError,
  UnauthorizedError,
} from '../errors/errors.js';
import { logger } from '../utils/logger.js';

/**
 * The accepted adapter secrets, current first.
 *
 * Two, not one, because rotation without downtime is the difference between a
 * credential that *can* be changed and one that never is. The procedure:
 *
 *   1. move the current value to `PACKET_TRACER_ADAPTER_TOKEN_PREVIOUS`;
 *   2. set the new value in `PACKET_TRACER_ADAPTER_TOKEN`;
 *   3. restart the API, then restart the adapter with the new value;
 *   4. unset the previous variable and restart again.
 *
 * Step 2 alone would reject every request from an adapter that has not yet been
 * restarted, which is why the window exists. The overlap is deliberately manual:
 * an automatic one would have to be persisted somewhere, and nothing about this
 * deployment needs that. The window is closed by step 4, so a leaked previous
 * value stops working as soon as the rotation completes.
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string[]} non-empty secrets, current first
 */
export function acceptedAdapterTokens(env = process.env) {
  return [
    env.PACKET_TRACER_ADAPTER_TOKEN,
    env.PACKET_TRACER_ADAPTER_TOKEN_PREVIOUS,
  ].filter((value) => typeof value === 'string' && value.length > 0);
}

/**
 * Constant-time comparison against every accepted secret.
 *
 * `timingSafeEqual` throws on unequal buffers, so each comparison is guarded by a
 * length check. Every candidate is compared even after one matches, so the work
 * done does not reveal *which* secret was presented.
 *
 * @param {string} provided
 * @param {string[]} accepted
 * @returns {boolean}
 */
function matchesAnyToken(provided, accepted) {
  const providedBuffer = Buffer.from(provided, 'utf8');
  let matched = false;

  for (const candidate of accepted) {
    const expectedBuffer = Buffer.from(candidate, 'utf8');
    const sameLength = expectedBuffer.length === providedBuffer.length;
    const equal = sameLength && timingSafeEqual(expectedBuffer, providedBuffer);
    matched = matched || equal;
  }

  return matched;
}

/**
 * Authenticates the Packet Tracer automation adapter.
 *
 * ## Why not `authenticate` + `authorize('TEACHER')`
 *
 * The adapter is not a teacher and holds no user session. It runs on a controlled
 * Windows machine beside Packet Tracer and reports what it built. Giving it a
 * teacher account would grant it every teacher capability, which is precisely the
 * kind of over-grant the architecture warns against.
 *
 * ## Why a shared token and not a signature
 *
 * The honest reason: this is the smallest thing that is not nothing. The route it
 * protects writes a test verdict, and the service re-decides that verdict from
 * measurements rather than from the adapter's claim, so a forged report cannot by
 * itself publish an exam whose artifact fails validation. **But the token is what
 * authenticates a verdict**: the digest check proves only that the bytes did not
 * change in transit, not that Packet Tracer produced them. A short-lived, scoped,
 * signed credential would narrow the window in which a stolen secret is useful.
 * That is discussed, with its trade-offs and what it would require, in the
 * architecture record §26.10 — not implied by a refusal to implement it here.
 *
 * ## Scope, by construction rather than by claims
 *
 * This middleware guards exactly four routes — claim, report, payload and template
 * file — and no other module in the application imports it. So the credential's
 * authority is the union of those four operations and nothing more: it cannot read
 * an attempt, list assessments, publish, or act as a teacher. A scope claim would
 * make that legible; it would not make it smaller.
 *
 * ## Why it fails closed
 *
 * With no secret configured at all the route answers 503 rather than accepting
 * anything. An unset secret turning into an open endpoint is a classic way for a
 * staging default to become a production hole. A half-configured rotation — a
 * previous value but no current one — is also a refusal, because the current
 * variable is the one the procedure names.
 *
 * ## Why two accepted secrets
 *
 * So the credential can be rotated without downtime; see
 * {@link acceptedAdapterTokens} for the exact procedure.
 *
 * ## Why constant-time
 *
 * `timingSafeEqual` requires equal lengths, so each comparison is guarded. The
 * lengths of the two strings are not secret — a token's length is knowable — but a
 * length-dependent early return still leaks a byte of information per attempt, and
 * the guard costs nothing.
 *
 * @param {object} req
 * @param {object} res
 * @param {Function} next
 * @returns {void}
 */
export const authenticateAdapter = (req, _res, next) => {
  const accepted = acceptedAdapterTokens();

  if (accepted.length === 0) {
    logger.error(
      '[PacketTracer] PACKET_TRACER_ADAPTER_TOKEN is not configured; refusing adapter callbacks',
    );
    return next(
      new ServiceUnavailableError(
        'Packet Tracer automation is not configured on this server.',
      ),
    );
  }

  const header = req.get('authorization') ?? '';
  const provided = header.startsWith('Bearer ') ? header.slice(7).trim() : '';

  if (provided === '') {
    return next(
      new UnauthorizedError(
        'Adapter credentials are required',
        'ADAPTER_AUTH_MISSING',
      ),
    );
  }

  if (!matchesAnyToken(provided, accepted)) {
    logger.warn('[PacketTracer] Rejected an adapter callback with a bad token');
    return next(
      new UnauthorizedError(
        'Adapter credentials are invalid',
        'ADAPTER_AUTH_INVALID',
      ),
    );
  }

  return next();
};
