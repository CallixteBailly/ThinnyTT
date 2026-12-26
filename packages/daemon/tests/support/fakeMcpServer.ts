/**
 * The fake MCP server of the tests of the client: JSON-RPC 2.0 over stdio, one
 * message per line on both sides, the shapes the server of the daemon answers
 * in `computer-use-mcp.ts`. It is started by a test as `bun fakeMcpServer.ts
 * <marker>`: the marker is never read by the server, it only rides on the
 * command line so `pgrep -f <marker>` finds the process of one run and none
 * other. The server touches nothing of the machine: it holds four tools, it
 * ends when its stdin closes, and it writes to stderr only in the die mode
 * its arguments may ask for (one line, then exit code 3).
 *
 * The arguments after the marker are modes, in any order:
 * - `extended`: the tool list gains `huge` (250 000 characters), and two tools
 *   named like the tools of the daemon's server (`computer_click`,
 *   `computer_status`), so the tests can wrap them and read what they answer.
 * - `record:<path>`: every `tools/call` received is appended to the file, one
 *   JSON line `{ name, arguments }` per call, so a test reads its recording
 *   and sees whether the server was really reached.
 * - `craft`: the tool list becomes that of a helper of ArtCraft, with the
 *   annotations a helper publishes, and each call answers `<name> ok`; with
 *   `many` beside it, ninety tools that read are added, past the cap of a session.
 */
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

/** The tools the server of the tests holds, with the schemas the tests assert on. */
const TOOLS = [
  {
    name: "echo",
    description: "Answers the text back.",
    inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  },
  {
    name: "fail",
    description: "Always answers an error.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "slow",
    description: "Waits five seconds, then answers.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "long",
    description: "Answers one hundred thousand characters.",
    inputSchema: { type: "object", properties: {} },
  },
];

/** The tools the extended mode adds to the list, with the names the tests wrap. */
const EXTENDED_TOOLS = [
  {
    name: "huge",
    description: "Answers two hundred fifty thousand characters.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "computer_click",
    description: "Clicks on the screen of the tests.",
    inputSchema: { type: "object", properties: { x: { type: "number" }, y: { type: "number" } } },
  },
  {
    name: "computer_status",
    description: "Says the permissions of the tests.",
    inputSchema: { type: "object", properties: {} },
  },
];

/** The tools the craft mode lists: those of a Craft app, with the annotations a helper publishes. */
const CRAFT_TOOLS = [
  {
    name: "doc_inspect",
    description: "What the active document holds.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  {
    name: "doc_save",
    description: "Save the document.",
    inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
  {
    name: "page_delete",
    description: "Delete a page.",
    inputSchema: { type: "object", properties: { page: { type: "number" } } },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
  {
    name: "render_preview",
    description: "Render a preview and answer it.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "export_png",
    description: "Write a PNG to a path.",
    inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
  },
];

/** The tools the many mode adds to the craft mode: ninety that read, past the cap of a session. */
const MANY_TOOLS = Array.from({ length: 90 }, (_, index) => ({
  name: `bulk_${index}`,
  description: `Bulk tool ${index}.`,
  inputSchema: { type: "object", properties: {} },
  annotations: { readOnlyHint: true },
}));

/** How long the tool `slow` makes its caller wait before it answers. */
const SLOW_DELAY_MS = 5_000;

/** What the tool `long` answers: one hundred thousand characters. */
const LONG_TEXT = "x".repeat(100_000);

/** What the tool `huge` answers: two hundred fifty thousand characters, past the page cap. */
const HUGE_TEXT = "y".repeat(250_000);

/** What the extended tools of the tests answer, as the tools of the daemon would. */
const CLICK_TEXT = "clicked";
const STATUS_TEXT = "status: ok";

/** The line the die mode writes on its stderr before it ends with code 3. */
const DIE_LINE = "Cannot open the socket: no such file or directory";

// The marker is the first argument and stays unread: it only lets a test find
// this process with pgrep. The arguments after it are the modes of the run.
const marker = process.argv[2] ?? "";
void marker;
const flags = process.argv.slice(3);
const dieMode = flags.includes("die");
const extendedMode = flags.includes("extended");
const craftMode = flags.includes("craft");
const manyMode = flags.includes("many");
const recordFlag = flags.find((flag) => flag.startsWith("record:"));
const recordingPath = recordFlag ? recordFlag.slice("record:".length) : "";

/** Appends one received `tools/call` to the recording of the run, when there is one. */
function record(name: string, params: Record<string, unknown>): void {
  if (recordingPath.length === 0) return;
  const args = params.arguments;
  appendFileSync(recordingPath, `${JSON.stringify({ name, arguments: args ?? null })}\n`);
}

/** Writes one JSON-RPC message as a line on the stdout of the server. */
function send(message: unknown): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function answer(id: unknown, result: unknown): void {
  send({ jsonrpc: "2.0", id, result });
}

function answerWithError(id: unknown, code: number, message: string): void {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

/** The text the call carries in its arguments, or "" when it carries none. */
function textOf(params: Record<string, unknown>): string {
  const args = params.arguments;
  if (args && typeof args === "object" && !Array.isArray(args)) {
    const text = (args as Record<string, unknown>).text;
    if (typeof text === "string") return text;
  }
  return "";
}

/** One tool as the list of the protocol carries it. */
interface FakeTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
}

/** The tools the server lists: the four of every run, the extended ones on ask, those of a helper in the craft mode. */
function toolsOfRun(): FakeTool[] {
  if (craftMode) return manyMode ? [...CRAFT_TOOLS, ...MANY_TOOLS] : CRAFT_TOOLS;
  return extendedMode ? [...TOOLS, ...EXTENDED_TOOLS] : TOOLS;
}

/** Answers one request. A notification never reaches this function. */
async function reply(method: string, params: Record<string, unknown>, id: unknown): Promise<void> {
  if (method === "initialize") {
    answer(id, {
      protocolVersion: "2024-11-05",
      capabilities: { tools: {} },
      serverInfo: { name: "fake-mcp", version: "1.0.0" },
    });
    return;
  }
  if (method === "tools/list") {
    answer(id, { tools: toolsOfRun() });
    return;
  }
  if (method === "tools/call") {
    const name = typeof params.name === "string" ? params.name : "";
    if (!toolsOfRun().some((tool) => tool.name === name)) {
      answerWithError(id, -32601, `Unknown tool: ${name}`);
      return;
    }
    record(name, params);
    // A helper of ArtCraft answers the name of its tool: the tests read that it was reached.
    if (craftMode) {
      answer(id, { content: [{ type: "text", text: `${name} ok` }] });
      return;
    }
    if (name === "echo") {
      answer(id, { content: [{ type: "text", text: textOf(params) }] });
      return;
    }
    if (name === "fail") {
      answer(id, { content: [{ type: "text", text: "broken" }], isError: true });
      return;
    }
    if (name === "long") {
      answer(id, { content: [{ type: "text", text: LONG_TEXT }] });
      return;
    }
    if (name === "huge") {
      answer(id, { content: [{ type: "text", text: HUGE_TEXT }] });
      return;
    }
    if (name === "computer_click") {
      answer(id, { content: [{ type: "text", text: CLICK_TEXT }] });
      return;
    }
    if (name === "computer_status") {
      answer(id, { content: [{ type: "text", text: STATUS_TEXT }] });
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, SLOW_DELAY_MS));
    answer(id, { content: [{ type: "text", text: "late" }] });
    return;
  }
  answerWithError(id, -32601, `Method not found: ${method}`);
}

/** Reads the stdin of the server line by line and answers it, until it closes. */
function startServer(): void {
  const lines = createInterface({ input: process.stdin, terminal: false });
  lines.on("line", (line) => {
    const trimmed = line.trim();
    if (trimmed.length === 0) return;
    let message: unknown;
    try {
      message = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (!message || typeof message !== "object" || Array.isArray(message)) return;
    const record = message as { id?: unknown; method?: unknown; params?: unknown };
    if (typeof record.method !== "string") return;
    // A notification carries no id and gets no answer, `notifications/initialized` first.
    if (record.method.startsWith("notifications/")) return;
    const params =
      record.params && typeof record.params === "object" && !Array.isArray(record.params)
        ? (record.params as Record<string, unknown>)
        : {};
    void reply(record.method, params, record.id);
  });
  lines.on("close", () => {
    process.exit(0);
  });
}

// The second argument may ask the server to die at once: one line on stderr
// and exit code 3, as the server of the daemon ends when its socket is
// missing. The write is flushed before the exit, so the client of a test can
// read what it reports of such a death.
if (dieMode) {
  process.stderr.write(`${DIE_LINE}\n`, () => process.exit(3));
} else {
  startServer();
}
