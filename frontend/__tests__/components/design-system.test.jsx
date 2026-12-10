import fs from "node:fs";
import path from "node:path";
import { render, screen } from "@testing-library/react";
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { Card } from "../../components/ui/card.jsx";
import { EmptyState } from "../../components/ui/empty-state.jsx";
import { Field } from "../../components/ui/field.jsx";
import { PageHeader } from "../../components/ui/page-header.jsx";
import {
  Skeleton,
  SkeletonRows,
  SkeletonText,
} from "../../components/ui/skeleton.jsx";
import { StatGrid, StatTile } from "../../components/ui/stat-tile.jsx";
import {
  STATUS_PILL_TONES,
  StatusPill,
} from "../../components/ui/status-pill.jsx";

vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }) =>
    React.createElement("a", { href, ...rest }, children),
}));

function readCss() {
  return fs.readFileSync(
    path.resolve(import.meta.dirname, "..", "..", "app", "globals.css"),
    "utf8",
  );
}

/**
 * The TOPOS token layer declares `:root` and `.light` blocks a second time, so
 * the LAST occurrence of each selector is the live theme block. The legacy
 * CRIMSON NOIR blocks are frozen by theme-tokens.test.js and are untouched.
 */
function lastBlock(css, selector) {
  const start = css.lastIndexOf(`${selector} {`);
  if (start === -1) return "";
  return css.slice(start, css.indexOf("}", start));
}

describe("TOPOS design tokens", () => {
  const css = readCss();

  it("registers the token layer in the Tailwind theme", () => {
    expect(css).toContain("--color-topos-canvas: var(--topos-canvas)");
    expect(css).toContain("--radius-topos-3: var(--topos-radius-3)");
    expect(css).toContain("--shadow-topos-2: var(--topos-elevation-2)");
    expect(css).toContain("--font-topos-display: var(--topos-font-display)");
    expect(css).toContain(
      "--container-topos-reading: var(--topos-width-reading)",
    );
  });

  it("defines the theme-varying tokens in the dark theme", () => {
    const root = lastBlock(css, ":root");

    expect(root).toContain("--topos-canvas: #000000");
    expect(root).toContain("--topos-surface: #1d1d1f");
    expect(root).toContain("--topos-surface-raised: #2d2d2f");
    expect(root).toContain("--topos-surface-sunken: #0a0a0a");
    expect(root).toContain("--topos-ink: #f5f5f7");
    expect(root).toContain("--topos-ink-muted: #a1a1a6");
    // Apple publishes #86868b for this step; it measures 4.18:1 on the raised
    // surface, below AA for the small meta text the step carries.
    expect(root).toContain("--topos-ink-subtle: #98989d");
    // `DESIGN.md`'s `accent`, not its `primary`: white on #2997ff is 2.4:1, the
    // failure the document's own accessibility section reports.
    expect(root).toContain("--topos-brand: #0066cc");
    expect(root).toContain("--topos-brand-strong: #2997ff");
    // The split survives the palette change: the fill is chosen for white-on-fill
    // contrast and the text tone for contrast against the surfaces.
    expect(root).toContain("--topos-brand-text: #2997ff");
    expect(root).toContain("--topos-brand-text-strong: #5ac8fa");
    expect(root).toContain("--topos-success: #30d158");
    expect(root).toContain("--topos-warning: #ffd60a");
    expect(root).toContain("--topos-danger: #ff6961");
    expect(root).toContain("--topos-info: #64d2ff");
    expect(root).toContain("--topos-line: #38383a");
    expect(root).toContain("--topos-elevation-1:");
    expect(root).toContain("--topos-elevation-4:");
    expect(root).toContain("--topos-focus-ring:");
  });

  it("defines the theme-varying tokens in the light theme", () => {
    const light = lastBlock(css, ".light");

    expect(light).toContain("--topos-canvas: #f5f5f7");
    expect(light).toContain("--topos-surface: #ffffff");
    expect(light).toContain("--topos-surface-raised: #ffffff");
    expect(light).toContain("--topos-surface-sunken: #e8e8ed");
    expect(light).toContain("--topos-ink: #1d1d1f");
    // Apple's #6e6e73 / #86868b measure 4.15:1 and 3.35:1 on the sunken surface,
    // both below the 4.5:1 the document's own accessibility section requires.
    expect(light).toContain("--topos-ink-muted: #5f5f65");
    expect(light).toContain("--topos-ink-subtle: #66666c");
    // The document's recommended darker blue for a filled button ("darken the
    // blue to ~#0052cc for 5.5:1 contrast"), with its `accent` kept for links.
    expect(light).toContain("--topos-brand: #0052cc");
    expect(light).toContain("--topos-brand-strong: #0066cc");
    expect(light).toContain("--topos-brand-text: #0066cc");
    expect(light).toContain("--topos-brand-text-strong: #0052cc");
    expect(light).toContain("--topos-success: #1b7239");
    expect(light).toContain("--topos-warning: #8a5a00");
    expect(light).toContain("--topos-danger: #c4271f");
    expect(light).toContain("--topos-info: #0a6799");
    // The document's own separator (#d2d2d7) separates by only 1.38 on the
    // #f5f5f7 canvas, fainter than the theme it replaces.
    expect(light).toContain("--topos-line: #c8c8cd");
    expect(light).toContain("--topos-elevation-1:");
    expect(light).toContain("--topos-elevation-4:");
    expect(light).toContain("--topos-focus-ring:");
  });

  it("defines exactly five radius levels, once each", () => {
    const expected = [
      // `DESIGN.md` defines `sm: 5px` and `md: 980px`; level 1 and the pill are
      // those two values, and levels 2-4 are the application's own ladder for
      // surfaces larger than a control.
      "--topos-radius-1: 5px",
      "--topos-radius-2: 8px",
      "--topos-radius-3: 12px",
      "--topos-radius-4: 16px",
      "--topos-radius-pill: 980px",
    ];

    for (const declaration of expected) {
      const matches = css.match(
        new RegExp(declaration.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"),
      );
      expect(matches).toHaveLength(1);
    }

    // No sixth radius level may creep in under the topos namespace.
    expect(css.match(/--topos-radius-[a-z0-9-]+:/g)).toHaveLength(5);
  });

  it("defines all four elevations in both themes", () => {
    for (const level of [1, 2, 3, 4]) {
      const matches = css.match(new RegExp(`--topos-elevation-${level}:`, "g"));
      expect(matches).toHaveLength(2);
    }
    expect(css.match(/--topos-elevation-[0-9]+:/g)).toHaveLength(8);
  });

  it("does not redefine any frozen CRIMSON NOIR token", () => {
    const root = lastBlock(css, ":root");
    const light = lastBlock(css, ".light");

    for (const frozen of [
      "--background:",
      "--foreground:",
      "--card:",
      "--primary:",
      "--border:",
      "--ring:",
      "--radius:",
    ]) {
      expect(root).not.toContain(frozen);
      expect(light).not.toContain(frozen);
    }
  });
});

describe("Card", () => {
  it("defaults to the surface variant", () => {
    render(React.createElement(Card, { "data-testid": "card" }));
    const card = screen.getByTestId("card");
    expect(card).toHaveAttribute("data-slot", "card");
    expect(card).toHaveAttribute("data-variant", "surface");
    expect(card.className).toContain("bg-topos-surface");
    expect(card.className).toContain("rounded-topos-3");
  });

  it("supports the raised and sunken variants", () => {
    render(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(Card, {
          "data-testid": "raised",
          variant: "raised",
        }),
        React.createElement(Card, {
          "data-testid": "sunken",
          variant: "sunken",
        }),
      ),
    );

    expect(screen.getByTestId("raised").className).toContain(
      "bg-topos-surface-raised",
    );
    expect(screen.getByTestId("sunken").className).toContain(
      "bg-topos-surface-sunken",
    );
  });

  it("falls back to the surface variant for an unknown value", () => {
    render(
      React.createElement(Card, { "data-testid": "card", variant: "glass" }),
    );
    expect(screen.getByTestId("card").className).toContain("bg-topos-surface");
  });
});

describe("StatusPill", () => {
  it("exposes six tones", () => {
    expect(STATUS_PILL_TONES).toEqual([
      "neutral",
      "brand",
      "success",
      "warning",
      "danger",
      "info",
    ]);
  });

  it("renders the requested tone and its label verbatim", () => {
    render(React.createElement(StatusPill, { tone: "success" }, "Active"));
    const pill = screen.getByText("Active");
    expect(pill).toHaveAttribute("data-tone", "success");
    expect(pill.className).toContain("rounded-topos-pill");
  });

  it("falls back to neutral for an unknown tone", () => {
    render(React.createElement(StatusPill, { tone: "chartreuse" }, "Unknown"));
    expect(screen.getByText("Unknown")).toHaveAttribute("data-tone", "neutral");
  });

  it("renders an aria-hidden dot in the tone colour", () => {
    const { container } = render(
      React.createElement(StatusPill, { tone: "success", dot: true }, "Active"),
    );
    const dot = container.querySelector('[aria-hidden="true"]');
    expect(dot).not.toBeNull();
    expect(dot.className).toContain("bg-topos-success");
  });

  it("renders no dot unless requested", () => {
    const { container } = render(
      React.createElement(StatusPill, { tone: "success" }, "Active"),
    );
    expect(container.querySelector('[aria-hidden="true"]')).toBeNull();
  });
});

describe("StatTile", () => {
  it("renders the supplied value verbatim", () => {
    render(
      React.createElement(
        StatGrid,
        { columns: 3 },
        React.createElement(StatTile, { label: "Accounts", value: 42 }),
      ),
    );
    expect(screen.getByText("Accounts")).toBeDefined();
    expect(screen.getByText("42")).toBeDefined();
  });

  it("treats zero as a real value, not as missing", () => {
    render(React.createElement(StatTile, { label: "Pending", value: 0 }));
    expect(screen.getByText("0")).toBeDefined();
    expect(screen.queryByText("Not available")).toBeNull();
  });

  it("marks a missing value explicitly instead of showing zero", () => {
    render(React.createElement(StatTile, { label: "Sessions", value: null }));
    expect(screen.getByText("Not available")).toBeDefined();
    expect(screen.queryByText("0")).toBeNull();
  });
});

describe("EmptyState", () => {
  it("renders the caller's copy and action", () => {
    render(
      React.createElement(EmptyState, {
        title: "No invitations yet",
        description: "Invitations you send will appear here.",
        action: React.createElement("button", { type: "button" }, "Invite"),
      }),
    );
    expect(screen.getByText("No invitations yet")).toBeDefined();
    expect(
      screen.getByText("Invitations you send will appear here."),
    ).toBeDefined();
    expect(screen.getByRole("button", { name: "Invite" })).toBeDefined();
  });
});

describe("Skeleton", () => {
  it("is hidden from assistive technology", () => {
    const { container } = render(React.createElement(Skeleton, null));
    const node = container.querySelector('[data-slot="skeleton"]');
    expect(node).toHaveAttribute("aria-hidden", "true");
  });

  it("renders one line per requested row", () => {
    const { container } = render(
      React.createElement(SkeletonText, { lines: 3 }),
    );
    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(
      3,
    );
  });

  it("renders rows x columns cells", () => {
    const { container } = render(
      React.createElement(SkeletonRows, { rows: 2, columns: 4 }),
    );
    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(
      8,
    );
  });
});

describe("Field", () => {
  it("links the label to the control and describes it with the hint", () => {
    render(
      React.createElement(
        Field,
        { label: "Email", hint: "We never share it." },
        React.createElement("input", { type: "email" }),
      ),
    );

    const input = screen.getByLabelText("Email");
    const describedBy = input.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy).textContent).toBe(
      "We never share it.",
    );
    expect(input).not.toHaveAttribute("aria-invalid");
  });

  it("marks the control invalid and describes it with the error", () => {
    render(
      React.createElement(
        Field,
        { label: "Email", error: "Enter a valid address." },
        React.createElement("input", { type: "email" }),
      ),
    );

    const input = screen.getByLabelText("Email");
    expect(input).toHaveAttribute("aria-invalid", "true");
    const describedBy = input.getAttribute("aria-describedby");
    expect(document.getElementById(describedBy).textContent).toBe(
      "Enter a valid address.",
    );
    expect(screen.queryByText("Enter a valid address.")).toBeDefined();
  });

  it("honours an explicit id on the control", () => {
    render(
      React.createElement(
        Field,
        { label: "Name" },
        React.createElement("input", { id: "profile-name", type: "text" }),
      ),
    );
    expect(screen.getByLabelText("Name")).toHaveAttribute("id", "profile-name");
  });

  it("marks the control required when asked", () => {
    render(
      React.createElement(
        Field,
        { label: "Name", required: true },
        React.createElement("input", { type: "text" }),
      ),
    );
    expect(screen.getByLabelText(/Name/)).toBeRequired();
  });
});

describe("PageHeader", () => {
  it("renders the title as the page heading", () => {
    render(React.createElement(PageHeader, { title: "Users" }));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Users");
  });

  it("marks the last breadcrumb as the current page", () => {
    render(
      React.createElement(PageHeader, {
        title: "Users",
        breadcrumbs: [
          { label: "Admin", href: "/admin" },
          { label: "Users", href: "/admin/users" },
        ],
      }),
    );

    const current = screen.getByText("Users", { selector: "[aria-current]" });
    expect(current).toHaveAttribute("aria-current", "page");
    expect(
      screen.getByRole("navigation", { name: "Breadcrumb" }),
    ).toBeDefined();
    expect(screen.getByRole("link", { name: "Admin" })).toHaveAttribute(
      "href",
      "/admin",
    );
  });
});
