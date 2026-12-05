import { cn } from "@/lib/utils";

/**
 * §D.6 "ledger block".
 *
 * The audit lists a ledger block alongside the metric figure and the status
 * marker but defines no shape for it. Read in the context of Direction A
 * ("Registrar Ledger") and §D.5 (surfaces are separated by tone + rule, never
 * by shadow), it is the labelled key/value record block: a stack of
 * label → value rows separated by hairline rules, used to show the facts of a
 * single record (a user, a class, an invitation, a session).
 *
 * Built as a real `<dl>` so the label/value pairing is exposed to assistive
 * technology rather than being two decorative columns of text. HTML5 permits
 * `<div>` wrappers inside `<dl>` to group each `dt`/`dd` pair, which is what
 * `LedgerRow` emits.
 *
 * Interpretation note: this shape was inferred, not specified. If the owner
 * means a numeric debit/credit ledger instead, only this file changes.
 */

function Ledger({ className, ...props }) {
  return (
    <dl
      data-slot="ledger"
      className={cn(
        "divide-y divide-topos-line border-y border-topos-line",
        className,
      )}
      {...props}
    />
  );
}

function LedgerRow({ label, children, className, ...props }) {
  return (
    <div
      data-slot="ledger-row"
      className={cn(
        "flex items-baseline justify-between gap-4 py-2",
        className,
      )}
      {...props}
    >
      <dt className="text-xs text-topos-ink-muted">{label}</dt>
      {/* `min-w-0` + `break-words` so long values (emails, ids, URLs) wrap
          inside the row instead of forcing the block to scroll sideways. */}
      <dd className="min-w-0 text-right text-xs font-medium break-words text-topos-ink">
        {children}
      </dd>
    </div>
  );
}

function LedgerSection({ title, children, className, ...props }) {
  return (
    <section
      data-slot="ledger-section"
      className={cn("flex flex-col gap-1", className)}
      {...props}
    >
      {title ? (
        <h3 className="text-xs font-medium text-topos-ink-subtle">{title}</h3>
      ) : null}
      {children}
    </section>
  );
}

export { Ledger, LedgerRow, LedgerSection };
