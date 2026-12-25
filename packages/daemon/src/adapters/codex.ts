import { Database } from "bun:sqlite";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { DEFAULT_CAPABILITIES } from "@thinnytt/shared";
import type { AgentAvailability, AgentCapabilities, SessionStatus, SessionTitleSource, ToolStatus } from "@thinnytt/shared";
import {
  normalizeTimestamp,
  stringifyToolInput,
  truncateSummary,
  truncateToolOutput,
  type AgentAdapter,
  type DiscoveryRequest,
  type DiscoveredSession,
  type ImportedMessage,
  type SessionOpening,
  type StartTurnOptions,
  type TurnHandle,
  type TurnResult,
} from "./types";

/**
 * The sessions of Codex, read from the base it keeps in its folder (`~/.codex`): the conversations
 * of the app Codex (ChatGPT.app ships it), of its program `codex`, and of the SDKs. The base of
 * state lists the threads; each thread writes its file of "rollout", where a turn, its tool calls
 * and its answer stand. Nothing is written there, and no program of Codex is launched: ThinnyTT
 * reads these sessions and leaves their turns to the app.
 */

/** How many main sessions changed last each discovery reads. */
const RECENT_SESSIONS = 100;
/** How many rows of the base a discovery takes in before it leaves out those whose file is gone. */
const ROW_WINDOW = 400;
/** How many sessions asked about by id each discovery reads again at most. */
const REREAD_SESSIONS = 200;
/** How long after its last write a session whose turn is open is still read as at work. */
const RUNNING_WRITE_WINDOW_MS = 10 * 60 * 1000;
/** The end of a file read to know a session: it grows four times over when it holds no word of a turn. */
const STATE_TAIL_BYTES = 256 * 1024;
const STATE_TAIL_MAX_BYTES = 4 * 1024 * 1024;
/** The end of a file read for a transcript: a file reaches 98 MB, and a page reads its end alone. */
const TRANSCRIPT_TAIL_BYTES = 512 * 1024;
const TRANSCRIPT_TAIL_MAX_BYTES = 8 * 1024 * 1024;
/** How many entries of a transcript are answered at most. */
const TRANSCRIPT_ENTRIES = 200;
/** How much of a file is read to find the request that opened a session. */
const OPENING_BYTES = 2 * 1024 * 1024;
/** How much of a file is read for its first line: 23 KB today, where a thread says whose child it is. */
const HEAD_BYTES = 256 * 1024;

/**
 * Whether a message was written by Codex or for the model alone: the instructions of the folder,
 * the state of the machine, a notice, the transcript a review of the guardian is given as
 * evidence, or a directive for a tool (`::browser-complete{...}`). What the owner typed never
 * opens with a tag nor with such a line, and an answer to the owner never does either.
 */
const FOR_THE_MODEL_ALONE =
  /^(<[a-z_]+[\s>]|# AGENTS\.md instructions for|The following is the Codex agent history|\[\d+\] (?:assistant|user|tool|developer|system)[^:\n]{0,60}:|::[a-z][a-z0-9-]*[({])/;

/** The program of Codex inside each app that ships it. */
const PROGRAM_IN_APP = "Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex";

/** A value Codex keeps as a document, often as text inside a document: a string that holds JSON is read. */
function documentOf(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    if (!value.trim().startsWith("{")) return {};
    try {
      value = JSON.parse(value);
    } catch {
      return {};
    }
  }
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** A list Codex keeps, often as text inside a document. */
function listDocumentOf(value: unknown): unknown[] {
  if (typeof value === "string") {
    if (!value.trim().startsWith("[")) return [];
    try {
      value = JSON.parse(value);
    } catch {
      return [];
    }
  }
  return Array.isArray(value) ? value : [];
}

function textOf(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function numberOf(value: unknown): number | null {
  if (typeof value === "string" && value.trim().length > 0) value = Number(value);
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/** The words of what a message carries: the text of each of its parts, one by line. An image says nothing. */
function messageText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  return listDocumentOf(value)
    .map((part) => textOf(documentOf(part).text) ?? "")
    .filter((text) => text.length > 0)
    .join("\n");
}

/** What a tool was given, as a document when Codex kept one: shown as it was given. */
function inputOf(value: unknown): unknown {
  if (typeof value !== "string") return value ?? null;
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return trimmed;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return trimmed;
  }
}

/** What a tool answered, as text: a list of parts is joined by the reader of outputs of the adapter. */
function outputOf(value: unknown): unknown {
  if (typeof value === "string" || Array.isArray(value) || value === null || value === undefined) return value ?? null;
  return JSON.stringify(value, null, 2);
}

/** How long a call lasted, from the time Codex gives it: `{ secs, nanos }`, or a count of milliseconds. */
function durationOf(value: unknown): number | null {
  if (typeof value === "number" || (typeof value === "string" && /^\d+$/.test(value))) return numberOf(value);
  const time = documentOf(value);
  const secs = numberOf(time.secs);
  const nanos = numberOf(time.nanos);
  if (secs === null && nanos === null) return null;
  return Math.round((secs ?? 0) * 1000 + (nanos ?? 0) / 1_000_000);
}

/** The last stretch of a path: the definition a subagent ran under, in `/root/<definition>`. */
function lastSegment(value: unknown): string | null {
  const path = textOf(value);
  return path === null ? null : textOf(basename(path));
}

/** The base of state of the highest version in the folder of Codex: `state_5.sqlite` today, `state_6.sqlite` the day it moves. */
function stateDatabaseOf(folder: string): string | null {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return null;
  }
  let best: { version: number; path: string } | null = null;
  for (const name of names) {
    const found = name.match(/^state_(\d+)\.sqlite$/);
    if (!found) continue;
    const version = Number(found[1]);
    if (best === null || version > best.version) best = { version, path: join(folder, name) };
  }
  return best === null ? null : best.path;
}

/**
 * How much of the header of a SQLite file the check reads: the first 100
 * bytes, never the whole base. The file is opened, read once and closed even
 * when the read fails, and a base shorter than its header, or one that cannot
 * be read, is not a base in WAL mode. Exported so a test can pin the read.
 */
export const SQLITE_HEADER_BYTES = 100;

/**
 * The base says WAL mode in its header (the two format versions at bytes 18
 * and 19 of a SQLite file hold 2, against 1 for a base in journal mode) and
 * neither of its files of journal stands beside it any more. Only the first
 * hundred bytes are read, which writes nothing and never reads a large base
 * whole, so the check touches nothing but the head of the file.
 */
export function walBaseWithoutJournals(path: string): boolean {
  try {
    if (existsSync(path + "-wal") || existsSync(path + "-shm")) return false;
    const header = Buffer.alloc(SQLITE_HEADER_BYTES);
    const fd = openSync(path, "r");
    try {
      if (readSync(fd, header, 0, SQLITE_HEADER_BYTES, 0) < 20) return false;
    } finally {
      closeSync(fd);
    }
    return header[18] === 2 && header[19] === 2;
  } catch {
    return false;
  }
}

/**
 * The copies of the bases of Codex this process keeps for its readings: one
 * folder per process under the temp folder of the machine, its name saying
 * thinnytt and the pid of the process, private to the user. The folder is
 * never removed by the adapter: the interface of an adapter holds no
 * shutdown, and the folder is bounded by the bases it copied, so it is left
 * to the cleaning of the temp folder of the machine.
 */
const baseCopies = new Map<string, { size: number; mtimeMs: number }>();
let copyFolder: string | null = null;

function folderOfCopies(): string {
  if (copyFolder === null) {
    copyFolder = join(tmpdir(), `thinnytt-codex-${process.pid}`);
    mkdirSync(copyFolder, { recursive: true, mode: 0o700 });
  }
  return copyFolder;
}

/** The name of the copy of a base, built from the path of the base. Exported so a test can pin it. */
export function copyKeyOf(path: string): string {
  return new Bun.CryptoHasher("sha256").update(path).digest("hex").slice(0, 32);
}

/**
 * The path of the copy of a base for a reading, recopied only when the base
 * changed since the copy was made: the size and the time of modification are
 * read with statSync before deciding, and a copy that has vanished from the
 * folder is made again. The copy is written to a temporary name in the same
 * folder and renamed over the copy, so a reader never sees a file written
 * half-way, and the copy it replaces leaves the folder with the rename.
 * Exported so a test can watch the copies.
 */
export function copyOfBase(path: string): string {
  const folder = folderOfCopies();
  const key = copyKeyOf(path);
  const copy = join(folder, key + ".sqlite");
  const stat = statSync(path);
  const known = baseCopies.get(path);
  if (known && known.size === stat.size && known.mtimeMs === stat.mtimeMs && existsSync(copy)) {
    return copy;
  }
  const writing = join(folder, `${key}.${process.pid}.${Date.now()}.tmp`);
  writeFileSync(writing, readFileSync(path));
  renameSync(writing, copy);
  baseCopies.set(path, { size: stat.size, mtimeMs: stat.mtimeMs });
  return copy;
}

interface CodexThreadRow {
  id: string;
  rollout_path: string;
  created_at: number;
  updated_at: number;
  /** A document kept as text: who started the thread, and whose child it is. */
  source: string;
  cwd: string;
  /** The columns a base written before the subagents does not keep are absent. */
  title?: string;
  archived?: number;
  archived_at?: number | null;
  cli_version?: string;
  first_user_message?: string;
  agent_nickname?: string | null;
  agent_role?: string | null;
  agent_path?: string | null;
  created_at_ms?: number | null;
  updated_at_ms?: number | null;
  thread_source?: string | null;
  preview?: string;
  attached_thread_parent_id?: string | null;
}

interface RolloutLine {
  ordinal: number;
  timestamp: string;
  type: string;
  payload: Record<string, unknown>;
}

interface Tail<T> {
  items: T[];
  /** The window reached the first byte of the file. */
  fromStart: boolean;
}

function lineOf(raw: string): RolloutLine | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    // A line cut by the window, or one still being written.
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  return {
    ordinal: typeof record.ordinal === "number" ? record.ordinal : 0,
    timestamp: typeof record.timestamp === "string" ? record.timestamp : "",
    type: typeof record.type === "string" ? record.type : "",
    payload: documentOf(record.payload),
  };
}

/**
 * The end of a file of Codex, the oldest line first: a window that doubles until `enough` of its
 * lines answer, or the start of the file is read. A line cut by the window is left out.
 */
function readTail<T>(
  path: string,
  startBytes: number,
  maxBytes: number,
  take: (line: RolloutLine) => T | null,
  enough: (items: T[]) => boolean,
): Tail<T> | null {
  let size: number;
  try {
    size = statSync(path).size;
  } catch {
    return null;
  }
  let window = Math.min(startBytes, size);
  for (;;) {
    const buffer = Buffer.alloc(window);
    try {
      const fd = openSync(path, "r");
      try {
        readSync(fd, buffer, 0, window, size - window);
      } finally {
        closeSync(fd);
      }
    } catch {
      return null;
    }
    const raw = buffer.toString("utf8").split("\n");
    const items: T[] = [];
    // The first line of the window is whole only when the window starts the file.
    for (let index = size > window ? 1 : 0; index < raw.length; index++) {
      const line = lineOf(raw[index] ?? "");
      if (!line) continue;
      const item = take(line);
      if (item !== null) items.push(item);
    }
    const fromStart = size <= window;
    if (fromStart || enough(items) || window >= maxBytes) return { items, fromStart };
    // Never past the size of the file: a window that overran it would read from before its first byte.
    window = Math.min(size, maxBytes, window * 2);
  }
}

type TurnEvent = "started" | "completed" | "aborted";

/** What the file of a thread says of its last turn. */
interface TurnState {
  /** The last word of a turn the file holds. Null when it holds none. */
  last: TurnEvent | null;
  /** A turn is open: it started, and nothing ended it. */
  open: boolean;
  /** Why the last turn failed, as Codex said. Null when it did not. */
  error: string | null;
  /** The request of the owner that opened the turn. */
  request: string | null;
  /** The answer that ended a turn, else the last one the assistant wrote. */
  answer: string | null;
}

interface TurnSignal {
  turn: TurnEvent | null;
  error: string | null;
  answer: string | null;
  request: string | null;
  said: string | null;
}

function turnEventOf(line: RolloutLine): TurnEvent | null {
  if (line.type !== "event_msg") return null;
  const kind = line.payload.type;
  return kind === "task_started"
    ? "started"
    : kind === "task_complete"
      ? "completed"
      : kind === "turn_aborted"
        ? "aborted"
        : null;
}

/**
 * The last turn of a thread, read in the end of its file. A turn that failed ends like one that
 * passed, with the error in place of its answer; one the owner stopped ends with `turn_aborted`.
 * A window that met no word of a turn before it stopped growing read neither the start of the turn
 * nor its end: the turn is open, for Codex writes nothing large outside a turn.
 */
function readTurnState(path: string): TurnState | null {
  const tail = readTail<TurnSignal>(
    path,
    STATE_TAIL_BYTES,
    STATE_TAIL_MAX_BYTES,
    (line): TurnSignal | null => {
      const turn = turnEventOf(line);
      if (turn !== null) {
        const ended = turn === "completed";
        return {
          turn,
          error: ended ? textOf(documentOf(line.payload.error).message) : null,
          answer: ended ? textOf(line.payload.last_agent_message) : null,
          request: null,
          said: null,
        };
      }
      if (line.type !== "response_item" || line.payload.type !== "message") return null;
      const text = messageText(line.payload.content);
      if (!text) return null;
      if (line.payload.role === "user") {
        return FOR_THE_MODEL_ALONE.test(text)
          ? null
          : { turn: null, error: null, answer: null, request: text, said: null };
      }
      if (line.payload.role === "assistant") {
        // A directive for a tool is no answer: it must not become what the session is said to have said.
        return FOR_THE_MODEL_ALONE.test(text)
          ? null
          : { turn: null, error: null, answer: null, request: null, said: text };
      }
      return null;
    },
    (signals) => signals.some((signal) => signal.turn !== null),
  );
  if (!tail) return null;
  const state: TurnState = { last: null, open: false, error: null, request: null, answer: null };
  for (const signal of tail.items) {
    if (signal.turn === "started") {
      state.last = "started";
      state.open = true;
      state.error = null;
      state.request = null;
    } else if (signal.turn === "completed") {
      state.last = "completed";
      state.open = false;
      state.error = signal.error;
      if (signal.answer !== null) state.answer = signal.answer;
    } else if (signal.turn === "aborted") {
      state.last = "aborted";
      state.open = false;
      state.error = null;
    } else if (signal.request !== null) {
      if (state.open && state.request === null) state.request = signal.request;
    } else if (signal.said !== null) {
      state.answer = signal.said;
    }
  }
  if (state.last === null && !tail.fromStart) state.open = true;
  return state;
}

/** One tool call as the app shows it: Codex ends each call with an item, where the call and its answer stand together. */
function toolEntry(item: Record<string, unknown>, createdAt: string): ImportedMessage | null {
  const kind = (textOf(item.type) ?? "").toLowerCase();
  const status = textOf(item.status)?.toLowerCase() ?? null;
  const toolStatus: ToolStatus | null =
    status === "failed" || status === "error"
      ? "failed"
      : status === "completed" || status === "success"
        ? "success"
        : null;
  const entry = (toolName: string, input: unknown, output: unknown, extra: Partial<ImportedMessage> = {}): ImportedMessage => ({
    role: "tool",
    kind: "tool_call",
    content: `Tool: ${toolName}`,
    toolName,
    toolInput: stringifyToolInput(input),
    toolStatus,
    toolOutput: truncateToolOutput(output),
    toolCallId: textOf(item.id),
    filePaths: [],
    durationMs: durationOf(item.duration),
    createdAt,
    ...extra,
  });
  switch (kind) {
    case "commandexecution": {
      const parts = listDocumentOf(item.command).map((part) => String(part));
      // [the shell, "-lc", "<the command>"]: what the shell was told is the command, not the shell.
      const told = parts.length > 2 && /sh$/.test(basename(parts[0] ?? ""));
      const exit = numberOf(item.exit_code);
      return entry(
        "shell",
        told ? parts.slice(2).join(" ") : parts.join(" "),
        item.aggregated_output,
        { toolStatus: toolStatus ?? (exit === null ? null : exit === 0 ? "success" : "failed") },
      );
    }
    case "mcptoolcall":
      // The name the other agents give a tool of an MCP server, which the interface knows.
      return entry(`mcp__${textOf(item.server) ?? "mcp"}__${textOf(item.tool) ?? "tool"}`, inputOf(item.arguments), outputOf(item.result));
    case "filechange": {
      const changes = documentOf(item.changes);
      const output = [textOf(item.stdout), textOf(item.stderr)].filter((text) => text !== null).join("\n");
      return entry("apply_patch", changes, output, { filePaths: Object.keys(changes).slice(0, 12) });
    }
    case "imageview": {
      const path = textOf(item.path);
      return entry("view_image", { path }, null, { filePaths: path === null ? [] : [path] });
    }
    case "extension":
      return entry(
        textOf(item.kind) === "web.search" ? "web_search" : "browser",
        { query: item.query, action: inputOf(item.action) },
        outputOf(item.results),
      );
    case "websearch":
      return entry("web_search", { query: item.query }, outputOf(item.results));
    case "imagegeneration":
      return entry("image_generation", { prompt: item.prompt }, null);
    case "subagentactivity": {
      // The call that launched a child names it by the id it has in the base.
      const child = textOf(item.agent_thread_id);
      return entry(
        "spawn_agent",
        { kind: item.kind, agent_path: item.agent_path, model: item.model },
        null,
        child === null ? {} : { childNativeId: child },
      );
    }
    case "collabagenttoolcall":
      return entry(textOf(item.tool) ?? "collab", { receivers: item.receiver_agents ?? item.receiver_thread_ids }, null);
    default:
      // The messages and the reasonings are read where Codex wrote them, before their items.
      return null;
  }
}

/** One entry of the transcript of a thread, read from a line of its file. */
function transcriptEntry(line: RolloutLine, self: string): ImportedMessage | null {
  const createdAt = normalizeTimestamp(line.timestamp);
  const payload = line.payload;
  if (line.type === "response_item") {
    if (payload.type === "message") {
      const text = messageText(payload.content);
      if (!text) return null;
      if (payload.role === "user") {
        return FOR_THE_MODEL_ALONE.test(text) ? null : { role: "user", content: text, toolName: null, toolInput: null, createdAt };
      }
      if (payload.role === "assistant") {
        return FOR_THE_MODEL_ALONE.test(text)
          ? null
          : { role: "assistant", content: text, toolName: null, toolInput: null, createdAt };
      }
      return null;
    }
    if (payload.type === "reasoning") {
      // A reasoning Codex kept encrypted holds no summary to read.
      const text = listDocumentOf(payload.summary)
        .map((part) => textOf(documentOf(part).text) ?? "")
        .filter((part) => part.length > 0)
        .join("\n");
      return text ? { role: "assistant", kind: "thinking", content: text, toolName: null, toolInput: null, createdAt } : null;
    }
    if (payload.type === "agent_message") {
      // What an agent told another. Its text opens with a header meant for the agents alone (the
      // type, the task, the sender): the payload alone is read. A task whose text Codex kept
      // encrypted is named by its type; a message whose payload is empty says nothing here.
      const author = textOf(payload.author);
      const text = messageText(payload.content);
      const type = text.match(/^Message Type: *([A-Za-z_]+) *$/m)?.[1] ?? null;
      const payloadText = truncateSummary(text.replace(/^[\s\S]*?^Payload:[ \t]*\n?/m, "").trim(), 300);
      const said = payloadText || (type === "NEW_TASK" ? type : "");
      if (!said) return null;
      const incoming = author !== null && author !== self;
      const who = incoming ? `from ${author}` : `to ${textOf(payload.recipient) ?? "another agent"}`;
      return { role: "system", content: `Message ${who}: ${said}`, toolName: null, toolInput: null, createdAt };
    }
    return null;
  }
  if (line.type === "event_msg" && payload.type === "item_completed") {
    return toolEntry(documentOf(payload.item), createdAt);
  }
  return null;
}

/** The request that opened a thread, read from the first lines of its file when the base keeps none. */
function firstRequestOf(path: string): string | null {
  let buffer: Buffer;
  try {
    buffer = readFileSync(path);
  } catch {
    return null;
  }
  const whole = buffer.length <= OPENING_BYTES;
  const raw = buffer.subarray(0, OPENING_BYTES).toString("utf8").split("\n");
  // The last line is whole only when the whole file was read.
  for (let index = 0; index < raw.length - (whole ? 0 : 1); index++) {
    const line = lineOf(raw[index] ?? "");
    if (!line || line.type !== "response_item" || line.payload.type !== "message" || line.payload.role !== "user") {
      continue;
    }
    const text = messageText(line.payload.content);
    if (text && !FOR_THE_MODEL_ALONE.test(text)) return text;
  }
  return null;
}

/** Whose child a thread is, and under which definition. */
interface SpawnLink {
  parent: string | null;
  /** The definition the subagent ran under; "guardian" for a review of the guardian. */
  type: string | null;
  /** What it was asked, when the base keeps it. */
  task: string | null;
}

/** The link of a main session: no parent, no definition. */
const NO_LINK: SpawnLink = { parent: null, type: null, task: null };

export interface CodexAdapterOptions {
  /** The folder where Codex keeps its base. */
  codexHome?: string;
  /** Where the program of Codex may stand: the first that exists is named. */
  appPaths?: readonly string[];
  /** How many main sessions changed last each discovery reads. */
  recentLimit?: number;
  now?: () => number;
}

export class CodexAdapter implements AgentAdapter {
  public readonly agentType = "codex" as const;
  /** Read alone, so one flag stands: the rest would need a turn, and none is started in Codex. */
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES, discovery: true };
  private readonly codexHome: string;
  private readonly appPaths: readonly string[];
  private readonly recentLimit: number;
  private readonly now: () => number;
  /** Whose child a thread is, as the first line of its file says, by file: that line never changes. */
  private readonly headParents = new Map<string, string | null>();

  constructor(options: CodexAdapterOptions = {}) {
    this.codexHome = options.codexHome ?? join(homedir(), ".codex");
    const user = homedir();
    this.appPaths = options.appPaths ?? [
      join("/Applications", "ChatGPT.app", PROGRAM_IN_APP),
      join("/Applications", "Codex.app", PROGRAM_IN_APP),
      join(user, "Applications", "ChatGPT.app", PROGRAM_IN_APP),
      join(user, "Applications", "Codex.app", PROGRAM_IN_APP),
      join(this.codexHome, "bin", "codex"),
    ];
    const limit = options.recentLimit ?? RECENT_SESSIONS;
    this.recentLimit = Number.isInteger(limit) && limit > 0 ? limit : RECENT_SESSIONS;
    this.now = options.now ?? (() => Date.now());
  }

  public async detect(): Promise<AgentAvailability> {
    const statePath = stateDatabaseOf(this.codexHome);
    const program = this.appPaths.find((candidate) => existsSync(candidate)) ?? null;
    const installed = statePath !== null || program !== null;
    return {
      agentType: this.agentType,
      installed,
      binaryPath: program,
      acpAvailable: false,
      // The version is the one of the newest thread: no program of Codex is launched to ask it.
      version: installed ? this.versionOf(statePath) : null,
    };
  }

  private versionOf(statePath: string | null): string | null {
    const base = this.openBase(statePath);
    if (!base) return null;
    try {
      const row = base.db
        .query<{ cli_version: string | null }, []>(
          "SELECT cli_version FROM threads WHERE cli_version != '' ORDER BY created_at DESC LIMIT 1",
        )
        .get();
      return textOf(row?.cli_version);
    } catch {
      // A base written before it kept the version says nothing of it.
      return null;
    } finally {
      base.db.close();
    }
  }

  public async discoverSessions(request: DiscoveryRequest = {}): Promise<DiscoveredSession[]> {
    const base = this.openBase();
    if (!base) return [];
    try {
      const window = base.db
        .query<CodexThreadRow, [number]>("SELECT * FROM threads ORDER BY updated_at DESC LIMIT ?")
        .all(ROW_WINDOW);
      // A thread whose file is gone holds nothing to read: a base keeps the rows of the files it dropped.
      // A row that is not one (a page read while it changed) is left out the same way.
      const written = new Map<string, number>();
      const living: CodexThreadRow[] = [];
      const take = (row: CodexThreadRow): void => {
        if (typeof row.id !== "string" || row.id.length === 0 || written.has(row.id)) return;
        if (typeof row.rollout_path !== "string" || typeof row.created_at !== "number") return;
        try {
          const file = statSync(row.rollout_path);
          if (!file.isFile()) return;
          written.set(row.id, file.mtimeMs);
        } catch {
          return;
        }
        living.push(row);
      };
      for (const row of window) take(row);
      // The sessions shown open or failed are asked about by id: a main one is answered even outside
      // the window of the mothers, and one the rows do not hold is read again here.
      const asked = (request.refreshIds ?? [])
        .filter((id) => typeof id === "string")
        .slice(0, REREAD_SESSIONS);
      const missing = asked.filter((id) => !written.has(id));
      if (missing.length > 0) {
        const rows = base.db
          .query<CodexThreadRow, [string]>("SELECT * FROM threads WHERE id IN (SELECT value FROM json_each(?))")
          .all(JSON.stringify(missing));
        for (const row of rows) take(row);
      }
      const links = new Map<string, SpawnLink>();
      for (const row of living) links.set(row.id, this.linkOf(row));
      // The window holds the main sessions: a child is read through its mother, whose children come with her.
      const mothers = new Set<string>();
      for (const row of living) {
        if (links.get(row.id)?.parent || mothers.size >= this.recentLimit) continue;
        mothers.add(row.id);
      }
      for (const id of asked) {
        const link = links.get(id);
        if (link && link.parent === null) mothers.add(id);
      }
      const names = this.threadNames();
      const answer: DiscoveredSession[] = [];
      for (const row of living) {
        if (mothers.has(row.id)) answer.push(this.sessionOf(row, links.get(row.id) ?? NO_LINK, names));
      }
      // A child of a child (a review of the guardian of a subagent) hangs on a session answered here:
      // the children go by age, so each meets its mother in the answer before it.
      const children = living
        .filter((row) => links.get(row.id)?.parent)
        .sort((first, second) => first.created_at - second.created_at);
      const answered = new Set<string>(mothers);
      for (const row of children) {
        const link = links.get(row.id) ?? NO_LINK;
        if (link.parent === null || !answered.has(link.parent)) continue;
        answer.push(this.sessionOf(row, link, names));
        answered.add(row.id);
      }
      return answer;
    } catch {
      // A base being written, or written by a Codex this reading does not know: nothing is answered.
      return [];
    } finally {
      base.db.close();
    }
  }

  /**
   * The base of state, opened read-only. Codex keeps it in WAL mode: while its files of journal
   * stand, a reader sees through them what Codex just wrote. Once Codex checkpointed and let them
   * go, the plain reader either refuses such a base (a Mac) or answers but writes the files of
   * journal again beside it (SQLite needs the file of shared memory to read a WAL base, and it
   * creates it when the folder is writable). The folder is the one of another program: nothing
   * may be written beside the base. A base in WAL mode without its files of journal is therefore
   * read as a file nobody changes: through the immutable URI where the reader of SQLite honours
   * it (a Mac), and where it does not (the bun of Linux passes `file:...` to SQLite without the
   * flag of URI, and the name is taken for a file that does not exist), through the copy the
   * process keeps of the base in the temp folder of the machine, recopied only when the base
   * changed. The base is asked a word at the opening, for it opens wide and fails at its first
   * reading.
   */
  private openBase(path: string | null = stateDatabaseOf(this.codexHome)): { db: Database } | null {
    if (path === null) return null;
    const settled = (db: Database): boolean => {
      try {
        db.query("SELECT count(*) FROM sqlite_master").get();
        return true;
      } catch {
        return false;
      }
    };
    const immutableUrl = "file:" + path.split("?").join("%3f").split("#").join("%23") + "?immutable=1";
    if (walBaseWithoutJournals(path)) {
      // The read that writes nothing goes first: the plain reader would
      // recreate the files of journal beside the base, or be refused.
      try {
        const db = new Database(immutableUrl, { readonly: true });
        if (settled(db)) return { db };
        db.close();
      } catch {
        // The URI may not be honoured: read the kept copy below.
      }
      try {
        const copy = copyOfBase(path);
        const db = new Database(copy, { readonly: true });
        if (settled(db)) return { db };
        db.close();
        // The copy does not settle: forget it, the next reading recopies.
        baseCopies.delete(path);
      } catch {
        baseCopies.delete(path);
      }
    }
    try {
      const db = new Database(path, { readonly: true });
      if (settled(db)) return { db };
      db.close();
    } catch {
      // Read as immutable below.
    }
    try {
      const db = new Database(immutableUrl, { readonly: true });
      if (settled(db)) return { db };
      db.close();
    } catch {
      // A base being written, or one this reader cannot open: nothing is answered this time.
    }
    return null;
  }

  /** The names of the threads, as the app keeps them in its index. */
  private threadNames(): Map<string, string> {
    const names = new Map<string, string>();
    let text: string;
    try {
      text = readFileSync(join(this.codexHome, "session_index.jsonl"), "utf8");
    } catch {
      return names;
    }
    for (const raw of text.split("\n")) {
      const record = documentOf(raw);
      const id = textOf(record.id);
      const name = textOf(record.thread_name);
      if (id !== null && name !== null) names.set(id, name);
    }
    return names;
  }

  private linkOf(row: CodexThreadRow): SpawnLink {
    const subagent = documentOf(documentOf(row.source).subagent);
    const spawn = documentOf(subagent.thread_spawn);
    const named = textOf(spawn.parent_thread_id) ?? textOf(row.attached_thread_parent_id);
    const definition = textOf(row.agent_role) ?? lastSegment(row.agent_path) ?? textOf(row.agent_nickname);
    if (Object.keys(spawn).length > 0 || named !== null) {
      return { parent: named, type: definition, task: textOf(row.first_user_message) };
    }
    if (Object.keys(subagent).length === 0) return NO_LINK;
    // A thread Codex started for another one (a review of the guardian) names its parent in the first line of its file alone.
    return {
      parent: this.parentInHead(row.rollout_path),
      type: textOf(subagent.other),
      task: textOf(row.first_user_message),
    };
  }

  private parentInHead(path: string): string | null {
    const kept = this.headParents.get(path);
    if (kept !== undefined) return kept;
    let parent: string | null = null;
    try {
      const fd = openSync(path, "r");
      try {
        const buffer = Buffer.alloc(HEAD_BYTES);
        const read = readSync(fd, buffer, 0, HEAD_BYTES, 0);
        const first = lineOf(buffer.toString("utf8", 0, read).split("\n")[0] ?? "");
        parent = first === null ? null : textOf(documentOf(first.payload).parent_thread_id);
      } finally {
        closeSync(fd);
      }
    } catch {
      // The file is gone, or its first line is not whole yet: nothing is kept, the next reading tries again.
      return null;
    }
    this.headParents.set(path, parent);
    return parent;
  }

  private sessionOf(row: CodexThreadRow, link: SpawnLink, names: Map<string, string>): DiscoveredSession {
    const createdAt = normalizeTimestamp(row.created_at_ms ?? row.created_at);
    const updatedAt = normalizeTimestamp(row.updated_at_ms ?? row.updated_at, createdAt);
    const archived = row.archived === 1;
    const child = link.parent !== null;
    const state = readTurnState(row.rollout_path);
    let writtenAt = Date.parse(updatedAt);
    try {
      writtenAt = Math.max(writtenAt, statSync(row.rollout_path).mtimeMs);
    } catch {
      // The file went between the two readings: the time of the base stands.
    }
    // A turn no process wrote to for a while is not at work, whatever its file says.
    const atWork = state?.open === true && !archived && !child && this.now() - writtenAt <= RUNNING_WRITE_WINDOW_MS;
    let status: SessionStatus = "idle";
    let summary = state?.answer ?? null;
    if (archived) {
      status = "archived";
    } else if (atWork) {
      status = "running";
      summary = state?.request ?? null;
    } else if (state?.error) {
      status = "error";
      summary = `Error: ${state.error}`;
    } else if (state?.last === "completed") {
      status = "completed";
    }
    // The title of a session: the name its index holds (written on the side of the agent), else
    // the start of its first message, a placeholder. A child goes by what it was asked, then by
    // the name of its index, then by the definition it ran under.
    const named = names.get(row.id) ?? null;
    const stored = textOf(row.title);
    const opening = textOf(row.first_user_message) ?? textOf(row.preview);
    const fallback = `Codex ${row.id.slice(0, 8)}`;
    let title: string;
    let titleSource: SessionTitleSource;
    if (child) {
      title = link.task ?? named ?? link.type ?? fallback;
      titleSource = "agent";
    } else if (named !== null) {
      title = named;
      titleSource = "agent";
    } else {
      title = stored ?? opening ?? fallback;
      titleSource = "placeholder";
    }
    return {
      agentType: "codex",
      nativeSessionId: row.id,
      cwd: textOf(row.cwd) ?? homedir(),
      title: truncateSummary(title, 90),
      titleSource,
      status,
      lastSummary: truncateSummary(summary ?? "Discovered Codex session"),
      createdAt,
      updatedAt,
      archivedAt: archived ? normalizeTimestamp(row.archived_at, updatedAt) : null,
      child,
      observesWork: !archived && !child,
      parentNativeId: link.parent,
      subagentType: child ? link.type : null,
      subagentTask: child ? link.task : null,
    };
  }

  /**
   * What a session was given first: the request of its owner as the base keeps it, else the first
   * one of its file. A subagent was briefed by its mother in words Codex keeps encrypted: nothing
   * of it is read.
   */
  public async readSessionOpening(nativeSessionId: string): Promise<SessionOpening | null> {
    const base = this.openBase();
    if (!base) return null;
    try {
      const row = base.db.query<CodexThreadRow, [string]>("SELECT * FROM threads WHERE id = ?").get(nativeSessionId);
      if (!row || this.linkOf(row).parent !== null) return null;
      const text =
        textOf(row.first_user_message) ?? (existsSync(row.rollout_path) ? firstRequestOf(row.rollout_path) : null);
      return text === null ? null : { text, parentTitle: null };
    } catch {
      return null;
    } finally {
      base.db.close();
    }
  }

  /** The parent of each session asked about, as the base keeps it: null for a main session. */
  public async readSessionParents(nativeSessionIds: readonly string[]): Promise<Map<string, string | null>> {
    const parents = new Map<string, string | null>();
    for (const id of nativeSessionIds) parents.set(id, null);
    const base = nativeSessionIds.length === 0 ? null : this.openBase();
    if (!base) return parents;
    try {
      const rows = base.db
        .query<CodexThreadRow, [string]>("SELECT * FROM threads WHERE id IN (SELECT value FROM json_each(?))")
        .all(JSON.stringify([...nativeSessionIds]));
      for (const row of rows) parents.set(row.id, this.linkOf(row).parent);
      return parents;
    } catch {
      return parents;
    } finally {
      base.db.close();
    }
  }

  /**
   * The transcript of a session as Codex keeps it: what its owner asked, what the assistant
   * answered, the summaries of its reasoning, and its tool calls with what each answered. The
   * answer is the end of the file: a thread that worked for hours is read in its last lines.
   */
  public async loadDiscoveredMessages(nativeSessionId: string, _cwd: string): Promise<ImportedMessage[]> {
    const base = this.openBase();
    if (!base) return [];
    try {
      const row = base.db.query<CodexThreadRow, [string]>("SELECT * FROM threads WHERE id = ?").get(nativeSessionId);
      if (!row || !existsSync(row.rollout_path)) return [];
      // The path of the agent in its team: what it told another is told apart from what another told it.
      const self = textOf(row.agent_path) ?? "/root";
      const tail = readTail<ImportedMessage>(
        row.rollout_path,
        TRANSCRIPT_TAIL_BYTES,
        TRANSCRIPT_TAIL_MAX_BYTES,
        (line) => transcriptEntry(line, self),
        (entries) => entries.length >= TRANSCRIPT_ENTRIES,
      );
      return tail === null ? [] : tail.items.slice(-TRANSCRIPT_ENTRIES);
    } catch {
      return [];
    } finally {
      base.db.close();
    }
  }

  /**
   * ThinnyTT reads the sessions of Codex and does not drive them: a turn is refused, and the
   * owner is told where to send it.
   */
  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    const why = "Codex is read from its app: ThinnyTT cannot start a turn in it.";
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({
        ok: false,
        nativeSessionId: opts.nativeSessionId,
        outputText: "",
        summary: why,
        error: why,
      }),
    };
  }
}
