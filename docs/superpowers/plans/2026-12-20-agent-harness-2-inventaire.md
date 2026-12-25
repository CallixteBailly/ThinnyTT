# The inventory. Implementation plan 2

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One page of the settings, Inventaire, lists every skill, definition of a subagent, hook, command, plugin and MCP server that Claude Code, ZCode, Hermes, the shared folder, a project chosen and ThinnyTT itself declare, each one readable in place; the tab Compétences et agents of a project gains a section « Outils du dossier »; the list « Compétences installées » of the page Compétences moves to the inventory.

**Architecture:** `harness-inventory.ts` (daemon) reads files only, the first 8 KB of each, follows the links, never reads an `env` block nor a file of credentials, and answers one object of items and warnings. The orchestrator adds the part of ThinnyTT (the sources of the base counted by source, the savoir-faire appris, the specialists), keeps the last reading by project for sixty seconds and answers a file only among those the inventory lists. Three routes. The console gains a sixteenth page of the settings (group Agents, after « Compétences ») with filters, a search and a reader, and a third section tab in Compétences et agents.

**Tech Stack:** Bun 1.3, TypeScript, `node:fs` (read only), React 19 rendered on the server in the tests, Bun test.

**Spec:** `docs/superpowers/specs/2026-12-20-agent-harness-design.md`, section "2. The inventory (plan 2)", the table of the agents under its type, the routes `/api/harness` and the decisions that bear the inventory.

## Global Constraints

- Packages: `packages/shared` (types), `packages/daemon`, `packages/ui`. No new dependency: no YAML library (the front matter by the parser of `skills.ts`, widened to the lists; `config.yaml` of Hermes read line by line).
- The inventory reads and writes nothing under the home nor in a project: no install, no enabling, no deletion (plan 4 installs).
- Never read nor show: an `env` block of a file of settings; any file whose name says a credential (`auth.json`, `.env`, `credentials.json`, `*.key`, `*.pem`, a name that starts with `token`); a value of `config.yaml` beyond the names of its servers. A file of settings of Claude is parsed and two keys alone are walked: `hooks` and `enabledPlugins`.
- Every text that comes from a file passes through `maskSecrets` before it is answered (Task 1).
- A link is followed: the item carries the real path and every tool that reaches it. A real path that cannot be read becomes a warning, never a throw.
- Caps: 400 items, 8 KB by file. Beyond, the reading stops and a warning says how many were left out.
- Every path built from a name read on the disk is checked: a name that is `.` or `..`, that holds a separator or that is empty is skipped. The route of a file answers a path the inventory lists alone, compared by real path.
- No em dash (U+2014) in any source or test. The French of the interface says "tu", with the straight apostrophe (U+2019 is refused). No emoji, no Lucide; a word of a kind in a row, no chip nor badge above or beside a title; neutral borders; a transition of 200 ms at most.
- The Expert console is closed by a flag: the Simple workspace is the interface to serve.
- Tests run by path with `./`: `bun test --timeout 20000 ./packages/daemon/tests/<file>.test.ts`; in the interface `bun test --cwd packages/ui --timeout 20000 ./tests/<file>`. A test builds a temporary home with synthetic files (`mkdtempSync`): never a test on the real home.
- An Edit keeps its hunks away from the model requests of `assistant.ts` and away from any `Bun.spawn` line.
- Never write a date in a test that leaves a window of hours: build it from the clock.

## File structure

| File | Responsibility |
|---|---|
| `packages/shared/src/index.ts` | `HarnessKind`, `HarnessScope`, `HarnessTool`, `HarnessItem`, `HarnessInventory`, `HarnessFile`. |
| `packages/daemon/src/harness-inventory.ts` | The reader of the files (skills, definitions, hooks, commands, plugins, MCP), the part of ThinnyTT, the caps, `maskSecrets`, `readFrontMatter`. |
| `packages/daemon/src/orchestrator.ts` | `harnessInventory`, `refreshHarnessInventory`, `readHarnessFile`: the cache by project, the part of ThinnyTT, the file allowed alone. |
| `packages/daemon/src/server.ts` | The three routes. |
| `packages/daemon/src/remote-access.ts` | A phone reads the inventory and never asks a refresh. |
| `packages/ui/src/api.ts` | `getHarness`, `refreshHarness`, `readHarnessFile`. |
| `packages/ui/src/components/settings/HarnessPane.tsx` | The page Inventaire: filters, search, rows, reader. |
| `packages/ui/src/components/HarnessReader.tsx` | The reader of a file: its facts, its Markdown. Shared by the page and the section of a project. |
| `packages/ui/src/components/settings/settingsNav.ts`, `SettingsPanel.tsx`, `settingsStrings.ts`, `i18n.ts` | The page in the column, its words. |
| `packages/ui/src/components/settings/SkillsPane.tsx` | The list « Compétences installées » leaves; a note points to the inventory. |
| `packages/ui/src/components/report/TeamTab.tsx`, `report/ProjectToolsSection.tsx` | The section « Outils du dossier ». |
| The sheet of the settings (`settings.css` or the file that holds the rules of `skill-sources`) | The rules of the rows. |
| `README.md` | The paragraph "Inventaire"; the paragraph "Competences" corrected. |

**Form of the steps.** Each task gives its contracts whole and its tests by name with what they arrange and what they assert; the code of the delicate parts is written out. The implementer writes the rest after reading the file it changes. Line numbers are those of the tree of 2026-12-21: read again before editing.

---

### Task 1: The reader of the files

**Files:**
- Modify: `packages/shared/src/index.ts` (after `SkillSourceInfo`, near :985)
- Create: `packages/daemon/src/harness-inventory.ts`
- Test: `packages/daemon/tests/harness-inventory.test.ts` (new), `packages/shared/tests/protocol.test.ts`

**Interfaces:**
- Produces (shared):
```ts
export type HarnessKind = "skill" | "subagent" | "hook" | "command" | "plugin" | "mcp";
export type HarnessScope = "user" | "project" | "plugin";
export type HarnessTool = "claude" | "zcode" | "hermes" | "thinnytt";
export interface HarnessItem {
  kind: HarnessKind;
  scope: HarnessScope;
  name: string;
  description: string;
  /** The real path of the file that declares it; empty for what ThinnyTT holds in its base. */
  path: string;
  tools: HarnessTool[];
  /** The plugin or the marketplace that brought it. */
  source?: string;
  detail?: {
    model?: string;
    tools?: string[];
    skills?: string[];
    events?: string[];
    matcher?: string;
    argumentHint?: string;
    version?: string;
    servers?: string[];
    /** True for a marketplace, false for a plugin. */
    marketplace?: boolean;
    learned?: boolean;
    specialist?: boolean;
    counts?: { skills?: number; subagents?: number; commands?: number; hooks?: number; plugins?: number };
  };
  enabled?: boolean;
}
export interface HarnessInventory {
  generatedAt: string;
  items: HarnessItem[];
  counts: Record<HarnessKind, number>;
  warnings: string[];
}
export interface HarnessFile {
  path: string;
  content: string;
}
```
- Produces (daemon, `harness-inventory.ts`):
```ts
export const HARNESS_ITEMS_MAX = 400;
export const HARNESS_FILE_BYTES = 8192;
/** Replaces what looks like a secret in a text that comes from a file. */
export function maskSecrets(text: string): string;
/** The front matter of a file of Markdown: its fields (a list repeats under its key) and the body without it. */
export function readFrontMatter(text: string): { fields: Record<string, string | string[]>; body: string };
/** The items the files declare, for a home and a project (either may be null). */
export function readHarnessFiles(input: { home: string | null; projectPath: string | null }): { items: HarnessItem[]; warnings: string[] };
/** What ThinnyTT holds: the sources of the base counted by source, the savoir-faire appris, the specialists. */
export function thinnyHarnessItems(input: {
  sources: SkillSourceInfo[];
  learned: LearnedSkill[];
  specialists: SpecialistAgent[];
}): HarnessItem[];
/** Sorts, caps and counts. */
export function buildHarnessInventory(read: { items: HarnessItem[]; warnings: string[] }, generatedAt: string): HarnessInventory;
```

**The roots (what is read, by tool):**

| Tool | Kind | The account (`~`) | A project |
|---|---|---|---|
| Claude Code | skill | `.claude/skills/*/SKILL.md` | `.claude/skills/*/SKILL.md` |
| Claude Code | subagent | `.claude/agents/*.md` | `.claude/agents/*.md` |
| Claude Code | hook | `hooks` of `.claude/settings.json`; the files of `.claude/hooks/` | `hooks` of `.claude/settings.json` and of `.claude/settings.local.json` |
| Claude Code | command | `.claude/commands/**/*.md` | `.claude/commands/**/*.md` |
| Claude Code | plugin | `.claude/plugins/installed_plugins.json`, `known_marketplaces.json` | nothing |
| Claude Code | mcp | `.claude/.mcp.json` | `.mcp.json` |
| ZCode | skill | `.zcode/skills/*/SKILL.md` | `.zcode/skills/*/SKILL.md` |
| ZCode | subagent | `.zcode/agents/*.md` | `.zcode/agents/*.md` |
| ZCode | command | `.zcode/commands/*.md` | `.zcode/commands/*.md` |
| ZCode | plugin | `.zcode/cli/plugins/installed_plugins.json`, `known_marketplaces.json` | nothing |
| ZCode | mcp | `mcp` of `.zcode/cli/config.json` | nothing |
| Hermes | skill | `.hermes/skills/*/SKILL.md` | nothing |
| Hermes | subagent | `.hermes/profiles/<name>/` that holds `SOUL.md` | nothing |
| Hermes | hook | the files of `.hermes/hooks/` | nothing |
| Hermes | plugin | `.hermes/plugins/<name>/` | nothing |
| Hermes | mcp | `mcp_servers:` of `.hermes/config.yaml`, line by line | nothing |
| Shared | skill | `.agents/skills/*/SKILL.md` | `.agents/skills/*/SKILL.md` |

**Rules of the reading:**
- A skill: one item by real path. Two roots that reach the same file (a link of `.claude/skills` towards `.agents/skills`) give one item whose `tools` holds each tool that reaches it: `claude` for `.claude/skills`, `zcode` for `.zcode/skills`, `hermes` for `.hermes/skills`; a folder of `.agents/skills` has the tools of the links that reach it and none when no link does. The account and a project give two items (two scopes). The name and the description come from the front matter (`readSkillFile` of `skills.ts`), the name of the folder when the front matter gives none.
- A definition (subagent): `name` of the front matter, else the name of the file; `description`; `detail.tools` from `tools` (a comma list: `Read, Bash, Glob`), `detail.model` from `model`, `detail.skills` from `skills` (a list). A Hermes profile: the name of its folder, `description` = the first line of `SOUL.md` that is neither empty nor a heading, cut at 200 characters; `SOUL.md` alone is read, never another file of the folder.
- A hook of the settings: `hooks` is an object by event; each entry holds `matcher` (optional) and `hooks`, a list of `{ type, command }`; one item by hook of type `command`: `name` = the event, then ` / ` and the matcher when there is one; `description` = its command with the home shortened to `~`; `detail.events` = [event]; `detail.matcher` = the matcher or absent. A file of `.claude/hooks/` or `.hermes/hooks/` (any file, a leading dot skipped): `name` = the name of the file; `description` = its first line that starts with `#` after a shebang, else empty; `path` = the file.
- A command: the front matter gives `name` (else the name of the file), `description`, `detail.argumentHint` from `argument-hint`, `detail.tools` from `allowed-tools`. The folders are walked two levels deep at most.
- A plugin: Claude `installed_plugins.json` answers `{ version, plugins: { "<name>@<marketplace>": [ { scope, installPath, version, ... } ] } }`; one item by version installed: `name` = `<name>@<marketplace>`, `scope` "plugin", `source` = the marketplace, `detail.version`, `path` = `installPath`, `detail.counts` = what `installPath` holds (`skills`, `agents`, `commands`, `hooks`: the number of entries of each folder), `enabled` from `enabledPlugins[<name>@<marketplace>]` of the settings of Claude when the key is there. ZCode answers `{ version, plugins: [ { id, name, marketplace, version, installPath, ... } ] }`, read the same way (`name` = `id`). A marketplace of `known_marketplaces.json` (Claude: an object by name, each `{ source: { source, repo }, installLocation, lastUpdated }`; ZCode: `{ version, marketplaces: [ { id, name, description, source: { source, repo | url }, pluginCount, ... } ] }`): one item `kind` "plugin", `scope` "plugin", `detail.marketplace` true, `description` = its description, `detail.counts.plugins` = `pluginCount` when the file gives it, `path` = `installLocation` or empty. A plugin of Hermes: a folder of `.hermes/plugins/`, `name` = the folder, `path` = the folder.
- A MCP server: one item by server, `name` = its name, `description` = the file it comes from, `path` = the file. Claude: `mcpServers` of `.mcp.json` (an object by name). ZCode: `mcp` of `.zcode/cli/config.json`: the keys of `mcp.servers` when it is an object, the `name` of each entry when it is a list. Hermes: in `config.yaml`, the block that opens on a line `mcp_servers:` at column 0; the names are the keys indented under it at the first level of indentation met, each a line `<spaces><name>:` ; the block ends at the first line at column 0. No other line of the file is read.
- `maskSecrets` replaces: a run of `sk-` followed by 8 characters or more; the value that follows `token`, `key`, `secret`, `password` or `apikey` (whatever the case) and a `=` or a `:`, when it holds 12 characters or more without a space; a run of 32 characters or more of letters and digits. Each by eight `*`. It touches names, descriptions, commands and versions alike.

**The code of two delicate parts:**
```ts
/** A skill met by two roads (a link) is one item: the real path is its key, the tools add up. */
function addSkill(items: Map<string, HarnessItem>, tool: HarnessTool, scope: HarnessScope, folder: string): void {
  if (folder.split(sep).some((part) => part === "" || part === "." || part === "..")) return;
  const file = join(folder, "SKILL.md");
  let real: string;
  try {
    real = realpathSync(file);
  } catch {
    return;
  }
  const header = readSkillFile(real);
  const held = items.get(real);
  const base: HarnessItem = held ?? {
    kind: "skill",
    scope,
    name: header?.name ?? basename(folder),
    description: maskSecrets(header?.description ?? ""),
    path: real,
    tools: [],
  };
  if (!base.tools.includes(tool)) base.tools = [...base.tools, tool].sort();
  items.set(real, base);
}

/** The names of the servers of Hermes: the keys under `mcp_servers:`, at the first indentation met. */
export function hermesMcpServers(text: string): string[] {
  const lines = text.split(/\r?\n/);
  const open = lines.findIndex((line) => /^mcp_servers:\s*(#.*)?$/.test(line));
  if (open < 0) return [];
  let indent = -1;
  const names: string[] = [];
  for (const line of lines.slice(open + 1)) {
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    const width = line.length - line.trimStart().length;
    if (width === 0) break;
    if (indent < 0) indent = width;
    if (width !== indent) continue;
    const key = /^([A-Za-z0-9][\w.-]*):/.exec(line.trim());
    if (key && !names.includes(key[1]!)) names.push(key[1]!);
  }
  return names.sort();
}
```

**The part of ThinnyTT (`thinnyHarnessItems`):**
- One item by source of the base: `kind` "skill", `scope` "user", `name` = the id of the source, `description` = its description or its repository, `path` "", `tools` ["thinnytt"], `detail.counts.skills` = `count`, `enabled` = `ready`.
- One item by savoir-faire appris: `kind` "skill", `scope` "user", `name`, `description`, `path` "", `tools` ["thinnytt"], `detail.learned` true.
- One item by specialist: `kind` "subagent", `scope` "user", `name`, `description`, `path` "", `tools` ["thinnytt"], `detail.specialist` true, `detail.skills` = its skills, `detail.model` = its model when it has one.

**`buildHarnessInventory`:** the items sorted by kind (the order of `HarnessKind`), then by scope (`project`, `user`, `plugin`), then by name; the first 400 kept and a warning « N items were left out beyond 400 » when more were read; `counts` by kind over the items kept.

**Tests (`tests/harness-inventory.test.ts`), on a home built by the test:**
- "a skill reached by a link is one item with the tools that reach it": `~/.agents/skills/figma/SKILL.md` real; `~/.claude/skills/figma` and `~/.zcode/skills/figma` links towards it; `~/.hermes/skills/alone/SKILL.md` real: three items, `figma` with `tools` `["claude", "zcode"]` and the real path, `alone` with `["hermes"]`, and `~/.agents/skills/lone/SKILL.md` with `[]`.
- "the account and a project give two scopes": the same skill in `~/.claude/skills` and in `<project>/.claude/skills`: two items, scopes `user` and `project`.
- "a definition says its tools, its model and its skills": `~/.claude/agents/reviewer.md` with `tools: Read, Bash`, `model: inherit`, `skills:` as a list: `detail.tools` `["Read", "Bash"]`, `detail.model` `inherit`, `detail.skills` the list.
- "a Hermes profile is read by its folder and its SOUL.md alone": `~/.hermes/profiles/dev/SOUL.md` and an `auth.json` beside it: one item named `dev`, whose description is the first line of the soul; the test asserts that the content of `auth.json` is in no field.
- "a hook is shown by its events, its matcher and its command, never by the env block": `~/.claude/settings.json` with an `env` that holds `ANTHROPIC_AUTH_TOKEN` of a synthetic value and two hooks: two items; the value of the token is in no field nor warning of the inventory.
- "a command says its hint and its tools": `~/.claude/commands/team/lint.md` (two levels): found, `detail.argumentHint`, `detail.tools`.
- "a plugin says its version, what its folder holds and whether it is enabled": `installed_plugins.json` of Claude and of ZCode, a folder of plugin with `skills/` (2 entries), `agents/` (1), `enabledPlugins` in the settings: the items, their counts, `enabled`.
- "a marketplace is an item that counts its plugins": `known_marketplaces.json` of both tools.
- "the servers are named and nothing else": `.mcp.json`, `mcp` of ZCode (an object, then a list), `mcp_servers:` of Hermes with a server whose block holds a `token:` line: the names alone; the token is in no field.
- "what looks like a secret is masked": `maskSecrets` on the four shapes.
- "the front matter gives its fields and the body": `readFrontMatter` on a scalar, a list, a block scalar, a file without front matter.
- "beyond 400 items a warning says how many were left out".
- "the part of ThinnyTT": the sources counted by source, the savoir-faire, the specialists, each with `tools` `["thinnytt"]`.

**Steps:**
- [ ] Write the types in `shared`, the test of `protocol.test.ts` that pins their presence (as it pins `SubagentSummary`).
- [ ] Write the tests of the reader, run them RED: `bun test --timeout 20000 ./packages/daemon/tests/harness-inventory.test.ts`
- [ ] Write `harness-inventory.ts`; run GREEN; `bun run typecheck`.
- [ ] Commit: `feat: le lecteur de l'inventaire des outils` (explicit paths, never pushed).

### Task 2: The part of ThinnyTT, the cache and the routes

**Files:**
- Modify: `packages/daemon/src/orchestrator.ts` (near `getSnapshot`, :676, and after the methods of the skills)
- Modify: `packages/daemon/src/server.ts` (after the route `/api/skills/match`, near :1650)
- Modify: `packages/daemon/src/remote-access.ts` (after the rule of the specialists, :52)
- Test: `packages/daemon/tests/harness-routes.test.ts` (new), `packages/daemon/tests/remote-access.test.ts`

**Interfaces (orchestrator):**
```ts
/** The inventory of the account, or of a project chosen; read again when the last reading is older than a minute. */
public harnessInventory(projectId?: string | null): HarnessInventory;
/** The same, read again now. */
public refreshHarnessInventory(projectId?: string | null): HarnessInventory;
/** A file the inventory lists, read up to 64 KB; null for any other path. */
public readHarnessFile(path: string): HarnessFile | null;
```
- A private `Map<string, { at: number; inventory: HarnessInventory }>` by key (the id of the project, or "" for the account); a constant `HARNESS_TTL_MS = 60_000`; `HARNESS_READ_BYTES = 65_536`.
- An unknown project throws the error the routes of a project throw for an unknown id (read how `/api/projects/:id/skills` answers it and do the same: 404 `{ error: "Project not found" }`).
- `readHarnessFile`: reads the inventory of the account AND of every project ThinnyTT knows (so a file shown in the section of a project opens too): one of them must list an item whose `path`, by real path, equals the path asked; the comparisons use `realpathSync` on both sides, a failure answering null. The content is read with the file opened read only, at most `HARNESS_READ_BYTES`, and masked by `maskSecrets`. A folder is never read as a file (a plugin's `path` is a folder: it answers null).

**Routes (server):**
| Method and path | Answers |
|---|---|
| `GET /api/harness?project=<id>` | `{ inventory }`; 404 for an unknown project |
| `POST /api/harness/refresh?project=<id>` | `{ inventory }`; 404 for an unknown project |
| `GET /api/harness/file?path=<absolute>` | `{ file }`; 404 `{ error: "File not in the inventory" }` for any other path, for a relative path, for a folder |

**The phone:** in the function of `remote-access.ts` that says what a phone may (after the rule of the specialists): `if (method !== "GET" && pathname.startsWith("/api/harness")) return false;`.

**Tests (`tests/harness-routes.test.ts`, with `startQuietServer` of `./support/quietServer` and a temporary home passed the way the support takes a home, or a new option `home` of the support when it has none):**
- "the inventory answers the account and a project, with the part of ThinnyTT": a base of two sources and one learned skill and one specialist; `GET /api/harness` answers their items with `tools` `["thinnytt"]`; `GET /api/harness?project=<id>` answers the items of the project's `.claude/skills` with the scope `project`.
- "a reading is kept for a minute and read again on demand": a file added after the first reading is absent from the second `GET` within the minute, present after `POST /api/harness/refresh`.
- "an unknown project answers 404".
- "a file answers only when the inventory lists it": a listed `SKILL.md` answers its content with what looks like a key masked; the home's `.claude/settings.json`, a relative path, a folder and a file outside every root answer 404.
- (`tests/remote-access.test.ts`) "a phone reads the inventory and never asks a refresh": `GET /api/harness` allowed, `POST /api/harness/refresh` refused.

**Steps:**
- [ ] Tests RED, then the orchestrator, the routes and the rule of the phone; GREEN; typecheck.
- [ ] Commit: `feat: les routes de l'inventaire` (explicit paths, never pushed).

### Task 3: The page Inventaire

**Files:**
- Modify: `packages/ui/src/api.ts` (after `getSkillBase`, near :1070)
- Create: `packages/ui/src/components/settings/HarnessPane.tsx`, `packages/ui/src/components/HarnessReader.tsx`, `packages/ui/src/harness.ts`
- Modify: `packages/ui/src/components/settings/settingsNav.ts` (:10 the type, :44 the pages of the group Agents, :58 the labels, the hints of the search), `packages/ui/src/components/SettingsPanel.tsx` (near :409), `packages/ui/src/settingsStrings.ts` (:29 fr, :302 en), `packages/ui/src/i18n.ts` (`dict.fr` and `dict.en`), the sheet that holds the rules of the settings (near those of `skill-sources`)
- Test: `packages/ui/tests/harness-pane.test.tsx` (new), `packages/ui/tests/settings-nav.test.tsx`, `packages/ui/tests/settings-pages.test.tsx` (:155, fifteen panes become sixteen), `packages/ui/tests/settings-panel.test.tsx` (:126, fifteen buttons become sixteen)

**Interfaces:**
- (api) `getHarness(projectId?: string | null): Promise<{ inventory: HarnessInventory }>`; `refreshHarness(projectId?: string | null): Promise<{ inventory: HarnessInventory }>`; `readHarnessFile(path: string): Promise<{ file: HarnessFile }>`; the types imported from `@thinnytt/shared`.
- (`harness.ts`, pure, tested)
```ts
export const HARNESS_KINDS: readonly HarnessKind[] = ["skill", "subagent", "hook", "command", "plugin", "mcp"];
export const HARNESS_TOOLS: readonly HarnessTool[] = ["claude", "zcode", "hermes", "thinnytt"];
export interface HarnessFilter { kind: HarnessKind | "all"; tool: HarnessTool | "all"; scope: "account" | "project" | "plugin"; query: string; }
export function filterHarnessItems(items: readonly HarnessItem[], filter: HarnessFilter): HarnessItem[];
export const HARNESS_ROWS_MAX = 200;
```
`filterHarnessItems` keeps an item when: its kind is the one asked or the kind is `all`; one of its tools is the one asked or the tool is `all`; its scope is `plugin` when the scope asked is `plugin`, and is not `plugin` otherwise; its name and its description, folded (lower case, without accents), hold every word of the query.
- (`HarnessReader.tsx`) `HarnessReader: React.FC<{ file: HarnessFile; onClose: () => void }>`: a `section.journal-section.skread` as `SkillReader` draws one (`components/report/SkillsSection.tsx:38`): the name of the file as its heading, its path shortened to `~`, the fields of its front matter as a list of facts (the key, then the value or the values joined by « , »), the body as Markdown by `ChatMarkdown`. The console holds its own `splitFrontMatter(text)` in `harness.ts` (the contract of `skillBody`, with the fields), tested.
- (`HarnessPane.tsx`) `HarnessPane: React.FC<{ projects: readonly ProjectRecord[] }>`:
  - Reads `api.getHarness(projectId)` on mount, on each change of the scope and after « Actualiser ».
  - The head: the six kinds as filters (a button by kind: « Compétences 312 », « Sous-agents 31 », « Hooks 6 », « Commandes 3 », « Plugins 44 », « Serveurs MCP 5 », the counts of `inventory.counts`, a kind at zero drawn with its count and still clickable), a filter of tool (all, Claude Code, ZCode, Hermes, ThinnyTT), a filter of scope (« Le compte », each project by its name, « Les plugins »), a search (`input[type=search]`, `aria-label` « Chercher dans l'inventaire »), « Actualiser », and the date of the reading in relative time.
  - The rows: `ul.harness-list > li.harness-row`: `span.harness-kind` (the word of the kind), `span.harness-name` (the name, in the monospace of what is typed or copied when it is a path or a command of a hook), `span.harness-tools` (the labels of the tools joined by « · »), `span.harness-desc` (the description on one line, cut by an ellipsis, the whole text in `title`), and « Lire » (`button.mini-btn`) when `path` is not empty and the item is not a marketplace. Beyond 200 rows: « N de plus ».
  - « Lire » calls `api.readHarnessFile(path)` and draws `HarnessReader` above the list; a 404 draws « Ce fichier n'est plus dans l'inventaire. ».
  - Nothing of an emoji nor of Lucide. The rules of the page go in the sheet of the settings: the row on one line by the grid `auto 1fr auto`, a gap of 16 px, a border-bottom neutral; the description with `overflow: hidden; text-overflow: ellipsis; white-space: nowrap`.
- The column: `SettingsTab` gains `"inventory"`; the group Agents lists `["providers", "assistant", "agents", "skills", "inventory", "projects"]`; `TAB_LABEL.inventory = "tabInventory"`; `SETTINGS_STRINGS`: `tabInventory: "Inventaire"` (fr) and `"Inventory"` (en); the hints of the search of the column gain the words of the page (compétences, sous-agents, hooks, commandes, plugins, mcp).
- `SettingsPanel`: `{id === "inventory" && <HarnessPane projects={projects} />}`.
- The words of the page in `i18n.ts`, in both languages, straight apostrophe, that says "tu": `inventoryKindSkill` « Compétences », `inventoryKindSubagent` « Sous-agents », `inventoryKindHook` « Hooks », `inventoryKindCommand` « Commandes », `inventoryKindPlugin` « Plugins », `inventoryKindMcp` « Serveurs MCP », `inventoryToolAll` « Tous les outils », `inventoryScopeAccount` « Le compte », `inventoryScopePlugins` « Les plugins », `inventorySearch` « Chercher dans l'inventaire », `inventoryRefresh` « Actualiser », `inventoryReadAt` « Lu {when} », `inventoryRead` « Lire », `inventoryMore` « {count} de plus », `inventoryEmpty` « Rien ne répond à ces filtres. », `inventoryFailure` « L'inventaire n'a pas pu être lu. », `inventoryFileGone` « Ce fichier n'est plus dans l'inventaire. », `inventoryWarnings` « {count} avertissements » (the warnings drawn under the list, one line each).

**Tests (`tests/harness-pane.test.tsx`):**
- `harness.ts`: "the filters narrow by kind, by tool, by scope and by words" (accented and folded words); "the front matter is split from the body".
- The pane, rendered on the server with `api` replaced by a fake (read how `settings-pages.test.tsx` fakes `api`): "the kinds are drawn as filters with their counts"; "a row says its kind, its name, its tools, its description and Lire"; "an item without a path has no Lire" (a savoir-faire appris); "the warnings are listed"; no emoji in the markup, no `lucide` in the source of the pane (a source pin, as other tests pin it).
- The three tests of the column: sixteen pages, the page in the group Agents after « Compétences ».

**Steps:**
- [ ] Tests RED; the pane, the reader, the pure helpers, the api, the column and the words; GREEN; typecheck.
- [ ] Commit: `feat(ui): la page Inventaire` (explicit paths, never pushed).

### Task 4: The list « Compétences installées » leaves the page Compétences

**Files:**
- Modify: `packages/ui/src/components/settings/SkillsPane.tsx` (:10 `SKILLS_USER_ONLY`, :36 the state, :73 the call of `listSkills`, :220-250 the second group), `packages/ui/src/components/SettingsPanel.tsx` (the pane receives `onOpenInventory: () => void`), `packages/ui/src/i18n.ts`
- Test: `packages/ui/tests/settings-pages.test.tsx`, `packages/ui/tests/settings-projects.test.tsx` (read what they pin of the pane)

**What changes:** the second group (« Compétences installées », its selector of project or account, its list) goes. Under the first group, a `SettingNote` says « Les compétences installées dans tes outils, celles de tes projets et de leurs dossiers sont dans l'inventaire. » with a button « Ouvrir l'inventaire » that opens the page (`onOpenInventory`). `api.listSkills` stays: the tab Compétences et agents of a project reads it. The words `skillsInstalledTitle`, `skillsHint`, `skillsUserOnly` and those of the selector leave `i18n.ts` when nothing else reads them (search before removing).

**Test:** "the page Compétences points to the inventory instead of the list of the installed": the markup holds the note and its button, neither « Compétences installées » nor a call of `listSkills`.

**Steps:**
- [ ] Test RED; the change; GREEN; typecheck.
- [ ] Commit: `refactor(ui): la liste des compétences installées passe à l'inventaire` (explicit paths, never pushed).

### Task 5: The section « Outils du dossier » of a project

**Files:**
- Create: `packages/ui/src/components/report/ProjectToolsSection.tsx`
- Modify: `packages/ui/src/components/report/TeamTab.tsx` (:19 the type, :28-36 the tabs), `packages/ui/src/i18n.ts` (`teamSubTools` « Outils du dossier » / « Folder tools », the words of the empty state)
- Test: `packages/ui/tests/project-tools-section.test.tsx` (new), `packages/ui/tests/project-tabs.test.tsx`

**What it draws:** `ProjectToolsSection: React.FC<{ project: ProjectRecord; refreshKey: number }>` reads `api.getHarness(project.id)` through `useProjectRead` (as `SkillsSection` does, `minIntervalMs: 60_000`) and keeps the items of the scope `project`: a line of counts by kind (« 2 compétences · 1 sous-agent · 3 hooks », a kind at zero left out), then the rows as the page draws them (the same markup `harness-list`, `harness-row`; « Lire » opens `HarnessReader` above), an empty state « Rien dans les dossiers .claude, .zcode et .agents de ce projet. », a failure « L'inventaire n'a pas pu être lu. ». A project without a path reads nothing and draws the empty state.
- `TeamTab`: a third section `{ id: "tools", label: t("teamSubTools") }` after « Agents »; the section is drawn for `section === "tools"`.

**Tests:** "the section counts what the folders of the project declare and lists it" (a fake `api.getHarness` answering items of both scopes: the account ones stay out); "a project that declares nothing says so"; `project-tabs.test.tsx`: the three section tabs in order.

**Steps:**
- [ ] Tests RED; the section and the tab; GREEN; typecheck.
- [ ] Commit: `feat(ui): les outils du dossier d'un projet` (explicit paths, never pushed).

### Task 6: The README

**Files:** `README.md` (the paragraph « **Competences.** » :64, a paragraph « **Inventaire.** » after « **Sous-agents.** » :48)

**What it says:** the page Inventaire of the settings (group Agents) lists, for Claude Code, ZCode, Hermes, the shared folder, a project chosen and ThinnyTT, every skill, definition of a subagent, hook, command, plugin and MCP server, with filters by kind, by tool and by scope, a search, and « Lire » which draws the file; the tab Compétences et agents of a project has a section « Outils du dossier »; the inventory reads only and shows no secret (an `env` block is never read, what looks like a key is masked). In the style of the file (its capitals without accents, its straight apostrophes), no em dash.

**Test:** the paragraph present and without U+2014 (as the test of the README of plan 1 pins its paragraph, if one exists; else none).

**Steps:**
- [ ] Commit: `docs: l'inventaire dans le README` (explicit paths, never pushed).

## Verification of the whole plan

1. `bun run typecheck`; the whole suite on a clean export of the head, slice by slice, as plan 1 did.
2. On his machine, by a throwaway script under `/private/tmp` that imports the reader of the export and prints counts alone (by kind, by tool, the warnings), never a description: the numbers are compared with the inventory of 2026-12-20 (`04-machine-inventory.md`): 70 entries in `~/.claude/skills` of which 30 links; 9 agents, 1 command, 4 hooks in the settings, 2 files in `hooks/`; 28 plugins installed and 7 marketplaces for Claude; ZCode: 146 entries of which 64 links, 18 agents, 1 command, 32 plugins, 6 marketplaces; Hermes: 5 profiles, 1 plugin; the shared folder: 41 skills.
3. A trial daemon on a copy of his base, a false home, its own port: the page Inventaire opened in the driven browser, the filters, the search, « Lire » on a skill, on a definition, on a hook; the section « Outils du dossier » of the project CoAuto (it declares agents, skills and settings); no value of `env` anywhere in the answer of `/api/harness` (the throwaway script asserts, on his real file of settings, that a synthetic marker is absent, without printing the file).
4. The sheet before and after, shown in the chat and opened in his browser, as the rounds before.
