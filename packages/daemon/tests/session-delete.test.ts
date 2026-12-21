import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ScheduleRecord, ServerEvent, SessionRecord, SessionStatus, UsageReport } from "@thinnytt/shared";
import type { DiscoveredSession } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import type { RecoveryPlan } from "../src/turn-recovery";
import { startQuietServer, type QuietServer } from "./support/quietServer";

const AT = "2026-12-18T10:00:00.000Z";
const USAGE_MONTH = "/api/usage?month=2026-12";

describe("deleting a session", () => {
  let server: QuietServer | null = null;
  afterEach(async () => {
    await server?.stop();
    server = null;
  });

  /** A session of a project that an agent still holds, with one message. */
  const make = async (status: SessionStatus = "error"): Promise<{ recordId: string; path: string; session: SessionRecord }> => {
    server = await startQuietServer();
    const { record, path } = server.project("delta");
    const session = server.db.createSession({
      projectId: record.id,
      projectName: record.name,
      agentType: "claude",
      nativeSessionId: "native-1",
      cwd: path,
      title: "Cut order",
      status,
      origin: "discovered",
    });
    server.db.addMessage({ sessionId: session.id, role: "user", content: "Do the thing" });
    return { recordId: record.id, path, session };
  };

  /** What the agent says again of the session the base holds, under the folder given. */
  const seenAgain = (cwd: string): DiscoveredSession => ({
    agentType: "claude",
    nativeSessionId: "native-1",
    cwd,
    title: "Seen in the agent",
    status: "idle",
    lastSummary: "",
    createdAt: AT,
    updatedAt: AT,
    archivedAt: null,
  });

  /** A scheduled task that reuses the session given. */
  const scheduleReusing = (recordId: string, sessionId: string): ScheduleRecord => ({
    id: "sch-1",
    title: "Briefing",
    prompt: "Recap",
    agentType: "claude",
    projectId: recordId,
    cwd: null,
    timing: { kind: "daily", time: "07:26" },
    target: "reuse",
    enabled: true,
    sessionId,
    lastRunAt: null,
    nextRunAt: null,
    runCount: 0,
    createdAt: AT,
    updatedAt: AT,
  });

  test("deletes a session and its conversation, and knows it no more", async () => {
    const { session } = await make();
    expect((await server!.call("DELETE", `/api/sessions/${session.id}`)).status).toBe(200);
    expect(server!.db.getSession(session.id)).toBeNull();
    expect(server!.db.listMessages(session.id)).toEqual([]);
    expect((await server!.call("DELETE", `/api/sessions/${session.id}`)).status).toBe(404);
    expect((await server!.call("GET", `/api/sessions/${session.id}`)).status).toBe(404);
    expect((await server!.call("DELETE", "/api/sessions/no-such-session")).status).toBe(404);
  });

  test("keeps a session its agent still holds out of a new reading", async () => {
    const { session, path } = await make();
    server!.adapters.claude!.discoverSessions = async () => [seenAgain(path)];

    await server!.orchestrator.discoverExternalSessions();
    // A reading keeps the title ThinnyTT already holds: it says the session is the one of the agent.
    const seen = server!.db.getSessionByNativeId("claude", "native-1");
    expect(seen?.id).toBe(session.id);

    expect((await server!.call("DELETE", `/api/sessions/${seen!.id}`)).status).toBe(200);
    await server!.orchestrator.discoverExternalSessions();
    expect(server!.db.getSessionByNativeId("claude", "native-1")).toBeNull();
  });

  test("keeps a session the owner deleted while a reading was waiting out of that reading", async () => {
    const { session } = await make();
    // The agent holds the session under a folder no project claims yet: the reading asks git before it writes.
    const folder = mkdtempSync(join(tmpdir(), "thinny-delete-reading-"));
    try {
      server!.adapters.claude!.discoverSessions = async () => [seenAgain(folder)];
      const db = server!.db;
      const upsertProject = db.upsertProject.bind(db);
      // The owner deletes the session while the reading waits: right before the reading writes.
      db.upsertProject = ((input: Parameters<ThinnyDatabase["upsertProject"]>[0]) => {
        void server!.orchestrator.deleteSession(session.id);
        return upsertProject(input);
      }) as ThinnyDatabase["upsertProject"];

      await server!.orchestrator.discoverExternalSessions();
      expect(db.getSessionByNativeId("claude", "native-1")).toBeNull();
      // The reading wrote nothing of the agent: the default adapter of ZCode may read the real Mac.
      expect(db.listSessions({ agentType: "claude" })).toEqual([]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  test("ignores what the agent still says of a session the owner deleted", async () => {
    const { session, path } = await make();
    await server!.call("DELETE", `/api/sessions/${session.id}`);
    // The conversation is opened again in the agent, which tells the daemon its turn is over.
    const res = await server!.call("POST", "/hooks/agent", { agentType: "claude", session_id: "native-1", cwd: path, event: "stop", message: "Done" });

    // The agent is answered, so it does not repeat itself, but nothing is written.
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, ignored: "session_deleted" });
    expect(server!.db.getSessionByNativeId("claude", "native-1")).toBeNull();
    expect(server!.db.listSessions({})).toEqual([]);
  });

  test("drops the promise to run a cut order again when its session is deleted meanwhile", async () => {
    const { session } = await make();
    const orchestrator = server!.orchestrator;
    // The promise the daemon keeps for an order the network cut, due as soon as the Mac is awake.
    const recoveries = (orchestrator as unknown as { recoveries: Map<string, { order: string; plan: RecoveryPlan }> }).recoveries;
    recoveries.set(session.id, { order: "Do the thing", plan: { when: "awake", at: null, kind: "network" } });
    // The Mac is asked whether a run may start: the owner deletes the session at that very moment.
    orchestrator.awake.mayStart = async () => {
      void orchestrator.deleteSession(session.id);
      return { ok: true, reason: null };
    };

    await expect(orchestrator.settleRecoveries()).resolves.toBe(0);
    expect(recoveries.size).toBe(0);
    expect(server!.db.listSessions({})).toEqual([]);
  });

  test.each(["running", "waiting_approval"] as const)("refuses a session that is %s, and keeps it", async (status) => {
    const { session } = await make(status);
    const res = await server!.call("DELETE", `/api/sessions/${session.id}`);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code?: string }).code).toBe("session_running");
    expect(server!.db.getSession(session.id)?.status).toBe(status);
  });

  test("unlinks the scheduled task, its runs and the action that pointed at the session", async () => {
    const { recordId, session } = await make();
    const schedule = scheduleReusing(recordId, session.id);
    server!.db.upsertSchedule(schedule);
    server!.db.addScheduleRun({ id: "run-1", scheduleId: schedule.id, scheduledFor: AT, sessionId: session.id, status: "completed", error: null, createdAt: AT });
    const action = server!.db.createProjectAction({ projectId: recordId, title: "Ship it", status: "doing", sessionId: session.id });

    await server!.call("DELETE", `/api/sessions/${session.id}`);
    // The task stays, ready to run in a session it will open itself.
    expect(server!.db.getSchedule(schedule.id)?.sessionId).toBeNull();
    expect(server!.db.listScheduleRuns(schedule.id)[0]?.sessionId).toBeNull();
    expect(server!.db.getProjectAction(action.id)).toMatchObject({ status: "doing", sessionId: null });
  });

  test("tells the listeners that the session is gone, with the task and the action it unlinked", async () => {
    const { recordId, session } = await make();
    const events: ServerEvent[] = [];
    server!.orchestrator.onEvent((event) => events.push(event));
    server!.db.upsertSchedule(scheduleReusing(recordId, session.id));
    const action = server!.db.createProjectAction({ projectId: recordId, title: "Ship it", sessionId: session.id });

    await server!.call("DELETE", `/api/sessions/${session.id}`);
    expect(events.filter((event) => event.type === "session.deleted").map((event) => event.payload)).toEqual([{ id: session.id }]);
    expect(events.some((event) => event.type === "schedule.updated" && event.payload.id === "sch-1" && event.payload.sessionId === null)).toBe(true);
    expect(events.some((event) => event.type === "project_action.updated" && event.payload.id === action.id && event.payload.sessionId === null)).toBe(true);
  });

  test("the deletion of a child announces its mother again, with the count less one", async () => {
    server = await startQuietServer();
    const { record, path } = server.project("delta");
    const db = server.db;
    const mother = db.createSession({ projectId: record.id, projectName: record.name, agentType: "claude", nativeSessionId: "native-m", cwd: path, title: "The mother", origin: "discovered" });
    db.createSession({ projectId: record.id, projectName: record.name, agentType: "claude", nativeSessionId: "native-c", cwd: path, title: "The child", origin: "discovered", parentSessionId: mother.id });
    const events: ServerEvent[] = [];
    server.orchestrator.onEvent((event) => events.push(event));

    expect((await server.call("DELETE", `/api/sessions/${db.getSessionByNativeId("claude", "native-c")!.id}`)).status).toBe(200);
    const motherUpdates = events
      .filter((event) => event.type === "session.updated")
      .map((event) => event.payload as SessionRecord);
    expect(motherUpdates.map((session) => [session.id, session.subagentCount])).toEqual([[mother.id, 0]]);

    // The deletion of a mother with her family announces none of them again.
    const second = db.createSession({ projectId: record.id, projectName: record.name, agentType: "claude", nativeSessionId: "native-m2", cwd: path, title: "The second mother", origin: "discovered" });
    db.createSession({ projectId: record.id, projectName: record.name, agentType: "claude", nativeSessionId: "native-c2", cwd: path, title: "The second child", origin: "discovered", parentSessionId: second.id });
    events.length = 0;
    expect((await server.call("DELETE", `/api/sessions/${second.id}`)).status).toBe(200);
    expect(events.filter((event) => event.type === "session.updated")).toEqual([]);
    expect(db.getSession(second.id)).toBeNull();
  });

  test("keeps what the session cost in the figures of the usage, under its name", async () => {
    const { session } = await make();
    server!.db.addTurnUsage(session.id, { inputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.5, model: "glm", createdAt: AT });
    const before = (await (await server!.call("GET", USAGE_MONTH)).json()) as UsageReport;
    expect(before.spentUsd).toBe(0.5);

    await server!.call("DELETE", `/api/sessions/${session.id}`);
    const after = (await (await server!.call("GET", USAGE_MONTH)).json()) as UsageReport;
    expect(after.spentUsd).toBe(0.5);
    expect(after.totalTurns).toBe(1);
    expect(after.entries[0]).toMatchObject({ kind: "session", sessionId: null, title: "Cut order", agentType: "claude", status: "deleted", costUsd: 0.5 });
  });
});

describe("a base written before the session could be deleted", () => {
  test("is opened, and keeps its costs when a session goes", () => {
    const dir = mkdtempSync(join(tmpdir(), "thinny-old-base-"));
    const path = join(dir, "thinny.db");
    try {
      const first = new ThinnyDatabase(path);
      const project = first.upsertProject({ name: "delta", path: dir, defaultAgent: "claude", gitBranch: null });
      const session = first.createSession({ projectId: project.id, projectName: "delta", agentType: "claude", cwd: dir, title: "Old session" });
      first.addTurnUsage(session.id, { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.25, model: "glm", createdAt: AT });
      const dbPath = first.dbPath;
      first.close();

      // The table as the code before wrote it: a row of usage goes with its session.
      const raw = new Database(path);
      raw.exec(`
        CREATE TABLE turn_usage_before (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
          input_tokens INTEGER NOT NULL,
          output_tokens INTEGER NOT NULL,
          cache_read_tokens INTEGER NOT NULL DEFAULT 0,
          cache_write_tokens INTEGER NOT NULL DEFAULT 0,
          cost_usd REAL,
          model TEXT,
          created_at TEXT NOT NULL
        );
        INSERT INTO turn_usage_before SELECT id, session_id, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, model, created_at FROM turn_usage;
        DROP TABLE turn_usage;
        ALTER TABLE turn_usage_before RENAME TO turn_usage;
      `);
      raw.close();

      const reopened = new ThinnyDatabase(dbPath);
      try {
        expect(reopened.getSession(session.id)?.title).toBe("Old session");
        expect(reopened.deleteSession(session.id)).toEqual([session.id]);
        const range = { startIso: "2026-12-01T00:00:00.000Z", endIso: "2027-01-01T00:00:00.000Z" };
        expect(reopened.listTurnUsageWithSessions(range.startIso, range.endIso)[0]).toMatchObject({
          sessionId: null,
          sessionTitle: "Old session",
          agentType: "claude",
          sessionStatus: "deleted",
          costUsd: 0.25,
        });
      } finally {
        reopened.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
