import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Slice 7 — account settings and privacy surfaces.
 *
 * None of these components had a behavioural test, which is how three of them
 * kept defects that break a control rather than merely styling it:
 *
 *   - `EmailPreferencesForm` rendered `<Label htmlFor={key}>` against a checkbox
 *     with **no `id`**, so every preference label pointed at nothing: clicking the
 *     visible text did nothing and the control had no accessible name.
 *   - `DataExportClient` swallowed a falsy result, so a failed export looked
 *     exactly like a click that did nothing.
 *   - `NotificationBell` could only be dismissed with a mouse and never reported
 *     `aria-expanded`.
 *
 * `DELETE` and export are security-sensitive, so the confirmation gate and the
 * password requirement are pinned here as behaviour that must not be weakened.
 */

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }) =>
    React.createElement("a", { href, ...rest }, children),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock("framer-motion", () => {
  const passthrough =
    (tag) =>
    ({ children, ...rest }) => {
      const {
        initial,
        animate,
        exit,
        transition,
        whileHover,
        whileTap,
        variants,
        custom,
        ...domProps
      } = rest;
      return React.createElement(tag, domProps, children);
    };
  return {
    motion: new Proxy({}, { get: (_t, prop) => passthrough(String(prop)) }),
    AnimatePresence: ({ children }) => children,
    MotionConfig: ({ children }) => children,
  };
});

vi.mock("@/actions/auth", () => ({
  fetchExportData: vi.fn(),
  deleteAccount: vi.fn(),
  updateEmailPreferences: vi.fn(),
}));

vi.mock("@/actions/notifications", () => ({
  markAllNotificationsRead: vi.fn(),
}));

// The dropdown rows are the slice-4 component and have their own coverage.
vi.mock("@/components/notifications/NotificationItem", () => ({
  NotificationItem: ({ notification }) =>
    React.createElement(
      "div",
      { "data-testid": "notification-row" },
      notification.title,
    ),
}));

beforeEach(() => {
  vi.clearAllMocks();
  // The export test spies on `document.createElement`; without restoring it the
  // spy leaks into every later render and breaks them.
  vi.restoreAllMocks();
  globalThis.fetch = vi.fn(async () => ({
    ok: true,
    json: async () => ({ count: 0, notifications: [] }),
  }));
});

describe("EmailPreferencesForm — every label is wired to its control", () => {
  async function renderForm(prefs = {}) {
    const { EmailPreferencesForm } = await import(
      "@/components/account/EmailPreferencesForm.jsx"
    );
    render(<EmailPreferencesForm initialPrefs={prefs} />);
  }

  it("associates each visible label with the checkbox it names", async () => {
    await renderForm();

    // The regression: these labels existed but their `htmlFor` pointed at an id
    // nothing carried, so the association silently did not exist.
    const labels = screen
      .getAllByRole("checkbox")
      .map((box) => document.querySelector(`label[for="${box.id}"]`));

    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) expect(label).not.toBeNull();
  });

  it("exposes every preference as a named checkbox", async () => {
    await renderForm();

    for (const name of [
      "New Login Alerts",
      "MFA Changes",
      "Two-Factor Reminders",
      "Account Status",
      "Security Alerts",
      "Team Invitations",
    ]) {
      expect(screen.getByLabelText(name)).toBeDefined();
    }
  });

  it("defaults a preference to on unless it was explicitly disabled", async () => {
    const { EmailPreferencesForm } = await import(
      "@/components/account/EmailPreferencesForm.jsx"
    );
    render(
      <EmailPreferencesForm
        initialPrefs={{ new_login: false, mfa_changes: true }}
      />,
    );

    expect(screen.getByLabelText("New Login Alerts").checked).toBe(false);
    expect(screen.getByLabelText("MFA Changes").checked).toBe(true);
    // Absent keys default to on, as before.
    expect(screen.getByLabelText("Security Alerts").checked).toBe(true);
  });

  it("stays a real form so the mutation goes through useActionState", async () => {
    await renderForm();

    const submit = screen.getByRole("button", { name: /Save Preferences/i });
    expect(submit.closest("form")).not.toBeNull();
    expect(submit.getAttribute("type")).toBe("submit");
  });
});

describe("DataExportClient — a failed export says so", () => {
  async function renderExport() {
    const { default: DataExportClient } = await import(
      "@/app/account/export/DataExportClient.jsx"
    );
    render(<DataExportClient />);
  }

  it("reports a failed export instead of stopping silently", async () => {
    const { fetchExportData } = await import("@/actions/auth");
    fetchExportData.mockResolvedValue(null);

    await renderExport();
    fireEvent.click(screen.getByRole("button", { name: /Export my data/i }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/could not be prepared/i);
    // It must not claim success.
    expect(screen.queryByText(/Downloaded successfully/i)).toBeNull();
  });

  it("reports a thrown failure the same way", async () => {
    const { fetchExportData } = await import("@/actions/auth");
    fetchExportData.mockRejectedValue(new Error("boom"));

    await renderExport();
    fireEvent.click(screen.getByRole("button", { name: /Export my data/i }));

    expect(await screen.findByRole("alert")).toBeDefined();
  });

  it("downloads and confirms when the action returns data", async () => {
    const { fetchExportData } = await import("@/actions/auth");
    fetchExportData.mockResolvedValue({ profile: { id: "u1" } });

    const createObjectURL = vi.fn(() => "blob:test");
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: revokeObjectURL,
    });
    const click = vi.fn();
    const realCreate = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tag) =>
      tag === "a" ? { click, href: "", download: "" } : realCreate(tag),
    );

    await renderExport();
    fireEvent.click(screen.getByRole("button", { name: /Export my data/i }));

    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(createObjectURL).toHaveBeenCalled();
    expect(await screen.findByText(/Downloaded successfully/i)).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("DeleteAccountClient — the confirmation gate is preserved", () => {
  async function renderDelete() {
    const { default: DeleteAccountClient } = await import(
      "@/components/account/DeleteAccountClient.jsx"
    );
    render(<DeleteAccountClient />);
  }

  it("keeps the submit disabled until DELETE is typed AND a password is given", async () => {
    await renderDelete();
    const submit = screen.getByRole("button", {
      name: /Permanently delete my account/i,
    });

    expect(submit.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText(/Type DELETE to confirm/i), {
      target: { value: "DELETE" },
    });
    expect(submit.disabled).toBe(true); // still no password

    fireEvent.change(screen.getByLabelText(/Your password/i), {
      target: { value: "not-a-real-password" },
    });
    expect(submit.disabled).toBe(false);
  });

  it("stays a real form whose action carries the password", async () => {
    await renderDelete();

    const form = screen
      .getByRole("button", { name: /Permanently delete my account/i })
      .closest("form");
    expect(form).not.toBeNull();

    const password = screen.getByLabelText(/Your password/i);
    expect(password.getAttribute("name")).toBe("password");
    expect(password.getAttribute("required")).not.toBeNull();
    expect(password.getAttribute("type")).toBe("password");
  });

  it("names the password reveal control", async () => {
    await renderDelete();

    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(screen.getByRole("button", { name: "Hide password" })).toBeDefined();
    expect(screen.getByLabelText(/Your password/i).getAttribute("type")).toBe(
      "text",
    );
  });
});

describe("NotificationBell — the dropdown is operable from the keyboard", () => {
  async function renderBell() {
    const { NotificationBell } = await import(
      "@/components/notifications/NotificationBell.jsx"
    );
    render(<NotificationBell viewAllHref="/account/notifications" />);
  }

  it("reports its expanded state", async () => {
    await renderBell();
    const trigger = screen.getByRole("button", { name: /Notifications/i });

    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
  });

  it("closes on Escape and returns focus to the trigger", async () => {
    await renderBell();
    const trigger = screen.getByRole("button", { name: /Notifications/i });

    fireEvent.click(trigger);
    expect(screen.getByText("View all notifications")).toBeDefined();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByText("View all notifications")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("still closes on an outside click", async () => {
    await renderBell();
    fireEvent.click(screen.getByRole("button", { name: /Notifications/i }));

    fireEvent.mouseDown(document.body);

    expect(screen.queryByText("View all notifications")).toBeNull();
  });

  it("offers the view-all link at the supplied destination", async () => {
    await renderBell();
    fireEvent.click(screen.getByRole("button", { name: /Notifications/i }));

    const link = screen.getByText("View all notifications").closest("a");
    expect(link.getAttribute("href")).toBe("/account/notifications");
  });

  it("shows the empty state when there is nothing to read", async () => {
    await renderBell();
    fireEvent.click(screen.getByRole("button", { name: /Notifications/i }));

    expect(await screen.findByText("No notifications yet")).toBeDefined();
  });
});
