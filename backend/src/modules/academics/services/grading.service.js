import { Prisma } from '@prisma/client';

import prisma from '../../../core/config/prisma.js';
import {
  ConflictError,
  NotFoundError,
  ServiceUnavailableError,
  UnauthorizedError,
} from '../../../core/errors/errors.js';
import {
  AuditAction,
  AuditService,
} from '../../../core/utils/audit.service.js';
import { roundHalfUp2, toDecimal } from '../../../core/utils/serialize.js';
import {
  isPastDeadline,
  submitGraceSeconds,
} from '../domain/attempt-deadline.js';
import {
  GRADING_ENGINE_VERSION,
  gradeAnswer,
  ZERO_REASON,
} from '../domain/grading.js';

const { Decimal } = Prisma;

/**
 * Submission and grading — the write path that turns a submitted attempt into
 * `AnswerGrade` rows and one `AttemptResult`.
 *
 * ## The rules this file exists to satisfy
 *
 * - **BR-6.6** no client-supplied points. Nothing here reads a score from the
 *   request; `question.points` and `gradingConfig` are the only sources.
 * - **BR-6.8** Decimal arithmetic. Every total is a `Decimal`; rounding happens
 *   once, in the engine.
 * - **BR-6.4** `Σ AnswerGrade.awardedPoints === AttemptResult.score`, asserted
 *   inside the transaction before anything is written.
 * - **BR-6.5** idempotent. A repeat submission is a read, not a second grading
 *   pass, and the attempt's `revision` is the CAS token that makes the first
 *   write win.
 * - **BR-6.7** `gradingEngineVersion` is stored per grade row and per result.
 * - **BR-6.13** no hidden scoring: every grade row keeps the engine's breakdown.
 *
 * ## Why exhaustion rolls the whole transaction back
 *
 * `business_rules.md` § 6.6 step 2a and the owner's direction (2026-12-02): a
 * `COVER_SEARCH_EXHAUSTED` answer is a failure to decide, **not** a zero. Writing
 * it would silently misgrade a student because of an engine limit. The whole
 * transaction is therefore abandoned — no `AnswerGrade`, no `AttemptResult`, no
 * status change — so the attempt stays submittable once the cause is resolved.
 *
 * The owner ratified the failure shape (2026-12-02) and `api_contracts.md` § 6
 * now records it: `503 GRADING_UNAVAILABLE`, whole-transaction rollback, and a
 * response that carries **no** score, no partial grades and no
 * `exhaustedQuestionIds`. Which questions were undecidable is diagnostic data
 * for the server, never for the student.
 */

/** Public error code for a grading pass the engine could not finish. */
export const GRADING_UNAVAILABLE_CODE = 'GRADING_UNAVAILABLE';

/** Statuses that may still be graded. */
const GRADABLE_STATUSES = Object.freeze(['IN_PROGRESS', 'SUBMITTED']);

/**
 * A status that already produced a result and must never be recomputed here.
 *
 * `VOID` is deliberately **not** in this list: a voided attempt is not
 * "already graded", it is no longer a thing that can be submitted, and the two
 * deserve different answers.
 */
const FINALIZED_STATUSES = Object.freeze(['GRADED']);

/**
 * @param {unknown} value
 * @param {string} name
 * @returns {string}
 * @throws {UnauthorizedError} when the value is not a usable id
 */
function requireId(value, name) {
  if (
    typeof value !== 'string' ||
    value.trim().length === 0 ||
    value.length > 64
  ) {
    throw new UnauthorizedError(
      `${name} is required to grade this attempt`,
      'ATTEMPT_INVALID_INPUT',
    );
  }
  return value;
}

/**
 * Loads the attempt with its answers and the frozen published content of the
 * version it was started against.
 *
 * § 6.1 requires a **frozen snapshot**: the questions come from the version the
 * attempt points at, never from a draft, so a later edit cannot change a score
 * that was already earned.
 *
 * @param {object} client
 * @param {string} attemptId
 * @returns {Promise<object|null>}
 */
function loadAttemptForGrading(client, attemptId) {
  return client.attempt.findUnique({
    where: { id: attemptId },
    select: {
      id: true,
      status: true,
      revision: true,
      studentProfileId: true,
      assessmentVersionId: true,
      submittedAt: true,
      // BR-5.9/BR-5.17: needed to decide whether the window has closed before
      // this attempt may still be submitted.
      expiresAt: true,
      assessmentVersion: {
        select: {
          id: true,
          publishedAt: true,
          totalPoints: true,
          questions: {
            orderBy: { position: 'asc' },
            select: {
              id: true,
              position: true,
              type: true,
              points: true,
              gradingConfig: true,
              options: { select: { id: true, isCorrect: true } },
              accepted: { select: { value: true } },
            },
          },
        },
      },
      answers: {
        select: {
          id: true,
          questionId: true,
          textAnswer: true,
          selections: { select: { optionId: true } },
        },
      },
    },
  });
}

/**
 * Grades every question of a version, returning the rows to write.
 *
 * Questions with no `Answer` row are graded as `NO_ANSWER` rather than skipped,
 * which is what makes `Σ awarded === score` hold across the whole version
 * (`business_rules.md` § 6.7) instead of only across answered questions.
 *
 * @param {object} version the frozen version content
 * @param {Array<object>} answers the attempt's answer rows
 * @returns {{ rows: object[], score: InstanceType<typeof Decimal>,
 *   exhaustedQuestionIds: string[], strategy: string }}
 */
export function gradeAnswersForVersion(version, answers, options = {}) {
  const answerByQuestion = new Map(
    answers.map((answer) => [answer.questionId, answer]),
  );

  const rows = [];
  const exhaustedQuestionIds = [];
  let score = new Decimal(0);
  let strategy = 'MIXED';

  for (const question of version.questions) {
    const answer = answerByQuestion.get(question.id) ?? null;

    const graded = gradeAnswer({
      question: {
        type: question.type,
        points: question.points,
        gradingConfig: question.gradingConfig,
        options: question.options,
        accepted: question.accepted,
      },
      answer: answer
        ? {
            textAnswer: answer.textAnswer,
            selectedOptionIds: answer.selections.map(
              (selection) => selection.optionId,
            ),
          }
        : null,
      // Defaults to the production budget inside the engine. Exposed so a
      // caller can lower it deliberately and so the exhaustion path is
      // reachable in tests with the real engine rather than a stub.
      coverStateLimit: options.coverStateLimit,
    });

    // A failure to decide is not a score. The caller rolls the whole write back.
    if (graded.reason === ZERO_REASON.COVER_SEARCH_EXHAUSTED) {
      exhaustedQuestionIds.push(question.id);
      continue;
    }

    strategy = strategy === 'MIXED' ? graded.strategy : strategy;

    const awarded = roundHalfUp2(graded.awarded);
    score = score.plus(awarded);

    // Only a real answer row can carry a grade: `AnswerGrade.answerId` is a
    // foreign key, and § 6.7's `NO_ANSWER` is represented by the row's absence.
    if (!answer) continue;

    rows.push({
      answerId: answer.id,
      questionId: question.id,
      awardedPoints: awarded,
      maxPoints: toDecimal(question.points),
      gradingStrategy: graded.strategy,
      gradingEngineVersion: String(GRADING_ENGINE_VERSION),
      breakdown: graded.breakdown,
    });
  }

  return { rows, score, exhaustedQuestionIds, strategy };
}

/**
 * The score/max/percentage triple for a result row.
 *
 * § 6.7: `percentage = round(score / maxScore × 100, 2)`, and `0` when the
 * version is worth nothing.
 *
 * @param {InstanceType<typeof Decimal>} score
 * @param {InstanceType<typeof Decimal>} maxScore
 * @returns {InstanceType<typeof Decimal>}
 */
function percentageOf(score, maxScore) {
  if (maxScore.isZero()) return new Decimal(0);
  return roundHalfUp2(score.dividedBy(maxScore).times(100));
}

export class GradingService {
  /**
   * Grades a submitted attempt and persists the result atomically.
   *
   * ## Idempotency
   *
   * The CAS is `Attempt.revision`: the answer-saving path increments it on every
   * accepted write, so the value read here identifies the exact answer set that
   * was graded. The update is conditional on it, and a losing racer re-reads
   * instead of writing a second result. `AttemptResult.attemptId` is `@unique` and
   * `AnswerGrade.answerId` is `@unique`, so a duplicate insert cannot slip through
   * even if two requests reach the database at once.
   *
   * @param {object} params
   * @param {string} params.attemptId
   * @param {string} params.studentProfileId
   * @param {{ipAddress?: string, userAgent?: string}} [params.actor]
   * @returns {Promise<object>}
   */
  static async submitAndGrade({
    attemptId,
    studentProfileId,
    actor,
    coverStateLimit,
    now = new Date(),
    graceSeconds,
  } = {}) {
    const id = requireId(attemptId, 'attemptId');
    const owner = requireId(studentProfileId, 'studentProfileId');

    // BR-5.17, before the grading transaction opens: a submission past
    // `expiresAt + grace` is **not** accepted, but the attempt is still finalized
    // first so its saved answers are graded — and that finalization has to commit
    // on its own, because the 409 this method is about to raise would otherwise
    // roll it back.
    const preflight = await prisma.attempt.findUnique({
      where: { id },
      select: { studentProfileId: true, status: true, expiresAt: true },
    });

    if (!preflight || preflight.studentProfileId !== owner) {
      throw new NotFoundError('Attempt not found');
    }

    if (
      GRADABLE_STATUSES.includes(preflight.status) &&
      isPastDeadline({
        expiresAt: preflight.expiresAt,
        now,
        graceSeconds: graceSeconds ?? submitGraceSeconds(),
      })
    ) {
      // Commits its own transaction, then this refusal is raised. A concurrent
      // second caller finds the attempt already graded and does no work.
      await GradingService.finalizeExpiredAttempt({
        attemptId: id,
        studentProfileId: owner,
        now,
        actor,
        coverStateLimit,
        graceSeconds,
      });

      throw new ConflictError(
        'This attempt expired before it was submitted',
        'ATTEMPT_EXPIRED',
      );
    }

    const result = await prisma.$transaction(async (tx) => {
      const attempt = await loadAttemptForGrading(tx, id);

      // Another student's attempt and one that does not exist answer the same
      // 404 — the convention every academic module here follows.
      if (!attempt || attempt.studentProfileId !== owner) {
        throw new NotFoundError('Attempt not found');
      }

      if (FINALIZED_STATUSES.includes(attempt.status)) {
        const existing = await tx.attemptResult.findUnique({
          where: { attemptId: id },
        });

        if (existing) return { outcome: 'already', attempt, result: existing };

        // A graded attempt with no result row is a state this service cannot
        // repair; it never writes a second result over it.
        throw new ConflictError(
          'This attempt is already finalized',
          'ATTEMPT_ALREADY_FINALIZED',
        );
      }

      if (!GRADABLE_STATUSES.includes(attempt.status)) {
        throw new ConflictError(
          'This attempt can no longer be submitted',
          'ATTEMPT_NOT_SUBMITTABLE',
        );
      }

      // § 6.1: the snapshot must be a published version. Grading against a draft
      // would score content the student never saw.
      if (!attempt.assessmentVersion?.publishedAt) {
        throw new ConflictError(
          'This assessment version is not published',
          'ATTEMPT_VERSION_NOT_PUBLISHED',
        );
      }

      const graded = gradeAnswersForVersion(
        attempt.assessmentVersion,
        attempt.answers,
        { coverStateLimit },
      );

      if (graded.exhaustedQuestionIds.length > 0) {
        // Fail closed: the transaction is abandoned, so no grade row and no
        // result survive and the attempt stays submittable.
        throw new GradingUnavailableError(graded.exhaustedQuestionIds);
      }

      const maxScore = toDecimal(attempt.assessmentVersion.totalPoints);
      const score = roundHalfUp2(graded.score);

      // BR-6.4, checked before the write rather than after it.
      const summed = graded.rows.reduce(
        (total, row) => total.plus(row.awardedPoints),
        new Decimal(0),
      );

      if (!summed.equals(score)) {
        throw new Error(
          'Grading invariant violated: answer grades do not sum to the attempt score',
        );
      }

      if (score.greaterThan(maxScore) || score.isNegative()) {
        throw new Error(
          'Grading invariant violated: score outside [0, maxScore]',
        );
      }

      // `now` is the injected clock: `gradedAt`, `submittedAt` and
      // `computedAt` all describe one instant, and a test can move it.

      for (const row of graded.rows) {
        await tx.answerGrade.create({
          data: { ...row, attemptId: id, source: 'AUTO', gradedAt: now },
        });
      }

      const resultRow = await tx.attemptResult.create({
        data: {
          attemptId: id,
          studentProfileId: owner,
          assessmentVersionId: attempt.assessmentVersionId,
          score,
          maxScore,
          percentage: percentageOf(score, maxScore),
          gradingEngineVersion: String(GRADING_ENGINE_VERSION),
          computedAt: now,
          // NULL means hidden; releasing results is a separate decision
          // (§ 7 `publish-results`), so submission never publishes.
          publishedAt: null,
        },
      });

      const updated = await tx.attempt.updateMany({
        where: {
          id,
          revision: attempt.revision,
          status: { in: GRADABLE_STATUSES },
        },
        data: {
          status: 'GRADED',
          submittedAt: attempt.submittedAt ?? now,
          gradedAt: now,
        },
      });

      if (updated.count !== 1) {
        // A concurrent writer changed the attempt: abandon this result rather
        // than persist one computed from answers that may no longer be current.
        throw new ConflictError(
          'This attempt was submitted concurrently',
          'ATTEMPT_SUBMIT_RACE',
        );
      }

      return { outcome: 'graded', attempt, result: resultRow };
    });

    if (result.outcome === 'graded') {
      await AuditService.log({
        userId: actor?.userId,
        action: AuditAction.ATTEMPT_GRADED,
        ipAddress: actor?.ipAddress,
        userAgent: actor?.userAgent,
        details: {
          attemptId: id,
          score: result.result.score.toString(),
          gradingEngineVersion: GRADING_ENGINE_VERSION,
        },
      });
    }

    return result;
  }

  /**
   * Finalizes one overdue attempt **on demand** — BR-5.9, BR-5.17, and the § 5
   * state machine's `IN_PROGRESS → EXPIRED → GRADED`.
   *
   * ## Why on demand and not a sweeper
   *
   * BR-5.8's sweeper is **not implemented** (owner decision, 2026-12-03): nothing
   * runs on a schedule. An overdue attempt is finalized the first time anything
   * touches it — a save, a submission, or a read that asks — and until then it
   * simply sits `IN_PROGRESS`. That is why this method is idempotent and why it
   * takes the row lock: several callers can arrive at once, and exactly one may
   * do the work.
   *
   * ## How it stays single-winner
   *
   * Inside one transaction: `SELECT … FOR UPDATE` on the attempt row (the same
   * discipline `appeals.service.js` uses), then a re-read, then a compare-and-set
   * `IN_PROGRESS → EXPIRED` carrying the revision that was read. A losing racer
   * sees `count === 0` and re-reads instead of writing a second result, which is
   * also what stops an autosave interleaving: its own update is guarded on
   * `status = 'IN_PROGRESS'` **and** the revision, so whichever commits first
   * makes the other a no-op.
   *
   * ## What it writes
   *
   * The saved answers are graded exactly as a submission would grade them
   * (BR-5.17: *"after the on-demand finalization has graded the saved answers"*),
   * unanswered questions scoring `0` (BR-5.18) — then the attempt moves to
   * `GRADED`. `submittedAt` stays `NULL`, because the student never submitted:
   * that difference is the honest record of what happened. The result is created
   * **unpublished**, so nothing becomes visible to the student before the teacher
   * publishes (BR-7.3).
   *
   * ## Not due, and already done
   *
   * - status not `IN_PROGRESS` → `{ outcome: 'not-applicable' }`, no writes;
   * - still inside `expiresAt + grace` → `{ outcome: 'not-due' }`, no writes;
   * - attempt already graded → `{ outcome: 'already' }`, no writes, **no audit**.
   *
   * Only a call that actually finalized writes the audit row, and it is written
   * **after** the transaction resolves.
   *
   * @param {object} params
   * @param {string} params.attemptId
   * @param {string} params.studentProfileId the owner; a foreign attempt is a 404
   * @param {Date} [params.now] the server clock
   * @param {number} [params.graceSeconds] overrides the configured grace
   * @param {{userId?: string, ipAddress?: string, userAgent?: string}} [params.actor]
   * @returns {Promise<{outcome: string, result?: object}>}
   */
  static async finalizeExpiredAttempt({
    attemptId,
    studentProfileId,
    now = new Date(),
    graceSeconds,
    actor,
    coverStateLimit,
  } = {}) {
    const id = requireId(attemptId, 'attemptId');
    const owner = requireId(studentProfileId, 'studentProfileId');

    const outcome = await prisma.$transaction(async (tx) => {
      // Serialise against an autosave or a submit that is already in flight.
      await tx.$queryRaw`SELECT id FROM attempts WHERE id = ${id} FOR UPDATE`;

      const attempt = await loadAttemptForGrading(tx, id);

      if (!attempt || attempt.studentProfileId !== owner) {
        throw new NotFoundError('Attempt not found');
      }

      // Already graded: read the stored result and change nothing, so a repeat
      // finalization adds no revision and no audit row.
      if (FINALIZED_STATUSES.includes(attempt.status)) {
        const existing = await tx.attemptResult.findUnique({
          where: { attemptId: id },
        });

        return existing
          ? { outcome: 'already', result: existing }
          : { outcome: 'not-applicable' };
      }

      // `EXPIRED` alone is a transient state inside a transaction in this build,
      // so any other status is a state this method does not own.
      if (attempt.status !== 'IN_PROGRESS') {
        return { outcome: 'not-applicable' };
      }

      // The one deadline comparison, shared with autosave and submit.
      if (
        !isPastDeadline({
          expiresAt: attempt.expiresAt,
          now,
          graceSeconds: graceSeconds ?? submitGraceSeconds(),
        })
      ) {
        return { outcome: 'not-due' };
      }

      // CAS 1: only one caller may move this attempt out of `IN_PROGRESS`.
      const expired = await tx.attempt.updateMany({
        where: {
          id,
          revision: attempt.revision,
          status: 'IN_PROGRESS',
        },
        // Only the status moves. `lastSavedAt` is not read here and is therefore
        // not written: a field this service does not load must not be nulled out.
        data: { status: 'EXPIRED' },
      });

      if (expired.count !== 1) {
        // Another writer moved it: report the race rather than grade answers that
        // may no longer be the ones on the row.
        throw new ConflictError(
          'This attempt was finalized concurrently',
          'ATTEMPT_SUBMIT_RACE',
        );
      }

      if (!attempt.assessmentVersion?.publishedAt) {
        // Nothing may be graded against a draft (§ 6.1). The attempt stays
        // `EXPIRED`, which is the truthful state: its window closed and it could
        // not be scored.
        throw new ConflictError(
          'This assessment version is not published',
          'ATTEMPT_VERSION_NOT_PUBLISHED',
        );
      }

      const graded = gradeAnswersForVersion(
        attempt.assessmentVersion,
        attempt.answers,
        { coverStateLimit },
      );

      if (graded.exhaustedQuestionIds.length > 0) {
        // Fail closed, like the submit path: the transaction is abandoned, so the
        // attempt stays `IN_PROGRESS` and can be finalized again later.
        throw new GradingUnavailableError(graded.exhaustedQuestionIds);
      }

      const maxScore = toDecimal(attempt.assessmentVersion.totalPoints);
      const score = roundHalfUp2(graded.score);

      const summed = graded.rows.reduce(
        (total, row) => total.plus(row.awardedPoints),
        new Decimal(0),
      );

      if (!summed.equals(score)) {
        throw new Error(
          'Grading invariant violated: answer grades do not sum to the attempt score',
        );
      }

      if (score.greaterThan(maxScore) || score.isNegative()) {
        throw new Error(
          'Grading invariant violated: score outside [0, maxScore]',
        );
      }

      for (const row of graded.rows) {
        await tx.answerGrade.create({
          data: { ...row, attemptId: id, source: 'AUTO', gradedAt: now },
        });
      }

      const resultRow = await tx.attemptResult.create({
        data: {
          attemptId: id,
          studentProfileId: owner,
          assessmentVersionId: attempt.assessmentVersionId,
          score,
          maxScore,
          percentage: percentageOf(score, maxScore),
          gradingEngineVersion: String(GRADING_ENGINE_VERSION),
          computedAt: now,
          // Never published by finalization: releasing it is § 7's decision.
          publishedAt: null,
        },
      });

      // CAS 2: `EXPIRED → GRADED`, the transition the state machine documents.
      // `submittedAt` is deliberately left as it was (null), because the student
      // never submitted.
      const gradedRow = await tx.attempt.updateMany({
        where: { id, status: 'EXPIRED' },
        data: { status: 'GRADED', gradedAt: now },
      });

      if (gradedRow.count !== 1) {
        throw new ConflictError(
          'This attempt was finalized concurrently',
          'ATTEMPT_SUBMIT_RACE',
        );
      }

      return { outcome: 'finalized', result: resultRow };
    });

    // After the commit, and only when this call did the work: a repeat that found
    // the attempt already graded writes nothing.
    if (outcome.outcome === 'finalized') {
      await AuditService.log({
        userId: actor?.userId,
        action: AuditAction.ATTEMPT_GRADED,
        ipAddress: actor?.ipAddress,
        userAgent: actor?.userAgent,
        details: {
          attemptId: id,
          score: outcome.result.score.toString(),
          gradingEngineVersion: GRADING_ENGINE_VERSION,
          // The one key that separates "the student submitted" from "the window
          // closed and the saved answers were graded for them".
          finalized: true,
        },
      });
    }

    return outcome;
  }
}

/**
 * Raised when the engine could not decide an answer inside its node budget.
 *
 * Deliberately carries **no `details`**: `error.middleware.js` copies an
 * array-shaped `details` into the response body as `errors[]`, and which
 * questions were undecidable is diagnostic information that must not reach the
 * student (`api_contracts.md` § 6). The ids live on the instance so the caller
 * can log them server-side; nothing serializes them.
 *
 * The message says resubmission is *possible*, not guaranteed, and warns that
 * changing an answer can change the score — including lowering it.
 */
export class GradingUnavailableError extends ServiceUnavailableError {
  /**
   * @param {string[]} exhaustedQuestionIds server-side diagnostic only
   */
  constructor(exhaustedQuestionIds = []) {
    super(
      'Grading could not complete for this attempt. Nothing was scored and the attempt is unchanged; you may submit again, though success is not guaranteed, and changing an answer can change your score.',
      GRADING_UNAVAILABLE_CODE,
    );

    this.exhaustedQuestionIds = exhaustedQuestionIds;
  }
}
