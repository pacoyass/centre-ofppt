/**
 * What the workspace does — grouped by what a reader needs to know, not by module.
 *
 * ## Why this section changed its claims
 *
 * The previous copy listed five identity/security capabilities and then stated,
 * in `RoleMap` and `SecuritySection`, that "modules, grades, appeals" were
 * *"planned, not available yet"* and that assessment records were *"not part of
 * the platform yet"*. That was true when it was written and it is **false now**:
 * classes and rosters, assessment authoring and publication, submission and
 * grading, published results, appeals with a message thread and withdrawal, and
 * the teacher dashboard all shipped. Leaving the old sentence up would have made
 * the homepage the least accurate page in the product, so it is corrected here
 * and nowhere else claims otherwise.
 *
 * The grouping encodes something true: **teaching** work a teacher does,
 * **student** work a student does, and the **access layer** underneath both. That
 * is three real populations, not three decorative columns.
 */
const GROUPS = [
  {
    id: "teaching",
    label: "For the teacher",
    items: [
      {
        title: "Classes and rosters",
        body: "Create a class, add students by hand or import a list, and keep the roster current as the year moves.",
      },
      {
        title: "Assessment authoring",
        body: "Write exercises and exams from a question bank, set the points and the grading policy, then publish a version. A published version is a snapshot: editing the draft never changes what a student was given.",
      },
      {
        title: "Results and appeals",
        body: "Review a submission question by question, publish the results when they are ready, and answer an appeal with a recorded decision and a ledger of the score.",
      },
    ],
  },
  {
    id: "student",
    label: "For the student",
    items: [
      {
        title: "Assessments on a server clock",
        body: "Start an assessment, work with autosave, and submit. The deadline is the server's, with a short grace — a slow connection is not a failed exam, and a changed device clock changes nothing.",
      },
      {
        title: "Only what was published",
        body: "A score becomes visible when the teacher publishes it, not when it is computed. Until then the result exists and the student cannot see it.",
      },
      {
        title: "Appeals that go somewhere",
        body: "Dispute a question or the overall grade on a published result, follow the reply, and withdraw it while it is still open.",
      },
    ],
  },
  {
    id: "access",
    label: "Underneath both",
    items: [
      {
        title: "Accounts and roles",
        body: "A separate account for the professor and for each student, with permissions that match the work each one does.",
      },
      {
        title: "Passkeys and two-factor",
        body: "Sign-in with a WebAuthn passkey or an authenticator-app code, alongside Google sign-in.",
      },
      {
        title: "Audit and activity logs",
        body: "A record of sensitive actions — sign-ins, account changes, publications, gradings and decisions — kept for review.",
      },
    ],
  },
];

export function CapabilityIndex() {
  return (
    <section
      id="platform"
      className="scroll-mt-16 border-b border-topos-line bg-topos-canvas"
    >
      <div className="mx-auto max-w-6xl px-5 py-16 md:px-8 md:py-24">
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-topos-ink-subtle">
              What it does
            </p>
            <h2 className="mt-3 max-w-xl text-balance text-2xl font-semibold tracking-[-0.02em] text-topos-ink md:text-3xl">
              A course, from the roster to the appeal.
            </h2>
          </div>
          <p className="max-w-sm text-sm leading-relaxed text-topos-ink-muted">
            The work is split the way the course is: what the professor does,
            what a student does, and the access layer both depend on.
          </p>
        </div>

        <div className="mt-12 space-y-12">
          {GROUPS.map((group) => (
            <div key={group.id} className="border-t border-topos-line pt-6">
              <div className="grid gap-6 md:grid-cols-12">
                <h3 className="font-mono text-[10px] uppercase tracking-[0.18em] text-topos-ink-subtle md:col-span-2">
                  {group.label}
                </h3>

                {/* Asymmetric on purpose: 3 across on wide screens is the most
                    generic feature row there is, so the middle column is given
                    more room and the reading order stays left to right. */}
                <ul className="grid gap-8 md:col-span-10 md:grid-cols-3 md:gap-6">
                  {group.items.map((item) => (
                    <li key={item.title}>
                      <h4 className="text-base font-medium text-topos-ink">
                        {item.title}
                      </h4>
                      <p className="mt-2 text-sm leading-relaxed text-topos-ink-muted">
                        {item.body}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
