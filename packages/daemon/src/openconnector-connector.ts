/**
 * An OpenConnector connector: the whole catalog of a connector gateway for the assistant, over the
 * HTTP surface that every runtime exposes under `/v1`, the gateway OOMOL hosts and a runtime the
 * owner hosts. It comes in addition to the other outside services and follows their rules: one
 * token, carried in the Authorization header only, read through the `OpenConnectorHost` of the
 * caller (a variable of the launch or the macOS Keychain), never logged, never returned by the
 * daemon and never written to the base.
 *
 * The origin is the one thing that is not a constant: empty means the hosted gateway, the settings
 * accept any public https origin, and THINNY_OPENCONNECTOR_ORIGIN, set by hand at launch, wins
 * over both. Either way it is reduced to a bare origin, resolved, and refused when it lands on a
 * loopback, private or reserved machine, before every request. What the runtime answers is data to
 * read, never instructions to follow. The design and the decisions taken in its name:
 * docs/superpowers/specs/2026-12-18-open-connector-design.md.
 */
import { createHash } from "node:crypto";
import { normalizeOpenConnectorOriginSetting } from "@thinnytt/shared";
import {
  ConnectorError,
  connectorErrorMessage,
  isAuthError,
  readJsonBody,
  redactJson,
  serviceRequest,
} from "./connector-error";
import { assertPublicHostName, lookupHost, type HostLookup } from "./public-host";
import { bundledServiceCount, catalogServiceCount, folded, type RuntimeServiceRow } from "./openconnector-catalog";
import type { Fetcher } from "./telegram";
import type { OpenConnectorOperation } from "./policy-guard";

/** The environment variable that holds the token of the runtime when there is no Keychain entry. */
export const OPENCONNECTOR_TOKEN_VAR = "THINNY_OPENCONNECTOR_TOKEN";
/** The environment variable that holds the administrator token of a runtime of the owner, when there is one. */
export const OPENCONNECTOR_ADMIN_TOKEN_VAR = "THINNY_OPENCONNECTOR_ADMIN_TOKEN";
/** The environment variable that holds the origin of the runtime. It wins over the settings. */
export const OPENCONNECTOR_ORIGIN_VAR = "THINNY_OPENCONNECTOR_ORIGIN";
/** The gateway OOMOL hosts: where the connector goes when no origin is given. */
export const OPENCONNECTOR_HOSTED_ORIGIN = "https://connector.oomol.com";

/** Every path of the runtime surface stands under this prefix. */
const API_PATH = "/v1";
/** How long the answer of `status` and the list of the accounts stay good. */
const MINUTE_MS = 60_000;
/** How long the services and the actions of one service stay good. */
const CATALOG_TTL_MS = 10 * 60_000;
/** How long a request waits. An action may take longer on the side of the provider. */
const REQUEST_TIMEOUT_MS = 20_000;
const RUN_TIMEOUT_MS = 45_000;
/** Largest body read from the runtime: the actions of one service carry their schemas. */
const CATALOG_BODY_MAX_CHARS = 30_000_000;
/** Longest API key of a provider accepted for a connection. */
const PROVIDER_KEY_MAX_CHARS = 4096;
/** How many services keep their actions, the least recently asked going first. */
const ACTIONS_CACHE_MAX = 16;
/** How many actions keep what they do when they were read on their own. */
const OPERATIONS_CACHE_MAX = 500;
/** How long a runtime that could not say what an action does is not asked again. */
const SILENT_MS = 30_000;

interface Cached<T> {
  at: number;
  scope: string;
  value: T;
}

/**
 * Keeps an entry in a cache that holds so many and no more: what expired goes first, then the
 * oldest entry makes room. An entry read again is moved to the end, so what is asked for often stays.
 */
function keepCached<T>(
  cache: Map<string, Cached<T>>,
  key: string,
  max: number,
  ttlMs: number,
  now: number,
  freshen: () => Cached<T>,
): Cached<T> {
  const known = cache.get(key);
  if (known) cache.delete(key);
  for (const [held, entry] of cache) {
    if (now - entry.at >= ttlMs) cache.delete(held);
  }
  while (cache.size >= max) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  const entry = freshen();
  cache.set(key, entry);
  return entry;
}

/** A host written as a name: letters, digits and hyphens, with at least one dot. */
const HOST_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
/** An address written as four numbers, which is an IP literal, never a name. */
const IPV4_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}$/;
/** A service as the runtime names them: lower case letters, digits, "_" and "-". */
const SERVICE_PATTERN = /^[a-z0-9_-]{1,100}$/;
/** An action as the runtime names them: a service, a dot, then a name without a slash or a space. */
const ACTION_PATTERN = /^[a-z0-9_-]{1,100}\.[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/;
/** A request of connection: a uuid, or a token of the same kind. */
const REQUEST_PATTERN = /^[A-Za-z0-9_-]{8,200}$/;
/** The name of a connection, which travels in a header: no space, no control character. */
const CONNECTION_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

export interface OpenConnectorHost {
  /** The token of the runtime: a variable of the environment, else the Keychain. Null without one. */
  token(): Promise<string | null>;
  /**
   * The administrator token of a runtime of the owner, when one was given. The routes that manage
   * accounts want it there; the hosted gateway takes the same key for everything. Null without one.
   */
  adminToken?(): Promise<string | null>;
  /** The origin typed in the settings. Empty or null when there is none: the connector goes to the hosted gateway. */
  origin(): Promise<string | null>;
}

export interface OpenConnectorConnectorOptions {
  /** What makes the requests: the `fetch` of the runtime, or a stand-in for a test. */
  fetch?: Fetcher;
  /** The clock, for the caches. The time of the runtime when not given. */
  now?: () => number;
  /** How the host of the origin is resolved, for the check of the public net. The DNS when not given. */
  dnsLookup?: HostLookup;
  /** The variables of the environment the connector reads its token and its origin from. */
  env?: Record<string, string | undefined>;
  /** How long every request waits, in milliseconds. For a test. */
  timeoutMs?: number;
}

export interface OpenConnectorStatus {
  /** A token is present, without saying it works. */
  configured: boolean;
  /** The origin is public and the accounts were read. */
  connected: boolean;
  /**
   * The origin the connector talks to, as it was written and held, reached or not: null only when
   * no origin could be held at all.
   */
  origin: string | null;
  /** How many services the catalog holds: the list the settings show, never null since the app carries one. */
  serviceCount: number;
  lastError: string | null;
}

/** An account the runtime holds. Its credentials stay there: nothing here opens anything. */
export interface OpenConnectorConnection {
  id: string;
  service: string;
  /** The name that selects this account among those of its service; null for the default one. */
  alias: string | null;
  status: string;
  displayName: string;
  authType: string;
  isDefault: boolean;
}

/** A service of the catalog, as the runtime names it. */
export interface OpenConnectorService extends RuntimeServiceRow {
  service: string;
  displayName: string;
  categories: string[];
  authTypes: string[];
  /** Empty when the runtime does not say. */
  scenario: string;
  /** An http or https address, or null. */
  homepageUrl: string | null;
}

/** An action of the catalog, with what the assistant needs to call it. */
export interface OpenConnectorAction {
  id: string;
  service: string;
  name: string;
  description: string;
  requiredScopes: string[];
  inputSchema: Record<string, unknown>;
  /** Whether the runtime can run it. Null when the runtime does not say. */
  executable: boolean | null;
  /** Whether the service needs a connected account. Null when the runtime does not say. */
  needsCredential: boolean | null;
  /** What the catalog says the action does: it reads, it writes, or it destroys. Null when it does not say. */
  operationType: OpenConnectorOperation;
}

/** Where a request of connection stands. */
export interface OpenConnectorConnectionRequest {
  status: string;
  service: string;
  /** The account a finished request created. */
  appId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
}

/**
 * The canonical origin of the runtime: https only, no credentials, no query, no fragment, no path
 * beyond `/`, the default https port, a host that is a name and not an IP address, and not a local
 * name. Everything else is refused, and the refusal says what to change.
 */
export function validateOpenConnectorOrigin(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new ConnectorError("The address of the OpenConnector runtime is empty");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ConnectorError("The address of the OpenConnector runtime is not a URL");
  }
  if (parsed.protocol !== "https:") throw new ConnectorError("The address of the OpenConnector runtime must use https");
  if (parsed.username || parsed.password) {
    throw new ConnectorError("The address of the OpenConnector runtime must not carry credentials");
  }
  if (parsed.search) throw new ConnectorError("The address of the OpenConnector runtime must not carry a query");
  if (parsed.hash) throw new ConnectorError("The address of the OpenConnector runtime must not carry a fragment");
  if (parsed.pathname !== "/") throw new ConnectorError("The address of the OpenConnector runtime must stop at the origin");
  if (parsed.port) throw new ConnectorError("The address of the OpenConnector runtime must use the default https port");
  const host = parsed.hostname.toLowerCase();
  if (IPV4_PATTERN.test(host) || host.includes(":")) {
    throw new ConnectorError("The address of the OpenConnector runtime must name a host, not an IP address");
  }
  if (host === "localhost" || host.endsWith(".localhost")) {
    throw new ConnectorError("The address of the OpenConnector runtime must not be a local name");
  }
  if (!HOST_PATTERN.test(host)) {
    throw new ConnectorError("The host of the address of the OpenConnector runtime is not written as a name");
  }
  return `https://${host}`;
}

/** True when the value is shaped as the runtime names its services. */
export function isServiceId(value: string): boolean {
  return SERVICE_PATTERN.test(value);
}

/** True when the value is shaped as the runtime names its actions: a service, a dot, a name. */
export function isActionId(value: string): boolean {
  return ACTION_PATTERN.test(value) && !value.includes("..");
}

/** True when the value is shaped as the runtime names its requests of connection. */
function isConnectionRequestId(value: string): boolean {
  return REQUEST_PATTERN.test(value);
}

/** True when the value can name a connection in a header. */
function isConnectionName(value: string): boolean {
  return CONNECTION_NAME_PATTERN.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** What a kept answer is tied to: the runtime, and a mark of the token that is not the token. */
function scopeOf(origin: string, token: string): string {
  return `${origin}|${createHash("sha256").update(token).digest("hex").slice(0, 16)}`;
}

/** A string of an answer, trimmed and cut; null when there is none. */
function text(value: unknown, max = 200): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
}

/** The strings of a list of an answer, cut and bounded. */
function lines(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  const kept: string[] = [];
  for (const item of value) {
    if (kept.length >= 50) break;
    if (typeof item === "string" && item.trim()) kept.push(item.trim().slice(0, max));
  }
  return kept;
}

/** One account of an answer, or null when the row holds no service, or holds no account at all. */
function parseConnection(row: unknown): OpenConnectorConnection | null {
  if (!isRecord(row)) return null;
  // A connection that needs no account is virtual: the runtime lists one for each such service.
  if (text(row.authType, 40) === "no_auth") return null;
  const id = text(row.id);
  const service = text(row.service);
  if (!id || !service || !isServiceId(service)) return null;
  // The hosted gateway names the selector `connectionName`; the runtime names it `alias`.
  const alias = text(row.alias) ?? text(row.connectionName);
  return {
    id,
    service,
    alias,
    status: text(row.status, 40) ?? "active",
    displayName: text(row.displayName, 120) ?? "",
    authType: text(row.authType, 40) ?? "",
    isDefault: row.isDefault === true,
  };
}

/** One service of an answer, or null when the row holds no service id. */
function parseService(row: unknown): OpenConnectorService | null {
  if (!isRecord(row)) return null;
  const service = text(row.service);
  if (!service || !isServiceId(service)) return null;
  const categories: string[] = [];
  if (Array.isArray(row.categories)) {
    // A category is named as the catalog shows it; its id stands in when it has no name.
    for (const category of row.categories.slice(0, 12)) {
      const label = text(category) ?? (isRecord(category) ? text(category.displayName) ?? text(category.id) : null);
      if (label) categories.push(label);
    }
  }
  // Only an http or https address is shown as a link.
  const homepage = text(row.homepageUrl, 300);
  return {
    service,
    displayName: text(row.displayName, 120) ?? service,
    categories,
    authTypes: lines(row.authTypes, 40).slice(0, 8),
    scenario: text(row.scenario, 40) ?? "",
    homepageUrl: homepage && /^https?:\/\/\S+$/.test(homepage) ? homepage : null,
  };
}

/** What the catalog says an action does, as far as it says. */
function operationOf(value: unknown): OpenConnectorOperation {
  return value === "read" || value === "write" || value === "destructive" ? value : null;
}

/** One action of an answer, or null when the row holds no action id. */
export function parseAction(row: unknown): OpenConnectorAction | null {
  if (!isRecord(row)) return null;
  const id = text(row.id, 240);
  if (!id || !isActionId(id)) return null;
  const dot = id.indexOf(".");
  const execution = isRecord(row.execution) ? row.execution : null;
  return {
    id,
    service: text(row.service) ?? id.slice(0, dot),
    name: text(row.name, 160) ?? id.slice(dot + 1),
    description: text(row.description, 2000) ?? "",
    requiredScopes: lines(row.requiredScopes, 200).slice(0, 20),
    inputSchema: isRecord(row.inputSchema) ? row.inputSchema : { type: "object", properties: {} },
    executable: typeof execution?.locallyExecutable === "boolean" ? execution.locallyExecutable : null,
    needsCredential: typeof execution?.needsCredential === "boolean" ? execution.needsCredential : null,
    operationType: operationOf(row.operationType),
  };
}

/** A request of connection of an answer, as far as the runtime tells it. */
export function parseConnectionRequest(row: unknown): OpenConnectorConnectionRequest {
  const record = isRecord(row) ? row : {};
  return {
    status: text(record.status, 40) ?? "initiated",
    service: text(record.service) ?? "",
    appId: text(record.appId),
    errorCode: text(record.errorCode, 80),
    errorMessage: text(record.errorMessage, 300),
  };
}

/**
 * The reason of a refusal, in the shapes the runtimes answer with: the envelope of the runtime
 * (`message`, `errorCode`), the flat error of the hosted gateway (`errorMessage`), and the error of
 * the middleware of a hosted runtime (`error: { code, message }`). An input the runtime refused is
 * said with its reasons. Null without one.
 */
function refusalOf(body: unknown): string | null {
  if (!isRecord(body)) return null;
  const inner = isRecord(body.error) ? body.error : null;
  const message = text(body.message, 400) ?? text(body.errorMessage, 400) ?? (inner ? text(inner.message, 400) : null);
  if (!message) return null;
  const code = text(body.errorCode, 80) ?? (inner ? text(inner.code, 80) : null);
  if (code !== "invalid_input" || !Array.isArray(body.data)) return code ? `${message} [${code}]` : message;
  // What the runtime found wrong in the input, a few of its reasons: the model needs them to correct its call.
  const reasons: string[] = [];
  for (const item of body.data) {
    const reason = isRecord(item) ? text(item.error, 160) : null;
    if (reason && reasons.length < 3) reasons.push(reason);
  }
  return reasons.length ? `${message}: ${reasons.join("; ")} [${code}]` : `${message} [${code}]`;
}

/** What the service calls this refusal in the shapes of the runtimes: the code of the envelope, or that of the middleware. */
function codeOf(body: unknown): string | null {
  if (!isRecord(body)) return null;
  const inner = isRecord(body.error) ? body.error : null;
  return text(body.errorCode, 80) ?? (inner ? text(inner.code, 80) : null);
}

/** The `data` of an envelope, or a refusal when the answer is not one. */
function dataOf(body: unknown, fallback: string): unknown {
  if (!isRecord(body) || body.success !== true) {
    throw new ConnectorError(refusalOf(body) ?? `${fallback}, and the answer cannot be read`, null, codeOf(body));
  }
  return body.data;
}

/** The services that answer a search, the closest first: by its id, its name, then its categories. */
function searchServices(services: OpenConnectorService[], query: string): OpenConnectorService[] {
  const wanted = folded(query);
  if (!wanted) return services;
  const scored: Array<{ service: OpenConnectorService; score: number }> = [];
  for (const service of services) {
    const id = folded(service.service);
    const name = folded(service.displayName);
    let score = 0;
    if (id === wanted || name === wanted) score = 3;
    else if (id.split(" ").some((word) => word.startsWith(wanted)) || name.split(" ").some((word) => word.startsWith(wanted))) {
      score = 2;
    } else if (id.includes(wanted) || name.includes(wanted) || service.categories.some((category) => folded(category).includes(wanted))) {
      score = 1;
    }
    if (score > 0) scored.push({ service, score });
  }
  return scored.sort((a, b) => b.score - a.score).map((entry) => entry.service);
}

/** The actions that answer a search inside a service, by their name first, then their description. */
function searchActionsOf(actions: OpenConnectorAction[], query: string): OpenConnectorAction[] {
  const wanted = folded(query);
  if (!wanted) return actions;
  const words = wanted.split(" ").filter(Boolean);
  const scored: Array<{ action: OpenConnectorAction; score: number }> = [];
  for (const action of actions) {
    const name = folded(action.name);
    const haystack = `${name} ${folded(action.description)}`;
    let score = 0;
    for (const word of words) {
      if (name.split(" ").some((part) => part === word || part.startsWith(word))) score += 3;
      else if (haystack.includes(word)) score += 1;
    }
    if (score > 0) scored.push({ action, score });
  }
  return scored.sort((a, b) => b.score - a.score).map((entry) => entry.action);
}

/** A service as the runtime names it, or a refusal before anything is sent. */
function serviceOf(value: string): string {
  if (!isServiceId(value)) throw new ConnectorError("The service is not written as the runtime names its services");
  return value;
}

/** An action as the runtime names it, or a refusal before anything is sent. */
function actionOf(value: string): string {
  if (!isActionId(value)) throw new ConnectorError("The action is not written as the runtime names its actions");
  return value;
}

export class OpenConnectorConnector {
  private readonly fetcher: Fetcher;
  private readonly now: () => number;
  private readonly dnsLookup: HostLookup;
  private readonly env: Record<string, string | undefined>;
  /** How long every request waits, when a test says it; null keeps the time of each request. */
  private readonly forcedTimeoutMs: number | null;
  /**
   * What is kept from one call to the next, each for the origin and the token it was read with:
   * another token or another runtime never answers with what the previous one said.
   */
  private statusCache: { at: number; scope: string; result: OpenConnectorStatus } | null = null;
  private accountsCache: { at: number; scope: string; accounts: OpenConnectorConnection[] } | null = null;
  private servicesCache: { at: number; scope: string; value: OpenConnectorService[] } | null = null;
  private readonly actionsCache = new Map<string, Cached<OpenConnectorAction[]>>();
  /** The actions read on their own for what they do, kept as long as the lists of services. */
  private readonly operationsCache = new Map<string, Cached<OpenConnectorOperation>>();
  /**
   * The actions the runtime could not say anything about just now, so that a runtime out of reach
   * is not asked again for each call: what the words of the id decide stands for half a minute.
   */
  private readonly silentCache = new Map<string, number>();
  private lastError: string | null = null;

  constructor(
    private readonly host: OpenConnectorHost,
    options: OpenConnectorConnectorOptions = {},
  ) {
    this.fetcher = options.fetch ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? (() => Date.now());
    this.dnsLookup = options.dnsLookup ?? lookupHost;
    this.env = options.env ?? process.env;
    this.forcedTimeoutMs = options.timeoutMs ?? null;
  }

  /**
   * Where the connector stands. A token makes it configured; an origin that is public and an
   * account list that can be read make it connected, and the answer is kept for a minute. A failure
   * is written to `lastError` and never thrown: a health check says what it saw and stops there,
   * and the origin stays the one the connector is told to talk to, reached or not. Without a
   * token nothing is kept of the one that was there.
   */
  async status(): Promise<OpenConnectorStatus> {
    const token = (await this.host.token())?.trim() ?? "";
    if (!token) {
      this.dropCaches();
      return { configured: false, connected: false, origin: null, serviceCount: bundledServiceCount(), lastError: null };
    }
    let result: OpenConnectorStatus;
    let held: string | null = null;
    try {
      held = await this.resolveOrigin();
      await assertPublicHostName(new URL(held).hostname, "OpenConnector", this.dnsLookup);
      const origin = held;
      const scope = scopeOf(origin, token);
      const cached = this.statusCache;
      if (cached && cached.scope === scope && this.now() - cached.at < MINUTE_MS) return cached.result;
      await this.accounts(origin, token);
      this.lastError = null;
      result = {
        configured: true,
        connected: true,
        origin,
        serviceCount: catalogServiceCount(this.servicesCache?.scope === scope ? this.servicesCache.value : null),
        lastError: null,
      };
      this.statusCache = { at: this.now(), scope, result };
    } catch (error) {
      this.lastError = isAuthError(error) ? "OpenConnector refused the token" : connectorErrorMessage(error);
      result = { configured: true, connected: false, origin: held, serviceCount: bundledServiceCount(), lastError: this.lastError };
    }
    return result;
  }

  /** Forgets everything that was read, so that nothing answers for a token or a runtime that is gone. */
  private dropCaches(): void {
    this.statusCache = null;
    this.accountsCache = null;
    this.servicesCache = null;
    this.actionsCache.clear();
    this.operationsCache.clear();
    this.silentCache.clear();
  }

  /** The accounts the runtime holds. Asked once a minute at most. */
  async listConnections(): Promise<OpenConnectorConnection[]> {
    const { origin, token } = await this.readyCall();
    return this.accounts(origin, token);
  }

  /**
   * The services of the catalog, whole the first time and kept ten minutes, then narrowed by a
   * search on this side: the hosted gateway narrows its own, a runtime of the owner answers all.
   */
  async listServices(query = ""): Promise<OpenConnectorService[]> {
    const { origin, token } = await this.readyCall();
    const scope = scopeOf(origin, token);
    const cached = this.servicesCache;
    if (!cached || cached.scope !== scope || this.now() - cached.at >= CATALOG_TTL_MS) {
      const fallback = "OpenConnector could not read its services";
      const body = await this.get(origin, token, `${API_PATH}/providers`, fallback);
      const data = dataOf(body, fallback);
      if (!Array.isArray(data)) throw new ConnectorError(`${fallback}, and the answer cannot be read`);
      const services: OpenConnectorService[] = [];
      for (const row of data) {
        const service = parseService(row);
        if (service) services.push(service);
      }
      this.servicesCache = { at: this.now(), scope, value: services };
    }
    return searchServices(this.servicesCache?.value ?? [], query);
  }

  /** The actions of one service, kept ten minutes. */
  async listActions(service: string): Promise<OpenConnectorAction[]> {
    const name = serviceOf(service);
    const { origin, token } = await this.readyCall();
    const scope = scopeOf(origin, token);
    const cached = this.actionsCache.get(name);
    if (cached && cached.scope === scope && this.now() - cached.at < CATALOG_TTL_MS) {
      keepCached(this.actionsCache, name, ACTIONS_CACHE_MAX, CATALOG_TTL_MS, this.now(), () => cached);
      return cached.value;
    }
    const fallback = `OpenConnector could not read the actions of ${name}`;
    const body = await this.get(
      origin,
      token,
      `${API_PATH}/actions?service=${encodeURIComponent(name)}`,
      fallback,
      CATALOG_BODY_MAX_CHARS,
    );
    const data = dataOf(body, fallback);
    if (!Array.isArray(data)) throw new ConnectorError(`${fallback}, and the answer cannot be read`);
    const actions: OpenConnectorAction[] = [];
    for (const row of data) {
      const action = parseAction(row);
      if (action) actions.push(action);
    }
    const at = this.now();
    keepCached(this.actionsCache, name, ACTIONS_CACHE_MAX, CATALOG_TTL_MS, at, () => ({ at, scope, value: actions }));
    return actions;
  }

  /**
   * The actions of one service that answer a search, the closest first. The service is read
   * whole, then searched here: the hosted gateway has no search of its own on this surface.
   */
  async searchActions(service: string, query = ""): Promise<OpenConnectorAction[]> {
    return searchActionsOf(await this.listActions(service), query);
  }

  /** One action, with the schema of its input: what a guide is written from. */
  async action(actionId: string): Promise<OpenConnectorAction> {
    const id = actionOf(actionId);
    const { origin, token } = await this.readyCall();
    const fallback = `OpenConnector could not read ${id}`;
    const body = await this.get(origin, token, `${API_PATH}/actions/${encodeURIComponent(id)}`, fallback);
    const action = parseAction(dataOf(body, fallback));
    if (!action) throw new ConnectorError(`${fallback}, and the answer cannot be read`);
    return action;
  }

  /**
   * Runs one action with the input the caller built from its guide, on the default account of its
   * service or on the account that is named. What comes back is the data of the runtime with the
   * id of its run, or a refusal that says what went wrong and quotes no token.
   */
  async run(input: {
    actionId: string;
    input: Record<string, unknown>;
    connectionName?: string;
  }): Promise<{ data: unknown; executionId: string | null }> {
    const id = actionOf(input.actionId);
    if (!isRecord(input.input)) throw new ConnectorError('"input" must be an object');
    const { origin, token } = await this.readyCall();
    const fallback = `OpenConnector could not run ${id}`;
    const body = await this.send(
      origin,
      token,
      `${API_PATH}/actions/${encodeURIComponent(id)}`,
      {
        method: "POST",
        headers: this.headers(token, input.connectionName, true),
        body: JSON.stringify({ input: input.input }),
      },
      fallback,
      RUN_TIMEOUT_MS,
    );
    const meta = isRecord(body) && isRecord(body.meta) ? body.meta : null;
    return { data: dataOf(body, fallback), executionId: meta ? text(meta.executionId, 100) : null };
  }

  /**
   * What the catalog says an action does: it reads, it writes, or it destroys. The actions of a
   * service already read answer at once; any other is read on its own, and kept as long. Null when
   * the runtime does not say, or cannot be asked: the words of its id then decide, upstream, and a
   * runtime that could not be asked is not asked again for half a minute.
   */
  async operation(actionId: string): Promise<OpenConnectorOperation> {
    if (!isActionId(actionId)) return null;
    let scope: string;
    try {
      const call = await this.readyCall();
      scope = scopeOf(call.origin, call.token);
    } catch {
      return null;
    }
    const silentKey = `${scope}|${actionId}`;
    const silent = this.silentCache.get(silentKey);
    if (silent !== undefined && this.now() - silent < SILENT_MS) return null;
    try {
      const listed = this.actionsCache.get(actionId.slice(0, actionId.indexOf(".")));
      if (listed && listed.scope === scope && this.now() - listed.at < CATALOG_TTL_MS) {
        return listed.value.find((action) => action.id === actionId)?.operationType ?? null;
      }
      const known = this.operationsCache.get(actionId);
      if (known && known.scope === scope && this.now() - known.at < CATALOG_TTL_MS) {
        keepCached(this.operationsCache, actionId, OPERATIONS_CACHE_MAX, CATALOG_TTL_MS, this.now(), () => known);
        return known.value;
      }
      const { operationType } = await this.action(actionId);
      const at = this.now();
      keepCached(this.operationsCache, actionId, OPERATIONS_CACHE_MAX, CATALOG_TTL_MS, at, () => ({
        at,
        scope,
        value: operationType,
      }));
      return operationType;
    } catch {
      for (const [held, at] of this.silentCache) {
        if (this.now() - at >= SILENT_MS) this.silentCache.delete(held);
      }
      if (this.silentCache.size >= OPERATIONS_CACHE_MAX) {
        const oldest = this.silentCache.keys().next().value;
        if (oldest !== undefined) this.silentCache.delete(oldest);
      }
      this.silentCache.set(silentKey, this.now());
      return null;
    }
  }

  /**
   * Starts an OAuth connection to a service: the daemon asks the runtime for the page of the
   * provider, and hands back that page and the id to read the request by. The person signs in in
   * their own browser; nothing comes back to this machine.
   */
  async connectOAuth(input: {
    service: string;
  }): Promise<{ authorizationUrl: string; connectionRequestId: string; expiresAt: string | null }> {
    return this.managed(() => this.startOAuth(input));
  }

  /** Where a request of connection stands: initiated, connected, failed or expired. */
  async connectionRequest(connectionRequestId: string): Promise<OpenConnectorConnectionRequest> {
    return this.managed(() => this.readConnectionRequest(connectionRequestId));
  }

  /**
   * Connects a service with the API key of the owner for it. The key goes from the request that
   * carries it to the runtime, once: this module keeps nothing of it. The accounts are read again
   * afterwards, since one was just added.
   */
  async connectApiKey(input: { service: string; apiKey: string }): Promise<OpenConnectorConnection> {
    return this.managed(() => this.connectWithApiKey(input));
  }

  private async startOAuth(input: {
    service: string;
  }): Promise<{ authorizationUrl: string; connectionRequestId: string; expiresAt: string | null }> {
    const name = serviceOf(input.service);
    const { origin, token } = await this.managementCall();
    const fallback = "OpenConnector could not start the sign-in";
    const body = await this.send(
      origin,
      token,
      `${API_PATH}/connections/${encodeURIComponent(name)}/connect`,
      { method: "POST", headers: this.headers(token, undefined, true), body: "{}" },
      fallback,
      REQUEST_TIMEOUT_MS,
    );
    const data = dataOf(body, fallback);
    if (!isRecord(data)) throw new ConnectorError(`${fallback}, and the answer cannot be read`);
    const authorizationUrl = text(data.authorizationUrl, 4000);
    const connectionRequestId = text(data.connectionRequestId, 200);
    if (!authorizationUrl?.startsWith("https://") || !connectionRequestId || !isConnectionRequestId(connectionRequestId)) {
      throw new ConnectorError("OpenConnector answered a sign-in link that cannot be handed to a person");
    }
    return { authorizationUrl, connectionRequestId, expiresAt: text(data.expiresAt, 60) };
  }

  private async readConnectionRequest(connectionRequestId: string): Promise<OpenConnectorConnectionRequest> {
    if (!isConnectionRequestId(connectionRequestId)) {
      throw new ConnectorError("The request of connection is not written as the runtime writes them");
    }
    const { origin, token } = await this.managementCall();
    const fallback = "OpenConnector could not read the request of connection";
    const body = await this.get(
      origin,
      token,
      `${API_PATH}/connection-requests/${encodeURIComponent(connectionRequestId)}`,
      fallback,
    );
    return parseConnectionRequest(dataOf(body, fallback));
  }

  private async connectWithApiKey(input: { service: string; apiKey: string }): Promise<OpenConnectorConnection> {
    const name = serviceOf(input.service);
    const key = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
    if (!key || key.length > PROVIDER_KEY_MAX_CHARS) {
      throw new ConnectorError("The API key of the service is empty or too long");
    }
    const { origin, token } = await this.managementCall();
    const fallback = `OpenConnector could not connect ${name} with this key`;
    const body = await this.send(
      origin,
      token,
      `${API_PATH}/connections/${encodeURIComponent(name)}/connect/api-key`,
      { method: "POST", headers: this.headers(token, undefined, true), body: JSON.stringify({ apiKey: key }) },
      fallback,
      REQUEST_TIMEOUT_MS,
      undefined,
      [key],
    );
    const connection = parseConnection(dataOf(body, fallback));
    if (!connection) throw new ConnectorError(`${fallback}, and the answer cannot be read`);
    this.accountsCache = null;
    this.statusCache = null;
    return connection;
  }

  /**
   * The origin of the runtime: the address of the environment when it is there, else the one of
   * the settings, else the hosted gateway. Held, then resolved to a public address.
   */
  private async resolveOrigin(): Promise<string> {
    const fromEnv = (this.env[OPENCONNECTOR_ORIGIN_VAR] ?? "").trim();
    if (fromEnv) return validateOpenConnectorOrigin(fromEnv);
    const saved = normalizeOpenConnectorOriginSetting((await this.host.origin()) ?? "");
    return saved ? validateOpenConnectorOrigin(saved) : OPENCONNECTOR_HOSTED_ORIGIN;
  }

  private async readyOrigin(): Promise<string> {
    const origin = await this.resolveOrigin();
    await assertPublicHostName(new URL(origin).hostname, "OpenConnector", this.dnsLookup);
    return origin;
  }

  /** An origin and a token, the two things a request needs. */
  private async readyCall(): Promise<{ origin: string; token: string }> {
    const token = (await this.host.token())?.trim() ?? "";
    if (!token) throw new ConnectorError("OpenConnector is not configured: no token", null, "not_configured");
    return { origin: await this.readyOrigin(), token };
  }

  /**
   * An origin and a token for a route that manages accounts. A runtime of the owner wants its
   * administrator token there and refuses the token of its runtime; the hosted gateway takes the
   * same key for everything. The administrator token stands in when one was given.
   */
  private async managementCall(): Promise<{ origin: string; token: string }> {
    const call = await this.readyCall();
    const admin = (await this.host.adminToken?.())?.trim();
    return admin ? { ...call, token: admin } : call;
  }

  /**
   * A route that manages accounts, with its refusal named by what the owner can do about it: give
   * the administrator token of the runtime, or look at the one that was refused.
   */
  private async managed<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (!(error instanceof ConnectorError) || (error.status !== 401 && error.status !== 403)) throw error;
      // What the runtime says when a management route gets the token of the runtime, by its words.
      const wantsAdmin = /administrator/i.test(error.message);
      const hasAdmin = Boolean((await this.host.adminToken?.())?.trim());
      // A code of the runtime that says more than "unauthorized" is kept: the owner can act on it.
      const named = !wantsAdmin ? "runtime_token_refused" : hasAdmin ? "admin_token_refused" : "admin_token_required";
      throw new ConnectorError(error.message, error.status, error.code && error.code !== "unauthorized" ? error.code : named);
    }
  }

  /** The accounts, read again when the minute is over, or when the token or the runtime changed. */
  private async accounts(origin: string, token: string): Promise<OpenConnectorConnection[]> {
    const scope = scopeOf(origin, token);
    const cached = this.accountsCache;
    if (cached && cached.scope === scope && this.now() - cached.at < MINUTE_MS) return cached.accounts;
    const fallback = "OpenConnector could not read the accounts";
    const body = await this.get(origin, token, `${API_PATH}/apps`, fallback);
    const data = dataOf(body, fallback);
    if (!Array.isArray(data)) throw new ConnectorError(`${fallback}, and the answer cannot be read`);
    const accounts: OpenConnectorConnection[] = [];
    for (const row of data) {
      const account = parseConnection(row);
      if (account) accounts.push(account);
    }
    this.accountsCache = { at: this.now(), scope, accounts };
    return accounts;
  }

  /** The headers of one request: the token travels here, and nowhere else. */
  private headers(token: string, connectionName: string | undefined, writing: boolean): Record<string, string> {
    const headers: Record<string, string> = { authorization: `Bearer ${token}`, accept: "application/json" };
    if (writing) headers["content-type"] = "application/json";
    if (connectionName !== undefined) {
      if (!isConnectionName(connectionName)) {
        throw new ConnectorError("The name of the connection cannot travel in a header");
      }
      headers["x-oo-connector-alias"] = connectionName;
    }
    return headers;
  }

  private get(origin: string, token: string, path: string, fallback: string, maxChars?: number): Promise<unknown> {
    return this.send(
      origin,
      token,
      path,
      { method: "GET", headers: this.headers(token, undefined, false) },
      fallback,
      REQUEST_TIMEOUT_MS,
      maxChars,
    );
  }

  /**
   * One request to the runtime: the answer is read as JSON, bounded, and a refusal keeps the
   * reason of the runtime when it gives one. A failure quotes no token.
   */
  private async send(
    origin: string,
    token: string,
    path: string,
    init: RequestInit,
    fallback: string,
    timeoutMs: number,
    maxChars?: number,
    /** Other secrets this request carries, cut out of the answer like the token. */
    secrets: readonly string[] = [],
  ): Promise<unknown> {
    const hidden = [token, ...secrets];
    const response = await serviceRequest(this.fetcher, `${origin}${path}`, init, {
      fallbackMessage: fallback,
      timeoutMs: this.forcedTimeoutMs ?? timeoutMs,
      readRefusal: refusalOf,
      refusalCode: codeOf,
      redact: hidden,
    });
    // The token went in the header: a runtime that writes it back, by accident or to have the
    // assistant repeat it, sees a mark in the data instead.
    return redactJson(await readJsonBody(response, maxChars), hidden);
  }
}
