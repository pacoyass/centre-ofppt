/**
 * The English catalogue — the source locale.
 *
 * Every key in this file is the reference: `fr` and `ar` must carry the same keys
 * (a parity test enforces it), and a key missing from a translation falls back to
 * the English text here rather than to a key name or an empty string.
 *
 * Keep the namespaces small and nested. `common.*` is shell chrome that appears on
 * many screens; feature namespaces (`appeal.*`) start with the one page that is
 * selected as the translation pilot.
 *
 * Interpolation is `{name}` and is resolved by `translate()`; there is no
 * template language beyond that, deliberately — a catalogue is data, and data
 * that executes is a security surface.
 */
export const en = {
  common: {
    appName: "TOPOS",
    backToHome: "Back to home",
    loading: "Loading…",
    retryLater: "Please try again later.",
    // Label for the language switcher. The language *names* are endonyms and live
    // in the component, not here: "Français" must read as French to someone who
    // cannot read the current language.
    language: "Language",
  },
  /**
   * The public site chrome — the header's navigation, its two doors and its
   * accessible names.
   *
   * The `aria-label`s live here too, not only the visible text: a screen reader
   * hears the navigation's name before its links, so leaving them English in a
   * French page would announce the wrong language at the exact point the reader
   * needs orientation.
   */
  chrome: {
    skipToContent: "Skip to content",
    primaryNav: "Primary",
    legalNav: "Legal and audit",
    navPlatform: "Platform",
    navWho: "Who it is for",
    navHow: "How it works",
    navSecurity: "Security",
    legalPrivacy: "Privacy",
    legalTerms: "Terms",
    legalSecurityAudit: "Security audit",
    openWorkspace: "Open workspace",
    studentSpace: "Student Space",
    teacherSpace: "Teacher Space",
    openMenu: "Open menu",
    closeMenu: "Close menu",
    footerTagline:
      "An academic workspace for computer-networks teaching: classes, assessments, published results and appeals — with the record of who did what.",
    footerSectionsTitle: "Sections",
    footerSignInTitle: "Sign in",
    footerDocumentsTitle: "Documents",
    footerWhatItDoes: "What it does",
    footerPrivacyPolicy: "Privacy policy",
    footerTermsOfService: "Terms of service",
    footerMeta: "TOPOS · academic workspace · 2026",
    footerTech: "PASETO v4 · WebAuthn · server-side grading",
  },
  appeal: {
    // The neutral state shown to anyone without a valid private link. It must not
    // reveal that an account exists, so it names nothing and nobody.
    privateEyebrow: "Private page",
    privateTitle: "Private access",
    privateBody: "This page is available only through a valid private link.",
    invalidLink:
      "This private link is invalid or has expired. Request a new link from the account administrator.",
    continueHint:
      "Continue only if you opened this page from the message sent to your email address.",
    checkLink: "Check private link",
    checking: "Checking…",
    linkValid:
      "The private link is valid. Confirm to open the appeal instructions. This link can be used once.",
    openInstructions: "Open appeal instructions",
    opening: "Opening…",
    // Shown only once a valid grant is presented.
    suspendEyebrow: "Account",
    suspendTitle: "Account Suspended",
    suspendBody:
      "Your account has been suspended. If you believe this was a mistake, please contact our support team to appeal this decision.",
    howToAppeal: "How to Appeal",
    appealInstructionsBefore:
      "Contact the platform administrator with the subject line",
    // The subject line the student must use, emphasised in the page. It is its own
    // key so the emphasis stays in JSX: a catalogue holds text, never markup. The
    // quotes belong to the key because each language quotes differently — English
    // straight quotes, French guillemets, Arabic guillemets.
    appealSubjectLine: '"Account Appeal"',
    appealInstructionsAfter:
      "and include your account email address and the reason you believe the suspension was in error.",
    appealResponseTime: "Our team typically responds within 24–48 hours.",
  },
};
