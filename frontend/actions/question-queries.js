/**
 * Question read-only queries.
 * This file has NO "use server" directive.
 * Server Components import from here so a read never crosses the Server Action
 * boundary (same reason as `actions/class-queries.js`).
 */

import { getQuestionsDAL } from "@/data-access/questions/dal";

/**
 * @param {string} assessmentId
 * @returns {Promise<{ state: string, questions: object[], message?: string }>}
 */
export async function fetchQuestions(assessmentId) {
  return getQuestionsDAL(assessmentId);
}
