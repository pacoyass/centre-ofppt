import { afterEach, describe, expect, it } from "vitest";

import {
  getAvailableWorkspaces,
  getWorkspaceForPath,
  isWorkspaceId,
  resolveWorkspace,
  resolveWorkspaceTarget,
  setWorkspaceCookie,
  WORKSPACE,
  WORKSPACE_COOKIE,
} from "@/lib/workspaces/workspaces";

const CONSOLE_TEACHER = { roles: ["SUPERADMIN", "TEACHER"] };
const SUPERADMIN = { roles: ["SUPERADMIN"] };
const ADMIN = { role: "ADMIN" };
const TEACHER = { roles: ["TEACHER"] };
const USER = { roles: ["USER"] };

afterEach(() => {
  // biome-ignore lint/suspicious/noDocumentCookie: clears the preference cookie between cases.
  document.cookie = `${WORKSPACE_COOKIE}=; path=/; max-age=0`;
});

describe("getAvailableWorkspaces — capability list", () => {
  it("returns nothing for an anonymous visitor", () => {
    expect(getAvailableWorkspaces(null)).toEqual([]);
  });

  it("puts the console first because precedence decides the fallback", () => {
    const allowed = getAvailableWorkspaces(CONSOLE_TEACHER);
    expect(allowed.map((w) => w.id)).toEqual([
      WORKSPACE.CONSOLE,
      WORKSPACE.TEACHER,
    ]);
  });

  it("gives a SUPERADMIN the console but not the teacher area", () => {
    expect(getAvailableWorkspaces(SUPERADMIN).map((w) => w.id)).toEqual([
      WORKSPACE.CONSOLE,
    ]);
  });

  it("collapses ADMIN and SUPERADMIN onto one console entry", () => {
    const ids = getAvailableWorkspaces(ADMIN).map((w) => w.id);
    expect(ids).toEqual([WORKSPACE.CONSOLE]);
    expect(ids.filter((id) => id === WORKSPACE.CONSOLE)).toHaveLength(1);
  });

  it("maps a bare USER onto the student area", () => {
    expect(getAvailableWorkspaces(USER).map((w) => w.id)).toEqual([
      WORKSPACE.STUDENT,
    ]);
  });
});

describe("resolveWorkspace — §B.4 precedence", () => {
  it("lets the route win over a contradicting cookie (deep links)", () => {
    expect(
      resolveWorkspace({
        user: CONSOLE_TEACHER,
        pathname: "/teacher/classes",
        requested: WORKSPACE.CONSOLE,
      }),
    ).toBe(WORKSPACE.TEACHER);
  });

  it("renders the console for /superadmin/** even when the cookie says teacher", () => {
    expect(
      resolveWorkspace({
        user: CONSOLE_TEACHER,
        pathname: "/superadmin/users",
        requested: WORKSPACE.TEACHER,
      }),
    ).toBe(WORKSPACE.CONSOLE);
  });

  it("honours a remembered cookie when the route names no workspace", () => {
    expect(
      resolveWorkspace({
        user: CONSOLE_TEACHER,
        pathname: "/settings",
        requested: WORKSPACE.TEACHER,
      }),
    ).toBe(WORKSPACE.TEACHER);
  });

  it("fails closed when the remembered workspace is no longer permitted (stale)", () => {
    // The account used to be a SUPERADMIN; the role was revoked but the cookie
    // still says "console". The value must not be honoured.
    expect(
      resolveWorkspace({
        user: USER,
        pathname: "/settings",
        requested: WORKSPACE.CONSOLE,
      }),
    ).toBe(WORKSPACE.STUDENT);
  });

  it("fails closed on a forbidden workspace even for a privileged account", () => {
    expect(
      resolveWorkspace({
        user: SUPERADMIN,
        pathname: "/settings",
        requested: WORKSPACE.TEACHER,
      }),
    ).toBe(WORKSPACE.CONSOLE);
  });

  it("fails closed on an unrecognised cookie value", () => {
    expect(
      resolveWorkspace({
        user: CONSOLE_TEACHER,
        pathname: "/settings",
        requested: "banana",
      }),
    ).toBe(WORKSPACE.CONSOLE);
  });

  it("fails closed to the highest-precedence workspace when no cookie is present", () => {
    expect(
      resolveWorkspace({ user: CONSOLE_TEACHER, pathname: "/settings" }),
    ).toBe(WORKSPACE.CONSOLE);
  });

  it("does not honour a cookie for a route the account cannot open", () => {
    // TEACHER-only account on /superadmin: the path branch is rejected because
    // the capability is missing, so resolution falls through rather than
    // granting the console.
    expect(resolveWorkspace({ user: TEACHER, pathname: "/superadmin" })).toBe(
      WORKSPACE.TEACHER,
    );
  });

  it("returns null for an account with no workspace", () => {
    expect(resolveWorkspace({ user: null, pathname: "/" })).toBeNull();
    expect(resolveWorkspace({})).toBeNull();
  });

  it("resolves the admin console for an ADMIN session", () => {
    expect(resolveWorkspace({ user: ADMIN, pathname: "/admin" })).toBe(
      WORKSPACE.CONSOLE,
    );
  });
});

describe("cookie contract", () => {
  it("knows which ids are real workspaces", () => {
    expect(isWorkspaceId("console")).toBe(true);
    expect(isWorkspaceId("teacher")).toBe(true);
    expect(isWorkspaceId("student")).toBe(true);
    expect(isWorkspaceId("root")).toBe(false);
    expect(isWorkspaceId("")).toBe(false);
    expect(isWorkspaceId(undefined)).toBe(false);
  });

  it("writes a long-lived, lax, site-wide preference cookie", () => {
    setWorkspaceCookie(WORKSPACE.TEACHER);
    expect(document.cookie).toContain(`${WORKSPACE_COOKIE}=teacher`);
  });

  it("refuses to write an unknown workspace id", () => {
    setWorkspaceCookie("banana");
    expect(document.cookie).not.toContain("banana");
  });
});

describe("getWorkspaceForPath", () => {
  it("maps each shell prefix, including exact and nested paths", () => {
    expect(getWorkspaceForPath("/superadmin")).toBe(WORKSPACE.CONSOLE);
    expect(getWorkspaceForPath("/superadmin/users")).toBe(WORKSPACE.CONSOLE);
    expect(getWorkspaceForPath("/admin")).toBe(WORKSPACE.CONSOLE);
    expect(getWorkspaceForPath("/teacher/classes")).toBe(WORKSPACE.TEACHER);
    expect(getWorkspaceForPath("/account/security")).toBe(WORKSPACE.STUDENT);
  });

  it("returns null for a path that belongs to no workspace", () => {
    expect(getWorkspaceForPath("/settings")).toBeNull();
    expect(getWorkspaceForPath("/")).toBeNull();
    expect(getWorkspaceForPath(null)).toBeNull();
  });
});

/**
 * These mirror the landing redirect in `proxy.js`: an authenticated visitor on
 * an auth route is sent to their active workspace instead of the old
 * role-precedence chain.
 */
describe("resolveWorkspaceTarget — the landing redirect", () => {
  const LANDING = "/auth/login";

  it("honours a remembered workspace the session can open", () => {
    expect(
      resolveWorkspaceTarget({
        user: CONSOLE_TEACHER,
        pathname: LANDING,
        requested: WORKSPACE.TEACHER,
      }),
    ).toMatchObject({ id: WORKSPACE.TEACHER, href: "/teacher" });
  });

  it("falls back to the highest-precedence workspace with no cookie", () => {
    expect(
      resolveWorkspaceTarget({ user: CONSOLE_TEACHER, pathname: LANDING }),
    ).toMatchObject({ id: WORKSPACE.CONSOLE, href: "/superadmin" });
  });

  it("fails closed when the remembered workspace was revoked", () => {
    // Signed in as a plain USER, but the cookie still claims "console".
    expect(
      resolveWorkspaceTarget({
        user: USER,
        pathname: LANDING,
        requested: WORKSPACE.CONSOLE,
      }),
    ).toMatchObject({ id: WORKSPACE.STUDENT, href: "/account" });
  });

  it("fails closed for a TEACHER-only session holding a console cookie", () => {
    expect(
      resolveWorkspaceTarget({
        user: TEACHER,
        pathname: LANDING,
        requested: WORKSPACE.CONSOLE,
      }),
    ).toMatchObject({ id: WORKSPACE.TEACHER, href: "/teacher" });
  });

  it("sends an ADMIN to the reduced admin panel, not the console", () => {
    expect(
      resolveWorkspaceTarget({ user: ADMIN, pathname: LANDING }),
    ).toMatchObject({ id: WORKSPACE.CONSOLE, href: "/admin" });
  });

  it("lets the route beat the cookie once the visitor is inside a shell", () => {
    expect(
      resolveWorkspaceTarget({
        user: CONSOLE_TEACHER,
        pathname: "/teacher/classes",
        requested: WORKSPACE.CONSOLE,
      }),
    ).toMatchObject({ href: "/teacher" });
  });

  it("returns null when the account holds no workspace at all", () => {
    expect(
      resolveWorkspaceTarget({ user: null, pathname: LANDING }),
    ).toBeNull();
    expect(
      resolveWorkspaceTarget({ user: { roles: ["NONE"] }, pathname: LANDING }),
    ).toBeNull();
  });
});
