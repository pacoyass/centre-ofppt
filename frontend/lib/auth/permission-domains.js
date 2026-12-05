/**
 * Presentation metadata for the platform permission catalogue.
 *
 * The backend (`backend/prisma/role-catalogue.js`) is the single source of
 * truth for which permissions exist. The frontend only ever receives
 * `{ id, name, description }`, where `name` follows the backend's
 * `resource:action` convention (for example `users:read`).
 *
 * Grouping is therefore derived from the resource segment of the real
 * permission name. Nothing here asserts that a given permission exists, and an
 * unknown resource falls back to its raw key — so a permission added on the
 * backend surfaces in the UI without a frontend change.
 *
 * `RESOURCE_LABELS` only turns a known resource key into a human heading. It is
 * deliberately NOT a permission list, and NOT a sensitivity or domain
 * classifier: the backend's `domain: 'academic'` metadata is not exposed by the
 * API, so nothing in the UI may claim to know which permissions are academic.
 */

export const RESOURCE_LABELS = {
  users: "User management",
  roles: "Role management",
  permissions: "Permission management",
  "audit-logs": "Audit logs",
  invitations: "Invitations",
  security: "Security",
  profile: "Own profile",
  settings: "Platform settings",
  classes: "Classes",
  students: "Students",
  enrollments: "Enrollments",
  assessments: "Assessments",
  grading: "Grading",
  appeals: "Appeals",
};

/**
 * Conventional reading order: platform administration first, then the
 * educational domain. Resources absent from this list sort after it,
 * alphabetically.
 */
export const RESOURCE_ORDER = Object.keys(RESOURCE_LABELS);

/** The `resource` segment of a `resource:action` permission name. */
export function resourceOf(name) {
  const raw = typeof name === "string" ? name : "";
  const index = raw.indexOf(":");
  return index === -1 ? raw : raw.slice(0, index);
}

export function labelForResource(resource) {
  return RESOURCE_LABELS[resource] ?? resource;
}

/**
 * Groups permissions by their resource segment, preserving every field of the
 * input objects. Returns `[{ resource, label, permissions }]`.
 */
export function groupPermissionsByName(permissions) {
  const groups = new Map();

  for (const permission of permissions ?? []) {
    const resource = resourceOf(permission?.name);
    if (!groups.has(resource)) groups.set(resource, []);
    groups.get(resource).push(permission);
  }

  const rank = (resource) => {
    const index = RESOURCE_ORDER.indexOf(resource);
    return index === -1 ? RESOURCE_ORDER.length : index;
  };

  return [...groups.entries()]
    .map(([resource, items]) => ({
      resource,
      label: labelForResource(resource),
      permissions: [...items].sort((a, b) =>
        String(a?.name ?? "").localeCompare(String(b?.name ?? "")),
      ),
    }))
    .sort(
      (a, b) =>
        rank(a.resource) - rank(b.resource) ||
        a.resource.localeCompare(b.resource),
    );
}

/**
 * The difference between a role's stored permission ids and the ids currently
 * selected in the editor. Used to state exactly what a save would change.
 */
export function diffPermissions(currentIds, selectedIds) {
  const current = new Set(currentIds ?? []);
  const selected = new Set(selectedIds ?? []);
  return {
    granted: [...selected].filter((id) => !current.has(id)),
    revoked: [...current].filter((id) => !selected.has(id)),
  };
}
