import { computerRequestFromTool, computerUseToolSchemas } from "./computer-use-tools";
import { isMutatingComputerUseAction } from "./computer-use";
import { THINNY_ADMIN_TOOL_SCHEMAS, THINNY_TOOL_SCHEMAS } from "./thinny-tools";
import { COMPUTER_USE_MCP_NAME, requestComputerUse, type ComputerUseIpcReply, type ComputerUseIpcRequest } from "./computer-use-ipc";

/**
 * What one start of this server carries. `computer`: the tools of the screen and the tools of
 * authoring, as the sessions that use Computer Use always had. `authoring`: the tools of
 * authoring alone, as `--thinny-only` hands them to Claude Code. `admin`: the tools of
 * authoring and the administration of the daemon, no screen. `admin-cu`: the three, the channel
 * the built-in agent rides with when Computer Use is on.
 */
export type McpChannelMode = "computer" | "authoring" | "admin" | "admin-cu";

/** The MCP protocol versions this server speaks. The newest is the one it answers with. */
const SUPPORTED_PROTOCOL_VERSIONS = ["2024-11-05", "2025-03-26", "2025-06-18"];
const SERVER_NAME = COMPUTER_USE_MCP_NAME;
const SERVER_VERSION = "0.1.0";

/**
 * Whether one tool of this server acts on the screen of the user, known from
 * the name of the tool alone. A tool of one action acts when its action
 * mutates the screen (`isMutatingComputerUseAction` of `computer-use.ts`);
 * `computer_batch` acts whenever one of its steps can, and a step of a batch
 * can act. The tools that only read (status, screenshot, the lists of apps
 * and windows, the reading of the interface, the search of elements) do not.
 * The tools of the server are exactly those `computerUseToolSchemas()` holds;
 * a name outside them does not act.
 */
export function computerUseMcpToolMutates(toolName: string): boolean {
  if (toolName === "computer_batch") return true;
  const request = computerRequestFromTool(toolName, {});
  return request !== null && isMutatingComputerUseAction(request.action);
}

/** What the agent reads about this server when it connects. */
const INSTRUCTIONS = [
  "Computer Use on this Mac, through ThinnyTT.",
  "Use these tools when the task needs an application, a window or a web page of the user:",
  "open the app (computer_open_app) or the page (computer_open_url), find what to act on",
  "(computer_find_elements, computer_read_ui) or look at it (computer_screenshot: it returns the",
  "path of a PNG, read that file as an image), then click, type or scroll.",
  "computer_status tells whether macOS lets ThinnyTT read or control the screen: if a permission is",
  "missing, say so to the user instead of retrying. Every action is shown to the user live.",
].join(" ");

/**
 * The tools as the MCP protocol carries them. The schema of the input travels under `inputSchema`:
 * a client that finds anything else there refuses the whole list, and the agent gets no tool.
 */
function mcpTools(mode: McpChannelMode): Array<{ name: string; description: string; inputSchema: Record<string, unknown> }> {
  const screen =
    mode === "computer" || mode === "admin-cu"
      ? computerUseToolSchemas().map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.input_schema }))
      : [];
  const authoring = [...THINNY_TOOL_SCHEMAS];
  const admin = mode === "admin" || mode === "admin-cu" ? [...THINNY_ADMIN_TOOL_SCHEMAS] : [];
  return [...screen, ...authoring, ...admin];
}

/** Reads the mode of the channel: the boolean of the authoring days stays accepted. */
function modeOf(mode: McpChannelMode | boolean): McpChannelMode {
  if (mode === true) return "authoring";
  if (mode === false) return "computer";
  return mode;
}

/** Asks the daemon for one action or batch, on its local socket. */
export type ComputerUseSocketCall = (request: Omit<ComputerUseIpcRequest, "id">) => Promise<ComputerUseIpcReply>;

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INTERNAL_ERROR = -32603;

function rpcResult(id: unknown, result: unknown): unknown {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(id: unknown, code: number, message: string): unknown {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function toolError(text: string): unknown {
  return { content: [{ type: "text", text }], isError: true };
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

async function callTool(params: Record<string, unknown>, call: ComputerUseSocketCall, mode: McpChannelMode): Promise<unknown> {
  const name = typeof params.name === "string" ? params.name : "";
  const args = params.arguments;
  const authoringOnly = mode === "authoring";
  let reply: ComputerUseIpcReply;
  try {
    if (name.startsWith("thinny_")) {
      if (args !== undefined && (!args || typeof args !== "object" || Array.isArray(args))) return toolError("Malformed ThinnyTT arguments");
      reply = await call({ thinnyTool: { name, args: recordOf(args) } });
    } else if (mode === "admin") {
      // The admin channel carries no tool of the screen: none is advertised, none runs.
      return toolError(`Computer Use is not on this channel: ${name}`);
    } else if (authoringOnly) {
      return toolError(`Unknown ThinnyTT tool: ${name}`);
    } else if (name === "computer_batch") {
      reply = await call({ batch: args ?? {} });
    } else {
      const action = computerRequestFromTool(name, args);
      if (!action) return toolError(`Unknown ThinnyTT Computer Use tool: ${name}`);
      reply = await call({ action });
    }
  } catch (err) {
    return toolError(err instanceof Error ? err.message : "Cannot reach the ThinnyTT daemon");
  }
  if (!reply.ok) return toolError(reply.error ?? "Computer Use action failed");
  return { content: [{ type: "text", text: JSON.stringify(reply.result ?? null, null, 2) }], isError: false };
}

/**
 * The reply to one JSON-RPC message, or null when there is none to send (a notification).
 * Only `tools/call` reaches the socket; listing and negotiating are answered here.
 */
export async function handleMcpMessage(
  message: unknown,
  call: ComputerUseSocketCall,
  mode: McpChannelMode | boolean = "computer",
): Promise<unknown> {
  const channel = modeOf(mode);
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    return rpcError(null, INVALID_REQUEST, "Invalid Request");
  }
  const msg = message as { id?: unknown; method?: unknown; params?: unknown };
  const hasId = msg.id !== undefined;
  const id = hasId ? msg.id : null;
  if (typeof msg.method !== "string") {
    return hasId ? rpcError(id, INVALID_REQUEST, "Invalid Request") : null;
  }
  const params = recordOf(msg.params);
  switch (msg.method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      return rpcResult(id, {
        protocolVersion: SUPPORTED_PROTOCOL_VERSIONS.includes(asked) ? asked : SUPPORTED_PROTOCOL_VERSIONS.at(-1),
        capabilities: { tools: {} },
        serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        instructions: channel === "authoring"
          ? "ThinnyTT tools for skills, subagents and reusable commands."
          : channel === "admin" || channel === "admin-cu"
            ? [
                "The channel of ThinnyTT: its tools of authoring (skills, subagents, reusable commands),",
                "the administration of the daemon (memory, knowledge, projects, scheduled tasks, actions,",
                "settings, servers of MCP, outside services)",
                ...(channel === "admin-cu" ? [", and Computer Use on this Mac"] : []),
                ". A tool that proposes creates nothing until the owner has seen the proposal.",
              ].join(" ")
            : INSTRUCTIONS,
      });
    }
    case "ping":
      return rpcResult(id, {});
    case "tools/list":
      return rpcResult(id, { tools: mcpTools(channel) });
    case "tools/call":
      return hasId ? rpcResult(id, await callTool(params, call, channel)) : null;
    case "notifications/initialized":
    case "notifications/cancelled":
    case "notifications/roots/list_changed":
      return null;
    default:
      return hasId ? rpcError(id, METHOD_NOT_FOUND, `Method not found: ${msg.method}`) : null;
  }
}

/** `--socket <path>` or `--socket=<path>`; empty when absent. */
export function socketArg(args: string[]): string {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--socket") return args[i + 1] ?? "";
    if (arg.startsWith("--socket=")) return arg.slice("--socket=".length);
  }
  return "";
}

/**
 * Runs the MCP server on stdio: one JSON-RPC message per line in, one per line out. Nothing
 * else goes to stdout. It ends when its stdin closes, that is when the agent disconnects.
 */
export async function runComputerUseMcpServer(args: string[]): Promise<void> {
  const socketPath = socketArg(args);
  const mode: McpChannelMode = args.includes("--admin-cu")
    ? "admin-cu"
    : args.includes("--admin")
      ? "admin"
      : args.includes("--thinny-only")
        ? "authoring"
        : "computer";
  if (!socketPath) {
    console.error("usage: thinny-daemon computer-use-mcp --socket <path>");
    process.exit(2);
  }
  const call: ComputerUseSocketCall = (request) => requestComputerUse({ path: socketPath, ...request });
  // Messages are answered in the order they come, so that a long action holds the next one
  // instead of racing it on the screen.
  let queue: Promise<void> = Promise.resolve();
  let buffer = "";
  const onLine = (line: string): void => {
    const text = line.trim();
    if (!text) return;
    queue = queue.then(async () => {
      let reply: unknown = null;
      try {
        reply = await handleMcpMessage(JSON.parse(text), call, mode);
      } catch (err) {
        reply = err instanceof SyntaxError
          ? rpcError(null, PARSE_ERROR, "Parse error")
          : rpcError(null, INTERNAL_ERROR, "Internal error");
      }
      if (reply !== null) process.stdout.write(`${JSON.stringify(reply)}\n`);
    });
  };
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk: string) => {
    buffer += chunk;
    let newline = buffer.indexOf("\n");
    while (newline !== -1) {
      onLine(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf("\n");
    }
  });
  process.stdin.on("end", () => {
    void queue.then(() => process.exit(0));
  });
  process.stdin.resume();
}
