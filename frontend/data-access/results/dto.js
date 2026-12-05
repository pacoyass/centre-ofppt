import "server-only";

import { isDecimalString } from "@/data-access/dto/decimal";

/**
 * Result DTO mappers — `api_contracts.md` § 7.
 *
 * Two allow-lists with different reach:
 *
 * - **Teacher** (`mapToSubmissionListDTO`, `mapToSubmissionDetailDTO`): the
 *   reviewer may see the answer key and every award.
 * - **Student** (`mapToStudentResultListDTO`, `mapToStudentResultDTO`): this
 *   layer is reached only after the backend has refused an unpublished result, so
 *   the values mapped here are already lawful to show. Even so, every field is
 *   copied explicitly — a payload that started carrying an internal id would not
 *   reach a component.
 *
 * `RESULT_NOT_PUBLISHED` is classified as its own kind, not as a generic
 * forbidden error: the student page renders "not published yet", which is a
 * state, not a failure.
 */

/** Failure kinds the UI branches on. */
export const RESULT_FAILURE_KIND = Object.freeze({
  UNAUTHENTICATED: "unauthenticated",
  NOT_FOUND: "not-found",
  NOT_PUBLISHED: "not-published",
  FORBIDDEN: "forbidden",
  CONFLICT: "conflict",
  ERROR: "error",
});

const toText = (value) => (typeof value === "string" ? value : "");
const toTextOrNull = (value) =>
  typeof value === "string" && value.length > 0 ? value : null;
const toCountOrNull = (value) => (Number.isFinite(value) ? value : null);
const toDecimalOrNull = (value) => (isDecimalString(value) ? value : null);
const toInstantOrNull = (value) => toTextOrNull(value);

/**
 * Classifies a failed result request.
 *
 * @param {{status?: number|null, code?: string|null, message?: string}|null} failure
 * @param {string} [fallback]
 * @returns {{kind: string, code: string|null, status: number|null, message: string}}
 */
export function toResultFailure(failure, fallback) {
  const status = Number.isFinite(failure?.status) ? failure.status : null;
  const code = toTextOrNull(failure?.code);
  const message =
    toTextOrNull(failure?.message) ??
    fallback ??
    "The request could not be completed.";

  if (status === 401) {
    return {
      kind: RESULT_FAILURE_KIND.UNAUTHENTICATED,
      code,
      status,
      message:
        toTextOrNull(failure?.message) ??
        "Your session has expired. Sign in again to continue.",
    };
  }

  // Before the status: this one is a state, not a refusal.
  if (code === "RESULT_NOT_PUBLISHED") {
    return { kind: RESULT_FAILURE_KIND.NOT_PUBLISHED, code, status, message };
  }

  if (status === 404 || code === "NOT_FOUND") {
    return {
      kind: RESULT_FAILURE_KIND.NOT_FOUND,
      code,
      status,
      message:
        toTextOrNull(failure?.message) ?? "This result is not available.",
    };
  }

  if (status === 403) {
    return { kind: RESULT_FAILURE_KIND.FORBIDDEN, code, status, message };
  }

  if (status === 409) {
    return { kind: RESULT_FAILURE_KIND.CONFLICT, code, status, message };
  }

  return { kind: RESULT_FAILURE_KIND.ERROR, code, status, message };
}

/**
 * @param {object|null|undefined} row
 * @returns {{id: string, firstName: string, lastName: string}|null}
 */
function toStudentDTO(row) {
  if (!row?.id) return null;

  return {
    id: row.id,
    firstName: toText(row.firstName),
    lastName: toText(row.lastName),
  };
}

/**
 * @param {object|null|undefined} row
 * @returns {object|null}
 */
function toStudentResultSummaryDTO(row) {
  if (!row) return null;

  return {
    resultId: toTextOrNull(row.resultId),
    score: toDecimalOrNull(row.score),
    maxScore: toDecimalOrNull(row.maxScore),
    percentage: toDecimalOrNull(row.percentage),
    revision: toCountOrNull(row.revision),
    publishedAt: toInstantOrNull(row.publishedAt),
  };
}

/**
 * One row of the teacher's submission list.
 *
 * @param {object|null|undefined} row
 * @returns {object|null}
 */
export function mapToSubmissionRowDTO(row) {
  if (!row?.attemptId) return null;

  return {
    attemptId: row.attemptId,
    student: toStudentDTO(row.student),
    status: toText(row.status),
    submittedAt: toInstantOrNull(row.submittedAt),
    versionId: toTextOrNull(row.versionId),
    versionNumber: toCountOrNull(row.versionNumber),
    score: toDecimalOrNull(row.score),
    maxScore: toDecimalOrNull(row.maxScore),
    percentage: toDecimalOrNull(row.percentage),
    publishedAt: toInstantOrNull(row.publishedAt),
    resultRevision: toCountOrNull(row.resultRevision),
    published: row.publishedAt != null,
  };
}

/**
 * The teacher's paginated submission list.
 *
 * @param {object|null|undefined} data
 * @returns {{items: object[], total: number, page: number, limit: number,
 *   totalPages: number}}
 */
export function mapToSubmissionListDTO(data) {
  const items = Array.isArray(data?.items) ? data.items : [];
  const mapped = items.map(mapToSubmissionRowDTO).filter(Boolean);

  return {
    items: mapped,
    total: Number.isFinite(data?.total) ? data.total : mapped.length,
    page: toCountOrNull(data?.page) ?? 1,
    limit: toCountOrNull(data?.limit) ?? 0,
    totalPages: toCountOrNull(data?.totalPages) ?? 0,
  };
}

/**
 * One option, with the key flag the reviewer may see.
 *
 * @param {object|null|undefined} option
 * @returns {object|null}
 */
function toOptionDTO(option) {
  if (!option?.id) return null;

  return {
    id: option.id,
    key: toText(option.key),
    label: toText(option.label),
    isCorrect: option.isCorrect === true,
  };
}

/**
 * One reviewed question: the answer, the award, the key and the breakdown.
 *
 * @param {object|null|undefined} question
 * @returns {object|null}
 */
function toReviewQuestionDTO(question) {
  if (!question?.questionId) return null;

  return {
    questionId: question.questionId,
    position: toCountOrNull(question.position) ?? 0,
    type: toText(question.type),
    prompt: toText(question.prompt),
    points: toDecimalOrNull(question.points),
    textAnswer: toTextOrNull(question.textAnswer),
    selectedOptionIds: Array.isArray(question.selectedOptionIds)
      ? question.selectedOptionIds.filter((id) => typeof id === "string")
      : [],
    options: (Array.isArray(question.options) ? question.options : [])
      .map(toOptionDTO)
      .filter(Boolean),
    awarded: toDecimalOrNull(question.awarded),
    maxPoints: toDecimalOrNull(question.maxPoints),
    gradingStrategy: toTextOrNull(question.gradingStrategy),
    breakdown: question.breakdown ?? null,
    source: toTextOrNull(question.source),
  };
}

/**
 * The teacher's single-submission review.
 *
 * @param {object|null|undefined} data the `data.submission` of the review read
 * @returns {object|null}
 */
export function mapToSubmissionDetailDTO(data) {
  if (!data?.attemptId) return null;

  return {
    attemptId: data.attemptId,
    status: toText(data.status),
    submittedAt: toInstantOrNull(data.submittedAt),
    student: toStudentDTO(data.student),
    version: {
      id: toTextOrNull(data.version?.id),
      title: toText(data.version?.title),
      versionNumber: toCountOrNull(data.version?.versionNumber),
      totalPoints: toDecimalOrNull(data.version?.totalPoints),
    },
    result: toStudentResultSummaryDTO(data.result),
    questions: (Array.isArray(data.questions) ? data.questions : [])
      .map(toReviewQuestionDTO)
      .filter(Boolean),
    history: (Array.isArray(data.history) ? data.history : []).map((row) => ({
      source: toText(row.source),
      previousScore: toDecimalOrNull(row.previousScore),
      newScore: toDecimalOrNull(row.newScore),
      reason: toTextOrNull(row.reason),
      at: toInstantOrNull(row.at),
    })),
  };
}

/**
 * The publication outcome.
 *
 * @param {object|null|undefined} data
 * @returns {{published: number, skipped: number, publishedAt: string|null}}
 */
export function mapToPublishOutcomeDTO(data) {
  return {
    published: toCountOrNull(data?.published) ?? 0,
    skipped: toCountOrNull(data?.skipped) ?? 0,
    publishedAt: toInstantOrNull(data?.publishedAt),
  };
}

/**
 * One row of the student's published result list.
 *
 * @param {object|null|undefined} row
 * @returns {object|null}
 */
export function mapToStudentResultRowDTO(row) {
  if (!row?.attemptId) return null;

  return {
    resultId: toTextOrNull(row.resultId),
    attemptId: row.attemptId,
    assessmentTitle: toText(row.assessmentTitle),
    versionId: toTextOrNull(row.versionId),
    status: toText(row.status),
    submittedAt: toInstantOrNull(row.submittedAt),
    score: toDecimalOrNull(row.score),
    maxScore: toDecimalOrNull(row.maxScore),
    percentage: toDecimalOrNull(row.percentage),
    publishedAt: toInstantOrNull(row.publishedAt),
    revision: toCountOrNull(row.revision),
  };
}

/**
 * The student's published result list.
 *
 * @param {object|null|undefined} data
 * @returns {{items: object[], total: number}}
 */
export function mapToStudentResultListDTO(data) {
  const items = Array.isArray(data?.items) ? data.items : [];
  const mapped = items.map(mapToStudentResultRowDTO).filter(Boolean);

  return {
    items: mapped,
    total: Number.isFinite(data?.total) ? data.total : mapped.length,
  };
}

/**
 * One published result for the student.
 *
 * `breakdown` is passed through as stored — it is the engine's own record
 * (BR-6.2) and re-shaping it would invent a second schema for one grade.
 *
 * @param {object|null|undefined} data the `data.result` of the single read
 * @returns {object|null}
 */
export function mapToStudentResultDTO(data) {
  if (!data?.attemptId) return null;

  return {
    attemptId: data.attemptId,
    status: toText(data.status),
    submittedAt: toInstantOrNull(data.submittedAt),
    version: {
      id: toTextOrNull(data.version?.id),
      title: toText(data.version?.title),
      versionNumber: toCountOrNull(data.version?.versionNumber),
      totalPoints: toDecimalOrNull(data.version?.totalPoints),
    },
    result: toStudentResultSummaryDTO(data.result),
    questions: (Array.isArray(data.questions) ? data.questions : [])
      .map((question) => {
        if (!question?.questionId) return null;

        return {
          answerId: toTextOrNull(question.answerId),
          questionId: question.questionId,
          position: toCountOrNull(question.position) ?? 0,
          type: toText(question.type),
          prompt: toText(question.prompt),
          points: toDecimalOrNull(question.points),
          textAnswer: toTextOrNull(question.textAnswer),
          selectedOptionIds: Array.isArray(question.selectedOptionIds)
            ? question.selectedOptionIds.filter((id) => typeof id === "string")
            : [],
          correctOptionIds: Array.isArray(question.correctOptionIds)
            ? question.correctOptionIds.filter((id) => typeof id === "string")
            : [],
          options: (Array.isArray(question.options) ? question.options : [])
            .map(toOptionDTO)
            .filter(Boolean),
          awarded: toDecimalOrNull(question.awarded),
          maxPoints: toDecimalOrNull(question.maxPoints),
          breakdown: question.breakdown ?? null,
          gradingStrategy: toTextOrNull(question.gradingStrategy),
        };
      })
      .filter(Boolean),
    history: (Array.isArray(data.history) ? data.history : []).map((row) => ({
      source: toText(row.source),
      previousScore: toDecimalOrNull(row.previousScore),
      newScore: toDecimalOrNull(row.newScore),
      reason: toTextOrNull(row.reason),
      at: toInstantOrNull(row.at),
    })),
  };
}
