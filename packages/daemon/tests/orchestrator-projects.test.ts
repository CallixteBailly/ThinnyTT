import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType, type ProjectRecord, type ServerEvent } from "@thinnytt/shared";
import type {
  AgentAdapter,
  DiscoveredSession,
  StartTurnOptions,
  TurnHandle,
  TurnResult,
} from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { getGitRepoRoot } from "../src/git";
import { ThinnyOrchestrator } from "../src/orchestrator";

class FakeDiscoveryAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  /** Asked for its sessions: these tests drive the walks of discovery. */
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES, discovery: true };
  private readonly items: DiscoveredSession[];

  constructor(agentType: AgentType, items: DiscoveredSession[]) {
    this.agentType = agentType;
    this.items = items;
  }

  public async detect(): Promise<AgentAvailability> {
    return {
      agentType: this.agentType,
      installed: true,
      binaryPath: `/mock/${this.agentType}`,
      acpAvailable: false,
      version: "1.0.0",
    };
  }

  public async discoverSessions(): Promise<DiscoveredSession[]> {
    return this.items;
  }

  public startOrContinueTurn(_opts: StartTurnOptions): {
    handle: TurnHandle;
    resultPromise: Promise<TurnResult>;
  } {
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({
        ok: true,
        nativeSessionId: null,
        outputText: "",
        summary: "OK",
      }),
    };
  }
}

async function initTempGitRepo(dir: string): Promise<void> {
  const proc = Bun.spawn(["git", "init"], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  const exitCode = await proc.exited;
  if (exitCode !== 0) {
    const stderr = await new Response(proc.stderr).text();
    throw new Error(`git init failed: ${stderr}`);
  }
}

let orchestrator: ThinnyOrchestrator | null = null;
const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  if (orchestrator) {
    await orchestrator.shutdown();
    orchestrator = null;
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("ThinnyOrchestrator external session project discovery", () => {
  test("creates a project at the git root for a discovered ZCode session in a subfolder and groups sibling sessions", async () => {
    const repoDir = createTempDir("thinny-zcode-git-");
    await initTempGitRepo(repoDir);
    const expectedRepoRoot = realpathSync(repoDir);

    const subDirA = join(repoDir, "packages", "daemon");
    const subDirB = join(repoDir, "packages", "shared");
    mkdirSync(subDirA, { recursive: true });
    mkdirSync(subDirB, { recursive: true });

    expect(await getGitRepoRoot(subDirA)).toBe(expectedRepoRoot);

    const now = new Date().toISOString();
    const zcodeAdapter = new FakeDiscoveryAdapter("zcode", [
      {
        agentType: "zcode",
        nativeSessionId: "zcode-sub-1",
        cwd: subDirA,
        title: "Refactor daemon",
        status: "idle",
        lastSummary: "Working in daemon",
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
      },
    ]);
    const claudeAdapter = new FakeDiscoveryAdapter("claude", [
      {
        agentType: "claude",
        nativeSessionId: "claude-sub-2",
        cwd: subDirB,
        title: "Update shared types",
        status: "idle",
        lastSummary: "Working in shared",
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
      },
    ]);
    const hermesAdapter = new FakeDiscoveryAdapter("hermes", []);

    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: {
        claude: claudeAdapter,
        zcode: zcodeAdapter,
        hermes: hermesAdapter,
        codex: new FakeDiscoveryAdapter("codex", []),
      },
    });

    const projectEvents: ProjectRecord[] = [];
    orchestrator.onEvent((ev: ServerEvent) => {
      if (ev.type === "project.updated") {
        projectEvents.push(ev.payload);
      }
    });

    const discovered = await orchestrator.discoverExternalSessions();
    expect(discovered.length).toBe(2);

    const projects = db.listProjects();
    expect(projects.length).toBe(1);
    const project = projects[0]!;
    expect(project.path).toBe(expectedRepoRoot);
    expect(project.name).toBe(basename(expectedRepoRoot));
    // Created once and emitted once
    expect(projectEvents.length).toBe(1);
    expect(projectEvents[0]!.id).toBe(project.id);

    // Both discovered sessions attach to the single git-root project
    for (const session of discovered) {
      expect(session.projectId).toBe(project.id);
      expect(session.projectName).toBe(project.name);
    }
  });

  test("preserves existing project defaultAgent and creates project at resolved cwd outside git repos", async () => {
    const repoDir = createTempDir("thinny-existing-proj-");
    await initTempGitRepo(repoDir);
    const subDir = join(repoDir, "src");
    mkdirSync(subDir, { recursive: true });

    const nonGitDir = createTempDir("thinny-nongit-");
    expect(await getGitRepoRoot(nonGitDir)).toBeNull();

    const now = new Date().toISOString();
    const zcodeAdapter = new FakeDiscoveryAdapter("zcode", [
      {
        agentType: "zcode",
        nativeSessionId: "zcode-existing-1",
        cwd: subDir,
        title: "Session in existing repo",
        status: "idle",
        lastSummary: "Ready",
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
      },
      {
        agentType: "zcode",
        nativeSessionId: "zcode-nongit-2",
        cwd: nonGitDir,
        title: "Session outside git",
        status: "idle",
        lastSummary: "Ready",
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
      },
    ]);

    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: {
        claude: new FakeDiscoveryAdapter("claude", []),
        zcode: zcodeAdapter,
        hermes: new FakeDiscoveryAdapter("hermes", []),
        codex: new FakeDiscoveryAdapter("codex", []),
      },
    });

    // Register existing project with hermes as defaultAgent
    const existingProject = await orchestrator.addProject({
      name: "CustomRepoName",
      path: repoDir,
      defaultAgent: "hermes",
    });

    const projectEvents: ProjectRecord[] = [];
    orchestrator.onEvent((ev: ServerEvent) => {
      if (ev.type === "project.updated") {
        projectEvents.push(ev.payload);
      }
    });

    const discovered = await orchestrator.discoverExternalSessions();
    expect(discovered.length).toBe(2);

    // Existing project keeps its defaultAgent and name
    const reloadedExisting = db.getProject(existingProject.id)!;
    expect(reloadedExisting.defaultAgent).toBe("hermes");
    expect(reloadedExisting.name).toBe("CustomRepoName");

    const repoSession = discovered.find((s) => s.nativeSessionId === "zcode-existing-1")!;
    expect(repoSession.projectId).toBe(existingProject.id);
    expect(repoSession.projectName).toBe("CustomRepoName");

    // Non-git folder gets its own project with zcode as defaultAgent
    const nonGitSession = discovered.find((s) => s.nativeSessionId === "zcode-nongit-2")!;
    expect(nonGitSession.projectId).not.toBeNull();
    const nonGitProject = db.getProject(nonGitSession.projectId!)!;
    expect(nonGitProject.path).toBe(resolve(nonGitDir));
    expect(nonGitProject.defaultAgent).toBe("zcode");

    // Only the newly created non-git project emitted project.updated
    expect(projectEvents.length).toBe(1);
    expect(projectEvents[0]!.id).toBe(nonGitProject.id);
  });

  test("keeps home-rooted and root-less sessions project-less instead of creating a fake home project", async () => {
    const realProjectDir = createTempDir("thinny-real-project-");
    await initTempGitRepo(realProjectDir);

    const now = new Date().toISOString();
    const homeSession: DiscoveredSession = {
      agentType: "hermes",
      nativeSessionId: "hermes-home-1",
      cwd: homedir(),
      title: "General conversation without a working directory",
      status: "completed",
      lastSummary: "Done",
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
    };
    const rootSession: DiscoveredSession = {
      agentType: "hermes",
      nativeSessionId: "hermes-root-2",
      cwd: "/",
      title: "Task with filesystem root as cwd",
      status: "completed",
      lastSummary: "Done",
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
    };
    const realSession: DiscoveredSession = {
      agentType: "zcode",
      nativeSessionId: "zcode-real-3",
      cwd: realProjectDir,
      title: "Real work in a real project",
      status: "idle",
      lastSummary: "Working",
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
    };

    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: {
        claude: new FakeDiscoveryAdapter("claude", []),
        zcode: new FakeDiscoveryAdapter("zcode", [realSession]),
        hermes: new FakeDiscoveryAdapter("hermes", [homeSession, rootSession]),
        codex: new FakeDiscoveryAdapter("codex", []),
      },
    });

    const discovered = await orchestrator.discoverExternalSessions();
    expect(discovered.length).toBe(3);

    // No fake project named after the home directory
    const projects = db.listProjects();
    expect(projects.length).toBe(1);
    expect(projects[0]!.path).toBe(realpathSync(realProjectDir));
    expect(db.getProjectByPath(resolve(homedir()))).toBeNull();
    expect(db.getProjectByPath("/")).toBeNull();

    // Neutral-cwd sessions stay project-less and are labelled "No project"
    const home = discovered.find((s) => s.nativeSessionId === "hermes-home-1")!;
    expect(home.projectId).toBeNull();
    expect(home.projectName).toBe("No project");

    const root = discovered.find((s) => s.nativeSessionId === "hermes-root-2")!;
    expect(root.projectId).toBeNull();
    expect(root.projectName).toBe("No project");

    // The real session is attached to the single real project
    const real = discovered.find((s) => s.nativeSessionId === "zcode-real-3")!;
    expect(real.projectId).toBe(projects[0]!.id);
  });

  test("does not create a project for a session whose folder is gone", async () => {
    const now = new Date().toISOString();
    const goneDir = join(tmpdir(), `thinny-gone-${Date.now()}-probe`);
    const goneSession: DiscoveredSession = {
      agentType: "hermes",
      nativeSessionId: "hermes-gone-1",
      cwd: goneDir,
      title: "Scratch work in a folder deleted since",
      status: "completed",
      lastSummary: "Done",
      createdAt: now,
      updatedAt: now,
      archivedAt: now,
    };

    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: {
        claude: new FakeDiscoveryAdapter("claude", []),
        zcode: new FakeDiscoveryAdapter("zcode", []),
        hermes: new FakeDiscoveryAdapter("hermes", [goneSession]),
        codex: new FakeDiscoveryAdapter("codex", []),
      },
    });

    const discovered = await orchestrator.discoverExternalSessions();
    // No empty project reappears for a folder that no longer exists; the history stays readable.
    expect(db.listProjects().length).toBe(0);
    expect(db.getProjectByPath(goneDir)).toBeNull();
    expect(discovered.length).toBe(1);
    expect(discovered[0]!.projectId).toBeNull();
    expect(discovered[0]!.projectName).toBe("No project");
  });
});
