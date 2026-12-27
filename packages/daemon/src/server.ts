import { marketplaceRoute } from "./marketplace-routes";
import { timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, extname, isAbsolute, join, resolve, sep } from "node:path";
import type { Server, ServerWebSocket } from "bun";
import {
  ASSISTANT_KEY_VAR,
  BYOK_CUSTOM_PROVIDERS_MAX,
  DEFAULT_DAEMON_PORT,
  PROJECTS_BATCH_MAX,
  ROUTINE_WORDS,
  isByokCustomProviderId,
  isReadOnlyAgent,
  normalizeByokCustomBaseUrl,
  normalizeByokCustomName,
  normalizeByokModelIds,
  normalizeMemoryArea,
  normalizeMemoryStage,
  normalizeRuleCategory,
  settingsPatchRefusal,
  type AgentType,
  type AgentsPayload,
  type AssistantMemoryPayload,
  type ByokCustomProvider,
  type ComputerUseActionRequest,
  type ComputerUseBatchRequest,
  type LanguageCode,
  type MemoryArea,
  type MemoryStage,
  type NotifyPayload,
  type ProjectBranches,
  type ProjectRecord,
  type ProjectSkillConfigureAnswer,
  type ProjectSkillFolderReading,
  type PushSubscriptionView,
  type ResolvedLanguage,
  type ServerEvent,
  type SpecialistsOverview,
  type ThinnySettings,
  type VoiceClockName,
  type VoiceRequestMeta,
  type WorkStage,
} from "@thinnytt/shared";
import { AssistantFollowUps } from "./assistant-followups";
import { MAX_FACT_CHARS, isRecordableFact, isSafeFact } from "./assistant-memory";
import {
  MemoryByokKeyStore,
  buildByokProvidersPayload,
  byokCustomProvider,
  customProvidersOf,
  isByokProviderId,
  nextCustomProviderId,
  resolveByokKey,
  byokSlotModel,
  type ByokKeyStore,
} from "./byok";
import { listCustomModels, testProviderKey } from "./llm-client";
import { readBuildStamp } from "./build-stamp";
import { isKnowledgePart } from "./project-knowledge";
import { detectProjects, expandHomePath } from "./project-detection";
import { mergeProjectSkills, noteKey } from "./project-scope";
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
import type { CraftHelperInstaller, CraftHost } from "./artcraft";
import type { HostLookup } from "./public-host";
import { ThinnyDatabase } from "./db";
import { AssistantSupervisor } from "./assistant";
import { ComputerUseSocketServer, computerUseMcpCommand, computerUseSocketPath } from "./computer-use-ipc";
import { buildModelsCatalog } from "./models-catalog";
import { builtinModel } from "./thinny-agent/model-route";
import { validateOutboundLlmUrl } from "./net-guard";
import { SESSION_COMMANDS } from "./commands";
import { commandDraft, hookDraft } from "./automations";
import { SessionBusyError, SessionDeletedError, ThinnyOrchestrator, type VoiceState } from "./orchestrator";
import { WidgetGlanceWriter } from "./widget-glance";
import { listSkills, resolveSkillsFolder } from "./skills";
import { resolveSkillBaseDir } from "./skill-base";
import { isSubagentExportTool } from "./subagents";
import { toolModels } from "./specialist-design";
import { RemoteAccess, DEVICE_HEADER } from "./remote-access";
import {
  PushNotifier,
  createVapidKeyStore,
  memoryVapidKeyStore,
  pushPayloadBytes,
  type PushFetcher,
  type PushTestPayload,
  type VapidKeyStore,
} from "./push-notifier";
import { ProjectFoundAddresses } from "./project-found-addresses";
import { ProjectServers, ProjectServerError } from "./project-servers";
import type { VapidKeys } from "./web-push";
import { isValidSecretValue, loadSavedKey, MemorySecretStore, type SecretStore } from "./secrets";
import type { Fetcher } from "./telegram";
import { synthesizeSpeech, transcribeAudio } from "./voice";
import { TtsEngine, validateTtsSettingsPatch } from "./tts";
import { TtsVoiceStore } from "./tts-voices";
import { handleTtsRoute } from "./tts-routes";
import { VOICE_CLOCK_NAMES, VOICE_REQUEST_ID_PATTERN } from "./voice-clocks";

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
  assistant?: AssistantSupervisor;
  /** When the daemon builds the assistant itself: true to give it its memory (the default). */
  assistantMemory?: boolean;
  /** Keeps the key of the assistant. The daemon entry gives the Keychain of the machine. */
  secrets?: SecretStore;
  /** Keeps one key per BYOK provider. The daemon entry gives the Keychain of the machine. */
  byokKeys?: ByokKeyStore;
  /** Keeps the pair of VAPID keys of the push messages. Memory only when omitted. */
  pushKeys?: VapidKeyStore;
  /** Stand-in for `fetch` used by the push sends in tests. */
  pushFetch?: PushFetcher;
  /** Stand-in for the DNS the push guard resolves a host with. The real one when omitted. */
  pushDnsLookup?: HostLookup;
  /** Keeps the secrets of the connectors (Telegram, Outlook). Memory only when omitted. */
  connectorStores?: ConnectorStores;
  /** Stand-in for `fetch` used by the connectors in tests. */
  connectorsFetch?: Fetcher;
  /** Stand-in for the DNS the connectors use to check a host before a request. The real one when omitted. */
  connectorsDnsLookup?: HostLookup;
  /** How long a channel waits before looking again without a token, or after a refusal. */
  connectorsIdleMs?: number;
  /** What this Mac has for ArtCraft: given by a test. An isolated daemon gets a home of its own; the daemon of the owner, this Mac. */
  craftHost?: CraftHost;
  /** Installs and removes the helpers of ArtCraft: given by a test. None in an isolated daemon, the installer otherwise. */
  craftInstaller?: CraftHelperInstaller;
  /** Opens an app of ArtCraft: given by a test. `open` of the system otherwise. */
  craftOpen?: (bundle: string) => Promise<void>;
  /** Serves the paired phones on a second ear. On by default: the settings alone say whether it listens. */
  remoteAccess?: boolean;
  /** The interfaces of the second ear. Every one by default; the tests keep it to this machine. */
  remoteHostname?: string;
  /** The addresses a phone could type to reach this machine; the ones of the network by default. */
  remoteAddresses?: () => string[];
  /** The engine of the voice. Built on the home of the owner when absent. */
  tts?: TtsEngine;
  /** The local servers of the projects. Built for real when omitted. */
  projectServers?: ProjectServers;
  /** The addresses the folders of the projects declare. Built for real when omitted. */
  projectFound?: ProjectFoundAddresses;
}

export interface DaemonServerHandle {
  port: number;
  hostname: string;
  baseUrl: string;
  wsUrl: string;
  token: string;
  hookSecret: string;
  orchestrator: ThinnyOrchestrator;
  assistant: AssistantSupervisor;
  /** What a turn of the conversation launched and still waits to be told. Null when the assistant was handed over. */
  followUps: AssistantFollowUps | null;
  /** The engine of the voice. */
  tts: TtsEngine;
  /** The second ear of the daemon, the one the phones talk to. */
  remote: RemoteAccess;
  stop: () => Promise<void>;
}

interface WsClientData {
  connectedAt: string;
  /** The paired phone behind this socket, when the second ear opened it; null for the Mac. */
  deviceId: string | null;
}

/** The id of a device as the database writes it: a UUID, read loosely. */
const DEVICE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/** The bounds of a message sent to one phone. */
const NOTIFY_TITLE_MAX = 80;
const NOTIFY_BODY_MAX = 200;

const VERSION = "0.1.0";
const BUILD = readBuildStamp();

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

/** The longest body a subscription may come in: one endpoint and two keys, nothing more. */
const PUSH_SUBSCRIBE_BODY_MAX = 4096;
/** The longest endpoint a subscription may carry: a push service URL stays far below this. */
const PUSH_ENDPOINT_MAX = 2048;

/**
 * The two keys of a subscription as the browser gave them: base64url alone, and once decoded the
 * lengths the message format fixes (RFC 8291: p256dh is an uncompressed P-256 point, 65 bytes;
 * auth is 16 bytes). Answers the decoded check with a reason when a key does not fit.
 */
function readSubscriptionKeys(raw: unknown): { p256dh?: string; auth?: string; error?: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { error: "The keys of the subscription are missing" };
  }
  const keys = raw as Record<string, unknown>;
  const decode = (value: unknown, bytes: number, label: string, startsWith?: number): string | null => {
    if (typeof value !== "string" || value.length === 0 || value.length > 200 || !/^[A-Za-z0-9_-]+={0,2}$/.test(value)) {
      return null;
    }
    const decoded = new Uint8Array(Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64"));
    if (decoded.length !== bytes) return null;
    if (startsWith !== undefined && decoded[0] !== startsWith) return null;
    return value;
  };
  const p256dh = decode(keys.p256dh, 65, "p256dh", 0x04);
  if (!p256dh) return { error: "The p256dh key of the subscription must be base64url and decode to 65 bytes starting with 0x04" };
  const auth = decode(keys.auth, 16, "auth");
  if (!auth) return { error: "The auth secret of the subscription must be base64url and decode to 16 bytes" };
  return { p256dh, auth };
}

/**
 * A subscription as the Mac reads it: the keys of the browser stay in the daemon, the endpoint is
 * cut at its host, and the name of the phone comes with it.
 */
function pushSubscriptionViews(db: ThinnyDatabase): PushSubscriptionView[] {
  const names = new Map(db.listRemoteDevices().map((device) => [device.id, device.name]));
  return db.listPushSubscriptions().map((row) => {
    let endpointHost = "";
    try {
      endpointHost = new URL(row.endpoint).host.toLowerCase();
    } catch {
      // A subscription is written only after its endpoint parsed; an old line that did not shows without a host.
    }
    return {
      id: row.id,
      deviceId: row.device_id,
      device: names.get(row.device_id) ?? "",
      endpointHost,
      createdAt: row.created_at,
      lastSuccessAt: row.last_success_at,
      lastFailureAt: row.last_failure_at,
    };
  });
}

/** The answer of a write on the branches: the branches when it went, its code and reason when it did not. */
function branchAnswer(
  req: Request,
  outcome: { ok: true; branches: ProjectBranches } | { ok: false; status: 400 | 404 | 409 | 502; error: string } | null,
): Response {
  if (!outcome) return jsonResponse(req, { error: "Project not found" }, 404);
  if (outcome.ok) return jsonResponse(req, { branches: outcome.branches });
  return jsonResponse(req, { error: outcome.error }, outcome.status);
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
    const headers: Record<string, string> = { "Content-Type": mimeTypeForExt(candidate) };
    // A vector opened as a document would run in the origin of the console: shown, it paints, and does nothing else.
    if (extname(candidate).toLowerCase() === ".svg") headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'";
    return new Response(Bun.file(candidate), { status: 200, headers });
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

/**
 * What the shell knows of a voice request (D3), read from the body of the order. Every field is
 * optional on the wire; without a requestId nothing is returned, so nothing is opened, tracked
 * nor stamped: an older shell is served exactly as before.
 */
function voiceMetaFromBody(body: Record<string, unknown>): VoiceRequestMeta | null {
  const requestId = typeof body.requestId === "string" ? body.requestId.trim() : "";
  if (requestId === "" || !VOICE_REQUEST_ID_PATTERN.test(requestId)) return null;
  const meta: VoiceRequestMeta = { requestId };
  if (typeof body.speechEndedAt === "number" && Number.isFinite(body.speechEndedAt)) {
    meta.speechEndedAt = body.speechEndedAt;
  }
  if (typeof body.committedAt === "number" && Number.isFinite(body.committedAt)) {
    meta.committedAt = body.committedAt;
  }
  if (
    body.startedBy === "hotkey_tap" ||
    body.startedBy === "hotkey_hold" ||
    body.startedBy === "wake_word" ||
    body.startedBy === "always_on"
  ) {
    meta.startedBy = body.startedBy;
  }
  if (body.stt === "local" || body.stt === "cloud") meta.stt = body.stt;
  if (typeof body.wakeWord === "boolean") meta.wakeWord = body.wakeWord;
  return meta;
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
      // The skills of a project are linked from the base of ThinnyTT, under its own folder: only
      // a daemon built here holds that path, so that an orchestrator handed over (a test) never
      // writes the home of the owner.
      baseSkillsLink: join(process.env.HOME || homedir(), ".thinnytt", "base-skills"),
      // The glance the widget of the Mac reads: written under the home the daemon holds, at
      // most two seconds after a change. Only a daemon built here carries a writer; an
      // orchestrator handed over (a test) keeps the behavior it was built with.
      widgetGlance: new WidgetGlanceWriter(),
    });
  // A base in memory is a daemon of test: its engine of the voice stays out of the home of the
  // owner. On a base on disk the voices sit next to the base, like the workspace and the socket
  // of Computer Use, so a daemon of a test writes next to its base and never in the home of the
  // owner; for the daemon of the owner that place is ~/.thinnytt/tts.
  const ttsMemoryBase = !orchestrator.db.dbPath || orchestrator.db.dbPath === ":memory:";
  const ttsRoot = ttsMemoryBase ? tmpdir() : homedir();
  const tts =
    options.tts ??
    new TtsEngine({
      homeDir: ttsRoot,
      voices: new TtsVoiceStore(orchestrator.db, ttsMemoryBase ? join(tmpdir(), "thinnytt", "tts") : join(dirname(resolve(orchestrator.db.dbPath)), "tts")),
      settings: () => orchestrator.db.getSettings(),
    });
  // The keys BYOK follow the same rule as the key of the assistant: a server created without a
  // store keeps them in memory and never reads the Keychain of the machine.
  const byokKeys: ByokKeyStore = options.byokKeys ?? new MemoryByokKeyStore();
  // The keys of the push messages follow the same rule: a server of test keeps its pair with the
  // process, and the daemon of the owner is handed the Keychain from its entry.
  const push = new PushNotifier({
    keys: options.pushKeys ?? memoryVapidKeyStore(),
    fetchFn: options.pushFetch,
    dnsLookup: options.pushDnsLookup,
    subscriptions: {
      forget: (id) => {
        orchestrator.db.forgetPushSubscription(id);
      },
      mark: (id, success, at) => {
        orchestrator.db.markPushSubscription(id, success, at);
      },
    },
  });
  // The three events the daemon raises itself (a turn that ended, an approval that waits, a task
  // whose run failed) reach the notifier here. The orchestrator has already held back the events
  // that must not leave (setting off, no subscription, one a minute at the most): what is left is
  // sealed once and delivered to every subscription alive. The sends are never awaited by the
  // event that raised them, and `deliver` answers every failure of its own.
  orchestrator.pushSender = (payload) => {
    const rows = orchestrator.db.listPushSubscriptions();
    if (rows.length === 0) return;
    const sealed = pushPayloadBytes(payload);
    for (const row of rows) {
      void push
        .deliver({ id: row.id, endpoint: row.endpoint, p256dh: row.p256dh, auth: row.auth }, sealed)
        .catch((err) => {
          console.error(`[push] the send failed: ${err instanceof Error ? err.message : String(err)}`);
        });
    }
  };
  // The daemon gives its assistant its memory. An assistant handed over is taken as it is.
  const assistant =
    options.assistant ?? new AssistantSupervisor(orchestrator, { memory: options.assistantMemory ?? true, byokKeys });
  const clients = new Set<ServerWebSocket<WsClientData>>();

  /** True while a socket of that paired phone is open on this ear. */
  const deviceConnected = (deviceId: string): boolean =>
    Array.from(clients).some((ws) => ws.data.deviceId === deviceId && ws.readyState === 1);

  /** Sends a message to every socket of one paired phone. How many received it. */
  const sendToDevice = (deviceId: string, payload: NotifyPayload): number => {
    const frame = JSON.stringify({ type: "notify", payload } satisfies ServerEvent);
    let sent = 0;
    for (const ws of clients) {
      if (ws.data.deviceId !== deviceId || ws.readyState !== 1) continue;
      try {
        ws.send(frame);
        sent += 1;
      } catch {
        // A socket closing: the next one.
      }
    }
    return sent;
  };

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
  let ready = false;
  const listen = (): Server<WsClientData> => Bun.serve<WsClientData>({
    hostname,
    port: requestedPort,
    websocket: {
      open(ws) {
        clients.add(ws);
        const snapshotEvent: ServerEvent = {
          type: "snapshot",
          payload: {
            ...orchestrator.getSnapshot(),
            pendingProposal: assistant.getPendingProposal(),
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
          } else if (parsed.type === "voice.partial") {
            // The shortcut of a request while it is still spoken (D2). Without a valid id or an
            // empty text, nothing is tracked: the commit alone decides, as before.
            const requestId = typeof parsed.requestId === "string" ? parsed.requestId : "";
            const text = typeof parsed.text === "string" ? parsed.text : "";
            const seq = typeof parsed.seq === "number" ? parsed.seq : 0;
            const at = typeof parsed.at === "number" && Number.isFinite(parsed.at) ? parsed.at : Date.now();
            if (VOICE_REQUEST_ID_PATTERN.test(requestId) && text.trim() !== "") {
              void assistant.considerVoicePartial({ requestId, text, seq, at });
            }
          } else if (parsed.type === "voice.clock") {
            // The shell alone sees the Slime: its feedback clock arrives here (D4).
            const requestId = typeof parsed.requestId === "string" ? parsed.requestId : "";
            const clock = typeof parsed.clock === "string" ? parsed.clock : "";
            const at = typeof parsed.at === "number" && Number.isFinite(parsed.at) ? parsed.at : undefined;
            if (VOICE_REQUEST_ID_PATTERN.test(requestId) && (VOICE_CLOCK_NAMES as readonly string[]).includes(clock)) {
              orchestrator.stampVoiceClock(requestId, clock as VoiceClockName, at);
            }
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
      if (!ready) return jsonResponse(req, { error: "Daemon starting" }, 503);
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
          build: BUILD,
        });
      }

      // WebSocket upgrade
      if (pathname === "/ws") {
        if (!isAuthorized(req, url)) {
          return jsonResponse(req, { error: "Unauthorized" }, 401);
        }
        // The second ear names the phone it authenticated; anything else reads as the Mac.
        const rawDevice = url.searchParams.get("device") ?? "";
        const upgraded = srv.upgrade(req, {
          data: {
            connectedAt: new Date().toISOString(),
            deviceId: DEVICE_ID_PATTERN.test(rawDevice) ? rawDevice : null,
          },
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
          // The agent speaks of a session its owner deleted: it is answered, so it does not tell it again.
          if (err instanceof SessionDeletedError) return jsonResponse(req, { ok: true, ignored: err.code }, 200);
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
          return await handleApiRequest(req, url, method, pathname, orchestrator, assistant, secrets, byokKeys, connectors, remote, tts, projectServers, projectFound, push);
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

  // Bind before starting timers or connecting services. A failed bind must leave an
  // injected orchestrator untouched and release any database created for this server.
  let server: Server<WsClientData>;
  try {
    server = listen();
  } catch (error) {
    // The port could not be taken: an orchestrator handed in from outside must not keep a sender
    // pointed at a server that never came up.
    orchestrator.pushSender = null;
    if (ownedOrchestrator) await orchestrator.shutdown();
    throw error;
  }

  // The model of the assistant chooses the skills of an order among those its words preselected.
  if (!options.assistant) {
    orchestrator.skillChooser = (order, candidates) => assistant.chooseSkills(order, candidates);
    // The same model writes the profile of a specialist the first time an order needs one.
    orchestrator.specialistDesigner = (order, candidates) => assistant.designSpecialist(order, candidates);
    // The built-in agent runs on the route of the chat of the same assistant.
    orchestrator.assistantRoute = () => assistant.chatModelRoute();
    // D15: the decider asks its questions on the lane of the assistant too, without tools.
    orchestrator.deciderAsker = (kind, facts) => assistant.askDecider(kind, facts);
  }
  // The model of the assistant also reads the turns that end in a project, for the memory of that project.
  if (!options.assistant) {
    orchestrator.projectMemory.ask = (system, user, maxTokens) => assistant.askModelText(system, user, maxTokens);
  }
  // The same model names the sessions an agent left with the start of their first message as a title.
  if (!options.assistant) {
    orchestrator.sessionTitles.ask = (system, user, maxTokens) => assistant.askModelText(system, user, maxTokens);
    orchestrator.sessionTitles.available = () => assistant.hasAssistantModel();
  }
  // What a turn of the conversation launches outlives its reply: a session at work, a command
  // still running. It is told when it ends, aloud, and what still waits survives a restart.
  const followUps = options.assistant
    ? null
    : new AssistantFollowUps({
        db: orchestrator.db,
        computerUse: orchestrator.computerUse,
        answer: (question, outcome, language) => assistant.followUpAnswer(question, outcome, language),
        // What the assistant starts by itself stays silent; this, the owner asked to be told.
        announce: (text, language) => assistant.announce(text, { language, quiet: false }),
      });
  if (followUps) {
    assistant.followUps = followUps;
    followUps.start();
  }
  // The model requests read their keys in the environment of the daemon: the key saved in the
  // settings is put there at start. A server created without a store (a test, an isolated
  // daemon) keeps its keys in memory and never reads the Keychain of the machine.
  const secrets: SecretStore = options.secrets ?? new MemorySecretStore();

  try {
    await loadSavedKey(secrets);
    await orchestrator.init();
  } catch (error) {
    server.stop(true);
    if (ownedOrchestrator) await orchestrator.shutdown();
    throw error;
  }

  // The port is bound: the agents can now be given the Computer Use tools through the daemon.
  // Without the socket, they simply get none; the assistant keeps its own access.
  let computerUseSocket: ComputerUseSocketServer | null = null;
  // The screen belongs to macOS: elsewhere (a Linux server, a container) there is none to act on,
  // and the agents get no Computer Use tools rather than tools that would fail.
  if (options.computerUseSocket !== false && process.platform === "darwin") {
    const socketServer = new ComputerUseSocketServer({
      path: computerUseSocketPath(orchestrator.db.dbPath),
      service: orchestrator.computerUse,
      thinny: (name, args) => assistant.handleThinnyTool(name, args),
      computerUseEnabled: () => orchestrator.db.getSettings().computerUseEnabled,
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
    upstream: {
      port: boundPort,
      token,
      answer: (request) => server.fetch(request),
      isConnected: deviceConnected,
      notify: sendToDevice,
    },
    port: orchestrator.db.getSettings().remoteAccessPort,
    hostname: options.remoteHostname,
    ...(options.remoteAddresses ? { addresses: options.remoteAddresses } : {}),
  });
  try {
    // `THINNY_REMOTE_ACCESS` has two words. `false` keeps the second ear closed whatever the
    // settings say: a daemon of test, a copy of a base. `true` opens it even where the settings
    // closed it: a machine reached by the phone alone, as in a container, has no other console.
    const remoteWanted = process.env.THINNY_REMOTE_ACCESS;
    if (options.remoteAccess ?? remoteWanted !== "false") {
      const settings = orchestrator.db.getSettings();
      // Forced open keeps every setting of the ear as they are, the switch alone is overridden:
      // the four settings travel together, the two files of the certificate included.
      await remote.sync(remoteWanted === "true" ? { ...settings, remoteAccessEnabled: true } : settings);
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
  } catch (error) {
    computerUseSocket?.stop();
    await remote.stop();
    server.stop(true);
    if (ownedOrchestrator) await orchestrator.shutdown();
    throw error;
  }

  const connectors = new ConnectorsService({
    orchestrator,
    assistant,
    stores: options.connectorStores ?? memoryConnectorStores(),
    fetch: options.connectorsFetch,
    dnsLookup: options.connectorsDnsLookup,
    idleMs: options.connectorsIdleMs,
    craftHost: options.craftHost,
    craftInstaller: options.craftInstaller,
    craftOpen: options.craftOpen,
  });
  // The helpers of ArtCraft ride with a turn of the built-in agent, each started in the folder of
  // the session: the apps the owner lent, and those alone.
  orchestrator.attachCraftSpecs((cwd) => connectors.craft.sessionSpecs(cwd));
  orchestrator.hooks.notify = async text => {
    assistant.announce(text, { quiet: false });
    return connectors.notifyText(text);
  };
  connectors.start();
  // What listens from the folders of the projects, and what the daemon launches there.
  const projectServers = options.projectServers ?? new ProjectServers();
  // What the folders of the projects declare: their production, a staging.
  const projectFound = options.projectFound ?? new ProjectFoundAddresses();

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

  followUps?.start();
  ready = true;

  // The voice is warm when the page opens, and the drafts of yesterday are gone.
  void tts.prewarm();
  // A cleanup never keeps the daemon from starting: what stayed goes at the next start.
  try {
    tts.cleanDrafts();
  } catch (error) {
    console.error(`[tts] the drafts were not cleaned: ${error instanceof Error ? error.message : String(error)}`);
  }

  return {
    port: boundPort,
    hostname,
    baseUrl: `http://${hostname}:${boundPort}`,
    wsUrl: `ws://${hostname}:${boundPort}/ws?token=${encodeURIComponent(token)}`,
    token,
    hookSecret,
    orchestrator,
    assistant,
    followUps,
    tts,
    stop: async () => {
      ready = false;
      followUps?.stop();
      try {
        await tts.stop();
      } catch (err) {
        console.error("[tts] the engine did not stop cleanly:", err);
      }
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
      assistant.stopMemory();
      // What ThinnyTT launched for the projects ends with it.
      await projectServers.stopAll();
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

/**
 * One route of the keys BYOK: saved, forgotten, or judged by a minimal request to its provider.
 * A key is written to the Keychain and read back for a request; it is never answered, never
 * logged, and the failure of a test quotes nothing of the provider body that carries it.
 */
async function handleByokKeyRoute(
  req: Request,
  method: string,
  providerId: string,
  testing: boolean,
  orchestrator: ThinnyOrchestrator,
  byokKeys: ByokKeyStore,
): Promise<Response> {
  const id = providerId.trim().toLowerCase();
  if (!isByokProviderId(id)) {
    return jsonResponse(req, { error: "Unknown provider", saved: false }, 404);
  }
  if (method === "PUT") {
    const body = await parseJsonBody(req);
    const value = typeof body.value === "string" ? body.value.trim() : "";
    if (!isValidSecretValue(value)) {
      return jsonResponse(req, { error: "Key refused", saved: false }, 400);
    }
    try {
      await byokKeys.set(id, value);
    } catch {
      return jsonResponse(req, { error: "Keychain unavailable", saved: false }, 500);
    }
    return jsonResponse(req, { saved: true });
  }
  if (method === "DELETE") {
    await byokKeys.delete(id);
    return jsonResponse(req, { saved: false });
  }
  if (method === "POST" && testing) {
    const body = await parseJsonBody(req);
    // The key typed in the field is judged before it is saved; the saved one is judged otherwise.
    const typed = typeof body.value === "string" ? body.value.trim() : "";
    const key = typed || (await resolveByokKey(byokKeys, process.env, id))?.key || "";
    const model = typeof body.model === "string" ? body.model.trim() : "";
    if (!key) {
      return jsonResponse(req, { ok: false, status: null, latencyMs: 0, error: "No key to test" });
    }
    if (!model) {
      return jsonResponse(req, { ok: false, status: null, latencyMs: 0, error: "No model to test with" });
    }
    const settings = orchestrator.db.getSettings();
    // A provider the owner added is asked at its own address.
    const baseUrl = byokCustomProvider(customProvidersOf(settings), id)?.baseUrl;
    const result = await testProviderKey({ providerId: id, apiKey: key, model, baseUrl });
    return jsonResponse(req, result);
  }
  return jsonResponse(req, { error: "Method not allowed" }, 405);
}

/** The text of a field of a request, trimmed, and empty when it is not a text. */
function bodyText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Writes the key typed for a provider the owner adds, before anything of the provider is written:
 * a provider never sits in the settings without the key it was given. Null when it went, else the
 * answer that says why it did not. The key goes to the Keychain and nowhere else.
 */
async function saveTypedByokKey(
  req: Request,
  byokKeys: ByokKeyStore,
  providerId: string,
  typed: string,
): Promise<Response | null> {
  if (!typed) return null;
  if (!isValidSecretValue(typed)) {
    return jsonResponse(req, { error: "Key refused", saved: false }, 400);
  }
  try {
    await byokKeys.set(providerId, typed);
  } catch {
    return jsonResponse(req, { error: "Keychain unavailable", saved: false }, 500);
  }
  return null;
}

/**
 * The providers the owner adds by hand: written, corrected, erased, or asked for the models they
 * serve. A provider keeps its name, its address and its models in the settings, and its key in the
 * Keychain under its own id. Erased, it takes its key with it, and a lane that named it comes back
 * to auto. Nothing here answers a key.
 */
async function handleByokCustomRoute(
  req: Request,
  method: string,
  providerId: string | null,
  readingModels: boolean,
  orchestrator: ThinnyOrchestrator,
  byokKeys: ByokKeyStore,
): Promise<Response> {
  const db = orchestrator.db;
  const list = (): ByokCustomProvider[] => customProvidersOf(db.getSettings());
  const writeList = (providers: ByokCustomProvider[], lanes?: Partial<Pick<ThinnySettings, "byokFlash" | "byokDeep">>): void => {
    db.updateSettings({ byokCustomProviders: providers, ...(lanes ?? {}) });
  };

  if (providerId !== null && (!isByokCustomProviderId(providerId) || byokCustomProvider(list(), providerId) === null)) {
    return jsonResponse(req, { error: "Unknown provider" }, 404);
  }
  const existing = providerId === null ? null : byokCustomProvider(list(), providerId);

  if (readingModels) {
    // The models an address serves, read with the key typed in the sheet. The key saved for the
    // provider is read only when the address asked is the one it was saved for: a key never goes
    // to an address the owner is still writing. An address not written yet gives its models with
    // the typed key, or with none. Nothing of the reading is kept; the sheet writes its models
    // with the provider.
    if (method !== "POST") return jsonResponse(req, { error: "Method not allowed" }, 405);
    const body = await parseJsonBody(req);
    const asked = normalizeByokCustomBaseUrl(bodyText(body.baseUrl));
    const baseUrl = asked || existing?.baseUrl || "";
    if (!baseUrl) return jsonResponse(req, { ok: false, error: "Endpoint refused" });
    const typed = bodyText(body.value);
    const saved = existing && baseUrl === existing.baseUrl ? await resolveByokKey(byokKeys, process.env, existing.id) : null;
    const key = typed || saved?.key || "";
    let read: string[];
    try {
      read = await listCustomModels({ baseUrl, ...(key ? { apiKey: key } : {}) });
    } catch (error) {
      // The failure of the endpoint says nothing of the key: the error of the client already took it out.
      const reason = error instanceof Error ? error.message : "The endpoint did not answer";
      return jsonResponse(req, { ok: false, error: reason.slice(0, 200) });
    }
    return jsonResponse(req, { ok: true, models: normalizeByokModelIds(read) });
  }

  if (providerId === null || existing === null) {
    // A provider is added: its name, its address and the models written for it, its key when one is typed.
    if (method !== "POST") return jsonResponse(req, { error: "Method not allowed" }, 405);
    const current = list();
    if (current.length >= BYOK_CUSTOM_PROVIDERS_MAX) {
      return jsonResponse(req, { error: "Too many providers" }, 400);
    }
    const body = await parseJsonBody(req);
    const baseUrl = normalizeByokCustomBaseUrl(bodyText(body.baseUrl));
    if (!baseUrl) return jsonResponse(req, { error: "Endpoint refused" }, 400);
    const name = normalizeByokCustomName(bodyText(body.name));
    if (!name) return jsonResponse(req, { error: "Name required" }, 400);
    const id = nextCustomProviderId(current);
    const refused = await saveTypedByokKey(req, byokKeys, id, bodyText(body.apiKey));
    if (refused) return refused;
    const provider: ByokCustomProvider = { id, name, baseUrl, models: normalizeByokModelIds(body.models) };
    writeList([...current, provider]);
    return jsonResponse(req, { provider }, 201);
  }

  if (method === "PATCH") {
    // A provider is corrected: a field absent from the request keeps its value, a blank key keeps the saved one.
    const body = await parseJsonBody(req);
    const baseUrl = body.baseUrl === undefined ? existing.baseUrl : normalizeByokCustomBaseUrl(bodyText(body.baseUrl));
    if (!baseUrl) return jsonResponse(req, { error: "Endpoint refused" }, 400);
    const name = body.name === undefined ? existing.name : normalizeByokCustomName(bodyText(body.name));
    if (!name) return jsonResponse(req, { error: "Name required" }, 400);
    const refused = await saveTypedByokKey(req, byokKeys, existing.id, bodyText(body.apiKey));
    if (refused) return refused;
    const provider: ByokCustomProvider = {
      ...existing,
      name,
      baseUrl,
      models: body.models === undefined ? existing.models : normalizeByokModelIds(body.models),
    };
    writeList(list().map((entry) => (entry.id === existing.id ? provider : entry)));
    return jsonResponse(req, { provider });
  }

  if (method === "DELETE") {
    // A provider is erased with its key, and the lanes that named it come back to auto. The key
    // goes first: were the settings not to be written then, the provider would still be there, to
    // be erased again, and no key would stay in the Keychain with no provider left to name it.
    await byokKeys.delete(existing.id);
    const settings = db.getSettings();
    const rest = list().filter((entry) => entry.id !== existing.id);
    writeList(rest, {
      byokFlash: settings.byokFlash.providerId === existing.id ? { providerId: "auto", model: "" } : settings.byokFlash,
      byokDeep: settings.byokDeep.providerId === existing.id ? { providerId: "auto", model: "" } : settings.byokDeep,
    });
    return jsonResponse(req, { removed: true });
  }
  return jsonResponse(req, { error: "Method not allowed" }, 405);
}

/**
 * The writings of the list of the custom providers one after the other: each reads the list and
 * writes it whole, so two at once would lose one. The readings of models are not held.
 */
let customProviderWrites: Promise<unknown> = Promise.resolve();
function oneCustomProviderWriteAtATime(write: () => Promise<Response>): Promise<Response> {
  const answer = customProviderWrites.then(write, write);
  customProviderWrites = answer.catch(() => undefined);
  return answer;
}

async function handleApiRequest(
  req: Request,
  url: URL,
  method: string,
  pathname: string,
  orchestrator: ThinnyOrchestrator,
  assistant: AssistantSupervisor,
  secrets: SecretStore,
  byokKeys: ByokKeyStore,
  connectors: ConnectorsService,
  remote: RemoteAccess,
  tts: TtsEngine,
  projectServers: ProjectServers,
  projectFound: ProjectFoundAddresses,
  push: PushNotifier,
): Promise<Response> {
  // Keys BYOK: one per provider, in the Keychain of the machine. The daemon says which are there,
  // never what they are, and answers a test with the verdict of the provider alone.
  const byokKeyMatch = pathname.match(/^\/api\/byok\/keys\/([^/]+)$/);
  if (byokKeyMatch) {
    return await handleByokKeyRoute(req, method, byokKeyMatch[1]!, false, orchestrator, byokKeys);
  }
  const byokTestMatch = pathname.match(/^\/api\/byok\/keys\/([^/]+)\/test$/);
  if (byokTestMatch) {
    return await handleByokKeyRoute(req, method, byokTestMatch[1]!, true, orchestrator, byokKeys);
  }
  if (method === "GET" && pathname === "/api/byok/providers") {
    return jsonResponse(
      req,
      await buildByokProvidersPayload(orchestrator.db.getSettings(), byokKeys, process.env),
    );
  }
  // The providers the owner adds by hand, each with its address, its models and its own key. The
  // models are read at an address before the provider is written too.
  const byokCustomModelsMatch = pathname.match(/^\/api\/byok\/custom(?:\/([^/]+))?\/models$/);
  if (byokCustomModelsMatch) {
    return await handleByokCustomRoute(req, method, byokCustomModelsMatch[1] ?? null, true, orchestrator, byokKeys);
  }
  const byokCustomMatch = pathname.match(/^\/api\/byok\/custom(?:\/([^/]+))?$/);
  if (byokCustomMatch) {
    return await oneCustomProviderWriteAtATime(() =>
      handleByokCustomRoute(req, method, byokCustomMatch[1] ?? null, false, orchestrator, byokKeys),
    );
  }

  if (pathname.startsWith("/api/connectors/")) {
    const reply = await connectors.handleApi(method, pathname, () => parseJsonBody(req), url.searchParams);
    if (reply) return jsonResponse(req, reply.body, reply.status);
  }

  // GET /api/state
  if (method === "GET" && pathname === "/api/state") {
    return jsonResponse(req, {
      ...orchestrator.getSnapshot(),
      pendingProposal: assistant.getPendingProposal(),
    });
  }

  // GET /api/slime-state
  // What the floating Slime shows, and nothing else: the native shell asks for it again when a
  // scheduled task or a mission changes, since the event of the Slime does not follow those.
  if (method === "GET" && pathname === "/api/slime-state") {
    return jsonResponse(req, { slimeState: orchestrator.getSlimeState() });
  }

  // GET /api/glance
  // What a phone reads at a glance: the state of the Mac in one small read, without a message,
  // a transcript or a setting. A paired phone may ask it through the second ear: the rules of
  // the ear already let a GET through.
  if (method === "GET" && pathname === "/api/glance") {
    return jsonResponse(req, orchestrator.getGlance());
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
      assistantMessages: orchestrator.db.listAssistantMessages(40),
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
      isScheduled: t.sessionId !== null && scheduledSessionIds.has(t.sessionId),
    }));
    const assistantInputs = orchestrator.db
      .listAssistantMessagesInRange(range.startIso, range.endIso)
      .filter((m) => m.role === "assistant")
      .map((m) => ({
        id: m.id,
        text: m.text,
        createdAt: m.createdAt,
        actionCount: m.actions.length,
      }));
    const report = buildUsageReport({
      month: range.month,
      turns,
      assistantMessages: assistantInputs,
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

  // The projects a folder holds, read by what each of its folders holds: to add several at once.
  if (method === "POST" && pathname === "/api/projects/detect") {
    const body = await parseJsonBody(req);
    const path = typeof body.path === "string" ? body.path.trim() : "";
    if (!path) {
      return jsonResponse(req, { error: "Folder path is required" }, 400);
    }
    let isFolder = false;
    try {
      isFolder = statSync(expandHomePath(path)).isDirectory();
    } catch {
      isFolder = false;
    }
    if (!isFolder) {
      return jsonResponse(req, { error: "Folder not found" }, 400);
    }
    const result = await detectProjects(path);
    const known = new Set(orchestrator.db.listProjects().map((project) => resolve(project.path)));
    return jsonResponse(req, {
      ...result,
      projects: result.projects.map((project) => ({ ...project, known: known.has(project.path) })),
    });
  }

  // Several projects added at once, one after the other: a folder that cannot be added is said
  // and the others are added anyway.
  if (method === "POST" && pathname === "/api/projects/batch") {
    const body = await parseJsonBody(req);
    const paths = Array.isArray(body.paths)
      ? [...new Set(body.paths.filter((path): path is string => typeof path === "string" && path.trim() !== "").map((path) => path.trim()))]
      : [];
    if (paths.length === 0) {
      return jsonResponse(req, { error: "Project paths are required" }, 400);
    }
    if (paths.length > PROJECTS_BATCH_MAX) {
      return jsonResponse(req, { error: "Too many projects" }, 400);
    }
    const added: ProjectRecord[] = [];
    const failed: Array<{ path: string; error: string }> = [];
    for (const written of paths) {
      // A path written from the home (`~/...`) is read as such, as the detection read it.
      const path = expandHomePath(written);
      try {
        if (!existsSync(path)) throw new Error("Folder not found");
        added.push(await orchestrator.addProject({ path }));
      } catch (error) {
        failed.push({ path: written, error: error instanceof Error ? error.message : "Folder not added" });
      }
    }
    return jsonResponse(req, { added, failed }, 201);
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
    // What ThinnyTT launched for the project ends with it.
    await projectServers.release(id);
    const deleted = orchestrator.deleteProject(id);
    if (!deleted) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    return jsonResponse(req, { ok: true, id });
  }

  // The folder of a project in the Finder. Its record alone says the path: nothing of the request
  // reaches the disk. A folder that is gone is said with its path, and nothing is shown.
  const projectRevealMatch = pathname.match(/^\/api\/projects\/([^/]+)\/reveal$/);
  if (method === "POST" && projectRevealMatch) {
    const revealed = await orchestrator.revealProjectPath(decodeURIComponent(projectRevealMatch[1]!));
    if (!revealed) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    if (!revealed.existed) {
      return jsonResponse(req, { error: "Folder not found", path: revealed.path }, 410);
    }
    return jsonResponse(req, revealed);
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

  // The report of a project as the console draws it: built from the folder now, and whether the
  // file on disk still matches it
  const projectReportViewMatch = pathname.match(/^\/api\/projects\/([^/]+)\/report$/);
  if (method === "GET" && projectReportViewMatch) {
    const report = await orchestrator.projectReportOf(decodeURIComponent(projectReportViewMatch[1]!));
    if (!report) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    return jsonResponse(req, { report });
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

  // What the owner sets on a project itself
  const projectPatchMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
  if (method === "PATCH" && projectPatchMatch) {
    const outcome = orchestrator.patchProject(decodeURIComponent(projectPatchMatch[1]!), await parseJsonBody(req));
    if (!outcome) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    if (!outcome.ok) {
      return jsonResponse(req, { error: outcome.error }, 400);
    }
    orchestrator.emit({ type: "project.updated", payload: outcome.project });
    return jsonResponse(req, { project: outcome.project });
  }

  // What the folder of every project tells, read in one round for their list: what listens from it
  // (the list opens a server of a project without opening the project) and the addresses it
  // declares. Read alone.
  const projectListeningsMatch = pathname.match(/^\/api\/projects\/servers$/);
  if (method === "GET" && projectListeningsMatch) {
    const projects = orchestrator.db.listProjects();
    try {
      const listenings = await projectServers.listenings(projects);
      return jsonResponse(req, { listenings: { ...listenings, found: await projectFound.found(projects) } });
    } catch (err) {
      if (err instanceof ProjectServerError && err.code === "unreadable") {
        return jsonResponse(req, { error: err.message, code: err.code }, 503);
      }
      throw err;
    }
  }

  // The local servers of a project: what listens from its folder and what ThinnyTT launched
  // there (read), a server launched (created), or the one ThinnyTT launched stopped (deleted)
  const projectServersMatch = pathname.match(/^\/api\/projects\/([^/]+)\/servers$/);
  if (projectServersMatch && (method === "GET" || method === "POST" || method === "DELETE")) {
    const project = orchestrator.db.getProject(decodeURIComponent(projectServersMatch[1]!));
    if (!project) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    try {
      if (method === "GET") return jsonResponse(req, { view: await projectServers.view(project) });
      if (method === "POST") {
        const body = await parseJsonBody(req);
        return jsonResponse(req, { view: await projectServers.launch(project, typeof body.script === "string" ? body.script : null) });
      }
      return jsonResponse(req, { view: await projectServers.stop(project) });
      } catch (err) {
        if (err instanceof ProjectServerError) {
          const status = err.code === "unknown_script" ? 400 : err.code === "unreadable" ? 503 : 409;
          return jsonResponse(req, { error: err.message, code: err.code }, status);
        }
        throw err;
      }
  }

  // The commits of the branch of a project, as a changelog
  const projectChangelogMatch = pathname.match(/^\/api\/projects\/([^/]+)\/changelog$/);
  if (method === "GET" && projectChangelogMatch) {
    const changelog = await orchestrator.changelogOf(decodeURIComponent(projectChangelogMatch[1]!));
    if (!changelog) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    return jsonResponse(req, { changelog });
  }

  // The branches of a project: read, or a branch created
  const projectBranchesMatch = pathname.match(/^\/api\/projects\/([^/]+)\/branches$/);
  if (projectBranchesMatch && (method === "GET" || method === "POST")) {
    const id = decodeURIComponent(projectBranchesMatch[1]!);
    if (method === "GET") {
      const branches = await orchestrator.branchesOf(id);
      if (!branches) {
        return jsonResponse(req, { error: "Project not found" }, 404);
      }
      return jsonResponse(req, { branches });
    }
    const body = await parseJsonBody(req);
    return branchAnswer(
      req,
      await orchestrator.createProjectBranch(id, {
        name: typeof body.name === "string" ? body.name : "",
        from: typeof body.from === "string" ? body.from : undefined,
      }),
    );
  }

  // A branch switched to (or followed from the remote), pushed, the remote read again
  const branchActionMatch = pathname.match(/^\/api\/projects\/([^/]+)\/branches\/(switch|push|fetch)$/);
  if (method === "POST" && branchActionMatch) {
    const id = decodeURIComponent(branchActionMatch[1]!);
    const body = await parseJsonBody(req);
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const outcome =
      branchActionMatch[2] === "switch"
        ? await orchestrator.switchProjectBranch(id, name)
        : branchActionMatch[2] === "push"
          ? await orchestrator.pushProjectBranch(id, name)
          : await orchestrator.fetchProjectBranches(id);
    return branchAnswer(req, outcome);
  }

  // A local branch deleted
  const branchDeleteMatch = pathname.match(/^\/api\/projects\/([^/]+)\/branches\/([^/]+)$/);
  if (method === "DELETE" && branchDeleteMatch) {
    return branchAnswer(
      req,
      await orchestrator.deleteProjectBranch(decodeURIComponent(branchDeleteMatch[1]!), decodeURIComponent(branchDeleteMatch[2]!)),
    );
  }

  // The actions of a project: listed (aligned on their sessions first), or created
  const projectActionsMatch = pathname.match(/^\/api\/projects\/([^/]+)\/actions$/);
  if (projectActionsMatch && (method === "GET" || method === "POST")) {
    const id = decodeURIComponent(projectActionsMatch[1]!);
    if (method === "GET") {
      const view = await orchestrator.actionsOf(id);
      if (!view) {
        return jsonResponse(req, { error: "Project not found" }, 404);
      }
      return jsonResponse(req, view);
    }
    const body = await parseJsonBody(req);
    const outcome = orchestrator.createAction(id, {
      title: typeof body.title === "string" ? body.title : "",
      details: typeof body.details === "string" ? body.details : undefined,
      stage: body.stage === null ? null : typeof body.stage === "string" ? (body.stage as WorkStage) : undefined,
      branch: body.branch === null ? null : typeof body.branch === "string" ? body.branch : undefined,
    });
    if (!outcome) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    if (!outcome.ok) {
      return jsonResponse(req, { error: outcome.error }, 400);
    }
    return jsonResponse(req, { action: outcome.action });
  }

  // One action: changed, moved, launched, deleted
  const actionMatch = pathname.match(/^\/api\/actions\/([^/]+)(?:\/(move|launch))?$/);
  if (actionMatch) {
    const id = decodeURIComponent(actionMatch[1]!);
    const part = actionMatch[2];
    if (method === "PATCH" && !part) {
      const body = await parseJsonBody(req);
      const outcome = orchestrator.updateAction(id, {
        title: typeof body.title === "string" ? body.title : undefined,
        details: typeof body.details === "string" ? body.details : undefined,
        stage: body.stage === null ? null : typeof body.stage === "string" ? (body.stage as WorkStage) : undefined,
        branch: body.branch === null ? null : typeof body.branch === "string" ? body.branch : undefined,
      });
      if (!outcome) {
        return jsonResponse(req, { error: "Action not found" }, 404);
      }
      if (!outcome.ok) {
        return jsonResponse(req, { error: outcome.error }, 400);
      }
      return jsonResponse(req, { action: outcome.action });
    }
    if (method === "POST" && part === "move") {
      const body = await parseJsonBody(req);
      const outcome = await orchestrator.moveAction(id, typeof body.status === "string" ? body.status : "", typeof body.position === "number" ? body.position : null);
      if (!outcome) {
        return jsonResponse(req, { error: "Action not found" }, 404);
      }
      if (!outcome.ok) {
        return jsonResponse(req, { error: outcome.error }, 400);
      }
      return jsonResponse(req, { actions: outcome.view.actions, doneMore: outcome.view.doneMore, sessions: outcome.view.sessions });
    }
    if (method === "POST" && part === "launch") {
      const outcome = await orchestrator.launchAction(id);
      if (!outcome.ok) {
        return jsonResponse(req, { error: outcome.error }, outcome.status);
      }
      return jsonResponse(req, { action: outcome.action, session: outcome.session });
    }
    if (method === "DELETE" && !part) {
      return orchestrator.deleteAction(id) ? jsonResponse(req, { ok: true }) : jsonResponse(req, { error: "Action not found" }, 404);
    }
  }

  // What a project made of the skills, and the text of one of them
  const skillUsageMatch = pathname.match(/^\/api\/projects\/([^/]+)\/skills\/usage$/);
  if (method === "GET" && skillUsageMatch) {
    const usage = orchestrator.skillUsageOf(decodeURIComponent(skillUsageMatch[1]!));
    if (!usage) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    return jsonResponse(req, { usage });
  }

  const skillContentMatch = pathname.match(/^\/api\/projects\/([^/]+)\/skills\/content$/);
  if (method === "GET" && skillContentMatch) {
    const read = orchestrator.skillContentOf(decodeURIComponent(skillContentMatch[1]!), {
      name: url.searchParams.get("name") ?? undefined,
      path: url.searchParams.get("path") ?? undefined,
    });
    if (!read) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    if (!read.ok) {
      return jsonResponse(req, { error: read.reason }, 404);
    }
    return jsonResponse(req, { skill: read.skill });
  }

  // What a project works with in the skill base
  const projectSkillsMatch = pathname.match(/^\/api\/projects\/([^/]+)\/skills$/);
  if (method === "PATCH" && projectSkillsMatch) {
    const id = decodeURIComponent(projectSkillsMatch[1]!);
    const current = orchestrator.db.getProject(id)?.skills;
    if (!current) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    // The body names its keys, or holds them under `skills`: each one present is replaced. When a
    // body holds both, `skills` wins: the console sends one shape or the other.
    const body = (await parseJsonBody(req)) as Record<string, unknown>;
    const patch = body.skills && typeof body.skills === "object" && !Array.isArray(body.skills) ? (body.skills as Record<string, unknown>) : body;
    const merged = mergeProjectSkills(current, patch);
    // Only the notes the request carries are judged: a note already stored that the request does
    // not send is the owner's, and is kept as it is.
    const carried = patch.notes && typeof patch.notes === "object" && !Array.isArray(patch.notes) ? (patch.notes as Record<string, unknown>) : {};
    const unsafe = Object.keys(carried).find((name) => {
      const text = merged.notes?.[noteKey(name)];
      return text !== undefined && !isSafeFact(text);
    });
    if (unsafe) {
      return jsonResponse(req, { error: `The note on "${noteKey(unsafe)}" is refused: it gives away a key or hides an order` }, 400);
    }
    const project = orchestrator.db.setProjectSkills(id, merged);
    if (!project) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    // The scope is the owner's from now on (the mark of the folder is gone with the merge), and the
    // links of the folder follow it.
    orchestrator.reconcileProjectSkillLinksQuietly(project);
    orchestrator.emit({ type: "project.updated", payload: project });
    return jsonResponse(req, { project });
  }

  // The configuration of a project by its folder: what the folder says it works with, and the
  // links that make it readable by the agents launched outside ThinnyTT.
  const skillFolderMatch = pathname.match(/^\/api\/projects\/([^/]+)\/skills\/(folder|configure)$/);
  if (skillFolderMatch) {
    const id = decodeURIComponent(skillFolderMatch[1]!);
    if (method === "GET" && skillFolderMatch[2] === "folder") {
      const project = orchestrator.db.getProject(id);
      const links = orchestrator.projectSkillLinksOf(id);
      if (!links || !project) {
        return jsonResponse(req, { error: "Project not found" }, 404);
      }
      const answer = { exists: existsSync(project.path), links, ...orchestrator.folderScopeOf(project.path) } satisfies ProjectSkillFolderReading;
      return jsonResponse(req, answer);
    }
    if (method === "POST" && skillFolderMatch[2] === "configure") {
      // By hand, whatever the scope is: the owner asked for the folder, and the links follow.
      const configured = orchestrator.configureProjectSkills(id, { byHand: true });
      const after = configured ? orchestrator.projectSkillLinksOf(id) : null;
      if (!configured || !after) {
        return jsonResponse(req, { error: "Project not found" }, 404);
      }
      const answer = {
        exists: existsSync(configured.project.path),
        links: after,
        stack: configured.stack,
        scope: configured.scope,
        project: configured.project,
        outcome: configured.links,
      } satisfies ProjectSkillConfigureAnswer;
      return jsonResponse(req, answer);
    }
  }

  // An order as the agent will read it: computed, never sent
  const previewOrderMatch = pathname.match(/^\/api\/projects\/([^/]+)\/preview-order$/);
  if (method === "POST" && previewOrderMatch) {
    const body = await parseJsonBody(req);
    const order = typeof body.order === "string" ? body.order : "";
    if (!order.trim()) {
      return jsonResponse(req, { error: "An order is needed" }, 400);
    }
    // A tool an unknown name would reach no adapter for: refused before anything reads it. The
    // names are those of the agents the orchestrator holds, less the agents ThinnyTT reads without
    // driving them (READ_ONLY_AGENTS): no order is previewed for a session of one of them.
    const agentTools = Object.fromEntries(
      orchestrator.agentTypes().filter((type) => !isReadOnlyAgent(type)).map((type) => [type, type]),
    ) as { [K in AgentType]?: K };
    const agentType = typeof body.agentType === "string" ? body.agentType : undefined;
    if (agentType !== undefined && !(Object.values(agentTools) as string[]).includes(agentType)) {
      return jsonResponse(req, { error: "agentType must be one of the tools" }, 400);
    }
    const preview = orchestrator.previewOrder(decodeURIComponent(previewOrderMatch[1]!), {
      order,
      sessionId: typeof body.sessionId === "string" ? body.sessionId : undefined,
      agentType: agentType as AgentType | undefined,
    });
    if (!preview) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    return jsonResponse(req, preview);
  }

  // A draft of what a project does, or of its schema: asked of the model of the assistant from what
  // the folder says. Read alone: the owner keeps the draft in the tab Contexte, or not.
  const knowledgeDraftMatch = pathname.match(/^\/api\/projects\/([^/]+)\/knowledge-draft$/);
  if (method === "POST" && knowledgeDraftMatch) {
    const body = await parseJsonBody(req);
    const part: unknown = body.part;
    // One of the two texts, and nothing else: an unknown name is refused before anything is read.
    if (!isKnowledgePart(part)) {
      return jsonResponse(req, { error: "part must be businessLogic or dataSchema" }, 400);
    }
    const draft = await orchestrator.draftProjectKnowledge(
      decodeURIComponent(knowledgeDraftMatch[1]!),
      part,
      typeof body.lang === "string" ? body.lang : "fr",
      () => assistant.hasAssistantModel(),
      (system, user, maxTokens) => assistant.askModelText(system, user, maxTokens),
    );
    if (!draft) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    if (!draft.ok) {
      // A model that is not there, and a model that answered nothing (a limit of use, a cut of the
      // network), are two failures: the console does not say the first for the second.
      return draft.reason === "no_model"
        ? jsonResponse(req, { error: "The assistant has no model to write with", code: draft.reason }, 503)
        : jsonResponse(req, { error: "The assistant could not write this text", code: draft.reason }, 502);
    }
    return jsonResponse(req, { text: draft.text });
  }

  // The context files of the folder of a project, read and never written
  const contextFilesMatch = pathname.match(/^\/api\/projects\/([^/]+)\/context-files$/);
  if (method === "GET" && contextFilesMatch) {
    const files = orchestrator.contextFilesOf(decodeURIComponent(contextFilesMatch[1]!));
    if (!files) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    return jsonResponse(req, { files });
  }

  const contextFileMatch = pathname.match(/^\/api\/projects\/([^/]+)\/context-files\/([^/]+)$/);
  if (method === "GET" && contextFileMatch) {
    const file = orchestrator.contextFileContentOf(decodeURIComponent(contextFileMatch[1]!), decodeURIComponent(contextFileMatch[2]!));
    if (!file) {
      return jsonResponse(req, { error: "File not found" }, 404);
    }
    return jsonResponse(req, { file });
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
    // A subagent is shown in the lists only when the query asks for it: "show" alone changes the default.
    const subagents = url.searchParams.get("subagents") === "show" ? "show" : "hide";

    const sessions = orchestrator.listSessions({
      activeOnly,
      archived,
      projectId,
      agentType,
      subagents,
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
  // The owner deletes a session: refused, with its code, while a turn of the session runs.
  if (method === "DELETE" && sessionDetailMatch) {
    const id = decodeURIComponent(sessionDetailMatch[1]!);
    try {
      const deleted = orchestrator.deleteSession(id);
      if (!deleted) {
        return jsonResponse(req, { error: "Session not found" }, 404);
      }
      return jsonResponse(req, { ok: true, id });
    } catch (err) {
      if (err instanceof SessionBusyError) {
        return jsonResponse(req, { error: err.message, code: err.code }, 409);
      }
      throw err;
    }
  }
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
          goal: orchestrator.setSessionGoal(id, {
            objective: body.objective, maxRounds: body.maxRounds, maxCostUsd: body.maxCostUsd,
            maxMinutes: body.maxMinutes, verifyCommand: body.verifyCommand,
          }),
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
        return jsonResponse(req, { goal: orchestrator.resumeSessionGoal(id, body.maxRounds, body) });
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

  const automation = pathname.match(/^\/api\/(hooks|commands)(?:\/([^/]+))?$/);
  if (automation) {
    const [, resource, id] = automation;
    const db = orchestrator.db;
    const store = db.automations;
    const missing = (error: string) => jsonResponse(req, { error }, 404);
    try {
      if (resource === "hooks") {
        if (!id && method === "GET") return jsonResponse(req, { hooks: store.hooks() });
        if (!id && method === "POST") {
          const hook = store.saveHook(hookDraft(db, await parseJsonBody(req), "by hand", undefined, orchestrator.unattendedAgents()));
          return jsonResponse(req, { hook }, 201);
        }
        if (id) {
          const body = method === "PATCH" ? await parseJsonBody(req) : null;
          const hook = store.hook(id);
          if (!hook) return missing("Hook not found");
          if (method === "GET") return jsonResponse(req, { hook, fires: store.fires(id) });
          if (body) return jsonResponse(req, { hook: store.saveHook(hookDraft(db, body, "by hand", hook, orchestrator.unattendedAgents())) });
          if (method === "DELETE") return jsonResponse(req, { hook: store.deleteHook(id) });
        }
      } else {
        if (!id && method === "GET") {
          const custom = store.commands().map(command => ({ ...command, custom: true, usage: "/" + command.name }));
          return jsonResponse(req, { commands: [...SESSION_COMMANDS, ...custom] });
        }
        if (!id && method === "POST") {
          const command = store.saveCommand(commandDraft(db, await parseJsonBody(req), "by hand", undefined, orchestrator.unattendedAgents()));
          return jsonResponse(req, { command }, 201);
        }
        if (id === "import" && method === "POST") {
          const { path } = await parseJsonBody(req);
          const command = typeof path === "string" && orchestrator.importCommand(path);
          return command ? jsonResponse(req, { command }, 201) : missing("File not in the inventory");
        }
        if (id) {
          const body = method === "PATCH" ? await parseJsonBody(req) : null;
          const command = store.command(id);
          if (!command) return missing("Command not found");
          if (body) return jsonResponse(req, { command: store.saveCommand(commandDraft(db, body, "by hand", command, orchestrator.unattendedAgents())) });
          if (method === "DELETE") return jsonResponse(req, { command: store.deleteCommand(id) });
        }
      }
      return jsonResponse(req, { error: "Unsupported automation operation" }, 405);
    } catch (error) {
      return jsonResponse(req, { error: error instanceof Error ? error.message : "Invalid automation" }, 400);
    }
  }
  const sessionCommandMatch = pathname.match(/^\/api\/sessions\/([^/]+)\/commands$/);
  if (method === "POST" && sessionCommandMatch) {
    const id = decodeURIComponent(sessionCommandMatch[1]!);
    const body = await parseJsonBody(req);
    const text = typeof body.text === "string" ? body.text : "";
    try {
      const skipSkills = Array.isArray(body.skipSkills)
        ? body.skipSkills.filter((item): item is string => typeof item === "string")
        : undefined;
      const result = await orchestrator.runSessionCommand(id, text, skipSkills);
      return jsonResponse(req, result ? { handled: true, ...result } : { handled: false });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to run the command";
      return jsonResponse(req, { error: msg }, msg.includes("not found") ? 404 : 400);
    }
  }

  // The matrix of the agents: what the daemon found of each, and what its adapter declares.
  if (method === "GET" && pathname === "/api/agents") {
    return jsonResponse(req, { agents: await orchestrator.agentMatrix() } satisfies AgentsPayload);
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
    // An escape that does not close is a refusal of the ask, not a fault of the daemon.
    let id: string;
    try {
      id = decodeURIComponent(scheduleMatch[1]!);
    } catch {
      return jsonResponse(req, { error: "Bad schedule id" }, 400);
    }
    const action = scheduleMatch[2];
    if (!action) {
      if (method === "PATCH") {
        let body: Record<string, unknown>;
        try {
          body = await parseJsonBody(req);
        } catch {
          return jsonResponse(req, { error: "Invalid body" }, 400);
        }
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

  // The switch of a task as a telephone asks it: HttpURLConnection sends no PATCH, so the one
  // change of the switch comes in by POST. The console keeps its own route above.
  const scheduleEnabledMatch = pathname.match(/^\/api\/schedules\/([^/]+)\/enabled$/);
  if (scheduleEnabledMatch && method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = await parseJsonBody(req);
    } catch {
      return jsonResponse(req, { error: "\"enabled\" must be a boolean" }, 400);
    }
    if (typeof body.enabled !== "boolean") {
      return jsonResponse(req, { error: "\"enabled\" must be a boolean" }, 400);
    }
    let id: string;
    try {
      id = decodeURIComponent(scheduleEnabledMatch[1]!);
    } catch {
      return jsonResponse(req, { error: "Bad schedule id" }, 400);
    }
    try {
      const updated = orchestrator.schedules.update(id, { enabled: body.enabled });
      if (!updated) return jsonResponse(req, { error: "Schedule not found" }, 404);
      return jsonResponse(req, { schedule: updated });
    } catch (err) {
      // A task that already ran once refuses to wake without a new time: a refusal of the ask.
      return jsonResponse(req, { error: err instanceof Error ? err.message : "Invalid schedule" }, 400);
    }
  }

  // The page of a scheduled task: the model its file is written from, the page of one of its
  // runs, the decision on a proposal made for it, and the page asked for a run by hand.
  const routinePageMatch = pathname.match(/^\/api\/schedules\/([^/]+)\/page$/);
  if (routinePageMatch && method === "GET") {
    const page = orchestrator.routinePage(decodeURIComponent(routinePageMatch[1]!));
    if (!page) return jsonResponse(req, { error: "Schedule not found" }, 404);
    return jsonResponse(req, { page });
  }
  const routineFileMatch = pathname.match(/^\/api\/schedules\/([^/]+)\/page\/(reveal|open)$/);
  if (routineFileMatch && method === "POST") {
    const id = decodeURIComponent(routineFileMatch[1]!);
    const shown =
      routineFileMatch[2] === "open" ? await orchestrator.openRoutinePage(id) : await orchestrator.revealRoutinePage(id);
    if (!shown) {
      return jsonResponse(req, { error: ROUTINE_WORDS.en.refusal.page_missing, code: "page_missing" }, 404);
    }
    return jsonResponse(req, { ok: true });
  }
  const routineRunMatch = pathname.match(/^\/api\/schedules\/([^/]+)\/runs\/([^/]+)$/);
  if (routineRunMatch && method === "GET") {
    const run = orchestrator.routineRun(
      decodeURIComponent(routineRunMatch[1]!),
      decodeURIComponent(routineRunMatch[2]!),
    );
    if (!run) return jsonResponse(req, { error: ROUTINE_WORDS.en.refusal.run_unknown, code: "run_unknown" }, 404);
    return jsonResponse(req, { run });
  }
  const routineWakeMatch = pathname.match(/^\/api\/schedules\/([^/]+)\/runs\/([^/]+)\/wake$/);
  if (routineWakeMatch && method === "POST") {
    const asked = orchestrator.askRoutinePage(
      decodeURIComponent(routineWakeMatch[1]!),
      decodeURIComponent(routineWakeMatch[2]!),
    );
    // The code of a refusal lets the console say it in its own language.
    return jsonResponse(
      req,
      asked.ok ? asked : { error: asked.error, code: asked.code },
      asked.ok ? 200 : 409,
    );
  }
  const routineProposalMatch = pathname.match(/^\/api\/schedules\/([^/]+)\/proposals\/([^/]+)$/);
  if (routineProposalMatch && method === "POST") {
    const body = await parseJsonBody(req);
    if (body.decision !== "accept" && body.decision !== "refuse") {
      return jsonResponse(req, { error: "decision must be 'accept' or 'refuse'" }, 400);
    }
    const scheduleId = decodeURIComponent(routineProposalMatch[1]!);
    const proposalId = decodeURIComponent(routineProposalMatch[2]!);
    // A proposal is decided from the page of its own task.
    const proposal = orchestrator.db.getScheduleProposal(proposalId);
    if (!proposal || proposal.scheduleId !== scheduleId) {
      return jsonResponse(req, { error: ROUTINE_WORDS.en.refusal.proposal_unknown, code: "proposal_unknown" }, 404);
    }
    const decided = await orchestrator.decideRoutineProposal(proposalId, body.decision);
    return jsonResponse(
      req,
      decided.ok ? { proposal: decided.proposal } : { error: decided.error, ...(decided.code ? { code: decided.code } : {}) },
      decided.ok ? 200 : 409,
    );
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

  // The latency of the voice (D5): the percentiles of the runs kept in the folder of the daemon.
  if (method === "GET" && pathname === "/api/voice/latency") {
    const rawDays = Number.parseInt(url.searchParams.get("days") ?? "", 10);
    const days = Number.isFinite(rawDays) ? Math.min(90, Math.max(1, rawDays)) : 7;
    return jsonResponse(req, { report: orchestrator.voiceClocks.latency(days) });
  }

  // The assistant
  if (method === "POST" && pathname === "/api/assistant/message") {
    const body = await parseJsonBody(req);
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text) {
      return jsonResponse(req, { error: "text is required" }, 400);
    }
    const source = body.source === "voice" ? "voice" : "text";
    const language = body.language as LanguageCode | undefined;
    const autonomous = body.autonomous === true;
    const voice = voiceMetaFromBody(body);
    const reply = await assistant.handleMessage({ text, language, source, autonomous, ...(voice ? { voice } : {}) });
    // Contract: speakId matches the single assistant.speak WebSocket event so clients dedupe TTS across HTTP and WS.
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

  if (method === "GET" && pathname === "/api/assistant/proposal") {
    return jsonResponse(req, { proposal: assistant.getPendingProposal() });
  }

  const proposalMatch = pathname.match(/^\/api\/assistant\/proposal\/([^/]+)$/);
  if (method === "POST" && proposalMatch) {
    const id = decodeURIComponent(proposalMatch[1]!);
    const body = await parseJsonBody(req);
    const accepted = body.accepted === true;
    const language = body.language as LanguageCode | undefined;
    const reply = await assistant.settlePendingProposal(id, accepted, language);
    if (!reply) {
      return jsonResponse(req, { error: "Proposal expired or not found" }, 404);
    }
    return jsonResponse(req, {
      reply,
      proposal: assistant.getPendingProposal(),
    });
  }

  if (method === "GET" && pathname === "/api/assistant/missions") {
    return jsonResponse(req, { missions: assistant.listMissions() });
  }

  const missionStopMatch = pathname.match(/^\/api\/assistant\/missions\/([^/]+)\/stop$/);
  if (method === "POST" && missionStopMatch) {
    const id = decodeURIComponent(missionStopMatch[1]!);
    const updated = await assistant.stopMission(id);
    if (!updated) {
      return jsonResponse(req, { error: "Mission not found" }, 404);
    }
    return jsonResponse(req, { mission: updated });
  }

  const missionResumeMatch = pathname.match(/^\/api\/assistant\/missions\/([^/]+)\/resume$/);
  if (method === "POST" && missionResumeMatch) {
    const id = decodeURIComponent(missionResumeMatch[1]!);
    const body = await parseJsonBody(req);
    const updated = assistant.resumeMission(id, {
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
      // The roots of the tools come from the adapters, through the orchestrator.
      return jsonResponse(req, { cwd: folder, skills: listSkills(folder, undefined, orchestrator.agentSkillRoots(folder)) });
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

  // The inventory of the tools of the agents: what the agents, the shared folder, a project and
  // ThinnyTT itself declare. With `project`, the id of a project: its items are in the answer too.
  if (method === "GET" && pathname === "/api/harness") {
    const projectId = url.searchParams.get("project");
    if (projectId && !orchestrator.db.getProject(projectId)) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    return jsonResponse(req, { inventory: orchestrator.harnessInventory(projectId) });
  }
  if (method === "POST" && pathname === "/api/harness/refresh") {
    const projectId = url.searchParams.get("project");
    if (projectId && !orchestrator.db.getProject(projectId)) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    return jsonResponse(req, { inventory: orchestrator.refreshHarnessInventory(projectId) });
  }

  // One file of the inventory, asked by the path the list showed: a path the reading never listed
  // is refused, and so is a relative path, a folder and a file of settings or of installs.
  if (method === "GET" && pathname === "/api/harness/file") {
    const asked = url.searchParams.get("path") ?? "";
    const file = isAbsolute(asked) ? orchestrator.readHarnessFile(asked) : null;
    if (!file) {
      return jsonResponse(req, { error: "File not in the inventory" }, 404);
    }
    return jsonResponse(req, { file });
  }

  if (pathname.startsWith("/api/marketplace/")) {
    const reply = await marketplaceRoute(orchestrator.marketplace, req, url, () => parseJsonBody(req),
      () => orchestrator.db.getSettings().agentBinaries.claude || "claude");
    return jsonResponse(req, reply.body, reply.status);
  }

  // The specialists: what the daemon wrote for the lines of work met so far, and what each tool can
  // start with. The owner reads the list, changes a specialist by hand, writes a new one, or forgets it.
  if (method === "GET" && pathname === "/api/specialists") {
    const settings = orchestrator.db.getSettings();
    const projectId = url.searchParams.get("project");
    return jsonResponse(req, {
      specialists: orchestrator.specialists.list(true),
      enabled: settings.specialistAgents,
      modelChoice: settings.specialistModelChoice,
      models: {
        claude: [...toolModels("claude")],
        zcode: [...toolModels("zcode")],
        hermes: [...toolModels("hermes")],
        acp: [],
        codex: [],
        // No preset: the models of the built-in agent come from its route (see GET /api/models).
        thinny: [],
      },
      ...(projectId ? { use: orchestrator.db.specialistUseOf(projectId) } : {}),
    } satisfies SpecialistsOverview);
  }

  // A specialist written by hand
  if (method === "POST" && pathname === "/api/specialists") {
    const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
    const list = (value: unknown): string[] | undefined => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : undefined);
    const body = (await parseJsonBody(req)) as Record<string, unknown>;
    const outcome = orchestrator.createSpecialistByHand({
      name: text(body.name) ?? "",
      domain: text(body.domain),
      mission: text(body.mission),
      instructions: text(body.instructions),
      triggers: list(body.triggers),
      skills: list(body.skills),
    });
    if (!outcome.ok) {
      return jsonResponse(req, { error: outcome.error }, 400);
    }
    return jsonResponse(req, { specialist: outcome.specialist });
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
    if (typeof body.domain === "string") patch.domain = body.domain;
    if (typeof body.mission === "string") patch.mission = body.mission;
    if (typeof body.instructions === "string") patch.instructions = body.instructions;
    // A specialist without trigger is never routed: an empty list, once filtered, is refused.
    if (Array.isArray(body.triggers)) {
      const triggers = body.triggers.filter((item): item is string => typeof item === "string");
      if (triggers.length === 0) return jsonResponse(req, { error: "At least one trigger is needed" }, 400);
      patch.triggers = triggers;
    }
    // A skill named here must be in the base, as on creation.
    if (Array.isArray(body.skills)) {
      patch.skills = body.skills.filter((item): item is string => typeof item === "string");
      const unknown = patch.skills.find((name) => !orchestrator.skillBase.find(name.trim()));
      if (unknown !== undefined) return jsonResponse(req, { error: `Unknown skill: ${unknown.trim()}` }, 400);
    }
    return jsonResponse(req, { specialist: orchestrator.db.updateSpecialist(id, patch) });
  }

  if (pathname === "/api/subagents" && method === "GET") {
    const subagents = orchestrator.db.listSubagents().map((item) => ({
      ...item,
      exported: orchestrator.exportedToolsOf(item),
    }));
    return jsonResponse(req, { subagents });
  }

  if (pathname === "/api/subagents" && method === "POST") {
    const body = await parseJsonBody(req);
    const result = typeof body.specialistId === "string"
      ? orchestrator.subagentFromSpecialist(body.specialistId)
      : orchestrator.createSubagentByHand(body);
    return result.ok
      ? jsonResponse(req, { subagent: result.subagent })
      : jsonResponse(req, { error: result.error }, 400);
  }

  if (pathname === "/api/subagents/import" && method === "POST") {
    const body = await parseJsonBody(req);
    if (typeof body.path !== "string") return jsonResponse(req, { error: "A file path is required" }, 400);
    const result = orchestrator.importSubagent(body.path);
    return result.ok
      ? jsonResponse(req, { subagent: result.subagent })
      : jsonResponse(req, { error: result.error }, result.error === "File not in the inventory" ? 404 : 400);
  }

  const subagentMatch = pathname.match(/^\/api\/subagents\/([^/]+)$/);
  if (subagentMatch && (method === "PATCH" || method === "DELETE")) {
    const id = decodeURIComponent(subagentMatch[1]!);
    if (!orchestrator.db.getSubagent(id)) return jsonResponse(req, { error: "Subagent not found" }, 404);
    const patch = method === "DELETE" ? { available: false } : await parseJsonBody(req);
    try {
      return jsonResponse(req, { subagent: orchestrator.updateSubagent(id, patch) });
    } catch (error) {
      return jsonResponse(req, { error: (error as Error).message }, 400);
    }
  }

  const subagentExportMatch = pathname.match(/^\/api\/subagents\/([^/]+)\/export(?:\/([^/]+))?$/);
  if (subagentExportMatch && (
    (method === "POST" && !subagentExportMatch[2]) || (method === "DELETE" && subagentExportMatch[2])
  )) {
    const tool = method === "POST" ? (await parseJsonBody(req)).tool : decodeURIComponent(subagentExportMatch[2]!);
    if (!isSubagentExportTool(tool)) return jsonResponse(req, { error: "Unknown export tool" }, 400);
    const id = decodeURIComponent(subagentExportMatch[1]!);
    try {
      const result = method === "POST"
        ? orchestrator.exportSubagent(id, tool)
        : orchestrator.removeSubagentExport(id, tool);
      return result
        ? jsonResponse(req, result)
        : jsonResponse(req, { error: "Subagent not found" }, 404);
    } catch {
      return jsonResponse(req, { error: "Could not update the agent definition file" }, 409);
    }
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
        conversationMessages: orchestrator.db.countAssistantMessages(),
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

  const skillPromoteMatch = pathname.match(/^\/api\/assistant\/skills\/([^/]+)\/promote$/);
  if (method === "POST" && skillPromoteMatch) {
    const result = orchestrator.promoteLearnedSkill(decodeURIComponent(skillPromoteMatch[1]!));
    return result.ok
      ? jsonResponse(req, { skill: result.skill, installed: result.saved })
      : jsonResponse(req, { error: result.error }, result.notFound ? 404 : 400);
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

  if (method === "DELETE" && pathname === "/api/assistant/messages") {
    return jsonResponse(req, { cleared: orchestrator.db.clearAssistantMessages() });
  }

  // Models catalog (presets + locally detected model names, never secrets)
  if (method === "GET" && pathname === "/api/models") {
    // The models of the built-in agent: the one its route runs on, and that alone. None when no
    // route is configured. The key stays behind: the route is read for the model name only.
    const settings = orchestrator.db.getSettings();
    const route = await assistant.chatModelRoute();
    const builtin = route ? [builtinModel(route, settings.thinnyModel)].filter(Boolean) : [];
    // The models each tool keeps in its own settings come from the adapters, through the
    // orchestrator. The server itself reads no file of a tool.
    return jsonResponse(
      req,
      buildModelsCatalog({
        assistantKeySaved: await secrets.saved(),
        builtinModels: builtin,
        agents: orchestrator.adaptersForCatalog(),
      }),
    );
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

  // D12: asks the batch in progress to stop at its next step.
  if (method === "POST" && pathname === "/api/computer-use/cancel") {
    return jsonResponse(req, { cancelled: orchestrator.computerUse.cancelRun() });
  }

  // D7: the readiness of the Mac, for the console and for the doctor.
  if (method === "GET" && pathname === "/api/readiness") {
    return jsonResponse(req, { report: await orchestrator.readiness.report() });
  }

  // D7: the shell alone knows the microphone, the recognition and the hotkey. It posts here at
  // its start, when it comes back to the front, after each voice request and every 60 s. The
  // event leaves only when the report changed, so the 60 s posts stay silent.
  if (method === "POST" && pathname === "/api/shell/readiness") {
    const body = await parseJsonBody(req);
    const flag = (value: unknown): boolean | null => (typeof value === "boolean" ? value : null);
    const before = orchestrator.readiness.published;
    await orchestrator.readiness.setShell({
      microphone: flag(body.microphone),
      speechRecognition: flag(body.speechRecognition),
      hotkey: flag(body.hotkey),
      wakeWord: flag(body.wakeWord),
      at: Date.now(),
    });
    const report = await orchestrator.readiness.report();
    if (orchestrator.readiness.published !== before) {
      orchestrator.emit({ type: "readiness.updated", payload: report });
    }
    return new Response(null, { status: 204, headers: corsHeaders(req) });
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

  // The test of the notifications of a native application: a message to the sockets of one paired
  // phone. From this Mac alone, like the rest of /api/remote.
  const remoteNotifyMatch = pathname.match(/^\/api\/remote\/devices\/([^/]+)\/notify$/);
  if (remoteNotifyMatch && method === "POST") {
    // A message that cannot be read is a refusal of the caller, not a fault of the daemon: the
    // parse alone throws, the rest of the route reads a body it understood.
    let body: Record<string, unknown>;
    try {
      body = await parseJsonBody(req);
    } catch {
      return jsonResponse(req, { error: "Invalid body" }, 400);
    }
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const text = typeof body.body === "string" ? body.body.trim() : "";
    if (title.length === 0 || title.length > NOTIFY_TITLE_MAX || text.length > NOTIFY_BODY_MAX) {
      return jsonResponse(req, { error: "The message needs a title of 80 characters at most and a body of 200 at most" }, 400);
    }
    const device = orchestrator.db.findRemoteDeviceById(remoteNotifyMatch[1]!);
    if (!device || device.revokedAt) return jsonResponse(req, { error: "Unknown device" }, 404);
    return jsonResponse(req, { sent: remote.notifyDevice(device.id, { title, body: text, at: new Date().toISOString() }) });
  }

  // The push messages. The key of VAPID goes to a paired phone or to the Mac. A phone keeps,
  // drops and reads its own subscriptions; the list, the removal and the test stay on the Mac:
  // the second ear refuses them to a phone before they reach here.
  if (pathname === "/api/push/public-key" && method === "GET") {
    const on = orchestrator.db.getSettings().pushNotificationsEnabled === true;
    let keys: VapidKeys | null = null;
    if (on) {
      try {
        keys = await push.ensureKeys(true);
      } catch {
        // The send answers the same word when the store refuses it: the console must not read a
        // dead store as "push is off".
        return jsonResponse(req, { error: "keys_unreadable" }, 503);
      }
    }
    return jsonResponse(req, { publicKey: keys?.publicKey ?? null });
  }

  if (pathname === "/api/push/subscribe" && (method === "POST" || method === "DELETE" || method === "GET")) {
    // Only the second ear writes the header of a device, with the id of the phone it
    // authenticated. A call from the Mac carries none: subscribing is a phone's business.
    const deviceId = req.headers.get(DEVICE_HEADER) ?? "";
    if (!deviceId) return jsonResponse(req, { error: "A subscription belongs to a paired phone" }, 403);
    const device = orchestrator.db.findRemoteDeviceById(deviceId);
    if (!device || device.revokedAt) return jsonResponse(req, { error: "Unknown device" }, 403);
    // A phone asks whether the daemon still holds a subscription for it: after the setting went
    // off and on on the Mac (or a removal from it), the browser of the phone may hold one the
    // daemon forgot, and the phone must be able to see that before it says "on".
    if (method === "GET") {
      const subscribed = orchestrator.db.listPushSubscriptionsOfDevice(deviceId).length > 0;
      return jsonResponse(req, { subscribed });
    }
    if (method === "POST") {
      if (orchestrator.db.getSettings().pushNotificationsEnabled !== true) {
        return jsonResponse(req, { error: "Push notifications are off" }, 409);
      }
      // The size is refused before the body is read, when the caller says it: a body of ten
      // megabytes is refused without being held.
      const declared = Number(req.headers.get("content-length") ?? "0");
      if (Number.isFinite(declared) && declared > PUSH_SUBSCRIBE_BODY_MAX) {
        return jsonResponse(req, { error: "Body too long" }, 400);
      }
      const raw = await req.text();
      if (raw.length > PUSH_SUBSCRIBE_BODY_MAX) return jsonResponse(req, { error: "Body too long" }, 400);
      let parsed: Record<string, unknown> = {};
      try {
        const body: unknown = JSON.parse(raw);
        if (body && typeof body === "object" && !Array.isArray(body)) parsed = body as Record<string, unknown>;
      } catch {
        return jsonResponse(req, { error: "Invalid body" }, 400);
      }
      const endpoint = typeof parsed.endpoint === "string" ? parsed.endpoint.trim() : "";
      if (endpoint.length === 0) return jsonResponse(req, { error: "The subscription carries no endpoint" }, 400);
      if (endpoint.length > PUSH_ENDPOINT_MAX) return jsonResponse(req, { error: "The endpoint is too long" }, 400);
      try {
        const url = new URL(endpoint);
        if (url.protocol !== "https:") {
          return jsonResponse(req, { error: "The endpoint of a subscription must use https:" }, 400);
        }
      } catch {
        return jsonResponse(req, { error: "The endpoint is not a valid URL" }, 400);
      }
      const keys = readSubscriptionKeys(parsed.keys);
      if (keys.error) return jsonResponse(req, { error: keys.error }, 400);
      const row = orchestrator.db.keepPushSubscription({
        deviceId,
        endpoint,
        p256dh: keys.p256dh!,
        auth: keys.auth!,
        createdAt: new Date().toISOString(),
      });
      return jsonResponse(req, { ok: true, id: row.id });
    }
    const removed = orchestrator.db.forgetPushSubscriptionsOfDevice(deviceId);
    return jsonResponse(req, { ok: true, removed });
  }

  if (pathname === "/api/push/subscriptions" && method === "GET") {
    return jsonResponse(req, { subscriptions: pushSubscriptionViews(orchestrator.db) });
  }
  const pushSubscriptionMatch = pathname.match(/^\/api\/push\/subscriptions\/([^/]+)$/);
  if (pushSubscriptionMatch && method === "DELETE") {
    const forgotten = orchestrator.db.forgetPushSubscription(decodeURIComponent(pushSubscriptionMatch[1]!));
    if (!forgotten) return jsonResponse(req, { error: "Unknown subscription" }, 404);
    return jsonResponse(req, { ok: true });
  }

  if (pathname === "/api/push/test" && method === "POST") {
    const body = await parseJsonBody(req);
    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (id.length === 0) return jsonResponse(req, { error: "The test needs the id of a subscription" }, 400);
    const row = orchestrator.db.listPushSubscriptions().find((sub) => sub.id === id);
    if (!row) return jsonResponse(req, { error: "Unknown subscription" }, 404);
    const payload: PushTestPayload = {
      type: "test",
      title: "ThinnyTT",
      state: "completed",
      at: new Date().toISOString(),
    };
    const sealed = pushPayloadBytes(payload);
    // The outcome carries the word and, when the send did not go, the reason (and the status the
    // service answered): the console can show what happened without reading the log.
    const outcome = await push.deliver(
      { id: row.id, endpoint: row.endpoint, p256dh: row.p256dh, auth: row.auth },
      sealed,
    );
    return jsonResponse(req, outcome);
  }

  // Settings
  if (method === "GET" && pathname === "/api/settings") {
    return jsonResponse(req, { settings: orchestrator.db.getSettings() });
  }

  if (method === "PATCH" && pathname === "/api/settings") {
    const body = (await parseJsonBody(req)) as Partial<ThinnySettings>;
    // One validation for every setting: an unknown key, a value of the wrong kind, and the two
    // enums that answer by name are refused here, with the name of the first setting refused.
    const refusal = settingsPatchRefusal(body);
    if (refusal) {
      return jsonResponse(req, { error: refusal }, 400);
    }
    if (typeof body.assistantBaseUrl === "string" && body.assistantBaseUrl.trim().length > 0) {
      try {
        validateOutboundLlmUrl(body.assistantBaseUrl);
      } catch (err) {
        return jsonResponse(
          req,
          { error: err instanceof Error ? err.message : "Invalid base URL" },
          400,
        );
      }
    }
    const ttsProblem = validateTtsSettingsPatch(body);
    if (ttsProblem) {
      return jsonResponse(req, { error: ttsProblem }, 400);
    }
    const prev = orchestrator.db.getSettings();
    // The two files of the certificate go together, or neither: TLS is served with both, or the
    // ear stays plain. The rule is about the pair the patch produces, not about one value, so it
    // lives here with the validators of the route, after settingsPatchRefusal, which reads the
    // patch alone and knows nothing of the settings already stored.
    const certAfter = typeof body.remoteAccessTlsCert === "string" ? body.remoteAccessTlsCert.trim() : prev.remoteAccessTlsCert;
    const keyAfter = typeof body.remoteAccessTlsKey === "string" ? body.remoteAccessTlsKey.trim() : prev.remoteAccessTlsKey;
    if ((certAfter.length > 0) !== (keyAfter.length > 0)) {
      return jsonResponse(req, { error: "Both files of the certificate are needed, or neither" }, 400);
    }
    const updated = orchestrator.updateSettings(body);
    // The links of the skills follow their switch at once: written into every project, or removed from all.
    if (body.projectSkillsInFolder !== undefined) {
      orchestrator.writeBaseStoreLink();
      orchestrator.reconcileAllProjectSkillLinks();
    }
    // A path, a folder or a switch of ArtCraft is read at once by what the assistant is lent.
    if (Object.keys(body).some((key) => key.startsWith("artcraft"))) connectors.refreshCraft();
    // Push off forgets every subscription at once: nothing is sent and nothing is kept while it
    // is off, and the phones learn it when they ask again.
    if (body.pushNotificationsEnabled === false) {
      orchestrator.db.forgetAllPushSubscriptions();
    }
    if (body.voiceMode !== undefined || body.ttsVoice !== undefined) {
      void tts.prewarm();
    }
    // The second ear follows its four settings at once.
    if (
      body.remoteAccessEnabled !== undefined ||
      body.remoteAccessPort !== undefined ||
      body.remoteAccessTlsCert !== undefined ||
      body.remoteAccessTlsKey !== undefined
    ) {
      await remote.sync(updated);
    }
    let agents = orchestrator.getSnapshot().agents;
    if (
      (body.acpCommand !== undefined && body.acpCommand !== prev.acpCommand) ||
      body.agentBinaries !== undefined ||
      // A change of the route of the assistant turns the built-in agent on or off: read it again.
      body.assistantProvider !== undefined ||
      body.assistantModel !== undefined ||
      body.assistantBaseUrl !== undefined ||
      body.byokEnabled !== undefined
    ) {
      agents = await orchestrator.listAgents(true);
    }
    return jsonResponse(req, { settings: updated, agents });
  }

  const ttsResponse = await handleTtsRoute(
    {
      engine: tts,
      voices: tts.voices as TtsVoiceStore,
      currentVoice: () => orchestrator.db.getSettings().ttsVoice,
      currentLanguage: () => (orchestrator.db.getSettings().language === "en" ? "en" : "fr"),
      setCurrentVoice: (voice) => void orchestrator.updateSettings({ ttsVoice: voice }),
      json: (body, status) => jsonResponse(req, body, status),
      parseJson: (request) => parseJsonBody(request),
      audio: (bytes, status = 200) =>
        new Response(bytes as Uint8Array<ArrayBuffer>, { status, headers: { "Content-Type": "audio/wav", ...corsHeaders(req) } }),
    },
    req,
    method,
    pathname,
  );
  if (ttsResponse) return ttsResponse;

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
