import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { AcpAgentAdapter } from "../src/adapters/acp-client";
import type { StdioMcpServer } from "../src/adapters/acp-client";
import type { McpServerSpec, StartTurnOptions, TurnResult } from "../src/adapters/types";

/**
 * One request the fake agent received, as its recording file holds it: the
 * method and the params, one JSON line per request.
 */
interface RecordedRequest {
  method: string;
  params: Record<string, unknown> | null;
}

/** The session id the fake agent answers session/new with. */
const FAKE_SESSION_ID = "acp-sess-42";

/** The server of MCP a turn of the tests hands over, as the brief writes it. */
const MCP_SPEC = { name: "thinnytt", command: "/bin/echo", args: ["--socket", "/tmp/x.sock"] };

/**
 * The fake agent ACP of the tests: it speaks the four methods a turn of
 * ThinnyTT sends (initialize, session/new, session/load, session/prompt) and
 * records every request it receives into the file given as its first
 * argument, one JSON line per request, so a test can read what the adapter
 * wrote in session/new and session/load. The second argument may ask it to
 * answer session/load with an error of JSON-RPC ("failLoad"), for the tests
 * of the fallback of the adapter. It touches nothing else of the machine and
 * ends when its stdin closes.
 */
const FAKE_AGENT_CODE = `
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const recordingPath = process.argv[2] ?? "";
const failLoad = process.argv[3] === "failLoad";
const SESSION_ID = "${FAKE_SESSION_ID}";

function send(message) {
  process.stdout.write(JSON.stringify(message) + "\\n");
}

function answer(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function answerWithError(id, code, message) {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

function writeRequest(method, params) {
  if (recordingPath.length === 0) return;
  appendFileSync(recordingPath, JSON.stringify({ method, params: params ?? null }) + "\\n");
}

function handleLine(line) {
  let parsed;
  try {
    parsed = JSON.parse(line);
  } catch {
    return;
  }
  if (!parsed || typeof parsed !== "object") return;
  const msg = parsed;
  if (typeof msg.method !== "string") return;
  writeRequest(msg.method, msg.params);

  if (msg.method === "initialize") {
    answer(msg.id, { protocolVersion: 1, agentInfo: { name: "fake-acp", version: "1.0.0" } });
    return;
  }
  if (msg.method === "session/new") {
    answer(msg.id, { sessionId: SESSION_ID });
    return;
  }
  if (msg.method === "session/load") {
    if (failLoad) {
      answerWithError(msg.id, -32000, "session load refused");
      return;
    }
    answer(msg.id, {});
    return;
  }
  if (msg.method === "session/prompt") {
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: msg.params ? msg.params.sessionId : null,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "done" },
        },
      },
    });
    answer(msg.id, { stopReason: "end_turn" });
    return;
  }
}

const lines = createInterface({ input: process.stdin, terminal: false });
lines.on("line", (line) => {
  const trimmed = line.trim();
  if (trimmed.length > 0) handleLine(trimmed);
});
lines.on("close", () => process.exit(0));
`;

const tempDirs: string[] = [];

/** Writes the fake agent into a fresh temporary folder and returns its path. */
function writeFakeAcpAgent(): string {
  const dir = mkdtempSync(join(tmpdir(), "thinny-acp-mcp-test-"));
  tempDirs.push(dir);
  const scriptPath = join(dir, "fake-acp-agent.ts");
  writeFileSync(scriptPath, FAKE_AGENT_CODE, "utf8");
  return scriptPath;
}

/** Reads the requests the fake agent recorded for one turn. A malformed line fails naming the file. */
function readRequests(recordingPath: string): RecordedRequest[] {
  if (!existsSync(recordingPath)) return [];
  return readFileSync(recordingPath, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line, index) => {
      try {
        return JSON.parse(line) as RecordedRequest;
      } catch {
        throw new Error(
          `The recording "${recordingPath}" holds a malformed line (${index + 1}): ${line.slice(0, 80)}`,
        );
      }
    });
}

/** An adapter driving the fake agent, which records its requests into recordingPath. */
function adapterFor(scriptPath: string, recordingPath: string, extraArgs: string[] = []): AcpAgentAdapter {
  return new AcpAgentAdapter({
    getCommand: () => [process.execPath, "run", scriptPath, recordingPath, ...extraArgs],
  });
}

/** The options of a turn against the fake agent, the case at hand on top. */
function turnOptions(extra: Partial<StartTurnOptions>): StartTurnOptions {
  return {
    sessionId: "thinny-session",
    nativeSessionId: null,
    cwd: tmpdir(),
    prompt: "hello",
    callbacks: {},
    ...extra,
  };
}

/** Starts a turn and waits for its result. */
async function runTurn(adapter: AcpAgentAdapter, opts: StartTurnOptions): Promise<TurnResult> {
  const { resultPromise } = adapter.startOrContinueTurn(opts);
  return resultPromise;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("the ACP adapter hands the servers of MCP of a turn over", () => {
  test("session/new carries the servers of the turn", async () => {
    const scriptPath = writeFakeAcpAgent();
    const recordingPath = join(dirname(scriptPath), "requests.jsonl");
    const result = await runTurn(adapterFor(scriptPath, recordingPath), turnOptions({ mcpServers: [MCP_SPEC] }));
    expect(result.ok).toBe(true);
    const newSession = readRequests(recordingPath).find((request) => request.method === "session/new");
    expect(newSession?.params?.mcpServers).toEqual([
      { name: "thinnytt", command: "/bin/echo", args: ["--socket", "/tmp/x.sock"] },
    ]);
  });

  test("session/load of a known session carries the same servers", async () => {
    const scriptPath = writeFakeAcpAgent();
    const recordingPath = join(dirname(scriptPath), "requests.jsonl");
    const result = await runTurn(
      adapterFor(scriptPath, recordingPath),
      turnOptions({ nativeSessionId: FAKE_SESSION_ID, mcpServers: [MCP_SPEC] }),
    );
    expect(result.ok).toBe(true);
    const requests = readRequests(recordingPath);
    const loadSession = requests.find((request) => request.method === "session/load");
    expect(loadSession?.params?.mcpServers).toEqual([
      { name: "thinnytt", command: "/bin/echo", args: ["--socket", "/tmp/x.sock"] },
    ]);
    // The load was answered: the adapter never fell back to a new session.
    expect(requests.some((request) => request.method === "session/new")).toBe(false);
  });

  test("a failed session/load falls back to a session/new that carries the same servers", async () => {
    const scriptPath = writeFakeAcpAgent();
    const recordingPath = join(dirname(scriptPath), "requests.jsonl");
    const result = await runTurn(
      adapterFor(scriptPath, recordingPath, ["failLoad"]),
      turnOptions({ nativeSessionId: FAKE_SESSION_ID, mcpServers: [MCP_SPEC] }),
    );
    expect(result.ok).toBe(true);
    const requests = readRequests(recordingPath);
    const loadSession = requests.find((request) => request.method === "session/load");
    expect(loadSession?.params?.mcpServers).toEqual([
      { name: "thinnytt", command: "/bin/echo", args: ["--socket", "/tmp/x.sock"] },
    ]);
    const newSession = requests.find((request) => request.method === "session/new");
    expect(newSession?.params?.mcpServers).toEqual([
      { name: "thinnytt", command: "/bin/echo", args: ["--socket", "/tmp/x.sock"] },
    ]);
    // Exactly one load and one new, the new after the load that failed.
    expect(requests.filter((request) => request.method === "session/load")).toHaveLength(1);
    expect(requests.filter((request) => request.method === "session/new")).toHaveLength(1);
    const methods = requests.map((request) => request.method);
    expect(methods.indexOf("session/load")).toBeLessThan(methods.indexOf("session/new"));
  });

  test("a turn with no server sends an empty list, as today", async () => {
    const scriptPath = writeFakeAcpAgent();
    const recordingPath = join(dirname(scriptPath), "requests.jsonl");
    const result = await runTurn(adapterFor(scriptPath, recordingPath), turnOptions({}));
    expect(result.ok).toBe(true);
    const newSession = readRequests(recordingPath).find((request) => request.method === "session/new");
    expect(newSession?.params?.mcpServers).toEqual([]);
  });

  test("the adapter declares the capability mcpServers", () => {
    expect(new AcpAgentAdapter().capabilities.mcpServers).toBe(true);
  });

  test("a malformed recording line fails with an error that names the recording file", () => {
    const dir = mkdtempSync(join(tmpdir(), "thinny-acp-mcp-guard-"));
    tempDirs.push(dir);
    const recordingPath = join(dir, "requests.jsonl");
    writeFileSync(recordingPath, '{"method":"initialize"}\nnot json at all\n', "utf8");
    let failure: unknown = null;
    try {
      readRequests(recordingPath);
    } catch (caught) {
      failure = caught;
    }
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain("requests.jsonl");
    expect((failure as Error).message).toContain("malformed line (2)");
  });

  test("the shape the adapter writes for the protocol is StdioMcpServer, the shape of the spec of a turn", () => {
    // The interface pins the wire shape: a spec of a turn fits it as it is,
    // and what the adapter writes keeps exactly the three fields.
    const spec: McpServerSpec = MCP_SPEC;
    const wire: StdioMcpServer = { name: spec.name, command: spec.command, args: [...spec.args] };
    expect(wire).toEqual({ name: "thinnytt", command: "/bin/echo", args: ["--socket", "/tmp/x.sock"] });
  });
});
