import prisma from '../../../core/config/prisma.js';
import { BadRequestError, NotFoundError } from '../../../core/errors/errors.js';
import {
  AuditAction,
  AuditService,
} from '../../../core/utils/audit.service.js';
import { PlatformStatsService } from './platform-stats.service.js';
import { PlatformUsersService } from './platform-users.service.js';

/**
 * Calendar days the growth series covers, including the generation day.
 *
 * A constant rather than an inline `30`: the window is part of the response
 * contract (`growth.windowDays`), so it is stated once and echoed back.
 */
const GROWTH_WINDOW_DAYS = 30;

/**
 * Densifies the sparse per-day signup series into a fixed calendar window.
 *
 * `PlatformStatsService.getStats()` returns `signupsByDay` with **only the days
 * that held a signup** - a sparse series, by design. A chart needs every day, so
 * the window is materialized here, in the projection, and nowhere else.
 *
 * The distinction this function exists to keep:
 *
 * - A `0` it emits is a **measured** zero. The caller only reaches this point
 *   after a successful `getStats()` read, and every day in the window sits inside
 *   that read (`createdAt >= now - 30d` covers the 30 calendar days ending today),
 *   so "no row for that day" really does mean no signup that day.
 * - A read that never happened produces no window at all. `null` in, `null` out -
 *   never 30 zeros standing in for a failed or corrupt read, which is the defect
 *   this codebase removed from the admin dashboard.
 *
 * One known and deliberate inexactness: this is a **calendar-day** window, while
 * `onboarding.newUsers30d` is a rolling 30x24h count. An account created in the
 * hours before the first bucket is counted there and not here, so the two may
 * differ by a handful. They answer slightly different questions and the console
 * must not present them as the same figure.
 *
 * @param {unknown} sparseSeries `signupsByDay` from the stats payload
 * @param {Date} endDate the instant the snapshot was generated
 * @param {number} [windowDays] calendar days to emit, ending on `endDate`
 * @returns {{ windowDays: number, series: Array<{date: string, count: number}> } | null}
 *   `null` when the source is absent or unusable - never a fabricated series
 */
function buildGrowthWindow(
  sparseSeries,
  endDate,
  windowDays = GROWTH_WINDOW_DAYS,
) {
  if (!Array.isArray(sparseSeries)) return null;

  const byDate = new Map();
  for (const point of sparseSeries) {
    if (!point || typeof point.date !== 'string') continue;

    const { count } = point;
    if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) {
      continue;
    }

    const at = new Date(point.date);
    if (Number.isNaN(at.getTime())) continue;

    const date = at.toISOString().split('T')[0];
    byDate.set(date, (byDate.get(date) ?? 0) + count);
  }

  // A non-empty series where no single point is usable is corrupt data, not an
  // empty platform: emitting the window would invent 30 days the read never
  // reported. An actually empty array is different - that is a successful read
  // of a platform where nobody signed up - and it densifies to 30 real zeros.
  if (sparseSeries.length > 0 && byDate.size === 0) return null;

  const endOfWindow = Date.UTC(
    endDate.getUTCFullYear(),
    endDate.getUTCMonth(),
    endDate.getUTCDate(),
  );
  const dayMs = 24 * 60 * 60 * 1000;

  const series = [];
  for (let offset = windowDays - 1; offset >= 0; offset -= 1) {
    const date = new Date(endOfWindow - offset * dayMs)
      .toISOString()
      .split('T')[0];
    series.push({ date, count: byDate.get(date) ?? 0 });
  }

  return { windowDays, series };
}

/**
 * SuperAdminService handles platform-level user and RBAC management.
 * Only accessible to users with the SUPERADMIN role.
 */
export class SuperAdminService {
  // ---------------------------------------------------------------------------
  // PLATFORM OVERVIEW (read-only governance counters)
  // ---------------------------------------------------------------------------

  /**
   * Governance counters for the SUPERADMIN console.
   *
   * This is a **projection** of `PlatformStatsService.getStats()`, deliberately
   * not a second computation: the platform counts each bucket in exactly one
   * place, so `/admin` and `/superadmin` can never report different numbers for
   * the same question. The field list below is explicit - a bucket added to the
   * shared payload is not silently published here.
   *
   * Semantics, which is why the console reads this projection instead of the
   * admin payload directly:
   *
   * - `accounts.live` is the population that exists now (`deletedAt: null`) and
   *   is exactly `active + suspended`. `accounts.historical` is the unfiltered
   *   row count, which includes soft-deleted accounts and therefore never equals
   *   the buckets' sum. A console that labelled the unfiltered count "Total
   *   accounts" would overstate the platform by every account ever deleted.
   * - `access.mfaAdoptionRate` divides by `live`, not by `historical`, so the
   *   rate matches the `mfaEnabled of live` figure rendered next to it.
   * - `accounts.unverified` is `live - emailVerified`; `emailVerified` is itself
   *   counted over live accounts, so this can never go negative.
   *
   * Read-only: every figure comes from `count()` statements.
   */
  static async getPlatformOverview() {
    const stats = await PlatformStatsService.getStats();

    // One clock reading for both the stamp and the window: the series must end on
    // the day it claims to end on, and a second `new Date()` a millisecond later
    // could straddle a UTC midnight and shift the whole window by a day.
    const generatedAt = new Date();
    const live = stats.liveUsers;

    return {
      // Stamped so a console can show how stale the snapshot is, exactly like
      // the academic overview does.
      generatedAt: generatedAt.toISOString(),
      accounts: {
        live,
        historical: stats.totalUsers,
        active: stats.activeUsers,
        suspended: stats.inactiveUsers,
        locked: stats.lockedUsers,
        unverified: live - stats.emailVerified,
      },
      access: {
        mfaEnabled: stats.mfaEnabled,
        mfaAdoptionRate:
          live > 0 ? Math.round((stats.mfaEnabled / live) * 100) : 0,
        activeSessions: stats.activeSessions,
      },
      onboarding: {
        newUsers24h: stats.newUsers24h,
        newUsers7d: stats.newUsers7d,
        newUsers30d: stats.newUsers30d,
      },
      security: {
        failedLogins24h: stats.failedLogins24h,
      },
      // Built from the rows `getStats()` already read: no additional query.
      // `null` when that read supplied no usable series, so a consumer renders
      // "unavailable" instead of a flat line at zero.
      growth: buildGrowthWindow(stats.signupsByDay, generatedAt),
    };
  }

  // ---------------------------------------------------------------------------
  // USER MANAGEMENT (SUPERADMIN-owned routes)
  // ---------------------------------------------------------------------------

  /**
   * A page of platform accounts for the SUPERADMIN console.
   *
   * Delegated to `PlatformUsersService`, which is also what `/api/admin/users`
   * reads: this console gets its own URL without owning a second read, so the two
   * surfaces cannot list different accounts for the same question. The read is
   * platform-wide and excludes soft-deleted accounts, which is what the admin
   * route does for a platform administrator too.
   *
   * @param {number} [page]
   * @param {number} [limit]
   * @param {object} [filters] as produced by `parseUserListFilters`
   */
  static async getUsers(page = 1, limit = 10, filters = {}) {
    return PlatformUsersService.getUsers(page, limit, filters);
  }

  /**
   * The master list, with each account's five most recent devices.
   *
   * Delegated for the reason `getUsers` is: one read, two routes.
   */
  static async listAllUsers(page = 1, limit = 10, filters = {}) {
    return PlatformUsersService.listAllUsers(page, limit, filters);
  }

  /**
   * Activates or deactivates an account.
   *
   * Delegated to `PlatformUsersService.updateMember`, the same write the admin
   * console's profile update uses, so `UPDATE_MEMBER` is audited by one
   * implementation. The caller still owns the suspension notification and the
   * email; this method performs only the write.
   *
   * @param {string} userId
   * @param {{ name?: string, isActive?: boolean }} updateData
   * @param {string} actorId
   */
  static async updateMember(userId, updateData, actorId) {
    return PlatformUsersService.updateMember(userId, updateData, actorId);
  }

  /**
   * Replaces an account's platform role set with one role.
   *
   * Delegated so the actor rules exist once: only a superadmin may assign a
   * privileged role, and only a superadmin may modify a superadmin. The console
   * passes the full actor, which those rules read.
   *
   * @param {string} userId
   * @param {string} roleId
   * @param {string} actorId
   * @param {object} actor the authenticated principal, as `req.user`
   */
  static async updateUserRole(userId, roleId, actorId, actor) {
    return PlatformUsersService.updateUserRole(userId, roleId, actorId, actor);
  }

  // ---------------------------------------------------------------------------
  // AUDIT TRAIL (SUPERADMIN-owned route)
  // ---------------------------------------------------------------------------

  /**
   * The audit page for the SUPERADMIN console.
   *
   * Delegated to `PlatformStatsService` for the reason the overview is: one read
   * implementation, no second query shape. The console gets its own URL so it
   * never has to depend on an `/admin` path to render.
   *
   * @param {number} [page]
   * @param {number} [limit]
   * @param {'administrative'} [scope]
   */
  static async getAuditLogs(page = 1, limit = 20, scope = undefined) {
    return PlatformStatsService.getAuditLogs(page, limit, scope);
  }

  // ---------------------------------------------------------------------------
  // ACADEMIC OVERVIEW (read-only platform aggregates)
  // ---------------------------------------------------------------------------

  /**
   * Platform-wide academic aggregates for the SUPERADMIN console.
   *
   * Scope and safety (decision A-1-g is unchanged by this method):
   * - This reads aggregates only. It returns no student, teacher, class or
   *   submission record, and no identifier of any kind.
   * - It does NOT grant SUPERADMIN any academic permission and does NOT widen
   *   `authorize('TEACHER')` on the academic routers. Academic operational
   *   routes remain TEACHER-only; this is a separate, additive read surface
   *   mounted on the SUPERADMIN-protected router.
   * - Read-only: every call below is a `count()`. No write is performed.
   *
   * Every figure is derived from the domain model that actually owns it:
   * - students      -> `StudentProfile` rows (the student domain model, which
   *                    is distinct from a `USER`-role account).
   * - teachers      -> `UserRoleAssignment` rows whose role is TEACHER. The
   *                    compound unique `(userId, roleId)` makes one row per
   *                    user, so this is a distinct-account count, not a
   *                    duplicate-inflated one.
   * - classes       -> `ClassGroup`, split by the `ClassStatus` enum.
   * - enrollments   -> `Enrollment`, split by the `EnrollmentStatus` enum.
   * - learning      -> `Assessment`, split by the `AssessmentType` enum.
   * - attempts      -> `Attempt`, split by the `AttemptStatus` enum.
   *
   * The counts run inside a single `$transaction` so the snapshot is
   * internally consistent: the sections cannot describe different instants.
   *
   * @returns {Promise<object>} aggregate snapshot, safe to serialize directly
   */
  static async getAcademicOverview() {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const [
      students,
      teachers,
      classesTotal,
      classesActive,
      classesArchived,
      enrollmentsTotal,
      enrollmentsActive,
      classesWithoutStudents,
      exercises,
      exams,
      publishedAssessments,
      attemptsTotal,
      attemptsInProgress,
      attemptsSubmitted,
      attemptsGraded,
      attemptsExpired,
      submittedLast7Days,
    ] = await prisma.$transaction([
      // People. `StudentProfile` is the student domain model; a USER-role
      // account without a profile is not a student.
      prisma.studentProfile.count(),
      prisma.userRoleAssignment.count({ where: { role: { name: 'TEACHER' } } }),

      // Classes. `ClassStatus` is ACTIVE | ARCHIVED, so "active" is exact.
      prisma.classGroup.count(),
      prisma.classGroup.count({ where: { status: 'ACTIVE' } }),
      prisma.classGroup.count({ where: { status: 'ARCHIVED' } }),

      // Enrollments. "Valid" is an ACTIVE enrollment; WITHDRAWN and COMPLETED
      // rows are retained history and are deliberately not counted as current.
      prisma.enrollment.count(),
      prisma.enrollment.count({ where: { status: 'ACTIVE' } }),
      // A class with no ACTIVE enrollment. Relation filter, so this cannot
      // double-count a class that simply has history.
      prisma.classGroup.count({
        where: { enrollments: { none: { status: 'ACTIVE' } } },
      }),

      // Learning content. `AssessmentType` is EXERCISE | EXAM.
      prisma.assessment.count({ where: { type: 'EXERCISE' } }),
      prisma.assessment.count({ where: { type: 'EXAM' } }),
      prisma.assessment.count({ where: { status: 'PUBLISHED' } }),

      // Attempts. VOID is an invalidation state, so it is excluded from every
      // figure: counting voided attempts as activity would overstate usage.
      // `total` therefore equals inProgress + submitted + graded + expired.
      prisma.attempt.count({ where: { status: { not: 'VOID' } } }),
      prisma.attempt.count({ where: { status: 'IN_PROGRESS' } }),
      prisma.attempt.count({ where: { status: 'SUBMITTED' } }),
      prisma.attempt.count({ where: { status: 'GRADED' } }),
      prisma.attempt.count({ where: { status: 'EXPIRED' } }),
      // Recent activity, from a real persisted timestamp (`submittedAt`),
      // not from an inferred or synthesized event.
      prisma.attempt.count({
        where: { status: { not: 'VOID' }, submittedAt: { gte: since } },
      }),
    ]);

    return {
      generatedAt: new Date().toISOString(),
      people: {
        students,
        teachers,
      },
      classes: {
        total: classesTotal,
        active: classesActive,
        archived: classesArchived,
      },
      enrollments: {
        total: enrollmentsTotal,
        active: enrollmentsActive,
        classesWithoutStudents,
      },
      learning: {
        exercises,
        exams,
        published: publishedAssessments,
      },
      attempts: {
        total: attemptsTotal,
        inProgress: attemptsInProgress,
        submitted: attemptsSubmitted,
        graded: attemptsGraded,
        expired: attemptsExpired,
        submittedLast7Days,
      },
    };
  }

  // ---------------------------------------------------------------------------
  // PERMISSION MANAGEMENT
  // ---------------------------------------------------------------------------

  /**
   * Returns all permissions in the system.
   */
  static async getPermissions() {
    // Compound sort: resource first, then action, as a single ordered read.
    return await prisma.permission.findMany({
      orderBy: [{ resource: 'asc' }, { action: 'asc' }],
    });
  }

  /**
   * Creates a new permission. Permissions are keyed by resource + action pair.
   * @example createPermission({ resource: "users", action: "read", description: "View users" })
   */
  static async createPermission({ resource, action, description }) {
    if (!resource?.trim() || !action?.trim()) {
      throw new BadRequestError('resource and action are required');
    }

    const name = `${resource.toLowerCase()}:${action.toLowerCase()}`;

    const existing = await prisma.permission.findFirst({ where: { name } });
    if (existing) {
      throw new BadRequestError(`Permission '${name}' already exists`);
    }

    return prisma.permission.create({
      data: {
        name,
        resource: resource.toLowerCase().trim(),
        action: action.toLowerCase().trim(),
        description: description?.trim() || null,
      },
    });
  }

  /**
   * Deletes a permission by ID, and cascades to all role-permission mappings.
   */
  static async deletePermission(permissionId, actorId) {
    const permission = await prisma.permission.findUnique({
      where: { id: permissionId },
    });

    if (!permission) {
      throw new NotFoundError(`Permission '${permissionId}' not found`);
    }

    // A row that vanished between the read and the write surfaces as P2025 from
    // the client, and the error middleware masks it as a 500 — a delete that
    // removed nothing must not report success.
    await prisma.permission.delete({ where: { id: permissionId } });

    await AuditService.log({
      userId: actorId,
      action: AuditAction.PERMISSION_REVOKED,
      details: { deletedPermission: permission.name },
    });

    return permission;
  }

  // ---------------------------------------------------------------------------
  // ROLE + PERMISSION ASSIGNMENT
  // ---------------------------------------------------------------------------

  /**
   * Returns a specific role with its full permission list.
   */
  static async getRoleWithPermissions(roleId) {
    // The two relation levels are read flat and joined here: the role's
    // permission links in `createdAt` order, then the permissions themselves.
    const role = await prisma.userRole.findUnique({ where: { id: roleId } });

    if (!role) {
      throw new NotFoundError(`Role '${roleId}' not found`);
    }

    const links = await prisma.rolePermission.findMany({
      where: { roleId },
      orderBy: { createdAt: 'asc' },
    });

    const permissionIds = [...new Set(links.map((link) => link.permissionId))];
    const permissions =
      permissionIds.length === 0
        ? []
        : await prisma.permission.findMany({
            where: { id: { in: permissionIds } },
          });
    const permissionById = new Map(
      permissions.map((permission) => [permission.id, permission]),
    );

    return {
      ...role,
      permissions: links.map((link) => permissionById.get(link.permissionId)),
    };
  }

  /**
   * Assigns a permission to a role. Idempotent — silently succeeds if already assigned.
   */
  static async assignPermissionToRole(roleId, permissionId, actorId) {
    const [role, permission] = await Promise.all([
      prisma.userRole.findUnique({ where: { id: roleId } }),
      prisma.permission.findUnique({ where: { id: permissionId } }),
    ]);

    if (!role) throw new NotFoundError(`Role '${roleId}' not found`);
    if (!permission)
      throw new NotFoundError(`Permission '${permissionId}' not found`);

    // Upsert on the `@@unique([roleId, permissionId])` compound key keeps the
    // grant idempotent; an empty `update` leaves an existing row untouched.
    await prisma.rolePermission.upsert({
      where: { roleId_permissionId: { roleId, permissionId } },
      create: { roleId, permissionId },
      update: {},
    });

    await AuditService.log({
      userId: actorId,
      action: AuditAction.PERMISSION_GRANTED,
      details: { role: role.name, permission: permission.name },
    });

    return { role: role.name, permission: permission.name, assigned: true };
  }

  /**
   * Removes a permission from a role.
   */
  static async revokePermissionFromRole(roleId, permissionId, actorId) {
    const [role, permission] = await Promise.all([
      prisma.userRole.findUnique({ where: { id: roleId } }),
      prisma.permission.findUnique({ where: { id: permissionId } }),
    ]);

    if (!role) throw new NotFoundError(`Role '${roleId}' not found`);
    if (!permission)
      throw new NotFoundError(`Permission '${permissionId}' not found`);

    // A grant that is not there surfaces as P2025 from the client; nothing
    // catches it, so the caller sees the masked 500 rather than a success.
    await prisma.rolePermission.delete({
      where: { roleId_permissionId: { roleId, permissionId } },
    });

    await AuditService.log({
      userId: actorId,
      action: AuditAction.PERMISSION_REVOKED,
      details: { role: role.name, permission: permission.name },
    });

    return { role: role.name, permission: permission.name, revoked: true };
  }

  // ---------------------------------------------------------------------------
  // ROLE MANAGEMENT
  // ---------------------------------------------------------------------------

  /**
   * Returns all roles with their permission counts.
   */
  static async getAllRoles() {
    // The two link tables are counted in PostgreSQL and returned as one row per
    // roleId. Reading them flat and tallying in JS produced the same numbers,
    // but moved every assignment row out of the database on every call - 66 rows
    // today, and one row per assignment as the platform grows - to compute at
    // most one integer per role. `groupBy … _count` answers the same question
    // with a bounded number of rows.
    //
    // The semantics are unchanged, deliberately: every row is counted, with no
    // join to `users` and no `deletedAt` filter, exactly as the flat reads did.
    // Filtering here would silently change a figure four pages render.
    const [roles, permissionGroups, assignmentGroups] = await Promise.all([
      prisma.userRole.findMany({ orderBy: { name: 'asc' } }),
      prisma.rolePermission.groupBy({ by: ['roleId'], _count: { _all: true } }),
      prisma.userRoleAssignment.groupBy({
        by: ['roleId'],
        _count: { _all: true },
      }),
    ]);

    const totalsByRole = (groups) =>
      new Map(groups.map((group) => [group.roleId, group._count._all]));

    const permissionCounts = totalsByRole(permissionGroups);
    const assignmentCounts = totalsByRole(assignmentGroups);

    return roles.map((role) => ({
      ...role,
      _count: {
        permissions: permissionCounts.get(role.id) ?? 0,
        assignments: assignmentCounts.get(role.id) ?? 0,
      },
    }));
  }

  /**
   * Creates a new custom role.
   */
  static async createRole({ name, description }, actorId) {
    if (!name?.trim()) throw new BadRequestError('Role name is required');

    const normalizedName = name.toUpperCase().trim().replace(/\s+/g, '_');

    const existing = await prisma.userRole.findFirst({
      where: { name: normalizedName },
    });
    if (existing)
      throw new BadRequestError(`Role '${normalizedName}' already exists`);

    const role = await prisma.userRole.create({
      data: {
        name: normalizedName,
        description: description?.trim() || null,
        isSystem: false,
      },
    });

    await AuditService.log({
      userId: actorId,
      action: AuditAction.UPDATE_ROLE,
      details: { action: 'create_role', roleName: role.name },
    });

    return role;
  }

  /**
   * Updates a non-system role's name, description, and/or permission assignments.
   * Replaces all existing permission assignments with the given set if provided.
   */
  static async updateRole(
    roleId,
    { name, description, permissionIds },
    actorId,
  ) {
    const role = await prisma.userRole.findUnique({ where: { id: roleId } });

    if (!role) throw new NotFoundError(`Role '${roleId}' not found`);
    if (role.isSystem)
      throw new BadRequestError('System roles cannot be modified');

    const normalizedName = name?.trim()
      ? name.toUpperCase().trim().replace(/\s+/g, '_')
      : undefined;

    if (normalizedName && normalizedName !== role.name) {
      const existing = await prisma.userRole.findFirst({
        where: { name: normalizedName },
      });
      if (existing)
        throw new BadRequestError(`Role '${normalizedName}' already exists`);
    }

    const data = {};
    if (normalizedName) data.name = normalizedName;
    if (description !== undefined)
      data.description = description?.trim() || null;

    const updated = await prisma.userRole.update({
      where: { id: roleId },
      data,
    });

    // Replace permission assignments if permissionIds provided
    if (Array.isArray(permissionIds)) {
      await prisma.rolePermission.deleteMany({ where: { roleId } });
      if (permissionIds.length > 0) {
        // `skipDuplicates` makes a repeated id in the payload a no-op instead
        // of a unique-constraint failure.
        await prisma.rolePermission.createMany({
          data: permissionIds.map((permissionId) => ({ roleId, permissionId })),
          skipDuplicates: true,
        });
      }
    }

    await AuditService.log({
      userId: actorId,
      action: AuditAction.UPDATE_ROLE,
      details: { action: 'update_role', roleId, roleName: updated.name },
    });

    return updated;
  }

  /**
   * Deletes a non-system role, first making sure nobody is left role-less.
   * A-1-g: role membership lives in user_role_assignments; the role's own
   * assignment rows are removed by the foreign key cascade below.
   */
  static async deleteRole(roleId, actorId) {
    const role = await prisma.userRole.findUnique({ where: { id: roleId } });

    if (!role) throw new NotFoundError(`Role '${roleId}' not found`);

    if (role.isSystem) {
      throw new BadRequestError('System roles cannot be deleted');
    }

    const userRole = await prisma.userRole.findFirst({
      where: { name: 'USER' },
    });

    const affected = await prisma.userRoleAssignment.findMany({
      where: { roleId },
      select: { userId: true },
    });

    if (userRole) {
      // Only holders of this role alone are granted USER; a user who keeps
      // another role must not silently gain an extra one.
      for (const { userId } of affected) {
        const total = await prisma.userRoleAssignment.count({
          where: { userId },
        });
        const alreadyUser = await prisma.userRoleAssignment.findFirst({
          where: { userId, roleId: userRole.id },
        });
        if (total <= 1 && !alreadyUser) {
          await prisma.userRoleAssignment.create({
            data: {
              userId,
              roleId: userRole.id,
              assignedById: actorId,
            },
          });
        }
      }
    }

    // A row that vanished between the read and the write surfaces as P2025,
    // which the error middleware masks as a 500.
    await prisma.userRole.delete({ where: { id: roleId } });

    await AuditService.log({
      userId: actorId,
      action: AuditAction.UPDATE_ROLE,
      details: { action: 'delete_role', roleName: role.name },
    });

    return role;
  }
}
