import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Step 4 of the SUPERADMIN decoupling.
 *
 * The console administers the platform's accounts through
 * `platform-users.service.js` - the same implementation `/admin` uses - instead
 * of importing `AdminService`. These tests drive both services against one
 * mocked shared module, so they pin the property the decoupling exists for: the
 * two consoles call the same function with the same arguments, and neither keeps
 * a private copy of the answer.
 *
 * The argument-order assertions are the point of the write cases.
 * `updateUserRole` takes an actor **id** and the full **actor**, and the shared
 * implementation reads role names off the actor to decide who may assign a
 * privileged role or modify a superadmin. Swapping the two would be a silent
 * privilege bug, so the order is pinned here rather than inferred from a
 * one-line delegation.
 */
const shared = vi.hoisted(() => ({
  getUsers: vi.fn(),
  listAllUsers: vi.fn(),
  updateMember: vi.fn(),
  updateUserRole: vi.fn(),
}));

vi.mock('../modules/auth/services/platform-users.service.js', () => ({
  PlatformUsersService: {
    getUsers: shared.getUsers,
    listAllUsers: shared.listAllUsers,
    updateMember: shared.updateMember,
    updateUserRole: shared.updateUserRole,
    toSafeUser: vi.fn((user) => user),
    toSafeUserWithRoles: vi.fn((user) => user),
  },
  findUserWithRoleAssignments: vi.fn(),
}));

const { SuperAdminService } = await import(
  '../modules/auth/services/superadmin.service.js'
);
const { AdminService } = await import(
  '../modules/auth/services/admin.service.js'
);

const page = (overrides = {}) => ({
  users: [],
  pagination: { total: 0, pages: 0, page: 1, limit: 10, ...overrides },
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('SUPERADMIN user management delegates to the shared module', () => {
  it('lists a page through the shared read', async () => {
    const result = page({ page: 2, limit: 5 });
    shared.getUsers.mockResolvedValue(result);

    const filters = { search: 'alice' };
    const returned = await SuperAdminService.getUsers(2, 5, filters);

    expect(shared.getUsers).toHaveBeenCalledWith(2, 5, filters);
    expect(returned).toBe(result);
  });

  it('lists the master list through the shared read', async () => {
    const result = page({ limit: 20 });
    shared.listAllUsers.mockResolvedValue(result);

    const filters = { search: '' };
    const returned = await SuperAdminService.listAllUsers(1, 20, filters);

    expect(shared.listAllUsers).toHaveBeenCalledWith(1, 20, filters);
    expect(returned).toBe(result);
  });

  it('writes an activation change through the shared write', async () => {
    const updated = { id: 'u1', isActive: false };
    shared.updateMember.mockResolvedValue(updated);

    const returned = await SuperAdminService.updateMember(
      'u1',
      { isActive: false },
      'sa-1',
    );

    expect(shared.updateMember).toHaveBeenCalledWith(
      'u1',
      { isActive: false },
      'sa-1',
    );
    expect(returned).toBe(updated);
  });

  it('replaces a role set keeping the actor id and the actor apart', async () => {
    const updated = { id: 'u1', role: 'ADMIN' };
    const actor = { userId: 'sa-1', roles: ['SUPERADMIN'] };
    shared.updateUserRole.mockResolvedValue(updated);

    const returned = await SuperAdminService.updateUserRole(
      'u1',
      'r-admin',
      'sa-1',
      actor,
    );

    expect(shared.updateUserRole).toHaveBeenCalledWith(
      'u1',
      'r-admin',
      'sa-1',
      actor,
    );
    // The actor itself - not a plain id - must reach the shared permission
    // checks, which read the actor's role names.
    expect(shared.updateUserRole.mock.calls[0][3]).toBe(actor);
    expect(returned).toBe(updated);
  });
});

describe('the console controller keeps its user-management wiring', () => {
  it('exposes a handler for every user-management route', async () => {
    // The source-guard test in `superadmin-platform-overview.test.js` reads this
    // controller as text, so it cannot catch a broken import or a handler that
    // stopped existing. Loading the module does.
    const { SuperAdminController } = await import(
      '../modules/auth/controllers/superadmin.controller.js'
    );

    for (const handler of [
      'getPlatformUsers',
      'getAllSystemUsers',
      'toggleUserStatus',
      'updateUserPlatformRole',
    ]) {
      expect(
        typeof SuperAdminController[handler],
        `${handler} must remain a handler`,
      ).toBe('function');
    }
  });
});

describe('both consoles answer from one implementation', () => {
  it('routes the admin console and the superadmin console to the same reads', async () => {
    await AdminService.getUsers(1, 10, { search: 'x' });
    await SuperAdminService.getUsers(1, 10, { search: 'x' });

    expect(shared.getUsers).toHaveBeenCalledTimes(2);
    expect(shared.getUsers.mock.calls[0]).toEqual(
      shared.getUsers.mock.calls[1],
    );
  });

  it('routes both consoles to the same master-list read', async () => {
    await AdminService.listAllUsers(3, 5, { search: 'x' });
    await SuperAdminService.listAllUsers(3, 5, { search: 'x' });

    expect(shared.listAllUsers).toHaveBeenCalledTimes(2);
    expect(shared.listAllUsers.mock.calls[0]).toEqual(
      shared.listAllUsers.mock.calls[1],
    );
  });

  it('routes both consoles to the same role write', async () => {
    const actor = { userId: 'sa-1', roles: ['SUPERADMIN'] };

    await AdminService.updateUserRole('u1', 'r-admin', 'sa-1', actor);
    await SuperAdminService.updateUserRole('u1', 'r-admin', 'sa-1', actor);

    expect(shared.updateUserRole).toHaveBeenCalledTimes(2);
    expect(shared.updateUserRole.mock.calls[0]).toEqual(
      shared.updateUserRole.mock.calls[1],
    );
  });
});
