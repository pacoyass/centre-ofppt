import { AppError } from '../../../core/errors/errors.js';

/**
 * BR-4.4 availability, as a pure predicate.
 *
 * `business_rules.md` § 4.4 states the seven conditions under which an
 * assessment version is available to a student, and `api_contracts.md:890`
 * defines the five states that student-facing surface may report. This module
 * is the single place those two are decided. It reads nothing, writes nothing,
 * calls nothing: every fact it needs is passed in, including the clock.
 *
 * ## Why a pure function and not a service
 *
 * The same question is asked on four surfaces — discovery
 * (`GET /api/student/assessments`), the version read, attempt start, and the
 * teacher's view of a student. Answering it separately in each is how the four
 * answers drift apart. It is also the only way the deadlines can be tested
 * without a database or a mocked clock: `now` is an argument, so a test can ask
 * what happens one millisecond either side of `closeAt`.
 *
 * ## The seven conditions
 *
 * Mapped verbatim to § 4.4, in the order the document lists them:
 *
 * 1. `version.publishedAt` is set **and** `assessment.status = 'PUBLISHED'`;
 * 2. the version is assigned to a class the student is enrolled in;
 * 3. the owning class is `ACTIVE`;
 * 4. `openAt` is absent, or `now >= openAt`;
 * 5. `closeAt` is absent, or `now <= closeAt`;
 * 6. the attempt count is below `maxAttempts`, **or** an `IN_PROGRESS` attempt
 *    exists to resume;
 * 7. the version has not been closed by BR-4.15 (see below).
 *
 * The document's line 2 names three facts at once — assignment, enrollment and
 * the enrollment's own status. They are checked separately here because they
 * fail for different reasons and the caller has to be able to tell them apart;
 * that is a split of one line, not an eighth condition.
 *
 * ## Forced closure — the two kinds, and which one wins
 *
 * § 4.4 line 7 says only *"the version has not been closed by BR-4.15"*, and
 * BR-4.15 closes by writing `closeAt = now()` on the published version. That
 * rule is an explicit exception to BR-4.10 immutability and is flagged open as
 * **O-11**.
 *
 * The owner decision recorded for this phase replaces it: closure moves to a
 * future `Assessment.closedAt`, so the published version is never written to.
 * Both boundaries therefore exist and both are honoured — a version is closed
 * when **either** has passed, which is the earlier of the two. `closeAt` is the
 * version's own window from BR-4.4 line 6; `closedAt` is the assessment-wide
 * stop from the owner decision. They are reported as different reasons because
 * they are fixed by different actions.
 *
 * `Assessment.closedAt` does not exist in `schema.prisma` today. It is accepted
 * here as a forward-looking input, and callers pass `null` until the column is
 * added — the gate simply never fires from it in the meantime.
 *
 * ## What this deliberately does not decide
 *
 * - **Whether a write is still accepted.** § 4.4 condition 8 says an
 *   `IN_PROGRESS` attempt is resumable, full stop. The grace window
 *   (`ATTEMPT_SUBMIT_GRACE_SECONDS`, BR-5.9/BR-5.17) governs the *autosave*
 *   path, and belongs to it — not here.
 * - **`expiresAt`.** BR-5.2 computes it at start. A separate concern, and a
 *   separate function.
 * - **Whether results may be shown.** BR-7.3 gates that on
 *   `AttemptResult.publishedAt`; that is passed in as a fact, not recomputed.
 */

/**
 * The five states of `api_contracts.md:890`, verbatim.
 *
 * Nothing else may be reported to a student. A surface that needs more detail
 * than these five carries it alongside, not instead.
 */
export const STUDENT_ASSESSMENT_STATE = Object.freeze({
  AVAILABLE: 'AVAILABLE',
  IN_PROGRESS: 'IN_PROGRESS',
  SUBMITTED: 'SUBMITTED',
  RESULT_PUBLISHED: 'RESULT_PUBLISHED',
  CLOSED: 'CLOSED',
});

/**
 * Internal rejection reasons.
 *
 * These are diagnostics, not wire values: they explain *which* condition failed
 * so the caller can log it, render a specific sentence, or pick the right
 * existing error code. The public vocabulary stays the two codes
 * `api_contracts.md` § 1.2 already defines — `NOT_ENROLLED` and
 * `ASSESSMENT_NOT_AVAILABLE` (both `403`). Several reasons collapse onto each
 * of them; see `REASON_TO_ERROR_CODE`.
 */
export const AVAILABILITY_REASON = Object.freeze({
  /** § 4.4.1 — the version was never published. */
  VERSION_NOT_PUBLISHED: 'VERSION_NOT_PUBLISHED',
  /** § 4.4.1 — the assessment is still a draft. */
  ASSESSMENT_NOT_PUBLISHED: 'ASSESSMENT_NOT_PUBLISHED',
  /** BR-4.14 — the assessment was archived; new starts are blocked. */
  ASSESSMENT_ARCHIVED: 'ASSESSMENT_ARCHIVED',
  /** § 4.4.7 + owner decision — `Assessment.closedAt` has passed. */
  ASSESSMENT_CLOSED: 'ASSESSMENT_CLOSED',
  /** § 4.4.2 — the version is not assigned to any class of this student. */
  NOT_ASSIGNED: 'NOT_ASSIGNED',
  /** § 4.4.2 — the student has no enrollment for the assigned class. */
  NOT_ENROLLED: 'NOT_ENROLLED',
  /** § 4.4.2 — an enrollment exists but is `WITHDRAWN`/`COMPLETED`. */
  ENROLLMENT_NOT_ACTIVE: 'ENROLLMENT_NOT_ACTIVE',
  /** § 4.4.3 — the enrollment's class is archived. */
  CLASS_ARCHIVED: 'CLASS_ARCHIVED',
  /** § 4.4.4 — `openAt` is in the future. */
  NOT_OPEN_YET: 'NOT_OPEN_YET',
  /** § 4.4.5 — `closeAt` has passed. */
  PAST_CLOSE: 'PAST_CLOSE',
  /** § 4.4.6 — no attempt left, and none in progress to resume. */
  ATTEMPTS_EXHAUSTED: 'ATTEMPTS_EXHAUSTED',
});

/**
 * The only two codes `api_contracts.md` § 1.2 defines for this family, both
 * `403`. Kept beside the reasons so a caller never has to invent a mapping.
 */
export const REASON_TO_ERROR_CODE = Object.freeze({
  [AVAILABILITY_REASON.VERSION_NOT_PUBLISHED]: 'ASSESSMENT_NOT_AVAILABLE',
  [AVAILABILITY_REASON.ASSESSMENT_NOT_PUBLISHED]: 'ASSESSMENT_NOT_AVAILABLE',
  [AVAILABILITY_REASON.ASSESSMENT_ARCHIVED]: 'ASSESSMENT_NOT_AVAILABLE',
  [AVAILABILITY_REASON.ASSESSMENT_CLOSED]: 'ASSESSMENT_NOT_AVAILABLE',
  [AVAILABILITY_REASON.NOT_ASSIGNED]: 'NOT_ENROLLED',
  [AVAILABILITY_REASON.NOT_ENROLLED]: 'NOT_ENROLLED',
  [AVAILABILITY_REASON.ENROLLMENT_NOT_ACTIVE]: 'NOT_ENROLLED',
  [AVAILABILITY_REASON.CLASS_ARCHIVED]: 'ASSESSMENT_NOT_AVAILABLE',
  [AVAILABILITY_REASON.NOT_OPEN_YET]: 'ASSESSMENT_NOT_AVAILABLE',
  [AVAILABILITY_REASON.PAST_CLOSE]: 'ASSESSMENT_NOT_AVAILABLE',
  [AVAILABILITY_REASON.ATTEMPTS_EXHAUSTED]: 'ASSESSMENT_NOT_AVAILABLE',
});

/**
 * A required instant.
 *
 * @param {unknown} value
 * @param {string} name
 * @returns {Date}
 * @throws {AppError} on anything that is not a usable `Date`
 */
function requireInstant(value, name) {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new AppError(
      `resolveAttemptAvailability: ${name} must be a valid Date`,
      500,
      false,
      'ATTEMPT_AVAILABILITY_INVALID_INPUT',
    );
  }
  return value;
}

/**
 * An optional instant, as Prisma returns it for a nullable `DateTime`.
 *
 * `null` and `undefined` both mean "not set". Anything else must be a real
 * `Date`: a stray string would otherwise be read as "no deadline", and the
 * availability gate would fail *open* on a programming error. The column type
 * guarantees this cannot happen from the database, so a violation is a bug
 * worth failing loudly on.
 *
 * @param {unknown} value
 * @param {string} name
 * @returns {Date|null}
 * @throws {AppError}
 */
function optionalInstant(value, name) {
  if (value === null || value === undefined) return null;
  return requireInstant(value, name);
}

/**
 * A non-negative integer count.
 *
 * @param {unknown} value
 * @param {string} name
 * @returns {number}
 * @throws {AppError}
 */
function requireCount(value, name) {
  if (!Number.isInteger(value) || value < 0) {
    throw new AppError(
      `resolveAttemptAvailability: ${name} must be a non-negative integer`,
      500,
      false,
      'ATTEMPT_AVAILABILITY_INVALID_INPUT',
    );
  }
  return value;
}

/**
 * A required integer of at least one.
 *
 * Used for the attempt allowance. There is deliberately no fallback: inventing
 * `1` for a value that was never loaded would answer for a version whose column
 * was not selected, and inventing it over a `0` would grant an allowance the
 * teacher did not give. An allowance below one is meaningless rather than
 * merely unusual — § 4.4.6 starts an attempt while `count < maxAttempts`, so
 * zero would lock every student out of a version that still looks publishable.
 *
 * @param {unknown} value
 * @param {string} name
 * @returns {number}
 * @throws {AppError}
 */
function requirePositiveCount(value, name) {
  if (!Number.isInteger(value) || value < 1) {
    throw new AppError(
      `resolveAttemptAvailability: ${name} must be an integer >= 1`,
      500,
      false,
      'ATTEMPT_AVAILABILITY_INVALID_INPUT',
    );
  }
  return value;
}

/**
 * A required boolean fact.
 *
 * There is deliberately no default. A defaulted `false` is indistinguishable
 * from a truthful `false`, so a caller that forgot to load the published result
 * would report `SUBMITTED` for an attempt whose result the student is entitled
 * to see — a wrong answer that looks like a complete one. Requiring the flag
 * turns that omission into a loud failure at the call site instead.
 *
 * @param {unknown} value
 * @param {string} name
 * @returns {boolean}
 * @throws {AppError}
 */
function requireBoolean(value, name) {
  if (typeof value !== 'boolean') {
    throw new AppError(
      `resolveAttemptAvailability: ${name} must be a boolean`,
      500,
      false,
      'ATTEMPT_AVAILABILITY_INVALID_INPUT',
    );
  }
  return value;
}

/**
 * Decides what a student may do with one assessment version right now.
 *
 * @param {object} params
 * @param {Date} params.now the server clock. Required, and never read inside —
 *   passing it in is what makes the deadline boundaries testable.
 * @param {{status?: string|null, closedAt?: Date|null}} [params.assessment]
 *   the owning `Assessment`. `closedAt` is the forward-looking field described
 *   in the header; pass `null` while the column does not exist.
 * @param {{publishedAt?: Date|null, openAt?: Date|null, closeAt?: Date|null,
 *   maxAttempts: number}} params.version the exact version being asked about.
 *   BR-4.10b: an attempt pins one version, so one version is the unit.
 *   `maxAttempts` is required and must be an integer `>= 1` — it is never
 *   defaulted, because a default would answer for a column that was not loaded.
 * @param {boolean} params.isAssigned whether an `AssessmentVersionClass` row
 *   links this version to any of the student's classes. Required and strictly
 *   boolean: a defaulted `false` cannot be told apart from a real "not
 *   assigned".
 * @param {{status?: string|null, classGroup?: {status?: string|null}}|null}
 *   [params.enrollment] the enrollment that would authorise the attempt. Which
 *   enrollment to pass when a student has several is the caller's decision.
 * @param {object} params.attempts attempt facts for this student and version.
 *   Required, and every member of it is required too — none is defaulted. An
 *   omitted counter would read as "no attempts yet" and hand out a second one;
 *   an omitted flag would silently downgrade the state. Both counters exclude
 *   `VOID` rows — BR-5.7 excludes a voided attempt from statistics, and a
 *   teacher voiding an attempt must not also consume the student's allowance.
 * @param {number} params.attempts.consumed every non-`VOID` attempt on this
 *   version, whatever its status. Integer `>= 0`.
 * @param {number} params.attempts.inProgress how many of those are
 *   `IN_PROGRESS` (§ 4.4.6's resume). Integer `>= 0`.
 * @param {boolean} params.attempts.hasSettled whether a `SUBMITTED` or
 *   `GRADED` attempt exists (§ 4.4's closing note).
 * @param {boolean} params.attempts.resultPublished whether an
 *   `AttemptResult.publishedAt` is set (BR-7.3).
 * @returns {{state: string, canStart: boolean, canResume: boolean,
 *   reasons: string[]}} `state` is one of `STUDENT_ASSESSMENT_STATE`; `reasons`
 *   lists every § 4.4 condition currently failing, so it answers "why can this
 *   student not start", and stays non-empty when the state is
 *   `RESULT_PUBLISHED` or `IN_PROGRESS` because the assessment may also be
 *   closed.
 * @throws {AppError} when `now`, a date, `isAssigned`, the attempt allowance, an
 *   attempt count, or an attempt flag is unusable — missing, wrong type, or out
 *   of range. Every one of them carries `ATTEMPT_AVAILABILITY_INVALID_INPUT`.
 */
export function resolveAttemptAvailability({
  now,
  assessment = {},
  version = {},
  isAssigned,
  enrollment = null,
  attempts,
} = {}) {
  const serverNow = requireInstant(now, 'now');
  const assigned = requireBoolean(isAssigned, 'isAssigned');

  if (attempts === null || typeof attempts !== 'object') {
    throw new AppError(
      'resolveAttemptAvailability: attempts is required',
      500,
      false,
      'ATTEMPT_AVAILABILITY_INVALID_INPUT',
    );
  }

  const consumed = requireCount(attempts.consumed, 'attempts.consumed');
  const inProgress = requireCount(attempts.inProgress, 'attempts.inProgress');
  const hasSettled = requireBoolean(attempts.hasSettled, 'attempts.hasSettled');
  const resultPublished = requireBoolean(
    attempts.resultPublished,
    'attempts.resultPublished',
  );

  const publishedAt = optionalInstant(
    version.publishedAt,
    'version.publishedAt',
  );
  const openAt = optionalInstant(version.openAt, 'version.openAt');
  const closeAt = optionalInstant(version.closeAt, 'version.closeAt');
  const closedAt = optionalInstant(assessment.closedAt, 'assessment.closedAt');

  // Required, with no default: see `requirePositiveCount`.
  const maxAttempts = requirePositiveCount(
    version.maxAttempts,
    'version.maxAttempts',
  );

  const status = assessment.status ?? null;
  const nowMs = serverNow.getTime();

  // ── The seven conditions, each as one boolean ───────────────────────────
  // The booleans are the gate; the reasons are derived from the same booleans
  // so the diagnostic list can never disagree with the decision.

  const assessmentPublished = status === 'PUBLISHED';
  const assessmentArchived = status === 'ARCHIVED';

  /** § 4.4.1 */
  const isPublished = publishedAt !== null && assessmentPublished;
  /** § 4.4.2 — assigned, and actively enrolled in the assigned class. */
  const isAssignedToStudent =
    assigned && enrollment !== null && enrollment.status === 'ACTIVE';
  /** § 4.4.3 — vacuous without an enrollment: condition 2 has already failed,
   * so no class condition can change the outcome, and reporting it would name
   * the wrong cause. A missing `classGroup` on a present enrollment still
   * fails closed, which is what a caller who forgot to select it deserves. */
  const isClassActive =
    enrollment === null || enrollment.classGroup?.status === 'ACTIVE';
  /** § 4.4.4 */
  const isOpenYet = openAt === null || nowMs >= openAt.getTime();
  /** § 4.4.5 */
  const isBeforeClose = closeAt === null || nowMs <= closeAt.getTime();
  /** § 4.4.7 — the forced-closure boundary described in the header. */
  const isNotForceClosed = closedAt === null || nowMs <= closedAt.getTime();
  /** § 4.4.6 — the allowance, with the document's resume exemption. */
  const hasAttemptLeft = consumed < maxAttempts || inProgress > 0;

  const available =
    isPublished &&
    isAssignedToStudent &&
    isClassActive &&
    isOpenYet &&
    isBeforeClose &&
    isNotForceClosed &&
    hasAttemptLeft;

  // ── The reasons, from those same booleans ───────────────────────────────

  const reasons = [];

  if (publishedAt === null) {
    reasons.push(AVAILABILITY_REASON.VERSION_NOT_PUBLISHED);
  }

  // Archived is reported instead of "not published": the condition is the same,
  // but the teacher's action was archive, and a "still a draft" message would
  // send them looking in the wrong place.
  if (assessmentArchived) {
    reasons.push(AVAILABILITY_REASON.ASSESSMENT_ARCHIVED);
  } else if (!assessmentPublished) {
    reasons.push(AVAILABILITY_REASON.ASSESSMENT_NOT_PUBLISHED);
  }

  if (!assigned) {
    reasons.push(AVAILABILITY_REASON.NOT_ASSIGNED);
  }

  if (enrollment === null) {
    reasons.push(AVAILABILITY_REASON.NOT_ENROLLED);
  } else if (enrollment.status !== 'ACTIVE') {
    reasons.push(AVAILABILITY_REASON.ENROLLMENT_NOT_ACTIVE);
  }

  if (!isClassActive) {
    reasons.push(AVAILABILITY_REASON.CLASS_ARCHIVED);
  }

  if (!isOpenYet) reasons.push(AVAILABILITY_REASON.NOT_OPEN_YET);
  if (!isBeforeClose) reasons.push(AVAILABILITY_REASON.PAST_CLOSE);
  if (!isNotForceClosed) reasons.push(AVAILABILITY_REASON.ASSESSMENT_CLOSED);

  if (!hasAttemptLeft) reasons.push(AVAILABILITY_REASON.ATTEMPTS_EXHAUSTED);

  // ── The state ───────────────────────────────────────────────────────────
  // Precedence, and the rule behind each step:
  //
  // 1. a published result — BR-7.8, results stay readable forever, so this
  //    outranks archive and closure;
  // 2. a live attempt — § 11, an existing attempt may still be submitted after
  //    the class or assessment is archived, so this also outranks closure;
  // 3. a settled but unpublished attempt — § 4.4's closing note, the student
  //    sees the result view rather than a start button;
  // 4. otherwise the seven conditions decide, and an unavailable version is
  //    reported as `CLOSED`, the remaining state in the contract's five.

  let state;

  if (resultPublished) {
    state = STUDENT_ASSESSMENT_STATE.RESULT_PUBLISHED;
  } else if (inProgress > 0) {
    state = STUDENT_ASSESSMENT_STATE.IN_PROGRESS;
  } else if (hasSettled) {
    state = STUDENT_ASSESSMENT_STATE.SUBMITTED;
  } else if (available) {
    state = STUDENT_ASSESSMENT_STATE.AVAILABLE;
  } else {
    state = STUDENT_ASSESSMENT_STATE.CLOSED;
  }

  return {
    state,
    canStart: state === STUDENT_ASSESSMENT_STATE.AVAILABLE,
    canResume: state === STUDENT_ASSESSMENT_STATE.IN_PROGRESS,
    reasons,
  };
}
