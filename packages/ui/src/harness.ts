import type { HarnessItem, HarnessKind, HarnessTool } from "@thinnytt/shared";
import type { TKey } from "./i18n";

/**
 * The pure helpers of the inventory: the kinds and the tools it lists, their labels, the rules
 * that say what a row opens, the filter the page applies, the items a project keeps, the most
 * rows the page draws, and the front matter of a file it opens. Nothing here reaches the
 * daemon: the calls live in api.ts, the page in HarnessPane.tsx, the section of a project in
 * ProjectToolsSection.tsx.
 */

export const HARNESS_KINDS: readonly HarnessKind[] = ["skill", "subagent", "hook", "command", "plugin", "mcp"];
export const HARNESS_TOOLS: readonly HarnessTool[] = ["claude", "zcode", "hermes", "thinnytt"];

/** The key of the label of each kind, in the dictionary of the interface. */
export const HARNESS_KIND_KEYS: Record<HarnessKind, TKey> = {
  skill: "inventoryKindSkill",
  subagent: "inventoryKindSubagent",
  hook: "inventoryKindHook",
  command: "inventoryKindCommand",
  plugin: "inventoryKindPlugin",
  mcp: "inventoryKindMcp",
};

/** The label of each tool, read the same way in both languages. */
export const HARNESS_TOOL_LABELS: Record<HarnessTool, string> = {
  claude: "Claude Code",
  zcode: "ZCode",
  hermes: "Hermes",
  thinnytt: "ThinnyTT",
};

/** What the reader holds on the page: the kind, the tool, the lane of the scope, and the words. */
export interface HarnessFilter {
  kind: HarnessKind | "all";
  tool: HarnessTool | "all";
  scope: "account" | "project" | "plugin";
  query: string;
}

/** The value of the scope filter that keeps the plugins alone. */
export const HARNESS_SCOPE_PLUGINS = "__plugins__";

/**
 * The filter of a lane: the plugins keep their own alone, the account leaves them out, a project
 * keeps the account and its own. The kind, the tool and the words of the request are kept.
 */
export function laneFilter(filter: HarnessFilter, lane: string): HarnessFilter {
  const scope: HarnessFilter["scope"] =
    lane === HARNESS_SCOPE_PLUGINS ? "plugin" : lane === "account" ? "account" : "project";
  return { ...filter, scope };
}

/** A word read alike with or without its accents, in either case. */
const fold = (text: string): string =>
  text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/**
 * The items the page draws: the kind asked (or every kind), the tools asked, the lane of the
 * scope (the plugins keep their own, every other lane leaves them out), and a name or a
 * description that holds every word of the request, folded.
 */
export function filterHarnessItems(items: readonly HarnessItem[], filter: HarnessFilter): HarnessItem[] {
  const words = filter.query.split(/\s+/).filter(Boolean).map(fold);
  return items.filter((item) => {
    if (filter.kind !== "all" && item.kind !== filter.kind) return false;
    if (filter.tool !== "all" && !item.tools.includes(filter.tool)) return false;
    if (filter.scope === "plugin" ? item.scope !== "plugin" : item.scope === "plugin") return false;
    if (words.length > 0) {
      const text = fold(`${item.name} ${item.description}`);
      if (!words.every((word) => text.includes(word))) return false;
    }
    return true;
  });
}

/**
 * What a row opens: a file the daemon serves. The settings of a server or of a plugin are never
 * read, and a marketplace is a folder, not a file.
 */
export function harnessCanRead(item: HarnessItem): boolean {
  if (!item.path) return false;
  if (item.kind === "plugin" || item.kind === "mcp") return false;
  return item.detail?.marketplace !== true;
}

/**
 * What the folders of a project declare: the items of the scope `project` alone. The scope
 * `project` of the reader means "declared in the folders of the project"; the items of the
 * account and those of the plugins stay out. The order is the one of the inventory.
 */
export function projectScopeItems(items: readonly HarnessItem[]): HarnessItem[] {
  return items.filter((item) => item.scope === "project");
}

/** One kind of the inventory and how many items of it a list holds. */
export interface HarnessKindCount {
  kind: HarnessKind;
  count: number;
}

/**
 * The counts of a list by kind, in the order of HARNESS_KINDS, a kind at zero left out: the
 * line of counts of the section Outils du dossier reads them one by one.
 */
export function countsByKind(items: readonly HarnessItem[]): HarnessKindCount[] {
  return HARNESS_KINDS.flatMap((kind) => {
    const count = items.filter((item) => item.kind === kind).length;
    return count > 0 ? [{ kind, count }] : [];
  });
}

/** The most rows the page draws; the rest is counted in one line under the list. */
export const HARNESS_ROWS_MAX = 200;

/** One field of a front matter: its key, and its value alone or the values of its list. */
export interface HarnessFrontMatterField {
  key: string;
  values: string[];
}

/** A file of the inventory cut in two: the facts of its head, then the body. */
export interface HarnessFrontMatter {
  fields: HarnessFrontMatterField[];
  body: string;
}

/**
 * The front matter of a file of the inventory: scalars (`key: value`) and lists (`key:` then
 * `  - item`). The block opens on a first line of `---` alone and closes on the next line of
 * `---` alone; the line breaks that follow the closing go too. A text that opens otherwise,
 * or whose front matter never closes, comes back with no field and the whole text as body.
 * An opening line alone holds nothing: no field, no body.
 */
export function splitFrontMatter(text: string): HarnessFrontMatter {
  const lines = text.split("\n");
  if ((lines[0] ?? "").replace(/\r$/, "") !== "---") return { fields: [], body: text };
  for (let index = 1; index < lines.length; index += 1) {
    if ((lines[index] ?? "").replace(/\r$/, "") !== "---") continue;
    return { fields: fieldsOf(lines.slice(1, index)), body: bodyOf(lines.slice(index + 1)) };
  }
  // No closing line: only the opening alone is a text of its own, and it holds nothing.
  const body = lines.length === 1 || (lines.length === 2 && lines[1] === "") ? "" : text;
  return { fields: [], body };
}

/** The fields held between the two lines of `---`: a scalar on one line, a list on several. */
function fieldsOf(lines: string[]): HarnessFrontMatterField[] {
  const fields: HarnessFrontMatterField[] = [];
  for (const line of lines) {
    const clean = line.replace(/\r$/, "");
    const item = clean.match(/^\s*-\s+(.*)$/);
    if (item) {
      // A list item continues the field before it; one without a field is not a fact.
      const last = fields[fields.length - 1];
      if (last) last.values.push(item[1]!.trim());
      continue;
    }
    const pair = clean.match(/^([^\s:][^:]*):\s*(.*)$/);
    if (!pair) continue;
    const value = pair[2]!.trim();
    fields.push({ key: pair[1]!.trim(), values: value ? [value] : [] });
  }
  return fields;
}

/** The body: what follows the closing line, without the line breaks that follow it. */
function bodyOf(lines: string[]): string {
  let rest = lines.join("\n");
  while (rest.startsWith("\r") || rest.startsWith("\n")) rest = rest.slice(1);
  return rest;
}
