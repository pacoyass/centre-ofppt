import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `SuperAdminService.getAllRoles` — the per-role totals four pages render.
 *
 * The route changed from "read both link tables flat and tally in JS" to
 * `groupBy … _count`. The numbers must not move: `/superadmin/roles`,
 * `/superadmin/users`, `/superadmin/invitations` and the platform overview all
 * read `_count.assignments` (the overview draws "Teaching accounts" from the
 * TEACHER figure), so a drift here is a visible figure on four screens.
 *
 * The last case is the regression guard: it fails if the implementation goes
 * back to pulling every assignment row out of PostgreSQL to count it in JS.
 */
const db = vi.hoisted(() => ({
  userRoleFindMany: vi.fn(),
  rolePermissionFindMany: vi.fn(),
  userRoleAssignmentFindMany: vi.fn(),
  rolePermissionGroupBy: vi.fn(),
  userRoleAssignmentGroupBy: vi.fn(),
}));

vi.mock('../core/config/prisma.js', () => ({
  default: {
    userRole: { findMany: db.userRoleFindMany },
    rolePermission: {
      findMany: db.rolePermissionFindMany,
      groupBy: db.rolePermissionGroupBy,
    },
    userRoleAssignment: {
      findMany: db.userRoleAssignmentFindMany,
      groupBy: db.userRoleAssignmentGroupBy,
    },
  },
}));

const { SuperAdminService } = await import(
  '../modules/auth/services/superadmin.service.js'
);

const ROLES = [
  { id: 'r-admin', name: 'ADMIN' },
  { id: 'r-teacher', name: 'TEACHER' },
  { id: 'r-user', name: 'USER' },
];

const group = (roleId, count) => ({ roleId, _count: { _all: count } });

beforeEach(() => {
  vi.clearAllMocks();
  db.userRoleFindMany.mockResolvedValue(ROLES);
  db.rolePermissionGroupBy.mockResolvedValue([
    group('r-admin', 10),
    group('r-teacher', 14),
  ]);
  db.userRoleAssignmentGroupBy.mockResolvedValue([group('r-teacher', 1)]);
});

describe('getAllRoles — per-role totals', () => {
  it('attaches the grouped counts to the role they belong to', async () => {
    const roles = await SuperAdminService.getAllRoles();

    expect(roles.map((role) => role._count)).toEqual([
      { permissions: 10, assignments: 0 },
      { permissions: 14, assignments: 1 },
      { permissions: 0, assignments: 0 },
    ]);
  });

  it('reports 0 for a role no row mentions, rather than omitting the role', async () => {
    const roles = await SuperAdminService.getAllRoles();

    // USER appears in neither group: it must still be listed, with zeros.
    expect(roles.map((role) => role.name)).toEqual([
      'ADMIN',
      'TEACHER',
      'USER',
    ]);
    expect(roles.find((role) => role.name === 'USER')._count).toEqual({
      permissions: 0,
      assignments: 0,
    });
  });

  it('keeps the role row itself on the response', async () => {
    const [first] = await SuperAdminService.getAllRoles();

    expect(first).toMatchObject({ id: 'r-admin', name: 'ADMIN' });
  });

  it('keeps the findAll ordering it was given', async () => {
    await SuperAdminService.getAllRoles();

    expect(db.userRoleFindMany).toHaveBeenCalledWith({
      orderBy: { name: 'asc' },
    });
  });

  it('asks PostgreSQL to group by roleId, not to return the rows', async () => {
    await SuperAdminService.getAllRoles();

    const expected = { by: ['roleId'], _count: { _all: true } };
    expect(db.rolePermissionGroupBy).toHaveBeenCalledWith(expected);
    expect(db.userRoleAssignmentGroupBy).toHaveBeenCalledWith(expected);
  });

  it('does not load either link table row by row', async () => {
    await SuperAdminService.getAllRoles();

    // The regression this guards: counting in JS transferred one row per
    // assignment on every call, which grows with the platform instead of with
    // the number of roles.
    expect(db.rolePermissionFindMany).not.toHaveBeenCalled();
    expect(db.userRoleAssignmentFindMany).not.toHaveBeenCalled();
  });

  it('counts a role that holds assignments but no permissions', async () => {
    // The fourth corner the cases above cannot show: ADMIN has permissions and
    // no assignments, TEACHER has both, USER has neither. A role with
    // assignments and no permissions must not read as zero.
    db.rolePermissionGroupBy.mockResolvedValue([]);
    db.userRoleAssignmentGroupBy.mockResolvedValue([group('r-admin', 3)]);

    const [admin] = await SuperAdminService.getAllRoles();

    expect(admin._count).toEqual({ permissions: 0, assignments: 3 });
  });

  it('rejects when a count read fails, instead of reporting zeros', async () => {
    // `?? 0` is only reachable after a successful read of that table. A rejected
    // `groupBy` must propagate: swallowing it here would publish a failed read as
    // an all-zero distribution, which is the difference between "no role holds
    // this" and "we could not count it".
    db.userRoleAssignmentGroupBy.mockRejectedValue(new Error('count failed'));

    await expect(SuperAdminService.getAllRoles()).rejects.toThrow(
      'count failed',
    );
  });

  it('applies no user filter, so a soft-deleted holder is still counted', async () => {
    await SuperAdminService.getAllRoles();

    // These counts include assignments held by soft-deleted accounts, by design:
    // adding `where: { user: { deletedAt: null } }` here would silently change a
    // figure four pages render. The absence of a `where` IS that contract, so it
    // is asserted rather than left to a comment.
    expect(db.userRoleAssignmentGroupBy.mock.calls[0][0]).not.toHaveProperty(
      'where',
    );
    expect(db.rolePermissionGroupBy.mock.calls[0][0]).not.toHaveProperty(
      'where',
    );
  });
});
