/**
 * Dashboard read-only queries.
 * This file has NO "use server" directive.
 * Server Components import from here so a read never crosses the Server Action
 * boundary (same reason as `actions/results-queries.js`).
 */

import { getTeacherDashboardDAL } from "@/data-access/dashboard/dal";

/**
 * @returns {Promise<{ state: string, dashboard: object, message?: string }>}
 */
export async function fetchTeacherDashboard() {
  return getTeacherDashboardDAL();
}
