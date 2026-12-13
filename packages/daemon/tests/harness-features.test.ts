import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_GOAL_MAX_ROUNDS } from "@thinnytt/shared";
import { ThinnyDatabase, SCHEDULE_RUNS_KEPT, buildSearchMatch, foldSearchText } from "../src/db";

let db: ThinnyDatabase | null = null;

afterEach(() => {
  db?.close();
  db = null;
});

function makeSession(database: ThinnyDatabase, title: string) {
  return database.createSession({
    projectId: null,
    projectName: "No project",
    agentType: "claude",
    cwd: "/tmp/probe",
    title,
    status: "idle",
  });
}

describe("Full tool output", () => {
  test("keeps a clipped tool output in a spill that only its own session can read", () => {
    db = new ThinnyDatabase(":memory:");
    const owner = makeSession(db, "Owner");
    const other = makeSession(db, "Other");

    const spill = db.addSpill({ sessionId: owner.id, content: "x".repeat(5000) });
    expect(spill.bytes).toBe(5000);

    db.addMessage({
      sessionId: owner.id,
      role: "tool",
      kind: "tool_call",
      content: "Tool: Bash",
      toolStatus: "success",
      toolOutput: "preview",
      spillId: spill.id,
      spillBytes: spill.bytes,
    });
    expect(db.listMessages(owner.id)[0]).toMatchObject({ toolOutput: "preview", spillId: spill.id, spillBytes: 5000 });

    // A call that completes later gets its spill through the same patch as its status.
    const call = db.addMessage({
      sessionId: owner.id,
      role: "tool",
      kind: "tool_call",
      content: "Tool: Bash",
      toolStatus: "running",
    });
    db.patchToolCall(call.id, { status: "success", output: "preview", spillId: spill.id, spillBytes: spill.bytes });
    expect(db.listMessages(owner.id)[1]).toMatchObject({ spillId: spill.id, spillBytes: 5000 });

    expect(db.getSpill(owner.id, spill.id)?.content).toHaveLength(5000);
    expect(db.getSpill(other.id, spill.id)).toBeNull();
    expect(db.getSpill(owner.id, "unknown")).toBeNull();
  });
});

describe("Session goal", () => {
  test("stores one goal per session and replaces it", () => {
    db = new ThinnyDatabase(":memory:");
    const session = makeSession(db, "Goal");
    expect(db.getSessionGoal(session.id)).toBeNull();
    expect(DEFAULT_GOAL_MAX_ROUNDS).toBe(10);

    const base = { sessionId: session.id, objective: "Ship the fix", createdAt: "2026-12-03T10:00:00.000Z" };
    db.upsertSessionGoal({ ...base, id: "g1", phase: "active", blockedReason: null, roundsStarted: 0, maxRounds: 10, updatedAt: base.createdAt });
    db.upsertSessionGoal({
      ...base,
      id: "g2",
      phase: "blocked",
      blockedReason: { code: "round-cap", message: "Plafond de tours atteint" },
      roundsStarted: 10,
      maxRounds: 10,
      updatedAt: "2026-12-03T11:00:00.000Z",
    });
    // The row keeps its first id: a goal has one stable identity for the life of the session.
    expect(db.getSessionGoal(session.id)).toMatchObject({
      id: "g1",
      phase: "blocked",
      roundsStarted: 10,
      blockedReason: { code: "round-cap", message: "Plafond de tours atteint" },
      updatedAt: "2026-12-03T11:00:00.000Z",
    });

    expect(db.deleteSessionGoal(session.id)).toBe(true);
    expect(db.getSessionGoal(session.id)).toBeNull();
    expect(db.deleteSessionGoal(session.id)).toBe(false);
  });
});

describe("Turn usage", () => {
  test("lists the usage of each turn in order with negative values clamped to zero", () => {
    db = new ThinnyDatabase(":memory:");
    const session = makeSession(db, "Usage");
    db.addTurnUsage(session.id, {
      inputTokens: 1200,
      outputTokens: 300,
      cacheReadTokens: 8000,
      cacheWriteTokens: 400,
      costUsd: 0.0123,
      model: "claude-sonnet-4-6",
      createdAt: "2026-12-03T10:00:00.000Z",
    });
    db.addTurnUsage(session.id, {
      inputTokens: -5,
      outputTokens: 90,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: -1,
      model: null,
      createdAt: "2026-12-03T10:05:00.000Z",
    });
    const usage = db.listTurnUsage(session.id);
    expect(usage.length).toBe(2);
    expect(usage[0]).toMatchObject({ inputTokens: 1200, cacheReadTokens: 8000, costUsd: 0.0123, model: "claude-sonnet-4-6" });
    expect(usage[1]).toMatchObject({ inputTokens: 0, outputTokens: 90, costUsd: null, model: null });
    expect(db.listTurnUsage("unknown")).toEqual([]);
  });
});

describe("Schedules", () => {
  test("round-trips a schedule and keeps only the most recent runs", () => {
    db = new ThinnyDatabase(":memory:");
    const record = {
      id: "sch-1",
      title: "Tests du matin",
      prompt: "Lance les tests et résume",
      agentType: "claude" as const,
      projectId: null,
      cwd: "/tmp/probe",
      timing: { kind: "weekly" as const, weekdays: [1, 5], time: "09:30" },
      target: "reuse" as const,
      enabled: true,
      sessionId: null,
      lastRunAt: null,
      nextRunAt: "2026-12-04T08:30:00.000Z",
      runCount: 0,
      createdAt: "2026-12-03T10:00:00.000Z",
      updatedAt: "2026-12-03T10:00:00.000Z",
    };
    db.upsertSchedule(record);
    expect(db.listSchedules()).toEqual([record]);

    db.upsertSchedule({ ...record, title: "Tests du soir", enabled: false, runCount: 3, updatedAt: "2026-12-03T11:00:00.000Z" });
    expect(db.getSchedule("sch-1")).toMatchObject({ title: "Tests du soir", enabled: false, runCount: 3, timing: record.timing });
    expect(db.getSchedule("missing")).toBeNull();

    for (let index = 0; index < SCHEDULE_RUNS_KEPT + 5; index++) {
      db.addScheduleRun({
        id: `run-${index}`,
        scheduleId: "sch-1",
        scheduledFor: `2026-12-${String(index + 1).padStart(2, "0")}T08:30:00.000Z`,
        sessionId: null,
        status: index % 2 === 0 ? "completed" : "failed",
        error: index % 2 === 0 ? null : "agent indisponible",
        createdAt: `2026-12-${String(index + 1).padStart(2, "0")}T08:30:05.000Z`,
      });
    }
    const runs = db.listScheduleRuns("sch-1");
    expect(runs.length).toBe(SCHEDULE_RUNS_KEPT);
    // Newest first, the oldest ones pruned.
    expect(runs[0]?.id).toBe(`run-${SCHEDULE_RUNS_KEPT + 4}`);
    expect(runs[1]).toMatchObject({ status: "failed", error: "agent indisponible" });

    expect(db.deleteSchedule("sch-1")).toBe(true);
    expect(db.listSchedules()).toEqual([]);
    expect(db.listScheduleRuns("sch-1")).toEqual([]);
  });
});

describe("Session search", () => {
  test("folds case and accents and quotes every word of the query as data", () => {
    expect(foldSearchText("Résumé Été")).toBe("resume ete");
    expect(buildSearchMatch("  resume   de la ")).toBe('"resume" "de" "la"');
    expect(buildSearchMatch('" OR 1=1 --')).toBe('"OR" "1=1"');
    expect(buildSearchMatch("  ")).toBeNull();
  });

  test("finds sessions by message text with an extract, then by title and summary", () => {
    db = new ThinnyDatabase(":memory:");
    const refacto = makeSession(db, "Refacto de la connexion");
    db.addMessage({ sessionId: refacto.id, role: "assistant", content: "Le test de connexion passe maintenant.", createdAt: "2026-12-03T10:00:00.000Z" });
    const bug = makeSession(db, "Bug de lisezmoi");
    db.addMessage({ sessionId: bug.id, role: "user", content: "Un résumé rapide du bug", createdAt: "2026-12-03T10:01:00.000Z" });
    db.addMessage({ sessionId: bug.id, role: "user", content: "Un résumé plus complet ensuite", createdAt: "2026-12-03T10:02:00.000Z" });
    const weekly = makeSession(db, "Resume de la semaine");
    db.updateSession(weekly.id, { lastSummary: "Point sur les tests" });
    const unrelated = makeSession(db, "Sans rapport");

    expect(db.searchSessions("   ")).toEqual([]);

    const byMessage = db.searchSessions("CONNEXION");
    expect(byMessage.map((r) => r.sessionId)).toEqual([refacto.id]);
    expect(byMessage[0]?.snippet).toBe("Le test de [[connexion]] passe maintenant.");

    // One extract per session: the most recent matching message. A session whose title or
    // summary matches shows that text instead.
    const resumes = db.searchSessions("resume");
    expect(resumes.map((r) => r.sessionId).sort()).toEqual([bug.id, weekly.id].sort());
    expect(resumes.find((r) => r.sessionId === bug.id)?.snippet).toContain("[[résumé]] plus complet");
    expect(resumes.find((r) => r.sessionId === weekly.id)?.snippet).toBe("Point sur les tests");

    // Every word must appear; the words need not be adjacent.
    expect(db.searchSessions("resume complet").map((r) => r.sessionId)).toEqual([bug.id]);
    expect(db.searchSessions("resume absent").map((r) => r.sessionId)).toEqual([]);
    expect(db.searchSessions("rapport")[0]?.sessionId).toBe(unrelated.id);
    expect(db.searchSessions("resume", 1).length).toBe(1);
  });

  test("upgrades a database created before the spill columns and the search index", () => {
    const dir = mkdtempSync(join(tmpdir(), "thinny-harness-migrate-"));
    const dbPath = join(dir, "legacy.sqlite");

    // A database as an earlier version wrote it: no spill columns, no index.
    const legacy = new Database(dbPath, { create: true });
    legacy.exec("CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE, default_agent TEXT NOT NULL, git_branch TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)");
    legacy.exec("CREATE TABLE sessions (id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id) ON DELETE SET NULL, project_name TEXT NOT NULL, agent_type TEXT NOT NULL, native_session_id TEXT, cwd TEXT NOT NULL, worktree_path TEXT, title TEXT NOT NULL, status TEXT NOT NULL, origin TEXT NOT NULL, last_summary TEXT NOT NULL DEFAULT '', mission_id TEXT, closed_at TEXT, archived_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)");
    legacy.exec("CREATE TABLE messages (id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, role TEXT NOT NULL, content TEXT NOT NULL, tool_name TEXT, tool_input TEXT, kind TEXT, tool_status TEXT, tool_output TEXT, tool_call_id TEXT, file_paths TEXT, duration_ms INTEGER, created_at TEXT NOT NULL)");
    legacy
      .query("INSERT INTO sessions (id, project_id, project_name, agent_type, native_session_id, cwd, worktree_path, title, status, origin, last_summary, mission_id, closed_at, archived_at, created_at, updated_at) VALUES (?, NULL, ?, ?, NULL, ?, NULL, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)")
      .run("legacy-sess-1", "LegacyProj", "claude", "/tmp/legacy", "Old session", "idle", "managed", "Saved before upgrade", "2026-11-01T10:00:00.000Z", "2026-11-01T10:00:00.000Z");
    legacy
      .query("INSERT INTO messages (id, session_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)")
      .run("m1", "legacy-sess-1", "assistant", "Ancien résumé de la session", "2026-11-01T10:05:00.000Z");
    legacy.close();

    db = new ThinnyDatabase(dbPath);
    const message = db.listMessages("legacy-sess-1")[0];
    expect(message).toMatchObject({ id: "m1", content: "Ancien résumé de la session" });
    expect(message?.spillId).toBeUndefined();
    expect(message?.spillBytes).toBeUndefined();
    expect(db.searchSessions("resume")[0]?.snippet).toBe("Ancien [[résumé]] de la session");

    // New rows are indexed by the triggers, and reopening does not index everything again.
    db.addMessage({ sessionId: "legacy-sess-1", role: "user", content: "Nouvelle étape" });
    db.close();
    db = new ThinnyDatabase(dbPath);
    expect(db.searchSessions("etape").map((r) => r.snippet)).toEqual(["Nouvelle [[étape]]"]);
    expect(db.searchSessions("resume").length).toBe(1);

    rmSync(dir, { recursive: true, force: true });
  });
});
