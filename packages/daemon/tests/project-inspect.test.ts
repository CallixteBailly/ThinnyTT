import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType, type ProjectInspection, type ProjectRecord } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { AssistantSupervisor } from "../src/assistant";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { projectReportPath } from "../src/project-report";
import { SkillBase } from "../src/skill-base";
import { createDaemonServer, type DaemonServerHandle } from "../src/server";

/** An agent that ends each turn at once: nothing real is launched here. */
class QuietAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES };

  public constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect(): Promise<AgentAvailability> {
    return { agentType: this.agentType, installed: true, binaryPath: "/mock/agent", acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions() {
    return [];
  }

  public startOrContinueTurn(_opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({ ok: true, nativeSessionId: null, outputText: "Done.", summary: "Done." }),
    };
  }
}

describe("the inspection of a project", () => {
  const handles: DaemonServerHandle[] = [];
  const dirs: string[] = [];
  let orchestrator: ThinnyOrchestrator | null = null;
  let db: ThinnyDatabase | null = null;

  afterEach(async () => {
    for (const handle of handles.splice(0)) await handle.stop();
    if (orchestrator) {
      await orchestrator.shutdown();
      orchestrator = null;
    }
    db?.close();
    db = null;
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  /** A base of two sources with one skill each: enough to see what a project narrows. */
  function twoSkillBase(): string {
    const dir = mkdtempSync(join(tmpdir(), "thinny-inspect-skills-"));
    dirs.push(dir);
    const skills = [
      ["alpha", "redis-caching", "Caching patterns with Redis for session storage"],
      ["beta", "react-testing", "Testing React components with a testing library"],
    ] as const;
    for (const [source, name, description] of skills) {
      mkdirSync(join(dir, source, name), { recursive: true });
      writeFileSync(join(dir, source, "SOURCE.json"), JSON.stringify({ id: source, name: source }));
      writeFileSync(
        join(dir, source, name, "SKILL.md"),
        `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`,
      );
    }
    return dir;
  }

  /** A folder that reads as a project: a manifest, one module and its class. */
  function sampleProject(): string {
    const dir = mkdtempSync(join(tmpdir(), "thinny-inspect-project-"));
    dirs.push(dir);
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "atelier", dependencies: { zod: "^3.0.0" } }));
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(join(dir, "src", "app.ts"), "export class App {\n  run(): string {\n    return \"ok\";\n  }\n}\n");
    return dir;
  }

  /** Waits for the report a project just registered has in the background. */
  async function waitForReport(file: string): Promise<boolean> {
    for (let index = 0; index < 60; index += 1) {
      if (existsSync(file)) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return false;
  }

  test("reads a project: its summary, its sessions, its skills, its report", async () => {
    const folder = sampleProject();
    db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: new QuietAdapter("claude") },
      skillBase: new SkillBase(twoSkillBase()),
    });
    await orchestrator.init();
    const project = await orchestrator.addProject({ path: folder });
    db.createSession({
      projectId: project.id,
      projectName: project.name,
      agentType: "claude",
      title: "Fix the build",
      status: "running",
      origin: "managed",
      cwd: folder,
    });
    // A minute older: two sessions written in the same millisecond would be told apart by their row alone.
    db.createSession({
      projectId: project.id,
      projectName: project.name,
      agentType: "hermes",
      title: "Old work",
      status: "completed",
      origin: "discovered",
      cwd: folder,
      updatedAt: new Date(Date.now() - 60_000).toISOString(),
    });

    const inspection = await orchestrator.inspectProject(project.id);
    expect(inspection).not.toBeNull();
    const read = inspection as ProjectInspection;
    expect(read.project.id).toBe(project.id);
    expect(read.folderExists).toBe(true);
    expect(read.sessionsTotal).toBe(2);
    expect(read.sessions.map((session) => session.title)).toEqual(["Fix the build", "Old work"]);
    expect(read.sessions[0]).toMatchObject({ agentType: "claude", status: "running", projectId: project.id });
    // The scope is open: every skill of the base is at the orders of the project, and no source is named.
    expect(read.skills.scopeOpen).toBe(true);
    expect(read.skills.picked).toEqual([]);
    expect(read.skills.activeTotal).toBe(2);
    expect(read.skills.active.map((skill) => skill.name).sort()).toEqual(["react-testing", "redis-caching"]);
    expect(read.skills.local).toEqual([]);

    // The report a new project just had written is there, and the inspection says so. The first
    // read above may have run before or after the background write, so only this one is asserted.
    expect(await waitForReport(projectReportPath(folder))).toBe(true);
    const again = await orchestrator.inspectProject(project.id);
    expect(again?.report.present).toBe(true);
    expect(again?.report.file).toBe(projectReportPath(folder));

    expect(await orchestrator.inspectProject("no-such-project")).toBeNull();
  });

  test("a session that registers its folder in passing writes no report; a registration by hand writes the missing one and keeps the other", async () => {
    const folder = sampleProject();
    db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: new QuietAdapter("claude") },
    });
    await orchestrator.init();

    // A session started in a folder that is not a project yet registers it: the folder was not
    // chosen for its report, so none is written there.
    const { session } = await orchestrator.createSession({ cwd: folder, agentType: "claude", title: "Fix the build" });
    expect(session.projectId).not.toBeNull();
    expect(db.getProject(session.projectId!)?.path).toBe(folder);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(existsSync(projectReportPath(folder))).toBe(false);

    // Registered by hand afterwards, the project gets the report it lacks.
    await orchestrator.addProject({ path: folder });
    expect(await waitForReport(projectReportPath(folder))).toBe(true);

    // A report it already has is kept: to register a project again is not to write over its report.
    const kept = `${readFileSync(projectReportPath(folder), "utf8")}\nA note of the owner.\n`;
    writeFileSync(projectReportPath(folder), kept);
    await orchestrator.addProject({ path: folder });
    expect(readFileSync(projectReportPath(folder), "utf8")).toBe(kept);
  });

  test("narrows the skills with the scope of the project, and writes the report again", async () => {
    const folder = sampleProject();
    db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: new QuietAdapter("claude") },
      skillBase: new SkillBase(twoSkillBase()),
    });
    await orchestrator.init();
    const project = await orchestrator.addProject({ path: folder });
    db.setProjectSkills(project.id, { sources: ["beta"], skills: [] });

    const read = await orchestrator.inspectProject(project.id);
    expect(read?.skills.scopeOpen).toBe(false);
    expect(read?.skills.picked).toEqual([]);
    expect(read?.skills.sources.map((source) => source.id)).toEqual(["beta"]);
    expect(read?.skills.active.map((skill) => skill.name)).toEqual(["react-testing"]);

    // The report is written again at the ask of the owner, whatever the folder of the project holds.
    const result = await orchestrator.regenerateProjectReport(project.id);
    expect(result?.error).toBeNull();
    expect(result?.file).toBe(projectReportPath(folder));
    expect(existsSync(result!.file!)).toBe(true);
    expect((await orchestrator.inspectProject(project.id))?.report.generatedAt).not.toBeNull();
    expect(await orchestrator.regenerateProjectReport("no-such-project")).toBeNull();
  });

  test("reads the branch the folder is on now, in the inspection and in the report written again", async () => {
    const folder = sampleProject();
    // A repository with a commit on a branch, so that the folder is on a branch that can be read.
    const init = Bun.spawn(["git", "init", "-q", "-b", "main"], { cwd: folder, stdout: "pipe", stderr: "pipe" });
    expect(await init.exited).toBe(0);
    const commit = Bun.spawn(
      ["git", "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "--allow-empty", "-m", "init"],
      { cwd: folder, stdout: "pipe", stderr: "pipe" },
    );
    expect(await commit.exited).toBe(0);
    db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: new QuietAdapter("claude") },
    });
    await orchestrator.init();
    const project = await orchestrator.addProject({ path: folder });
    expect(project.gitBranch).toBe("main");

    // The folder moves to another branch after the registration: what is read says where it is now.
    const move = Bun.spawn(["git", "checkout", "-q", "-b", "feature/elsewhere"], { cwd: folder, stdout: "pipe", stderr: "pipe" });
    expect(await move.exited).toBe(0);
    expect((await orchestrator.inspectProject(project.id))?.project.gitBranch).toBe("feature/elsewhere");
    await orchestrator.regenerateProjectReport(project.id);
    expect(readFileSync(projectReportPath(folder), "utf8")).toContain("| Branche git | `feature/elsewhere` |");
  });

  test("answers the inspection and the report of a project over the routes of the daemon", async () => {
    const folder = sampleProject();
    const skillDir = twoSkillBase();
    db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: new QuietAdapter("claude"), hermes: new QuietAdapter("hermes") },
      skillBase: new SkillBase(skillDir),
    });
    await orchestrator.init();
    const handle = await createDaemonServer({
      port: 0,
      writeDaemonJson: false,
      uiDir: "",
      orchestrator,
      assistant: new AssistantSupervisor(orchestrator, { memory: true }),
      computerUseSocket: false,
    });
    handles.push(handle);
    const headers = { Authorization: `Bearer ${handle.token}`, "Content-Type": "application/json" };
    const project = (await (
      await fetch(`${handle.baseUrl}/api/projects`, {
        method: "POST",
        headers,
        body: JSON.stringify({ path: folder }),
      })
    ).json()).project as ProjectRecord;

    const call = (method: string, path: string) =>
      fetch(`${handle.baseUrl}${path}`, { method, headers });

    const inspected = await call("GET", `/api/projects/${project.id}/inspect`);
    expect(inspected.status).toBe(200);
    const { inspection } = (await inspected.json()) as { inspection: ProjectInspection };
    expect(inspection.project.id).toBe(project.id);
    expect(inspection.project.path).toBe(folder);
    expect(inspection.sessions).toEqual([]);
    expect(inspection.skills.activeTotal).toBe(2);

    const report = await call("POST", `/api/projects/${project.id}/report`);
    expect(report.status).toBe(200);
    const { report: written } = (await report.json()) as { report: { file: string | null; error: string | null } };
    expect(written.error).toBeNull();
    expect(written.file).toBe(projectReportPath(folder));

    const readAgain = await call("GET", `/api/projects/${project.id}/inspect`);
    const { inspection: fresh } = (await readAgain.json()) as { inspection: ProjectInspection };
    expect(fresh.report.present).toBe(true);

    const missing = await call("GET", "/api/projects/no-such-project/inspect");
    expect(missing.status).toBe(404);
    const noReport = await call("POST", "/api/projects/no-such-project/report");
    expect(noReport.status).toBe(404);
  });
});
