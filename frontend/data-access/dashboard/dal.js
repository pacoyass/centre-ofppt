import { cache } from "react";
import "server-only";

import { apiRequest } from "@/data-access/api-client";
import { verifySession } from "@/data-access/auth/dal";
import { emptyTeacherDashboardDTO, mapToTeacherDashboardDTO } from "./dto";

/**
 * Dashboard DAL — the only module that talks to `/api/dashboard/teacher`
 * (AGENTS.md Data Security Rules, rules 1 and 3).
 *
 * A read, so it answers with a discriminated state rather than an empty payload:
 * "you have nothing yet" and "the numbers could not be loaded" are different
 * states and the page must render them differently.
 *
 * The endpoint takes no parameters — not a teacher id, not a date range — so
 * there is nothing here that could widen the query beyond the session's owner
 * (BR-10.1). `cache()` deduplicates the call inside one render; the transport
 * itself is `no-store`.
 */

const DASHBOARD_PATH = "/dashboard/teacher";

/** Result kinds a read can produce. */
export const DASHBOARD_READ_STATE = Object.freeze({
  OK: "ok",
  UNAUTHENTICATED: "unauthenticated",
  ERROR: "error",
});

/**
 * The teacher's dashboard.
 *
 * @returns {Promise<{ state: string, dashboard: object, message?: string }>}
 */
export const getTeacherDashboardDAL = cache(async () => {
  const session = await verifySession();

  if (!session.isAuth || !session.accessToken) {
    return {
      state: DASHBOARD_READ_STATE.UNAUTHENTICATED,
      dashboard: emptyTeacherDashboardDTO(),
    };
  }

  const result = await apiRequest(DASHBOARD_PATH, {
    accessToken: session.accessToken,
  });

  if (!result.ok) {
    return {
      state: DASHBOARD_READ_STATE.ERROR,
      dashboard: emptyTeacherDashboardDTO(),
      message: result.message,
    };
  }

  const dashboard = mapToTeacherDashboardDTO(result.data);

  if (!dashboard) {
    return {
      state: DASHBOARD_READ_STATE.ERROR,
      dashboard: emptyTeacherDashboardDTO(),
      message: "The dashboard response could not be read.",
    };
  }

  return { state: DASHBOARD_READ_STATE.OK, dashboard };
});
