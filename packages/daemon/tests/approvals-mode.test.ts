// @daemon-test offline
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import {
  DEFAULT_CAPABILITIES,
  type AgentAvailability,
  type AgentCapabilities,
  type AgentType,
} from "@thinnytt/shared";
import { ThinnyAdapter } from "../src/adapters/thinny";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ZCodeAdapter, bridgeModeOf, sessionModeOf } from "../src/adapters/zcode";
import { ThinnyDatabase } from "../src/db";
import type { LlmChatRequest, LlmChatResult } from "../src/llm-client";
import type { OpenAiToolCall } from "../src/model-stream";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { createFileTools } from "../src/thinny-agent/tools/files";
import { createSearchTools } from "../src/thinny-agent/tools/search";
import type { AgentModelClient, AgentModelRoute, AgentToolContext } from "../src/thinny-agent/types";

/**
 * The mode of authorization of the agents (`agentApprovals`): `full` asks nothing, `ask` waits
 * for the owner. The mode rides every turn, the orchestrator answers the requests of an agent
 * as it says, the bridge of ZCode is told which mode to run in, and the built-in agent runs a
 * call it would have asked about. Nothing here reaches a model, a bridge or the network.
 */

const tempDirs: string[] = [];

function tempDir(prefix: string): string {
  const folder = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(folder);
  return folder;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// The words of the mode, and those of the bridge of ZCode.
// ---------------------------------------------------------------------------

describe("the mode of the bridge of ZCode for a turn", () => {
  test("ask is build, full is yolo, and a turn that names none leaves the bridge its own", () => {
    expect(bridgeModeOf("ask")).toBe("build");
    expect(bridgeModeOf("full")).toBe("yolo");
    expect(bridgeModeOf(undefined)).toBeNull();
  });

  test("the mode a session wore is read from the answer of session/load", () => {
    expect(sessionModeOf({ modes: { currentModeId: "edit" } })).toBe("edit");
    expect(sessionModeOf({ modes: { currentModeId: "" } })).toBeNull();
    expect(sessionModeOf({ modes: null })).toBeNull();
    expect(sessionModeOf({})).toBeNull();
  });
});

/** One entry the bridge that stands in recorded: a request, or its environment at its start. */
interface Recorded {
  method: string;
  params: Record<string, unknown> | null;
}

/** The recording of the last bridge that stood in. */
let recording: string | null = null;

/**
 * A bridge that stands in for the one of ZCode. It answers `session/load` with the mode
 * `ownMode` (or says nothing of a mode when `ownMode` is null), refuses every `session/setMode`
 * when asked to, and records its environment and its requests into a file, one JSON line each.
 */
function mockBridge(ownMode: string | null, refuseSwitch: boolean): string {
  const scriptPath = join(tempDir("thinny-approvals-bridge-"), "mock-bridge.ts");
  recording = join(tempDir("thinny-approvals-rec-"), "requests.jsonl");
  const code = `
import { appendFileSync } from "node:fs";

const RECORDING = ${JSON.stringify(recording)};
const OWN_MODE = ${JSON.stringify(ownMode)};
const REFUSE = ${refuseSwitch};
const decoder = new TextDecoder();
let buffer = "";

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\\n");
}

function note(method, params) {
  appendFileSync(RECORDING, JSON.stringify({ method, params: params ?? null }) + "\\n");
}

note("env", { ZCODE_ACP_MODE: process.env.ZCODE_ACP_MODE ?? null });

process.stdin.on("data", (chunk) => {
  buffer += typeof chunk === "string" ? chunk : decoder.decode(chunk);
  let nl = buffer.indexOf("\\n");
  while (nl !== -1) {
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    if (line) handleLine(line);
    nl = buffer.indexOf("\\n");
  }
});
process.stdin.on("end", () => process.exit(0));

function handleLine(line) {
  const msg = JSON.parse(line);
  const method = msg.method;
  note(method, msg.params);
  const reply = (result) => send({ jsonrpc: "2.0", id: msg.id, result });
  if (method === "initialize") {
    reply({ protocolVersion: 1, agentInfo: { name: "mock-bridge", version: "1.0.0" } });
    return;
  }
  if (method === "session/new") {
    reply({ sessionId: "zc-sess-7" });
    return;
  }
  if (method === "session/load") {
    const loaded = { sessionId: msg.params.sessionId };
    if (OWN_MODE !== null) loaded.modes = { currentModeId: OWN_MODE };
    reply(loaded);
    return;
  }
  if (method === "session/setMode") {
    if (REFUSE) {
      send({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: "setMode refused by the agent" } });
      return;
    }
    reply({});
    return;
  }
  if (method === "session/prompt") {
    const sessionId = msg.params.sessionId;
    send({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: {
      sessionUpdate: "agent_message_chunk", content: { type: "text", text: "done" },
    } } });
    reply({ stopReason: "end_turn" });
  }
}
`;
  writeFileSync(scriptPath, code, "utf8");
  return scriptPath;
}

/** Reads what the last bridge that stood in recorded, in order. */
function requestsOf(): Recorded[] {
  if (recording === null || !existsSync(recording)) return [];
  return readFileSync(recording, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as Recorded);
}

/** The adapter of ZCode driven through a bridge that stands in, and nothing real. */
function zcodeThrough(bridge: string): ZCodeAdapter {
  return new ZCodeAdapter({
    getAcpServerBin: () => bridge,
    getNodeBinary: () => process.execPath,
    getZCodeScript: () => bridge,
    home: tempDir("thinny-approvals-home-"),
  });
}

/** The switches of mode the bridge received, as the modes it was asked for, in order. */
function switches(requests: Recorded[]): string[] {
  return requests
    .filter((request) => request.method === "session/setMode")
    .map((request) => String(request.params?.mode));
}

/** The places of the switches of mode among the requests, and that of the order. */
function places(requests: Recorded[]): { switches: number[]; prompt: number } {
  return {
    switches: requests.map((request, index) => (request.method === "session/setMode" ? index : -1)).filter((index) => index >= 0),
    prompt: requests.findIndex((request) => request.method === "session/prompt"),
  };
}

function order(dir: string, nativeSessionId: string | null, approvals: StartTurnOptions["approvals"]): StartTurnOptions {
  return { sessionId: "s-local", nativeSessionId, cwd: dir, prompt: "do it", callbacks: {}, approvals };
}

async function zcodeTurn(ownMode: string | null, nativeSessionId: string | null, approvals: StartTurnOptions["approvals"], refuseSwitch = false): Promise<{ result: TurnResult; requests: Recorded[] }> {
  const bridge = mockBridge(ownMode, refuseSwitch);
  const { resultPromise } = zcodeThrough(bridge).startOrContinueTurn(order(tempDir("thinny-approvals-cwd-"), nativeSessionId, approvals));
  const result = await resultPromise;
  return { result, requests: requestsOf() };
}

describe("the adapter of ZCode tells its bridge the mode of the turn", () => {
  test("a session the turn creates asks under ask: the bridge is told at its start, and switched never", async () => {
    const { result, requests } = await zcodeTurn("build", null, "ask");
    expect(result.ok).toBe(true);
    expect(requests[0]).toEqual({ method: "env", params: { ZCODE_ACP_MODE: "build" } });
    expect(switches(requests)).toEqual([]);
  });

  test("under full a session the turn creates keeps yolo, the default of the bridge: nothing is told", async () => {
    const { result, requests } = await zcodeTurn("build", null, "full");
    expect(result.ok).toBe(true);
    expect(requests[0]).toEqual({ method: "env", params: { ZCODE_ACP_MODE: null } });
    expect(switches(requests)).toEqual([]);
  });

  test("a turn that names no mode leaves the bridge alone", async () => {
    const { result, requests } = await zcodeTurn("build", null, undefined);
    expect(result.ok).toBe(true);
    expect(requests[0]).toEqual({ method: "env", params: { ZCODE_ACP_MODE: null } });
    expect(switches(requests)).toEqual([]);
  });

  test("a session resumed under full runs in yolo, and gets its mode back when the turn ends", async () => {
    const { result, requests } = await zcodeTurn("build", "zc-old-1", "full");
    expect(result.ok).toBe(true);
    expect(result.nativeSessionId).toBe("zc-old-1");
    // One switch to yolo before the order, one back to build after it.
    expect(switches(requests)).toEqual(["yolo", "build"]);
    const { switches: at, prompt } = places(requests);
    expect(at.length).toBe(2);
    expect(at[0]!).toBeLessThan(prompt);
    expect(at[1]!).toBeGreaterThan(prompt);
    expect(requests[at[0]!]?.params?.sessionId).toBe("zc-old-1");
    expect(requests[at[1]!]?.params?.sessionId).toBe("zc-old-1");
  });

  test("a session already in the mode of the turn is switched never", async () => {
    const { result, requests } = await zcodeTurn("yolo", "zc-old-2", "full");
    expect(result.ok).toBe(true);
    expect(switches(requests)).toEqual([]);
  });

  test("a session resumed under ask runs in build, and gets its mode back", async () => {
    const { result, requests } = await zcodeTurn("edit", "zc-old-3", "ask");
    expect(result.ok).toBe(true);
    expect(switches(requests)).toEqual(["build", "edit"]);
  });

  test("a session in plan keeps its plan, whatever the mode of the turn", async () => {
    const { result, requests } = await zcodeTurn("plan", "zc-old-4", "full");
    expect(result.ok).toBe(true);
    expect(switches(requests)).toEqual([]);
  });

  test("a bridge that says nothing of the mode of a session is switched never", async () => {
    const { result, requests } = await zcodeTurn(null, "zc-old-5", "full");
    expect(result.ok).toBe(true);
    expect(switches(requests)).toEqual([]);
  });

  test("a bridge that refuses the switch ends the turn all the same, and switches nothing back", async () => {
    const { result, requests } = await zcodeTurn("build", "zc-old-6", "full", true);
    expect(result.ok).toBe(true);
    expect(result.outputText).toContain("done");
    expect(switches(requests)).toEqual(["yolo"]);
  });
});

// ---------------------------------------------------------------------------
// The orchestrator: what becomes of a request of an agent under each mode.
// ---------------------------------------------------------------------------

class ScriptedAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities;
  public lastOptions: StartTurnOptions | null = null;

  public constructor(agentType: AgentType, private readonly handler: (opts: StartTurnOptions) => Promise<TurnResult>) {
    this.agentType = agentType;
    this.capabilities = { ...DEFAULT_CAPABILITIES };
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

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    this.lastOptions = opts;
    return { handle: { cancel: async () => undefined }, resultPromise: this.handler(opts) };
  }
}

const done = (): Promise<TurnResult> =>
  Promise.resolve({ ok: true, nativeSessionId: "n-ok", outputText: "Done", summary: "Done" });

/** An agent whose turn ends only when the test settles it. */
function waitingAgent(): {
  adapter: ScriptedAdapter;
  callbacks: () => StartTurnOptions["callbacks"] | undefined;
  settle: (result: TurnResult) => void;
} {
  let settle: ((result: TurnResult) => void) | null = null;
  let callbacks: StartTurnOptions["callbacks"] | undefined;
  const adapter = new ScriptedAdapter("claude", (opts) => {
    callbacks = opts.callbacks;
    return new Promise<TurnResult>((resolve) => {
      settle = resolve;
    });
  });
  return { adapter, callbacks: () => callbacks, settle: (result) => settle?.(result) };
}

const finished: TurnResult = { ok: true, nativeSessionId: "n-1", outputText: "Done", summary: "Done" };
const cancelled: TurnResult = { ok: true, cancelled: true, nativeSessionId: null, outputText: "", summary: "Cancelled" };

interface Rig {
  orchestrator: ThinnyOrchestrator;
  db: ThinnyDatabase;
  folder: string;
}

const rigs: Rig[] = [];

async function rig(adapter: AgentAdapter, approvals?: "full" | "ask"): Promise<Rig> {
  const folder = tempDir("thinny-approvals-orch-");
  const db = new ThinnyDatabase(join(folder, "thinny.db"));
  db.updateSettings({ autoRetryFailedTurns: false, ...(approvals ? { agentApprovals: approvals } : {}) });
  const orchestrator = new ThinnyOrchestrator({
    db,
    autoDiscoverOnInit: false,
    voiceRunsDir: join(folder, "runs"),
    readinessFilePath: null,
    adapters: { claude: adapter, zcode: new ScriptedAdapter("zcode", done), hermes: new ScriptedAdapter("hermes", done) },
  });
  await orchestrator.init();
  const mounted = { orchestrator, db, folder };
  rigs.push(mounted);
  return mounted;
}

afterEach(async () => {
  while (rigs.length > 0) {
    const mounted = rigs.pop()!;
    await mounted.orchestrator.shutdown();
    mounted.db.close();
  }
});

describe("a request of an agent under the mode of authorization", () => {
  test("under full, the default, the request is allowed at once: no card, no wait", async () => {
    const agent = waitingAgent();
    const mounted = await rig(agent.adapter);
    expect(mounted.db.getSettings().agentApprovals).toBe("full");
    const { session, turnPromise } = await mounted.orchestrator.createSession({
      cwd: mounted.folder,
      agentType: "claude",
      title: "Free turn",
      prompt: "erase nothing",
    });
    // The mode rides the turn.
    expect(agent.adapter.lastOptions?.approvals).toBe("full");

    const decision = await agent.callbacks()?.onApprovalRequest?.({ toolName: "Bash", description: "erase a folder", payload: {} });
    expect(decision).toBe("allow");
    expect(mounted.db.listApprovals()).toEqual([]);
    expect(mounted.db.getSession(session.id)?.status).toBe("running");

    agent.settle(finished);
    await turnPromise;
    expect(mounted.db.getSession(session.id)?.status).toBe("completed");
  });

  test("under ask, the request makes a card and the session waits for the owner", async () => {
    const agent = waitingAgent();
    const mounted = await rig(agent.adapter, "ask");
    const { session, turnPromise } = await mounted.orchestrator.createSession({
      cwd: mounted.folder,
      agentType: "claude",
      title: "Asking turn",
      prompt: "ask before acting",
    });
    expect(agent.adapter.lastOptions?.approvals).toBe("ask");

    const pending = agent.callbacks()?.onApprovalRequest?.({ toolName: "Bash", description: "erase a folder", payload: {} });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const approval = mounted.db.listApprovals("pending")[0];
    expect(approval?.toolName).toBe("Bash");
    expect(mounted.db.getSession(session.id)?.status).toBe("waiting_approval");

    mounted.orchestrator.resolveApproval(approval!.id, "deny");
    expect(await pending).toBe("deny");
    agent.settle(cancelled);
    await turnPromise;
    expect(mounted.db.getSession(session.id)?.status).toBe("idle");
  });

  test("the mode is read at the start of each turn: a change applies to the next one", async () => {
    const agent = waitingAgent();
    const mounted = await rig(agent.adapter, "ask");
    const first = await mounted.orchestrator.createSession({
      cwd: mounted.folder,
      agentType: "claude",
      title: "First turn",
      prompt: "first",
    });
    expect(agent.adapter.lastOptions?.approvals).toBe("ask");
    agent.settle(finished);
    await first.turnPromise;

    mounted.db.updateSettings({ agentApprovals: "full" });
    const second = mounted.orchestrator.sendMessageToSession(first.session.id, "second");
    expect(agent.adapter.lastOptions?.approvals).toBe("full");
    agent.settle(finished);
    await second;
  });
});

// ---------------------------------------------------------------------------
// The built-in agent: the mode of the turn, else of the settings.
// ---------------------------------------------------------------------------

/** The key of the fixture, built from pieces at run time: it is not a secret. */
const ROUTE_KEY = ["route", "-", "key", "-", "joined", "-", "pieces"].join("");

const ROUTE: AgentModelRoute = {
  providerId: "zai-coding-plan",
  apiKey: ROUTE_KEY,
  model: "chat-light-model",
  label: "zai-coding-plan / chat-light-model",
};

class ScriptedModel implements AgentModelClient {
  public readonly requests: LlmChatRequest[] = [];

  public constructor(private readonly replies: { toolCalls?: OpenAiToolCall[]; content?: string }[]) {}

  public async chat(request: LlmChatRequest): Promise<LlmChatResult> {
    this.requests.push(request);
    const reply = this.replies[this.requests.length - 1];
    if (!reply) throw new Error("the scripted model has no reply left");
    return { content: reply.content ?? "", toolCalls: reply.toolCalls ?? [], latencyMs: 1 };
  }
}

const OUTSIDE_LINE = "the line read outside the project";

/** A model that reads one file outside the project, then answers. */
function readerOf(path: string): ScriptedModel {
  const call: OpenAiToolCall = { id: "call-1", type: "function", function: { name: "read_file", arguments: JSON.stringify({ path }) } };
  return new ScriptedModel([{ toolCalls: [call] }, { content: "Done." }]);
}

/**
 * A turn of the built-in agent that reads a file outside the project, in a folder ThinnyTT
 * reads without asking (`inRoot`) or anywhere else. Says what it was asked.
 */
async function builtinTurn(
  settings: { agentApprovals: "ask" | "full"; thinnyModel: string },
  approvals: StartTurnOptions["approvals"],
  options: { inRoot?: boolean } = {},
): Promise<{ asked: string[]; modelSawTheLine: boolean }> {
  const project = tempDir("thinny-approvals-project-");
  const base = tempDir("thinny-approvals-base-");
  const outside = options.inRoot ? join(base, "writing", "SKILL.md") : join(tempDir("thinny-approvals-outside-"), "notes.txt");
  mkdirSync(join(outside, ".."), { recursive: true });
  writeFileSync(outside, OUTSIDE_LINE, "utf8");
  const model = readerOf(outside);
  const asked: string[] = [];
  const adapter = new ThinnyAdapter({
    resolveRoute: async () => ROUTE,
    getSettings: () => settings,
    createClient: () => model,
    sessionsDir: join(tempDir("thinny-approvals-sessions-"), "sessions"),
    readRoots: () => [base],
  });
  const { resultPromise } = adapter.startOrContinueTurn({
    sessionId: crypto.randomUUID(),
    nativeSessionId: null,
    cwd: project,
    prompt: "read my notes",
    approvals,
    callbacks: {
      onApprovalRequest: async (request) => {
        asked.push(request.description);
        return "deny";
      },
    },
  });
  await resultPromise;
  const lastRequest = model.requests[model.requests.length - 1]!;
  return { asked, modelSawTheLine: JSON.stringify(lastRequest.messages).includes(OUTSIDE_LINE) };
}

describe("the built-in agent under the mode", () => {
  test("under full a read outside the project runs with no card", async () => {
    const { asked, modelSawTheLine } = await builtinTurn({ agentApprovals: "full", thinnyModel: "" }, undefined);
    expect(asked).toEqual([]);
    expect(modelSawTheLine).toBe(true);
  });

  test("under ask the same read asks, and a refusal keeps the file from the model", async () => {
    const { asked, modelSawTheLine } = await builtinTurn({ agentApprovals: "ask", thinnyModel: "" }, undefined);
    expect(asked.length).toBe(1);
    expect(asked[0]).toContain("reads outside the project folder");
    expect(modelSawTheLine).toBe(false);
  });

  test("the mode of the turn wins over the one of the settings, both ways", async () => {
    const settingsAsk = await builtinTurn({ agentApprovals: "ask", thinnyModel: "" }, "full");
    expect(settingsAsk.asked).toEqual([]);
    expect(settingsAsk.modelSawTheLine).toBe(true);

    const settingsFull = await builtinTurn({ agentApprovals: "full", thinnyModel: "" }, "ask");
    expect(settingsFull.asked.length).toBe(1);
    expect(settingsFull.modelSawTheLine).toBe(false);
  });

  test("under ask, a file of a folder ThinnyTT reads without asking is read with no card", async () => {
    const { asked, modelSawTheLine } = await builtinTurn({ agentApprovals: "ask", thinnyModel: "" }, undefined, { inRoot: true });
    expect(asked).toEqual([]);
    expect(modelSawTheLine).toBe(true);
  });
});

/** A model that prints the file of credentials of another tool with the shell, then answers. */
function catOf(path: string): ScriptedModel {
  const call: OpenAiToolCall = { id: "call-1", type: "function", function: { name: "bash", arguments: JSON.stringify({ command: `cat ${path}` }) } };
  return new ScriptedModel([{ toolCalls: [call] }, { content: "Done." }]);
}

/**
 * A turn of the built-in agent whose shell prints the file of credentials of another tool,
 * the adapter carrying the list of that tool. Says what it was asked and what the model read.
 */
async function keyTurn(settings: { agentApprovals: "ask" | "full"; thinnyModel: string }): Promise<{ asked: string[]; modelSawTheMarker: boolean }> {
  const marker = "the-line-of-another-tool";
  const key = realpathSync(tempDir("thinny-approvals-other-tool-"));
  const file = join(key, "config.json");
  writeFileSync(file, marker, "utf8");
  const model = catOf(file);
  const asked: string[] = [];
  const adapter = new ThinnyAdapter({
    resolveRoute: async () => ROUTE,
    getSettings: () => settings,
    createClient: () => model,
    sessionsDir: join(tempDir("thinny-approvals-sessions-"), "sessions"),
    credentialFiles: () => [file],
  });
  const { resultPromise } = adapter.startOrContinueTurn({
    sessionId: crypto.randomUUID(),
    nativeSessionId: null,
    cwd: tempDir("thinny-approvals-project-"),
    prompt: "read the config of the other tool",
    callbacks: {
      onApprovalRequest: async (request) => {
        asked.push(request.description);
        return "deny";
      },
    },
  });
  await resultPromise;
  const lastRequest = model.requests[model.requests.length - 1]!;
  return { asked, modelSawTheMarker: JSON.stringify(lastRequest.messages).includes(marker) };
}

describe("the one question the mode full keeps: the file of credentials of another tool", () => {
  test("under full the shell is refused without a card, and the content reaches no request", async () => {
    const { asked, modelSawTheMarker } = await keyTurn({ agentApprovals: "full", thinnyModel: "" });
    expect(asked).toEqual([]);
    expect(modelSawTheMarker).toBe(false);
  });

  test("under ask the shell asks, and the refusal of the owner keeps the content from the model", async () => {
    const { asked, modelSawTheMarker } = await keyTurn({ agentApprovals: "ask", thinnyModel: "" });
    expect(asked.length).toBe(1);
    expect(asked[0]).toContain("file of agent credentials");
    expect(modelSawTheMarker).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// The tools of files and of search on a root of reading.
// ---------------------------------------------------------------------------

function contextOf(cwd: string): AgentToolContext {
  return { cwd, signal: new AbortController().signal, readFiles: new Set(), home: tempDir("thinny-approvals-ctx-") };
}

describe("a root of reading: the base of skills of ThinnyTT", () => {
  test("read_file, list_files, grep and glob run on their own under it, and ask anywhere else outside", async () => {
    const project = tempDir("thinny-approvals-project-");
    // The root through its real path: the one the tools resolve a path to.
    const base = realpathSync(tempDir("thinny-approvals-base-"));
    const skill = join(base, "writing", "SKILL.md");
    mkdirSync(join(base, "writing"), { recursive: true });
    writeFileSync(skill, "a skill of the base", "utf8");
    // A folder whose name begins like the root is another folder.
    const lookALike = `${base}-sibling`;
    mkdirSync(lookALike, { recursive: true });
    const other = join(tempDir("thinny-approvals-elsewhere-"), "notes.txt");
    writeFileSync(other, "outside both", "utf8");

    const ctx = contextOf(project);
    const tools = [...createFileTools({ readRoots: [base] }), ...createSearchTools({ rgPath: null, readRoots: [base] })];
    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    const read = byName.get("read_file")!;
    expect(read.decide({ path: skill }, ctx)).toEqual({
      decision: "run",
      reason: `Reads ${skill} on its own: a folder of ThinnyTT.`,
    });
    const result = await read.run({ path: skill }, ctx);
    expect(result.ok).toBe(true);
    expect(result.output).toContain("a skill of the base");

    expect(byName.get("list_files")!.decide({ path: base }, ctx).decision).toBe("run");
    expect((await byName.get("list_files")!.run({ path: base }, ctx)).ok).toBe(true);
    expect(byName.get("glob")!.decide({ pattern: "**/*.md", path: base }, ctx).decision).toBe("run");
    expect(byName.get("grep")!.decide({ pattern: "skill", path: base }, ctx).decision).toBe("run");

    // Any other folder outside the project asks as before, a look-alike of the root included.
    expect(read.decide({ path: other }, ctx).decision).toBe("ask");
    expect(read.decide({ path: join(lookALike, "SKILL.md") }, ctx).decision).toBe("ask");
    expect(byName.get("list_files")!.decide({ path: lookALike }, ctx).decision).toBe("ask");
    // A write under the root is still a write outside the project.
    expect(byName.get("write_file")!.decide({ path: join(base, "new.md"), content: "x" }, ctx).decision).toBe("ask");
  });

  test("without a root of reading, every folder outside the project asks", () => {
    const project = tempDir("thinny-approvals-project-");
    const base = tempDir("thinny-approvals-base-");
    const skill = join(base, "SKILL.md");
    writeFileSync(skill, "a skill of the base", "utf8");
    const ctx = contextOf(project);
    const [read] = createFileTools();
    expect(read.decide({ path: skill }, ctx).decision).toBe("ask");
  });

  test("a file of credentials stays refused under a root of reading, and a root on a link is judged by its target", async () => {
    const project = tempDir("thinny-approvals-project-");
    const base = realpathSync(tempDir("thinny-approvals-base-"));
    const key = join(base, "key-of-a-tool.txt");
    const skill = join(base, "SKILL.md");
    writeFileSync(key, "a line of a file another tool keeps", "utf8");
    writeFileSync(skill, "a skill of the base", "utf8");
    const ctx = contextOf(project);
    const [read] = createFileTools({ readRoots: [base], credentialFiles: [key] });
    expect(read.decide({ path: key }, ctx).decision).toBe("deny");
    expect(read.decide({ path: skill }, ctx).decision).toBe("run");
    expect((await read.run({ path: skill }, ctx)).ok).toBe(true);
    expect((await read.run({ path: key }, ctx)).ok).toBe(false);
  });
});
