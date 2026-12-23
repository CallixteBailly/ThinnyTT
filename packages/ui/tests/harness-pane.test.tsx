import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { HarnessFile, HarnessInventory, HarnessItem, ProjectRecord } from "@thinnytt/shared";
import {
  HARNESS_ROWS_MAX,
  HARNESS_SCOPE_PLUGINS,
  filterHarnessItems,
  laneFilter,
  splitFrontMatter,
  type HarnessFilter,
} from "../src/harness";
import { HarnessView, type HarnessViewProps } from "../src/components/settings/HarnessPane";
import { LangProvider, type UiLang } from "../src/i18n";

// The page Inventaire: the pure helpers, then the component of presentation rendered once,
// without a browser and without an answer of the daemon to fake: the view is fed with an
// inventory built here. What shows is what shows first; the Markdown of the reader loads on
// demand, so its test renders again until the engine has arrived.

const EM_DASH = String.fromCharCode(0x2014);
const CURLY_APOSTROPHE = String.fromCharCode(0x2019);
// The clock of the tests: every date is built from it, so no assertion leaves a window of hours.
const NOW_MS = Date.now();

function item(patch: Partial<HarnessItem> = {}): HarnessItem {
  return {
    kind: "skill",
    scope: "user",
    name: "competence",
    description: "Une competence de test.",
    path: "/Users/owner/.claude/skills/competence/SKILL.md",
    tools: ["claude", "zcode"],
    ...patch,
  };
}

function project(id: string, name: string): ProjectRecord {
  return {
    id,
    name,
    path: `/Users/owner/Projets/${name}`,
    defaultAgent: "claude",
    gitBranch: null,
    instructions: "",
    createdAt: new Date(NOW_MS).toISOString(),
    updatedAt: new Date(NOW_MS).toISOString(),
  };
}

function inventory(items: HarnessItem[], patch: Partial<HarnessInventory> = {}): HarnessInventory {
  const counts = { skill: 0, subagent: 0, hook: 0, command: 0, plugin: 0, mcp: 0 };
  for (const one of items) counts[one.kind] += 1;
  return {
    generatedAt: new Date(NOW_MS - 5 * 60_000).toISOString(),
    items,
    counts,
    warnings: [],
    ...patch,
  };
}

/** What the page shows for one inventory, without a file open and without a failure. */
const NO_FILTER: HarnessFilter = { kind: "all", tool: "all", scope: "account", query: "" };
const PROJECTS: readonly ProjectRecord[] = [project("p1", "ThinnyTT")];

function renderView(props: Partial<HarnessViewProps> = {}, lang: UiLang = "fr"): string {
  const element: ReactElement = createElement(HarnessView, {
    inventory: props.inventory ?? inventory([item()]),
    filter: NO_FILTER,
    projects: PROJECTS,
    project: null,
    file: null,
    failure: null,
    nowMs: NOW_MS,
    onFilter: () => undefined,
    onScope: () => undefined,
    onRefresh: () => undefined,
    onRead: () => undefined,
    onFileClose: () => undefined,
    ...props,
  });
  return renderToStaticMarkup(createElement(LangProvider, { lang }, element));
}

/**
 * Renders once the engine of the Markdown has arrived. It loads on demand: a first rendering
 * shows its waiting text, so a test that reads what it drew would pass or fail on the order of
 * the file.
 */
async function renderSettledView(props: Partial<HarnessViewProps> = {}): Promise<string> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const html = renderView(props);
    if (!html.includes("chat-md-pending")) return html;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("The engine of the Markdown never arrived");
}

describe("the helpers of the inventory", () => {
  test("the filters narrow by kind, by tool, by scope and by words", () => {
    const items: HarnessItem[] = [
      item({ name: "Revue de sécurité", description: "Passe un diff en revue", tools: ["claude"] }),
      item({ kind: "hook", name: "PostToolUse / Write", description: "bun run lint", tools: ["zcode"], path: "" }),
      item({ kind: "mcp", name: "github", description: "The server of GitHub", tools: ["claude"], path: "/Users/owner/.claude.yaml" }),
      item({ kind: "subagent", name: "Explorateur", description: "Cherche dans le code", tools: ["claude", "thinnytt"] }),
      item({ kind: "skill", scope: "plugin", name: "competence de plugin", tools: ["hermes"], source: "ecc" }),
    ];
    const all: HarnessFilter = { kind: "all", tool: "all", scope: "account", query: "" };
    // By kind.
    expect(filterHarnessItems(items, { ...all, kind: "hook" }).map((one) => one.name)).toEqual(["PostToolUse / Write"]);
    expect(filterHarnessItems(items, { ...all, kind: "subagent" })).toHaveLength(1);
    // By tool.
    expect(filterHarnessItems(items, { ...all, tool: "zcode" }).map((one) => one.name)).toEqual(["PostToolUse / Write"]);
    expect(filterHarnessItems(items, { ...all, tool: "thinnytt" }).map((one) => one.name)).toEqual(["Explorateur"]);
    // By scope: the plugins keep their lane, the others leave it.
    expect(filterHarnessItems(items, { ...all, scope: "plugin" }).map((one) => one.name)).toEqual(["competence de plugin"]);
    expect(filterHarnessItems(items, { ...all, scope: "account" })).toHaveLength(4);
    // By words: the accents and the case of the request are read away.
    expect(filterHarnessItems(items, { ...all, query: "securite" }).map((one) => one.name)).toEqual(["Revue de sécurité"]);
    expect(filterHarnessItems(items, { ...all, query: "SECURITE revue" })).toHaveLength(1);
    expect(filterHarnessItems(items, { ...all, query: "explorateur code" })).toHaveLength(1);
    expect(filterHarnessItems(items, { ...all, query: "revue github" })).toHaveLength(0);
    expect(filterHarnessItems(items, { ...all, query: "lint" })).toHaveLength(1);
  });

  test("the lane of the scope is written into the filter", () => {
    const prev: HarnessFilter = { kind: "hook", tool: "zcode", scope: "account", query: "lint" };
    // The plugins lane keeps the plugins alone.
    expect(laneFilter(prev, HARNESS_SCOPE_PLUGINS)).toEqual({
      kind: "hook",
      tool: "zcode",
      scope: "plugin",
      query: "lint",
    });
    // The account lane leaves them out, a project keeps the account and its own.
    expect(laneFilter(prev, "account").scope).toBe("account");
    expect(laneFilter(prev, "p1").scope).toBe("project");
    // The kind, the tool and the words are kept.
    const kept = laneFilter(prev, "p1");
    expect(kept.kind).toBe("hook");
    expect(kept.tool).toBe("zcode");
    expect(kept.query).toBe("lint");
  });

  test("the front matter is split from the body", () => {
    const text = "---\nname: Ma compétence\ndescription: Passe un diff en revue\ntools:\n  - bun\n  - git\n---\n\nLe corps du fichier.";
    const split = splitFrontMatter(text);
    expect(split.fields).toEqual([
      { key: "name", values: ["Ma compétence"] },
      { key: "description", values: ["Passe un diff en revue"] },
      { key: "tools", values: ["bun", "git"] },
    ]);
    expect(split.body).toBe("Le corps du fichier.");
    // Without a front matter, the whole text is the body.
    expect(splitFrontMatter("Juste un texte.")).toEqual({ fields: [], body: "Juste un texte." });
    // An opening alone holds nothing; a block that never closes comes back as it is.
    expect(splitFrontMatter("---")).toEqual({ fields: [], body: "" });
    expect(splitFrontMatter("---\nname: sans fin")).toEqual({ fields: [], body: "---\nname: sans fin" });
  });
});

describe("the view of the inventory", () => {
  const shown: HarnessInventory = inventory([
    item({ name: "competence-a", path: "/Users/owner/.claude/skills/a/SKILL.md" }),
    item({ name: "competence-b", path: "/Users/owner/.claude/skills/b/SKILL.md" }),
    item({ name: "competence-c", path: "/Users/owner/.agents/skills/c/SKILL.md" }),
    item({ kind: "subagent", name: "explorateur", path: "/Users/owner/.claude/agents/explorateur.md" }),
    item({ kind: "hook", name: "PostToolUse / Write", description: "bun run lint", path: "" }),
    item({ kind: "plugin", name: "ecc", detail: { marketplace: true }, path: "/Users/owner/.claude/plugins/ecc" }),
    item({ kind: "mcp", name: "github", path: "/Users/owner/.claude.yaml" }),
  ]);

  test("the kinds are drawn as filters with their counts", () => {
    const html = renderView({ inventory: shown });
    for (const label of ["Compétences 3", "Sous-agents 1", "Hooks 1", "Commandes 0", "Plugins 1", "Serveurs MCP 1"]) {
      expect(html).toContain(label);
    }
    // A kind at zero is drawn and stays clickable: nothing is disabled on the page.
    expect(html).not.toContain("disabled");
    expect(html).toContain('type="search"');
    expect(html).toContain("Chercher dans l&#x27;inventaire");
    expect(html).toContain("Tous les outils");
    expect(html).toContain("Claude Code");
    expect(html).toContain(">Le compte</option>");
    expect(html).toContain(">ThinnyTT</option>");
    expect(html).toContain(">Les plugins</option>");
    expect(html).toContain(">Actualiser</button>");
    expect(html).toContain("Lu il y a 5 min");
  });

  test("a row says its kind, its name, its tools, its description and Lire", () => {
    const html = renderView({
      inventory: inventory([
        item({ name: "Revue de sécurité", description: "Passe un diff en revue", tools: ["claude", "zcode"] }),
      ]),
    });
    expect(html).toContain('<span class="harness-kind">Compétences</span>');
    expect(html).toContain('<span class="harness-name">Revue de sécurité</span>');
    expect(html).toContain("<span class=\"harness-tools\">Claude Code · ZCode</span>");
    expect(html).toContain('<span class="harness-desc" title="Passe un diff en revue">');
    expect(html).toContain(">Lire</button>");
  });

  test("an item without a path has no Lire, as a learned skill", () => {
    const html = renderView({
      inventory: inventory([
        item({ name: "façon de garder les notes", path: "", detail: { learned: true } }),
      ]),
    });
    expect(html).toContain("façon de garder les notes");
    expect(html).not.toContain(">Lire</button>");
  });

  test("a server with a path draws no Lire, and a marketplace either", () => {
    const html = renderView({
      inventory: inventory([
        item({ kind: "mcp", name: "github", path: "/Users/owner/.claude.yaml", tools: ["claude"] }),
        item({ kind: "plugin", name: "ecc", detail: { marketplace: true }, path: "/Users/owner/.claude/plugins/ecc" }),
      ]),
    });
    expect(html).toContain('<span class="harness-name">github</span>');
    expect(html).toContain('<span class="harness-name">ecc</span>');
    expect(html).not.toContain(">Lire</button>");
  });

  test("beyond two hundred rows, the rest is counted", () => {
    const many = Array.from({ length: HARNESS_ROWS_MAX + 5 }, (_, index) =>
      item({ name: `competence-${index}`, path: `/Users/owner/.claude/skills/${index}/SKILL.md` }),
    );
    const html = renderView({ inventory: inventory(many) });
    expect(html.match(/class="harness-row"/g)).toHaveLength(HARNESS_ROWS_MAX);
    expect(html).toContain("5 de plus");
  });

  test("the plugins lane draws the plugins alone, none of the account", () => {
    const html = renderView({
      inventory: inventory([
        item({ name: "competence-du-compte" }),
        item({ name: "competence-de-plugin", scope: "plugin", source: "ecc" }),
      ]),
      filter: { kind: "all", tool: "all", scope: "plugin", query: "" },
    });
    expect(html.match(/class="harness-row"/g)).toHaveLength(1);
    expect(html).toContain("competence-de-plugin");
    expect(html).not.toContain("competence-du-compte");
  });

  test("the warnings are listed under the list, one line each", () => {
    const one = renderView({
      inventory: inventory([item()], { warnings: ["un dossier illisible"] }),
    });
    expect(one).toContain("1 avertissement");
    expect(one).not.toContain("1 avertissements");
    expect(one).toContain("un dossier illisible");
    expect(renderView({ inventory: inventory([item()], { warnings: ["un dossier illisible"] }) }, "en")).toContain(
      "1 warning",
    );
    const html = renderView({
      inventory: inventory([item()], { warnings: ["deux fichiers passés", "un dossier illisible"] }),
    });
    expect(html).toContain("2 avertissements");
    expect(html).toContain("deux fichiers passés");
    expect(html).toContain("un dossier illisible");
  });

  test("nothing answers the filters, and it is said plainly", () => {
    const html = renderView({
      inventory: inventory([item({ name: "competence-a" })]),
      filter: { kind: "mcp", tool: "all", scope: "account", query: "" },
    });
    expect(html).toContain("Rien ne répond à ces filtres.");
  });

  test("the reader opens a file: its name, its path, its facts and its body", async () => {
    const file: HarnessFile = {
      path: "/Users/owner/.claude/skills/revue-de-securite/SKILL.md",
      content:
        "---\nname: Revue de sécurité\ndescription: Passe un diff en revue\ntools:\n  - bun\n  - git\n---\n\nVérifie les entrées du diff.",
    };
    const html = await renderSettledView({ inventory: shown, file });
    // The name of the file is its heading, the path is shortened to the folder of the user.
    expect(html).toContain("SKILL.md");
    expect(html).toContain("~/.claude/skills/revue-de-securite/SKILL.md");
    // The fields of the front matter are a list of facts; the values of a list join with a comma.
    expect(html).toContain("Revue de sécurité");
    expect(html).toContain("Passe un diff en revue");
    expect(html).toContain("bun, git");
    // The body is drawn as Markdown once its engine arrived (the rendering above settled).
    expect(html).toContain("Vérifie les entrées du diff.");
    expect(html).toContain(">Fermer</button>");
    // The reader stands above the list, which stays drawn.
    expect(html.indexOf("SKILL.md")).toBeLessThan(html.indexOf('class="harness-list"'));
    expect(html).toContain('class="harness-list"');
  });

  test("a failure of the reading is said, and a file gone by its own word", () => {
    // Rendered once, the apostrophes of the words come as HTML entities.
    expect(renderView({ inventory: shown, failure: "inventory" })).toContain(
      "L&#x27;inventaire n&#x27;a pas pu être lu.",
    );
    expect(renderView({ inventory: shown, failure: "gone" })).toContain(
      "Ce fichier n&#x27;est plus dans l&#x27;inventaire.",
    );
    expect(renderView({ inventory: shown, failure: "gone" })).not.toContain(">Fermer</button>");
  });

  test("keeps its words plain: no pictograph, no em dash, no curly apostrophe", () => {
    const pictograph = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;
    for (const lang of ["fr", "en"] as const) {
      const html = renderView({ inventory: shown }, lang);
      expect(html).not.toMatch(pictograph);
      expect(html).not.toContain(EM_DASH);
      expect(html).not.toContain(CURLY_APOSTROPHE);
    }
  });
});

describe("the sources of the page", () => {
  test("draw no Lucide icon", () => {
    const uiRoot = new URL("..", import.meta.url).pathname;
    for (const name of [
      "src/components/settings/HarnessPane.tsx",
      "src/components/HarnessReader.tsx",
      "src/harness.ts",
    ]) {
      const source = readFileSync(join(uiRoot, name), "utf8");
      expect(source.match(/lucide/i), name).toBeNull();
    }
  });
});
