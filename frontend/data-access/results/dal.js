import { cache } from "react";
import "server-only";

import { apiRequest } from "@/data-access/api-client";
import { verifySession } from "@/data-access/auth/dal";
import { mutateRequest } from "@/data-access/request";
import {
  mapToPublishOutcomeDTO,
  mapToStudentResultDTO,
  mapToStudentResultListDTO,
  mapToSubmissionDetailDTO,
  mapToSubmissionListDTO,
  toResultFailure,
} from "./dto";

/**
 * Results DAL — the only module that talks to `§ 7`'s reads and to the
 * publication write (AGENTS.md Data Security Rules, rules 1 and 3).
 *
 * ## Two mounts, one module
 *
 * The teacher's view lives under `/api/assessments/:assessmentId/...`
 * (submissions, review, publish-results) and the student's under
 * `/api/results/...`. They are the same data with different owners, so they share
 * the DTO layer and nothing else: every function states which mount it uses.
 *
 * ## Reads answer with a state, writes with a kind
 *
 * A read returns `ok | unauthenticated | not-found | not-published | error`, so a
 * page can render "not published yet" as a state rather than as an error. A
 * mutation returns the classified `kind` from `toResultFailure`, because
 * publication can legitimately refuse (not `MANUAL`, draft version, foreign
 * assessment) and the caller must say why.
 */

const RESULTS_PATH = "/results";

/** Result kinds a read can produce. */
export const RESULT_READ_STATE = Object.freeze({
  OK: "ok",
  UNAUTHENTICATED: "unauthenticated",
  NOT_FOUND: "not-found",
  NOT_PUBLISHED: "not-published",
  ERROR: "error",
});

/**
 * One authenticated read.
 *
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
 * The teacher's submissions for one assessment.
 *
 * @param {string} assessmentId
 * @param {{status?: string, classGroupId?: string, search?: string,
 *   page?: number, limit?: number}} [query]
 * @returns {Promise<{ state: string, page: object, message?: string }>}
 */
export const getSubmissionsDAL = cache(async (assessmentId, query = {}) => {
  if (!assessmentId) {
    return { state: RESULT_READ_STATE.NOT_FOUND, page: emptyPage() };
  }

  const params = new URLSearchParams();
  for (const key of ["status", "classGroupId", "search", "page", "limit"]) {
    const value = query[key];
    if (value !== undefined && value !== null && value !== "") {
      params.set(key, String(value));
    }
  }
  const serialized = params.toString();

  const result = await read(
    `/assessments/${encodeURIComponent(assessmentId)}/submissions${
      serialized ? `?${serialized}` : ""
    }`,
  );

  if (result.unauthenticated) {
    return { state: RESULT_READ_STATE.UNAUTHENTICATED, page: emptyPage() };
  }

  if (!result.ok) {
    return {
      state:
        result.status === 404
          ? RESULT_READ_STATE.NOT_FOUND
          : RESULT_READ_STATE.ERROR,
      page: emptyPage(),
      message: result.message,
    };
  }

  return {
    state: RESULT_READ_STATE.OK,
    page: mapToSubmissionListDTO(result.data),
  };
});

/**
 * One submission, reviewed.
 *
 * @param {string} assessmentId
 * @param {string} attemptId
 * @returns {Promise<{ state: string, submission: object|null, message?: string }>}
 */
export const getSubmissionDAL = cache(async (assessmentId, attemptId) => {
  if (!assessmentId || !attemptId) {
    return { state: RESULT_READ_STATE.NOT_FOUND, submission: null };
  }

  const result = await read(
    `/assessments/${encodeURIComponent(assessmentId)}/attempts/${encodeURIComponent(attemptId)}`,
  );

  if (result.unauthenticated) {
    return { state: RESULT_READ_STATE.UNAUTHENTICATED, submission: null };
  }

  if (!result.ok) {
    return {
      state:
        result.status === 404
          ? RESULT_READ_STATE.NOT_FOUND
          : RESULT_READ_STATE.ERROR,
      submission: null,
      message: result.message,
    };
  }

  const submission = mapToSubmissionDetailDTO(result.data?.submission);

  if (!submission) {
    return {
      state: RESULT_READ_STATE.ERROR,
      submission: null,
      message: "The submission response could not be read.",
    };
  }

  return { state: RESULT_READ_STATE.OK, submission };
});

/**
 * `POST …/versions/:versionId/publish-results` — make the graded results visible.
 *
 * No body: publication publishes what is stored. The response reports how many
 * results became visible; a repeat call publishes `0` and is a success, not an
 * error (BR-7.2 idempotency).
 *
 * @param {string} assessmentId
 * @param {string} versionId
 * @returns {Promise<{ success: boolean, message: string, kind?: string,
 *   outcome?: object }>}
 */
export async function publishResultsDAL(assessmentId, versionId) {
  if (!assessmentId || !versionId) {
    return {
      success: false,
      kind: "error",
      message: "An assessment version is required.",
    };
  }

  const result = await mutateRequest(
    `/assessments/${encodeURIComponent(assessmentId)}/versions/${encodeURIComponent(versionId)}/publish-results`,
    "POST",
    {},
  );

  if (!result.success) {
    const failure = toResultFailure(
      result,
      "The results could not be published.",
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
    outcome: mapToPublishOutcomeDTO(result.data),
  };
}

/**
 * The student's own published results.
 *
 * @returns {Promise<{ state: string, items: object[], total: number,
 *   message?: string }>}
 */
export const getStudentResultsDAL = cache(async () => {
  const result = await read(RESULTS_PATH);

  if (result.unauthenticated) {
    return { state: RESULT_READ_STATE.UNAUTHENTICATED, items: [], total: 0 };
  }

  if (!result.ok) {
    return {
      state: RESULT_READ_STATE.ERROR,
      items: [],
      total: 0,
      message: result.message,
    };
  }

  return {
    state: RESULT_READ_STATE.OK,
    ...mapToStudentResultListDTO(result.data),
  };
});

/**
 * One published result for the student.
 *
 * An unpublished result answers `403 RESULT_NOT_PUBLISHED`, which is mapped to
 * the `not-published` state — the page shows "not published yet" and never a
 * partial score. The DTO is not even built on that path.
 *
 * @param {string} attemptId
 * @returns {Promise<{ state: string, result: object|null, message?: string }>}
 */
export const getStudentResultDAL = cache(async (attemptId) => {
  if (!attemptId) {
    return { state: RESULT_READ_STATE.NOT_FOUND, result: null };
  }

  const result = await read(`${RESULTS_PATH}/${encodeURIComponent(attemptId)}`);

  if (result.unauthenticated) {
    return { state: RESULT_READ_STATE.UNAUTHENTICATED, result: null };
  }

  if (!result.ok) {
    const failure = toResultFailure(
      {
        status: result.status,
        code: result.error?.code,
        message: result.message,
      },
      "This result could not be loaded.",
    );

    const stateByKind = {
      "not-published": RESULT_READ_STATE.NOT_PUBLISHED,
      "not-found": RESULT_READ_STATE.NOT_FOUND,
    };

    return {
      state: stateByKind[failure.kind] ?? RESULT_READ_STATE.ERROR,
      result: null,
      message: failure.message,
    };
  }

  const record = mapToStudentResultDTO(result.data?.result);

  if (!record) {
    return {
      state: RESULT_READ_STATE.ERROR,
      result: null,
      message: "The result response could not be read.",
    };
  }

  return { state: RESULT_READ_STATE.OK, result: record };
});

/** A page-shaped empty result, so a page never destructures `undefined`. */
function emptyPage() {
  return { items: [], total: 0, page: 1, limit: 0, totalPages: 0 };
}
