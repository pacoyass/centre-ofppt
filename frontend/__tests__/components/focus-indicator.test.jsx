import { render, screen } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ThemeProvider } from "../../components/theme-provider";
import { ModeToggle } from "../../components/theme-toggle";
import { Button } from "../../components/ui/button";

/**
 * Windows forced-colors (High Contrast) regression guard.
 *
 * `Button` and `ModeToggle` used to signal keyboard focus with a box-shadow
 * ring alone (`focus-visible:ring-*`). Forced-colors mode drops `box-shadow`
 * entirely, so in High Contrast those two controls had **no** visible focus
 * indicator at all: a keyboard user could not tell which control was active.
 * The base `outline-none` they also carried suppressed the user-agent fallback,
 * so nothing was left.
 *
 * The fix keeps the existing ring (normal focus styling is deliberately
 * unchanged) and adds an *outline*, which forced-colors preserves and repaints
 * in a system colour.
 *
 * These assertions read the composed class list rather than a computed style
 * because jsdom does not resolve Tailwind CSS. The behavioural half -- that the
 * outline is actually painted, and repainted under forced-colors -- is verified
 * in a real browser and recorded in `task-teacher-workspace-redesign.md`.
 */

/** Utilities that make a focus ring survive Windows forced-colors mode. */
const FORCED_COLORS_SAFE_FOCUS = [
  "focus-visible:outline-2",
  "focus-visible:outline-topos-focus",
];

/**
 * An outline is only painted when the outline *style* is not `none`, so any
 * `focus-visible:outline-none` in the same class list would silently defeat the
 * utilities above. Asserted explicitly: this is the exact shape of the bug.
 */
const OUTLINE_SUPPRESSING = /focus-visible:outline-none/;

beforeEach(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});

describe("focus indicator survives Windows forced-colors", () => {
  // Every variant is checked, not just the default: the indicator lives on the
  // shared base class, so a variant that re-declared it could regress alone.
  for (const variant of [
    "default",
    "outline",
    "secondary",
    "ghost",
    "destructive",
    "link",
  ]) {
    it(`Button variant "${variant}" carries an outline focus indicator`, () => {
      render(<Button variant={variant}>Save</Button>);

      const className = screen.getByRole("button", { name: "Save" }).className;

      for (const utility of FORCED_COLORS_SAFE_FOCUS) {
        expect(className).toContain(utility);
      }
      expect(className).not.toMatch(OUTLINE_SUPPRESSING);
    });
  }

  it("Button keeps its original focus ring as well", () => {
    render(<Button>Save</Button>);

    const className = screen.getByRole("button", { name: "Save" }).className;

    expect(className).toContain("focus-visible:ring-1");
  });

  it("ModeToggle buttons carry an outline focus indicator", () => {
    render(
      React.createElement(
        ThemeProvider,
        null,
        React.createElement(ModeToggle, { variant: "inline" }),
      ),
    );

    for (const label of [
      "Switch to Light mode",
      "Switch to Dark mode",
      "Switch to System mode",
    ]) {
      const className = screen.getByLabelText(label).className;

      for (const utility of FORCED_COLORS_SAFE_FOCUS) {
        expect(className).toContain(utility);
      }
      expect(className).not.toMatch(OUTLINE_SUPPRESSING);
    }
  });

  it("ModeToggle keeps its original focus ring as well", () => {
    render(
      React.createElement(
        ThemeProvider,
        null,
        React.createElement(ModeToggle, { variant: "inline" }),
      ),
    );

    const className = screen.getByLabelText("Switch to Dark mode").className;

    expect(className).toContain("focus-visible:ring-2");
  });
});
