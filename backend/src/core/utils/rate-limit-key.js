import crypto from 'node:crypto';
import { config } from '../config/index.js';

/**
 * Key derivation for the limiters whose partition is the resource being
 * protected rather than the caller's address.
 *
 * The bucket is `<scope>:HMAC-SHA-256(RATE_LIMIT_KEY_SECRET, value)`. The value
 * is the one thing a caller must already hold to reach the endpoint — an
 * invitation token, a reset token, or the account identifier a reset request
 * names — so it is the unspoofable partition. The HMAC keeps the Redis key space
 * private: without the secret, a bucket name cannot be computed from a value,
 * and a leaked key space cannot be matched against values offline.
 *
 * HMAC rather than a bare SHA-256 is load-bearing wherever the value is also
 * stored hashed. `password_reset_tokens.token` and `team_invitations.tokenHash`
 * are unkeyed SHA-256 digests of the raw token, so a bucket named
 * `sha256(token)` would be byte-identical to a database column and a Redis
 * reader could correlate a live bucket to a row. The keyed digest breaks that
 * equality. Nothing else about the database hash changes.
 *
 * Every derived value arrives already normalised by its limiter, which is the
 * behaviour this preserves; the helpers do not normalise again, so there is
 * exactly one place that decides what "the same value" means.
 *
 * Nothing here is ever logged: not the secret, not the raw value, and not the
 * derived key. The returned value is only ever handed to the limiter's store.
 */

/**
 * Derives `<scope>:<64 hex characters>` under the shared secret.
 *
 * @param {string} scope bucket namespace, so two limiters can never collide
 * @param {string} value normalised partition value
 * @param {string} [secret] HMAC key; defaults to the configured secret. An
 *   explicit value is accepted so tests can prove that a different secret is a
 *   different key without reloading configuration.
 * @returns {string} the derived bucket name
 * @throws {Error} when no secret is available
 */
export function deriveScopedKey(
  scope,
  value,
  secret = config.rateLimit?.keySecret,
) {
  if (typeof secret !== 'string' || secret === '') {
    // Deliberately terse and value-free: an error message must not carry the
    // secret, the value, or the derived key.
    throw new Error('Rate-limit key secret is not configured.');
  }

  const digest = crypto
    .createHmac('sha256', secret)
    .update(String(value))
    .digest('hex');

  return `${scope}:${digest}`;
}

/**
 * Derives the rate-limit bucket for one invitation.
 *
 * @param {string} token normalised invitation token
 * @param {string} [secret] HMAC key; defaults to the configured secret
 * @returns {string} `invite:<64 hex characters>`
 * @throws {Error} when no secret is available
 */
export function deriveInvitationRateLimitKey(
  token,
  secret = config.rateLimit?.keySecret,
) {
  return deriveScopedKey('invite', token, secret);
}

/**
 * Derives the rate-limit bucket for one password-reset token.
 *
 * The raw token never reaches the store: only this keyed digest does. The digest
 * is deliberately NOT the value stored in `password_reset_tokens.token` — that
 * column is an unkeyed SHA-256 of the token, and reusing it here would make the
 * Redis key space and the database lookup digest the same function of the same
 * input.
 *
 * @param {string} token normalised reset token
 * @param {string} [secret] HMAC key; defaults to the configured secret
 * @returns {string} `reset-token:<64 hex characters>`
 * @throws {Error} when no secret is available
 */
export function derivePasswordResetTokenRateLimitKey(
  token,
  secret = config.rateLimit?.keySecret,
) {
  return deriveScopedKey('reset-token', token, secret);
}

/**
 * Derives the rate-limit bucket for one account's password-reset requests.
 *
 * The identifier is the account the request names, so one account exhausting its
 * allowance cannot deny another — and the address the platform shares cannot
 * deny anybody. The email address itself is never written to a key or a log.
 *
 * @param {string} identifier normalised account identifier (trimmed, lowercased)
 * @param {string} [secret] HMAC key; defaults to the configured secret
 * @returns {string} `reset-account:<64 hex characters>`
 * @throws {Error} when no secret is available
 */
export function deriveForgotPasswordRateLimitKey(
  identifier,
  secret = config.rateLimit?.keySecret,
) {
  return deriveScopedKey('reset-account', identifier, secret);
}
