import { headers } from "next/headers";
import { cache } from "react";
import "server-only";
import { getCsrfConfig } from "../../lib/actions";
import { config } from "../../lib/config";
import { verifySession } from "../auth/dal";
import {
  mapToAcademicOverviewDTO,
  mapToAuditLogDTO,
  mapToBlacklistDTO,
  mapToInvitationDTO,
  mapToPermissionDTO,
  mapToPlatformOverviewDTO,
  mapToRoleDTO,
  mapToSuperadminUserDTO,
} from "./dto";

/**
 * Superadmin DAL: Handles direct API communication and DTO mapping for RBAC and User Management.
 * All functions verify session and enforce SUPERADMIN or ADMIN roles conceptually,
 * though actual RBAC enforcement happens on the backend.
 */

// -----------------------------------------------------------------------------
// Queries (Cached for the request)
// -----------------------------------------------------------------------------

/**
 * A page of the platform's accounts.
 *
 * Returns `{ users, pagination }` rather than a bare array. The endpoint has
 * always answered with `pagination`; this function used to drop it, so every
 * caller counted the page it had instead of the set it came from. `pagination`
 * is `null` when the read failed - distinct from `{ total: 0 }`, which means the
 * read succeeded and matched nothing.
 *
 * `filters` are applied by the backend, so they narrow the whole population and
 * `pagination.total` is the number of matches. Only the keys that carry a value
 * are sent: an absent filter stays absent on the wire instead of travelling as
 * `?mfaEnabled=undefined`.
 */
export const getUsersDAL = async ({
  page = 1,
  limit = 20,
  filters = {},
} = {}) => {
  const session = await verifySession();
  if (!session.isAuth) return { users: [], pagination: null };

  try {
    const headersList = await headers();
    const userAgent = headersList.get("user-agent") || "";

    const params = new URLSearchParams({
      page: String(page),
      limit: String(limit),
    });
    if (filters.search) params.set("search", filters.search);
    if (filters.roleName) params.set("roleName", filters.roleName);
    for (const key of ["isActive", "mfaEnabled", "emailVerified"]) {
      const value = filters[key];
      if (value !== null && value !== undefined) {
        params.set(key, String(value));
      }
    }

    const response = await fetch(
      // The endpoint is paginated (`page`/`limit`, 20 by default). Callers that
      // want a preview must say how many rows they want: a caller that asks for
      // nothing and then counts `users.length` is counting one page, not the
      // platform.
      `${config.API_BASE_URL}/superadmin/platform-users?${params.toString()}`,
      {
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          "Content-Type": "application/json",
          "User-Agent": userAgent,
        },
        next: { revalidate: 0 },
      },
    );

    if (!response.ok) return { users: [], pagination: null };

    const data = await response.json();
    const users = data.data?.users || data.data || [];

    return {
      users: users.map(mapToSuperadminUserDTO),
      pagination: data.data?.pagination ?? null,
    };
  } catch (error) {
    console.error("[Superadmin DAL] getUsers Error:", error);
    return { users: [], pagination: null };
  }
};

/**
 * Governance counters for the SUPERADMIN platform overview.
 *
 * Read from the SUPERADMIN-owned `/platform-overview` route rather than the
 * numeric buckets of the paginated user list: counting a page reports the page
 * size once an installation has more accounts than the page holds. SUPERADMIN is
 * also authorized for `/admin/stats`, but the URL, and the semantics of the
 * projection, belong to the console that renders them.
 *
 * Returns `{ available, reason, data }` - never a zero standing in for a failed
 * read - so the console can distinguish "counted zero" from "not retrieved".
 */
export const getPlatformOverviewDAL = cache(async () => {
  const session = await verifySession();
  if (!session.isAuth) {
    return { available: false, reason: "unauthenticated", data: null };
  }

  try {
    const headersList = await headers();
    const userAgent = headersList.get("user-agent") || "";
    const response = await fetch(
      `${config.API_BASE_URL}/superadmin/platform-overview`,
      {
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          "Content-Type": "application/json",
          "User-Agent": userAgent,
        },
        next: { revalidate: 0 },
      },
    );

    if (!response.ok) {
      return { available: false, reason: "request_failed", data: null };
    }

    const payload = await response.json();
    const data = mapToPlatformOverviewDTO(payload.data);
    if (!data) {
      return { available: false, reason: "unexpected_payload", data: null };
    }

    return { available: true, reason: null, data };
  } catch (error) {
    console.error("[Superadmin DAL] getPlatformOverview Error:", error);
    return { available: false, reason: "request_failed", data: null };
  }
});

/**
 * Every role with its permission list.
 *
 * Three states, deliberately distinct:
 *
 *   - `null` — the read did not happen: no session, the request failed, or the
 *     payload was not a role list. The caller must render "unavailable".
 *   - `[]` — the read succeeded and the platform has no roles.
 *   - rows — the read succeeded.
 *
 * The previous version answered `[]` to all of them, so a failed request was
 * rendered as "no roles exist yet" on four screens — and, on the overview, as a
 * TEACHER count that read "Unavailable" for the right reason but could not be
 * told apart from an empty platform. `/superadmin/roles` is the only route here
 * that feeds a figure *and* three editors, so the two meanings are separated at
 * the source rather than guessed at each call site.
 */
export const getRolesDAL = cache(async () => {
  const session = await verifySession();
  if (!session.isAuth) return null;

  try {
    const headersList = await headers();
    const userAgent = headersList.get("user-agent") || "";
    const response = await fetch(`${config.API_BASE_URL}/superadmin/roles`, {
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        "Content-Type": "application/json",
        "User-Agent": userAgent,
      },
      next: { revalidate: 0 },
    });

    if (!response.ok) return null;
    const data = await response.json();
    const roles = data.data;
    // A payload that is not a list is a failed read, not an empty platform.
    if (!Array.isArray(roles)) return null;
    return roles.map(mapToRoleDTO);
  } catch (error) {
    console.error("[Superadmin DAL] getRoles Error:", error);
    return null;
  }
});

export const getPermissionsDAL = cache(async () => {
  const session = await verifySession();
  if (!session.isAuth) return [];

  try {
    const headersList = await headers();
    const userAgent = headersList.get("user-agent") || "";
    const response = await fetch(
      `${config.API_BASE_URL}/superadmin/permissions`,
      {
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          "Content-Type": "application/json",
          "User-Agent": userAgent,
        },
        next: { revalidate: 0 },
      },
    );

    if (!response.ok) return [];
    const data = await response.json();
    const permissions = data.data || [];
    return permissions.map(mapToPermissionDTO);
  } catch (error) {
    console.error("[Superadmin DAL] getPermissions Error:", error);
    return [];
  }
});

export const getInvitationsDAL = cache(async () => {
  const session = await verifySession();
  if (!session.isAuth) return [];

  try {
    const headersList = await headers();
    const userAgent = headersList.get("user-agent") || "";
    const response = await fetch(
      `${config.API_BASE_URL}/superadmin/invitations`,
      {
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          "Content-Type": "application/json",
          "User-Agent": userAgent,
        },
        next: { revalidate: 0 },
      },
    );

    if (!response.ok) return [];
    const data = await response.json();
    const invitations = data.data || [];
    return invitations.map(mapToInvitationDTO);
  } catch (error) {
    console.error("[Superadmin DAL] getInvitations Error:", error);
    return [];
  }
});

/**
 * Platform-wide academic aggregates for the console overview.
 *
 * Unlike the list queries above, this returns an explicit availability
 * envelope rather than a bare value. Collapsing a failure into an empty list
 * is harmless for a table, but for an aggregate it would render "0 students"
 * for a metric that was never retrieved - a fabricated statement about the
 * platform. `available: false` therefore carries no `data` at all, and the UI
 * reports the metric as unavailable.
 */
export const getAcademicOverviewDAL = cache(async () => {
  const session = await verifySession();
  if (!session.isAuth) {
    return { available: false, reason: "unauthenticated", data: null };
  }

  try {
    const headersList = await headers();
    const userAgent = headersList.get("user-agent") || "";
    const response = await fetch(
      `${config.API_BASE_URL}/superadmin/academic-overview`,
      {
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          "Content-Type": "application/json",
          "User-Agent": userAgent,
        },
        next: { revalidate: 0 },
      },
    );

    if (!response.ok) {
      return { available: false, reason: "request_failed", data: null };
    }

    const payload = await response.json();
    const data = mapToAcademicOverviewDTO(payload.data);
    if (!data) {
      return { available: false, reason: "unexpected_payload", data: null };
    }

    return { available: true, reason: null, data };
  } catch (error) {
    console.error("[Superadmin DAL] getAcademicOverview Error:", error);
    return { available: false, reason: "request_failed", data: null };
  }
});

// -----------------------------------------------------------------------------
// Mutations (Not cached)
// -----------------------------------------------------------------------------

async function getMutationHeaders(session) {
  const csrf = await getCsrfConfig();
  return {
    Authorization: `Bearer ${session.accessToken}`,
    "Content-Type": "application/json",
    "X-CSRF-Token": csrf.csrfToken,
    Cookie: csrf.cookieHeader,
  };
}

export async function updateUserRoleDAL(userId, roleId) {
  const session = await verifySession();
  if (!session.isAuth) return { success: false, message: "Unauthorized" };

  try {
    const response = await fetch(
      `${config.API_BASE_URL}/superadmin/users/${userId}/role`,
      {
        method: "PATCH",
        headers: await getMutationHeaders(session),
        body: JSON.stringify({ roleId }),
      },
    );

    const data = await response.json();
    if (!response.ok || data.status === "error") {
      return {
        success: false,
        message: data.message || "Failed to update role",
      };
    }
    return { success: true, message: "Role updated successfully" };
  } catch (error) {
    console.error("[Superadmin DAL] updateUserRole Error:", error);
    return { success: false, message: "Server error" };
  }
}

export async function toggleUserStatusDAL(userId, isActive) {
  const session = await verifySession();
  if (!session.isAuth) return { success: false, message: "Unauthorized" };

  try {
    const response = await fetch(
      `${config.API_BASE_URL}/superadmin/users/${userId}/toggle-status`,
      {
        method: "PATCH",
        headers: await getMutationHeaders(session),
        body: JSON.stringify({ isActive }),
      },
    );

    const data = await response.json();
    if (!response.ok || data.status === "error") {
      return {
        success: false,
        message: data.message || "Failed to update user status",
      };
    }
    return { success: true, message: "User status updated" };
  } catch (error) {
    console.error("[Superadmin DAL] toggleUserStatus Error:", error);
    return { success: false, message: "Server error" };
  }
}

/**
 * Queues one administrative reminder.
 *
 * The endpoints answer `{ status: 'success', message }` with no `data`: the
 * token and the link exist only inside the queued job, and `queued` is not
 * `delivered`. Nothing here invents copy either - the backend words every case
 * (already verified, already reminded, notifications unavailable), so its
 * message is what the caller shows. `status` travels with it so a caller can
 * tell a conflict from a cooldown from an outage without parsing prose.
 *
 * A POST with no body: the operation is fully described by the path and the
 * authenticated actor.
 */
async function postReminder(path, fallbackMessage) {
  const session = await verifySession();
  if (!session.isAuth) return { success: false, message: "Unauthorized" };

  try {
    const response = await fetch(`${config.API_BASE_URL}${path}`, {
      method: "POST",
      headers: await getMutationHeaders(session),
    });

    const data = await response.json();
    if (!response.ok || data.status === "error") {
      return {
        success: false,
        status: response.status,
        message: data.message || fallbackMessage,
      };
    }

    return { success: true, message: data.message || fallbackMessage };
  } catch (error) {
    console.error("[Superadmin DAL] reminder Error:", error);
    return { success: false, message: "Server error" };
  }
}

/** Re-issues an email-verification link for one account. */
export async function resendVerificationDAL(userId) {
  return await postReminder(
    `/superadmin/users/${userId}/resend-verification`,
    "Failed to queue the verification email",
  );
}

/** Queues a reminder to enable two-factor authentication. */
export async function sendMfaReminderDAL(userId) {
  return await postReminder(
    `/superadmin/users/${userId}/mfa-reminder`,
    "Failed to queue the two-factor reminder",
  );
}

export async function inviteUserDAL(email, roleId) {
  const session = await verifySession();
  if (!session.isAuth) return { success: false, message: "Unauthorized" };

  try {
    const response = await fetch(`${config.API_BASE_URL}/admin/invites`, {
      method: "POST",
      headers: await getMutationHeaders(session),
      body: JSON.stringify({ email, roleId }),
    });

    const data = await response.json();
    if (!response.ok || data.status === "error") {
      return {
        success: false,
        message: data.message || "Failed to send invitation",
      };
    }
    return {
      success: true,
      message: "Invitation sent successfully",
      data: mapToInvitationDTO(data.data),
    };
  } catch (error) {
    console.error("[Superadmin DAL] inviteUser Error:", error);
    return { success: false, message: "Server error" };
  }
}

export async function revokeInvitationDAL(invitationId) {
  const session = await verifySession();
  if (!session.isAuth) return { success: false, message: "Unauthorized" };

  try {
    const response = await fetch(
      `${config.API_BASE_URL}/admin/invites/${invitationId}`,
      {
        method: "DELETE",
        headers: await getMutationHeaders(session),
      },
    );

    const data = await response.json();
    if (!response.ok || data.status === "error") {
      return {
        success: false,
        message: data.message || "Failed to revoke invitation",
      };
    }
    return { success: true, message: "Invitation revoked" };
  } catch (error) {
    console.error("[Superadmin DAL] revokeInvitation Error:", error);
    return { success: false, message: "Server error" };
  }
}

export async function createRoleDAL(name, description, permissionIds) {
  const session = await verifySession();
  if (!session.isAuth) return { success: false, message: "Unauthorized" };

  try {
    const response = await fetch(`${config.API_BASE_URL}/superadmin/roles`, {
      method: "POST",
      headers: await getMutationHeaders(session),
      body: JSON.stringify({ name, description, permissionIds }),
    });

    const data = await response.json();
    if (!response.ok || data.status === "error") {
      return {
        success: false,
        message: data.message || "Failed to create role",
      };
    }
    return {
      success: true,
      message: "Role created successfully",
      data: mapToRoleDTO(data.data),
    };
  } catch (error) {
    console.error("[Superadmin DAL] createRole Error:", error);
    return { success: false, message: "Server error" };
  }
}

export async function updateRoleDAL(roleId, name, description, permissionIds) {
  const session = await verifySession();
  if (!session.isAuth) return { success: false, message: "Unauthorized" };

  try {
    const response = await fetch(
      `${config.API_BASE_URL}/superadmin/roles/${roleId}`,
      {
        method: "PUT",
        headers: await getMutationHeaders(session),
        body: JSON.stringify({ name, description, permissionIds }),
      },
    );

    const data = await response.json();
    if (!response.ok || data.status === "error") {
      return {
        success: false,
        message: data.message || "Failed to update role",
      };
    }
    return {
      success: true,
      message: "Role updated successfully",
      data: mapToRoleDTO(data.data),
    };
  } catch (error) {
    console.error("[Superadmin DAL] updateRole Error:", error);
    return { success: false, message: "Server error" };
  }
}

export async function deleteRoleDAL(roleId) {
  const session = await verifySession();
  if (!session.isAuth) return { success: false, message: "Unauthorized" };

  try {
    const response = await fetch(
      `${config.API_BASE_URL}/superadmin/roles/${roleId}`,
      {
        method: "DELETE",
        headers: await getMutationHeaders(session),
      },
    );

    const data = await response.json();
    if (!response.ok || data.status === "error") {
      return {
        success: false,
        message: data.message || "Failed to delete role",
      };
    }
    return { success: true, message: "Role deleted successfully" };
  } catch (error) {
    console.error("[Superadmin DAL] deleteRole Error:", error);
    return { success: false, message: "Server error" };
  }
}

export const getAuditLogsDAL = cache(async (page = 1, limit = 20, scope) => {
  const session = await verifySession();
  if (!session.isAuth)
    return { logs: [], pagination: { total: 0, pages: 0, page: 1, limit: 20 } };

  try {
    const headersList = await headers();
    const userAgent = headersList.get("user-agent") || "";
    const response = await fetch(
      // `scope=administrative` restricts the page (and its pagination total) to
      // the actions an administrator performs on identities and access. Without
      // it the endpoint returns the whole trail, which is what Audit Logs shows.
      //
      // This console reads its own route: SUPERADMIN is authorized on
      // `/admin/audit-logs` too, but a superadmin screen should not have to depend
      // on an `/admin` path to render.
      `${config.API_BASE_URL}/superadmin/audit-logs?page=${page}&limit=${limit}${
        scope ? `&scope=${encodeURIComponent(scope)}` : ""
      }`,
      {
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          "Content-Type": "application/json",
          "User-Agent": userAgent,
        },
        next: { revalidate: 0 },
      },
    );

    if (!response.ok)
      return {
        logs: [],
        pagination: { total: 0, pages: 0, page: 1, limit: 20 },
      };
    const data = await response.json();
    const result = data.data || {};
    const rawLogs = result.logs || [];
    return {
      logs: rawLogs.map(mapToAuditLogDTO),
      pagination: result.pagination || {
        total: rawLogs.length,
        pages: 1,
        page: 1,
        limit,
      },
    };
  } catch (error) {
    console.error("[Superadmin DAL] getAuditLogs Error:", error);
    return { logs: [], pagination: { total: 0, pages: 0, page: 1, limit: 20 } };
  }
});

export const getBlacklistDAL = cache(async () => {
  const session = await verifySession();
  if (!session.isAuth) return [];

  try {
    const headersList = await headers();
    const userAgent = headersList.get("user-agent") || "";
    const response = await fetch(
      `${config.API_BASE_URL}/superadmin/security/blacklist`,
      {
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          "Content-Type": "application/json",
          "User-Agent": userAgent,
        },
        next: { revalidate: 0 },
      },
    );

    if (!response.ok) return [];
    const data = await response.json();
    const list = data.data || [];
    return list.map(mapToBlacklistDTO);
  } catch (error) {
    console.error("[Superadmin DAL] getBlacklist Error:", error);
    return [];
  }
});

export async function addToBlacklistDAL(type, value, reason, expiresAt) {
  const session = await verifySession();
  if (!session.isAuth) return { success: false, message: "Unauthorized" };

  try {
    const response = await fetch(
      `${config.API_BASE_URL}/superadmin/security/blacklist`,
      {
        method: "POST",
        headers: await getMutationHeaders(session),
        body: JSON.stringify({
          type,
          value,
          reason,
          expiresAt: expiresAt || null,
        }),
      },
    );

    const data = await response.json();
    if (!response.ok || data.status === "error") {
      return {
        success: false,
        message: data.message || "Failed to add to blacklist",
      };
    }
    return {
      success: true,
      message: "Added to security blacklist",
      data: mapToBlacklistDTO(data.data),
    };
  } catch (error) {
    console.error("[Superadmin DAL] addToBlacklist Error:", error);
    return { success: false, message: "Server error" };
  }
}

export async function removeFromBlacklistDAL(value) {
  const session = await verifySession();
  if (!session.isAuth) return { success: false, message: "Unauthorized" };

  try {
    const response = await fetch(
      `${config.API_BASE_URL}/superadmin/security/blacklist/${encodeURIComponent(value)}`,
      {
        method: "DELETE",
        headers: await getMutationHeaders(session),
      },
    );

    const data = await response.json();
    if (!response.ok || data.status === "error") {
      return {
        success: false,
        message: data.message || "Failed to remove from blacklist",
      };
    }
    return { success: true, message: "Removed from security blacklist" };
  } catch (error) {
    console.error("[Superadmin DAL] removeFromBlacklist Error:", error);
    return { success: false, message: "Server error" };
  }
}
