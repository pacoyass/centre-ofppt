import { cn } from "@/lib/utils";

/**
 * StatusPill — the only sanctioned pill-shaped chrome (shared with avatars).
 *
 * `tone` expresses meaning, never decoration. The pill renders exactly the
 * children it is given: it never derives, guesses or invents a status.
 *
 * Props
 *   tone       "neutral" | "brand" | "success" | "warning" | "danger" | "info"
 *   size       "default" | "sm"
 *   dot        boolean — renders an aria-hidden tone dot before the label
 *   className  string
 */
const STATUS_PILL_TONES = [
  "neutral",
  "brand",
  "success",
  "warning",
  "danger",
  "info",
];

const TONES = {
  neutral: "bg-topos-surface-sunken text-topos-ink-muted border-topos-line",
  brand: "bg-topos-brand-soft text-topos-ink border-topos-brand/30",
  success: "bg-topos-success-soft text-topos-ink border-topos-success/30",
  warning: "bg-topos-warning-soft text-topos-ink border-topos-warning/30",
  danger: "bg-topos-danger-soft text-topos-ink border-topos-danger/30",
  info: "bg-topos-info-soft text-topos-ink border-topos-info/30",
};

const DOTS = {
  neutral: "bg-topos-ink-subtle",
  brand: "bg-topos-brand",
  success: "bg-topos-success",
  warning: "bg-topos-warning",
  danger: "bg-topos-danger",
  info: "bg-topos-info",
};

const SIZES = {
  default: "px-2.5 py-0.5 text-xs",
  sm: "px-2 py-0.5 text-xs",
};

function StatusPill({
  tone = "neutral",
  size = "default",
  dot = false,
  className,
  children,
  ...props
}) {
  const resolved = TONES[tone] ? tone : "neutral";

  return (
    <span
      data-slot="status-pill"
      data-tone={resolved}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-topos-pill border font-medium whitespace-nowrap",
        TONES[resolved],
        SIZES[size] ?? SIZES.default,
        className,
      )}
      {...props}
    >
      {dot && (
        <span
          aria-hidden="true"
          className={cn("size-1.5 rounded-topos-pill", DOTS[resolved])}
        />
      )}
      {children}
    </span>
  );
}

export { STATUS_PILL_TONES, StatusPill };
