import { cache } from "react";
import "server-only";

import { apiRequest } from "@/data-access/api-client";
import { verifySession } from "@/data-access/auth/dal";
import { mutateRequest } from "@/data-access/request";
import {
  mapToStudentCredentialDTO,
  mapToStudentDetailDTO,
  mapToStudentDTO,
  mapToStudentListDTO,
} from "./dto";

/**
 * Students DAL — the only module that talks to `/api/students`
 * (AGENTS.md Data Security Rules, rules 1 and 3).
 *
 * `POST /api/students` creates the `User`, the `StudentProfile` and the first
 * enrollment atomically (BR-2.14). It is therefore *not* how an existing
 * profile joins a second class — that is `POST /api/classes/:classId/enrollments`
 * in `data-access/enrollments/dal.js` (BR-2.7).
 *
 * `studentNumber` is server-generated and never accepted from the client
 * (BR-2.12 **[C]**): it is absent from every payload below, and the backend
 * rejects it outright rather than ignoring it.
 */

const STUDENTS_PATH = "/students";

/** Result kinds a read can produce. */
export const STUDENT_READ_STATE = Object.freeze({
  OK: "ok",
  UNAUTHENTICATED: "unauthenticated",
  NOT_FOUND: "not-found",
  ERROR: "error",
});

const EMPTY_STUDENT_PAGE = {
  items: [],
  total: 0,
  page: 1,
  limit: 20,
  totalPages: 0,
};

/**
 * Builds the list query string from already-validated options.
 *
 * Only the four parameters the endpoint declares. `sort` is absent on purpose:
 * the backend fixes the ordering, so sending one would describe a contract that
 * does not exist.
 *
 * @param {{ page?: number, limit?: number, status?: string, search?: string }} query
 * @returns {string}
 */
function toQueryString(query) {
  const params = new URLSearchParams();

  if (query.page) params.set("page", String(query.page));
  if (query.limit) params.set("limit", String(query.limit));
  if (query.status) params.set("status", query.status);
  if (query.search) params.set("search", query.search);

  const serialized = params.toString();
  return serialized ? `?${serialized}` : "";
}

/**
 * Lists every student enrolled in a class this teacher owns.
 *
 * The teacher is derived by the backend from the verified session; nothing here
 * sends an identity. A student in several owned classes arrives **once**, with
 * each class in `classes[]` — the de-duplication happens in the query, not here.
 *
 * @param {{ page?: number, limit?: number, status?: string, search?: string }} [query]
 * @returns {Promise<{ state: string, page: object, message?: string }>}
 */
export const getStudentsDAL = cache(async (query = {}) => {
  const session = await verifySession();

  if (!session.isAuth || !session.accessToken) {
    return {
      state: STUDENT_READ_STATE.UNAUTHENTICATED,
      page: EMPTY_STUDENT_PAGE,
    };
  }

  const result = await apiRequest(`${STUDENTS_PATH}${toQueryString(query)}`, {
    accessToken: session.accessToken,
  });

  if (!result.ok) {
    return {
      state: STUDENT_READ_STATE.ERROR,
      page: EMPTY_STUDENT_PAGE,
      message: result.message,
    };
  }

  return {
    state: STUDENT_READ_STATE.OK,
    page: mapToStudentListDTO(result.data),
  };
});

/**
 * Creates a student profile and its first enrollment in one class.
 *
 * @param {{ firstName: string, lastName: string, email?: string,
 *   classGroupId: string }} input
 * @returns {Promise<{ success: boolean, message: string, studentId?: string,
 *   status?: number }>}
 */
export async function createStudentDAL(input) {
  const result = await mutateRequest(STUDENTS_PATH, "POST", input);

  if (!result.success) return result;

  const created = mapToStudentDTO(result.data?.student);

  if (!created) {
    return {
      success: false,
      message: "The student was created but the response could not be read.",
    };
  }

  return {
    success: true,
    message: "Student enrolled.",
    studentId: created.id,
    // The one-time handoff. `null` when the backend emailed the credential, so
    // the caller can tell "there is something to show" from "there is not"
    // without ever seeing a field name. The value is consumed by the creating
    // form and never stored; nothing else in this module reads it.
    credential: mapToStudentCredentialDTO(result.data),
  };
}

/**
 * Reads one owned student with its enrollments.
 *
 * @param {string} studentProfileId
 * @returns {Promise<{ state: string, student: object|null, message?: string }>}
 */
export const getStudentDAL = cache(async (studentProfileId) => {
  const session = await verifySession();

  if (!session.isAuth || !session.accessToken) {
    return { state: STUDENT_READ_STATE.UNAUTHENTICATED, student: null };
  }

  if (!studentProfileId) {
    return { state: STUDENT_READ_STATE.NOT_FOUND, student: null };
  }

  const result = await apiRequest(
    `${STUDENTS_PATH}/${encodeURIComponent(studentProfileId)}`,
    { accessToken: session.accessToken },
  );

  if (!result.ok) {
    // A profile owned by another teacher answers 404, exactly like a missing
    // one — the two are never distinguished.
    const state =
      result.status === 404
        ? STUDENT_READ_STATE.NOT_FOUND
        : STUDENT_READ_STATE.ERROR;

    return { state, student: null, message: result.message };
  }

  const record = mapToStudentDetailDTO(result.data);

  if (!record) {
    return {
      state: STUDENT_READ_STATE.ERROR,
      student: null,
      message: "The student response could not be read.",
    };
  }

  return { state: STUDENT_READ_STATE.OK, student: record };
});

/**
 * Corrects the editable fields of an owned profile.
 *
 * The backend accepts exactly `firstName`, `lastName` and `notes` and rejects
 * any other key, so a client-supplied `studentNumber`, `email` or `classGroupId`
 * is a `400` rather than a silent no-op.
 *
 * @param {string} studentProfileId
 * @param {{ firstName?: string, lastName?: string, notes?: string }} input
 * @returns {Promise<{ success: boolean, message: string, studentId?: string,
 *   status?: number }>}
 */
export async function updateStudentDAL(studentProfileId, input) {
  const result = await mutateRequest(
    `${STUDENTS_PATH}/${encodeURIComponent(studentProfileId)}`,
    "PATCH",
    input,
  );

  if (!result.success) return result;

  const updated = mapToStudentDTO(result.data?.student);

  return {
    success: true,
    message: "Student profile updated.",
    studentId: updated?.id ?? studentProfileId,
  };
}
