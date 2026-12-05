import "server-only";

/**
 * Maps raw backend permission data to a clean Frontend DTO.
 */
export function mapToPermissionDTO(permission) {
  if (!permission) return null;
  return {
    id: permission.id || "",
    name: permission.name || "",
    description: permission.description || "",
  };
}

/**
 * Maps raw backend role data to a clean Frontend DTO.
 */
export function mapToRoleDTO(role) {
  if (!role) return null;

  let permissions = [];
  if (role.permissions && Array.isArray(role.permissions)) {
    permissions = role.permissions
      .map((p) => {
        const perm = p.permission || p;
        return mapToPermissionDTO(perm);
      })
      .filter(Boolean);
  }

  return {
    id: role.id || "",
    name: role.name || "",
    description: role.description || "",
    isSystem: role.isSystem ?? false,
    // Accounts currently holding this role, counted by the backend from the
    // assignment table (`_count.assignments`). `null` - not `0` - when the
    // payload omits the count, so a role nobody could be counted for is
    // distinguishable from a role nobody holds.
    assignmentCount:
      typeof role._count?.assignments === "number"
        ? role._count.assignments
        : null,
    permissions,
  };
}

/**
 * Maps raw backend team invitation data to a clean Frontend DTO.
 */
export function mapToInvitationDTO(invitation) {
  if (!invitation) return null;

  let roleName = "Unknown";
  let roleId = invitation.roleId || null;

  if (invitation.role) {
    roleName = invitation.role.name || "Unknown";
    roleId = invitation.role.id || roleId;
  }

  let invitedByName = "System";
  if (invitation.invitedBy) {
    invitedByName =
      invitation.invitedBy.name || invitation.invitedBy.email || "System";
  }

  return {
    id: invitation.id || "",
    email: invitation.email || "",
    status: invitation.status || "PENDING",
    expiresAt: invitation.expiresAt
      ? new Date(invitation.expiresAt).toISOString()
      : null,
    createdAt: invitation.createdAt
      ? new Date(invitation.createdAt).toISOString()
      : null,
    roleName,
    roleId,
    invitedByName,
  };
}

/**
 * Maps a list of users for the Superadmin User Management Table.
 */
export function mapToSuperadminUserDTO(user) {
  if (!user) return null;

  return {
    id: user.id || "",
    name: user.name || "",
    email: user.email || "",
    isActive: user.isActive ?? true,
    mfaEnabled: user.mfaEnabled ?? false,
    // A nullable timestamp, not a flag: `null` is "never verified", a date is
    // when it happened. The backend allow-list already carries it; it was
    // dropped here, which is why the console could not answer the question its
    // own "Needs attention" band raised.
    emailVerified: user.emailVerified
      ? new Date(user.emailVerified).toISOString()
      : null,
    roleId: user.roleId || null,
    roleName:
      typeof user.role === "string"
        ? user.role
        : user.role?.name || user.userRole?.name || "USER",
    createdAt: user.createdAt ? new Date(user.createdAt).toISOString() : null,
    avatarUrl: user.profile?.avatarUrl || null,
  };
}

/**
 * Maps raw backend audit log data to a clean Frontend DTO.
 */
export function mapToAuditLogDTO(log) {
  if (!log) return null;
  return {
    id: log.id || "",
    action: log.action || "",
    ipAddress: log.ipAddress || "",
    userAgent: log.userAgent || "",
    details: log.details || null,
    createdAt: log.createdAt ? new Date(log.createdAt).toISOString() : null,
    userName: log.user?.name || null,
    userEmail: log.user?.email || null,
  };
}

/**
 * Maps raw backend security blacklist data to a clean Frontend DTO.
 */
export function mapToBlacklistDTO(entry) {
  if (!entry) return null;
  return {
    id: entry.id || "",
    type: entry.type || "IP",
    value: entry.value || "",
    reason: entry.reason || "",
    expiresAt: entry.expiresAt ? new Date(entry.expiresAt).toISOString() : null,
    createdAt: entry.createdAt ? new Date(entry.createdAt).toISOString() : null,
  };
}

/**
 * A metric is `null` when the backend did not return a finite number for it.
 *
 * The distinction is load-bearing: a successful query that counted nothing
 * yields `0`, while `null` means the figure could not be retrieved. The console
 * must never collapse the second into the first, because rendering "0 classes"
 * for an unreachable metric is a fabricated statement about the platform.
 */
const asMetric = (value) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

/** Every key of `keys` read off `section`, each normalized to a metric. */
function metricsFrom(section, keys) {
  const mapped = {};
  for (const key of keys) mapped[key] = asMetric(section?.[key]);
  return mapped;
}

/**
 * Sections and keys of the SUPERADMIN academic overview. Listing them
 * explicitly means a backend that omits a section yields `null` metrics rather
 * than a missing property, so the UI can report the gap instead of crashing.
 */
const ACADEMIC_OVERVIEW_SHAPE = {
  people: ["students", "teachers"],
  classes: ["total", "active", "archived"],
  enrollments: ["total", "active", "classesWithoutStudents"],
  learning: ["exercises", "exams", "published"],
  attempts: [
    "total",
    "inProgress",
    "submitted",
    "graded",
    "expired",
    "submittedLast7Days",
  ],
};

/**
 * Maps the platform-wide academic aggregate snapshot onto the console DTO.
 * The payload carries no records, so there is nothing to redact; the mapping
 * exists to normalize shape and to preserve the available/unavailable
 * distinction through `null`.
 */
export function mapToAcademicOverviewDTO(overview) {
  if (!overview) return null;

  const mapped = {};
  for (const [section, keys] of Object.entries(ACADEMIC_OVERVIEW_SHAPE)) {
    mapped[section] = metricsFrom(overview[section], keys);
  }

  const generatedAt = overview.generatedAt
    ? new Date(overview.generatedAt)
    : null;
  mapped.generatedAt =
    generatedAt && !Number.isNaN(generatedAt.getTime())
      ? generatedAt.toISOString()
      : null;

  return mapped;
}

/**
 * Sections and keys of the SUPERADMIN platform overview, listed explicitly for
 * the same reason as the academic shape: a backend that omits a section yields
 * `null` metrics rather than a missing property, so the console can report the
 * gap instead of rendering a zero.
 *
 * `accounts.live` is the population that exists now and equals
 * `active + suspended`; `accounts.historical` counts every row ever created,
 * soft-deleted accounts included, and is kept only so the console can state the
 * difference rather than confuse the two.
 */
const PLATFORM_OVERVIEW_SHAPE = {
  accounts: [
    "live",
    "historical",
    "active",
    "suspended",
    "locked",
    "unverified",
  ],
  access: ["mfaEnabled", "mfaAdoptionRate", "activeSessions"],
  onboarding: ["newUsers24h", "newUsers7d", "newUsers30d"],
  security: ["failedLogins24h"],
};

/**
 * Maps one point of the signup series.
 *
 * A point whose date or count is unusable becomes `null` rather than a zero: the
 * caller filters those out, so a malformed point can never be drawn as a real
 * zero-signup day.
 */
function mapToSignupPointEntry(point) {
  if (!point || typeof point !== "object") return null;

  const at = typeof point.date === "string" ? new Date(point.date) : null;
  if (!at || Number.isNaN(at.getTime())) return null;

  const { count } = point;
  if (typeof count !== "number" || !Number.isFinite(count) || count < 0) {
    return null;
  }

  return { date: at.toISOString().split("T")[0], count };
}

/**
 * Maps the growth window.
 *
 * The availability rule lives here, not in the component: an absent or unusable
 * window is `null`, so the console shows "unavailable" instead of a flat line at
 * zero. `series: null` means the payload carried a window whose points were all
 * unusable - still not zeros.
 *
 * `count: 0` is preserved as `0`: once the backend produced a window it was read
 * successfully, and a day without a signup is a measured fact.
 */
export function mapToGrowthWindowDTO(window) {
  // An array is not a window: a payload that put the points at `growth` itself is
  // malformed, and reading it as one would guess a shape the backend never sent.
  if (!window || typeof window !== "object" || Array.isArray(window)) {
    return null;
  }

  const { windowDays } = window;
  const days =
    typeof windowDays === "number" &&
    Number.isFinite(windowDays) &&
    windowDays > 0
      ? windowDays
      : null;

  if (!Array.isArray(window.series)) return { windowDays: days, series: null };

  const series = window.series.map(mapToSignupPointEntry).filter(Boolean);

  // A payload that carried points but none usable is corrupt: report no series
  // rather than an empty one, which a chart could render as "no signups".
  if (window.series.length > 0 && series.length === 0) {
    return { windowDays: days, series: null };
  }

  return { windowDays: days, series };
}

/**
 * Maps the SUPERADMIN governance counters onto the console DTO. The payload is
 * aggregate-only, so there is nothing to redact; the mapping normalizes shape
 * and preserves the available/unavailable distinction through `null`.
 */
export function mapToPlatformOverviewDTO(overview) {
  if (!overview) return null;

  const mapped = {};
  for (const [section, keys] of Object.entries(PLATFORM_OVERVIEW_SHAPE)) {
    mapped[section] = metricsFrom(overview[section], keys);
  }

  // `growth` is a series, not a flat metric section, so it is mapped explicitly
  // rather than through the shape table.
  mapped.growth = mapToGrowthWindowDTO(overview.growth);

  const generatedAt = overview.generatedAt
    ? new Date(overview.generatedAt)
    : null;
  mapped.generatedAt =
    generatedAt && !Number.isNaN(generatedAt.getTime())
      ? generatedAt.toISOString()
      : null;

  return mapped;
}
