import { Database } from "bun:sqlite";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { AgentAvailability, SessionStatus } from "@thinnytt/shared";
import { AcpClient, applyAcpUpdate, parseAcpUpdate } from "./acp-client";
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

export interface ZCodeAdapterOptions {
  getNodeBinary?: () => string;
  getZCodeScript?: () => string;
  getAcpServerBin?: () => string;
  dbPath?: string;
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
}

export class ZCodeAdapter implements AgentAdapter {
  public readonly agentType = "zcode" as const;
  private readonly getNodeBinary: () => string;
  private readonly getZCodeScript: () => string;
  private readonly getAcpServerBin: () => string;
  private readonly dbPath: string;

  constructor(options: ZCodeAdapterOptions = {}) {
    this.getNodeBinary = options.getNodeBinary ?? (() => "node");
    this.getZCodeScript =
      options.getZCodeScript ??
      (() => "/Applications/ZCode.app/Contents/Resources/glm/zcode.cjs");
    this.getAcpServerBin = options.getAcpServerBin ?? (() => process.env.THINNY_ZCODE_ACP_BIN ?? "");
    this.dbPath = options.dbPath ?? join(homedir(), ".zcode", "cli", "db", "db.sqlite");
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

  public async discoverSessions(): Promise<DiscoveredSession[]> {
    if (!existsSync(this.dbPath)) {
      return [];
    }

    let db: Database | null = null;
    try {
      db = new Database(this.dbPath, { readonly: true });
      const rows = db
        .query<ZCodeSessionRow, []>(
          `SELECT id, directory, title, time_created, time_updated, time_archived, time_deleted, last_outcome
           FROM session
           WHERE time_deleted IS NULL
           ORDER BY time_updated DESC
           LIMIT 100`,
        )
        .all();

      return rows
        .filter((row) => typeof row.id === "string" && row.id.length > 0)
        .map((row): DiscoveredSession => {
          const archived = row.time_archived !== null && row.time_archived !== undefined && row.time_archived !== "";
          const archivedAt = archived ? normalizeTimestamp(row.time_archived) : null;
          const outcome = (row.last_outcome ?? "").toLowerCase();
          let status: SessionStatus = "idle";
          if (archived) {
            status = "archived";
          } else if (outcome.includes("err") || outcome.includes("fail")) {
            status = "error";
          } else if (outcome.includes("ok") || outcome.includes("success") || outcome.includes("complete")) {
            status = "completed";
          }

          const createdAt = normalizeTimestamp(row.time_created);
          const updatedAt = normalizeTimestamp(row.time_updated, createdAt);
          const cwd = row.directory && row.directory.trim().length > 0 ? row.directory : homedir();
          const title = row.title && row.title.trim().length > 0 ? row.title.trim() : `ZCode ${row.id.slice(0, 8)}`;

          return {
            agentType: "zcode",
            nativeSessionId: row.id,
            cwd,
            title: truncateSummary(title, 90),
            status,
            lastSummary: row.last_outcome ? `Outcome: ${row.last_outcome}` : "Discovered ZCode session",
            createdAt,
            updatedAt,
            archivedAt,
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
            opts.callbacks.onMessage?.({
              role: "system",
              content: `zcode-acp unavailable, falling back to CLI: ${message}`,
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

    try {
      const acpEnv: Record<string, string> = { ZCODE_BIN: zcodeScript, ZCODE_NODE: nodePath };
      if (opts.model && opts.model.trim().length > 0) {
        acpEnv.ZCODE_MODEL = opts.model.trim();
      }
      client = new AcpClient({
        command: [nodePath, acpBin],
        cwd: opts.cwd,
        env: acpEnv,
        onSessionUpdate: (params) => {
          applyAcpUpdate(parseAcpUpdate(params), opts.callbacks, chunks, toolNames);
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

      await client.initialize();
      if (opts.nativeSessionId) {
        try {
          await client.loadSession(opts.nativeSessionId, opts.cwd);
          sessionId = opts.nativeSessionId;
        } catch {
          const created = await client.newSession(opts.cwd);
          sessionId = created.sessionId;
        }
      } else {
        const created = await client.newSession(opts.cwd);
        sessionId = created.sessionId;
      }
      if (sessionId) {
        onSessionId(sessionId);
      }

      await client.prompt(sessionId!, opts.prompt);
      const cancelled = isCancelled();
      const outputText = chunks.join("").trim();
      return {
        ok: !cancelled,
        nativeSessionId: sessionId,
        outputText,
        summary: summarizeTurnOutput(outputText || "Turn completed"),
        cancelled,
      };
    } finally {
      if (client) {
        await client.close();
      }
    }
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
