import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SHELL_METRICS } from "@/lib/shell-metrics";

/**
 * Semantic colour layer + geometry guard.
 *
 * This file used to freeze the CRIMSON NOIR dark block so UI Phase 1 could not
 * drift into it by accident. It was then re-pointed at Ink & Bone, and on
 * 2026-12-10 at the Apple palette in `DESIGN.md`, which is what lets every
 * component already written against `bg-card` / `text-foreground` /
 * `border-border` follow a palette change without being edited.
 *
 * The guard is still doing its job — it pins the current values, so an
 * unattended edit to the palette fails here instead of shipping. It pins
 * *values*, not thresholds: it says "the palette did not drift", while
 * `components/contrast.test.js` says "the palette is readable". Both have to
 * pass, and re-pointing this file at a new palette is only legitimate together
 * with that one staying green.
 */
function readCss() {
  return fs.readFileSync(
    path.resolve(import.meta.dirname, "..", "..", "app", "globals.css"),
    "utf8",
  );
}

function block(css, selector) {
  const start = css.indexOf(`${selector} {`);
  if (start === -1) return "";
  return css.slice(start, css.indexOf("}", start));
}

describe("semantic colour layer", () => {
  it("keeps the dark variant selector", () => {
    expect(readCss()).toContain("@custom-variant dark (&:is(.dark *));");
  });

  it("pins the Apple dark tokens", () => {
    const root = block(readCss(), ":root");

    expect(root).toContain("--background: 0 0% 0%"); // #000000 canvas
    expect(root).toContain("--foreground: 240 11.1% 96.5%"); // #f5f5f7 ink
    expect(root).toContain("--card: 240 3.3% 11.8%"); // #1d1d1f surface
    // DESIGN.md's `accent`, not its `primary`: white on #2997ff measures 2.4:1,
    // which the document's own accessibility section flags. #0066cc is 5.57:1.
    expect(root).toContain("--primary: 210 100% 40%"); // #0066cc accent
    expect(root).toContain("--border: 240 1.8% 22.4%"); // #38383a line
    expect(root).toContain("--ring: 209 100% 58%"); // #2997ff primary
    expect(root).toContain("--primary-rgb: 0 102 204");
    expect(root).toContain("--radius: 0.5rem");
  });

  it("pins the Apple light tokens", () => {
    const light = block(readCss(), ".light");

    expect(light).toContain("--background: 240 11.1% 96.5%"); // #f5f5f7 canvas
    expect(light).toContain("--foreground: 240 3.3% 11.8%"); // #1d1d1f ink
    expect(light).toContain("--primary: 210 100% 40%"); // #0066cc accent
    expect(light).toContain("--border: 240 4.8% 79.4%"); // #c8c8cd line
    expect(light).toContain("--primary-rgb: 0 102 204");
  });

  it("has left the CRIMSON NOIR red behind in both themes", () => {
    const css = readCss();

    expect(block(css, ":root")).not.toContain("0 85%");
    expect(block(css, ".light")).not.toContain("0 85%");
    expect(css).not.toContain("--primary-rgb: 229 38 38");
    expect(css).not.toContain("--primary-rgb: 196 30 30");
  });

  it("has left the Ink & Bone oxblood behind in both themes", () => {
    // The palette this replaced. Pinned as an absence so a partial revert cannot
    // land: the earlier guard only knew about the CRIMSON NOIR red.
    const css = readCss();

    expect(css).not.toContain("--primary-rgb: 176 67 47");
    expect(css).not.toContain("--primary-rgb: 150 48 47");
    expect(css).not.toContain("--topos-brand: #b0432f");
    expect(css).not.toContain("--topos-brand: #96302f");
  });

  it("keeps the `color-scheme` hint on both themes", () => {
    const css = readCss();

    expect(block(css, ":root")).toContain("color-scheme: dark");
    expect(block(css, ".light")).toContain("color-scheme: light");
  });

  it("maps every radius utility onto the approved scale", () => {
    const css = readCss();

    expect(css).toContain("--radius-sm: var(--topos-radius-1)");
    expect(css).toContain("--radius-md: var(--topos-radius-2)");
    expect(css).toContain("--radius-lg: var(--topos-radius-3)");
    expect(css).toContain("--radius-xl: var(--topos-radius-3)");
    expect(css).toContain("--radius-2xl: var(--topos-radius-4)");
    expect(css).toContain("--radius-3xl: var(--topos-radius-4)");
    // The old derivation is what let radii drift off the scale.
    expect(css).not.toContain("--radius-md: calc(var(--radius) + 2px)");
  });
});

/**
 * UI Phase 2.1. Phase 0 reserved three shell metrics for the phase that unified
 * the shells, and the shells now consume them. Framer Motion cannot tween
 * between two `var()` strings, so `lib/shell-metrics.js` mirrors the two rail
 * widths as numbers — this guard is what stops the mirror drifting from the
 * tokens the stylesheet actually declares.
 */
describe("shell metrics", () => {
  const css = readCss();

  function tokenRem(name) {
    const match = css.match(new RegExp(`${name}:\\s*([\\d.]+)rem;`));
    return match ? Number.parseFloat(match[1]) : Number.NaN;
  }

  /** 1rem is 16px in this codebase (no root font-size override). */
  const toPx = (rem) => rem * 16;

  it("declares the reserved shell metrics", () => {
    expect(tokenRem("--topos-rail-width")).toBe(4);
    expect(tokenRem("--topos-nav-width")).toBe(15.5);
    expect(tokenRem("--topos-topbar-height")).toBe(3.5);
  });

  it("keeps the JS mirror equal to the reserved tokens", () => {
    expect(SHELL_METRICS.railCollapsed).toBe(
      toPx(tokenRem("--topos-rail-width")),
    );
    expect(SHELL_METRICS.navExpanded).toBe(toPx(tokenRem("--topos-nav-width")));
  });

  it("keeps the reserved metrics wired into the shells", () => {
    const read = (...parts) =>
      fs.readFileSync(
        path.resolve(import.meta.dirname, "..", "..", ...parts),
        "utf8",
      );

    const ConsoleShell = read("components", "layout", "ConsoleShell.jsx");
    const workspaceShell = read("components", "layout", "WorkspaceShell.jsx");

    // Without these the tokens are declared and unused, which is what Phase 0
    // left behind and what this phase was meant to finish.
    expect(ConsoleShell).toContain("var(--topos-nav-width)");
    expect(ConsoleShell).toContain("var(--topos-rail-width)");
    expect(ConsoleShell).toContain("var(--topos-topbar-height)");
    expect(workspaceShell).toContain("var(--topos-topbar-height)");

    // The legacy numbers must not survive alongside the tokens.
    expect(ConsoleShell).not.toMatch(/marginLeft/);
    expect(ConsoleShell).not.toContain("h-14");
  });
});
