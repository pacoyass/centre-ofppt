import "server-only";

/**
 * AGENTS.md Data Security Rule 2: the admin dashboard response is an allow-list.
 * Only the fields the dashboard actually renders leave this module; any other
 * field the backend adds later is dropped rather than forwarded.
 */
export function mapToRecentUserDTO(user) {
  if (!user) return null;
  return {
    id: user.id || "",
    name: user.name || "",
    email: user.email || "",
    role: user.role || "USER",
    mfaEnabled: Boolean(user.mfaEnabled),
    createdAt: user.createdAt || null,
  };
}

export function mapToActivityItemDTO(log) {
  if (!log) return null;
  return {
    id: log.id || "",
    action: log.action || "",
    createdAt: log.createdAt || null,
    ipAddress: log.ipAddress || null,
    user: log.user?.name ? { name: log.user.name } : null,
  };
}

export function mapToSignupPointDTO(point) {
  if (!point) return null;
  return {
    date: point.date || "",
    count: Number(point.count) || 0,
  };
}

export function mapToAdminStatsDTO(stats) {
  if (!stats) return null;

  return {
    totalUsers: stats.totalUsers ?? 0,
    activeUsers: stats.activeUsers ?? 0,
    inactiveUsers: stats.inactiveUsers ?? 0,
    lockedUsers: stats.lockedUsers ?? 0,
    emailVerified: stats.emailVerified ?? 0,
    mfaEnabled: stats.mfaEnabled ?? 0,
    mfaAdoptionRate: stats.mfaAdoptionRate ?? 0,
    newUsers24h: stats.newUsers24h ?? 0,
    newUsers7d: stats.newUsers7d ?? 0,
    newUsers30d: stats.newUsers30d ?? 0,
    failedLogins24h: stats.failedLogins24h ?? 0,
    activeSessions: stats.activeSessions ?? 0,
    recentUsers: (stats.recentUsers || [])
      .map(mapToRecentUserDTO)
      .filter(Boolean),
    signupsByDay: (stats.signupsByDay || [])
      .map(mapToSignupPointDTO)
      .filter(Boolean),
    recentActivity: (stats.recentActivity || [])
      .map(mapToActivityItemDTO)
      .filter(Boolean),
  };
}

// ===========================================================================
// /api/admin/* — team and role management
// ===========================================================================

/**
 * Why these mappers are an allow-list and not a spread.
 *
 * `AdminService.toSafeUser` is a DENY-list: it removes `password` and
 * `mfaSecret` and spreads every other `users` column into the response. The
 * payload therefore still carries `temporaryPasswordHash` (an Argon2id hash of
 * a student's one-time credential), `emailPreferences`, `phone`, `lockUntil`,
 * `failedLoginAttempts` and the device-identifying `lastIp` / `fingerprint`.
 * None of that is needed to administer an account, and each field named below
 * is the only one that leaves this module (Data Security rule 2 / OWASP
 * "whitelist validation, not blacklist").
 */

/** @returns {boolean} true when the value is a non-empty string. */
function hasText(value) {
  return typeof value === "string" && value.length > 0;
}

/**
 * Pairs role names with their ids.
 *
 * The backend builds `roles` and `roleIds` from the same list, but `roleIds`
 * is filtered, so the two can drift out of alignment. Pairing a name with a
 * neighbour's id would render a Remove button that revokes the *wrong* role,
 * so when the lengths disagree the ids are withheld entirely: the UI still
 * shows the roles and simply offers no removal for that row.
 *
 * @param {object} user raw user payload
 * @returns {{id: string, name: string}[]}
 */
function toRoleRefs(user) {
  const names = Array.isArray(user?.roles) ? user.roles : [];
  const ids = Array.isArray(user?.roleIds) ? user.roleIds : [];

  if (names.length !== ids.length) {
    return names.filter(hasText).map((name) => ({ id: "", name }));
  }

  return names
    .map((name, index) => ({ id: ids[index] ? String(ids[index]) : "", name }))
    .filter((role) => hasText(role.name));
}

export function mapToAdminUserDTO(user) {
  if (!user?.id) return null;

  return {
    id: user.id,
    name: hasText(user.name) ? user.name : null,
    email: hasText(user.email) ? user.email : "",
    isActive: Boolean(user.isActive),
    roles: toRoleRefs(user),
    role: hasText(user.role) ? user.role : null,
    emailVerified: Boolean(user.emailVerified),
    mfaEnabled: Boolean(user.mfaEnabled),
    isPlatformBanned: Boolean(user.isPlatformBanned),
    createdAt: user.createdAt ?? null,
  };
}

/**
 * `GET /api/admin/users` — `{ users, pagination: { total, pages, page, limit } }`.
 *
 * `pages` is renamed to `totalPages` on the way out so the page can use the
 * same vocabulary as the class list.
 */
export function mapToAdminUserPageDTO(data) {
  const users = Array.isArray(data?.users) ? data.users : [];
  const pagination = data?.pagination ?? {};

  return {
    users: users.map(mapToAdminUserDTO).filter(Boolean),
    total: Number(pagination.total) || 0,
    page: Number(pagination.page) || 1,
    limit: Number(pagination.limit) || 0,
    totalPages: Number(pagination.pages) || 0,
  };
}

/**
 * `GET /api/admin/roles` — the permission tree is dropped: this surface only
 * needs a name to label a role and a flag to mark a built-in one.
 */
export function mapToAdminRoleDTO(role) {
  if (!role?.id) return null;

  return {
    id: role.id,
    name: hasText(role.name) ? role.name : "",
    description: hasText(role.description) ? role.description : null,
    isSystem: Boolean(role.isSystem),
  };
}
