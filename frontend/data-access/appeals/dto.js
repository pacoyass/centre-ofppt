import "server-only";

/**
 * Appeal DTO mappers — `api_contracts.md` § 8.
 *
 * An allow-list, and the thread is the reason it matters: `visibility` decides
 * whether a message may be shown to a student, and the backend already filters
 * `INTERNAL` rows out of a student's payload. This layer keeps the flag so the
 * UI can label a teacher's internal note when a teacher reads it, and never
 * promotes a message the server did not send.
 *
 * `decidedByUserId`, `studentProfileId` and the attempt's internal links are not
 * mapped at all.
 */

/** Failure kinds the UI branches on. */
export const APPEAL_FAILURE_KIND = Object.freeze({
  UNAUTHENTICATED: "unauthenticated",
  NOT_FOUND: "not-found",
  FORBIDDEN: "forbidden",
  CONFLICT: "conflict",
  VALIDATION: "validation",
  ERROR: "error",
});

const toText = (value) => (typeof value === "string" ? value : "");
const toTextOrNull = (value) =>
  typeof value === "string" && value.length > 0 ? value : null;
const toCountOrNull = (value) => (Number.isFinite(value) ? value : null);
const toInstantOrNull = (value) => toTextOrNull(value);

const STATUSES = new Set([
  "SUBMITTED",
  "UNDER_REVIEW",
  "ACCEPTED",
  "REJECTED",
  "WITHDRAWN",
  "CLOSED",
]);

const SCOPES = new Set(["QUESTION", "OVERALL"]);

/**
 * Classifies a failed appeal request.
 *
 * `APPEAL_WINDOW_CLOSED` and `APPEAL_ALREADY_OPEN` are read from the **code**
 * first: they are the two refusals a student must be told in their own words, and
 * a status-only reading would collapse both into a generic `403`/`409`.
 *
 * @param {{status?: number|null, code?: string|null, message?: string,
 *   fieldErrors?: Array<{field: string, message: string}>}|null} failure
 * @param {string} [fallback]
 * @returns {{kind: string, code: string|null, status: number|null,
 *   message: string, fieldErrors: Array<{field: string, message: string}>}}
 */
export function toAppealFailure(failure, fallback) {
  const status = Number.isFinite(failure?.status) ? failure.status : null;
  const code = toTextOrNull(failure?.code);

  const base = {
    code,
    status,
    message:
      toTextOrNull(failure?.message) ??
      fallback ??
      "The request could not be completed.",
    fieldErrors: Array.isArray(failure?.fieldErrors) ? failure.fieldErrors : [],
  };

  if (status === 401) {
    return {
      ...base,
      kind: APPEAL_FAILURE_KIND.UNAUTHENTICATED,
      message:
        toTextOrNull(failure?.message) ??
        "Your session has expired. Sign in again to continue.",
    };
  }

  if (status === 400 || code === "VALIDATION_FAILED") {
    return { ...base, kind: APPEAL_FAILURE_KIND.VALIDATION };
  }

  if (code === "APPEAL_WINDOW_CLOSED") {
    return { ...base, kind: APPEAL_FAILURE_KIND.FORBIDDEN };
  }

  if (status === 403) {
    return { ...base, kind: APPEAL_FAILURE_KIND.FORBIDDEN };
  }

  if (status === 404) {
    return {
      ...base,
      kind: APPEAL_FAILURE_KIND.NOT_FOUND,
      message: toTextOrNull(failure?.message) ?? "This appeal was not found.",
    };
  }

  if (status === 409) {
    return { ...base, kind: APPEAL_FAILURE_KIND.CONFLICT };
  }

  return { ...base, kind: APPEAL_FAILURE_KIND.ERROR };
}

/**
 * One message of the thread.
 *
 * @param {object|null|undefined} message
 * @returns {object|null}
 */
function toMessageDTO(message) {
  if (!message?.id) return null;

  return {
    id: message.id,
    body: toText(message.body),
    authorSide: toText(message.authorSide),
    visibility: toText(message.visibility),
    at: toInstantOrNull(message.at),
  };
}

/**
 * One appeal, with its thread and the actions the caller may take.
 *
 * @param {object|null|undefined} appeal
 * @returns {object|null}
 */
export function mapToAppealDTO(appeal) {
  if (!appeal?.appealId) return null;

  return {
    appealId: appeal.appealId,
    attemptId: appeal.attemptId,
    scope: SCOPES.has(appeal.scope) ? appeal.scope : "",
    status: STATUSES.has(appeal.status) ? appeal.status : "",
    answerId: toTextOrNull(appeal.answerId),
    question: appeal.question
      ? {
          id: toText(appeal.question.id),
          position: toCountOrNull(appeal.question.position) ?? 0,
          prompt: toText(appeal.question.prompt),
        }
      : null,
    studentMessage: toText(appeal.studentMessage),
    decisionMessage: toTextOrNull(appeal.decisionMessage),
    decidedAt: toInstantOrNull(appeal.decidedAt),
    createdAt: toInstantOrNull(appeal.createdAt),
    resolutionGradeHistoryId: toTextOrNull(appeal.resolutionGradeHistoryId),
    version: {
      id: toTextOrNull(appeal.version?.id),
      assessmentId: toTextOrNull(appeal.version?.assessmentId),
      title: toText(appeal.version?.title),
      versionNumber: toCountOrNull(appeal.version?.versionNumber),
    },
    student: appeal.student
      ? {
          id: toText(appeal.student.id),
          firstName: toText(appeal.student.firstName),
          lastName: toText(appeal.student.lastName),
        }
      : null,
    thread: (Array.isArray(appeal.thread) ? appeal.thread : [])
      .map(toMessageDTO)
      .filter(Boolean),
    actions: {
      canDecide: appeal.actions?.canDecide === true,
      canWithdraw: appeal.actions?.canWithdraw === true,
    },
  };
}

/**
 * One row of the appeal list.
 *
 * @param {object|null|undefined} row
 * @returns {object|null}
 */
export function mapToAppealRowDTO(row) {
  if (!row?.appealId) return null;

  return {
    appealId: row.appealId,
    attemptId: row.attemptId,
    scope: SCOPES.has(row.scope) ? row.scope : "",
    status: STATUSES.has(row.status) ? row.status : "",
    assessmentTitle: toText(row.assessmentTitle),
    versionId: toTextOrNull(row.versionId),
    question: row.question
      ? {
          id: toText(row.question.id),
          position: toCountOrNull(row.question.position) ?? 0,
          prompt: toText(row.question.prompt),
        }
      : null,
    student: row.student
      ? {
          id: toText(row.student.id),
          firstName: toText(row.student.firstName),
          lastName: toText(row.student.lastName),
        }
      : null,
    createdAt: toInstantOrNull(row.createdAt),
    decidedAt: toInstantOrNull(row.decidedAt),
  };
}

/**
 * The paginated appeal list.
 *
 * @param {object|null|undefined} data
 * @returns {{items: object[], total: number}}
 */
export function mapToAppealListDTO(data) {
  const items = Array.isArray(data?.items) ? data.items : [];
  const mapped = items.map(mapToAppealRowDTO).filter(Boolean);

  return {
    items: mapped,
    total: Number.isFinite(data?.total) ? data.total : mapped.length,
  };
}

/**
 * The decision outcome: what the decision did, plus the appeal.
 *
 * @param {object|null|undefined} data
 * @returns {object|null}
 */
export function mapToAppealDecisionDTO(data) {
  if (!data?.appeal) return null;

  return {
    appeal: mapToAppealDTO(data.appeal),
    scoreChanged: data.scoreChanged === true,
    previousScore: toTextOrNull(data.previousScore),
    newScore: toTextOrNull(data.newScore),
    gradeHistoryId: toTextOrNull(data.gradeHistoryId),
  };
}

/**
 * One message of the thread, as the transport returns it after a write.
 *
 * `visibility` is kept so the UI can label a teacher's internal note **when a
 * teacher reads it**. A student never receives one: the backend filters
 * `INTERNAL` rows out of that reader's query, so there is nothing here to hide.
 *
 * @param {object|null|undefined} message
 * @returns {{id: string, body: string, authorSide: string, visibility: string,
 *   at: string|null}|null}
 */
export function mapToAppealMessageDTO(message) {
  if (!message?.id) return null;

  return {
    id: message.id,
    body: toText(message.body),
    authorSide: toText(message.authorSide),
    visibility: toText(message.visibility),
    at: toInstantOrNull(message.at),
  };
}
