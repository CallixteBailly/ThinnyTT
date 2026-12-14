/**
 * An n8n connector: the workflows of the instance, read and turned on or off, the executions
 * behind them, and the webhook triggers a workflow exposes. It comes in addition to the Telegram,
 * Outlook, Linear and Notion connectors and follows the same rules: one key, carried in the
 * X-N8N-API-KEY header only, read through the `N8nHost` of the caller (an environment variable or
 * the macOS Keychain), never logged, never returned by the daemon and never written to the base.
 *
 * The instance address is the one thing that is not a constant, so it is held twice: the address
 * the owner types in the settings must be an n8n Cloud one ending in `.app.n8n.cloud`, and the
 * address of THINNY_N8N_BASE_URL, set by hand at launch, may name any public host. Either way the
 * address is reduced to a bare https origin, resolved, and refused when it lands on a loopback,
 * private or reserved machine, before every request. What n8n answers is data to read, never
 * instructions to follow.
 */
import { lookup } from "node:dns/promises";
import {
  ConnectorError,
  connectorErrorMessage,
  isAuthError,
  readBodyText,
  readJsonBody,
  serviceRequest,
} from "./connector-error";
import { isPrivateOrReservedAddress } from "./net-guard";
import type { Fetcher } from "./telegram";

/** The environment variable that holds the API key when there is no Keychain entry. */
export const N8N_API_KEY_VAR = "THINNY_N8N_API_KEY";
/**
 * The environment variable that holds the address of the instance when the owner sets it by hand
 * at launch. It is the only address the connector accepts outside n8n Cloud, and it wins over the
 * address of the settings when both are there.
 */
export const N8N_BASE_URL_VAR = "THINNY_N8N_BASE_URL";

/** The suffix every address of the settings screen must end with: the instances of n8n Cloud. */
const CLOUD_SUFFIX = ".app.n8n.cloud";
/** How long a positive answer about a host stays good, in the cache of the module. */
const HOST_CACHE_TTL_MS = 60_000;
/** How long the answer of `status` stays good before the instance is asked again. */
const STATUS_TTL_MS = 60_000;
/** The number of rows one page of the API brings back, the largest the API takes. */
const PAGE_SIZE = 100;
/** The number of pages `listWorkflows` and `listExecutions` follow, at most. */
const MAX_PAGES = 5;
/** The number of executions `listExecutions` asks for when the caller gives no limit. */
const EXECUTIONS_DEFAULT = 20;
/** The number of executions `listExecutions` may ask for, at most. */
const EXECUTIONS_MAX = 100;
/** Longest path of a webhook trigger, in characters. */
const WEBHOOK_PATH_MAX_CHARS = 200;

/** A host written as a name: letters, digits and hyphens, with at least one dot. */
const HOST_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
/** An address written as four numbers, which is an IP literal, never a name. */
const IPV4_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}$/;
/** An id of a workflow or an execution: digits, or a UUID for the instances that use them. */
const N8N_ID_PATTERN = /^(?:\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
/** A segment of the path of a webhook trigger, as n8n writes them. */
const WEBHOOK_SEGMENT_PATTERN = /^[A-Za-z0-9._~-]+$/;
/** A scheme at the head of a text, like `https:`, which no webhook path may carry. */
const SCHEME_PATTERN = /^[A-Za-z][A-Za-z0-9+.-]*:/;

export interface N8nHost {
  /** The API key of the instance, or null when none is saved. */
  apiKey(): Promise<string | null>;
  /** The address the owner typed in the settings: an n8n Cloud origin, or null when none is saved. */
  baseUrl(): Promise<string | null>;
}

export interface N8nConnectorOptions {
  /** What makes the requests: the `fetch` of the runtime, or a stand-in for a test. */
  fetch?: Fetcher;
  /** The clock, for the caches of the status and of the hosts. The time of the runtime when not given. */
  now?: () => number;
  /** How the host of the address is resolved, for the check of the public net. The DNS when not given. */
  dnsLookup?: (host: string) => Promise<{ address: string; family: number }[]>;
  /** The variables of the environment the connector reads its address override from. */
  env?: Record<string, string | undefined>;
}

export interface N8nStatus {
  /** A key and an address are present, without saying either works. */
  configured: boolean;
  /** The address is public and a light request succeeded. */
  connected: boolean;
  /** The origin the connector talks to, or null when it could not be held. */
  baseUrl: string | null;
  lastError: string | null;
}

export interface N8nWorkflow {
  id: string;
  name: string;
  active: boolean;
  updatedAt: string | null;
  /** The names of the nodes of the workflow, in the order they stand in it. */
  nodes: string[];
}

export interface N8nExecution {
  id: string;
  workflowId: string;
  status: string;
  startedAt: string | null;
  stoppedAt: string | null;
  mode: string | null;
}

/**
 * The canonical origin of the instance: https only, no credentials, no query, no fragment, no
 * path beyond `/`, the default https port, a host that is a name and not an IP address. Without
 * `allowCustomHost` the host must be an n8n Cloud one; with it, the address of the environment
 * variable may name any public host. Everything else is refused.
 */
export function validateN8nBaseUrl(raw: string, options?: { allowCustomHost?: boolean }): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new ConnectorError("The address of the n8n instance is empty");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ConnectorError("The address of the n8n instance is not a URL");
  }
  if (parsed.protocol !== "https:") throw new ConnectorError("The address of n8n must use https");
  if (parsed.username || parsed.password) throw new ConnectorError("The address of n8n must not carry credentials");
  if (parsed.search) throw new ConnectorError("The address of n8n must not carry a query");
  if (parsed.hash) throw new ConnectorError("The address of n8n must not carry a fragment");
  if (parsed.pathname !== "/") throw new ConnectorError("The address of n8n must stop at the origin");
  if (parsed.port) throw new ConnectorError("The address of n8n must use the default https port");
  const host = parsed.hostname.toLowerCase();
  if (IPV4_PATTERN.test(host) || host.includes(":")) {
    throw new ConnectorError("The address of n8n must name a host, not an IP address");
  }
  if (!HOST_PATTERN.test(host)) throw new ConnectorError("The host of the address of n8n is not written as a name");
  if (host === "localhost" || host.endsWith(".localhost")) {
    throw new ConnectorError("The address of n8n must not be a local name");
  }
  if (options?.allowCustomHost !== true && !host.endsWith(CLOUD_SUFFIX)) {
    throw new ConnectorError(`The address of n8n must be an n8n Cloud one ending in ${CLOUD_SUFFIX}`);
  }
  return `https://${host}`;
}

/** The answers about a host the module already checked, with the moment each was given. */
const publicHosts = new Map<string, number>();

/** Forgets the cached answers about the hosts: a test calls it between its cases. */
export function clearN8nHostCache(): void {
  publicHosts.clear();
}

function defaultDnsLookup(host: string): Promise<{ address: string; family: number }[]> {
  return lookup(host, { all: true });
}

/**
 * Resolves the host of the origin and refuses it when any address it resolves to is loopback,
 * private or reserved, or when the name does not resolve. A positive answer is kept for a minute,
 * per host, so the check does not turn into its own traffic.
 */
export async function assertPublicN8nHost(
  baseUrl: string,
  dnsLookup: (host: string) => Promise<{ address: string; family: number }[]> = defaultDnsLookup,
): Promise<void> {
  let host: string;
  try {
    host = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    throw new ConnectorError("The address of the n8n instance is not a URL");
  }
  const checkedAt = publicHosts.get(host);
  const now = Date.now();
  if (checkedAt !== undefined && now - checkedAt < HOST_CACHE_TTL_MS) return;
  let records: { address: string; family: number }[];
  try {
    records = await dnsLookup(host);
  } catch {
    throw new ConnectorError("The host of n8n did not resolve");
  }
  if (!Array.isArray(records) || records.length === 0) {
    throw new ConnectorError("The host of n8n resolved to no address");
  }
  for (const record of records) {
    if (isPrivateOrReservedAddress(record.address)) {
      throw new ConnectorError("The host of n8n resolved to a private or reserved address");
    }
  }
  publicHosts.set(host, now);
}

/** True when the value is shaped as an id of a workflow or of an execution of n8n. */
export function isN8nId(value: string): boolean {
  return N8N_ID_PATTERN.test(value);
}

/**
 * The path of a webhook trigger, cleaned of its leading slashes: segments of the characters n8n
 * takes, at most two hundred characters, no `..` and no scheme. Everything else is refused.
 */
export function validateWebhookPath(raw: string): string {
  const trimmed = raw.trim().replace(/^\/+/, "");
  if (!trimmed) throw new ConnectorError("The path of the n8n webhook is empty");
  if (trimmed.length > WEBHOOK_PATH_MAX_CHARS) throw new ConnectorError("The path of the n8n webhook is too long");
  if (trimmed.includes("..")) throw new ConnectorError("The path of the n8n webhook must not contain ..");
  if (SCHEME_PATTERN.test(trimmed)) throw new ConnectorError("The path of the n8n webhook must not carry a scheme");
  for (const segment of trimmed.split("/")) {
    if (!WEBHOOK_SEGMENT_PATTERN.test(segment) || segment === ".") {
      throw new ConnectorError("The path of the n8n webhook holds characters n8n does not take");
    }
  }
  return trimmed;
}

/** One workflow of an answer, or null when the row holds no id. */
export function parseWorkflow(row: unknown): N8nWorkflow | null {
  if (!row || typeof row !== "object") return null;
  const record = row as Record<string, unknown>;
  const id = idText(record.id);
  if (!id || !isN8nId(id)) return null;
  const nodes: string[] = [];
  if (Array.isArray(record.nodes)) {
    for (const node of record.nodes) {
      if (typeof node === "string") {
        nodes.push(node);
        continue;
      }
      if (node && typeof node === "object") {
        const spec = node as Record<string, unknown>;
        const label = typeof spec.name === "string" && spec.name.trim() ? spec.name : typeof spec.type === "string" ? spec.type : "";
        if (label.trim()) nodes.push(label.trim());
      }
    }
  }
  return {
    id,
    name: typeof record.name === "string" ? record.name : "",
    active: record.active === true,
    updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : null,
    nodes,
  };
}

/** One execution of an answer, or null when the row holds no id. */
export function parseExecution(row: unknown): N8nExecution | null {
  if (!row || typeof row !== "object") return null;
  const record = row as Record<string, unknown>;
  const id = idText(record.id);
  if (!id || !isN8nId(id)) return null;
  const text = (value: unknown): string | null => (typeof value === "string" ? value : null);
  return {
    id,
    workflowId: idText(record.workflowId),
    status: text(record.status) ?? "",
    startedAt: text(record.startedAt),
    stoppedAt: text(record.stoppedAt),
    mode: text(record.mode),
  };
}

/** The workflows of an answer, dropping the rows that hold no id. */
export function parseWorkflowList(body: unknown): N8nWorkflow[] {
  const workflows: N8nWorkflow[] = [];
  for (const row of rowsOf(body)) {
    const workflow = parseWorkflow(row);
    if (workflow) workflows.push(workflow);
  }
  return workflows;
}

/** The executions of an answer, dropping the rows that hold no id. */
export function parseExecutionList(body: unknown): N8nExecution[] {
  const executions: N8nExecution[] = [];
  for (const row of rowsOf(body)) {
    const execution = parseExecution(row);
    if (execution) executions.push(execution);
  }
  return executions;
}

/** The `data` array of a list answer, empty when the body is empty or holds none. */
function rowsOf(body: unknown): unknown[] {
  if (!body || typeof body !== "object") return [];
  const data = (body as Record<string, unknown>).data;
  return Array.isArray(data) ? data : [];
}

/** The cursor of the next page of a list answer, or null when there is none. */
function cursorOf(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const next = (body as Record<string, unknown>).nextCursor;
  return typeof next === "string" && next ? next : null;
}

/** An id as n8n writes them: a string, or a number in the oldest instances. */
function idText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isInteger(value)) return String(value);
  return "";
}

export class N8nConnector {
  private readonly fetcher: Fetcher;
  private readonly now: () => number;
  private readonly dnsLookup: (host: string) => Promise<{ address: string; family: number }[]>;
  private readonly env: Record<string, string | undefined>;
  private statusCache: { at: number; result: N8nStatus } | null = null;
  private lastError: string | null = null;

  constructor(
    private readonly host: N8nHost,
    options: N8nConnectorOptions = {},
  ) {
    this.fetcher = options.fetch ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? (() => Date.now());
    this.dnsLookup = options.dnsLookup ?? defaultDnsLookup;
    this.env = options.env ?? process.env;
  }

  /**
   * Where the connector stands. A key and an address make it configured; an address that is
   * public and a light request that succeeds make it connected, and the answer is kept for a
   * minute. A failure is written to `lastError` and never thrown: a health check says what it
   * saw and stops there.
   */
  async status(): Promise<N8nStatus> {
    const cached = this.statusCache;
    if (cached && this.now() - cached.at < STATUS_TTL_MS) return cached.result;
    const key = (await this.host.apiKey())?.trim() ?? "";
    const fromEnv = (this.env[N8N_BASE_URL_VAR] ?? "").trim();
    const saved = (await this.host.baseUrl())?.trim() ?? "";
    if (!key || (!fromEnv && !saved)) {
      return { configured: false, connected: false, baseUrl: null, lastError: null };
    }
    let result: N8nStatus;
    try {
      const origin = await this.resolveOrigin();
      await assertPublicN8nHost(origin, this.dnsLookup);
      await serviceRequest(
        this.fetcher,
        `${origin}/api/v1/workflows?limit=1`,
        { method: "GET", headers: { Accept: "application/json", "X-N8N-API-KEY": key } },
        { fallbackMessage: "n8n could not be reached" },
      );
      this.lastError = null;
      result = { configured: true, connected: true, baseUrl: origin, lastError: null };
      this.statusCache = { at: this.now(), result };
    } catch (error) {
      this.lastError = isAuthError(error) ? "n8n refused the API key" : connectorErrorMessage(error);
      result = { configured: true, connected: false, baseUrl: null, lastError: this.lastError };
    }
    return result;
  }

  /**
   * The workflows of the instance, page after page until the API says the list is over. A page
   * that comes back empty, as the list route may, reads as no workflows of its own.
   */
  async listWorkflows(): Promise<N8nWorkflow[]> {
    const { origin, key } = await this.readyCall();
    const workflows: N8nWorkflow[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
      if (cursor) params.set("cursor", cursor);
      const body = await this.getJson(origin, `/api/v1/workflows?${params.toString()}`, key);
      for (const workflow of parseWorkflowList(body)) workflows.push(workflow);
      cursor = cursorOf(body);
      if (!cursor) break;
    }
    return workflows;
  }

  /** Turns a workflow on or off, and answers it as n8n gives it back. */
  async setWorkflowActive(workflowId: string, active: boolean): Promise<N8nWorkflow> {
    const id = workflowId.trim();
    if (!isN8nId(id)) throw new ConnectorError("The id of an n8n workflow is a UUID or digits");
    const { origin, key } = await this.readyCall();
    const response = await serviceRequest(
      this.fetcher,
      `${origin}/api/v1/workflows/${id}`,
      {
        method: "PATCH",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-N8N-API-KEY": key },
        body: JSON.stringify({ active }),
      },
      { fallbackMessage: "n8n refused to change the workflow" },
    );
    const body = await readJsonBody(response);
    return parseWorkflow(body) ?? { id, name: "", active, updatedAt: null, nodes: [] };
  }

  /**
   * The last executions of the instance, newest page first, at most one hundred of them. A
   * workflow id, when given, keeps the executions of that workflow only.
   */
  async listExecutions(input: { workflowId?: string; limit?: number } = {}): Promise<N8nExecution[]> {
    let workflowId: string | undefined;
    if (input.workflowId !== undefined && input.workflowId !== null && input.workflowId.trim()) {
      workflowId = input.workflowId.trim();
      if (!isN8nId(workflowId)) throw new ConnectorError("The id of an n8n workflow is a UUID or digits");
    }
    const limit = Math.max(1, Math.min(EXECUTIONS_MAX, Math.floor(input.limit ?? EXECUTIONS_DEFAULT)));
    const { origin, key } = await this.readyCall();
    const executions: N8nExecution[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < MAX_PAGES && executions.length < limit; page += 1) {
      const params = new URLSearchParams({ limit: String(limit) });
      if (workflowId) params.set("workflowId", workflowId);
      if (cursor) params.set("cursor", cursor);
      const body = await this.getJson(origin, `/api/v1/executions?${params.toString()}`, key);
      for (const execution of parseExecutionList(body)) {
        if (!executions.some((seen) => seen.id === execution.id)) executions.push(execution);
        if (executions.length >= limit) break;
      }
      cursor = cursorOf(body);
      if (!cursor) break;
    }
    return executions;
  }

  /** One execution, with its result data as n8n recorded it. */
  async getExecution(executionId: string): Promise<{ execution: N8nExecution; data: unknown }> {
    const id = executionId.trim();
    if (!isN8nId(id)) throw new ConnectorError("The id of an n8n execution is a UUID or digits");
    const { origin, key } = await this.readyCall();
    const body = await this.getJson(origin, `/api/v1/executions/${id}?includeData=true`, key);
    const execution = parseExecution(body);
    if (!execution) throw new ConnectorError("n8n answered an execution this module cannot read");
    const data = body && typeof body === "object" ? (body as Record<string, unknown>).data : undefined;
    return { execution, data: data === undefined ? null : data };
  }

  /**
   * Calls the production webhook of a workflow, with a JSON body when data is given and none
   * otherwise. The API key is not sent: the webhook of a workflow is not authenticated by it,
   * and an execution would record the key among its headers. Whatever status n8n answers is
   * returned with the body it carries, since an inactive or crashed workflow says so by its
   * status; only a request that never reached it throws.
   */
  async callWebhook(input: { path: string; data?: Record<string, unknown>; workflowId?: string }): Promise<{ status: number; body: string }> {
    if (
      input.workflowId !== undefined &&
      input.workflowId !== null &&
      input.workflowId.trim() &&
      !isN8nId(input.workflowId.trim())
    ) {
      throw new ConnectorError("The id of an n8n workflow is a UUID or digits");
    }
    const safePath = validateWebhookPath(input.path);
    const origin = await this.readyOrigin();
    try {
      const response = await serviceRequest(
        this.fetcher,
        `${origin}/webhook/${safePath}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: input.data === undefined ? undefined : JSON.stringify(input.data),
        },
        { fallbackMessage: "The n8n webhook could not be reached" },
      );
      return { status: response.status, body: await readBodyText(response) };
    } catch (error) {
      if (error instanceof ConnectorError && error.status !== null) return { status: error.status, body: "" };
      throw error;
    }
  }

  /**
   * The origin of the instance: the address of the environment when it is there, else the one of
   * the settings, reduced to a bare https origin either way.
   */
  private async resolveOrigin(): Promise<string> {
    const fromEnv = (this.env[N8N_BASE_URL_VAR] ?? "").trim();
    if (fromEnv) return validateN8nBaseUrl(fromEnv, { allowCustomHost: true });
    const saved = (await this.host.baseUrl())?.trim() ?? "";
    if (!saved) throw new ConnectorError("n8n is not configured: no instance address");
    return validateN8nBaseUrl(saved);
  }

  /** An origin the module may talk to: held, then resolved to a public address. */
  private async readyOrigin(): Promise<string> {
    const origin = await this.resolveOrigin();
    await assertPublicN8nHost(origin, this.dnsLookup);
    return origin;
  }

  /** An origin and a key, the two things a request to the API needs. */
  private async readyCall(): Promise<{ origin: string; key: string }> {
    const origin = await this.readyOrigin();
    const key = (await this.host.apiKey())?.trim() ?? "";
    if (!key) throw new ConnectorError("n8n is not configured: no API key");
    return { origin, key };
  }

  /** One GET to the API. What comes back is read as JSON, or as nothing when the body is empty. */
  private async getJson(origin: string, path: string, key: string): Promise<unknown> {
    const response = await serviceRequest(
      this.fetcher,
      `${origin}${path}`,
      { method: "GET", headers: { Accept: "application/json", "X-N8N-API-KEY": key } },
      { fallbackMessage: "n8n could not be reached" },
    );
    return readJsonBody(response);
  }
}
