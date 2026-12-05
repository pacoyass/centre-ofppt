import prisma from '../../../core/config/prisma.js';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
} from '../../../core/errors/errors.js';
import {
  isPrivilegedRole,
  ROLE_PRIORITY,
  roleContextFromUser,
  toRoleNames,
} from '../../../core/security/roles.js';
import {
  AuditAction,
  AuditService,
} from '../../../core/utils/audit.service.js';
import { countUsers, roleAssignmentsByUser } from './platform-stats.service.js';

/**
 * Platform user administration — the single implementation behind both consoles'
 * user-management routes.
 *
 * Why this module exists: `/api/admin/users*` and the SUPERADMIN console's
 * `/api/superadmin/*-users` administer the same population, so they must run the
 * same reads, the same `where` criteria and the same permission checks. Keeping
 * the implementation here means neither console owns it and neither has to
 * import the other: `AdminService` and `SuperAdminService` both delegate, so the
 * two surfaces cannot drift into answering "which accounts exist" differently.
 *
 * The response contract lives here too. `toSafeUser` / `toSafeUserWithRoles` are
 * an **allow-list**, not a deny-list: a column added to `users` later stays
 * private by default on both consoles, and is exposed only once it is named
 * there.
 *
 * Direction: `admin.service -> platform-users <- superadmin.service`. This module
 * imports neither of them, so the graph stays acyclic.
 */

/**
 * Case-insensitive "contains" filter for the user search.
 *
 * `mode: 'insensitive'` is what makes the search case-insensitive; `contains`
 * binds the pattern as a parameter, so a `%` or `_` typed into the search box
 * is matched literally rather than acting as a wildcard.
 *
 * @param {string} search raw user input
 * @returns {object} a `where` criterion matching either column
 */
function userSearchFilter(search) {
  return {
    OR: [
      { name: { contains: search, mode: 'insensitive' } },
      { email: { contains: search, mode: 'insensitive' } },
    ],
  };
}

/**
 * The user collection filter.
 *
 * Soft-deleted accounts are excluded unconditionally: `deleteAccount` writes
 * `deletedAt` and keeps the row, so a list of "users" that included them would
 * show accounts that no longer exist - and would disagree with every count the
 * platform publishes, all of which filter on `deletedAt: null`. The audit trail
 * remains the record that they existed.
 *
 * A search term narrows that live population with `AND` rather than replacing
 * it, so a search can never resurrect a soft-deleted row.
 *
 * @param {string} search
 * @returns {object} a `where` criterion, never `undefined`
 */
function usersWhere(filters = {}) {
  // Only a plain object is read. A caller that passes anything else - a bare
  // search string, say - gets the live-account filter and nothing more.
  // Coercing it would be guesswork, and reading `.search` off a string finds
  // `String.prototype.search`, a function: it is truthy, so it would build a
  // criterion matching nothing and turn a caller's mistake into a silently empty
  // list. Erring toward "no filter" is how the audit scope already treats an
  // unparsable value, and it fails toward showing more, never toward hiding rows.
  const active =
    filters && typeof filters === 'object' && !Array.isArray(filters)
      ? filters
      : {};

  const criteria = [];

  if (active.search) criteria.push(userSearchFilter(active.search));
  if (active.isActive !== null && active.isActive !== undefined) {
    criteria.push({ isActive: active.isActive });
  }
  if (active.mfaEnabled !== null && active.mfaEnabled !== undefined) {
    criteria.push({ mfaEnabled: active.mfaEnabled });
  }
  if (active.emailVerified !== null && active.emailVerified !== undefined) {
    // `emailVerified` is a nullable timestamp, not a boolean. "Verified" means
    // it holds a date; "not verified" means it does not. Testing it as a boolean
    // would silently match nothing, because every row is either a Date or null.
    criteria.push(
      active.emailVerified
        ? { emailVerified: { not: null } }
        : { emailVerified: null },
    );
  }
  if (active.roleName) criteria.push(primaryRoleFilter(active.roleName));

  // Always last and unconditional: every list of "users" excludes the rows
  // `deleteAccount` kept with a `deletedAt` stamp, or it would disagree with
  // every count the platform publishes.
  criteria.push({ deletedAt: null });

  return criteria.length === 1 ? criteria[0] : { AND: criteria };
}

/**
 * A filter that selects the accounts whose **primary** role is `roleName` - the
 * role the table's Role column displays.
 *
 * The column is not "any role held": `roleContextFromUser` reduces the whole
 * assignment set to `getPrimaryRole(names)`, the first of `ROLE_PRIORITY` the
 * account holds. So matching `roleAssignments: { some: { role: { name } } }`
 * alone would return accounts whose column reads a *different* role, which is
 * how a filter and the column it appears to filter drift apart.
 *
 * The conditions below re-derive that same reduction in SQL:
 *   - the account holds `roleName`, and
 *   - it holds nothing that outranks it.
 *
 * The `USER` case is the one exception worth stating: `getPrimaryRole([])`
 * returns `null`, and the caller labels that `USER`, so an account with no
 * assignments at all is displayed as USER and must be matched here too. "Holds
 * no role other than USER" covers that, because it is vacuously true when there
 * are no assignments.
 *
 * Roles outside `ROLE_PRIORITY` cannot be resolved exactly: their primary comes
 * from `getPrimaryRole`'s fallback, `names[0]`, and the order of that array is
 * whatever the assignment query returned - the database does not define one. For
 * those the filter matches accounts holding the role and no priority role, which
 * is exact whenever it is the account's only role and is documented here rather
 * than presented as exact in every case.
 *
 * @param {string} roleName
 * @returns {object} a `where` criterion
 */
function primaryRoleFilter(roleName) {
  const rank = ROLE_PRIORITY.indexOf(roleName);

  if (rank === -1) {
    return {
      AND: [
        { roleAssignments: { some: { role: { name: roleName } } } },
        {
          roleAssignments: {
            none: { role: { name: { in: ROLE_PRIORITY } } },
          },
        },
      ],
    };
  }

  if (roleName === 'USER') {
    return {
      roleAssignments: { none: { role: { name: { not: 'USER' } } } },
    };
  }

  const higher = ROLE_PRIORITY.slice(0, rank);

  return {
    AND: [
      { roleAssignments: { some: { role: { name: roleName } } } },
      { roleAssignments: { none: { role: { name: { in: higher } } } } },
    ],
  };
}

/**
 * Turns a query object into the filter set `getUsers`/`listAllUsers` accept.
 *
 * Lives here rather than in each controller because both consoles expose these
 * lists, and a second copy of "what `?mfaEnabled=false` means" is a second
 * definition of the same filter. An absent or unparsable boolean is `null` - no
 * filter - never `false`: a typo must not silently return a subset while the
 * page looks filtered.
 *
 * @param {object} query raw `req.query`
 */
export function parseUserListFilters(query = {}) {
  const boolean = (value) => {
    if (value === 'true') return true;
    if (value === 'false') return false;
    return null;
  };

  const roleName =
    typeof query.roleName === 'string' && query.roleName !== ''
      ? query.roleName
      : null;

  return {
    search: typeof query.search === 'string' ? query.search : '',
    isActive: boolean(query.isActive),
    mfaEnabled: boolean(query.mfaEnabled),
    emailVerified: boolean(query.emailVerified),
    roleName,
  };
}

/**
 * One user with `roleAssignments[].role`, or `null` when the row is gone.
 *
 * Exported because the role-mutation methods that remain on `AdminService`
 * (`assignUserRole`, `removeUserRole`, `removeMember`) re-read their target
 * after the write through this same primitive. It is a shared read rather than
 * an internal detail: a second copy would be a second definition of "the user,
 * with their roles", and the two would eventually disagree.
 *
 * @param {string} userId
 */
export async function findUserWithRoleAssignments(userId) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return null;

  const byUser = await roleAssignmentsByUser([userId]);
  return { ...user, roleAssignments: byUser.get(userId) ?? [] };
}

export class PlatformUsersService {
  /**
   * List team members for a specific restaurant or all users for platform admins.
   *
   * `filters` is the set `parseUserListFilters` returns. They narrow the query
   * itself rather than the page, and `countUsers` runs with the same criteria, so
   * `pagination.total` is the number of **matching** accounts - not the page size
   * and not the platform size.
   */
  static async getUsers(page = 1, limit = 10, filters = {}) {
    const skip = (page - 1) * limit;
    const where = usersWhere(filters);

    const blacklist = await prisma.securityBlacklist.findMany();

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        include: {
          devices: { orderBy: { lastLoginAt: 'desc' }, take: 1 },
        },
      }),
      countUsers(where),
    ]);

    const assignments = await roleAssignmentsByUser(
      users.map((user) => user.id),
    );

    return {
      users: users.map((user) => {
        const latestDevice = user.devices?.[0];
        const isBlacklisted = blacklist.some(
          (entry) =>
            entry.value === user.email ||
            (latestDevice &&
              (latestDevice.fingerprint === entry.value ||
                latestDevice.lastIp === entry.value)),
        );

        return {
          ...PlatformUsersService.toSafeUserWithRoles({
            ...user,
            roleAssignments: assignments.get(user.id) ?? [],
          }),
          devices: undefined,
          isPlatformBanned: isBlacklisted,
          lastIp: latestDevice?.lastIp,
          fingerprint: latestDevice?.fingerprint,
        };
      }),
      pagination: {
        total,
        pages: Math.ceil(total / limit),
        page,
        limit,
      },
    };
  }

  /**
   * List all users in the system (Master List - SUPERADMIN only)
   *
   * Takes the same `filters` as `getUsers`, for the same reason.
   */
  static async listAllUsers(page = 1, limit = 10, filters = {}) {
    const skip = (page - 1) * limit;
    const where = usersWhere(filters);

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        include: {
          devices: { orderBy: { lastLoginAt: 'desc' }, take: 5 },
        },
      }),
      countUsers(where),
    ]);

    const blacklist = await prisma.securityBlacklist.findMany();
    const assignments = await roleAssignmentsByUser(
      users.map((user) => user.id),
    );

    return {
      users: users.map((user) => {
        // Check if any device fingerprint or IP matches the blacklist
        const isBlacklisted = blacklist.some(
          (entry) =>
            entry.value === user.email ||
            user.devices.some(
              (device) =>
                device.fingerprint === entry.value ||
                device.lastIp === entry.value,
            ),
        );

        return {
          ...PlatformUsersService.toSafeUserWithRoles({
            ...user,
            roleAssignments: assignments.get(user.id) ?? [],
          }),
          isPlatformBanned: isBlacklisted,
          lastIp: user.devices?.[0]?.lastIp,
          fingerprint: user.devices?.[0]?.fingerprint,
        };
      }),
      pagination: {
        total,
        pages: Math.ceil(total / limit),
        page,
        limit,
      },
    };
  }

  /**
   * The only user columns allowed to leave the service layer through the
   * ADMIN / SUPERADMIN response contract.
   *
   * This is intentionally an **allow-list**, not a deny-list. A column added to
   * `users` later stays private by default; a field is exposed only once it is
   * named here and approved for this contract. The previous spread-based version
   * leaked `temporaryPasswordHash`, `phone`, the lockout counters, the
   * device-tracking flag and the email preferences.
   *
   * Role information is attached by `toSafeUserWithRoles`, not here.
   */
  static toSafeUser(user) {
    if (!user) return user;

    return {
      id: user.id,
      name: user.name ?? null,
      email: user.email,
      isActive: user.isActive,
      mfaEnabled: user.mfaEnabled ?? false,
      emailVerified: user.emailVerified ?? null,
      createdAt: user.createdAt,
    };
  }

  /**
   * A-1-g: exposes the full role set plus the single-role compatibility
   * fields the existing admin UI still reads (`role`, `roleId`).
   */
  static toSafeUserWithRoles(user) {
    if (!user) return user;
    const roleContext = roleContextFromUser(user);

    return {
      ...PlatformUsersService.toSafeUser(user),
      roleAssignments: undefined,
      // `role` is the role *name* (`auth.service.js` sets it the same way, and
      // the admin dashboard compares it against 'ADMIN' / 'SUPERADMIN' and
      // renders it as text); `userRole`/`userRoles` carry the role rows.
      role: roleContext.role,
      roleId: roleContext.roleId,
      roles: roleContext.roles,
      roleIds: roleContext.roleIds,
      permissions: roleContext.permissions,
    };
  }

  /**
   * Replaces a user's entire role set with one role.
   *
   * Keeps the pre-multi-role `PATCH /admin/users/:userId/role` contract, which
   * the SUPERADMIN console serves from its own route with the same actor rules.
   * Multi-role management uses assignUserRole / removeUserRole instead.
   */
  static async updateUserRole(userId, roleId, adminId, actor) {
    const actorRoles = toRoleNames(actor);
    const role = await prisma.userRole.findUnique({ where: { id: roleId } });

    if (!role) {
      throw new BadRequestError(`Global Role ${roleId} not found`);
    }

    if (!actorRoles.includes('SUPERADMIN') && isPrivilegedRole(role.name)) {
      throw new ForbiddenError(
        `Only a superadmin can assign the ${role.name} role`,
      );
    }

    const targetUser = await findUserWithRoleAssignments(userId);

    if (!targetUser) {
      throw new NotFoundError(`User '${userId}' not found`);
    }

    const previousRoles = toRoleNames(targetUser.roleAssignments);

    if (
      !actorRoles.includes('SUPERADMIN') &&
      previousRoles.includes('SUPERADMIN')
    ) {
      throw new ForbiddenError('Only a superadmin can modify a superadmin');
    }

    await prisma.$transaction(async (tx) => {
      await tx.userRoleAssignment.deleteMany({ where: { userId } });
      await tx.userRoleAssignment.create({
        data: {
          userId,
          roleId: role.id,
          assignedById: adminId ?? null,
        },
      });
    });

    const updatedUser = await findUserWithRoleAssignments(userId);

    await AuditService.log({
      userId: adminId,
      action: AuditAction.UPDATE_ROLE,
      details: {
        targetUserId: userId,
        targetUserEmail: updatedUser.email,
        newPlatformRoles: [role.name],
        previousRoles,
      },
    });

    return PlatformUsersService.toSafeUserWithRoles(updatedUser);
  }

  /**
   * Updates an existing member's profile information.
   */
  static async updateMember(userId, updateData, adminId) {
    const { name, isActive } = updateData;

    // Global Platform User Update. `select` narrows the write so the row leaves
    // this call with the same five columns the endpoint has always returned.
    let updatedUser;
    try {
      updatedUser = await prisma.user.update({
        where: { id: userId },
        data: {
          ...(name !== undefined && { name }),
          ...(isActive !== undefined && { isActive }),
        },
        select: {
          id: true,
          name: true,
          email: true,
          isActive: true,
          createdAt: true,
        },
      });
    } catch (error) {
      // A missing target surfaces as P2025 on the write. The caller answered it
      // with a 404, so the domain meaning is kept here.
      if (error?.code === 'P2025') {
        throw new NotFoundError(`User '${userId}' not found`);
      }
      throw error;
    }

    await AuditService.log({
      userId: adminId,
      action: AuditAction.UPDATE_MEMBER,
      details: {
        targetUserId: userId,
        updatedFields: Object.keys(updateData),
        context: 'platform',
      },
    });

    return updatedUser;
  }
}
