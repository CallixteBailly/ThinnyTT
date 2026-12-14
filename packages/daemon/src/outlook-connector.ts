/**
 * Read-only Outlook inbox connector built on Microsoft Graph and the OAuth 2.0 device code flow.
 * Comes in addition to Computer Use, never replacing it: the user registers an application in
 * their own Microsoft account, pastes its client ID (or sets THINNY_OUTLOOK_CLIENT_ID), signs in
 * once in the browser with the shown code, and the daemon keeps a renewable refresh token in the
 * macOS Keychain. Fixed HTTPS endpoints only; no credentials are logged or stored in SQLite.
 */
import type { Fetcher } from "./telegram";

/** Environment variable that supplies the Entra application (client) ID when set. */
export const OUTLOOK_CLIENT_ID_VAR = "THINNY_OUTLOOK_CLIENT_ID";

const DEVICE_CODE_URL = "https://login.microsoftonline.com/common/oauth2/v2.0/devicecode";
const TOKEN_URL = "https://login.microsoftonline.com/common/oauth2/v2.0/token";
const INBOX_URL = "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages";
/** The folder of what the owner sent: the writing style is learned from there, and nothing else. */
const SENT_URL = "https://graph.microsoft.com/v1.0/me/mailFolders/sentitems/messages";
/** What is kept of one sent email: enough to hear the voice, not the details. */
const SENT_BODY_MAX_CHARS = 1500;
const DEFAULT_VERIFY_URI = "https://microsoft.com/devicelogin";
const OUTLOOK_SCOPE = "https://graph.microsoft.com/Mail.Read offline_access";
const REFRESH_MARGIN_MS = 60_000;
const PREVIEW_MAX_CHARS = 280;
const B64_PREFIX = "b64:";

export interface OutlookMessage {
  id: string;
  subject: string;
  from: string;
  receivedAt: string;
  preview: string;
  unread: boolean;
}

export interface OutlookDevicePrompt {
  userCode: string;
  verificationUri: string;
  message: string;
  expiresAt: string;
}

/** One email the owner sent, as a sample of how they write. */
export interface OutlookSentMessage {
  id: string;
  subject: string;
  sentAt: string;
  /** What the owner wrote: the quoted replies under it and the signature are cut. */
  body: string;
}

export interface OutlookStatus {
  clientIdSaved: boolean;
  clientIdFromEnv: boolean;
  connected: boolean;
  signingIn: boolean;
  devicePrompt: OutlookDevicePrompt | null;
  lastError: string | null;
}

export interface OutlookHost {
  clientId(): Promise<string | null>;
  clientIdFromEnv(): boolean;
  refreshToken(): Promise<string | null>;
  refreshTokenSaved(): Promise<boolean>;
  saveRefreshToken(value: string): Promise<void>;
  clearRefreshToken(): Promise<void>;
}

export interface OutlookConnectorOptions {
  fetch?: Fetcher;
  now?: () => number;
  /** Override of the polling delay between token checks during device-code sign-in (for tests). */
  pollDelayMs?: number;
}

/** Microsoft Entra application (client) IDs are standard UUIDs. */
export function isClientId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.trim());
}

function encodeRefresh(raw: string): string {
  return `${B64_PREFIX}${Buffer.from(raw, "utf8").toString("base64url")}`;
}

function decodeRefresh(stored: string): string {
  if (!stored.startsWith(B64_PREFIX)) return stored;
  return Buffer.from(stored.slice(B64_PREFIX.length), "base64url").toString("utf8");
}

function formatSender(from: unknown): string {
  if (!from || typeof from !== "object") return "";
  const email = (from as { emailAddress?: unknown }).emailAddress;
  if (!email || typeof email !== "object") return "";
  const name = typeof (email as { name?: unknown }).name === "string" ? (email as { name: string }).name.trim() : "";
  const address =
    typeof (email as { address?: unknown }).address === "string" ? (email as { address: string }).address.trim() : "";
  if (name && address && name.toLowerCase() !== address.toLowerCase()) return `${name} <${address}>`;
  return address || name;
}

/** Extracts clean inbox entries from Microsoft Graph's `value` array, dropping malformed rows. */
export function parseInboxMessages(value: unknown): OutlookMessage[] {
  if (!Array.isArray(value)) return [];
  const messages: OutlookMessage[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (typeof row.id !== "string" || !row.id.trim()) continue;
    const subject = typeof row.subject === "string" ? row.subject.trim() : "";
    const receivedAt = typeof row.receivedDateTime === "string" ? row.receivedDateTime : "";
    const rawPreview = typeof row.bodyPreview === "string" ? row.bodyPreview.replace(/\s+/g, " ").trim() : "";
    messages.push({
      id: row.id.trim(),
      subject,
      from: formatSender(row.from),
      receivedAt,
      preview: rawPreview.slice(0, PREVIEW_MAX_CHARS),
      unread: row.isRead === false,
    });
  }
  return messages;
}

/** The line a reply or a signature starts with: what follows is not the owner's own text. */
const NOT_OWN_LINE =
  /^(?:>|\s*-+\s*(?:message\s+d['"]?origine|original\s+message|forwarded\s+message|message\s+transf(?:é|e)r(?:é|e)?)|\s*-+\s*$|\s*(?:de|from|envoy(?:é|e)\s|sent|à|to|cc|objet|subject|date|le)\s*:|\s*sent\s+from\s+my|\s*envoy(?:é|e)\s+depuis\s+mon|\s*get\s+outlook\s+for)/i;

/** HTML to text, roughly: what a sample needs to hear a voice. */
function htmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

/**
 * What the owner wrote in an email, without what came before their reply and without their
 * signature: the first line that opens a quoted block or a signature ends the sample.
 */
export function ownText(body: string): string {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const kept: string[] = [];
  for (const line of lines) {
    if (NOT_OWN_LINE.test(line)) break;
    kept.push(line);
  }
  return kept.join("\n").replace(/[ \t]+\n/g, "\n").trim();
}

/** Extracts the emails the owner sent from Microsoft Graph's `value` array, as samples of writing. */
export function parseSentMessages(value: unknown): OutlookSentMessage[] {
  if (!Array.isArray(value)) return [];
  const messages: OutlookSentMessage[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (typeof row.id !== "string" || !row.id.trim()) continue;
    const body = row.body && typeof row.body === "object" ? (row.body as Record<string, unknown>) : {};
    const raw = typeof body.content === "string" ? body.content : "";
    const text = body.contentType === "html" ? htmlToText(raw) : raw;
    const own = ownText(text);
    if (own.length < 40) continue;
    messages.push({
      id: row.id.trim(),
      subject: typeof row.subject === "string" ? row.subject.trim() : "",
      sentAt: typeof row.sentDateTime === "string" ? row.sentDateTime : "",
      body: own.slice(0, SENT_BODY_MAX_CHARS),
    });
  }
  return messages;
}

function safeVerifyUri(raw: unknown): string {
  if (typeof raw !== "string") return DEFAULT_VERIFY_URI;
  const trimmed = raw.trim();
  return trimmed.startsWith("https://") ? trimmed : DEFAULT_VERIFY_URI;
}

export class OutlookConnector {
  private readonly fetcher: Fetcher;
  private readonly now: () => number;
  private readonly pollDelayMs?: number;
  private accessToken: { value: string; expiresAt: number } | null = null;
  private pendingPrompt: OutlookDevicePrompt | null = null;
  private signInController: AbortController | null = null;
  private signInDone: Promise<void> = Promise.resolve();
  private lastError: string | null = null;

  constructor(
    private readonly host: OutlookHost,
    options: OutlookConnectorOptions = {},
  ) {
    this.fetcher = options.fetch ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? (() => Date.now());
    this.pollDelayMs = options.pollDelayMs;
  }

  async status(): Promise<OutlookStatus> {
    const clientId = await this.host.clientId();
    const clientIdSaved = Boolean(clientId && isClientId(clientId));
    const connected = this.accessToken !== null || (await this.host.refreshTokenSaved());
    return {
      clientIdSaved,
      clientIdFromEnv: this.host.clientIdFromEnv(),
      connected,
      signingIn: this.pendingPrompt !== null,
      devicePrompt: this.pendingPrompt,
      lastError: this.lastError,
    };
  }

  /** Starts an OAuth 2.0 device-code sign-in and polls Microsoft in the background until finished. */
  async startSignIn(): Promise<OutlookDevicePrompt> {
    const clientId = (await this.host.clientId())?.trim() ?? "";
    if (!isClientId(clientId)) throw new Error("Outlook client ID is not configured");

    await this.cancelSignIn();
    this.lastError = null;

    const body = new URLSearchParams({ client_id: clientId, scope: OUTLOOK_SCOPE });
    const res = await this.fetcher(DEVICE_CODE_URL, {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || typeof data.device_code !== "string" || typeof data.user_code !== "string") {
      const code = typeof data.error === "string" ? data.error : `HTTP ${res.status}`;
      this.lastError = `Microsoft sign-in failed (${code})`;
      throw new Error(this.lastError);
    }

    const expiresIn = Math.max(60, Number(data.expires_in) || 900);
    const intervalSec = Math.max(1, Number(data.interval) || 5);
    const expiresAtMs = this.now() + expiresIn * 1000;
    const verificationUri = safeVerifyUri(data.verification_uri ?? data.verification_url);
    const userCode = data.user_code.trim();
    const prompt: OutlookDevicePrompt = {
      userCode,
      verificationUri,
      message:
        typeof data.message === "string" && data.message.trim()
          ? data.message.trim()
          : `Open ${verificationUri} and enter ${userCode}`,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };

    const controller = new AbortController();
    this.pendingPrompt = prompt;
    this.signInController = controller;
    this.signInDone = this.pollDeviceToken(
      clientId,
      data.device_code,
      expiresAtMs,
      this.pollDelayMs ?? intervalSec * 1000,
      controller.signal,
    );
    return prompt;
  }

  /** Reads recent inbox messages from Microsoft Graph, refreshing the access token if needed. */
  async readInbox(options: { limit?: number; unreadOnly?: boolean } = {}): Promise<OutlookMessage[]> {
    const limit = Math.max(1, Math.min(25, Math.floor(options.limit ?? 10)));
    const token = await this.ensureAccessToken();
    const filter = options.unreadOnly === true ? "&$filter=isRead%20eq%20false" : "";
    const url =
      `${INBOX_URL}?$top=${limit}` +
      "&$select=id,subject,from,receivedDateTime,bodyPreview,isRead" +
      "&$orderby=receivedDateTime%20desc" +
      filter;
    const res = await this.fetcher(url, {
      method: "GET",
      redirect: "error",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
    if (res.status === 401) {
      this.accessToken = null;
      this.lastError = "Outlook token refused (401)";
      throw new Error(this.lastError);
    }
    if (!res.ok) {
      this.lastError = `Microsoft Graph answered ${res.status}`;
      throw new Error(this.lastError);
    }
    const data = (await res.json()) as { value?: unknown };
    this.lastError = null;
    return parseInboxMessages(data.value);
  }

  /**
   * Reads what the owner sent lately, as samples of how they write. Same right as the inbox
   * (`Mail.Read`), same token; nothing is written to the mailbox.
   */
  async readSentItems(options: { limit?: number } = {}): Promise<OutlookSentMessage[]> {
    const limit = Math.max(1, Math.min(50, Math.floor(options.limit ?? 25)));
    const token = await this.ensureAccessToken();
    const url =
      `${SENT_URL}?$top=${limit}` +
      "&$select=id,subject,sentDateTime,body" +
      "&$orderby=sentDateTime%20desc";
    const res = await this.fetcher(url, {
      method: "GET",
      redirect: "error",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        Prefer: 'outlook.body-content-type="text"',
      },
    });
    if (res.status === 401) {
      this.accessToken = null;
      this.lastError = "Outlook token refused (401)";
      throw new Error(this.lastError);
    }
    if (!res.ok) {
      this.lastError = `Microsoft Graph answered ${res.status}`;
      throw new Error(this.lastError);
    }
    const data = (await res.json()) as { value?: unknown };
    this.lastError = null;
    return parseSentMessages(data.value);
  }

  /** Forgets stored tokens and stops any pending sign-in. */
  async disconnect(): Promise<void> {
    await this.cancelSignIn();
    this.accessToken = null;
    this.lastError = null;
    await this.host.clearRefreshToken();
  }

  /** Stops any background device-code poll when the daemon shuts down. */
  async stop(): Promise<void> {
    await this.cancelSignIn();
  }

  private async cancelSignIn(): Promise<void> {
    this.pendingPrompt = null;
    if (this.signInController) {
      this.signInController.abort();
      await this.signInDone;
      this.signInController = null;
    }
  }

  private async pollDeviceToken(
    clientId: string,
    deviceCode: string,
    expiresAtMs: number,
    initialDelayMs: number,
    signal: AbortSignal,
  ): Promise<void> {
    let delayMs = initialDelayMs;
    while (!signal.aborted && this.now() < expiresAtMs) {
      await this.pause(delayMs, signal);
      if (signal.aborted) return;
      try {
        const body = new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          client_id: clientId,
          device_code: deviceCode,
        });
        const res = await this.fetcher(TOKEN_URL, {
          method: "POST",
          redirect: "error",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: body.toString(),
          signal,
        });
        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (res.ok && typeof data.access_token === "string") {
          const ttlSec = Math.max(60, Number(data.expires_in) || 3600);
          this.accessToken = { value: data.access_token, expiresAt: this.now() + ttlSec * 1000 };
          if (typeof data.refresh_token === "string" && data.refresh_token.trim()) {
            await this.host.saveRefreshToken(encodeRefresh(data.refresh_token.trim()));
          }
          this.pendingPrompt = null;
          this.lastError = null;
          return;
        }
        const errCode = typeof data.error === "string" ? data.error : `HTTP ${res.status}`;
        if (errCode === "authorization_pending") continue;
        if (errCode === "slow_down") {
          delayMs += this.pollDelayMs ?? 5000;
          continue;
        }
        this.pendingPrompt = null;
        this.lastError = `Outlook sign-in stopped (${errCode})`;
        return;
      } catch (error) {
        if (signal.aborted) return;
        this.pendingPrompt = null;
        this.lastError = String(error instanceof Error ? error.message : error).slice(0, 120);
        return;
      }
    }
    if (!signal.aborted) {
      this.pendingPrompt = null;
      this.lastError = "Outlook sign-in code expired";
    }
  }

  private async ensureAccessToken(): Promise<string> {
    if (this.accessToken && this.accessToken.expiresAt - this.now() > REFRESH_MARGIN_MS) {
      return this.accessToken.value;
    }
    const stored = await this.host.refreshToken();
    if (!stored) throw new Error("Outlook is not connected");
    const clientId = (await this.host.clientId())?.trim() ?? "";
    if (!isClientId(clientId)) throw new Error("Outlook client ID is not configured");

    const body = new URLSearchParams({
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: decodeRefresh(stored),
      scope: OUTLOOK_SCOPE,
    });
    const res = await this.fetcher(TOKEN_URL, {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || typeof data.access_token !== "string") {
      const errCode = typeof data.error === "string" ? data.error : `HTTP ${res.status}`;
      if (errCode === "invalid_grant") {
        this.accessToken = null;
        await this.host.clearRefreshToken();
        this.lastError = "Outlook sign-in expired";
        throw new Error(this.lastError);
      }
      this.lastError = `Outlook token refresh failed (${errCode})`;
      throw new Error(this.lastError);
    }

    const ttlSec = Math.max(60, Number(data.expires_in) || 3600);
    this.accessToken = { value: data.access_token, expiresAt: this.now() + ttlSec * 1000 };
    if (typeof data.refresh_token === "string" && data.refresh_token.trim()) {
      await this.host.saveRefreshToken(encodeRefresh(data.refresh_token.trim()));
    }
    return this.accessToken.value;
  }

  private pause(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      if (signal.aborted) {
        resolve();
        return;
      }
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal.addEventListener("abort", done);
    });
  }
}
