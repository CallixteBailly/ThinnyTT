import React, { useId, useState } from "react";
import { layoutGraph, type GraphEdge, type GraphNode, type LaidEdge } from "../../reportGraph";

export interface LayeredGraphProps {
  nodes: readonly GraphNode[];
  edges: readonly GraphEdge[];
  direction?: "LR" | "TB";
  ariaLabel: string;
  /** The line under the drawing for the node that has the focus: what it depends on, what depends on it. */
  dependsOnText: (names: readonly string[]) => string;
  usedByText: (names: readonly string[]) => string;
}

/** Characters a line of a label holds: the box is 168 px wide, in monospace of 12 px. */
const LINE_CHARS = 21;
/** The two ends of an edge, as the drawing joins them. */
const keyOf = (edge: { from: string; to: string }): string => `${edge.from}\u0001${edge.to}`;

/** Splits a label in two lines at the most; a longer one is cut and keeps its whole name in a title. */
function labelLines(label: string): string[] {
  if (label.length <= LINE_CHARS) return [label];
  const rest = label.slice(LINE_CHARS);
  return [label.slice(0, LINE_CHARS), rest.length > LINE_CHARS ? `${rest.slice(0, LINE_CHARS - 1)}…` : rest];
}

/** The two handles of the curve between two boxes: each leaves its box straight. */
function handles(edge: LaidEdge, horizontal: boolean): string {
  if (horizontal) {
    const mid = (edge.fromPoint[0] + edge.toPoint[0]) / 2;
    return `${mid} ${edge.fromPoint[1]}, ${mid} ${edge.toPoint[1]},`;
  }
  const mid = (edge.fromPoint[1] + edge.toPoint[1]) / 2;
  return `${edge.fromPoint[0]} ${mid}, ${edge.toPoint[0]} ${mid},`;
}

/** A small graph drawn in layers: a box by node, a curve by edge. Nothing is loaded, nothing moves. */
export const LayeredGraph: React.FC<LayeredGraphProps> = ({ nodes, edges, direction = "LR", ariaLabel, dependsOnText, usedByText }) => {
  const marker = useId().replace(/[^A-Za-z0-9]/g, "");
  const [focus, setFocus] = useState<string | null>(null);
  const horizontal = direction === "LR";
  const laid = layoutGraph(nodes, edges, { direction });
  const touching = new Set<string>();
  if (focus) {
    for (const edge of laid.edges) if (edge.from === focus || edge.to === focus) touching.add(keyOf(edge));
  }
  const labelOf = new Map(laid.nodes.map((node) => [node.id, node.label]));
  const dependsOn = laid.edges.filter((edge) => edge.from === focus).map((edge) => labelOf.get(edge.to) ?? edge.to);
  const usedBy = laid.edges.filter((edge) => edge.to === focus).map((edge) => labelOf.get(edge.from) ?? edge.from);

  return (
    <div className="graph">
      <div className="graph-wrap">
        {/* Read at its own size: it never grows past it, shrinks to 60 % at the most when the frame
            is narrow, and the frame scrolls beyond. */}
        <svg
          className="graph-svg"
          style={{ width: `clamp(${Math.round(laid.width * 0.6)}px, 100%, ${laid.width}px)` }}
          viewBox={`0 0 ${laid.width} ${laid.height}`}
          role="img"
          aria-label={ariaLabel}
        >
          <defs>
            {/* The arrow keeps its size whatever the weight of the edge it closes. */}
            <marker id={`${marker}-arrow`} className="graph-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" />
            </marker>
          </defs>
          {laid.edges.map((edge) => {
            const dim = focus !== null && !touching.has(keyOf(edge));
            return (
              <path
                key={keyOf(edge)}
                className={`graph-edge is-${edge.kind}${dim ? " is-dim" : ""}`}
                style={{ strokeWidth: edge.kind === "dep" ? Math.min(4, edge.weight) : 1 }}
                markerEnd={edge.kind === "reference" ? undefined : `url(#${marker}-arrow)`}
                d={`M ${edge.fromPoint[0]} ${edge.fromPoint[1]} C ${handles(edge, horizontal)} ${edge.toPoint[0]} ${edge.toPoint[1]}`}
              />
            );
          })}
          {laid.nodes.map((node) => {
            const lines = labelLines(node.label);
            return (
              <g
                key={node.id}
                className={`graph-node${node.implicit ? " is-implicit" : ""}${focus === node.id ? " is-focus" : ""}`}
                role="button"
                tabIndex={0}
                aria-label={node.label}
                onMouseEnter={() => setFocus(node.id)}
                onMouseLeave={() => setFocus(null)}
                onFocus={() => setFocus(node.id)}
                onBlur={() => setFocus(null)}
                onClick={() => setFocus((current) => (current === node.id ? null : node.id))}
              >
                <title>{node.label}</title>
                <rect x={node.x} y={node.y} width={node.width} height={node.height} rx={8} ry={8} />
                {lines.map((line, index) => (
                  <text key={index} x={node.x + 12} y={node.y + 19 + index * 15}>
                    {line}
                  </text>
                ))}
                {node.sub && node.label.length <= LINE_CHARS ? (
                  <text className="graph-sub" x={node.x + 12} y={node.y + node.height - 7}>
                    {node.sub}
                  </text>
                ) : null}
              </g>
            );
          })}
        </svg>
      </div>
      {focus && (dependsOn.length > 0 || usedBy.length > 0) ? (
        <p className="graph-line">
          {[dependsOnText(dependsOn), usedByText(usedBy)].filter(Boolean).join(" · ")}
        </p>
      ) : null}
    </div>
  );
};
