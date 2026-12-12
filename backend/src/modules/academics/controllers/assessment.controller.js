import { UnauthorizedError } from '../../../core/errors/errors.js';
import { parseAssessmentListQuery } from '../schemas/assessment.schemas.js';
import {
  toAssessmentDTO,
  toAssessmentListDTO,
} from '../serializers/assessment.serializer.js';
import { AssessmentService } from '../services/assessment.service.js';

/**
 * Assessment endpoints — `api_contracts.md` § 3.
 *
 * Thin on purpose, like the class and student controllers: identity comes from
 * the verified session, the service owns every rule, and the serializer shapes
 * the response. Nothing here reads an owner from the request.
 */
export class AssessmentController {
  /**
   * `GET /api/assessments` — the teacher's own assessments.
   */
  static async listAssessments(req, res, next) {
    try {
      const teacherId = AssessmentController.requireTeacherId(req);
      // `validate()` cannot write `req.query` back, so the controller re-parses
      // through the same envelope and fails through the same factory.
      const options = parseAssessmentListQuery(req.query);

      const page = await AssessmentService.listAssessments({
        teacherId,
        options,
      });

      return res.json({ status: 'success', data: toAssessmentListDTO(page) });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `POST /api/assessments` — create the assessment and its first version.
   */
  static async createAssessment(req, res, next) {
    try {
      const teacherId = AssessmentController.requireTeacherId(req);

      const assessment = await AssessmentService.createAssessment({
        teacherId,
        data: req.body,
        actor: {
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      });

      return res
        .status(201)
        .json({ status: 'success', data: toAssessmentDTO(assessment) });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `GET /api/assessments/:assessmentId`.
   */
  static async getAssessment(req, res, next) {
    try {
      const teacherId = AssessmentController.requireTeacherId(req);

      const assessment = await AssessmentService.getAssessment({
        teacherId,
        assessmentId: req.params.assessmentId,
      });

      return res.json({ status: 'success', data: toAssessmentDTO(assessment) });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `PATCH /api/assessments/:assessmentId` — correct a draft.
   */
  static async updateAssessment(req, res, next) {
    try {
      const teacherId = AssessmentController.requireTeacherId(req);

      const assessment = await AssessmentService.updateAssessment({
        teacherId,
        assessmentId: req.params.assessmentId,
        data: req.body,
        actor: {
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      });

      return res.json({ status: 'success', data: toAssessmentDTO(assessment) });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `POST /api/assessments/:assessmentId/publish`.
   */
  static async publishAssessment(req, res, next) {
    try {
      const teacherId = AssessmentController.requireTeacherId(req);

      const assessment = await AssessmentService.publishAssessment({
        teacherId,
        assessmentId: req.params.assessmentId,
        actor: {
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      });

      return res.json({ status: 'success', data: toAssessmentDTO(assessment) });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `POST /api/assessments/:assessmentId/close`.
   *
   * Answers the same envelope as the other lifecycle transitions, so a caller
   * sees one shape for publish/close/archive/restore. `closedAt` is deliberately
   * **not** in the response: no contract documents it as a public field, and the
   * serializer is an allow-list.
   */
  static async closeAssessment(req, res, next) {
    try {
      const teacherId = AssessmentController.requireTeacherId(req);

      const assessment = await AssessmentService.closeAssessment({
        teacherId,
        assessmentId: req.params.assessmentId,
        actor: {
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      });

      return res.json({ status: 'success', data: toAssessmentDTO(assessment) });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `POST /api/assessments/:assessmentId/archive`.
   */
  static async archiveAssessment(req, res, next) {
    try {
      const teacherId = AssessmentController.requireTeacherId(req);

      const assessment = await AssessmentService.archiveAssessment({
        teacherId,
        assessmentId: req.params.assessmentId,
        actor: {
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      });

      return res.json({ status: 'success', data: toAssessmentDTO(assessment) });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `DELETE /api/assessments/:assessmentId`.
   *
   * Answers `200` with what was removed rather than the conventional `204`,
   * because the teacher's list is refreshed from this response and the title it
   * carries is what the confirmation names. A `204` would leave the client
   * re-reading a collection to learn what it already knew.
   */
  static async deleteAssessment(req, res, next) {
    try {
      const teacherId = AssessmentController.requireTeacherId(req);

      const removed = await AssessmentService.deleteAssessment({
        teacherId,
        assessmentId: req.params.assessmentId,
        actor: {
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      });

      return res.json({ status: 'success', data: removed });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `POST /api/assessments/:assessmentId/restore`.
   */
  static async restoreAssessment(req, res, next) {
    try {
      const teacherId = AssessmentController.requireTeacherId(req);

      const assessment = await AssessmentService.restoreAssessment({
        teacherId,
        assessmentId: req.params.assessmentId,
        actor: {
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      });

      return res.json({ status: 'success', data: toAssessmentDTO(assessment) });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * Resolves the acting teacher from the verified session.
   *
   * Mirrors `ClassController.requireTeacherId` so a request that reached the
   * handler without `authenticate` fails the same way it does for classes.
   */
  static requireTeacherId(req) {
    if (!req.user?.userId) {
      throw new UnauthorizedError(
        'An authenticated teacher is required',
        'AUTH_MISSING',
      );
    }
    return req.user.userId;
  }
}
