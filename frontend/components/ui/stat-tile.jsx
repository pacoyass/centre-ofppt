import { cn } from "@/lib/utils";

/**
 * StatTile / StatGrid — the single way to present a measured value.
 *
 * These primitives never compute, estimate or invent a number: `value` is
 * rendered exactly as supplied. A `null`, `undefined` or empty value renders an
 * em dash plus a screen-reader-only "Not available", so missing data can never
 * be mistaken for zero.
 *
 * StatGrid props
 *   columns  1 | 2 | 3 | 4 | 6   (default 3)
 *
 * StatTile props
 *   label     node                  required
 *   value     string | number | null
 *   hint      node                  optional supporting line
 *   tone      "neutral" | "brand" | "success" | "warning" | "danger"
 *   icon      component             optional icon component, rendered aria-hidden
 *   footer    node                  optional slot (e.g. a real link)
 */
const VALUE_TONES = {
  neutral: "text-topos-ink",
  brand: "text-topos-brand",
  success: "text-topos-success",
  warning: "text-topos-warning",
  danger: "text-topos-danger",
};

const GRID_COLUMNS = {
  1: "grid-cols-1",
  2: "grid-cols-1 sm:grid-cols-2",
  3: "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3",
  4: "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4",
  // Console overviews read best as a single band of six. Single column below
  // 640px per §D.7, then 2 / 3 / 6 across.
  6: "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6",
};

function StatGrid({ columns = 3, className, children }) {
  return (
    <div
      data-slot="stat-grid"
      data-columns={columns}
      className={cn(
        "grid gap-4",
        GRID_COLUMNS[columns] ?? GRID_COLUMNS[3],
        className,
      )}
    >
      {children}
    </div>
  );
}

function StatTile({
  label,
  value,
  hint,
  tone = "neutral",
  icon: Icon,
  footer,
  className,
}) {
  const hasValue = value !== null && value !== undefined && value !== "";
  const resolvedTone = VALUE_TONES[tone] ? tone : "neutral";

  return (
    <div
      data-slot="stat-tile"
      data-tone={resolvedTone}
      className={cn(
        "flex flex-col gap-1 rounded-topos-3 border border-topos-line bg-topos-surface p-4",
        className,
      )}
    >
      <div className="flex items-center gap-2">
        {Icon && (
          <Icon aria-hidden="true" className="size-4 text-topos-ink-subtle" />
        )}
        <p className="text-xs font-medium tracking-[0.08em] text-topos-ink-subtle uppercase">
          {label}
        </p>
      </div>

      <p
        className={cn(
          "font-topos-display text-2xl leading-tight tabular-nums",
          VALUE_TONES[resolvedTone],
        )}
      >
        {hasValue ? (
          value
        ) : (
          <>
            <span className="sr-only">Not available</span>
            <span aria-hidden="true" className="text-topos-ink-subtle">
              —
            </span>
          </>
        )}
      </p>

      {hint && <p className="text-xs text-topos-ink-muted">{hint}</p>}
      {footer}
    </div>
  );
}

export { StatGrid, StatTile };
