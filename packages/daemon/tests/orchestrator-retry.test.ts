import { afterEach, describe, expect, test } from "bun:test";
import type { AgentAvailability, AgentType, ServerEvent } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { JarvisSupervisor } from "../src/jarvis";
import { ThinnyOrchestrator } from "../src/orchestrator";

class ScriptedAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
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

    // Retry errored session without prompt -> moves back to idle
    const resetOnly = orchestrator.retrySession(created.session.id);
    expect(resetOnly).not.toBeNull();
    expect(resetOnly!.session.status).toBe("idle");
    expect(resetOnly!.turnPromise).toBeNull();
    expect(updatedStatuses).toContain("idle");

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
      jarvisProvider: "deterministic",
      jarvisAutonomousEnabled: true,
      jarvisMaxRetries: 0,
      language: "en",
    });
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: claudeMock },
    });
    await orchestrator.init();
    await orchestrator.addProject({ name: "Api", path: "/tmp/api-resume", defaultAgent: "claude" });

    const jarvis = new JarvisSupervisor(orchestrator);
    const { mission, completionPromise } = jarvis.startAutonomousMission(
      "run claude build on Api",
      "en",
    );
    const paused = await completionPromise;
    expect(paused.status).toBe("waiting_human");
    expect(paused.summary).toContain("Retry or skip");
    expect(paused.steps[0]!.status).toBe("failed");

    // Resume mission with custom prompt after fixing root cause
    failStep = false;
    const resumed = jarvis.resumeMission(mission.id, {
      retryPrompt: "Use mock config and run build",
    });
    expect(resumed).not.toBeNull();
    expect(resumed!.status).toBe("running");

    const finished = await jarvis.waitForMission(mission.id)!;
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
      jarvisProvider: "deterministic",
      jarvisAutonomousEnabled: true,
      jarvisMaxRetries: 0,
      language: "en",
    });
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: claudeMock, hermes: hermesMock },
    });
    await orchestrator.init();
    await orchestrator.addProject({ name: "Core", path: "/tmp/core-skip", defaultAgent: "claude" });

    const jarvis = new JarvisSupervisor(orchestrator);
    const { mission, completionPromise } = jarvis.startAutonomousMission(
      "run claude lint on Core then ask hermes to write changelog for Core",
      "en",
    );
    const paused = await completionPromise;
    expect(paused.status).toBe("waiting_human");
    expect(paused.steps[0]!.status).toBe("failed");
    expect(paused.steps[1]!.status).toBe("pending");

    const failedSessionId = paused.steps[0]!.sessionId!;
    expect(db.getSession(failedSessionId)?.status).toBe("error");

    const resumed = jarvis.resumeMission(mission.id, { skipFailedStep: true });
    expect(resumed).not.toBeNull();
    expect(resumed!.status).toBe("running");

    const finished = await jarvis.waitForMission(mission.id)!;
    expect(finished.status).toBe("completed");
    expect(finished.steps[0]!.lastOutput).toContain("Skipped");
    expect(finished.steps[1]!.status).toBe("completed");
    expect(hermesMock.calls.length).toBe(1);
    // Skipping also cleared the error state on the failed step's session
    expect(db.getSession(failedSessionId)?.status).toBe("idle");
  });

  test("a hung turn ends in a clear retryable error when the safety timeout fires, never stuck in running", async () => {
    // The adapter never resolves on its own: it only settles when cancelled (like a hung CLI)
    const cancelResolvers: Array<(r: TurnResult) => void> = [];
    const claudeMock = new ScriptedAdapter("claude", async () => {
      return await new Promise<TurnResult>((resolve) => {
        cancelResolvers.push(resolve);
      });
    });

    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: {
        claude: claudeMock,
        zcode: new ScriptedAdapter("zcode", async () => ({ ok: true, nativeSessionId: null, outputText: "", summary: "ok" })),
        hermes: new ScriptedAdapter("hermes", async () => ({ ok: true, nativeSessionId: null, outputText: "", summary: "ok" })),
      },
    });
    await orchestrator.init();

    const previous = process.env.THINNY_TURN_TIMEOUT_MS;
    process.env.THINNY_TURN_TIMEOUT_MS = "150";
    try {
      const { session, turnPromise } = await orchestrator.createSession({
        cwd: process.cwd(),
        agentType: "claude",
        title: "Hung turn",
        prompt: "never answers",
      });
      expect(session.status).toBe("running");

      // Give the timeout time to fire
      await Bun.sleep(400);
      // The cancel resolves the underlying turn as "cancelled": it must not overwrite the error
      for (const resolve of cancelResolvers) {
        resolve({ ok: false, nativeSessionId: null, outputText: "", summary: "Cancelled", cancelled: true });
      }
      await turnPromise;

      const after = db.getSession(session.id)!;
      expect(after.status).toBe("error");
      expect(after.lastSummary).toContain("timed out");
      expect(after.lastSummary).toContain("Retry");
      expect(after.progressText).toBeNull();
    } finally {
      if (previous === undefined) {
        delete process.env.THINNY_TURN_TIMEOUT_MS;
      } else {
        process.env.THINNY_TURN_TIMEOUT_MS = previous;
      }
    }
  });
});
