import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProjectRecord } from "@thinnytt/shared";
import { PROJECT_LINKS_MAX } from "@thinnytt/shared";
import { ThinnyDatabase } from "../src/db";
import { startQuietServer, type QuietServer } from "./support/quietServer";

describe("the addresses kept on a project", () => {
  const dirs: string[] = [];
  afterEach(() => {
    while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
  });
  const tempDb = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "thinny-project-links-"));
    dirs.push(dir);
    return join(dir, "thinny.sqlite");
  };
  const alpha = { name: "alpha", path: "/tmp/projects/alpha", defaultAgent: "claude" as const, gitBranch: null };

  test("are kept as a whole, read the same three ways, and a project without any reads as it read before", () => {
    const db = new ThinnyDatabase(":memory:");
    const id = db.upsertProject(alpha).id;
    expect("links" in db.getProject(id)!).toBe(false);

    const links = [
      { id: "a", label: "Production", url: "https://app.example.com" },
      { id: "b", label: "Staging", url: "http://localhost:3000" },
    ];
    expect(db.setProjectLinks(id, links)?.links).toEqual(links);
    expect(db.getProject(id)!.links).toEqual(links);
    expect(db.listProjects().find((project) => project.id === id)!.links).toEqual(links);
    expect(db.getProjectByPath(alpha.path)!.links).toEqual(links);

    // Emptied, the addresses leave the record: it reads as it read before any was kept.
    expect("links" in db.setProjectLinks(id, [])!).toBe(false);
    expect("links" in db.getProject(id)!).toBe(false);
    expect(db.setProjectLinks("no-such-project", links)).toBeNull();
    db.close();
  });

  test("a base opened before the addresses existed receives the column, keeps its rows, and can be reopened", () => {
    const file = tempDb();
    // The schema of before: a project without its addresses.
    const old = new Database(file);
    old.prepare(
      "CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE, default_agent TEXT NOT NULL, git_branch TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
    ).run();
    old.prepare("INSERT INTO projects (id, name, path, default_agent, git_branch, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      "p-old",
      "Old project",
      "/tmp/projects/old",
      "claude",
      null,
      "2026-12-01T10:00:00.000Z",
      "2026-12-01T10:00:00.000Z",
    );
    old.close();

    const db = new ThinnyDatabase(file);
    expect("links" in db.getProject("p-old")!).toBe(false);
    const links = [{ id: "a", label: "Production", url: "https://old.example.com" }];
    expect(db.setProjectLinks("p-old", links)!.links).toEqual(links);
    db.close();

    const again = new ThinnyDatabase(file);
    expect(again.getProject("p-old")!.links).toEqual(links);
    again.close();
  });

  test("what the column holds that is not a list of addresses reads as no address", () => {
    const file = tempDb();
    const db = new ThinnyDatabase(file);
    const id = db.upsertProject(alpha).id;
    db.close();
    for (const text of ["{not json", "{}", "7", '[{"id":"a","label":"Broke","url":"javascript:alert(1)"}]']) {
      const raw = new Database(file);
      raw.prepare("UPDATE projects SET links_json = ? WHERE id = ?").run(text, id);
      raw.close();
      const reopened = new ThinnyDatabase(file);
      expect(reopened.getProject(id)!.links).toBeUndefined();
      reopened.close();
    }
  });
});

describe("the addresses an owner sets on a project", () => {
  let server: QuietServer | null = null;
  afterEach(async () => {
    await server?.stop();
    server = null;
  });
  /** The project as it stands in the base. */
  const stored = (id: string): ProjectRecord => server!.db.getProject(id)!;
  const patchLinks = (id: string, links: unknown) => server!.call("PATCH", `/api/projects/${id}`, { links });

  test("are kept as sent, with the ids given and an id for each one without, and an empty list empties them", async () => {
    server = await startQuietServer();
    const { record } = server.project("alpha");

    const saved = await patchLinks(record.id, [{ id: "kept", label: "  Production ", url: " https://app.example.com " }]);
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as { project: ProjectRecord }).project.links).toEqual([{ id: "kept", label: "Production", url: "https://app.example.com" }]);
    expect(stored(record.id).links).toEqual([{ id: "kept", label: "Production", url: "https://app.example.com" }]);

    // An address sent without an id is given one, which the next change keeps.
    const added = ((await (await patchLinks(record.id, [{ id: "kept", label: "Production", url: "https://app.example.com" }, { label: "Staging", url: "https://staging.example.com" }])).json()) as {
      project: ProjectRecord;
    }).project;
    expect(added.links).toHaveLength(2);
    expect(added.links![0]!.id).toBe("kept");
    expect(added.links![1]!.id).toMatch(/^[0-9a-f-]{36}$/);
    const again = ((await (await patchLinks(record.id, added.links)).json()) as { project: ProjectRecord }).project;
    expect(again.links).toEqual(added.links);
    // Another field of the project leaves its addresses alone.
    expect((await server.call("PATCH", `/api/projects/${record.id}`, { instructions: "Lance les tests." })).status).toBe(200);
    expect(stored(record.id).links).toEqual(added.links);

    expect((await patchLinks(record.id, [])).status).toBe(200);
    expect("links" in stored(record.id)).toBe(false);
    const list = (await (await server.call("GET", "/api/projects")).json()) as ProjectRecord[] | { projects: ProjectRecord[] };
    expect(JSON.stringify(Array.isArray(list) ? list : list.projects)).not.toContain("staging.example.com");
  });

  test("are refused whole when one is wrong, said in plain words, and nothing is written", async () => {
    server = await startQuietServer();
    const { record } = server.project("alpha");
    const kept = [{ id: "a", label: "Production", url: "https://app.example.com" }];
    expect((await patchLinks(record.id, kept)).status).toBe(200);
    const good = { label: "Production", url: "https://app.example.com" };

    const refusals: Array<[unknown, string]> = [
      ["https://app.example.com", "links must be a list of addresses"],
      [{ label: "Production", url: "https://app.example.com" }, "links must be a list of addresses"],
      [[good, 7], "links must be a list of addresses"],
      [Array.from({ length: PROJECT_LINKS_MAX + 1 }, (_, index) => ({ label: `L${index}`, url: `https://a${index}.example.com` })), `a project keeps at most ${PROJECT_LINKS_MAX} addresses`],
      [[good, { url: "https://b.example.com" }], "the label of address 2 is missing or too long"],
      [[good, { label: "  ", url: "https://b.example.com" }], "the label of address 2 is missing or too long"],
      [[good, { label: "B", url: "b.example.com" }], "address 2 is not a web address (http or https)"],
      [[good, { label: "B", url: "javascript:alert(1)" }], "address 2 is not a web address (http or https)"],
      [[good, { label: "B", url: "file:///etc/hosts" }], "address 2 is not a web address (http or https)"],
      [[{ label: "B", url: "https://app.example.com/?password=hunter2hunter2hunter2" }], "address 1 gives away a key"],
      [[{ label: "B", url: "https://app.example.com/?token=sk-abcdefghijklmnopqrstuvwxyz0123456789" }], "address 1 gives away a key"],
    ];
    for (const [links, error] of refusals) {
      const refused = await patchLinks(record.id, links);
      expect(refused.status).toBe(400);
      expect(((await refused.json()) as { error: string }).error).toBe(error);
    }
    expect(stored(record.id).links).toEqual(kept);
    expect((await patchLinks("no-such-project", kept)).status).toBe(404);
  });
});
