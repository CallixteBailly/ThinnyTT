import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType, type ServerEvent, type SessionRecord } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";

class ControlledStreamingAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES };
  private emitDeltaFn: ((delta: string) => void) | null = null;
  private finishFn: ((result: TurnResult) => void) | null = null;

  constructor(agentType: AgentType) {
    this.agentType = agentType;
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

  public async discoverSessions() {
    return [];
  }

  public pushDelta(delta: string): void {
    this.emitDeltaFn?.(delta);
  }

  public completeTurn(result: TurnResult): void {
    this.finishFn?.(result);
  }

  public startOrContinueTurn(opts: StartTurnOptions): {
    handle: TurnHandle;
    resultPromise: Promise<TurnResult>;
  } {
    this.emitDeltaFn = (delta) => opts.callbacks.onDelta?.(delta);
    const resultPromise = new Promise<TurnResult>((resolve) => {
      this.finishFn = resolve;
    });
    return {
      handle: {
        cancel: async () => {
          this.finishFn?.({
            ok: false,
            cancelled: true,
            nativeSessionId: opts.nativeSessionId,
            outputText: "",
            summary: "Cancelled",
          });
        },
      },
      resultPromise,
    };
  }
}

let orchestrator: ThinnyOrchestrator | null = null;
const tempDirs: string[] = [];

afterEach(async () => {
  if (orchestrator) {
    await orchestrator.shutdown();
    orchestrator = null;
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Session progressText streaming, throttling, and DB migration", () => {
  test("populates progressText from stream deltas, throttles emits, caps at 200 chars, and clears on completion", async () => {
    const adapter = new ControlledStreamingAdapter("claude");
    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: adapter },
    });
    await orchestrator.init();

    const progressUpdates: SessionRecord[] = [];
    orchestrator.onEvent((ev: ServerEvent) => {
      if (ev.type === "session.updated" && ev.payload.progressText) {
        progressUpdates.push(ev.payload);
      }
    });

    const created = await orchestrator.createSession({
      cwd: "/tmp/progress-demo",
      agentType: "claude",
      prompt: "Analyze repository",
    });

    // First delta emits immediately (leading edge)
    adapter.pushDelta("Reading project files... ");
    const afterFirst = db.getSession(created.session.id)!;
    expect(afterFirst.status).toBe("running");
    expect(afterFirst.progressText).toBe("Reading project files...");
    expect(afterFirst.lastActivityAt).not.toBeNull();
    expect(progressUpdates.length).toBe(1);

    // Rapid burst of deltas within 500ms must be throttled
    adapter.pushDelta("Parsing AST ");
    adapter.pushDelta("Running checks ");
    adapter.pushDelta("x".repeat(250) + " TAIL_MARKER");
    expect(progressUpdates.length).toBe(1);

    // Wait for trailing throttle window (500ms) to flush latest trimmed 200-char tail
    await Bun.sleep(560);
    expect(progressUpdates.length).toBe(2);
    const afterThrottle = db.getSession(created.session.id)!;
    expect(afterThrottle.progressText).not.toBeNull();
    expect(afterThrottle.progressText!.length).toBeLessThanOrEqual(200);
    expect(afterThrottle.progressText!.endsWith("TAIL_MARKER")).toBe(true);

    // Complete turn: progressText cleared, lastSummary preserved, lastActivityAt updated
    const activityBeforeComplete = afterThrottle.lastActivityAt!;
    await Bun.sleep(10);
    adapter.completeTurn({
      ok: true,
      nativeSessionId: "c-prog-1",
      outputText: "All checks passed cleanly.",
      summary: "All checks passed cleanly.",
    });

    const result = await created.turnPromise!;
    expect(result.ok).toBe(true);

    const finished = db.getSession(created.session.id)!;
    expect(finished.status).toBe("completed");
    expect(finished.progressText).toBeNull();
    expect(finished.lastSummary).toBe("All checks passed cleanly.");
    expect(finished.lastActivityAt).not.toBeNull();
    expect(finished.lastActivityAt! >= activityBeforeComplete).toBe(true);
  });

  test("safely migrates an existing database lacking progress_text and last_activity_at columns without data loss", () => {
    const dir = mkdtempSync(join(tmpdir(), "thinny-migrate-test-"));
    tempDirs.push(dir);
    const dbPath = join(dir, "legacy.sqlite");

    // Create a legacy database using the pre-migration sessions table
    const legacy = new Database(dbPath, { create: true });
    legacy.exec(`
      CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE,
        default_agent TEXT NOT NULL,
        git_branch TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
        project_name TEXT NOT NULL,
        agent_type TEXT NOT NULL,
        native_session_id TEXT,
        cwd TEXT NOT NULL,
        worktree_path TEXT,
        title TEXT NOT NULL,
        status TEXT NOT NULL,
        origin TEXT NOT NULL,
        last_summary TEXT NOT NULL DEFAULT '',
        mission_id TEXT,
        closed_at TEXT,
        archived_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    legacy
      .query(
        `INSERT INTO sessions (
          id, project_id, project_name, agent_type, native_session_id,
          cwd, worktree_path, title, status, origin, last_summary,
          mission_id, closed_at, archived_at, created_at, updated_at
        ) VALUES (?, NULL, ?, ?, NULL, ?, NULL, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)`,
      )
      .run(
        "legacy-sess-1",
        "LegacyProj",
        "claude",
        "/tmp/legacy",
        "Old session",
        "idle",
        "managed",
        "Saved before upgrade",
        "2026-11-01T10:00:00.000Z",
        "2026-11-01T10:00:00.000Z",
      );
    legacy.close();

    // Opening with ThinnyDatabase must add columns without losing the row
    const upgraded = new ThinnyDatabase(dbPath);
    try {
      const existing = upgraded.getSession("legacy-sess-1");
      expect(existing).not.toBeNull();
      expect(existing!.title).toBe("Old session");
      expect(existing!.lastSummary).toBe("Saved before upgrade");
      expect(existing!.progressText).toBeNull();
      expect(existing!.lastActivityAt).toBeNull();

      const updated = upgraded.updateSession("legacy-sess-1", {
        status: "running",
        progressText: "Migrated progress",
      });
      expect(updated?.progressText).toBe("Migrated progress");
      expect(updated?.lastActivityAt).not.toBeNull();
    } finally {
      upgraded.close();
    }
  });
});
