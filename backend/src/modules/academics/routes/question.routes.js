import { Router } from 'express';

import {
  authenticate,
  authorize,
  requirePermission,
} from '../../../core/middlewares/auth.middleware.js';
import { validate } from '../../../core/middlewares/validate.middleware.js';
import { QuestionController } from '../controllers/question.controller.js';
import {
  createQuestionSchema,
  draftParamsSchema,
  questionParamsSchema,
  updateQuestionSchema,
} from '../schemas/question.schemas.js';

/**
 * `/api/assessments/:assessmentId/draft/questions` — the draft's content.
 *
 * `mergeParams` is required: the assessment id belongs to the parent router, and
 * without it `req.params.assessmentId` would be undefined here and every
 * ownership check would silently match nothing.
 *
 * The chains match the assessment module: read needs `assessments:read`, every
 * write needs `assessments:write`.
 *
 * ## Draft only
 *
 * `POST`, `PATCH` and `DELETE` resolve the version through `loadDraftVersion`,
 * which refuses a published assessment (BR-4.10). `GET` is allowed on a
 * published assessment — a teacher must be able to read what they published.
 */

const router = Router({ mergeParams: true });

const readChain = [
  authenticate,
  authorize('TEACHER'),
  requirePermission('assessments:read'),
];

const writeChain = [
  authenticate,
  authorize('TEACHER'),
  requirePermission('assessments:write'),
];

router.get(
  '/',
  readChain,
  validate(draftParamsSchema),
  QuestionController.listQuestions,
);

router.post(
  '/',
  writeChain,
  validate(createQuestionSchema),
  QuestionController.createQuestion,
);

router.patch(
  '/:questionId',
  writeChain,
  validate(updateQuestionSchema),
  QuestionController.updateQuestion,
);

router.delete(
  '/:questionId',
  writeChain,
  validate(questionParamsSchema),
  QuestionController.deleteQuestion,
);

export default router;
