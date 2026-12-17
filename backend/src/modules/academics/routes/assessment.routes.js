import { Router } from 'express';

import {
  authenticate,
  authorize,
  requirePermission,
} from '../../../core/middlewares/auth.middleware.js';
import { validate } from '../../../core/middlewares/validate.middleware.js';
import packetTracerVersionRoutes from '../../packet-tracer/routes/packet-tracer-version.routes.js';
import { AssessmentController } from '../controllers/assessment.controller.js';
import { ResultsController } from '../controllers/results.controller.js';
import {
  assessmentParamsSchema,
  createAssessmentSchema,
  listAssessmentsSchema,
  updateAssessmentSchema,
} from '../schemas/assessment.schemas.js';
import {
  listSubmissionsSchema,
  publishResultsParamsSchema,
  submissionParamsSchema,
} from '../schemas/results.schemas.js';
import questionRoutes from './question.routes.js';

/**
 * `/api/assessments` — `api_contracts.md` § 3 (Assessments).
 *
 * ## The chain
 *
 * Every route runs the same three stages, in the same order as the class and
 * student modules: `authenticate` proves the session, `authorize('TEACHER')`
 * proves the capability, and `requirePermission` proves the granular grant the
 * role catalogue already carries (`assessments:read` / `assessments:write`).
 *
 * ## Ownership
 *
 * No route takes an owner. `AssessmentService` resolves every assessment
 * through `{ id, teacherId }`, so another teacher's row matches nothing and
 * answers the same `404` as a missing one.
 *
 * ## Not offered
 *
 * There is no `DELETE`. An assessment is archived, never deleted: attempts,
 * results and grade history all reference it, and BR-1.8 forbids hard deletion
 * of academic records.
 *
 * Questions, publishing-to-students, grading and appeals are separate surfaces.
 * This module owns the assessment record and its lifecycle only.
 */

const router = Router();

/** Read chain — `assessments:read`. */
const readChain = [
  authenticate,
  authorize('TEACHER'),
  requirePermission('assessments:read'),
];

/** Write chain — `assessments:write`. */
const writeChain = [
  authenticate,
  authorize('TEACHER'),
  requirePermission('assessments:write'),
];

router.get(
  '/',
  readChain,
  validate(listAssessmentsSchema),
  AssessmentController.listAssessments,
);

router.post(
  '/',
  writeChain,
  validate(createAssessmentSchema),
  AssessmentController.createAssessment,
);

router.get(
  '/:assessmentId',
  readChain,
  validate(assessmentParamsSchema),
  AssessmentController.getAssessment,
);

router.patch(
  '/:assessmentId',
  writeChain,
  validate(updateAssessmentSchema),
  AssessmentController.updateAssessment,
);

router.post(
  '/:assessmentId/publish',
  writeChain,
  validate(assessmentParamsSchema),
  AssessmentController.publishAssessment,
);

router.post(
  '/:assessmentId/close',
  writeChain,
  validate(assessmentParamsSchema),
  AssessmentController.closeAssessment,
);

router.post(
  '/:assessmentId/archive',
  writeChain,
  validate(assessmentParamsSchema),
  AssessmentController.archiveAssessment,
);

/**
 * Permanent removal, and the only destructive verb on this resource.
 *
 * `writeChain` rather than a new grant: the permission model has
 * `assessments:read` and `assessments:write` and nothing narrower, and adding a
 * third would widen the catalogue for one operation. Ownership is enforced in
 * the service — another teacher's assessment answers the same `404` a missing
 * one does — so the route does not need to know who owns what.
 *
 * The service refuses with `409 ASSESSMENT_HAS_HISTORY` when a student has
 * attempted any version. That check is a report of what the foreign keys already
 * enforce, not a substitute for them.
 */
router.delete(
  '/:assessmentId',
  writeChain,
  validate(assessmentParamsSchema),
  AssessmentController.deleteAssessment,
);

/**
 * Results review and publication — `api_contracts.md` § 7.
 *
 * Both reads are `assessments:read` (reviewing is part of reading an
 * assessment); publication is `assessments:write`, the approved mapping for
 * `publish-results` (A-1-d, 2026-11-02). Ownership is a predicate inside
 * `ResultsService`, so another teacher's assessment answers the same `404` a
 * missing one does.
 *
 * Publication takes no body: it publishes what is stored, and the response
 * reports how many results became visible.
 */
router.get(
  '/:assessmentId/submissions',
  readChain,
  validate(listSubmissionsSchema),
  ResultsController.listSubmissions,
);

router.get(
  '/:assessmentId/attempts/:attemptId',
  readChain,
  validate(submissionParamsSchema),
  ResultsController.getSubmission,
);

router.post(
  '/:assessmentId/versions/:versionId/publish-results',
  writeChain,
  validate(publishResultsParamsSchema),
  ResultsController.publishResults,
);

/**
 * Draft content. `mergeParams` inside the sub-router carries `:assessmentId`
 * down, so questions are addressed by the assessment they belong to.
 */
router.use('/:assessmentId/draft/questions', questionRoutes);

/**
 * The practical Packet Tracer part of one version — `architecture § 25`.
 *
 * Nested here, beside `publish-results`, because a test validates a *version*:
 * the published version is immutable and cannot be tested at all, so addressing
 * the version explicitly is what makes "publish only what was tested" structural
 * rather than a rule the service has to remember. `mergeParams` inside that
 * sub-router carries both ids down.
 */
router.use(
  '/:assessmentId/versions/:versionId/packet-tracer',
  packetTracerVersionRoutes,
);

router.post(
  '/:assessmentId/restore',
  writeChain,
  validate(assessmentParamsSchema),
  AssessmentController.restoreAssessment,
);

export default router;
