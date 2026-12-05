import { Router } from 'express';
import {
  authenticate,
  authorize,
  requirePermission,
} from '../../../core/middlewares/auth.middleware.js';
import { validate } from '../../../core/middlewares/validate.middleware.js';
import { ClassController } from '../controllers/class.controller.js';
import { EnrollmentController } from '../controllers/enrollment.controller.js';
import { StudentController } from '../controllers/student.controller.js';
import { loadOwnedClass } from '../middlewares/ownership.middleware.js';
import {
  classParamsSchema,
  createClassSchema,
  listClassesSchema,
  updateClassSchema,
} from '../schemas/class.schemas.js';
import { createEnrollmentSchema } from '../schemas/enrollment.schemas.js';
import { listClassRosterSchema } from '../schemas/student.schemas.js';

/**
 * `/api/classes` — `api_contracts.md` § 2.
 *
 * Every route is protected by the same four-stage chain, in this order:
 *
 * 1. `authenticate` — PASETO access token, session binding (C-10), and the live
 *    role/permission context loaded from the database on each request (A-1-g).
 * 2. `authorize('TEACHER')` — academic routers accept only `TEACHER`. There is
 *    deliberately no SUPERADMIN academic bypass: a SUPERADMIN who is *not* a
 *    teacher gets `403` here (`api_contracts.md` § 1.1).
 * 3. `requirePermission('classes:read'|'classes:write')` — one of the twelve
 *    academic permissions (A-1-c). `requirePermission` keeps the ADMIN/
 *    SUPERADMIN bypass for non-academic permissions only, so the combined
 *    SUPERADMIN+TEACHER account is still permission-checked here.
 * 4. `loadOwnedClass` — on every `:classId` route, proves the class exists *and*
 *    belongs to the caller, then exposes it on `req.domain.classGroup`.
 *    A foreign class answers `404`, never `403`, so class ids cannot be probed.
 *
 * `validate()` sits after the authorization chain and before the handler, so an
 * unauthorised caller never learns whether a body was well-formed.
 *
 * ## Not offered
 * `DELETE /api/classes/:classId` is intentionally absent: BR-1.8 **[C]** says a
 * class can never be hard-deleted through the API, and `Enrollment`,
 * `AssessmentVersionClass` and `ImportBatch` all reference the class with
 * `onDelete: Restrict`. Archiving (`POST /:classId/archive`) is the supported
 * lifecycle operation, and it keeps historical results readable (BR-1.6).
 */

const router = Router();

/** Read chain — `classes:read`. */
const readChain = [
  authenticate,
  authorize('TEACHER'),
  requirePermission('classes:read'),
];

/** Write chain — `classes:write`. */
const writeChain = [
  authenticate,
  authorize('TEACHER'),
  requirePermission('classes:write'),
];

/**
 * Roster read chain — `students:read`.
 *
 * The roster route lives under `/api/classes` because that is its address, but
 * its subject is students, so it is gated by the student-domain read permission
 * rather than `classes:read`. The rest of the chain is unchanged, and
 * `loadOwnedClass` is what keeps a foreign class indistinguishable from a
 * missing one: `404`, never `403`.
 */
const rosterReadChain = [
  authenticate,
  authorize('TEACHER'),
  requirePermission('students:read'),
];

/**
 * Enrollment write chain — `enrollments:write`.
 *
 * Same reasoning as the roster chain: the route is addressed under
 * `/api/classes`, but the resource it creates is an enrollment, so it is gated
 * by the enrollment-domain permission rather than `classes:write`.
 */
const enrollmentWriteChain = [
  authenticate,
  authorize('TEACHER'),
  requirePermission('enrollments:write'),
];

router.get(
  '/',
  readChain,
  validate(listClassesSchema),
  ClassController.listClasses,
);

router.post(
  '/',
  writeChain,
  validate(createClassSchema),
  ClassController.createClass,
);

router.get(
  '/:classId',
  readChain,
  validate(classParamsSchema),
  loadOwnedClass,
  ClassController.getClass,
);

/**
 * `api_contracts.md` § 3 — the teacher-facing class roster.
 *
 * Read-only, so no lifecycle gate: BR-1.6 **[P]** keeps the roster readable for
 * an `ARCHIVED` class.
 */
router.get(
  '/:classId/students',
  rosterReadChain,
  validate(listClassRosterSchema),
  loadOwnedClass,
  StudentController.listClassRoster,
);

/**
 * `api_contracts.md`:149 — enroll an **existing** student profile.
 *
 * `POST /api/students` creates a `User` + `StudentProfile` + first enrollment
 * atomically (BR-2.14); this endpoint adds a further membership to a profile
 * that already exists (BR-2.7/BR-2.8) and never creates an account.
 */
router.post(
  '/:classId/enrollments',
  enrollmentWriteChain,
  validate(createEnrollmentSchema),
  loadOwnedClass,
  EnrollmentController.createEnrollment,
);

router.patch(
  '/:classId',
  writeChain,
  validate(updateClassSchema),
  loadOwnedClass,
  ClassController.updateClass,
);

// BR-1.5 — idempotent archive; allowed even when the class has students.
router.post(
  '/:classId/archive',
  writeChain,
  validate(classParamsSchema),
  loadOwnedClass,
  ClassController.archiveClass,
);

// BR-1.7 — restore; `409 CLASS_NOT_ARCHIVED` when the class is already active.
router.post(
  '/:classId/restore',
  writeChain,
  validate(classParamsSchema),
  loadOwnedClass,
  ClassController.restoreClass,
);

export default router;
