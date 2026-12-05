/**
 * Resolution of the key-derivation secret used by the rate limiters whose
 * partition is the resource being protected rather than the caller's address:
 * invitation completion, password-reset completion, and password-reset requests.
 *
 * Those limiters partition by the value a caller must already hold or name — an
 * invitation token, a reset token, an account — and key that partition on
 * `HMAC-SHA-256(RATE_LIMIT_KEY_SECRET, value)`. Unlike an address-keyed bucket,
 * whose input is public and needs no secret, these inputs are secret material,
 * so the digest is keyed: possession of a Redis dump (or of the limiter's own key
 * space) no longer reveals a value that can be matched against a stored token or
 * a named account offline, and the key space cannot be enumerated without the
 * secret. Where the value is also stored hashed (`password_reset_tokens.token`,
 * `team_invitations.tokenHash` are unkeyed SHA-256 digests), keying is what stops
 * the bucket name from being byte-identical to a database column.
 *
 * Three properties matter more than the shape of the string:
 *
 * 1. There is no implicit production fallback. A deployment that forgets to set
 *    the secret must refuse to start, because a predictable key would let an
 *    attacker compute the bucket for any token they hold — and the whole point of
 *    keying the digest is that the key space is not public.
 * 2. The value must be shared by every API instance that shares the Redis
 *    rate-limit store. A different secret is a different bucket for the same
 *    token, which silently multiplies the effective allowance.
 * 3. Rotating the secret changes every derived key, so all in-flight counters are
 *    abandoned and the effective counters reset. That is acceptable (it only ever
 *    *loosens* a limit transiently) but it must be a deliberate act, not a
 *    surprise during an incident.
 *
 * Development keeps a documented constant so a fresh checkout runs without
 * configuration — and that constant is refused in production, so the
 * convenience cannot follow a deployment.
 *
 * Entropy here is assessed structurally (length, character-class variety, and
 * absence of a short repeating period), not measured. A string's entropy cannot
 * be derived from the string itself; these checks reject the realistic failure
 * modes — a truncated value, a single repeated character, a copied placeholder —
 * while accepting any genuinely random 32+ character secret, hex included.
 */

/**
 * The development-only key. Public by construction: it exists so `npm run dev`
 * works without configuration, and it is rejected outright in production.
 */
export const DEVELOPMENT_RATE_LIMIT_KEY_SECRET =
  'topos-development-only-rate-limit-key-not-for-production';

const MIN_LENGTH = 32;
const MIN_CHARACTER_CLASSES = 2;

/** A secret that is a short block repeated to reach the length limit. */
const REPEATED_BLOCK = /^(.{1,16})\1+$/;

/**
 * Placeholders that ship in `.env.example`, in docs, or that operators type by
 * reflex. Rejected in production only: a development checkout may legitimately
 * copy the example file.
 */
const PLACEHOLDER_PATTERN =
  /(generate|changeme|change[_-]?me|placeholder|your[_-]|example|dummy|xxxx)/i;

/**
 * Counts how many of the four character classes appear in the value.
 * @param {string} value
 * @returns {number} 0-4
 */
function countCharacterClasses(value) {
  let classes = 0;
  if (/[a-z]/.test(value)) classes += 1;
  if (/[A-Z]/.test(value)) classes += 1;
  if (/[0-9]/.test(value)) classes += 1;
  if (/[^A-Za-z0-9]/.test(value)) classes += 1;
  return classes;
}

/**
 * Resolves and validates the rate-limit key secret.
 *
 * @param {unknown} value raw `RATE_LIMIT_KEY_SECRET`
 * @param {string} nodeEnv `development` | `production` | `test`
 * @returns {string} the secret to use for HMAC key derivation
 * @throws {Error} when the value is absent in production, is the development
 *   constant, looks like a placeholder in production, is shorter than 32
 *   characters, draws on fewer than two character classes, or is a short block
 *   repeated to reach the length limit
 */
export function resolveRateLimitKeySecret(value, nodeEnv) {
  const production = nodeEnv === 'production';
  const raw = typeof value === 'string' ? value.trim() : '';

  if (raw === '') {
    if (production) {
      throw new Error(
        'RATE_LIMIT_KEY_SECRET is required in production: set it to at least 32 ' +
          'random characters (for example `node -e "console.log(' +
          "require('crypto').randomBytes(32).toString('base64url'))\"`). There is " +
          'deliberately no fallback, because a predictable key would make every ' +
          'derived rate-limit bucket computable by anyone holding the corresponding ' +
          'token.',
      );
    }
    return DEVELOPMENT_RATE_LIMIT_KEY_SECRET;
  }

  if (production && raw === DEVELOPMENT_RATE_LIMIT_KEY_SECRET) {
    throw new Error(
      'RATE_LIMIT_KEY_SECRET must not be the development placeholder in production.',
    );
  }

  if (raw.length < MIN_LENGTH) {
    throw new Error(
      `RATE_LIMIT_KEY_SECRET must be at least ${MIN_LENGTH} characters long ` +
        `(received ${raw.length}).`,
    );
  }

  if (production && PLACEHOLDER_PATTERN.test(raw)) {
    throw new Error(
      'RATE_LIMIT_KEY_SECRET must not be a placeholder value in production.',
    );
  }

  if (countCharacterClasses(raw) < MIN_CHARACTER_CLASSES) {
    throw new Error(
      'RATE_LIMIT_KEY_SECRET must mix at least two character classes ' +
        '(lowercase, uppercase, digits, symbols).',
    );
  }

  if (REPEATED_BLOCK.test(raw)) {
    throw new Error(
      'RATE_LIMIT_KEY_SECRET must not be a short block repeated to reach the ' +
        'length limit.',
    );
  }

  return raw;
}
