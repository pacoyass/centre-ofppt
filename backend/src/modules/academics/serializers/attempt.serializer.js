import {
  toDecimalString,
  toServerTimeIso,
} from '../../../core/utils/serialize.js';

/**
 * Attempt response shaping — `api_contracts.md` § 6 (L903-908 and L913-914).
 *
 * An explicit allow-list like every other serializer here: a column added to the
 * model later cannot reach a component unless it is named below.
 *
 * ## Two shapes, one base
 *
 * `POST /api/attempts` answers with the start shape (L903-908) and
 * `GET /api/attempts/:attemptId` with the same fields plus `remainingSeconds`
 * (L914). The detail is built **from** `toAttemptDTO` rather than repeating the
 * field list, so the two can never drift.
 *
 * ## What is deliberately absent
 *
 * - **Every grading field from the attempt shapes.** `score`, `maxScore`,
 *   `percentage`, the per-answer breakdown and the grading engine version are not
 *   mapped by `toAttemptDTO`/`toAttemptDetailDTO` at all. BR-7.3 forbids exposing
 *   them before `AttemptResult.publishedAt`, and this serializer makes that
 *   structural rather than conditional: the values are never selected by the
 *   service, so there is nothing here to hide late. The one exception is
 *   `toSubmitResultDTO` below, which maps them **only** behind `publishedAt`.
 * - **`assessmentVersionId`, `studentProfileId`, `enrollmentId`.** Internal
 *   links the UI never needs — the same reasoning `question.serializer.js`
 *   records for `versionId`. Which version an attempt belongs to is already
 *   implied by the call that produced it.
 * - **`attemptNumber`.** Always `1` while BR-5.5 keeps the MVP at a single
 *   attempt. It is left out rather than published as a constant that would stop
 *   being true the day the allowance changes.
 *
 * ## `status` is not the five-state vocabulary
 *
 * The `status` below is the raw `AttemptStatus`
 * (`IN_PROGRESS · SUBMITTED · GRADED · EXPIRED · VOID`). It is **not** the
 * student-facing five-state enum of `api_contracts.md:890`
 * (`AVAILABLE · IN_PROGRESS · SUBMITTED · RESULT_PUBLISHED · CLOSED`), which
 * describes an *assessment* in a list and is produced by
 * `resolveAttemptAvailability`. The two vocabularies are distinct and must not
 * be substituted for one another; `EXPIRED` is legal here and has no equivalent
 * there.
 */

/**
 * The clock the response is measured against.
 *
 * Required, because BR-5.3 makes `serverTime` part of every attempt response and
 * because `remainingSeconds` is derived from it. A missing or malformed clock is
 * a programmer error at the call site, not a client condition, so it fails
 * loudly rather than emitting a null the UI would have to special-case.
 *
 * @param {unknown} serverTime
 * @returns {Date}
 * @throws {TypeError} when it is not a valid `Date`
 */
function requireServerTime(serverTime) {
  if (!(serverTime instanceof Date) || !Number.isFinite(serverTime.getTime())) {
    throw new TypeError('AttemptSerializer: serverTime must be a valid Date');
  }
  return serverTime;
}

/**
 * One stored answer.
 *
 * `AnswerSelection` rows carry no position, so the option ids are sorted to give
 * a stable response: two reads of the same answer must not differ, and the UI
 * compares them as a set regardless.
 *
 * `textAnswer` and `selectedOptionIds` are mutually exclusive on the model
 * (`Answer.textAnswer` is exclusive with selections), but both are always
 * present in the payload so a client never has to test for the key itself.
 *
 * @param {object|null|undefined} answer
 * @returns {object|null}
 */
function toAnswerDTO(answer) {
  if (!answer?.questionId) return null;

  return {
    questionId: answer.questionId,
    selectedOptionIds: (answer.selections ?? [])
      .map((selection) => selection.optionId)
      .sort(),
    textAnswer: answer.textAnswer ?? null,
  };
}

/**
 * Seconds left on a timed attempt, or `null` when it is untimed.
 *
 * Rounded up so a fraction of a second still reads as one second rather than
 * zero, and floored at zero so a passed deadline never reports a negative
 * remainder. It is display-only (BR-5.3): every write is validated against the
 * server clock, never against this number.
 *
 * @param {Date|null|undefined} expiresAt
 * @param {Date} serverTime
 * @returns {number|null}
 */
function toRemainingSeconds(expiresAt, serverTime) {
  if (expiresAt === null || expiresAt === undefined) return null;

  return Math.max(
    0,
    Math.ceil((expiresAt.getTime() - serverTime.getTime()) / 1000),
  );
}

/**
 * The start shape — `api_contracts.md` L903-908.
 *
 * @param {object|null|undefined} attempt a row shaped by the service's
 *   allow-list projection
 * @param {{serverTime: Date}} timing the server clock for this response
 * @returns {object|null} `null` when the row carries no id
 * @throws {TypeError} when `serverTime` is missing or not a `Date`
 */
export function toAttemptDTO(attempt, { serverTime } = {}) {
  if (!attempt?.id) return null;

  const clock = requireServerTime(serverTime);

  return {
    id: attempt.id,
    status: attempt.status,
    startedAt: toServerTimeIso(attempt.startedAt ?? null),
    expiresAt: toServerTimeIso(attempt.expiresAt ?? null),
    // BR-7.3 explicitly permits the submission timestamp before publication:
    // the student is allowed to know their attempt was received, not how it
    // scored.
    submittedAt: toServerTimeIso(attempt.submittedAt ?? null),
    revision: attempt.revision,
    serverTime: toServerTimeIso(clock),
    answers: (attempt.answers ?? []).map(toAnswerDTO).filter(Boolean),
  };
}

/**
 * The detail shape — `api_contracts.md` L914.
 *
 * The same fields as the start shape plus `remainingSeconds`. Built from
 * `toAttemptDTO` on purpose: one field list, so a change to the shared part
 * lands in both endpoints.
 *
 * @param {object|null|undefined} attempt
 * @param {{serverTime: Date}} timing
 * @returns {object|null}
 * @throws {TypeError} when `serverTime` is missing or not a `Date`
 */
export function toAttemptDetailDTO(attempt, { serverTime } = {}) {
  const base = toAttemptDTO(attempt, { serverTime });

  if (!base) return null;

  return {
    ...base,
    remainingSeconds: toRemainingSeconds(attempt.expiresAt ?? null, serverTime),
  };
}

/**
 * The submit shape — `api_contracts.md` § 6 (L940-949).
 *
 * ## Why `result` is `null` while unpublished
 *
 * The contract example carries `result.score` on a fresh submission, but
 * `business_rules.md` BR-7.3 is a **confirmed** rule: *"Until published, student
 * endpoints return attempt state and submission timestamp without score,
 * percentage or per-answer correctness."* Submission never publishes —
 * `grading.service.js` writes `publishedAt: null` on purpose — so on the normal
 * path the example asks for the one thing the rule forbids. The rule wins: the
 * key is kept with an explicit `null` so a client branches on one stable shape
 * instead of on key presence, and the object appears only once a result is
 * public (`publish-results`, § 7, does not exist yet).
 *
 * ## `submittedAt`
 *
 * A submission that was not already stamped gets `submittedAt = now` from the
 * service, and the same `now` is written to `AttemptResult.computedAt`
 * (`grading.service.js` passes one `now` to both), so falling back to it is
 * exact rather than approximate. An already-submitted attempt carries its own
 * stored value, which is returned unchanged.
 *
 * @param {{outcome?: string, attempt?: object, result?: object}} outcome the
 *   transaction result `GradingService.submitAndGrade` returns
 * @returns {object|null} `null` when the attempt carries no id
 */
export function toSubmitResultDTO(outcome) {
  const attempt = outcome?.attempt;
  if (!attempt?.id) return null;

  const result = outcome?.result ?? null;

  return {
    attemptId: attempt.id,
    // "graded now" and "already graded" are the only two outcomes, so the status
    // is not read back from the pre-write snapshot — on the first path that
    // snapshot still says `IN_PROGRESS`.
    status: 'GRADED',
    submittedAt: toServerTimeIso(
      attempt.submittedAt ?? result?.computedAt ?? null,
    ),
    alreadySubmitted: outcome?.outcome === 'already',
    result: result?.publishedAt
      ? {
          score: toDecimalString(result.score),
          maxScore: toDecimalString(result.maxScore),
          percentage: toDecimalString(result.percentage),
          published: true,
        }
      : null,
  };
}

/**
 * The autosave shape — `api_contracts.md` § 6 (L930-935).
 *
 * Everything here is state, never content: the new `revision`, the instant the
 * batch was stored, the attempt's deadline, whether the client's `baseRevision`
 * disagreed with the server's, and the per-question rejections — which are always
 * empty, because the batch is atomic (BR-5.10). No answer text, no selection and
 * no correctness is echoed back (BR-5.15).
 *
 * `expiresAt` passes through `toServerTimeIso`, which returns `null` unchanged,
 * so an untimed attempt reports `null` rather than a fabricated instant.
 *
 * @param {{revision?: number, savedAt?: Date, expiresAt?: Date|null,
 *   conflict?: boolean, rejected?: Array}} outcome
 * @returns {object}
 */
export function toSavedAnswersDTO(outcome) {
  return {
    revision: outcome?.revision ?? null,
    savedAt: toServerTimeIso(outcome?.savedAt ?? null),
    expiresAt: toServerTimeIso(outcome?.expiresAt ?? null),
    conflict: outcome?.conflict === true,
    rejected: Array.isArray(outcome?.rejected) ? outcome.rejected : [],
  };
}
