import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ComputerUseService } from "../src/computer-use";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { createDaemonServer, type DaemonServerHandle } from "../src/server";
import { makeTtsEngine, type TtsEngineFixture } from "./support/ttsEngine";

describe("POST /api/computer-use/cancel", () => {
  let handle: DaemonServerHandle | null = null;
  let tmpDir = "";
  let ttsMade: TtsEngineFixture | null = null;
  // The server is given an orchestrator, so its stop() leaves it alone: the test shuts it down
  // itself, before the folder goes, or the Slime timer of a stopped step reads a deleted file.
  let orchestrator: ThinnyOrchestrator | null = null;

  afterEach(async () => {
    if (handle) {
      await handle.stop();
      handle = null;
    }
    if (orchestrator) {
      await orchestrator.shutdown();
      orchestrator = null;
    }
    if (ttsMade) {
      await ttsMade.engine.stop();
      ttsMade.cleanup();
      ttsMade = null;
    }
    if (tmpDir) {
      rmSync(tmpDir, { recursive: true, force: true });
      tmpDir = "";
    }
  });

  test("answers false with no batch, and stops a batch in progress", async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "thinnytt-cua-cancel-"));
    const db = new ThinnyDatabase(join(tmpDir, "test.sqlite"));
    const service = new ComputerUseService({
      getConfig: () => ({ enabled: true, requireApproval: false }),
      runner: async (args) => {
        const sub = args[0] ?? "";
        if (sub === "activity") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              ok: true,
              pointer: { x: 100, y: 200 },
              sinceKeyDown: 38000,
              sinceLeftMouseDown: 38000,
              sinceRightMouseDown: 38000,
              sinceScrollWheel: 38000,
            }),
            stderr: "",
          };
        }
        return { exitCode: 0, stdout: JSON.stringify({ ok: true }), stderr: "" };
      },
    });
    db.updateSettings({ computerUseEnabled: true });
    orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, computerUse: service });
    ttsMade = makeTtsEngine();
    handle = await createDaemonServer({ port: 0, writeDaemonJson: false, orchestrator, tts: ttsMade.engine });
    const headers = { Authorization: `Bearer ${handle.token}`, "Content-Type": "application/json" };

    // No batch in progress: the route says so.
    const idle = await fetch(`${handle.baseUrl}/api/computer-use/cancel`, { method: "POST", headers });
    expect(idle.status).toBe(200);
    expect(await idle.json()).toEqual({ cancelled: false });

    // A batch in progress: a long wait holds it, the route stops it.
    const batch = service.executeBatch({
      defaultDelayMs: 0,
      steps: [{ action: "wait", delayMs: 2000 }, { action: "key", combo: "cmd+c" }],
    });
    await new Promise((r) => setTimeout(r, 150));
    const running = await fetch(`${handle.baseUrl}/api/computer-use/cancel`, { method: "POST", headers });
    expect(running.status).toBe(200);
    expect(await running.json()).toEqual({ cancelled: true });

    const res = await batch;
    expect(res.ok).toBe(false);
    expect(res.stopped).toBe("cancelled");
    expect(res.completed).toBe(1);
    expect(res.results[1]!.ok).toBe(false);
    expect(res.results[1]!.stopped).toBe("cancelled");
    expect(res.results[1]!.error).toBe(
      "Stopped before step 2/2 (Touche cmd+c): the owner asked to stop.",
    );

    // The run is over: the route says so again.
    const after = await fetch(`${handle.baseUrl}/api/computer-use/cancel`, { method: "POST", headers });
    expect(after.status).toBe(200);
    expect(await after.json()).toEqual({ cancelled: false });
  });

  test("refuses a request that carries no token", async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "thinnytt-cua-cancel-"));
    const db = new ThinnyDatabase(join(tmpDir, "test.sqlite"));
    const service = new ComputerUseService({
      getConfig: () => ({ enabled: true, requireApproval: false }),
      runner: async () => ({ exitCode: 0, stdout: JSON.stringify({ ok: true }), stderr: "" }),
    });
    db.updateSettings({ computerUseEnabled: true });
    orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, computerUse: service });
    ttsMade = makeTtsEngine();
    handle = await createDaemonServer({ port: 0, writeDaemonJson: false, orchestrator, tts: ttsMade.engine });

    // No Authorization header, no token in the URL: the same refusal as every /api route.
    const refused = await fetch(`${handle.baseUrl}/api/computer-use/cancel`, { method: "POST" });
    expect(refused.status).toBe(401);
    expect(await refused.json()).toEqual({ error: "Unauthorized" });
  });
});
