import { timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, join, resolve, sep } from "node:path";
import type { Server, ServerWebSocket } from "bun";
import {
  ASSISTANT_KEY_VAR,
  DEFAULT_DAEMON_PORT,
  normalizeMemoryArea,
  normalizeMemoryStage,
  normalizeRuleCategory,
  type AgentType,
  type AssistantMemoryPayload,
  type ComputerUseActionRequest,
  type ComputerUseBatchRequest,
  type LanguageCode,
  type MemoryArea,
  type MemoryStage,
  type ResolvedLanguage,
  type ServerEvent,
  type SpecialistsOverview,
  type ThinnySettings,
} from "@thinnytt/shared";
import { MAX_FACT_CHARS, isRecordableFact, isSafeFact } from "./assistant-memory";
import { normalizeProjectSkills } from "./project-scope";
import {
  buildMemoryImportPrompt,
  classifyMemoryArea,
  exportMemoryMarkdown,
  matchImportedProject,
  parseImportedMemoryText,
} from "./memory-transfer";
import { buildScheduleIdeas } from "./schedule-ideas";
import { buildUsageReport, monthRange, usageReportToCsv } from "./usage-report";
import { ConnectorsService, memoryConnectorStores, type ConnectorStores } from "./connectors";
import { ThinnyDatabase } from "./db";
import { JarvisSupervisor } from "./jarvis";
import { ComputerUseSocketServer, computerUseMcpCommand, computerUseSocketPath } from "./computer-use-ipc";
import { buildModelsCatalog } from "./models-catalog";
import { validateOutboundLlmUrl } from "./net-guard";
import { SESSION_COMMANDS } from "./commands";
import { ThinnyOrchestrator, type VoiceState } from "./orchestrator";
import { listSkills, resolveSkillsFolder } from "./skills";
import { resolveSkillBaseDir } from "./skill-base";
import { toolModels } from "./specialist-design";
import { RemoteAccess } from "./remote-access";
import { isValidSecretValue, loadSavedKey, MemorySecretStore, type SecretStore } from "./secrets";
import type { Fetcher } from "./telegram";
import { synthesizeSpeech, transcribeAudio } from "./voice";

export interface DaemonServerOptions {
  port?: number;
  hostname?: string;
  token?: string;
  hookSecret?: string;
  dbPath?: string;
  uiDir?: string;
  /** Folder holding the skill bases. Defaults to the one bundled with the daemon, or found in the repository. */
  skillBaseDir?: string;
  writeDaemonJson?: boolean;
  daemonJsonPath?: string;
  autoDiscoverOnInit?: boolean;
  /** Serves Computer Use to the agents on a local socket (on by default). */
  computerUseSocket?: boolean;
  orchestrator?: ThinnyOrchestrator;
  jarvis?: JarvisSupervisor;
  /** When the daemon builds the assistant itself: true to give it its memory (the default). */
  assistantMemory?: boolean;
  /** Keeps the key of the assistant. The daemon entry gives the Keychain of the machine. */
  secrets?: SecretStore;
  /** Keeps the secrets of the connectors (Telegram, Outlook). Memory only when omitted. */
  connectorStores?: ConnectorStores;
  /** Stand-in for `fetch` used by the connectors in tests. */
  connectorsFetch?: Fetcher;
  /** How long a channel waits before looking again without a token, or after a refusal. */
  connectorsIdleMs?: number;
  /** Serves the paired phones on a second ear. On by default: the settings alone say whether it listens. */
  remoteAccess?: boolean;
  /** The interfaces of the second ear. Every one by default; the tests keep it to this machine. */
  remoteHostname?: string;
}

export interface DaemonServerHandle {
  port: number;
  hostname: string;
  baseUrl: string;
  wsUrl: string;
  token: string;
  hookSecret: string;
  orchestrator: ThinnyOrchestrator;
  jarvis: JarvisSupervisor;
  /** The second ear of the daemon, the one the phones talk to. */
  remote: RemoteAccess;
  stop: () => Promise<void>;
}

interface WsClientData {
  connectedAt: string;
}

const VERSION = "0.1.0";

function generateRandomHex(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
}

function safeTokenEquals(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  const isLocalOrigin =
    origin.startsWith("http://127.0.0.1") ||
    origin.startsWith("http://localhost") ||
    origin.startsWith("thinnytt://");

  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Thinny-Hook-Secret",
  };
  if (isLocalOrigin) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function jsonResponse(
  req: Request,
  body: unknown,
  status = 200,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...corsHeaders(req),
    },
  });
}

async function parseJsonBody(req: Request): Promise<Record<string, unknown>> {
  const raw = await req.text();
  if (!raw.trim()) return {};
  const parsed = JSON.parse(raw);
  return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
}

function mimeTypeForExt(filePath: string): string {
  switch (extname(filePath).toLowerCase()) {
    case ".html":
      return "text/html; charset=utf-8";
    case ".js":
    case ".mjs":
      return "application/javascript; charset=utf-8";
    case ".css":
      return "text/css; charset=utf-8";
    case ".json":
      return "application/json; charset=utf-8";
    case ".svg":
      return "image/svg+xml";
    case ".png":
      return "image/png";
    case ".webmanifest":
      return "application/manifest+json; charset=utf-8";
    case ".ico":
      return "image/x-icon";
    case ".woff2":
      return "font/woff2";
    default:
      return "application/octet-stream";
  }
}

function serveStaticUi(uiDir: string, pathname: string, rawUrl: string): Response | null {
  if (!uiDir || !existsSync(uiDir)) return null;
  if (rawUrl.toLowerCase().includes("%2e%2e") || rawUrl.includes("\\") || pathname.includes("..")) {
    return new Response("Forbidden", { status: 403 });
  }
  const resolvedRoot = resolve(uiDir);
  const cleanedPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(cleanedPath);
  } catch {
    return new Response("Bad Request", { status: 400 });
  }

  if (decodedPath.includes("..") || decodedPath.includes("\0")) {
    return new Response("Forbidden", { status: 403 });
  }

  const candidate = resolve(resolvedRoot, decodedPath);
  if (candidate !== resolvedRoot && !candidate.startsWith(`${resolvedRoot}${sep}`)) {
    return new Response("Forbidden", { status: 403 });
  }

  if (existsSync(candidate) && statSync(candidate).isFile()) {
    return new Response(Bun.file(candidate), {
      status: 200,
      headers: {
        "Content-Type": mimeTypeForExt(candidate),
      },
    });
  }

  // SPA fallback to index.html for client-side routes without file extension
  const indexHtml = join(resolvedRoot, "index.html");
  if (!extname(decodedPath) && existsSync(indexHtml)) {
    return new Response(Bun.file(indexHtml), {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
      },
    });
  }

  return null;
}

function resolveDefaultUiDir(): string {
  const candidates = [
    join(dirname(process.execPath), "ui"),
    join(dirname(process.execPath), "..", "Resources", "ui"),
    resolve(process.cwd(), "packages", "ui", "dist"),
  ];
  for (const candidate of candidates) {
    if (existsSync(join(candidate, "index.html"))) {
      return candidate;
    }
  }
  return "";
}

export async function createDaemonServer(
  options: DaemonServerOptions = {},
): Promise<DaemonServerHandle> {
  const hostname = options.hostname ?? "127.0.0.1";
  const requestedPort =
    options.port !== undefined
      ? options.port
      : Number(process.env.THINNY_PORT ?? DEFAULT_DAEMON_PORT);

  const token = options.token ?? process.env.THINNY_TOKEN?.trim() ?? generateRandomHex(32);
  const hookSecret =
    options.hookSecret ?? process.env.THINNY_HOOK_SECRET?.trim() ?? generateRandomHex(24);
  const uiDir =
    options.uiDir ??
    process.env.THINNY_UI_DIR ??
    process.env.THINNY_UI_DIST ??
    resolveDefaultUiDir();

  const dbPath = options.dbPath ?? process.env.THINNY_DB_PATH;
  const ownedOrchestrator = !options.orchestrator;
  const orchestrator =
    options.orchestrator ??
    new ThinnyOrchestrator({
      db: new ThinnyDatabase(dbPath),
      autoDiscoverOnInit: options.autoDiscoverOnInit ?? true,
      // The sessions of the other agents are read again twice a minute while the daemon runs.
      discoverIntervalMs: 30_000,
      scheduler: true,
      skillBaseDir: options.skillBaseDir ?? resolveSkillBaseDir(),
    });
  // The daemon gives its assistant its memory. An assistant handed over is taken as it is.
  const jarvis = options.jarvis ?? new JarvisSupervisor(orchestrator, { memory: options.assistantMemory ?? true });
  // The model of the assistant chooses the skills of an order among those its words preselected.
  if (!options.jarvis) {
    orchestrator.skillChooser = (order, candidates) => jarvis.chooseSkills(order, candidates);
    // The same model writes the profile of a specialist the first time an order needs one.
    orchestrator.specialistDesigner = (order, candidates) => jarvis.designSpecialist(order, candidates);
  }
  // The model of the assistant also reads the turns that end in a project, for the memory of that project.
  if (!options.jarvis) {
    orchestrator.projectMemory.ask = (system, user, maxTokens) => jarvis.askModelText(system, user, maxTokens);
  }
  // The model requests read their keys in the environment of the daemon: the key saved in the
  // settings is put there at start. A server created without a store (a test, an isolated
  // daemon) keeps its keys in memory and never reads the Keychain of the machine.
  const secrets: SecretStore = options.secrets ?? new MemorySecretStore();
  await loadSavedKey(secrets);

  await orchestrator.init();

  const connectors = new ConnectorsService({
    orchestrator,
    jarvis,
    stores: options.connectorStores ?? memoryConnectorStores(),
    fetch: options.connectorsFetch,
    idleMs: options.connectorsIdleMs,
  });
  connectors.start();

  const clients = new Set<ServerWebSocket<WsClientData>>();

  const unsubscribeEvents = orchestrator.onEvent((event: ServerEvent) => {
    if (clients.size === 0) return;
    const serialized = JSON.stringify(event);
    for (const ws of clients) {
      try {
        ws.send(serialized);
      } catch {
        clients.delete(ws);
      }
    }
  });

  const isAuthorized = (req: Request, url: URL): boolean => {
    const authHeader = req.headers.get("authorization") ?? "";
    if (authHeader.startsWith("Bearer ")) {
      const provided = authHeader.slice(7).trim();
      if (safeTokenEquals(provided, token)) return true;
    }
    const queryToken = url.searchParams.get("token") ?? "";
    if (queryToken && safeTokenEquals(queryToken, token)) return true;
    return false;
  };

  const isHookAuthorized = (req: Request, url: URL): boolean => {
    if (isAuthorized(req, url)) return true;
    const headerSecret = req.headers.get("x-thinny-hook-secret") ?? "";
    if (headerSecret && safeTokenEquals(headerSecret, hookSecret)) return true;
    const querySecret = url.searchParams.get("secret") ?? "";
    if (querySecret && safeTokenEquals(querySecret, hookSecret)) return true;
    return false;
  };

  // Typed by hand: the second ear below asks this server to answer, which would make the two
  // types depend on each other.
  const server: Server<WsClientData> = Bun.serve<WsClientData>({
    hostname,
    port: requestedPort,
    websocket: {
      open(ws) {
        clients.add(ws);
        const snapshotEvent: ServerEvent = {
          type: "snapshot",
          payload: {
            ...orchestrator.getSnapshot(),
            pendingProposal: jarvis.getPendingProposal(),
          },
        };
        ws.send(JSON.stringify(snapshotEvent));
      },
      message(_ws, rawMessage) {
        try {
          const text = typeof rawMessage === "string" ? rawMessage : new TextDecoder().decode(rawMessage);
          const parsed = JSON.parse(text) as Record<string, unknown>;
          if (parsed.type === "voice.state") {
            const st = parsed.state;
            if (st === "idle" || st === "listening" || st === "thinking" || st === "speaking" || st === "standby") {
              orchestrator.setVoiceState(
                st,
                typeof parsed.subtitle === "string" ? parsed.subtitle : "",
              );
            }
          } else if (parsed.type === "voice.stop" || parsed.type === "stopVoice") {
            orchestrator.setVoiceState("idle", "");
          }
        } catch {
          // Ignore malformed WS client messages
        }
      },
      close(ws) {
        clients.delete(ws);
      },
    },
    fetch: async (req, srv) => {
      const url = new URL(req.url);
      const { pathname } = url;
      const method = req.method.toUpperCase();

      if (method === "OPTIONS") {
        return new Response(null, { status: 204, headers: corsHeaders(req) });
      }

      // Public health endpoint
      if (method === "GET" && pathname === "/health") {
        const agents = await orchestrator.listAgents();
        return jsonResponse(req, {
          ok: true,
          version: VERSION,
          pid: process.pid,
          agentsDetected: agents,
        });
      }

      // WebSocket upgrade
      if (pathname === "/ws") {
        if (!isAuthorized(req, url)) {
          return jsonResponse(req, { error: "Unauthorized" }, 401);
        }
        const upgraded = srv.upgrade(req, {
          data: { connectedAt: new Date().toISOString() },
        });
        if (upgraded) {
          return undefined as unknown as Response;
        }
        return jsonResponse(req, { error: "WebSocket upgrade failed" }, 400);
      }

      // Local agent hooks
      if (method === "POST" && (pathname === "/hooks/claude" || pathname === "/hooks/agent")) {
        if (!isHookAuthorized(req, url)) {
          return jsonResponse(req, { error: "Unauthorized hook request" }, 401);
        }
        try {
          const body = await parseJsonBody(req);
          const source = pathname === "/hooks/claude" ? "claude" : "agent";
          const result = await orchestrator.ingestHookEvent(source, body);
          return jsonResponse(req, { ok: true, ...result }, 200);
        } catch (err) {
          return jsonResponse(
            req,
            { error: err instanceof Error ? err.message : "Invalid hook payload" },
            400,
          );
        }
      }

      // Protected /api/* routes
      if (pathname.startsWith("/api/")) {
        if (!isAuthorized(req, url)) {
          return jsonResponse(req, { error: "Unauthorized" }, 401);
        }

        try {
          return await handleApiRequest(req, url, method, pathname, orchestrator, jarvis, secrets, connectors, remote);
        } catch (err) {
          const message = err instanceof Error ? err.message : "Internal server error";
          return jsonResponse(req, { error: message }, 500);
        }
      }

      // Static UI serving
      if (method === "GET" && uiDir) {
        const staticRes = serveStaticUi(uiDir, pathname, req.url);
        if (staticRes) return staticRes;
      }

      return jsonResponse(req, { error: "Not found" }, 404);
    },
  });

  // The port is bound: the agents can now be given the Computer Use tools through the daemon.
  // Without the socket, they simply get none; Jarvis keeps its own access.
  let computerUseSocket: ComputerUseSocketServer | null = null;
  // The screen belongs to macOS: elsewhere (a Linux server, a container) there is none to act on,
  // and the agents get no Computer Use tools rather than tools that would fail.
  if (options.computerUseSocket !== false && process.platform === "darwin") {
    const socketServer = new ComputerUseSocketServer({
      path: computerUseSocketPath(orchestrator.db.dbPath),
      service: orchestrator.computerUse,
    });
    try {
      await socketServer.start();
      computerUseSocket = socketServer;
      orchestrator.attachComputerUseMcp(computerUseMcpCommand(socketServer.socketPath));
    } catch (err) {
      console.error(
        `[computer-use] agents will not get the Computer Use tools: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const boundPort = server.port ?? requestedPort;
  const startedAt = new Date().toISOString();

  // The second ear of the daemon: the phones. It listens only when the settings say so, and it
  // hands what it receives to the first ear in this process.
  const remote = new RemoteAccess({
    db: orchestrator.db,
    upstream: { port: boundPort, token, answer: (request) => server.fetch(request) },
    port: orchestrator.db.getSettings().remoteAccessPort,
    hostname: options.remoteHostname,
  });
  // `THINNY_REMOTE_ACCESS` has two words. `false` keeps the second ear closed whatever the
  // settings say: a daemon of test, a copy of a base. `true` opens it even where the settings
  // closed it: a machine reached by the phone alone, as in a container, has no other console.
  const remoteWanted = process.env.THINNY_REMOTE_ACCESS;
  if (options.remoteAccess ?? remoteWanted !== "false") {
    const settings = orchestrator.db.getSettings();
    await remote.sync(
      remoteWanted === "true" ? { remoteAccessEnabled: true, remoteAccessPort: settings.remoteAccessPort } : settings,
    );
  }

  const shouldWriteDaemonJson =
    options.writeDaemonJson ?? process.env.THINNY_WRITE_DAEMON_JSON !== "false";

  if (shouldWriteDaemonJson) {
    const daemonJsonPath =
      options.daemonJsonPath ?? join(homedir(), ".thinnytt", "daemon.json");
    mkdirSync(dirname(daemonJsonPath), { recursive: true });
    writeFileSync(
      daemonJsonPath,
      JSON.stringify(
        {
          port: boundPort,
          hostname,
          token,
          hookSecret,
          pid: process.pid,
          startedAt,
        },
        null,
        2,
      ),
      { encoding: "utf8", mode: 0o600 },
    );
    try {
      chmodSync(daemonJsonPath, 0o600);
    } catch {
      // Ignore chmod errors on non-POSIX filesystems
    }
  }

  return {
    port: boundPort,
    hostname,
    baseUrl: `http://${hostname}:${boundPort}`,
    wsUrl: `ws://${hostname}:${boundPort}/ws?token=${encodeURIComponent(token)}`,
    token,
    hookSecret,
    orchestrator,
    jarvis,
    stop: async () => {
      unsubscribeEvents();
      for (const ws of clients) {
        try {
          ws.close();
        } catch {
          // Ignore close error
        }
      }
      clients.clear();
      // The extractions of facts still waiting are given up: nothing may call a model after this.
      jarvis.stopMemory();
      await connectors.stop();
      computerUseSocket?.stop();
      await remote.stop();
      server.stop(true);
      if (ownedOrchestrator) {
        await orchestrator.shutdown();
      }
    },
    remote,
  };
}

async function handleApiRequest(
  req: Request,
  url: URL,
  method: string,
  pathname: string,
  orchestrator: ThinnyOrchestrator,
  jarvis: JarvisSupervisor,
  secrets: SecretStore,
  connectors: ConnectorsService,
  remote: RemoteAccess,
): Promise<Response> {
  if (pathname.startsWith("/api/connectors/")) {
    const reply = await connectors.handleApi(method, pathname, () => parseJsonBody(req), url.searchParams);
    if (reply) return jsonResponse(req, reply.body, reply.status);
  }

  // GET /api/state
  if (method === "GET" && pathname === "/api/state") {
    return jsonResponse(req, {
      ...orchestrator.getSnapshot(),
      pendingProposal: jarvis.getPendingProposal(),
    });
  }

  // GET /api/slime-state
  // What the floating Slime shows, and nothing else: the native shell asks for it again when a
  // scheduled task or a mission changes, since the event of the Slime does not follow those.
  if (method === "GET" && pathname === "/api/slime-state") {
    return jsonResponse(req, { slimeState: orchestrator.getSlimeState() });
  }

  // Schedule ideas (curated + project + conversation derived)
  if (method === "GET" && pathname === "/api/schedules/ideas") {
    const langParam = url.searchParams.get("lang");
    const settings = orchestrator.db.getSettings();
    const language: ResolvedLanguage =
      langParam === "en" || (langParam !== "fr" && settings.language === "en") ? "en" : "fr";
    const ideas = buildScheduleIdeas({
      language,
      defaultAgent: settings.defaultAgent,
      projects: orchestrator.db.listProjects(),
      schedules: orchestrator.schedules.list(),
      sessions: orchestrator.db.listSessions(),
      jarvisMessages: orchestrator.db.listJarvisMessages(40),
      avgTurnCostUsd: orchestrator.db.averageTurnCost(),
    });
    return jsonResponse(req, { ideas });
  }

  // Usage, monthly budget limit, forecast, and CSV export
  if (method === "GET" && (pathname === "/api/usage" || pathname === "/api/usage/export")) {
    const monthParam = url.searchParams.get("month");
    const nowDate = new Date();
    const range = monthRange(monthParam, nowDate);
    const settings = orchestrator.db.getSettings();
    const scheduledSessionIds = new Set(
      orchestrator.schedules
        .list()
        .map((s) => s.sessionId)
        .filter((id): id is string => Boolean(id)),
    );
    const turns = orchestrator.db.listTurnUsageWithSessions(range.startIso, range.endIso).map((t) => ({
      ...t,
      isScheduled: scheduledSessionIds.has(t.sessionId),
    }));
    const jarvisInputs = orchestrator.db
      .listJarvisMessagesInRange(range.startIso, range.endIso)
      .filter((m) => m.role === "jarvis")
      .map((m) => ({
        id: m.id,
        text: m.text,
        createdAt: m.createdAt,
        actionCount: m.actions.length,
      }));
    const report = buildUsageReport({
      month: range.month,
      turns,
      jarvisMessages: jarvisInputs,
      monthlyBudgetUsd: settings.monthlyBudgetUsd,
      taskCheckInUsd: settings.taskCheckInUsd,
      now: nowDate,
    });
    if (pathname === "/api/usage/export") {
      const csv = usageReportToCsv(report);
      return new Response(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="thinnytt-usage-${report.month}.csv"`,
          ...corsHeaders(req),
        },
      });
    }
    return jsonResponse(req, report);
  }

  if (method === "PUT" && pathname === "/api/usage/limit") {
    const body = await parseJsonBody(req);
    const parseLimit = (raw: unknown): number | null => {
      if (raw === null || raw === "" || raw === undefined) return null;
      const num = typeof raw === "number" ? raw : Number(raw);
      return Number.isFinite(num) && num > 0 ? num : null;
    };
    const patch: Partial<ThinnySettings> = {};
    if ("monthlyBudgetUsd" in body) patch.monthlyBudgetUsd = parseLimit(body.monthlyBudgetUsd);
    if ("taskCheckInUsd" in body) patch.taskCheckInUsd = parseLimit(body.taskCheckInUsd);
    const updated = orchestrator.updateSettings(patch);
    return jsonResponse(req, { settings: updated });
  }

  // Projects
  if (method === "GET" && pathname === "/api/projects") {
    return jsonResponse(req, { projects: orchestrator.db.listProjects() });
  }

  if (method === "POST" && pathname === "/api/projects") {
    const body = await parseJsonBody(req);
    const projectPath = typeof body.path === "string" ? body.path.trim() : "";
    if (!projectPath) {
      return jsonResponse(req, { error: "Project path is required" }, 400);
    }
    const project = await orchestrator.addProject({
      name: typeof body.name === "string" ? body.name : undefined,
      path: projectPath,
      defaultAgent: body.defaultAgent as AgentType | undefined,
    });
    return jsonResponse(req, { project }, 201);
  }

  const projectDeleteMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
  if (method === "DELETE" && projectDeleteMatch) {
    const id = decodeURIComponent(projectDeleteMatch[1]!);
    const deleted = orchestrator.deleteProject(id);
    if (!deleted) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    return jsonResponse(req, { ok: true, id });
  }

  // The journal of a project: what runs, what waits for the owner, and what was done
  const projectJournalMatch = pathname.match(/^\/api\/projects\/([^/]+)\/journal$/);
  if (method === "GET" && projectJournalMatch) {
    const journal = await orchestrator.journalOf(decodeURIComponent(projectJournalMatch[1]!));
    if (!journal) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    return jsonResponse(req, { journal });
  }

  // The inspection of a project: its summary, its sessions, its skills, its report
  const projectInspectMatch = pathname.match(/^\/api\/projects\/([^/]+)\/inspect$/);
  if (method === "GET" && projectInspectMatch) {
    const inspection = await orchestrator.inspectProject(decodeURIComponent(projectInspectMatch[1]!));
    if (!inspection) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    return jsonResponse(req, { inspection });
  }

  // The architecture report of a project, written again at the ask of the owner
  const projectReportMatch = pathname.match(/^\/api\/projects\/([^/]+)\/report$/);
  if (method === "POST" && projectReportMatch) {
    const report = await orchestrator.regenerateProjectReport(decodeURIComponent(projectReportMatch[1]!));
    if (!report) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    return jsonResponse(req, { report });
  }

  // What a project works with in the skill base
  const projectSkillsMatch = pathname.match(/^\/api\/projects\/([^/]+)\/skills$/);
  if (method === "PATCH" && projectSkillsMatch) {
    const id = decodeURIComponent(projectSkillsMatch[1]!);
    if (!orchestrator.db.getProject(id)) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    const body = await parseJsonBody(req);
    const project = orchestrator.db.setProjectSkills(id, normalizeProjectSkills(body.skills));
    if (!project) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    orchestrator.emit({ type: "project.updated", payload: project });
    return jsonResponse(req, { project });
  }

  // The memory of a project: what is kept about it, and read before each of its orders
  const projectMemoryMatch = pathname.match(/^\/api\/projects\/([^/]+)\/memory$/);
  const projectFactMatch = pathname.match(/^\/api\/projects\/([^/]+)\/memory\/([^/]+)$/);
  if (projectMemoryMatch && (method === "GET" || method === "POST" || method === "DELETE")) {
    const id = decodeURIComponent(projectMemoryMatch[1]!);
    if (!orchestrator.db.getProject(id)) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    if (method === "GET") {
      return jsonResponse(req, { facts: orchestrator.db.listAssistantFacts(200, { projectId: id }) });
    }
    if (method === "DELETE") {
      return jsonResponse(req, { cleared: orchestrator.db.clearProjectFacts(id) });
    }
    const body = await parseJsonBody(req);
    const text = typeof body.text === "string" ? body.text.trim() : "";
    // The same rule as for a fact read from a turn: a note goes back to the model with every order
    // of the project, so it never carries a key, a password or an order.
    if (!text || text.length > MAX_FACT_CHARS || !isSafeFact(text)) {
      return jsonResponse(req, { error: "Fact refused" }, 400);
    }
    const fact = orchestrator.db.addAssistantFactItem({ text, source: "user", projectId: id });
    return jsonResponse(req, { fact }, 201);
  }

  // One fact is forgotten from its own project only.
  if (method === "DELETE" && projectFactMatch) {
    const fact = orchestrator.db.getAssistantFact(decodeURIComponent(projectFactMatch[2]!));
    if (!fact || fact.projectId !== decodeURIComponent(projectFactMatch[1]!)) {
      return jsonResponse(req, { error: "Fact not found" }, 404);
    }
    return jsonResponse(req, { ok: orchestrator.db.deleteAssistantFact(fact.id) });
  }

  // Sessions
  if (method === "GET" && pathname === "/api/sessions") {
    const activeOnly = url.searchParams.get("activeOnly") === "true";
    const archivedParam = url.searchParams.get("archived");
    const archived =
      archivedParam === "true" ? true : archivedParam === "false" ? false : undefined;
    const projectId = url.searchParams.get("projectId") ?? undefined;
    const agentType = (url.searchParams.get("agentType") ?? undefined) as AgentType | undefined;

    const sessions = orchestrator.listSessions({
      activeOnly,
      archived,
      projectId,
      agentType,
    });
    return jsonResponse(req, { sessions });
  }

  if (method === "POST" && pathname === "/api/sessions") {
    const body = await parseJsonBody(req);
    try {
      const created = await orchestrator.createSession({
        projectId: typeof body.projectId === "string" ? body.projectId : undefined,
        cwd: typeof body.cwd === "string" ? body.cwd : undefined,
        agentType: body.agentType as AgentType | undefined,
        model: typeof body.model === "string" ? body.model : undefined,
        title: typeof body.title === "string" ? body.title : undefined,
        prompt: typeof body.prompt === "string" ? body.prompt : undefined,
        useWorktree: body.useWorktree === true,
        worktreeBranch: typeof body.worktreeBranch === "string" ? body.worktreeBranch : undefined,
      });
      return jsonResponse(req, { session: created.session }, 201);
    } catch (err) {
      return jsonResponse(
        req,
        { error: err instanceof Error ? err.message : "Failed to create session" },
        400,
      );
    }
  }

  if (method === "POST" && pathname === "/api/sessions/discover") {
    const discovered = await orchestrator.discoverExternalSessions();
    return jsonResponse(req, { count: discovered.length, sessions: discovered });
  }

  const sessionDetailMatch = pathname.match(/^\/api\/sessions\/([^/]+)$/);
  if (method === "GET" && sessionDetailMatch) {
    const id = decodeURIComponent(sessionDetailMatch[1]!);
    const detail = await orchestrator.getSessionDetail(id);
    if (!detail) {
      return jsonResponse(req, { error: "Session not found" }, 404);
    }
    return jsonResponse(req, detail);
  }

  const sessionActionMatch = pathname.match(
    /^\/api\/sessions\/([^/]+)\/(messages|cancel|close|reopen|archive|retry|reveal)$/,
  );
  if (method === "POST" && sessionActionMatch) {
    const id = decodeURIComponent(sessionActionMatch[1]!);
    const action = sessionActionMatch[2]!;

    if (action === "messages") {
      const body = await parseJsonBody(req);
      const prompt = String(body.prompt ?? body.text ?? body.content ?? "").trim();
      if (!prompt) {
        return jsonResponse(req, { error: "Message prompt is required" }, 400);
      }
      try {
        const skipSkills = Array.isArray(body.skipSkills)
          ? body.skipSkills.filter((name): name is string => typeof name === "string")
          : [];
        // The specialist and the skills are chosen first: a model may be asked, and the turn waits for that alone.
        const result = await orchestrator.dispatchOrder(id, prompt, { skipSkills });
        return jsonResponse(req, { session: result.session }, 202);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to send message";
        const status = msg.includes("not found") ? 404 : 409;
        return jsonResponse(req, { error: msg }, status);
      }
    }

    if (action === "retry") {
      const body = await parseJsonBody(req);
      const prompt = typeof body.prompt === "string" ? body.prompt : undefined;
      try {
        const result = orchestrator.retrySession(id, prompt);
        if (!result) return jsonResponse(req, { error: "Session not found" }, 404);
        return jsonResponse(req, { session: result.session }, result.turnPromise ? 202 : 200);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to retry session";
        return jsonResponse(req, { error: msg }, 409);
      }
    }

    if (action === "cancel") {
      const updated = await orchestrator.cancelSession(id);
      if (!updated) return jsonResponse(req, { error: "Session not found" }, 404);
      return jsonResponse(req, { session: updated });
    }

    if (action === "close") {
      const updated = await orchestrator.closeSession(id);
      if (!updated) return jsonResponse(req, { error: "Session not found" }, 404);
      return jsonResponse(req, { session: updated });
    }

    if (action === "reopen") {
      const updated = orchestrator.reopenSession(id);
      if (!updated) return jsonResponse(req, { error: "Session not found" }, 404);
      return jsonResponse(req, { session: updated });
    }

    if (action === "archive") {
      const updated = await orchestrator.archiveSession(id);
      if (!updated) return jsonResponse(req, { error: "Session not found" }, 404);
      return jsonResponse(req, { session: updated });
    }

    if (action === "reveal") {
      const body = await parseJsonBody(req);
      const rawPath = typeof body.path === "string" ? body.path : "";
      try {
        const revealed = await orchestrator.revealSessionPath(id, rawPath);
        if (!revealed) return jsonResponse(req, { error: "Session not found" }, 404);
        return jsonResponse(req, revealed);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to reveal path";
        return jsonResponse(req, { error: msg }, 400);
      }
    }
  }

  // Session objective
  const sessionGoalMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/goal(?:\/(pause|resume|complete))?$/);
  if (sessionGoalMatch) {
    const id = decodeURIComponent(sessionGoalMatch[1]!);
    const action = sessionGoalMatch[2];
    const missing = "Session not found, or without an objective";
    try {
      if (method === "PUT" && !action) {
        const body = await parseJsonBody(req);
        return jsonResponse(req, {
          goal: orchestrator.setSessionGoal(id, { objective: body.objective, maxRounds: body.maxRounds }),
        });
      }
      if (method === "DELETE" && !action) {
        const removed = orchestrator.clearSessionGoal(id);
        return jsonResponse(req, removed ? { ok: true } : { error: missing }, removed ? 200 : 404);
      }
      if (method === "POST" && action === "pause") {
        const goal = orchestrator.pauseSessionGoal(id);
        return jsonResponse(req, goal ? { goal } : { error: missing }, goal ? 200 : 404);
      }
      if (method === "POST" && action === "resume") {
        const body = await parseJsonBody(req);
        return jsonResponse(req, { goal: orchestrator.resumeSessionGoal(id, body.maxRounds) });
      }
      if (method === "POST" && action === "complete") {
        const goal = orchestrator.completeSessionGoal(id);
        return jsonResponse(req, goal ? { goal } : { error: missing }, goal ? 200 : 404);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to update the session objective";
      return jsonResponse(req, { error: msg }, msg.includes("not found") ? 404 : 409);
    }
  }

  // Skills of the base pinned on a session: every later order there is briefed with them
  const sessionSkillsMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/skills$/);
  if (sessionSkillsMatch && method === "PATCH") {
    const id = decodeURIComponent(sessionSkillsMatch[1]!);
    try {
      const body = await parseJsonBody(req);
      const names = (value: unknown): string[] =>
        Array.isArray(value) ? value.filter((name): name is string => typeof name === "string") : [];
      return jsonResponse(req, orchestrator.pinSessionSkills(id, { pin: names(body.pin), unpin: names(body.unpin) }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to pin the skill";
      return jsonResponse(req, { error: msg }, msg.includes("not found") ? 404 : 400);
    }
  }

  // Full tool output kept beside a clipped card
  const spillMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/spills\/([^/]+)$/);
  if (method === "GET" && spillMatch) {
    const spill = orchestrator.getSessionSpill(
      decodeURIComponent(spillMatch[1]!),
      decodeURIComponent(spillMatch[2]!),
    );
    if (!spill) {
      return jsonResponse(req, { error: "Full output not found" }, 404);
    }
    return jsonResponse(req, spill);
  }

  // Slash commands run without a model turn
  if (method === "GET" && pathname === "/api/commands") {
    return jsonResponse(req, { commands: SESSION_COMMANDS });
  }
  const sessionCommandMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/commands$/);
  if (method === "POST" && sessionCommandMatch) {
    const id = decodeURIComponent(sessionCommandMatch[1]!);
    const body = await parseJsonBody(req);
    const text = typeof body.text === "string" ? body.text : "";
    try {
      const result = await orchestrator.runSessionCommand(id, text);
      return jsonResponse(req, result ? { handled: true, ...result } : { handled: false });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to run the command";
      return jsonResponse(req, { error: msg }, msg.includes("not found") ? 404 : 400);
    }
  }

  // Scheduled tasks
  if (method === "GET" && pathname === "/api/schedules") {
    return jsonResponse(req, { schedules: orchestrator.schedules.list() });
  }
  if (method === "POST" && pathname === "/api/schedules") {
    const body = await parseJsonBody(req);
    try {
      return jsonResponse(req, { schedule: orchestrator.schedules.create(body) }, 201);
    } catch (err) {
      return jsonResponse(req, { error: err instanceof Error ? err.message : "Invalid schedule" }, 400);
    }
  }
  const scheduleMatch = pathname.match(/^\/api\/schedules\/([^/]+)(?:\/(run|runs))?$/);
  if (scheduleMatch) {
    const id = decodeURIComponent(scheduleMatch[1]!);
    const action = scheduleMatch[2];
    if (!action) {
      if (method === "PATCH") {
        const body = await parseJsonBody(req);
        try {
          const updated = orchestrator.schedules.update(id, body);
          if (!updated) return jsonResponse(req, { error: "Schedule not found" }, 404);
          return jsonResponse(req, { schedule: updated });
        } catch (err) {
          return jsonResponse(req, { error: err instanceof Error ? err.message : "Invalid schedule" }, 400);
        }
      }
      if (method === "DELETE") {
        const removed = orchestrator.schedules.delete(id);
        return jsonResponse(req, removed ? { ok: true } : { error: "Schedule not found" }, removed ? 200 : 404);
      }
    } else if (action === "run" && method === "POST") {
      const run = await orchestrator.schedules.runNow(id);
      if (!run) return jsonResponse(req, { error: "Schedule not found" }, 404);
      return jsonResponse(req, { run });
    } else if (action === "runs" && method === "GET") {
      if (!orchestrator.schedules.list().some((schedule) => schedule.id === id)) {
        return jsonResponse(req, { error: "Schedule not found" }, 404);
      }
      return jsonResponse(req, { runs: orchestrator.schedules.runs(id) });
    }
  }

  // Approvals
  const approvalMatch = pathname.match(/^\/api\/approvals\/([^/]+)\/resolve$/);
  if (method === "POST" && approvalMatch) {
    const id = decodeURIComponent(approvalMatch[1]!);
    const body = await parseJsonBody(req);
    const decision = body.decision;
    if (decision !== "allow" && decision !== "deny") {
      return jsonResponse(req, { error: "decision must be 'allow' or 'deny'" }, 400);
    }
    const resolved = orchestrator.resolveApproval(
      id,
      decision,
      typeof body.note === "string" ? body.note : undefined,
    );
    if (!resolved) {
      return jsonResponse(req, { error: "Approval not found" }, 404);
    }
    return jsonResponse(req, { approval: resolved });
  }

  // Jarvis
  if (method === "POST" && pathname === "/api/jarvis/message") {
    const body = await parseJsonBody(req);
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text) {
      return jsonResponse(req, { error: "text is required" }, 400);
    }
    const source = body.source === "voice" ? "voice" : "text";
    const language = body.language as LanguageCode | undefined;
    const autonomous = body.autonomous === true;
    const reply = await jarvis.handleMessage({ text, language, source, autonomous });
    // Contract: speakId matches the single jarvis.speak WebSocket event so clients dedupe TTS across HTTP and WS.
    return jsonResponse(req, {
      speakId: reply.speakId,
      messageId: reply.message.id,
      replyText: reply.replyText,
      speechText: reply.speechText,
      language: reply.language,
      actions: reply.actions,
      missionId: reply.missionId,
      message: reply.message,
    });
  }

  if (method === "GET" && pathname === "/api/jarvis/proposal") {
    return jsonResponse(req, { proposal: jarvis.getPendingProposal() });
  }

  const proposalMatch = pathname.match(/^\/api\/jarvis\/proposal\/([^/]+)$/);
  if (method === "POST" && proposalMatch) {
    const id = decodeURIComponent(proposalMatch[1]!);
    const body = await parseJsonBody(req);
    const accepted = body.accepted === true;
    const language = body.language as LanguageCode | undefined;
    const reply = await jarvis.settlePendingProposal(id, accepted, language);
    if (!reply) {
      return jsonResponse(req, { error: "Proposal expired or not found" }, 404);
    }
    return jsonResponse(req, {
      reply,
      proposal: jarvis.getPendingProposal(),
    });
  }

  if (method === "GET" && pathname === "/api/jarvis/missions") {
    return jsonResponse(req, { missions: jarvis.listMissions() });
  }

  const missionStopMatch = pathname.match(/^\/api\/jarvis\/missions\/([^/]+)\/stop$/);
  if (method === "POST" && missionStopMatch) {
    const id = decodeURIComponent(missionStopMatch[1]!);
    const updated = await jarvis.stopMission(id);
    if (!updated) {
      return jsonResponse(req, { error: "Mission not found" }, 404);
    }
    return jsonResponse(req, { mission: updated });
  }

  const missionResumeMatch = pathname.match(/^\/api\/jarvis\/missions\/([^/]+)\/resume$/);
  if (method === "POST" && missionResumeMatch) {
    const id = decodeURIComponent(missionResumeMatch[1]!);
    const body = await parseJsonBody(req);
    const updated = jarvis.resumeMission(id, {
      skipFailedStep: body.skipFailedStep === true,
      retryPrompt: typeof body.retryPrompt === "string" ? body.retryPrompt : undefined,
    });
    if (!updated) {
      return jsonResponse(req, { error: "Mission not found" }, 404);
    }
    return jsonResponse(req, { mission: updated });
  }

  // Session search
  if (method === "GET" && pathname === "/api/search") {
    const query = (url.searchParams.get("q") ?? "").trim();
    return jsonResponse(req, { results: orchestrator.searchSessions(query) });
  }

  // Skills the agents of a project can use: those of the project, then those of the user
  if (method === "GET" && pathname === "/api/skills") {
    try {
      const folder = resolveSkillsFolder(url.searchParams.get("cwd"));
      return jsonResponse(req, { cwd: folder, skills: listSkills(folder) });
    } catch (err) {
      return jsonResponse(req, { error: err instanceof Error ? err.message : "Invalid folder" }, 400);
    }
  }

  // The skill base bundled with ThinnyTT: the sources with what their skills need and whether this
  // machine has it, the whole catalogue for the interface (or what a search typed there matches),
  // then the skills an order calls for, as the composer shows them before sending
  if (method === "GET" && pathname === "/api/skills/base") {
    const query = url.searchParams.get("q") ?? "";
    return jsonResponse(req, {
      sources: orchestrator.skillBase.sources(),
      skills: orchestrator.skillBase.present(query ? orchestrator.skillBase.search(query) : orchestrator.skillBase.list()),
    });
  }

  // With `project`, the id of a project: the single skills of that project come first, and the
  // automatic choice looks only in what the project works with.
  if (method === "GET" && pathname === "/api/skills/match") {
    const skills = orchestrator.matchSkills(url.searchParams.get("q") ?? "", url.searchParams.get("project"));
    return jsonResponse(req, { skills: orchestrator.skillBase.present(skills) });
  }

  // The specialists: what the daemon wrote for the lines of work met so far, and what each tool can
  // start with. The owner reads the list, changes the tier or the model of one by hand, or forgets
  // it; none of these routes writes a specialist, the orders alone do.
  if (method === "GET" && pathname === "/api/specialists") {
    const settings = orchestrator.db.getSettings();
    return jsonResponse(req, {
      specialists: orchestrator.specialists.list(true),
      enabled: settings.specialistAgents,
      modelChoice: settings.specialistModelChoice,
      models: {
        claude: [...toolModels("claude")],
        zcode: [...toolModels("zcode")],
        hermes: [...toolModels("hermes")],
        acp: [],
      },
    } satisfies SpecialistsOverview);
  }

  const specialistMatch = pathname.match(/^\/api\/specialists\/([^/]+)$/);
  if (specialistMatch && (method === "PATCH" || method === "DELETE")) {
    const id = decodeURIComponent(specialistMatch[1]!);
    if (!orchestrator.db.getSpecialist(id)) {
      return jsonResponse(req, { error: "Specialist not found" }, 404);
    }
    const body = method === "PATCH" ? ((await parseJsonBody(req)) as Record<string, unknown>) : {};
    const now = new Date().toISOString();
    const patch: Parameters<ThinnyDatabase["updateSpecialist"]>[1] = {};
    if (typeof body.name === "string") patch.name = body.name;
    if (typeof body.model === "string") patch.model = body.model;
    if (body.tier === "fast" || body.tier === "balanced" || body.tier === "powerful") patch.tier = body.tier;
    if (method === "DELETE") patch.retiredAt = now;
    else if (body.retired === true) patch.retiredAt = now;
    else if (body.retired === false) patch.retiredAt = null;
    return jsonResponse(req, { specialist: orchestrator.db.updateSpecialist(id, patch) });
  }

  // Key of the assistant: kept in the Keychain. The daemon says whether one is saved, never
  // what it is, and puts it in its environment at once, so no relaunch is needed.
  if (pathname === "/api/assistant-key" && (method === "PUT" || method === "DELETE")) {
    if (method === "PUT") {
      const body = await parseJsonBody(req);
      const value = typeof body.value === "string" ? body.value.trim() : "";
      if (!isValidSecretValue(value)) {
        return jsonResponse(req, { error: "Key refused", saved: false }, 400);
      }
      try {
        await secrets.set(value);
      } catch {
        return jsonResponse(req, { error: "Keychain unavailable", saved: false }, 500);
      }
      process.env[ASSISTANT_KEY_VAR] = value;
      return jsonResponse(req, { saved: true });
    }
    await secrets.delete();
    delete process.env[ASSISTANT_KEY_VAR];
    return jsonResponse(req, { saved: false });
  }

  // Memory of the assistant: what it keeps about the user, owner rules, learned skills,
  // import/export, and the conversation it recalls.
  if (method === "POST" && pathname === "/api/assistant/memory/import") {
    const body = await parseJsonBody(req);
    const rawText = typeof body.text === "string" ? body.text : "";
    // An export of ThinnyTT carries notes the base already judged once: it is read whole. A list
    // pasted from elsewhere keeps the limit of a list.
    const fromThinny = /^#\s+(?:Mémoire ThinnyTT|ThinnyTT Memory)\s*\(/.test(rawText.trim());
    const parsed = parseImportedMemoryText(rawText, fromThinny ? 2000 : 80);
    let added = 0;
    // A note already kept there, and not archived, is left as it is: an export imported again into
    // the base it came from changes nothing.
    let kept = 0;
    // The notes of the projects of an export go back to their project on this machine. A project
    // that is not here leaves its notes out, and the answer says which.
    const projects = orchestrator.db.listProjects();
    const restored = new Map<string, { id: string; name: string; added: number }>();
    const unknown = new Map<string, { name: string; path: string | null; notes: number }>();
    for (const item of parsed.accepted) {
      let found: { id: string; name: string } | null = null;
      if (item.project) {
        found = matchImportedProject(item.project, projects);
        if (!found) {
          const key = `${item.project.name}\n${item.project.path ?? ""}`;
          unknown.set(key, {
            name: item.project.name,
            path: item.project.path,
            notes: (unknown.get(key)?.notes ?? 0) + 1,
          });
          continue;
        }
      }
      if (orchestrator.db.findActiveAssistantFact(item.text, found?.id ?? null)) {
        kept += 1;
        continue;
      }
      const saved = orchestrator.db.addAssistantFactItem({
        text: item.text,
        source: "user",
        area: item.area,
        // The stage and the day of expiry an export of ThinnyTT gave, or those of a note written by hand.
        stage: item.stage ?? "stated",
        expiresAt: item.expiresAt ?? null,
        projectId: found?.id ?? null,
      });
      if (!saved) continue;
      added += 1;
      if (found) {
        restored.set(found.id, { id: found.id, name: found.name, added: (restored.get(found.id)?.added ?? 0) + 1 });
      }
    }
    return jsonResponse(req, {
      added,
      skipped: parsed.skipped,
      kept,
      facts: orchestrator.db.listAssistantFacts(200, { includeArchived: true }),
      projects: { restored: [...restored.values()], unknown: [...unknown.values()] },
    });
  }

  if (method === "GET" && pathname === "/api/assistant/memory/export") {
    const langParam = url.searchParams.get("lang");
    const settings = orchestrator.db.getSettings();
    const language: ResolvedLanguage =
      langParam === "en" || (langParam !== "fr" && settings.language === "en") ? "en" : "fr";
    const md = exportMemoryMarkdown({
      facts: orchestrator.db.listAssistantFacts(200, { includeArchived: true }),
      rules: orchestrator.db.listRules(),
      learnedSkills: orchestrator.db.listLearnedSkills(),
      standingInstruction: settings.standingInstruction,
      language,
      // What is kept about the projects travels with the rest.
      projects: orchestrator.db
        .listProjects()
        .map((project) => ({
          name: project.name,
          path: project.path,
          facts: orchestrator.db.listAssistantFacts(200, { projectId: project.id }),
        }))
        .filter((project) => project.facts.length > 0),
    });
    return new Response(md, {
      status: 200,
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "Content-Disposition": 'attachment; filename="thinnytt-memory.md"',
        ...corsHeaders(req),
      },
    });
  }

  const memoryFactMatch = pathname.match(/^\/api\/assistant\/memory\/([^/]+)$/);
  if (memoryFactMatch && (method === "DELETE" || method === "PATCH")) {
    const id = decodeURIComponent(memoryFactMatch[1]!);
    if (method === "DELETE") {
      const removed = orchestrator.db.deleteAssistantFact(id);
      if (!removed) return jsonResponse(req, { error: "Fact not found" }, 404);
      return jsonResponse(req, { ok: true });
    }
    const body = await parseJsonBody(req);
    const patch: {
      text?: string;
      area?: MemoryArea;
      stage?: MemoryStage;
      expiresAt?: string | null;
      archiveReason?: string | null;
    } = {};
    if (typeof body.text === "string") {
      const clean = body.text.trim();
      if (!clean || clean.length > MAX_FACT_CHARS || !isRecordableFact(clean)) {
        return jsonResponse(req, { error: "Fact refused" }, 400);
      }
      patch.text = clean;
    }
    if (body.area !== undefined) patch.area = normalizeMemoryArea(body.area);
    if (body.stage !== undefined) patch.stage = normalizeMemoryStage(body.stage);
    if (body.expiresAt !== undefined) {
      patch.expiresAt = typeof body.expiresAt === "string" && body.expiresAt.trim() ? body.expiresAt.trim() : null;
    }
    if (body.archiveReason !== undefined) {
      patch.archiveReason = typeof body.archiveReason === "string" ? body.archiveReason.trim() : null;
    }
    const updated = orchestrator.db.updateAssistantFact(id, patch);
    if (!updated) return jsonResponse(req, { error: "Fact not found" }, 404);
    return jsonResponse(req, { fact: updated });
  }

  if (pathname === "/api/assistant/memory") {
    if (method === "GET") {
      const includeArchived = url.searchParams.get("includeArchived") === "1";
      const settings = orchestrator.db.getSettings();
      const lang: ResolvedLanguage = settings.language === "en" ? "en" : "fr";
      const memory: AssistantMemoryPayload & { importPrompt: string } = {
        enabled: settings.assistantMemory,
        facts: orchestrator.db.listAssistantFacts(200, { includeArchived }),
        conversationMessages: orchestrator.db.countJarvisMessages(),
        rules: orchestrator.db.listRules(),
        learnedSkills: orchestrator.db.listLearnedSkills(),
        standingInstruction: settings.standingInstruction,
        writingStyle: settings.writingStyle,
        importPrompt: buildMemoryImportPrompt(lang),
      };
      return jsonResponse(req, memory);
    }
    if (method === "POST") {
      const body = await parseJsonBody(req);
      const text = typeof body.text === "string" ? body.text.trim() : "";
      // The same rule as for a fact read from a conversation: a note goes back to the model
      // with every request, so it never carries a key, a password or an order.
      if (!text || text.length > MAX_FACT_CHARS || !isRecordableFact(text)) {
        return jsonResponse(req, { error: "Fact refused" }, 400);
      }
      const area: MemoryArea =
        body.area !== undefined ? normalizeMemoryArea(body.area) : classifyMemoryArea(text);
      const stage: MemoryStage =
        body.stage !== undefined ? normalizeMemoryStage(body.stage, "stated") : "stated";
      const expiresAt =
        typeof body.expiresAt === "string" && body.expiresAt.trim() ? body.expiresAt.trim() : null;
      const fact = orchestrator.db.addAssistantFactItem({
        text,
        source: "user",
        area,
        stage,
        expiresAt,
      });
      return jsonResponse(req, { fact }, 201);
    }
    if (method === "DELETE") {
      return jsonResponse(req, { cleared: orchestrator.db.clearAssistantFacts() });
    }
  }

  // Owner trust & autonomy rules
  if (pathname === "/api/assistant/rules") {
    if (method === "GET") {
      return jsonResponse(req, {
        rules: orchestrator.db.listRules(),
        standingInstruction: orchestrator.db.getSettings().standingInstruction,
      });
    }
    if (method === "POST") {
      const body = await parseJsonBody(req);
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text) return jsonResponse(req, { error: "Rule text is required" }, 400);
      const rule = orchestrator.db.addRule({
        text,
        category: normalizeRuleCategory(body.category),
      });
      const rules = orchestrator.db.listRules();
      orchestrator.emit({ type: "rules.updated", payload: rules });
      return jsonResponse(req, { rule, rules }, 201);
    }
  }

  const ruleIdMatch = pathname.match(/^\/api\/assistant\/rules\/([^/]+)$/);
  if (ruleIdMatch && (method === "PATCH" || method === "DELETE")) {
    const id = decodeURIComponent(ruleIdMatch[1]!);
    if (method === "DELETE") {
      const removed = orchestrator.db.deleteRule(id);
      if (!removed) return jsonResponse(req, { error: "Rule not found" }, 404);
      const rules = orchestrator.db.listRules();
      orchestrator.emit({ type: "rules.updated", payload: rules });
      return jsonResponse(req, { ok: true, rules });
    }
    const body = await parseJsonBody(req);
    const updated = orchestrator.db.updateRule(id, {
      text: typeof body.text === "string" ? body.text : undefined,
      category: body.category !== undefined ? normalizeRuleCategory(body.category) : undefined,
      enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
    });
    if (!updated) return jsonResponse(req, { error: "Rule not found" }, 404);
    const rules = orchestrator.db.listRules();
    orchestrator.emit({ type: "rules.updated", payload: rules });
    return jsonResponse(req, { rule: updated, rules });
  }

  // Versioned learned skills
  if (pathname === "/api/assistant/skills") {
    if (method === "GET") {
      return jsonResponse(req, { skills: orchestrator.db.listLearnedSkills() });
    }
    if (method === "POST") {
      const body = await parseJsonBody(req);
      const name = typeof body.name === "string" ? body.name.trim() : "";
      const skillBody = typeof body.body === "string" ? body.body.trim() : "";
      if (!name || !skillBody) {
        return jsonResponse(req, { error: "Skill name and body are required" }, 400);
      }
      const skill = orchestrator.db.upsertLearnedSkill({
        id: typeof body.id === "string" ? body.id : undefined,
        name,
        description: typeof body.description === "string" ? body.description : "",
        body: skillBody,
        note: typeof body.note === "string" ? body.note : undefined,
      });
      const skills = orchestrator.db.listLearnedSkills();
      orchestrator.emit({ type: "learned_skills.updated", payload: skills });
      return jsonResponse(req, { skill, skills }, 201);
    }
  }

  const skillRollbackMatch = pathname.match(/^\/api\/assistant\/skills\/([^/]+)\/rollback$/);
  if (method === "POST" && skillRollbackMatch) {
    const id = decodeURIComponent(skillRollbackMatch[1]!);
    const body = await parseJsonBody(req);
    const version = Number(body.version);
    if (!Number.isInteger(version) || version < 1) {
      return jsonResponse(req, { error: "Valid version is required" }, 400);
    }
    const skill = orchestrator.db.rollbackLearnedSkill(id, version);
    if (!skill) return jsonResponse(req, { error: "Skill or version not found" }, 404);
    const skills = orchestrator.db.listLearnedSkills();
    orchestrator.emit({ type: "learned_skills.updated", payload: skills });
    return jsonResponse(req, { skill, skills });
  }

  const skillDeleteMatch = pathname.match(/^\/api\/assistant\/skills\/([^/]+)$/);
  if (method === "DELETE" && skillDeleteMatch) {
    const id = decodeURIComponent(skillDeleteMatch[1]!);
    const removed = orchestrator.db.deleteLearnedSkill(id);
    if (!removed) return jsonResponse(req, { error: "Skill not found" }, 404);
    const skills = orchestrator.db.listLearnedSkills();
    orchestrator.emit({ type: "learned_skills.updated", payload: skills });
    return jsonResponse(req, { ok: true, skills });
  }

  if (method === "DELETE" && pathname === "/api/jarvis/messages") {
    return jsonResponse(req, { cleared: orchestrator.db.clearJarvisMessages() });
  }

  // Models catalog (presets + locally detected model names, never secrets)
  if (method === "GET" && pathname === "/api/models") {
    return jsonResponse(req, buildModelsCatalog(await secrets.saved()));
  }

  // Computer Use (macOS Accessibility & Screen Recording)
  if (method === "GET" && pathname === "/api/computer-use/status") {
    const status = await orchestrator.computerUse.getStatus();
    return jsonResponse(req, { status });
  }

  if (method === "POST" && pathname === "/api/computer-use/permissions") {
    const status = await orchestrator.computerUse.requestPermissions();
    return jsonResponse(req, { status });
  }

  if (method === "POST" && pathname === "/api/computer-use/action") {
    const body = await parseJsonBody(req);
    const action = typeof body.action === "string" ? body.action : "";
    if (!action) {
      return jsonResponse(req, { error: "action is required" }, 400);
    }
    const result = await orchestrator.computerUse.executeAction(
      body as unknown as ComputerUseActionRequest,
    );
    return jsonResponse(req, result, result.ok ? 200 : 400);
  }

  if (method === "POST" && pathname === "/api/computer-use/batch") {
    const body = await parseJsonBody(req);
    if (!Array.isArray(body.steps) || body.steps.length === 0) {
      return jsonResponse(req, { error: "steps array is required" }, 400);
    }
    const result = await orchestrator.computerUse.executeBatch(
      body as unknown as ComputerUseBatchRequest,
    );
    return jsonResponse(req, result, result.ok ? 200 : 400);
  }

  if (method === "GET" && pathname === "/api/computer-use/steps") {
    return jsonResponse(req, { steps: orchestrator.listComputerUseSteps() });
  }

  if (method === "DELETE" && pathname === "/api/computer-use/steps") {
    orchestrator.clearComputerUseSteps();
    return jsonResponse(req, { ok: true });
  }

  // The second ear of the daemon, from this Mac alone: a phone is refused these routes before it
  // reaches the first ear. The owner reads the state, asks for a code, revokes a phone.
  if (pathname === "/api/remote" && (method === "GET" || method === "POST")) {
    if (method === "POST") {
      if (!remote.listening) return jsonResponse(req, { error: "Remote access is off" }, 409);
      remote.issuePairingCode();
    }
    return jsonResponse(req, { remote: remote.overview() });
  }
  const remoteDeviceMatch = pathname.match(/^\/api\/remote\/devices\/([^/]+)$/);
  if (remoteDeviceMatch && method === "DELETE") {
    remote.revokeDevice(remoteDeviceMatch[1]!);
    return jsonResponse(req, { remote: remote.overview() });
  }

  // Settings
  if (method === "GET" && pathname === "/api/settings") {
    return jsonResponse(req, { settings: orchestrator.db.getSettings() });
  }

  if (method === "PATCH" && pathname === "/api/settings") {
    const body = (await parseJsonBody(req)) as Partial<ThinnySettings>;
    if (typeof body.jarvisBaseUrl === "string" && body.jarvisBaseUrl.trim().length > 0) {
      try {
        validateOutboundLlmUrl(body.jarvisBaseUrl);
      } catch (err) {
        return jsonResponse(
          req,
          { error: err instanceof Error ? err.message : "Invalid base URL" },
          400,
        );
      }
    }
    const prev = orchestrator.db.getSettings();
    const updated = orchestrator.updateSettings(body);
    // The second ear follows its two settings at once.
    if (body.remoteAccessEnabled !== undefined || body.remoteAccessPort !== undefined) {
      await remote.sync(updated);
    }
    let agents = orchestrator.getSnapshot().agents;
    if (
      (body.acpCommand !== undefined && body.acpCommand !== prev.acpCommand) ||
      body.agentBinaries !== undefined
    ) {
      agents = await orchestrator.listAgents(true);
    }
    return jsonResponse(req, { settings: updated, agents });
  }

  // Voice endpoints
  if (method === "POST" && pathname === "/api/voice/state") {
    const body = await parseJsonBody(req);
    const state = body.state as VoiceState;
    if (
      state !== "idle" &&
      state !== "listening" &&
      state !== "thinking" &&
      state !== "speaking" &&
      state !== "standby"
    ) {
      return jsonResponse(req, { error: "Invalid voice state" }, 400);
    }
    const slimeState = orchestrator.setVoiceState(
      state,
      typeof body.subtitle === "string" ? body.subtitle : "",
    );
    return jsonResponse(req, { slimeState });
  }

  if (method === "POST" && pathname === "/api/voice/transcribe") {
    const contentType = req.headers.get("content-type") ?? "";
    let audioBytes = new Uint8Array(0);
    let mimeType = "audio/wav";
    let fileName = "audio.wav";
    let language = url.searchParams.get("language") as ResolvedLanguage | null;

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const fileEntry = form.get("file") ?? form.get("audio");
      const langEntry = form.get("language");
      if (typeof langEntry === "string" && (langEntry === "fr" || langEntry === "en")) {
        language = langEntry;
      }
      if (fileEntry && fileEntry instanceof Blob) {
        audioBytes = new Uint8Array(await fileEntry.arrayBuffer());
        mimeType = fileEntry.type || mimeType;
        if ("name" in fileEntry && typeof fileEntry.name === "string" && fileEntry.name) {
          fileName = fileEntry.name;
        }
      }
    } else if (contentType.includes("application/json")) {
      const body = await parseJsonBody(req);
      if (typeof body.audioBase64 === "string" && body.audioBase64.length > 0) {
        audioBytes = new Uint8Array(Buffer.from(body.audioBase64, "base64"));
      }
      if (typeof body.mimeType === "string" && body.mimeType.trim()) {
        mimeType = body.mimeType.trim();
      }
      if (body.language === "fr" || body.language === "en") {
        language = body.language;
      }
    } else {
      audioBytes = new Uint8Array(await req.arrayBuffer());
      if (contentType) mimeType = contentType.split(";")[0]!.trim();
    }

    const result = await transcribeAudio({
      audio: audioBytes,
      mimeType,
      fileName,
      language: language ?? undefined,
    });
    if (!result.ok) {
      return jsonResponse(req, { error: result.error }, result.status);
    }
    return jsonResponse(req, { text: result.text, provider: result.provider });
  }

  if (method === "POST" && pathname === "/api/voice/synthesize") {
    const body = await parseJsonBody(req);
    const text = typeof body.text === "string" ? body.text : "";
    const language = body.language === "fr" || body.language === "en" ? body.language : undefined;
    const voice = typeof body.voice === "string" ? body.voice : undefined;

    const result = await synthesizeSpeech({ text, language, voice });
    if (!result.ok) {
      return jsonResponse(req, { error: result.error }, result.status);
    }
    return new Response(result.audio, {
      status: 200,
      headers: {
        "Content-Type": result.contentType,
        "X-Thinny-Voice-Provider": result.provider,
        ...corsHeaders(req),
      },
    });
  }

  return jsonResponse(req, { error: "Not found" }, 404);
}
