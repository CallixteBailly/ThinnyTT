/**
 * The client of MCP over stdio for the built-in agent: it starts the server of
 * a turn as a program, shakes hands with it (`initialize`, then the
 * notification `notifications/initialized`, then `tools/list`), and calls its
 * tools in JSON-RPC 2.0, one message per line on both sides, in the shapes the
 * server of the daemon answers in `computer-use-mcp.ts`. The stderr of the
 * server is read and dropped, its tail (cut to 500 characters) reported in the
 * error of a start that fails and in the error of the calls that stood when the
 * server died. Every request waits at most `timeoutMs` (30000 by default), and
 * the `signal` of the options ends every wait and closes the server when it
 * fires. The environment the server is started with is
 * `shellEnvironment(process.env)` of `command-policy.ts`: no key of the daemon
 * reaches it.
 */
import type { McpServerSpec } from "../adapters/types";
import { shellEnvironment } from "./command-policy";
import { clipOutputForModel } from "./tools/shell";
import type { AgentTool, AgentToolContext, AgentToolDecision, AgentToolResult } from "./types";

/** What a server says of its tool: a hint read next to the name of the tool, and never a verdict alone. */
export interface McpToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: McpToolAnnotations;
}

/** An image a tool answered, as the base64 the server gave. */
export interface McpImagePart {
  mimeType: string;
  data: string;
}

export interface McpCallOutcome {
  /** The text the tool answered, joined. */
  text: string;
  /** True when the tool answered with `isError`. */
  isError: boolean;
  /** The images the tool answered, in order. Empty for a server that answers text alone. */
  images?: McpImagePart[];
}

export interface McpClientOptions {
  /** Ends the waits and closes the server when it fires. */
  signal?: AbortSignal;
  /** The limit of a request, in milliseconds. 30000 by default. */
  timeoutMs?: number;
}

/** The newest version of the protocol the server of the daemon speaks, the one the client asks for. */
const REQUESTED_PROTOCOL_VERSION = "2025-06-18";

/** The limit of a request, when the caller gave none. */
const DEFAULT_TIMEOUT_MS = 30_000;

/** How long a program that paid no attention to TERM is given before it is killed for good. */
const KILL_GRACE_MS = 2_000;

/** The largest tail of stderr kept, for the errors that report it. */
const STDERR_TAIL_CHARS = 4_000;

/** The characters of stderr an error reports, as the review asked. */
const STDERR_NOTE_CHARS = 500;

/** What a wrapped tool answers when the turn was cancelled before the call went out. */
const CANCELLED_BEFORE_OUTPUT = "The turn was cancelled before the tool ran.";

/** What it answers when the call was in flight and the turn was cancelled during it. */
const CANCELLED_IN_FLIGHT_OUTPUT = "The turn was cancelled while the tool ran.";

/** The seconds a wait of `ms` lasts, as the error of a timeout says them: 200 gives "0.2". */
function secondsOf(ms: number): string {
  return String(ms / 1000);
}

/** The first non-empty line of a text, cut for the summary of a card. */
function firstLineOf(text: string, maxChars = 160): string {
  const line = text
    .split("\n")
    .map((part) => part.trim())
    .find((part) => part.length > 0);
  if (line === undefined || line.length <= maxChars) return line ?? "";
  return `${line.slice(0, maxChars - 3)}...`;
}

/** The pages of `tools/list` read at most: a server whose pages never end is not followed further. */
const TOOLS_LIST_PAGES_MAX = 16;

/** The annotations of a tool, kept when the server gives at least one; undefined when it gives none. */
function annotationsOf(raw: unknown): McpToolAnnotations | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  const read: McpToolAnnotations = {};
  if (typeof record.title === "string") read.title = record.title;
  if (record.readOnlyHint === true) read.readOnlyHint = true;
  if (record.destructiveHint === true) read.destructiveHint = true;
  return Object.keys(read).length > 0 ? read : undefined;
}

/** One entry of `tools/list`, read when it is one; null when it is not. */
function toolDefinitionOf(raw: unknown): McpToolDefinition | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.name !== "string" || record.name.length === 0) return null;
  const schema = record.inputSchema;
  const annotations = annotationsOf(record.annotations);
  return {
    name: record.name,
    description: typeof record.description === "string" ? record.description : "",
    inputSchema:
      schema && typeof schema === "object" && !Array.isArray(schema)
        ? (schema as Record<string, unknown>)
        : { type: "object", properties: {} },
    ...(annotations ? { annotations } : {}),
  };
}

/** The few powers the client needs of the process it started. */
interface ServerProcess {
  stdin: {
    write(data: string): unknown;
    flush(): unknown;
    end(): unknown;
  };
  stdout: ReadableStream<Uint8Array>;
  stderr: ReadableStream<Uint8Array>;
  kill(signal?: number | NodeJS.Signals): void;
  exited: Promise<number>;
}

/** One request that waits for its reply. */
interface PendingRequest {
  method: string;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** The server ended before it answered: its error already carries the tail of its stderr. */
class ServerEndedError extends Error {}

export class StdioMcpClient {
  private readonly spec: McpServerSpec;
  private readonly timeoutMs: number;
  private readonly proc: ServerProcess;
  private readonly signal: AbortSignal | null;
  private readonly pending = new Map<number, PendingRequest>();
  private toolsList: McpToolDefinition[] = [];
  private serverInformation: { name: string; version: string } | null = null;
  private nextId = 1;
  private closed = false;
  private abortListener: (() => void) | null = null;
  private stderrTail = "";
  /** Resolved once the reader of the stderr has drained the pipe, so an error of an exit can carry its last words. */
  private stderrEnded: Promise<void> = Promise.resolve();
  private resolveStderrEnded: () => void = () => undefined;

  private constructor(spec: McpServerSpec, proc: ServerProcess, timeoutMs: number, signal: AbortSignal | null) {
    this.spec = spec;
    this.proc = proc;
    this.timeoutMs = timeoutMs;
    this.signal = signal;
  }

  /** Starts the server, shakes hands with it and lists its tools. */
  static async start(spec: McpServerSpec, options: McpClientOptions = {}): Promise<StdioMcpClient> {
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    if (options.signal?.aborted) {
      throw new Error(`The MCP server "${spec.name}" was not started: its turn was already cancelled.`);
    }
    let proc: ServerProcess;
    try {
      proc = Bun.spawn([spec.command, ...spec.args], {
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
        env: shellEnvironment(process.env),
      });
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      throw new Error(
        `The MCP server "${spec.name}" could not start: the program "${spec.command}" could not be run (${why}).`,
      );
    }
    const client = new StdioMcpClient(spec, proc, timeoutMs, options.signal ?? null);
    client.listen();
    if (options.signal) {
      client.abortListener = () => {
        void client.close();
      };
      options.signal.addEventListener("abort", client.abortListener, { once: true });
    }
    try {
      await client.handshake();
    } catch (err) {
      // A start that fails closes what it opened, then tells the caller why.
      await client.close();
      if (err instanceof ServerEndedError) throw err;
      const why = err instanceof Error ? err.message : String(err);
      throw new Error(`The MCP server "${spec.name}" could not start: ${why}${client.stderrNote()}`);
    }
    return client;
  }

  /** What the server said of itself at the handshake, when it said it. */
  get serverInfo(): { name: string; version: string } | null {
    return this.serverInformation;
  }

  /** True once the server was closed, by `close()` or by its own end. */
  get isClosed(): boolean {
    return this.closed;
  }

  /** The tools the server holds, read once at the start. */
  get tools(): readonly McpToolDefinition[] {
    return this.toolsList;
  }

  /** Calls one tool of the server and reads what it answered, at most `timeoutMs` when given. */
  async callTool(name: string, args: Record<string, unknown>, timeoutMs?: number): Promise<McpCallOutcome> {
    if (this.closed) {
      throw new Error(`The tool "${name}" of the MCP server "${this.spec.name}" failed: the server was closed.`);
    }
    let result: unknown;
    try {
      result = await this.request("tools/call", { name, arguments: args }, timeoutMs);
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      throw new Error(`The tool "${name}" of the MCP server "${this.spec.name}" failed: ${why}`);
    }
    const record =
      result && typeof result === "object" && !Array.isArray(result) ? (result as Record<string, unknown>) : {};
    const content = Array.isArray(record.content) ? record.content : [];
    const parts: string[] = [];
    const images: McpImagePart[] = [];
    for (const raw of content) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      const part = raw as { type?: unknown; text?: unknown; mimeType?: unknown; data?: unknown };
      if (part.type === "text" && typeof part.text === "string") parts.push(part.text);
      if (part.type === "image" && typeof part.mimeType === "string" && typeof part.data === "string") {
        images.push({ mimeType: part.mimeType, data: part.data });
      }
    }
    // A server that answers text alone keeps the shape it always had.
    return { text: parts.join("\n"), isError: record.isError === true, ...(images.length > 0 ? { images } : {}) };
  }

  /**
   * Ends the server: the stdin is closed, then TERM, then KILL two seconds
   * later if it still stands. Every wait that stood is ended first. Calling
   * it twice is one close.
   */
  async close(): Promise<void> {
    if (this.closed) {
      try {
        await this.proc.exited;
      } catch {
        // A process that cannot be waited for is closed all the same.
      }
      return;
    }
    this.closed = true;
    this.detachSignal();
    this.failPending(new Error(`The MCP server "${this.spec.name}" was closed before it answered.`));
    try {
      this.proc.stdin.end();
    } catch {
      // The server was already gone.
    }
    try {
      this.proc.kill("SIGTERM");
    } catch {
      // The server was already gone.
    }
    const kill = setTimeout(() => {
      try {
        this.proc.kill("SIGKILL");
      } catch {
        // The server was already gone.
      }
    }, KILL_GRACE_MS);
    try {
      await this.proc.exited;
    } catch {
      // A process that cannot be waited for is closed all the same.
    }
    clearTimeout(kill);
  }

  // -------------------------------------------------------------------------
  // The handshake and the pipes.
  // -------------------------------------------------------------------------

  /** `initialize`, then the notification `notifications/initialized`, then the pages of `tools/list`. */
  private async handshake(): Promise<void> {
    const hello = await this.request("initialize", {
      protocolVersion: REQUESTED_PROTOCOL_VERSION,
      capabilities: { tools: {} },
      clientInfo: { name: "thinnytt", version: "1.0.0" },
    });
    this.readServerInfo(hello);
    // The notification that closes the handshake: the server answers nothing.
    this.notify("notifications/initialized");
    this.toolsList = await this.listTools();
  }

  /** The pages of `tools/list`, sixteen at most: a tool named twice is kept once. */
  private async listTools(): Promise<McpToolDefinition[]> {
    const read: McpToolDefinition[] = [];
    const seen = new Set<string>();
    let cursor: string | null = null;
    for (let page = 0; page < TOOLS_LIST_PAGES_MAX; page += 1) {
      const listing = await this.request("tools/list", cursor === null ? {} : { cursor });
      const record =
        listing && typeof listing === "object" && !Array.isArray(listing)
          ? (listing as { tools?: unknown; nextCursor?: unknown })
          : {};
      const tools = Array.isArray(record.tools) ? record.tools : [];
      for (const raw of tools) {
        const tool = toolDefinitionOf(raw);
        if (tool === null || seen.has(tool.name)) continue;
        seen.add(tool.name);
        read.push(tool);
      }
      cursor = typeof record.nextCursor === "string" && record.nextCursor.length > 0 ? record.nextCursor : null;
      if (cursor === null) break;
    }
    return read;
  }

  /** Keeps what the server said of itself: its name and its version, when it gave both. */
  private readServerInfo(hello: unknown): void {
    const record = hello && typeof hello === "object" && !Array.isArray(hello) ? (hello as { serverInfo?: unknown }) : {};
    const info = record.serverInfo;
    if (!info || typeof info !== "object" || Array.isArray(info)) return;
    const { name, version } = info as { name?: unknown; version?: unknown };
    if (typeof name === "string" && typeof version === "string") this.serverInformation = { name, version };
  }

  /** Watches the three pipes of the server for the whole of its life. */
  private listen(): void {
    this.stderrEnded = new Promise<void>((resolve) => {
      this.resolveStderrEnded = resolve;
    });
    void (async () => {
      // One line of stdout is one message of JSON-RPC 2.0: a reply, or a
      // notification of the server, which carries no id and is dropped.
      const reader = this.proc.stdout.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          for (;;) {
            const end = buffer.indexOf("\n");
            if (end < 0) break;
            const line = buffer.slice(0, end);
            buffer = buffer.slice(end + 1);
            if (line.trim().length > 0) this.receive(line);
          }
        }
      } catch {
        // The stream was torn down: the server is closing.
      }
    })();
    void (async () => {
      // The stderr is read and dropped, its tail kept for the errors that report it.
      const reader = this.proc.stderr.getReader();
      const decoder = new TextDecoder();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          this.stderrTail = (this.stderrTail + decoder.decode(value, { stream: true })).slice(-STDERR_TAIL_CHARS);
        }
      } catch {
        // The stream was torn down: the server is closing.
      } finally {
        this.resolveStderrEnded();
      }
    })();
    void (async () => {
      // A server that ends on its own leaves its callers with a word of why,
      // its last words on stderr among them.
      let code: number | null = null;
      try {
        code = await this.proc.exited;
      } catch {
        code = null;
      }
      if (this.closed) {
        // close() ended the waits that stood already; nothing new to say.
        this.failPending(new Error(`The MCP server "${this.spec.name}" was closed before it answered.`));
        return;
      }
      this.closed = true;
      this.detachSignal();
      // Give the reader of the stderr the moment it needs to drain the pipe,
      // so the error holds the last words of the server and not an empty tail.
      await Promise.race([this.stderrEnded, new Promise((resolve) => setTimeout(resolve, 100))]);
      this.failPending(
        new ServerEndedError(
          `The MCP server "${this.spec.name}" ended before it answered: the program "${this.spec.command}" exited with code ${code ?? "unknown"}.${this.stderrNote()}`,
        ),
      );
    })();
  }

  /** Handles one line of the stdout of the server. */
  private receive(line: string): void {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (!message || typeof message !== "object" || Array.isArray(message)) return;
    const record = message as { id?: unknown; result?: unknown; error?: unknown };
    if (record.id === undefined || record.id === null) return;
    const id = typeof record.id === "number" ? record.id : Number(record.id);
    if (!Number.isInteger(id)) return;
    const waiting = this.pending.get(id);
    if (!waiting) return;
    this.pending.delete(id);
    clearTimeout(waiting.timer);
    if (record.error && typeof record.error === "object") {
      const error = record.error as { code?: unknown; message?: unknown };
      const why =
        typeof error.message === "string" && error.message.length > 0
          ? error.message
          : `JSON-RPC error ${String(error.code ?? "unknown")}`;
      waiting.reject(
        new Error(`The MCP server "${this.spec.name}" answered an error for "${waiting.method}": ${why}`),
      );
      return;
    }
    waiting.resolve(record.result);
  }

  // -------------------------------------------------------------------------
  // Writing, waiting, ending.
  // -------------------------------------------------------------------------

  /** Sends one request and waits for its reply, at most `timeoutMs` (that of the client when none is given). */
  private request(method: string, params: Record<string, unknown>, timeoutMs: number = this.timeoutMs): Promise<unknown> {
    const id = this.nextId;
    this.nextId += 1;
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`The MCP server "${this.spec.name}" did not answer "${method}" after ${secondsOf(timeoutMs)} s.`));
      }, timeoutMs);
      this.pending.set(id, { method, resolve, reject, timer });
      try {
        this.write({ jsonrpc: "2.0", id, method, params });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        const why = err instanceof Error ? err.message : String(err);
        reject(new Error(`The MCP server "${this.spec.name}" could not be written to: ${why}`));
      }
    });
  }

  /** Sends one notification: no id, no answer. */
  private notify(method: string): void {
    try {
      this.write({ jsonrpc: "2.0", method });
    } catch {
      // The server is gone: the next request will say it.
    }
  }

  /** Writes one message as a line of JSON on the stdin of the server. */
  private write(message: unknown): void {
    this.proc.stdin.write(`${JSON.stringify(message)}\n`);
    this.proc.stdin.flush();
  }

  /** Ends every wait that stood, with the error given. */
  private failPending(error: Error): void {
    for (const [id, waiting] of this.pending) {
      this.pending.delete(id);
      clearTimeout(waiting.timer);
      waiting.reject(error);
    }
  }

  /** The last words of the server on stderr, cut to 500 characters, or "" when it wrote nothing. */
  private stderrNote(): string {
    const tail = this.stderrTail.trim();
    if (tail.length === 0) return "";
    const cut = tail.length > STDERR_NOTE_CHARS ? tail.slice(-STDERR_NOTE_CHARS) : tail;
    return ` It wrote on stderr: ${cut}`;
  }

  private detachSignal(): void {
    if (this.abortListener !== null) {
      this.signal?.removeEventListener("abort", this.abortListener);
      this.abortListener = null;
    }
  }
}

/** The name a tool of a server takes for the model: `mcp__<server>__<tool>`, as Claude Code writes it. Every character outside letters, digits and the underscore becomes an underscore, so a hyphen or a space of a name never reaches the model. */
export function mcpToolName(server: string, tool: string): string {
  const clean = (part: string): string => part.replace(/[^A-Za-z0-9_]/g, "_");
  return `mcp__${clean(server)}__${clean(tool)}`;
}

/** What a call of a tool settles to, so a race won by a cancellation never sees a rejection. */
type CallSettled =
  | { kind: "outcome"; outcome: McpCallOutcome }
  | { kind: "failure"; err: unknown }
  | { kind: "cancelled" };

/** What a call makes of its arguments before they leave: the arguments as they will be sent, or a refusal. */
export type McpPreparedArgs = { args: Record<string, unknown> } | { refusal: string };

/** What the caller of the wrapper may say about the tools it wraps. */
export interface McpToolsOptions {
  /**
   * Says, per tool of the server, whether the caller wants it asked before it
   * runs, and why: the reason in words when the tool asks, null when it runs.
   * Read at each decision, so a setting that moves during a turn applies to
   * the next call. Left out, every tool runs without approval, as before. The
   * definition of the tool is given beside its name: the caller reads what the
   * server annotated.
   */
  asks?: (toolName: string, tool: McpToolDefinition) => string | null;
  /**
   * Rewrites the arguments of a call before it leaves, or refuses the call: the
   * daemon gives one for a helper of ArtCraft, which must receive absolute paths
   * inside the folder of the turn. Left out, the arguments travel as written.
   */
  prepareArgs?: (tool: McpToolDefinition, args: Record<string, unknown>) => McpPreparedArgs;
}

/**
 * The tools of a client wrapped for the loop. A tool the caller asks for
 * decides `ask` with the reason given, and its `run` answers a failed result
 * in the words of the tool of shell unless it is given `approved === true`;
 * every other tool decides `run` and ignores `approved`: the server says what
 * it refuses. `run` reports a refusal or a failure as a result with
 * `ok: false`, never a throw. What the model reads is cut to what it can use,
 * the whole held for the page in `outputFull`, as the tool of shell does; a
 * call in flight fails at once when the signal of the context fires.
 */
export function mcpToolsOf(server: string, client: StdioMcpClient, options: McpToolsOptions = {}): AgentTool[] {
  return client.tools.map((tool): AgentTool => {
    const name = mcpToolName(server, tool.name);
    const asks = options.asks;
    const prepareArgs = options.prepareArgs;
    const cancelledResult = (output: string): AgentToolResult => ({
      ok: false,
      output,
      summary: `${name}: cancelled`,
    });
    /** The refusal a tool that asks answers when it is run without the approval it asked for, in the words of the tool of shell. */
    const refusalResult = (askReason: string): AgentToolResult => {
      const why = `Refused: the owner did not approve this call. ${askReason.replace(/^Asks: /, "")}`;
      return { ok: false, output: why, summary: `${name}: ${why}` };
    };
    return {
      name,
      description: tool.description.length > 0 ? tool.description : `A tool of the MCP server "${server}".`,
      parameters: tool.inputSchema,
      decide: (): AgentToolDecision => {
        const askReason = asks ? asks(tool.name, tool) : null;
        if (askReason !== null) {
          // The question is mandatory (Ruling P3-g): the mode "never" of the
          // session does not carry an action on the screen of the user
          // through, whatever thinnyApprovals says.
          return { decision: "ask", reason: askReason, mandatory: true };
        }
        return {
          decision: "run",
          reason: `The tool "${tool.name}" of the MCP server "${server}" runs at once: the server says what it refuses.`,
        };
      },
      run: async (args: Record<string, unknown>, ctx: AgentToolContext, approved = false): Promise<AgentToolResult> => {
        // The ask is read again here, at run time: a setting that moved between
        // the decision and the run still holds, and no call leaves without the
        // approval the tool asked for.
        const askReason = asks ? asks(tool.name, tool) : null;
        if (askReason !== null && approved !== true) return refusalResult(askReason);
        if (ctx.signal.aborted) return cancelledResult(CANCELLED_BEFORE_OUTPUT);
        let sentArgs = args;
        if (prepareArgs) {
          const prepared = prepareArgs(tool, args);
          if ("refusal" in prepared) {
            const why = `Refused: ${prepared.refusal}`;
            return { ok: false, output: why, summary: `${name}: ${why}` };
          }
          sentArgs = prepared.args;
        }
        const call = client.callTool(tool.name, sentArgs).then(
          (outcome): CallSettled => ({ kind: "outcome", outcome }),
          (err: unknown): CallSettled => ({ kind: "failure", err }),
        );
        let onAbort: (() => void) | null = null;
        const cancelled = new Promise<CallSettled>((resolve) => {
          onAbort = (): void => resolve({ kind: "cancelled" });
          ctx.signal.addEventListener("abort", onAbort, { once: true });
        });
        try {
          const raced = await Promise.race([call, cancelled]);
          if (raced.kind === "cancelled") return cancelledResult(CANCELLED_IN_FLIGHT_OUTPUT);
          if (raced.kind === "failure") {
            const why = raced.err instanceof Error ? raced.err.message : String(raced.err);
            return { ok: false, output: why, summary: `${name}: failed: ${firstLineOf(why)}` };
          }
          // The cut is counted from the answer of the server, what the page
          // cap removed included, so the note says what was truly dropped
          // from what the model reads.
          const cut = clipOutputForModel(raced.outcome.text, { sourceChars: raced.outcome.text.length });
          // An image cannot be shown in a session: the model is told it came, not what it holds.
          const imageCount = raced.outcome.images?.length ?? 0;
          const imageNote =
            imageCount > 0 ? `\n\n[The tool also answered ${imageCount} image${imageCount > 1 ? "s" : ""}, which this session does not show.]` : "";
          const output = imageNote.length > 0 ? `${cut.output}${imageNote}` : cut.output;
          const head = firstLineOf(raced.outcome.text);
          const tail = head.length > 0 ? `: ${head}` : "";
          const full = cut.outputFull !== undefined ? { outputFull: cut.outputFull } : {};
          if (raced.outcome.isError) {
            return {
              ok: false,
              output: cut.output.length > 0 ? cut.output : "The server answered no text.",
              summary: `${name}: failed${tail}`,
              ...full,
            };
          }
          return { ok: true, output, summary: `${name}: done${tail}`, ...full };
        } finally {
          if (onAbort !== null) ctx.signal.removeEventListener("abort", onAbort);
        }
      },
    };
  });
}
