import { config } from '../../../core/config/index.js';
import prisma from '../../../core/config/prisma.js';
import { BadRequestError } from '../../../core/errors/errors.js';
import { EmailService } from '../../../core/utils/email.service.js';
import { TokenService } from '../../../core/utils/token.service.js';
import { InvitationService } from '../services/invitation.service.js';
import { NotificationService } from '../services/notification.service.js';
import { PlatformRemindersService } from '../services/platform-reminders.service.js';
import { parseUserListFilters } from '../services/platform-users.service.js';
import securityService from '../services/security.service.js';
import { SuperAdminService } from '../services/superadmin.service.js';

export class SuperAdminController {
  // ---------------------------------------------------------------------------
  // PLATFORM OVERVIEW
  // ---------------------------------------------------------------------------

  /**
   * GET /api/superadmin/platform-overview
   *
   * Governance counters for the SUPERADMIN console: no query parameters and no
   * body, so there is nothing to validate. The payload is aggregate-only - it
   * carries no account record, only counts.
   *
   * The console reads this route rather than `/api/admin/stats`, even though
   * SUPERADMIN is authorized there too: the URL then matches the role that owns
   * it, and the projection's semantics are the console's (see
   * `SuperAdminService.getPlatformOverview`). Both routes read one computation,
   * so the numbers agree.
   */
  static async getPlatformOverview(_req, res, next) {
    try {
      const data = await SuperAdminService.getPlatformOverview();
      res.json({ status: 'success', data });
    } catch (error) {
      next(error);
    }
  }

  // ---------------------------------------------------------------------------
  // AUDIT TRAIL
  // ---------------------------------------------------------------------------

  /**
   * GET /api/superadmin/audit-logs
   *
   * The audit page for this console, so its reads no longer point at an
   * `/admin` URL. Same reader as `/api/admin/audit-logs`, same response shape,
   * mounted behind the SUPERADMIN guard above.
   *
   * `?scope=administrative` narrows the page (and its pagination total) to the
   * actions an administrator performs on identities and access; any other value
   * is treated as no scope, exactly like an unparsable `page`, so an unknown
   * filter can never silently hide events behind a page that looks filtered.
   */
  static async getAuditLogs(req, res, next) {
    try {
      const page = parseInt(req.query.page, 10) || 1;
      const limit = parseInt(req.query.limit, 10) || 20;
      const scope =
        req.query.scope === 'administrative' ? 'administrative' : undefined;
      const data = await SuperAdminService.getAuditLogs(page, limit, scope);
      res.json({ status: 'success', data });
    } catch (error) {
      next(error);
    }
  }

  // ---------------------------------------------------------------------------
  // ACADEMIC OVERVIEW
  // ---------------------------------------------------------------------------

  /**
   * GET /api/superadmin/academic-overview
   * Platform-wide, read-only academic aggregates. No query parameters and no
   * body, so there is nothing to validate; the response is aggregate-only and
   * contains no academic record.
   */
  static async getAcademicOverview(_req, res, next) {
    try {
      const data = await SuperAdminService.getAcademicOverview();
      res.json({ status: 'success', data });
    } catch (error) {
      next(error);
    }
  }

  // ---------------------------------------------------------------------------
  // USER MANAGEMENT
  // ---------------------------------------------------------------------------

  /**
   * GET /api/superadmin/platform-users
   * Paginated, searchable, filterable list of all platform users with device &
   * blacklist info.
   *
   * `?isActive=`, `?mfaEnabled=`, `?emailVerified=` and `?roleName=` narrow the
   * query, and `pagination.total` reports the number of **matches** rather than
   * the page size. Anything unparsable is ignored, so a malformed filter can
   * never return a subset behind a page that looks filtered.
   */
  static async getPlatformUsers(req, res, next) {
    try {
      const page = parseInt(req.query.page, 10) || 1;
      const limit = parseInt(req.query.limit, 10) || 20;
      const filters = parseUserListFilters(req.query);
      const data = await SuperAdminService.getUsers(page, limit, filters);
      res.json({ status: 'success', data });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/superadmin/all-users
   * Full user list with all devices (SUPERADMIN only).
   *
   * Takes the same filters as `getPlatformUsers`.
   */
  static async getAllSystemUsers(req, res, next) {
    try {
      const page = parseInt(req.query.page, 10) || 1;
      const limit = parseInt(req.query.limit, 10) || 20;
      const filters = parseUserListFilters(req.query);
      const data = await SuperAdminService.listAllUsers(page, limit, filters);
      res.json({ status: 'success', data });
    } catch (error) {
      next(error);
    }
  }

  /**
   * PATCH /api/superadmin/users/:id/toggle-status
   * Activate or deactivate a user account.
   */
  static async toggleUserStatus(req, res, next) {
    try {
      const { id } = req.params;
      const adminId = req.user.userId;

      // `id` was missing from this projection while the suspension and
      // activation calls below passed `user.id`, so both branches received
      // `undefined`. That silently skipped the recipient's email preference
      // (`sendSuspensionEmail` only consults it when `userId` is truthy) and made
      // a per-account appeal link impossible to build. The two calls take the
      // address they need from the same row, so it is selected here.
      const user = await prisma.user.findUnique({
        where: { id },
        select: { id: true, isActive: true, email: true, name: true },
      });
      if (!user) return next(new Error('User not found'));

      const newStatus = !user.isActive;
      const updated = await SuperAdminService.updateMember(
        id,
        { isActive: newStatus },
        adminId,
      );

      if (!newStatus) {
        // Mint the appeal token in the same request that suspends the account,
        // so the e-mail it is about to send always has a live link. The origin is
        // `config.appUrl` — the trusted, production-validated APP_URL — and never
        // the request's `Host` or forwarding headers, which a caller controls.
        let appealUrl;
        try {
          const { token } = await TokenService.createSuspensionAppealToken(id);
          // A fragment is not sent in the HTTP request, access logs or referrers.
          // The page reads it locally and requires an explicit confirmation POST.
          appealUrl = `${config.appUrl}/appeal#token=${encodeURIComponent(token)}`;
        } catch (err) {
          console.error('Failed to issue suspension appeal token:', err);
        }

        EmailService.sendSuspensionEmail(
          user.email,
          {
            reason: 'Violation of terms of service.',
            ipAddress: req.ip || 'Unknown',
            userAgent: req.get('User-Agent') || 'Unknown',
            appealUrl,
          },
          user.id,
        ).catch((err) =>
          console.error('Failed to send suspension email:', err),
        );
        NotificationService.create(id, {
          type: 'account_suspended',
          title: 'Account Suspended',
          body: 'Your account has been suspended by an administrator.',
          metadata: { suspendedBy: adminId },
        }).catch((err) =>
          console.error('Failed to create suspension notification:', err),
        );
      } else {
        // Reactivation ends the appeal path. A link minted for the suspension
        // must not outlive the decision it belonged to, so its token and any
        // grant already derived from it are removed here.
        await TokenService.revokeSuspensionAppealTokens(id).catch((err) =>
          console.error('Failed to revoke suspension appeal tokens:', err),
        );

        EmailService.sendAccountActivatedEmail(
          user.email,
          {
            ipAddress: req.ip || 'Unknown',
            userAgent: req.get('User-Agent') || 'Unknown',
          },
          user.id,
        ).catch((err) =>
          console.error('Failed to send activation email:', err),
        );
        NotificationService.create(id, {
          type: 'account_activated',
          title: 'Account Reactivated',
          body: 'Your account has been reactivated by an administrator.',
          metadata: { activatedBy: adminId },
        }).catch((err) =>
          console.error('Failed to create activation notification:', err),
        );
      }

      res.json({ status: 'success', data: updated });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/superadmin/users/:id/resend-verification
   *
   * Queues a fresh email-verification link for one account.
   *
   * The body carries the service's own message and nothing else. The token and
   * the link exist only inside the queued job: returning either would put a
   * credential in an HTTP response, and returning a job id would suggest this
   * layer can follow the send, which it cannot. The service owns the
   * authorization, the target guards, the cooldown and the audit entry; none of
   * that is repeated here.
   */
  static async resendVerificationEmail(req, res, next) {
    try {
      const result = await PlatformRemindersService.resendVerificationEmail(
        req.params.id,
        req.user,
      );

      res.json({ status: 'success', message: result.message });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/superadmin/users/:id/mfa-reminder
   *
   * Queues a reminder to enable two-factor authentication. Same response
   * contract as the verification resend: the service's message, nothing more.
   */
  static async sendMfaReminder(req, res, next) {
    try {
      const result = await PlatformRemindersService.sendMfaReminder(
        req.params.id,
        req.user,
      );

      res.json({ status: 'success', message: result.message });
    } catch (error) {
      next(error);
    }
  }

  /**
   * PATCH /api/superadmin/users/:id/role
   * Update a user's platform-level role.
   */
  static async updateUserPlatformRole(req, res, next) {
    try {
      const { id } = req.params;
      const { roleId } = req.body;
      const adminId = req.user.userId;
      const updated = await SuperAdminService.updateUserRole(
        id,
        roleId,
        adminId,
        req.user,
      );
      res.json({ status: 'success', data: updated });
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/superadmin/users/:id
   * Permanently delete a user account. Cannot self-delete.
   */
  static async deleteUser(req, res, next) {
    try {
      const { id } = req.params;
      if (id === req.user.userId) {
        throw new BadRequestError('Cannot delete your own account.');
      }
      // A missing row surfaces as P2025 from the client and nothing catches it,
      // so the caller sees the masked 500; deleting nothing must not report
      // success.
      const deleted = await prisma.user.delete({ where: { id } });
      res.json({
        status: 'success',
        data: { id: deleted.id },
        message: 'User permanently deleted.',
      });
    } catch (error) {
      next(error);
    }
  }

  // ---------------------------------------------------------------------------
  // ROLE MANAGEMENT
  // ---------------------------------------------------------------------------

  /**
   * GET /api/superadmin/roles
   * All roles with permission and user counts.
   */
  static async getAllRoles(_req, res, next) {
    try {
      const roles = await SuperAdminService.getAllRoles();
      res.json({ status: 'success', data: roles });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/superadmin/roles
   * Create a new custom role.
   */
  static async createRole(req, res, next) {
    try {
      const { name, description } = req.body;
      const role = await SuperAdminService.createRole(
        { name, description },
        req.user.userId,
      );
      res.status(201).json({ status: 'success', data: role });
    } catch (error) {
      next(error);
    }
  }

  /**
   * PUT /api/superadmin/roles/:roleId
   * Update a non-system role's name, description, and/or permission assignments.
   */
  static async updateRole(req, res, next) {
    try {
      const { roleId } = req.params;
      const { name, description, permissionIds } = req.body;
      const role = await SuperAdminService.updateRole(
        roleId,
        { name, description, permissionIds },
        req.user.userId,
      );
      res.json({ status: 'success', data: role });
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/superadmin/roles/:roleId
   * Delete a non-system role.
   */
  static async deleteRole(req, res, next) {
    try {
      const { roleId } = req.params;
      const role = await SuperAdminService.deleteRole(roleId, req.user.userId);
      res.json({ status: 'success', data: role, message: 'Role deleted.' });
    } catch (error) {
      next(error);
    }
  }

  // ---------------------------------------------------------------------------
  // PERMISSION MANAGEMENT
  // ---------------------------------------------------------------------------

  /**
   * GET /api/superadmin/permissions
   * All permissions, sorted by resource and action.
   */
  static async getPermissions(_req, res, next) {
    try {
      const permissions = await SuperAdminService.getPermissions();
      res.json({ status: 'success', data: permissions });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/superadmin/permissions
   * Create a new permission (resource + action).
   */
  static async createPermission(req, res, next) {
    try {
      const { resource, action, description } = req.body;
      const permission = await SuperAdminService.createPermission({
        resource,
        action,
        description,
      });
      res.status(201).json({ status: 'success', data: permission });
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/superadmin/permissions/:permissionId
   * Delete a permission and cascade its role assignments.
   */
  static async deletePermission(req, res, next) {
    try {
      const { permissionId } = req.params;
      const permission = await SuperAdminService.deletePermission(
        permissionId,
        req.user.userId,
      );
      res.json({
        status: 'success',
        data: permission,
        message: 'Permission deleted.',
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * GET /api/superadmin/roles/:roleId/permissions
   * Get a role with its full permission list.
   */
  static async getRolePermissions(req, res, next) {
    try {
      const { roleId } = req.params;
      const role = await SuperAdminService.getRoleWithPermissions(roleId);
      res.json({ status: 'success', data: role });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/superadmin/roles/:roleId/permissions
   * Assign a permission to a role.
   */
  static async assignPermissionToRole(req, res, next) {
    try {
      const { roleId } = req.params;
      const { permissionId } = req.body;
      const result = await SuperAdminService.assignPermissionToRole(
        roleId,
        permissionId,
        req.user.userId,
      );
      res.json({ status: 'success', data: result });
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/superadmin/roles/:roleId/permissions/:permissionId
   * Remove a permission from a role.
   */
  static async revokePermissionFromRole(req, res, next) {
    try {
      const { roleId, permissionId } = req.params;
      const result = await SuperAdminService.revokePermissionFromRole(
        roleId,
        permissionId,
        req.user.userId,
      );
      res.json({ status: 'success', data: result });
    } catch (error) {
      next(error);
    }
  }

  // ---------------------------------------------------------------------------
  // SECURITY / BLACKLIST
  // ---------------------------------------------------------------------------

  /**
   * GET /api/superadmin/security/blacklist
   */
  static async getBlacklist(_req, res, next) {
    try {
      const list = await securityService.getBlacklist();
      res.json({ status: 'success', data: list });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/superadmin/security/blacklist
   */
  static async addToBlacklist(req, res, next) {
    try {
      const { type, value, reason, expiresAt } = req.body;
      const entry = await securityService.addToBlacklist({
        type,
        value,
        reason,
        expiresAt,
      });
      res.status(201).json({ status: 'success', data: entry });
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/superadmin/security/blacklist/:value
   */
  static async removeFromBlacklist(req, res, next) {
    try {
      const { value } = req.params;
      await securityService.removeFromBlacklist(value);
      res.json({
        status: 'success',
        message: 'Identifier removed from blacklist.',
      });
    } catch (error) {
      next(error);
    }
  }

  // ---------------------------------------------------------------------------
  // TEAM INVITATIONS (SUPERADMIN view — see all invitations)
  // ---------------------------------------------------------------------------

  /**
   * GET /api/superadmin/invitations
   * View all team invitations across the platform.
   */
  static async listAllInvitations(req, res, next) {
    try {
      const { status, email } = req.query;
      // Phase 5.4: the superadmin view is deliberately unscoped - it passes the
      // actor so the service applies its platform-admin rule rather than
      // falling back to owner-only filtering.
      const invitations = await InvitationService.listInvitations(
        { status, email },
        req.user,
      );
      res.json({ status: 'success', data: invitations });
    } catch (error) {
      next(error);
    }
  }
}
