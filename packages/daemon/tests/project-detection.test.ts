import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { MemoryByokKeyStore } from "../src/byok";
import { ThinnyDatabase } from "../src/db";
import { detectProjects, expandHomePath } from "../src/project-detection";
import { AssistantSupervisor } from "../src/assistant";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { MemorySecretStore } from "../src/secrets";
import { createDaemonServer, type DaemonServerHandle } from "../src/server";

// A tree of folders built for the test: one folder by way a project shows itself, and the folders
// a reading must pass over. Nothing of it is read from the machine of the one running the tests.
const tree = mkdtempSync(join(tmpdir(), "thinny-detect-"));

/** Writes an empty file at each path given, the folders above included. */
function touch(...paths: string[]): void {
  for (const path of paths) {
    mkdirSync(join(tree, path, ".."), { recursive: true });
    writeFileSync(join(tree, path), "");
  }
}

function folder(path: string): string {
  const full = join(tree, path);
  mkdirSync(full, { recursive: true });
  return full;
}

const at = (path: string) => join(tree, path);

// A repository of Node: its sub-package and its dependency are its own.
folder("alpha/.git");
touch("alpha/package.json", "alpha/packages/web/package.json", "alpha/node_modules/dep/package.json");
// Python, with its environment and its cache passed over.
touch("beta/pyproject.toml", "beta/.venv/lib/site-packages/thing/setup.py", "beta/__pycache__/x.py");
touch("gamma/Cargo.toml", "gamma/inner/package.json");
touch("delta/go.mod");
touch("epsilon/Podfile");
folder("zeta/Assets");
folder("zeta/ProjectSettings");
// Sources alone: enough of one language, and not enough of two.
touch("eta/a.py", "eta/b.py", "eta/c.py", "eta/notes.txt");
touch("theta/a.py", "theta/b.ts");
folder("iota");
// A repository of a worktree: `.git` is a file there.
touch("kappa/.git", "kappa/package.json");
touch("mu/Project.toml", "nu/App.sln", "nested/deep/omega/package.json");
// What a project builds under a project, and a hidden folder: never entered.
touch("nested/dist/y/package.json", "hidden/.dot/package.json");
// Under the root the owner chose, `dist` and `target` can be the name of a project: they are read.
touch("dist/x/package.json", "target/Cargo.toml");
// Sources alone: a project two levels under the root, part of something else deeper.
touch("loose-check/tools/a.py", "loose-check/tools/b.py", "loose-check/tools/c.py");
touch("loose-check/deep/loose/a.py", "loose-check/deep/loose/b.py", "loose-check/deep/loose/c.py");
folder("lambda");
symlinkSync(at("gamma"), at("lambda/linked"));

afterAll(() => {
  rmSync(tree, { recursive: true, force: true });
});

describe("the reading of the projects of a folder", () => {
  test("finds a project by what its folder holds, in any language, and a repository first", async () => {
    const result = await detectProjects(tree);
    const found = Object.fromEntries(result.projects.map((project) => [project.path.slice(tree.length + 1), project]));
    expect(Object.keys(found)).toEqual([
      "alpha",
      "beta",
      "delta",
      "dist/x",
      "epsilon",
      "eta",
      "gamma",
      "kappa",
      "loose-check/tools",
      "mu",
      "nested/deep/omega",
      "nu",
      "target",
      "zeta",
    ]);
    expect(found.alpha).toMatchObject({ name: "alpha", kinds: ["git", "node"], markers: [".git", "package.json"] });
    expect(found.beta?.kinds).toEqual(["python"]);
    expect(found.gamma?.kinds).toEqual(["rust"]);
    expect(found.delta?.kinds).toEqual(["go"]);
    expect(found.epsilon?.kinds).toEqual(["swift"]);
    expect(found.target?.kinds).toEqual(["rust"]);
    expect(found.zeta?.kinds).toEqual(["unity"]);
    expect(found.kappa?.kinds).toEqual(["git", "node"]);
    expect(found.mu?.kinds).toEqual(["julia"]);
    expect(found.nu?.kinds).toEqual(["dotnet"]);
    expect(found["nested/deep/omega"]?.name).toBe("omega");
    expect(result.root).toBe(tree);
    expect(result.truncated).toBe(false);
  });

  test("does not read a project further, the root alone, and a repository read as the root is one project", async () => {
    // The root is a repository: what it holds is its own, and nothing under it is read. The reading
    // ends with the root alone, whatever budget it was given: it never says it stopped.
    const repo = await detectProjects(at("alpha"));
    expect(repo.projects.map((project) => project.path)).toEqual([at("alpha")]);
    expect(repo.scanned).toBe(1);
    expect(repo.truncated).toBe(false);
    const tight = await detectProjects(at("alpha"), { maxDirs: 1 });
    expect(tight.projects.map((project) => project.path)).toEqual([at("alpha")]);
    expect(tight.scanned).toBe(1);
    expect(tight.truncated).toBe(false);
    // A project under the root is not read further either.
    const whole = await detectProjects(tree);
    expect(whole.projects.map((project) => project.path)).not.toContain(at("gamma/inner"));
  });

  test("reads the root further when it is a project and no repository", async () => {
    mkdirSync(at("plain/sub"), { recursive: true });
    touch("plain/package.json", "plain/sub/Cargo.toml");
    const result = await detectProjects(at("plain"));
    expect(result.projects.map((project) => project.path)).toEqual([at("plain"), at("plain/sub")]);
    expect(result.projects[0]?.kinds).toEqual(["node"]);
  });

  test("reads a folder of sources alone as a project from three sources of one language", async () => {
    const result = await detectProjects(tree);
    const eta = result.projects.find((project) => project.path === at("eta"));
    expect(eta?.kinds).toEqual(["python"]);
    expect(eta?.markers).toEqual(["a.py", "b.py", "c.py"]);
    // Two sources are not a project, and an empty folder is none.
    expect(result.projects.map((project) => project.path)).not.toContain(at("theta"));
    expect(result.projects.map((project) => project.path)).not.toContain(at("iota"));
  });

  test("reads sources alone as a project near the root alone: deeper, they are part of something else", async () => {
    const paths = (await detectProjects(tree)).projects.map((project) => project.path);
    // Two levels under the root: a folder of scripts. Three: the sources of a project that has no manifest there.
    expect(paths).toContain(at("loose-check/tools"));
    expect(paths).not.toContain(at("loose-check/deep/loose"));
    // Read from a root of its own, the same folder is at its first level: it is a project there.
    expect((await detectProjects(at("loose-check/deep"))).projects.map((project) => project.path)).toEqual([at("loose-check/deep/loose")]);
  });

  test("never enters a symbolic link, a hidden folder, nor what a project keeps or builds", async () => {
    const paths = (await detectProjects(tree)).projects.map((project) => project.path);
    expect(paths).not.toContain(at("lambda/linked"));
    expect(paths.some((path) => path.includes("/node_modules/"))).toBe(false);
    expect(paths.some((path) => path.includes("/.venv/"))).toBe(false);
    expect(paths.some((path) => path.includes("/__pycache__/"))).toBe(false);
    expect(paths).not.toContain(at("nested/dist/y"));
    expect(paths.some((path) => path.includes("/.dot/"))).toBe(false);
  });

  test("under the root the owner chose, a folder is read whatever its name, save a hidden one or one of dependencies", async () => {
    // `dist` and `target` are names a project can bear: read at the first level, passed over under a project.
    const paths = (await detectProjects(tree)).projects.map((project) => project.path);
    expect(paths).toContain(at("dist/x"));
    expect(paths).toContain(at("target"));
    expect(paths).not.toContain(at("nested/dist/y"));
    // Built under the hidden folder, so that the readings of the whole tree above are not changed.
    touch("hidden/root-deps/node_modules/left/package.json", "hidden/root-deps/vendor/kept/package.json", "hidden/root-deps/out/App.sln");
    const names = (await detectProjects(at("hidden/root-deps"))).projects.map((project) => project.path);
    expect(names).toEqual([at("hidden/root-deps/out")]);
  });

  test("stops at its budget and says so: what it found by then stands", async () => {
    // The root alone fits: nothing under it is read, and the reading says it stopped.
    const short = await detectProjects(tree, { maxDirs: 5 });
    expect(short.scanned).toBe(1);
    expect(short.projects).toEqual([]);
    expect(short.truncated).toBe(true);
    // A depth of one reads the folder and its children, and no further.
    const shallow = await detectProjects(tree, { maxDepth: 1 });
    expect(shallow.projects.map((project) => project.path)).not.toContain(at("nested/deep/omega"));
    expect(shallow.projects.map((project) => project.path)).toContain(at("alpha"));
    // A folder the daemon cannot read says nothing and finds nothing.
    const gone = await detectProjects(at("nowhere/here"));
    expect(gone.projects).toEqual([]);
  });

  test("reads the home of the owner in a path written with ~", () => {
    expect(expandHomePath("~")).toBe(homedir());
    expect(expandHomePath("~/Projects/x")).toBe(join(homedir(), "Projects", "x"));
    expect(expandHomePath(" /tmp/x ")).toBe("/tmp/x");
  });
});

class QuietAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES };

  constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect(): Promise<AgentAvailability> {
    return { agentType: this.agentType, installed: false, binaryPath: null, acpAvailable: false, version: "none" };
  }

  public async discoverSessions() {
    return [];
  }

  public startOrContinueTurn(_opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    const resultPromise = Promise.resolve<TurnResult>({
      ok: false,
      nativeSessionId: null,
      outputText: "",
      summary: "",
      error: "not started in this test",
    });
    return { handle: { cancel: async () => undefined }, resultPromise };
  }
}

let handle: DaemonServerHandle | null = null;

afterEach(async () => {
  if (handle) {
    await handle.stop();
    handle = null;
  }
});

async function startServer() {
  const db = new ThinnyDatabase(":memory:");
  db.updateSettings({ language: "fr" });
  const orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false });
  const byokKeys = new MemoryByokKeyStore();
  const assistant = new AssistantSupervisor(orchestrator, { byokKeys });
  handle = await createDaemonServer({
    port: 0,
    writeDaemonJson: false,
    uiDir: "",
    orchestrator,
    assistant,
    secrets: new MemorySecretStore(),
    byokKeys,
    computerUseSocket: false,
  });
  return { baseUrl: handle.baseUrl, token: handle.token };
}

// The routes that add projects: what the reading of a folder answers, and what several adds answer.

describe("the routes of the detection of projects", () => {
  test("says the projects a folder holds, and which ones ThinnyTT knows already", async () => {
    const { baseUrl, token } = await startServer();
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    const first = await fetch(`${baseUrl}/api/projects/detect`, {
      method: "POST",
      headers,
      body: JSON.stringify({ path: at("nested") }),
    });
    expect(first.status).toBe(200);
    const found = (await first.json()) as {
      root: string;
      scanned: number;
      truncated: boolean;
      projects: Array<{ path: string; name: string; kinds: string[]; markers: string[]; known: boolean }>;
    };
    expect(found.root).toBe(at("nested"));
    // The root, its two folders, and what they hold: `dist` is read at the first level.
    expect(found.scanned).toBe(5);
    expect(found.truncated).toBe(false);
    expect(found.projects).toEqual([
      { path: at("nested/deep/omega"), name: "omega", kinds: ["node"], markers: ["package.json"], known: false },
      { path: at("nested/dist/y"), name: "y", kinds: ["node"], markers: ["package.json"], known: false },
    ]);

    const added = await fetch(`${baseUrl}/api/projects`, {
      method: "POST",
      headers,
      body: JSON.stringify({ path: at("nested/deep/omega") }),
    });
    expect(added.status).toBe(201);

    const again = await fetch(`${baseUrl}/api/projects/detect`, {
      method: "POST",
      headers,
      body: JSON.stringify({ path: at("nested") }),
    });
    expect(((await again.json()) as { projects: Array<{ known: boolean }> }).projects[0]?.known).toBe(true);
  });

  test("refuses a path that is empty, or that is not a folder, and answers nothing without the token", async () => {
    const { baseUrl, token } = await startServer();
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    const empty = await fetch(`${baseUrl}/api/projects/detect`, { method: "POST", headers, body: JSON.stringify({}) });
    expect(empty.status).toBe(400);
    expect(((await empty.json()) as { error: string }).error).toBe("Folder path is required");

    const missing = await fetch(`${baseUrl}/api/projects/detect`, {
      method: "POST",
      headers,
      body: JSON.stringify({ path: at("nowhere/here") }),
    });
    expect(missing.status).toBe(400);
    expect(((await missing.json()) as { error: string }).error).toBe("Folder not found");

    const file = await fetch(`${baseUrl}/api/projects/detect`, {
      method: "POST",
      headers,
      body: JSON.stringify({ path: at("delta/go.mod") }),
    });
    expect(file.status).toBe(400);

    const unauthenticated = await fetch(`${baseUrl}/api/projects/detect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: tree }),
    });
    expect(unauthenticated.status).toBe(401);
  });

  test("adds several projects one after the other, and says the folder that could not be", async () => {
    const { baseUrl, token } = await startServer();
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
    const nowhere = at("nowhere/here");

    const batch = await fetch(`${baseUrl}/api/projects/batch`, {
      method: "POST",
      headers,
      // A path twice is added once; what is not a path is left out.
      body: JSON.stringify({ paths: [at("delta"), nowhere, at("delta"), at("epsilon"), "", 7] }),
    });
    expect(batch.status).toBe(201);
    const answer = (await batch.json()) as {
      added: Array<{ path: string; name: string }>;
      failed: Array<{ path: string; error: string }>;
    };
    expect(answer.added.map((project) => project.name)).toEqual(["delta", "epsilon"]);
    expect(answer.failed).toEqual([{ path: nowhere, error: "Folder not found" }]);

    const listed = (await (
      await fetch(`${baseUrl}/api/projects`, { headers })
    ).json()) as { projects: Array<{ path: string; name: string }> };
    expect(listed.projects.map((project) => project.path).sort()).toEqual([at("delta"), at("epsilon")].sort());

    const empty = await fetch(`${baseUrl}/api/projects/batch`, {
      method: "POST",
      headers,
      body: JSON.stringify({ paths: [] }),
    });
    expect(empty.status).toBe(400);
    expect(((await empty.json()) as { error: string }).error).toBe("Project paths are required");

    const unauthenticated = await fetch(`${baseUrl}/api/projects/batch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paths: [at("eta")] }),
    });
    expect(unauthenticated.status).toBe(401);
  });
});
