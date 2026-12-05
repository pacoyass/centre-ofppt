import prisma from '../../../core/config/prisma.js';
import {
  NotFoundError,
  UnauthorizedError,
} from '../../../core/errors/errors.js';

/**
 * Student self-identity — resolves the `StudentProfile` of the authenticated
 * caller.
 *
 * This is the first student-facing guard in the backend. Every academic route so
 * far assumes a teacher and resolves a *target* student from `:studentProfileId`
 * (`ownership.middleware.js`). Here there is no target: the student is the
 * caller, and the profile is whatever the session points at.
 *
 * ## Where the identity comes from
 *
 * `req.user.userId`, set by `authenticate` (`core/middlewares/auth.middleware.js`
 * L131-142) from the verified access token. **No `studentProfileId` is ever read
 * from params, query or body.** A client that supplies one is ignored, so a
 * student cannot address another student's profile by attaching an id — the
 * `DEC-1`/`D-4` rule that the acting user is read only from the authenticated
 * context, applied to the other side of the relationship.
 *
 * ## Why the lookup is `userId` and not a role
 *
 * `ROLE_PRIORITY` (`core/security/roles.js` L17) is
 * `SUPERADMIN · ADMIN · TEACHER · USER`; there is no `STUDENT` role. A student
 * is a `USER` who holds a `StudentProfile` row, which is exactly what
 * `api_contracts.md` § 6 states when it requires `authorize('USER')` **plus** a
 * `StudentProfile`. `StudentProfile.userId` is `@unique`
 * (`schema.prisma` L598), so one indexed read settles it.
 *
 * ## The 404, and why it is not a 403
 *
 * An authenticated non-student — a teacher, an admin — has no profile, and the
 * answer is the same `404 'Student not found'` this repository already returns
 * from `ownership.middleware.js` L296, `enrollment.service.js` L203 and
 * `student.service.js` L501. Answering `403` would confirm that the endpoint
 * exists and is reserved for students, which tells an unauthenticated-in-role
 * caller something they do not need to know. The shape is deliberately
 * indistinguishable from "this student does not exist".
 *
 * ## Attachment
 *
 * The resolved row is merged into `req.domain` as `student`, matching the slot
 * `loadOwnedStudent` uses for the same entity (`ownership.middleware.js` L312).
 * One key for one entity means a controller reads `req.domain.student` without
 * caring which guard produced it. The two cannot collide on a single route:
 * `loadOwnedStudent` runs on teacher chains and requires `:studentProfileId`,
 * this one on student chains and ignores params entirely.
 *
 * `req.domain` is merged rather than replaced, so a guard from another domain
 * module mounted on the same route keeps its own entry.
 */

/**
 * Reads the acting user id, or refuses.
 *
 * The message and code mirror `assertOwnedStudent`
 * (`ownership.middleware.js` L245-250) so a request that reached this guard
 * without `authenticate` fails the same way it does everywhere else.
 *
 * @param {import('express').Request} req
 * @returns {string}
 * @throws {UnauthorizedError}
 */
function requireActingUserId(req) {
  const actingUserId = req.user?.userId;

  if (typeof actingUserId !== 'string' || actingUserId.length === 0) {
    throw new UnauthorizedError(
      'Authentication is required to access this student',
      'AUTH_MISSING',
    );
  }

  return actingUserId;
}

/**
 * Resolves the caller's own `StudentProfile`.
 *
 * An allow-list projection, like every other academic read: only the identity
 * fields a downstream service or audit row needs. `studentNumberNormalized` —
 * the canonical key used for matching — and the teacher-only `notes` column are
 * deliberately absent. `userId` is included even though the `where` clause has
 * already proven it equals the caller's, so the attached object is complete on
 * its own for an audit trail.
 *
 * @param {import('express').Request} req
 * @returns {Promise<object>} the caller's `StudentProfile`
 * @throws {UnauthorizedError} when the request carries no authenticated user
 * @throws {NotFoundError} when the caller has no profile
 */
async function resolveStudentProfile(req) {
  const actingUserId = requireActingUserId(req);

  const profile = await prisma.studentProfile.findUnique({
    where: { userId: actingUserId },
    select: {
      id: true,
      userId: true,
      firstName: true,
      lastName: true,
      studentNumber: true,
    },
  });

  if (!profile) {
    throw new NotFoundError('Student not found');
  }

  return profile;
}

/**
 * Resolves the caller's own `StudentProfile` and exposes it to the handler as
 * `req.domain.student`.
 *
 * @type {import('express').RequestHandler}
 */
export const loadStudentProfile = async (req, _res, next) => {
  try {
    const student = await resolveStudentProfile(req);
    req.domain = { ...req.domain, student };
    next();
  } catch (error) {
    next(error);
  }
};
