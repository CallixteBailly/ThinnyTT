import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_STORED_FACTS } from "../src/assistant-memory";
import { ThinnyDatabase } from "../src/db";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const tempDb = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "thinny-project-db-"));
  dirs.push(dir);
  return join(dir, "thinny.sqlite");
};

const addProject = (db: ThinnyDatabase, name: string): string =>
  db.upsertProject({ name, path: `/tmp/projects/${name}`, defaultAgent: "claude", gitBranch: null }).id;

const textsOf = (facts: { text: string }[]): string[] => facts.map((fact) => fact.text).sort();

describe("what a project works with", () => {
  test("a project starts with the whole base, and keeps the scope it is given, cleaned", () => {
    const db = new ThinnyDatabase(":memory:");
    const id = addProject(db, "alpha");
    expect(db.getProject(id)!.skills).toEqual({ sources: [], skills: [] });

    const updated = db.setProjectSkills(id, { sources: ["ecc", "ecc", " open-design "], skills: ["tdd-workflow", " tdd-workflow "] });
    expect(updated!.skills).toEqual({ sources: ["ecc", "open-design"], skills: ["tdd-workflow"] });
    expect(db.listProjects()[0]!.skills).toEqual({ sources: ["ecc", "open-design"], skills: ["tdd-workflow"] });
    expect(db.setProjectSkills("no-such-project", { sources: [], skills: [] })).toBeNull();
  });
});

describe("the memory kept about a project", () => {
  test("the same sentence about the user and about a project is two facts, each read in its own scope", () => {
    const db = new ThinnyDatabase(":memory:");
    const alpha = addProject(db, "alpha");
    const beta = addProject(db, "beta");
    db.addAssistantFactItem({ text: "Prefers short answers." });
    const kept = db.addAssistantFactItem({ text: "Prefers short answers.", projectId: alpha });
    db.addAssistantFactItem({ text: "The project tests with Bun.", projectId: alpha });
    db.addAssistantFactItem({ text: "The project ships on Fridays.", projectId: beta });

    expect(kept!.projectId).toBe(alpha);
    expect(textsOf(db.listAssistantFacts())).toEqual(["Prefers short answers."]);
    expect(textsOf(db.listAssistantFacts(200, { projectId: alpha }))).toEqual([
      "Prefers short answers.",
      "The project tests with Bun.",
    ]);
    expect(textsOf(db.listAssistantFacts(200, { projectId: beta }))).toEqual(["The project ships on Fridays."]);
    expect(textsOf(db.listAssistantFacts(200, { projectId: "no-such-project" }))).toEqual([]);
  });

  test("a fact read again is dated again in its own scope, and written anew in another", () => {
    const db = new ThinnyDatabase(":memory:");
    const alpha = addProject(db, "alpha");
    const beta = addProject(db, "beta");
    const now = new Date();
    expect(db.addAssistantFacts(["The project tests with Bun."], "auto", now, undefined, alpha)).toEqual({
      added: 1,
      touched: 0,
    });
    // Said again, without its capitals: it is the same fact of the same project.
    expect(db.addAssistantFacts(["the project tests with bun."], "auto", now, undefined, alpha)).toEqual({
      added: 0,
      touched: 1,
    });
    // The same sentence about another project is another fact.
    expect(db.addAssistantFacts(["The project tests with Bun."], "auto", now, undefined, beta)).toEqual({
      added: 1,
      touched: 0,
    });
    expect(db.addAssistantFacts(["The project tests with Bun."], "auto", now)).toEqual({ added: 1, touched: 0 });
    expect(db.listAssistantFacts(200, { projectId: alpha }).length).toBe(1);
  });

  test("what a reading of a turn answered applies to its project alone", () => {
    const db = new ThinnyDatabase(":memory:");
    const alpha = addProject(db, "alpha");
    db.addAssistantFactItem({ text: "The project uses npm.", source: "auto", projectId: alpha });
    db.addAssistantFactItem({ text: "The user lives in Rennes." });
    const outcome = db.applyFactUpdate(
      { add: ["The project uses Bun."], seen: [], forget: ["The project uses npm."] },
      new Date(),
      undefined,
      alpha,
    );
    expect(outcome).toEqual({ added: 1, touched: 0, forgotten: 1 });
    expect(textsOf(db.listAssistantFacts(200, { projectId: alpha }))).toEqual(["The project uses Bun."]);
    expect(textsOf(db.listAssistantFacts())).toEqual(["The user lives in Rennes."]);
  });

  test("a fact edited keeps its scope, and refuses a double within that scope only", () => {
    const db = new ThinnyDatabase(":memory:");
    const alpha = addProject(db, "alpha");
    db.addAssistantFactItem({ text: "Alpha convention." });
    db.addAssistantFactItem({ text: "Alpha convention.", projectId: alpha });
    const betaFact = db.addAssistantFactItem({ text: "Beta convention.", projectId: alpha })!;
    // The project already keeps the first sentence: the second cannot become its double.
    expect(db.updateAssistantFact(betaFact.id, { text: "Alpha convention." })).toBeNull();
    const renamed = db.updateAssistantFact(betaFact.id, { text: "Gamma convention." });
    expect(renamed!.text).toBe("Gamma convention.");
    expect(renamed!.projectId).toBe(alpha);
    expect(db.listAssistantFacts(200, { projectId: alpha }).length).toBe(2);
  });

  test("forgetting what is known about the user leaves the projects alone, and the other way round", () => {
    const db = new ThinnyDatabase(":memory:");
    const alpha = addProject(db, "alpha");
    const beta = addProject(db, "beta");
    db.addAssistantFactItem({ text: "The user lives in Rennes." });
    db.addAssistantFactItem({ text: "About alpha.", projectId: alpha });
    db.addAssistantFactItem({ text: "About beta.", projectId: beta });

    expect(db.clearAssistantFacts()).toBe(1);
    expect(db.listAssistantFacts()).toEqual([]);
    expect(db.listAssistantFacts(200, { projectId: alpha }).length).toBe(1);

    expect(db.clearProjectFacts("no-such-project")).toBe(0);
    expect(db.clearProjectFacts(alpha)).toBe(1);
    expect(db.listAssistantFacts(200, { projectId: alpha })).toEqual([]);
  });

  test("removing a project removes what was kept about it, and nothing else", () => {
    const db = new ThinnyDatabase(":memory:");
    const alpha = addProject(db, "alpha");
    const beta = addProject(db, "beta");
    db.addAssistantFactItem({ text: "The user lives in Rennes." });
    db.addAssistantFactItem({ text: "About alpha.", projectId: alpha });
    db.addAssistantFactItem({ text: "About beta.", projectId: beta });

    expect(db.deleteProject(beta)).toBe(true);
    expect(db.listAssistantFacts(200, { projectId: beta })).toEqual([]);
    expect(textsOf(db.listAssistantFacts(200, { projectId: alpha }))).toEqual(["About alpha."]);
    expect(textsOf(db.listAssistantFacts())).toEqual(["The user lives in Rennes."]);
  });

  test("the agreed size of the memory holds for each scope on its own", () => {
    const db = new ThinnyDatabase(":memory:");
    const alpha = addProject(db, "alpha");
    const start = Date.now() - 3_600_000;
    for (let index = 0; index < MAX_STORED_FACTS + 5; index += 1) {
      db.addAssistantFacts([`Fact number ${index} of the project.`], "auto", new Date(start + index * 1000), undefined, alpha);
    }
    db.addAssistantFactItem({ text: "The user lives in Rennes." });
    const kept = db.listAssistantFacts(500, { projectId: alpha });
    expect(kept.length).toBe(MAX_STORED_FACTS);
    // The oldest went; the latest stand.
    expect(kept.map((fact) => fact.text).sort()).not.toContain("Fact number 0 of the project.");
    expect(kept.map((fact) => fact.text).sort()).toContain(`Fact number ${MAX_STORED_FACTS + 4} of the project.`);
    expect(textsOf(db.listAssistantFacts())).toEqual(["The user lives in Rennes."]);
  });
});

describe("the setting of the memory of the projects", () => {
  test("it is on until the owner switches it off", () => {
    const db = new ThinnyDatabase(":memory:");
    expect(db.getSettings().projectMemory).toBe(true);
    expect(db.updateSettings({ projectMemory: false }).projectMemory).toBe(false);
    expect(db.getSettings().projectMemory).toBe(false);
    expect(db.updateSettings({ projectMemory: true }).projectMemory).toBe(true);
    expect(db.getSettings().projectMemory).toBe(true);
  });
});

describe("a base opened before the projects had a scope", () => {
  test("receives the two columns, keeps its rows, and can be reopened", () => {
    const file = tempDb();
    // The schema of before: a project without its scope, a fact without its project.
    const old = new Database(file);
    old.prepare(
      "CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE, default_agent TEXT NOT NULL, git_branch TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
    ).run();
    old.prepare(
      "CREATE TABLE assistant_facts (id TEXT PRIMARY KEY, text TEXT NOT NULL, folded TEXT NOT NULL UNIQUE, source TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
    ).run();
    const at = new Date().toISOString();
    old
      .prepare(
        "INSERT INTO projects (id, name, path, default_agent, git_branch, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run("p-old", "Old project", "/tmp/projects/old", "claude", null, at, at);
    old
      .prepare("INSERT INTO assistant_facts (id, text, folded, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run("f-old", "The user lives in Rennes.", "the user lives in rennes.", "user", at, at);
    old.close();

    const db = new ThinnyDatabase(file);
    // The row of before is a fact about the user, as it always was.
    expect(db.listAssistantFacts().map((fact) => fact.text)).toEqual(["The user lives in Rennes."]);
    expect(db.listAssistantFacts()[0]!.projectId).toBeNull();
    expect(db.getProject("p-old")!.skills).toEqual({ sources: [], skills: [] });
    expect(db.setProjectSkills("p-old", { sources: ["ecc"], skills: [] })!.skills).toEqual({ sources: ["ecc"], skills: [] });
    db.addAssistantFactItem({ text: "About the old project.", projectId: "p-old" });
    expect(db.listAssistantFacts().length).toBe(1);
    db.close();

    // A second opening meets the columns again: nothing fails, nothing is lost.
    const again = new ThinnyDatabase(file);
    expect(again.getProject("p-old")!.skills).toEqual({ sources: ["ecc"], skills: [] });
    expect(textsOf(again.listAssistantFacts(200, { projectId: "p-old" }))).toEqual(["About the old project."]);
    again.close();
  });
});

describe("the last activity of a project", () => {
  const sessionOf = (db: ThinnyDatabase, projectId: string | null, name: string, movedAt: string | null, changedAt = movedAt ?? "") =>
    db.createSession({
      projectId,
      projectName: name,
      agentType: "claude",
      cwd: `/tmp/projects/${name}`,
      title: "A session",
      createdAt: "2020-01-01T00:00:00.000Z",
      updatedAt: changedAt,
      lastActivityAt: movedAt,
    });

  test("a project without a session is active when its record last changed, read the same three ways", () => {
    const db = new ThinnyDatabase(":memory:");
    const alpha = addProject(db, "alpha");
    const record = db.getProject(alpha)!;
    expect(record.lastActivityAt).toBe(record.updatedAt);
    expect(db.listProjects()[0]!.lastActivityAt).toBe(record.updatedAt);
    expect(db.getProjectByPath(record.path)!.lastActivityAt).toBe(record.updatedAt);
  });

  test("the last move of a session of the project is its activity, later than the change of its record", () => {
    const db = new ThinnyDatabase(":memory:");
    const alpha = addProject(db, "alpha");
    const beta = addProject(db, "beta");
    const first = new Date(Date.parse(db.getProject(alpha)!.updatedAt) + 60_000).toISOString();
    const last = new Date(Date.parse(db.getProject(alpha)!.updatedAt) + 120_000).toISOString();
    sessionOf(db, alpha, "alpha", first);
    sessionOf(db, alpha, "alpha", last, first);
    sessionOf(db, beta, "beta", first);

    // The list carries the activity of each project, read in one round.
    const byName = Object.fromEntries(db.listProjects().map((project) => [project.name, project.lastActivityAt]));
    expect(byName).toEqual({ alpha: last, beta: first });
    expect(db.getProject(alpha)!.lastActivityAt).toBe(last);
    expect(db.getProjectByPath("/tmp/projects/beta")!.lastActivityAt).toBe(first);
  });

  test("a change of the record after the last session is the activity", () => {
    const db = new ThinnyDatabase(":memory:");
    const alpha = addProject(db, "alpha");
    sessionOf(db, alpha, "alpha", "2020-06-01T00:00:00.000Z");
    const changed = db.setProjectInstructions(alpha, "Test with Bun.")!;
    expect(Date.parse(changed.updatedAt)).toBeGreaterThan(Date.parse("2020-06-01T00:00:00.000Z"));
    expect(changed.lastActivityAt).toBe(changed.updatedAt);
    expect(db.getProject(alpha)!.lastActivityAt).toBe(changed.updatedAt);
  });

  test("a session whose moment of activity is unknown is read by its last change", () => {
    const db = new ThinnyDatabase(":memory:");
    const alpha = addProject(db, "alpha");
    const changed = new Date(Date.parse(db.getProject(alpha)!.updatedAt) + 30_000).toISOString();
    sessionOf(db, alpha, "alpha", null, changed);
    expect(db.getProject(alpha)!.lastActivityAt).toBe(changed);
  });

  test("the sessions of other projects, and of no project, say nothing of it", () => {
    const db = new ThinnyDatabase(":memory:");
    const alpha = addProject(db, "alpha");
    const other = addProject(db, "other");
    const record = db.getProject(alpha)!;
    const later = new Date(Date.parse(record.updatedAt) + 90_000).toISOString();
    sessionOf(db, other, "other", later);
    sessionOf(db, null, "loose", later);
    expect(db.getProject(alpha)!.lastActivityAt).toBe(record.updatedAt);
  });

  test("an index on the project of a session stands again on a base that was opened without it", () => {
    const file = tempDb();
    new ThinnyDatabase(file).close();
    // A base from before the index: it is dropped by hand to stand as it was.
    const old = new Database(file);
    old.query("DROP INDEX IF EXISTS idx_sessions_project").run();
    old.close();

    new ThinnyDatabase(file).close();
    const read = new Database(file);
    const indexes = (read.query("PRAGMA index_list(sessions)").all() as { name: string }[]).map((index) => index.name);
    read.close();
    expect(indexes).toContain("idx_sessions_project");
  });
});
