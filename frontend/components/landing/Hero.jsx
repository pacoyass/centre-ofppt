import Link from "next/link";

import { TopologyLattice } from "./TopologyLattice";

/**
 * The hero, and the thesis of the page.
 *
 * ## The claim
 *
 * A networks course is taught at a *plane* — a topology with deliberate links —
 * and TOPOS is where that plane becomes coursework. So the hero's right half is
 * that plane, tilted and turning (see `TopologyLattice`), and the left half is the
 * sentence the plane is illustrating. That is the one risk this page takes; every
 * other section stays quiet so it can carry.
 *
 * ## Colour, 60 / 30 / 10
 *
 * 60% neutral surface: `topos-canvas` behind, `topos-surface` inside the frame.
 * 30% structure: `topos-line` rules, `topos-ink` headlines, `topos-ink-muted`
 * body. 10% accent: the eyebrow's rule, the primary button, and the one node in
 * the lattice that carries the signal. Nothing else is allowed the accent.
 *
 * ## Truth in the copy
 *
 * The headline is the product's own claim and stays as written. The capabilities
 * are stated only where they exist — the academic surfaces (classes,
 * assessments, results, appeals) shipped, and the sections below say so; nothing
 * here promises a roadmap. No invented metric appears anywhere on this page.
 */
export function Hero({ session, workspaceHref }) {
  return (
    <section className="relative overflow-hidden border-b border-topos-line bg-topos-canvas">
      {/* A single soft wash behind the lattice, so the plane has air under it.
          Radial, not linear: a 45° linear gradient is the tell of a generated
          page, and this one has to sit behind a diagram. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-70"
        style={{
          background:
            "radial-gradient(120% 90% at 78% 18%, color-mix(in oklab, var(--topos-brand) 14%, transparent) 0%, transparent 62%)",
        }}
      />

      <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-5 pb-16 pt-14 md:grid-cols-12 md:gap-8 md:px-8 md:pb-24 md:pt-20">
        <div className="md:col-span-6 md:pr-8">
          <p className="flex items-center gap-2.5 font-mono text-[11px] uppercase tracking-[0.18em] text-topos-ink-muted">
            <span
              aria-hidden="true"
              className="h-1.5 w-6 bg-topos-brand"
              style={{ boxShadow: "0 0 0 1px var(--topos-brand-soft)" }}
            />
            Academic workspace · Réseaux informatiques
          </p>

          <h1 className="mt-6 text-balance font-topos-display text-[clamp(2.4rem,5.4vw,4.1rem)] font-semibold leading-[1.03] tracking-[-0.03em] text-topos-ink">
            The place where networks are taught.
          </h1>

          <p className="mt-6 max-w-xl text-pretty text-base leading-relaxed text-topos-ink-muted md:text-lg">
            TOPOS is the workspace used by a professor of computer networks and
            his students: classes and rosters, assessments that open and close
            on a server clock, published results, and an appeal that either side
            can follow — with a record of who did what.
          </p>

          <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:items-center">
            {session?.isAuth ? (
              <Link
                href={workspaceHref}
                className="inline-flex min-h-11 items-center justify-center rounded-topos-2 bg-topos-brand px-6 text-sm font-medium text-topos-on-brand transition-colors hover:bg-topos-brand-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus motion-reduce:transition-none"
              >
                Open workspace
              </Link>
            ) : (
              <Link
                href="/auth/login"
                className="inline-flex min-h-11 items-center justify-center rounded-topos-2 bg-topos-brand px-6 text-sm font-medium text-topos-on-brand transition-colors hover:bg-topos-brand-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus motion-reduce:transition-none"
              >
                Sign in
              </Link>
            )}

            {/* The second door, not a second flavour of the same one: a student's
                first credential is a student number and a temporary password, and
                that form is a different form. */}
            <Link
              href="/auth/login?space=student"
              className="inline-flex min-h-11 items-center justify-center rounded-topos-2 border border-topos-line-strong px-6 text-sm font-medium text-topos-ink transition-colors hover:border-topos-brand hover:text-topos-brand-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus motion-reduce:transition-none"
            >
              Student Space
            </Link>
          </div>

          <dl className="mt-10 grid grid-cols-3 gap-4 border-t border-topos-line pt-5">
            {[
              { term: "Sessions", detail: "PASETO v4" },
              { term: "Second factor", detail: "Passkeys · TOTP" },
              { term: "Grading", detail: "Server-side, audited" },
            ].map((item) => (
              <div key={item.term}>
                <dt className="font-mono text-[10px] uppercase tracking-[0.14em] text-topos-ink-subtle">
                  {item.term}
                </dt>
                <dd className="mt-1 text-sm text-topos-ink">{item.detail}</dd>
              </div>
            ))}
          </dl>
        </div>

        {/* The signature. On narrow screens this is a flat figure below the copy
            rather than beside it — see `TopologyLattice` for why. */}
        <div className="md:col-span-6 md:pl-4">
          <div className="relative rounded-topos-3 border border-topos-line bg-topos-surface/40 p-4 md:p-6">
            <TopologyLattice className="mx-auto max-w-[520px]" />
            <p className="mt-4 border-t border-topos-line pt-3 font-mono text-[10px] uppercase tracking-[0.16em] text-topos-ink-subtle">
              A topology is a syllabus: defined nodes, deliberate links.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
