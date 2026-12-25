# Definitions of subagents. Implementation plan 3

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A definition of subagent (name, description of when to use it, instructions, tools, model, skills of the base) lives in ThinnyTT: created by hand or from a specialist, imported from the inventory, given to the sessions Claude Code that ThinnyTT launches, written into the folder `agents` of Claude Code or ZCode with a mark, and delegated to by the assistant with the tool `delegate`.

**Architecture:** One table `subagents` beside the table `specialists`, the same shape of store (slug unique, retire without delete). A file `subagents.ts` holds the pure helpers: the mark of a file written by ThinnyTT, the file built and read, the slug. The orchestrator validates, imports from the files the inventory lists, exports into `<home>/.<tool>/agents/`, and hands every available definition to each turn of Claude Code (`--agents <json>`, a capability `acceptsInlineSubagents`). The assistant gains the tool `delegate`, an order tool, which creates a session titled « Sous-agent <name> : <task> », briefed by a block `[ThinnyTT subagent]` where the block of a specialist stands. The console gains a group « Sous-agents » in the page Agents.

**Tech Stack:** Bun 1.3, TypeScript, `bun:sqlite`, `node:fs` (write limited to the three folders `agents`), React 19 rendered on the server in the tests, Bun test.

**Spec:** `docs/superpowers/specs/2026-12-20-agent-harness-design.md`, section "3. Definitions of subagents (plan 3)", the table `subagents` under "Data", the routes `/api/subagents` under "Routes", decisions 10, 11, 12, 22 and 23.

## Global Constraints

- Packages: `packages/shared` (types), `packages/daemon`, `packages/ui`. No new dependency.
- The table is created in `initSchema()` and never in the list of migrations (like `specialists`, `db.ts:1302-1325`); it carries no column to add later.
- Every value in SQL is bound (`?`). Never a number or a text written into a statement.
- The writes on the disk of the owner are limited to `<home>/.claude/agents/` and `<home>/.zcode/agents/`, the tool checked against these two (Hermes is out: it reads no folder `agents`, its store holds profiles), the file named `<slug>.md` with a slug that matches `^[a-z0-9-]+$` (the slug comes from `slugOf`, `specialist-design.ts:147-157`). A file that exists and does not carry the mark is never written nor removed. Nothing else in the folders of the agents is read or written.
- Never print nor log a secret. An imported file is copied as it is into the base (it is shown to the owner in the settings alone); the reader of the inventory of plan 2 keeps masking what it answers.
- The stores of the agents stay opened read-only: this plan writes only the marked files of definitions.
- No em dash (U+2014) in any source or test. The French of the interface says "tu", with the straight apostrophe (U+2019 is refused). No emoji, no Lucide; icons of `Icons.tsx` and `NodIcons.tsx` alone, 12, 14 or 16 px; neutral borders; no glass (no `backdrop-filter`, no half-transparent surface); no badge nor pill above or beside a title; a transition of 200 ms at most; the tokens of spacing (4, 8, 16, 24, 32, 48, 64) and of type; a button stays visible and readable at rest; on the hover a colour or an opacity alone; what is typed or copied in monospace (`code.is-code`).
- The Expert console is closed by a flag: the Simple workspace is the interface to serve.
- Tests run by path with `./`: `bun test --timeout 20000 ./packages/daemon/tests/<file>.test.ts`; in the interface `bun test --cwd packages/ui --timeout 20000 ./tests/<file>`. A test builds a temporary home with synthetic files (`mkdtempSync`): never a test on the real home, never an export into `~/.claude` of the owner. Never write a date in a test that leaves a window of hours: build it from the clock.
- An Edit keeps its hunks away from the model requests of `assistant.ts` and away from any `Bun.spawn` line: a security hook reads them as faults when the hunk touches them. The tool `delegate` is added as a `case` of `executeTool` and an entry of `getToolSchemas`, beside `create_session`, which touches neither.

## File structure

| File | Responsibility |
|---|---|
| `packages/shared/src/index.ts` | `SubagentDefinition`; `OrderBlockName` gains `"subagent"`; the answer types of the routes. |
| `packages/daemon/src/db.ts` | The table `subagents`, its readers and writers, the dedup of the slug. |
| `packages/daemon/src/subagents.ts` | The pure helpers: the caps, the mark, the file built and read, the slug, the block of brief. |
| `packages/daemon/src/order-brief.ts` | `OrderInput.subagent`; the first step draws the block of the definition or the one of the specialist. |
| `packages/daemon/src/orchestrator.ts` | Creation by hand and from a specialist, import, export, the definitions handed to Claude Code, the brief of a delegated session, `CreateSessionInput.subagentSlug`. |
| `packages/daemon/src/adapters/types.ts` | `InlineSubagent`, `StartTurnOptions.subagents`, `acceptsInlineSubagents`. |
| `packages/daemon/src/adapters/claude.ts` | `--agents <json>` on the line of a turn. |
| `packages/daemon/src/assistant.ts` | The tool `delegate` (schema and `case`). |
| `packages/daemon/src/tool-loop-guard.ts` | `delegate` in `ORDER_TOOLS`. |
| `packages/daemon/src/harness-inventory.ts` | `thinnyHarnessItems` gains `definitions` (file created by plan 2). |
| `packages/daemon/src/server.ts` | The five routes of the definitions. |
| `packages/daemon/src/remote-access.ts` | A phone reads the definitions and changes none. |
| `packages/daemon/tests/support/quietServer.ts` | The `subagents` of a turn recorded (Task 4); no option `home` (a temporary home is given by `process.env.HOME`). |
| `packages/ui/src/api.ts` | The methods of the definitions. |
| `packages/ui/src/components/settings/SubagentsGroup.tsx` | The group Sous-agents: list, form, export, import. |
| `packages/ui/src/components/settings/AgentsPane.tsx`, `SpecialistsGroup.tsx` | The group in the page, « En faire un sous-agent ». |
| `packages/ui/src/components/report/OrderPreview.tsx`, `packages/ui/src/i18n.ts`, `packages/ui/src/settingsStrings.ts` | The block of the preview, the words. |
| `README.md` | The paragraph "Subagent definitions." (in English, like the README). |

**Form of the steps.** Each task gives its contracts whole (types, signatures, statements, routes) and its tests by name with what they arrange and what they assert; the code of the delicate parts is written out (the export with its mark, the arguments given to Claude Code, the tool `delegate`); the rest is described, and the implementer writes it after reading the file it changes. Plan 2 runs before this plan and lands first: its `harness-inventory.ts`, its methods `harnessInventory`, `refreshHarnessInventory`, `readHarnessFile`, its routes `/api/harness` and its page Inventaire are facts this plan builds on, and its way of reading the home is the one this plan reuses: the function `harnessHome` of `orchestrator.ts` (`process.env.HOME` when it holds a value, else `homedir()`, read at each call), its tests giving a temporary home through `process.env.HOME` and restoring it in a hook that always runs (`harness-routes.test.ts`). No option `home` is added anywhere. Line numbers are those of the tree of 2026-12-21 (head `b96d95a`, plan 1 landed): read them again before editing.

---

### Task 1: The table and the store of definitions

**Files:**
- Modify: `packages/shared/src/index.ts` (`SubagentSummary` :259 for the place, `OrderBlockName` :34)
- Modify: `packages/daemon/src/db.ts` (`initSubagentColumns` :1562 for the place of the columns; the table goes in `initSchema` beside `specialists` :1302-1325; the functions beside the ones of the specialists :3945-4050)
- Create: `packages/daemon/src/subagents.ts`
- Test: `packages/daemon/tests/subagents-db.test.ts` (new), `packages/shared/tests/protocol.test.ts`

**Interfaces:**
- Produces (shared):
```ts
/** A definition of subagent ThinnyTT holds, and may give to an agent or to a session it launches. */
export interface SubagentDefinition {
  id: string;
  slug: string;
  name: string;
  /** When to use it: what the agent reads to decide to launch it. */
  description: string;
  /** How it works: the body the agent reads once launched. */
  instructions: string;
  /** The tools it may use, empty for all of them. */
  tools: string[];
  /** The model it starts with, empty for the one of the session. */
  model: string;
  /** Skills of the base it works with. */
  skills: string[];
  /** Where it came from: "by hand", "specialist:<id>", or "<tool>: <path>" for an import. */
  source: string;
  /** The tools whose folder agents holds the marked file, read from the disk. Filled by the route of the list alone. */
  exported?: string[];
  /** False: never passed to a session nor exported, shown folded in the settings. */
  available: boolean;
  retiredAt: string | null;
  createdAt: string;
  updatedAt: string;
}
export type OrderBlockName = "specialist" | "subagent" | "skills" | "instructions" | "memory" | "computer-use" | "order" | "recap-note" | "business-logic" | "schema";
```
- Produces (db):
```ts
listSubagents(): SubagentDefinition[];                 // by name, capitals aside
getSubagent(id: string): SubagentDefinition | null;
findSubagentBySlug(slug: string): SubagentDefinition | null;
createSubagent(input: {
  slug: string; name: string; description?: string; instructions?: string;
  tools?: string[]; model?: string; skills?: string[]; source?: string;
}): SubagentDefinition;
updateSubagent(id: string, patch: {
  name?: string; description?: string; instructions?: string;
  tools?: readonly string[]; model?: string; skills?: readonly string[];
  available?: boolean;
}): SubagentDefinition | null;
```
- Produces (`subagents.ts`, pure):
```ts
export const SUBAGENT_NAME_MAX = 80;
export const SUBAGENT_DESCRIPTION_MAX = 500;
export const SUBAGENT_INSTRUCTIONS_MAX = 4000;
export const SUBAGENT_TOOLS_MAX = 20;
export const SUBAGENT_SKILLS_MAX = 5;
export const SUBAGENT_EXPORT_MARK = "<!-- written by ThinnyTT: safe to replace -->";
export const SUBAGENT_EXPORT_TOOLS = ["claude", "zcode"] as const;
export type SubagentExportTool = (typeof SUBAGENT_EXPORT_TOOLS)[number];
export function isSubagentExportTool(value: string): value is SubagentExportTool;
export function hasThinnyMark(text: string): boolean;
export function agentsFolderOf(tool: SubagentExportTool, home: string): string;
export function buildSubagentFile(definition: {
  name: string; description: string; instructions: string;
  tools: readonly string[]; model: string; skills: readonly string[];
}): string;
export function definitionFromFile(fileName: string, text: string): {
  name: string; description: string; instructions: string;
  tools: string[]; model: string; skills: string[];
} | null;
export function nextSlug(base: string, taken: ReadonlySet<string>): string;
```

**Rules:**
- The table, beside `specialists`:
```sql
CREATE TABLE IF NOT EXISTS subagents (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  tools_json TEXT NOT NULL DEFAULT '[]',
  model TEXT NOT NULL DEFAULT '',
  skills_json TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL DEFAULT '',
  available INTEGER NOT NULL DEFAULT 1,
  retired_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
```
- `available` is the one switch; `retired_at` follows it: a patch `available: false` writes `retired_at = now`, `available: true` writes `retired_at = NULL`. `DELETE /api/subagents/:id` (Task 2) retires the row and never removes it, as `DELETE /api/specialists/:id` does for a specialist (`server.ts:1703`).
- `buildSubagentFile` answers the front matter, a blank line, the instructions, a blank line and the mark as its last line:
```
---
name: <name>
description: <description on one line, its line breaks folded to spaces>
tools: Read, Bash        (only when some)
model: sonnet            (only when one)
skills:                  (only when some, a list of "  - <name>")
---
<instructions>

<!-- written by ThinnyTT: safe to replace -->
```
- `hasThinnyMark` answers true when the text holds `SUBAGENT_EXPORT_MARK` or starts a line with `<!-- written by ThinnyTT`: a file written by an older ThinnyTT counts.
- `definitionFromFile` reads the front matter with `readFrontMatter` of `harness-inventory.ts` (plan 2): `name` from the field, else the name of the file without `.md`; `description`; `tools` from a comma list (`Read, Bash`) or a list; `model`; `skills` the same two shapes; `instructions` = the body trimmed. A file without front matter is still a definition when the text is not empty: the name falls back to the file, the rest empty.
- `nextSlug(base, taken)`: `base` when free, else `base-2`, `base-3`, and so on.
- `agentsFolderOf(tool, home)`: `join(home, "." + tool, "agents")`.

Ruling of the controller (2026-12-21), confirmed: a definition retired keeps its row for ever (soft delete, as the specialists); the cost if wrong: a definition removed by mistake cannot be brought back from the base, and the exports on the disk would keep pointing at nothing.

**Tests (`tests/subagents-db.test.ts`), a base in a temp folder, dates built from the clock:**
1. "a definition is written and read": `createSubagent` with every field; `getSubagent` answers it whole, `tools` and `skills` parsed from the JSON; `listSubagents` orders by name, capitals aside.
2. "the slug is unique and deduped": two creations of the name "Reviewer" through `nextSlug` against the slugs of the base: the second answers the slug `reviewer-2`; `findSubagentBySlug` finds each.
3. "a definition is changed field by field": `updateSubagent` of the name and the tools: the rest stays; an unknown id answers null.
4. "retiring turns the flag and dates the row": `available: false` answers `available: false` and a `retiredAt` set; `available: true` clears `retiredAt`; `listSubagents` still answers it.
5. "the file of a definition ends with the mark": `buildSubagentFile` ends with `SUBAGENT_EXPORT_MARK`, carries the front matter with `tools` as a comma list, and leaves `model` out when empty; `hasThinnyMark` true on it, false on a file of the owner without it.
6. "a file of definition is read back": a text with front matter `tools: Read, Bash`, a `skills` list and a body: `definitionFromFile` answers the fields and the body; the name falls back to the file name when the front matter holds none; a text with no front matter still answers a definition named by the file.
7. "the helpers refuse what does not belong": `isSubagentExportTool("thinnytt")` false, `("claude")` true; `nextSlug("reviewer", new Set(["reviewer", "reviewer-2"]))` answers `reviewer-3`; `agentsFolderOf("claude", "/home/x")` answers `/home/x/.claude/agents`.
8. In `packages/shared/tests/protocol.test.ts`: "the definition of a subagent is a type of the protocol": a literal `SubagentDefinition` typechecks and `"subagent"` is a member of `OrderBlockName`.

**Steps:**
- [ ] Write the types in `shared`, the pin of `protocol.test.ts`, the tests of the store and the helpers; run RED: `bun test --timeout 20000 ./packages/daemon/tests/subagents-db.test.ts`
- [ ] Write the table in `initSchema`, the functions in `db.ts`, `subagents.ts`; run GREEN; `bun run typecheck` (the new member of `OrderBlockName` is drawn by Task 5: `OrderPreview.tsx:13-23` satisfies `Record<OrderBlockName, string>`, so add `"subagent": "contextBlockSubagent"` to `BLOCK_KEYS` and the two words to `i18n.ts` in this task too, « Sous-agent » / "Subagent", so the three packages typecheck)
- [ ] Commit: `feat: la table des définitions de sous-agents` (explicit paths, never pushed)

### Task 2: The routes, the validation, the phone, the definitions in the inventory

**Files:**
- Modify: `packages/daemon/src/orchestrator.ts` (`createSpecialistByHand` :1869 is the model to follow; the new methods beside it)
- Modify: `packages/daemon/src/server.ts` (after the routes of the specialists :1691-1722, before `/api/assistant-key`)
- Modify: `packages/daemon/src/remote-access.ts` (after the rule of the specialists :51-54)
- Modify: `packages/daemon/src/harness-inventory.ts` (`thinnyHarnessItems`, created by plan 2)
- Test: `packages/daemon/tests/subagents-routes.test.ts` (new), `packages/daemon/tests/remote-access.test.ts`, `packages/daemon/tests/harness-inventory.test.ts`

**Interfaces (orchestrator):**
```ts
/** Writes a definition by hand: the name is needed, the skills must be in the base. */
public createSubagentByHand(input: {
  name: string; description?: string; instructions?: string;
  tools?: string[]; model?: string; skills?: string[];
}): { ok: true; subagent: SubagentDefinition } | { ok: false; error: string };
/** Writes a definition from the profile of a specialist: its domain as description, its mission and its way of working as instructions. */
public subagentFromSpecialist(specialistId: string): { ok: true; subagent: SubagentDefinition } | { ok: false; error: string };
```
- The validation of `createSubagentByHand`, in the words of `createSpecialistByHand`: the name is needed, folded of its spaces, `SUBAGENT_NAME_MAX` at most; `description` and `instructions` clipped to their caps; `tools` cleaned (trimmed, empty taken out, dedup, `SUBAGENT_TOOLS_MAX` at most); every skill must be in the base (`this.skillBase.find(name)`), else the error `Unknown skill: <name>`; `model` free text trimmed; `source: "by hand"`. The slug from `slugOf(name)`, deduped with `nextSlug` against the slugs of the base, the race on UNIQUE caught once (as the specialists do with `findSpecialistBySlug`).
- `subagentFromSpecialist`: an unknown specialist answers the error; the definition carries `name` = the name of the specialist, `description` = its `domain`, `instructions` = its `mission` then a blank line then its `instructions`, `tools` empty (all tools), `model` = its model when non-empty, `skills` = its skills (they are of the base), `source` = `"specialist:<id>"`. Creating twice from the same specialist writes two definitions (`-2` on the slug), the owner removes the one he does not want.

**Routes (server, every answer wrapped as the routes of today):**
| Method and path | Answers |
|---|---|
| `GET /api/subagents` | `{ subagents }` |
| `POST /api/subagents` | `{ subagent }`; 400 `{ error }` on a refused input; `body.specialistId` (a string) routes to `subagentFromSpecialist` |
| `PATCH /api/subagents/:id` | `{ subagent }`; 404 `{ error: "Subagent not found" }`; `body.available: true/false` retires or wakes |
| `DELETE /api/subagents/:id` | `{ subagent }` retired (`available: false`, `retired_at` set), never removed |

**The phone:** after the rule of the specialists: `if (method !== "GET" && pathname.startsWith("/api/subagents")) return false;`. A phone reads the definitions and changes none.

**The inventory:** `thinnyHarnessItems` gains a parameter; the call of the orchestrator passes the definitions (plan 2 calls it today with `sources`, `learned`, `specialists`):
```ts
export function thinnyHarnessItems(input: {
  sources: SkillSourceInfo[];
  learned: LearnedSkill[];
  specialists: SpecialistAgent[];
  definitions: SubagentDefinition[];
}): HarnessItem[];
```
One item by definition: `kind` "subagent", `scope` "user", `name`, `description`, `path` "", `tools` ["thinnytt"], `detail.tools` = its tools, `detail.model` when it has one, `detail.skills` = its skills, `enabled` = `available`. The call site of the orchestrator (where plan 2 builds its part of ThinnyTT) adds `definitions: this.db.listSubagents()`.

**Tests (`tests/subagents-routes.test.ts`, with `startQuietServer` of `./support/quietServer`):**
1. "the list answers empty then the definitions": `GET /api/subagents` answers `{ subagents: [] }`; a POST with a name and a skill of the base (a base of one source given through `skillBaseDir`) answers `{ subagent }` with the slug of the name; the GET answers it.
2. "a creation without a name, or with a skill outside the base, is refused": 400 with the error in words; `specialistId` of an unknown id: 400.
3. "a definition is changed and retired": PATCH of the description and the tools; PATCH `available: false` answers it folded; DELETE answers it retired and the GET still holds it, `available: false`.
4. "an unknown definition answers 404".
5. "a definition can be written from a specialist": a specialist written through `createSpecialistByHand`; `POST /api/subagents` with `specialistId`: the definition carries the domain as description, the mission in its instructions, the source `specialist:<id>`, the skills of the specialist.
6. (`tests/remote-access.test.ts`) "a phone reads the definitions and changes none": `GET /api/subagents` allowed, `POST /api/subagents` refused, `DELETE /api/subagents/:id` refused.
7. (`tests/harness-inventory.test.ts`) "the definitions of ThinnyTT are in the inventory part": `thinnyHarnessItems` with one definition available and one retired: two items, `tools` `["thinnytt"]`, `detail.tools`, `detail.model`, `detail.skills`, `enabled` true and false.

**Steps:**
- [ ] Tests RED, then the orchestrator, the routes, the rule of the phone, the parameter of `thinnyHarnessItems` and the call of the orchestrator; GREEN; typecheck.
- [ ] Commit: `feat: les routes des définitions de sous-agents` (explicit paths, never pushed)

### Task 3: Import from the inventory, export to a tool

**Files:**
- Modify: `packages/daemon/src/orchestrator.ts` (the methods beside those of Task 2; the home through the function `harnessHome` of plan 2)
- Modify: `packages/daemon/src/server.ts` (after the routes of Task 2)
- `packages/daemon/tests/support/quietServer.ts`: nothing to change (a temporary home is given by `process.env.HOME`, as `harness-routes.test.ts` of plan 2 does)
- Test: `packages/daemon/tests/subagents-routes.test.ts`

**Interfaces (orchestrator):**
```ts
/** Reads a file the inventory lists as a definition and writes it in the base. */
public importSubagent(path: string): { ok: true; subagent: SubagentDefinition } | { ok: false; error: string };
/** Writes the file of a definition into the folder agents of a tool, marked; never replaces a file ThinnyTT did not write. */
public exportSubagent(id: string, tool: SubagentExportTool): { subagent: SubagentDefinition; exported: string[]; conflict: string | null } | null;
/** Removes the file ThinnyTT wrote in the folder agents of a tool; a file of another hand stays, `kept` says so. */
public removeSubagentExport(id: string, tool: SubagentExportTool): { subagent: SubagentDefinition; exported: string[]; kept: boolean } | null;
/** The tools whose folder agents holds the marked file of this definition. Read from the disk, never stored. */
public exportedToolsOf(subagent: SubagentDefinition): string[];
```

**Rules:**
- The home is the one the inventory of plan 2 is read with (the function `harnessHome` of `orchestrator.ts`, read at each call): the export writes under it and the import reads the inventory built with it, so the import, the export and the reader of the inventory see the same files, in the daemon as in the tests.
- The path asked for an import must be listed by the inventory as a definition: follow the road `readHarnessFile` of plan 2 takes (it collects the items of the account AND of every project, and compares by real path with `realpathSync` on both sides, a failure answering null). Then the item must be of `kind` "subagent" and reach the file through `claude` or `zcode`: the profiles of Hermes stay shown in the inventory and are refused here (the spec keeps them out of the definitions). A file of 0 byte, or one that fails to read, answers the error in words.
- The import copies: `definitionFromFile(basename(path), text)` read with the file opened read only, 64 KB at most (the cap `HARNESS_READ_BYTES` of plan 2), then `createSubagent` with `source` = `` `${tool}: ${path}` `` and the slug from `slugOf(name)`, deduped. Two imports of the same file write two definitions; the second carries the slug `-2` and the owner removes one.
- The export writes nothing outside `agentsFolderOf(tool, harnessHome())`; a slug that fails `^[a-z0-9-]+$` is refused with `conflict` set to the tool and nothing written.

**The code of the delicate parts:**
```ts
/** The file of a definition in the folder agents of a tool; null when the slug cannot name a file. */
private subagentFileOf(subagent: SubagentDefinition, tool: SubagentExportTool): string | null {
  if (!/^[a-z0-9-]+$/.test(subagent.slug)) return null;
  return join(agentsFolderOf(tool, harnessHome()), `${subagent.slug}.md`);
}

public exportSubagent(
  id: string,
  tool: SubagentExportTool,
): { subagent: SubagentDefinition; exported: string[]; conflict: string | null } | null {
  const subagent = this.db.getSubagent(id);
  if (!subagent) return null;
  const file = this.subagentFileOf(subagent, tool);
  if (!file) return { subagent, exported: this.exportedToolsOf(subagent), conflict: tool };
  let current: string | null = null;
  try {
    current = readFileSync(file, "utf8");
  } catch {
    current = null; // absent: the folder may not exist yet either
  }
  if (current !== null && !hasThinnyMark(current)) {
    // A file the owner or another tool wrote: ThinnyTT never replaces it.
    return { subagent, exported: this.exportedToolsOf(subagent), conflict: tool };
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, buildSubagentFile(subagent), { encoding: "utf8" });
  return { subagent, exported: this.exportedToolsOf(subagent), conflict: null };
}

public removeSubagentExport(
  id: string,
  tool: SubagentExportTool,
): { subagent: SubagentDefinition; exported: string[]; kept: boolean } | null {
  const subagent = this.db.getSubagent(id);
  if (!subagent) return null;
  const file = this.subagentFileOf(subagent, tool);
  let kept = false;
  if (file) {
    let current: string | null = null;
    try {
      current = readFileSync(file, "utf8");
    } catch {
      current = null;
    }
    if (current !== null && hasThinnyMark(current)) rmSync(file, { force: true });
    else if (current !== null) kept = true;
  }
  return { subagent, exported: this.exportedToolsOf(subagent), kept };
}
```
- `exportedToolsOf` filters `SUBAGENT_EXPORT_TOOLS` on `hasThinnyMark(readFileSync(file))`, a read failure counting as absent.

**Routes:**
| Method and path | Answers |
|---|---|
| `POST /api/subagents/import` body `{ path }` | `{ subagent }`; 404 `{ error: "File not in the inventory" }` for a path no item lists; 400 `{ error }` for a file that is not a definition of Claude Code or ZCode |
| `POST /api/subagents/:id/export` body `{ tool }` | `{ subagent, exported, conflict }`; 400 for a tool outside the two; 404 unknown id |
| `DELETE /api/subagents/:id/export/:tool` | `{ subagent, exported, kept }`; 400 same; 404 same |

Ruling of the controller (2026-12-21), confirmed: `exported` is computed from the disk at every answer (a file holding the mark counts), not kept in the row; the cost if wrong: a file renamed or moved by hand leaves a stale tool in a stored list, while reading the disk costs three stats.

Ruling of the controller (2026-12-21), confirmed: the import accepts the definitions of Claude Code and ZCode alone; the cost if wrong: a Hermes profile imported would hold a soul, not a mission, and would brief the orders of a session badly.

**Tests (`tests/subagents-routes.test.ts`, a temporary home given by `process.env.HOME` before the server starts and restored after, as the tests of plan 2 do):**
1. "an export writes a marked file": a definition and `POST .../export` with `claude`: the file `<home>/.claude/agents/<slug>.md` exists, ends with the mark, carries the front matter; the answer `exported` holds `claude`; a second export to `zcode` adds it; `GET /api/subagents` unchanged (the exports are read from the disk).
2. "a file of another hand is never replaced": a foreign `<slug>.md` written by the test first: the answer carries `conflict: "claude"`, the file keeps its exact content, `exported` holds nothing.
3. "a removal takes the marked file alone": after an export, the removal answers `exported` without the tool; on a foreign file, `kept: true` and the file stays.
4. "an import copies a definition of Claude Code": a fake home with `~/.claude/agents/reviewer.md` (front matter, body), listed by the inventory because the same fake home is read by `GET /api/harness` (the orchestrator reads it through its own inventory): `POST /api/subagents/import` answers the definition, `source` starts with `claude:`, the instructions are the body; a second import answers the slug `-2`.
5. "an import refuses what the inventory does not hold as a definition": a path of a `SKILL.md` the inventory lists (kind skill): 400; a path nothing lists: 404; a profile of Hermes (a folder of `~/.hermes/profiles`): 400.
6. "a tool outside the two is refused": `POST .../export` with `thinnytt`: 400.

**Steps:**
- [ ] Tests RED, then the methods and the three routes; GREEN; typecheck.
- [ ] Commit: `feat: importer et exporter une définition de sous-agent` (explicit paths, never pushed)

### Task 4: The definitions given to the sessions of Claude Code

**Files:**
- Modify: `packages/daemon/src/adapters/types.ts` (`StartTurnOptions` :257-271, `AgentAdapter` :301-310, beside the flags :306-308)
- Modify: `packages/daemon/src/adapters/claude.ts` (`buildClaudeArgs` :111-154, the flags :156-159)
- Modify: `packages/daemon/src/orchestrator.ts` (the turn options :2229-2238)
- Modify: `packages/daemon/tests/support/quietServer.ts` (`QuietAdapter` records the `subagents` of a turn :17-18)
- Test: `packages/daemon/tests/subagents-inline.test.ts` (new)

**Interfaces:**
- Produces (types.ts):
```ts
/** A definition of subagent handed to the agent on the line of a turn. */
export interface InlineSubagent {
  /** The slug of the definition: the key under which Claude Code knows it. */
  slug: string;
  name: string;
  description: string;
  prompt: string;
  /** Named tools only; absent, the agent gives it all its tools. */
  tools?: string[];
  /** Absent, the model of the session. */
  model?: string;
}
// StartTurnOptions gains:
/** The definitions the session may launch. Only an adapter that takes them applies them. */
subagents?: readonly InlineSubagent[];
// AgentAdapter gains:
acceptsInlineSubagents?: boolean;
```
- Produces (claude.ts): `public readonly acceptsInlineSubagents = true;` beside the two flags; `buildClaudeArgs` input gains `subagents?: readonly InlineSubagent[]`.
- Produces (shared): the constant `SUBAGENTS_INLINE_MAX = 25`, exported by `packages/shared/src/index.ts`, read by the daemon and by the console (the group of Task 6 says when the cap is reached). Produces (orchestrator): a private `inlineSubagents(): InlineSubagent[]`; the turn call passes `subagents: adapter.acceptsInlineSubagents ? this.inlineSubagents() : undefined`.

**The code of the delicate parts:**
```ts
// claude.ts, in buildClaudeArgs, after the model and the session id, before --mcp-config:
if (input.subagents && input.subagents.length > 0) {
  const definitions: Record<string, Record<string, unknown>> = {};
  for (const item of input.subagents) {
    definitions[item.slug] = {
      description: item.description,
      prompt: item.prompt,
      ...(item.tools && item.tools.length > 0 ? { tools: [...item.tools] } : {}),
      ...(item.model ? { model: item.model } : {}),
    };
  }
  // The key is the slug: a type of agent in Claude Code is an identifier, never a name
  // with spaces nor accents. One value, unlike --allowedTools and --disallowedTools: it
  // does not close the line.
  args.push("--agents", JSON.stringify(definitions));
}
```
```ts
// orchestrator.ts, beside the other private helpers of the turns:
/** Every definition available, the most recently changed first, clipped to what a command line carries. */
private inlineSubagents(): InlineSubagent[] {
  return this.db
    .listSubagents()
    .filter((item) => item.available)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, SUBAGENTS_INLINE_MAX)
    .map((item) => ({
      slug: item.slug,
      name: item.name,
      description: item.description,
      prompt: item.instructions,
      ...(item.tools.length > 0 ? { tools: [...item.tools] } : {}),
      ...(item.model ? { model: item.model } : {}),
    }));
}
```
At the turn options (:2229): add `subagents: adapter.acceptsInlineSubagents ? this.inlineSubagents() : undefined,` beside `deniedTools`.

Ruling of the controller (2026-12-21), confirmed: the spec says every definition available goes to every session Claude Code; this plan clips at 25, the most recently changed first, so the line of command stays far from the limits of the system; the cost if wrong: the 26th definition and beyond are absent from a session; the group of the page Agents (Task 6) says so when the cap is reached.

Ruling of the controller (2026-12-21), confirmed: no setting stops the passing (unlike the plugins of plan 4, which carry « Charger dans les sessions Claude Code »); a definition is stopped by retiring it, and the group says so. The cost if wrong: the owner who wants definitions kept out of the sessions must retire each one.

**Tests (`tests/subagents-inline.test.ts`):**
1. "the line of Claude Code carries the definitions": `buildClaudeArgs` with two definitions: the args hold `--agents` followed by one JSON string; parsed, it answers `{ "<name1>": { description, prompt, tools, model }, "<name2>": { description, prompt } }`: a definition without tools and without model carries neither key.
2. "no definitions, no flag": without `subagents` and with an empty list: no `--agents` in the args; the rest of the line unchanged (read the args of a plain call and compare).
3. "only Claude Code takes them": `acceptsInlineSubagents` true on the adapter of Claude Code, absent on ZCode and Hermes (the adapters of the tests as `adapters.test.ts` builds them).
4. "a session launched by ThinnyTT receives them": a quiet server, two definitions in the base, one retired; an order sent to a session of Claude Code (the road `session-routes` takes): the turn recorded by `QuietAdapter` holds `subagents` with the available one alone, `prompt` the instructions of the definition.
5. "the cap keeps the line short": thirty definitions: twenty-five passed, the ones changed least recently left out.
6. "the support records what was given": `QuietAdapter.turns[0]` holds `subagents: []` for a turn without definitions (the field recorded, not just the prompt).

**Steps:**
- [ ] Tests RED, then the types, the flag and the args of Claude, the orchestrator, the support; GREEN; `bun test --timeout 20000 ./packages/daemon/tests/adapters.test.ts` and typecheck.
- [ ] Commit: `feat(claude): les définitions disponibles passées aux sessions` (explicit paths, never pushed)

### Task 5: The assistant delegates

**Files:**
- Modify: `packages/daemon/src/subagents.ts` (`SubagentBrief`, `buildSubagentBrief`)
- Modify: `packages/daemon/src/order-brief.ts` (`OrderInput` :14, the first step :55)
- Modify: `packages/daemon/src/orchestrator.ts` (`CreateSessionInput` :227 gains `subagentSlug`; `createSession` :1742 writes it; the resolution of the specialist :2004-2013 and `buildOrder` :2054-2067)
- Modify: `packages/daemon/src/assistant.ts` (the schema in `getToolSchemas` beside `create_session` :3644-3655; the `case` beside `create_session` :1451-1497)
- Modify: `packages/daemon/src/tool-loop-guard.ts` (`ORDER_TOOLS` :34-46)
- Modify: `packages/ui/src/components/report/OrderPreview.tsx` (`BLOCK_KEYS` :13-23, if Task 1 did not already carry the key)
- Test: `packages/daemon/tests/delegate.test.ts` (new), `packages/daemon/tests/order-brief.test.ts`, `packages/daemon/tests/tool-loop-guard.test.ts`, `packages/ui/tests/context-tab.test.tsx`

**Interfaces:**
- Produces (`subagents.ts`):
```ts
export interface SubagentBrief {
  name: string;
  description: string;
  instructions: string;
}
/** The block that briefs an order with a definition, where the block of a specialist stands. */
export function buildSubagentBrief(subagent: SubagentBrief, order: string): string;
```
- Produces (order-brief): `OrderInput` gains `subagent?: SubagentBrief | null`; the block drawn is named `"subagent"` when the brief was used, `"specialist"` otherwise.
- Produces (orchestrator): `CreateSessionInput` gains `subagentSlug?: string`; the session is written with `subagentType = subagentSlug` (the column plan 1 added, `db.ts:1912`). On every order of a session that carries a slug of definition available and is not itself a discovered child (`!isSubagent(session)`), the block of the definition replaces the one of the specialist: none is routed for that session.
- Produces (assistant): the tool `delegate`, an order tool (`ORDER_TOOLS` gains `delegate: 1`).

**The code of the delicate parts:**
```ts
// subagents.ts
export function buildSubagentBrief(subagent: SubagentBrief, order: string): string {
  const how = subagent.instructions.split(/\r?\n/).filter((line) => line.trim() !== "");
  return [
    "[ThinnyTT subagent]",
    `You are invoked as "${subagent.name}".`,
    ...(subagent.description ? [`Use it when: ${subagent.description}`] : []),
    ...(how.length > 0 ? ["How you work:", ...how.map((line) => `- ${line}`)] : []),
    "Do the order below as this subagent.",
    "The order has the last word: where it differs from the above, do what the order asks.",
    "[/ThinnyTT subagent]",
    "",
    order,
  ].join("\n");
}
```
```ts
// order-brief.ts, the first step; the name of the block follows what was drawn:
[
  input.subagent ? "subagent" : "specialist",
  (text) =>
    input.subagent
      ? buildSubagentBrief(input.subagent, text)
      : input.specialist
        ? buildSpecialistBrief(input.specialist, text)
        : text,
],
```
```ts
// assistant.ts, the schema, beside create_session:
{
  name: "delegate",
  description: "Run a task in a new session with one of the definitions of subagent of ThinnyTT.",
  input_schema: {
    type: "object",
    properties: {
      name: { type: "string", description: "The name or the slug of the definition." },
      task: { type: "string", description: "What the subagent must do." },
      project: { type: "string", description: "The project the session works in." },
      agentType: { type: "string", enum: ["claude", "zcode", "hermes", "acp"] },
    },
    required: ["name", "task"],
  },
},
```
```ts
// assistant.ts, the case, beside create_session:
case "delegate": {
  const wanted = typeof args.name === "string" ? args.name.trim() : "";
  const task = typeof args.task === "string" ? args.task.trim() : "";
  if (!wanted || !task) {
    return {
      ok: false,
      result: { error: "A name of definition and a task are needed." },
      action: { tool: toolName, ok: false, summary: "Missing name or task" },
    };
  }
  const available = this.orchestrator.db.listSubagents().filter((item) => item.available);
  const definition = available.find(
    (item) => item.slug === wanted || item.name.toLowerCase() === wanted.toLowerCase(),
  );
  if (!definition) {
    const names = available.map((item) => item.name).join(", ");
    return {
      ok: false,
      result: { error: `No available subagent named "${wanted}". Available: ${names || "none"}.` },
      action: { tool: toolName, ok: false, summary: "Unknown subagent" },
    };
  }
  // The project, resolved as create_session resolves it (:1453-1472): a name or a path finds the
  // project, else the first project, else the workspace of ThinnyTT.
  const projectQuery = typeof args.project === "string" ? args.project : undefined;
  let projectId = typeof args.projectId === "string" ? args.projectId : undefined;
  let cwd = typeof args.cwd === "string" ? args.cwd : undefined;
  if (!projectId && projectQuery) {
    const found = this.orchestrator.db.findProjectByNameOrPath(projectQuery);
    if (found) {
      projectId = found.id;
      cwd = found.path;
    }
  }
  if (!projectId && !cwd) {
    const firstProject = this.orchestrator.db.listProjects()[0];
    if (firstProject) {
      projectId = firstProject.id;
      cwd = firstProject.path;
    } else {
      cwd = process.cwd();
    }
  }
  const agentType = (args.agentType as AgentType | undefined) ?? this.orchestrator.db.getSettings().defaultAgent;
  // The prefix follows the language of the settings of the daemon.
  const prefix = this.orchestrator.db.getSettings().language === "en" ? "Subagent" : "Sous-agent";
  const title = `${prefix} ${definition.name} : ${task.slice(0, 80)}`;
  const { session } = await this.orchestrator.createSession({
    projectId,
    cwd,
    agentType,
    model: definition.model || undefined,
    title,
    prompt: task,
    subagentSlug: definition.slug,
  });
  // The session is watched as any session the assistant launches: the follow-up answers in the thread.
  this.watchLaunchedSession(session.id, task);
  return {
    ok: true,
    result: session,
    action: {
      tool: toolName,
      ok: true,
      summary: `Delegated to "${definition.name}" in session "${session.title}"`,
      sessionId: session.id,
      projectId: session.projectId ?? undefined,
      agentType: session.agentType,
    },
  };
}
```
- In `sendMessageToSession`, the resolution of the specialist (:2004-2013) gains, before it:
```ts
// A session created by delegate is briefed with its definition on every order: the block takes
// the place of a specialist, and none is routed for that session.
const delegated =
  session.subagentType && !isSubagent(session)
    ? this.db.findSubagentBySlug(session.subagentType)
    : null;
const subagentBrief =
  delegated && delegated.available
    ? { name: delegated.name, description: delegated.description, instructions: delegated.instructions }
    : null;
```
then `specialist: subagentBrief ? null : specialist` in the ternary of today, and `subagent: subagentBrief` in the call of `buildOrder` (:2054).

Ruling of the controller (2026-12-21), confirmed: the brief applies when a definition of the same slug exists and is available, on a main session alone (a discovered child that happens to carry the same `subagent_type` is never briefed); the cost if wrong: a child of an agent whose type equals a slug of the owner would receive the block of the definition on an order sent to it.

Ruling of the controller (2026-12-21), confirmed: the voice creation `create_subagent` stays with plan 5 (section 8 of the spec, the tools the agent makes); plan 3 builds the store, the routes and the gates that tool will call. The cost if wrong: the assistant could not write a definition by voice before plan 5, which the order of the plans already assumes.

**Tests:**
1. (`tests/order-brief.test.ts`) "the block of a subagent stands where the specialist's stands": `buildOrder` with `subagent` and no specialist: the prompt holds `[ThinnyTT subagent]` and `[/ThinnyTT subagent]`, the blocks hold one named `subagent`, `before` the order; with both: the block of the subagent alone; with neither: no block of either.
2. (`tests/tool-loop-guard.test.ts`) "delegate is an order tool": two calls of `delegate` with the same arguments: the second blocked; `reset()` frees it.
3. (`tests/delegate.test.ts`) "the assistant delegates to a definition": a quiet server, a definition "Revieweur" in the base; `assistant.executeTool("delegate", { name: "Revieweur", task: "Relis le module X", project: <name of a project of the support> })`: a session titled « Sous-agent Revieweur : Relis le module X », `subagentType` the slug, the model of the definition when it has one; the turn recorded holds the block `[ThinnyTT subagent]` in its prompt; the detail of the session (`GET /api/sessions/:id`) answers `subagentType` with the slug and `parent: null` (a delegated session is a main one).
4. "an unknown name is refused with the list": `delegate` with a name nothing holds: `ok: false`, the error names the available ones; a name and a task missing: refused before anything is created.
5. "a second order is briefed again": a follow-up sent to the delegated session (`dispatchOrder`): the prompt of the second turn holds the block again, and no block of specialist.
6. "a definition retired stops briefing": the definition retired after the first order: the follow-up carries no `[ThinnyTT subagent]` block.
7. (`tests/context-tab.test.tsx`) the preview draws the block `subagent` with the word « Sous-agent » (the same road the other blocks take).

**Steps:**
- [ ] Tests RED, then the brief, the step of `order-brief`, the input and the writing of the slug in the orchestrator, the tool and its gate, the key of the preview; GREEN; `bun test --timeout 20000 ./packages/daemon/tests/order-brief.test.ts ./packages/daemon/tests/assistant.test.ts` and typecheck.
- [ ] Commit: `feat: le tool delegate et le bloc sous-agent` (explicit paths, never pushed)

### Task 6: The group Sous-agents of the page Agents, and the README

**Files:**
- Create: `packages/ui/src/components/settings/SubagentsGroup.tsx`
- Modify: `packages/ui/src/api.ts` (after the methods of the specialists :1315-1345)
- Modify: `packages/ui/src/components/settings/AgentsPane.tsx` (`<SubagentsGroup />` after `<SpecialistsGroup />` :258), `packages/ui/src/components/settings/SpecialistsGroup.tsx` (a third `mini-btn` in `SpecialistItem` :117-122 and a note of success)
- Modify: `packages/ui/src/settingsStrings.ts` (fr :12-283, en :285+), `packages/ui/src/i18n.ts` (if Task 1 did not carry `contextBlockSubagent`)
- Modify: `README.md` (a paragraph in English after the one plan 2 adds, "**Inventory.**")
- Test: `packages/ui/tests/subagents-group.test.tsx` (new), `packages/ui/tests/specialists-group.test.tsx`

**Interfaces (api):**
```ts
listSubagents(): Promise<{ subagents: SubagentDefinition[] }>;
createSubagent(input: {
  name: string; description?: string; instructions?: string;
  tools?: string[]; model?: string; skills?: string[]; specialistId?: string;
}): Promise<{ subagent: SubagentDefinition }>;
updateSubagent(id: string, patch: {
  name?: string; description?: string; instructions?: string;
  tools?: string[]; model?: string; skills?: string[]; available?: boolean;
}): Promise<{ subagent: SubagentDefinition }>;
exportSubagent(id: string, tool: "claude" | "zcode"): Promise<{ subagent: SubagentDefinition; exported: string[]; conflict: string | null }>;
removeSubagentExport(id: string, tool: "claude" | "zcode"): Promise<{ subagent: SubagentDefinition; exported: string[]; kept: boolean }>;
importSubagent(path: string): Promise<{ subagent: SubagentDefinition }>;
```

**What the group draws** (`SubagentsGroup`, built from the blocks of `primitives.tsx`, on the model of `SpecialistsGroup`):
- It reads `api.listSubagents()` on mount and while the tab is shown (the road `SpecialistsGroup` takes, :168-186).
- When the definitions available are more than `SUBAGENTS_INLINE_MAX` (25, from `@thinnytt/shared`), a line under the list says it (`subagentsClipped`).
- A row by definition: `SettingRow` with the name as label, the description as description, and in the note the facts joined by « · »: the tools in `code.is-code` joined by « , », the model when it has one, « N compétences » when it holds some, « Donnée à Claude Code » for each tool of `exported`. The exports travel with the list: the route `GET /api/subagents` enriches each definition with `exported: orchestrator.exportedToolsOf(item)` (the method of Task 3); the answers of `exportSubagent` and `removeSubagentExport` update the row in place, as `SpecialistsGroup` patches its rows (:188-200).
- The buttons of a row, all `mini-btn`, always visible: « Modifier », then « Retirer » or « Réveiller » (the patch `available`), then, for each tool of `SUBAGENT_EXPORT_TOOLS` that `exported` does not hold, in the fixed order, « Ajouter à Claude Code », then « à ZCode »; for each tool it holds, « Retirer de Claude Code » and so on.
- A conflict (the answer of an export with `conflict` set) draws a note under the row: « Un fichier <slug>.md existe déjà dans <tool> et n'a pas été écrit par ThinnyTT : il n'est pas remplacé. » A removal answered `kept: true` draws « Ce fichier n'a pas été écrit par ThinnyTT : il reste en place. »
- The form (a state `editing`, as `SpecialistsGroup` holds one): the name, the description of when to use it, the instructions (a `textarea` of six rows, in monospace), the tools as one text field « séparés par des virgules », the model (empty: the one of the session), the skills of the base as one text field of the same shape; the errors of the daemon drawn as `set-note t-error`. The form writes with `createSubagent` or `updateSubagent`.
- The import: a button « Importer depuis l'inventaire » under the list. It reads `api.getHarness()` and keeps the items of kind `subagent` whose `tools` hold `claude` or `zcode` (the profiles of Hermes are left out). Each row: the name, the tool, the description on one line, « Importer ». Nothing to import: « Tes outils ne déclarent aucune définition importable. »

Ruling of the controller (2026-12-21), confirmed: the import lives in this group, not in the page Inventaire of plan 2; the cost if wrong: the owner imports from the page Agents while the file sits under his eyes in the inventory, one navigation apart.

**Words (`settingsStrings.ts`, fr first, en mirrored, straight apostrophe, tu, no em dash, no emoji):**
`groupSubagents` « Sous-agents » / "Subagents"; `subagentsHint` « Les définitions que tes sessions de Claude Code reçoivent, celles que tu donnes à tes outils, et celles dont l'assistant délègue. » / "The definitions your Claude Code sessions receive, the ones you give your tools, and the ones the assistant delegates."; `subagentsEmpty` « Aucune définition pour l'instant. » / "No definition yet."; `subagentNew` « Nouvelle définition » / "New definition"; `subagentEdit` « Modifier » / "Edit"; `subagentRetire` « Retirer » / "Retire"; `subagentWake` « Réveiller » / "Wake"; `subagentAddClaude` « Ajouter à Claude Code » / "Add to Claude Code"; `subagentAddZcode` « à ZCode » / "to ZCode"; `subagentsClipped` « {passed} définitions passées aux sessions sur {total} : retire celles que tu ne veux pas voir lancées. » / "{passed} definitions passed to sessions out of {total}: retire the ones you do not want launched."; `subagentRemoveFrom` « Retirer de {tool} » / "Remove from {tool}"; `subagentExportedTo` « Donnée à {tools} » / "Given to {tools}"; `subagentConflict` « Un fichier {file} existe déjà dans {tool} et n'a pas été écrit par ThinnyTT : il n'est pas remplacé. » / "A file {file} already exists in {tool} and was not written by ThinnyTT: it is not replaced."; `subagentKept` « Ce fichier n'a pas été écrit par ThinnyTT : il reste en place. » / "This file was not written by ThinnyTT: it stays."; `subagentImportOpen` « Importer depuis l'inventaire » / "Import from the inventory"; `subagentImportEmpty` « Tes outils ne déclarent aucune définition importable. » / "Your tools declare no importable definition."; `subagentImport` « Importer » / "Import"; `subagentFieldName` « Nom » / "Name"; `subagentFieldWhen` « Quand l'utiliser » / "When to use it"; `subagentFieldInstructions` « Instructions » / "Instructions"; `subagentFieldTools` « Outils, séparés par des virgules (vide : tous) » / "Tools, comma separated (empty: all)"; `subagentFieldModel` « Modèle (vide : celui de la session) » / "Model (empty: the one of the session)"; `subagentFieldSkills` « Compétences de la base, séparées par des virgules » / "Base skills, comma separated"; `subagentFromSpecialist` « En faire un sous-agent » / "Make a subagent of it"; `subagentMade` « Sous-agent écrit. » / "Subagent written."; `subagentsUnavailable` « Les sous-agents n'ont pas pu être lus. » / "The subagents could not be read." (In `i18n.ts`: `contextBlockSubagent` « Sous-agent » / "Subagent", if not already there.)

**Tests (`tests/subagents-group.test.tsx`; the group is drawn through a component of presentation fed with props, since no test of the interface fakes the api and an effect never runs on the server: the tests render that component with definitions built by the test and callbacks that record their calls):**
1. "the group lists the definitions and their exports": two definitions, one exported to claude: the rows read the names, the descriptions, the tools in monospace, « Donnée à Claude Code »; the second row offers « Ajouter à Claude Code » and « à ZCode ».
2. "a retired definition is drawn folded and can be woken": `available: false`: the row carries « Réveiller »; the click calls `updateSubagent` with `available: true`.
3. "a conflict says the file was not replaced": an export answered `conflict: "claude"`: the note names the file and the tool; nothing of an emoji nor of an em dash in the markup.
4. "the form writes a definition": the fields of the form drawn; the save calls `createSubagent` with the fields cleaned.
5. "the import lists what the inventory holds and imports one": a fake `getHarness` answering a definition of claude, a profile of hermes and a skill: the list holds the claude one alone; the click calls `importSubagent` with its path.
6. (`tests/specialists-group.test.tsx`) "a specialist is made a subagent by a click": the third button of an item reads « En faire un sous-agent »; the click calls `createSubagent` with `specialistId`; the note « Sous-agent écrit. » follows.
7. "the words of the group stay plain": no pictograph, no U+2019, no em dash in the French and the English rendered; the source of the group holds no `lucide` (a source pin, as the other tests pin it).

**The README paragraph**, after the one plan 2 adds, written in ENGLISH in the style of the README as it stands (it was rewritten in English on 2026-12-21), no em dash, straight quotes; the paragraph below gives its content in French, without Hermes (the export covers Claude Code and ZCode alone):
> **Définitions de sous-agents.** Une définition (nom, description de quand l'utiliser, instructions, outils, modèle, compétences de la base) vit dans ThinnyTT, dans le groupe « Sous-agents » de la page Agents. Elle se crée à la main, se tire d'un spécialiste (« En faire un sous-agent »), ou s'importe depuis l'inventaire. Chaque définition disponible est passée à chaque session de Claude Code que ThinnyTT lance (`--agents`), si bien que l'agent peut la lancer comme un sous-agent. « Ajouter à Claude Code », « à ZCode » écrit `~/.<outil>/agents/<slug>.md`, marqué d'une dernière ligne qui dit qu'il vient de ThinnyTT : un fichier qui existe déjà et n'a pas été écrit par ThinnyTT n'est jamais remplacé, et « Retirer de <outil> » ne retire que ce que ThinnyTT a écrit. Demande-le à l'assistant : « délègue la relecture du module X à Revieweur » crée une session « Sous-agent Revieweur : <tâche> », briefée par la définition, suivie comme toute session qu'il lance.

**Steps:**
- [ ] Tests RED, then the group, the api, the button of the specialists, the words; GREEN; `bun test --cwd packages/ui --timeout 20000 ./tests/settings-pages.test.tsx ./tests/settings-panel.test.tsx ./tests/design-system.test.ts` and typecheck.
- [ ] Commit: `feat(ui): le groupe Sous-agents de la page Agents` (explicit paths, never pushed)
- [ ] Add the README paragraph; check `/usr/bin/grep -c $'\xe2\x80\x94' README.md` still answers 0.
- [ ] Commit: `docs: les définitions de sous-agents dans le README` (explicit paths, never pushed)

## Verification of the whole plan

1. `bun run typecheck`; the suites of the three packages on a clean export of the head (`bash /Users/anthonybailly/Projects/.sdd-work/export.sh <commit> <folder>`, then `bash /Users/anthonybailly/Projects/.sdd-work/run-suite.sh <folder> <output file>`), as plans 1 and 2 did. Never a work folder under `/private/tmp` (emptied twice by the Disk Cleaner of the owner on 2026-12-21).
2. The eight tests of the installed bundle, by absolute path (`bun test --timeout 120000 /Users/anthonybailly/Projects/ThinnyTT/tests/e2e-bundle.test.ts`), after the bundle is built from the export (`bash /Users/anthonybailly/Projects/.sdd-work/build.sh <folder of the export> <log file>`).
3. A rehearsal on a copy of his base in a false home (`~/.zcode`, `~/.claude` and `~/.hermes` linked, read alone), a trial daemon on its own port: import one of the 9 definitions of `~/.claude/agents` and one of the 18 of `~/.zcode/agents` of his machine through `POST /api/subagents/import` (the inventory of the trial lists them); export each into the false home with `POST /api/subagents/:id/export`; read the two files and their mark; remove one with `DELETE /api/subagents/:id/export/:tool`; a foreign file of his agents is left untouched (the copy answers the same bytes before and after). In the headless Chrome of the controller and its driver (`bun /Users/anthonybailly/Projects/.sdd-work/cdp.ts`), the page Agents, the group Sous-agents: the list, the form, « Importer depuis l'inventaire », the buttons of export, the note of conflict on one of his real files.
4. The proof on his machine that a session of Claude Code launched by ThinnyTT receives a definition: a stand-in binary under `/Users/anthonybailly/Projects/.sdd-work` (a shell script of two lines that copies its arguments into a file and exits 0), put in the settings as `agentBinaries.claude` of the trial daemon; launch a session of Claude Code with one definition available; read the file of arguments: the array holds `--agents` followed by the JSON that carries the definition (a fixed array, the same at every launch); put the real binary back.
5. The sheet before and after, shown in the chat and opened in his browser, as the rounds before; kept on disk under `packages/ui/.impeccable/review/definitions/before-after/` and not committed (the folder is ignored by git since 2026-12-21).
6. The deployment when no session of the daemon runs nor waits, a backup of the bundle in `dist/backup/`, then commit, push and a pull request into `main` (the controller commits this plan file with its pull request).
