import { describe, expect, it } from "vitest";
import { isNavItemActive, isShellRoute } from "@/lib/nav/nav";

/**
 * UI Phase 2.0: the shells decide "current page" from one shared helper.
 *
 * These are behaviour tests, not class-name assertions: they pin which
 * destination a shell considers current for a given route, which is what
 * `aria-current="page"` and the active styling are both derived from.
 *
 * The navigation lists mirror the real `NAV` constants in
 * `app/{superadmin,admin}/layout.jsx` and the exported ones in
 * `app/{teacher,account}/layout.jsx`.
 */

const SUPERADMIN_NAV = [
  "/superadmin",
  "/superadmin/profile",
  "/superadmin/preferences",
  "/superadmin/security",
  "/superadmin/users",
  "/superadmin/roles",
  "/superadmin/invitations",
  "/superadmin/notifications",
  "/superadmin/audit-logs",
  "/superadmin/blacklist",
];

const ADMIN_NAV = [
  "/admin",
  "/admin/users",
  "/admin/roles",
  "/admin/profile",
  "/admin/preferences",
  "/admin/security",
  "/admin/notifications",
];

const TEACHER_NAV = [
  "/teacher",
  "/teacher/classes",
  "/teacher/students",
  "/teacher/security",
  "/teacher/notifications",
];

const ACCOUNT_NAV = [
  "/account",
  "/account/security",
  "/account/notifications",
  "/account/preferences",
];

const active = (nav, pathname) =>
  nav.filter((href) => isNavItemActive(pathname, href));

describe("isNavItemActive — exact routes", () => {
  it("matches a destination to its own route", () => {
    expect(isNavItemActive("/teacher/security", "/teacher/security")).toBe(
      true,
    );
    expect(isNavItemActive("/superadmin", "/superadmin")).toBe(true);
  });

  it("does not match a different destination in the same shell", () => {
    expect(isNavItemActive("/teacher/security", "/teacher/classes")).toBe(
      false,
    );
    expect(isNavItemActive("/admin/users", "/admin/roles")).toBe(false);
  });

  it("tolerates a trailing slash on either side", () => {
    expect(isNavItemActive("/teacher/classes/", "/teacher/classes")).toBe(true);
    expect(isNavItemActive("/teacher/classes", "/teacher/classes/")).toBe(true);
  });

  it("returns false for missing input rather than throwing", () => {
    expect(isNavItemActive(undefined, "/teacher")).toBe(false);
    expect(isNavItemActive("/teacher", undefined)).toBe(false);
    expect(isNavItemActive("", "/teacher")).toBe(false);
  });
});

describe("isNavItemActive — nested routes", () => {
  it("keeps a destination active on routes nested beneath it", () => {
    expect(isNavItemActive("/teacher/classes/42", "/teacher/classes")).toBe(
      true,
    );
    expect(isNavItemActive("/teacher/classes/new", "/teacher/classes")).toBe(
      true,
    );
    expect(
      isNavItemActive("/teacher/classes/42/edit", "/teacher/classes"),
    ).toBe(true);
    expect(
      isNavItemActive(
        "/superadmin/audit-logs/2026-11",
        "/superadmin/audit-logs",
      ),
    ).toBe(true);
  });

  it("keeps a shell root active only on its own route", () => {
    // Otherwise every page in the shell would also light up the dashboard.
    expect(isNavItemActive("/teacher/classes", "/teacher")).toBe(false);
    expect(isNavItemActive("/admin/users", "/admin")).toBe(false);
    expect(isNavItemActive("/account/security", "/account")).toBe(false);
    expect(isNavItemActive("/superadmin/users", "/superadmin")).toBe(false);
  });

  it("matches on whole path segments, not string prefixes", () => {
    expect(
      isNavItemActive("/teacher/classes-archive", "/teacher/classes"),
    ).toBe(false);
    expect(
      isNavItemActive("/superadmin/roles-archive", "/superadmin/roles"),
    ).toBe(false);
    expect(isNavItemActive("/accounting", "/account")).toBe(false);
    expect(isNavItemActive("/teacher/class", "/teacher/classes")).toBe(false);
  });
});

describe("shell resolution — exactly one current destination per route", () => {
  const CASES = [
    {
      shell: "superadmin console",
      nav: SUPERADMIN_NAV,
      routes: {
        "/superadmin": ["/superadmin"],
        "/superadmin/users": ["/superadmin/users"],
        "/superadmin/roles": ["/superadmin/roles"],
        "/superadmin/profile": ["/superadmin/profile"],
        "/superadmin/security": ["/superadmin/security"],
        "/superadmin/preferences": ["/superadmin/preferences"],
        "/superadmin/invitations": ["/superadmin/invitations"],
        "/superadmin/notifications": ["/superadmin/notifications"],
        "/superadmin/audit-logs": ["/superadmin/audit-logs"],
        "/superadmin/blacklist": ["/superadmin/blacklist"],
      },
    },
    {
      shell: "admin console",
      nav: ADMIN_NAV,
      routes: {
        "/admin": ["/admin"],
        "/admin/users": ["/admin/users"],
        "/admin/roles": ["/admin/roles"],
        "/admin/profile": ["/admin/profile"],
        "/admin/security": ["/admin/security"],
        "/admin/preferences": ["/admin/preferences"],
        "/admin/notifications": ["/admin/notifications"],
      },
    },
    {
      shell: "teacher workspace",
      nav: TEACHER_NAV,
      routes: {
        "/teacher": ["/teacher"],
        "/teacher/classes": ["/teacher/classes"],
        "/teacher/classes/new": ["/teacher/classes"],
        "/teacher/classes/42": ["/teacher/classes"],
        "/teacher/classes/42/edit": ["/teacher/classes"],
        "/teacher/security": ["/teacher/security"],
        "/teacher/notifications": ["/teacher/notifications"],
        "/teacher/students": ["/teacher/students"],
        // The student list and one student's detail share the marker: the list
        // is the destination, and the detail is nested beneath it — exactly how
        // `/teacher/classes/42` keeps "Classes" current.
        "/teacher/students/7": ["/teacher/students"],
      },
    },
    {
      shell: "account workspace",
      nav: ACCOUNT_NAV,
      routes: {
        "/account": ["/account"],
        "/account/security": ["/account/security"],
        "/account/notifications": ["/account/notifications"],
        "/account/preferences": ["/account/preferences"],
        // Export/delete live in the account menu, not in the primary bar.
        "/account/export": [],
        "/account/delete": [],
      },
    },
  ];

  it("resolves every real route to its expected destination", () => {
    for (const { shell, nav, routes } of CASES) {
      for (const [pathname, expected] of Object.entries(routes)) {
        expect(active(nav, pathname), `${shell} @ ${pathname}`).toEqual(
          expected,
        );
      }
    }
  });

  it("never marks a route from another shell", () => {
    const shells = CASES.map((entry) => ({
      shell: entry.shell,
      nav: entry.nav,
    }));

    for (const { shell, routes } of CASES) {
      for (const pathname of Object.keys(routes)) {
        for (const other of shells) {
          if (other.shell === shell) continue;
          expect(
            active(other.nav, pathname),
            `${pathname} must not activate ${other.shell}`,
          ).toEqual([]);
        }
      }
    }
  });
});

/**
 * UI Phase 2.1: which routes render a shell.
 *
 * This is what decides whether the page-overlay theme control still applies —
 * shell routes carry the control in their topbar, every other route has no
 * shell to host one. It is kept in step with the `requireRole` guard in each
 * `app/<tree>/layout.jsx`, so it must not be wider than those four trees.
 */
describe("shell route detection", () => {
  it("claims the four guarded trees and their roots", () => {
    expect(isShellRoute("/superadmin")).toBe(true);
    expect(isShellRoute("/admin")).toBe(true);
    expect(isShellRoute("/teacher")).toBe(true);
    expect(isShellRoute("/account")).toBe(true);
  });

  it("claims nested routes inside those trees", () => {
    expect(isShellRoute("/superadmin/users/42")).toBe(true);
    expect(isShellRoute("/admin/users")).toBe(true);
    expect(isShellRoute("/teacher/classes/42/edit")).toBe(true);
    expect(isShellRoute("/account/preferences")).toBe(true);
    expect(isShellRoute("/account/export")).toBe(true);
  });

  it("tolerates a trailing slash", () => {
    expect(isShellRoute("/teacher/")).toBe(true);
    expect(isShellRoute("/superadmin/audit-logs/")).toBe(true);
  });

  it("leaves every shell-less route to the page overlay", () => {
    expect(isShellRoute("/")).toBe(false);
    expect(isShellRoute("/privacy")).toBe(false);
    expect(isShellRoute("/terms")).toBe(false);
    expect(isShellRoute("/threat-model")).toBe(false);
    expect(isShellRoute("/appeal")).toBe(false);
    expect(isShellRoute("/auth/login")).toBe(false);
    expect(isShellRoute("/auth/forgot-password")).toBe(false);
    expect(isShellRoute("/auth/student")).toBe(false);
  });

  it("matches whole segments only", () => {
    // `/auth/student` is a trainee sign-in page, not the trainee workspace.
    expect(isShellRoute("/authentication")).toBe(false);
    expect(isShellRoute("/accounting")).toBe(false);
    expect(isShellRoute("/administrator")).toBe(false);
    expect(isShellRoute("/teachers")).toBe(false);
  });

  it("treats an absent pathname as not a shell route", () => {
    expect(isShellRoute(undefined)).toBe(false);
    expect(isShellRoute(null)).toBe(false);
    expect(isShellRoute("")).toBe(false);
  });
});
