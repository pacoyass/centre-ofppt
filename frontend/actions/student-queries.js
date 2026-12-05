/**
 * Student read-only queries.
 * This file has NO "use server" directive.
 * Server Components import from here so a read never crosses the Server Action
 * boundary (same reason as `actions/class-queries.js`).
 */

import { getStudentDAL, getStudentsDAL } from "@/data-access/students/dal";

/**
 * @param {string} studentProfileId
 * @returns {Promise<{ state: string, student: object|null, message?: string }>}
 */
export async function fetchStudent(studentProfileId) {
  return getStudentDAL(studentProfileId);
}

/**
 * The teacher's whole student body, across every class they own.
 *
 * @param {{ page?: number, limit?: number, status?: string, search?: string }} [query]
 * @returns {Promise<{ state: string, page: object, message?: string }>}
 */
export async function fetchStudents(query) {
  return getStudentsDAL(query);
}
