import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ComputerUseService } from "../src/computer-use";
import { ThinnyDatabase } from "../src/db";
import { buildModelsCatalog } from "../src/models-catalog";
import { resolveAndValidateOutboundLlmUrl, validateOutboundLlmUrl } from "../src/net-guard";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { createDaemonServer, type DaemonServerHandle } from "../src/server";
import { makeTtsEngine, type TtsEngineFixture } from "./support/ttsEngine";

describe("validateOutboundLlmUrl SSRF guard", () => {
  test("accepts public HTTPS endpoints", () => {
    expect(validateOutboundLlmUrl("https://api.z.ai/api/paas/v4").hostname).toBe("api.z.ai");
    expect(validateOutboundLlmUrl("https://openrouter.ai/api/v1").hostname).toBe("openrouter.ai");
  });

  test("rejects localhost, loopback, private IPs, and non-http schemes", () => {
    const blocked = [
      "http://localhost:11434/v1",
      "http://127.0.0.1:8080/v1",
      "http://[::1]:8080/v1",
      "http://10.0.0.1/v1",
      "http://192.168.1.25/v1",
      "http://169.254.169.254/latest/meta-data",
      "http://mybox.local/v1",
      "file:///etc/passwd",
      "ftp://example.com/v1",
    ];
    for (const url of blocked) {
      expect(() => validateOutboundLlmUrl(url)).toThrow();
    }
    expect(() => validateOutboundLlmUrl("https://user:pass@api.example.com/v1")).toThrow();
  });

  test("rejects DNS rebinding to loopback or private IPs", async () => {
    await expect(
      resolveAndValidateOutboundLlmUrl("https://api.z.ai/api/paas/v4", async () => [
        { address: "127.0.0.1" },
      ]),
    ).rejects.toThrow();

    await expect(
      resolveAndValidateOutboundLlmUrl("https://openrouter.ai/api/v1", async () => [
        { address: "10.0.0.5" },
      ]),
    ).rejects.toThrow();

    const ok = await resolveAndValidateOutboundLlmUrl("https://api.z.ai/api/paas/v4/", async () => [
      { address: "1.1.1.1" },
    ]);
    expect(ok).toBe("https://api.z.ai/api/paas/v4");
  });
});

describe("ComputerUseService", () => {
  test("blocks mutating actions when disabled, allows read-only apps listing", async () => {
    let enabled = false;
    const recorded: string[][] = [];
    const service = new ComputerUseService({
      getConfig: () => ({ enabled, requireApproval: true }),
      runner: async (args) => {
        recorded.push(args);
        if (args[0] === "apps") {
          return { exitCode: 0, stdout: JSON.stringify({ ok: true, apps: [{ pid: 10, name: "Notes", bundleId: "com.apple.Notes", active: true }] }), stderr: "" };
        }
        return { exitCode: 0, stdout: JSON.stringify({ ok: true, x: 100, y: 200 }), stderr: "" };
      },
    });

    const listRes = await service.executeAction({ action: "list_apps" });
    expect(listRes.ok).toBe(true);

    const blockedClick = await service.executeAction({ action: "click", x: 100, y: 200 });
    expect(blockedClick.ok).toBe(false);
    expect(blockedClick.error).toContain("disabled");

    enabled = true;
    const allowedClick = await service.executeAction({ action: "click", x: 100, y: 200 });
    expect(allowedClick.ok).toBe(true);
    expect(recorded[recorded.length - 1]).toEqual(["click", "--x", "100", "--y", "200"]);

    const invalidKey = await service.executeAction({ action: "key", combo: "cmd+c;rm -rf /" });
    expect(invalidKey.ok).toBe(false);

    const badUrl = await service.executeAction({ action: "open_url", url: "javascript:alert(1)" });
    expect(badUrl.ok).toBe(false);

    const goodUrl = await service.executeAction({ action: "open_url", url: "sncf-connect.com", app: "Google Chrome" });
    expect(goodUrl.ok).toBe(true);
    expect(recorded[recorded.length - 1]).toEqual([
      "open-url",
      "--url",
      "https://sncf-connect.com/",
      "--app",
      "Google Chrome",
    ]);

    const emitted: Array<{ status: string; action: string }> = [];
    service.onStep((ev) => emitted.push({ status: ev.status, action: ev.action }));
    const batchRes = await service.executeBatch({
      defaultDelayMs: 0,
      steps: [
        { action: "click_element", app: "Google Chrome", query: "Voir les prix" },
        { action: "type", text: "Rennes", clear: true, pressEnter: true },
        { action: "wait", delayMs: 5 },
      ],
    });
    expect(batchRes.ok).toBe(true);
    expect(batchRes.completed).toBe(3);
    expect(emitted.some((e) => e.action === "click_element" && e.status === "running")).toBe(true);
    expect(emitted.some((e) => e.action === "click_element" && e.status === "ok")).toBe(true);
    expect(emitted.some((e) => e.action === "type" && e.status === "ok")).toBe(true);
  });
});

describe("Providers, Models, ACP custom & Computer Use API", () => {
  let handle: DaemonServerHandle | null = null;
  let tmpDir = "";
  let ttsMade: TtsEngineFixture | null = null;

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
    if (tmpDir) {
      rmSync(tmpDir, { recursive: true, force: true });
      tmpDir = "";
    }
  });

  test("serves models catalog, persists agentModels/acpCommand/computerUse, and stores session model", async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "thinnytt-cua-api-"));
    const db = new ThinnyDatabase(join(tmpDir, "test.sqlite"));
    const mockCua = new ComputerUseService({
      getConfig: () => {
        const s = db.getSettings();
        return { enabled: s.computerUseEnabled, requireApproval: s.computerUseRequireApproval };
      },
      runner: async (args) => {
        if (args[0] === "status") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ ok: true, accessibility: true, screenRecording: true, screenWidth: 1512, screenHeight: 982 }),
            stderr: "",
          };
        }
        return { exitCode: 0, stdout: JSON.stringify({ ok: true, apps: [] }), stderr: "" };
      },
    });
    const orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      computerUse: mockCua,
    });
    ttsMade = makeTtsEngine();
    const srv = await createDaemonServer({
      port: 0,
      writeDaemonJson: false,
      orchestrator,
      tts: ttsMade.engine,
    });
    handle = srv;

    const headers = {
      Authorization: `Bearer ${srv.token}`,
      "Content-Type": "application/json",
    };

    const modelsRes = await fetch(`${srv.baseUrl}/api/models`, { headers });
    expect(modelsRes.status).toBe(200);
    const catalog = (await modelsRes.json()) as ReturnType<typeof buildModelsCatalog>;
    expect(catalog.providers["openai-compatible"].length).toBeGreaterThan(0);
    expect(catalog.agents.claude.length).toBeGreaterThan(0);

    // Reject SSRF URL in settings
    const badPatch = await fetch(`${srv.baseUrl}/api/settings`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ assistantBaseUrl: "http://127.0.0.1:11434/v1" }),
    });
    expect(badPatch.status).toBe(400);

    // Save valid settings including custom ACP command + Computer Use + agent models
    const goodPatch = await fetch(`${srv.baseUrl}/api/settings`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({
        assistantProvider: "openai-compatible",
        assistantBaseUrl: "https://api.z.ai/api/paas/v4",
        assistantModel: "glm-5.4",
        agentModels: { claude: "claude-opus-4-6", zcode: "glm-5.4", hermes: "glm-5.4", acp: "" },
        acpCommand: "/bin/echo",
        computerUseEnabled: true,
      }),
    });
    expect(goodPatch.status).toBe(200);
    const patchBody = (await goodPatch.json()) as {
      settings: { assistantModel: string; acpCommand: string; computerUseEnabled: boolean; agentModels: { claude: string } };
      agents: Array<{ agentType: string; installed: boolean; acpAvailable: boolean }>;
    };
    expect(patchBody.settings.assistantModel).toBe("glm-5.4");
    expect(patchBody.settings.agentModels.claude).toBe("claude-opus-4-6");
    expect(patchBody.settings.computerUseEnabled).toBe(true);
    const acpAgent = patchBody.agents.find((a) => a.agentType === "acp");
    expect(acpAgent?.installed).toBe(true);
    expect(acpAgent?.acpAvailable).toBe(true);

    // Computer Use status endpoint
    const cuaRes = await fetch(`${srv.baseUrl}/api/computer-use/status`, { headers });
    expect(cuaRes.status).toBe(200);
    const cuaBody = (await cuaRes.json()) as { status: { accessibility: boolean; enabled: boolean } };
    expect(cuaBody.status.accessibility).toBe(true);
    expect(cuaBody.status.enabled).toBe(true);

    // Create session with explicit model
    const sessRes = await fetch(`${srv.baseUrl}/api/sessions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        cwd: tmpDir,
        agentType: "claude",
        model: "claude-haiku-4-5",
        title: "Model test",
      }),
    });
    expect(sessRes.status).toBe(201);
    const sessBody = (await sessRes.json()) as { session: { model: string | null } };
    expect(sessBody.session.model).toBe("claude-haiku-4-5");

    // Batch execution records live steps & exposes them on /api/computer-use/steps and /api/state
    const batchRes = await fetch(`${srv.baseUrl}/api/computer-use/batch`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        defaultDelayMs: 0,
        steps: [
          { action: "open_url", url: "https://www.sncf-connect.com", app: "Google Chrome" },
          { action: "wait", delayMs: 1 },
        ],
      }),
    });
    expect(batchRes.status).toBe(200);
    const stepsRes = await fetch(`${srv.baseUrl}/api/computer-use/steps`, { headers });
    expect(stepsRes.status).toBe(200);
    const stepsBody = (await stepsRes.json()) as { steps: Array<{ action: string; status: string }> };
    expect(stepsBody.steps.length).toBe(2);
    expect(stepsBody.steps[0]?.action).toBe("open_url");
    expect(stepsBody.steps[0]?.status).toBe("ok");

    const delRes = await fetch(`${srv.baseUrl}/api/computer-use/steps`, {
      method: "DELETE",
      headers,
    });
    expect(delRes.status).toBe(200);
    const afterClear = (await (await fetch(`${srv.baseUrl}/api/computer-use/steps`, { headers })).json()) as {
      steps: unknown[];
    };
    expect(afterClear.steps.length).toBe(0);
  });
});
