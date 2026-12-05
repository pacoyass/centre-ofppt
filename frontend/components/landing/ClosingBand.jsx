import Link from "next/link";

/**
 * The closing band — one action, no second sales pitch.
 *
 * A signed-in visitor is sent to their own workspace; an anonymous one to the
 * sign-in page. The sentence under the heading is the product's actual audience,
 * which is narrower than "everyone": one professor's course.
 */
export function ClosingBand({ session, workspaceHref }) {
  return (
    <section className="border-b border-topos-line bg-topos-canvas">
      <div className="mx-auto flex max-w-6xl flex-col gap-7 px-5 py-16 md:flex-row md:items-end md:justify-between md:px-8">
        <div>
          <h2 className="max-w-md text-balance text-xl font-semibold tracking-[-0.02em] text-topos-ink md:text-2xl">
            One account. One record. One workspace.
          </h2>
          <p className="mt-3 max-w-md text-sm leading-relaxed text-topos-ink-muted">
            For a professor of computer networks and the students in his course.
          </p>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row">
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
        </div>
      </div>
    </section>
  );
}
