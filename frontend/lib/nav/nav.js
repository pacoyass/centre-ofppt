/**
 * UI Phase 2.0: shared active-route matching for both shells.
 *
 * The console rail and the workspace bar previously used `href === pathname`,
 * which broke on every nested route: `/teacher/classes/[classId]` left the
 * "Classes" destination inactive, so the bar showed nothing as current while
 * the user was three levels deep inside it.
 *
 * A destination is active on its own route and on anything nested beneath it,
 * matched on whole path segments so similarly prefixed routes cannot collide
 * (`/teacher/classes` must not light up for `/teacher/classes-archive`).
 *
 * Shell roots are exact-only. `/teacher`, `/admin`, `/superadmin` and
 * `/account` are the top of their own tree, so a prefix rule would mark the
 * dashboard as current on every other page of the shell.
 */

/** Drops trailing slashes so `/teacher/classes/` and `/teacher/classes` agree. */
function normalize(path) {
  if (typeof path !== "string" || path === "") return "";
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

/** True for a single-segment destination such as `/teacher` or `/account`. */
export function isShellRoot(href) {
  return normalize(href).split("/").filter(Boolean).length === 1;
}

/**
 * @param {string} pathname current route from `usePathname()`
 * @param {string} href destination from a navigation item
 * @returns {boolean} whether that item should render as the current page
 */
export function isNavItemActive(pathname, href) {
  const current = normalize(pathname);
  const target = normalize(href);

  if (!current || !target) return false;
  if (current === target) return true;
  if (isShellRoot(target)) return false;

  // Whole-segment prefix: `/teacher/classes/42` matches, `/teacher/classesy` does not.
  return current.startsWith(`${target}/`);
}

/**
 * The four route trees that render a shell, and therefore own their own theme
 * control in a topbar. Kept in step with the `requireRole` guard in each
 * `app/<tree>/layout.jsx`.
 */
export const SHELL_ROOTS = ["/superadmin", "/admin", "/teacher", "/account"];

/**
 * UI Phase 2.1: whether a route renders inside one of the two shells.
 *
 * Used to decide whether the page-overlay theme control still applies: shell
 * routes have the control in their topbar, everything else (the landing page,
 * the auth flows, the legal pages) has no shell chrome.
 *
 * Matched on whole segments, so `/auth/student` is not a shell route and
 * `/accounting` does not masquerade as `/account`.
 *
 * @param {string} pathname current route from `usePathname()`
 * @returns {boolean} whether that route is served by a shell
 */
export function isShellRoute(pathname) {
  const current = normalize(pathname);
  if (!current) return false;

  return SHELL_ROOTS.some(
    (root) => current === root || current.startsWith(`${root}/`),
  );
}
