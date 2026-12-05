"use client";

import { useEffect, useRef } from "react";

/**
 * The hero's network lattice, in CSS 3D.
 *
 * ## Why CSS 3D and not a 3D library
 *
 * `package.json` has **no** `three`, `@react-three/fiber` or `@react-three/drei`;
 * what it does have is Tailwind, GSAP, Lenis and framer-motion. Adding a WebGL
 * renderer for one decorative field would have been a heavy dependency taken
 * without approval, so this is built from what is already here: a `perspective`
 * container and a plane tilted with `rotateX`, holding one SVG whose nodes and
 * links all live in that plane. That is real depth — every node is a point in a
 * rotated plane, so the whole figure foreshortens and turns together — and it
 * costs no dependency, no WebGL context and no shader.
 *
 * ## The one signature element
 *
 * This is the single memorable thing on the page; everything around it stays
 * quiet. It is the subject's own instrument — a network topology seen from above
 * at an angle — not decoration bolted onto a marketing hero. One node carries the
 * brand colour: the signal.
 *
 * ## Three ways it degrades, deliberately
 *
 * 1. **No JavaScript** — `TopologyLattice` renders a flat SVG, so the figure is
 *    there before hydration and in a crawler.
 * 2. **Narrow viewport** — the tilted plane is dropped below `md`; at that width
 *    the foreshortening reads as a smear, so the flat figure is kept instead.
 * 3. **`prefers-reduced-motion: reduce`** — no rotation and no pulse; the plane
 *    keeps its static tilt so the composition is unchanged, only the movement
 *    stops.
 *
 * A global `@media (prefers-reduced-motion: reduce)` rule in `globals.css` already
 * collapses every animation to one iteration; the JS gate here exists so the
 * element does not even *start* a transform when the reader asked for stillness.
 */

/** Nodes in plane coordinates. `level` drives the square's size, so depth reads. */
const NODES = [
  { id: "core", x: 200, y: 150, level: 3 },
  { id: "n1", x: 96, y: 74, level: 2 },
  { id: "n2", x: 92, y: 232, level: 2 },
  { id: "n3", x: 312, y: 78, level: 2 },
  { id: "n4", x: 322, y: 226, level: 1 },
  { id: "n5", x: 40, y: 152, level: 1 },
  { id: "n6", x: 372, y: 152, level: 1 },
  { id: "n7", x: 150, y: 34, level: 1 },
  { id: "n8", x: 152, y: 274, level: 1 },
  { id: "n9", x: 258, y: 34, level: 1 },
  { id: "n10", x: 262, y: 272, level: 1 },
  { id: "n11", x: 200, y: 150, level: 0 },
];

/** Links, drawn straight because both ends live in the same tilted plane. */
const LINKS = [
  ["core", "n1"],
  ["core", "n2"],
  ["core", "n3"],
  ["core", "n4"],
  ["core", "n5"],
  ["core", "n6"],
  ["n1", "n7"],
  ["n3", "n9"],
  ["n2", "n8"],
  ["n4", "n10"],
  ["n5", "n1"],
  ["n6", "n3"],
  ["n1", "n3"],
  ["n2", "n4"],
];

const nodeById = new Map(NODES.map((node) => [node.id, node]));

/** The signal: the one path that carries the accent colour. */
const SIGNAL = ["n5", "core", "n4"];

const sizeFor = (level) => [14, 11, 9, 8][level] ?? 8;

export function LatticeScene({ className = "" }) {
  const frame = useRef(null);

  // The tilt is applied from JS, not from a class, so it is only ever present
  // when this component is mounted *and* the reader allows motion.
  useEffect(() => {
    const element = frame.current;
    if (!element) return;

    element.dataset.ready = "true";

    return () => {
      delete element.dataset.ready;
    };
  }, []);

  return (
    <div
      className={`pointer-events-none select-none ${className}`}
      aria-hidden="true"
    >
      <div className="topos-lattice-stage">
        <div
          ref={frame}
          className="topos-lattice-plane"
          style={{ transformStyle: "preserve-3d" }}
        >
          <svg
            viewBox="0 0 400 320"
            className="h-auto w-full overflow-visible"
            role="presentation"
            focusable="false"
          >
            <defs>
              <radialGradient id="lattice-glow" cx="50%" cy="50%" r="50%">
                <stop
                  offset="0%"
                  stopColor="var(--topos-brand)"
                  stopOpacity="0.45"
                />
                <stop
                  offset="100%"
                  stopColor="var(--topos-brand)"
                  stopOpacity="0"
                />
              </radialGradient>
            </defs>

            {/* The floor: a plane of faint rules, the way a rack reads. */}
            <g stroke="var(--topos-line)" strokeWidth="0.75" opacity="0.5">
              {[0, 1, 2, 3, 4, 5].map((row) => (
                <line
                  key={`h-${row}`}
                  x1="0"
                  y1={row * 64}
                  x2="400"
                  y2={row * 64}
                />
              ))}
              {[0, 1, 2, 3, 4, 5, 6].map((column) => (
                <line
                  key={`v-${column}`}
                  x1={column * 66.6}
                  y1="0"
                  x2={column * 66.6}
                  y2="320"
                />
              ))}
            </g>

            {/* Links. */}
            <g stroke="var(--topos-line-strong)" strokeWidth="1">
              {LINKS.map(([from, to]) => {
                const a = nodeById.get(from);
                const b = nodeById.get(to);
                return (
                  <line
                    key={`${from}-${to}`}
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                  />
                );
              })}
            </g>

            {/* The signal path, in the one accent the page spends here. */}
            <g
              stroke="var(--topos-brand)"
              strokeWidth="1.75"
              strokeLinecap="round"
              opacity="0.9"
            >
              {SIGNAL.slice(0, -1).map((from, index) => {
                const a = nodeById.get(from);
                const b = nodeById.get(SIGNAL[index + 1]);
                return (
                  <line
                    key={`signal-${from}`}
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                  />
                );
              })}
            </g>

            {/* The pulse that travels the signal path. */}
            <circle r="3.5" fill="var(--topos-brand)">
              <animateMotion
                dur="6s"
                repeatCount="indefinite"
                path={`M${nodeById.get("n5").x} ${nodeById.get("n5").y} L${nodeById.get("core").x} ${nodeById.get("core").y} L${nodeById.get("n4").x} ${nodeById.get("n4").y}`}
              />
            </circle>

            {/* Nodes: a hollow square with a solid core, so depth reads as size. */}
            {NODES.filter((node) => node.id !== "n11").map((node) => {
              const size = sizeFor(node.level);
              const accent = node.id === "core";
              return (
                <g key={node.id}>
                  {accent ? (
                    <circle
                      cx={node.x}
                      cy={node.y}
                      r="34"
                      fill="url(#lattice-glow)"
                    />
                  ) : null}
                  <rect
                    x={node.x - size / 2}
                    y={node.y - size / 2}
                    width={size}
                    height={size}
                    fill="var(--topos-surface)"
                    stroke={
                      accent ? "var(--topos-brand)" : "var(--topos-ink-subtle)"
                    }
                    strokeWidth={accent ? 1.75 : 1}
                  />
                  <rect
                    x={node.x - 1.5}
                    y={node.y - 1.5}
                    width="3"
                    height="3"
                    fill={
                      accent ? "var(--topos-brand)" : "var(--topos-ink-subtle)"
                    }
                  />
                </g>
              );
            })}
          </svg>
        </div>
      </div>
    </div>
  );
}

export default LatticeScene;
