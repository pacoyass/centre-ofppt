/**
 * The fallback every `loading.jsx` boundary renders — 15 of them, across all four
 * roles.
 *
 * ## Why it is a `role="status"`
 *
 * A bare spinner tells a screen-reader user nothing: the page simply appears to be
 * empty while it waits, with no indication that anything is coming. `role="status"`
 * makes the message a live region that is announced when it appears, without
 * stealing focus.
 *
 * ## Why the ink is a token, not `muted-foreground/50`
 *
 * `--topos-ink-muted` at full strength is 7.6:1 on the canvas; at `/50` it
 * composites to roughly **2.8:1**, well under the 4.5:1 AA floor for body text.
 * Every completed redesign slice removed this pattern from its own screens; this
 * file was outside all of them, so it kept the pattern for the whole product.
 *
 * The spinner is the only motion here, so it is the one thing that has to stop for
 * a `prefers-reduced-motion` user.
 */
export function LoadingState({ message = "Loading…", className = "" }) {
  return (
    <div
      role="status"
      className={`flex flex-col items-center justify-center gap-4 py-32 ${className}`}
    >
      <div
        aria-hidden="true"
        className="size-6 animate-spin rounded-full border-2 border-topos-line border-t-topos-brand motion-reduce:animate-none"
      />
      <p className="text-sm text-topos-ink-muted">{message}</p>
    </div>
  );
}
