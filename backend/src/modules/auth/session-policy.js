/**
 * How long a sign-in lasts — one place, so the refresh token, the database
 * session and the cookie can never disagree again.
 *
 * Before this module the three were written out separately and drifted:
 * without "remember me" the cookie and the database session expired after
 * 2 hours while the refresh token itself was minted with the `TOKEN_REFRESH_TTL`
 * fallback (7 days), so a stolen token stayed cryptographically valid long
 * after its session was gone.
 *
 * Remembered      → 30 days: persistent cookie, 30-day session, `30d` token.
 * Not remembered  → 12 hours: *session* cookie (the browser drops it on close),
 *                   12-hour session, `12h` token — so a browser left open
 *                   overnight does not stay signed in indefinitely.
 */

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "Remember me" was ticked: a persistent 30-day session. */
export const REMEMBERED_SESSION_MS = 30 * DAY;

/** No "remember me": the cookie is a session cookie and the server agrees. */
export const SESSION_ONLY_MS = 12 * HOUR;

/** Session lifetime in milliseconds, for cookie `maxAge` and `expiresAt`. */
export const sessionLifetimeMs = (rememberMe) =>
  rememberMe ? REMEMBERED_SESSION_MS : SESSION_ONLY_MS;

/**
 * Lifetime handed to `generateRefreshToken`, in the `<n><s|m|h|d>` form that
 * `parseExpiration` accepts. Must mirror `sessionLifetimeMs`.
 */
export const refreshTokenTtl = (rememberMe) => (rememberMe ? '30d' : '12h');

/** Expiry timestamp stored on the `refreshToken` row. */
export const sessionExpiresAt = (rememberMe, from = Date.now()) =>
  new Date(from + sessionLifetimeMs(rememberMe));

/**
 * The one cookie attribute this policy decides, meant to be spread into an
 * existing options object:
 *
 *   res.cookie('refreshToken', token, { httpOnly: true, ...sessionCookieAttributes(rememberMe) })
 *
 * Remembered → a persistent cookie that survives a browser restart.
 * Otherwise → `{}`, so no `maxAge`/`expires` is written and the browser treats
 * it as a session cookie. That is the whole point of not ticking the box.
 */
export const sessionCookieAttributes = (rememberMe) =>
  rememberMe ? { maxAge: REMEMBERED_SESSION_MS } : {};
