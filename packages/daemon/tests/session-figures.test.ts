import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentCapabilities, type AgentType, type TurnUsage } from "@thinnytt/shared";
import type { AgentAdapter, DiscoveredSession, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";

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
