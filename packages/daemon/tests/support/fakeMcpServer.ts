/**
 * The fake MCP server of the tests of the client: JSON-RPC 2.0 over stdio, one
 * message per line on both sides, the shapes the server of the daemon answers
 * in `computer-use-mcp.ts`. It is started by a test as `bun fakeMcpServer.ts
 * <marker>`: the marker is never read by the server, it only rides on the
 * command line so `pgrep -f <marker>` finds the process of one run and none
 * other. The server touches nothing of the machine: it holds four tools, it
 * ends when its stdin closes, and it writes to stderr only in the die mode
 * its second argument may ask for (one line, then exit code 3).
 */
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

/** How long the tool `slow` makes its caller wait before it answers. */
const SLOW_DELAY_MS = 5_000;

/** What the tool `long` answers: one hundred thousand characters. */
const LONG_TEXT = "x".repeat(100_000);

/** The line the die mode writes on its stderr before it ends with code 3. */
const DIE_LINE = "Cannot open the socket: no such file or directory";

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
    answer(id, { tools: TOOLS });
    return;
  }
  if (method === "tools/call") {
    const name = typeof params.name === "string" ? params.name : "";
    if (!TOOLS.some((tool) => tool.name === name)) {
      answerWithError(id, -32601, `Unknown tool: ${name}`);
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
    await new Promise((resolve) => setTimeout(resolve, SLOW_DELAY_MS));
    answer(id, { content: [{ type: "text", text: "late" }] });
    return;
  }
  answerWithError(id, -32601, `Method not found: ${method}`);
}

// The marker is the first argument and stays unread: it only lets a test find
// this process with pgrep.
const marker = process.argv[2] ?? "";
void marker;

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
if (process.argv[3] === "die") {
  process.stderr.write(`${DIE_LINE}\n`, () => process.exit(3));
} else {
  startServer();
}
