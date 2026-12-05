import {
  toStudentAssessmentContentDTO,
  toStudentAssessmentListDTO,
} from '../serializers/student-assessment.serializer.js';
import { StudentAssessmentService } from '../services/student-assessment.service.js';

/**
 * Student assessment discovery — `api_contracts.md` § 6 L881-896.
 *
 * Thin, like the other controllers: identity comes from `req.domain.student`
 * (attached by `loadStudentProfile`), the service owns every rule, and the
 * serializer shapes the response. Nothing here reads an owner from the request,
 * and no Prisma row is returned directly.
 *
 * Both reads are safe to repeat: they write nothing, and `no-store` is the DAL's
 * default on the client side. The clock is read once per request and passed to
 * the service, so every deadline in one response describes one instant.
 */
export class StudentAssessmentController {
  /**
   * `GET /api/student/assessments` — what this student may act on.
   */
  static async listAssessments(req, res, next) {
    try {
      const outcome = await StudentAssessmentService.listAvailableAssessments({
        studentProfileId: req.domain?.student?.id,
        now: new Date(),
      });

      return res.json({
        status: 'success',
        data: toStudentAssessmentListDTO(outcome),
      });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `GET /api/student/assessments/:versionId` — the content of one version.
   */
  static async getAssessment(req, res, next) {
    try {
      const content =
        await StudentAssessmentService.getAssessmentContentForStudent({
          studentProfileId: req.domain?.student?.id,
          versionId: req.params?.versionId,
          now: new Date(),
        });

      return res.json({
        status: 'success',
        data: toStudentAssessmentContentDTO(content),
      });
    } catch (error) {
      return next(error);
    }
  }
}
