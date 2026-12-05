/**
 * Attempt read-only queries.
 * This file has NO "use server" directive.
 * Server Components import from here so a read never crosses the Server Action
 * boundary (same reason as `actions/assessment-queries.js`).
 */

import {
  getAssessmentContentDAL,
  getAttemptDAL,
  getStudentAssessmentsDAL,
} from "@/data-access/attempts/dal";

/**
 * @returns {Promise<{ state: string, items: object[], total: number,
 *   message?: string }>}
 */
export async function fetchStudentAssessments() {
  return getStudentAssessmentsDAL();
}

/**
 * @param {string} versionId
 * @returns {Promise<{ state: string, content: object|null, message?: string }>}
 */
export async function fetchAssessmentContent(versionId) {
  return getAssessmentContentDAL(versionId);
}

/**
 * @param {string} attemptId
 * @returns {Promise<{ state: string, attempt: object|null, message?: string }>}
 */
export async function fetchAttempt(attemptId) {
  return getAttemptDAL(attemptId);
}
