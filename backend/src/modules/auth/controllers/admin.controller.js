import prisma from '../../../core/config/prisma.js';
import { BadRequestError } from '../../../core/errors/errors.js';
import { AdminService } from '../services/admin.service.js';
import { parseUserListFilters } from '../services/platform-users.service.js';

export class AdminController {
  /**
   * GET /api/admin/users
   */
  static async getUsers(req, res, next) {
    try {
      const page = parseInt(req.query.page, 10) || 1;
      const limit = parseInt(req.query.limit, 10) || 10;
      const filters = parseUserListFilters(req.query);
      const data = await AdminService.getUsers(page, limit, filters);
      res.json({ status: 'success', data });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/admin/roles
   */
  static async getRoles(_req, res, next) {
    try {
      const roles = await AdminService.getRoles();
      res.json({ status: 'success', data: roles });
    } catch (error) {
      next(error);
    }
  }

  /**
   * PATCH /api/admin/users/:userId/role
   */
  static async updateUserRole(req, res, next) {
    try {
      const { userId } = req.params;
      let { roleId, role } = req.body;

      // Allow assigning by role name (USER/ADMIN/SUPERADMIN) for convenience
      if (!roleId && role) {
        const roleRecord = await prisma.userRole.findFirst({
          where: { name: role },
        });
        if (!roleRecord) {
          throw new BadRequestError(`Role '${role}' not found`);
        }
        roleId = roleRecord.id;
      }

      if (!roleId) {
        throw new BadRequestError('roleId is required');
      }

      const adminId = req.user?.userId;
      const updatedUser = await AdminService.updateUserRole(
        userId,
        roleId,
        adminId,
        req.user,
      );
      res.json({
        status: 'success',
        data: updatedUser,
        message: 'User role updated successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/admin/users/:userId/roles
   * Adds one role and keeps the account's other roles (idempotent).
   */
  static async assignUserRole(req, res, next) {
    try {
      const { userId } = req.params;
      let { roleId, role } = req.body;

      if (!roleId && role) {
        const roleRecord = await prisma.userRole.findFirst({
          where: { name: role },
        });
        if (!roleRecord) {
          throw new BadRequestError(`Role '${role}' not found`);
        }
        roleId = roleRecord.id;
      }

      if (!roleId) {
        throw new BadRequestError('roleId is required');
      }

      const updatedUser = await AdminService.assignUserRole(
        userId,
        roleId,
        req.user?.userId,
        req.user,
      );

      res.json({
        status: 'success',
        data: updatedUser,
        message: 'User role assigned successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/admin/users/:userId/roles/:roleId
   * Removes one role; permissions of the remaining roles stay effective.
   */
  static async removeUserRole(req, res, next) {
    try {
      const { userId, roleId } = req.params;

      const updatedUser = await AdminService.removeUserRole(
        userId,
        roleId,
        req.user?.userId,
        req.user,
      );

      res.json({
        status: 'success',
        data: updatedUser,
        message: 'User role removed successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/admin/users/:userId
   */
  static async removeMember(req, res, next) {
    try {
      const { userId } = req.params;
      const adminId = req.user?.userId;
      const removedUser = await AdminService.removeMember(userId, adminId);
      res.json({
        status: 'success',
        data: removedUser,
        message: 'Team member removed successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * PATCH /api/admin/users/:userId
   */
  static async updateMember(req, res, next) {
    try {
      const { userId } = req.params;
      const adminId = req.user?.userId;
      const updatedUser = await AdminService.updateMember(
        userId,
        req.body,
        adminId,
      );

      res.json({
        status: 'success',
        data: updatedUser,
        message: 'Team member updated successfully',
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/admin/audit-logs
   *
   * `?scope=administrative` narrows the page to the actions an administrator
   * performs on identities and access; it is the scope the SUPERADMIN console's
   * operations panel reads. Any other value - including a typo - is treated as no
   * scope, exactly like an unparsable `page`, so an unknown filter can never
   * silently hide events behind a page that looks filtered.
   */
  static async getAuditLogs(req, res, next) {
    try {
      const page = parseInt(req.query.page, 10) || 1;
      const limit = parseInt(req.query.limit, 10) || 20;
      const scope =
        req.query.scope === 'administrative' ? 'administrative' : undefined;
      const data = await AdminService.getAuditLogs(page, limit, scope);
      res.json({ status: 'success', data });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/admin/stats
   */
  static async getStats(_req, res, next) {
    try {
      const data = await AdminService.getStats();
      res.json({ status: 'success', data });
    } catch (error) {
      next(error);
    }
  }
}
