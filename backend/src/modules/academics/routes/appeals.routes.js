import { Router } from 'express';

import {
  authenticate,
  authorize,
  requirePermission,
} from '../../../core/middlewares/auth.middleware.js';
import { validate } from '../../../core/middlewares/validate.middleware.js';
import { AppealsController } from '../controllers/appeals.controller.js';
import { appealWriteLimiter } from '../middlewares/appeal-write-limiter.middleware.js';
import { loadAttemptActor } from '../middlewares/attempt-identity.middleware.js';
import { loadStudentProfile } from '../middlewares/student-identity.middleware.js';
import {
  appealMessageSchema,
  appealParamsSchema,
  createAppealSchema,
  decideAppealSchema,
  listAppealsSchema,
  withdrawAppealSchema,
} from '../schemas/appeals.schemas.js';

/**
 * `/api/appeals` — `api_contracts.md` § 8, `business_rules.md` § 8.
 *
 * ## The chains
 *
 * - **create** is a student act: `authenticate` + `authorize('USER')` +
 *   `loadStudentProfile`, so the appeal is filed in the caller's own name and a
 *   caller without a `StudentProfile` is refused before the service.
 * - **reads** are shared. `loadAttemptActor` resolves whichever identity the
 *   caller has (`studentProfileId`, `teacherId`, or both for a dual-role account),
 *   and the service scopes the query by it. A student therefore cannot list or
 *   open another student's appeal, and a teacher only sees appeals on assessments
 *   they own — enforced in the `where`, not by a check afterwards.
 * - **decision** is the owning teacher's: `authorize('TEACHER')` +
 *   `requirePermission('assessments:write')`, the approved mapping for the
 *   assessment lifecycle (A-1-d, 2026-11-02). `grading:write` is named for the
 *   *override* endpoint in § 7, which does not exist yet, and requiring a
 *   permission that is not seeded would lock every teacher out of deciding an
 *   appeal; ownership of the assessment is the decisive gate and the service
 *   enforces it.
 *
 * ## Not mounted here
 *
 * `POST /:appealId/messages` and `POST /:appealId/withdraw` are documented but not
 * implemented in this slice. Nothing pretends they exist: an unhandled path
 * answers `404` from the app-level not-found handler.
 */

const router = Router();

router.post(
  '/',
  authenticate,
  authorize('USER'),
  // § 8/§ 11: ten writes per hour. Placed before loadStudentProfile so a
  // refused request costs no database work.
  appealWriteLimiter,
  loadStudentProfile,
  validate(createAppealSchema),
  AppealsController.createAppeal,
);

router.get(
  '/',
  authenticate,
  authorize('USER', 'TEACHER'),
  loadAttemptActor,
  validate(listAppealsSchema),
  AppealsController.listAppeals,
);

router.get(
  '/:appealId',
  authenticate,
  authorize('USER', 'TEACHER'),
  loadAttemptActor,
  validate(appealParamsSchema),
  AppealsController.getAppeal,
);

router.patch(
  '/:appealId',
  authenticate,
  authorize('TEACHER'),
  requirePermission('assessments:write'),
  validate(decideAppealSchema),
  AppealsController.decideAppeal,
);

// Adding a message to the thread — either side, while the appeal is open.
router.post(
  '/:appealId/messages',
  authenticate,
  authorize('USER', 'TEACHER'),
  // Same family budget as filing (§ 11), now keyed per authenticated account.
  appealWriteLimiter,
  loadAttemptActor,
  validate(appealMessageSchema),
  AppealsController.addMessage,
);

// Withdrawal — the student's own appeal, SUBMITTED only. A student act, so the
// student chain rather than the shared reader chain.
router.post(
  '/:appealId/withdraw',
  authenticate,
  authorize('USER'),
  appealWriteLimiter,
  loadStudentProfile,
  validate(withdrawAppealSchema),
  AppealsController.withdrawAppeal,
);

export default router;
