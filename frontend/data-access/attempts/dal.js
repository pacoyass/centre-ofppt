import { cache } from "react";
import "server-only";

import { apiRequest } from "@/data-access/api-client";
import { verifySession } from "@/data-access/auth/dal";
import { mutateRequest } from "@/data-access/request";
import {
  mapToAssessmentContentDTO,
  mapToAttemptDTO,
  mapToSavedAnswersDTO,
  mapToStudentAssessmentListDTO,
  mapToSubmitResultDTO,
  toAttemptFailure,
} from "./dto";

/**
 * Attempts DAL — the only module that talks to `/api/student/assessments` and
 * `/api/attempts` (AGENTS.md Data Security Rules, rules 1 and 3).
 *
 * ## What the reads answer
 *
 * Reads return a discriminated result, never an empty container: "you have no
 * assessments" and "the list could not be loaded" are different states and the
 * page must be able to tell them apart. The three read states are `ok`,
 * `unauthenticated`, `not-found` and `error`.
 *
 * ## What the writes answer
 *
 * Writes are classified through `toAttemptFailure`, so the caller branches on
 * `kind` — `grading-unavailable`, `conflict`, `not-found`,
 * `unauthenticated` — instead of on a status number. `code` is carried through
 * from the envelope for the same reason: a `503` and a `409` are different
 * sentences to a student, and `GRADING_UNAVAILABLE` is neither of them
 * generically.
 *
 * ## No owner is ever sent
 *
 * The backend derives the student from the verified session. Nothing here can
 * name a student, a class or an attempt that is not the caller's, and a foreign
 * attempt answers the same `404` a missing one does — the DTO keeps that state
 * as `not-found` rather than inventing a distinction.
 */

const STUDENT_ASSESSMENTS_PATH = "/student/assessments";
const ATTEMPTS_PATH = "/attempts";

/** Result kinds a read can produce. */
export const ATTEMPT_READ_STATE = Object.freeze({
  OK: "ok",
  UNAUTHENTICATED: "unauthenticated",
  NOT_FOUND: "not-found",
  ERROR: "error",
});

/**
 * One authenticated read of this student's own data.
 *
 * @param {string} path
 * @returns {Promise<object>} the transport result
 */
async function read(path) {
  const session = await verifySession();

  if (!session.isAuth || !session.accessToken) {
    return { state: ATTEMPT_READ_STATE.UNAUTHENTICATED, failure: null };
  }

  return apiRequest(path, { accessToken: session.accessToken });
}

/**
 * The assessments this student may act on.
 *
 * @returns {Promise<{ state: string, items: object[], total: number,
 *   message?: string }>}
 */
export const getStudentAssessmentsDAL = cache(async () => {
  const result = await read(STUDENT_ASSESSMENTS_PATH);

  if (result.state === ATTEMPT_READ_STATE.UNAUTHENTICATED) {
    return { state: ATTEMPT_READ_STATE.UNAUTHENTICATED, items: [], total: 0 };
  }

  if (!result.ok) {
    return {
      state: ATTEMPT_READ_STATE.ERROR,
      items: [],
      total: 0,
      message: result.message,
    };
  }

  const page = mapToStudentAssessmentListDTO(result.data);

  return { state: ATTEMPT_READ_STATE.OK, ...page };
});

/**
 * One version's content, for starting or resuming an attempt.
 *
 * @param {string} versionId
 * @returns {Promise<{ state: string, content: object|null, message?: string }>}
 */
export const getAssessmentContentDAL = cache(async (versionId) => {
  if (!versionId) {
    return { state: ATTEMPT_READ_STATE.NOT_FOUND, content: null };
  }

  const result = await read(
    `${STUDENT_ASSESSMENTS_PATH}/${encodeURIComponent(versionId)}`,
  );

  if (result.state === ATTEMPT_READ_STATE.UNAUTHENTICATED) {
    return { state: ATTEMPT_READ_STATE.UNAUTHENTICATED, content: null };
  }

  if (!result.ok) {
    const failure = toAttemptFailure(
      {
        status: result.status,
        code: result.error?.code,
        message: result.message,
      },
      "This assessment could not be opened.",
    );

    return {
      state:
        failure.kind === "not-found"
          ? ATTEMPT_READ_STATE.NOT_FOUND
          : ATTEMPT_READ_STATE.ERROR,
      content: null,
      message: failure.message,
    };
  }

  const content = mapToAssessmentContentDTO(result.data);

  if (!content) {
    return {
      state: ATTEMPT_READ_STATE.ERROR,
      content: null,
      message: "The assessment response could not be read.",
    };
  }

  return { state: ATTEMPT_READ_STATE.OK, content };
});

/**
 * One attempt, with its saved answers and revision.
 *
 * @param {string} attemptId
 * @returns {Promise<{ state: string, attempt: object|null, message?: string }>}
 */
export const getAttemptDAL = cache(async (attemptId) => {
  if (!attemptId) {
    return { state: ATTEMPT_READ_STATE.NOT_FOUND, attempt: null };
  }

  const result = await read(
    `${ATTEMPTS_PATH}/${encodeURIComponent(attemptId)}`,
  );

  if (result.state === ATTEMPT_READ_STATE.UNAUTHENTICATED) {
    return { state: ATTEMPT_READ_STATE.UNAUTHENTICATED, attempt: null };
  }

  if (!result.ok) {
    return {
      state:
        result.status === 404
          ? ATTEMPT_READ_STATE.NOT_FOUND
          : ATTEMPT_READ_STATE.ERROR,
      attempt: null,
      message: result.message,
    };
  }

  const attempt = mapToAttemptDTO(result.data);

  if (!attempt) {
    return {
      state: ATTEMPT_READ_STATE.ERROR,
      attempt: null,
      message: "The attempt response could not be read.",
    };
  }

  return { state: ATTEMPT_READ_STATE.OK, attempt };
});

/**
 * Starts (or resumes) the attempt on a version — `POST /api/attempts`.
 *
 * The backend is idempotent (BR-5.1), so a second call returns the existing row
 * rather than a conflict; the caller navigates either way.
 *
 * @param {string} versionId
 * @returns {Promise<{ success: boolean, message: string, attemptId: string|null,
 *   created: boolean, kind?: string, code?: string|null, status?: number|null }>}
 */
export async function startAttemptDAL(versionId) {
  const result = await mutateRequest(ATTEMPTS_PATH, "POST", {
    assessmentVersionId: versionId,
  });

  if (!result.success) {
    const failure = toAttemptFailure(
      result,
      "This attempt could not be started.",
    );
    return {
      success: false,
      message: failure.message,
      attemptId: null,
      created: false,
      kind: failure.kind,
      code: failure.code,
      status: failure.status,
    };
  }

  const created = result.data?.attempt?.id ?? null;

  return {
    success: true,
    message: "",
    attemptId: created,
    created: result.status === 201,
  };
}

/**
 * Saves one autosave batch — `POST /api/attempts/:attemptId/answers`.
 *
 * @param {string} attemptId
 * @param {{baseRevision: number, answers: Array<object>}} batch
 * @returns {Promise<{ success: boolean, message: string, kind?: string,
 *   code?: string|null, status?: number|null, saved?: object }>}
 */
export async function saveAnswersDAL(attemptId, { baseRevision, answers }) {
  const result = await mutateRequest(
    `${ATTEMPTS_PATH}/${encodeURIComponent(attemptId)}/answers`,
    "POST",
    { baseRevision, answers },
  );

  if (!result.success) {
    const failure = toAttemptFailure(result, "Your answer could not be saved.");
    return {
      success: false,
      message: failure.message,
      kind: failure.kind,
      code: failure.code,
      status: failure.status,
    };
  }

  return {
    success: true,
    message: "",
    saved: mapToSavedAnswersDTO(result.data),
  };
}

/**
 * Submits the attempt — `POST /api/attempts/:attemptId/submit`.
 *
 * `GRADING_UNAVAILABLE` is a failure the caller must show as itself: nothing was
 * scored and the attempt is unchanged, so the student may submit again. It is
 * classified, never collapsed into "something went wrong".
 *
 * @param {string} attemptId
 * @returns {Promise<{ success: boolean, message: string, kind?: string,
 *   code?: string|null, status?: number|null, submitted?: object }>}
 */
export async function submitAttemptDAL(attemptId) {
  const result = await mutateRequest(
    `${ATTEMPTS_PATH}/${encodeURIComponent(attemptId)}/submit`,
    "POST",
    { confirm: true },
  );

  if (!result.success) {
    const failure = toAttemptFailure(
      result,
      "This attempt could not be submitted.",
    );
    return {
      success: false,
      message: failure.message,
      kind: failure.kind,
      code: failure.code,
      status: failure.status,
    };
  }

  return {
    success: true,
    message: "",
    submitted: mapToSubmitResultDTO(result.data),
  };
}
