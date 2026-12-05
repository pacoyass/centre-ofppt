/**
 * Appeal read-only queries.
 * This file has NO "use server" directive.
 * Server Components import from here so a read never crosses the Server Action
 * boundary (same reason as `actions/results-queries.js`).
 */

import { getAppealDAL, getAppealsDAL } from "@/data-access/appeals/dal";

/**
 * @param {object} [query]
 * @returns {Promise<{ state: string, items: object[], total: number,
 *   message?: string }>}
 */
export async function fetchAppeals(query) {
  return getAppealsDAL(query);
}

/**
 * @param {string} appealId
 * @returns {Promise<{ state: string, appeal: object|null, message?: string }>}
 */
export async function fetchAppeal(appealId) {
  return getAppealDAL(appealId);
}
