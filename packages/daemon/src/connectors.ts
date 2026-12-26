/**
 * What reaches the assistant from outside the app, and what leaves it: the Telegram channel, the
 * Outlook connector, the other outside services (Linear, Notion, n8n, Composio, OpenConnector,
 * WhatsApp), ArtCraft and its helpers, the credential vault and the isolated browser. Each has
 * its own module for its requests; this service keeps their state in the daemon (the secrets in
 * the Keychain, the rest in the settings), answers their routes, lends their tools to the
 * assistant, looks at the mailbox from time to time, and sends the recap of a scheduled task that
 * has finished.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  OPEN_CONNECTOR_ADDED_MAX,
  craftApp,
  normalizeDigitsSetting,
  normalizeN8nBaseUrlSetting,
  splitTaskOutput,
  type ScheduleRecord,
  type ServerEvent,
  type SessionRecord,
  type ResolvedLanguage,
  type ThinnySettings,
} from "@thinnytt/shared";
import { foldSpoken } from "./assistant-confirmation";
import { foldFact } from "./assistant-memory";
import { DEFAULT_CRAFT_HOST, CraftService, emptyCraftHost, type CraftHelperInstaller, type CraftHost } from "./artcraft";
import { CraftInstaller } from "./artcraft-installer";
import { ConnectorError, connectorErrorMessage } from "./connector-error";
import { COMPOSIO_API_KEY_VAR, COMPOSIO_TOOLKITS, ComposioConnector } from "./composio-connector";
import { DaemonIntegrationTools } from "./integrations";
import { IsolatedBrowserService } from "./isolated-browser";
import type { AssistantSupervisor } from "./assistant";
import type { ThinnyOrchestrator } from "./orchestrator";
import { LINEAR_API_KEY_VAR, LinearConnector } from "./linear-connector";
import { N8N_API_KEY_VAR, N8N_BASE_URL_VAR, N8nConnector, validateN8nBaseUrl } from "./n8n-connector";
import { NOTION_TOKEN_VAR, NotionConnector } from "./notion-connector";
import { CONNECTED_WAY, bundledKnows, searchCatalog, type CatalogPage } from "./openconnector-catalog";
import {
  OPENCONNECTOR_ADMIN_TOKEN_VAR,
  OPENCONNECTOR_ORIGIN_VAR,
  OPENCONNECTOR_TOKEN_VAR,
  OpenConnectorConnector,
  isServiceId,
  validateOpenConnectorOrigin,
  type OpenConnectorConnection,
  type OpenConnectorService,
} from "./openconnector-connector";
import type { HostLookup } from "./public-host";
import {
  DRAFT_SYSTEM_PROMPT,
  NudgeService,
  NUDGE_MAX_MAILS,
  NUDGE_SYSTEM_PROMPT,
  PREPARE_DRAFT_MAX,
  draftRequest,
  heuristicVerdicts,
  nudgeRequest,
  parseDrafts,
  parseNudgeVerdicts,
  prepareMessage,
  type NudgeItem,
  type NudgeMail,
  type PreparedDraft,
} from "./nudges";
import { OUTLOOK_CLIENT_ID_VAR, OutlookConnector, isClientId, type OutlookMessage } from "./outlook-connector";
import { isValidSecretValue, MemorySecretStore, type SecretStore } from "./secrets";
import { isBotToken, TelegramChannel, type Fetcher, type TelegramChat } from "./telegram";
import { VaultService } from "./vault";
import {
  WHATSAPP_PHONE_NUMBER_ID_VAR,
  WHATSAPP_TOKEN_VAR,
  WhatsAppSender,
  isPhoneNumberId,
  normalizePhone,
} from "./whatsapp";
import {
  WRITING_STYLE_SAMPLE_MAX,
  WRITING_STYLE_SYSTEM_PROMPT,
  parseWritingStyle,
  styleSamples,
  writingStyleRequest,
} from "./writing-style";

export { OUTLOOK_CLIENT_ID_VAR };

/** A variable of the environment that gives the token of the Telegram bot, when it is set. */
export const TELEGRAM_TOKEN_VAR = "THINNY_TELEGRAM_BOT_TOKEN";
/** Conversations that wrote without being allowed, kept for the settings, at most. */
const UNKNOWN_KEEP = 20;
/** How often what is configured is read again, for the tools the model is offered. */
const REFRESH_TOOLS_MS = 5 * 60_000;
/** How long a runtime that could not list its services is left alone by the list and the search. */
const CATALOG_RETRY_MS = 30_000;

export interface ConnectorStores {
  /** The token of the Telegram bot. */
  telegram: SecretStore;
  /** The identifier of the application registered for Outlook. */
  outlookClient: SecretStore;
  /** What Outlook gave when signing in, renewed as needed. */
  outlookTokens: SecretStore;
  /** The personal API key of Linear. */
  linear: SecretStore;
  /** The internal integration token of Notion. */
  notion: SecretStore;
  /** The API key of the n8n instance. */
  n8n: SecretStore;
  /** The API key of Composio. */
  composio: SecretStore;
  /** The token of the OpenConnector runtime: the API key of OOMOL, or the token of a runtime of its own. */
  openconnector: SecretStore;
  /**
   * The administrator token of a runtime of the owner, which alone may manage its accounts. The
   * hosted gateway needs none: its key does everything.
   */
  openconnectorAdmin: SecretStore;
  /** The token of the WhatsApp Business application. */
  whatsapp: SecretStore;
}

export interface ConnectorsOptions {
  orchestrator: ThinnyOrchestrator;
  assistant: AssistantSupervisor;
  stores: ConnectorStores;
  env?: Record<string, string | undefined>;
  fetch?: Fetcher;
  /** How the name of a host is resolved before a request goes to it. The DNS when not given. */
  dnsLookup?: HostLookup;
  /** How long the channel waits before looking again without a token, or after a refusal. */
  idleMs?: number;
  /** What this Mac has for ArtCraft: given by a test. An isolated daemon gets a home of its own; the daemon of the owner, this Mac. */
  craftHost?: CraftHost;
  /** Installs and removes the helpers of ArtCraft: given by a test. None in an isolated daemon, the installer otherwise. */
  craftInstaller?: CraftHelperInstaller;
  /** Opens an app of ArtCraft: given by a test. `open` of the system otherwise. */
  craftOpen?: (bundle: string) => Promise<void>;
}

/** What a route answers: a status and a body. The server writes it as JSON. */
export interface ApiReply {
  status: number;
  body: unknown;
}

/** What "relance" asks: the task it names, or none when it says only "relance". Null for any other text. */
export function rerunRequest(text: string): { title: string | null } | null {
  const match = foldSpoken(text).match(/^relance(?:\s+(.*))?$/);
  if (!match) return null;
  // "relance le résumé" names "résumé": the article is not part of the title.
  const rest = (match[1] ?? "").trim().replace(/^(?:le|la|les|l|un|une)\s+/, "");
  return { title: rest || null };
}

/** What is answered to "relance": the task runs when it is named without doubt, else the tasks are named. */
export async function rerunReply(
  asked: { title: string | null },
  tasks: readonly ScheduleRecord[],
  launch: (task: ScheduleRecord) => Promise<boolean>,
): Promise<string> {
  if (tasks.length === 0) return "Aucune tâche planifiée.";
  const names = tasks.map((task) => task.title).join(", ");
  const started = async (task: ScheduleRecord) =>
    (await launch(task)) ? `Je relance « ${task.title} ».` : `Je n'ai pas pu relancer « ${task.title} ».`;
  if (asked.title === null) {
    // One task alone needs no name; several need the choice.
    return tasks.length > 1 ? `Laquelle : ${names} ?` : started(tasks[0]!);
  }
  const wanted = foldFact(asked.title);
  const matches = tasks.filter((task) => foldFact(task.title).includes(wanted));
  if (matches.length === 1) return started(matches[0]!);
  if (matches.length === 0) return `Aucune tâche ne s'appelle « ${asked.title} ». Voici celles qui existent : ${names}.`;
  return `Plusieurs tâches portent ce nom : ${matches.map((task) => task.title).join(", ")}.`;
}

/** The connectors of the daemon: their routes, their state, and what they send. */
export class ConnectorsService {
  readonly telegram: TelegramChannel;
  readonly outlook: OutlookConnector;
  readonly linear: LinearConnector;
  readonly notion: NotionConnector;
  readonly n8n: N8nConnector;
  readonly composio: ComposioConnector;
  readonly openconnector: OpenConnectorConnector;
  readonly whatsapp: WhatsAppSender;
  readonly vault: VaultService;
  /** ArtCraft: where the helpers stand, the installs, and the servers a session of the built-in agent carries. */
  readonly craft: CraftService;
  /** The tools the outside services lend to the assistant, as the supervisor takes them. */
  readonly tools: DaemonIntegrationTools;
  /** What looks at the mailbox from time to time and says what needs the owner. */
  readonly nudges: NudgeService;
  private readonly browsers = new Map<"chrome" | "docker", IsolatedBrowserService>();
  private readonly env: Record<string, string | undefined>;
  /** The home of ArtCraft made for an isolated daemon: removed when the service stops. */
  private readonly ownCraftHome: string | null;
  private readonly unknown = new Map<number, { id: number; name: string; at: string }>();
  /** The sessions where a scheduled task has a turn running, with the title of that task. */
  private readonly awaited = new Map<string, string>();
  private readonly unsubscribe: () => void;
  private readonly refreshTimer: ReturnType<typeof setInterval> | null;
  private lastError: string | null = null;
  private lastBrowserError: string | null = null;
  /** When the list of the services may ask the runtime again, after it could not be reached or could not list them. */
  private catalogRetryAt = 0;

  constructor(private readonly options: ConnectorsOptions) {
    this.env = options.env ?? process.env;
    this.telegram = new TelegramChannel(
      {
        token: async () => this.telegramToken(),
        allowedChats: () => this.allowedChats(),
        answer: (text) => this.answer(text),
        unknownChat: (chat) => this.noteUnknown(chat),
      },
      {
        fetch: options.fetch,
        idleMs: options.idleMs,
        onError: (error) => {
          this.lastError = String(error instanceof Error ? error.message : error).slice(0, 120);
        },
      },
    );
    this.outlook = new OutlookConnector(
      {
        clientId: async () => this.outlookClientId(),
        clientIdFromEnv: () => Boolean(this.env[OUTLOOK_CLIENT_ID_VAR]?.trim()),
        refreshToken: () => this.options.stores.outlookTokens.get(),
        refreshTokenSaved: () => this.options.stores.outlookTokens.saved(),
        saveRefreshToken: (value) => this.options.stores.outlookTokens.set(value),
        clearRefreshToken: () => this.options.stores.outlookTokens.delete(),
      },
      { fetch: options.fetch, pollDelayMs: options.idleMs },
    );
    const { stores } = options;
    // Each service reads its key at each request: a variable of the launch wins, as for Telegram.
    this.linear = new LinearConnector(
      { apiKey: async () => this.serviceKey(LINEAR_API_KEY_VAR, stores.linear) },
      { fetch: options.fetch },
    );
    this.notion = new NotionConnector(
      { token: async () => this.serviceKey(NOTION_TOKEN_VAR, stores.notion) },
      { fetch: options.fetch },
    );
    this.n8n = new N8nConnector(
      {
        apiKey: async () => this.serviceKey(N8N_API_KEY_VAR, stores.n8n),
        // The settings hold n8n Cloud only; a variable of the launch (any public host) is read by the connector itself.
        baseUrl: async () => options.orchestrator.db.getSettings().n8nBaseUrl || null,
      },
      { fetch: options.fetch, env: this.env, dnsLookup: options.dnsLookup },
    );
    this.composio = new ComposioConnector(
      { apiKey: async () => this.serviceKey(COMPOSIO_API_KEY_VAR, stores.composio) },
      { fetch: options.fetch },
    );
    // The origin of the settings is the one typed there; a variable of the launch is read by the connector itself.
    this.openconnector = new OpenConnectorConnector(
      {
        token: async () => this.serviceKey(OPENCONNECTOR_TOKEN_VAR, stores.openconnector),
        adminToken: async () => this.serviceKey(OPENCONNECTOR_ADMIN_TOKEN_VAR, stores.openconnectorAdmin),
        origin: async () => options.orchestrator.db.getSettings().openConnectorOrigin || null,
      },
      { fetch: options.fetch, env: this.env, dnsLookup: options.dnsLookup },
    );
    this.whatsapp = new WhatsAppSender(
      {
        token: async () => this.serviceKey(WHATSAPP_TOKEN_VAR, stores.whatsapp),
        phoneNumberId: async () => options.orchestrator.db.getSettings().whatsappPhoneNumberId || null,
      },
      { fetch: options.fetch },
    );
    this.vault = new VaultService(options.orchestrator.db, {
      computerUse: options.orchestrator.computerUse,
      // An isolated daemon keeps its vault in memory too: a test never writes the Keychain of the machine.
      openStore:
        options.stores.telegram instanceof MemorySecretStore
          ? () => new MemorySecretStore()
          : undefined,
    });
    // An isolated daemon (a test, a copy of a base) looks at a home of its own: it finds none of
    // the apps and the helpers of this Mac, and installs none. The daemon of the owner gets this Mac.
    const isolated = options.stores.telegram instanceof MemorySecretStore;
    this.ownCraftHome = isolated && !options.craftHost ? mkdtempSync(join(tmpdir(), "thinny-artcraft-")) : null;
    const craftHost = options.craftHost ?? (this.ownCraftHome ? emptyCraftHost(this.ownCraftHome) : DEFAULT_CRAFT_HOST);
    this.craft = new CraftService({
      settings: () => options.orchestrator.db.getSettings(),
      // The folders of the projects are always folders a call may touch.
      projectPaths: () => options.orchestrator.db.listProjects().map((project) => project.path),
      host: craftHost,
      installer: options.craftInstaller ?? (isolated ? undefined : new CraftInstaller({ home: craftHost.home })),
      openBundle: options.craftOpen,
      // Once an install ended, what the assistant is lent is read again.
      settled: () => this.tools.refreshCraft(),
    });
    this.tools = new DaemonIntegrationTools({
      linear: this.linear,
      notion: this.notion,
      n8n: this.n8n,
      composio: this.composio,
      openconnector: this.openconnector,
      vault: this.vault,
      artcraft: this.craft,
      browser: (runner) => this.browserFor(runner),
      settings: () => options.orchestrator.db.getSettings(),
    });
    options.assistant.integrations = this.tools;
    options.assistant.preparer = (language) => this.prepareDay(language);
    this.nudges = new NudgeService({
      settings: () => options.orchestrator.db.getSettings(),
      readInbox: async (inboxOptions) => {
        try {
          return await this.outlook.readInbox(inboxOptions);
        } catch (error) {
          throw new Error(connectorErrorMessage(error));
        }
      },
      askModel: (system, user, maxTokens) => options.assistant.askModelText(system, user, maxTokens),
      announce: (text) => options.assistant.announce(text, { language: this.uiLanguage() }),
      language: () => this.uiLanguage(),
    });
    this.unsubscribe = options.orchestrator.onEvent((event) => this.onEvent(event));
    // Only the turn a scheduled task starts ends on the channel: a conversation typed in the
    // session of that task stays on the screen.
    options.orchestrator.onScheduledTurn = (session, schedule) => {
      this.awaited.set(session.id, schedule.title);
    };
    options.assistant.inboxReader = (opts) => this.readOutlookInbox(opts);
    void this.tools.refresh();
    this.refreshTimer = setInterval(() => void this.tools.refresh(), REFRESH_TOOLS_MS);
    this.refreshTimer.unref?.();
  }

  start(): void {
    this.telegram.start();
    this.nudges.start();
  }

  async stop(): Promise<void> {
    this.nudges.stop();
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    await this.telegram.stop();
    await this.outlook.stop();
    for (const browser of this.browsers.values()) {
      await browser.close();
    }
    // The helpers of ArtCraft end with the daemon.
    await this.craft.stop();
    if (this.ownCraftHome) rmSync(this.ownCraftHome, { recursive: true, force: true });
    this.unsubscribe();
  }

  /** What the last failed poll said, without the token. */
  lastTelegramError(): string | null {
    return this.lastError;
  }

  /** Reads again what the assistant is lent of ArtCraft: called after a patch of its settings. */
  refreshCraft(): void {
    this.tools.refreshCraft();
  }

  /**
   * Answers a request of the connectors, or null when the path is not one of theirs: the server
   * then goes on with its own routes.
   */
  async handleApi(
    method: string,
    pathname: string,
    readBody: () => Promise<Record<string, unknown>>,
    searchParams?: URLSearchParams,
  ): Promise<ApiReply | null> {
    const vaultReply = await this.vault.handleApi(method, pathname, readBody);
    if (vaultReply) return vaultReply;
    if (pathname === "/api/connectors/services" && method === "GET") {
      return { status: 200, body: await this.servicesStatus() };
    }
    if (pathname === "/api/connectors/linear" && method === "GET") {
      return { status: 200, body: await this.keyStatus("linear", LINEAR_API_KEY_VAR, await this.linear.status(), this.options.stores.linear) };
    }
    if (pathname === "/api/connectors/linear/token") {
      return this.keyRoute(method, readBody, this.options.stores.linear, "Linear");
    }
    if (pathname === "/api/connectors/notion" && method === "GET") {
      return { status: 200, body: await this.keyStatus("notion", NOTION_TOKEN_VAR, await this.notion.status(), this.options.stores.notion) };
    }
    if (pathname === "/api/connectors/notion/token") {
      return this.keyRoute(method, readBody, this.options.stores.notion, "Notion");
    }
    if (pathname === "/api/connectors/n8n" && method === "GET") {
      return { status: 200, body: await this.n8nStatus() };
    }
    if (pathname === "/api/connectors/n8n/token") {
      return this.keyRoute(method, readBody, this.options.stores.n8n, "n8n");
    }
    if (pathname === "/api/connectors/n8n/url" && (method === "PUT" || method === "DELETE")) {
      if (method === "DELETE") {
        this.options.orchestrator.db.updateSettings({ n8nBaseUrl: "" });
        await this.tools.refresh();
        return { status: 200, body: await this.n8nStatus() };
      }
      const raw = String((await readBody()).url ?? "");
      // Only n8n Cloud comes from the settings: another host goes through the environment of the daemon.
      let canonical: string;
      try {
        canonical = validateN8nBaseUrl(raw);
      } catch (error) {
        return { status: 400, body: { error: connectorErrorMessage(error) } };
      }
      this.options.orchestrator.db.updateSettings({ n8nBaseUrl: normalizeN8nBaseUrlSetting(canonical) });
      await this.tools.refresh();
      return { status: 200, body: await this.n8nStatus() };
    }
    if (pathname === "/api/connectors/composio" && method === "GET") {
      return { status: 200, body: await this.keyStatus("composio", COMPOSIO_API_KEY_VAR, await this.composio.status(), this.options.stores.composio) };
    }
    if (pathname === "/api/connectors/composio/key") {
      return this.keyRoute(method, readBody, this.options.stores.composio, "Composio");
    }
    if (pathname === "/api/connectors/composio/connections" && method === "POST") {
      const toolkit = String((await readBody()).toolkit ?? "").toLowerCase();
      if (!(COMPOSIO_TOOLKITS as readonly string[]).includes(toolkit)) {
        return { status: 400, body: { error: "Service refused" } };
      }
      try {
        // The owner signs in to their own account in their own browser: nothing comes back to this machine.
        return { status: 200, body: await this.composio.initiateConnection({ toolkit }) };
      } catch (error) {
        return { status: /not configured|no .*key/i.test(connectorErrorMessage(error)) ? 409 : 502, body: { error: connectorErrorMessage(error) } };
      }
    }
    // A connected account is named by a short token of letters, digits, "_" and "-": nothing else enters the path.
    const connection = pathname.match(/^\/api\/connectors\/composio\/connections\/([A-Za-z0-9_-]{4,200})$/);
    if (connection && connection[1]) {
      const connectedAccountId = connection[1];
      if (method === "GET") {
        try {
          return { status: 200, body: await this.composio.connectionStatus(connectedAccountId) };
        } catch (error) {
          return { status: 502, body: { error: connectorErrorMessage(error) } };
        }
      }
      if (method === "DELETE") {
        try {
          await this.composio.disconnect(connectedAccountId);
        } catch (error) {
          return { status: 502, body: { error: connectorErrorMessage(error) } };
        }
        await this.tools.refresh();
        return { status: 200, body: await this.composio.status() };
      }
    }
    if (pathname === "/api/connectors/openconnector" && method === "GET") {
      return { status: 200, body: await this.openConnectorStatus() };
    }
    if (pathname === "/api/connectors/openconnector/token") {
      const answer = await this.keyRoute(method, readBody, this.options.stores.openconnector, "OpenConnector");
      // The list of the services asks the runtime again at once: a pause never covers a change of the token.
      this.catalogRetryAt = 0;
      return answer;
    }
    if (pathname === "/api/connectors/openconnector-admin/token") {
      return this.keyRoute(method, readBody, this.options.stores.openconnectorAdmin, "OpenConnector admin");
    }
    if (pathname === "/api/connectors/openconnector/origin" && (method === "PUT" || method === "DELETE")) {
      // Another runtime, or none: the list of the services asks it again at once.
      this.catalogRetryAt = 0;
      if (method === "DELETE") {
        this.options.orchestrator.db.updateSettings({ openConnectorOrigin: "" });
        return { status: 200, body: await this.openConnectorStatus() };
      }
      // A public https origin and nothing more: the runtime of the owner, or nothing.
      let canonical: string;
      try {
        canonical = validateOpenConnectorOrigin(String((await readBody()).url ?? ""));
      } catch (error) {
        return { status: 400, body: { error: connectorErrorMessage(error) } };
      }
      this.options.orchestrator.db.updateSettings({ openConnectorOrigin: canonical });
      return { status: 200, body: await this.openConnectorStatus() };
    }
    if (pathname === "/api/connectors/openconnector/mutating" && method === "PUT") {
      const { allowed } = await readBody();
      if (typeof allowed !== "boolean") return { status: 400, body: { error: "Refused" } };
      this.options.orchestrator.db.updateSettings({ openConnectorMutatingAllowed: allowed });
      return { status: 200, body: await this.openConnectorStatus() };
    }
    // A service is named as the catalog names it, in lower case: nothing else enters a path or the settings.
    const addedService = pathname.match(/^\/api\/connectors\/openconnector\/services\/([a-z0-9_-]{1,100})$/);
    if (addedService && addedService[1] && (method === "PUT" || method === "DELETE")) {
      return this.setOpenConnectorAdded(addedService[1], method === "PUT");
    }
    if (pathname === "/api/connectors/openconnector/catalog" && method === "GET") {
      return { status: 200, body: await this.openConnectorCatalog(searchParams) };
    }
    if (pathname === "/api/connectors/openconnector/connections" && method === "GET") {
      return this.openConnectorCall(async () => ({ accounts: await this.openconnector.listConnections() }));
    }
    if (pathname === "/api/connectors/openconnector/connections" && method === "POST") {
      const body = await readBody();
      const service = String(body.service ?? "").trim();
      // A service is named as the runtime names it: nothing else enters a path.
      if (!isServiceId(service)) return { status: 400, body: { error: "Service refused" } };
      if (body.authType === "api_key") {
        // The key of the provider goes from this request to the runtime, once: nothing here keeps it.
        const apiKey = String(body.apiKey ?? "").trim();
        if (!apiKey) return { status: 400, body: { error: "Key refused" } };
        const reply = await this.openConnectorCall(async () => ({
          connection: await this.openconnector.connectApiKey({ service, apiKey }),
        }));
        if (reply.status === 200) await this.tools.refresh();
        return reply;
      }
      // The owner signs in to their own account in their own browser: nothing comes back to this machine.
      if (body.authType !== undefined && body.authType !== "oauth2") {
        return { status: 400, body: { error: "This way of connecting a service is not handled: api_key or oauth2" } };
      }
      return this.openConnectorCall(async () => {
        const started = await this.openconnector.connectOAuth({ service });
        return { authorizationUrl: started.authorizationUrl, connectionRequestId: started.connectionRequestId, expiresAt: started.expiresAt };
      });
    }
    // A request of connection is named by letters, digits, "_" and "-": nothing else enters the path.
    const connectionRequest = pathname.match(/^\/api\/connectors\/openconnector\/connections\/requests\/([A-Za-z0-9_-]{8,200})$/);
    if (connectionRequest && connectionRequest[1] && method === "GET") {
      return this.openConnectorCall(() => this.openconnector.connectionRequest(connectionRequest[1]));
    }
    if (pathname === "/api/connectors/artcraft") {
      if (method !== "GET") return { status: 405, body: { error: "Method not allowed" } };
      return { status: 200, body: this.craft.status() };
    }
    // An app is named as the catalog names it, an action as the routes have them: nothing else enters a path.
    const craftAction = pathname.match(/^\/api\/connectors\/artcraft\/apps\/([a-z0-9-]{1,40})\/(install|verify|open)$/);
    if (craftAction && craftAction[1] && craftAction[2]) {
      return this.craftRoute(craftAction[1], craftAction[2], method);
    }
    if (pathname === "/api/connectors/whatsapp" && method === "GET") {
      return { status: 200, body: await this.whatsappStatus() };
    }
    if (pathname === "/api/connectors/whatsapp/token") {
      return this.keyRoute(method, readBody, this.options.stores.whatsapp, "WhatsApp");
    }
    if (pathname === "/api/connectors/whatsapp/number" && (method === "PUT" || method === "DELETE")) {
      const body = method === "PUT" ? await readBody() : {};
      const patch: Partial<ThinnySettings> = {};
      if (typeof body.phoneNumberId === "string") {
        const digits = normalizeDigitsSetting(body.phoneNumberId, 30);
        if (digits && !isPhoneNumberId(digits)) return { status: 400, body: { error: "Phone number ID refused" } };
        patch.whatsappPhoneNumberId = digits;
      }
      if (typeof body.recipient === "string") {
        const digits = normalizeDigitsSetting(body.recipient, 15);
        if (digits && !normalizePhone("+" + digits)) return { status: 400, body: { error: "Recipient refused" } };
        patch.whatsappRecipient = digits;
      }
      if (typeof body.recaps === "boolean") patch.whatsappRecaps = body.recaps;
      this.options.orchestrator.db.updateSettings(patch);
      return { status: 200, body: await this.whatsappStatus() };
    }
    if (pathname === "/api/connectors/outlook/style" && method === "POST") {
      const apply = (await readBody()).apply === true;
      try {
        return { status: 200, body: await this.learnWritingStyle(apply) };
      } catch (error) {
        return { status: 502, body: { error: connectorErrorMessage(error) } };
      }
    }
    if (pathname === "/api/connectors/browser" && method === "GET") {
      return { status: 200, body: this.browserStatus() };
    }
    if (pathname === "/api/connectors/browser" && method === "DELETE") {
      await this.browserFor(this.options.orchestrator.db.getSettings().isolatedBrowserRunner).close();
      return { status: 200, body: this.browserStatus() };
    }
    if (pathname === "/api/connectors/telegram" && method === "GET") {
      return { status: 200, body: await this.telegramStatus() };
    }
    if (pathname === "/api/connectors/telegram/token" && (method === "PUT" || method === "DELETE")) {
      if (method === "PUT") {
        const value = String((await readBody()).value ?? "").trim();
        if (!isBotToken(value)) return { status: 400, body: { error: "Token refused", saved: false } };
        try {
          await this.options.stores.telegram.set(value);
        } catch {
          return { status: 500, body: { error: "Keychain unavailable", saved: false } };
        }
        this.lastError = null;
        return { status: 200, body: { saved: true } };
      }
      await this.options.stores.telegram.delete();
      this.lastError = null;
      return { status: 200, body: { saved: false } };
    }
    if (pathname === "/api/connectors/telegram/chats" && (method === "POST" || method === "DELETE")) {
      const { chatId } = await readBody();
      if (typeof chatId !== "number" || !Number.isInteger(chatId)) {
        return { status: 400, body: { error: "Conversation refused" } };
      }
      const current = this.allowedChats();
      this.unknown.delete(chatId);
      const chats = method === "POST" ? (current.includes(chatId) ? current : [...current, chatId]) : current.filter((id) => id !== chatId);
      this.options.orchestrator.db.updateSettings({ telegramChats: chats });
      return { status: 200, body: { chats } };
    }
    if (pathname === "/api/connectors/outlook" && method === "GET") {
      return { status: 200, body: await this.outlook.status() };
    }
    if (pathname === "/api/connectors/outlook" && method === "DELETE") {
      await this.outlook.disconnect();
      return { status: 200, body: { connected: false } };
    }
    if (pathname === "/api/connectors/outlook/client" && (method === "PUT" || method === "DELETE")) {
      if (method === "PUT") {
        const value = String((await readBody()).value ?? "").trim();
        if (!isClientId(value)) return { status: 400, body: { error: "Client ID refused", saved: false } };
        try {
          await this.options.stores.outlookClient.set(value);
        } catch {
          return { status: 500, body: { error: "Keychain unavailable", saved: false } };
        }
        return { status: 200, body: { saved: true } };
      }
      await this.outlook.disconnect();
      await this.options.stores.outlookClient.delete();
      return { status: 200, body: { saved: false } };
    }
    if (pathname === "/api/connectors/outlook/signin" && method === "POST") {
      try {
        const devicePrompt = await this.outlook.startSignIn();
        return { status: 200, body: { devicePrompt } };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Outlook sign-in failed";
        const status = message.includes("not configured") ? 400 : 502;
        return { status, body: { error: message } };
      }
    }
    if (pathname === "/api/connectors/outlook/inbox" && method === "GET") {
      const rawLimit = searchParams?.get("limit");
      const limit = rawLimit ? Number(rawLimit) : undefined;
      const unreadOnly = searchParams?.get("unreadOnly") === "true";
      const result = await this.readOutlookInbox({
        limit: Number.isFinite(limit) ? limit : undefined,
        unreadOnly,
      });
      if (!result.ok) {
        const notReady =
          result.error.includes("not connected") ||
          result.error.includes("expired") ||
          result.error.includes("not configured");
        return { status: notReady ? 409 : 502, body: { error: result.error } };
      }
      return { status: 200, body: { messages: result.messages } };
    }
    return null;
  }

  /**
   * The recap of a task that just finished: on Telegram, to each allowed conversation, and on
   * WhatsApp, to the one number of the owner. How many were sent.
   */
  async notifyText(text: string): Promise<number> {
    if (!this.options.orchestrator.db.getSettings().telegramRecaps) return 0;
    let sent = 0;
    for (const chatId of this.allowedChats()) {
      if (await this.telegram.send(chatId, text)) sent++;
    }
    return sent;
  }

  async sendRecap(sessionId: string, title: string): Promise<number> {
    const settings = this.options.orchestrator.db.getSettings();
    if (!settings.telegramRecaps && !settings.whatsappRecaps) return 0;
    const session = this.options.orchestrator.db.getSession(sessionId);
    if (!session) return 0;
    const text = this.recapText(title, session);
    let sent = 0;
    if (settings.telegramRecaps) {
      for (const chatId of this.allowedChats()) {
        if (await this.telegram.send(chatId, text)) sent += 1;
      }
    }
    if (settings.whatsappRecaps && settings.whatsappRecipient) {
      if (await this.whatsapp.send(settings.whatsappRecipient, text)) sent += 1;
    }
    return sent;
  }

  private async serviceKey(envVar: string, store: SecretStore): Promise<string | null> {
    // A variable of the launch wins: a key entered in the settings then stays unused.
    return this.env[envVar]?.trim() || (await store.get());
  }

  /** Saves or removes, in the Keychain, the key of a service. A key is one line, checked before it is kept. */
  private async keyRoute(
    method: string,
    readBody: () => Promise<Record<string, unknown>>,
    store: SecretStore,
    label: string,
  ): Promise<ApiReply> {
    if (method !== "PUT" && method !== "DELETE") return { status: 405, body: { error: "Method not allowed" } };
    if (method === "PUT") {
      const value = String((await readBody()).value ?? "").trim();
      if (!isValidSecretValue(value)) return { status: 400, body: { error: `${label} key refused`, saved: false } };
      try {
        await store.set(value);
      } catch {
        return { status: 500, body: { error: "Keychain unavailable", saved: false } };
      }
      await this.tools.refresh();
      return { status: 200, body: { saved: true } };
    }
    await store.delete();
    await this.tools.refresh();
    return { status: 200, body: { saved: false } };
  }

  /** What the settings show of a service that opens with a key: its state, and where its key comes from. */
  private async keyStatus(
    name: string,
    envVar: string,
    status: unknown,
    store: SecretStore,
  ): Promise<Record<string, unknown>> {
    const keyFromEnv = Boolean(this.env[envVar]?.trim());
    const keySaved = keyFromEnv || (await store.saved());
    const base = status && typeof status === "object" ? (status as Record<string, unknown>) : {};
    return { ...base, name, keySaved, keyFromEnv, envVar };
  }

  /**
   * What the page Plugins does to a Craft app: installs or removes its helper, asks its
   * handshake, opens the app. These are clicks of the owner on a route of the settings, with the
   * bearer of the daemon as every route: the assistant has no tool that lends them.
   */
  private async craftRoute(id: string, action: string, method: string): Promise<ApiReply> {
    const methods = action === "install" ? ["POST", "DELETE"] : ["POST"];
    if (!methods.includes(method)) return { status: 405, body: { error: "Method not allowed" } };
    const app = craftApp(id);
    if (!app) {
      return { status: 404, body: { error: `"${id}" is not one of the Craft apps of ArtCraft.`, code: "craft_not_found" } };
    }
    if (action === "open") {
      const opened = await this.craft.openApp(id);
      if (opened?.opened) return { status: 200, body: { opened: true, bundle: opened.bundle } };
      // The apps themselves are never installed by ThinnyTT: the row of an app opens its page.
      return opened?.error
        ? { status: 502, body: { error: opened.error, code: "craft_open_failed" } }
        : {
            status: 409,
            body: { error: `The app ${app.name} is not in the folders of the applications of this Mac.`, code: "craft_no_bundle" },
          };
    }
    // What the assistant is lent follows at once: a helper may stand now, or have gone.
    const row =
      action === "verify" ? await this.craft.verify(id) : method === "DELETE" ? await this.craft.remove(id) : this.craft.install(id);
    this.tools.refreshCraft();
    return { status: 200, body: row };
  }

  private async n8nStatus(): Promise<Record<string, unknown>> {
    const status = await this.keyStatus("n8n", N8N_API_KEY_VAR, await this.n8n.status(), this.options.stores.n8n);
    const settings = this.options.orchestrator.db.getSettings();
    return {
      ...status,
      urlSaved: settings.n8nBaseUrl !== "",
      urlFromEnv: Boolean(this.env[N8N_BASE_URL_VAR]?.trim()),
      savedUrl: settings.n8nBaseUrl,
    };
  }

  private async whatsappStatus(): Promise<Record<string, unknown>> {
    const status = await this.keyStatus("whatsapp", WHATSAPP_TOKEN_VAR, await this.whatsapp.status(), this.options.stores.whatsapp);
    const settings = this.options.orchestrator.db.getSettings();
    return {
      ...status,
      phoneNumberId: settings.whatsappPhoneNumberId,
      recipient: settings.whatsappRecipient,
      recaps: settings.whatsappRecaps,
      phoneNumberIdFromEnv: Boolean(this.env[WHATSAPP_PHONE_NUMBER_ID_VAR]?.trim()),
    };
  }

  /**
   * Asks OpenConnector something it can refuse: the answer, or its refusal with the status that
   * fits it and its code. The code is the one the connector or the runtime gives: 409 when nothing
   * is configured or the runtime wants its administrator token (the settings have a place for
   * each), 401 when a token was refused, 502 for the rest.
   */
  private async openConnectorCall<T>(ask: () => Promise<T>): Promise<ApiReply> {
    try {
      return { status: 200, body: await ask() };
    } catch (error) {
      const message = connectorErrorMessage(error);
      const code = error instanceof ConnectorError ? error.code : null;
      if (code === "not_configured" || code === "admin_token_required") {
        return { status: 409, body: { error: message, code } };
      }
      if (code === "admin_token_refused" || code === "runtime_token_refused") {
        return { status: 401, body: { error: message, code } };
      }
      return { status: 502, body: code ? { error: message, code } : { error: message } };
    }
  }

  /**
   * A page of the services of OpenConnector, for the list and the search of the settings. The
   * bundled list answers before any token is saved; once the runtime answers, its rows come over
   * it. A runtime out of reach, or that cannot list its services, leaves the bundled list and is
   * not asked again for half a minute: a search asks a page at every word, and none waits for a
   * runtime that says nothing. The filter of the accounts connected reads them, and answers nothing
   * when they cannot be read. The filter of the services added reads the settings alone.
   */
  private async openConnectorCatalog(searchParams: URLSearchParams | null | undefined): Promise<CatalogPage> {
    const asked = (name: string, fallback: number, max: number): number => {
      const parsed = Number.parseInt(searchParams?.get(name) ?? "", 10);
      return Number.isFinite(parsed) ? Math.min(Math.max(parsed, 0), max) : fallback;
    };
    const way = searchParams?.get("way") ?? "";
    // A runtime that could not be reached just now is left alone.
    const status = Date.now() >= this.catalogRetryAt ? await this.openconnector.status() : null;
    if (status && !status.connected) this.catalogRetryAt = Date.now() + CATALOG_RETRY_MS;
    let runtime: OpenConnectorService[] | null = null;
    if (status?.connected) {
      try {
        runtime = await this.openconnector.listServices("");
      } catch {
        this.catalogRetryAt = Date.now() + CATALOG_RETRY_MS;
      }
    }
    let connected: string[] = [];
    if (way === CONNECTED_WAY && status?.connected) {
      try {
        connected = (await this.openconnector.listConnections()).map((account) => account.service);
      } catch {
        // Nothing is connected as far as the filter can say.
      }
    }
    return searchCatalog(runtime, {
      q: searchParams?.get("q") ?? "",
      way,
      scenario: searchParams?.get("scenario") ?? "",
      offset: asked("offset", 0, 1_000_000),
      limit: asked("limit", 60, 200),
      connected,
      // Each row says whether the owner added it, and the way "added" keeps those alone.
      added: this.options.orchestrator.db.getSettings().openConnectorAdded,
    });
  }

  /**
   * Whether a list knows a service: the one carried in the app, or else the one of the runtime
   * when it answers (a newer runtime may list a service the bundled list does not know yet).
   * Nothing else is ever marked: the assistant is told these ids, and the settings show them.
   */
  private async knownOpenConnectorService(service: string): Promise<boolean> {
    if (bundledKnows(service)) return true;
    const connected = await this.openconnector.status().then(
      (status) => status.connected,
      () => false,
    );
    if (!connected) return false;
    return this.openconnector.listServices("").then(
      (rows) => rows.some((row) => row.service === service),
      () => false,
    );
  }

  /**
   * Adds a service to those the owner added, or takes it out. The mark is the owner's alone: an
   * account connects as before, and a connection never marks. The answer is the list of the marks
   * and nothing else, so that a runtime out of reach never holds back a click of the settings: the
   * runtime is asked only for a service the bundled list does not know. The list is read again
   * after it was asked, so that two changes at the same time both stay.
   */
  private async setOpenConnectorAdded(service: string, add: boolean): Promise<ApiReply> {
    if (add && !(await this.knownOpenConnectorService(service))) {
      return { status: 400, body: { error: "Service unknown", code: "service_unknown" } };
    }
    const db = this.options.orchestrator.db;
    const current = db.getSettings().openConnectorAdded;
    let added = current;
    if (add && !current.includes(service)) {
      if (current.length >= OPEN_CONNECTOR_ADDED_MAX) return { status: 400, body: { error: "Too many services added", code: "added_full" } };
      added = [...current, service];
    } else if (!add && current.includes(service)) {
      added = current.filter((id) => id !== service);
    }
    if (added !== current) db.updateSettings({ openConnectorAdded: added });
    return { status: 200, body: { added } };
  }

  /**
   * What the settings show of OpenConnector: its state, where its token and its origin come from,
   * whether the actions that modify are allowed, the services the owner added, and its accounts
   * when they can be read.
   */
  private async openConnectorStatus(): Promise<Record<string, unknown>> {
    const status = await this.openconnector.status();
    const base = await this.keyStatus("openconnector", OPENCONNECTOR_TOKEN_VAR, status, this.options.stores.openconnector);
    const settings = this.options.orchestrator.db.getSettings();
    let accounts: OpenConnectorConnection[] | null = null;
    let accountError: string | null = null;
    if (status.connected) {
      try {
        accounts = await this.openconnector.listConnections();
      } catch (error) {
        accountError = connectorErrorMessage(error);
      }
    }
    const adminFromEnv = Boolean(this.env[OPENCONNECTOR_ADMIN_TOKEN_VAR]?.trim());
    const adminKeySaved = adminFromEnv || (await this.options.stores.openconnectorAdmin.saved());
    return {
      ...base,
      originSaved: settings.openConnectorOrigin !== "",
      originFromEnv: Boolean(this.env[OPENCONNECTOR_ORIGIN_VAR]?.trim()),
      savedOrigin: settings.openConnectorOrigin,
      adminKeySaved,
      adminKeyFromEnv: adminFromEnv,
      mutatingAllowed: settings.openConnectorMutatingAllowed,
      added: settings.openConnectorAdded,
      accounts,
      accountError,
    };
  }

  /** The isolated browser of a runner, made the first time it is asked for. Nothing starts until a page opens. */
  private browserFor(runner: "chrome" | "docker"): IsolatedBrowserService {
    const existing = this.browsers.get(runner);
    if (existing) return existing;
    const created = new IsolatedBrowserService({ runner });
    created.onEvent = (event) => {
      if (event.type === "error") this.lastBrowserError = event.message ?? "The isolated browser failed";
      if (event.type === "opened") this.lastBrowserError = null;
    };
    this.browsers.set(runner, created);
    return created;
  }

  private browserStatus(): Record<string, unknown> {
    const settings = this.options.orchestrator.db.getSettings();
    return {
      ...this.browserFor(settings.isolatedBrowserRunner).status(),
      enabled: settings.isolatedBrowserEnabled,
      runner: settings.isolatedBrowserRunner,
      lastError: this.lastBrowserError,
    };
  }

  /** Everything the settings of the outside services show, in one answer. */
  private async servicesStatus(): Promise<Record<string, unknown>> {
    const [linear, notion, composio, whatsapp] = await Promise.all([
      this.linear.status(),
      this.notion.status(),
      this.composio.status(),
      this.whatsapp.status(),
    ]);
    const [linearKey, notionKey, composioKey, n8n, whatsappFull, openconnector] = await Promise.all([
      this.keyStatus("linear", LINEAR_API_KEY_VAR, linear, this.options.stores.linear),
      this.keyStatus("notion", NOTION_TOKEN_VAR, notion, this.options.stores.notion),
      this.keyStatus("composio", COMPOSIO_API_KEY_VAR, composio, this.options.stores.composio),
      this.n8nStatus(),
      this.keyStatus("whatsapp", WHATSAPP_TOKEN_VAR, whatsapp, this.options.stores.whatsapp),
      this.openConnectorStatus(),
    ]);
    const settings = this.options.orchestrator.db.getSettings();
    return {
      linear: linearKey,
      notion: notionKey,
      n8n,
      composio: composioKey,
      openconnector,
      whatsapp: {
        ...whatsappFull,
        phoneNumberId: settings.whatsappPhoneNumberId,
        recipient: settings.whatsappRecipient,
        recaps: settings.whatsappRecaps,
      },
      browser: this.browserStatus(),
      nudges: { enabled: settings.automaticPreparation, lastRun: this.nudges.lastRun() },
      tools: this.tools.schemas().map((tool) => tool.name),
    };
  }

  /**
   * The writing style of the owner, read from the emails they sent: the samples go to the model
   * of the assistant, the portrait comes back cleaned, and goes into the settings when asked.
   */
  private async learnWritingStyle(apply: boolean): Promise<{ style: string; sampled: number }> {
    const sent = await this.outlook.readSentItems({ limit: WRITING_STYLE_SAMPLE_MAX });
    const samples = styleSamples(sent);
    if (samples.length === 0) throw new Error("No sent email to learn from");
    const answer = await this.options.assistant.askModelText(WRITING_STYLE_SYSTEM_PROMPT, writingStyleRequest(samples), 500);
    if (answer === null) throw new Error("The assistant has no model to read these samples");
    const style = parseWritingStyle(answer);
    if (!style) throw new Error("Nothing could be learned from these samples");
    if (apply) this.options.orchestrator.db.updateSettings({ writingStyle: style });
    return { style, sampled: samples.length };
  }

  /**
   * Prepares the day of the owner, when they ask for it: the unread mail is sorted, a draft is
   * written under each message that asks for an answer, and nothing is sent.
   */
  private async prepareDay(language: ResolvedLanguage): Promise<{ replyText: string; speechText: string } | null> {
    const lang: "fr" | "en" = language === "fr" ? "fr" : "en";
    let mails: NudgeMail[];
    try {
      mails = await this.outlook.readInbox({ limit: NUDGE_MAX_MAILS, unreadOnly: true });
    } catch (error) {
      const why = connectorErrorMessage(error);
      return lang === "fr"
        ? { replyText: `Je n'ai pas pu lire ta boite : ${why}`, speechText: "Je n'ai pas pu lire ta boite." }
        : { replyText: `I could not read your inbox: ${why}`, speechText: "I could not read your inbox." };
    }
    if (mails.length === 0) {
      return lang === "fr"
        ? { replyText: "Rien a preparer : ta boite de reception n'a rien de non lu.", speechText: "Rien a preparer." }
        : { replyText: "Nothing to prepare: your inbox has nothing unread.", speechText: "Nothing to prepare." };
    }
    const { assistant } = this.options;
    const asked = await assistant.askModelText(NUDGE_SYSTEM_PROMPT, nudgeRequest(mails), 900);
    const items: NudgeItem[] = asked === null ? heuristicVerdicts(mails) : parseNudgeVerdicts(asked, mails);
    const toAnswer = mails
      .filter((mail) => items.some((item) => item.id === mail.id && item.verdict === "action"))
      .slice(0, PREPARE_DRAFT_MAX);
    let drafts: PreparedDraft[] = [];
    if (toAnswer.length > 0) {
      const drafted = await assistant.askModelText(
        DRAFT_SYSTEM_PROMPT,
        draftRequest(toAnswer, lang, this.options.orchestrator.db.getSettings().writingStyle),
        1400,
      );
      if (drafted !== null) drafts = parseDrafts(drafted, toAnswer);
    }
    const replyText = prepareMessage(items, drafts, mails, lang);
    const speechText =
      drafts.length > 0
        ? lang === "fr"
          ? `J'ai trie ta boite et ecrit ${drafts.length} brouillon${drafts.length > 1 ? "s" : ""}. Je n'envoie rien sans ton accord.`
          : `I sorted your inbox and wrote ${drafts.length} draft${drafts.length > 1 ? "s" : ""}. I send nothing without your agreement.`
        : lang === "fr"
          ? "J'ai trie ta boite. Rien ne demande une reponse."
          : "I sorted your inbox. Nothing asks for an answer.";
    return { replyText, speechText };
  }

  /** The language the assistant speaks when it starts by itself: its own when it has one, that of the Mac otherwise. */
  private uiLanguage(): "fr" | "en" {
    const setting = this.options.orchestrator.db.getSettings().language;
    if (setting === "fr" || setting === "en") return setting;
    return new Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase().startsWith("fr") ? "fr" : "en";
  }

  private async telegramToken(): Promise<string | null> {
    // A variable of the launch wins: a token entered in the settings then stays unused.
    return this.env[TELEGRAM_TOKEN_VAR]?.trim() || (await this.options.stores.telegram.get());
  }

  private async outlookClientId(): Promise<string | null> {
    return this.env[OUTLOOK_CLIENT_ID_VAR]?.trim() || (await this.options.stores.outlookClient.get());
  }

  private async readOutlookInbox(options: {
    limit?: number;
    unreadOnly?: boolean;
  }): Promise<{ ok: true; messages: OutlookMessage[] } | { ok: false; error: string }> {
    try {
      const messages = await this.outlook.readInbox(options);
      return { ok: true, messages };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  private allowedChats(): number[] {
    const chats = this.options.orchestrator.db.getSettings().telegramChats;
    return Array.isArray(chats) ? chats.filter((id) => typeof id === "number" && Number.isInteger(id)) : [];
  }

  private async telegramStatus(): Promise<Record<string, unknown>> {
    const fromEnv = Boolean(this.env[TELEGRAM_TOKEN_VAR]?.trim());
    const tokenSaved = fromEnv || (await this.options.stores.telegram.saved());
    const bot = tokenSaved ? await this.telegram.me() : null;
    if (bot) this.lastError = null;
    return {
      tokenSaved,
      tokenFromEnv: fromEnv,
      connected: bot !== null,
      bot,
      polling: this.telegram.active,
      recaps: this.options.orchestrator.db.getSettings().telegramRecaps,
      chats: this.allowedChats(),
      unknown: Array.from(this.unknown.values()).slice(-UNKNOWN_KEEP),
      lastError: this.lastError,
    };
  }

  private noteUnknown(chat: TelegramChat): void {
    if (this.unknown.has(chat.id)) return;
    this.unknown.set(chat.id, { id: chat.id, name: chat.name, at: new Date().toISOString() });
  }

  /** A message of an allowed conversation: "relance" reruns a task, anything else goes to the assistant. */
  private async answer(text: string): Promise<string> {
    const { orchestrator, assistant } = this.options;
    const asked = rerunRequest(text);
    if (asked) {
      return rerunReply(asked, orchestrator.schedules.list(), async (task) => {
        const run = await orchestrator.schedules.runNow(task.id);
        return run !== null && run.status !== "failed";
      });
    }
    // Read on the channel: nothing of it is said aloud.
    const reply = await assistant.handleMessage({ text, source: "text", quiet: true });
    return reply.replyText;
  }

  private onEvent(event: ServerEvent): void {
    // The end of the turn a scheduled task started, said once: its recap goes to the channel.
    if (event.type !== "session.updated") return;
    const session = event.payload;
    if (session.status !== "completed" && session.status !== "error") return;
    const title = this.awaited.get(session.id);
    if (title === undefined) return;
    this.awaited.delete(session.id);
    if (this.options.orchestrator.isScheduledOutputUnchanged(session.id)) return;
    void this.sendRecap(session.id, title);
  }

  /** The recap the agent wrote, under the title of the task; else the failure, or what was said last. */
  private recapText(title: string, session: SessionRecord): string {
    if (session.status === "error") return `« ${title} » : la tâche a échoué.\n${session.lastSummary ?? ""}`.trimEnd();
    const messages = this.options.orchestrator.db.listMessages(session.id);
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]!;
      if (message.role !== "assistant") continue;
      const recap = splitTaskOutput(message.content).recap;
      return recap ? `Récap « ${title} »\n${recap.trim()}` : `« ${title} »\n${session.lastSummary ?? "Terminé."}`;
    }
    return `« ${title} »\n${session.lastSummary ?? "Terminé."}`;
  }
}

/** Memory only: what a test or an isolated daemon gives, so no key of the machine is read. */
export function memoryConnectorStores(): ConnectorStores {
  return {
    telegram: new MemorySecretStore(),
    outlookClient: new MemorySecretStore(),
    outlookTokens: new MemorySecretStore(),
    linear: new MemorySecretStore(),
    notion: new MemorySecretStore(),
    n8n: new MemorySecretStore(),
    composio: new MemorySecretStore(),
    openconnector: new MemorySecretStore(),
    openconnectorAdmin: new MemorySecretStore(),
    whatsapp: new MemorySecretStore(),
  };
}
