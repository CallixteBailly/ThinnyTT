/**
 * ArtCraft in the daemon: where the helper of each Craft app stands on this Mac, the folder of a
 * call, the helpers kept alive for the chat between two calls, the handshake that says an app
 * is ready, and the servers a turn of the built-in agent carries.
 *
 * A helper is started without a working directory of its own: every path of a call is made
 * absolute against the folder of the call before it leaves, and a path that falls outside that
 * folder is refused before anything is sent. The apps that carry flags of folders refuse by
 * themselves what ThinnyTT did not see.
 */
import { accessSync, constants, existsSync, mkdirSync, readdirSync, realpathSync, rmSync, statSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  CRAFT_APPS,
  CRAFT_FOR_AGENTS_MAX,
  CRAFT_SESSION_TOOL_MAX,
  craftAbsoluteArgs,
  craftApp,
  craftAppBundle,
  craftCarriesPath,
  craftExpandHome,
  craftHelperName,
  craftMcpArgs,
  craftNormalizePath,
  craftPageUrl,
  craftPathInside,
  craftPathsOutsideRoot,
  craftRealPath,
  craftSchemaTakesPath,
  type CraftApp,
  type CraftAppStatus,
  type CraftHelperSource,
  type CraftInstallCode,
  type CraftInstallProgress,
  type CraftOperation,
  type CraftStatus,
  type ThinnySettings,
} from "@thinnytt/shared";
import type { McpServerSpec } from "./adapters/types";
import type { CraftInstaller } from "./artcraft-installer";
import { craftToolOperation } from "./policy-guard";
import { type McpCallOutcome, type McpImagePart, type McpToolDefinition, StdioMcpClient } from "./thinny-agent/mcp-client";

/** A helper of the chat is kept this long after its last call. */
export const CRAFT_SERVER_IDLE_MS = 5 * 60_000;
/** The helpers kept at once for the chat, eight apps at most. */
export const CRAFT_SERVER_MAX = 8;
export const CRAFT_START_TIMEOUT_MS = 20_000;
export const CRAFT_CALL_TIMEOUT_MS = 180_000;
/** The calls waiting behind the one a helper runs. */
export const CRAFT_QUEUE_MAX = 4;
/** After a start that failed, the next one waits this long. */
export const CRAFT_START_PAUSE_MS = 30_000;
/** The listing of an app is not asked again before this. */
export const CRAFT_LISTING_TTL_MS = 10 * 60_000;
/** A helper that lists more tools than this does not ride with a session of the built-in agent. */
export { CRAFT_SESSION_TOOL_MAX };
/** The images of one answer that are kept on the disk; the others are counted and left. */
export const CRAFT_RESULT_IMAGES_MAX = 4;
/** An image above this, once decoded, is not kept. */
export const CRAFT_IMAGE_MAX_BYTES = 32 * 1024 * 1024;
/** The images kept go after this: the chat reads them when they come, not weeks later. */
export const CRAFT_RESULTS_KEEP_MS = 3 * 24 * 60 * 60_000;

const SWEEP_INTERVAL_MS = 30_000;

/** What this Mac has: the daemon reads it, a test gives its own. */
export interface CraftHost {
  home: string;
  platform: string;
  pathEnv: string;
  /** The folders where the bundles of the apps stand. */
  applicationDirs: readonly string[];
  /** The folders of tools where a helper may stand; the four of the Mac when not given. */
  toolDirs?: readonly string[];
  exists(path: string): boolean;
  isFile(path: string): boolean;
  canRun(path: string): boolean;
  /** The entries of a folder, nothing when it cannot be read. */
  readDir(path: string): string[];
  /** The path as it stands on the disk, its links followed; the path itself when it stands nowhere. */
  realpath(path: string): string;
  makeDir(path: string): Promise<void>;
  /** Writes a file of the daemon under its own folder of ArtCraft. */
  writeFile(path: string, data: Uint8Array): Promise<void>;
  /** When a file was last written, in milliseconds; null when it stands nowhere. */
  fileTime(path: string): number | null;
  remove(path: string): void;
}

export const DEFAULT_CRAFT_HOST: CraftHost = {
  home: process.env.HOME || homedir(),
  platform: process.platform,
  pathEnv: process.env.PATH ?? "",
  applicationDirs: ["/Applications", "~/Applications"],
  exists: (path) => existsSync(path),
  isFile: (path) => {
    try {
      return statSync(path).isFile();
    } catch {
      return false;
    }
  },
  canRun: (path) => {
    try {
      accessSync(path, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  },
  readDir: (path) => {
    try {
      return readdirSync(path);
    } catch {
      return [];
    }
  },
  realpath: (path) => {
    try {
      return realpathSync(path);
    } catch {
      return path;
    }
  },
  makeDir: async (path) => {
    mkdirSync(path, { recursive: true });
  },
  writeFile: async (path, data) => {
    await writeFile(path, data);
  },
  fileTime: (path) => {
    try {
      return statSync(path).mtimeMs;
    } catch {
      return null;
    }
  },
  remove: (path) => {
    try {
      rmSync(path);
    } catch {
      // The file was already gone.
    }
  },
};

/** The folder of ArtCraft under the home of the daemon. */
export function craftInstallRoot(home: string): string {
  return join(home, ".thinnytt", "artcraft");
}

/** The helpers ThinnyTT installed, one folder by app. */
export function craftAppsDir(home: string): string {
  return join(craftInstallRoot(home), "apps");
}

/** The folder of the daemon itself, lent to a call before the owner chose any. */
export function craftDefaultRoot(home: string): string {
  return join(craftInstallRoot(home), "files");
}

/** Where the images a tool answered are kept. */
export function craftResultsDir(home: string): string {
  return join(craftInstallRoot(home), "results");
}

const TOOL_DIRS = ["~/Tools", "~/.local/bin", "/usr/local/bin", "/opt/homebrew/bin"];

/**
 * A home that has nothing of this Mac: no folder of applications, no folder of tools, no PATH.
 * An isolated daemon (a test, a copy of a base) looks there, so that it never finds an app or a
 * helper the owner installed, and never lends a tool for one.
 */
export function emptyCraftHost(home: string): CraftHost {
  return { ...DEFAULT_CRAFT_HOST, home, applicationDirs: [], toolDirs: [], pathEnv: "" };
}

/**
 * Where the helper of an app stands, in this order: the path the owner gave, the folder
 * ThinnyTT installed, the bundle of the app, the folders of tools, then the PATH. A folder
 * or a file that cannot be run is skipped.
 */
export function findCraftHelper(
  app: CraftApp,
  cliPaths: Record<string, string>,
  host: CraftHost,
): { path: string; source: CraftHelperSource } | null {
  const helper = craftHelperName(app.id);
  const standing = (path: string, source: CraftHelperSource): { path: string; source: CraftHelperSource } | null =>
    host.isFile(path) && host.canRun(path) ? { path, source } : null;

  const given = craftExpandHome((cliPaths[app.id] ?? "").trim(), host.home);
  if (given.length > 0) {
    const found = standing(given, "owner");
    if (found) return found;
  }
  const installed = join(craftAppsDir(host.home), app.id);
  for (const entry of host.readDir(installed).sort()) {
    const found = standing(join(installed, entry, helper), "installed");
    if (found) return found;
  }
  for (const base of host.applicationDirs) {
    const found = standing(join(craftExpandHome(base, host.home), craftAppBundle(app.id), "Contents", "MacOS", helper), "bundle");
    if (found) return found;
  }
  for (const dir of host.toolDirs ?? TOOL_DIRS) {
    const found = standing(join(craftExpandHome(dir, host.home), helper), "tools");
    if (found) return found;
  }
  for (const dir of host.pathEnv.split(":")) {
    if (dir.length === 0) continue;
    const found = standing(join(dir, helper), "path");
    if (found) return found;
  }
  return null;
}

/** The bundle of the app, in one of the folders of the applications, when it stands. */
export function findCraftBundle(app: CraftApp, host: CraftHost): string | null {
  for (const base of host.applicationDirs) {
    const bundle = join(craftExpandHome(base, host.home), craftAppBundle(app.id));
    if (host.exists(bundle)) return bundle;
  }
  return null;
}

/** What a handshake said of a helper. */
export type CraftProbe =
  | { ok: true; version: string | null; tools: number; checkedAt: number }
  | { ok: false; error: string; checkedAt: number };

/** Where an app stands: nothing, the app alone, a helper not asked yet, ready, or refused. */
export function craftAppState(hasHelper: boolean, hasBundle: boolean, probe: CraftProbe | null): CraftAppStatus["state"] {
  if (!hasHelper) return hasBundle ? "app_only" : "missing";
  if (probe === null) return "found";
  return probe.ok ? "ready" : "failed";
}

/** A folder of a call the daemon refuses. */
export class CraftRootError extends Error {
  constructor(
    readonly code: "root_outside" | "root_unknown",
    message: string,
  ) {
    super(message);
    this.name = "CraftRootError";
  }
}

/**
 * The folder of a call. A folder named must be the folder of the daemon, one of the folders of
 * the settings, one of the folders of the projects, or a folder inside one; with exactly one
 * folder known and none named, it is taken; otherwise, when none is named, the daemon lends its
 * own. The folder of the daemon is always taken: a call accepted by the owner is replayed with
 * the folder its card shows.
 */
export function craftRootFor(
  named: string | undefined,
  roots: readonly string[],
  projectPaths: readonly string[],
  defaultRoot: string,
  host: CraftHost,
): string {
  const base = craftNormalizePath(defaultRoot);
  const real = (path: string): string => craftRealPath(path, (candidate) => host.realpath(candidate));
  const allowed = [...roots, ...projectPaths]
    .map((folder) => craftNormalizePath(craftExpandHome(folder, host.home)))
    .filter((folder) => folder.startsWith("/") && folder !== "/");
  const wanted = named?.trim() ?? "";
  if (wanted.length === 0) return allowed.length === 1 ? allowed[0] : base;
  const candidate = craftNormalizePath(craftExpandHome(wanted, host.home));
  if (!candidate.startsWith("/")) {
    throw new CraftRootError("root_unknown", "The folder must be absolute or start with ~.");
  }
  const realCandidate = real(candidate);
  if (![base, ...allowed].some((folder) => craftPathInside(real(folder), realCandidate))) {
    throw new CraftRootError(
      "root_outside",
      `The folder "${wanted}" is outside the folders ArtCraft may touch here: name a folder of the settings, a folder of a project, or a folder inside one.`,
    );
  }
  return candidate;
}

/** Why a call did not run. */
export type CraftCallCode =
  | "no_app"
  | "bad_arguments"
  | "no_helper"
  | "root_refused"
  | "root_missing"
  | "path_outside"
  | "server_failed"
  | "busy"
  | "tool_failed";

export type CraftCallResult =
  | {
      ok: true;
      outcome: McpCallOutcome;
      root: string;
      /** The images the tool answered, written under the folder of results. */
      images: string[];
      /** The images answered and not kept: past four, or no image data. */
      imagesDropped: number;
    }
  | { ok: false; code: CraftCallCode; error: string };

export class CraftServiceError extends Error {
  constructor(
    readonly code: CraftCallCode,
    message: string,
  ) {
    super(message);
    this.name = "CraftServiceError";
  }
}

/** The extension of a raster image under its own name. Anything else is kept as bare bytes: nothing opens it as a page. */
function imageExtension(mimeType: string): string {
  const type = mimeType.split(";")[0]!.trim().toLowerCase();
  if (type === "image/png") return "png";
  if (type === "image/jpeg") return "jpg";
  if (type === "image/webp") return "webp";
  if (type === "image/gif") return "gif";
  return "bin";
}

/** The bytes of an image the helper answered in base64; null when it is no image data, or too large. */
function decodeImage(data: string): Buffer | null {
  const compact = data.replace(/\s+/g, "");
  if (compact.length === 0 || compact.length > Math.ceil((CRAFT_IMAGE_MAX_BYTES / 3) * 4)) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact) || compact.length % 4 !== 0) return null;
  return Buffer.from(compact, "base64");
}

/** What a helper listed, kept ten minutes. */
export interface CraftListing {
  tools: McpToolDefinition[];
  version: string | null;
  listedAt: number;
}

export interface CraftServiceOptions {
  settings: () => ThinnySettings;
  /** The folders of the projects of ThinnyTT: always folders a call may touch. */
  projectPaths: () => string[];
  host?: CraftHost;
  /** Installs and removes the helper of an app: none in a test that does not install. */
  installer?: CraftHelperInstaller;
  /** Opens the app itself, as the settings ask. `open` of the system when not given. */
  openBundle?: (bundle: string) => Promise<void>;
  /** Called once an install ended, done or failed: a helper may stand now. */
  settled?: () => void;
  /** Starts a helper as a server of MCP: the client of the daemon, or a fake in a test. */
  start?: (spec: McpServerSpec) => Promise<StdioMcpClient>;
  now?: () => number;
}

type Starter = NonNullable<CraftServiceOptions["start"]>;

/** What the service asks of the installer: the two acts of a click of the owner. */
export type CraftHelperInstaller = Pick<CraftInstaller, "install" | "remove">;

/** Opens a bundle as the Finder does. `open` says nothing when it works; its code and its line say when it does not. */
async function openWithSystem(path: string): Promise<void> {
  const opened = Bun.spawn(["open", path], { stdout: "ignore", stderr: "pipe" });
  const [code, stderr] = await Promise.all([opened.exited, new Response(opened.stderr).text()]);
  if (code === 0) return;
  const line = stderr.trim().split("\n")[0]?.trim();
  throw new Error(`open answered ${code}${line ? `: ${line}` : "."}`);
}

interface CraftServer {
  app: CraftApp;
  root: string;
  client: StdioMcpClient;
  lastUsed: number;
  /** The calls in flight and waiting on this helper. */
  waiting: number;
  chain: Promise<void>;
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** The helpers kept alive for the chat, one by app and folder. */
class CraftPool {
  private readonly servers = new Map<string, CraftServer>();
  private readonly starting = new Map<string, Promise<CraftServer>>();
  private readonly pausedUntil = new Map<string, number>();
  private readonly listings = new Map<string, CraftListing>();
  private stopped = false;

  constructor(
    private readonly startClient: Starter,
    private readonly host: CraftHost,
    private readonly now: () => number,
  ) {}

  private key(appId: string, root: string): string {
    return `${appId}\n${root}`;
  }

  listingOf(appId: string): CraftListing | null {
    return this.listings.get(appId) ?? null;
  }

  /** The server of an app on a folder, started when none stands. */
  async acquire(app: CraftApp, helper: string, root: string): Promise<CraftServer> {
    if (this.stopped) throw new CraftServiceError("server_failed", "The service of ArtCraft is stopped.");
    const key = this.key(app.id, root);
    await this.sweep();
    const standing = this.servers.get(key);
    if (standing) {
      standing.lastUsed = this.now();
      return standing;
    }
    const inFlight = this.starting.get(key);
    if (inFlight) return inFlight;
    const pausedUntil = this.pausedUntil.get(key);
    const now = this.now();
    if (pausedUntil !== undefined && now < pausedUntil) {
      throw new CraftServiceError(
        "server_failed",
        `The helper of ${app.name} did not start a moment ago: ThinnyTT tries again in ${Math.ceil((pausedUntil - now) / 1000)} s.`,
      );
    }
    const started = this.start(app, helper, root);
    this.starting.set(key, started);
    try {
      return await started;
    } finally {
      this.starting.delete(key);
    }
  }

  private async start(app: CraftApp, helper: string, root: string): Promise<CraftServer> {
    const key = this.key(app.id, root);
    try {
      if (!this.host.exists(root)) await this.host.makeDir(root);
      await this.makeRoom();
      const client = await this.startClient({ name: app.id, command: helper, args: craftMcpArgs(app, root), craftApp: app.id });
      const server: CraftServer = { app, root, client, lastUsed: this.now(), waiting: 0, chain: Promise.resolve() };
      this.servers.set(key, server);
      this.listings.set(app.id, { tools: [...client.tools], version: client.serverInfo?.version ?? null, listedAt: this.now() });
      return server;
    } catch (err) {
      this.pausedUntil.set(key, this.now() + CRAFT_START_PAUSE_MS);
      throw err instanceof CraftServiceError ? err : new CraftServiceError("server_failed", reason(err));
    }
  }

  /** Ends the helpers used least recently until one fewer than the cap stands. */
  private async makeRoom(): Promise<void> {
    while (this.servers.size >= CRAFT_SERVER_MAX) {
      const victim = [...this.servers.values()]
        .filter((server) => server.waiting === 0)
        .sort((a, b) => a.lastUsed - b.lastUsed)[0];
      if (!victim) {
        throw new CraftServiceError("busy", `Too many helpers of ArtCraft work at once: ${CRAFT_SERVER_MAX} at most, one of them ends in a moment.`);
      }
      await this.end(victim);
    }
  }

  private async end(server: CraftServer): Promise<void> {
    this.servers.delete(this.key(server.app.id, server.root));
    try {
      await server.client.close();
    } catch {
      // The helper was already gone.
    }
  }

  /** Ends the helpers idle since five minutes and forgets the ones that died. */
  async sweep(): Promise<void> {
    const now = this.now();
    for (const server of [...this.servers.values()]) {
      if (server.client.isClosed) {
        await this.end(server);
      } else if (server.waiting === 0 && now - server.lastUsed >= CRAFT_SERVER_IDLE_MS) {
        await this.end(server);
      }
    }
  }

  /** Runs one tool on a helper: one call at a time by helper, a queue of four behind it. */
  async call(server: CraftServer, tool: string, args: Record<string, unknown>): Promise<McpCallOutcome> {
    if (server.waiting > CRAFT_QUEUE_MAX) {
      throw new CraftServiceError("busy", `The helper of ${server.app.name} already has ${CRAFT_QUEUE_MAX} calls waiting: ask again in a moment.`);
    }
    server.waiting += 1;
    server.lastUsed = this.now();
    const turn = server.chain.then(() => server.client.callTool(tool, args, CRAFT_CALL_TIMEOUT_MS));
    server.chain = turn.then(
      () => undefined,
      () => undefined,
    );
    try {
      const outcome = await turn;
      server.lastUsed = this.now();
      return outcome;
    } catch (err) {
      // A helper that died is forgotten: the next call starts it again.
      if (server.client.isClosed) this.servers.delete(this.key(server.app.id, server.root));
      throw err instanceof CraftServiceError ? err : new CraftServiceError("server_failed", reason(err));
    } finally {
      server.waiting -= 1;
    }
  }

  /** Forgets the listing of an app: it is asked again at the next call. */
  forgetListing(appId: string): void {
    this.listings.delete(appId);
  }

  /** Ends the helpers of an app: it is installed again, or removed. */
  async endApp(appId: string): Promise<void> {
    for (const server of [...this.servers.values()]) {
      if (server.app.id === appId) await this.end(server);
    }
    this.pausedUntil.clear();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    const servers = [...this.servers.values()];
    this.servers.clear();
    await Promise.all(
      servers.map(async (server) => {
        try {
          await server.client.close();
        } catch {
          // The helper was already gone.
        }
      }),
    );
  }
}

/**
 * ArtCraft for the chat of the assistant and for the sessions of the built-in agent: where
 * each helper stands, the folder of each call, and the helpers kept alive between two calls.
 */
export class CraftService {
  private readonly host: CraftHost;
  private readonly now: () => number;
  private readonly pool: CraftPool;
  /** What the last handshake said of a helper, by app, with the helper it was asked. */
  private readonly probes = new Map<string, { helper: string; probe: CraftProbe }>();
  private readonly installs = new Map<string, CraftInstallProgress>();
  private readonly timer: ReturnType<typeof setInterval> | null;
  /** What tells two images of the same clock apart in their name. */
  private sequence = 0;

  constructor(private readonly options: CraftServiceOptions) {
    this.host = options.host ?? DEFAULT_CRAFT_HOST;
    this.now = options.now ?? Date.now;
    this.pool = new CraftPool(
      options.start ?? ((spec) => StdioMcpClient.start(spec, { timeoutMs: CRAFT_START_TIMEOUT_MS })),
      this.host,
      this.now,
    );
    // The helpers idle are ended from time to time; the loop never keeps the daemon alive.
    this.timer = setInterval(() => {
      void this.pool.sweep();
    }, SWEEP_INTERVAL_MS);
    this.timer.unref?.();
  }

  /** The folder the daemon lends before the owner chose any. */
  get defaultRoot(): string {
    return craftDefaultRoot(this.host.home);
  }

  /** False on a system other than macOS: the archive of a helper is for macOS alone. */
  get supported(): boolean {
    return this.host.platform === "darwin";
  }

  /**
   * Starts the install of the helper of an app and answers its row at once. The row, read
   * again while the install runs, says how far it is; once done, the helper is asked its
   * handshake. A second click on an install in flight changes nothing.
   */
  install(id: string): CraftAppStatus | null {
    const app = craftApp(id);
    if (!app) return null;
    const installer = this.options.installer;
    if (!installer) return this.rowOf(id);
    const running = this.installs.get(id);
    if (running && "received" in running) return this.rowOf(id);
    if (!this.supported) {
      this.installs.set(id, {
        phase: "failed",
        code: "not_macos",
        error: "The helper is installed here on macOS alone: install it by hand, then give its path.",
      });
      return this.rowOf(id);
    }
    this.installs.set(id, { phase: "resolve", received: 0, total: null });
    const row = this.rowOf(id);
    void this.runInstall(app, installer);
    return row;
  }

  private async runInstall(app: CraftApp, installer: CraftHelperInstaller): Promise<void> {
    try {
      // The helper that stood is ended before its folder goes.
      await this.pool.endApp(app.id);
      await installer.install(app, (progress) => {
        this.installs.set(app.id, progress);
      });
      this.probes.delete(app.id);
      this.pool.forgetListing(app.id);
      await this.verify(app.id);
      this.installs.set(app.id, { phase: "done", version: this.rowOf(app.id)?.version ?? null });
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code;
      this.installs.set(app.id, {
        phase: "failed",
        code: typeof code === "string" ? (code as CraftInstallCode) : "download_failed",
        error: reason(err),
      });
    } finally {
      // A helper may stand now, or have gone: what the assistant is lent is read again.
      this.options.settled?.();
    }
  }

  /** Removes the helper ThinnyTT installed for an app, and it alone: the row says then what still stands. */
  async remove(id: string): Promise<CraftAppStatus | null> {
    const app = craftApp(id);
    if (!app) return null;
    const installer = this.options.installer;
    if (installer) {
      await this.pool.endApp(app.id);
      this.pool.forgetListing(app.id);
      await installer.remove(app.id);
    }
    this.probes.delete(app.id);
    this.installs.delete(app.id);
    return this.rowOf(id);
  }

  private appOf(id: string): CraftApp {
    const app = craftApp(id);
    if (!app) throw new CraftServiceError("no_app", `"${id}" is not one of the Craft apps of ArtCraft.`);
    return app;
  }

  private helperOf(app: CraftApp): string {
    const helper = findCraftHelper(app, this.options.settings().artcraftCliPaths, this.host);
    if (!helper) {
      throw new CraftServiceError("no_helper", `The helper of ${app.name} does not stand on this Mac: install it from Settings, Plugins, ArtCraft.`);
    }
    return helper.path;
  }

  private folderOf(named: string | undefined): string {
    let folder: string;
    try {
      folder = craftRootFor(named, this.options.settings().artcraftRoots, this.options.projectPaths(), this.defaultRoot, this.host);
    } catch (err) {
      throw new CraftServiceError("root_refused", reason(err));
    }
    // The folder of the daemon is made when nothing stands there; any other must exist.
    if (!this.host.exists(folder) && folder !== this.defaultRoot) {
      throw new CraftServiceError("root_missing", `The folder "${named ?? folder}" does not stand on this disk.`);
    }
    return folder;
  }

  private appStatus(app: CraftApp, settings: ThinnySettings): CraftAppStatus {
    const helper = findCraftHelper(app, settings.artcraftCliPaths, this.host);
    const bundle = findCraftBundle(app, this.host);
    const asked = this.probes.get(app.id);
    const probe = helper && asked?.helper === helper.path ? asked.probe : null;
    return {
      id: app.id,
      name: app.name,
      category: app.category,
      state: craftAppState(helper !== null, bundle !== null, probe),
      helper: helper?.path ?? null,
      helperSource: helper?.source ?? null,
      installed: helper?.source === "installed",
      bundle,
      version: probe?.ok ? probe.version : null,
      tools: probe?.ok ? probe.tools : null,
      error: probe && !probe.ok ? probe.error : null,
      page: craftPageUrl(app.id),
      install: this.installs.get(app.id) ?? null,
    };
  }

  /** The eighteen apps as the page Plugins reads them. Nothing is started: files and memory alone. */
  status(): CraftStatus {
    const settings = this.options.settings();
    const apps = CRAFT_APPS.map((app) => this.appStatus(app, settings));
    return {
      supported: this.host.platform === "darwin",
      roots: [...settings.artcraftRoots],
      forAgents: [...settings.artcraftForAgents],
      mutatingAllowed: settings.artcraftMutatingAllowed,
      defaultRoot: this.defaultRoot,
      readyCount: apps.filter((app) => app.state === "ready").length,
      apps,
    };
  }

  private rowOf(id: string): CraftAppStatus | null {
    return this.status().apps.find((app) => app.id === id) ?? null;
  }

  /** Asks the helper of an app its handshake: the row then says ready, or why it refused. */
  async verify(id: string): Promise<CraftAppStatus | null> {
    const app = craftApp(id);
    if (!app) return null;
    const helper = findCraftHelper(app, this.options.settings().artcraftCliPaths, this.host);
    if (!helper) {
      this.probes.delete(id);
      return this.rowOf(id);
    }
    try {
      const server = await this.pool.acquire(app, helper.path, this.defaultRoot);
      const info = server.client.serverInfo;
      this.probes.set(id, {
        helper: helper.path,
        probe: { ok: true, version: info?.version ?? null, tools: server.client.tools.length, checkedAt: this.now() },
      });
    } catch (err) {
      this.probes.set(id, { helper: helper.path, probe: { ok: false, error: reason(err), checkedAt: this.now() } });
    }
    return this.rowOf(id);
  }

  /**
   * Opens the app itself, as its page of the settings asks: the bundle the owner installed, and
   * nothing else. A folder named like a bundle is an app when it holds its manifest. Never by a
   * helper, never a document: the click of the owner alone does this.
   */
  async openApp(id: string): Promise<{ opened: boolean; bundle: string | null; error: string | null } | null> {
    const app = craftApp(id);
    if (!app) return null;
    const bundle = findCraftBundle(app, this.host);
    if (!bundle || !this.host.exists(join(bundle, "Contents", "Info.plist"))) {
      return { opened: false, bundle: null, error: null };
    }
    try {
      await (this.options.openBundle ?? openWithSystem)(bundle);
      return { opened: true, bundle, error: null };
    } catch (err) {
      return { opened: false, bundle, error: reason(err) };
    }
  }

  /** The tools of an app on a folder: asked once, then kept ten minutes. */
  async listing(appId: string, root?: string): Promise<CraftListing> {
    const app = this.appOf(appId);
    const helper = this.helperOf(app);
    const folder = this.folderOf(root);
    const kept = this.pool.listingOf(appId);
    if (kept && this.now() - kept.listedAt < CRAFT_LISTING_TTL_MS) return kept;
    await this.pool.acquire(app, helper, folder);
    return this.pool.listingOf(appId)!;
  }

  /** Runs one tool of an app, in the folder of the call, after the guard on its paths. */
  async call(input: { app: string; tool: string; arguments?: unknown; root?: string }): Promise<CraftCallResult> {
    let app: CraftApp;
    let helper: string;
    let folder: string;
    let args: Record<string, unknown>;
    try {
      app = this.appOf(input.app);
      const raw = input.arguments ?? {};
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        throw new CraftServiceError("bad_arguments", "The arguments of the tool must be an object.");
      }
      args = raw as Record<string, unknown>;
      helper = this.helperOf(app);
      folder = this.folderOf(input.root);
    } catch (err) {
      return err instanceof CraftServiceError
        ? { ok: false, code: err.code, error: err.message }
        : { ok: false, code: "server_failed", error: reason(err) };
    }
    const outside = craftPathsOutsideRoot(args, folder, this.host.home, (path) => this.host.realpath(path));
    if (outside.length > 0) {
      return {
        ok: false,
        code: "path_outside",
        error: `Refused: "${outside[0]}" is a path outside the folder of this call (${outside.length > 1 ? `${outside.length - 1} more; ` : ""}${folder}).`,
      };
    }
    const sent = craftAbsoluteArgs(args, folder, this.host.home);
    try {
      const server = await this.pool.acquire(app, helper, folder);
      const outcome = await this.pool.call(server, input.tool, sent);
      if (outcome.isError) return { ok: false, code: "tool_failed", error: outcome.text.trim() || "The tool answered an error." };
      const kept = await this.keepImages(outcome.images);
      return { ok: true, outcome, root: folder, ...kept };
    } catch (err) {
      return err instanceof CraftServiceError
        ? { ok: false, code: err.code, error: err.message }
        : { ok: false, code: "server_failed", error: reason(err) };
    }
  }

  /**
   * What the helper of an app says one of its tools does: it reads, it writes, or it destroys.
   * Its annotation first, then its name, cut by a path in the schema of the tool or in the
   * arguments of the call. Null when nothing says: the supervisor then takes the call for one
   * that modifies.
   */
  async operation(appId: string, tool: string, args?: unknown): Promise<CraftOperation | null> {
    if (!craftApp(appId) || typeof tool !== "string" || tool.length === 0) return null;
    try {
      const listing = await this.listing(appId);
      const definition = listing.tools.find((entry) => entry.name === tool);
      if (!definition) return null;
      return craftToolOperation(
        definition.name,
        definition.annotations,
        craftSchemaTakesPath(definition.inputSchema) || craftCarriesPath(args),
      );
    } catch {
      return null;
    }
  }

  /**
   * The folder a call will run in, as the service takes it before anything is sent, or the
   * reason it refuses the one named: outside those allowed, or nowhere on the disk. The
   * assistant asks before it shows a card, so the owner is never asked to confirm a call that
   * cannot run.
   */
  rootOrRefusal(named: unknown): { root: string } | { error: string } {
    try {
      return { root: this.folderOf(typeof named === "string" ? named : undefined) };
    } catch (err) {
      return { error: reason(err) };
    }
  }

  /** The folder a call will run in, or null when none can be taken: what a card shows. */
  rootFor(named: unknown): string | null {
    const taken = this.rootOrRefusal(named);
    return "root" in taken ? taken.root : null;
  }

  /** Writes the images a tool answered under the folder of results, four at most. */
  private async keepImages(images: McpImagePart[] | undefined): Promise<{ images: string[]; imagesDropped: number }> {
    const kept: string[] = [];
    let dropped = 0;
    const dir = craftResultsDir(this.host.home);
    for (const image of images ?? []) {
      const bytes = decodeImage(image.data);
      if (!bytes || kept.length >= CRAFT_RESULT_IMAGES_MAX) {
        dropped += 1;
        continue;
      }
      await this.host.makeDir(dir);
      this.sequence += 1;
      const path = join(dir, `${this.now().toString(36)}-${this.sequence}.${imageExtension(image.mimeType)}`);
      await this.host.writeFile(path, new Uint8Array(bytes));
      kept.push(path);
    }
    if (kept.length > 0) this.pruneResults(dir);
    return { images: kept, imagesDropped: dropped };
  }

  /** Removes the images kept more than three days ago. Best effort: a file that stays is no harm. */
  private pruneResults(dir: string): void {
    const limit = this.now() - CRAFT_RESULTS_KEEP_MS;
    for (const entry of this.host.readDir(dir)) {
      const path = join(dir, entry);
      const time = this.host.fileTime(path);
      if (time !== null && time < limit) this.host.remove(path);
    }
  }

  /**
   * The helpers a turn of the built-in agent carries: the apps of the setting whose helper
   * stands, each started in the folder of the session. The adapter asks before the tools that modify.
   */
  sessionSpecs(cwd: string): McpServerSpec[] {
    if (!cwd || !this.host.exists(cwd)) return [];
    const settings = this.options.settings();
    const specs: McpServerSpec[] = [];
    for (const id of settings.artcraftForAgents.slice(0, CRAFT_FOR_AGENTS_MAX)) {
      const app = craftApp(id);
      if (!app) continue;
      const helper = findCraftHelper(app, settings.artcraftCliPaths, this.host);
      if (!helper) continue;
      specs.push({ name: app.id, command: helper.path, args: craftMcpArgs(app, cwd), craftApp: app.id });
    }
    return specs;
  }

  /** Ends the helpers idle. Called from time to time by the service itself. */
  sweep(): Promise<void> {
    return this.pool.sweep();
  }

  /** Ends every helper. */
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.pool.stop();
  }
}
