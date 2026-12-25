import { spawn, type ChildProcess, type StdioOptions } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import type { Readable, Writable } from "node:stream";
import { isPrivateOrReservedAddress } from "./net-guard";

/**
 * Isolated headless browser driven over the Chrome DevTools Protocol pipe.
 * Runs a throwaway profile with no owner cookies or logins, opens no network
 * debugging port, and blocks every navigation or subresource request whose
 * destination is not a public HTTP(S) host.
 */

export type IsolatedBrowserRunner = "chrome" | "docker";

export interface IsolatedBrowserStatus {
  available: boolean;
  runner: IsolatedBrowserRunner;
  binaryPath: string | null;
  running: boolean;
  currentUrl: string | null;
  lastError: string | null;
}

export interface IsolatedBrowserEvent {
  type: "opened" | "closed" | "blocked" | "error";
  url?: string;
  message?: string;
}

export type DnsLookupFn = (host: string) => Promise<{ address: string; family: number }[]>;

export interface BrowserProtocolMessage {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string };
  sessionId?: string;
}

export interface BrowserProcessHandle {
  /** Throwaway profile directory associated with this process, if any. */
  readonly profileDir: string | null;
  /** Send one CDP message over the duplex transport. */
  send(message: BrowserProtocolMessage): void;
  /** Subscribe to incoming CDP answers and events. */
  onMessage(listener: (message: BrowserProtocolMessage) => void): void;
  /** Subscribe to browser process termination. */
  onExit(listener: (info: { code: number | null; signal: string | null }) => void): void;
  /** Terminate the browser process. */
  kill(): Promise<void> | void;
}

export interface BrowserLaunchContext {
  runner: IsolatedBrowserRunner;
  binaryPath: string;
  profileDir: string | null;
  log?: (line: string) => void;
}

export interface BrowserLauncher {
  /** Optional binary path override for status reporting and injected fakes. */
  readonly binaryPath?: string | null;
  /** Start the browser process and return its CDP message transport. */
  start(context: BrowserLaunchContext): Promise<BrowserProcessHandle> | BrowserProcessHandle;
}

export interface IsolatedBrowserOptions {
  now?: () => number;
  runner?: IsolatedBrowserRunner;
  idleMs?: number;
  commandTimeoutMs?: number;
  screenshotDir?: string;
  allowLoopbackForTests?: boolean;
  launch?: BrowserLauncher;
  dnsLookup?: DnsLookupFn;
  log?: (line: string) => void;
}

const CHROME_BIN = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const CHROMIUM_BIN = "/Applications/Chromium.app/Contents/MacOS/Chromium";
const EDGE_BIN = "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge";
/** The browsers of Linux, where the distribution or a snap holds them. */
const CHROME_LINUX_BINS = [
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/snap/bin/chromium",
] as const;
type ChromeBinaryPath =
  | typeof CHROME_BIN
  | typeof CHROMIUM_BIN
  | typeof EDGE_BIN
  | (typeof CHROME_LINUX_BINS)[number];
/** Every path the chrome runner looks at, macOS and Linux. */
export const CHROME_CANDIDATES: readonly ChromeBinaryPath[] = [
  CHROME_BIN,
  CHROMIUM_BIN,
  EDGE_BIN,
  ...CHROME_LINUX_BINS,
];

const DOCKER_BIN_USR_LOCAL = "/usr/local/bin/docker";
const DOCKER_BIN_HOMEBREW = "/opt/homebrew/bin/docker";
const DOCKER_BIN_APP = "/Applications/Docker.app/Contents/Resources/bin/docker";
type DockerBinaryPath = typeof DOCKER_BIN_USR_LOCAL | typeof DOCKER_BIN_HOMEBREW | typeof DOCKER_BIN_APP;
const DOCKER_CANDIDATES: readonly DockerBinaryPath[] = [
  DOCKER_BIN_USR_LOCAL,
  DOCKER_BIN_HOMEBREW,
  DOCKER_BIN_APP,
];

/** Default public container image (Alpine Chromium at /usr/bin/chromium-browser, non-root user chrome). */
const DEFAULT_DOCKER_IMAGE = "zenika/alpine-chrome:latest";
const DOCKER_CHROMIUM_BIN = "/usr/bin/chromium-browser";
const DOCKER_IMAGE_ENV_VAR = "THINNY_BROWSER_DOCKER_IMAGE";
const DOCKER_IMAGE_REGEX =
  /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?(?::[0-9]{2,5})?(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*){0,4}(?::[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}|@sha256:[a-f0-9]{64})?$/;
const DOCKER_CONTAINER_SCRIPT = [
  "exec 3<&0 4>&1 1>&2;",
  `exec ${DOCKER_CHROMIUM_BIN}`,
  "--headless=new",
  "--no-sandbox",
  "--remote-debugging-pipe",
  "--user-data-dir=/tmp/thinny-profile",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-extensions",
  "--disable-sync",
  "--password-store=basic",
  "--disable-background-networking",
  "about:blank",
].join(" ");

const PROFILE_DIR_PREFIX = "thinny-browser-";
/** What holds web content of a site, and so needs the guard before it starts (a page gets it too). */
const FRAME_TYPES = new Set(["iframe", "webview", "background_page"]);
const WORKER_TYPES = new Set(["worker", "dedicated_worker", "shared_worker", "service_worker", "all_worker"]);
/** Runs in every frame before its own scripts: no page of the isolated browser opens another one. */
const NO_POPUP_SCRIPT = [
  "(() => {",
  "  try {",
  "    Object.defineProperty(window, 'open', { value: function () { return null; }, writable: false, configurable: false });",
  "  } catch {}",
  "})();",
].join("\n");
const DEFAULT_SCREENSHOT_DIR_NAME = "thinny-browser-screenshots";
const DNS_CACHE_TTL_MS = 60_000;
const DNS_CACHE_MAX_ENTRIES = 512;
const DEFAULT_IDLE_MS = 300_000;
const DEFAULT_COMMAND_TIMEOUT_MS = 15_000;
const STALE_PROFILE_MS = 24 * 60 * 60_000;
const NAVIGATION_TIMEOUT_MS = 30_000;
const LOAD_WAIT_MS = 8_000;
const DEFAULT_MAX_TEXT_CHARS = 8_000;
const MAX_URL_LENGTH = 4_096;
const MAX_SELECTOR_LENGTH = 1_024;
const MAX_TYPE_CHARS = 50_000;
const MAX_TITLE_CHARS = 512;
const MAX_CDP_FRAME_BYTES = 32 * 1024 * 1024;
const KILL_GRACE_MS = 2_000;
const KILL_FORCE_MS = 1_000;

const HOSTNAME_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const BLOCKED_DOMAIN_SUFFIXES = [".localhost", ".local", ".internal", ".localdomain", ".home.arpa"];

const defaultDnsLookup: DnsLookupFn = (host) => lookup(host, { all: true, verbatim: true });

interface DnsCacheEntry {
  allowed: boolean;
  reason?: string;
  expiresAt: number;
}

const dnsCacheByLookup = new WeakMap<DnsLookupFn, Map<string, DnsCacheEntry>>();

function getDnsCache(fn: DnsLookupFn): Map<string, DnsCacheEntry> {
  let cache = dnsCacheByLookup.get(fn);
  if (!cache) {
    cache = new Map<string, DnsCacheEntry>();
    dnsCacheByLookup.set(fn, cache);
  }
  return cache;
}

function sanitizeLine(raw: unknown, maxLen = 200): string {
  const text = raw instanceof Error ? raw.message : String(raw ?? "");
  return text.replace(/\0/g, "").replace(/\s+/g, " ").trim().slice(0, maxLen) || "Unknown error";
}

function isBlockedIpAddress(address: string): boolean {
  if (isPrivateOrReservedAddress(address)) return true;
  if (isIP(address) === 6) {
    let normal: string;
    try {
      normal = new URL(`http://[${address}]`).hostname.slice(1, -1).toLowerCase();
    } catch {
      return true;
    }
    if (isPrivateOrReservedAddress(normal)) return true;
    const mappedHex = normal.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (mappedHex) {
      const high = parseInt(mappedHex[1]!, 16);
      const low = parseInt(mappedHex[2]!, 16);
      return isPrivateOrReservedAddress(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
    }
    const nat64 = normal.match(/^64:ff9b::([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (nat64) {
      const high = parseInt(nat64[1]!, 16);
      const low = parseInt(nat64[2]!, 16);
      return isPrivateOrReservedAddress(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
    }
    if (!/^[23][0-9a-f]{3}:/.test(normal)) return true;
    if (
      /^2002:/.test(normal) ||
      /^2001:(?::|0:|db8:|2:|10:|20:)/.test(normal) ||
      /^3fff:[0-9a-f]{0,3}:/.test(normal)
    ) {
      return true;
    }
  }
  return false;
}

function hasAuthorityAtSign(raw: string): boolean {
  const schemeEnd = raw.indexOf("://");
  if (schemeEnd < 0) return false;
  const rest = raw.slice(schemeEnd + 3);
  const authorityEnd = rest.search(/[/?#]/);
  const authority = authorityEnd >= 0 ? rest.slice(0, authorityEnd) : rest;
  return authority.includes("@");
}

/**
 * Validates that a browser URL is a public http/https URL without userinfo,
 * non-default ports, IP literals, localhost, or internal/local domain names.
 */
export function validateBrowserUrl(raw: string): URL {
  if (typeof raw !== "string") {
    throw new Error("URL is required");
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || trimmed.includes("\0")) {
    throw new Error("URL is required");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Invalid URL");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http and https URLs are allowed");
  }
  if (parsed.username || parsed.password || hasAuthorityAtSign(trimmed)) {
    throw new Error("Credentials in URL are not allowed");
  }
  if (parsed.port !== "") {
    throw new Error("Only default http and https ports are allowed");
  }

  const rawHost = parsed.hostname.toLowerCase();
  const unbracketed = rawHost.replace(/^\[|\]$/g, "");
  const host = unbracketed.replace(/\.+$/, "");
  if (!host) {
    throw new Error("URL host is required");
  }
  if (rawHost.includes("[") || rawHost.includes("]") || host.includes(":") || isIP(unbracketed) !== 0) {
    throw new Error("IP literals are not allowed");
  }
  if (host === "localhost" || BLOCKED_DOMAIN_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    throw new Error("Local or internal hostnames are not allowed");
  }
  if (!HOSTNAME_REGEX.test(host)) {
    throw new Error("Host must be a valid public domain name");
  }
  const tld = host.slice(host.lastIndexOf(".") + 1);
  if (/^\d+$/.test(tld)) {
    throw new Error("Host must be a valid public domain name");
  }

  return parsed;
}

async function resolvePublicHttpUrl(
  raw: string,
  dnsLookup: DnsLookupFn,
  now: () => number,
): Promise<URL> {
  const parsed = validateBrowserUrl(raw);
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  const cache = getDnsCache(dnsLookup);
  const timestamp = now();
  const cached = cache.get(host);
  if (cached && cached.expiresAt > timestamp) {
    if (!cached.allowed) {
      throw new Error(cached.reason ?? "Destination address is blocked");
    }
    return parsed;
  }

  const store = (entry: DnsCacheEntry) => {
    if (cache.size >= DNS_CACHE_MAX_ENTRIES) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
    cache.set(host, entry);
  };

  let records: { address: string; family: number }[];
  try {
    records = await dnsLookup(host);
  } catch {
    const reason = "Could not resolve host";
    store({ allowed: false, reason, expiresAt: timestamp + DNS_CACHE_TTL_MS });
    throw new Error(reason);
  }

  if (!Array.isArray(records) || records.length === 0) {
    const reason = "Host resolved to no addresses";
    store({ allowed: false, reason, expiresAt: timestamp + DNS_CACHE_TTL_MS });
    throw new Error(reason);
  }

  for (const record of records) {
    if (!record || typeof record.address !== "string" || isBlockedIpAddress(record.address)) {
      const reason = "Destination resolves to a private or reserved address";
      store({ allowed: false, reason, expiresAt: timestamp + DNS_CACHE_TTL_MS });
      throw new Error(reason);
    }
  }

  store({ allowed: true, expiresAt: timestamp + DNS_CACHE_TTL_MS });
  return parsed;
}

/**
 * Validates the URL and confirms via DNS that every resolved address is public.
 * Caches DNS verification results for 60 seconds per resolver.
 */
export async function isPublicHttpUrl(raw: string, dnsLookup?: DnsLookupFn): Promise<URL> {
  return resolvePublicHttpUrl(raw, dnsLookup ?? defaultDnsLookup, Date.now);
}

/**
 * For the tests only: a page they serve themselves, on a loopback address or as a data URL.
 * Nothing else gets through: the product never sets this.
 */
function tryValidateLoopbackTestUrl(raw: string): URL | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || trimmed.includes("\0")) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol === "data:") {
    return /^data:text\/html(?:;|$)/i.test(trimmed) ? parsed : null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password || hasAuthorityAtSign(trimmed)) return null;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "127.0.0.1" || host === "::1" || host === "localhost") {
    return parsed;
  }
  return null;
}

function findChromeBinary(): ChromeBinaryPath | null {
  for (const candidate of CHROME_CANDIDATES) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function findDockerBinary(): DockerBinaryPath | null {
  for (const candidate of DOCKER_CANDIDATES) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function resolveBinaryForRunner(runner: IsolatedBrowserRunner): string | null {
  return runner === "docker" ? findDockerBinary() : findChromeBinary();
}

/**
 * The container image the docker runner starts, from THINNY_BROWSER_DOCKER_IMAGE
 * when it holds a valid image reference, otherwise the default public image.
 */
export function resolveDockerImageName(): string {
  const override = process.env[DOCKER_IMAGE_ENV_VAR];
  if (!override || !override.trim()) {
    return DEFAULT_DOCKER_IMAGE;
  }
  const trimmed = override.trim();
  if (trimmed.length > 256 || trimmed.includes("..") || !DOCKER_IMAGE_REGEX.test(trimmed)) {
    throw new Error(`Invalid ${DOCKER_IMAGE_ENV_VAR} image reference`);
  }
  return trimmed;
}

function spawnChromeProcess(
  binaryPath: ChromeBinaryPath,
  args: string[],
  env: Record<string, string>,
): ChildProcess {
  const stdio: StdioOptions = ["ignore", "pipe", "pipe", "pipe", "pipe"];
  const options = { stdio, env, windowsHide: true };
  // The launcher only passes a path found in CHROME_CANDIDATES.
  return spawn(binaryPath, args, options);
}

function spawnDockerProcess(
  binaryPath: DockerBinaryPath,
  args: string[],
  env: Record<string, string>,
): ChildProcess {
  const stdio: StdioOptions = ["pipe", "pipe", "pipe"];
  const options = { stdio, env, windowsHide: true };
  switch (binaryPath) {
    case DOCKER_BIN_USR_LOCAL:
      return spawn(DOCKER_BIN_USR_LOCAL, args, options);
    case DOCKER_BIN_HOMEBREW:
      return spawn(DOCKER_BIN_HOMEBREW, args, options);
    case DOCKER_BIN_APP:
      return spawn(DOCKER_BIN_APP, args, options);
  }
}

function createPipeHandle(
  child: ChildProcess,
  writeStream: Writable,
  readStream: Readable,
  profileDir: string | null,
  log?: (line: string) => void,
): BrowserProcessHandle {
  const messageListeners = new Set<(message: BrowserProtocolMessage) => void>();
  const exitListeners = new Set<(info: { code: number | null; signal: string | null }) => void>();
  let exited = false;
  let exitResolvers: Array<() => void> = [];
  let pendingBuf: Buffer = Buffer.alloc(0);
  let stderrTail = "";

  const notifyExit = (code: number | null, signal: string | null) => {
    if (exited) return;
    exited = true;
    const waiters = exitResolvers;
    exitResolvers = [];
    for (const wake of waiters) wake();
    for (const listener of exitListeners) {
      try {
        listener({ code, signal });
      } catch {
        // Isolate listener failures.
      }
    }
  };

  if (child.stderr) {
    child.stderr.on("data", (chunk: Buffer | string) => {
      const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      stderrTail = (stderrTail + text).slice(-2000);
    });
  }

  writeStream.on("error", (err) => {
    log?.(`browser pipe write error: ${sanitizeLine(err)}`);
  });

  readStream.on("error", (err) => {
    log?.(`browser pipe read error: ${sanitizeLine(err)}`);
  });

  readStream.on("data", (chunk: Buffer | string) => {
    const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    pendingBuf = pendingBuf.length === 0 ? buf : Buffer.concat([pendingBuf, buf]);
    if (pendingBuf.length > MAX_CDP_FRAME_BYTES) {
      log?.("browser pipe exceeded maximum frame size, terminating process");
      pendingBuf = Buffer.alloc(0);
      try {
        child.kill("SIGKILL");
      } catch {
        // Process may already be gone.
      }
      return;
    }

    let nulIndex = pendingBuf.indexOf(0);
    while (nulIndex !== -1) {
      const frame = pendingBuf.subarray(0, nulIndex);
      pendingBuf = pendingBuf.subarray(nulIndex + 1);
      if (frame.length > 0) {
        try {
          const parsed = JSON.parse(frame.toString("utf8")) as BrowserProtocolMessage;
          if (parsed && typeof parsed === "object") {
            for (const listener of messageListeners) {
              try {
                listener(parsed);
              } catch {
                // Isolate listener failures.
              }
            }
          }
        } catch (err) {
          log?.(`browser pipe malformed JSON: ${sanitizeLine(err)}`);
        }
      }
      nulIndex = pendingBuf.indexOf(0);
    }
  });

  child.once("error", (err) => {
    log?.(`browser process error: ${sanitizeLine(err)}`);
    notifyExit(1, null);
  });

  child.once("close", (code, signal) => {
    if (code && code !== 0 && stderrTail.trim()) {
      log?.(`browser exited (${code}): ${sanitizeLine(stderrTail, 300)}`);
    }
    notifyExit(code, signal ?? null);
  });

  const waitForExit = (timeoutMs: number): Promise<boolean> => {
    if (exited) return Promise.resolve(true);
    return new Promise<boolean>((resolvePromise) => {
      const done = () => {
        clearTimeout(timer);
        resolvePromise(true);
      };
      const timer = setTimeout(() => {
        exitResolvers = exitResolvers.filter((fn) => fn !== done);
        resolvePromise(exited);
      }, timeoutMs);
      if (typeof timer.unref === "function") timer.unref();
      exitResolvers.push(done);
    });
  };

  return {
    profileDir,
    send(message: BrowserProtocolMessage) {
      if (exited || writeStream.destroyed || !writeStream.writable) {
        throw new Error("Browser protocol pipe is closed");
      }
      writeStream.write(`${JSON.stringify(message)}\0`, "utf8");
    },
    onMessage(listener) {
      messageListeners.add(listener);
    },
    onExit(listener) {
      exitListeners.add(listener);
      if (exited) {
        listener({ code: child.exitCode, signal: child.signalCode });
      }
    },
    async kill() {
      try {
        writeStream.end();
      } catch {
        // Ignore stream shutdown errors.
      }
      if (!exited) {
        try {
          child.kill("SIGTERM");
        } catch {
          // Process may have already exited.
        }
        const stopped = await waitForExit(KILL_GRACE_MS);
        if (!stopped) {
          try {
            child.kill("SIGKILL");
          } catch {
            // Process may have already exited.
          }
          await waitForExit(KILL_FORCE_MS);
        }
      }
      try {
        writeStream.destroy();
        readStream.destroy();
      } catch {
        // Ignore stream cleanup errors.
      }
    },
  };
}

/** What Chrome of this Mac is started with. `profileDir` is its HOME too. */
export function chromeRunnerArgs(profileDir: string): string[] {
  return [
    "--headless=new",
    "--remote-debugging-pipe",
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-component-extensions-with-background-pages",
    "--disable-default-apps",
    "--disable-sync",
    "--password-store=basic",
    // The profile is the HOME of this Chrome, where macOS finds no keychain: without this, Chrome asks
    // for one to store its encryption key, and a system dialog holds it until someone answers.
    "--use-mock-keychain",
    "--disable-background-networking",
    "about:blank",
  ];
}

function createDefaultLauncher(runner: IsolatedBrowserRunner): BrowserLauncher {
  return {
    start(context: BrowserLaunchContext): BrowserProcessHandle {
      if (runner === "chrome") {
        const binary = CHROME_CANDIDATES.find((c) => c === context.binaryPath);
        if (!binary) {
          throw new Error("Chrome browser binary not found");
        }
        if (!context.profileDir) {
          throw new Error("Profile directory is required for Chrome runner");
        }
        const args = chromeRunnerArgs(context.profileDir);
        const env: Record<string, string> = {
          HOME: context.profileDir,
          TMPDIR: context.profileDir,
          PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
          LANG: "en_US.UTF-8",
        };
        const child = spawnChromeProcess(binary, args, env);
        const writePipe = child.stdio[3] as Writable | null | undefined;
        const readPipe = child.stdio[4] as Readable | null | undefined;
        if (!writePipe || !readPipe) {
          try {
            child.kill("SIGKILL");
          } catch {
            // Ignore cleanup failure.
          }
          throw new Error("Could not open Chrome debugging pipe file descriptors");
        }
        return createPipeHandle(child, writePipe, readPipe, context.profileDir, context.log);
      }

      const dockerBinary = DOCKER_CANDIDATES.find((c) => c === context.binaryPath);
      if (!dockerBinary) {
        throw new Error("Docker binary not found");
      }
      const image = resolveDockerImageName();
      const args = [
        "run",
        "-i",
        "--rm",
        "--shm-size=1g",
        "--security-opt=no-new-privileges",
        "--entrypoint=",
        image,
        "sh",
        "-c",
        DOCKER_CONTAINER_SCRIPT,
      ];
      const env: Record<string, string> = {
        PATH: "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin",
        HOME: homedir(),
      };
      const child = spawnDockerProcess(dockerBinary, args, env);
      if (!child.stdin || !child.stdout) {
        try {
          child.kill("SIGKILL");
        } catch {
          // Ignore cleanup failure.
        }
        throw new Error("Could not open Docker stdio streams");
      }
      return createPipeHandle(child, child.stdin, child.stdout, null, context.log);
    },
  };
}

function readPngDimensions(bytes: Buffer): { width: number; height: number } {
  // Valid PNG starts with 8-byte signature followed by 4-byte length, "IHDR", 4-byte width, 4-byte height.
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[12] === 0x49 &&
    bytes[13] === 0x48 &&
    bytes[14] === 0x44 &&
    bytes[15] === 0x52
  ) {
    return {
      width: bytes.readUInt32BE(16),
      height: bytes.readUInt32BE(20),
    };
  }
  return { width: 0, height: 0 };
}

function removeProfileDirSafely(profileDir: string): void {
  const base = resolve(tmpdir());
  const target = resolve(profileDir);
  if (!target.startsWith(`${base}${sep}`) || !basename(target).startsWith(PROFILE_DIR_PREFIX)) {
    return;
  }
  try {
    rmSync(target, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup of throwaway profile.
  }
}

/** The profiles a killed run left behind: they hold nothing of the owner, and go after a day. */
function sweepStaleProfiles(now: number): void {
  const base = tmpdir();
  let names: string[];
  try {
    names = readdirSync(base);
  } catch {
    return;
  }
  for (const name of names) {
    if (!name.startsWith(PROFILE_DIR_PREFIX)) continue;
    const path = join(base, name);
    try {
      if (now - statSync(path).mtimeMs > STALE_PROFILE_MS) rmSync(path, { recursive: true, force: true });
    } catch {
      // Already gone, or not ours to read.
    }
  }
}

interface PendingCommand {
  resolve: (result: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Manages a single lazy, isolated browser session for the assistant.
 */
export class IsolatedBrowserService {
  private readonly now: () => number;
  private readonly runner: IsolatedBrowserRunner;
  private readonly idleMs: number;
  private readonly commandTimeoutMs: number;
  private readonly screenshotDir: string;
  private readonly allowLoopbackForTests: boolean;
  private readonly customLauncher?: BrowserLauncher;
  private readonly dnsLookup: DnsLookupFn;
  private readonly log?: (line: string) => void;

  public onEvent?: (event: IsolatedBrowserEvent) => void;

  private handle: BrowserProcessHandle | null = null;
  private ownedProfileDir: string | null = null;
  private pageSessionId: string | null = null;
  private pageTargetId: string | null = null;
  private adoption: { resolve(sessionId: string): void; reject(error: Error): void } | null = null;
  private currentUrl: string | null = null;
  private lastError: string | null = null;
  private nextCommandId = 1;
  private pending = new Map<number, PendingCommand>();
  private eventListeners = new Set<(message: BrowserProtocolMessage) => void>();
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private startingPromise: Promise<void> | null = null;
  private closingPromise: Promise<void> | null = null;

  constructor(options: IsolatedBrowserOptions = {}) {
    this.now = options.now ?? Date.now;
    this.runner = options.runner ?? "chrome";
    this.idleMs =
      typeof options.idleMs === "number" && Number.isFinite(options.idleMs) && options.idleMs > 0
        ? Math.floor(options.idleMs)
        : DEFAULT_IDLE_MS;
    this.commandTimeoutMs =
      typeof options.commandTimeoutMs === "number" &&
      Number.isFinite(options.commandTimeoutMs) &&
      options.commandTimeoutMs > 0
        ? Math.floor(options.commandTimeoutMs)
        : DEFAULT_COMMAND_TIMEOUT_MS;
    this.screenshotDir = options.screenshotDir ?? join(tmpdir(), DEFAULT_SCREENSHOT_DIR_NAME);
    this.allowLoopbackForTests = options.allowLoopbackForTests === true;
    this.customLauncher = options.launch;
    this.dnsLookup = options.dnsLookup ?? defaultDnsLookup;
    this.log = options.log;
  }

  private resolveBinary(): string | null {
    if (this.customLauncher) {
      if (this.customLauncher.binaryPath !== undefined) {
        return this.customLauncher.binaryPath;
      }
      return `mock://${this.runner}`;
    }
    return resolveBinaryForRunner(this.runner);
  }

  public status(): IsolatedBrowserStatus {
    const binaryPath = this.resolveBinary();
    return {
      available: binaryPath !== null,
      runner: this.runner,
      binaryPath,
      running: this.handle !== null && this.pageSessionId !== null,
      currentUrl: this.currentUrl,
      lastError: this.lastError,
    };
  }

  private emitEvent(event: IsolatedBrowserEvent): void {
    try {
      this.onEvent?.(event);
    } catch {
      // Isolate event listener failures.
    }
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private touchIdleTimer(): void {
    this.clearIdleTimer();
    if (!this.handle) return;
    const timer = setTimeout(() => {
      this.log?.(`closing idle browser after ${this.idleMs} ms`);
      void this.close();
    }, this.idleMs);
    if (typeof timer.unref === "function") timer.unref();
    this.idleTimer = timer;
  }

  private async guardUrl(raw: string): Promise<URL> {
    if (this.allowLoopbackForTests) {
      const loopback = tryValidateLoopbackTestUrl(raw);
      if (loopback) return loopback;
    }
    return resolvePublicHttpUrl(raw, this.dnsLookup, this.now);
  }

  private rejectAllPending(reason: string): void {
    const error = new Error(reason);
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.reject(error);
    }
  }

  private sendCommand(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
    timeoutMs = this.commandTimeoutMs,
  ): Promise<Record<string, unknown>> {
    const activeHandle = this.handle;
    if (!activeHandle) {
      return Promise.reject(new Error("Browser session is not running"));
    }
    const id = this.nextCommandId++;
    return new Promise<Record<string, unknown>>((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectPromise(new Error(`Browser command ${method} timed out`));
      }, timeoutMs);
      if (typeof timer.unref === "function") timer.unref();

      this.pending.set(id, {
        resolve: resolvePromise,
        reject: rejectPromise,
        timer,
      });

      const payload: BrowserProtocolMessage = {
        id,
        method,
        params,
        ...(sessionId ? { sessionId } : {}),
      };
      try {
        activeHandle.send(payload);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        rejectPromise(err instanceof Error ? err : new Error(sanitizeLine(err)));
      }
    });
  }

  private handleIncomingMessage(message: BrowserProtocolMessage): void {
    if (typeof message.id === "number") {
      const entry = this.pending.get(message.id);
      if (!entry) return;
      this.pending.delete(message.id);
      clearTimeout(entry.timer);
      if (message.error) {
        entry.reject(new Error(sanitizeLine(message.error.message ?? "Protocol error")));
      } else {
        entry.resolve(message.result ?? {});
      }
      return;
    }

    if (message.method === "Fetch.requestPaused") {
      void this.handlePausedRequest(message);
    }

    for (const listener of [...this.eventListeners]) {
      try {
        listener(message);
      } catch {
        // Isolate listener failures.
      }
    }
  }

  private async handlePausedRequest(message: BrowserProtocolMessage): Promise<void> {
    const params = message.params ?? {};
    const requestId = typeof params.requestId === "string" ? params.requestId : "";
    if (!requestId) return;
    const request =
      params.request && typeof params.request === "object"
        ? (params.request as { url?: unknown })
        : {};
    const reqUrl = typeof request.url === "string" ? request.url : "";
    const targetSession = message.sessionId ?? this.pageSessionId ?? undefined;

    try {
      await this.guardUrl(reqUrl);
      await this.sendCommand("Fetch.continueRequest", { requestId }, targetSession);
    } catch (err) {
      const reason = sanitizeLine(err);
      this.log?.(`blocked request ${reqUrl}: ${reason}`);
      this.emitEvent({ type: "blocked", url: reqUrl, message: reason });
      try {
        await this.sendCommand(
          "Fetch.failRequest",
          { requestId, errorReason: "BlockedByClient" },
          targetSession,
        );
      } catch {
        // Session may already have closed while handling the paused request.
      }
    }
  }

  private async ensureSession(): Promise<string> {
    if (this.handle && this.pageSessionId) {
      return this.pageSessionId;
    }
    if (this.startingPromise) {
      await this.startingPromise;
      if (this.pageSessionId) return this.pageSessionId;
      throw new Error(this.lastError ?? "Browser failed to start");
    }

    const startup = this.startSession();
    this.startingPromise = startup;
    try {
      await startup;
    } finally {
      this.startingPromise = null;
    }
    if (!this.pageSessionId) {
      throw new Error(this.lastError ?? "Browser failed to attach to page target");
    }
    return this.pageSessionId;
  }

  private async startSession(): Promise<void> {
    const binaryPath = this.resolveBinary();
    if (!binaryPath) {
      const msg =
        this.runner === "docker"
          ? "Docker binary is not available on this machine"
          : "No supported Chromium browser binary was found";
      this.lastError = msg;
      this.emitEvent({ type: "error", message: msg });
      throw new Error(msg);
    }

    const profileDir =
      this.runner === "chrome" ? mkdtempSync(join(tmpdir(), PROFILE_DIR_PREFIX)) : null;
    if (this.runner === "chrome") sweepStaleProfiles(this.now());
    this.ownedProfileDir = profileDir;
    const launcher = this.customLauncher ?? createDefaultLauncher(this.runner);

    let handle: BrowserProcessHandle;
    try {
      handle = await launcher.start({
        runner: this.runner,
        binaryPath,
        profileDir,
        log: this.log,
      });
    } catch (err) {
      if (profileDir) {
        removeProfileDirSafely(profileDir);
        this.ownedProfileDir = null;
      }
      const msg = sanitizeLine(err);
      this.lastError = msg;
      this.emitEvent({ type: "error", message: msg });
      throw new Error(msg);
    }

    this.handle = handle;
    if (profileDir) {
      this.log?.(`browser started runner=${this.runner} profile=${profileDir}`);
    } else {
      this.log?.(`browser started runner=${this.runner}`);
    }

    this.eventListeners.add(this.onAttachedTarget);
    handle.onMessage((msg) => this.handleIncomingMessage(msg));
    handle.onExit((info) => {
      if (this.handle !== handle) return;
      const wasRunning = this.pageSessionId !== null;
      const dirToClean = this.ownedProfileDir;
      this.handle = null;
      this.pageSessionId = null;
      this.pageTargetId = null;
      this.currentUrl = null;
      this.ownedProfileDir = null;
      this.eventListeners.delete(this.onAttachedTarget);
      this.clearIdleTimer();
      this.rejectAllPending("Browser process exited");
      this.adoption?.reject(new Error("Browser process exited"));
      if (dirToClean) removeProfileDirSafely(dirToClean);
      if (wasRunning && !this.closingPromise) {
        const reason = `Browser exited unexpectedly (code=${info.code ?? "null"}, signal=${info.signal ?? "null"})`;
        this.lastError = reason;
        this.emitEvent({ type: "closed", message: reason });
      }
    });

    try {
      await this.openPageSession();
      this.touchIdleTimer();
    } catch (err) {
      const msg = sanitizeLine(err);
      this.lastError = msg;
      this.emitEvent({ type: "error", message: msg });
      await this.close();
      throw new Error(msg);
    }
  }

  /**
   * Adopts the first page of the fresh browser and guards it. From then on the browser reports
   * every target that appears: a frame or a worker of the page waits for the same guard, and
   * another page (a popup, a new tab) is closed.
   */
  private async openPageSession(): Promise<void> {
    const prepared = new Promise<string>((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        this.adoption = null;
        rejectPromise(new Error("Timed out waiting for browser page target"));
      }, this.commandTimeoutMs);
      if (typeof timer.unref === "function") timer.unref();
      this.adoption = {
        resolve: (sessionId) => {
          clearTimeout(timer);
          this.adoption = null;
          resolvePromise(sessionId);
        },
        reject: (error) => {
          clearTimeout(timer);
          this.adoption = null;
          rejectPromise(error);
        },
      };
    });
    await this.sendCommand("Target.setAutoAttach", {
      autoAttach: true,
      waitForDebuggerOnStart: true,
      flatten: true,
    });
    await prepared;
    // Nothing is written on the disk of the owner: a download is refused.
    await this.sendCommand("Browser.setDownloadBehavior", { behavior: "deny" }).catch((err) => {
      this.log?.(`Browser.setDownloadBehavior skipped: ${sanitizeLine(err)}`);
    });
  }

  /** What the browser reports once it is asked to: a target attached to it or to a guarded session. */
  private readonly onAttachedTarget = (message: BrowserProtocolMessage): void => {
    if (message.method !== "Target.attachedToTarget") return;
    const params = message.params ?? {};
    const info = (params.targetInfo ?? {}) as { targetId?: unknown; type?: unknown };
    const sessionId = typeof params.sessionId === "string" ? params.sessionId : "";
    const targetId = typeof info.targetId === "string" ? info.targetId : "";
    const type = typeof info.type === "string" ? info.type : "";
    if (!sessionId) return;
    // The first page is ours. Any other page (a popup, a new tab) is closed before it loads.
    if (type === "page") {
      if (this.pageTargetId === null && this.pageSessionId === null && !message.sessionId) {
        this.pageTargetId = targetId;
        this.pageSessionId = sessionId;
        void this.preparePage(sessionId);
      } else {
        this.log?.("closed an extra page of the isolated browser");
        void this.sendCommand("Target.closeTarget", { targetId }).catch(() => undefined);
      }
      return;
    }
    const frame = FRAME_TYPES.has(type);
    if (frame || WORKER_TYPES.has(type)) {
      // A frame or a worker: it waits, and starts only under the guard.
      void this.guardAttachedSession(sessionId, frame);
      return;
    }
    // The interface of the browser itself (the suggestions of its address bar) holds no page:
    // it is only let go. Guarding it froze the navigations of the page.
    void this.sendCommand("Runtime.runIfWaitingForDebugger", {}, sessionId).catch(() => undefined);
  };

  private async preparePage(sessionId: string): Promise<void> {
    try {
      await this.sendCommand("Page.enable", {}, sessionId);
      await this.sendCommand("Runtime.enable", {}, sessionId);
      await this.sendCommand("Network.enable", {}, sessionId);
      await this.guardSession(sessionId, true);
      await this.sendCommand("Runtime.runIfWaitingForDebugger", {}, sessionId).catch(() => undefined);
      this.adoption?.resolve(sessionId);
    } catch (err) {
      this.adoption?.reject(err instanceof Error ? err : new Error(sanitizeLine(err)));
    }
  }

  private async guardAttachedSession(sessionId: string, frame: boolean): Promise<void> {
    try {
      await this.guardSession(sessionId, frame);
      await this.sendCommand("Runtime.runIfWaitingForDebugger", {}, sessionId).catch(() => undefined);
    } catch (err) {
      this.log?.(`session left unguarded and closed: ${sanitizeLine(err)}`);
      // A session that cannot be guarded must not run at all.
      try {
        const target = await this.sendCommand("Target.getTargetInfo", {}, sessionId).catch(() => null);
        const targetId = (target?.targetInfo as { targetId?: unknown } | undefined)?.targetId;
        if (typeof targetId === "string") await this.sendCommand("Target.closeTarget", { targetId });
      } catch {
        // The target may already be gone.
      }
    }
  }

  /** A session where nothing leaves unchecked, and whose own frames and workers wait for the same. */
  private async guardSession(sessionId: string, frame: boolean): Promise<void> {
    // Bypass service workers so page requests cannot evade Fetch interception.
    await this.sendCommand("Network.setBypassServiceWorker", { bypass: true }, sessionId).catch((err) => {
      this.log?.(`Network.setBypassServiceWorker skipped: ${sanitizeLine(err)}`);
    });
    await this.sendCommand(
      "Fetch.enable",
      { patterns: [{ urlPattern: "*", requestStage: "Request" }] },
      sessionId,
    );
    if (frame) {
      // No page opens another one: a popup would be a page of its own, free to go anywhere.
      await this.sendCommand("Page.addScriptToEvaluateOnNewDocument", { source: NO_POPUP_SCRIPT }, sessionId).catch(
        (err) => {
          this.log?.(`Page.addScriptToEvaluateOnNewDocument skipped: ${sanitizeLine(err)}`);
        },
      );
    }
    await this.sendCommand(
      "Target.setAutoAttach",
      { autoAttach: true, waitForDebuggerOnStart: true, flatten: true },
      sessionId,
    ).catch((err) => {
      this.log?.(`Target.setAutoAttach skipped: ${sanitizeLine(err)}`);
    });
  }

  /**
   * Opens a validated URL in the isolated browser and returns the final URL,
   * page title, and main document HTTP status when reported.
   */
  public async open(url: string): Promise<{ url: string; title: string; status: number | null }> {
    let validated: URL;
    try {
      validated = await this.guardUrl(url);
    } catch (err) {
      const msg = sanitizeLine(err);
      this.lastError = msg;
      this.emitEvent({ type: "blocked", url, message: msg });
      throw new Error(msg);
    }

    const sessionId = await this.ensureSession();
    this.touchIdleTimer();

    const navTimeoutMs = Math.max(NAVIGATION_TIMEOUT_MS, this.commandTimeoutMs);
    let loadFired = false;
    let resolveLoad: (() => void) | null = null;
    const documentResponses: Array<{ frameId?: string; loaderId?: string; status: number }> = [];

    const navListener = (msg: BrowserProtocolMessage) => {
      if (msg.sessionId && msg.sessionId !== sessionId) return;
      if (msg.method === "Network.responseReceived") {
        const params = msg.params ?? {};
        const type = params.type;
        const response = params.response as { status?: unknown } | undefined;
        if (type === "Document" && typeof response?.status === "number") {
          documentResponses.push({
            frameId: typeof params.frameId === "string" ? params.frameId : undefined,
            loaderId: typeof params.loaderId === "string" ? params.loaderId : undefined,
            status: response.status,
          });
        }
      } else if (msg.method === "Page.loadEventFired") {
        loadFired = true;
        resolveLoad?.();
      }
    };

    this.eventListeners.add(navListener);
    try {
      const navResult = await this.sendCommand(
        "Page.navigate",
        { url: validated.toString() },
        sessionId,
        navTimeoutMs,
      );
      if (typeof navResult.errorText === "string" && navResult.errorText.trim()) {
        throw new Error(`Navigation failed: ${sanitizeLine(navResult.errorText)}`);
      }
      const frameId = typeof navResult.frameId === "string" ? navResult.frameId : undefined;
      const loaderId = typeof navResult.loaderId === "string" ? navResult.loaderId : undefined;

      // The page is read once loaded, or soon enough: a page that waits for a resource that
      // never comes still has its text to give.
      if (!loadFired) {
        await new Promise<void>((resolveWait) => {
          const timer = setTimeout(() => {
            resolveLoad = null;
            resolveWait();
          }, LOAD_WAIT_MS);
          if (typeof timer.unref === "function") timer.unref();
          resolveLoad = () => {
            clearTimeout(timer);
            resolveLoad = null;
            resolveWait();
          };
        });
      }

      let status: number | null = null;
      for (let i = documentResponses.length - 1; i >= 0; i--) {
        const item = documentResponses[i]!;
        if (loaderId && item.loaderId === loaderId) {
          status = item.status;
          break;
        }
      }
      if (status === null && frameId) {
        for (let i = documentResponses.length - 1; i >= 0; i--) {
          const item = documentResponses[i]!;
          if (item.frameId === frameId) {
            status = item.status;
            break;
          }
        }
      }
      if (status === null && documentResponses.length > 0) {
        status = documentResponses[documentResponses.length - 1]!.status;
      }

      const meta = await this.evaluatePageMeta(sessionId, validated.toString());
      this.currentUrl = meta.url;
      this.lastError = null;
      this.touchIdleTimer();
      this.emitEvent({ type: "opened", url: meta.url });
      return { url: meta.url, title: meta.title, status };
    } catch (err) {
      const msg = sanitizeLine(err);
      this.lastError = msg;
      this.emitEvent({ type: "error", url: validated.toString(), message: msg });
      throw new Error(msg);
    } finally {
      this.eventListeners.delete(navListener);
    }
  }

  private async evaluatePageMeta(
    sessionId: string,
    fallbackUrl: string,
  ): Promise<{ url: string; title: string }> {
    const res = await this.sendCommand(
      "Runtime.evaluate",
      {
        expression:
          "({ url: String(window.location ? window.location.href : ''), title: String(document.title || '') })",
        returnByValue: true,
      },
      sessionId,
    );
    const value = (res.result as { value?: unknown } | undefined)?.value;
    if (value && typeof value === "object") {
      const record = value as { url?: unknown; title?: unknown };
      const finalUrl =
        typeof record.url === "string" && record.url.trim()
          ? record.url.replace(/\0/g, "").slice(0, MAX_URL_LENGTH)
          : fallbackUrl;
      const title =
        typeof record.title === "string"
          ? record.title.replace(/\0/g, "").slice(0, MAX_TITLE_CHARS)
          : "";
      return { url: finalUrl, title };
    }
    return { url: fallbackUrl, title: "" };
  }

  /**
   * Reads `document.body.innerText` from the current page, truncated to `maxChars`.
   * Returned text is untrusted page data for the caller.
   */
  public async readText(
    maxChars = DEFAULT_MAX_TEXT_CHARS,
  ): Promise<{ url: string; title: string; text: string }> {
    const sessionId = this.pageSessionId;
    if (!this.handle || !sessionId) {
      throw new Error("Browser session is not running");
    }
    this.touchIdleTimer();
    const limit =
      typeof maxChars === "number" && Number.isFinite(maxChars)
        ? Math.max(0, Math.min(200_000, Math.floor(maxChars)))
        : DEFAULT_MAX_TEXT_CHARS;

    const res = await this.sendCommand(
      "Runtime.evaluate",
      {
        expression:
          "({ url: String(window.location ? window.location.href : ''), title: String(document.title || ''), text: String(document.body ? document.body.innerText : '') })",
        returnByValue: true,
      },
      sessionId,
    );
    if (res.exceptionDetails) {
      throw new Error("Failed to read page text");
    }
    const value = (res.result as { value?: unknown } | undefined)?.value;
    const record = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
    const url =
      typeof record.url === "string" && record.url.trim()
        ? record.url.replace(/\0/g, "").slice(0, MAX_URL_LENGTH)
        : (this.currentUrl ?? "");
    const title =
      typeof record.title === "string"
        ? record.title.replace(/\0/g, "").slice(0, MAX_TITLE_CHARS)
        : "";
    const rawText = typeof record.text === "string" ? record.text.replace(/\0/g, "") : "";
    const text = rawText.length > limit ? rawText.slice(0, limit) : rawText;

    if (url) this.currentUrl = url;
    this.touchIdleTimer();
    return { url, title, text };
  }

  /**
   * Scrolls the matched element into view and dispatches real mouse events at its center.
   */
  public async click(selector: string): Promise<{ ok: boolean; message: string }> {
    const cleanSelector =
      typeof selector === "string" ? selector.replace(/\0/g, "").trim().slice(0, MAX_SELECTOR_LENGTH) : "";
    if (!cleanSelector) {
      return { ok: false, message: "Selector is required" };
    }
    const sessionId = this.pageSessionId;
    if (!this.handle || !sessionId) {
      return { ok: false, message: "Browser session is not running" };
    }
    this.touchIdleTimer();

    const expression = `(() => {
      let el;
      try {
        el = document.querySelector(${JSON.stringify(cleanSelector)});
      } catch {
        return { ok: false, message: "Invalid CSS selector" };
      }
      if (!el) return { ok: false, message: "Element not found" };
      if (typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      }
      const rect = el.getBoundingClientRect();
      if (!rect || (rect.width <= 0 && rect.height <= 0)) {
        return { ok: false, message: "Element is not visible" };
      }
      return {
        ok: true,
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
        tag: String(el.tagName || "").toLowerCase(),
      };
    })()`;

    const evalRes = await this.sendCommand(
      "Runtime.evaluate",
      { expression, returnByValue: true },
      sessionId,
    );
    if (evalRes.exceptionDetails) {
      return { ok: false, message: "Failed to locate element" };
    }
    const located = (evalRes.result as { value?: unknown } | undefined)?.value as
      | { ok?: boolean; x?: number; y?: number; tag?: string; message?: string }
      | undefined;

    if (!located || located.ok !== true || typeof located.x !== "number" || typeof located.y !== "number") {
      return { ok: false, message: sanitizeLine(located?.message ?? "Element not found") };
    }

    const x = located.x;
    const y = located.y;
    await this.sendCommand(
      "Input.dispatchMouseEvent",
      { type: "mouseMoved", x, y, button: "none", clickCount: 0 },
      sessionId,
    );
    await this.sendCommand(
      "Input.dispatchMouseEvent",
      { type: "mousePressed", x, y, button: "left", clickCount: 1 },
      sessionId,
    );
    await this.sendCommand(
      "Input.dispatchMouseEvent",
      { type: "mouseReleased", x, y, button: "left", clickCount: 1 },
      sessionId,
    );

    this.touchIdleTimer();
    return {
      ok: true,
      message: `Clicked ${located.tag || "element"} at (${Math.round(x)}, ${Math.round(y)})`,
    };
  }

  /**
   * Focuses the matched element and inserts text via `Input.insertText`.
   */
  public async type(selector: string, text: string): Promise<{ ok: boolean; message: string }> {
    const cleanSelector =
      typeof selector === "string" ? selector.replace(/\0/g, "").trim().slice(0, MAX_SELECTOR_LENGTH) : "";
    if (!cleanSelector) {
      return { ok: false, message: "Selector is required" };
    }
    if (typeof text !== "string") {
      return { ok: false, message: "Text is required" };
    }
    const cleanText = text.replace(/\0/g, "").slice(0, MAX_TYPE_CHARS);
    const sessionId = this.pageSessionId;
    if (!this.handle || !sessionId) {
      return { ok: false, message: "Browser session is not running" };
    }
    this.touchIdleTimer();

    const expression = `(() => {
      let el;
      try {
        el = document.querySelector(${JSON.stringify(cleanSelector)});
      } catch {
        return { ok: false, message: "Invalid CSS selector" };
      }
      if (!el) return { ok: false, message: "Element not found" };
      if (typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      }
      if (typeof el.focus === "function") {
        el.focus();
      }
      return { ok: true, tag: String(el.tagName || "").toLowerCase() };
    })()`;

    const evalRes = await this.sendCommand(
      "Runtime.evaluate",
      { expression, returnByValue: true },
      sessionId,
    );
    if (evalRes.exceptionDetails) {
      return { ok: false, message: "Failed to focus element" };
    }
    const focused = (evalRes.result as { value?: unknown } | undefined)?.value as
      | { ok?: boolean; tag?: string; message?: string }
      | undefined;

    if (!focused || focused.ok !== true) {
      return { ok: false, message: sanitizeLine(focused?.message ?? "Element not found") };
    }

    await this.sendCommand("Input.insertText", { text: cleanText }, sessionId);
    this.touchIdleTimer();
    return {
      ok: true,
      message: `Typed ${cleanText.length} characters into ${focused.tag || "element"}`,
    };
  }

  /**
   * Captures the current page as a PNG file written under `screenshotDir`.
   */
  public async screenshot(): Promise<{ path: string; width: number; height: number }> {
    const sessionId = this.pageSessionId;
    if (!this.handle || !sessionId) {
      throw new Error("Browser session is not running");
    }
    this.touchIdleTimer();

    const res = await this.sendCommand("Page.captureScreenshot", { format: "png" }, sessionId);
    const base64 = typeof res.data === "string" ? res.data : "";
    if (!base64) {
      throw new Error("Browser returned empty screenshot data");
    }

    const bytes = Buffer.from(base64, "base64");
    const { width, height } = readPngDimensions(bytes);
    mkdirSync(this.screenshotDir, { recursive: true, mode: 0o700 });
    const filePath = join(
      this.screenshotDir,
      `browser-${this.now()}-${randomUUID().slice(0, 8)}.png`,
    );
    writeFileSync(filePath, bytes, { mode: 0o600 });

    this.touchIdleTimer();
    return { path: filePath, width, height };
  }

  /**
   * Stops the browser process and deletes the throwaway profile directory it created.
   */
  public async close(): Promise<void> {
    if (this.closingPromise) {
      await this.closingPromise;
      return;
    }

    const activeHandle = this.handle;
    const profileDir = this.ownedProfileDir;
    const wasRunning = this.pageSessionId !== null;
    if (!activeHandle && !profileDir) {
      this.clearIdleTimer();
      return;
    }

    const closing = (async () => {
      this.clearIdleTimer();
      this.handle = null;
      this.pageSessionId = null;
      this.pageTargetId = null;
      this.currentUrl = null;
      this.ownedProfileDir = null;
      this.eventListeners.delete(this.onAttachedTarget);
      this.rejectAllPending("Browser session closed");
      this.adoption?.reject(new Error("Browser session closed"));

      if (activeHandle) {
        try {
          await activeHandle.kill();
        } catch (err) {
          this.log?.(`browser kill error: ${sanitizeLine(err)}`);
        }
      }

      if (profileDir) {
        removeProfileDirSafely(profileDir);
      }

      if (wasRunning) {
        this.emitEvent({ type: "closed" });
      }
    })();

    this.closingPromise = closing;
    try {
      await closing;
    } finally {
      this.closingPromise = null;
    }
  }
}
