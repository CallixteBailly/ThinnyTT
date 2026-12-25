# Hooks and commands. Implementation plan 5

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hooks of ThinnyTT: an event of the daemon and conditions, then one action among `notify`, `order`, `command` and `note`, created by hand in the group « Hooks » of the page Automatisations or by voice, under caps (depth 2, six fires an hour, twenty a day, an event fires a hook once), every fire a row of `hook_fires`, and the setting `hooksEnabled` that stops them all. Commands of ThinnyTT: a named template that the composer resolves (`/name arguments` expands into an order), created by hand in the group « Commandes », imported from the inventory, and saved by a session of Claude Code through the tool `thinny_save_command` of the server MCP of the daemon.

**Architecture:** Two tables beside the specialists (`hooks`, `hook_fires`, `commands`) and one additive column on `sessions` (`hook_depth`), the depth of a session a hook launched. One file `hooks.ts` holds the pure helpers (the events, the conditions, the actions, the caps) and the `HookRunner` class on the model of `ScheduleRunner` (`schedule.ts:146`): a host of callbacks the orchestrator fills, the events read from the console stream the orchestrator already emits (`session.updated`) plus three direct calls (a silent turn, a cut order, and the two schedule callbacks). One file `shell-command.ts` holds the guarded runner of a command action: the guards of `computer_run_command` (`commandProblem`, the output cap) with a spawn of its own, two minutes at most, in the folder of the project. `commands.ts` gains the name rules and `resolveCommand`. The orchestrator validates, resolves and dispatches; the server routes; the phone reads and changes none; the assistant gains six tools with the gates of decision 22; the MCP server of Computer Use gains `thinny_save_command`; the console gains the eighteenth page of the settings, Automatisations, with the two groups.

**Tech Stack:** Bun 1.3, TypeScript, `bun:sqlite`, `node:fs`, one `Bun.spawn` in one small file alone (`shell-command.ts`), React 19 rendered on the server in the tests, Bun test.

**Spec:** `docs/superpowers/specs/2026-12-20-agent-harness-design.md`, sections "5. Hooks" (lines 258 to 277) and "6. Commands" (lines 278 to 285), the approaches considered for hooks and commands (lines 107 to 118), the rows of section 8 that concern the plan (lines 295 to 310), the tables `hooks`, `hook_fires` and `commands` under "Data", the routes `/api/hooks` and `/api/commands` under "Routes", the settings `hooksEnabled` and `silenceMinutes` under "Settings", decisions 18, 19, 20, 22 and 23, the rules of ECC built in (line 310).

## Global Constraints

- Packages: `packages/shared` (types), `packages/daemon`, `packages/ui`. No new dependency.
- The three tables are created in `initSchema()` beside `specialists` (db.ts:1302) and never in the list of migrations. The column `hook_depth` of `sessions` is added by a private `initHookColumns()` called beside `initProjectColumns()` (db.ts:1022-1023, the road `initSubagentColumns()` of plan 1 takes), each `ALTER TABLE` in a `try` that swallows a duplicate column.
- Every value in SQL is bound (`?`). Never a number or a text written into a statement.
- **A hook never publishes, merges nor pays** (the rules of ECC built in, spec line 310): its actions are `notify`, `order`, `command` and `note`, and nothing else; `normalizeHookAction` refuses any other kind. A `command` action runs one line, validated by `commandProblem` of `computer-use-command.ts:20` (one line, nothing interactive, 400 characters at most), two minutes at most (`HOOK_COMMAND_TIMEOUT_MS`), in the folder of the project, its output clipped to `OUTPUT_MAX_CHARS` of `computer-use-command.ts:17` and kept in the row of the fire (the last 2000 characters). Nothing of a hook writes on the disk of the owner by itself.
- The caps (`HookRunner`): a session launched by a hook carries the depth of its mother (`sessions.hook_depth`, the mother's plus one); at depth 2 and beyond no hook of action `order` fires for it; at most 6 fires in the last hour and 20 in the last 24 hours for one hook, counted from `hook_fires`; an event occurrence fires a hook once (a key per occurrence, and a map of the last status of each session). A refused attempt (setting off, caps reached, depth, nothing to order) fires nothing and writes no row.
- The writes on the disk of the owner: none. A hook of action `command` runs a command of the base in the folder of a project; it writes nothing of its own, and its spawn lives alone in `shell-command.ts`, one fixed array of three arguments (`["/bin/zsh", "-c", command]`), as the spawn of `claude-plugins.ts` (plan 4) lives alone in its file. No other hunk of this plan touches a process.
- Never print nor log a secret: the commands and the texts of the hooks come from the base of the owner and are shown to the owner alone; nothing of a hook crosses a log. Every answer of the routes is wrapped (`{ hooks }`, `{ hook }`, `{ fires }`, `{ commands }`, `{ command }`), as the routes of today.
- The base is additive: `hooks`, `hook_fires` and `commands` carry no column to add later; `hook_depth` is the one column of `sessions` this plan adds.
- No em dash (U+2014) in any source, test or text of this plan. The French of the interface says "tu", with the straight apostrophe (U+2019 is refused). No emoji, no Lucide; icons of `Icons.tsx` and `NodIcons.tsx` alone; neutral borders; no glass (no `backdrop-filter`, no half-transparent surface); no badge nor pill above or beside a title; a transition of 200 ms at most; the tokens of spacing (4, 8, 16, 24, 32, 48, 64) and the tokens of `DESIGN.md`; a button stays visible and readable at rest; on the hover a colour or an opacity alone; what is typed or copied in monospace (`code.is-code`).
- The Expert console is closed by a flag: the Simple workspace is the interface to serve.
- Tests run by path with `./`: `bun test --timeout 20000 ./packages/daemon/tests/<file>.test.ts`; in the interface `bun test --cwd packages/ui --timeout 20000 ./tests/<file>`. A test builds a temporary home with synthetic files (`mkdtempSync`) and gives it through `process.env.HOME` before the server starts, restored in a hook that always runs (the hook `afterEach` of `harness-routes.test.ts:8-21`, restore the variable before removing the folder). No option `home` anywhere: the home is the function `harnessHome()` of `orchestrator.ts:197` (`process.env.HOME` when it holds a value, else `homedir()`), read at each call. Never write a date in a test that leaves a window of hours: build it from the clock the code under test is given.
- An Edit keeps its hunks away from the model requests of `assistant.ts` and away from any `Bun.spawn` line; the one exception is the hunk of `shell-command.ts` (Task 1), held alone in its file. The tool cases of Task 5 are added beside `create_schedule` (`assistant.ts:1823`) and their schemas beside its schema (`assistant.ts:3761`), which touches neither the model requests nor the turn code.

## File structure

| File | Responsibility |
|---|---|
| `packages/shared/src/index.ts` | `HookEventName`, `HOOK_EVENTS`, `HookConditions`, `HookAction`, `HookRecord`, `HookFireOutcome`, `HookFireRecord`, `CommandRecord`; `SessionRecord` gains `hookDepth`; `ThinnySettings` gains `hooksEnabled`. |
| `packages/daemon/src/db.ts` | The tables `hooks`, `hook_fires` and `commands`, the column `hook_depth`, their readers and writers, the prune of the fires. |
| `packages/daemon/src/hooks.ts` | The pure helpers (the events, the normalizers, the conditions, the caps, the depth rule) and the `HookRunner` class with its host. |
| `packages/daemon/src/shell-command.ts` | The guarded runner of a command action: the guards of `computer_run_command`, one spawn alone in this file. |
| `packages/daemon/src/commands.ts` | `COMMAND_NAME_PATTERN`, `BUILTIN_COMMAND_NAMES`, `normalizeCommandName`, `resolveCommand`, the caps of a template. |
| `packages/daemon/src/orchestrator.ts` | The runner wired at the events, the two direct calls (silent, cut), the schedule callbacks, the validation and the routes' methods, the resolution of `/name arguments` in `runSessionCommand`, `saveCommandFromAgent`. |
| `packages/daemon/src/schedule.ts` | `ScheduleRunnerHost` gains `onMissed` and `onDone`, called beside the two emissions it already makes. |
| `packages/daemon/src/server.ts` | The routes of the hooks and of the commands, the merge in `GET /api/commands`, the wiring of `notifier` and `outbound`, the socket server given `saveCommand`. |
| `packages/daemon/src/remote-access.ts` | A phone reads the hooks and the commands and changes none. |
| `packages/daemon/src/assistant.ts` | The six tools (`create_hook`, `list_hooks`, `delete_hook`, `create_command`, `list_commands`, `delete_command`) with their proposals. |
| `packages/daemon/src/tool-loop-guard.ts` | `ORDER_TOOLS` gains the four writers; `READING_TOOLS` gains the two readers. |
| `packages/daemon/src/computer-use-ipc.ts` | The request of the socket gains `saveCommand`; the socket server carries the handler. |
| `packages/daemon/src/computer-use-mcp.ts` | The tool `thinny_save_command` in the list and in `tools/call`. |
| `packages/ui/src/api.ts` | The methods of the hooks and of the commands; `listCommands` gains the custom commands. |
| `packages/ui/src/components/settings/AutomationsPane.tsx` | The page Automatisations: the pane keeps the calls, the groups Hooks and Commandes are views fed with props. |
| `packages/ui/src/components/settings/settingsNav.ts`, `SettingsPanel.tsx`, `settingsStrings.ts`, the sheet of the settings | The page in the column, its words, its rules. |
| `README.md` | The paragraph "Hooks and commands." (in English, like the README). |

**Form of the steps.** Each task gives its contracts whole (types, signatures, statements, routes) and its tests by name with what they arrange and what they assert; the code of the delicate parts is written out (the runner and its caps, the guarded command, the resolution in the composer, the tool of the MCP server, the proposal of a hook); the rest is described, and the implementer writes it after reading the file it changes. Plans 2, 3 and 4 run before this plan and land first: the inventory of plan 2 (`harness-inventory.ts`, `readHarnessFile` of `orchestrator.ts:999`, the function `harnessHome()` of `orchestrator.ts:197`), the definitions of plan 3 (the table `subagents`, the group Subagents of the page Agents) and the marketplace of plan 4 (`marketplace.ts`, the page Marketplace, `claude-plugins.ts` and its spawn held alone) are facts this plan builds on. No option `home` is added anywhere. Line numbers are those of the tree of 2026-12-21 (head `28ab731`, plan 2 landed, plans 3 and 4 settled): read them again before editing.

---

### Task 1: The tables, the store, and the pure helpers

**Files:**
- Modify: `packages/shared/src/index.ts` (the types after the schedule ones, near :769; `SessionRecord` near :206; the pin of `protocol.test.ts`)
- Modify: `packages/daemon/src/db.ts` (the tables in `initSchema` beside `specialists` :1302-1325; `initHookColumns()` called at :1022-1023; `mapSessionRow` at :498; `createSession` at :1887; the functions beside the readers of the specialists :3945)
- Create: `packages/daemon/src/hooks.ts` (the pure helpers alone in this task; the runner comes in Task 2)
- Create: `packages/daemon/src/shell-command.ts` (the spawn held alone in this file)
- Modify: `packages/daemon/src/commands.ts`
- Test: `packages/daemon/tests/hooks-db.test.ts` (new), `packages/daemon/tests/commands.test.ts` (new), `packages/shared/tests/protocol.test.ts`

**Interfaces (shared):**
```ts
/** The events of the daemon a hook of ThinnyTT may fire on. */
export type HookEventName =
  | "session.started"
  | "session.waiting"
  | "session.completed"
  | "session.failed"
  | "session.silent"
  | "schedule.missed"
  | "schedule.done"
  | "subagent.done";

/** The eight events, in the order the form of the page offers them. */
export const HOOK_EVENTS: readonly HookEventName[] = [
  "session.started", "session.waiting", "session.completed", "session.failed",
  "session.silent", "schedule.missed", "schedule.done", "subagent.done",
];

/** What a hook may ask of an event before it fires. Every field left out matches everything. */
export interface HookConditions {
  /** The project of the session, or of the scheduled task. */
  projectId?: string | null;
  /** The agent of the session, or of the scheduled task. */
  agentType?: AgentType | null;
  /** A text found, folded, in the summary of the session, or in the title of the task. */
  summaryContains?: string;
}

/** The one thing a hook does. No other kind exists: a hook never publishes, merges nor pays. */
export type HookAction =
  | { kind: "notify"; text: string }
  | {
      kind: "order";
      /** "same": the session of the event. "new": a session of a project, with an agent and a specialist. */
      target: "same" | "new";
      projectId?: string | null;
      agentType?: AgentType | null;
      specialistId?: string | null;
      order: string;
    }
  | { kind: "command"; command: string }
  | { kind: "note"; text: string };

/** A rule of ThinnyTT, as the settings read it. */
export interface HookRecord {
  id: string;
  name: string;
  enabled: boolean;
  event: HookEventName;
  conditions: HookConditions;
  action: HookAction;
  firedCount: number;
  lastFiredAt: string | null;
  /** "by hand", "voice", or "import" for a hook written from the inventory one day. */
  createdFrom: string;
  createdAt: string;
  updatedAt: string;
}

/** What one fire left, as the page of the settings reads it. */
export interface HookFireOutcome {
  kind: HookAction["kind"];
  ok: boolean;
  /** What the action said, in words. */
  detail?: string;
  /** The session an order reached or launched. */
  sessionId?: string;
  /** The exit code of a command action. */
  exitCode?: number | null;
  /** What a command printed, the last 2000 characters. */
  output?: string;
}

/** One fire of one hook. */
export interface HookFireRecord {
  id: string;
  hookId: string;
  event: HookEventName;
  sessionId: string | null;
  outcome: HookFireOutcome;
  createdAt: string;
}

/** A named order template of ThinnyTT. `usage` is computed at each answer, never stored. */
export interface CommandRecord {
  id: string;
  name: string;
  description: string;
  template: string;
  projectId: string | null;
  agentType: AgentType | null;
  specialistId: string | null;
  enabled: boolean;
  usage?: string;
  /** "by hand", "voice", "agent", or "<tool>: <path>" for an import. */
  createdFrom: string;
  createdAt: string;
  updatedAt: string;
}
```
`SessionRecord` gains:
```ts
/** How many orders stand above this session: 0 for a session no hook launched, 1 for one a hook
 * launched, 2 for one a hook launched from such a session. The runner stops the order hooks there. */
hookDepth?: number | null;
```

**Interfaces (db):**
```ts
listHooks(): HookRecord[];                              // by name, capitals aside
getHook(id: string): HookRecord | null;
createHook(input: {
  name: string; event: HookEventName; conditions: HookConditions;
  action: HookAction; createdFrom: string;
}): HookRecord;
updateHook(id: string, patch: {
  name?: string; enabled?: boolean; event?: HookEventName;
  conditions?: HookConditions; action?: HookAction;
}): HookRecord | null;
/** The row goes; the fires it left are swept at once (they name a hook that is no more). */
deleteHook(id: string): HookRecord | null;
/** One more fire counted on the hook: fired_count plus one, last_fired_at set. */
touchHookFired(id: string, at: string): void;
addHookFire(input: {
  hookId: string; event: HookEventName; sessionId: string | null; outcome: HookFireOutcome;
}): HookFireRecord;
/** How many fires the hook wrote since the moment given: the caps are counted from the rows. */
countHookFiresSince(hookId: string, sinceIso: string): number;
listHookFires(hookId: string, limit?: number): HookFireRecord[];   // the newest first
listCommands(): CommandRecord[];                        // by name, capitals aside
getCommand(id: string): CommandRecord | null;
findCommandByName(name: string): CommandRecord | null;
createCommand(input: {
  name: string; description?: string; template: string;
  projectId?: string | null; agentType?: AgentType | null; specialistId?: string | null;
  createdFrom: string;
}): CommandRecord;
updateCommand(id: string, patch: {
  description?: string; template?: string; projectId?: string | null;
  agentType?: AgentType | null; specialistId?: string | null; enabled?: boolean;
}): CommandRecord | null;
deleteCommand(id: string): CommandRecord | null;
```
- The tables, beside `specialists`:
```sql
CREATE TABLE IF NOT EXISTS hooks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  event TEXT NOT NULL,
  conditions_json TEXT NOT NULL DEFAULT '{}',
  action_json TEXT NOT NULL DEFAULT '{}',
  fired_count INTEGER NOT NULL DEFAULT 0,
  last_fired_at TEXT,
  created_from TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS hook_fires (
  id TEXT PRIMARY KEY,
  hook_id TEXT NOT NULL,
  event TEXT NOT NULL,
  session_id TEXT,
  outcome_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hook_fires_hook ON hook_fires (hook_id, created_at DESC);
CREATE TABLE IF NOT EXISTS commands (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  template TEXT NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  agent_type TEXT,
  specialist_id TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_from TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
```
- `addHookFire` prunes like `addScheduleRun` does (db.ts:3869-3877): the rows of the hook beyond `HOOK_FIRES_KEPT` go, the newest kept. `deleteHook` sweeps the orphans (`DELETE FROM hook_fires WHERE hook_id NOT IN (SELECT id FROM hooks)`). `createSession` gains `hookDepth?: number` written as null when absent; `mapSessionRow` maps `hook_depth ?? null`.

**Interfaces (`hooks.ts`, pure, this task):**
```ts
import type { AgentType, HookAction, HookConditions, HookEventName, SessionRecord } from "@thinnytt/shared";
import { HOOK_EVENTS } from "@thinnytt/shared";

export const HOOK_FIRES_PER_HOUR = 6;
export const HOOK_FIRES_PER_DAY = 20;
/** A session at this depth or deeper never fires an order hook again. */
export const HOOK_ORDER_DEPTH_MAX = 2;
export const HOOK_FIRES_KEPT = 50;
export const HOOK_COMMAND_TIMEOUT_MS = 120_000;
/** What a command action keeps in its row of fire, of what the runner read (8000 at the most). */
export const HOOK_FIRE_OUTPUT_CHARS = 2000;
export const HOOK_NAME_MAX = 80;
export const HOOK_TEXT_MAX = 2000;
export const HOOK_ORDER_MAX = 4000;

export function normalizeHookEvent(value: unknown): HookEventName | null;
export function normalizeHookConditions(value: unknown): HookConditions;
export function normalizeHookAction(value: unknown): HookAction | null;
/** Whether the hook's conditions hold for what the event carries. */
export function hookConditionsMatch(
  conditions: HookConditions,
  context: HookEventContext,
): boolean;
export interface HookEventContext {
  /** The session the event is about, when there is one. */
  session: Pick<SessionRecord, "id" | "projectId" | "agentType" | "lastSummary" | "origin" | "hookDepth"> | null;
  /** The project the event names: the session's, or the task's. */
  projectId: string | null;
  agentType: AgentType | null;
  /** The summary of the session, or the title of the task: what a condition of text reads. */
  summary: string;
  /** The key of the occurrence: the same key never fires twice. */
  key: string;
}
/** True when a session this deep may still be handed an order by a hook (strictly under the cap). */
export function orderAllowedAtDepth(hookDepth: number | null | undefined): boolean;
```
- `normalizeHookEvent`: a string among `HOOK_EVENTS`, else null. `normalizeHookConditions`: the three fields, a string trimmed or null, `summaryContains` clipped to 200. `normalizeHookAction`: the kind read first; `notify` and `note` need a text of 1 to `HOOK_TEXT_MAX` characters trimmed; `command` needs a command that passes `commandProblem` of `computer-use-command.ts:20`; `order` needs `target` "same" or "new" and an order of 1 to `HOOK_ORDER_MAX` characters, `projectId`, `agentType` (one of the four `AgentType` values or null) and `specialistId` read as strings or null; anything else answers null.
- `hookConditionsMatch`: every condition held must hold; the texts are folded the way `searchSettings` folds (`settingsNav.ts:362`, lower case, without accents).
- `orderAllowedAtDepth`: `(hookDepth ?? 0) < HOOK_ORDER_DEPTH_MAX`.

**Interfaces (`shell-command.ts`, the one file that holds a spawn):**
```ts
/** What one command action ran, as the fire keeps it. */
export interface ShellCommandResult {
  ok: boolean;
  exitCode: number | null;
  output: string;
  error: string | null;
}

/**
 * The guarded runner of a command action. The guards are the ones of `computer_run_command`:
 * `commandProblem` (one line, nothing interactive, 400 characters at most), the output clipped to
 * `OUTPUT_MAX_CHARS`, and here a wait of two minutes at most, the process killed at the deadline.
 * The command runs in the folder given, which must exist.
 */
export async function runShellCommand(
  command: string,
  cwd: string,
  options?: { timeoutMs?: number },
): Promise<ShellCommandResult>;
```
- The road: `commandProblem(command)` first (a problem answers `{ ok: false, exitCode: null, output: "", error: problem }`); the folder checked with `existsSync` (absent: the error in words); then the one spawn of this plan, held alone in this file:
```ts
const proc = Bun.spawn(["/bin/zsh", "-c", command], { cwd, stdout: "pipe", stderr: "pipe", stdin: "ignore" });
```
The array is fixed in shape: the shell of the Mac, `-c`, and the command of the base of the owner. A wait of `options.timeoutMs ?? HOOK_COMMAND_TIMEOUT_MS`: past the deadline the process is killed (`proc.kill()`), the output read so far is kept, and the error says the command did not end in two minutes and was stopped. The output is `stdout` then `stderr`, clipped to `OUTPUT_MAX_CHARS` with a cut note, the road `capOutput` of `computer-use-command.ts:136` takes.

**Interfaces (`commands.ts`):**
```ts
export const COMMAND_NAME_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
export const COMMAND_TEMPLATE_MAX = 4000;
export const COMMAND_DESCRIPTION_MAX = 500;
/** The names the composer already runs: no custom command may take one. */
export const BUILTIN_COMMAND_NAMES: ReadonlySet<string>;
/** Lowercase, every run of other characters folded to one dash, then checked against the pattern. Null when nothing readable is left. */
export function normalizeCommandName(raw: string): string | null;
/** `{args}` becomes the whole text that followed the name; `{1}` to `{9}` the words of it, an absent one empty; any other braces stay as they are. The lines of the template stay. */
export function resolveCommand(template: string, rawArgs: string): string;
```
`BUILTIN_COMMAND_NAMES` is built from `SESSION_COMMANDS` (`commands.ts:11-33`): `goal`, `skill`, `pause`, `resume`, `stop`, `retry`, `close`, `archive`, `help`. The spec says eight fixed commands; the code holds nine, `help` included, and the code is the authority here.

**Tests (`tests/hooks-db.test.ts`, a base in a temp folder, dates built from the clock):**
1. "a hook is written and read whole": `createHook` with every field; `getHook` answers it whole, `conditions` and `action` parsed from their JSON; `listHooks` orders by name, capitals aside.
2. "a hook is changed field by field": `updateHook` of the action and of `enabled`: the rest stays; an unknown id answers null.
3. "a hook is removed and its fires are swept": a hook, two rows of `addHookFire`; `deleteHook` answers the row; `getHook` answers null; `countHookFiresSince` answers 0.
4. "a fire is a row, pruned and counted": 55 rows for one hook: 50 kept (`HOOK_FIRES_KEPT`), `listHookFires` newest first, `countHookFiresSince` answers the rows since the moment asked and not the ones before; `touchHookFired` writes `firedCount` 1 then 2 and `lastFiredAt`.
5. "a command is written, found by name, changed, removed": `createCommand`, `findCommandByName`, `updateCommand` of the template, `deleteCommand`; a second command of the same name is refused by UNIQUE (the race caught as the specialists catch theirs).
6. "the depth of a session launched by a hook is written and read": `createSession` with `hookDepth: 1` reads 1; a session without reads null; `updateSession` keeps it.
7. "the helpers refuse what does not belong": `normalizeHookEvent("session.started")` answers it, `("turn.done")` null; `normalizeHookAction({ kind: "publish", text: "x" })` null, `({ kind: "notify", text: "" })` null, `({ kind: "command", command: "echo one\ntwo" })` null (a new line, refused by `commandProblem`), `({ kind: "order", target: "same", order: "" })` null; `orderAllowedAtDepth(0)` true, `(1)` true, `(2)` false, `(null)` true; `hookConditionsMatch` with no condition matches, with a project that differs does not, with `summaryContains` found folded with its accents.

**Tests (`tests/commands.test.ts`):**
1. "resolveCommand replaces the arguments and keeps the lines": a template of two lines with `{args}` and `{2}`: `"lint fix the imports"` gives the whole text at `{args}` and `fix` at `{2}`; `{9}` absent becomes empty; `{name}` stays as it is; the two lines stay two.
2. "a name is normalized and checked": `normalizeCommandName("Mon.Cmd")` answers `"mon-cmd"`, `("deploy!")` answers `"deploy"`, `("-bad")` null, `("a".repeat(40))` null; the nine names of `BUILTIN_COMMAND_NAMES` are refused by `COMMAND_NAME_PATTERN` callers through the reserved check (the orchestrator refuses them in Task 4; here the set is pinned).
3. "the built-ins are the ones of the composer": `BUILTIN_COMMAND_NAMES` holds exactly the names of `SESSION_COMMANDS`.
4. In `packages/shared/tests/protocol.test.ts`: "the hooks and the commands are types of the protocol": literals of `HookRecord`, `HookFireRecord`, `HookAction` (the four kinds) and `CommandRecord` typecheck, and `"session.silent"` is a member of `HookEventName`.

**Steps:**
- [ ] Write the types in `shared`, the pin of `protocol.test.ts`, the tests of the store, of the helpers, of the command runner and of `commands.ts`; run RED: `bun test --timeout 20000 ./packages/daemon/tests/hooks-db.test.ts ./packages/daemon/tests/commands.test.ts`
- [ ] Write the tables, the column, the functions of `db.ts`, `hooks.ts`, `shell-command.ts`, `commands.ts`; run GREEN; `bun run typecheck`
- [ ] Commit: `feat: les tables des hooks et des commandes` (explicit paths, never pushed)

### Task 2: The runner, its caps, and the setting

**Files:**
- Modify: `packages/daemon/src/hooks.ts` (the `HookRunner` class and its host join the helpers)
- Modify: `packages/shared/src/index.ts` (`ThinnySettings` near :1050 gains `hooksEnabled`; `DEFAULT_SETTINGS` near :2143 gains `hooksEnabled: true`)
- Modify: `packages/daemon/src/db.ts` (`updateSettings` :3676 normalizes the new boolean)
- Modify: `packages/daemon/src/orchestrator.ts` (the runner created in the constructor beside the schedules :485-496; the two direct calls; `deliverHookOrder`)
- Modify: `packages/daemon/src/schedule.ts` (`ScheduleRunnerHost` :122 gains `onMissed` and `onDone`; the calls in `skipMissed` :386-415 and `fire` :417-458)
- Modify: `packages/daemon/src/server.ts` (the wiring of `notifier` and `outbound` after the connectors :368-376)
- Modify: `packages/daemon/src/connectors.ts` (`notifyText` beside `sendRecap` :611-627)
- Test: `packages/daemon/tests/hook-runner.test.ts` (new), `packages/daemon/tests/appearance-settings.test.ts` (the normalization of the new boolean beside the other booleans of `updateSettings`)

**Interfaces (`hooks.ts`, the runner):**
```ts
import type { ProjectRecord, ScheduleRecord, ScheduleRun, ServerEvent, SessionRecord, SpecialistAgent, ThinnySettings } from "@thinnytt/shared";

/** What the runner needs of the daemon, and nothing more. The orchestrator fills it in its constructor. */
export interface HookRunnerHost {
  now(): number;
  settings(): ThinnySettings;
  hooks(): HookRecord[];
  firesSince(hookId: string, sinceIso: string): number;
  recordFire(input: { hookId: string; event: HookEventName; sessionId: string | null; outcome: HookFireOutcome }): void;
  touchHookFired(hookId: string, at: string): void;
  session(id: string): SessionRecord | null;
  project(id: string): ProjectRecord | null;
  specialist(id: string): SpecialistAgent | null;
  /** The note action: a fact of the memory of the project, source "auto", stage "observed". */
  addProjectNote(projectId: string | null, text: string): void;
  /** The command action: the guarded runner of `shell-command.ts`. */
  runHookCommand(command: string, cwd: string): Promise<ShellCommandResult>;
  /** The order action: the orchestrator resolves and dispatches. */
  dispatchHookOrder(input: {
    hook: HookRecord;
    context: HookEventContext;
    target: "same" | "new";
    projectId: string | null;
    agentType: AgentType | null;
    specialistId: string | null;
  }): Promise<{ ok: boolean; detail: string; sessionId?: string }>;
}

export class HookRunner {
  /** Set by the daemon once its assistant and its channels exist. Null: the line goes nowhere. */
  notifier: ((text: string) => void) | null = null;
  /** The same for the outside channel; answers how many conversations got it. */
  outbound: ((text: string) => Promise<number>) | null = null;
  constructor(host: HookRunnerHost);
  /** The events the console already receives, read once: only `session.updated` says something here. */
  onDaemonEvent(event: ServerEvent): void;
  /** The two facts the stream does not carry: a turn cut by silence, a turn cut by the owner. */
  sessionEvent(event: "session.silent" | "session.failed", context: HookEventContext): void;
  /** The schedule callbacks, called beside the emissions `skipMissed` and `fire` already make. */
  scheduleMissed(schedule: ScheduleRecord): void;
  scheduleDone(schedule: ScheduleRecord, run: ScheduleRun): void;
}
```

**Rules of the runner:**
- **Where each event comes from, the exact places.** The runner subscribes once, in the constructor of the orchestrator, to the stream the console already receives (`this.onEvent((event) => this.hooks.onDaemonEvent(event))`, beside the construction of the schedules at `orchestrator.ts:485-496`):
  - `session.started`: a session of origin "managed" whose status becomes "running". The only place that sets it is the start of a turn the daemon sends itself (`orchestrator.ts:2236-2243` in `sendMessageToSession`).
  - `session.waiting`: a session whose status becomes "waiting_approval" (`orchestrator.ts:3120-3128` in `createApproval`, reached by the turns and by the hooks of the agents alike).
  - `session.completed`: a session whose status becomes "completed" (`orchestrator.ts:2662-2674` at the end of a turn, `orchestrator.ts:3321-3335` when the agent of a discovered session says stop).
  - `session.failed`: a session whose status becomes "error" (the four places of a turn: the silence timer `orchestrator.ts:2547-2554`, the catch of the start `:2580-2586`, the end of a failed turn `:2662-2674`, the catch of the promise `:2710-2718`; and `orchestrator.ts:3336-3345` for a discovered session), **plus** the direct call in `cancelSession` (`orchestrator.ts:2978-2997`): a turn the owner cut ends in "idle", and the stream alone would say nothing of it. The direct call happens only when a turn was active (`this.activeTurns.has(sessionId)` held at the entry).
  - `session.silent`: the direct call in the silence timer (`orchestrator.ts:2525-2565`), with the errored record, after its emission: the fact "nothing was written for the time of the setting" lives there and nowhere else. The setting is `turnIdleTimeoutMinutes` (shared:1126, 15 by default), the one the spec calls `silenceMinutes`; the code is the authority.
  - `schedule.missed`: `onMissed` called in `skipMissed` (`schedule.ts:386-415`) beside the emission the runner host already makes (`schedule.ts:414`).
  - `schedule.done`: `onDone` called in `fire` (`schedule.ts:417-458`) beside the emission of `:456`, when the run was recorded with a session (`run.status === "completed"`).
  - `subagent.done`: derived: a session whose status becomes "completed" or "error" and whose mother (`session.parentSessionId`, read in the base with `host.session`) is of origin "managed".
- **Once per event.** Two guards, each one small: a map of the last status seen for each session (a status that does not change fires nothing, and a title update carries the same status), and a set of the keys of the occurrences already fired (`context.key`, the last 200 kept). A session seen for the first time is recorded and never fired: a daemon that starts again must not replay the past of its base. The direct calls pass the key of the record they carry, so a cut turn answered by the later idle emission fires once.
- **The caps, read from the rows.** Before anything: the setting `hooksEnabled` false returns at once (nothing fires, nothing is written). Then, for each hook enabled of the event: `hookConditionsMatch` must hold; the hooks of action `order` are left out when the context session is at depth 2 or beyond (`orderAllowedAtDepth`); `host.firesSince(hook.id, an hour ago)` answers 6 or more, or `host.firesSince(hook.id, 24 hours ago)` answers 20 or more: the hook does not fire and nothing is written. The windows are rolling (the last hour, the last 24 hours), not calendar ones.
- **The fire.** Each fire writes one row (`host.recordFire`) and touches the hook (`host.touchHookFired`). The outcome: `notify` answers `{ ok: true, kind: "notify", detail }` with the detail saying the channel when the outside one got it; `order` answers what `dispatchHookOrder` said, with the session; `command` answers the exit code and the output clipped to `HOOK_FIRE_OUTPUT_CHARS`; `note` answers `{ ok: true, kind: "note" }`; a failure of the action answers `{ ok: false, kind, error }` and is still a fire (the hook fired; the action failed).
- **The actions.** `notify`: `this.notifier?.(text)` (the line in the thread of the assistant, spoken when the voice settings allow) then `this.outbound?.(text)` (Telegram when it is on), both awaited only for the outcome. `order`: `orderAllowedAtDepth` first, then `host.dispatchHookOrder`; for `target: "same"` the context session must exist. `command`: the folder is the project of the context (`host.project(context.projectId)?.path`), else the workspace of ThinnyTT (`workspacePathOf(this.db.dbPath)`, the road the scheduled tasks take at `orchestrator.ts:3701`); `host.runHookCommand` runs it. `note`: `host.addProjectNote(context.projectId, text)`.
- A fire runs detached (`void this.fire(...)`), never inside the emission: a slow command of a hook must not hold the console event. The runner serializes nothing: two events may fire two hooks at once, the rows are written as they come.

**The wiring (orchestrator, in the constructor after the schedules):**
```ts
this.hooks = new HookRunner({
  now: () => this.now(),
  settings: () => this.db.getSettings(),
  hooks: () => this.db.listHooks(),
  firesSince: (id, since) => this.db.countHookFiresSince(id, since),
  recordFire: (input) => this.db.addHookFire(input),
  touchHookFired: (id, at) => this.db.touchHookFired(id, at),
  session: (id) => this.db.getSession(id),
  project: (id) => this.db.getProject(id),
  specialist: (id) => this.db.getSpecialist(id),
  addProjectNote: (projectId, text) => {
    this.db.addAssistantFactItem({ text, projectId, source: "auto", stage: "observed" });
  },
  runHookCommand: (command, cwd) => runShellCommand(command, cwd),
  dispatchHookOrder: (input) => this.deliverHookOrder(input),
});
this.onEvent((event) => this.hooks.onDaemonEvent(event));
```
`runShellCommand` is imported from `shell-command.ts`. The two fields `notifier` and `outbound` are wired by the daemon once its assistant and its channels exist (server.ts, after the connectors at :376, the same road `orchestrator.skillChooser` takes at :332):
```ts
orchestrator.hooks.notifier = (text) => assistant.announce(text, { quiet: false });
orchestrator.hooks.outbound = (text) => connectors.notifyText(text);
```
`assistant.announce` (`assistant.ts:4432-4444`) stores the line in the thread of the assistant (source "autonomous") and speaks it when `ttsEnabled` and `autoSpeakReplies` hold (`finalizeReply`, `assistant.ts:860-900`); `quiet: false` lets the hook speak, the settings of the voice still govern. `connectors.notifyText` (beside `sendRecap` :611-627) sends to each allowed conversation when `telegramRecaps` is on, and answers how many were sent; the WhatsApp road of `sendRecap` stays out of it (the spec says Telegram).

**The order the daemon delivers (`orchestrator`, private):**
```ts
private async deliverHookOrder(input: {
  hook: HookRecord;
  context: HookEventContext;
  target: "same" | "new";
  projectId: string | null;
  agentType: AgentType | null;
  specialistId: string | null;
}): Promise<{ ok: boolean; detail: string; sessionId?: string }> {
  const order = /* the order of the action, read here from input.hook.action */;
  if (input.target === "same") {
    const session = input.context.session;
    if (!session) return { ok: false, detail: "No session to order: the event carries none." };
    if (this.activeTurns.has(session.id)) return { ok: false, detail: "The session is already at work." };
    // The road every order takes: the skills, the specialist and the stage of the session apply.
    await this.dispatchOrder(session.id, order);
    return { ok: true, detail: "Order sent to the session.", sessionId: session.id };
  }
  const project = input.projectId ? this.db.getProject(input.projectId) : (input.context.projectId ? this.db.getProject(input.context.projectId) : null);
  const cwd = project?.path ?? workspacePathOf(this.db.dbPath);
  mkdirSync(cwd, { recursive: true });
  const { session } = await this.createSession({
    projectId: project?.id ?? undefined,
    cwd,
    agentType: input.agentType ?? this.db.getSettings().defaultAgent,
    title: input.hook.name,
    // A session launched by a hook carries the depth of its mother, plus one.
    hookDepth: (input.context.session?.hookDepth ?? 0) + 1,
  });
  const ready = await this.prepareOrder(session, order);
  const pinned = input.specialistId ? this.db.getSpecialist(input.specialistId) : null;
  this.sendMessageToSession(session.id, order, { ...ready, ...(pinned ? { specialist: pinned } : {}) });
  return { ok: true, detail: "Order sent to a new session.", sessionId: session.id };
}
```
(`createSession` takes `hookDepth` from Task 1; `dispatchOrder` is `orchestrator.ts:1950-1966`; `prepareOrder` `:1972-2000`; `sendMessageToSession` takes a specialist at `:2110-2111`.)

**The schedule callbacks (schedule.ts):** `ScheduleRunnerHost` gains `onMissed?: (schedule: ScheduleRecord) => void;` and `onDone?: (schedule: ScheduleRecord, run: ScheduleRun) => void;`; `skipMissed` calls `this.host.onMissed?.(updated)` right beside its `this.host.emit(...)` of :414; `fire` calls `this.host.onDone?.(updated, run)` right beside its own of :456, only when `run.status === "completed"`. The orchestrator passes them beside `deliver` at :489: `onMissed: (schedule) => this.hooks.scheduleMissed(schedule), onDone: (schedule, run) => this.hooks.scheduleDone(schedule, run),`. The context of the two: the project and the agent of the task, the title of the task as the summary, the session of the run fetched for `schedule.done` (the key `schedule.done:<scheduleId>:<run.id>`; for a miss, `schedule.missed:<scheduleId>:<updatedAt>`).

Ruling of the controller, to confirm at the reading of this plan: the depth of a session launched by a hook lives in a column of `sessions` (`hook_depth`, additive), not in a map of the memory: a daemon that starts again must still hold the chain (a hook that fires on the event of a session relaunched two days later), and the column costs one `ALTER TABLE` the road of plan 1 already takes; the cost if wrong: after a restart a chain of hooks would start again from depth 0 and a loop could go one step deeper than the cap.

Ruling of the controller, to confirm at the reading of this plan: the caps are rolling windows counted from `hook_fires` (the last hour, the last 24 hours), not calendar ones; the cost if wrong: twenty fires spread over midnight count against one window instead of two days, which is the stricter reading and the one that serves an agent safe.

Ruling of the controller, to confirm at the reading of this plan: a refused attempt (the setting off, the caps reached, the depth, no session for an order to "same") fires nothing and writes no row: the spec says every fire is a row, and a refusal is not a fire; the cost if wrong: the page of the settings would fill with rows of "nothing happened" and the caps would count refusals as fires.

Ruling of the controller, to confirm at the reading of this plan: a turn cut by silence fires `session.silent` alone (the direct call marks the status as seen, so the error emission that follows fires no `session.failed`), and a turn cut by the owner fires `session.failed` from `cancelSession`; the cost if wrong: one cut turn could tell its hooks twice.

Ruling of the controller, to confirm at the reading of this plan: the notify goes out on Telegram under the switch `telegramRecaps` and the allowed chats, the one switch the settings hold for the channel; the cost if wrong: a hook notification is sent only when the recaps are on; a switch of its own would be one setting the spec does not name.

**Tests (`tests/hook-runner.test.ts`; the runner built on a fake host, a manual clock held by the test):**
1. "a started turn tells the hooks that launch orders": the fake host holds one hook `session.started` of action `order` to "same"; `onDaemonEvent` with a `session.updated` of a managed session going from nothing to running: `dispatchHookOrder` called once with the session; the same event again (a title update, same status): not called again; a discovered session going running: not called.
2. "a session seen for the first time is recorded, never fired": the first `session.updated` carries `status: "error"`: nothing fires; a later transition to "running" and back to "error": `session.failed` fires once, on the second error.
3. "a waiting, completed and failed turn tell their hooks": three hooks, one per event; the transitions of `createApproval`, of a turn that ends well and of one that fails fire each once; a subagent whose mother is managed fires `subagent.done` on its completion, and a subagent of a discovered mother fires nothing.
4. "the caps hold six an hour and twenty a day": the clock of the fake host moved by the test; seven fires in the same hour: the seventh is refused and writes no row; the clock pushed past the hour: one more passes; twenty in 24 hours: the twenty-first refused.
5. "at depth 2 an order hook does not fire, the others still do": a session at depth 2 and a hook of each action: the order hook silent, the notify and the command ones fired; a session at depth 1: the order hook fires.
6. "the setting stops everything": `hooksEnabled: false` in the settings of the fake host: no hook fires, no row written, with the hooks enabled in the base.
7. "the conditions narrow the hook": a hook with a project and a text in the summary: an event of another project or without the text does not fire it.
8. "a fire is a row and says what it did": a notify hook with the two channels of the fake host: the outcome holds `kind: "notify"`, the detail of the channel; a command hook: the exit code and the output clipped to 2000 characters; a note hook: `addProjectNote` called with the project of the event; `touchHookFired` called for each.
9. "an order hook launches a session one depth deeper": a hook `session.completed` of action `order` to "new" with a project and an agent; the context session at depth 0: `createSession` (recorded by the fake host through `dispatchHookOrder`) receives `hookDepth: 1`; a hook to "same" without a session in the context: the refusal in words, no row.
10. "a silent turn and a cut order fire once": `sessionEvent("session.silent", ...)` with the errored record, then `onDaemonEvent` with the same record: one fire of the silent hook and none of the failed one; `sessionEvent("session.failed", ...)` for a cut order, then the idle emission: one fire.
11. "the schedule callbacks fire their hooks": `scheduleMissed` and `scheduleDone` with hooks on the two events: the rows written with the task as the summary; `scheduleDone` with a run that carries no session: an order to "same" is refused in words.
12. "the two direct calls stand where the facts are": a source pin (the test reads `orchestrator.ts` as a text, the road plan 1 takes): the source holds `hooks.sessionEvent("session.silent"` inside the silence timer and `hooks.sessionEvent("session.failed"` in `cancelSession`; `schedule.ts` holds `onMissed?.` in `skipMissed` and `onDone?.` in `fire`.
13. "a turn of a quiet server tells a notify hook": a quiet server (`startQuietServer`), one hook `session.completed` of action notify created through `db.createHook`; a session started and an order sent (the road `harness-commands-schedules.test.ts` takes), the turn awaited: the thread of the assistant (`db.listAssistantMessages()`) holds the line of the hook, `listHookFires` answers one row of outcome `notify`, and `GET /api/hooks` (Task 3 answers it; until then read the base) says `firedCount: 1`.

**Steps:**
- [ ] Tests RED: `bun test --timeout 20000 ./packages/daemon/tests/hook-runner.test.ts`
- [ ] Write the runner in `hooks.ts`, the setting in `shared` and its normalization in `db.ts` (`merged.hooksEnabled = merged.hooksEnabled !== false;` beside the other booleans of `updateSettings` :3676), the wiring of the orchestrator, the two direct calls, the callbacks of `schedule.ts`, the wiring of `server.ts` and `notifyText` of `connectors.ts`; run GREEN; `bun test --timeout 20000 ./packages/daemon/tests/harness-commands-schedules.test.ts ./packages/daemon/tests/schedule-awake.test.ts` (the schedules keep their road) and `bun run typecheck`
- [ ] Commit: `feat: le runner des hooks et ses plafonds` (explicit paths, never pushed)

### Task 3: The routes of the hooks, and the phone

**Files:**
- Modify: `packages/daemon/src/orchestrator.ts` (the methods beside the ones of the specialists `createSpecialistByHand` :2006)
- Modify: `packages/daemon/src/server.ts` (after the routes of the scheduled tasks :1484-1525)
- Modify: `packages/daemon/src/remote-access.ts` (after the rule of the inventory :56)
- Test: `packages/daemon/tests/hooks-routes.test.ts` (new), `packages/daemon/tests/remote-access.test.ts`

**Interfaces (orchestrator):**
```ts
/** Writes a hook by hand or by voice: the name, the event and the action are needed, the action is one of the four. */
public createHook(input: {
  name: string; event: unknown; conditions?: unknown; action?: unknown; createdFrom?: string;
}): { ok: true; hook: HookRecord } | { ok: false; error: string };
/** Changes what a hook is, or switches it. Null for an unknown id. */
public updateHook(id: string, patch: {
  name?: string; enabled?: boolean; event?: unknown; conditions?: unknown; action?: unknown;
}): { ok: true; hook: HookRecord } | { ok: false; error: string } | null;
/** Removes the hook and sweeps its fires. Null for an unknown id. */
public deleteHook(id: string): HookRecord | null;
/** The fires of a hook, the newest first. */
public hookFires(id: string): HookFireRecord[];
```
- The validation, in the words of `createSpecialistByHand`: the name needed, folded of its spaces, `HOOK_NAME_MAX` at most; `normalizeHookEvent` refuses anything outside the eight (the error names the eight); `normalizeHookAction` refuses anything outside the four (the error says a hook never publishes, merges nor pays, and names the four); the conditions normalized. `createdFrom` defaults to "by hand" and the routes never send anything else; the voice tool of Task 5 sends "voice". Two hooks of the same name are allowed (an event may carry two actions); the page tells them apart by their event and action.

**Routes (server, after the scheduled tasks, every answer wrapped):**
| Method and path | Answers |
|---|---|
| `GET /api/hooks` | `{ hooks }` |
| `POST /api/hooks` | `{ hook }` (201); 400 `{ error }` on a refused input |
| `GET /api/hooks/:id` | `{ hook, fires }`; 404 `{ error: "Hook not found" }` |
| `PATCH /api/hooks/:id` | `{ hook }`; 404; 400 |
| `DELETE /api/hooks/:id` | `{ hook }` (the row as it was); 404 |

Ruling of the controller, to confirm at the reading of this plan: the table of routes of the spec names `{ fires }` among the answers without naming a route for it; this plan reads it as `GET /api/hooks/:id`, which the `PATCH` and `DELETE` of the same path already imply; the cost if wrong: one route more than the table lists, and the page reads the fires of a hook it unfolds.

**The phone:** after the rule of the inventory: `if (method !== "GET" && pathname.startsWith("/api/hooks")) return false;`. A phone reads the hooks and their fires and changes none.

**Tests (`tests/hooks-routes.test.ts`, with `startQuietServer` of `./support/quietServer`):**
1. "the list answers empty then the hooks": `GET /api/hooks` answers `{ hooks: [] }`; a POST with a name, `event: "session.completed"` and an action notify answers `{ hook }` with `enabled: true` and `firedCount: 0`; the GET answers it.
2. "a creation without a name, or with an action that is not one of the four, is refused": 400 with the error in words; an unknown event: 400; an action of kind `publish`: 400.
3. "a hook is changed and switched": PATCH of the conditions and of the action; PATCH `enabled: false`; the GET holds it switched off.
4. "a hook is removed and its fires with it": a fire written through `db.addHookFire`; DELETE answers the row; the GET answers 404; `GET /api/hooks/:id` of the removed id: 404.
5. "the fires of a hook are read newest first": three rows written with dates built from the clock: `GET /api/hooks/:id` answers `{ hook, fires }` in the order of the rows; an unknown id: 404.
6. (`tests/remote-access.test.ts`) "a phone reads the hooks and changes none": `GET /api/hooks` allowed, `POST /api/hooks` refused, `DELETE /api/hooks/:id` refused.

**Steps:**
- [ ] Tests RED, then the orchestrator, the routes, the rule of the phone; GREEN; `bun run typecheck`
- [ ] Commit: `feat: les routes des hooks` (explicit paths, never pushed)

### Task 4: The commands in the composer, and the import

**Files:**
- Modify: `packages/daemon/src/orchestrator.ts` (`runSessionCommand` :3787-3867 gains the resolution; the methods of the commands beside those of Task 3)
- Modify: `packages/daemon/src/server.ts` (`GET /api/commands` :1467-1469 merges; the routes after the hooks of Task 3)
- Modify: `packages/daemon/src/remote-access.ts` (after the rule of the hooks)
- Test: `packages/daemon/tests/commands-routes.test.ts` (new), `packages/daemon/tests/remote-access.test.ts`, `packages/daemon/tests/harness-commands-schedules.test.ts` (the composer resolution)

**Interfaces (orchestrator):**
```ts
/** Writes a command by hand or by voice: the name and the template are needed, the name is never one of the composer. */
public createCommand(input: {
  name: string; description?: string; template: string;
  projectId?: string | null; agentType?: AgentType | null; specialistId?: string | null;
  createdFrom?: string;
}): { ok: true; command: CommandRecord } | { ok: false; error: string };
public updateCommand(id: string, patch: {
  description?: string; template?: string; projectId?: string | null;
  agentType?: AgentType | null; specialistId?: string | null; enabled?: boolean;
}): { ok: true; command: CommandRecord } | { ok: false; error: string } | null;
public deleteCommand(id: string): CommandRecord | null;
/** Reads a command of an agent the inventory lists, and writes it: the body becomes the template. */
public importCommand(path: string): { ok: true; command: CommandRecord } | { ok: false; error: string };
/** What a session of Claude Code saved through its MCP server. */
public saveCommandFromAgent(input: {
  name: string; description?: string; template: string;
}): { ok: true; command: CommandRecord } | { ok: false; error: string };
```
- The validation: the name passed through `normalizeCommandName` first, then refused when `BUILTIN_COMMAND_NAMES` holds it (the error names the nine); the template needed, `COMMAND_TEMPLATE_MAX` at most; the description clipped to `COMMAND_DESCRIPTION_MAX`; a `projectId` must name a project (the error of the routes of a project for an unknown id); an `agentType` outside the four refused; a `specialistId` must name a specialist. `createdFrom` defaults to "by hand"; the voice tool sends "voice"; `saveCommandFromAgent` fixes "agent"; an import fixes `<tool>: <path>`.
- `importCommand`, the road `importSubagent` of plan 3 takes: the path must be absolute and listed by the inventory as a command (the inventory of the account and of every project, the items compared by real path with `realpathSync` on both sides, the road `readHarnessFile` takes at `orchestrator.ts:999-1045`), of `kind` "command", reached through `claude` or `zcode` (Hermes holds none); the file read directly, opened read only, `HARNESS_READ_BYTES` at most, **not** through the masked answer of `readHarnessFile` (the template is shown to the owner in the settings alone, as plan 3 copies its imports as they are); `readFrontMatter` of `harness-inventory.ts:47` splits the fields from the body; the name from the field `name`, else the name of the file without `.md`, normalized; the description from the field; the template is the body trimmed, every `$ARGUMENTS` replaced by `{args}` (`$1` to `$9` are left as they are: the spec asks the one replacement); a body that is empty after the trim answers the error in words. Two imports of the same file write two commands; the second is refused by UNIQUE with the error naming the name taken.

**The resolution in the composer (`runSessionCommand` :3787-3867):** after the check of the built-ins fails (the `return null` of :3793), before returning null:
```ts
const custom = this.db.findCommandByName(parsed.name);
if (custom && custom.enabled) {
  // The template is expanded by ThinnyTT and sent as an order: the skills, the specialist and
  // the stage of the session apply, the road every order takes (dispatchOrder, :1950-1966).
  const expanded = resolveCommand(custom.template, parsed.rawInput);
  this.addSessionNote(sessionId, `Command /${custom.name} expanded.`);
  if (custom.specialistId) {
    const session = this.db.getSession(sessionId)!;
    const ready = await this.prepareOrder(session, expanded);
    const pinned = this.db.getSpecialist(custom.specialistId);
    this.sendMessageToSession(sessionId, expanded, { ...ready, ...(pinned ? { specialist: pinned } : {}) });
  } else {
    await this.dispatchOrder(sessionId, expanded);
  }
  return { ok: true, name: custom.name, text: `Command ${custom.name} sent.` };
}
return null;
```
A session already at work is refused by `sendMessageToSession` with its own error, caught by nothing here on purpose: the composer shows the failure as it shows a failed built-in. A command switched off falls through: the text goes as an order, as any unknown `/name` does today.

**Routes (server):**
| Method and path | Answers |
|---|---|
| `GET /api/commands` | `{ commands }`: the built-ins first (as today, :1467-1469), then the custom commands by name, each carrying `usage: "/<name>"`, `custom: true` and the fields of `CommandRecord` |
| `POST /api/commands` | `{ command }` (201); 400 `{ error }` |
| `PATCH /api/commands/:id` | `{ command }`; 404 `{ error: "Command not found" }`; 400 |
| `DELETE /api/commands/:id` | `{ command }` (the row as it was); 404 |
| `POST /api/commands/import` body `{ path }` | `{ command }`; 404 `{ error: "File not in the inventory" }`; 400 `{ error }` |

Ruling of the controller, to confirm at the reading of this plan: `agentType` and `specialistId` of a command are pins the owner may set; the specialist pin hands the order of that command to the specialist named (the block of the specialist stands where the routing of the session would stand, `sendMessageToSession:2110-2111`); `agentType` is validated, kept and shown in the row, and gives nothing to the order today, an order typed in a session going to the agent of that session; the cost if wrong: one column of the spec with no effect, one field of the form, and a command run from a session of another agent still goes to that session.

Ruling of the controller, to confirm at the reading of this plan: the import reads the file directly and keeps the template as it is, `argument-hint` dropped (the table of the spec holds no column for it); the cost if wrong: the hint of an imported command is lost, and the composer suggests `/name` without it.

**The phone:** after the rule of the hooks: `if (method !== "GET" && pathname.startsWith("/api/commands")) return false;`. A phone reads the commands and changes none; the composer of a phone sends its texts to the sessions, as today.

**Tests (`tests/commands-routes.test.ts`, a temporary home by `process.env.HOME` before the server starts, restored after, as `harness-routes.test.ts` does):**
1. "the list merges the built-ins and the custom ones": `GET /api/commands` answers the nine built-ins; a POST of a command answers it with `usage: "/lint"` and `custom: true`; the GET answers the ten, the built-ins first, the custom by name.
2. "a name of the composer is refused, a bad name too": a POST of the name `goal`: 400 with the nine named; `Bad Name`, `9bad`, a name of 33 characters: 400.
3. "a command is changed, switched and removed": PATCH of the template and of the project; PATCH `enabled: false`; the GET still holds it, and the resolution of the composer lets it fall through (a `/lint` typed then answers `handled: false`); DELETE answers the row; an unknown id: 404.
4. "the composer expands a command and sends the order": a quiet server, a command `lint` of template two lines with `{args}` and `{2}`; `POST /api/sessions/:id/commands` with `/lint fix the imports`: `handled: true`, the turn recorded by `QuietAdapter` holds the expanded prompt (the note `Command /lint expanded.` in the transcript), the skills of the session briefed as any order; a session already at work: the error of the active turn surfaces.
5. "an import copies a command of Claude Code": a fake home with `~/.claude/commands/team/lint.md` (front matter with `name`, a body holding `$ARGUMENTS`), listed by the inventory because the same fake home is read by `GET /api/harness`: `POST /api/commands/import` answers the command, `createdFrom` starts with `claude:`, the template is the body with `{args}`, the description the field; a second import of the same path: 400 with the name taken.
6. "an import refuses what the inventory does not hold as a command": the path of a `SKILL.md` the inventory lists: 400; a path nothing lists: 404; a body empty: 400.
7. (`tests/remote-access.test.ts`) "a phone reads the commands and changes none": `GET /api/commands` allowed, `POST /api/commands` refused, `POST /api/commands/import` refused, `DELETE /api/commands/:id` refused.
8. (the suggestions) "a custom command is suggested like the built-ins": the pure road of the composer, `commandMatches("/li", [the custom descriptor])` finds it and `describeCommand` answers its own usage and description (the road `FollowUpComposer.tsx:59-70` takes); no change of the composer is needed, and the test pins it.

**Steps:**
- [ ] Tests RED, then the orchestrator (the methods, the resolution), the routes and the merge, the rule of the phone; GREEN; `bun test --timeout 20000 ./packages/daemon/tests/harness-commands-schedules.test.ts` and `bun run typecheck`
- [ ] Commit: `feat: les commandes du compositeur et leur import` (explicit paths, never pushed)

### Task 5: The assistant creates, lists and removes by voice

**Files:**
- Modify: `packages/daemon/src/assistant.ts` (the six schemas in `getToolSchemas` beside `create_schedule` :3761; the six cases beside `create_schedule` :1823; `ProposedAction` :150-167; the branches of `runPending` :1205-1253; the ternary of `settlePending` :1271-1296)
- Modify: `packages/daemon/src/tool-loop-guard.ts` (`ORDER_TOOLS` :34-46, `READING_TOOLS` :10-24)
- Test: `packages/daemon/tests/hooks-voice.test.ts` (new), `packages/daemon/tests/tool-loop-guard.test.ts`

**Interfaces:** the six schemas beside `create_schedule`, in the words it uses ("Nothing is created until the user agrees"):
```ts
{ name: "create_hook", description: "Write or propose a rule of ThinnyTT: an event of the daemon, conditions, then one action (notify, order, command, note). An action that gives an order or runs a command waits for the user's yes; one that notifies or notes is written at once.",
  input_schema: { type: "object", properties: {
    name: { type: "string" },
    event: { type: "string", enum: HOOK_EVENTS },
    conditions: { type: "object", properties: { projectId: { type: "string" }, agentType: { type: "string" }, summaryContains: { type: "string" } } },
    action: { type: "object", properties: {
      kind: { type: "string", enum: ["notify", "order", "command", "note"] },
      text: { type: "string" }, target: { type: "string", enum: ["same", "new"] },
      projectId: { type: "string" }, agentType: { type: "string" }, specialistId: { type: "string" },
      order: { type: "string" }, command: { type: "string" } } },
  }, required: ["name", "event", "action"] } },
{ name: "list_hooks", description: "List the hooks of ThinnyTT with their event, conditions and action." },
{ name: "delete_hook", description: "Propose to remove a hook of ThinnyTT, by its name or its id.", input_schema: { type: "object", properties: { hook: { type: "string" } }, required: ["hook"] } },
{ name: "create_command", description: "Propose a named command of ThinnyTT: /name arguments will expand its template and send it as an order. Waits for the user's yes.",
  input_schema: { type: "object", properties: { name: { type: "string" }, description: { type: "string" }, template: { type: "string" }, project: { type: "string" }, agentType: { type: "string", enum: ["claude", "zcode", "hermes", "acp"] }, specialistId: { type: "string" } }, required: ["name", "template"] } },
{ name: "list_commands", description: "List the custom commands of ThinnyTT with their template." },
{ name: "delete_command", description: "Propose to remove a command of ThinnyTT, by its name or its id.", input_schema: { type: "object", properties: { command: { type: "string" } }, required: ["command"] } },
```
- `ProposedAction` gains four members, on the model of the `install` of plan 4:
```ts
| { kind: "hook"; input: { name: string; event: unknown; conditions?: unknown; action?: unknown }; what: string; title: string }
| { kind: "hook-delete"; hookId: string; what: string; title: string }
| { kind: "command"; input: { name: string; description?: string; template: string; projectId?: string | null; agentType?: AgentType | null; specialistId?: string | null }; what: string; title: string }
| { kind: "command-delete"; commandId: string; what: string; title: string }
```
- The cases: `create_hook` validates through `this.orchestrator.createHook` shape first (the normalizers of Task 1, called without writing: the validation is read by asking the orchestrator method only once the agreement is given; here the fields are checked by `normalizeHookEvent` and `normalizeHookAction` directly). An action of kind `notify` or `note` is written at once (`createdFrom: "voice"`) and answered with the hook; an action of kind `order` or `command` proposes (`this.propose({ kind: "hook", ... })`) and answers `waiting` with `PROPOSAL_NOTE` (`assistant.ts:178`), the road `install_skill` of plan 4 takes. `delete_hook` and `delete_command` resolve the name or the id (`listHooks` or `listCommands`, then the exact row); unknown: refused with the list of the names; known: propose. `create_command` always proposes (decision 22). `list_hooks` and `list_commands` answer the records at once.
- `runPending` gains the four branches: `hook` calls `this.orchestrator.createHook({ ...pending.input, createdFrom: "voice" })`; `hook-delete` calls `this.orchestrator.deleteHook(pending.hookId)`; the same two for the commands. The summaries follow the words of `create` and `delete` of the tasks (`:1217-1245`).
- The ternary of `settlePending` (`:1271-1296`) names the tool of each kind: `hook` -> "create_hook", `hook-delete` -> "delete_hook", `command` -> "create_command", `command-delete` -> "delete_command", and the reply texts follow the French and English of the two existing ones.
- `ORDER_TOOLS` gains `create_hook: 1, create_command: 1, delete_hook: 1, delete_command: 1`; `READING_TOOLS` gains `list_hooks, list_commands`. None of the six touches a session nor the disk before its gate: a proposal writes nothing.

**Tests (`tests/hooks-voice.test.ts`; the proposals arranged the way `assistant.test.ts` arranges them: read it before writing the test):**
1. "the assistant writes a hook that notifies, at once": `executeTool("create_hook", { name, event: "session.completed", action: { kind: "notify", text } })`: the hook in the base, `createdFrom: "voice"`, the answer carries it; nothing waited.
2. "the assistant proposes a hook that launches, and it runs on a yes": an action of kind `order`: the answer says `waiting` with the note; a message of the user after the proposal, then `confirm_action` with `accepted: true`: the hook created, `createdFrom: "voice"`; a `confirm_action` on a proposal already spent answers the refusal in words.
3. "the assistant proposes a hook that runs a command": the same road, the action `command`.
4. "the assistant lists and proposes the removal": `list_hooks` answers the records; `delete_hook` by name answers `waiting`; the yes removes the hook and sweeps its fires (`countHookFiresSince` answers 0).
5. "the assistant proposes a command and it runs on a yes": `create_command` waits; the yes writes it, `createdFrom: "voice"`; a name of the composer: refused at once with the nine named.
6. "the assistant lists the commands with their templates": `list_commands` answers the records.
7. (`tests/tool-loop-guard.test.ts`) "a hook and a command are order tools": two identical calls of `create_hook`: the second blocked; the same for `create_command`, `delete_hook`, `delete_command`; `list_hooks` called twice: not blocked.

**Steps:**
- [ ] Tests RED, then the schemas, the cases, the proposal kinds, the branches of `runPending`, the ternary of `settlePending`, the two guards; GREEN; `bun test --timeout 20000 ./packages/daemon/tests/assistant.test.ts ./packages/daemon/tests/tool-loop-guard.test.ts` and `bun run typecheck`
- [ ] Commit: `feat: les hooks et les commandes par la voix` (explicit paths, never pushed)

### Task 6: The tool `thinny_save_command` of the server MCP

**Files:**
- Modify: `packages/daemon/src/computer-use-ipc.ts` (`ComputerUseIpcRequest` :13-17, `runComputerUseIpcRequest` :48-68, `ComputerUseSocketServer` :118-127)
- Modify: `packages/daemon/src/computer-use-mcp.ts` (`mcpTools` :21-28, `callTool` :46-75, `handleMcpMessage` :77-113)
- Modify: `packages/daemon/src/server.ts` (the socket server given the handler :540-543)
- Test: `packages/daemon/tests/hook-save-command.test.ts` (new)

**Interfaces:**
- `ComputerUseIpcRequest` gains `saveCommand?: unknown;` ("A command of ThinnyTT a session of Claude Code saves through its MCP server. Plan 6 adds `saveSkill` and `saveSubagent` the same way: one field per tool, the handler of each carried by the socket server.")
- `ComputerUseSocketCall` (`computer-use-mcp.ts:32`) and `requestComputerUse` (`computer-use-ipc.ts:225-272`) gain `saveCommand?: unknown` beside `action` and `batch`.
- `runComputerUseIpcRequest` gains a third parameter:
```ts
export async function runComputerUseIpcRequest(
  request: unknown,
  service: ComputerUseExecutor,
  extra?: { saveCommand?: (input: Record<string, unknown>) => Promise<{ ok: boolean; result?: unknown; error?: string }> },
): Promise<ComputerUseIpcOutcome>;
```
The branch: when `record.saveCommand !== undefined` and the handler is held, the input must be an object and the handler answers the outcome; without a handler, `{ ok: false, error: "The daemon does not take saved commands" }`. The branch stands before the ones of `batch` and `action`.
- `ComputerUseSocketServer` options gain `saveCommand?: (input: Record<string, unknown>) => Promise<{ ok: boolean; result?: unknown; error?: string }>`; `answer` (:194-216) passes it.
- `computer-use-mcp.ts`: `mcpTools` appends the tool:
```ts
{
  name: "thinny_save_command",
  description:
    "Save a command into ThinnyTT, from this session: a name, a description, a template holding {args} or {1} to {9}. " +
    "The owner will then type /<name> arguments in the composer of any session, and ThinnyTT will expand the template and send it as an order. " +
    "The command is written in the store of ThinnyTT alone; nothing is given to the other agents.",
  input_schema: {
    type: "object",
    properties: {
      name: { type: "string", description: "Lowercase letters, digits and dashes, 32 characters at most." },
      description: { type: "string", description: "When to use it, shown in the suggestions of the composer." },
      template: { type: "string", description: "The order, with {args} for the whole text or {1} to {9} for its words. Several lines allowed." },
    },
    required: ["name", "template"],
  },
},
```
and `callTool` routes it before the Computer Use tools: `if (name === "thinny_save_command") { const reply = await call({ saveCommand: args ?? {} }); ... }`, the reply read as `callTool` reads the others (an error of the daemon is a `toolError`, a success a text of the record as JSON).
- The daemon side (`server.ts:540-543`): the socket server is built with
```ts
saveCommand: (input) => this-shaped call to orchestrator.saveCommandFromAgent({
  name: String(input.name ?? ""), description: typeof input.description === "string" ? input.description : undefined,
  template: String(input.template ?? ""),
}),
```
the answer mapped to `{ ok, result: command, error }`. `saveCommandFromAgent` validates like `createCommand` and fixes `createdFrom: "agent"`; a name already held (a command of the owner, of the composer, or saved before) answers the error `A command named "<name>" exists already` and nothing is written: a session never replaces what the owner named.

Ruling of the controller, to confirm at the reading of this plan: the tool is listed for every session that gets the server MCP of the daemon (the sessions ThinnyTT launches that can start MCP servers, `orchestrator.ts:2185`), not for the sessions of Claude Code alone; the cost if wrong: a session of ZCode that ThinnyTT launches could save a command too, which the spec does not forbid ("they write in the store of ThinnyTT alone") and one line would close if it did.

**Tests (`tests/hook-save-command.test.ts`):**
1. "the server lists the tool": `handleMcpMessage` of a `tools/list` (the road `computer-use-sessions.test.ts` takes for its messages) answers `thinny_save_command` with its schema; the Computer Use tools are still all there.
2. "the tool call reaches the socket and the command is written": `runComputerUseIpcRequest` with `{ id: 1, saveCommand: { name, template } }` and a handler that records and answers: the outcome `ok` carries the record; the recorder holds the name and the template as they came.
3. "a refused save says why": a handler that answers `ok: false` with the error of a name held: the outcome carries it; a request whose `saveCommand` is a string: the malformed refusal; no handler at all: "The daemon does not take saved commands".
4. "the daemon writes the command of an agent": a `ThinnyOrchestrator` on a base in a temp folder (the road `harness-commands-schedules.test.ts` builds one): `saveCommandFromAgent({ name: "check-pr", template: "Relis la PR {args}" })` answers the command, `createdFrom: "agent"`; a second save of the same name answers the error and the base still holds one; `GET /api/commands` of a quiet server (Task 4 answers it) holds it with `custom: true`.
5. "the session side speaks the tool": `callTool` of a `thinny_save_command` against a fake `call` that answers the daemon's record: the answer is a text of JSON, not an error.
6. In `packages/shared/tests/protocol.test.ts`: nothing new to pin here (the request types are daemon-side); the test of Task 1 already holds the records.

**Steps:**
- [ ] Tests RED: `bun test --timeout 20000 ./packages/daemon/tests/hook-save-command.test.ts`
- [ ] Write the field of the request, the branch of `runComputerUseIpcRequest`, the option of the socket server, the tool in `mcpTools` and in `callTool`, the handler in `server.ts`, `saveCommandFromAgent`; run GREEN; `bun test --timeout 20000 ./packages/daemon/tests/computer-use-command.test.ts ./packages/daemon/tests/computer-use-and-providers.test.ts` and `bun run typecheck`
- [ ] Commit: `feat: le tool thinny_save_command du serveur MCP` (explicit paths, never pushed)

### Task 7: The page Automatisations, group Hooks

**Files:**
- Create: `packages/ui/src/components/settings/AutomationsPane.tsx` (the pane, `AutomationsView`, `HooksGroup`)
- Modify: `packages/ui/src/api.ts` (the methods after the ones of the marketplace of plan 4)
- Modify: `packages/ui/src/components/settings/settingsNav.ts` (`SettingsTab` :10-29 gains `"automations"`; the group Agents :36-54 lists it after `marketplace`; `TAB_LABEL` :59; `WORDS`)
- Modify: `packages/ui/src/components/SettingsPanel.tsx` (the pane beside the others, near :417)
- Modify: `packages/ui/src/settingsStrings.ts` (fr near :12, en mirrored), the sheet of the settings (the rules beside the ones of `skill-sources`, or beside the `mk-` rules plan 4 added)
- Test: `packages/ui/tests/automations-view.test.tsx` (new), `packages/ui/tests/settings-pages.test.tsx` (:150-157, seventeen panes become eighteen), `packages/ui/tests/settings-panel.test.tsx`, `packages/ui/tests/settings-nav.test.tsx`

**Interfaces (api):**
```ts
listHooks(): Promise<{ hooks: HookRecord[] }>;
getHook(id: string): Promise<{ hook: HookRecord; fires: HookFireRecord[] }>;
createHook(input: { name: string; event: HookEventName; conditions?: HookConditions; action: HookAction }): Promise<{ hook: HookRecord }>;
updateHook(id: string, patch: { name?: string; enabled?: boolean; event?: HookEventName; conditions?: HookConditions; action?: HookAction }): Promise<{ hook: HookRecord }>;
deleteHook(id: string): Promise<{ hook: HookRecord }>;
```
The types imported from `@thinnytt/shared`.

**Interfaces (`AutomationsPane.tsx`):** on the model of `HarnessPane` (the pane keeps the state and the calls of the daemon, `HarnessPane.tsx:16-46`; what is drawn is a view fed with props, so a test renders the drawing without faking the api) and of `SubagentsGroup` (plan 3) for the forms:
```tsx
export interface HooksViewProps {
  hooks: readonly HookRecord[];
  /** The fires of the hooks unfolded, by id. */
  fires: Readonly<Record<string, readonly HookFireRecord[]>>;
  hooksEnabled: boolean;
  projects: readonly ProjectRecord[];
  /** The specialists the form may pin, by id and name. */
  specialists: ReadonlyArray<{ id: string; name: string }>;
  failure: string | null;
  onToggleEnabled(value: boolean): void;
  onCreateHook(input: { name: string; event: HookEventName; conditions: HookConditions; action: HookAction }): void;
  onUpdateHook(id: string, patch: Record<string, unknown>): void;
  onDeleteHook(id: string): void;
  onUnfoldHook(id: string): void;
}
export const HooksView: React.FC<HooksViewProps>;
export const AutomationsPane: React.FC<AutomationsPaneProps>;
```
The pane receives `settings` and `onUpdateSettings` the road the panes that hold a switch take (read `SettingsPanel.tsx` before writing); it reads `api.listHooks()` on mount and after each change, `api.getSpecialists()` for the pins, and `api.getHook(id)` when a hook is unfolded.

**What the group draws:**
- At the head, the switch of the setting: `SwitchRow` with `id="set-hooks-enabled"` reading `settings.hooksEnabled`, its change calling `onUpdateSettings({ hooksEnabled: value })`; the note under it says that switched off, no hook fires and nothing is written.
- A row by hook (`SettingRow` on the model of `SubagentsGroup`): the name as label, the event in words as description, and in the note the facts joined by « · »: the action in one line (the kind in words, then the text, the order or the command in `code.is-code` cut to one line), the project and the agent of the conditions when they hold, « N déclenchements » when `firedCount` is above zero, and the date of the last fire in relative time.
- The buttons of a row, all `mini-btn`, always visible: « Modifier », « Retirer » then « Confirmer le retrait » (two clicks, the first arms, a click elsewhere disarms, the road plan 4 draws its removals), and « Déclenchements » which unfolds the fires: `onUnfoldHook(id)` reads them, the rows below say for each the event in words, the outcome (the detail, or the exit code and the first line of the output in `code.is-code`), and the relative time. Nothing yet: « Il ne s'est encore rien passé. »
- The form (a state `editing` as `SubagentsGroup` holds one): the name, the event as a `ConsoleSelect` of the eight (`HOOK_EVENTS`), the conditions (a project `ConsoleSelect` with « Tous les projets », an agent `ConsoleSelect` with « Tous les agents », a text field for the summary), the action (a kind `ConsoleSelect` of the four, then the fields of the kind: a text for the message of a notify or a note, the target and its project, agent, specialist and order for an `order`, a one-line field in monospace for the command), and the errors of the daemon drawn as `set-note t-error`. The note under the field of the target carries the depth rule in words. The form writes with `createHook` or `updateHook`.
- A failure of the daemon draws « Les hooks n'ont pas pu être lus. »

**The column:** the group Agents lists `["providers", "assistant", "agents", "skills", "inventory", "marketplace", "automations", "projects"]`; `TAB_LABEL.automations = "tabAutomations"`; `SETTINGS_STRINGS`: `tabAutomations: "Automatisations"` (fr) and `"Automations"` (en); the words of the search of the column gain: `automations: ["hooks", "commandes", "commands", "automatisations", "automations", "déclencheurs", "triggers"]`.
- `SettingsPanel`: `{id === "automations" && <AutomationsPane settings={settings} onUpdateSettings={onUpdateSettings} />}`.

**The rules of the page** go beside the ones of `skill-sources` in the sheet of the settings: `.hooks-list` (the rows, a border-top neutral `var(--console-line)`), `.hook-facts` (the note in one line, `var(--fs-small)`, `var(--console-text-muted)`), `.hook-fires` (the unfolded list, an indent of `var(--sp-4)`), `.hook-fire` (one line, the output in `code.is-code` cut by an ellipsis). No transition beyond 200 ms, no shadow, no glass, no badge.

**Words (`settingsStrings.ts`, fr first, en mirrored, straight apostrophe, tu, no em dash, no emoji):**
`tabAutomations` « Automatisations » / "Automations"; `groupHooks` « Hooks » / "Hooks"; `hooksEnabledLabel` « Hooks actifs » / "Hooks on"; `hooksEnabledNote` « Interrupteur général : éteint, aucun hook ne se déclenche et rien n'est écrit. » / "The master switch: off, no hook fires and nothing is written."; `hooksHint` « Un événement du démon, des conditions, puis une action : prévenir, donner un ordre, exécuter une commande ou noter un fait. Rien ne sort de la machine, et un hook ne publie, ne fusionne et ne paie jamais. » / "An event of the daemon, conditions, then one action: notify, send an order, run a command or note a fact. Nothing leaves the machine, and a hook never publishes, merges nor pays."; `hooksEmpty` « Aucun hook pour l'instant. » / "No hook yet."; `hookNew` « Nouveau hook » / "New hook"; `hookEdit` « Modifier » / "Edit"; `hookRemove` « Retirer » / "Remove"; `hookRemoveArmed` « Confirmer le retrait » / "Confirm removal"; `hookFieldName` « Nom » / "Name"; `hookFieldEvent` « Événement » / "Event"; `hookEventSessionStarted` « Une commande part dans une session » / "An order leaves for a session"; `hookEventSessionWaiting` « Une session attend une décision » / "A session waits for a decision"; `hookEventSessionCompleted` « Un tour se termine bien » / "A turn ends well"; `hookEventSessionFailed` « Un tour échoue ou est coupé » / "A turn fails or is cut"; `hookEventSessionSilent` « Une session n'écrit plus rien » / "A session writes nothing any more"; `hookEventScheduleMissed` « Une tâche planifiée est manquée » / "A scheduled task is missed"; `hookEventScheduleDone` « Une tâche planifiée est partie » / "A scheduled task ran"; `hookEventSubagentDone` « Un sous-agent se termine » / "A subagent ends"; `hookFieldProject` « Projet (vide : tous) » / "Project (empty: all)"; `hookFieldAgent` « Agent (vide : tous) » / "Agent (empty: all)"; `hookFieldSummary` « Texte dans le résumé » / "Text in the summary"; `hookFieldAction` « Action » / "Action"; `hookActionNotify` « Prévenir » / "Notify"; `hookActionOrder` « Donner un ordre » / "Send an order"; `hookActionCommand` « Exécuter une commande » / "Run a command"; `hookActionNote` « Noter un fait » / "Note a fact"; `hookActionText` « Le message » / "The message"; `hookOrderTarget` « Où part l'ordre » / "Where the order goes"; `hookOrderSame` « Dans la session du moment » / "In the session of the moment"; `hookOrderNew` « Dans une nouvelle session » / "In a new session"; `hookOrderText` « L'ordre » / "The order"; `hookOrderDepthNote` « À partir de la profondeur 2, plus aucun hook d'ordre ne se déclenche pour une session lancée par un hook. » / "From depth 2 on, no order hook fires any more for a session a hook launched."; `hookCommandText` « La commande (une ligne, deux minutes au plus) » / "The command (one line, two minutes at most)"; `hookSpecialist` « Spécialiste (vide : le routage de la session) » / "Specialist (empty: the routing of the session)"; `hookFiresOpen` « Déclenchements » / "Fires"; `hookFiresEmpty` « Il ne s'est encore rien passé. » / "Nothing has happened yet."; `hookFiredCount` « {count} déclenchements » / "{count} fires"; `hookLastFired` « Le dernier {when} » / "Last {when}"; `hooksFailure` « Les hooks n'ont pas pu être lus. » / "The hooks could not be read."

**Tests (`tests/automations-view.test.tsx`; the groups are drawn through views fed with props, since no test of the interface fakes the api and an effect never runs under `renderToStaticMarkup`):**
1. "the group lists the hooks and their facts": two hooks, one of them fired twice: the rows read the names, the events in words, the actions in one line, « 2 déclenchements », the last fire in relative time; the second offers « Déclenchements ».
2. "the fires are told once unfolded": the fires of one hook in the props: the rows say the event, the detail, the exit code and the first line of the output in monospace, the time; nothing yet says « Il ne s'est encore rien passé. »
3. "the switch of the setting stands at the head": the switch `id="set-hooks-enabled"` drawn from the props; the change calls `onToggleEnabled` with false and true.
4. "the form writes a hook of each action": the fields of the form drawn; the save with the action notify calls `onCreateHook` with the text; the kind `order` draws the target, the project, the agent, the specialist and the order, and the note of the depth; the kind `command` draws the one-line field in monospace.
5. "the removal arms and confirms": « Retirer » alone does not call; « Confirmer le retrait » calls `onDeleteHook` with the id.
6. "the words of the group stay plain": no pictograph, no U+2019, no em dash in the French and the English rendered; the source of the view holds no `lucide` (a source pin, as the other tests pin it).
7. (`tests/settings-pages.test.tsx`) eighteen panes, the page in the group Agents after Marketplace, the pane of the page carries `id="set-hooks-enabled"`.
8. (`tests/settings-panel.test.tsx`, `tests/settings-nav.test.tsx`) eighteen buttons and panes; the groups pinned with `automations` in the Agents group; a search for « hooks » finds the page.

**Steps:**
- [ ] Tests RED: `bun test --cwd packages/ui --timeout 20000 ./tests/automations-view.test.tsx`
- [ ] Write the pane, the views, the api, the column, the words, the rules; GREEN; `bun test --cwd packages/ui --timeout 20000 ./tests/settings-pages.test.tsx ./tests/settings-panel.test.tsx ./tests/settings-nav.test.tsx ./tests/design-system.test.ts` and `bun run typecheck`
- [ ] Commit: `feat(ui): la page Automatisations et le groupe Hooks` (explicit paths, never pushed)

### Task 8: The group Commandes, the import, and the README

**Files:**
- Modify: `packages/ui/src/components/settings/AutomationsPane.tsx` (`CommandsGroup` joins the view)
- Modify: `packages/ui/src/api.ts` (`listCommands` gains the custom commands; the methods of the commands)
- Modify: `packages/ui/src/settingsStrings.ts` (the words of the group), the sheet of the settings (the rules of the rows of commands)
- Modify: `README.md` (a paragraph in English after the one plan 4 adds, "**Marketplace.**")
- Test: `packages/ui/tests/automations-view.test.tsx`, `packages/ui/tests/settings-pages.test.tsx`, `packages/ui/tests/chat-helpers.test.ts`

**Interfaces (api):**
```ts
/** A custom command as the merged list of the composer carries it: the composer reads the first three fields alone. */
export interface CustomCommandDescriptor extends SessionCommandDescriptor {
  custom: true;
  id: string;
  template: string;
  projectId: string | null;
  agentType: AgentType | null;
  specialistId: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}
export type ComposerCommand = SessionCommandDescriptor | CustomCommandDescriptor;
async listCommands(): Promise<ComposerCommand[]>;   // the merged list of Task 4
createCommand(input: { name: string; description?: string; template: string; projectId?: string | null; agentType?: AgentType | null; specialistId?: string | null }): Promise<{ command: CommandRecord }>;
updateCommand(id: string, patch: { description?: string; template?: string; projectId?: string | null; agentType?: AgentType | null; specialistId?: string | null; enabled?: boolean }): Promise<{ command: CommandRecord }>;
deleteCommand(id: string): Promise<{ command: CommandRecord }>;
importCommand(path: string): Promise<{ command: CommandRecord }>;
```
The composer needs no change: `commandMatches` and `describeCommand` read the first three fields, and a custom command carries its own usage and description (`chat/commands.ts:19-27`, `FollowUpComposer.tsx:59-70`). The pin of Task 4 holds it.

**What the group draws (`CommandsGroup`, on the model of `HooksView`):**
- A row by custom command: the name in `code.is-code` as label (`/<name>`), the description as description, and in the note the facts joined by « · »: the project it is bound to (or « partout »), the specialist pinned when one is, « éteinte » when `enabled` is false, « importée de Claude Code » when `createdFrom` starts with `claude:`. The buttons, all `mini-btn`, always visible: « Modifier », « Retirer » then « Confirmer le retrait », and the switch of `enabled` (a checkbox `role="switch"`).
- The form: the name (a field that shows the pattern in its placeholder), the description, the template (a `textarea` of six rows, in monospace, its note naming `{args}` and `{1}` à `{9}`), the project (`ConsoleSelect` with « Partout »), the agent (with « celui de la session »), the specialist (with « le routage de la session »). The form writes with `createCommand` or `updateCommand`.
- The import: a button « Importer depuis l'inventaire » under the list. It reads `api.getHarness()` (the road `SubagentsGroup` takes for its definitions, plan 3) and keeps the items of kind `command` whose `tools` hold `claude` or `zcode`. Each row: the name, the tool, the description on one line, « Importer »; the import calls `importCommand(path)`. Nothing to import: « Tes outils ne déclarent aucune commande importable. »

**Words (`settingsStrings.ts`, fr first, en mirrored):**
`groupCommands` « Commandes » / "Commands"; `commandsHint` « Une commande nommée : /nom arguments développe son modèle et le donne comme un ordre, avec les compétences, le spécialiste et l'étape de la session. » / "A named command: /name arguments expands its template and sends it as an order, with the skills, the specialist and the stage of the session."; `commandsEmpty` « Aucune commande pour l'instant. » / "No command yet."; `commandNew` « Nouvelle commande » / "New command"; `commandEdit` « Modifier » / "Edit"; `commandRemove` « Retirer » / "Remove"; `commandRemoveArmed` « Confirmer le retrait » / "Confirm removal"; `commandFieldName` « Nom (lettres minuscules, chiffres, tirets) » / "Name (lowercase letters, digits, dashes)"; `commandFieldDescription` « Description » / "Description"; `commandFieldTemplate` « Modèle » / "Template"; `commandTemplateNote` « {args} prend tout ce qui suit le nom, {1} à {9} en prennent un mot chacun. Plusieurs lignes acceptées. » / "{args} takes everything after the name, {1} to {9} take one word each. Several lines allowed."; `commandFieldProject` « Projet (vide : partout) » / "Project (empty: everywhere)"; `commandFieldAgent` « Agent (vide : celui de la session) » / "Agent (empty: the one of the session)"; `commandFieldSpecialist` « Spécialiste (vide : le routage de la session) » / "Specialist (empty: the routing of the session)"; `commandImportOpen` « Importer depuis l'inventaire » / "Import from the inventory"; `commandImportEmpty` « Tes outils ne déclarent aucune commande importable. » / "Your tools declare no importable command."; `commandImport` « Importer » / "Import"; `commandEverywhere` « partout » / "everywhere"; `commandOff` « éteinte » / "off"; `commandsFailure` « Les commandes n'ont pas pu être lues. » / "The commands could not be read."

**The README paragraph**, after the one plan 4 adds, written in ENGLISH in the style of the README as it stands, no em dash, straight quotes:
> **Hooks and commands.** The Automations page of the settings (Agents group) holds two groups. Hooks: a rule of the daemon, an event (a session starts, waits, ends well, fails or goes silent; a scheduled task is missed or runs; a subagent ends), conditions (the project, the agent, a text in the summary) and one action: notify (a line in the assistant thread, spoken, sent to Telegram when it is on), order (to the same session, or to a new one of a project with an agent and a specialist), command (one line, in the folder of the project, two minutes at most, its output kept) or note (a fact of the project memory). A hook never publishes, merges nor pays. The caps: a session a hook launched carries the depth of its mother, and from depth 2 on no order hook fires for it; six fires an hour and twenty a day at most for one hook; an event fires a hook once; every fire is kept and readable on the page; the switch of the group stops every hook at once. Commands: a named template, `/name arguments` in the composer expands it ({args}, or {1} to {9}) and sends it as an order with the skills, the specialist and the stage of the session; the suggestions of the composer name each command with its description; a command of an agent is imported from the inventory, `$ARGUMENTS` becoming `{args}`. Ask the assistant: it writes a hook that notifies or notes at once, proposes one that launches or runs, and lists or removes them after your yes; in a session of Claude Code, `thinny_save_command` saves a command you just designed into the same list.

**Tests:**
1. (`tests/automations-view.test.tsx`) "the group lists the commands and their facts": two custom commands, one imported and one off: the rows read the names in monospace, the descriptions, « partout », « éteinte », « importée de Claude Code »; the switch calls `onUpdateCommand` with `enabled` true and false.
2. "the form writes a command and the import lists what the inventory holds": the fields of the form drawn, the save calls `createCommand` with the fields cleaned; a fake inventory answering a command of claude, a command of hermes (none exist there, but the filter holds) and a skill: the list holds the claude one alone; the click calls `importCommand` with its path; nothing to import says « Tes outils ne déclarent aucune commande importable. »
3. "the removal arms and confirms": the two clicks.
4. "the words of the group stay plain": no pictograph, no U+2019, no em dash in the French and the English rendered.
5. (`tests/chat-helpers.test.ts`) "the composer suggests a custom command with its own words": `commandMatches` and `describeCommand` on a `CustomCommandDescriptor` (the pin of Task 4, held on the type of `api.ts`).
6. (`tests/settings-pages.test.tsx`) the page Automatisations still carries its two groups and the switch.

**Steps:**
- [ ] Tests RED; the group, the api, the words, the rules; GREEN; `bun test --cwd packages/ui --timeout 20000 ./tests/automations-view.test.tsx ./tests/settings-pages.test.tsx ./tests/settings-panel.test.tsx ./tests/design-system.test.ts` and `bun run typecheck`
- [ ] Commit: `feat(ui): le groupe Commandes de la page Automatisations` (explicit paths, never pushed)
- [ ] Add the README paragraph; check `/usr/bin/grep -c $'\xe2\x80\x94' README.md` still answers 0 and that no U+2019 crossed the words.
- [ ] Commit: `docs: les hooks et les commandes dans le README` (explicit paths, never pushed)

## Verification of the whole plan

1. `bun run typecheck`; the suites of the three packages on a clean export of the head (`bash /Users/anthonybailly/Projects/.sdd-work/export.sh <commit> <folder>`, then `bash /Users/anthonybailly/Projects/.sdd-work/run-suite.sh <folder> <output file>`), as plans 2, 3 and 4 did. Never a work folder under `/private/tmp` (emptied by the Disk Cleaner of the owner).
2. The eight tests of the installed bundle, by absolute path (`bun test --timeout 120000 /Users/anthonybailly/Projects/ThinnyTT/tests/e2e-bundle.test.ts`), after the bundle is built from the export (`bash /Users/anthonybailly/Projects/.sdd-work/build.sh <folder of the export> <log file>`). No test of the bundle asks for a hook nor a command: the base starts empty of both, and `GET /api/commands` still answers the built-ins first.
3. A rehearsal on a copy of the base of the owner in a false home (the stores of the agents linked, read alone; no scheduled task enabled in the copy; a throwaway token; `THINNY_SECRETS_STORE=memory`), a trial daemon on its own port: three hooks created through `POST /api/hooks`, all on the event `schedule.missed`, one of each action `notify`, `note` and `command` (the command writes into a log file of the false home with one line of `echo`, never a file of code); the `next_run_at` of one task of the copy moved far into the past in the copied base before the trial daemon starts; the daemon started marks the occurrence missed (the road `skipMissed` takes) and the three hooks fire: the line of the thread read in the copy's answer of the assistant, the fact of the project memory read in its base, the log file written and its output held in the fire. `GET /api/hooks/<id>` read for each with `curl` piped into `jq` inline (each ask one command, never a script that holds them): three fires, their outcomes whole. No session launched, no session paid: the caps are proven by the unit tests of Task 2 with the clock given, never by a rehearsal. The settings switch `hooksEnabled` switched off through `PATCH /api/settings`: a second missed occurrence fires nothing and writes nothing; switched back on: it fires again.
4. In the headless Chrome of the controller and its driver (`bun /Users/anthonybailly/Projects/.sdd-work/cdp.ts`), the page Automatisations: the switch, the two groups, the rows and their facts, the fires unfolded, the form of a hook of each action, the form of a command, « Importer depuis l'inventaire » with the commands of the agents the false home declares; the composer of a session: `/` suggests the custom command with its description, typed it expands and the turn starts (a stand-in binary under `/Users/anthonybailly/Projects/.sdd-work` as `agentBinaries.claude` of the trial daemon, its arguments read in the file it writes: the expanded template, the blocks of the skills).
5. The proof that a session of Claude Code saves a command: the same trial daemon, its socket of Computer Use served; a session launched with the stand-in binary does not speak MCP, so the road of the socket is proven by the unit tests of Task 6 (the request through `runComputerUseIpcRequest` and the handler of the socket server), and `thinny_save_command` is read in the list the MCP server answers by asking it directly through `handleMcpMessage` in a test.
6. The sheet before and after, shown in the chat and opened in the browser, as the rounds before; kept on disk under `packages/ui/.impeccable/review/automations/before-after/` and not committed (the folder is ignored by git since 2026-12-21).
7. `/usr/bin/grep -rc $'\xe2\x80\x94' packages/daemon/src/hooks.ts packages/daemon/src/shell-command.ts packages/daemon/src/commands.ts packages/ui/src/components/settings/AutomationsPane.tsx` answers only zeros; the same on the tests of the plan; and no U+2019 anywhere the words were written.
8. The deployment when no session of the daemon runs nor waits, a backup of the bundle in `dist/backup/`, then commit, push and a pull request into `main` (the controller commits this plan file with its pull request).
