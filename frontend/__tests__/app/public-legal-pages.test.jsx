import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Turn 316 — `/privacy`, `/terms`, `/threat-model` and `/appeal` moved onto the
 * shared public website frame.
 *
 * These are rendered tests, not source-string assertions: each case mounts the
 * real page and inspects the landmarks and content a visitor actually gets.
 * The property under test is that the page contributes *content*, while the
 * navbar, the single `<main id="main">` landmark and the footer come from
 * `WebsiteLayout` — so no page carries a second copy of any of them.
 *
 * `/appeal` is the one page of the four that never had a navbar or a footer of
 * its own: it was a bare full-screen frame. It is covered here anyway, because
 * moving it onto the shared frame is what makes it a page of the website rather
 * than a dead end.
 */

// The appeal page resolves the visitor locale server-side. Pinned to English here
// so these assertions keep testing the exact English wording the content freeze
// exists to protect; locale behaviour has its own suite in __tests__/lib/i18n.test.js.
vi.mock("@/lib/i18n/server", () => ({ readLocale: async () => "en" }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/privacy",
  redirect: (url) => {
    const error = new Error(`NEXT_REDIRECT;${url}`);
    error.digest = `NEXT_REDIRECT;${url}`;
    throw error;
  },
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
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
  verifyEmailAction: vi.fn(),
}));

vi.mock("@/actions/auth-queries", () => ({
  fetchUser: vi.fn(),
  getInvitationStatus: vi.fn(),
  getSession: vi.fn(),
  getSuspensionAppealGrantStatus: vi.fn(),
}));

vi.mock("@/components/notifications/NotificationBell", () => ({
  NotificationBell: () => <span data-testid="notification-bell" />,
}));

vi.mock("@/components/theme-toggle", () => ({
  ModeToggle: ({ variant }) => (
    <span data-testid="mode-toggle" data-variant={variant} />
  ),
}));

import {
  fetchUser,
  getSession,
  getSuspensionAppealGrantStatus,
} from "@/actions/auth-queries";
import AppealPage from "@/app/appeal/page";
import PrivacyPage, { metadata as privacyMetadata } from "@/app/privacy/page";
import TermsPage, { metadata as termsMetadata } from "@/app/terms/page";
import ThreatModelPage, {
  metadata as threatModelMetadata,
} from "@/app/threat-model/page";

/**
 * The shared website frame: one navbar (with the wordmark link home), one main
 * landmark, one footer. Anything more means a page brought its own copy.
 */
function expectWebsiteFrame() {
  expect(screen.getAllByRole("main")).toHaveLength(1);
  expect(screen.getByRole("main")).toHaveAttribute("id", "main");

  const header = screen.getByRole("banner");
  expect(
    within(header).getByRole("navigation", { name: "Primary" }),
  ).toBeInTheDocument();
  expect(within(header).getByRole("link", { name: /TOPOS/i })).toHaveAttribute(
    "href",
    "/",
  );

  // The skip link advertises the landmark the frame actually renders.
  const skipLink = within(header).getByRole("link", { name: /skip/i });
  const target = skipLink.getAttribute("href").replace("#", "");
  expect(screen.getByRole("main")).toHaveAttribute("id", target);
}

/** The shared footer is identifiable by its three columns and their links. */
function expectSharedFooter() {
  const footer = screen.getByRole("contentinfo");
  expect(within(footer).getAllByRole("navigation")).toHaveLength(3);

  for (const [label, href] of [
    ["Privacy policy", "/privacy"],
    ["Terms of service", "/terms"],
    ["Security audit", "/threat-model"],
  ]) {
    expect(within(footer).getByRole("link", { name: label })).toHaveAttribute(
      "href",
      href,
    );
  }
}

/** §D.5 / layout architecture: no dashboard chrome on a public page. */
function expectNoDashboardChrome() {
  expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
  expect(screen.queryByText(/Open workspace/i)).not.toBeInTheDocument();

  for (const link of screen.getAllByRole("link")) {
    const href = link.getAttribute("href") ?? "";
    for (const prefix of ["/superadmin", "/admin", "/teacher", "/account"]) {
      expect(`${href} from public page`).not.toContain(prefix);
    }
  }
}

const LEGAL_PAGES = [
  ["privacy", PrivacyPage, "Privacy Policy"],
  ["terms", TermsPage, "Terms of Service"],
  ["threat-model", ThreatModelPage, "Security Audit"],
];

beforeEach(() => {
  vi.clearAllMocks();
  getSession.mockResolvedValue(null);
  fetchUser.mockResolvedValue(null);
  getSuspensionAppealGrantStatus.mockResolvedValue({ valid: true });
});

describe("Turn 316 — the four public pages render the shared website frame", () => {
  it.each(LEGAL_PAGES)("wraps /%s in WebsiteLayout", (_slug, Page) => {
    render(<Page />);
    expectWebsiteFrame();
    expectSharedFooter();
    expectNoDashboardChrome();
  });

  it("wraps /appeal in WebsiteLayout", async () => {
    render(await AppealPage());
    expectWebsiteFrame();
    expectSharedFooter();
    expectNoDashboardChrome();
  });

  it("renders exactly one navbar and one footer, not one per page", () => {
    for (const [, Page] of LEGAL_PAGES) {
      const { unmount } = render(<Page />);
      expect(screen.getAllByRole("banner")).toHaveLength(1);
      expect(screen.getAllByRole("contentinfo")).toHaveLength(1);
      expect(
        screen.getAllByRole("navigation", { name: "Primary" }),
      ).toHaveLength(1);
      unmount();
    }
  });
});

describe("Turn 316 — page content survived the frame change", () => {
  it("keeps the privacy policy's eight sections", () => {
    render(<PrivacyPage />);
    expect(
      screen.getByRole("heading", { level: 1, name: "Privacy Policy" }),
    ).toBeInTheDocument();

    const headings = within(screen.getByRole("main"))
      .getAllByRole("heading", { level: 2 })
      .map((heading) => heading.textContent);
    expect(headings).toHaveLength(8);
    expect(headings[0]).toBe("Information We Collect");
    expect(headings.at(-1)).toBe("Contact");

    expect(screen.getByText(/Last updated: June 9, 2026/)).toBeInTheDocument();
    // Scope the badge to main: the shared footer also has a "Legal" column.
    expect(
      within(screen.getByRole("main")).getByText("Legal"),
    ).toBeInTheDocument();
  });

  it("keeps the terms of service's nine sections", () => {
    render(<TermsPage />);
    expect(
      screen.getByRole("heading", { level: 1, name: "Terms of Service" }),
    ).toBeInTheDocument();

    const headings = within(screen.getByRole("main"))
      .getAllByRole("heading", { level: 2 })
      .map((heading) => heading.textContent);
    expect(headings).toHaveLength(9);
    expect(headings[0]).toBe("Acceptance of Terms");
    expect(headings.at(-1)).toBe("Governing Law");
  });

  it("keeps the security audit's report and its unmet controls", () => {
    render(<ThreatModelPage />);
    expect(
      screen.getByRole("heading", { level: 1, name: "Security Audit" }),
    ).toBeInTheDocument();

    expect(
      screen.getByRole("heading", { name: "STRIDE Threat Model Summary" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Automated security incident response"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/automatically generated from the/),
    ).toBeInTheDocument();
  });

  it("records Sentry as active now that events have been received", () => {
    // The page used to carry "Sentry error tracking active (needs a configured
    // DSN)" as an unmet control, with a note to flip it only once an event had
    // actually been received. That has happened, in both projects, so the control
    // is met and the totals moved with it. The guard is inverted rather than
    // dropped: it now fails if the missing-DSN claim comes back, which is the
    // claim that would be false.
    render(<ThreatModelPage />);

    expect(
      screen.getByText(/Sentry error tracking active/),
    ).toBeInTheDocument();
    // A true label is not enough on its own: the entry could keep the label and
    // still be marked unmet, which is the same false claim pointing the other
    // way. Unmet entries are struck through (`app/threat-model/page.jsx:277-280`),
    // so this is what actually pins `pass: true`.
    expect(
      screen.getByText(/Sentry error tracking active/).className,
    ).not.toMatch(/line-through/);
    expect(
      screen.queryByText(/needs a configured DSN/),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Sentry error tracking integrated"),
    ).not.toBeInTheDocument();
    expect(screen.getAllByText("29/30").length).toBeGreaterThan(0);
    expect(screen.queryByText("28/30")).not.toBeInTheDocument();
    // The category counter is a separate field from the overall total, so it can
    // drift on its own: `score: 3` with the Sentry entry passed would render
    // "3/5 passed" beside four ticks. Nothing else in the suite reads it.
    expect(screen.getByText("4/5 passed")).toBeInTheDocument();
    expect(screen.queryByText("3/5 passed")).not.toBeInTheDocument();
  });

  it("keeps the appeal notice and its only route out", async () => {
    render(await AppealPage());
    expect(
      screen.getByRole("heading", { level: 1, name: "Account Suspended" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "How to Appeal" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/"Account Appeal"/)).toBeInTheDocument();

    // The notice keeps its own content-level link home. It is not website
    // chrome, so it was deliberately not removed with the duplicated navbar.
    expect(screen.getByRole("link", { name: /Back to home/i })).toHaveAttribute(
      "href",
      "/",
    );
  });

  it("keeps each page's metadata", () => {
    expect(privacyMetadata.title).toBe("Privacy Policy");
    expect(privacyMetadata.description).toMatch(/personal data/i);
    expect(termsMetadata.title).toBe("Terms of Service");
    expect(termsMetadata.description).toMatch(/terms and conditions/i);
    expect(threatModelMetadata.title).toBe("Security Audit");
    expect(threatModelMetadata.description).toMatch(/threat model/i);
  });

  it("drops the duplicated page-level chrome for good", () => {
    for (const [, Page] of LEGAL_PAGES) {
      const { unmount } = render(<Page />);

      // The old self-made footer line.
      expect(
        screen.queryByText(/All rights reserved/i),
      ).not.toBeInTheDocument();
      // The old self-made navbar's only action.
      expect(
        screen.queryByRole("link", { name: /^Back to Home$/i }),
      ).not.toBeInTheDocument();

      unmount();
    }
  });
});
