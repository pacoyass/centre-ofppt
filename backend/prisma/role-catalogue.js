/**
 * prisma/role-catalogue.js
 *
 * Single source of truth for system roles, permissions and their grants.
 * Shared by:
 *   - prisma/seed.js       (local development; also creates demo users)
 *   - prisma/seed-roles.js (production-safe; A-1-h)
 *
 * CREATE-ONLY BY DESIGN (A-1-h):
 *   - a role, permission or grant that already exists is left byte-for-byte
 *     untouched (no update, no delete, no id change);
 *   - no user, credential or session row is ever written here.
 * Re-running is therefore idempotent and additive, never destructive.
 */

// ---------------------------------------------------------------------------
// Roles
// ---------------------------------------------------------------------------
export const ROLES = [
  {
    name: 'SUPERADMIN',
    description:
      'Full platform access. Manages roles, permissions, and all users.',
    isSystem: true,
  },
  {
    name: 'ADMIN',
    description:
      'Manages users and invitations. Cannot modify system roles or permissions.',
    isSystem: true,
  },
  {
    name: 'USER',
    description: 'Standard authenticated user with access to their own data.',
    isSystem: true,
  },
  {
    name: 'TEACHER',
    description:
      'Teaching capability: own classes, students, enrollments, assessments, grading, result publication and appeal decisions. No platform administration permissions.',
    isSystem: true,
  },
];

// ---------------------------------------------------------------------------
// Permissions — resource:action naming convention
// ---------------------------------------------------------------------------
export const PERMISSIONS = [
  // Users
  {
    resource: 'users',
    action: 'read',
    description: 'View user list and profiles',
  },
  {
    resource: 'users',
    action: 'write',
    description: 'Create and update user accounts',
  },
  {
    resource: 'users',
    action: 'delete',
    description: 'Permanently delete user accounts',
  },

  // Roles
  {
    resource: 'roles',
    action: 'read',
    description: 'View roles and their permissions',
  },
  {
    resource: 'roles',
    action: 'write',
    description: 'Create and modify roles',
  },
  {
    resource: 'roles',
    action: 'delete',
    description: 'Delete non-system roles',
  },

  // Permissions
  {
    resource: 'permissions',
    action: 'read',
    description: 'View all system permissions',
  },
  {
    resource: 'permissions',
    action: 'write',
    description: 'Create new permissions',
  },
  {
    resource: 'permissions',
    action: 'delete',
    description: 'Delete permissions',
  },
  {
    resource: 'permissions',
    action: 'assign',
    description: 'Assign and revoke permissions from roles',
  },

  // Audit logs
  {
    resource: 'audit-logs',
    action: 'read',
    description: 'View audit log entries',
  },

  // Team Invitations
  {
    resource: 'invitations',
    action: 'read',
    description: 'View team invitations',
  },
  {
    resource: 'invitations',
    action: 'write',
    description: 'Create and revoke team invitations',
  },

  // Security / Blacklist
  {
    resource: 'security',
    action: 'read',
    description: 'View security blacklist',
  },
  {
    resource: 'security',
    action: 'write',
    description: 'Manage security blacklist entries',
  },

  // Profile (own)
  { resource: 'profile', action: 'read', description: 'Read own profile data' },
  {
    resource: 'profile',
    action: 'write',
    description: 'Update own profile data',
  },

  // Settings
  {
    resource: 'settings',
    action: 'read',
    description: 'View platform settings',
  },
  {
    resource: 'settings',
    action: 'write',
    description: 'Modify platform settings',
  },

  // -------------------------------------------------------------------------
  // Academic (A-1-c, owner-approved 2026-11-02) — 12 keys, no more.
  // Owned resources only; ownership is enforced by the future academic routes,
  // never by the permission key alone. Deliberately absent:
  //   dashboard:read, imports:*, results:read, profile:* on TEACHER.
  // -------------------------------------------------------------------------
  {
    resource: 'classes',
    action: 'read',
    domain: 'academic',
    description: 'View own classes, including archived ones',
  },
  {
    resource: 'classes',
    action: 'write',
    domain: 'academic',
    description:
      'Create, update, archive and restore own classes (classes are never deleted)',
  },
  {
    resource: 'students',
    action: 'read',
    domain: 'academic',
    description: 'View students enrolled in own classes',
  },
  {
    resource: 'students',
    action: 'write',
    domain: 'academic',
    description:
      'Create student accounts for own classes and update their academic details',
  },
  {
    resource: 'enrollments',
    action: 'read',
    domain: 'academic',
    description: 'View enrollment history and status for own classes',
  },
  {
    resource: 'enrollments',
    action: 'write',
    domain: 'academic',
    description:
      'Enroll, withdraw, complete and reinstate students in own classes',
  },
  {
    resource: 'assessments',
    action: 'read',
    domain: 'academic',
    description:
      'View own assessments, versions, questions and submission lists',
  },
  {
    resource: 'assessments',
    action: 'write',
    domain: 'academic',
    description:
      'Author, publish, close and archive own assessments and publish their results',
  },
  {
    resource: 'grading',
    action: 'read',
    domain: 'academic',
    description: 'View marks, breakdowns and grade history for own assessments',
  },
  {
    resource: 'grading',
    action: 'write',
    domain: 'academic',
    description:
      'Override answer grades, void and finalize attempts on own assessments',
  },
  {
    resource: 'appeals',
    action: 'read',
    domain: 'academic',
    description: 'View appeals and message threads for own assessments',
  },
  {
    resource: 'appeals',
    action: 'write',
    domain: 'academic',
    description: 'Decide appeals and message students for own assessments',
  },
];

/**
 * A-1-d / B-3: the owner-approved route→permission mappings.
 *
 * These are policy records, not a second permission catalogue: the keys above
 * remain the only definition of a permission. Academic routes must import this
 * map when they are implemented so the mapping cannot drift from the policy.
 *
 * - publishing results is an assessment lifecycle action (`assessments:write`);
 *   it changes visibility, never a mark.
 * - deciding an appeal is an appeal workflow action (`appeals:write`); the score
 *   adjustment it may carry stays a consequence of the decision and is NOT
 *   gated by `grading:write`.
 */
export const ACADEMIC_OPERATION_PERMISSIONS = {
  publishResults: 'assessments:write',
  decideAppeal: 'appeals:write',
  overrideGrade: 'grading:write',
};

/**
 * A-1-g: the academic permission domain.
 *
 * Derived from the single `PERMISSIONS` source of truth through the explicit
 * `domain: 'academic'` metadata above. There is deliberately no second
 * catalogue, no hardcoded name list and no prefix matching, so the domain
 * cannot drift from the permission definitions.
 *
 * `requirePermission` uses `isAcademicPermission` to decide whether the
 * ADMIN/SUPERADMIN bypass may apply to a request.
 */
export const ACADEMIC_PERMISSIONS = PERMISSIONS.filter(
  (permission) => permission.domain === 'academic',
).map((permission) => `${permission.resource}:${permission.action}`);

export const isAcademicPermission = (permission) =>
  ACADEMIC_PERMISSIONS.includes(permission);

/**
 * The platform-administration domain: every permission that is not academic.
 *
 * SUPERADMIN receives exactly these grants. It must never hold an academic
 * permission: platform administration and teaching are separate capabilities,
 * and the middleware denies academic permissions to any ADMIN/SUPERADMIN
 * account even if a stale grant remains.
 */
export const PLATFORM_PERMISSIONS = PERMISSIONS.filter(
  (permission) => permission.domain !== 'academic',
).map((permission) => `${permission.resource}:${permission.action}`);

// ---------------------------------------------------------------------------
// Role → Permission mapping
// SUPERADMIN gets the platform permissions only; academic ones are TEACHER-only.
// ADMIN manages users & invitations, reads audit logs. No academic permission.
// USER accesses only their own profile and settings.
// TEACHER holds the 12 academic permissions plus the two invitation permissions
// the professor needs to provision student accounts (Phase 5.3, owner-approved
// 2026-11-04). This deliberately supersedes A-1-c's "no platform permission at
// all": student provisioning must not be restricted to SUPERADMIN. TEACHER still
// holds no user, role, permission, audit-log or security permission.
// ---------------------------------------------------------------------------
export const ROLE_PERMISSIONS = {
  SUPERADMIN: PLATFORM_PERMISSIONS,
  TEACHER: [
    'classes:read',
    'classes:write',
    'students:read',
    'students:write',
    'enrollments:read',
    'enrollments:write',
    'assessments:read',
    'assessments:write',
    'grading:read',
    'grading:write',
    'appeals:read',
    'appeals:write',
    // Student-account provisioning: the professor issues the invitations.
    'invitations:read',
    'invitations:write',
  ],
  ADMIN: [
    'users:read',
    'users:write',
    'users:delete',
    'roles:read',
    'audit-logs:read',
    'invitations:read',
    'invitations:write',
    'profile:read',
    'profile:write',
    'settings:read',
  ],
  USER: ['profile:read', 'profile:write', 'settings:read'],
};

/**
 * Returns a role's explicit permission list, or throws.
 *
 * The old `'ALL'` sentinel is gone: a policy must name every permission it
 * grants. An unknown value fails closed instead of expanding to every
 * permission in the database, which would silently hand a role all access.
 *
 * @param {string} roleName role the policy belongs to (used in the error)
 * @param {unknown} [policy] policy value; defaults to the catalogue entry
 * @returns {string[]}
 */
export function policyPermissionNames(
  roleName,
  policy = ROLE_PERMISSIONS[roleName],
) {
  if (!Array.isArray(policy)) {
    throw new Error(
      `Role '${roleName}' has an invalid permission policy: expected an explicit permission list, received ${JSON.stringify(policy)}.`,
    );
  }
  return policy;
}

/**
 * Roles whose *description* may be refreshed in place. Strictly scoped: no
 * other role row, column or grant is ever updated, so the A-1-h create-only
 * guarantee keeps holding. A description carries no authorization meaning, so
 * refreshing one cannot change access.
 */
const DESCRIPTION_REFRESH = new Set(['TEACHER']);

/**
 * Seed roles, permissions and role-permission grants.
 *
 * Existing rows are never updated or removed except the (whitelisted) role
 * description refresh above; every other field is left untouched. No user or
 * credential data is read, written or returned.
 *
 * The first argument is the Prisma ORM 7 client (`src/core/config/prisma.js`),
 * whose model delegates are the camelCase model names (`prisma.userRole`,
 * `prisma.permission`, `prisma.rolePermission`).
 *
 * @param {object} prisma Prisma ORM 7 client
 * @param {{ dryRun?: boolean, log?: (message: string) => void }} [options]
 */
export async function seedRoleCatalogue(
  prisma,
  { dryRun = false, log = () => {} } = {},
) {
  const summary = {
    dryRun,
    roles: { created: [], existing: [], updated: [] },
    permissions: { created: [], existing: [] },
    grants: { created: [], existing: [] },
  };

  const roleIds = new Map();
  for (const role of ROLES) {
    const existing = await prisma.userRole.findUnique({
      where: { name: role.name },
      select: { id: true, description: true },
    });

    if (existing) {
      summary.roles.existing.push(role.name);

      if (
        DESCRIPTION_REFRESH.has(role.name) &&
        existing.description !== role.description
      ) {
        summary.roles.updated.push(role.name);
        if (!dryRun) {
          await prisma.userRole.update({
            where: { id: existing.id },
            data: { description: role.description },
          });
        }
      }

      roleIds.set(role.name, existing.id);
      continue;
    }

    summary.roles.created.push(role.name);
    if (dryRun) continue;

    // Only `created.id` is consumed; the wider returned row stays local.
    const created = await prisma.userRole.create({ data: role });
    roleIds.set(role.name, created.id);
  }

  const permissionIds = new Map();
  for (const permission of PERMISSIONS) {
    const name = `${permission.resource}:${permission.action}`;
    const existing = await prisma.permission.findUnique({
      where: { name },
      select: { id: true },
    });

    if (existing) {
      summary.permissions.existing.push(name);
      permissionIds.set(name, existing.id);
      continue;
    }

    summary.permissions.created.push(name);
    if (dryRun) continue;

    const created = await prisma.permission.create({
      data: {
        // Explicit whitelist of persisted columns only. `PERMISSIONS` carries
        // non-persisted metadata (the A-1-g `domain` marker), which must never
        // reach the client and which `Permission` has no column for.
        name,
        resource: permission.resource,
        action: permission.action,
        description: permission.description,
      },
    });
    permissionIds.set(name, created.id);
  }

  for (const [roleName, permissions] of Object.entries(ROLE_PERMISSIONS)) {
    const roleId = roleIds.get(roleName);

    if (!roleId) {
      if (dryRun) {
        log(`[dry-run] ${roleName} does not exist yet; its grants are skipped`);
        continue;
      }
      throw new Error(
        `Role '${roleName}' is still missing after role seeding — aborting before touching grants.`,
      );
    }

    // An explicit list only. `policyPermissionNames` throws on an unknown
    // policy value, so no role can silently receive every permission again.
    const targetNames = policyPermissionNames(roleName, permissions);

    for (const permissionName of targetNames) {
      const permissionId = permissionIds.get(permissionName);

      if (!permissionId && !dryRun) {
        const row = await prisma.permission.findUnique({
          where: { name: permissionName },
          select: { id: true },
        });
        if (!row) {
          throw new Error(
            `Permission '${permissionName}' does not exist — refusing to continue.`,
          );
        }
        permissionIds.set(permissionName, row.id);
      }

      const resolvedId = permissionIds.get(permissionName);
      if (!resolvedId) {
        log(`[dry-run] ${roleName} + ${permissionName} (pending creation)`);
        continue;
      }

      const existingGrant = await prisma.rolePermission.findUnique({
        where: { roleId_permissionId: { roleId, permissionId: resolvedId } },
        select: { roleId: true },
      });

      if (existingGrant) {
        summary.grants.existing.push(`${roleName}:${permissionName}`);
        continue;
      }

      summary.grants.created.push(`${roleName}:${permissionName}`);
      if (dryRun) continue;

      await prisma.rolePermission.create({
        data: {
          roleId,
          permissionId: resolvedId,
        },
      });
    }
  }

  return summary;
}
