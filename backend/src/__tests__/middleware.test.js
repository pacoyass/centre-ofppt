import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

/**
 * Prisma ORM 7 stand-in. `authenticate` reads the session through the v7
 * singleton and the role context through the role-assignment loader, so the
 * fake maps each v7 delegate method onto the terminal read this suite drives.
 * The assignment/permission reads default to empty, which keeps every fixture
 * on the empty-role-context path.
 */
const dbMock = vi.hoisted(() => ({
  sessionFirst: vi.fn(),
  userFirst: vi.fn(),
  assignmentAll: vi.fn(async () => []),
  roleAll: vi.fn(async () => []),
  rolePermissionAll: vi.fn(async () => []),
  permissionAll: vi.fn(async () => []),
}));

vi.mock('../core/config/prisma.js', () => ({
  default: {
    refreshToken: { findUnique: dbMock.sessionFirst },
    user: { findUnique: dbMock.userFirst },
    userRoleAssignment: { findMany: dbMock.assignmentAll },
    userRole: { findMany: dbMock.roleAll },
    rolePermission: { findMany: dbMock.rolePermissionAll },
    permission: { findMany: dbMock.permissionAll },
  },
}));

vi.mock('../core/utils/auth.js', () => ({
  verifyAccessToken: vi.fn(),
}));

let verifyAccessToken;
let authenticate, authorize, requirePermission, validate;

beforeAll(async () => {
  verifyAccessToken = (await import('../core/utils/auth.js')).verifyAccessToken;
  const mod = await import('../core/middlewares/auth.middleware.js');
  authenticate = mod.authenticate;
  authorize = mod.authorize;
  requirePermission = mod.requirePermission;
  validate = (await import('../core/middlewares/validate.middleware.js'))
    .validate;
});

beforeEach(() => {
  vi.clearAllMocks();
});

function mockReq(overrides = {}) {
  return {
    headers: {},
    cookies: {},
    originalUrl: '/api/some-route',
    ...overrides,
  };
}

function mockRes() {
  return {};
}

describe('authenticate', () => {
  const next = vi.fn();

  it('should call next() with valid Bearer token', async () => {
    verifyAccessToken.mockResolvedValue({
      userId: 'user-1',
      sessionId: 'session-1',
    });
    dbMock.sessionFirst.mockResolvedValue({
      id: 'session-1',
      expiresAt: new Date(Date.now() + 60_000),
    });
    dbMock.userFirst.mockResolvedValue({
      id: 'user-1',
      name: 'Test',
      email: 'test@example.com',
      isActive: true,
      deletedAt: null,
      mfaRecoveryPending: false,
      userRole: { name: 'USER', permissions: [] },
    });

    const req = mockReq({ headers: { authorization: 'Bearer valid-token' } });
    await authenticate(req, mockRes(), next);
    expect(next).toHaveBeenCalledWith();
    expect(req.user).toBeDefined();
    expect(req.user.userId).toBe('user-1');
  });

  it('should fallback to cookie when no Authorization header', async () => {
    verifyAccessToken.mockResolvedValue({
      userId: 'user-1',
      sessionId: 'session-1',
    });
    dbMock.sessionFirst.mockResolvedValue({
      id: 'session-1',
      expiresAt: new Date(Date.now() + 60_000),
    });
    dbMock.userFirst.mockResolvedValue({
      id: 'user-1',
      name: 'Test',
      email: 'test@example.com',
      isActive: true,
      deletedAt: null,
      mfaRecoveryPending: false,
      userRole: { name: 'USER', permissions: [] },
    });

    const req = mockReq({ cookies: { accessToken: 'cookie-token' } });
    await authenticate(req, mockRes(), next);
    expect(next).toHaveBeenCalledWith();
    expect(req.user.userId).toBe('user-1');
  });

  it('should throw UnauthorizedError when no token is present', async () => {
    const req = mockReq();
    await authenticate(req, mockRes(), next);
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 401 }),
    );
  });

  it('should throw UnauthorizedError when session is revoked', async () => {
    verifyAccessToken.mockResolvedValue({
      userId: 'user-1',
      sessionId: 'revoked-session',
    });
    dbMock.sessionFirst.mockResolvedValue(null);

    const req = mockReq({ headers: { authorization: 'Bearer token' } });
    await authenticate(req, mockRes(), next);
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 401,
        message: 'Session has been revoked',
      }),
    );
  });

  it('should throw UnauthorizedError when user is deleted', async () => {
    verifyAccessToken.mockResolvedValue({
      userId: 'user-1',
      sessionId: 'session-1',
    });
    dbMock.sessionFirst.mockResolvedValue({
      id: 'session-1',
      expiresAt: new Date(Date.now() + 60_000),
    });
    dbMock.userFirst.mockResolvedValue({
      id: 'user-1',
      deletedAt: new Date(),
      isActive: true,
    });

    const req = mockReq({ headers: { authorization: 'Bearer token' } });
    await authenticate(req, mockRes(), next);
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 401 }),
    );
  });

  it('should throw ForbiddenError when user is inactive', async () => {
    verifyAccessToken.mockResolvedValue({
      userId: 'user-1',
      sessionId: 'session-1',
    });
    dbMock.sessionFirst.mockResolvedValue({
      id: 'session-1',
      expiresAt: new Date(Date.now() + 60_000),
    });
    dbMock.userFirst.mockResolvedValue({
      id: 'user-1',
      isActive: false,
      deletedAt: null,
      mfaRecoveryPending: false,
    });

    const req = mockReq({ headers: { authorization: 'Bearer token' } });
    await authenticate(req, mockRes(), next);
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 403 }),
    );
  });

  it('should throw ForbiddenError when MFA recovery is pending on restricted path', async () => {
    verifyAccessToken.mockResolvedValue({
      userId: 'user-1',
      sessionId: 'session-1',
    });
    dbMock.sessionFirst.mockResolvedValue({
      id: 'session-1',
      expiresAt: new Date(Date.now() + 60_000),
    });
    dbMock.userFirst.mockResolvedValue({
      id: 'user-1',
      isActive: true,
      deletedAt: null,
      mfaRecoveryPending: true,
      userRole: { name: 'USER', permissions: [] },
    });

    const req = mockReq({
      headers: { authorization: 'Bearer token' },
      originalUrl: '/api/admin/delete-user',
    });
    await authenticate(req, mockRes(), next);
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 403 }),
    );
  });

  it('should allow MFA recovery pending user on allowed paths', async () => {
    verifyAccessToken.mockResolvedValue({
      userId: 'user-1',
      sessionId: 'session-1',
    });
    dbMock.sessionFirst.mockResolvedValue({
      id: 'session-1',
      expiresAt: new Date(Date.now() + 60_000),
    });
    dbMock.userFirst.mockResolvedValue({
      id: 'user-1',
      name: 'Test',
      email: 'test@example.com',
      isActive: true,
      deletedAt: null,
      mfaRecoveryPending: true,
      userRole: { name: 'USER', permissions: [] },
    });

    const req = mockReq({
      headers: { authorization: 'Bearer token' },
      originalUrl: '/auth/mfa/setup',
    });
    await authenticate(req, mockRes(), next);
    expect(next).toHaveBeenCalledWith();
    expect(req.user).toBeDefined();
  });

  it('should not allow a query string to smuggle an allowed path', async () => {
    verifyAccessToken.mockResolvedValue({
      userId: 'user-1',
      sessionId: 'session-1',
    });
    dbMock.sessionFirst.mockResolvedValue({
      id: 'session-1',
      expiresAt: new Date(Date.now() + 60_000),
    });
    dbMock.userFirst.mockResolvedValue({
      id: 'user-1',
      isActive: true,
      deletedAt: null,
      mfaRecoveryPending: true,
      userRole: { name: 'USER', permissions: [] },
    });

    const req = mockReq({
      headers: { authorization: 'Bearer token' },
      originalUrl: '/api/admin/stats?next=/users/profile',
    });
    await authenticate(req, mockRes(), next);
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 403 }),
    );
  });
});

describe('authorize', () => {
  it('should call next() when user has required role', () => {
    const req = { user: { role: 'ADMIN' } };
    const next = vi.fn();
    authorize('ADMIN', 'SUPERADMIN')(req, mockRes(), next);
    expect(next).toHaveBeenCalledWith();
  });

  it('should throw UnauthorizedError when req.user is missing', () => {
    const req = {};
    expect(() => authorize('ADMIN')(req, mockRes(), vi.fn())).toThrow(
      expect.objectContaining({ statusCode: 401 }),
    );
  });

  it('should throw ForbiddenError when role is not allowed', () => {
    const req = { user: { role: 'USER' } };
    expect(() => authorize('ADMIN')(req, mockRes(), vi.fn())).toThrow(
      expect.objectContaining({ statusCode: 403 }),
    );
  });
});

describe('requirePermission', () => {
  it('should call next() when user has the required permission', () => {
    const req = { user: { role: 'USER', permissions: ['users:delete'] } };
    const next = vi.fn();
    requirePermission('users:delete')(req, mockRes(), next);
    expect(next).toHaveBeenCalledWith();
  });

  it('should throw ForbiddenError when user lacks permission', () => {
    const req = { user: { role: 'USER', permissions: ['users:read'] } };
    expect(() =>
      requirePermission('users:delete')(req, mockRes(), vi.fn()),
    ).toThrow(expect.objectContaining({ statusCode: 403 }));
  });

  it('should bypass permission check for ADMIN role', () => {
    const req = { user: { role: 'ADMIN', permissions: [] } };
    const next = vi.fn();
    requirePermission('users:delete')(req, mockRes(), next);
    expect(next).toHaveBeenCalledWith();
  });

  it('should bypass permission check for SUPERADMIN role', () => {
    const req = { user: { role: 'SUPERADMIN', permissions: [] } };
    const next = vi.fn();
    requirePermission('any:permission')(req, mockRes(), next);
    expect(next).toHaveBeenCalledWith();
  });

  // A-1-g: the single combined SUPERADMIN + TEACHER account must not bypass
  // academic permission checks, while every other bypass is preserved.
  it('T1: denies the combined SUPERADMIN + TEACHER account without the academic permission', () => {
    const req = {
      user: { roles: ['SUPERADMIN', 'TEACHER'], permissions: [] },
    };
    expect(() =>
      requirePermission('classes:read')(req, mockRes(), vi.fn()),
    ).toThrow(expect.objectContaining({ statusCode: 403 }));
  });

  it('T2: denies the combined SUPERADMIN + TEACHER account even with a stale academic grant', () => {
    const req = {
      user: {
        roles: ['SUPERADMIN', 'TEACHER'],
        permissions: ['classes:read'],
      },
    };
    expect(() =>
      requirePermission('classes:read')(req, mockRes(), vi.fn()),
    ).toThrow(expect.objectContaining({ statusCode: 403 }));
  });

  it('T3: keeps the admin bypass for the combined account on a non-academic permission', () => {
    const req = {
      user: { roles: ['SUPERADMIN', 'TEACHER'], permissions: [] },
    };
    const next = vi.fn();
    requirePermission('invitations:read')(req, mockRes(), next);
    expect(next).toHaveBeenCalledWith();
  });

  it('T4: denies an ordinary ADMIN account an academic permission', () => {
    const req = { user: { roles: ['ADMIN'], permissions: [] } };
    expect(() =>
      requirePermission('classes:read')(req, mockRes(), vi.fn()),
    ).toThrow(expect.objectContaining({ statusCode: 403 }));
  });

  it('T5: denies an ordinary SUPERADMIN account an academic permission', () => {
    const req = { user: { roles: ['SUPERADMIN'], permissions: [] } };
    expect(() =>
      requirePermission('classes:read')(req, mockRes(), vi.fn()),
    ).toThrow(expect.objectContaining({ statusCode: 403 }));
  });

  it('T9: denies a SUPERADMIN carrying a stale academic grant', () => {
    const req = {
      user: { roles: ['SUPERADMIN'], permissions: ['classes:read'] },
    };
    expect(() =>
      requirePermission('classes:read')(req, mockRes(), vi.fn()),
    ).toThrow(expect.objectContaining({ statusCode: 403 }));
  });

  it('T10: denies ADMIN + SUPERADMIN an academic permission', () => {
    const req = {
      user: {
        roles: ['ADMIN', 'SUPERADMIN'],
        permissions: ['classes:read'],
      },
    };
    expect(() =>
      requirePermission('classes:read')(req, mockRes(), vi.fn()),
    ).toThrow(expect.objectContaining({ statusCode: 403 }));
  });

  it('T11: denies a TEACHER without the required academic grant', () => {
    const req = { user: { roles: ['TEACHER'], permissions: [] } };
    expect(() =>
      requirePermission('classes:read')(req, mockRes(), vi.fn()),
    ).toThrow(expect.objectContaining({ statusCode: 403 }));
  });

  it('T6: denies a USER account without the required permission', () => {
    const req = { user: { roles: ['USER'], permissions: [] } };
    expect(() =>
      requirePermission('invitations:read')(req, mockRes(), vi.fn()),
    ).toThrow(expect.objectContaining({ statusCode: 403 }));
  });

  it('T7: allows a TEACHER account holding the academic permission', () => {
    const req = {
      user: { roles: ['TEACHER'], permissions: ['classes:read'] },
    };
    const next = vi.fn();
    requirePermission('classes:read')(req, mockRes(), next);
    expect(next).toHaveBeenCalledWith();
  });
});

describe('validate', () => {
  const testSchema = z.object({
    body: z.object({ email: z.string().email() }),
  });

  it('should call next() when data is valid', async () => {
    const req = { body: { email: 'user@example.com' }, query: {}, params: {} };
    const next = vi.fn();
    await validate(testSchema)(req, mockRes(), next);
    expect(next).toHaveBeenCalledWith();
  });

  it('should call next() with BadRequestError when data is invalid', async () => {
    const req = { body: { email: 'not-an-email' }, query: {}, params: {} };
    const next = vi.fn();
    await validate(testSchema)(req, mockRes(), next);
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 400 }),
    );
  });

  it('should call next() with original error for non-Zod errors', async () => {
    const req = { body: {}, query: {}, params: {} };
    const next = vi.fn();
    await validate({
      parseAsync: () => Promise.reject(new Error('Unexpected')),
    })(req, mockRes(), next);
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Unexpected' }),
    );
  });
});
