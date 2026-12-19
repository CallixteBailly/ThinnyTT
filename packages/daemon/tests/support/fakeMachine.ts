import type { ProjectLaunchOption } from "@thinnytt/shared";
import type { Listener, ServerProcess } from "../../src/project-servers";

/** What a test says the machine looks like: who listens, from which folder, child of which process. */
export class Machine {
  readonly listeners = new Map<number, Listener>();
  readonly folders = new Map<number, string>();
  readonly parents = new Map<number, number>();
  /** What was asked of the machine, in order: "lsof" or "ps". */
  readonly calls: string[] = [];

  listen(pid: number, process: string, port: number, folder: string, address = "127.0.0.1"): void {
    this.listeners.set(pid, { pid, process, address, port });
    this.folders.set(pid, folder);
  }

  /** The listing of lsof as the service asks it: one record by process, its name, its folder, its sockets. */
  readListing = (): string => {
    this.calls.push("lsof");
    const pids = new Set([...this.listeners.keys(), ...this.folders.keys()]);
    const records = [...pids].map((pid) => {
      const listener = this.listeners.get(pid);
      const record = ["p" + pid, "c" + (listener?.process ?? "Python")];
      const folder = this.folders.get(pid);
      if (folder !== undefined) record.push("fcwd", "n" + folder);
      if (listener) record.push("f7", "n" + listener.address + ":" + listener.port);
      return record.join("\n");
    });
    return records.join("\n") + "\n";
  };

  /** The parent of each process, as the service asks it. */
  readParents = (): string => {
    this.calls.push("ps");
    return [...this.parents].map(([pid, parent]) => `${pid} ${parent}\n`).join("");
  };
}

/**
 * A server ThinnyTT launches in a test. `listenPid` is the process that would listen for it (the tool
 * runs the server in a child of its own). It ends when a signal reaches it, unless `stubborn`.
 */
export interface FakeServer extends ServerProcess {
  argv: string[];
  cwd: string;
  listenPid: number;
  stubborn: boolean;
  /** The signals it received. */
  signals: string[];
  /** A line it wrote, handed over the way the real process hands its output. */
  write(line: string): void;
  /** Ends it by itself, with a code (null: a signal did). */
  end(code: number | null): void;
}

/** Launches fake servers for a service: nothing real is started, no real signal is sent. */
export class Launcher {
  readonly servers: FakeServer[] = [];
  /** The environment each launched server was given. */
  readonly envs: Array<Record<string, string>> = [];
  /** The signals the service sent to the processes its launches started. */
  readonly sent: Array<[number, string]> = [];

  constructor(private readonly machine: Machine) {}

  readonly spawnServer = (option: ProjectLaunchOption, cwd: string, env: Record<string, string>, onLine: (line: string) => void): ServerProcess => {
    this.envs.push(env);
    let done = false;
    let code: number | null = null;
    let ended: () => void = () => undefined;
    const exited = new Promise<void>((resolve) => {
      ended = resolve;
    });
    const finish = (withCode: number | null) => {
      if (done) return;
      done = true;
      code = withCode;
      // A server that ended no longer listens.
      this.machine.listeners.delete(server.listenPid);
      this.machine.folders.delete(server.listenPid);
      this.machine.parents.delete(server.listenPid);
      ended();
    };
    const server: FakeServer = {
      pid: 9000 + this.servers.length,
      listenPid: 9000 + this.servers.length + 77,
      argv: [option.tool, ...option.args],
      cwd,
      stubborn: false,
      signals: [],
      exited,
      alive: () => !done,
      exitCode: () => code,
      signal: (sig) => {
        server.signals.push(sig);
        if (sig === "SIGKILL" || !server.stubborn) finish(null);
      },
      write: (line) => {
        onLine(line);
      },
      end: finish,
    };
    this.servers.push(server);
    return server;
  };

  /** Makes a launched server listen from the folder of its project, as a child of the one that launched it. */
  hears(child: FakeServer, port = 3000, folder: string): void {
    this.machine.listen(child.listenPid, "node", port, folder);
    this.machine.parents.set(child.listenPid, child.pid);
  }

  /** The signal the service sends to a process by its pid, kept instead of being sent. */
  readonly signal = (pid: number, sig: string): void => {
    this.sent.push([pid, sig]);
  };
}
