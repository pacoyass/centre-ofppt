import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

/**
 * Slice 8 — the public documents' text is frozen.
 *
 * `/privacy`, `/terms` and `/threat-model` are not marketing copy: they carry
 * obligations, retention periods, a jurisdiction clause, control counts and a
 * disclosure of the one control that is not implemented. A redesign may change
 * how those words are laid out; it may not change the words. So this file pins
 * the text itself, exactly, one string per assertion — not a hash and not a
 * substring, because a hash hides what is protected and a substring lets a
 * clause be quietly deleted around it.
 *
 * The pinned values below were verified against the pre-rewrite implementation
 * before being recorded: the old and new components were both rendered and their
 * `<main>` text compared, which is how the only three differences were found and
 * audited — the summary tiles now read label-then-value, every control states its
 * status in words for assistive technology, and `/appeal` gained the shared
 * shell's "Account" eyebrow. Nothing else differs.
 *
 * How to change this file: a deliberate copy change means editing the page AND
 * the pinned string in the same commit. That is the point — it should be
 * impossible to alter a policy sentence without noticing.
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
  NotificationBell: () => null,
}));

vi.mock("@/components/theme-toggle", () => ({
  ModeToggle: () => null,
}));

import {
  fetchUser,
  getSession,
  getSuspensionAppealGrantStatus,
} from "@/actions/auth-queries";
import AppealPage from "@/app/appeal/page";
import PrivacyPage from "@/app/privacy/page";
import TermsPage from "@/app/terms/page";
import ThreatModelPage from "@/app/threat-model/page";

/** JSX folds source indentation into single spaces; compare on that footing. */
const normalize = (value) => (value ?? "").replace(/\s+/g, " ").trim();

function main() {
  return screen.getByRole("main");
}

/** `[h2, its paragraph]` pairs in document order. */
function proseSections() {
  return [...main().querySelectorAll("section")].map((section) => {
    const heading = section.querySelector("h2");
    return {
      title: normalize(heading?.textContent),
      content: normalize(heading?.nextElementSibling?.textContent),
    };
  });
}

function sectionByHeading(name) {
  return screen.getByRole("heading", { level: 2, name }).closest("section");
}

/** Card-scoped extraction, used for both card grids on the audit page. */
function cardsIn(section) {
  return [...section.querySelectorAll('[data-slot="card"]')].map((card) => ({
    title: normalize(card.querySelector("h3")?.textContent),
    hint: normalize(
      card.querySelector("h3")?.parentElement?.querySelector("span")
        ?.textContent,
    ),
    paragraphs: [...card.querySelectorAll("p")].map((p) =>
      normalize(p.textContent),
    ),
  }));
}

/**
 * A control row, reduced to its label: the leading ✓/✗ glyph (decorative, and
 * `aria-hidden`) and the trailing screen-reader status are stripped, so what is
 * compared is the audit's own words.
 */
function controlLabel(row) {
  return normalize(row.textContent)
    .replace(/^[\u2713\u2717]\s*/, "")
    .replace(/ \((not )?implemented\)$/, "");
}

function controlRows(section) {
  return [...section.querySelectorAll("li")];
}

beforeEach(() => {
  vi.clearAllMocks();
  getSession.mockResolvedValue(null);
  fetchUser.mockResolvedValue(null);
  getSuspensionAppealGrantStatus.mockResolvedValue({ valid: true });
});

it("keeps every word of the privacy policy", () => {
  render(<PrivacyPage />);

  expect(proseSections()).toEqual([
    {
      title: "Information We Collect",
      content:
        "We collect information you provide when creating an account, including your name, email address, and authentication credentials. We also collect device information, IP addresses, and usage patterns to ensure platform security and improve our services.",
    },
    {
      title: "How We Use Your Information",
      content:
        "Your information is used to provide and maintain your account, authenticate your identity, send security alerts, process password resets, and comply with legal obligations. We do not sell your personal data to third parties.",
    },
    {
      title: "Data Retention",
      content:
        "We retain your account data for as long as your account is active. Activity logs are retained for 90 days. You may request deletion of your account and associated data at any time by contacting our support team.",
    },
    {
      title: "Security Measures",
      content:
        "We implement industry-standard security measures including encryption at rest and in transit, regular security audits, and strict access controls. Passwords are hashed using Argon2id. Session tokens are rotated proactively.",
    },
    {
      title: "Third-Party Services",
      content:
        "We use Google for OAuth authentication. These services receive only the information necessary to verify your identity. We use Redis for session caching and BullMQ for background job processing.",
    },
    {
      title: "Your Rights",
      content:
        "You have the right to access, correct, or delete your personal data. You may export your data at any time. You can manage security settings, active sessions, and linked accounts from your account dashboard.",
    },
    {
      title: "Changes to This Policy",
      content:
        "We may update this policy as our platform evolves. Material changes will be communicated via email. Continued use of the platform after changes constitutes acceptance of the updated policy.",
    },
    {
      title: "Contact",
      content:
        "For privacy-related inquiries, contact the platform administrator. We respond to all requests within 30 days.",
    },
  ]);
});

it("keeps the privacy policy's effective date", () => {
  render(<PrivacyPage />);
  expect(normalize(main().textContent)).toContain("Last updated: June 9, 2026");
});

it("keeps every word of the terms of service", () => {
  render(<TermsPage />);

  expect(proseSections()).toEqual([
    {
      title: "Acceptance of Terms",
      content:
        "By accessing or using TOPOS, you agree to be bound by these Terms of Service. If you do not agree, you may not use the platform. We reserve the right to update these terms at any time with notice to registered users.",
    },
    {
      title: "Account Registration",
      content:
        "You must provide accurate and complete information when creating an account. You are responsible for maintaining the confidentiality of your credentials and for all activities under your account. You must notify us immediately of any unauthorized access.",
    },
    {
      title: "Acceptable Use",
      content:
        "You agree to use TOPOS only for lawful purposes. You may not use the platform to distribute malware, engage in phishing, violate others' privacy, or circumvent security measures. Automated scraping or unauthorized API access is prohibited.",
    },
    {
      title: "Security Responsibilities",
      content:
        "You are responsible for enabling multi-factor authentication, maintaining strong passwords, and keeping your recovery codes secure. We are not liable for breaches resulting from failure to follow security best practices.",
    },
    {
      title: "Service Availability",
      content:
        "We strive for 99.9% uptime but do not guarantee uninterrupted service. Planned maintenance will be announced in advance. We are not liable for damages arising from service interruptions beyond our reasonable control.",
    },
    {
      title: "Intellectual Property",
      content:
        "The TOPOS platform, including its code, design, and documentation, is proprietary. This license does not grant you any ownership rights. You may not reverse-engineer, copy, or redistribute the platform without written permission.",
    },
    {
      title: "Limitation of Liability",
      content:
        "TOPOS is provided 'as is' without warranties of any kind. We are not liable for indirect, incidental, or consequential damages arising from your use of the platform. Our total liability is limited to the fees paid in the 12 months preceding a claim.",
    },
    {
      title: "Termination",
      content:
        "We may suspend or terminate accounts for violations of these terms, extended inactivity, or at your request. Upon termination, your access ceases and data is retained per our Privacy Policy. You may export your data before account deletion.",
    },
    {
      title: "Governing Law",
      content:
        "These terms are governed by the laws of the State of California. Any disputes shall be resolved through binding arbitration in San Francisco, CA. You waive the right to participate in class-action lawsuits.",
    },
  ]);
});

it("keeps the audit's headline figures", () => {
  render(<ThreatModelPage />);

  expect(normalize(main().textContent)).toContain(
    "Comprehensive threat model and security control assessment for the TOPOS platform. Total score: 29/30 controls implemented.",
  );

  const tiles = [...main().querySelectorAll('[data-slot="stat-tile"]')].map(
    (tile) => ({
      label: normalize(tile.querySelector("p")?.textContent),
      value: normalize(tile.querySelectorAll("p")[1]?.textContent),
    }),
  );
  expect(tiles).toEqual([
    { label: "Controls Passed", value: "29/30" },
    { label: "Risk Level", value: "Low" },
    { label: "Last Assessment", value: "June 2026" },
  ]);
});

it("keeps every STRIDE entry and its mitigation", () => {
  render(<ThreatModelPage />);
  const stride = sectionByHeading("STRIDE Threat Model Summary");

  expect(normalize(stride.querySelector("p")?.textContent)).toBe(
    "Each threat category is assessed with mitigation strategies implemented.",
  );

  expect(
    cardsIn(stride).map((card) => ({
      threat: card.title,
      mitigation: card.paragraphs[0],
      status: card.paragraphs[1],
    })),
  ).toEqual([
    {
      threat: "Spoofing",
      mitigation: "Argon2id hashing, MFA, WebAuthn, OAuth",
      status: "Mitigated",
    },
    {
      threat: "Tampering",
      mitigation: "CSRF tokens, request signing, TLS 1.3",
      status: "Mitigated",
    },
    {
      threat: "Repudiation",
      mitigation: "Activity logs, audit trails, IP tracking",
      status: "Mitigated",
    },
    {
      threat: "Information Disclosure",
      mitigation: "Helmet CSP, encryption, Zod validation",
      status: "Mitigated",
    },
    {
      threat: "Denial of Service",
      mitigation: "Rate limiting, body size limits, Redis caching",
      status: "Mitigated",
    },
    {
      threat: "Elevation of Privilege",
      mitigation: "Role-based access, tenant isolation, session rotation",
      status: "Mitigated",
    },
  ]);
});

it("keeps every control, its category count, and the single unmet one", () => {
  render(<ThreatModelPage />);
  const controls = sectionByHeading("Control Implementation Details");
  const cards = cardsIn(controls);

  expect(cards.map((card) => `${card.title} ${card.hint}`)).toEqual([
    "Authentication 5/5 passed",
    "Session Management 5/5 passed",
    "API Security 5/5 passed",
    "Data Protection 5/5 passed",
    "Infrastructure 5/5 passed",
    "Monitoring & Response 4/5 passed",
  ]);

  // Each category's own list, in source order.
  const rows = controlRows(controls);
  expect(rows).toHaveLength(36);

  expect(
    [...controls.querySelectorAll('[data-slot="card"]')].map(
      (card) => card.querySelectorAll("li").length,
    ),
  ).toEqual([7, 6, 6, 6, 6, 5]);

  expect(rows.map(controlLabel)).toEqual([
    "Password hashing (Argon2id)",
    "Multi-factor authentication (TOTP)",
    "WebAuthn / Passkey support",
    "OAuth 2.0 (Google)",
    "Session token rotation",
    "Account lockout on repeated failures",
    "Rate-limited login endpoints",
    "HttpOnly + Secure + SameSite cookies",
    "Proactive token refresh before expiry",
    "Device fingerprinting on login",
    "Concurrent session revocation",
    "Session activity logging",
    "Remember-me token rotation",
    "CSRF token validation on mutations",
    "CORS whitelist (strict origins)",
    "Helmet security headers (CSP, HSTS, XFO)",
    "Request body size limit (1mb)",
    "Input validation (Zod schemas)",
    "Rate limiting (per-endpoint tiers)",
    "Encryption at rest (database-level)",
    "Encryption in transit (TLS 1.3)",
    "Secrets scanning prevention",
    "PII minimization in logs",
    "Data retention policies enforced",
    "Recovery code encryption",
    "Containerized deployment (Docker)",
    "Separate Redis for session caching",
    "Non-root user in containers",
    "Health check endpoints",
    "Graceful shutdown handling",
    "Dependency vulnerability scanning (Dependabot)",
    "Security alert emails on new device login",
    "Push notifications for security events",
    "Activity log with geolocation",
    "Sentry error tracking active",
    "Automated security incident response",
  ]);

  // Striking a control through is visual only, so the status is also stated in
  // words. Exactly one control is unmet, and it is the disclosed one.
  const unmet = rows.filter((row) =>
    / \(not implemented\)$/.test(normalize(row.textContent)),
  );
  expect(unmet).toHaveLength(1);
  expect(controlLabel(unmet[0])).toBe("Automated security incident response");
});

it("keeps the audit's closing disclosure", () => {
  render(<ThreatModelPage />);

  expect(normalize(main().textContent)).toContain(
    "This security audit is automatically generated from the platform's implemented controls. Controls are verified through automated scanning, integration tests, and manual review. The single unimplemented control (automated incident response) is planned for a future release. For vulnerability disclosures, please refer to our SECURITY.md policy.",
  );
});

it("keeps the appeal notice and its instructions", async () => {
  render(await AppealPage());

  expect(
    screen.getByRole("heading", { level: 1, name: "Account Suspended" }),
  ).toBeInTheDocument();
  expect(normalize(main().textContent)).toContain(
    "Your account has been suspended. If you believe this was a mistake, please contact our support team to appeal this decision.",
  );

  const how = screen.getByRole("heading", { level: 2, name: "How to Appeal" });
  const paragraphs = [...how.closest("section").querySelectorAll("p")].map(
    (p) => normalize(p.textContent),
  );
  expect(paragraphs).toEqual([
    'Contact the platform administrator with the subject line "Account Appeal" and include your account email address and the reason you believe the suspension was in error.',
    "Our team typically responds within 24–48 hours.",
  ]);

  // The quoted subject line is the instruction an administrator will match on.
  expect(screen.getByText(/"Account Appeal"/).tagName).toBe("STRONG");
  expect(screen.getByRole("link", { name: /Back to home/i })).toHaveAttribute(
    "href",
    "/",
  );
});
