"use server";

import { revalidatePath } from "next/cache";
import {
  addToBlacklistDAL,
  createRoleDAL,
  deleteRoleDAL,
  getAcademicOverviewDAL,
  getAuditLogsDAL,
  getBlacklistDAL,
  getInvitationsDAL,
  getPermissionsDAL,
  getPlatformOverviewDAL,
  getRolesDAL,
  getUsersDAL,
  inviteUserDAL,
  removeFromBlacklistDAL,
  resendVerificationDAL,
  revokeInvitationDAL,
  sendMfaReminderDAL,
  toggleUserStatusDAL,
  updateRoleDAL,
  updateUserRoleDAL,
} from "@/data-access/superadmin/dal";
import { getCsrfConfig } from "@/lib/actions";

// ============================================================================
// QUERIES
// ============================================================================

/**
 * A page of platform accounts, with the filters applied by the backend.
 *
 * The filter keys are spelled out rather than forwarded wholesale, so a typo in
 * a caller cannot travel to the query string as an unknown parameter that the
 * backend would ignore while the page looks filtered.
 */
export async function fetchUsers({
  page,
  limit,
  search,
  roleName,
  isActive,
  mfaEnabled,
  emailVerified,
} = {}) {
  return await getUsersDAL({
    page,
    limit,
    filters: { search, roleName, isActive, mfaEnabled, emailVerified },
  });
}

export async function fetchRoles() {
  return await getRolesDAL();
}

export async function fetchPermissions() {
  return await getPermissionsDAL();
}

export async function fetchInvitations() {
  return await getInvitationsDAL();
}

/**
 * Audit-log page. `scope` is `"administrative"` for the overview's operations
 * panel, which must show administration rather than the sign-in stream; the
 * Audit Logs page passes nothing and gets the whole trail.
 */
export async function fetchAuditLogs(page, limit, scope) {
  return await getAuditLogsDAL(page, limit, scope);
}

export async function fetchBlacklist() {
  return await getBlacklistDAL();
}

/**
 * Platform-wide academic aggregates. Returns the DAL's availability envelope
 * unchanged, so the caller can distinguish an empty platform (`0`) from a
 * metric that could not be retrieved (`available: false`).
 */
export async function fetchAcademicOverview() {
  return await getAcademicOverviewDAL();
}

/**
 * Governance counters for the SUPERADMIN platform overview, in the same
 * availability envelope as the academic aggregates.
 */
export async function fetchPlatformOverview() {
  return await getPlatformOverviewDAL();
}

// ============================================================================
// MUTATIONS (Server Actions for useActionState)
// ============================================================================

export async function updateUserRoleAction(_prevState, formData) {
  const userId = formData.get("userId");
  const roleId = formData.get("roleId");
  if (!userId || !roleId) return { success: false, message: "Missing fields" };

  const csrfConfig = await getCsrfConfig();
  if (csrfConfig.message) return csrfConfig;

  // Actual update happens in DAL
  const result = await updateUserRoleDAL(userId, roleId);
  if (result.success) {
    revalidatePath("/superadmin");
    revalidatePath("/superadmin/users");
    revalidatePath("/superadmin/invitations");
  }
  return result;
}

export async function toggleUserStatusAction(_prevState, formData) {
  const userId = formData.get("userId");
  const isActiveStr = formData.get("isActive");
  const isActive = isActiveStr === "true";

  if (!userId) return { success: false, message: "Missing user ID" };

  const csrfConfig = await getCsrfConfig();
  if (csrfConfig.message) return csrfConfig;

  const result = await toggleUserStatusDAL(userId, isActive);
  if (result.success) {
    revalidatePath("/superadmin");
    revalidatePath("/superadmin/users");
  }
  return result;
}

/**
 * Queues a fresh email-verification link for one account.
 *
 * No `revalidatePath`, unlike the role and status actions: nothing the page
 * renders changes. A queued reminder does not verify the address, so the
 * Verified column must keep showing what the database says, and re-rendering
 * would suggest the click had already taken effect.
 */
export async function resendVerificationAction(_prevState, formData) {
  const userId = formData.get("userId");
  if (!userId) return { success: false, message: "Missing user ID" };

  const csrfConfig = await getCsrfConfig();
  if (csrfConfig.message) return csrfConfig;

  return await resendVerificationDAL(userId);
}

/**
 * Queues a reminder to enable two-factor authentication. No `revalidatePath`,
 * for the reason above: the 2FA column reflects the account, not the request.
 */
export async function sendMfaReminderAction(_prevState, formData) {
  const userId = formData.get("userId");
  if (!userId) return { success: false, message: "Missing user ID" };

  const csrfConfig = await getCsrfConfig();
  if (csrfConfig.message) return csrfConfig;

  return await sendMfaReminderDAL(userId);
}

export async function inviteUserAction(_prevState, formData) {
  const email = formData.get("email");
  const roleId = formData.get("roleId");

  if (!email || !roleId) return { success: false, message: "Missing fields" };

  const csrfConfig = await getCsrfConfig();
  if (csrfConfig.message) return csrfConfig;

  const result = await inviteUserDAL(email, roleId);
  if (result.success) {
    revalidatePath("/superadmin/invitations");
  }
  return result;
}

export async function revokeInvitationAction(_prevState, formData) {
  const invitationId = formData.get("invitationId");

  if (!invitationId)
    return { success: false, message: "Missing invitation ID" };

  const csrfConfig = await getCsrfConfig();
  if (csrfConfig.message) return csrfConfig;

  const result = await revokeInvitationDAL(invitationId);
  if (result.success) {
    revalidatePath("/superadmin/invitations");
  }
  return result;
}

export async function createRoleAction(_prevState, formData) {
  const name = formData.get("name");
  const description = formData.get("description");
  const permissionIdsStr = formData.get("permissionIds");
  const permissionIds = permissionIdsStr ? JSON.parse(permissionIdsStr) : [];

  if (!name) return { success: false, message: "Role name is required" };

  const csrfConfig = await getCsrfConfig();
  if (csrfConfig.message) return csrfConfig;

  const result = await createRoleDAL(name, description, permissionIds);
  if (result.success) {
    revalidatePath("/superadmin/roles");
  }
  return result;
}

export async function updateRoleAction(_prevState, formData) {
  const roleId = formData.get("roleId");
  const name = formData.get("name");
  const description = formData.get("description");
  const permissionIdsStr = formData.get("permissionIds");
  const permissionIds = permissionIdsStr ? JSON.parse(permissionIdsStr) : [];

  if (!roleId || !name)
    return { success: false, message: "Role ID and Name required" };

  const csrfConfig = await getCsrfConfig();
  if (csrfConfig.message) return csrfConfig;

  const result = await updateRoleDAL(roleId, name, description, permissionIds);
  if (result.success) {
    revalidatePath("/superadmin/roles");
  }
  return result;
}

export async function deleteRoleAction(_prevState, formData) {
  const roleId = formData.get("roleId");

  if (!roleId) return { success: false, message: "Missing role ID" };

  const csrfConfig = await getCsrfConfig();
  if (csrfConfig.message) return csrfConfig;

  const result = await deleteRoleDAL(roleId);
  if (result.success) {
    revalidatePath("/superadmin/roles");
  }
  return result;
}

export async function addToBlacklistAction(_prevState, formData) {
  const type = formData.get("type");
  const value = formData.get("value");
  const reason = formData.get("reason");
  const expiresAt = formData.get("expiresAt") || null;

  if (!type || !value)
    return { success: false, message: "Type and value are required" };

  const csrfConfig = await getCsrfConfig();
  if (csrfConfig.message) return csrfConfig;

  const result = await addToBlacklistDAL(type, value, reason, expiresAt);
  if (result.success) {
    revalidatePath("/superadmin/blacklist");
    revalidatePath("/superadmin");
  }
  return result;
}

export async function removeFromBlacklistAction(_prevState, formData) {
  const value = formData.get("value");

  if (!value) return { success: false, message: "Value is required" };

  const csrfConfig = await getCsrfConfig();
  if (csrfConfig.message) return csrfConfig;

  const result = await removeFromBlacklistDAL(value);
  if (result.success) {
    revalidatePath("/superadmin/blacklist");
    revalidatePath("/superadmin");
  }
  return result;
}
