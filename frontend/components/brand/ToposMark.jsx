/**
 * TOPOS symbol: three placed nodes joined by two routed links inside a square
 * frame. Drawn with `currentColor` so it inherits the active theme.
 */
export function ToposMark({ className = "w-6 h-6", title }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : "true"}
      aria-label={title}
    >
      {title ? <title>{title}</title> : null}
      <rect
        x="1"
        y="1"
        width="22"
        height="22"
        stroke="currentColor"
        strokeWidth="1"
        opacity="0.35"
      />
      <path
        d="M6 7h6v6h6"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="square"
      />
      <path d="M6 7v10" stroke="currentColor" strokeOpacity="0.35" />
      <rect x="4.5" y="5.5" width="3" height="3" fill="currentColor" />
      <rect x="10.5" y="10.5" width="3" height="3" fill="currentColor" />
      <rect x="16.5" y="15.5" width="3" height="3" fill="currentColor" />
      <rect
        x="16.5"
        y="11.5"
        width="3"
        height="3"
        fill="currentColor"
        opacity="0.25"
      />
    </svg>
  );
}
