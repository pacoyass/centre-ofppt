import { Router } from 'express';
import {
  authenticate,
  authorize,
  requirePermission,
} from '../../../core/middlewares/auth.middleware.js';
import { validate } from '../../../core/middlewares/validate.middleware.js';
import { AdminController } from '../controllers/admin.controller.js';
import { InvitationController } from '../controllers/invitation.controller.js';
import {
  assignUserRoleSchema,
  createInvitationSchema,
  removeMemberSchema,
  removeUserRoleSchema,
  revokeInvitationSchema,
  updateMemberSchema,
  updateUserRoleSchema,
} from '../schemas/admin.schemas.js';

const router = Router();

router.use(authenticate);

/**
 * @route /api/admin/invites
 * @desc Student-account provisioning.
 *
 * Gated by permission rather than by role so the professor (TEACHER) can issue
 * invitations without holding ADMIN. Declared before the ADMIN/SUPERADMIN gate
 * below, which would otherwise reject TEACHER with 403 before the controller
 * ran and thereby make student provisioning SUPERADMIN-only.
 * `requirePermission` still admits ADMIN and SUPERADMIN unconditionally.
 */
router.get(
  '/invites',
  requirePermission('invitations:read'),
  InvitationController.listInvitations,
);
router.post(
  '/invites',
  requirePermission('invitations:write'),
  validate(createInvitationSchema),
  InvitationController.createInvitation,
);
router.delete(
  '/invites/:id',
  requirePermission('invitations:write'),
  validate(revokeInvitationSchema),
  InvitationController.revokeInvitation,
);

// Everything below this line is platform administration.
router.use(authorize('ADMIN', 'SUPERADMIN'));

/**
 * @route GET /api/admin/users
 * @route GET /api/admin/roles
 * @desc Get all users and roles
 */
router.get('/users', AdminController.getUsers);
router.get('/roles', AdminController.getRoles);

/**
 * @route PATCH /api/admin/users/:userId/role
 */
router.patch(
  '/users/:userId/role',
  validate(updateUserRoleSchema),
  AdminController.updateUserRole,
);
// A-1-g: additive multi-role management (SUPERADMIN-only for SUPERADMIN/TEACHER).
router.post(
  '/users/:userId/roles',
  validate(assignUserRoleSchema),
  AdminController.assignUserRole,
);
router.delete(
  '/users/:userId/roles/:roleId',
  validate(removeUserRoleSchema),
  AdminController.removeUserRole,
);
router.delete(
  '/users/:userId',
  validate(removeMemberSchema),
  AdminController.removeMember,
);
router.patch(
  '/users/:userId',
  validate(updateMemberSchema),
  AdminController.updateMember,
);

/**
 * @route GET /api/admin/audit-logs
 * @desc Get system-wide audit logs
 */
router.get('/audit-logs', AdminController.getAuditLogs);
router.get('/stats', AdminController.getStats);

export default router;
