import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * TOPOS has no public self-registration: accounts are issued by invitation.
 * The backend `/auth/register` endpoint still exists (removing a link is not a
 * security control), but no public surface may advertise registration.
 */
const PUBLIC_SURFACES = [
  "components/landing/SiteHeader.jsx",
  "components/landing/Hero.jsx",
  "components/landing/ClosingBand.jsx",
  "components/landing/SiteFooter.jsx",
  "app/auth/login/UserLoginClient.jsx",
];

const FORBIDDEN_LABELS = ["create account", "create one", "sign up"];

function read(rel) {
  return fs.readFileSync(
    path.resolve(import.meta.dirname, "..", "..", rel),
    "utf8",
  );
}

describe("no public self-registration entry point", () => {
  it.each(PUBLIC_SURFACES)("%s does not link to /auth/signup", (rel) => {
    expect(read(rel)).not.toContain('"/auth/signup"');
  });

  it.each(PUBLIC_SURFACES)("%s carries no registration label", (rel) => {
    const source = read(rel).toLowerCase();
    for (const label of FORBIDDEN_LABELS) {
      expect(source).not.toContain(label);
    }
  });

  it("keeps the login route reachable from the public surfaces", () => {
    expect(read("components/landing/SiteHeader.jsx")).toContain(
      '"/auth/login"',
    );
    expect(read("components/landing/Hero.jsx")).toContain('"/auth/login"');
    expect(read("components/landing/ClosingBand.jsx")).toContain(
      '"/auth/login"',
    );
    // No closing quote: the footer's doors carry a query string
    // (`/auth/login?space=student`), which the original exact-literal check would
    // have rejected. The property is "reaches the login route", not "spells it
    // with nothing after it".
    expect(read("lib/i18n/chrome.js")).toContain("/auth/login");
  });
});

describe("registration code is gone, not just unlinked", () => {
  const root = path.resolve(import.meta.dirname, "..", "..");
  const exists = (rel) => fs.existsSync(path.resolve(root, rel));
  const readApp = (rel) => fs.readFileSync(path.resolve(root, rel), "utf8");
  const backend = path.resolve(root, "..", "backend", "src");
  const readBackend = (rel) =>
    fs.readFileSync(path.resolve(backend, rel), "utf8");

  it("deletes the signup route and its client component", () => {
    expect(exists("app/auth/signup")).toBe(false);
    expect(exists("components/auth/UserSignupClient.jsx")).toBe(false);
  });

  it("removes the signup server action", () => {
    expect(readApp("actions/auth.js")).not.toMatch(
      /export async function signup/,
    );
  });

  it("removes signup from the middleware allowlist and retires the route", () => {
    const proxy = readApp("proxy.js");
    const start = proxy.indexOf("const authRoutes = [");
    const allowlist = proxy.slice(start, proxy.indexOf("];", start));

    // The route must not be a public/auth page any more.
    expect(allowlist).not.toContain("/auth/signup");
    // It must be retired with a permanent redirect to the login page.
    expect(proxy).toContain('pathname === "/auth/signup"');
    expect(proxy).toContain('new URL("/auth/login", request.url), 308');
  });

  it("removes the backend route, handler, service and schema", () => {
    expect(readBackend("modules/auth/routes/auth.routes.js")).not.toContain(
      "'/register'",
    );
    expect(
      readBackend("modules/auth/controllers/auth.controller.js"),
    ).not.toMatch(/static async register\(/);
    expect(readBackend("modules/auth/services/auth.service.js")).not.toMatch(
      /static async register\(/,
    );
    expect(readBackend("modules/auth/schemas/auth.schemas.js")).not.toContain(
      "registerSchema",
    );
  });
});
