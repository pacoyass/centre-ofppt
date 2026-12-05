import { cache } from "react";
import "server-only";

import { verifySession } from "@/data-access/auth/dal";
import { config } from "@/lib/config";
import { mapToNotificationListDTO } from "./dto";

/**
 * Notifications DAL — the only module that talks to `/api/notifications`.
 *
 * Reads answer with a **discriminated result**, not an empty list. The earlier
 * shape collapsed every failure into `[]` and `0`, which is indistinguishable
 * from "you have no notifications" — the exact confusion the Dashboard must not
 * show. A caller can now tell a failed read from a genuine empty one.
 */

/** Result kinds a notification read can produce. */
export const NOTIFICATION_READ_STATE = Object.freeze({
  OK: "ok",
  UNAUTHENTICATED: "unauthenticated",
  ERROR: "error",
});

const EMPTY_PAGE = {
  notifications: [],
  total: 0,
  page: 1,
  limit: 20,
  totalPages: 0,
};

/**
 * One page of the signed-in user's notifications, newest first.
 *
 * @returns {Promise<{ state: string, page: object }>}
 */
export const getNotificationsResult = cache(async (page = 1, limit = 20) => {
  const session = await verifySession();

  if (!session.isAuth || !session.accessToken) {
    return { state: NOTIFICATION_READ_STATE.UNAUTHENTICATED, page: EMPTY_PAGE };
  }

  const res = await fetch(
    `${config.API_BASE_URL}/notifications?page=${page}&limit=${limit}`,
    {
      headers: { Authorization: `Bearer ${session.accessToken}` },
      cache: "no-store",
    },
  );

  if (!res.ok)
    return { state: NOTIFICATION_READ_STATE.ERROR, page: EMPTY_PAGE };

  const json = await res.json();
  return {
    state: NOTIFICATION_READ_STATE.OK,
    page: mapToNotificationListDTO(json?.data),
  };
});

/**
 * The unread count, or `null` when it could not be read.
 *
 * `null` rather than `0`: a zero is a real, reportable figure and must never be
 * produced by a failure.
 *
 * @returns {Promise<{ state: string, count: number|null }>}
 */
export const getUnreadCountResult = cache(async () => {
  const session = await verifySession();

  if (!session.isAuth || !session.accessToken) {
    return { state: NOTIFICATION_READ_STATE.UNAUTHENTICATED, count: null };
  }

  const res = await fetch(`${config.API_BASE_URL}/notifications/unread-count`, {
    headers: { Authorization: `Bearer ${session.accessToken}` },
    cache: "no-store",
  });

  if (!res.ok) return { state: NOTIFICATION_READ_STATE.ERROR, count: null };

  const json = await res.json();
  const count = json?.data?.count;

  // A malformed payload is a failed read, not a zero.
  if (!Number.isFinite(count)) {
    return { state: NOTIFICATION_READ_STATE.ERROR, count: null };
  }

  return { state: NOTIFICATION_READ_STATE.OK, count };
});

/**
 * The pre-migration shapes, kept for compatibility.
 *
 * They collapse a failure to an empty page or `0`. Nothing in the application
 * imports them today; the Dashboard uses the result-returning reads above.
 */
export const getNotificationsDAL = cache(async (page = 1, limit = 20) => {
  const result = await getNotificationsResult(page, limit);
  return result.page;
});

export const getUnreadCountDAL = cache(async () => {
  const result = await getUnreadCountResult();
  return result.state === NOTIFICATION_READ_STATE.OK ? result.count : 0;
});

export const getRecentNotificationsDAL = cache(async (limit = 5) => {
  const result = await getNotificationsResult(1, limit);
  return result.page.notifications.slice(0, limit);
});
