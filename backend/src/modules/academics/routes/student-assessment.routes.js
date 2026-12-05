import { Router } from 'express';

import {
  authenticate,
  authorize,
} from '../../../core/middlewares/auth.middleware.js';
import { validate } from '../../../core/middlewares/validate.middleware.js';
import { StudentAssessmentController } from '../controllers/student-assessment.controller.js';
import { loadStudentProfile } from '../middlewares/student-identity.middleware.js';
import { studentAssessmentParamsSchema } from '../schemas/student-assessment.schemas.js';

/**
 * `/api/student/assessments` — the student's own discovery surface
 * (`api_contracts.md` § 6 L881-896).
 *
 * ## Why this is a separate router from `/api/students`
 *
 * `/api/students` is the **teacher's** student management: a teacher addresses a
 * `:studentProfileId` they own. This one has no target at all — the student is
 * the caller, and every query is scoped by the verified session. Sharing a
 * router would put two opposite authorization models behind one mount point.
 *
 * ## The chain
 *
 * `authenticate` + `authorize('USER')` + `loadStudentProfile`, exactly the
 * student act chain `POST /api/attempts` uses: a caller without a
 * `StudentProfile` is refused there, so the controller only ever receives a
 * resolved student. No `requirePermission`: the role catalogue defines no
 * `assessments:read` for students, and § 6 gates this surface by role plus
 * profile.
 *
 * ## Not set here
 *
 * CSRF and the global API budget are mounted application-wide in `index.js`, so
 * this router inherits both. No limiter of its own: both routes are reads, and
 * § 11 publishes no budget for them.
 */

const router = Router();

const readChain = [authenticate, authorize('USER'), loadStudentProfile];

router.get(
  '/assessments',
  ...readChain,
  StudentAssessmentController.listAssessments,
);

router.get(
  '/assessments/:versionId',
  ...readChain,
  validate(studentAssessmentParamsSchema),
  StudentAssessmentController.getAssessment,
);

export default router;
