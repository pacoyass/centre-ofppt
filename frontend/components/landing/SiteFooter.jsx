import Link from "next/link";

import { ToposWordmark } from "@/components/brand/ToposWordmark";

/**
 * Kept as its own quoted literal: the public-surface contract test asserts that
 * this file still reaches the login route, and a template with a query string
 * would not satisfy a plain `"/auth/login"` search.
 */
const LOGIN_HREF = "/auth/login";

/**
 * Three groups, not four link farms.
 *
 * The previous footer had a "Platform" column of `#anchors`, which duplicated the
 * header one line above it. A footer earns its space by carrying what a header
 * cannot: the two sign-in doors (which differ), the legal pages, and where the
 * work actually happens. Everything here resolves.
 */
const COLUMNS = [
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
    // Two doors, matching the header: the generic "Sign in" sent every visitor
    // to the email form, which is not where a student's first credential works.
    title: "Sign in",
    links: [
      { label: "Student Space", href: `${LOGIN_HREF}?space=student` },
      { label: "Teacher Space", href: `${LOGIN_HREF}?space=teacher` },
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
];

/**
 * The public website footer.
 *
 * `homeAnchors` mirrors `SiteHeader`: the section links point at ids that only
 * exist on `/`, so on any other page they link back to the homepage anchor
 * instead of nowhere.
 *
 * Colour stays in the 30% band — `topos-line` hairlines, `topos-ink` for the
 * wordmark, `topos-ink-muted` for the prose — because the accent is spent in the
 * hero and on the primary action, and a footer that competes pulls the eye away
 * from both.
 */
export function SiteFooter({ homeAnchors = false }) {
  const href = (value) =>
    homeAnchors || !value.startsWith("#") ? value : `/${value}`;

  return (
    <footer className="border-t border-topos-line bg-topos-canvas">
      <div className="mx-auto max-w-6xl px-5 py-14 md:px-8">
        <div className="grid gap-10 md:grid-cols-12">
          <div className="md:col-span-5">
            <ToposWordmark size="sm" />
            <p className="mt-4 max-w-xs text-sm leading-relaxed text-topos-ink-muted">
              An academic workspace for computer-networks teaching: classes,
              assessments, published results and appeals — with the record of
              who did what.
            </p>
          </div>

          {COLUMNS.map((column) => (
            <nav
              key={column.title}
              aria-label={column.title}
              className="md:col-span-2"
            >
              <h2 className="font-mono text-[10px] uppercase tracking-[0.18em] text-topos-ink-subtle">
                {column.title}
              </h2>
              <ul className="mt-3 space-y-2.5">
                {column.links.map((link) => (
                  <li key={link.href}>
                    <Link
                      href={href(link.href)}
                      className="rounded-topos-1 text-sm text-topos-ink-muted transition-colors hover:text-topos-ink focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-topos-focus motion-reduce:transition-none"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>

        <div className="mt-12 flex flex-col gap-2 border-t border-topos-line pt-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-topos-ink-subtle">
            TOPOS · academic workspace · 2026
          </p>
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-topos-ink-subtle">
            PASETO v4 · WebAuthn · server-side grading
          </p>
        </div>
      </div>
    </footer>
  );
}
