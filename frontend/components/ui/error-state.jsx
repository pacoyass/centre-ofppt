"use client";

import { AlertCircle } from "lucide-react";
import { useEffect } from "react";

/**
 * The error boundary every `error.jsx` renders — 6 of them, one per segment, for
 * all four roles.
 *
 * ## What was wrong
 *
 * This is the screen a user reaches when something has already gone wrong, and it
 * was the least legible surface in the product. Three separate contrast faults, all
 * of them the exact patterns the completed slices removed from their own screens:
 *
 * 1. `text-destructive` on `bg-destructive/10` — `--destructive` is `#b4453a`,
 *    **3.27:1** on the surface, under the 4.5:1 floor. `--topos-danger` is
 *    `#d3645a` at **4.88:1**.
 * 2. The detail line at `muted-foreground/60`, which composites to about **3.5:1**.
 * 3. `bg-primary text-primary-foreground` on the retry button — the legacy pair,
 *    with no visible focus ring at all for a keyboard user.
 *
 * ## Why `role="alert"` and not `role="status"`
 *
 * The boundary replaces content that failed, so it should be announced immediately
 * rather than waiting for a quiet moment in the screen reader's queue.
 *
 * The retry control keeps its exact label and behaviour: `reset()` is the App
 * Router's own error-boundary reset, and renaming or rewording it would change what
 * the button does without changing what it says.
 */
export function ErrorState({
  error,
  reset,
  title = "Something went wrong",
  message,
}) {
  useEffect(() => {
    console.error("[ErrorBoundary]", error);
  }, [error]);

  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center gap-4 px-6 py-32"
    >
      <div
        aria-hidden="true"
        className="flex size-12 items-center justify-center rounded-full bg-topos-danger-soft"
      >
        <AlertCircle className="size-6 text-topos-danger" />
      </div>

      <h2 className="font-topos-display text-lg font-semibold text-topos-ink">
        {title}
      </h2>

      <p className="max-w-md text-center text-sm text-topos-ink-muted">
        {message ||
          error?.message ||
          "An unexpected error occurred. Please try again."}
      </p>

      {reset ? (
        <button
          type="button"
          onClick={reset}
          className="mt-2 rounded-topos-2 bg-topos-brand px-4 py-2 text-sm font-medium text-topos-on-brand transition-colors hover:bg-topos-brand-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus motion-reduce:transition-none"
        >
          Try Again
        </button>
      ) : null}
    </div>
  );
}
