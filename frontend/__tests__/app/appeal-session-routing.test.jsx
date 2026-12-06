import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchUserMock, getPostLoginUrlMock, grantStatusMock, redirectMock } =
  vi.hoisted(() => ({
    fetchUserMock: vi.fn(),
    getPostLoginUrlMock: vi.fn(),
    grantStatusMock: vi.fn(),
    redirectMock: vi.fn(),
  }));

// The appeal page resolves the visitor locale server-side. Pinned to English here
// so these assertions keep testing the exact English wording the content freeze
// exists to protect; locale behaviour has its own suite in __tests__/lib/i18n.test.js.
vi.mock("@/lib/i18n/server", () => ({ readLocale: async () => "en" }));

vi.mock("@/actions/auth-queries", () => ({
  fetchUser: fetchUserMock,
  getSuspensionAppealGrantStatus: grantStatusMock,
}));
vi.mock("@/components/auth/SuspensionAppealLinkForm", () => ({
  SuspensionAppealLinkForm: () => <div data-testid="private-link-form" />,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("@/lib/auth/roles", () => ({
  getPostLoginUrl: getPostLoginUrlMock,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/appeal",
  redirect: (href) => {
    redirectMock(href);
    throw new Error(`NEXT_REDIRECT;${href}`);
  },
}));

import AppealPage from "@/app/appeal/page";

describe("/appeal session routing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getPostLoginUrlMock.mockReturnValue("/superadmin");
    grantStatusMock.mockResolvedValue({ valid: false });
  });

  it("routes an active signed-in Superadmin to the console", async () => {
    fetchUserMock.mockResolvedValue({
      id: "superadmin-1",
      role: "SUPERADMIN",
      roles: ["SUPERADMIN"],
      isActive: true,
    });

    await expect(AppealPage()).rejects.toThrow("NEXT_REDIRECT;/superadmin");
    expect(getPostLoginUrlMock).toHaveBeenCalledWith(
      expect.objectContaining({ role: "SUPERADMIN" }),
    );
    expect(redirectMock).toHaveBeenCalledExactlyOnceWith("/superadmin");
  });

  it("shows no suspension information without a valid grant", async () => {
    fetchUserMock.mockResolvedValue(null);

    render(await AppealPage());

    expect(
      screen.getByRole("heading", { level: 1, name: "Private access" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Your account has been suspended/i)).toBeNull();
    expect(screen.queryByRole("heading", { name: "How to Appeal" })).toBeNull();
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("does not let an inactive profile bypass the email-link grant", async () => {
    fetchUserMock.mockResolvedValue({
      id: "suspended-1",
      role: "USER",
      roles: ["USER"],
      isActive: false,
    });

    render(await AppealPage());

    expect(
      screen.getByRole("heading", { level: 1, name: "Private access" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Your account has been suspended/i)).toBeNull();
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("shows instructions only when the restricted grant is valid", async () => {
    fetchUserMock.mockResolvedValue(null);
    grantStatusMock.mockResolvedValue({ valid: true });

    render(await AppealPage());

    expect(
      screen.getByRole("heading", { level: 1, name: "Account Suspended" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "How to Appeal" }),
    ).toBeInTheDocument();
  });
});
