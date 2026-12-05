import prisma from '../../../core/config/prisma.js';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  UnauthorizedError,
} from '../../../core/errors/errors.js';
import {
  AuditAction,
  AuditService,
} from '../../../core/utils/audit.service.js';

/**
 * Enrollment creation — `api_contracts.md`:149, BR-2.2 / BR-2.3 / BR-2.9 / BR-2.14.
 *
 * ## What this service does *not* do
 * It never touches an existing `Enrollment`. BR-2.2 makes
 * `(studentProfileId, classGroupId)` unique unconditionally, and BR-2.3 puts
 * reactivation (`status = ACTIVE`, `endedAt = null`) on
 * `PATCH /api/enrollments/:id`. So every pre-existing row — `ACTIVE`,
 * `WITHDRAWN` or `COMPLETED` — is a `409 DUPLICATE_ENROLLMENT`, and history is
 * preserved because nothing is updated, deleted or overwritten (BR-2.4).
 *
 * ## Ownership
 * There is no `ownerTeacherId` on `StudentProfile` (`DEC-1`), so a student is
 * reachable only through the academic chain: an `Enrollment` in a class whose
 * `teacherId` is the acting teacher (BR-2.9 **[C]**). Any enrollment status
 * satisfies reachability — requiring `ACTIVE` would permanently strand a
 * student who completed one module, and BR-2.7 explicitly allows several
 * classes. BR-2.6's "ACTIVE at the moment of the check" rule governs
 * authorisation *inside* a class, not this chain.
 */

export const DUPLICATE_ENROLLMENT_CODE = 'DUPLICATE_ENROLLMENT';
export const CLASS_ARCHIVED_CODE = 'CLASS_ARCHIVED';
export const INVALID_ENROLLMENT_TRANSITION_CODE =
  'INVALID_ENROLLMENT_TRANSITION';

/**
 * The lifecycle graph the owner approved as **Option 2** (2026-11-06), as
 * `from → to → AuditAction`.
 *
 * `ACTIVE → WITHDRAWN` and `ACTIVE → COMPLETED` are allowed, and
 * `WITHDRAWN → ACTIVE` is the **only** reactivation path. `COMPLETED` is
 * terminal: its entry is deliberately empty, so `COMPLETED → ACTIVE` and
 * `COMPLETED → WITHDRAWN` are refused and `WITHDRAWN → COMPLETED` stays refused
 * as well (BR-2.3 names `ACTIVE` as the only source of a terminal state).
 *
 * The empty `COMPLETED` key is present rather than omitted on purpose: the key
 * must exist so a same-status request is recognised as the status a client may
 * ask for, while every cross-status move out of it finds no edge. Exported so
 * the test suite can assert the graph's exact shape — the absence of those three
 * edges is a requirement, not an omission.
 */
export const ENROLLMENT_TRANSITIONS = {
  ACTIVE: {
    WITHDRAWN: AuditAction.ENROLLMENT_WITHDRAWN,
    COMPLETED: AuditAction.ENROLLMENT_COMPLETED,
  },
  WITHDRAWN: { ACTIVE: AuditAction.ENROLLMENT_REACTIVATED },
  COMPLETED: {},
};

/** The fields the enrollment DTO publishes — an allow-list, never the whole row. */
const ENROLLMENT_DTO_SELECT = {
  id: true,
  studentProfileId: true,
  classGroupId: true,
  status: true,
  enrolledAt: true,
  endedAt: true,
};

const Enrollment = prisma.enrollment;

/**
 * @param {unknown} teacherId
 * @returns {string}
 */
function assertActingTeacher(teacherId) {
  if (typeof teacherId !== 'string' || teacherId.length === 0) {
    throw new UnauthorizedError(
      'An authenticated teacher is required',
      'AUTH_MISSING',
    );
  }
  return teacherId;
}

/**
 * Re-asserts ownership on the row `loadOwnedClass` already loaded, so a direct
 * service call cannot enroll into another teacher's class.
 *
 * @param {object|null|undefined} classGroup
 * @param {string} teacherId
 */
function assertOwnedBy(classGroup, teacherId) {
  if (!classGroup || classGroup.teacherId !== teacherId) {
    throw new NotFoundError('Class not found');
  }
}

/**
 * The conflict a lost compare-and-set produces: the state this request observed
 * was gone by the time its conditional update ran.
 *
 * It reuses `INVALID_ENROLLMENT_TRANSITION` rather than adding a code, because
 * the client-visible outcome is the same one the graph already describes — the
 * requested transition was not applied because the row's current state does not
 * allow it — and a race that a re-read resolves is not worth new vocabulary. The
 * message names the status this request observed, which the caller already knew,
 * and never the status that replaced it, so a concurrent transition is not
 * disclosed and neither is ownership.
 *
 * @param {string} from the status this request observed
 * @param {string} to the status it asked for
 * @returns {ConflictError}
 */
function enrollmentStateChanged(from, to) {
  return new ConflictError(
    `The enrollment is no longer ${from}, so it cannot move to ${to}`,
    INVALID_ENROLLMENT_TRANSITION_CODE,
  );
}

/**
 * The constraint identifiers a unique violation exposes.
 *
 * Prisma reports a duplicate key as `P2002` with `meta.target` naming the
 * offending model fields, or — when the driver reports the index by name — the
 * constraint name as a string. Both shapes are accepted.
 *
 * @param {unknown} error
 * @returns {string}
 */
function uniqueTarget(error) {
  if (error?.code !== 'P2002') return '';

  const target = error.meta?.target;
  if (Array.isArray(target)) return target.join(',');
  return typeof target === 'string' ? target : '';
}

/**
 * `true` when the driver refused the write on the enrollment pair rather than
 * on some other unique key. Postgres reports the pair either as the column list
 * or as the constraint name, so both shapes are recognised; anything else is
 * re-thrown untouched and never reported as a duplicate enrollment.
 *
 * @param {unknown} error
 * @returns {boolean}
 */
function isDuplicateEnrollment(error) {
  if (error?.code !== 'P2002') return false;

  const fields = uniqueTarget(error);

  return (
    (fields.includes('studentProfileId') && fields.includes('classGroupId')) ||
    fields.includes('enrollments_studentProfileId_classGroupId')
  );
}

/**
 * The documented conflict. A row that is not `ACTIVE` is reported as what it
 * is — a reactivation conflict — because the caller's next step differs: it is
 * `PATCH /api/enrollments/:id`, not a retry of this endpoint.
 *
 * @param {object|undefined} existing
 * @returns {ConflictError}
 */
function duplicateEnrollment(existing) {
  return new ConflictError(
    existing && existing.status !== 'ACTIVE'
      ? 'This student has an existing enrollment in this class; reactivate it instead of creating a new one'
      : 'This student is already enrolled in this class',
    DUPLICATE_ENROLLMENT_CODE,
  );
}

/**
 * Proves the student exists *and* is reachable by the acting teacher.
 *
 * One indexed lookup on the `studentProfileId` prefix. A profile owned by
 * another teacher and a profile that does not exist produce the identical
 * `404`, so the response cannot be used to enumerate profiles.
 *
 * @param {string} studentProfileId
 * @param {string} teacherId
 */
async function assertStudentReachable(studentProfileId, teacherId) {
  // The nested `classGroup: { teacherId }` filter is a relation predicate that
  // renders one join/EXISTS with the same `studentProfileId` index prefix.
  const link = await Enrollment.findFirst({
    where: {
      studentProfileId,
      classGroup: { teacherId },
    },
    select: { id: true },
  });

  if (!link) {
    throw new NotFoundError('Student not found');
  }
}

export class EnrollmentService {
  /**
   * Enrolls an existing `StudentProfile` into a class the caller owns.
   *
   * Order matters: ownership, then lifecycle, then the student, then the
   * duplicate. A foreign class is refused before any student is named, and an
   * archived class is refused before any student is named, so a teacher cannot
   * use this endpoint to probe for the existence of profiles.
   *
   * @param {object} params
   * @param {string} params.teacherId acting teacher, from the verified session
   * @param {{ id: string, teacherId: string, status: string }} params.classGroup
   *   ownership-proven row from `loadOwnedClass`
   * @param {{ studentProfileId: string }} params.data validated request body
   * @param {{ ipAddress?: string, userAgent?: string }} [params.actor]
   * @returns {Promise<object>} the created `Enrollment`
   */
  static async createEnrollment({ teacherId, classGroup, data, actor } = {}) {
    const actingTeacherId = assertActingTeacher(teacherId);

    assertOwnedBy(classGroup, actingTeacherId);

    // BR-1.6 **[P]** — "While ARCHIVED: no new enrollment". Archiving stops new
    // work; it never hides or rewrites existing records.
    if (classGroup.status === 'ARCHIVED') {
      throw new ConflictError(
        'This class is archived and cannot accept new enrollments',
        CLASS_ARCHIVED_CODE,
      );
    }

    const studentProfileId = data?.studentProfileId;

    if (typeof studentProfileId !== 'string' || studentProfileId.length === 0) {
      throw new BadRequestError('A student identifier is required');
    }

    await assertStudentReachable(studentProfileId, actingTeacherId);

    const query = {
      studentProfileId,
      classGroupId: classGroup.id,
    };

    // Fail fast with a precise message, then let the unique index be the real
    // authority: the pre-check and the write are not atomic, so a concurrent
    // insert still has to be translated below.
    const existing = await Enrollment.findUnique({
      where: {
        studentProfileId_classGroupId: {
          studentProfileId: query.studentProfileId,
          classGroupId: query.classGroupId,
        },
      },
      select: { id: true, status: true },
    });

    if (existing) throw duplicateEnrollment(existing);

    try {
      // The enrollment and its audit row commit together, so the ledger can
      // never claim an enrollment that was rolled back (BR-2.14 convention).
      return await prisma.$transaction(async (tx) => {
        const enrollment = await tx.enrollment.create({
          data: {
            studentProfileId,
            classGroupId: classGroup.id,
            status: 'ACTIVE',
            createdByUserId: actingTeacherId,
          },
        });

        await AuditService.log(
          {
            userId: actingTeacherId,
            action: AuditAction.ENROLLMENT_CREATED,
            ipAddress: actor?.ipAddress,
            userAgent: actor?.userAgent,
            // Identifiers only: an audit row records that the enrollment
            // happened, never a credential, a hash or a password.
            details: {
              enrollmentId: enrollment.id,
              studentProfileId,
              classGroupId: classGroup.id,
            },
          },
          tx,
        );

        return enrollment;
      });
    } catch (error) {
      if (isDuplicateEnrollment(error)) throw duplicateEnrollment(existing);

      throw error;
    }
  }

  /**
   * Changes an enrollment's lifecycle state (BR-2.3).
   *
   * ## The transition graph
   * The owner approved **Option 2** on 2026-11-06: `ACTIVE → WITHDRAWN`,
   * `ACTIVE → COMPLETED` and `WITHDRAWN → ACTIVE` are allowed, while
   * `COMPLETED → ACTIVE`, `COMPLETED → WITHDRAWN` and `WITHDRAWN → COMPLETED` are
   * refused. **`COMPLETED` is terminal**: `WITHDRAWN → ACTIVE` is the only
   * reactivation path, so a completed enrollment can never be reopened.
   * `ENROLLMENT_TRANSITIONS` encodes exactly that and nothing more.
   *
   * ## Why a repeat is a no-op
   * Asking for the status the row already holds is not a transition, so it
   * changes nothing and writes no audit row — the accepted `archiveClass` sets
   * that precedent ("idempotent as the contract requires… writes no second audit
   * entry"). It is also the only safe answer: re-applying the transition would
   * move `endedAt` to `now()` and overwrite the date the student actually
   * withdrew, destroying history that BR-2.4 **[C]** protects. A repeat of
   * `COMPLETED` is the one request a terminal state accepts.
   *
   * ## Concurrency
   * The write is a compare-and-set, not a read-then-write. The conditional update
   * carries the observed status in its predicate, so a transition that committed
   * between the ownership read and this update matches no row, affects zero rows,
   * and is reported as a conflict instead of overwriting the newer state. The
   * audit row is written inside the same transaction and only after that update
   * succeeded, so a losing request leaves no audit entry, and an audit failure
   * rolls the status change back with it.
   *
   * That rollback only holds because this call site opts into strict auditing
   * (`{ strict: true }`): `AuditService.log` otherwise logs and swallows its own
   * insert failure, which would commit the status change while leaving no ledger
   * row. Enrollment transitions, attempt creation (`attempt.service.js`) and
   * assessment closure (`assessment.service.js`) are the three callers that opt
   * in; every other audited feature keeps the default behaviour.
   *
   * What the rollback guarantee rests on is the driver, not this file: the
   * rejection and the discarded write are verified here against a transactional
   * mock, and real `ROLLBACK` behaviour on PostgreSQL remains unverified because
   * this task runs no database-backed test.
   *
   * ## What is never touched
   * `enrolledAt` is not rewritten — BR-2.3 says reactivation resets `status` and
   * clears `endedAt`, and is silent on `enrolledAt`, which is the historical
   * enrolment date the roster sorts by. No attempt, answer, grade, appeal or
   * result row is read or written: the only write is the status change.
   *
   * ## Unique constraints
   * None can fire. The sole unique key is `(studentProfileId, classGroupId)` and
   * the update writes `status`/`endedAt`/`updatedAt` only, so neither column is in
   * play.
   *
   * @param {object} params
   * @param {string} params.teacherId acting teacher, from the verified session
   * @param {object} params.enrollment ownership-proven row from
   *   `loadOwnedEnrollment`
   * @param {{ status: string, reason?: string }} params.data validated body
   * @param {{ ipAddress?: string, userAgent?: string }} [params.actor]
   * @returns {Promise<object>} the current row, updated or untouched
   */
  static async updateEnrollmentStatus({
    teacherId,
    enrollment,
    data,
    actor,
  } = {}) {
    const actingTeacherId = assertActingTeacher(teacherId);

    // Defence in depth on the row a guard already verified: a direct service
    // call cannot reach another teacher's enrollment, and it costs no query.
    if (enrollment?.classGroup?.teacherId !== actingTeacherId) {
      throw new NotFoundError('Enrollment not found');
    }

    const targetStatus = data?.status;

    if (!Object.hasOwn(ENROLLMENT_TRANSITIONS, targetStatus ?? '')) {
      throw new BadRequestError('An enrollment status is required');
    }

    if (enrollment.status === targetStatus) return enrollment;

    const action = ENROLLMENT_TRANSITIONS[enrollment.status]?.[targetStatus];

    if (!action) {
      throw new ConflictError(
        `An enrollment cannot move from ${enrollment.status} to ${targetStatus}`,
        INVALID_ENROLLMENT_TRANSITION_CODE,
      );
    }

    const reason = data?.reason;

    return prisma.$transaction(async (tx) => {
      // Compare-and-set. The predicate repeats the ownership scope and adds the
      // status this request observed, so a transition that committed in between —
      // or a class transferred to another teacher — matches no row and affects
      // none, instead of silently overwriting newer state. `updateMany` reports
      // how many rows it matched through `{ count }`.
      const { count } = await tx.enrollment.updateMany({
        where: {
          id: enrollment.id,
          status: enrollment.status,
          classGroup: { teacherId: actingTeacherId },
        },
        data: {
          // `ACTIVE` clears `endedAt`; both terminal states stamp it (BR-2.3).
          // `updatedAt` is set by hand because `@updatedAt` fires on `update` and
          // `upsert` only, never on a bulk write — without it this write would
          // stop maintaining the column the previous `update` maintained.
          status: targetStatus,
          endedAt: targetStatus === 'ACTIVE' ? null : new Date(),
          updatedAt: new Date(),
        },
      });

      if (count !== 1) {
        // The observed state is gone, so nothing was written and no audit row is
        // produced; this throw rolls the transaction back.
        throw enrollmentStateChanged(enrollment.status, targetStatus);
      }

      const updated = await tx.enrollment.findUnique({
        where: { id: enrollment.id },
        select: ENROLLMENT_DTO_SELECT,
      });

      if (!updated) {
        // Unreachable while this transaction holds the row lock, but a vanished
        // row must never be reported as a successful transition.
        throw enrollmentStateChanged(enrollment.status, targetStatus);
      }

      await AuditService.log(
        {
          userId: actingTeacherId,
          action,
          ipAddress: actor?.ipAddress,
          userAgent: actor?.userAgent,
          // Identifiers and the transition only. `reason` is client-supplied
          // free text, which the contract asks to be recorded and which the
          // enrollment row has nowhere to store; no credential is ever included.
          details: {
            enrollmentId: updated.id,
            studentProfileId: updated.studentProfileId,
            classGroupId: updated.classGroupId,
            from: enrollment.status,
            to: updated.status,
            reason: reason ?? null,
          },
        },
        tx,
        // Strict, and only here: a transition that cannot be audited must not
        // commit. The insert failure propagates out of this call, the
        // transaction above rejects, and the status update is rolled back with
        // it, so the ledger can never silently lose a lifecycle change. Every
        // other `AuditService.log` call keeps the default swallow behaviour.
        { strict: true },
      );

      return updated;
    });
  }
}
