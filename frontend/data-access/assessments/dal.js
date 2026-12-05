import { cache } from "react";
import "server-only";

import { apiRequest } from "@/data-access/api-client";
import { verifySession } from "@/data-access/auth/dal";
import { mutateRequest } from "@/data-access/request";
import { mapToAssessmentDTO, mapToAssessmentListDTO } from "./dto";

/**
 * Assessments DAL — the only module that talks to `/api/assessments`
 * (AGENTS.md Data Security Rules, rules 1 and 3).
 *
 * Reads answer with a discriminated result, never an empty list: "you have no
 * assessments" and "the assessments could not be loaded" are different states
 * and the page must be able to tell them apart.
 *
 * No request carries an owner. The backend derives the teacher from the
 * verified session, so nothing here can ask for someone else's row.
 */

const ASSESSMENTS_PATH = "/assessments";

/** Result kinds a read can produce. */
export const ASSESSMENT_READ_STATE = Object.freeze({
  OK: "ok",
  UNAUTHENTICATED: "unauthenticated",
  NOT_FOUND: "not-found",
  ERROR: "error",
});

const EMPTY_PAGE = {
  items: [],
  total: 0,
  page: 1,
  limit: 20,
  totalPages: 0,
};

/**
 * @param {{ page?: number, limit?: number, status?: string, type?: string,
 *   search?: string }} query
 * @returns {string}
 */
function toQueryString(query) {
  const params = new URLSearchParams();

  if (query.page) params.set("page", String(query.page));
  if (query.limit) params.set("limit", String(query.limit));
  if (query.status) params.set("status", query.status);
  if (query.type) params.set("type", query.type);
  if (query.search) params.set("search", query.search);

  const serialized = params.toString();
  return serialized ? `?${serialized}` : "";
}

/**
 * One page of the teacher's assessments.
 *
 * @param {{ page?: number, limit?: number, status?: string, type?: string,
 *   search?: string }} [query]
 * @returns {Promise<{ state: string, page: object, message?: string }>}
 */
export const getAssessmentsDAL = cache(async (query = {}) => {
  const session = await verifySession();

  if (!session.isAuth || !session.accessToken) {
    return { state: ASSESSMENT_READ_STATE.UNAUTHENTICATED, page: EMPTY_PAGE };
  }

  const result = await apiRequest(
    `${ASSESSMENTS_PATH}${toQueryString(query)}`,
    { accessToken: session.accessToken },
  );

  if (!result.ok) {
    return {
      state: ASSESSMENT_READ_STATE.ERROR,
      page: EMPTY_PAGE,
      message: result.message,
    };
  }

  return {
    state: ASSESSMENT_READ_STATE.OK,
    page: mapToAssessmentListDTO(result.data),
  };
});

/**
 * One owned assessment.
 *
 * @param {string} assessmentId
 * @returns {Promise<{ state: string, assessment: object|null, message?: string }>}
 */
export const getAssessmentDAL = cache(async (assessmentId) => {
  const session = await verifySession();

  if (!session.isAuth || !session.accessToken) {
    return { state: ASSESSMENT_READ_STATE.UNAUTHENTICATED, assessment: null };
  }

  if (!assessmentId) {
    return { state: ASSESSMENT_READ_STATE.NOT_FOUND, assessment: null };
  }

  const result = await apiRequest(
    `${ASSESSMENTS_PATH}/${encodeURIComponent(assessmentId)}`,
    { accessToken: session.accessToken },
  );

  if (!result.ok) {
    // Another teacher's assessment answers 404, exactly like a missing one —
    // the two are never distinguished.
    const state =
      result.status === 404
        ? ASSESSMENT_READ_STATE.NOT_FOUND
        : ASSESSMENT_READ_STATE.ERROR;

    return { state, assessment: null, message: result.message };
  }

  const record = mapToAssessmentDTO(result.data);

  if (!record) {
    return {
      state: ASSESSMENT_READ_STATE.ERROR,
      assessment: null,
      message: "The assessment response could not be read.",
    };
  }

  return { state: ASSESSMENT_READ_STATE.OK, assessment: record };
});

/**
 * Creates an assessment and its first version.
 *
 * @param {object} input the validated form values
 * @returns {Promise<{ success: boolean, message: string, assessmentId?: string,
 *   status?: number }>}
 */
export async function createAssessmentDAL(input) {
  const result = await mutateRequest(ASSESSMENTS_PATH, "POST", input);

  if (!result.success) return result;

  const created = mapToAssessmentDTO(result.data);

  return {
    success: true,
    message: created?.title
      ? `“${created.title}” created.`
      : "Assessment created.",
    assessmentId: created?.id ?? null,
  };
}

/**
 * Corrects a draft.
 *
 * @param {string} assessmentId
 * @param {object} input
 * @returns {Promise<{ success: boolean, message: string, status?: number }>}
 */
export async function updateAssessmentDAL(assessmentId, input) {
  const result = await mutateRequest(
    `${ASSESSMENTS_PATH}/${encodeURIComponent(assessmentId)}`,
    "PATCH",
    input,
  );

  if (!result.success) return result;

  return { success: true, message: "Assessment updated." };
}

/**
 * Runs one lifecycle transition and returns the message the UI should show.
 *
 * @param {string} assessmentId
 * @param {"publish"|"archive"|"restore"} action
 * @returns {Promise<{ success: boolean, message: string, status?: number }>}
 */
async function transition(assessmentId, action) {
  const result = await mutateRequest(
    `${ASSESSMENTS_PATH}/${encodeURIComponent(assessmentId)}/${action}`,
    "POST",
    {},
  );

  if (!result.success) return result;

  const messages = {
    publish: "Assessment published.",
    archive: "Assessment archived.",
    restore: "Assessment restored.",
  };

  return { success: true, message: messages[action] };
}

export const publishAssessmentDAL = (id) => transition(id, "publish");
export const archiveAssessmentDAL = (id) => transition(id, "archive");
export const restoreAssessmentDAL = (id) => transition(id, "restore");
