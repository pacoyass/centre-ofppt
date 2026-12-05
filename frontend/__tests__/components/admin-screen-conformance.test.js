import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Slice 5 — conformance gate for the Admin console.
 *
 * `__tests__/components/screen-conformance.test.js` already holds the Superadmin
 * screens to this shape, but **nothing covered `app/admin/**`**, which is exactly
 * how that console kept the defects slice 5 fixed: a hardcoded indigo, `rgba()`
 * chart colours that vanish in light mode, sub-AA degraded text, a content
 * wrapper that shipped at `opacity: 0` until hydration, and a control pointing at
 * a console the account cannot enter.
 *
 * Source-level assertions, like the existing gate: they pin the *shape* so a later
 * edit cannot quietly reintroduce what was removed. Behaviour is covered by
 * `__tests__/app/admin-dashboard.test.jsx`.
 */

const root = process.cwd();
const read = (p) => readFileSync(path.join(root, p), "utf8");
const strip = (s) =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const ADMIN_SCREENS = [
  "app/admin/AdminDashboardClient.jsx",
  "app/admin/users/page.jsx",
  "app/admin/roles/page.jsx",
  "app/admin/profile/page.jsx",
  "app/admin/preferences/page.jsx",
];

const SHELL = "components/layout/ConsoleShell.jsx";

describe.each(ADMIN_SCREENS)("Admin console conformance — %s", (file) => {
  const source = read(file);
  const code = strip(source);

  it("renders no hand-rolled table markup", () => {
    expect(code).not.toMatch(/<table[\s>]/);
    expect(code).not.toMatch(/<thead[\s>]/);
    expect(code).not.toMatch(/<tbody[\s>]/);
    expect(code).not.toMatch(/<th[\s>]/);
    expect(code).not.toMatch(/<td[\s>]/);
  });

  it("carries no elevation", () => {
    expect(code).not.toMatch(/shadow-(sm|md|lg|xl|2xl|inner)\b/);
  });

  it("uses no hardcoded colours", () => {
    // The chart was the only place in the tree with colour literals.
    expect(code).not.toMatch(/#[0-9a-fA-F]{6}\b/);
    expect(code).not.toMatch(/rgba\(/);
    expect(code).not.toMatch(/\[#/);
  });

  it("never degrades an already-muted ink with an opacity step", () => {
    // `text-muted-foreground/20` … `/70` made labels and timestamps effectively
    // invisible, and failed AA well before that.
    expect(code).not.toMatch(/muted-foreground\/\d+/);
  });

  it("uses the AA-checked danger token for error text", () => {
    // `--destructive` is 3.27:1 on surface; `--topos-danger` is 4.88:1.
    expect(code).not.toMatch(/text-destructive/);
    expect(code).not.toMatch(/border-destructive\//);
    expect(code).not.toMatch(/bg-destructive\//);
  });

  it("leaves no entrance-animation wrapper that hides server-rendered content", () => {
    // Framer renders `initial` as inline `opacity: 0`, so a `motion.div` around
    // real content ships invisible until hydration.
    expect(source).not.toContain("framer-motion");
    expect(code).not.toMatch(/<motion\./);
  });

  it("uses the ratified width token instead of a pixel cap", () => {
    expect(code).not.toMatch(/max-w-\[\d+px\]/);
  });
});

describe("Admin console — every page owns its h1 through PageHeader", () => {
  // users, roles, profile and preferences each hand-rolled an <h1> inside a
  // bespoke header before slice 5; the dashboard's lived in a motion wrapper.
  for (const file of ADMIN_SCREENS) {
    it(`${file} renders PageHeader and no raw <h1>`, () => {
      const code = strip(read(file));
      expect(code).toContain("<PageHeader");
      expect(code).not.toMatch(/<h1[\s>]/);
    });
  }
});

describe("Admin console — the dashboard cannot link out of its own console", () => {
  const code = strip(read("app/admin/AdminDashboardClient.jsx"));

  it("sends 'Manage users' to /admin/users", () => {
    // It pointed at `/superadmin/users`: an ADMIN-only account is redirected away
    // from every `/superadmin/**` route by `requireRole(user, ["SUPERADMIN"])`,
    // so the panel's one route to its own primary task was a dead end.
    expect(code).toContain('href="/admin/users"');
    expect(code).not.toMatch(/href="\/superadmin/);
  });

  it("puts a failed read in an alert, not an empty-state shape", () => {
    expect(code).toContain("<AlertPanel");
    expect(code).toContain("<EmptyState");
    // The alert is the `!stats` branch; the empty states belong to the panels.
    expect(code).toMatch(/if \(!stats\)/);
  });
});

describe("Admin console — the shared shell keeps its accessibility contract", () => {
  const source = read(SHELL);
  const code = strip(source);

  it("gives every icon-only control an accessible name", () => {
    // The drawer's close button had none at all: a bare chevron with no label.
    expect(code).toContain('aria-label="Close navigation"');
    expect(code).toContain('aria-label="Open navigation"');
    expect(code).toContain('aria-label="Collapse navigation"');
    expect(code).toContain('aria-label="Expand navigation"');
  });

  it("never degrades an already-muted ink with an opacity step", () => {
    expect(code).not.toMatch(/muted-foreground\/\d+/);
  });

  it("keeps the §D.7 breakpoint contract the shell-conformance gate pins", () => {
    expect(source).toMatch(/md:hidden/);
    expect(source).toMatch(/hidden md:flex/);
  });
});
