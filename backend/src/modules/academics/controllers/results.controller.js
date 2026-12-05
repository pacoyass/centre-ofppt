import {
  toPublishResultsDTO,
  toStudentResultDTO,
  toStudentResultListDTO,
  toSubmissionDetailDTO,
  toSubmissionListDTO,
} from '../serializers/results.serializer.js';
import { ResultsService } from '../services/results.service.js';

/**
 * Results — `api_contracts.md` § 7.
 *
 * Thin, like every other controller here: the teacher comes from `req.user`
 * (populated by `authenticate`) and the student from `req.domain.student`
 * (populated by `loadStudentProfile`), the service owns ownership and every rule,
 * and the serializer shapes the response. Nothing reads an owner from the request
 * and no Prisma row is returned directly.
 *
 * ## Query values are re-read, not taken from `validate`
 *
 * `validate()` does not write a parsed query back to the request (Express 5 query
 * accessors are getters), so the schema validates and this layer coerces. A value
 * that survived validation as an integer arrives as a string; anything else is
 * dropped rather than passed through as `NaN`.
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

export class ResultsController {
  /** `GET /api/assessments/:assessmentId/submissions` — teacher review list. */
  static async listSubmissions(req, res, next) {
    try {
      const page = await ResultsService.listSubmissions({
        teacherId: req.user?.userId,
        assessmentId: req.params?.assessmentId,
        options: {
          status: toOptionalText(req.query?.status),
          classGroupId: toOptionalText(req.query?.classGroupId),
          search: toOptionalText(req.query?.search),
          page: toPositiveInteger(req.query?.page),
          limit: toPositiveInteger(req.query?.limit),
        },
      });

      return res.json({ status: 'success', data: toSubmissionListDTO(page) });
    } catch (error) {
      return next(error);
    }
  }

  /** `GET /api/assessments/:assessmentId/attempts/:attemptId` — teacher review. */
  static async getSubmission(req, res, next) {
    try {
      const review = await ResultsService.getSubmissionForTeacher({
        teacherId: req.user?.userId,
        assessmentId: req.params?.assessmentId,
        attemptId: req.params?.attemptId,
      });

      return res.json({
        status: 'success',
        data: { submission: toSubmissionDetailDTO(review) },
      });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `POST /api/assessments/:assessmentId/versions/:versionId/publish-results`.
   *
   * No body by contract. The response says how many results became visible and
   * how many were left alone, which is what makes a repeat call legible rather
   * than an error.
   */
  static async publishResults(req, res, next) {
    try {
      const outcome = await ResultsService.publishResults({
        teacherId: req.user?.userId,
        assessmentId: req.params?.assessmentId,
        versionId: req.params?.versionId,
        actor: {
          userId: req.user?.userId,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      });

      return res.json({
        status: 'success',
        data: toPublishResultsDTO(outcome),
      });
    } catch (error) {
      return next(error);
    }
  }

  /** `GET /api/results` — the student's own published results. */
  static async listResults(req, res, next) {
    try {
      const page = await ResultsService.listResultsForStudent({
        studentProfileId: req.domain?.student?.id,
        options: {
          page: toPositiveInteger(req.query?.page),
          limit: toPositiveInteger(req.query?.limit),
        },
      });

      return res.json({
        status: 'success',
        data: toStudentResultListDTO(page),
      });
    } catch (error) {
      return next(error);
    }
  }

  /** `GET /api/results/:attemptId` — one published result for its student. */
  static async getResult(req, res, next) {
    try {
      const result = await ResultsService.getResultForStudent({
        studentProfileId: req.domain?.student?.id,
        attemptId: req.params?.attemptId,
      });

      return res.json({
        status: 'success',
        data: { result: toStudentResultDTO(result) },
      });
    } catch (error) {
      return next(error);
    }
  }
}
