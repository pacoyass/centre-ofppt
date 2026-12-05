"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

import { TopologyDiagram } from "./TopologyDiagram";

/**
 * Chooses how the hero's topology is drawn, and it is the only place that
 * decides.
 *
 * Three states, in order of what the visitor can afford:
 *
 * 1. **Static SVG** (`TopologyDiagram`) — always rendered first, and the final
 *    state when JavaScript never runs, when the viewport is narrow, or when the
 *    reader asked for reduced motion. It is not a loading placeholder: it is a
 *    complete figure, so nothing jumps when the richer one replaces it.
 * 2. **The tilted lattice** — loaded with `next/dynamic` **only after** the two
 *    gates pass, so its code is not in the first client bundle on a phone or for
 *    a reader who prefers stillness.
 *
 * The gates are read in an effect, never during render: `matchMedia` does not
 * exist on the server, and reading it while rendering would make the server and
 * the client disagree about the tree.
 */

const LatticeScene = dynamic(
  () => import("./LatticeScene").then((module) => module.LatticeScene),
  {
    // No SSR for the animated layer: it only exists after a client-side gate. The
    // static figure below is what the server sends.
    ssr: false,
    // Preloading would defeat the point of deferring the code.
    loading: () => null,
  },
);

/** Where the tilted plane stops being an improvement over the flat figure. */
const MIN_WIDTH_QUERY = "(min-width: 768px)";
const MOTION_QUERY = "(prefers-reduced-motion: no-preference)";

export function TopologyLattice({ className = "" }) {
  const [rich, setRich] = useState(false);

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }

    const wide = window.matchMedia(MIN_WIDTH_QUERY);
    const motion = window.matchMedia(MOTION_QUERY);

    const sync = () => setRich(wide.matches && motion.matches);

    sync();
    wide.addEventListener("change", sync);
    motion.addEventListener("change", sync);

    return () => {
      wide.removeEventListener("change", sync);
      motion.removeEventListener("change", sync);
    };
  }, []);

  return (
    <div className={className} data-lattice-rich={rich ? "true" : "false"}>
      {rich ? (
        <LatticeScene />
      ) : (
        <div className="text-topos-ink-subtle">
          <TopologyDiagram />
        </div>
      )}
    </div>
  );
}

export default TopologyLattice;
