import { config } from '../config/index.js';
import {
  readClientIdentity,
  verifyClientIdentity,
} from '../utils/client-identity.js';

/**
 * Attaches `req.clientIp` when the caller presented a valid signed identity.
 *
 * Deliberately quiet on failure. A public endpoint that logs on every invalid
 * signature is a free log-spam primitive, so the first rejection per process
 * warns (enough to notice a broken deployment) and the rest are silent. The
 * request is never rejected here: an unverified caller simply keeps `req.ip`,
 * which is the correct address for anything arriving through the proxy.
 *
 * This runs before every limiter and touches nothing else, so a route that does
 * not care about client identity is unaffected.
 */
let warnedOnce = false;

export const clientIdentity = (req, _res, next) => {
  const presented = readClientIdentity(req.headers);
  const hasAny =
    Boolean(presented.ip) ||
    Boolean(presented.issuedAt) ||
    Boolean(presented.signature);

  if (!hasAny) return next();

  const verified = verifyClientIdentity(presented, config.internalActionSecret);

  if (verified) {
    req.clientIp = verified;
    return next();
  }

  if (!warnedOnce) {
    warnedOnce = true;
    // No address, no signature and no secret value is logged: the only fact
    // worth knowing is that something is signing wrong.
    process.emitWarning(
      'client-identity: presented signature did not verify; falling back to req.ip for this and later requests',
    );
  }

  return next();
};
