import { cn } from "@/lib/utils";

/**
 * EmptyState — the single "nothing here yet" surface.
 *
 * Props
 *   icon         component  optional icon component, rendered aria-hidden
 *   title        node       required
 *   description  node       optional
 *   action       node       optional CTA. Pass a real, working control or omit
 *                           it entirely — this primitive never renders a
 *                           decorative or non-functional button.
 *   className    string
 *
 * The caller supplies all copy. No placeholder rows, counts or sample records
 * are ever generated here.
 */
function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
  children,
}) {
  return (
    <div
      data-slot="empty-state"
      className={cn(
        "flex flex-col items-center justify-center gap-3 rounded-topos-3 border border-dashed border-topos-line bg-topos-surface-sunken px-6 py-12 text-center",
        className,
      )}
    >
      {Icon && (
        <span className="flex size-10 items-center justify-center rounded-topos-pill bg-topos-surface text-topos-ink-subtle">
          <Icon aria-hidden="true" className="size-5" />
        </span>
      )}

      <p className="text-sm font-medium text-topos-ink">{title}</p>

      {description && (
        <p className="max-w-[46ch] text-xs text-topos-ink-muted">
          {description}
        </p>
      )}

      {action}
      {children}
    </div>
  );
}

export { EmptyState };
