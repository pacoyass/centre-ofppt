"use client";

import { MotionConfig, motion } from "framer-motion";
import {
  Bell,
  ChevronLeft,
  GraduationCap,
  History,
  Key,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  User,
  Users,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { logout } from "@/actions/auth";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { ModeToggle } from "@/components/theme-toggle";
import { monogramInitial } from "@/lib/monogram";
import { isNavItemActive } from "@/lib/nav/nav";
import { SHELL_METRICS } from "@/lib/shell-metrics";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";

const ICON_MAP = {
  Bell,
  GraduationCap,
  Key,
  LayoutDashboard,
  Users,
  ShieldCheck,
  Mail,
  History,
  ShieldAlert,
  SlidersHorizontal,
  User,
  LogOut,
};

/**
 * Framer's reduced-motion policy, scoped to the console.
 *
 * It used to live in the root `Providers`, which put the whole of Framer Motion
 * on every route in the app — including the public pages, which animate with CSS
 * and never import it. The console is one of the three shells that actually host
 * Framer animations (the collapsing rail is a `motion.aside`), so the policy
 * belongs here: reduced motion is still honoured wherever Framer runs, and the
 * routes without Framer stop shipping 44 KB gzip of it.
 */
export default function ConsoleShell(props) {
  return (
    <MotionConfig reducedMotion="user">
      <ConsoleShellFrame {...props} />
    </MotionConfig>
  );
}

function ConsoleShellFrame({
  navItems,
  user,
  title = "Console",
  children,
  notificationHref = "/admin/notifications",
  workspaces = [],
  currentWorkspace = null,
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const pathname = usePathname();

  /**
   * UI Phase 2.0: nested routes stay active (see `lib/nav.js`). `href ===
   * pathname` left the rail blank on every route below the first segment.
   *
   * Every console entry now owns a distinct destination, so plain `isNavItemActive`
   * is enough and exactly one entry can ever claim `aria-current="page"`.
   */
  const isActive = (item) => isNavItemActive(pathname, item.href);

  return (
    <div className="relative min-h-screen bg-background">
      {/* Sidebar — Desktop (fixed) */}
      <motion.aside
        animate={{
          width: collapsed
            ? SHELL_METRICS.railCollapsed
            : SHELL_METRICS.navExpanded,
        }}
        transition={{ type: "spring", stiffness: 300, damping: 30 }}
        className="hidden md:flex flex-col fixed inset-y-0 left-0 z-10 border-r border-border bg-card shrink-0"
        style={{
          width: collapsed
            ? SHELL_METRICS.railCollapsed
            : SHELL_METRICS.navExpanded,
        }}
      >
        {/* Header. At the 64px rail only the seal fits alongside the padding,
            so when collapsed the seal is centred and the expand control moves
            to the topbar (below). */}
        <div
          className={`h-[var(--topos-topbar-height)] flex items-center border-b border-border shrink-0 ${
            collapsed ? "justify-center px-0" : "gap-3 px-4"
          }`}
        >
          <div className="w-7 h-7 flex items-center justify-center bg-primary shrink-0">
            <svg
              aria-hidden="true"
              className="w-4 h-4 text-primary-foreground"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"
              />
            </svg>
          </div>
          <motion.span
            animate={{ opacity: collapsed ? 0 : 1 }}
            className={`text-sm font-semibold text-foreground whitespace-nowrap overflow-hidden ${
              collapsed ? "w-0" : ""
            }`}
          >
            {title}
          </motion.span>
          {!collapsed && (
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              aria-label="Collapse navigation"
              className="ml-auto flex size-6 shrink-0 items-center justify-center rounded-topos-1 text-topos-ink-subtle transition-colors hover:text-topos-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Nav */}
        <nav
          aria-label="Main"
          className="flex-1 overflow-y-auto py-4 px-2 space-y-5 scrollbar-hide"
        >
          {navItems.map((section) => (
            <div key={section.group}>
              <motion.p
                animate={{
                  opacity: collapsed ? 0 : 1,
                  height: collapsed ? 0 : "auto",
                  marginBottom: collapsed ? 0 : 6,
                }}
                className="px-2 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground "
              >
                {section.group}
              </motion.p>
              <div className="space-y-0.5">
                {section.items.map((item) => {
                  const active = isActive(item);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      className={`relative flex items-center text-sm font-medium transition-colors ${
                        collapsed
                          ? "justify-center px-2 py-2 gap-0"
                          : "gap-3 px-3 py-2"
                      } ${
                        active
                          ? "text-foreground bg-primary/10"
                          : "text-muted-foreground hover:text-foreground hover:bg-secondary"
                      }`}
                      title={collapsed ? item.label : undefined}
                    >
                      {(() => {
                        const Icon = ICON_MAP[item.icon];
                        return Icon ? (
                          <Icon className="w-4 h-4 shrink-0" />
                        ) : null;
                      })()}
                      <motion.span
                        animate={{ opacity: collapsed ? 0 : 1 }}
                        className={`whitespace-nowrap overflow-hidden ${
                          collapsed ? "w-0" : ""
                        }`}
                      >
                        {item.label}
                      </motion.span>
                      {active && (
                        <motion.div
                          layoutId="active-nav"
                          className="absolute left-0 top-1 bottom-1 w-0.5 bg-primary"
                          transition={{
                            type: "spring",
                            stiffness: 300,
                            damping: 30,
                          }}
                        />
                      )}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Footer */}
        <div className="p-3 border-t border-border shrink-0">
          <WorkspaceSwitcher
            workspaces={workspaces}
            current={currentWorkspace}
            variant="rail"
            collapsed={collapsed}
          />
          <form action={logout}>
            <button
              type="submit"
              className="w-full flex items-center gap-3 px-3 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              <motion.span
                animate={{ opacity: collapsed ? 0 : 1 }}
                className="overflow-hidden whitespace-nowrap"
              >
                Logout
              </motion.span>
            </button>
          </form>
        </div>
      </motion.aside>

      {/* Mobile overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          {/* Deliberately literal black: an overlay scrim that dims the page
              behind the mobile drawer. A scrim must darken content in both
              themes; a themed surface colour would lighten it in light mode
              and stop reading as a modal barrier. */}
          <button
            type="button"
            aria-label="Close overlay"
            className="absolute inset-0 bg-black/60"
            onClick={() => setMobileOpen(false)}
          />
          <motion.aside
            initial={{ x: -SHELL_METRICS.navExpanded }}
            animate={{ x: 0 }}
            exit={{ x: -SHELL_METRICS.navExpanded }}
            className="relative w-[var(--topos-nav-width)] h-full bg-card border-r border-border flex flex-col"
          >
            <div className="h-[var(--topos-topbar-height)] flex items-center gap-3 px-4 border-b border-border">
              <div className="w-7 h-7 flex items-center justify-center bg-primary">
                <svg
                  aria-hidden="true"
                  className="w-4 h-4 text-primary-foreground"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"
                  />
                </svg>
              </div>
              <span className="text-sm font-semibold text-foreground">
                {title}
              </span>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="Close navigation"
                className="ml-auto flex size-8 items-center justify-center rounded-topos-1 text-topos-ink-muted transition-colors hover:text-topos-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>
            <nav
              aria-label="Main"
              className="flex-1 overflow-y-auto py-4 px-2 space-y-5"
            >
              {navItems.map((section) => (
                <div key={section.group}>
                  <p className="px-2 mb-1.5 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                    {section.group}
                  </p>
                  <div className="space-y-0.5">
                    {section.items.map((item) => {
                      const active = isActive(item);
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          aria-current={active ? "page" : undefined}
                          onClick={() => setMobileOpen(false)}
                          className={`flex items-center gap-3 px-3 py-2 text-sm font-medium transition-colors ${
                            active
                              ? "text-foreground bg-primary/10"
                              : "text-muted-foreground hover:text-foreground hover:bg-secondary"
                          }`}
                        >
                          {(() => {
                            const Icon = ICON_MAP[item.icon];
                            return Icon ? (
                              <Icon className="w-4 h-4 shrink-0" />
                            ) : null;
                          })()}
                          <span>{item.label}</span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>
            <div className="p-3 border-t border-border">
              <form action={logout}>
                <button
                  type="submit"
                  onClick={() => setMobileOpen(false)}
                  className="w-full flex items-center gap-3 px-3 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Logout
                </button>
              </form>
            </div>
          </motion.aside>
        </div>
      )}

      {/* Main */}
      <div
        className={`transition-all duration-300 ${
          collapsed
            ? "md:ml-[var(--topos-rail-width)]"
            : "md:ml-[var(--topos-nav-width)]"
        }`}
      >
        {/* Topbar */}
        <header
          className={`h-[var(--topos-topbar-height)] shrink-0 fixed top-0 right-0 z-10 border-b border-border bg-background flex items-center px-4 md:px-6 gap-4 ${
            collapsed
              ? "left-0 md:left-[var(--topos-rail-width)] md:w-[calc(100%-var(--topos-rail-width))]"
              : "left-0 md:left-[var(--topos-nav-width)] md:w-[calc(100%-var(--topos-nav-width))]"
          }`}
        >
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation"
            className="flex size-8 items-center justify-center rounded-topos-1 text-topos-ink-muted transition-colors hover:text-topos-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus md:hidden"
          >
            <Menu className="w-4 h-4" />
          </button>

          {/* At the 64px rail the seal is the only thing the rail header can
              hold, so the expand control lives here instead. */}
          {collapsed && (
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              aria-label="Expand navigation"
              className="hidden md:flex size-8 items-center justify-center rounded-topos-1 text-topos-ink-muted transition-colors hover:text-topos-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus"
            >
              <ChevronLeft className="w-4 h-4 rotate-180" />
            </button>
          )}

          <div className="flex-1" />

          <div className="flex items-center gap-3">
            <NotificationBell viewAllHref={notificationHref} />
            <ModeToggle variant="inline" />
            <div className="w-7 h-7 bg-primary/20 flex items-center justify-center text-topos-brand-text text-xs font-bold shrink-0">
              {monogramInitial(user?.name, user?.email, "A")}
            </div>
            <span className="text-sm text-muted-foreground hidden sm:block truncate max-w-[120px]">
              {user?.name?.trim() || user?.email || "Admin"}
            </span>
          </div>
        </header>

        {/* Page content */}
        <main className="px-6 pb-6 lg:px-8 lg:pb-8 mt-16 transition-all duration-300">
          {children}
        </main>
      </div>
    </div>
  );
}
