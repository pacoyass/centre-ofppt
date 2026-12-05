/**
 * Decorative topology diagram: a small network of placed nodes and routed
 * links. It is purely illustrative — no fake metrics, no telemetry readouts.
 * Hidden from assistive technology; the hero text carries the meaning.
 */
export function TopologyDiagram() {
  const nodes = [
    { x: 40, y: 48 },
    { x: 168, y: 32 },
    { x: 168, y: 136 },
    { x: 296, y: 84 },
    { x: 296, y: 184 },
    { x: 40, y: 184 },
  ];

  return (
    <svg
      viewBox="0 0 340 220"
      className="w-full max-w-[420px] h-auto"
      aria-hidden="true"
      focusable="false"
    >
      {/* routed links: orthogonal, deliberate */}
      <g stroke="currentColor" strokeOpacity="0.28" strokeWidth="1">
        <path d="M40 48h128" />
        <path d="M168 32v104" />
        <path d="M168 84h128" />
        <path d="M296 84v100" />
        <path d="M40 184h128" />
        <path d="M40 48v136" />
      </g>
      {/* signal path in the accent */}
      <path
        d="M168 136h128"
        stroke="var(--color-primary)"
        strokeWidth="2"
        strokeLinecap="square"
      />
      {nodes.map((node) => (
        <g key={`${node.x}-${node.y}`}>
          <rect
            x={node.x - 5}
            y={node.y - 5}
            width="10"
            height="10"
            fill="var(--color-background)"
            stroke="currentColor"
            strokeWidth="1"
          />
          <rect
            x={node.x - 2}
            y={node.y - 2}
            width="4"
            height="4"
            fill="currentColor"
          />
        </g>
      ))}
      {/* destination node */}
      <rect
        x="291"
        y="131"
        width="10"
        height="10"
        fill="var(--color-primary)"
      />
    </svg>
  );
}
