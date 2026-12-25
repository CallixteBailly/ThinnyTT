import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType, type ScheduleRecord, type ScheduleRun, type ScheduleTiming, type ServerEvent } from "@thinnytt/shared";
import { buildToolResultEvent, type AgentAdapter, type StartTurnOptions, type TurnHandle, type TurnMessageEvent, type TurnResult } from "../src/adapters/types";
import { isSessionCommand, parseCommand, SESSION_COMMANDS } from "../src/commands";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { nextRunAt, normalizeScheduleTiming, ScheduleRunner, type ScheduleDelivery, weekdayIso } from "../src/schedule";
import { createDaemonServer, type DaemonServerHandle } from "../src/server";
import { withClosingNote } from "../src/task-recap";
import { withoutSpecialist, withoutSpecialistNotes } from "./support/brief";
import { QuietAdapter } from "./support/quietServer";

/** Adapter whose turn stays open until the test ends it. */
class HeldAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  /** Runnable unattended, so the tasks of these tests may run it. */
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES, unattended: true };
  public readonly prompts: string[] = [];
  private callbacks: StartTurnOptions["callbacks"] | null = null;
  private settle: ((result: TurnResult) => void) | null = null;

  constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect(): Promise<AgentAvailability> {
    return {
      agentType: this.agentType,
      installed: true,
      binaryPath: `/mock/${this.agentType}`,
      acpAvailable: false,
      version: "1.0.0",
    };
  }

  public async discoverSessions() {
    return [];
  }

  public pushMessage(message: TurnMessageEvent): void {
    this.callbacks?.onMessage?.(message);
  }

  /** Ends the open turn with an answer. */
  public finish(outputText: string): void {
    this.settle?.({ ok: true, nativeSessionId: null, outputText, summary: outputText });
  }

  /** Ends the open turn with a failure. */
  public fail(error: string): void {
    this.settle?.({ ok: false, nativeSessionId: null, outputText: "", summary: error, error });
  }

  public startOrContinueTurn(opts: StartTurnOptions): {
    handle: TurnHandle;
    resultPromise: Promise<TurnResult>;
  } {
    // The block of the specialist the order goes to is set aside: these tests read the order.
    this.prompts.push(withoutSpecialist(opts.prompt));
    this.callbacks = opts.callbacks;
    let resolveResult: ((result: TurnResult) => void) | null = null;
    const resultPromise = new Promise<TurnResult>((resolve) => {
      resolveResult = resolve;
    });
    const settle = (result: TurnResult) => {
      if (!resolveResult) return;
      const resolve = resolveResult;
      resolveResult = null;
      this.settle = null;
      resolve(result);
    };
    this.settle = settle;
    return {
      handle: {
        cancel: async () =>
          settle({ ok: false, cancelled: true, nativeSessionId: opts.nativeSessionId, outputText: "", summary: "Cancelled" }),
      },
      resultPromise,
    };
  }
}

/** Ends a turn and waits until the daemon has written its outcome. */
const settleTurn = () => Bun.sleep(30);

/**
 * The five agents these tests do not drive, handed in quiet beside the one they hold. Without
 * them the constructor builds the real adapters of the other agents, and `init()` probes the
 * disk for each, up to four seconds a probe: under the load of three agents, one late probe put
 * a case past its timeout. A quiet adapter answers its detection at once and spawns nothing.
 */
function quietOthers(): Partial<Record<AgentType, QuietAdapter>> {
  return {
    zcode: new QuietAdapter("zcode"),
    hermes: new QuietAdapter("hermes"),
    acp: new QuietAdapter("acp"),
    // Read without driving it, as the real one: no schedule may be given to it.
    codex: new QuietAdapter("codex", { discovery: true, unattended: false }),
    thinny: new QuietAdapter("thinny"),
  };
}

let orchestrator: ThinnyOrchestrator | null = null;
let handle: DaemonServerHandle | null = null;
const tempDirs: string[] = [];

afterEach(async () => {
  if (handle) {
    await handle.stop();
    handle = null;
    orchestrator = null;
  }
  if (orchestrator) {
    await orchestrator.shutdown();
    orchestrator = null;
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function help(handle: DaemonServerHandle, path: string, init?: RequestInit) {
  return fetch(`${handle.baseUrl}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${handle.token}`, "Content-Type": "application/json", ...init?.headers },
  });
}

/** Captures the runs the scheduler records: the db keeps a run, but not the optional reason field. */
function captureRecordedRuns(db: ThinnyDatabase): ScheduleRun[] {
  const recorded: ScheduleRun[] = [];
  const addRun = db.addScheduleRun.bind(db);
  db.addScheduleRun = (run: ScheduleRun) => {
    recorded.push(run);
    addRun(run);
  };
  return recorded;
}

describe("Slash commands of the composer", () => {
  test("reads the name and the rest of the text, and only knows its own commands", () => {
    expect(parseCommand("/goal Fix the login")).toEqual({ name: "goal", rawInput: "Fix the login" });
    expect(parseCommand("  /HELP  ")).toEqual({ name: "help", rawInput: "" });
    expect(parseCommand("/retry   try again  ")).toEqual({ name: "retry", rawInput: "try again" });
    expect(parseCommand("Fix /goal")).toBeNull();
    expect(parseCommand("/")).toBeNull();
    expect(parseCommand("/a/b")).toBeNull();

    expect(isSessionCommand("/pause")).toBe(true);
    expect(isSessionCommand("/loop Check records")).toBe(true);
    expect(isSessionCommand("/Nope")).toBe(false);
    expect(isSessionCommand("pause")).toBe(false);
    expect(SESSION_COMMANDS.map((command) => command.name)).toEqual([
      "goal",
      "skill",
      "pause",
      "resume",
      "stop",
      "retry",
      "close",
      "archive",
      "help",
    ]);
  });

  test("runs a command without a model turn and answers with a short outcome", async () => {
    const adapter = new HeldAdapter("claude");
    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: adapter, ...quietOthers() },
    });
    await orchestrator.init();
    const { session } = await orchestrator.createSession({
      cwd: "/tmp/commands-demo",
      agentType: "claude",
      title: "Commands",
    });
    const run = (text: string) => orchestrator!.runSessionCommand(session.id, text);

    // Ordinary text and unknown names are left to the agent.
    expect(await run("hello there")).toBeNull();
    expect(await run("/nope")).toBeNull();

    const help = await run("/help");
    expect(help).toMatchObject({ ok: true, name: "help" });
    expect(help!.text).toContain("/goal <objective>");
    expect(adapter.prompts).toEqual([]);
    expect(db.listMessages(session.id).map((message) => message.role)).toEqual(["system"]);

    const goal = await run("/goal   Fix  the login page ");
    expect(goal).toMatchObject({ ok: true, name: "goal" });
    expect(db.getSessionGoal(session.id)).toMatchObject({
      objective: "Fix the login page",
      phase: "active",
      roundsStarted: 1,
    });
    // The objective is given to the agent at once, as the continuation order of round one.
    expect(adapter.prompts).toHaveLength(1);
    expect(adapter.prompts[0]).toContain("Fix the login page");

    expect(await run("/pause")).toMatchObject({ ok: true, text: "Objective paused." });
    expect(db.getSessionGoal(session.id)?.phase).toBe("paused");
    expect(await run("/resume")).toMatchObject({ ok: true, text: "Objective resumed." });
    expect(db.getSessionGoal(session.id)?.phase).toBe("active");

    expect(await run("/stop")).toMatchObject({ ok: true, text: "Turn stopped." });
    expect(db.getSession(session.id)?.status).toBe("idle");
    // Stopping the turn pauses the objective, which waits to be resumed.
    expect(db.getSessionGoal(session.id)?.phase).toBe("paused");
    expect(await run("/retry")).toMatchObject({ ok: true, text: "The session is not in error." });

    expect(await run("/close")).toMatchObject({ ok: true, text: "Session closed." });
    expect(db.getSession(session.id)?.closedAt).not.toBeNull();
    expect(await run("/archive")).toMatchObject({ ok: true, text: "Session archived." });
    expect(db.getSession(session.id)?.archivedAt).not.toBeNull();

    // Each command leaves a note in the transcript; setting an objective adds one of its own.
    const notes = db.listMessages(session.id).filter((message) => message.role === "system");
    expect(notes.map((note) => note.content)).toEqual([
      "Command /help run.",
      "Session objective set: Fix the login page",
      "Command /goal run.",
      "Command /pause run.",
      "Command /resume run.",
      "Command /stop run.",
      "Command /retry run.",
      "Command /close run.",
      "Command /archive run.",
    ]);

    await expect(orchestrator.runSessionCommand("missing-session", "/help")).rejects.toThrow("not found");
  });

  test("retries a failed turn from the composer, with or without a new order", async () => {
    const adapter = new HeldAdapter("claude");
    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: adapter, ...quietOthers() },
    });
    await orchestrator.init();
    const { session, turnPromise } = await orchestrator.createSession({
      cwd: "/tmp/commands-demo",
      agentType: "claude",
      prompt: "First order",
    });
    adapter.fail("The agent stopped");
    await turnPromise;
    expect(db.getSession(session.id)?.status).toBe("error");

    expect(await orchestrator.runSessionCommand(session.id, "/retry try again")).toMatchObject({
      ok: true,
      text: "Retry started.",
    });
    expect(adapter.prompts).toEqual(["First order", "try again"]);
    adapter.finish("Second answer");
    await settleTurn();
  });
});

describe("Session objective, full output, commands and search over HTTP", () => {
  test("exposes the routes of the objective, the full output, the commands and the search", async () => {
    const uiDir = mkdtempSync(join(tmpdir(), "thinny-ui-test-"));
    tempDirs.push(uiDir);
    const adapter = new HeldAdapter("claude");
    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, adapters: { claude: adapter, ...quietOthers() } });
    handle = await createDaemonServer({ port: 0, writeDaemonJson: false, uiDir, orchestrator });

    const created = await help(handle, "/api/sessions", {
      method: "POST",
      body: JSON.stringify({ cwd: "/tmp/http-demo", agentType: "claude", prompt: "Find the weekly report bug" }),
    });
    expect(created.status).toBe(201);
    const { session } = (await created.json()) as { session: { id: string } };
    const sessionPath = `/api/sessions/${session.id}`;

    // The composer commands: /help answers without a turn, plain text is left to the agent.
    const catalog = await help(handle, "/api/commands");
    expect((await catalog.json()).commands).toHaveLength(SESSION_COMMANDS.length);
    const helped = await help(handle, `${sessionPath}/commands`, { method: "POST", body: JSON.stringify({ text: "/help" }) });
    expect(helped.status).toBe(200);
    const helpedBody = (await helped.json()) as { handled: boolean; ok: boolean; name: string; text: string };
    expect(helpedBody).toMatchObject({ handled: true, ok: true, name: "help" });
    expect(helpedBody.text).toContain("/pause");
    const unhandled = await help(handle, `${sessionPath}/commands`, { method: "POST", body: JSON.stringify({ text: "/unknown" }) });
    expect(await unhandled.json()).toEqual({ handled: false });
    const missingSession = await help(handle, "/api/sessions/nope/commands", {
      method: "POST",
      body: JSON.stringify({ text: "/help" }),
    });
    expect(missingSession.status).toBe(404);

    // The objective follows its route: set while the turn runs, paused, resumed, reached, removed.
    const set = await help(handle, `${sessionPath}/goal`, {
      method: "PUT",
      body: JSON.stringify({ objective: "Fix the weekly report", maxRounds: 3, maxCostUsd: 2, maxMinutes: 45, verifyCommand: "fixture-check" }),
    });
    expect(set.status).toBe(200);
    expect(((await set.json()) as { goal: { phase: string; maxRounds: number; roundsStarted: number } }).goal).toMatchObject({
      phase: "active",
      maxRounds: 3,
      maxCostUsd: 2,
      maxMinutes: 45,
      verifyCommand: "fixture-check",
    });
    const paused = await help(handle, `${sessionPath}/goal/pause`, { method: "POST" });
    expect(((await paused.json()) as { goal: { phase: string } }).goal.phase).toBe("paused");
    const resumed = await help(handle, `${sessionPath}/goal/resume`, { method: "POST", body: JSON.stringify({ maxRounds: 5, maxCostUsd: 3 }) });
    expect(((await resumed.json()) as { goal: { phase: string; maxRounds: number } }).goal).toMatchObject({
      phase: "active",
      maxRounds: 5,
      maxCostUsd: 3,
    });
    const detail = (await (await help(handle, sessionPath)).json()) as {
      goal: { objective: string } | null;
      usage: { turns: number };
    };
    expect(detail.goal?.objective).toBe("Fix the weekly report");
    const done = await help(handle, `${sessionPath}/goal/complete`, { method: "POST" });
    expect(((await done.json()) as { goal: { phase: string } }).goal.phase).toBe("complete");
    const cleared = await help(handle, `${sessionPath}/goal`, { method: "DELETE" });
    expect(await cleared.json()).toEqual({ ok: true });
    expect((await help(handle, `${sessionPath}/goal`, { method: "DELETE" })).status).toBe(404);
    const unknownGoal = await help(handle, "/api/sessions/nope/goal", {
      method: "PUT",
      body: JSON.stringify({ objective: "Nothing" }),
    });
    expect(unknownGoal.status).toBe(404);

    // A long tool output keeps its whole text beside the clipped card.
    adapter.pushMessage(
      buildToolResultEvent({ toolName: "Bash", toolCallId: "spill-1", output: "line\n".repeat(500), isError: false }),
    );
    await settleTurn();
    const withSpill = (await (await help(handle, sessionPath)).json()) as {
      messages: { toolCallId: string; toolOutput: string | null; spillId: string | null }[];
    };
    const card = withSpill.messages.find((message) => message.toolCallId === "spill-1");
    expect(card?.toolOutput?.startsWith("line\n")).toBe(true);
    expect(card?.toolOutput?.length ?? 0).toBeLessThan(2000);
    expect(card?.spillId).not.toBeNull();
    const spillPath = `${sessionPath}/spills/${card!.spillId}`;
    const spill = await help(handle, spillPath);
    expect(spill.status).toBe(200);
    const spillBody = (await spill.json()) as { content: string; bytes: number };
    expect(spillBody.content.startsWith("line\n")).toBe(true);
    expect(spillBody.content.length).toBeGreaterThan(2400);
    expect(spillBody.bytes).toBeGreaterThan(2400);
    expect((await help(handle, `/api/sessions/nope/spills/${card!.spillId}`)).status).toBe(404);

    adapter.finish("The bug is in the date filter.");
    await settleTurn();

    // The search finds the session by what was written in it.
    const found = (await (await help(handle, "/api/search?q=weekly%20report")).json()) as {
      results: { sessionId: string; snippet: string }[];
    };
    expect(found.results.map((result) => result.sessionId)).toContain(session.id);
    expect(found.results[0]?.snippet).toContain("weekly");
    expect(((await (await help(handle, "/api/search")).json()) as { results: unknown[] }).results).toEqual([]);
  });
});

describe("Scheduled tasks", () => {
  test("checks a timing and plans the next occurrence", () => {
    const now = new Date("2026-12-03T10:00:00Z");
    expect(normalizeScheduleTiming({ kind: "every", everyMinutes: 90 }, now)).toEqual({ kind: "every", everyMinutes: 90 });
    expect(() => normalizeScheduleTiming({ kind: "every", everyMinutes: 0 }, now)).toThrow("1 to");
    expect(normalizeScheduleTiming({ kind: "once", at: "2026-12-03T18:30:00+02:00" }, now)).toEqual({
      kind: "once",
      at: "2026-12-03T16:30:00.000Z",
    });
    expect(() => normalizeScheduleTiming({ kind: "once", at: "2026-12-03T09:00:00Z" }, now)).toThrow("future");
    expect(normalizeScheduleTiming({ kind: "daily", time: "9:05" }, now)).toEqual({ kind: "daily", time: "09:05" });
    expect(() => normalizeScheduleTiming({ kind: "daily", time: "24:00" }, now)).toThrow("HH:mm");
    expect(normalizeScheduleTiming({ kind: "weekly", weekdays: [5, 1, 1, 9, "3"], time: "18:30" }, now)).toEqual({
      kind: "weekly",
      weekdays: [1, 3, 5],
      time: "18:30",
    });
    expect(() => normalizeScheduleTiming({ kind: "weekly", weekdays: [], time: "18:30" }, now)).toThrow("weekdays");
    expect(() => normalizeScheduleTiming({ kind: "hourly" }, now)).toThrow("once, every, daily or weekly");
    expect(() => normalizeScheduleTiming("daily", now)).toThrow("required");

    // Thursday 3 December 2026.
    expect(weekdayIso(new Date(2026, 11, 3))).toBe(4);
    expect(weekdayIso(new Date(2026, 11, 6))).toBe(7);
    const local = (day: number, hours: number, minutes = 0) => new Date(2026, 11, day, hours, minutes);
    const anchor = local(3, 10);
    expect(nextRunAt({ kind: "once", at: anchor.toISOString() }, local(3, 9), anchor)?.getTime()).toBe(anchor.getTime());
    expect(nextRunAt({ kind: "once", at: anchor.toISOString() }, anchor, anchor)).toBeNull();
    const every: ScheduleTiming = { kind: "every", everyMinutes: 30 };
    expect(nextRunAt(every, local(3, 10, 10), anchor)?.getTime()).toBe(local(3, 10, 30).getTime());
    expect(nextRunAt(every, local(3, 10, 31), anchor)?.getTime()).toBe(local(3, 11).getTime());
    expect(nextRunAt({ kind: "daily", time: "09:00" }, local(3, 10), anchor)?.getTime()).toBe(local(4, 9).getTime());
    expect(nextRunAt({ kind: "daily", time: "09:00" }, local(3, 8), anchor)?.getTime()).toBe(local(3, 9).getTime());
    const weekdays: ScheduleTiming = { kind: "weekly", weekdays: [1, 5], time: "18:30" };
    expect(nextRunAt(weekdays, local(3, 10), anchor)?.getTime()).toBe(local(4, 18, 30).getTime());
    // Friday evening, the next one is Monday.
    expect(nextRunAt(weekdays, local(4, 19), anchor)?.getTime()).toBe(local(7, 18, 30).getTime());
    expect(nextRunAt(weekdays, local(7, 10), anchor)?.getTime()).toBe(local(7, 18, 30).getTime());
  });

  test("runs a schedule when its time has come, with one catch-up run after an interruption", async () => {
    const db = new ThinnyDatabase(":memory:");
    let clock = Date.parse("2026-12-03T10:00:00Z");
    const events: ServerEvent[] = [];
    let outcome: ScheduleDelivery = { sessionId: "session-1" };
    const runner = new ScheduleRunner({
      db,
      now: () => new Date(clock),
      // The old behavior of the gate: every agent of the daemon may run a task.
      unattendedAgents: () => ["claude", "zcode", "hermes", "acp"],
      emit: (event) => events.push(event),
      deliver: async () => outcome,
    });
    const timing = { kind: "every", everyMinutes: 30 };
    const base = { title: "Weekly report", prompt: "Summarize the week", agentType: "claude", cwd: "/tmp/schedule-demo" };

    expect(() => runner.create({ ...base, prompt: "  ", timing })).toThrow("prompt");
    expect(() => runner.create({ ...base, agentType: "gpt", timing })).toThrow("agentType");
    expect(() => runner.create({ ...base, projectId: "nope", timing })).toThrow("Project not found");
    expect(() => runner.create({ ...base, timing: { kind: "once", at: "2020-01-01T00:00:00Z" } })).toThrow("future");
    expect(db.listSchedules()).toEqual([]);

    const schedule = runner.create({ ...base, timing, target: "new" });
    expect(schedule).toMatchObject({
      title: "Weekly report",
      target: "new",
      enabled: true,
      runCount: 0,
      nextRunAt: "2026-12-03T10:30:00.000Z",
    });
    expect(events.map((event) => event.type)).toEqual(["schedule.updated"]);

    // Not due yet.
    expect(await runner.tick()).toBe(0);
    // Due, five minutes late: one run, planned at the time it was due for.
    clock = Date.parse("2026-12-03T10:35:00Z");
    expect(await runner.tick()).toBe(1);
    expect(await runner.tick()).toBe(0);
    expect(db.getSchedule(schedule.id)).toMatchObject({
      runCount: 1,
      lastRunAt: "2026-12-03T10:35:00.000Z",
      nextRunAt: "2026-12-03T11:00:00.000Z",
      sessionId: null,
    });
    expect(runner.runs(schedule.id)[0]).toMatchObject({
      status: "completed",
      sessionId: "session-1",
      scheduledFor: "2026-12-03T10:30:00.000Z",
      error: null,
    });

    // The daemon was closed for thirty-five minutes: one catch-up run, then the rhythm goes on from now.
    clock = Date.parse("2026-12-03T11:35:00Z");
    expect(await runner.tick()).toBe(1);
    expect(db.getSchedule(schedule.id)?.nextRunAt).toBe("2026-12-03T12:00:00.000Z");

    // A switched-off schedule does not run, even when due.
    expect(runner.update(schedule.id, { enabled: false })?.enabled).toBe(false);
    clock = Date.parse("2026-12-03T12:30:00Z");
    expect(await runner.tick()).toBe(0);
    expect(db.getSchedule(schedule.id)?.runCount).toBe(2);
    expect(runner.update(schedule.id, { enabled: true })?.enabled).toBe(true);
    expect(await runner.tick()).toBe(1);

    // A skipped run and a failed run are written down with their reason.
    clock = Date.parse("2026-12-03T13:30:00Z");
    outcome = { skipped: "The session of the task is still working on its previous order." };
    expect(await runner.tick()).toBe(1);
    outcome = { failed: "The folder of the task no longer exists." };
    clock = Date.parse("2026-12-03T14:00:00Z");
    expect(await runner.tick()).toBe(1);
    expect(runner.runs(schedule.id).map((run) => [run.status, run.sessionId])).toEqual([
      ["failed", null],
      ["skipped", null],
      ["completed", "session-1"],
      ["completed", "session-1"],
      ["completed", "session-1"],
    ]);

    // A manual run does not move the planned occurrence.
    const planned = db.getSchedule(schedule.id)!.nextRunAt;
    clock = Date.parse("2026-12-03T14:35:00Z");
    outcome = { sessionId: "session-9" };
    const manual = await runner.runNow(schedule.id);
    expect(manual).toMatchObject({ status: "completed", sessionId: "session-9", scheduledFor: "2026-12-03T14:35:00.000Z" });
    expect(db.getSchedule(schedule.id)?.nextRunAt).toBe(planned);
    expect(await runner.runNow("nope")).toBeNull();

    // Changing the timing plans again from now; the title falls back to the prompt.
    clock = Date.parse("2026-12-03T14:36:00Z");
    const changed = runner.update(schedule.id, { timing: { kind: "every", everyMinutes: 60 }, title: "  ", prompt: "New prompt" })!;
    expect(changed).toMatchObject({ title: "New prompt", prompt: "New prompt", nextRunAt: "2026-12-03T15:36:00.000Z" });
    expect(changed.createdAt).toBe(schedule.createdAt);
    expect(runner.update("nope", { enabled: false })).toBeNull();

    expect(runner.delete(schedule.id)).toBe(true);
    expect(runner.delete(schedule.id)).toBe(false);
    expect(db.listSchedules()).toEqual([]);
    expect(events.at(-1)).toEqual({ type: "schedule.deleted", payload: { id: schedule.id } });
  });

  test("runs a one-time schedule once, then keeps it listed switched off", async () => {
    const db = new ThinnyDatabase(":memory:");
    let clock = Date.parse("2026-12-03T10:00:00Z");
    const deliveries: ScheduleRecord[] = [];
    const runner = new ScheduleRunner({
      db,
      now: () => new Date(clock),
      // The old behavior of the gate: every agent of the daemon may run a task.
      unattendedAgents: () => ["claude", "zcode", "hermes", "acp"],
      emit: () => undefined,
      deliver: async (schedule) => {
        deliveries.push(schedule);
        return { sessionId: `session-${deliveries.length}` };
      },
    });
    const once = runner.create({
      prompt: "Wish a good year",
      agentType: "zcode",
      cwd: "/tmp/schedule-demo",
      timing: { kind: "once", at: "2026-12-31T23:00:00Z" },
    });
    expect(once.title).toBe("Wish a good year");
    expect(once.nextRunAt).toBe("2026-12-31T23:00:00.000Z");

    clock = Date.parse("2026-12-31T22:59:00Z");
    expect(await runner.tick()).toBe(0);
    clock = Date.parse("2026-12-31T23:00:00Z");
    expect(await runner.tick()).toBe(1);
    expect(await runner.tick()).toBe(0);
    expect(deliveries).toHaveLength(1);
    expect(db.getSchedule(once.id)).toMatchObject({ enabled: false, nextRunAt: null, runCount: 1 });

    // It cannot be switched back on as long as it has no new time.
    expect(() => runner.update(once.id, { enabled: true })).toThrow("give it a new time");
    clock = Date.parse("2027-01-01T08:00:00Z");
    const again = runner.update(once.id, { enabled: true, timing: { kind: "once", at: "2027-06-01T23:00:00Z" } })!;
    expect(again).toMatchObject({ enabled: true, nextRunAt: "2027-06-01T23:00:00.000Z" });

    // A schedule that reuses a session remembers the session of its first run.
    const reuse = runner.create({
      prompt: "Daily standup",
      agentType: "claude",
      cwd: "/tmp/schedule-demo",
      timing: { kind: "daily", time: "09:30" },
      target: "reuse",
    });
    // Due ten minutes ago: still inside the grace window.
    clock = Date.parse(db.getSchedule(reuse.id)!.nextRunAt!) + 10 * 60_000;
    expect(await runner.tick()).toBe(1);
    expect(db.getSchedule(reuse.id)?.sessionId).toBe(`session-${deliveries.length}`);
  });

  test("creates a session per run, and writes down a folder that is gone", async () => {
    const adapter = new HeldAdapter("claude");
    const db = new ThinnyDatabase(":memory:");
    const folder = mkdtempSync(join(tmpdir(), "thinny-schedule-"));
    tempDirs.push(folder);
    let clock = Date.parse("2026-12-03T10:00:00Z");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: adapter, ...quietOthers() },
      now: () => clock,
    });
    await orchestrator.init();
    const runner = orchestrator.schedules;

    const fresh = runner.create({
      title: "Hourly check",
      prompt: "Run the tests",
      agentType: "claude",
      cwd: folder,
      timing: { kind: "every", everyMinutes: 60 },
      target: "new",
    });
    expect(orchestrator.getSnapshot().schedules?.map((schedule) => schedule.id)).toEqual([fresh.id]);

    const hour = 60 * 60_000;
    clock += hour + 1000;
    expect(await runner.tick()).toBe(1);
    const sessions = db.listSessions();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ title: "Hourly check", status: "running", agentType: "claude", cwd: folder });
    expect(adapter.prompts).toEqual([withClosingNote("Run the tests", { routine: true })]);
    const transcript = withoutSpecialistNotes(db.listMessages(sessions[0]!.id));
    expect(transcript.map((message) => message.role)).toEqual(["system", "user"]);
    expect(transcript[0]?.content).toBe("Scheduled task started: Hourly check");
    expect(transcript[1]?.content).toBe("Run the tests");

    // The first session is still working: a new session each time.
    clock += hour;
    expect(await runner.tick()).toBe(1);
    expect(db.listSessions()).toHaveLength(2);
    expect(adapter.prompts).toEqual([withClosingNote("Run the tests", { routine: true }), withClosingNote("Run the tests", { routine: true })]);
    adapter.finish("All tests pass");
    await settleTurn();
    adapter.finish("All tests pass");
    await settleTurn();

    // The folder of a task can disappear: the run is written down as failed.
    runner.update(fresh.id, { enabled: false });
    const gone = runner.create({
      prompt: "Run the tests",
      agentType: "claude",
      cwd: join(folder, "removed"),
      timing: { kind: "every", everyMinutes: 60 },
    });
    clock += hour;
    expect(await runner.tick()).toBe(1);
    expect(runner.runs(gone.id)[0]).toMatchObject({
      status: "failed",
      sessionId: null,
      error: "The folder of the task no longer exists.",
    });
    expect(db.listSessions()).toHaveLength(2);
  });

  test("reuses a free session, and skips the run while it is busy or archived", async () => {
    const adapter = new HeldAdapter("claude");
    const db = new ThinnyDatabase(":memory:");
    const folder = mkdtempSync(join(tmpdir(), "thinny-schedule-"));
    tempDirs.push(folder);
    let clock = Date.parse("2026-12-03T10:00:00Z");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: adapter, ...quietOthers() },
      now: () => clock,
    });
    await orchestrator.init();
    const runner = orchestrator.schedules;
    const hour = 60 * 60_000;
    const reuse = runner.create({
      title: "Standup",
      prompt: "What is the status?",
      agentType: "claude",
      cwd: folder,
      timing: { kind: "every", everyMinutes: 60 },
      target: "reuse",
    });

    clock += hour;
    expect(await runner.tick()).toBe(1);
    const session = db.listSessions()[0]!;
    expect(adapter.prompts).toEqual([withClosingNote("What is the status?", { routine: true })]);
    expect(db.getSchedule(reuse.id)?.sessionId).toBe(session.id);

    // Due again while the previous order is still being handled: skipped.
    clock += hour;
    expect(await runner.tick()).toBe(1);
    expect(runner.runs(reuse.id)[0]).toMatchObject({ status: "skipped", sessionId: null });
    expect(runner.runs(reuse.id)[0]?.error).toContain("still working");
    expect(db.listSessions()).toHaveLength(1);
    expect(adapter.prompts).toHaveLength(1);

    // Free again: the same session receives the new order.
    adapter.finish("All good");
    await settleTurn();
    clock += hour;
    expect(await runner.tick()).toBe(1);
    expect(db.listSessions()).toHaveLength(1);
    expect(adapter.prompts).toEqual([withClosingNote("What is the status?", { routine: true }), withClosingNote("What is the status?", { routine: true })]);
    expect(db.listMessages(session.id).filter((message) => message.role === "user")).toHaveLength(2);
    adapter.finish("All good");
    await settleTurn();

    // An archived session is not reopened by a scheduled task.
    await orchestrator.archiveSession(session.id);
    clock += hour;
    expect(await runner.tick()).toBe(1);
    // Runs are listed newest first.
    expect(runner.runs(reuse.id)[0]).toMatchObject({ status: "skipped", sessionId: null });
    expect(runner.runs(reuse.id)[0]?.error).toContain("archived");
    expect(adapter.prompts).toHaveLength(2);
  });

  test("exposes the schedule routes and tells the connected interfaces", async () => {
    const uiDir = mkdtempSync(join(tmpdir(), "thinny-ui-test-"));
    tempDirs.push(uiDir);
    const folder = mkdtempSync(join(tmpdir(), "thinny-schedule-"));
    tempDirs.push(folder);
    const adapter = new HeldAdapter("claude");
    const db = new ThinnyDatabase(":memory:");
    let clock = Date.parse("2026-12-03T10:00:00Z");
    orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, adapters: { claude: adapter, ...quietOthers() }, now: () => clock });
    handle = await createDaemonServer({ port: 0, writeDaemonJson: false, uiDir, orchestrator });

    const wsEvents: ServerEvent[] = [];
    const ws = new WebSocket(handle.wsUrl);
    await new Promise<void>((resolveReady, rejectReady) => {
      const timer = setTimeout(() => rejectReady(new Error("WS connect timeout")), 5000);
      ws.onmessage = (event) => {
        const parsed = JSON.parse(String(event.data)) as ServerEvent;
        wsEvents.push(parsed);
        if (parsed.type === "snapshot") {
          clearTimeout(timer);
          resolveReady();
        }
      };
      ws.onerror = () => {
        clearTimeout(timer);
        rejectReady(new Error("WS error"));
      };
    });
    expect(wsEvents[0]?.type).toBe("snapshot");

    const refused = await help(handle, "/api/schedules", {
      method: "POST",
      body: JSON.stringify({ agentType: "claude", cwd: folder, timing: { kind: "daily", time: "09:00" } }),
    });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: string }).error).toBe("A prompt is required");

    const created = await help(handle, "/api/schedules", {
      method: "POST",
      body: JSON.stringify({
        title: "Morning check",
        prompt: "Read the overnight logs",
        agentType: "claude",
        cwd: folder,
        timing: { kind: "every", everyMinutes: 60 },
        target: "reuse",
      }),
    });
    expect(created.status).toBe(201);
    const schedule = ((await created.json()) as { schedule: ScheduleRecord }).schedule;
    expect(schedule.nextRunAt).toBe("2026-12-03T11:00:00.000Z");

    const listed = (await (await help(handle, "/api/schedules")).json()) as { schedules: ScheduleRecord[] };
    expect(listed.schedules.map((item) => item.id)).toEqual([schedule.id]);
    const snapshot = (await (await help(handle, "/api/state")).json()) as { schedules?: ScheduleRecord[] };
    expect(snapshot.schedules?.map((item) => item.id)).toEqual([schedule.id]);

    // Run now: the session is free, the order goes out.
    const run = await help(handle, `/api/schedules/${schedule.id}/run`, { method: "POST" });
    expect(run.status).toBe(200);
    const runBody = (await run.json()) as { run: { status: string; sessionId: string | null } };
    expect(runBody.run.status).toBe("completed");
    expect(adapter.prompts).toEqual([withClosingNote("Read the overnight logs", { routine: true })]);
    const path = `/api/schedules/${schedule.id}`;

    const disabled = await help(handle, path, { method: "PATCH", body: JSON.stringify({ enabled: false }) });
    expect(((await disabled.json()) as { schedule: ScheduleRecord }).schedule.enabled).toBe(false);
    const invalid = await help(handle, path, { method: "PATCH", body: JSON.stringify({ timing: { kind: "every", everyMinutes: 0 } }) });
    expect(invalid.status).toBe(400);

    const runs = (await (await help(handle, `${path}/runs`)).json()) as { runs: { status: string }[] };
    expect(runs.runs.map((item) => item.status)).toEqual(["completed"]);

    adapter.finish("Nothing to report");
    await settleTurn();
    expect((await help(handle, path, { method: "DELETE" })).status).toBe(200);
    expect((await help(handle, path, { method: "PATCH", body: "{}" })).status).toBe(404);
    expect((await help(handle, `${path}/run`, { method: "POST" })).status).toBe(404);
    expect((await help(handle, `${path}/runs`)).status).toBe(404);
    ws.close();

    const types = wsEvents.map((event) => event.type);
    expect(types).toContain("schedule.updated");
    expect(types).toContain("schedule.deleted");
    expect(wsEvents.filter((event) => event.type === "schedule.deleted")).toEqual([
      { type: "schedule.deleted", payload: { id: schedule.id } },
    ]);
  });

  test("skips an occurrence missed for longer than the grace window, and notes it", async () => {
    const db = new ThinnyDatabase(":memory:");
    let clock = Date.parse("2026-12-10T06:00:00Z");
    const deliveries: ScheduleRecord[] = [];
    const recorded = captureRecordedRuns(db);
    const runner = new ScheduleRunner({
      db,
      now: () => new Date(clock),
      // The old behavior of the gate: every agent of the daemon may run a task.
      unattendedAgents: () => ["claude", "zcode", "hermes", "acp"],
      emit: () => undefined,
      deliver: async (schedule) => {
        deliveries.push(schedule);
        return { sessionId: "session-1" };
      },
    });
    const schedule = runner.create({
      prompt: "Summarize the week",
      agentType: "claude",
      cwd: "/tmp/schedule-demo",
      timing: { kind: "daily", time: "06:26" },
    });
    const planned = db.getSchedule(schedule.id)!.nextRunAt!;

    // Three days past the planned instant: far beyond the grace window.
    clock = Date.parse(planned) + 3 * 24 * 60 * 60_000;
    expect(await runner.tick()).toBe(0);
    expect(deliveries).toEqual([]);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({ status: "skipped", reason: "missed", scheduledFor: planned });
    expect(recorded[0]?.error).toContain("Missed while ThinnyTT was closed");
    expect(runner.runs(schedule.id)).toHaveLength(1);
    expect(runner.runs(schedule.id)[0]).toMatchObject({ status: "skipped", scheduledFor: planned });
    // The task moves on to the next day, without counting as having run.
    const after = db.getSchedule(schedule.id)!;
    expect(Date.parse(after.nextRunAt!)).toBeGreaterThan(clock);
    expect(after).toMatchObject({ enabled: true, lastRunAt: null, runCount: 0 });
  });

  test("still catches up an occurrence missed within the grace window", async () => {
    const db = new ThinnyDatabase(":memory:");
    let clock = Date.parse("2026-12-03T10:00:00Z");
    const deliveries: ScheduleRecord[] = [];
    const runner = new ScheduleRunner({
      db,
      now: () => new Date(clock),
      // The old behavior of the gate: every agent of the daemon may run a task.
      unattendedAgents: () => ["claude", "zcode", "hermes", "acp"],
      emit: () => undefined,
      deliver: async (schedule) => {
        deliveries.push(schedule);
        return { sessionId: "session-1" };
      },
    });
    const schedule = runner.create({
      prompt: "Check the builds",
      agentType: "claude",
      cwd: "/tmp/schedule-demo",
      timing: { kind: "every", everyMinutes: 30 },
    });

    // Twenty minutes past the planned instant: still worth running.
    clock = Date.parse(schedule.nextRunAt!) + 20 * 60_000;
    expect(await runner.tick()).toBe(1);
    expect(deliveries).toHaveLength(1);
    expect(runner.runs(schedule.id)[0]).toMatchObject({ status: "completed", scheduledFor: schedule.nextRunAt });
  });

  test("switches off a one-time schedule missed for too long", async () => {
    const db = new ThinnyDatabase(":memory:");
    let clock = Date.parse("2026-12-01T10:00:00Z");
    const recorded = captureRecordedRuns(db);
    const runner = new ScheduleRunner({
      db,
      now: () => new Date(clock),
      // The old behavior of the gate: every agent of the daemon may run a task.
      unattendedAgents: () => ["claude", "zcode", "hermes", "acp"],
      emit: () => undefined,
      deliver: async () => ({ sessionId: "session-1" }),
    });
    const once = runner.create({
      prompt: "Wish a good year",
      agentType: "zcode",
      cwd: "/tmp/schedule-demo",
      timing: { kind: "once", at: "2026-12-31T23:00:00Z" },
    });

    // Two days past the planned instant: the only occurrence is gone.
    clock = Date.parse("2027-01-02T10:00:00Z");
    expect(await runner.tick()).toBe(0);
    expect(recorded[0]).toMatchObject({
      status: "skipped",
      reason: "missed",
      scheduledFor: "2026-12-31T23:00:00.000Z",
    });
    expect(db.getSchedule(once.id)).toMatchObject({ enabled: false, nextRunAt: null, runCount: 0, lastRunAt: null });
  });

  test("runs now whatever the delay", async () => {
    const db = new ThinnyDatabase(":memory:");
    let clock = Date.parse("2026-12-03T10:00:00Z");
    const deliveries: ScheduleRecord[] = [];
    const runner = new ScheduleRunner({
      db,
      now: () => new Date(clock),
      // The old behavior of the gate: every agent of the daemon may run a task.
      unattendedAgents: () => ["claude", "zcode", "hermes", "acp"],
      emit: () => undefined,
      deliver: async (schedule) => {
        deliveries.push(schedule);
        return { sessionId: "session-9" };
      },
    });
    const schedule = runner.create({
      prompt: "Summarize the week",
      agentType: "claude",
      cwd: "/tmp/schedule-demo",
      timing: { kind: "every", everyMinutes: 60 },
    });

    // Six days past the planned instant: a manual run goes out all the same.
    clock = Date.parse(schedule.nextRunAt!) + 6 * 24 * 60 * 60_000;
    const run = await runner.runNow(schedule.id);
    expect(run).toMatchObject({ status: "completed", sessionId: "session-9" });
    expect(deliveries).toHaveLength(1);
  });

  test("keeps the rhythm anchored on the missed occurrence", async () => {
    const db = new ThinnyDatabase(":memory:");
    let clock = Date.parse("2026-12-03T09:00:00Z");
    const runner = new ScheduleRunner({
      db,
      now: () => new Date(clock),
      // The old behavior of the gate: every agent of the daemon may run a task.
      unattendedAgents: () => ["claude", "zcode", "hermes", "acp"],
      emit: () => undefined,
      deliver: async () => ({ sessionId: "session-1" }),
    });
    const schedule = runner.create({
      prompt: "Check the builds",
      agentType: "claude",
      cwd: "/tmp/schedule-demo",
      timing: { kind: "every", everyMinutes: 30 },
    });
    expect(schedule.nextRunAt).toBe("2026-12-03T09:30:00.000Z");

    // The planned occurrence (09:30) was five hours ago, and the clock sits off the rhythm.
    clock = Date.parse("2026-12-03T14:35:00Z");
    expect(await runner.tick()).toBe(0);
    // The next occurrence follows the grid of the rhythm (15:00), not the clock plus thirty minutes (15:05).
    expect(db.getSchedule(schedule.id)?.nextRunAt).toBe("2026-12-03T15:00:00.000Z");
    expect(db.getSchedule(schedule.id)).toMatchObject({ enabled: true, runCount: 0 });
  });
});
