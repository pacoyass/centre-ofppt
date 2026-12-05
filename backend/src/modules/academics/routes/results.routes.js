import { Router } from 'express';

import {
  authenticate,
  authorize,
} from '../../../core/middlewares/auth.middleware.js';
import { validate } from '../../../core/middlewares/validate.middleware.js';
import { ResultsController } from '../controllers/results.controller.js';
import { loadStudentProfile } from '../middlewares/student-identity.middleware.js';
import {
  listResultsSchema,
  resultParamsSchema,
} from '../schemas/results.schemas.js';

/**
 * `/api/results` — the student's own published results
 * (`api_contracts.md` § 7 L1009-1042).
 *
 * ## The chain
 *
 * `authenticate` + `authorize('USER')` + `loadStudentProfile`, the same student
 * act chain as `/api/student/assessments`: the owner is the caller, resolved from
 * the session, and no request field can name a student.
 *
 * ## Publication is the gate, not this router
 *
 * `GET /api/results` filters on `publishedAt: { not: null }` **in the query**, so
 * an unpublished result is never loaded. `GET /api/results/:attemptId` refuses an
 * unpublished result with `403 RESULT_NOT_PUBLISHED` before the serializer sees a
 * single field. Neither read can leak a score by forgetting a conditional in a
 * component (BR-7.3).
 *
 * The teacher's view of the same data lives under `/api/assessments` (submissions
 * and the per-attempt review): it is the same information with a different owner,
 * a different permission and a different disclosure rule, so sharing one mount
 * would put two authorization models behind one path.
 */

const router = Router();

const readChain = [authenticate, authorize('USER'), loadStudentProfile];

router.get(
  '/',
  ...readChain,
  validate(listResultsSchema),
  ResultsController.listResults,
);

router.get(
  '/:attemptId',
  ...readChain,
  validate(resultParamsSchema),
  ResultsController.getResult,
);

export default router;
