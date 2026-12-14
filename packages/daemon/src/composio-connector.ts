/**
 * A Composio connector: Gmail, Google Calendar and Google Drive for the assistant, through the
 * managed OAuth and tool-calling service, on the model of the Composio provider of n8n-io/nod
 * (connect an account, read the connections, list the tools, execute one). It talks to one fixed
 * HTTPS origin and carries the key of the project in the `x-api-key` header only; the key is read
 * through the `ComposioHost` of the caller (an environment variable or the macOS Keychain) and is
 * never logged, never returned by the daemon and never written to the base. A toolkit is checked
 * against the three allowed ones, a tool slug against the shape Composio writes them in, and an
 * account identifier against a bounded token, before any of them enters an address. A connection
 * is started here and finished by the person, who opens the sign-in link in their own browser: no
 * callback reaches this Mac, the status is read from Composio instead. What Composio answers is
 * data, never instructions.
 */
import {
  ConnectorError,
  connectorErrorMessage,
  isAuthError,
  readJsonBody,
  serviceRefusal,
  serviceRequest,
} from "./connector-error";
import type { Fetcher } from "./telegram";

/** The environment variable that holds the key of the Composio project when there is no Keychain entry. */
export const COMPOSIO_API_KEY_VAR = "THINNY_COMPOSIO_API_KEY";

/**
 * The origin of the REST API, written as one literal: nothing of the request host is ever built
 * from what a caller or the environment gives. Today the API reference of docs.composio.dev puts
 * every call on this host, under the version path below.
 */
const COMPOSIO_ORIGIN = "https://backend.composio.dev";
const API_PATH = "/api/v3.1";
/** The paths of the endpoints the connector uses, built from the literals above. */
const ACCOUNTS_PATH = `${API_PATH}/connected_accounts`;
const LINK_PATH = `${ACCOUNTS_PATH}/link`;
const AUTH_CONFIGS_PATH = `${API_PATH}/auth_configs`;
const TOOLS_PATH = `${API_PATH}/tools`;

/** The toolkits the assistant may reach: Gmail, Google Calendar and Google Drive. */
export const COMPOSIO_TOOLKITS: readonly string[] = ["gmail", "googlecalendar", "googledrive"];

/**
 * The single user of the daemon, as Composio names it in a connection: the whole Mac is one
 * person, so one identifier is enough and nothing of the machine is sent instead.
 */
const COMPOSIO_USER_ID = "default";

/** How long the answer of `status` stays good before the account list is asked again. */
const STATUS_TTL_MS = 60_000;
/** How many connected accounts one answer of `status` reports, at most. */
const ACCOUNTS_MAX_RESULTS = 100;
/** How many tools one answer of `listTools` reports, at most. */
const TOOLS_MAX_RESULTS = 500;

/**
 * The identifiers of connected accounts are short tokens (the API answers ids like `ca_123`,
 * not UUIDs), so they are checked as a bounded run of letters, digits, `_` and `-`: no slash,
 * no dot, no query character can enter an address with one.
 */
export function isConnectedAccountId(value: string): boolean {
  return value.length >= 4 && value.length <= 200 && /^[A-Za-z0-9_-]+$/.test(value);
}

/**
 * A tool slug as Composio writes them (GMAIL_GET_PROFILE, GOOGLEDRIVE_GET_ABOUT): uppercase
 * letters, digits and underscores, with at least one underscore, in two hundred characters.
 */
export function isComposioToolSlug(value: string): boolean {
  return value.length <= 200 && /^[A-Z][A-Z0-9]*_[A-Z0-9_]+$/.test(value);
}

export interface ComposioHost {
  /** The key of the Composio project: a variable of the environment, else the Keychain. Null without one. */
  apiKey(): Promise<string | null>;
}

export interface ComposioConnectorOptions {
  /** What makes the requests: the `fetch` of the runtime, or a stand-in for a test. */
  fetch?: Fetcher;
  /** The clock, for the cache of the status. The time of the runtime when not given. */
  now?: () => number;
}

export interface ComposioAccount {
  id: string;
  toolkit: string;
  status: "ACTIVE" | "PENDING" | "FAILED" | "EXPIRED" | "UNKNOWN";
  createdAt: string | null;
}

export interface ComposioStatus {
  /** A key is present, without saying it works. */
  configured: boolean;
  /** The account list was read, at least once inside the minute. */
  connected: boolean;
  accounts: ComposioAccount[];
  /** What the last check failed with, when it failed. */
  lastError: string | null;
}

export interface ComposioTool {
  slug: string;
  name: string;
  description: string;
}

/**
 * The status of a connection as the API writes it, folded onto the few the connector reports:
 * a connection being opened is pending, whatever the API calls it this week.
 */
export function mapConnectionStatus(value: unknown): ComposioAccount["status"] {
  if (value === "ACTIVE") return "ACTIVE";
  if (value === "INITIALIZING" || value === "INITIATED" || value === "PENDING") return "PENDING";
  if (value === "FAILED") return "FAILED";
  if (value === "EXPIRED") return "EXPIRED";
  return "UNKNOWN";
}

/** The toolkit a caller names, folded to lower case, or a refusal when it is not one of the three. */
function allowedToolkit(input: string): string {
  const toolkit = input.trim().toLowerCase();
  if (!COMPOSIO_TOOLKITS.includes(toolkit)) {
    throw new ConnectorError("The toolkit is not among the allowed ones: gmail, googlecalendar, googledrive");
  }
  return toolkit;
}

/** The connected account id a caller names, or a refusal when it is not written as Composio writes them. */
function accountIdentifier(input: string): string {
  if (!isConnectedAccountId(input)) {
    throw new ConnectorError("The connected account identifier is not written as Composio writes them");
  }
  return input;
}

/** The headers of one request: the key travels here, and nowhere else. */
function headers(key: string, extra: Record<string, string> = {}): Record<string, string> {
  return { "x-api-key": key, accept: "application/json", ...extra };
}

/** The first usable auth configuration of a toolkit: a managed one when the API holds one. */
export function parseAuthConfigIds(value: unknown): string[] {
  if (!value || typeof value !== "object") return [];
  const items = (value as { items?: unknown }).items;
  if (!Array.isArray(items)) return [];
  const managed: string[] = [];
  const custom: string[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (typeof row.id !== "string" || row.id.length > 200 || !/^[A-Za-z0-9_-]+$/.test(row.id)) continue;
    if (row.is_disabled === true || row.status === "DISABLED") continue;
    if (row.is_composio_managed === true) managed.push(row.id);
    else custom.push(row.id);
  }
  return [...managed, ...custom];
}

/** The connected accounts of a page of the API, malformed rows left out. */
export function parseConnectedAccounts(value: unknown): ComposioAccount[] {
  if (!value || typeof value !== "object") return [];
  const items = (value as { items?: unknown }).items;
  if (!Array.isArray(items)) return [];
  const accounts: ComposioAccount[] = [];
  for (const item of items.slice(0, ACCOUNTS_MAX_RESULTS)) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (typeof row.id !== "string" || !isConnectedAccountId(row.id)) continue;
    const toolkit = (row.toolkit as { slug?: unknown } | undefined)?.slug;
    accounts.push({
      id: row.id,
      toolkit: typeof toolkit === "string" ? toolkit : "",
      status: mapConnectionStatus(row.status),
      createdAt: typeof row.created_at === "string" ? row.created_at : null,
    });
  }
  return accounts;
}

/**
 * The tools of a toolkit, each with its slug, name and description: a row whose slug is not
 * written as Composio writes tool slugs is left out, and the list stays bounded.
 */
export function parseTools(value: unknown): ComposioTool[] {
  if (!value || typeof value !== "object") return [];
  const items = (value as { items?: unknown }).items;
  if (!Array.isArray(items)) return [];
  const tools: ComposioTool[] = [];
  for (const item of items.slice(0, TOOLS_MAX_RESULTS)) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (typeof row.slug !== "string" || !isComposioToolSlug(row.slug)) continue;
    tools.push({
      slug: row.slug,
      name: typeof row.name === "string" ? row.name.trim() : "",
      description: typeof row.description === "string" ? row.description.trim() : "",
    });
  }
  return tools;
}

/**
 * The sign-in link of a connection as the retrieve endpoint holds it, kept only when it is a
 * secure https link: anything else is not handed to a person.
 */
export function redirectUrlOf(account: unknown): string | null {
  if (!account || typeof account !== "object") return null;
  const val = ((account as { state?: unknown }).state as { val?: unknown } | undefined)?.val;
  const link = (val as { redirectUrl?: unknown } | undefined)?.redirectUrl;
  if (typeof link !== "string") return null;
  const trimmed = link.trim();
  return trimmed.startsWith("https://") ? trimmed : null;
}

/**
 * The reply of the link endpoint: the identifier of the account it opened and the address the
 * person signs in at. An http link, or an identifier not written as Composio writes them, is
 * refused instead of handed over.
 */
export function parseLinkReply(value: unknown): { connectedAccountId: string; redirectUrl: string } | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const id = typeof row.connected_account_id === "string" ? row.connected_account_id : "";
  const link = typeof row.redirect_url === "string" ? row.redirect_url.trim() : "";
  if (!isConnectedAccountId(id) || !link.startsWith("https://")) return null;
  return { connectedAccountId: id, redirectUrl: link };
}

export class ComposioConnector {
  private readonly fetcher: Fetcher;
  private readonly now: () => number;
  private cache: { at: number; accounts: ComposioAccount[] } | null = null;
  private lastError: string | null = null;

  constructor(
    private readonly host: ComposioHost,
    options: ComposioConnectorOptions = {},
  ) {
    this.fetcher = options.fetch ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? (() => Date.now());
  }

  /**
   * Where the connector stands: a key present or not, and the connected accounts. The list is
   * asked once a minute at most, a failure is reported and never thrown, and nothing is asked
   * at all without a key.
   */
  async status(): Promise<ComposioStatus> {
    const key = ((await this.host.apiKey()) ?? "").trim();
    if (!key) {
      return { configured: false, connected: false, accounts: [], lastError: null };
    }
    const cached = this.cache;
    if (cached && this.now() - cached.at < STATUS_TTL_MS) {
      return { configured: true, connected: true, accounts: cached.accounts, lastError: this.lastError };
    }
    try {
      const body = await this.request(
        key,
        ACCOUNTS_PATH,
        { method: "GET", headers: headers(key) },
        "Composio could not be reached",
      );
      const accounts = parseConnectedAccounts(body);
      this.cache = { at: this.now(), accounts };
      this.lastError = null;
      return { configured: true, connected: true, accounts, lastError: null };
    } catch (error) {
      this.cache = null;
      this.lastError = isAuthError(error) ? "Composio refused the API key" : connectorErrorMessage(error);
      return { configured: true, connected: false, accounts: [], lastError: this.lastError };
    }
  }

  /**
   * Starts a connection of a toolkit: the daemon opens the account with Composio and hands back
   * the address the person signs in at, in their own browser. Nothing is listened for: the
   * status of the account is read with `connectionStatus` instead.
   */
  async initiateConnection(input: { toolkit: string }): Promise<{ connectedAccountId: string; redirectUrl: string }> {
    const key = await this.requireKey();
    const toolkit = allowedToolkit(input.toolkit);
    const authConfigId = await this.authConfigId(key, toolkit);
    const body = await this.request(
      key,
      LINK_PATH,
      {
        method: "POST",
        headers: headers(key, { "content-type": "application/json" }),
        body: JSON.stringify({ auth_config_id: authConfigId, user_id: COMPOSIO_USER_ID }),
      },
      "Composio refused to start the sign-in",
    );
    const reply = parseLinkReply(body);
    if (!reply) {
      throw new ConnectorError("Composio answered a sign-in link that cannot be handed to a person");
    }
    // A connection may have appeared: the list kept for the status is stale.
    this.cache = null;
    return reply;
  }

  /** Where a connection stands, and the sign-in link to offer again while it is still pending. */
  async connectionStatus(
    connectedAccountId: string,
  ): Promise<{ status: ComposioAccount["status"]; redirectUrl: string | null }> {
    const key = await this.requireKey();
    const id = accountIdentifier(connectedAccountId);
    const body = await this.request(
      key,
      `${ACCOUNTS_PATH}/${id}`,
      { method: "GET", headers: headers(key) },
      "Composio could not be asked for the connection",
    );
    const row = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
    return { status: mapConnectionStatus(row.status), redirectUrl: redirectUrlOf(body) };
  }

  /** Forgets a connection on Composio: the tokens it holds for the toolkit go with it. */
  async disconnect(connectedAccountId: string): Promise<void> {
    const key = await this.requireKey();
    const id = accountIdentifier(connectedAccountId);
    await serviceRequest(
      this.fetcher,
      `${COMPOSIO_ORIGIN}${ACCOUNTS_PATH}/${id}`,
      { method: "DELETE", headers: headers(key) },
      { fallbackMessage: "Composio refused to forget the connection" },
    );
    this.cache = null;
  }

  /** The tools a toolkit offers, with the slug, the name and a line about each. */
  async listTools(input: { toolkit: string }): Promise<ComposioTool[]> {
    const key = await this.requireKey();
    const toolkit = allowedToolkit(input.toolkit);
    const body = await this.request(
      key,
      `${TOOLS_PATH}?toolkit_slug=${toolkit}`,
      { method: "GET", headers: headers(key) },
      "Composio could not list the tools",
    );
    return parseTools(body);
  }

  /**
   * Runs one tool of a toolkit for one connected account, with the arguments given. What comes
   * back is the data of Composio, or a refusal that says what went wrong and quotes no key.
   */
  async executeTool(input: {
    toolkit: string;
    tool: string;
    connectedAccountId: string;
    args: Record<string, unknown>;
  }): Promise<unknown> {
    const key = await this.requireKey();
    allowedToolkit(input.toolkit);
    if (!isComposioToolSlug(input.tool)) {
      throw new ConnectorError("The tool is not named as Composio names its slugs");
    }
    const id = accountIdentifier(input.connectedAccountId);
    const body = await this.request(
      key,
      `${TOOLS_PATH}/execute/${input.tool}`,
      {
        method: "POST",
        headers: headers(key, { "content-type": "application/json" }),
        body: JSON.stringify({ connected_account_id: id, arguments: input.args ?? {} }),
      },
      `Composio could not run ${input.tool}`,
    );
    if (body && typeof body === "object") {
      const row = body as Record<string, unknown>;
      if (row.successful === false || (row.error !== null && row.error !== undefined)) {
        throw new ConnectorError(serviceRefusal(body, `Composio could not run ${input.tool}`));
      }
    }
    return body;
  }

  /** The key of the project, or a refusal before anything is sent when there is none. */
  private async requireKey(): Promise<string> {
    const key = ((await this.host.apiKey()) ?? "").trim();
    if (!key) throw new ConnectorError("Composio is not configured: no API key");
    return key;
  }

  /**
   * One request to the API, on the literal origin: the answer is read as JSON, and an answer
   * that is not JSON is a refusal of its own. A failure quotes no key.
   */
  private async request(key: string, path: string, init: RequestInit, fallback: string): Promise<unknown> {
    const response = await serviceRequest(this.fetcher, `${COMPOSIO_ORIGIN}${path}`, init, {
      fallbackMessage: fallback,
    });
    const body = await readJsonBody(response);
    if (body === null) throw new ConnectorError(`${fallback}, and the answer cannot be read`);
    return body;
  }

  /**
   * The auth configuration a toolkit signs in with. Composio keeps a managed one for the OAuth
   * toolkits, so the person never has to paste a client secret of their own; the managed ones
   * are preferred, and an enabled one is required.
   */
  private async authConfigId(key: string, toolkit: string): Promise<string> {
    const body = await this.request(
      key,
      `${AUTH_CONFIGS_PATH}?toolkit_slug=${toolkit}`,
      { method: "GET", headers: headers(key) },
      "Composio could not be asked for the sign-in configuration",
    );
    const ids = parseAuthConfigIds(body);
    if (!ids.length) {
      throw new ConnectorError(`Composio holds no sign-in configuration for ${toolkit}`);
    }
    return ids[0]!;
  }
}
