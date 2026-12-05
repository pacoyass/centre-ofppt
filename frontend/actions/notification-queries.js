/**
 * Notification read-only queries.
 *
 * This file has NO "use server" directive. Server Components import from here so
 * a read never crosses the Server Action boundary (same reason as
 * `actions/auth-queries.js` and `actions/class-queries.js`).
 */

import {
  getNotificationsResult,
  getUnreadCountResult,
} from "@/data-access/notifications/dal";

/**
 * The unread count, with its read state.
 *
 * @returns {Promise<{ state: string, count: number|null }>}
 */
export async function fetchUnreadNotificationCount() {
  return getUnreadCountResult();
}

/**
 * The newest notifications, with their read state.
 *
 * @param {number} [limit]
 * @returns {Promise<{ state: string, items: object[], total: number }>}
 */
export async function fetchRecentNotifications(limit = 3) {
  const result = await getNotificationsResult(1, limit);

  return {
    state: result.state,
    items: result.page.notifications,
    total: result.page.total,
  };
}
