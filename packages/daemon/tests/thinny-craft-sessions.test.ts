/**
 * The helpers of ArtCraft in the sessions of the built-in agent. At the orchestrator: the
 * specs of a turn are those the owner lent, in the folder of the session, and for the built-in
 * agent alone. In the adapter: a tool that modifies asks before it runs until the owner allows
 * these calls, a path leaves absolute and inside the folder of the session, and a server above
 * eighty tools is closed and said on a card. The server of the tests is the fake of the folder,
 * in its mode `craft`, started with a marker so a leftover process can be found by its name.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentCapabilities, type AgentType } from "@thinnytt/shared";
import { ThinnyAdapter } from "../src/adapters/thinny";
import type {
  AgentAdapter,
  StartTurnOptions,
  TurnApprovalRequest,
  TurnCallbacks,
  TurnHandle,
  TurnMessageEvent,
  TurnResult,
} from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import type { LlmChatRequest, LlmChatResult } from "../src/llm-client";
import type { OpenAiToolCall } from "../src/model-stream";
import type { AgentModelClient, AgentModelRoute } from "../src/thinny-agent/types";

/** An agent of the tests: it records the options of each turn and answers at once. */
class RecordingAdapter implements AgentAdapter {
  public readonly turns: StartTurnOptions[] = [];
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES, mcpServers: true };

  constructor(
    public readonly agentType: AgentType,
    private readonly channel: "admin" | "authoring" | "none",
  ) {}

  public acceptsAdminChannel(): boolean {
    return this.channel === "admin";
  }

  public acceptsAuthoringTools(): boolean {
    return this.channel === "authoring";
  }

  public async detect() {
    return { agentType: this.agentType, installed: true, binaryPath: `/mock/bin/${this.agentType}`, acpAvailable: false, version: "1.0.0-mock" } as const;
  }

  public async discoverSessions() {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    this.turns.push(opts);
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({ ok: true, nativeSessionId: null, outputText: "ok", summary: "ok" }),
    };
  }
}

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

/** A helper of ArtCraft as a turn receives it: the fake server under the name of the app, with its id. */
function craftSpec(marker: string, modes: string[] = []): NonNullable<StartTurnOptions["mcpServers"]>[number] {
  return { name: "photocraft", craftApp: "photocraft", command: process.execPath, args: [FAKE_SERVER, marker, "craft", ...modes] };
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
const CRAFT_TOOLS = [
  "mcp__photocraft__doc_inspect",
  "mcp__photocraft__doc_save",
  "mcp__photocraft__page_delete",
  "mcp__photocraft__render_preview",
  "mcp__photocraft__export_png",
];

const tempParents: string[] = [];
let orchestrator: ThinnyOrchestrator | null = null;

afterEach(async () => {
  if (orchestrator) {
    await orchestrator.shutdown();
    orchestrator = null;
  }
  while (tempParents.length > 0) {
    rmSync(tempParents.pop()!, { recursive: true, force: true });
  }
});

interface Hooks extends TurnCallbacks {
  events: TurnMessageEvent[];
  approvals: TurnApprovalRequest[];
}

/** The hooks of a turn: every event and every approval asked are kept; each approval answers `answer`. */
function hooks(answering: "allow" | "deny" = "allow"): Hooks {
  const events: TurnMessageEvent[] = [];
  const approvals: TurnApprovalRequest[] = [];
  return {
    events,
    approvals,
    onMessage: (event) => {
      events.push(event);
    },
    onApprovalRequest: async (request) => {
      approvals.push(request);
      return answering;
    },
  };
}

interface TurnOptions {
  mcpServers?: NonNullable<StartTurnOptions["mcpServers"]>;
  artcraftMutatingAllowed?: boolean;
  hooks?: Hooks;
}

/** One turn of the built-in agent on a scripted model, in a folder of its own. */
function runTurn(client: AgentModelClient, options: TurnOptions = {}): { started: { handle: TurnHandle; resultPromise: Promise<TurnResult> }; cwd: string; hooks: Hooks } {
  const cwd = mkdtempSync(join(tmpdir(), "thinny-craft-"));
  tempParents.push(cwd);
  const adapter = new ThinnyAdapter({
    resolveRoute: async () => ROUTE,
    getSettings: () => ({
      thinnyApprovals: "ask" as const,
      thinnyModel: "",
      artcraftMutatingAllowed: options.artcraftMutatingAllowed ?? false,
    }),
    createClient: () => client,
    sessionsDir: join(cwd, ".sessions"),
  });
  const callbacks = options.hooks ?? hooks();
  const started = adapter.startOrContinueTurn({
    sessionId: "s",
    nativeSessionId: null,
    cwd,
    prompt: "p",
    ...(options.mcpServers ? { mcpServers: options.mcpServers } : {}),
    callbacks,
  });
  return { started, cwd, hooks: callbacks };
}

/** The last message the model received in a request, which is the answer of the tool it called. */
function toolAnswerOf(client: ScriptedModel, request = 1): string | undefined {
  return client.requests[request]?.messages.at(-1)?.content;
}

describe("the helpers of ArtCraft in the specs of a turn", () => {
  test("are those the owner lent, in the folder of the session, and for the built-in agent alone", async () => {
    const db = new ThinnyDatabase(":memory:");
    const thinny = new RecordingAdapter("thinny", "admin");
    const claude = new RecordingAdapter("claude", "authoring");
    const hermes = new RecordingAdapter("hermes", "none");
    orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, adapters: { thinny, claude, hermes } });
    await orchestrator.init();
    const cwd = mkdtempSync(join(tmpdir(), "thinny-craft-session-"));
    tempParents.push(cwd);

    const asked: string[] = [];
    orchestrator.attachCraftSpecs((folder) => {
      asked.push(folder);
      return [
        { name: "photocraft", command: "/tools/photocraft-cli", args: ["mcp", "--headless", folder], craftApp: "photocraft" },
        { name: "pdfcraft", command: "/tools/pdfcraft-cli", args: ["mcp", "--compact", folder], craftApp: "pdfcraft" },
      ];
    });

    await orchestrator.createSession({ agentType: "thinny", cwd, prompt: "p", title: "A session" });
    expect(thinny.turns.at(-1)?.mcpServers).toEqual([
      { name: "photocraft", command: "/tools/photocraft-cli", args: ["mcp", "--headless", cwd], craftApp: "photocraft" },
      { name: "pdfcraft", command: "/tools/pdfcraft-cli", args: ["mcp", "--compact", cwd], craftApp: "pdfcraft" },
    ]);
    // Read again for each turn, in the folder of that session.
    expect(asked).toEqual([cwd]);

    // Claude Code allows every tool of a server it is handed: it receives none of the helpers.
    await orchestrator.createSession({ agentType: "claude", cwd, prompt: "p", title: "A session" });
    expect(claude.turns.at(-1)?.mcpServers).toBeUndefined();
    expect(asked).toEqual([cwd]);

    // Without a source, no server at all, as before.
    orchestrator.attachCraftSpecs(null);
    await orchestrator.createSession({ agentType: "thinny", cwd, prompt: "p", title: "A session" });
    expect(thinny.turns.at(-1)?.mcpServers).toBeUndefined();
  });
});

describe("the tools of a helper of ArtCraft in a session of the built-in agent", () => {
  test("ride with the nine of the agent, under the name of the app", async () => {
    const marker = `marker-${Math.random().toString(36).slice(2)}`;
    const client = new ScriptedModel([{ content: "Done." }]);
    const { started } = runTurn(client, { mcpServers: [craftSpec(marker)] });
    expect((await started.resultPromise).ok).toBe(true);
    expect(client.requests[0]!.tools?.map((tool) => tool.name)).toEqual([...NINE_TOOLS, ...CRAFT_TOOLS]);
    expect(noServerLeft(marker)).toBe(true);
  });

  test("run when they read, and ask before they modify, until the owner allows these calls", async () => {
    const marker = `marker-${Math.random().toString(36).slice(2)}`;
    // A read, a write, a tool that destroys, a write without an annotation, and a read without one.
    const client = new ScriptedModel([
      { toolCalls: [toolCall("mcp__photocraft__doc_inspect", {}, "c1")] },
      { toolCalls: [toolCall("mcp__photocraft__doc_save", { path: "out.png" }, "c2")] },
      { toolCalls: [toolCall("mcp__photocraft__page_delete", { page: 3 }, "c3")] },
      { toolCalls: [toolCall("mcp__photocraft__export_png", { path: "preview.png" }, "c4")] },
      { toolCalls: [toolCall("mcp__photocraft__render_preview", {}, "c5")] },
      { content: "Done." },
    ]);
    const recording = mkdtempSync(join(tmpdir(), "thinny-craft-rec-"));
    tempParents.push(recording);
    const recordingPath = join(recording, "calls.jsonl");
    const { started, cwd, hooks: seen } = runTurn(client, { mcpServers: [craftSpec(marker, [`record:${recordingPath}`])] });
    expect((await started.resultPromise).ok).toBe(true);

    // Only the three that modify asked: the annotation says, and the name where there is none.
    expect(seen.approvals.map((approval) => approval.toolName)).toEqual([
      "mcp__photocraft__doc_save",
      "mcp__photocraft__page_delete",
      "mcp__photocraft__export_png",
    ]);
    expect(seen.approvals[0]!.description).toBe(
      'Asks: "photocraft.doc_save" is a tool of a Craft app that modifies a document or a file. You asked to be asked before each ArtCraft tool that modifies.',
    );
    expect(seen.approvals[1]!.description).toContain("destroys data");
    expect(seen.approvals[2]!.description).toContain("photocraft.export_png");

    // Every call reached the helper, and a relative path left absolute, inside the folder of the session.
    expect(readCalls(recordingPath)).toEqual([
      { name: "doc_inspect", arguments: {} },
      { name: "doc_save", arguments: { path: join(cwd, "out.png") } },
      { name: "page_delete", arguments: { page: 3 } },
      { name: "export_png", arguments: { path: join(cwd, "preview.png") } },
      { name: "render_preview", arguments: {} },
    ]);
    expect(toolAnswerOf(client, 1)).toBe("doc_inspect ok");
    expect(noServerLeft(marker)).toBe(true);
  });

  test("are refused without the yes of the owner, and the helper hears nothing of them", async () => {
    const marker = `marker-${Math.random().toString(36).slice(2)}`;
    const client = new ScriptedModel([
      { toolCalls: [toolCall("mcp__photocraft__doc_save", { path: "out.png" }, "c1")] },
      { content: "Done." },
    ]);
    const recording = mkdtempSync(join(tmpdir(), "thinny-craft-rec-"));
    tempParents.push(recording);
    const recordingPath = join(recording, "calls.jsonl");
    const { started } = runTurn(client, { mcpServers: [craftSpec(marker, [`record:${recordingPath}`])], hooks: hooks("deny") });
    expect((await started.resultPromise).ok).toBe(true);
    expect(toolAnswerOf(client)).toBe("Refused by the owner");
    expect(readCalls(recordingPath)).toEqual([]);
    expect(noServerLeft(marker)).toBe(true);
  });

  test("run without a question once the owner allows the calls that modify", async () => {
    const marker = `marker-${Math.random().toString(36).slice(2)}`;
    const client = new ScriptedModel([
      { toolCalls: [toolCall("mcp__photocraft__doc_save", { path: "out.png" }, "c1")] },
      { toolCalls: [toolCall("mcp__photocraft__page_delete", { page: 3 }, "c2")] },
      { content: "Done." },
    ]);
    const recording = mkdtempSync(join(tmpdir(), "thinny-craft-rec-"));
    tempParents.push(recording);
    const recordingPath = join(recording, "calls.jsonl");
    const { started, hooks: seen } = runTurn(client, {
      mcpServers: [craftSpec(marker, [`record:${recordingPath}`])],
      artcraftMutatingAllowed: true,
    });
    expect((await started.resultPromise).ok).toBe(true);
    expect(seen.approvals).toEqual([]);
    expect(readCalls(recordingPath).map((call) => call.name)).toEqual(["doc_save", "page_delete"]);
    expect(noServerLeft(marker)).toBe(true);
  });

  test("refuse a path outside the folder of the session before it reaches the helper", async () => {
    const marker = `marker-${Math.random().toString(36).slice(2)}`;
    const client = new ScriptedModel([
      { toolCalls: [toolCall("mcp__photocraft__doc_save", { path: "../escape.png" }, "c1")] },
      { toolCalls: [toolCall("mcp__photocraft__doc_save", { path: "/etc/hosts.png" }, "c2")] },
      { toolCalls: [toolCall("mcp__photocraft__doc_save", { path: "~/partage.png" }, "c3")] },
      { content: "Done." },
    ]);
    const recording = mkdtempSync(join(tmpdir(), "thinny-craft-rec-"));
    tempParents.push(recording);
    const recordingPath = join(recording, "calls.jsonl");
    const { started } = runTurn(client, { mcpServers: [craftSpec(marker, [`record:${recordingPath}`])] });
    expect((await started.resultPromise).ok).toBe(true);
    expect(toolAnswerOf(client, 1)).toBe('Refused: "../escape.png" is a path outside the folder of this session.');
    expect(toolAnswerOf(client, 2)).toBe('Refused: "/etc/hosts.png" is a path outside the folder of this session.');
    expect(toolAnswerOf(client, 3)).toBe('Refused: "~/partage.png" is a path outside the folder of this session.');
    expect(readCalls(recordingPath)).toEqual([]);
    expect(noServerLeft(marker)).toBe(true);
  });

  test("a helper that lists more than eighty tools is closed and said on a card, and its tools do not ride", async () => {
    const marker = `marker-${Math.random().toString(36).slice(2)}`;
    const client = new ScriptedModel([{ content: "Done." }]);
    const { started, hooks: seen } = runTurn(client, { mcpServers: [craftSpec(marker, ["many"])] });
    expect((await started.resultPromise).ok).toBe(true);
    expect(client.requests[0]!.tools?.map((tool) => tool.name)).toEqual(NINE_TOOLS);
    const card = seen.events.find((event) => event.kind === "tool_result" && event.toolName === "photocraft");
    expect(card?.toolStatus).toBe("failed");
    expect(card?.toolOutput).toContain("95 tools");
    expect(card?.toolOutput).toContain("80");
    expect(card?.toolOutput).toContain("artcraft_call_tool");
    // The nine of the agent still work: the turn is not lost for that server.
    expect(noServerLeft(marker)).toBe(true);
  });
});
