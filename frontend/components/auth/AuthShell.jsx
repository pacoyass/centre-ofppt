import { MotionConfig } from "framer-motion";

/**
 * The content column of the public website frame, used by the `/auth` family.
 *
 * It is **not** a page frame any more (Turn 314). The website layout supplies
 * the navbar, the single `<main>` landmark and the footer; this column only
 * sets the reading width and rhythm of a sign-in, recovery, verification,
 * student first-login or invitation panel inside that website page.
 *
 * Sign-in, account recovery, password reset, e-mail verification, the student
 * first-login flow and invitation acceptance all share it, so those routes read
 * as one continuous surface rather than a set of pages that happen to sit under
 * `/auth`. Before this, each client carried a copy of this markup, and the
 * copies had already drifted: the invitation page used a different column width
 * from the rest.
 *
 * `actions` is the top-right slot. Public pages pass nothing; a page a
 * signed-in visitor can also reach (invitation acceptance) passes a single link
 * back to where that visitor actually belongs — the right destination depends
 * on the session, and this component must stay usable with no session at all.
 *
 * No navigation menu, ever: these pages are reachable without an account, so
 * exposing dashboard chrome here would either be a dead link or an
 * authorization bypass. §D.8 — colour never carries state alone; the column is
 * structure only.
 *
 * No hooks and no event handlers, so it renders from a Server Component and
 * from a client boundary alike.
 */
/**
 * Framer's reduced-motion policy for the sign-in family.
 *
 * Every `/auth` client — sign-in, recovery, reset, verification, student
 * first-login, invitation acceptance — animates through Framer and renders
 * inside this column, so this is where the policy belongs now that `Providers`
 * no longer carries it for the whole app.
 */
export default function AuthShell(props) {
  return (
    <MotionConfig reducedMotion="user">
      <AuthShellColumn {...props} />
    </MotionConfig>
  );
}

function AuthShellColumn({
  children,
  actions = null,
  className = "",
  widthClassName = "max-w-[420px]",
}) {
  return (
    <div
      className={`mx-auto w-full ${widthClassName} px-5 py-16 md:py-20 ${className}`.trim()}
    >
      {actions ? (
        <div className="mb-8 flex flex-wrap justify-end gap-3">{actions}</div>
      ) : null}

      {children}
    </div>
  );
}
