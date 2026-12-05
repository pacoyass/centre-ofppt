/**
 * Academic ownership guards — Roadmap item 1.5, owner decision `D-4`.
 *
 * Three chains are guarded here: a class (`:classId` → `ClassGroup.teacherId`),
 * an enrollment (`:enrollmentId` → `Enrollment.classGroup.teacherId`) and a
 * student profile (`:studentProfileId` → `StudentProfile → Enrollment →
 * ClassGroup.teacherId`).
 *
 * `D-4` (`system_architecture.md` § 5.2): "Ownership is a first-class guard,
 * not a role check." A `require*`/`load*` middleware resolves the resource
 * named by the route, proves the caller owns it, and — for the `load` form —
 * attaches the resolved row to `req.domain`, so a controller never re-queries
 * by an id taken from the URL without ownership proof.
 *
 * Ownership model (`DEC-1`, `database_schema.md` § 4):
 * - A class belongs to exactly one teacher through `ClassGroup.teacherId`.
 *   There is no `ownerTeacherId`, no co-teacher and no delegation, tenant or
 *   organisation concept (`DEC-3`), so one equality check is the whole rule.
 * - The acting user is read only from the authenticated request context
 *   (`req.user.userId`, set by `authenticate`). No body, query or header field
 *   is ever consulted, so a client cannot assert ownership of another
 *   teacher's class by supplying a `teacherId`.
 *
 * Roles deliberately do not bypass this guard. The owner's account holds both
 * `SUPERADMIN` and `TEACHER` (`A-1-g`) and `requirePermission` bypasses
 * permission checks for `ADMIN`/`SUPERADMIN`, which makes ownership the only
 * gate that constrains that account (`api_contracts.md` § 1.1: "every academic
 * route must enforce ownership"). Accounts holding `ADMIN`/`SUPERADMIN`
 * without `TEACHER` are refused earlier by `authorize('TEACHER')`; that role
 * gate is not reproduced here.
 *
 * Scope is ownership only. Class lifecycle state (for example
 * `CLASS_ARCHIVED`) is a service-layer business rule and is not enforced here.
 */

import prisma from '../../../core/config/prisma.js';
import {
  BadRequestError,
  NotFoundError,
  UnauthorizedError,
} from '../../../core/errors/errors.js';

const CLASS_ID_PARAM = 'classId';

/**
 * Every relation is projected through a nested `select` on the model it
 * belongs to. The projection is what keeps the owning user's credential
 * columns out of a result a handler can see: a bare `include: { user: true }`
 * would return the whole row, password hash included.
 */

/**
 * Resolves the class named by `:classId` and proves the caller owns it.
 *
 * Fails closed at every step: a missing authenticated identity, an unusable
 * identifier or a row that is not the caller's all throw instead of falling
 * through to the route handler.
 *
 * @param {import('express').Request} req
 * @returns {Promise<object>} the owned `ClassGroup` row
 */
async function assertOwnedClass(req) {
  const actingUserId = req.user?.userId;

  if (typeof actingUserId !== 'string' || actingUserId.length === 0) {
    throw new UnauthorizedError(
      'Authentication is required to access this class',
      'AUTH_MISSING',
    );
  }

  const classId = req.params?.[CLASS_ID_PARAM];

  if (typeof classId !== 'string' || classId.length === 0) {
    throw new BadRequestError('A class identifier is required');
  }

  // Exactly one query, no relations: this row is both the ownership proof and
  // the value the handler would otherwise re-fetch. The primary key is the
  // single-field unique `id`, so `findUnique` is the direct lookup.
  const classGroup = await prisma.classGroup.findUnique({
    where: { id: classId },
  });

  if (!classGroup || classGroup.teacherId !== actingUserId) {
    // A class owned by another teacher is reported exactly as one that does
    // not exist, so the status code cannot be used to enumerate other
    // teachers' class ids (`system_architecture.md` § 6: "404 vs 403 chosen to
    // avoid existence leaks"). `api_contracts.md` § 1.1 pins 404 for
    // wrong-owner access to student-owned resources and is silent on
    // teacher-owned resources; the leak-free branch is taken here. The
    // ambiguity is recorded in `task.md`.
    throw new NotFoundError('Class not found');
  }

  return classGroup;
}

/**
 * Asserts that the authenticated teacher owns the class in `:classId`,
 * without loading anything into the request.
 *
 * Use where the handler only needs the authorisation decision. On an
 * ownership failure it throws rather than responding, so the standard
 * `errorHandler` renderer produces the error envelope.
 *
 * @type {import('express').RequestHandler}
 */
export const requireTeacherOwnsClass = async (req, _res, next) => {
  try {
    await assertOwnedClass(req);
    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Asserts ownership and exposes the verified row to the handler as
 * `req.domain.classGroup`.
 *
 * `req.domain` is merged rather than replaced, so a guard from another domain
 * module mounted on the same route keeps its own entry.
 *
 * @type {import('express').RequestHandler}
 */
export const loadOwnedClass = async (req, _res, next) => {
  try {
    const classGroup = await assertOwnedClass(req);
    req.domain = { ...req.domain, classGroup };
    next();
  } catch (error) {
    next(error);
  }
};

const ENROLLMENT_ID_PARAM = 'enrollmentId';

/**
 * Resolves the enrollment named by `:enrollmentId` and proves the caller owns it
 * **through its academic chain**: `Enrollment → ClassGroup.teacherId`.
 *
 * `DEC-1` gives an enrollment no owner column of its own — membership *is* the
 * enrollment (BR-2.1) — so the owning class is the only ownership proof that
 * exists for it. A row whose class belongs to another teacher is reported
 * exactly as one that does not exist, so the status code cannot be used to
 * enumerate other teachers' enrollments (`api_contracts.md` § 1.1: wrong-owner
 * access to student-owned resources is `404`, with no existence leak).
 *
 * The row is selected as an allow-list, and it carries the fields the lifecycle
 * service needs (`status`, `endedAt`) so no handler has to re-read it.
 *
 * @param {import('express').Request} req
 * @returns {Promise<object>} the owned `Enrollment` row plus its `classGroup`
 */
async function assertOwnedEnrollment(req) {
  const actingUserId = req.user?.userId;

  if (typeof actingUserId !== 'string' || actingUserId.length === 0) {
    throw new UnauthorizedError(
      'Authentication is required to access this enrollment',
      'AUTH_MISSING',
    );
  }

  const enrollmentId = req.params?.[ENROLLMENT_ID_PARAM];

  if (typeof enrollmentId !== 'string' || enrollmentId.length === 0) {
    throw new BadRequestError('An enrollment identifier is required');
  }

  const enrollment = await prisma.enrollment.findUnique({
    where: { id: enrollmentId },
    select: {
      id: true,
      studentProfileId: true,
      classGroupId: true,
      status: true,
      enrolledAt: true,
      endedAt: true,
      classGroup: { select: { id: true, teacherId: true, status: true } },
    },
  });

  if (!enrollment || enrollment.classGroup?.teacherId !== actingUserId) {
    throw new NotFoundError('Enrollment not found');
  }

  return enrollment;
}

/**
 * Asserts ownership of the enrollment in `:enrollmentId` and exposes the
 * verified row to the handler as `req.domain.enrollment`.
 *
 * @type {import('express').RequestHandler}
 */
export const loadOwnedEnrollment = async (req, _res, next) => {
  try {
    const enrollment = await assertOwnedEnrollment(req);
    req.domain = { ...req.domain, enrollment };
    next();
  } catch (error) {
    next(error);
  }
};

const STUDENT_PROFILE_ID_PARAM = 'studentProfileId';

/**
 * Resolves the student profile named by `:studentProfileId` and proves the
 * caller owns it **through its academic chain**: `StudentProfile → Enrollment →
 * ClassGroup.teacherId`.
 *
 * A profile has no owner column of its own — membership *is* the enrollment
 * (BR-2.1, `DEC-1`) and the owner decision recorded for `student_profiles`
 * deliberately keeps "no teacher FK" — so "at least one enrollment in a class
 * this teacher owns" is the whole ownership rule that exists. A profile owned by
 * another teacher is reported exactly as one that does not exist, so the status
 * code cannot be used to enumerate other teachers' students
 * (`api_contracts.md` § 1.1: wrong-owner access to student-owned resources is
 * `404`, with no existence leak).
 *
 * The single query does three jobs at once: it proves ownership, it carries the
 * profile the serializer publishes, and it returns **only the enrollments of
 * this teacher's classes**. Scoping that relation is what stops the response from
 * disclosing that the student is also enrolled in another teacher's class — the
 * same leak `assertOwnedClass` refuses with a `404`.
 *
 * The acting user is read only from the authenticated request context
 * (`req.user.userId`). Neither a `teacherId` nor a `classGroupId` supplied by the
 * client is ever consulted, so ownership cannot be asserted from a request body.
 *
 * Class lifecycle state is deliberately not consulted: BR-1.6 **[P]** keeps
 * existing reads working for an `ARCHIVED` class, and a student whose only
 * enrollment is in an archived class is still reachable by its owner.
 *
 * @param {import('express').Request} req
 * @returns {Promise<object>} the owned `StudentProfile` row plus its owned
 *   `enrollments`
 */
async function assertOwnedStudent(req) {
  const actingUserId = req.user?.userId;

  if (typeof actingUserId !== 'string' || actingUserId.length === 0) {
    throw new UnauthorizedError(
      'Authentication is required to access this student',
      'AUTH_MISSING',
    );
  }

  const studentProfileId = req.params?.[STUDENT_PROFILE_ID_PARAM];

  if (typeof studentProfileId !== 'string' || studentProfileId.length === 0) {
    throw new BadRequestError('A student identifier is required');
  }

  // One query: the profile read carries its `user` and its scoped
  // `enrollments`, and the scope is a relation predicate on the class's owner.
  const profile = await prisma.studentProfile.findUnique({
    where: { id: studentProfileId },
    select: {
      id: true,
      studentNumber: true,
      firstName: true,
      lastName: true,
      notes: true,
      createdAt: true,
      updatedAt: true,
      // An allow-list: `userId`, `studentNumberNormalized` and every credential
      // on the owning `users` row stay out of the result the handler can see,
      // because the branch projects `email` and nothing else.
      user: { select: { email: true } },
      enrollments: {
        where: { classGroup: { teacherId: actingUserId } },
        // Deterministic order, matching the roster's "newest enrollment first"
        // reading of `enrolledAt`; `id` breaks a tie between two enrollments
        // created in the same instant.
        orderBy: [{ enrolledAt: 'desc' }, { id: 'asc' }],
        select: {
          id: true,
          studentProfileId: true,
          classGroupId: true,
          status: true,
          enrolledAt: true,
          endedAt: true,
          // Carried for the service's own re-check, not for the response: the
          // serializer is an allow-list and never publishes this.
          classGroup: { select: { id: true, teacherId: true } },
        },
      },
    },
  });

  if (!profile || profile.enrollments.length === 0) {
    throw new NotFoundError('Student not found');
  }

  return profile;
}

/**
 * Asserts ownership of the student in `:studentProfileId` and exposes the
 * verified row (with its owned `enrollments`) to the handler as
 * `req.domain.student`.
 *
 * @type {import('express').RequestHandler}
 */
export const loadOwnedStudent = async (req, _res, next) => {
  try {
    const student = await assertOwnedStudent(req);
    req.domain = { ...req.domain, student };
    next();
  } catch (error) {
    next(error);
  }
};
