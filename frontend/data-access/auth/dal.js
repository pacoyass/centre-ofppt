import { cookies, headers } from "next/headers";
import { cache } from "react";
import "server-only";

import { getCsrfConfig } from "../../lib/actions";
import { decrypt, refreshAccessOnly } from "../../lib/auth/session";
import { config } from "../../lib/config";
import {
  mapToActivityLogDTO,
  mapToAvatarDTO,
  mapToInvitationAcceptanceDTO,
  mapToInvitationStatusDTO,
  mapToPasskeyDTO,
  mapToProfileDTO,
  mapToSessionDTO,
  mapToSuspensionAppealGrantDTO,
  mapToSuspensionAppealStatusDTO,
} from "./dto";

const REFRESH_THRESHOLD_MS = 15_000; // 15s proactive refresh limit
const inFlightRefresh = new Map();

function getTokenDuration(expIso) {
  if (!expIso) return -1;
  const t = new Date(expIso).getTime();
  if (Number.isNaN(t)) return -1;
  return t - Date.now();
}

function isExpiringSoon(expIso, thresholdMs = REFRESH_THRESHOLD_MS) {
  const dur = getTokenDuration(expIso);
  if (dur <= 0) return true;
  return dur <= thresholdMs;
}

async function dedupeRefresh(userId, fn) {
  const key = String(userId);
  if (inFlightRefresh.has(key)) return inFlightRefresh.get(key);
  const p = fn().finally(() => inFlightRefresh.delete(key));
  inFlightRefresh.set(key, p);
  return p;
}

/**
 * Reconciles the session state for the current request.
 * Uses React cache() for per-request memoization.
 */
export const verifySession = cache(async () => {
  const cookieStore = await cookies();
  const headersList = await headers();

  // Check Authorization header first (set by Middleware on refresh)
  const authHeader = headersList.get("authorization");
  const headerToken = authHeader?.startsWith("Bearer ")
    ? authHeader.split(" ")[1]
    : null;

  // Fallback to cookie
  const cookieToken = cookieStore.get("accessToken")?.value;
  const accessToken = headerToken || cookieToken;
  const refreshToken = cookieStore.get("refreshToken")?.value;

  if (!refreshToken) return { isAuth: false, userId: null };

  // Case 1: No access token but refresh token exists -> Emergency refresh
  if (!accessToken && refreshToken) {
    const result = await refreshAccessOnly();
    if (!result.success) return { isAuth: false, userId: null };
    return {
      isAuth: true,
      userId: result.userId,
      accessToken: result.accessToken,
      role: result.user?.role,
    };
  }

  // Case 2: Verify existing token
  const accessDecoded = await decrypt(accessToken);
  if (!accessDecoded) {
    if (refreshToken) {
      const result = await refreshAccessOnly();
      if (!result.success) return { isAuth: false, userId: null };
      return {
        isAuth: true,
        userId: result.userId,
        accessToken: result.accessToken,
        role: result.user?.role,
      };
    }
    return { isAuth: false, userId: null };
  }

  // Case 3: Proactive Background Refresh
  if (isExpiringSoon(accessDecoded.exp)) {
    try {
      const result = await dedupeRefresh(accessDecoded.id, async () => {
        return await refreshAccessOnly();
      });
      if (result.success) {
        return {
          isAuth: true,
          userId: result.userId,
          accessToken: result.accessToken,
          role: result.user?.role,
        };
      }
    } catch (err) {
      console.warn("[DAL] Proactive refresh background error:", err.message);
    }
  }

  return {
    isAuth: true,
    userId: accessDecoded.userId,
    accessToken: accessToken,
    role: accessDecoded.role,
  };
});

/**
 * Higher-level data fetchers that leverage verifySession()
 */
export const getUser = cache(async () => {
  const session = await verifySession();
  if (!session.isAuth) return null;

  try {
    const headersList = await headers();
    const userAgent = headersList.get("user-agent") || "";

    const response = await fetch(`${config.API_BASE_URL}/users/profile`, {
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        "Content-Type": "application/json",
        "User-Agent": userAgent,
      },
      next: { revalidate: 0 },
    });

    if (!response.ok) return null;
    const data = await response.json();

    return data?.data?.user ? mapToProfileDTO(data.data.user) : null;
  } catch (error) {
    console.error("[DAL] getUser Error:", error);
    return null;
  }
});

/**
 * Authorised GET against the backend. Returns the parsed body or an error
 * string; network and HTTP failures are never reported as an empty list.
 */
async function authorizedGet(path, session) {
  const headersList = await headers();
  const userAgent = headersList.get("user-agent") || "";

  const response = await fetch(`${config.API_BASE_URL}${path}`, {
    headers: {
      Authorization: `Bearer ${session.accessToken}`,
      "Content-Type": "application/json",
      "User-Agent": userAgent,
    },
    next: { revalidate: 0 },
  });

  if (!response.ok) {
    return { error: `Request failed with status ${response.status}` };
  }

  return { data: await response.json() };
}

/**
 * Fetches one collection and keeps the failure reason, so callers can render
 * an error state instead of an empty (successful-looking) list.
 */
async function fetchCollection({ path, mapper, select, label }) {
  const session = await verifySession();
  if (!session.isAuth) return { data: [], error: "not-authenticated" };

  try {
    const { data, error } = await authorizedGet(path, session);
    if (error) {
      console.error(`[Auth DAL] ${label} failed:`, error);
      return { data: [], error };
    }

    const raw = select ? select(data) : data?.data;
    const list = Array.isArray(raw) ? raw : [];
    return { data: list.map(mapper).filter(Boolean), error: null };
  } catch (error) {
    console.error(`[Auth DAL] ${label} failed:`, error);
    return { data: [], error: error.message || "request-failed" };
  }
}

/**
 * Activity log: Security event history.
 */
const getActivityLogsResult = cache(() =>
  fetchCollection({
    path: "/auth/activity",
    mapper: mapToActivityLogDTO,
    select: (data) => data.data?.logs || data.data,
    label: "getActivityLogs",
  }),
);

export const getActivityLogs = cache(
  async () => (await getActivityLogsResult()).data,
);

/**
 * Session management: List active devices/sessions.
 */
const getActiveSessionsResult = cache(() =>
  fetchCollection({
    path: "/auth/devices",
    mapper: mapToSessionDTO,
    label: "getActiveSessions",
  }),
);

export const getActiveSessions = cache(
  async () => (await getActiveSessionsResult()).data,
);

/**
 * Passkeys management: List enrolled WebAuthn authenticators.
 */
const getPasskeysResult = cache(() =>
  fetchCollection({
    path: "/auth/passkeys",
    mapper: mapToPasskeyDTO,
    label: "getPasskeys",
  }),
);

export const getPasskeys = cache(async () => (await getPasskeysResult()).data);

/**
 * A-1-i: one read for the security page that preserves which resources could
 * not be loaded. `errors` values are `null` when the resource was fetched.
 */
export const getSecuritySnapshot = cache(async () => {
  const [logs, sessions, passkeys] = await Promise.all([
    getActivityLogsResult(),
    getActiveSessionsResult(),
    getPasskeysResult(),
  ]);

  return {
    logs: logs.data,
    sessions: sessions.data,
    passkeys: passkeys.data,
    errors: {
      logs: logs.error,
      sessions: sessions.error,
      passkeys: passkeys.error,
    },
  };
});

/**
 * Registers this browser for "new login detected" push notifications
 * (`POST /auth/mfa/push/subscribe`).
 *
 * The backend upserts on `endpoint`, so re-registering the same browser is
 * idempotent rather than an error.
 *
 * A mutation, so it re-verifies the session inside the transport rather than
 * trusting the page that rendered the button — a Server Action is reachable by
 * a direct POST, not only through the UI — and it carries the CSRF token the
 * backend requires for a cookie-authenticated write, matching the convention
 * already proven by `acceptInvitation`.
 *
 * The subscription object is written and never read back, so it is not mapped
 * to a DTO: there is nothing to hand outward.
 */
export async function subscribePushDAL(subscription) {
  const session = await verifySession();
  if (!session.isAuth) return { error: "not-authenticated" };

  const csrfConfig = await getCsrfConfig();
  if (csrfConfig.message) return { error: csrfConfig.message };

  const headersList = await headers();
  const userAgent = headersList.get("user-agent") || "";

  try {
    const response = await fetch(
      `${config.API_BASE_URL}/auth/mfa/push/subscribe`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfConfig.csrfToken,
          Cookie: csrfConfig.cookieHeader,
          "User-Agent": userAgent,
          // C0: carry the credential explicitly instead of leaving the backend to
          // find the access token inside the forwarded cookie. Additive — the
          // cookie still travels, so nothing changes until the backend stops
          // writing it (Stage C, step 5).
          Authorization: `Bearer ${session.accessToken}`,
        },
        body: JSON.stringify({ subscription }),
        cache: "no-store",
      },
    );

    const body = await response.json().catch(() => ({}));

    if (!response.ok) {
      return {
        error: body.message || `Request failed with status ${response.status}`,
      };
    }

    return { data: { message: body.message } };
  } catch (error) {
    console.error("[Auth DAL] subscribePush failed:", error);
    return { error: "network" };
  }
}

/**
 * Uploads the signed-in account's avatar and returns only the mapped URL.
 *
 * ## Why the transport lives here
 *
 * The action used to `fetch` this route itself, which meant session and CSRF were
 * resolved in the action while the raw backend envelope (`data.data.avatarUrl`) was
 * also handled there. AGENTS.md Data Security rule 4 puts both of those in the DAL
 * because a Server Action is independently reachable by direct POST: a page-level
 * guard proves nothing about it. This mirrors `subscribePushDAL` above, including
 * the `Bearer` header the backend expects alongside the forwarded cookie.
 *
 * ## The contract is unchanged
 *
 * `POST /api/users/avatar`, multipart, field name `avatar` — the backend reads it
 * with `upload.single("avatar")` and enforces the size, MIME and content-type rules
 * itself (`upload-security.test.js`). Nothing about those limits is duplicated or
 * relaxed here; the `FormData` is forwarded as the browser built it, so `fetch`
 * derives the multipart boundary and no `Content-Type` is set by hand.
 *
 * Success is the backend's own `status: "success"`, as before. Failure returns the
 * backend's message verbatim so the form can render it next to the control, and a
 * thrown request collapses to `"network"` rather than leaking the exception.
 */
export async function uploadAvatarDAL(formData) {
  const session = await verifySession();
  if (!session.isAuth) return { error: "not-authenticated" };

  const csrfConfig = await getCsrfConfig();
  if (csrfConfig.message) return { error: csrfConfig.message };

  try {
    const response = await fetch(`${config.API_BASE_URL}/users/avatar`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        "X-CSRF-Token": csrfConfig.csrfToken,
        Cookie: csrfConfig.cookieHeader,
      },
      body: formData,
      cache: "no-store",
    });

    const body = await response.json().catch(() => ({}));

    if (body.status === "success") {
      return { data: mapToAvatarDTO(body.data) };
    }

    return { error: body.message || "Failed to update avatar." };
  } catch (error) {
    console.error("[Auth DAL] uploadAvatar failed:", error);
    return { error: "network" };
  }
}

/**
 * Removes this browser's push subscription on the server.
 *
 * The browser also calls `PushSubscription.unsubscribe()`. Both halves are
 * required and they are not interchangeable: the local call alone leaves the
 * row behind, so the backend keeps pushing to a dead endpoint and every send
 * fails silently; the server call alone leaves the browser subscribed, so the
 * UI would claim a state the device is not in.
 *
 * `204` means deleted and `404` means there was nothing to delete — the second
 * is not an error here, it is the state the caller asked for.
 */
export async function unsubscribePushDAL(endpoint) {
  const session = await verifySession();
  if (!session.isAuth) return { error: "not-authenticated" };

  const csrfConfig = await getCsrfConfig();
  if (csrfConfig.message) return { error: csrfConfig.message };

  const headersList = await headers();
  const userAgent = headersList.get("user-agent") || "";

  try {
    const response = await fetch(
      `${config.API_BASE_URL}/auth/mfa/push/subscribe?endpoint=${encodeURIComponent(endpoint)}`,
      {
        method: "DELETE",
        headers: {
          "X-CSRF-Token": csrfConfig.csrfToken,
          Cookie: csrfConfig.cookieHeader,
          "User-Agent": userAgent,
          // C0: see `subscribePushDAL`.
          Authorization: `Bearer ${session.accessToken}`,
        },
        cache: "no-store",
      },
    );

    if (response.ok || response.status === 404) {
      return { data: { removed: response.status !== 404 } };
    }

    const body = await response.json().catch(() => ({}));

    return {
      error: body.message || `Request failed with status ${response.status}`,
    };
  } catch (error) {
    console.error("[Auth DAL] unsubscribePush failed:", error);
    return { error: "network" };
  }
}

// ---------------------------------------------------------------------------
// Invitation acceptance (public by design)
//
// A first-time invitee holds no session, so the session-gated helpers above
// cannot serve the acceptance page: `verifySession()` is deliberately NOT
// called here. The token is the credential, and the backend hashes it before
// touching the database, so these transports carry no authority of their own.
//
// Both are POSTs so the token stays out of request lines, access logs and
// referrers, and both carry the anonymous CSRF token because the backend
// protects every mutation — the same handshake login already performs.
// ---------------------------------------------------------------------------

/**
 * Reads what an invitation link currently means.
 *
 * Read-only: the backend never consumes or mutates the invitation here.
 *
 * @param {string} token raw token from the acceptance URL
 * @returns {Promise<{ data?: { state: string, roleName: string|null }, error?: string }>}
 */
export async function getInvitationStatusDAL(token) {
  const csrfConfig = await getCsrfConfig();
  if (csrfConfig.message) return { error: csrfConfig.message };

  try {
    const response = await fetch(`${config.API_BASE_URL}/auth/invites/status`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfConfig.csrfToken,
        Cookie: csrfConfig.cookieHeader,
      },
      body: JSON.stringify({ token }),
      cache: "no-store",
    });

    const body = await response.json().catch(() => ({}));

    if (!response.ok) {
      return {
        error: body.message || `Request failed with status ${response.status}`,
      };
    }

    return { data: mapToInvitationStatusDTO(body.data) };
  } catch (error) {
    console.error("[Auth DAL] getInvitationStatus failed:", error);
    return { error: "network" };
  }
}

/**
 * Completes an invitation for a first-time invitee: the backend creates the
 * account from the stored invitation, grants its role and consumes the token.
 *
 * No session is issued by this call, and none is required — the invitee signs
 * in through the normal login afterwards.
 *
 * @param {{ token: string, password: string }} input
 * @returns {Promise<{ data?: { roleName: string|null }, message?: string, error?: string, status?: number }>}
 */
export async function completeInvitationDAL({ token, password }) {
  const csrfConfig = await getCsrfConfig();
  if (csrfConfig.message) return { error: csrfConfig.message };

  const headersList = await headers();
  const userAgent = headersList.get("user-agent") || "";

  try {
    const response = await fetch(
      `${config.API_BASE_URL}/auth/invites/complete`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfConfig.csrfToken,
          Cookie: csrfConfig.cookieHeader,
          "User-Agent": userAgent,
        },
        body: JSON.stringify({ token, password }),
        cache: "no-store",
      },
    );

    const body = await response.json().catch(() => ({}));

    if (!response.ok) {
      return {
        error: body.message || `Request failed with status ${response.status}`,
        status: response.status,
      };
    }

    return {
      data: mapToInvitationAcceptanceDTO(body.data),
      message: typeof body.message === "string" ? body.message : undefined,
    };
  } catch (error) {
    console.error("[Auth DAL] completeInvitation failed:", error);
    return { error: "network" };
  }
}

async function postSuspensionAppeal(path, payload) {
  const csrf = await getCsrfConfig();
  if (csrf.message) return { error: csrf.message };

  try {
    const response = await fetch(
      `${config.API_BASE_URL}/auth/suspension-appeal/${path}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrf.csrfToken,
          Cookie: csrf.cookieHeader,
        },
        body: JSON.stringify(payload),
        cache: "no-store",
      },
    );
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.status !== "success") {
      return { error: "Unable to verify this appeal link." };
    }
    return { data: body.data };
  } catch (error) {
    console.error("[Auth DAL] Suspension appeal request failed:", error);
    return { error: "Unable to reach the account service." };
  }
}

/** Read-only: checking a link never consumes it, so mail scanners are harmless. */
export async function inspectSuspensionAppealLinkDAL(token) {
  if (typeof token !== "string" || !token || token.length > 256) {
    return { data: { valid: false } };
  }
  const result = await postSuspensionAppeal("status", { token });
  return result.error
    ? result
    : { data: mapToSuspensionAppealStatusDTO(result.data) };
}

/** Exchanges the email-link token for a short-lived, restricted page grant. */
export async function exchangeSuspensionAppealLinkDAL(token) {
  if (typeof token !== "string" || !token || token.length > 256) {
    return { data: { valid: false, grantToken: null, expiresAt: null } };
  }
  const result = await postSuspensionAppeal("confirm", { token });
  return result.error
    ? result
    : { data: mapToSuspensionAppealGrantDTO(result.data) };
}

/** Revalidates the server-only grant cookie against current account status. */
export async function validateSuspensionAppealGrantDAL(grantToken) {
  if (
    typeof grantToken !== "string" ||
    !grantToken ||
    grantToken.length > 256
  ) {
    return { valid: false };
  }
  const result = await postSuspensionAppeal("grant-status", { grantToken });
  if (result.error) return { valid: false };
  return mapToSuspensionAppealStatusDTO(result.data);
}
