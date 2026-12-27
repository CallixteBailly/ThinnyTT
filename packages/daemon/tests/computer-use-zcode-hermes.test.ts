import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentCapabilities, type AgentType } from "@thinnytt/shared";
import { HermesAdapter } from "../src/adapters/hermes";
import type { AgentAdapter, DiscoveredSession, McpServerSpec, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ZCodeAdapter } from "../src/adapters/zcode";
import { COMPUTER_USE_NOTE, buildComputerUseBrief } from "../src/computer-use-brief";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { withoutSpecialist, withoutSpecialistNotes } from "./support/brief";

/** The server of Computer Use, as the daemon hands it to a turn. */
const MCP_SERVER: McpServerSpec = {
  name: "thinnytt",
  command: "/opt/ThinnyTT.app/Contents/Resources/thinny-daemon",
  args: ["computer-use-mcp", "--socket", "/tmp/computer-use.sock"],
};

/** Another server, as a helper of ArtCraft rides with a turn. */
const OTHER_SERVER: McpServerSpec = { name: "helper", command: "/opt/helpers/craft", args: ["serve"] };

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

/** One request a program that stood in recorded, or its arguments at its start. */
interface Recorded {
  method: string;
  params: string[] | Record<string, unknown> | null;
}

/** What a bridge says of the server of the tests, in the spelling the package `acp` validates: `env` is a list of pairs. */
const SERVER_WITH_ENV = { name: "thinnytt", command: MCP_SERVER.command, args: MCP_SERVER.args, env: [] };

interface StandIn {
  script: string;
  /** The requests the bridge that stood in received, one JSON line each. */
  recording: string;
  /** Where the command line of Hermes writes its arguments. */
  seen: string;
}

/**
 * A program that stands in for an agent. As a bridge (no argument for ZCode, `acp` for Hermes)
 * it speaks ACP: it answers the methods a turn sends and records what it receives into a file,
 * one JSON line per request. A dead bridge ends at once, a silent one never answers. On a command
 * line it answers and ends: `-p` for ZCode prints a line of result, `chat` for Hermes writes its
 * arguments into a second file.
 */
function writeStandIn(options: { bridge: "answers" | "dead" | "silent"; agent: "zcode" | "hermes" }): StandIn {
  const folder = tempDir("thinny-cu-standin-");
  const recording = join(folder, "requests.jsonl");
  const seen = join(folder, "seen.json");
  const script = join(folder, "stand-in.ts");
  const code = `#!${process.execPath}
import { appendFileSync, writeFileSync } from "node:fs";

const RECORDING = ${JSON.stringify(recording)};
const SEEN = ${JSON.stringify(seen)};
const BRIDGE = ${JSON.stringify(options.bridge)};
const AGENT = ${JSON.stringify(options.agent)};
const args = process.argv.slice(2);

function send(payload) {
  process.stdout.write(JSON.stringify(payload) + "\\n");
}

function note(method, params) {
  appendFileSync(RECORDING, JSON.stringify({ method, params: params ?? null }) + "\\n");
}

note("argv", args);

// The command line of ZCode: a line of answer, and the end.
if (args.includes("-p")) {
  process.stdout.write(JSON.stringify({ type: "result", result: "done" }) + "\\n");
  process.exit(0);
}
// The command line of Hermes: what it was told, and the end.
if (AGENT === "hermes" && args[0] !== "acp") {
  writeFileSync(SEEN, JSON.stringify({ args }));
  process.exit(0);
}

if (BRIDGE === "dead") process.exit(1);
if (BRIDGE === "silent") {
  process.stdin.on("data", () => {});
  process.stdin.on("end", () => process.exit(0));
} else {
  const decoder = new TextDecoder();
  let buffer = "";
  process.stdin.on("data", (chunk) => {
    buffer += typeof chunk === "string" ? chunk : decoder.decode(chunk);
    let nl = buffer.indexOf("\\n");
    while (nl !== -1) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (line) handle(line);
      nl = buffer.indexOf("\\n");
    }
  });
  process.stdin.on("end", () => process.exit(0));
}

function handle(line) {
  const message = JSON.parse(line);
  note(message.method, message.params);
  const reply = (result) => send({ jsonrpc: "2.0", id: message.id, result });
  if (message.method === "initialize") {
    reply({ protocolVersion: 1, agentInfo: { name: "stand-in", version: "1.0.0" } });
  } else if (message.method === "session/new") {
    reply({ sessionId: "sess_7" });
  } else if (message.method === "session/load") {
    reply({ sessionId: message.params.sessionId });
  } else if (message.method === "session/setMode") {
    reply({});
  } else if (message.method === "session/prompt") {
    const sessionId = message.params.sessionId;
    send({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: {
      sessionUpdate: "agent_message_chunk", content: { type: "text", text: "done" },
    } } });
    reply({ stopReason: "end_turn" });
  }
}
`;
  writeFileSync(script, code, "utf8");
  chmodSync(script, 0o755);
  return { script, recording, seen };
}

/** Reads what a stand-in recorded, in order. */
function requestsOf(recording: string): Recorded[] {
  if (!existsSync(recording)) return [];
  return readFileSync(recording, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as Recorded);
}

/** The first request of a method a stand-in got. */
function requestOf(recording: string, method: string): Recorded | undefined {
  return requestsOf(recording).find((request) => request.method === method);
}

/** The params of a request as an object: those of a request of session. */
function paramsOf(request: Recorded | undefined): Record<string, unknown> | undefined {
  return request && request.params !== null && !Array.isArray(request.params) ? request.params : undefined;
}

/** What the command line of the Hermes that stood in wrote. */
function seenBy(seen: string): { args: string[] } | null {
  return existsSync(seen) ? (JSON.parse(readFileSync(seen, "utf8")) as { args: string[] }) : null;
}

/** A turn, as the orchestrator hands it to an adapter. */
function order(cwd: string, mcpServers?: readonly McpServerSpec[], nativeSessionId: string | null = null): StartTurnOptions {
  return { sessionId: "s-local", nativeSessionId, cwd, prompt: "do it", callbacks: {}, mcpServers };
}

/** Runs a turn and returns its result with what it said in the transcript besides the answer. */
async function runTurn(
  adapter: AgentAdapter,
  opts: StartTurnOptions,
): Promise<{ result: TurnResult; said: string[] }> {
  const said: string[] = [];
  const result = await adapter.startOrContinueTurn({ ...opts, callbacks: { onMessage: (message) => said.push(message.content) } }).resultPromise;
  return { result, said };
}

/** The sentence that says a turn left a bridge for the command line. */
const FALLBACK_MARK = "falling back to CLI";

/** The sentence that says a turn goes on without the tools of the screen. */
const WITHOUT_COMPUTER_USE = "goes without Computer Use";

/** The adapter of ZCode driven through a stand-in, and nothing real. */
function zcodeThrough(script: string): ZCodeAdapter {
  return new ZCodeAdapter({
    getAcpServerBin: () => script,
    getNodeBinary: () => process.execPath,
    getZCodeScript: () => script,
    home: tempDir("thinny-cu-home-"),
  });
}

describe("the adapter of ZCode hands the MCP servers of a turn to its bridge", () => {
  test("declares that it takes the servers of a turn", () => {
    const adapter = new ZCodeAdapter({ getNodeBinary: () => "node", getZCodeScript: () => "zcode" });
    expect(adapter.capabilities.mcpServers).toBe(true);
    // The command line of ZCode names no tool it refuses: only its bridge would, and by exact name.
    expect(adapter.capabilities.deniedTools).toBe(false);
  });

  test("writes the servers in session/new of a session the turn creates", async () => {
    const standIn = writeStandIn({ bridge: "answers", agent: "zcode" });
    const cwd = tempDir("thinny-cu-cwd-");
    const { result } = await runTurn(zcodeThrough(standIn.script), order(cwd, [MCP_SERVER, OTHER_SERVER]));
    expect(result.ok).toBe(true);
    expect(paramsOf(requestOf(standIn.recording, "session/new"))?.mcpServers).toEqual([
      { name: "thinnytt", command: MCP_SERVER.command, args: MCP_SERVER.args },
      { name: "helper", command: OTHER_SERVER.command, args: OTHER_SERVER.args },
    ]);
    expect(paramsOf(requestOf(standIn.recording, "session/new"))?.cwd).toBe(cwd);
  });

  test("writes them in session/load of a session the turn continues", async () => {
    const standIn = writeStandIn({ bridge: "answers", agent: "zcode" });
    const { result } = await runTurn(zcodeThrough(standIn.script), order(tempDir("thinny-cu-cwd-"), [MCP_SERVER], "sess_old_1"));
    expect(result.ok).toBe(true);
    const loaded = requestOf(standIn.recording, "session/load");
    expect(paramsOf(loaded)?.sessionId).toBe("sess_old_1");
    expect(paramsOf(loaded)?.mcpServers).toEqual([{ name: "thinnytt", command: MCP_SERVER.command, args: MCP_SERVER.args }]);
  });

  test("a turn without servers sends an empty list, and its order goes as before", async () => {
    const standIn = writeStandIn({ bridge: "answers", agent: "zcode" });
    const { result } = await runTurn(zcodeThrough(standIn.script), order(tempDir("thinny-cu-cwd-")));
    expect(result.ok).toBe(true);
    expect(paramsOf(requestOf(standIn.recording, "session/new"))?.mcpServers).toEqual([]);
    expect(paramsOf(requestOf(standIn.recording, "session/prompt"))?.prompt).toEqual([{ type: "text", text: "do it" }]);
  });

  test("a turn that falls back to the command line says the servers were not handed over", async () => {
    const standIn = writeStandIn({ bridge: "dead", agent: "zcode" });
    const { result, said } = await runTurn(zcodeThrough(standIn.script), order(tempDir("thinny-cu-cwd-"), [MCP_SERVER]));
    expect(result.ok).toBe(true);
    const notes = said.filter((content) => content.includes(FALLBACK_MARK));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain(WITHOUT_COMPUTER_USE);
  });

  test("a turn without servers that falls back says nothing of Computer Use", async () => {
    const standIn = writeStandIn({ bridge: "dead", agent: "zcode" });
    const { said } = await runTurn(zcodeThrough(standIn.script), order(tempDir("thinny-cu-cwd-")));
    const notes = said.filter((content) => content.includes(FALLBACK_MARK));
    expect(notes).toHaveLength(1);
    expect(notes[0]).not.toContain("Computer Use");
  });
});

/** The adapter of Hermes, on the command line by default, as the daemon builds it. */
function hermesThrough(script: string): HermesAdapter {
  return new HermesAdapter({ getBinary: () => script, home: tempDir("thinny-cu-home-") });
}

describe("the adapter of Hermes hands the MCP servers of a turn to its bridge", () => {
  test("declares that it takes the servers of a turn", () => {
    const adapter = new HermesAdapter({ getBinary: () => "hermes" });
    expect(adapter.capabilities.mcpServers).toBe(true);
    // Nothing keeps a tool from Hermes: no list of refused tools rides with a turn.
    expect(adapter.capabilities.deniedTools).toBe(false);
  });

  test("a turn that carries servers goes through its bridge, which gets them in session/new", async () => {
    const standIn = writeStandIn({ bridge: "answers", agent: "hermes" });
    const cwd = tempDir("thinny-cu-cwd-");
    const { result } = await runTurn(hermesThrough(standIn.script), order(cwd, [MCP_SERVER]));
    expect(result.ok).toBe(true);
    expect(requestOf(standIn.recording, "argv")?.params).toEqual(["acp"]);
    expect(paramsOf(requestOf(standIn.recording, "session/new"))?.mcpServers).toEqual([SERVER_WITH_ENV]);
    expect(paramsOf(requestOf(standIn.recording, "session/new"))?.cwd).toBe(cwd);
    // The command line never ran.
    expect(seenBy(standIn.seen)).toBe(null);
  });

  test("writes them in session/load of a session the turn continues", async () => {
    const standIn = writeStandIn({ bridge: "answers", agent: "hermes" });
    const { result } = await runTurn(hermesThrough(standIn.script), order(tempDir("thinny-cu-cwd-"), [MCP_SERVER], "sess_old_2"));
    expect(result.ok).toBe(true);
    const loaded = requestOf(standIn.recording, "session/load");
    expect(paramsOf(loaded)?.sessionId).toBe("sess_old_2");
    expect(paramsOf(loaded)?.mcpServers).toEqual([SERVER_WITH_ENV]);
  });

  test("a turn without servers stays on its command line, as before", async () => {
    const standIn = writeStandIn({ bridge: "answers", agent: "hermes" });
    const cwd = tempDir("thinny-cu-cwd-");
    const { result } = await runTurn(hermesThrough(standIn.script), order(cwd));
    expect(result.ok).toBe(true);
    expect(requestOf(standIn.recording, "session/new")).toBeUndefined();
    expect(seenBy(standIn.seen)?.args).toEqual(["chat", "-q", "do it", "--oneshot", "--format", "stream-json", "--in", cwd]);
  });

  test("a bridge that cannot open hands the turn to its command line, and says the agent goes without Computer Use", async () => {
    const standIn = writeStandIn({ bridge: "dead", agent: "hermes" });
    const cwd = tempDir("thinny-cu-cwd-");
    const { result, said } = await runTurn(hermesThrough(standIn.script), order(cwd, [MCP_SERVER]));
    expect(result.ok).toBe(true);
    expect(seenBy(standIn.seen)?.args).toEqual(["chat", "-q", "do it", "--oneshot", "--format", "stream-json", "--in", cwd]);
    const notes = said.filter((content) => content.includes(FALLBACK_MARK));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain(WITHOUT_COMPUTER_USE);
  });

  test("a turn stopped while its bridge is opening ends cancelled, and the command line never runs", async () => {
    const standIn = writeStandIn({ bridge: "silent", agent: "hermes" });
    const adapter = hermesThrough(standIn.script);
    const turn = adapter.startOrContinueTurn(order(tempDir("thinny-cu-cwd-"), [MCP_SERVER]));
    await turn.handle.cancel();
    const result = await turn.resultPromise;
    expect(result.cancelled).toBe(true);
    expect(seenBy(standIn.seen)).toBe(null);
  });

  test("the variant that always runs on its bridge keeps the error of a bridge that cannot open, and runs nothing twice", async () => {
    const standIn = writeStandIn({ bridge: "dead", agent: "hermes" });
    const adapter = new HermesAdapter({ getBinary: () => standIn.script, useAcp: true, home: tempDir("thinny-cu-home-") });
    const { result, said } = await runTurn(adapter, order(tempDir("thinny-cu-cwd-"), [MCP_SERVER]));
    expect(result.ok).toBe(false);
    expect(seenBy(standIn.seen)).toBe(null);
    expect(said.some((content) => content.includes(FALLBACK_MARK))).toBe(false);
  });
});

describe("the brief of Computer Use", () => {
  test("tells an agent that keeps the tools of a server waiting to search them first", () => {
    // Hermes keeps the tools of an MCP server until its model asks for them: without the line, a turn
    // that calls one by its name is refused and the order ends without the screen.
    const lines = buildComputerUseBrief("do it").split("\n");
    expect(lines).toContain("- If these tools are not in your list, search your tools for `computer_` first: some agents keep the tools");
    expect(lines).toContain("  of an MCP server until they are asked for.");
  });

  test("tells a scheduled task that the browser MCP servers are refused only where they truly are", () => {
    const refused = buildComputerUseBrief("do it", { scheduled: true }).split("\n");
    const kept = buildComputerUseBrief("do it", { scheduled: true, browserDenied: false }).split("\n");
    // An agent whose tools ThinnyTT cannot take away is told to leave them, not that they are gone.
    expect(refused).toContain("Browser MCP servers (chrome-devtools, Playwright, Puppeteer) are not");
    expect(kept).toContain("Do not use browser MCP servers (chrome-devtools, Playwright, Puppeteer), even where your list");
    const refusedSentence = "Browser MCP servers (chrome-devtools, Playwright, Puppeteer) are not\navailable to you.";
    const keptSentence = "Do not use browser MCP servers (chrome-devtools, Playwright, Puppeteer), even where your list\nshows them: they would open a Chrome without the user's sessions.";
    expect(refused.join("\n").replace(refusedSentence, "<servers>")).toBe(kept.join("\n").replace(keptSentence, "<servers>"));
  });
});

/** An adapter that records the options of each turn and answers at once. */
class RecordingAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities;
  public readonly opts: StartTurnOptions[] = [];

  constructor(agentType: AgentType, mcpServers: boolean) {
    this.agentType = agentType;
    this.capabilities = { ...DEFAULT_CAPABILITIES, discovery: true, mcpServers, unattended: true };
  }

  public async detect() {
    return { agentType: this.agentType, installed: true, binaryPath: `/mock/${this.agentType}`, acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions(): Promise<DiscoveredSession[]> {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    // The block of the specialist the order goes to is set aside: these tests read the memo of Computer Use.
    this.opts.push({ ...opts, prompt: withoutSpecialist(opts.prompt) });
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({ ok: true, nativeSessionId: `native-${this.opts.length}`, outputText: "done", summary: "done" }),
    };
  }
}

describe("the orchestrator gives Computer Use to any agent whose adapter takes servers", () => {
  let dir = "";
  let orchestrator: ThinnyOrchestrator | null = null;
  afterEach(async () => {
    if (orchestrator) await orchestrator.shutdown();
    orchestrator = null;
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = "";
  });

  const build = async () => {
    dir = mkdtempSync(join(tmpdir(), "thinny-cu-any-"));
    const db = new ThinnyDatabase(join(dir, "daemon.sqlite"));
    db.saveSettingsPatch({ defaultAgent: "thinny" });
    const zcode = new RecordingAdapter("zcode", true);
    const hermes = new RecordingAdapter("hermes", true);
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: {
        zcode,
        hermes,
        claude: new RecordingAdapter("claude", true),
        thinny: new RecordingAdapter("thinny", true),
        acp: new RecordingAdapter("acp", true),
        codex: new RecordingAdapter("codex", false),
      },
    });
    await orchestrator.init();
    orchestrator.attachComputerUseMcp(MCP_SERVER);
    const project = join(dir, "project");
    mkdirSync(project);
    return { db, zcode, hermes, orch: orchestrator, project };
  };

  const systemNotes = (db: ThinnyDatabase, sessionId: string): string[] =>
    withoutSpecialistNotes(db.listMessages(sessionId))
      .filter((message) => message.role === "system")
      .map((message) => message.content);

  test("a session of ZCode gets the server, the brief and the note", async () => {
    const { db, zcode, orch, project } = await build();
    const session = await orch.createSession({ cwd: project, prompt: "read the screen", agentType: "zcode" });
    await session.turnPromise;
    expect(zcode.opts[0]?.mcpServers).toEqual([MCP_SERVER]);
    expect(zcode.opts[0]?.prompt).toBe(buildComputerUseBrief("read the screen"));
    expect(systemNotes(db, session.session.id)).toContain(COMPUTER_USE_NOTE);
  });

  test("a session of Hermes gets them the same way", async () => {
    const { db, hermes, orch, project } = await build();
    const session = await orch.createSession({ cwd: project, prompt: "read the screen", agentType: "hermes" });
    await session.turnPromise;
    expect(hermes.opts[0]?.mcpServers).toEqual([MCP_SERVER]);
    expect(hermes.opts[0]?.prompt).toBe(buildComputerUseBrief("read the screen"));
    expect(systemNotes(db, session.session.id)).toContain(COMPUTER_USE_NOTE);
  });

  test("a scheduled task of an agent whose tools stay is told to leave the browser servers, and none is refused", async () => {
    const { zcode, orch, project } = await build();
    const task = orch.schedules.create({
      prompt: "Résume mes mails dans Outlook",
      agentType: "zcode",
      cwd: project,
      timing: { kind: "once", at: "2099-01-01T08:00:00Z" },
    });
    await orch.schedules.runNow(task.id);
    expect(zcode.opts.at(-1)?.deniedTools).toBeUndefined();
    expect(zcode.opts.at(-1)?.mcpServers).toEqual([MCP_SERVER]);
    expect(zcode.opts.at(-1)?.prompt).toContain("Do not use browser MCP servers");
    expect(zcode.opts.at(-1)?.prompt).not.toContain("Puppeteer) are not");
  });
});
