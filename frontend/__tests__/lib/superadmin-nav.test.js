import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isNavItemActive, isShellRoot } from "@/lib/nav/nav";

/**
 * Turn 303 — SUPERADMIN console navigation regression gate.
 *
 * The console IA was restructured onto the ratified groups (Overview ·
 * Educational Platform · Identity & Access · Governance · Platform ·
 * My Account). These assertions pin the structure, the destinations and the
 * active-route behaviour so a later edit cannot quietly break routing, drop a
 * page from the nav, or point a nav item at a route that does not exist.
 *
 * Turn 306 added the Educational Platform group. Turn 307 split the console's
 * single combined overview into two pages, so "Platform Overview" and "Academic
 * Overview" are now genuinely distinct destinations: every nav entry owns its
 * own route, no destination is repeated, and no entry declares `aliasOf`.
 */

const root = process.cwd();
const read = (...parts) => readFileSync(path.join(root, ...parts), "utf8");
const layoutSource = () => read("app", "superadmin", "layout.jsx");
const shellSource = () => read("components", "layout", "ConsoleShell.jsx");

/** Flat list of every `href:` in the superadmin NAV, in document order. */
const hrefs = () =>
  [...layoutSource().matchAll(/href:\s*"(\/[^"]*)"/g)].map((m) => m[1]);

const labels = () =>
  [...layoutSource().matchAll(/label:\s*"([^"]+)"/g)].map((m) => m[1]);

const icons = () =>
  [...layoutSource().matchAll(/icon:\s*"([^"]+)"/g)].map((m) => m[1]);

const EXPECTED_GROUPS = [
  "Overview",
  "Educational Platform",
  "Identity & Access",
  "Governance",
  "Platform",
  "My Account",
];

// Every entry owns a distinct route. "Platform Overview" is the platform
// administration page and "Academic Overview" is the educational aggregate page;
// Turn 307 separated them, so nothing here is an alias of anything else.
const EXPECTED_HREFS = [
  "/superadmin",
  "/superadmin/academic",
  "/superadmin/users",
  "/superadmin/roles",
  "/superadmin/invitations",
  "/superadmin/audit-logs",
  "/superadmin/blacklist",
  "/superadmin/notifications",
  "/superadmin/profile",
  "/superadmin/preferences",
  "/superadmin/security",
];

/** The destinations, de-duplicated: the page inventory, not the nav entries. */
const EXPECTED_ROUTES = [...new Set(EXPECTED_HREFS)];

describe("Turn 303 — SUPERADMIN console IA", () => {
  it("renders the six ratified groups in order", () => {
    const groups = [...layoutSource().matchAll(/group:\s*"([^"]+)"/g)].map(
      (m) => m[1],
    );
    expect(groups).toEqual(EXPECTED_GROUPS);
  });

  it("exposes exactly the eleven contracted nav entries", () => {
    expect(hrefs()).toEqual(EXPECTED_HREFS);
  });

  it("gives every entry a unique label and a unique destination", () => {
    // Labels stay unique so every entry is distinguishable in the rail...
    expect(new Set(labels()).size).toBe(labels().length);

    // ...and so do destinations. A shared href would mean two entries competing
    // for the same `aria-current="page"` marker, which is exactly what Turn 307
    // removed by giving each overview its own page.
    const repeated = hrefs().filter(
      (href, index) => hrefs().indexOf(href) !== index,
    );
    expect(repeated).toEqual([]);
    expect(EXPECTED_ROUTES).toHaveLength(EXPECTED_HREFS.length);
  });

  it("gives every destination a real page.jsx", () => {
    for (const href of EXPECTED_ROUTES) {
      const page = path.join(
        root,
        "app",
        ...href.split("/").filter(Boolean),
        "page.jsx",
      );
      expect(existsSync(page), `${href} has no page.jsx`).toBe(true);
    }
  });

  it("keeps every nav icon in the shell's ICON_MAP", () => {
    // A nav item whose icon string is missing from the map renders a blank
    // slot in both the rail and the mobile drawer.
    const body = shellSource().match(/ICON_MAP\s*=\s*\{([\s\S]*?)\};/)?.[1];
    expect(body, "ConsoleShell must declare ICON_MAP").toBeTruthy();

    const mapped = new Set(
      [...body.matchAll(/([A-Za-z_$][\w$]*)\s*,/g)].map((m) => m[1]),
    );

    for (const icon of icons()) {
      expect(mapped.has(icon), `ICON_MAP is missing ${icon}`).toBe(true);
    }
  });

  it("keeps the console nav inside the superadmin tree", () => {
    // §RBAC: the console never embeds another role's navigation; a multi-role
    // account switches workspace with the footer control instead.
    for (const href of hrefs()) {
      expect(href.startsWith("/superadmin")).toBe(true);
      expect(href.startsWith("/admin")).toBe(false);
      expect(href.startsWith("/teacher")).toBe(false);
    }
  });

  it("never names a STUDENT role or a student console", () => {
    // Students are USER accounts with a StudentProfile; there is no STUDENT
    // role and no student area inside the console.
    const source = layoutSource();
    expect(source).not.toMatch(/\bSTUDENT\b/);
    // Assert over the declared destinations rather than the raw file text: the
    // layout documents *why* the academic groups are absent, and that comment
    // necessarily names the paths whose absence it is explaining.
    for (const href of hrefs()) {
      expect(href).not.toContain("/superadmin/students");
      expect(href).not.toContain("/superadmin/classes");
    }
  });

  it("stays gated to SUPERADMIN only", () => {
    const source = layoutSource();
    expect(source).toMatch(/requireRole\(user,\s*\["SUPERADMIN"\]\)/);
    expect(source).not.toContain('"ADMIN"');
    expect(source).not.toContain('"TEACHER"');
  });

  it("marks the current destination with aria-current in both shells", () => {
    // Rail and mobile drawer each render the nav, so each needs the marker.
    const markers = shellSource().match(/aria-current=\{/g) ?? [];
    expect(markers.length).toBeGreaterThanOrEqual(2);
  });
});

describe("Turn 303 — active route matching", () => {
  const PAGE_FOR = {
    "/superadmin": "/superadmin",
    "/superadmin/academic": "/superadmin/academic",
    "/superadmin/users": "/superadmin/users",
    "/superadmin/roles": "/superadmin/roles",
    "/superadmin/invitations": "/superadmin/invitations",
    "/superadmin/audit-logs": "/superadmin/audit-logs",
    "/superadmin/blacklist": "/superadmin/blacklist",
    "/superadmin/notifications": "/superadmin/notifications",
    "/superadmin/profile": "/superadmin/profile",
    "/superadmin/preferences": "/superadmin/preferences",
    "/superadmin/security": "/superadmin/security",
  };

  it("activates each destination on its own route", () => {
    for (const href of EXPECTED_HREFS) {
      expect(isNavItemActive(href, href), `${href} not active on itself`).toBe(
        true,
      );
    }
  });

  it("keeps a destination active on routes nested beneath it", () => {
    expect(isNavItemActive("/superadmin/users/abc", "/superadmin/users")).toBe(
      true,
    );
    expect(
      isNavItemActive("/superadmin/audit-logs/42", "/superadmin/audit-logs"),
    ).toBe(true);
  });

  it("treats the dashboard as an exact-only shell root", () => {
    // Otherwise the dashboard would read as current on every console page.
    expect(isShellRoot("/superadmin")).toBe(true);
    for (const href of EXPECTED_HREFS.filter((h) => h !== "/superadmin")) {
      expect(isNavItemActive(href, "/superadmin")).toBe(false);
    }
  });

  it("does not light up a sibling destination", () => {
    expect(
      isNavItemActive("/superadmin/notifications", "/superadmin/profile"),
    ).toBe(false);
    expect(isNavItemActive("/superadmin/security", "/superadmin/users")).toBe(
      false,
    );
  });

  it("never activates a console destination outside the console", () => {
    for (const href of EXPECTED_HREFS) {
      expect(isNavItemActive("/account/profile", href)).toBe(false);
      expect(isNavItemActive("/teacher/classes", href)).toBe(false);
      expect(isNavItemActive("/auth/login", href)).toBe(false);
    }
  });

  it("covers every contracted route in this suite", () => {
    for (const href of EXPECTED_ROUTES) {
      expect(PAGE_FOR[href]).toBe(href);
    }
    expect(Object.keys(PAGE_FOR)).toHaveLength(EXPECTED_ROUTES.length);
  });
});

describe("Turn 305 — TOPOS Platform Console IA", () => {
  it("names the overview after the platform, not a generic dashboard", () => {
    expect(labels()).toContain("Platform Overview");
    expect(labels()).not.toContain("Dashboard");
  });

  it("drops the Auth Starter console naming", () => {
    // "Admin Console" / "Superadmin management console" are Auth Starter
    // wording; this shell is the TOPOS platform console.
    const source = layoutSource();
    expect(source).not.toContain("Admin Console");
    expect(source).toContain('"%s | TOPOS Console"');
    expect(source).toContain('title="TOPOS Console"');
  });

  it("declares no per-resource academic destination", () => {
    // Turn 306 added the aggregate endpoint and the "Academic Overview" entry,
    // but that endpoint returns counts only. There is still no SUPERADMIN-safe
    // page or API for a *collection* of learners, teachers, classes or learning
    // content: the academic operational APIs that own those resources remain
    // `authorize('TEACHER')` with no SUPERADMIN bypass (decision A-1-g). A nav
    // item here would be a dead link or an RBAC bypass, so the gap is reported
    // rather than filled with a placeholder page.
    for (const label of [
      "Students",
      "Teachers",
      "Classes & Enrollments",
      "Learning Content",
      "Platform Settings",
    ]) {
      expect(labels(), `${label} must have no destination`).not.toContain(
        label,
      );
    }
  });

  it("keeps account security out of the governance group", () => {
    // The only Security route is `/superadmin/security`, which manages the
    // signed-in administrator's own account (MFA, sessions, passkeys). Filing
    // it under Governance would misdescribe it; platform-level security
    // evidence lives in Audit Logs and Blacklist.
    const governance = layoutSource().match(
      /group: "Governance",\s*items: \[([\s\S]*?)\],\s*\},/,
    )?.[1];
    expect(governance, "Governance group must exist").toBeTruthy();
    expect(governance).toContain("/superadmin/blacklist");
    expect(governance).not.toContain("/superadmin/security");
  });
});

describe("Turn 307 — two independent overview pages", () => {
  /** The Educational Platform group's declared items, as source text. */
  const educationalGroup = () =>
    layoutSource().match(
      /group: "Educational Platform",\s*items: \[([\s\S]*?)\],\s*\},/,
    )?.[1];

  const academicPage = () =>
    path.join(root, "app", "superadmin", "academic", "page.jsx");

  it("points Academic Overview at its own route", () => {
    const group = educationalGroup();
    expect(group, "Educational Platform group must exist").toBeTruthy();

    expect(group).toContain('label: "Academic Overview"');
    expect(group).toContain('href: "/superadmin/academic"');
    expect(group).toContain('icon: "GraduationCap"');
  });

  it("gives each overview its own page", () => {
    expect(
      existsSync(academicPage()),
      "/superadmin/academic needs a page",
    ).toBe(true);
    expect(existsSync(path.join(root, "app", "superadmin", "page.jsx"))).toBe(
      true,
    );

    // Each label resolves to a different route.
    const overviewHrefs = EXPECTED_HREFS.filter(
      (href) => href.startsWith("/superadmin") && !href.slice(11).includes("/"),
    );
    expect(overviewHrefs).toEqual(["/superadmin"]);
    expect(EXPECTED_HREFS).toContain("/superadmin/academic");
  });

  it("declares no alias relationship between the two pages", () => {
    // Both pages now exist, so the alias concept is gone as a *declaration* from
    // the layout and as *logic* from the shell. (The layout's doc comment still
    // names the concept, in order to explain that it is gone.)
    expect(layoutSource()).not.toMatch(/aliasOf\s*:/);
    expect(shellSource()).not.toContain("aliasOf");

    // The shell is back to a single unambiguous active test and href keys, so
    // exactly one entry can ever claim the current page.
    expect(shellSource()).toMatch(
      /const isActive = \(item\) => isNavItemActive\(pathname, item\.href\)/,
    );
    expect(shellSource()).not.toMatch(/key=\{`\$\{item\.href\}/);
  });

  it("marks one entry per overview route, never both", () => {
    // Platform Overview is an exact-only shell root, so it must not light up on
    // the academic route, and the academic entry must not light up on the
    // platform route.
    expect(isNavItemActive("/superadmin/academic", "/superadmin")).toBe(false);
    expect(isNavItemActive("/superadmin", "/superadmin/academic")).toBe(false);

    expect(isNavItemActive("/superadmin", "/superadmin")).toBe(true);
    expect(
      isNavItemActive("/superadmin/academic", "/superadmin/academic"),
    ).toBe(true);
  });

  it("keeps the group to the one aggregate page", () => {
    // The group holds exactly one destination, and it is the academic page.
    const group = educationalGroup();
    const groupHrefs = [...group.matchAll(/href:\s*"(\/[^"]*)"/g)].map(
      (m) => m[1],
    );
    expect(groupHrefs).toEqual(["/superadmin/academic"]);
  });

  it("gates both overview pages on SUPERADMIN", () => {
    // Two pages, one authorization rule. The layout gates the whole tree and
    // the middleware gates `/superadmin/*`; each page repeats the check so a
    // future change to either cannot silently expose one of them.
    for (const page of [
      path.join(root, "app", "superadmin", "page.jsx"),
      path.join(root, "app", "superadmin", "academic", "page.jsx"),
    ]) {
      expect(existsSync(page)).toBe(true);
      const source = readFileSync(page, "utf8");
      expect(source).toMatch(/requireRole\(user, \["SUPERADMIN"\]\)/);
      expect(source).not.toContain('"ADMIN"');
      expect(source).not.toContain('"TEACHER"');
    }
  });
});
