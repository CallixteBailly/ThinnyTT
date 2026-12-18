import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ThinnyDatabase } from "../src/db";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const tempDb = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "thinny-project-actions-"));
  dirs.push(dir);
  return join(dir, "thinny.sqlite");
};

describe("the actions of a project in the base", () => {
  test("are kept by column and place, changed without their session, and follow their project to its end", () => {
    const db = new ThinnyDatabase(":memory:");
    const project = db.upsertProject({ name: "alpha", path: "/tmp/alpha", defaultAgent: "claude", gitBranch: null });
    const first = db.createProjectAction({ projectId: project.id, title: "Add a tab", details: "Two columns", stage: "tests" });
    const second = db.createProjectAction({ projectId: project.id, title: "Write the doc" });
    expect([first.status, first.position, second.position]).toEqual(["todo", 0, 1]);
    expect(db.listProjectActions(project.id).map((action) => action.title)).toEqual(["Add a tab", "Write the doc"]);

    expect(db.updateProjectAction(first.id, { details: "Three columns", branch: "feat/tab" })).toMatchObject({ details: "Three columns", branch: "feat/tab", stage: "tests" });
    expect(db.updateProjectAction("nope", { title: "x" })).toBeNull();
    db.saveProjectActions([{ ...second, status: "doing", sessionId: "s1", position: 0, doneAt: "2026-12-17T09:00:00.000Z", updatedAt: "2026-12-16T10:07:00.000Z" }]);
    expect(db.getProjectAction(second.id)).toMatchObject({ status: "doing", sessionId: "s1", doneAt: "2026-12-17T09:00:00.000Z" });

    expect(db.deleteProjectAction("nope")).toBe(false);
    db.deleteProject(project.id);
    expect(db.listProjectActions(project.id)).toEqual([]);
  });

  test("a change of text keeps the column, the place and the session, and an explicit null clears a chip", () => {
    const db = new ThinnyDatabase(":memory:");
    const project = db.upsertProject({ name: "beta", path: "/tmp/beta", defaultAgent: "claude", gitBranch: null });
    const action = db.createProjectAction({ projectId: project.id, title: "Add a tab", details: "Two columns", stage: "tests", branch: "feat/tab" });
    db.saveProjectActions([{ ...action, status: "doing", sessionId: "s1", position: 0, updatedAt: "2026-12-17T09:00:00.000Z" }]);

    const renamed = db.updateProjectAction(action.id, { title: "Widen the tab" });
    expect(renamed).toMatchObject({
      title: "Widen the tab",
      status: "doing",
      sessionId: "s1",
      position: 0,
      stage: "tests",
      branch: "feat/tab",
    });
    // The change is stamped again: the read time differs from the one the move wrote.
    expect(renamed!.updatedAt).not.toBe("2026-12-17T09:00:00.000Z");
    expect(db.updateProjectAction(action.id, { stage: null, branch: null })).toMatchObject({ stage: null, branch: null, details: "Two columns" });
  });

  test("deletes one of its own once, and reads the list by column then place", () => {
    const db = new ThinnyDatabase(":memory:");
    const project = db.upsertProject({ name: "gamma", path: "/tmp/gamma", defaultAgent: "claude", gitBranch: null });
    const a = db.createProjectAction({ projectId: project.id, title: "A" });
    const b = db.createProjectAction({ projectId: project.id, title: "B" });
    const c = db.createProjectAction({ projectId: project.id, title: "C" });
    expect(db.deleteProjectAction(b.id)).toBe(true);
    expect(db.deleteProjectAction(b.id)).toBe(false);
    expect(db.getProjectAction("nope")).toBeNull();
    expect(db.listProjectActions(project.id).map((action) => action.title)).toEqual(["A", "C"]);

    db.saveProjectActions([{ ...c, status: "doing", position: 0, sessionId: "s9", updatedAt: "2026-12-17T09:00:00.000Z" }]);
    const listed = db.listProjectActions(project.id);
    expect(listed.map((action) => [action.title, action.status, action.position])).toEqual([
      ["A", "todo", 0],
      ["C", "doing", 0],
    ]);
    expect(listed[1]).toMatchObject({ sessionId: "s9", id: c.id });
  });

  test("a base opened again finds its actions, and a dropped table is built again", () => {
    const file = tempDb();
    const db = new ThinnyDatabase(file);
    const project = db.upsertProject({ name: "delta", path: "/tmp/delta", defaultAgent: "claude", gitBranch: null });
    const kept = db.createProjectAction({ projectId: project.id, title: "Add a tab", stage: "plan", branch: "main" });
    db.close();

    const again = new ThinnyDatabase(file);
    expect(again.listProjectActions(project.id)).toEqual([kept]);
    again.close();

    // A missing table is built again beside the data that stayed: the base loses nothing.
    const raw = new Database(file);
    raw.exec("DROP TABLE project_actions");
    raw.close();
    const third = new ThinnyDatabase(file);
    expect(third.getProject(project.id)).not.toBeNull();
    expect(third.listProjectActions(project.id)).toEqual([]);
    third.close();
  });
});
