import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType, type ServerEvent } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnCallbacks, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { AssistantSupervisor } from "../src/assistant";
import { ThinnyOrchestrator } from "../src/orchestrator";

class ScriptedAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES };
  public calls: Array<{ prompt: string; sessionId: string }> = [];
  private readonly handler: (opts: StartTurnOptions, callIndex: number) => Promise<TurnResult>;

  constructor(
    agentType: AgentType,
    handler: (opts: StartTurnOptions, callIndex: number) => Promise<TurnResult>,
  ) {
    this.agentType = agentType;
    this.handler = handler;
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

  public startOrContinueTurn(opts: StartTurnOptions): {
    handle: TurnHandle;
    resultPromise: Promise<TurnResult>;
  } {
    const idx = this.calls.length;
    this.calls.push({ prompt: opts.prompt, sessionId: opts.sessionId });
    return {
      handle: { cancel: async () => undefined },
      resultPromise: this.handler(opts, idx),
    };
  }
}

let orchestrator: ThinnyOrchestrator | null = null;

afterEach(async () => {
  if (orchestrator) {
    await orchestrator.shutdown();
    orchestrator = null;
  }
});

describe("Session error isolation, retrySession, and mission resume", () => {
  test("retries an errored session to idle or with a new prompt, and leaves non-error sessions unchanged", async () => {
    let shouldFail = true;
    const claudeMock = new ScriptedAdapter("claude", async (opts) => {
      if (shouldFail) {
        return {
          ok: false,
          nativeSessionId: "c-err-1",
          outputText: "",
          summary: "Build crashed",
          error: "Build crashed",
        };
      }
      return {
        ok: true,
        nativeSessionId: "c-err-1",
        outputText: `Recovered: ${opts.prompt}`,
        summary: "Build succeeded",
      };
    });

    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: claudeMock },
    });
    await orchestrator.init();

    const updatedStatuses: string[] = [];
    orchestrator.onEvent((ev: ServerEvent) => {
      if (ev.type === "session.updated") {
        updatedStatuses.push(ev.payload.status);
      }
    });

    // Trigger error on session 1
    const created = await orchestrator.createSession({
      cwd: "/tmp/retry-demo",
      agentType: "claude",
      prompt: "Run broken build",
    });
    const firstTurn = await created.turnPromise!;
    expect(firstTurn.ok).toBe(false);
    expect(db.getSession(created.session.id)?.status).toBe("error");

    // While session 1 is in error, another session can still be created and messaged freely
    shouldFail = false;
    const sibling = await orchestrator.createSession({
      cwd: "/tmp/retry-sibling",
      agentType: "claude",
      prompt: "Run healthy task",
    });
    const siblingTurn = await sibling.turnPromise!;
    expect(siblingTurn.ok).toBe(true);
    expect(db.getSession(sibling.session.id)?.status).toBe("completed");

    // Retrying a non-error session returns it unchanged and starts no turn
    const callsBeforeNoop = claudeMock.calls.length;
    const noopRetry = orchestrator.retrySession(sibling.session.id, "Should not run");
    expect(noopRetry).not.toBeNull();
    expect(noopRetry!.session.status).toBe("completed");
    expect(noopRetry!.turnPromise).toBeNull();
    expect(claudeMock.calls.length).toBe(callsBeforeNoop);

    // Retry without a prompt runs the last order of the session again: that is what the action says
    shouldFail = false;
    const callsBeforeRetry = claudeMock.calls.length;
    const again = orchestrator.retrySession(created.session.id);
    expect(again).not.toBeNull();
    expect(again!.turnPromise).not.toBeNull();
    await again!.turnPromise!;
    expect(claudeMock.calls.length).toBe(callsBeforeRetry + 1);
    expect(claudeMock.calls.at(-1)?.prompt).toContain("Run broken build");
    expect(db.getSession(created.session.id)?.status).toBe("completed");
    expect(updatedStatuses).toContain("completed");

    // Force error again, then retry WITH prompt -> immediately runs new turn and completes
    shouldFail = true;
    const failAgain = orchestrator.sendMessageToSession(created.session.id, "Fail once more");
    await failAgain.turnPromise;
    expect(db.getSession(created.session.id)?.status).toBe("error");

    shouldFail = false;
    const retryWithPrompt = orchestrator.retrySession(created.session.id, "Fix and re-run");
    expect(retryWithPrompt).not.toBeNull();
    expect(retryWithPrompt!.turnPromise).not.toBeNull();
    const recoveredTurn = await retryWithPrompt!.turnPromise!;
    expect(recoveredTurn.ok).toBe(true);
    expect(db.getSession(created.session.id)?.status).toBe("completed");
    expect(db.getSession(created.session.id)?.lastSummary).toBe("Build succeeded");
  });

  test("resumes a waiting_human mission by retrying the failed step with a custom retryPrompt", async () => {
    let failStep = true;
    const claudeMock = new ScriptedAdapter("claude", async (opts) => {
      if (failStep) {
        return {
          ok: false,
          nativeSessionId: "m-err-1",
          outputText: "",
          summary: "Missing env var",
          error: "Missing env var",
        };
      }
      return {
        ok: true,
        nativeSessionId: "m-err-1",
        outputText: `Fixed with prompt: ${opts.prompt}`,
        summary: "Step fixed",
      };
    });

    const db = new ThinnyDatabase(":memory:");
    db.updateSettings({
      assistantProvider: "deterministic",
      assistantAutonomousEnabled: true,
      assistantMaxRetries: 0,
      language: "en",
    });
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: claudeMock },
    });
    await orchestrator.init();
    await orchestrator.addProject({ name: "Api", path: "/tmp/api-resume", defaultAgent: "claude" });

    const assistant = new AssistantSupervisor(orchestrator);
    const { mission, completionPromise } = assistant.startAutonomousMission(
      "run claude build on Api",
      "en",
    );
    const paused = await completionPromise;
    expect(paused.status).toBe("waiting_human");
    expect(paused.summary).toContain("Retry or skip");
    expect(paused.steps[0]!.status).toBe("failed");

    // Resume mission with custom prompt after fixing root cause
    failStep = false;
    const resumed = assistant.resumeMission(mission.id, {
      retryPrompt: "Use mock config and run build",
    });
    expect(resumed).not.toBeNull();
    expect(resumed!.status).toBe("running");

    const finished = await assistant.waitForMission(mission.id)!;
    expect(finished.status).toBe("completed");
    expect(finished.steps[0]!.status).toBe("completed");
    expect(finished.steps[0]!.lastOutput).toContain("Use mock config and run build");
  });

  test("resumes a waiting_human mission with skipFailedStep to complete remaining steps", async () => {
    const claudeMock = new ScriptedAdapter("claude", async () => ({
      ok: false,
      nativeSessionId: "m-skip-1",
      outputText: "",
      summary: "Unrecoverable lint error",
      error: "Unrecoverable lint error",
    }));
    const hermesMock = new ScriptedAdapter("hermes", async (opts) => ({
      ok: true,
      nativeSessionId: "m-skip-2",
      outputText: `Hermes finished: ${opts.prompt}`,
      summary: "Summary ready",
    }));

    const db = new ThinnyDatabase(":memory:");
    db.updateSettings({
      assistantProvider: "deterministic",
      assistantAutonomousEnabled: true,
      assistantMaxRetries: 0,
      language: "en",
    });
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: claudeMock, hermes: hermesMock },
    });
    await orchestrator.init();
    await orchestrator.addProject({ name: "Core", path: "/tmp/core-skip", defaultAgent: "claude" });

    const assistant = new AssistantSupervisor(orchestrator);
    const { mission, completionPromise } = assistant.startAutonomousMission(
      "run claude lint on Core then ask hermes to write changelog for Core",
      "en",
    );
    const paused = await completionPromise;
    expect(paused.status).toBe("waiting_human");
    expect(paused.steps[0]!.status).toBe("failed");
    expect(paused.steps[1]!.status).toBe("pending");

    const failedSessionId = paused.steps[0]!.sessionId!;
    expect(db.getSession(failedSessionId)?.status).toBe("error");

    const resumed = assistant.resumeMission(mission.id, { skipFailedStep: true });
    expect(resumed).not.toBeNull();
    expect(resumed!.status).toBe("running");

    const finished = await assistant.waitForMission(mission.id)!;
    expect(finished.status).toBe("completed");
    expect(finished.steps[0]!.lastOutput).toContain("Skipped");
    expect(finished.steps[1]!.status).toBe("completed");
    expect(hermesMock.calls.length).toBe(1);
    // Skipping also cleared the error state on the failed step's session
    expect(db.getSession(failedSessionId)?.status).toBe("idle");
  });

});

/** An agent that says nothing unless the test speaks for it, and whose turn ends when the test says. */
function silentAgent(): {
  adapter: AgentAdapter;
  callbacks: () => TurnCallbacks | undefined;
  settle: (result: TurnResult) => void;
} {
  let callbacks: TurnCallbacks | undefined;
  let settle: ((result: TurnResult) => void) | null = null;
  const adapter = new ScriptedAdapter("claude", (opts) => {
    callbacks = opts.callbacks;
    return new Promise<TurnResult>((resolve) => {
      settle = resolve;
    });
  });
  return {
    adapter,
    callbacks: () => callbacks,
    settle: (result) => settle?.(result),
  };
}

/** An orchestrator whose silence that ends a turn lasts 120 ms, in place of the minutes of the setting. It answers a folder of its own for the session. */
async function orchestratorOnSilence(agent: AgentAdapter): Promise<string> {
  const db = new ThinnyDatabase(":memory:");
  orchestrator = new ThinnyOrchestrator({
    db,
    autoDiscoverOnInit: false,
    turnIdleTimeoutMs: 120,
    adapters: {
      claude: agent,
      zcode: new ScriptedAdapter("zcode", async () => ({ ok: true, nativeSessionId: null, outputText: "", summary: "ok" })),
      hermes: new ScriptedAdapter("hermes", async () => ({ ok: true, nativeSessionId: null, outputText: "", summary: "ok" })),
    },
  });
  await orchestrator.init();
  // Never the folder of the repository: a session created in a real folder registers it as a
  // project, and a project just registered has its architecture report written in its folder.
  return mkdtempSync(join(tmpdir(), "thinny-silence-"));
}

function dbOf(): ThinnyDatabase {
  return orchestrator!.db;
}

describe("The silence that ends a turn", () => {
  test("a turn whose agent keeps writing is never cut; one whose agent falls silent ends in a clear retryable error", async () => {
    const agent = silentAgent();
    const folder = await orchestratorOnSilence(agent.adapter);
    const orch = orchestrator!;

    const { session, turnPromise } = await orch.createSession({
      cwd: folder,
      agentType: "claude",
      title: "Long turn",
      prompt: "an order that takes its time",
    });
    expect(session.status).toBe("running");

    // The agent writes every 50 ms for four times the silence: a long order goes on.
    for (let round = 0; round < 10; round += 1) {
      await Bun.sleep(50);
      agent.callbacks()?.onDelta?.("still at work");
    }
    expect(dbOf().getSession(session.id)?.status).toBe("running");

    // Then it says nothing: the turn is cancelled and the session ends in a retryable error.
    await Bun.sleep(400);
    const after = dbOf().getSession(session.id)!;
    expect(after.status).toBe("error");
    expect(after.lastSummary).toContain("wrote nothing");
    expect(after.lastSummary).toContain("Retry");
    expect(after.progressText).toBeNull();

    // The cancelled turn resolves afterwards: it must not overwrite the error.
    agent.settle({ ok: false, nativeSessionId: null, outputText: "", summary: "Cancelled", cancelled: true });
    await turnPromise;
    expect(dbOf().getSession(session.id)?.status).toBe("error");
  });

  test("an agent that waits for the approval of its owner is not a silent one: its turn stays", async () => {
    const agent = silentAgent();
    const folder = await orchestratorOnSilence(agent.adapter);
    const orch = orchestrator!;
    // The card waits only under "ask": the agents are allowed everything by default.
    dbOf().updateSettings({ agentApprovals: "ask" });

    const { session } = await orch.createSession({
      cwd: folder,
      agentType: "claude",
      title: "Asking turn",
      prompt: "ask before acting",
    });
    const decision = agent.callbacks()?.onApprovalRequest?.({ toolName: "Bash", description: "erase a folder", payload: {} });
    await Bun.sleep(400);
    expect(dbOf().getSession(session.id)?.status).toBe("waiting_approval");

    const approval = dbOf().listApprovals("pending")[0]!;
    orch.resolveApproval(approval.id, "deny");
    expect(await decision).toBe("deny");
    agent.settle({ ok: true, nativeSessionId: null, outputText: "Stopped", summary: "Stopped" });
    await Bun.sleep(20);
    expect(dbOf().getSession(session.id)?.status).toBe("completed");
  });

  test("the silence is a setting in whole minutes: 15 by default, 0 to never end a turn, an odd value gives the default", () => {
    const db = new ThinnyDatabase(":memory:");
    expect(db.getSettings().turnIdleTimeoutMinutes).toBe(15);
    db.updateSettings({ turnIdleTimeoutMinutes: 0 });
    expect(db.getSettings().turnIdleTimeoutMinutes).toBe(0);
    db.updateSettings({ turnIdleTimeoutMinutes: 45 });
    expect(db.getSettings().turnIdleTimeoutMinutes).toBe(45);
    db.updateSettings({ turnIdleTimeoutMinutes: "soon" as never });
    expect(db.getSettings().turnIdleTimeoutMinutes).toBe(15);
  });
});
