import { BadRequestError } from '../errors/errors.js';
import { checkPasswordBreach } from './hibp.service.js';
import { logger } from './logger.js';

/**
 * Blocking breach control for a password a user has actually chosen.
 *
 * This is additive to the 12-character OWASP `passwordSchema`, never a
 * replacement for it: the schema runs first at the edge, this runs second
 * against HIBP before the password is hashed.
 *
 * Fail-open on purpose. HIBP is a third party, and a password change must not
 * fail because that third party is unreachable — `checkPasswordBreach` reports
 * that case as `error`, which is logged and then ignored.
 *
 * Placement matters as much as the check: callers run this BEFORE consuming a
 * single-use reset token or writing the new hash, so a rejected password leaves
 * the user holding a still-valid reset link.
 *
 * @param {string} password plaintext candidate, before hashing
 * @returns {Promise<{checked: boolean, breachCount: number|null}>}
 * @throws {BadRequestError} when the password is known to be breached
 */
export async function assertPasswordNotBreached(password) {
  const { isBreached, breachCount, error } =
    await checkPasswordBreach(password);

  if (error) {
    logger.warn('Breach check unavailable; allowing the password change', {
      error,
    });
    return { checked: false, breachCount: null };
  }

  if (isBreached) {
    // A 400 with no explicit code derives the documented `BAD_REQUEST` code,
    // and the message is safe to display: it states the rule, not the value.
    throw new BadRequestError(
      'This password appeared in a known data breach. Choose a different one.',
    );
  }

  return { checked: true, breachCount: breachCount ?? 0 };
}
