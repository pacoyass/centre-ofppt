import { Router } from 'express';

import {
  authenticate,
  authorize,
} from '../../../core/middlewares/auth.middleware.js';
import { validate } from '../../../core/middlewares/validate.middleware.js';
import { AttemptController } from '../controllers/attempt.controller.js';
import { loadAttemptActor } from '../middlewares/attempt-identity.middleware.js';
import { attemptStartLimiter } from '../middlewares/attempt-start-limiter.middleware.js';
import { autosaveLimiter } from '../middlewares/autosave-limiter.middleware.js';
import { loadStudentProfile } from '../middlewares/student-identity.middleware.js';
import { saveAnswersSchema } from '../schemas/answer.schemas.js';
import {
  attemptParamsSchema,
  createAttemptSchema,
  submitAttemptSchema,
} from '../schemas/attempt.schemas.js';

/**
 * `/api/attempts` — `api_contracts.md` § 6 (Student-side attempts).
 *
 * ## The chains, and why they differ
 *
 * `POST /` starts an attempt in the caller's own name. It is a **student** act,
 * so it admits `USER` only and resolves the caller with `loadStudentProfile`:
 * a caller without a `StudentProfile` is refused there, before the service is
 * reached. `POST /:attemptId/submit` is the same kind of act — the student
 * handing in their own work — so it uses the same chain.
 *
 * `GET /:attemptId` is open to the student who owns the attempt **or** the
 * teacher who owns its assessment (`api_contracts.md` L914). That is why it uses
 * `loadAttemptActor` instead — a teacher has no `StudentProfile` by design, and
 * identity there must resolve to whichever of the two the caller actually is.
 * The ownership proof itself is a predicate inside the service, so neither
 * guard decides access on its own.
 *
 * ## Why the limiter precedes `loadStudentProfile`
 *
 * It is ordered straight after `authorize` and **before** any database work.
 * The limiter keys on `req.user.userId`, which `authenticate` has already put on
 * the request, so a request over its budget is refused without paying for the
 * profile lookup. Placing it after the guard would make every refused request
 * cost a query it does not need.
 *
 * ## Authorization elsewhere
 *
 * There is no `requirePermission` on either route, and that is deliberate: the
 * role catalogue defines no `attempts:*` permission. The contract gates this
 * surface by role plus `StudentProfile` (`api_contracts.md` § 6 L882), which is
 * what the chains express.
 *
 * ## Not set here
 *
 * CSRF and the global API budget are mounted application-wide in `index.js`
 * (L135 `app.use('/api', globalApiLimiter)`, L140-147 the CSRF gate), so this
 * router inherits both by being mounted under `/api`. Nothing here adds or
 * bypasses either: `POST /api/attempts` is a mutation on a non-exempt path and
 * still requires `X-CSRF-Token`, and every request still spends the global
 * budget before it spends `attemptStartLimiter`'s.
 */

const router = Router();

/**
 * `POST /api/attempts` — start, or return the existing attempt.
 *
 * `validate` runs last, so a malformed body is rejected only after the caller
 * has been authenticated, admitted and charged against the limiter. That is the
 * order the other academic routers use, and it keeps the address of an
 * unauthenticated probe out of the validation error path.
 */
const startChain = [
  authenticate,
  authorize('USER'),
  attemptStartLimiter,
  loadStudentProfile,
];

/**
 * `GET /api/attempts/:attemptId` — one attempt, for its student or its teacher.
 *
 * `authorize` admits both roles; `loadAttemptActor` then resolves the caller to
 * the identity that can actually grant access, and the service matches it as a
 * predicate.
 */
const readChain = [
  authenticate,
  authorize('USER', 'TEACHER'),
  loadAttemptActor,
];

/**
 * `POST /api/attempts/:attemptId/submit` — submit, grade and return the state.
 *
 * A **student** act, like starting one: `authorize('USER')` and
 * `loadStudentProfile`, not `loadAttemptActor`. A teacher must not submit on a
 * student's behalf — `api_contracts.md` § 6 opens submission to the attempt's
 * owner only, and the service refuses any other `studentProfileId` with the same
 * `404` a missing attempt produces.
 *
 * No limiter and no `requirePermission`, for the same two reasons the start
 * route records: the role catalogue defines no `attempts:*` permission, and the
 * contract states no budget for this endpoint. Grading is bounded by the engine's
 * own node budget instead, and subsuming it under the global `/api` limiter is
 * the behaviour every other route already has.
 *
 * `validate` runs last, after identity is resolved, matching `startChain`.
 */
const submitChain = [authenticate, authorize('USER'), loadStudentProfile];

/**
 * `POST /api/attempts/:attemptId/answers` — autosave.
 *
 * The same student act again, with the limiter placed where `startChain` puts
 * it: after `authorize` and **before** `loadStudentProfile`, because it keys on
 * `req.user.userId` and a request over its budget must not pay for a profile
 * lookup first. `api_contracts.md` § 11 names the limiter and its budget
 * (`autosaveLimiter`, 120/min); `autosave-limiter.middleware.js` records why the
 * partition is the account rather than the address the contract's factory would
 * have used.
 */
const autosaveChain = [
  authenticate,
  authorize('USER'),
  autosaveLimiter,
  loadStudentProfile,
];

router.post(
  '/',
  ...startChain,
  validate(createAttemptSchema),
  AttemptController.startAttempt,
);

router.get(
  '/:attemptId',
  ...readChain,
  validate(attemptParamsSchema),
  AttemptController.getAttempt,
);

router.post(
  '/:attemptId/answers',
  ...autosaveChain,
  validate(attemptParamsSchema),
  validate(saveAnswersSchema),
  AttemptController.saveAnswers,
);

router.post(
  '/:attemptId/submit',
  ...submitChain,
  validate(attemptParamsSchema),
  validate(submitAttemptSchema),
  AttemptController.submitAttempt,
);

export default router;
