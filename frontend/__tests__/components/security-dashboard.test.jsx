import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import SecurityDashboardClient from "@/components/dashboard/SecurityDashboardClient";

/**
 * `SecurityDashboardClient` — the shared security surface behind `/account`,
 * `/admin`, `/teacher` and `/superadmin`.
 *
 * It had **no test of its own**: the one suite that touched it, `teacher-security
 * .test.jsx`, mocks the module out. Slice 4 rewrote its presentation (dropping the
 * landing-page chrome recorded as BLOCKED in `app/superadmin/security/page.jsx`),
 * so this file exists to hold the behaviour that must survive that rewrite.
 *
 * The load-bearing rule is A-1-i, stated in the component itself: **a failed fetch
 * must never be rendered as a successful empty state.** A teacher who cannot load
 * their passkeys must not be told they have none.
 */

// Child components each own an action and a dialog; none is under test here.
vi.mock("@/components/dashboard/AddPasskeyButton", () => ({
  AddPasskeyButton: () => <button type="button">Add passkey</button>,
}));
vi.mock("@/components/dashboard/DeletePasskeyButton", () => ({
  DeletePasskeyButton: () => <button type="button">Delete passkey</button>,
}));
vi.mock("@/components/dashboard/MfaSettingsCard", () => ({
  MfaSettingsCard: ({ mfaEnabled }) => (
    <div data-testid="mfa-card">{mfaEnabled ? "on" : "off"}</div>
  ),
}));
vi.mock("@/components/dashboard/PushNotificationsCard", () => ({
  PushNotificationsCard: () => <div data-testid="push-card" />,
}));
vi.mock("@/components/dashboard/RevokeButton", () => ({
  RevokeButton: ({ deviceId }) => (
    <button type="button">{`Revoke ${deviceId}`}</button>
  ),
}));

const user = {
  id: "user-1",
  name: "Terry Teacher",
  email: "teacher@test.invalid",
  mfaEnabled: true,
  roles: ["TEACHER"],
};

const session = (overrides = {}) => ({
  id: "sess-1",
  userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
  lastIp: "10.0.0.4",
  lastLoginAt: "2026-11-30T10:00:00.000Z",
  isCurrent: true,
  ...overrides,
});

const passkey = (overrides = {}) => ({
  id: "pk-1",
  name: "YubiKey 5",
  createdAt: "2026-11-20T10:00:00.000Z",
  ...overrides,
});

const log = (overrides = {}) => ({
  id: "log-1",
  type: "new_login",
  action: "New sign-in",
  ipAddress: "10.0.0.4",
  createdAt: "2026-11-30T10:00:00.000Z",
  ...overrides,
});

function renderDashboard(props = {}) {
  return render(
    <SecurityDashboardClient
      user={user}
      logs={[]}
      sessions={[]}
      passkeys={[]}
      {...props}
    />,
  );
}

/**
 * The tile carrying a given label. A label such as "Active sessions" also names
 * the section heading below it, so this searches every match for the one that
 * actually sits inside a stat tile rather than assuming there is only one.
 */
const tile = (label) =>
  screen
    .getAllByText(label)
    .map((el) => el.closest('[data-slot="stat-tile"]'))
    .find(Boolean);

describe("security dashboard — identity and counts", () => {
  it("names the account and shows it in the summary", () => {
    renderDashboard({ roles: ["TEACHER"] });

    expect(
      screen.getByRole("heading", { level: 1, name: "Security" }),
    ).toBeDefined();
    expect(screen.getByText("Terry Teacher")).toBeDefined();
    expect(screen.getByText("teacher@test.invalid")).toBeDefined();
    expect(screen.getByText("TEACHER")).toBeDefined();
  });

  it("counts sessions and passkeys from props, not from a recomputation", () => {
    renderDashboard({
      sessions: [session(), session({ id: "sess-2" })],
      passkeys: [passkey()],
    });

    expect(tile("Active sessions").textContent).toContain("2");
    expect(tile("Passkeys").textContent).toContain("1");
  });

  it("scores MFA and passkeys together, and says what the score means", () => {
    renderDashboard({ passkeys: [passkey()] });

    // 30 base + 40 for MFA + 30 for a passkey.
    expect(tile("Security score").textContent).toContain("100%");
    expect(screen.getByText(/self-check over two facts/i)).toBeDefined();
  });

  it("scores 30 when neither MFA nor a passkey is present", () => {
    renderDashboard({ user: { ...user, mfaEnabled: false } });

    expect(tile("Security score").textContent).toContain("30%");
  });
});

describe("security dashboard — a failed fetch is never an empty state", () => {
  it("reports unavailable passkeys instead of claiming there are none", () => {
    renderDashboard({ errors: { passkeys: true } });

    // The warning panel and the score tile's hint both carry this wording.
    expect(
      screen.getAllByText(/Passkeys could not be loaded/i).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText("No passkeys registered yet.")).toBeNull();
  });

  it("reports unavailable sessions instead of claiming there are none", () => {
    renderDashboard({ errors: { sessions: true } });

    expect(
      screen.getByText(/Active sessions could not be loaded/i),
    ).toBeDefined();
    expect(screen.queryByText("No active sessions reported.")).toBeNull();
  });

  it("reports unavailable events instead of claiming there are none", () => {
    renderDashboard({ errors: { logs: true } });

    expect(
      screen.getByText(/Recent events could not be loaded/i),
    ).toBeDefined();
    expect(screen.queryByText("No recent activity recorded.")).toBeNull();
  });

  it("withholds the security score when passkeys could not be loaded", () => {
    renderDashboard({ errors: { passkeys: true } });

    // A missing passkey list must not be scored as "no passkeys registered".
    const score = tile("Security score");
    expect(score.textContent).not.toContain("30%");
    expect(score.textContent).toContain("—");
  });

  it("shows the empty states only when the reads succeeded", () => {
    renderDashboard();

    expect(screen.getByText("No passkeys registered yet.")).toBeDefined();
    expect(screen.getByText("No active sessions reported.")).toBeDefined();
    expect(screen.getByText("No recent activity recorded.")).toBeDefined();
  });
});

describe("security dashboard — the lists", () => {
  it("labels the current device and offers a revoke control per session", () => {
    renderDashboard({
      sessions: [session(), session({ id: "sess-2", isCurrent: false })],
    });

    expect(screen.getAllByText("Windows PC")).toHaveLength(2);
    expect(screen.getByText("This device")).toBeDefined();
    expect(screen.getByText("Revoke sess-1")).toBeDefined();
    expect(screen.getByText("Revoke sess-2")).toBeDefined();
  });

  it("renders a passkey with its name and an add control", () => {
    renderDashboard({ passkeys: [passkey()] });

    expect(screen.getByText("YubiKey 5")).toBeDefined();
    expect(screen.getByText("Add passkey")).toBeDefined();
  });

  it("renders each event with its action and address", () => {
    renderDashboard({ logs: [log()] });

    expect(screen.getByText("New sign-in")).toBeDefined();
    expect(screen.getByText("10.0.0.4")).toBeDefined();
  });

  it("falls back to a dash rather than printing an empty address", () => {
    renderDashboard({ logs: [log({ ipAddress: null })] });

    const list = screen.getByRole("list");
    expect(within(list).getByText("—")).toBeDefined();
  });

  it("renders nothing when there is no user", () => {
    const { container } = renderDashboard({ user: null });

    expect(container).toBeEmptyDOMElement();
  });
});
