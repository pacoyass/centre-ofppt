import "server-only";
import { cookies } from "next/headers";
import { config } from "../config";
import {
  ACCESS_TOKEN_COOKIE_MS,
  sessionCookieAttributes,
} from "./session-policy";

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:5000/api";

/**
 * The API could not answer, so whether this token is valid is **unknown**.
 *
 * Distinct from "invalid" on purpose. `decrypt` used to answer `null` for both,
 * which made an unreachable API indistinguishable from a revoked token - and the
 * session-check route turned that into `isLoggedIn: false`, so a backend blip
 * bounced a signed-in user to the login page. The two states need different
 * answers: invalid means log out, unknown means keep what you have and try again.
 *
 * Nothing downstream may treat this as a logout. It carries a `reason` for the
 * log line and the original cause, never a token or a response body.
 */
export class SessionBackendUnavailableError extends Error {
  constructor(reason, options = {}) {
    super(`Session backend unavailable: ${reason}`, options);
    this.name = "SessionBackendUnavailableError";
    this.reason = reason;
  }
}

/** 5xx is the API failing, not the caller being unauthorised. */
const isServerError = (status) => status >= 500;

/**
 * Validates the token by calling the backend session-status endpoint.
 *
 * Three outcomes, not two:
 * - a 2xx with a user → that user (the token is valid)
 * - a 4xx → `null` (the token is not valid; this is a real answer)
 * - no answer, or a 5xx → **throws** `SessionBackendUnavailableError`
 *
 * The third case used to collapse into `null`. Swallowing it here is what lost
 * the information before anything could act on it, so it is thrown as far as the
 * caller will let it travel.
 */
export async function decrypt(token) {
  if (!token) return null;

  let res;
  try {
    res = await fetch(`${API_BASE_URL}/auth/session-status`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
  } catch (error) {
    // No response at all: DNS, refused connection, timeout, TLS.
    throw new SessionBackendUnavailableError("session-status unreachable", {
      cause: error,
    });
  }

  if (isServerError(res.status)) {
    throw new SessionBackendUnavailableError(
      `session-status answered ${res.status}`,
    );
  }

  // A 4xx is the API telling us the token is not acceptable. That is an answer.
  if (!res.ok) return null;

  try {
    const json = await res.json();
    return json?.data?.user ?? null;
  } catch (error) {
    // A 2xx with an unreadable body is a broken API, not a verdict on the token.
    throw new SessionBackendUnavailableError("session-status body unreadable", {
      cause: error,
    });
  }
}

/**
 * Frontend session creation (Setting cookies).
 */
export async function createSession(
  refreshToken,
  accessToken,
  rememberMe = false,
  sessionExpiresAt = null,
) {
  const cookieStore = await cookies();

  cookieStore.set("refreshToken", refreshToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    // Remembered → `expires` at the session row's own deadline (O-4); otherwise no
    // `expires` at all, so the browser drops it on close (the backend session
    // still ends after 12h).
    ...sessionCookieAttributes(rememberMe, sessionExpiresAt),
  });

  cookieStore.set("accessToken", accessToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    expires: new Date(Date.now() + ACCESS_TOKEN_COOKIE_MS),
    sameSite: "lax",
    path: "/",
  });
}

/**
 * Frontend session deletion.
 */
export async function deleteSession() {
  const cookieStore = await cookies();
  cookieStore.delete("refreshToken");
  cookieStore.delete("accessToken");
}

/**
 * The middleware's and the auth actions' view of `decrypt`, and the one place
 * that absorbs `SessionBackendUnavailableError`.
 *
 * Both callers sit outside a `try` (`proxy.js:125` before the refresh block,
 * `actions/auth.js:292` before its own), and both already branch on a falsy
 * result: the middleware redirects a request it cannot verify and the action
 * falls through to a refresh. Letting the error escape here would turn every
 * navigation during an outage into an unhandled rejection, which is a wider
 * change than the session-check contract this work was scoped to - so the
 * middleware keeps its existing behaviour and `null` keeps its existing meaning
 * *at this boundary only*.
 *
 * The information is not lost, it is not propagated here: `verifySession` calls
 * `decrypt` directly, which is what lets the route answer 503.
 */
export async function verifyAccessToken(token) {
  try {
    return await decrypt(token);
  } catch (error) {
    if (error instanceof SessionBackendUnavailableError) return null;
    throw error;
  }
}

/**
 * Background refresh utility for the DAL/Middleware.
 */
export async function refreshAccessOnly() {
  try {
    const cookieStore = await cookies();
    const refreshToken = cookieStore.get("refreshToken")?.value;

    if (!refreshToken) return { success: false, error: "No refresh token" };

    const origin = config.APP_URL;
    let response;
    try {
      response = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: "POST",
        headers: {
          Origin: origin,
          "Content-Type": "application/json",
          Cookie: `refreshToken=${refreshToken}`,
        },
        // C2: the token travels in the body as well as the cookie. The backend
        // prefers the body, which is what lets the cookie stop being written.
        body: JSON.stringify({ mode: "access_only", refreshToken }),
      });
    } catch (error) {
      // Unreachable is not "your session is over". It has to travel.
      throw new SessionBackendUnavailableError("refresh unreachable", {
        cause: error,
      });
    }

    if (isServerError(response.status)) {
      throw new SessionBackendUnavailableError(
        `refresh answered ${response.status}`,
      );
    }

    // 4xx: the API answered, and the answer is that this session cannot be
    // renewed. That stays the existing `{ success: false }`.
    if (!response.ok) return { success: false, error: "Refresh failed" };

    const data = await response.json();
    if (data.status !== "success")
      return { success: false, error: "Refresh failed" };

    const newAccessToken = data.data.accessToken;
    // `decrypt` may now throw `SessionBackendUnavailableError`, which this
    // function deliberately does not absorb either.
    const decoded = await decrypt(newAccessToken);

    if (!decoded) return { success: false, error: "Invalid token" };

    return {
      success: true,
      userId: decoded.id,
      accessToken: newAccessToken,
      user: decoded,
    };
  } catch (error) {
    // The one case that must escape: the API could not be asked at all. Every
    // other failure keeps the previous `{ success: false }` shape, so callers
    // that branch on `success` are unaffected.
    if (error instanceof SessionBackendUnavailableError) throw error;

    console.error("[Session] refreshAccessOnly failed:", error);
    return { success: false, error: error.message };
  }
}
