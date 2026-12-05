"use client";

import { AlertTriangle } from "lucide-react";
import Link from "next/link";

import { StatTile } from "@/components/ui/stat-tile";
import { cn } from "@/lib/utils";

/**
 * Presentational primitives shared by the console's two overview pages:
 * `/superadmin` (Platform Overview) and `/superadmin/academic` (Academic
 * Overview). They were extracted from the single combined overview when Turn 307
 * split it in two, so neither page re-implements the other's markup.
 *
 * Nothing here fetches, aggregates or scores. The pages own their own data and
 * hand these components plain values.
 */

const DATE_FORMAT = { month: "short", day: "numeric", year: "numeric" };
const DATE_TIME_FORMAT = {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
};

export function formatDate(value) {
  return value
    ? new Date(value).toLocaleDateString("en-US", DATE_FORMAT)
    : "\u2014";
}

export function formatDateTime(value) {
  return value
    ? new Date(value).toLocaleString("en-US", DATE_TIME_FORMAT)
    : "\u2014";
}

/** `null`/`undefined` mean the backend did not supply the figure. */
export const isUnavailable = (value) => value === null || value === undefined;

export function SectionHeading({ title, description, aside }) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between sm:gap-4">
      <div className="flex min-w-0 flex-col gap-1">
        <h2 className="text-base font-semibold text-topos-ink">{title}</h2>
        {description ? (
          <p className="max-w-topos-prose text-xs leading-relaxed text-topos-ink-muted">
            {description}
          </p>
        ) : null}
      </div>
      {aside ? (
        <p className="shrink-0 font-topos-mono text-[11px] text-topos-ink-subtle">
          {aside}
        </p>
      ) : null}
    </div>
  );
}

export function Panel({ title, action, footer, children, className }) {
  return (
    <section
      className={cn(
        "flex flex-col rounded-topos-3 border border-topos-line bg-topos-surface",
        className,
      )}
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-topos-line px-5 py-4">
        <h3 className="text-sm font-semibold text-topos-ink">{title}</h3>
        {action}
      </div>
      <div className="min-h-0 flex-1">{children}</div>
      {footer ? (
        <p className="shrink-0 border-t border-topos-line px-5 py-3 text-xs leading-relaxed text-topos-ink-subtle">
          {footer}
        </p>
      ) : null}
    </section>
  );
}

/** Value tones for `StatLine`. `neutral` is the pre-existing look. */
const STATLINE_TONES = {
  neutral: "text-topos-ink",
  success: "text-topos-success",
  warning: "text-topos-warning",
  danger: "text-topos-danger",
};

/**
 * A label/value line. An unavailable value is printed as the word
 * "Unavailable" so it can never be read as a zero.
 *
 * `tone` colours the value according to its severity. It defaults to `neutral`,
 * so a caller that does not think about severity renders exactly what it did
 * before: a value is only coloured when a threshold decided it should be.
 */
export function StatLine({ label, value, hint, tone = "neutral" }) {
  const toneClass = STATLINE_TONES[tone] ?? STATLINE_TONES.neutral;

  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-topos-line py-2 last:border-b-0">
      <span className="text-xs text-topos-ink-muted">{label}</span>
      <span className={cn("shrink-0 text-xs font-semibold", toneClass)}>
        {isUnavailable(value) ? (
          <span className="font-normal text-topos-ink-subtle">Unavailable</span>
        ) : (
          <>
            {value}
            {hint ? (
              <span className="ml-1.5 font-normal text-topos-ink-subtle">
                {hint}
              </span>
            ) : null}
          </>
        )}
      </span>
    </div>
  );
}

/** A tile that drills into a route. Tiles without a destination stay static. */
export function MetricTile({ href, className, ...tile }) {
  if (!href) {
    return <StatTile {...tile} className={cn("h-full", className)} />;
  }

  return (
    <Link
      href={href}
      className="group block rounded-topos-3 focus-visible:ring-2 focus-visible:ring-topos-focus focus-visible:outline-none"
    >
      <StatTile
        {...tile}
        className={cn(
          "h-full transition-colors group-hover:border-topos-line-strong",
          className,
        )}
      />
    </Link>
  );
}

/**
 * A stated boundary rather than a placeholder: says why a category of data is
 * absent (or constrained) instead of showing a fake number or a silent gap.
 */
export function ScopeNote({ icon: Icon, title, children }) {
  return (
    <section className="flex flex-col gap-3 rounded-topos-3 border border-topos-line bg-topos-surface-sunken p-5 sm:flex-row sm:items-start sm:gap-4">
      <span
        aria-hidden="true"
        className="flex size-9 shrink-0 items-center justify-center rounded-topos-2 bg-topos-surface text-topos-ink-subtle"
      >
        <Icon className="size-4" />
      </span>
      <div className="flex min-w-0 flex-col gap-1.5">
        <h3 className="text-sm font-semibold text-topos-ink">{title}</h3>
        <p className="max-w-topos-prose text-xs leading-relaxed text-topos-ink-muted">
          {children}
        </p>
      </div>
    </section>
  );
}

/**
 * A retrieval failure, presented as such. Deliberately NOT an `EmptyState`:
 * "nothing exists" and "we could not ask" are different statements, and only
 * the first one may ever be rendered as a zero.
 */
export function UnavailableNote({ title, children }) {
  return (
    <div
      role="status"
      className="flex flex-col gap-3 rounded-topos-3 border border-dashed border-topos-line bg-topos-surface-sunken p-5 sm:flex-row sm:items-start sm:gap-4"
    >
      <span
        aria-hidden="true"
        className="flex size-9 shrink-0 items-center justify-center rounded-topos-2 bg-topos-surface text-topos-warning"
      >
        <AlertTriangle className="size-4" />
      </span>
      <div className="flex min-w-0 flex-col gap-1.5">
        <h3 className="text-sm font-semibold text-topos-ink">{title}</h3>
        <p className="max-w-topos-prose text-xs leading-relaxed text-topos-ink-muted">
          {children}
        </p>
      </div>
    </div>
  );
}
