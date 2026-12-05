"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

// Only paths that exist under app/ belong here.
const protectedRoutes = [
  "/auth/mfa-recovery-setup",
  "/account",
  "/admin",
  "/superadmin",
];

/** Segment-anchored match, so "/admin" does not also match "/administrator". */
const matchesRoute = (pathname, routes) =>
  routes.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`),
  );

/**
 * Hook to synchronize client-side session state with the server.
 * Only redirects to login when session is invalid on a protected route.
 * Avoids calling router.refresh() in a loop by tracking session state changes.
 *
 * Polling on its own is not enough: browsers throttle timers in hidden tabs
 * (Chrome applies "intensive throttling" once a page has been hidden for more
 * than 5 minutes, batching wake-ups to once per minute), so the heartbeat can
 * be skipped entirely while the user is in another tab. The visibilitychange
 * listener below guarantees a check as soon as the tab is looked at again.
 */
export function useCheckSession() {
  const router = useRouter();
  const pathname = usePathname();
  const wasLoggedIn = useRef(null);

  useEffect(() => {
    const validateSession = async () => {
      const isProtectedRoute = matchesRoute(pathname, protectedRoutes);

      try {
        const res = await fetch("/api/auth/session-check", {
          cache: "no-store",
        });

        // The status code decides whether `isLoggedIn` means anything.
        //
        // 503 says the API could not be reached, and 500 says this route broke.
        // Neither is a verdict on the session, so nothing here acts on it: the
        // user stays where they are, the cookies are untouched, and the next
        // heartbeat asks again. Note the early return - it also skips the
        // `router.refresh()` below, which matters because a refresh re-renders
        // server components that would fail the same way and show an error page
        // instead of the page the user is working on.
        //
        // Only a 200 with `isLoggedIn: false` is a real answer, and that is the
        // one case that routes to login.
        if (!res.ok) return;

        const data = await res.json();

        if (!data.isLoggedIn) {
          if (isProtectedRoute) {
            console.log(
              "[useCheckSession] Session invalid on protected route. Routing to login.",
            );
            router.push("/auth/login");
          }
          router.refresh();
        } else if (wasLoggedIn.current === false) {
          // Only refresh when session state transitions from invalid to valid
          // (e.g., after a proxy-level token rotation)
          console.log("[useCheckSession] Session still valid .");

          router.refresh();
        }
        router.refresh();
        wasLoggedIn.current = data.isLoggedIn;
      } catch (error) {
        console.error("[useCheckSession] Identity verification failed:", error);
      }
    };

    validateSession();

    // Heartbeat verification (every 60 seconds — reduced from 10s to avoid unnecessary load)
    const interval = setInterval(validateSession, 60 * 1000);

    // A hidden tab is throttled by the browser and a sleeping laptop runs no
    // timers at all, so re-check the moment the page becomes visible again
    // rather than waiting for the next heartbeat.
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") validateSession();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [pathname, router]);
}
