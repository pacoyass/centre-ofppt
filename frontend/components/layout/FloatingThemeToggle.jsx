"use client";

import { usePathname } from "next/navigation";
import { ModeToggle } from "@/components/theme-toggle";
import { isShellRoute } from "@/lib/nav/nav";

/**
 * UI Phase 2.1: keeps the page-overlay theme control on the routes that have no
 * shell to host it.
 *
 * Phase 2.0 moved the control out of the root layout and into the two shell
 * topbars, which left the landing page, the auth flows, the legal pages and the
 * appeal route with no theme control at all. Those routes render no shell, so
 * nothing else can own one.
 *
 * This renders the overlay only outside the four shell trees, so a shell route
 * still has exactly one control (in its topbar) and a non-shell route keeps the
 * one it had. Both read the same provider — this adds no second theme state.
 */
export function FloatingThemeToggle() {
  const pathname = usePathname();

  if (isShellRoute(pathname)) return null;

  return <ModeToggle variant="floating" />;
}
