import type { CommandInput, CommandRecord, HookFireRecord, HookInput, HookRecord } from "@thinnytt/shared";
import type { GoalLimits, SessionGoalInput } from "@thinnytt/shared";
import type { InstalledExtension, MarketplaceInstallInput, MarketplaceItemInput, MarketplacePlugin, MarketplaceRecord, MarketplaceSkillResult } from "@thinnytt/shared";
import type { MarketplaceReading } from "./marketplace";
import type { SubagentDefinition, SubagentDraft, SubagentPatch, SubagentExportTool, SubagentExportResult, SubagentRemovalResult } from "@thinnytt/shared";
import { CONSOLE_QUERY } from "@thinnytt/shared";
import type {
  ActionStatus,
  AgentAvailability,
  AgentMatrixEntry,
  AgentTier,
  AgentType,
  AgentsPayload,
  ApprovalRequest,
  AssistantFact,
  AssistantMemoryPayload,
  AssistantRule,
  ComputerUseActionRequest,
  ComputerUseActionResult,
  ComputerUseStatus,
  CraftAppStatus,
  CraftStatus,
  DaemonSnapshot,
  DetectProjectsResponse,
  AssistantActionResult,
  AssistantMessage,
  AssistantMission,
  KnowledgePart,
  LanguageCode,
  LearnedSkill,
  MemoryArea,
  MemoryStage,
  ModelsCatalogPayload,
  ByokCustomProvider,
  ByokProvidersPayload,
  ByokKeyTestResult,
  OrderPreview,
  PendingProposal,
  ProjectAction,
  ProjectActionsView,
  ProjectBranches,
  ProjectChangelog,
  ProjectContextFile,
  ProjectInspection,
  ProjectListenings,
  ProjectJournal,
  ProjectLink,
  ProjectRecord,
  ProjectReportResult,
  ProjectReportView,
  ProjectServersView,
  ProjectSkillConfigureAnswer,
  ProjectSkillFolderReading,
  ProjectSkillScope,
  ProjectSkillUsage,
  PushDeliveryResult,
  PushSubscriptionView,
  ReadinessCheckId,
  ReadinessReport,
  RemoteAccessPayload,
  ResolvedLanguage,
  RoutinePageModel,
  RoutineProposal,
  RoutineRunDetail,
  RuleCategory,
  ScheduleIdea,
  ScheduleRecord,
  ScheduleRun,
  ScheduleTarget,
  ScheduleTiming,
  SearchResult,
  ServerEvent,
  SessionGoal,
  SessionMessage,
  SessionRecord,
  SessionUsageSummary,
  SubagentSummary,
  SkillSummary,
  VoiceLatencyReport,
  BaseSkill,
  SkillSourceInfo,
  StageModels,
  SpecialistAgent,
  SpecialistsOverview,
  TtsDesignedVoice,
  TtsStatus,
  ThinnySettings,
  UsageReport,
  WorkStage,
  VaultEntry,
  HarnessInventory,
  HarnessFile,
} from "@thinnytt/shared";
import { resolveUiLang, tr, type TKey } from "./i18n";
// tts-client imports this file as well: the cycle is safe, every binding is read at run time.
import { stopEngineReply, stopPreviewInBrowser } from "./tts-client";

const TOKEN_STORAGE_KEY = "thinnytt_auth_token";
/** The token of a paired phone. It lives in the local storage: a session of the browser ends when the app is closed. */
const DEVICE_STORAGE_KEY = "thinnytt_device_token";
/** How the token of a paired phone starts: the console then knows it speaks to the second ear of the daemon. */
export const DEVICE_TOKEN_PREFIX = "tdv_";

let backToPairing = false;

/** A phone the daemon no longer knows goes back to the page that links phones, once. */
function returnToPairingPage(): void {
  if (backToPairing || window.location.pathname === "/pair") return;
  backToPairing = true;
  forgetPairedPhone();
  window.location.replace("/pair");
}

export function initSessionTokenFromUrl(): string {
  if (typeof window !== "undefined") {
    const injected = (window as unknown as { __THINNY_AUTH_TOKEN__?: string }).__THINNY_AUTH_TOKEN__;
    if (typeof injected === "string" && injected.trim().length > 0) {
      return injected.trim();
    }
  }
  const params = new URLSearchParams(window.location.search);
  const queryToken = params.get("token");
  if (queryToken && queryToken.trim().length > 0) {
    try {
      window.sessionStorage.setItem(TOKEN_STORAGE_KEY, queryToken.trim());
    } catch {
      // Ignore storage restrictions
    }
    // Strip token from browser URL bar / history immediately
    try {
      params.delete("token");
      const nextSearch = params.toString();
      const cleanUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
      window.history.replaceState(null, "", cleanUrl);
    } catch {
      // Ignore history restrictions
    }
    return queryToken.trim();
  }
  try {
    const session = window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
    if (session) return session;
  } catch {
    // A storage refused: the phone may be known all the same.
  }
  try {
    return window.localStorage.getItem(DEVICE_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function getStoredToken(): string {
  return initSessionTokenFromUrl();
}

export function setStoredToken(token: string): void {
  try {
    if (token.trim()) {
      window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token.trim());
    } else {
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage restrictions
  }
}

/** True when the console speaks to the daemon as a paired phone, not as the app of this Mac. */
export function isPairedPhone(): boolean {
  return getStoredToken().startsWith(DEVICE_TOKEN_PREFIX);
}

/** Forgets the phone this browser was. The daemon no longer knows it: it will have to link again. */
export function forgetPairedPhone(): void {
  try {
    window.localStorage.removeItem(DEVICE_STORAGE_KEY);
  } catch {
    // Ignore storage restrictions
  }
}

/** What the address of the console names at its start: a session, a project, or the page of a task. Null when unnamed. */
export interface ConsoleAddress {
  session: string | null;
  project: string | null;
  report: string | null;
}

export function getInitialSessionIdFromUrl(): string | null {
  return readConsoleAddress().session;
}

/**
 * What the address of the console names when it opens, the way the shell of the Mac writes it for
 * a link of the app: the page of a session, the page of a project, or the page of a task on the
 * report tab of its session. Each is null when the address names something else.
 */
export function readConsoleAddress(search: string = window.location.search): ConsoleAddress {
  const params = new URLSearchParams(search);
  const named = (key: string): string | null => {
    const value = params.get(key)?.trim() ?? "";
    return value.length > 0 ? value : null;
  };
  return {
    session: named(CONSOLE_QUERY.session),
    project: named(CONSOLE_QUERY.project),
    report: named(CONSOLE_QUERY.report),
  };
}

/**
 * Hands an http(s) link to the default browser instead of navigating the console away.
 * Inside the native shell the request goes through the ThinnyTT bridge; in a plain browser
 * it opens a new tab. Anything that is not http(s) is refused.
 */
export function openExternalUrl(url: string): boolean {
  if (!/^https?:\/\//i.test(url)) return false;
  const bridge = (window as unknown as {
    webkit?: { messageHandlers?: { thinnyNative?: { postMessage: (msg: unknown) => void } } };
  }).webkit?.messageHandlers?.thinnyNative;
  if (bridge) {
    bridge.postMessage({ action: "openExternal", url });
    return true;
  }
  window.open(url, "_blank", "noopener,noreferrer");
  return true;
}

/**
 * Opens the page of System Settings that fixes one check of readiness. Inside the native shell
 * the request goes through the bridge (the shell maps the id of the check to its page); in a
 * plain browser nothing opens and the answer is false. Never a URL of System Settings here:
 * the console builds none, and `openExternalUrl` stays http(s) alone.
 */
export function openSystemSettingsPage(check: ReadinessCheckId): boolean {
  const bridge = (window as unknown as {
    webkit?: { messageHandlers?: { thinnyNative?: { postMessage: (msg: unknown) => void } } };
  }).webkit?.messageHandlers?.thinnyNative;
  if (!bridge) return false;
  bridge.postMessage({ action: "openSettingsPage", check });
  return true;
}

/** Copies text with the clipboard API, falling back to a hidden textarea where it is unavailable. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(area);
      return ok;
    } catch {
      return false;
    }
  }
}

function getApiBase(): string {
  if (window.location.protocol === "file:") {
    return "http://127.0.0.1:47321";
  }
  return "";
}

function getWsUrl(token: string): string {
  if (window.location.protocol === "file:") {
    const q = token ? `?token=${encodeURIComponent(token)}` : "";
    return `ws://127.0.0.1:47321/ws${q}`;
  }
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const q = token ? `?token=${encodeURIComponent(token)}` : "";
  return `${proto}//${window.location.host}/ws${q}`;
}

/**
 * Absolute URL of a daemon API route. `path` must be a root-relative `/api/` route and the
 * result must stay on the daemon's own origin, so no argument can send a request elsewhere.
 */
export function resolveApiUrl(path: string, base: string = getApiBase() || window.location.origin): string {
  if (!path.startsWith("/api/") || /[\s\\]/.test(path)) {
    throw new Error("API paths must be root-relative routes under /api/");
  }
  const baseOrigin = new URL(base);
  if (baseOrigin.protocol !== "http:" && baseOrigin.protocol !== "https:") {
    throw new Error("The daemon origin must be http or https");
  }
  const url = new URL(path, baseOrigin.origin);
  if (url.origin !== baseOrigin.origin || !url.pathname.startsWith("/api/")) {
    throw new Error("API requests must stay on the daemon API routes");
  }
  return url.toString();
}

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers);
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(resolveApiUrl(path), {
    ...init,
    headers,
  });

  if (!response.ok) {
    // A phone the daemon no longer knows (revoked, or linked again) is sent back to the page that
    // links phones, instead of reading errors on every line.
    if (response.status === 401 && token.startsWith(DEVICE_TOKEN_PREFIX)) returnToPairingPage();
    let message = `HTTP ${response.status}`;
    let code: string | undefined;
    try {
      const errBody = (await response.json()) as { error?: string; message?: string; code?: unknown };
      if (errBody.error) message = errBody.error;
      else if (errBody.message) message = errBody.message;
      if (typeof errBody.code === "string") code = errBody.code;
    } catch {
      // Fall back to status code
    }
    const failure = new Error(message) as Error & { status?: number; code?: string };
    failure.status = response.status;
    // The code the daemon gave, when it gave one: the tab Voix says its refusals in its own words by it.
    if (code) failure.code = code;
    throw failure;
  }

  if (response.status === 204) {
    return {} as T;
  }
  return (await response.json()) as T;
}

async function requestText(path: string, init: RequestInit = {}): Promise<string> {
  const token = getStoredToken();
  const headers = new Headers(init.headers);
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const response = await fetch(resolveApiUrl(path), {
    ...init,
    headers,
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.text();
}

export interface UiSession extends SessionRecord {
  progressText?: string | null;
  lastActivityAt?: string | null;
}

export interface UiDaemonSnapshot extends Omit<DaemonSnapshot, "sessions"> {
  sessions: UiSession[];
}

export interface ResumeMissionOptions {
  skipFailedStep?: boolean;
  retryPrompt?: string;
}

export interface CreateProjectInput {
  name: string;
  path: string;
  defaultAgent: AgentType;
}

export interface SessionListFilters {
  activeOnly?: boolean;
  archived?: boolean;
  projectId?: string;
  agentType?: AgentType;
  /** A subagent sits in the answer only when the query asks for it: "show" alone changes the default. */
  subagents?: "hide" | "show";
}

export interface CreateSessionInput {
  projectId?: string | null;
  cwd?: string;
  agentType: AgentType;
  model?: string;
  title?: string;
  prompt?: string;
  useWorktree?: boolean;
}

export interface SessionDetailResponse {
  session: UiSession;
  messages: SessionMessage[];
  diff: string;
  gitBranch: string | null;
  gitStatus: string;
  goal: SessionGoal | null;
  usage: SessionUsageSummary;
  /** The subagents this session launched, as the daemon answers them: the oldest first. */
  subagents?: SubagentSummary[];
  /** The session this one is a subagent of, when the daemon knows it. Null for a main session. */
  parent?: { id: string; title: string } | null;
}

/** A command the daemon runs itself, without a model turn. */
export interface SessionCommandDescriptor {
  name: string;
  usage: string;
  description: string;
}

export type CustomCommandDescriptor = CommandRecord & { custom: true; usage: string };
export type ComposerCommand = SessionCommandDescriptor | CustomCommandDescriptor;

export interface SessionCommandResult {
  handled: boolean;
  ok?: boolean;
  name?: string;
  text?: string;
}

export interface SpillResponse {
  id: string;
  content: string;
  bytes: number;
  createdAt: string;
}

/** The skills bundled with ThinnyTT: the sources they come from, with what their skills need. */
export interface SkillBaseResponse {
  sources: SkillSourceInfo[];
  skills: BaseSkill[];
}

/** A session after skills of the base were pinned on it or released. */
export interface PinnedSkillsResponse {
  session: UiSession;
  skills: BaseSkill[];
}

export interface CreateScheduleInput {
  title?: string;
  prompt: string;
  agentType: AgentType;
  projectId?: string | null;
  cwd?: string | null;
  timing: ScheduleTiming;
  goal?: SessionGoalInput | null;
  target?: ScheduleTarget;
  onlyWhenChanged?: boolean;
}

export interface AssistantReplyResponse {
  replyText: string;
  speechText: string;
  language: ResolvedLanguage;
  actions: AssistantActionResult[];
  missionId?: string | null;
  message?: AssistantMessage;
}

export interface TelegramStatusPayload {
  tokenSaved: boolean;
  tokenFromEnv: boolean;
  connected: boolean;
  bot: { id: number; name: string } | null;
  polling: boolean;
  recaps: boolean;
  chats: number[];
  unknown: Array<{ id: number; name: string; at: string }>;
  lastError: string | null;
}

export interface OutlookDevicePromptPayload {
  userCode: string;
  verificationUri: string;
  message: string;
  expiresAt: string;
}

export interface OutlookStatusPayload {
  clientIdSaved: boolean;
  clientIdFromEnv: boolean;
  connected: boolean;
  signingIn: boolean;
  devicePrompt: OutlookDevicePromptPayload | null;
  lastError: string | null;
}

/** A service that opens with a key: its state, and where its key comes from. */
export interface KeyServiceStatusPayload {
  name: string;
  configured: boolean;
  connected: boolean;
  lastError: string | null;
  keySaved: boolean;
  keyFromEnv: boolean;
  envVar?: string;
  viewer?: { name: string; email: string } | null;
  botName?: string | null;
  baseUrl?: string | null;
  urlSaved?: boolean;
  urlFromEnv?: boolean;
  savedUrl?: string;
  accounts?: ComposioAccountPayload[];
}

export interface ComposioAccountPayload {
  id: string;
  toolkit: string;
  status: string;
  createdAt: string | null;
}

/** An account the OpenConnector runtime holds: its service, and the name that selects it. */
export interface OpenConnectorAccountPayload {
  id: string;
  service: string;
  alias: string | null;
  status: string;
  displayName: string;
  authType: string;
  isDefault: boolean;
}

/** A service of the OpenConnector catalog, as a search of the settings lists it. */
export interface OpenConnectorServicePayload {
  service: string;
  displayName: string;
  categories: string[];
  authTypes: string[];
}

/** A service of the OpenConnector catalog, as the list of the settings shows it. */
export interface OpenConnectorCatalogServicePayload extends OpenConnectorServicePayload {
  /** An http or https address, or null. */
  homepageUrl: string | null;
  /** Empty when neither the list nor the runtime says. */
  scenario: string;
  /** Actions counted in the list carried in the app; null for a service only the runtime lists. */
  actionCount: number | null;
  reads: number;
  writes: number;
  destructive: number;
  /** False when the runtime answered for the list and did not name this service. */
  inRuntime: boolean;
  /** True when the owner added this service from the settings. */
  added: boolean;
}

/** What the list of the settings asks: a search, a way of connecting, a field, and a page. */
export interface OpenConnectorCatalogQuery {
  q: string;
  way: string;
  scenario: string;
  offset: number;
  limit: number;
}

/** A page of the services of OpenConnector: the list carried in the app, with the list of the runtime over it once it answers. */
export interface OpenConnectorCatalogPayload {
  source: "bundled" | "runtime";
  version: string;
  generatedAt: string;
  /** The licence of the list carried in the app, and of the names it holds: shown with them. */
  notice: string;
  /** Every service of the list, whatever the search and the filters. */
  all: number;
  /** The services that answer the search and the filters, before the page is cut. */
  total: number;
  offset: number;
  limit: number;
  scenarios: string[];
  services: OpenConnectorCatalogServicePayload[];
  /** For each service of the page reached through its actions, up to three titles that answered. */
  actionMatches: Record<string, string[]>;
}

/** The accounts here are those of the OpenConnector runtime, not those of Composio: the key is replaced. */
export interface OpenConnectorStatusPayload extends Omit<KeyServiceStatusPayload, "accounts"> {
  /**
   * The origin the connector talks to, as it was written and held: the hosted gateway, or the one
   * that was saved. Kept when the runtime cannot be reached, null when none could be held.
   */
  origin: string | null;
  serviceCount: number | null;
  originSaved: boolean;
  originFromEnv: boolean;
  savedOrigin: string;
  /** An administrator token is in place: a runtime the owner hosts asks for it to manage accounts. */
  adminKeySaved: boolean;
  adminKeyFromEnv: boolean;
  mutatingAllowed: boolean;
  /** The services the owner added from the settings, by their id and in the order they were added. */
  added: string[];
  /** Null when the accounts could not be read, or no token is in place. */
  accounts: OpenConnectorAccountPayload[] | null;
  accountError: string | null;
}

/** What the OpenConnector runtime answers when a sign-in is started. */
export interface OpenConnectorSignInPayload {
  authorizationUrl: string;
  connectionRequestId: string;
  expiresAt: string | null;
}

/** Where a request of sign-in stands on the side of the runtime: initiated, connected, failed or expired. */
export interface OpenConnectorConnectionRequestPayload {
  status: string;
  service: string;
  appId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface WhatsAppStatusPayload extends KeyServiceStatusPayload {
  phoneNumberId: string;
  recipient: string;
  recaps: boolean;
  phoneNumberIdFromEnv: boolean;
}

export interface IsolatedBrowserStatusPayload {
  available: boolean;
  runner: "chrome" | "docker";
  binaryPath: string | null;
  running: boolean;
  currentUrl: string | null;
  lastError: string | null;
  enabled: boolean;
}

export type NudgeRunPayload =
  | { kind: "announced"; checked: number }
  | { kind: "quiet"; checked: number }
  | { kind: "skipped"; reason: string };

/** Everything the settings of the outside services show, in one answer of the daemon. */
export interface ServicesStatusPayload {
  linear: KeyServiceStatusPayload;
  notion: KeyServiceStatusPayload;
  n8n: KeyServiceStatusPayload;
  composio: KeyServiceStatusPayload;
  openconnector: OpenConnectorStatusPayload;
  whatsapp: WhatsAppStatusPayload;
  browser: IsolatedBrowserStatusPayload;
  nudges: { enabled: boolean; lastRun: NudgeRunPayload | null };
  tools: string[];
}

export interface VaultFillingPayload {
  entryId: string;
  field: "secret" | "username";
  until: string;
}

export interface VaultFillReportPayload {
  ok: boolean;
  entryId: string;
  field: "secret" | "username";
  at: string;
  error?: string;
}

export interface VaultStatePayload {
  entries: VaultEntry[];
  filling: VaultFillingPayload | null;
  lastFill: VaultFillReportPayload | null;
}

/** The services whose key is saved on a row of the tab Services. The administrator token of a hosted runtime has its own. */
export type ServiceKeyName = "linear" | "notion" | "n8n" | "composio" | "openconnector" | "openconnector-admin" | "whatsapp";

/** What an import of the memory put back on the projects of this machine, and what it left out. */
export interface MemoryImportProjects {
  restored: { id: string; name: string; added: number }[];
  unknown: { name: string; path: string | null; notes: number }[];
}

/** What POST /api/tts/design answers: an attempt not kept yet, and how it went. */
export interface TtsDesignResult {
  draft: string;
  seed: number;
  durationMs: number;
  elapsedMs: number;
}

/** What one test send answered, as the daemon said it: the word, and the reason when it did not go. */
export interface PushTestOutcome {
  result: PushDeliveryResult;
  reason?: string;
  status?: number;
}

export const api = {
  marketplaceSearch(q: string) {
    return requestJson<{ results: MarketplaceSkillResult[] }>(`/api/marketplace/search?q=${encodeURIComponent(q)}`);
  },
  listMarketplaces() {
    return requestJson<{ marketplaces: MarketplaceRecord[] }>("/api/marketplace/marketplaces");
  },
  addMarketplace(source: string) {
    return requestJson<{ marketplace: MarketplaceRecord }>("/api/marketplace/marketplaces", {
      method: "POST", body: JSON.stringify({ source }),
    });
  },
  removeMarketplace(id: string) {
    return requestJson<{ marketplaces: MarketplaceRecord[] }>(`/api/marketplace/marketplaces/${encodeURIComponent(id)}`, { method: "DELETE" });
  },
  refreshMarketplace(id: string) {
    return requestJson<{ marketplace: MarketplaceRecord }>(`/api/marketplace/marketplaces/${encodeURIComponent(id)}/refresh`, { method: "POST" });
  },
  marketplacePlugins(id: string) {
    return requestJson<{ plugins: MarketplacePlugin[] }>(`/api/marketplace/marketplaces/${encodeURIComponent(id)}/plugins`);
  },
  readMarketplace(input: MarketplaceItemInput) {
    return requestJson<MarketplaceReading>("/api/marketplace/read", { method: "POST", body: JSON.stringify(input) });
  },
  installMarketplace(input: MarketplaceInstallInput) {
    return requestJson<{ installed: InstalledExtension }>("/api/marketplace/install", { method: "POST", body: JSON.stringify(input) });
  },
  listInstalled() {
    return requestJson<{ installed: InstalledExtension[] }>("/api/marketplace/installed");
  },
  updateInstalled(id: string) {
    return requestJson<{ installed: InstalledExtension }>(`/api/marketplace/installed/${encodeURIComponent(id)}/update`, { method: "POST" });
  },
  removeInstalled(id: string) {
    return requestJson<{ installed: InstalledExtension }>(`/api/marketplace/installed/${encodeURIComponent(id)}`, { method: "DELETE" });
  },
  setPluginInSessions(id: string, loadInSessions: boolean) {
    return requestJson<{ installed: InstalledExtension }>(`/api/marketplace/installed/${encodeURIComponent(id)}`, {
      method: "PATCH", body: JSON.stringify({ loadInSessions }),
    });
  },
  addToClaudeCode(id: string) {
    return requestJson<{ installed: InstalledExtension }>(`/api/marketplace/installed/${encodeURIComponent(id)}/claude`, { method: "POST" });
  },

  async getState(): Promise<UiDaemonSnapshot> {
    return requestJson<UiDaemonSnapshot>("/api/state");
  },

  async listProjects(): Promise<ProjectRecord[]> {
    const res = await requestJson<ProjectRecord[] | { projects: ProjectRecord[] }>("/api/projects");
    return Array.isArray(res) ? res : res.projects ?? [];
  },

  async createProject(input: CreateProjectInput): Promise<ProjectRecord> {
    const res = await requestJson<ProjectRecord | { project: ProjectRecord }>("/api/projects", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return "project" in res ? res.project : res;
  },

  async deleteProject(id: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(`/api/projects/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  /** Shows the folder of a project in the Finder. Refused (410) with nothing shown when its folder is gone. */
  async revealProject(id: string): Promise<{ path: string; existed: boolean }> {
    return requestJson<{ path: string; existed: boolean }>(`/api/projects/${encodeURIComponent(id)}/reveal`, {
      method: "POST",
    });
  },

  /** The projects a folder holds, read by what each of its folders holds; each says whether ThinnyTT knows it. */
  async detectProjects(path: string): Promise<DetectProjectsResponse> {
    return requestJson<DetectProjectsResponse>("/api/projects/detect", {
      method: "POST",
      body: JSON.stringify({ path }),
    });
  },

  /** Adds folders as projects, one after the other. A folder that could not be added is said, the others stand. */
  async addProjects(paths: readonly string[]): Promise<{ added: ProjectRecord[]; failed: Array<{ path: string; error: string }> }> {
    return requestJson<{ added: ProjectRecord[]; failed: Array<{ path: string; error: string }> }>(
      "/api/projects/batch",
      { method: "POST", body: JSON.stringify({ paths }) },
    );
  },

  /** Sets what a project works with in the skill base: whole sources, and single skills. Nothing chosen: the whole base. */
  async setProjectSkills(id: string, skills: ProjectSkillScope): Promise<{ project: ProjectRecord }> {
    return requestJson<{ project: ProjectRecord }>(`/api/projects/${encodeURIComponent(id)}/skills`, {
      method: "PATCH",
      body: JSON.stringify({ skills }),
    });
  },

  /** What one project made of the skills: offered with its orders, opened by its agents. */
  async getProjectSkillUsage(id: string): Promise<{ usage: ProjectSkillUsage }> {
    return requestJson<{ usage: ProjectSkillUsage }>(`/api/projects/${encodeURIComponent(id)}/skills/usage`);
  },

  /** What the folder of a project says it works with, and the skills of its scope it holds as links. */
  async getProjectSkillFolder(id: string): Promise<ProjectSkillFolderReading> {
    return requestJson<ProjectSkillFolderReading>(`/api/projects/${encodeURIComponent(id)}/skills/folder`);
  },

  /**
   * Reads the folder of a project again and sets what it works with. Asked by the owner, it goes
   * over a scope set by hand; the notes and the skills set aside stay, and the links follow.
   */
  async configureProjectSkills(id: string): Promise<ProjectSkillConfigureAnswer> {
    return requestJson<ProjectSkillConfigureAnswer>(`/api/projects/${encodeURIComponent(id)}/skills/configure`, { method: "POST" });
  },

  /** The text of a skill: from the base by its name, from the folder of the project by a listed path. */
  async readProjectSkill(
    id: string,
    query: { name?: string; path?: string },
  ): Promise<{ skill: { name: string; source: string | null; path: string; content: string } }> {
    const qs = query.name ? `name=${encodeURIComponent(query.name)}` : `path=${encodeURIComponent(query.path ?? "")}`;
    return requestJson(`/api/projects/${encodeURIComponent(id)}/skills/content?${qs}`);
  },

  /** What is kept about one project, apart from the other projects and from the user. */
  async getProjectMemory(id: string): Promise<{ facts: AssistantFact[] }> {
    return requestJson<{ facts: AssistantFact[] }>(`/api/projects/${encodeURIComponent(id)}/memory`);
  },

  /** What was done, what runs and what waits in one project: its sessions, scheduled tasks, missions and commits. */
  async getProjectJournal(id: string): Promise<{ journal: ProjectJournal }> {
    return requestJson<{ journal: ProjectJournal }>(`/api/projects/${encodeURIComponent(id)}/journal`);
  },

  /** The inspection of one project: its summary, its sessions, its skills and its report. */
  async getProjectInspection(id: string): Promise<{ inspection: ProjectInspection }> {
    return requestJson<{ inspection: ProjectInspection }>(`/api/projects/${encodeURIComponent(id)}/inspect`);
  },

  /** The architecture report of one project, written again at docs/architecture/REPORT.md. */
  async regenerateProjectReport(id: string): Promise<{ report: ProjectReportResult }> {
    return requestJson<{ report: ProjectReportResult }>(`/api/projects/${encodeURIComponent(id)}/report`, {
      method: "POST",
    });
  },

  /** The report of one project as the console draws it: built from its folder now. */
  async getProjectReport(id: string): Promise<{ report: ProjectReportView }> {
    return requestJson<{ report: ProjectReportView }>(`/api/projects/${encodeURIComponent(id)}/report`);
  },

  /** What listens from the folder of a project, what ThinnyTT could launch there, and what it launched. */
  async getProjectServers(id: string): Promise<{ view: ProjectServersView }> {
    return requestJson<{ view: ProjectServersView }>(`/api/projects/${encodeURIComponent(id)}/servers`);
  },

  /** Launches the server of a project: the one ThinnyTT proposes, or the script named by its name. */
  async launchProjectServer(id: string, script?: string): Promise<{ view: ProjectServersView }> {
    return requestJson<{ view: ProjectServersView }>(`/api/projects/${encodeURIComponent(id)}/servers`, {
      method: "POST",
      body: JSON.stringify({ script: script ?? null }),
    });
  },

  /** Stops the server ThinnyTT launched for a project. */
  async stopProjectServer(id: string): Promise<{ view: ProjectServersView }> {
    return requestJson<{ view: ProjectServersView }>(`/api/projects/${encodeURIComponent(id)}/servers`, { method: "DELETE" });
  },

  /** The commits of the branch of one project, as a changelog. */
  async getProjectChangelog(id: string): Promise<{ changelog: ProjectChangelog }> {
    return requestJson<{ changelog: ProjectChangelog }>(`/api/projects/${encodeURIComponent(id)}/changelog`);
  },

  /** The branches of one project, the reference of production, and what may be done. */
  async getProjectBranches(id: string): Promise<{ branches: ProjectBranches }> {
    return requestJson<{ branches: ProjectBranches }>(`/api/projects/${encodeURIComponent(id)}/branches`);
  },

  async createProjectBranch(id: string, input: { name: string; from?: string }): Promise<{ branches: ProjectBranches }> {
    return requestJson<{ branches: ProjectBranches }>(`/api/projects/${encodeURIComponent(id)}/branches`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  async switchProjectBranch(id: string, name: string): Promise<{ branches: ProjectBranches }> {
    return requestJson<{ branches: ProjectBranches }>(`/api/projects/${encodeURIComponent(id)}/branches/switch`, {
      method: "POST",
      body: JSON.stringify({ name }),
    });
  },

  async pushProjectBranch(id: string, name: string): Promise<{ branches: ProjectBranches }> {
    return requestJson<{ branches: ProjectBranches }>(`/api/projects/${encodeURIComponent(id)}/branches/push`, {
      method: "POST",
      body: JSON.stringify({ name }),
    });
  },

  async deleteProjectBranch(id: string, name: string): Promise<{ branches: ProjectBranches }> {
    return requestJson<{ branches: ProjectBranches }>(`/api/projects/${encodeURIComponent(id)}/branches/${encodeURIComponent(name)}`, {
      method: "DELETE",
    });
  },

  async fetchProjectBranches(id: string): Promise<{ branches: ProjectBranches }> {
    return requestJson<{ branches: ProjectBranches }>(`/api/projects/${encodeURIComponent(id)}/branches/fetch`, {
      method: "POST",
    });
  },

  /** Changes what the owner sets on a project itself. */
  async updateProject(
    id: string,
    patch: {
      productionBranch?: string | null;
      instructions?: string;
      stageModels?: StageModels;
      businessLogic?: string;
      dataSchema?: string;
      links?: readonly ProjectLink[];
    },
  ): Promise<{ project: ProjectRecord }> {
    return requestJson<{ project: ProjectRecord }>(`/api/projects/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  /** What listens from the folder of every project, read by the daemon in one round for the list of the projects. */
  async getProjectListenings(): Promise<{ listenings: ProjectListenings }> {
    return requestJson<{ listenings: ProjectListenings }>("/api/projects/servers");
  },

  /** A draft of what a project does, or of its schema, written by the assistant from the folder. Read alone: nothing is kept until the owner saves it. */
  async draftProjectKnowledge(id: string, part: KnowledgePart, lang: string): Promise<{ text: string }> {
    return requestJson<{ text: string }>(`/api/projects/${encodeURIComponent(id)}/knowledge-draft`, {
      method: "POST",
      body: JSON.stringify({ part, lang }),
    });
  },

  /** An order as the agent will read it on the project: computed by the daemon, never sent. */
  async previewOrder(id: string, input: { order: string; sessionId?: string; agentType?: string }): Promise<OrderPreview> {
    return requestJson<OrderPreview>(`/api/projects/${encodeURIComponent(id)}/preview-order`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  /** The context files of the folder of a project. */
  async getProjectContextFiles(id: string): Promise<{ files: ProjectContextFile[] }> {
    return requestJson<{ files: ProjectContextFile[] }>(`/api/projects/${encodeURIComponent(id)}/context-files`);
  },

  /** The text of one context file of a project. */
  async readProjectContextFile(id: string, name: string): Promise<{ file: { name: string; content: string } }> {
    return requestJson(`/api/projects/${encodeURIComponent(id)}/context-files/${encodeURIComponent(name)}`);
  },

  /** The actions of one project, each aligned on its session by the daemon. */
  async getProjectActions(id: string): Promise<ProjectActionsView> {
    return requestJson<ProjectActionsView>(`/api/projects/${encodeURIComponent(id)}/actions`);
  },

  async createProjectAction(
    id: string,
    input: { title: string; details?: string; stage?: WorkStage | null; branch?: string | null },
  ): Promise<{ action: ProjectAction }> {
    return requestJson<{ action: ProjectAction }>(`/api/projects/${encodeURIComponent(id)}/actions`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  async updateAction(
    actionId: string,
    patch: { title?: string; details?: string; stage?: WorkStage | null; branch?: string | null },
  ): Promise<{ action: ProjectAction }> {
    return requestJson<{ action: ProjectAction }>(`/api/actions/${encodeURIComponent(actionId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  /** Moves a card: its column, and its place in it (`null`: the end). Answers the actions as they are now. */
  async moveAction(actionId: string, status: ActionStatus, position: number | null): Promise<ProjectActionsView> {
    return requestJson<ProjectActionsView>(`/api/actions/${encodeURIComponent(actionId)}/move`, {
      method: "POST",
      body: JSON.stringify({ status, position }),
    });
  },

  /** Launches an action: its session is reused or opened, and its order is sent. */
  async launchAction(actionId: string): Promise<{ action: ProjectAction; session: SessionRecord }> {
    return requestJson<{ action: ProjectAction; session: SessionRecord }>(`/api/actions/${encodeURIComponent(actionId)}/launch`, {
      method: "POST",
    });
  },

  async deleteAction(actionId: string): Promise<{ ok: true }> {
    return requestJson<{ ok: true }>(`/api/actions/${encodeURIComponent(actionId)}`, { method: "DELETE" });
  },

  async addProjectFact(id: string, text: string): Promise<{ fact: AssistantFact }> {
    return requestJson<{ fact: AssistantFact }>(`/api/projects/${encodeURIComponent(id)}/memory`, {
      method: "POST",
      body: JSON.stringify({ text }),
    });
  },

  async deleteProjectFact(id: string, factId: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(`/api/projects/${encodeURIComponent(id)}/memory/${encodeURIComponent(factId)}`, {
      method: "DELETE",
    });
  },

  async clearProjectMemory(id: string): Promise<{ cleared: number }> {
    return requestJson<{ cleared: number }>(`/api/projects/${encodeURIComponent(id)}/memory`, {
      method: "DELETE",
    });
  },

  async listSessions(filters?: SessionListFilters): Promise<UiSession[]> {
    const params = new URLSearchParams();
    if (filters?.activeOnly !== undefined) params.set("activeOnly", String(filters.activeOnly));
    if (filters?.archived !== undefined) params.set("archived", String(filters.archived));
    if (filters?.projectId) params.set("projectId", filters.projectId);
    if (filters?.agentType) params.set("agentType", filters.agentType);
    if (filters?.subagents) params.set("subagents", filters.subagents);
    const qs = params.toString();
    const res = await requestJson<UiSession[] | { sessions: UiSession[] }>(
      `/api/sessions${qs ? `?${qs}` : ""}`
    );
    return Array.isArray(res) ? res : res.sessions ?? [];
  },

  async createSession(input: CreateSessionInput): Promise<UiSession> {
    const body: Record<string, unknown> = {
      agentType: input.agentType,
      useWorktree: Boolean(input.useWorktree),
    };
    if (input.projectId) body.projectId = input.projectId;
    if (input.cwd) body.cwd = input.cwd;
    if (input.model && input.model.trim()) body.model = input.model.trim();
    if (input.title) body.title = input.title;
    if (input.prompt) {
      body.prompt = input.prompt;
      body.initialPrompt = input.prompt;
    }
    const res = await requestJson<UiSession | { session: UiSession }>("/api/sessions", {
      method: "POST",
      body: JSON.stringify(body),
    });
    return "session" in res ? res.session : res;
  },

  async getSessionDetail(id: string): Promise<SessionDetailResponse> {
    const raw = await requestJson<{
      session: UiSession;
      messages?: SessionMessage[];
      diff?: string;
      gitDiff?: string;
      git?: { diff?: string; branch?: string | null; status?: string };
      gitBranch?: string | null;
      gitStatus?: string | { branch?: string | null; summary?: string } | null;
      goal?: SessionGoal | null;
      usage?: SessionUsageSummary;
      subagents?: SubagentSummary[];
      parent?: { id: string; title: string } | null;
    }>(`/api/sessions/${encodeURIComponent(id)}`);

    // The daemon sends the git state as an object (branch, dirty files, a summary).
    const gitState = raw.gitStatus && typeof raw.gitStatus === "object" ? raw.gitStatus : null;
    return {
      session: raw.session,
      messages: raw.messages ?? [],
      diff: raw.diff ?? raw.gitDiff ?? raw.git?.diff ?? "",
      gitBranch: raw.gitBranch ?? raw.git?.branch ?? gitState?.branch ?? null,
      gitStatus:
        (typeof raw.gitStatus === "string" ? raw.gitStatus : "") ||
        gitState?.summary ||
        raw.git?.status ||
        "",
      goal: raw.goal ?? null,
      usage:
        raw.usage ?? {
          turns: 0,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          costUsd: null,
          last: null,
        },
      subagents: raw.subagents ?? [],
      parent: raw.parent ?? null,
    };
  },

  /** The whole output of a tool call whose card only shows its beginning. */
  async getSessionSpill(id: string, spillId: string): Promise<SpillResponse> {
    return requestJson<SpillResponse>(
      `/api/sessions/${encodeURIComponent(id)}/spills/${encodeURIComponent(spillId)}`
    );
  },

  // Session objective: the session keeps working on it, round after round, until it is reached.

  async setSessionGoal(
    id: string,
    input: SessionGoalInput
  ): Promise<{ goal: SessionGoal }> {
    return requestJson<{ goal: SessionGoal }>(`/api/sessions/${encodeURIComponent(id)}/goal`, {
      method: "PUT",
      body: JSON.stringify(input),
    });
  },

  async pauseSessionGoal(id: string): Promise<{ goal: SessionGoal }> {
    return requestJson<{ goal: SessionGoal }>(`/api/sessions/${encodeURIComponent(id)}/goal/pause`, {
      method: "POST",
    });
  },

  async resumeSessionGoal(id: string, limits?: GoalLimits): Promise<{ goal: SessionGoal }> {
    return requestJson<{ goal: SessionGoal }>(`/api/sessions/${encodeURIComponent(id)}/goal/resume`, {
      method: "POST",
      body: JSON.stringify(limits ?? {}),
    });
  },

  async completeSessionGoal(id: string): Promise<{ goal: SessionGoal }> {
    return requestJson<{ goal: SessionGoal }>(`/api/sessions/${encodeURIComponent(id)}/goal/complete`, {
      method: "POST",
    });
  },

  async clearSessionGoal(id: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>(`/api/sessions/${encodeURIComponent(id)}/goal`, {
      method: "DELETE",
    });
  },

  // Slash commands of the composer

  async listCommands(): Promise<ComposerCommand[]> {
    const res = await requestJson<{ commands: ComposerCommand[] }>("/api/commands");
    return res.commands ?? [];
  },
  listHooks() {
    return requestJson<{ hooks: HookRecord[] }>("/api/hooks");
  },
  getHook(id: string) {
    return requestJson<{ hook: HookRecord; fires: HookFireRecord[] }>(`/api/hooks/${encodeURIComponent(id)}`);
  },
  createHook(input: HookInput) {
    return requestJson<{ hook: HookRecord }>("/api/hooks", { method: "POST", body: JSON.stringify(input) });
  },
  updateHook(id: string, patch: Partial<HookInput>) {
    return requestJson<{ hook: HookRecord }>(`/api/hooks/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) });
  },
  deleteHook(id: string) {
    return requestJson<{ hook: HookRecord }>(`/api/hooks/${encodeURIComponent(id)}`, { method: "DELETE" });
  },
  createCommand(input: CommandInput) {
    return requestJson<{ command: CommandRecord }>("/api/commands", { method: "POST", body: JSON.stringify(input) });
  },
  updateCommand(id: string, patch: Partial<CommandInput>) {
    return requestJson<{ command: CommandRecord }>(`/api/commands/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) });
  },
  deleteCommand(id: string) {
    return requestJson<{ command: CommandRecord }>(`/api/commands/${encodeURIComponent(id)}`, { method: "DELETE" });
  },
  importCommand(path: string) {
    return requestJson<{ command: CommandRecord }>("/api/commands/import", { method: "POST", body: JSON.stringify({ path }) });
  },


  /** Runs a command. `handled` is false when the text is not one of them: it is then an order for the agent. */
  async runSessionCommand(id: string, text: string, skipSkills?: string[]): Promise<SessionCommandResult> {
    return requestJson<SessionCommandResult>(`/api/sessions/${encodeURIComponent(id)}/commands`, {
      method: "POST",
      body: JSON.stringify({ text, skipSkills }),
    });
  },

  /** Sessions whose transcript, title or summary contains the words of the query. */
  async searchSessions(query: string): Promise<SearchResult[]> {
    const params = new URLSearchParams({ q: query });
    const res = await requestJson<{ results: SearchResult[] }>(`/api/search?${params.toString()}`);
    return res.results ?? [];
  },

  // Scheduled tasks

  async listSchedules(): Promise<ScheduleRecord[]> {
    const res = await requestJson<{ schedules: ScheduleRecord[] }>("/api/schedules");
    return res.schedules ?? [];
  },

  async createSchedule(input: CreateScheduleInput): Promise<ScheduleRecord> {
    const res = await requestJson<{ schedule: ScheduleRecord }>("/api/schedules", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return res.schedule;
  },

  async updateSchedule(
    id: string,
    patch: Partial<Omit<CreateScheduleInput, "prompt" | "agentType" | "timing">> & {
      prompt?: string;
      agentType?: AgentType;
      timing?: ScheduleTiming;
      enabled?: boolean;
    }
  ): Promise<ScheduleRecord> {
    const res = await requestJson<{ schedule: ScheduleRecord }>(
      `/api/schedules/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify(patch) }
    );
    return res.schedule;
  },

  async deleteSchedule(id: string): Promise<void> {
    await requestJson(`/api/schedules/${encodeURIComponent(id)}`, { method: "DELETE" });
  },

  /** Starts a run now, without moving the planned occurrence. */
  async runSchedule(id: string): Promise<ScheduleRun> {
    const res = await requestJson<{ run: ScheduleRun }>(
      `/api/schedules/${encodeURIComponent(id)}/run`,
      { method: "POST" }
    );
    return res.run;
  },

  async listScheduleRuns(id: string): Promise<ScheduleRun[]> {
    const res = await requestJson<{ runs: ScheduleRun[] }>(
      `/api/schedules/${encodeURIComponent(id)}/runs`
    );
    return res.runs ?? [];
  },

  /** The page of a scheduled task: the model its file is written from. */
  async schedulePage(id: string): Promise<RoutinePageModel> {
    const res = await requestJson<{ page: RoutinePageModel }>(
      `/api/schedules/${encodeURIComponent(id)}/page`
    );
    return res.page;
  },

  /** The page of one run of a task, as the daemon keeps it for its own file. */
  async scheduleRunPage(id: string, runId: string): Promise<RoutineRunDetail> {
    const res = await requestJson<{ run: RoutineRunDetail }>(
      `/api/schedules/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}`
    );
    return res.run;
  },

  /** Validates or refuses an improvement proposed for a task. Validated, its change applies and its session starts. */
  async decideScheduleProposal(
    id: string,
    proposalId: string,
    decision: "accept" | "refuse"
  ): Promise<RoutineProposal> {
    const res = await requestJson<{ proposal: RoutineProposal }>(
      `/api/schedules/${encodeURIComponent(id)}/proposals/${encodeURIComponent(proposalId)}`,
      { method: "POST", body: JSON.stringify({ decision }) }
    );
    return res.proposal;
  },

  /** Asks the agent of a run that wrote no page for the page of that run. */
  async askScheduleRunPage(id: string, runId: string): Promise<void> {
    await requestJson(`/api/schedules/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}/wake`, {
      method: "POST",
    });
  },

  /** Shows the file of the page of a task: selected in the Finder, or opened as the system opens it. */
  async showSchedulePage(id: string, where: "finder" | "browser"): Promise<void> {
    await requestJson(`/api/schedules/${encodeURIComponent(id)}/page/${where === "browser" ? "open" : "reveal"}`, {
      method: "POST",
    });
  },

  /** Skills available in a folder (its own, then the user's). Without a folder: the user's only. */
  async listSkills(cwd?: string | null): Promise<{ cwd: string | null; skills: SkillSummary[] }> {
    const params = new URLSearchParams();
    if (cwd) params.set("cwd", cwd);
    const qs = params.toString();
    return requestJson<{ cwd: string | null; skills: SkillSummary[] }>(
      `/api/skills${qs ? `?${qs}` : ""}`
    );
  },

  /** The skill base bundled with ThinnyTT, whole or reduced to what a search matches. */
  getSkillBase(query?: string): Promise<SkillBaseResponse> {
    const text = query?.trim() ?? "";
    return requestJson<SkillBaseResponse>(`/api/skills/base${text ? `?q=${encodeURIComponent(text)}` : ""}`);
  },

  /**
   * What Claude Code, ZCode, Hermes, the shared folder, a project and ThinnyTT itself declare:
   * skills, subagents, hooks, commands, plugins and MCP servers. With the id of a project, its
   * own items are in the answer too.
   */
  getHarness(projectId?: string | null): Promise<{ inventory: HarnessInventory }> {
    const qs = projectId ? `?project=${encodeURIComponent(projectId)}` : "";
    return requestJson<{ inventory: HarnessInventory }>(`/api/harness${qs}`);
  },

  /** Reads the inventory again now, for the account or for one project. */
  refreshHarness(projectId?: string | null): Promise<{ inventory: HarnessInventory }> {
    const qs = projectId ? `?project=${encodeURIComponent(projectId)}` : "";
    return requestJson<{ inventory: HarnessInventory }>(`/api/harness/refresh${qs}`, { method: "POST" });
  },

  /** One file of the inventory, allowed by its path alone: any other path is refused. */
  readHarnessFile(path: string): Promise<{ file: HarnessFile }> {
    return requestJson<{ file: HarnessFile }>(`/api/harness/file?path=${encodeURIComponent(path)}`);
  },

  /**
   * The skills of the base an order will be briefed with. With the id of a project, the single skills
   * of that project come first, and the automatic choice looks only in what the project works with.
   */
  async matchSkills(order: string, projectId?: string | null): Promise<BaseSkill[]> {
    const project = projectId ? `&project=${encodeURIComponent(projectId)}` : "";
    const res = await requestJson<{ skills: BaseSkill[] }>(
      `/api/skills/match?q=${encodeURIComponent(order)}${project}`
    );
    return res.skills ?? [];
  },

  /** Pins or unpins skills of the base on a session. Unknown names are refused by the daemon. */
  pinSessionSkills(
    sessionId: string,
    change: { pin?: string[]; unpin?: string[] }
  ): Promise<PinnedSkillsResponse> {
    return requestJson<PinnedSkillsResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/skills`,
      { method: "PATCH", body: JSON.stringify(change) }
    );
  },

  /** Sends an order. `skipSkills` sets skills of the base aside for this order only. */
  async sendSessionMessage(
    id: string,
    text: string,
    options: { skipSkills?: string[] } = {}
  ): Promise<{ ok?: boolean; session?: UiSession }> {
    return requestJson<{ ok?: boolean; session?: UiSession }>(
      `/api/sessions/${encodeURIComponent(id)}/messages`,
      {
        method: "POST",
        body: JSON.stringify({ text, content: text, skipSkills: options.skipSkills ?? [] }),
      }
    );
  },

  async retrySession(id: string, prompt?: string): Promise<{ session: UiSession }> {
    const body: { prompt?: string } = {};
    if (prompt !== undefined && prompt.trim().length > 0) {
      body.prompt = prompt.trim();
    }
    const res = await requestJson<UiSession | { session: UiSession }>(
      `/api/sessions/${encodeURIComponent(id)}/retry`,
      {
        method: "POST",
        body: JSON.stringify(body),
      }
    );
    return "session" in res ? res : { session: res };
  },

  async cancelSession(id: string): Promise<{ ok?: boolean }> {
    return requestJson<{ ok?: boolean }>(`/api/sessions/${encodeURIComponent(id)}/cancel`, {
      method: "POST",
    });
  },

  async closeSession(id: string): Promise<UiSession | { session?: UiSession; ok?: boolean }> {
    return requestJson<UiSession | { session?: UiSession; ok?: boolean }>(
      `/api/sessions/${encodeURIComponent(id)}/close`,
      { method: "POST" }
    );
  },

  async reopenSession(id: string): Promise<UiSession | { session?: UiSession; ok?: boolean }> {
    return requestJson<UiSession | { session?: UiSession; ok?: boolean }>(
      `/api/sessions/${encodeURIComponent(id)}/reopen`,
      { method: "POST" }
    );
  },

  async archiveSession(id: string): Promise<UiSession | { session?: UiSession; ok?: boolean }> {
    return requestJson<UiSession | { session?: UiSession; ok?: boolean }>(
      `/api/sessions/${encodeURIComponent(id)}/archive`,
      { method: "POST" }
    );
  },

  /**
   * Deletes a session of ThinnyTT and what it holds. The agent that ran it is not touched. Refused
   * while a turn of the session runs: the failure then carries `code: "session_running"`.
   */
  async deleteSession(id: string): Promise<{ ok: boolean; id: string }> {
    return requestJson<{ ok: boolean; id: string }>(
      `/api/sessions/${encodeURIComponent(id)}`,
      { method: "DELETE" }
    );
  },

  /** Shows a file linked in a session transcript in Finder (daemon checks it sits inside the session folder). */
  async revealSessionPath(
    id: string,
    path: string
  ): Promise<{ path: string; existed: boolean }> {
    return requestJson<{ path: string; existed: boolean }>(
      `/api/sessions/${encodeURIComponent(id)}/reveal`,
      { method: "POST", body: JSON.stringify({ path }) }
    );
  },

  async discoverSessions(): Promise<{ discovered?: number; count?: number; sessions?: UiSession[] }> {
    return requestJson<{ discovered?: number; count?: number; sessions?: UiSession[] }>(
      "/api/sessions/discover",
      {
        method: "POST",
      }
    );
  },

  async resolveApproval(
    id: string,
    decision: "allow" | "deny",
    note?: string
  ): Promise<ApprovalRequest | { approval?: ApprovalRequest; ok?: boolean }> {
    return requestJson<ApprovalRequest | { approval?: ApprovalRequest; ok?: boolean }>(
      `/api/approvals/${encodeURIComponent(id)}/resolve`,
      {
        method: "POST",
        body: JSON.stringify({ decision, note }),
      }
    );
  },

  async sendAssistantMessage(input: {
    text: string;
    language?: LanguageCode;
    source: "voice" | "text";
    autonomous?: boolean;
  }): Promise<AssistantReplyResponse> {
    return requestJson<AssistantReplyResponse>("/api/assistant/message", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  async listMissions(): Promise<AssistantMission[]> {
    const res = await requestJson<AssistantMission[] | { missions: AssistantMission[] }>(
      "/api/assistant/missions"
    );
    return Array.isArray(res) ? res : res.missions ?? [];
  },

  async stopMission(id: string): Promise<AssistantMission | { mission?: AssistantMission; ok?: boolean }> {
    return requestJson<AssistantMission | { mission?: AssistantMission; ok?: boolean }>(
      `/api/assistant/missions/${encodeURIComponent(id)}/stop`,
      { method: "POST" }
    );
  },

  async resumeMission(
    id: string,
    opts?: ResumeMissionOptions
  ): Promise<{ mission: AssistantMission }> {
    const res = await requestJson<AssistantMission | { mission: AssistantMission }>(
      `/api/assistant/missions/${encodeURIComponent(id)}/resume`,
      {
        method: "POST",
        body: JSON.stringify(opts ?? {}),
      }
    );
    return "mission" in res ? res : { mission: res };
  },

  async getSettings(): Promise<ThinnySettings> {
    const res = await requestJson<ThinnySettings | { settings: ThinnySettings }>("/api/settings");
    return "settings" in res ? res.settings : res;
  },

  async updateSettings(
    patch: Partial<ThinnySettings>
  ): Promise<{ settings: ThinnySettings; agents?: AgentAvailability[] }> {
    const res = await requestJson<
      ThinnySettings | { settings: ThinnySettings; agents?: AgentAvailability[] }
    >("/api/settings", {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    return "settings" in res ? res : { settings: res };
  },

  async getTtsStatus(): Promise<TtsStatus> {
    // The route answers { status }: the state of the engine under one key.
    return (await requestJson<{ status: TtsStatus }>("/api/tts")).status;
  },
  async installTtsEngine(): Promise<void> {
    await requestJson("/api/tts/install", { method: "POST" });
  },
  async cancelTtsInstall(): Promise<void> {
    await requestJson("/api/tts/install", { method: "DELETE" });
  },
  async designTtsVoice(description: string, language: ResolvedLanguage): Promise<TtsDesignResult> {
    return requestJson<TtsDesignResult>("/api/tts/design", {
      method: "POST",
      body: JSON.stringify({ description, language }),
    });
  },
  async keepTtsVoice(name: string, draft: string): Promise<TtsDesignedVoice> {
    const kept = await requestJson<{ voice: TtsDesignedVoice }>("/api/tts/voices", {
      method: "POST",
      body: JSON.stringify({ name, draft }),
    });
    return kept.voice;
  },
  async deleteTtsVoice(id: string): Promise<TtsDesignedVoice[]> {
    const forgotten = await requestJson<{ voices: TtsDesignedVoice[] }>(`/api/tts/voices/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    return forgotten.voices;
  },

  /** The second ear of the daemon: whether phones are accepted, its addresses, the phones linked. */
  async getRemoteAccess(): Promise<RemoteAccessPayload> {
    const res = await requestJson<RemoteAccessPayload | { remote: RemoteAccessPayload }>("/api/remote");
    return "remote" in res ? res.remote : res;
  },

  /** Asks for six digits to enter on a phone: two minutes, one use. */
  async askPairingCode(): Promise<RemoteAccessPayload> {
    const res = await requestJson<RemoteAccessPayload | { remote: RemoteAccessPayload }>("/api/remote", {
      method: "POST",
    });
    return "remote" in res ? res.remote : res;
  },

  /** Cuts a phone: its token opens nothing from then on. */
  async revokeRemoteDevice(id: string): Promise<RemoteAccessPayload> {
    const res = await requestJson<RemoteAccessPayload | { remote: RemoteAccessPayload }>(
      `/api/remote/devices/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
    return "remote" in res ? res.remote : res;
  },

  /** Sends a message to the sockets of one paired phone: the test of its notifications. */
  async notifyRemoteDevice(id: string, title: string, body: string): Promise<{ sent: number }> {
    return requestJson<{ sent: number }>(`/api/remote/devices/${encodeURIComponent(id)}/notify`, {
      method: "POST",
      body: JSON.stringify({ title, body }),
    });
  },

  /** The push subscriptions the daemon keeps, without the keys of the browsers. */
  async listPushSubscriptions(): Promise<PushSubscriptionView[]> {
    const res = await requestJson<{ subscriptions?: PushSubscriptionView[] }>("/api/push/subscriptions");
    return res.subscriptions ?? [];
  },

  /** Removes one subscription from the daemon. The phone is not told: it learns it at its next send. */
  async forgetPushSubscription(id: string): Promise<void> {
    await requestJson(`/api/push/subscriptions/${encodeURIComponent(id)}`, { method: "DELETE" });
  },

  /** Sends a test message to one subscription, and answers what the push service said. */
  async testPushSubscription(id: string): Promise<PushTestOutcome> {
    return requestJson<PushTestOutcome>("/api/push/test", {
      method: "POST",
      body: JSON.stringify({ id }),
    });
  },

  async getModelsCatalog(): Promise<ModelsCatalogPayload> {
    return requestJson<ModelsCatalogPayload>("/api/models");
  },

  /**
   * The matrix of the capabilities, one entry by agent: what the daemon found of it, and what its
   * adapter declares it does in ThinnyTT.
   */
  async getAgents(): Promise<AgentMatrixEntry[]> {
    const payload = (await requestJson<AgentsPayload>("/api/agents")) as AgentsPayload;
    return payload.agents;
  },

  /** The specialists the daemon wrote for the lines of work met so far, and what each tool starts with. With a project, also who its sessions invited, and how much each worked. */
  listSubagents(): Promise<{ subagents: SubagentDefinition[] }> {
    return requestJson("/api/subagents");
  },
  createSubagent(input: SubagentDraft | { specialistId: string }): Promise<{ subagent: SubagentDefinition }> {
    return requestJson("/api/subagents", { method: "POST", body: JSON.stringify(input) });
  },
  updateSubagent(id: string, patch: SubagentPatch): Promise<{ subagent: SubagentDefinition }> {
    return requestJson(`/api/subagents/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) });
  },
  importSubagent(path: string): Promise<{ subagent: SubagentDefinition }> {
    return requestJson("/api/subagents/import", { method: "POST", body: JSON.stringify({ path }) });
  },
  exportSubagent(id: string, tool: SubagentExportTool): Promise<SubagentExportResult> {
    return requestJson(`/api/subagents/${encodeURIComponent(id)}/export`, { method: "POST", body: JSON.stringify({ tool }) });
  },
  removeSubagentExport(id: string, tool: SubagentExportTool): Promise<SubagentRemovalResult> {
    return requestJson(`/api/subagents/${encodeURIComponent(id)}/export/${tool}`, { method: "DELETE" });
  },

  async getSpecialists(projectId?: string): Promise<SpecialistsOverview> {
    return requestJson<SpecialistsOverview>(`/api/specialists${projectId ? `?project=${encodeURIComponent(projectId)}` : ""}`);
  },

  /** Writes a specialist by hand: it starts on standby. */
  async createSpecialist(input: {
    name: string;
    domain?: string;
    mission?: string;
    instructions?: string;
    triggers?: string[];
    skills?: string[];
  }): Promise<{ specialist: SpecialistAgent }> {
    return requestJson<{ specialist: SpecialistAgent }>("/api/specialists", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  /** Changes a specialist by hand: its tier, its model, its name, what it is. `retired` forgets it, or wakes it. */
  async updateSpecialist(
    id: string,
    patch: {
      tier?: AgentTier;
      model?: string;
      name?: string;
      retired?: boolean;
      domain?: string;
      mission?: string;
      instructions?: string;
      triggers?: string[];
      skills?: string[];
    },
  ): Promise<{ specialist: SpecialistAgent }> {
    return requestJson<{ specialist: SpecialistAgent }>(`/api/specialists/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  /** Forgets a specialist: no later order goes to it, until one is written again for its line of work. */
  async retireSpecialist(id: string): Promise<{ specialist: SpecialistAgent }> {
    return requestJson<{ specialist: SpecialistAgent }>(`/api/specialists/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  /** The key goes to the Keychain of the Mac, through the daemon. It is sent and never returned. */
  async saveAssistantKey(value: string): Promise<{ saved: boolean }> {
    return requestJson<{ saved: boolean }>("/api/assistant-key", {
      method: "PUT",
      body: JSON.stringify({ value }),
    });
  },

  async clearAssistantKey(): Promise<{ saved: boolean }> {
    return requestJson<{ saved: boolean }>("/api/assistant-key", { method: "DELETE" });
  },

  /** The keys BYOK: one per provider. Each is sent once and never returned by the daemon. */
  async getByokProviders(): Promise<ByokProvidersPayload> {
    return requestJson<ByokProvidersPayload>("/api/byok/providers");
  },

  async saveByokKey(providerId: string, value: string): Promise<{ saved: boolean }> {
    return requestJson<{ saved: boolean }>(`/api/byok/keys/${encodeURIComponent(providerId)}`, {
      method: "PUT",
      body: JSON.stringify({ value }),
    });
  },

  async clearByokKey(providerId: string): Promise<{ saved: boolean }> {
    return requestJson<{ saved: boolean }>(`/api/byok/keys/${encodeURIComponent(providerId)}`, {
      method: "DELETE",
    });
  },

  /** Asks the provider itself whether the key answers: the one typed, or the saved one. */
  async testByokKey(
    providerId: string,
    value?: string,
    model?: string
  ): Promise<ByokKeyTestResult> {
    return requestJson<ByokKeyTestResult>(`/api/byok/keys/${encodeURIComponent(providerId)}/test`, {
      method: "POST",
      body: JSON.stringify({ ...(value ? { value } : {}), ...(model ? { model } : {}) }),
    });
  },

  /**
   * The providers the owner adds by hand. A key typed with one goes to the daemon once, with its
   * provider, and is never returned. The routes are `/api/byok/custom` in the daemon.
   */
  async addByokCustomProvider(input: {
    name: string;
    baseUrl: string;
    models?: string[];
    apiKey?: string;
  }): Promise<{ provider: ByokCustomProvider }> {
    return requestJson<{ provider: ByokCustomProvider }>("/api/byok/custom", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  /** Corrects a provider: a field left out keeps its value, and a blank key keeps the saved one. */
  async updateByokCustomProvider(
    providerId: string,
    patch: { name?: string; baseUrl?: string; models?: string[]; apiKey?: string },
  ): Promise<{ provider: ByokCustomProvider }> {
    return requestJson<{ provider: ByokCustomProvider }>(`/api/byok/custom/${encodeURIComponent(providerId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  /** Erases a provider with its key; a lane that named it comes back to auto. */
  async deleteByokCustomProvider(providerId: string): Promise<{ removed: boolean }> {
    return requestJson<{ removed: boolean }>(`/api/byok/custom/${encodeURIComponent(providerId)}`, {
      method: "DELETE",
    });
  },

  /**
   * Reads the models an address serves (`GET /models` of the endpoint). With `providerId`, the
   * address is the one of that provider and its saved key may serve; with `baseUrl`, an address
   * being written, the key typed (`value`) goes there alone. Nothing is kept: the sheet writes its
   * models with the provider.
   */
  async readByokCustomModels(input: {
    providerId?: string;
    baseUrl?: string;
    value?: string;
  }): Promise<{ ok: boolean; models?: string[]; error?: string }> {
    const path = input.providerId
      ? `/api/byok/custom/${encodeURIComponent(input.providerId)}/models`
      : "/api/byok/custom/models";
    return requestJson<{ ok: boolean; models?: string[]; error?: string }>(path, {
      method: "POST",
      body: JSON.stringify({ ...(input.baseUrl ? { baseUrl: input.baseUrl } : {}), ...(input.value ? { value: input.value } : {}) }),
    });
  },

  /** What the assistant keeps: the facts about the user and the conversation it recalls. */
  async getAssistantMemory(): Promise<AssistantMemoryPayload> {
    return requestJson<AssistantMemoryPayload>("/api/assistant/memory");
  },

  /** Keeps a fact written by hand. The daemon refuses one that carries a key or an order. */
  async addAssistantFact(text: string): Promise<{ fact: AssistantFact }> {
    return requestJson<{ fact: AssistantFact }>("/api/assistant/memory", {
      method: "POST",
      body: JSON.stringify({ text }),
    });
  },

  async deleteAssistantFact(id: string): Promise<void> {
    await requestJson<{ ok: boolean }>(`/api/assistant/memory/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  async clearAssistantFacts(): Promise<{ cleared: number }> {
    return requestJson<{ cleared: number }>("/api/assistant/memory", { method: "DELETE" });
  },

  async forgetAssistantConversation(): Promise<{ cleared: number }> {
    return requestJson<{ cleared: number }>("/api/assistant/messages", { method: "DELETE" });
  },

  async getComputerUseStatus(): Promise<ComputerUseStatus> {
    const res = await requestJson<{ status: ComputerUseStatus }>("/api/computer-use/status");
    return res.status;
  },

  async requestComputerUsePermissions(): Promise<ComputerUseStatus> {
    const res = await requestJson<{ status: ComputerUseStatus }>("/api/computer-use/permissions", {
      method: "POST",
    });
    return res.status;
  },

  async runComputerUseAction(req: ComputerUseActionRequest): Promise<ComputerUseActionResult> {
    return requestJson<ComputerUseActionResult>("/api/computer-use/action", {
      method: "POST",
      body: JSON.stringify(req),
    });
  },

  async runComputerUseBatch(req: {
    steps: ComputerUseActionRequest[];
    stopOnError?: boolean;
    defaultDelayMs?: number;
  }): Promise<{ ok: boolean; completed: number; total: number; durationMs: number; results: ComputerUseActionResult[] }> {
    return requestJson("/api/computer-use/batch", {
      method: "POST",
      body: JSON.stringify(req),
    });
  },

  /** Asks the daemon to stop the batch of Computer Use that runs: it stops at its next step. */
  async cancelComputerUse(): Promise<{ cancelled: boolean }> {
    return requestJson<{ cancelled: boolean }>("/api/computer-use/cancel", {
      method: "POST",
    });
  },

  async clearComputerUseSteps(): Promise<void> {
    await requestJson("/api/computer-use/steps", { method: "DELETE" });
  },

  async getTelegramStatus(): Promise<TelegramStatusPayload> {
    return requestJson<TelegramStatusPayload>("/api/connectors/telegram");
  },

  async saveTelegramToken(value: string): Promise<{ saved: boolean }> {
    return requestJson<{ saved: boolean }>("/api/connectors/telegram/token", {
      method: "PUT",
      body: JSON.stringify({ value }),
    });
  },

  async clearTelegramToken(): Promise<{ saved: boolean }> {
    return requestJson<{ saved: boolean }>("/api/connectors/telegram/token", { method: "DELETE" });
  },

  async allowTelegramChat(chatId: number): Promise<{ chats: number[] }> {
    return requestJson<{ chats: number[] }>("/api/connectors/telegram/chats", {
      method: "POST",
      body: JSON.stringify({ chatId }),
    });
  },

  async removeTelegramChat(chatId: number): Promise<{ chats: number[] }> {
    return requestJson<{ chats: number[] }>("/api/connectors/telegram/chats", {
      method: "DELETE",
      body: JSON.stringify({ chatId }),
    });
  },

  async getOutlookStatus(): Promise<OutlookStatusPayload> {
    return requestJson<OutlookStatusPayload>("/api/connectors/outlook");
  },

  async saveOutlookClientId(value: string): Promise<{ saved: boolean }> {
    return requestJson<{ saved: boolean }>("/api/connectors/outlook/client", {
      method: "PUT",
      body: JSON.stringify({ value }),
    });
  },

  async clearOutlookClientId(): Promise<{ saved: boolean }> {
    return requestJson<{ saved: boolean }>("/api/connectors/outlook/client", { method: "DELETE" });
  },

  async startOutlookSignIn(): Promise<{ devicePrompt: OutlookDevicePromptPayload }> {
    return requestJson<{ devicePrompt: OutlookDevicePromptPayload }>("/api/connectors/outlook/signin", {
      method: "POST",
    });
  },

  async disconnectOutlook(): Promise<{ connected: boolean }> {
    return requestJson<{ connected: boolean }>("/api/connectors/outlook", { method: "DELETE" });
  },

  /** The outside services in one answer: Linear, Notion, n8n, Composio, WhatsApp, the isolated browser, the preparation. */
  async getServicesStatus(): Promise<ServicesStatusPayload> {
    return requestJson<ServicesStatusPayload>("/api/connectors/services");
  },

  /** A key goes to the Keychain of the Mac, through the daemon. It is sent and never returned. */
  async saveServiceKey(name: ServiceKeyName, value: string): Promise<{ saved: boolean }> {
    return requestJson<{ saved: boolean }>(`/api/connectors/${name}/${name === "composio" ? "key" : "token"}`, {
      method: "PUT",
      body: JSON.stringify({ value }),
    });
  },

  async clearServiceKey(name: ServiceKeyName): Promise<{ saved: boolean }> {
    return requestJson<{ saved: boolean }>(`/api/connectors/${name}/${name === "composio" ? "key" : "token"}`, {
      method: "DELETE",
    });
  },

  /** The n8n instance of the owner: n8n Cloud only from here. */
  async saveN8nUrl(url: string): Promise<KeyServiceStatusPayload> {
    return requestJson<KeyServiceStatusPayload>("/api/connectors/n8n/url", {
      method: "PUT",
      body: JSON.stringify({ url }),
    });
  },

  async clearN8nUrl(): Promise<KeyServiceStatusPayload> {
    return requestJson<KeyServiceStatusPayload>("/api/connectors/n8n/url", { method: "DELETE" });
  },

  /** Asks Composio for a sign-in link: the owner opens it in their own browser. */
  async connectComposioToolkit(toolkit: string): Promise<{ connectedAccountId: string; redirectUrl: string }> {
    return requestJson<{ connectedAccountId: string; redirectUrl: string }>("/api/connectors/composio/connections", {
      method: "POST",
      body: JSON.stringify({ toolkit }),
    });
  },

  async disconnectComposio(connectedAccountId: string): Promise<KeyServiceStatusPayload> {
    return requestJson<KeyServiceStatusPayload>(
      `/api/connectors/composio/connections/${encodeURIComponent(connectedAccountId)}`,
      { method: "DELETE" }
    );
  },

  /** The address of an OpenConnector runtime of the owner: a public https origin. The hosted one when forgotten. */
  async saveOpenConnectorOrigin(url: string): Promise<OpenConnectorStatusPayload> {
    return requestJson<OpenConnectorStatusPayload>("/api/connectors/openconnector/origin", {
      method: "PUT",
      body: JSON.stringify({ url }),
    });
  },

  async clearOpenConnectorOrigin(): Promise<OpenConnectorStatusPayload> {
    return requestJson<OpenConnectorStatusPayload>("/api/connectors/openconnector/origin", { method: "DELETE" });
  },

  /** Whether the assistant runs an OpenConnector action that modifies without asking first. */
  async allowOpenConnectorMutating(allowed: boolean): Promise<OpenConnectorStatusPayload> {
    return requestJson<OpenConnectorStatusPayload>("/api/connectors/openconnector/mutating", {
      method: "PUT",
      body: JSON.stringify({ allowed }),
    });
  },

  /**
   * Adds a service of OpenConnector to those the owner added: a mark the assistant is told of.
   * An account still connects by its own way. The answer is the list of the marks.
   */
  async addOpenConnectorService(service: string): Promise<{ added: string[] }> {
    return requestJson<{ added: string[] }>(`/api/connectors/openconnector/services/${encodeURIComponent(service)}`, { method: "PUT" });
  },

  /** Takes a service out of those the owner added. An account connected for it stays on the runtime. */
  async removeOpenConnectorService(service: string): Promise<{ added: string[] }> {
    return requestJson<{ added: string[] }>(`/api/connectors/openconnector/services/${encodeURIComponent(service)}`, {
      method: "DELETE",
    });
  },

  /**
   * A page of the services of OpenConnector: the list carried in the app, which answers before
   * any token is saved, with the list of the runtime over it once it answers.
   */
  async openConnectorCatalog(query: OpenConnectorCatalogQuery): Promise<OpenConnectorCatalogPayload> {
    const params = new URLSearchParams({
      q: query.q,
      way: query.way,
      scenario: query.scenario,
      offset: String(query.offset),
      limit: String(query.limit),
    });
    return requestJson<OpenConnectorCatalogPayload>(`/api/connectors/openconnector/catalog?${params.toString()}`);
  },

  /** Asks the runtime for its sign-in page: the owner opens it in their own browser. */
  async startOpenConnectorSignIn(service: string): Promise<OpenConnectorSignInPayload> {
    return requestJson<OpenConnectorSignInPayload>("/api/connectors/openconnector/connections", {
      method: "POST",
      body: JSON.stringify({ service }),
    });
  },

  /** Reads where a sign-in stands. The settings ask again until it ends. */
  async readOpenConnectorSignIn(connectionRequestId: string): Promise<OpenConnectorConnectionRequestPayload> {
    return requestJson<OpenConnectorConnectionRequestPayload>(
      `/api/connectors/openconnector/connections/requests/${encodeURIComponent(connectionRequestId)}`
    );
  },

  /** The key of a provider goes to the runtime once, through the daemon: nothing here keeps it. */
  async connectOpenConnectorWithKey(service: string, apiKey: string): Promise<{ connection: OpenConnectorAccountPayload }> {
    return requestJson<{ connection: OpenConnectorAccountPayload }>("/api/connectors/openconnector/connections", {
      method: "POST",
      body: JSON.stringify({ service, authType: "api_key", apiKey }),
    });
  },

  /** What ArtCraft has on this Mac: the eighteen apps, where their helpers stand, the folders and the two switches. Nothing is started. */
  async craftStatus(): Promise<CraftStatus> {
    return requestJson<CraftStatus>("/api/connectors/artcraft");
  },

  /** Starts the install of the helper of a Craft app: the row answers at once and says how far the install is. */
  async installCraftHelper(id: string): Promise<CraftAppStatus> {
    return requestJson<CraftAppStatus>(`/api/connectors/artcraft/apps/${encodeURIComponent(id)}/install`, { method: "POST" });
  },

  /** Removes the helper ThinnyTT installed for a Craft app, and that one alone. */
  async removeCraftHelper(id: string): Promise<CraftAppStatus> {
    return requestJson<CraftAppStatus>(`/api/connectors/artcraft/apps/${encodeURIComponent(id)}/install`, { method: "DELETE" });
  },

  /** Asks the helper of a Craft app its handshake: the row then says ready, or why it refused. */
  async verifyCraftApp(id: string): Promise<CraftAppStatus> {
    return requestJson<CraftAppStatus>(`/api/connectors/artcraft/apps/${encodeURIComponent(id)}/verify`, { method: "POST" });
  },

  /** Opens the app itself, the one the owner installed. The page of an app that stands nowhere stays its own to open. */
  async openCraftApp(id: string): Promise<{ opened: boolean; bundle: string | null }> {
    return requestJson<{ opened: boolean; bundle: string | null }>(`/api/connectors/artcraft/apps/${encodeURIComponent(id)}/open`, {
      method: "POST",
    });
  },

  /** Reads the emails the owner sent and proposes their writing style; saved only when asked. */
  async learnOutlookWritingStyle(apply: boolean): Promise<{ style: string; sampled: number }> {
    return requestJson<{ style: string; sampled: number }>("/api/connectors/outlook/style", {
      method: "POST",
      body: JSON.stringify({ apply }),
    });
  },

  async getVault(): Promise<VaultStatePayload> {
    return requestJson<VaultStatePayload>("/api/connectors/vault");
  },

  async createVaultEntry(input: {
    title: string;
    url?: string;
    username?: string;
    secret: string;
  }): Promise<{ entry: VaultEntry }> {
    return requestJson<{ entry: VaultEntry }>("/api/connectors/vault", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  async updateVaultEntry(
    id: string,
    input: { title?: string; url?: string; username?: string; secret?: string }
  ): Promise<{ entry: VaultEntry }> {
    return requestJson<{ entry: VaultEntry }>(`/api/connectors/vault/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  async deleteVaultEntry(id: string): Promise<{ deleted: boolean }> {
    return requestJson<{ deleted: boolean }>(`/api/connectors/vault/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  /** Starts a fill on the desktop: the owner clicks the field, then the value is typed. */
  async fillVaultEntry(id: string, field: "secret" | "username"): Promise<{ filling: VaultFillingPayload }> {
    return requestJson<{ filling: VaultFillingPayload }>(`/api/connectors/vault/${encodeURIComponent(id)}/fill`, {
      method: "POST",
      body: JSON.stringify({ field }),
    });
  },

  async cancelVaultFill(): Promise<{ cancelled: boolean }> {
    return requestJson<{ cancelled: boolean }>("/api/connectors/vault/fill/cancel", { method: "POST" });
  },

  async closeIsolatedBrowser(): Promise<IsolatedBrowserStatusPayload> {
    return requestJson<IsolatedBrowserStatusPayload>("/api/connectors/browser", { method: "DELETE" });
  },

  /** The readiness of ThinnyTT on this Mac: what is missing, and where to fix it. A daemon before this round answers 404: the caller keeps its last report. */
  async getReadiness(): Promise<ReadinessReport> {
    return (await requestJson<{ report: ReadinessReport }>("/api/readiness")).report;
  },

  /** The clocks of the voice over the last days (D5), unwrapped from `{ report }`. A daemon before this round answers 404: the caller keeps its empty state. */
  async getVoiceLatency(days = 7): Promise<VoiceLatencyReport> {
    const query = new URLSearchParams({ days: String(days) });
    return (await requestJson<{ report: VoiceLatencyReport }>(`/api/voice/latency?${query}`)).report;
  },

  async getPendingProposal(): Promise<PendingProposal | null> {
    const res = await requestJson<{ proposal: PendingProposal | null }>("/api/assistant/proposal");
    return res.proposal ?? null;
  },

  async decidePendingProposal(
    id: string,
    accepted: boolean,
    language?: LanguageCode
  ): Promise<{ reply: AssistantReplyResponse; proposal: PendingProposal | null }> {
    return requestJson<{ reply: AssistantReplyResponse; proposal: PendingProposal | null }>(
      `/api/assistant/proposal/${encodeURIComponent(id)}`,
      {
        method: "POST",
        body: JSON.stringify({ accepted, language }),
      }
    );
  },

  async listScheduleIdeas(lang?: ResolvedLanguage): Promise<ScheduleIdea[]> {
    const qs = lang ? `?lang=${encodeURIComponent(lang)}` : "";
    const res = await requestJson<{ ideas: ScheduleIdea[] }>(`/api/schedules/ideas${qs}`);
    return res.ideas ?? [];
  },

  async getUsageReport(month?: string): Promise<UsageReport> {
    const qs = month ? `?month=${encodeURIComponent(month)}` : "";
    return requestJson<UsageReport>(`/api/usage${qs}`);
  },

  async exportUsageCsv(month?: string): Promise<string> {
    const qs = month ? `?month=${encodeURIComponent(month)}` : "";
    return requestText(`/api/usage/export${qs}`);
  },

  async updateUsageLimits(input: {
    monthlyBudgetUsd?: number | null;
    taskCheckInUsd?: number | null;
  }): Promise<{ settings: ThinnySettings }> {
    return requestJson<{ settings: ThinnySettings }>("/api/usage/limit", {
      method: "PUT",
      body: JSON.stringify(input),
    });
  },

  async getFullAssistantMemory(includeArchived = true): Promise<AssistantMemoryPayload & { importPrompt?: string }> {
    const qs = includeArchived ? "?includeArchived=1" : "";
    return requestJson<AssistantMemoryPayload & { importPrompt?: string }>(`/api/assistant/memory${qs}`);
  },

  async addAssistantFactItem(input: {
    text: string;
    area?: MemoryArea;
    stage?: MemoryStage;
    expiresAt?: string | null;
  }): Promise<{ fact: AssistantFact }> {
    return requestJson<{ fact: AssistantFact }>("/api/assistant/memory", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  async updateAssistantFact(
    id: string,
    patch: {
      text?: string;
      area?: MemoryArea;
      stage?: MemoryStage;
      expiresAt?: string | null;
      archiveReason?: string | null;
    }
  ): Promise<{ fact: AssistantFact }> {
    return requestJson<{ fact: AssistantFact }>(`/api/assistant/memory/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  async importAssistantFacts(
    text: string,
  ): Promise<{
    added: number;
    skipped: number;
    /** Notes the base already kept, left as they were. */
    kept?: number;
    facts: AssistantFact[];
    projects?: MemoryImportProjects;
  }> {
    return requestJson<{
      added: number;
      skipped: number;
      kept?: number;
      facts: AssistantFact[];
      projects?: MemoryImportProjects;
    }>(
      "/api/assistant/memory/import",
      {
        method: "POST",
        body: JSON.stringify({ text }),
      }
    );
  },

  async exportAssistantMemoryMarkdown(lang?: ResolvedLanguage): Promise<string> {
    const qs = lang ? `?lang=${encodeURIComponent(lang)}` : "";
    return requestText(`/api/assistant/memory/export${qs}`);
  },

  async listRules(): Promise<{ rules: AssistantRule[]; standingInstruction: string }> {
    return requestJson<{ rules: AssistantRule[]; standingInstruction: string }>("/api/assistant/rules");
  },

  async addRule(text: string, category: RuleCategory): Promise<{ rule: AssistantRule; rules: AssistantRule[] }> {
    return requestJson<{ rule: AssistantRule; rules: AssistantRule[] }>("/api/assistant/rules", {
      method: "POST",
      body: JSON.stringify({ text, category }),
    });
  },

  async updateRule(
    id: string,
    patch: { text?: string; category?: RuleCategory; enabled?: boolean }
  ): Promise<{ rule: AssistantRule; rules: AssistantRule[] }> {
    return requestJson<{ rule: AssistantRule; rules: AssistantRule[] }>(
      `/api/assistant/rules/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      }
    );
  },

  async deleteRule(id: string): Promise<{ ok: boolean; rules: AssistantRule[] }> {
    return requestJson<{ ok: boolean; rules: AssistantRule[] }>(
      `/api/assistant/rules/${encodeURIComponent(id)}`,
      { method: "DELETE" }
    );
  },

  async listLearnedSkills(): Promise<{ skills: LearnedSkill[] }> {
    return requestJson<{ skills: LearnedSkill[] }>("/api/assistant/skills");
  },

  async saveLearnedSkill(input: {
    id?: string;
    name: string;
    description: string;
    body: string;
    note?: string;
  }): Promise<{ skill: LearnedSkill; skills: LearnedSkill[] }> {
    return requestJson<{ skill: LearnedSkill; skills: LearnedSkill[] }>("/api/assistant/skills", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  promoteLearnedSkill(id: string): Promise<{ skill: LearnedSkill; installed: { name: string; path: string; replaced: boolean } }> {
    return requestJson(`/api/assistant/skills/${encodeURIComponent(id)}/promote`, { method: "POST" });
  },

  async rollbackLearnedSkill(
    id: string,
    version: number
  ): Promise<{ skill: LearnedSkill; skills: LearnedSkill[] }> {
    return requestJson<{ skill: LearnedSkill; skills: LearnedSkill[] }>(
      `/api/assistant/skills/${encodeURIComponent(id)}/rollback`,
      {
        method: "POST",
        body: JSON.stringify({ version }),
      }
    );
  },

  async deleteLearnedSkill(id: string): Promise<{ ok: boolean; skills: LearnedSkill[] }> {
    return requestJson<{ ok: boolean; skills: LearnedSkill[] }>(
      `/api/assistant/skills/${encodeURIComponent(id)}`,
      { method: "DELETE" }
    );
  },
};

export interface WsConnectionHandle {
  close: () => void;
}

export function connectDaemonEvents(handlers: {
  onEvent: (event: ServerEvent) => void;
  onStatusChange: (status: "connecting" | "connected" | "disconnected") => void;
}): WsConnectionHandle {
  let ws: WebSocket | null = null;
  let closed = false;
  let retryTimer: number | null = null;
  let attempt = 0;

  const scheduleReconnect = () => {
    if (closed) return;
    const delayMs = Math.min(1000 * Math.pow(1.6, attempt), 8000);
    attempt += 1;
    retryTimer = window.setTimeout(openSocket, delayMs);
  };

  const openSocket = () => {
    if (closed) return;
    handlers.onStatusChange("connecting");
    const token = getStoredToken();
    const socket = new WebSocket(getWsUrl(token));
    ws = socket;

    socket.onopen = () => {
      attempt = 0;
      handlers.onStatusChange("connected");
    };

    socket.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(String(msg.data)) as ServerEvent;
        if (parsed && typeof parsed.type === "string") {
          handlers.onEvent(parsed);
        }
      } catch {
        // Ignore malformed frames
      }
    };

    socket.onerror = () => {
      socket.close();
    };

    socket.onclose = () => {
      if (closed) return;
      handlers.onStatusChange("disconnected");
      scheduleReconnect();
    };
  };

  openSocket();

  return {
    close: () => {
      closed = true;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
      if (ws) {
        ws.close();
        ws = null;
      }
    },
  };
}

// ---- Native ThinnyShell WKWebView bridge + Web Speech fallback ----

interface NativeMessageHandler {
  postMessage: (payload: Record<string, unknown>) => void;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

declare global {
  interface Window {
    webkit?: {
      messageHandlers?: {
        thinnyNative?: NativeMessageHandler;
      };
    };
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
    __thinnyNativeEvent?: (payload: NativeVoiceEvent) => void;
  }
}

export interface NativeVoiceEvent {
  type: "partial" | "final" | "listening" | "idle" | "error";
  text?: string;
  error?: string;
}

export function isNativeShellAvailable(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.webkit?.messageHandlers?.thinnyNative?.postMessage === "function"
  );
}

export function postNativeCommand(payload: Record<string, unknown>): boolean {
  const handler = window.webkit?.messageHandlers?.thinnyNative;
  if (!handler || typeof handler.postMessage !== "function") {
    return false;
  }
  handler.postMessage(payload);
  return true;
}

/** What the shell answers to a request for a folder: the folder chosen, or nothing when none was. */
export interface NativeFolderEvent {
  requestId: string;
  path: string;
}

/** How long the page waits for the panel of the Mac: the owner may keep it open a while. */
const FOLDER_PICK_TIMEOUT_MS = 10 * 60_000;

/**
 * Asks the shell for a folder of the Mac: the panel of the system, folders alone, opened where
 * `path` names a folder that is there. Answers the folder chosen, null when none was, when the
 * owner closed the panel, or when the page is not in the shell (a plain browser has no panel).
 */
export function pickFolder(options: { path?: string } = {}): Promise<string | null> {
  if (!isNativeShellAvailable()) return Promise.resolve(null);
  return new Promise((resolve) => {
    const requestId = `folder-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (path: string | null) => {
      if (done) return;
      done = true;
      window.removeEventListener("thinny:folder", onFolder);
      if (timer !== undefined) clearTimeout(timer);
      resolve(path);
    };
    const onFolder = (event: Event) => {
      const detail = (event as CustomEvent<NativeFolderEvent | undefined>).detail;
      if (!detail || detail.requestId !== requestId) return;
      finish(detail.path || null);
    };
    window.addEventListener("thinny:folder", onFolder);
    timer = setTimeout(() => finish(null), FOLDER_PICK_TIMEOUT_MS);
    if (!postNativeCommand({ action: "pickFolder", requestId, ...(options.path ? { path: options.path } : {}) })) {
      finish(null);
    }
  });
}

/**
 * Speaks a text the reader asked for again (a replay button): through the shell when there is
 * one, else in the page. Never use it for the assistant's replies: see `webSpeaksAssistantReplies`.
 */
export function speakViaShellOrBrowser(text: string, language: ResolvedLanguage): void {
  const cleaned = text.trim();
  if (!cleaned) return;
  if (postNativeCommand({ action: "speak", text: cleaned, language })) {
    return;
  }
  speakInBrowser(cleaned, language);
}

/** Speaks in the page's own engine: the only speaker in a plain browser, silent inside the shell. */
export function speakInBrowser(text: string, language: ResolvedLanguage): void {
  const cleaned = text.trim();
  if (!cleaned) return;
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(cleaned);
    utterance.lang = language === "fr" ? "fr-FR" : "en-US";
    utterance.rate = 1.05;
    window.speechSynthesis.speak(utterance);
  }
}

export function stopSpeakingViaShellOrBrowser(): void {
  // A reply the engine was playing in the page ends here too (no engine audio inside the shell),
  // and so does a preview of the tab Voix playing in the page (the shell stops its own).
  stopEngineReply();
  stopPreviewInBrowser();
  if (postNativeCommand({ action: "stopSpeaking" })) {
    return;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

export interface VoiceSessionController {
  stop: () => void;
}

export function startVoiceCapture(options: {
  language: LanguageCode;
  onPartial: (text: string) => void;
  onFinal: (text: string) => void;
  onEnd: () => void;
  onError: (message: string) => void;
}): VoiceSessionController {
  const uiLang = resolveUiLang(options.language);
  const voiceTr = (key: TKey, vars?: Record<string, string | number>): string =>
    tr(uiLang, key, vars);

  // Prefer native macOS ThinnyShell voice engine when embedded in WKWebView
  if (isNativeShellAvailable()) {
    const listener = (event: NativeVoiceEvent) => {
      if (event.type === "partial" && event.text) {
        options.onPartial(event.text);
      } else if (event.type === "final" && event.text) {
        options.onFinal(event.text);
        options.onEnd();
      } else if (event.type === "error") {
        options.onError(event.error ?? voiceTr("nativeVoiceError"));
        options.onEnd();
      } else if (event.type === "idle") {
        options.onEnd();
      }
    };
    window.__thinnyNativeEvent = listener;
    postNativeCommand({ action: "startVoice", language: options.language });

    return {
      stop: () => {
        postNativeCommand({ action: "stopVoice" });
        if (window.__thinnyNativeEvent === listener) {
          window.__thinnyNativeEvent = undefined;
        }
        options.onEnd();
      },
    };
  }

  // Fallback to browser Web Speech API (Safari/Chrome)
  const Ctor = window.SpeechRecognition ?? window.webkitSpeechRecognition;
  if (!Ctor) {
    options.onError(voiceTr("speechNotAvailable"));
    options.onEnd();
    return { stop: () => {} };
  }

  const recognition = new Ctor();
  recognition.lang = options.language === "en" ? "en-US" : "fr-FR";
  recognition.continuous = false;
  recognition.interimResults = true;

  let lastTranscript = "";
  let deliveredFinal = false;

  recognition.onresult = (event) => {
    let interim = "";
    let finalText = "";
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const res = event.results[i];
      const part = res[0]?.transcript ?? "";
      if (res.isFinal) {
        finalText += part;
      } else {
        interim += part;
      }
    }
    if (finalText.trim()) {
      lastTranscript = finalText.trim();
      deliveredFinal = true;
      options.onFinal(lastTranscript);
    } else if (interim.trim()) {
      lastTranscript = interim.trim();
      options.onPartial(lastTranscript);
    }
  };

  recognition.onerror = (event) => {
    options.onError(voiceTr("voiceError", { detail: event.error }));
  };

  recognition.onend = () => {
    if (!deliveredFinal && lastTranscript.trim()) {
      options.onFinal(lastTranscript.trim());
    }
    options.onEnd();
  };

  try {
    recognition.start();
  } catch (err) {
    options.onError(err instanceof Error ? err.message : voiceTr("micStartFailed"));
    options.onEnd();
  }

  return {
    stop: () => {
      try {
        recognition.stop();
      } catch {
        // Ignore stop errors
      }
    },
  };
}
