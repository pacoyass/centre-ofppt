import { cache } from "react";
import "server-only";

import { verifySession } from "@/data-access/auth/dal";
import { getCsrfConfig } from "@/lib/actions";
import { apiRequest } from "../api-client";
import { mapToClassDetailDTO, mapToClassDTO, mapToClassListDTO } from "./dto";

/**
 * Classes DAL — the only module that talks to `/api/classes`
 * (AGENTS.md Data Security Rules, rules 1 and 3).
 *
 * Reads and writes both go through `apiRequest`, so the documented
 * `{ status: 'success' | 'error' }` envelope is mapped once, and every response
 * is shaped by `dto.js` before it leaves this module.
 *
 * Mutations re-verify the session and fetch a CSRF token *here*, inside the
 * transport (rule 4). A page-level guard is not enough: server actions are
 * reachable by direct POST.
 *
 * Reads return a discriminated result so a page can tell "you have no classes"
 * apart from "the classes could not be loaded" — an empty list is never used to
 * disguise a failure.
 */

const CLASSES_PATH = "/classes";

/** Result kinds a read can produce. */
export const CLASS_READ_STATE = Object.freeze({
  OK: "ok",
  UNAUTHENTICATED: "unauthenticated",
  NOT_FOUND: "not-found",
  ERROR: "error",
});

const EMPTY_PAGE = { items: [], total: 0, page: 1, limit: 20, totalPages: 0 };

/**
 * Builds the list query string from already-validated options.
 *
 * @param {{ page?: number, limit?: number, status?: string, search?: string,
 *   sort?: string, order?: string }} query
 * @returns {string}
 */
function toQueryString(query) {
  const params = new URLSearchParams();

  if (query.page) params.set("page", String(query.page));
  if (query.limit) params.set("limit", String(query.limit));
  if (query.status) params.set("status", query.status);
  if (query.search) params.set("search", query.search);
  if (query.sort) params.set("sort", query.sort);
  if (query.order) params.set("order", query.order);

  const serialized = params.toString();
  return serialized ? `?${serialized}` : "";
}

/**
 * Lists the signed-in teacher's classes.
 *
 * @param {{ page?: number, limit?: number, status?: string, search?: string,
 *   sort?: string, order?: string }} [query]
 * @returns {Promise<{ state: string, page: object, message?: string }>}
 */
export const getClassesDAL = cache(async (query = {}) => {
  const session = await verifySession();

  if (!session.isAuth || !session.accessToken) {
    return { state: CLASS_READ_STATE.UNAUTHENTICATED, page: EMPTY_PAGE };
  }

  const result = await apiRequest(`${CLASSES_PATH}${toQueryString(query)}`, {
    accessToken: session.accessToken,
  });

  if (!result.ok) {
    return {
      state: CLASS_READ_STATE.ERROR,
      page: EMPTY_PAGE,
      message: result.message,
    };
  }

  return { state: CLASS_READ_STATE.OK, page: mapToClassListDTO(result.data) };
});

/**
 * Reads one owned class with its counters and read-only roster.
 *
 * @param {string} classId
 * @returns {Promise<{ state: string, class: object|null, message?: string }>}
 */
export const getClassDAL = cache(async (classId) => {
  const session = await verifySession();

  if (!session.isAuth || !session.accessToken) {
    return { state: CLASS_READ_STATE.UNAUTHENTICATED, class: null };
  }

  if (!classId) {
    return { state: CLASS_READ_STATE.NOT_FOUND, class: null };
  }

  const result = await apiRequest(
    `${CLASSES_PATH}/${encodeURIComponent(classId)}`,
    { accessToken: session.accessToken },
  );

  if (!result.ok) {
    // A class owned by another teacher answers 404 by design, so "not found"
    // here means both "does not exist" and "not yours" — never distinguished.
    const state =
      result.status === 404
        ? CLASS_READ_STATE.NOT_FOUND
        : CLASS_READ_STATE.ERROR;

    return { state, class: null, message: result.message };
  }

  const record = mapToClassDetailDTO(result.data);

  if (!record) {
    return {
      state: CLASS_READ_STATE.ERROR,
      class: null,
      message: "The class response could not be read.",
    };
  }

  return { state: CLASS_READ_STATE.OK, class: record };
});

/**
 * Performs one authenticated, CSRF-protected mutation.
 *
 * Session and CSRF are resolved inside this helper so no caller can forget them.
 *
 * @param {string} path resource path below `/classes`
 * @param {string} method
 * @param {object} [body]
 * @returns {Promise<{ success: boolean, message: string, status?: number,
 *   data?: object }>}
 */
async function mutate(path, method, body) {
  const session = await verifySession();

  if (!session.isAuth || !session.accessToken) {
    return {
      success: false,
      message: "Your session has expired. Sign in again to continue.",
    };
  }

  const csrfConfig = await getCsrfConfig();

  if (csrfConfig.message) {
    return {
      success: false,
      message:
        "A secure request could not be prepared. Reload the page and try again.",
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
    };
  }

  return { success: true, message: "", data: result.data ?? {} };
}

/**
 * Creates a class for the signed-in teacher.
 *
 * @param {{ name: string, code?: string, description?: string }} input
 * @returns {Promise<{ success: boolean, message: string, classId?: string }>}
 */
export async function createClassDAL(input) {
  const result = await mutate(CLASSES_PATH, "POST", input);

  if (!result.success) return result;

  const created = mapToClassDTO(result.data?.class);

  if (!created) {
    return {
      success: false,
      message: "The class was created but the response could not be read.",
    };
  }

  return {
    success: true,
    message: "Class created.",
    classId: created.id,
  };
}

/**
 * Updates the editable fields of an owned class.
 *
 * @param {string} classId
 * @param {{ name?: string, code?: string, description?: string }} input
 * @returns {Promise<{ success: boolean, message: string, classId?: string }>}
 */
export async function updateClassDAL(classId, input) {
  const result = await mutate(
    `${CLASSES_PATH}/${encodeURIComponent(classId)}`,
    "PATCH",
    input,
  );

  if (!result.success) return result;

  const updated = mapToClassDTO(result.data?.class);

  if (!updated) {
    return {
      success: false,
      message: "The class was updated but the response could not be read.",
    };
  }

  return {
    success: true,
    message: "Class updated.",
    classId: updated.id,
  };
}

/**
 * Archives an owned class (BR-1.5). Idempotent on the backend.
 *
 * @param {string} classId
 * @returns {Promise<{ success: boolean, message: string, classId?: string }>}
 */
export async function archiveClassDAL(classId) {
  const result = await mutate(
    `${CLASSES_PATH}/${encodeURIComponent(classId)}/archive`,
    "POST",
  );

  if (!result.success) return result;

  const archived = mapToClassDTO(result.data?.class);

  return {
    success: true,
    message:
      "Class archived. Its history is kept and the roster stays readable.",
    classId: archived?.id ?? classId,
  };
}

/**
 * Restores an archived class (BR-1.7).
 *
 * @param {string} classId
 * @returns {Promise<{ success: boolean, message: string, classId?: string }>}
 */
export async function restoreClassDAL(classId) {
  const result = await mutate(
    `${CLASSES_PATH}/${encodeURIComponent(classId)}/restore`,
    "POST",
  );

  if (!result.success) return result;

  const restored = mapToClassDTO(result.data?.class);

  return {
    success: true,
    message: "Class restored and active again.",
    classId: restored?.id ?? classId,
  };
}
