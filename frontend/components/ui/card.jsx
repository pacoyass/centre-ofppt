import { cn } from "@/lib/utils";

/**
 * TOPOS card surface.
 *
 * `variant` selects the material, never the meaning:
 *   surface — default panel resting on the canvas
 *   raised  — lifted panel (dialogs, popovers, the primary tile of a page)
 *   sunken  — recessed well (table headers, code blocks, inset groups)
 *
 * `size` keeps the original density switch ("default" | "sm") and drives the
 * shared `--card-spacing` variable consumed by the sub-components below.
 * `padding` is intentionally NOT a prop: spacing stays with `size` so that
 * header/content/footer keep a single consistent gutter.
 */
const CARD_VARIANTS = {
  surface: "bg-topos-surface border border-topos-line",
  raised: "bg-topos-surface-raised border border-topos-line shadow-topos-2",
  sunken: "bg-topos-surface-sunken border border-topos-line shadow-topos-1",
};

function Card({ className, variant = "surface", size = "default", ...props }) {
  return (
    <div
      data-slot="card"
      data-variant={variant}
      data-size={size}
      className={cn(
        "group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-topos-3 py-(--card-spacing) text-xs/relaxed text-topos-ink [--card-spacing:--spacing(4)] has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:[--card-spacing:--spacing(3)] data-[size=sm]:has-data-[slot=card-footer]:pb-0 *:[img:first-child]:rounded-topos-3 *:[img:last-child]:rounded-topos-3",
        CARD_VARIANTS[variant] ?? CARD_VARIANTS.surface,
        className,
      )}
      {...props}
    />
  );
}

function CardHeader({ className, ...props }) {
  return (
    <div
      data-slot="card-header"
      className={cn(
        "group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-topos-3 px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)",
        className,
      )}
      {...props}
    />
  );
}

function CardTitle({ className, ...props }) {
  return (
    <div
      data-slot="card-title"
      className={cn(
        "font-topos-display text-sm font-semibold text-topos-ink group-data-[size=sm]/card:text-sm",
        className,
      )}
      {...props}
    />
  );
}

function CardDescription({ className, ...props }) {
  return (
    <div
      data-slot="card-description"
      className={cn("text-xs/relaxed text-topos-ink-muted", className)}
      {...props}
    />
  );
}

function CardAction({ className, ...props }) {
  return (
    <div
      data-slot="card-action"
      className={cn(
        "col-start-2 row-span-2 row-start-1 self-start justify-self-end",
        className,
      )}
      {...props}
    />
  );
}

function CardContent({ className, ...props }) {
  return (
    <div
      data-slot="card-content"
      className={cn("px-(--card-spacing)", className)}
      {...props}
    />
  );
}

function CardFooter({ className, ...props }) {
  return (
    <div
      data-slot="card-footer"
      className={cn(
        "flex items-center rounded-topos-3 border-t border-topos-line p-(--card-spacing)",
        className,
      )}
      {...props}
    />
  );
}

export {
  CARD_VARIANTS,
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
};
