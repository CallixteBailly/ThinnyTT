# Subagents: the sessions. Implementation plan 1

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A session that an agent launched inside another session is read as a subagent of that one, folded under it in every list, shown as a strip in its page, and never named by the model.

**Architecture:** The three adapters read the parent in the store of their agent (ZCode `session.parent_id` and the `Agent` tool part of the mother; Claude Code the files `subagents/agent-<id>.jsonl`; Hermes `sessions.parent_session_id`) and hand it in `DiscoveredSession`. The base keeps four columns on `sessions` and one on `messages`. The orchestrator records mothers before children, links them, and answers `subagents` and `parent` with a session. The console keeps the subagents out of its lists and draws a strip in the page of a mother.

**Tech Stack:** Bun 1.3, TypeScript, `bun:sqlite` (read-only on the stores of the agents), React 19 rendered on the server in the tests, Bun test.

**Spec:** `docs/superpowers/specs/2026-12-20-agent-harness-design.md`, section "1. Subagents: the sessions" and decisions 1 to 8.

## Global Constraints

- Packages: `packages/shared` (types), `packages/daemon`, `packages/ui`. No new dependency.
- The columns are added by a function that tolerates its own presence (each `ALTER TABLE` in a `try` that swallows a duplicate column), called beside `initProjectColumns()` (`db.ts:996`). Never in the list of migrations: a security hook refuses the loop that runs it.
- Every value in SQL is bound (`?`); a list goes through `id IN (SELECT value FROM json_each(?))`. Never a number or a text written into a statement.
- The stores of the agents are opened read-only (`new Database(path, { readonly: true })`).
- A base written by an older agent may lack a column: every new read of a column of an agent is guarded by `PRAGMA table_info(...)`, as `childIds` does (`zcode.ts:353-369`).
- No em dash (U+2014) in any source or test. The French of the interface says "tu", with the straight apostrophe (U+2019 is refused). No emoji, no Lucide; icons of 12, 14 or 16 px from `Icons.tsx` and `NodIcons.tsx`; the tokens of spacing and of type only.
- The Expert console is closed by a flag: the Simple workspace is the interface to serve. The page of a session is one component for both (`SessionPage.tsx`).
- Tests run by path with `./`: `bun test --timeout 20000 ./packages/daemon/tests/<file>.test.ts` (a bare path leaks a file descriptor per folder). In the interface: `bun test --cwd packages/ui --timeout 20000 ./tests/<file>`. The bundle test runs by absolute path.
- An Edit keeps its hunks away from the model requests of `assistant.ts` and away from any `Bun.spawn` line: a security hook reads them as faults when the hunk touches them.
- Never write a date in a test that leaves a window of hours: build it from the clock.

## File structure

| File | Responsibility |
|---|---|
| `packages/shared/src/index.ts` | `SessionRecord` gains four fields of parent and `subagentCount`; `SessionMessage` gains `childSessionId`; `SubagentSummary`, `isSubagent`, `subagentTitle`; the setting `subagentsInLists`. |
| `packages/daemon/src/db.ts` | The columns, `listSessions` and its filter, the children of a session, the link, the backfill, the deletion of a family. |
| `packages/daemon/src/adapters/types.ts` | `DiscoveredSession` gains the parent; `ImportedMessage`; `readSessionParents`. |
| `packages/daemon/src/adapters/zcode.ts` | Main sessions in the window, their children, the type and the task read in the mother, the spawn in the transcript. |
| `packages/daemon/src/adapters/claude.ts` | The files of sidechain read as children; the spawn linked in the transcript; `isSidechain` lines left out. |
| `packages/daemon/src/adapters/hermes.ts` | The parent read in the discovery. |
| `packages/daemon/src/orchestrator.ts` | Mothers recorded before children, the link after each reading, the backfill once, `subagents` and `parent` in a detail, the family deleted, the snapshot and the Slime. |
| `packages/daemon/src/session-titles.ts` | A subagent is never asked to the model. |
| `packages/daemon/src/server.ts` | `subagents=show` on the list of sessions. |
| `packages/ui/src/subagents.ts` | `listedSessions(sessions, show)`: the pure filter of the lists. |
| `packages/ui/src/components/session/SubagentsStrip.tsx` | The strip of subagents of a session. |
| `packages/ui/src/components/SessionPage.tsx`, `chat/ToolCard.tsx`, `chat/ChatActions.tsx`, `chat/ToolGroup.tsx`, `chat/TranscriptView.tsx` | The strip, the line of the parent, the link on the card of a spawn. |
| `packages/ui/src/App.tsx`, `api.ts` | The detail read, the lists filtered, a child of the open session watched. |
| `packages/ui/src/components/report/SessionsSection.tsx`, `components/SimpleWorkspace.tsx` | The switch « Afficher les sous-agents », the figure on a card, the mark in the search. |
| `packages/ui/src/session-page.css` | The rules of the strip. |
| `README.md` | The paragraph "Sous-agents". |

**Form of the steps.** Each task gives its contracts whole (types, signatures, statements, rules) and its tests by name with what they arrange and what they assert; the code of the delicate parts is written out. The implementer writes the rest after reading the file it changes. Line numbers are those of the tree of 2026-12-20: read again before editing.

---

### Task 1: The link in the base

**Files:**
- Modify: `packages/shared/src/index.ts` (`SessionRecord` near :206, `SessionMessage` near :385, `ThinnySettings` near :1006, `DEFAULT_SETTINGS` near :2038)
- Modify: `packages/daemon/src/db.ts` (`SessionListFilters` :87, `UpsertDiscoveredSessionInput` :94, `mapSessionRow` :483, `createSession` :1803, `listSessions` :1744, `listSessionsToTitle` :1776, `upsertDiscoveredSession` :1869, `deleteSession` :2184, the schema of `messages` :1048)
- Test: `packages/daemon/tests/subagents-db.test.ts` (new), `packages/daemon/tests/db.test.ts`, `packages/daemon/tests/session-delete.test.ts`, `packages/shared/tests/protocol.test.ts`

**Interfaces:**
- Produces (shared):
```ts
export interface SessionRecord {
  // ... the fields of today ...
  /** The id of the session this one is a subagent of, in the store of its agent. Null for a main session. */
  parentNativeId?: string | null;
  /** The session this one is a subagent of, once ThinnyTT knows it. Null for a main session or an orphan. */
  parentSessionId?: string | null;
  /** The definition the agent used to launch this subagent. */
  subagentType?: string | null;
  /** What the agent asked of this subagent, in its words. */
  subagentTask?: string | null;
  /** The subagents of this session ThinnyTT knows. On a main session alone. */
  subagentCount?: number;
}
/** Whether the session was launched by the agent of another session. */
export function isSubagent(session: Pick<SessionRecord, "parentNativeId">): boolean;
/** What the page of a session says of one of its subagents. */
export interface SubagentSummary {
  id: string;
  title: string;
  status: SessionStatus;
  agentType: AgentType;
  subagentType: string | null;
  subagentTask: string | null;
  createdAt: string;
  updatedAt: string;
  costUsd: number;
  lastTurnMs: number | null;
  lastSummary: string;
}
export interface SessionMessage {
  // ... the fields of today ...
  /** The session this call launched as a subagent, when ThinnyTT knows it. On the call that launches one. */
  childSessionId?: string | null;
}
// ThinnySettings: subagentsInLists: boolean; DEFAULT_SETTINGS: subagentsInLists: false
```
- Produces (db):
```ts
export interface SessionListFilters {
  activeOnly?: boolean; archived?: boolean; projectId?: string; agentType?: AgentType;
  /** "hide" (the default): the main sessions alone. "show": the subagents too. */
  subagents?: "hide" | "show";
}
export interface UpsertDiscoveredSessionInput {
  // ... the fields of today ...
  parentNativeId?: string | null;
  subagentType?: string | null;
  subagentTask?: string | null;
}
listSessionChildren(id: string): SubagentSummary[];
getSessionParent(id: string): { id: string; title: string } | null;
/** Writes the parent the agent names for sessions already known, then links every subagent of that agent. Answers how many are linked. */
setSessionParents(agentType: AgentType, pairs: ReadonlyArray<readonly [string, string | null]>): number;
/** Links each subagent of the base to the session of its mother, when the mother is there. Answers how many are linked. */
linkSubagents(): number;
/** The native ids of the sessions read from an agent, not deleted. */
listDiscoveredNativeIds(agentType: AgentType): string[];
hasSchemaFlag(flag: string): boolean;
setSchemaFlag(flag: string): void;
/** Answers the ids removed: the session and its subagents. */
deleteSession(id: string): string[];
```

- [ ] **Step 1: Write the failing tests** in `packages/daemon/tests/subagents-db.test.ts`. A base in a temp folder, sessions written through `createSession` and `upsertDiscoveredSession`, dates built from `Date.now()`.
  1. "a subagent is told by its parent in the store of its agent": `isSubagent({ parentNativeId: "m1" })` is true; null and undefined are false.
  2. "listSessions answers the main sessions alone, and the subagents when asked": a mother, two children with `parentNativeId` equal to the native id of the mother; `listSessions()` gives the mother alone; `listSessions({ subagents: "show" })` gives the three; `listSessions({ activeOnly: true })` gives the mother alone.
  3. "a main session carries the count of its subagents": after `linkSubagents()` the mother reads `subagentCount: 2`; a child reads 0; a session alone reads 0.
  4. "a subagent is linked to its mother once the mother is known": a child written before its mother has `parentSessionId: null`; after the mother is written and `linkSubagents()` ran it has `parentSessionId` equal to the id of the mother, and `linkSubagents()` answered 1.
  5. "the columns of a subagent are written once and kept after": `upsertDiscoveredSession` of a child with a type and a task, then again without: the type and the task stay.
  6. "listSessionsToTitle leaves a subagent alone": a child with `titleSource: "placeholder"` is not in the answer; a main session in the same state is.
  7. "deleting a mother deletes its subagents and keeps their costs": a mother, a child, a row of `turn_usage` for each; `deleteSession(mother)` answers the two ids; both are gone; the two rows of `turn_usage` are still there with `session_id` null and `deleted_title` filled; `getSessionByNativeId` answers null for both and `isSessionTombstoned` is true for both.
  8. "a child of a child goes with the family": mother, child, grandchild: the three ids are answered.
  9. "listSessionChildren gives the children of a session alone, the oldest first": two children and a grandchild: the two children, in the order of their creation.
  10. "a flag of the schema is written once": `hasSchemaFlag("x")` false; `setSchemaFlag("x")` twice; true.
  11. "the columns are tolerated the next time": open the same base a second time: no throw.
  In `packages/shared/tests/protocol.test.ts`: "the setting of the subagents in the lists is off by default" (`DEFAULT_SETTINGS.subagentsInLists === false`).

- [ ] **Step 2: Run them and see them fail.** `bun test --timeout 20000 ./packages/daemon/tests/subagents-db.test.ts`. Expected: failures on the missing functions and fields.

- [ ] **Step 3: Add the columns** in a private `initSubagentColumns()` called right after `initProjectColumns()`:
```sql
ALTER TABLE sessions ADD COLUMN parent_native_id TEXT;
ALTER TABLE sessions ADD COLUMN parent_session_id TEXT;
ALTER TABLE sessions ADD COLUMN subagent_type TEXT;
ALTER TABLE sessions ADD COLUMN subagent_task TEXT;
ALTER TABLE messages ADD COLUMN child_native_id TEXT;
CREATE INDEX IF NOT EXISTS idx_sessions_parent ON sessions(parent_session_id);
```
  Extend `SessionRow` and `mapSessionRow` with the four fields (null when absent) and `subagentCount: 0`.

- [ ] **Step 4: Implement the filters and the readers.**
  - `listSessions`: `if (filters.subagents !== "show") conditions.push("parent_native_id IS NULL")`; after the mapping, the counts by one statement, `SELECT parent_session_id AS parent, COUNT(*) AS total FROM sessions WHERE parent_session_id IS NOT NULL GROUP BY parent_session_id`, set on each record found.
  - `listSessionsToTitle`: add `AND parent_native_id IS NULL`.
  - `createSession`: the input takes `parentNativeId`, `parentSessionId`, `subagentType`, `subagentTask`, all optional and null by default, written in the INSERT.
  - `upsertDiscoveredSession`: on creation the four are written; on update the statement gains:
```sql
parent_native_id = COALESCE(?, parent_native_id),
parent_session_id = COALESCE((
  SELECT m.id FROM sessions m
  WHERE m.agent_type = ? AND m.native_session_id = COALESCE(?, parent_native_id) LIMIT 1), parent_session_id),
subagent_type = COALESCE(?, subagent_type),
subagent_task = COALESCE(?, subagent_task)
```
  - `listSessionChildren`, `getSessionParent`, `linkSubagents` (`UPDATE sessions SET parent_session_id = (SELECT m.id FROM sessions m WHERE m.agent_type = sessions.agent_type AND m.native_session_id = sessions.parent_native_id) WHERE parent_native_id IS NOT NULL`; answers the count of rows linked), `setSessionParents` (by slices of 400 through `json_each`, then `linkSubagents`), `listDiscoveredNativeIds` (`origin = 'discovered'`), `hasSchemaFlag`, `setSchemaFlag` (`INSERT OR IGNORE`).
  - `deleteSession`: collect the family first (`WITH RECURSIVE` over `parent_session_id`, four levels at most), apply the routine of today to each child, the mother last, answer the ids.
  - `addMessage` and the importers of messages (`seedMessagesIfEmpty`, `refreshImportedMessages`) write `child_native_id` when the message carries `childNativeId`; `listMessages` returns it as `childNativeId`, left to the orchestrator to resolve (Task 5).

- [ ] **Step 5: Run them and see them pass.** Same command, then `bun test --timeout 20000 ./packages/daemon/tests/db.test.ts ./packages/daemon/tests/session-delete.test.ts ./packages/daemon/tests/session-titles.test.ts ./packages/shared/tests/protocol.test.ts`. Expected: all pass. `bun run typecheck` clean on the three packages (a record built without the new fields still typechecks: every field is optional).

- [ ] **Step 6: Commit.** `git add packages/shared packages/daemon/src/db.ts packages/daemon/tests/subagents-db.test.ts packages/daemon/tests/db.test.ts packages/daemon/tests/session-delete.test.ts && git commit -m "feat: le lien d'un sous-agent à sa session mère dans la base"`

---

### Task 2: ZCode reads main sessions, their children, and the spawn

**Files:**
- Modify: `packages/daemon/src/adapters/types.ts` (`DiscoveredSession` :130, `AgentAdapter` :261, `loadDiscoveredMessages`)
- Modify: `packages/daemon/src/adapters/zcode.ts` (`discoverSessions` :257, `childIds` :352, `readAgain` :488, `loadDiscoveredMessages` :618, `toolEntry` :164, `ZCodeSessionRow`, `ZCodeAdapterOptions`)
- Test: `packages/daemon/tests/zcode-subagents.test.ts` (new), `packages/daemon/tests/adapters.test.ts`

**Interfaces:**
- Produces (types.ts):
```ts
export interface DiscoveredSession {
  // ... the fields of today ...
  /** The id of its parent in the store of the agent, for a subagent. Null or absent for a main session. */
  parentNativeId?: string | null;
  /** The definition the agent used, and what it asked, when the store of the agent keeps them. */
  subagentType?: string | null;
  subagentTask?: string | null;
}
/** A message read in the store of an agent: `childNativeId` names the session a spawn launched, in that store. */
export type ImportedMessage = Omit<SessionMessage, "id" | "sessionId"> & { childNativeId?: string | null };
// AgentAdapter: loadDiscoveredMessages(...): Promise<ImportedMessage[]>;
/** For sessions ThinnyTT already knows: the id of the parent of each in the store of the agent, null for a main one. */
readSessionParents?(nativeSessionIds: readonly string[]): Promise<Map<string, string | null>>;
```
- Produces (zcode.ts): `CHILDREN_PER_PARENT_MAX = 60`, `CHILDREN_TOTAL_MAX = 600`; `discoverSessions` answers the main sessions of the window and the children of these mothers and of `request.refreshIds`; `readSessionParents`; an option `onSpawnRead?: (motherId: string) => void` in `ZCodeAdapterOptions`, for the tests.

- [ ] **Step 1: Write the failing tests** in `packages/daemon/tests/zcode-subagents.test.ts`, on a base of ZCode built by the test (the tables `session`, `session_input`, `message` and `part`: copy the statements of `CREATE TABLE` from `adapters.test.ts`, and add `parent_id TEXT` to `session`).
  1. "the window counts main sessions and the children come with their mother": three main sessions and four children of the newest; `recentLimit: 2` answers the two main sessions and the four children, each with `parentNativeId` equal to the id of its mother and `child: true`.
  2. "a mother has at most sixty children read": seventy children: sixty are answered, and `console.warn` was called once (a stub).
  3. "the type and the task of a child are read in the spawn of its mother": a part `{"type":"tool","tool":"Agent","metadata":{"childSessionId":"c1"},"state":{"status":"completed","input":{"description":"Research dashboard UX references","subagent_type":"general-purpose","prompt":"..."}}}` in the mother: the child answers `subagentTask` "Research dashboard UX references", `subagentType` "general-purpose", a title equal to the task and `titleSource: "agent"`.
  4. "a child without a spawn read keeps the title of its store": a child whose mother has no `Agent` part: `titleSource` is what `session.title_source` says, as today.
  5. "a mother that did not change is not read again": two readings: `onSpawnRead` was called once for the mother.
  6. "the spawn of a transcript carries the id of its child": `loadDiscoveredMessages` of the mother answers the call with `childNativeId: "c1"`.
  7. "a base without the column parent reads every session as main": a base built without `parent_id`: no throw, every session `child: false`.
  8. "readSessionParents answers the parent of each session asked": `Map { "c1" => "m1", "m1" => null }`.
  9. "a session asked about by id brings its children": `recentLimit: 1` with `refreshIds: [<id of an old mother>]`: that mother and its children are answered.
  10. "a mother with two hundred parts is read in less than a second" (a guard of cost: two hundred tool parts, one of them a spawn; assert the duration under 1000 ms).

- [ ] **Step 2: Run them and see them fail.** `bun test --timeout 20000 ./packages/daemon/tests/zcode-subagents.test.ts`.

- [ ] **Step 3: Implement.**
  - `ZCodeSessionRow` gains `parent_id: string | null`.
  - A private `hasParentColumn(db)` (the `PRAGMA` guard, kept in a field for the life of the `Database`).
  - The window:
```sql
SELECT id, directory, title, time_created, time_updated, time_archived, time_deleted, last_outcome, parent_id
FROM session
WHERE time_deleted IS NULL AND parent_id IS NULL
ORDER BY time_updated DESC
LIMIT ?
```
  - The children of the mothers kept (the window and `refreshIds`), when the column exists:
```sql
SELECT id, directory, title, time_created, time_updated, time_archived, time_deleted, last_outcome, parent_id FROM (
  SELECT s.*, ROW_NUMBER() OVER (PARTITION BY s.parent_id ORDER BY s.time_updated DESC) AS rank_in_parent
  FROM session s
  WHERE s.time_deleted IS NULL AND s.parent_id IN (SELECT value FROM json_each(?))
) WHERE rank_in_parent <= ?
ORDER BY time_updated DESC
LIMIT ?
```
  - `readAgain` keeps main sessions alone too (`parent_id IS NULL`, guarded).
  - The spawns, once per mother and per `time_updated`:
```sql
SELECT json_extract(data, '$.metadata.childSessionId') AS child,
       json_extract(data, '$.state.input.subagent_type') AS type,
       json_extract(data, '$.state.input.description') AS task
FROM part
WHERE session_id = ?
  AND json_extract(data, '$.type') = 'tool'
  AND json_extract(data, '$.tool') = 'Agent'
  AND json_extract(data, '$.metadata.childSessionId') IS NOT NULL
```
    in a `try` (a row whose `data` is not JSON answers nothing). Cache: `Map<motherId, { motherUpdated: string; byChild: Map<string, { type: string | null; task: string | null }> }>`.
  - For a child: `child: true`, `parentNativeId: row.parent_id`; the title is the task when there is one (`truncateSummary(task, 90)`, `titleSource: "agent"`), else the type, else the title of today.
  - `loadDiscoveredMessages`: a tool part with `metadata.childSessionId` answers `childNativeId`.
  - `readSessionParents`: `SELECT id, parent_id FROM session WHERE id IN (SELECT value FROM json_each(?))`, guarded.

- [ ] **Step 4: Run them and see them pass**, then `./packages/daemon/tests/adapters.test.ts ./packages/daemon/tests/session-titles.test.ts ./packages/daemon/tests/chat-transcript.test.ts` and the typecheck.

- [ ] **Step 5: Commit.** `feat(zcode): la fenêtre compte les sessions principales et leurs sous-agents viennent avec elles`

---

### Task 3: Claude Code reads its sidechains

**Files:**
- Modify: `packages/daemon/src/adapters/claude.ts` (`discoverSessions` :127, `parseJsonlSummary` :159, `readSessionOpening` :246, `loadDiscoveredMessages` :266, `findJsonlFile` :399)
- Test: `packages/daemon/tests/claude-subagents.test.ts` (new)

**Interfaces:**
- Produces: a child of Claude Code has the native id `<slug>/<sessionId>/agent-<agentId>` (the folder of the project, the session of the mother, the name of the file); `parentNativeId: <sessionId>`; `child: true`; `subagentType` and `subagentTask` from the `tool_use` named `Agent` (or `Task`) of the mother whose `prompt` equals the first user text of the file, else from the tool result that names the `agentId`; the title is the task (`titleSource: "agent"`), else the first user text as today.
- Produces: `export const SIDECHAIN_ID = /^([A-Za-z0-9._-]+)\/([A-Za-z0-9-]+)\/agent-([a-z0-9]+)$/;` and `export function spawnOf(toolName: string, input: unknown): { description: string; subagentType: string | null; prompt: string | null } | null;`

- [ ] **Step 1: Write the failing tests** on a folder of projects built by the test (a mother `<slug>/<sessionId>.jsonl`, a sidechain `<slug>/<sessionId>/subagents/agent-a1b2c3d4e5f.jsonl`).
  1. "a file of sidechain is a subagent of the session of its folder": the reading answers the mother and the child, the child with `parentNativeId` equal to the id of the mother, `child: true`, a native id `<slug>/<sessionId>/agent-a1b2c3d4e5f`.
  2. "the type and the task come from the call of the mother": the mother holds `{"type":"assistant","message":{"content":[{"type":"tool_use","id":"toolu_1","name":"Agent","input":{"description":"Lister les composants","prompt":"Explore le répertoire lib/","subagent_type":"Explore"}}]}}`; the first user line of the sidechain holds the same text; the child answers the task and the type, and its title is the task.
  3. "without a call that matches, the result that names the agent is read": the tool result of the mother holds `agentId: a1b2c3d4e5f`: type and task come from that call.
  4. "a sidechain nobody launched is read with its text alone": type and task null, title equal to the first user text, `titleSource: "placeholder"`.
  5. "the children of the mothers kept are kept too": 120 mothers, each with a child: 100 mothers and their 100 children.
  6. "a line of sidechain in the file of the mother is left out of its transcript": `isSidechain: true` on a user line of the mother: not in `loadDiscoveredMessages`.
  7. "the call that launched a subagent carries its id in the transcript of the mother": the message of the `tool_use` answers `childNativeId` equal to the native id of the child.
  8. "the transcript of a subagent is read from its file": `loadDiscoveredMessages(<native id of the child>)` answers its lines.
  9. "an id that is not a path of a sidechain is refused": `SIDECHAIN_ID` does not match `../etc/passwd`, `a/b/agent-../x`, `a/b/agent-`.
  10. "the opening of a sidechain is its first line, with no parent named": `readSessionOpening` answers `{ text, parentTitle: null }`.
  11. "the status of a sidechain follows its last line": a last line of an assistant: `completed`; nothing after the first user line: `idle`.

- [ ] **Step 2: Run them and see them fail.** `bun test --timeout 20000 ./packages/daemon/tests/claude-subagents.test.ts`.

- [ ] **Step 3: Implement.**
  - `parseJsonlSummary` becomes `parseJsonl(filePath, fileName)` answering `{ session: DiscoveredSession | null; spawns: Spawn[]; results: { toolUseId: string | null; text: string }[] }`, where `Spawn = { toolUseId: string | null; description: string; subagentType: string | null; prompt: string | null }` is collected from the `tool_use` blocks named `Agent` and `Task` (the whole file is read once, as today).
  - For each folder of a session (an entry of `readdirSync(dirPath, { withFileTypes: true })` that is a directory whose name is a session id): its `subagents/*.jsonl`.
  - `firstTextOf(filePath)`: the text of the first `type: "user"` line.
  - `sidechainSummary(filePath, slug, sessionId, agentId, spawns, results, openings)`: the match by `prompt`, else by `agentId` in the tool results of the mother.
  - `findJsonlFile(nativeSessionId)`: a sidechain id answers `join(projectsDir, slug, sessionId, "subagents", "agent-" + agentId + ".jsonl")` when the file exists.
  - `loadDiscoveredMessages`: skip a record with `isSidechain === true`; for a main file, a `tool_use` named `Agent` or `Task` answers `childNativeId` when a sidechain of that session opens with the same `prompt`.
  - The status of a sidechain: `completed` when an assistant line follows its first user line.

- [ ] **Step 4: Run them and see them pass**, then `./packages/daemon/tests/adapters.test.ts` and the typecheck.

- [ ] **Step 5: Commit.** `feat(claude): les sous-agents de Claude Code lus dans leurs fichiers`

---

### Task 4: Hermes, the reading of the daemon, the rows written before

**Files:**
- Modify: `packages/daemon/src/adapters/hermes.ts` (`discoverSessions` :77)
- Modify: `packages/daemon/src/orchestrator.ts` (`discoverExternalSessions` :1464, `init` :477, `getSnapshot` :664, `getSlimeState` :623)
- Test: `packages/daemon/tests/subagents-discovery.test.ts` (new), `packages/daemon/tests/adapters.test.ts`

**Interfaces:**
- Consumes: Task 1 (`setSessionParents`, `linkSubagents`, `hasSchemaFlag`, `setSchemaFlag`, `listDiscoveredNativeIds`), Task 2 (`readSessionParents` of ZCode, the fields of `DiscoveredSession`), Task 3 (Claude Code).
- Produces: `ThinnyOrchestrator.discoverExternalSessions()` records the main sessions of a group before its subagents, passes the parent to the base, and runs `linkSubagents()` after the groups; `ThinnyOrchestrator.backfillSubagentLinks()` runs once at `init()` (the flag `subagent_backfill_done`).

- [ ] **Step 1: Write the failing tests** in `packages/daemon/tests/subagents-discovery.test.ts` with scripted adapters (declare each capability the orchestrator reads: `agentType`, `discoverSessions`, `loadDiscoveredMessages`, `readSessionParents`).
  1. "a mother is recorded before its children": ZCode answers a child before its mother; after the reading the child has `parentSessionId` equal to the id of the mother.
  2. "a child whose mother is not read stays a subagent, unlinked": `parentNativeId` set, `parentSessionId` null; `listSessions()` does not answer it.
  3. "the type and the task reach the base": the child reads `subagentType` and `subagentTask`.
  4. "a mother that arrives later links the children that waited": first reading without the mother, second with it: linked.
  5. "the rows written before are linked once": the base holds three discovered sessions of ZCode and two of Hermes without parent; the adapters' `readSessionParents` answer; after `init()` each has its parent, the mother in the base is linked, and a second `init()` asks nothing (count the calls).
  6. "the snapshot and the Slime answer main sessions alone": `getSnapshot().sessions` and `getSlimeState().sessions` hold the mother alone; with `subagentsInLists: true` the snapshot holds the children too and the Slime still the mother alone.
  7. "a session deleted in its agent is not reborn": a child tombstoned stays absent.
  8. In `adapters.test.ts`: "a session of Hermes with a parent is a subagent" and "a base of Hermes without the column reads every session as main".

- [ ] **Step 2: Run them and see them fail.** `bun test --timeout 20000 ./packages/daemon/tests/subagents-discovery.test.ts`.

- [ ] **Step 3: Implement.**
  - Hermes: a `hasParentColumn` guard; the query selects `parent_session_id` when the column exists; `child` and `parentNativeId`; `readSessionParents`.
  - Orchestrator: in each group, `const mains = group.filter((item) => !item.parentNativeId)` then the others; `upsertProjectLess` and the project path both pass `parentNativeId`, `subagentType`, `subagentTask`; after the groups `this.db.linkSubagents()`.
  - `backfillSubagentLinks()`: for each adapter with `readSessionParents`, by slices of 400 over `listDiscoveredNativeIds`; then `setSchemaFlag("subagent_backfill_done")`; called in `init()` before the first discovery, guarded by `hasSchemaFlag`.
  - `getSnapshot()`: `this.db.listSessions(this.settings.subagentsInLists ? { subagents: "show" } : {})` (read the setting as `sendMessageToSession` reads `autoCompactPercent`); `getSlimeState()`: `{ activeOnly: true, subagents: "hide" }`.
  - Read every other call of `listSessions` in the daemon and state in the report why the default (main sessions alone) is right for it or why it passes `subagents: "show"`.

- [ ] **Step 4: Run them and see them pass**, then `./packages/daemon/tests/discovery-refresh.test.ts ./packages/daemon/tests/orchestrator-projects.test.ts ./packages/daemon/tests/db.test.ts` and the typecheck.

- [ ] **Step 5: Commit.** `feat: le démon lit les sous-agents et lie les lignes écrites avant`

---

### Task 5: A detail says its subagents, a list may show them, a family is deleted

**Files:**
- Modify: `packages/daemon/src/orchestrator.ts` (`SessionDetail` :234, `getSessionDetail` :3616, `deleteSession` near :2761, `listSessions` :1634)
- Modify: `packages/daemon/src/server.ts` (`GET /api/sessions` :1251, `GET /api/sessions/:id` :1296, `DELETE /api/sessions/:id` near :1313)
- Modify: `packages/daemon/src/session-titles.ts` (`run` :210)
- Test: `packages/daemon/tests/subagents-routes.test.ts` (new), `packages/daemon/tests/session-titles.test.ts`

**Interfaces:**
- Produces: `SessionDetail` gains `subagents: SubagentSummary[]` and `parent: { id: string; title: string } | null`; the route `GET /api/sessions?subagents=show`; the messages of a detail carry `childSessionId`; `DELETE /api/sessions/:id` announces `session.deleted` for each member of the family.

- [ ] **Step 1: Write the failing tests** in `packages/daemon/tests/subagents-routes.test.ts` (the test server `tests/support/quietServer.ts` and its scripted adapters, as `project-skills-routes.test.ts` does).
  1. "the detail of a mother lists its subagents": `GET /api/sessions/<mother>` answers `subagents` with the two children (state, type, task, dates), and `parent: null`.
  2. "the detail of a subagent names its mother": `parent: { id, title }`; an orphan answers `parent: null`.
  3. "the list of sessions hides the subagents and shows them when asked": `GET /api/sessions` then `GET /api/sessions?subagents=show`.
  4. "the card of a spawn carries the session it launched": a discovered mother whose imported transcript holds a call with `childNativeId` equal to the native id of a known child: the detail answers `childSessionId` equal to the id of that child; an unknown native id answers null.
  5. "deleting a mother announces the whole family": one `session.deleted` by id removed.
  6. "the search finds a subagent and says it is one": a message of a child is found by `GET /api/search?q=`; the result carries `parentNativeId` of the child.
  7. In `session-titles.test.ts`: "a subagent is never asked to the model": a child with a placeholder in the queue; the ask is not called.

- [ ] **Step 2: Run them and see them fail.** `bun test --timeout 20000 ./packages/daemon/tests/subagents-routes.test.ts`.

- [ ] **Step 3: Implement.**
  - `getSessionDetail`: after the messages, resolve `childNativeId` into `childSessionId` (one `getSessionByNativeId` by distinct native id); `subagents: this.db.listSessionChildren(sessionId)`; `parent` when `isSubagent(session)` and `session.parentSessionId`.
  - `deleteSession` (orchestrator): the ids answered by the base each emit `session.deleted`.
  - `listSessions(filters)` and the route: `subagents` read from the query (`show` alone changes the default).
  - `session-titles.ts` `run()`: skip `isSubagent(session)`.
  - The route of a detail builds the body with the two keys.

- [ ] **Step 4: Run them and see them pass**, then `./packages/daemon/tests/session-delete.test.ts ./packages/daemon/tests/server.test.ts ./packages/daemon/tests/harness-commands-schedules.test.ts ./packages/daemon/tests/session-titles.test.ts` and the typecheck.

- [ ] **Step 5: Commit.** `feat: le détail d'une session dit ses sous-agents`

---

### Task 6: The page of a session shows its subagents

**Files:**
- Create: `packages/ui/src/components/session/SubagentsStrip.tsx`
- Modify: `packages/ui/src/components/SessionPage.tsx` (props :39, the header :389), `packages/ui/src/components/chat/ChatActions.tsx`, `chat/ToolCard.tsx`, `chat/ToolGroup.tsx`, `chat/TranscriptView.tsx` (the tools part)
- Modify: `packages/ui/src/i18n.ts` (fr and en), `packages/ui/src/session-page.css`
- Test: `packages/ui/tests/subagents-page.test.tsx` (new), `packages/ui/tests/session-page.test.tsx`, `packages/ui/tests/report-styles.test.ts`

**Interfaces:**
- Consumes: `SubagentSummary`, `isSubagent`, `SessionMessage.childSessionId` (Task 1), `SessionDetailResponse.subagents` and `.parent` (Task 7 adds them to `api.ts`; this task reads the types).
- Produces:
```ts
export interface SubagentsStripProps {
  subagents: readonly SubagentSummary[];
  onOpen: (sessionId: string) => void;
}
// ChatActions: onOpenSession?: (sessionId: string) => void;
// SessionPageProps: subagents?: readonly SubagentSummary[]; parent?: { id: string; title: string } | null;
//                  onOpenSession?: (sessionId: string) => void;
```
- Strings (fr / en): `subagentsStrip: "Sous-agents" / "Subagents"`, `subagentsOf: "Sous-agent de {title}" / "Subagent of {title}"`, `subagentsRunning: "{count} en cours" / "{count} running"`, `subagentsFailed: "{count} en échec" / "{count} failed"`, `subagentOpen: "Ouvrir" / "Open"`, `subagentType: "Définition" / "Definition"`, `subagentUntitled: "Sous-agent" / "Subagent"`.

- [ ] **Step 1: Write the failing tests** in `packages/ui/tests/subagents-page.test.tsx` with the `render(lang, element)` helper under `LangProvider`, and `renderSettled` when the Markdown is drawn.
  1. "the strip of a mother lists its subagents and opens one": two summaries: the summary line reads « Sous-agents · 2 »; each row reads its title, its type in `code.is-code`, its state; the click on a title calls `onOpen` with its id.
  2. "the strip counts those at work and those in failure": one running and one failed: « 1 en cours » and « 1 en échec ».
  3. "a session without subagent shows no strip": `subagents: []`: no element `.subagents`.
  4. "the page of a subagent says whose it is": `parent: { id: "m", title: "Fix the login" }` reads « Sous-agent de Fix the login » and its button calls `onOpenSession("m")`.
  5. "the card of the call that launched a subagent links to it": a message `Agent` with `childSessionId: "c1"`: the card holds a button « Ouvrir » which calls `onOpenSession("c1")`; the click does not open the details of the card (`defaultPrevented` true).
  6. "a card without a known child has no button".
  7. In English the same four sentences read as written above.
  8. In `report-styles.test.ts`: `.session-page .subagents`, `.subagent-row` and `.session-parent` are declared in `session-page.css`; `.subagents` is never written as a bare top-level selector.
  9. "the strip keeps the words plain": no pictograph, no em dash, no U+2019 in the French and the English of the strip.

- [ ] **Step 2: Run them and see them fail.** `bun test --cwd packages/ui --timeout 20000 ./tests/subagents-page.test.tsx`.

- [ ] **Step 3: Implement.**
  - `SubagentsStrip`: `<details className="subagents">` with `<summary>` « Sous-agents · {count} » then, when some are at work or failed, the two counts in `span.session-meta-facts`; a `ul.subagent-list` of `li.subagent-row`: `span.dot dot-<token>`, a `button.subagent-title` (the title, or « Sous-agent » when empty), `code.is-code` with the type when there is one, `span.subagent-time` (`formatClock(createdAt)`), `span.t-<token>` with the state word. The row opens the session through `onOpen`.
  - `SessionPage`: `parent` draws `<p className="session-parent">` under `session-meta` (« Sous-agent de » then a `button.btn.btn-sm` with the title of the mother); the strip stands between `</header>` and the `nav.session-tabs`, on the tab `transcript` alone.
  - `ChatActions` gains `onOpenSession`; `SessionPage` puts `onOpenSession` in its provider; `ToolGroup` passes `childSessionId` to `ToolCard`; the card adds, in `tool-row-end`, `button.btn.btn-sm.tool-child` « Ouvrir » when `childSessionId` and `onOpenSession` are both there, with `onClick={(event) => { event.preventDefault(); event.stopPropagation(); onOpenSession(childSessionId); }}`.

- [ ] **Step 4: Run them and see them pass**, then `bun test --cwd packages/ui --timeout 20000 ./tests/session-page.test.tsx ./tests/report-styles.test.ts ./tests/design-system.test.ts ./tests/session-strings.test.ts` and the typecheck.

- [ ] **Step 5: Commit.** `feat(ui): la bande des sous-agents dans la page d'une session`

---

### Task 7: The lists fold the subagents, a switch shows them

**Files:**
- Create: `packages/ui/src/subagents.ts`
- Modify: `packages/ui/src/api.ts` (`UiSession` :297, `SessionListFilters` :317, `SessionDetailResponse` :334, `getSessionDetail` :891), `packages/ui/src/App.tsx` (`fetchSessionDetail` :318, `session.updated` :368, the list handed to `SimpleWorkspace`, the content of the page of a session), `packages/ui/src/components/SimpleWorkspace.tsx` (the card of Tâches, the results of the search), `packages/ui/src/components/report/SessionsSection.tsx`
- Test: `packages/ui/tests/subagents-lists.test.tsx` (new), `packages/ui/tests/sessions-section.test.tsx`, `packages/ui/tests/nod-modes.test.tsx`

**Interfaces:**
- Produces:
```ts
// packages/ui/src/subagents.ts
/** The sessions the lists show: a subagent only when asked for. */
export function listedSessions(sessions: readonly UiSession[], show: boolean): UiSession[];
// api.ts
export interface SessionDetailResponse { /* ... */ subagents?: SubagentSummary[]; parent?: { id: string; title: string } | null }
export interface SessionListFilters { /* ... */ subagents?: "hide" | "show" }
```
- Strings: `showSubagents: "Afficher les sous-agents" / "Show subagents"`, `subagentsOnCardOne: "{count} sous-agent" / "{count} subagent"`, `subagentsOnCardMany: "{count} sous-agents" / "{count} subagents"`, `subagentMark: "Sous-agent" / "Subagent"`.

- [ ] **Step 1: Write the failing tests.**
  1. `subagents-lists.test.tsx`: "the lists hide a subagent unless asked": `listedSessions([main, child], false)` gives the main one; `true` gives both; a record without `parentNativeId` is main.
  2. "the switch of the section reads the setting and announces its change": `SessionsSection` with `showSubagents` false renders a checkbox `role="switch"` unchecked with the label; checked when true; the change calls `onShowSubagentsChange(true)`.
  3. "a card of Tâches says how many subagents its session has": a card whose session reads `subagentCount: 3` shows « 3 sous-agents »; 1 shows « 1 sous-agent »; 0 and undefined show nothing.
  4. "a result of the search that is a subagent says so": a row of the search with `parentNativeId` shows the mark « Sous-agent ».
  5. "the event of an update keeps a subagent out of the lists": `App.tsx` read as a text: inside the `case "session.updated"` block the source holds `isSubagent(updated)`.

- [ ] **Step 2: Run them and see them fail.** `bun test --cwd packages/ui --timeout 20000 ./tests/subagents-lists.test.tsx`.

- [ ] **Step 3: Implement.**
  - `App.tsx`: `subagentsBySession` and `parentBySession` states filled by `fetchSessionDetail`; the handler of `session.updated` keeps a subagent out of `sessions` when the setting is off and no page holds it, and when the id is a child of the open session reads the detail of the open session again; the lists receive `listedSessions(sessions, settings.subagentsInLists)` while the page of a session keeps reading `sessions` (the record of a subagent whose page is opened is added by `fetchSessionDetail`, as today).
  - The page of a session gets `subagents`, `parent` and `onOpenSession={(id) => openSessionPage(id)}`.
  - `SessionsSection`: props `showSubagents: boolean` and `onShowSubagentsChange: (value: boolean) => void`; a checkbox (`role="switch"`) at the head of its section Sessions.
  - `App` passes the setting and the change through the method the settings use for `PATCH /api/settings`.
  - The card of Tâches: in its line of figures, the count when `subagentCount` is above zero.
  - The search: the mark before the title.

- [ ] **Step 4: Run them and see them pass**, then the whole suite of the interface: `bun test --cwd packages/ui --timeout 20000 tests` and the typecheck.

- [ ] **Step 5: Commit.** `feat(ui): les sous-agents repliés sous leur session mère`

---

### Task 8: The words of the README

**Files:**
- Modify: `README.md` (after the paragraph "**Commandes du compositeur.**")

- [ ] **Step 1: Add the paragraph** "**Sous-agents.**", in French, with the straight apostrophe and no em dash:
  > **Sous-agents.** Une session qu'un agent lance au sein d'une autre (l'appel `Agent` de ZCode ou de Claude Code) est lue comme un sous-agent de cette session : ZCode garde son parent, Claude Code range son relevé dans un dossier `subagents` à côté de celui de sa session mère, Hermes a la colonne. Les listes (le rail, Tâches, le tableau d'un projet, le journal, le Slime) ne montrent que les sessions principales ; un sous-agent se lit dans la page de sa session mère, sous la barre de titre (« Sous-agents · 5 » : état, définition, tâche, heure, durée), et depuis la carte de l'appel qui l'a lancé. La recherche le trouve et le dit. L'interrupteur « Afficher les sous-agents » de la section Actions | Sessions d'un projet les remet dans les listes. Un sous-agent n'est jamais nommé par le modèle : son titre est la tâche que l'agent lui a donnée, sinon la définition utilisée. Ses figures (coût, durée) restent les siennes ; le rapport d'usage le compte comme avant. Supprimer une session mère supprime ses sous-agents, leurs coûts restant comptés.
- [ ] **Step 2: Check the paragraph**: `/usr/bin/grep -c $'\xe2\x80\x94' README.md` still answers 0 (it answers 0 today).
- [ ] **Step 3: Commit.** `docs: les sous-agents dans le README`

---

## Verification before the deployment (the controller)

1. Types of the three packages and their suites, on a clean export of the tree (`git archive <tree> | tar -x -C <folder>` with the links of `node_modules`), by slices under `caffeinate -i`.
2. The eight tests of the installed bundle, by absolute path.
3. A rehearsal on a copy of his base in a false home: `~/.zcode`, `~/.claude` and `~/.hermes` linked (read alone), the settings of voice, of remote access and of the schedules cut in the copy, a literal throwaway token, `PATH=/usr/bin:/bin:/usr/sbin:/sbin`. Read there: the count of main sessions against the count before (894 sessions of ZCode read, 826 of them children); `GET /api/sessions` and `?subagents=show`; the detail of a mother of the last day and its `subagents`; that the titler asked nothing for a child; the page of a mother in a driven browser (`agent-browser --session <name>`), the strip opened, a child opened from it.
4. The deployment when no session of the daemon runs nor waits, a backup of the bundle in `dist/backup/`, commit, push, a pull request into `main`.
