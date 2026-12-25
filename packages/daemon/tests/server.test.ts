import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType, type ServerEvent } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { createDaemonServer, type DaemonServerHandle } from "../src/server";

class InstantMockAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES };

  constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect(): Promise<AgentAvailability> {
    return {
      agentType: this.agentType,
      installed: true,
      binaryPath: `/mock/${this.agentType}`,
      acpAvailable: false,
      version: "mock-1.0",
    };
  }

  public async discoverSessions() {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): {
    handle: TurnHandle;
    resultPromise: Promise<TurnResult>;
  } {
    const nativeId = opts.nativeSessionId ?? `${this.agentType}-mock-session`;
    const resultPromise = (async (): Promise<TurnResult> => {
      opts.callbacks.onNativeSessionId?.(nativeId);
      const reply = `Executed [${this.agentType}]: ${opts.prompt}`;
      opts.callbacks.onDelta?.(reply);
      return {
        ok: true,
        nativeSessionId: nativeId,
        outputText: reply,
        summary: reply,
      };
    })();

    return {
      handle: { cancel: async () => undefined },
      resultPromise,
    };
  }
}

let handle: DaemonServerHandle | null = null;
const tempDirs: string[] = [];

afterEach(async () => {
  if (handle) {
    await handle.stop();
    handle = null;
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Daemon HTTP REST & WebSocket Server", () => {
  test("enforces bearer auth, executes full REST lifecycle, hooks, the assistant, and streams live WS events", async () => {
    const uiDir = mkdtempSync(join(tmpdir(), "thinny-ui-test-"));
    tempDirs.push(uiDir);
    writeFileSync(join(uiDir, "index.html"), "<!doctype html><html><body>ThinnyUI</body></html>", "utf8");

    const db = new ThinnyDatabase(":memory:");
    db.updateSettings({ assistantProvider: "deterministic", language: "en" });
    const orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: {
        claude: new InstantMockAdapter("claude"),
        zcode: new InstantMockAdapter("zcode"),
        hermes: new InstantMockAdapter("hermes"),
      },
    });

    handle = await createDaemonServer({
      port: 0,
      writeDaemonJson: false,
      uiDir,
      orchestrator,
    });

    const authHeaders = {
      Authorization: `Bearer ${handle.token}`,
      "Content-Type": "application/json",
    };

    // 1. Public health check works without auth
    const healthRes = await fetch(`${handle.baseUrl}/health`);
    expect(healthRes.status).toBe(200);
    const healthBody = (await healthRes.json()) as { ok: boolean; version: string };
    expect(healthBody.ok).toBe(true);

    // 2. Protected routes reject missing/invalid token
    const unauthState = await fetch(`${handle.baseUrl}/api/state`);
    expect(unauthState.status).toBe(401);

    const unauthHook = await fetch(`${handle.baseUrl}/hooks/claude`, {
      method: "POST",
      body: JSON.stringify({ event: "Stop" }),
    });
    expect(unauthHook.status).toBe(401);

    // 3. Connect WebSocket and verify initial snapshot + live broadcast events
    const wsEvents: ServerEvent[] = [];
    const ws = new WebSocket(handle.wsUrl);
    await new Promise<void>((resolveReady, rejectReady) => {
      const timer = setTimeout(() => rejectReady(new Error("WS connect timeout")), 5000);
      ws.onmessage = (ev) => {
        const parsed = JSON.parse(String(ev.data)) as ServerEvent;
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

    // 4. Create project
    const projRes = await fetch(`${handle.baseUrl}/api/projects`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ name: "ThinnyTest", path: uiDir, defaultAgent: "claude" }),
    });
    expect(projRes.status).toBe(201);
    const { project } = (await projRes.json()) as { project: { id: string; name: string } };
    expect(project.name).toBe("ThinnyTest");

    // 5. Create session with initial prompt
    const sessRes = await fetch(`${handle.baseUrl}/api/sessions`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        projectId: project.id,
        agentType: "claude",
        prompt: "Inspect codebase",
      }),
    });
    expect(sessRes.status).toBe(201);
    const { session } = (await sessRes.json()) as { session: { id: string } };

    // Wait briefly for instant mock turn to complete
    await Bun.sleep(40);

    // 6. Continue session with follow-up order
    const msgRes = await fetch(`${handle.baseUrl}/api/sessions/${session.id}/messages`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ prompt: "Add unit test" }),
    });
    expect(msgRes.status).toBe(202);
    await Bun.sleep(40);

    const detailRes = await fetch(`${handle.baseUrl}/api/sessions/${session.id}`, {
      headers: authHeaders,
    });
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as {
      session: { status: string };
      messages: Array<{ role: string; content: string }>;
    };
    expect(detail.session.status).toBe("completed");
    expect(detail.messages.some((m) => m.content.includes("Add unit test"))).toBe(true);

    // 7. Ingest hook permission request and resolve approval
    const hookRes = await fetch(`${handle.baseUrl}/hooks/claude`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Thinny-Hook-Secret": handle.hookSecret,
      },
      body: JSON.stringify({
        thinnySessionId: session.id,
        hook_event_name: "PermissionRequest",
        tool_name: "Bash",
        message: "Run bun test",
      }),
    });
    expect(hookRes.status).toBe(200);
    const hookBody = (await hookRes.json()) as { approval?: { id: string } };
    expect(hookBody.approval?.id).toBeDefined();

    const resolveRes = await fetch(
      `${handle.baseUrl}/api/approvals/${hookBody.approval!.id}/resolve`,
      {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ decision: "allow", note: "Safe test run" }),
      },
    );
    expect(resolveRes.status).toBe(200);
    const resolvedBody = (await resolveRes.json()) as { approval: { status: string } };
    expect(resolvedBody.approval.status).toBe("allowed");

    // 8. Close, reopen, and archive session
    const closeRes = await fetch(`${handle.baseUrl}/api/sessions/${session.id}/close`, {
      method: "POST",
      headers: authHeaders,
    });
    expect(closeRes.status).toBe(200);
    expect(((await closeRes.json()) as { session: { closedAt: string | null } }).session.closedAt).not.toBeNull();

    const reopenRes = await fetch(`${handle.baseUrl}/api/sessions/${session.id}/reopen`, {
      method: "POST",
      headers: authHeaders,
    });
    expect(reopenRes.status).toBe(200);
    expect(((await reopenRes.json()) as { session: { closedAt: string | null } }).session.closedAt).toBeNull();

    const archiveRes = await fetch(`${handle.baseUrl}/api/sessions/${session.id}/archive`, {
      method: "POST",
      headers: authHeaders,
    });
    expect(archiveRes.status).toBe(200);
    expect(((await archiveRes.json()) as { session: { status: string } }).session.status).toBe("archived");

    // 9. Assistant message endpoint (must expose speakId matching the assistant.speak WS event)
    const assistantRes = await fetch(`${handle.baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        text: "Status",
        language: "en",
        source: "voice",
      }),
    });
    expect(assistantRes.status).toBe(200);
    const assistantBody = (await assistantRes.json()) as {
      speakId: string;
      messageId: string;
      replyText: string;
      speechText: string;
      language: string;
    };
    expect(assistantBody.language).toBe("en");
    expect(assistantBody.speechText.length).toBeGreaterThan(0);
    expect(typeof assistantBody.speakId).toBe("string");
    expect(assistantBody.speakId.length).toBeGreaterThan(0);
    expect(assistantBody.messageId.length).toBeGreaterThan(0);

    // 9b. speakId in HTTP response matches the speakId broadcast on assistant.speak
    await Bun.sleep(40);
    const speakEvents = wsEvents.filter((e): e is Extract<ServerEvent, { type: "assistant.speak" }> => e.type === "assistant.speak");
    const matchingSpeak = speakEvents.find((e) => e.payload.messageId === assistantBody.messageId);
    expect(matchingSpeak).toBeDefined();
    expect(matchingSpeak!.payload.speakId).toBe(assistantBody.speakId);

    // 10. Settings PATCH & GET: the assistant name is stored clean, the wake word setting round-trips
    const patchSettings = await fetch(`${handle.baseUrl}/api/settings`, {
      method: "PATCH",
      headers: authHeaders,
      body: JSON.stringify({ language: "fr", ttsEnabled: true, assistantName: "  Alfred  ", wakeWordEnabled: false }),
    });
    expect(patchSettings.status).toBe(200);
    const settingsRes = await fetch(`${handle.baseUrl}/api/settings`, { headers: authHeaders });
    const settingsBody = (await settingsRes.json()) as {
      settings: { language: string; assistantName: string; wakeWordEnabled: boolean };
    };
    expect(settingsBody.settings.language).toBe("fr");
    expect(settingsBody.settings.assistantName).toBe("Alfred");
    expect(settingsBody.settings.wakeWordEnabled).toBe(false);

    // 10b. The voice state route knows the standby state of the always-on microphone
    const standbyRes = await fetch(`${handle.baseUrl}/api/voice/state`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ state: "standby", subtitle: "hello Alfred" }),
    });
    expect(standbyRes.status).toBe(200);
    const standbyBody = (await standbyRes.json()) as { slimeState: { mood: string; subtitle: string } };
    expect(standbyBody.slimeState.mood).toBe("standby");
    expect(standbyBody.slimeState.subtitle).toBe("hello Alfred");
    const badStateRes = await fetch(`${handle.baseUrl}/api/voice/state`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ state: "sleeping" }),
    });
    expect(badStateRes.status).toBe(400);
    await fetch(`${handle.baseUrl}/api/voice/state`, { method: "POST", headers: authHeaders, body: JSON.stringify({ state: "idle" }) });

    // 11. Static UI serving and path traversal prevention
    const htmlRes = await fetch(`${handle.baseUrl}/`);
    expect(htmlRes.status).toBe(200);
    expect(await htmlRes.text()).toContain("ThinnyUI");

    const traversalRes = await fetch(`${handle.baseUrl}/..%2f..%2fetc/passwd`);
    expect(traversalRes.status).toBe(403);

    const normalizedRes = await fetch(`${handle.baseUrl}/%2e%2e/%2e%2e/etc/passwd`);
    const normalizedBody = await normalizedRes.text();
    expect(normalizedBody).not.toContain("root:");

    // 12. Verify live WS received real-time events
    await Bun.sleep(40);
    const eventTypes = new Set(wsEvents.map((e) => e.type));
    expect(eventTypes.has("project.updated")).toBe(true);
    expect(eventTypes.has("session.updated")).toBe(true);
    expect(eventTypes.has("session.message")).toBe(true);
    expect(eventTypes.has("approval.created")).toBe(true);
    expect(eventTypes.has("approval.resolved")).toBe(true);
    expect(eventTypes.has("assistant.speak")).toBe(true);
    expect(eventTypes.has("slime.state")).toBe(true);

    ws.close();
  });

  test("serves the files of the interface as it holds them, and a vector with a policy that lets it paint and do nothing else", async () => {
    const uiDir = mkdtempSync(join(tmpdir(), "thinny-ui-test-"));
    tempDirs.push(uiDir);
    writeFileSync(join(uiDir, "index.html"), "<!doctype html><html><body>ThinnyUI</body></html>", "utf8");
    mkdirSync(join(uiDir, "openconnector-logos"));
    writeFileSync(join(uiDir, "openconnector-logos", "a.svg"), '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>', "utf8");
    writeFileSync(join(uiDir, "openconnector-logos", "b.png"), new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));

    const db = new ThinnyDatabase(":memory:");
    handle = await createDaemonServer({
      port: 0,
      writeDaemonJson: false,
      uiDir,
      orchestrator: new ThinnyOrchestrator({
        db,
        autoDiscoverOnInit: false,
        adapters: { claude: new InstantMockAdapter("claude") },
      }),
    });

    const page = await fetch(`${handle.baseUrl}/`);
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(page.headers.get("content-security-policy")).toBeNull();
    // Opened as a document, a vector would run in the origin of the console if ever it held a script: it may only paint.
    const vector = await fetch(`${handle.baseUrl}/openconnector-logos/a.svg`);
    expect(vector.status).toBe(200);
    expect(vector.headers.get("content-type")).toBe("image/svg+xml");
    expect(vector.headers.get("content-security-policy")).toBe("default-src 'none'; style-src 'unsafe-inline'");
    const image = await fetch(`${handle.baseUrl}/openconnector-logos/b.png`);
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toBe("image/png");
    expect(image.headers.get("content-security-policy")).toBeNull();
  });

  test("exposes POST /api/sessions/:id/retry and POST /api/assistant/missions/:id/resume for error recovery", async () => {
    let shouldFail = true;
    class FlakyMockAdapter implements AgentAdapter {
      public readonly agentType: AgentType = "claude";
      public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES };

      public async detect(): Promise<AgentAvailability> {
        return {
          agentType: this.agentType,
          installed: true,
          binaryPath: "/mock/flaky-claude",
          acpAvailable: false,
          version: "mock-1.0",
        };
      }

      public async discoverSessions() {
        return [];
      }

      public startOrContinueTurn(opts: StartTurnOptions): {
        handle: TurnHandle;
        resultPromise: Promise<TurnResult>;
      } {
        const resultPromise = (async (): Promise<TurnResult> => {
          if (shouldFail) {
            return {
              ok: false,
              nativeSessionId: "flaky-1",
              outputText: "",
              summary: "Deploy failed",
              error: "Deploy failed",
            };
          }
          const reply = `Recovered: ${opts.prompt}`;
          opts.callbacks.onDelta?.(reply);
          return {
            ok: true,
            nativeSessionId: "flaky-1",
            outputText: reply,
            summary: reply,
          };
        })();
        return {
          handle: { cancel: async () => undefined },
          resultPromise,
        };
      }
    }

    const db = new ThinnyDatabase(":memory:");
    db.updateSettings({ assistantProvider: "deterministic", language: "en" });
    const orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: new FlakyMockAdapter() },
    });

    handle = await createDaemonServer({
      port: 0,
      writeDaemonJson: false,
      uiDir: "",
      orchestrator,
    });

    const authHeaders = {
      Authorization: `Bearer ${handle.token}`,
      "Content-Type": "application/json",
    };

    // Create a session that ends in error
    await fetch(`${handle.baseUrl}/api/projects`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ name: "RetryProj", path: "/tmp/retry-proj", defaultAgent: "claude" }),
    });
    const createRes = await fetch(`${handle.baseUrl}/api/sessions`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ projectId: undefined, cwd: "/tmp/retry-proj", agentType: "claude", prompt: "Deploy app" }),
    });
    expect(createRes.status).toBe(201);
    const { session } = (await createRes.json()) as { session: { id: string } };
    await Bun.sleep(40);

    // While errored, creating another session still works (isolation)
    shouldFail = false;
    const siblingRes = await fetch(`${handle.baseUrl}/api/sessions`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ cwd: "/tmp/retry-proj", agentType: "claude", prompt: "Healthy run" }),
    });
    expect(siblingRes.status).toBe(201);
    await Bun.sleep(40);

    // Retry endpoint without prompt: 202, the last order of the session runs again (and fails again here)
    shouldFail = true;
    const retryResetRes = await fetch(`${handle.baseUrl}/api/sessions/${session.id}/retry`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({}),
    });
    expect(retryResetRes.status).toBe(202);
    expect(((await retryResetRes.json()) as { session: { status: string } }).session.status).toBe("running");
    await Bun.sleep(40);

    // Force error again then retry with prompt: 202 + completed turn
    await fetch(`${handle.baseUrl}/api/sessions/${session.id}/messages`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ prompt: "Fail again" }),
    });
    await Bun.sleep(40);
    expect(
      ((await (await fetch(`${handle.baseUrl}/api/sessions/${session.id}`, { headers: authHeaders })).json()) as {
        session: { status: string };
      }).session.status,
    ).toBe("error");

    shouldFail = false;
    const retryRunRes = await fetch(`${handle.baseUrl}/api/sessions/${session.id}/retry`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ prompt: "Deploy again" }),
    });
    expect(retryRunRes.status).toBe(202);
    const retryRunBody = (await retryRunRes.json()) as { session: { status: string } };
    await Bun.sleep(40);
    const afterRetry = (await (
      await fetch(`${handle.baseUrl}/api/sessions/${session.id}`, { headers: authHeaders })
    ).json()) as { session: { status: string; lastSummary: string } };
    expect(retryRunBody.session.status).toBe("running");
    expect(afterRetry.session.status).toBe("completed");
    expect(afterRetry.session.lastSummary).toContain("Recovered");

    // Mission resume: create a waiting_human mission whose failed step points at an errored session
    shouldFail = true;
    const missionSessionRes = await fetch(`${handle.baseUrl}/api/sessions/${session.id}/messages`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ prompt: "Break deployment" }),
    });
    expect(missionSessionRes.status).toBe(202);
    await Bun.sleep(40);

    const missionId = "mission-resume-test";
    db.upsertMission({
      id: missionId,
      goal: "Deploy app",
      language: "en",
      status: "waiting_human",
      steps: [
        {
          id: "step-1",
          title: "Deploy app",
          agentType: "claude",
          projectPath: "/tmp/retry-proj",
          sessionId: session.id,
          status: "failed",
          attempts: 2,
          lastOutput: "Deploy failed",
        },
      ],
      summary: "Escalation required: step failed",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    shouldFail = false;
    const resumeRes = await fetch(`${handle.baseUrl}/api/assistant/missions/${missionId}/resume`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ retryPrompt: "Retry deploy with rollback plan" }),
    });
    expect(resumeRes.status).toBe(200);
    const resumeBody = (await resumeRes.json()) as { mission: { id: string; status: string } };
    expect(resumeBody.mission.id).toBe(missionId);
    expect(resumeBody.mission.status).toBe("running");

    // Poll until the resumed mission settles (it may complete before waitForMission resolves)
    let finishedMission = db.getMission(missionId)!;
    for (let i = 0; i < 50 && finishedMission.status === "running"; i++) {
      await Bun.sleep(20);
      finishedMission = db.getMission(missionId)!;
    }
    expect(finishedMission.status).toBe("completed");
    expect(finishedMission.steps[0]!.status).toBe("completed");
    expect(finishedMission.steps[0]!.lastOutput).toContain("Retry deploy with rollback plan");

    // Resuming an unknown mission returns 404
    const missingRes = await fetch(`${handle.baseUrl}/api/assistant/missions/does-not-exist/resume`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({}),
    });
    expect(missingRes.status).toBe(404);
  });
});
