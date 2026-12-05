import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  getPostLoginUrl,
  getRoleSecurityUrl,
  hasKnownRole,
  NO_ACCESS_PATH,
  ROLES,
  requireRole,
} from "@/lib/auth/roles";

/**
 * Routing for an account whose roles the frontend does not recognise.
 *
 * This is a reachable state, not a hypothetical. `UserRole.name` is a free string
 * in the database and `POST /api/superadmin/roles` normalises any `^[A-Z_]+$` name
 * and creates it (`superadmin.service.js:584`, `superadmin.schemas.js:36-42`), so
 * a sign-in can carry a role that is not one of the four product roles. The old
 * fallback for such an account was `/account/security`, which requires `USER`:
 * the account was redirected to a page it could not open, which redirected it to
 * the same URL again.
 *
 * Nothing here asserts a rendered page except the `/no-access` source guard; the
 * rest is the routing contract itself.
 */
const root = path.resolve(import.meta.dirname, "..", "..");
const noAccessSource = fs.readFileSync(
  path.resolve(root, "app", "no-access", "page.jsx"),
  "utf8",
);

/**
 * The page's docblock deliberately *names* the things it must not do
 * (`requireRole`, `/account/security`, revocation), so a guard that reads the raw
 * file would match its own explanation of the rule. These assertions read the
 * executable code instead.
 */
const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const noAccessCode = stripComments(noAccessSource);

/** Accounts the frontend cannot route, in every payload shape the API produces. */
const UNROUTABLE = {
  "an empty roles array with no role fields": {
    id: "u1",
    roles: [],
  },
  "an empty roles array with explicit nulls": {
    id: "u2",
    roles: [],
    role: null,
    userRole: null,
  },
  "a custom role in the roles array": { id: "u3", roles: ["AUDITOR"] },
  "a custom role in the legacy role field": { id: "u4", role: "AUDITOR" },
  "a custom role in the userRole field": { id: "u5", userRole: "AUDITOR" },
  "an unknown role as an object": {
    id: "u6",
    roles: [{ id: "r-auditor", name: "AUDITOR" }],
  },
  "an unknown role alongside a null role": {
    id: "u7",
    roles: ["AUDITOR"],
    role: null,
  },
};

describe("an account with no recognised role", () => {
  it.each(
    Object.entries(UNROUTABLE),
  )("is not routed to a role-gated page: %s", (_label, user) => {
    expect(hasKnownRole(user)).toBe(false);
    expect(getPostLoginUrl(user)).toBe(NO_ACCESS_PATH);
    expect(getRoleSecurityUrl(user)).toBe(NO_ACCESS_PATH);
  });

  it("never falls through to /account or /account/security", () => {
    for (const user of Object.values(UNROUTABLE)) {
      expect(getPostLoginUrl(user)).not.toBe("/account");
      expect(getRoleSecurityUrl(user)).not.toBe("/account/security");
    }
  });

  it("is redirected to /no-access by requireRole, not by its own fallback", () => {
    const gate = requireRole({ id: "u1", roles: ["AUDITOR"] }, [
      ROLES.SUPERADMIN,
    ]);

    expect(gate).toEqual({ redirect: NO_ACCESS_PATH });
  });

  it("is sent to sign in, not to /no-access, when there is no session", () => {
    expect(getPostLoginUrl(null)).toBe("/auth/login");
    expect(getRoleSecurityUrl(null)).toBe("/auth/login");
    expect(requireRole(null, [ROLES.USER])).toEqual({
      redirect: "/auth/login",
    });
  });
});

describe("the four product roles keep their destinations", () => {
  const CASES = [
    {
      user: { id: "s1", roles: [ROLES.SUPERADMIN] },
      postLogin: "/superadmin",
      security: "/superadmin/security",
    },
    {
      user: { id: "a1", roles: [ROLES.ADMIN] },
      postLogin: "/admin",
      security: "/admin/security",
    },
    {
      user: { id: "t1", roles: [ROLES.TEACHER] },
      postLogin: "/teacher",
      security: "/teacher/security",
    },
    {
      user: { id: "u1", roles: [ROLES.USER] },
      postLogin: "/account",
      security: "/account/security",
    },
  ];

  it.each(CASES)("$postLogin and $security", (testCase) => {
    expect(hasKnownRole(testCase.user)).toBe(true);
    expect(getPostLoginUrl(testCase.user)).toBe(testCase.postLogin);
    expect(getRoleSecurityUrl(testCase.user)).toBe(testCase.security);
  });

  it("keeps TEACHER away from /account/security, which is the F-32 fix", () => {
    expect(getRoleSecurityUrl({ id: "t1", roles: [ROLES.TEACHER] })).toBe(
      "/teacher/security",
    );
    expect(hasKnownRole({ id: "t1", roles: [ROLES.TEACHER] })).toBe(true);
  });

  it("keeps the legacy single-role field working", () => {
    expect(getPostLoginUrl({ id: "t2", role: "TEACHER" })).toBe("/teacher");
    expect(getRoleSecurityUrl({ id: "t2", role: "TEACHER" })).toBe(
      "/teacher/security",
    );
  });

  it("routes by the precedence that already existed", () => {
    expect(
      getPostLoginUrl({ id: "m1", roles: [ROLES.TEACHER, ROLES.SUPERADMIN] }),
    ).toBe("/superadmin");
    expect(
      getRoleSecurityUrl({ id: "m1", roles: [ROLES.USER, ROLES.ADMIN] }),
    ).toBe("/admin/security");
  });
});

describe("an unrecognised role alongside a recognised one", () => {
  it("routes by the recognised role instead of going to /no-access", () => {
    expect(getPostLoginUrl({ id: "m2", roles: ["AUDITOR", ROLES.USER] })).toBe(
      "/account",
    );
    expect(
      getRoleSecurityUrl({ id: "m2", roles: ["AUDITOR", ROLES.USER] }),
    ).toBe("/account/security");
  });

  it("does not treat the unrecognised role as if it were USER", () => {
    // The distinction the fix turns on: alone, an unknown role grants no
    // workspace; alongside USER it changes nothing about the destination.
    expect(hasKnownRole({ id: "x1", roles: ["AUDITOR"] })).toBe(false);
    expect(hasKnownRole({ id: "x2", roles: ["AUDITOR", ROLES.USER] })).toBe(
      true,
    );
    expect(requireRole({ id: "x1", roles: ["AUDITOR"] }, [ROLES.USER])).toEqual(
      { redirect: NO_ACCESS_PATH },
    );
  });
});

describe("the /no-access page", () => {
  it("asks for no role and imports no role gate", () => {
    expect(noAccessCode).not.toMatch(/requireRole/);
    expect(noAccessCode).not.toMatch(/\bROLES\b/);
    expect(noAccessCode).not.toMatch(/hasRole|hasKnownRole/);
  });

  it("requires only a session", () => {
    expect(noAccessCode).toMatch(/await fetchUser\(\)/);
    expect(noAccessCode).toMatch(/if \(!user\) redirect\("\/auth\/login"\)/);
  });

  it("cannot redirect to itself or back to /account/security", () => {
    expect(noAccessCode).not.toMatch(/["'`]\/no-access["'`]/);
    expect(noAccessCode).not.toMatch(/\/account\/security/);
    expect(noAccessCode).not.toMatch(/getRoleSecurityUrl|getPostLoginUrl/);
  });

  it("leaves the session alone", () => {
    // A routing dead end, not a sign-out: no revocation and no cookie clearing.
    expect(noAccessCode).not.toMatch(/logout|signOut|clearCookie|revoke/i);
  });
});
