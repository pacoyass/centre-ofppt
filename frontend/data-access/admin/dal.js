import "server-only";
import { headers } from "next/headers";
import { cache } from "react";
import { config } from "@/lib/config";
import { apiRequest } from "../api-client";
import { verifySession } from "../auth/dal";
import { mutateRequest } from "../request";
import {
  mapToAdminRoleDTO,
  mapToAdminStatsDTO,
  mapToAdminUserDTO,
  mapToAdminUserPageDTO,
} from "./dto";

export const getAdminStatsDAL = cache(async () => {
  const session = await verifySession();
  if (!session.isAuth) return null;

  try {
    const headersList = await headers();
    const response = await fetch(`${config.API_BASE_URL}/admin/stats`, {
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        "Content-Type": "application/json",
        "User-Agent": headersList.get("user-agent") || "",
      },
      next: { revalidate: 30 },
    });

    if (!response.ok) return null;
    const json = await response.json();
    return mapToAdminStatsDTO(json.data);
  } catch (error) {
    console.error("[Admin DAL] getAdminStatsDAL Error:", error);
    return null;
  }
});

// ===========================================================================
// /api/admin/* — team and role management
// ===========================================================================
//
// The stats reader above predates the shared `apiRequest` transport: it builds
// the URL from `config.API_BASE_URL` and calls `fetch` directly. The readers and
// mutations below use `apiRequest` / `mutateRequest` instead, which own the base
// URL, the `{ status, data }` envelope and the failure shape. The stats call is
// deliberately left as-is rather than refactored in the same change: it is
// already covered by the admin dashboard and rewriting it would widen the blast
// radius of this feature for no behavioural gain.

/** Stable read outcomes, mirroring `STUDENT_READ_STATE`. */
export const ADMIN_READ_STATE = Object.freeze({
  OK: "ok",
  UNAUTHENTICATED: "unauthenticated",
  FORBIDDEN: "forbidden",
  ERROR: "error",
});

export const ADMIN_USERS_PATH = "/admin/users";
export const ADMIN_ROLES_PATH = "/admin/roles";

/**
 * @param {string} state one of `ADMIN_READ_STATE`
 * @param {object} [extra] keys to merge over the empty page shape
 */
function emptyUsersPage(state, extra = {}) {
  return {
    state,
    users: [],
    total: 0,
    page: 1,
    limit: 0,
    totalPages: 0,
    message: "",
    ...extra,
  };
}

/**
 * Turns a failed `apiRequest` result into a read outcome.
 *
 * A 401 means the session died mid-page and the caller should sign the user in
 * again; a 403 means the account may not use this endpoint at all (the backend
 * admits ADMIN and SUPERADMIN only) and must not be reported as a broken page.
 */
function toReadState(result) {
  if (result.status === 401) return ADMIN_READ_STATE.UNAUTHENTICATED;
  if (result.status === 403) return ADMIN_READ_STATE.FORBIDDEN;
  return ADMIN_READ_STATE.ERROR;
}

/**
 * `GET /api/admin/users` — one page of accounts.
 *
 * `cache` dedupes the call inside a single render; the list is never cached
 * across requests, because a role change must be visible immediately.
 */
export const getAdminUsersDAL = cache(
  async ({ page = 1, limit = 20, search = "" } = {}) => {
    const session = await verifySession();

    if (!session.isAuth || !session.accessToken) {
      return emptyUsersPage(ADMIN_READ_STATE.UNAUTHENTICATED, { page, limit });
    }

    const query = new URLSearchParams({
      page: String(page),
      limit: String(limit),
    });
    if (search) query.set("search", search);

    const result = await apiRequest(`${ADMIN_USERS_PATH}?${query.toString()}`, {
      accessToken: session.accessToken,
    });

    if (!result.ok) {
      return emptyUsersPage(toReadState(result), {
        page,
        limit,
        message: result.message || "",
        status: result.status,
      });
    }

    return {
      state: ADMIN_READ_STATE.OK,
      ...mapToAdminUserPageDTO(result.data),
      message: "",
    };
  },
);

/** `GET /api/admin/roles` — every role, for the pickers and the roles page. */
export const getAdminRolesDAL = cache(async () => {
  const session = await verifySession();

  if (!session.isAuth || !session.accessToken) {
    return { state: ADMIN_READ_STATE.UNAUTHENTICATED, roles: [], message: "" };
  }

  const result = await apiRequest(ADMIN_ROLES_PATH, {
    accessToken: session.accessToken,
  });

  if (!result.ok) {
    return {
      state: toReadState(result),
      roles: [],
      message: result.message || "",
      status: result.status,
    };
  }

  const roles = Array.isArray(result.data) ? result.data : [];

  return {
    state: ADMIN_READ_STATE.OK,
    roles: roles.map(mapToAdminRoleDTO).filter(Boolean),
    message: "",
  };
});

/**
 * Wraps a mutation result.
 *
 * The response body is the updated user; it is mapped here so no caller can
 * forward the raw row (which still contains the hashes described in `dto.js`).
 * The success wording is ours because `mutateRequest` discards the backend's
 * `message` and returns `""`.
 */
function toMutationResult(result, message) {
  if (!result.success) return result;

  return {
    success: true,
    message,
    data: mapToAdminUserDTO(result.data),
  };
}

/** Ids travel in the path, so they must not be empty before they are encoded. */
function missingId(...ids) {
  if (ids.some((id) => typeof id !== "string" || id.trim() === "")) {
    return { success: false, message: "The request was incomplete." };
  }
  return null;
}

/**
 * `POST /api/admin/users/:userId/roles` — adds one role, keeps the others.
 *
 * Additive on purpose: the PATCH sibling replaces the whole set, which would
 * silently drop a multi-role account's other roles.
 */
export async function assignAdminUserRoleDAL(userId, roleId) {
  const invalid = missingId(userId, roleId);
  if (invalid) return invalid;

  const result = await mutateRequest(
    `${ADMIN_USERS_PATH}/${encodeURIComponent(userId)}/roles`,
    "POST",
    { roleId },
  );

  return toMutationResult(result, "Role added.");
}

/** `DELETE /api/admin/users/:userId/roles/:roleId` — removes exactly one role. */
export async function removeAdminUserRoleDAL(userId, roleId) {
  const invalid = missingId(userId, roleId);
  if (invalid) return invalid;

  const result = await mutateRequest(
    `${ADMIN_USERS_PATH}/${encodeURIComponent(userId)}/roles/${encodeURIComponent(roleId)}`,
    "DELETE",
    undefined,
  );

  return toMutationResult(result, "Role removed.");
}

/**
 * `PATCH /api/admin/users/:userId` — name and/or account status.
 *
 * Email is deliberately not part of this surface: an address change alters the
 * account's login identity, and this endpoint does not re-issue a verification
 * mail, so offering it here would let an admin move an account to an
 * unverified address with no confirmation step.
 */
export async function updateAdminMemberDAL(userId, input) {
  const invalid = missingId(userId);
  if (invalid) return invalid;

  const body = {};
  if (typeof input?.name === "string") body.name = input.name;
  if (typeof input?.isActive === "boolean") body.isActive = input.isActive;

  if (Object.keys(body).length === 0) {
    return { success: false, message: "Nothing to update." };
  }

  const result = await mutateRequest(
    `${ADMIN_USERS_PATH}/${encodeURIComponent(userId)}`,
    "PATCH",
    body,
  );

  const message =
    typeof body.isActive === "boolean"
      ? body.isActive
        ? "Account activated."
        : "Account suspended. The person can no longer sign in."
      : "Account updated.";

  return toMutationResult(result, message);
}

/**
 * `DELETE /api/admin/users/:userId` — revokes admin access.
 *
 * This does NOT delete anyone: `AdminService.removeMember` resets the account
 * to the default USER role. The wording here matches that behaviour, so an
 * operator never believes a person's data was erased.
 */
export async function revokeAdminAccessDAL(userId) {
  const invalid = missingId(userId);
  if (invalid) return invalid;

  const result = await mutateRequest(
    `${ADMIN_USERS_PATH}/${encodeURIComponent(userId)}`,
    "DELETE",
    undefined,
  );

  return toMutationResult(
    result,
    "Admin access revoked. The account keeps its USER role; nothing was deleted.",
  );
}
