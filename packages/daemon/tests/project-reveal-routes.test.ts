import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { AssistantSupervisor } from "../src/assistant";
import { ThinnyOrchestrator } from "../src/orchestrator";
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

describe("the route that shows the folder of a project in the Finder", () => {
  const handles: DaemonServerHandle[] = [];
  const dirs: string[] = [];
  let orchestrator: ThinnyOrchestrator | null = null;

  afterEach(async () => {
    for (const handle of handles.splice(0)) await handle.stop();
    if (orchestrator) {
      await orchestrator.shutdown();
      orchestrator = null;
    }
    while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
  });

  /** A daemon whose Finder is a list: a test never opens a window of the Mac. */
  async function startServer() {
    const shown: string[] = [];
    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: new QuietAdapter("claude"), hermes: new QuietAdapter("hermes") },
      revealInFinder: async (path) => {
        shown.push(path);
      },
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

    // Two projects with a folder of their own, and one whose folder is gone.
    const root = mkdtempSync(join(tmpdir(), "thinny-project-reveal-"));
    dirs.push(root);
    const alphaFolder = join(root, "alpha");
    const betaFolder = join(root, "beta");
    mkdirSync(alphaFolder);
    mkdirSync(betaFolder);
    const goneFolder = join(root, "gone");
    const alpha = db.upsertProject({ name: "alpha", path: alphaFolder, defaultAgent: "claude", gitBranch: null });
    db.upsertProject({ name: "beta", path: betaFolder, defaultAgent: "claude", gitBranch: null });
    const gone = db.upsertProject({ name: "gone", path: goneFolder, defaultAgent: "claude", gitBranch: null });
    return { baseUrl: handle.baseUrl, headers, shown, alpha, gone, alphaFolder, betaFolder, goneFolder };
  }

  const call = (baseUrl: string, headers: Record<string, string>, method: string, path: string) =>
    fetch(`${baseUrl}${path}`, { method, headers });

  test("shows the folder of the project that was asked for, and no other", async () => {
    const { baseUrl, headers, shown, alpha, alphaFolder } = await startServer();
    const res = await call(baseUrl, headers, "POST", `/api/projects/${alpha.id}/reveal`);
    expect(res.status).toBe(200);
    expect((await res.json()) as { path: string; existed: boolean }).toEqual({ path: alphaFolder, existed: true });
    expect(shown).toEqual([alphaFolder]);
  });

  test("the id alone names the folder: a path written in the request changes nothing", async () => {
    const { baseUrl, headers, shown, alpha, alphaFolder, betaFolder } = await startServer();
    const res = await call(baseUrl, headers, "POST", `/api/projects/${alpha.id}/reveal?path=${encodeURIComponent(betaFolder)}`);
    expect(res.status).toBe(200);
    expect(shown).toEqual([alphaFolder]);
  });

  test("a project that is not known is not found, and nothing is shown", async () => {
    const { baseUrl, headers, shown } = await startServer();
    const res = await call(baseUrl, headers, "POST", "/api/projects/no-such-project/reveal");
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe("Project not found");
    expect(shown).toEqual([]);
  });

  test("a project whose folder is gone is said with its path, and the Finder is not asked", async () => {
    const { baseUrl, headers, shown, gone, goneFolder } = await startServer();
    const res = await call(baseUrl, headers, "POST", `/api/projects/${gone.id}/reveal`);
    expect(res.status).toBe(410);
    expect((await res.json()) as { error: string; path: string }).toEqual({ error: "Folder not found", path: goneFolder });
    expect(shown).toEqual([]);
  });

  test("reading the route shows nothing: it is not one", async () => {
    const { baseUrl, headers, shown, alpha } = await startServer();
    const res = await call(baseUrl, headers, "GET", `/api/projects/${alpha.id}/reveal`);
    expect(res.status).toBe(404);
    expect(shown).toEqual([]);
  });

  test("a request without the token of the daemon is refused before anything is shown", async () => {
    const { baseUrl, shown, alpha } = await startServer();
    const res = await call(baseUrl, { "Content-Type": "application/json" }, "POST", `/api/projects/${alpha.id}/reveal`);
    expect(res.status).toBe(401);
    expect(shown).toEqual([]);
  });
});
