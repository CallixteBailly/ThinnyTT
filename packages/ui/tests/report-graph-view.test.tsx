import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReportTreeNode } from "@thinnytt/shared";
import { LangProvider } from "../src/i18n";
import { LayeredGraph } from "../src/components/report/LayeredGraph";
import { ReportTree } from "../src/components/report/ReportTree";

const render = (element: ReactElement) => renderToStaticMarkup(createElement(LangProvider, { lang: "fr" }, element));

describe("the layered graph, drawn", () => {
  test("draws a box by node and a path by edge, and names the graph", () => {
    const html = render(
      createElement(LayeredGraph, {
        nodes: [{ id: "ui", label: "packages/ui" }, { id: "shared", label: "packages/shared" }],
        edges: [{ from: "ui", to: "shared", weight: 3 }],
        ariaLabel: "Dépendances",
        dependsOnText: (names) => `Dépend de : ${names.join(", ")}`,
        usedByText: (names) => `Utilisé par : ${names.join(", ")}`,
      }),
    );
    expect(html).toContain('role="img"');
    expect(html).toContain("Dépendances");
    expect(html.match(/class="graph-node/g)?.length).toBe(2);
    expect(html.match(/class="graph-edge/g)?.length).toBe(1);
    expect(html).toContain("packages/shared");
  });
});

describe("the tree of the folder", () => {
  test("shows two levels open, and the third folded with what it holds", () => {
    const tree: ReportTreeNode = {
      name: ".",
      kind: "dir",
      children: [
        { name: "src", kind: "dir", children: [{ name: "deep", kind: "dir", more: 3, children: [{ name: "leaf.ts", kind: "file" }] }] },
        { name: "README.md", kind: "file" },
      ],
    };
    const html = render(createElement(ReportTree, { node: tree }));
    expect(html).toContain("README.md");
    expect(html).toContain("5 éléments");
    // Each folder opens with the chevron of the console, and one entry is said in the singular.
    expect(html.match(/class="ptab-chevron"/g)?.length).toBe(2);
    const alone = render(
      createElement(ReportTree, { node: { name: ".", kind: "dir", children: [{ name: "src", kind: "dir", children: [{ name: "leaf.ts", kind: "file" }] }] } }),
    );
    expect(alone).toContain("1 élément<");
    expect(alone).not.toContain("(s)");
    expect(html.match(/aria-expanded="true"/g)?.length).toBe(1);
    expect(html.match(/aria-expanded="false"/g)?.length).toBe(1);
  });
});
