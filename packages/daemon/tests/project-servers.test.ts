import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProjectLaunchPlan, ProjectRecord, ProjectServersView } from "@thinnytt/shared";
import {
  ProjectServers,
  familyOf,
  helpersOfProject,
  isHostHelper,
  isUnder,
  launchPlanOf,
  listeningOrNothing,
  outputOf,
  parseListing,
  parseParents,
  readServerOutput,
  readSocket,
  serversOfProject,
  type Listener,
  type ProjectServersOptions,
} from "../src/project-servers";
import { Launcher, Machine } from "./support/fakeMachine";

const ROOT = "/Users/me/Projects/app";
const STARTED_AT = "2026-12-19T12:00:00.000Z";

const project = (path = ROOT, id = "p1"): ProjectRecord => ({
  id,
  name: "app",
  path,
  defaultAgent: "claude",
  gitBranch: null,
  instructions: "",
  createdAt: STARTED_AT,
  updatedAt: STARTED_AT,
});

const DEV: ProjectLaunchPlan = { main: { script: "dev", tool: "pnpm", args: ["run", "dev"], label: "pnpm run dev" }, others: [] };
const BY_NAME: ProjectLaunchPlan = {
  main: null,
  others: [{ script: "dev:ui", tool: "bun", args: ["run", "dev:ui"], label: "bun run dev:ui" }],
};
const COMPOSE: ProjectLaunchPlan = { main: { script: null, tool: "docker", args: ["compose", "up"], label: "docker compose up" }, others: [] };

/** A service on the machine of a test, with a plan given by hand: the folders are not on this disk. */
function rig(plan: ProjectLaunchPlan = DEV, overrides: Partial<ProjectServersOptions> = {}) {
  const machine = new Machine();
  const launcher = new Launcher(machine);
  const clock = { at: new Date(STARTED_AT) };
  const service = new ProjectServers({
    readListing: machine.readListing,
    readParents: machine.readParents,
    spawnServer: launcher.spawnServer,
    launchPlan: () => plan,
    graceMs: 20,
    composeGraceMs: 60,
    realPath: (folder) => folder,
    now: () => clock.at,
    signal: launcher.signal,
    ...overrides,
  });
  return { machine, launcher, service, sent: launcher.sent, clock };
}

describe("the servers of a project", () => {
  test("reads a listing of lsof: who listens, and where each of these processes works", () => {
    const listing = [
      "p661",
      "cGoogle Chrome",
      "fcwd",
      "n/",
      "f102",
      "n127.0.0.1:9222",
      "p2065",
      "cpostgres",
      "fcwd",
      "n/Users/me/Projects/db",
      "f10",
      "n127.0.0.1:5432",
      "f11",
      "n[::1]:5432",
      "p683",
      "cControlCenter",
      "f9",
      "n*:7000",
      "f10",
      "n*:7000",
      "p2035",
      "cPython",
      "fcwd",
      "n/Users/me/Projects/leadgen",
      "",
    ].join("\n");
    const read = parseListing(listing);
    // One line by port: the two sockets of a port are one server, and "*" beats an address.
    expect(read.listeners).toEqual([
      { pid: 661, process: "Google Chrome", address: "127.0.0.1", port: 9222 },
      { pid: 2065, process: "postgres", address: "127.0.0.1", port: 5432 },
      { pid: 683, process: "ControlCenter", address: "*", port: 7000 },
    ]);
    // 683 works where this user may not read; 2035 listens on nothing.
    expect(read.folders).toEqual(
      new Map([
        [661, "/"],
        [2065, "/Users/me/Projects/db"],
        [2035, "/Users/me/Projects/leadgen"],
      ]),
    );
    expect(parseListing("")).toEqual({ listeners: [], folders: new Map() });
  });

  test("an address is a sign for every interface, or a number: never a name", () => {
    expect(readSocket("*:3000")).toEqual({ address: "*", port: 3000 });
    expect(readSocket("127.0.0.1:3000")).toEqual({ address: "127.0.0.1", port: 3000 });
    expect(readSocket("[::1]:5432")).toEqual({ address: "::1", port: 5432 });
    expect(readSocket("192.168.1.8:80")).toEqual({ address: "192.168.1.8", port: 80 });
    // A name there would send the browser of the owner to another machine.
    expect(readSocket("localhost:3000")).toBeNull();
    expect(readSocket("a@evil.example:8080")).toBeNull();
    expect(readSocket("*:0")).toBeNull();
    expect(readSocket("*:70000")).toBeNull();
  });

  test("tells a machine where nothing listens from one whose ports could not be read", () => {
    // lsof ends with 1 when nothing matches, and says nothing: an empty listing.
    expect(listeningOrNothing(1, "", "")).toBe("");
    expect(listeningOrNothing(0, "p1\n", "")).toBe("p1\n");
    // A warning beside a listing is not a failure; alone, it is.
    expect(listeningOrNothing(0, "p1\n", "lsof: WARNING: can't stat()")).toBe("p1\n");
    expect(() => listeningOrNothing(1, "", "lsof: WARNING: can't stat()")).toThrow("ports");
    expect(() => listeningOrNothing(2, "", "")).toThrow("ports");
  });

  test("reads the parent of each process", () => {
    expect(parseParents("  501     1\n 2035   501\n 9077  9001\n")).toEqual(
      new Map([
        [501, 1],
        [2035, 501],
        [9077, 9001],
      ]),
    );
    expect(parseParents("")).toEqual(new Map());
  });

  test("the family of a process is itself, its children, and theirs", () => {
    const parents = new Map([
      [1, 0],
      [2, 1],
      [3, 2],
      [4, 3],
      [5, 1],
      [6, 0],
    ]);
    expect(familyOf(2, parents).sort()).toEqual([2, 3, 4]);
    expect(familyOf(1, parents).sort()).toEqual([1, 2, 3, 4, 5]);
    expect(familyOf(6, parents)).toEqual([6]);
  });

  test("a folder is under another one when it is that one or lies below it", () => {
    expect(isUnder(ROOT, ROOT)).toBe(true);
    expect(isUnder(ROOT, join(ROOT, "packages", "web"))).toBe(true);
    // A sibling whose name begins the same way is another project.
    expect(isUnder(ROOT, "/Users/me/Projects/app-admin")).toBe(false);
    expect(isUnder(ROOT, "/Users/me/Projects")).toBe(false);
    if (process.platform === "darwin") {
      // The disk of the Mac does not tell a capital from a small letter.
      expect(isUnder(ROOT, "/users/me/projects/app/web")).toBe(true);
    }
  });

  test("keeps what listens from the folder of the project and below, and leaves the daemon out", () => {
    const listeners: Listener[] = [
      { pid: 11, process: "node", address: "*", port: 3000 },
      { pid: 12, process: "node", address: "127.0.0.1", port: 5173 },
      { pid: 13, process: "node", address: "*", port: 3001 },
      { pid: process.pid, process: "thinny-daemon", address: "127.0.0.1", port: 47399 },
      { pid: 15, process: "node", address: "*", port: 4000 },
    ];
    const folders = new Map<number, string>([
      [11, ROOT],
      [12, join(ROOT, "packages", "web")],
      [13, "/Users/me/Projects/other"],
      [process.pid, ROOT],
      // 15 listens but says no folder (another user): it is not read as this project.
    ]);

    const servers = serversOfProject(ROOT, { listeners, folders }, { selfPid: process.pid, realPath: (folder) => folder });

    expect(servers).toEqual([
      { port: 3000, address: "*", pid: 11, process: "node", managed: false },
      { port: 5173, address: "127.0.0.1", pid: 12, process: "node", managed: false },
    ]);
  });

  test("leaves out the helpers of a host application, and says their ports apart", () => {
    for (const name of ["ZCode Helper", "Code Helper (Plugin)", "Discord Helper (Renderer)", "Antigravity Helper (GPU)"]) {
      expect(isHostHelper(name)).toBe(true);
    }
    // lsof cuts a long name: one cut inside its brackets is still read as a helper.
    for (const cut of ["Antigravity Helper (Ren", "Visual Studio Code Helper (Plug", "Windsurf Helper ("]) {
      expect(isHostHelper(cut)).toBe(true);
    }
    for (const name of ["node", "bun", "thinny-daemon", "Python", "Google Chrome", "ZCode", "Helper", "helper", "ZCode Helpers", "Helper node", "node helper", "Helpernode", "Code Helper (Plugin) extra", "Code Helperx"]) {
      expect(isHostHelper(name)).toBe(false);
    }
    // A name long enough to make a rule without its anchor slow is read at once.
    const long = "x ".repeat(5000) + "Helper (";
    expect(isHostHelper(long)).toBe(true);

    const listeners: Listener[] = [
      { pid: 21, process: "node", address: "127.0.0.1", port: 3000 },
      { pid: 22, process: "ZCode Helper", address: "127.0.0.1", port: 59302 },
      { pid: 22, process: "ZCode Helper", address: "127.0.0.1", port: 59303 },
      { pid: 23, process: "Code Helper (Plugin)", address: "127.0.0.1", port: 52000 },
      // A helper that works in another folder: nothing to say of it here.
      { pid: 24, process: "Code Helper (Plugin)", address: "127.0.0.1", port: 52001 },
    ];
    const folders = new Map<number, string>([
      [21, ROOT],
      [22, join(ROOT, "apps", "web")],
      [23, ROOT],
      [24, "/Users/me/Projects/other"],
    ]);
    const listing = { listeners, folders };
    const options = { selfPid: process.pid, realPath: (folder: string) => folder };

    expect(serversOfProject(ROOT, listing, options)).toEqual([
      { port: 3000, address: "127.0.0.1", pid: 21, process: "node", managed: false },
    ]);
    expect(helpersOfProject(ROOT, listing, options)).toEqual([
      { process: "Code Helper (Plugin)", portCount: 1 },
      { process: "ZCode Helper", portCount: 2 },
    ]);
    expect(helpersOfProject("/Users/me/Projects/other", listing, options)).toEqual([{ process: "Code Helper (Plugin)", portCount: 1 }]);
  });
});

describe("the launch plan of a project", () => {
  const dirs: string[] = [];
  const folder = (files: Record<string, string>) => {
    const dir = mkdtempSync(join(tmpdir(), "thinny-plan-"));
    dirs.push(dir);
    for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
    return dir;
  };

  test("the dev script, run by the tool of its lockfile", () => {
    const dir = folder({ "package.json": JSON.stringify({ scripts: { dev: "next dev", start: "next start" } }), "pnpm-lock.yaml": "" });
    expect(launchPlanOf(dir)).toEqual({ main: { script: "dev", tool: "pnpm", args: ["run", "dev"], label: "pnpm run dev" }, others: [] });
  });

  test("start when there is no dev, serve after it", () => {
    const start = folder({ "package.json": JSON.stringify({ scripts: { start: "expo start" } }), "package-lock.json": "" });
    expect(launchPlanOf(start)).toEqual({ main: { script: "start", tool: "npm", args: ["run", "start"], label: "npm run start" }, others: [] });
    const serve = folder({ "package.json": JSON.stringify({ scripts: { build: "tsc", serve: "vite preview" } }) });
    expect(launchPlanOf(serve)?.main).toMatchObject({ tool: "npm", args: ["run", "serve"] });
  });

  test("bun with its lockfile, yarn with its own, npm without one", () => {
    const manifest = JSON.stringify({ scripts: { dev: "vite" } });
    expect(launchPlanOf(folder({ "package.json": manifest, "bun.lock": "" }))?.main).toMatchObject({ tool: "bun", args: ["run", "dev"] });
    expect(launchPlanOf(folder({ "package.json": manifest, "yarn.lock": "" }))?.main).toMatchObject({ tool: "yarn", args: ["run", "dev"] });
    expect(launchPlanOf(folder({ "package.json": manifest }))?.main).toMatchObject({ tool: "npm", args: ["run", "dev"] });
  });

  test("the tool named in package.json wins over a lockfile left beside it", () => {
    const dir = folder({ "package.json": JSON.stringify({ packageManager: "pnpm@9.12.0", scripts: { dev: "vite" } }), "bun.lock": "" });
    expect(launchPlanOf(dir)?.main?.tool).toBe("pnpm");
  });

  test("never a script by its prefix alone: a script of the same family is a choice by its name", () => {
    // ThinnyTT itself: `dev:daemon` would start a second daemon beside the one in service.
    const dir = folder({
      "package.json": JSON.stringify({ scripts: { "dev:daemon": "bun run --cwd packages/daemon dev", build: "tsc", "dev:ui": "vite" } }),
      "bun.lock": "",
    });
    expect(launchPlanOf(dir)).toEqual({
      main: null,
      others: [
        { script: "dev:daemon", tool: "bun", args: ["run", "dev:daemon"], label: "bun run dev:daemon" },
        { script: "dev:ui", tool: "bun", args: ["run", "dev:ui"], label: "bun run dev:ui" },
      ],
    });
  });

  test("Django, then Docker Compose, then nothing", () => {
    expect(launchPlanOf(folder({ "manage.py": "" })).main).toEqual({ script: null, tool: "python3", args: ["manage.py", "runserver"], label: "python3 manage.py runserver" });
    expect(launchPlanOf(folder({ "docker-compose.yml": "" })).main).toMatchObject({ tool: "docker", args: ["compose", "up"] });
    expect(launchPlanOf(folder({ "compose.yaml": "" })).main).toMatchObject({ tool: "docker", args: ["compose", "up"] });
    // A package.json without a server script leaves the field to what stands beside it.
    expect(launchPlanOf(folder({ "package.json": JSON.stringify({ scripts: { build: "tsc" } }), "compose.yml": "" })).main).toMatchObject({ tool: "docker" });
    expect(launchPlanOf(folder({}))).toEqual({ main: null, others: [] });
    expect(launchPlanOf(folder({ "README.md": "# nothing to run" }))).toEqual({ main: null, others: [] });
  });

  test("a manifest that cannot be read counts as none", () => {
    expect(launchPlanOf(folder({ "package.json": "{ not json" })).main).toBeNull();
  });

  test("offers no script whose name could never be launched", () => {
    // Only a plain word reaches a command line: a name with a space, a slash or an accent is left out.
    const dir = folder({ "package.json": JSON.stringify({ scripts: { "dev ui": "x", "dev/x": "y", "devé": "z", "dev:ui": "vite" } }) });
    expect(launchPlanOf(dir).others.map((other) => other.script)).toEqual(["dev:ui"]);
  });

  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe("what ThinnyTT launches", () => {
  const childOf = (launcher: Launcher) => launcher.servers[0]!;

  test("launches the main command in the folder of the project, and shows it starting", async () => {
    const { launcher, service } = rig();

    const view = await service.launch(project());

    expect(launcher.servers.map((server) => [server.argv, server.cwd])).toEqual([[["pnpm", "run", "dev"], ROOT]]);
    expect(view.servers).toEqual([]);
    expect(view.launch).toEqual({ label: "pnpm run dev", status: "starting", startedAt: STARTED_AT, exitCode: null, output: [] });
  });

  test("shows it running once a process it started listens from the folder", async () => {
    const { machine, launcher, service } = rig();
    await service.launch(project());
    launcher.hears(childOf(launcher), 3000, ROOT);

    const view = await service.view(project());

    expect(view.launch?.status).toBe("running");
    expect(view.servers).toEqual([{ port: 3000, address: "127.0.0.1", pid: 9077, process: "node", managed: true }]);
    // The parent of each process was read: the daemon had something of its own to tell apart.
    expect(machine.calls.at(-1)).toBe("ps");
  });

  test("stays starting while a server of another origin listens from the same folder", async () => {
    const { machine, launcher, service } = rig();
    await service.launch(project());
    // Started in a terminal: child of the shell, not of the launch.
    machine.listen(500, "node", 3000, ROOT);
    machine.parents.set(500, 1);

    const view = await service.view(project());

    expect(view.launch?.status).toBe("starting");
    expect(view.servers).toEqual([{ port: 3000, address: "127.0.0.1", pid: 500, process: "node", managed: false }]);
    expect(launcher.servers).toHaveLength(1);
  });

  test("a server started elsewhere is shown and never taken for one of ThinnyTT", async () => {
    const { machine, service } = rig();
    machine.listen(500, "node", 3000, ROOT);
    machine.parents.set(500, 1);

    const view = await service.view(project());

    expect(view.servers).toEqual([{ port: 3000, address: "127.0.0.1", pid: 500, process: "node", managed: false }]);
    expect(view.launch).toBeNull();
    expect(view.plan.main?.label).toBe("pnpm run dev");
    await expect(service.stop(project())).rejects.toMatchObject({ code: "not_managed" });
  });

  test("while only helpers of a host application listen from the folder, nothing runs there and a launch stays open", async () => {
    const { machine, service } = rig();
    // A ZCode session at work in the folder: two of its services listen on a port each, children of the editor.
    machine.listen(600, "ZCode Helper", 59302, ROOT);
    machine.listen(601, "ZCode Helper", 59303, join(ROOT, "apps", "web"));
    machine.parents.set(600, 1);
    machine.parents.set(601, 1);

    const view = await service.view(project());

    expect(view.servers).toEqual([]);
    expect(view.helpers).toEqual([{ process: "ZCode Helper", portCount: 2 }]);
    expect(view.launch).toBeNull();
    expect(view.plan.main?.label).toBe("pnpm run dev");
  });

  test("stops what it launched, with what it started, and forgets it", async () => {
    const { launcher, service, sent } = rig();
    await service.launch(project());
    const child = childOf(launcher);
    launcher.hears(child, 3000, ROOT);

    const view = await service.stop(project());

    expect(child.signals).toEqual(["SIGTERM"]);
    // The process that listens for the launch is asked to end with it.
    expect(sent).toEqual([[child.listenPid, "SIGTERM"]]);
    expect(child.alive()).toBe(false);
    expect(view.launch).toBeNull();
    expect(view.servers).toEqual([]);
  });

  test("stops a server that is still starting, before anything of it listens", async () => {
    const { launcher, service } = rig();
    await service.launch(project());

    await service.stop(project());

    expect(childOf(launcher).signals).toEqual(["SIGTERM"]);
    expect(childOf(launcher).alive()).toBe(false);
  });

  test("a server that ignores the request to end is killed once the grace is over", async () => {
    const { launcher, service, sent } = rig();
    await service.launch(project());
    const child = childOf(launcher);
    // It listens, but only the kill ends it.
    child.stubborn = true;
    launcher.hears(child, 3000, ROOT);

    await service.stop(project());

    expect(child.signals).toEqual(["SIGTERM", "SIGKILL"]);
    expect(sent).toEqual([
      [child.listenPid, "SIGTERM"],
      [child.listenPid, "SIGKILL"],
    ]);
    expect(child.alive()).toBe(false);
  });

  test("refuses a second launch while one of its own runs", async () => {
    const { launcher, service } = rig();
    await service.launch(project());
    await expect(service.launch(project())).rejects.toMatchObject({ code: "already_running" });
    expect(launcher.servers).toHaveLength(1);
    // Another project is free to launch its own.
    await service.launch(project("/Users/me/Projects/other", "p2"));
    expect(launcher.servers).toHaveLength(2);
  });

  test("launches a script by its name when the project has no main one, and refuses a name it does not know", async () => {
    const { launcher, service } = rig(BY_NAME);
    await expect(service.launch(project())).rejects.toMatchObject({ code: "no_plan" });
    await expect(service.launch(project(), "rm -rf /")).rejects.toMatchObject({ code: "unknown_script" });
    expect(launcher.servers).toEqual([]);

    const view = await service.launch(project(), "dev:ui");

    expect(childOf(launcher).argv).toEqual(["bun", "run", "dev:ui"]);
    expect(view.launch?.label).toBe("bun run dev:ui");
  });

  test("refuses a word that is not a plain one, whatever the plan says", async () => {
    const { launcher, service } = rig({ main: { script: null, tool: "bun", args: ["run", "x; rm -rf /"], label: "bun run x; rm -rf /" }, others: [] });
    await expect(service.launch(project())).rejects.toMatchObject({ code: "no_plan" });
    expect(launcher.servers).toEqual([]);
  });

  test("keeps the last lines of a server that fails, and forgets one that ends well", async () => {
    const { launcher, service } = rig();
    await service.launch(project());
    const failed = childOf(launcher);
    for (let i = 1; i <= 60; i++) failed.write(`line ${i}`);
    failed.end(1);

    const view = await service.view(project());

    expect(view.launch?.status).toBe("exited");
    expect(view.launch?.exitCode).toBe(1);
    expect(view.launch?.output).toHaveLength(40);
    expect(view.launch?.output[0]).toBe("line 21");
    expect(view.launch?.output[39]).toBe("line 60");

    // A server that ended gives way to the next try, as a page would ask for it.
    await service.launch(project());
    launcher.servers[1]!.write("done");
    launcher.servers[1]!.end(0);
    expect((await service.view(project())).launch).toBeNull();
  });

  test("stops every server it launched when the daemon stops", async () => {
    const { launcher, service } = rig();
    await service.launch(project());
    await service.launch(project("/Users/me/Projects/other", "p2"));

    await service.stopAll();

    expect(launcher.servers.map((server) => server.signals)).toEqual([["SIGTERM"], ["SIGTERM"]]);
    expect(launcher.servers.every((server) => !server.alive())).toBe(true);
  });

  test("says a server that listens on nothing running after a minute, instead of starting forever", async () => {
    const { service, clock } = rig();
    await service.launch(project());
    expect((await service.view(project())).launch?.status).toBe("starting");

    clock.at = new Date(Date.parse(STARTED_AT) + 59_000);
    expect((await service.view(project())).launch?.status).toBe("starting");
    clock.at = new Date(Date.parse(STARTED_AT) + 61_000);
    expect((await service.view(project())).launch?.status).toBe("running");
  });

  test("refuses a launch while a stop is under way, and forgets only the server it stopped", async () => {
    const { launcher, service } = rig();
    await service.launch(project());
    childOf(launcher).stubborn = true;
    const stopping = service.stop(project());

    await expect(service.launch(project())).rejects.toMatchObject({ code: "already_running" });
    await stopping;
    expect(childOf(launcher).signals).toEqual(["SIGTERM", "SIGKILL"]);

    const next = await service.launch(project());
    expect(next.launch?.status).toBe("starting");
    await service.stopAll();
    expect(launcher.servers[1]!.signals).toEqual(["SIGTERM"]);
  });

  test("kills a process of the launch still there once the launch ended", async () => {
    let reads = 0;
    const { machine, launcher, service, sent } = rig(DEV, {
      readParents: () => {
        reads += 1;
        // The second read is the one before the last kill: the tool ended, but the server it
        // started is still there, still hanging from it in the eyes of `ps`.
        if (reads === 2 && launcher.servers[0]) machine.parents.set(launcher.servers[0].listenPid, launcher.servers[0].pid);
        return machine.readParents();
      },
    });
    await service.launch(project());
    const child = childOf(launcher);
    launcher.hears(child, 3000, ROOT);

    await service.stop(project());

    expect(child.signals).toEqual(["SIGTERM"]);
    expect(sent).toEqual([
      [child.listenPid, "SIGTERM"],
      [child.listenPid, "SIGKILL"],
    ]);
  });

  test("a reader of the machine that hangs is killed, and the ports are said unreadable", async () => {
    const kills: string[] = [];
    const hung = {
      exited: new Promise<number>(() => undefined),
      exitCode: null,
      kill: (sig: string) => {
        kills.push(sig);
      },
    } as unknown as ReturnType<typeof Bun.spawn>;

    await expect(outputOf(hung, "lsof", 20)).rejects.toMatchObject({ code: "unreadable" });
    expect(kills).toEqual(["SIGKILL"]);
  });

  test("never kills a process whose pid was taken back by another: the last kill reads the parentage again", async () => {
    let reads = 0;
    const { machine, launcher, service, sent } = rig(DEV, {
      readParents: () => {
        reads += 1;
        // The second read is the one before the last kill: the listener is gone, and another
        // process, child of another parent, holds its pid now.
        if (reads === 2 && launcher.servers[0]) machine.parents.set(launcher.servers[0].listenPid, 4242);
        return machine.readParents();
      },
    });
    await service.launch(project());
    const child = childOf(launcher);
    launcher.hears(child, 3000, ROOT);

    await service.stop(project());

    expect(sent).toEqual([[child.listenPid, "SIGTERM"]]);
  });

  test("gives Docker Compose the time to stop its containers before a kill", async () => {
    const { launcher, service } = rig(COMPOSE);
    await service.launch(project());
    childOf(launcher).stubborn = true;

    const before = Date.now();
    await service.stop(project());

    expect(childOf(launcher).signals).toEqual(["SIGTERM", "SIGKILL"]);
    // The grace of a plain server is 20 ms here: Compose had 60 ms.
    expect(Date.now() - before).toBeGreaterThanOrEqual(55);
  });

  test("keeps a line of output short", async () => {
    const { launcher, service } = rig();
    await service.launch(project());
    childOf(launcher).write("x".repeat(3_000_000));

    const view = await service.view(project());

    expect(view.launch?.output).toHaveLength(1);
    expect(view.launch?.output[0]).toHaveLength(4096);
  });

  test("reads what a server writes line by line, on a line feed or a carriage return, and bounds a line with no end", async () => {
    const lines: string[] = [];
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("12%\r25%\r100%\nready\n"));
        controller.enqueue(new TextEncoder().encode("y".repeat(10_000)));
        controller.close();
      },
    });

    await readServerOutput(stream, (line) => lines.push(line));

    expect(lines).toEqual(["12%", "25%", "100%", "ready", "y".repeat(4096)]);
  });

  test("gives a server the environment of the daemon without anything ThinnyTT keeps in it", async () => {
    const machine = new Machine();
    const launcher = new Launcher(machine);
    const previous = { key: process.env.THINNY_ASSISTANT_KEY, token: process.env.THINNY_TOKEN };
    process.env.THINNY_ASSISTANT_KEY = "a-key-of-the-assistant";
    process.env.THINNY_TOKEN = "a-token-of-the-api";
    try {
      const service = new ProjectServers({
        readListing: machine.readListing,
        readParents: machine.readParents,
        spawnServer: launcher.spawnServer,
        launchPlan: () => DEV,
      });
      await service.launch(project());

      const env = launcher.envs[0]!;
      expect(env.THINNY_ASSISTANT_KEY).toBeUndefined();
      expect(env.THINNY_TOKEN).toBeUndefined();
      // The rest of the environment is passed as it is.
      expect(env.PATH ?? "").toEqual(process.env.PATH ?? "");
    } finally {
      for (const [name, value] of Object.entries({ THINNY_ASSISTANT_KEY: previous.key, THINNY_TOKEN: previous.token })) {
        if (typeof value === "string") process.env[name] = value;
        else delete process.env[name];
      }
    }
  });

  test("says the ports could not be read, instead of showing nothing running", async () => {
    const { service } = rig(DEV, {
      readListing: () => {
        throw new Error("lsof: status error on /Volumes/Data");
      },
    });

    await expect(service.view(project())).rejects.toThrow("status error");
  });

  test("ends the server of a project that goes away, and asks for nothing when it has none", async () => {
    const { launcher, service } = rig();
    await service.launch(project());

    await service.release("p2");
    expect(childOf(launcher).alive()).toBe(true);
    await service.release("p1");

    expect(childOf(launcher).signals).toEqual(["SIGTERM"]);
    expect((await service.view(project())).launch).toBeNull();
  });
});

describe("a real server", () => {
  const hasLsof = existsSync("/usr/sbin/lsof") || existsSync("/usr/bin/lsof");

  /** Reads the service again until `ready` is true. */
  async function until(service: ProjectServers, record: ProjectRecord, ready: (view: ProjectServersView) => boolean): Promise<ProjectServersView> {
    let view = await service.view(record);
    for (let i = 0; i < 100 && !ready(view); i++) {
      await Bun.sleep(100);
      view = await service.view(record);
    }
    return view;
  }

  test("is launched from the folder of its project, found on its port, and stopped with what it started", async () => {
    if (!hasLsof) return;
    const dir = mkdtempSync(join(tmpdir(), "thinny-real-server-"));
    try {
      mkdirSync(join(dir, "web"));
      writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "demo", scripts: { dev: "bun run web/serve.js" } }));
      writeFileSync(join(dir, "bun.lock"), "");
      writeFileSync(join(dir, "web", "serve.js"), 'Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("ok") });\nconsole.log("serving");\n');
      const service = new ProjectServers({ graceMs: 2000 });
      const record = project(dir);

      const first = await service.launch(record);
      expect(first.launch?.label).toBe("bun run dev");

      const running = await until(service, record, (view) => view.launch?.status === "running");
      const port = running.servers.find((server) => server.managed)?.port ?? 0;
      expect(port).toBeGreaterThan(0);
      expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe("ok");
      expect(running.launch?.output).toContain("serving");

      const stopped = await service.stop(record);
      expect(stopped.launch).toBeNull();
      const after = await until(service, record, (view) => view.servers.length === 0);
      expect(after.servers).toEqual([]);
      let refused = false;
      try {
        await fetch(`http://127.0.0.1:${port}/`);
      } catch {
        refused = true;
      }
      expect(refused).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  test("says so in plain lines when the tool that should run it is not installed", async () => {
    if (!hasLsof) return;
    const dir = mkdtempSync(join(tmpdir(), "thinny-no-runner-"));
    try {
      writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));
      writeFileSync(join(dir, "bun.lock"), "");
      // A PATH without any tool in it: `bun` is then as missing as it would be on a machine without it.
      const service = new ProjectServers({ env: { PATH: "/nonexistent" } });
      const record = project(dir);

      const first = await service.launch(record);
      expect(first.launch?.status).toBe("exited");

      const failed = await until(service, record, (view) => view.launch?.status === "exited");
      expect(failed.launch?.exitCode).toBe(127);
      expect(failed.launch?.output.join("\n")).toContain("bun run dev");
      expect(failed.servers).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
