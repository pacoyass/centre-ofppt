/**
 * UI Phase 2.1: the console rail widths Phase 0 reserved for this work.
 *
 * `globals.css` declares them as shell metrics —
 *
 *   --topos-rail-width: 4rem;       // 64px  collapsed rail
 *   --topos-nav-width: 15.5rem;     // 248px expanded rail
 *   --topos-topbar-height: 3.5rem;  // 56px  topbar
 *
 * — and every width CSS owns reads the custom property directly. The rail is
 * animated by Framer Motion, which interpolates numbers and cannot tween
 * between two `var()` strings, so those two values are mirrored here.
 *
 * The mirror is not left to drift: `theme-tokens.test.js` parses `globals.css`
 * and fails if these numbers stop matching the reserved tokens.
 */
export const SHELL_METRICS = Object.freeze({
  /** `--topos-rail-width` (4rem) — icon-only rail. */
  railCollapsed: 64,
  /** `--topos-nav-width` (15.5rem) — full rail. */
  navExpanded: 248,
});
