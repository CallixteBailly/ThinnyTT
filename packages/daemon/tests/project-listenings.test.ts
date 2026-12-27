import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProjectListenings, ProjectRecord } from "@thinnytt/shared";
import { ProjectFoundAddresses } from "../src/project-found-addresses";
import { listeningPids, ProjectServers, ProjectServerError } from "../src/project-servers";
import { Launcher, Machine } from "./support/fakeMachine";
import { startQuietServer, type QuietServer } from "./support/quietServer";

/** A project of a test: a name, a folder, and nothing else said of it. */
const projectAt = (id: string, path: string): ProjectRecord => ({
  id,
  name: id,
  path,
  defaultAgent: "thinny",
  gitBranch: null,
  instructions: "",
  createdAt: "2026-12-27T04:00:00.000Z",
  updatedAt: "2026-12-27T04:00:00.000Z",
});

/** A machine where a node server and a helper of an editor listen from the folder of the web project, and another server elsewhere. */
const machineOfTheNight = (): Machine => {
  const machine = new Machine();
  machine.listen(11, "node", 3000, "/sites/web");
  machine.listen(13, "node", 5173, "/somewhere/else");
  // A helper of the editor at work in the folder: said apart on a page, and never a server of the project.
  machine.listen(14, "ZCode Helper", 59302, "/sites/web");
  return machine;
};

const serviceOn = (machine: Machine): ProjectServers =>
  new ProjectServers({ readListing: machine.readListing, readParents: machine.readParents, realPath: (folder) => folder });

describe("the processes of a listing of lsof", () => {
  test("are read in the order they are written, without doubles, and nothing else is taken for one", () => {
    const output = ["p11", "cnode", "f7", "n127.0.0.1:3000", "p13", "cnode", "f7", "n*:5173", "p11", "fcwd", "n/sites/web", "px", "p", "c12"].join("\n");
    expect(listeningPids(output)).toEqual([11, 13]);
    expect(listeningPids("")).toEqual([]);
  });
});

describe("what listens from the folder of each project, read in one round", () => {
  test("gives each project its servers and only its own, with one reading of the machine", async () => {
    const machine = machineOfTheNight();
    const web = projectAt("web", "/sites/web");
    const other = projectAt("other", "/sites/other");

    const listenings = await serviceOn(machine).listenings([web, other]);

    expect(listenings).toEqual({
      servers: {
        web: [{ port: 3000, address: "127.0.0.1", pid: 11, process: "node", managed: false }],
        other: [],
      },
    } satisfies ProjectListenings);
    expect(machine.calls).toEqual(["lsof"]);
  });

  test("a project read twice is answered once, and a folder below the folder of another takes its servers first", async () => {
    const machine = new Machine();
    machine.listen(21, "vite", 5173, "/sites/monorepo/app");
    const outer = projectAt("monorepo", "/sites/monorepo");
    const inner = projectAt("app", "/sites/monorepo/app");

    const { servers } = await serviceOn(machine).listenings([outer, inner, inner]);

    expect(Object.keys(servers)).toEqual(["monorepo", "app"]);
    expect(servers.monorepo).toEqual([{ port: 5173, address: "127.0.0.1", pid: 21, process: "vite", managed: false }]);
    expect(servers.app).toEqual(servers.monorepo);
  });

  test("is shared by every reader of the same moment, and read again at the next one", async () => {
    const machine = machineOfTheNight();
    let readings = 0;
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const service = new ProjectServers({
      readListing: () => {
        readings += 1;
        return gate.then(() => machine.readListing());
      },
      realPath: (folder) => folder,
    });

    const web = projectAt("web", "/sites/web");
    const first = service.listenings([web]);
    const second = service.listenings([web]);
    release();
    const answers = await Promise.all([first, second]);
    expect(readings).toBe(1);
    expect(answers[0]).toEqual(answers[1]);

    await service.listenings([web]);
    expect(readings).toBe(2);
  });

  test("a reading that fails is said to every reader of the moment, and is not kept for the next one", async () => {
    let readings = 0;
    const service = new ProjectServers({
      readListing: () => {
        readings += 1;
        if (readings === 1) throw new ProjectServerError("unreadable", "The listening ports could not be read: lsof did not answer.");
        return "";
      },
      realPath: (folder) => folder,
    });
    const web = projectAt("web", "/sites/web");

    const outcomes = await Promise.allSettled([service.listenings([web]), service.listenings([web])]);
    expect(outcomes.map((outcome) => outcome.status)).toEqual(["rejected", "rejected"]);
    expect((outcomes[0] as PromiseRejectedResult).reason).toBeInstanceOf(ProjectServerError);

    expect(await service.listenings([web])).toEqual({ servers: { web: [] } });
    expect(readings).toBe(2);
  });

  // The two readings exist only on the Mac, where `lsof` tells who listens and where each process works.
  test.skipIf(process.platform !== "darwin")("finds, by a real reading, a server that listens from the folder of a project, and nothing in another", async () => {
    const folder = mkdtempSync(join(tmpdir(), "thinny-listening-"));
    const child = Bun.spawn(
      [
        "bun",
        "-e",
        "const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('ok') }); console.log(server.port); await new Promise(() => {});",
      ],
      { cwd: folder, stdin: "ignore", stdout: "pipe", stderr: "pipe" },
    );
    try {
      // The port it was given comes first on its output; the process then serves until it is ended.
      const reader = child.stdout.getReader();
      const decoder = new TextDecoder();
      let said = "";
      while (!said.includes("\n")) {
        const { value, done } = await reader.read();
        if (done) throw new Error("the server of the test ended before saying its port: " + (await new Response(child.stderr).text()));
        said += decoder.decode(value);
      }
      const port = Number(said.split("\n")[0]);
      expect(Number.isInteger(port)).toBe(true);

      const { servers } = await new ProjectServers().listenings([projectAt("child", folder), projectAt("nowhere", join(folder, "nowhere"))]);

      expect(servers.nowhere).toEqual([]);
      expect(servers.child).toHaveLength(1);
      expect(servers.child[0]).toMatchObject({ port, pid: child.pid, address: "127.0.0.1", managed: false });
      expect(servers.child[0]!.process.length).toBeGreaterThan(0);
    } finally {
      child.kill();
      await child.exited;
      rmSync(folder, { recursive: true, force: true });
    }
  }, 20_000);
});

describe("the route of what listens from the folder of every project", () => {
  let server: QuietServer | null = null;
  let machine: Machine;
  beforeEach(() => {
    machine = machineOfTheNight();
  });
  afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test("answers the servers of each project by its id, in one reading of the machine", async () => {
    server = await startQuietServer({
      projectServers: new ProjectServers({
        readListing: machine.readListing,
        readParents: machine.readParents,
        spawnServer: new Launcher(machine).spawnServer,
        graceMs: 20,
        realPath: (folder) => folder,
      }),
    });
    const web = server.project("web");
    const other = server.project("other");
    // The machine of the test says its servers where the projects really are: in the folders the daemon made for them.
    machine.listen(11, "node", 3000, web.path);
    machine.listen(14, "ZCode Helper", 59302, other.path);

    const answer = await server.call("GET", "/api/projects/servers");

    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({
      listenings: {
        servers: {
          [web.record.id]: [{ port: 3000, address: "127.0.0.1", pid: 11, process: "node", managed: false }],
          [other.record.id]: [],
        },
        found: {},
      },
    } satisfies { listenings: ProjectListenings });
    expect(machine.calls).toEqual(["lsof"]);
  });

  test("says beside them the addresses the folders declare, by id of the project, and a project that declares none is not there", async () => {
    server = await startQuietServer({
      projectServers: new ProjectServers({ readListing: machine.readListing, readParents: machine.readParents, realPath: (folder) => folder }),
      projectFound: new ProjectFoundAddresses({ answers: async () => null }),
    });
    const web = server.project("web");
    const other = server.project("other");
    writeFileSync(join(web.path, ".env.production"), "PRODUCTION_URL=https://www.acme.dev\n");

    const answer = await server.call("GET", "/api/projects/servers");

    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({
      listenings: {
        servers: { [web.record.id]: [], [other.record.id]: [] },
        found: { [web.record.id]: [{ url: "https://www.acme.dev", label: "production", source: ".env.production" }] },
      },
    } satisfies { listenings: ProjectListenings });
  });

  test("says the ports could not be read, and not that nothing runs", async () => {
    server = await startQuietServer({
      projectServers: new ProjectServers({
        readListing: () => {
          throw new ProjectServerError("unreadable", "The listening ports could not be read: lsof did not answer.");
        },
        realPath: (folder) => folder,
      }),
    });
    server.project("web");

    const answer = await server.call("GET", "/api/projects/servers");

    expect(answer.status).toBe(503);
    expect(await answer.json()).toEqual({ error: "The listening ports could not be read: lsof did not answer.", code: "unreadable" });
  });
});
