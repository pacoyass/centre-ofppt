/**
 * The operating sequence — and it really is one.
 *
 * Numbered markers are only honest when the content is a sequence, so they are
 * kept here and dropped everywhere else on the page: these three steps happen in
 * this order, and step 3 is impossible without step 1.
 *
 * The middle step is where the course work lives, because that is what changes
 * when a term starts: an invitation becomes a class, a class becomes an
 * assessment, an assessment becomes a graded and published result.
 */
const STEPS = [
  {
    index: "01",
    title: "Create the class, invite the students",
    body: "The professor creates a class and adds its students — by hand or by importing a list. Each student gets an account and only the access that account carries.",
  },
  {
    index: "02",
    title: "Teach, assess, publish",
    body: "Assessments open and close on the server's clock. Answers autosave while the student works; submission grades inside one transaction. Nothing is visible to the student until the results are published.",
  },
  {
    index: "03",
    title: "Review the record",
    body: "Sessions can be inspected and revoked, publications and gradings are written to the audit log, and an appeal carries its own decision and score ledger.",
  },
];

export function HowItWorks() {
  return (
    <section
      id="how"
      className="scroll-mt-16 border-b border-topos-line bg-topos-canvas"
    >
      <div className="mx-auto max-w-6xl px-5 py-16 md:px-8 md:py-24">
        <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-topos-ink-subtle">
          Operating sequence
        </p>
        <h2 className="mt-3 max-w-lg text-balance text-2xl font-semibold tracking-[-0.02em] text-topos-ink md:text-3xl">
          From an empty term to an answered appeal.
        </h2>

        <ol className="mt-12 border-t border-topos-line">
          {STEPS.map((step) => (
            <li
              key={step.index}
              className="grid grid-cols-1 gap-3 border-b border-topos-line py-7 md:grid-cols-12 md:gap-6"
            >
              <span className="font-mono text-xs text-topos-brand-text md:col-span-1">
                {step.index}
              </span>
              <h3 className="text-base font-medium text-topos-ink md:col-span-4">
                {step.title}
              </h3>
              <p className="text-sm leading-relaxed text-topos-ink-muted md:col-span-7">
                {step.body}
              </p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
