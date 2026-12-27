import { Database } from "bun:sqlite";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { AgentAvailability, AgentCapabilities, SessionStatus, SessionTitleSource, ToolStatus } from "@thinnytt/shared";
import { AcpClient, applyAcpUpdate, mcpServersForProtocol, parseAcpUpdate } from "./acp-client";
import {
  applyAgentLine,
  bridgeCompactionReport,
  classifyAgentLine,
  compactionDue,
  createLegacyToolState,
  extractToolFilePaths,
  normalizeTimestamp,
  readBinaryVersion,
  resolveBinaryPath,
  stringifyToolInput,
  summarizeTurnOutput,
  truncateSummary,
  truncateToolOutput,
  type AgentAdapter,
  type AgentSkillRoot,
  type CompactionReport,
  type ContextGauge,
  type DiscoveryRequest,
  type DiscoveredSession,
  type ImportedMessage,
  type LegacyToolState,
  type SessionOpening,
  type StartTurnOptions,
  type TurnHandle,
  type TurnResult,
} from "./types";
import { agentEnvironment } from "./types";

function isFileExecutable(filePath: string): boolean {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

/** The sessions changed last that each discovery reads. */
const RECENT_SESSIONS = 100;
/** How many sessions asked about by id each discovery reads again at most. */
const REREAD_SESSIONS = 200;
/** How many children of one mother each discovery reads at most, the newest kept. */
const CHILDREN_PER_PARENT_MAX = 600;
/** How many children all the mothers together are read at most, the newest kept. */
const CHILDREN_TOTAL_MAX = 2500;
/** How long after its last write a session whose turn is open is still read as at work. */
const RUNNING_WRITE_WINDOW_MS = 10 * 60 * 1000;
/** How many of the last messages are looked into for the step that opens or closes a turn. */
const TAIL_MESSAGES = 4;
/** How many of the last messages of a session its transcript is read from. */
const TRANSCRIPT_MESSAGES = 120;
/** How many entries of that transcript are answered at most. */
const TRANSCRIPT_ENTRIES = 200;
/** How many of the first messages of a session are looked into for the first request of its owner. */
const OPENING_MESSAGES = 10;

/**
 * Whether the outcome of a turn says one of the given words. Read word by word, never as a
 * substring: "interrupted" holds "err", and a turn the user stopped is not a failure.
 */
function outcomeSays(outcome: string, words: string[]): boolean {
  return outcome
    .toLowerCase()
    .split(/[^a-z]+/)
    .some((word) => words.includes(word));
}

/**
 * Who wrote a title, as the base of ZCode says it: a title typed by the owner is the owner's, one
 * its model wrote is the agent's; the start of the first message is a placeholder.
 */
export function zcodeTitleSource(raw: string | null | undefined): SessionTitleSource {
  if (raw === "custom") return "owner";
  if (raw === "generated") return "agent";
  return "placeholder";
}

/** The modes of ZCode a turn runs in: `build` asks before it changes, `yolo` asks nothing. */
export const ZCODE_MODE_ASK = "build";
export const ZCODE_MODE_FULL = "yolo";

/**
 * The mode of ZCode for a turn of ThinnyTT. Null when the turn names none: the bridge then
 * keeps its own default, which creates every session in `yolo`.
 */
export function bridgeModeOf(approvals: StartTurnOptions["approvals"]): string | null {
  if (approvals === "ask") return ZCODE_MODE_ASK;
  if (approvals === "full") return ZCODE_MODE_FULL;
  return null;
}

/** The mode a session wore, as the bridge says it in its answer to `session/load`. Null when it says none. */
export function sessionModeOf(reply: Record<string, unknown>): string | null {
  const modes = reply.modes;
  if (modes === null || typeof modes !== "object") return null;
  const current = (modes as Record<string, unknown>).currentModeId;
  return typeof current === "string" && current.length > 0 ? current : null;
}

export interface ZCodeAdapterOptions {
  getNodeBinary?: () => string;
  getZCodeScript?: () => string;
  getAcpServerBin?: () => string;
  dbPath?: string;
  /** How many of the sessions changed last are read at each discovery. */
  recentLimit?: number;
  /** The home ZCode keeps its settings under. Defaults to the home of the daemon; a test gives a false one. */
  home?: string;
}

interface ZCodeSessionRow {
  id: string;
  directory: string | null;
  title: string | null;
  time_created: number | string | null;
  time_updated: number | string | null;
  time_archived: number | string | null;
  time_deleted: number | string | null;
  last_outcome: string | null;
  /** Missing in a base written by an older ZCode: every session is a main one there. */
  parent_id?: string | null;
}

/** One of the last messages of a session, as far as its step says whether a turn is open. */
interface TailMessageRow {
  id: string;
  role: string | null;
  failed: number | null;
}

/** A message of the transcript of a session, as far as its entries can be read from it. */
interface TranscriptMessageRow {
  id: string;
  time_created: number | null;
  data: string;
}

/** One part of a message of the transcript. */
interface TranscriptPartRow {
  time_created: number | null;
  data: string;
}

/** One entry read in the transcript of a session, before it belongs to a session of the base. */
type TranscriptEntry = ImportedMessage;

function recordOf(json: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(json) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function objectOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/**
 * Whether ZCode wrote a message or a part for the model alone: a reminder, a notice. ZCode keeps
 * it out of the transcript it shows, so it is kept out of the one read here.
 */
function forTheModelAlone(record: Record<string, unknown>): boolean {
  const semantics = objectOf(record.semantics);
  const metadata = objectOf(record.metadata);
  return (
    record.synthetic === true ||
    record.visibility === "model-only" ||
    semantics.transcriptVisibility === "hidden" ||
    semantics.uiVisibility === "hidden" ||
    metadata.visibility === "model-only" ||
    metadata.runtimeMessage !== undefined
  );
}

/** How long a reasoning or a tool call lasted, from the times ZCode gives it. Null when it cannot be said. */
function lasted(record: Record<string, unknown>): number | null {
  const time = objectOf(record.time);
  const start = [time.start, record.startedAt].find((value) => typeof value === "number");
  const end = [time.end, record.endedAt].find((value) => typeof value === "number");
  if (typeof start !== "number" || typeof end !== "number" || !Number.isFinite(end - start) || end < start) {
    return null;
  }
  return Math.round(end - start);
}

/** One tool call of the transcript, with what the tool answered and whether it is still at work. */
function toolEntry(piece: Record<string, unknown>, turnOpen: boolean, createdAt: string): TranscriptEntry {
  const state = objectOf(piece.state);
  const name = typeof piece.tool === "string" ? piece.tool : "tool";
  const status = state.status;
  // A call still marked running is at work only while the turn that made it is open: a process
  // that died leaves it marked so for good.
  const toolStatus: ToolStatus | null =
    status === "completed"
      ? "success"
      : status === "error"
        ? "failed"
        : turnOpen && (status === "running" || status === "pending")
          ? "running"
          : null;
  const answered = status === "error" ? state.error : state.output;
  // A call that launched a subagent names the session it opened, in the store of ZCode.
  const metadata = objectOf(piece.metadata);
  const childNativeId =
    typeof metadata.childSessionId === "string" && metadata.childSessionId.length > 0 ? metadata.childSessionId : null;
  return {
    role: "tool",
    kind: "tool_call",
    content: `Tool: ${name}`,
    toolName: name,
    toolInput: stringifyToolInput(state.input),
    toolStatus,
    toolOutput: truncateToolOutput(answered),
    toolCallId: typeof piece.callID === "string" ? piece.callID : null,
    filePaths: extractToolFilePaths(name, state.input),
    durationMs: lasted(state),
    createdAt,
    ...(childNativeId ? { childNativeId } : {}),
  };
}

export class ZCodeAdapter implements AgentAdapter {
  public readonly agentType = "zcode" as const;
  /** One flag, one line read in this source. */
  public readonly capabilities: AgentCapabilities = {
    discovery: true, // reads the base of ZCode (discoverSessions, this.dbPath).
    resume: true, // continues a session by `--resume <id>` and by session/load on the bridge (startOrContinueTurn, runViaAcp).
    streaming: true, // gives the text as it is written (applyAcpUpdate on the bridge, classifyAgentLine on the stream).
    thinking: true, // gives the reasoning apart from the answer (applyAcpUpdate, reasoning parts of loadDiscoveredMessages).
    approvals: true, // session/request_permission of the bridge asked to the owner (runViaAcp, onRequestPermission).
    contextGauge: true, // the usage_update of the bridge says the share of the window used (runViaAcp).
    usage: false, // the bridge forwards the gauge and not the tokens; the fallback by the stream of the CLI says them (classifyAgentLine).
    // The servers of a turn ride with the session its bridge opens or loads (runViaAcp). On the
    // command line, the fallback when the bridge is missing, ZCode takes none: its CLI has no flag for them.
    mcpServers: true,
    deniedTools: false, // the tools denied are never applied: ZCode refuses a tool by its exact name, never a whole server.
    skills: true, // loads the SKILL.md of the .zcode/skills folder (skills.ts, skillRoots).
    unattended: true, // runs a whole turn alone, non-interactive (startOrContinueTurn).
    selfSufficient: false, // needs node and the script of ZCode installed (startOrContinueTurn).
  };
  private readonly getNodeBinary: () => string;
  private readonly getZCodeScript: () => string;
  private readonly getAcpServerBin: () => string;
  private readonly dbPath: string;
  private readonly recentLimit: number;
  private readonly home: string;
  /** The compaction of a context still running for a session, by its native id: a next turn waits for it. */
  private readonly housekeeping = new Map<string, Promise<void>>();
  /** Where the last compaction of a session landed, and under which line, so that one is not started again at once. */
  private readonly lastCompaction = new Map<string, { after: number; threshold: number }>();
  /** What each mother asked of the children it launched, kept while the mother did not change. */
  private readonly spawns = new Map<
    string,
    { motherUpdated: string; byChild: Map<string, { type: string | null; task: string | null }> }
  >();
  /** Whether the base keeps the parent of a session. Asked once, kept for the life of the process: a base does not grow the column under us. */
  private parentColumn: boolean | null = null;

  constructor(options: ZCodeAdapterOptions = {}) {
    this.getNodeBinary = options.getNodeBinary ?? (() => "node");
    this.getZCodeScript =
      options.getZCodeScript ??
      (() => "/Applications/ZCode.app/Contents/Resources/glm/zcode.cjs");
    this.getAcpServerBin = options.getAcpServerBin ?? (() => process.env.THINNY_ZCODE_ACP_BIN ?? "");
    this.home = options.home ?? homedir();
    this.dbPath = options.dbPath ?? join(this.home, ".zcode", "cli", "db", "db.sqlite");
    const limit = options.recentLimit ?? RECENT_SESSIONS;
    this.recentLimit = Number.isInteger(limit) && limit > 0 ? limit : RECENT_SESSIONS;
  }

  /**
   * The model ids ZCode keeps in its own settings, its default first. Read from
   * `.zcode/v2/config.json` of the home alone: model identifiers, never a token nor a key.
   * Empty when the file is missing or unreadable.
   */
  public localModels(): string[] {
    const models: string[] = [];
    try {
      const path = join(this.home, ".zcode", "v2", "config.json");
      if (!existsSync(path)) return models;
      const data = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
      // Read only model identifiers, never tokens or API keys
      if (typeof data.defaultModel === "string") models.push(data.defaultModel);
      if (typeof data.model === "string") models.push(data.model);
      const providers = data.providers as Record<string, unknown> | undefined;
      if (providers && typeof providers === "object") {
        for (const entry of Object.values(providers)) {
          if (!entry || typeof entry !== "object") continue;
          const obj = entry as Record<string, unknown>;
          if (Array.isArray(obj.models)) {
            for (const m of obj.models) {
              if (typeof m === "string") models.push(m);
              else if (m && typeof m === "object" && typeof (m as Record<string, unknown>).id === "string") {
                models.push(String((m as Record<string, unknown>).id));
              }
            }
          }
        }
      }
    } catch {
      // Ignore unreadable local config
    }
    return models;
  }

  /**
   * The folder of skills ZCode reads beside the shared `.agents/skills`, in its home. A folder
   * only, named here alone: ZCode keeps no skills of its own in a project.
   */
  public skillRoots(_cwd: string, home: string): AgentSkillRoot[] {
    return [{ origin: "user", scope: "zcode", dir: join(home, ".zcode", "skills") }];
  }

  /**
   * The file where ZCode keeps its keys, under the home given. Named here alone: no file
   * outside the adapters decides on it.
   */
  public credentialFiles(home: string): string[] {
    return [join(home, ".zcode", "v2", "config.json")];
  }

  public async detect(): Promise<AgentAvailability> {
    const nodePath = await resolveBinaryPath(this.getNodeBinary());
    const scriptPath = this.getZCodeScript();
    const scriptExists = Boolean(scriptPath && existsSync(scriptPath));
    const installed = Boolean(nodePath && scriptExists);
    const version =
      installed && nodePath
        ? await readBinaryVersion(nodePath, [scriptPath, "--version"])
        : null;
    const acpBin = this.resolveAcpServerPath();

    return {
      agentType: this.agentType,
      installed,
      binaryPath: installed ? scriptPath : null,
      acpAvailable: Boolean(installed && acpBin),
      version,
    };
  }

  private resolveAcpServerPath(): string | null {
    const configuredBin = this.getAcpServerBin().trim();
    if (configuredBin.length > 0 && isFileExecutable(configuredBin)) {
      return configuredBin;
    }
    const knownLocations = [
      join(process.cwd(), "node_modules", "zcode-acp-server", "dist", "cli.js"),
      join(homedir(), ".bun", "install", "global", "node_modules", "zcode-acp-server", "dist", "cli.js"),
      // Bundled location inside ThinnyTT.app (standalone compiled daemon)
      join(dirname(process.execPath), "zcode-acp", "node_modules", "zcode-acp-server", "dist", "cli.js"),
      join(dirname(process.execPath), "..", "Resources", "zcode-acp", "node_modules", "zcode-acp-server", "dist", "cli.js"),
    ];
    for (const location of knownLocations) {
      if (existsSync(location)) {
        return location;
      }
    }
    return null;
  }

  public async discoverSessions(request: DiscoveryRequest = {}): Promise<DiscoveredSession[]> {
    if (!existsSync(this.dbPath)) {
      return [];
    }

    let db: Database | null = null;
    try {
      const opened = new Database(this.dbPath, { readonly: true });
      db = opened;
      const withParent = this.hasParentColumn(opened);
      // The window holds the main sessions alone: a subagent is read through its mother, whose
      // children come with it below.
      const recent = opened
        .query<ZCodeSessionRow, [number]>(
          withParent
            ? `SELECT id, directory, title, time_created, time_updated, time_archived, time_deleted, last_outcome, parent_id
               FROM session
               WHERE time_deleted IS NULL AND parent_id IS NULL
               ORDER BY time_updated DESC
               LIMIT ?`
            : `SELECT id, directory, title, time_created, time_updated, time_archived, time_deleted, last_outcome
               FROM session
               WHERE time_deleted IS NULL
               ORDER BY time_updated DESC
               LIMIT ?`,
        )
        .all(this.recentLimit);
      const kept = new Set(recent.map((row) => row.id));
      const rows = [
        ...recent,
        ...this.readAgain(opened, request.refreshIds ?? [], kept),
        ...this.childrenOf(opened, [...kept, ...(request.refreshIds ?? [])]),
      ];
      const titleSources = this.titleSourcesOf(opened, rows.map((row) => row.id));
      const transcript = this.hasTranscript(opened);
      // What each mother asked of its children, read in its transcript once per mother and for as
      // long as the mother did not change.
      const spawnByChild = new Map<string, { type: string | null; task: string | null }>();
      if (withParent) {
        const known = request.knownSubagents;
        const mothers = new Map<string, ZCodeSessionRow>();
        const children = new Map<string, ZCodeSessionRow[]>();
        for (const row of rows) {
          if (row.parent_id) {
            const list = children.get(row.parent_id) ?? [];
            list.push(row);
            children.set(row.parent_id, list);
          } else {
            mothers.set(row.id, row);
          }
        }
        for (const [motherId, list] of children) {
          const mother = mothers.get(motherId);
          // Her transcript is not in this reading: as today, nothing names her children here.
          if (!mother) continue;
          const version = String(mother.time_updated ?? "");
          const kept = this.spawns.get(motherId);
          if (kept !== undefined && kept.motherUpdated === version) {
            for (const [childId, spawn] of kept.byChild) spawnByChild.set(childId, spawn);
            continue;
          }
          // A reading goes through the mother for a child that nothing accounts for: neither the
          // base (the task of the child), nor a reading the base remembers at this very version.
          const readHere = version !== "" ? known?.readVersions.get(motherId) : undefined;
          const unknown = list.some((child) => !known?.tasks.has(child.id));
          if (!unknown || readHere === version) continue;
          const read = this.spawnsOf(opened, motherId, version);
          if (read === null) continue;
          for (const [childId, spawn] of read) spawnByChild.set(childId, spawn);
          request.noteSpawnRead?.(motherId, version);
        }
        // A child the reading did not name keeps what the base holds of it.
        for (const row of rows) {
          if (!row.parent_id || spawnByChild.has(row.id)) continue;
          const spawn = known?.tasks.get(row.id);
          if (spawn) spawnByChild.set(row.id, spawn);
        }
      }

      return rows
        .filter((row) => typeof row.id === "string" && row.id.length > 0)
        .map((row): DiscoveredSession => {
          const archived = row.time_archived !== null && row.time_archived !== undefined && row.time_archived !== "";
          const archivedAt = archived ? normalizeTimestamp(row.time_archived) : null;
          const outcome = (row.last_outcome ?? "").toLowerCase();
          const failed = outcomeSays(outcome, ["error", "errors", "failed", "failure", "fail"]);
          // A session that went on after its failed turn did not stay failed.
          const movedOn = !archived && failed && this.movedOnSinceFailure(opened, row.id);
          let status: SessionStatus = "idle";
          if (archived) {
            status = "archived";
          } else if (failed) {
            status = movedOn ? "idle" : "error";
          } else if (outcomeSays(outcome, ["ok", "success", "successful", "complete", "completed"])) {
            status = "completed";
          }
          // A failed turn says why, so a quota spent on the provider is not read as a bug in the code.
          const failure = status === "error" ? this.lastErrorOf(opened, row.id) : null;

          const createdAt = normalizeTimestamp(row.time_created);
          const updatedAt = normalizeTimestamp(row.time_updated, createdAt);
          // ZCode keeps the outcome of the last turn that ended: read from it alone, a session mid-turn
          // showed the verdict of the one before. The transcript says whether a turn is open, and a
          // session no process wrote to for a while is not at work whatever its transcript says.
          const child = Boolean(row.parent_id);
          const observesWork = transcript && !archived && !child;
          const lastWrite = Date.parse(updatedAt);
          const atWork =
            observesWork &&
            Date.now() - lastWrite <= RUNNING_WRITE_WINDOW_MS &&
            this.turnIsOpen(opened, row.id);
          const request = atWork ? this.requestOf(opened, row.id) : null;

          const cwd = row.directory && row.directory.trim().length > 0 ? row.directory : homedir();
          const storedTitle = row.title && row.title.trim().length > 0 ? row.title.trim() : null;
          const source = titleSources.get(row.id) ?? "placeholder";
          const spawn = spawnByChild.get(row.id);
          const task = child ? (spawn?.task?.trim() || null) : null;
          const type = child ? (spawn?.type?.trim() || null) : null;
          // The title of a child: the task its mother gave it, then the name the store holds when
          // it says who wrote it, then the definition it ran under, then the title of a session
          // nobody named.
          let title = storedTitle ?? `ZCode ${row.id.slice(0, 8)}`;
          let titleSource = source;
          if (child && task) {
            title = task;
            titleSource = "agent";
          } else if (child && source === "placeholder" && type) {
            title = type;
            titleSource = "agent";
          }

          return {
            agentType: "zcode",
            nativeSessionId: row.id,
            cwd,
            title: truncateSummary(title, 90),
            titleSource,
            status: atWork ? "running" : status,
            lastSummary: request
              ? truncateSummary(request)
              : failure
                ? truncateSummary(`Error: ${failure}`)
                : row.last_outcome && !movedOn
                  ? `Outcome: ${row.last_outcome}`
                  : "Discovered ZCode session",
            createdAt,
            updatedAt,
            archivedAt,
            child,
            observesWork,
            parentNativeId: child ? (row.parent_id ?? null) : null,
            subagentType: type,
            subagentTask: task,
          };
        });
    } catch {
      return [];
    } finally {
      try {
        db?.close();
      } catch {
        // Ignore close error
      }
    }
  }

  /**
   * Whether the base keeps the parent of a session, the mark of a subagent. A base written by an
   * older ZCode has no such column: every session is a main one there.
   */
  private hasParentColumn(db: Database): boolean {
    if (this.parentColumn !== null) return this.parentColumn;
    try {
      const columns = db.query<{ name: string }, []>("PRAGMA table_info(session)").all();
      this.parentColumn = columns.some((column) => column.name === "parent_id");
    } catch {
      this.parentColumn = false;
    }
    return this.parentColumn;
  }

  /**
   * The children of the given mothers, the newest of each first: at most six hundred per mother,
   * and 2500 over all the mothers, so that one mother that spawned for hours does not flood the
   * reading. A base written by an older ZCode keeps no children at all.
   */
  private childrenOf(db: Database, motherIds: readonly string[]): ZCodeSessionRow[] {
    if (!this.hasParentColumn(db) || motherIds.length === 0) return [];
    try {
      return db
        .query<ZCodeSessionRow, [string, number, number]>(
          `SELECT id, directory, title, time_created, time_updated, time_archived, time_deleted, last_outcome, parent_id FROM (
             SELECT s.*, ROW_NUMBER() OVER (PARTITION BY s.parent_id ORDER BY s.time_updated DESC) AS rank_in_parent
             FROM session s
             WHERE s.time_deleted IS NULL AND s.parent_id IN (SELECT value FROM json_each(?))
           ) WHERE rank_in_parent <= ?
           ORDER BY time_updated DESC
           LIMIT ?`,
        )
        .all(JSON.stringify([...motherIds]), CHILDREN_PER_PARENT_MAX, CHILDREN_TOTAL_MAX);
    } catch {
      return [];
    }
  }

  /**
   * What a mother asked of each child it launched: the definition and the task of the Agent call
   * that opened the child, read in the transcript of the mother. Read once per mother, and again
   * only when the mother changed since; the cap of the children is silent, a reading that runs
   * every thirty seconds may not flood the log. A base that keeps no transcript, or a part that
   * is not JSON, answers null: nothing is cached, so the next reading tries again.
   */
  private spawnsOf(
    db: Database,
    motherId: string,
    motherUpdated: string,
  ): Map<string, { type: string | null; task: string | null }> | null {
    const kept = this.spawns.get(motherId);
    if (kept && kept.motherUpdated === motherUpdated) return kept.byChild;
    const byChild = new Map<string, { type: string | null; task: string | null }>();
    try {
      const rows = db
        .query<{ child: string | null; type: string | null; task: string | null }, [string]>(
          `SELECT json_extract(data, '$.metadata.childSessionId') AS child,
                  json_extract(data, '$.state.input.subagent_type') AS type,
                  json_extract(data, '$.state.input.description') AS task
           FROM part
           WHERE session_id = ?
             AND json_extract(data, '$.type') = 'tool'
             AND json_extract(data, '$.tool') = 'Agent'
             AND json_extract(data, '$.metadata.childSessionId') IS NOT NULL`,
        )
        .all(motherId);
      for (const row of rows) {
        if (typeof row.child === "string" && row.child.length > 0) {
          byChild.set(row.child, { type: row.type, task: row.task });
        }
      }
      // The cache keeps a reading that went through: a failed one is written nowhere, so the next
      // reading tries again instead of answering nothing until the mother changes.
      this.spawns.set(motherId, { motherUpdated, byChild });
    } catch {
      // No transcript, or a part that cannot be read: the children keep the title of their store.
      return null;
    }
    return byChild;
  }

  /**
   * Who wrote the title of each of the given sessions, when the base keeps it. A base written
   * by an older ZCode has no such column: there every title is the start of a message.
   */
  private titleSourcesOf(db: Database, ids: string[]): Map<string, SessionTitleSource> {
    const sources = new Map<string, SessionTitleSource>();
    if (ids.length === 0) return sources;
    try {
      const rows = db
        .query<{ id: string; title_source: string | null }, [string]>(
          `SELECT id, title_source FROM session
           WHERE id IN (SELECT value FROM json_each(?))`,
        )
        .all(JSON.stringify(ids));
      for (const row of rows) {
        sources.set(row.id, zcodeTitleSource(row.title_source));
      }
      return sources;
    } catch {
      return sources;
    }
  }

  /**
   * What a session was given first: the first message of its owner, not one written for the
   * model alone, and the title of the session it is a subagent of. Nothing when the base keeps
   * no transcript, or when the session is gone.
   */
  public async readSessionOpening(nativeSessionId: string): Promise<SessionOpening | null> {
    if (!existsSync(this.dbPath)) return null;
    let db: Database | null = null;
    try {
      const opened = new Database(this.dbPath, { readonly: true });
      db = opened;
      const messages = opened
        .query<{ id: string; data: string }, [string, number]>(
          `SELECT id, data FROM message
           WHERE session_id = ? AND json_extract(data, '$.role') = 'user'
           ORDER BY sequence ASC, time_created ASC, rowid ASC
           LIMIT ?`,
        )
        .all(nativeSessionId, OPENING_MESSAGES);
      const parts = opened.query<{ data: string }, [string]>(
        `SELECT data FROM part
         WHERE message_id = ? AND json_extract(data, '$.type') = 'text'
         ORDER BY sequence ASC, time_created ASC, id ASC`,
      );
      for (const message of messages) {
        const record = recordOf(message.data);
        if (!record || forTheModelAlone(record)) continue;
        for (const part of parts.all(message.id)) {
          const piece = recordOf(part.data);
          if (!piece || forTheModelAlone(piece)) continue;
          const text = typeof piece.text === "string" ? piece.text.trim() : "";
          if (text) return { text, parentTitle: this.parentTitleOf(opened, nativeSessionId) };
        }
      }
      return null;
    } catch {
      return null;
    } finally {
      try {
        db?.close();
      } catch {
        // Ignore close error
      }
    }
  }

  /**
   * The title of the session this one is a subagent of, as ZCode keeps it. Null without a
   * parent, and on a base written before it kept parents.
   */
  private parentTitleOf(db: Database, nativeSessionId: string): string | null {
    try {
      const row = db
        .query<{ title: string | null }, [string]>(
          `SELECT title FROM session WHERE id = (SELECT parent_id FROM session WHERE id = ?)`,
        )
        .get(nativeSessionId);
      return row?.title?.trim() || null;
    } catch {
      return null;
    }
  }

  /**
   * Whether the session went on after its failed turn. ZCode keeps the outcome of the last turn
   * that ended: a turn started since shows only through the answers written after the error.
   */
  private movedOnSinceFailure(db: Database, sessionId: string): boolean {
    try {
      const row = db
        .query<{ moved: number }, [string, string]>(
          `SELECT EXISTS (
             SELECT 1 FROM message
             WHERE session_id = ?
               AND json_extract(data, '$.role') = 'assistant'
               AND time_created > (
                 SELECT max(time_created) FROM message
                 WHERE session_id = ?
                   AND json_extract(data, '$.role') = 'assistant'
                   AND json_extract(data, '$.error') IS NOT NULL
               )
           ) AS moved`,
        )
        .get(sessionId, sessionId);
      return row?.moved === 1;
    } catch {
      return false;
    }
  }

  /**
   * The sessions asked about by id that the recent ones do not hold: a session shown open or
   * failed is read again after it stopped being recent. A deleted one is not answered, and
   * neither is a subagent: a child is read through its mother, whose children come with it.
   */
  private readAgain(db: Database, ids: readonly string[], recent: Set<string>): ZCodeSessionRow[] {
    const wanted = ids.filter((id) => !recent.has(id)).slice(0, REREAD_SESSIONS);
    if (wanted.length === 0) return [];
    const withParent = this.hasParentColumn(db);
    return db
      .query<ZCodeSessionRow, [string]>(
        withParent
          ? `SELECT id, directory, title, time_created, time_updated, time_archived, time_deleted, last_outcome, parent_id
             FROM session
             WHERE time_deleted IS NULL AND parent_id IS NULL AND id IN (SELECT value FROM json_each(?))`
          : `SELECT id, directory, title, time_created, time_updated, time_archived, time_deleted, last_outcome
             FROM session
             WHERE time_deleted IS NULL AND id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(wanted));
  }

  /**
   * The parent of each session asked about, as the base keeps it: null for a main session, and
   * for every session of a base written before it kept parents.
   */
  public async readSessionParents(nativeSessionIds: readonly string[]): Promise<Map<string, string | null>> {
    const parents = new Map<string, string | null>();
    for (const id of nativeSessionIds) parents.set(id, null);
    if (nativeSessionIds.length === 0 || !existsSync(this.dbPath)) return parents;
    let db: Database | null = null;
    try {
      const opened = new Database(this.dbPath, { readonly: true });
      db = opened;
      if (!this.hasParentColumn(opened)) return parents;
      const rows = opened
        .query<{ id: string; parent_id: string | null }, [string]>(
          `SELECT id, parent_id FROM session WHERE id IN (SELECT value FROM json_each(?))`,
        )
        .all(JSON.stringify([...nativeSessionIds]));
      for (const row of rows) parents.set(row.id, row.parent_id ?? null);
      return parents;
    } catch {
      return parents;
    } finally {
      try {
        db?.close();
      } catch {
        // Ignore close error
      }
    }
  }

  /**
   * Why a session failed, as its provider said it: the error carried by its last answer that has one.
   * Null when the base keeps no such message (an older base has no table of messages at all).
   */
  private lastErrorOf(db: Database, sessionId: string): string | null {
    try {
      const row = db
        .query<{ data: string }, [sessionId: string]>(
          `SELECT data FROM message
           WHERE session_id = ?
             AND json_extract(data, '$.role') = 'assistant'
             AND json_extract(data, '$.error') IS NOT NULL
           ORDER BY time_created DESC
           LIMIT 1`,
        )
        .get(sessionId);
      if (!row) return null;
      const error = (JSON.parse(row.data) as { error?: { message?: unknown; data?: { message?: unknown } } })
        .error;
      const message = error?.data?.message ?? error?.message;
      if (typeof message !== "string" || message.trim().length === 0) return null;
      // The provider ends its message with the id of the request, which tells the reader nothing.
      return message.trim().replace(/\[[0-9a-f]{16,}\]$/, "").trim();
    } catch {
      return null;
    }
  }

  /** Whether the base keeps the transcript, the only place that says a turn is running. */
  private hasTranscript(db: Database): boolean {
    try {
      const tables = new Set(
        db
          .query<{ name: string }, []>(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('message', 'part')",
          )
          .all()
          .map((row) => row.name),
      );
      return tables.has("message") && tables.has("part");
    } catch {
      return false;
    }
  }

  /**
   * Whether the last turn of the session is open. ZCode closes each step of the assistant with
   * "tool-calls" while the turn goes on and with "stop" once it has answered; a turn that was
   * stopped keeps its last answer with an error. Only read for a session written to since: a
   * process that died leaves the transcript of its turn open for good.
   */
  private turnIsOpen(db: Database, sessionId: string): boolean {
    try {
      const messages = db
        .query<TailMessageRow, [string, number]>(
          `SELECT id, json_extract(data, '$.role') AS role, json_extract(data, '$.error') IS NOT NULL AS failed
           FROM message
           WHERE session_id = ?
           ORDER BY time_created DESC, rowid DESC
           LIMIT ?`,
        )
        .all(sessionId, TAIL_MESSAGES);
      for (const message of messages) {
        // A user message is an answer of a tool or a reminder: the step that matters is older.
        if (message.role !== "assistant") continue;
        const step = db
          .query<{ type: string | null; reason: string | null }, [string]>(
            `SELECT json_extract(data, '$.type') AS type, json_extract(data, '$.reason') AS reason
             FROM part
             WHERE message_id = ? AND json_extract(data, '$.type') IN ('step-start', 'step-finish')
             ORDER BY sequence DESC, time_created DESC
             LIMIT 1`,
          )
          .get(message.id);
        // A message that holds no step, as one written for a timeline, says nothing.
        if (!step) continue;
        return message.failed !== 1 && !(step.type === "step-finish" && step.reason === "stop");
      }
      // No step at all: a turn asked an instant ago, whose first answer is not written yet.
      return messages[0]?.role === "user";
    } catch {
      return false;
    }
  }

  /** The last request of the owner, shown while the session works on it. Null when the base keeps none. */
  private requestOf(db: Database, sessionId: string): string | null {
    try {
      const input = db
        .query<{ message_id: string | null }, [string]>(
          `SELECT promoted_message_id AS message_id FROM session_input
           WHERE session_id = ? AND promoted_message_id IS NOT NULL
           ORDER BY time_created DESC
           LIMIT 1`,
        )
        .get(sessionId);
      if (!input?.message_id) return null;
      const part = db
        .query<{ text: string | null }, [string]>(
          `SELECT json_extract(data, '$.text') AS text FROM part
           WHERE message_id = ? AND json_extract(data, '$.type') = 'text'
           ORDER BY sequence ASC, time_created ASC
           LIMIT 1`,
        )
        .get(input.message_id);
      const text = part?.text?.trim();
      return text ? text : null;
    } catch {
      return null;
    }
  }

  /**
   * The transcript of a session as ZCode keeps it: what its owner asked, what the assistant
   * answered, its reasoning and its tool calls with what each tool answered. What was written for
   * the model alone is left out, as ZCode leaves it out of the transcript it shows. The answer is
   * the end of the transcript: an agent that works for hours writes more than a page can read.
   */
  public async loadDiscoveredMessages(
    nativeSessionId: string,
    _cwd: string,
  ): Promise<TranscriptEntry[]> {
    if (!existsSync(this.dbPath)) return [];
    let db: Database | null = null;
    try {
      const opened = new Database(this.dbPath, { readonly: true });
      db = opened;
      if (!this.hasTranscript(opened)) return [];
      const turnOpen = this.turnIsOpen(opened, nativeSessionId);
      const messages = opened
        .query<TranscriptMessageRow, [string, number]>(
          `SELECT id, time_created, data FROM message
           WHERE session_id = ?
           ORDER BY sequence DESC, time_created DESC, rowid DESC
           LIMIT ?`,
        )
        .all(nativeSessionId, TRANSCRIPT_MESSAGES)
        .reverse();
      const partsOf = opened.query<TranscriptPartRow, [string]>(
        `SELECT time_created, data FROM part
         WHERE message_id = ?
         ORDER BY sequence ASC, time_created ASC, id ASC`,
      );

      const entries: TranscriptEntry[] = [];
      for (const message of messages) {
        const record = recordOf(message.data);
        if (!record || (record.role !== "user" && record.role !== "assistant") || forTheModelAlone(record)) {
          continue;
        }
        const role = record.role;
        const saidAt = normalizeTimestamp(message.time_created);
        for (const part of partsOf.all(message.id)) {
          const piece = recordOf(part.data);
          if (!piece || forTheModelAlone(piece)) continue;
          const createdAt = normalizeTimestamp(part.time_created, saidAt);
          const text = typeof piece.text === "string" ? piece.text.trim() : "";
          if (piece.type === "text" && text) {
            entries.push({ role, content: text, toolName: null, toolInput: null, createdAt });
          } else if (role === "assistant" && piece.type === "reasoning" && text) {
            entries.push({
              role,
              kind: "thinking",
              content: text,
              toolName: null,
              toolInput: null,
              durationMs: lasted(piece),
              createdAt,
            });
          } else if (role === "assistant" && piece.type === "tool") {
            entries.push(toolEntry(piece, turnOpen, createdAt));
          }
        }
      }
      // Within a step ZCode numbers its parts in another order than it writes them: a tool call
      // may come before the reasoning it follows. The transcript is read in the order of time.
      entries.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
      return entries.slice(-TRANSCRIPT_ENTRIES);
    } catch {
      return [];
    } finally {
      try {
        db?.close();
      } catch {
        // Ignore close error
      }
    }
  }

  public startOrContinueTurn(opts: StartTurnOptions): {
    handle: TurnHandle;
    resultPromise: Promise<TurnResult>;
  } {
    let acpClient: AcpClient | null = null;
    let acpSessionId: string | null = opts.nativeSessionId;
    let cancelled = false;
    let proc: ReturnType<typeof Bun.spawn> | null = null;
    let resolvedNativeId: string | null = opts.nativeSessionId;

    const cancel = async (): Promise<void> => {
      cancelled = true;
      if (acpClient && acpSessionId) {
        acpClient.cancel(acpSessionId);
      }
      if (acpClient) {
        await acpClient.close();
      }
      if (proc) {
        try {
          proc.kill("SIGTERM");
        } catch {
          // Ignore
        }
      }
    };

    const resultPromise = (async (): Promise<TurnResult> => {
      // A compaction of the context launched at the end of the last turn may still be running: the
      // agent works on the session then, and a turn started in the middle of it would be refused.
      if (opts.nativeSessionId && this.housekeeping.has(opts.nativeSessionId)) {
        opts.callbacks.onMessage?.({
          role: "system",
          content: "Waiting for the compaction of the context started after the last turn.",
        });
        await this.settleHousekeeping(opts.nativeSessionId);
        if (cancelled) {
          return {
            ok: false,
            nativeSessionId: resolvedNativeId,
            outputText: "",
            summary: "Cancelled",
            cancelled: true,
          };
        }
      }
      // Preferred path: drive ZCode through the official zcode-acp-server bridge
      const acpBin = this.resolveAcpServerPath();
      if (acpBin) {
        const acpNodePath = await resolveBinaryPath(this.getNodeBinary());
        const acpScriptPath = this.getZCodeScript();
        if (acpNodePath && acpScriptPath && existsSync(acpScriptPath)) {
          try {
            return await this.runViaAcp(opts, acpBin, acpNodePath, acpScriptPath, (sid) => {
              acpSessionId = sid;
              resolvedNativeId = sid;
              opts.callbacks.onNativeSessionId?.(sid);
            }, (client) => {
              acpClient = client;
            }, () => cancelled);
          } catch (err) {
            if (cancelled) {
              return {
                ok: false,
                nativeSessionId: resolvedNativeId,
                outputText: "",
                summary: "Cancelled",
                cancelled: true,
              };
            }
            // Fall through to legacy CLI mode when the ACP bridge is unavailable
            const message = err instanceof Error ? err.message : String(err);
            // The command line takes no MCP server: a turn that was given some says what its agent lacks.
            const withoutServers = opts.mcpServers?.length
              ? " The MCP servers of the turn are not handed over on the command line: the agent goes without Computer Use this turn."
              : "";
            opts.callbacks.onMessage?.({
              role: "system",
              content: `zcode-acp unavailable, falling back to CLI: ${message}${withoutServers}`,
            });
          }
        }
      }

      const nodePath = await resolveBinaryPath(this.getNodeBinary());
      const scriptPath = this.getZCodeScript();
      if (!nodePath || !scriptPath || !existsSync(scriptPath)) {
        return {
          ok: false,
          nativeSessionId: opts.nativeSessionId,
          outputText: "",
          summary: "ZCode runtime or script not found",
          error: `ZCode not available (node=${nodePath ?? "missing"}, script=${scriptPath})`,
        };
      }

      const args = [nodePath, scriptPath, "-p", opts.prompt, "--json", "--cwd", opts.cwd];
      if (opts.model && opts.model.trim().length > 0) {
        args.push("--model", opts.model.trim());
      }
      if (opts.nativeSessionId) {
        args.push("--resume", opts.nativeSessionId);
      }

      const chunks: string[] = [];
      const toolState = createLegacyToolState();
      let finalResult = "";

      try {
        proc = Bun.spawn(args, {
          cwd: opts.cwd,
          // The key of the assistant stays with the daemon.
          env: agentEnvironment(),
          // stdin must be closed: a non-interactive run that inherits an open stdin can wait on it forever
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
                  this.handleLine(line, opts, { chunks, toolState }, (sid) => {
                    resolvedNativeId = sid;
                    opts.callbacks.onNativeSessionId?.(sid);
                  }, (res) => {
                    finalResult = res;
                  });
                }
                nl = buffer.indexOf("\n");
              }
            }
            const tail = buffer.trim();
            if (tail) {
              this.handleLine(tail, opts, { chunks, toolState }, (sid) => {
                resolvedNativeId = sid;
                opts.callbacks.onNativeSessionId?.(sid);
              }, (res) => {
                finalResult = res;
              });
            }
          } finally {
            reader.releaseLock();
          }
        }

        const [exitCode, stderrText] = await Promise.all([proc.exited, stderrPromise]);
        const outputText = (finalResult || chunks.join("")).trim();

        if (cancelled) {
          return {
            ok: false,
            nativeSessionId: resolvedNativeId,
            outputText,
            summary: "Cancelled",
            cancelled: true,
          };
        }

        if (exitCode !== 0) {
          const errMsg = outputText || stderrText.trim() || `ZCode exited with code ${exitCode}`;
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

  private async runViaAcp(
    opts: StartTurnOptions,
    acpBin: string,
    nodePath: string,
    zcodeScript: string,
    onSessionId: (sid: string) => void,
    onClient: (client: AcpClient) => void,
    isCancelled: () => boolean,
  ): Promise<TurnResult> {
    const chunks: string[] = [];
    const toolNames = new Map<string, string>();
    let client: AcpClient | null = null;
    let sessionId: string | null = opts.nativeSessionId;
    // What the bridge says of the context during the turn: what is used, and the window.
    let gauge = null as ContextGauge | null;
    // True once the stream of the bridge belongs to a compaction and no more to the turn.
    let compacting = false;
    // True when a compaction took the bridge over: the turn leaves it open, and the compaction closes it.
    let keepOpen = false;
    // The mode a resumed session wore, to be given back when the turn ends. Null for a session
    // the turn created, or one left in its own mode.
    let modeToGiveBack: string | null = null;
    // What the bridge says of the mode of the session it loaded.
    let ownMode: string | null = null;

    try {
      const acpEnv: Record<string, string> = { ZCODE_BIN: zcodeScript, ZCODE_NODE: nodePath };
      if (opts.model && opts.model.trim().length > 0) {
        acpEnv.ZCODE_MODEL = opts.model.trim();
      }
      // A session the turn creates asks before it changes under "ask". Under "full" the bridge
      // creates it in "yolo", its own default.
      if (opts.approvals === "ask") acpEnv.ZCODE_ACP_MODE = ZCODE_MODE_ASK;
      client = new AcpClient({
        command: [nodePath, acpBin],
        cwd: opts.cwd,
        env: acpEnv,
        onSessionUpdate: (params) => {
          const update = parseAcpUpdate(params);
          // Past the turn, the words of the bridge are the summary the agent writes of the session, not an answer.
          if (compacting && update.type !== "usage") return;
          if (update.type === "usage") gauge = { used: update.used, size: update.size };
          applyAcpUpdate(update, opts.callbacks, chunks, toolNames);
        },
        onRequestPermission: async (params) => {
          if (!opts.callbacks.onApprovalRequest) return "deny";
          const toolName = params.toolCall?.title ?? params.toolCall?.kind ?? "zcode_permission";
          return opts.callbacks.onApprovalRequest({
            toolName,
            description: params.toolCall?.title ?? `ZCode requested permission for ${toolName}`,
            payload: params as Record<string, unknown>,
          });
        },
      });
      onClient(client);

      // The bridge keeps the servers of a session in memory and hands them to the agent with the session it
      // opens or loads: they ride with every session call of this turn.
      const mcpServers = mcpServersForProtocol(opts.mcpServers);
      await client.initialize();
      if (opts.nativeSessionId) {
        try {
          const loaded = await client.loadSession(opts.nativeSessionId, opts.cwd, mcpServers);
          sessionId = opts.nativeSessionId;
          ownMode = sessionModeOf(loaded);
        } catch {
          const created = await client.newSession(opts.cwd, mcpServers);
          sessionId = created.sessionId;
        }
      } else {
        const created = await client.newSession(opts.cwd, mcpServers);
        sessionId = created.sessionId;
      }
      if (sessionId) {
        onSessionId(sessionId);
      }
      // A session resumed from elsewhere keeps the mode it was given there, except a plan: the
      // turn runs in the mode of ThinnyTT, and the session gets its own back when the turn ends.
      // A bridge that refuses the switch changes nothing: the orchestrator then answers each
      // request of the agent as the mode says.
      const mode = bridgeModeOf(opts.approvals);
      if (ownMode !== null && mode !== null && ownMode !== "plan" && ownMode !== mode) {
        modeToGiveBack = await client.setMode(sessionId!, mode).then(
          () => ownMode,
          () => null,
        );
      }

      await client.prompt(sessionId!, opts.prompt);
      const cancelled = isCancelled();
      const outputText = chunks.join("").trim();
      const result: TurnResult = {
        ok: !cancelled,
        nativeSessionId: sessionId,
        outputText,
        summary: summarizeTurnOutput(outputText || "Turn completed"),
        cancelled,
      };
      if (client && sessionId && gauge) {
        const last = this.lastCompaction.get(sessionId);
        if (
          !cancelled &&
          compactionDue({ used: gauge.used, size: gauge.size, percent: opts.autoCompactPercent, last })
        ) {
          keepOpen = true;
          compacting = true;
          this.compactContext(client, sessionId, gauge, opts);
        }
      }
      return result;
    } finally {
      // The mode the session wore before the turn is given back before the bridge closes. A
      // bridge already closed (a cancellation) keeps it: the next turn switches again.
      if (client && sessionId && modeToGiveBack !== null) {
        await client.setMode(sessionId, modeToGiveBack).catch(() => undefined);
      }
      if (client && !keepOpen) {
        await client.close();
      }
    }
  }

  /**
   * Compacts the context of a session once its turn ended past the line of the settings. The bridge
   * of the turn stays open for it: the compaction is a turn of its own inside the agent, minutes
   * long, and the bridge of a next turn would not be told to wait for it. What it did is said in
   * the transcript of the session. The turn itself is over and waits for none of it.
   */
  private compactContext(
    client: AcpClient,
    sessionId: string,
    gauge: ContextGauge,
    opts: StartTurnOptions,
  ): void {
    const threshold = Math.floor((gauge.size * (opts.autoCompactPercent ?? 0)) / 100);
    const running = (async (): Promise<void> => {
      let report: CompactionReport;
      try {
        report = bridgeCompactionReport(await client.compact(sessionId));
      } catch (err) {
        report = { before: null, after: null, error: err instanceof Error ? err.message : String(err) };
      }
      // A context the compaction left as large is not taken again until it grew past half a line.
      if (report.error === null && report.after !== null) {
        this.lastCompaction.set(sessionId, { after: report.after, threshold });
      }
      opts.callbacks.onCompacted?.(report);
    })()
      .catch(() => undefined)
      .finally(async () => {
        this.housekeeping.delete(sessionId);
        await client.close().catch(() => undefined);
      });
    this.housekeeping.set(sessionId, running);
  }

  /** Waits for the compaction of a context still running on a session, when one is. */
  private async settleHousekeeping(nativeSessionId: string | null | undefined): Promise<void> {
    const running = nativeSessionId ? this.housekeeping.get(nativeSessionId) : undefined;
    if (running) await running;
  }

  private handleLine(
    line: string,
    opts: StartTurnOptions,
    stream: { chunks: string[]; toolState: LegacyToolState },
    onSessionId: (sid: string) => void,
    onResult: (text: string) => void,
  ): void {
    let parsed: Record<string, unknown>;
    try {
      const val = JSON.parse(line);
      if (!val || typeof val !== "object") {
        stream.chunks.push(`${line}\n`);
        opts.callbacks.onDelta?.(`${line}\n`);
        return;
      }
      parsed = val as Record<string, unknown>;
    } catch {
      stream.chunks.push(`${line}\n`);
      opts.callbacks.onDelta?.(`${line}\n`);
      return;
    }

    const sid =
      typeof parsed.session_id === "string"
        ? parsed.session_id
        : typeof parsed.sessionId === "string"
          ? parsed.sessionId
          : null;
    if (sid) onSessionId(sid);

    const event = classifyAgentLine(parsed);
    if (event.type !== "none") {
      applyAgentLine(event, opts.callbacks, stream.chunks, stream.toolState);
      return;
    }

    if (typeof parsed.result === "string" && parsed.result.length > 0) {
      onResult(parsed.result);
      if (stream.chunks.length === 0) {
        stream.chunks.push(parsed.result);
        opts.callbacks.onDelta?.(parsed.result);
      }
    }
  }
}
