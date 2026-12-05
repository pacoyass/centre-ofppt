import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

// Turn 314: the page renders the public website frame. This suite is about the
// invitation content and the token it forwards, so the frame is left real — the
// navbar, footer and single `<main>` are what a recipient actually gets.
//
// A component boundary: the actions are exercised in their own suite.
vi.mock("@/actions/auth", () => ({
  acceptInvitation: vi.fn(),
  completeInvitationAction: vi.fn(),
}));

vi.mock("@/actions/auth-queries", () => ({
  fetchUser: vi.fn(),
  getInvitationStatus: vi.fn(),
}));

import { fetchUser, getInvitationStatus } from "@/actions/auth-queries";
import AcceptInvitationClient from "@/app/auth/invite/accept/AcceptInvitationClient";
import AcceptInvitationPage from "@/app/auth/invite/accept/page";

const TOKEN = "b3f1".repeat(16);

const renderClient = (status, isSignedIn = false, token = TOKEN) =>
  render(
    <AcceptInvitationClient
      token={token}
      status={status}
      isSignedIn={isSignedIn}
    />,
  );

beforeEach(() => {
  vi.clearAllMocks();
});

describe("invitation acceptance — the invitee can actually reach it", () => {
  it("renders the password form for a pending invitation", () => {
    renderClient({ state: "pending", roleName: "USER" });

    expect(
      screen.getByRole("heading", { name: "Create your account" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toHaveAttribute(
      "type",
      "password",
    );
    expect(screen.getByLabelText("Confirm password")).toHaveAttribute(
      "type",
      "password",
    );
    expect(
      screen.getByRole("button", { name: "Create account" }),
    ).toBeInTheDocument();
    // The role is shown, because the invitee is entitled to know what they
    // are being given.
    expect(screen.getByText("USER")).toBeInTheDocument();
  });

  it("states the password rule without a second, drifting implementation", () => {
    renderClient({ state: "pending", roleName: "USER" });

    expect(screen.getByText(/At least 12 characters/i)).toBeInTheDocument();
  });

  it("carries the token only as a form field, never as visible text", () => {
    const { container } = renderClient({ state: "pending", roleName: "USER" });

    const hidden = container.querySelector('input[name="token"]');
    expect(hidden).toHaveAttribute("value", TOKEN);
    expect(screen.queryByText(TOKEN)).toBeNull();
  });

  it("never shows the invited address", () => {
    const { container } = renderClient({ state: "pending", roleName: "USER" });

    expect(container.textContent).not.toMatch(/@/);
  });

  it("still offers the create form when a different user is signed in", () => {
    // `pending` means no account exists for the invited address, so a session
    // in this browser belongs to somebody else and must not block the invitee.
    renderClient({ state: "pending", roleName: "USER" }, true);

    expect(screen.getByLabelText("Password")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Create account" }),
    ).toBeInTheDocument();
  });
});

describe("invitation acceptance — the existing-account path", () => {
  it("sends a signed-out invitee to sign in instead of asking for a password", () => {
    renderClient({ state: "account_exists", roleName: "TEACHER" });

    expect(
      screen.getByRole("heading", {
        name: "An account already exists for this invitation",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Password")).toBeNull();
    expect(screen.getByRole("link", { name: "Go to sign in" })).toHaveAttribute(
      "href",
      "/auth/login",
    );
  });

  it("links the role to the signed-in account without asking for the password", () => {
    renderClient({ state: "account_exists", roleName: "TEACHER" }, true);

    expect(
      screen.getByRole("heading", { name: "An account already exists" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Accept invitation" }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Password")).toBeNull();
    expect(
      screen.getByText(/Your current access and password stay as they are/i),
    ).toBeInTheDocument();
  });
});

describe("invitation acceptance — terminal states", () => {
  it.each([
    ["accepted", "This invitation has already been accepted"],
    ["revoked", "This invitation was revoked"],
    ["expired", "This invitation has expired"],
    ["unavailable", "We could not check this invitation"],
    ["invalid", "This invitation link is not valid"],
  ])("explains %s and offers a way forward", (state, heading) => {
    renderClient({ state, roleName: null });

    expect(screen.getByRole("heading", { name: heading })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to sign in" })).toHaveAttribute(
      "href",
      "/auth/login",
    );
    // No form, and therefore no way to submit anything for a dead link.
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("never renders a role pill for a terminal state", () => {
    renderClient({ state: "expired", roleName: null });

    expect(screen.queryByText("USER")).toBeNull();
    expect(screen.queryByText("TEACHER")).toBeNull();
  });
});

describe("invitation acceptance page", () => {
  const renderPage = async (params, { status, user } = {}) => {
    getInvitationStatus.mockResolvedValue(
      status ?? { state: "pending", roleName: "USER" },
    );
    fetchUser.mockResolvedValue(user ?? null);

    return render(await AcceptInvitationPage({ searchParams: params }));
  };

  it("passes the token from the URL to the status lookup", async () => {
    await renderPage(Promise.resolve({ token: TOKEN }));

    expect(getInvitationStatus).toHaveBeenCalledWith(TOKEN);
  });

  it("treats a missing token as invalid without inventing a status", async () => {
    // The page itself never decides: it forwards the empty string and renders
    // whatever the service says. Here the service is told to answer `invalid`,
    // which is what a real empty token produces.
    await renderPage(Promise.resolve({}), {
      status: { state: "invalid", roleName: null },
    });

    expect(getInvitationStatus).toHaveBeenCalledWith("");
    expect(
      screen.getByRole("heading", {
        name: "This invitation link is not valid",
      }),
    ).toBeInTheDocument();
  });

  it("ignores a repeated or non-string token parameter", async () => {
    await renderPage(Promise.resolve({ token: [TOKEN, "other"] }));

    expect(getInvitationStatus).toHaveBeenCalledWith("");
  });

  it("renders the create form for a signed-out visitor with a valid link", async () => {
    await renderPage(Promise.resolve({ token: TOKEN }), {
      status: { state: "pending", roleName: "TEACHER" },
      user: null,
    });

    expect(
      screen.getByRole("heading", { name: "Create your account" }),
    ).toBeInTheDocument();
    expect(screen.getByText("TEACHER")).toBeInTheDocument();
  });

  it("hands the signed-in case to the existing-account panel", async () => {
    await renderPage(Promise.resolve({ token: TOKEN }), {
      status: { state: "account_exists", roleName: "TEACHER" },
      user: { id: "u-1", email: "someone@example.com" },
    });

    expect(
      screen.getByRole("heading", { name: "An account already exists" }),
    ).toBeInTheDocument();
  });
});
