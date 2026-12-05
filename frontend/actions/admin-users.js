"use server";

import { revalidatePath } from "next/cache";

import {
  assignAdminUserRoleDAL,
  removeAdminUserRoleDAL,
  revokeAdminAccessDAL,
  updateAdminMemberDAL,
} from "@/data-access/admin/dal";

const USERS_PATH = "/admin/users";
const MAX_NAME = 100;

/** Trimmed text from a form field, or "" when the field is absent. */
function readText(formData, key) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Re-renders the affected surfaces.
 *
 * The dashboard counts accounts and shows the newest ones, so a role change
 * has to invalidate it as well as the list.
 */
function revalidateUsers() {
  revalidatePath(USERS_PATH);
  revalidatePath("/admin");
}

/**
 * Adds one role to an account.
 *
 * The role id arrives from a `<select>` the page already filtered to what this
 * actor may hand out, but the check that matters lives in the backend
 * (`AdminService.assignUserRole` refuses a privileged role to a non-SUPERADMIN).
 * The action forwards the id unchanged so that refusal is what the operator
 * sees, instead of a message invented here.
 */
export async function assignRole(_prevState, formData) {
  const userId = readText(formData, "userId");
  const roleId = readText(formData, "roleId");

  if (!userId) {
    return { success: false, message: "The request was incomplete." };
  }
  if (!roleId) {
    return { success: false, message: "Choose a role to add." };
  }

  const result = await assignAdminUserRoleDAL(userId, roleId);

  if (result.success) revalidateUsers();

  return { success: result.success, message: result.message };
}

/** Removes exactly one role, leaving the account's other roles in place. */
export async function removeRole(_prevState, formData) {
  const userId = readText(formData, "userId");
  const roleId = readText(formData, "roleId");

  if (!userId || !roleId) {
    return { success: false, message: "The request was incomplete." };
  }

  const result = await removeAdminUserRoleDAL(userId, roleId);

  if (result.success) revalidateUsers();

  return { success: result.success, message: result.message };
}

/**
 * Renames an account or changes whether it can sign in.
 *
 * Both shapes share one action because the backend accepts them in one body;
 * each form sends only the field it owns, and a submission that changes nothing
 * is rejected before a request is made.
 */
export async function updateMember(_prevState, formData) {
  const userId = readText(formData, "userId");

  if (!userId) {
    return { success: false, message: "The request was incomplete." };
  }

  const name = readText(formData, "name");
  const isActiveRaw = readText(formData, "isActive");

  const input = {};

  if (name) {
    if (name.length > MAX_NAME) {
      return {
        success: false,
        message: `A name cannot exceed ${MAX_NAME} characters.`,
      };
    }
    input.name = name;
  }

  if (isActiveRaw === "true" || isActiveRaw === "false") {
    input.isActive = isActiveRaw === "true";
  }

  if (Object.keys(input).length === 0) {
    return { success: false, message: "Nothing to update." };
  }

  const result = await updateAdminMemberDAL(userId, input);

  if (result.success) revalidateUsers();

  return { success: result.success, message: result.message };
}

/**
 * Revokes admin access — it does not delete the account.
 *
 * `AdminService.removeMember` resets the roles to the default USER one, and the
 * returned message says so; an operator must never read this as "the person was
 * deleted".
 */
export async function revokeAccess(_prevState, formData) {
  const userId = readText(formData, "userId");

  if (!userId) {
    return { success: false, message: "The request was incomplete." };
  }

  const result = await revokeAdminAccessDAL(userId);

  if (result.success) revalidateUsers();

  return { success: result.success, message: result.message };
}
