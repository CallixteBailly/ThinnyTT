import { chmodSync, existsSync, mkdirSync, rmdirSync, statSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type {
  ComputerUseActionRequest,
  ComputerUseActionResult,
  ComputerUseBatchRequest,
  ComputerUseBatchResult,
} from "@thinnytt/shared";
import { computerBatchFromTool, computerUseActionRequest } from "./computer-use-tools";

/** What the local socket asks of the daemon: one action, or a batch of them. */
export interface ComputerUseIpcRequest {
  id: number;
  action?: unknown;
  batch?: unknown;
  thinnyTool?: { name: string; args?: Record<string, unknown> };
}

export interface ComputerUseIpcReply {
  id: number | string | null;
  ok: boolean;
  result?: unknown;
  error?: string;
}

export type ThinnyToolExecutor = (
  name: string,
  args: Record<string, unknown>,
) => Promise<ComputerUseIpcOutcome>;

export interface ComputerUseIpcOutcome {
  ok: boolean;
  result?: unknown;
  error?: string;
}

/** The part of `ComputerUseService` the socket needs. */
export interface ComputerUseExecutor {
  executeAction(req: ComputerUseActionRequest): Promise<ComputerUseActionResult>;
  executeBatch(req: ComputerUseBatchRequest): Promise<ComputerUseBatchResult>;
}

const SOCKET_NAME = "computer-use.sock";
/** A helper call gives up after 15 s (see `ComputerUseService`): one action gets three times that. */
const ACTION_TIMEOUT_MS = 45_000;
/** A batch counts up to 40 steps, each with its delay. */
const BATCH_TIMEOUT_MS = 300_000;

/**
 * Runs one request of the socket. The request is unchecked: an action a tool call may not ask for
 * is refused here, and the service checks and clamps the fields of what goes through.
 */
export async function runComputerUseIpcRequest(
  request: unknown,
  service: ComputerUseExecutor,
  thinny?: ThinnyToolExecutor,
  computerUseEnabled = true,
): Promise<ComputerUseIpcOutcome> {
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    return { ok: false, error: "Malformed Computer Use request" };
  }
  const record = request as Record<string, unknown>;
  if (record.thinnyTool !== undefined) {
    const call = record.thinnyTool;
    if (!call || typeof call !== "object" || Array.isArray(call)) return { ok: false, error: "Malformed ThinnyTT tool call" };
    const { name, args } = call as Record<string, unknown>;
    if (typeof name !== "string" || !name.trim() ||
        (args !== undefined && (!args || typeof args !== "object" || Array.isArray(args)))) {
      return { ok: false, error: "Malformed ThinnyTT tool call" };
    }
    return thinny ? thinny(name, (args ?? {}) as Record<string, unknown>) : { ok: false, error: "No ThinnyTT tool on this socket" };
  }
  if (!computerUseEnabled) return { ok: false, error: "Computer Use is disabled in Settings" };
  if (record.batch !== undefined && record.batch !== null) {
    if (typeof record.batch !== "object" || Array.isArray(record.batch)) {
      return { ok: false, error: "Malformed Computer Use batch" };
    }
    const res = await service.executeBatch(computerBatchFromTool(record.batch));
    return { ok: res.ok, result: res };
  }
  const req = computerUseActionRequest(record.action);
  if (!req) return { ok: false, error: "Unsupported Computer Use action" };
  const res = await service.executeAction(req);
  if (res.ok) return { ok: true, result: res.data ?? null };
  return { ok: false, error: res.error ?? "Computer Use action failed", result: res.data };
}

/** The socket of a daemon: next to its database, so that a daemon of a test has its own. */
export function computerUseSocketPath(dbPath: string): string {
  if (dbPath && dbPath !== ":memory:") {
    return join(dirname(resolve(dbPath)), SOCKET_NAME);
  }
  // Without a file, a folder of its own: several daemons can live in one process (the tests).
  return join(tmpdir(), `thinnytt-${process.pid}-${crypto.randomUUID().slice(0, 8)}`, SOCKET_NAME);
}

/** Name of the MCP server as the agents see it: its tools are `mcp__thinnytt__computer_*`. */
export const COMPUTER_USE_MCP_NAME = "thinnytt";

/** True in the daemon binary built by `bun build --compile`, false when run from the sources. */
export function isCompiledDaemon(): boolean {
  return Bun.main.startsWith("/$bunfs/");
}

/**
 * The command that starts the MCP server of the daemon on its own local socket. The binary is
 * its own interpreter; from the sources, Bun runs the daemon entry again.
 */
export function computerUseMcpCommand(socketPath: string): { name: string; command: string; args: string[] } {
  const args = ["computer-use-mcp", "--socket", socketPath];
  // `Bun.main` is the entry the daemon was started from, or the virtual path of the binary.
  return {
    name: COMPUTER_USE_MCP_NAME,
    command: process.execPath,
    args: isCompiledDaemon() ? args : [Bun.main, ...args],
  };
}

interface ConnState {
  buffer: string;
  decoder: TextDecoder;
}

interface LineWriter {
  write(data: string): number | Promise<number>;
}

interface SocketReader {
  data: ConnState;
}

/**
 * The daemon side: actions asked on the local socket run through its `ComputerUseService`, so
 * they are checked like the ones of the assistant and fill the same live feed. Only the user may
 * connect (mode 0600).
 */
export class ComputerUseSocketServer {
  private server: { stop(closeOpenConnections?: boolean): void } | null = null;
  private ownsDir = false;
  private readonly path: string;
  private readonly service: ComputerUseExecutor;

  private readonly thinny: ThinnyToolExecutor | undefined;
  private readonly computerUseEnabled: () => boolean;

  constructor(options: {
    path: string;
    service: ComputerUseExecutor;
    thinny?: ThinnyToolExecutor;
    computerUseEnabled?: () => boolean;
  }) {
    this.computerUseEnabled = options.computerUseEnabled ?? (() => true);
    this.thinny = options.thinny;
    this.path = options.path;
    this.service = options.service;
  }

  get socketPath(): string {
    return this.path;
  }

  async start(): Promise<void> {
    const dir = dirname(this.path);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
      this.ownsDir = true;
    }
    if (existsSync(this.path)) {
      if (!statSync(this.path).isSocket()) {
        throw new Error(`Something other than a socket sits at ${this.path}`);
      }
      if (await isSocketServed(this.path)) {
        throw new Error(`Computer Use socket already in use: ${this.path}`);
      }
      // The file of a socket outlives the daemon that listened on it.
      unlinkSync(this.path);
    }
    this.listen();
  }

  stop(): void {
    const server = this.server;
    this.server = null;
    if (!server) return;
    server.stop(true);
    if (existsSync(this.path)) unlinkSync(this.path);
    if (!this.ownsDir) return;
    try {
      rmdirSync(dirname(this.path));
    } catch {
      // The folder holds something else: it stays.
    }
  }

  private listen(): void {
    this.server = Bun.listen<ConnState>({
      unix: this.path,
      socket: {
        open: (socket) => {
          socket.data = { buffer: "", decoder: new TextDecoder() };
        },
        data: (socket, chunk) => this.onData(socket, chunk),
        error: (_socket, error) => {
          console.error(`[computer-use] socket error: ${error.message}`);
        },
      },
    });
    chmodSync(this.path, 0o600);
  }

  private onData(socket: SocketReader & LineWriter, chunk: Buffer | string): void {
    const state = socket.data;
    state.buffer += typeof chunk === "string" ? chunk : state.decoder.decode(chunk, { stream: true });
    let newline = state.buffer.indexOf("\n");
    while (newline !== -1) {
      const line = state.buffer.slice(0, newline).trim();
      state.buffer = state.buffer.slice(newline + 1);
      if (line) void this.answer(socket, line);
      newline = state.buffer.indexOf("\n");
    }
  }

  private async answer(socket: LineWriter, line: string): Promise<void> {
    let id: number | string | null = null;
    let request: unknown = null;
    let outcome: ComputerUseIpcOutcome;
    try {
      request = JSON.parse(line);
      const record = request && typeof request === "object" && !Array.isArray(request) ? (request as Record<string, unknown>) : null;
      if (typeof record?.id === "number" || typeof record?.id === "string") id = record.id;
    } catch {
      // An unreadable line is a malformed request; the id stays unknown.
      request = null;
    }
    try {
      outcome = await runComputerUseIpcRequest(request, this.service, this.thinny, this.computerUseEnabled());
    } catch (err) {
      outcome = { ok: false, error: err instanceof Error ? err.message : "Computer Use request failed" };
    }
    try {
      socket.write(JSON.stringify({ id, ...outcome }) + "\n");
    } catch {
      // The caller is gone: nothing to answer.
    }
  }
}

let requestCounter = 0;

/**
 * Asks the daemon for Computer Use actions on its local socket, and waits for its reply. Each
 * call opens a connection, writes one JSON line and reads one back.
 */
export function requestComputerUse(
  options: Omit<ComputerUseIpcRequest, "id"> & { path: string; timeoutMs?: number },
): Promise<ComputerUseIpcReply> {
  const id = ++requestCounter;
  const timeoutMs = options.timeoutMs ?? (options.batch !== undefined ? BATCH_TIMEOUT_MS : ACTION_TIMEOUT_MS);
  return new Promise((resolvePromise, reject) => {
    let settled = false;
    let buffer = "";
    const decoder = new TextDecoder();
    let client: { end(): void } | null = null;
    const fail = (message: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(message));
    };
    const timer = setTimeout(() => {
      client?.end();
      fail(`ThinnyTT did not answer this Computer Use request within ${Math.round(timeoutMs / 1000)} s`);
    }, timeoutMs);
    Bun.connect({
      unix: options.path,
      socket: {
        data: (_socket, chunk) => {
          buffer += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
          const newline = buffer.indexOf("\n");
          if (newline === -1 || settled) return;
          settled = true;
          clearTimeout(timer);
          client?.end();
          try {
            resolvePromise(JSON.parse(buffer.slice(0, newline)) as ComputerUseIpcReply);
          } catch {
            reject(new Error("ThinnyTT sent an unreadable Computer Use reply"));
          }
        },
        close: () => fail("ThinnyTT closed the connection without answering"),
        error: (_socket, error) => fail(`ThinnyTT Computer Use socket error: ${error.message}`),
      },
    }).then(
      (socket) => {
        client = socket;
        socket.write(JSON.stringify({ id, action: options.action, batch: options.batch, thinnyTool: options.thinnyTool }) + "\n");
      },
      (err: Error) => {
        fail(`Cannot reach the ThinnyTT daemon on its Computer Use socket (${err.message}). Is ThinnyTT running?`);
      },
    );
  });
}

/** True when a process still listens on that socket (it answers a connection). */
async function isSocketServed(path: string): Promise<boolean> {
  try {
    const socket = await Bun.connect({
      unix: path,
      socket: { data() {}, close() {}, error() {} },
    });
    socket.end();
    return true;
  } catch {
    return false;
  }
}
