import { Router } from 'express';
import {
  authenticate,
  authorize,
} from '../../../core/middlewares/auth.middleware.js';
import { reminderDispatchLimiter } from '../../../core/middlewares/rate-limit.middleware.js';
import { validate } from '../../../core/middlewares/validate.middleware.js';
import { SuperAdminController } from '../controllers/superadmin.controller.js';
import {
  addToBlacklistSchema,
  assignPermissionSchema,
  createPermissionSchema,
  createRoleSchema,
  deletePermissionSchema,
  deleteRoleSchema,
  deleteUserSchema,
  reminderDispatchSchema,
  removeFromBlacklistSchema,
  revokePermissionSchema,
  toggleUserStatusSchema,
  updateRoleSchema,
  updateUserPlatformRoleSchema,
} from '../schemas/superadmin.schemas.js';

const router = Router();

// All super-admin routes require authentication and the SUPERADMIN role exclusively
router.use(authenticate);
router.use(authorize('SUPERADMIN'));

// ---------------------------------------------------------------------------
// PLATFORM OVERVIEW
// ---------------------------------------------------------------------------

/**
 * Read-only governance counters for the SUPERADMIN console (accounts, access,
 * onboarding, security).
 *
 * GET-only, mounted behind the SUPERADMIN guard above, aggregate-only: it
 * returns counts, never an account record. It is the SUPERADMIN-owned route for
 * the figures `/admin/stats` also serves - one computation, two role-appropriate
 * URLs - so this console never has to depend on an `/admin` path to render.
 */
router.get('/platform-overview', SuperAdminController.getPlatformOverview);

// ---------------------------------------------------------------------------
// AUDIT TRAIL
// ---------------------------------------------------------------------------

/**
 * The audit page this console renders, served from its own route.
 *
 * Same reader and response as `/api/admin/audit-logs`, mounted behind the
 * SUPERADMIN guard above. GET-only; `?scope=administrative` narrows it to
 * administration of identities and access.
 */
router.get('/audit-logs', SuperAdminController.getAuditLogs);

// ---------------------------------------------------------------------------
// ACADEMIC OVERVIEW
// ---------------------------------------------------------------------------

/**
 * Read-only, platform-wide academic aggregates for the SUPERADMIN console.
 *
 * This is deliberately additive and changes nothing about A-1-g:
 * - The academic operational routers (`/api/classes`, `/api/students`,
 *   `/api/enrollments`) remain `authorize('TEACHER')` with no SUPERADMIN
 *   bypass. SUPERADMIN still receives `403` there.
 * - SUPERADMIN gains no academic permission: the role catalogue is untouched.
 * - This single route is GET-only, is mounted behind the SUPERADMIN guard
 *   above, and returns aggregate counts - never a student, class roster,
 *   submission, exam answer or any other teacher-owned record.
 */
router.get('/academic-overview', SuperAdminController.getAcademicOverview);

// ---------------------------------------------------------------------------
// USER MANAGEMENT
// ---------------------------------------------------------------------------

/**
 * @route   GET /api/superadmin/platform-users
 * @desc    Paginated list of platform users with device & blacklist info
 */
router.get('/platform-users', SuperAdminController.getPlatformUsers);

/**
 * @route   GET /api/superadmin/all-users
 * @desc    Master user list with full device history
 */
router.get('/all-users', SuperAdminController.getAllSystemUsers);

/**
 * @route   PATCH /api/superadmin/users/:id/toggle-status
 * @desc    Activate or deactivate a user account
 */
router.patch(
  '/users/:id/toggle-status',
  validate(toggleUserStatusSchema),
  SuperAdminController.toggleUserStatus,
);

/**
 * @route   PATCH /api/superadmin/users/:id/role
 * @desc    Update a user's platform-level role
 */
router.patch(
  '/users/:id/role',
  validate(updateUserPlatformRoleSchema),
  SuperAdminController.updateUserPlatformRole,
);

/**
 * @route   DELETE /api/superadmin/users/:id
 * @desc    Permanently delete a user account
 */
router.delete(
  '/users/:id',
  validate(deleteUserSchema),
  SuperAdminController.deleteUser,
);

/**
 * @route   POST /api/superadmin/users/:id/resend-verification
 * @desc    Queue a fresh email-verification link for one account
 *
 * `reminderDispatchLimiter` sits after the router's `authenticate` and
 * `authorize('SUPERADMIN')` so it can key on the actor, and before the
 * controller so an over-limit operator never reaches the service. It is an
 * independent control from the service's 24-hour per-target cooldown.
 *
 * POST, not GET: the call emails somebody, and a GET would make it reachable by
 * anything that follows a link.
 */
router.post(
  '/users/:id/resend-verification',
  reminderDispatchLimiter,
  validate(reminderDispatchSchema),
  SuperAdminController.resendVerificationEmail,
);

/**
 * @route   POST /api/superadmin/users/:id/mfa-reminder
 * @desc    Queue a reminder to enable two-factor authentication
 */
router.post(
  '/users/:id/mfa-reminder',
  reminderDispatchLimiter,
  validate(reminderDispatchSchema),
  SuperAdminController.sendMfaReminder,
);

// ---------------------------------------------------------------------------
// ROLE MANAGEMENT
// ---------------------------------------------------------------------------

/**
 * @route   GET  /api/superadmin/roles
 * @route   POST /api/superadmin/roles
 * @desc    List all roles / Create a new custom role
 */
router.get('/roles', SuperAdminController.getAllRoles);
router.post(
  '/roles',
  validate(createRoleSchema),
  SuperAdminController.createRole,
);

/**
 * @route   PUT    /api/superadmin/roles/:roleId
 * @route   DELETE /api/superadmin/roles/:roleId
 * @desc    Update or delete a non-system role. Update replaces permission assignments if provided. Delete downgrades assigned users to USER.
 */
router.put(
  '/roles/:roleId',
  validate(updateRoleSchema),
  SuperAdminController.updateRole,
);
router.delete(
  '/roles/:roleId',
  validate(deleteRoleSchema),
  SuperAdminController.deleteRole,
);

/**
 * @route   GET    /api/superadmin/roles/:roleId/permissions
 * @route   POST   /api/superadmin/roles/:roleId/permissions
 * @desc    Get role with permissions / Assign a permission to a role
 */
router.get(
  '/roles/:roleId/permissions',
  SuperAdminController.getRolePermissions,
);
router.post(
  '/roles/:roleId/permissions',
  validate(assignPermissionSchema),
  SuperAdminController.assignPermissionToRole,
);

/**
 * @route   DELETE /api/superadmin/roles/:roleId/permissions/:permissionId
 * @desc    Remove a permission from a role
 */
router.delete(
  '/roles/:roleId/permissions/:permissionId',
  validate(revokePermissionSchema),
  SuperAdminController.revokePermissionFromRole,
);

// ---------------------------------------------------------------------------
// PERMISSION MANAGEMENT
// ---------------------------------------------------------------------------

/**
 * @route   GET    /api/superadmin/permissions
 * @route   POST   /api/superadmin/permissions
 * @desc    List all permissions / Create a new permission
 */
router.get('/permissions', SuperAdminController.getPermissions);
router.post(
  '/permissions',
  validate(createPermissionSchema),
  SuperAdminController.createPermission,
);

/**
 * @route   DELETE /api/superadmin/permissions/:permissionId
 * @desc    Delete a permission (cascades to role assignments)
 */
router.delete(
  '/permissions/:permissionId',
  validate(deletePermissionSchema),
  SuperAdminController.deletePermission,
);

// ---------------------------------------------------------------------------
// SECURITY / BLACKLIST
// ---------------------------------------------------------------------------

/**
 * @route   GET    /api/superadmin/security/blacklist
 * @route   POST   /api/superadmin/security/blacklist
 * @route   DELETE /api/superadmin/security/blacklist/:value
 */
router.get('/security/blacklist', SuperAdminController.getBlacklist);
router.post(
  '/security/blacklist',
  validate(addToBlacklistSchema),
  SuperAdminController.addToBlacklist,
);
router.delete(
  '/security/blacklist/:value',
  validate(removeFromBlacklistSchema),
  SuperAdminController.removeFromBlacklist,
);

// ---------------------------------------------------------------------------
// TEAM INVITATIONS (platform-wide view)
// ---------------------------------------------------------------------------

/**
 * @route   GET /api/superadmin/invitations
 * @desc    View all team invitations across the platform (filterable by status/email)
 */
router.get('/invitations', SuperAdminController.listAllInvitations);

export default router;
