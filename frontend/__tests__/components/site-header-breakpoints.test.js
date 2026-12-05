import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The public `SiteHeader` breakpoint contract.
 *
 * A measured defect: between 768px and 1023px the header had to hold the
 * wordmark, four `whitespace-nowrap` section links and two `min-h-10` auth doors
 * on one row **with no menu fallback**, because the nav and the doors were `md`
 * while the menu toggle was `md:hidden`. It did not fit —
 * `documentElement.scrollWidth` measured 843px against a 753px content box at
 * 768px, a 90px horizontal overflow — so the page scrolled sideways and the doors
 * sat off-screen.
 *
 * The fix moved all four controls to `lg` together. This file pins the
 * **relationship** between them, because the failure mode is precisely one of them
 * drifting back: the rail and its fallback must switch at the same breakpoint, or
 * the bar is either unreachable (no menu) or overflowing (rail too early).
 *
 * This reads source, like `shell-conformance.test.js` §D.7 does, because jsdom
 * resolves no Tailwind media queries. The real proof is the measured overflow in a
 * browser, recorded in the slice document — this is the guard that keeps it fixed.
 */

const RAW_SOURCE = readFileSync(
  path.join(process.cwd(), "components", "landing", "SiteHeader.jsx"),
  "utf8",
);

/**
 * Comments stripped before any "must not contain" assertion. The file's own
 * docstring explains this fix and therefore *names* `md:hidden`; a naive match
 * would fail on the prose that documents the rule rather than on a violation of
 * it. Only real code is searched.
 */
const SOURCE = RAW_SOURCE.replace(/\/\*[\s\S]*?\*\//g, "").replace(
  /^\s*\/\/.*$/gm,
  "",
);

/** The `className` string of the element carrying a given marker. */
function classListContaining(marker) {
  const match = SOURCE.match(
    new RegExp(
      `className=(?:"([^"]*${marker}[^"]*)"|{[^}]*"([^"]*${marker}[^"]*)")`,
    ),
  );
  return match?.[1] ?? match?.[2] ?? null;
}

describe("SiteHeader — the rail and its fallback collapse together", () => {
  it("shows the section nav only at lg", () => {
    expect(SOURCE).toContain("hidden items-center gap-6 lg:flex");
    expect(SOURCE).not.toContain("hidden items-center gap-6 md:flex");
  });

  it("shows the auth doors only at lg", () => {
    expect(SOURCE).toContain("hidden items-center gap-2 lg:flex");
    expect(SOURCE).not.toContain("hidden items-center gap-2 md:flex");
  });

  it("keeps the menu toggle visible until lg", () => {
    const toggle = classListContaining("lg:hidden");
    expect(toggle).not.toBeNull();
    // The toggle and the mobile panel must both survive up to the rail.
    expect(SOURCE).toContain("py-3 lg:hidden");
    expect(SOURCE).not.toMatch(/md:hidden/);
  });

  it("leaves no `md`-gated control in the bar", () => {
    // Any remaining `md:` on these controls would re-create the 768px gap where
    // the rail shows but the bar cannot hold it.
    expect(SOURCE).not.toMatch(/md:flex/);
  });

  it("keeps the legal links a step further out at xl", () => {
    expect(SOURCE).toContain("hidden items-center gap-5 xl:flex");
    expect(SOURCE).not.toMatch(/lg:flex[^"]*"[^>]*>\s*\{LEGAL\.map/);
  });
});
