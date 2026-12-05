import crypto from 'node:crypto';
import net from 'node:net';
import { ipKeyGenerator } from 'express-rate-limit';

/**
 * Client identity across the Next.js ⟶ Express hop.
 *
 * The problem this solves (recorded in `threat_model.md` §1.3 and
 * `docs/architecture/turn_319_rate_limit_identity_decisions.md`): every form
 * submission is a Server Action, so the caller of the API is the Next.js
 * server, not the browser. `req.ip` is therefore the same value for every
 * user on the platform, which turns every address-keyed limiter into one
 * shared bucket.
 *
 * Option A was initially unsafe because it depended on ingress behaviour the
 * repository did not record — does the proxy append or overwrite
 * `X-Forwarded-For`, and how many hops are there? This module removes that
 * dependency entirely: the address is not read from a forwarding header, it is
 * *signed* by the Next.js server with a secret the browser never sees.
 *
 * Consequences, stated because they are the point:
 *
 * - `trust proxy` is irrelevant to this path. A caller that forges
 *   `X-Forwarded-For` gains nothing: it cannot produce the HMAC.
 * - A caller that omits the headers falls back to `req.ip`, which is still
 *   correct for a browser that reaches `/api` directly through the proxy.
 * - A caller cannot replay an old signature forever: the timestamp is bound
 *   into the MAC and has a bounded window.
 * - Reusing `INTERNAL_ACTION_SECRET` means no new provisioned secret, no new
 *   boot-time requirement, and no second thing to rotate.
 */

export const CLIENT_IP_HEADER = 'x-client-ip';
export const CLIENT_TS_HEADER = 'x-client-ip-issued-at';
export const CLIENT_SIG_HEADER = 'x-client-ip-signature';

/** How far the signature timestamp may drift from this process's clock. */
export const CLIENT_IDENTITY_MAX_SKEW_MS = 120_000;

/** Minimum secret length, matching the boot-time schema for INTERNAL_ACTION_SECRET. */
const MIN_SECRET_LENGTH = 32;

const payload = (ip, issuedAt) => `${issuedAt}.${ip}`;

const usableSecret = (secret) =>
  typeof secret === 'string' && secret.length >= MIN_SECRET_LENGTH;

/**
 * Sign `ip` for `now`. Returns `null` rather than signing something invalid —
 * a caller that cannot produce a signature must fall back, never emit a
 * half-formed one that a reader might trust.
 */
export const signClientIdentity = (ip, secret, now = Date.now()) => {
  if (!net.isIP(String(ip ?? '')) || !usableSecret(secret)) return null;

  const issuedAt = String(now);
  const signature = crypto
    .createHmac('sha256', secret)
    .update(payload(ip, issuedAt))
    .digest('hex');

  return { ip, issuedAt, signature };
};

/**
 * Verify a signed identity. Returns the address on success and `null` on every
 * failure — expired, tampered, malformed, or signed with another secret. The
 * caller never learns why it failed, and there is no "trust me" branch.
 */
export const verifyClientIdentity = (
  identity,
  secret,
  now = Date.now(),
  maxSkewMs = CLIENT_IDENTITY_MAX_SKEW_MS,
) => {
  const { ip, issuedAt, signature } = identity ?? {};

  if (!ip || !issuedAt || !signature) return null;
  if (!net.isIP(String(ip))) return null;
  if (!usableSecret(secret)) return null;

  const issued = Number(issuedAt);
  if (!Number.isSafeInteger(issued)) return null;
  if (Math.abs(now - issued) > maxSkewMs) return null;

  const expected = crypto
    .createHmac('sha256', secret)
    .update(payload(ip, issuedAt))
    .digest();
  const received = Buffer.from(String(signature), 'hex');

  if (received.length !== expected.length) return null;
  return crypto.timingSafeEqual(expected, received) ? ip : null;
};

/** Pull the three headers off an Express request without trusting their shape. */
export const readClientIdentity = (headers = {}) => ({
  ip: headers[CLIENT_IP_HEADER],
  issuedAt: headers[CLIENT_TS_HEADER],
  signature: headers[CLIENT_SIG_HEADER],
});

/**
 * The single key source for every address-keyed limiter. Always a **string**.
 *
 * A verified client identity wins; otherwise this is `req.ip`, normalised by
 * `ipKeyGenerator` so an IPv4-mapped IPv6 peer and its IPv4 form are one bucket.
 * Deploying this module changes nothing until the Next.js side starts signing,
 * so it cannot regress a running system on its own.
 *
 * The string guarantee is not cosmetic. The previous call sites passed the whole
 * request object to `ipKeyGenerator(ip, ipv6Subnet)`, whose first parameter is an
 * address — so it returned that object untouched, every bucket was keyed on
 * `String(request)` === `"[object Object]"`, and each limiter had exactly one
 * bucket for the entire platform. Returning a non-string here re-creates that.
 */
export const clientKey = async (req) => {
  const address = req?.clientIp || req?.ip || '';
  return String(ipKeyGenerator(String(address)));
};
