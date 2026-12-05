import prisma from '../../../core/config/prisma.js';
import {
  AppError,
  ForbiddenError,
  NotFoundError,
} from '../../../core/errors/errors.js';
import {
  AuditAction,
  AuditService,
} from '../../../core/utils/audit.service.js';
import {
  AVAILABILITY_REASON,
  REASON_TO_ERROR_CODE,
  resolveAttemptAvailability,
  STUDENT_ASSESSMENT_STATE,
} from '../domain/attempt-availability.js';

/**
 * Attempts — starting one, and reading one back as its owner.
 *
 * ## What this layer decides, and what it does not
 *
 * Availability itself lives in `domain/attempt-availability.js`, which is pure
 * and takes every fact as an argument. This service is the layer that loads
 * those facts and acts on the answer. It does not re-derive a single one of the
 * seven conditions: no date comparison, no status check, no allowance
 * arithmetic happens here beyond assembling the resolver's inputs.
 *
 * ## The clock
 *
 * `now` is a real parameter with a production default, because BR-5.2 makes
 * `startedAt` server-authoritative and the resolver refuses to read a clock
 * itself. Passing the same instant to both is what keeps `startedAt` and the
 * availability decision describing one moment.
 *
 * ## Enrollment is an invariant, not a choice
 *
 * The student has exactly one `ACTIVE` enrollment. This service never picks
 * among several — no `orderBy`, no "most recent", no tie-break. Zero is a
 * refusal, more than one is a data-integrity fault, and both fail safely rather
 * than guessing which class the attempt belongs to. Guessing would pin
 * `Attempt.enrollmentId` — the row BR-2.6 keeps auditable forever — to a class
 * the student may not have been acting in.
 *
 * ## Not here
 *
 * - **No audit row.** `AuditAction` has no attempt constants, and adding them
 *   means editing `core/utils/audit.service.js`, which this step forbids. The
 *   start path is therefore unaudited until that lands.
 * - **No grace window.** `ATTEMPT_SUBMIT_GRACE_SECONDS` governs submission
 *   (BR-5.9/BR-5.17), not starting, and is a later phase.
 * - **No score, ever.** `AttemptResult.score` is not selected on any path, so
 *   it cannot leak before publication (BR-7.3) even by mistake.
 * - **No `AFTER_CLOSE` meaning.** `resultsVisibility` is read nowhere here.
 */

/** The only `maxAttempts` this MVP implements — BR-5.5. */
const SUPPORTED_MAX_ATTEMPTS = 1;

/** The `app_error.code` carried by every programmer-error throw in this file. */
const INVALID_INPUT_CODE = 'ATTEMPT_INVALID_INPUT';

/**
 * The projection every attempt read uses.
 *
 * An allow-list, not a bare `include`, and the boundary that keeps grading out
 * of a student response: `AttemptResult.score`, `maxScore` and `percentage` are
 * never selected. Only `publishedAt` is read, because BR-7.3 needs to know
 * *whether* a result is public — never what it says.
 */
const ATTEMPT_SELECT = {
  id: true,
  status: true,
  attemptNumber: true,
  startedAt: true,
  expiresAt: true,
  submittedAt: true,
  revision: true,
  assessmentVersionId: true,
  answers: {
    select: {
      questionId: true,
      textAnswer: true,
      selections: { select: { optionId: true } },
    },
  },
  result: { select: { publishedAt: true } },
};

/**
 * @param {unknown} value
 * @param {string} name
 * @returns {string}
 * @throws {AppError} when the value is not a usable identifier
 */
function requireId(value, name) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new AppError(
      `AttemptService: ${name} is required`,
      500,
      false,
      INVALID_INPUT_CODE,
    );
  }
  return value;
}

/**
 * The constraint identifiers a unique violation exposes.
 *
 * Same translation as `class.service.js` L63-69: Prisma ORM 7 reports a
 * duplicate key as `P2002` with `meta.target` naming the offending model fields,
 * and a driver that reports the constraint name as a string is accepted too.
 *
 * @param {unknown} error
 * @returns {string}
 */
function uniqueTarget(error) {
  if (error?.code !== 'P2002') return '';

  const target = error.meta?.target;
  if (Array.isArray(target)) return target.join(',');
  return typeof target === 'string' ? target : '';
}

/**
 * Whether a unique violation is the one this service can recover from.
 *
 * `Attempt` has exactly one unique key —
 * `@@unique([assessmentVersionId, studentProfileId, attemptNumber])` — and only
 * a violation **of that key** means a concurrent start won the race. Anything
 * else is re-thrown untouched: turning an unrelated `P2002` into an idempotent
 * success would report a created attempt that was never created.
 *
 * @param {unknown} error
 * @returns {boolean}
 */
function isAttemptRace(error) {
  if (error?.code !== 'P2002') return false;

  const fields = uniqueTarget(error);

  // An empty target means the driver named no fields. That is still this key in
  // practice, because it is the only unique constraint on the model — but the
  // caller re-reads before trusting it, and re-throws when nothing is found.
  if (fields === '') return true;

  return (
    fields.includes('attemptNumber') || fields.includes('assessmentVersionId')
  );
}

/**
 * `expiresAt` for a new attempt — BR-5.2 verbatim.
 *
 * *"`expiresAt = min(startedAt + durationMinutes, closeAt)` when a duration
 * exists; otherwise `closeAt` (possibly `NULL` = untimed)."*
 *
 * The `closeAt` clamp is what stops a 90-minute assessment started ten minutes
 * before the window closes from running past it.
 *
 * @param {{startedAt: Date, durationMinutes: number|null, closeAt: Date|null}} params
 * @returns {Date|null}
 */
function computeExpiresAt({ startedAt, durationMinutes, closeAt }) {
  const byDuration =
    Number.isInteger(durationMinutes) && durationMinutes > 0
      ? new Date(startedAt.getTime() + durationMinutes * 60_000)
      : null;

  if (byDuration === null) return closeAt ?? null;
  if (closeAt === null || closeAt === undefined) return byDuration;

  return new Date(Math.min(byDuration.getTime(), closeAt.getTime()));
}

/**
 * Turns a failed availability decision into the documented refusal.
 *
 * The codes come from `REASON_TO_ERROR_CODE` — never a mapping written here —
 * and the vocabulary stays the two § 1.2 codes, both `403`.
 *
 * Exported because the student discovery service (`student-assessment.service.js`)
 * asks the same question and must refuse with the same words: two mappings of
 * one decision is how the surfaces drift apart.
 *
 * @param {string[]} reasons
 * @returns {ForbiddenError}
 */
export function availabilityRefusal(reasons) {
  const reason = reasons[0] ?? AVAILABILITY_REASON.VERSION_NOT_PUBLISHED;
  const code = REASON_TO_ERROR_CODE[reason] ?? 'ASSESSMENT_NOT_AVAILABLE';

  const message =
    code === 'NOT_ENROLLED'
      ? 'You are not enrolled in a class for this assessment'
      : 'This assessment is not available';

  return new ForbiddenError(message, code);
}

/**
 * Splits a version's attempts into the facts the resolver needs.
 *
 * `consumed` counts every non-`VOID` attempt whatever its status, because
 * BR-5.7 excludes only a voided attempt from statistics — and a teacher voiding
 * an attempt must not also consume the student's allowance.
 *
 * `hasSettled` is `SUBMITTED`/`GRADED` only, which is what § 4.4's closing note
 * names. `EXPIRED` is deliberately *not* folded in: P0-1 makes it a durable
 * state of its own, and the caller returns the existing attempt before the
 * resolver's state matters.
 *
 * @param {object[]} attempts every attempt for (version, student), newest first
 * @returns {{consumed: number, inProgress: number, hasSettled: boolean,
 *   resultPublished: boolean, existing: object|null, maxAttemptNumber: number}}
 */
export function classifyAttempts(attempts) {
  const nonVoid = attempts.filter((attempt) => attempt.status !== 'VOID');

  return {
    consumed: nonVoid.length,
    inProgress: nonVoid.filter((a) => a.status === 'IN_PROGRESS').length,
    hasSettled: nonVoid.some(
      (a) => a.status === 'SUBMITTED' || a.status === 'GRADED',
    ),
    resultPublished: nonVoid.some((a) => a.result?.publishedAt != null),
    existing: nonVoid[0] ?? null,
    // Counted across every attempt including `VOID`, because the unique key it
    // has to satisfy does not know a `VOID` apart from any other row.
    maxAttemptNumber: attempts[0]?.attemptNumber ?? 0,
  };
}

/**
 * The contract state of an attempt that already exists.
 *
 * A projection of one row, and **not** a second opinion about availability: the
 * resolver's own precedence makes its answer for an existing attempt
 * independent of `maxAttempts` — the allowance can only ever have made the
 * attempt-exhausted condition fail, which never reaches a state the row does
 * not already decide. Reusing the resolver's vocabulary here is what keeps the
 * two paths reporting the same five states.
 *
 * It exists because step 5 must run *before* the allowance check: consulting the
 * resolver there would throw on a version whose `maxAttempts` is unsupported,
 * and the requirement is that such a version still returns the student's own
 * attempt. The mapping therefore cannot come from a caller that may refuse to
 * run.
 *
 * `VOID` is not reachable — callers pass a non-`VOID` row.
 *
 * @param {{status: string, result?: {publishedAt: Date|null}|null}} attempt
 * @returns {string} one of `STUDENT_ASSESSMENT_STATE`
 */
function stateForExistingAttempt(attempt) {
  if (attempt.status === 'IN_PROGRESS') {
    return STUDENT_ASSESSMENT_STATE.IN_PROGRESS;
  }

  // A published result outranks the attempt's own status (BR-7.8): the student
  // has a result to read, so that is the surface they belong on.
  if (attempt.result?.publishedAt != null) {
    return STUDENT_ASSESSMENT_STATE.RESULT_PUBLISHED;
  }

  if (attempt.status === 'SUBMITTED' || attempt.status === 'GRADED') {
    return STUDENT_ASSESSMENT_STATE.SUBMITTED;
  }

  // `EXPIRED`, and anything unrecognised: no attempt remains and none can be
  // resumed, which is the resolver's own reading too (consumed >= maxAttempts).
  return STUDENT_ASSESSMENT_STATE.CLOSED;
}

/**
 * Every attempt for one (version, student), newest first.
 *
 * @param {string} assessmentVersionId
 * @param {string} studentProfileId
 * @param {object} [client] a transaction client, when one is already open
 * @returns {Promise<object[]>}
 */
function readAttempts(assessmentVersionId, studentProfileId, client = prisma) {
  return client.attempt.findMany({
    where: { assessmentVersionId, studentProfileId },
    select: ATTEMPT_SELECT,
    // Descending by `attemptNumber`, so the first entry is both the newest
    // attempt and the one whose number seeds the next insert. `id` only breaks
    // a tie the unique key already makes impossible.
    orderBy: [{ attemptNumber: 'desc' }, { id: 'asc' }],
  });
}

export class AttemptService {
  /**
   * `POST /api/attempts` — start an attempt, or return the one that exists.
   *
   * Idempotent by design (BR-5.1) and, per the owner decision for this phase,
   * idempotent for **every** non-`VOID` attempt rather than only an
   * `IN_PROGRESS` one: a repeat start after submission returns the existing
   * row with `created: false`, never a `409`.
   *
   * @param {object} params
   * @param {string} params.studentProfileId from the verified session, never
   *   from the request
   * @param {string} params.assessmentVersionId the only client-supplied field
   * @param {Date} [params.now] the server clock; defaults to the current
   *   instant and is passed unchanged to the resolver
   * @param {{userId?: string, ipAddress?: string, userAgent?: string}}
   *   [params.actor] who started it, for the audit row. `userId` is the
   *   `User.id` behind the student profile — `AuditLog.userId` references
   *   `User`, not `StudentProfile`, and this service is never given the former
   *   otherwise.
   * @returns {Promise<{attempt: object, created: boolean, serverTime: Date,
   *   state: string}>}
   * @throws {AppError} when an identifier is missing, or the version's
   *   `maxAttempts` is unsupported
   * @throws {ForbiddenError} `NOT_ENROLLED` / `ASSESSMENT_NOT_AVAILABLE`
   * @throws {NotFoundError} when the version does not exist
   */
  static async startAttempt({
    studentProfileId,
    assessmentVersionId,
    now = new Date(),
    actor,
  } = {}) {
    const actingStudentProfileId = requireId(
      studentProfileId,
      'studentProfileId',
    );
    const versionId = requireId(assessmentVersionId, 'assessmentVersionId');

    // 1. The version, its assessment, and the classes it is assigned to — the
    //    single read that answers § 4.4 conditions 1, 3, 4, 5 and 6.
    const version = await prisma.assessmentVersion.findUnique({
      where: { id: versionId },
      select: {
        id: true,
        publishedAt: true,
        openAt: true,
        closeAt: true,
        durationMinutes: true,
        maxAttempts: true,
        assessment: { select: { status: true, closedAt: true } },
        assignedClasses: { select: { classGroupId: true } },
      },
    });

    // An unknown version and another teacher's unpublished version are not
    // distinguished: there is nothing here a student could learn from the
    // difference, and the contract documents only `404` for this case.
    if (!version) throw new NotFoundError('Assessment not found');

    // 2. The enrollment invariant. No selection, no ordering, no tie-break.
    const activeEnrollments = await prisma.enrollment.findMany({
      where: { studentProfileId: actingStudentProfileId, status: 'ACTIVE' },
      select: {
        id: true,
        classGroupId: true,
        status: true,
        classGroup: { select: { status: true } },
      },
    });

    if (activeEnrollments.length === 0) {
      throw new ForbiddenError(
        'You are not enrolled in a class for this assessment',
        'NOT_ENROLLED',
      );
    }

    if (activeEnrollments.length > 1) {
      // The invariant this phase approved is exactly one. Answering anyway would
      // pin `enrollmentId` — the row BR-2.6 keeps forever — to a class chosen by
      // an ordering nobody agreed on.
      throw new AppError(
        'AttemptService: the student holds more than one active enrollment',
        500,
        false,
        'STUDENT_MULTIPLE_ACTIVE_ENROLLMENTS',
      );
    }

    const enrollment = activeEnrollments[0];

    // 3. § 4.4.2, as a fact rather than a join: is this version assigned to the
    //    class the student is actually enrolled in?
    const isAssigned = version.assignedClasses.some(
      (assignment) => assignment.classGroupId === enrollment.classGroupId,
    );

    // 4. Every attempt on this version, classified.
    const attempts = await readAttempts(versionId, actingStudentProfileId);
    const facts = classifyAttempts(attempts);

    // 5. Something already exists ⇒ return it, and return it **before the
    //    allowance is judged**. A student holding an attempt must be able to see
    //    it whatever the version's configuration says: `maxAttempts` is a
    //    property of the assessment, and a version that carries a value this MVP
    //    does not support is the teacher's or the platform's defect, not a
    //    reason to withhold the student's own row. The state is projected from
    //    the row itself — see `stateForExistingAttempt`.
    if (facts.existing) {
      return {
        attempt: facts.existing,
        created: false,
        serverTime: now,
        state: stateForExistingAttempt(facts.existing),
      };
    }

    // 6. The MVP allowance. Only reached when nothing exists, so this refusal
    //    can never take an attempt away from a student. MVP requires exactly one
    //    (BR-5.5), and a version published before that rule existed could still
    //    carry another value, so this is a runtime defence and not only a
    //    publish-time check. It is never silently clamped.
    if (version.maxAttempts !== SUPPORTED_MAX_ATTEMPTS) {
      throw new AppError(
        `AttemptService: maxAttempts ${version.maxAttempts} is not supported`,
        500,
        false,
        'ASSESSMENT_MAX_ATTEMPTS_UNSUPPORTED',
      );
    }

    // 7. The decision. `closedAt` is the assessment-wide early stop (BR-4.15,
    //    owner decision P0-4) and is read as stored; the resolver compares it
    //    with the version's own `closeAt` and the earlier non-null value wins
    //    (§ 4.4 condition 7). `null` means the assessment was never closed early.
    const availability = resolveAttemptAvailability({
      now,
      assessment: {
        status: version.assessment?.status ?? null,
        closedAt: version.assessment?.closedAt ?? null,
      },
      version: {
        publishedAt: version.publishedAt,
        openAt: version.openAt,
        closeAt: version.closeAt,
        maxAttempts: version.maxAttempts,
      },
      isAssigned,
      enrollment,
      attempts: {
        consumed: facts.consumed,
        inProgress: facts.inProgress,
        hasSettled: facts.hasSettled,
        resultPublished: facts.resultPublished,
      },
    });

    // 8. Nothing exists and nothing is available ⇒ the documented refusal.
    if (availability.state !== STUDENT_ASSESSMENT_STATE.AVAILABLE) {
      throw availabilityRefusal(availability.reasons);
    }

    const startedAt = now;
    const expiresAt = computeExpiresAt({
      startedAt,
      durationMinutes: version.durationMinutes,
      closeAt: version.closeAt,
    });

    // The unique key — not the read above — is what makes a concurrent start
    // safe, so the insert is what the transaction exists to protect.
    let created;

    try {
      created = await prisma.$transaction(async (tx) => {
        // The insert comes **first**, and that order is load-bearing: a
        // concurrent start loses on the unique key here and never reaches the
        // audit below, so only the transaction that actually creates the row
        // writes the trail.
        const attempt = await tx.attempt.create({
          data: {
            assessmentVersionId: versionId,
            studentProfileId: actingStudentProfileId,
            enrollmentId: enrollment.id,
            attemptNumber: facts.maxAttemptNumber + 1,
            // Server-set, never accepted: BR-5.2 for the clock, BR-5.4 for the
            // enrollment, and `IN_PROGRESS` is the only state a start produces.
            status: 'IN_PROGRESS',
            startedAt,
            expiresAt,
          },
          select: ATTEMPT_SELECT,
        });

        // Inside the creating transaction, with `strict: true`: an attempt must
        // never exist without the record of who started it, so a failed audit
        // insert rolls this back rather than committing a silent start. That is
        // the enrollment-transition shape (`enrollment.service.js` L461), not
        // the swallow-by-default one.
        //
        // `details` is identifiers only. No answer, no score, no breakdown and
        // no submission content — an audit row records that an attempt began,
        // never what it contains.
        await AuditService.log(
          {
            userId: actor?.userId,
            action: AuditAction.ATTEMPT_STARTED,
            ipAddress: actor?.ipAddress,
            userAgent: actor?.userAgent,
            details: {
              attemptId: attempt.id,
              assessmentVersionId: versionId,
              attemptNumber: attempt.attemptNumber,
            },
          },
          tx,
          { strict: true },
        );

        return attempt;
      });
    } catch (error) {
      // 9. A concurrent start won. Re-read and answer with the winner rather
      //    than the loser's error — and only for this key.
      if (!isAttemptRace(error)) throw error;

      const raced = await readAttempts(versionId, actingStudentProfileId);
      const winner = classifyAttempts(raced).existing;

      // Nothing to hand back means the violation was not this race after all.
      // Surfacing the original error is the honest answer.
      if (!winner) throw error;

      return {
        attempt: winner,
        created: false,
        serverTime: now,
        state: availability.state,
      };
    }

    return {
      attempt: created,
      created: true,
      serverTime: now,
      state: availability.state,
    };
  }

  /**
   * `GET /api/attempts/:attemptId` — one attempt, for its student **or** its
   * teacher (`api_contracts.md` L914: *"Owner (student) or owning teacher"*).
   *
   * Ownership is a predicate, not a check, and it is a **disjunction of two
   * predicates that are each the caller's own data**:
   *
   * - `studentProfileId` — the student who owns the row;
   * - `teacherId` — the teacher who owns the assessment the attempt was taken
   *   on, reached through the pinned version (`attempt → version → assessment`).
   *   BR-4.10b makes that path stable: an attempt pins one `assessmentVersionId`
   *   at start, so the assessment behind it cannot change underneath the grant.
   *
   * An `OR` cannot widen access here, because neither branch is a claim about
   * someone else: it only lets a caller who is both a student and a teacher
   * reach the same row by either route. **Neither identifier is read from the
   * request** — both arrive from `loadAttemptActor`, which derives them from the
   * verified session, so a client cannot address another student's attempt or
   * another teacher's assessment.
   *
   * A `VOID` attempt is **not** readable here. BR-5.7 says a voided attempt is
   * excluded from statistics, and a teacher voids one precisely so it stops
   * counting; handing it back to its owner would make the void invisible to the
   * one person who would notice. `status: { not: 'VOID' }` is a predicate like
   * ownership, so a voided attempt, a missing one, another student's and another
   * teacher's all answer the same non-disclosing `404`.
   *
   * @param {object} params
   * @param {string} params.attemptId
   * @param {string|null} [params.studentProfileId] the caller's own profile, or
   *   `null` when the caller is a teacher without one
   * @param {string|null} [params.teacherId] the caller's own user id, or `null`
   *   when the caller does not hold `TEACHER`
   * @returns {Promise<object>} the attempt, shaped by `ATTEMPT_SELECT`
   * @throws {AppError} when the attempt id is missing
   * @throws {NotFoundError} when it does not exist, is `VOID`, or belongs to
   *   neither this student nor this teacher
   */
  static async getAttemptForActor({
    attemptId,
    studentProfileId = null,
    teacherId = null,
  } = {}) {
    const id = requireId(attemptId, 'attemptId');

    const ownership = [];

    if (typeof studentProfileId === 'string' && studentProfileId.length > 0) {
      ownership.push({ studentProfileId });
    }

    if (typeof teacherId === 'string' && teacherId.length > 0) {
      ownership.push({
        assessmentVersion: { assessment: { teacherId } },
      });
    }

    // No readable identity at all is not a `403`: it is the same "there is
    // nothing here for you" answer as every other failure on this read.
    if (ownership.length === 0) {
      throw new NotFoundError('Attempt not found');
    }

    const attempt = await prisma.attempt.findFirst({
      where: {
        id,
        status: { not: 'VOID' },
        OR: ownership,
      },
      select: ATTEMPT_SELECT,
    });

    if (!attempt) throw new NotFoundError('Attempt not found');

    return attempt;
  }
}
