import "server-only";

import { isDecimalString } from "@/data-access/dto/decimal";

/**
 * Attempt DTO mappers — the security boundary between the Express payloads of
 * `api_contracts.md` § 6 and the UI (AGENTS.md Data Security Rules, rule 2).
 *
 * Everything is copied explicitly. `studentProfileId`, `assessmentVersionId`,
 * `enrollmentId` and the attempt's internal grading links are **not mapped at
 * all**, so a component cannot render an internal identifier by accident.
 *
 * ## The three payload shapes
 *
 * - the discovery list and one version's content (`/api/student/assessments*`);
 * - one attempt (`GET /api/attempts/:attemptId`);
 * - the two write results (autosave and submit).
 *
 * ## Failure is classified, never guessed
 *
 * `toAttemptFailure` turns the API's `{ status, code }` into one of a small set
 * of kinds the UI branches on. It reads the **code first**: `GRADING_UNAVAILABLE`
 * and `ATTEMPT_EXPIRED` are the two states the student must be told about in
 * their own words, and a status-only reading would collapse them into a generic
 * conflict. The message shown is always the server's own when it sent one — this
 * module never composes a sentence about a score.
 */

/** The five states `api_contracts.md:890` allows a student surface to report. */
const ASSESSMENT_STATES = new Set([
  "AVAILABLE",
  "IN_PROGRESS",
  "SUBMITTED",
  "RESULT_PUBLISHED",
  "CLOSED",
]);

const ASSESSMENT_TYPES = new Set(["EXERCISE", "EXAM"]);

const QUESTION_TYPES = new Set([
  "SINGLE_CHOICE",
  "MULTIPLE_CHOICE",
  "TRUE_FALSE",
  "SHORT_TEXT",
  "POWERSHELL",
  "LINUX_SHELL",
  "CISCO_CLI",
]);

const ATTEMPT_STATUSES = new Set([
  "IN_PROGRESS",
  "SUBMITTED",
  "GRADED",
  "EXPIRED",
  "VOID",
]);

/** Question types answered by choosing options rather than by typing. */
const CHOICE_TYPES = new Set([
  "SINGLE_CHOICE",
  "MULTIPLE_CHOICE",
  "TRUE_FALSE",
]);

/** Question types that accept exactly one option. */
const SINGLE_OPTION_TYPES = new Set(["SINGLE_CHOICE", "TRUE_FALSE"]);

/**
 * What the UI needs to know about a failure.
 *
 * `kind` is the branch key; `message` is for display only and always comes from
 * the server when the server sent one.
 */
export const ATTEMPT_FAILURE_KIND = Object.freeze({
  UNAUTHENTICATED: "unauthenticated",
  NOT_FOUND: "not-found",
  CONFLICT: "conflict",
  GRADING_UNAVAILABLE: "grading-unavailable",
  RATE_LIMITED: "rate-limited",
  ERROR: "error",
});

const toText = (value) => (typeof value === "string" ? value : "");
const toTextOrNull = (value) =>
  typeof value === "string" && value.length > 0 ? value : null;
const toCountOrNull = (value) => (Number.isFinite(value) ? value : null);
const toDecimalOrNull = (value) => (isDecimalString(value) ? value : null);

/**
 * A timestamp from the API, kept as the ISO string it arrived as.
 *
 * No parsing: the UI formats for display, and a round trip through a local
 * `Date` here would move the value into the browser's zone for no reason.
 *
 * @param {unknown} value
 * @returns {string|null}
 */
const toInstantOrNull = (value) => toTextOrNull(value);

/**
 * One row of the availability list.
 *
 * @param {object|null|undefined} row
 * @returns {object|null}
 */
export function mapToStudentAssessmentDTO(row) {
  if (!row?.versionId) return null;

  return {
    assessmentId: toText(row.assessmentId),
    versionId: row.versionId,
    type: ASSESSMENT_TYPES.has(row.type) ? row.type : "",
    title: toText(row.title),
    totalPoints: toDecimalOrNull(row.totalPoints),
    durationMinutes: toCountOrNull(row.durationMinutes),
    openAt: toInstantOrNull(row.openAt),
    closeAt: toInstantOrNull(row.closeAt),
    state: ASSESSMENT_STATES.has(row.state) ? row.state : "CLOSED",
    attemptId: toTextOrNull(row.attemptId),
    resultId: toTextOrNull(row.resultId),
    serverTime: toInstantOrNull(row.serverTime),
  };
}

/**
 * The discovery list envelope, matching `mapToAssessmentListDTO`.
 *
 * @param {object|null|undefined} data
 * @returns {{items: object[], total: number}}
 */
export function mapToStudentAssessmentListDTO(data) {
  const items = Array.isArray(data?.items) ? data.items : [];
  const mapped = items.map(mapToStudentAssessmentDTO).filter(Boolean);

  return {
    items: mapped,
    total: Number.isFinite(data?.total) ? data.total : mapped.length,
  };
}

/**
 * One question of a version, with its options reduced to key and label.
 *
 * `isCorrect` is not mapped because it is never sent; the allow-list here means
 * a future payload that started sending it would still not reach a component.
 *
 * @param {object|null|undefined} question
 * @returns {object|null}
 */
function toQuestionDTO(question) {
  if (!question?.id) return null;

  const type = QUESTION_TYPES.has(question.type) ? question.type : "";

  return {
    id: question.id,
    position: Number.isFinite(question.position) ? question.position : 0,
    type,
    prompt: toText(question.prompt),
    points: toDecimalOrNull(question.points),
    isChoice: CHOICE_TYPES.has(type),
    singleOption: SINGLE_OPTION_TYPES.has(type),
    options: (Array.isArray(question.options) ? question.options : [])
      .filter((option) => option?.id)
      .map((option) => ({
        id: option.id,
        key: toText(option.key),
        label: toText(option.label),
      })),
  };
}

/**
 * The content an attempt is rendered from.
 *
 * @param {object|null|undefined} data
 * @returns {object|null}
 */
export function mapToAssessmentContentDTO(data) {
  if (!data?.versionId) return null;

  return {
    assessmentId: toText(data.assessmentId),
    versionId: data.versionId,
    type: ASSESSMENT_TYPES.has(data.type) ? data.type : "",
    title: toText(data.title),
    description: toTextOrNull(data.description),
    instructions: toTextOrNull(data.instructions),
    durationMinutes: toCountOrNull(data.durationMinutes),
    totalPoints: toDecimalOrNull(data.totalPoints),
    openAt: toInstantOrNull(data.openAt),
    closeAt: toInstantOrNull(data.closeAt),
    state: ASSESSMENT_STATES.has(data.state) ? data.state : "CLOSED",
    attemptId: toTextOrNull(data.attemptId),
    expiresAt: toInstantOrNull(data.expiresAt),
    remainingSeconds: toCountOrNull(data.remainingSeconds),
    serverTime: toInstantOrNull(data.serverTime),
    questions: (Array.isArray(data.questions) ? data.questions : [])
      .map(toQuestionDTO)
      .filter(Boolean),
  };
}

/**
 * One stored answer, keyed by question, as the runner's initial state.
 *
 * @param {object|null|undefined} answer
 * @returns {{questionId: string, textAnswer: string, selectedOptionIds: string[]}|null}
 */
function toAnswerDTO(answer) {
  if (!answer?.questionId) return null;

  return {
    questionId: answer.questionId,
    textAnswer: toText(answer.textAnswer),
    selectedOptionIds: (Array.isArray(answer.selectedOptionIds)
      ? answer.selectedOptionIds
      : []
    )
      .filter((id) => typeof id === "string")
      .sort(),
  };
}

/**
 * One attempt, as `GET /api/attempts/:attemptId` publishes it.
 *
 * The `answers` array is returned both as a list and as a lookup, so a page can
 * hand the runner an initial draft without re-walking it.
 *
 * @param {object|null|undefined} data the `data` of the attempt read
 * @returns {object|null}
 */
export function mapToAttemptDTO(data) {
  const attempt = data?.attempt;

  if (!attempt?.id) return null;

  const answers = (Array.isArray(attempt.answers) ? attempt.answers : [])
    .map(toAnswerDTO)
    .filter(Boolean);

  return {
    attemptId: attempt.id,
    status: ATTEMPT_STATUSES.has(attempt.status) ? attempt.status : "",
    revision: Number.isFinite(attempt.revision) ? attempt.revision : 0,
    startedAt: toInstantOrNull(attempt.startedAt),
    submittedAt: toInstantOrNull(attempt.submittedAt),
    expiresAt: toInstantOrNull(attempt.expiresAt),
    remainingSeconds: toCountOrNull(attempt.remainingSeconds),
    serverTime: toInstantOrNull(attempt.serverTime),
    answers,
  };
}

/**
 * The autosave result.
 *
 * `conflict` means the server had moved on from the revision the client sent;
 * the batch was still stored (BR-5.14), so the UI says so rather than treating
 * it as a failure.
 *
 * @param {object|null|undefined} data
 * @returns {object|null}
 */
export function mapToSavedAnswersDTO(data) {
  if (!data) return null;

  return {
    revision: Number.isFinite(data.revision) ? data.revision : null,
    savedAt: toInstantOrNull(data.savedAt),
    expiresAt: toInstantOrNull(data.expiresAt),
    conflict: data.conflict === true,
    rejected: Array.isArray(data.rejected) ? data.rejected : [],
  };
}

/**
 * The submit result.
 *
 * `result` is `null` until the attempt's result is published (BR-7.3), and the
 * mapping keeps that distinction rather than defaulting an object: a component
 * that reads `result` must handle "not published yet" explicitly.
 *
 * @param {object|null|undefined} data
 * @returns {object|null}
 */
export function mapToSubmitResultDTO(data) {
  if (!data?.attemptId) return null;

  const result = data.result
    ? {
        score: toDecimalOrNull(data.result.score),
        maxScore: toDecimalOrNull(data.result.maxScore),
        percentage: toDecimalOrNull(data.result.percentage),
        published: data.result.published === true,
      }
    : null;

  return {
    attemptId: data.attemptId,
    status: toText(data.status),
    submittedAt: toInstantOrNull(data.submittedAt),
    alreadySubmitted: data.alreadySubmitted === true,
    result,
  };
}

/**
 * Classifies a failure from the API envelope.
 *
 * @param {{status?: number|null, code?: string|null, message?: string}|null}
 *   failure the transport's failure, or `null`
 * @param {string} [fallback] message to use when the server sent none
 * @returns {{kind: string, code: string|null, status: number|null,
 *   message: string, fieldErrors: Array<{field: string, message: string}>}}
 */
export function toAttemptFailure(failure, fallback) {
  const status = Number.isFinite(failure?.status) ? failure.status : null;
  const code = toTextOrNull(failure?.code);
  const serverMessage = toTextOrNull(failure?.message);

  const base = {
    code,
    status,
    message: serverMessage ?? fallback ?? "The request could not be completed.",
    fieldErrors: Array.isArray(failure?.fieldErrors) ? failure.fieldErrors : [],
  };

  if (status === 401) {
    return {
      ...base,
      kind: ATTEMPT_FAILURE_KIND.UNAUTHENTICATED,
      message:
        serverMessage ?? "Your session has expired. Sign in again to continue.",
    };
  }

  // Checked before the status: a 503 with this code is the one failure whose
  // meaning the student must be told exactly.
  if (code === "GRADING_UNAVAILABLE") {
    return { ...base, kind: ATTEMPT_FAILURE_KIND.GRADING_UNAVAILABLE };
  }

  if (
    code === "ATTEMPT_EXPIRED" ||
    code === "ALREADY_SUBMITTED" ||
    code === "ATTEMPT_NOT_SUBMITTABLE" ||
    code === "ATTEMPT_ALREADY_FINALIZED" ||
    code === "ATTEMPT_SUBMIT_RACE" ||
    code === "ATTEMPT_VERSION_NOT_PUBLISHED" ||
    status === 409
  ) {
    return { ...base, kind: ATTEMPT_FAILURE_KIND.CONFLICT };
  }

  if (status === 404 || code === "NOT_FOUND") {
    return {
      ...base,
      kind: ATTEMPT_FAILURE_KIND.NOT_FOUND,
      message: serverMessage ?? "This attempt is no longer available.",
    };
  }

  if (status === 429 || code === "RATE_LIMITED") {
    return { ...base, kind: ATTEMPT_FAILURE_KIND.RATE_LIMITED };
  }

  return { ...base, kind: ATTEMPT_FAILURE_KIND.ERROR };
}
