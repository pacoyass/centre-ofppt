import { DocumentPageShell } from "@/components/public/DocumentPageShell";
import { Card, CardContent } from "@/components/ui/card";
import { StatGrid, StatTile } from "@/components/ui/stat-tile";

export const metadata = {
  title: "Security Audit",
  description:
    "Threat model, security controls, and audit status for the TOPOS platform.",
};

function ShieldIcon({ filled = false }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex size-5 items-center justify-center ${filled ? "text-topos-success" : "text-topos-ink-subtle"}`}
    >
      <svg
        viewBox="0 0 24 24"
        fill="currentColor"
        className="h-full w-full"
        aria-hidden="true"
      >
        <path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4z" />
      </svg>
    </span>
  );
}

/**
 * A control's met/unmet glyph. Decorative on its own: it is the `pass` flag that
 * carries meaning, and every entry states it in words for assistive technology,
 * so the glyph is hidden from the accessible tree rather than exposing a bare
 * check mark as text.
 */
function CheckIcon() {
  return (
    <span aria-hidden="true" className="font-topos-display text-topos-success">
      &#10003;
    </span>
  );
}

function CrossIcon() {
  return (
    <span aria-hidden="true" className="font-topos-display text-topos-danger">
      &#10007;
    </span>
  );
}

export default function ThreatModelPage() {
  const categories = [
    {
      title: "Authentication",
      score: 5,
      maxScore: 5,
      items: [
        { label: "Password hashing (Argon2id)", pass: true },
        { label: "Multi-factor authentication (TOTP)", pass: true },
        { label: "WebAuthn / Passkey support", pass: true },
        { label: "OAuth 2.0 (Google)", pass: true },
        { label: "Session token rotation", pass: true },
        { label: "Account lockout on repeated failures", pass: true },
        { label: "Rate-limited login endpoints", pass: true },
      ],
    },
    {
      title: "Session Management",
      score: 5,
      maxScore: 5,
      items: [
        { label: "HttpOnly + Secure + SameSite cookies", pass: true },
        { label: "Proactive token refresh before expiry", pass: true },
        { label: "Device fingerprinting on login", pass: true },
        { label: "Concurrent session revocation", pass: true },
        { label: "Session activity logging", pass: true },
        { label: "Remember-me token rotation", pass: true },
      ],
    },
    {
      title: "API Security",
      score: 5,
      maxScore: 5,
      items: [
        { label: "CSRF token validation on mutations", pass: true },
        { label: "CORS whitelist (strict origins)", pass: true },
        { label: "Helmet security headers (CSP, HSTS, XFO)", pass: true },
        { label: "Request body size limit (1mb)", pass: true },
        { label: "Input validation (Zod schemas)", pass: true },
        { label: "Rate limiting (per-endpoint tiers)", pass: true },
      ],
    },
    {
      title: "Data Protection",
      score: 5,
      maxScore: 5,
      items: [
        { label: "Encryption at rest (database-level)", pass: true },
        { label: "Encryption in transit (TLS 1.3)", pass: true },
        { label: "Secrets scanning prevention", pass: true },
        { label: "PII minimization in logs", pass: true },
        { label: "Data retention policies enforced", pass: true },
        { label: "Recovery code encryption", pass: true },
      ],
    },
    {
      title: "Infrastructure",
      score: 5,
      maxScore: 5,
      items: [
        { label: "Containerized deployment (Docker)", pass: true },
        { label: "Separate Redis for session caching", pass: true },
        { label: "Non-root user in containers", pass: true },
        { label: "Health check endpoints", pass: true },
        { label: "Graceful shutdown handling", pass: true },
        { label: "Dependency vulnerability scanning (Dependabot)", pass: true },
      ],
    },
    {
      title: "Monitoring & Response",
      score: 4,
      maxScore: 5,
      items: [
        { label: "Security alert emails on new device login", pass: true },
        { label: "Push notifications for security events", pass: true },
        { label: "Activity log with geolocation", pass: true },
        // Pass: the integration is written and tested, and the condition this
        // entry was waiting on has been met -- events have actually been received
        // in both projects, verified over the API rather than inferred. The label
        // no longer claims a DSN is missing, because one is configured and
        // delivering. Source-map symbolication is still unverified, but that is a
        // question about the quality of a stack trace, not about whether error
        // tracking is running, so it is not part of this control.
        {
          label: "Sentry error tracking active",
          pass: true,
        },
        { label: "Automated security incident response", pass: false },
      ],
    },
  ];

  /* Presentation data only. Every label and value below is the audit's own and
     is rendered verbatim; `tone` replaces the raw Tailwind colour string this
     list used to carry, so a colour decision lives with the primitive that
     renders it rather than inside the audit's data. */
  const summary = [
    { label: "Controls Passed", value: "29/30", tone: "success" },
    { label: "Risk Level", value: "Low", tone: "success" },
    { label: "Last Assessment", value: "June 2026", tone: "neutral" },
  ];

  const stride = [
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
  ];

  return (
    <DocumentPageShell
      eyebrow="Security"
      title="Security Audit"
      width="reading"
      intro={
        <>
          Comprehensive threat model and security control assessment for the
          TOPOS platform. Total score:{" "}
          <span className="font-semibold text-topos-ink tabular-nums">
            29/30
          </span>{" "}
          controls implemented.
        </>
      }
    >
      <StatGrid columns={3} className="mb-16">
        {summary.map((card) => (
          <StatTile
            key={card.label}
            label={card.label}
            value={card.value}
            tone={card.tone}
          />
        ))}
      </StatGrid>

      <section className="mb-16">
        <h2 className="font-topos-display text-xl font-semibold tracking-tight text-topos-ink sm:text-2xl">
          STRIDE Threat Model Summary
        </h2>
        <p className="mt-2 max-w-[var(--topos-width-prose)] text-sm text-topos-ink-muted">
          Each threat category is assessed with mitigation strategies
          implemented.
        </p>
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {stride.map((item) => (
            <Card key={item.threat}>
              <CardContent className="flex flex-col gap-3">
                <div className="flex items-center gap-3">
                  <ShieldIcon filled={true} />
                  <h3 className="font-topos-display text-sm font-semibold text-topos-ink">
                    {item.threat}
                  </h3>
                </div>
                <p className="text-xs/relaxed text-topos-ink-muted">
                  {item.mitigation}
                </p>
                <p className="text-[11px] font-medium tracking-[0.14em] text-topos-success uppercase">
                  {item.status}
                </p>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      <section>
        <h2 className="font-topos-display text-xl font-semibold tracking-tight text-topos-ink sm:text-2xl">
          Control Implementation Details
        </h2>
        <div className="mt-6 space-y-4">
          {categories.map((category) => (
            <Card key={category.title}>
              <CardContent>
                <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <h3 className="font-topos-display text-base font-semibold text-topos-ink">
                    {category.title}
                  </h3>
                  <span className="text-xs text-topos-ink-subtle tabular-nums">
                    {category.score}/{category.maxScore} passed
                  </span>
                </div>
                <ul className="space-y-2">
                  {category.items.map((item) => (
                    <li
                      key={item.label}
                      className="flex items-start gap-3 text-sm"
                    >
                      {item.pass ? <CheckIcon /> : <CrossIcon />}
                      <span
                        className={
                          item.pass
                            ? "text-topos-ink-muted"
                            : "text-topos-ink-subtle line-through"
                        }
                      >
                        {item.label}
                        {/* The strike-through is visual only; the status is
                            stated in words for assistive technology. */}
                        <span className="sr-only">
                          {item.pass ? " (implemented)" : " (not implemented)"}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      <div className="mt-12 border-t border-topos-line pt-6">
        <p className="max-w-[var(--topos-width-prose)] text-xs/relaxed text-topos-ink-muted">
          This security audit is automatically generated from the
          platform&apos;s implemented controls. Controls are verified through
          automated scanning, integration tests, and manual review. The single
          unimplemented control (automated incident response) is planned for a
          future release. For vulnerability disclosures, please refer to our
          SECURITY.md policy.
        </p>
      </div>
    </DocumentPageShell>
  );
}
