import fs from "node:fs";
import path from "node:path";
import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Turn 314 — the public website frame versus the dashboard frames.
 *
 * These are rendered component/layout tests, not source-string assertions: every
 * case below mounts the real page (or the real layout) and inspects the
 * landmarks a visitor actually gets. The three contexts must not leak into each
 * other:
 *
 *   public website  → `WebsiteLayout`   (navbar + one <main> + footer)
 *   admin console   → `ConsoleShell`    (aside rail + topbar)
 *   workspace       → `WorkspaceShell`  (horizontal nav, no rail)
 */

const router = vi.hoisted(() => ({ pathname: "/superadmin" }));

vi.mock("next/navigation", () => ({
  usePathname: () => router.pathname,
  redirect: (url) => {
    // A guard that fires means the test fixture was wrong: `requireRole` gates
    // every dashboard layout, and each case below passes an authorised user.
    const error = new Error(`NEXT_REDIRECT;${url}`);
    error.digest = `NEXT_REDIRECT;${url}`;
    throw error;
  },
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/actions/auth", () => ({
  acceptInvitation: vi.fn(),
  checkPasswordBreachAction: vi.fn(),
  completeInvitationAction: vi.fn(),
  forgotPasswordAction: vi.fn(),
  logout: vi.fn(),
  resetPasswordAction: vi.fn(),
  studentLoginAction: vi.fn(),
  studentSetupAction: vi.fn(),
  verifyEmailAction: vi
    .fn()
    .mockResolvedValue({ success: true, message: "ok" }),
}));

vi.mock("@/actions/auth-queries", () => ({
  fetchUser: vi.fn(),
  getInvitationStatus: vi.fn(),
  getSession: vi.fn(),
}));

vi.mock("@/components/notifications/NotificationBell", () => ({
  NotificationBell: () => <span data-testid="notification-bell" />,
}));

vi.mock("@/components/theme-toggle", () => ({
  ModeToggle: ({ variant }) => (
    <span data-testid="mode-toggle" data-variant={variant} />
  ),
}));

// The sign-in form is its own client component with its own behaviour; this file
// proves the *page* it is mounted in. The invitation, recovery, verification and
// student panels are rendered for real.
vi.mock("@/app/auth/login/UserLoginClient", () => ({
  default: () => <div data-testid="login-form" />,
}));

import {
  fetchUser,
  getInvitationStatus,
  getSession,
} from "@/actions/auth-queries";
import AccountLayout from "@/app/account/layout";
import AdminLayout from "@/app/admin/layout";
import AuthError from "@/app/auth/error";
import ForgotPasswordPage from "@/app/auth/forgot-password/page";
import AcceptInvitationPage from "@/app/auth/invite/accept/page";
import AuthLoading from "@/app/auth/loading";
import LoginPage from "@/app/auth/login/page";
import ResetPasswordPage from "@/app/auth/reset-password/page";
import StudentPage from "@/app/auth/student/page";
import VerifyEmailPage from "@/app/auth/verify-email/page";
import Home from "@/app/page";
import SuperadminLayout from "@/app/superadmin/layout";
import TeacherLayout from "@/app/teacher/layout";

const TOKEN = "b3f1".repeat(16);

const SESSION = {
  SUPERADMIN: {
    id: "1",
    name: "Sam",
    email: "sam@test.invalid",
    role: "SUPERADMIN",
    roles: ["SUPERADMIN"],
  },
  ADMIN: {
    id: "2",
    name: "Ada",
    email: "ada@test.invalid",
    role: "ADMIN",
    roles: ["ADMIN"],
  },
  TEACHER: {
    id: "3",
    name: "Terry",
    email: "terry@test.invalid",
    role: "TEACHER",
    roles: ["TEACHER"],
  },
  USER: {
    id: "4",
    name: "Uma",
    email: "uma@test.invalid",
    role: "USER",
    roles: ["USER"],
  },
};

const DASHBOARD_PREFIXES = ["/superadmin", "/admin", "/teacher", "/account"];

/** The website chrome: one navbar, one main landmark, one footer. */
function expectWebsiteFrame() {
  expect(screen.getAllByRole("main")).toHaveLength(1);

  const header = screen.getByRole("banner");
  expect(
    within(header).getByRole("navigation", { name: "Primary" }),
  ).toBeInTheDocument();
  expect(within(header).getByRole("link", { name: /TOPOS/i })).toHaveAttribute(
    "href",
    "/",
  );

  expect(screen.getByRole("contentinfo")).toBeInTheDocument();
}

/** No privileged destination is advertised anywhere on the page. */
function expectNoDashboardLinks() {
  const hrefs = screen
    .getAllByRole("link")
    .map((link) => link.getAttribute("href") ?? "");

  for (const href of hrefs) {
    for (const prefix of DASHBOARD_PREFIXES) {
      expect(href.startsWith(prefix)).toBe(false);
    }
  }
}

function hrefsIn(element) {
  return within(element)
    .getAllByRole("link")
    .map((link) => link.getAttribute("href") ?? "");
}

function expectDashboardLink(hrefs, prefix) {
  expect(hrefs.length).toBeGreaterThan(0);
  for (const href of hrefs) {
    expect(href.startsWith(prefix)).toBe(true);
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  router.pathname = "/superadmin";
  getSession.mockResolvedValue(null);
  fetchUser.mockResolvedValue(null);
  getInvitationStatus.mockResolvedValue({
    state: "pending",
    roleName: "TEACHER",
  });
});

describe("public website pages render the website layout", () => {
  it("renders the homepage inside it", async () => {
    render(await Home());
    expectWebsiteFrame();
  });

  it("renders sign-in inside it", async () => {
    render(await LoginPage());
    expectWebsiteFrame();
    expect(screen.getByTestId("login-form")).toBeInTheDocument();
  });

  it("renders account recovery inside it", () => {
    render(<ForgotPasswordPage />);
    expectWebsiteFrame();
  });

  it("renders password reset inside it", async () => {
    render(
      await ResetPasswordPage({
        searchParams: Promise.resolve({ token: TOKEN }),
      }),
    );
    expectWebsiteFrame();
  });

  it("renders e-mail verification inside it", async () => {
    render(
      await VerifyEmailPage({
        searchParams: Promise.resolve({ token: TOKEN }),
      }),
    );
    expectWebsiteFrame();
  });

  it("renders student first sign-in inside it", async () => {
    render(await StudentPage());
    expectWebsiteFrame();
  });

  it("renders the auth loading fallback inside it", () => {
    render(<AuthLoading />);
    expectWebsiteFrame();
  });

  it("renders the auth error boundary inside it", () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    render(<AuthError error={new Error("boom")} reset={() => {}} />);
    expectWebsiteFrame();
    expect(screen.getByText(/something went wrong/i)).toBeInTheDocument();
    consoleError.mockRestore();
  });
});

describe("invitation acceptance is a public website page in every state", () => {
  const states = [
    ["pending", /create your account/i],
    ["account_exists", /account already exists/i],
    ["accepted", /already been accepted/i],
    ["revoked", /revoked/i],
    ["expired", /expired/i],
    ["invalid", /not valid/i],
    ["unavailable", /could not check/i],
  ];

  it.each(
    states,
  )("an anonymous %s invitation shows the website navbar and no dashboard rail", async (state, heading) => {
    getInvitationStatus.mockResolvedValue({ state, roleName: "TEACHER" });

    render(
      await AcceptInvitationPage({
        searchParams: Promise.resolve({ token: TOKEN }),
      }),
    );

    expectWebsiteFrame();
    expectNoDashboardLinks();
    // `ConsoleShell` and `WorkspaceShell` are the only components that render
    // an `aside`; an anonymous visitor must never receive one.
    expect(document.querySelector("aside")).toBeNull();
    expect(
      screen.getByRole("heading", { level: 1, name: heading }),
    ).toBeInTheDocument();
  });

  it("keeps the same website frame for a signed-in recipient", async () => {
    fetchUser.mockResolvedValue(SESSION.SUPERADMIN);
    getInvitationStatus.mockResolvedValue({ state: "account_exists" });

    render(
      await AcceptInvitationPage({
        searchParams: Promise.resolve({ token: TOKEN }),
      }),
    );

    // The sender's role and the invitation's role never choose the frame: the
    // recipient is on the website, and only the way back is role-derived.
    expectWebsiteFrame();
    expect(document.querySelector("aside")).toBeNull();
    expect(
      screen.getByRole("link", { name: /back to console/i }),
    ).toHaveAttribute("href", "/superadmin");
  });

  it("does not derive the frame from the invitation's role", async () => {
    fetchUser.mockResolvedValue(null);

    for (const roleName of ["SUPERADMIN", "ADMIN", "TEACHER", "USER"]) {
      getInvitationStatus.mockResolvedValue({ state: "pending", roleName });

      const { unmount } = render(
        await AcceptInvitationPage({
          searchParams: Promise.resolve({ token: TOKEN }),
        }),
      );

      expectWebsiteFrame();
      expect(document.querySelector("aside")).toBeNull();
      expectNoDashboardLinks();
      unmount();
    }
  });
});

describe("dashboard layouts never borrow the public frame", () => {
  it("renders the SUPERADMIN console rail", async () => {
    fetchUser.mockResolvedValue(SESSION.SUPERADMIN);
    router.pathname = "/superadmin/users";

    const { container } = render(
      await SuperadminLayout({ children: <p>content</p> }),
    );

    expect(container.querySelector("aside")).not.toBeNull();
    expectDashboardLink(
      hrefsIn(screen.getByRole("navigation", { name: "Main" })),
      "/superadmin",
    );
    // The website navbar is not part of a dashboard route.
    expect(screen.queryByRole("navigation", { name: "Primary" })).toBeNull();
    expect(screen.queryByRole("contentinfo")).toBeNull();
  });

  it("renders the ADMIN console rail", async () => {
    fetchUser.mockResolvedValue(SESSION.ADMIN);
    router.pathname = "/admin/users";

    const { container } = render(
      await AdminLayout({ children: <p>content</p> }),
    );

    expect(container.querySelector("aside")).not.toBeNull();
    const hrefs = hrefsIn(screen.getByRole("navigation", { name: "Main" }));
    expectDashboardLink(hrefs, "/admin");
    // An administrator never sees SUPERADMIN navigation.
    expect(hrefs.some((href) => href.startsWith("/superadmin"))).toBe(false);
  });

  it("renders the TEACHER workspace without the admin rail", async () => {
    fetchUser.mockResolvedValue(SESSION.TEACHER);
    router.pathname = "/teacher/classes";

    const { container } = render(
      await TeacherLayout({ children: <p>content</p> }),
    );

    expect(container.querySelector("aside")).toBeNull();
    expectDashboardLink(
      hrefsIn(screen.getByRole("navigation", { name: "Primary" })),
      "/teacher",
    );
    expect(screen.queryByRole("contentinfo")).toBeNull();
  });

  it("renders the trainee workspace without the admin rail", async () => {
    fetchUser.mockResolvedValue(SESSION.USER);
    router.pathname = "/account/security";

    const { container } = render(
      await AccountLayout({ children: <p>content</p> }),
    );

    expect(container.querySelector("aside")).toBeNull();
    expectDashboardLink(
      hrefsIn(screen.getByRole("navigation", { name: "Primary" })),
      "/account",
    );
  });
});

describe("public self-registration stays unavailable", () => {
  const root = path.resolve(import.meta.dirname, "..", "..");

  it("has no signup route or signup client", () => {
    expect(fs.existsSync(path.resolve(root, "app/auth/signup"))).toBe(false);
    expect(
      fs.existsSync(path.resolve(root, "components/auth/UserSignupClient.jsx")),
    ).toBe(false);
  });

  it("offers no registration call to action on a public page", async () => {
    render(await LoginPage());
    expect(screen.queryByText(/create account/i)).toBeNull();
    expect(screen.queryByText(/sign up/i)).toBeNull();
    expect(screen.queryByText(/create one/i)).toBeNull();
    expect(
      screen
        .getAllByRole("link")
        .map((link) => link.getAttribute("href") ?? "")
        .some((href) => href.startsWith("/auth/signup")),
    ).toBe(false);
  });
});
