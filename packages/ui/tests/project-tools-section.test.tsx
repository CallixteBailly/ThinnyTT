import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { HarnessInventory, HarnessItem } from "@thinnytt/shared";
import { HARNESS_KINDS, countsByKind, projectScopeItems } from "../src/harness";
import { ProjectToolsView, type ProjectToolsViewProps } from "../src/components/report/ProjectToolsSection";
import { LangProvider } from "../src/i18n";

// The section Outils du dossier of the tab Compétences et agents: the pure helpers, then the
// component of presentation rendered once, without a browser and without an answer of the
// daemon to fake: the view is fed with an inventory built here.

function item(patch: Partial<HarnessItem> = {}): HarnessItem {
  return {
    kind: "skill",
    scope: "project",
    name: "competence",
    description: "Une competence de test.",
    path: "/Users/owner/Projets/thinny/.claude/skills/competence/SKILL.md",
    tools: ["claude", "zcode"],
    ...patch,
  };
}

function inventory(items: HarnessItem[]): HarnessInventory {
  const counts = { skill: 0, subagent: 0, hook: 0, command: 0, plugin: 0, mcp: 0 };
  for (const one of items) counts[one.kind] += 1;
  return { generatedAt: "", items, counts, warnings: [] };
}

function renderView(items: HarnessItem[] | null, patch: Partial<ProjectToolsViewProps> = {}, lang: "fr" | "en" = "fr"): string {
  const element: ReactElement = createElement(ProjectToolsView, {
    items,
    failure: null,
    file: null,
    onRead: () => undefined,
    onFileClose: () => undefined,
    ...patch,
  });
  return renderToStaticMarkup(createElement(LangProvider, { lang }, element)).replaceAll(
    "&#x27;",
    "'",
  );
}

describe("the helpers of the section", () => {
  test("keeps the items of the folders of the project alone, in the order of the inventory", () => {
    const items: HarnessItem[] = [
      item({ name: "du-compte", scope: "user", path: "/Users/owner/.claude/skills/du-compte/SKILL.md" }),
      item({ name: "du-dossier-a" }),
      item({ name: "de-plugin", scope: "plugin", source: "ecc", path: "" }),
      item({ name: "du-dossier-b", kind: "subagent", path: "/Users/owner/Projets/thinny/.claude/agents/explorateur.md" }),
    ];
    expect(projectScopeItems(items).map((one) => one.name)).toEqual(["du-dossier-a", "du-dossier-b"]);
    // Nothing of the project: an empty list, not an error.
    expect(projectScopeItems([items[0]!, items[2]!])).toEqual([]);
  });

  test("counts by kind, a kind at zero left out, in the order of the kinds", () => {
    const items: HarnessItem[] = [
      item({ name: "a" }),
      item({ name: "b", kind: "hook", path: "" }),
      item({ name: "c" }),
      item({ name: "d", kind: "mcp", path: "/Users/owner/Projets/thinny/.claude.yaml" }),
      item({ name: "e", kind: "hook", path: "" }),
    ];
    expect(countsByKind(items)).toEqual([
      { kind: "skill", count: 2 },
      { kind: "hook", count: 2 },
      { kind: "mcp", count: 1 },
    ]);
    // The order is the one of HARNESS_KINDS, whatever the order of the inventory.
    expect(countsByKind([...items].reverse()).map((one) => one.kind)).toEqual(
      HARNESS_KINDS.filter((kind) => kind === "skill" || kind === "hook" || kind === "mcp"),
    );
    expect(countsByKind([])).toEqual([]);
  });
});

describe("the view of the section", () => {
  test("the section counts what the folders of the project declare and lists it", () => {
    const items: HarnessItem[] = [
      item({ name: "competence-du-compte", scope: "user", path: "/Users/owner/.claude/skills/du-compte/SKILL.md" }),
      item({ name: "competence-de-plugin", scope: "plugin", source: "ecc", path: "" }),
      item({ name: "revue-a", description: "Passe un diff en revue", path: "/Users/owner/Projets/thinny/.claude/skills/revue-a/SKILL.md" }),
      item({ name: "revue-b", path: "/Users/owner/Projets/thinny/.agents/skills/revue-b/SKILL.md" }),
      item({ name: "explorateur", kind: "subagent", path: "/Users/owner/Projets/thinny/.claude/agents/explorateur.md" }),
      // A hook of a file of settings: the daemon does not serve the file, so no Lire.
      item({ name: "PostToolUse / Write", kind: "hook", description: "bun run lint", path: "" }),
    ];
    const html = renderView(inventory(items).items);
    // The line of counts holds the folders alone, in the words of each kind.
    expect(html).toContain("2 compétences · 1 sous-agent · 1 hook");
    // Four rows: the account and the plugins stay out.
    expect(html.match(/class="harness-row"/g) ?? []).toHaveLength(4);
    expect(html).toContain("revue-a");
    expect(html).toContain("explorateur");
    expect(html).not.toContain("competence-du-compte");
    expect(html).not.toContain("competence-de-plugin");
    // Lire on the ones the daemon serves as a file: the two skills and the definition of the
    // subagent, not on the hook of the settings.
    expect(html.match(/>Lire<\/button>/g) ?? []).toHaveLength(3);
    expect(html).toContain('<span class="harness-kind">Hooks</span>');
    expect(html).toContain('<span class="harness-name is-code">PostToolUse / Write</span>');
  });

  test("one item of a kind is said in the singular", () => {
    const html = renderView([item({ name: "revue-a" })]);
    expect(html).toContain("1 compétence");
    expect(html).not.toContain("1 compétences");
  });

  test("a project that declares nothing says so", () => {
    const html = renderView(inventory([item({ name: "competence-du-compte", scope: "user", path: "" })]).items);
    expect(html).toContain("Rien dans les dossiers .claude, .zcode et .agents de ce projet.");
    expect(html).not.toContain("harness-row");
    expect(html).not.toContain("compétence");
  });

  test("shows the English folder counts and read action", () => {
    const html = renderView([item(), item({ name: "test-reviewer", kind: "subagent" })], {}, "en");
    expect(html).toContain("1 skill · 1 subagent");
    expect(html.match(/>Read<\/button>/g) ?? []).toHaveLength(2);
  });

  test("the reading that failed is said", () => {
    expect(renderView(null, { failure: "inventory" })).toContain("L'inventaire n'a pas pu être lu.");
    // A failure does not draw the empty state over it.
    expect(renderView(null, { failure: "inventory" })).not.toContain("Rien dans les dossiers");
    // While the first read is in flight, the same word as the page Inventaire is drawn; a
    // failure answers instead of it.
    expect(renderView(null)).toContain("Lecture en cours…");
    expect(renderView(null, { failure: "inventory" })).not.toContain("Lecture en cours");
  });
});
