import { UnauthorizedError } from '../../../core/errors/errors.js';
import {
  toQuestionDTO,
  toQuestionListDTO,
} from '../serializers/question.serializer.js';
import { QuestionService } from '../services/question.service.js';

/**
 * Draft-question endpoints — `api_contracts.md` § 3.
 *
 * Mounted under `/:assessmentId/draft/questions` with `mergeParams`, so the
 * assessment id reaches this controller as `req.params.assessmentId` and the
 * service can prove ownership once for every handler.
 *
 * Identity comes from the verified session; nothing reads an owner from the
 * request.
 */
export class QuestionController {
  /**
   * `GET /api/assessments/:assessmentId/draft/questions`.
   */
  static async listQuestions(req, res, next) {
    try {
      const teacherId = QuestionController.requireTeacherId(req);

      const questions = await QuestionService.listQuestions({
        teacherId,
        assessmentId: req.params.assessmentId,
      });

      return res.json({
        status: 'success',
        data: { items: toQuestionListDTO(questions) },
      });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `POST /api/assessments/:assessmentId/draft/questions`.
   */
  static async createQuestion(req, res, next) {
    try {
      const teacherId = QuestionController.requireTeacherId(req);

      const question = await QuestionService.createQuestion({
        teacherId,
        assessmentId: req.params.assessmentId,
        data: req.body,
        actor: {
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      });

      return res
        .status(201)
        .json({ status: 'success', data: toQuestionDTO(question) });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `PATCH /api/assessments/:assessmentId/draft/questions/:questionId`.
   */
  static async updateQuestion(req, res, next) {
    try {
      const teacherId = QuestionController.requireTeacherId(req);

      const question = await QuestionService.updateQuestion({
        teacherId,
        assessmentId: req.params.assessmentId,
        questionId: req.params.questionId,
        data: req.body,
        actor: {
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      });

      return res.json({ status: 'success', data: toQuestionDTO(question) });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `DELETE /api/assessments/:assessmentId/draft/questions/:questionId`.
   */
  static async deleteQuestion(req, res, next) {
    try {
      const teacherId = QuestionController.requireTeacherId(req);

      await QuestionService.deleteQuestion({
        teacherId,
        assessmentId: req.params.assessmentId,
        questionId: req.params.questionId,
        actor: {
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      });

      return res.json({ status: 'success', message: 'Question deleted' });
    } catch (error) {
      return next(error);
    }
  }

  /** Mirrors `AssessmentController.requireTeacherId`. */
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
