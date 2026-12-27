import { existsSync, readFileSync, realpathSync } from "node:fs";
import { isIP } from "node:net";
import { join, sep } from "node:path";
import {
  ASSISTANT_KEY_VAR,
  LAUNCH_TOOLS,
  type LaunchTool,
  type ProjectLaunchOption,
  type ProjectLaunchPlan,
  type ProjectLaunchState,
  type ProjectHostHelper,
  type ProjectListenings,
  type ProjectLocalServer,
  type ProjectRecord,
  type ProjectServersView,
} from "@thinnytt/shared";

/**
 * The local servers of a project: what listens on TCP from its folder or from below it, what
 * ThinnyTT knows of launching one, and what it launched itself.
 *
 * A server is found by its working folder: `lsof` tells who listens and where each process works.
 * A server started in a terminal is shown and never touched. A server ThinnyTT launched is
 * recognised by its parentage (`ps` tells the parent of each process), and alone that one is
 * stopped, with all it started. A helper of a host application (an editor, a chat) that works in
 * the folder is no server of the project: its ports are said apart and never taken for its own.
 * That is read from the name alone, before any parentage: a server ThinnyTT launched whose only
 * listener would sit in such a helper (an Electron project whose port is held by a helper, not by
 * its main process) is said a tool too, and can still be stopped from here.
 */

/** One process listening on TCP, as `lsof` tells it. */
export interface Listener {
  pid: number;
  process: string;
  /** "*" for every interface, or the one address it chose. */
  address: string;
  port: number;
}

/** What `lsof` tells of the machine. */
export interface Listing {
  listeners: Listener[];
  /** The folder each process works in, by pid. A process of another user says none. */
  folders: Map<number, string>;
}

/** A process the daemon launched, as this service reads it. */
export interface ServerProcess {
  pid: number;
  /** Ends when the process has ended. */
  exited: Promise<void>;
  /** True while the process runs. */
  alive(): boolean;
  /** The code it ended with. Null while it runs, and when a signal ended it. */
  exitCode(): number | null;
  /** Sends the signal to the process. */
  signal(sig: NodeJS.Signals): void;
}

export type ProjectServersErrorCode = "no_plan" | "unknown_script" | "already_running" | "not_managed" | "unreadable";

export class ProjectServerError extends Error {
  public readonly code: ProjectServersErrorCode;

  public constructor(code: ProjectServersErrorCode, message: string) {
    super(message);
    this.name = "ProjectServerError";
    this.code = code;
  }
}

/** `*:3000`, `127.0.0.1:3000` or `[::1]:5432`: the address and the port. Null for what is neither. */
export function readSocket(name: string): { address: string; port: number } | null {
  const match = name.match(/^(?:\*|\[[^\]]*\]|[^:\s]+):(\d+)$/);
  if (!match) return null;
  const port = Number(match[1]);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
  const written = name.slice(0, name.length - match[1].length - 1);
  const address = written.startsWith("[") ? written.slice(1, -1) : written;
  // A number, or the sign of every interface: never a name, which would send the browser elsewhere.
  if (address !== "*" && isIP(address.split("%")[0] ?? "") === 0) return null;
  return { address, port };
}

/**
 * What `lsof` answered. It ends with 1 when nothing matches, and says nothing: an empty listing.
 * Any other end means the ports could not be read, and so does a word said alone.
 */
export function listeningOrNothing(exitCode: number, stdout: string, stderr: string): string {
  if (exitCode > 1) throw new ProjectServerError("unreadable", "The listening ports could not be read: lsof ended with " + exitCode + ".");
  const firstWord = stderr.trim().split("\n")[0] ?? "";
  // A warning beside a listing is not a failure; alone, it is.
  if (exitCode === 1 && stdout.length === 0 && firstWord.length > 0) {
    throw new ProjectServerError("unreadable", "The listening ports could not be read: " + firstWord);
  }
  return stdout;
}

/**
 * Reads `lsof -Fpcfn` asked for the listeners and the working folders. A `p` record opens a process
 * and a `c` line names it; a `fcwd` line says that the next `n` is its folder, any other `f` line
 * that the next `n` is a socket of its own.
 */
export function parseListing(output: string): Listing {
  const listeners = new Map<string, Listener>();
  const folders = new Map<number, string>();
  let pid = 0;
  let command = "";
  let names: "none" | "folder" | "socket" = "none";
  for (const line of output.split("\n")) {
    if (line.startsWith("p")) {
      pid = Number(line.slice(1));
      command = "";
      names = "none";
    } else if (line.startsWith("c")) {
      command = line.slice(1);
    } else if (line === "fcwd") {
      names = "folder";
    } else if (line.startsWith("f")) {
      names = "socket";
    } else if (line.startsWith("n") && pid > 0) {
      const name = line.slice(1);
      if (names === "folder") {
        folders.set(pid, name);
      } else if (names === "socket") {
        const socket = readSocket(name);
        if (!socket) continue;
        // One line by port: the two sockets of a port are one server.
        const key = pid + ":" + socket.port;
        const known = listeners.get(key);
        if (!known) listeners.set(key, { pid, process: command || "?", address: socket.address, port: socket.port });
        else if (socket.address === "*") known.address = "*";
      }
    }
  }
  return { listeners: [...listeners.values()], folders };
}

/** Reads `ps -axo pid=,ppid=`: the parent of each process. */
export function parseParents(output: string): Map<number, number> {
  const parents = new Map<number, number>();
  for (const line of output.split("\n")) {
    const [pid, parent] = line.trim().split(/\s+/);
    if (pid && parent && /^\d+$/.test(pid) && /^\d+$/.test(parent)) parents.set(Number(pid), Number(parent));
  }
  return parents;
}

/** A process, its children, and theirs, as the parents tell. */
export function familyOf(pid: number, parents: ReadonlyMap<number, number>): number[] {
  const children = new Map<number, number[]>();
  for (const [child, parent] of parents) children.set(parent, [...(children.get(parent) ?? []), child]);
  const family = [pid];
  const seen = new Set(family);
  for (let index = 0; index < family.length; index++) {
    for (const child of children.get(family[index]!) ?? []) {
      if (!seen.has(child)) {
        seen.add(child);
        family.push(child);
      }
    }
  }
  return family;
}

/** The disk of the Mac does not tell a capital from a small letter: neither do the paths read here. */
const sameCase = process.platform === "darwin" || process.platform === "win32";

/** True when `folder` is `root` itself or lies below it. */
export function isUnder(root: string, folder: string): boolean {
  const fold = sameCase ? (text: string) => text.toLowerCase() : (text: string) => text;
  const base = fold(root.length > 1 && root.endsWith(sep) ? root.slice(0, -1) : root);
  const below = fold(folder);
  return below === base || below.startsWith(base + sep);
}

/** The folder with its links followed (`/tmp` is `/private/tmp` on a Mac). One that is gone is read as written. */
function realFolder(folder: string): string {
  try {
    return realpathSync(folder);
  } catch {
    return folder;
  }
}

/**
 * True for a helper of a host application, as Electron names them: "ZCode Helper", "Code Helper
 * (Plugin)", "Discord Helper (Renderer)". Its ports belong to the application that started it, and
 * it works in the folder of a project only because that application was opened there. A name cut
 * by `lsof` inside its brackets ("Code Helper (Plu") is one too.
 */
export function isHostHelper(processName: string): boolean {
  return /^.+ Helper(?: \([^)]*\)?)?$/.test(processName);
}

/** True when the process of a listener works in `root` or below it, and is not the process `selfPid` names (none when it is negative). */
function listensFrom(listener: Listener, listing: Listing, root: string, selfPid: number, realPath: (folder: string) => string): boolean {
  if (listener.pid === selfPid) return false;
  const folder = listing.folders.get(listener.pid);
  return typeof folder === "string" && isUnder(root, realPath(folder));
}

/**
 * What listens from the folder of a project and below it, the daemon itself left out: run from the
 * sources, it would be the first server of its own project. The helpers of a host application are
 * left out too (`helpersOfProject` says their ports).
 */
export function serversOfProject(
  projectPath: string,
  listing: Listing,
  options: { selfPid?: number; realPath?: (folder: string) => string } = {},
): ProjectLocalServer[] {
  const realPath = options.realPath ?? realFolder;
  const selfPid = options.selfPid ?? process.pid;
  const root = realPath(projectPath);
  return listing.listeners
    .filter((listener) => !isHostHelper(listener.process) && listensFrom(listener, listing, root, selfPid, realPath))
    .map((listener) => ({ port: listener.port, address: listener.address, pid: listener.pid, process: listener.process, managed: false }))
    .sort((a, b) => a.port - b.port);
}

/** The helpers of a host application that listen from the folder of a project, by their name and with the count of their ports. */
export function helpersOfProject(
  projectPath: string,
  listing: Listing,
  options: { selfPid?: number; realPath?: (folder: string) => string } = {},
): ProjectHostHelper[] {
  const realPath = options.realPath ?? realFolder;
  const root = realPath(projectPath);
  const selfPid = options.selfPid ?? -1;
  const counts = new Map<string, number>();
  for (const listener of listing.listeners) {
    if (isHostHelper(listener.process) && listensFrom(listener, listing, root, selfPid, realPath)) {
      counts.set(listener.process, (counts.get(listener.process) ?? 0) + 1);
    }
  }
  return [...counts].map(([process, portCount]) => ({ process, portCount })).sort((a, b) => a.process.localeCompare(b.process));
}

const MAIN_SCRIPTS = ["dev", "start", "serve"];
const LOCKFILES: ReadonlyArray<readonly [string, LaunchTool]> = [
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
];
const RUNNERS: readonly LaunchTool[] = ["bun", "pnpm", "yarn", "npm"];
const COMPOSE_FILES = ["compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"];

interface Scripts {
  /** Each script of the manifest, by its name. */
  all: Record<string, string>;
  /** The tool `packageManager` names, when it names one known here. */
  packageManager: LaunchTool | null;
}

/** The scripts of the package.json of a folder. Null without a manifest, or with one that cannot be read. */
function readScripts(projectPath: string): Scripts | null {
  let manifest: unknown;
  try {
    manifest = JSON.parse(readFileSync(join(projectPath, "package.json"), "utf8"));
  } catch {
    return null;
  }
  if (!manifest || typeof manifest !== "object") return null;
  const source = manifest as { scripts?: unknown; packageManager?: unknown };
  const all: Record<string, string> = {};
  if (source.scripts && typeof source.scripts === "object") {
    for (const [name, command] of Object.entries(source.scripts as Record<string, unknown>)) {
      if (typeof command === "string") all[name] = command;
    }
  }
  const named = typeof source.packageManager === "string" ? source.packageManager : "";
  const packageManager = RUNNERS.find((runner) => named === runner || named.startsWith(runner + "@")) ?? null;
  return { all, packageManager };
}

/** The tool that runs the scripts: the one package.json names, else the one of its lockfile, else npm. */
function runnerOf(projectPath: string, packageManager: LaunchTool | null): LaunchTool {
  if (packageManager) return packageManager;
  const lockfile = LOCKFILES.find(([file]) => existsSync(join(projectPath, file)));
  return lockfile ? lockfile[1] : "npm";
}

/**
 * What ThinnyTT knows of launching a project, read from its folder. The script `dev`, else `start`,
 * else `serve`; a script is never taken by its prefix alone, since `dev:daemon` in ThinnyTT would
 * start a second daemon beside the one in service. The other scripts whose name begins with `dev`
 * are offered by their name. Without a server script: Django, then Docker Compose.
 */
export function launchPlanOf(projectPath: string): ProjectLaunchPlan {
  const scripts = readScripts(projectPath);
  if (scripts) {
    const tool = runnerOf(projectPath, scripts.packageManager);
    const option = (name: string): ProjectLaunchOption => ({ script: name, tool, args: ["run", name], label: tool + " run " + name });
    const main = MAIN_SCRIPTS.find((name) => typeof scripts.all[name] === "string");
    if (main) return { main: option(main), others: [] };
    // Only a name that could reach a command line is offered.
    const others = Object.keys(scripts.all).filter((name) => name.startsWith("dev") && isPlainWord(name));
    if (others.length > 0) return { main: null, others: others.map(option) };
  }
  if (existsSync(join(projectPath, "manage.py"))) {
    return { main: { script: null, tool: "python3", args: ["manage.py", "runserver"], label: "python3 manage.py runserver" }, others: [] };
  }
  if (COMPOSE_FILES.some((file) => existsSync(join(projectPath, file)))) {
    return { main: { script: null, tool: "docker", args: ["compose", "up"], label: "docker compose up" }, others: [] };
  }
  return { main: null, others: [] };
}

/** True when the option is one ThinnyTT may run: a tool it knows, and plain words after it. */
function isLaunchable(option: ProjectLaunchOption): boolean {
  return (
    (LAUNCH_TOOLS as readonly string[]).includes(option.tool) &&
    option.args.length > 0 &&
    option.args.length <= 8 &&
    option.args.every(isPlainWord)
  );
}

/** A word of a command line: letters, digits, and the signs of a script name. Nothing with a space, a quote or a semicolon. */
function isPlainWord(word: string): boolean {
  return /^[A-Za-z0-9._:@-]+$/.test(word);
}

/** How long a reading of the machine may take: a reader that hangs is killed, and the ports are said unreadable. */
const READ_TIMEOUT_MS = 5000;

/**
 * What a reader of the machine wrote. One that has not ended within `timeoutMs` is killed, and
 * the ports are said unreadable.
 */
export async function outputOf(
  child: ReturnType<typeof Bun.spawn>,
  what: "lsof" | "ps",
  timeoutMs: number = READ_TIMEOUT_MS,
): Promise<{ code: number; out: string; err: string }> {
  if (!(await settlesWithin(child.exited, timeoutMs))) {
    child.kill("SIGKILL");
    throw new ProjectServerError("unreadable", "The listening ports could not be read: " + what + " did not answer.");
  }
  return {
    code: child.exitCode ?? 1,
    out: await new Response(child.stdout as ReadableStream<Uint8Array>).text(),
    err: await new Response(child.stderr as ReadableStream<Uint8Array>).text(),
  };
}

/** `lsof` asked for who listens on TCP: the name of each process and its sockets. */
const LISTENERS_ARGS: readonly string[] = ["-nP", "+c", "0", "-iTCP", "-sTCP:LISTEN", "-Fpcfn"];

/** `lsof` asked for the processes named, and for them only (`-a`), where each one works. `n` is asked last: without it the folder is named by no line. */
const foldersArgs = (pids: readonly number[]): string[] => ["-nP", "-a", "-p", pids.join(","), "-d", "cwd", "-Fpcfn"];

/** What `lsof` answered to one ask. A reader that does not answer is killed, and the ports are said unreadable. */
async function askLsof(args: readonly string[]): Promise<{ code: number; out: string; err: string }> {
  const child = Bun.spawn(["lsof", ...args], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  try {
    return await outputOf(child, "lsof");
  } catch (error) {
    if (error instanceof ProjectServerError) throw error;
    throw new ProjectServerError("unreadable", "The listening ports could not be read: " + (error instanceof Error ? error.message : String(error)));
  }
}

/** The processes of a listing of `lsof`, in the order it wrote them and without doubles. */
export function listeningPids(output: string): number[] {
  const pids: number[] = [];
  for (const line of output.split("\n")) {
    if (!line.startsWith("p")) continue;
    const pid = Number(line.slice(1));
    if (Number.isInteger(pid) && pid > 0 && !pids.includes(pid)) pids.push(pid);
  }
  return pids;
}

/**
 * The listing of the machine, read in two steps: who listens on TCP, then where each of those
 * processes works. Asked for both at once, `lsof` gives the folder of every process of the machine
 * (hundreds on a Mac at work) for the few that listen, and costs two to three times more. The two
 * answers follow one another and are read as one: a process is met twice, and its folder is kept
 * the second time. The list of the projects reads the machine as often as a page of project does,
 * so the reading had to stay light.
 */
async function readListingOfMachine(): Promise<string> {
  const first = await askLsof(LISTENERS_ARGS);
  const listeners = listeningOrNothing(first.code, first.out, first.err);
  const pids = listeningPids(listeners);
  if (pids.length === 0) return listeners;
  const folders = await askLsof(foldersArgs(pids));
  if (folders.code > 1) throw new ProjectServerError("unreadable", "The listening ports could not be read: lsof ended with " + folders.code + ".");
  // A process may end between the two readings: then it works nowhere any more, and is simply not said.
  return folders.out.length > 0 ? listeners + "\n" + folders.out : listeners;
}

/** The parent of each process. */
async function readParentsOfMachine(): Promise<string> {
  try {
    const child = Bun.spawn(["ps", "-axo", "pid=,ppid="], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    return (await outputOf(child, "ps")).out;
  } catch (error) {
    if (error instanceof ProjectServerError) throw error;
    throw new ProjectServerError("unreadable", "The parent of each process could not be read: " + (error instanceof Error ? error.message : String(error)));
  }
}

/**
 * What a server is given as environment: the daemon's own, without anything ThinnyTT keeps in it
 * (the key of its assistant, the token of its API, the secret of its hooks). A project runs code
 * of its own, as an agent does, and reads no more than an agent.
 */
function serverEnvironment(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && name !== ASSISTANT_KEY_VAR && !name.startsWith("THINNY_")) env[name] = value;
  }
  return env;
}

/** The longest line of output kept: a progress bar that never ends, or a bundle on one line, stops there. */
const LINE_MAX = 4096;

/** The last signs of a line too long to be kept whole. */
export function shortLine(line: string): string {
  return line.length > LINE_MAX ? line.slice(-LINE_MAX) : line;
}

/**
 * Reads what a server writes, line by line, on a line feed or a carriage return (a progress bar
 * rewrites its line with the second). A line is kept to its last `LINE_MAX` signs.
 */
export async function readServerOutput(stream: ReadableStream<Uint8Array>, onLine: (line: string) => void): Promise<void> {
  const decoder = new TextDecoder();
  let pending = "";
  try {
    for await (const chunk of stream) {
      pending = shortLine(pending + decoder.decode(chunk, { stream: true }));
      const lines = pending.split(/[\r\n]/);
      pending = lines.pop() ?? "";
      for (const line of lines) if (line.trim().length > 0) onLine(shortLine(line));
    }
    if (pending.trim().length > 0) onLine(shortLine(pending));
  } catch {
    // Nothing more to read: the server ended.
  }
}

/** Starts the tool of an option, each tool written in full: only the words checked above follow it. */
function startTool(option: ProjectLaunchOption, cwd: string, env: Record<string, string>): ReturnType<typeof Bun.spawn> {
  const words = option.args;
  switch (option.tool) {
    case "bun":
      return Bun.spawn(["bun", ...words], { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    case "pnpm":
      return Bun.spawn(["pnpm", ...words], { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    case "yarn":
      return Bun.spawn(["yarn", ...words], { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    case "npm":
      return Bun.spawn(["npm", ...words], { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    case "python3":
      return Bun.spawn(["python3", ...words], { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    case "docker":
      return Bun.spawn(["docker", ...words], { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  }
}

/**
 * A server the daemon launches, as the agents and the voice are launched: from the folder of the
 * project, stdin closed, what it writes read line by line. A tool that is not installed is said in
 * a line, and read as the code 127 of a command not found.
 */
function launchServer(
  option: ProjectLaunchOption,
  cwd: string,
  env: Record<string, string>,
  onLine: (line: string) => void,
): ServerProcess {
  let child: ReturnType<typeof Bun.spawn>;
  try {
    child = startTool(option, cwd, env);
  } catch (error) {
    onLine(option.label + ": " + (error instanceof Error ? error.message : String(error)));
    return { pid: 0, exited: Promise.resolve(), alive: () => false, exitCode: () => 127, signal: () => undefined };
  }
  void readServerOutput(child.stdout as ReadableStream<Uint8Array>, onLine);
  void readServerOutput(child.stderr as ReadableStream<Uint8Array>, onLine);
  return {
    pid: child.pid,
    exited: child.exited.then(() => undefined),
    alive: () => child.exitCode === null && child.signalCode === null,
    exitCode: () => child.exitCode,
    signal: (sig) => {
      child.kill(sig);
    },
  };
}

/** Sends a signal to a process by its pid. A process already gone raises nothing here. */
const signalProcess = (pid: number, sig: NodeJS.Signals): void => {
  try {
    process.kill(pid, sig);
  } catch {
    // Already gone.
  }
};

/** True when the promise ends within `ms`. */
function settlesWithin(promise: Promise<unknown>, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    promise.then(() => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

interface Tracked {
  child: ServerProcess;
  label: string;
  /** The tool it was launched with: Compose is given longer to end. */
  tool: LaunchTool;
  startedAt: string;
  output: string[];
  /** True once a process of the launch was heard listening. */
  running: boolean;
  /** True once the owner asked for the end: what follows is not a failure to tell. */
  stopping: boolean;
}

const OUTPUT_LINES = 40;
/** How long a server keeps after being asked to end, before it is killed. */
const GRACE_MS = 5000;
/** Docker Compose asks its containers to end and waits ten seconds for them: less would leave them running. */
const COMPOSE_GRACE_MS = 15_000;
/**
 * How long a server that listens on nothing is said starting. Past it, it is said running: a
 * watch that serves no port, or Compose, whose ports Docker itself holds.
 */
const STARTING_MS = 60_000;
/** What the daemon gives its own servers when it stops: the app waits for it. */
const STOP_ALL_GRACE_MS = 2000;

export interface ProjectServersOptions {
  /** The listing of `lsof`: the listeners and the working folders. */
  readListing?: () => Promise<string> | string;
  /** The parent of each process, as `ps` tells it. */
  readParents?: () => Promise<string> | string;
  /** How a server is launched. */
  spawnServer?: (
    option: ProjectLaunchOption,
    cwd: string,
    env: Record<string, string>,
    onLine: (line: string) => void,
  ) => ServerProcess;
  /** The launch plan of a folder. */
  launchPlan?: (projectPath: string) => ProjectLaunchPlan;
  /** Follows the links of a folder. */
  realPath?: (folder: string) => string;
  /** Sends a signal to a process the launch started. */
  signal?: (pid: number, sig: NodeJS.Signals) => void;
  /** What the server is given as environment. The daemon's, without what ThinnyTT keeps in it, by default. */
  env?: Record<string, string>;
  /** How long a server keeps after being asked to end, before it is killed. */
  graceMs?: number;
  /** The same for Docker Compose, which stops its containers over ten seconds. */
  composeGraceMs?: number;
  /** The clock of the service. */
  now?: () => Date;
  /** Lines of output kept for a server. */
  outputLines?: number;
}

export class ProjectServers {
  private readonly tracked = new Map<string, Tracked>();
  /** The reading of the machine that runs, shared by every reader that asks while it runs. */
  private inflight: Promise<string> | null = null;
  private readonly readListing: () => Promise<string> | string;
  private readonly readParents: () => Promise<string> | string;
  private readonly spawnServer: (
    option: ProjectLaunchOption,
    cwd: string,
    env: Record<string, string>,
    onLine: (line: string) => void,
  ) => ServerProcess;
  private readonly launchPlan: (projectPath: string) => ProjectLaunchPlan;
  private readonly realPath: (folder: string) => string;
  private readonly signal: (pid: number, sig: NodeJS.Signals) => void;
  private readonly env: Record<string, string>;
  private readonly graceMs: number;
  private readonly composeGraceMs: number;
  private readonly now: () => Date;
  private readonly outputLines: number;

  public constructor(options: ProjectServersOptions = {}) {
    this.readListing = options.readListing ?? readListingOfMachine;
    this.readParents = options.readParents ?? readParentsOfMachine;
    this.spawnServer = options.spawnServer ?? launchServer;
    this.launchPlan = options.launchPlan ?? launchPlanOf;
    this.realPath = options.realPath ?? realFolder;
    this.signal = options.signal ?? signalProcess;
    this.env = options.env ?? serverEnvironment();
    this.graceMs = options.graceMs ?? GRACE_MS;
    this.composeGraceMs = options.composeGraceMs ?? COMPOSE_GRACE_MS;
    this.now = options.now ?? (() => new Date());
    this.outputLines = options.outputLines ?? OUTPUT_LINES;
  }

  /**
   * What listens from the folder of each of the projects, read in one round for their list: the
   * servers alone, by id of the project. What ThinnyTT launched is not told there (the page of a
   * project says it): a server it launched is one of its servers all the same.
   */
  public async listenings(projects: readonly ProjectRecord[]): Promise<ProjectListenings> {
    const listing = parseListing(await this.listingNow());
    const servers: Record<string, ProjectLocalServer[]> = {};
    for (const project of projects) servers[project.id] = serversOfProject(project.path, listing, { realPath: this.realPath });
    return { servers };
  }

  /**
   * The listing of the machine, read once for every reader that asks while a reading runs: the
   * list of the projects and a page of project may ask at the same moment. A reading that ended
   * is not kept: the next ask reads the machine again.
   */
  private listingNow(): Promise<string> {
    if (this.inflight) return this.inflight;
    const reading = (async () => this.readListing())().finally(() => {
      if (this.inflight === reading) this.inflight = null;
    });
    this.inflight = reading;
    return reading;
  }

  /** What the page of a project shows: its servers, the helpers left out, what ThinnyTT could launch there, and what it launched. */
  public async view(project: ProjectRecord): Promise<ProjectServersView> {
    const tracked = this.readTracked(project.id);
    const { servers, helpers } = await this.serversOf(project.path, tracked);
    return {
      servers,
      helpers,
      plan: this.launchPlan(project.path),
      launch: tracked ? this.stateOf(tracked) : null,
    };
  }

  /**
   * Runs a command in the folder of the project: the one the plan proposes, or the script named by
   * its name among the others. Nothing comes from the caller but that name.
   */
  public async launch(project: ProjectRecord, script?: string | null): Promise<ProjectServersView> {
    const plan = this.launchPlan(project.path);
    const wanted = typeof script === "string" && script.length > 0 ? script : null;
    const found = wanted === null ? plan.main : plan.others.find((other) => other.script === wanted) ?? null;
    if (!found || !isLaunchable(found)) {
      throw new ProjectServerError(
        wanted === null ? "no_plan" : "unknown_script",
        wanted === null ? "No launch command is known for this project." : "This project has no script named " + wanted + ".",
      );
    }
    // A server still running forbids another, and so does one being stopped; one that ended, even badly, gives way to the next try.
    const current = this.tracked.get(project.id);
    if (current && (current.stopping || current.child.alive())) throw new ProjectServerError("already_running", "A server ThinnyTT launched still runs for this project.");
    const output: string[] = [];
    const child = this.spawnServer(found, project.path, this.env, (line) => {
      output.push(shortLine(line));
      if (output.length > this.outputLines) output.shift();
    });
    this.tracked.set(project.id, {
      child,
      label: found.label,
      tool: found.tool,
      startedAt: this.now().toISOString(),
      output,
      running: false,
      stopping: false,
    });
    return this.view(project);
  }

  /** Stops the server ThinnyTT launched for this project, with all it started, and forgets it. */
  public async stop(project: ProjectRecord): Promise<ProjectServersView> {
    const tracked = this.readTracked(project.id);
    if (!tracked) throw new ProjectServerError("not_managed", "ThinnyTT launched no server for this project.");
    tracked.stopping = true;
    await this.end(tracked, this.graceMs);
    // Only the server that was stopped is forgotten.
    if (this.tracked.get(project.id) === tracked) this.tracked.delete(project.id);
    return this.view(project);
  }

  /** Ends the server ThinnyTT launched for a project that goes away. Nothing is said when it had none. */
  public async release(projectId: string): Promise<void> {
    const tracked = this.readTracked(projectId);
    if (!tracked) return;
    tracked.stopping = true;
    await this.end(tracked, this.graceMs);
    if (this.tracked.get(projectId) === tracked) this.tracked.delete(projectId);
  }

  /** Stops every server still launched. Called when the daemon stops. */
  public async stopAll(): Promise<void> {
    const running = [...this.tracked.values()].filter((tracked) => tracked.child.alive());
    for (const tracked of running) tracked.stopping = true;
    await Promise.all(running.map((tracked) => this.end(tracked, STOP_ALL_GRACE_MS)));
    this.tracked.clear();
  }

  /**
   * The launch kept for a project. One that ended is kept only to tell how: a server stopped by the
   * owner, or one that ended well, leaves nothing to say.
   */
  private readTracked(projectId: string): Tracked | null {
    const tracked = this.tracked.get(projectId);
    if (!tracked) return null;
    if (tracked.child.alive()) return tracked;
    const code = tracked.child.exitCode();
    if (tracked.stopping || code === null || code === 0) {
      this.tracked.delete(projectId);
      return null;
    }
    return tracked;
  }

  private stateOf(tracked: Tracked): ProjectLaunchState {
    // Past its first minute without a port of its own, a server is no longer said starting.
    const settled = tracked.running || this.now().getTime() - Date.parse(tracked.startedAt) >= STARTING_MS;
    return {
      label: tracked.label,
      status: tracked.child.alive() ? (settled ? "running" : "starting") : "exited",
      startedAt: tracked.startedAt,
      exitCode: tracked.child.exitCode(),
      output: [...tracked.output],
    };
  }

  /** Asks a server and all it started to end, and kills what keeps beyond its grace. */
  private async end(tracked: Tracked, graceMs: number): Promise<void> {
    const child = tracked.child;
    if (!child.alive()) return;
    const grace = tracked.tool === "docker" ? Math.max(graceMs, this.composeGraceMs) : graceMs;
    const family = familyOf(child.pid, parseParents(await this.readParents()));
    const started = family.filter((pid) => pid !== child.pid);
    child.signal("SIGTERM");
    for (const pid of started) this.signal(pid, "SIGTERM");
    if (!(await settlesWithin(child.exited, grace))) {
      child.signal("SIGKILL");
      for (const pid of started) this.signal(pid, "SIGKILL");
      await settlesWithin(child.exited, grace);
    }
    // What it started was asked at the same time. One still there is killed if the parentage read
    // again still hangs it from the launch, or from launchd once the launch ended: a pid taken
    // back by another process is left alone.
    const parents = parseParents(await this.readParents());
    for (const pid of started) {
      const parent = parents.get(pid);
      if (parent !== undefined && (parent === 1 || family.includes(parent))) this.signal(pid, "SIGKILL");
    }
  }

  /** The servers of a folder, with those that came from the launch of ThinnyTT marked as its own, and the helpers left out. */
  private async serversOf(projectPath: string, tracked: Tracked | null): Promise<{ servers: ProjectLocalServer[]; helpers: ProjectHostHelper[] }> {
    const listing = parseListing(await this.listingNow());
    const servers = serversOfProject(projectPath, listing, { realPath: this.realPath });
    const helpers = helpersOfProject(projectPath, listing, { realPath: this.realPath });
    if (tracked && tracked.child.alive() && servers.length > 0) {
      // The parentage of each listener says which ones came from the launch.
      const own = new Set(familyOf(tracked.child.pid, parseParents(await this.readParents())));
      for (const server of servers) if (own.has(server.pid)) server.managed = true;
      if (servers.some((server) => server.managed)) tracked.running = true;
    }
    return { servers, helpers };
  }
}
