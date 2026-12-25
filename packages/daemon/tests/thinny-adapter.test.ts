/**
 * The adapter of the built-in agent: what it declares, how a turn runs against
 * a model written in the test, what the tools of a turn are, and how the
 * daemon shows it to the console through the two routes of the API.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CAPABILITY_KEYS, DEFAULT_CAPABILITIES, type AgentsPayload, type ModelsCatalogPayload } from "@thinnytt/shared";
import { ThinnyAdapter } from "../src/adapters/thinny";
import type { TurnCallbacks, TurnMessageEvent } from "../src/adapters/types";
import type { LlmChatRequest, LlmChatResult } from "../src/llm-client";
import type { OpenAiToolCall } from "../src/model-stream";
import { STRONG_MODELS } from "../src/thinny-agent/model-route";
import type { AgentModelClient, AgentModelRoute } from "../src/thinny-agent/types";
import { startQuietServer, type QuietServer } from "./support/quietServer";

// ---------------------------------------------------------------------------
// The model written in the test, and the folders of test.
// ---------------------------------------------------------------------------

type ScriptedReply = {
  content?: string;
  toolCalls?: OpenAiToolCall[];
  error?: Error;
};

class ScriptedModel implements AgentModelClient {
  public readonly requests: LlmChatRequest[] = [];

  public constructor(private readonly replies: ScriptedReply[]) {}

  public async chat(request: LlmChatRequest): Promise<LlmChatResult> {
    this.requests.push(request);
    const reply = this.replies[this.requests.length - 1];
    if (!reply) throw new Error("the scripted model has no reply left");
    if (reply.error) throw reply.error;
    return { content: reply.content ?? "", toolCalls: reply.toolCalls ?? [], latencyMs: 1 };
  }
}

/** A model that never answers before its request is aborted. */
class HangingModel implements AgentModelClient {
  public async chat(request: LlmChatRequest): Promise<LlmChatResult> {
    return await new Promise<LlmChatResult>((_, reject) => {
      request.signal?.addEventListener("abort", () => reject(new Error("The operation was aborted")), {
        once: true,
      });
    });
  }
}

function toolCall(name: string, args: Record<string, unknown>, id = "call-1"): OpenAiToolCall {
  return { id, type: "function", function: { name, arguments: JSON.stringify(args) } };
}

/** The keys of the fixtures, built from pieces at run time: they are not secrets. */
const ROUTE_KEY = ["route", "-", "key", "-", "never", "-", "printed"].join("");
const CUSTOM_KEY = ["test", "-", "custom", "-", "key", "-", "1"].join("");

const ROUTE: AgentModelRoute = {
  providerId: "zai-coding-plan",
  apiKey: ROUTE_KEY,
  model: "chat-light-model",
  label: "zai-coding-plan / chat-light-model",
};

interface SettingsStub {
  thinnyApprovals: "ask" | "never";
  thinnyModel: string;
}

interface Recorded {
  events: TurnMessageEvent[];
  nativeIds: string[];
  approvals: string[];
}

function callbacks(overrides: Partial<TurnCallbacks> = {}): TurnCallbacks & Recorded {
  const events: TurnMessageEvent[] = [];
  const nativeIds: string[] = [];
  const approvals: string[] = [];
  const watched: TurnCallbacks = {
    onMessage: (event) => {
      events.push(event);
    },
    onNativeSessionId: (id) => {
      nativeIds.push(id);
    },
    onApprovalRequest: async (request) => {
      approvals.push(request.toolName);
      return "allow";
    },
  };
  return { ...watched, ...overrides, events, nativeIds, approvals };
}

const tempParents: string[] = [];

afterEach(() => {
  while (tempParents.length > 0) {
    rmSync(tempParents.pop()!, { recursive: true, force: true });
  }
});

function tempDir(prefix: string): string {
  const parent = mkdtempSync(join(tmpdir(), prefix));
  tempParents.push(parent);
  return parent;
}

function makeAdapter(settings: SettingsStub, overrides: Partial<{ route: AgentModelRoute | null; client: AgentModelClient }> = {}): ThinnyAdapter {
  return new ThinnyAdapter({
    resolveRoute: async () => overrides.route === undefined ? ROUTE : overrides.route,
    getSettings: () => settings,
    ...(overrides.client ? { createClient: () => overrides.client! } : {}),
    sessionsDir: join(tempDir("thinny-adapter-"), "sessions"),
  });
}

const NINE_TOOLS = ["read_file", "write_file", "edit_file", "list_files", "grep", "glob", "bash", "web_fetch", "web_search"];

// ---------------------------------------------------------------------------
// The table of the plan.
// ---------------------------------------------------------------------------

describe("ThinnyAdapter", () => {
  test("detect answers not installed when no route exists", async () => {
    const adapter = makeAdapter({ thinnyApprovals: "ask", thinnyModel: "" }, { route: null });
    const found = await adapter.detect();
    expect(found.installed).toBe(false);
    expect(found.agentType).toBe("thinny");
  });

  test("detect answers installed with the version when a route exists", async () => {
    const adapter = makeAdapter({ thinnyApprovals: "ask", thinnyModel: "" });
    const found = await adapter.detect();
    expect(found.installed).toBe(true);
    expect(found.version).toBe("1.0.0");
    expect(found.binaryPath).toBeNull();
    expect(found.acpAvailable).toBe(false);
  });

  test("unavailableReason says no-model without a route and null with one", async () => {
    const without = makeAdapter({ thinnyApprovals: "ask", thinnyModel: "" }, { route: null });
    const withRoute = makeAdapter({ thinnyApprovals: "ask", thinnyModel: "" });
    expect(await without.unavailableReason()).toBe("no-model");
    expect(await withRoute.unavailableReason()).toBeNull();
  });

  test("capabilities carry the flags of the built-in agent", () => {
    const adapter = makeAdapter({ thinnyApprovals: "ask", thinnyModel: "" });
    expect(adapter.capabilities).toEqual({
      ...DEFAULT_CAPABILITIES,
      resume: true,
      streaming: true,
      approvals: true,
      contextGauge: true,
      mcpServers: true,
      deniedTools: true,
      unattended: true,
      selfSufficient: true,
    });
    expect(Object.keys(adapter.capabilities).sort()).toEqual([...CAPABILITY_KEYS].sort());
  });

  test("discoverSessions answers nothing: the agent keeps no session outside the daemon", async () => {
    const adapter = makeAdapter({ thinnyApprovals: "ask", thinnyModel: "" });
    expect(await adapter.discoverSessions()).toEqual([]);
  });

  test("a turn runs on the scripted model, names a fresh session and continues it", async () => {
    const settings: SettingsStub = { thinnyApprovals: "ask", thinnyModel: "" };
    const adapter = makeAdapter(settings, { client: new ScriptedModel([{ content: "Done." }, { content: "More." }]) });
    const hooks = callbacks();
    const dir = adapter.sessionsDir;
    const started = adapter.startOrContinueTurn({
      sessionId: "row-session",
      nativeSessionId: null,
      cwd: tempDir("thinny-adapter-cwd-"),
      prompt: "Do the thing.",
      callbacks: hooks,
    });
    const first = await started.resultPromise;
    expect(first.ok).toBe(true);
    expect(first.outputText).toBe("Done.");
    expect(hooks.nativeIds).toHaveLength(1);
    const id = hooks.nativeIds[0]!;
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(existsSync(join(dir, `${id}.jsonl`))).toBe(true);

    // A second turn on that id continues the transcript of the session.
    const again = adapter.startOrContinueTurn({
      sessionId: "row-session",
      nativeSessionId: id,
      cwd: "/tmp/proj",
      prompt: "Continue.",
      callbacks: callbacks(),
    });
    const second = await again.resultPromise;
    expect(second.ok).toBe(true);
    const history = readFileSync(join(dir, `${id}.jsonl`), "utf8").trim().split("\n");
    expect(history.length).toBeGreaterThanOrEqual(4);
  });

  test("a turn with no route answers ok false and says no model is configured", async () => {
    const adapter = makeAdapter({ thinnyApprovals: "ask", thinnyModel: "" }, { route: null });
    const started = adapter.startOrContinueTurn({
      sessionId: "row-session",
      nativeSessionId: null,
      cwd: "/tmp/proj",
      prompt: "Do the thing.",
      callbacks: {},
    });
    const result = await started.resultPromise;
    expect(result.ok).toBe(false);
    expect(result.error?.toLowerCase()).toContain("no model");
    expect(result.outputText).toBe("");
    expect(result.summary).toBe("");
  });

  test("handle.cancel ends the turn as cancelled, and resolves after the result", async () => {
    const adapter = makeAdapter({ thinnyApprovals: "ask", thinnyModel: "" }, { client: new HangingModel() });
    const hooks = callbacks();
    const started = adapter.startOrContinueTurn({
      sessionId: "row-session",
      nativeSessionId: null,
      cwd: "/tmp/proj",
      prompt: "Do the thing.",
      callbacks: hooks,
    });
    let resultSettled = false;
    void started.resultPromise.then(() => {
      resultSettled = true;
    });
    await started.handle.cancel();
    const result = await started.resultPromise;
    expect(result.ok).toBe(false);
    expect(result.cancelled).toBe(true);
    // cancel() came back only once the result was settled.
    expect(resultSettled).toBe(true);
  });

  test("readSessionOpening reads the first order, and answers null for an unknown id", async () => {
    const adapter = makeAdapter({ thinnyApprovals: "ask", thinnyModel: "" }, { client: new ScriptedModel([{ content: "Done." }]) });
    const started = adapter.startOrContinueTurn({
      sessionId: "row-session",
      nativeSessionId: null,
      cwd: "/tmp/proj",
      prompt: "Fix the failing test.",
      callbacks: callbacks(),
    });
    const result = await started.resultPromise;
    expect(result.ok).toBe(true);
    const nativeId = result.nativeSessionId ?? "";
    const opening = await adapter.readSessionOpening!(nativeId);
    expect(opening).toEqual({ text: "Fix the failing test.", parentTitle: null });
    expect(await adapter.readSessionOpening!("00000000-0000-4000-8000-000000000001")).toBeNull();
  });

  test("readSessionOpening refuses an id that is not a UUID, whatever a file outside may hold", async () => {
    // A file placed where `../escape.jsonl` would point must never be read through a strange id:
    // the same test the transcript applies on the way in runs before the path is joined.
    const parent = tempDir("thinny-adapter-escape-");
    const sessions = join(parent, "sessions");
    const adapter = new ThinnyAdapter({
      resolveRoute: async () => ROUTE,
      getSettings: () => ({ thinnyApprovals: "ask", thinnyModel: "" }),
      sessionsDir: sessions,
    });
    writeFileSync(join(parent, "escape.jsonl"), "not a session of this folder");
    expect(await adapter.readSessionOpening!("../escape")).toBeNull();
    expect(await adapter.readSessionOpening!("not-a-uuid")).toBeNull();
    // Nothing was read, and nothing was created by the read.
    expect(readFileSync(join(parent, "escape.jsonl"), "utf8")).toBe("not a session of this folder");
    expect(existsSync(join(sessions, "not-a-uuid.jsonl"))).toBe(false);
  });

  test("the parents of its sessions are none: the agent keeps no subagents", async () => {
    const adapter = makeAdapter({ thinnyApprovals: "ask", thinnyModel: "" });
    const parents = await adapter.readSessionParents!(["a", "b"]);
    expect(parents.get("a")).toBeNull();
    expect(parents.get("b")).toBeNull();
  });

  test("the model of a turn is what the session asks, else the setting, else the strong model", async () => {
    const cwd = tempDir("thinny-adapter-cwd-");
    const asksB = new ScriptedModel([{ content: "Done." }]);
    const asksNothing = new ScriptedModel([{ content: "Done." }]);
    const neither = new ScriptedModel([{ content: "Done." }]);

    // The session asks for "b": the setting "a" gives way.
    const withSetting = makeAdapter({ thinnyApprovals: "ask", thinnyModel: "a" }, { client: asksB });
    await (
      await withSetting.startOrContinueTurn({ sessionId: "s", nativeSessionId: null, cwd, prompt: "p", model: "b", callbacks: {} })
    ).resultPromise;

    // The session asks for nothing: the setting "a" holds.
    const onlySetting = makeAdapter({ thinnyApprovals: "ask", thinnyModel: "a" }, { client: asksNothing });
    await (
      await onlySetting.startOrContinueTurn({ sessionId: "s", nativeSessionId: null, cwd, prompt: "p", model: "", callbacks: {} })
    ).resultPromise;

    // Neither asks: the strong model of the provider of the route.
    const noSetting = makeAdapter({ thinnyApprovals: "ask", thinnyModel: "" }, { client: neither });
    await (
      await noSetting.startOrContinueTurn({ sessionId: "s", nativeSessionId: null, cwd, prompt: "p", model: "", callbacks: {} })
    ).resultPromise;

    expect(asksB.requests[0]!.model).toBe("b");
    expect(asksNothing.requests[0]!.model).toBe("a");
    expect(neither.requests[0]!.model).toBe(STRONG_MODELS["zai-coding-plan"]);
  });

  test("the tools of a turn are the nine of the agent, less the denied ones", async () => {
    const client = new ScriptedModel([{ content: "Done." }]);
    const adapter = makeAdapter({ thinnyApprovals: "ask", thinnyModel: "" }, { client });
    await (
      await adapter.startOrContinueTurn({ sessionId: "s", nativeSessionId: null, cwd: tempDir("thinny-adapter-cwd-"), prompt: "p", callbacks: {} })
    ).resultPromise;
    expect(client.requests[0]!.tools?.map((tool) => tool.name)).toEqual(NINE_TOOLS);

    const denied = new ScriptedModel([{ content: "Done." }]);
    const deniedAdapter = makeAdapter({ thinnyApprovals: "ask", thinnyModel: "" }, { client: denied });
    await (
      await deniedAdapter.startOrContinueTurn({
        sessionId: "s",
        nativeSessionId: null,
        cwd: tempDir("thinny-adapter-cwd-"),
        prompt: "p",
        deniedTools: ["bash"],
        callbacks: {},
      })
    ).resultPromise;
    const names = denied.requests[0]!.tools?.map((tool) => tool.name) ?? [];
    expect(names).toEqual(NINE_TOOLS.filter((name) => name !== "bash"));
  });

  test("a throw inside the loop ends the turn as ok false, and the promise never rejects", async () => {
    // The transcript cannot open: its sessions folder is a file. runAgentTurn
    // throws before its own guard, so the adapter is the one that must catch.
    const parent = tempDir("thinny-adapter-block-");
    const blocker = join(parent, "blocker");
    writeFileSync(blocker, "not a folder");
    const adapter = new ThinnyAdapter({
      resolveRoute: async () => ROUTE,
      getSettings: () => ({ thinnyApprovals: "ask", thinnyModel: "" }),
      createClient: () => new ScriptedModel([{ content: "Done." }]),
      sessionsDir: blocker,
    });
    const started = adapter.startOrContinueTurn({
      sessionId: "s",
      nativeSessionId: null,
      cwd: "/tmp/proj",
      prompt: "p",
      callbacks: {},
    });
    const result = await started.resultPromise;
    expect(result.ok).toBe(false);
    expect(result.error).toBeTruthy();
    expect(result.outputText).toBe("");
    expect(result.summary).toBe("");
  });

  test("the key of the route reaches the model client alone", async () => {
    const client = new ScriptedModel([
      { toolCalls: [toolCall("read_file", { path: "a.txt" })] },
      { error: new Error("Request failed (401) the provider refused") },
    ]);
    const adapter = makeAdapter({ thinnyApprovals: "ask", thinnyModel: "" }, { client });
    const hooks = callbacks();
    const dir = adapter.sessionsDir;
    const started = adapter.startOrContinueTurn({
      sessionId: "s",
      nativeSessionId: null,
      cwd: tempDir("thinny-adapter-cwd-"),
      prompt: "p",
      callbacks: hooks,
    });
    const result = await started.resultPromise;
    expect(result.ok).toBe(false);
    const transcript = existsSync(join(dir, `${result.nativeSessionId}.jsonl`))
      ? readFileSync(join(dir, `${result.nativeSessionId}.jsonl`), "utf8")
      : "";
    const seen = JSON.stringify({ requests: client.requests, events: hooks.events, result, transcript });
    expect(seen).not.toContain(ROUTE.apiKey);
    expect(result.error).toContain("the provider refused");
  });

  test("a running command dies when the turn is cancelled", async () => {
    const client = new ScriptedModel([{ toolCalls: [toolCall("bash", { command: "sleep 30" })] }]);
    const adapter = makeAdapter({ thinnyApprovals: "ask", thinnyModel: "" }, { client });
    const hooks = callbacks();
    const startedAt = Date.now();
    const started = adapter.startOrContinueTurn({
      sessionId: "s",
      nativeSessionId: null,
      cwd: tempDir("thinny-adapter-cwd-"),
      prompt: "p",
      callbacks: hooks,
    });
    setTimeout(() => {
      void started.handle.cancel();
    }, 200);
    const result = await started.resultPromise;
    const elapsed = Date.now() - startedAt;
    expect(result.cancelled).toBe(true);
    // The command was killed: the turn did not wait for the thirty seconds of sleep.
    expect(elapsed).toBeLessThan(10_000);
    const resultEvent = hooks.events.find((event) => event.kind === "tool_result");
    expect(resultEvent?.toolStatus).toBe("failed");
  });
});

// ---------------------------------------------------------------------------
// The two rows that go through the API of the daemon.
// ---------------------------------------------------------------------------

describe("the built-in agent on the API of the daemon", () => {
  test("GET /api/agents answers the reason, and clears it once a route exists", async () => {
    const previousKey = process.env.THINNY_ASSISTANT_KEY;
    const server = await startQuietServer({ ownAssistant: true, realThinny: true });
    try {
      // A provider that can never give a route: the agent answers unavailable.
      await server.call("PATCH", "/api/settings", { assistantProvider: "local-cli" });
      const before = (await (await server.call("GET", "/api/agents")).json()) as AgentsPayload;
      const thinnyBefore = before.agents.find((agent) => agent.agentType === "thinny");
      expect(thinnyBefore?.installed).toBe(false);
      expect(thinnyBefore?.reason).toBe("no-model");

      // A key and a provider the daemon knows: the agent answers installed, with no reason.
      process.env.THINNY_ASSISTANT_KEY = "test-assistant-key";
      await server.call("PATCH", "/api/settings", {
        assistantProvider: "openai-compatible",
        assistantModel: "custom-chat-model",
      });
      const after = (await (await server.call("GET", "/api/agents")).json()) as AgentsPayload;
      const thinnyAfter = after.agents.find((agent) => agent.agentType === "thinny");
      expect(thinnyAfter?.installed).toBe(true);
      expect(thinnyAfter?.reason).toBeNull();

      // The catalogue of models holds the model of the settings of the agent.
      await server.call("PATCH", "/api/settings", { thinnyModel: "chosen-agent-model" });
      const models = (await (await server.call("GET", "/api/models")).json()) as ModelsCatalogPayload;
      expect(models.agents.thinny).toContain("chosen-agent-model");
    } finally {
      if (previousKey === undefined) delete process.env.THINNY_ASSISTANT_KEY;
      else process.env.THINNY_ASSISTANT_KEY = previousKey;
      await server.stop();
    }
  });

  test("the strong model of the provider fills the catalogue when the setting is empty", async () => {
    const previousKey = process.env.THINNY_ASSISTANT_KEY;
    const server = await startQuietServer({ ownAssistant: true, realThinny: true });
    try {
      process.env.THINNY_ASSISTANT_KEY = "test-assistant-key";
      await server.call("PATCH", "/api/settings", {
        assistantProvider: "openai-compatible",
        assistantModel: "custom-chat-model",
        thinnyModel: "",
      });
      const models = (await (await server.call("GET", "/api/models")).json()) as ModelsCatalogPayload;
      expect(models.agents.thinny).toEqual([STRONG_MODELS["zai-coding-plan"]]);
    } finally {
      if (previousKey === undefined) delete process.env.THINNY_ASSISTANT_KEY;
      else process.env.THINNY_ASSISTANT_KEY = previousKey;
      await server.stop();
    }
  });
});

// ---------------------------------------------------------------------------
// The matrix follows every path by which the route of the built-in agent
// begins or ceases: the key of the assistant saved or deleted alone, the keys
// of BYOK, the lane deep, a provider the owner added by hand. The environment
// of the test is scrubbed of every key of provider, so each step decides the
// route alone.
// ---------------------------------------------------------------------------

const KEY_ENV_NAMES = ["THINNY_ASSISTANT_KEY"];

function scrubProviderEnv(): Record<string, string | undefined> {
  const saved: Record<string, string | undefined> = {};
  for (const name of Object.keys(process.env)) {
    if (name.endsWith("_API_KEY") || KEY_ENV_NAMES.includes(name)) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
  }
  return saved;
}

function restoreEnv(saved: Record<string, string | undefined>): void {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

/** The environment of the machine at load: what every test of this block gives back. */
const PROVIDER_ENV_BACKUP = scrubProviderEnv();

describe("the matrix follows the route on every path", () => {
  beforeEach(() => {
    // Whatever an earlier test, this suite or a route of the daemon left in the environment
    // goes: each step of each test must decide the route alone.
    for (const name of Object.keys(process.env)) {
      if (name.endsWith("_API_KEY") || KEY_ENV_NAMES.includes(name)) delete process.env[name];
    }
  });

  afterEach(() => {
    restoreEnv(PROVIDER_ENV_BACKUP);
  });

  async function startRealThinny(): Promise<QuietServer> {
    return await startQuietServer({ ownAssistant: true, realThinny: true });
  }

  async function thinnyRow(server: QuietServer): Promise<{ installed: boolean; reason: string | null }> {
    const body = (await (await server.call("GET", "/api/agents")).json()) as AgentsPayload;
    const thinny = body.agents.find((agent) => agent.agentType === "thinny");
    return { installed: thinny?.installed === true, reason: thinny?.reason ?? null };
  }

  /**
   * Loads the row the owner sees into the cache of detection, the way any unrelated save of a
   * route setting does. The model written back changes no lane: the route stays what it was.
   */
  async function reListThroughSettings(server: QuietServer): Promise<void> {
    await server.call("PATCH", "/api/settings", { assistantModel: "" });
  }

  test("the provider chosen, then the key of the assistant saved alone", async () => {
    const server = await startRealThinny();
    try {
      await server.call("PATCH", "/api/settings", { assistantProvider: "openai-compatible" });
      expect(await thinnyRow(server)).toEqual({ installed: false, reason: "no-model" });
      // No settings patch follows: the console saves the key on its own route.
      await server.call("PUT", "/api/assistant-key", { value: "test-assistant-key" });
      expect(await thinnyRow(server)).toEqual({ installed: true, reason: null });
    } finally {
      await server.stop();
    }
  });

  test("the key of the assistant deleted alone", async () => {
    const server = await startRealThinny();
    try {
      await server.call("PATCH", "/api/settings", { assistantProvider: "openai-compatible" });
      await server.call("PUT", "/api/assistant-key", { value: "test-assistant-key" });
      await reListThroughSettings(server);
      expect(await thinnyRow(server)).toEqual({ installed: true, reason: null });
      // The key is deleted on its own route: the row ceases with it.
      await server.call("DELETE", "/api/assistant-key");
      expect(await thinnyRow(server)).toEqual({ installed: false, reason: "no-model" });
    } finally {
      await server.stop();
    }
  });

  test("BYOK on, the binding left on auto, a key of BYOK saved alone", async () => {
    const server = await startRealThinny();
    try {
      await server.call("PATCH", "/api/settings", { assistantProvider: "local-cli", byokEnabled: true });
      expect(await thinnyRow(server)).toEqual({ installed: false, reason: "no-model" });
      // One key alone feeds the lane deep (every provider with a key sits on it, whatever the binding).
      await server.call("PUT", "/api/byok/keys/openai", { value: "test-byok-key-1" });
      expect(await thinnyRow(server)).toEqual({ installed: true, reason: null });
    } finally {
      await server.stop();
    }
  });

  test("the last key of BYOK removed", async () => {
    const server = await startRealThinny();
    try {
      await server.call("PATCH", "/api/settings", { assistantProvider: "local-cli", byokEnabled: true });
      await server.call("PUT", "/api/byok/keys/openai", { value: "test-byok-key-2" });
      await reListThroughSettings(server);
      expect(await thinnyRow(server)).toEqual({ installed: true, reason: null });
      await server.call("DELETE", "/api/byok/keys/openai");
      expect(await thinnyRow(server)).toEqual({ installed: false, reason: "no-model" });
    } finally {
      await server.stop();
    }
  });

  test("the lane deep patched alone, onto a provider that has a key, then onto one that has none", async () => {
    const server = await startRealThinny();
    try {
      await server.call("PATCH", "/api/settings", { assistantProvider: "local-cli", byokEnabled: true });
      await server.call("PUT", "/api/byok/keys/openai", { value: "test-byok-key-3" });
      await reListThroughSettings(server);
      await server.call("PATCH", "/api/settings", { byokDeep: { providerId: "openai", model: "" } });
      expect(await thinnyRow(server)).toEqual({ installed: true, reason: null });
      // The lane keeps every provider with a key as a fallback, so naming a provider without a
      // key alone never ceases the route: the row stays true, and never contradicts its reason.
      await server.call("PATCH", "/api/settings", { byokDeep: { providerId: "anthropic", model: "" } });
      expect(await thinnyRow(server)).toEqual({ installed: true, reason: null });
    } finally {
      await server.stop();
    }
  });

  test("a provider added by hand bound to the lane deep, then deleted", async () => {
    const server = await startRealThinny();
    try {
      await server.call("PATCH", "/api/settings", { assistantProvider: "local-cli", byokEnabled: true });
      const created = await server.call("POST", "/api/byok/custom", {
        name: "Hand",
        baseUrl: "https://byok.example.test/v1",
        models: ["hand-model"],
        apiKey: CUSTOM_KEY,
      });
      expect(created.status).toBe(201);
      await server.call("PATCH", "/api/settings", { byokDeep: { providerId: "custom", model: "" } });
      expect(await thinnyRow(server)).toEqual({ installed: true, reason: null });
      // The deletion takes the key with it and hands the lane back to auto: the route ceases.
      await server.call("DELETE", "/api/byok/custom/custom");
      expect(await thinnyRow(server)).toEqual({ installed: false, reason: "no-model" });
    } finally {
      await server.stop();
    }
  });
});

