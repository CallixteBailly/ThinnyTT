/**
 * The servers of MCP a turn of the built-in agent is handed: their tools ride
 * with the nine of the agent, a server that cannot start is reported on a
 * card, every server is closed when the turn ends, and none starts when no
 * server is given. The server of the tests is the fake of this folder, started
 * with a marker so a leftover process can be found by its name alone.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COMPUTER_USE_MCP_NAME } from "../src/computer-use-ipc";
import { ThinnyAdapter } from "../src/adapters/thinny";
import type {
  McpServerSpec,
  TurnApprovalRequest,
  TurnCallbacks,
  TurnMessageEvent,
  TurnResult,
} from "../src/adapters/types";
import type { LlmChatRequest, LlmChatResult } from "../src/llm-client";
import type { OpenAiToolCall } from "../src/model-stream";
import type { AgentModelClient, AgentModelRoute } from "../src/thinny-agent/types";

// ---------------------------------------------------------------------------
// The model written in the test, and the server of tests.
// ---------------------------------------------------------------------------

class ScriptedModel implements AgentModelClient {
  public readonly requests: LlmChatRequest[] = [];

  public constructor(private readonly replies: Array<{ content?: string; toolCalls?: OpenAiToolCall[] }>) {}

  public async chat(request: LlmChatRequest): Promise<LlmChatResult> {
    this.requests.push(request);
    const reply = this.replies[this.requests.length - 1];
    if (!reply) throw new Error("the scripted model has no reply left");
    return { content: reply.content ?? "", toolCalls: reply.toolCalls ?? [], latencyMs: 1 };
  }
}

function toolCall(name: string, args: Record<string, unknown>, id = "call-1"): OpenAiToolCall {
  return { id, type: "function", function: { name, arguments: JSON.stringify(args) } };
}

/** The key of the route of the tests, built from pieces at run time: it is not a secret. */
const ROUTE_KEY = ["route", "-", "key", "-", "never", "-", "printed"].join("");

const ROUTE: AgentModelRoute = {
  providerId: "test-provider",
  apiKey: ROUTE_KEY,
  model: "test-model",
  label: "test-provider / test-model",
};

const FAKE_SERVER = join(import.meta.dir, "support", "fakeMcpServer.ts");

/** A spec of the fake server: the marker rides on the command line alone. */
function fakeSpec(marker: string, name = "fake", modes: string[] = []): McpServerSpec {
  return { name, command: process.execPath, args: [FAKE_SERVER, marker, ...modes] };
}

/** A spec of the fake server under the name of the server of Computer Use of the daemon. */
function computerUseSpec(marker: string, modes: string[] = []): McpServerSpec {
  return fakeSpec(marker, COMPUTER_USE_MCP_NAME, ["extended", ...modes]);
}

/** The calls the fake server recorded, one JSON line per tools/call received. */
function readCalls(recordingPath: string): Array<{ name: string; arguments: unknown }> {
  if (!existsSync(recordingPath)) return [];
  return readFileSync(recordingPath, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as { name: string; arguments: unknown });
}

/** True when no process carrying the marker stands any more. */
function noServerLeft(marker: string): boolean {
  const found = Bun.spawnSync(["pgrep", "-f", marker]);
  return found.stdout.toString().trim().length === 0;
}

const NINE_TOOLS = ["read_file", "write_file", "edit_file", "list_files", "grep", "glob", "bash", "web_fetch", "web_search"];

const tempParents: string[] = [];

afterEach(() => {
  while (tempParents.length > 0) {
    rmSync(tempParents.pop()!, { recursive: true, force: true });
  }
});

interface Recorded {
  events: TurnMessageEvent[];
  nativeIds: string[];
}

function runTurn(
  client: AgentModelClient,
  options: {
    mcpServers?: McpServerSpec[];
    deniedTools?: string[];
    callbacks?: TurnCallbacks;
    settings?: { computerUseRequireApproval?: boolean; thinnyApprovals?: "ask" | "never" };
  } = {},
): { started: ReturnType<ThinnyAdapter["startOrContinueTurn"]>; hooks: TurnCallbacks & Recorded } {
  const events: TurnMessageEvent[] = [];
  const nativeIds: string[] = [];
  const hooks: TurnCallbacks & Recorded = {
    onMessage: (event) => {
      events.push(event);
    },
    onNativeSessionId: (id) => {
      nativeIds.push(id);
    },
    onApprovalRequest: async () => "allow",
    events,
    nativeIds,
  };
  const sessions = mkdtempSync(join(tmpdir(), "thinny-adapter-mcp-"));
  tempParents.push(sessions);
  const adapter = new ThinnyAdapter({
    resolveRoute: async () => ROUTE,
    getSettings: () => ({
      thinnyApprovals: options.settings?.thinnyApprovals ?? ("ask" as const),
      thinnyModel: "",
      ...(options.settings ?? {}),
    }),
    createClient: () => client,
    sessionsDir: join(sessions, "sessions"),
  });
  const started = adapter.startOrContinueTurn({
    sessionId: "s",
    nativeSessionId: null,
    cwd: sessions,
    prompt: "p",
    ...(options.mcpServers ? { mcpServers: options.mcpServers } : {}),
    ...(options.deniedTools ? { deniedTools: options.deniedTools } : {}),
    callbacks: options.callbacks ?? hooks,
  });
  return { started, hooks };
}

// ---------------------------------------------------------------------------
// The table of the plan.
// ---------------------------------------------------------------------------

describe("the MCP servers of a turn of the built-in agent", () => {
  test("the tools of the server ride with the nine of the agent", async () => {
    const marker = `marker-${Math.random().toString(36).slice(2)}`;
    const client = new ScriptedModel([{ content: "Done." }]);
    const { started } = runTurn(client, { mcpServers: [fakeSpec(marker)] });
    const result = await started.resultPromise;
    expect(result.ok).toBe(true);
    const names = client.requests[0]!.tools?.map((tool) => tool.name) ?? [];
    expect(names).toEqual([...NINE_TOOLS, "mcp__fake__echo", "mcp__fake__fail", "mcp__fake__slow", "mcp__fake__long"]);
  });

  test("a call of a server tool reaches the server and its answer goes back to the model", async () => {
    const marker = `marker-${Math.random().toString(36).slice(2)}`;
    const client = new ScriptedModel([
      { toolCalls: [toolCall("mcp__fake__echo", { text: "ping" }, "call_mcp")] },
      { content: "Done." },
    ]);
    const { started, hooks } = runTurn(client, { mcpServers: [fakeSpec(marker)] });
    const result = await started.resultPromise;
    expect(result.ok).toBe(true);
    const toolMessage = client.requests[1]!.messages.at(-1);
    expect(toolMessage?.role).toBe("tool");
    expect(toolMessage?.content).toBe("ping");
    const callEvent = hooks.events.find((event) => event.kind === "tool_call");
    expect(callEvent?.toolName).toBe("mcp__fake__echo");
    const resultEvent = hooks.events.find((event) => event.kind === "tool_result");
    expect(resultEvent?.toolStatus).toBe("success");
    expect(noServerLeft(marker)).toBe(true);
  });

  test("a server that cannot start is told on a card and the turn goes on with the nine tools", async () => {
    const client = new ScriptedModel([{ content: "Done." }]);
    const { started, hooks } = runTurn(client, {
      mcpServers: [{ name: "gone", command: "/nonexistent/program-xyz", args: [] }],
    });
    const result = await started.resultPromise;
    expect(result.ok).toBe(true);
    const names = client.requests[0]!.tools?.map((tool) => tool.name) ?? [];
    expect(names).toEqual(NINE_TOOLS);
    const cards = hooks.events.filter((event) => event.kind === "tool_result");
    expect(cards).toHaveLength(1);
    expect(cards[0]!.toolStatus).toBe("failed");
    expect(cards[0]!.toolOutput ?? "").toContain("could not start");
  });

  test("a turn cancelled while a server tool runs ends cancelled and leaves no process", async () => {
    const marker = `marker-${Math.random().toString(36).slice(2)}`;
    const client = new ScriptedModel([{ toolCalls: [toolCall("mcp__fake__slow", {})] }]);
    const { started } = runTurn(client, { mcpServers: [fakeSpec(marker)] });
    setTimeout(() => {
      void started.handle.cancel();
    }, 300);
    const began = Date.now();
    const result = await started.resultPromise;
    expect(result.cancelled).toBe(true);
    // The wait ended at once, not after the five seconds of the slow tool.
    expect(Date.now() - began).toBeLessThan(4_000);
    expect(noServerLeft(marker)).toBe(true);
  });

  test("no server given, no process started and no tool of a server offered", async () => {
    const marker = `marker-absent-${Math.random().toString(36).slice(2)}`;
    const client = new ScriptedModel([{ content: "Done." }]);
    const { started } = runTurn(client);
    const result = await started.resultPromise;
    expect(result.ok).toBe(true);
    const names = client.requests[0]!.tools?.map((tool) => tool.name) ?? [];
    expect(names).toEqual(NINE_TOOLS);
    expect(names.some((name) => name.startsWith("mcp__"))).toBe(false);
    expect(noServerLeft(marker)).toBe(true);
  });

  test("a denied tool of a server is not offered to the model", async () => {
    const marker = `marker-${Math.random().toString(36).slice(2)}`;
    const client = new ScriptedModel([{ content: "Done." }]);
    const { started } = runTurn(client, {
      mcpServers: [fakeSpec(marker)],
      deniedTools: ["mcp__fake__echo"],
    });
    const result = await started.resultPromise;
    expect(result.ok).toBe(true);
    const names = client.requests[0]!.tools?.map((tool) => tool.name) ?? [];
    expect(names).toContain("mcp__fake__fail");
    expect(names).not.toContain("mcp__fake__echo");
    expect(noServerLeft(marker)).toBe(true);
  });

  test("an empty list of servers is like none", async () => {
    const client = new ScriptedModel([{ content: "Done." }]);
    const { started } = runTurn(client, { mcpServers: [] });
    const result = await started.resultPromise;
    expect(result.ok).toBe(true);
    const names = client.requests[0]!.tools?.map((tool) => tool.name) ?? [];
    expect(names).toEqual(NINE_TOOLS);
  });
});

// ---------------------------------------------------------------------------
// The server of Computer Use and the approval of the owner (Ruling P3-f).
// ---------------------------------------------------------------------------

describe("the server of Computer Use and the approval of the owner", () => {
  /** The reason the adapter puts on the card of approval, per tool of the server. */
  const reasonOf = (toolName: string): string =>
    `Asks: "${toolName}" acts on your screen. You asked to be asked before each action of the built-in agent on the screen.`;

  /** Hooks that record every approval the loop asks and allow it. */
  function allowingHooks(): TurnCallbacks & { approvals: TurnApprovalRequest[] } {
    const approvals: TurnApprovalRequest[] = [];
    return {
      onApprovalRequest: async (request) => {
        approvals.push(request);
        return "allow";
      },
      approvals,
    };
  }

  test("with the setting on, a tool that acts asks, and an approval lets it reach the server", async () => {
    const marker = `marker-${Math.random().toString(36).slice(2)}`;
    const client = new ScriptedModel([
      { toolCalls: [toolCall(`mcp__${COMPUTER_USE_MCP_NAME}__computer_click`, { x: 1, y: 2 }, "c1")] },
      { content: "Done." },
    ]);
    const approvalHooks = allowingHooks();
    const { started } = runTurn(client, {
      mcpServers: [computerUseSpec(marker)],
      settings: { computerUseRequireApproval: true },
      callbacks: approvalHooks,
    });
    const result = await started.resultPromise;
    expect(result.ok).toBe(true);
    expect(approvalHooks.approvals).toHaveLength(1);
    expect(approvalHooks.approvals[0]!.toolName).toBe(`mcp__${COMPUTER_USE_MCP_NAME}__computer_click`);
    expect(approvalHooks.approvals[0]!.description).toBe(reasonOf("computer_click"));
    // Approved, so the call reached the server: the model reads what it answered.
    const toolMessage = client.requests[1]!.messages.at(-1);
    expect(toolMessage?.role).toBe("tool");
    expect(toolMessage?.content).toBe("clicked");
    expect(noServerLeft(marker)).toBe(true);
  });

  test("with the setting on, a tool that only reads runs without any approval", async () => {
    const marker = `marker-${Math.random().toString(36).slice(2)}`;
    const client = new ScriptedModel([
      { toolCalls: [toolCall(`mcp__${COMPUTER_USE_MCP_NAME}__computer_status`, {}, "c1")] },
      { content: "Done." },
    ]);
    const approvalHooks = allowingHooks();
    const { started } = runTurn(client, {
      mcpServers: [computerUseSpec(marker)],
      settings: { computerUseRequireApproval: true },
      callbacks: approvalHooks,
    });
    const result = await started.resultPromise;
    expect(result.ok).toBe(true);
    expect(approvalHooks.approvals).toHaveLength(0);
    const toolMessage = client.requests[1]!.messages.at(-1);
    expect(toolMessage?.content).toBe("status: ok");
    expect(noServerLeft(marker)).toBe(true);
  });

  test("with the setting off, a tool that acts runs as today", async () => {
    const marker = `marker-${Math.random().toString(36).slice(2)}`;
    const client = new ScriptedModel([
      { toolCalls: [toolCall(`mcp__${COMPUTER_USE_MCP_NAME}__computer_click`, { x: 1, y: 2 }, "c1")] },
      { content: "Done." },
    ]);
    const approvalHooks = allowingHooks();
    const { started } = runTurn(client, {
      mcpServers: [computerUseSpec(marker)],
      callbacks: approvalHooks,
    });
    const result = await started.resultPromise;
    expect(result.ok).toBe(true);
    expect(approvalHooks.approvals).toHaveLength(0);
    const toolMessage = client.requests[1]!.messages.at(-1);
    expect(toolMessage?.content).toBe("clicked");
    expect(noServerLeft(marker)).toBe(true);
  });

  test("a server of another name never asks, even with the setting on", async () => {
    const marker = `marker-${Math.random().toString(36).slice(2)}`;
    const client = new ScriptedModel([
      { toolCalls: [toolCall("mcp__other__computer_click", { x: 1, y: 2 }, "c1")] },
      { content: "Done." },
    ]);
    const approvalHooks = allowingHooks();
    const { started } = runTurn(client, {
      mcpServers: [fakeSpec(marker, "other", ["extended"])],
      settings: { computerUseRequireApproval: true },
      callbacks: approvalHooks,
    });
    const result = await started.resultPromise;
    expect(result.ok).toBe(true);
    expect(approvalHooks.approvals).toHaveLength(0);
    const toolMessage = client.requests[1]!.messages.at(-1);
    expect(toolMessage?.content).toBe("clicked");
    expect(noServerLeft(marker)).toBe(true);
  });

  test("the setting turned on between two turns of the same adapter is read", async () => {
    const settings = { thinnyApprovals: "ask" as const, thinnyModel: "", computerUseRequireApproval: false };
    const sessions = mkdtempSync(join(tmpdir(), "thinny-adapter-mcp-toggle-"));
    tempParents.push(sessions);
    // The client of the turn: each turn of this test gives the adapter its own.
    let currentClient: AgentModelClient = new ScriptedModel([{ content: "Done." }]);
    const adapter = new ThinnyAdapter({
      resolveRoute: async () => ROUTE,
      getSettings: () => settings,
      createClient: () => currentClient,
      sessionsDir: join(sessions, "sessions"),
    });
    // One turn of the adapter that calls the click tool, with its approval recorder.
    async function oneTurn(label: string): Promise<{ result: TurnResult; approvals: TurnApprovalRequest[] }> {
      const marker = `marker-${label}-${Math.random().toString(36).slice(2)}`;
      currentClient = new ScriptedModel([
        { toolCalls: [toolCall(`mcp__${COMPUTER_USE_MCP_NAME}__computer_click`, { x: 1, y: 2 }, "c1")] },
        { content: "Done." },
      ]);
      const approvals: TurnApprovalRequest[] = [];
      const { resultPromise } = adapter.startOrContinueTurn({
        sessionId: `s-${label}`,
        nativeSessionId: null,
        cwd: sessions,
        prompt: "p",
        mcpServers: [computerUseSpec(marker)],
        callbacks: {
          onApprovalRequest: async (request) => {
            approvals.push(request);
            return "allow";
          },
        },
      });
      const result = await resultPromise;
      expect(noServerLeft(marker)).toBe(true);
      return { result, approvals };
    }
    // Turn one, setting off: the action runs with no approval asked.
    const first = await oneTurn("off");
    expect(first.result.ok).toBe(true);
    expect(first.approvals).toHaveLength(0);
    // The setting is turned on, then a second turn of the same adapter asks.
    settings.computerUseRequireApproval = true;
    const second = await oneTurn("on");
    expect(second.result.ok).toBe(true);
    expect(second.approvals).toHaveLength(1);
    expect(second.approvals[0]!.description).toBe(reasonOf("computer_click"));
  });

  test("a turn with the setting on ends waiting for the approval, and an allow reaches the server", async () => {
    const marker = `marker-${Math.random().toString(36).slice(2)}`;
    const client = new ScriptedModel([
      { toolCalls: [toolCall(`mcp__${COMPUTER_USE_MCP_NAME}__computer_click`, { x: 1, y: 2 }, "c1")] },
      { content: "Done." },
    ]);
    let releaseApproval: ((answer: "allow" | "deny") => void) | null = null;
    const held = new Promise<"allow" | "deny">((resolve) => {
      releaseApproval = resolve;
    });
    const approvals: TurnApprovalRequest[] = [];
    const { started } = runTurn(client, {
      mcpServers: [computerUseSpec(marker)],
      settings: { computerUseRequireApproval: true },
      callbacks: {
        onApprovalRequest: (request) => {
          approvals.push(request);
          return held;
        },
      },
    });
    // The turn reaches the ask and stays there: nothing settles while the owner holds the card.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(approvals).toHaveLength(1);
    let settled = false;
    void started.resultPromise.then(() => {
      settled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(settled).toBe(false);
    releaseApproval!("allow");
    const result = await started.resultPromise;
    expect(result.ok).toBe(true);
    // Allowed, so the call reached the server.
    const toolMessage = client.requests[1]!.messages.at(-1);
    expect(toolMessage?.content).toBe("clicked");
    expect(noServerLeft(marker)).toBe(true);
  });

  test("a refused action tells the model and the server receives nothing", async () => {
    const marker = `marker-${Math.random().toString(36).slice(2)}`;
    const recordingDir = mkdtempSync(join(tmpdir(), "thinny-adapter-mcp-refused-"));
    tempParents.push(recordingDir);
    const recordingPath = join(recordingDir, "calls.jsonl");
    const client = new ScriptedModel([
      { toolCalls: [toolCall(`mcp__${COMPUTER_USE_MCP_NAME}__computer_click`, { x: 1, y: 2 }, "c1")] },
      { content: "Done." },
    ]);
    const { started } = runTurn(client, {
      mcpServers: [computerUseSpec(marker, [`record:${recordingPath}`])],
      settings: { computerUseRequireApproval: true },
      callbacks: {
        onApprovalRequest: async () => "deny",
      },
    });
    const result = await started.resultPromise;
    expect(result.ok).toBe(true);
    // The model reads the refusal, not what the server would have answered.
    const toolMessage = client.requests[1]!.messages.at(-1);
    expect(toolMessage?.content).toBe("Refused by the owner");
    // The server received no call at all.
    expect(readCalls(recordingPath)).toEqual([]);
    expect(noServerLeft(marker)).toBe(true);
  });

  test("with the toggle on and the mode never, the turn still waits for the approval (P3-g)", async () => {
    const marker = `marker-${Math.random().toString(36).slice(2)}`;
    const recordingDir = mkdtempSync(join(tmpdir(), "thinny-adapter-mcp-never-"));
    tempParents.push(recordingDir);
    const recordingPath = join(recordingDir, "calls.jsonl");
    const client = new ScriptedModel([
      { toolCalls: [toolCall(`mcp__${COMPUTER_USE_MCP_NAME}__computer_click`, { x: 1, y: 2 }, "c1")] },
      { content: "Done." },
    ]);
    let releaseApproval: ((answer: "allow" | "deny") => void) | null = null;
    const held = new Promise<"allow" | "deny">((resolve) => {
      releaseApproval = resolve;
    });
    const approvals: TurnApprovalRequest[] = [];
    const { started } = runTurn(client, {
      mcpServers: [computerUseSpec(marker, [`record:${recordingPath}`])],
      settings: { computerUseRequireApproval: true, thinnyApprovals: "never" },
      callbacks: {
        onApprovalRequest: (request) => {
          approvals.push(request);
          return held;
        },
      },
    });
    // The mode "never" does not carry the call through: the card is held, the
    // server has received nothing.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(approvals).toHaveLength(1);
    expect(approvals[0]!.description).toBe(reasonOf("computer_click"));
    expect(readCalls(recordingPath)).toEqual([]);
    // Allowed, so the call reaches the server.
    releaseApproval!("allow");
    const result = await started.resultPromise;
    expect(result.ok).toBe(true);
    const toolMessage = client.requests[1]!.messages.at(-1);
    expect(toolMessage?.content).toBe("clicked");
    expect(readCalls(recordingPath)).toEqual([{ name: "computer_click", arguments: { x: 1, y: 2 } }]);
    expect(noServerLeft(marker)).toBe(true);
  });

  test("with the toggle on and the mode never, a refusal leaves the server without a call", async () => {
    const marker = `marker-${Math.random().toString(36).slice(2)}`;
    const recordingDir = mkdtempSync(join(tmpdir(), "thinny-adapter-mcp-never-deny-"));
    tempParents.push(recordingDir);
    const recordingPath = join(recordingDir, "calls.jsonl");
    const client = new ScriptedModel([
      { toolCalls: [toolCall(`mcp__${COMPUTER_USE_MCP_NAME}__computer_click`, { x: 1, y: 2 }, "c1")] },
      { content: "Done." },
    ]);
    const { started } = runTurn(client, {
      mcpServers: [computerUseSpec(marker, [`record:${recordingPath}`])],
      settings: { computerUseRequireApproval: true, thinnyApprovals: "never" },
      callbacks: {
        onApprovalRequest: async () => "deny",
      },
    });
    const result = await started.resultPromise;
    expect(result.ok).toBe(true);
    const toolMessage = client.requests[1]!.messages.at(-1);
    expect(toolMessage?.content).toBe("Refused by the owner");
    expect(readCalls(recordingPath)).toEqual([]);
    expect(noServerLeft(marker)).toBe(true);
  });

  test("with the toggle off and the mode never, a tool that acts runs on its own (P2-r)", async () => {
    const marker = `marker-${Math.random().toString(36).slice(2)}`;
    const recordingDir = mkdtempSync(join(tmpdir(), "thinny-adapter-mcp-never-off-"));
    tempParents.push(recordingDir);
    const recordingPath = join(recordingDir, "calls.jsonl");
    const client = new ScriptedModel([
      { toolCalls: [toolCall(`mcp__${COMPUTER_USE_MCP_NAME}__computer_click`, { x: 1, y: 2 }, "c1")] },
      { content: "Done." },
    ]);
    const approvals: TurnApprovalRequest[] = [];
    const { started } = runTurn(client, {
      mcpServers: [computerUseSpec(marker, [`record:${recordingPath}`])],
      settings: { computerUseRequireApproval: false, thinnyApprovals: "never" },
      callbacks: {
        onApprovalRequest: async (request) => {
          approvals.push(request);
          return "deny";
        },
      },
    });
    const result = await started.resultPromise;
    expect(result.ok).toBe(true);
    expect(approvals).toHaveLength(0);
    const toolMessage = client.requests[1]!.messages.at(-1);
    expect(toolMessage?.content).toBe("clicked");
    expect(readCalls(recordingPath)).toEqual([{ name: "computer_click", arguments: { x: 1, y: 2 } }]);
    expect(noServerLeft(marker)).toBe(true);
  });
});
