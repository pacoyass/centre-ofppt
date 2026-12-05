import crypto from 'node:crypto';
import argon2 from 'argon2';
import { V4 } from 'paseto';
import { config } from '../config/index.js';
import { UnauthorizedError } from '../errors/errors.js';

const { sign, verify } = V4;

const privateKey = config.paseto.privateKey;
const publicKey = config.paseto.publicKey;

if (!privateKey || !publicKey) {
  throw new Error('PASETO keys are missing');
}

const TOKEN_ISSUER = config.token.issuer;
const TOKEN_AUDIENCE = config.token.audience;

if (!TOKEN_ISSUER || !TOKEN_AUDIENCE) {
  throw new Error('TOKEN_ISSUER and TOKEN_AUDIENCE must be configured');
}

export const hashPassword = async (password) => {
  // Senior Standard: Normalize Unicode and apply secret pepper
  const normalized = password.normalize('NFKC');
  const peppered = normalized + config.auth.pepper;
  return argon2.hash(peppered);
};

export const comparePassword = async (password, hash) => {
  if (!password || !hash) return false;
  const normalized = password.normalize('NFKC');
  const peppered = normalized + config.auth.pepper;
  return argon2.verify(hash, peppered);
};

export const parseExpiration = (time) => {
  const unit = time.slice(-1);
  const value = parseInt(time.slice(0, -1), 10);
  if (Number.isNaN(value) || value <= 0)
    throw new Error(`Invalid expiration format: ${time}`);
  switch (unit) {
    case 's':
      return value;
    case 'm':
      return value * 60;
    case 'h':
      return value * 3600;
    case 'd':
      return value * 86400;
    default:
      throw new Error(`Unsupported expiration unit: ${unit}`);
  }
};

export const generateAccessToken = async (payload) => {
  const lifetime = parseExpiration(config.jwt.accessExpires);
  const expDate = new Date(Date.now() + lifetime * 1000);

  const tokenPayload = {
    ...payload,
    iss: TOKEN_ISSUER,
    aud: TOKEN_AUDIENCE,
    exp: expDate.toISOString(),
    iat: new Date().toISOString(),
    nonce: crypto.randomBytes(16).toString('hex'),
  };

  return await sign(tokenPayload, privateKey);
};

export const generateRefreshToken = async (payload, expiresIn) => {
  const lifetime = parseExpiration(expiresIn || config.jwt.refreshExpires);
  const expDate = new Date(Date.now() + lifetime * 1000);

  const tokenPayload = {
    ...payload,
    iss: TOKEN_ISSUER,
    aud: TOKEN_AUDIENCE,
    exp: expDate.toISOString(),
    iat: new Date().toISOString(),
    nonce: crypto.randomBytes(16).toString('hex'),
  };

  return await sign(tokenPayload, privateKey);
};

export const encrypt = async (userId, expiresIn) => {
  // Bridge for user's snippet compatibility
  const lifetime = parseExpiration(expiresIn);
  const expDate = new Date(Date.now() + lifetime * 1000);

  const payload = {
    userId,
    iss: TOKEN_ISSUER,
    aud: TOKEN_AUDIENCE,
    exp: expDate.toISOString(),
    iat: new Date().toISOString(),
    nonce: crypto.randomBytes(16).toString('hex'),
  };

  const token = await sign(payload, privateKey);
  return { token, exp: expDate };
};

export const decrypt = async (token) => {
  try {
    if (!token) return { success: false, error: 'Token missing' };
    const payload = await verify(token, publicKey);

    // Manual expiration check
    const exp = new Date(payload.exp).getTime();
    if (exp <= Date.now()) return { success: false, error: 'Token expired' };

    // Validate issuer
    if (!payload.iss) {
      return { success: false, error: 'Token missing issuer (iss)' };
    }
    if (payload.iss !== TOKEN_ISSUER) {
      return { success: false, error: 'Token has invalid issuer' };
    }

    // Validate audience
    if (!payload.aud) {
      return { success: false, error: 'Token missing audience (aud)' };
    }
    if (payload.aud !== TOKEN_AUDIENCE) {
      return { success: false, error: 'Token has invalid audience' };
    }

    return { success: true, data: { ...payload } };
  } catch (err) {
    return { success: false, error: err.message || 'Invalid token' };
  }
};

export const verifyAccessToken = async (token) => {
  const res = await decrypt(token);
  if (!res.success) throw new UnauthorizedError('Invalid access token');
  return res.data;
};

export const verifyRefreshToken = async (token) => {
  const res = await decrypt(token);
  if (!res.success) throw new UnauthorizedError('Invalid refresh token');
  return res.data;
};

export const hashToken = (token) => {
  return crypto.createHash('sha256').update(token).digest('hex');
};

export const compareHashedToken = async (token, storedHash) => {
  const incomingHash = hashToken(token);
  return incomingHash === storedHash;
};

export const generateResetToken = () => {
  return crypto.randomBytes(32).toString('hex');
};

/**
 * Lifetime of the single-purpose token issued after a student authenticates
 * with the temporary credential. Kept short: it authorises exactly one
 * operation (setting the permanent password) and nothing else.
 */
const STUDENT_SETUP_TOKEN_TTL = '15m';

/**
 * Purpose claim that marks a token as "finish mandatory student setup".
 *
 * The value is deliberately *not* a session token: it carries no `sessionId`,
 * so `authenticate` refuses it with `AUTH_NO_SESSION` (C-10). That is what
 * keeps protected features unreachable before setup is complete — the block is
 * structural, not a policy check that could be forgotten on a new route.
 */
export const STUDENT_SETUP_TOKEN_PURPOSE = 'student_setup';

/** Length of the generated temporary password. */
const TEMPORARY_PASSWORD_LENGTH = 16;

/**
 * Draws one character from `alphabet` using the CSPRNG.
 *
 * `crypto.randomInt` is used rather than `Math.random` so the credential (and
 * the shuffle that follows) cannot be predicted from earlier output.
 *
 * @param {string} alphabet
 * @returns {string}
 */
const pickRandomChar = (alphabet) =>
  alphabet[crypto.randomInt(alphabet.length)];

/**
 * Generates the one-time credential handed to a newly created student.
 *
 * The value always satisfies the login-side password policy — at least 12
 * characters with an uppercase letter, a lowercase letter, a digit and a
 * special character — without a rejection-sampling loop: one character is
 * seeded from each required class, the remainder are drawn from the union, and
 * a Fisher-Yates pass (also CSPRNG-driven) removes the positional bias that
 * seeding would otherwise leave behind.
 *
 * The caller owns the secret: hash it before it is stored, return it in
 * exactly one response, and never write it to a log, an audit `details` object
 * or a serialized payload.
 *
 * @returns {string} plaintext temporary password
 */
export const generateTemporaryPassword = () => {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const special = '!@#$%^&*()-_=+';
  const alphabet = upper + lower + digits + special;

  const chars = [
    pickRandomChar(upper),
    pickRandomChar(lower),
    pickRandomChar(digits),
    pickRandomChar(special),
  ];

  while (chars.length < TEMPORARY_PASSWORD_LENGTH) {
    chars.push(pickRandomChar(alphabet));
  }

  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }

  return chars.join('');
};

/**
 * Issues the single-purpose setup token for a student whose account still
 * carries a temporary credential.
 *
 * Signed with the same PASETO key as every other token, but without a
 * `sessionId` claim, which is what makes it unusable as a session.
 *
 * @param {string} userId
 * @returns {Promise<string>} PASETO v4.local setup token
 */
export const generateSetupToken = async (userId) => {
  const lifetime = parseExpiration(STUDENT_SETUP_TOKEN_TTL);
  const expDate = new Date(Date.now() + lifetime * 1000);

  return await sign(
    {
      userId,
      purpose: STUDENT_SETUP_TOKEN_PURPOSE,
      iss: TOKEN_ISSUER,
      aud: TOKEN_AUDIENCE,
      exp: expDate.toISOString(),
      iat: new Date().toISOString(),
      nonce: crypto.randomBytes(16).toString('hex'),
    },
    privateKey,
  );
};

/**
 * Verifies a setup token and returns its payload.
 *
 * Rejects anything that is not a well-formed, unexpired, correctly-addressed
 * token carrying the setup purpose — including a genuine *access* token, so
 * this endpoint cannot be driven by a normal session.
 *
 * @param {string} token
 * @returns {Promise<{ userId: string }>}
 * @throws {UnauthorizedError}
 */
export const verifySetupToken = async (token) => {
  const result = await decrypt(token);

  if (!result.success) {
    throw new UnauthorizedError(
      'Invalid or expired setup token',
      'AUTH_INVALID',
    );
  }

  if (result.data?.purpose !== STUDENT_SETUP_TOKEN_PURPOSE) {
    throw new UnauthorizedError(
      'Invalid or expired setup token',
      'AUTH_INVALID',
    );
  }

  if (!result.data.userId) {
    throw new UnauthorizedError(
      'Invalid or expired setup token',
      'AUTH_INVALID',
    );
  }

  return { userId: result.data.userId };
};
