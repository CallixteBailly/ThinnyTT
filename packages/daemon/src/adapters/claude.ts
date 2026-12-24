import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { AgentAvailability, AgentCapabilities, SessionMessage } from "@thinnytt/shared";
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
  type AgentSkillRoot,
  type DiscoveredSession,
  type ImportedMessage,
  type McpServerSpec,
  type SessionOpening,
  type StartTurnOptions,
  type InlineSubagent,
  type TurnHandle,
  type TurnResult,
} from "./types";
import { agentEnvironment, claudeCompactionReport, compactEnv } from "./types";

/**
 * The native id of a subagent of Claude Code: the folder of the project, the session of its
 * mother, then the name of its file in `subagents/`. Built to refuse a path that escapes.
 */
export const SIDECHAIN_ID = /^([A-Za-z0-9._-]+)\/([A-Za-z0-9-]+)\/agent-([a-z0-9]+)$/;

/** What the call of a mother says of the subagent it launches. */
export interface Spawn {
  /** The id of the `tool_use` block, the one the result line answers. */
  toolUseId: string | null;
  /** The short brief the agent wrote for it: what names the subagent in the lists. */
  description: string;
  /** The definition used to launch it. */
  subagentType: string | null;
  /** The full instruction, equal to the first user text of the file of the subagent. */
  prompt: string | null;
}

/** The result line of a spawn call, as the mother keeps it: it names the agent that ran. */
export interface SpawnResult {
  toolUseId: string | null;
  text: string;
  /** The agent named by `toolUseResult.agentId`, the one in the name of the file. */
  agentId: string | null;
}

/** A mother read whole in a project folder: its summary and what names its sidechains. */
interface MotherFileShape {
  session: DiscoveredSession;
  spawns: Spawn[];
  results: SpawnResult[];
  slug: string;
  fileName: string;
}

/** What a `tool_use` named Agent (or Task, on older installs) says of the subagent it launches. Null for any other tool. */
export function spawnOf(
  toolName: string,
  input: unknown,
): { description: string; subagentType: string | null; prompt: string | null } | null {
  if (toolName !== "Agent" && toolName !== "Task") return null;
  if (!input || typeof input !== "object") return null;
  const obj = input as Record<string, unknown>;
  const description = typeof obj.description === "string" ? obj.description : "";
  const prompt = typeof obj.prompt === "string" && obj.prompt.length > 0 ? obj.prompt : null;
  // Neither a brief nor an instruction: not a launch of subagent, whatever the name of the tool.
  if (!description && !prompt) return null;
  const subagentType =
    typeof obj.subagent_type === "string" && obj.subagent_type.trim().length > 0 ? obj.subagent_type.trim() : null;
  return { description, subagentType, prompt };
}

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
  /** The home Claude Code keeps its settings under. Defaults to the home of the daemon; a test gives a false one. */
  home?: string;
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
  pluginDirs?: readonly string[];
  mcpServers?: readonly McpServerSpec[];
  /** Tools kept away from the agent: whole MCP servers, named `mcp__<server>`. */
  deniedTools?: readonly string[];
  subagents?: readonly InlineSubagent[];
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
  if (input.subagents?.length) {
    // Leave room for the order, MCP arguments and environment in the process argument limit.
    const maxBytes = 120_000;
    const entries: string[] = [];
    let bytes = 2;
    for (const item of input.subagents) {
      const entry = `${JSON.stringify(item.slug)}:${JSON.stringify({
        description: item.description,
        prompt: item.prompt,
        ...(item.tools?.length ? { tools: item.tools } : {}),
        ...(item.model ? { model: item.model } : {}),
      })}`;
      const entryBytes = Buffer.byteLength(entry) + Number(entries.length > 0);
      if (bytes + entryBytes > maxBytes) break;
      entries.push(entry);
      bytes += entryBytes;
    }
    if (entries.length > 0) args.push("--agents", `{${entries.join(",")}}`);
  }
  for (const dir of input.pluginDirs ?? []) args.push("--plugin-dir", dir);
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
  /** One flag, one line read in this source. */
  public readonly capabilities: AgentCapabilities = {
    discovery: true, // reads the transcripts of the projects folder (discoverSessions, this.projectsDir).
    resume: true, // continues a session by `--resume <id>` (buildClaudeArgs).
    streaming: true, // gives the text as it is written (`--include-partial-messages`, text_delta).
    thinking: true, // gives the reasoning apart from the answer (thinking_delta).
    approvals: true, // its events of hooks open an approval (POST /hooks/claude, ingestHookEvent).
    contextGauge: false, // reports no gauge of its context window.
    usage: true, // says the tokens of the final record (parseTurnUsage in handleStreamLine).
    mcpServers: true, // hands the servers of a turn over by `--mcp-config` (buildClaudeArgs).
    deniedTools: true, // keeps the denied tools away by `--disallowedTools` (buildClaudeArgs).
    skills: true, // loads the SKILL.md of the .claude/skills folders (skills.ts, skillRoots).
    unattended: true, // runs a whole turn alone (`--permission-mode bypassPermissions`).
    selfSufficient: false, // needs the Claude Code binary installed (startOrContinueTurn).
  };
  /** Hands the definitions of subagents over by `--agents` (buildClaudeArgs). */
  public readonly acceptsInlineSubagents = true;
  /** Takes the folders of plugins the marketplace installs (`--plugin-dir`, buildClaudeArgs). */
  public acceptsPluginDirs(): boolean {
    return true;
  }
  /** Takes the server of the daemon reduced to the tools of authoring (`--mcp-config`, buildClaudeArgs). */
  public acceptsAuthoringTools(): boolean {
    return true;
  }
  private readonly getBinary: () => string;
  private readonly projectsDir: string;
  private readonly home: string;

  constructor(options: ClaudeAdapterOptions = {}) {
    this.getBinary = options.getBinary ?? (() => "claude");
    this.home = options.home ?? homedir();
    this.projectsDir = options.projectsDir ?? join(this.home, ".claude", "projects");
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

  /**
   * The model ids Claude Code keeps in its own settings, its default first. Read from
   * `.claude/settings.json` of the home alone: model identifiers, never a token nor a key.
   * Empty when the file is missing or unreadable.
   */
  public localModels(): string[] {
    const models: string[] = [];
    try {
      const path = join(this.home, ".claude", "settings.json");
      if (!existsSync(path)) return models;
      const data = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
      if (typeof data.model === "string") models.push(data.model);
      const envObj = data.env as Record<string, unknown> | undefined;
      if (envObj && typeof envObj === "object") {
        for (const k of [
          "ANTHROPIC_MODEL",
          "ANTHROPIC_DEFAULT_SONNET_MODEL",
          "ANTHROPIC_DEFAULT_OPUS_MODEL",
          "ANTHROPIC_DEFAULT_HAIKU_MODEL",
        ]) {
          const val = envObj[k];
          if (typeof val === "string" && val.trim()) {
            models.push(val);
          }
        }
      }
    } catch {
      // Ignore unreadable local config
    }
    return models;
  }

  /**
   * The folders of skills Claude Code reads beside the shared `.agents/skills`: those of the
   * project hide those of the user when they share a name. Folders only, named here alone.
   */
  public skillRoots(cwd: string, home: string): AgentSkillRoot[] {
    return [
      { origin: "project", scope: "claude", dir: join(cwd, ".claude", "skills") },
      { origin: "user", scope: "claude", dir: join(home, ".claude", "skills") },
    ];
  }

  /**
   * The files where Claude Code keeps a key or a token, under the home given. Named here alone:
   * no file outside the adapters decides on them. The settings file of the home counts (Ruling
   * P4-d): its env block may carry a key, and the daemon itself reads that block for the models.
   * A settings file inside a project stays an ordinary file of the project: it is never on this
   * list, which names the home alone.
   */
  public credentialFiles(home: string): string[] {
    return [
      join(home, ".claude.json"),
      join(home, ".claude", ".credentials.json"),
      join(home, ".claude", "settings.json"),
    ];
  }

  public async discoverSessions(): Promise<DiscoveredSession[]> {
    const results: DiscoveredSession[] = [];
    if (!existsSync(this.projectsDir)) return results;

    /** A mother read whole: its summary, and the calls and results that name its sidechains. */
    const mothers: MotherFileShape[] = [];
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
          const parsed = this.parseJsonl(filePath, fileName);
          if (parsed.session) {
            mothers.push({
              session: parsed.session,
              spawns: parsed.spawns,
              results: parsed.results,
              slug: dirEntry.name,
              fileName,
            });
          }
        }
      }
    } catch {
      return results;
    }

    // The window counts the mothers alone: a mother kept brings its sidechains with it.
    mothers.sort((a, b) => (b.session.updatedAt > a.session.updatedAt ? 1 : -1));
    for (const mother of mothers.slice(0, 100)) {
      results.push(mother.session);
      results.push(...this.sidechainsOf(mother));
    }
    return results;
  }

  /** The sidechains of one mother, read in the folder of its session: `<slug>/<sessionId>/subagents/agent-<id>.jsonl`. */
  private sidechainsOf(mother: MotherFileShape): DiscoveredSession[] {
    const sessionId = basename(mother.fileName, ".jsonl");
    const subagentsDir = join(this.projectsDir, mother.slug, sessionId, "subagents");
    let entries: string[] = [];
    try {
      entries = readdirSync(subagentsDir).filter((f) => f.startsWith("agent-") && f.endsWith(".jsonl"));
    } catch {
      return [];
    }
    const children: DiscoveredSession[] = [];
    for (const fileName of entries) {
      const agentId = fileName.slice("agent-".length, -".jsonl".length);
      if (!agentId) continue;
      const child = this.sidechainSummary(
        join(subagentsDir, fileName),
        mother.slug,
        sessionId,
        agentId,
        mother.spawns,
        mother.results,
      );
      if (child) children.push(child);
    }
    return children;
  }

  /**
   * A file of sidechain read as a subagent of the session of its folder. The call that launched it
   * is found first by the `agentId` its result line names (the one in the name of the file), then
   * by the equality of the first user text of the file with the `prompt` of a call.
   */
  private sidechainSummary(
    filePath: string,
    slug: string,
    sessionId: string,
    agentId: string,
    spawns: readonly Spawn[],
    results: readonly SpawnResult[],
  ): DiscoveredSession | null {
    const nativeSessionId = `${slug}/${sessionId}/agent-${agentId}`;
    if (!SIDECHAIN_ID.test(nativeSessionId)) return null;
    try {
      const stats = statSync(filePath);
      if (stats.size === 0) return null;
      const raw = readFileSync(filePath, "utf8");
      const lines = raw.split("\n").filter((l) => l.trim().length > 0);
      if (lines.length === 0) return null;

      let firstText: string | null = null;
      let cwd = "";
      let completed = false;
      let lastSummary = "";
      let createdAt = stats.birthtime.toISOString();
      let updatedAt = stats.mtime.toISOString();

      for (let i = 0; i < lines.length; i++) {
        const record = this.safeJsonParse(lines[i]!);
        if (!record) continue;
        if (i === 0 && record.timestamp) {
          createdAt = normalizeTimestamp(record.timestamp, createdAt);
        }
        if (record.timestamp) {
          const ts = normalizeTimestamp(record.timestamp, updatedAt);
          if (ts > updatedAt) updatedAt = ts;
        }
        if (!cwd && typeof record.cwd === "string" && record.cwd) {
          cwd = record.cwd;
        }
        if (!firstText && record.type === "user") {
          const msgObj = record.message as Record<string, unknown> | undefined;
          const text = extractTextFromContent(msgObj?.content ?? record.content);
          if (text) {
            firstText = text;
          }
        } else if (firstText && record.type === "assistant") {
          // An assistant line after the first user line: the subagent answered. The last of
          // these lines stays.
          completed = true;
          const msgObj = record.message as Record<string, unknown> | undefined;
          const text = extractTextFromContent(msgObj?.content ?? record.content);
          if (text) {
            lastSummary = summarizeTurnOutput(text, 160);
          }
        }
      }

      // The first user text of the file is the brief the subagent was given: the second way to
      // find the call that launched it, and the title when the call named no task.
      let spawn: Spawn | null = null;
      const named = results.find((result) => result.agentId === agentId);
      if (named?.toolUseId) {
        spawn = spawns.find((candidate) => candidate.toolUseId === named.toolUseId) ?? null;
      }
      if (!spawn && firstText) {
        spawn = spawns.find((candidate) => candidate.prompt !== null && candidate.prompt === firstText) ?? null;
      }

      const task = spawn && spawn.description.length > 0 ? spawn.description : null;
      if (!cwd) {
        cwd = homedir();
      }

      return {
        agentType: "claude",
        nativeSessionId,
        cwd,
        title: task
          ? truncateSummary(task, 90)
          : firstText
            ? truncateSummary(firstText, 80)
            : `Claude subagent ${agentId.slice(0, 8)}`,
        titleSource: task ? "agent" : "placeholder",
        status: completed ? "completed" : "idle",
        lastSummary: lastSummary || "Discovered Claude Code session",
        createdAt,
        updatedAt,
        archivedAt: null,
        child: true,
        parentNativeId: sessionId,
        subagentType: spawn?.subagentType ?? null,
        subagentTask: task,
      };
    } catch {
      return null;
    }
  }

  /** The text of the first user line of a transcript: the brief a sidechain was given. Null when none. */
  private firstTextOf(filePath: string): string | null {
    try {
      const raw = readFileSync(filePath, "utf8");
      for (const line of raw.split("\n")) {
        if (line.trim().length === 0) continue;
        const record = this.safeJsonParse(line);
        if (!record || record.type !== "user") continue;
        const msgObj = record.message as Record<string, unknown> | undefined;
        const text = extractTextFromContent(msgObj?.content ?? record.content);
        if (text) return text;
      }
    } catch {
      return null;
    }
    return null;
  }

  private parseJsonl(filePath: string, fileName: string): {
    session: DiscoveredSession | null;
    spawns: Spawn[];
    results: SpawnResult[];
  } {
    const spawns: Spawn[] = [];
    const results: SpawnResult[] = [];
    try {
      const stats = statSync(filePath);
      if (stats.size === 0) return { session: null, spawns, results };
      const raw = readFileSync(filePath, "utf8");
      const lines = raw.split("\n").filter((l) => l.trim().length > 0);
      if (lines.length === 0) return { session: null, spawns, results };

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
          // A sidechain line belongs to the child: it never names the mother.
          if (record.isSidechain === true) continue;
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
          if (record.isSidechain === true) continue;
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

      // The calls of subagents and the results that name them, anywhere in the file. Only the
      // lines that can hold one are parsed.
      for (const line of lines) {
        if (!line.includes('"tool_use"') && !line.includes('"toolUseResult"')) continue;
        const record = this.safeJsonParse(line);
        if (!record || record.isSidechain === true) continue;
        const msgObj = record.message as Record<string, unknown> | undefined;
        const content = msgObj?.content;
        if (Array.isArray(content)) {
          for (const block of content) {
            if (!block || typeof block !== "object") continue;
            const b = block as Record<string, unknown>;
            if (b.type === "tool_use") {
              const spawn = spawnOf(typeof b.name === "string" ? b.name : "", b.input);
              if (spawn) {
                spawns.push({
                  toolUseId: typeof b.id === "string" ? b.id : null,
                  description: spawn.description,
                  subagentType: spawn.subagentType,
                  prompt: spawn.prompt,
                });
              }
            }
          }
        }
        const tur = record.toolUseResult;
        if (tur && typeof tur === "object") {
          const agentId = (tur as Record<string, unknown>).agentId;
          if (typeof agentId === "string" && agentId) {
            let toolUseId: string | null = null;
            let text = "";
            if (Array.isArray(content)) {
              for (const block of content) {
                if (!block || typeof block !== "object") continue;
                const b = block as Record<string, unknown>;
                if (b.type === "tool_result") {
                  if (typeof b.tool_use_id === "string") toolUseId = b.tool_use_id;
                  text = extractTextFromContent(b.content);
                  break;
                }
              }
            }
            results.push({ toolUseId, text, agentId });
          }
        }
      }

      if (!cwd) {
        cwd = homedir();
      }

      return {
        session: {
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
        },
        spawns,
        results,
      };
    } catch {
      return { session: null, spawns, results };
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
    // The lines of a sidechain carry isSidechain true in their own file: they are skipped only
    // when the transcript of a mother is read, where they belong to the child.
    const readingSidechain = SIDECHAIN_ID.test(nativeSessionId);
    try {
      const raw = readFileSync(targetFile, "utf8");
      for (const line of raw.split("\n")) {
        if (line.trim().length === 0) continue;
        const record = this.safeJsonParse(line);
        if (!record || record.type !== "user") continue;
        if (!readingSidechain && record.isSidechain === true) continue;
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
  ): Promise<ImportedMessage[]> {
    if (!existsSync(this.projectsDir)) return [];
    const targetFile = this.findJsonlFile(nativeSessionId);
    if (!targetFile) return [];

    try {
      const raw = readFileSync(targetFile, "utf8");
      const lines = raw.split("\n").filter((l) => l.trim().length > 0);
      const messages: ImportedMessage[] = [];
      // The lines of a sidechain carry isSidechain true in their own file: they are skipped only
      // when the transcript of a mother is read, where they belong to the child.
      const readingSidechain = SIDECHAIN_ID.test(nativeSessionId);
      const children = readingSidechain ? null : this.childIdsOf(targetFile, lines);

      for (const line of lines) {
        const record = this.safeJsonParse(line);
        if (!record) continue;
        if (!readingSidechain && record.isSidechain === true) continue;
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
                const callId = typeof b.id === "string" ? b.id : null;
                const spawn = spawnOf(b.name, b.input);
                let childNativeId: string | null = null;
                if (spawn && children) {
                  childNativeId =
                    (callId ? children.byCallId.get(callId) : undefined) ??
                    (spawn.prompt ? children.byPrompt.get(spawn.prompt) ?? null : null);
                }
                messages.push({
                  role: "tool",
                  kind: "tool_call",
                  content: `Tool: ${b.name}`,
                  toolName: b.name,
                  toolInput: b.input ? JSON.stringify(b.input) : null,
                  toolStatus: "running",
                  toolCallId: callId,
                  childNativeId,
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

  /**
   * The sidechains of a mother, by the id of the call that launched them and by the prompt it
   * gave: the native id of each file of `subagents/`. A call whose result names an `agentId` is
   * answered first, the equality of the prompt comes second.
   */
  private childIdsOf(
    motherFile: string,
    motherLines: readonly string[],
  ): { byCallId: Map<string, string>; byPrompt: Map<string, string> } {
    const byCallId = new Map<string, string>();
    const byPrompt = new Map<string, string>();
    const slug = basename(dirname(motherFile));
    const sessionId = basename(motherFile, ".jsonl");
    const subagentsDir = join(dirname(motherFile), sessionId, "subagents");
    if (!existsSync(subagentsDir)) return { byCallId, byPrompt };
    const nativeIdByAgentId = new Map<string, string>();
    let entries: string[] = [];
    try {
      entries = readdirSync(subagentsDir);
    } catch {
      return { byCallId, byPrompt };
    }
    for (const fileName of entries) {
      if (!fileName.startsWith("agent-") || !fileName.endsWith(".jsonl")) continue;
      const agentId = fileName.slice("agent-".length, -".jsonl".length);
      if (!agentId) continue;
      const nativeId = `${slug}/${sessionId}/agent-${agentId}`;
      nativeIdByAgentId.set(agentId, nativeId);
      const text = this.firstTextOf(join(subagentsDir, fileName));
      if (text && !byPrompt.has(text)) byPrompt.set(text, nativeId);
    }
    for (const line of motherLines) {
      if (!line.includes('"toolUseResult"')) continue;
      const record = this.safeJsonParse(line);
      if (!record) continue;
      const tur = record.toolUseResult;
      if (!tur || typeof tur !== "object") continue;
      const agentId = (tur as Record<string, unknown>).agentId;
      if (typeof agentId !== "string") continue;
      const nativeId = nativeIdByAgentId.get(agentId);
      if (!nativeId) continue;
      const msgObj = record.message as Record<string, unknown> | undefined;
      const content = msgObj?.content;
      if (!Array.isArray(content)) continue;
      for (const block of content) {
        if (!block || typeof block !== "object") continue;
        const b = block as Record<string, unknown>;
        if (b.type === "tool_result" && typeof b.tool_use_id === "string" && !byCallId.has(b.tool_use_id)) {
          byCallId.set(b.tool_use_id, nativeId);
        }
      }
    }
    return { byCallId, byPrompt };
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
    // A subagent is addressed by its path in the store: `<slug>/<sessionId>/agent-<agentId>`.
    const sidechain = SIDECHAIN_ID.exec(nativeSessionId);
    if (sidechain) {
      const [, slug, sessionId, agentId] = sidechain;
      if (!slug || !sessionId || !agentId || slug === "." || slug === "..") return null;
      const candidate = join(this.projectsDir, slug, sessionId, "subagents", `agent-${agentId}.jsonl`);
      return existsSync(candidate) ? candidate : null;
    }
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
        pluginDirs: opts.pluginDirs,
        subagents: opts.subagents,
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
