import { isAcademicPermission } from '../../../prisma/role-catalogue.js';
import prisma from '../config/prisma.js';
import { ForbiddenError, UnauthorizedError } from '../errors/errors.js';
import { findUserWithRoleAssignments } from '../security/role-assignment-loader.js';
import { roleContextFromUser } from '../security/roles.js';
import { verifyAccessToken } from '../utils/auth.js';

/**
 * A-1-g: authorization context is resolved from the database on every request.
 *
 * The account may hold several roles at once, so `req.user.roles` is the full
 * assigned set and `req.user.permissions` is the union of their permissions.
 * `req.user.role` / `req.user.roleId` remain the highest-precedence role for
 * legacy single-role consumers (redirects, labels) — they are never the only
 * thing consulted by `authorize` or `requirePermission`.
 *
 * Role claims inside the access token are deliberately ignored here: a role
 * revoked (or granted) in the database takes effect on the next request instead
 * of waiting for the token to expire.
 */
export const authenticate = async (req, _res, next) => {
  try {
    let token = null;

    // 1. Check Authorization Header
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      token = authHeader.split(' ')[1];
    }

    // 2. Fallback to Cookie (for SSR and standard browser requests)
    if (!token && req.cookies?.accessToken) {
      token = req.cookies.accessToken;
    }

    if (!token) {
      throw new UnauthorizedError(
        'Missing or malformed access token',
        'AUTH_MISSING',
      );
    }

    let decoded;
    try {
      decoded = await verifyAccessToken(token);
    } catch {
      // Signature, issuer, audience, expiry and tampering all collapse to the
      // same client-facing failure: the credential is not a valid access token.
      throw new UnauthorizedError('Invalid access token', 'AUTH_INVALID');
    }

    // C-10: an access token that is not bound to a session cannot satisfy the
    // invariant, so it is rejected before any user lookup.
    if (!decoded.sessionId) {
      throw new UnauthorizedError(
        'Access token is not bound to a session',
        'AUTH_NO_SESSION',
      );
    }

    // C-10: the session must exist, must not be revoked, and its absolute
    // deadline must still be in the future. This is a request-time check, not
    // a task delegated to the periodic cleanup job.
    const session = await prisma.refreshToken.findUnique({
      where: { id: decoded.sessionId },
      select: { id: true, expiresAt: true },
    });

    if (!session) {
      throw new UnauthorizedError(
        'Session has been revoked',
        'SESSION_REVOKED',
      );
    }

    const sessionExpiresAt = new Date(session.expiresAt).getTime();
    if (!Number.isFinite(sessionExpiresAt) || sessionExpiresAt <= Date.now()) {
      throw new UnauthorizedError('Session has expired', 'SESSION_EXPIRED');
    }

    // Verify user still exists and is authorized
    const user = await findUserWithRoleAssignments(prisma, decoded.userId, [
      'id',
      'name',
      'email',
      'isActive',
      'deletedAt',
      'mfaRecoveryPending',
    ]);

    if (!user || user.deletedAt) {
      throw new UnauthorizedError('User account no longer exists');
    }

    if (!user.isActive) {
      throw new ForbiddenError('Account is inactive');
    }

    if (user.mfaRecoveryPending) {
      const allowedPaths = [
        '/auth/mfa/setup',
        '/auth/mfa/verify',
        '/auth/session-status',
        '/auth/passkeys/register/options',
        '/auth/passkeys/register/verify',
        '/auth/logout',
        '/users/profile',
        '/auth/activity',
        '/auth/sessions',
        '/auth/passkeys',
      ];
      // Compare the pathname only. Matching originalUrl with includes() lets
      // a query string smuggle an allowed path into a restricted request.
      const requestPath =
        req.path || new URL(req.originalUrl, 'http://localhost').pathname;
      const normalizedPath = requestPath.startsWith('/api/')
        ? requestPath.slice('/api'.length)
        : requestPath;
      const isAllowed = allowedPaths.some(
        (p) => normalizedPath === p || normalizedPath.startsWith(`${p}/`),
      );
      if (!isAllowed) {
        throw new ForbiddenError(
          'MFA Recovery Pending: Reconfiguration Required',
        );
      }
    }

    const roleContext = roleContextFromUser(user);

    req.user = {
      userId: user.id,
      role: roleContext.role,
      roleId: roleContext.roleId,
      roles: roleContext.roles,
      roleIds: roleContext.roleIds,
      permissions: roleContext.permissions,
      name: user.name || '',
      email: user.email,
      exp: decoded.exp,
      sessionId: decoded.sessionId,
    };

    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Resolves the role names of an authenticated request. Falls back to the single
 * `role` field so a hand-built context (tests, legacy middleware) still works.
 */
function requestRoles(user) {
  if (!user) return [];
  if (Array.isArray(user.roles) && user.roles.length > 0) return user.roles;
  return user.role ? [user.role] : [];
}

export const requirePermission = (permission) => {
  return (req, _res, next) => {
    const roles = requestRoles(req.user);
    const hasAdminBypass =
      roles.includes('ADMIN') || roles.includes('SUPERADMIN');

    // Academic permissions belong to TEACHER alone. A platform administrator
    // (ADMIN, SUPERADMIN, or a forbidden ADMIN/SUPERADMIN + TEACHER combination)
    // never satisfies one, even when a stale grant is still stored: there is no
    // bypass on this path.
    if (isAcademicPermission(permission)) {
      if (
        hasAdminBypass ||
        !roles.includes('TEACHER') ||
        !req.user?.permissions?.includes(permission)
      ) {
        throw new ForbiddenError(
          `Permission denied: ${permission} required`,
          'PERMISSION_DENIED',
        );
      }
      return next();
    }

    if (hasAdminBypass) {
      return next();
    }

    if (!req.user?.permissions?.includes(permission)) {
      throw new ForbiddenError(
        `Permission denied: ${permission} required`,
        'PERMISSION_DENIED',
      );
    }
    next();
  };
};

export const authorize = (...allowedRoles) => {
  return (req, _res, next) => {
    if (!req.user) {
      throw new UnauthorizedError();
    }

    const roles = requestRoles(req.user);
    if (!roles.some((role) => allowedRoles.includes(role))) {
      throw new ForbiddenError(
        'You do not have permission to access this resource',
        'ROLE_NOT_ALLOWED',
      );
    }

    next();
  };
};
