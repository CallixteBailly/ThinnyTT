import { existsSync } from "node:fs";
import { ASSISTANT_KEY_VAR, reportTitle, splitTaskOutput } from "@thinnytt/shared";
import type {
  AgentApprovals,
  AgentAvailability,
  AgentCapabilities,
  AgentType,
  MessageKind,
  MessageRole,
  SessionMessage,
  SessionStatus,
  SessionTitleSource,
  ToolStatus,
  TurnUsage,
} from "@thinnytt/shared";
import type { AgentSkillRoot } from "../skills";

/** Re-exported so the adapters take it from this file, the one that declares the method. */
export type { AgentSkillRoot };

/**
 * The environment given to an agent: the daemon's own, without the key of its assistant, which
 * an agent has no business reading. The extra variables are added on top.
 */
export function agentEnvironment(
  extra?: Record<string, string | undefined>,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && name !== ASSISTANT_KEY_VAR) env[name] = value;
  }
  for (const [name, value] of Object.entries(extra ?? {})) {
    if (value !== undefined) env[name] = value;
  }
  return env;
}

/** The gauge of the context of a session, as an agent reports it: what is used, and the window. */
export interface ContextGauge {
  used: number;
  size: number;
}

/** What happened to the context of a session when it was compacted. */
export interface CompactionReport {
  /** Tokens of context before the compaction, when the agent said. */
  before: number | null;
  /** Tokens of context after it. Null when the agent said not, or when it failed. */
  after: number | null;
  /** Null when the context was compacted; else why it was not. */
  error: string | null;
}

/** The variable that makes Claude Code compact its context at a given share of its window. */
export const CLAUDE_COMPACT_PCT_VAR = "CLAUDE_AUTOCOMPACT_PCT_OVERRIDE";

/** The variables that tell an agent at which share of its window to compact its context. None when the rule of the agent stands. */
export function compactEnv(percent: number | null | undefined): Record<string, string> {
  if (percent === null || percent === undefined || !(percent >= 1) || !(percent <= 99)) return {};
  return { [CLAUDE_COMPACT_PCT_VAR]: String(Math.round(percent)) };
}

/**
 * Whether the context of a session must be compacted now that its turn ended. A compaction has
 * a floor of its own: one that landed back above the line is not started again until the context
 * grew past half a line over where it landed.
 */
export function compactionDue(input: {
  used: number;
  size: number;
  percent: number | null | undefined;
  /** Where the last compaction of the session landed, and under which line. */
  last?: { after: number; threshold: number } | null;
}): boolean {
  const percent = input.percent;
  if (percent === null || percent === undefined || !(percent >= 1) || !(percent <= 99)) return false;
  if (!(input.size > 0) || !(input.used > 0)) return false;
  const threshold = Math.floor((input.size * percent) / 100);
  if (input.last && input.last.threshold === threshold && input.used < input.last.after + threshold / 2) {
    return false;
  }
  return input.used >= threshold;
}

/** The count of tokens an agent gave, or null when it gave none. */
function tokenCount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
}

/** What a compaction of the context says in the transcript of a session. */
export function compactionNote(report: CompactionReport): string {
  const count = (tokens: number) => `${tokens.toLocaleString("en-US")} tokens`;
  const before = report.before !== null ? count(report.before) : null;
  if (report.error) {
    return `Context not compacted${before ? ` (${before})` : ""}: ${report.error}`;
  }
  if (report.before !== null && report.after !== null && report.after < report.before) {
    return `Context compacted: ${before} before, ${count(report.after)} after.`;
  }
  if (report.after !== null) {
    return `Context compacted, left at ${count(report.after)}: nothing more to fold.`;
  }
  return `Context compacted${before ? ` (${before} before)` : ""}.`;
}

/**
 * What the bridge of ZCode answers about a compaction, as a report. The bridge says whether the
 * agent finished, failed, or was still at it five minutes later; it never says why a context stayed
 * as large, and that is no error.
 */
export function bridgeCompactionReport(reply: Record<string, unknown>): CompactionReport {
  const before = tokenCount(reply.__preUsed);
  const after = tokenCount(reply.__postUsed);
  if (reply.__lockTimeout === true) {
    return { before, after, error: "the agent was still at it after 5 minutes" };
  }
  if (reply.__compactFailed === true) {
    return { before, after, error: "the agent reported a failed compaction" };
  }
  if (before === null || after === null) {
    return { before, after, error: "the agent said nothing about the context" };
  }
  return { before, after, error: null };
}

/** What Claude Code writes when it compacted the context of a session, as a report. Null when the record is not one. */
export function claudeCompactionReport(record: Record<string, unknown>): CompactionReport | null {
  if (record.type !== "system" || record.subtype !== "compact_boundary") return null;
  const meta = (record.compactMetadata ?? record) as Record<string, unknown>;
  const preTokens = tokenCount(meta.preTokens);
  const postTokens = tokenCount(meta.postTokens ?? meta.post_tokens);
  if (preTokens === null && postTokens === null) return null;
  return { before: preTokens, after: postTokens, error: null };
}

export interface DiscoveredSession {
  agentType: AgentType;
  nativeSessionId: string;
  cwd: string;
  title: string;
  /** Who wrote the title, when the base of the agent says it. Untold, it is the start of the first message. */
  titleSource?: SessionTitleSource;
  status: SessionStatus;
  lastSummary: string;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  /** The session is a subagent of another one: it lives and ends inside its parent. */
  child?: boolean;
  /** The reading saw whether a turn of the session is running, not only the outcome of the last one that ended. */
  observesWork?: boolean;
  /** The id of its parent in the store of the agent, for a subagent. Null or absent for a main session. */
  parentNativeId?: string | null;
  /** The definition the agent used to launch this subagent, when the store of the agent keeps it. */
  subagentType?: string | null;
  /** What the agent asked of this subagent, when the store of the agent keeps it. */
  subagentTask?: string | null;
}

/**
 * One entry of a transcript read from an agent, before it belongs to a session of the base. It
 * may name the session its own reading launched as a subagent, by the id the agent gave it.
 */
export type ImportedMessage = Omit<SessionMessage, "id" | "sessionId"> & { childNativeId?: string | null };

/** What a session was given first, as its agent keeps it: what a title is written from. */
export interface SessionOpening {
  /** The first request of its owner, or the brief of a subagent. */
  text: string;
  /** The title of the session this one is a subagent of, when the base says of one. */
  parentTitle: string | null;
}

export interface DiscoveryRequest {
  /**
   * Ids of sessions ThinnyTT already holds and shows open or failed. An agent that reads only the
   * recent sessions answers about these too, so one that stopped being recent is not left as it
   * was last seen.
   */
  refreshIds?: readonly string[];
  /**
   * What the base holds of the subagents of an agent that reads a child through its mother: the
   * definition and the task of each child a reading named, by the id of the child, and for each
   * mother the version of her record at which a reading last went through her transcript. Such an
   * agent answers a known child without reading, and reads a mother only for a child that neither
   * of them accounts for.
   */
  knownSubagents?: {
    tasks: ReadonlyMap<string, { type: string | null; task: string | null }>;
    readVersions: ReadonlyMap<string, string>;
  };
  /** Called by such an agent for each mother whose transcript a reading went through, with the version read. */
  noteSpawnRead?: (motherId: string, motherUpdated: string) => void;
}

export interface TurnApprovalRequest {
  toolName: string;
  description: string;
  payload: Record<string, unknown>;
}

export interface TurnMessageEvent {
  role: MessageRole;
  content: string;
  kind?: MessageKind;
  toolName?: string | null;
  toolInput?: string | null;
  /** running on a tool_call; success or failed on the matching tool_result. */
  toolStatus?: ToolStatus | null;
  /** Short tool output or error message. */
  toolOutput?: string | null;
  /** The same output kept whole, only when it is longer than `toolOutput`. */
  toolOutputFull?: string | null;
  /** Shared by a tool_call and its tool_result so the orchestrator merges them into one entry. */
  toolCallId?: string | null;
  /** Files read, edited or written by the tool. */
  filePaths?: string[] | null;
}

export interface TurnCallbacks {
  onDelta?: (delta: string) => void;
  /** Reasoning tokens as they arrive (model thinking). Never mixed into the answer text. */
  onThinkingDelta?: (delta: string) => void;
  onMessage?: (msg: TurnMessageEvent) => void;
  onNativeSessionId?: (nativeSessionId: string) => void;
  /** Model usage of a turn, when the agent reports one. Sent once per turn at most. */
  onUsage?: (usage: TurnUsage) => void;
  /** The gauge of the context of the session, when an agent reports it during a turn. */
  onContextUsage?: (gauge: ContextGauge) => void;
  /** The context of the session was compacted: by the agent on its own, or by the daemon once the turn ended. */
  onCompacted?: (report: CompactionReport) => void;
  onApprovalRequest?: (req: TurnApprovalRequest) => Promise<"allow" | "deny">;
}

/**
 * The same callbacks, each saying first that the agent is alive. The orchestrator sees nothing of
 * an agent during a turn but these calls: they are what tells a tool that hangs from an order
 * that takes its time.
 */
export function withTurnActivity(callbacks: TurnCallbacks, alive: () => void): TurnCallbacks {
  const watched: Record<string, unknown> = {};
  for (const [name, callback] of Object.entries(callbacks)) {
    if (typeof callback !== "function") {
      watched[name] = callback;
      continue;
    }
    watched[name] = (...args: unknown[]) => {
      alive();
      return callback(...args);
    };
  }
  return watched as TurnCallbacks;
}

/** An MCP server started for a turn. The daemon gives Computer Use to an agent this way. */
export interface McpServerSpec {
  /** Name of the server. Its tools appear to the agent as `mcp__<name>__<tool>`. */
  name: string;
  command: string;
  args: string[];
  /** The id of the Craft app of ArtCraft whose helper this server is: its tools that modify are asked. */
  craftApp?: string;
}

export interface InlineSubagent {
  slug: string;
  name: string;
  description: string;
  prompt: string;
  tools?: string[];
  model?: string;
}

export interface StartTurnOptions {
  pluginDirs?: readonly string[];
  subagents?: readonly InlineSubagent[];
  sessionId: string;
  nativeSessionId: string | null;
  cwd: string;
  prompt: string;
  model?: string | null;
  /** MCP servers to start for the turn. Only an adapter that accepts them takes them. */
  mcpServers?: readonly McpServerSpec[];
  /** Tools the turn must not offer to the agent. Only an adapter that can deny them applies them. */
  deniedTools?: readonly string[];
  /** Share of its context window at which the agent compacts the context on its own. Null or absent: its own rule. */
  autoCompactPercent?: number | null;
  /**
   * The mode of authorization of this turn. Under `full` nothing is asked: the orchestrator
   * allows a request at once, and the built-in agent runs a call it would have asked about.
   * Under `ask` a card waits for the owner. An adapter that drives an agent with modes of its
   * own (ZCode through its bridge) tells the agent which one to run in.
   */
  approvals?: AgentApprovals;
  callbacks: TurnCallbacks;
  signal?: AbortSignal;
}

export interface TurnResult {
  ok: boolean;
  nativeSessionId: string | null;
  outputText: string;
  summary: string;
  error?: string;
  cancelled?: boolean;
}

export interface TurnHandle {
  cancel: () => Promise<void>;
}

export interface AgentAdapter {
  readonly agentType: AgentType;
  /** What this agent truly does. Declared here alone; read by everything that decides a feature. */
  readonly capabilities: AgentCapabilities;
  detect(): Promise<AgentAvailability>;
  /**
   * Why a turn cannot start in this agent, as a code the console translates
   * (`"no-model"` today), or null when nothing stands in the way. The adapters
   * whose availability does not depend on an install on the disk answer it:
   * their `installed` and this reason read the same source.
   */
  unavailableReason?(): Promise<string | null>;
  discoverSessions(request?: DiscoveryRequest): Promise<DiscoveredSession[]>;
  loadDiscoveredMessages?(
    nativeSessionId: string,
    cwd: string,
  ): Promise<ImportedMessage[]>;
  /**
   * What a session was given first, read for a title to be written. Null when the base keeps
   * nothing of it, or when the session is gone.
   */
  readSessionOpening?(nativeSessionId: string): Promise<SessionOpening | null>;
  /** For sessions ThinnyTT already knows: the id of the parent of each in the store of the agent, null for a main one. */
  readSessionParents?(nativeSessionIds: readonly string[]): Promise<Map<string, string | null>>;
  startOrContinueTurn(opts: StartTurnOptions): {
    handle: TurnHandle;
    resultPromise: Promise<TurnResult>;
  };
  /**
   * True when `startOrContinueTurn` hands the definitions of subagents to the agent. Doubles no
   * flag of `capabilities` today: the other session added it for the definitions of subagents
   * of Claude Code, and it stays a gate on its own.
   */
  acceptsInlineSubagents?: boolean;
  /**
   * True when `startOrContinueTurn` takes the folders of plugins the marketplace installs
   * (`--plugin-dir` of Claude Code). The marketplace keeps the folders; the adapter alone says
   * whether its protocol reads any.
   */
  acceptsPluginDirs?(): boolean;
  /**
   * True when a session that uses no Computer Use may receive the server of the daemon reduced
   * to its tools of authoring (`--thinny-only`: skills, definitions of subagents, reusable
   * commands). Those tools write the stores of ThinnyTT outside the project and decide `run`
   * without a card, so an adapter that does not say so receives no server at all: its sessions
   * reach the server only through Computer Use. The built-in agent does not implement it: it
   * gets the tools of authoring by no way of a merge.
   */
  acceptsAuthoringTools?(): boolean;
  /**
   * Says whether this adapter carries the channel of the daemon on every turn, Computer Use or
   * not: the tools of authoring and the administration of the daemon (memory, knowledge,
   * projects, scheduled tasks, actions, settings, servers of MCP, outside services), with the
   * tools of the screen as well when Computer Use is on. The servers of MCP of the settings
   * also ride with a turn of such an adapter. Only the built-in agent implements it: the
   * channel runs through its own loop and never lands on the CLI of another program.
   */
  acceptsAdminChannel?(): boolean;
  archiveNative?(nativeSessionId: string): Promise<boolean>;
  /**
   * The model ids the tool keeps in its own settings, its default first. Read from its settings
   * alone: model identifiers, never a token nor a key. Empty when it keeps none, or when its
   * settings are missing or unreadable. Only the adapters whose tool keeps models in its own
   * settings implement it; the catalogue of models asks the adapters through the orchestrator
   * and reads no file of a tool itself.
   */
  localModels?(): string[];
  /**
   * The folders of skills this tool reads beside the shared `.agents/skills`, those of the
   * project first, in order of precedence. Only folders are named here, never another
   * configuration file. Only the adapters whose tool keeps skills in its own folder implement
   * it; the discovery of skills asks the adapters through the orchestrator, which flattens it
   * over its adapters.
   */
  skillRoots?(cwd: string, home: string): AgentSkillRoot[];
  /**
   * The absolute paths of the files where this tool keeps a key or a token, under the home
   * given. Named here alone: the classifier of commands and the tools of the built-in agent ask
   * for the list through the orchestrator and name no file of a tool themselves, so a command
   * that reads the key of one tool is refused before it runs. Only the adapters whose tool
   * keeps credentials of its own implement it.
   */
  credentialFiles?(home: string): string[];
}

/** How long a program has to answer a lookup or a version probe. */
const PROBE_LIMIT_MS = 4000;
/** How long a program that paid no attention to TERM is given before it is killed for good. */
const PROBE_GRACE_MS = 500;

/** Waits for a program and gives up on time, whether or not it has gone: Hermes was seen surviving the TERM
 *  sent when its version probe ran late, which held every caller forever. */
export async function settleWithin<T>(
  proc: { kill(signal?: number | NodeJS.Signals): void },
  wait: Promise<T>,
  timeoutMs: number,
): Promise<T | null> {
  // The wait may still fail after it was left: nothing may report that as unhandled.
  void wait.catch(() => undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onTime = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      try {
        proc.kill();
      } catch {
        // Ignore already exited
      }
      const grace = setTimeout(() => {
        try {
          proc.kill("SIGKILL");
        } catch {
          // Ignore already exited
        }
      }, PROBE_GRACE_MS);
      resolve(null);
    }, timeoutMs);
  });
  try {
    return await Promise.race([wait, onTime]);
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveBinaryPath(command: string): Promise<string | null> {
  const trimmed = command.trim();
  if (!trimmed) return null;

  if (trimmed.includes("/")) {
    return existsSync(trimmed) ? trimmed : null;
  }

  // The lookup reads the PATH of the daemon through Bun.which: no subprocess
  // of which, which a bare container may not hold.
  return Bun.which(trimmed) ?? null;
}

export async function readBinaryVersion(
  binaryPath: string,
  args: string[] = ["--version"],
  timeoutMs = PROBE_LIMIT_MS,
): Promise<string | null> {
  try {
    const proc = Bun.spawn([binaryPath, ...args], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const answer = await settleWithin(
      proc,
      Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]),
      timeoutMs,
    );
    if (!answer) return null;
    const [stdout, stderr, exitCode] = answer;
    if (exitCode !== 0) return null;
    const line = (stdout || stderr).trim().split("\n")[0]?.trim() ?? "";
    return line.length > 0 ? line.slice(0, 120) : null;
  } catch {
    return null;
  }
}

export function normalizeTimestamp(value: unknown, fallback?: string): string {
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) {
      return new Date(parsed).toISOString();
    }
    const asNumber = Number(value);
    if (!Number.isNaN(asNumber) && asNumber > 0) {
      const ms = asNumber < 1e12 ? asNumber * 1000 : asNumber;
      return new Date(ms).toISOString();
    }
  }
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const ms = value < 1e12 ? value * 1000 : value;
    return new Date(ms).toISOString();
  }
  return fallback ?? new Date().toISOString();
}

export function truncateSummary(text: string, maxLen = 180): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  if (singleLine.length <= maxLen) return singleLine;
  return `${singleLine.slice(0, maxLen - 3)}...`;
}

/** The summary of a finished turn: the headline of its recap, else the title of its report page, else the start of its answer. */
export function summarizeTurnOutput(text: string, maxLen = 180): string {
  const { headline, report, details } = splitTaskOutput(text);
  return headline ?? (report === null ? null : reportTitle(report)) ?? truncateSummary(details, maxLen);
}

const TOOL_INPUT_MAX_CHARS = 4000;
const TOOL_OUTPUT_MAX_CHARS = 1200;
/** Largest full output kept for one tool call. */
const TOOL_OUTPUT_FULL_MAX_CHARS = 256 * 1024;

function clipText(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  const head = Math.ceil(maxChars * 0.7);
  const tail = Math.floor(maxChars * 0.25);
  return `${trimmed.slice(0, head)}\n...\n${trimmed.slice(trimmed.length - tail)}`;
}

export function stringifyToolInput(input: unknown): string | null {
  if (input === null || input === undefined) return null;
  if (typeof input === "string") return clipText(input, TOOL_INPUT_MAX_CHARS) || null;
  try {
    return clipText(JSON.stringify(input, null, 2), TOOL_INPUT_MAX_CHARS) || null;
  } catch {
    return null;
  }
}

/** The text of a tool output, before any limit is applied. */
export function fullToolOutputText(output: unknown): string {
  if (typeof output === "string") {
    return output;
  }
  if (Array.isArray(output)) {
    return output
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string") {
          return (part as { text: string }).text;
        }
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

export function truncateToolOutput(output: unknown): string | null {
  const clipped = clipText(fullToolOutputText(output), TOOL_OUTPUT_MAX_CHARS);
  return clipped || null;
}

/**
 * Reads the token usage of one turn out of an agent record, whatever the key spelling.
 * Input tokens exclude the cache; the three input counts add up to the request size.
 */
export function parseTurnUsage(record: Record<string, unknown>): TurnUsage | null {
  const source =
    record.usage && typeof record.usage === "object" && !Array.isArray(record.usage)
      ? (record.usage as Record<string, unknown>)
      : null;
  if (!source) return null;
  const count = (keys: string[]): number => {
    for (const key of keys) {
      const value = source[key];
      if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
    }
    return 0;
  };
  const inputTokens = count(["input_tokens", "inputTokens", "prompt_tokens", "promptTokens"]);
  const outputTokens = count(["output_tokens", "outputTokens", "completion_tokens", "completionTokens"]);
  if (inputTokens === 0 && outputTokens === 0) return null;
  const cost = record.total_cost_usd ?? record.cost_usd ?? record.costUsd;
  return {
    inputTokens,
    outputTokens,
    cacheReadTokens: count(["cache_read_input_tokens", "cacheReadInputTokens", "cache_read_tokens", "cached_tokens"]),
    cacheWriteTokens: count(["cache_creation_input_tokens", "cacheCreationInputTokens", "cache_write_tokens"]),
    costUsd: typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? cost : null,
    model: typeof record.model === "string" && record.model.length > 0 ? record.model : null,
  };
}

const FILE_PATH_KEYS = [
  "file_path",
  "filePath",
  "notebook_path",
  "notebookPath",
  "target_file",
  "targetFile",
  "filename",
  "fileName",
  "file",
];

// Generic "path" is a file for most tools but only a search scope for listing tools.
const SCOPE_PATH_KEYS = ["path"];
const SCOPE_ONLY_TOOL_PATTERN =
  /^(glob|grep|ls|find|list_dir|list_directory|search_files|file_search|ripgrep|web_search|search)/;

function isPlausibleFilePath(value: string): boolean {
  if (value.length === 0 || value.length > 1024) return false;
  if (/[\r\n]/.test(value)) return false;
  if (/^(https?:|mailto:|ftp:|sftp:)/i.test(value)) return false;
  return true;
}

/**
 * Files an agent tool touched (read, edit, write). Returns repo relative or absolute paths
 * exactly as the agent gave them, without duplicates.
 */
export function extractToolFilePaths(toolName: string, input: unknown): string[] {
  if (!input || typeof input !== "object" || Array.isArray(input)) return [];
  const record = input as Record<string, unknown>;
  const files: string[] = [];
  const push = (value: unknown) => {
    if (typeof value !== "string") return;
    const candidate = value.trim();
    if (!isPlausibleFilePath(candidate) || files.includes(candidate)) return;
    files.push(candidate);
  };

  for (const key of FILE_PATH_KEYS) {
    push(record[key]);
  }
  if (!SCOPE_ONLY_TOOL_PATTERN.test(toolName.trim().toLowerCase())) {
    for (const key of SCOPE_PATH_KEYS) {
      push(record[key]);
    }
  }

  const patchSource = record.patch ?? record.input;
  if (typeof patchSource === "string" && patchSource.startsWith("*** Begin Patch")) {
    const patchFiles = patchSource.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm);
    for (const match of patchFiles) {
      push(match[1] ?? "");
    }
  }

  return files.slice(0, 12);
}

export function buildToolCallEvent(input: {
  toolName: string;
  toolInput: unknown;
  toolCallId?: string | null;
  /** Defaults to running; a terminal status is only given when the agent reports it without an output. */
  status?: ToolStatus;
}): TurnMessageEvent {
  const toolName = input.toolName.trim() || "tool";
  return {
    role: "tool",
    kind: "tool_call",
    content: `Tool: ${toolName}`,
    toolName,
    toolInput: stringifyToolInput(input.toolInput),
    toolStatus: input.status ?? "running",
    toolCallId: input.toolCallId ?? null,
    filePaths: extractToolFilePaths(toolName, input.toolInput),
  };
}

export function buildToolResultEvent(input: {
  toolName?: string | null;
  toolCallId?: string | null;
  output?: unknown;
  isError?: boolean;
}): TurnMessageEvent {
  const toolName = input.toolName?.trim() || "tool";
  const full = clipText(fullToolOutputText(input.output), TOOL_OUTPUT_FULL_MAX_CHARS);
  return {
    role: "tool",
    kind: "tool_result",
    content: `${toolName}: ${input.isError ? "failed" : "done"}`,
    toolName,
    toolInput: null,
    toolStatus: input.isError ? "failed" : "success",
    toolOutput: clipText(full, TOOL_OUTPUT_MAX_CHARS) || null,
    toolOutputFull: full.length > TOOL_OUTPUT_MAX_CHARS ? full : null,
    toolCallId: input.toolCallId ?? null,
  };
}

export type AgentLineEvent =
  | { type: "text"; delta: string; usage?: TurnUsage }
  | { type: "thinking"; delta: string }
  | { type: "tool_call"; toolName: string; toolInput: unknown; toolCallId: string | null }
  | { type: "tool_result"; toolName: string | null; toolCallId: string | null; output: unknown; isError: boolean }
  | { type: "usage"; usage: TurnUsage }
  | { type: "none" };

function pickString(record: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return null;
}

/**
 * Some agents wrap tool output as a JSON document: the useful part is its "content" string,
 * or its "error" when the tool failed before producing any content.
 */
function unwrapToolOutput(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed.startsWith("{")) return value;
  try {
    const parsed = JSON.parse(trimmed) as { content?: unknown; error?: unknown; truncated?: unknown };
    if (!parsed || typeof parsed !== "object") return value;
    const content = typeof parsed.content === "string" ? parsed.content : "";
    const error = typeof parsed.error === "string" ? parsed.error.trim() : "";
    if (!content && !error) return value;
    const body = content || error;
    return parsed.truncated === true ? `${body}\n[output truncated]` : body;
  } catch {
    // Not JSON after all: keep the raw text
  }
  return value;
}

/**
 * Best effort classification of one JSON line printed by an agent CLI in its legacy
 * stream mode. Covers the common key spellings (snake_case and camelCase, Anthropic
 * style deltas) without depending on one agent's exact schema.
 */
export function classifyAgentLine(parsed: Record<string, unknown>): AgentLineEvent {
  const rawType = typeof parsed.type === "string" ? parsed.type : "";
  const normalizedType = rawType.toLowerCase().replace(/[\s-]+/g, "_");
  const delta = parsed.delta;
  const deltaRecord =
    delta && typeof delta === "object" && !Array.isArray(delta) ? (delta as Record<string, unknown>) : null;
  const toolCallId = pickString(parsed, ["tool_use_id", "toolCallId", "tool_call_id", "toolUseId", "tool_id", "call_id"]);

  if (
    normalizedType === "tool_result" ||
    normalizedType === "toolresult" ||
    normalizedType === "tool_end" ||
    (toolCallId !== null && (parsed.output !== undefined || parsed.is_error !== undefined || parsed.isError !== undefined))
  ) {
    const status = typeof parsed.status === "string" ? parsed.status.toLowerCase() : "";
    return {
      type: "tool_result",
      toolName: pickString(parsed, ["name", "tool_name", "toolName"]),
      toolCallId,
      output: unwrapToolOutput(parsed.content ?? parsed.output ?? parsed.result ?? parsed.error ?? null),
      isError:
        parsed.is_error === true ||
        parsed.isError === true ||
        status === "error" ||
        status === "failed" ||
        normalizedType === "error",
    };
  }

  if (
    normalizedType === "tool_use" ||
    normalizedType === "tool_call" ||
    normalizedType === "tool_start" ||
    normalizedType === "tool" ||
    normalizedType === "function_call" ||
    typeof parsed.toolName === "string" ||
    typeof parsed.tool_name === "string"
  ) {
    return {
      type: "tool_call",
      toolName: pickString(parsed, ["toolName", "tool_name", "name"]) ?? "tool",
      toolInput: parsed.input ?? parsed.arguments ?? parsed.args ?? parsed.params ?? null,
      toolCallId: toolCallId ?? pickString(parsed, ["id"]),
    };
  }

  const isThinkingType =
    normalizedType === "thinking" ||
    normalizedType === "reasoning" ||
    normalizedType === "thought" ||
    normalizedType === "thinking_delta" ||
    normalizedType === "reasoning_delta" ||
    normalizedType === "reasoning_start" ||
    (deltaRecord !== null &&
      (deltaRecord.type === "thinking_delta" || deltaRecord.type === "reasoning_delta" || deltaRecord.type === "reasoning"));

  if (isThinkingType) {
    const text =
      pickString(parsed, ["thinking", "reasoning", "reasoning_content", "thought"]) ??
      (typeof delta === "string" && delta.length > 0 ? delta : null) ??
      (deltaRecord ? pickString(deltaRecord, ["thinking", "reasoning", "reasoning_content", "text"]) : null) ??
      pickString(parsed, ["text", "content"]);
    return text ? { type: "thinking", delta: text } : { type: "none" };
  }

  const text =
    (typeof delta === "string" && delta.length > 0 ? delta : null) ??
    (deltaRecord ? pickString(deltaRecord, ["text", "content"]) : null) ??
    pickString(parsed, ["text", "content"]);
  const usage = parseTurnUsage(parsed);
  if (text) return { type: "text", delta: text, ...(usage ? { usage } : {}) };
  // The final record of a turn often carries the usage and nothing else worth showing.
  if (usage) return { type: "usage", usage };
  return { type: "none" };
}

/** Bookkeeping that links legacy CLI tool results to their calls. */
export interface LegacyToolState {
  toolNames: Map<string, string>;
  /** Calls without an id, per tool name, in the order the agent printed them. */
  pendingCalls: Map<string, string[]>;
  seq: number;
}

export function createLegacyToolState(): LegacyToolState {
  return { toolNames: new Map(), pendingCalls: new Map(), seq: 0 };
}

/**
 * Applies a classified legacy CLI line to the turn callbacks. Some agents (Hermes) print
 * tool calls and results without any id: each result is then paired with the oldest
 * unmatched call of the same tool name, so the two still make one card.
 */
export function applyAgentLine(
  event: AgentLineEvent,
  callbacks: TurnCallbacks,
  chunks: string[],
  state: LegacyToolState,
): void {
  if (event.type === "usage") {
    callbacks.onUsage?.(event.usage);
    return;
  }
  if (event.type === "text") {
    if (event.usage) callbacks.onUsage?.(event.usage);
    chunks.push(event.delta);
    callbacks.onDelta?.(event.delta);
    return;
  }
  if (event.type === "thinking") {
    callbacks.onThinkingDelta?.(event.delta);
    return;
  }
  if (event.type === "tool_call") {
    const toolCallId = event.toolCallId ?? `legacy-${++state.seq}`;
    if (event.toolCallId === null) {
      const queue = state.pendingCalls.get(event.toolName) ?? [];
      queue.push(toolCallId);
      state.pendingCalls.set(event.toolName, queue);
    }
    state.toolNames.set(toolCallId, event.toolName);
    callbacks.onMessage?.(buildToolCallEvent({ ...event, toolCallId }));
    return;
  }
  if (event.type === "tool_result") {
    let toolCallId = event.toolCallId;
    if (!toolCallId && event.toolName) {
      const queue = state.pendingCalls.get(event.toolName);
      toolCallId = queue?.shift() ?? null;
    }
    const toolName = (toolCallId ? state.toolNames.get(toolCallId) : undefined) ?? event.toolName ?? "tool";
    callbacks.onMessage?.(
      buildToolResultEvent({
        toolName,
        toolCallId,
        output: event.output,
        isError: event.isError,
      }),
    );
  }
}
