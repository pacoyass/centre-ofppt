/**
 * Auth read-only queries.
 * This file has NO "use server" directive.
 * Server Components import from here to avoid the Server Action context boundary
 * that breaks cookies() access from next/headers.
 */
import {
  getActiveSessions as getDALActiveSessions,
  getActivityLogs as getDALActivityLogs,
  getInvitationStatusDAL as getDALInvitationStatus,
  getPasskeys as getDALPasskeys,
  getSecuritySnapshot as getDALSecuritySnapshot,
  getUser as getDALUser,
  verifySession as getSessionDAL,
  validateSuspensionAppealGrantDAL,
} from "@/data-access/auth/dal";
import { getCsrfConfig } from "@/lib/actions";
import { SessionBackendUnavailableError } from "@/lib/auth/session";
import { config } from "@/lib/config";

/**
 * The session, for a page that renders whether or not there is one.
 *
 * Its only caller is the landing page (`app/page.jsx:25`), which is public: it
 * reads the session purely to choose the workspace link and shows the same
 * marketing page to an anonymous visitor. `verifySession` now throws when the
 * API cannot be reached - which is right for a protected page, where empty data
 * presented as current is the thing to avoid - but it would turn `/` into an
 * error page during an outage, for visitors who never had a session.
 *
 * So this is the one call site that degrades instead of propagating: an
 * unreachable API reads as "no session", the page renders, and the visitor gets
 * the anonymous experience. Protected pages do not go through here.
 */
export async function getSession() {
  try {
    return await getSessionDAL();
  } catch (error) {
    if (error instanceof SessionBackendUnavailableError) return null;
    throw error;
  }
}

export async function fetchUser() {
  return getDALUser();
}

/**
 * What an invitation link currently means, for the acceptance page.
 *
 * Here rather than in `actions/auth.js` because the page is a Server Component:
 * this module carries no `"use server"` directive, so `cookies()` still works
 * from the render pass. Deliberately sessionless — a first-time invitee has no
 * account, and requiring a session is exactly what made the e-mailed link
 * unusable.
 *
 * A transport failure is reported as `unavailable`, never as `invalid`: telling
 * an invitee their link is bad because the API is down would be false, and the
 * page renders the two states differently.
 */
export async function getInvitationStatus(token) {
  if (typeof token !== "string" || !token) {
    return { state: "invalid", roleName: null };
  }

  const result = await getDALInvitationStatus(token);
  if (result.error) return { state: "unavailable", roleName: null };

  return result.data;
}

/** Only a valid, unexpired grant for a still-suspended account opens /appeal. */
export async function getSuspensionAppealGrantStatus(grantToken) {
  return validateSuspensionAppealGrantDAL(grantToken);
}

export async function fetchActivityLogs() {
  return getDALActivityLogs();
}

export async function fetchActiveSessions() {
  return getDALActiveSessions();
}

export async function fetchPasskeys() {
  return getDALPasskeys();
}

/**
 * A-1-i: security data plus per-resource failure reasons, so the page can
 * distinguish "nothing enrolled" from "could not be loaded".
 */
export async function fetchSecuritySnapshot() {
  return getDALSecuritySnapshot();
}

/**
 * Fetches the current user's email preferences from the backend.
 */
export async function fetchEmailPreferences() {
  const session = await getSessionDAL();
  if (!session.isAuth) return null;

  try {
    const csrfConfig = await getCsrfConfig();
    if (csrfConfig.message) return null;
    const { csrfToken, cookieHeader } = csrfConfig;

    const response = await fetch(
      `${config.API_BASE_URL}/users/email-preferences`,
      {
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          "X-CSRF-Token": csrfToken,
          Cookie: cookieHeader,
        },
      },
    );

    const data = await response.json();
    if (data.status === "success") return data.data.preferences;
    return null;
  } catch {
    return null;
  }
}
