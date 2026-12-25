# Project steering, part 2: Actions (the actions of a project and their board) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Actions defined by hand or by voice on a project, launched as sessions they follow, on a board of four columns (and a list).

**Architecture:** A table `project_actions`, three pure rules in the shared package (an action follows its session; the order of its launch; the place of a card), the writes in the orchestrator behind the guards, seven routes, three tools for the assistant. The board is drawn by the console with the drag and drop of the browser, without a library.

**Tech Stack:** Bun, TypeScript, React 19, SQLite through `bun:sqlite`. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-16-project-steering-design.md` (read: Actions, Data, Routes, Rules, What a phone may do). It comes after `2026-12-16-project-steering-1-rapport.md`, whose tabs (`projectTabs.ts`, `ProjectTabBar`, `ProjectTabBody`), reading hook (`useProjectRead`) and test server (`tests/support/quietServer.ts`) it uses.

## Global Constraints

The Global Constraints of plan 1 apply in full (never commit nor push, the UI rules, the tokens, the two languages, the tests by `./` path, the Mimosa hook, the gate, the recipe of deployment). Two more:

- An action is planned, never inferred: no scheduled task, no mission, no order typed in a session creates one.
- A card follows its session, and the hand of the owner wins between two reads: a card moved by hand is stamped, and the alignment respects the stamp.

## Files

| File | Does |
|---|---|
| `packages/shared/src/actions.ts` (new) | The types of an action, its stage, its counts; `nextActionStatus`, `alignActions`, `actionOrder`, `placeAction`, `countActions`. |
| `packages/shared/src/index.ts` | Exports the module; the two events; `actions?` on the journal. |
| `packages/shared/tests/actions.test.ts` (new) | The rules. |
| `packages/daemon/src/db.ts` | The table, its rows, its methods. |
| `packages/daemon/src/orchestrator.ts` | `actionsOf`, `createAction`, `updateAction`, `moveAction`, `deleteAction`, `launchAction`; the counts in the journal. |
| `packages/daemon/src/project-journal.ts` | Carries the counts. |
| `packages/daemon/src/server.ts` | The routes. |
| `packages/daemon/src/assistant.ts` | `list_actions`, `create_action`, `move_action`. |
| `packages/daemon/tests/project-actions-db.test.ts`, `project-actions.test.ts`, `project-actions-routes.test.ts`, `action-tools.test.ts` (new) | The base, the orchestrator, the routes, the tools. |
| `packages/ui/src/actionsBoard.ts` (new) | The move a drop computes (pure). |
| `packages/ui/src/components/report/ActionsBoard.tsx`, `ActionsTab.tsx` (new) | The board and its cards; the tab. |
| `packages/ui/src/components/report/ProjectTabBody.tsx`, `ProjectView.tsx`, `SimpleProjects.tsx`, `packages/ui/src/components/ProjectJournal.tsx`, `App.tsx`, `api.ts`, `i18n.ts`, `console.css` | The wiring, the client, the strings, the styles. |

---

### Task 1: The rules of an action (shared)

**Files:**
- Create: `packages/shared/src/actions.ts`
- Modify: `packages/shared/src/index.ts` (after `export * from "./branches";`; the interface `ProjectJournal` (near line 726 today); the union `ServerEvent` (near line 1162 today): search by name, the lines move with plan 1)
- Test: `packages/shared/tests/actions.test.ts` (create)

**Interfaces:**
- Produces: `ActionStatus`, `ACTION_STATUSES`, `WorkStage`, `WORK_STAGES`, `STAGE_TAGS`, `ProjectAction`, `ActionCounts`, `ACTIONS_DONE_SHOWN`, `ProjectActionsView`, `SessionForAction`, `nextActionStatus(action, session)`, `alignActions(actions, sessions, now)`, `actionOrder(action)`, `placeAction(actions, actionId, status, position, now)`, `countActions(actions)`.

- [ ] **Step 1: Write the failing test**

Create `packages/shared/tests/actions.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { STAGE_TAGS, actionOrder, alignActions, countActions, nextActionStatus, placeAction, type ProjectAction, type SessionForAction } from "../src/index";

const action = (id: string, status: ProjectAction["status"], extra: Partial<ProjectAction> = {}): ProjectAction => ({
  id, projectId: "p", title: id, details: "", status, stage: null, branch: null, sessionId: null, position: 0,
  createdAt: "2026-12-16T10:00:00.000Z", updatedAt: "2026-12-16T10:00:00.000Z", doneAt: null, ...extra,
});
const session = (id: string, status: string, extra: Partial<SessionForAction> = {}): SessionForAction => ({
  id, status, closedAt: null, archivedAt: null, statusSince: "2026-12-16T10:05:00.000Z", ...extra,
});

describe("an action follows its session", () => {
  test("passes to review when its session ended a turn since the launch, without error", () => {
    expect(nextActionStatus(action("a", "doing"), session("s", "idle"))).toBe("review");
    expect(nextActionStatus(action("a", "doing"), session("s", "completed"))).toBe("review");
    expect(nextActionStatus(action("a", "doing"), session("s", "running"))).toBeNull();
    expect(nextActionStatus(action("a", "doing"), session("s", "waiting_approval"))).toBeNull();
    expect(nextActionStatus(action("a", "doing"), session("s", "error"))).toBeNull();
  });

  test("stays while its session was idle before the launch, and passes to done once its session is closed or archived", () => {
    const launched = action("a", "doing", { updatedAt: "2026-12-16T11:00:00.000Z" });
    expect(nextActionStatus(launched, session("s", "idle", { statusSince: "2026-12-16T10:30:00.000Z" }))).toBeNull();
    expect(nextActionStatus(launched, session("s", "idle", { statusSince: null }))).toBeNull();
    expect(nextActionStatus(action("a", "review"), session("s", "idle"))).toBeNull();
    expect(nextActionStatus(action("a", "review"), session("s", "idle", { closedAt: "2026-12-16T12:00:00.000Z" }))).toBe("done");
    expect(nextActionStatus(action("a", "review"), session("s", "archived", { archivedAt: "2026-12-16T12:00:00.000Z" }))).toBe("done");
    expect(nextActionStatus(action("a", "todo"), session("s", "idle"))).toBeNull();
    expect(nextActionStatus(action("a", "done"), session("s", "idle"))).toBeNull();
  });

  test("aligns a list at once, and clears the link to a session that is gone", () => {
    const changed = alignActions(
      [action("a", "doing", { sessionId: "s1" }), action("b", "doing", { sessionId: "gone" }), action("c", "todo"), action("d", "review", { sessionId: "s2" })],
      [session("s1", "idle"), session("s2", "idle", { closedAt: "2026-12-16T10:06:00.000Z" })],
      "2026-12-16T10:07:00.000Z",
    );
    expect(changed.map((item) => [item.id, item.status, item.sessionId])).toEqual([["a", "review", "s1"], ["b", "doing", null], ["d", "done", "s2"]]);
    expect(changed[2]?.doneAt).toBe("2026-12-16T10:07:00.000Z");
  });
});

describe("the order of a launch", () => {
  test("is the title with the tag of its stage, then its details", () => {
    expect(actionOrder(action("a", "todo", { title: "Add a tab", details: "Two columns.", stage: "tests" }))).toBe(`${STAGE_TAGS.tests} Add a tab\n\nTwo columns.`);
    expect(actionOrder(action("a", "todo", { title: "Add a tab", details: "  " }))).toBe("Add a tab");
  });
});

describe("the counts and the place of a card", () => {
  const board = [action("a", "todo", { position: 0 }), action("b", "todo", { position: 1 }), action("c", "todo", { position: 2 }), action("d", "doing", { position: 0 })];
  const now = "2026-12-16T10:07:00.000Z";

  test("counts by column", () => {
    expect(countActions([action("a", "todo"), action("b", "todo"), action("c", "doing"), action("d", "done")])).toEqual({ todo: 2, doing: 1, review: 0, done: 1 });
  });

  test("places a card in a column at a place, and numbers both columns again", () => {
    expect(placeAction(board, "c", "todo", 0, now).map((item) => [item.id, item.position])).toEqual([["c", 0], ["a", 1], ["b", 2]]);
    expect(placeAction(board, "b", "doing", null, now).map((item) => [item.id, item.status, item.position])).toEqual([["b", "doing", 1], ["c", "todo", 1]]);
    expect(placeAction(board, "nope", "done", 0, now)).toEqual([]);
    expect(placeAction(board, "a", "done", 99, now)[0]).toMatchObject({ id: "a", status: "done", position: 0, doneAt: now });
    expect(placeAction(board, "d", "review", 0, now)[0]).toMatchObject({ id: "d", status: "review", doneAt: null });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test ./packages/shared/tests/actions.test.ts`
Expected: FAIL (no export `nextActionStatus`).

- [ ] **Step 3: Write the module**

Create `packages/shared/src/actions.ts`:

```ts
/**
 * An action of a project: a thing to do, planned by hand or by voice, that follows its session
 * once launched. Pure functions only: the daemon keeps them, the console shows them.
 */
import type { SessionRecord } from "./index";

export type ActionStatus = "todo" | "doing" | "review" | "done";

/** The columns of the board, in their order. */
export const ACTION_STATUSES: readonly ActionStatus[] = ["todo", "doing", "review", "done"];

/** The stages of work an order or an action can be of. */
export type WorkStage = "plan" | "implementation" | "tests" | "review" | "docs";
export const WORK_STAGES: readonly WorkStage[] = ["plan", "implementation", "tests", "review", "docs"];

/** The tag of a stage, as it is written at the head of an order. */
export const STAGE_TAGS: Record<WorkStage, string> = { plan: "#plan", implementation: "#impl", tests: "#tests", review: "#revue", docs: "#docs" };

export interface ProjectAction {
  id: string;
  projectId: string;
  title: string;
  details: string;
  status: ActionStatus;
  /** The stage of its orders, when it has one. */
  stage: WorkStage | null;
  branch: string | null;
  /** The session that carries it. */
  sessionId: string | null;
  /** Its place in its column. */
  position: number;
  createdAt: string;
  updatedAt: string;
  doneAt: string | null;
}

/** How many actions a project holds in each column. */
export interface ActionCounts {
  todo: number;
  doing: number;
  review: number;
  done: number;
}

/** Actions done that the board lists, the latest first. */
export const ACTIONS_DONE_SHOWN = 30;

/** What the daemon answers of the actions of a project. */
export interface ProjectActionsView {
  /** The actions to do, in progress and in review, then the last ones done. */
  actions: ProjectAction[];
  /** Actions done beyond the ones listed. */
  doneMore: number;
  /** The sessions the actions carry, for their dot and their time. */
  sessions: Array<Pick<SessionRecord, "id" | "status" | "lastActivityAt">>;
}

export function countActions(actions: readonly Pick<ProjectAction, "status">[]): ActionCounts {
  const counts: ActionCounts = { todo: 0, doing: 0, review: 0, done: 0 };
  for (const action of actions) counts[action.status] += 1;
  return counts;
}

/** What an action needs to know of its session. A SessionRecord does. */
export interface SessionForAction {
  id: string;
  status: string;
  closedAt: string | null;
  archivedAt: string | null;
  /** When the status last changed. Null for a session discovered without it. */
  statusSince?: string | null;
  lastActivityAt?: string | null;
}

/**
 * What an action becomes from its session: null when it stays.
 *
 * En cours passes to En revue when its session ended a turn without error since the launch (a
 * session idle since before stays so, and an error leaves the action where it is). En revue
 * passes to Fait when its session is closed or archived.
 */
export function nextActionStatus(action: Pick<ProjectAction, "status" | "updatedAt">, session: SessionForAction): ActionStatus | null {
  const ended = session.closedAt !== null || session.archivedAt !== null || session.status === "archived";
  if (action.status === "doing") {
    if (ended) return "review";
    if (session.status !== "idle" && session.status !== "completed") return null;
    const since = session.statusSince ?? session.lastActivityAt ?? null;
    return since !== null && since >= action.updatedAt ? "review" : null;
  }
  if (action.status === "review") return ended ? "done" : null;
  return null;
}

/** The actions an alignment changes: each one aligned on its session, a link to a session that is gone cleared. */
export function alignActions<T extends ProjectAction>(actions: readonly T[], sessions: readonly SessionForAction[], now: string): T[] {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const changed: T[] = [];
  for (const action of actions) {
    if (!action.sessionId) continue;
    const session = byId.get(action.sessionId);
    if (!session) {
      changed.push({ ...action, sessionId: null });
      continue;
    }
    const next = nextActionStatus(action, session);
    if (next) changed.push({ ...action, status: next, updatedAt: now, doneAt: next === "done" ? now : action.doneAt });
  }
  return changed;
}

/** The order an action launches: its title with the tag of its stage, then its details. */
export function actionOrder(action: Pick<ProjectAction, "title" | "details" | "stage">): string {
  const title = `${action.stage ? `${STAGE_TAGS[action.stage]} ` : ""}${action.title.trim()}`;
  const details = action.details.trim();
  return details ? `${title}\n\n${details}` : title;
}

/**
 * The actions a move changes when one of them is placed in a column at a place (`null`: the end
 * of the column): the card moved, and the cards renumbered around it in both columns.
 */
export function placeAction<T extends ProjectAction>(actions: readonly T[], actionId: string, status: ActionStatus, position: number | null, now: string): T[] {
  const moved = actions.find((action) => action.id === actionId);
  if (!moved) return [];
  const others = actions.filter((action) => action.id !== actionId);
  const column = (name: ActionStatus): T[] => others.filter((action) => action.status === name).sort((a, b) => a.position - b.position);
  const placed = column(status);
  const at = position === null ? placed.length : Math.max(0, Math.min(position, placed.length));
  const doneAt = status === "done" ? moved.doneAt ?? now : null;
  placed.splice(at, 0, { ...moved, status, doneAt });
  const changed: T[] = [];
  placed.forEach((action, index) => {
    const before = actions.find((item) => item.id === action.id);
    if (!before || before.status !== status || before.position !== index || before.doneAt !== action.doneAt) {
      changed.push({ ...action, position: index, updatedAt: now });
    }
  });
  column(moved.status).forEach((action, index) => {
    if (action.position !== index) changed.push({ ...action, position: index, updatedAt: now });
  });
  return changed;
}
```

The import of `SessionRecord` is a type import alone: no cycle at run time.

- [ ] **Step 4: The exports, the events, the journal**

In `packages/shared/src/index.ts`: after `export * from "./branches";`:

```ts
export * from "./actions";
```

In `ProjectJournal`, after `memoryNotes`:

```ts
  /** How many actions the project holds in each column. Absent on a journal written before. */
  actions?: import("./actions").ActionCounts;
```

In `ServerEvent`, after the line of `project.deleted`:

```ts
  /** An action of a project was created, changed, moved or launched. */
  | { type: "project_action.updated"; payload: import("./actions").ProjectAction }
  | { type: "project_action.deleted"; payload: { id: string; projectId: string } }
```

- [ ] **Step 5: Run the test**

Run: `bun test ./packages/shared/tests/actions.test.ts`
Expected: PASS (6 tests).
Run: `bun run typecheck`
Expected: clean.

---

### Task 2: The table and its methods

**Files:**
- Modify: `packages/daemon/src/db.ts` (`initSchema` near line 836, after the table `schedules` near line 1015; the types near `ProjectRow` line 91; the methods after `deleteProject` line 1332)
- Test: `packages/daemon/tests/project-actions-db.test.ts` (create)

**Interfaces:**
- Produces: `ProjectActionRow`, `NewProjectActionInput`; `db.listProjectActions(projectId)`, `db.getProjectAction(id)`, `db.createProjectAction(input)`, `db.updateProjectAction(id, patch)`, `db.saveProjectActions(actions)`, `db.deleteProjectAction(id)`.

- [ ] **Step 1: Write the failing test**

Create `packages/daemon/tests/project-actions-db.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { ThinnyDatabase } from "../src/db";

describe("the actions of a project in the base", () => {
  test("are kept by column and place, changed without their session, and follow their project to its end", () => {
    const db = new ThinnyDatabase(":memory:");
    const project = db.upsertProject({ name: "alpha", path: "/tmp/alpha", defaultAgent: "claude", gitBranch: null });
    const first = db.createProjectAction({ projectId: project.id, title: "Add a tab", details: "Two columns", stage: "tests" });
    const second = db.createProjectAction({ projectId: project.id, title: "Write the doc" });
    expect([first.status, first.position, second.position]).toEqual(["todo", 0, 1]);
    expect(db.listProjectActions(project.id).map((action) => action.title)).toEqual(["Add a tab", "Write the doc"]);

    expect(db.updateProjectAction(first.id, { details: "Three columns", branch: "feat/tab" })).toMatchObject({ details: "Three columns", branch: "feat/tab", stage: "tests" });
    expect(db.updateProjectAction("nope", { title: "x" })).toBeNull();
    db.saveProjectActions([{ ...second, status: "doing", sessionId: "s1", position: 0, updatedAt: "2026-12-16T10:07:00.000Z" }]);
    expect(db.getProjectAction(second.id)).toMatchObject({ status: "doing", sessionId: "s1" });

    expect(db.deleteProjectAction("nope")).toBe(false);
    db.deleteProject(project.id);
    expect(db.listProjectActions(project.id)).toEqual([]);
  });
});
```

As written, the file holds four tests: this one verbatim, then three added on the request of the controller and during the review of the task. The second proves that a change of text keeps the column, the place and the session, and that an explicit `null` clears the stage and the branch. The third proves a deletion once, and the list by column then place. The fourth opens a file base again, with the table dropped once before the third opening: the table is created again beside the data that stayed. The first also reads back a `doneAt` written by `saveProjectActions` (the value comes from a new `SELECT`, not from the object in memory); the second asserts that the stamp of an update moved; the third that an unknown id reads `null`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test ./packages/daemon/tests/project-actions-db.test.ts`
Expected: FAIL (`createProjectAction` is not a function).

- [ ] **Step 3: The table, the rows, the methods**

In `packages/daemon/src/db.ts`, in `initSchema()`, right after the table `schedules` (its statement ends near line 1015):

```sql
      CREATE TABLE IF NOT EXISTS project_actions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        details TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'todo',
        stage TEXT,
        branch TEXT,
        session_id TEXT,
        position INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        done_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_project_actions_open ON project_actions (project_id, status, position);
```

(The foreign key is on, `db.ts:831`: deleting a project deletes its actions. `session_id` carries none, as `sessions.mission_id` does not.)

Near `ProjectRow` (line 91):

```ts
export interface ProjectActionRow {
  id: string;
  project_id: string;
  title: string;
  details: string;
  status: string;
  stage: string | null;
  branch: string | null;
  session_id: string | null;
  position: number;
  created_at: string;
  updated_at: string;
  done_at: string | null;
}

export interface NewProjectActionInput {
  id?: string;
  projectId: string;
  title: string;
  details?: string;
  status?: ActionStatus;
  stage?: WorkStage | null;
  branch?: string | null;
  sessionId?: string | null;
  position?: number;
  createdAt?: string;
  doneAt?: string | null;
}
```

After `deleteProject` (line 1332):

```ts
  private mapActionRow(row: ProjectActionRow): ProjectAction {
    return {
      id: row.id,
      projectId: row.project_id,
      title: row.title,
      details: row.details,
      status: row.status as ActionStatus,
      stage: row.stage ? (row.stage as WorkStage) : null,
      branch: row.branch,
      sessionId: row.session_id,
      position: row.position,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      doneAt: row.done_at,
    };
  }

  /** Every action of a project, by column then place. */
  public listProjectActions(projectId: string): ProjectAction[] {
    const rows = this.db
      .query("SELECT * FROM project_actions WHERE project_id = ? ORDER BY CASE status WHEN 'todo' THEN 0 WHEN 'doing' THEN 1 WHEN 'review' THEN 2 ELSE 3 END, position")
      .all(projectId) as ProjectActionRow[];
    return rows.map((row) => this.mapActionRow(row));
  }

  public getProjectAction(id: string): ProjectAction | null {
    const row = this.db.query("SELECT * FROM project_actions WHERE id = ?").get(id) as ProjectActionRow | null;
    return row ? this.mapActionRow(row) : null;
  }

  /** Creates an action at the end of its column. */
  public createProjectAction(input: NewProjectActionInput): ProjectAction {
    const at = new Date().toISOString();
    const id = input.id ?? crypto.randomUUID();
    const status = input.status ?? "todo";
    const position = input.position ?? nextPosition(this.listProjectActions(input.projectId), status);
    this.db
      .query("INSERT INTO project_actions (id, project_id, title, details, status, stage, branch, session_id, position, created_at, updated_at, done_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, input.projectId, input.title, input.details ?? "", status, input.stage ?? null, input.branch ?? null, input.sessionId ?? null, position, input.createdAt ?? at, at, input.doneAt ?? null);
    return this.getProjectAction(id)!;
  }

  /** Changes what an action is: never its session nor its column. A key left out is left as it is. */
  public updateProjectAction(id: string, patch: { title?: string; details?: string; stage?: WorkStage | null | undefined; branch?: string | null | undefined }): ProjectAction | null {
    const current = this.getProjectAction(id);
    if (!current) return null;
    this.db
      .query("UPDATE project_actions SET title = ?, details = ?, stage = ?, branch = ?, updated_at = ? WHERE id = ?")
      .run(patch.title ?? current.title, patch.details ?? current.details, patch.stage === undefined ? current.stage : patch.stage, patch.branch === undefined ? current.branch : patch.branch, new Date().toISOString(), id);
    return this.getProjectAction(id);
  }

  /** Writes the actions an alignment or a move changed. */
  public saveProjectActions(actions: readonly ProjectAction[]): void {
    const write = this.db.query("UPDATE project_actions SET status = ?, position = ?, session_id = ?, done_at = ?, updated_at = ? WHERE id = ?");
    for (const action of actions) write.run(action.status, action.position, action.sessionId, action.doneAt, action.updatedAt, action.id);
  }

  public deleteProjectAction(id: string): boolean {
    return this.db.query("DELETE FROM project_actions WHERE id = ?").run(id).changes > 0;
  }
```

Add to the imports of `db.ts`: `nextPosition` from `@thinnytt/shared`, and the types `ActionStatus, ProjectAction, WorkStage`. `nextPosition` is added to `packages/shared/src/actions.ts`:

```ts
/** The place of a new card in a column: after the last one. */
export function nextPosition(actions: readonly Pick<ProjectAction, "status" | "position">[], status: ActionStatus): number {
  return actions.filter((action) => action.status === status).reduce((max, action) => Math.max(max, action.position), -1) + 1;
}
```

with a line in its test (in the block of the counts):

```ts
  test("puts a new card after the last one of its column", () => {
    expect(nextPosition([...board, action("e", "done", { position: 4 })], "todo")).toBe(3);
    expect(nextPosition(board, "review")).toBe(0);
  });
```

(`nextPosition` added to the import of the test, which then holds 7 tests.) If a private method written as an arrow or a `function` outside the class reads better beside the other mappers of the file (`mapProjectRow` is one), write `mapActionRow` the same way.

- [ ] **Step 4: Run the tests**

Run: `bun test ./packages/daemon/tests/project-actions-db.test.ts ./packages/shared/tests/actions.test.ts`
Expected: PASS.
Run: `bun run typecheck`
Expected: clean.

---

### Task 3: The actions in the orchestrator, and the counts in the journal

**Files:**
- Modify: `packages/daemon/src/orchestrator.ts` (after `patchProject`), `packages/daemon/src/project-journal.ts` (`buildProjectJournal` near line 364, `readProjectJournal` near line 490)
- Test: `packages/daemon/tests/project-actions.test.ts` (create)

**Interfaces:**
- Consumes: Task 1 and Task 2; `createSession` (`orchestrator.ts:879`), `sendMessageToSession` (`orchestrator.ts:1046`).
- Produces: `orchestrator.actionsOf(id)`, `createAction(projectId, input)`, `updateAction(id, patch)`, `moveAction(id, status, position)`, `deleteAction(id)`, `launchAction(id)`; `readProjectJournal({ ..., actions? })`; `ProjectJournal.actions`.

- [ ] **Step 1: Write the failing test**

Create `packages/daemon/tests/project-actions.test.ts`:

```ts
import { afterEach, describe, expect, test } from "bun:test";
import { startQuietServer, type QuietServer } from "./support/quietServer";

describe("the actions of a project in the orchestrator", () => {
  let server: QuietServer | null = null;
  afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test("launches an action in a new session, follows it, then reuses its session", async () => {
    server = await startQuietServer();
    const { record } = server.project("delta");
    const created = server.orchestrator.createAction(record.id, { title: "Add a tab", details: "Two columns", stage: "tests" });
    expect(created).toMatchObject({ ok: true, action: { status: "todo", position: 0 } });
    const action = (created as { action: { id: string } }).action;

    const launched = await server.orchestrator.launchAction(action.id);
    expect(launched).toMatchObject({ ok: true, action: { status: "doing" } });
    const session = (launched as { session: { id: string; projectId: string | null } }).session;
    expect(session.projectId).toBe(record.id);
    expect(server.adapters.claude?.turns.map((turn) => turn.prompt)).toEqual(["#tests Add a tab\n\nTwo columns"]);

    // The quiet agent ended at once, without error: the action is in review at the next read.
    const view = await server.orchestrator.actionsOf(record.id);
    expect(view?.actions.map((item) => [item.id, item.status, item.sessionId])).toEqual([[action.id, "review", session.id]]);

    const again = await server.orchestrator.launchAction(action.id);
    expect(again).toMatchObject({ ok: true, session: { id: session.id } });
    expect(server.adapters.claude?.turns).toHaveLength(2);

    // The second turn ended at once too: the card is in review at the next read, and only a session
    // closed under a card in review makes it done.
    expect((await server.orchestrator.actionsOf(record.id))?.actions[0]).toMatchObject({ status: "review" });

    server.db.updateSession(session.id, { closedAt: new Date().toISOString(), status: "completed" });
    expect((await server.orchestrator.actionsOf(record.id))?.actions[0]).toMatchObject({ status: "done" });
  });

  test("refuses an action without a title, an unknown stage or status, and a launch while the session is at work", async () => {
    server = await startQuietServer();
    const { record } = server.project("epsilon");
    expect(server.orchestrator.createAction(record.id, { title: "  " })).toMatchObject({ ok: false });
    expect(server.orchestrator.createAction(record.id, { title: "x", stage: "nope" as never })).toMatchObject({ ok: false });
    expect(server.orchestrator.createAction("no-such-project", { title: "x" })).toBeNull();

    const action = (server.orchestrator.createAction(record.id, { title: "Write" }) as { action: { id: string; projectId: string } }).action;
    expect(await server.orchestrator.moveAction(action.id, "nope", null)).toMatchObject({ ok: false });
    const moved = await server.orchestrator.moveAction(action.id, "review", null);
    expect(moved).toMatchObject({ ok: true, view: { actions: [{ id: action.id, status: "review" }] } });

    const second = (server.orchestrator.createAction(record.id, { title: "Second" }) as { action: { id: string } }).action;
    const launched = (await server.orchestrator.launchAction(second.id)) as { session: { id: string } };
    server.db.updateSession(launched.session.id, { status: "running" });
    expect(await server.orchestrator.launchAction(second.id)).toMatchObject({ ok: false, status: 409 });
    expect(await server.orchestrator.launchAction("no-such-action")).toMatchObject({ ok: false, status: 404 });
  });

  test("moves by hand with a stamp the alignment respects, and deletes", async () => {
    server = await startQuietServer();
    const { record } = server.project("zeta");
    const action = (server.orchestrator.createAction(record.id, { title: "Thing" }) as { action: { id: string } }).action;
    const launched = (await server.orchestrator.launchAction(action.id)) as { session: { id: string } };
    await server.orchestrator.actionsOf(record.id);

    // Back to En cours by hand: the session is idle since before the move, the card stays where the hand put it.
    await server.orchestrator.moveAction(action.id, "doing", null);
    expect((await server.orchestrator.actionsOf(record.id))?.actions[0]?.status).toBe("doing");
    server.db.updateSession(launched.session.id, { closedAt: new Date().toISOString() });
    expect((await server.orchestrator.actionsOf(record.id))?.actions[0]?.status).toBe("review");

    expect(server.orchestrator.deleteAction(action.id)).toBe(true);
    expect(server.orchestrator.deleteAction(action.id)).toBe(false);
    expect((await server.orchestrator.actionsOf(record.id))?.actions).toEqual([]);
  });
});
```

`updateSession` (`db.ts:1550`) takes the fields of a session it names in its `Pick`: read there the names it gives `closedAt` and `status`, and use them.

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test ./packages/daemon/tests/project-actions.test.ts`
Expected: FAIL (`createAction` is not a function).

- [ ] **Step 3: Write the methods**

In `packages/daemon/src/orchestrator.ts`, after `patchProject`:

```ts
  private actionEvent(action: ProjectAction): void {
    this.emit({ type: "project_action.updated", payload: action });
  }

  /** The actions of a project, each aligned on its session first. Null when the project is not there. */
  public async actionsOf(projectId: string): Promise<ProjectActionsView | null> {
    if (!this.db.getProject(projectId)) return null;
    const all = this.db.listProjectActions(projectId);
    const changed = alignActions(all, this.db.listSessions(), new Date(this.now()).toISOString());
    if (changed.length > 0) this.db.saveProjectActions(changed);
    const actions = changed.length > 0 ? this.db.listProjectActions(projectId) : all;
    const done = actions.filter((item) => item.status === "done").sort((a, b) => (b.doneAt ?? "").localeCompare(a.doneAt ?? ""));
    return {
      actions: [...actions.filter((item) => item.status !== "done"), ...done.slice(0, ACTIONS_DONE_SHOWN)],
      doneMore: Math.max(0, done.length - ACTIONS_DONE_SHOWN),
      sessions: this.db
        .listSessions({ projectId })
        .map((session) => ({ id: session.id, status: session.status, lastActivityAt: session.lastActivityAt ?? null })),
    };
  }

  /** Creates an action, by hand or by voice. Nothing is launched. Null when the project is not there. */
  public createAction(
    projectId: string,
    input: { title: string; details?: string; stage?: WorkStage | null; branch?: string | null },
  ): { ok: true; action: ProjectAction } | { ok: false; error: string } | null {
    if (!this.db.getProject(projectId)) return null;
    const title = input.title.trim();
    if (!title) return { ok: false, error: "A title is needed" };
    if (input.stage && !WORK_STAGES.includes(input.stage)) return { ok: false, error: "Unknown stage" };
    const action = this.db.createProjectAction({
      projectId,
      title,
      details: input.details?.trim() ?? "",
      stage: input.stage ?? null,
      branch: input.branch?.trim() || null,
    });
    this.actionEvent(action);
    return { ok: true, action };
  }

  /** Changes what an action is: its title, its details, its stage, its branch. Null when it is not there. */
  public updateAction(
    actionId: string,
    patch: { title?: string; details?: string; stage?: WorkStage | null; branch?: string | null },
  ): { ok: true; action: ProjectAction } | { ok: false; error: string } | null {
    const current = this.db.getProjectAction(actionId);
    if (!current) return null;
    if (patch.stage && !WORK_STAGES.includes(patch.stage)) return { ok: false, error: "Unknown stage" };
    if (patch.title !== undefined && !patch.title.trim()) return { ok: false, error: "A title is needed" };
    const action = this.db.updateProjectAction(actionId, {
      title: patch.title?.trim(),
      details: patch.details?.trim(),
      stage: patch.stage === undefined ? undefined : patch.stage,
      branch: patch.branch === undefined ? undefined : patch.branch.trim() || null,
    });
    if (!action) return null;
    this.actionEvent(action);
    return { ok: true, action };
  }

  /** Moves a card by hand: its column, and its place in it (`null`: the end). The move is stamped. */
  public async moveAction(
    actionId: string,
    status: string,
    position: number | null,
  ): Promise<{ ok: true; view: ProjectActionsView } | { ok: false; error: string } | null> {
    const action = this.db.getProjectAction(actionId);
    if (!action) return null;
    if (!(ACTION_STATUSES as readonly string[]).includes(status)) return { ok: false, error: "Unknown status" };
    const changed = placeAction(this.db.listProjectActions(action.projectId), actionId, status as ActionStatus, position, new Date(this.now()).toISOString());
    this.db.saveProjectActions(changed);
    for (const item of changed) this.actionEvent(item);
    return { ok: true, view: (await this.actionsOf(action.projectId))! };
  }

  public deleteAction(actionId: string): boolean {
    const action = this.db.getProjectAction(actionId);
    if (!action) return false;
    const deleted = this.db.deleteProjectAction(actionId);
    if (deleted) this.emit({ type: "project_action.deleted", payload: { id: actionId, projectId: action.projectId } });
    return deleted;
  }

  /**
   * Launches an action: its session is reused, or opened in its project; its order is sent; it
   * passes to En cours. A session at work is refused (409), as an action that is not there (404).
   */
  public async launchAction(
    actionId: string,
  ): Promise<{ ok: true; action: ProjectAction; session: SessionRecord } | { ok: false; status: 404 | 409; error: string }> {
    const action = this.db.getProjectAction(actionId);
    if (!action) return { ok: false, status: 404, error: "Action not found" };
    const project = this.db.getProject(action.projectId);
    if (!project) return { ok: false, status: 404, error: "Project not found" };
    const kept = action.sessionId ? this.db.getSession(action.sessionId) : null;
    const live = kept && kept.closedAt === null && kept.archivedAt === null && kept.status !== "archived" ? kept : null;
    if (live && (live.status === "running" || live.status === "waiting_approval")) {
      return { ok: false, status: 409, error: "The session is at work" };
    }
    const opened = live ? null : await this.createSession({ projectId: project.id, cwd: project.path, agentType: project.defaultAgent, title: action.title.slice(0, 80) });
    const session = live ?? opened!.session;

    // The card is stamped and placed before the order goes: the turn that ends must be this one.
    const moved = placeAction(this.db.listProjectActions(project.id), actionId, "doing", null, new Date(this.now()).toISOString()).map((item) =>
      item.id === actionId ? { ...item, sessionId: session.id } : item,
    );
    this.db.saveProjectActions(moved);
    try {
      this.sendMessageToSession(session.id, actionOrder(action));
    } catch (error) {
      this.db.saveProjectActions([action]);
      return { ok: false, status: 409, error: error instanceof Error ? error.message : String(error) };
    }
    const launched = this.db.getProjectAction(actionId)!;
    this.actionEvent(launched);
    return { ok: true, action: launched, session };
  }
```

Add to the imports of `orchestrator.ts`: `ACTION_STATUSES, ACTIONS_DONE_SHOWN, WORK_STAGES, actionOrder, alignActions, placeAction` and the types `ActionStatus, ProjectAction, ProjectActionsView, WorkStage` (`@thinnytt/shared`).

- [ ] **Step 4: The counts in the journal**

In `packages/daemon/src/project-journal.ts`: the input of `buildProjectJournal` (line 364) gains `actions?: ActionCounts`, copied to the journal it returns; `readProjectJournal` (line 490) gains in its input:

```ts
  /** How many actions the project holds in each column. */
  actions?: () => ActionCounts;
```

and passes `actions: input.actions?.()` to `buildProjectJournal`.

In `packages/daemon/src/orchestrator.ts`, `journalOf` (near line 459) adds to the call of `readProjectJournal`:

```ts
      actions: () => countActions(this.db.listProjectActions(project.id)),
```

(`countActions` and the type `ActionCounts` added to the import of `@thinnytt/shared`.)

- [ ] **Step 5: Run the tests**

Run: `bun test ./packages/daemon/tests/project-actions.test.ts ./packages/daemon/tests/project-journal.test.ts`
Expected: PASS (3 new, the former ones untouched: `actions` is optional on the journal). If the test of the journal has another name, run the one that covers `buildProjectJournal`.
Run: `bun run typecheck`
Expected: clean.

As written (2026-12-17), after the review of the task; the tree is the truth:

- `moveAction` stamps with a private `moveStamp(action)` instead of `now`. The third test above failed as written: the turn that ends and the hand move fell in the same millisecond, `nextActionStatus` compares with `>=`, so the rest of the session read as "since the move" and the card bounced back to review. The stamp is `now`, or the rest of the session (`statusSince`, else `lastActivityAt`) plus one millisecond when the clock gives the same one. `launchAction` keeps the plain stamp: there the turn that ends after the stamp must carry the card.
- `updateAction` writes `patch.branch?.trim() || null` (the line above does not typecheck: `branch` may be null). The stage is trimmed before it is checked, and an empty stage is none (`null`), in `updateAction` as in `createAction`.
- The alignment is a private `alignedActions(projectId)`: the list, the alignment, the cards written back, and the list as stored when the project holds none. `actionsOf` uses it, and `journalOf` counts `countActions(this.alignedActions(project.id))`, so a card whose session just ended is not counted in its former column. No event on an alignment.
- `launchAction` guards and restores more than above. A second launch of the same action while one is in flight answers 409 "Already launching" (a set `launching`, filled before the first `await` and emptied in a `finally`): the start of an agent runs past its first `await`, and a second click would open a second session with a second order. The whole list is kept before the move (`before`) and restored when the order does not leave: the move renumbers two columns, and restoring one card left two cards at the same position. The session the launch opened itself is closed behind a failure; a reused session never is.
- The type `ActionCounts` is not imported in `orchestrator.ts`: it is never named there.
- `packages/daemon/tests/project-actions.test.ts` holds seven tests: the three above, then the edition of an action, the rollback of a send that fails, two launches at once, and the cut of the 30 done.

---

### Task 4: The routes, and what a phone may do

**Files:**
- Modify: `packages/daemon/src/server.ts` (after the routes of the branches), `packages/daemon/tests/remote-access.test.ts`
- Test: `packages/daemon/tests/project-actions-routes.test.ts` (create)

**Interfaces:**
- Produces: `GET|POST /api/projects/:id/actions`, `PATCH|DELETE /api/actions/:id`, `POST /api/actions/:id/move`, `POST /api/actions/:id/launch`.

- [ ] **Step 1: Write the failing test**

Create `packages/daemon/tests/project-actions-routes.test.ts`:

```ts
import { afterEach, describe, expect, test } from "bun:test";
import type { ProjectAction, ProjectActionsView, SessionRecord } from "@thinnytt/shared";
import { startQuietServer, type QuietServer } from "./support/quietServer";

describe("the routes of the actions", () => {
  let server: QuietServer | null = null;
  afterEach(async () => {
    await server?.stop();
    server = null;
  });

  const make = async (title: string, stage?: "tests"): Promise<{ recordId: string; action: ProjectAction }> => {
    server = await startQuietServer();
    const { record } = server.project("delta");
    const res = await server.call("POST", `/api/projects/${record.id}/actions`, { title, details: "Two columns", stage });
    expect(res.status).toBe(200);
    return { recordId: record.id, action: (await res.json()).action };
  };

  test("creates, reads, changes, moves and deletes an action", async () => {
    const { recordId, action } = await make("Add a tab", "tests");
    expect(action).toMatchObject({ status: "todo", position: 0, stage: "tests" });

    const listed = (await (await server!.call("GET", `/api/projects/${recordId}/actions`)).json()) as ProjectActionsView;
    expect(listed.actions.map((item) => item.id)).toEqual([action.id]);
    expect(listed.doneMore).toBe(0);

    const changed = (await (await server!.call("PATCH", `/api/actions/${action.id}`, { title: "Add two tabs" })).json()) as { action: ProjectAction };
    expect(changed.action.title).toBe("Add two tabs");
    expect((await server!.call("PATCH", `/api/actions/${action.id}`, { title: " " })).status).toBe(400);
    expect((await server!.call("PATCH", "/api/actions/no-such-action", { title: "x" })).status).toBe(404);

    const moved = (await (await server!.call("POST", `/api/actions/${action.id}/move`, { status: "review" })).json()) as ProjectActionsView;
    expect(moved.actions[0]?.status).toBe("review");
    expect((await server!.call("POST", `/api/actions/${action.id}/move`, { status: "nope" })).status).toBe(400);

    expect((await server!.call("DELETE", `/api/actions/${action.id}`)).status).toBe(200);
    expect((await server!.call("DELETE", `/api/actions/${action.id}`)).status).toBe(404);
    expect((await server!.call("POST", "/api/projects/no-such-project/actions", { title: "x" })).status).toBe(404);
    expect((await server!.call("POST", `/api/projects/${recordId}/actions`, { title: " " })).status).toBe(400);
  });

  test("launches an action in a session of its project", async () => {
    const { action } = await make("Write the doc");
    const res = await server!.call("POST", `/api/actions/${action.id}/launch`);
    expect(res.status).toBe(200);
    const launched = (await res.json()) as { action: ProjectAction; session: SessionRecord };
    expect(launched.action).toMatchObject({ status: "doing", sessionId: launched.session.id });
    // The action carries no stage here: its order is its title.
    expect(server!.adapters.claude?.turns[0]?.prompt).toBe("Write the doc");
    expect((await server!.call("POST", "/api/actions/no-such-action/launch")).status).toBe(404);
  });

  test("answers the journal with its counts", async () => {
    const { recordId } = await make("Count me");
    const path = JOURNAL_PATH(recordId);
    const { journal } = (await (await server!.call("GET", path)).json()) as { journal: { actions?: { todo: number; doing: number; review: number; done: number } } };
    expect(journal.actions).toEqual({ todo: 1, doing: 0, review: 0, done: 0 });
  });
});
```

`JOURNAL_PATH` is the path the console reads today: read it in `api.getProjectJournal` (`packages/ui/src/api.ts:525`) and write it as a constant at the top of the file:

```ts
const JOURNAL_PATH = (id: string) => `/api/projects/${id}/journal`;
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test ./packages/daemon/tests/project-actions-routes.test.ts`
Expected: FAIL (404 on every route).

- [ ] **Step 3: The routes**

In `packages/daemon/src/server.ts`, after the block of `branchDeleteMatch` (plan 1), and before any route with a broader pattern:

```ts
  // The actions of a project: listed (aligned on their sessions first), or created
  const projectActionsMatch = pathname.match(/^\/api\/projects\/([^/]+)\/actions$/);
  if (projectActionsMatch && (method === "GET" || method === "POST")) {
    const id = decodeURIComponent(projectActionsMatch[1]!);
    if (method === "GET") {
      const view = await orchestrator.actionsOf(id);
      if (!view) {
        return jsonResponse(req, { error: "Project not found" }, 404);
      }
      return jsonResponse(req, view);
    }
    const body = await parseJsonBody(req);
    const outcome = orchestrator.createAction(id, {
      title: typeof body.title === "string" ? body.title : "",
      details: typeof body.details === "string" ? body.details : undefined,
      stage: typeof body.stage === "string" ? (body.stage as WorkStage) : undefined,
      branch: typeof body.branch === "string" ? body.branch : undefined,
    });
    if (!outcome) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    if (!outcome.ok) {
      return jsonResponse(req, { error: outcome.error }, 400);
    }
    return jsonResponse(req, { action: outcome.action });
  }

  // One action: changed, moved, launched, deleted
  const actionMatch = pathname.match(/^\/api\/actions\/([^/]+)(?:\/(move|launch))?$/);
  if (actionMatch) {
    const id = decodeURIComponent(actionMatch[1]!);
    const part = actionMatch[2];
    if (method === "PATCH" && !part) {
      const body = await parseJsonBody(req);
      const outcome = orchestrator.updateAction(id, {
        title: typeof body.title === "string" ? body.title : undefined,
        details: typeof body.details === "string" ? body.details : undefined,
        stage: typeof body.stage === "string" ? (body.stage as WorkStage) : undefined,
        branch: typeof body.branch === "string" ? body.branch : undefined,
      });
      if (!outcome) {
        return jsonResponse(req, { error: "Action not found" }, 404);
      }
      if (!outcome.ok) {
        return jsonResponse(req, { error: outcome.error }, 400);
      }
      return jsonResponse(req, { action: outcome.action });
    }
    if (method === "POST" && part === "move") {
      const body = await parseJsonBody(req);
      const outcome = await orchestrator.moveAction(id, typeof body.status === "string" ? body.status : "", typeof body.position === "number" ? body.position : null);
      if (!outcome) {
        return jsonResponse(req, { error: "Action not found" }, 404);
      }
      if (!outcome.ok) {
        return jsonResponse(req, { error: outcome.error }, 400);
      }
      return jsonResponse(req, { actions: outcome.view.actions, doneMore: outcome.view.doneMore, sessions: outcome.view.sessions });
    }
    if (method === "POST" && part === "launch") {
      const outcome = await orchestrator.launchAction(id);
      if (!outcome.ok) {
        return jsonResponse(req, { error: outcome.error }, outcome.status);
      }
      return jsonResponse(req, { action: outcome.action, session: outcome.session });
    }
    if (method === "DELETE" && !part) {
      return orchestrator.deleteAction(id) ? jsonResponse(req, { ok: true }) : jsonResponse(req, { error: "Action not found" }, 404);
    }
  }
```

Add `WorkStage` to the import of `@thinnytt/shared` in `server.ts`.

- [ ] **Step 4: A phone writes the actions**

Nothing is refused: `isRemotePathAllowed` blacklists paths and says nothing of these. Prove it in `packages/daemon/tests/remote-access.test.ts`:

```ts
  test("lets a phone write the actions, and nothing else of a project", () => {
    expect(isRemotePathAllowed("POST", "/api/projects/p1/actions")).toBe(true);
    expect(isRemotePathAllowed("POST", "/api/actions/a1/move")).toBe(true);
    expect(isRemotePathAllowed("POST", "/api/actions/a1/launch")).toBe(true);
    expect(isRemotePathAllowed("PATCH", "/api/projects/p1")).toBe(false);
  });
```

The last line holds once plan 1 is applied: the two plans are proven together.

- [ ] **Step 5: Run the tests**

Run: `bun test ./packages/daemon/tests/project-actions-routes.test.ts ./packages/daemon/tests/remote-access.test.ts`
Expected: PASS.
Run: `bun run typecheck`
Expected: clean.

As written (2026-12-17), after the review of the task:

- The helper `make` sends its details only with a stage (`details: stage ? "Two columns" : undefined`). As written above it always sent them, while the second test expects the bare title as the order: `actionOrder` joins the title and the details.
- The four lines that read `stage` and `branch`, in both blocks, pass a JSON `null` as `null` (the field is cleared), a string as it is (refused in 400 by the orchestrator when it is not a stage), and a key left out as `undefined`: `body.stage === null ? null : typeof body.stage === "string" ? (body.stage as WorkStage) : undefined`, and the same for `branch`. As written above, a `null` failed the guard, and the stage and the branch of a card could never be cleared over HTTP.
- `packages/daemon/tests/project-actions-routes.test.ts` holds five tests: the three above, then the 409 of a launch while the session of the action is at work (carried by the route), and the stage and the branch cleared with `null`, with an unknown stage refused in 400.

---

### Task 5: The tools of the assistant

**Files:**
- Modify: `packages/daemon/src/assistant.ts` (`executeTool`, declared near line 1259, and its `list_schedules` case near line 1624; the declarations near line 3265; the prompt where it presents `list_schedules`), `packages/daemon/tests/support/quietServer.ts` (answers `assistant`)
- Test: `packages/daemon/tests/action-tools.test.ts` (create)

**Interfaces:**
- Produces: the tools `list_actions`, `create_action`, `move_action`; `QuietServer.assistant`.

- [ ] **Step 1: Write the failing test**

In `packages/daemon/tests/support/quietServer.ts`: keep the supervisor in a constant, give it to `createDaemonServer`, add `assistant: AssistantSupervisor` to `QuietServer` and to the answer.

Create `packages/daemon/tests/action-tools.test.ts`:

```ts
import { afterEach, describe, expect, test } from "bun:test";
import { startQuietServer, type QuietServer } from "./support/quietServer";

describe("the tools of the actions", () => {
  let server: QuietServer | null = null;
  afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test("creates an action without launching anything, then lists the actions of its project", async () => {
    server = await startQuietServer();
    server.project("delta");
    server.project("omega");
    const created = await server.assistant.executeTool("create_action", { project: "Delta", title: "Add a tab", details: "Two columns", stage: "tests" });
    expect(created.ok).toBe(true);
    expect(server.adapters.claude?.turns).toHaveLength(0);

    const listed = await server.assistant.executeTool("list_actions", { project: "delta" });
    expect(listed.ok).toBe(true);
    const result = listed.result as { counts: { todo: number }; actions: Array<{ title: string; status: string; stage: string | null }> };
    expect(result.counts.todo).toBe(1);
    expect(result.actions).toEqual([{ id: expect.any(String), title: "Add a tab", status: "todo", stage: "tests", branch: null, session: null }]);
  });

  test("refuses what it cannot do, in words", async () => {
    server = await startQuietServer();
    server.project("delta");
    expect((await server.assistant.executeTool("create_action", { project: "delta", title: "  " })).ok).toBe(false);
    expect((await server.assistant.executeTool("create_action", { project: "nowhere", title: "x" })).ok).toBe(false);
    expect((await server.assistant.executeTool("list_actions", {})).ok).toBe(false);
    expect((await server.assistant.executeTool("move_action", { id: "nope", status: "done" })).ok).toBe(false);
  });

  test("moves an action to another column", async () => {
    server = await startQuietServer();
    const { record } = server.project("delta");
    const action = server.db.createProjectAction({ projectId: record.id, title: "Thing" });
    const moved = await server.assistant.executeTool("move_action", { id: action.id, status: "doing" });
    expect(moved.ok).toBe(true);
    expect(server.db.getProjectAction(action.id)?.status).toBe("doing");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test ./packages/daemon/tests/action-tools.test.ts`
Expected: FAIL (`ok` false: "Unknown tool").

- [ ] **Step 3: The tools**

In `packages/daemon/src/assistant.ts`, a private method of the class:

```ts
  /** The project a tool names, by its id or by its name. Null when the name is empty or unknown. */
  private projectNamed(value: unknown): ProjectRecord | null {
    const name = typeof value === "string" ? value.trim() : "";
    if (!name) return null;
    return this.orchestrator.db.listProjects().find((project) => project.id === name || project.name.toLowerCase() === name.toLowerCase()) ?? null;
  }
```

In `executeTool`, after the case `list_schedules` (near line 1631):

```ts
        case "list_actions": {
          const project = this.projectNamed(args.project);
          if (!project) return refused(toolName, "Project required: give its name or its id");
          const view = (await this.orchestrator.actionsOf(project.id)) ?? { actions: [], doneMore: 0, sessions: [] };
          return {
            ok: true,
            result: {
              project: project.name,
              counts: countActions(view.actions),
              actions: view.actions.map((action) => ({ id: action.id, title: action.title, status: action.status, stage: action.stage, branch: action.branch, session: action.sessionId })),
            },
            action: { tool: toolName, ok: true, summary: `${view.actions.length} action(s) in ${project.name}` },
          };
        }

        case "create_action": {
          const project = this.projectNamed(args.project);
          if (!project) return refused(toolName, "Project required: give its name or its id");
          const title = typeof args.title === "string" ? args.title : "";
          if (!title.trim()) return refused(toolName, "Title required");
          const outcome = this.orchestrator.createAction(project.id, {
            title,
            details: typeof args.details === "string" ? args.details : undefined,
            stage: typeof args.stage === "string" ? (args.stage as WorkStage) : undefined,
            branch: typeof args.branch === "string" ? args.branch : undefined,
          });
          if (!outcome || !outcome.ok) return refused(toolName, outcome?.error ?? "Project not found");
          return {
            ok: true,
            result: { id: outcome.action.id, title: outcome.action.title, status: outcome.action.status },
            action: { tool: toolName, ok: true, summary: `action created: ${outcome.action.title}` },
          };
        }

        case "move_action": {
          const id = typeof args.id === "string" ? args.id.trim() : "";
          const status = typeof args.status === "string" ? args.status : "";
          if (!id || !status) return refused(toolName, "Action id and status required");
          const outcome = await this.orchestrator.moveAction(id, status, null);
          if (!outcome) return refused(toolName, "Action not found");
          if (!outcome.ok) return refused(toolName, outcome.error);
          const moved = outcome.view.actions.find((item) => item.id === id);
          return {
            ok: true,
            result: { id, status: moved?.status ?? status },
            action: { tool: toolName, ok: true, summary: `action moved to ${moved?.status ?? status}` },
          };
        }
```

`refused(toolName, reason)` is the helper of the file (`assistant.ts:156`). Among the declarations of the tools, after `list_schedules` (near line 3268):

```ts
      {
        name: "list_actions",
        description: "List the actions of a project: id, title, status (todo, doing, review, done), stage, branch and session.",
        input_schema: {
          type: "object",
          properties: { project: { type: "string", description: "Name or id of the project" } },
          required: ["project"],
        },
      },
      {
        name: "create_action",
        description: "Create an action to do later in a project. Nothing is launched: the owner launches it from the board.",
        input_schema: {
          type: "object",
          properties: {
            project: { type: "string", description: "Name or id of the project" },
            title: { type: "string" },
            details: { type: "string" },
            stage: { type: "string", enum: ["plan", "implementation", "tests", "review", "docs"] },
            branch: { type: "string" },
          },
          required: ["project", "title"],
        },
      },
      {
        name: "move_action",
        description: "Move an action of a project to another column.",
        input_schema: {
          type: "object",
          properties: { id: { type: "string" }, status: { type: "string", enum: ["todo", "doing", "review", "done"] } },
          required: ["id", "status"],
        },
      },
```

Add to the imports of `assistant.ts`: `countActions` and the types `ProjectRecord, WorkStage` (`@thinnytt/shared`). In the prompt of the assistant, where it presents the scheduled tasks (grep `list_schedules` in the text of the prompt), add one sentence: in French, « Tu tiens aussi le tableau des actions d'un projet : `list_actions`, `create_action`, `move_action`. Une action se crée sans rien lancer. », and its English twin where the prompt has one.

- [ ] **Step 4: Run the tests**

Run: `bun test ./packages/daemon/tests/action-tools.test.ts ./packages/daemon/tests/schedule-tools.test.ts`
Expected: PASS.
Run: `bun run typecheck`
Expected: clean.

As written (2026-12-17), after the review of the task:

- The sentence of the prompt is in English only, as a static section of `buildSystemPrompt` before its moving parts: the prompt of the assistant is one English text with one dynamic line for the language of the reply, and no text of `assistant.ts` presents the scheduled tasks. The sentence: "You also hold the board of the actions of a project: list_actions, create_action, move_action. An action is created without launching anything."
- A project named but unknown is refused with the words `projectForSchedule` already writes (the name received, the known projects), by a private `projectError`; a name absent keeps "Project required: give its name or its id". The result of `list_actions` carries `doneMore`.
- The guard of the loop (`packages/daemon/src/tool-loop-guard.ts`): `list_actions` is one of the reading tools (`READING_TOOLS`), and `create_action` is one of the order tools at 1 (`ORDER_TOOLS`), like `create_schedule`: the same card created twice in one message is a model gone in circles. `move_action` keeps the cap by default.
- In the test, the annotation of `result` in the first test is widened (`id`, `branch` and `session` optional: the annotation above does not typecheck), and the second test asserts the words of the four refusals. `tool-loop-guard.test.ts` holds the lines of the guard.

---

### Task 6: The board and its cards

**Files:**
- Create: `packages/ui/src/actionsBoard.ts`, `packages/ui/src/components/report/ActionsBoard.tsx`, `ActionsTab.tsx`
- Modify: `packages/ui/src/api.ts`, `i18n.ts`, `console.css`
- Test: `packages/ui/tests/actions-board.test.tsx` (create)

**Interfaces:**
- Consumes: `ProjectActionsView`, `ACTION_STATUSES`, `WorkStage` (shared).
- Produces: `columnOf(actions, status)`, `readDraggedAction(event)`, `DRAG_TYPE`; `api.getProjectActions`, `createProjectAction`, `updateAction`, `moveAction`, `launchAction`, `deleteAction`; `ActionsBoard`, `ActionEditor`, `ActionsTab` (`project`, `refreshKey`, `onSelectSession`).

- [ ] **Step 1: Write the failing tests**

Create `packages/ui/tests/actions-board.test.tsx`:

```tsx
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ProjectAction, ProjectActionsView } from "@thinnytt/shared";
import { LangProvider } from "../src/i18n";
import { ActionsBoard } from "../src/components/report/ActionsBoard";
import { columnOf, dropMove, readDraggedAction } from "../src/actionsBoard";

const action = (id: string, status: ProjectAction["status"], position: number, extra: Partial<ProjectAction> = {}): ProjectAction => ({
  id, projectId: "p", title: `Title ${id}`, details: "", status, stage: null, branch: null, sessionId: null, position,
  createdAt: "2026-12-16T10:00:00.000Z", updatedAt: "2026-12-16T10:00:00.000Z", doneAt: null, ...extra,
});

describe("the move a drop computes", () => {
  const board = [action("a", "todo", 0), action("b", "todo", 1), action("c", "doing", 0)];

  test("is the end of a column when the card is dropped on the column, and a place when it is dropped on a card", () => {
    expect(dropMove("c", board, { status: "todo", position: null })).toEqual({ status: "todo", position: 2 });
    expect(dropMove("c", board, { status: "todo", position: 1 })).toEqual({ status: "todo", position: 1 });
    expect(dropMove("a", board, { status: "todo", position: 0 })).toEqual({ status: "todo", position: 0 });
    expect(columnOf(board, "todo").map((item) => item.id)).toEqual(["a", "b"]);
  });

  test("reads the id of the card dragged, and nothing from another drag", () => {
    expect(readDraggedAction({ dataTransfer: { types: ["application/x-thinny-action"], getData: () => "a" } })).toBe("a");
    expect(readDraggedAction({ dataTransfer: { types: ["text/plain"], getData: () => "a" } })).toBeNull();
  });
});

describe("the board, drawn", () => {
  const view: ProjectActionsView = {
    actions: [
      action("a", "todo", 0, { details: "Two columns of cards" }),
      action("b", "review", 0, { sessionId: "s1", stage: "tests", branch: "feat/tab" }),
      action("c", "done", 0, { doneAt: "2026-12-16T10:00:00.000Z" }),
    ],
    doneMore: 4,
    sessions: [{ id: "s1", status: "idle", lastActivityAt: "2026-12-16T10:00:00.000Z" }],
  };
  const noop = () => undefined;
  const render = (lang: "fr" | "en", list: boolean) =>
    renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang },
        createElement(ActionsBoard, { view, list, busyId: null, onDrop: noop, onLaunch: noop, onOpen: noop, onEdit: noop, onDelete: noop }),
      ),
    ).replaceAll("&#x27;", "'");

  test("draws four columns, a card by action, and says what done holds beyond", () => {
    const html = render("fr", false);
    for (const name of ["À faire", "En cours", "En revue", "Fait"]) expect(html).toContain(name);
    expect(html.match(/class="kcard"/g)?.length).toBe(3);
    expect(html).toContain("Title a");
    expect(html).toContain("feat/tab");
    expect(html.match(/Marquer fait/g)?.length).toBe(1);
    expect(html.match(/Supprimer/g)?.length).toBe(3);
    expect(html).toContain("et 4 autre(s) faite(s)");
  });

  test("draws the same actions in one table when asked", () => {
    const html = render("en", true);
    expect(html).toContain("<table");
    expect(html).toContain("Title b");
    expect(html).toContain("In review");
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `bun test ./packages/ui/tests/actions-board.test.tsx`
Expected: FAIL (cannot find the modules).

- [ ] **Step 3: The pure part and the client**

Create `packages/ui/src/actionsBoard.ts`:

```ts
import type { ActionStatus, ProjectAction } from "@thinnytt/shared";

/** A card dropped on a column (no place), or on a card (before it). */
export interface DropTarget {
  status: ActionStatus;
  position: number | null;
}

/** The move a drop computes: the column, and the place it takes among the cards that stay. */
export function dropMove(movedId: string, actions: readonly ProjectAction[], target: DropTarget): { status: ActionStatus; position: number } {
  const others = actions.filter((action) => action.id !== movedId && action.status === target.status).sort((a, b) => a.position - b.position);
  if (target.position === null) return { status: target.status, position: others.length };
  const index = others.findIndex((action) => action.position >= target.position);
  return { status: target.status, position: index < 0 ? others.length : index };
}

/** The actions of one column, by place. */
export function columnOf(actions: readonly ProjectAction[], status: ActionStatus): ProjectAction[] {
  return actions.filter((action) => action.status === status).sort((a, b) => a.position - b.position);
}

/** The type of the data a card carries while it is dragged. */
export const DRAG_TYPE = "application/x-thinny-action";

/** The id of the card dragged, or null when the drag is not one of the board. */
export function readDraggedAction(event: { dataTransfer: { types: readonly string[]; getData(type: string): string } }): string | null {
  if (!event.dataTransfer.types.includes(DRAG_TYPE)) return null;
  return event.dataTransfer.getData(DRAG_TYPE) || null;
}
```

In `packages/ui/src/api.ts`, after `updateProject` (plan 1), with `ActionStatus, ProjectAction, ProjectActionsView, SessionRecord, WorkStage` added to the import of `@thinnytt/shared`:

```ts
  /** The actions of one project, each aligned on its session by the daemon. */
  async getProjectActions(id: string): Promise<ProjectActionsView> {
    return requestJson<ProjectActionsView>(`/api/projects/${encodeURIComponent(id)}/actions`);
  },

  async createProjectAction(
    id: string,
    input: { title: string; details?: string; stage?: WorkStage | null; branch?: string | null },
  ): Promise<{ action: ProjectAction }> {
    return requestJson<{ action: ProjectAction }>(`/api/projects/${encodeURIComponent(id)}/actions`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  async updateAction(
    actionId: string,
    patch: { title?: string; details?: string; stage?: WorkStage | null; branch?: string | null },
  ): Promise<{ action: ProjectAction }> {
    return requestJson<{ action: ProjectAction }>(`/api/actions/${encodeURIComponent(actionId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  /** Moves a card: its column, and its place in it (`null`: the end). Answers the actions as they are now. */
  async moveAction(actionId: string, status: ActionStatus, position: number | null): Promise<ProjectActionsView> {
    return requestJson<ProjectActionsView>(`/api/actions/${encodeURIComponent(actionId)}/move`, {
      method: "POST",
      body: JSON.stringify({ status, position }),
    });
  },

  /** Launches an action: its session is reused or opened, and its order is sent. */
  async launchAction(actionId: string): Promise<{ action: ProjectAction; session: SessionRecord }> {
    return requestJson<{ action: ProjectAction; session: SessionRecord }>(`/api/actions/${encodeURIComponent(actionId)}/launch`, {
      method: "POST",
    });
  },

  async deleteAction(actionId: string): Promise<{ ok: true }> {
    return requestJson<{ ok: true }>(`/api/actions/${encodeURIComponent(actionId)}`, { method: "DELETE" });
  },
```

- [ ] **Step 4: The board**

Create `packages/ui/src/components/report/ActionsBoard.tsx`:

```tsx
import React, { useState } from "react";
import { ACTION_STATUSES, type ActionStatus, type ProjectAction, type ProjectActionsView, type WorkStage } from "@thinnytt/shared";
import { labelColon, useLang, useT } from "../../i18n";
import { formatRelativeTime } from "../../projectUtils";
import { DRAG_TYPE, columnOf, readDraggedAction, type DropTarget } from "../../actionsBoard";
import { ConsoleSelect, type ConsoleSelectOption } from "../ConsoleSelect";

const COLUMN_KEYS = {
  todo: "actionsColumnTodo",
  doing: "actionsColumnDoing",
  review: "actionsColumnReview",
  done: "actionsColumnDone",
} as const;
const STAGE_KEYS = {
  plan: "stagePlan",
  implementation: "stageImplementation",
  tests: "stageTests",
  review: "stageReview",
  docs: "stageDocs",
} as const;
/** The marks of a session, as the journal draws them (`ProjectJournal.tsx`); any other state wears `dot-idle`. */
const DOT: Record<string, string> = { running: "dot-running", waiting_approval: "dot-waiting", error: "dot-error", completed: "dot-completed" };
const dotOf = (status: string): string => DOT[status] ?? "dot-idle";

export interface ActionEditorProps {
  action: Pick<ProjectAction, "title" | "details" | "stage" | "branch">;
  busy: boolean;
  onSave: (patch: { title: string; details: string; stage: WorkStage | null; branch: string | null }) => void;
  onCancel: () => void;
}

/** What an action is: its title, its details, its stage, its branch. */
export const ActionEditor: React.FC<ActionEditorProps> = ({ action, busy, onSave, onCancel }) => {
  const t = useT();
  const [title, setTitle] = useState(action.title);
  const [details, setDetails] = useState(action.details);
  const [stage, setStage] = useState<string>(action.stage ?? "");
  const [branch, setBranch] = useState(action.branch ?? "");
  const stages: ConsoleSelectOption[] = [
    { value: "", label: t("actionNoStage") },
    ...(Object.keys(STAGE_KEYS) as WorkStage[]).map((id) => ({ value: id, label: t(STAGE_KEYS[id]) })),
  ];
  return (
    <form
      className="kedit"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && title.trim()) onSave({ title: title.trim(), details, stage: stage ? (stage as WorkStage) : null, branch: branch.trim() || null });
      }}
    >
      <label className="brs-field">
        <span>{t("actionTitleLabel")}</span>
        <input className="report-search" value={title} disabled={busy} onChange={(event) => setTitle(event.target.value)} />
      </label>
      <label className="brs-field">
        <span>{t("actionDetailsLabel")}</span>
        <textarea value={details} disabled={busy} rows={3} onChange={(event) => setDetails(event.target.value)} />
      </label>
      <label className="brs-field">
        <span>{t("actionStageLabel")}</span>
        <ConsoleSelect value={stage} options={stages} disabled={busy} ariaLabel={t("actionStageLabel")} onChange={setStage} />
      </label>
      <label className="brs-field">
        <span>{t("actionBranchLabel")}</span>
        <input className="report-search" value={branch} disabled={busy} onChange={(event) => setBranch(event.target.value)} />
      </label>
      <div className="kcard-actions">
        <button type="submit" className="btn btn-sm" disabled={busy || !title.trim()}>
          {t("actionSave")}
        </button>
        <button type="button" className="mini-btn" disabled={busy} onClick={onCancel}>
          {t("actionCancel")}
        </button>
      </div>
    </form>
  );
};

export interface ActionsBoardProps {
  view: ProjectActionsView;
  /** True draws the list instead of the board. */
  list: boolean;
  /** The id of the action a write is about: its buttons wait. */
  busyId: string | null;
  onDrop: (actionId: string, target: DropTarget) => void;
  onLaunch: (action: ProjectAction) => void;
  onOpen: (sessionId: string) => void;
  onEdit: (action: ProjectAction) => void;
  onDelete: (action: ProjectAction) => void;
}

/** The actions of a project: four columns of cards, or one table. */
export const ActionsBoard: React.FC<ActionsBoardProps> = ({ view, list, busyId, onDrop, onLaunch, onOpen, onEdit, onDelete }) => {
  const t = useT();
  const lang = useLang();
  const nowMs = Date.now();
  const [dragging, setDragging] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const sessionOf = new Map(view.sessions.map((session) => [session.id, session]));
  const idle = busyId === null;

  const moveMenu = (action: ProjectAction) => (
    <details className="kmenu">
      <summary>{t("actionMore")}</summary>
      <div className="kmenu-panel">
        {ACTION_STATUSES.filter((status) => status !== action.status).map((status) => (
          <button key={status} type="button" className="mini-btn" disabled={!idle} onClick={() => onDrop(action.id, { status, position: null })}>
            {t("actionMoveTo")}
            {labelColon(lang)}
            {t(COLUMN_KEYS[status])}
          </button>
        ))}
        {action.status === "review" ? (
          <button type="button" className="mini-btn" disabled={!idle} onClick={() => onDrop(action.id, { status: "done", position: null })}>
            {t("actionMarkDone")}
          </button>
        ) : null}
        <button
          type="button"
          className={`mini-btn${confirm === action.id ? " btn-danger" : ""}`}
          disabled={!idle}
          onClick={() => (confirm === action.id ? onDelete(action) : setConfirm(action.id))}
        >
          {confirm === action.id ? t("actionConfirmDelete") : t("actionDelete")}
        </button>
      </div>
    </details>
  );

  const buttons = (action: ProjectAction) => (
    <div className="kcard-actions">
      <button type="button" className="mini-btn" disabled={!idle} onClick={() => onLaunch(action)}>
        {t("actionLaunch")}
      </button>
      {action.sessionId ? (
        <button type="button" className="mini-btn" disabled={!idle} onClick={() => onOpen(action.sessionId!)}>
          {t("actionOpen")}
        </button>
      ) : null}
      <button type="button" className="mini-btn" disabled={!idle} onClick={() => onEdit(action)}>
        {t("actionEdit")}
      </button>
      {moveMenu(action)}
    </div>
  );

  const meta = (action: ProjectAction) => {
    const session = action.sessionId ? sessionOf.get(action.sessionId) : undefined;
    return (
      <div className="kcard-meta">
        {action.stage ? <span className="kchip">{t(STAGE_KEYS[action.stage])}</span> : null}
        {action.branch ? <span className="kchip">{action.branch}</span> : null}
        {session ? (
          <>
            <span className={dotOf(session.status)} aria-hidden="true" />
            <span>{formatRelativeTime(session.lastActivityAt, lang, nowMs)}</span>
          </>
        ) : null}
      </div>
    );
  };

  if (list) {
    return (
      <table className="table">
        <thead>
          <tr>
            <th>{t("actionsColumnLabel")}</th>
            <th>{t("actionTitleLabel")}</th>
            <th>{t("actionStageLabel")}</th>
            <th>{t("actionBranchLabel")}</th>
            <th>{t("actionsHead")}</th>
          </tr>
        </thead>
        <tbody>
          {view.actions.map((action) => (
            <tr key={action.id}>
              <td>{t(COLUMN_KEYS[action.status])}</td>
              <td>{action.title}</td>
              <td>{action.stage ? t(STAGE_KEYS[action.stage]) : ""}</td>
              <td className="report-mono">{action.branch ?? ""}</td>
              <td>{buttons(action)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }

  return (
    <div className="kban-board">
      {ACTION_STATUSES.map((status) => {
        const column = columnOf(view.actions, status);
        const over = dragging !== null;
        return (
          <section
            key={status}
            className={`kcol${over ? " is-over" : ""}`}
            aria-labelledby={`kcol-${status}`}
            onDragOver={(event) => {
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
            }}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(null);
              const id = readDraggedAction(event);
              if (id) onDrop(id, { status, position: null });
            }}
          >
            <h2 id={`kcol-${status}`} className="kcol-head">
              {t(COLUMN_KEYS[status])}
              <span className="report-count">{column.length + (status === "done" ? view.doneMore : 0)}</span>
            </h2>
            {column.length === 0 ? <p className="journal-empty">{t("actionsEmpty")}</p> : null}
            <ul className="kcol-list">
              {column.map((action) => (
                <li
                  key={action.id}
                  className={`kcard${dragging === action.id ? " is-dragging" : ""}`}
                  draggable={idle}
                  onDragStart={(event) => {
                    event.dataTransfer.setData(DRAG_TYPE, action.id);
                    event.dataTransfer.effectAllowed = "move";
                    setDragging(action.id);
                  }}
                  onDragEnd={() => setDragging(null)}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    // On a card: before it. The column hears nothing of this drop.
                    event.preventDefault();
                    event.stopPropagation();
                    setDragging(null);
                    const id = readDraggedAction(event);
                    if (id) onDrop(id, { status, position: action.position });
                  }}
                >
                  <div className="kcard-title">{action.title}</div>
                  {action.details ? <div className="kcard-details">{action.details}</div> : null}
                  {meta(action)}
                  {buttons(action)}
                </li>
              ))}
            </ul>
            {status === "done" && view.doneMore > 0 ? <p className="journal-empty">{t("actionsMoreDone", { n: view.doneMore })}</p> : null}
          </section>
        );
      })}
    </div>
  );
};
```

The three cards carry "Supprimer" (the menu of each), and the card in review alone carries "Marquer fait". The marks `dot-running`, `dot-waiting`, `dot-error`, `dot-completed` and `dot-idle` are those the journal gives (`ProjectJournal.tsx`), and all five exist in `console.css` today: the board adds no class.

Create `packages/ui/src/components/report/ActionsTab.tsx`:

```tsx
import React, { useCallback, useState } from "react";
import type { ProjectAction, ProjectRecord, WorkStage } from "@thinnytt/shared";
import { api } from "../../api";
import { useT } from "../../i18n";
import { useProjectRead } from "../../useProjectRead";
import { ActionsBoard, ActionEditor } from "./ActionsBoard";
import type { DropTarget } from "../../actionsBoard";

/** The tab Actions: a line to create, the board or the list, and the editor of one action. */
export const ActionsTab: React.FC<{ project: ProjectRecord; refreshKey: number; onSelectSession: (sessionId: string) => void }> = ({
  project,
  refreshKey,
  onSelectSession,
}) => {
  const t = useT();
  const read = useCallback((id: string) => api.getProjectActions(id), []);
  const { data, error, again } = useProjectRead(project.id, refreshKey, read);
  const [list, setList] = useState(false);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [editing, setEditing] = useState<ProjectAction | null>(null);

  const write = async (run: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setFailure(null);
    try {
      await run();
    } catch (err) {
      setFailure(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  };

  const drop = (actionId: string, target: DropTarget) =>
    void write(async () => {
      await api.moveAction(actionId, target.status, target.position);
      again();
    });

  return (
    <div className="kban">
      <form
        className="kban-add"
        onSubmit={(event) => {
          event.preventDefault();
          const name = title.trim();
          if (!name) return;
          void write(async () => {
            await api.createProjectAction(project.id, { title: name });
            setTitle("");
            again();
          });
        }}
      >
        <input className="report-search" value={title} placeholder={t("actionsAddPlaceholder")} aria-label={t("actionTitleLabel")} onChange={(event) => setTitle(event.target.value)} />
        <button type="submit" className="btn btn-sm" disabled={busy || !title.trim()}>
          {t("actionsAdd")}
        </button>
        <div className="seg" role="group" aria-label={t("actionsViewLabel")}>
          <button type="button" className={`seg-btn${!list ? " is-on" : ""}`} aria-pressed={!list} onClick={() => setList(false)}>
            {t("actionsBoardView")}
          </button>
          <button type="button" className={`seg-btn${list ? " is-on" : ""}`} aria-pressed={list} onClick={() => setList(true)}>
            {t("actionsListView")}
          </button>
        </div>
      </form>
      {failure ? <p className="journal-empty t-error">{failure}</p> : null}
      {error ? (
        <div className="strips-empty">
          <strong>{t("actionsUnavailable")}</strong>
          <span>{error}</span>
        </div>
      ) : null}
      {editing ? (
        <section className="journal-section" aria-labelledby="kedit">
          <h2 id="kedit" className="journal-head">{t("actionEdit")}</h2>
          <ActionEditor
            action={editing}
            busy={busy}
            onCancel={() => setEditing(null)}
            onSave={(patch: { title: string; details: string; stage: WorkStage | null; branch: string | null }) =>
              void write(async () => {
                await api.updateAction(editing.id, patch);
                setEditing(null);
                again();
              })
            }
          />
        </section>
      ) : null}
      {data ? (
        <ActionsBoard
          view={data}
          list={list}
          busyId={busy ? "all" : null}
          onDrop={drop}
          onLaunch={(action) =>
            void write(async () => {
              const launched = await api.launchAction(action.id);
              again();
              onSelectSession(launched.session.id);
            })
          }
          onOpen={onSelectSession}
          onEdit={setEditing}
          onDelete={(action) =>
            void write(async () => {
              await api.deleteAction(action.id);
              again();
            })
          }
        />
      ) : null}
    </div>
  );
};
```

A launch opens the page of its session: the owner follows the work from there, and the journal keeps the link. While a write runs, every button of the board waits (`busyId` is then `"all"`, never `null`).

- [ ] **Step 5: The strings and the styles**

In `packages/ui/src/i18n.ts` (`dict.fr`, then `dict.en`):

| key | fr | en |
|---|---|---|
| `actionsHead` | Actions | Actions |
| `actionsBoardView` | Tableau | Board |
| `actionsListView` | Liste | List |
| `actionsViewLabel` | Vue des actions | View of the actions |
| `actionsAddPlaceholder` | Une action à faire | An action to do |
| `actionsAdd` | Ajouter | Add |
| `actionsColumnTodo` | À faire | To do |
| `actionsColumnDoing` | En cours | In progress |
| `actionsColumnReview` | En revue | In review |
| `actionsColumnDone` | Fait | Done |
| `actionsColumnLabel` | Colonne | Column |
| `actionsMoreDone` | et {n} autre(s) faite(s) | and {n} more done |
| `actionsEmpty` | Aucune action. | No action. |
| `actionsUnavailable` | Les actions n'ont pas pu être lues. | The actions could not be read. |
| `actionLaunch` | Lancer | Launch |
| `actionOpen` | Ouvrir | Open |
| `actionEdit` | Modifier | Edit |
| `actionDelete` | Supprimer | Delete |
| `actionConfirmDelete` | Confirmer la suppression | Confirm deletion |
| `actionMarkDone` | Marquer fait | Mark done |
| `actionMoveTo` | Déplacer vers | Move to |
| `actionMore` | Plus | More |
| `actionTitleLabel` | Titre | Title |
| `actionDetailsLabel` | Détails | Details |
| `actionStageLabel` | Étape | Stage |
| `actionNoStage` | Aucune | None |
| `actionBranchLabel` | Branche | Branch |
| `actionSave` | Enregistrer | Save |
| `actionCancel` | Annuler | Cancel |
| `stagePlan` | Planification | Planning |
| `stageImplementation` | Implémentation | Implementation |
| `stageTests` | Tests | Tests |
| `stageReview` | Revue | Review |
| `stageDocs` | Documentation | Documentation |
| `journalActionsLine` | Actions : {todo} à faire, {doing} en cours, {review} en revue | Actions: {todo} to do, {doing} in progress, {review} in review |
| `journalActionsOpen` | Ouvrir le tableau | Open the board |

Append to `packages/ui/src/console.css`:

```css
/* ============ The tab Actions: the board and its cards ============ */
.kban { display: flex; flex-direction: column; gap: var(--sp-4); }
.kban-add { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2) var(--sp-4); }
.kban-board { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--sp-4); }
.kcol {
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
  min-height: 96px;
  padding: var(--sp-2);
  border: 1px solid var(--console-line);
  border-radius: var(--radius-lg);
}
.kcol.is-over { background: var(--console-strip); }
.kcol-head { display: flex; align-items: baseline; gap: var(--sp-2); margin: 0; font-size: var(--fs-12); font-weight: 600; color: var(--console-text-muted); }
.kcol-list { list-style: none; margin: 0; padding: 0; }
.kcard {
  padding: var(--sp-2);
  background: var(--console-well);
  border: 1px solid var(--console-line);
  border-radius: var(--radius);
  transition: opacity var(--speed) var(--ease);
}
.kcard + .kcard { margin-top: var(--sp-2); }
.kcard.is-dragging { opacity: 0.5; }
.kcard-title { font-size: var(--fs-14); font-weight: 600; color: var(--console-text); }
.kcard-details {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  font-size: var(--fs-12);
  color: var(--console-text-muted);
}
.kcard-meta { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-1); margin-top: var(--sp-1); font-size: var(--fs-11); color: var(--console-text-faint); }
.kchip { padding: 0 var(--sp-2); font-size: var(--fs-11); line-height: var(--sp-6); color: var(--console-text-muted); background: var(--console-strip); border-radius: var(--radius-pill); }
.kcard-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-1); margin-top: var(--sp-2); }
.kmenu > summary { cursor: pointer; font-size: var(--fs-12); color: var(--console-text-muted); }
.kmenu-panel { display: flex; flex-direction: column; align-items: flex-start; gap: var(--sp-1); margin-top: var(--sp-1); padding: var(--sp-1); border: 1px solid var(--console-line); border-radius: var(--radius); }
.kedit { display: flex; flex-direction: column; gap: var(--sp-2); }
.kedit textarea { min-height: 72px; padding: var(--sp-2); background: var(--console-well); border: 1px solid var(--console-line-strong); border-radius: var(--radius); color: var(--console-text); font: inherit; resize: vertical; }
.journal-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2); margin: 0 0 var(--sp-4); font-size: var(--fs-12); color: var(--console-text-muted); }
@media (max-width: 980px) {
  .kban-board { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 640px) {
  .kban-board { grid-template-columns: minmax(0, 1fr); }
}
```

- [ ] **Step 6: Run the tests**

Run: `bun test ./packages/ui/tests/actions-board.test.tsx ./packages/ui/tests/design-system.test.ts`
Expected: PASS.
Run: `bun run typecheck`
Expected: clean.

As written (2026-12-17), after the review of the task:

- `dropMove` and its three assertions are gone: the board sends the raw target (a column, or a card) and the daemon places the card (`placeAction`, tested in the shared package); a function without a caller was dead weight. `DropTarget` lives in `ActionsBoard.tsx`, its only emitter. `packages/ui/src/actionsBoard.ts` holds `columnOf`, `readDraggedAction` and `DRAG_TYPE`.
- The dot of a session is `dot ${dotOf(status)}`: a bare `dot-*` draws nothing (the shape lives in `.dot`).
- The form of creation returns at once while a write runs, as the editor does: Enter in the field of the title must not send a second card (Safari submits despite a disabled default button).
- The line of a failure carries a translated prefix (`actionsWriteFailed`), as the report tab does.
- The title of a card wraps anywhere (`overflow-wrap`).
- `packages/ui/tests/actions-board.test.tsx` holds four tests (16 expects).

---

### Task 7: The wiring: the tab, the head of the journal, the events

**Files:**
- Modify: `packages/ui/src/components/report/ProjectTabBody.tsx`, `ProjectView.tsx`, `SimpleProjects.tsx`, `packages/ui/src/components/ProjectJournal.tsx`, `packages/ui/src/App.tsx`
- Test: `packages/ui/tests/project-journal-view.test.tsx` (extend)

- [ ] **Step 1: Write the failing test**

In `packages/ui/tests/project-journal-view.test.tsx`, add (with `ProjectJournal` in its imports if it is not there):

```tsx
describe("the head of the journal", () => {
  const journal = {
    projectId: "p", generatedAt: "2026-12-16T10:00:00.000Z", running: [], waiting: [], done: [],
    moreDone: 0, memoryNotes: 0, git: false, actions: { todo: 2, doing: 1, review: 1, done: 4 },
  };
  const draw = (data: typeof journal, handlers: { onOpenActions?: () => void }) =>
    renderToStaticMarkup(createElement(LangProvider, { lang: "fr" }, createElement(ProjectJournal, { journal: data, onSelectSession: () => undefined, ...handlers })));

  test("counts the actions and opens the board on a click", () => {
    const html = draw(journal, { onOpenActions: () => undefined });
    expect(html).toContain("Actions : 2 à faire, 1 en cours, 1 en revue");
    expect(html).toContain("Ouvrir le tableau");
  });

  test("says nothing of the actions without their counts, nor without where to open them", () => {
    const { actions, ...plain } = journal;
    expect(draw(plain, { onOpenActions: () => undefined })).not.toContain("Ouvrir le tableau");
    expect(draw(journal, {})).not.toContain("Ouvrir le tableau");
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `bun test ./packages/ui/tests/project-journal-view.test.tsx`
Expected: FAIL (no line of actions).

- [ ] **Step 3: The head of the journal**

In `packages/ui/src/components/ProjectJournal.tsx`: `ProjectJournalProps` gains

```ts
  /** Opens the tab of the actions. With the counts, the journal says them at its head. */
  onOpenActions?: () => void;
```

the component takes it, and right after the opening `<div className="journal">`, before `{empty ? ...}`:

```tsx
      {journal.actions && onOpenActions ? (
        <p className="journal-actions">
          {t("journalActionsLine", { ...journal.actions })}
          <button type="button" className="mini-btn" onClick={onOpenActions}>
            {t("journalActionsOpen")}
          </button>
        </p>
      ) : null}
```

- [ ] **Step 4: The tab in the body of the project**

In `packages/ui/src/components/report/ProjectTabBody.tsx`:

```tsx
  if (props.tab === "actions") return <ActionsTab key={props.project.id} project={props.project} refreshKey={props.refreshKey} onSelectSession={props.onSelectSession} />;
```

before the line of the journal; `ProjectTabBodyProps` gains `onOpenTab?: (tab: ProjectTab) => void;`; `JournalTab` passes `onOpenActions={onOpenTab ? () => onOpenTab("actions") : undefined}`; `PendingTab` narrows to `"team" | "context"` (its type becomes `Exclude<ProjectTab, "journal" | "report" | "actions" | "sessions">`), and the guard `if (props.tab === "sessions") return null;` written by plan 1 stays above it unchanged (`"sessions"` stays in the `Exclude` so that the comparison keeps its meaning). Import `ActionsTab`.

In `packages/ui/src/components/ProjectView.tsx` and `SimpleProjects.tsx`, `<ProjectTabBody ... />` gains `onOpenTab={chooseTab}` (the function that sets the tab, named as each file names it).

In `packages/ui/src/App.tsx`, in the switch on the events (lines 346 to 405), after `case "project.deleted"`:

```tsx
          case "project_action.updated":
          case "project_action.deleted":
            refreshJournal();
            break;
```

The board is read again by `refreshKey` (the journal is throttled at 3 s, `App.tsx:110`), and at once by `again()` after each of its own writes.

- [ ] **Step 5: Run the tests**

Run: `bun test ./packages/ui/tests`
Expected: PASS.
Run: `bun run typecheck`
Expected: clean.

As written (2026-12-17), after the review of the task:

- In `packages/ui/src/components/SimpleProjects.tsx` the tab is set by a named `setTab` (the `chooseTab` of the text above is the name in `ProjectView.tsx`; the Simple had only an inline function), reused by the bar and by the body, so they cannot diverge.
- In the test file, the block sits at the end and calls `ProjectJournal` through the alias this file already imports (`JournalLists`); its two tests are those above.
- Not proven by a test, left to the rehearsal: the click of the button of the journal opens the tab (the tests render on the server).

---

### Task 8: Everything green, bundle, deployment

**Files:** none created; the tree as the seven tasks left it.

- [ ] **Step 1: Everything green**

Run: `bun run typecheck`
Expected: clean.
Run: `bun run test`
Expected: all green (the slices of plan 1 if the single run dies at the swap limit).
Run: `bun test /Users/anthonybailly/Projects/ThinnyTT/tests/e2e-bundle.test.ts`
Expected: 8 green.

- [ ] **Step 2: Build and rehearse**

The Step 3 of plan 1 (Task 12), with `/tmp/thinny-steering-2` as the folder and `steering2-rehearsal` as the token of the rehearsal, and this proof in place of the grep of the column:

```bash
/usr/bin/grep -a -c -F "CREATE TABLE IF NOT EXISTS project_actions" /tmp/thinny-steering-2/thinny-daemon
```

Expected: 1 or more. On the rehearsal, register ThinnyTT as a project, create two actions (`POST /api/projects/<id>/actions`), move one (`POST /api/actions/<id>/move`, `{ "status": "review" }`), and launch the other: with no agent configured in the fake home, the launch answers 200 and a session in error, or 409; either way `GET /api/projects/<id>/actions` lists the two cards and the journal (`GET /api/projects/<id>/journal`) answers its `actions` counts.

- [ ] **Step 3: Deploy and verify**

The Steps 4 and 5 of plan 1 (Task 12), the backup named `ThinnyTT-before-steering-2-<date>`. In the console: the tab Actions of a project shows its four columns; a card created, moved by its menu, launched, follows its session; the journal says its counts and opens the board; the Simple shows the same tab without Sessions.

- [ ] **Step 4: Tell him**

What was built, what was proven on the rehearsal, the decisions taken in his place for this part (the spec lists them with their reasons), and that nothing is committed.

As written (2026-12-17): the rehearsal registers a throwaway repository (`/tmp/thinny-steering-2/repo`, beside a bare remote), never the real folder of ThinnyTT: registering a folder writes the report of architecture into it, a ruling of plan 1. The proof of step 2 is made through the routes on that project (the two cards, the move, the launch, the counts of the journal), and the board is then checked in a driven browser against the daemon of the rehearsal.

### Task 9: Follow-up of the final review

The final review of the plan approved it with remarks. This task closes the ones worth closing before the deployment: a card written twice on a move inside its column, the line of the journal on a project without an open action, the four columns lit during a drag, a long title in the list, a reading of sessions wider than needed, and two promises no test proved (the events, the counts of the journal aligned).

**Files:**
- Modify: `packages/shared/src/actions.ts`
- Modify: `packages/shared/tests/actions.test.ts`
- Modify: `packages/daemon/src/orchestrator.ts`
- Modify: `packages/daemon/tests/project-actions.test.ts`
- Modify: `packages/ui/src/components/report/ActionsBoard.tsx`
- Modify: `packages/ui/src/components/ProjectJournal.tsx`
- Modify: `packages/ui/src/i18n.ts`
- Modify: `packages/ui/src/console.css`
- Modify: `packages/ui/tests/project-journal-view.test.tsx`
- Modify: `packages/ui/tests/actions-board.test.tsx`
- Modify: `docs/superpowers/specs/2026-12-16-project-steering-design.md`

- [ ] **Step 1: No card twice on a move**

In `placeAction` (`packages/shared/src/actions.ts`), when a card moves inside its own column, the second loop (the column it leaves) walks the cards the first loop already renumbered: the result holds each of them twice, so the daemon writes each row twice and emits its event twice. A card comes out once.

Test first, in `packages/shared/tests/actions.test.ts`, in the describe "the counts and the place of a card" (its `board` is a0, b1, c2 in À faire and d0 in En cours; `now` is beside it):

```ts
  test("gives each card once when one moves inside its column", () => {
    expect(placeAction(board, "a", "todo", 2, now).map((item) => [item.id, item.position])).toEqual([["b", 0], ["c", 1], ["a", 2]]);
    expect(placeAction(board, "c", "todo", 0, now).map((item) => [item.id, item.position])).toEqual([["c", 0], ["a", 1], ["b", 2]]);
  });
```

Run: `bun test ./packages/shared/tests/actions.test.ts`
Expected: the new test fails (five cards on the first call), then passes once the second loop skips a card the first loop already pushed (a set of the ids in `changed`). The order of the result stays as it is: the destination column first, the moved card in its place.

- [ ] **Step 2: The sessions of the project alone**

In `alignedActions` (`packages/daemon/src/orchestrator.ts`), `this.db.listSessions()` reads every session of every project. A launch links a card to a session of its own project only, and no other write changes that link (`updateAction` takes no session): `this.db.listSessions({ projectId })` says the same thing. Change the call; say why in a comment of one line.

Run: `bun test ./packages/daemon/tests/project-actions.test.ts`
Expected: green.

- [ ] **Step 3: The two events, and the counts of the journal**

No test of the three packages says that `project_action.updated` or `project_action.deleted` is ever emitted, nor that the journal counts a card the alignment just moved. Test first, in `packages/daemon/tests/project-actions.test.ts` (the file builds its server with `startQuietServer()`, its projects by a Greek name, and reads the orchestrator as `server.orchestrator`; `onEvent` gives every event of the daemon, so keep the two types of the actions only). The sketch, to make typecheck against `ServerEvent` of `@thinnytt/shared`:

```ts
  test("tells the console of every write: one event a card, none twice, one of its own for a deletion", async () => {
    server = await startQuietServer();
    const { record } = server.project("iota");
    const events: ServerEvent[] = [];
    server.orchestrator.onEvent((event) => events.push(event));
    const ours = () => events.filter((event) => event.type === "project_action.updated" || event.type === "project_action.deleted");
    const first = (server.orchestrator.createAction(record.id, { title: "First" }) as { action: { id: string } }).action;
    const second = (server.orchestrator.createAction(record.id, { title: "Second" }) as { action: { id: string } }).action;
    expect(ours().map((event) => event.type)).toEqual(["project_action.updated", "project_action.updated"]);
    expect(ours()[0]?.payload).toMatchObject({ id: first.id, projectId: record.id, status: "todo", position: 0 });

    events.length = 0;
    server.orchestrator.updateAction(first.id, { branch: "feat/x" });
    expect(ours()).toMatchObject([{ type: "project_action.updated", payload: { id: first.id, branch: "feat/x" } }]);

    // Three cards in the column, the first one moved to the end: three renumbered cards, three events, none twice.
    const third = (server.orchestrator.createAction(record.id, { title: "Third" }) as { action: { id: string } }).action;
    events.length = 0;
    await server.orchestrator.moveAction(first.id, "todo", 2);
    expect(ours().map((event) => (event.payload as { id: string }).id).sort()).toEqual([first.id, second.id, third.id].sort());

    events.length = 0;
    expect(server.orchestrator.deleteAction(third.id)).toBe(true);
    expect(ours()).toEqual([{ type: "project_action.deleted", payload: { id: third.id, projectId: record.id } }]);
    events.length = 0;
    expect(server.orchestrator.deleteAction(third.id)).toBe(false);
    expect(ours()).toEqual([]);
  });

  test("counts in the journal what the alignment moved, before any read of the board", async () => {
    server = await startQuietServer();
    const { record } = server.project("kappa");
    const action = (server.orchestrator.createAction(record.id, { title: "Thing" }) as { action: { id: string } }).action;
    const counts = async () => (await server.orchestrator.journalOf(record.id))?.actions;
    expect(await counts()).toEqual({ todo: 1, doing: 0, review: 0, done: 0 });
    await server.orchestrator.launchAction(action.id);
    // The quiet agent ended its turn at once, without error: the journal counts the card in En revue.
    expect(await counts()).toEqual({ todo: 0, doing: 0, review: 1, done: 0 });
  });
```

Run: `bun test ./packages/daemon/tests/project-actions.test.ts`
Expected: green. If a count differs, read what the journal answers before changing an expected value: the test says what the spec says.

- [ ] **Step 4: The line of the journal only where an action is open**

In `packages/ui/src/components/ProjectJournal.tsx` the line shows whenever `journal.actions` is there, so the fifteen projects of the owner that hold no action would all read "Actions : 0 à faire, 0 en cours, 0 en revue". The spec says the journal gains "the count of open actions": the line shows when one of the three counts it prints is above zero. An empty board is reached by its tab.

Test first, in `packages/ui/tests/project-journal-view.test.tsx`, beside its two tests on the line (they build a `journal` whose `actions` is `{ todo: 2, doing: 1, review: 1, done: 4 }` and draw with `draw(data, handlers)`):

```ts
  test("says nothing of the actions while none is open: an empty board is reached by its tab", () => {
    expect(draw({ ...journal, actions: { todo: 0, doing: 0, review: 0, done: 0 } }, { onOpenActions: () => undefined })).not.toContain("Ouvrir le tableau");
    expect(draw({ ...journal, actions: { todo: 0, doing: 0, review: 0, done: 4 } }, { onOpenActions: () => undefined })).not.toContain("Actions :");
    expect(draw({ ...journal, actions: { todo: 0, doing: 1, review: 0, done: 0 } }, { onOpenActions: () => undefined })).toContain("Actions : 0 à faire, 1 en cours, 0 en revue");
  });
```

Run: `bun test ./packages/ui/tests/project-journal-view.test.tsx`
Expected: the first two expectations fail, then pass with the condition.

- [ ] **Step 5: The column under the pointer alone**

In `packages/ui/src/components/report/ActionsBoard.tsx`, `const over = dragging !== null` lights the four columns (`is-over`) during any drag: the highlight says nothing of where the card will land. A state `over: ActionStatus | null` takes its place:

- the `onDragOver` of a column sets it to that column (the event repeats while the pointer stays: set it only when it differs);
- the `onDragLeave` of the board (`.kban-board`) clears it when the pointer left the board: `event.relatedTarget` is then nothing inside `event.currentTarget` (a dragleave also rises from a child left for another one, which is not a departure);
- `onDrop` of a column and of a card, and the `onDragEnd` of the card, clear it.

`is-over` goes on that column alone; nothing wears it at rest. `dragging` stays, for `is-dragging`. No CSS changes for this step.

Run: `bun run typecheck`, then `bun test ./packages/ui/tests/actions-board.test.tsx` and `bun test ./packages/ui/tests/design-system.test.ts`.
Expected: clean and green.

- [ ] **Step 6: A long title in the list**

In the list (the same file), the cell of the title is bare: a long title stretches the table. The cell takes the class `klist-title`, and `packages/ui/src/console.css` gets one rule in the `k` block, after `.kcard-title`:

```css
.klist-title { overflow-wrap: anywhere; }
```

Run: `bun test ./packages/ui/tests/design-system.test.ts`
Expected: green.

- [ ] **Step 7: One wording**

`packages/ui/src/i18n.ts`, `actionsMoreDone`: "et {n} autre(s) faite(s)" reads like a template. It becomes "et {n} de plus en Fait" in French; the English "and {n} more done" stays. The test that quotes the old words (`packages/ui/tests/actions-board.test.tsx`) quotes the new ones.

- [ ] **Step 8: The spec says what a launch guards**

In `docs/superpowers/specs/2026-12-16-project-steering-design.md`, section Actions:

- after the bullet **Launch**, one bullet:
  "- **Guards of a launch**: a second launch of the same card while one is in flight is refused (409), as a launch while its session is at work. A launch whose order did not leave restores the cards as they were and closes the session it opened itself (a reused session stays). A daemon restarted between the placing of the card and its order leaves a card En cours on a session at rest: the next launch sends the order to that session, and no second session opens."
- the bullet **The journal** ends with: "The line comes only on a project with an open action: an empty board is reached by its tab."

- [ ] **Step 9: Everything green**

Run, one file by path: `bun test ./packages/shared/tests/actions.test.ts`, `bun test ./packages/daemon/tests/project-actions.test.ts`, `bun test ./packages/ui/tests/project-journal-view.test.tsx`, `bun test ./packages/ui/tests/actions-board.test.tsx`, `bun test ./packages/ui/tests/design-system.test.ts`, then `bun run typecheck`.
Expected: all green, clean.

As written (2026-12-17): Step 1 keeps the order of the second loop but guards it: it runs only when the card changes column (`if (moved.status !== status)`), because on a move inside its own column the loop walks the column without the moved card, whose indexes are no longer those of the final arrangement (a card at 0 moved to 1 in a0, b1, c2 would push c to 1 while c stays at 2: the set of ids the step prescribes does not catch it). A second test in `actions.test.ts` pins that case. The test of the events of Step 3 reads the orchestrator through a local constant (the narrowing of `let server` does not cross into a closure), and asserts the length of the events after the edition. The `onDragOver` of a column sets its highlight only during the drag of one of our cards (`dragging !== null`): a file dragged from the Finder lights nothing. The interface suite and the daemon suite were run by the controller in slices, and the plan was deployed with this task.
