import { describe, expect, it, vi } from 'vitest';
import {
  PERMISSIONS,
  ROLE_PERMISSIONS,
  ROLES,
} from '../../prisma/role-catalogue.js';
import {
  assertRoleCatalogue,
  CATALOGUE_PERMISSION_NAMES,
  findRoleCatalogueProblems,
  REQUIRED_ROLE_NAMES,
} from '../core/security/rbac-assertion.js';

/**
 * Boot-time RBAC assertion (Roadmap item 1.7).
 *
 * Deliberately DB-free: the assertion reads exactly three flat collections, so
 * a mocked Prisma is sufficient and the working database is never touched.
 * The "valid" state is derived from the real catalogue, so these tests verify
 * the assertion against the policy rather than against a hand-copied fixture.
 */

const keyOf = (permission) => `${permission.resource}:${permission.action}`;

const ALL_PERMISSION_NAMES = PERMISSIONS.map(keyOf);

/**
 * The Prisma ORM 7 write members. None of them may be touched by the boot
 * check, so each is spied on and asserted unused.
 */
const MUTATIONS = [
  'create',
  'createMany',
  'upsert',
  'update',
  'updateMany',
  'delete',
  'deleteMany',
];

/** The grants a role must hold under the catalogue's policy. */
function expectedGrants(roleName) {
  return [...ROLE_PERMISSIONS[roleName]];
}

/**
 * A Prisma ORM 7 stand-in: the three reads plus write spies.
 *
 * ORM 7 reads are a single call per model with one argument object
 * (`prisma.userRole.findMany({ select: ... })`), so the stand-in exposes
 * `findMany` resolving to the rows and keeps every write member as a spy that
 * must stay uncalled.
 */
function buildPrisma({ roleNames, permissionNames, grantsByRole }) {
  const mutationSpies = Object.fromEntries(
    MUTATIONS.map((name) => [name, vi.fn()]),
  );

  const handle = (rows) => ({
    ...mutationSpies,
    findMany: vi.fn(async () => rows),
  });

  const roleRows = roleNames.map((name) => ({ id: `role:${name}`, name }));
  const permissionRows = permissionNames.map((name) => ({
    id: `perm:${name}`,
    name,
  }));

  const grantRows = [];
  for (const [roleName, names] of Object.entries(grantsByRole)) {
    for (const name of names) {
      grantRows.push({
        roleId: `role:${roleName}`,
        permissionId: `perm:${name}`,
      });
    }
  }

  const prisma = {
    userRole: handle(roleRows),
    permission: handle(permissionRows),
    rolePermission: handle(grantRows),
  };

  return { prisma, mutationSpies };
}

/** The state the catalogue is supposed to produce. */
function validState(overrides = {}) {
  const permissionNames = overrides.permissionNames ?? ALL_PERMISSION_NAMES;
  const roleNames = overrides.roleNames ?? REQUIRED_ROLE_NAMES;

  const grantsByRole = overrides.grantsByRole ?? {
    SUPERADMIN: expectedGrants('SUPERADMIN', permissionNames),
    TEACHER: expectedGrants('TEACHER', permissionNames),
    ADMIN: expectedGrants('ADMIN', permissionNames),
    USER: expectedGrants('USER', permissionNames),
  };

  return { roleNames, permissionNames, grantsByRole };
}

function without(list, value) {
  return list.filter((item) => item !== value);
}

describe('boot-time RBAC assertion (Roadmap 1.7)', () => {
  describe('the catalogue policy it enforces', () => {
    it('requires the four system roles', () => {
      expect(REQUIRED_ROLE_NAMES).toEqual([
        'SUPERADMIN',
        'ADMIN',
        'USER',
        'TEACHER',
      ]);
    });

    it('gives TEACHER its 12 academic permissions plus both invitation permissions', () => {
      const teacher = ROLE_PERMISSIONS.TEACHER;

      expect(teacher).toHaveLength(14);
      expect(teacher).toContain('invitations:read');
      expect(teacher).toContain('invitations:write');
      expect(teacher.filter((name) => name.startsWith('classes:'))).toEqual([
        'classes:read',
        'classes:write',
      ]);
      expect(teacher).not.toContain('users:read');
      expect(teacher).not.toContain('roles:read');
      expect(teacher).not.toContain('audit-logs:read');
    });

    it('gives USER exactly its three own-data permissions', () => {
      expect([...ROLE_PERMISSIONS.USER].sort()).toEqual([
        'profile:read',
        'profile:write',
        'settings:read',
      ]);
    });

    it('keeps ADMIN free of every academic permission', () => {
      expect(ROLE_PERMISSIONS.ADMIN).toHaveLength(10);
      expect(
        ROLE_PERMISSIONS.ADMIN.some((name) =>
          /^(classes|students|enrollments|assessments|grading|appeals):/.test(
            name,
          ),
        ),
      ).toBe(false);
    });

    it('fails closed instead of expanding an invalid ALL policy', async () => {
      const original = ROLE_PERMISSIONS.SUPERADMIN;
      ROLE_PERMISSIONS.SUPERADMIN = 'ALL';
      try {
        const state = {
          roleNames: REQUIRED_ROLE_NAMES,
          permissionNames: ALL_PERMISSION_NAMES,
          grantsByRole: {
            SUPERADMIN: ALL_PERMISSION_NAMES,
            TEACHER: [...ROLE_PERMISSIONS.TEACHER],
            ADMIN: [...ROLE_PERMISSIONS.ADMIN],
            USER: [...ROLE_PERMISSIONS.USER],
          },
        };

        await expect(
          findRoleCatalogueProblems(buildPrisma(state).prisma),
        ).rejects.toThrow(/invalid permission policy/);
      } finally {
        ROLE_PERMISSIONS.SUPERADMIN = original;
      }
    });

    it('gives SUPERADMIN the platform permissions only, never an academic one', () => {
      expect(ROLE_PERMISSIONS.SUPERADMIN).toEqual(
        PERMISSIONS.filter(
          (permission) => permission.domain !== 'academic',
        ).map(keyOf),
      );
      expect(
        ROLE_PERMISSIONS.SUPERADMIN.some((name) =>
          /^(classes|students|enrollments|assessments|grading|appeals):/.test(
            name,
          ),
        ),
      ).toBe(false);
    });
  });

  describe('a correctly applied catalogue', () => {
    it('reports no problems', async () => {
      const { prisma } = buildPrisma(validState());

      await expect(findRoleCatalogueProblems(prisma)).resolves.toEqual([]);
    });

    it('resolves and logs the verified counts', async () => {
      const { prisma } = buildPrisma(validState());
      const log = vi.fn();

      await expect(
        assertRoleCatalogue(prisma, { log }),
      ).resolves.toBeUndefined();

      expect(log).toHaveBeenCalledTimes(1);
      expect(log.mock.calls[0][0]).toContain('4 roles');
      expect(log.mock.calls[0][0]).toContain('31 permissions');
    });

    it('performs no write of any kind, so boot can never repair state', async () => {
      const { prisma, mutationSpies } = buildPrisma(validState());

      await findRoleCatalogueProblems(prisma);

      for (const name of MUTATIONS) {
        expect(
          mutationSpies[name],
          `${name} must not be called`,
        ).not.toHaveBeenCalled();
      }
    });
  });

  describe('an invalid catalogue is detected, not repaired', () => {
    it('fails when a required role is missing', async () => {
      const state = validState({
        roleNames: without(REQUIRED_ROLE_NAMES, 'TEACHER'),
        grantsByRole: {
          SUPERADMIN: [...ROLE_PERMISSIONS.SUPERADMIN],
          ADMIN: [...ROLE_PERMISSIONS.ADMIN],
          USER: [...ROLE_PERMISSIONS.USER],
        },
      });
      const { prisma } = buildPrisma(state);

      const problems = await findRoleCatalogueProblems(prisma);

      expect(problems).toEqual(["Role 'TEACHER' is missing."]);
    });

    it('fails when a required permission is missing', async () => {
      const permissionNames = without(ALL_PERMISSION_NAMES, 'security:read');
      const { prisma } = buildPrisma({
        permissionNames,
        roleNames: REQUIRED_ROLE_NAMES,
        grantsByRole: {
          SUPERADMIN: [...ROLE_PERMISSIONS.SUPERADMIN],
          TEACHER: [...ROLE_PERMISSIONS.TEACHER],
          ADMIN: [...ROLE_PERMISSIONS.ADMIN],
          USER: [...ROLE_PERMISSIONS.USER],
        },
      });

      const problems = await findRoleCatalogueProblems(prisma);

      // The catalogue row is missing, and SUPERADMIN's grant for it can no
      // longer be resolved from the permission rows: both are reported.
      expect(problems).toHaveLength(2);
      expect(problems[0]).toContain("Permission 'security:read' is missing.");
      expect(problems[1]).toContain("Role 'SUPERADMIN' is missing 1");
    });

    it('fails when TEACHER is missing an invited-student permission', async () => {
      const state = validState();
      const { prisma } = buildPrisma({
        ...state,
        grantsByRole: {
          ...state.grantsByRole,
          TEACHER: without(state.grantsByRole.TEACHER, 'invitations:write'),
        },
      });

      const problems = await findRoleCatalogueProblems(prisma);

      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain("Role 'TEACHER' is missing 1 required");
      expect(problems[0]).toContain('invitations:write');
    });

    it('fails when TEACHER holds a permission outside its policy', async () => {
      const state = validState();
      const { prisma } = buildPrisma({
        ...state,
        grantsByRole: {
          ...state.grantsByRole,
          TEACHER: [...state.grantsByRole.TEACHER, 'users:delete'],
        },
      });

      const problems = await findRoleCatalogueProblems(prisma);

      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain("Role 'TEACHER' holds 1 grant(s) outside");
      expect(problems[0]).toContain('users:delete');
    });

    it('fails when USER loses own-data permissions', async () => {
      const state = validState();
      const { prisma } = buildPrisma({
        ...state,
        grantsByRole: { ...state.grantsByRole, USER: ['profile:read'] },
      });

      const problems = await findRoleCatalogueProblems(prisma);

      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain("Role 'USER' is missing 2 required");
      expect(problems[0]).toContain('profile:write');
      expect(problems[0]).toContain('settings:read');
    });

    it('fails when ADMIN gains a permission outside its policy', async () => {
      const state = validState();
      const { prisma } = buildPrisma({
        ...state,
        grantsByRole: {
          ...state.grantsByRole,
          ADMIN: [...state.grantsByRole.ADMIN, 'classes:write'],
        },
      });

      const problems = await findRoleCatalogueProblems(prisma);

      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain("Role 'ADMIN' holds 1 grant(s) outside");
      expect(problems[0]).toContain('classes:write');
    });

    it('fails when SUPERADMIN does not hold every permission', async () => {
      const state = validState();
      const { prisma } = buildPrisma({
        ...state,
        grantsByRole: {
          ...state.grantsByRole,
          SUPERADMIN: without(
            state.grantsByRole.SUPERADMIN,
            'permissions:assign',
          ),
        },
      });

      const problems = await findRoleCatalogueProblems(prisma);

      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain("Role 'SUPERADMIN' is missing 1 required");
      expect(problems[0]).toContain('permissions:assign');
    });

    it('reports every role and permission when the catalogue is absent', async () => {
      const { prisma } = buildPrisma({
        roleNames: [],
        permissionNames: [],
        grantsByRole: {},
      });

      const problems = await findRoleCatalogueProblems(prisma);

      expect(problems).toHaveLength(
        REQUIRED_ROLE_NAMES.length + CATALOGUE_PERMISSION_NAMES.length,
      );
      for (const name of REQUIRED_ROLE_NAMES) {
        expect(problems).toContain(`Role '${name}' is missing.`);
      }
    });

    it('throws a clear, actionable error and never writes', async () => {
      const { prisma, mutationSpies } = buildPrisma({
        roleNames: [],
        permissionNames: [],
        grantsByRole: {},
      });

      await expect(assertRoleCatalogue(prisma)).rejects.toThrow(
        /RBAC catalogue assertion failed with 35 problem\(s\)/,
      );
      await expect(assertRoleCatalogue(prisma)).rejects.toThrow(
        /npm run seed:roles/,
      );

      for (const name of MUTATIONS) {
        expect(mutationSpies[name]).not.toHaveBeenCalled();
      }
    });

    it('names no secret or user data in its failure message', async () => {
      const { prisma } = buildPrisma({
        roleNames: [],
        permissionNames: [],
        grantsByRole: {},
      });

      let message = '';
      try {
        await assertRoleCatalogue(prisma);
      } catch (error) {
        message = error.message;
      }

      expect(message).not.toMatch(/password|secret|token|hash|pepper/i);
    });
  });

  it('exposes the role names the catalogue defines', () => {
    expect(CATALOGUE_PERMISSION_NAMES).toHaveLength(31);
    expect(CATALOGUE_PERMISSION_NAMES).toContain('invitations:read');
    expect(ROLES).toHaveLength(4);
  });
});
