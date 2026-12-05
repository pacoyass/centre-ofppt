import Link from "next/link";

const LINKS = [
  { label: "Security audit", href: "/threat-model" },
  { label: "Privacy policy", href: "/privacy" },
  { label: "Terms of service", href: "/terms" },
];

/**
 * The security model, stated as mechanism rather than as reassurance.
 *
 * The previous copy ended with *"The workspace holds academic account data — not
 * grades or assessment records, which are not part of the platform yet."* Both
 * halves of that are now wrong: grades and assessment records are stored, and
 * saying otherwise on the homepage would be a false statement about data
 * handling. It is replaced by what is actually true — grades are stored, they
 * carry an audit trail, and a student cannot read one before it is published.
 */
export function SecuritySection() {
  return (
    <section
      id="security"
      className="scroll-mt-16 border-b border-topos-line bg-topos-surface-sunken"
    >
      <div className="mx-auto grid max-w-6xl gap-10 px-5 py-16 md:grid-cols-12 md:gap-0 md:px-8 md:py-24">
        <div className="md:col-span-7 md:pr-12">
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-topos-ink-subtle">
            Security model
          </p>
          <h2 className="mt-3 max-w-xl text-balance text-2xl font-semibold leading-snug tracking-[-0.02em] text-topos-ink md:text-3xl">
            Access that can be explained, and ended.
          </h2>
          <p className="mt-6 max-w-xl text-sm leading-relaxed text-topos-ink-muted md:text-base">
            Sign-in tokens are PASETO v4, not JWT. Refresh tokens are stored
            hashed, sessions can be revoked, and a second factor or a passkey
            stands between a stolen password and the account. Sensitive actions
            are written to the audit log.
          </p>
          <p className="mt-4 max-w-xl text-sm leading-relaxed text-topos-ink-muted">
            Assessment records are held under the same rule. A grade is written
            once, inside a locked transaction; a later score adjustment appends
            to a ledger instead of overwriting the record; and a student cannot
            read a result before its publication. Every one of those steps is
            audited.
          </p>
        </div>

        <div className="md:col-span-5 md:border-l md:border-topos-line md:pl-12">
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-topos-ink-subtle">
            Read more
          </p>
          <ul className="mt-4 divide-y divide-topos-line border-y border-topos-line">
            {LINKS.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  className="group flex items-center justify-between py-4 text-sm text-topos-ink transition-colors hover:text-topos-brand-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus motion-reduce:transition-none"
                >
                  {link.label}
                  <span
                    aria-hidden="true"
                    className="font-mono text-xs text-topos-ink-subtle transition-transform group-hover:translate-x-0.5 motion-reduce:transform-none motion-reduce:transition-none"
                  >
                    →
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
