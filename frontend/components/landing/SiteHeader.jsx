"use client";

import { GraduationCap, Menu, ShieldCheck, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { ToposWordmark } from "@/components/brand/ToposWordmark";
import { DEFAULT_HEADER_LABELS } from "@/lib/i18n/chrome";

/**
 * Kept as its own quoted literal: the public-surface contract test asserts that
 * this file still reaches the login route, and a template with a query string
 * would not satisfy a plain `"/auth/login"` search. The two entry points append
 * `?space=...` to it.
 */
const LOGIN_HREF = "/auth/login";

// The navigation and legal links are no longer module constants: they arrive in
// `labels` (see `lib/i18n/chrome.js`), so a translated header cannot drift from
// the routes it points at. `DEFAULT_HEADER_LABELS` carries the English set.

/**
 * The public website header.
 *
 * ## One header, and it says where you are
 *
 * `homeAnchors` exists because the same header serves the homepage and every other
 * public page. The section links are `#id` anchors that only resolve on `/`, so
 * elsewhere they are prefixed with `/` instead of dead-ending. `usePathname` then
 * marks the current destination, because a public site with three legal pages and
 * no active state makes the reader check the URL to know where they are.
 *
 * ## Breakpoints: the rail needs 1024px, so it collapses at `lg`, not `md`
 *
 * The section nav and the two auth doors were `md` (`768px`) and the menu toggle
 * was `md:hidden`, so between 768px and 1023px the bar had to hold the wordmark,
 * four `whitespace-nowrap` section links and two `min-h-10` doors on one row with
 * no menu fallback. It did not fit: `documentElement.scrollWidth` measured **843px
 * against a 753px content box at 768px — a 90px horizontal overflow**, so the
 * whole page scrolled sideways and the doors sat off-screen. The controls now
 * collapse together at `lg` (1024px), which is the first width the rail actually
 * fits. This is the same fix `WorkspaceShell` needed in UI slice 2.
 *
 * The legal links are a further step out at `xl`: at `lg` the bar has room for the
 * four section links and the doors, not those plus three more labels.
 *
 * ## Colour, 60 / 30 / 10
 *
 * The bar is `topos-canvas` with a `topos-line` hairline — it belongs to the page,
 * it is not a floating widget. Links are `topos-ink-muted` and go to `topos-ink`
 * on hover; only the primary action carries `topos-brand`. The student and teacher
 * doors are outlines, so the accent stays on one control.
 */
export function SiteHeader({
  session,
  workspaceHref,
  homeAnchors = false,
  labels = DEFAULT_HEADER_LABELS,
}) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  // On `/` the section links are bare `#id` anchors; anywhere else they point
  // back at the homepage anchor rather than dead-ending on a page that has no
  // such element. One header either way — no page carries its own copy.
  //
  // The hrefs come from the label set rather than from a module constant so a
  // translated header cannot drift from the routes it points at.
  const nav = homeAnchors
    ? labels.nav
    : labels.nav.map((item) => ({ ...item, href: `/${item.href}` }));

  const linkClass =
    "whitespace-nowrap rounded-topos-1 px-0.5 text-sm text-topos-ink-muted transition-colors hover:text-topos-ink focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-topos-focus motion-reduce:transition-none";

  const isCurrent = (href) => pathname === href;

  return (
    <header className="sticky top-0 z-40 border-b border-topos-line bg-topos-canvas/95 backdrop-blur-sm">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50 focus:rounded-topos-1 focus:bg-topos-surface-raised focus:px-4 focus:py-2 focus:text-sm focus:text-topos-ink"
      >
        {labels.skipToContent}
      </a>

      <div className="mx-auto flex h-16 max-w-6xl items-center gap-7 px-5 md:px-8">
        <ToposWordmark />

        <nav
          aria-label={labels.primaryNav}
          className="hidden items-center gap-6 lg:flex"
        >
          {nav.map((item) => {
            // An in-page anchor is never the "current page"; only a real route
            // can be. Comparing a `#id` against `pathname` would always be
            // false anyway, so the check is explicit rather than incidental.
            const current = item.href.startsWith("/") && isCurrent(item.href);
            return (
              <a
                key={item.href}
                href={item.href}
                aria-current={current ? "true" : undefined}
                className={
                  current
                    ? "whitespace-nowrap rounded-topos-1 text-sm text-topos-ink focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-topos-focus"
                    : linkClass
                }
              >
                {item.label}
              </a>
            );
          })}
        </nav>

        <div className="flex-1" />

        {/* The legal pages are secondary and appear only at `xl`, where the bar
            has room for them as well as the section links and the doors. Every
            label here is `whitespace-nowrap`, so the bar shortens by dropping a
            whole group rather than by breaking phrases in half. */}
        <nav
          aria-label={labels.legalNav}
          className="hidden items-center gap-5 xl:flex"
        >
          {labels.legal.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isCurrent(item.href) ? "page" : undefined}
              className={
                isCurrent(item.href)
                  ? "whitespace-nowrap text-sm text-topos-ink focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-topos-focus"
                  : linkClass
              }
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="hidden items-center gap-2 lg:flex">
          {session?.isAuth ? (
            <Link
              href={workspaceHref}
              className="inline-flex min-h-10 items-center rounded-topos-2 bg-topos-brand px-4 text-sm font-medium text-topos-on-brand transition-colors hover:bg-topos-brand-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus motion-reduce:transition-none"
            >
              {labels.openWorkspace}
            </Link>
          ) : (
            <>
              {/*
                Two doors rather than one generic "Sign in". A student's first
                credential is a student number and a temporary password, and that
                form lives in the Student Space; a single link led everyone to the
                email form, where a temporary password can never work.
                `LOGIN_HREF` is kept as its own quoted string so the public-surface
                contract test still sees the login route reachable.
              */}
              <Link
                href={`${LOGIN_HREF}?space=student`}
                className="inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-topos-2 border border-topos-line-strong px-3 text-sm font-medium text-topos-ink transition-colors hover:border-topos-brand hover:text-topos-brand-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus motion-reduce:transition-none"
              >
                <GraduationCap aria-hidden="true" className="size-4" />
                {labels.studentSpace}
              </Link>
              <Link
                href={`${LOGIN_HREF}?space=teacher`}
                className="inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-topos-2 border border-topos-line-strong px-3 text-sm font-medium text-topos-ink transition-colors hover:border-topos-brand hover:text-topos-brand-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus motion-reduce:transition-none"
              >
                <ShieldCheck aria-hidden="true" className="size-4" />
                {labels.teacherSpace}
              </Link>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-controls="mobile-nav"
          aria-label={open ? labels.closeMenu : labels.openMenu}
          className="-mr-2 flex size-11 items-center justify-center rounded-topos-2 text-topos-ink-muted transition-colors hover:text-topos-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus lg:hidden motion-reduce:transition-none"
        >
          {open ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
      </div>

      {open ? (
        <nav
          id="mobile-nav"
          aria-label={labels.primaryNav}
          className="border-t border-topos-line bg-topos-surface px-5 py-3 lg:hidden"
        >
          <ul className="space-y-1">
            {nav.map((item) => (
              <li key={item.href}>
                <a
                  href={item.href}
                  onClick={() => setOpen(false)}
                  className="block rounded-topos-1 py-3 text-sm text-topos-ink-muted hover:text-topos-ink"
                >
                  {item.label}
                </a>
              </li>
            ))}
            {labels.legal.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  onClick={() => setOpen(false)}
                  className="block rounded-topos-1 py-3 text-sm text-topos-ink-muted hover:text-topos-ink"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-col gap-2 border-t border-topos-line pt-3">
            {session?.isAuth ? (
              <Link
                href={workspaceHref}
                className="inline-flex min-h-11 items-center justify-center rounded-topos-2 bg-topos-brand px-4 text-sm font-medium text-topos-on-brand"
              >
                {labels.openWorkspace}
              </Link>
            ) : (
              <>
                <Link
                  href={`${LOGIN_HREF}?space=student`}
                  onClick={() => setOpen(false)}
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-topos-2 border border-topos-line-strong px-4 text-sm font-medium text-topos-ink"
                >
                  <GraduationCap aria-hidden="true" className="size-4" />
                  {labels.studentSpace}
                </Link>
                <Link
                  href={`${LOGIN_HREF}?space=teacher`}
                  onClick={() => setOpen(false)}
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-topos-2 border border-topos-line-strong px-4 text-sm font-medium text-topos-ink"
                >
                  <ShieldCheck aria-hidden="true" className="size-4" />
                  {labels.teacherSpace}
                </Link>
              </>
            )}
          </div>
        </nav>
      ) : null}
    </header>
  );
}
