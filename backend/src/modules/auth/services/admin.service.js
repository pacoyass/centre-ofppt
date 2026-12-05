import prisma from '../../../core/config/prisma.js';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
} from '../../../core/errors/errors.js';
import { isPrivilegedRole, toRoleNames } from '../../../core/security/roles.js';
import {
  AuditAction,
  AuditService,
} from '../../../core/utils/audit.service.js';
import { PlatformStatsService } from './platform-stats.service.js';
import {
  findUserWithRoleAssignments,
  PlatformUsersService,
} from './platform-users.service.js';

/**
 * The `/admin` console's service surface.
 *
 * The user-administration implementation - the reads, the `where` criteria, the
 * permission checks and the response allow-list - lives in
 * `platform-users.service.js`, which this module does not own. The methods below
 * delegate to it so that `/admin` and `/superadmin` cannot answer "which
 * accounts exist" differently, and so neither console has to import the other.
 *
 * The delegations are deliberately thin: adding logic here would create a second
 * implementation of a question that already has one.
 */
export class AdminService {
  /**
   * List team members for a specific restaurant or all users for platform admins.
   *
   * Delegated to `PlatformUsersService`: the SUPERADMIN console serves the same
   * population from its own route, so both the `deletedAt` filter and the
   * blacklist check have exactly one definition.
   */
  static async getUsers(page = 1, limit = 10, filters = {}) {
    return PlatformUsersService.getUsers(page, limit, filters);
  }

  /**
   * List all users in the system (Master List - SUPERADMIN only)
   */
  static async listAllUsers(page = 1, limit = 10, filters = {}) {
    return PlatformUsersService.listAllUsers(page, limit, filters);
  }

  /**
   * The ADMIN response contract, delegated to the shared implementation.
   *
   * Kept as a static on this class because it is part of the surface `/admin`
   * callers and the focused ORM tests already use; the allow-list itself lives in
   * `PlatformUsersService`, so both consoles expose exactly the same columns.
   */
  static toSafeUser(user) {
    return PlatformUsersService.toSafeUser(user);
  }

  /**
   * A-1-g: the full role set plus the single-role compatibility fields the
   * existing admin UI still reads (`role`, `roleId`).
   */
  static toSafeUserWithRoles(user) {
    return PlatformUsersService.toSafeUserWithRoles(user);
  }

  /**
   * Replaces a user's entire role set with one role.
   *
   * Delegated to `PlatformUsersService`: the SUPERADMIN console exposes the same
   * operation on its own route, with the same actor rules, so the two can never
   * disagree about who may assign a privileged role or modify a superadmin.
   */
  static async updateUserRole(userId, roleId, adminId, actor) {
    return PlatformUsersService.updateUserRole(userId, roleId, adminId, actor);
  }

  /**
   * Adds one role to a user while keeping every existing role (idempotent).
   */
  static async assignUserRole(userId, roleId, adminId, actor) {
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

    const targetRoles = toRoleNames(targetUser.roleAssignments);

    if (
      !actorRoles.includes('SUPERADMIN') &&
      targetRoles.includes('SUPERADMIN')
    ) {
      throw new ForbiddenError('Only a superadmin can modify a superadmin');
    }

    // A plain equality read on the `@@unique([userId, roleId])` pair: the
    // existence check spans both columns and only needs one row.
    const existing = await prisma.userRoleAssignment.findFirst({
      where: { userId, roleId: role.id },
    });

    if (!existing) {
      await prisma.userRoleAssignment.create({
        data: {
          userId,
          roleId: role.id,
          assignedById: adminId ?? null,
        },
      });

      await AuditService.log({
        userId: adminId,
        action: AuditAction.UPDATE_ROLE,
        details: {
          targetUserId: userId,
          targetUserEmail: targetUser.email,
          assignedRole: role.name,
          previousRoles: targetRoles,
        },
      });
    }

    const updatedUser = await findUserWithRoleAssignments(userId);

    return AdminService.toSafeUserWithRoles(updatedUser);
  }

  /**
   * Removes one role, leaving every other role (and its permissions) intact.
   */
  static async removeUserRole(userId, roleId, adminId, actor) {
    const actorRoles = toRoleNames(actor);
    const role = await prisma.userRole.findUnique({ where: { id: roleId } });

    if (!role) {
      throw new BadRequestError(`Global Role ${roleId} not found`);
    }

    if (!actorRoles.includes('SUPERADMIN') && isPrivilegedRole(role.name)) {
      throw new ForbiddenError(
        `Only a superadmin can remove the ${role.name} role`,
      );
    }

    const targetUser = await findUserWithRoleAssignments(userId);

    if (!targetUser) {
      throw new NotFoundError(`User '${userId}' not found`);
    }

    const targetRoles = toRoleNames(targetUser.roleAssignments);

    if (
      !actorRoles.includes('SUPERADMIN') &&
      targetRoles.includes('SUPERADMIN')
    ) {
      throw new ForbiddenError('Only a superadmin can modify a superadmin');
    }

    if (targetRoles.length <= 1) {
      throw new BadRequestError(
        'Cannot remove the last role assignment; assign another role first',
      );
    }

    await prisma.userRoleAssignment.deleteMany({
      where: { userId, roleId: role.id },
    });

    const updatedUser = await findUserWithRoleAssignments(userId);

    await AuditService.log({
      userId: adminId,
      action: AuditAction.UPDATE_ROLE,
      details: {
        targetUserId: userId,
        targetUserEmail: updatedUser.email,
        removedRole: role.name,
        remainingRoles: toRoleNames(updatedUser.roleAssignments),
      },
    });

    return AdminService.toSafeUserWithRoles(updatedUser);
  }

  /**
   * Removes a member from a restaurant's team.
   */
  static async removeMember(userId, adminId) {
    // "Remove Access" from Platform means revoking ADMIN/SUPERADMIN status
    // We downgrade the user to 'USER' role instead of deactivating the account.
    const defaultUserRole = await prisma.userRole.findFirst({
      where: { name: 'USER' },
    });

    if (!defaultUserRole) {
      throw new BadRequestError('Default USER role not found in system.');
    }

    const existingTarget = await prisma.user.findUnique({
      where: { id: userId },
    });

    if (!existingTarget) {
      throw new NotFoundError(`User '${userId}' not found`);
    }

    // Downgrade to USER by replacing the whole assignment set.
    await prisma.$transaction(async (tx) => {
      await tx.userRoleAssignment.deleteMany({ where: { userId } });
      await tx.userRoleAssignment.create({
        data: {
          userId,
          roleId: defaultUserRole.id,
          assignedById: adminId ?? null,
        },
      });
    });

    const updatedUser = await findUserWithRoleAssignments(userId);

    await AuditService.log({
      userId: adminId,
      action: AuditAction.REMOVE_MEMBER,
      details: {
        removedUserId: userId,
        removedUserEmail: updatedUser.email,
        context: 'platform_access_revocation',
      },
    });

    return AdminService.toSafeUserWithRoles(updatedUser);
  }

  /**
   * Updates an existing member's profile information.
   *
   * Delegated to `PlatformUsersService`, which also serves the SUPERADMIN
   * console's activation toggle, so the audit entry written for a profile change
   * is the same on both consoles.
   */
  static async updateMember(userId, updateData, adminId) {
    return PlatformUsersService.updateMember(userId, updateData, adminId);
  }

  /**
   * List all available roles (either platform or tenant specific).
   */
  static async getRoles() {
    return await prisma.userRole.findMany({ orderBy: { name: 'asc' } });
  }

  /**
   * Fetches audit logs.
   *
   * Delegated to `PlatformStatsService` so the SUPERADMIN console can serve the
   * same page from its own route without importing this module. The signature and
   * the response are unchanged: `/api/admin/audit-logs` keeps behaving exactly as
   * before, including the `administrative` scope.
   *
   * @param {number} [page]
   * @param {number} [limit]
   * @param {'administrative'} [scope] `administrative` restricts the page (and its
   *   pagination total) to the actions an administrator performs on identities and
   *   access. No scope means the whole trail, which is what Audit Logs renders.
   */
  static async getAuditLogs(page = 1, limit = 20, scope = undefined) {
    return PlatformStatsService.getAuditLogs(page, limit, scope);
  }

  /**
   * Returns the aggregated governance counters.
   *
   * Delegated to `PlatformStatsService`, which is the single computation behind
   * both `/api/admin/stats` and the SUPERADMIN platform overview. The payload is
   * unchanged.
   */
  static async getStats() {
    return PlatformStatsService.getStats();
  }
}
