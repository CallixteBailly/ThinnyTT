/**
 * What reaches the assistant from outside the app, and what leaves it: the Telegram channel and
 * the Outlook connector. Each has its own module for its requests; this service keeps their
 * state in the daemon (the secrets in the Keychain, the allowed conversations in the settings),
 * answers their routes, and sends the recap of a scheduled task that has finished.
 */
import { splitTaskOutput, type ScheduleRecord, type ServerEvent, type SessionRecord } from "@thinnytt/shared";
import { foldSpoken } from "./assistant-confirmation";
import { foldFact } from "./assistant-memory";
import type { JarvisSupervisor } from "./jarvis";
import type { ThinnyOrchestrator } from "./orchestrator";
import { OUTLOOK_CLIENT_ID_VAR, OutlookConnector, isClientId, type OutlookMessage } from "./outlook-connector";
import { MemorySecretStore, type SecretStore } from "./secrets";
import { isBotToken, TelegramChannel, type Fetcher, type TelegramChat } from "./telegram";

export { OUTLOOK_CLIENT_ID_VAR };

/** A variable of the environment that gives the token of the Telegram bot, when it is set. */
export const TELEGRAM_TOKEN_VAR = "THINNY_TELEGRAM_BOT_TOKEN";
/** Conversations that wrote without being allowed, kept for the settings, at most. */
const UNKNOWN_KEEP = 20;

export interface ConnectorStores {
  /** The token of the Telegram bot. */
  telegram: SecretStore;
  /** The identifier of the application registered for Outlook. */
  outlookClient: SecretStore;
  /** What Outlook gave when signing in, renewed as needed. */
  outlookTokens: SecretStore;
}

export interface ConnectorsOptions {
  orchestrator: ThinnyOrchestrator;
  jarvis: JarvisSupervisor;
  stores: ConnectorStores;
  env?: Record<string, string | undefined>;
  fetch?: Fetcher;
  /** How long the channel waits before looking again without a token, or after a refusal. */
  idleMs?: number;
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
  private readonly env: Record<string, string | undefined>;
  private readonly unknown = new Map<number, { id: number; name: string; at: string }>();
  /** The sessions where a scheduled task has a turn running, with the title of that task. */
  private readonly awaited = new Map<string, string>();
  private readonly unsubscribe: () => void;
  private lastError: string | null = null;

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
    this.unsubscribe = options.orchestrator.onEvent((event) => this.onEvent(event));
    // Only the turn a scheduled task starts ends on the channel: a conversation typed in the
    // session of that task stays on the screen.
    options.orchestrator.onScheduledTurn = (session, schedule) => {
      this.awaited.set(session.id, schedule.title);
    };
    options.jarvis.inboxReader = (opts) => this.readOutlookInbox(opts);
  }

  start(): void {
    this.telegram.start();
  }

  async stop(): Promise<void> {
    await this.telegram.stop();
    await this.outlook.stop();
    this.unsubscribe();
  }

  /** What the last failed poll said, without the token. */
  lastTelegramError(): string | null {
    return this.lastError;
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

  /** The recap of a task that just finished, on Telegram, to each allowed conversation. How many were sent. */
  async sendRecap(sessionId: string, title: string): Promise<number> {
    if (!this.options.orchestrator.db.getSettings().telegramRecaps) return 0;
    const session = this.options.orchestrator.db.getSession(sessionId);
    if (!session) return 0;
    const text = this.recapText(title, session);
    let sent = 0;
    for (const chatId of this.allowedChats()) {
      if (await this.telegram.send(chatId, text)) sent += 1;
    }
    return sent;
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
    const { orchestrator, jarvis } = this.options;
    const asked = rerunRequest(text);
    if (asked) {
      return rerunReply(asked, orchestrator.schedules.list(), async (task) => {
        const run = await orchestrator.schedules.runNow(task.id);
        return run !== null && run.status !== "failed";
      });
    }
    // Read on the channel: nothing of it is said aloud.
    const reply = await jarvis.handleMessage({ text, source: "text", quiet: true });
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
  return { telegram: new MemorySecretStore(), outlookClient: new MemorySecretStore(), outlookTokens: new MemorySecretStore() };
}
