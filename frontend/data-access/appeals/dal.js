import { cache } from "react";
import "server-only";

import { apiRequest } from "@/data-access/api-client";
import { verifySession } from "@/data-access/auth/dal";
import { mutateRequest } from "@/data-access/request";
import {
  mapToAppealDecisionDTO,
  mapToAppealDTO,
  mapToAppealListDTO,
  toAppealFailure,
} from "./dto";

/**
 * Appeals DAL — the only module that talks to `/api/appeals`
 * (AGENTS.md Data Security Rules, rules 1 and 3).
 *
 * ## Reads answer with a state
 *
 * `ok | unauthenticated | not-found | error`. "Not yours" and "does not exist"
 * are the same `404` from the backend, so they are the same state here; the page
 * says "this appeal is no longer available" rather than guessing which.
 *
 * ## Writes answer with a kind
 *
 * Filing can be refused for reasons the student must hear in their own words
 * (`APPEAL_WINDOW_CLOSED`, `APPEAL_ALREADY_OPEN`, a validation failure on the
 * message length), and deciding can be refused because the appeal moved on. The
 * DAL classifies through `toAppealFailure`, so no page branches on a status
 * number.
 */

const APPEALS_PATH = "/appeals";

/** Result kinds a read can produce. */
export const APPEAL_READ_STATE = Object.freeze({
  OK: "ok",
  UNAUTHENTICATED: "unauthenticated",
  NOT_FOUND: "not-found",
  ERROR: "error",
});

/**
 * @param {string} path
 * @returns {Promise<object>}
 */
async function read(path) {
  const session = await verifySession();

  if (!session.isAuth || !session.accessToken) {
    return { unauthenticated: true };
  }

  return apiRequest(path, { accessToken: session.accessToken });
}

/**
 * The appeals this caller may see — their own for a student, the ones on their
 * assessments for a teacher.
 *
 * @param {{status?: string, scope?: string, assessmentId?: string,
 *   page?: number, limit?: number}} [query]
 * @returns {Promise<{ state: string, items: object[], total: number,
 *   message?: string }>}
 */
export const getAppealsDAL = cache(async (query = {}) => {
  const params = new URLSearchParams();

  for (const key of ["status", "scope", "assessmentId", "page", "limit"]) {
    const value = query[key];
    if (value !== undefined && value !== null && value !== "") {
      params.set(key, String(value));
    }
  }

  const serialized = params.toString();
  const result = await read(
    `${APPEALS_PATH}${serialized ? `?${serialized}` : ""}`,
  );

  if (result.unauthenticated) {
    return { state: APPEAL_READ_STATE.UNAUTHENTICATED, items: [], total: 0 };
  }

  if (!result.ok) {
    return {
      state: APPEAL_READ_STATE.ERROR,
      items: [],
      total: 0,
      message: result.message,
    };
  }

  return { state: APPEAL_READ_STATE.OK, ...mapToAppealListDTO(result.data) };
});

/**
 * One appeal, its thread and the actions the caller may take.
 *
 * @param {string} appealId
 * @returns {Promise<{ state: string, appeal: object|null, message?: string }>}
 */
export const getAppealDAL = cache(async (appealId) => {
  if (!appealId) {
    return { state: APPEAL_READ_STATE.NOT_FOUND, appeal: null };
  }

  const result = await read(`${APPEALS_PATH}/${encodeURIComponent(appealId)}`);

  if (result.unauthenticated) {
    return { state: APPEAL_READ_STATE.UNAUTHENTICATED, appeal: null };
  }

  if (!result.ok) {
    return {
      state:
        result.status === 404
          ? APPEAL_READ_STATE.NOT_FOUND
          : APPEAL_READ_STATE.ERROR,
      appeal: null,
      message: result.message,
    };
  }

  const appeal = mapToAppealDTO(result.data);

  if (!appeal) {
    return {
      state: APPEAL_READ_STATE.ERROR,
      appeal: null,
      message: "The appeal response could not be read.",
    };
  }

  return { state: APPEAL_READ_STATE.OK, appeal };
});

/**
 * `POST /api/appeals` — file an appeal.
 *
 * @param {{attemptId: string, scope: 'QUESTION'|'OVERALL', answerId?: string,
 *   message: string}} input
 * @returns {Promise<{ success: boolean, message: string, kind?: string,
 *   code?: string|null, appeal?: object, fieldErrors?: Array<object> }>}
 */
export async function createAppealDAL(input) {
  const body = {
    attemptId: input.attemptId,
    scope: input.scope,
    message: input.message,
  };

  if (input.scope === "QUESTION") {
    body.answerId = input.answerId;
  }

  const result = await mutateRequest(APPEALS_PATH, "POST", body);

  if (!result.success) {
    const failure = toAppealFailure(result, "Your appeal could not be filed.");
    return {
      success: false,
      kind: failure.kind,
      code: failure.code,
      message: failure.message,
      fieldErrors: failure.fieldErrors,
    };
  }

  return {
    success: true,
    message: "",
    appeal: mapToAppealDTO(result.data?.appeal),
  };
}

/**
 * `PATCH /api/appeals/:appealId` — the owning teacher's decision.
 *
 * @param {string} appealId
 * @param {{status: 'ACCEPTED'|'REJECTED', decisionMessage: string,
 *   adjustments?: Array<{answerId: string, awardedPoints: string,
 *   reason?: string}>}} input
 * @returns {Promise<{ success: boolean, message: string, kind?: string,
 *   code?: string|null, outcome?: object, fieldErrors?: Array<object> }>}
 */
export async function decideAppealDAL(appealId, input) {
  const body = {
    status: input.status,
    decisionMessage: input.decisionMessage,
  };

  if (Array.isArray(input.adjustments) && input.adjustments.length > 0) {
    body.adjustments = input.adjustments;
  }

  const result = await mutateRequest(
    `${APPEALS_PATH}/${encodeURIComponent(appealId)}`,
    "PATCH",
    body,
  );

  if (!result.success) {
    const failure = toAppealFailure(result, "The decision could not be saved.");
    return {
      success: false,
      kind: failure.kind,
      code: failure.code,
      message: failure.message,
      fieldErrors: failure.fieldErrors,
    };
  }

  return {
    success: true,
    message: "",
    outcome: mapToAppealDecisionDTO(result.data),
  };
}

/**
 * `POST /api/appeals/:appealId/messages` — add one message to the thread.
 *
 * A student may only write a student-visible message; the backend refuses
 * `INTERNAL` from that side rather than downgrading it, and this transport does
 * not try to hide the attempt — the refusal is the honest answer.
 *
 * @param {string} appealId
 * @param {{body: string, visibility?: 'STUDENT_VISIBLE'|'INTERNAL'}} input
 * @returns {Promise<{ success: boolean, message: string, kind?: string,
 *   code?: string|null, fieldErrors?: Array<object>, sent?: object }>}
 */
export async function addAppealMessageDAL(appealId, input) {
  const body = { body: input.body };

  // Sent only when asked for, so the server's default decides the common case.
  if (input.visibility === "INTERNAL") body.visibility = "INTERNAL";

  const result = await mutateRequest(
    `${APPEALS_PATH}/${encodeURIComponent(appealId)}/messages`,
    "POST",
    body,
  );

  if (!result.success) {
    const failure = toAppealFailure(result, "Your message could not be sent.");
    return {
      success: false,
      kind: failure.kind,
      code: failure.code,
      message: failure.message,
      fieldErrors: failure.fieldErrors,
    };
  }

  return {
    success: true,
    message: "",
    sent: mapToAppealMessageDTO(result.data?.message),
  };
}

/**
 * `POST /api/appeals/:appealId/withdraw` — the student takes the appeal back.
 *
 * No body: the appeal is in the path and the student is in the session.
 *
 * @param {string} appealId
 * @returns {Promise<{ success: boolean, message: string, kind?: string,
 *   code?: string|null, appeal?: object }>}
 */
export async function withdrawAppealDAL(appealId) {
  const result = await mutateRequest(
    `${APPEALS_PATH}/${encodeURIComponent(appealId)}/withdraw`,
    "POST",
    {},
  );

  if (!result.success) {
    const failure = toAppealFailure(
      result,
      "This appeal could not be withdrawn.",
    );
    return {
      success: false,
      kind: failure.kind,
      code: failure.code,
      message: failure.message,
    };
  }

  return {
    success: true,
    message: "",
    appeal: mapToAppealDTO(result.data),
  };
}
