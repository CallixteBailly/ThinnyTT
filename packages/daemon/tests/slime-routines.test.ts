import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType, type AssistantMission, type SessionStatus } from "@thinnytt/shared";
import type {
  AgentAdapter,
  DiscoveredSession,
  StartTurnOptions,
  TurnHandle,
  TurnResult,
} from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { createDaemonServer, type DaemonServerHandle } from "../src/server";
import { makeTtsEngine, type TtsEngineFixture } from "./support/ttsEngine";

/** Answers each order when the test says so, with the text the test gives. */
class ScriptedAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  /** Runnable unattended, so the tasks of these tests may run it. */
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES, unattended: true };
  private finish: ((result: TurnResult) => void) | null = null;

  constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect(): Promise<AgentAvailability> {
    return { agentType: this.agentType, installed: true, binaryPath: `/mock/${this.agentType}`, acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions(): Promise<DiscoveredSession[]> {
    return [];
  }

  public startOrContinueTurn(_opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    const resultPromise = new Promise<TurnResult>((resolve) => {
      this.finish = resolve;
    });
    return { handle: { cancel: async () => undefined }, resultPromise };
  }

  public reply(text: string): void {
    this.finish?.({ ok: true, nativeSessionId: `native-${this.agentType}`, outputText: text, summary: text.slice(0, 60) });
    this.finish = null;
  }

  public fail(message: string): void {
    this.finish?.({
      ok: false,
      nativeSessionId: `native-${this.agentType}`,
      outputText: "",
      summary: `Error: ${message}`,
      error: message,
    });
    this.finish = null;
  }
}

describe("The routines the slime state carries", () => {
  let orchestrator: ThinnyOrchestrator | null = null;
  let handle: DaemonServerHandle | null = null;
  let ttsMade: TtsEngineFixture | null = null;
  const tempDirs: string[] = [];

  afterEach(async () => {
    if (handle) {
      await handle.stop();
      handle = null;
    }
    if (ttsMade) {
      await ttsMade.engine.stop();
      ttsMade.cleanup();
      ttsMade = null;
    }
    if (orchestrator) {
      await orchestrator.shutdown();
      orchestrator = null;
    }
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  // The four agents are scripted: left real, each is asked its version at every start.
  const build = async (init = true) => {
    const dir = mkdtempSync(join(tmpdir(), "thinny-routines-"));
    tempDirs.push(dir);
    const db = new ThinnyDatabase(join(dir, "daemon.sqlite"));
    const agents = {
      claude: new ScriptedAdapter("claude"),
      zcode: new ScriptedAdapter("zcode"),
      hermes: new ScriptedAdapter("hermes"),
      acp: new ScriptedAdapter("acp"),
    };
    orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, adapters: agents });
    if (init) await orchestrator.init();
    return { db, agents, orch: orchestrator };
  };

  const waitForStatus = async (db: ThinnyDatabase, sessionId: string, status: SessionStatus) => {
    for (let tries = 0; tries < 200 && db.getSession(sessionId)?.status !== status; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(db.getSession(sessionId)?.status).toBe(status);
  };

  const routineOf = (orch: ThinnyOrchestrator, id: string) =>
    orch.getSlimeState().routines?.find((item) => item.id === id) ?? null;

  const once = { kind: "once", at: "2099-01-01T08:00:00Z" } as const;

  test("follows the session of the last run, and carries the recap of its last answer", async () => {
    const { db, agents, orch } = await build();
    // The recap comes as the agent laid it out: the lines of its block, bullets included.
    const recap = "- Boîte triée.\n- 3 messages attendent ta réponse.";
    const answer = ["Voici le détail.", "```recap", "- Boîte triée.", "- 3 messages attendent ta réponse.", "```", "Détail technique."].join("\n");
    const task = orch.schedules.create({ title: "Outlook", prompt: "Résume mes mails dans Outlook", agentType: "claude", timing: once });

    // Nothing has run yet: the task is there with its rhythm, and no run.
    expect(orch.getSlimeState().routines).toEqual([expect.objectContaining({ id: task.id, title: "Outlook", enabled: true, runCount: 0, lastRun: null })]);

    const run = await orch.schedules.runNow(task.id);
    const sessionId = run?.sessionId ?? "";
    // The order was delivered and the agent is at work: a run recorded as delivered is still in progress.
    await waitForStatus(db, sessionId, "running");
    expect(routineOf(orch, task.id)?.lastRun).toEqual(
      expect.objectContaining({ outcome: "running", sessionId, hasReport: false, recap: null }),
    );

    db.updateSession(sessionId, { status: "waiting_approval" });
    expect(routineOf(orch, task.id)?.lastRun?.outcome).toBe("waiting");

    agents.claude.reply(answer);
    await waitForStatus(db, sessionId, "completed");
    expect(routineOf(orch, task.id)?.lastRun).toEqual(
      expect.objectContaining({
        outcome: "done",
        sessionId,
        hasReport: true,
        recap,
        headline: "Boîte triée.",
        summary: null,
        error: null,
      }),
    );

    // Reasoning stored later never stands in for the answer: the recap of the run is still the one read.
    db.addMessage({ sessionId, role: "assistant", kind: "thinking", content: "Je réfléchis encore." });
    expect(routineOf(orch, task.id)?.lastRun?.recap).toBe(recap);
  });

  test("keeps the summary when the run wrote no recap, and names a failure, a pause and a missed occurrence", async () => {
    const { db, agents, orch } = await build();
    const plain = orch.schedules.create({ title: "Plain", prompt: "Dis bonjour", agentType: "claude", timing: once });
    const first = await orch.schedules.runNow(plain.id);
    agents.claude.reply("Bonjour.");
    await waitForStatus(db, first?.sessionId ?? "", "completed");
    expect(routineOf(orch, plain.id)?.lastRun).toEqual(
      expect.objectContaining({ outcome: "done", hasReport: false, recap: null, summary: "Bonjour." }),
    );

    const broken = orch.schedules.create({ title: "Broken", prompt: "Fais tomber le serveur", agentType: "zcode", timing: once });
    const failed = await orch.schedules.runNow(broken.id);
    agents.zcode.fail("Agent introuvable");
    await waitForStatus(db, failed?.sessionId ?? "", "error");
    expect(routineOf(orch, broken.id)?.lastRun).toEqual(expect.objectContaining({ outcome: "failed", hasReport: false, recap: null }));

    const paused = orch.schedules.create({ title: "Paused", prompt: "Plus tard", agentType: "claude", timing: { kind: "daily", time: "08:30" } });
    orch.schedules.update(paused.id, { enabled: false });
    expect(routineOf(orch, paused.id)).toEqual(expect.objectContaining({ enabled: false, lastRun: null }));

    // The newest run of a task is the one read, even when an older one went through.
    const missedAt = new Date().toISOString();
    db.addScheduleRun({
      id: "run-missed",
      scheduleId: plain.id,
      scheduledFor: missedAt,
      sessionId: null,
      status: "skipped",
      reason: "missed",
      error: `Missed while ThinnyTT was closed: planned for ${missedAt}.`,
      createdAt: missedAt,
    });
    expect(routineOf(orch, plain.id)?.lastRun).toEqual(
      expect.objectContaining({ outcome: "missed", sessionId: null, hasReport: false, recap: null }),
    );
  });

  test("carries the missions of the assistant at work, and answers the slime state alone", async () => {
    const { db, orch } = await build(false);
    const mission = (id: string, status: AssistantMission["status"], minutesAgo: number) => {
      const at = new Date(Date.now() - minutesAgo * 60_000).toISOString();
      db.upsertMission({ id, goal: `Mission ${id}`, language: "fr", status, steps: [], summary: "", createdAt: at, updatedAt: at });
    };
    mission("mis-running", "running", 1);
    mission("mis-waiting", "waiting_human", 2);
    mission("mis-done", "completed", 0);
    orch.schedules.create({ title: "Outlook", prompt: "Résume mes mails dans Outlook", agentType: "claude", timing: once });

    const uiDir = mkdtempSync(join(tmpdir(), "thinny-routines-ui-"));
    tempDirs.push(uiDir);
    writeFileSync(join(uiDir, "index.html"), "<!doctype html><html><body>ThinnyUI</body></html>", "utf8");
    ttsMade = makeTtsEngine();
    handle = await createDaemonServer({ port: 0, writeDaemonJson: false, uiDir, orchestrator: orch, computerUseSocket: false, tts: ttsMade.engine });

    const state = orch.getSlimeState();
    expect(state.activeMissions?.map((item) => item.id).sort()).toEqual(["mis-running", "mis-waiting"]);
    expect(state.routines?.map((item) => item.title)).toEqual(["Outlook"]);

    // The token of the daemon is asked there as on every other route.
    expect((await fetch(`${handle.baseUrl}/api/slime-state`)).status).toBe(401);
    const response = await fetch(`${handle.baseUrl}/api/slime-state`, { headers: { Authorization: `Bearer ${handle.token}` } });
    const body = (await response.json()) as { slimeState: { routines: unknown[]; activeMissions: unknown[] } };
    expect(Object.keys(body)).toEqual(["slimeState"]);
    expect(body.slimeState.routines).toHaveLength(1);
    expect(body.slimeState.activeMissions).toHaveLength(2);
  });
});
