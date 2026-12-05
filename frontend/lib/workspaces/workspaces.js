import { getUserRoles, ROLES } from "@/lib/auth/roles";

/**
 * UI Phase 1: a workspace is a navigation shell, not a permission.
 *
 * These helpers only decide which shells a signed-in account may *open*; every
 * route keeps its own `requireRole` gate, so a link never grants anything.
 */
export const WORKSPACE = {
  CONSOLE: "console",
  TEACHER: "teacher",
  STUDENT: "student",
};

/**
 * Workspaces the account can legitimately open, in precedence order.
 * A SUPERADMIN console supersedes the reduced ADMIN panel.
 */
export function getAvailableWorkspaces(user) {
  if (!user) return [];

  const roles = getUserRoles(user);
  const workspaces = [];

  if (roles.includes(ROLES.SUPERADMIN)) {
    workspaces.push({
      id: WORKSPACE.CONSOLE,
      label: "Admin console",
      href: "/superadmin",
    });
  } else if (roles.includes(ROLES.ADMIN)) {
    workspaces.push({
      id: WORKSPACE.CONSOLE,
      label: "Admin panel",
      href: "/admin",
    });
  }

  if (roles.includes(ROLES.TEACHER)) {
    workspaces.push({
      id: WORKSPACE.TEACHER,
      label: "Teacher area",
      href: "/teacher",
    });
  }

  // The trainee surface is the USER account area until a STUDENT role exists.
  if (roles.includes(ROLES.USER)) {
    workspaces.push({
      id: WORKSPACE.STUDENT,
      label: "Student area",
      href: "/account",
    });
  }

  return workspaces;
}

/** Which workspace a pathname belongs to (used to mark the switcher). */
export function getWorkspaceForPath(pathname) {
  if (!pathname) return null;
  if (pathname === "/superadmin" || pathname.startsWith("/superadmin/"))
    return WORKSPACE.CONSOLE;
  if (pathname === "/admin" || pathname.startsWith("/admin/"))
    return WORKSPACE.CONSOLE;
  if (pathname === "/teacher" || pathname.startsWith("/teacher/"))
    return WORKSPACE.TEACHER;
  if (pathname === "/account" || pathname.startsWith("/account/"))
    return WORKSPACE.STUDENT;
  return null;
}

/**
 * §B.4: the remembered workspace choice.
 *
 * Readable by the server (so a layout can resolve the active workspace before
 * paint) and written only by an explicit switcher action. It is a UI
 * preference, never an authorization input: every route keeps its own
 * `requireRole` gate, so a forged value can only ever reorder what the account
 * could already open.
 */
export const WORKSPACE_COOKIE = "workspace";
export const WORKSPACE_COOKIE_MAX_AGE = 31536000; // 1 year, matching `theme`

/** True only for a workspace id this build knows about. */
export function isWorkspaceId(value) {
  return Object.values(WORKSPACE).includes(value);
}

/**
 * §B.4 workspace resolution.
 *
 * Order, and the reason for it:
 *
 * 1. **The route wins.** "/superadmin/** always renders the console,
 *    /teacher/** always renders the horizontal shell" — a deep link keeps the
 *    workspace implicit in the route, so a bookmarked URL opens the shell it
 *    names even for an account whose highest role is SUPERADMIN.
 * 2. **Then the remembered cookie**, but only if the session's capabilities
 *    actually include it.
 * 3. **Otherwise fail closed** to the highest-precedence allowed workspace.
 *    A stale (`"student"` after the role was revoked) or forbidden value is
 *    never honoured.
 *
 * Returns `null` for an account with no workspace at all, so callers can tell
 * "no workspace" apart from "console".
 */
export function resolveWorkspace({ user, pathname, requested } = {}) {
  const allowed = getAvailableWorkspaces(user);
  if (allowed.length === 0) return null;

  const allowedIds = new Set(allowed.map((workspace) => workspace.id));

  const fromPath = getWorkspaceForPath(pathname);
  if (fromPath && allowedIds.has(fromPath)) return fromPath;

  if (isWorkspaceId(requested) && allowedIds.has(requested)) return requested;

  return allowed[0].id;
}

/**
 * The concrete landing target for a session: the resolved workspace's id and
 * href, or `null` for an account that holds no workspace.
 *
 * Used by the landing redirect, so a remembered choice is honoured and an
 * unpermitted one falls back to the highest-precedence workspace instead of
 * bouncing the visitor to the marketing page.
 */
export function resolveWorkspaceTarget({ user, pathname, requested } = {}) {
  const id = resolveWorkspace({ user, pathname, requested });
  if (!id) return null;

  return (
    getAvailableWorkspaces(user).find((workspace) => workspace.id === id) ??
    null
  );
}

/**
 * Client-side persistence for an explicit switch. Deliberately the only writer
 * of this cookie, mirroring how `ThemeProvider.setTheme` owns the `theme`
 * cookie — two writers of one cookie is a defect this project has already hit.
 */
export function setWorkspaceCookie(id) {
  if (typeof document === "undefined" || !isWorkspaceId(id)) return;
  // biome-ignore lint/suspicious/noDocumentCookie: the server must read this preference before render, so it has to be a real cookie rather than client storage.
  document.cookie = `${WORKSPACE_COOKIE}=${id}; path=/; max-age=${WORKSPACE_COOKIE_MAX_AGE}; SameSite=Lax`;
}
