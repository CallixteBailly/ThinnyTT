# Recap and Dashboard Themes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A plain-language recap when a scheduled task or a mission step finishes, and a dashboard with two layouts: Simple (sign bands, the default) and Advanced (the enriched mixing console).

**Architecture:** The daemon appends a closing note to the orders launched without the user and keeps four figures on a session. One parser in the shared package splits an answer into recap and details for both sides. The interface adds a Récap tab to the inspector, a `SimpleBoard` component, figures on the channel strips, and a header switch on a persisted `dashboardTheme` setting.

**Tech Stack:** Bun, TypeScript, React (`renderToStaticMarkup` in tests), SQLite through `bun:sqlite`. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-05-recap-and-dashboard-themes-design.md`

## Global Constraints

- Never commit or push: the user commits himself (Mimosa commit gate). A step that ends a task leaves its change in the working tree.
- UI rules, binding (`~/.zcode/AGENTS.md`): no `lucide-react`, no gradient text, no emoji in headings, labels or buttons, no glassmorphism (opaque surfaces only), neutral borders only (`#3a3e45`, `#4a4f58`), transitions of 200 ms or less (the console uses `var(--speed)`, 140 ms), no badge above or beside a title, plain factual words, spacing only 4, 8, 16, 24, 32, 48 or 64 px (`--sp-1` to `--sp-16`), no scroll fade-in, the system font stack, no grain, **no em dash (U+2014) in any file**, action buttons always visible at rest, no lift or scale on hover.
- Interface texts in French and English in `packages/ui/src/i18n.ts`. That file writes accents as `\uXXXX` escapes, as its neighbours do.
- Another ZCode session edits the same tree: read a file again right before each edit, and keep each hunk small.
- Tests: `bun test <file>` for one file, `bun run test` from the repo root for the three packages, `bun run typecheck` for the types. Never a bare `bun test` (it also runs the vendored skills' tests).
- Build and relaunch the app only on the user's word.
- Read `/Users/anthonybailly/.zcode/skills/impeccable/reference/craft-floor.md` right before the first edit of the interface (Task 5).
- The Mimosa hook scans every edit: keep edits away from the model request code (`runOpenAiToolLoop`, `tryCloudLlm`), and never write a key literal.

---

### Task 1: Shared parser, theme type and record fields

**Files:**
- Modify: `packages/shared/src/index.ts` (`SessionRecord` near line 51, `ScheduleRecord` near 244, `ThinnySettings` near 347, `DEFAULT_SETTINGS` near 778, new helpers after `normalizeAssistantName` near 771)
- Test: `packages/shared/tests/recap.test.ts` (create)

**Interfaces:**
- Produces: `splitRecap(text: string): SplitRecap` with `{ recap: string | null; details: string; headline: string | null }`; `type DashboardTheme = "simple" | "advanced"`; `normalizeDashboardTheme(value: unknown): DashboardTheme`; `ThinnySettings.dashboardTheme`; `SessionRecord.statusSince?`, `lastTurnMs?`, `costUsd?`, `recapAt?`; `ScheduleRecord.lastSessionId?`.

- [ ] **Step 1: Write the failing test**

`packages/shared/tests/recap.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { DEFAULT_SETTINGS, normalizeDashboardTheme, splitRecap } from "../src/index";

const ANSWER = [
  "## Récap de la boîte",
  "",
  "```recap",
  "- Ta boîte compte 12 messages ce matin.",
  "- Trois demandes sont à traiter aujourd'hui.",
  "```",
  "",
  "Détail : quatre appels d'outils.",
].join("\n");

describe("The recap block of a finished task", () => {
  test("is taken out of the answer, and its first line becomes the headline", () => {
    expect(splitRecap(ANSWER)).toEqual({
      recap: "- Ta boîte compte 12 messages ce matin.\n- Trois demandes sont à traiter aujourd'hui.",
      details: "## Récap de la boîte\n\nDétail : quatre appels d'outils.",
      headline: "Ta boîte compte 12 messages ce matin.",
    });
  });

  test("is found whatever the case of its language, with spaces after it", () => {
    expect(splitRecap("```RECAP \n- Fait.\n```").headline).toBe("Fait.");
  });

  test("keeps a numbered line and cuts a long one", () => {
    expect(splitRecap("```recap\n1. Premier point.\n```").headline).toBe("Premier point.");
    expect(splitRecap(`\`\`\`recap\n- ${"a".repeat(200)}\n\`\`\``).headline).toHaveLength(140);
  });

  test("is absent from a direct answer, or from a block left open", () => {
    expect(splitRecap("Réponse directe.")).toEqual({ recap: null, details: "Réponse directe.", headline: null });
    expect(splitRecap("```recap\n- En cours de rédaction").recap).toBeNull();
  });
});

describe("The theme of the dashboard", () => {
  test("is Simple by default, and one of the two known values only", () => {
    expect(DEFAULT_SETTINGS.dashboardTheme).toBe("simple");
    expect(normalizeDashboardTheme("advanced")).toBe("advanced");
    expect(normalizeDashboardTheme("simple")).toBe("simple");
    expect(normalizeDashboardTheme("dark")).toBe("simple");
    expect(normalizeDashboardTheme(undefined)).toBe("simple");
  });
});
```

- [ ] **Step 2: Run the test and see it fail**

Run: `bun test packages/shared/tests/recap.test.ts`
Expected: FAIL, `splitRecap is not a function` (and the typecheck of the test cannot find the exports).

- [ ] **Step 3: Implement**

In `packages/shared/src/index.ts`, after `normalizeAssistantName`:

```ts
/** What a finished answer splits into once its recap is taken out. */
export interface SplitRecap {
  /** The lines of the recap, or null when the text carries none. */
  recap: string | null;
  /** The text without the recap block. */
  details: string;
  /** The first line of the recap without its bullet, cut short, or null. */
  headline: string | null;
}

const RECAP_BLOCK = /```[ \t]*recap[ \t]*\r?\n([\s\S]*?)```/i;
const RECAP_BULLET = /^\s*(?:[-*+]|\d+[.)])\s+/;
export const RECAP_HEADLINE_MAX_CHARS = 140;

/**
 * The recap an agent wrote for someone who was away: a fenced block whose language is `recap`.
 * An answer without a closed block is returned as it is.
 */
export function splitRecap(text: string): SplitRecap {
  const match = RECAP_BLOCK.exec(text);
  if (!match) return { recap: null, details: text, headline: null };
  const recap = (match[1] ?? "").trim();
  const details = (text.slice(0, match.index) + "\n" + text.slice(match.index + match[0].length))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const firstLine = recap.split("\n").map((line) => line.trim()).find((line) => line.length > 0) ?? "";
  const headline = firstLine.replace(RECAP_BULLET, "").trim();
  return {
    recap,
    details,
    headline: headline ? Array.from(headline).slice(0, RECAP_HEADLINE_MAX_CHARS).join("") : null,
  };
}

/** Layout of the dashboard centre: the sign bands of the Simple theme, or the mixing console. */
export type DashboardTheme = "simple" | "advanced";

/** One of the two themes; anything else is the default one. */
export function normalizeDashboardTheme(value: unknown): DashboardTheme {
  return value === "advanced" ? "advanced" : "simple";
}
```

In `SessionRecord`, after `lastActivityAt`:

```ts
  /** When the status last changed. Null for a session discovered without it. */
  statusSince?: string | null;
  /** Duration of the last turn, approvals included. */
  lastTurnMs?: number | null;
  /** Cost of the session since its turns that reported a usage. */
  costUsd?: number | null;
  /** When the last recap of a task was received. Null when the last turn carried none. */
  recapAt?: string | null;
```

In `ScheduleRecord`, after `sessionId`:

```ts
  /** The session of the last run, once there was one. Computed, never stored. */
  lastSessionId?: string | null;
```

In `ThinnySettings`, after `assistantName`:

```ts
  /** Layout of the dashboard centre. */
  dashboardTheme: DashboardTheme;
```

In `DEFAULT_SETTINGS`, after `assistantName`:

```ts
  dashboardTheme: "simple",
```

- [ ] **Step 4: Run the test and see it pass**

Run: `bun test packages/shared/tests/recap.test.ts`
Expected: PASS, 5 tests.

- [ ] **Step 5: Types of the three packages**

Run: `bun run typecheck`
Expected: errors only where a `ThinnySettings` object is written without `dashboardTheme` (a test that builds its own settings). Fix each by spreading `DEFAULT_SETTINGS` or adding `dashboardTheme: "simple"`. Then run it again: no error.

---

### Task 2: The summary of a finished turn leads with the recap

**Files:**
- Modify: `packages/daemon/src/adapters/types.ts` (after `truncateSummary`, near line 212), `packages/daemon/src/adapters/claude.ts:522`, `packages/daemon/src/adapters/zcode.ts:336` and `:415`, `packages/daemon/src/adapters/hermes.ts:233` and `:400`, `packages/daemon/src/adapters/acp-client.ts:702`, `packages/daemon/src/assistant.ts:1085`
- Test: `packages/daemon/tests/task-recap.test.ts` (create)

**Interfaces:**
- Consumes: `splitRecap` from `@thinnytt/shared` (Task 1).
- Produces: `summarizeTurnOutput(text: string, maxLen?: number): string` from `packages/daemon/src/adapters/types.ts`.

- [ ] **Step 1: Write the failing test**

`packages/daemon/tests/task-recap.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { summarizeTurnOutput } from "../src/adapters/types";

describe("The summary of a finished turn", () => {
  test("leads with the recap when the agent wrote one", () => {
    const answer = "Analyse longue de la boîte.\n```recap\n- 12 messages ce matin.\n- 3 à traiter.\n```\nDétail technique.";
    expect(summarizeTurnOutput(answer)).toBe("12 messages ce matin.");
  });

  test("is the start of the answer when there is no recap", () => {
    expect(summarizeTurnOutput("Réponse directe, sans bloc.")).toBe("Réponse directe, sans bloc.");
    expect(summarizeTurnOutput("")).toBe("");
    expect(summarizeTurnOutput("x".repeat(400))).toHaveLength(180);
  });
});
```

- [ ] **Step 2: Run the test and see it fail**

Run: `bun test packages/daemon/tests/task-recap.test.ts`
Expected: FAIL, `summarizeTurnOutput is not a function`.

- [ ] **Step 3: Implement**

In `packages/daemon/src/adapters/types.ts`, after `truncateSummary`:

```ts
/** The summary of a finished turn: the headline of its recap when it wrote one, else the start of its answer. */
export function summarizeTurnOutput(text: string, maxLen = 180): string {
  return splitRecap(text).headline ?? truncateSummary(text, maxLen);
}
```

Add `splitRecap` to the import list of `@thinnytt/shared` at the top of that file.

In the four adapters (`claude.ts`, `zcode.ts`, `hermes.ts`, `acp-client.ts`), add `summarizeTurnOutput` to the import list of `./types` and replace every `truncateSummary(outputText || "Turn completed")` by `summarizeTurnOutput(outputText || "Turn completed")`. There are six such lines: `claude.ts:522`, `zcode.ts:336`, `zcode.ts:415`, `hermes.ts:233`, `hermes.ts:400`, `acp-client.ts:702`. The other calls of `truncateSummary` build an error line or a title and stay as they are.

Run: `grep -n 'truncateSummary(outputText' packages/daemon/src/adapters/*.ts`
Expected after the change: nothing.

In `packages/daemon/src/assistant.ts`, change the import line 14 to `import { summarizeTurnOutput, truncateSummary } from "./adapters/types";` and line 1085 to:

```ts
          step.lastOutput = summarizeTurnOutput(result.outputText || result.summary, 240);
```

- [ ] **Step 4: Run the tests**

Run: `bun test packages/daemon/tests/task-recap.test.ts` then `bun test packages/daemon/tests/adapters.test.ts`
Expected: PASS.

---

### Task 3: The closing note on an order launched without the user

**Files:**
- Create: `packages/daemon/src/task-recap.ts`
- Modify: `packages/daemon/src/orchestrator.ts` (signature near 688, prompt near 718, `deliverSchedule` near 1762 and 1777), `packages/daemon/src/assistant.ts:1080`
- Test: `packages/daemon/tests/task-recap.test.ts` (append)

**Interfaces:**
- Produces: `RECAP_NOTE: string`, `withRecapNote(prompt: string): string`; `sendMessageToSession(sessionId, prompt, options?: { autoSkills?: boolean; skipSkills?: readonly string[]; taskRecap?: boolean })`.

- [ ] **Step 1: Write the failing test**

Append to `packages/daemon/tests/task-recap.test.ts`:

```ts
import { afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentType } from "@thinnytt/shared";
import type { AgentAdapter, DiscoveredSession, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { RECAP_NOTE, withRecapNote } from "../src/task-recap";

/** Writes down the order of each turn and answers at once. */
class RecordingAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly opts: StartTurnOptions[] = [];

  constructor(agentType: AgentType, public readonly acceptsMcpServers?: boolean) {
    this.agentType = agentType;
  }

  public async detect() {
    return { agentType: this.agentType, installed: true, binaryPath: `/mock/${this.agentType}`, acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions(): Promise<DiscoveredSession[]> {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    this.opts.push(opts);
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({ ok: true, nativeSessionId: `native-${this.opts.length}`, outputText: "done", summary: "done" }),
    };
  }
}

describe("The closing note of a task", () => {
  let dir = "";
  let orchestrator: ThinnyOrchestrator | null = null;
  afterEach(async () => {
    if (orchestrator) await orchestrator.shutdown();
    orchestrator = null;
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = "";
  });

  const build = async () => {
    dir = mkdtempSync(join(tmpdir(), "thinny-recap-"));
    const db = new ThinnyDatabase(join(dir, "daemon.sqlite"));
    const claude = new RecordingAdapter("claude", true);
    // The other adapters are replaced too: left real, the discovery would read the sessions of this Mac.
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude, zcode: new RecordingAdapter("zcode"), hermes: new RecordingAdapter("hermes") },
    });
    await orchestrator.init();
    return { db, claude, orch: orchestrator };
  };

  test("is added to a scheduled order, never to a typed one", async () => {
    const { db, claude, orch } = await build();
    const task = orch.schedules.create({
      title: "Outlook",
      prompt: "Résume mes mails dans Outlook",
      agentType: "claude",
      timing: { kind: "once", at: "2099-01-01T08:00:00Z" },
    });
    const run = await orch.schedules.runNow(task.id);
    // The session of a run may be null: the test then fails on its first expectation.
    const sessionId = run && "sessionId" in run ? (run.sessionId ?? "") : "";
    // The skills of the base may brief the order first: the note is checked as its last words, not
    // against the bare order.
    const sent = claude.opts[0]?.prompt ?? "";
    expect(sent.startsWith("Résume mes mails dans Outlook")).toBe(true);
    expect(sent.endsWith(RECAP_NOTE)).toBe(true);
    // The transcript keeps the order as it was written.
    expect(db.listMessages(sessionId).find((message) => message.role === "user")?.content).toBe("Résume mes mails dans Outlook");

    // The first turn ends before the typed one goes.
    for (let tries = 0; tries < 100 && db.getSession(sessionId)?.status === "running"; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await orch.sendMessageToSession(sessionId, "et maintenant ?").turnPromise;
    const typed = claude.opts[1]?.prompt ?? "";
    expect(typed.startsWith("et maintenant ?")).toBe(true);
    expect(typed.includes("end your reply with a recap")).toBe(false);
  });
});
```

- [ ] **Step 2: Run the test and see it fail**

Run: `bun test packages/daemon/tests/task-recap.test.ts`
Expected: FAIL, cannot find `../src/task-recap`.

- [ ] **Step 3: Implement**

Create `packages/daemon/src/task-recap.ts`:

```ts
/**
 * The note added to an order launched without the user (a scheduled task, a step of a mission):
 * the agent then ends with a recap for someone who was away from the screen. A typed conversation
 * gets no note and keeps its direct answer.
 */
export const RECAP_NOTE = [
  "",
  "",
  "When the work is done, end your reply with a recap for someone who was away from the screen.",
  "Write it as a fenced code block whose language is `recap`, in the language of the order above, with 3 to 5 short lines:",
  "- what was done, in plain words",
  "- the result",
  "- what needs the person's attention, if anything",
  "No tool names, no file paths, no technical steps inside the block. Technical details may follow after the block.",
].join("\n");

/** The order as the agent reads it, closed by the note. */
export function withRecapNote(prompt: string): string {
  return `${prompt}${RECAP_NOTE}`;
}
```

In `packages/daemon/src/orchestrator.ts`:

1. Import: `import { withRecapNote } from "./task-recap";` next to the import of `./schedule-policy`.
2. Signature of `sendMessageToSession`:

```ts
  public sendMessageToSession(
    sessionId: string,
    prompt: string,
    options: { autoSkills?: boolean; skipSkills?: readonly string[]; taskRecap?: boolean } = {},
  ): { session: SessionRecord; turnPromise: Promise<TurnResult> } {
```

3. The prompt sent to the agent (near line 718):

```ts
    const scheduled = this.scheduledSessions.has(sessionId);
    const brief = computerUseMcp ? buildComputerUseBrief(withSkills, { scheduled }) : withSkills;
    // An order launched without the user ends with a recap for someone who was away.
    const effectivePrompt = options.taskRecap ? withRecapNote(brief) : brief;
```

4. In `deliverSchedule`, the two calls become:

```ts
          this.sendMessageToSession(existing.id, schedule.prompt, { taskRecap: true });
```

```ts
      this.sendMessageToSession(session.id, schedule.prompt, { taskRecap: true });
```

In `packages/daemon/src/assistant.ts`, line 1080:

```ts
        const { turnPromise } = this.orchestrator.sendMessageToSession(sessionId, currentPrompt, { taskRecap: true });
```

- [ ] **Step 4: Run the tests**

Run: `bun test packages/daemon/tests/task-recap.test.ts`, then `bun test packages/daemon/tests/computer-use-sessions.test.ts`, `bun test packages/daemon/tests/assistant.test.ts`
Expected: PASS everywhere (the denied tools are unchanged).

Found while executing, on 2026-12-05: eight assertions of two test files pin the exact text of a scheduled order, `computer-use-sessions.test.ts` (three) and `harness-commands-schedules.test.ts` (five). The note makes them false by construction. Each now expects `withRecapNote(<order>)` (or the order followed by `RECAP_NOTE`), with the same exact comparison as before, so each test still verifies what it verified: that nothing else rides along on a scheduled order.

Run: `grep -n "taskRecap: true" packages/daemon/src/orchestrator.ts packages/daemon/src/assistant.ts`
Expected: three lines (two in `deliverSchedule`, one in the mission loop).

---

### Task 4: The figures of a session and the last run of a task

**Files:**
- Modify: `packages/daemon/src/db.ts` (`SessionRow` near 68, `mapSessionRow` near 239, `CREATE TABLE sessions` near 508, migrations near 715, `createSession` insert near 925, `updateSession` near 1021, `updateSettings` near 1609), `packages/daemon/src/orchestrator.ts` (field near 159, turn start near 733, four end sites near 1001, 1033, 1109, 1140, one new method after line 1159), `packages/daemon/src/schedule.ts` (`presented`, near 165)
- Test: `packages/daemon/tests/session-figures.test.ts` (create)

**Interfaces:**
- Consumes: `splitRecap`, `normalizeDashboardTheme` (Task 1); the record fields of Task 1.
- Produces: `db.updateSession` accepts `statusSince`, `lastTurnMs`, `costUsd`, `recapAt` and dates every change of `status`; `ScheduleRecord.lastSessionId` filled by `schedules.list()`, `presented()` and the snapshot.

- [ ] **Step 1: Write the failing test**

`packages/daemon/tests/session-figures.test.ts`:

```ts
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentType, TurnUsage } from "@thinnytt/shared";
import type { AgentAdapter, DiscoveredSession, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";

/** Writes down its orders. Each turn answers with the next queued result and reports the queued usage. */
class ScriptedAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly opts: StartTurnOptions[] = [];
  public readonly answers: TurnResult[] = [];
  public usage: TurnUsage | null = null;

  constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect() {
    return { agentType: this.agentType, installed: true, binaryPath: `/mock/${this.agentType}`, acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions(): Promise<DiscoveredSession[]> {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    this.opts.push(opts);
    if (this.usage) opts.callbacks.onUsage?.(this.usage);
    const answer =
      this.answers.shift() ?? { ok: true, nativeSessionId: null, outputText: "done", summary: "done" };
    return { handle: { cancel: async () => undefined }, resultPromise: Promise.resolve(answer) };
  }
}

describe("What the daemon keeps on a session", () => {
  let dir = "";
  let orchestrator: ThinnyOrchestrator | null = null;
  afterEach(async () => {
    if (orchestrator) await orchestrator.shutdown();
    orchestrator = null;
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = "";
  });

  const build = async () => {
    dir = mkdtempSync(join(tmpdir(), "thinny-figures-"));
    const db = new ThinnyDatabase(join(dir, "daemon.sqlite"));
    const claude = new ScriptedAdapter("claude");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude, zcode: new ScriptedAdapter("zcode"), hermes: new ScriptedAdapter("hermes") },
    });
    await orchestrator.init();
    return { db, claude, orch: orchestrator };
  };

  test("dates a change of status, and only a change", async () => {
    const { db } = await build();
    const session = db.createSession({ projectId: null, projectName: "No project", agentType: "claude", cwd: join(dir, "p"), title: "t" });
    expect(session.statusSince).not.toBeNull();
    db.updateSession(session.id, { statusSince: "2020-01-01T00:00:00.000Z" });
    expect(db.updateSession(session.id, { title: "renamed" })?.statusSince).toBe("2020-01-01T00:00:00.000Z");
    expect(db.updateSession(session.id, { status: "running" })?.statusSince).not.toBe("2020-01-01T00:00:00.000Z");
  });

  test("keeps the duration, the cost and the recap of a finished turn", async () => {
    const { db, claude, orch } = await build();
    claude.usage = { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.29, model: "test", createdAt: new Date().toISOString() };
    claude.answers.push({ ok: true, nativeSessionId: "n1", outputText: "Analyse.\n```recap\n- Douze messages ce matin.\n```", summary: "Douze messages ce matin." });
    const first = await orch.createSession({ cwd: join(dir, "p"), prompt: "résume" });
    await first.turnPromise;
    const session = db.getSession(first.session.id)!;
    expect(session.status).toBe("completed");
    expect(session.lastSummary).toBe("Douze messages ce matin.");
    expect(typeof session.lastTurnMs).toBe("number");
    expect(session.costUsd).toBeCloseTo(0.29, 6);
    expect(session.recapAt).not.toBeNull();
    expect(session.statusSince).not.toBeNull();

    // A turn without a block clears the date of the recap; the cost adds up.
    claude.answers.push({ ok: true, nativeSessionId: "n1", outputText: "Réponse directe.", summary: "Réponse directe." });
    await orch.sendMessageToSession(first.session.id, "encore").turnPromise;
    const again = db.getSession(first.session.id)!;
    expect(again.recapAt).toBeNull();
    expect(again.costUsd).toBeCloseTo(0.58, 6);
  });

  test("gives a task the session of its last run", async () => {
    const { orch } = await build();
    const fresh = orch.schedules.create({ title: "A", prompt: "un", agentType: "claude", target: "new", timing: { kind: "once", at: "2099-01-01T08:00:00Z" } });
    expect(orch.schedules.list().find((item) => item.id === fresh.id)?.lastSessionId).toBeNull();
    const run = await orch.schedules.runNow(fresh.id);
    expect(orch.schedules.list().find((item) => item.id === fresh.id)?.lastSessionId).toBe(run && "sessionId" in run ? run.sessionId : undefined);
    expect(orch.getSnapshot().schedules?.find((item) => item.id === fresh.id)?.lastSessionId).toBe(run && "sessionId" in run ? run.sessionId : undefined);

    const reused = orch.schedules.create({ title: "B", prompt: "deux", agentType: "claude", timing: { kind: "once", at: "2099-01-01T08:00:00Z" } });
    const second = await orch.schedules.runNow(reused.id);
    expect(orch.schedules.list().find((item) => item.id === reused.id)?.lastSessionId).toBe(second && "sessionId" in second ? second.sessionId : undefined);
  });

  test("keeps a known theme only, in the settings", async () => {
    const { orch } = await build();
    expect(orch.updateSettings({ dashboardTheme: "advanced" }).dashboardTheme).toBe("advanced");
    expect(orch.updateSettings({ dashboardTheme: "neon" as never }).dashboardTheme).toBe("simple");
  });
});
```

- [ ] **Step 2: Run the test and see it fail**

Run: `bun test packages/daemon/tests/session-figures.test.ts`
Expected: FAIL on `statusSince` (undefined), on `lastTurnMs`, `costUsd`, `recapAt` and `lastSessionId`.

- [ ] **Step 3: Implement in the database**

In `packages/daemon/src/db.ts`:

1. `SessionRow`, after `last_activity_at`:

```ts
  status_since: string | null;
  last_turn_ms: number | null;
  cost_usd: number | null;
  recap_at: string | null;
```

2. `mapSessionRow`, after `lastActivityAt`:

```ts
    statusSince: row.status_since ?? null,
    lastTurnMs: row.last_turn_ms ?? null,
    costUsd: row.cost_usd ?? null,
    recapAt: row.recap_at ?? null,
```

3. `CREATE TABLE IF NOT EXISTS sessions`, after `last_activity_at TEXT,`:

```ts
        status_since TEXT,
        last_turn_ms INTEGER,
        cost_usd REAL,
        recap_at TEXT,
```

4. The migration list, after the `last_activity_at` line:

```ts
      "ALTER TABLE sessions ADD COLUMN status_since TEXT",
      "ALTER TABLE sessions ADD COLUMN last_turn_ms INTEGER",
      "ALTER TABLE sessions ADD COLUMN cost_usd REAL",
      "ALTER TABLE sessions ADD COLUMN recap_at TEXT",
```

5. `createSession`: add `status_since` to the column list of the INSERT (after `last_activity_at`), one more `?` to its VALUES, and `updatedAt` as its value (after `lastActivityAt` in the `run(...)` call).

6. `updateSession`: add `"statusSince" | "lastTurnMs" | "costUsd" | "recapAt"` to the `Pick`, and write the four columns:

```ts
    const now = new Date().toISOString();
    // The date of the status moves when the status changes, and only then.
    const statusSince =
      patch.status !== undefined && patch.status !== existing.status
        ? now
        : patch.statusSince !== undefined
          ? patch.statusSince
          : (existing.statusSince ?? null);
```

In the `UPDATE sessions SET ...` statement, after `last_activity_at = ?,`:

```ts
             status_since = ?,
             last_turn_ms = ?,
             cost_usd = ?,
             recap_at = ?,
```

In the `.run(...)` call, after the `lastActivityAt` argument:

```ts
        statusSince,
        patch.lastTurnMs !== undefined ? patch.lastTurnMs : (existing.lastTurnMs ?? null),
        patch.costUsd !== undefined ? patch.costUsd : (existing.costUsd ?? null),
        patch.recapAt !== undefined ? patch.recapAt : (existing.recapAt ?? null),
```

7. `updateSettings`, after the line that normalizes `assistantName`:

```ts
    // An unknown theme falls back to the default one.
    merged.dashboardTheme = normalizeDashboardTheme(merged.dashboardTheme);
```

Add `normalizeDashboardTheme` to the import list of `@thinnytt/shared` at the top.

- [ ] **Step 4: Implement in the orchestrator**

In `packages/daemon/src/orchestrator.ts`:

1. Add `splitRecap` to the import list of `@thinnytt/shared`.
2. Next to `private readonly scheduledSessions = new Set<string>();`:

```ts
  /** When the running turn of a session started, to measure its duration when it ends. */
  private readonly turnStartedAt = new Map<string, number>();
```

3. In `sendMessageToSession`, just before `this.clearProgressThrottle(sessionId);` that precedes the `status: "running"` update (near line 733):

```ts
    this.turnStartedAt.set(sessionId, Date.now());
```

4. After the closing brace of `sendMessageToSession` (after `return { session, turnPromise: wrappedPromise };` and its `};`), add:

```ts
  /** What a finished turn leaves on its session: its duration, the cost so far, and whether a recap came. */
  private closeTurnFigures(sessionId: string, finalOutput: string | null): Partial<SessionRecord> {
    const startedAt = this.turnStartedAt.get(sessionId);
    this.turnStartedAt.delete(sessionId);
    const usage = summarizeUsage(this.db.listTurnUsage(sessionId));
    return {
      lastTurnMs: startedAt === undefined ? null : Date.now() - startedAt,
      costUsd: usage.costUsd,
      recapAt: finalOutput !== null && splitRecap(finalOutput).recap ? new Date().toISOString() : null,
    };
  }
```

5. Four places end a turn with `this.db.updateSession(sessionId, { status: ..., progressText: null, lastSummary: ... })`. Add one line to each object literal, right after its `lastSummary` line:
   - the safety timeout (near 1001) and the two `catch` blocks (near 1033 and 1140): `...this.closeTurnFigures(sessionId, null),`
   - the end of a resolved turn (near 1109): `...this.closeTurnFigures(sessionId, finalOutput),`

- [ ] **Step 5: Implement in the schedules**

In `packages/daemon/src/schedule.ts`, replace `presented`:

```ts
  /** The task as the interface reads it: with the state of its folder and the session of its last run. */
  presented(schedule: ScheduleRecord): ScheduleRecord {
    const folder = this.folderOf(schedule);
    // The reused session, else the session of the newest run.
    const lastSessionId =
      schedule.target === "reuse" && schedule.sessionId
        ? schedule.sessionId
        : (this.host.db.listScheduleRuns(schedule.id, 1)[0]?.sessionId ?? null);
    return {
      ...schedule,
      folderMissing: folder !== null && !existsSync(folder),
      lastSessionId,
    };
  }
```

- [ ] **Step 6: Run the tests**

Run: `bun test packages/daemon/tests/session-figures.test.ts`, then `bun test packages/daemon/tests/db.test.ts`, `bun test packages/daemon/tests/harness-features.test.ts`, `bun test packages/daemon/tests/server.test.ts`
Expected: PASS.

- [ ] **Step 7: Types and whole daemon suite**

Run: `bun run typecheck`, then `bun run test`
Expected: no type error; every test passes.

### Task 5: Texts and the arrow icon of the interface

**Files:**
- Modify: `packages/ui/src/i18n.ts` (French dictionary after `contextTab` near line 402, English one after `contextTab` near 960), `packages/ui/src/components/Icons.tsx` (after `IconChevron`, near line 123)
- Test: `packages/ui/tests/dashboard-theme.test.tsx` (create)

**Interfaces:**
- Produces: the `TKey`s listed below; `IconArrowRight: React.FC<IconProps>`.

- [ ] **Step 0: Read the craft floor**

Read `/Users/anthonybailly/.zcode/skills/impeccable/reference/craft-floor.md`. Its quality floor, bans and reflexes bind every edit of Tasks 5 to 10.

- [ ] **Step 1: Write the failing test**

`packages/ui/tests/dashboard-theme.test.tsx` (first part; Tasks 8 and 9 append to it):

```tsx
import { describe, expect, test } from "bun:test";
import { dict, tr } from "../src/i18n";

describe("The texts of the recap and of the two themes", () => {
  test("exist in French and in English", () => {
    const keys = [
      "recap",
      "recapOrder",
      "recapEnded",
      "recapSeeDetail",
      "themeSimple",
      "themeAdvanced",
      "dashboardTheme",
      "bandWaits",
      "bandWaitsFor",
      "bandFailed",
      "bandFailedWith",
      "bandRunningWith",
      "since",
      "elapsedSeconds",
      "elapsedMinutes",
      "elapsedHours",
      "elapsedDays",
      "doneOne",
      "doneMany",
      "idleOne",
      "idleMany",
      "lastTurnDuration",
      "sessionCost",
      "scheduleLastRecap",
      "scheduleLastResult",
    ] as const;
    for (const key of keys) {
      expect(dict.fr[key], key).toBeDefined();
      expect(dict.en[key], key).toBeDefined();
    }
    expect(tr("fr", "recapSeeDetail")).toBe("Voir le détail");
    expect(tr("fr", "themeAdvanced")).toBe("Avancé");
    expect(tr("en", "bandFailedWith", { reason: "2 tests" })).toBe("Failed: 2 tests");
    expect(tr("fr", "doneMany", { n: 3 })).toBe("3 terminées");
  });
});
```

- [ ] **Step 2: Run the test and see it fail**

Run: `bun test packages/ui/tests/dashboard-theme.test.tsx`
Expected: FAIL on the first missing key (`recap`).

- [ ] **Step 3: Add the texts and the icon**

In `packages/ui/src/i18n.ts`, after the `contextTab:` line of the French dictionary:

```ts
    // Recap of a finished task and themes of the dashboard
    recap: "R\u00e9cap",
    recapOrder: "Ordre envoy\u00e9",
    recapEnded: "Termin\u00e9 \u00e0 {time}",
    recapSeeDetail: "Voir le d\u00e9tail",
    themeSimple: "Simple",
    themeAdvanced: "Avanc\u00e9",
    dashboardTheme: "Th\u00e8me du tableau de bord",
    bandWaits: "Attend ton accord",
    bandWaitsFor: "Attend ton accord : {tool}",
    bandFailed: "En \u00e9chec",
    bandFailedWith: "En \u00e9chec : {reason}",
    bandRunningWith: "En cours : {step}",
    since: "depuis",
    elapsedSeconds: "{n} s",
    elapsedMinutes: "{n} min",
    elapsedHours: "{n} h",
    elapsedDays: "{n} j",
    doneOne: "1 termin\u00e9e",
    doneMany: "{n} termin\u00e9es",
    idleOne: "1 inactive",
    idleMany: "{n} inactives",
    lastTurnDuration: "Dernier tour : {d}",
    sessionCost: "Co\u00fbt : {c}",
    scheduleLastRecap: "Dernier r\u00e9cap",
    scheduleLastResult: "Dernier r\u00e9sultat",
```

After the `contextTab:` line of the English dictionary:

```ts
    // Recap of a finished task and themes of the dashboard
    recap: "Recap",
    recapOrder: "Order sent",
    recapEnded: "Ended at {time}",
    recapSeeDetail: "See the detail",
    themeSimple: "Simple",
    themeAdvanced: "Advanced",
    dashboardTheme: "Dashboard theme",
    bandWaits: "Waiting for your approval",
    bandWaitsFor: "Waiting for your approval: {tool}",
    bandFailed: "Failed",
    bandFailedWith: "Failed: {reason}",
    bandRunningWith: "Running: {step}",
    since: "since",
    elapsedSeconds: "{n} s",
    elapsedMinutes: "{n} min",
    elapsedHours: "{n} h",
    elapsedDays: "{n} d",
    doneOne: "1 finished",
    doneMany: "{n} finished",
    idleOne: "1 idle",
    idleMany: "{n} idle",
    lastTurnDuration: "Last turn: {d}",
    sessionCost: "Cost: {c}",
    scheduleLastRecap: "Last recap",
    scheduleLastResult: "Last result",
```

In `packages/ui/src/components/Icons.tsx`, after `IconChevron`:

```tsx
export const IconArrowRight: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <line x1="3" y1="8" x2="12" y2="8" />
    <polyline points="8,4 12,8 8,12" />
  </svg>
);
```

- [ ] **Step 4: Run the test and see it pass**

Run: `bun test packages/ui/tests/dashboard-theme.test.tsx`
Expected: PASS.

---

### Task 6: The Récap tab of the inspector

**Files:**
- Create: `packages/ui/src/components/chat/recap.ts`, `packages/ui/src/components/RecapView.tsx`
- Modify: `packages/ui/src/components/SessionInspector.tsx`, `packages/ui/src/components/chat/MarkdownRenderer.tsx` (in `MarkdownCodeBlock`), `packages/ui/src/console.css` (new section at the end)
- Test: `packages/ui/tests/recap-helpers.test.ts` (create), `packages/ui/tests/recap-view.test.tsx` (create)

**Interfaces:**
- Consumes: `splitRecap` (Task 1), the keys `recap`, `recapOrder`, `recapEnded`, `recapSeeDetail`, `copy`, `copied` (Task 5), `IconArrowRight` (Task 5).
- Produces: `recapOfTranscript(turns: TranscriptTurn[], active: boolean): { recap: string; orderText: string } | null` (`active` is true while the session runs or sits on an error), `recapLines(recap: string): string[]`, `RecapView` with props `{ recap; orderText; endedAt: string | null; onSeeDetail: () => void }`; `InspectorTab` gains `"recap"`.

Verified on 2026-12-05 before this plan: `buildTranscript([order, answer])` gives one user turn and one agent turn, `turnText` keeps the fenced block whole, and `SessionInspector` renders statically with the props of the test below (the transcript shows its raw text there, the Markdown engine being lazy).

- [ ] **Step 1: Write the failing tests**

`packages/ui/tests/recap-helpers.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import type { SessionMessage } from "@thinnytt/shared";
import { recapLines, recapOfTranscript } from "../src/components/chat/recap";
import { buildTranscript } from "../src/components/chat/transcript";

let counter = 0;
function message(overrides: Partial<SessionMessage>): SessionMessage {
  counter += 1;
  return { id: `m${counter}`, sessionId: "s1", role: "assistant", kind: "text", content: "", createdAt: "2026-12-05T09:00:00.000Z", ...overrides };
}

const order = message({ role: "user", content: "Résume mes mails dans Outlook" });
const answer = message({
  content: "Analyse de la boîte.\n```recap\n- Douze messages ce matin.\n- Trois à traiter aujourd'hui.\n```\nDétail : quatre appels d'outils.",
});

describe("The recap of a finished task", () => {
  test("is read from the last turn, with the order that led to it", () => {
    expect(recapOfTranscript(buildTranscript([order, answer]), false)).toEqual({
      recap: "- Douze messages ce matin.\n- Trois à traiter aujourd'hui.",
      orderText: "Résume mes mails dans Outlook",
    });
  });

  test("is absent while the session runs or sits on an error, or when the agent wrote no block", () => {
    expect(recapOfTranscript(buildTranscript([order, answer]), true)).toBeNull();
    const direct = message({ content: "Réponse directe." });
    expect(recapOfTranscript(buildTranscript([order, direct]), false)).toBeNull();
  });

  test("reads its lines without their bullets", () => {
    expect(recapLines("- Un.\n\n2. Deux.\n* Trois.")).toEqual(["Un.", "Deux.", "Trois."]);
    expect(recapLines("  ")).toEqual([]);
  });
});
```

`packages/ui/tests/recap-view.test.tsx`:

```tsx
import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SessionMessage, SessionRecord } from "@thinnytt/shared";
import { RecapView } from "../src/components/RecapView";
import { SessionInspector } from "../src/components/SessionInspector";
import { LangProvider } from "../src/i18n";

function render(lang: "fr" | "en", element: ReactElement): string {
  return renderToStaticMarkup(createElement(LangProvider, { lang }, element));
}

function message(id: string, role: "user" | "assistant", content: string): SessionMessage {
  return { id, sessionId: "s1", role, kind: "text", content, createdAt: "2026-12-05T09:00:00.000Z" };
}

const session: SessionRecord = {
  id: "s1",
  projectId: null,
  projectName: "ThinnyTT",
  agentType: "claude",
  nativeSessionId: null,
  cwd: "/tmp",
  worktreePath: null,
  title: "Test",
  status: "completed",
  origin: "managed",
  lastSummary: "Douze messages ce matin.",
  missionId: null,
  closedAt: null,
  archivedAt: null,
  createdAt: "2026-12-05T08:27:00.000Z",
  updatedAt: "2026-12-05T08:30:22.000Z",
  recapAt: "2026-12-05T08:30:22.000Z",
};

const noop = () => undefined;

function renderInspector(messages: SessionMessage[]): string {
  return render(
    "fr",
    createElement(SessionInspector, {
      session,
      messages,
      approvals: [],
      diff: "",
      streamingText: "",
      onCancelSession: noop,
      onRetrySession: noop,
      onCloseSession: noop,
      onReopenSession: noop,
      onArchiveSession: noop,
      onResolveApproval: noop,
    })
  );
}

describe("The recap of a finished task in the inspector", () => {
  test("shows the order, the end time and the lines, with two actions", () => {
    const html = render(
      "fr",
      createElement(RecapView, {
        recap: "- Douze messages ce matin.\n- Trois à traiter aujourd'hui.",
        orderText: "Résume mes mails dans Outlook",
        endedAt: "2026-12-05T08:30:22.000Z",
        onSeeDetail: noop,
      })
    );
    expect(html).toContain("Récap");
    expect(html).toContain("Ordre envoyé");
    expect(html).toContain("Résume mes mails dans Outlook");
    expect(html).toContain("Terminé à ");
    expect(html).toContain("Douze messages ce matin.");
    // The bullets are gone: each line reads as a sentence.
    expect(html).not.toContain("- Douze");
    expect(html).toContain("Voir le détail");
    expect(html).toContain("Copier");
    expect(html).not.toContain("<ul");
  });

  test("offers a Récap tab only when the last turn carries a recap", () => {
    const order = message("m1", "user", "Résume mes mails dans Outlook");
    const withBlock = message("m2", "assistant", "Analyse.\n```recap\n- Douze messages ce matin.\n```\nDétail.");
    const direct = message("m3", "assistant", "Réponse directe.");
    expect(renderInspector([order, withBlock])).toMatch(/role="tab"[^>]*>Récap<\/button>/);
    expect(renderInspector([order, direct])).not.toContain(">Récap</button>");
  });
});
```

- [ ] **Step 2: Run the tests and see them fail**

Run: `bun test packages/ui/tests/recap-helpers.test.ts packages/ui/tests/recap-view.test.tsx`
Expected: FAIL, cannot find `../src/components/chat/recap` and `../src/components/RecapView`.

- [ ] **Step 3: Create the helpers and the view**

`packages/ui/src/components/chat/recap.ts`:

```ts
import { splitRecap } from "@thinnytt/shared";
import { turnText, type TranscriptTurn } from "./transcript";

/** The recap of the last finished turn of a session, when its agent wrote one. */
export interface SessionRecap {
  /** The lines of the recap, as the agent wrote them. */
  recap: string;
  /** The order that led to it, as typed or planned. */
  orderText: string;
}

/**
 * Reads the recap of the last turn. `active` is true while the session runs (its turn is not
 * finished) or sits on an error (it opens on its error, as today): no recap then.
 */
export function recapOfTranscript(turns: TranscriptTurn[], active: boolean): SessionRecap | null {
  if (active) return null;
  const last = turns[turns.length - 1];
  if (!last || last.type !== "agent") return null;
  const { recap } = splitRecap(turnText(last));
  if (!recap) return null;
  let orderText = "";
  for (let index = turns.length - 2; index >= 0; index -= 1) {
    const turn = turns[index];
    if (turn && turn.type === "user") {
      orderText = turn.text;
      break;
    }
  }
  return { recap, orderText };
}

const BULLET = /^\s*(?:[-*+]|\d+[.)])\s+/;

/** The lines of a recap as they read: trimmed, without their bullets, no empty line. */
export function recapLines(recap: string): string[] {
  return recap
    .split("\n")
    .map((line) => line.replace(BULLET, "").trim())
    .filter((line) => line.length > 0);
}
```

`packages/ui/src/components/RecapView.tsx`:

```tsx
import React, { useEffect, useRef, useState } from "react";
import { copyText } from "../api";
import { useT } from "../i18n";
import { IconArrowRight, IconCheck, IconCopy } from "./Icons";
import { recapLines } from "./chat/recap";
import { formatClock } from "./chat/transcript";

const COPY_RESET_MS = 1600;

interface RecapViewProps {
  /** The lines of the recap, as the agent wrote them. */
  recap: string;
  /** The order that led to it. */
  orderText: string;
  /** When the recap was received. */
  endedAt: string | null;
  /** Opens the transcript on the final answer. */
  onSeeDetail: () => void;
}

/** What a task did, for someone who was away: the recap alone, the detail one click away. */
export const RecapView: React.FC<RecapViewProps> = ({ recap, orderText, endedAt, onSeeDetail }) => {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (resetTimer.current) clearTimeout(resetTimer.current);
    },
    []
  );

  const copy = async () => {
    if (!(await copyText(recap))) return;
    setCopied(true);
    if (resetTimer.current) clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => setCopied(false), COPY_RESET_MS);
  };

  const clock = endedAt ? formatClock(endedAt) : "";

  return (
    <section className="recap" aria-label={t("recap")}>
      <h3 className="recap-title">{t("recap")}</h3>
      {orderText && (
        <p className="recap-order">
          <span>{t("recapOrder")}</span>
          {orderText}
        </p>
      )}
      {clock && <p className="recap-ended">{t("recapEnded", { time: clock })}</p>}
      <div className="recap-lines">
        {recapLines(recap).map((line, index) => (
          <p key={index}>{line}</p>
        ))}
      </div>
      <div className="recap-actions">
        <button type="button" className="btn btn-sm" onClick={onSeeDetail}>
          {t("recapSeeDetail")}
          <IconArrowRight size={12} />
        </button>
        <button type="button" className="btn btn-sm" onClick={() => void copy()}>
          {copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
          <span>{copied ? t("copied") : t("copy")}</span>
        </button>
      </div>
    </section>
  );
};
```

- [ ] **Step 4: Add the tab to the inspector**

In `packages/ui/src/components/SessionInspector.tsx`:

1. Imports: `import { RecapView } from "./RecapView";` and `import { recapOfTranscript } from "./chat/recap";`
2. `export type InspectorTab = "recap" | "transcript" | "tasks" | "diff" | "context";`
3. After `const [tab, setTab] = useState<InspectorTab>("transcript");`:

```ts
  // True while the recap may open by itself: until the reader chooses a tab, or the session runs.
  const [tabAuto, setTabAuto] = useState(false);
```

4. The effect on `session?.id` (lines 164 to 168 today) gains one line, and the passage from `const isRunning` to `const deliverables` (lines 170 to 175) is followed by four new declarations. The whole passage reads:

```ts
  useEffect(() => {
    setTab("transcript");
    setPinned(true);
    pinnedRef.current = true;
    // A session at rest may open on its recap; a running one keeps its transcript.
    setTabAuto(session?.status !== "running" && session?.status !== "error");
  }, [session?.id]);

  const isRunning = session?.status === "running";
  const turns = useMemo(
    () => buildTranscript(messages, { thinking: streamingThinking, text: streamingText, running: isRunning }),
    [messages, streamingThinking, streamingText, isRunning]
  );
  const deliverables = useMemo(() => deliverablesOf(diff), [diff]);
  // No recap while the turn runs, and none for a session that sits on its error.
  const noRecap = isRunning || session?.status === "error";
  const recap = useMemo(() => recapOfTranscript(turns, noRecap), [turns, noRecap]);

  // The recap opens by itself when the session has one, as long as the reader chose nothing.
  useEffect(() => {
    if (tabAuto && recap && tab === "transcript") {
      setTab("recap");
      setTabAuto(false);
    }
  }, [tabAuto, recap, tab]);

  // A turn that starts under the reader's eyes never pulls them away from the tab they read.
  useEffect(() => {
    if (noRecap) setTabAuto(false);
  }, [noRecap]);

  // A recap that disappears while its tab is read (the session runs again, or fails) sends the
  // reader back to the transcript: no tab stays selected once its content is gone.
  useEffect(() => {
    if (tab === "recap" && !recap) setTab("transcript");
  }, [tab, recap]);
```

These hooks stay above the early return of a missing session (line 227 today). The opening by itself lives in an effect, so no static test can show it: the capture `simple.png` of Task 11 is its proof (the session `s-test` opens on its Récap tab).

6. The list of tabs:

```ts
  const tabs: { id: InspectorTab; label: string }[] = [
    ...(recap ? [{ id: "recap" as const, label: t("recap") }] : []),
    { id: "transcript", label: t("transcript") },
    { id: "tasks", label: t("tasks") },
    { id: "diff", label: t("diff") },
    { id: "context", label: t("contextTab") },
  ];
```

7. The click of a tab button: `onClick={() => { setTabAuto(false); setTab(entry.id); }}`
8. The `aria-label` of the body gets one more case at the top: `tab === "recap" ? t("recap") : tab === "transcript" ? ...`
9. The body, first branch before `tab === "diff" ? (`:

```tsx
            {tab === "recap" && recap ? (
              <RecapView
                recap={recap.recap}
                orderText={recap.orderText}
                endedAt={session.recapAt ?? null}
                onSeeDetail={() => setTab("transcript")}
              />
            ) : tab === "diff" ? (
```

- [ ] **Step 5: Draw the block in the transcript**

In `packages/ui/src/components/chat/MarkdownRenderer.tsx`, inside `MarkdownCodeBlock`, right after `const code = hastText(node).replace(/\n$/, "");`:

```tsx
  // The recap of a task reads in the normal type, not as code. The lines come from the one
  // helper that strips their bullets.
  if (language === "recap") {
    return (
      <div className="recap-inline">
        <div className="recap-inline-label">{t("recap")}</div>
        {recapLines(code).map((line, index) => (
          <p key={index}>{line}</p>
        ))}
      </div>
    );
  }
```

with `import { recapLines } from "./recap";` among the imports of that file (`recap.ts` depends only on the shared package and on `./transcript`, so no cycle).

- [ ] **Step 6: Styles**

Append to `packages/ui/src/console.css`:

```css
/* ============ Recap of a finished task ============ */
.recap {
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
}

.recap-title {
  margin: 0;
  font-size: var(--fs-16);
  font-weight: 600;
}

.recap-order,
.recap-ended {
  margin: 0;
  font-size: var(--fs-12);
  color: var(--console-text-faint);
}

.recap-order {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.recap-order span {
  margin-right: var(--sp-1);
  font-weight: 600;
}

.recap-lines {
  margin: var(--sp-2) 0;
  max-width: 72ch;
}

.recap-lines p {
  margin: 0 0 var(--sp-2);
  font-size: var(--fs-16);
  line-height: 1.6;
}

.recap-actions {
  display: flex;
  gap: var(--sp-2);
}

.recap-actions .btn {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-1);
}

.recap-inline {
  margin: var(--sp-2) 0;
  padding: var(--sp-2) var(--sp-4);
  background: var(--console-well);
  border: 1px solid var(--console-line);
  border-radius: var(--radius);
}

.recap-inline-label {
  font-size: var(--fs-11);
  font-weight: 600;
  color: var(--console-text-faint);
}

.recap-inline p {
  margin: var(--sp-1) 0 0;
  font-size: var(--fs-14);
  line-height: 1.6;
}
```

- [ ] **Step 7: Run the tests**

Run: `bun test packages/ui/tests/recap-helpers.test.ts packages/ui/tests/recap-view.test.ts packages/ui/tests/chat-helpers.test.ts`
Expected: PASS.

---

### Task 7: The last recap in the list of scheduled tasks

**Files:**
- Modify: `packages/ui/src/components/SchedulesPanel.tsx` (imports, `SchedulesPanelProps`, `ScheduleRowProps`, the destructuring of both components, the `<ScheduleRow` call, the article), `packages/ui/src/App.tsx` (the `<SchedulesPanel` call, near line 721)
- Test: `packages/ui/tests/schedule-recap.test.tsx` (create)

**Interfaces:**
- Consumes: `ScheduleRecord.lastSessionId`, `SessionRecord.recapAt` (Tasks 1 and 4); the keys `scheduleLastRecap`, `scheduleLastResult`, `open` (Task 5).
- Produces: `SchedulesPanelProps.sessions?: UiSession[]`, `SchedulesPanelProps.onOpenSession?: (sessionId: string) => void`.

- [ ] **Step 1: Write the failing test**

`packages/ui/tests/schedule-recap.test.tsx`:

```tsx
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ScheduleRecord, SessionRecord } from "@thinnytt/shared";
import { SchedulesPanel } from "../src/components/SchedulesPanel";
import { LangProvider } from "../src/i18n";

const schedule: ScheduleRecord = {
  id: "task-1",
  title: "Test",
  prompt: "Recap de mes emails dans Outlook",
  agentType: "claude",
  projectId: null,
  cwd: null,
  timing: { kind: "daily", time: "07:26" },
  target: "reuse",
  enabled: true,
  sessionId: "s1",
  lastSessionId: "s1",
  lastRunAt: "2026-12-05T08:26:59.000Z",
  nextRunAt: "2026-12-06T06:26:00.000Z",
  runCount: 8,
  createdAt: "2026-12-02T08:00:00.000Z",
  updatedAt: "2026-12-05T08:26:59.000Z",
};

const session: SessionRecord = {
  id: "s1",
  projectId: null,
  projectName: "No project",
  agentType: "claude",
  nativeSessionId: null,
  cwd: "/tmp",
  worktreePath: null,
  title: "Test",
  status: "completed",
  origin: "managed",
  lastSummary: "12 messages dans ta boîte, 3 à traiter aujourd’hui",
  missionId: null,
  closedAt: null,
  archivedAt: null,
  createdAt: "2026-12-02T08:00:00.000Z",
  updatedAt: "2026-12-05T08:30:22.000Z",
  recapAt: "2026-12-05T08:30:22.000Z",
};

function render(sessions: SessionRecord[]): string {
  return renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang: "fr" },
      createElement(SchedulesPanel, {
        schedules: [schedule],
        projects: [],
        defaultAgent: "claude",
        onChanged: async () => undefined,
        onError: () => undefined,
        sessions,
        onOpenSession: () => undefined,
      })
    )
  );
}

describe("The last recap of a scheduled task", () => {
  test("is shown under the last run, with a button that opens the session", () => {
    const html = render([session]);
    // A typographic apostrophe: a static render writes a straight one as an escaped sequence.
    expect(html).toContain("Dernier récap : 12 messages dans ta boîte, 3 à traiter aujourd’hui");
    expect(html).toMatch(/<button[^>]*>Ouvrir<\/button>/);
  });

  test("says last result when the agent wrote no recap, and nothing without a session", () => {
    expect(render([{ ...session, recapAt: null }])).toContain("Dernier résultat : 12 messages dans ta boîte");
    expect(render([])).not.toContain("Dernier récap");
    expect(render([{ ...session, lastSummary: "" }])).not.toContain("Dernier résultat");
  });
});
```

- [ ] **Step 2: Run the test and see it fail**

Run: `bun test packages/ui/tests/schedule-recap.test.tsx`
Expected: FAIL, the article does not contain "Dernier récap".

- [ ] **Step 3: Implement**

In `packages/ui/src/components/SchedulesPanel.tsx`:

1. Import: `import { api, type CreateScheduleInput, type UiSession } from "../api";`
2. `ScheduleRowProps` gains:

```ts
  /** The session of the last run, when it is still listed. */
  lastSession?: UiSession;
  onOpenSession?: (sessionId: string) => void;
```

3. `SchedulesPanelProps` gains:

```ts
  /** Every session, to show the recap of the last run of a task. */
  sessions?: UiSession[];
  onOpenSession?: (sessionId: string) => void;
```

4. Destructure `lastSession` and `onOpenSession` in `ScheduleRow`, `sessions` and `onOpenSession` in `SchedulesPanel`.
5. In the article, right after the `{schedule.lastRunAt && ( ... )}` paragraph:

```tsx
        {lastSession && lastSession.lastSummary.trim() !== "" && (
          <p className="sched-meta">
            {t(lastSession.recapAt ? "scheduleLastRecap" : "scheduleLastResult")} : {lastSession.lastSummary}
            {onOpenSession && (
              <>
                {" "}
                <button type="button" className="mini-btn" onClick={() => onOpenSession(lastSession.id)}>
                  {t("open")}
                </button>
              </>
            )}
          </p>
        )}
```

6. At the `<ScheduleRow` call of the panel, add:

```tsx
                  lastSession={sessions?.find((item) => item.id === schedule.lastSessionId)}
                  onOpenSession={onOpenSession}
```

In `packages/ui/src/App.tsx`, the `<SchedulesPanel` call gains:

```tsx
        sessions={sessions}
        onOpenSession={handleSelectSession}
```

- [ ] **Step 4: Run the tests**

Run: `bun test packages/ui/tests/schedule-recap.test.tsx packages/ui/tests/schedule-helpers.test.ts`
Expected: PASS.

---

### Task 8: The Simple theme, sign bands

**Files:**
- Create: `packages/ui/src/simpleBoard.ts`, `packages/ui/src/components/SimpleBoard.tsx`
- Modify: `packages/ui/src/console.css` (new section at the end), `packages/ui/tests/dashboard-theme.test.tsx` (append)
- Test: the appended file

**Interfaces:**
- Consumes: `SessionRecord.statusSince` (Tasks 1 and 4); the keys `bandWaits`, `bandWaitsFor`, `bandFailed`, `bandFailedWith`, `bandRunningWith`, `running`, `since`, `elapsedSeconds` to `elapsedDays`, `doneOne`, `doneMany`, `idleOne`, `idleMany`, `open`, `retry`, `retrying`, `archive` (Task 5); `IconArrowRight` (Task 5), `IconChevron`.
- Produces: `BandState = "waiting" | "failed" | "running"`; `Band { session: UiSession; state: BandState }`; `orderBands(sessions: UiSession[]): Band[]`; `foldedSessions(sessions: UiSession[]): UiSession[]`; `formatElapsed(ms: number, lang: UiLang, t: Translate): string`; `SimpleBoard` with props `{ sessions; approvals; selectedSessionId; lang; retryingSessions; onSelectSession; onRetrySession; onArchiveSession }`.

- [ ] **Step 1: Write the failing tests**

Append to `packages/ui/tests/dashboard-theme.test.tsx` (add these imports at the top: `createElement` and `type ReactElement` from `react`, `renderToStaticMarkup` from `react-dom/server`, `type ApprovalRequest, type SessionRecord, type SessionStatus` from `@thinnytt/shared`, `SimpleBoard` from `../src/components/SimpleBoard`, `foldedSessions, formatElapsed, orderBands` from `../src/simpleBoard`, `type UiSession` from `../src/api`, and `LangProvider` from `../src/i18n` by extending the existing import line to `import { dict, LangProvider, tr } from "../src/i18n"`, since a name is never imported twice in that file):

```tsx
function session(id: string, status: SessionStatus, overrides: Partial<SessionRecord> = {}): UiSession {
  return {
    id,
    projectId: null,
    projectName: "ThinnyTT",
    agentType: "claude",
    nativeSessionId: null,
    cwd: "/tmp",
    worktreePath: null,
    title: id,
    status,
    origin: "managed",
    lastSummary: "",
    missionId: null,
    closedAt: null,
    archivedAt: null,
    createdAt: "2026-12-05T08:00:00.000Z",
    updatedAt: "2026-12-05T09:00:00.000Z",
    lastActivityAt: "2026-12-05T09:00:00.000Z",
    statusSince: "2026-12-05T08:30:00.000Z",
    ...overrides,
  };
}

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

function renderBoard(sessions: UiSession[], approvals: ApprovalRequest[] = []): string {
  return renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang: "fr" },
      createElement(SimpleBoard, {
        sessions,
        approvals,
        selectedSessionId: null,
        lang: "fr",
        retryingSessions: {},
        onSelectSession: () => undefined,
        onRetrySession: () => undefined,
        onArchiveSession: () => undefined,
      })
    )
  );
}

describe("The Simple theme of the dashboard", () => {
  test("puts what waits for the reader first, then the failures, then what runs, the most recent first", () => {
    const bands = orderBands([
      session("run-old", "running", { statusSince: "2026-12-05T08:00:00.000Z" }),
      session("failed", "error", { statusSince: "2026-12-05T08:10:00.000Z" }),
      session("run-new", "running", { statusSince: "2026-12-05T08:50:00.000Z" }),
      session("waiting", "waiting_approval", { statusSince: "2026-12-05T08:20:00.000Z" }),
      session("done", "completed"),
    ]);
    expect(bands.map((band) => `${band.state}:${band.session.id}`)).toEqual([
      "waiting:waiting",
      "failed:failed",
      "running:run-new",
      "running:run-old",
    ]);
    expect(foldedSessions([session("idle", "idle"), session("done", "completed")]).map((item) => item.id)).toEqual([
      "idle",
      "done",
    ]);
  });

  test("says how long a state has lasted", () => {
    expect(formatElapsed(20_000, "fr", (key, vars) => tr("fr", key, vars))).toBe("20 s");
    expect(formatElapsed(4 * 60_000, "fr", (key, vars) => tr("fr", key, vars))).toBe("4 min");
    expect(formatElapsed(3 * 3_600_000, "en", (key, vars) => tr("en", key, vars))).toBe("3 h");
    expect(formatElapsed(2 * 86_400_000, "fr", (key, vars) => tr("fr", key, vars))).toBe("2 j");
  });

  test("draws a band per session that needs the reader, and one line for the others", () => {
    const html = renderBoard(
      [
        session("waiting", "waiting_approval", { title: "Refactor de la passe ZCode", statusSince: minutesAgo(4) }),
        session("failed", "error", { title: "Passe de tests", statusSince: minutesAgo(18), lastSummary: "Error: 2 tests échouent" }),
        session("running", "running", { title: "Sync des compétences", statusSince: minutesAgo(2), progressText: "lit le dossier skills" }),
        session("done", "completed", { title: "Test", lastSummary: "12 messages dans ta boîte" }),
        session("idle", "idle", { title: "BANANA" }),
      ],
      [
        {
          id: "ap-1",
          sessionId: "waiting",
          agentType: "claude",
          toolName: "computer_write",
          description: "écrit adapters/zcode.ts",
          payloadJson: "{}",
          status: "pending",
          createdAt: "2026-12-05T08:30:00.000Z",
          resolvedAt: null,
        },
      ]
    );
    expect((html.match(/class="band is-/g) ?? []).length).toBe(3);
    expect(html).toContain("Attend ton accord : computer_write");
    expect(html).toContain("En échec : 2 tests échouent");
    expect(html).toContain("En cours : lit le dossier skills");
    expect(html).toMatch(/\d+ min<\/b><span>depuis<\/span>/);
    expect(html).toContain("1 terminée · 1 inactive");
    // Every action stays visible at rest: one Ouvrir per band, Relancer for the failure.
    expect((html.match(/>Ouvrir<\/button>/g) ?? []).length).toBe(3);
    expect((html.match(/>Réessayer<\/button>/g) ?? []).length).toBe(1);
    // The finished and idle sessions wait under the line, folded.
    expect(html).not.toContain("12 messages dans ta boîte");
  });
});
```

- [ ] **Step 2: Run the test and see it fail**

Run: `bun test packages/ui/tests/dashboard-theme.test.tsx`
Expected: FAIL, cannot find `../src/simpleBoard` and `../src/components/SimpleBoard`.

- [ ] **Step 3: Create the helpers**

`packages/ui/src/simpleBoard.ts`:

```ts
import type { UiSession } from "./api";
import { getSessionActivityMs } from "./projectUtils";
import type { Translate } from "./components/chat/transcript";
import type { UiLang } from "./i18n";

/** The three states that give a session a band of its own. */
export type BandState = "waiting" | "failed" | "running";

export interface Band {
  session: UiSession;
  state: BandState;
}

const STATE_RANK: Record<BandState, number> = { waiting: 0, failed: 1, running: 2 };

export function bandStateOf(session: UiSession): BandState | null {
  if (session.status === "waiting_approval") return "waiting";
  if (session.status === "error") return "failed";
  if (session.status === "running") return "running";
  return null;
}

/** When the state of a session began: the date the daemon keeps, else its last activity. */
export function stateStartMs(session: UiSession): number {
  const iso = session.statusSince || session.lastActivityAt || session.updatedAt || session.createdAt;
  const ms = Date.parse(iso ?? "");
  return Number.isNaN(ms) ? 0 : ms;
}

/** The bands of the board: what waits for the reader, then the failures, then what runs; the most recent first. */
export function orderBands(sessions: UiSession[]): Band[] {
  return sessions
    .map((session) => ({ session, state: bandStateOf(session) }))
    .filter((band): band is Band => band.state !== null)
    .sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state] || stateStartMs(b.session) - stateStartMs(a.session));
}

/** The other open sessions, finished or idle, listed under one quiet line, the latest first. */
export function foldedSessions(sessions: UiSession[]): UiSession[] {
  return sessions
    .filter((session) => bandStateOf(session) === null)
    .sort((a, b) => getSessionActivityMs(b) - getSessionActivityMs(a));
}

/** How long a state has lasted, in one short figure: "20 s", "4 min", "3 h", "2 j". */
export function formatElapsed(ms: number, lang: UiLang, t: Translate): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return t("elapsedSeconds", { n: seconds });
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return t("elapsedMinutes", { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("elapsedHours", { n: hours });
  return t("elapsedDays", { n: Math.floor(hours / 24) });
}
```

`Translate` is exported by `./components/chat/transcript` (line 150 of that file).

- [ ] **Step 4: Create the component**

`packages/ui/src/components/SimpleBoard.tsx`:

```tsx
import React, { useEffect, useState } from "react";
import type { ApprovalRequest } from "@thinnytt/shared";
import type { UiSession } from "../api";
import { useT, type UiLang } from "../i18n";
import { AGENT_LABELS, formatRelativeTime } from "../projectUtils";
import { foldedSessions, formatElapsed, orderBands, stateStartMs } from "../simpleBoard";
import { IconArrowRight, IconChevron } from "./Icons";

/** The figures of the bands follow the clock while the board is shown. */
const CLOCK_TICK_MS = 30_000;

export interface SimpleBoardProps {
  /** The open sessions, the ones the channel strips would show. */
  sessions: UiSession[];
  approvals: ApprovalRequest[];
  selectedSessionId: string | null;
  lang: UiLang;
  retryingSessions: Record<string, boolean>;
  onSelectSession: (sessionId: string) => void;
  onRetrySession: (sessionId: string) => void | Promise<void>;
  onArchiveSession: (sessionId: string) => void | Promise<void>;
}

/** The start of an error as the daemon writes it, without its prefix. */
function errorReason(summary: string): string {
  return summary.replace(/^(?:Error|Erreur)\s*:\s*/i, "").trim();
}

function firstLine(text: string | null | undefined): string {
  return (text ?? "").split("\n").find((line) => line.trim().length > 0)?.trim() ?? "";
}

export const SimpleBoard: React.FC<SimpleBoardProps> = ({
  sessions,
  approvals,
  selectedSessionId,
  lang,
  retryingSessions,
  onSelectSession,
  onRetrySession,
  onArchiveSession,
}) => {
  const t = useT();
  const [folded, setFolded] = useState(true);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const bands = orderBands(sessions);
  const others = foldedSessions(sessions);
  const doneCount = others.filter((session) => session.status === "completed").length;
  const idleCount = others.length - doneCount;
  const foldLabel = [
    doneCount === 1 ? t("doneOne") : t("doneMany", { n: doneCount }),
    idleCount === 1 ? t("idleOne") : t("idleMany", { n: idleCount }),
  ]
    .filter((_, index) => (index === 0 ? doneCount > 0 : idleCount > 0))
    .join(" · ");

  if (sessions.length === 0) {
    return (
      <div className="strips-empty">
        <div className="slime-blob is-idle" aria-hidden="true" />
        <p>{t("noOpenSessions")}</p>
      </div>
    );
  }

  // The section around the board already carries the title of the centre as its label.
  return (
    <div className="board">
      {bands.map(({ session, state }) => {
        const title = session.title?.trim() || t("untitledSession");
        const project = session.projectName?.trim() || t("noProject");
        const approval = approvals.find(
          (item) => item.sessionId === session.id && item.status === "pending"
        );
        let sentence = "";
        if (state === "waiting") {
          sentence = approval ? t("bandWaitsFor", { tool: approval.toolName }) : t("bandWaits");
        } else if (state === "failed") {
          const reason = errorReason(session.lastSummary);
          sentence = reason ? t("bandFailedWith", { reason }) : t("bandFailed");
        } else {
          const step = firstLine(session.progressText);
          sentence = step ? t("bandRunningWith", { step }) : t("running");
        }
        const sub = `${sentence} · ${project} · ${AGENT_LABELS[session.agentType]}`;
        const selected = session.id === selectedSessionId;
        return (
          <article key={session.id} className={`band is-${state}${selected ? " is-sel" : ""}`}>
            <button
              type="button"
              className="band-hit"
              onClick={() => onSelectSession(session.id)}
              aria-pressed={selected}
            >
              <span className="band-arrow" aria-hidden="true">
                <IconArrowRight size={16} />
              </span>
              <span className="band-time">
                <b>{formatElapsed(now - stateStartMs(session), lang, t)}</b>
                <span>{t("since")}</span>
              </span>
              <span className="band-text">
                <span className="band-title" title={title}>
                  {title}
                </span>
                <span className="band-sub" title={sub}>
                  {sub}
                </span>
              </span>
            </button>
            <div className="band-actions">
              {state === "failed" && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={Boolean(retryingSessions[session.id])}
                  onClick={() => void onRetrySession(session.id)}
                >
                  {retryingSessions[session.id] ? t("retrying") : t("retry")}
                </button>
              )}
              <button type="button" className="btn btn-sm" onClick={() => onSelectSession(session.id)}>
                {t("open")}
              </button>
            </div>
          </article>
        );
      })}
      {others.length > 0 && (
        <div className="board-fold">
          <button
            type="button"
            className="board-fold-toggle"
            aria-expanded={!folded}
            onClick={() => setFolded((value) => !value)}
          >
            <IconChevron size={12} open={!folded} />
            <span>{foldLabel}</span>
          </button>
          {!folded &&
            others.map((session) => {
              const title = session.title?.trim() || t("untitledSession");
              // A folded session is finished or idle; the mark keeps them apart.
              const mark = session.status === "completed" ? "dot dot-completed" : "dot dot-idle";
              return (
                <div key={session.id} className="fold-row">
                  <i className={mark} aria-hidden="true" />
                  <span className="fold-title" title={title}>
                    {title}
                  </span>
                  <span className="fold-summary" title={session.lastSummary}>
                    {session.lastSummary}
                  </span>
                  <span className="fold-time">
                    {formatRelativeTime(session.lastActivityAt ?? session.updatedAt, lang, now)}
                  </span>
                  <button type="button" className="mini-btn" onClick={() => onSelectSession(session.id)}>
                    {t("open")}
                  </button>
                  <button type="button" className="mini-btn" onClick={() => void onArchiveSession(session.id)}>
                    {t("archive")}
                  </button>
                </div>
              );
            })}
        </div>
      )}
    </div>
  );
};
```

Found at the finish review, and part of this task since (2026-12-05): with two buttons on the right of a failed band, its second line cut the name of the agent. The line is now two spans: the state sentence (`.band-sentence`, the one that shortens with an ellipsis) and the tail "· project · agent" (`.band-tail`, never shortened), inside a `.band-sub` set as a flex row.

- [ ] **Step 5: Styles**

Append to `packages/ui/src/console.css`:

```css
/* ============ Simple theme: the sign bands ============ */
.board {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
  padding: var(--sp-6);
  overflow-y: auto;
  min-height: 0;
}

.band {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--sp-4);
  height: 64px;
  padding: 0 var(--sp-4);
  background: var(--console-strip);
  border: 1px solid var(--console-line);
  border-radius: var(--radius);
  transition: background var(--speed), border-color var(--speed);
}

.band:hover {
  background: var(--console-strip-hover);
}

.band.is-sel {
  background: var(--console-strip-active);
  border-color: var(--console-line-strong);
}

.band-hit {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--sp-4);
  height: 100%;
  background: none;
  border: 0;
  padding: 0;
  text-align: left;
  color: inherit;
}

.band-arrow {
  flex: none;
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius);
  background: var(--signal-grey);
  color: var(--on-yellow);
}

.band.is-running .band-arrow {
  background: var(--signal-yellow);
}

.band.is-failed .band-arrow {
  background: var(--signal-red);
}

.band-time {
  flex: none;
  width: 64px;
}

.band-time b {
  display: block;
  font-size: var(--fs-20);
  font-weight: 600;
  line-height: 1.2;
  white-space: nowrap;
}

.band-time span {
  display: block;
  font-size: var(--fs-12);
  color: var(--console-text-faint);
  line-height: 1.2;
}

.band-text {
  flex: 1;
  min-width: 0;
}

.band-title,
.band-sub {
  display: block;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.band-title {
  font-size: var(--fs-16);
  font-weight: 600;
  line-height: 1.3;
}

.band-sub {
  font-size: var(--fs-12);
  color: var(--console-text-muted);
  line-height: 1.3;
}

.band-actions {
  flex: none;
  display: flex;
  gap: var(--sp-2);
}

.board-fold-toggle {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-2);
  background: none;
  border: 0;
  padding: var(--sp-2) 0;
  color: var(--console-text-faint);
  font-size: var(--fs-12);
}

.board-fold-toggle:hover {
  color: var(--console-text);
}

.fold-row {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  height: 48px;
  padding: 0 var(--sp-4);
  border-top: 1px solid var(--console-line);
}

.fold-title {
  flex: 0 1 240px;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fold-summary {
  flex: 1;
  min-width: 0;
  font-size: var(--fs-12);
  color: var(--console-text-faint);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fold-time {
  flex: none;
  width: 96px;
  text-align: right;
  font-size: var(--fs-12);
  color: var(--console-text-faint);
}
```

- [ ] **Step 6: Run the tests and the types**

Run: `bun test packages/ui/tests/dashboard-theme.test.tsx`, then `bun run --cwd packages/ui typecheck`
Expected: PASS; no type error.

---

### Task 9: The switch between the two themes

**Files:**
- Modify: `packages/ui/src/components/ConsoleShell.tsx` (imports, props, the header actions, the centre body), `packages/ui/src/App.tsx` (the `<ConsoleShell` props), `packages/ui/src/console.css` (one rule)
- Test: `packages/ui/tests/dashboard-theme.test.tsx` (append)

**Interfaces:**
- Consumes: `DashboardTheme` (Task 1), `SimpleBoard` (Task 8), the keys `themeSimple`, `themeAdvanced`, `dashboardTheme` (Task 5).
- Produces: `ConsoleShellProps.dashboardTheme?: DashboardTheme` (default `"simple"`), `ConsoleShellProps.onDashboardTheme?: (theme: DashboardTheme) => void`.

- [ ] **Step 1: Write the failing test**

Append to `packages/ui/tests/dashboard-theme.test.tsx` (add `buildSlimeState` to the import of `@thinnytt/shared`, and `ConsoleShell` from `../src/components/ConsoleShell`):

```tsx
function renderShell(dashboardTheme: "simple" | "advanced"): string {
  return renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang: "fr" },
      createElement(ConsoleShell, {
        projectGroups: [],
        sessions: [session("s1", "running")],
        selectedProjectKey: null,
        selectedSessionId: null,
        streamBySession: {},
        slimeState: buildSlimeState({ voiceState: "idle", sessions: [], approvals: [] }),
        messagesBySession: {},
        approvals: [],
        diffBySession: {},
        retryingSessions: {},
        sendingAssistant: false,
        lang: "fr",
        dashboardTheme,
        onSelectProject: () => undefined,
        onSelectSession: () => undefined,
        onRetrySession: () => undefined,
        onCloseSession: () => undefined,
        onArchiveSession: () => undefined,
        onReopenSession: () => undefined,
        onCancelSession: () => undefined,
        onResolveApproval: () => undefined,
        onOpenNewSession: () => undefined,
        onOpenSettings: () => undefined,
        onSubmitAssistant: () => undefined,
        onDiscoverSessions: () => undefined,
      })
    )
  );
}

describe("The switch between the two themes", () => {
  test("shows the sign bands by default and the channel strips on the other theme", () => {
    // The deck of strips is written `class="strips "` (a trailing space when no session has the focus).
    const stripDeck = /class="strips[\s"]/;
    const simple = renderShell("simple");
    expect(simple).toContain('class="board"');
    expect(simple).not.toMatch(stripDeck);
    const advanced = renderShell("advanced");
    expect(advanced).toMatch(stripDeck);
    expect(advanced).not.toContain('class="board"');
    // The switch is on the header, both names shown.
    expect(simple).toContain(">Simple</button>");
    expect(simple).toContain(">Avancé</button>");
    expect(simple).toContain("Thème du tableau de bord");
  });
});
```

`ConsoleShell` renders statically with these props (verified on 2026-12-05: no browser API is read during the render).

- [ ] **Step 2: Run the test and see it fail**

Run: `bun test packages/ui/tests/dashboard-theme.test.tsx`
Expected: FAIL, the Simple theme still shows the strips.

- [ ] **Step 3: Implement**

In `packages/ui/src/components/ConsoleShell.tsx`:

1. Imports: add `type DashboardTheme` to the import of `@thinnytt/shared`; `import { SimpleBoard } from "./SimpleBoard";`
2. Props:

```ts
  /** Layout of the centre: the sign bands (default), or the channel strips. */
  dashboardTheme?: DashboardTheme;
  /** Changes the layout of the centre; the daemon keeps the choice. */
  onDashboardTheme?: (theme: DashboardTheme) => void;
```

3. Destructure `dashboardTheme = "simple"` and `onDashboardTheme`.
4. In the header, before the "Nouvelle session" button of `.head-actions`:

```tsx
              {!centreContent && (
                <div className="seg" role="group" aria-label={t("dashboardTheme")}>
                  {(["simple", "advanced"] as const).map((theme) => (
                    <button
                      key={theme}
                      type="button"
                      className={`seg-btn${dashboardTheme === theme ? " is-on" : ""}`}
                      aria-pressed={dashboardTheme === theme}
                      onClick={() => onDashboardTheme?.(theme)}
                    >
                      {theme === "simple" ? t("themeSimple") : t("themeAdvanced")}
                    </button>
                  ))}
                </div>
              )}
```

5. The centre body: keep `centreContent ? centreContent : stripSessions.length === 0 ? (empty state)` as they are, and replace the `<div className={\`strips ...\`}>` branch by:

```tsx
            ) : dashboardTheme === "simple" ? (
              <SimpleBoard
                sessions={stripSessions}
                approvals={approvals}
                selectedSessionId={selectedSessionId}
                lang={lang}
                retryingSessions={retryingSessions}
                onSelectSession={onSelectSession}
                onRetrySession={onRetrySession}
                onArchiveSession={onArchiveSession}
              />
            ) : (
```

followed by the existing `<div className={\`strips ${selectedSessionId ? "has-focus" : ""}\`}>...</div>` unchanged.

In `packages/ui/src/console.css`, after the `.seg { align-self: flex-start; width: auto; }` rule near line 1891:

```css
.head-actions .seg {
  align-self: center;
}
```

Found at the finish review, and part of this task since (2026-12-05):

1. The control narrowed the title block of the header, and its title and subtitle, side by side, were cut with an ellipsis at 1440 px. The locked sketch stacks them: in the rule `.console-centre-title` of `packages/ui/src/console.css` (the one that sets `align-items: baseline`, near line 1687), the title now sits over its subtitle (`flex-direction: column; align-items: flex-start; justify-content: center; gap: 0;`), with line heights that fit the header (1.2 for the title, 1.33 for the subtitle).
2. In the Advanced theme the selected strip could sit half off-screen, and the strips beyond the edge gave no sign. The article of a strip carries `data-session-id={session.id}`, and the deck of strips, held by a ref in `ConsoleShell`, scrolls the selected strip into view without animation when a session is selected or the theme changes:

```ts
  useEffect(() => {
    const deck = deckRef.current;
    if (!deck || !selectedSessionId || dashboardTheme !== "advanced") return;
    const strip = Array.from(deck.children).find(
      (child) => (child as HTMLElement).dataset.sessionId === selectedSessionId
    ) as HTMLElement | undefined;
    strip?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [selectedSessionId, dashboardTheme]);
```

In `packages/ui/src/App.tsx`, the `<ConsoleShell` call gains, after `lang={resolveUiLang(settings.language)}`:

```tsx
        dashboardTheme={settings.dashboardTheme ?? "simple"}
        onDashboardTheme={(dashboardTheme) => void handleUpdateSettings({ dashboardTheme })}
```

- [ ] **Step 4: Run the tests and the types**

Run: `bun test packages/ui/tests/dashboard-theme.test.tsx`, then `bun run typecheck`
Expected: PASS; no type error.

---

### Task 10: The channel strips of the Advanced theme

**Files:**
- Modify: `packages/ui/src/components/ChannelStrip.tsx`, `packages/ui/src/console.css` (`--w-strip` near line 1827, `.strip-title` near 473, one new rule)
- Test: `packages/ui/tests/dashboard-theme.test.tsx` (append; add `ChannelStrip` to its imports)

**Interfaces:**
- Consumes: `SessionRecord.lastTurnMs`, `costUsd` (Task 1); the keys `lastTurnDuration`, `sessionCost` (Task 5); `formatDuration` from `./chat/transcript`; `getSessionPreviewText` from `../projectUtils`.
- Produces: `formatCost(costUsd: number | null | undefined, lang: UiLang): string` (exported from `ChannelStrip.tsx` for the test).

- [ ] **Step 1: Write the failing test**

Append to `packages/ui/tests/dashboard-theme.test.tsx` (add `formatCost` to the import of `ChannelStrip`):

```tsx
function renderStrip(overrides: Partial<SessionRecord>): string {
  return renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang: "fr" },
      createElement(ChannelStrip, {
        session: session("s1", "completed", overrides),
        index: 0,
        selected: false,
        streamText: "",
        lang: "fr",
        onSelectSession: () => undefined,
        onRetrySession: () => undefined,
        onCloseSession: () => undefined,
        onArchiveSession: () => undefined,
      })
    )
  );
}

describe("The channel strip of the Advanced theme", () => {
  test("tells the state once, with the summary, the duration of the last turn and the cost", () => {
    const html = renderStrip({
      title: "Test",
      lastSummary: "12 messages dans ta boîte, 3 à traiter aujourd'hui",
      lastTurnMs: 203_000,
      costUsd: 0.29,
    });
    expect(html.match(/>Terminé</g)?.length).toBe(1);
    expect(html).toContain("12 messages dans ta boîte");
    expect(html).toContain("Dernier tour : 3 min 23");
    expect(html).toContain("Coût : 0,29");
  });

  test("leaves the two figures out when the session has none", () => {
    const html = renderStrip({ lastSummary: "Fait." });
    expect(html).not.toContain("Dernier tour");
    expect(html).not.toContain("Coût :");
    expect(formatCost(1.5, "en")).toBe("1.50");
    expect(formatCost(null, "fr")).toBe("");
  });
});
```

- [ ] **Step 2: Run the test and see it fail**

Run: `bun test packages/ui/tests/dashboard-theme.test.tsx`
Expected: FAIL, the strip shows the state twice and no figure.

- [ ] **Step 3: Implement**

In `packages/ui/src/components/ChannelStrip.tsx`:

1. Imports: `formatDuration` from `"./chat/transcript"`; add `getSessionPreviewText` to the import of `../projectUtils`.
2. After `statusToken`:

```ts
/** "0,29" in French, "0.29" in English; nothing when the session reported no cost. */
export function formatCost(costUsd: number | null | undefined, lang: UiLang): string {
  if (typeof costUsd !== "number") return "";
  return new Intl.NumberFormat(lang === "fr" ? "fr-FR" : "en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(costUsd);
}
```

3. In the component, after `const relTime = ...`:

```ts
  const summary = getSessionPreviewText(session, streamText).text;
  const cost = formatCost(session.costUsd, lang);
```

4. In the markup, right after the `<div className="strip-title" ...>` element:

```tsx
        <div className="strip-summary" title={summary}>
          {summary}
        </div>
```

5. The statistics become:

```tsx
          <div className="strip-stats">
            <b title={relTime}>{relTime}</b>
            {typeof session.lastTurnMs === "number" && (
              <span>{t("lastTurnDuration", { d: formatDuration(session.lastTurnMs, lang, t) })}</span>
            )}
            {cost && <span>{t("sessionCost", { c: cost })}</span>}
            {typeof messageCount === "number" && <span>{`${messageCount} msg`}</span>}
          </div>
```

In `packages/ui/src/console.css`:

1. The second definition of the width (near line 1827) becomes `--w-strip: 192px;` (the first one, near line 54, stays).
2. `.strip-title`: `min-height: 60px;` and `-webkit-line-clamp: 3;`
3. After the `.strip-title` rule:

```css
.strip-summary {
  font-size: var(--fs-12);
  color: var(--console-text-faint);
  line-height: 1.3;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
```

- [ ] **Step 4: Run the tests**

Run: `bun test packages/ui/tests/dashboard-theme.test.tsx`
Expected: PASS.

---

### Task 11: Whole verification and finish

**Files:**
- Modify: `DESIGN.md` (by the documenter, at the end), `.impeccable/design.json` (same)
- Produce: `.impeccable/review/simple.png` (the Simple theme), `.impeccable/review/advanced.png`, `.impeccable/review/recap.png`. The other files of that folder are the review of the console of 2026-12-02: none is overwritten.

- [ ] **Step 1: Tests and types of everything**

Run: `bun run typecheck`, then `bun run test`
Expected: no type error; every test of the three packages passes. Write down the counts.

- [ ] **Step 2: Em dashes and the detector**

Run: `grep -rn $'\u2014' packages/shared/src packages/shared/tests/recap.test.ts packages/daemon/src/task-recap.ts packages/daemon/tests/task-recap.test.ts packages/daemon/tests/session-figures.test.ts packages/ui/src/components/SimpleBoard.tsx packages/ui/src/components/RecapView.tsx packages/ui/src/components/chat/recap.ts packages/ui/tests/dashboard-theme.test.tsx packages/ui/tests/recap-helpers.test.ts packages/ui/tests/recap-view.test.tsx packages/ui/tests/schedule-recap.test.tsx`
Expected: nothing.

Run from `packages/ui`: `/Users/anthonybailly/.zcode/skills/impeccable/scripts/impeccable detect --json src/components/SimpleBoard.tsx src/components/RecapView.tsx src/components/ChannelStrip.tsx src/components/SessionInspector.tsx src/components/SchedulesPanel.tsx src/components/ConsoleShell.tsx src/components/chat/MarkdownRenderer.tsx src/console.css`
Expected: no finding, or only findings that are then fixed (each fix followed by the tests of the task).

- [ ] **Step 3: Screenshots on an isolated daemon**

No order is ever sent from there, so no agent starts. The isolated daemon goes through `createDaemonServer` with four explicit switches, never through `bun run dev`: left to its defaults on a fresh database, it would import the real sessions of this Mac by discovery, open a second Computer Use socket beside the one of the daemon in service, and rewrite `~/.thinnytt/daemon.json` (the app would then look at the throwaway daemon). Created without a secret store it keeps its keys in memory and never reads the Keychain (so says the comment above `createDaemonServer`). Run from the repo root it serves the freshly built interface of `packages/ui/dist`; the daemon in service ships its own copy and is not touched by the build.

1. Build the interface: `bun run build:ui`.
2. Start the isolated daemon from the repo root, in the background. It creates its own temporary folder, prints the folder and then its `[isolated]` line once up (it first detects the agent binaries of the machine, a read-only check). Note that folder: it is written `<demo-dir>` below.

```bash
bun -e '
const { mkdtempSync } = await import("node:fs");
const { join } = await import("node:path");
const { createDaemonServer } = await import("./packages/daemon/src/server");
const demoDir = mkdtempSync("/private/tmp/thinny-board-");
console.log("[isolated] db folder: " + demoDir);
const handle = await createDaemonServer({
  port: 47399,
  token: "demo-token",
  dbPath: join(demoDir, "daemon.sqlite"),
  autoDiscoverOnInit: false,
  writeDaemonJson: false,
  computerUseSocket: false,
});
console.log("[isolated] " + handle.baseUrl);
const shutdown = async () => { await handle.stop(); process.exit(0); };
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
'
```

3. Seed the demonstration data once the daemon is up: at its start it closes the sessions a previous daemon left running, so nothing running is written before. The script opens the same database file for a moment. It prints `seeded`.

```bash
DEMO_DIR=<demo-dir> bun -e '
import { join } from "node:path";
import { ThinnyDatabase } from "./packages/daemon/src/db";
const db = new ThinnyDatabase(join(process.env.DEMO_DIR, "daemon.sqlite"));
const now = Date.now();
const ago = (ms) => new Date(now - ms).toISOString();
const mk = (id, title, status, minutes, patch = {}) => {
  db.createSession({ id, projectId: null, projectName: "ThinnyTT", agentType: "claude", cwd: "/tmp/demo", title, status });
  db.updateSession(id, { statusSince: ago(minutes * 60000), lastActivityAt: ago(minutes * 60000), ...patch });
};
const order = (sessionId, text) => db.addMessage({ sessionId, role: "user", content: text });
const answer = (sessionId, lines) =>
  db.addMessage({ sessionId, role: "assistant", content: "Analyse de la boîte.\n```recap\n" + lines.map((line) => "- " + line).join("\n") + "\n```\nDétail : quatre appels d’outils." });
mk("s-wait", "Refactor de la passe ZCode", "waiting_approval", 4);
db.createApproval({ sessionId: "s-wait", agentType: "claude", toolName: "computer_write", description: "écrit adapters/zcode.ts", payloadJson: "{}" });
mk("s-fail", "Passe de tests voice-echo", "error", 18, { lastSummary: "Error: 2 tests de reconnaissance échouent", lastTurnMs: 804000, costUsd: 0.41 });
mk("s-run1", "Sync des sources de compétences", "running", 2, { lastSummary: "Running: sync", progressText: "lit le dossier skills/ecc" });
order("s-run1", "Synchronise les sources de compétences");
answer("s-run1", ["Les sources sont lues.", "Trois nouvelles compétences trouvées."]);
mk("s-run2", "Nettoyage du script de build", "running", 6, { lastSummary: "Running: nettoyage", progressText: "exécute les tests" });
mk("s-test", "Test", "completed", 10, { lastSummary: "12 messages dans ta boîte, 3 à traiter aujourd’hui", lastTurnMs: 203000, costUsd: 0.29, recapAt: ago(600000) });
order("s-test", "Recap de mes emails dans Outlook");
answer("s-test", ["Ta boîte Outlook compte 12 messages ce matin.", "Trois demandes sont à traiter aujourd’hui.", "Rien de pressé pour le reste de la semaine.", "Une facture attend un paiement avant vendredi."]);
mk("s-done2", "Passe DeepSeek Harness", "completed", 60, { lastSummary: "Les quatre fonctions sont en place, 188 tests passent", lastTurnMs: 2462000, costUsd: 1.12, recapAt: ago(3600000) });
mk("s-done3", "Portrait des sessions Hermes", "completed", 180, { lastSummary: "Les sessions se trouvent dans ~/.hermes/sessions" });
mk("s-idle", "Say the word BANANA", "idle", 1440, { lastSummary: "Aucun ordre depuis hier" });
console.log("seeded");
'
```

4. Capture at 1440 x 900 into `.impeccable/review/`. The interface takes its token from `?token=` and the session to open from `?session=` (`initSessionTokenFromUrl` and `getInitialSessionIdFromUrl` in `packages/ui/src/api.ts`):
   - `simple.png`: `http://127.0.0.1:47399/?token=demo-token&session=s-test` (the Simple theme by default; the Récap tab opens by itself),
   - `advanced.png`: after the request below, the same address,
   - `recap.png`: `http://127.0.0.1:47399/?token=demo-token&session=s-run1`: a running session keeps its transcript, where the recap block of its previous order shows as a labelled block.

```bash
curl -s -X PATCH http://127.0.0.1:47399/api/settings -H "Authorization: Bearer demo-token" -H "Content-Type: application/json" -d '{"dashboardTheme":"advanced"}' > /dev/null
```

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu --hide-scrollbars --no-first-run --user-data-dir=/private/tmp/chrome-headless-review --window-size=1440,900 --virtual-time-budget=8000 --screenshot=.impeccable/review/simple.png "<url>"
```

Should a capture show the empty state (the snapshot had not arrived yet), capture it again without `--virtual-time-budget`.

5. Open each image once and check it shows what its name claims: bands in the Simple theme (one to validate, one failed, two running, the folded line), the Récap tab open with its lines and its two actions, strips with three lines of title and two figures in the Advanced theme, and the labelled block in the transcript.
6. Stop the daemon (`kill "$(lsof -ti tcp:47399)"`: it stops cleanly on SIGTERM) and remove `<demo-dir>`. The reference images of `.impeccable/mocks/decision/catalog-signage/` stay.

- [ ] **Step 4: Finish review**

Spawn one subagent (`general-purpose`) as the finish reviewer, with: the request of the user, his confirmed answers, the spec and plan paths, the direction contract in `packages/ui/.impeccable/surfaces/packages-ui-src-app-tsx.md`, the three screenshot paths, the chosen sketch `.impeccable/mocks/decision/simple-signs.html`, the craft floor path, the detector output and the test counts. Ask for its verdict in one word among `ship`, `fix`, `recapture`, `rebuild`, with the list of its findings. Act on that word: `fix` means one batch of fixes, one rebuild of the interface, the same three captures again, and the fixes sent back to the same reviewer for a verdict pass.

- [ ] **Step 5: Document the design**

Spawn one subagent (`general-purpose`) as the documenter, with the project root, `DESIGN.md`, `/Users/anthonybailly/.zcode/skills/impeccable/reference/document.md` and the direction contract. It updates `DESIGN.md` and `.impeccable/design.json` from the built interface: the strip at 192 px with three lines of title, a summary line, the duration and the cost; the sign band of the Simple theme; the Récap tab; the switch of the header. It changes nothing else and reports what it checked.

- [ ] **Step 6: Report**

Tell the user, in French and without em dashes: what was built, the test counts, what the screenshots show, what the reviewer decided at its real scope, and that nothing is built into the app nor relaunched until he says so. One real run of his "Test" task (about 0.29 USD) is needed to see his model follow the closing note: it waits for his word.

---

## Self-review

**Spec coverage.** Section 3.1 (the note): Task 3. 3.2 (the parser): Task 1. 3.3 (summary, four figures, `lastSessionId`, migrations): Tasks 2 and 4. 3.4 (Récap tab, transcript block, last recap of a task, fallback): Tasks 6 and 7, and the fallback is the absence of a block (nothing to build). Section 4 (Simple theme): Task 8, the switch in Task 9. Section 5 (Advanced theme): Task 10. Section 6 (the setting): Tasks 1, 4 and 9. Section 7 (tests, detector, screenshots, review, `DESIGN.md`): every task and Task 11. The live run of his task waits for his word.

**Placeholders.** None: every code step carries its code.

**Checked against the tree on 2026-12-05, before the execution choice:** the six summary sites of the adapters (the sixth is in `acp-client.ts`); the four places that end a turn in the orchestrator (1001, 1033, 1109, 1140), `summarizeUsage` and `listTurnUsage` already imported and used there; the additive migrations of the database, each wrapped in a `try` (a fresh base keeps its columns and ignores the `ALTER`); the props of `SessionInspector`, `ChannelStrip`, `ConsoleShell` and `SchedulesPanel`, and the static render of those four with the props of the tests; the keys the plan reuses; `createDaemonServer` and its switches for the isolated captures.

**Types.** `splitRecap`, `summarizeTurnOutput`, `withRecapNote`, `RECAP_NOTE`, `closeTurnFigures`, `recapOfTranscript`, `recapLines`, `orderBands`, `foldedSessions`, `formatElapsed`, `formatCost`, `DashboardTheme`, `lastSessionId`, `statusSince`, `lastTurnMs`, `costUsd`, `recapAt` keep the same names and shapes in every task that uses them.
