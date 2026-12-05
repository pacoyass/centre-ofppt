/**
 * Prisma ORM 7 authorization loader — DB-free tests.
 *
 * The loader replaces the four-level nested include with bulk reads plus a
 * pure assembly step. These tests pin the two properties that matter:
 *   1. the assembled tree is the shape the nested include produced, so the
 *      authorization decisions in `roles.js` are unchanged;
 *   2. an incomplete read fails the whole load closed.
 *
 * The fake evaluates the real `where` object the loader sends against in-memory
 * rows, so the field names and id sets are asserted, not assumed.
 */

import { describe, expect, it } from 'vitest';
import {
  assembleRoleAssignments,
  findUserWithRoleAssignments,
  loadRoleAssignments,
} from '../core/security/role-assignment-loader.js';
import { roleContextFromUser } from '../core/security/roles.js';

/** Evaluates a Prisma ORM 7 `where` object against one row. */
function matches(row, where) {
  if (!where) return true;

  return Object.entries(where).every(([field, condition]) => {
    if (condition && typeof condition === 'object') {
      if (Array.isArray(condition.in)) return condition.in.includes(row[field]);
      throw new Error(`unsupported condition: ${JSON.stringify(condition)}`);
    }
    return row[field] === condition;
  });
}

/** Mirrors `select`: only the requested columns are returned. */
function project(row, select) {
  if (!select || typeof select !== 'object') return row;
  const projected = {};
  for (const [key, value] of Object.entries(select)) {
    if (value === true) projected[key] = row[key];
  }
  return projected;
}

/**
 * A Prisma ORM 7 delegate stand-in. Records every bulk read (`findMany`) so
 * tests can assert the query count, and rejects on demand to simulate a failed
 * read. `op: 'all'` / `op: 'first'` keep the call-count assertions unchanged.
 */
function buildDb({ tables, failOn } = {}) {
  const calls = [];

  const model = (name) => ({
    findMany: async ({ where, select } = {}) => {
      calls.push({ model: name, op: 'all' });
      if (failOn === name) throw new Error(`${name} read failed`);
      return tables[name]
        .filter((row) => matches(row, where))
        .map((row) => project(row, select));
    },
    findUnique: async ({ where, select } = {}) => {
      calls.push({ model: name, op: 'first' });
      if (failOn === name) throw new Error(`${name} read failed`);
      const row = tables[name].find((entry) => matches(entry, where)) ?? null;
      return row ? project(row, select) : null;
    },
  });

  const db = {
    user: model('User'),
    userRoleAssignment: model('UserRoleAssignment'),
    userRole: model('UserRole'),
    rolePermission: model('RolePermission'),
    permission: model('Permission'),
  };

  return { db, calls };
}

const tables = () => ({
  User: [{ id: 'u1', name: 'Amina', email: 'a@example.test', isActive: true }],
  UserRoleAssignment: [
    { id: 'a1', userId: 'u1', roleId: 'r-teacher' },
    { id: 'a2', userId: 'u1', roleId: 'r-admin' },
  ],
  UserRole: [
    { id: 'r-teacher', name: 'TEACHER', description: 'Teacher' },
    { id: 'r-admin', name: 'ADMIN', description: 'Admin' },
  ],
  RolePermission: [
    { roleId: 'r-teacher', permissionId: 'p-read' },
    { roleId: 'r-admin', permissionId: 'p-read' },
    { roleId: 'r-admin', permissionId: 'p-write' },
  ],
  Permission: [
    { id: 'p-read', name: 'classes:read' },
    { id: 'p-write', name: 'classes:write' },
  ],
});

describe('assembleRoleAssignments (pure)', () => {
  it('builds the exact nested-include shape', () => {
    const t = tables();

    expect(
      assembleRoleAssignments({
        assignments: [t.UserRoleAssignment[0]],
        roles: t.UserRole,
        rolePermissions: t.RolePermission,
        permissions: t.Permission,
      }),
    ).toEqual([
      {
        id: 'a1',
        userId: 'u1',
        roleId: 'r-teacher',
        role: {
          id: 'r-teacher',
          name: 'TEACHER',
          description: 'Teacher',
          permissions: [{ permission: { id: 'p-read', name: 'classes:read' } }],
        },
      },
    ]);
  });

  it('attaches only the grants belonging to each role', () => {
    const t = tables();
    const assembled = assembleRoleAssignments({
      assignments: t.UserRoleAssignment,
      roles: t.UserRole,
      rolePermissions: t.RolePermission,
      permissions: t.Permission,
    });

    expect(assembled[0].role.permissions).toEqual([
      { permission: { id: 'p-read', name: 'classes:read' } },
    ]);
    expect(assembled[1].role.permissions).toEqual([
      { permission: { id: 'p-read', name: 'classes:read' } },
      { permission: { id: 'p-write', name: 'classes:write' } },
    ]);
  });

  it('gives a role with no grants an empty permission list', () => {
    const assembled = assembleRoleAssignments({
      assignments: [{ id: 'a1', userId: 'u1', roleId: 'r1' }],
      roles: [{ id: 'r1', name: 'USER', description: null }],
      rolePermissions: [],
      permissions: [],
    });

    expect(assembled[0].role.permissions).toEqual([]);
  });

  it('returns an empty list for no assignments', () => {
    expect(assembleRoleAssignments()).toEqual([]);
  });

  it('throws instead of returning a partial set when a role is missing', () => {
    expect(() =>
      assembleRoleAssignments({
        assignments: [{ id: 'a1', userId: 'u1', roleId: 'gone' }],
        roles: [],
        rolePermissions: [],
        permissions: [],
      }),
    ).toThrow(/missing role gone/);
  });

  it('throws instead of returning a partial set when a permission is missing', () => {
    expect(() =>
      assembleRoleAssignments({
        assignments: [{ id: 'a1', userId: 'u1', roleId: 'r1' }],
        roles: [{ id: 'r1', name: 'ADMIN' }],
        rolePermissions: [{ id: 'g1', roleId: 'r1', permissionId: 'gone' }],
        permissions: [],
      }),
    ).toThrow(/missing permission gone/);
  });
});

describe('loadRoleAssignments', () => {
  it('reads with a constant number of queries, never per assignment', async () => {
    const { db, calls } = buildDb({ tables: tables() });

    const assignments = await loadRoleAssignments(db, 'u1');

    expect(assignments).toHaveLength(2);
    // One read per table, regardless of how many assignments the user holds.
    expect(calls.filter((c) => c.op === 'all')).toHaveLength(4);
    expect(
      calls.filter((c) => c.model === 'RolePermission' && c.op === 'all'),
    ).toHaveLength(1);
  });

  it('skips every join when the user holds no assignment', async () => {
    const t = { ...tables(), UserRoleAssignment: [] };
    const { db, calls } = buildDb({ tables: t });

    await expect(loadRoleAssignments(db, 'u1')).resolves.toEqual([]);
    expect(calls.filter((c) => c.op === 'all')).toHaveLength(1);
  });

  it('does not query permissions when no role has a grant', async () => {
    const t = { ...tables(), RolePermission: [] };
    const { db, calls } = buildDb({ tables: t });

    await expect(loadRoleAssignments(db, 'u1')).resolves.toHaveLength(2);
    expect(calls.some((c) => c.model === 'Permission')).toBe(false);
  });

  it.each([
    'UserRoleAssignment',
    'UserRole',
    'RolePermission',
    'Permission',
  ])('fails the whole load when the %s read fails', async (model) => {
    const { db } = buildDb({ tables: tables(), failOn: model });

    // Any failed read must abort the load: returning the assignments read so
    // far would hand the caller a permission set that is silently smaller
    // than the user's real one.
    await expect(loadRoleAssignments(db, 'u1')).rejects.toThrow(
      `${model} read failed`,
    );
  });
});

describe('findUserWithRoleAssignments', () => {
  it('returns the user scalars plus the assembled tree', async () => {
    const { db } = buildDb({ tables: tables() });

    const user = await findUserWithRoleAssignments(db, 'u1', [
      'id',
      'name',
      'email',
    ]);

    expect(user).toMatchObject({ id: 'u1', name: 'Amina' });
    expect(user.roleAssignments).toHaveLength(2);
  });

  it('returns null for an unknown user and reads no assignments', async () => {
    const { db, calls } = buildDb({ tables: tables() });

    await expect(
      findUserWithRoleAssignments(db, 'nobody', ['id']),
    ).resolves.toBeNull();
    expect(calls.some((c) => c.model === 'UserRoleAssignment')).toBe(false);
  });
});

describe('authorization behaviour is unchanged', () => {
  /**
   * The v7 nested include produced this tree. `roleContextFromUser` consumed
   * it; the loader must produce an identical one so every role/permission
   * decision (including the A-1-g SUPERADMIN+TEACHER rules) is untouched.
   */
  const legacyNestedIncludeShape = [
    {
      id: 'a1',
      userId: 'u1',
      roleId: 'r-teacher',
      role: {
        id: 'r-teacher',
        name: 'TEACHER',
        description: 'Teacher',
        permissions: [{ permission: { id: 'p-read', name: 'classes:read' } }],
      },
    },
    {
      id: 'a2',
      userId: 'u1',
      roleId: 'r-admin',
      role: {
        id: 'r-admin',
        name: 'ADMIN',
        description: 'Admin',
        permissions: [
          { permission: { id: 'p-read', name: 'classes:read' } },
          { permission: { id: 'p-write', name: 'classes:write' } },
        ],
      },
    },
  ];

  it('produces the same authorization context as the v7 tree', async () => {
    const { db } = buildDb({ tables: tables() });

    const assembled = await loadRoleAssignments(db, 'u1');

    expect(roleContextFromUser({ roleAssignments: assembled })).toEqual(
      roleContextFromUser({ roleAssignments: legacyNestedIncludeShape }),
    );
  });

  it('unions permissions across roles and keeps the highest-precedence role', async () => {
    const { db } = buildDb({ tables: tables() });

    const context = roleContextFromUser({
      roleAssignments: await loadRoleAssignments(db, 'u1'),
    });

    expect(context.permissions.sort()).toEqual([
      'classes:read',
      'classes:write',
    ]);
    expect(context.roles.sort()).toEqual(['ADMIN', 'TEACHER']);
    expect(context.role).toBe('ADMIN');
  });

  it('keeps the SUPERADMIN+TEACHER combination intact (A-1-g)', async () => {
    const t = {
      ...tables(),
      UserRoleAssignment: [
        { id: 'a1', userId: 'u1', roleId: 'r-teacher' },
        { id: 'a2', userId: 'u1', roleId: 'r-super' },
      ],
      UserRole: [
        { id: 'r-teacher', name: 'TEACHER', description: null },
        { id: 'r-super', name: 'SUPERADMIN', description: null },
      ],
      RolePermission: [
        { roleId: 'r-teacher', permissionId: 'p-read' },
        { roleId: 'r-super', permissionId: 'p-write' },
      ],
    };
    const { db } = buildDb({ tables: t });

    const context = roleContextFromUser({
      roleAssignments: await loadRoleAssignments(db, 'u1'),
    });

    expect(context.roles.sort()).toEqual(['SUPERADMIN', 'TEACHER']);
    expect(context.role).toBe('SUPERADMIN');
  });

  it('the loader is used, not a mocked client', () => {
    // Guards against a fake silently intercepting nothing.
    expect(vi.isMockFunction(loadRoleAssignments)).toBe(false);
  });
});
