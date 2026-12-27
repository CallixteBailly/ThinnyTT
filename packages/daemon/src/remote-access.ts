import { createHash, randomBytes, timingSafeEqual, X509Certificate } from "node:crypto";
import type { ServerWebSocket } from "bun";
import { homedir, networkInterfaces } from "node:os";
import { join } from "node:path";
import type { NotifyPayload, PairingCode, RemoteAccessPayload, RemoteAccessProblem, RemoteDevice, RemoteDeviceView } from "@thinnytt/shared";
import type { ThinnyDatabase } from "./db";

/**
 * The second ear of the daemon: the one a phone talks to. The first ear stays on the loopback
 * and keeps the token of the daemon. This one listens on every interface, only once the owner
 * turns it on, and knows paired phones alone.
 *
 * A phone links once. The owner asks for six digits on the Mac, the phone enters them within two
 * minutes, and it receives a token of its own. The daemon keeps the hash of that token; the token
 * of the daemon never crosses the network. A phone lost is revoked on the Mac, and nothing else
 * changes.
 *
 * Everything a paired phone asks is handed to the first ear, in the same process: the request
 * keeps its own address, only its headers change, and no request leaves the machine. A phone is
 * refused what is kept for the Mac: the key of the assistant, the connectors, the settings it
 * could loosen, the pairing itself. Plain HTTP, the words travel in clear on the network: away
 * from home, the owner passes by Tailscale. With the two files of a certificate named, the ear
 * speaks HTTPS: a certificate that cannot be read, or that the server refuses, closes the ear
 * rather than falling back to plain HTTP.
 */

/** How long a code stays valid once it is shown on the Mac. */
export const PAIRING_TTL_MS = 120_000;
/** Wrong codes one address may try during that time. The next one is refused without being read. */
export const PAIRING_ATTEMPTS = 5;
export const DEVICE_NAME_MAX = 60;
/** The start of the token of a phone: it never passes for the token of the daemon. */
export const DEVICE_TOKEN_PREFIX = "tdv_";
/**
 * The header the second ear adds to what a paired phone hands to the first ear. It is deleted
 * from what the phone sent, so a caller cannot forge it: only the second ear writes it, with the
 * id of the phone it authenticated.
 */
export const DEVICE_HEADER = "x-thinnytt-device";
/** The longest body the page of pairing may send. */
const PAIR_BODY_MAX = 4096;
/** A phone is written down as seen at most this often. */
const SEEN_EVERY_MS = 60_000;

/**
 * What a paired phone is refused. The rest of the API goes as if it came from the owner: orders,
 * sessions, approvals, the assistant, the tasks, the screen of the Mac.
 */
export function isRemotePathAllowed(method: string, pathname: string): boolean {
  if (pathname === "/api/remote" || pathname.startsWith("/api/remote/")) return false;
  if (pathname.startsWith("/api/assistant-key")) return false;
  if (pathname.startsWith("/api/connectors/")) return false;
  // The engine of the voice is installed and spoken from the Mac alone.
  if (pathname.startsWith("/api/tts")) return false;
  // The usage is read (the dashboard shows it); its export and its limit stay on the Mac.
  if (pathname.startsWith("/api/usage/") || pathname === "/api/usage/export" || pathname === "/api/usage/limit") return false;
  if (pathname === "/api/assistant/memory/export") return false;
  if (pathname === "/api/assistant/memory/import") return false;
  if (method === "POST" && /^\/api\/assistant\/skills\/[^/]+\/promote$/.test(pathname)) return false;
  if (pathname === "/api/computer-use/permissions") return false;
  if (method !== "GET" && (pathname === "/api/subagents" || pathname.startsWith("/api/subagents/"))) return false;

  // A specialist is written from the Mac alone.
  if (method !== "GET" && (pathname === "/api/specialists" || pathname.startsWith("/api/specialists/"))) {
    return false;
  }
  // The list and the removal of the push subscriptions, and the sending of a test, stay on the
  // Mac. A phone subscribes and unsubscribes itself through /api/push/subscribe.
  if (pathname === "/api/push/subscriptions" || pathname.startsWith("/api/push/subscriptions/")) return false;
  if (method === "POST" && pathname === "/api/push/test") return false;
  // The inventory is read from a phone; asking it again is done from the Mac.
  if (method !== "GET" && /^\/api\/(hooks|commands)(\/|$)/.test(pathname)) return false;
  if (method !== "GET" && pathname.startsWith("/api/harness")) return false;
  if (method !== "GET" && pathname.startsWith("/api/marketplace")) return false;
  // The branches and the settings of a project are changed from the Mac alone.
  const projectWrite = pathname.match(/^\/api\/projects\/([^/]+)(\/.*)?$/);
  if (method !== "GET" && projectWrite && (projectWrite[2] === undefined || projectWrite[2]?.startsWith("/skills") || projectWrite[2]?.startsWith("/branches"))) {
    return false;
  }
  // The settings are read (the console starts with them) and never written from a phone.
  return method === "GET" || pathname !== "/api/settings";
}

/** Six digits, from 000000 to 999999, each as likely as the other. */
export function generatePairingCode(random: () => number = Math.random): string {
  return String(Math.floor(random() * 1_000_000)).padStart(6, "0");
}

/** What the daemon keeps of the token of a phone. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function safeEquals(given: string, expected: string): boolean {
  if (!given || !expected) return false;
  const a = Buffer.from(given, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The name a phone gives itself, kept short; one that sent nothing is called a phone. */
export function cleanDeviceName(name: unknown): string {
  if (typeof name !== "string") return "Phone";
  const clean = name.replace(/\s+/g, " ").trim().slice(0, DEVICE_NAME_MAX);
  return clean || "Phone";
}

/** The IPv4 addresses a phone could type to reach this machine on its network. */
export function localAddresses(): string[] {
  const found: string[] = [];
  for (const interfaces of Object.values(networkInterfaces())) {
    for (const nic of interfaces ?? []) {
      if (nic.family === "IPv4" && !nic.internal) found.push(nic.address);
    }
  }
  return found;
}

/**
 * A path of a setting that starts with ~ is a word of the shell of the owner, not a path: it is
 * expanded here, at the only place the value is read for use. The stored setting keeps `~` as
 * typed, so it still says the right home if the daemon moves, and the console shows what the
 * owner wrote.
 */
function expandHome(path: string): string {
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return join(homedir(), path.slice(2));
  return path;
}

/**
 * A name a phone could type as it is: letters, digits, dots and hyphens, 253 characters at most,
 * no dot out of place. A name with a space, a wildcard, a port, a path or letters outside the
 * ASCII of a host name carries a character this shape refuses; a name of digits and dots alone
 * is an address written as a literal (an IPv4 that sits in a DNS entry), not a name to type.
 */
function isHostName(name: string): boolean {
  if (!name || name.length > 253) return false;
  if (!/^[A-Za-z0-9.-]+$/.test(name)) return false;
  if (name.startsWith(".") || name.endsWith(".") || name.includes("..")) return false;
  return !name.split(".").every((label) => /^\d+$/.test(label));
}

/**
 * The host names in the subject alternative names of a certificate, at most four, read with
 * X509Certificate of node:crypto (no X.509 is parsed by hand). Each gives the ear an address of
 * its own; anything that is not a plain host name (an IP, an email, an odd string) is skipped.
 */
export function certificateHosts(certificate: string): string[] {
  try {
    const altNames = new X509Certificate(certificate).subjectAltName ?? "";
    const hosts: string[] = [];
    for (const entry of altNames.split(",")) {
      const name = entry.trim();
      if (!name.startsWith("DNS:")) continue;
      const host = name.slice(4).trim();
      if (isHostName(host) && !hosts.includes(host)) hosts.push(host);
      if (hosts.length === 4) break;
    }
    return hosts;
  } catch {
    return [];
  }
}

/** The paths of the certificate disappear from what is logged: they say where key material lives. */
function withoutPaths(message: string, paths: string[]): string {
  let clean = message;
  for (const path of paths) clean = clean.split(path).join("<path>");
  return clean;
}

/** The four settings of the ear, as `RemoteAccess.sync` reads them. */
export interface RemoteEarSettings {
  remoteAccessEnabled: boolean;
  remoteAccessPort: number;
  remoteAccessTlsCert: string;
  remoteAccessTlsKey: string;
}

/** A phone as the list shows it: never more than its name, when it last came, and whether it listens. */
export function publicDevice(device: RemoteDevice, connected = false): RemoteDeviceView {
  return {
    id: device.id,
    name: device.name,
    createdAt: device.createdAt,
    lastSeenAt: device.lastSeenAt,
    revokedAt: device.revokedAt,
    connected,
  };
}

const PAGE_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  // One script, from this origin; no frame, no address bar to fool.
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
};

const SCRIPT_HEADERS = {
  ...PAGE_HEADERS,
  "Content-Type": "application/javascript; charset=utf-8",
};

const PAIRING_PAGE = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<title>ThinnyTT</title>
<style>
:root { color-scheme: dark; }
* { box-sizing: border-box; }
body {
  margin: 0;
  min-height: 100vh;
  min-height: 100dvh;
  display: flex;
  justify-content: center;
  background: #1f1e1c;
  color: #f3f1ea;
  font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
}
main { width: 100%; max-width: 360px; padding: 64px 24px 32px; }
h1 { margin: 0; font-size: 13px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: #a3a096; }
h2 { margin: 8px 0 0; font-size: 24px; font-weight: 600; }
p { margin: 16px 0 0; color: #b9b6ac; }
form { margin-top: 32px; display: flex; flex-direction: column; gap: 16px; }
label { display: block; margin-bottom: 8px; font-size: 14px; color: #b9b6ac; }
input {
  width: 100%;
  height: 48px;
  padding: 0 16px;
  border: 1px solid #4a4943;
  border-radius: 8px;
  background: #262522;
  color: #f3f1ea;
  font: inherit;
}
#code { font-size: 32px; letter-spacing: 0.32em; text-align: center; }
input:focus { outline: 2px solid #f2b705; outline-offset: 0; border-color: #4a4943; }
button {
  height: 48px;
  margin-top: 8px;
  border: 0;
  border-radius: 8px;
  background: #f2b705;
  color: #1b1d21;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
button:hover { background: #ffc61a; }
button:disabled { opacity: 0.6; cursor: default; }
.error { min-height: 24px; margin: 0; font-size: 14px; color: #f28b82; }
</style>
</head>
<body>
<main>
  <h1>ThinnyTT</h1>
  <h2 data-t="title"></h2>
  <p data-t="text"></p>
  <form id="pair" autocomplete="off" novalidate>
    <div>
      <label for="code" data-t="code"></label>
      <input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]*" required>
    </div>
    <div>
      <label for="name" data-t="name"></label>
      <input id="name" name="name" maxlength="60">
    </div>
    <p id="error" class="error" role="alert"></p>
    <button id="link" type="submit" data-t="button"></button>
  </form>
</main>
<script src="/pair.js"></script>
</body>
</html>
`;

const PAIRING_SCRIPT = `(function () {
  "use strict";
  var french = (navigator.language || "").toLowerCase().indexOf("fr") === 0;
  var words = french
    ? {
        title: "Relier ce téléphone",
        text: "Entre le code affiché sur ton Mac. Il reste valable deux minutes et ne sert qu'une fois.",
        code: "Code",
        name: "Nom de ce téléphone",
        button: "Relier",
        badCode: "Code inconnu ou périmé.",
        tooMany: "Trop d'essais : attends une minute.",
        refused: "Le démon n'a pas relié ce téléphone.",
        noAnswer: "Le démon n'a pas répondu."
      }
    : {
        title: "Link this phone",
        text: "Enter the code shown on your Mac. It holds for two minutes and works once.",
        code: "Code",
        name: "Name of this phone",
        button: "Link",
        badCode: "Unknown or expired code.",
        tooMany: "Too many attempts: wait a minute.",
        refused: "The daemon did not link this phone.",
        noAnswer: "The daemon did not answer."
      };
  document.documentElement.lang = french ? "fr" : "en";
  var nodes = document.querySelectorAll("[data-t]");
  for (var i = 0; i < nodes.length; i += 1) {
    nodes[i].textContent = words[nodes[i].getAttribute("data-t")];
  }
  var ua = navigator.userAgent || "";
  var name = document.getElementById("name");
  name.value = /Android/i.test(ua) ? "Android" : /iPhone|iPad|iPod/i.test(ua) ? "iPhone" : french ? "Téléphone" : "Phone";
  var form = document.getElementById("pair");
  var code = document.getElementById("code");
  var error = document.getElementById("error");
  var button = document.getElementById("link");
  form.addEventListener("submit", async function (event) {
    event.preventDefault();
    error.textContent = "";
    button.disabled = true;
    try {
      var response = await fetch("/pair", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: code.value.trim(), name: name.value.trim() })
      });
      if (response.status === 429) {
        error.textContent = words.tooMany;
        return;
      }
      if (!response.ok) {
        error.textContent = response.status === 401 ? words.badCode : words.refused;
        return;
      }
      var body = await response.json();
      // The token stays in the local storage: a session of the browser ends when the app is closed.
      window.localStorage.setItem("thinnytt_device_token", body.deviceToken);
      window.location.replace("/");
    } catch (failure) {
      error.textContent = words.noAnswer;
    } finally {
      button.disabled = false;
    }
  });
  code.focus();
})();
`;

interface RemoteSocketData {
  /** The link to the first ear, opened when the phone was upgraded. */
  upstream: WebSocket;
}

type RemoteServer = ReturnType<typeof Bun.serve<RemoteSocketData>>;

export interface RemoteAccessOptions {
  db: ThinnyDatabase;
  /** The first ear of the daemon: it answers in this process, from its own address on the loopback. */
  upstream: {
    port: number;
    token: string;
    answer: (request: Request) => Promise<Response> | Response;
    /** True while a socket of that device is open on the first ear. */
    isConnected?: (deviceId: string) => boolean;
    /** Sends a message to the sockets of that device; how many received it. */
    notify?: (deviceId: string, payload: NotifyPayload) => number;
  };
  port: number;
  /** Every interface by default. `127.0.0.1` keeps the second ear to this machine, as in the tests. */
  hostname?: string;
  /** The addresses a phone could type to reach this machine. The ones of the network by default. */
  addresses?: () => string[];
  now?: () => number;
}

export class RemoteAccess {
  private server: RemoteServer | null = null;
  private port: number;
  private pairing: { code: string; expiresAt: number } | null = null;
  /** When each address last tried a code. */
  private attempts = new Map<string, number[]>();
  /** True only while the ear listens with its certificate: the addresses then start with https. */
  private secure = false;
  /** The last reason the ear could not start, kept until it starts or is turned off. */
  private problem: RemoteAccessProblem | null = null;
  /** The four settings the ear runs under now, to see when one of them changes. */
  private lastCert = "";
  private lastKey = "";
  /** The host names of the certificate in use, for the addresses of the overview. */
  private certHosts: string[] = [];
  private readonly now: () => number;

  constructor(private readonly options: RemoteAccessOptions) {
    this.port = options.port;
    this.now = options.now ?? Date.now;
  }

  get listening(): boolean {
    return this.server !== null;
  }

  /**
   * Follows the settings: starts the second ear, stops it, moves it to another port, or turns it
   * from plain HTTP to HTTPS and back. Answers true when something changed. A port already taken
   * or a refused certificate is said on the error output, not thrown: the first ear must keep
   * serving, and the reason stays in the overview until the ear starts.
   *
   * The two files of the certificate are read here, the only place the ear needs them: a value
   * that starts with ~ is expanded against the home of the owner just before, and the contents
   * are handed to the server, so no path of key material travels anywhere else.
   */
  async sync(settings: RemoteEarSettings): Promise<boolean> {
    if (settings.remoteAccessEnabled !== true) {
      // Off on purpose: no reason is kept, the owner closed the ear himself.
      this.problem = null;
      if (!this.listening) return false;
      await this.stop();
      return true;
    }
    const port = settings.remoteAccessPort;
    const cert = typeof settings.remoteAccessTlsCert === "string" ? settings.remoteAccessTlsCert : "";
    const key = typeof settings.remoteAccessTlsKey === "string" ? settings.remoteAccessTlsKey : "";
    if (this.listening && this.port === port && this.lastCert === cert && this.lastKey === key) return false;
    if (this.listening) await this.stop();
    const certPath = expandHome(cert);
    const keyPath = expandHome(key);
    let tls: { cert: string; key: string } | null = null;
    let hosts: string[] = [];
    if (cert.length > 0 && key.length > 0) {
      try {
        const [certificate, privateKey] = await Promise.all([Bun.file(certPath).text(), Bun.file(keyPath).text()]);
        tls = { cert: certificate, key: privateKey };
        hosts = certificateHosts(certificate);
      } catch (err) {
        this.problem = "tls_unreadable";
        const message = err instanceof Error ? err.message : String(err);
        console.error(`[remote] the phones will not reach this daemon: ${withoutPaths(message, [certPath, keyPath])}`);
        return false;
      }
    }
    try {
      await this.start(port, tls);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // A TLS failure is the server refusing the certificate; a plain one is, in practice, a
      // port another program holds.
      this.problem = tls ? "tls_rejected" : "port_taken";
      console.error(`[remote] the phones will not reach this daemon: ${message}`);
      return false;
    }
    this.problem = null;
    this.lastCert = cert;
    this.lastKey = key;
    this.certHosts = hosts;
    return true;
  }

  async start(port: number = this.port, tls: { cert: string; key: string } | null = null): Promise<number> {
    if (this.server) return this.server.port ?? this.port;
    this.port = port;
    const server = Bun.serve<RemoteSocketData>({
      hostname: this.options.hostname ?? "0.0.0.0",
      port,
      ...(tls ? { tls } : {}),
      websocket: {
        open: (ws) => {
          const { upstream } = ws.data;
          upstream.addEventListener("message", (event) => {
            if (ws.readyState !== 1) return;
            const data = (event as MessageEvent).data;
            ws.send(typeof data === "string" ? data : String(data));
          });
          // The first ear gone or refusing: the phone learns it by the closing of its own socket.
          const closePhone = () => {
            try {
              ws.close();
            } catch {
              // Already closed
            }
          };
          upstream.addEventListener("close", closePhone);
          upstream.addEventListener("error", closePhone);
        },
        message: (ws, rawMessage) => {
          const { upstream } = ws.data;
          if (upstream.readyState !== 1) return;
          const text = typeof rawMessage === "string" ? rawMessage : new TextDecoder().decode(rawMessage);
          upstream.send(text);
        },
        close: (ws) => {
          try {
            ws.data.upstream.close();
          } catch {
            // The link to the first ear was already closed
          }
        },
      },
      fetch: (req, srv) => this.handle(req, srv),
    });
    this.server = server;
    this.secure = tls !== null;
    return server.port ?? port;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    this.secure = false;
    this.certHosts = [];
    this.pairing = null;
    this.attempts.clear();
    if (!server) return;
    // The sockets close at once: each of them then closes its link to the first ear.
    await server.stop(true);
  }

  /** Six digits to enter on a phone. A code asked for again replaces the one before it. */
  issuePairingCode(): PairingCode {
    const code = generatePairingCode();
    const expiresAt = this.now() + PAIRING_TTL_MS;
    this.pairing = { code, expiresAt };
    this.attempts.clear();
    return { code, expiresAt: new Date(expiresAt).toISOString() };
  }

  /** What the settings of the Mac show about the second ear. */
  overview(): RemoteAccessPayload {
    // The port the ear really holds: a start on port 0 was given a random one.
    const port = this.server?.port ?? this.port;
    // Read once: the interfaces do not change between the two reads of one answer.
    const found = (this.options.addresses ?? localAddresses)();
    const addresses: string[] = [];
    if (this.listening) {
      // With a certificate, the names it carries come first: they are the addresses the owner
      // meant when he made it. The IPv4 of each interface follow.
      if (this.secure) {
        for (const host of this.certHosts) addresses.push(`https://${host}:${port}/pair`);
      }
      for (const address of found) {
        addresses.push(`${this.secure ? "https" : "http"}://${address}:${port}/pair`);
      }
    }
    return {
      enabled: this.listening,
      secure: this.secure,
      port,
      problem: this.problem,
      addresses,
      pairing: this.pendingPairing(),
      pairingLink: this.pairingLink(addresses),
      devices: this.options.db.listRemoteDevices().map((device) =>
        publicDevice(device, this.options.upstream.isConnected?.(device.id) === true),
      ),
    };
  }

  revokeDevice(id: string): void {
    this.options.db.revokeRemoteDevice(id, new Date(this.now()).toISOString());
  }

  /** Sends a message to the sockets of one paired device. How many received it. */
  notifyDevice(id: string, payload: NotifyPayload): number {
    return this.options.upstream.notify?.(id, payload) ?? 0;
  }

  /**
   * The link that pairs the application in one gesture: the scheme of the application, the first
   * address of this machine without its page of pairing, and the code that waits.
   */
  private pairingLink(addresses: string[]): string | null {
    const pairing = this.pendingPairing();
    const first = addresses[0];
    if (!pairing || !first) return null;
    return `thinnytt://pair?base=${encodeURIComponent(first.replace(/\/pair$/, ""))}&code=${encodeURIComponent(pairing.code)}`;
  }

  private pendingPairing(): PairingCode | null {
    if (!this.pairing) return null;
    if (this.pairing.expiresAt <= this.now()) {
      this.pairing = null;
      return null;
    }
    return { code: this.pairing.code, expiresAt: new Date(this.pairing.expiresAt).toISOString() };
  }

  /** The phone behind a request, or null: no token, a token of another kind, a phone revoked. */
  private authenticate(req: Request, url: URL): RemoteDevice | null {
    const header = req.headers.get("authorization") ?? "";
    const bearer = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    const presented = bearer || url.searchParams.get("token") || "";
    if (!presented.startsWith(DEVICE_TOKEN_PREFIX)) return null;
    const device = this.options.db.findRemoteDeviceByTokenHash(hashToken(presented));
    if (!device || device.revokedAt) return null;
    const now = this.now();
    if (!device.lastSeenAt || Date.parse(device.lastSeenAt) < now - SEEN_EVERY_MS) {
      this.options.db.touchRemoteDevice(device.id, new Date(now).toISOString());
    }
    return device;
  }

  /** Counts a try from an address. False once it had its share during the life of a code. */
  private takeAttempt(address: string): boolean {
    const now = this.now();
    const recent = (this.attempts.get(address) ?? []).filter((at) => now - at < PAIRING_TTL_MS);
    if (recent.length >= PAIRING_ATTEMPTS) return false;
    recent.push(now);
    this.attempts.set(address, recent);
    return true;
  }

  private async pair(req: Request, srv: { requestIP(request: Request): { address: string } | null }): Promise<Response> {
    if (!this.takeAttempt(srv.requestIP(req)?.address ?? "unknown")) {
      return this.json(req, { error: "Too many attempts" }, 429);
    }
    let body: { code?: unknown; name?: unknown } = {};
    try {
      const text = await req.text();
      if (text.length > PAIR_BODY_MAX) return this.json(req, { error: "Body too long" }, 413);
      const parsed: unknown = text.trim() ? JSON.parse(text) : {};
      body = parsed && typeof parsed === "object" ? (parsed as { code?: unknown; name?: unknown }) : {};
    } catch {
      return this.json(req, { error: "Invalid body" }, 400);
    }
    const pairing = this.pendingPairing();
    const code = typeof body.code === "string" ? body.code.trim() : "";
    if (!pairing || !safeEquals(code, pairing.code)) {
      return this.json(req, { error: "Unknown or expired code" }, 401);
    }
    // One use, whoever sends the second request.
    this.pairing = null;
    const token = DEVICE_TOKEN_PREFIX + randomBytes(32).toString("base64url");
    const device = this.options.db.createRemoteDevice({
      name: cleanDeviceName(body.name),
      tokenHash: hashToken(token),
      createdAt: new Date(this.now()).toISOString(),
    });
    return this.json(req, { deviceToken: token, device: publicDevice(device) });
  }

  private async handle(req: Request, srv: RemoteServer): Promise<Response> {
    const url = new URL(req.url);
    const pathname = url.pathname;
    const method = req.method.toUpperCase();

    // What a phone that holds no token may reach: the proof that the ear is there, the page that
    // links it and the script of that page.
    if (method === "GET" && pathname === "/healthz") return this.json(req, { ok: true });
    if (method === "GET" && pathname === "/pair") {
      return new Response(PAIRING_PAGE, { headers: PAGE_HEADERS });
    }
    if (method === "GET" && pathname === "/pair.js") {
      return new Response(PAIRING_SCRIPT, { headers: SCRIPT_HEADERS });
    }
    if (method === "POST" && pathname === "/pair") return this.pair(req, srv);
    if (pathname === "/pair" || pathname === "/pair.js") {
      return this.json(req, { error: "Not found" }, 404);
    }

    const device = this.authenticate(req, url);

    if (pathname === "/ws") {
      if (!device) return this.json(req, { error: "Unauthorized" }, 401);
      // The id of the phone travels beside the token of the daemon, which the caller never sees:
      // the first ear then knows which device listens, and can speak to it alone.
      const upstreamToken = encodeURIComponent(this.options.upstream.token);
      const upstreamDevice = encodeURIComponent(device.id);
      const upstream = new WebSocket(`ws://127.0.0.1:${this.options.upstream.port}/ws?token=${upstreamToken}&device=${upstreamDevice}`);
      const upgraded = srv.upgrade(req, { data: { upstream } });
      if (upgraded) return undefined as unknown as Response;
      upstream.close();
      return this.json(req, { error: "WebSocket upgrade failed" }, 400);
    }

    if (pathname.startsWith("/api/") || pathname.startsWith("/hooks/")) {
      if (!device) return this.json(req, { error: "Unauthorized" }, 401);
      if (!isRemotePathAllowed(method, pathname)) return this.json(req, { error: "Forbidden from a phone" }, 403);
      return this.hand(req, device);
    }

    // The pages and the files of the console hold no secret: they are read as on the loopback.
    if (method === "GET" || method === "HEAD") return this.hand(req);
    return this.json(req, { error: "Not found" }, 404);
  }

  /**
   * Hands a request to the first ear, in this process. The request keeps its own address: the
   * first ear reads the path and the query alone. Only its headers change: those of the network
   * go, a paired phone comes as the daemon itself, whose token the caller saw, and it carries the
   * id the daemon gave it in the header of a device. No caller can forge that header: it is
   * deleted from what came in, whatever the route, and written alone by this ear.
   */
  private hand(req: Request, device?: RemoteDevice): Promise<Response> | Response {
    const headers = new Headers(req.headers);
    headers.delete("host");
    headers.delete("authorization");
    headers.delete(DEVICE_HEADER);
    if (device) {
      headers.set("authorization", `Bearer ${this.options.upstream.token}`);
      headers.set(DEVICE_HEADER, device.id);
    }
    return this.options.upstream.answer(new Request(req, { headers }));
  }

  private json(req: Request, body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
}
