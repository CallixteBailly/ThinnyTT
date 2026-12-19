import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProjectBranches, ProjectChangelog, ProjectRecord } from "@thinnytt/shared";
import { startQuietServer, type QuietServer } from "./support/quietServer";

async function git(cwd: string, ...args: string[]): Promise<void> {
  const proc = Bun.spawn(
    ["git", "-c", "user.name=Thinny Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args],
    { cwd, stdout: "pipe", stderr: "pipe" },
  );
  await proc.exited;
}

describe("the branches of a project, read and written through the routes", () => {
  let server: QuietServer | null = null;
  const origins: string[] = [];
  afterEach(async () => {
    await server?.stop();
    server = null;
    for (const origin of origins.splice(0)) rmSync(origin, { recursive: true, force: true });
  });

  /** A project on a repository of two branches, made for the test. */
  async function onRepo(): Promise<{ record: ProjectRecord; path: string }> {
    server = await startQuietServer();
    const made = server.project("delta");
    await git(made.path, "init", "--initial-branch=main", made.path);
    writeFileSync(join(made.path, "a.txt"), "a\n");
    await git(made.path, "add", "-A");
    await git(made.path, "commit", "-m", "feat: first");
    await git(made.path, "switch", "-c", "feat/two");
    writeFileSync(join(made.path, "b.txt"), "b\n");
    await git(made.path, "add", "-A");
    await git(made.path, "commit", "-m", "fix: second");
    return made;
  }

  const id = (): string => {
    const found = server!.db.listProjects()[0];
    if (!found) throw new Error("no project");
    return found.id;
  };
  const read = async (res: Response) => (await res.json()) as { branches?: ProjectBranches; error?: string };

  test("reads the branches, creates one, switches, and deletes the one that is merged", async () => {
    const { record } = await onRepo();
    const first = await read(await server!.call("GET", `/api/projects/${record.id}/branches`));
    expect(first.branches?.current).toBe("feat/two");
    expect(first.branches?.canSwitch).toEqual({ ok: true, busySessions: 0, busy: [] });
    expect(first.branches).toMatchObject({ toShip: 1, behind: 0, readError: null });

    const created = await read(await server!.call("POST", `/api/projects/${record.id}/branches`, { name: "feat/three", from: "main" }));
    expect(created.branches?.current).toBe("feat/three");
    expect((await read(await server!.call("POST", `/api/projects/${record.id}/branches`, { name: "-bad" }))).error).toBeTruthy();

    const switched = await read(await server!.call("POST", `/api/projects/${record.id}/branches/switch`, { name: "feat/two" }));
    expect(switched.branches?.current).toBe("feat/two");

    const removed = await read(await server!.call("DELETE", `/api/projects/${record.id}/branches/feat%2Fthree`));
    expect(removed.branches?.local.map((branch) => branch.name).sort()).toEqual(["feat/two", "main"]);

    expect((await server!.call("DELETE", `/api/projects/${record.id}/branches/feat%2Ftwo`)).status).toBe(409);
    expect((await server!.call("DELETE", `/api/projects/${record.id}/branches/main`)).status).toBe(409);
    expect(id()).toBe(record.id);
  });

  test("refuses to switch while a session of the folder is at work, and allows it once ended", async () => {
    const { record, path } = await onRepo();
    const { session } = await server!.orchestrator.createSession({ projectId: record.id, cwd: path, agentType: "claude", title: "busy" });
    server!.db.updateSession(session.id, { status: "running" });
    const refused = await server!.call("POST", `/api/projects/${record.id}/branches/switch`, { name: "main" });
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: string }).error).toContain("at work");
    // The read names the sessions that keep the folder busy.
    const whileBusy = await read(await server!.call("GET", `/api/projects/${record.id}/branches`));
    expect(whileBusy.branches?.canSwitch).toEqual({ ok: false, busySessions: 1, busy: ["busy"] });

    server!.db.updateSession(session.id, { status: "completed" });
    const allowed = await read(await server!.call("POST", `/api/projects/${record.id}/branches/switch`, { name: "main" }));
    expect(allowed.branches?.current).toBe("main");
  });

  test("fixes the reference of production by hand, and returns to the automatic one", async () => {
    const { record } = await onRepo();
    const fixed = (await (await server!.call("PATCH", `/api/projects/${record.id}`, { productionBranch: "feat/two" })).json()) as { project: ProjectRecord };
    expect(fixed.project.productionBranch).toBe("feat/two");
    expect((await read(await server!.call("GET", `/api/projects/${record.id}/branches`))).branches?.production).toMatchObject({ ref: "feat/two", source: "setting", explicit: true });

    expect((await server!.call("PATCH", `/api/projects/${record.id}`, { productionBranch: "a..b" })).status).toBe(400);
    // A value that is neither a name nor null is refused: it never clears the reference.
    expect((await server!.call("PATCH", `/api/projects/${record.id}`, { productionBranch: 42 })).status).toBe(400);
    expect((await server!.call("PATCH", `/api/projects/no-such-project`, { productionBranch: "main" })).status).toBe(404);

    const back = (await (await server!.call("PATCH", `/api/projects/${record.id}`, { productionBranch: null })).json()) as { project: ProjectRecord };
    expect(back.project.productionBranch).toBeNull();
    expect((await read(await server!.call("GET", `/api/projects/${record.id}/branches`))).branches?.production.source).toBe("main");
  });

  test("answers the changelog with its production", async () => {
    const { record } = await onRepo();
    const { changelog } = (await (await server!.call("GET", `/api/projects/${record.id}/changelog`)).json()) as { changelog: ProjectChangelog };
    expect(changelog.isRepo).toBe(true);
    expect(changelog.production?.ref).toBe("main");
    expect(changelog.toShip).toBe(1);
    expect(changelog.commits.map((entry) => entry.subject)).toEqual(["second", "first"]);
    expect((await server!.call("GET", "/api/projects/no-such-project/changelog")).status).toBe(404);
  });

  test("pushes to the bare remote of the test, and fetches from it", async () => {
    const { record, path } = await onRepo();
    const origin = mkdtempSync(join(tmpdir(), "thinny-origin-"));
    origins.push(origin);
    await git(path, "init", "--bare", "--initial-branch=main", origin);
    await git(path, "remote", "add", "origin", origin);
    const pushed = await read(await server!.call("POST", `/api/projects/${record.id}/branches/push`, { name: "feat/two" }));
    expect(pushed.branches?.local.find((branch) => branch.name === "feat/two")).toMatchObject({ upstream: "origin/feat/two", ahead: 0 });
    expect((await read(await server!.call("POST", `/api/projects/${record.id}/branches/fetch`))).branches?.isRepo).toBe(true);
  });

  test("says git's own words when git refuses", async () => {
    const { record } = await onRepo();
    const absent = await server!.call("POST", `/api/projects/${record.id}/branches/push`, { name: "no-such-branch" });
    expect(absent.status).toBe(502);
    expect(((await absent.json()) as { error: string }).error.length).toBeGreaterThan(0);
  });

  test("follows a branch of the remote, creates its local twin, and protects the branch whose remote is the reference", async () => {
    const { record, path } = await onRepo();
    const origin = mkdtempSync(join(tmpdir(), "thinny-origin-"));
    origins.push(origin);
    await git(path, "init", "--bare", "--initial-branch=main", origin);
    await git(path, "remote", "add", "origin", origin);
    await git(path, "push", "-q", "origin", "main", "feat/two");
    await git(path, "switch", "-q", "main");
    await git(path, "branch", "-D", "feat/two");

    // A local branch named like one of the remote could never be shown: the lists keep `origin/` for the remote.
    expect((await server!.call("POST", `/api/projects/${record.id}/branches`, { name: "origin/main" })).status).toBe(400);
    expect((await server!.call("POST", `/api/projects/${record.id}/branches/switch`, { name: "origin/HEAD" })).status).toBe(400);

    // A branch of the remote is followed: its local twin appears, and the folder is on it.
    const tracked = await read(await server!.call("POST", `/api/projects/${record.id}/branches/switch`, { name: "origin/feat/two" }));
    expect(tracked.branches?.current).toBe("feat/two");
    expect(tracked.branches?.local.map((branch) => branch.name).sort()).toEqual(["feat/two", "main"]);

    // The local branch whose remote is the reference of production is protected, like the current one.
    expect((await server!.call("PATCH", `/api/projects/${record.id}`, { productionBranch: "origin/feat/two" })).status).toBe(200);
    await server!.call("POST", `/api/projects/${record.id}/branches/switch`, { name: "main" });
    const kept = await server!.call("DELETE", `/api/projects/${record.id}/branches/feat%2Ftwo`);
    expect(kept.status).toBe(409);
    expect(((await kept.json()) as { error: string }).error).toBe("This branch is protected");
  });
});
