# Loops and the tools the agent makes. Implementation plan 6

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A goal of a session ends on the word of a machine, not of the model alone: an optional verifier (a shell command whose exit 0 says the objective is met) and three caps (rounds, dollars, minutes) that stop the loop and say which one stopped it. A scheduled task may carry a goal, and `/loop` names `/goal`. The assistant writes its own tools: a skill saved in the store of ThinnyTT, a savoir-faire appris promoted into a skill, a definition of subagent, and the goal of a session, each at once; and in a session that ThinnyTT launches in Claude Code, the server MCP of the daemon gains `thinny_save_skill`, `thinny_save_subagent` and `thinny_install_skill`, which write in the store of ThinnyTT alone, the install asking first.

**Architecture:** The columns of `session_goals` (`verify_command`, `max_cost_usd`, `max_minutes`, `started_at`) are additive, and three settings hold the defaults of the caps. The round of a goal becomes one async continuation (`continueGoal`) that checks the caps, runs the verifier in the folder of the session through a guarded runner of its own (the guards of `computer_run_command`, two minutes at most), and only then opens the round; a cap reached blocks the goal, writes a note that names it, and nothing is launched again on its own. A scheduled task carries `goal_json`, applied to the session it runs in with a fresh window at each run. A new small file `skill-writer.ts` writes `~/.thinnytt/skills/<name>/SKILL.md`, which joins the base through the source `user` plan 4 planted. The thinny tools travel the socket the Computer Use tools already travel, and land in one dispatcher of the assistant.

**Division with plan 5, fixed by the controller:** plan 5 owns everything about hooks and commands (their tables, their runner with its caps, the depth a session launched by a hook carries, the tools `create_hook`, `create_command` and their lists and deletions, `thinny_save_command`). Plan 6 owns the goals, the schedules that carry a goal, and the tools of this plan. A round of a goal is not a fire of a hook: it is launched by the loop of the session under its three ceilings, and nothing in this plan reads nor writes the tables of the hooks. The file `goal-verifier.ts` is this plan's own guarded runner and shares no code with the runner of the hooks; both follow the same guards (one line, clamped time, capped output), and keeping them in step is the price of the split.

**Tech Stack:** Bun 1.3, TypeScript, `bun:sqlite`, `node:fs` (writes limited to `~/.thinnytt/skills/`), `Bun.spawn` in one small file alone (`goal-verifier.ts`), React 19 rendered on the server in the tests, Bun test.

**Spec:** `docs/superpowers/specs/2026-12-20-agent-harness-design.md`, sections "7. Loops: a goal with a verifier and caps" and "8. The tools the agent makes" (lines 287 to 310), the approach considered for loops (lines 119 to 123), "Data" (`session_goals` altered, `schedules` altered, line 325 to 327), "Routes" (`POST /api/sessions/:id/goal` gains the fields, `POST /api/assistant/skills/:id/promote`, line 355 to 356), "Settings" (`goalMaxRounds`, `goalMaxCostUsd`, `goalMaxMinutes`, lines 366 to 368), decisions 21 and 22 (lines 395 to 396), the rules of ECC built in (line 310).

## Global Constraints

- Packages: `packages/shared` (types), `packages/daemon`, `packages/ui`. No new dependency.
- The base is additive: every new column goes through a function that tolerates its own presence (`initGoalColumns`, `initScheduleGoalColumn` beside `initSubagentColumns`, `db.ts:1562` and the call at `db.ts:1024`), never in the list of migrations. The existing rows of goals and of schedules keep working: a row that holds no new value reads the setting as its cap, and a row that holds no `started_at` opens its window at its next round.
- Every value in SQL is bound (`?`). Every id is `crypto.randomUUID()`, as the tables of today write theirs.
- The writes on the disk of the owner are limited to `<home>/.thinnytt/skills/` (the store of the skills, where the source `user` of the base lives, planted by plan 4's `ensureStoreMarker`). A path is always built through the name rule before the first byte is written; nothing of the folders of the agents (`~/.claude`, `~/.zcode`, `~/.hermes`) is read or written by this plan; the store of ThinnyTT alone is open to a session and to its MCP tools (the spec, "What stays out, and leads").
- The home is the function `harnessHome()` of `orchestrator.ts:197` (`process.env.HOME` when it holds a value, else `homedir()`, read at each call). No option `home` anywhere: in Bun 1.3 `os.homedir()` does not read `process.env.HOME` again at each call. The tests give a temporary home by setting `process.env.HOME` before the server starts and restoring it in a hook that always runs, before the folder is removed (the road of `harness-routes.test.ts`).
- The verifier and the caps never launch a paid session on their own: a cap reached blocks and waits; a verifier is a local shell command; the ECC rules of the spec are the contract (line 310): the "done" of a loop with a verifier is never the word of the model alone, and each creation of the assistant is a line in the thread of the assistant (an action card with its summary) and a row the settings pages show.
- The spawn of the verifier lives in `goal-verifier.ts` alone, its hunk holding the spawn and nothing else, built on the road `runGit` takes (`git.ts:26-60`): fixed argument array `["/bin/zsh", "-c", command]`, pipes, a timer that kills at the timeout. An Edit keeps its hunks away from the model requests of `assistant.ts` and away from any `Bun.spawn` line outside that one file: a security hook reads them as faults when the hunk touches them.
- No network in a test. The verifier of a test is a runner given to the orchestrator (an option `verifyRunner` of the support, like `fetchImpl` of plan 4); a loop is proven by unit tests with a clock and a runner given, never by launching a paid session. A real `/bin/zsh -c` call is allowed for a two-line command (`exit 0`, `sleep 5`).
- The phone: what it holds today for the goals is kept. `isRemotePathAllowed` (`remote-access.ts:48-67`) refuses today only what it names, and a phone may already set, pause, resume, complete and clear the goal of a session (`PUT` and `POST /api/sessions/:id/goal*` cross): it keeps that, and the new fields ride the same routes. A phone never writes the settings (`PATCH /api/settings` is refused today and stays refused, which covers the three cap settings), never promotes a learned skill (`POST /api/assistant/skills/:id/promote` is refused by a new rule), and never creates a schedule with a goal beyond what it may already do with a schedule (nothing added).
- No em dash (U+2014) in any source, test or text of this plan, and no U+2019: the French of the interface says "tu" with the straight apostrophe. No emoji in a heading, a label, a badge nor a button; no Lucide (icons of `Icons.tsx` and `NodIcons.tsx` alone, 12, 14 or 16 px); neutral borders; opaque surfaces, no `backdrop-filter`; no badge nor pill above or beside a title; a transition of 200 ms at most; the tokens of spacing (4, 8, 16, 24, 32, 48, 64) and of type; a button stays visible and readable at rest; on the hover a colour or an opacity alone; what is typed or copied in monospace (`code.is-code`); the console draws itself as an application of the Mac (`DESIGN.md` at the root holds the tokens).
- The Expert console is closed by a flag: the Simple workspace is the interface to serve.
- Tests run by path with `./`: `bun test --timeout 20000 ./packages/daemon/tests/<file>.test.ts`; in the interface `bun test --cwd packages/ui --timeout 20000 ./tests/<file>`. The tests of the interface render on the server with `bun:test` and `renderToStaticMarkup`, no test fakes `api`: a page is split into a component of state (reads the api) and a component of presentation fed with props, and the rules that can be pure live in pure helpers that are tested. Never a test on the real home, never a date that leaves a window of hours (build it from the clock).

## File structure

| File | Responsibility |
|---|---|
| `packages/shared/src/index.ts` | `SessionGoal` gains its four fields; `ScheduleGoalSpec`; `ScheduleRecord.goal`; the three settings in `ThinnySettings` and `DEFAULT_SETTINGS`. |
| `packages/daemon/src/harness.ts` | The pure helpers of the caps and of the round prompt with the verifier tail. |
| `packages/daemon/src/db.ts` | `initGoalColumns`, `initScheduleGoalColumn`, the readers and writers of the new columns, `costUsdSince`. |
| `packages/daemon/src/goal-verifier.ts` | The guarded runner of a verifier: the guards of `computer_run_command`, two minutes, the tail of 2000 characters. The spawn of the plan lives here alone. |
| `packages/daemon/src/skill-writer.ts` | The pure helpers of a saved skill: the name rule, the file with its front matter and its mark. |
| `packages/daemon/src/orchestrator.ts` | `continueGoal`, the caps in the loop, the fields of `setSessionGoal`, the goal of a scheduled delivery, `saveSkill`, `promoteLearnedSkill`, the option `verifyRunner`. |
| `packages/daemon/src/schedule.ts` | `normalizeScheduleGoal`, the goal read and written with a schedule. |
| `packages/daemon/src/commands.ts` | `/loop`, another name of `/goal`. |
| `packages/daemon/src/assistant.ts` | The tools `save_skill`, `promote_learned_skill`, `create_subagent`, `set_goal`; `handleThinnyTool`, the dispatcher of the MCP tools. |
| `packages/daemon/src/tool-loop-guard.ts` | The four tools of creation in `ORDER_TOOLS`. |
| `packages/daemon/src/computer-use-ipc.ts` | The request `thinnyTool` and the executor `ThinnyToolExecutor` on the socket. |
| `packages/daemon/src/computer-use-mcp.ts` | The three tools listed by the MCP server, and the routing of their calls. |
| `packages/daemon/src/server.ts` | The fields on the route of a goal, the route `POST /api/assistant/skills/:id/promote`, the executor given to the socket server. |
| `packages/daemon/src/remote-access.ts` | A phone never promotes a learned skill. |
| `packages/daemon/tests/support/quietServer.ts` | The option `verifyRunner`; `QuietAdapter` gains a settable output. |
| `packages/ui/src/api.ts` | The fields of `setSessionGoal` and of a schedule, `promoteLearnedSkill`. |
| `packages/ui/src/components/chat/ContextView.tsx` | The form of a goal: the verifier and the three caps; the blocked line that names the cap. |
| `packages/ui/src/components/SessionPage.tsx`, `packages/ui/src/App.tsx` | `GoalAction` carries the fields; the handler passes them. |
| `packages/ui/src/components/settings/UsagePane.tsx`, `GoalCapsRows.tsx` | The three settings in the section of the limits. |
| `packages/ui/src/scheduleForm.ts`, `packages/ui/src/components/SchedulesPanel.tsx`, `ScheduleGoalFields.tsx` | The goal of a scheduled task in its form. |
| `packages/ui/src/components/LearnedSkillRow.tsx`, `packages/ui/src/components/MemoryRulesPanel.tsx` | The promotion of a savoir-faire appris by a click. |
| `packages/ui/src/components/chat/FollowUpComposer.tsx`, `packages/ui/src/i18n.ts` | The words of `/loop`, of the caps, of the goal fields, of the promotion. |
| `README.md` | The paragraph "Goal loops and the agent's own tools." (in English, like the README). |

**Form of the steps.** Each task gives its contracts whole (the types, the signatures, the routes with their answers and their error codes) and its tests by name with what each arranges and what it asserts; the code of the delicate parts is written out (the continuation of the loop, the guarded runner, the file of a saved skill, the dispatcher of the MCP tools); the rest is described, and the implementer writes it after reading the file it changes. Plans 1 to 5 run before this plan and land first: the subagent columns and the reading of the children (plan 1, landed), the inventory and `harnessHome` (plan 2, landed), the table `subagents` and its routes and the method `createSubagentByHand` (plan 3), the store `~/.thinnytt/skills` with the helpers `skillsStoreDir`, `ensureStoreMarker`, `storeSkillName` and the proposal kind `install` (plan 4), the hooks and the commands (plan 5) are facts this plan builds on; this plan reads none of the tables of plan 5. Line numbers are those of the tree of 2026-12-21 (head `28ab731`, plans 1 and 2 landed, plans 3 and 4 settled, plan 5 in flight): read them again before editing.

---

### Task 1: The three ceilings of a goal

**Files:**
- Modify: `packages/shared/src/index.ts` (`SessionGoal` :705-717, `DEFAULT_GOAL_MAX_ROUNDS` :702, `ThinnySettings` :1050, `DEFAULT_SETTINGS` :2089)
- Modify: `packages/daemon/src/harness.ts` (`normalizeGoalMaxRounds` :13, `goalRoundCapMessage` :41 for the places)
- Modify: `packages/daemon/src/db.ts` (`SessionGoalRow` :231, `mapGoalRow` :630, `initSubagentColumns` :1562 for the place of the new function, `upsertSessionGoal` :2834, the functions of usage :2861)
- Modify: `packages/daemon/src/orchestrator.ts` (`setSessionGoal` :3510, `startGoalRound` :3537, `blockSessionGoal` :3592, `resumeSessionGoal` :3630)
- Modify: `packages/daemon/src/server.ts` (the route of the goal :1404-1435)
- Test: `packages/daemon/tests/goal-caps.test.ts` (new), `packages/shared/tests/protocol.test.ts`

**Interfaces (shared):**
```ts
// SessionGoal gains, after maxRounds:
/** The shell command whose exit 0 says the objective is met. Null: the marker alone decides. */
verifyCommand: string | null;
/** The most the loop may spend since startedAt, in dollars. Null: the setting goalMaxCostUsd holds. */
maxCostUsd: number | null;
/** The most the loop may run since startedAt, in minutes. Null: the setting goalMaxMinutes holds. */
maxMinutes: number | null;
/** When this objective began to loop. Null on a row written before: its window opens at its next round. */
startedAt: string | null;
export const DEFAULT_GOAL_MAX_ROUNDS = 10; // exists
export const DEFAULT_GOAL_MAX_COST_USD = 5;
export const DEFAULT_GOAL_MAX_MINUTES = 120;
// ThinnySettings gains (plain numbers, never null: a cap always holds):
goalMaxRounds: number;   // DEFAULT_GOAL_MAX_ROUNDS
goalMaxCostUsd: number;  // DEFAULT_GOAL_MAX_COST_USD
goalMaxMinutes: number;  // DEFAULT_GOAL_MAX_MINUTES
```
The three settings are read back normalized in `getSettings` (the road `autoCompactPercent` takes, `db.ts:2074`): a whole number for the rounds clamped to 1 to 50, a finite number above 0 for the cost and the minutes, the default when the value is missing or wrong.

**Interfaces (harness.ts, pure):**
```ts
export function normalizeGoalMaxCostUsd(value: unknown): number | null;   // null accepted; a finite number above 0 rounded to 4 decimals, else null
export function normalizeGoalMaxMinutes(value: unknown): number | null;   // null accepted; a whole number 1 to 43200 (thirty days), else null
/** The guards of computer_run_command applied to a verifier: null when it can run, the reason otherwise. */
export function normalizeGoalVerifyCommand(value: unknown): string | null; // delegates to commandProblem of computer-use-command.ts; null for absent
/** The first cap reached before a round, or null. The caps arrive resolved: the setting holds when the row has none. */
export function goalCapReached(input: {
  roundsStarted: number; maxRounds: number;
  costUsd: number; maxCostUsd: number;
  minutes: number; maxMinutes: number;
}): "round" | "cost" | "time" | null;
export function goalCostCapMessage(capUsd: number, spentUsd: number): string;  // English, like the notes of today
export function goalTimeCapMessage(capMinutes: number): string;
```

**Interfaces (db):**
```ts
// initGoalColumns(), called in the constructor after initSubagentColumns (:1024), each statement tried on its own:
//   ALTER TABLE session_goals ADD COLUMN verify_command TEXT
//   ALTER TABLE session_goals ADD COLUMN max_cost_usd REAL
//   ALTER TABLE session_goals ADD COLUMN max_minutes INTEGER
//   ALTER TABLE session_goals ADD COLUMN started_at TEXT
public costUsdSince(sessionId: string, sinceIso: string): number; // SUM(cost_usd) of turn_usage where session_id = ? AND created_at >= ?, nulls count 0
```
`SessionGoalRow` and `mapGoalRow` carry the four columns; `upsertSessionGoal` writes them (its `ON CONFLICT` list grows the same way).

**Rules of the loop (orchestrator):**
- `setSessionGoal(sessionId, input)` where `input` gains `verifyCommand?: unknown; maxCostUsd?: unknown; maxMinutes?: unknown`: `verifyCommand` normalized with `normalizeGoalVerifyCommand` (absent keeps what the row held when the objective is the same, null on a new objective); the two caps normalized, absent keeping the held value on the same objective; `maxRounds` defaults to `existing?.maxRounds ?? settings.goalMaxRounds`; `startedAt` is `existing?.startedAt` when the objective is unchanged, else now.
- `startGoalRound` becomes the sync prefix of one async continuation (Task 2 moves the verifier in); this task already reshapes it: the checks of a free session stand, then the caps. The window opens here when `startedAt` is null (persisted at once), so a goal written before this change starts counting at its next round. The caps are resolved from the settings (`goal.maxCostUsd ?? settings.goalMaxCostUsd`, the same for the minutes), the cost read with `costUsdSince(sessionId, goal.startedAt)`, the minutes `(this.now() - Date.parse(goal.startedAt)) / 60000`. The monthly budget and the task check-in keep their place and their order, after the caps of the goal.
- `blockSessionGoal(goal, code, message)`: the code is `"round-cap"` (the message of today), `"cost-cap"` or `"time-cap"`; the note of the thread (`addSessionNote`) says the same message, in English like the notes of today: `The objective stopped: the cost cap of the goal ($5.00) is reached ($6.12 spent). Raise the cap or resume to continue.` / `The objective stopped: the minutes cap of the goal (120 min) is reached. Raise the cap or resume to continue.` Nothing is launched again: the function returns after the note, as it does today for the rounds.
- `resumeSessionGoal(sessionId, input?)` where `input` gains `maxCostUsd?` and `maxMinutes?`: a cap given is stored; when the goal was blocked at `cost-cap` or `time-cap`, the resume opens a new window (`startedAt` = now) whether or not a new cap was given: the decision to continue belongs to the owner, and the window restarts with him. A goal blocked at `round-cap` keeps its window and its count, as today.
- The route `PUT /api/sessions/:id/goal` (:1411) passes `body.verifyCommand`, `body.maxCostUsd`, `body.maxMinutes`; `POST .../resume` (:1425) passes the two caps beside `body.maxRounds`. The spec's table names the road `POST /api/sessions/:id/goal`: the method of today is `PUT` and stays, the row of the spec means the fields it gains.

Ruling of the controller, to confirm at the reading of this plan: the rounds of a row written before stay as they are (10 by default, held in the column since always), while the two new caps of such a row follow the settings until the form sets them; the cost if wrong: a small asymmetry, an old goal keeps 10 rounds while the setting says 5, and the form shows it.

Ruling of the controller, to confirm at the reading of this plan: the three settings always hold a number (never null, unlike `monthlyBudgetUsd`), so a loop always has its three ceilings; the cost if wrong: an owner who clears a field in the interface must see the default come back, not an unlimited loop.

**Tests (`tests/goal-caps.test.ts`, a quiet server of `./support/quietServer`, a temporary home by `process.env.HOME`):**
1. "the columns tolerate their own presence": the base of the support opened, closed and opened again twice: no error, the four columns read on a fresh goal.
2. "a goal carries its verifier and its caps": `PUT /api/sessions/:id/goal` with `verifyCommand`, `maxCostUsd`, `maxMinutes`: `GET /api/sessions/:id` answers the goal with the four new fields; the settings untouched.
3. "a cap left empty follows the setting": a goal set without caps, the settings `PATCH /api/settings` `goalMaxCostUsd: 1`: the loop blocks at 1 USD (the test of the next point proves the reading), the goal row still holds null.
4. "the cost cap stops the loop and says which one": a goal active, rows of `turn_usage` beyond the effective cap written with `db.addTurnUsage` dated after `startedAt`: `resumeSessionGoal` (or a settle after a turn) answers a goal blocked with code `cost-cap`, the note of the thread names the cost cap and the sum, and `QuietAdapter.turns` did not grow.
5. "the minutes cap stops the loop and says which one": a goal whose `startedAt` is backdated 200 minutes through `db.upsertSessionGoal`, the setting at 120: blocked `time-cap`, the note names the minutes cap, no turn launched.
6. "the round cap keeps its word": `roundsStarted` = `maxRounds`: blocked `round-cap` with the message of today (the road of `goalRoundCapMessage` still holds).
7. "resuming a cost cap opens a new window": blocked at `cost-cap`, `resumeSessionGoal` without a new cap: `startedAt` re-set to now, phase active, a round launched; `resumeSessionGoal` with `maxCostUsd: 10`: the row holds 10.
8. "a goal written before opens its window at its next round": a row with `started_at` null: after one settle, `startedAt` is set and the caps count from it.
9. In `packages/shared/tests/protocol.test.ts`: "the caps of a goal are types of the protocol": a literal `SessionGoal` with the four fields typechecks; `DEFAULT_SETTINGS` holds `goalMaxRounds: 10`, `goalMaxCostUsd: 5`, `goalMaxMinutes: 120`.

**Steps:**
- [ ] Write the types in `shared` and the pin of `protocol.test.ts`; the tests of the caps; run RED: `bun test --timeout 20000 ./packages/daemon/tests/goal-caps.test.ts`
- [ ] Write the columns, the helpers of `harness.ts`, the changes of the orchestrator and the route; run GREEN; `bun test --timeout 20000 ./packages/daemon/tests/db.test.ts ./packages/daemon/tests/nod-routes.test.ts` and `bun run typecheck`
- [ ] Commit: `feat: les trois plafonds d'un objectif` (explicit paths, never pushed)

### Task 2: The verifier of a goal

**Files:**
- Create: `packages/daemon/src/goal-verifier.ts`
- Modify: `packages/daemon/src/harness.ts` (`buildGoalRoundPrompt` :31)
- Modify: `packages/daemon/src/orchestrator.ts` (the continuation of Task 1; the options of the orchestrator :229 gain `verifyRunner`, the road `fetchImpl` of plan 4 takes)
- Modify: `packages/daemon/tests/support/quietServer.ts` (an option `verifyRunner`; `QuietAdapter` gains a settable `output: string`, `"Done."` by default)
- Test: `packages/daemon/tests/goal-verifier.test.ts` (new)

**Interfaces (`goal-verifier.ts`):**
```ts
import { commandProblem } from "./computer-use-command"; // the same guards the typed command of Computer Use passes
export const GOAL_VERIFY_TIMEOUT_MS = 120_000;
export const GOAL_VERIFY_OUTPUT_TAIL = 2000;
export interface GoalVerifyOutcome {
  ok: boolean;            // the command ran (a failing exit is ok: the loop reads it)
  code: number | null;    // null when the timeout killed it
  output: string;         // stdout then stderr, clipped to the tail
  timedOut: boolean;
  error: string | null;   // why it could not run at all
}
export type GoalVerifyRunner = (
  command: string, cwd: string, timeoutMs: number,
) => Promise<{ code: number | null; output: string; timedOut: boolean }>;
export function tailOf(text: string, max: number = GOAL_VERIFY_OUTPUT_TAIL): string;
export async function runGoalVerifier(
  command: string, cwd: string,
  options?: { timeoutMs?: number; run?: GoalVerifyRunner },
): Promise<GoalVerifyOutcome>;
```

**The code of the delicate parts:**
```ts
export function tailOf(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(-max);
  const newline = cut.indexOf("\n");
  // The head of a cut line says nothing whole: it is dropped.
  return newline === -1 ? cut : cut.slice(newline + 1);
}

export async function runGoalVerifier(
  command: string,
  cwd: string,
  options?: { timeoutMs?: number; run?: GoalVerifyRunner },
): Promise<GoalVerifyOutcome> {
  const problem = commandProblem(command);
  if (problem) return { ok: false, code: null, output: "", timedOut: false, error: problem };
  if (!cwd) return { ok: false, code: null, output: "", timedOut: false, error: "The folder of the verifier is missing" };
  const timeoutMs = Math.max(1000, Math.min(GOAL_VERIFY_TIMEOUT_MS, Math.round(options?.timeoutMs ?? GOAL_VERIFY_TIMEOUT_MS)));
  const run = options?.run ?? defaultRun;
  try {
    const answer = await run(command, cwd, timeoutMs);
    return { ok: true, code: answer.code, output: tailOf(answer.output), timedOut: answer.timedOut, error: null };
  } catch (err) {
    return { ok: false, code: null, output: "", timedOut: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** The only spawn of this plan, held alone in this file: the road runGit takes (git.ts). */
async function defaultRun(command: string, cwd: string, timeoutMs: number) {
  const proc = Bun.spawn(["/bin/zsh", "-c", command], { cwd, stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => {
    try { proc.kill(); } catch { /* already gone */ }
  }, timeoutMs);
  const [stdout, stderr, exited] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  clearTimeout(timer);
  return { code: exited === 0 ? 0 : exited, output: stdout + stderr, timedOut: exited === null };
}
```

**Interfaces (harness.ts):**
```ts
/** The order that opens one continuation round. With a verifier, the marker is said to end nothing. */
export function buildGoalRoundPrompt(
  goal: SessionGoal, round: number,
  verify?: { exitCode: number | null; tail: string },
): string;
```
Without `verify`, the prompt of today stands word for word (`harness.ts:31-39`). With one:
```
Session objective, set by the user: <objective>
The objective is not confirmed complete yet. Continue working on it from the current state of this session until it is fully achieved.
This is continuation round <round> of at most <max>.
A verifier command decides when the objective is met: it runs before each round, and only its exit 0 ends the loop. Writing <GOAL_COMPLETION_MARKER> does not end it.
The last verifier run failed (exit <code>). Its output, at most 2000 characters:
<tail>
```

**Rules of the loop (orchestrator):**
- The options of the orchestrator gain `verifyRunner?: GoalVerifyRunner`; the support passes it; the orchestrator holds `private readonly goalVerifyRunner` (the default wraps `runGoalVerifier`).
- `private readonly goalContinuations = new Set<string>();` guards against two continuations at once on one session.
- `private async continueGoal(sessionId: string): Promise<void>`: it takes the checks `startGoalRound` holds today (goal active, session alive and free, the window opened when null), then the caps of Task 1 (blocked: written, noted, returned), then the monthly budget and the task check-in (moved here verbatim), then it counts the round (`roundsStarted` + 1, persisted), then, when the goal holds a verifier, it runs it with `runGoalVerifier(goal.verifyCommand, session.cwd, { run: this.goalVerifyRunner })`: exit 0 completes the goal (`phase: "complete"`, the note `Session objective met: the verifier exited 0 after N round(s).`) and returns; anything else (a failing exit, a timeout, a refusal of the guard) keeps the outcome for the prompt. It ends by launching the turn: `void this.sendMessageToSession(sessionId, buildGoalRoundPrompt(advanced, round, verify), { autoSkills: false })`, as today.
- The three call sites of `startGoalRound` (`setSessionGoal` :3532, `settleSessionGoal` :3608, `resumeSessionGoal` :3643) become `void this.continueGoal(...)`.
- `settleSessionGoal(sessionId, finalOutput)`: when the goal holds a verifier, the marker of the model ends nothing, whatever the output says: the continuation and the verifier decide (the ECC rule of the spec, line 310). Without a verifier, the marker completes as today, and anything else continues.
- A verifier asked beyond two minutes is clamped by `GOAL_VERIFY_TIMEOUT_MS` in `runGoalVerifier`: the ceiling is the code's, never the caller's.

Ruling of the controller, to confirm at the reading of this plan: the verifier runs before every round, the first one included, so a goal whose work is already done ends without one turn; the cost if wrong: one round of model spend in the rare case where the work was already done when the goal was set.

Ruling of the controller, to confirm at the reading of this plan: the verifier runs in `session.cwd`, which is the folder of the project the session works in (a session of the workspace runs in the workspace); the cost if wrong: a verifier that reads a path relative to the project would fail on a session opened elsewhere, and its output says so.

**Tests (`tests/goal-verifier.test.ts`, the runner given through `verifyRunner` unless the test says otherwise):**
1. "the guards of computer_run_command refuse a verifier that cannot be typed alone": a command with a new line, one ending with a backslash, one beyond 400 characters: `runGoalVerifier` answers `ok: false` with the reason, and the runner given recorded nothing.
2. "exit 0 ends the loop as met, before any turn": a quiet server, a goal set with `verifyCommand` and a runner answering `code: 0`: no turn launched (`roundsStarted` 0, `QuietAdapter.turns` empty), the phase `complete`, the note says the verifier said so.
3. "a failing verifier feeds its tail to the next round": a runner answering `code: 3` and an output of 5000 characters: one turn launched, its prompt holds `round 1`, holds `exit 3`, holds the LAST 2000 characters and not the head, and holds no line with the marker; `roundsStarted` 1.
4. "the marker of the model ends nothing when a verifier stands": the output of the quiet turn set to a text ending with a line `OBJECTIF_ATTEINT` (the settable `output` of `QuietAdapter`): the goal is not complete, the verifier was asked; the same output without a verifier set completes the goal (the road of today).
5. "the verifier runs in the folder of the session": the runner records `cwd`: it equals the `cwd` of the session.
6. "a verifier that hangs is killed": the real spawn, `runGoalVerifier("/bin/zsh -c 'sleep 5'", cwd, { timeoutMs: 150 })`: `timedOut` true, `code` null, the answer back in under two seconds; and `runGoalVerifier("/bin/zsh -c 'printf ok; exit 2'", cwd)`: `code` 2, the output holds `ok`.
7. "the ceiling of two minutes is the code's": the runner receives `120000` whatever the caller asks (a `timeoutMs` of a million clamped).
8. "two continuations do not overlap": a runner that awaits a promise the test holds: the settle called twice in a row opens one round alone (the second continuation returns at once); the gate released, the round proceeds.

**Steps:**
- [ ] Tests RED: `bun test --timeout 20000 ./packages/daemon/tests/goal-verifier.test.ts`
- [ ] Write `goal-verifier.ts` (its hunk alone holds the spawn), the prompt, the continuation and the option of the support; GREEN; `bun test --timeout 20000 ./packages/daemon/tests/goal-caps.test.ts ./packages/daemon/tests/harness-features.test.ts` and `bun run typecheck`
- [ ] Commit: `feat: un verificateur et sa garde pour la boucle d'un objectif` (explicit paths, never pushed)

### Task 3: The console of a goal, and /loop

**Files:**
- Modify: `packages/daemon/src/commands.ts` (`SESSION_COMMANDS` :11-44)
- Modify: `packages/daemon/src/orchestrator.ts` (`runSessionCommand` :3788, the case `goal` :3800)
- Modify: `packages/daemon/src/server.ts` (the route of the goal :1404, nothing else)
- Modify: `packages/ui/src/api.ts` (`setSessionGoal` :956, `resumeSessionGoal` :969, the type of the input)
- Modify: `packages/ui/src/components/SessionPage.tsx` (`GoalAction` :34, the props :599-608), `packages/ui/src/App.tsx` (`handleGoalAction` :815)
- Modify: `packages/ui/src/components/chat/ContextView.tsx` (the props :15-22, the form and the goal drawn :130-190)
- Create: `packages/ui/src/components/settings/GoalCapsRows.tsx`
- Modify: `packages/ui/src/components/settings/UsagePane.tsx` (after the row of the check-in :88)
- Modify: `packages/ui/src/i18n.ts` (the keys of the goal :856-874 fr, :2129 en; the words of the usage limits; `cmdLoopUsage` and `cmdLoopDesc`)
- Modify: `packages/ui/src/components/chat/FollowUpComposer.tsx` (`USAGE_KEYS` :10-14, `DESCRIPTION_KEYS` :16-27)
- Test: `packages/daemon/tests/harness-commands-schedules.test.ts`, `packages/ui/tests/context-tab.test.tsx`, `packages/ui/tests/goal-caps-rows.test.tsx` (new)

**Interfaces (api):**
```ts
async setSessionGoal(id: string, input: {
  objective: string; maxRounds?: number;
  verifyCommand?: string | null; maxCostUsd?: number | null; maxMinutes?: number | null;
}): Promise<{ goal: SessionGoal }>;
async resumeSessionGoal(id: string, input?: { maxRounds?: number; maxCostUsd?: number | null; maxMinutes?: number | null }): Promise<{ goal: SessionGoal }>;
```

**What the console draws:**
- The form of a goal (`ContextView`, shown when no goal is held) gains, under the textarea of the objective: one field of text for the verifier (a single line, `code.is-code`, the placeholder carries no example command, the label says what exit 0 means), and three number fields: the rounds, the cost in USD, the minutes. A field left empty sends null: the cap then follows the setting, and the hint of the form says it (« Vide : la valeur des réglages. »). The submit calls `onSetGoal` with the four values, empty meaning null.
- The line of an active goal gains its caps: `Plafonds : {rounds} tours, {cost} USD, {minutes} min` followed by « · Vérificateur : <code> » in `code.is-code` when one is held. The numbers shown are the effective ones: the props carry the settings, the view resolves null into them.
- The line `goalBlockedHint` of today stays for `round-cap`; a goal blocked at `cost-cap` draws « Le plafond de coût est atteint. », at `time-cap` « Le plafond de minutes est atteint. »: the word follows `goal.blockedReason.code`.
- `GoalAction` of `SessionPage` :34: `{ type: "set"; objective: string; verifyCommand?: string | null; maxCostUsd?: number | null; maxMinutes?: number | null }`; `handleGoalAction` of `App.tsx` :815 passes them to `api.setSessionGoal`.
- The three settings (`UsagePane`, the section of the limits, after the check-in): `GoalCapsRows` is a component of presentation fed with props (the three values, the three `onSave`, the notes), so a test renders it without faking the api; `UsagePane` reads the settings with `useSettings().change` (the road of the other panes) and feeds it. Three rows of `SettingRow` with `input[type=number]`: the rounds (step 1, min 1), the cost (step 0.01, min 0.01), the minutes (step 1, min 1); the placeholders carry the defaults 10, 5, 120.
- `/loop`: `SESSION_COMMANDS` gains `{ name: "loop", usage: "/loop <objective>", description: "Another name of /goal: give the session an objective it keeps working on." }`; in `runSessionCommand`, the case `loop` falls into the body of `goal`, and the reply without an objective names `/loop` beside `/goal`. The suggestions of the composer follow the daemon list (`commandMatches` of `chat/commands.ts`); the usage and the description shown come from `cmdLoopUsage` and `cmdLoopDesc` in `FollowUpComposer`.

**Words (`i18n.ts`, fr first, en mirrored, straight apostrophe, tu, no em dash, no emoji):**
`goalVerifierField` « Vérificateur (optionnel) » / "Verifier (optional)"; `goalVerifierHint` « Une commande shell exécutée dans le dossier du projet avant chaque tour : exit 0 dit l'objectif atteint. Vide : l'agent décide avec le marqueur. » / "A shell command run in the project folder before each round: exit 0 says the objective is met. Empty: the agent decides with the marker."; `goalRoundsField` « Plafond de tours » / "Rounds cap"; `goalCostField` « Plafond de coût (USD) » / "Cost cap (USD)"; `goalMinutesField` « Plafond de minutes » / "Minutes cap"; `goalCapsEmpty` « Vide : la valeur des réglages. » / "Empty: the value of the settings."; `goalCapsLine` « Plafonds : {rounds} tours, {cost} USD, {minutes} min » / "Caps: {rounds} rounds, {cost} USD, {minutes} min"; `goalVerifierLine` « Vérificateur : {command} » / "Verifier: {command}"; `goalBlockedCost` « Le plafond de coût est atteint. » / "The cost cap is reached."; `goalBlockedTime` « Le plafond de minutes est atteint. » / "The minutes cap is reached."; `usageGoalRounds` « Tours d'un objectif » / "Rounds of a goal"; `usageGoalRoundsDesc` « Tours que la boucle d'un objectif peut lancer (10 par défaut). » / "Rounds the loop of a goal may start (10 by default)."; `usageGoalCost` « Coût d'un objectif (USD) » / "Cost of a goal (USD)"; `usageGoalCostDesc` « Dollars qu'un objectif peut dépenser (5 par défaut). » / "Dollars a goal may spend (5 by default)."; `usageGoalMinutes` « Minutes d'un objectif » / "Minutes of a goal"; `usageGoalMinutesDesc` « Minutes que la boucle d'un objectif peut courir (120 par défaut). » / "Minutes the loop of a goal may run (120 by default)."; `cmdLoopUsage` « /loop <objectif> » / "/loop <objective>"; `cmdLoopDesc` « Un autre nom de /goal. » / "Another name of /goal."

**The phone:** nothing changes for it on the routes of the goals: what it holds today is kept (`PUT` and `POST /api/sessions/:id/goal*` cross, the fields ride along), and the three settings stay behind `PATCH /api/settings`, refused to it today and after. Nothing is written in `remote-access.ts` in this task.

**Tests:**
1. (`tests/harness-commands-schedules.test.ts`) "/loop sets the same objective as /goal": `runSessionCommand(id, "/loop relire le module X")` sets the goal (the reply says it), the goal read holds the objective; `/loop` alone answers the current goal with a usage that names `/loop`; `SESSION_COMMANDS` holds `loop`.
2. (`tests/goal-caps.test.ts`) "the route carries the verifier and the caps": `PUT /api/sessions/:id/goal` with the four fields answers the goal whole; a `resume` with the two caps stores them (already covered in Task 1, kept green here).
3. (`tests/context-tab.test.tsx`) "the form of a goal holds the verifier and the three caps": `ContextView` rendered with the settings in props: the four fields drawn, the placeholders carry 10, 5, 120; the submit calls `onSetGoal` with the objective and the three values, an empty field sent as null.
4. (`tests/context-tab.test.tsx`) "a blocked goal says which cap": a goal blocked with `cost-cap` draws « Le plafond de coût est atteint. », `time-cap` the minutes word, `round-cap` the hint of today; no emoji, no U+2019, no em dash in the markup.
5. (`tests/context-tab.test.tsx`) "the caps of an active goal are shown": a goal with `maxCostUsd` null renders the setting's value in the line of caps, and one with a verifier draws it in monospace.
6. (`tests/goal-caps-rows.test.tsx`) "the three caps of the settings are drawn and saved": `GoalCapsRows` rendered with values and callbacks: the three rows, a change saved on blur calls `onSave` with the number; an emptied field saves null.
7. (`tests/context-tab.test.tsx`) "the words of the goal stay plain": no pictograph in the markup of the section, and the source holds no `lucide` (a source pin, as the other tests pin it).

**Steps:**
- [ ] Tests RED; then `commands.ts`, the case of `runSessionCommand`, the route, the api, `GoalAction`, `ContextView`, `GoalCapsRows`, `UsagePane`, the words; GREEN; `bun test --cwd packages/ui --timeout 20000 ./tests/context-tab.test.tsx ./tests/design-system.test.ts` and `bun run typecheck`
- [ ] Commit: `feat(ui): le formulaire d'un objectif, ses plafonds et la commande /loop` (explicit paths, never pushed)

### Task 4: A scheduled task carries a goal

**Files:**
- Modify: `packages/shared/src/index.ts` (`ScheduleRecord` :769)
- Modify: `packages/daemon/src/db.ts` (`initScheduleGoalColumn` beside `initGoalColumns`; the row mapper, the upsert and the list of the schedules)
- Modify: `packages/daemon/src/schedule.ts` (`ScheduleInput` :139, `create` :200, `update` :254)
- Modify: `packages/daemon/src/orchestrator.ts` (`setSessionGoal` gains its options, `deliverSchedule` :3681)
- Modify: `packages/ui/src/scheduleForm.ts`, `packages/ui/src/components/SchedulesPanel.tsx` (the form :296-460)
- Create: `packages/ui/src/components/ScheduleGoalFields.tsx`
- Modify: `packages/ui/src/api.ts` (`CreateScheduleInput` :1017 for the place), `packages/ui/src/i18n.ts`
- Test: `packages/daemon/tests/goal-schedule.test.ts` (new), `packages/ui/tests/schedule-goal-form.test.tsx` (new)

**Interfaces (shared):**
```ts
/** The goal a scheduled task carries: the session of its run then loops under the same caps. */
export interface ScheduleGoalSpec {
  objective: string;
  verifyCommand?: string | null;
  maxRounds?: number;
  maxCostUsd?: number | null;
  maxMinutes?: number | null;
}
// ScheduleRecord gains:
/** Null when the task runs without a goal. */
goal?: ScheduleGoalSpec | null;
```

**Interfaces (schedule.ts, pure):**
```ts
/** The goal of a task, read from the input. Null when absent; ScheduleValidationError on an objective that cannot stand. */
export function normalizeScheduleGoal(input: unknown): ScheduleGoalSpec | null;
```
The objective is required (normalized as `normalizeGoalObjective` normalizes, 1000 characters at most), the verifier with `normalizeGoalVerifyCommand`, the caps with the two normalizers of `harness.ts` and `normalizeGoalMaxRounds`.

**Rules:**
- `initScheduleGoalColumn()` tries `ALTER TABLE schedules ADD COLUMN goal_json TEXT` on its own (the column may be there); the mapper parses `goal_json` (`null` for an empty text), the upsert writes it, `create` and `update` read `input.goal` (`null` given to `update` removes the goal, absent keeps it).
- `setSessionGoal(sessionId, input, options?: { fresh?: boolean; deferStart?: boolean })`: `fresh` resets `roundsStarted` to 0 and `startedAt` to now even when the objective is the same; `deferStart` stores the goal and its note without opening a round (the order of the task is the first word of the work, the loop takes over at the next settle).
- `deliverSchedule` (:3681): on both roads (the reused session and the session created), after the session is known and before the order is sent:
```ts
if (schedule.goal) {
  this.setSessionGoal(session.id, { ...schedule.goal, verifyCommand: schedule.goal.verifyCommand ?? null }, { fresh: true, deferStart: true });
}
```
Each run of the task then opens a fresh window: a weekly task with a goal gets its own five dollars and its own hundred and twenty minutes at every run, never the debt of the run before.
- The budget guard of a delivery (`isMonthlyBudgetReached` at the head of `deliverSchedule`) stays as it is: the caps of a goal are a ceiling of the loop, the monthly budget a ceiling of the month; nothing replaces the other.

**The form (`SchedulesPanel`, fed through `ScheduleGoalFields`, a component of presentation):**
- A checkbox « Avec un objectif » (off by default) reveals four fields: the objective (a textarea of three rows), the verifier (one line), the rounds, the cost, the minutes (three number fields, the placeholders carrying the defaults read from the settings). Off, the create sends no `goal`.
- `scheduleForm.ts` gains the pure helper the tests drive:
```ts
export function goalFromForm(input: {
  enabled: boolean; objective: string; verifyCommand: string;
  maxRounds: string; maxCostUsd: string; maxMinutes: string;
}): ScheduleGoalSpec | null;
```
Off, or an objective that folds to nothing: null. The numbers read with the same tolerance as the fields of the settings (empty: null, wrong: null).

**Words (`i18n.ts`):** `schedGoalToggle` « Avec un objectif » / "With a goal"; `schedGoalHint` « La session de la tâche travaillera jusqu'à ce que le vérificateur dise que c'est fait, sous les mêmes plafonds qu'un objectif. » / "The session of the task will work until the verifier says it is done, under the same caps as a goal."; `schedGoalObjective` « Objectif » / "Objective"; the fields of the verifier and of the caps reuse the words of the goal of Task 3.

**Tests (`tests/goal-schedule.test.ts`, a quiet server, the runner of the verifier given):**
1. "a task is created with a goal and read back": `POST /api/schedules` with `goal`: `GET /api/schedules` answers the task with the goal whole; a task created without one answers `goal: null`.
2. "a goal that cannot stand is refused": `goal: { objective: "   " }` answers 400 with the reason in words; nothing written.
3. "a run opens the loop under the caps, after the order": a task with a goal (a verifier held) and `target: "new"`, run with `POST /api/schedules/:id/run`: the session created holds the goal (phase active, `roundsStarted` 0, `startedAt` set), the first turn recorded is the prompt of the task and not a round prompt; the turn ended, the verifier runner was called with the `cwd` of the session.
4. "a run on a reused session opens a fresh window": the same task run twice with `target: "reuse"`: after the second run the goal of the session holds `roundsStarted` 0 and a `startedAt` renewed.
5. "the verifier of the task ends the loop": the turn ends with the marker and the runner answers 0: the goal complete with its note; the runner answers 1: a second turn opens (a round prompt this time).
6. "removing the goal of a task": `PATCH /api/schedules/:id` with `goal: null`: the task read answers `goal: null`, the session of its last run keeps its own goal (a goal set stays on its session).
7. (`tests/schedule-goal-form.test.tsx`) "the form of a task holds the goal fields": `ScheduleGoalFields` rendered: the toggle off draws nothing of the fields; on, the four fields; `goalFromForm` tested alone: off answers null, an empty objective answers null, numbers read, an empty cap answers null.

**Steps:**
- [ ] Tests RED; then the type, the column, `normalizeScheduleGoal`, the create and the update, the options of `setSessionGoal`, `deliverSchedule`, the form, the words; GREEN; `bun test --timeout 20000 ./packages/daemon/tests/harness-commands-schedules.test.ts ./packages/daemon/tests/slime-routines.test.ts` and `bun test --cwd packages/ui --timeout 20000 ./tests/schedule-goal-form.test.tsx` and `bun run typecheck`
- [ ] Commit: `feat: une tache planifiee porte un objectif` (explicit paths, never pushed)

### Task 5: The assistant writes a skill and promotes a savoir-faire appris

**Files:**
- Create: `packages/daemon/src/skill-writer.ts`
- Modify: `packages/daemon/src/orchestrator.ts` (the methods beside the marketplace ones, plan 4's place)
- Modify: `packages/daemon/src/assistant.ts` (the two schemas beside `save_learned_skill` :3877, the two cases beside it)
- Modify: `packages/daemon/src/tool-loop-guard.ts` (`ORDER_TOOLS` :34-46)
- Modify: `packages/daemon/src/server.ts` (after the routes of the learned skills :1990-2036)
- Modify: `packages/daemon/src/remote-access.ts` (beside the rules of the memory export :61-62)
- Create: `packages/ui/src/components/LearnedSkillRow.tsx`
- Modify: `packages/ui/src/components/MemoryRulesPanel.tsx` (the list of the learned :865-920), `packages/ui/src/api.ts`, `packages/ui/src/i18n.ts`
- Test: `packages/daemon/tests/skill-save.test.ts` (new), `packages/daemon/tests/remote-access.test.ts`, `packages/ui/tests/memory-promote.test.tsx` (new)

**Interfaces (`skill-writer.ts`, pure):**
```ts
import { storeSkillName } from "./marketplace";          // plan 4: ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$
import { slugOf } from "./specialist-design";            // the slug road, plan 3
export const SAVE_SKILL_DESCRIPTION_MAX = 600;           // what readSkillHeader keeps (skills.ts:10)
export const SAVE_SKILL_BODY_MAX = 60_000;               // the base reads 512 KB at most (skill-base.ts:199)
/** The name of the folder of a saved skill: as given when it can name a folder, else the slug road, else null. */
export function savedSkillName(name: string): string | null;
/** The path under the store of ThinnyTT, or null when the name cannot name a folder. */
export function savedSkillPath(storeDir: string, name: string): string | null;
/** The SKILL.md of a saved skill: its front matter, its body, and the last line that says who wrote it. */
export function buildSavedSkillFile(input: {
  name: string; description: string; body: string;
  promotedFrom?: string | null;   // the name of the learned skill, when this file is a promotion
}): string;
```
`buildSavedSkillFile` answers:
```
---
name: <name>
description: <the description folded to one line, capped at 600>
---

<body>

<!-- written by ThinnyTT into the source user -->
```
and, when `promotedFrom` is held, a second comment line before the last one: `<!-- promoted from the learned skill "<name>" -->`. That line is what the spec calls "the source says which one": the file itself carries where it came from.

**Interfaces (orchestrator):**
```ts
/** Writes a skill into the store of ThinnyTT (the source user of the base). At once: ThinnyTT writes nothing outside itself here. */
public saveSkill(input: { name: unknown; description: unknown; body: unknown }):
  { ok: true; saved: { name: string; path: string; replaced: boolean } } | { ok: false; error: string };
/** Writes a savoir-faire appris into the store of ThinnyTT as a skill. At once. */
public promoteLearnedSkill(idOrName: string):
  { ok: true; skill: LearnedSkill; saved: { name: string; path: string; replaced: boolean } } | { ok: false; error: string };
```
- `saveSkill`: the name through `savedSkillName` (the rule a skill of the base already follows: the folder is a direct subfolder of a source, not a dot of path, no separator, at most 64 characters), the description folded to one line and capped, the body capped (`SAVE_SKILL_BODY_MAX`), else the error in words. The path is `savedSkillPath(skillsStoreDir(harnessHome()), name)`; nothing outside that folder is ever written, so a skill of another source (a vendored source, a plugin) is out of reach by construction. The folder is created, `SKILL.md` written (`replaced` true when one stood), `ensureStoreMarker` called on the store when its `SOURCE.json` is missing (plan 4's marker: it is what makes the folder the source `user`), then `this.skillBase.refresh()`.
- `promoteLearnedSkill`: the learned skill found by id, else by name with the capitals set aside (the roads of `db.ts:3470` and `:3494`); unknown answers the error in words naming the ones held (at most ten names). The file carries the body of the learned skill, its description, and the promotion line with its name. The learned row is not changed (it stays a savoir-faire appris; the skill written is a copy that lives on its own).
- The store dir missing or the home absent: the error in words, nothing written.

**Tools of the assistant (the schemas beside `save_learned_skill` :3877, at once: a skill of ThinnyTT is inside ThinnyTT, decision 22):**
```ts
{
  name: "save_skill",
  description: "Write a skill into the store of ThinnyTT (~/.thinnytt/skills): every order can then be briefed with it.",
  input_schema: {
    type: "object",
    properties: {
      name: { type: "string", description: "A short name that can name a folder." },
      description: { type: "string", description: "When to use it, one sentence." },
      body: { type: "string", description: "How to do it, in Markdown." },
    },
    required: ["name", "body"],
  },
},
{
  name: "promote_learned_skill",
  description: "Turn a learned skill into a skill of the base, written in ~/.thinnytt/skills.",
  input_schema: {
    type: "object",
    properties: { name: { type: "string", description: "The name of the learned skill." } },
    required: ["name"],
  },
},
```
The cases answer at once; the summary of the action card is the line of the thread the spec asks for: `Skill saved: <name> (<path>, new|replaced)` and `Skill promoted: "<learned>" written to <path>`. `ORDER_TOOLS` gains `save_skill: 1` and `promote_learned_skill: 1` (the same arguments twice in one message is a model gone round).

**Route (server, after the routes of the learned skills :1990-2036):**
| Method and path | Answers |
|---|---|
| `POST /api/assistant/skills/:id/promote` | `{ skill, installed }`; 404 `{ error }` when the learned skill is unknown; 400 `{ error }` when the name cannot name a folder. `skill` is the `LearnedSkill` read, `installed` is `{ name, path, replaced }`: what was written and where. The spec's row answers `{ skill, installed }`; this plan keeps the words and gives `installed` the shape of a save, not of an `InstalledExtension` (a promotion writes no row of the marketplace). |

**The phone:** beside the rules of the memory export (`remote-access.ts:61-62`): `if (method !== "GET" && pathname.startsWith("/api/assistant/skills/")) return false;`. What the phone holds today for the goals is kept as it is (see Task 3); the promotion is written from the Mac alone.

**The console:** the row of a learned skill becomes `LearnedSkillRow` (extracted from the map of `MemoryRulesPanel` :871): the name, the chip of version, the stale chip, the buttons of today (« Modifier », the versions), and one more `mini-btn`, always visible: « Promouvoir en compétence ». The click calls `api.promoteLearnedSkill(id)` and the note under the row says where it was written (« Compétence écrite dans le dossier des compétences. »).

**Words (`i18n.ts`):** `memoryPromoteSkill` « Promouvoir en compétence » / "Make it a skill"; `memoryPromoted` « Compétence écrite dans le dossier des compétences. » / "Skill written into the skills folder."; `memoryPromoteFailed` « La compétence n'a pas pu être écrite. » / "The skill could not be written."

**Tests (`tests/skill-save.test.ts`, a temporary home by `process.env.HOME`, a base of the support by `skillBaseDir`):**
1. "a skill is written in the store with its front matter": `assistant.executeTool("save_skill", { name, description, body })`: the file `<home>/.thinnytt/skills/<name>/SKILL.md` starts with `---`, holds the name and the description on one line, holds the body, ends with the mark; `SOURCE.json` exists in the store; `GET /api/skills/base` holds a source of id `user` whose skills carry the name; an order matched against the base finds it (the road `skill-base.test.ts` takes).
2. "a name that cannot name a folder is refused": `../x`, `a/b`, the empty name, a name of 100 characters: `ok: false` with the reason in words, and nothing written under the store.
3. "the same name is replaced and the answer says so": two saves of the same name: the second answers `replaced: true` and the file holds the second body; the summary of the second card says `replaced`.
4. "the sources of another hand are out of reach": a foreign folder written by the test in the base dir of the support (a vendored source): byte-identical after a save; the write of the save sits under `~/.thinnytt/skills` alone.
5. "a learned skill is promoted and the file says where it comes from": a learned skill written with `db.saveLearnedSkill` (the road `assistant-memory.test.ts` takes), then `executeTool("promote_learned_skill", { name })`: the file holds the body of the learned skill and the line `promoted from the learned skill "<name>"`; the answer carries the version of the learned skill and the path.
6. "an unknown learned skill is refused with the list": the tool with a name nothing holds: `ok: false`, the error names the learned skills held; the route with a random id answers 404.
7. "the route promotes": `POST /api/assistant/skills/<id>/promote` answers `{ skill, installed }` with the path; the base holds the skill after a refresh.
8. (`tests/remote-access.test.ts`) "a phone never promotes": `isRemotePathAllowed("POST", "/api/assistant/skills/x/promote")` false; the goals keep what they hold today: `isRemotePathAllowed("PUT", "/api/sessions/x/goal")` true.
9. (`tests/memory-promote.test.tsx`) "the learned row offers the promotion": `LearnedSkillRow` rendered with props: the button « Promouvoir en compétence » visible at rest, the click calls `onPromote`; the note of success drawn; no emoji, no U+2019, no em dash, no `lucide` in the source.

**Steps:**
- [ ] Tests RED; then `skill-writer.ts`, the two methods, the two tools and their gates, the route, the rule of the phone, the row and the words; GREEN; `bun test --timeout 20000 ./packages/daemon/tests/skill-base.test.ts ./packages/daemon/tests/assistant.test.ts` and `bun test --cwd packages/ui --timeout 20000 ./tests/memory-promote.test.tsx` and `bun run typecheck`
- [ ] Commit: `feat: l'assistant ecrit une competence et promeut un savoir-faire` (explicit paths, never pushed)

### Task 6: The assistant creates a subagent and sets a goal

**Files:**
- Modify: `packages/daemon/src/assistant.ts` (the two schemas after those of Task 5, the two cases beside `create_session` :1451-1497)
- Modify: `packages/daemon/src/tool-loop-guard.ts` (`ORDER_TOOLS` :34-46)
- Test: `packages/daemon/tests/assistant-creates.test.ts` (new), `packages/daemon/tests/tool-loop-guard.test.ts`

**Interfaces (the schemas):**
```ts
{
  name: "create_subagent",
  description: "Write a definition of subagent into ThinnyTT: the sessions of Claude Code you launch receive it.",
  input_schema: {
    type: "object",
    properties: {
      name: { type: "string" },
      description: { type: "string", description: "When to use it." },
      instructions: { type: "string", description: "How it works." },
      tools: { type: "array", items: { type: "string" } },
      model: { type: "string" },
      skills: { type: "array", items: { type: "string" }, description: "Skills of the base it works with." },
    },
    required: ["name"],
  },
},
{
  name: "set_goal",
  description: "Give a session an objective it keeps working on, with an optional verifier and caps.",
  input_schema: {
    type: "object",
    properties: {
      sessionId: { type: "string" },
      objective: { type: "string" },
      verifyCommand: { type: "string", description: "A shell command run in the folder of the session: exit 0 ends the loop." },
      maxCostUsd: { type: "number" },
      maxMinutes: { type: "number" },
    },
    required: ["sessionId", "objective"],
  },
},
```

**Rules:**
- `create_subagent` calls `this.orchestrator.createSubagentByHand({ name, description, instructions, tools, model, skills })` (plan 3's method: the validation, the slug, the skills checked against the base). It runs at once (decision 22: a definition is inside ThinnyTT) and answers the definition; the summary of the card is `Subagent "<name>" written (slug <slug>)`; the errors of the store pass in words.
- `set_goal` reads the session (`db.getSession`): unknown, refused in words before anything. It calls `this.orchestrator.setSessionGoal(sessionId, { objective, verifyCommand, maxCostUsd, maxMinutes })` and answers the goal; the summary is `Goal set on "<title>": <objective> (caps: <rounds> rounds, <cost> USD, <minutes> min)` with the effective caps. It runs at once: a goal is a row of ThinnyTT and the session it drives is one the owner can stop.
- `ORDER_TOOLS` gains `create_subagent: 1` and `set_goal: 1`: the same goal or the same definition asked twice in one message is refused by the guard, as an order twice would be.

**Tests (`tests/assistant-creates.test.ts`, a quiet server, a base of the support):**
1. "the assistant writes a definition at once": `executeTool("create_subagent", { name: "Revieweur", description, instructions })`: `ok: true`, `GET /api/subagents` holds it with the slug of the name; the summary of the card names the slug.
2. "a skill outside the base is refused with the words of the store": `create_subagent` with a skill the base does not hold: `ok: false`, the error of `createSubagentByHand` passes through, nothing written.
3. "the assistant sets a goal with a verifier and caps": `executeTool("set_goal", { sessionId, objective, verifyCommand: "bun test", maxCostUsd: 2, maxMinutes: 30 })`: the goal of the session carries the four values, a turn opens (the prompt holds the objective), the summary names the caps.
4. "an unknown session is refused": `set_goal` with a random id: refused in words, no goal written.
5. (`tests/tool-loop-guard.test.ts`) "the creations count once": two identical `create_subagent` calls and two identical `set_goal` calls in one message: the second of each refused; `reset()` frees them.

**Steps:**
- [ ] Tests RED; then the schemas, the cases, the gates; GREEN; `bun test --timeout 20000 ./packages/daemon/tests/tool-loop-guard.test.ts ./packages/daemon/tests/assistant.test.ts` and `bun run typecheck`
- [ ] Commit: `feat: l'assistant cree un sous-agent et fixe un objectif` (explicit paths, never pushed)

### Task 7: The tools thinny of the server MCP, and the README

**Files:**
- Modify: `packages/daemon/src/computer-use-ipc.ts` (`ComputerUseIpcRequest` :16, `runComputerUseIpcRequest` :44, `ComputerUseSocketServer` :118)
- Modify: `packages/daemon/src/computer-use-mcp.ts` (`mcpTools` :24, `callTool` :62)
- Modify: `packages/daemon/src/server.ts` (the socket server :536-550)
- Modify: `packages/daemon/src/assistant.ts` (`handleThinnyTool`, beside `executeTool`)
- Modify: `README.md` (a paragraph in English, after the one plan 5 adds)
- Test: `packages/daemon/tests/thinny-mcp.test.ts` (new)

**Interfaces (`computer-use-ipc.ts`):**
```ts
/** A tool of ThinnyTT asked by an agent on the socket: the daemon alone decides what it may do. */
export type ThinnyToolExecutor = (
  name: string, args: Record<string, unknown>,
) => Promise<{ ok: boolean; result?: unknown; error?: string }>;
// ComputerUseIpcRequest gains:
thinnyTool?: { name: string; args: Record<string, unknown> };
export async function runComputerUseIpcRequest(
  request: unknown, service: ComputerUseExecutor, thinny?: ThinnyToolExecutor,
): Promise<ComputerUseIpcOutcome>;
// ComputerUseSocketServer constructor options gain: thinny?: ThinnyToolExecutor
```
In `runComputerUseIpcRequest`, before the branches of `action` and `batch`: a request that holds `thinnyTool` (an object with a `name` of text and `args` an object or absent, read as `{}`) goes to the executor; none held on the socket answers `No ThinnyTT tool on this socket`. The allowlist is the executor's, not the socket's: the socket is a road, ThinnyTT is the door.

**Interfaces (`computer-use-mcp.ts`):** `mcpTools()` appends the three schemas (literals of this file, shaped like the ones of the assistant: `thinny_save_skill` with `name`, `description`, `body`; `thinny_save_subagent` with `name`, `description`, `instructions`, `tools`, `model`, `skills`; `thinny_install_skill` with `kind`, `source`, `name`, `pathInRepo`, `targets`); `callTool` routes a name that starts with `thinny_` to `call({ thinnyTool: { name, args } })` before the road of the Computer Use actions, and answers `Unknown ThinnyTT tool: <name>` for a thinny name the daemon refused. The sessions already carry `--allowedTools mcp__thinnytt` (`adapters/claude.ts:146`), so the three tools are allowed up front: nothing to change on the line of a turn.

**Interfaces (assistant):**
```ts
/** The tools of ThinnyTT an agent may ask on the socket of Computer Use. Plan 5 adds thinny_save_command here. */
export const THINNY_TOOL_NAMES: ReadonlySet<string> = new Set(["thinny_save_skill", "thinny_save_subagent", "thinny_install_skill"]);
public async handleThinnyTool(name: string, args: Record<string, unknown>): Promise<{ ok: boolean; result?: unknown; error?: string }>;
```
- `thinny_save_skill` calls `this.orchestrator.saveSkill(args)` (Task 5): the result of the store, the errors in words.
- `thinny_save_subagent` calls `this.orchestrator.createSubagentByHand(args)` (plan 3): the definition read back.
- `thinny_install_skill`: the input validated like the route `install_skill` validates (plan 4), then proposed: `this.propose({ kind: "install", input, what: 'install the <kind> "<name>" from <source>', title: name })`, and the answer to the agent is `{ waiting: true, id, action, note: PROPOSAL_NOTE }`. The console draws the pending proposal it already draws (the event `assistant.proposal`), and a yes of the owner runs the install through `runPending` (plan 4's branch): the card of approval of the spec, with no mechanism of its own.
- Any other name: `{ ok: false, error: "Unknown ThinnyTT tool. Known: thinny_save_skill, thinny_save_subagent, thinny_install_skill." }`.
- server.ts, where the socket server is built (:536-550): the constructor gains `thinny: (name, args) => assistant.handleThinnyTool(name, args)` (the assistant the server holds, the same instance in the daemon and in the support).

Ruling of the controller, to confirm at the reading of this plan: `thinny_install_skill` reuses the proposal kind `install` of plan 4, so the agent of a session asks and the owner answers on the card the console already draws; the cost if wrong: one more shape of proposal to draw and to settle, for the same yes.

Ruling of the controller, to confirm at the reading of this plan: the three tools write in the store of ThinnyTT alone and nothing else (the executor holds the allowlist, the socket carries no authority of its own); the cost if wrong: an agent of a session could ask a tool the owner never offered, and the refusal names the ones offered.

**Tests (`tests/thinny-mcp.test.ts`, a quiet server with a temporary home, the fake socket call `handleMcpMessage` takes):**
1. "the MCP server lists the three tools": `handleMcpMessage({ jsonrpc, id, method: "tools/list" })`: the names hold `thinny_save_skill`, `thinny_save_subagent`, `thinny_install_skill`, each with an input schema.
2. "a save of skill goes to the store alone": `tools/call` `thinny_save_skill` with the call forwarded to `assistant.handleThinnyTool`: the file written under `<home>/.thinnytt/skills/<name>/SKILL.md`, the answer carries no error; nothing outside the store written.
3. "a save of subagent writes a definition": `tools/call` `thinny_save_subagent`: `GET /api/subagents` holds the definition; the source says `by hand`.
4. "an unknown thinny tool is refused": `thinny_save_command` (plan 5's, not yet on the list): the error names the three known tools, nothing written.
5. "an install asks before it writes": `tools/call` `thinny_install_skill` with a source and a name: the answer `{ waiting: true, id }`, the pending proposal live (`getPendingProposal`), `GET /api/marketplace/installed` still empty; the yes arranged the way `assistant.test.ts` arranges a proposal (a message of the user after the proposal): the install ran (the fake `fetchImpl` of the support recorded the download).
6. "the socket carries the request": `runComputerUseIpcRequest({ id: 1, thinnyTool: { name: "thinny_save_skill", args: { name: "x" } } }, service, executor)`: the executor received the name and the args; without an executor: the error of a socket without the door; a malformed `thinnyTool` (a name that is not a text): refused before the executor.

**The README paragraph**, after the one plan 5 adds, written in ENGLISH in the style of the README as it stands, no em dash, straight quotes:
> **Goal loops and the agent's own tools.** A session objective can carry a verifier, a shell command run in the project folder before each round whose exit 0 says the goal is met, and three caps: rounds (10 by default), dollars (5) and minutes (120), held as settings and settable per goal in the form of the objective. While the caps hold, the loop keeps going; when a cap is reached the session says which one and waits for you, and nothing is launched again on its own. With a verifier, the agent saying "done" ends nothing: only the command does. `/loop` is another name of `/goal`, and a scheduled task can carry a goal: each of its runs then works under the same caps, with a fresh window every run. The assistant writes its own tools: "save this as a skill" writes `~/.thinnytt/skills/<name>/SKILL.md` (it joins the base at once), "turn that learned procedure into a skill" does the same from a learned skill, "create a subagent for X" writes a definition, and "keep working on X in that session" sets a goal. In a Claude Code session ThinnyTT launches, the ThinnyTT MCP server offers `thinny_save_skill`, `thinny_save_subagent` and `thinny_install_skill`, which write in ThinnyTT's store alone, the install asking first on a card in the console.

**Steps:**
- [ ] Tests RED: `bun test --timeout 20000 ./packages/daemon/tests/thinny-mcp.test.ts`
- [ ] Write the ipc, the mcp tools, the dispatcher, the executor of the server; GREEN; `bun test --timeout 20000 ./packages/daemon/tests/computer-use-and-providers.test.ts ./packages/daemon/tests/assistant.test.ts` and `bun run typecheck`
- [ ] Commit: `feat: les outils thinny du serveur MCP` (explicit paths, never pushed)
- [ ] Add the README paragraph; check `/usr/bin/grep -c $'\xe2\x80\x94' README.md` still answers 0 and that no U+2019 crossed the words.
- [ ] Commit: `docs: les boucles et les outils de l'agent dans le README` (explicit paths, never pushed)

## Verification of the whole plan

1. `bun run typecheck`; the suites of the three packages on a clean export of the head (`bash /Users/anthonybailly/Projects/.sdd-work/export.sh <commit> <folder>`, then `bash /Users/anthonybailly/Projects/.sdd-work/run-suite.sh <folder> <output file>`), as plans 2, 3 and 4 did. Never a work folder under `/private/tmp` (emptied twice by the Disk Cleaner of the owner).
2. The eight tests of the installed bundle, by absolute path (`bun test --timeout 120000 /Users/anthonybailly/Projects/ThinnyTT/tests/e2e-bundle.test.ts`), after the bundle is built from the export (`bash /Users/anthonybailly/Projects/.sdd-work/build.sh <folder of the export> <log file>`). No test of the bundle runs a verifier nor asks the network: the goal routes of its assertions carry no verifier, and the store of skills of its false home stays empty.
3. A rehearsal on a copy of his base in a false home (a trial daemon built from the source, its own port, its `HOME` at the false home, `THINNY_SECRETS_STORE=memory`, no scheduled task enabled in the copy): a goal set on one session with a verifier `true` (the command `true` exits 0): the goal completes without a turn; the same goal with the verifier `false`: the loop opens, one turn with the QuietAdapter road of the trial is not available there, so the verifier is driven by hand through `resumeSessionGoal` after a `turn_usage` row is written: the cost cap blocks with its note; the caps read from the settings when the goal holds none (`PATCH /api/settings` then a resume). A schedule created with a goal through the API, its run asked once: the session carries the goal with a fresh window. A skill saved through the tool of the trial assistant: the file, the source `user` in `GET /api/skills/base`, the inventory of the trial counting it; a learned skill of the copy promoted through `POST /api/assistant/skills/:id/promote`; the real home of the owner compared before and after (the same listing of `~/.thinnytt` and of the folders of his agents: nothing added).
4. In the headless Chrome of the controller and its driver (`bun /Users/anthonybailly/Projects/.sdd-work/cdp.ts`): the form of a goal on the page of a session (the four fields, the caps line, the word of a blocked cap), the three caps in the section of the limits of the settings, the goal fields of the form of a scheduled task, the button « Promouvoir en compétence » on a learned skill of the Memory panel, and `/loop` suggested in the composer.
5. `/usr/bin/grep -rc $'\xe2\x80\x94' packages/daemon/src/goal-verifier.ts packages/daemon/src/skill-writer.ts packages/daemon/src/harness.ts packages/ui/src/components/chat/ContextView.tsx packages/ui/src/components/settings/GoalCapsRows.tsx` answers only zeros; the same on the tests of the plan; no U+2019 anywhere the plan wrote.
6. The sheet before and after, shown in the chat and opened in his browser, as the rounds before; kept on disk under `packages/ui/.impeccable/review/goal-loops/before-after/` and not committed (the folder is ignored by git since 2026-12-21).
7. The deployment when no session of the daemon runs nor waits, a backup of the bundle in `dist/backup/`, then commit, push and a pull request into `main` (the controller commits this plan file with its pull request).
