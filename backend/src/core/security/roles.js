/**
 * A-1-g: multi-role authorization helpers.
 *
 * A user holds zero or more roles through `user_role_assignments`. Every
 * authorization decision derives from the full assignment set:
 *   - `roles`  is the list of role names the account holds simultaneously,
 *   - `permissions` is the UNION of the permissions of those roles,
 *   - `role` / `roleId` are the highest-precedence role, kept only so legacy
 *     single-role consumers (redirects, labels) keep working.
 *
 * The access token carries the same summary for frontend routing, but the
 * backend never trusts it: `authenticate` re-resolves the role set from the
 * database on every request, so a revoked role cannot stay alive in a token.
 */

/** Highest-privilege first. Used only for the legacy "primary role" summary. */
export const ROLE_PRIORITY = ['SUPERADMIN', 'ADMIN', 'TEACHER', 'USER'];

/** Roles that may never be handed out by a non-SUPERADMIN actor. */
export const PRIVILEGED_ROLES = ['SUPERADMIN', 'TEACHER'];

/** Prisma include for the assignment set used by authentication. */
export const roleAssignmentPermissionsInclude = {
  include: {
    role: {
      include: {
        permissions: {
          include: { permission: true },
        },
      },
    },
  },
};

/** Prisma include for the assignment set used by admin/list views. */
export const roleAssignmentInclude = {
  include: { role: true },
};

const roleNameOf = (entry) =>
  typeof entry === 'string'
    ? entry
    : (entry?.name ?? entry?.role?.name ?? null);

/**
 * Normalizes a role input (single name, name list, or authenticated context)
 * into a list of role names.
 */
export function toRoleNames(input) {
  if (!input) return [];
  if (typeof input === 'string') return [input];
  if (Array.isArray(input)) return input.map(roleNameOf).filter(Boolean);
  if (Array.isArray(input.roles))
    return input.roles.map(roleNameOf).filter(Boolean);
  const single = roleNameOf(input.role);
  return single ? [single] : [];
}

export function getPrimaryRole(roleNames = []) {
  for (const role of ROLE_PRIORITY) {
    if (roleNames.includes(role)) return role;
  }
  return roleNames[0] ?? null;
}

/**
 * Aggregates the permission names granted by every assignment.
 * Accepts either `[{ role: { permissions: [{ permission: { name } }] } }]`
 * (database shape) or a bare role object with a permissions list.
 */
export function collectPermissions(assignments = []) {
  const permissions = new Set();

  for (const assignment of assignments) {
    const list = assignment?.role?.permissions ?? assignment?.permissions ?? [];
    for (const entry of list) {
      const name = entry?.permission?.name ?? entry?.name;
      if (name) permissions.add(name);
    }
  }

  return [...permissions];
}

function summarizeRole(role) {
  if (!role?.name) return null;
  return {
    id: role.id ?? null,
    name: role.name,
    description: role.description ?? null,
  };
}

/**
 * Builds the authorization context for a user row.
 *
 * `await prisma.user.findUnique({ include: { roleAssignments: ... } })` is the
 * production shape. A legacy single `userRole` shape is still understood so an
 * unmigrated payload (or an older fixture) resolves to exactly one role rather
 * than to no access at all.
 */
export function roleContextFromUser(user = {}) {
  const assignments = Array.isArray(user.roleAssignments)
    ? user.roleAssignments
    : [];

  if (assignments.length > 0) {
    const roleDetails = [];
    for (const assignment of assignments) {
      const summary = summarizeRole(assignment?.role);
      if (summary && !roleDetails.some((r) => r.name === summary.name)) {
        roleDetails.push(summary);
      }
    }

    const roles = roleDetails.map((r) => r.name);
    const primary = getPrimaryRole(roles) ?? 'USER';
    const primaryRole =
      roleDetails.find((r) => r.name === primary) ?? roleDetails[0] ?? null;

    return {
      roles: roles.length > 0 ? roles : [primary],
      role: primary,
      roleId: primaryRole?.id ?? null,
      roleIds: roleDetails.map((r) => r.id).filter(Boolean),
      permissions: collectPermissions(assignments),
      roleDetails,
      primaryRole,
      assignments,
    };
  }

  // Legacy shape: a single role relation (or an explicit role name).
  const legacyRole = user.userRole ?? null;
  const legacyName = user.role?.name ?? user.role ?? legacyRole?.name ?? null;
  const roleNames = legacyName ? [legacyName] : [];
  const primary = getPrimaryRole(roleNames) ?? 'USER';
  const primaryRole = summarizeRole(
    legacyRole?.name ? legacyRole : { id: user.roleId, name: primary },
  );

  return {
    roles: roleNames.length > 0 ? roleNames : [primary],
    role: primary,
    roleId: primaryRole?.id ?? user.roleId ?? null,
    roleIds: primaryRole?.id ? [primaryRole.id] : [],
    permissions: collectPermissions(legacyRole ? [legacyRole] : []),
    roleDetails: primaryRole ? [primaryRole] : [],
    primaryRole,
    assignments,
  };
}

export function isPrivilegedRole(roleName) {
  return PRIVILEGED_ROLES.includes(roleName);
}
