import { describe, expect, test } from "bun:test";
import { layoutGraph } from "../src/reportGraph";

const N = (id: string) => ({ id, label: id });
const E = (from: string, to: string) => ({ from, to });

describe("the layered layout of a graph", () => {
  test("places a module after every module it depends on, left to right", () => {
    const laid = layoutGraph([N("ui"), N("daemon"), N("shared")], [E("ui", "shared"), E("daemon", "shared"), E("daemon", "ui")]);
    const x = Object.fromEntries(laid.nodes.map((node) => [node.id, node.x]));
    expect(x.shared!).toBeGreaterThan(x.ui!);
    expect(x.ui!).toBeGreaterThan(x.daemon!);
    expect(laid.width).toBeGreaterThan(x.shared!);
  });

  test("keeps every box inside the drawing, and every edge of a chain pointing one way", () => {
    const nodes = Array.from({ length: 12 }, (_, index) => N(`n${index}`));
    const edges = nodes.slice(1).map((node, index) => E(`n${index}`, node.id));
    const laid = layoutGraph(nodes, edges, { direction: "TB" });
    expect(laid.nodes).toHaveLength(12);
    for (const node of laid.nodes) {
      expect(node.x).toBeGreaterThanOrEqual(0);
      expect(node.y).toBeGreaterThanOrEqual(0);
      expect(node.x + node.width).toBeLessThanOrEqual(laid.width);
      expect(node.y + node.height).toBeLessThanOrEqual(laid.height);
    }
    for (const edge of laid.edges) {
      expect(edge.fromPoint[1]).toBeLessThanOrEqual(edge.toPoint[1]);
    }
  });

  test("draws an edge that names a node nobody declared, as a node of its own", () => {
    const laid = layoutGraph([N("Adapter")], [{ from: "Adapter", to: "Omit", kind: "implements" }]);
    expect(laid.nodes.map((node) => node.id)).toEqual(["Adapter", "Omit"]);
    expect(laid.nodes[1]?.implicit).toBe(true);
  });

  test("does not turn in a circle", () => {
    const laid = layoutGraph([N("a"), N("b"), N("c")], [E("a", "b"), E("b", "c"), E("c", "a")]);
    expect(laid.nodes).toHaveLength(3);
    expect(laid.edges).toHaveLength(3);
  });

  test("answers nothing for nothing", () => {
    expect(layoutGraph([], [])).toEqual({ width: 0, height: 0, nodes: [], edges: [] });
  });

  // The two proofs the spec asks of the layout: no two boxes on each other, and every arrow joined to its boxes.
  test("never lays two boxes on each other, and joins every arrow to the border of its boxes", () => {
    const laid = layoutGraph([N("a"), N("b"), N("c"), N("d"), N("e")], [E("a", "b"), E("a", "c"), E("b", "d"), E("c", "d"), E("e", "d"), E("d", "a")]);
    for (const [index, first] of laid.nodes.entries()) {
      for (const second of laid.nodes.slice(index + 1)) {
        const apart =
          first.x + first.width <= second.x || second.x + second.width <= first.x || first.y + first.height <= second.y || second.y + second.height <= first.y;
        expect(apart).toBe(true);
      }
    }
    const box = Object.fromEntries(laid.nodes.map((node) => [node.id, node]));
    expect(laid.edges).toHaveLength(6);
    for (const edge of laid.edges) {
      const from = box[edge.from]!;
      const to = box[edge.to]!;
      // Left to right: an arrow leaves by the middle of the right side and enters by the middle of the left side.
      expect(edge.fromPoint).toEqual([from.x + from.width, from.y + from.height / 2]);
      expect(edge.toPoint).toEqual([to.x, to.y + to.height / 2]);
    }
  });
});
