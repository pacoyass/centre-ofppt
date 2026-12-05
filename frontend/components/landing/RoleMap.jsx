import Link from "next/link";

/**
 * The two doors into the course, and where each one actually lands.
 *
 * ## Why this is a directory and not a feature list
 *
 * This section used to enumerate what each side could do — four bullets per
 * side — directly above `CapabilityIndex`, which describes the same six
 * surfaces in cards. Two consecutive sections making the same six claims is the
 * clearest tell of a padded page, so one of them had to stop describing and
 * start indexing.
 *
 * What is left here is the part nothing else on the page says: **the two
 * populations sign in differently, and they land on different sets of real
 * routes.** A teacher signs in with an email, a password and a second factor and
 * gets index pages — all classes, all assessments, the whole appeal queue. A
 * student signs in with a student number and the temporary password issued to
 * them, and their results and appeals are reached *through* a specific attempt
 * or appeal. That asymmetry is in the routing, so it is stated in the footnote
 * rather than smoothed over — a note inside one panel would have unbalanced the
 * two halves.
 *
 * Every linked label below is a real route that exists in `app/`.
 */
const SIDES = [
  {
    id: "teacher",
    label: "From the professor's desk",
    credential: "An email address, a password, and a second factor.",
    destinations: [
      { text: "Classes", href: "/teacher/classes" },
      { text: "Assessments", href: "/teacher/assessments" },
      { text: "Appeals", href: "/teacher/appeals" },
    ],
    loginHref: "/auth/login?space=teacher",
    loginLabel: "Teacher Space",
  },
  {
    id: "student",
    label: "From a student's seat",
    credential: "A student number, and the temporary password issued to them.",
    destinations: [{ text: "Assessments", href: "/account/assessments" }],
    loginHref: "/auth/login?space=student",
    loginLabel: "Student Space",
  },
];

const LINK_CLASS =
  "rounded-topos-1 underline decoration-topos-line-strong decoration-1 underline-offset-4 transition-colors hover:text-topos-ink hover:decoration-topos-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus motion-reduce:transition-none";

export function RoleMap() {
  return (
    <section
      id="who"
      className="scroll-mt-16 border-b border-topos-line bg-topos-surface-sunken"
    >
      <div className="mx-auto max-w-6xl px-5 py-16 md:px-8 md:py-24">
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <h2 className="max-w-lg text-balance text-2xl font-semibold tracking-[-0.02em] text-topos-ink md:text-3xl">
            Two doors, and what is behind each
          </h2>
          <p className="max-w-sm text-sm leading-relaxed text-topos-ink-muted">
            One record, two windows on it. What a signed-in account may reach is
            decided by its role.
          </p>
        </div>

        {/* A rule between two halves rather than two cards: the two sides are one
            course, and cards would make them look like separate products. Each
            half is a flex column so the door can be pushed to the bottom — the
            two sides carry different amounts of text, and two doors that do not
            line up look like a mistake rather than a pair. */}
        <div className="mt-12 grid gap-px border border-topos-line bg-topos-line md:grid-cols-2">
          {SIDES.map((side) => (
            <div
              key={side.id}
              className="flex flex-col bg-topos-canvas p-6 md:p-9"
            >
              <h3 className="font-mono text-[10px] uppercase tracking-[0.18em] text-topos-ink-subtle">
                {side.label}
              </h3>
              <dl className="mt-6 space-y-4">
                <div className="flex flex-col gap-1 sm:flex-row sm:gap-4">
                  <dt className="shrink-0 font-mono text-[10px] uppercase tracking-[0.18em] text-topos-ink-subtle sm:w-28 sm:pt-1">
                    Signs in with
                  </dt>
                  <dd className="text-sm leading-relaxed text-topos-ink-muted">
                    {side.credential}
                  </dd>
                </div>

                <div className="flex flex-col gap-1 sm:flex-row sm:gap-4">
                  <dt className="shrink-0 font-mono text-[10px] uppercase tracking-[0.18em] text-topos-ink-subtle sm:w-28 sm:pt-1">
                    Opens
                  </dt>
                  <dd className="text-sm leading-relaxed text-topos-ink-muted">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      {side.destinations.map((destination, index) => (
                        <span
                          key={destination.href}
                          className="flex items-center gap-2"
                        >
                          {index > 0 ? (
                            <span
                              aria-hidden="true"
                              className="text-topos-ink-subtle"
                            >
                              ·
                            </span>
                          ) : null}
                          <Link
                            href={destination.href}
                            className={`inline-flex min-h-11 items-center sm:min-h-0 ${LINK_CLASS}`}
                          >
                            {destination.text}
                          </Link>
                        </span>
                      ))}
                    </span>
                  </dd>
                </div>
              </dl>
              {/* mt-auto pushes the door to the bottom of the taller panel;
                  pt-7 keeps a real gap on the panel that has no slack. */}
              <div className="mt-auto pt-7">
                <Link
                  href={side.loginHref}
                  className="inline-flex min-h-11 items-center rounded-topos-2 border border-topos-line-strong px-4 text-sm font-medium text-topos-ink transition-colors hover:border-topos-brand hover:text-topos-brand-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus motion-reduce:transition-none"
                >
                  {side.loginLabel}
                </Link>
              </div>
            </div>
          ))}
        </div>

        <p className="mt-8 max-w-3xl border-l-2 border-topos-brand pl-4 text-xs leading-relaxed text-topos-ink-muted">
          Signed out, those destinations open the sign-in page — the links above
          are the real routes, not illustrations of them. What a signed-in
          account may reach is decided by its role, and re-checked on the server
          for every request. Results and appeals are reached from a specific
          attempt or appeal, so there is no index route for either, on either
          side.
        </p>
      </div>
    </section>
  );
}
