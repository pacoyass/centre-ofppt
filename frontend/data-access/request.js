import "server-only";

import { verifySession } from "@/data-access/auth/dal";
import { getCsrfConfig } from "@/lib/actions";
import { apiRequest } from "./api-client";

/**
 * One authenticated, CSRF-protected mutation — Phase 2 academic writes.
 *
 * Session and CSRF are resolved *inside* this helper so no caller can forget
 * them (AGENTS.md Data Security Rules, rule 4): a Server Action is reachable by
 * direct POST, so a page-level guard proves nothing here.
 *
 * This mirrors the private `mutate` in `data-access/classes/dal.js`. That copy
 * predates this module and is deliberately left untouched — the classes DAL is
 * covered by its own tests and a refactor there would enlarge this change's
 * blast radius for no behavioural gain. New student and enrollment transports
 * share this one.
 *
 * Failure is returned, never thrown: a form has to render the backend's message
 * next to the field that caused it. The token is never logged, returned or
 * stored by this module.
 *
 * ## Why `code` and `fieldErrors` are returned
 *
 * They were dropped until the attempt transports needed them. A failure is not
 * always "it did not work": `503 GRADING_UNAVAILABLE` (nothing was scored, the
 * attempt is unchanged) and `409 ATTEMPT_EXPIRED` are states the student must be
 * told about in their own words, and a status alone cannot separate them from a
 * generic conflict. Both fields are **additive** — every existing caller reads
 * `success`/`message`/`status` exactly as before.
 */

/**
 * @param {string} path resource path below `/api`, e.g. `/students`
 * @param {'POST'|'PATCH'|'DELETE'} method
 * @param {object} [body] JSON body; omitted for a bodyless call
 * @returns {Promise<{ success: boolean, message: string, status?: number,
 *   code?: string|null, fieldErrors?: Array<{field: string, message: string}>,
 *   data?: object }>}
 */
export async function mutateRequest(path, method, body) {
  const session = await verifySession();

  if (!session.isAuth || !session.accessToken) {
    return {
      success: false,
      message: "Your session has expired. Sign in again to continue.",
      status: 401,
      code: null,
      fieldErrors: [],
    };
  }

  const csrfConfig = await getCsrfConfig();

  if (csrfConfig.message) {
    return {
      success: false,
      message:
        "A secure request could not be prepared. Reload the page and try again.",
      status: null,
      code: null,
      fieldErrors: [],
    };
  }

  const result = await apiRequest(path, {
    accessToken: session.accessToken,
    method,
    body,
    headers: {
      "X-CSRF-Token": csrfConfig.csrfToken,
      Cookie: csrfConfig.cookieHeader,
    },
  });

  if (!result.ok) {
    return {
      success: false,
      message: result.message || "The request could not be completed.",
      status: result.status,
      code: result.error?.code ?? null,
      fieldErrors: Array.isArray(result.error?.errors)
        ? result.error.errors
        : [],
    };
  }

  return {
    success: true,
    message: "",
    code: null,
    fieldErrors: [],
    data: result.data ?? {},
  };
}
