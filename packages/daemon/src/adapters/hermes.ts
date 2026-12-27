import { Database } from "bun:sqlite";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AgentAvailability, AgentCapabilities, SessionStatus, SessionTitleSource } from "@thinnytt/shared";
import { AcpClient, applyAcpUpdate, mcpServersForProtocol, parseAcpUpdate } from "./acp-client";
import {
  applyAgentLine,
  classifyAgentLine,
  createLegacyToolState,
  normalizeTimestamp,
  readBinaryVersion,
  resolveBinaryPath,
  summarizeTurnOutput,
  truncateSummary,
  type AgentAdapter,
  type DiscoveredSession,
  type LegacyToolState,
  type SessionOpening,
  type StartTurnOptions,
  type TurnHandle,
  type TurnResult,
} from "./types";
import { agentEnvironment } from "./types";

export interface HermesAdapterOptions {
  getBinary?: () => string;
  dbPath?: string;
  useAcp?: boolean;
  /** The home Hermes keeps its settings under. Defaults to the home of the daemon; a test gives a false one. */
  home?: string;
}

interface HermesSessionRow {
  id: string;
  title: string | null;
  display_name: string | null;
  cwd: string | null;
  started_at: number | string | null;
  ended_at: number | string | null;
  end_reason: string | null;
  model: string | null;
  /** Missing in a base written by an older Hermes: every session is a main one there. */
  parent_session_id?: string | null;
}

/**
 * Who wrote a title, as the base of Hermes says it: a name typed by the owner is the owner's,
 * one its model wrote is the agent's; no title, or one of another kind, is a placeholder.
 */
export function hermesTitleSource(raw: string | null | undefined): SessionTitleSource {
  if (raw === "user") return "owner";
  if (raw === "llm" || raw === "derived") return "agent";
  return "placeholder";
}

export class HermesAdapter implements AgentAdapter {
  public readonly agentType = "hermes" as const;
  /** One flag, one line read in this source. */
  public readonly capabilities: AgentCapabilities = {
    discovery: true, // reads the base of Hermes (discoverSessions, this.dbPath).
    resume: true, // continues a session by `--resume <id>` and by session/load (runViaCli, runViaAcp).
    streaming: true, // gives the text as it is written (handleCliLine on the stream, applyAcpUpdate on the bridge).
    thinking: true, // gives the reasoning read in the lines of stream-json (handleCliLine, classifyAgentLine).
    // Two paths. On its bridge (runViaAcp): the variant under THINNY_HERMES_ACP=1, and every turn that
    // carries MCP servers. On its command line (runViaCli): the other turns.
    approvals: true, // session/request_permission of its bridge asked to the owner (runViaAcp, onRequestPermission). Its command line asks nothing.
    contextGauge: true, // the usage_update of its bridge says the share of the window used (runViaAcp). Its command line reports no gauge.
    usage: true, // says the tokens read in the lines of the stream (handleCliLine, classifyAgentLine). Its bridge says the gauge and not the tokens.
    mcpServers: true, // a turn that carries servers goes through its bridge, which registers them for the session it opens or loads (startOrContinueTurn, runViaAcp). Its command line takes none.
    deniedTools: false, // the tools denied are never applied: nothing keeps a tool from Hermes.
    skills: false, // no folder of skills of Hermes is read (skills.ts, skillRoots).
    unattended: true, // runs a whole turn alone, non-interactive (runViaCli, runViaAcp).
    selfSufficient: false, // needs the Hermes binary installed (startOrContinueTurn).
  };
  private readonly getBinary: () => string;
  private readonly dbPath: string;
  private readonly useAcp: boolean;
  private readonly home: string;
  /** Whether the base keeps the parent of a session, asked once and kept for the life of the adapter. */
  private parentColumn: boolean | null = null;

  constructor(options: HermesAdapterOptions = {}) {
    this.getBinary = options.getBinary ?? (() => "hermes");
    this.home = options.home ?? homedir();
    this.dbPath = options.dbPath ?? join(this.home, ".hermes", "state.db");
    this.useAcp = options.useAcp ?? process.env.THINNY_HERMES_ACP === "1";
  }

  public async detect(): Promise<AgentAvailability> {
    const binaryPath = await resolveBinaryPath(this.getBinary());
    const version = binaryPath ? await readBinaryVersion(binaryPath, ["--version"]) : null;
    return {
      agentType: this.agentType,
      installed: binaryPath !== null,
      binaryPath,
      acpAvailable: binaryPath !== null,
      version,
    };
  }

  /**
   * The model ids Hermes keeps in its own settings, its default first. Read from
   * `.hermes/config.yaml` of the home alone: model identifiers, never a token nor a key.
   * Empty when the file is missing or unreadable.
   */
  public localModels(): string[] {
    const models: string[] = [];
    try {
      const path = join(this.home, ".hermes", "config.yaml");
      if (!existsSync(path)) return models;
      const lines = readFileSync(path, "utf8").split(/\r?\n/);
      let inTopLevelModel = false;
      for (const line of lines) {
        if (/^model\s*:\s*$/.test(line)) {
          inTopLevelModel = true;
          continue;
        }
        const inlineMatch = line.match(/^model\s*:\s*["']?([A-Za-z0-9._:/-]+)["']?\s*$/);
        if (inlineMatch && inlineMatch[1] && !inlineMatch[1].endsWith(":")) {
          models.push(inlineMatch[1]);
          inTopLevelModel = false;
          continue;
        }
        if (inTopLevelModel) {
          if (/^\S/.test(line) && line.trim().length > 0 && !line.trim().startsWith("#")) {
            inTopLevelModel = false;
            continue;
          }
          const defMatch = line.match(/^\s+default\s*:\s*["']?([A-Za-z0-9._:/-]+)["']?\s*$/);
          if (defMatch && defMatch[1] && !defMatch[1].endsWith(":")) {
            models.push(defMatch[1]);
          }
        }
      }
    } catch {
      // Ignore unreadable local config
    }
    return models;
  }

  /**
   * The files where Hermes keeps a key or a token, under the home given. Named here alone: no
   * file outside the adapters decides on them.
   */
  public credentialFiles(home: string): string[] {
    return [join(home, ".hermes", "config.yaml"), join(home, ".hermes", ".env")];
  }

  public async discoverSessions(): Promise<DiscoveredSession[]> {
    if (!existsSync(this.dbPath)) {
      return [];
    }

    let db: Database | null = null;
    try {
      db = new Database(this.dbPath, { readonly: true });
      const withParent = this.hasParentColumn(db);
      const rows = db
        .query<HermesSessionRow, []>(
          withParent
            ? `SELECT id, title, display_name, cwd, started_at, ended_at, end_reason, model, parent_session_id
               FROM sessions
               ORDER BY COALESCE(ended_at, started_at) DESC
               LIMIT 100`
            : `SELECT id, title, display_name, cwd, started_at, ended_at, end_reason, model
               FROM sessions
               ORDER BY COALESCE(ended_at, started_at) DESC
               LIMIT 100`,
        )
        .all();
      const titleSources = this.titleSourcesOf(db, rows.map((row) => row.id));

      return rows
        .filter((row) => typeof row.id === "string" && row.id.length > 0)
        .map((row): DiscoveredSession => {
          const reason = (row.end_reason ?? "").toLowerCase();
          let status: SessionStatus = "idle";
          let archivedAt: string | null = null;

          if (reason.includes("archive")) {
            status = "archived";
            archivedAt = normalizeTimestamp(row.ended_at);
          } else if (reason.includes("err") || reason.includes("fail")) {
            status = "error";
          } else if (row.ended_at) {
            status = "completed";
          }

          const createdAt = normalizeTimestamp(row.started_at);
          const updatedAt = normalizeTimestamp(row.ended_at ?? row.started_at, createdAt);
          const cwd = row.cwd && row.cwd.trim().length > 0 ? row.cwd : homedir();
          const title =
            row.title?.trim() ||
            row.display_name?.trim() ||
            `Hermes ${row.id.slice(0, 8)}`;

          const summaryParts: string[] = [];
          if (row.model) summaryParts.push(`Model: ${row.model}`);
          if (row.end_reason) summaryParts.push(`State: ${row.end_reason}`);
          const child = withParent && Boolean(row.parent_session_id);

          return {
            agentType: "hermes",
            nativeSessionId: row.id,
            cwd,
            title: truncateSummary(title, 90),
            titleSource: titleSources.get(row.id) ?? "placeholder",
            status,
            lastSummary: summaryParts.length > 0 ? summaryParts.join(" | ") : "Discovered Hermes session",
            createdAt,
            updatedAt,
            archivedAt,
            child,
            parentNativeId: child ? (row.parent_session_id ?? null) : null,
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
   * older Hermes has no such column: every session is a main one there.
   */
  private hasParentColumn(db: Database): boolean {
    if (this.parentColumn !== null) return this.parentColumn;
    try {
      const columns = db.query<{ name: string }, []>("PRAGMA table_info(sessions)").all();
      this.parentColumn = columns.some((column) => column.name === "parent_session_id");
    } catch {
      this.parentColumn = false;
    }
    return this.parentColumn;
  }

  /**
   * Who wrote the title of each of the given sessions, when the base keeps it. A base written by
   * an older Hermes has no such column: there no title was typed or written for a session.
   */
  private titleSourcesOf(db: Database, ids: string[]): Map<string, SessionTitleSource> {
    const sources = new Map<string, SessionTitleSource>();
    if (ids.length === 0) return sources;
    try {
      const rows = db
        .query<{ id: string; title_source: string | null }, [string]>(
          `SELECT id, title_source FROM sessions
           WHERE id IN (SELECT value FROM json_each(?))`,
        )
        .all(JSON.stringify(ids));
      for (const row of rows) {
        sources.set(row.id, hermesTitleSource(row.title_source));
      }
      return sources;
    } catch {
      return sources;
    }
  }

  /**
   * What a session was given first: its first message, and the title of the session it is a
   * subagent of. Nothing when the base keeps no message for it, or when the session is gone.
   */
  public async readSessionOpening(nativeSessionId: string): Promise<SessionOpening | null> {
    if (!existsSync(this.dbPath)) return null;
    let db: Database | null = null;
    try {
      const opened = new Database(this.dbPath, { readonly: true });
      db = opened;
      const first = opened
        .query<{ content: string | null }, [string]>(
          `SELECT content FROM messages
           WHERE session_id = ? AND role = 'user' AND content IS NOT NULL
           ORDER BY timestamp ASC, id ASC
           LIMIT 1`,
        )
        .get(nativeSessionId);
      const text = first?.content?.trim();
      if (!text) return null;
      const parent = opened
        .query<{ title: string | null; display_name: string | null }, [string]>(
          `SELECT title, display_name FROM sessions WHERE id = (SELECT parent_session_id FROM sessions WHERE id = ?)`,
        )
        .get(nativeSessionId);
      const parentTitle = parent?.title?.trim() || parent?.display_name?.trim() || null;
      return { text, parentTitle };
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
        .query<{ id: string; parent_session_id: string | null }, [string]>(
          `SELECT id, parent_session_id FROM sessions WHERE id IN (SELECT value FROM json_each(?))`,
        )
        .all(JSON.stringify([...nativeSessionIds]));
      for (const row of rows) parents.set(row.id, row.parent_session_id ?? null);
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

  public async archiveNative(nativeSessionId: string): Promise<boolean> {
    if (!nativeSessionId) return false;
    const binaryPath = await resolveBinaryPath(this.getBinary());
    if (!binaryPath) return false;
    try {
      const proc = Bun.spawn([binaryPath, "sessions", "archive", nativeSessionId], {
        stdout: "pipe",
        stderr: "pipe",
      });
      const exitCode = await proc.exited;
      return exitCode === 0;
    } catch {
      return false;
    }
  }

  public startOrContinueTurn(opts: StartTurnOptions): {
    handle: TurnHandle;
    resultPromise: Promise<TurnResult>;
  } {
    if (this.useAcp) {
      return this.runViaAcp(opts, false);
    }
    if (!opts.mcpServers?.length) {
      return this.runViaCli(opts);
    }
    // A turn that carries servers goes through the bridge of Hermes, which registers them for its
    // session: its command line takes none. A bridge that cannot even open hands the turn to that
    // command line. The handle stops whichever of the two is running.
    let active: { handle: TurnHandle } | null = null;
    let cancelled = false;
    const resultPromise = (async (): Promise<TurnResult> => {
      const bridged = this.runViaAcp(opts, true);
      active = bridged;
      const opened = await bridged.resultPromise;
      if (opened !== null) return opened;
      if (cancelled) {
        return {
          ok: false,
          nativeSessionId: opts.nativeSessionId,
          outputText: "",
          summary: "Cancelled",
          cancelled: true,
        };
      }
      const ran = this.runViaCli(opts);
      active = ran;
      return ran.resultPromise;
    })();
    return {
      handle: {
        cancel: async () => {
          cancelled = true;
          await active?.handle.cancel();
        },
      },
      resultPromise,
    };
  }

  /** A turn on the bridge of Hermes. Without `handOver`, a bridge that fails ends the turn with its error. */
  private runViaAcp(opts: StartTurnOptions, handOver: false): {
    handle: TurnHandle;
    resultPromise: Promise<TurnResult>;
  };
  /**
   * With `handOver`, a bridge that fails before anything was asked of the agent resolves null
   * instead: nothing ran yet, and the caller may run the turn another way.
   */
  private runViaAcp(opts: StartTurnOptions, handOver: true): {
    handle: TurnHandle;
    resultPromise: Promise<TurnResult | null>;
  };
  private runViaAcp(opts: StartTurnOptions, handOver: boolean): {
    handle: TurnHandle;
    resultPromise: Promise<TurnResult | null>;
  } {
    let client: AcpClient | null = null;
    let activeSessionId: string | null = opts.nativeSessionId;
    let cancelled = false;
    // True once the order reached the agent: past it, a failure is the failure of the turn.
    let prompted = false;

    const cancel = async (): Promise<void> => {
      cancelled = true;
      if (client && activeSessionId) {
        client.cancel(activeSessionId);
      }
      if (client) {
        await client.close();
      }
    };

    const resultPromise = (async (): Promise<TurnResult | null> => {
      const binaryPath = await resolveBinaryPath(this.getBinary());
      if (!binaryPath) {
        return {
          ok: false,
          nativeSessionId: opts.nativeSessionId,
          outputText: "",
          summary: "Hermes binary not found",
          error: `Hermes binary '${this.getBinary()}' not found in PATH`,
        };
      }

      const chunks: string[] = [];
      const toolNames = new Map<string, string>();
      try {
        client = new AcpClient({
          command: [binaryPath, "acp"],
          cwd: opts.cwd,
          // The bridge of Hermes validates the servers of a session with the package `acp`, which refuses one without `env`.
          mcpServersWithEnv: true,
          onSessionUpdate: (params) => {
            applyAcpUpdate(parseAcpUpdate(params), opts.callbacks, chunks, toolNames);
          },
          onRequestPermission: async (params) => {
            if (!opts.callbacks.onApprovalRequest) return "deny";
            const toolName = params.toolCall?.title ?? params.toolCall?.kind ?? "hermes_permission";
            return opts.callbacks.onApprovalRequest({
              toolName,
              description: params.toolCall?.title ?? `Hermes requested permission for ${toolName}`,
              payload: params as Record<string, unknown>,
            });
          },
        });
        // A cancellation that came while the program was being resolved closed no bridge: nothing
        // has been asked of the agent, and the bridge just created is closed by the block below.
        if (cancelled) {
          return {
            ok: false,
            nativeSessionId: activeSessionId,
            outputText: "",
            summary: "Cancelled",
            cancelled: true,
          };
        }

        await client.initialize();
        // The servers of the turn ride with the session its bridge opens or loads.
        const mcpServers = mcpServersForProtocol(opts.mcpServers);
        if (opts.nativeSessionId) {
          try {
            await client.loadSession(opts.nativeSessionId, opts.cwd, mcpServers);
            activeSessionId = opts.nativeSessionId;
          } catch {
            const created = await client.newSession(opts.cwd, mcpServers);
            activeSessionId = created.sessionId;
          }
        } else {
          const created = await client.newSession(opts.cwd, mcpServers);
          activeSessionId = created.sessionId;
        }

        if (activeSessionId) {
          opts.callbacks.onNativeSessionId?.(activeSessionId);
        }

        prompted = true;
        await client.prompt(activeSessionId!, opts.prompt);
        const outputText = chunks.join("").trim();
        return {
          ok: !cancelled,
          nativeSessionId: activeSessionId,
          outputText,
          summary: summarizeTurnOutput(outputText || "Turn completed"),
          cancelled,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (cancelled) {
          return {
            ok: false,
            nativeSessionId: activeSessionId,
            outputText: chunks.join("").trim(),
            summary: "Cancelled",
            cancelled: true,
          };
        }
        if (handOver && !prompted) {
          // The command line of Hermes takes no MCP server: the turn goes on there without the tools of the screen.
          opts.callbacks.onMessage?.({
            role: "system",
            content: `hermes acp unavailable, falling back to CLI: ${message} The MCP servers of the turn are not handed over on the command line: the agent goes without Computer Use this turn.`,
          });
          return null;
        }
        return {
          ok: false,
          nativeSessionId: activeSessionId,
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

  private runViaCli(opts: StartTurnOptions): {
    handle: TurnHandle;
    resultPromise: Promise<TurnResult>;
  } {
    let proc: ReturnType<typeof Bun.spawn> | null = null;
    let cancelled = false;
    let resolvedNativeId: string | null = opts.nativeSessionId;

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
          summary: "Hermes binary not found",
          error: `Hermes binary '${this.getBinary()}' not found in PATH`,
        };
      }

      const args = [
        binaryPath,
        "chat",
        "-q",
        opts.prompt,
        "--oneshot",
        "--format",
        "stream-json",
        "--in",
        opts.cwd,
      ];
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
                  this.handleCliLine(line, opts, { chunks, toolState }, (sid) => {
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
              this.handleCliLine(tail, opts, { chunks, toolState }, (sid) => {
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
          const errMsg = outputText || stderrText.trim() || `Hermes exited with code ${exitCode}`;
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

  private handleCliLine(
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

    const eventType = typeof parsed.type === "string" ? parsed.type.toLowerCase() : "";
    if (
      eventType === "final" ||
      eventType === "result" ||
      eventType === "done" ||
      eventType === "complete" ||
      eventType === "assistant" ||
      eventType === "message"
    ) {
      const finalText =
        typeof parsed.result === "string"
          ? parsed.result
          : typeof parsed.content === "string"
            ? parsed.content
            : typeof parsed.text === "string"
              ? parsed.text
              : "";
      if (finalText.length > 0) {
        onResult(finalText);
      }
      return;
    }

    const event = classifyAgentLine(parsed);
    if (event.type !== "none") {
      applyAgentLine(event, opts.callbacks, stream.chunks, stream.toolState);
      return;
    }

    if (typeof parsed.response === "string" && parsed.response.length > 0) {
      onResult(parsed.response);
      if (stream.chunks.length === 0) {
        stream.chunks.push(parsed.response);
        opts.callbacks.onDelta?.(parsed.response);
      }
    } else if (typeof parsed.result === "string" && parsed.result.length > 0) {
      onResult(parsed.result);
      if (stream.chunks.length === 0) {
        stream.chunks.push(parsed.result);
        opts.callbacks.onDelta?.(parsed.result);
      }
    }
  }
}
