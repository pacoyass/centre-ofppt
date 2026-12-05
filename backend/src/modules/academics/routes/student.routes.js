import { Router } from 'express';
import {
  authenticate,
  authorize,
  requirePermission,
} from '../../../core/middlewares/auth.middleware.js';
import { validate } from '../../../core/middlewares/validate.middleware.js';
import { StudentController } from '../controllers/student.controller.js';
import { loadOwnedStudent } from '../middlewares/ownership.middleware.js';
import {
  createStudentSchema,
  listStudentsSchema,
  studentDetailParamsSchema,
  updateStudentSchema,
} from '../schemas/student.schemas.js';

/**
 * Student routes — `api_contracts.md` § 3, mounted at `/api/students`.
 *
 * All three § 3 endpoints on this router are implemented: create one, read one
 * and correct one. The enrollment endpoints live elsewhere —
 * `class.routes.js` (`POST /:classId/enrollments`) and `enrollment.routes.js` —
 * and the class roster reads through `GET /api/classes/:classId/students`.
 *
 * `classGroupId` travels in the body of a creation, so there is no `:classId`
 * path parameter to guard with `loadOwnedClass`; `StudentService` proves
 * ownership of the class before it writes anything. The guard would otherwise be
 * the middleware, not the service, and the service has to re-read the class
 * anyway to reject an archived one.
 *
 * The two `:studentProfileId` routes are the case the middleware *is* for.
 * Ownership there is a chain — `StudentProfile → Enrollment →
 * ClassGroup.teacherId` — because the profile carries no owner column
 * (`DEC-1`, BR-2.1), so `loadOwnedStudent` resolves and proves it once and the
 * handler receives the verified row instead of re-querying by a URL id.
 *
 * ## Permissions
 * Reads need `students:read` and writes need `students:write`, both `TEACHER`-only
 * (`academic_permission_policy_mvp_proposal.md`:106-107) — the same keys the
 * roster and creation already use, because both surfaces act on the student
 * domain. Neither key is sufficient on its own: every route here is additionally
 * scoped by ownership.
 */
const router = Router();

const writeChain = [
  authenticate,
  authorize('TEACHER'),
  requirePermission('students:write'),
];

/**
 * Student read chain — `students:read`, matching `class.routes.js`'s roster chain,
 * which is gated by the student-domain read permission rather than
 * `classes:read` for the same reason: the subject of the read is a student.
 */
const readChain = [
  authenticate,
  authorize('TEACHER'),
  requirePermission('students:read'),
];

router.post(
  '/',
  writeChain,
  validate(createStudentSchema),
  StudentController.createStudent,
);

/**
 * The teacher's whole student body, across every class they own —
 * `api_contracts.md` § 3.
 *
 * Registered before `/:studentProfileId` so the literal path can never be
 * mistaken for an identifier. Identity comes from the verified session via
 * `readChain`; there is no `teacherId` parameter, and the service derives the
 * boundary from `req.user.userId` alone.
 */
router.get(
  '/',
  readChain,
  validate(listStudentsSchema),
  StudentController.listOwnedStudents,
);

/**
 * Detail read — `api_contracts.md`:484.
 *
 * The identifier is only bounded, never uuid-checked: a malformed id has to reach
 * the guard so that "not a plausible id", "no such student" and "another
 * teacher's student" all answer the same `404` and cannot be told apart.
 */
router.get(
  '/:studentProfileId',
  readChain,
  validate(studentDetailParamsSchema),
  loadOwnedStudent,
  StudentController.getStudent,
);

/**
 * Profile correction — `api_contracts.md`:504.
 *
 * `firstName`, `lastName` and `notes` only. The strict body schema rejects
 * `studentNumber` (BR-2.12 **[C]**) and every other server-controlled field
 * rather than silently dropping it, and the same `loadOwnedStudent` proof that
 * gates the read gates this write, so an update can never reach a profile the
 * caller could not read.
 */
router.patch(
  '/:studentProfileId',
  writeChain,
  validate(updateStudentSchema),
  loadOwnedStudent,
  StudentController.updateStudent,
);

export default router;
