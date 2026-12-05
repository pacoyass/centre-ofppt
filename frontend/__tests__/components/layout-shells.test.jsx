import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Mutable so a single test can drive the shell onto a nested route. */
const nav = vi.hoisted(() => ({ pathname: "/teacher/security" }));

vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
}));

vi.mock("@/actions/auth", () => ({ logout: vi.fn() }));

vi.mock("@/components/notifications/NotificationBell", () => ({
  NotificationBell: () => <span data-testid="notification-bell" />,
}));

/**
 * UI Phase 2.0 moved the theme control into the shell topbars; UI Phase 2.1
 * keeps the page overlay for the routes that have no shell. The mock exposes
 * the placement so a test can tell the two apart instead of only asserting
 * presence.
 */
vi.mock("@/components/theme-toggle", () => ({
  ModeToggle: ({ variant }) => (
    <span data-testid="mode-toggle" data-variant={variant} />
  ),
}));

import ConsoleShell from "@/components/layout/ConsoleShell";
import { FloatingThemeToggle } from "@/components/layout/FloatingThemeToggle";
import WorkspaceShell from "@/components/layout/WorkspaceShell";
import { WorkspaceSwitcher } from "@/components/layout/WorkspaceSwitcher";

const USER = { name: "Terry Teacher", email: "teacher@test.invalid" };

const NAV = [
  {
    group: "Teaching",
    items: [
      { label: "Dashboard", href: "/teacher" },
      { label: "Classes", href: "/teacher/classes" },
      { label: "Security", href: "/teacher/security" },
    ],
  },
];

const CONSOLE_NAV = [
  {
    group: "Access Control",
    items: [
      { label: "Dashboard", href: "/superadmin" },
      { label: "Users", href: "/superadmin/users" },
    ],
  },
];

const TWO_WORKSPACES = [
  { id: "console", label: "Admin console", href: "/superadmin" },
  { id: "teacher", label: "Teacher area", href: "/teacher" },
];

beforeEach(() => {
  vi.clearAllMocks();
  nav.pathname = "/teacher/security";
});

describe("console shell", () => {
  it("renders the admin rail and header", () => {
    const { container } = render(
      <ConsoleShell navItems={NAV} user={USER} title="Admin Console">
        <p>content</p>
      </ConsoleShell>,
    );

    expect(container.querySelector("aside")).not.toBeNull();
    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.getByText("Admin Console")).toBeInTheDocument();
  });

  it("hides the switcher from single-workspace accounts", () => {
    render(
      <ConsoleShell navItems={NAV} user={USER} title="Admin Console">
        <p>content</p>
      </ConsoleShell>,
    );

    expect(screen.queryByText("Switch workspace")).toBeNull();
  });

  it("keeps the current destination marked on a nested route", () => {
    nav.pathname = "/superadmin/users/42";

    render(
      <ConsoleShell navItems={CONSOLE_NAV} user={USER} title="Admin Console">
        <p>content</p>
      </ConsoleShell>,
    );

    const rail = screen.getAllByRole("navigation")[0];
    expect(within(rail).getByRole("link", { name: "Users" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      within(rail).getByRole("link", { name: "Dashboard" }),
    ).not.toHaveAttribute("aria-current");
  });

  it("renders the theme control inside the console topbar", () => {
    render(
      <ConsoleShell navItems={NAV} user={USER} title="Admin Console">
        <p>content</p>
      </ConsoleShell>,
    );

    const toggle = within(screen.getByRole("banner")).getByTestId(
      "mode-toggle",
    );
    expect(toggle).toBeInTheDocument();
    // Inline, not the page overlay: the shell topbar owns it.
    expect(toggle).toHaveAttribute("data-variant", "inline");
  });
});

describe("teaching / trainee shell", () => {
  it("has no sidebar at all", () => {
    const { container } = render(
      <WorkspaceShell navItems={NAV} user={USER} title="Teacher Area">
        <p>content</p>
      </WorkspaceShell>,
    );

    expect(container.querySelector("aside")).toBeNull();
    expect(screen.getByRole("banner")).toBeInTheDocument();
  });

  it("marks the active route for assistive technology", () => {
    render(
      <WorkspaceShell navItems={NAV} user={USER} title="Teacher Area">
        <p>content</p>
      </WorkspaceShell>,
    );

    const active = screen.getByRole("link", { name: "Security" });
    expect(active).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Dashboard" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("keeps the parent destination current on a nested route", () => {
    nav.pathname = "/teacher/classes/42/edit";

    render(
      <WorkspaceShell navItems={NAV} user={USER} title="Teacher Area">
        <p>content</p>
      </WorkspaceShell>,
    );

    const bar = screen.getAllByRole("navigation", { name: "Primary" })[0];
    expect(within(bar).getByRole("link", { name: "Classes" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      within(bar).getByRole("link", { name: "Dashboard" }),
    ).not.toHaveAttribute("aria-current");
    expect(
      within(bar).getByRole("link", { name: "Security" }),
    ).not.toHaveAttribute("aria-current");
  });

  it("does not mark a destination on a similarly prefixed route", () => {
    nav.pathname = "/teacher/classes-archive";

    render(
      <WorkspaceShell navItems={NAV} user={USER} title="Teacher Area">
        <p>content</p>
      </WorkspaceShell>,
    );

    const bar = screen.getAllByRole("navigation", { name: "Primary" })[0];
    expect(
      within(bar).getByRole("link", { name: "Classes" }),
    ).not.toHaveAttribute("aria-current");
  });

  it("opens and closes the mobile navigation panel", () => {
    render(
      <WorkspaceShell navItems={NAV} user={USER} title="Teacher Area">
        <p>content</p>
      </WorkspaceShell>,
    );

    const toggle = screen.getByRole("button", { name: "Open navigation" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(toggle);

    expect(
      screen.getByRole("button", { name: "Close navigation" }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById("workspace-mobile-nav")).not.toBeNull();
  });

  it("renders only the links it is given", () => {
    render(
      <WorkspaceShell navItems={NAV} user={USER} title="Teacher Area">
        <p>content</p>
      </WorkspaceShell>,
    );

    const primary = screen.getAllByRole("navigation", { name: "Primary" })[0];
    const hrefs = within(primary)
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"));

    expect(hrefs).toEqual([
      "/teacher",
      "/teacher/classes",
      "/teacher/security",
    ]);
    expect(hrefs.some((href) => href.startsWith("/admin"))).toBe(false);
    expect(hrefs.some((href) => href.startsWith("/superadmin"))).toBe(false);
  });

  it("renders the theme control inside the workspace topbar", () => {
    render(
      <WorkspaceShell navItems={NAV} user={USER} title="Teacher Area">
        <p>content</p>
      </WorkspaceShell>,
    );

    const toggle = within(screen.getByRole("banner")).getByTestId(
      "mode-toggle",
    );
    expect(toggle).toBeInTheDocument();
    // Inline, not the page overlay: the shell topbar owns it.
    expect(toggle).toHaveAttribute("data-variant", "inline");
  });
});

describe("workspace switcher", () => {
  it("renders nothing for a single workspace", () => {
    const { container } = render(
      <WorkspaceSwitcher workspaces={[TWO_WORKSPACES[1]]} current="teacher" />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("links to the other workspace without touching permissions", () => {
    render(<WorkspaceSwitcher workspaces={TWO_WORKSPACES} current="teacher" />);

    const link = screen.getByRole("link", { name: "Admin console" });
    expect(link).toHaveAttribute("href", "/superadmin");
    expect(screen.queryByRole("link", { name: "Teacher area" })).toBeNull();
  });

  /**
   * The console rail variant is a disclosure, not a list.
   *
   * `app/superadmin/layout.jsx` passes `variant="rail"`, and that variant mounts
   * its menu on `open`. Two consequences worth pinning, because the console has
   * no teacher entry in its `NAV` and the switcher is therefore the *only* way a
   * multi-role account reaches `/teacher` from the console:
   *
   * 1. the destination is deliberately not on the page until the button is
   *    pressed, so nothing scanning the rail for links can see it; and
   * 2. pressing the button does reveal it, with the real href — the path is
   *    reachable, just disclosed.
   *
   * This is the unit-level counterpart of the Playwright check in
   * `e2e/journeys/06-teacher-area.spec.js`.
   *
   * The entries carry an explicit `role="menuitem"`, which **overrides** the
   * implicit link role — so they are reachable as menu items, never as links.
   * That is why the query below does not look for a link.
   */
  it("keeps the rail destinations behind the disclosure until it is opened", () => {
    render(
      <WorkspaceSwitcher
        workspaces={TWO_WORKSPACES}
        current="console"
        variant="rail"
      />,
    );

    // Closed: the button exists, the destination does not.
    const trigger = screen.getByRole("button", { name: "Switch workspace" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("menuitem", { name: "Teacher area" })).toBeNull();

    fireEvent.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const item = screen.getByRole("menuitem", { name: "Teacher area" });
    expect(item).toHaveAttribute("href", "/teacher");
    // The workspace the visitor is already in is never offered as a destination.
    expect(
      screen.queryByRole("menuitem", { name: "Admin console" }),
    ).toBeNull();
  });
});

/**
 * UI Phase 2.1: the overlay theme control survives only where there is no
 * shell. One control per route — never the topbar one and the overlay on the
 * same page.
 */
describe("theme control placement", () => {
  const SHELL_ROUTES = [
    "/superadmin",
    "/admin/users",
    "/teacher/classes/42",
    "/account/preferences",
  ];

  const SHELL_LESS_ROUTES = [
    "/",
    "/auth/login",
    "/auth/student",
    "/privacy",
    "/threat-model",
    "/appeal",
  ];

  it("renders no overlay inside a shell route", () => {
    for (const pathname of SHELL_ROUTES) {
      nav.pathname = pathname;
      const { container, unmount } = render(<FloatingThemeToggle />);

      expect(
        container.querySelector('[data-testid="mode-toggle"]'),
        `overlay rendered on shell route ${pathname}`,
      ).toBeNull();
      unmount();
    }
  });

  it("renders the overlay on every shell-less route", () => {
    for (const pathname of SHELL_LESS_ROUTES) {
      nav.pathname = pathname;
      const { container, unmount } = render(<FloatingThemeToggle />);

      expect(
        container.querySelector('[data-testid="mode-toggle"]'),
        `overlay missing on ${pathname}`,
      ).not.toBeNull();
      unmount();
    }
  });

  it("asks for the floating placement, not the inline one", () => {
    nav.pathname = "/auth/login";
    render(<FloatingThemeToggle />);

    expect(screen.getByTestId("mode-toggle")).toHaveAttribute(
      "data-variant",
      "floating",
    );
  });
});

/**
 * UI Phase 2.1: at the 64px rail the seal is the only thing the rail header
 * can hold, so the expand control moves into the topbar. The affordance has to
 * survive the move — a rail that cannot be expanded again is a trap.
 */
describe("collapsed console rail", () => {
  it("moves the expand control into the topbar", () => {
    render(
      <ConsoleShell navItems={CONSOLE_NAV} user={USER} title="Admin Console">
        <p>content</p>
      </ConsoleShell>,
    );

    // Expanded: the rail header offers collapse, the topbar offers no expand.
    expect(
      screen.getByRole("button", { name: "Collapse navigation" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Expand navigation" }),
    ).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Collapse navigation" }),
    );

    const expand = screen.getByRole("button", { name: "Expand navigation" });
    expect(expand).toBeInTheDocument();
    // It lives in the topbar, so it is reachable when the rail is at 64px.
    expect(
      within(screen.getByRole("banner")).getByRole("button", {
        name: "Expand navigation",
      }),
    ).toBe(expand);
    expect(
      screen.queryByRole("button", { name: "Collapse navigation" }),
    ).toBeNull();

    fireEvent.click(expand);
    expect(
      screen.getByRole("button", { name: "Collapse navigation" }),
    ).toBeInTheDocument();
  });

  it("keeps every destination reachable and labelled when collapsed", () => {
    render(
      <ConsoleShell navItems={CONSOLE_NAV} user={USER} title="Admin Console">
        <p>content</p>
      </ConsoleShell>,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Collapse navigation" }),
    );

    const rail = screen.getByRole("navigation", { name: "Main" });
    const links = within(rail).getAllByRole("link");

    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/superadmin",
      "/superadmin/users",
    ]);
    // The label is hidden visually, so the accessible name has to come from
    // somewhere — the title attribute is what keeps the icon-only rail usable.
    expect(links[1]).toHaveAttribute("title", "Users");
  });
});
