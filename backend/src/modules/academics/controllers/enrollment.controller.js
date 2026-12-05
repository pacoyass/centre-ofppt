import { UnauthorizedError } from '../../../core/errors/errors.js';
import { toEnrollmentSummaryDTO } from '../serializers/student.serializer.js';
import { EnrollmentService } from '../services/enrollment.service.js';

/**
 * Enrollment endpoints — `api_contracts.md` § 3.
 *
 * The controller stays thin on purpose: identity comes from the verified
 * session, the ownership-proven class comes from `loadOwnedClass`, the service
 * owns every rule, and the response is shaped by the existing enrollment
 * serializer — an allow-list, so no credential or internal field can reach the
 * payload.
 */
export class EnrollmentController {
  /**
   * `POST /api/classes/:classId/enrollments` — enroll an existing student.
   *
   * `api_contracts.md`:149 documents the error codes but no success body, so the
   * response mirrors `POST /api/classes`: `201` with the created resource under
   * a singular key.
   */
  static async createEnrollment(req, res, next) {
    try {
      const teacherId = EnrollmentController.requireTeacherId(req);

      const enrollment = await EnrollmentService.createEnrollment({
        teacherId,
        classGroup: req.domain?.classGroup,
        data: req.body,
        actor: { ipAddress: req.ip, userAgent: req.get('user-agent') },
      });

      return res.status(201).json({
        status: 'success',
        data: { enrollment: toEnrollmentSummaryDTO(enrollment) },
      });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `PATCH /api/enrollments/:enrollmentId` — withdraw, complete or reactivate
   * (BR-2.3).
   *
   * `api_contracts.md`:152 documents no success body either, so this answers
   * `200` with the same enrollment representation the create endpoint returns —
   * one shape for the resource, whichever verb produced it.
   */
  static async updateEnrollmentStatus(req, res, next) {
    try {
      const teacherId = EnrollmentController.requireTeacherId(req);

      const enrollment = await EnrollmentService.updateEnrollmentStatus({
        teacherId,
        enrollment: req.domain?.enrollment,
        data: req.body,
        actor: { ipAddress: req.ip, userAgent: req.get('user-agent') },
      });

      return res.json({
        status: 'success',
        data: { enrollment: toEnrollmentSummaryDTO(enrollment) },
      });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * Resolves the acting teacher from the verified session.
   *
   * Mirrors `ClassController.requireTeacherId` and
   * `StudentController.requireTeacherId` so a request that reached the handler
   * without `authenticate` fails the same way it does for classes.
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
