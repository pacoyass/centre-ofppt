/**
 * How long a sign-in lasts in the browser — the mirror of
 * `backend/src/modules/auth/session-policy.js`.
 *
 * Keep the two files in step: this one decides the cookie the browser actually
 * keeps (a server action here sets it, and `proxy.js` re-sets it on every
 * refresh), while the backend decides the refresh token's own lifetime and the
 * stored session. They disagreed before this module existed — the backend
 * rotated a 2-hour session while the cookie was written with a 2-hour `expires`
 * even when the box was not ticked, so "remember me" off did not behave like a
 * session.
 *
 * Remembered      → 30 days, persistent cookie.
 * Not remembered  → 12 hours, and no `expires`/`maxAge` at all, which makes the
 *                   browser drop the cookie on close.
 */

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** "Remember me" ticked: a persistent 30-day session, same as the backend. */
export const REMEMBERED_SESSION_MS = 30 * DAY_MS;

/** No "remember me": session cookie, 12-hour server-side session. */
export const SESSION_ONLY_MS = 12 * HOUR_MS;

/**
 * Access-token cookie lifetime. Mirrors `TOKEN_ACCESS_TTL` (10m) in the backend
 * `.env`: the cookie may outlive the token, never the other way round.
 *
 * The two values are kept equal on purpose. They were 15m before the owner
 * settled `T1` at 10 minutes (DEC-6 `O-1`), and a cookie that outlives the token
 * is a window where the browser still presents a credential the backend has
 * already stopped honouring.
 *
 * Deriving this from the token's own `exp` was considered and deferred: it would
 * remove the duplication at the cost of decoding the token in two places.
 */
export const ACCESS_TOKEN_COOKIE_MS = 10 * MINUTE_MS;

/** Session lifetime in milliseconds, for scripts and tests that need a number. */
export const sessionLifetimeMs = (rememberMe) =>
  rememberMe ? REMEMBERED_SESSION_MS : SESSION_ONLY_MS;

/**
 * The one option this policy decides, meant to be spread into an existing
 * cookie-options object:
 *
 *   cookieStore.set("refreshToken", token, { httpOnly: true, ...sessionCookieAttributes(rememberMe, sessionExpiresAt) })
 *
 * Remembered → `expires` at the session row's **own** deadline, which the backend
 * returns as `sessionExpiresAt` (O-4). Writing `now + 30 days` instead is what let
 * a rotation hand the browser a cookie for a session the server had already ended:
 * the row inherits its parent's deadline, so the cookie has to inherit it too.
 * Without a deadline the full remembered span is used, which is only right at
 * login — every caller passes one, and a guard test pins that.
 *
 * Otherwise → `{}`, so no `expires` or `maxAge` is written and the cookie dies
 * with the browser session. That is the whole point of not ticking the box.
 */
export const sessionCookieAttributes = (rememberMe, sessionExpiresAt) =>
  rememberMe
    ? {
        expires: sessionExpiresAt
          ? new Date(sessionExpiresAt)
          : new Date(Date.now() + REMEMBERED_SESSION_MS),
      }
    : {};
