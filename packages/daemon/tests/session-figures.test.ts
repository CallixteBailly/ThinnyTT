import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentCapabilities, type AgentType, type TurnUsage } from "@thinnytt/shared";
import type { AgentAdapter, DiscoveredSession, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator, type OrchestratorOptions } from "../src/orchestrator";

/** Writes down its orders. Each turn answers with the next queued result and reports the queued usage. */
class ScriptedAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  /** Runnable unattended, so the tasks of these tests may run it. */
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES, unattended: true };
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

  const build = async (options: Pick<OrchestratorOptions, "verifyRunner" | "now"> = {}) => {
    dir ||= mkdtempSync(join(tmpdir(), "thinny-figures-"));
    const db = new ThinnyDatabase(join(dir, "daemon.sqlite"));
    // The orders of this page without an agent stood on claude before the built-in agent became
    // the default, and no thinny adapter is wired here.
    db.saveSettingsPatch({ defaultAgent: "claude" });
    const claude = new ScriptedAdapter("claude");
    orchestrator = new ThinnyOrchestrator({
      ...options,
      db,
      autoDiscoverOnInit: false,
      adapters: { claude, zcode: new ScriptedAdapter("zcode"), hermes: new ScriptedAdapter("hermes"), acp: new ScriptedAdapter("acp") },
    });
    orchestrator.projectMemory.ask = async () => JSON.stringify({ add: [], seen: [], forget: [] });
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

    // A report page alone dates the recap too: its session opens on its report, and the page
    // gives the summary when no recap block came with it.
    claude.answers.push({
      ok: true,
      nativeSessionId: "n1",
      outputText: '```report\n<h1>Rien à faire</h1>\n<p class="r-lead">Tout est à jour.</p>\n```',
      summary: "Rien à faire",
    });
    await orch.sendMessageToSession(first.session.id, "encore").turnPromise;
    const paged = db.getSession(first.session.id)!;
    expect(paged.recapAt).not.toBeNull();
    expect(paged.lastSummary).toBe("Rien à faire");

    // A turn without a block clears the date of the recap; the cost adds up.
    claude.answers.push({ ok: true, nativeSessionId: "n1", outputText: "Réponse directe.", summary: "Réponse directe." });
    await orch.sendMessageToSession(first.session.id, "et la suite").turnPromise;
    const again = db.getSession(first.session.id)!;
    expect(again.recapAt).toBeNull();
    expect(again.costUsd).toBeCloseTo(0.87, 6);
  });

  test("reopens a project session with its approval, child, usage, memory and settings after restart", async () => {
    const { db, claude, orch } = await build();
    const settings = { language: "en", colorScheme: "dark", specialistAgents: false } as const;
    db.updateSettings(settings);
    const project = db.upsertProject({ name: "Synthetic project", path: dir, defaultAgent: "claude", gitBranch: null });
    db.addAssistantFactItem({ projectId: project.id, text: "The test queue holds three records." });
    const usage = { inputTokens: 10, outputTokens: 5, cacheReadTokens: 2, cacheWriteTokens: 1, costUsd: 0.29, model: "test", createdAt: new Date().toISOString() };
    claude.usage = usage;
    claude.answers.push({ ok: true, nativeSessionId: "test-parent", outputText: "Done.", summary: "Done." });
    const { session, turnPromise } = await orch.createSession({ projectId: project.id, agentType: "claude", prompt: "Check." });
    await turnPromise;

    const child = db.upsertDiscoveredSession({
      projectId: project.id, projectName: project.name, agentType: "claude", nativeSessionId: "test-child",
      parentNativeId: "test-parent", cwd: dir, title: "Test child", status: "idle", lastSummary: "",
      createdAt: usage.createdAt, updatedAt: usage.createdAt, archivedAt: null, child: true,
    });
    db.linkSubagents();
    const { approval } = await orch.ingestHookEvent("claude", {
      thinnySessionId: session.id, hook_event_name: "PermissionRequest", tool_name: "Read", message: "Read the queue fixture",
    });
    expect(approval).toBeDefined();
    expect(orch.resolveApproval(approval!.id, "allow")?.status).toBe("allowed");
    expect((await orch.closeSession(session.id))?.closedAt).toBeTruthy();
    await orch.shutdown();
    orchestrator = null;

    const reopened = await build();
    expect(reopened.db.getSettings()).toMatchObject(settings);
    expect(reopened.db.getApproval(approval!.id)?.status).toBe("allowed");
    expect(reopened.db.getSession(session.id)?.closedAt).toBeTruthy();
    expect(reopened.orch.reopenSession(session.id)?.closedAt).toBeNull();
    expect(reopened.db.listSessionChildren(session.id).map((child) => child.id)).toEqual([child.id]);
    expect(reopened.db.getSessionParent(child.id)?.id).toBe(session.id);
    expect(reopened.db.listTurnUsage(session.id)).toEqual([expect.objectContaining(usage)]);
    expect((await reopened.orch.getSessionDetail(session.id))?.usage).toMatchObject({
      turns: 1, inputTokens: 10, outputTokens: 5, cacheReadTokens: 2, cacheWriteTokens: 1, costUsd: 0.29,
    });
    expect((await reopened.orch.getSessionDetail(child.id))?.usage).toMatchObject({
      turns: 0, costUsd: null, last: null,
    });
    const preview = reopened.orch.previewOrder(project.id, { order: "Check.", sessionId: session.id });
    expect(preview?.prompt).toContain("The test queue holds three records.");
  });

  test("verifier decides completion even when the agent reports success", async () => {
    const exits = [1, 1, 0];
    const { db, claude, orch } = await build({
      verifyRunner: async (_command, cwd) => {
        expect(cwd).toBe(dir);
        return { code: exits.shift()!, output: "fixture result", timedOut: false };
      },
    });
    db.updateSettings({ specialistAgents: false });
    claude.answers.push({ ok: true, nativeSessionId: null, outputText: "OBJECTIF_ATTEINT", summary: "Done." });
    const { session } = await orch.createSession({ cwd: dir, agentType: "claude" });
    orch.setSessionGoal(session.id, { objective: "Check records", verifyCommand: "fixture-check", maxRounds: 2 });
    await Bun.sleep(0);
    expect(claude.opts).toHaveLength(2);
    expect(claude.opts[1]?.prompt).toContain("The verifier exited with code 1");
    expect(db.getSessionGoal(session.id)).toMatchObject({ phase: "complete", roundsStarted: 2 });
  });

  test("a paused verifier cannot launch a turn after its answer arrives", async () => {
    const answer = Promise.withResolvers<{ code: number; output: string; timedOut: boolean }>();
    const { claude, db, orch } = await build({ verifyRunner: () => answer.promise });
    const { session } = await orch.createSession({ cwd: dir, agentType: "claude" });
    orch.setSessionGoal(session.id, { objective: "Check records", verifyCommand: "fixture-check" });
    orch.pauseSessionGoal(session.id);
    answer.resolve({ code: 1, output: "", timedOut: false });
    await Bun.sleep(0);
    expect(claude.opts).toHaveLength(0);
    expect(db.getSessionGoal(session.id)?.phase).toBe("paused");
  });

  test("repeated resume and shutdown never start an extra turn while verification is pending", async () => {
    const answer = Promise.withResolvers<{ code: number; output: string; timedOut: boolean }>();
    let checks = 0;
    let signal: AbortSignal | undefined;
    const { claude, orch } = await build({
      verifyRunner: (_command, _cwd, _timeout, abortSignal) => {
        checks++;
        signal = abortSignal;
        return answer.promise;
      },
    });
    const { session } = await orch.createSession({ cwd: dir, agentType: "claude" });
    orch.setSessionGoal(session.id, { objective: "Check records", verifyCommand: "fixture-check" });
    orch.resumeSessionGoal(session.id);
    orch.resumeSessionGoal(session.id);
    expect(checks).toBe(1);
    await orch.shutdown();
    orchestrator = null;
    expect(signal?.aborted).toBe(true);
    answer.resolve({ code: 1, output: "", timedOut: false });
    await Bun.sleep(0);
    expect(claude.opts).toHaveLength(0);

    const reopened = await build();
    expect(reopened.claude.opts).toHaveLength(0);
  });

  test("a manual order supersedes a pending verifier and the old result cannot restart the loop", async () => {
    const first = Promise.withResolvers<{ code: number; output: string; timedOut: boolean }>();
    let checks = 0;
    let firstSignal: AbortSignal | undefined;
    const { claude, db, orch } = await build({
      verifyRunner: async (_command, _cwd, _timeout, signal) => {
        if (++checks > 1) return { code: 0, output: "", timedOut: false };
        firstSignal = signal;
        return first.promise;
      },
    });
    const { session } = await orch.createSession({ cwd: dir, agentType: "claude" });
    orch.setSessionGoal(session.id, { objective: "Check records", verifyCommand: "fixture-check" });
    await orch.sendMessageToSession(session.id, "Manual follow-up").turnPromise;
    expect(firstSignal?.aborted).toBe(true);
    first.resolve({ code: 1, output: "stale result", timedOut: false });
    await Bun.sleep(0);

    expect(claude.opts.map(({ prompt }) => prompt)).toEqual(["Manual follow-up"]);
    expect(db.getSessionGoal(session.id)).toMatchObject({ phase: "complete", roundsStarted: 0 });
  });

  test("a failed goal turn cannot recover automatically before or after a restart", async () => {
    let clock = Date.parse("2026-12-17T06:00:00Z");
    const now = () => clock;
    const { db, claude, orch } = await build({ now, verifyRunner: async () => ({ code: 1, output: "", timedOut: false }) });
    db.updateSettings({ autoRetryFailedTurns: true });
    const { session } = await orch.createSession({ cwd: dir, agentType: "claude" });
    claude.answers.push({ ok: false, nativeSessionId: null, outputText: "", error: "Connection reset by peer", summary: "Connection reset by peer" });
    orch.setSessionGoal(session.id, { objective: "Check records", verifyCommand: "fixture-check" });
    await Bun.sleep(0);
    expect(db.getSessionGoal(session.id)?.blockedReason?.code).toBe("turn-error");
    expect(claude.opts).toHaveLength(1);
    clock += 60 * 60_000;
    expect(await orch.settleRecoveries()).toBe(0);
    await orch.shutdown();
    orchestrator = null;

    const restarted = await build({ now });
    expect(await restarted.orch.settleRecoveries()).toBe(0);
    expect(restarted.claude.opts).toHaveLength(0);
    expect(restarted.db.getSessionGoal(session.id)?.blockedReason?.code).toBe("turn-error");
  });

  test("reopens a legacy goal row and starts its window only when resumed", async () => {
    const { orch, db } = await build();
    const { session } = await orch.createSession({ cwd: dir, agentType: "claude" });
    await orch.runSessionCommand(session.id, "/loop Check records");
    orch.pauseSessionGoal(session.id);
    expect(db.getSessionGoal(session.id)?.objective).toBe("Check records");
    await orch.shutdown();
    orchestrator = null;

    const legacy = new Database(join(dir, "daemon.sqlite"));
    try {
      legacy.exec(`
        ALTER TABLE session_goals DROP COLUMN verify_command;
        ALTER TABLE session_goals DROP COLUMN max_cost_usd;
        ALTER TABLE session_goals DROP COLUMN max_minutes;
        ALTER TABLE session_goals DROP COLUMN started_at;
        ALTER TABLE session_goals DROP COLUMN requires_cost_telemetry;
        ALTER TABLE schedules DROP COLUMN goal_json;
      `);
    } finally {
      legacy.close();
    }

    const reopened = await build();
    expect(reopened.db.getSessionGoal(session.id)).toMatchObject({
      objective: "Check records", startedAt: null, maxCostUsd: null, maxMinutes: null, verifyCommand: null,
    });
    expect(reopened.claude.opts).toHaveLength(0);
    reopened.orch.resumeSessionGoal(session.id);
    expect(reopened.db.getSessionGoal(session.id)?.startedAt).toBeTruthy();
    reopened.orch.pauseSessionGoal(session.id);
  });

  test("a timed-out verifier blocks without a paid continuation", async () => {
    const { claude, db, orch } = await build({
      verifyRunner: async () => ({ code: null, output: "", timedOut: true }),
    });
    const { session } = await orch.createSession({ cwd: dir, agentType: "claude" });
    orch.setSessionGoal(session.id, { objective: "Check records", verifyCommand: "fixture-check" });
    await Bun.sleep(0);
    expect(claude.opts).toHaveLength(0);
    expect(db.getSessionGoal(session.id)?.blockedReason?.code).toBe("verifier-error");
  });

  test("elapsed time is checked again after a failing verifier", async () => {
    let clock = Date.parse("2026-12-17T06:00:00Z");
    const result = Promise.withResolvers<{ code: number; output: string; timedOut: boolean }>();
    const { claude, db, orch } = await build({ now: () => clock, verifyRunner: () => result.promise });
    const { session } = await orch.createSession({ cwd: dir, agentType: "claude" });
    orch.setSessionGoal(session.id, { objective: "Check records", maxMinutes: 1, verifyCommand: "fixture-check" });
    clock += 60_000;
    result.resolve({ code: 1, output: "", timedOut: false });
    await Bun.sleep(0);

    expect(claude.opts).toHaveLength(0);
    expect(db.getSessionGoal(session.id)?.blockedReason?.code).toBe("time-cap");
  });

  test("goal limits stop continuation and a cost-cap resume opens a new window", async () => {
    let clock = Date.parse("2026-12-17T06:00:00Z");
    const { db, claude, orch } = await build({ now: () => clock });
    db.updateSettings({ goalMaxCostUsd: 1, goalMaxMinutes: 120, specialistAgents: false });
    const { session } = await orch.createSession({ cwd: dir, agentType: "claude" });
    const initial = orch.setSessionGoal(session.id, { objective: "Check records" }, { deferStart: true });
    db.addTurnUsage(session.id, { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 1, model: "test", createdAt: initial.startedAt! });
    orch.resumeSessionGoal(session.id);
    expect(db.getSessionGoal(session.id)).toMatchObject({ maxCostUsd: null, blockedReason: { code: "cost-cap" } });
    expect(claude.opts).toHaveLength(0);

    clock += 1000;
    orch.resumeSessionGoal(session.id, undefined, { maxCostUsd: 2 });
    expect(db.getSessionGoal(session.id)).toMatchObject({ maxCostUsd: 2, startedAt: new Date(clock).toISOString() });
    expect(claude.opts.length).toBe(1);
    orch.pauseSessionGoal(session.id);
    await Bun.sleep(0);

    clock += 120 * 60_000;
    orch.resumeSessionGoal(session.id);
    expect(db.getSessionGoal(session.id)?.blockedReason?.code).toBe("time-cap");
    expect(claude.opts).toHaveLength(1);
  });

  test("each reused scheduled goal opens a fresh window and waits when cost cannot be measured", async () => {
    let clock = Date.parse("2026-12-17T06:00:00Z");
    const { db, claude, orch } = await build({ now: () => clock });
    db.updateSettings({ specialistAgents: false });
    const schedule = orch.schedules.create({
      title: "Test", prompt: "Check the queue.", agentType: "claude", cwd: dir, target: "reuse",
      timing: { kind: "once", at: "2099-01-01T08:00:00Z" },
      goal: { objective: "Check records", maxCostUsd: 1 },
    });
    expect(db.getSchedule(schedule.id)?.goal).toMatchObject({ objective: "Check records", maxCostUsd: 1 });
    const first = await orch.schedules.runNow(schedule.id);
    expect(first?.sessionId).toBeTruthy();
    await Bun.sleep(0);
    const sessionId = first!.sessionId!;
    expect(db.getSessionGoal(sessionId)).toMatchObject({
      startedAt: new Date(clock).toISOString(), roundsStarted: 0, blockedReason: { code: "cost-unavailable" },
    });

    db.addTurnUsage(sessionId, { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 1, model: "test", createdAt: new Date(clock).toISOString() });
    clock += 60_000;
    expect((await orch.schedules.runNow(schedule.id))?.sessionId).toBe(sessionId);
    await Bun.sleep(0);
    expect(db.getSessionGoal(sessionId)).toMatchObject({
      startedAt: new Date(clock).toISOString(), roundsStarted: 0, blockedReason: { code: "cost-unavailable" },
    });
    expect(claude.opts.map(({ prompt }) => prompt.includes("Check the queue."))).toEqual([true, true]);
    expect(orch.schedules.update(schedule.id, { goal: null })?.goal).toBeNull();
    expect(db.getSessionGoal(sessionId)?.objective).toBe("Check records");
    await orch.shutdown();
    orchestrator = null;
    const restarted = await build({ now: () => clock });
    expect(restarted.db.getSessionGoal(sessionId)?.requiresCostTelemetry).toBe(true);
    expect(restarted.claude.opts).toHaveLength(0);
    restarted.orch.resumeSessionGoal(sessionId);
    await Bun.sleep(0);
    expect(restarted.claude.opts).toHaveLength(1);
    expect(restarted.db.getSessionGoal(sessionId)?.blockedReason?.code).toBe("cost-unavailable");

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
