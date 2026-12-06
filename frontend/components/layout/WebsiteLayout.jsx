import { SiteFooter } from "@/components/landing/SiteFooter";
import { SiteHeader } from "@/components/landing/SiteHeader";
import { getPostLoginUrl } from "@/lib/auth/roles";

/**
 * The public website frame — one of TOPOS's three layout contexts.
 *
 * 1. Public website (this one): homepage, sign-in, account recovery, password
 *    reset, e-mail verification, student first login, invitation acceptance and
 *    every invitation terminal state, plus the `/auth` error and loading
 *    boundaries. Anonymous visitors see the website navbar and can leave for
 *    the login page; they never see dashboard chrome.
 * 2. Admin dashboard: `ConsoleShell` inside `app/{superadmin,admin}/layout.jsx`,
 *    behind `requireRole`. Those layouts own their rails.
 * 3. Workspace: `WorkspaceShell` inside `app/{teacher,account}/layout.jsx`.
 *
 * Why a component and not a route-group layout: `/`, `/auth/*`, `/privacy` and
 * `/appeal` do not share a path segment, so the App Router cannot give them one
 * layout without moving every route into a `(website)` group. The frame is
 * therefore rendered by each public page, from this single implementation —
 * one navbar, one footer, one `<main>`, no page carrying a copy.
 *
 * Deliberately no `"use client"`: `SiteHeader` is a client component, so this
 * wrapper works from a Server Component page and from the client-side
 * `app/auth/error.jsx` boundary alike.
 *
 * `session` only chooses the header's call to action ("Sign in" versus "Open
 * workspace"). It never selects navigation, never grants anything, and a
 * missing session is the normal anonymous case.
 */
export function WebsiteLayout({
  children,
  session = null,
  workspaceHref,
  homeAnchors = false,
  // Translated chrome, resolved on the server and passed in. SiteHeader is a
  // Client Component and this wrapper cannot become async (a client error
  // boundary renders it), so the strings travel as props rather than the
  // catalogue travelling into the public bundle.
  headerLabels,
  footerLabels,
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-topos-canvas">
      <SiteHeader
        session={session}
        workspaceHref={workspaceHref ?? getPostLoginUrl(session)}
        homeAnchors={homeAnchors}
        labels={headerLabels}
      />

      {/* The single main landmark for every public page. `SiteHeader`'s skip
          link targets `#main`; content components must not render another. */}
      <main id="main" className="flex-1">
        {children}
      </main>

      <SiteFooter homeAnchors={homeAnchors} labels={footerLabels} />
    </div>
  );
}

export default WebsiteLayout;
