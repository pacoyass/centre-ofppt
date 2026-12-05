import { Router } from 'express';
import {
  authenticate,
  authorize,
  requirePermission,
} from '../../../core/middlewares/auth.middleware.js';
import { validate } from '../../../core/middlewares/validate.middleware.js';
import { EnrollmentController } from '../controllers/enrollment.controller.js';
import { loadOwnedEnrollment } from '../middlewares/ownership.middleware.js';
import { updateEnrollmentStatusSchema } from '../schemas/enrollment.schemas.js';

/**
 * Enrollment routes — `api_contracts.md` § 3, mounted at `/api/enrollments`.
 *
 * `api_contracts.md`:38 requires "own classes: write" for `/api/enrollments*`,
 * so the chain is `enrollments:write`, and ownership is proven by
 * `loadOwnedEnrollment` along `Enrollment → ClassGroup.teacherId` (`DEC-1`: an
 * enrollment has no owner column of its own).
 *
 * `POST /api/classes/:classId/enrollments` stays in `class.routes.js` because
 * its path is addressed under a class; this router owns the enrollments that are
 * addressed by their own id.
 *
 * The remaining § 3 endpoints (`GET`/`PATCH /api/students/:studentProfileId`)
 * are separate deliverables and are deliberately absent rather than stubbed, so
 * an unimplemented path answers `404` instead of pretending to work.
 */
const router = Router();

const writeChain = [
  authenticate,
  authorize('TEACHER'),
  requirePermission('enrollments:write'),
];

/**
 * `api_contracts.md`:151 — withdraw, complete or reactivate an enrollment.
 *
 * BR-2.3 is the only rule defining these states; the transition graph lives in
 * `EnrollmentService` rather than here, so the route only decides who may ask.
 */
router.patch(
  '/:enrollmentId',
  writeChain,
  validate(updateEnrollmentStatusSchema),
  loadOwnedEnrollment,
  EnrollmentController.updateEnrollmentStatus,
);

export default router;
