import { cn } from "@/lib/utils";

/**
 * Skeleton — loading placeholders shaped like the content they stand in for.
 *
 * Purely decorative: every node is aria-hidden so assistive technology
 * announces the surrounding live region rather than the placeholder shapes.
 * The pulse is disabled under `prefers-reduced-motion`, and the project-wide
 * reduced-motion rule in globals.css damps it a second time.
 *
 * Props
 *   variant    "line" | "block" | "circle"
 *   className  string
 */
const VARIANTS = {
  line: "h-4 w-full rounded-topos-1",
  block: "h-24 w-full rounded-topos-3",
  circle: "size-8 rounded-topos-pill",
};

/** Builds stable, non-index keys for the fixed-size placeholder lists below. */
function placeholders(count, prefix) {
  return Array.from(
    { length: Math.max(1, count) },
    (_, position) => `${prefix}-${position}`,
  );
}

function Skeleton({ variant = "line", className, ...props }) {
  return (
    <span
      data-slot="skeleton"
      aria-hidden="true"
      className={cn(
        "block animate-pulse bg-topos-surface-sunken motion-reduce:animate-none",
        VARIANTS[variant] ?? VARIANTS.line,
        className,
      )}
      {...props}
    />
  );
}

/**
 * SkeletonText — stacked lines; the trailing line is shortened so the block
 * reads as text rather than as a filled rectangle.
 */
function SkeletonText({ lines = 3, className, lineClassName }) {
  return (
    <span
      data-slot="skeleton-text"
      className={cn("flex flex-col gap-2", className)}
    >
      {placeholders(lines, "skeleton-line").map((key, position) => (
        <Skeleton
          key={key}
          className={cn(position === lines - 1 && "w-2/3", lineClassName)}
        />
      ))}
    </span>
  );
}

/** SkeletonRows — table-shaped placeholder rows for collection pages. */
function SkeletonRows({ rows = 5, columns = 4, className }) {
  return (
    <span
      data-slot="skeleton-rows"
      className={cn("flex flex-col gap-3", className)}
    >
      {placeholders(rows, "skeleton-row").map((rowKey) => (
        <span key={rowKey} className="flex items-center gap-3">
          {placeholders(columns, `${rowKey}-cell`).map((cellKey) => (
            <Skeleton key={cellKey} className="flex-1" />
          ))}
        </span>
      ))}
    </span>
  );
}

export { Skeleton, SkeletonRows, SkeletonText };
