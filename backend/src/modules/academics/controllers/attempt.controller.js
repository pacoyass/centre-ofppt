import { logger } from '../../../core/utils/logger.js';
import {
  toAttemptDetailDTO,
  toAttemptDTO,
  toSavedAnswersDTO,
  toSubmitResultDTO,
} from '../serializers/attempt.serializer.js';
import { AnswerService } from '../services/answer.service.js';
import { AttemptService } from '../services/attempt.service.js';
import {
  GRADING_UNAVAILABLE_CODE,
  GradingService,
} from '../services/grading.service.js';

/**
 * Attempt endpoints — `api_contracts.md` § 6.
 *
 * Thin on purpose, like the class and student controllers: identity comes from
 * the verified session, the service owns every rule, and the serializer shapes
 * the response. Nothing here reads an owner from the request, and no Prisma row
 * is ever returned directly.
 *
 * ## Where the caller comes from
 *
 * Neither endpoint reads an owner from the request. Each takes its identity from
 * a guard that derived it from the verified session, and the two guards differ
 * because the two endpoints accept different callers:
 *
 * - **start** reads `req.domain.student.id`, attached by `loadStudentProfile`.
 *   Starting is a student act, so a caller without a `StudentProfile` is refused
 *   there before this controller runs.
 * - **get** reads `req.domain.actor`, attached by `loadAttemptActor`. That guard
 *   also accepts a teacher — who has no `StudentProfile` by design — because
 *   `api_contracts.md` L914 opens the read to *"Owner (student) or owning
 *   teacher"*.
 *
 * Neither value is taken from `req.params`, `req.query` or `req.body`, so no
 * client-supplied identifier can address another student's attempt or another
 * teacher's assessment. The service re-checks whatever it is given and fails
 * loudly on a missing identifier, which is the same failure a miswired route
 * gets everywhere else here.
 *
 * ## The clock
 *
 * BR-5.3 puts `serverTime` on every attempt response, and the serializer derives
 * `remainingSeconds` from it (L914). Both endpoints therefore need a server-side
 * instant, and they get it from different places on purpose:
 *
 * - **start** uses the `serverTime` the service returned. That is the exact
 *   instant `startedAt` and `expiresAt` were computed from (BR-5.2), so the
 *   response describes one moment rather than two that differ by a round trip.
 * - **get** reads the clock here, because the service's signature for that read
 *   takes no `now` and this step must not change it.
 *
 * Neither value ever comes from the client.
 *
 * ## Status codes
 *
 * `POST /api/attempts` answers `201` when a row was created and `200` when an
 * existing attempt was returned — the `created` flag the service reports, which
 * is what `api_contracts.md` L900 documents. The distinction lives in the status
 * line, not in the body.
 *
 * ## Submission
 *
 * `POST /api/attempts/:attemptId/submit` is a student act like **start**, so it
 * reads `req.domain.student.id` from `loadStudentProfile` and never takes an
 * owner from the request. Everything it decides — whether the attempt is
 * gradable, what each answer scores, whether a result already exists — belongs to
 * `GradingService`. This handler supplies the identity, the actor and the
 * response shape, and nothing else: it never reads a score, a point value or an
 * answer out of the body.
 *
 * Two response rules live here rather than in the service:
 *
 * - **The score is withheld until the result is published (BR-7.3).** The
 *   serializer returns `result: null` while `publishedAt` is unset, which is every
 *   submission today. `api_contracts.md` § 6 shows the object anyway; the
 *   confirmed rule is what is implemented, and the deviation is recorded in
 *   `api_contracts.md` and `task.md` rather than silently.
 * - **`GRADING_UNAVAILABLE` is logged here, not in the service.** Which questions
 *   were undecidable is the one diagnostic the central handler cannot see — it
 *   logs the error itself, not the extra properties a subclass carries. The ids
 *   are emitted with the attempt id and the request id, then the error is passed
 *   on unchanged so the middleware still decides the status, code and envelope.
 *   Nothing else from the request is logged: no answer text, no selections, no
 *   score.
 *
 * ## Autosave
 *
 * `POST /api/attempts/:attemptId/answers` is the same student act as submit, so
 * it uses the same identity slot (`req.domain.student.id`) and the same rule
 * about what it reads: `baseRevision` and `answers` from the body, and nothing
 * else. `AnswerService` owns the question-membership checks, the per-type shape
 * rules, the idempotent upsert and the revision bump; this handler only forwards
 * the four fields through the serializer. No answer is echoed back and no
 * correctness is ever computed here (BR-5.15).
 */
export class AttemptController {
  /**
   * `POST /api/attempts` — start an attempt, or return the one that exists.
   *
   * The service is idempotent for every non-`VOID` attempt, so a repeat call is
   * a read of the student's own row rather than a conflict; the status code is
   * the only thing that differs between the two outcomes.
   */
  static async startAttempt(req, res, next) {
    try {
      const result = await AttemptService.startAttempt({
        studentProfileId: req.domain?.student?.id,
        assessmentVersionId: req.body?.assessmentVersionId,
        // `userId` is the authenticated account behind the student profile:
        // `AuditLog.userId` references `User`, and the service is never handed
        // that id otherwise.
        actor: {
          userId: req.user?.userId,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      });

      return res.status(result.created ? 201 : 200).json({
        status: 'success',
        data: {
          attempt: toAttemptDTO(result.attempt, {
            serverTime: result.serverTime,
          }),
        },
      });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `GET /api/attempts/:attemptId` — one attempt, for its student or its
   * teacher.
   *
   * The identities come from `req.domain.actor`, attached by `loadAttemptActor`
   * and derived from the verified session: `studentProfileId` for the student
   * who owns the row, `teacherId` for the teacher who owns the assessment. A
   * teacher needs no `StudentProfile`, which is why this route does not use
   * `loadStudentProfile`.
   *
   * The service makes ownership a predicate of the read, so a missing attempt, a
   * voided one and one belonging to somebody else all produce the same `404`
   * from the service and never reach this handler's serializer.
   */
  static async getAttempt(req, res, next) {
    try {
      const attempt = await AttemptService.getAttemptForActor({
        attemptId: req.params?.attemptId,
        studentProfileId: req.domain?.actor?.studentProfileId ?? null,
        teacherId: req.domain?.actor?.teacherId ?? null,
      });

      return res.json({
        status: 'success',
        data: {
          attempt: toAttemptDetailDTO(attempt, { serverTime: new Date() }),
        },
      });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `POST /api/attempts/:attemptId/submit` — grade the attempt and return its
   * submission state.
   *
   * The service is idempotent (BR-6.5/BR-5.16), so a repeat call answers `200`
   * with `alreadySubmitted: true` and writes nothing; the controller does not
   * distinguish the two paths beyond forwarding the flag.
   *
   * `confirm` in the body is validated by the schema and deliberately unused —
   * no rule attaches a behaviour to it (see `submitAttemptSchema`).
   */
  static async submitAttempt(req, res, next) {
    const attemptId = req.params?.attemptId;

    try {
      const outcome = await GradingService.submitAndGrade({
        attemptId,
        studentProfileId: req.domain?.student?.id,
        // Same actor triple the start path records: `AuditLog.userId`
        // references `User`, and the service is never handed that id otherwise.
        actor: {
          userId: req.user?.userId,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      });

      return res.json({
        status: 'success',
        data: toSubmitResultDTO(outcome),
      });
    } catch (error) {
      if (error?.code === GRADING_UNAVAILABLE_CODE) {
        logger.warn('Grading could not complete', {
          event: GRADING_UNAVAILABLE_CODE,
          attemptId,
          requestId: req.requestId ?? null,
          // Diagnostic only, and the one fact the central handler drops. Kept
          // off the response: `GradingUnavailableError` carries no `details`.
          exhaustedQuestionIds: error.exhaustedQuestionIds ?? [],
        });
      }

      return next(error);
    }
  }

  /**
   * `POST /api/attempts/:attemptId/answers` — save one autosave batch.
   *
   * The batch is atomic (BR-5.10), so a `400` means nothing was written and the
   * client may fix and resend the whole batch. The service never refuses on a
   * stale `baseRevision` — it reports `conflict: true` and stores the batch
   * anyway (BR-5.14) — so this handler has no branching beyond forwarding.
   */
  static async saveAnswers(req, res, next) {
    try {
      const outcome = await AnswerService.saveAnswers({
        attemptId: req.params?.attemptId,
        studentProfileId: req.domain?.student?.id,
        baseRevision: req.body?.baseRevision,
        answers: req.body?.answers,
      });

      return res.json({
        status: 'success',
        data: toSavedAnswersDTO(outcome),
      });
    } catch (error) {
      return next(error);
    }
  }
}
