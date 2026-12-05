import prisma from '../../../core/config/prisma.js';
import { roleContextFromUser } from '../../../core/security/roles.js';
import { ADMINISTRATIVE_AUDIT_ACTIONS } from '../../../core/utils/audit.service.js';

/**
 * Platform-wide read counters — the single computation behind both console
 * overviews.
 *
 * Why this module exists: `/api/admin/stats` and the SUPERADMIN console's
 * `/api/superadmin/platform-overview` answer the same governance questions, so
 * they must read the same numbers. Keeping the computation here means neither
 * console owns it and neither has to import the other: `/admin` reports the
 * figures it renders, the SUPERADMIN projection reports the subset it renders,
 * and a bucket can never be counted twice and disagree.
 *
 * Every figure is a `count()` or a bounded read. Nothing here writes, scores,
 * forecasts or simulates.
 */

/**
 * Number of users matching `where`, or every user when it is omitted.
 *
 * @param {object} [where]
 * @returns {Promise<number>}
 */
export function countUsers(where) {
  return prisma.user.count({ where });
}

/**
 * Bulk form of a deep `roleAssignments` include.
 *
 * Two flat reads instead of one deep include: the plan stays bounded to
 * index lookups on a hot admin path. The roles are deliberately read WITHOUT
 * their permission tree — these payloads never carried one, and attaching it
 * would turn every user's `permissions` from `[]` into the real union, which is
 * a change to the response contract rather than a data-access change.
 *
 * @param {string[]} userIds
 * @returns {Promise<Map<string, object[]>>} assignment rows (`role` attached)
 *   keyed by user id; a user with no assignment is absent from the map.
 */
export async function roleAssignmentsByUser(userIds) {
  const byUser = new Map();
  if (userIds.length === 0) return byUser;

  const assignments = await prisma.userRoleAssignment.findMany({
    where: { userId: { in: userIds } },
  });
  if (assignments.length === 0) return byUser;

  const roleIds = [...new Set(assignments.map((row) => row.roleId))];
  const roles = await prisma.userRole.findMany({
    where: { id: { in: roleIds } },
  });
  const roleById = new Map(roles.map((role) => [role.id, role]));

  for (const assignment of assignments) {
    const list = byUser.get(assignment.userId) ?? [];
    list.push({ ...assignment, role: roleById.get(assignment.roleId) ?? null });
    byUser.set(assignment.userId, list);
  }

  return byUser;
}

/**
 * Rebuilds the per-day signup series.
 *
 * The bucket is counted in JS from the `createdAt` values the caller already
 * reads for its 30-day window. The pattern here is the same one the caller
 * applies when it formats the value: `toISOString()`, i.e. UTC. Days with no
 * signup stay absent, and the order is ascending by date.
 *
 * @param {Array<{ createdAt: Date|string }>} rows
 * @returns {Array<{ date: string, count: number }>}
 */
export function buildSignupSeries(rows) {
  const counts = new Map();

  for (const row of rows) {
    const createdAt =
      row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt);
    if (Number.isNaN(createdAt.getTime())) continue;

    const date = createdAt.toISOString().split('T')[0];
    counts.set(date, (counts.get(date) ?? 0) + 1);
  }

  return [...counts.entries()]
    .sort(([left], [right]) => (left < right ? -1 : 1))
    .map(([date, count]) => ({ date, count }));
}

export class PlatformStatsService {
  /**
   * Fetches a page of audit logs.
   *
   * @param {number} [page]
   * @param {number} [limit]
   * @param {'administrative'} [scope] `administrative` restricts the page to the
   *   actions an administrator performs on identities and access (see
   *   `ADMINISTRATIVE_AUDIT_ACTIONS`). No scope means the whole trail, which is
   *   what the Audit Logs page renders. The filter is applied to the count as
   *   well, so `pagination.total` describes the filtered set rather than the
   *   table: a caller that saw "312 events" while showing 3 administrative ones
   *   would be told the wrong thing about the page it can scroll.
   */
  static async getAuditLogs(page = 1, limit = 20, scope = undefined) {
    const skip = (page - 1) * limit;
    const where =
      scope === 'administrative'
        ? { action: { in: ADMINISTRATIVE_AUDIT_ACTIONS } }
        : undefined;

    const [logs, total] = await Promise.all([
      prisma.auditLog.findMany({
        ...(where ? { where } : {}),
        include: { user: { select: { name: true, email: true } } },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      prisma.auditLog.count(where ? { where } : undefined),
    ]);

    return {
      logs,
      pagination: {
        total,
        pages: Math.ceil(total / limit),
        page,
        limit,
      },
    };
  }

  /**
   * Returns the aggregated governance counters for a console dashboard.
   *
   * The bucket semantics are load-bearing and are why this lives in one place:
   * `totalUsers` is every row ever created (soft-deleted included) while
   * `liveUsers` is the population that exists now, so
   * `liveUsers === activeUsers + inactiveUsers` exactly. A consumer that wants
   * "how many accounts are there" must read `liveUsers`.
   */
  static async getStats() {
    const now = new Date();
    const twentyFourHoursAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

    const [
      userRows,
      failedLogins24h,
      activeSessions,
      recentUsers,
      signupRows,
      recentActivity,
    ] = await Promise.all([
      // One read instead of ten `COUNT`s. Every bucket below is a predicate over
      // the same population, so ten counts meant ten scans of `users` and made
      // the console render this endpoint as an N+1 query. The trade is memory for
      // round trips: one narrow row per account instead of ten integers.
      //
      // `totalUsers` counts every row ever created, soft-deleted included, so
      // there is deliberately no `where` here and the loop below is what applies
      // the `deletedAt` filter to the other nine buckets.
      prisma.user.findMany({
        select: {
          isActive: true,
          lockUntil: true,
          emailVerified: true,
          mfaEnabled: true,
          createdAt: true,
          deletedAt: true,
        },
      }),
      prisma.auditLog.count({
        where: {
          action: { contains: 'FAIL', mode: 'insensitive' },
          createdAt: { gte: twentyFourHoursAgo },
        },
      }),
      prisma.refreshToken.count({ where: { expiresAt: { gt: now } } }),
      prisma.user.findMany({
        where: { deletedAt: null },
        select: {
          id: true,
          name: true,
          email: true,
          isActive: true,
          mfaEnabled: true,
          emailVerified: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      prisma.user.findMany({
        where: { createdAt: { gte: thirtyDaysAgo }, deletedAt: null },
        select: { createdAt: true },
      }),
      prisma.auditLog.findMany({
        include: { user: { select: { name: true, email: true } } },
        orderBy: { createdAt: 'desc' },
        take: 8,
      }),
    ]);

    // The ten buckets, from the one read above. Truthiness rather than `!== null`
    // on the nullable columns: an unset field and a null one mean the same thing
    // here ("never locked", "never verified"), and the real driver always returns
    // the column either way.
    let totalUsers = 0;
    let liveUsers = 0;
    let activeUsers = 0;
    let inactiveUsers = 0;
    let lockedUsers = 0;
    let emailVerified = 0;
    let mfaEnabled = 0;
    let newUsers24h = 0;
    let newUsers7d = 0;
    let newUsers30d = 0;

    for (const row of userRows) {
      totalUsers += 1;

      // Soft-deleted rows are in `totalUsers` only. Skipping them here is what
      // keeps `liveUsers === activeUsers + inactiveUsers` exact.
      if (row.deletedAt) continue;

      liveUsers += 1;

      if (row.isActive) {
        activeUsers += 1;
      } else {
        inactiveUsers += 1;
      }
      if (row.lockUntil && row.lockUntil > now) lockedUsers += 1;
      if (row.emailVerified) emailVerified += 1;
      if (row.mfaEnabled) mfaEnabled += 1;
      if (row.createdAt >= twentyFourHoursAgo) newUsers24h += 1;
      if (row.createdAt >= sevenDaysAgo) newUsers7d += 1;
      if (row.createdAt >= thirtyDaysAgo) newUsers30d += 1;
    }

    const mfaAdoptionRate =
      totalUsers > 0 ? Math.round((mfaEnabled / totalUsers) * 100) : 0;

    const assignments = await roleAssignmentsByUser(
      recentUsers.map((user) => user.id),
    );

    return {
      totalUsers,
      liveUsers,
      activeUsers,
      inactiveUsers,
      lockedUsers,
      emailVerified,
      mfaEnabled,
      mfaAdoptionRate,
      newUsers24h,
      newUsers7d,
      newUsers30d,
      failedLogins24h,
      activeSessions,
      // Selecting `userRole: { select: { name: true } }` used a relation that
      // exists in neither schema (the generated client has no `userRole` on
      // `User`), so that read could only fail. The role now comes from the
      // assignment set, which is what the same payload was trying to express;
      // the key set is unchanged (`role` plus `userRole: undefined`).
      recentUsers: recentUsers.map((user) => ({
        ...user,
        // `role` is the role *name*; a dashboard compares it against
        // 'ADMIN' / 'SUPERADMIN' and renders it as text.
        role:
          roleContextFromUser({
            roleAssignments: assignments.get(user.id) ?? [],
          }).role ?? 'USER',
        userRole: undefined,
      })),
      signupsByDay: buildSignupSeries(signupRows),
      recentActivity,
    };
  }
}
