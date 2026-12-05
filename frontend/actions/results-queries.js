/**
 * Result read-only queries.
 * This file has NO "use server" directive.
 * Server Components import from here so a read never crosses the Server Action
 * boundary (same reason as `actions/attempt-queries.js`).
 */

import {
  getStudentResultDAL,
  getStudentResultsDAL,
  getSubmissionDAL,
  getSubmissionsDAL,
} from "@/data-access/results/dal";

/**
 * @param {string} assessmentId
 * @param {object} [query]
 * @returns {Promise<{ state: string, page: object, message?: string }>}
 */
export async function fetchSubmissions(assessmentId, query) {
  return getSubmissionsDAL(assessmentId, query);
}

/**
 * @param {string} assessmentId
 * @param {string} attemptId
 * @returns {Promise<{ state: string, submission: object|null, message?: string }>}
 */
export async function fetchSubmission(assessmentId, attemptId) {
  return getSubmissionDAL(assessmentId, attemptId);
}

/**
 * @returns {Promise<{ state: string, items: object[], total: number,
 *   message?: string }>}
 */
export async function fetchStudentResults() {
  return getStudentResultsDAL();
}

/**
 * @param {string} attemptId
 * @returns {Promise<{ state: string, result: object|null, message?: string }>}
 */
export async function fetchStudentResult(attemptId) {
  return getStudentResultDAL(attemptId);
}
