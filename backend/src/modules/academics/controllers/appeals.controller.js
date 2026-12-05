import {
  toAppealDecisionDTO,
  toAppealDTO,
  toAppealListDTO,
} from '../serializers/appeals.serializer.js';
import { AppealsService } from '../services/appeals.service.js';

/**
 * Appeals — `api_contracts.md` § 8.
 *
 * Thin: the student comes from `req.domain.student` (create) or from
 * `req.domain.actor` (reads, which both roles share), the teacher from
 * `req.user.userId`, and `AppealsService` owns the window, the duplicates, the
 * state machine and the score change. Nothing here decides who may see an appeal:
 * the service's queries are scoped by the caller's identity.
 *
 * ## Why reads share one handler pair
 *
 * `GET /api/appeals` and `GET /api/appeals/:appealId` are open to both roles, and
 * `loadAttemptActor` resolves whichever identity the caller actually has. The
 * service then scopes the query: a student by `studentProfileId`, a teacher by
 * the assessment's `teacherId`. A single pair of handlers is what keeps the two
 * rules in one place instead of two that drift.
 */

/**
 * @param {unknown} value
 * @returns {number|undefined}
 */
function toPositiveInteger(value) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

/**
 * @param {unknown} value
 * @returns {string|undefined}
 */
function toOptionalText(value) {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : undefined;
}

export class AppealsController {
  /** `POST /api/appeals` — a student files an appeal. */
  static async createAppeal(req, res, next) {
    try {
      const appeal = await AppealsService.createAppeal({
        studentProfileId: req.domain?.student?.id,
        attemptId: req.body?.attemptId,
        scope: req.body?.scope,
        answerId: req.body?.answerId ?? null,
        message: req.body?.message,
        actor: {
          userId: req.user?.userId,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      });

      return res.status(201).json({
        status: 'success',
        data: { appeal: toAppealDTO(appeal) },
      });
    } catch (error) {
      return next(error);
    }
  }

  /** `GET /api/appeals` — role-scoped list. */
  static async listAppeals(req, res, next) {
    try {
      const page = await AppealsService.listAppeals({
        actor: {
          studentProfileId: req.domain?.actor?.studentProfileId ?? null,
          teacherId: req.domain?.actor?.teacherId ?? null,
        },
        options: {
          status: toOptionalText(req.query?.status),
          scope: toOptionalText(req.query?.scope),
          assessmentId: toOptionalText(req.query?.assessmentId),
          page: toPositiveInteger(req.query?.page),
          limit: toPositiveInteger(req.query?.limit),
        },
      });

      return res.json({ status: 'success', data: toAppealListDTO(page) });
    } catch (error) {
      return next(error);
    }
  }

  /** `GET /api/appeals/:appealId` — one appeal, its thread and allowed actions. */
  static async getAppeal(req, res, next) {
    try {
      const outcome = await AppealsService.getAppeal({
        actor: {
          studentProfileId: req.domain?.actor?.studentProfileId ?? null,
          teacherId: req.domain?.actor?.teacherId ?? null,
        },
        appealId: req.params?.appealId,
      });

      return res.json({
        status: 'success',
        data: toAppealDTO(outcome.appeal, outcome.actions),
      });
    } catch (error) {
      return next(error);
    }
  }

  /** `PATCH /api/appeals/:appealId` — the owning teacher's decision. */
  static async decideAppeal(req, res, next) {
    try {
      const outcome = await AppealsService.decideAppeal({
        teacherId: req.user?.userId,
        appealId: req.params?.appealId,
        status: req.body?.status,
        decisionMessage: req.body?.decisionMessage,
        adjustments: req.body?.adjustments ?? [],
        actor: {
          userId: req.user?.userId,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      });

      return res.json({
        status: 'success',
        data: toAppealDecisionDTO(outcome),
      });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `POST /api/appeals/:appealId/messages` — add one message to the thread.
   *
   * The author's identity and side come from the session: `req.domain.actor`
   * holds the student profile and/or the teacher, and `req.user.userId` is the
   * `User` the message row references. **Nothing in the body names an author**,
   * and the schema's `strictObject` refuses an attempt to.
   */
  static async addMessage(req, res, next) {
    try {
      const message = await AppealsService.addMessage({
        actor: {
          studentProfileId: req.domain?.actor?.studentProfileId ?? null,
          teacherId: req.domain?.actor?.teacherId ?? null,
          userId: req.user?.userId,
        },
        appealId: req.params?.appealId,
        body: req.body?.body,
        visibility: req.body?.visibility ?? 'STUDENT_VISIBLE',
      });

      return res.status(201).json({
        status: 'success',
        data: { message },
      });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `POST /api/appeals/:appealId/withdraw` — the student takes the appeal back.
   *
   * A student act, like filing: the profile comes from `req.domain.student`, so
   * a caller can only withdraw their own appeal. A teacher reaching this path is
   * refused by the route's `authorize('USER')`.
   */
  static async withdrawAppeal(req, res, next) {
    try {
      const appeal = await AppealsService.withdrawAppeal({
        studentProfileId: req.domain?.student?.id,
        appealId: req.params?.appealId,
        actor: {
          userId: req.user?.userId,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      });

      return res.json({
        status: 'success',
        data: toAppealDTO(appeal, { canDecide: false, canWithdraw: false }),
      });
    } catch (error) {
      return next(error);
    }
  }
}
