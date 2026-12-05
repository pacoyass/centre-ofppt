import prisma from '../../../core/config/prisma.js';
import {
  NotFoundError,
  UnauthorizedError,
} from '../../../core/errors/errors.js';

/**
 * Attempt actor identity — resolves **who is reading an attempt**, without
 * assuming that caller is a student.
 *
 * ## Why this exists next to `loadStudentProfile`
 *
 * `loadStudentProfile` answers "the `StudentProfile` of the caller" and refuses
 * with `404` when there is none. That is exactly right for `POST
 * /api/attempts`, where only a student may start an attempt in their own name.
 * It is wrong for `GET /api/attempts/:attemptId`, which
 * `api_contracts.md` L914 opens to *"Owner (student) **or owning teacher**"*: a
 * teacher has no `StudentProfile` by design, so that guard turns every teacher
 * read into the same `404` a missing row produces — a silent exclusion rather
 * than an authorization decision.
 *
 * This middleware resolves the two identities the read accepts and attaches
 * them as `req.domain.actor`. It decides nothing about any particular attempt:
 * which row is reachable is a predicate of the query in `AttemptService`, so
 * the identifier a route hands the service is always one the session proved.
 *
 * ## Role representation
 *
 * `req.user.role` is the primary role name and `req.user.roles` the full list,
 * both written by `authenticate` (`auth.middleware.js` L131-142) from the
 * verified token. `requestRoles` in that file normalises the pair but is not
 * exported, so the same three-line normalisation is repeated here — it is a
 * read of a documented shape, not a second policy.
 *
 * ## What a caller never controls
 *
 * Every value below is derived from `req.user`, which `authenticate` populated
 * from the PASETO access token. **No `studentProfileId`, `teacherId`, header or
 * query parameter is consulted**, so a client cannot address another student's
 * attempt or another teacher's assessment by supplying an identifier.
 */

/**
 * The roles of the authenticated caller, mirroring `requestRoles`
 * (`auth.middleware.js` L154-158): the full list when present, otherwise the
 * single primary role.
 *
 * @param {{role?: string, roles?: string[]}|null|undefined} user
 * @returns {string[]}
 */
function actorRoles(user) {
  if (!user) return [];
  if (Array.isArray(user.roles) && user.roles.length > 0) return user.roles;
  return user.role ? [user.role] : [];
}

/**
 * Reads the acting user id, or refuses.
 *
 * The message and code mirror `loadStudentProfile` and `assertOwnedStudent` so
 * a request that reached this guard without `authenticate` fails the same way
 * it does everywhere else.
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
 * Resolves the identities this caller may read an attempt under.
 *
 * A `StudentProfile` is looked up only when the caller holds `USER`. A teacher
 * alone therefore costs no profile query and needs no profile row — and a
 * caller holding both roles gets both identifiers, so the service can match
 * either side of their own data.
 *
 * A caller with neither a teacher role nor a profile is refused with the same
 * non-disclosing `404` the previous student-only guard produced. It stays a
 * `404` rather than a `403` on purpose: `403` would confirm that the endpoint
 * exists and is reserved, which tells a caller something about accounts they do
 * not own.
 *
 * @param {import('express').Request} req
 * @returns {Promise<{userId: string, teacherId: string|null,
 *   studentProfileId: string|null}>}
 * @throws {UnauthorizedError} when the request carries no authenticated user
 * @throws {NotFoundError} when the caller is neither a teacher nor a student
 */
async function resolveAttemptActor(req) {
  const actingUserId = requireActingUserId(req);
  const roles = actorRoles(req.user);
  const isTeacher = roles.includes('TEACHER');
  const mayBeStudent = roles.includes('USER');

  const profile = mayBeStudent
    ? await prisma.studentProfile.findUnique({
        where: { userId: actingUserId },
        select: { id: true },
      })
    : null;

  if (!isTeacher && !profile) {
    throw new NotFoundError('Student not found');
  }

  return {
    userId: actingUserId,
    teacherId: isTeacher ? actingUserId : null,
    studentProfileId: profile?.id ?? null,
  };
}

/**
 * Exposes the caller's readable identities to the handler as
 * `req.domain.actor`.
 *
 * `req.domain` is merged rather than replaced, matching `loadOwnedClass`,
 * `loadOwnedStudent` and `loadStudentProfile`, so a guard from another domain
 * module mounted on the same route keeps its own entry.
 *
 * @type {import('express').RequestHandler}
 */
export const loadAttemptActor = async (req, _res, next) => {
  try {
    const actor = await resolveAttemptActor(req);
    req.domain = { ...req.domain, actor };
    next();
  } catch (error) {
    next(error);
  }
};
