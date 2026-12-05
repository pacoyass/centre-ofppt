export const ROLES = {
  SUPERADMIN: "SUPERADMIN",
  ADMIN: "ADMIN",
  TEACHER: "TEACHER",
  USER: "USER",
};

/** The product roles this frontend knows how to route. */
const KNOWN_ROLES = Object.values(ROLES);

/**
 * The terminal page for an account the frontend cannot route.
 *
 * A role the frontend does not recognise is a reachable state, not a
 * hypothetical: `UserRole.name` is a free string in the database, and
 * `POST /api/superadmin/roles` normalises any `^[A-Z_]+$` name and creates it, so
 * a sign-in can carry a role that is not one of the four above. The page requires
 * a session and nothing else, because a role gate here is exactly what produced
 * the loop it replaces: the old fallback was `/account/security`, which requires
 * `USER`, so an account holding only an unknown role was sent to a page it could
 * not open and sent there again.
 */
export const NO_ACCESS_PATH = "/no-access";

/**
 * A-1-g: a session may hold several roles at once. Prefer the `roles` array
 * from the backend; fall back to the single `role`/`userRole` fields so older
 * payloads keep working.
 */
export function getUserRoles(user) {
  if (!user) return [];

  const names = [];
  const push = (value) => {
    if (!value) return;
    if (typeof value === "string") {
      names.push(value);
      return;
    }
    if (value.name) names.push(value.name);
  };

  if (Array.isArray(user.roles)) user.roles.forEach(push);
  if (user.role) push(user.role);
  if (user.userRole) push(user.userRole);

  return [...new Set(names)];
}

export function hasRole(user, allowedRoles) {
  if (!user) return false;
  return getUserRoles(user).some((role) => allowedRoles.includes(role));
}

/**
 * Whether the account holds at least one role this frontend recognises.
 *
 * Deliberately not the same question as `hasRole`: this asks "can we route this
 * account at all", not "may it use this surface". An account holding `AUDITOR`
 * alone has no known role and goes to `NO_ACCESS_PATH`; one holding `AUDITOR`
 * and `USER` does have a known role and routes as `USER`, which is why an
 * unrecognised role is never silently treated as `USER` and never grants
 * anything on its own.
 */
export function hasKnownRole(user) {
  return getUserRoles(user).some((role) => KNOWN_ROLES.includes(role));
}

export function requireRole(user, allowedRoles, redirectTo) {
  if (!hasRole(user, allowedRoles)) {
    return {
      redirect: redirectTo || (user ? getRoleSecurityUrl(user) : "/auth/login"),
    };
  }
  return null;
}

export function getRoleSecurityUrl(user) {
  if (!user) return "/auth/login";
  // Before the per-role branches, and before any of them can fall through:
  // `/account/security` requires `USER`, so it must never be the destination for
  // an account whose roles this frontend does not recognise.
  if (!hasKnownRole(user)) return NO_ACCESS_PATH;
  const roles = getUserRoles(user);
  if (roles.includes(ROLES.SUPERADMIN)) return "/superadmin/security";
  if (roles.includes(ROLES.ADMIN)) return "/admin/security";
  // A-1-i: a TEACHER must never fall through to /account/security, whose
  // layout gates on USER only (that produced the F-32 redirect loop).
  if (roles.includes(ROLES.TEACHER)) return "/teacher/security";
  return "/account/security";
}

export function getPostLoginUrl(user) {
  if (!user) return "/auth/login";
  // Same guard as `getRoleSecurityUrl`: `/account` is gated on `USER`, so
  // landing an account with no recognised role there is the first step of the
  // loop rather than a destination.
  if (!hasKnownRole(user)) return NO_ACCESS_PATH;
  const roles = getUserRoles(user);
  if (roles.includes(ROLES.SUPERADMIN)) return "/superadmin";
  if (roles.includes(ROLES.ADMIN)) return "/admin";
  // A-1-i: TEACHER lands on the teacher shell, not on /account.
  if (roles.includes(ROLES.TEACHER)) return "/teacher";
  return "/account";
}

/**
 * Capability check independent of the highest-precedence role. A-1-g keeps
 * every role on the session, so a SUPERADMIN+TEACHER account is a teacher
 * without switching anything.
 */
export function hasTeacherCapability(user) {
  return hasRole(user, [ROLES.TEACHER]);
}
