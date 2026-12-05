import Link from "next/link";
import { ToposMark } from "./ToposMark";

const SIZES = {
  sm: { mark: "w-5 h-5", text: "text-sm tracking-[0.18em]" },
  md: { mark: "w-6 h-6", text: "text-base tracking-[0.18em]" },
  lg: { mark: "w-8 h-8", text: "text-xl tracking-[0.2em]" },
};

/**
 * TOPOS wordmark. The mark carries the brand; the name is set in spaced
 * capitals so it reads as a technical institute mark, not a startup logo.
 */
export function ToposWordmark({
  href = "/",
  size = "md",
  className = "",
  showMark = true,
}) {
  const scale = SIZES[size] ?? SIZES.md;

  return (
    <Link
      href={href}
      className={`inline-flex items-center gap-2.5 text-foreground ${className}`}
      aria-label="TOPOS — home"
    >
      {showMark ? <ToposMark className={scale.mark} /> : null}
      <span className={`font-semibold uppercase ${scale.text}`}>Topos</span>
    </Link>
  );
}
