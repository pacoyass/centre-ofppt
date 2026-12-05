import { render, screen, within } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import AdminDashboardClient from "@/app/admin/AdminDashboardClient";

/**
 * `/admin` — the reduced administration panel's overview.
 *
 * This screen had **no test at all**, which is how it kept a dead control: the
 * "Manage users" link pointed at `/superadmin/users`, a route an ADMIN-only
 * account is redirected away from (`requireRole(user, ["SUPERADMIN"])` on every
 * `/superadmin/**` route). The panel's one route to its own primary task was a
 * dead end, and the brief forbids displaying controls that cannot work.
 *
 * Slice 5 rewrote the presentation (removing a hardcoded indigo, `rgba()`
 * gridlines that vanish in light mode, sub-AA degraded text, and Framer entrance
 * wrappers that shipped content at `opacity: 0` until hydration). These assertions
 * hold the behaviour and the navigation contract that must survive that.
 */

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }) =>
    React.createElement("a", { href, ...rest }, children),
}));

// Recharts measures its container; jsdom has no layout, so it is stubbed to a
// pass-through that still renders its children (the axes, the series).
vi.mock("recharts", () => {
  const Pass = ({ children }) =>
    React.createElement("div", { "data-testid": "chart" }, children);
  return {
    ResponsiveContainer: Pass,
    AreaChart: ({ children }) =>
      React.createElement("div", { "data-testid": "area-chart" }, children),
    Area: () => null,
    CartesianGrid: () => null,
    Tooltip: () => null,
    XAxis: () => null,
    YAxis: () => null,
  };
});

const user = { id: "u-1", name: "Amina Zahiri", email: "amina@test.invalid" };

const stats = (overrides = {}) => ({
  totalUsers: 148,
  activeUsers: 131,
  newUsers30d: 22,
  newUsers7d: 6,
  mfaEnabled: 74,
  mfaAdoptionRate: 50,
  failedLogins24h: 3,
  activeSessions: 19,
  emailVerified: 120,
  signupsByDay: [{ date: "2026-12-01", count: 4 }],
  recentActivity: [],
  recentUsers: [],
  ...overrides,
});

const renderDashboard = (props = {}) =>
  render(<AdminDashboardClient user={user} stats={stats()} {...props} />);

const tile = (label) =>
  screen
    .getAllByText(label)
    .map((el) => el.closest('[data-slot="stat-tile"]'))
    .find(Boolean);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("/admin — the overview renders its figures", () => {
  it("greets the signed-in administrator through the page h1", () => {
    renderDashboard();

    expect(
      screen.getByRole("heading", { level: 1, name: /Welcome, Amina Zahiri/ }),
    ).toBeDefined();
  });

  it("shows every metric from the payload, not a recomputation", () => {
    renderDashboard();

    expect(tile("Total users").textContent).toContain("148");
    expect(tile("New (30d)").textContent).toContain("22");
    expect(tile("MFA adoption").textContent).toContain("50%");
    expect(tile("Failed logins").textContent).toContain("3");
    expect(tile("Active sessions").textContent).toContain("19");
    expect(tile("Email verified").textContent).toContain("120");
  });

  it("renders a null metric as unavailable, never as zero", () => {
    renderDashboard({ stats: stats({ mfaAdoptionRate: null }) });

    const tileEl = tile("MFA adoption");
    expect(tileEl.textContent).toContain("Not available");
    expect(tileEl.textContent).not.toContain("0%");
  });

  it("lists recent users with a tone-coded role pill", () => {
    renderDashboard({
      stats: stats({
        recentUsers: [
          {
            id: "u-9",
            name: "Sara Bennani",
            email: "sara@test.invalid",
            role: "ADMIN",
            mfaEnabled: true,
            createdAt: "2026-11-20T10:00:00.000Z",
          },
        ],
      }),
    });

    const row = screen.getByText("Sara Bennani").closest("tr");
    expect(within(row).getByText("ADMIN")).toBeDefined();
    expect(within(row).getByText("On")).toBeDefined();
  });
});

describe("/admin — a failed read is never an empty dashboard", () => {
  it("explains the failure instead of showing an empty page", () => {
    render(<AdminDashboardClient user={user} stats={null} />);

    const alert = screen.getByRole("alert");
    expect(alert).toBeDefined();
    expect(
      screen.getByText("Dashboard statistics could not be loaded"),
    ).toBeDefined();
    // The failure is NOT dressed up as "nothing has happened yet".
    expect(screen.queryByText("No activity yet")).toBeNull();
    expect(screen.queryByText("No users yet.")).toBeNull();
  });

  it("shows the empty states only when the reads genuinely returned nothing", () => {
    renderDashboard();

    expect(screen.getByText("No activity yet")).toBeDefined();
    expect(screen.getByText("No users yet.")).toBeDefined();
  });
});

describe("/admin — navigation stays inside the console the account owns", () => {
  it("sends 'Manage users' to /admin/users, not to the superadmin console", () => {
    renderDashboard();

    // The regression: this href was `/superadmin/users`, which an ADMIN-only
    // account cannot enter.
    const link = screen.getByText("Manage users").closest("a");
    expect(link.getAttribute("href")).toBe("/admin/users");
    expect(link.getAttribute("href")).not.toContain("/superadmin");
  });

  it("offers no link into /superadmin at all", () => {
    renderDashboard();

    const hrefs = [...document.querySelectorAll("a")].map((a) =>
      a.getAttribute("href"),
    );
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) {
      expect(href).not.toContain("/superadmin");
    }
  });
});
