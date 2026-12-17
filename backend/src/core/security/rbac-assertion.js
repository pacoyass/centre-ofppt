/**
 * Boot-time RBAC assertion — Roadmap item 1.7 (deferred A-1-h follow-up).
 *
 * Roadmap 1.7 records that the role seed is "create-only, idempotent and
 * creates no users or credentials; only the boot-time assertion remains
 * unauthorised". This module is that assertion.
 *
 * It DETECTS an invalid role/permission state and fails closed; it never
 * seeds, repairs, deletes or rewrites a role, permission or grant. Correcting
 * a drifted catalogue stays an explicit operator action (`npm run seed:roles`),
 * so a misconfigured deployment stops instead of silently rewriting policy.
 *
 * The expected state is derived from prisma/role-catalogue.js — the single
 * source of truth shared with both seed scripts — so the assertion cannot
 * drift away from the policy it checks.
 *
 * Reads only; no user, credential or session row is touched and nothing
 * sensitive is logged.
 */

import {
  PERMISSIONS,
  policyPermissionNames,
  ROLE_PERMISSIONS,
  ROLES,
} from '../../../prisma/role-catalogue.js';

const permissionKey = (permission) =>
  `${permission.resource}:${permission.action}`;

/** Catalogue permission keys, e.g. `classes:read`. */
export const CATALOGUE_PERMISSION_NAMES = PERMISSIONS.map(permissionKey);

/** Every role the platform requires to exist. */
export const REQUIRED_ROLE_NAMES = ROLES.map((role) => role.name);

/**
 * Reads the role/permission/grant state and returns one human-readable string
 * per inconsistency. An empty array means the catalogue is correctly applied.
 *
 * Uses three flat queries rather than nested relations so the check does not
 * depend on relation field names.
 *
 * @param {object} prisma Prisma ORM 7 client (see `../config/prisma.js`)
 * @returns {Promise<string[]>}
 */
export async function findRoleCatalogueProblems(prisma) {
  const [roleRows, permissionRows, grantRows] = await Promise.all([
    prisma.userRole.findMany({ select: { id: true, name: true } }),
    prisma.permission.findMany({ select: { id: true, name: true } }),
    prisma.rolePermission.findMany({
      select: { roleId: true, permissionId: true },
    }),
  ]);

  const roleNames = new Set(roleRows.map((role) => role.name));
  const roleNameById = new Map(roleRows.map((role) => [role.id, role.name]));
  const permissionNameById = new Map(
    permissionRows.map((permission) => [permission.id, permission.name]),
  );
  const allPermissionNames = new Set(
    permissionRows.map((permission) => permission.name),
  );

  const problems = [];

  for (const name of REQUIRED_ROLE_NAMES) {
    if (!roleNames.has(name)) {
      problems.push(`Role '${name}' is missing.`);
    }
  }

  for (const name of CATALOGUE_PERMISSION_NAMES) {
    if (!allPermissionNames.has(name)) {
      problems.push(`Permission '${name}' is missing.`);
    }
  }

  const grantedByRole = new Map();
  for (const grant of grantRows) {
    const roleName = roleNameById.get(grant.roleId);
    const permissionName = permissionNameById.get(grant.permissionId);
    if (!roleName || !permissionName) continue;

    if (!grantedByRole.has(roleName)) grantedByRole.set(roleName, new Set());
    grantedByRole.get(roleName).add(permissionName);
  }

  for (const roleName of REQUIRED_ROLE_NAMES) {
    // A missing role is already reported above; comparing its grants would
    // only duplicate the same failure.
    if (!roleNames.has(roleName)) continue;

    const policy = ROLE_PERMISSIONS[roleName];
    // An explicit list only. An unknown policy value throws (fail closed)
    // instead of expanding to every permission present in the database.
    const expected = new Set(policyPermissionNames(roleName, policy));
    const actual = grantedByRole.get(roleName) ?? new Set();

    const missing = [...expected].filter((name) => !actual.has(name)).sort();
    const unexpected = [...actual].filter((name) => !expected.has(name)).sort();

    if (missing.length > 0) {
      problems.push(
        `Role '${roleName}' is missing ${missing.length} required grant(s): ${missing.join(', ')}.`,
      );
    }

    if (unexpected.length > 0) {
      problems.push(
        `Role '${roleName}' holds ${unexpected.length} grant(s) outside its policy: ${unexpected.join(', ')}.`,
      );
    }
  }

  return problems;
}

/**
 * Fails closed when the RBAC catalogue is missing or inconsistent.
 *
 * @param {object} prisma Prisma ORM 7 client (see `../config/prisma.js`)
 * @param {{ log?: (message: string) => void }} [options]
 * @throws {Error} when one or more problems are found
 */
export async function assertRoleCatalogue(prisma, { log = () => {} } = {}) {
  const problems = await findRoleCatalogueProblems(prisma);

  if (problems.length > 0) {
    throw new Error(
      [
        `RBAC catalogue assertion failed with ${problems.length} problem(s):`,
        ...problems.map((problem) => `  - ${problem}`),
        'The application will not serve traffic with an incomplete or drifted',
        'role catalogue. Repair it explicitly with: npm run seed:roles',
      ].join('\n'),
    );
  }

  log(
    `[RBAC] Catalogue verified: ${REQUIRED_ROLE_NAMES.length} roles, ${CATALOGUE_PERMISSION_NAMES.length} permissions, grants match policy.`,
  );
}
