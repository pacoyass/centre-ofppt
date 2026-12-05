import { ShieldAlert } from "lucide-react";
import Link from "next/link";
import { DocumentPageShell } from "@/components/public/DocumentPageShell";

/**
 * `/appeal` — the terminal state for a suspended account.
 *
 * ## What changed and why
 *
 * This page was a `"use client"` component that rendered a centred splash: a
 * hand-built icon circle, the title, and the appeal instructions inside a
 * `bg-card border-border rounded-xl` box. It had no state, no handler and no
 * data — the `"use client"` directive bought nothing and only pulled the page's
 * frame into the client bundle, so it is now a Server Component.
 *
 * The splash itself was the real problem. `min-h-full` on a child of a flex item
 * whose height is not definite does not fill anything, so the "centred" notice
 * was not reliably centred, and the page was a dead end with no shared frame or
 * heading hierarchy. It now uses the same document shell as the other public
 * pages: one `h1`, a real `h2` for the instructions, and one measured column.
 *
 * The danger tone is kept deliberately, and this is the one place on the public
 * site that earns it: an account suspension is a problem state, not decoration.
 * It uses `text-topos-danger` on `bg-topos-danger-soft`, not the old
 * `text-destructive` on `bg-destructive/10` — `--destructive` measures 3.27:1 on
 * the surface and fails AA at this size.
 *
 * ## What did not change
 *
 * Every word of the notice, the required subject line, the instruction to
 * include the account email address, and the "24–48 hours" response window are
 * reproduced verbatim. The only way out of the page remains the home link, which
 * is content-level navigation rather than website chrome.
 */
export default function AppealPage() {
  return (
    <DocumentPageShell eyebrow="Account" title="Account Suspended">
      {/* Capped to the prose measure so the panel's right edge lines up with
          the paragraphs below it rather than running the full container. The
          `text-sm` is what makes that true: `ch` resolves against the element's
          own font size, so without it the panel would measure 68ch at 16px and
          still overhang the 14px paragraphs by ~73px. */}
      <div className="flex max-w-[var(--topos-width-prose)] items-start gap-4 rounded-topos-3 border border-topos-line bg-topos-surface p-5 text-sm sm:p-6">
        <span
          aria-hidden="true"
          className="flex size-11 shrink-0 items-center justify-center rounded-full bg-topos-danger-soft text-topos-danger"
        >
          <ShieldAlert className="size-5" />
        </span>
        <p className="max-w-[var(--topos-width-prose)] text-sm/relaxed text-topos-ink-muted">
          Your account has been suspended. If you believe this was a mistake,
          please contact our support team to appeal this decision.
        </p>
      </div>

      <section className="mt-10">
        <h2 className="mb-3 font-topos-display text-lg font-semibold text-topos-ink">
          How to Appeal
        </h2>
        <p className="max-w-[var(--topos-width-prose)] text-sm/relaxed text-topos-ink-muted">
          Contact the platform administrator with the subject line{" "}
          <strong className="font-semibold text-topos-ink">
            "Account Appeal"
          </strong>{" "}
          and include your account email address and the reason you believe the
          suspension was in error.
        </p>
        <p className="mt-3 max-w-[var(--topos-width-prose)] text-sm/relaxed text-topos-ink-muted">
          Our team typically responds within 24–48 hours.
        </p>
      </section>

      <Link
        href="/"
        className="mt-10 inline-flex min-h-11 items-center rounded-topos-2 text-sm text-topos-ink-muted underline decoration-topos-line-strong decoration-1 underline-offset-4 transition-colors hover:text-topos-ink hover:decoration-topos-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus motion-reduce:transition-none"
      >
        Back to home
      </Link>
    </DocumentPageShell>
  );
}
