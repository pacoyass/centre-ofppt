/**
 * Authorization reads for Prisma ORM 7.
 *
 * The authorization context is the assignment→role→permission tree:
 *
 *   user → roleAssignments → role → permissions → permission
 *
 * Prisma ORM 7 can express that as one nested include. The same tree is loaded
 * here as four bulk reads (assignments, roles, rolePermissions, permissions)
 * plus a pure assembly step, so the query count stays constant and the
 * assembled shape is exactly the one consumers already read.
 *
 * Design rules (owner-approved):
 *   1. The assembled shape is byte-for-byte the shape the nested include
 *      produced, so no consumer changes its permission-reading code.
 *   2. No authorization semantics live here — only data shaping. Every
 *      role/permission decision stays in `roles.js`.
 *   3. Assembly is a pure function, separately testable with fixtures.
 *   4. No partial permission sets: an incomplete reference throws and the
 *      whole load fails closed instead of returning reduced permissions.
 *   5. Bulk reads only: the query count is constant, never per-assignment.
 */

/**
 * Builds `roleAssignments` in the nested-include shape:
 * `[{ ...assignment, role: { ...role, permissions: [{ permission }] } }]`.
 *
 * Pure: no I/O, no clock, no globals. Rows are joined by id.
 *
 * @param {object} rows
 * @param {Array<object>} [rows.assignments] `user_role_assignments` rows
 * @param {Array<object>} [rows.roles] `roles` rows
 * @param {Array<object>} [rows.rolePermissions] `role_permissions` rows
 * @param {Array<object>} [rows.permissions] `permissions` rows
 * @returns {Array<object>} assignments with their role and permission tree
 * @throws {Error} when a referenced role or permission row is missing
 */
export function assembleRoleAssignments({
  assignments = [],
  roles = [],
  rolePermissions = [],
  permissions = [],
} = {}) {
  const roleById = new Map(roles.map((role) => [role.id, role]));
  const permissionById = new Map(
    permissions.map((permission) => [permission.id, permission]),
  );

  /** roleId -> [{ permission }] */
  const permissionsByRole = new Map();
  for (const grant of rolePermissions) {
    const permission = permissionById.get(grant.permissionId);

    // A grant pointing at a permission that was not read means the read set is
    // inconsistent. Returning a smaller permission list would silently reduce
    // (or, worse, reshape) an authorization decision, so fail closed instead.
    if (!permission) {
      throw new Error(
        `Authorization load aborted: role_permission ${grant.id ?? '(unknown)'} references missing permission ${grant.permissionId}.`,
      );
    }

    const list = permissionsByRole.get(grant.roleId) ?? [];
    list.push({ permission });
    permissionsByRole.set(grant.roleId, list);
  }

  return assignments.map((assignment) => {
    const role = roleById.get(assignment.roleId);

    if (!role) {
      throw new Error(
        `Authorization load aborted: assignment ${assignment.id ?? '(unknown)'} references missing role ${assignment.roleId}.`,
      );
    }

    return {
      ...assignment,
      role: { ...role, permissions: permissionsByRole.get(role.id) ?? [] },
    };
  });
}

/** Columns selected for every joined table. */
const ASSIGNMENT_FIELDS = ['id', 'userId', 'roleId', 'assignedAt'];
const ROLE_FIELDS = ['id', 'name', 'description'];
const PERMISSION_FIELDS = ['id', 'name'];

/** `['id', 'name']` → `{ id: true, name: true }`, the v7 `select` shape. */
const selectOf = (fields) =>
  Object.fromEntries(fields.map((field) => [field, true]));

/** Unique, defined ids from `rows`, preserving first-seen order. */
const idsOf = (rows, key) => [...new Set(rows.map((row) => row[key]))];

/**
 * Loads one user's full assignment→role→permission tree.
 *
 * Query count is constant (at most four) regardless of how many roles or
 * permissions the user holds, so there is no N+1.
 *
 * ## Transactions and concurrency
 *
 * The reads are deliberately not wrapped in a `$transaction`: under
 * PostgreSQL's default READ COMMITTED each statement takes a fresh snapshot,
 * so the transaction would add BEGIN/COMMIT round-trips to the per-request
 * authentication path without buying snapshot consistency.
 *
 * Two distinct properties are therefore kept apart:
 *
 *   - **Concurrent consistency is NOT guaranteed.** A role grant changed
 *     between the first and the fourth read can produce a context assembled
 *     from two different states. This is an accepted limitation, documented
 *     here rather than papered over by a transaction that cannot fix it.
 *   - **Referential completeness IS enforced.** If a referenced role or
 *     permission row is missing, `assembleRoleAssignments` throws and the whole
 *     load fails closed instead of returning a smaller permission set.
 *
 * @param {object} prisma Prisma ORM 7 client
 * @param {string} userId
 * @returns {Promise<Array<object>>} the assignment tree, or `[]`
 */
export async function loadRoleAssignments(prisma, userId) {
  const assignments = await prisma.userRoleAssignment.findMany({
    where: { userId },
    select: selectOf(ASSIGNMENT_FIELDS),
  });

  if (assignments.length === 0) return [];

  const roleIds = idsOf(assignments, 'roleId');

  const roles = await prisma.userRole.findMany({
    where: { id: { in: roleIds } },
    select: selectOf(ROLE_FIELDS),
  });

  const rolePermissions = await prisma.rolePermission.findMany({
    where: { roleId: { in: roleIds } },
    select: { roleId: true, permissionId: true },
  });

  const permissionIds = idsOf(rolePermissions, 'permissionId');

  const permissions =
    permissionIds.length === 0
      ? []
      : await prisma.permission.findMany({
          where: { id: { in: permissionIds } },
          select: selectOf(PERMISSION_FIELDS),
        });

  return assembleRoleAssignments({
    assignments,
    roles,
    rolePermissions,
    permissions,
  });
}

/**
 * Loads the selected scalar fields of one user plus the assembled
 * `roleAssignments` tree consumers read for authorization.
 *
 * Returns `null` when the user does not exist.
 *
 * @param {object} prisma Prisma ORM 7 client
 * @param {string} userId
 * @param {string[]} fields scalar columns to select
 * @returns {Promise<object|null>} the user row with `roleAssignments`
 */
export async function findUserWithRoleAssignments(prisma, userId, fields) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: selectOf(fields),
  });

  if (!user) return null;

  const roleAssignments = await loadRoleAssignments(prisma, userId);

  return { ...user, roleAssignments };
}
