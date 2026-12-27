import type { AgentAvailability, AgentCapabilities, AgentType } from "@thinnytt/shared";
import {
  buildToolCallEvent,
  buildToolResultEvent,
  resolveBinaryPath,
  stringifyToolInput,
  summarizeTurnOutput,
  truncateSummary,
  type AgentAdapter,
  type DiscoveredSession,
  type McpServerSpec,
  type StartTurnOptions,
  type TurnCallbacks,
  type TurnHandle,
  type TurnResult,
} from "./types";
import { agentEnvironment } from "./types";

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id: number | string;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcNotification {
  jsonrpc: "2.0";
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: number | string;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export interface AcpPermissionOption {
  optionId: string;
  name?: string;
  kind?: string;
}

export interface AcpPermissionRequestParams {
  sessionId?: string;
  toolCall?: {
    toolCallId?: string;
    title?: string;
    kind?: string;
    rawInput?: Record<string, unknown>;
  };
  options?: AcpPermissionOption[];
  [key: string]: unknown;
}

export interface AcpPermissionDecision {
  decision: "allow" | "deny";
  optionId?: string;
}

export interface AcpClientOptions {
  command: string[];
  cwd?: string;
  env?: Record<string, string | undefined>;
  requestTimeoutMs?: number;
  onSessionUpdate?: (params: Record<string, unknown>) => void;
  onRequestPermission?: (
    params: AcpPermissionRequestParams,
  ) => Promise<AcpPermissionDecision | "allow" | "deny">;
  onStderr?: (chunk: string) => void;
  /**
   * Writes `env` on every server of MCP of a session, as an empty list of pairs: the spelling the
   * package `acp` validates, which refuses a server without it. The bridge of Hermes reads that
   * spelling alone; the one of ZCode reads both, so it is left out everywhere else.
   */
  mcpServersWithEnv?: boolean;
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** How long a compaction of the context is waited for at most: the bridge settles within 300 s, and starts first. */
export const COMPACT_WAIT_MS = 330_000;

export class AcpClient {
  private readonly proc: ReturnType<typeof Bun.spawn>;
  private readonly pending = new Map<number | string, PendingRpc>();
  private readonly requestTimeoutMs: number;
  private readonly onSessionUpdate?: (params: Record<string, unknown>) => void;
  private readonly onRequestPermission?: (
    params: AcpPermissionRequestParams,
  ) => Promise<AcpPermissionDecision | "allow" | "deny">;
  private readonly onStderr?: (chunk: string) => void;
  private readonly mcpServersWithEnv: boolean;
  private nextId = 1;
  private closed = false;

  constructor(options: AcpClientOptions) {
    if (options.command.length === 0) {
      throw new Error("AcpClient requires a non-empty command array");
    }
    this.requestTimeoutMs = options.requestTimeoutMs ?? 120_000;
    this.onSessionUpdate = options.onSessionUpdate;
    this.onRequestPermission = options.onRequestPermission;
    this.onStderr = options.onStderr;
    this.mcpServersWithEnv = options.mcpServersWithEnv === true;

    const mergedEnv = agentEnvironment(options.env);

    this.proc = Bun.spawn(options.command, {
      cwd: options.cwd,
      env: mergedEnv,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });

    void this.readStdoutLoop();
    void this.readStderrLoop();
    void this.proc.exited.then((code) => {
      if (!this.closed) {
        this.rejectAllPending(new Error(`ACP process exited unexpectedly with code ${code}`));
      }
    });
  }

  private writeJsonLine(payload: JsonRpcRequest | JsonRpcNotification | JsonRpcResponse): void {
    if (this.closed) {
      throw new Error("ACP client is closed");
    }
    const stdin = this.proc.stdin;
    if (!stdin || typeof stdin === "number") {
      throw new Error("ACP process stdin is not writable");
    }
    const line = `${JSON.stringify(payload)}\n`;
    stdin.write(line);
    if (typeof stdin.flush === "function") {
      stdin.flush();
    }
  }

  public request<T = Record<string, unknown>>(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs = this.requestTimeoutMs,
  ): Promise<T> {
    if (this.closed) {
      return Promise.reject(new Error("ACP client is closed"));
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`ACP request '${method}' timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: (val) => resolve(val as T),
        reject,
        timer,
      });

      try {
        this.writeJsonLine({
          jsonrpc: "2.0",
          id,
          method,
          params,
        });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  public notify(method: string, params?: Record<string, unknown>): void {
    this.writeJsonLine({
      jsonrpc: "2.0",
      method,
      params,
    });
  }

  public async initialize(clientInfo?: { name: string; version: string }): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>("initialize", {
      protocolVersion: 1,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      },
      clientInfo: clientInfo ?? { name: "thinnytt-daemon", version: "0.1.0" },
    });
  }

  /** The servers of a session as this client writes them on the wire. */
  private serversOnTheWire(mcpServers: StdioMcpServer[]): StdioMcpServer[] {
    return this.mcpServersWithEnv ? mcpServers.map((server) => ({ ...server, env: [] })) : mcpServers;
  }

  public async newSession(
    cwd: string,
    mcpServers: StdioMcpServer[] = [],
  ): Promise<{ sessionId: string; [key: string]: unknown }> {
    return this.request<{ sessionId: string; [key: string]: unknown }>("session/new", {
      cwd,
      mcpServers: this.serversOnTheWire(mcpServers),
    });
  }

  public async loadSession(
    sessionId: string,
    cwd: string,
    mcpServers: StdioMcpServer[] = [],
  ): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>("session/load", {
      sessionId,
      cwd,
      mcpServers: this.serversOnTheWire(mcpServers),
    });
  }

  public async prompt(
    sessionId: string,
    promptText: string,
  ): Promise<{ stopReason?: string; [key: string]: unknown }> {
    return this.request<{ stopReason?: string; [key: string]: unknown }>("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: promptText }],
    });
  }

  public cancel(sessionId: string): void {
    if (this.closed) return;
    try {
      this.notify("session/cancel", { sessionId });
    } catch {
      // Ignore write failure during shutdown
    }
  }

  /**
   * Asks the agent to compact the context of a session (an extension of the ZCode bridge: other
   * agents may not know it). Its own turn can take minutes, so the wait is longer than the others.
   */
  public compact(sessionId: string, timeoutMs = COMPACT_WAIT_MS): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>("session/compact", { sessionId }, timeoutMs);
  }

  /**
   * Switches the mode of authorization a session runs in (an extension of the ZCode bridge, which
   * the spec spells `session/set_mode`): `plan`, `build`, `edit`, `guarded` or `yolo`. The mode
   * becomes the mode of the session itself, in the store of the agent.
   */
  public setMode(sessionId: string, mode: string): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>("session/setMode", { sessionId, mode });
  }

  public async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.rejectAllPending(new Error("ACP client closed"));
    try {
      const stdin = this.proc.stdin;
      if (stdin && typeof stdin !== "number") {
        stdin.end();
      }
    } catch {
      // Ignore stdin close error
    }
    try {
      this.proc.kill();
    } catch {
      // Process may already have exited
    }
    await Promise.race([
      this.proc.exited,
      new Promise<void>((resolve) => setTimeout(resolve, 500)),
    ]);
  }

  private rejectAllPending(err: Error): void {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(err);
      this.pending.delete(id);
    }
  }

  private async readStdoutLoop(): Promise<void> {
    const stdout = this.proc.stdout;
    if (!stdout || typeof stdout === "number") return;
    const reader = stdout.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let newlineIdx = buffer.indexOf("\n");
        while (newlineIdx !== -1) {
          const line = buffer.slice(0, newlineIdx).trim();
          buffer = buffer.slice(newlineIdx + 1);
          if (line.length > 0) {
            this.handleIncomingLine(line);
          }
          newlineIdx = buffer.indexOf("\n");
        }
      }
      const tail = buffer.trim();
      if (tail.length > 0) {
        this.handleIncomingLine(tail);
      }
    } catch {
      // Stream ended
    } finally {
      reader.releaseLock();
    }
  }

  private async readStderrLoop(): Promise<void> {
    const stderr = this.proc.stderr;
    if (!stderr || typeof stderr === "number") return;
    const reader = stderr.getReader();
    const decoder = new TextDecoder();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const text = decoder.decode(value, { stream: true });
        if (text && this.onStderr) {
          this.onStderr(text);
        }
      }
    } catch {
      // Ignore stderr termination
    } finally {
      reader.releaseLock();
    }
  }

  private handleIncomingLine(line: string): void {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }

    const hasId = parsed.id !== undefined && parsed.id !== null;
    const method = typeof parsed.method === "string" ? parsed.method : null;

    // 1. Response to one of our outgoing requests
    if (hasId && !method) {
      const id = parsed.id as number | string;
      const pending = this.pending.get(id);
      if (!pending) return;
      this.pending.delete(id);
      clearTimeout(pending.timer);
      if (parsed.error && typeof parsed.error === "object") {
        const errObj = parsed.error as { code?: number; message?: string };
        pending.reject(
          new Error(`ACP RPC error (${errObj.code ?? -1}): ${errObj.message ?? "Unknown error"}`),
        );
      } else {
        pending.resolve(parsed.result);
      }
      return;
    }

    // 2. Incoming request from the agent (requires a JSON-RPC response)
    if (hasId && method) {
      const id = parsed.id as number | string;
      const params = (parsed.params ?? {}) as Record<string, unknown>;
      void this.handleAgentRequest(id, method, params);
      return;
    }

    // 3. Notification from the agent
    if (!hasId && method) {
      const params = (parsed.params ?? {}) as Record<string, unknown>;
      if (method === "session/update" && this.onSessionUpdate) {
        this.onSessionUpdate(params);
      }
    }
  }

  private async handleAgentRequest(
    id: number | string,
    method: string,
    params: Record<string, unknown>,
  ): Promise<void> {
    if (method === "session/request_permission") {
      const permParams = params as AcpPermissionRequestParams;
      try {
        let decision: "allow" | "deny" = "deny";
        let chosenOptionId: string | undefined;

        if (this.onRequestPermission) {
          const result = await this.onRequestPermission(permParams);
          if (typeof result === "string") {
            decision = result;
          } else {
            decision = result.decision;
            chosenOptionId = result.optionId;
          }
        }

        const options = Array.isArray(permParams.options) ? permParams.options : [];
        if (decision === "allow") {
          const allowOption =
            chosenOptionId ??
            options.find((opt) => opt.kind === "allow_once" || opt.kind === "allow_always")?.optionId ??
            options[0]?.optionId ??
            "allow";

          this.writeJsonLine({
            jsonrpc: "2.0",
            id,
            result: {
              outcome: {
                outcome: "selected",
                optionId: allowOption,
              },
            },
          });
        } else {
          const rejectOption = options.find(
            (opt) => opt.kind === "reject_once" || opt.kind === "reject_always",
          )?.optionId;
          this.writeJsonLine({
            jsonrpc: "2.0",
            id,
            result: {
              outcome: rejectOption
                ? { outcome: "selected", optionId: rejectOption }
                : { outcome: "cancelled" },
            },
          });
        }
      } catch (err) {
        if (!this.closed) {
          this.writeJsonLine({
            jsonrpc: "2.0",
            id,
            error: {
              code: -32603,
              message: err instanceof Error ? err.message : "Permission handler error",
            },
          });
        }
      }
      return;
    }

    if (!this.closed) {
      this.writeJsonLine({
        jsonrpc: "2.0",
        id,
        error: {
          code: -32601,
          message: `Method not supported by ThinnyTT client: ${method}`,
        },
      });
    }
  }
}

export interface AcpToolUpdate {
  toolCallId: string | null;
  title: string;
  kind: string | null;
  status: string | null;
  rawInput: unknown;
  rawOutput: unknown;
}

export type AcpUpdate =
  | { type: "text"; delta: string }
  | { type: "thinking"; delta: string }
  | { type: "tool_call"; update: AcpToolUpdate }
  | { type: "usage"; used: number; size: number }
  | { type: "none" };

function extractAcpChunkText(update: Record<string, unknown>): string | null {
  const content = update.content as Record<string, unknown> | string | undefined;
  if (typeof content === "string") return content;
  if (content && typeof content === "object" && typeof content.text === "string") {
    return content.text;
  }
  if (typeof update.text === "string") return update.text;
  return null;
}

/** Classifies one ACP session/update notification into text, reasoning or a tool lifecycle change. */
export function parseAcpUpdate(params: Record<string, unknown>): AcpUpdate {
  const update = (params.update ?? params) as Record<string, unknown>;
  const updateType =
    typeof update.sessionUpdate === "string"
      ? update.sessionUpdate
      : typeof update.type === "string"
        ? update.type
        : "";

  if (updateType === "agent_message_chunk" || updateType === "message_chunk" || updateType === "text") {
    const delta = extractAcpChunkText(update);
    return delta ? { type: "text", delta } : { type: "none" };
  }

  if (
    updateType === "agent_thought_chunk" ||
    updateType === "thought_chunk" ||
    updateType === "thinking" ||
    updateType === "reasoning"
  ) {
    const delta = extractAcpChunkText(update);
    return delta ? { type: "thinking", delta } : { type: "none" };
  }

  if (updateType === "usage_update") {
    // The context gauge of the session: what is used, and the window it lives in.
    const used = update.used;
    const size = update.size;
    if (typeof used === "number" && Number.isFinite(used) && typeof size === "number" && Number.isFinite(size)) {
      return { type: "usage", used, size };
    }
    return { type: "none" };
  }

  if (updateType === "tool_call" || updateType === "tool_call_update") {
    const title =
      typeof update.title === "string" && update.title.trim().length > 0
        ? update.title
        : typeof update.toolName === "string" && update.toolName.trim().length > 0
          ? update.toolName
          : typeof update.kind === "string" && update.kind.trim().length > 0
            ? update.kind
            : "tool";
    return {
      type: "tool_call",
      update: {
        toolCallId: typeof update.toolCallId === "string" ? update.toolCallId : null,
        title,
        kind: typeof update.kind === "string" ? update.kind : null,
        status: typeof update.status === "string" ? update.status : null,
        rawInput: update.rawInput ?? null,
        rawOutput: update.rawOutput ?? null,
      },
    };
  }

  return { type: "none" };
}

/**
 * Routes one ACP session update into the turn callbacks. Text goes to the answer stream,
 * reasoning to the thinking stream and tool notifications become a call card followed by
 * its result as soon as the agent reports one.
 */
export function applyAcpUpdate(
  update: AcpUpdate,
  callbacks: TurnCallbacks,
  chunks: string[],
  toolNames: Map<string, string>,
): void {
  if (update.type === "text") {
    chunks.push(update.delta);
    callbacks.onDelta?.(update.delta);
    return;
  }
  if (update.type === "thinking") {
    callbacks.onThinkingDelta?.(update.delta);
    return;
  }
  if (update.type === "usage") {
    callbacks.onContextUsage?.({ used: update.used, size: update.size });
    return;
  }
  if (update.type !== "tool_call") return;

  const { toolCallId, title, status, rawInput, rawOutput } = update.update;
  if (toolCallId) {
    toolNames.set(toolCallId, title);
  }
  const resolvedName = (toolCallId ? toolNames.get(toolCallId) : undefined) ?? title;
  const normalizedStatus = (status ?? "").trim().toLowerCase();
  const isTerminal = normalizedStatus !== "" && normalizedStatus !== "pending" && normalizedStatus !== "in_progress";
  const isError = normalizedStatus === "failed" || normalizedStatus === "error" || normalizedStatus === "cancelled";
  const hasOutput = rawOutput !== null && rawOutput !== undefined;

  callbacks.onMessage?.(
    buildToolCallEvent({
      toolName: resolvedName,
      toolInput: rawInput,
      toolCallId,
      status: !hasOutput && isTerminal ? (isError ? "failed" : "success") : "running",
    }),
  );
  if (hasOutput && isTerminal) {
    callbacks.onMessage?.(buildToolResultEvent({ toolName: resolvedName, toolCallId, output: rawOutput, isError }));
  }
}

export function extractAcpUpdateText(params: Record<string, unknown>): {
  delta: string | null;
  toolName: string | null;
  toolInput: string | null;
} {
  const update = parseAcpUpdate(params);
  if (update.type === "text") {
    return { delta: update.delta, toolName: null, toolInput: null };
  }
  if (update.type === "tool_call") {
    return {
      delta: null,
      toolName: update.update.title,
      toolInput: stringifyToolInput(update.update.rawInput),
    };
  }
  return { delta: null, toolName: null, toolInput: null };
}

/**
 * One server of MCP of a turn, in the shape the ACP protocol writes it
 * (`StdioMcpServer`): a name, the program to run, its arguments. `env` rides
 * only where `mcpServersWithEnv` asks for it.
 */
export interface StdioMcpServer {
  name: string;
  command: string;
  args: string[];
  env?: { name: string; value: string }[];
}

/**
 * The servers of a turn in the shape the ACP protocol writes them
 * (`StdioMcpServer`), with a copy of the args: the request the adapter sends
 * must not share the arrays of its caller. Shared with the adapters that drive
 * their own bridge (ZCode, Hermes).
 */
export function mcpServersForProtocol(servers: readonly McpServerSpec[] | undefined): StdioMcpServer[] {
  return (servers ?? []).map((server) => ({
    name: server.name,
    command: server.command,
    args: [...server.args],
  }));
}

export class AcpAgentAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  /** One flag, one line read in this source. */
  public readonly capabilities: AgentCapabilities = {
    discovery: false, // answers an empty list (discoverSessions).
    resume: true, // continues a session by session/load (startOrContinueTurn).
    streaming: true, // gives the text as it is written (agent_message_chunk through applyAcpUpdate).
    thinking: true, // gives the reasoning apart from the answer (agent_thought_chunk through applyAcpUpdate).
    approvals: true, // session/request_permission asked to the owner (onRequestPermission).
    contextGauge: true, // usage_update says how much of the window is used (parseAcpUpdate, applyAcpUpdate).
    usage: false, // the updates of this protocol carry no token usage.
    mcpServers: true, // the servers of the turn are written in session/new and session/load (startOrContinueTurn).
    deniedTools: false, // the tools denied are never applied.
    skills: false, // no folder of skills of the agent is read.
    unattended: true, // drives a whole session alone, headless (startOrContinueTurn).
    selfSufficient: false, // needs the command of the agent configured (startOrContinueTurn).
  };
  private readonly getCommand: () => string[];

  constructor(options?: { agentType?: AgentType; getCommand?: () => string[] }) {
    this.agentType = options?.agentType ?? "acp";
    this.getCommand =
      options?.getCommand ??
      (() => {
        const raw = process.env.THINNY_ACP_COMMAND?.trim() ?? "";
        return raw.length > 0 ? raw.split(/\s+/).filter(Boolean) : [];
      });
  }

  public async detect(): Promise<AgentAvailability> {
    const cmd = this.getCommand();
    if (cmd.length === 0) {
      return {
        agentType: this.agentType,
        installed: false,
        binaryPath: null,
        acpAvailable: false,
        version: null,
      };
    }
    const resolved = await resolveBinaryPath(cmd[0]!);
    return {
      agentType: this.agentType,
      installed: resolved !== null,
      binaryPath: resolved,
      acpAvailable: resolved !== null,
      version: null,
    };
  }

  public async discoverSessions(): Promise<DiscoveredSession[]> {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): {
    handle: TurnHandle;
    resultPromise: Promise<TurnResult>;
  } {
    let client: AcpClient | null = null;
    let activeAcpSessionId: string | null = opts.nativeSessionId;
    let cancelled = false;

    const cancel = async (): Promise<void> => {
      cancelled = true;
      if (client && activeAcpSessionId) {
        client.cancel(activeAcpSessionId);
      }
      if (client) {
        await client.close();
      }
    };

    const resultPromise = (async (): Promise<TurnResult> => {
      const cmd = this.getCommand();
      if (cmd.length === 0) {
        return {
          ok: false,
          nativeSessionId: opts.nativeSessionId,
          outputText: "",
          summary: "ACP agent command is not configured",
          error: "ACP agent command is not configured (set THINNY_ACP_COMMAND)",
        };
      }

      const chunks: string[] = [];
      const toolNames = new Map<string, string>();
      // The servers of MCP the turn carries (the daemon's Computer Use today), in the shape of the protocol.
      const mcpServers = mcpServersForProtocol(opts.mcpServers);
      try {
        client = new AcpClient({
          command: cmd,
          cwd: opts.cwd,
          onSessionUpdate: (params) => {
            applyAcpUpdate(parseAcpUpdate(params), opts.callbacks, chunks, toolNames);
          },
          onRequestPermission: async (params) => {
            if (!opts.callbacks.onApprovalRequest) {
              return "deny";
            }
            const toolName = params.toolCall?.title ?? params.toolCall?.kind ?? "acp_permission";
            const description =
              params.toolCall?.title ??
              `ACP agent requested permission for ${toolName}`;
            return opts.callbacks.onApprovalRequest({
              toolName,
              description,
              payload: params as Record<string, unknown>,
            });
          },
        });

        await client.initialize();
        if (opts.nativeSessionId) {
          try {
            await client.loadSession(opts.nativeSessionId, opts.cwd, mcpServers);
            activeAcpSessionId = opts.nativeSessionId;
          } catch {
            const created = await client.newSession(opts.cwd, mcpServers);
            activeAcpSessionId = created.sessionId;
          }
        } else {
          const created = await client.newSession(opts.cwd, mcpServers);
          activeAcpSessionId = created.sessionId;
        }

        if (activeAcpSessionId) {
          opts.callbacks.onNativeSessionId?.(activeAcpSessionId);
        }

        await client.prompt(activeAcpSessionId!, opts.prompt);
        const outputText = chunks.join("").trim();
        return {
          ok: !cancelled,
          nativeSessionId: activeAcpSessionId,
          outputText,
          summary: summarizeTurnOutput(outputText || "Turn completed"),
          cancelled,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (cancelled) {
          return {
            ok: false,
            nativeSessionId: activeAcpSessionId,
            outputText: chunks.join("").trim(),
            summary: "Cancelled",
            cancelled: true,
          };
        }
        return {
          ok: false,
          nativeSessionId: activeAcpSessionId,
          outputText: chunks.join("").trim(),
          summary: truncateSummary(`Error: ${message}`),
          error: message,
        };
      } finally {
        if (client) {
          await client.close();
        }
      }
    })();

    return { handle: { cancel }, resultPromise };
  }
}
