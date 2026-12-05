import {
  toDecimalString,
  toServerTimeIso,
} from '../../../core/utils/serialize.js';

/**
 * Student assessment response shaping — `api_contracts.md` § 6 L881-896.
 *
 * An allow-list like every other serializer here: a column added to the model
 * cannot reach a student unless it is named below. Correctness is absent by
 * construction — `isCorrect` and the accepted answers are never selected by the
 * service, so there is nothing to strip here.
 *
 * **Decimals are strings.** `totalPoints` and each question's `points` go through
 * `toDecimalString`, so JSON carries `"40.00"` and never a float that would
 * round the same value differently in two clients.
 *
 * **Instants are UTC ISO-8601**, including the per-item `serverTime` the
 * contract publishes, and `null` stays `null` — an untimed assessment reports no
 * deadline rather than a fabricated one.
 */

/**
 * Seconds until a deadline, floored at zero, or `null` when there is none.
 *
 * Display-only, exactly like `toRemainingSeconds` on the attempt shape: every
 * write is still validated against the server clock, so a client that lies to
 * itself about the countdown gains nothing.
 *
 * @param {Date|null} deadline
 * @param {Date} serverTime
 * @returns {number|null}
 */
function toRemainingSeconds(deadline, serverTime) {
  if (deadline === null || deadline === undefined) return null;

  return Math.max(
    0,
    Math.ceil((deadline.getTime() - serverTime.getTime()) / 1000),
  );
}

/**
 * One row of the student's assessment list.
 *
 * @param {object} item
 * @returns {object}
 */
function toListItemDTO(item) {
  return {
    assessmentId: item.assessmentId,
    versionId: item.versionId,
    type: item.type,
    title: item.title,
    totalPoints: toDecimalString(item.totalPoints),
    durationMinutes: item.durationMinutes ?? null,
    openAt: toServerTimeIso(item.openAt ?? null),
    closeAt: toServerTimeIso(item.closeAt ?? null),
    state: item.state,
    attemptId: item.attemptId ?? null,
    resultId: item.resultId ?? null,
    serverTime: toServerTimeIso(item.serverTime),
  };
}

/**
 * The list envelope.
 *
 * @param {{items?: object[], total?: number, serverTime?: Date}} outcome
 * @returns {{items: object[], total: number, serverTime: string|null}}
 */
export function toStudentAssessmentListDTO(outcome) {
  const items = Array.isArray(outcome?.items) ? outcome.items : [];

  return {
    items: items.map(toListItemDTO),
    total: Number.isFinite(outcome?.total) ? outcome.total : items.length,
    serverTime: toServerTimeIso(outcome?.serverTime ?? null),
  };
}

/**
 * One question, with its options reduced to what a student may see.
 *
 * `key` and `label` are the published choice, `isCorrect` is not selected at all
 * and has no key here to be filled in by accident.
 *
 * @param {object} question
 * @returns {object}
 */
function toQuestionDTO(question) {
  return {
    id: question.id,
    position: question.position,
    type: question.type,
    prompt: question.prompt,
    points: toDecimalString(question.points),
    options: (Array.isArray(question.options) ? question.options : []).map(
      (option) => ({
        id: option.id,
        key: option.key,
        label: option.label,
      }),
    ),
  };
}

/**
 * The content an attempt is rendered from.
 *
 * @param {object|null|undefined} content
 * @returns {object|null}
 */
export function toStudentAssessmentContentDTO(content) {
  if (!content?.versionId) return null;

  const serverTime = content.serverTime ?? new Date();

  return {
    assessmentId: content.assessmentId,
    versionId: content.versionId,
    type: content.type,
    title: content.title,
    description: content.description ?? null,
    instructions: content.instructions ?? null,
    durationMinutes: content.durationMinutes ?? null,
    totalPoints: toDecimalString(content.totalPoints),
    openAt: toServerTimeIso(content.openAt ?? null),
    closeAt: toServerTimeIso(content.closeAt ?? null),
    state: content.state,
    attemptId: content.attemptId ?? null,
    expiresAt: toServerTimeIso(content.expiresAt ?? null),
    remainingSeconds: toRemainingSeconds(content.expiresAt ?? null, serverTime),
    serverTime: toServerTimeIso(serverTime),
    questions: (Array.isArray(content.questions) ? content.questions : []).map(
      toQuestionDTO,
    ),
  };
}
