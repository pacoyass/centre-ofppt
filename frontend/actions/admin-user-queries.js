import { getAdminRolesDAL, getAdminUsersDAL } from "@/data-access/admin/dal";

/**
 * Read path for the admin team surfaces.
 *
 * Like `class-queries.js` and `student-queries.js` this module carries no
 * `"use server"` directive: these are plain async reads called by Server
 * Components, not actions a browser can post to.
 */

/** One page of accounts (`GET /api/admin/users`). */
export async function fetchAdminUsers(params) {
  return getAdminUsersDAL(params);
}

/** Every role (`GET /api/admin/roles`). */
export async function fetchAdminRoles() {
  return getAdminRolesDAL();
}
