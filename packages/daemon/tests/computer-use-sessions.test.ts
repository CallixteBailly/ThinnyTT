import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentCapabilities, type AgentType, type ComputerUseActionRequest, type ComputerUseBatchRequest } from "@thinnytt/shared";
import { buildClaudeArgs, ClaudeAdapter } from "../src/adapters/claude";
import type { AgentAdapter, DiscoveredSession, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { COMPUTER_USE_NOTE, buildComputerUseBrief } from "../src/computer-use-brief";
import { handleMcpMessage, socketArg, type ComputerUseSocketCall } from "../src/computer-use-mcp";
import {
  ComputerUseSocketServer,
  computerUseMcpCommand,
  computerUseSocketPath,
  requestComputerUse,
  runComputerUseIpcRequest,
  type ComputerUseExecutor,
} from "../src/computer-use-ipc";
import {
  computerBatchFromTool,
  computerRequestFromTool,
  computerUseActionRequest,
  computerUseToolSchemas,
} from "../src/computer-use-tools";
import { getDefaultDbPath, ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator, workspacePathOf } from "../src/orchestrator";
import { createDaemonServer } from "../src/server";
import { CLOSING_NOTE, ROUTINE_NOTE, withClosingNote } from "../src/task-recap";
import { withoutSpecialist, withoutSpecialistNotes } from "./support/brief";
import { makeTtsEngine } from "./support/ttsEngine";

const MCP_SERVER = {
  name: "thinnytt",
  command: "/opt/ThinnyTT.app/Contents/Resources/thinny-daemon",
  args: ["computer-use-mcp", "--socket", "/tmp/computer-use.sock"],
};

/** The browser MCP servers a scheduled task is denied, as the command line of Claude names them. */
const DENIED_BROWSER_TOOLS = [
  "mcp__chrome-devtools",
  "mcp__playwright",
  "mcp__puppeteer",
  "mcp__browserbase",
  "mcp__browser-use",
];

/** The service of the daemon, replaced: it writes down what it is asked and answers what it is told. */
function fakeService() {
  const actions: ComputerUseActionRequest[] = [];
  const batches: ComputerUseBatchRequest[] = [];
  const service: ComputerUseExecutor = {
    async executeAction(req) {
      actions.push(req);
      return req.action === "status"
        ? { ok: false, action: req.action, error: "Computer Use is disabled" }
        : { ok: true, action: req.action, data: { apps: ["Finder"] } };
    },
    async executeBatch(req) {
      batches.push(req);
      return { ok: true, batchId: "batch-1", completed: req.steps.length, total: req.steps.length, durationMs: 2, results: [] };
    },
  };
  return { service, actions, batches };
}

describe("Computer Use tools shared by the assistant and the agents", () => {
  test("lists fifteen tools whose names map to the actions they stand for", () => {
    const tools = computerUseToolSchemas();
    expect(tools).toHaveLength(15);
    expect(new Set(tools.map((tool) => tool.name)).size).toBe(15);
    for (const tool of tools) {
      expect(tool.input_schema.type).toBe("object");
      expect(tool.description.length).toBeGreaterThan(10);
      // A tool that stands for an action gives it back; the batch is handled apart.
      if (tool.name !== "computer_batch") {
        expect(computerRequestFromTool(tool.name, {})?.action).toBeDefined();
      }
    }
    expect(computerRequestFromTool("computer_status", {})?.action).toBe("status");
    // The agent is told that a screenshot gives a file to look at.
    expect(tools.find((tool) => tool.name === "computer_screenshot")?.description).toContain("read that file as an image");
  });

  test("turns unchecked arguments into a request the service accepts, or nothing", () => {
    expect(
      computerUseActionRequest({ action: "ax_tree", app: "Outlook", pid: "12", maxDepth: 3.5, x: Number.NaN, junk: 1 }),
    ).toEqual({ action: "ax_tree", app: "Outlook", maxDepth: 3.5, button: "left", clear: false, pressEnter: false });
    // A step of a batch may name the tool instead of the action.
    expect(computerUseActionRequest({ action: "computer_open_url", url: "https://example.com" })).toMatchObject({
      action: "open_url",
      url: "https://example.com",
    });
    expect(computerUseActionRequest({ action: "computer_click", button: "right" })?.button).toBe("right");
    // Asking macOS for its permissions opens system dialogs: not a tool call.
    expect(computerUseActionRequest({ action: "request_permissions" })).toBeNull();
    expect(computerUseActionRequest({ action: "format_disk" })).toBeNull();
    expect(computerUseActionRequest("click")).toBeNull();
    expect(computerUseActionRequest(null)).toBeNull();
    expect(computerRequestFromTool("web_search", { query: "x" })).toBeNull();
  });

  test("keeps only the valid steps of a batch", () => {
    // A bare word is not a step; an action the service does not know is not one either.
    expect(
      computerBatchFromTool({
        steps: [{ action: "open_url", url: "https://example.com" }, { action: "nope" }, "wait", { action: "wait", delayMs: 200 }],
        stopOnError: false,
        defaultDelayMs: "30",
      }),
    ).toEqual({
      steps: [
        { action: "open_url", url: "https://example.com", button: "left", clear: false, pressEnter: false },
        { action: "wait", delayMs: 200, button: "left", clear: false, pressEnter: false },
      ],
      // What was left out is said, with why.
      dropped: ['a step with an unknown action "nope"', "a step that is not an object"],
      stopOnError: false,
      defaultDelayMs: undefined,
    });
    // A wait is a step of a batch, not a tool.
    expect(computerBatchFromTool({ steps: [{ action: "request_permissions" }] })).toEqual({
      steps: [],
      dropped: ['a step with an unknown action "request_permissions"'],
      stopOnError: true,
      defaultDelayMs: undefined,
    });
    expect(computerBatchFromTool("steps")).toEqual({ steps: [], dropped: [], stopOnError: true, defaultDelayMs: undefined });
  });
});

describe("Computer Use socket of the daemon", () => {
  let dir = "";
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = "";
  });

  /** One connection, one raw line written, the first line of the answer. */
  const askRaw = (path: string, line: string): Promise<string> =>
    new Promise((resolvePromise, reject) => {
      let text = "";
      Bun.connect({
        unix: path,
        socket: {
          data(socket, chunk) {
            text += typeof chunk === "string" ? chunk : chunk.toString("utf8");
            const newline = text.indexOf("\n");
            if (newline !== -1) {
              // Settled before the end: closing raises the close event at once.
              resolvePromise(text.slice(0, newline));
              socket.end();
            }
          },
          close: () => reject(new Error("The daemon closed the connection without answering")),
          error: (_socket, error) => reject(error),
        },
      }).then(
        (socket) => socket.write(`${line}\n`),
        (error: Error) => reject(error),
      );
    });

  test("sits next to the database, with its own for a daemon of a test", () => {
    expect(computerUseSocketPath("/Users/me/.thinnytt/thinnytt.sqlite")).toBe("/Users/me/.thinnytt/computer-use.sock");
    expect(computerUseSocketPath("relative.sqlite")).toBe(computerUseSocketPath(join(process.cwd(), "relative.sqlite")));
    // Without a file, each daemon gets a folder of its own under the temporary folder.
    const memorySocket = computerUseSocketPath(":memory:");
    expect(memorySocket).toMatch(/^\/.*\/thinnytt-\d+-[0-9a-f]{8}\/computer-use\.sock$/);
    expect(computerUseSocketPath("")).not.toBe(memorySocket);
    expect(memorySocket.length).toBeLessThan(104);
    // The workspace follows the same rule.
    expect(workspacePathOf("/Users/me/.thinnytt/thinnytt.sqlite")).toBe("/Users/me/.thinnytt/workspace");
  });

  test("runs one request: an action, a batch, or a refusal", async () => {
    const { service, actions, batches } = fakeService();
    expect(await runComputerUseIpcRequest({ action: { action: "list_apps", junk: "x" } }, service)).toEqual({
      ok: true,
      result: { apps: ["Finder"] },
    });
    expect(actions[0]).toMatchObject({ action: "list_apps" });
    expect(actions[0]).not.toHaveProperty("junk");

    expect(
      await runComputerUseIpcRequest(
        { batch: { steps: [{ action: "open_url", url: "https://example.com" }, { action: "nope" }], stopOnError: false } },
        service,
      ),
    ).toMatchObject({ ok: true, result: { batchId: "batch-1", completed: 1, total: 1 } });
    expect(batches[0]?.steps).toHaveLength(1);
    expect(batches[0]?.stopOnError).toBe(false);

    expect(await runComputerUseIpcRequest({ action: { action: "status" } }, service)).toEqual({
      ok: false,
      error: "Computer Use is disabled",
      result: undefined,
    });
    expect(await runComputerUseIpcRequest({ action: { action: "request_permissions" } }, service)).toEqual({
      ok: false,
      error: "Unsupported Computer Use action",
    });
    expect(await runComputerUseIpcRequest({ batch: "steps" }, service)).toEqual({ ok: false, error: "Malformed Computer Use batch" });
    expect(await runComputerUseIpcRequest(null, service)).toEqual({ ok: false, error: "Malformed Computer Use request" });
    expect(actions).toHaveLength(2);
  });

  test("answers over the local socket, for the user only", async () => {
    dir = mkdtempSync(join(tmpdir(), "thinny-cu-"));
    const path = computerUseSocketPath(join(dir, "daemon.sqlite"));
    const { service, actions } = fakeService();
    const server = new ComputerUseSocketServer({ path, service });
    await server.start();
    expect(statSync(path).isSocket()).toBe(true);
    expect(statSync(path).mode & 0o777).toBe(0o600);

    const reply = await requestComputerUse({ path, action: { action: "list_apps" }, timeoutMs: 5000 });
    expect(reply).toMatchObject({ ok: true, result: { apps: ["Finder"] } });
    expect(typeof reply.id).toBe("number");

    // Two requests on one connection, written in one go: two answers, each with its own id.
    const lines = await new Promise<string[]>((resolvePromise, reject) => {
      let text = "";
      Bun.connect({
        unix: path,
        socket: {
          data(socket, chunk) {
            text += typeof chunk === "string" ? chunk : chunk.toString("utf8");
            if (text.split("\n").filter(Boolean).length === 2) {
              // Settled before the end: closing raises the close event at once.
              resolvePromise(text.split("\n").filter(Boolean));
              socket.end();
            }
          },
          close: () => reject(new Error("closed early")),
          error: (_socket, error) => reject(error),
        },
      }).then(
        (socket) => socket.write('{"id":11,"action":{"action":"key","combo":"cmd+c"}}\n{"id":"twelve","batch":{"steps":[]}}\n'),
        (error: Error) => reject(error),
      );
    });
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]!)).toMatchObject({ id: 11, ok: true, result: { apps: ["Finder"] } });
    expect(actions.at(-1)).toMatchObject({ action: "key", combo: "cmd+c" });
    expect(JSON.parse(lines[1]!)).toMatchObject({ id: "twelve", ok: true, result: { batchId: "batch-1" } });

    // An unreadable line gets an answer too, with no id to echo.
    expect(JSON.parse(await askRaw(path, "not json"))).toEqual({ id: null, ok: false, error: "Malformed Computer Use request" });
    expect(JSON.parse(await askRaw(path, '{"id":5,"action":{"action":"reboot"}}'))).toEqual({
      id: 5,
      ok: false,
      error: "Unsupported Computer Use action",
    });

    // A second daemon does not take the socket of a live one.
    await expect(new ComputerUseSocketServer({ path, service }).start()).rejects.toThrow("already in use");
    expect(statSync(path).isSocket()).toBe(true);

    server.stop();
    expect(existsSync(path)).toBe(false);
  });

  test("replaces the socket file a dead daemon left behind, and nothing else", async () => {
    dir = mkdtempSync(join(tmpdir(), "thinny-cu-"));
    const path = join(dir, "computer-use.sock");
    // A process that listens, then dies without unlinking its socket.
    Bun.spawnSync([process.execPath, "-e", `Bun.listen({ unix: ${JSON.stringify(path)}, socket: { data() {} } }); setTimeout(() => process.exit(0), 200);`], {
      stdout: "ignore",
      stderr: "ignore",
    });
    expect(existsSync(path)).toBe(true);
    const { service } = fakeService();
    const server = new ComputerUseSocketServer({ path, service });
    await server.start();
    expect(await requestComputerUse({ path, action: { action: "list_apps" }, timeoutMs: 5000 })).toMatchObject({ ok: true });
    server.stop();

    const other = join(dir, "impostor.sock");
    writeFileSync(other, "x");
    await expect(new ComputerUseSocketServer({ path: other, service }).start()).rejects.toThrow("Something other than a socket");
    expect(existsSync(other)).toBe(true);
  });

  test("takes its folder away with it when it had to create it", async () => {
    const path = computerUseSocketPath(":memory:");
    const { service } = fakeService();
    const server = new ComputerUseSocketServer({ path, service });
    await server.start();
    expect(existsSync(path)).toBe(true);
    server.stop();
    expect(existsSync(dirname(path))).toBe(false);
  });

  test("says when the daemon cannot be reached", async () => {
    await expect(
      requestComputerUse({ path: join(tmpdir(), "thinnytt-no-such-socket", "computer-use.sock"), action: { action: "status" }, timeoutMs: 5000 }),
    ).rejects.toThrow("Cannot reach the ThinnyTT daemon");
  });

  test("starts the MCP server from the daemon entry, under its name", () => {
    expect(computerUseMcpCommand("/tmp/cu.sock")).toEqual({
      name: "thinnytt",
      command: process.execPath,
      // From the sources the entry is the one Bun ran; in the binary, the binary is enough.
      args: [expect.any(String), "computer-use-mcp", "--socket", "/tmp/cu.sock"],
    });
  });
});

describe("MCP server of the daemon", () => {
  /** A socket call that writes down what it is asked and answers from a script. */
  const call = (
    replies: Array<{ id: number; ok: boolean; result?: unknown; error?: string }> = [],
  ): ComputerUseSocketCall & { requests: unknown[] } => {
    const requests: unknown[] = [];
    const fn = async (request: { action?: unknown; batch?: unknown }) => {
      requests.push(request);
      return replies.shift() ?? { id: 1, ok: true, result: { apps: ["Finder"] } };
    };
    return Object.assign(fn, { requests });
  };

  test("negotiates, lists its tools and answers pings without touching the socket", async () => {
    const socket = call();
    expect(
      await handleMcpMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } }, socket),
    ).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: "thinnytt" },
        instructions: expect.stringContaining("computer_screenshot"),
      },
    });
    // A version it does not speak gets the newest one it knows.
    expect(
      await handleMcpMessage({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } }, socket),
    ).toMatchObject({ result: { protocolVersion: "2025-06-18" } });
    expect(await handleMcpMessage({ jsonrpc: "2.0", id: 3, method: "ping" }, socket)).toEqual({ jsonrpc: "2.0", id: 3, result: {} });
    // The schema of each input travels under `inputSchema`: Claude Code refuses the whole list otherwise.
    const listed = (await handleMcpMessage({ jsonrpc: "2.0", id: 4, method: "tools/list" }, socket)) as {
      result: { tools: Array<Record<string, unknown>> };
    };
    expect(listed.result.tools).toHaveLength(19);
    for (const tool of listed.result.tools) {
      expect(tool.inputSchema).toMatchObject({ type: "object" });
      expect(tool).not.toHaveProperty("input_schema");
      expect(Object.keys(tool).sort()).toEqual(["description", "inputSchema", "name"]);
    }
    expect(listed.result.tools[0]).toMatchObject({ name: "computer_status", inputSchema: { type: "object", properties: {} } });
    expect(await handleMcpMessage({ jsonrpc: "2.0", method: "notifications/initialized" }, socket)).toBeNull();
    expect(socket.requests).toEqual([]);
  });

  test("sends a tool call to the socket as a checked action, and reports what came back", async () => {
    const socket = call();
    const result = await handleMcpMessage(
      {
        jsonrpc: "2.0",
        id: 9,
        method: "tools/call",
        params: { name: "computer_click", arguments: { x: 10, y: 20, extra: true } },
      },
      socket,
    );
    expect(socket.requests).toEqual([{ action: { action: "click", x: 10, y: 20, button: "left", clear: false, pressEnter: false } }]);
    expect(result).toEqual({
      jsonrpc: "2.0",
      id: 9,
      result: { content: [{ type: "text", text: JSON.stringify({ apps: ["Finder"] }, null, 2) }], isError: false },
    });

    // A batch goes as a batch, and its own id comes back in the result.
    await handleMcpMessage(
      { jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "computer_batch", arguments: { steps: [{ action: "nope" }] } } },
      socket,
    );
    expect(socket.requests.at(-1)).toEqual({ batch: { steps: [{ action: "nope" }] } });
  });

  test("turns a refusal, a failure and an unreachable daemon into tool errors", async () => {
    const failed = call([{ id: 1, ok: false, error: "Computer Use is disabled" }]);
    expect(await handleMcpMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "computer_type", arguments: { text: "hi" } } }, failed)).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: { content: [{ type: "text", text: "Computer Use is disabled" }], isError: true },
    });

    const unknown = call();
    expect(
      await handleMcpMessage({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "computer_reboot", arguments: {} } }, unknown),
    ).toMatchObject({ result: { isError: true, content: [{ type: "text", text: "Unknown ThinnyTT Computer Use tool: computer_reboot" }] } });
    expect(unknown.requests).toEqual([]);

    const offline: ComputerUseSocketCall = async () => {
      throw new Error("Cannot reach the ThinnyTT daemon");
    };
    expect(
      await handleMcpMessage({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "computer_status" } }, offline),
    ).toMatchObject({ result: { isError: true, content: [{ text: "Cannot reach the ThinnyTT daemon" }] } });
  });

  test("answers an unknown method and a broken message by the book", async () => {
    const socket = call();
    expect(await handleMcpMessage({ jsonrpc: "2.0", id: 5, method: "resources/list" }, socket)).toEqual({
      jsonrpc: "2.0",
      id: 5,
      error: { code: -32601, message: "Method not found: resources/list" },
    });
    // A notification is not answered, known or not.
    expect(await handleMcpMessage({ jsonrpc: "2.0", method: "resources/list" }, socket)).toBeNull();
    expect(await handleMcpMessage("hello", socket)).toEqual({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } });
    expect(await handleMcpMessage({ jsonrpc: "2.0", id: 6 }, socket)).toEqual({ jsonrpc: "2.0", id: 6, error: { code: -32600, message: "Invalid Request" } });
    expect(socket.requests).toEqual([]);
  });

  test("reads its socket path from either spelling of the option", () => {
    expect(socketArg(["--socket", "/tmp/a.sock"])).toBe("/tmp/a.sock");
    expect(socketArg(["--socket=/tmp/b.sock"])).toBe("/tmp/b.sock");
    expect(socketArg([])).toBe("");
    expect(socketArg(["--socket"])).toBe("");
  });
});

describe("Claude Code gets the Computer Use tools", () => {
  test("builds the command line with the MCP servers, or exactly as before without them", () => {
    const plain = buildClaudeArgs({ binaryPath: "/bin/claude", prompt: "hello", model: " sonnet ", sessionId: "s1", resume: false });
    expect(plain).toEqual([
      "/bin/claude",
      "-p",
      "hello",
      "--output-format",
      "stream-json",
      "--verbose",
      "--permission-mode",
      "bypassPermissions",
      "--include-partial-messages",
      "--model",
      "sonnet",
      "--session-id",
      "s1",
    ]);
    expect(plain).not.toContain("--mcp-config");

    const resumed = buildClaudeArgs({ binaryPath: "/bin/claude", prompt: "hello", sessionId: "s1", resume: true });
    expect(resumed.slice(-2)).toEqual(["--resume", "s1"]);

    const args = buildClaudeArgs({
      binaryPath: "/bin/claude",
      prompt: "hello",
      sessionId: "s1",
      resume: true,
      mcpServers: [MCP_SERVER],
    });
    const configIndex = args.indexOf("--mcp-config");
    expect(configIndex).toBeGreaterThan(0);
    expect(JSON.parse(args[configIndex + 1]!)).toEqual({
      mcpServers: { thinnytt: { type: "stdio", command: MCP_SERVER.command, args: MCP_SERVER.args } },
    });
    // Both options take several values: they close the line.
    expect(args.slice(configIndex)).toEqual(["--mcp-config", args[configIndex + 1]!, "--allowedTools", "mcp__thinnytt"]);

    expect(new ClaudeAdapter().capabilities.mcpServers).toBe(true);
  });

  test("briefs the agent before the order", () => {
    const brief = buildComputerUseBrief("Résume mes mails dans Outlook");
    expect(brief.startsWith("[ThinnyTT Computer Use]\n")).toBe(true);
    expect(brief.endsWith("\n\nRésume mes mails dans Outlook")).toBe(true);
    expect(brief).toContain("computer_screenshot");
    expect(brief).not.toContain("\u2014");
    expect(COMPUTER_USE_NOTE).toContain("mcp__thinnytt");
  });

  test("denies tools on the command line only when the turn asks for it", () => {
    const base = { binaryPath: "/bin/claude", prompt: "hello", sessionId: "s1", resume: false };
    // An order typed by the user changes nothing.
    expect(buildClaudeArgs(base)).not.toContain("--disallowedTools");

    const args = buildClaudeArgs({
      ...base,
      mcpServers: [MCP_SERVER],
      deniedTools: ["mcp__chrome-devtools", "mcp__playwright"],
    });
    // `--allowedTools` takes several values and stops at the next option.
    const configIndex = args.indexOf("--mcp-config");
    expect(args.slice(configIndex)).toEqual([
      "--mcp-config",
      args[configIndex + 1]!,
      "--allowedTools",
      "mcp__thinnytt",
      "--disallowedTools",
      "mcp__chrome-devtools",
      "mcp__playwright",
    ]);

    // Without Computer Use the refusal stands on its own.
    const alone = buildClaudeArgs({ ...base, deniedTools: ["mcp__chrome-devtools"] });
    expect(alone.slice(-2)).toEqual(["--disallowedTools", "mcp__chrome-devtools"]);

    expect(new ClaudeAdapter().capabilities.deniedTools).toBe(true);
  });

  test("the real adapter puts the refusal on the command line it launches", async () => {
    // `echo` stands in for the agent: it prints the line the adapter built instead of running it.
    const adapter = new ClaudeAdapter({ getBinary: () => "/bin/echo" });
    const dir = mkdtempSync(join(tmpdir(), "thinny-claude-line-"));
    try {
      const { resultPromise } = adapter.startOrContinueTurn({
        sessionId: "s1",
        nativeSessionId: null,
        cwd: dir,
        prompt: "hello",
        mcpServers: [MCP_SERVER],
        deniedTools: DENIED_BROWSER_TOOLS,
        callbacks: {},
      });
      const result = await resultPromise;
      expect(result.ok).toBe(true);
      const line = result.outputText.replace(/\s+/g, " ");
      expect(line.endsWith("--allowedTools mcp__thinnytt --disallowedTools " + DENIED_BROWSER_TOOLS.join(" "))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("tells a scheduled task that the web goes through the user's own Chrome, and through nothing else", () => {
    const scheduled = buildComputerUseBrief("Résume mes mails dans Outlook", { scheduled: true });
    expect(scheduled.startsWith("[ThinnyTT Computer Use]\n")).toBe(true);
    expect(scheduled.endsWith("\n\nRésume mes mails dans Outlook")).toBe(true);
    expect(scheduled).toContain("scheduled task");
    expect(scheduled).toContain("own Chrome");
    expect(scheduled).toContain("signed-in sessions");
    expect(scheduled).toContain("Never launch or script another browser");
    expect(scheduled).not.toContain("\u2014");
    // An order typed by the user is not told so.
    expect(buildComputerUseBrief("hello")).not.toContain("scheduled task");
  });
});

class RecordingAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities;
  public readonly opts: StartTurnOptions[] = [];
  public discovered: DiscoveredSession[] = [];

  constructor(
    agentType: AgentType,
    mcpServers = false,
  /** Claude, the only agent that can, keeps tools away and starts MCP servers alike. */
  deniedTools = mcpServers,
  /** Claude alone says it takes the tools of authoring; the built-in agent says nothing (R22-h). */
  private readonly authoringTools = false,
  ) {
    this.agentType = agentType;
    // Asked for its sessions and runnable unattended, as the walks and the tasks expect.
    this.capabilities = { ...DEFAULT_CAPABILITIES, discovery: true, mcpServers, deniedTools, unattended: true };
  }

  public acceptsAuthoringTools(): boolean {
    return this.authoringTools;
  }

  /** The built-in agent alone carries the channel of the daemon on every turn. */
  public acceptsAdminChannel(): boolean {
    return this.agentType === "thinny";
  }

  public async detect() {
    return { agentType: this.agentType, installed: true, binaryPath: `/mock/${this.agentType}`, acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions() {
    return this.discovered;
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    // The block of the specialist the order goes to is set aside: these tests read the memo of Computer Use.
    this.opts.push({ ...opts, prompt: withoutSpecialist(opts.prompt) });
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({
        ok: true,
        nativeSessionId: `native-${this.agentType}-${this.opts.length}`,
        outputText: "done",
        summary: "done",
      }),
    };
  }
}

describe("The orchestrator gives the agents the Computer Use tools", () => {
  let dir = "";
  let orchestrator: ThinnyOrchestrator | null = null;
  afterEach(async () => {
    if (orchestrator) await orchestrator.shutdown();
    orchestrator = null;
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = "";
  });

  const build = async () => {
    dir = mkdtempSync(join(tmpdir(), "thinny-cu-orch-"));
    const db = new ThinnyDatabase(join(dir, "daemon.sqlite"));
    // The sessions of this page name their agent, and the orders without one stood on claude
    // before the built-in agent became the default: the page keeps that assumption.
    db.saveSettingsPatch({ defaultAgent: "claude" });
    const claude = new RecordingAdapter("claude", true, true, true);
    const zcode = new RecordingAdapter("zcode");
    // The built-in agent as the real one declares itself: it takes the servers of a turn, and
    // it does not say it takes the tools of authoring. A recording stands in for it: the real
    // adapter would read the route of the model of this Mac.
    const thinny = new RecordingAdapter("thinny", true);
    // Hermes and Codex too: left to their default adapters, the discovery would read the real
    // sessions of this Mac.
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude, zcode, thinny, hermes: new RecordingAdapter("hermes"), codex: new RecordingAdapter("codex") },
    });
    await orchestrator.init();
    return { db, claude, zcode, thinny, orch: orchestrator };
  };

  test("passes the Computer Use brief when enabled and limits the server to authoring tools when disabled", async () => {
    const { db, claude, zcode, thinny, orch } = await build();
    const project = join(dir, "project");
    mkdirSync(project);

    // No socket served: no tools, and the order goes as written.
    const first = await orch.createSession({ cwd: project, prompt: "first" });
    await first.turnPromise;
    expect(claude.opts[0]?.mcpServers).toBeUndefined();
    expect(claude.opts[0]?.prompt).toBe("first");

    orch.attachComputerUseMcp(MCP_SERVER);
    const countBefore = db.listMessages(first.session.id).length;
    await orch.sendMessageToSession(first.session.id, "second").turnPromise;
    expect(claude.opts[1]?.mcpServers).toEqual([MCP_SERVER]);
    expect(claude.opts[1]?.prompt).toBe(buildComputerUseBrief("second"));
    // An existing session is not told again.
    expect(db.listMessages(first.session.id).slice(countBefore).map((message) => message.role)).toEqual(["user", "assistant"]);

    // A new session is told once that its agent has the tools.
    const second = await orch.createSession({ cwd: project, prompt: "third" });
    await second.turnPromise;
    const notes = withoutSpecialistNotes(db.listMessages(second.session.id))
      .filter((message) => message.role === "system")
      .map((message) => message.content);
    expect(notes).toEqual([COMPUTER_USE_NOTE]);

    orch.updateSettings({ computerUseEnabled: false });
    await orch.sendMessageToSession(second.session.id, "fourth").turnPromise;
    expect(claude.opts.at(-1)?.mcpServers).toEqual([{ ...MCP_SERVER, args: [...MCP_SERVER.args, "--thinny-only"] }]);
    expect(claude.opts.at(-1)?.prompt).toBe("fourth");

    // Back on for the next turn.
    orch.updateSettings({ computerUseEnabled: true });
    await orch.sendMessageToSession(second.session.id, "fifth").turnPromise;
    expect(claude.opts.at(-1)?.mcpServers).toEqual([MCP_SERVER]);
    expect(db.listMessages(second.session.id).filter((message) => message.content === COMPUTER_USE_NOTE)).toHaveLength(1);

    // An agent that cannot start MCP servers never gets them.
    const other = await orch.createSession({ cwd: project, prompt: "sixth", agentType: "zcode" });
    await other.turnPromise;
    expect(zcode.opts[0]?.mcpServers).toBeUndefined();
    expect(zcode.opts[0]?.prompt).toBe("sixth");
    expect(db.listMessages(other.session.id).some((message) => message.content === COMPUTER_USE_NOTE)).toBe(false);
  });

  test("the built-in agent carries the channel on every turn, with the screen only through Computer Use", async () => {
    const { thinny, orch } = await build();
    orch.attachComputerUseMcp(MCP_SERVER);
    const project = join(dir, "project");
    mkdirSync(project);

    // Computer Use on: the channel rides with the tools of the screen (admin-cu).
    const enabled = await orch.createSession({ cwd: project, prompt: "with the screen", agentType: "thinny" });
    await enabled.turnPromise;
    expect(thinny.opts[0]?.mcpServers).toEqual([{ ...MCP_SERVER, args: [...MCP_SERVER.args, "--admin-cu"] }]);

    // Computer Use off: the channel still rides, without the tools of the screen (admin).
    orch.updateSettings({ computerUseEnabled: false });
    const disabled = await orch.createSession({ cwd: project, prompt: "without the screen", agentType: "thinny" });
    await disabled.turnPromise;
    expect(thinny.opts[1]?.mcpServers).toEqual([{ ...MCP_SERVER, args: [...MCP_SERVER.args, "--admin"] }]);
    expect(thinny.opts[1]?.prompt).toBe("without the screen");
  });

  // The screen belongs to macOS: on another system the daemon serves no
  // socket and the agents get no Computer Use tools, so what this test
  // reads exists on a Mac alone.
  test.skipIf(process.platform !== "darwin")(
    "serves the socket from the daemon, and gives the agents the server that answers on it",
    async () => {
      dir = mkdtempSync(join(tmpdir(), "thinny-cu-srv-"));
      const dbPath = join(dir, "daemon.sqlite");
      const claude = new RecordingAdapter("claude", true);
      const db = new ThinnyDatabase(dbPath);
      const own = new ThinnyOrchestrator({
        db,
        autoDiscoverOnInit: false,
        adapters: {
          claude,
          zcode: new RecordingAdapter("zcode"),
          hermes: new RecordingAdapter("hermes"),
          codex: new RecordingAdapter("codex"),
        },
      });
      // The engine of the voice of the test, so the daemon never touches the home of the owner.
      const ttsMade = makeTtsEngine();
      const handle = await createDaemonServer({ port: 0, writeDaemonJson: false, orchestrator: own, tts: ttsMade.engine });
      try {
        const path = computerUseSocketPath(dbPath);
        expect(existsSync(path)).toBe(true);
        expect(statSync(path).mode & 0o777).toBe(0o600);

        const created = await own.createSession({ cwd: join(dir, "project"), prompt: "list the open apps", agentType: "claude" });
        await created.turnPromise;
        const server = claude.opts[0]?.mcpServers?.[0];
        expect(server).toMatchObject({ name: "thinnytt", command: process.execPath });
        expect(server?.args.slice(-3)).toEqual(["computer-use-mcp", "--socket", path]);
        expect(existsSync(server?.args[0] ?? "")).toBe(true);

        // The socket leads to the service of the daemon, with its guards.
        expect(await requestComputerUse({ path, action: { action: "request_permissions" }, timeoutMs: 5000 })).toEqual({
          id: expect.any(Number),
          ok: false,
          error: "Unsupported Computer Use action",
        });
        own.updateSettings({ computerUseEnabled: false });
        expect(await requestComputerUse({ path, action: { action: "status" }, timeoutMs: 5000 })).toMatchObject({
          ok: false,
          error: "Computer Use is disabled in Settings",
        });
        expect(await requestComputerUse({
          path,
          thinnyTool: { name: "thinny_save_command", args: { name: "socket-check", template: "Inspect {args}" } },
          timeoutMs: 5000,
        })).toMatchObject({ ok: true, result: { name: "socket-check", createdFrom: "agent" } });
      } finally {
        await handle.stop();
        await own.shutdown();
        await ttsMade.engine.stop();
        ttsMade.cleanup();
      }
      expect(existsSync(computerUseSocketPath(dbPath))).toBe(false);
      expect(readdirSync(dir).filter((name) => name.startsWith("computer-use"))).toEqual([]);
    },
  );

  test("runs a task without project or folder in the workspace, under no project", async () => {
    const { db, claude, orch } = await build();
    orch.attachComputerUseMcp(MCP_SERVER);
    const workspace = workspacePathOf(db.dbPath);
    expect(workspace).toBe(join(dir, "workspace"));

    const task = orch.schedules.create({
      title: "Outlook",
      prompt: "Résume mes mails dans Outlook",
      agentType: "claude",
      timing: { kind: "once", at: "2099-01-01T08:00:00Z" },
    });
    expect(task).toMatchObject({ projectId: null, cwd: null, folderMissing: false });
    expect(existsSync(workspace)).toBe(false);

    const run = await orch.schedules.runNow(task.id);
    expect(run?.status).toBe("completed");
    const session = db.getSession(run?.sessionId ?? "")!;
    expect(session).toMatchObject({ projectId: null, projectName: "No project", cwd: workspace });
    expect(existsSync(workspace)).toBe(true);
    // The workspace is not a project, and its agent has the tools.
    expect(db.listProjects()).toEqual([]);
    expect(claude.opts[0]?.cwd).toBe(workspace);
    expect(claude.opts[0]?.mcpServers).toEqual([MCP_SERVER]);

    // Discovered there too, a session stays under no project.
    claude.discovered = [
      {
        agentType: "claude",
        nativeSessionId: "native-claude-1",
        cwd: workspace,
        title: "Outlook",
        status: "idle",
        lastSummary: "done",
        createdAt: "2026-12-04T08:00:00.000Z",
        updatedAt: "2026-12-04T08:01:00.000Z",
        archivedAt: null,
      },
    ];
    const found = await orch.discoverExternalSessions();
    expect(found[0]).toMatchObject({ projectId: null, projectName: "No project" });
    expect(db.listProjects()).toEqual([]);
  });

  test("marks a task whose folder is gone, and still fails it with the reason", async () => {
    const { orch } = await build();
    const live = join(dir, "gone");
    mkdirSync(live);
    const task = orch.schedules.create({
      prompt: "hello",
      agentType: "claude",
      cwd: live,
      timing: { kind: "once", at: "2099-01-01T08:00:00Z" },
    });
    expect(orch.schedules.list().find((item) => item.id === task.id)?.folderMissing).toBe(false);
    rmSync(live, { recursive: true, force: true });
    expect(orch.schedules.list().find((item) => item.id === task.id)?.folderMissing).toBe(true);
    // The interface reads the tasks from the snapshot of the daemon: the flag travels there too.
    const inSnapshot = orch.getSnapshot().schedules ?? [];
    expect(inSnapshot.find((item) => item.id === task.id)?.folderMissing).toBe(true);
    expect(await orch.schedules.runNow(task.id)).toMatchObject({ status: "failed", error: "The folder of the task no longer exists." });
  });

  test("closes a session the previous daemon left running, so a task that reuses it can run", async () => {
    const { db, claude, orch } = await build();
    const workspace = workspacePathOf(db.dbPath);
    // The daemon died while this session was working: nothing runs behind it any more.
    db.updateSession(db.createSession({
      projectId: null,
      projectName: "No project",
      agentType: "claude",
      cwd: workspace,
      title: "Test",
      status: "running",
      origin: "managed",
      lastSummary: "Running: Recap",
    }).id, { status: "running" });
    // A session the user runs elsewhere is not ThinnyTT's to close.
    const external = db.upsertDiscoveredSession({
      projectId: null,
      projectName: "No project",
      agentType: "claude",
      nativeSessionId: "native-external",
      cwd: workspace,
      title: "In a terminal",
      status: "running",
      lastSummary: "working",
      createdAt: "2026-12-04T08:00:00.000Z",
      updatedAt: "2026-12-04T08:01:00.000Z",
      archivedAt: null,
    });
    await orch.init();
    const stranded = db.listSessions().find((item) => item.title === "Test")!;
    expect(stranded.status).toBe("error");
    expect(stranded.lastSummary).toBe("Interrupted: ThinnyTT restarted while the agent was working");
    expect(db.listMessages(stranded.id).at(-1)).toMatchObject({ role: "system", content: expect.stringContaining("Turn interrupted") });
    expect(db.getSession(external.id)?.status).toBe("running");
    expect(claude.opts).toHaveLength(0);
  });

  test("keeps the sessions of the installed workspace under no project, whichever daemon reads them", async () => {
    const { db, claude, orch } = await build();
    // This daemon works on a test database; the installed one keeps its sessions in its own workspace.
    const installedWorkspace = workspacePathOf(getDefaultDbPath());
    expect(installedWorkspace).not.toBe(workspacePathOf(db.dbPath));
    claude.discovered = [
      {
        agentType: "claude",
        nativeSessionId: "native-claude-installed",
        cwd: installedWorkspace,
        title: "Recap",
        status: "idle",
        lastSummary: "done",
        createdAt: "2026-12-04T08:00:00.000Z",
        updatedAt: "2026-12-04T08:01:00.000Z",
        archivedAt: null,
      },
    ];
    const found = await orch.discoverExternalSessions();
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ projectId: null, projectName: "No project" });
    expect(db.listProjects()).toEqual([]);
  });

  test("keeps a scheduled task away from the browser MCP servers, on every turn of its session", async () => {
    const { claude, orch } = await build();
    orch.attachComputerUseMcp(MCP_SERVER);
    const project = join(dir, "project");
    mkdirSync(project);

    // A session started by hand keeps everything.
    const manual = await orch.createSession({ cwd: project, prompt: "manual" });
    await manual.turnPromise;
    expect(claude.opts[0]?.deniedTools).toBeUndefined();
    expect(claude.opts[0]?.prompt).toBe(buildComputerUseBrief("manual"));

    const task = orch.schedules.create({
      prompt: "Résume mes mails dans Outlook",
      agentType: "claude",
      cwd: project,
      timing: { kind: "once", at: "2099-01-01T08:00:00Z" },
    });
    const run = await orch.schedules.runNow(task.id);
    expect(claude.opts.at(-1)?.deniedTools).toEqual(DENIED_BROWSER_TOOLS);
    expect(claude.opts.at(-1)?.mcpServers).toEqual([MCP_SERVER]);
    // The order launched without the user is closed by the recap note, then by the note of a routine.
    expect(claude.opts.at(-1)?.prompt?.endsWith(`\n\nRésume mes mails dans Outlook${CLOSING_NOTE}${ROUTINE_NOTE}`)).toBe(true);
    expect(claude.opts.at(-1)?.prompt).toContain("scheduled task");

    // The session belongs to the task: an order sent there afterwards keeps the rule.
    await orch.sendMessageToSession(run?.sessionId ?? "", "continue").turnPromise;
    expect(claude.opts.at(-1)?.deniedTools).toEqual(DENIED_BROWSER_TOOLS);
    expect(claude.opts.at(-1)?.prompt?.endsWith("\n\ncontinue")).toBe(true);
    expect(claude.opts.at(-1)?.prompt).toContain("scheduled task");
  });

  test("keeps the refusal when Computer Use is off, and says so in the transcript", async () => {
    const { db, claude, orch } = await build();
    orch.attachComputerUseMcp(MCP_SERVER);
    orch.updateSettings({ computerUseEnabled: false });
    const project = join(dir, "project");
    mkdirSync(project);
    const task = orch.schedules.create({
      prompt: "Résume mes mails dans Outlook",
      agentType: "claude",
      cwd: project,
      timing: { kind: "once", at: "2099-01-01T08:00:00Z" },
    });

    const run = await orch.schedules.runNow(task.id);
    expect(claude.opts.at(-1)?.mcpServers).toEqual([{ ...MCP_SERVER, args: [...MCP_SERVER.args, "--thinny-only"] }]);
    expect(claude.opts.at(-1)?.deniedTools).toEqual(DENIED_BROWSER_TOOLS);
    // Nothing briefs the agent about tools it does not have; the closing note of a routine alone rides along.
    expect(claude.opts.at(-1)?.prompt).toBe(withClosingNote("Résume mes mails dans Outlook", { routine: true }));
    const notes = db
      .listMessages(run?.sessionId ?? "")
      .filter((message) => message.role === "system")
      .map((message) => message.content);
    expect(notes.join("\n")).toContain("Computer Use is off");
  });

  test("leaves the agents that cannot deny tools as they are", async () => {
    const { db, zcode, orch } = await build();
    orch.attachComputerUseMcp(MCP_SERVER);
    const project = join(dir, "project");
    mkdirSync(project);
    const task = orch.schedules.create({
      prompt: "Résume mes mails dans Outlook",
      agentType: "zcode",
      cwd: project,
      timing: { kind: "once", at: "2099-01-01T08:00:00Z" },
    });

    const run = await orch.schedules.runNow(task.id);
    // No Computer Use brief, no MCP servers, no refused tools: the order keeps its closing note of a routine only.
    expect(zcode.opts.at(-1)?.prompt).toBe(withClosingNote("Résume mes mails dans Outlook", { routine: true }));
    expect(zcode.opts.at(-1)?.mcpServers).toBeUndefined();
    expect(zcode.opts.at(-1)?.deniedTools).toBeUndefined();
    // Nothing was refused that it could have had, so nothing is said about a refusal.
    const notes = db.listMessages(run?.sessionId ?? "").map((message) => message.content);
    expect(notes.join("\n")).not.toContain("browser MCP servers");
  });
});
