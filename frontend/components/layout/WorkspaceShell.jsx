"use client";

import { MotionConfig } from "framer-motion";
import { ChevronDown, LogOut, Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { logout } from "@/actions/auth";
import { ToposWordmark } from "@/components/brand/ToposWordmark";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { ModeToggle } from "@/components/theme-toggle";
import { monogramInitial } from "@/lib/monogram";
import { isNavItemActive } from "@/lib/nav/nav";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";

/**
 * The one focus treatment for the whole shell.
 *
 * Before this phase the shell had **no** `focus-visible` style on any nav link,
 * menu item or the mobile toggle: the only way to see where a keyboard user was
 * standing was to guess. Every interactive element in this file now uses this
 * class, so the ring cannot drift per element.
 */
const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus";

/** Accepts grouped nav (`[{ group, items }]`) or a flat link list. */
function normalizeLinks(navItems) {
  return (navItems || []).flatMap((entry) =>
    Array.isArray(entry.items) ? entry.items : [entry],
  );
}

/**
 * UI Phase 1: the horizontal shell for the teaching and trainee surfaces.
 *
 * This shell has no rail by construction — it never imports the console
 * `ConsoleShell`, so a teacher or student route cannot render admin navigation.
 */
/**
 * Framer's reduced-motion policy, scoped to this shell.
 *
 * Same reason as `ConsoleShell`: the policy used to be global, which put Framer
 * Motion on routes that never use it. This shell does not animate with Framer
 * itself, but the account screens it hosts do, so the policy stays available to
 * them.
 */
export default function WorkspaceShell(props) {
  return (
    <MotionConfig reducedMotion="user">
      <WorkspaceShellFrame {...props} />
    </MotionConfig>
  );
}

function WorkspaceShellFrame({
  navItems,
  accountMenu = [],
  user,
  title = "Workspace",
  children,
  notificationHref,
  workspaces = [],
  currentWorkspace = null,
}) {
  const pathname = usePathname();
  const [accountOpen, setAccountOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const accountButtonRef = useRef(null);
  const links = normalizeLinks(navItems);

  const initials = monogramInitial(user?.name, user?.email, "U");

  /**
   * Escape closes the account menu and returns focus to its trigger.
   *
   * The menu is a disclosure, not a modal, so closing it must not strand a
   * keyboard user inside it — which is what happened before: the only way out
   * was to tab through every item or click elsewhere.
   */
  useEffect(() => {
    if (!accountOpen) return undefined;

    const onKeyDown = (event) => {
      if (event.key !== "Escape") return;
      setAccountOpen(false);
      accountButtonRef.current?.focus();
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [accountOpen]);

  /**
   * UI Phase 2.0: nested routes stay active (see `lib/nav.js`), so a class page
   * three levels deep still shows "Classes" as the current destination.
   */
  const isActive = (href) => isNavItemActive(pathname, href);

  return (
    <div className="min-h-dvh bg-topos-canvas">
      <header className="sticky top-0 z-30 border-b border-border bg-topos-canvas">
        <div className="h-[var(--topos-topbar-height)] flex items-center gap-3 px-4 md:px-6">
          <button
            type="button"
            onClick={() => setMobileOpen((value) => !value)}
            aria-expanded={mobileOpen}
            aria-controls="workspace-mobile-nav"
            aria-label={mobileOpen ? "Close navigation" : "Open navigation"}
            className={`lg:hidden -ml-2 flex size-11 items-center justify-center rounded-topos-2 text-topos-ink-muted transition-colors hover:text-topos-ink ${FOCUS_RING}`}
          >
            {mobileOpen ? (
              <X className="w-4 h-4" />
            ) : (
              <Menu className="w-4 h-4" />
            )}
          </button>

          {/* The product mark, not a generic padlock: every other surface in the
              app already shows it, and the shell is the frame a student sees on
              every single page. The workspace name follows it, because "which
              workspace am I in" is the question the topbar exists to answer. */}
          <ToposWordmark href={links[0]?.href || "/"} size="sm" />

          {/* Below xl this label and its rule are dropped, not truncated: it
              repeats what the page heading already says, while the user's name
              in the account control is the stronger identity cue. Keeping both
              pushed the topbar past the viewport at 1024px. */}
          <span
            aria-hidden="true"
            className="hidden h-4 w-px bg-topos-line-strong xl:block"
          />

          <span className="hidden text-sm font-medium text-topos-ink-muted xl:block whitespace-nowrap">
            {title}
          </span>

          {/* The full rail needs 1024px: below it the topbar cannot hold the
              wordmark, five destinations, the bell, the theme switch and the
              account control at once, and at 768px it overflowed the viewport
              by 208px. Collapse to the drawer earlier rather than let the
              account control be pushed off-screen. */}
          <nav
            aria-label="Primary"
            className="hidden lg:flex items-center gap-1 ml-4 h-[var(--topos-topbar-height)]"
          >
            {links.map((item) => {
              const active = isActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`h-[var(--topos-topbar-height)] flex items-center px-3 text-sm transition-colors border-b-2 ${FOCUS_RING} ${
                    active
                      ? "text-topos-ink font-medium border-topos-brand"
                      : "text-topos-ink-muted border-transparent hover:text-topos-ink"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="flex-1" />

          <div className="flex items-center gap-3">
            <NotificationBell viewAllHref={notificationHref} />
            <ModeToggle variant="inline" />

            <div className="relative">
              <button
                ref={accountButtonRef}
                type="button"
                onClick={() => setAccountOpen((value) => !value)}
                aria-expanded={accountOpen}
                aria-haspopup="menu"
                aria-label="Account menu"
                className={`flex items-center gap-2 px-2 py-1.5 bg-topos-surface-sunken border border-topos-line hover:border-topos-line-strong transition-colors rounded-topos-2 ${FOCUS_RING}`}
              >
                <span className="size-6 bg-topos-brand-soft flex items-center justify-center rounded-topos-1 text-topos-brand-text text-[10px] font-bold">
                  {initials}
                </span>
                <span className="text-sm text-topos-ink hidden sm:block max-w-[140px] truncate">
                  {user?.name?.trim() || user?.email || "Account"}
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className={`w-3.5 h-3.5 text-topos-ink-subtle transition-transform ${accountOpen ? "rotate-180" : ""}`}
                />
              </button>

              {/* No drop shadow by rule (§D.5): a surface separates itself with
                  a rule and a tone step, not elevation. */}
              {accountOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-full mt-1 w-56 rounded-topos-2 bg-topos-surface border border-topos-line-strong z-50 py-1"
                >
                  {accountMenu.map((item) => (
                    <Link
                      key={item.href}
                      role="menuitem"
                      href={item.href}
                      onClick={() => setAccountOpen(false)}
                      className={`block px-4 py-2.5 text-sm text-topos-ink-muted hover:text-topos-ink hover:bg-topos-surface-sunken transition-colors ${FOCUS_RING}`}
                    >
                      {item.label}
                    </Link>
                  ))}

                  <WorkspaceSwitcher
                    workspaces={workspaces}
                    current={currentWorkspace}
                    variant="menu"
                    onNavigate={() => setAccountOpen(false)}
                  />

                  <form
                    action={logout}
                    className="border-t border-topos-line mt-1 pt-1"
                  >
                    <button
                      type="submit"
                      className={`w-full flex items-center gap-2 px-4 py-2.5 text-sm text-topos-ink-muted hover:text-topos-ink hover:bg-topos-surface-sunken transition-colors ${FOCUS_RING}`}
                    >
                      <LogOut className="w-4 h-4" aria-hidden="true" />
                      Sign out
                    </button>
                  </form>
                </div>
              )}
            </div>
          </div>
        </div>

        {mobileOpen && (
          <nav
            id="workspace-mobile-nav"
            aria-label="Primary"
            className="lg:hidden border-t border-topos-line bg-topos-surface px-2 py-2 space-y-0.5"
          >
            {links.map((item) => {
              const active = isActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setMobileOpen(false)}
                  className={`flex min-h-11 items-center rounded-topos-2 px-3 text-sm transition-colors ${FOCUS_RING} ${
                    active
                      ? "text-topos-ink font-medium bg-topos-brand-soft"
                      : "text-topos-ink-muted hover:text-topos-ink hover:bg-topos-surface-sunken"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}

            <div className="border-t border-topos-line mt-1 pt-1">
              {accountMenu.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  className={`flex min-h-11 items-center rounded-topos-2 px-3 text-sm text-topos-ink-muted hover:text-topos-ink hover:bg-topos-surface-sunken transition-colors ${FOCUS_RING}`}
                >
                  {item.label}
                </Link>
              ))}
              <form action={logout}>
                <button
                  type="submit"
                  className={`flex w-full min-h-11 items-center rounded-topos-2 px-3 text-left text-sm text-topos-ink-muted hover:text-topos-ink hover:bg-topos-surface-sunken transition-colors ${FOCUS_RING}`}
                >
                  Sign out
                </button>
              </form>
            </div>
          </nav>
        )}
      </header>

      <main className="mx-auto w-full max-w-topos-wide px-4 md:px-6 py-6 md:py-8">
        {children}
      </main>
    </div>
  );
}
