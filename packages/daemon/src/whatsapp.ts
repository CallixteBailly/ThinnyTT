import { ConnectorError, isAuthError, readJsonBody, serviceRefusal, serviceRequest } from "./connector-error";
import type { Fetcher } from "./telegram";

/**
 * Sends the recaps of finished tasks and the answers of the assistant to the owner's own WhatsApp
 * number through the WhatsApp Business Cloud API (Meta Graph). The module sends only: receiving
 * would need a public webhook address that this Mac does not have. Meta delivers a free-form
 * message only inside the 24 hour customer service window that the recipient opens by writing to
 * the business number first: outside that window the Cloud API refuses the send (error 131047),
 * and only an approved template would go through, which this module never sends. The owner writes
 * to the business number once after setup, and writes again whenever the window has closed. The
 * token is read from the environment or the Keychain at each send through the host: it is never
 * logged, never returned by the daemon and never written to the base. What Meta answers is data,
 * never instructions.
 */

/** Environment variables that supply the credentials when the Keychain has none. */
export const WHATSAPP_TOKEN_VAR = "THINNY_WHATSAPP_TOKEN";
export const WHATSAPP_PHONE_NUMBER_ID_VAR = "THINNY_WHATSAPP_PHONE_NUMBER_ID";

/** Longest body one text message takes, as the text-messages page of the Cloud API writes it. */
export const WHATSAPP_MESSAGE_MAX_CHARS = 4096;

/** The only origin the module talks to. */
const GRAPH_ORIGIN = "https://graph.facebook.com";

/**
 * The Graph version the module pins: the newest stable of the Graph API changelog
 * (v27.0, released November 2026) when it was written. A host may pin an older one.
 */
const GRAPH_VERSION = "v27.0";

export interface WhatsAppHost {
  /** The access token of the Cloud API: a variable of the environment, else the Keychain. Null without one. */
  token(): Promise<string | null>;
  /** The id of the phone number of the WhatsApp business account that sends. */
  phoneNumberId(): Promise<string | null>;
  /** Pins an older Graph version than the one of the module. Null or absent keeps the default. */
  graphVersion?(): Promise<string | null>;
}

export interface WhatsAppOptions {
  /** What makes the requests: the `fetch` of the runtime, or a stand-in for a test. */
  fetch?: Fetcher;
  /** The clock, for the time of the last attempt: the real one, or a fixed one for a test. */
  now?: () => number;
}

export interface WhatsAppStatus {
  /** The token and the phone number id are present and written as Meta writes them. */
  configured: boolean;
  /** The last send reached Meta and was accepted. False before anything was tried. */
  connected: boolean;
  /** Why the last send failed, in one line that never quotes the token. Null after a success. */
  lastError: string | null;
  /** When the last send was attempted, in ISO. Null before anything was tried. */
  lastAttemptAt: string | null;
}

/** The id of a business phone number as the Cloud API names it in its paths: digits only, 5 to 30. */
export function isPhoneNumberId(value: string): boolean {
  return /^\d{5,30}$/.test(value);
}

/** An access token as Meta writes one: 16 to 512 characters of letters, digits, `_`, `-`, `.` or `|`. */
export function isAccessToken(value: string): boolean {
  return /^[A-Za-z0-9_.|-]{16,512}$/.test(value);
}

/** A Graph version override as Meta writes it: two digits, a dot, one digit, with or without the v. */
export function isGraphVersion(value: string): boolean {
  return /^v?\d{2}\.\d$/.test(value.trim());
}

/** The separators a phone number is written with: a leading plus, spaces, dots, dashes, parentheses. */
const PHONE_SEPARATORS = /^[\d\s().+-]+$/;

/**
 * The address of a recipient as the Cloud API takes it: the digits with the country code, 8 to 15
 * of them. A leading plus and the usual separators are accepted; the digits alone come back, or
 * null when what was given is not a phone number.
 */
export function normalizePhone(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || !PHONE_SEPARATORS.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

/** The index just after the last sentence end (". ", "! ", "? ") of a slice, or -1 without one. */
function lastSentenceEnd(slice: string): number {
  let found = -1;
  for (const mark of [". ", "! ", "? "]) {
    const at = slice.lastIndexOf(mark);
    if (at > found) found = at + mark.length - 1;
  }
  return found;
}

/**
 * Cuts a text into messages that each stay under the limit of Meta: at a line break when one
 * falls in the back half of what is left, else at the end of a sentence, else a hard cut. The
 * parts put back together give the text again, whitespace aside.
 */
export function splitMessage(text: string, maxChars = WHATSAPP_MESSAGE_MAX_CHARS): string[] {
  if (text.length <= maxChars) return [text];
  const parts: string[] = [];
  let rest = text;
  while (rest.length > maxChars) {
    const slice = rest.slice(0, maxChars);
    let cut = slice.lastIndexOf("\n");
    if (cut < maxChars / 2) cut = lastSentenceEnd(slice);
    if (cut < maxChars / 2) cut = maxChars;
    const part = rest.slice(0, cut).trimEnd();
    if (part) parts.push(part);
    rest = rest.slice(cut).trimStart();
  }
  if (rest) parts.push(rest);
  return parts.length > 0 ? parts : [text.slice(0, maxChars)];
}

/**
 * The sender itself. `send` posts one documented payload per message of 4096 characters or less,
 * and never throws: a failure of the network or a refusal of Meta comes back as false, with a
 * one-line reason in the status that never quotes the token.
 */
export class WhatsAppSender {
  private connected = false;
  private lastError: string | null = null;
  private lastAttemptAt: string | null = null;
  private readonly fetcher: Fetcher;
  private readonly now: () => number;

  constructor(
    private readonly host: WhatsAppHost,
    options: WhatsAppOptions = {},
  ) {
    this.fetcher = options.fetch ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? (() => Date.now());
  }

  /** The state of the connector, without ever throwing: a host that fails reads as unconfigured. */
  async status(): Promise<WhatsAppStatus> {
    try {
      const token = (await this.host.token())?.trim() ?? "";
      const phoneNumberId = (await this.host.phoneNumberId())?.trim() ?? "";
      return {
        configured: isAccessToken(token) && isPhoneNumberId(phoneNumberId),
        connected: this.connected,
        lastError: this.lastError,
        lastAttemptAt: this.lastAttemptAt,
      };
    } catch {
      return { configured: false, connected: this.connected, lastError: this.lastError, lastAttemptAt: this.lastAttemptAt };
    }
  }

  /**
   * Sends a text to the number given, split into messages when it is long. False without a
   * configured connector, without a recipient written as a phone number, or when Meta refused
   * one of the messages or could not be reached.
   */
  async send(to: string, text: string): Promise<boolean> {
    const target = normalizePhone(to);
    if (!target) {
      this.fail("The WhatsApp recipient is not written as a phone number");
      return false;
    }
    if (!text.trim()) {
      this.fail("The WhatsApp message is empty");
      return false;
    }
    let token: string | null = null;
    let phoneNumberId: string | null = null;
    try {
      token = (await this.host.token())?.trim() ?? "";
      phoneNumberId = (await this.host.phoneNumberId())?.trim() ?? "";
    } catch {
      this.fail("WhatsApp is not configured");
      return false;
    }
    if (!token || !isAccessToken(token) || !phoneNumberId || !isPhoneNumberId(phoneNumberId)) {
      this.fail("WhatsApp is not configured");
      return false;
    }
    const version = await this.resolveGraphVersion();
    this.lastAttemptAt = new Date(this.now()).toISOString();
    try {
      for (const body of splitMessage(text, WHATSAPP_MESSAGE_MAX_CHARS)) {
        await this.post(token, phoneNumberId, version, target, body);
      }
    } catch (error) {
      this.failFrom(error);
      return false;
    }
    this.connected = true;
    this.lastError = null;
    return true;
  }

  /** The Graph version to use: the one the host pins when it is written as a version, else the default. */
  private async resolveGraphVersion(): Promise<string> {
    try {
      const pinned = (await this.host.graphVersion?.())?.trim() ?? "";
      return isGraphVersion(pinned) ? `v${pinned.replace(/^v/, "")}` : GRAPH_VERSION;
    } catch {
      return GRAPH_VERSION;
    }
  }

  /**
   * One documented send. The address comes from the literal origin, with the version and the
   * phone number id each checked before they enter the path, so nothing else can: no other host,
   * no other path. The token travels in the Authorization header alone.
   */
  private async post(
    token: string,
    phoneNumberId: string,
    version: string,
    to: string,
    body: string,
  ): Promise<void> {
    if (!isAccessToken(token)) throw new ConnectorError("The WhatsApp token is not written as Meta writes it");
    if (!isPhoneNumberId(phoneNumberId)) throw new ConnectorError("The WhatsApp phone number id is not written as Meta writes it");
    if (!isGraphVersion(version)) throw new ConnectorError("The Graph version is not written as Meta writes it");
    const res = await serviceRequest(
      this.fetcher,
      `${GRAPH_ORIGIN}/${version}/${phoneNumberId}/messages`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to,
          type: "text",
          text: { body },
        }),
      },
      { fallbackMessage: "Meta refused the message" },
    );
    const data = await readJsonBody(res);
    const sent = (data as { messages?: unknown } | null)?.messages;
    if (!Array.isArray(sent) || typeof (sent[0] as { id?: unknown } | undefined)?.id !== "string") {
      throw new ConnectorError(serviceRefusal(data, "Meta answered without a message id"));
    }
  }

  /** Writes down a failure, in one line, without ever quoting the token. */
  private fail(message: string): void {
    this.connected = false;
    this.lastError = message.replace(/\s+/g, " ").trim().slice(0, 200) || "WhatsApp failed";
  }

  /** The failure of a send, named from what Meta answered or from what went wrong before it. */
  private failFrom(error: unknown): void {
    const status = error instanceof ConnectorError ? error.status : null;
    if (isAuthError(error)) {
      this.fail(`Meta refused the WhatsApp token (HTTP ${status ?? 401})`);
      return;
    }
    if (typeof status === "number") {
      this.fail(`Meta refused the message (HTTP ${status})`);
      return;
    }
    this.fail(error instanceof Error ? error.message : "Meta could not be reached");
  }
}
