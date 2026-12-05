/**
 * Assessment read-only queries.
 * This file has NO "use server" directive.
 * Server Components import from here so a read never crosses the Server Action
 * boundary (same reason as `actions/class-queries.js`).
 */

import {
  getAssessmentDAL,
  getAssessmentsDAL,
} from "@/data-access/assessments/dal";

/**
 * @param {{ page?: number, limit?: number, status?: string, type?: string,
 *   search?: string }} [query]
 * @returns {Promise<{ state: string, page: object, message?: string }>}
 */
export async function fetchAssessments(query) {
  return getAssessmentsDAL(query);
}

/**
 * @param {string} assessmentId
 * @returns {Promise<{ state: string, assessment: object|null, message?: string }>}
 */
export async function fetchAssessment(assessmentId) {
  return getAssessmentDAL(assessmentId);
}
