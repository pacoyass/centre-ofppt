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
 * Class business logic — `business_rules.md` BR-1.x, `api_contracts.md` § 2.
 *
 * Ownership model (`DEC-1`): a class belongs to exactly one teacher through
 * `ClassGroup.teacherId` (BR-1.1). Every method here re-checks that invariant
 * against the acting teacher and fails closed with the same `404` the
 * `loadOwnedClass` guard produces, so a direct service call cannot read or
 * write another teacher's class even if a route were mis-wired.
 *
 * Deletion: BR-1.8 **[C]** states a class can never be hard-deleted through the
 * API, and every child relation (`Enrollment`, `AssessmentVersionClass`,
 * `ImportBatch`) is `onDelete: Restrict`. There is therefore no `deleteClass`
 * here and no `DELETE` route — archiving (BR-1.5) is the supported behaviour.
 *
 * The counters the contract publishes come from one `_count` selection on the
 * page read and from `count({ where })` reads on the detail read; the roster is
 * a separate bounded read.
 */

/**
 * The read-only roster is bounded so one class cannot turn a detail request
 * into an unbounded response. `studentCount` still reports the true total, so
 * a caller can tell the list was capped.
 */
const ROSTER_MAX = 200;

/**
 * Re-asserts ownership on a row that a guard already loaded.
 *
 * @param {object|null|undefined} classGroup
 * @param {string} teacherId
 * @throws {NotFoundError} when the row is absent or belongs to someone else
 */
function assertOwnedBy(classGroup, teacherId) {
  if (!classGroup || classGroup.teacherId !== teacherId) {
    throw new NotFoundError('Class not found');
  }
}

/**
 * The constraint identifiers a unique violation exposes.
 *
 * Prisma ORM 7 reports a duplicate key as `P2002`, with `meta.target` naming the
 * offending model fields (`teacherId`, `nameNormalized` or `code`). A string
 * target is accepted too, so a driver that reports the constraint name still
 * lands in the documented bucket.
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
 * Translates a unique-constraint violation into the documented `409`.
 *
 * `ClassGroup` has two per-teacher unique keys (BR-1.2 name, BR-1.3 code), so
 * the offending pair — not just "unique violation" — decides the message.
 * Anything that is not a unique violation is re-thrown untouched.
 *
 * @param {unknown} error
 * @returns {never}
 */
function rethrowWriteError(error) {
  if (error?.code !== 'P2002') throw error;

  const fields = uniqueTarget(error);

  if (fields.includes('code')) {
    throw new ConflictError(
      'A class with this code already exists',
      'CLASS_CODE_TAKEN',
    );
  }

  throw new ConflictError(
    'A class with this name already exists',
    'CLASS_NAME_TAKEN',
  );
}

/**
 * Maps the API sort field onto a Prisma `orderBy` object.
 *
 * `name` sorts on `nameNormalized` so ordering matches BR-1.2's case-insensitive
 * uniqueness instead of PostgreSQL's case-sensitive collation. `students` sorts
 * on the to-many relation's count, which Prisma expresses as `_count` inside
 * `orderBy`.
 *
 * @param {'name'|'createdAt'|'students'} sort
 * @param {'asc'|'desc'} order
 * @returns {object} the `orderBy` selector
 */
function toOrderBy(sort, order) {
  const direction = order === 'asc' ? 'asc' : 'desc';

  if (sort === 'students') {
    return { enrollments: { _count: direction } };
  }

  if (sort === 'name') {
    return { nameNormalized: direction };
  }

  return { createdAt: direction };
}

/**
 * Reads the two counters the class payload publishes.
 *
 * A relation count is not an aggregate field, so "the count of *this* class" is
 * two independent `count({ where })` reads; the detail payload builds its
 * `_count` from these.
 *
 * @param {string} classGroupId
 * @returns {Promise<{enrollments: number, versionClasses: number}>}
 */
async function loadCounts(classGroupId) {
  const [enrollments, versionClasses] = await Promise.all([
    prisma.enrollment.count({ where: { classGroupId } }),
    prisma.assessmentVersionClass.count({ where: { classGroupId } }),
  ]);

  return { enrollments, versionClasses };
}

/**
 * Attaches the `_count` shape the serializers read to a single class row.
 *
 * @param {object} classGroup
 * @returns {Promise<object>}
 */
async function withCounts(classGroup) {
  const counts = await loadCounts(classGroup.id);
  return { ...classGroup, _count: counts };
}

/** The enrollment columns the roster entry DTO publishes. */
const ROSTER_ENROLLMENT_SELECT = {
  id: true,
  studentProfileId: true,
  status: true,
  enrolledAt: true,
  endedAt: true,
};

/**
 * The list filter, shared by the page read and its total.
 *
 * Both reads must filter identically or `total` stops describing the page, so
 * the predicate is built once and applied twice rather than written twice.
 *
 * @param {{teacherId: string, status: string, search?: string}} filter
 * @returns {object} the Prisma `where` filter
 */
function listWhere({ teacherId, status, search }) {
  const where = { teacherId };

  if (status !== 'ALL') where.status = status;

  if (search !== undefined) {
    // `contains` adds no wildcards of its own and Prisma does not escape the
    // term, so a `%` or `_` a caller types still acts as a wildcard — exactly
    // the behaviour the previous `ilike` pattern had.
    where.OR = [
      { name: { contains: search, mode: 'insensitive' } },
      { code: { contains: search, mode: 'insensitive' } },
    ];
  }

  return where;
}

export class ClassService {
  /**
   * Lists the acting teacher's classes.
   *
   * @param {object} params
   * @param {string} params.teacherId from `req.user.userId`, never the client
   * @param {number} [params.page]
   * @param {number} [params.limit]
   * @param {'ACTIVE'|'ARCHIVED'|'ALL'} [params.status] default `ACTIVE`
   * @param {string} [params.search] matches name or code, case-insensitively
   * @param {'name'|'createdAt'|'students'} [params.sort]
   * @param {'asc'|'desc'} [params.order]
   * @returns {Promise<{items: object[], total: number, page: number, limit: number}>}
   */
  static async listClasses({
    teacherId,
    page = 1,
    limit = 20,
    status = 'ACTIVE',
    search,
    sort = 'createdAt',
    order = 'desc',
  } = {}) {
    if (typeof teacherId !== 'string' || teacherId.length === 0) {
      throw new UnauthorizedError(
        'An authenticated teacher is required to list classes',
        'AUTH_MISSING',
      );
    }

    // `contains` is the case-insensitive substring match (`mode: 'insensitive'`),
    // and it adds no wildcards of its own, so the term is passed through
    // unchanged: a `%` or `_` a caller types still acts as a wildcard.
    const filter = listWhere({ teacherId, status, search });

    const [items, total] = await Promise.all([
      prisma.classGroup.findMany({
        where: filter,
        orderBy: toOrderBy(sort, order),
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.classGroup.count({ where: filter }),
    ]);

    // The serializers read `_count`, so it is built here — but not with Prisma's
    // `_count: { select }` argument. That argument is rejected by the installed
    // client (`PrismaClientValidationError`), which is why `getClassDetail` has
    // always counted with two `count({ where })` reads (`loadCounts`). One
    // `groupBy` per relation keeps this a fixed two queries instead of two per
    // row: the rows themselves are already loaded.
    if (items.length > 0) {
      const ids = items.map((item) => item.id);
      const [enrollmentCounts, versionCounts] = await Promise.all([
        prisma.enrollment.groupBy({
          by: ['classGroupId'],
          where: { classGroupId: { in: ids } },
          _count: { _all: true },
        }),
        prisma.assessmentVersionClass.groupBy({
          by: ['classGroupId'],
          where: { classGroupId: { in: ids } },
          _count: { _all: true },
        }),
      ]);

      const byClass = (rows) =>
        new Map(rows.map((row) => [row.classGroupId, row._count._all]));
      const enrollments = byClass(enrollmentCounts);
      const versions = byClass(versionCounts);

      for (const item of items) {
        item._count = {
          enrollments: enrollments.get(item.id) ?? 0,
          versionClasses: versions.get(item.id) ?? 0,
        };
      }
    }

    return { items, total, page, limit };
  }

  /**
   * Reads one owned class with its counters and a bounded read-only roster.
   *
   * @param {object} params
   * @param {string} params.teacherId
   * @param {string} params.classId
   * @returns {Promise<object>}
   */
  static async getClassDetail({ teacherId, classId } = {}) {
    if (typeof teacherId !== 'string' || teacherId.length === 0) {
      throw new UnauthorizedError(
        'An authenticated teacher is required to read a class',
        'AUTH_MISSING',
      );
    }

    if (typeof classId !== 'string' || classId.length === 0) {
      throw new BadRequestError('A class identifier is required');
    }

    // Scoped by teacher in the query itself: a foreign id simply does not match,
    // which is the 404-not-403 policy the ownership guard also applies.
    const classGroup = await prisma.classGroup.findFirst({
      where: { id: classId, teacherId },
    });

    if (!classGroup) throw new NotFoundError('Class not found');

    // Ordered and capped in the database (`orderBy`/`take`), so the roster bound
    // is not applied after an unbounded read.
    const [enrollments, counts] = await Promise.all([
      prisma.enrollment.findMany({
        where: { classGroupId: classGroup.id },
        select: {
          ...ROSTER_ENROLLMENT_SELECT,
          studentProfile: {
            select: { studentNumber: true, firstName: true, lastName: true },
          },
        },
        orderBy: [
          { studentProfile: { lastName: 'asc' } },
          { studentProfile: { firstName: 'asc' } },
        ],
        take: ROSTER_MAX,
      }),
      loadCounts(classGroup.id),
    ]);

    return { ...classGroup, enrollments, _count: counts };
  }

  /**
   * Creates a class for the acting teacher (BR-1.4: created `ACTIVE`).
   *
   * @param {object} params
   * @param {string} params.teacherId
   * @param {{name: string, code?: string|null, description?: string|null,
   *   academicYearId?: string|null}} params.data validated body
   * @param {{ipAddress?: string, userAgent?: string}} [params.actor]
   * @returns {Promise<object>} the created row including counters
   */
  static async createClass({ teacherId, data, actor } = {}) {
    if (typeof teacherId !== 'string' || teacherId.length === 0) {
      throw new UnauthorizedError(
        'An authenticated teacher is required to create a class',
        'AUTH_MISSING',
      );
    }

    if (!data || typeof data.name !== 'string') {
      throw new BadRequestError('A class name is required');
    }

    const name = data.name.trim();
    if (name.length === 0)
      throw new BadRequestError('A class name is required');

    // A reference to another teacher's academic year is rejected as a bad
    // request rather than silently dropped, so a client never believes the
    // class was filed under a year it does not own.
    if (data.academicYearId) {
      const academicYear = await prisma.academicYear.findFirst({
        where: { id: data.academicYearId, teacherId },
        select: { id: true },
      });

      if (!academicYear) {
        throw new BadRequestError('The selected academic year does not exist');
      }
    }

    let created;
    try {
      created = await prisma.classGroup.create({
        data: {
          teacherId,
          name,
          // BR-1.2 — uniqueness authority is the normalized column.
          nameNormalized: name.toLowerCase(),
          code: data.code ?? null,
          description: data.description ?? null,
          status: 'ACTIVE',
          academicYearId: data.academicYearId ?? null,
        },
      });
    } catch (error) {
      rethrowWriteError(error);
    }

    const withCounters = await withCounts(created);

    await AuditService.log({
      userId: teacherId,
      action: AuditAction.CLASS_CREATED,
      ipAddress: actor?.ipAddress,
      userAgent: actor?.userAgent,
      details: {
        classGroupId: created.id,
        name: created.name,
        code: created.code,
        academicYearId: created.academicYearId,
      },
    });

    return withCounters;
  }

  /**
   * Updates the editable fields of an owned, still-active class.
   *
   * @param {object} params
   * @param {string} params.teacherId
   * @param {object} params.classGroup row loaded by `loadOwnedClass`
   * @param {{name?: string, code?: string|null, description?: string|null}} params.data
   * @param {{ipAddress?: string, userAgent?: string}} [params.actor]
   * @returns {Promise<object>}
   */
  static async updateClass({ teacherId, classGroup, data, actor } = {}) {
    assertOwnedBy(classGroup, teacherId);

    // BR-1.6/BR-1.9: editing is an active-class operation. Restore first.
    if (classGroup.status === 'ARCHIVED') {
      throw new ConflictError(
        'Archived classes cannot be edited. Restore the class first.',
        'CLASS_ARCHIVED',
      );
    }

    if (!data || Object.keys(data).length === 0) {
      throw new BadRequestError('At least one field must be provided');
    }

    const payload = {};
    const changed = [];

    if (data.name !== undefined) {
      payload.name = data.name;
      payload.nameNormalized = data.name.trim().toLowerCase();
      changed.push('name');
    }

    if (data.code !== undefined) {
      payload.code = data.code;
      changed.push('code');
    }

    if (data.description !== undefined) {
      payload.description = data.description;
      changed.push('description');
    }

    let updated;
    try {
      updated = await prisma.classGroup.update({
        where: { id: classGroup.id },
        data: payload,
      });
    } catch (error) {
      rethrowWriteError(error);
    }

    const withCounters = await withCounts(updated);

    await AuditService.log({
      userId: teacherId,
      action: AuditAction.CLASS_UPDATED,
      ipAddress: actor?.ipAddress,
      userAgent: actor?.userAgent,
      details: {
        classGroupId: updated.id,
        changedFields: changed,
        name: updated.name,
        code: updated.code,
      },
    });

    return withCounters;
  }

  /**
   * Archives a class (BR-1.5): sets `status = ARCHIVED` and `archivedAt = now()`.
   * Allowed even when the class has students and graded attempts, because the
   * rows are never deleted.
   *
   * Idempotent as the contract requires: archiving an archived class returns the
   * current state and writes no second audit entry.
   *
   * @param {object} params
   * @param {string} params.teacherId
   * @param {object} params.classGroup
   * @param {{ipAddress?: string, userAgent?: string}} [params.actor]
   * @returns {Promise<object>}
   */
  static async archiveClass({ teacherId, classGroup, actor } = {}) {
    assertOwnedBy(classGroup, teacherId);

    if (classGroup.status === 'ARCHIVED') return classGroup;

    const archived = await prisma.classGroup.update({
      where: { id: classGroup.id },
      data: {
        status: 'ARCHIVED',
        archivedAt: new Date(),
      },
    });

    const withCounters = await withCounts(archived);

    await AuditService.log({
      userId: teacherId,
      action: AuditAction.CLASS_ARCHIVED,
      ipAddress: actor?.ipAddress,
      userAgent: actor?.userAgent,
      details: { classGroupId: archived.id, name: archived.name },
    });

    return withCounters;
  }

  /**
   * Restores an archived class (BR-1.7): `status = ACTIVE`, `archivedAt` cleared.
   *
   * `api_contracts.md` also lists a `409` for "an active class with the same
   * normalized name already exists". That state is unreachable here: BR-1.2's
   * uniqueness is `@@unique([teacherId, nameNormalized])` across *all* statuses,
   * so a teacher can never hold two rows with the same normalized name. The
   * write is still guarded by `rethrowWriteError` for the same defensive reason
   * as create/update.
   *
   * @param {object} params
   * @param {string} params.teacherId
   * @param {object} params.classGroup
   * @param {{ipAddress?: string, userAgent?: string}} [params.actor]
   * @returns {Promise<object>}
   */
  static async restoreClass({ teacherId, classGroup, actor } = {}) {
    assertOwnedBy(classGroup, teacherId);

    if (classGroup.status !== 'ARCHIVED') {
      throw new ConflictError(
        'Only archived classes can be restored',
        'CLASS_NOT_ARCHIVED',
      );
    }

    let restored;
    try {
      restored = await prisma.classGroup.update({
        where: { id: classGroup.id },
        data: {
          status: 'ACTIVE',
          archivedAt: null,
        },
      });
    } catch (error) {
      rethrowWriteError(error);
    }

    const withCounters = await withCounts(restored);

    await AuditService.log({
      userId: teacherId,
      action: AuditAction.CLASS_RESTORED,
      ipAddress: actor?.ipAddress,
      userAgent: actor?.userAgent,
      details: { classGroupId: restored.id, name: restored.name },
    });

    return withCounters;
  }
}
