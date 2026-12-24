import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";

test("a command imported from a project is scoped to the owning project", () => {
  const priorHome = process.env.HOME;
  const home = mkdtempSync(join(tmpdir(), "thinny-import-"));
  const db = new ThinnyDatabase(":memory:");
  process.env.HOME = home;
  try {
    const orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false });
    const projectPath = join(home, "project");
    const directory = join(projectPath, ".claude", "commands");
    mkdirSync(directory, { recursive: true });
    const project = db.upsertProject({ name: "Example", path: projectPath, defaultAgent: "claude", gitBranch: null });
    const path = join(directory, "check-notes.md");
    writeFileSync(path, "---\ndescription: Check notes\n---\nRead $ARGUMENTS\n");
    expect(orchestrator.importCommand(path)).toMatchObject({
      name: "check-notes", projectId: project.id, template: "Read {args}",
    });
  } finally {
    db.close();
    if (priorHome === undefined) delete process.env.HOME;
    else process.env.HOME = priorHome;
    rmSync(home, { recursive: true, force: true });
  }
});
