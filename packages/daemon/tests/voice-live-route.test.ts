import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ServerEvent } from "@thinnytt/shared";
import { ComputerUseService } from "../src/computer-use";
import { ThinnyDatabase } from "../src/db";
import { AssistantSupervisor } from "../src/assistant";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { createDaemonServer, type DaemonServerHandle } from "../src/server";
import { makeTtsEngine, type TtsEngineFixture } from "./support/ttsEngine";

/** Polls until the probe answers something, then returns it. */
async function waitFor<T>(probe: () => T | null, timeoutMs = 4000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = probe();
    if (value !== null) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("waitFor timed out");
}

interface Harness {
  handle: DaemonServerHandle;
  headers: HeadersInit;
  runsDir: string;
  tmpDir: string;
  events: ServerEvent[];
  runnerCalls: string[][];
  ws: WebSocket;
  sendWs(payload: Record<string, unknown>): void;
  close(): Promise<void>;
}

async function startHarness(): Promise<Harness> {
  const tmpDir = mkdtempSync(join(tmpdir(), "thinnytt-voice-live-"));
  const runsDir = join(tmpDir, "runs");
  const db = new ThinnyDatabase(join(tmpDir, "test.sqlite"));
  db.updateSettings({ computerUseEnabled: true });
  const runnerCalls: string[][] = [];
  const service = new ComputerUseService({
    getConfig: () => ({ enabled: true, requireApproval: false }),
    runner: async (args) => {
      runnerCalls.push([...args]);
      return { exitCode: 0, stdout: JSON.stringify({ ok: true }), stderr: "" };
    },
  });
  const orchestrator = new ThinnyOrchestrator({
    db,
    autoDiscoverOnInit: false,
    computerUse: service,
    voiceRunsDir: runsDir,
  });
  const assistant = new AssistantSupervisor(orchestrator);
  const ttsMade = makeTtsEngine();
  const handle = await createDaemonServer({ port: 0, writeDaemonJson: false, orchestrator, assistant, tts: ttsMade.engine });
  const headers = { Authorization: `Bearer ${handle.token}`, "Content-Type": "application/json" };

  const events: ServerEvent[] = [];
  const ws = new WebSocket(handle.wsUrl);
  await new Promise<void>((resolveReady, rejectReady) => {
    const timer = setTimeout(() => rejectReady(new Error("WS connect timeout")), 5000);
    ws.onmessage = (ev) => {
      const parsed = JSON.parse(String(ev.data)) as ServerEvent;
      if (parsed.type !== "snapshot") events.push(parsed);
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

  return {
    handle,
    headers,
    runsDir,
    tmpDir,
    events,
    runnerCalls,
    ws,
    sendWs(payload: Record<string, unknown>) {
      ws.send(JSON.stringify(payload));
    },
    async close() {
      ws.close();
      await handle.stop();
      await orchestrator.shutdown();
      await ttsMade.engine.stop();
      ttsMade.cleanup();
      rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

describe("voice partials, clocks and latency route", () => {
  let harness: Harness | null = null;

  afterEach(async () => {
    if (harness) {
      await harness.close();
      harness = null;
    }
  });

  test("a partial that is a shortcut runs while the owner speaks and emits voice.shortcut", async () => {
    harness = await startHarness();
    harness!.sendWs({ type: "voice.partial", requestId: "r1", text: "recharge", seq: 1, at: Date.now() });
    const event = await waitFor(
      () => harness!.events.find((ev) => ev.type === "voice.shortcut" && ev.payload.requestId === "r1") ?? null,
    );
    if (event.type !== "voice.shortcut") throw new Error("unreachable");
    expect(event.payload.kind).toBe("reload");
    expect(event.payload.ok).toBe(true);
    // The Computer Use runner carried the key press of the shortcut.
    expect(harness!.runnerCalls[0]?.[0]).toBe("key");
    expect(harness!.runnerCalls[0]?.join(" ")).toContain("cmd+r");
    // The live run stamped the action clock of the request.
    const lines = readFileSync(join(harness!.runsDir, "voice-r1.jsonl"), "utf8").split("\n").filter((l) => l.trim());
    const stamps = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(stamps.some((line) => line.t === "clock" && line.clock === "action")).toBe(true);
  });

  test("a partial with a foreign requestId is ignored", async () => {
    harness = await startHarness();
    harness!.sendWs({ type: "voice.partial", requestId: "../../x", text: "recharge", seq: 1, at: Date.now() });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(harness!.events.some((ev) => ev.type === "voice.shortcut")).toBe(false);
    expect(harness!.runnerCalls).toEqual([]);
  });

  test("a voice order with its meta writes a summary of kind turn", async () => {
    harness = await startHarness();
    const before = Date.now();
    const res = await fetch(`${harness!.handle.baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: harness!.headers,
      body: JSON.stringify({
        text: "bonjour",
        source: "voice",
        requestId: "r2",
        startedBy: "hotkey_hold",
        speechEndedAt: before - 300,
        committedAt: before,
      }),
    });
    expect(res.status).toBe(200);
    const lines = readFileSync(join(harness!.runsDir, "voice-r2.jsonl"), "utf8").split("\n").filter((l) => l.trim());
    const parsed = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    const summary = parsed.at(-1) as Record<string, unknown>;
    expect(summary.t).toBe("summary");
    expect(summary.kind).toBe("turn");
    expect(summary.startedBy).toBe("hotkey_hold");
    expect(summary.orderChars).toBe(7);
    const clocks = summary.clocks as Record<string, number>;
    expect(clocks.endpoint).toBe(300);
    expect(clocks.transcript).toBe(300);
    expect(typeof clocks.answer).toBe("number");
    expect(typeof clocks.done).toBe("number");
  });

  test("a voice order without a requestId is served and opens no file", async () => {
    harness = await startHarness();
    const res = await fetch(`${harness!.handle.baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: harness!.headers,
      body: JSON.stringify({ text: "bonjour", source: "voice" }),
    });
    expect(res.status).toBe(200);
    // The folder of the runs is created by the first write alone: no request with an id, no file.
    const files = existsSync(harness!.runsDir) ? readdirSync(harness!.runsDir).filter((f) => f.startsWith("voice-")) : [];
    expect(files).toEqual([]);
  });

  test("the latency route answers the three groups of an empty folder", async () => {
    harness = await startHarness();
    const res = await fetch(`${harness!.handle.baseUrl}/api/voice/latency?days=7`, { headers: harness!.headers });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      report: { groups: Array<{ group: string; count: number }>; since: string | null; ignored: number; generatedAt: string };
    };
    expect(body.report.groups.map((g) => g.group)).toEqual(["shortcut_live", "shortcut", "turn"]);
    expect(body.report.groups.every((g) => g.count === 0)).toBe(true);
    expect(body.report.since).toBeNull();
    expect(body.report.ignored).toBe(0);
    expect(typeof body.report.generatedAt).toBe("string");
  });

  test("a voice.clock message stamps the clock of the request", async () => {
    harness = await startHarness();
    const before = Date.now();
    const res = await fetch(`${harness!.handle.baseUrl}/api/assistant/message`, {
      method: "POST",
      headers: harness!.headers,
      body: JSON.stringify({
        text: "bonjour",
        source: "voice",
        requestId: "r5",
        startedBy: "hotkey_tap",
        speechEndedAt: before - 200,
        committedAt: before,
      }),
    });
    expect(res.status).toBe(200);
    // The shell alone sees the Slime: its feedback clock arrives after the summary was written.
    harness!.sendWs({ type: "voice.clock", requestId: "r5", clock: "feedback", at: before + 50 });
    await waitFor(() => {
      const raw = readFileSync(join(harness!.runsDir, "voice-r5.jsonl"), "utf8");
      return raw.includes('"clock":"feedback"') ? true : null;
    });
    const lines = readFileSync(join(harness!.runsDir, "voice-r5.jsonl"), "utf8").split("\n").filter((l) => l.trim());
    const stamps = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(stamps.some((line) => line.t === "clock" && line.clock === "feedback")).toBe(true);
  });
});
