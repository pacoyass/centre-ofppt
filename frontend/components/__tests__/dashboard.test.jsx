import { render, screen } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("framer-motion", () => ({
  motion: new Proxy(
    {},
    {
      get: (_target, prop) => {
        return React.forwardRef((props, ref) => {
          const {
            whileHover,
            whileTap,
            initial,
            animate,
            exit,
            transition,
            ...rest
          } = props;
          return React.createElement(prop, { ...rest, ref });
        });
      },
    },
  ),
  AnimatePresence: ({ children }) => children,
}));

vi.mock("lucide-react", () => {
  const icons = {};
  const names = [
    "Shield",
    "ShieldCheck",
    "ShieldAlert",
    "Loader2",
    "QrCode",
    "Copy",
    "CheckCircle2",
    "AlertCircle",
    "ArrowRight",
    "LogOut",
    "Plus",
    "Fingerprint",
    "Trash2",
    "Monitor",
    "Smartphone",
    "Globe",
    "MapPin",
    "Activity",
    "Laptop",
    "Key",
    "Clock",
    "User",
    "Eye",
    "EyeOff",
    // Rendered by the push-notification card added to this dashboard.
    "BellRing",
    "BellOff",
    "Check",
  ];
  for (const name of names) {
    icons[name] = ({ className, size, ...props }) =>
      React.createElement("svg", {
        "data-testid": `icon-${name}`,
        className,
        ...props,
      });
  }
  return icons;
});

vi.mock("@/actions/auth", () => ({
  revokeDevice: vi.fn(),
  deletePasskey: vi.fn(),
  setupMfaFormAction: vi.fn(),
  verifyMfaSetupAction: vi.fn(),
  disableMfaAction: vi.fn(),
  // The security dashboard now renders the push-notification card, which calls
  // this action from `useActionState`. The mock must expose it or the dashboard
  // tree throws on import.
  subscribePushAction: vi.fn(),
  disablePushAction: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock("@simplewebauthn/browser", () => ({
  startRegistration: vi.fn(),
}));

const mockConfirm = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  global.confirm = mockConfirm;
  mockConfirm.mockReturnValue(true);
});

describe("RevokeButton", () => {
  it("renders revoke button for non-current device", async () => {
    const { RevokeButton } = await import("../dashboard/RevokeButton.jsx");
    render(
      React.createElement(RevokeButton, {
        deviceId: "device-1",
        isCurrent: false,
      }),
    );

    expect(screen.getByText("Revoke")).toBeDefined();
  });

  it("shows current label and disabled state for current device", async () => {
    const { RevokeButton } = await import("../dashboard/RevokeButton.jsx");
    render(
      React.createElement(RevokeButton, {
        deviceId: "device-1",
        isCurrent: true,
      }),
    );

    expect(screen.getByText("Current")).toBeDefined();
    expect(screen.getByRole("button")).toBeDisabled();
  });

  it("prevents form submission for current device on submit", async () => {
    const { RevokeButton } = await import("../dashboard/RevokeButton.jsx");
    render(
      React.createElement(RevokeButton, {
        deviceId: "device-1",
        isCurrent: true,
      }),
    );

    const form = screen.getByRole("button").closest("form");
    const submitEvent = new Event("submit", {
      bubbles: true,
      cancelable: true,
    });
    form.dispatchEvent(submitEvent);

    const { toast } = await import("sonner");
    expect(toast.error).toHaveBeenCalled();
  });

  it("prevents revocation if user cancels confirm dialog", async () => {
    mockConfirm.mockReturnValue(false);
    const { RevokeButton } = await import("../dashboard/RevokeButton.jsx");
    render(
      React.createElement(RevokeButton, {
        deviceId: "device-1",
        isCurrent: false,
      }),
    );

    const form = screen.getByRole("button").closest("form");
    const submitEvent = new Event("submit", {
      bubbles: true,
      cancelable: true,
    });
    const prevented = !form.dispatchEvent(submitEvent);
    expect(prevented).toBe(true);
  });

  it("renders hidden deviceId input", async () => {
    const { RevokeButton } = await import("../dashboard/RevokeButton.jsx");
    render(
      React.createElement(RevokeButton, {
        deviceId: "device-1",
        isCurrent: false,
      }),
    );

    expect(screen.getByDisplayValue("device-1")).toBeDefined();
  });
});

describe("DeletePasskeyButton", () => {
  it("renders delete button", async () => {
    const { DeletePasskeyButton } = await import(
      "../dashboard/DeletePasskeyButton.jsx"
    );
    render(React.createElement(DeletePasskeyButton, { passkeyId: "pk-1" }));

    expect(screen.getByTitle("Delete Passkey")).toBeDefined();
  });

  it("prevents deletion if user cancels confirm dialog", async () => {
    mockConfirm.mockReturnValue(false);
    const { DeletePasskeyButton } = await import(
      "../dashboard/DeletePasskeyButton.jsx"
    );
    render(React.createElement(DeletePasskeyButton, { passkeyId: "pk-1" }));

    const form = screen.getByTitle("Delete Passkey").closest("form");
    const submitEvent = new Event("submit", {
      bubbles: true,
      cancelable: true,
    });
    const prevented = !form.dispatchEvent(submitEvent);
    expect(prevented).toBe(true);
  });
});

describe("MfaSettingsCard", () => {
  it("shows disabled state when mfaEnabled is false", async () => {
    const { MfaSettingsCard } = await import(
      "../dashboard/MfaSettingsCard.jsx"
    );
    render(React.createElement(MfaSettingsCard, { mfaEnabled: false }));

    expect(screen.getByText("DISABLED")).toBeDefined();
    expect(screen.getByText("Activate MFA Protection")).toBeDefined();
  });

  it("shows enabled state when mfaEnabled is true", async () => {
    const { MfaSettingsCard } = await import(
      "../dashboard/MfaSettingsCard.jsx"
    );
    render(React.createElement(MfaSettingsCard, { mfaEnabled: true }));

    expect(screen.getByText("ENABLED")).toBeDefined();
    expect(
      screen.getByText("Disable Multi-Factor Authentication"),
    ).toBeDefined();
  });

  it("shows recovery codes after verification", async () => {
    const { MfaSettingsCard } = await import(
      "../dashboard/MfaSettingsCard.jsx"
    );
    const codes = ["CODE1-12345", "CODE2-67890"];
    const verifyState = { status: "success", data: { recoveryCodes: codes } };

    const { verifyMfaSetupAction } = await import("@/actions/auth");
    verifyMfaSetupAction.mockReturnValue(verifyState);

    render(React.createElement(MfaSettingsCard, { mfaEnabled: false }));
  });
});

describe("SecurityDashboardClient", () => {
  const mockUser = {
    name: "Test User",
    email: "test@example.com",
    mfaEnabled: false,
  };
  const mockLogs = [
    {
      id: "log-1",
      type: "LOGIN_SUCCESS",
      action: "Login via email",
      createdAt: new Date().toISOString(),
      ipAddress: "192.168.1.1",
    },
  ];
  const mockSessions = [
    {
      id: "session-1",
      userAgent: "Mozilla/5.0 Windows",
      lastIp: "192.168.1.1",
      lastLoginAt: new Date().toISOString(),
      isCurrent: true,
    },
  ];
  const mockPasskeys = [];

  it("returns null when user is null", async () => {
    const mod = await import("../dashboard/SecurityDashboardClient.jsx");
    const { container } = render(
      React.createElement(mod.default, {
        user: null,
        logs: [],
        sessions: [],
        passkeys: [],
      }),
    );
    expect(container.innerHTML).toBe("");
  });

  it("renders user greeting", async () => {
    const mod = await import("../dashboard/SecurityDashboardClient.jsx");
    render(
      React.createElement(mod.default, {
        user: mockUser,
        logs: [],
        sessions: [],
        passkeys: [],
      }),
    );

    expect(screen.getAllByText(/Test/).length).toBeGreaterThanOrEqual(1);
    // The eyebrow used to read "Identity Center" — the account console's name —
    // while this component also renders under "Teacher Area", "Admin" and
    // "Superadmin". UI slice 4 dropped it rather than let a shared component
    // claim one console's name; the page heading names the surface instead.
    expect(
      screen.getByRole("heading", { level: 1, name: "Security" }),
    ).toBeDefined();
  });

  it("shows empty state for passkeys", async () => {
    const mod = await import("../dashboard/SecurityDashboardClient.jsx");
    render(
      React.createElement(mod.default, {
        user: mockUser,
        logs: [],
        sessions: [],
        passkeys: [],
      }),
    );

    expect(screen.getByText("No passkeys registered yet.")).toBeDefined();
  });

  it("shows empty state for activity logs", async () => {
    const mod = await import("../dashboard/SecurityDashboardClient.jsx");
    render(
      React.createElement(mod.default, {
        user: mockUser,
        logs: [],
        sessions: [],
        passkeys: mockPasskeys,
      }),
    );

    expect(screen.getByText("No recent activity recorded.")).toBeDefined();
  });

  it("renders active sessions", async () => {
    const mod = await import("../dashboard/SecurityDashboardClient.jsx");
    render(
      React.createElement(mod.default, {
        user: mockUser,
        logs: mockLogs,
        sessions: mockSessions,
        passkeys: mockPasskeys,
      }),
    );

    // Sentence case, not title case: UI slice 4 brought this shared component
    // into the console's language, where section headings are sentence case.
    // `getAllByText` because "Active sessions" now names both the stat tile and
    // the section heading below it.
    expect(
      screen.getAllByText("Active sessions").length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("This device").length).toBeGreaterThanOrEqual(1);
  });

  it("shows security score of 30 when no MFA and no passkeys", async () => {
    const mod = await import("../dashboard/SecurityDashboardClient.jsx");
    render(
      React.createElement(mod.default, {
        user: mockUser,
        logs: [],
        sessions: mockSessions,
        passkeys: [],
      }),
    );

    expect(screen.getByText("30%")).toBeDefined();
  });

  it("shows security score of 70 when MFA enabled but no passkeys", async () => {
    const mod = await import("../dashboard/SecurityDashboardClient.jsx");
    render(
      React.createElement(mod.default, {
        user: { ...mockUser, mfaEnabled: true },
        logs: [],
        sessions: mockSessions,
        passkeys: [],
      }),
    );

    expect(screen.getByText("70%")).toBeDefined();
  });

  it("shows security score of 100 when MFA enabled and passkeys registered", async () => {
    const mod = await import("../dashboard/SecurityDashboardClient.jsx");
    render(
      React.createElement(mod.default, {
        user: { ...mockUser, mfaEnabled: true },
        logs: [],
        sessions: mockSessions,
        passkeys: [
          {
            id: "pk-1",
            name: "Hardware Key",
            createdAt: new Date().toISOString(),
          },
        ],
      }),
    );

    expect(screen.getByText("100%")).toBeDefined();
  });

  it("renders activity logs", async () => {
    const mod = await import("../dashboard/SecurityDashboardClient.jsx");
    render(
      React.createElement(mod.default, {
        user: mockUser,
        logs: mockLogs,
        sessions: mockSessions,
        passkeys: [],
      }),
    );

    expect(screen.getByText(/Login via email/)).toBeDefined();
  });
});

describe("SecurityDashboardClient — unavailable resources", () => {
  const mockUser = {
    name: "Test User",
    email: "test@example.com",
    mfaEnabled: false,
  };
  const errors = {
    sessions: "Request failed with status 500",
    passkeys: "Request failed with status 500",
    logs: "Request failed with status 500",
  };

  it("does not show a failed sessions fetch as an empty list", async () => {
    const mod = await import("../dashboard/SecurityDashboardClient.jsx");
    render(
      React.createElement(mod.default, {
        user: mockUser,
        logs: [],
        sessions: [],
        passkeys: [],
        errors,
      }),
    );

    expect(
      screen.getByText(/Active sessions could not be loaded/),
    ).toBeDefined();
    expect(screen.queryByText("No active sessions reported.")).toBeNull();
  });

  it("does not show a failed passkey fetch as 'no passkeys'", async () => {
    const mod = await import("../dashboard/SecurityDashboardClient.jsx");
    render(
      React.createElement(mod.default, {
        user: mockUser,
        logs: [],
        sessions: [],
        passkeys: [],
        errors,
      }),
    );

    expect(screen.getByText(/Passkeys could not be loaded/)).toBeDefined();
    expect(screen.queryByText("No passkeys registered yet.")).toBeNull();
    // The score must not be computed from a failed fetch.
    expect(screen.queryByText("30%")).toBeNull();
  });

  it("does not show a failed activity fetch as 'no activity'", async () => {
    const mod = await import("../dashboard/SecurityDashboardClient.jsx");
    render(
      React.createElement(mod.default, {
        user: mockUser,
        logs: [],
        sessions: [],
        passkeys: [],
        errors,
      }),
    );

    expect(screen.getByText(/Recent events could not be loaded/)).toBeDefined();
    expect(screen.queryByText("No recent activity recorded.")).toBeNull();
  });

  it("renders every role of a multi-role account", async () => {
    const mod = await import("../dashboard/SecurityDashboardClient.jsx");
    render(
      React.createElement(mod.default, {
        user: mockUser,
        logs: [],
        sessions: [],
        passkeys: [],
        roles: ["SUPERADMIN", "TEACHER"],
      }),
    );

    expect(screen.getByText("SUPERADMIN")).toBeDefined();
    expect(screen.getByText("TEACHER")).toBeDefined();
  });
});
