import { cn } from "@/lib/utils";

/**
 * AlertPanel — the inline failure banner for a page whose read failed.
 *
 * Distinct from `ErrorState`, which is a full-page `py-32` error *boundary* and
 * owns a retry button wired to `reset()`. This is the smaller, in-page case: one
 * section or one record could not be loaded, the rest of the page still renders,
 * and recovery is a plain link.
 *
 * Before this primitive, six teacher pages each hand-rolled the same block, and
 * they had drifted: some used `text-destructive` + `bg-destructive/10`, others
 * `text-topos-danger`. Tone now comes from one place.
 *
 * Props
 *   tone          "danger" | "warning" — danger for a failed read, warning for a
 *                 partial/degraded one. Nothing else: an alert that is not
 *                 actually a problem trains people to ignore alerts.
 *   title         node — the sentence a person reads first
 *   children      node — the detail (usually the message the DAL returned)
 *   action        node — optional recovery control
 *   headingLevel  1 | 2 — 1 only when the alert IS the page's main heading
 *                 (`/teacher/classes/[classId]` renders it above an empty page);
 *                 2 when it sits under an existing `PageHeader` title.
 *   className     string
 */
const TONES = {
  danger: "border-topos-danger/40 bg-topos-danger-soft",
  warning: "border-topos-warning/40 bg-topos-warning-soft",
};

function AlertPanel({
  tone = "danger",
  title,
  children,
  action,
  headingLevel = 2,
  className,
}) {
  const Heading = headingLevel === 1 ? "h1" : "h2";

  return (
    <div
      role="alert"
      data-slot="alert-panel"
      data-tone={tone}
      className={cn(
        "rounded-topos-2 border px-4 py-3",
        TONES[tone] ?? TONES.danger,
        className,
      )}
    >
      <Heading className="text-sm font-semibold text-topos-ink">
        {title}
      </Heading>

      {children ? (
        <div className="mt-1.5 text-xs/relaxed text-topos-ink-muted">
          {children}
        </div>
      ) : null}

      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

export { AlertPanel };
