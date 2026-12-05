/**
 * Class read-only queries.
 * This file has NO "use server" directive.
 * Server Components import from here so a read never crosses the Server Action
 * boundary (same reason as `actions/auth-queries.js`).
 */

import { getClassDAL, getClassesDAL } from "@/data-access/classes/dal";

/**
 * @param {{ page?: number, limit?: number, status?: string, search?: string,
 *   sort?: string, order?: string }} [query]
 * @returns {Promise<{ state: string, page: object, message?: string }>}
 */
export async function fetchClasses(query) {
  return getClassesDAL(query);
}

/**
 * @param {string} classId
 * @returns {Promise<{ state: string, class: object|null, message?: string }>}
 */
export async function fetchClass(classId) {
  return getClassDAL(classId);
}
