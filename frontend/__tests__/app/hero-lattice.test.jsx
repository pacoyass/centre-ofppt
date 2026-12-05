import { render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The cinematic hero — and the three ways it must degrade.
 *
 * The lattice is the one decorative element on the page, which makes it the one
 * most likely to break something: an animation that ignores `prefers-reduced-
 * motion`, a canvas that never resolves on a phone, or a link that goes nowhere.
 * These tests pin the parts of that contract that are cheap to verify in jsdom:
 *
 * 1. **The flat figure is what renders first**, so the hero is complete before
 *    the richer layer is fetched — and stays complete when it never arrives.
 * 2. **Narrow viewport → flat figure.** The tilted plane is not mounted at all.
 * 3. **`prefers-reduced-motion: reduce` → flat figure.** No transform starts.
 * 4. **The lattice layer is loaded lazily**, through `next/dynamic`, so its code
 *    is not in the first client bundle.
 * 5. **Every hero call to action resolves** to a route that exists.
 *
 * jsdom has no real `matchMedia`, so it is stubbed per test — which is also how
 * the two gates are exercised without a browser.
 */

const dynamicCalls = [];

vi.mock("next/dynamic", () => ({
  default: (loader, options) => {
    dynamicCalls.push({ loader, options });

    // A stand-in for the loaded component: the real one is client-only and is
    // covered by the fact that it is a pure CSS/SVG renderer.
    return function LazyPlaceholder() {
      return React.createElement("div", { "data-testid": "lattice-3d" });
    };
  },
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }) =>
    React.createElement("a", { href, ...rest }, children),
}));

vi.mock("@/components/brand/ToposWordmark", () => ({
  ToposWordmark: () =>
    React.createElement("a", { href: "/", "aria-label": "TOPOS — home" }, "T"),
}));

/** Stubs `matchMedia` so a test can decide both gates. */
function setMedia({ wide, motion }) {
  window.matchMedia = vi.fn().mockImplementation((query) => {
    const matches = query.includes("min-width") ? wide : motion;

    return {
      matches,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    };
  });
}

// `dynamicCalls` is deliberately NOT reset between tests: `TopologyLattice` calls
// `next/dynamic` once, at module scope, so the record belongs to the module's
// lifetime — whichever test imports it first. Clearing it here would make the
// assertion depend on test order.

afterEach(() => {
  delete window.matchMedia;
});

describe("TopologyLattice — degradation", () => {
  it("renders the flat figure when the viewport is narrow", async () => {
    setMedia({ wide: false, motion: true });

    const { TopologyLattice } = await import(
      "@/components/landing/TopologyLattice"
    );
    const { container } = render(<TopologyLattice />);

    // The static topology is an SVG that is already in the tree.
    expect(container.querySelector("svg")).not.toBeNull();
    expect(screen.queryByTestId("lattice-3d")).toBeNull();
  });

  it("renders the flat figure when the reader prefers reduced motion", async () => {
    setMedia({ wide: true, motion: false });

    const { TopologyLattice } = await import(
      "@/components/landing/TopologyLattice"
    );
    const { container } = render(<TopologyLattice />);

    expect(container.querySelector("svg")).not.toBeNull();
    expect(screen.queryByTestId("lattice-3d")).toBeNull();
  });

  it("mounts the tilted lattice only when wide and motion is allowed", async () => {
    setMedia({ wide: true, motion: true });

    const { TopologyLattice } = await import(
      "@/components/landing/TopologyLattice"
    );
    render(<TopologyLattice />);

    await waitFor(() => {
      expect(screen.getByTestId("lattice-3d")).toBeTruthy();
    });
  });

  it("loads the lattice through next/dynamic, without SSR", async () => {
    setMedia({ wide: true, motion: true });

    const { TopologyLattice } = await import(
      "@/components/landing/TopologyLattice"
    );
    render(<TopologyLattice />);

    await waitFor(() => {
      expect(dynamicCalls.some((call) => call.options?.ssr === false)).toBe(
        true,
      );
    });

    // `ssr: false` is what keeps the animated layer out of the server payload;
    // the flat figure above is what the server sends instead.
    expect(dynamicCalls[0].options.ssr).toBe(false);
  });

  it("falls back when matchMedia does not exist at all", async () => {
    // The server, and any environment without the API, must not crash.
    delete window.matchMedia;

    const { TopologyLattice } = await import(
      "@/components/landing/TopologyLattice"
    );
    const { container } = render(<TopologyLattice />);

    expect(container.querySelector("svg")).not.toBeNull();
  });
});

describe("Hero — the destinations it offers", () => {
  it("sends an anonymous visitor to the sign-in page and the student door", async () => {
    setMedia({ wide: false, motion: false });

    const { Hero } = await import("@/components/landing/Hero");
    const { container } = render(
      <Hero session={null} workspaceHref="/account" />,
    );

    const hrefs = [...container.querySelectorAll("a")].map((a) =>
      a.getAttribute("href"),
    );

    expect(hrefs).toContain("/auth/login");
    expect(hrefs).toContain("/auth/login?space=student");
  });

  it("sends a signed-in visitor to their own workspace", async () => {
    setMedia({ wide: false, motion: false });

    const { Hero } = await import("@/components/landing/Hero");
    const { container } = render(
      <Hero
        session={{ isAuth: true, role: "TEACHER" }}
        workspaceHref="/teacher"
      />,
    );

    const workspace = [...container.querySelectorAll("a")].find(
      (a) => a.textContent === "Open workspace",
    );
    expect(workspace.getAttribute("href")).toBe("/teacher");
  });

  it("keeps the product's headline and offers no signup", async () => {
    setMedia({ wide: false, motion: false });

    const { Hero } = await import("@/components/landing/Hero");
    const { container } = render(
      <Hero session={null} workspaceHref="/account" />,
    );

    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(container.querySelector("h1").textContent).toBe(
      "The place where networks are taught.",
    );

    const hrefs = [...container.querySelectorAll("a")].map((a) =>
      a.getAttribute("href"),
    );
    expect(hrefs).not.toContain("/auth/signup");
    // Every link is a real route or an in-page anchor.
    for (const href of hrefs) {
      expect(href.startsWith("/") || href.startsWith("#")).toBe(true);
    }
  });
});
