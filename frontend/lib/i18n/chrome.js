import { getTranslator } from "./index.js";

/**
 * The label set the public header renders.
 *
 * ## Why labels are assembled on the server and passed down
 *
 * `SiteHeader` is a Client Component, and `WebsiteLayout` cannot become an async
 * Server Component because `app/auth/error.jsx` — a client error boundary —
 * renders it. So the locale cannot be resolved inside the chrome. Two options
 * remained: bundle the catalogue into the client, or resolve on the server and
 * pass the finished strings down. This is the second: the client receives text,
 * not a translation layer, so the catalogue stays out of the public bundle.
 *
 * Every consumer keeps an English default, so a page that does not opt in renders
 * exactly what it rendered before this existed.
 */
export function getHeaderLabels(locale) {
  const t = getTranslator(locale);
  return {
    locale: t.locale,
    skipToContent: t("chrome.skipToContent"),
    primaryNav: t("chrome.primaryNav"),
    legalNav: t("chrome.legalNav"),
    nav: [
      {
        label: t("chrome.navPlatform"),
        href: "#platform",
        section: "platform",
      },
      { label: t("chrome.navWho"), href: "#who", section: "who" },
      { label: t("chrome.navHow"), href: "#how", section: "how" },
      {
        label: t("chrome.navSecurity"),
        href: "#security",
        section: "security",
      },
    ],
    legal: [
      { label: t("chrome.legalPrivacy"), href: "/privacy" },
      { label: t("chrome.legalTerms"), href: "/terms" },
      { label: t("chrome.legalSecurityAudit"), href: "/threat-model" },
    ],
    openWorkspace: t("chrome.openWorkspace"),
    studentSpace: t("chrome.studentSpace"),
    teacherSpace: t("chrome.teacherSpace"),
    openMenu: t("chrome.openMenu"),
    closeMenu: t("chrome.closeMenu"),
  };
}

/**
 * The label set the public footer renders.
 *
 * Same rule as the header: assembled on the server, passed down as props, with an
 * English default so an untranslated page is byte-identical to before.
 *
 * The three columns keep their `href`s here rather than in the component, for the
 * same reason as the header — a translated label cannot drift from its route.
 */
export function getFooterLabels(locale) {
  const t = getTranslator(locale);
  return {
    locale: t.locale,
    tagline: t("chrome.footerTagline"),
    meta: t("chrome.footerMeta"),
    tech: t("chrome.footerTech"),
    columns: [
      {
        title: t("chrome.footerSectionsTitle"),
        links: [
          { label: t("chrome.footerWhatItDoes"), href: "#platform" },
          { label: t("chrome.navWho"), href: "#who" },
          { label: t("chrome.navHow"), href: "#how" },
          { label: t("chrome.navSecurity"), href: "#security" },
        ],
      },
      {
        title: t("chrome.footerSignInTitle"),
        links: [
          {
            label: t("chrome.studentSpace"),
            href: "/auth/login?space=student",
          },
          {
            label: t("chrome.teacherSpace"),
            href: "/auth/login?space=teacher",
          },
        ],
      },
      {
        title: t("chrome.footerDocumentsTitle"),
        links: [
          { label: t("chrome.footerPrivacyPolicy"), href: "/privacy" },
          { label: t("chrome.footerTermsOfService"), href: "/terms" },
          { label: t("chrome.legalSecurityAudit"), href: "/threat-model" },
        ],
      },
    ],
  };
}

/** The English footer set, written out so the catalogue stays out of client code. */
export const DEFAULT_FOOTER_LABELS = {
  locale: "en",
  tagline:
    "An academic workspace for computer-networks teaching: classes, assessments, published results and appeals — with the record of who did what.",
  meta: "TOPOS · academic workspace · 2026",
  tech: "PASETO v4 · WebAuthn · server-side grading",
  columns: [
    {
      title: "Sections",
      links: [
        { label: "What it does", href: "#platform" },
        { label: "Who it is for", href: "#who" },
        { label: "How it works", href: "#how" },
        { label: "Security", href: "#security" },
      ],
    },
    {
      title: "Sign in",
      links: [
        { label: "Student Space", href: "/auth/login?space=student" },
        { label: "Teacher Space", href: "/auth/login?space=teacher" },
      ],
    },
    {
      title: "Documents",
      links: [
        { label: "Privacy policy", href: "/privacy" },
        { label: "Terms of service", href: "/terms" },
        { label: "Security audit", href: "/threat-model" },
      ],
    },
  ],
};

/**
 * The English default, written out rather than derived from `getHeaderLabels("en")`.
 *
 * Deriving it would pull the catalogue into every client component that imports
 * the header, which is the cost this design exists to avoid. The values are the
 * strings the component has always rendered.
 */
export const DEFAULT_HEADER_LABELS = {
  locale: "en",
  skipToContent: "Skip to content",
  primaryNav: "Primary",
  legalNav: "Legal and audit",
  nav: [
    { label: "Platform", href: "#platform", section: "platform" },
    { label: "Who it is for", href: "#who", section: "who" },
    { label: "How it works", href: "#how", section: "how" },
    { label: "Security", href: "#security", section: "security" },
  ],
  legal: [
    { label: "Privacy", href: "/privacy" },
    { label: "Terms", href: "/terms" },
    { label: "Security audit", href: "/threat-model" },
  ],
  openWorkspace: "Open workspace",
  studentSpace: "Student Space",
  teacherSpace: "Teacher Space",
  openMenu: "Open menu",
  closeMenu: "Close menu",
};
