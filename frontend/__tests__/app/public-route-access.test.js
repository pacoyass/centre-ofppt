import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Who may reach what, pinned at the source.
 *
 * The shared public frame is only safe if the routes that render it stay
 * reachable without a session, and if no authenticated route has crept into the
 * middleware allowlists. These are source-level assertions in the same style as
 * `auth-features.test.js`: they pin the wiring, not a rendered page.
 */
const root = path.resolve(import.meta.dirname, "..", "..");
const proxy = fs.readFileSync(path.resolve(root, "proxy.js"), "utf8");

/** The array literal that follows `const <name> = [`. */
function listIn(name) {
  const start = proxy.indexOf(`const ${name} = [`);
  expect(start, `${name} not found in proxy.js`).toBeGreaterThan(-1);
  return proxy.slice(start, proxy.indexOf("];", start));
}

const AUTHENTICATED_PREFIXES = [
  "/superadmin",
  "/admin",
  "/teacher",
  "/account",
];

describe("public access is preserved", () => {
  it("keeps invitation acceptance reachable without a session", () => {
    expect(listIn("authRoutes")).toContain('"/auth/invite/accept"');
    // It must also render *with* a session: the existing-account path returns
    // to the same URL to link the role.
    expect(listIn("sessionNeutralRoutes")).toContain('"/auth/invite/accept"');
  });

  it("keeps password recovery reachable without a session", () => {
    const auth = listIn("authRoutes");
    expect(auth).toContain('"/auth/forgot-password"');
    expect(auth).toContain('"/auth/reset-password"');
    expect(auth).toContain('"/auth/verify-email"');
  });
});

describe("no authenticated surface became public", () => {
  it.each(
    AUTHENTICATED_PREFIXES,
  )("%s appears in no middleware allowlist", (prefix) => {
    for (const name of ["authRoutes", "sessionNeutralRoutes", "publicRoutes"]) {
      const list = listIn(name);
      // Quoted, so `/admin` does not match an entry such as `/administrator`.
      expect(list).not.toContain(`"${prefix}"`);
    }
  });

  it("the catch-all still sends an unauthenticated visitor to sign in", () => {
    // The frame is shared by public pages; the redirect that protects the
    // authenticated shells must remain, and must remain outside the allowlists.
    expect(proxy).toMatch(/auth\/login/);
    expect(proxy).toContain("NextResponse.redirect");
  });
});

describe("the invitation page is a public website page", () => {
  const page = fs.readFileSync(
    path.resolve(root, "app/auth/invite/accept/page.jsx"),
    "utf8",
  );

  it("renders the website layout unconditionally, never a dashboard shell", () => {
    // Turn 314: acceptance is a public website route for anonymous and
    // signed-in recipients alike. The frame is neither selected from the
    // session nor derived from the invitation's role.
    expect(page).toContain('from "@/components/layout/WebsiteLayout"');
    expect(page).toContain("<WebsiteLayout");
    for (const forbidden of [
      "ConsoleShell",
      "WorkspaceShell",
      "@/app/superadmin/layout",
      "@/app/admin/layout",
      "@/app/teacher/layout",
      "@/app/account/layout",
    ]) {
      expect(page).not.toContain(forbidden);
    }
  });

  it("performs no authorization of its own", () => {
    // The page renders a frame; it never gates one. Every `/superadmin/**`,
    // `/admin/**`, `/teacher/**` and `/account/**` route keeps its own
    // `requireRole` in the layout that owns it, and this page must not become a
    // second, weaker gate that redirects or admits.
    for (const forbidden of ["requireRole", "getRoleSecurityUrl"]) {
      expect(page).not.toContain(forbidden);
    }
    expect(page).not.toContain("redirect(");
  });

  it("uses the visitor's own session only for the way back", () => {
    // `fetchUser` reads the recipient's session — never the invitation's role
    // or the sender's — and `getPostLoginUrl` turns it into one back link.
    expect(page).toContain("fetchUser");
    expect(page).toContain("getPostLoginUrl");
  });
});

describe("the public recovery pages stay public", () => {
  const recovery = [
    "app/auth/forgot-password/ForgotPasswordClient.jsx",
    "app/auth/reset-password/ResetPasswordClient.jsx",
    "app/auth/verify-email/VerifyEmailClient.jsx",
  ];

  it.each(recovery)("%s never renders dashboard chrome", (rel) => {
    const source = fs.readFileSync(path.resolve(root, rel), "utf8");
    expect(source).toContain("AuthShell");
    for (const forbidden of ["ConsoleShell", "WorkspaceShell"]) {
      expect(source).not.toContain(forbidden);
    }
  });

  it.each([
    "app/auth/forgot-password/page.jsx",
    "app/auth/reset-password/page.jsx",
    "app/auth/verify-email/page.jsx",
    "app/auth/login/page.jsx",
    "app/auth/student/page.jsx",
  ])("%s renders the website layout", (rel) => {
    const source = fs.readFileSync(path.resolve(root, rel), "utf8");
    expect(source).toContain("WebsiteLayout");
  });
});
