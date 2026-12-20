import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { AgentAvailability, SessionMessage } from "@thinnytt/shared";
import {
  buildToolCallEvent,
  buildToolResultEvent,
  extractToolFilePaths,
  normalizeTimestamp,
  parseTurnUsage,
  readBinaryVersion,
  resolveBinaryPath,
  summarizeTurnOutput,
  truncateSummary,
  truncateToolOutput,
  type AgentAdapter,
  type DiscoveredSession,
  type McpServerSpec,
  type SessionOpening,
  type StartTurnOptions,
  type TurnHandle,
  type TurnResult,
} from "./types";
import { agentEnvironment, claudeCompactionReport, compactEnv } from "./types";

/** Per-turn stream state: streamed text, tool id to name mapping and what partial messages already carried. */
interface ClaudeTurnContext {
  chunks: string[];
  onSessionId: (sid: string) => void;
  onResult: (text: string, isError: boolean) => void;
  toolNames: Map<string, string>;
  streamedThinking: boolean;
}

export interface ClaudeAdapterOptions {
  getBinary?: () => string;
  projectsDir?: string;
}

function extractTextFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    if (typeof block === "string") {
      parts.push(block);
    } else if (block && typeof block === "object") {
      const obj = block as Record<string, unknown>;
      if (obj.type === "text" && typeof obj.text === "string") {
        parts.push(obj.text);
      }
    }
  }
  return parts.join("\n").trim();
}

/** The command line of one Claude Code turn. Built apart from the spawn so it can be read in a test. */
export function buildClaudeArgs(input: {
  binaryPath: string;
  prompt: string;
  model?: string | null;
  sessionId: string;
  /** `--resume` the session, or start it under `--session-id`. */
  resume: boolean;
  mcpServers?: readonly McpServerSpec[];
  /** Tools kept away from the agent: whole MCP servers, named `mcp__<server>`. */
  deniedTools?: readonly string[];
}): string[] {
  const args = [
    input.binaryPath,
    "-p",
    input.prompt,
    "--output-format",
    "stream-json",
    "--verbose",
    "--permission-mode",
    "bypassPermissions",
    // Emit text as it is produced (stream_event content_block_delta) so live progress
    // reaches the Control Panel instead of arriving as one block at the end.
    "--include-partial-messages",
  ];
  if (input.model && input.model.trim().length > 0) {
    args.push("--model", input.model.trim());
  }
  args.push(...(input.resume ? ["--resume", input.sessionId] : ["--session-id", input.sessionId]));
  if (input.mcpServers && input.mcpServers.length > 0) {
    // Each server is given as one JSON string, and its tools are all allowed up front. Both
    // options take several values, so they close the line.
    const mcpServers: Record<string, { type: "stdio"; command: string; args: string[] }> = {};
    for (const server of input.mcpServers) {
      mcpServers[server.name] = { type: "stdio", command: server.command, args: [...server.args] };
    }
    args.push("--mcp-config", JSON.stringify({ mcpServers }));
    args.push("--allowedTools", ...input.mcpServers.map((server) => `mcp__${server.name}`));
  }
  if (input.deniedTools && input.deniedTools.length > 0) {
    // Takes several values as well, so it closes the line, after `--allowedTools` has stopped at it.
    args.push("--disallowedTools", ...input.deniedTools);
  }
  return args;
}

export class ClaudeAdapter implements AgentAdapter {
  public readonly agentType = "claude" as const;
  public readonly acceptsMcpServers = true;
  public readonly acceptsDeniedTools = true;
  private readonly getBinary: () => string;
  private readonly projectsDir: string;

  constructor(options: ClaudeAdapterOptions = {}) {
    this.getBinary = options.getBinary ?? (() => "claude");
    this.projectsDir = options.projectsDir ?? join(homedir(), ".claude", "projects");
  }

  public async detect(): Promise<AgentAvailability> {
    const binaryPath = await resolveBinaryPath(this.getBinary());
    const version = binaryPath ? await readBinaryVersion(binaryPath, ["--version"]) : null;
    return {
      agentType: this.agentType,
      installed: binaryPath !== null,
      binaryPath,
      acpAvailable: false,
      version,
    };
  }

  public async discoverSessions(): Promise<DiscoveredSession[]> {
    const results: DiscoveredSession[] = [];
    if (!existsSync(this.projectsDir)) return results;

    try {
      const projectDirs = readdirSync(this.projectsDir, { withFileTypes: true });
      for (const dirEntry of projectDirs) {
        if (!dirEntry.isDirectory()) continue;
        const dirPath = join(this.projectsDir, dirEntry.name);
        let files: string[] = [];
        try {
          files = readdirSync(dirPath).filter((f) => f.endsWith(".jsonl"));
        } catch {
          continue;
        }

        for (const fileName of files) {
          const filePath = join(dirPath, fileName);
          const parsed = this.parseJsonlSummary(filePath, fileName);
          if (parsed) {
            results.push(parsed);
          }
        }
      }
    } catch {
      return results;
    }

    results.sort((a, b) => (b.updatedAt > a.updatedAt ? 1 : -1));
    return results.slice(0, 100);
  }

  private parseJsonlSummary(filePath: string, fileName: string): DiscoveredSession | null {
    try {
      const stats = statSync(filePath);
      if (stats.size === 0) return null;
      const raw = readFileSync(filePath, "utf8");
      const lines = raw.split("\n").filter((l) => l.trim().length > 0);
      if (lines.length === 0) return null;

      let sessionId = basename(fileName, ".jsonl");
      let cwd = "";
      let title = "";
      let lastSummary = "";
      let createdAt = stats.birthtime.toISOString();
      let updatedAt = stats.mtime.toISOString();

      const headCount = Math.min(lines.length, 40);
      for (let i = 0; i < headCount; i++) {
        const record = this.safeJsonParse(lines[i]!);
        if (!record) continue;
        if (typeof record.sessionId === "string" && record.sessionId) {
          sessionId = record.sessionId;
        } else if (typeof record.session_id === "string" && record.session_id) {
          sessionId = record.session_id;
        }
        if (!cwd && typeof record.cwd === "string" && record.cwd) {
          cwd = record.cwd;
        }
        if (i === 0 && record.timestamp) {
          createdAt = normalizeTimestamp(record.timestamp, createdAt);
        }
        if (!title && record.type === "user") {
          const msgObj = record.message as Record<string, unknown> | undefined;
          const text = extractTextFromContent(msgObj?.content ?? record.content);
          if (text) {
            title = truncateSummary(text, 80);
          }
        }
      }

      const tailStart = Math.max(0, lines.length - 40);
      for (let i = lines.length - 1; i >= tailStart; i--) {
        const record = this.safeJsonParse(lines[i]!);
        if (!record) continue;
        if (record.timestamp) {
          const ts = normalizeTimestamp(record.timestamp, updatedAt);
          if (ts > updatedAt) updatedAt = ts;
        }
        if (!cwd && typeof record.cwd === "string" && record.cwd) {
          cwd = record.cwd;
        }
        if (!lastSummary && (record.type === "assistant" || record.type === "result")) {
          const msgObj = record.message as Record<string, unknown> | undefined;
          const text =
            typeof record.result === "string"
              ? record.result
              : extractTextFromContent(msgObj?.content ?? record.content);
          if (text) {
            lastSummary = summarizeTurnOutput(text, 160);
          }
        }
      }

      if (!cwd) {
        cwd = homedir();
      }

      return {
        agentType: "claude",
        nativeSessionId: sessionId,
        cwd,
        title: title || `Claude session ${sessionId.slice(0, 8)}`,
        titleSource: "placeholder",
        status: "idle",
        lastSummary: lastSummary || "Discovered Claude Code session",
        createdAt,
        updatedAt,
        archivedAt: null,
      };
    } catch {
      return null;
    }
  }

  /**
   * What a session was given first: the first message of its owner in its record. Claude Code
   * keeps no parent there for a subagent: nothing is said of one. Null when the record is gone.
   */
  public async readSessionOpening(nativeSessionId: string): Promise<SessionOpening | null> {
    if (!existsSync(this.projectsDir)) return null;
    const targetFile = this.findJsonlFile(nativeSessionId);
    if (!targetFile) return null;
    try {
      const raw = readFileSync(targetFile, "utf8");
      for (const line of raw.split("\n")) {
        if (line.trim().length === 0) continue;
        const record = this.safeJsonParse(line);
        if (!record || record.type !== "user") continue;
        const msgObj = record.message as Record<string, unknown> | undefined;
        const text = extractTextFromContent(msgObj?.content ?? record.content);
        if (text) return { text, parentTitle: null };
      }
      return null;
    } catch {
      return null;
    }
  }

  public async loadDiscoveredMessages(
    nativeSessionId: string,
    _cwd: string,
  ): Promise<Array<Omit<SessionMessage, "id" | "sessionId">>> {
    if (!existsSync(this.projectsDir)) return [];
    const targetFile = this.findJsonlFile(nativeSessionId);
    if (!targetFile) return [];

    try {
      const raw = readFileSync(targetFile, "utf8");
      const lines = raw.split("\n").filter((l) => l.trim().length > 0);
      const messages: Array<Omit<SessionMessage, "id" | "sessionId">> = [];

      for (const line of lines) {
        const record = this.safeJsonParse(line);
        if (!record) continue;
        const createdAt = normalizeTimestamp(record.timestamp);
        if (record.type === "user") {
          const msgObj = record.message as Record<string, unknown> | undefined;
          const content = msgObj?.content ?? record.content;
          if (Array.isArray(content)) {
            for (const block of content) {
              if (!block || typeof block !== "object") continue;
              const b = block as Record<string, unknown>;
              if (b.type === "tool_result") {
                this.attachToolResult(messages, {
                  toolCallId: typeof b.tool_use_id === "string" ? b.tool_use_id : null,
                  output: b.content,
                  isError: b.is_error === true,
                  createdAt,
                });
              } else if (b.type === "text" && typeof b.text === "string" && b.text.trim()) {
                messages.push({ role: "user", content: b.text.trim(), toolName: null, toolInput: null, createdAt });
              }
            }
          } else {
            const text = extractTextFromContent(content);
            if (text) {
              messages.push({ role: "user", content: text, toolName: null, toolInput: null, createdAt });
            }
          }
        } else if (record.type === "assistant") {
          const msgObj = record.message as Record<string, unknown> | undefined;
          const content = msgObj?.content ?? record.content;
          if (Array.isArray(content)) {
            for (const block of content) {
              if (!block || typeof block !== "object") continue;
              const b = block as Record<string, unknown>;
              if (b.type === "thinking" && typeof b.thinking === "string" && b.thinking.trim()) {
                messages.push({
                  role: "assistant",
                  kind: "thinking",
                  content: b.thinking.trim(),
                  toolName: null,
                  toolInput: null,
                  createdAt,
                });
              } else if (b.type === "text" && typeof b.text === "string" && b.text.trim()) {
                messages.push({
                  role: "assistant",
                  content: b.text.trim(),
                  toolName: null,
                  toolInput: null,
                  createdAt,
                });
              } else if (b.type === "tool_use" && typeof b.name === "string") {
                messages.push({
                  role: "tool",
                  kind: "tool_call",
                  content: `Tool: ${b.name}`,
                  toolName: b.name,
                  toolInput: b.input ? JSON.stringify(b.input) : null,
                  toolStatus: "running",
                  toolCallId: typeof b.id === "string" ? b.id : null,
                  filePaths: extractToolFilePaths(b.name, b.input),
                  createdAt,
                });
              }
            }
          } else {
            const text = extractTextFromContent(content);
            if (text) {
              messages.push({
                role: "assistant",
                content: text,
                toolName: null,
                toolInput: null,
                createdAt,
              });
            }
          }
        }
      }
      // A tool call that never got its result (interrupted session) is not still running.
      for (const msg of messages) {
        if (msg.toolStatus === "running") {
          msg.toolStatus = null;
        }
      }
      return messages.slice(-200);
    } catch {
      return [];
    }
  }

  /** Folds a tool_result into its tool_call entry so history shows one card with the outcome. */
  private attachToolResult(
    messages: Array<Omit<SessionMessage, "id" | "sessionId">>,
    input: { toolCallId: string | null; output: unknown; isError: boolean; createdAt: string },
  ): void {
    if (input.toolCallId) {
      for (let i = messages.length - 1; i >= 0; i--) {
        const candidate = messages[i];
        if (candidate && candidate.toolCallId === input.toolCallId && candidate.kind === "tool_call") {
          candidate.toolStatus = input.isError ? "failed" : "success";
          candidate.toolOutput = truncateToolOutput(input.output);
          return;
        }
      }
    }
    messages.push({
      role: "tool",
      kind: "tool_result",
      content: `Tool result: ${input.isError ? "failed" : "success"}`,
      toolName: null,
      toolInput: null,
      toolStatus: input.isError ? "failed" : "success",
      toolOutput: truncateToolOutput(input.output),
      toolCallId: input.toolCallId,
      createdAt: input.createdAt,
    });
  }

  private findJsonlFile(nativeSessionId: string): string | null {
    try {
      const dirs = readdirSync(this.projectsDir, { withFileTypes: true });
      for (const dirEntry of dirs) {
        if (!dirEntry.isDirectory()) continue;
        const candidate = join(this.projectsDir, dirEntry.name, `${nativeSessionId}.jsonl`);
        if (existsSync(candidate)) {
          return candidate;
        }
      }
    } catch {
      return null;
    }
    return null;
  }

  public startOrContinueTurn(opts: StartTurnOptions): {
    handle: TurnHandle;
    resultPromise: Promise<TurnResult>;
  } {
    let proc: ReturnType<typeof Bun.spawn> | null = null;
    let cancelled = false;
    let resolvedNativeId = opts.nativeSessionId ?? crypto.randomUUID();

    const cancel = async (): Promise<void> => {
      cancelled = true;
      if (proc) {
        try {
          proc.kill("SIGTERM");
        } catch {
          // Ignore
        }
      }
    };

    const resultPromise = (async (): Promise<TurnResult> => {
      const binaryPath = await resolveBinaryPath(this.getBinary());
      if (!binaryPath) {
        return {
          ok: false,
          nativeSessionId: opts.nativeSessionId,
          outputText: "",
          summary: "Claude Code binary not found",
          error: `Claude Code binary '${this.getBinary()}' not found in PATH`,
        };
      }

      const args = buildClaudeArgs({
        binaryPath,
        prompt: opts.prompt,
        model: opts.model,
        sessionId: resolvedNativeId,
        resume: Boolean(opts.nativeSessionId),
        mcpServers: opts.mcpServers,
        deniedTools: opts.deniedTools,
      });
      if (!opts.nativeSessionId) {
        opts.callbacks.onNativeSessionId?.(resolvedNativeId);
      }

      let finalResultText = "";
      let isErrorResult = false;
      const ctx: ClaudeTurnContext = {
        chunks: [],
        onSessionId: (sid) => {
          resolvedNativeId = sid;
          opts.callbacks.onNativeSessionId?.(sid);
        },
        onResult: (resText, isErr) => {
          finalResultText = resText;
          isErrorResult = isErr;
        },
        toolNames: new Map(),
        streamedThinking: false,
      };
      const chunks = ctx.chunks;

      try {
        proc = Bun.spawn(args, {
          cwd: opts.cwd,
          // The key of the assistant stays with the daemon. The line of compaction of the context goes with the turn.
          env: agentEnvironment(compactEnv(opts.autoCompactPercent)),
          // stdin must be closed: a non-interactive "-p" run that inherits an open stdin can wait on it forever
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
        });

        const stderrPromise =
          proc.stderr && typeof proc.stderr !== "number"
            ? new Response(proc.stderr).text()
            : Promise.resolve("");

        if (proc.stdout && typeof proc.stdout !== "number") {
          const reader = proc.stdout.getReader();
          const decoder = new TextDecoder();
          let buffer = "";

          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              let nl = buffer.indexOf("\n");
              while (nl !== -1) {
                const line = buffer.slice(0, nl).trim();
                buffer = buffer.slice(nl + 1);
                if (line) {
                  this.handleStreamLine(line, opts, ctx);
                }
                nl = buffer.indexOf("\n");
              }
            }
            const tail = buffer.trim();
            if (tail) {
              this.handleStreamLine(tail, opts, ctx);
            }
          } finally {
            reader.releaseLock();
          }
        }

        const [exitCode, stderrText] = await Promise.all([proc.exited, stderrPromise]);

        if (cancelled) {
          return {
            ok: false,
            nativeSessionId: resolvedNativeId,
            outputText: (finalResultText || chunks.join("")).trim(),
            summary: "Cancelled",
            cancelled: true,
          };
        }

        const outputText = (finalResultText || chunks.join("")).trim();
        if (exitCode !== 0 || isErrorResult) {
          const errMsg = outputText || stderrText.trim() || `Claude exited with code ${exitCode}`;
          return {
            ok: false,
            nativeSessionId: resolvedNativeId,
            outputText,
            summary: truncateSummary(`Error: ${errMsg}`),
            error: errMsg,
          };
        }

        return {
          ok: true,
          nativeSessionId: resolvedNativeId,
          outputText,
          summary: summarizeTurnOutput(outputText || "Turn completed"),
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          nativeSessionId: resolvedNativeId,
          outputText: chunks.join("").trim(),
          summary: truncateSummary(`Error: ${message}`),
          error: message,
        };
      }
    })();

    return { handle: { cancel }, resultPromise };
  }

  private handleStreamLine(line: string, opts: StartTurnOptions, ctx: ClaudeTurnContext): void {
    const parsed = this.safeJsonParse(line);
    if (!parsed) {
      ctx.chunks.push(`${line}\n`);
      opts.callbacks.onDelta?.(`${line}\n`);
      return;
    }

    const sid =
      typeof parsed.session_id === "string"
        ? parsed.session_id
        : typeof parsed.sessionId === "string"
          ? parsed.sessionId
          : null;
    if (sid) {
      ctx.onSessionId(sid);
    }

    // Claude Code says itself when it compacted the context of the session: it goes in the transcript.
    const compacted = claudeCompactionReport(parsed);
    if (compacted) {
      opts.callbacks.onCompacted?.(compacted);
      return;
    }

    // Partial messages arrive as { type: "stream_event", event: { type: "content_block_delta", delta } }.
    if (parsed.type === "stream_event") {
      const event = parsed.event as Record<string, unknown> | undefined;
      if (!event) return;
      if (event.type === "content_block_start") {
        // Announce the tool as soon as its block opens so the Console shows it while the
        // arguments stream in. The complete assistant message below fills in the input.
        const block = event.content_block as Record<string, unknown> | undefined;
        if (block?.type === "tool_use" && typeof block.name === "string") {
          const toolCallId = typeof block.id === "string" ? block.id : null;
          if (toolCallId) ctx.toolNames.set(toolCallId, block.name);
          opts.callbacks.onMessage?.(
            buildToolCallEvent({ toolName: block.name, toolInput: block.input, toolCallId }),
          );
        }
        return;
      }
      if (event.type === "content_block_delta") {
        const deltaObj = event.delta as Record<string, unknown> | undefined;
        if (!deltaObj) return;
        if (deltaObj.type === "text_delta" && typeof deltaObj.text === "string" && deltaObj.text.length > 0) {
          ctx.chunks.push(deltaObj.text);
          opts.callbacks.onDelta?.(deltaObj.text);
        } else if (
          deltaObj.type === "thinking_delta" &&
          typeof deltaObj.thinking === "string" &&
          deltaObj.thinking.length > 0
        ) {
          ctx.streamedThinking = true;
          opts.callbacks.onThinkingDelta?.(deltaObj.thinking);
        }
        return;
      }
      return;
    }

    if (parsed.type === "content_block_delta") {
      const deltaObj = parsed.delta as Record<string, unknown> | undefined;
      if (deltaObj && typeof deltaObj.text === "string" && deltaObj.text.length > 0) {
        ctx.chunks.push(deltaObj.text);
        opts.callbacks.onDelta?.(deltaObj.text);
      } else if (deltaObj && typeof deltaObj.thinking === "string" && deltaObj.thinking.length > 0) {
        ctx.streamedThinking = true;
        opts.callbacks.onThinkingDelta?.(deltaObj.thinking);
      }
      return;
    }

    if (parsed.type === "assistant") {
      const msgObj = parsed.message as Record<string, unknown> | undefined;
      const content = msgObj?.content;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (!block || typeof block !== "object") continue;
          const b = block as Record<string, unknown>;
          if (b.type === "thinking") {
            // Already streamed token by token: only kept whole when partial messages were absent.
            if (!ctx.streamedThinking && typeof b.thinking === "string" && b.thinking.trim()) {
              opts.callbacks.onMessage?.({
                role: "assistant",
                kind: "thinking",
                content: b.thinking.trim(),
              });
            }
          } else if (b.type === "text" && typeof b.text === "string" && b.text.length > 0) {
            // With partial messages the same text was already streamed token by token:
            // appending it again would duplicate the answer. Only used when nothing was streamed.
            if (ctx.chunks.length === 0) {
              ctx.chunks.push(b.text);
              opts.callbacks.onDelta?.(b.text);
            }
          } else if (b.type === "tool_use" && typeof b.name === "string") {
            const toolCallId = typeof b.id === "string" ? b.id : null;
            if (toolCallId) ctx.toolNames.set(toolCallId, b.name);
            opts.callbacks.onMessage?.(
              buildToolCallEvent({ toolName: b.name, toolInput: b.input, toolCallId }),
            );
          }
        }
      }
      return;
    }

    // Tool outputs come back as user records holding one tool_result block per call.
    if (parsed.type === "user") {
      const msgObj = parsed.message as Record<string, unknown> | undefined;
      const content = msgObj?.content ?? parsed.content;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (!block || typeof block !== "object") continue;
          const b = block as Record<string, unknown>;
          if (b.type !== "tool_result") continue;
          const toolCallId = typeof b.tool_use_id === "string" ? b.tool_use_id : null;
          opts.callbacks.onMessage?.(
            buildToolResultEvent({
              toolName: (toolCallId ? ctx.toolNames.get(toolCallId) : undefined) ?? "tool",
              toolCallId,
              output: b.content,
              isError: b.is_error === true,
            }),
          );
        }
      }
      return;
    }

    if (parsed.type === "result") {
      const resText = typeof parsed.result === "string" ? parsed.result : "";
      const isErr = parsed.is_error === true;
      if (resText && ctx.chunks.length === 0) {
        ctx.chunks.push(resText);
        opts.callbacks.onDelta?.(resText);
      }
      // The final record carries what the whole turn consumed.
      const usage = parseTurnUsage(parsed);
      if (usage) opts.callbacks.onUsage?.(usage);
      ctx.onResult(resText, isErr);
    }
  }

  private safeJsonParse(line: string): Record<string, unknown> | null {
    try {
      const val = JSON.parse(line);
      return val && typeof val === "object" ? (val as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
}
