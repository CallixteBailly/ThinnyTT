/**
 * A Telegram bot as a channel of the assistant, on the model of the gateway channels of
 * OpenJarvis (`gateway/channels/telegram.py`): the daemon polls the Bot API, serves the
 * conversations it allows only, and sends back what the assistant answers. The Bot API has one
 * host. The token of the bot is read from the environment or the Keychain at each request: it is
 * never logged, never returned by the daemon and never written to the base.
 */

/** The only origin the channel talks to. */
const TELEGRAM_ORIGIN = "https://api.telegram.org";
/** The methods of the Bot API the channel uses. */
type BotMethod = "getMe" | "getUpdates" | "sendMessage";
/** How long Telegram holds a poll when nothing arrives. */
const POLL_SECONDS = 25;
/** How long the channel waits before looking again without a token, or after a refusal. */
const IDLE_MS = 5000;
/** Longest text Telegram takes in one message. */
export const TELEGRAM_MESSAGE_MAX_CHARS = 4096;

export interface TelegramChat {
  id: number;
  /** What the conversation is called: a first name, or the title of a group. Empty when neither is given. */
  name: string;
}

export interface TelegramMessage {
  updateId: number;
  chat: TelegramChat;
  text: string;
}

export interface TelegramHost {
  /** The token of the bot: a variable of the environment, else the Keychain. Null without one. */
  token(): Promise<string | null>;
  /** The conversations allowed to talk to the assistant. */
  allowedChats(): readonly number[];
  /** A message of an allowed conversation. What it returns goes back to it. */
  answer(text: string, chat: TelegramChat): Promise<string>;
  /** A conversation that is not allowed wrote: it is reported, and nothing is answered. */
  unknownChat(chat: TelegramChat): void;
}

/** What makes the requests: the `fetch` of the runtime, or a stand-in for a test. */
export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

export interface TelegramChannelOptions {
  fetch?: Fetcher;
  /** How long Telegram holds a poll when nothing arrives. */
  pollSeconds?: number;
  /** How long to wait before looking again without a token, or after a refusal. */
  idleMs?: number;
  /** A poll that failed. It is reported, never thrown: it runs on a loop. */
  onError?(error: unknown): void;
}

/** A bot token as BotFather writes it: digits, a colon, then letters, digits, `_` and `-`. */
export function isBotToken(value: string): boolean {
  return /^\d{5,}:[A-Za-z0-9_-]{30,64}$/.test(value);
}

/**
 * The address of a method of the Bot API. The token is checked before it enters the address, so
 * nothing else can: no other host, no other path.
 */
function endpoint(token: string, method: BotMethod): string {
  if (!isBotToken(token)) throw new Error("The token of the bot is not written as Telegram writes it");
  return `${TELEGRAM_ORIGIN}/bot${token}/${method}`;
}

function textOf(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

/** The messages that carry a text, in the order they came. The rest is left: nothing is answered to it. */
export function parseUpdates(result: unknown): TelegramMessage[] {
  if (!Array.isArray(result)) return [];
  const messages: TelegramMessage[] = [];
  for (const item of result) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const message = record.message;
    if (!message || typeof message !== "object") continue;
    const { text, chat } = message as Record<string, unknown>;
    // A message without a text (a sticker, a voice note) gives the assistant nothing to read.
    if (typeof text !== "string" || !text.trim() || !chat || typeof chat !== "object") continue;
    const { id, first_name: firstName, title, username } = chat as Record<string, unknown>;
    if (typeof id !== "number" || !Number.isInteger(id)) continue;
    messages.push({
      updateId: Number(record.update_id),
      chat: { id, name: textOf(firstName, title, username) },
      text: text.trim(),
    });
  }
  return messages;
}

/**
 * The channel itself. `start` polls until `stop`: each poll reads what arrived since the last
 * one, answers the allowed conversations and reports the others.
 */
export class TelegramChannel {
  private running = false;
  private offset = 0;
  private controller: AbortController | null = null;
  private done: Promise<void> = Promise.resolve();
  private readonly fetcher: Fetcher;
  private readonly pollSeconds: number;
  private readonly idleMs: number;
  private readonly onError?: (error: unknown) => void;

  constructor(
    private readonly host: TelegramHost,
    options: TelegramChannelOptions = {},
  ) {
    this.fetcher = options.fetch ?? ((input, init) => fetch(input, init));
    this.pollSeconds = options.pollSeconds ?? POLL_SECONDS;
    this.idleMs = options.idleMs ?? IDLE_MS;
    this.onError = options.onError;
  }

  get active(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.controller = new AbortController();
    this.done = this.run();
  }

  async stop(): Promise<void> {
    this.running = false;
    this.controller?.abort();
    await this.done;
    this.controller = null;
  }

  /** Sends a text to a conversation. False when Telegram refused it or could not be reached. */
  async send(chatId: number, text: string): Promise<boolean> {
    const token = await this.host.token();
    if (!token || !isBotToken(token) || !Number.isInteger(chatId) || !text.trim()) return false;
    try {
      await this.call(token, "sendMessage", {
        chat_id: chatId,
        text: text.slice(0, TELEGRAM_MESSAGE_MAX_CHARS),
      });
      return true;
    } catch {
      return false;
    }
  }

  /** The bot as Telegram knows it: null without a token, or when Telegram cannot be reached. */
  async me(): Promise<TelegramChat | null> {
    const token = await this.host.token();
    if (!token || !isBotToken(token)) return null;
    try {
      const bot = (await this.call(token, "getMe", {})) as Record<string, unknown>;
      return { id: Number(bot.id), name: textOf(bot.first_name, bot.username) };
    } catch {
      return null;
    }
  }

  /**
   * Reads what arrived since the last call. Returns how many messages were read: an allowed one
   * is answered, another is reported. Nothing is read without a token.
   */
  async poll(): Promise<number> {
    const token = await this.host.token();
    // Without a token there is no bot to ask: the channel waits for one.
    if (!token || !isBotToken(token)) return 0;
    const result = await this.call(token, "getUpdates", {
      offset: this.offset,
      timeout: this.pollSeconds,
      allowed_updates: ["message"],
    });
    const messages = parseUpdates(result);
    const allowed = new Set(this.host.allowedChats());
    for (const message of messages) {
      this.offset = Math.max(this.offset, message.updateId + 1);
      if (!allowed.has(message.chat.id)) {
        this.host.unknownChat(message.chat);
        continue;
      }
      const reply = await this.host.answer(message.text, message.chat);
      await this.send(message.chat.id, reply);
    }
    return messages.length;
  }

  private async run(): Promise<void> {
    while (this.running) {
      try {
        // A poll that read nothing ended at once: waiting keeps the loop from turning fast.
        if ((await this.poll()) === 0) await this.pause();
      } catch (error) {
        // Stopped while a request was in the air: that refusal is not a failure.
        if (!this.running) return;
        this.onError?.(error);
        await this.pause();
      }
    }
  }

  /** Waits before looking again. A stop ends the wait at once. */
  private pause(): Promise<void> {
    const signal = this.controller?.signal;
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, this.idleMs);
      signal?.addEventListener("abort", done);
    });
  }

  /** One call to the Bot API. What it says of a refusal carries the status, never the token. */
  private async call(token: string, method: BotMethod, body: Record<string, unknown>): Promise<unknown> {
    const res = await this.fetcher(endpoint(token, method), {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: this.controller?.signal,
    });
    if (!res.ok) throw new Error(`Telegram answered ${res.status}`);
    const data = (await res.json()) as { ok?: boolean; result?: unknown };
    if (data.ok !== true) throw new Error(`Telegram refused ${method}`);
    return data.result;
  }
}
