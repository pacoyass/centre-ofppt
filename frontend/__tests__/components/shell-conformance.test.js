import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Audit §F Phase 3 — Shell conformance.
 *
 * These are source-level assertions, the same pattern `theme-tokens.test.js`
 * already uses for the token layer. They exist so the Phase 3 guarantees can
 * not be silently undone by a later edit.
 */

const root = process.cwd();
const layoutDir = path.join(root, "components", "layout");

const read = (...parts) => readFileSync(path.join(root, ...parts), "utf8");
const appFile = (route) =>
  path.join(root, "app", ...route.split("/").filter(Boolean));

describe("§B.1 console shell naming", () => {
  it("is named ConsoleShell, matching the audit's shell vocabulary", () => {
    expect(existsSync(path.join(layoutDir, "ConsoleShell.jsx"))).toBe(true);
  });

  it("keeps no AppShell alias behind", () => {
    expect(existsSync(path.join(layoutDir, "AppShell.jsx"))).toBe(false);
  });

  it("routes the console workspaces through ConsoleShell", () => {
    for (const area of ["superadmin", "admin"]) {
      const source = read("app", area, "layout.jsx");
      expect(source).toContain('from "@/components/layout/ConsoleShell"');
      expect(source).toContain("<ConsoleShell");
      expect(source).not.toContain("AppShell");
    }
  });

  it("keeps the teacher and student surfaces off the console shell", () => {
    // §B.4: "/teacher/** always renders the horizontal shell."
    for (const area of ["teacher", "account"]) {
      const source = read("app", area, "layout.jsx");
      expect(source).toContain('from "@/components/layout/WorkspaceShell"');
      expect(source).not.toContain("ConsoleShell");
    }
  });
});

describe("§D.5 surfaces use tone + rule, never shadow", () => {
  it("uses no shadow utility anywhere in components/layout", () => {
    // Read the directory rather than a hand-written list, so a new layout
    // component is covered by §D.5 automatically instead of slipping through.
    const rendered = readdirSync(layoutDir).filter((file) =>
      file.endsWith(".jsx"),
    );

    expect(rendered.length).toBeGreaterThan(0);

    for (const file of rendered) {
      const source = readFileSync(path.join(layoutDir, file), "utf8");
      // Strip comments so prose about the rule cannot fail the rule.
      const code = source
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");

      expect(code, `${file} must not use a shadow utility (§D.5)`).not.toMatch(
        /\bshadow-(?:sm|md|lg|xl|2xl|inner|none)\b/,
      );
    }
  });

  it("marks every shell surface with a border rule instead", () => {
    const consoleShell = read("components", "layout", "ConsoleShell.jsx");
    const workspaceShell = read("components", "layout", "WorkspaceShell.jsx");

    // Rail edge, topbar edge and the sticky header all carry a rule.
    expect(consoleShell).toMatch(/border-r border-border/);
    expect(consoleShell).toMatch(/border-b border-border/);
    expect(workspaceShell).toMatch(/border-b border-border/);
  });
});

describe("§B.1 console rail groups", () => {
  const groups = () => {
    const source = read("app", "superadmin", "layout.jsx");
    return [...source.matchAll(/group:\s*"([^"]+)"/g)].map((m) => m[1]);
  };

  it("follows the ratified console IA order", () => {
    // Turn 303 superseded the earlier §B.1 group names (Access / Integrations
    // / Account) with the ratified console IA asserted here. Turn 306 inserted
    // "Educational Platform" directly after "Overview", so the educational
    // platform leads the console instead of platform administration.
    // `task.md` records both supersessions.
    expect(groups()).toEqual([
      "Overview",
      "Educational Platform",
      "Identity & Access",
      "Governance",
      "Platform",
      "My Account",
    ]);
  });

  it("drops the superseded group names", () => {
    const actual = groups();
    expect(actual).not.toContain("Access");
    expect(actual).not.toContain("Notifications");
    expect(actual).not.toContain("Account");
    expect(actual).not.toContain("Access Control");
    expect(actual).not.toContain("Logs");
  });

  it("has no Integrations group, because no such screen exists", () => {
    // §A.5 of the audit claims webhook and API-key screens exist. They do not
    // in this checkout, and a Prisma model is not a user-facing feature, so
    // the group stays absent rather than linking to nothing.
    expect(groups()).not.toContain("Integrations");
  });
});

describe("§B.2 ships real destinations, never mock screens", () => {
  it("gives every teacher nav destination a real page", () => {
    const source = read("app", "teacher", "layout.jsx");
    const hrefs = [...source.matchAll(/href:\s*"(\/[^"]*)"/g)].map((m) => m[1]);

    expect(hrefs.length).toBeGreaterThan(0);

    for (const href of hrefs) {
      expect(
        existsSync(path.join(appFile(href), "page.jsx")),
        `${href} is in the teacher nav but has no page.jsx`,
      ).toBe(true);
    }
  });

  it("gives every superadmin nav destination a real page", () => {
    const source = read("app", "superadmin", "layout.jsx");
    const hrefs = [...source.matchAll(/href:\s*"(\/[^"]*)"/g)].map((m) => m[1]);

    expect(hrefs.length).toBeGreaterThan(0);

    for (const href of hrefs) {
      expect(
        existsSync(path.join(appFile(href), "page.jsx")),
        `${href} is in the console nav but has no page.jsx`,
      ).toBe(true);
    }
  });
});

describe("§D.7 responsive shell mechanics", () => {
  it("drives the rail from the shared metric, not a literal", () => {
    const source = read("components", "layout", "ConsoleShell.jsx");
    expect(source).toContain("SHELL_METRICS");
    expect(source).not.toMatch(/w-\[260px\]/);
  });

  it("collapses the rail to a drawer below the rail breakpoint", () => {
    const source = read("components", "layout", "ConsoleShell.jsx");
    expect(source).toMatch(/md:hidden/);
    expect(source).toMatch(/hidden md:flex/);
  });

  it("keeps the workspace main column on the ratified width token", () => {
    const source = read("components", "layout", "WorkspaceShell.jsx");
    expect(source).toContain("max-w-topos-wide");
    expect(source).not.toMatch(/max-w-\[1400px\]/);
  });
});
