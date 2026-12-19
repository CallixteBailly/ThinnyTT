import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProjectServersView } from "@thinnytt/shared";
import { ProjectServerError, ProjectServers } from "../src/project-servers";
import { Launcher, Machine } from "./support/fakeMachine";
import { startQuietServer, type QuietServer } from "./support/quietServer";

/** A daemon whose machine and launches are those of a test: nothing real is heard or started. */
const openDaemon = (machine: Machine, launcher: Launcher) =>
  startQuietServer({
    projectServers: new ProjectServers({
      readListing: machine.readListing,
      readParents: machine.readParents,
      spawnServer: launcher.spawnServer,
      graceMs: 20,
      realPath: (folder) => folder,
      signal: launcher.signal,
    }),
  });

const viewOf = async (server: QuietServer, id: string) =>
  (await (await server.call("GET", `/api/projects/${id}/servers`)).json()) as { view: ProjectServersView };

describe("the routes of the local servers of a project", () => {
  let server: QuietServer | null = null;
  let machine: Machine;
  let launcher: Launcher;
  beforeEach(() => {
    machine = new Machine();
    launcher = new Launcher(machine);
  });
  afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test("answers what listens from the folder of a project, and what ThinnyTT could launch there", async () => {
    server = await openDaemon(machine, launcher);
    const { record, path } = server.project("web");
    writeFileSync(join(path, "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));
    machine.listen(11, "node", 3000, path);
    machine.listen(13, "node", 5173, "/somewhere/else");
    // A helper of the editor at work in the folder: said apart, never a server of the project.
    machine.listen(14, "ZCode Helper", 59302, path);

    const answer = await server.call("GET", `/api/projects/${record.id}/servers`);

    expect(answer.status).toBe(200);
    expect((await answer.json()).view).toEqual({
      servers: [{ port: 3000, address: "127.0.0.1", pid: 11, process: "node", managed: false }],
      helpers: [{ process: "ZCode Helper", portCount: 1 }],
      plan: { main: { script: "dev", tool: "npm", args: ["run", "dev"], label: "npm run dev" }, others: [] },
      launch: null,
    });
    expect((await server.call("GET", "/api/projects/no-such-project/servers")).status).toBe(404);
  });

  test("launches the command, shows the server once it listens, and stops it", async () => {
    server = await openDaemon(machine, launcher);
    const { record, path } = server.project("web");
    writeFileSync(join(path, "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));

    const launched = await server.call("POST", `/api/projects/${record.id}/servers`);

    expect(launched.status).toBe(200);
    expect(launcher.servers.map((launchedServer) => [launchedServer.argv, launchedServer.cwd])).toEqual([[["npm", "run", "dev"], path]]);
    expect((await launched.json()).view.launch).toMatchObject({ status: "starting", label: "npm run dev" });

    launcher.hears(launcher.servers[0]!, 5173, path);
    const running = (await viewOf(server, record.id)).view;
    expect(running.launch?.status).toBe("running");
    expect(running.servers).toEqual([{ port: 5173, address: "127.0.0.1", pid: 9077, process: "node", managed: true }]);

    const stopped = await server.call("DELETE", `/api/projects/${record.id}/servers`);
    expect(stopped.status).toBe(200);
    expect(launcher.servers[0]?.signals).toEqual(["SIGTERM"]);
    expect((await stopped.json()).view.launch).toBeNull();
  });

  test("launches a script chosen by its name, when the project has no main one", async () => {
    server = await openDaemon(machine, launcher);
    const { record, path } = server.project("monorepo");
    writeFileSync(join(path, "package.json"), JSON.stringify({ scripts: { build: "tsc", "dev:ui": "vite" } }));
    writeFileSync(join(path, "bun.lock"), "");

    const launched = await server.call("POST", `/api/projects/${record.id}/servers`, { script: "dev:ui" });

    expect(launched.status).toBe(200);
    expect(launcher.servers[0]?.argv).toEqual(["bun", "run", "dev:ui"]);
  });

  test("says why it refuses: nothing to launch, an unknown name, a server already launched, nothing of its own to stop", async () => {
    server = await openDaemon(machine, launcher);
    const bare = server.project("bare");
    const web = server.project("web");
    writeFileSync(join(web.path, "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));

    const noPlan = await server.call("POST", `/api/projects/${bare.record.id}/servers`);
    expect(noPlan.status).toBe(409);
    expect((await noPlan.json()).code).toBe("no_plan");

    const unknown = await server.call("POST", `/api/projects/${web.record.id}/servers`, { script: "nope" });
    expect(unknown.status).toBe(400);
    expect((await unknown.json()).code).toBe("unknown_script");

    const nothing = await server.call("DELETE", `/api/projects/${web.record.id}/servers`);
    expect(nothing.status).toBe(409);
    expect((await nothing.json()).code).toBe("not_managed");

    expect((await server.call("POST", `/api/projects/${web.record.id}/servers`)).status).toBe(200);
    const again = await server.call("POST", `/api/projects/${web.record.id}/servers`);
    expect(again.status).toBe(409);
    expect((await again.json()).code).toBe("already_running");
    expect(launcher.servers).toHaveLength(1);
  });

  test("says the ports could not be read, and not that nothing runs", async () => {
    server = await startQuietServer({
      projectServers: new ProjectServers({
        readListing: () => {
          throw new ProjectServerError("unreadable", "The listening ports could not be read: lsof did not answer.");
        },
        readParents: machine.readParents,
        spawnServer: launcher.spawnServer,
        realPath: (folder) => folder,
      }),
    });
    const { record } = server.project("web");

    const answer = await server.call("GET", `/api/projects/${record.id}/servers`);

    expect(answer.status).toBe(503);
    expect(((await answer.json()) as { code: string; error: string }).code).toBe("unreadable");
  });

  test("stops the server of a project that is deleted", async () => {
    server = await openDaemon(machine, launcher);
    const { record, path } = server.project("web");
    writeFileSync(join(path, "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));
    expect((await server.call("POST", `/api/projects/${record.id}/servers`)).status).toBe(200);

    expect((await server.call("DELETE", `/api/projects/${record.id}`)).status).toBe(200);

    expect(launcher.servers[0]?.signals).toEqual(["SIGTERM"]);
  });

  test("stops the servers it launched when the daemon stops", async () => {
    server = await openDaemon(machine, launcher);
    const { record, path } = server.project("web");
    writeFileSync(join(path, "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));
    expect((await server.call("POST", `/api/projects/${record.id}/servers`)).status).toBe(200);

    await server.stop();
    server = null;

    expect(launcher.servers[0]?.signals).toEqual(["SIGTERM"]);
  });
});
