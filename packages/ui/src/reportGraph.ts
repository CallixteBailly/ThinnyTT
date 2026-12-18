/**
 * The layered layout of a small graph, drawn in SVG by the console: layers by longest path, the
 * order inside a layer by barycenter, boxes never one on another. Pure: the component draws.
 */

export type GraphKind = "dep" | "extends" | "implements" | "reference";

export interface GraphNode {
  id: string;
  label: string;
  /** A second line under the label (a kind, a role). */
  sub?: string;
}

export interface GraphEdge {
  from: string;
  to: string;
  kind?: GraphKind;
  weight?: number;
}

export interface LaidNode {
  id: string;
  label: string;
  sub?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** True for a node an edge named without a declaration. */
  implicit: boolean;
}

export interface LaidEdge {
  from: string;
  to: string;
  kind: GraphKind;
  weight: number;
  fromPoint: [number, number];
  toPoint: [number, number];
}

export interface LaidGraph {
  width: number;
  height: number;
  nodes: LaidNode[];
  edges: LaidEdge[];
}

export interface LayoutOptions {
  direction?: "LR" | "TB";
  nodeWidth?: number;
  nodeHeight?: number;
  gapX?: number;
  gapY?: number;
  padding?: number;
}

const SWEEPS = 4;
const UNIT = "\u0001";

export function layoutGraph(nodes: readonly GraphNode[], edges: readonly GraphEdge[], options: LayoutOptions = {}): LaidGraph {
  const horizontal = (options.direction ?? "LR") === "LR";
  const nodeWidth = options.nodeWidth ?? 168;
  const nodeHeight = options.nodeHeight ?? 44;
  const gapX = options.gapX ?? 48;
  const gapY = options.gapY ?? 16;
  const padding = options.padding ?? 16;
  if (nodes.length === 0) return { width: 0, height: 0, nodes: [], edges: [] };

  // Every node an edge names is a node, declared or not.
  const known = new Map<string, GraphNode>();
  for (const node of nodes) if (!known.has(node.id)) known.set(node.id, node);
  const implicit = new Set<string>();
  for (const edge of edges) {
    for (const id of [edge.from, edge.to]) {
      if (!known.has(id)) {
        known.set(id, { id, label: id });
        implicit.add(id);
      }
    }
  }

  // One edge between two nodes, with the first kind it was given.
  const seen = new Set<string>();
  const kept: Array<{ from: string; to: string; kind: GraphKind; weight: number }> = [];
  for (const edge of edges) {
    const key = `${edge.from}${UNIT}${edge.to}`;
    if (seen.has(key) || edge.from === edge.to) continue;
    seen.add(key);
    kept.push({ from: edge.from, to: edge.to, kind: edge.kind ?? "dep", weight: edge.weight ?? 1 });
  }
  const targets = new Map<string, string[]>();
  const sources = new Map<string, string[]>();
  for (const edge of kept) {
    targets.set(edge.from, [...(targets.get(edge.from) ?? []), edge.to]);
    sources.set(edge.to, [...(sources.get(edge.to) ?? []), edge.from]);
  }

  // The edges that close a circle are set aside for the layering, and drawn all the same.
  const back = new Set<string>();
  const state = new Map<string, 1 | 2>();
  const visit = (id: string): void => {
    state.set(id, 1);
    for (const next of targets.get(id) ?? []) {
      if (state.get(next) === 1) back.add(`${id}${UNIT}${next}`);
      else if (!state.has(next)) visit(next);
    }
    state.set(id, 2);
  };
  for (const id of known.keys()) if (!state.has(id)) visit(id);

  // The layer of a node: one past the last of the nodes it comes from, longest path first.
  const layer = new Map<string, number>();
  const depth = (id: string): number => {
    const done = layer.get(id);
    if (done !== undefined) return done;
    layer.set(id, 0);
    let best = 0;
    for (const source of sources.get(id) ?? []) {
      if (back.has(`${source}${UNIT}${id}`)) continue;
      best = Math.max(best, depth(source) + 1);
    }
    layer.set(id, best);
    return best;
  };
  for (const id of known.keys()) depth(id);

  const count = Math.max(0, ...layer.values()) + 1;
  const layers: string[][] = Array.from({ length: count }, () => []);
  for (const id of known.keys()) layers[layer.get(id) ?? 0]!.push(id);

  // The order inside a layer: towards the average place of its neighbours, sweep after sweep.
  const place = new Map<string, number>();
  const remember = (): void => layers.forEach((row) => row.forEach((id, index) => place.set(id, index)));
  remember();
  for (let sweep = 0; sweep < SWEEPS; sweep += 1) {
    const forward = sweep % 2 === 0;
    for (let step = 0; step < layers.length; step += 1) {
      const row = layers[forward ? step : layers.length - 1 - step]!;
      const neighbours = (id: string): string[] => (forward ? sources.get(id) : targets.get(id)) ?? [];
      const scored = row
        .map((id) => {
          const places = neighbours(id).map((other) => place.get(other)).filter((value): value is number => value !== undefined);
          return { id, score: places.length > 0 ? places.reduce((sum, value) => sum + value, 0) / places.length : place.get(id) ?? 0 };
        })
        .sort((a, b) => a.score - b.score);
      row.splice(0, row.length, ...scored.map((item) => item.id));
      remember();
    }
  }

  // The places: each layer centred across the drawing.
  const alongStep = (horizontal ? nodeWidth : nodeHeight) + (horizontal ? gapX : gapY);
  const acrossStep = (horizontal ? nodeHeight : nodeWidth) + (horizontal ? gapY : gapX);
  const spanOf = (length: number): number => length * (horizontal ? nodeHeight : nodeWidth) + Math.max(0, length - 1) * (horizontal ? gapY : gapX);
  const across = Math.max(1, ...layers.map((row) => row.length));
  const laidNodes: LaidNode[] = [];
  layers.forEach((row, index) => {
    const start = (spanOf(across) - spanOf(row.length)) / 2;
    row.forEach((id, rank) => {
      const node = known.get(id)!;
      const offset = padding + start + rank * acrossStep;
      const line = padding + index * alongStep;
      laidNodes.push({
        id,
        label: node.label,
        sub: node.sub,
        implicit: implicit.has(id),
        x: horizontal ? line : offset,
        y: horizontal ? offset : line,
        width: nodeWidth,
        height: nodeHeight,
      });
    });
  });
  const size = {
    width: padding * 2 + (horizontal ? layers.length * nodeWidth + Math.max(0, layers.length - 1) * gapX : spanOf(across)),
    height: padding * 2 + (horizontal ? spanOf(across) : layers.length * nodeHeight + Math.max(0, layers.length - 1) * gapY),
  };

  const box = new Map(laidNodes.map((node) => [node.id, node]));
  const laidEdges: LaidEdge[] = kept.map((edge) => {
    const from = box.get(edge.from)!;
    const to = box.get(edge.to)!;
    return {
      from: edge.from,
      to: edge.to,
      kind: edge.kind,
      weight: edge.weight,
      fromPoint: horizontal ? [from.x + from.width, from.y + from.height / 2] : [from.x + from.width / 2, from.y + from.height],
      toPoint: horizontal ? [to.x, to.y + to.height / 2] : [to.x + to.width / 2, to.y],
    };
  });

  return { width: size.width, height: size.height, nodes: laidNodes, edges: laidEdges };
}
