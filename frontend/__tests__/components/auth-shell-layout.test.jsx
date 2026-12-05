import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

// Every client under test is a component boundary; the actions have their own
// suites. `verifyEmailAction` runs from an effect, so it must resolve.
vi.mock("@/actions/auth", () => ({
  acceptInvitation: vi.fn(),
  checkPasswordBreachAction: vi.fn(),
  completeInvitationAction: vi.fn(),
  forgotPasswordAction: vi.fn(),
  resetPasswordAction: vi.fn(),
  studentLoginAction: vi.fn(),
  studentSetupAction: vi.fn(),
  verifyEmailAction: vi
    .fn()
    .mockResolvedValue({ success: true, message: "ok" }),
}));

import AuthError from "@/app/auth/error";
import ForgotPasswordClient from "@/app/auth/forgot-password/ForgotPasswordClient";
import AcceptInvitationClient from "@/app/auth/invite/accept/AcceptInvitationClient";
import AuthLoading from "@/app/auth/loading";
import ResetPasswordClient from "@/app/auth/reset-password/ResetPasswordClient";
import StudentAccessClient from "@/app/auth/student/StudentAccessClient";
import VerifyEmailClient from "@/app/auth/verify-email/VerifyEmailClient";
import { WebsiteLayout } from "@/components/layout/WebsiteLayout";

const TOKEN = "b3f1".repeat(16);

/**
 * One website frame, every public auth page.
 *
 * Turn 314 moved the frame out of `AuthShell` and into `WebsiteLayout`, which
 * each public page renders around its panel. These assertions are deliberately
 * structural rather than visual: exactly one `<main>` landmark, the website
 * navbar, and the website footer — so a page cannot drift back to a bare panel
 * on an empty canvas, and no panel can smuggle in a second frame.
 */
function expectWebsiteFrame() {
  expect(screen.getAllByRole("main")).toHaveLength(1);
  expect(screen.getByRole("banner")).toBeInTheDocument();
  expect(
    screen.getByRole("navigation", { name: "Primary" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("contentinfo")).toBeInTheDocument();
}

/** Render a panel the way its page does: inside the shared website frame. */
function renderPage(panel) {
  return render(<WebsiteLayout>{panel}</WebsiteLayout>);
}

describe("the shared website frame wraps every public auth panel", () => {
  it("wraps forgot-password", () => {
    renderPage(<ForgotPasswordClient />);
    expectWebsiteFrame();
  });

  it("wraps reset-password", () => {
    renderPage(<ResetPasswordClient token={TOKEN} />);
    expectWebsiteFrame();
  });

  it("wraps verify-email", () => {
    renderPage(<VerifyEmailClient token={TOKEN} />);
    expectWebsiteFrame();
  });

  it("wraps the student first-login flow", () => {
    renderPage(<StudentAccessClient />);
    expectWebsiteFrame();
  });

  it("wraps invitation acceptance", () => {
    renderPage(
      <AcceptInvitationClient
        token={TOKEN}
        status={{ state: "pending", roleName: "TEACHER" }}
        isSignedIn={false}
      />,
    );
    expectWebsiteFrame();
  });

  // The segment-level states matter as much as the pages: a slow invitation
  // lookup or a thrown error must not drop the visitor onto a bare canvas.
  it("wraps the segment loading fallback", () => {
    render(<AuthLoading />);
    expectWebsiteFrame();
  });

  it("wraps the segment error boundary", () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    render(<AuthError error={new Error("boom")} reset={() => {}} />);

    expectWebsiteFrame();
    expect(screen.getByText(/something went wrong/i)).toBeInTheDocument();
    consoleError.mockRestore();
  });
});

describe("terminal invitation states stay inside the website frame", () => {
  const cases = [
    ["revoked", /revoked/i, /administrator cancelled it/i],
    ["expired", /expired/i, /time limited/i],
    ["accepted", /already been accepted/i, /sign in to continue/i],
    ["invalid", /not valid/i, /copied the whole address/i],
    ["unavailable", /could not check/i, /temporarily unreachable/i],
  ];

  it.each(
    cases,
  )("%s renders a headed website page, not a raw error", (state, heading, body) => {
    renderPage(
      <AcceptInvitationClient
        token={TOKEN}
        status={{ state }}
        isSignedIn={false}
      />,
    );

    expectWebsiteFrame();
    expect(
      screen.getByRole("heading", { level: 1, name: heading }),
    ).toBeInTheDocument();
    expect(screen.getByText(body)).toBeInTheDocument();
  });

  it("renders an unknown state as invalid rather than crashing", () => {
    renderPage(
      <AcceptInvitationClient
        token={TOKEN}
        status={{ state: "something-new" }}
        isSignedIn={false}
      />,
    );
    expectWebsiteFrame();
    expect(
      screen.getByRole("heading", { level: 1, name: /not valid/i }),
    ).toBeInTheDocument();
  });
});

describe("signed-in visitors get a way back, signed-out ones do not", () => {
  it("offers the console to an administrator", () => {
    renderPage(
      <AcceptInvitationClient
        token={TOKEN}
        status={{ state: "revoked" }}
        isSignedIn
        accountHref="/superadmin"
        accountLabel="Back to console"
      />,
    );

    expect(
      within(screen.getByRole("main")).getByRole("link", {
        name: "Back to console",
      }),
    ).toHaveAttribute("href", "/superadmin");
  });

  it("offers nothing to a signed-out invitee", () => {
    renderPage(
      <AcceptInvitationClient
        token={TOKEN}
        status={{ state: "revoked" }}
        isSignedIn={false}
      />,
    );

    expect(
      within(screen.getByRole("main")).queryByRole("link", {
        name: /back to/i,
      }),
    ).not.toBeInTheDocument();
    // The sign-in route is still offered, because that is the invitee's next step.
    expect(
      within(screen.getByRole("main")).getByRole("link", { name: /sign in/i }),
    ).toBeInTheDocument();
  });
});

describe("the public frame never exposes dashboard navigation", () => {
  it("links only to public routes from an anonymous auth page", () => {
    renderPage(<ForgotPasswordClient />);

    const hrefs = screen
      .getAllByRole("link")
      .map((link) => link.getAttribute("href") ?? "");

    // The wordmark, the navbar's own anchors and the legal/account links are the
    // whole of it. No sidebar item, no workspace switcher, no "Security", no
    // "Invitations": a public page must not advertise authenticated routes.
    expect(hrefs).toContain("/");
    for (const href of hrefs) {
      for (const prefix of ["/superadmin", "/admin", "/teacher", "/account"]) {
        expect(href.startsWith(prefix)).toBe(false);
      }
    }
  });

  it("renders no dashboard rail on a public page", () => {
    renderPage(<ForgotPasswordClient />);

    // `ConsoleShell` and `WorkspaceShell` are the only two components that
    // render an `aside`; neither may appear on a public website page.
    expect(document.querySelector("aside")).toBeNull();
  });
});
