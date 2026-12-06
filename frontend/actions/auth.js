"use server";

import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
// ---- Data access (internal, NOT imported by components) ----
import {
  completeInvitationDAL,
  exchangeSuspensionAppealLinkDAL,
  verifySession as getSessionDAL,
  inspectSuspensionAppealLinkDAL,
  subscribePushDAL,
  unsubscribePushDAL,
  uploadAvatarDAL,
} from "@/data-access/auth/dal";
import { getCsrfConfig } from "@/lib/actions";
import { getPostLoginUrl } from "@/lib/auth/roles";
import {
  createSession,
  deleteSession,
  refreshAccessOnly,
  verifyAccessToken,
} from "@/lib/auth/session";
import { STUDENT_HOME } from "@/lib/auth/spaces";
import { config } from "@/lib/config";
import { isRetryableCsrfRejection } from "@/lib/csrf-retry";
import { clientIdentityHeaders } from "@/lib/security/client-identity";

// ---------------------------------------------------------------------------

/**
 * Single outbound seam for the API calls made from this file.
 *
 * Credential flows cannot use `apiRequest` — there is no session yet — so they
 * call `fetch` directly, thirty times. Routing them through one function is what
 * makes the signed client identity apply to all of them, instead of to whichever
 * call sites someone remembered to update.
 *
 * The identity headers are empty when the request carries no usable address (for
 * example a local run without a proxy); the API then keys on the peer address,
 * exactly as it did before this existed.
 */
async function backendFetch(url, init = {}) {
  const identity = await clientIdentityHeaders();
  const send = (headers) =>
    fetch(url, { ...init, headers: { ...headers, ...identity } });

  const response = await send(init.headers ?? {});
  if (!(await isRetryableCsrfResponse(url, response))) return response;

  // Stage D: re-handshake once and retry once. A second rejection is returned
  // untouched, and nothing here clears a cookie — a 403 is never a logout.
  const csrf = await getCsrfConfig();
  if (csrf.message) return response;

  return send({
    ...(init.headers ?? {}),
    "X-CSRF-Token": csrf.csrfToken,
    Cookie: csrf.cookieHeader,
  });
}

/**
 * `403` + `EBADCSRFTOKEN` is the only retryable rejection. The body is read from a
 * clone so the caller still receives the original response intact.
 */
async function isRetryableCsrfResponse(url, response) {
  if (response.status !== 403) return false;
  let code = null;
  try {
    code = (await response.clone().json())?.code ?? null;
  } catch {
    return false;
  }
  return isRetryableCsrfRejection(url, code);
}

// C5 / Stage C: `persistBackendCookies` lived here — it copied the backend's
// `Set-Cookie` headers into Next's jar. The backend emits no auth cookie any
// more, and `createSession` already writes both cookies from the response body,
// so the copy was redundant before it became impossible.

// The main platform URL — where users land after successful auth
/**
 * Server Action: Update Profile
 */
export async function updateProfile(_prevState, formData) {
  const session = await getSessionDAL();
  if (!session.isAuth) return { message: "Unauthorized" };

  const name = formData.get("name");
  const bio = formData.get("bio");
  const location = formData.get("location");
  const website = formData.get("website");

  try {
    const csrfConfig = await getCsrfConfig();
    if (csrfConfig.message) return csrfConfig;
    const { csrfToken, cookieHeader } = csrfConfig;

    const response = await backendFetch(
      `${config.API_BASE_URL}/users/profile`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.accessToken}`,
          "X-CSRF-Token": csrfToken,
          Cookie: cookieHeader,
        },
        body: JSON.stringify({ name, bio, location, website }),
      },
    );

    const data = await response.json();

    if (data.status === "success") {
      revalidatePath("/", "layout");
      revalidatePath("/account");
      revalidatePath("/admin/profile");
      revalidatePath("/superadmin/profile");
      return { success: true, message: "Profile updated successfully!" };
    }

    return {
      success: false,
      message: data.message || "Failed to update profile.",
    };
  } catch (_error) {
    return { success: false, message: "Identity server unreachable." };
  }
}

/**
 * Server Action: Upload Avatar
 *
 * Thin by design: the transport, the session/CSRF checks and the response mapping
 * all live in `uploadAvatarDAL`, so this action only translates the DAL's outcome
 * into form state and revalidates the three routes that render an avatar.
 *
 * The messages are the ones this action already returned, kept verbatim so the
 * wording a user sees does not change with the refactor.
 */
export async function uploadAvatar(_prevState, formData) {
  const result = await uploadAvatarDAL(formData);

  if (result.error) {
    if (result.error === "not-authenticated") {
      return { success: false, message: "Unauthorized" };
    }
    if (result.error === "network") {
      return { success: false, message: "Identity server unreachable." };
    }
    // Either the backend's own message or the CSRF-preparation message, verbatim.
    return { success: false, message: result.error };
  }

  revalidatePath("/", "layout");
  revalidatePath("/account");
  revalidatePath("/admin/profile");
  revalidatePath("/superadmin/profile");
  return {
    success: true,
    message: "Avatar updated!",
    avatarUrl: result.data.avatarUrl,
  };
}

/**
 * Server Action: Login
 */
export async function login(_prevState, formData) {
  const email = formData.get("email");
  const password = formData.get("password");
  const rememberMe = formData.get("rememberMe") === "on";
  const fingerprint = formData.get("fingerprint");
  const _formRedirectTo = formData.get("redirectTo");
  // Only the Student Space sends this. It narrows the request — the backend
  // refuses a non-student account when it is present — and its absence keeps the
  // historical behaviour, so the Teacher Space and every direct API caller are
  // unaffected.
  const space = formData.get("space") === "student" ? "student" : undefined;

  if (!email || !password) {
    return { message: "Missing credentials" };
  }

  let redirectUrl = null;
  try {
    const headersList = await headers();
    const userAgent = headersList.get("user-agent") || "";

    // 1. Get CSRF configuration
    const csrfConfig = await getCsrfConfig();
    if (csrfConfig.message) return csrfConfig;
    const { csrfToken, cookieHeader } = csrfConfig;

    // 2. Call Backend API
    const response = await backendFetch(`${config.API_BASE_URL}/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-csrf-token": csrfToken,
        Cookie: cookieHeader,
        "User-Agent": userAgent,
      },
      body: JSON.stringify({
        email,
        password,
        rememberMe,
        fingerprint,
        ...(space ? { space } : {}),
      }),
    });
    const data = await response.json();

    if (data.status === "mfa_required") {
      return {
        status: "mfa_required",
        userId: data.data.userId,
        mfaChallenge: data.data.mfaChallenge,
        message: data.data.message,
      };
    }

    if (data.status === "success" && data.data) {
      const { refreshToken, accessToken, user } = data.data;

      if (refreshToken && accessToken && user?.id) {
        // 3. Create Session
        await createSession(
          refreshToken,
          accessToken,
          rememberMe,
          data.data.sessionExpiresAt,
        );

        // 4. Success — role-based redirect by default
        // The MFA-recovery detour outranks the space: the account has to
        // re-enrol a second factor before any workspace is usable.
        if (user.mfaRecoveryPending) {
          revalidatePath("/", "layout");
          redirectUrl = "/auth/mfa-recovery-setup";
        } else if (space === "student") {
          // A student leaves through the door they came in by: the student home,
          // never `getPostLoginUrl`. That helper ranks TEACHER above USER, so a
          // dual-role account would be dropped into the teacher shell from the
          // student's own sign-in.
          revalidatePath("/", "layout");
          redirectUrl = STUDENT_HOME;
        } else {
          revalidatePath("/", "layout");
          redirectUrl = getPostLoginUrl(user);
        }
      } else {
        return { message: "Authentication succeeded but tokens are missing." };
      }
    } else {
      return { message: data.message || "Invalid credentials" };
    }
  } catch (error) {
    if (error.message === "NEXT_REDIRECT") throw error;
    console.error("[AuthAction] Login error:", error);
    return { message: "Identity server unreachable." };
  }

  if (redirectUrl) {
    redirect(redirectUrl);
  }
}

/**
 * Server Action: Logout
 */
export async function logout() {
  try {
    const cookieStore = await cookies();
    const refreshToken = cookieStore.get("refreshToken")?.value;

    if (refreshToken) {
      // The backend origin-fallback check (backend/src/index.js) requires an
      // Origin/Referer on logout, since this path is CSRF-exempt. Server
      // Actions don't send one automatically, so we forward the app URL.
      await backendFetch(`${config.API_BASE_URL}/auth/logout`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `refreshToken=${refreshToken}`,
          Origin: config.APP_URL,
          Referer: `${config.APP_URL}/`,
        },
        // C2: the token travels in the body as well as the cookie. The backend
        // prefers the body, which is what lets the cookie stop being written.
        body: JSON.stringify({ refreshToken }),
      });
    }
  } catch (error) {
    console.error("[AuthAction] Logout failed:", error);
  }

  await deleteSession();

  // Try to determine where to redirect based on current path if possible,
  // but for now, default to root or website login.
  redirect("/");
}

/**
 * Server Action: Check Session (Heartbeat)
 */
export async function checkSession() {
  const cookieStore = await cookies();
  const accessToken = cookieStore.get("accessToken")?.value;
  const refreshToken = cookieStore.get("refreshToken")?.value;

  if (!refreshToken) return false;

  if (accessToken) {
    const session = await verifyAccessToken(accessToken);
    if (session) return true;
  }

  // Trigger proactive refresh
  try {
    const result = await refreshAccessOnly();
    return result.success;
  } catch (_err) {
    return false;
  }
}

/**
 * Server Action: Revoke Device
 */
export async function revokeDevice(_prevState, formData) {
  const deviceId = formData.get("deviceId");
  const csrfConfig = await getCsrfConfig();
  if (csrfConfig.message) return csrfConfig;
  const { csrfToken, cookieHeader } = csrfConfig;

  // C0: carry the credential explicitly. `getSessionDAL()` never throws and
  // returns `isAuth: false` when there is no session, so the header is simply
  // omitted and the call behaves exactly as before — the backend still finds the
  // access token in the forwarded cookie.
  const { accessToken } = await getSessionDAL();

  try {
    const response = await backendFetch(
      `${config.API_BASE_URL}/auth/devices/${deviceId}`,
      {
        method: "DELETE",
        headers: {
          "X-CSRF-Token": csrfToken,
          Cookie: cookieHeader,
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
      },
    );
    const data = await response.json();
    revalidatePath("/", "layout");
    return {
      message: data.status === "success" ? "success" : data.message || "error",
    };
  } catch (_error) {
    return { message: "error" };
  }
}

/**
 * Server Action: Revoke All Other Sessions
 */
export async function revokeAllOtherSessions() {
  const csrfConfig = await getCsrfConfig();
  if (csrfConfig.message) return csrfConfig;
  const { csrfToken, cookieHeader } = csrfConfig;

  // C0: see `revokeDevice`.
  const { accessToken } = await getSessionDAL();

  try {
    const response = await backendFetch(`${config.API_BASE_URL}/auth/devices`, {
      method: "DELETE",
      headers: {
        "X-CSRF-Token": csrfToken,
        Cookie: cookieHeader,
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
    });
    const data = await response.json();
    revalidatePath("/", "layout");
    return {
      message: data.status === "success" ? "success" : data.message || "error",
    };
  } catch (_error) {
    return { message: "error" };
  }
}

/**
 * Server Action: Complete MFA Challenge
 */
export async function completeMfaChallenge(_prevState, raw) {
  const formData = raw instanceof FormData ? raw : null;
  const userId = formData ? formData.get("userId") : raw.userId;
  const mfaChallenge = formData ? null : raw.mfaChallenge;
  const token = formData ? formData.get("token") : raw.token;
  const recoveryCode = formData
    ? formData.get("recoveryCode") || undefined
    : raw.recoveryCode || undefined;
  const emailPin = formData
    ? formData.get("emailPin") || undefined
    : raw.emailPin || undefined;
  const rememberMe = formData
    ? formData.get("rememberMe") === "true"
    : !!raw.rememberMe;
  const fingerprint = formData ? formData.get("fingerprint") : raw.fingerprint;
  // Carried through the second factor so a student who has MFA enabled still
  // leaves by the student door rather than being routed by role.
  const space =
    (formData ? formData.get("space") : raw.space) === "student"
      ? "student"
      : undefined;

  if (!userId || (!token && !recoveryCode && !emailPin)) {
    return {
      message: "Provide a verification token, recovery code, or email pin",
    };
  }

  let redirectUrl = null;
  try {
    const headersList = await headers();
    const userAgent = headersList.get("user-agent") || "";

    const csrfConfig = await getCsrfConfig();
    if (csrfConfig.message) return csrfConfig;
    const { csrfToken, cookieHeader } = csrfConfig;

    const response = await backendFetch(
      `${config.API_BASE_URL}/auth/mfa/verify`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
          Cookie: cookieHeader,
          "User-Agent": userAgent,
        },
        body: JSON.stringify({
          userId,
          mfaChallenge,
          token,
          recoveryCode,
          emailPin,
          rememberMe,
          fingerprint,
        }),
      },
    );

    const data = await response.json();

    if (data.status === "success" && data.data) {
      const { refreshToken, accessToken, user } = data.data;

      if (refreshToken && accessToken && user?.id) {
        await createSession(
          refreshToken,
          accessToken,
          rememberMe,
          data.data.sessionExpiresAt,
        );

        if (user.mfaRecoveryPending) {
          revalidatePath("/", "layout");
          redirectUrl = "/auth/mfa-recovery-setup";
        } else if (space === "student") {
          revalidatePath("/", "layout");
          redirectUrl = STUDENT_HOME;
        } else {
          revalidatePath("/", "layout");
          redirectUrl = getPostLoginUrl(user);
        }
      } else {
        return { message: "Authentication succeeded but tokens are missing." };
      }
    } else {
      return { message: data.message || "Invalid verification code" };
    }
  } catch (error) {
    if (error.message === "NEXT_REDIRECT") throw error;
    console.error("[AuthAction] MFA Challenge error:", error);
    return { message: "Identity server unreachable." };
  }

  if (redirectUrl) {
    redirect(redirectUrl);
  }
}

/**
 * Server Action: Request MFA Email Recovery
 */
export async function requestMfaEmailRecovery(userId) {
  if (!userId) {
    return { success: false, message: "UserId is required" };
  }

  try {
    const csrfConfig = await getCsrfConfig();
    if (csrfConfig.message) return csrfConfig;
    const { csrfToken, cookieHeader } = csrfConfig;

    const response = await backendFetch(
      `${config.API_BASE_URL}/auth/mfa/recovery/email`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
          Cookie: cookieHeader,
        },
        body: JSON.stringify({ userId }),
      },
    );

    const data = await response.json();
    if (data.status === "success") {
      return { success: true, message: "Recovery email sent." };
    }
    return { success: false, message: data.message || "Failed to send email" };
  } catch (error) {
    console.error("[AuthAction] Request Email Recovery Error:", error);
    return { success: false, message: "Identity server unreachable." };
  }
}

/**
 * Server Action: Generate Passkey Registration Options
 */
export async function generatePasskeyRegistrationOptions() {
  const session = await getSessionDAL();
  if (!session.isAuth) return { success: false, message: "Unauthorized" };

  const csrfConfig = await getCsrfConfig();
  if (csrfConfig.message) return csrfConfig;
  const { csrfToken, cookieHeader } = csrfConfig;

  try {
    const response = await backendFetch(
      `${config.API_BASE_URL}/auth/passkeys/register/options`,
      {
        method: "POST",
        headers: {
          "X-CSRF-Token": csrfToken,
          Cookie: cookieHeader,
          // C0: the session is guaranteed here (`isAuth` was checked above), so
          // the credential travels explicitly as well as in the cookie.
          Authorization: `Bearer ${session.accessToken}`,
        },
      },
    );

    const data = await response.json();

    // C3 / Stage C: the backend no longer sets this cookie, so Next writes it from
    // the challenge in the response body. The verify step still reads it from the
    // request cookie, so the round-trip itself is unchanged. `maxAge` is seconds
    // here, not the milliseconds Express takes.
    const challenge = data?.data?.challenge;
    if (challenge) {
      const cookieStore = await cookies();
      cookieStore.set("webauthn_challenge", challenge, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: 5 * 60,
      });
    }

    return data;
  } catch (error) {
    console.error("[AuthAction] Generate Passkey Registration Error:", error);
    return { success: false, message: "Server error" };
  }
}

/**
 * Server Action: Verify Passkey Registration
 */
export async function verifyPasskeyRegistration(attResp) {
  const session = await getSessionDAL();
  if (!session.isAuth) return { success: false, message: "Unauthorized" };

  const csrfConfig = await getCsrfConfig();
  if (csrfConfig.message) return csrfConfig;
  const { csrfToken, cookieHeader } = csrfConfig;
  const cookieStore = await cookies();
  const challengeCookie = cookieStore.get("webauthn_challenge")?.value;

  try {
    const response = await backendFetch(
      `${config.API_BASE_URL}/auth/passkeys/register/verify`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
          Cookie: challengeCookie
            ? `${cookieHeader}; webauthn_challenge=${challengeCookie}`
            : cookieHeader,
          // C0: see `generatePasskeyRegistrationOptions`.
          Authorization: `Bearer ${session.accessToken}`,
        },
        body: JSON.stringify(attResp),
      },
    );

    const data = await response.json();
    if (data.status === "success") {
      // C3 / Stage C: the challenge is spent and the backend no longer clears it,
      // so the caller that owns the cookie clears it. Without this the challenge
      // would stay replayable for the rest of its five minutes.
      (await cookies()).delete("webauthn_challenge");
      revalidatePath("/", "layout");
    }
    return data;
  } catch (error) {
    console.error("[AuthAction] Verify Passkey Registration Error:", error);
    return { success: false, message: "Server error" };
  }
}

/**
 * Server Action: Generate Passkey Login Options
 */
export async function generatePasskeyLoginOptions(email) {
  const csrfConfig = await getCsrfConfig();
  if (csrfConfig.message) return csrfConfig;
  const { csrfToken, cookieHeader } = csrfConfig;

  try {
    const response = await backendFetch(
      `${config.API_BASE_URL}/auth/passkeys/login/options`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
          Cookie: cookieHeader,
        },
        body: JSON.stringify({ email }),
      },
    );

    const data = await response.json();

    // C3 / Stage C: Next writes both cookies the backend used to set. The email is
    // the value this action was called with, so the response needs no echo of it.
    const challenge = data?.data?.challenge;
    if (challenge) {
      const cookieStore = await cookies();
      const webauthnCookie = {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: 5 * 60,
      };
      cookieStore.set("webauthn_challenge", challenge, webauthnCookie);
      cookieStore.set("webauthn_email", email, webauthnCookie);
    }

    return data;
  } catch (error) {
    console.error("[AuthAction] Generate Passkey Login Error:", error);
    return { success: false, message: "Server error" };
  }
}

/**
 * Server Action: Verify Passkey Login
 */
export async function verifyPasskeyLogin(assResp, fingerprint, rememberMe) {
  const csrfConfig = await getCsrfConfig();
  if (csrfConfig.message) return csrfConfig;
  const { csrfToken, cookieHeader } = csrfConfig;
  const cookieStore = await cookies();
  const challengeCookie = cookieStore.get("webauthn_challenge")?.value;
  const emailCookie = cookieStore.get("webauthn_email")?.value;

  try {
    const headersList = await headers();
    const userAgent = headersList.get("user-agent") || "";

    // Pass the cookies back to the backend
    let finalCookieHeader = cookieHeader;
    if (challengeCookie)
      finalCookieHeader += `; webauthn_challenge=${challengeCookie}`;
    if (emailCookie) finalCookieHeader += `; webauthn_email=${emailCookie}`;

    const response = await backendFetch(
      `${config.API_BASE_URL}/auth/passkeys/login/verify`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
          Cookie: finalCookieHeader,
          "User-Agent": userAgent,
        },
        body: JSON.stringify({
          ...assResp,
          fingerprint,
          rememberMe,
        }),
      },
    );

    const data = await response.json();

    if (data.status === "success" && data.data) {
      const { refreshToken, accessToken, user } = data.data;

      if (refreshToken && accessToken && user?.id) {
        // C3 / Stage C: both ceremony cookies are spent, and the backend no
        // longer clears them.
        const ceremonyJar = await cookies();
        ceremonyJar.delete("webauthn_challenge");
        ceremonyJar.delete("webauthn_email");
        await createSession(
          refreshToken,
          accessToken,
          rememberMe,
          data.data.sessionExpiresAt,
        );
        if (user.mfaRecoveryPending) {
          revalidatePath("/", "layout");
          return { success: true, redirectUrl: "/auth/mfa-recovery-setup" };
        } else {
          revalidatePath("/", "layout");
          return { success: true, redirectUrl: getPostLoginUrl(user) };
        }
      }
    }
    return {
      success: false,
      message: data.message || "Failed to login with passkey.",
    };
  } catch (error) {
    console.error("[AuthAction] Verify Passkey Login Error:", error);
    return { success: false, message: "Identity server unreachable." };
  }
}

/**
 * Server Action: Delete Passkey
 */
export async function deletePasskey(_prevState, formData) {
  const passkeyId = formData.get("passkeyId");
  const session = await getSessionDAL();
  if (!session.isAuth) return { success: false, message: "Unauthorized" };

  const csrfConfig = await getCsrfConfig();
  if (csrfConfig.message) return csrfConfig;
  const { csrfToken, cookieHeader } = csrfConfig;

  try {
    const response = await backendFetch(
      `${config.API_BASE_URL}/auth/passkeys/${passkeyId}`,
      {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          "X-CSRF-Token": csrfToken,
          Cookie: cookieHeader,
        },
      },
    );

    const data = await response.json();
    if (data.status === "success") {
      revalidatePath("/", "layout");
      return { success: true, message: "Passkey deleted successfully." };
    }
    return {
      success: false,
      message: data.message || "Failed to delete passkey.",
    };
  } catch (error) {
    console.error("[AuthAction] Delete Passkey Error:", error);
    return { success: false, message: "Identity server unreachable." };
  }
}

/**
 * Server Action: Verify MFA Recovery Token
 */
export async function verifyMfaRecoveryToken(userId, token) {
  try {
    const csrfConfig = await getCsrfConfig();
    if (csrfConfig.message) return csrfConfig;
    const { csrfToken, cookieHeader } = csrfConfig;

    const response = await backendFetch(
      `${config.API_BASE_URL}/auth/mfa/recovery/verify`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
          Cookie: cookieHeader,
        },
        body: JSON.stringify({ userId, token }),
      },
    );

    const data = await response.json();
    if (data.status === "success") {
      return { success: true };
    }
    return {
      success: false,
      message: data.message || "Invalid or expired recovery link.",
    };
  } catch (_err) {
    return { success: false, message: "Identity server unreachable." };
  }
}

/**
 * Server Action: Generic OAuth Login (Google)
 */
async function verifyOAuthLogin(
  provider,
  token,
  fingerprint,
  rememberMe = true,
  providedNonce,
) {
  let redirectUrl = null;

  try {
    const headersList = await headers();
    const userAgent = headersList.get("user-agent") || "";

    const csrfConfig = await getCsrfConfig();
    if (csrfConfig.message) return csrfConfig;
    const { csrfToken, cookieHeader } = csrfConfig;

    // Use client-provided nonce if available, otherwise generate one for backward compat
    const nonce = providedNonce || crypto.randomBytes(32).toString("hex");
    const payload =
      provider === "google" ? { idToken: token } : { identityToken: token };

    const response = await backendFetch(
      `${config.API_BASE_URL}/auth/${provider}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
          Cookie: cookieHeader,
          "User-Agent": userAgent,
        },
        body: JSON.stringify({
          ...payload,
          nonce,
          fingerprint,
          rememberMe,
        }),
      },
    );

    const data = await response.json();

    if (data.status === "mfa_required") {
      return {
        status: "mfa_required",
        userId: data.data.userId,
        mfaChallenge: data.data.mfaChallenge,
        message: data.data.message,
      };
    }

    if (data.status === "success" && data.data) {
      const { refreshToken, accessToken, user } = data.data;

      if (refreshToken && accessToken && user?.id) {
        await createSession(
          refreshToken,
          accessToken,
          rememberMe,
          data.data.sessionExpiresAt,
        );

        if (user.mfaRecoveryPending) {
          revalidatePath("/", "layout");
          redirectUrl = "/auth/mfa-recovery-setup";
        } else {
          revalidatePath("/", "layout");
          redirectUrl = getPostLoginUrl(user);
        }
      } else {
        return { message: "Authentication succeeded but tokens are missing." };
      }
    } else {
      return { message: data.message || "Invalid credentials" };
    }
  } catch (error) {
    if (error.message === "NEXT_REDIRECT") throw error;
    console.error(`[AuthAction] ${provider} login error:`, error);
    return { message: "Identity server unreachable." };
  }

  if (redirectUrl) {
    redirect(redirectUrl);
  }
}

/**
 * Server Action: Google Login Wrapper
 */
export async function googleLoginAction(idToken, fingerprint, nonce) {
  return verifyOAuthLogin("google", idToken, fingerprint, true, nonce);
}

/**
 * Server Action: Link OAuth Account
 */
export async function linkOAuthAccount(provider, token, nonce) {
  const session = await getSessionDAL();
  if (!session.isAuth) return { success: false, message: "Unauthorized" };

  try {
    const csrfConfig = await getCsrfConfig();
    if (csrfConfig.message) return csrfConfig;
    const { csrfToken, cookieHeader } = csrfConfig;

    const response = await backendFetch(
      `${config.API_BASE_URL}/users/accounts`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.accessToken}`,
          "X-CSRF-Token": csrfToken,
          Cookie: cookieHeader,
        },
        body: JSON.stringify({ provider, token, nonce }),
      },
    );

    const data = await response.json();
    if (data.status === "success") {
      revalidatePath("/", "layout");
      return { success: true, message: data.message };
    }
    return {
      success: false,
      message: data.message || "Failed to link account",
    };
  } catch (_err) {
    return { success: false, message: "Identity server unreachable." };
  }
}

/**
 * Server Action: Unlink OAuth Account
 */
export async function unlinkOAuthAccount(provider) {
  const session = await getSessionDAL();
  if (!session.isAuth) return { success: false, message: "Unauthorized" };

  try {
    const csrfConfig = await getCsrfConfig();
    if (csrfConfig.message) return csrfConfig;
    const { csrfToken, cookieHeader } = csrfConfig;

    const response = await backendFetch(
      `${config.API_BASE_URL}/users/accounts/${provider}`,
      {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          "X-CSRF-Token": csrfToken,
          Cookie: cookieHeader,
        },
      },
    );

    const data = await response.json();
    if (data.status === "success") {
      revalidatePath("/", "layout");
      return { success: true, message: data.message };
    }
    return {
      success: false,
      message: data.message || "Failed to unlink account",
    };
  } catch (_err) {
    return { success: false, message: "Identity server unreachable." };
  }
}

/**
 * Server Action: Verify Email
 */
export async function verifyEmailAction(token) {
  try {
    const csrfConfig = await getCsrfConfig();
    if (csrfConfig.message) return csrfConfig;
    const { csrfToken, cookieHeader } = csrfConfig;

    const response = await backendFetch(
      `${config.API_BASE_URL}/auth/verify-email`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
          Cookie: cookieHeader,
        },
        body: JSON.stringify({ token }),
      },
    );

    const data = await response.json();
    if (data.success || data.status === "success") {
      return { success: true, message: data.message };
    }
    return { success: false, message: data.message || "Verification failed." };
  } catch (_err) {
    return { success: false, message: "Server unreachable." };
  }
}

/**
 * Server Action: Forgot Password
 */
export async function forgotPasswordAction(_prevState, formData) {
  try {
    const email = formData.get("email");
    if (!email) return { message: "Email is required." };

    const csrfConfig = await getCsrfConfig();
    if (csrfConfig.message) return csrfConfig;
    const { csrfToken, cookieHeader } = csrfConfig;

    const response = await backendFetch(
      `${config.API_BASE_URL}/auth/forgot-password`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
          Cookie: cookieHeader,
        },
        body: JSON.stringify({ email }),
      },
    );

    const data = await response.json();
    if (data.success || data.status === "success") {
      return { success: true, message: data.message };
    }
    return { success: false, message: data.message || "Request failed." };
  } catch (_err) {
    return { message: "Server unreachable." };
  }
}

/**
 * Server Action: Reset Password
 */
export async function resetPasswordAction(_prevState, formData) {
  try {
    const token = formData.get("token");
    const newPassword = formData.get("password");
    if (!token || !newPassword)
      return { message: "Token and password required." };

    const csrfConfig = await getCsrfConfig();
    if (csrfConfig.message) return csrfConfig;
    const { csrfToken, cookieHeader } = csrfConfig;

    const response = await backendFetch(
      `${config.API_BASE_URL}/auth/reset-password`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
          Cookie: cookieHeader,
        },
        body: JSON.stringify({ token, password: newPassword }),
      },
    );

    const data = await response.json();
    if (data.success || data.status === "success") {
      return { success: true, message: data.message };
    }
    return {
      success: false,
      message: data.message || "Password reset failed.",
    };
  } catch (_err) {
    return { message: "Server unreachable." };
  }
}

/**
 * Server Action: Student first sign-in with a temporary credential
 * (`POST /api/auth/student-login`).
 *
 * Unauthenticated credential flow, like `resetPasswordAction` above: there is
 * no session yet, so the session-gated DAL transports cannot be used. This is
 * the documented exception, not a bypass.
 *
 * A success deliberately carries NO session. The backend answers
 * `status: "setup_required"` with a single-purpose setup token whose PASETO
 * payload has no `sessionId`, so `authenticate` refuses it on every protected
 * route until setup is completed. The token is returned to the caller and held
 * in component memory only — never in a URL, a cookie or web storage.
 */
export async function studentLoginAction(_prevState, formData) {
  try {
    const studentNumber = String(formData.get("studentNumber") || "").trim();
    const temporaryPassword = formData.get("temporaryPassword");

    if (!studentNumber || !temporaryPassword) {
      return {
        success: false,
        message: "Your student number and temporary password are required.",
      };
    }

    const csrfConfig = await getCsrfConfig();
    if (csrfConfig.message) {
      return { success: false, message: csrfConfig.message };
    }
    const { csrfToken, cookieHeader } = csrfConfig;

    const response = await backendFetch(
      `${config.API_BASE_URL}/auth/student-login`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
          Cookie: cookieHeader,
        },
        body: JSON.stringify({ studentNumber, temporaryPassword }),
      },
    );

    const data = await response.json();

    if (!response.ok) {
      // The backend answers "unknown student number" and "wrong password"
      // identically, on purpose, so its message is safe to show as-is.
      return { success: false, message: data.message || "Sign-in failed." };
    }

    if (!data.data?.setupToken) {
      return { success: false, message: "Sign-in failed. Please try again." };
    }

    return {
      success: true,
      setupToken: data.data.setupToken,
      studentNumber: data.data.studentNumber || studentNumber,
      requiresEmail: data.data.requiresEmail === true,
    };
  } catch (_err) {
    return { success: false, message: "Server unreachable." };
  }
}

/**
 * Server Action: finish the mandatory student setup
 * (`POST /api/auth/student-setup`).
 *
 * Sets the permanent password and, when the account was provisioned without an
 * address, its email. The same write clears `temporaryPasswordHash`, so the
 * temporary credential dies here and a replayed setup token fails on state
 * (409 `SETUP_ALREADY_COMPLETED`) rather than on a blacklist.
 *
 * The 12-character OWASP policy is enforced by the backend on this route; the
 * client mirrors it for feedback only, never as the control.
 */
export async function studentSetupAction(_prevState, formData) {
  try {
    const setupToken = formData.get("setupToken");
    const password = formData.get("password");
    const email = String(formData.get("email") || "").trim();

    if (!setupToken || !password) {
      return {
        success: false,
        message: "A setup token and a new password are required.",
      };
    }

    const csrfConfig = await getCsrfConfig();
    if (csrfConfig.message) {
      return { success: false, message: csrfConfig.message };
    }
    const { csrfToken, cookieHeader } = csrfConfig;

    const response = await backendFetch(
      `${config.API_BASE_URL}/auth/student-setup`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
          Cookie: cookieHeader,
        },
        body: JSON.stringify({ setupToken, password, email }),
      },
    );

    const data = await response.json();

    if (!response.ok) {
      return { success: false, message: data.message || "Setup failed." };
    }

    return {
      success: true,
      email: data.data?.email,
      message:
        data.data?.message ||
        "Setup complete. Sign in with your email address and new password.",
    };
  } catch (_err) {
    return { success: false, message: "Server unreachable." };
  }
}

/**
 * Server Action: advisory breach check for a candidate password
 * (`POST /api/auth/check-breach`).
 *
 * Advisory by design, and the backend agrees: it uses HIBP k-anonymity (only
 * the first 5 characters of the SHA-1 hash leave the server) and fails open.
 * This action therefore returns `null` on any transport or HTTP failure instead
 * of an error state, so a HIBP outage can never block a password change.
 */
export async function checkPasswordBreachAction(password) {
  try {
    if (typeof password !== "string" || password.length === 0) return null;

    const csrfConfig = await getCsrfConfig();
    if (csrfConfig.message) return null;
    const { csrfToken, cookieHeader } = csrfConfig;

    const response = await backendFetch(
      `${config.API_BASE_URL}/auth/check-breach`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
          Cookie: cookieHeader,
        },
        body: JSON.stringify({ password }),
      },
    );

    if (!response.ok) return null;

    const data = await response.json();
    return {
      isBreached: data.data?.isBreached === true,
      breachCount: data.data?.breachCount ?? null,
    };
  } catch (_err) {
    return null;
  }
}

/**
 * Server Action: register this browser for "new login" push notifications
 * (`POST /api/auth/mfa/push/subscribe`).
 *
 * The subscription object is produced in the browser by the Push API and handed
 * to this action directly, because `Notification.requestPermission()` must run
 * inside a user gesture — a hidden form field could not be filled before the
 * permission prompt resolves. State and pending feedback still come from
 * `useActionState`, so no manual loading flag is introduced.
 *
 * The transport lives in the DAL (`subscribePushDAL`), which re-verifies the
 * session and attaches the CSRF token; this action only validates the shape the
 * backend reads without a guard and maps the failure reason to a message.
 */
export async function subscribePushAction(_prevState, subscription) {
  const endpoint = subscription?.endpoint;
  const p256dh = subscription?.keys?.p256dh;
  const auth = subscription?.keys?.auth;

  // The backend reads `subscription.keys.p256dh` unguarded, so a malformed
  // object must be rejected here instead of turning into a 500.
  if (!endpoint || !p256dh || !auth) {
    return {
      success: false,
      message: "The browser did not return a usable push subscription.",
    };
  }

  const { data, error } = await subscribePushDAL({
    endpoint,
    keys: { p256dh, auth },
  });

  if (error) {
    if (error === "not-authenticated") {
      return { success: false, message: "Authentication required." };
    }
    if (error === "network") {
      return { success: false, message: "Server unreachable." };
    }
    return { success: false, message: error };
  }

  return {
    success: true,
    message: data?.message || "This device will now receive security alerts.",
  };
}

/**
 * Server Action: stop receiving "new login" push notifications on this browser
 * (`DELETE /api/auth/mfa/push/subscribe`).
 *
 * The caller has already run `PushSubscription.unsubscribe()` locally; this
 * removes the server-side row so the two never drift. The local call alone
 * leaves the backend pushing to a dead endpoint, and the server call alone
 * leaves the browser subscribed — so the client awaits this result before it
 * reports the disabled state.
 */
export async function disablePushAction(_prevState, endpoint) {
  if (!endpoint) {
    return { success: false, message: "This browser is not subscribed." };
  }

  const { data, error } = await unsubscribePushDAL(endpoint);

  if (error) {
    if (error === "not-authenticated") {
      return { success: false, message: "Authentication required." };
    }
    if (error === "network") {
      return { success: false, message: "Server unreachable." };
    }
    return { success: false, message: error };
  }

  return {
    success: true,
    removed: Boolean(data?.removed),
    message: data?.removed
      ? "This device will no longer receive security alerts."
      : "This device was already unsubscribed.",
  };
}

/**
 * Server Action: Accept Team Invitation
 */
export async function acceptInvitation(_prevState, formData) {
  const token = formData.get("token");
  const session = await getSessionDAL();
  if (!session.isAuth)
    return {
      success: false,
      message: "Authentication required to accept invitation.",
    };

  try {
    const { cookieHeader, csrfToken } = await getCsrfConfig();
    const response = await backendFetch(
      `${config.API_BASE_URL}/auth/invites/accept`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
        },
        body: JSON.stringify({ token }),
      },
    );

    const result = await response.json();
    if (!response.ok)
      return {
        success: false,
        message: result.message || "Failed to accept invitation.",
      };

    revalidatePath("/", "layout");
    return { success: true, data: result.data };
  } catch (error) {
    console.error("[AuthAction] Accept Invitation Error:", error);
    return { success: false, message: "Identity server unreachable." };
  }
}

/**
 * Server Action: complete an invitation as a first-time invitee.
 *
 * Creates the account from the stored invitation, grants its role and consumes
 * the token. No session is created here — the invitee signs in through the
 * normal login afterwards, so MFA and session policy are untouched.
 *
 * The confirmation field is checked here because it is a UI concern; the
 * password itself is validated by the backend's shared `passwordSchema`, which
 * stays the single source of truth.
 */
export async function completeInvitationAction(_prevState, formData) {
  const token = formData.get("token");
  const password = formData.get("password");
  const confirmation = formData.get("passwordConfirmation");

  if (typeof token !== "string" || !token) {
    return { success: false, message: "This invitation link is incomplete." };
  }

  if (typeof password !== "string" || !password) {
    return { success: false, message: "Choose a password to continue." };
  }

  if (password !== confirmation) {
    return { success: false, message: "The two passwords do not match." };
  }

  const result = await completeInvitationDAL({ token, password });

  if (result.error) {
    return {
      success: false,
      message:
        result.error === "network"
          ? "Identity server unreachable. Please try again."
          : result.error,
    };
  }

  return {
    success: true,
    message:
      result.message || "Your account has been created. Sign in to continue.",
    roleName: result.data?.roleName ?? null,
  };
}

/** Read-only action; the email token remains usable until explicit confirmation. */
export async function inspectSuspensionAppealLinkAction(_prevState, formData) {
  const token = formData.get("token");
  const result = await inspectSuspensionAppealLinkDAL(token);
  if (result.error) return { state: "unavailable" };
  return { state: result.data.valid ? "valid" : "invalid" };
}

/**
 * Explicitly consumes the email token and stores its restricted grant only in
 * an HttpOnly cookie. The raw grant is never returned to the Client Component.
 */
export async function confirmSuspensionAppealLinkAction(_prevState, formData) {
  const token = formData.get("token");
  const result = await exchangeSuspensionAppealLinkDAL(token);
  if (result.error) return { state: "unavailable" };
  if (!result.data.valid || !result.data.grantToken) {
    return { state: "invalid" };
  }

  const cookieStore = await cookies();
  cookieStore.set("suspensionAppealGrant", result.data.grantToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/appeal",
    maxAge: 15 * 60,
  });

  redirect("/appeal");
}

/**
 * Server Action: Setup MFA
 */
export async function setupMfaAction() {
  const session = await getSessionDAL();
  if (!session.isAuth) return { success: false, message: "Unauthorized" };

  try {
    const csrfConfig = await getCsrfConfig();
    if (csrfConfig.message) return csrfConfig;
    const { csrfToken, cookieHeader } = csrfConfig;

    const response = await backendFetch(
      `${config.API_BASE_URL}/auth/mfa/setup`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          "X-CSRF-Token": csrfToken,
          Cookie: cookieHeader,
        },
      },
    );

    const data = await response.json();
    return data;
  } catch (error) {
    console.error("[AuthAction] Setup MFA Error:", error);
    return { success: false, message: "Server error" };
  }
}

/**
 * Server Action: Verify MFA Setup
 */
export async function verifyMfaSetupAction(_prevState, formData) {
  const secret = formData.get("secret");
  const token = formData.get("token");
  const session = await getSessionDAL();
  if (!session.isAuth) return { success: false, message: "Unauthorized" };

  try {
    const csrfConfig = await getCsrfConfig();
    if (csrfConfig.message) return csrfConfig;
    const { csrfToken, cookieHeader } = csrfConfig;

    const response = await backendFetch(
      `${config.API_BASE_URL}/auth/mfa/verify-setup`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.accessToken}`,
          "X-CSRF-Token": csrfToken,
          Cookie: cookieHeader,
        },
        body: JSON.stringify({ secret, token }),
      },
    );

    const data = await response.json();
    if (data.status === "success") {
      revalidatePath("/", "layout");
    }
    return data;
  } catch (error) {
    console.error("[AuthAction] Verify MFA Setup Error:", error);
    return { success: false, message: "Server error" };
  }
}

/**
 * Server Action: Disable MFA
 */
export async function disableMfaAction(_prevState, _formData) {
  const session = await getSessionDAL();
  if (!session.isAuth) return { success: false, message: "Unauthorized" };

  try {
    const csrfConfig = await getCsrfConfig();
    if (csrfConfig.message) return csrfConfig;
    const { csrfToken, cookieHeader } = csrfConfig;

    const response = await backendFetch(`${config.API_BASE_URL}/auth/mfa`, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        "X-CSRF-Token": csrfToken,
        Cookie: cookieHeader,
      },
    });

    const data = await response.json();
    if (data.status === "success") {
      revalidatePath("/", "layout");
    }
    return data;
  } catch (error) {
    console.error("[AuthAction] Disable MFA Error:", error);
    return { success: false, message: "Server error" };
  }
}

/**
 * Server Action: Setup MFA (useActionState-compatible wrapper)
 */
export async function setupMfaFormAction(_prevState, _formData) {
  return await setupMfaAction();
}

/**
 * Server Action: Update Email Preferences
 * Compatible with useActionState.
 */
export async function updateEmailPreferences(_prevState, formData) {
  const session = await getSessionDAL();
  if (!session.isAuth) return { message: "Unauthorized" };

  const prefs = {};
  for (const key of [
    "new_login",
    "mfa_changes",
    "mfa_reminder",
    "account_status",
    "security_alerts",
    "team_invitations",
  ]) {
    prefs[key] = formData.get(key) === "on";
  }

  try {
    const csrfConfig = await getCsrfConfig();
    if (csrfConfig.message) return csrfConfig;
    const { csrfToken, cookieHeader } = csrfConfig;

    const response = await backendFetch(
      `${config.API_BASE_URL}/users/email-preferences`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.accessToken}`,
          "X-CSRF-Token": csrfToken,
          Cookie: cookieHeader,
        },
        body: JSON.stringify({ emailPreferences: prefs }),
      },
    );

    const data = await response.json();
    if (data.status === "success") {
      revalidatePath("/account/preferences");
      revalidatePath("/admin/preferences");
      revalidatePath("/superadmin/preferences");
      return { success: true, message: "Email preferences saved!" };
    }

    return {
      success: false,
      message: data.message || "Failed to update preferences.",
    };
  } catch {
    return { success: false, message: "Identity server unreachable." };
  }
}

/**
 * Server Action: Delete Account (self-service)
 */
export async function deleteAccount(_prevState, formData) {
  const password = formData.get("password");
  if (!password) return { success: false, message: "Password is required" };

  const session = await getSessionDAL();
  if (!session.isAuth) return { success: false, message: "Unauthorized" };

  const csrfConfig = await getCsrfConfig();
  if (csrfConfig.message) return csrfConfig;
  const { csrfToken, cookieHeader } = csrfConfig;

  try {
    const response = await backendFetch(
      `${config.API_BASE_URL}/users/account`,
      {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.accessToken}`,
          "X-CSRF-Token": csrfToken,
          Cookie: cookieHeader,
        },
        // The backend schema (user.schemas.js deleteAccountSchema) requires the
        // literal confirmation string; the client-side "type DELETE" gate alone
        // is not enough.
        body: JSON.stringify({ password, confirmation: "DELETE" }),
      },
    );

    const data = await response.json();
    if (data.status === "success") {
      await deleteSession();
      return { success: true, redirectUrl: "/" };
    }
    return {
      success: false,
      message: data.message || "Failed to delete account.",
    };
  } catch (error) {
    console.error("[AuthAction] Delete Account Error:", error);
    return { success: false, message: "Identity server unreachable." };
  }
}

/**
 * Server Action: Export User Data (GDPR)
 */
export async function fetchExportData() {
  const session = await getSessionDAL();
  if (!session.isAuth) return null;

  try {
    const response = await backendFetch(`${config.API_BASE_URL}/users/export`, {
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        "Content-Type": "application/json",
      },
    });

    if (!response.ok) return null;
    const data = await response.json();
    return data.data;
  } catch (error) {
    console.error("[AuthAction] Export Data Error:", error);
    return null;
  }
}
