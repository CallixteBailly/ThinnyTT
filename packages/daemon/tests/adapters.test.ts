import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClaudeAdapter } from "../src/adapters/claude";
import { HermesAdapter } from "../src/adapters/hermes";
import { ZCodeAdapter } from "../src/adapters/zcode";
import { readBinaryVersion, resolveBinaryPath } from "../src/adapters/types";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "thinny-adapters-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("External agent read-only discovery", () => {
  test("ClaudeAdapter discovers sessions and loads transcript messages from JSONL", async () => {
    const root = createTempDir();
    const projectDir = join(root, "-tmp-demo-project");
    mkdirSync(projectDir, { recursive: true });

    const jsonlPath = join(projectDir, "claude-sess-1.jsonl");
    const lines = [
      JSON.stringify({
        type: "user",
        sessionId: "claude-sess-1",
        cwd: "/tmp/demo-project",
        timestamp: "2026-12-01T09:00:00.000Z",
        message: { content: "Add dark mode support to settings" },
      }),
      JSON.stringify({
        type: "assistant",
        sessionId: "claude-sess-1",
        cwd: "/tmp/demo-project",
        timestamp: "2026-12-01T09:01:00.000Z",
        message: {
          content: [
            { type: "tool_use", name: "Edit", input: { file: "settings.ts" } },
            { type: "text", text: "Dark mode option has been added." },
          ],
        },
      }),
    ];
    writeFileSync(jsonlPath, `${lines.join("\n")}\n`, "utf8");

    const adapter = new ClaudeAdapter({ projectsDir: root });
    const discovered = await adapter.discoverSessions();
    expect(discovered.length).toBe(1);
    expect(discovered[0]!.nativeSessionId).toBe("claude-sess-1");
    expect(discovered[0]!.cwd).toBe("/tmp/demo-project");
    expect(discovered[0]!.title).toContain("Add dark mode support");
    expect(discovered[0]!.lastSummary).toContain("Dark mode option");

    const messages = await adapter.loadDiscoveredMessages("claude-sess-1", "/tmp/demo-project");
    expect(messages.length).toBe(3);
    expect(messages[0]!.role).toBe("user");
    expect(messages[1]!.role).toBe("tool");
    expect(messages[2]!.role).toBe("assistant");
  });

  test("ZCodeAdapter reads db.sqlite strictly read-only and filters deleted sessions", async () => {
    const root = createTempDir();
    const dbPath = join(root, "db.sqlite");
    const fixtureDb = new Database(dbPath, { create: true });
    fixtureDb.exec(`
      CREATE TABLE session (
        id TEXT PRIMARY KEY,
        directory TEXT,
        title TEXT,
        time_created INTEGER,
        time_updated INTEGER,
        time_archived INTEGER,
        time_deleted INTEGER,
        last_outcome TEXT
      );
    `);
    fixtureDb
      .query(
        `INSERT INTO session VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run("zc-active", "/tmp/repo-z", "Refactor auth", 1764580000000, 1764580500000, null, null, "success");
    fixtureDb
      .query(
        `INSERT INTO session VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run("zc-deleted", "/tmp/repo-z", "Old deleted", 1764580000000, 1764580500000, null, 1764580600000, "ok");
    fixtureDb.close();

    const adapter = new ZCodeAdapter({ dbPath });
    const discovered = await adapter.discoverSessions();
    expect(discovered.length).toBe(1);
    expect(discovered[0]!.nativeSessionId).toBe("zc-active");
    expect(discovered[0]!.title).toBe("Refactor auth");
    expect(discovered[0]!.status).toBe("completed");
  });

  /** A ZCode base holding the given sessions: their id and the outcome of their last turn. */
  function createZCodeBase(root: string, rows: Array<[id: string, outcome: string | null]>): string {
    const dbPath = join(root, "db.sqlite");
    const fixtureDb = new Database(dbPath, { create: true });
    fixtureDb.exec(`
      CREATE TABLE session (
        id TEXT PRIMARY KEY,
        directory TEXT,
        title TEXT,
        time_created INTEGER,
        time_updated INTEGER,
        time_archived INTEGER,
        time_deleted INTEGER,
        last_outcome TEXT
      );
    `);
    const insert = fixtureDb.query(`INSERT INTO session VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    rows.forEach(([id, outcome], index) => {
      insert.run(id, "/tmp/repo-z", `Session ${id}`, 1764580000000 + index, 1764580500000 + index, null, null, outcome);
    });
    fixtureDb.close();
    return dbPath;
  }

  /** A ZCode base as the current one writes a turn: a message per step, its parts in order. */
  function createZCodeTurnBase(
    root: string,
    rows: Array<[id: string, outcome: string | null, updatedAt: number, parent?: string]>,
  ): string {
    const dbPath = join(root, "db.sqlite");
    const fixtureDb = new Database(dbPath, { create: true });
    fixtureDb.exec(`
      CREATE TABLE session (
        id TEXT PRIMARY KEY,
        directory TEXT,
        title TEXT,
        time_created INTEGER,
        time_updated INTEGER,
        time_archived INTEGER,
        time_deleted INTEGER,
        last_outcome TEXT,
        parent_id TEXT
      );
      CREATE TABLE message (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        time_created INTEGER NOT NULL,
        time_updated INTEGER NOT NULL,
        data TEXT NOT NULL,
        sequence INTEGER
      );
      CREATE TABLE part (
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        time_created INTEGER NOT NULL,
        time_updated INTEGER NOT NULL,
        data TEXT NOT NULL,
        sequence INTEGER
      );
      CREATE TABLE session_input (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        delivery TEXT NOT NULL,
        payload TEXT NOT NULL,
        admitted_sequence INTEGER NOT NULL,
        promoted_sequence INTEGER,
        promoted_message_id TEXT,
        status TEXT NOT NULL,
        status_reason TEXT,
        time_created INTEGER NOT NULL,
        time_updated INTEGER NOT NULL
      );
    `);
    const insert = fixtureDb.query(`INSERT INTO session VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    rows.forEach(([id, outcome, updatedAt, parent], index) => {
      insert.run(id, "/tmp/repo-z", `Session ${id}`, 1764580000000 + index, updatedAt, null, null, outcome, parent ?? null);
    });
    fixtureDb.close();
    return dbPath;
  }

  interface TurnPart {
    type: string;
    reason?: string;
    status?: string;
    text?: string;
    /** Of a tool call: the tool, its id at the agent, what it was given and what it answered. */
    tool?: string;
    callID?: string;
    input?: unknown;
    output?: unknown;
    error?: string;
    /** When the tool call began and ended, in milliseconds. */
    start?: number;
    end?: number;
    /** When ZCode wrote the part, when it is not the moment of its message. */
    at?: number;
    /** A part written for the model alone, as the reminders are. */
    synthetic?: boolean;
  }

  function addTurnMessage(
    db: Database,
    sessionId: string,
    message: {
      id: string;
      role: "user" | "assistant";
      at: number;
      error?: unknown;
      /** A message written for the model alone, as the reminders are: kept out of the transcript. */
      hidden?: boolean;
      parts: TurnPart[];
    },
  ): void {
    const semantics = message.hidden
      ? { kind: "system_reminder", transcriptVisibility: "hidden", uiVisibility: "hidden" }
      : { kind: message.role === "user" ? "user_prompt" : "assistant_response", transcriptVisibility: "visible", uiVisibility: "visible" };
    const data = {
      role: message.role,
      semantics,
      ...(message.hidden ? { synthetic: true, visibility: "model-only" } : {}),
      ...(message.error === undefined ? {} : { error: message.error }),
    };
    db.query(`INSERT INTO message VALUES (?, ?, ?, ?, ?, ?)`).run(message.id, sessionId, message.at, message.at, JSON.stringify(data), 0);
    const insertPart = db.query(`INSERT INTO part VALUES (?, ?, ?, ?, ?, ?, ?)`);
    message.parts.forEach((part, sequence) => {
      const time = { start: part.start, end: part.end };
      // A tool call carries its times in its state; a reasoning, at its own level, as ZCode writes them.
      const state = part.tool === undefined ? {} : { status: part.status, input: part.input, output: part.output, error: part.error, time };
      const fields = {
        type: part.type,
        ...(part.reason === undefined ? {} : { reason: part.reason }),
        ...(part.text === undefined ? {} : { text: part.text }),
        ...(part.tool === undefined ? {} : { tool: part.tool, callID: part.callID, state }),
        ...(part.tool === undefined && (part.start !== undefined || part.end !== undefined) ? { time } : {}),
        ...(part.synthetic ? { synthetic: true, metadata: { visibility: "model-only", runtimeMessage: { source: "todo_reminder" } } } : {}),
      };
      const writtenAt = part.at ?? message.at + sequence;
      insertPart.run(`${message.id}-${sequence}`, message.id, sessionId, writtenAt, writtenAt, JSON.stringify(fields), sequence);
    });
  }

  test("ZCodeAdapter reads an outcome by its whole words: a turn the user interrupted is not a failure", async () => {
    // "interrupted" holds "err": read as a substring, every session the user had stopped showed as failed.
    const root = createTempDir();
    const dbPath = createZCodeBase(root, [
      ["zc-interrupted", "interrupted"],
      ["zc-error", "error"],
      ["zc-failed", "FAILED"],
      ["zc-completed", "completed"],
      ["zc-unknown", "a wording yet unknown"],
      ["zc-none", null],
    ]);

    const discovered = await new ZCodeAdapter({ dbPath }).discoverSessions();
    const statusOf = (id: string) => discovered.find((s) => s.nativeSessionId === id)?.status;
    expect(statusOf("zc-interrupted")).toBe("idle");
    expect(statusOf("zc-error")).toBe("error");
    expect(statusOf("zc-failed")).toBe("error");
    expect(statusOf("zc-completed")).toBe("completed");
    expect(statusOf("zc-unknown")).toBe("idle");
    expect(statusOf("zc-none")).toBe("idle");
    // No table of messages here (an older base): the bare outcome remains, and nothing is lost.
    expect(discovered.find((s) => s.nativeSessionId === "zc-error")?.lastSummary).toBe("Outcome: error");
  });

  test("ZCodeAdapter says why a session failed: the error its provider returned, not a bare outcome", async () => {
    const root = createTempDir();
    const dbPath = join(root, "db.sqlite");
    const fixtureDb = new Database(dbPath, { create: true });
    fixtureDb.exec(`
      CREATE TABLE session (
        id TEXT PRIMARY KEY,
        directory TEXT,
        title TEXT,
        time_created INTEGER,
        time_updated INTEGER,
        time_archived INTEGER,
        time_deleted INTEGER,
        last_outcome TEXT
      );
      CREATE TABLE message (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        time_created INTEGER NOT NULL,
        data TEXT NOT NULL
      );
    `);
    const insertSession = fixtureDb.query(`INSERT INTO session VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    insertSession.run("zc-quota", "/tmp/repo-z", "Fix aggregation scope", 1764580000000, 1764580500000, null, null, "error");
    insertSession.run("zc-no-reason", "/tmp/repo-z", "Older failure", 1764580000000, 1764580500000, null, null, "error");
    insertSession.run("zc-stopped", "/tmp/repo-z", "Stopped by hand", 1764580000000, 1764580500000, null, null, "interrupted");
    const insertMessage = fixtureDb.query(`INSERT INTO message VALUES (?, ?, ?, ?)`);
    insertMessage.run(
      "m-replayed",
      "zc-quota",
      1764580400000,
      JSON.stringify({ role: "assistant", error: { data: { message: "A first attempt, then replayed" } } }),
    );
    insertMessage.run(
      "m-quota",
      "zc-quota",
      1764580500000,
      JSON.stringify({
        role: "assistant",
        error: {
          name: "AiSdkModelAdapterError",
          data: {
            message:
              "[1308][Usage limit reached for 5 hour. Your limit will reset at 2026-01-02 00:42:49][202601011605020e394241535d84385]",
            code: "model_rate_limited",
          },
        },
      }),
    );
    insertMessage.run(
      "m-stopped",
      "zc-stopped",
      1764580500000,
      JSON.stringify({ role: "assistant", error: { data: { message: "Model request was cancelled." } } }),
    );
    fixtureDb.close();

    const discovered = await new ZCodeAdapter({ dbPath }).discoverSessions();
    const rowOf = (id: string) => discovered.find((s) => s.nativeSessionId === id);
    // The last error of the session, without the request id the provider ends it with.
    expect(rowOf("zc-quota")?.status).toBe("error");
    expect(rowOf("zc-quota")?.lastSummary).toBe(
      "Error: [1308][Usage limit reached for 5 hour. Your limit will reset at 2026-01-02 00:42:49]",
    );
    expect(rowOf("zc-no-reason")?.lastSummary).toBe("Outcome: error");
    // A session the user stopped did not fail: the request cancelled for it is not a reason to show.
    expect(rowOf("zc-stopped")?.status).toBe("idle");
    expect(rowOf("zc-stopped")?.lastSummary).toBe("Outcome: interrupted");
  });

  test("ZCodeAdapter reads again by id a session it is asked about, though it left the recent ones", async () => {
    const root = createTempDir();
    const dbPath = createZCodeBase(root, [
      ["zc-recent", "completed"],
      ["zc-left-window", "error"],
      ["zc-deleted", "completed"],
    ]);
    // One deleted since: a session asked about by id is not returned once ZCode deleted it.
    const fixtureDb = new Database(dbPath);
    fixtureDb.exec(`UPDATE session SET time_updated = 1764580900001 WHERE id = 'zc-recent'`);
    fixtureDb.exec(`UPDATE session SET time_deleted = 1764580900000 WHERE id = 'zc-deleted'`);
    fixtureDb.exec(`CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, data TEXT NOT NULL)`);
    fixtureDb
      .query(`INSERT INTO message VALUES (?, ?, ?, ?)`)
      .run(
        "m-left",
        "zc-left-window",
        1764580500001,
        JSON.stringify({ role: "assistant", error: { data: { message: "The provider closed the connection" } } }),
      );
    fixtureDb.close();

    const adapter = new ZCodeAdapter({ dbPath, recentLimit: 1 });
    expect((await adapter.discoverSessions()).map((s) => s.nativeSessionId)).toEqual(["zc-recent"]);

    const reread = await adapter.discoverSessions({ refreshIds: ["zc-left-window", "zc-deleted", "zc-unknown"] });
    expect(reread.map((s) => s.nativeSessionId)).toEqual(["zc-recent", "zc-left-window"]);
    expect(reread[1]!.status).toBe("error");
    expect(reread[1]!.lastSummary).toBe("Error: The provider closed the connection");
  });

  test("ZCodeAdapter no longer counts as failed a session that ran after its failure", async () => {
    const root = createTempDir();
    const dbPath = join(root, "db.sqlite");
    const fixtureDb = new Database(dbPath, { create: true });
    fixtureDb.exec(`
      CREATE TABLE session (
        id TEXT PRIMARY KEY,
        directory TEXT,
        title TEXT,
        time_created INTEGER,
        time_updated INTEGER,
        time_archived INTEGER,
        time_deleted INTEGER,
        last_outcome TEXT
      );
      CREATE TABLE message (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        time_created INTEGER NOT NULL,
        data TEXT NOT NULL
      );
    `);
    const insertSession = fixtureDb.query(`INSERT INTO session VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    insertSession.run("zc-still-failed", "/tmp/repo-z", "Dead", 1764580000000, 1764580500000, null, null, "error");
    insertSession.run("zc-moved-on", "/tmp/repo-z", "Alive", 1764580000000, 1764580500000, null, null, "error");
    const failure = JSON.stringify({ role: "assistant", error: { data: { message: "Usage limit reached" } } });
    const insertMessage = fixtureDb.query(`INSERT INTO message VALUES (?, ?, ?, ?)`);
    insertMessage.run("m-dead", "zc-still-failed", 1764580500000, failure);
    insertMessage.run("m-old", "zc-moved-on", 1764580400000, failure);
    // ZCode keeps the outcome of the last finished turn: a newer turn shows only through its messages.
    insertMessage.run(
      "m-new",
      "zc-moved-on",
      1764580490000,
      JSON.stringify({ role: "assistant", text: "Working again" }),
    );
    fixtureDb.close();

    const discovered = await new ZCodeAdapter({ dbPath }).discoverSessions();
    const rowOf = (id: string) => discovered.find((s) => s.nativeSessionId === id);
    expect(rowOf("zc-still-failed")?.status).toBe("error");
    expect(rowOf("zc-still-failed")?.lastSummary).toBe("Error: Usage limit reached");
    expect(rowOf("zc-moved-on")?.status).toBe("idle");
    expect(rowOf("zc-moved-on")?.lastSummary).toBe("Discovered ZCode session");
  });

  test("ZCodeAdapter says which sessions are subagents of another one", async () => {
    const root = createTempDir();
    const dbPath = join(root, "db.sqlite");
    const fixtureDb = new Database(dbPath, { create: true });
    fixtureDb.exec(`
      CREATE TABLE session (
        id TEXT PRIMARY KEY,
        directory TEXT,
        title TEXT,
        time_created INTEGER,
        time_updated INTEGER,
        time_archived INTEGER,
        time_deleted INTEGER,
        last_outcome TEXT,
        parent_id TEXT
      );
    `);
    const insert = fixtureDb.query(`INSERT INTO session VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    insert.run("zc-parent", "/tmp/repo-z", "Parent", 1764580000000, 1764580500000, null, null, "interrupted", null);
    insert.run("zc-child", "/tmp/repo-z", "Child", 1764580000000, 1764580500001, null, null, "error", "zc-parent");
    fixtureDb.close();

    const discovered = await new ZCodeAdapter({ dbPath }).discoverSessions();
    expect(discovered.find((s) => s.nativeSessionId === "zc-parent")?.child).toBe(false);
    expect(discovered.find((s) => s.nativeSessionId === "zc-child")?.child).toBe(true);
  });

  test("ZCodeAdapter says a session is at work while its turn runs, and at rest once it answers", async () => {
    // ZCode keeps the outcome of the last turn that ended: read alone, a session mid-turn showed the verdict of the one before.
    const root = createTempDir();
    const now = Date.now();
    const dbPath = createZCodeTurnBase(root, [
      ["zc-work", "completed", now - 57_000],
      ["zc-asked", "completed", now - 500],
    ]);
    const fixtureDb = new Database(dbPath);
    addTurnMessage(fixtureDb, "zc-work", {
      id: "msg-ask",
      role: "user",
      at: now - 60_000,
      parts: [{ type: "text", text: "Ajoute le mode sombre aux réglages" }],
    });
    fixtureDb
      .query(`INSERT INTO session_input VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run("in-1", "zc-work", "sendText", "startNow", "{}", 1, 1, "msg-ask", "promoted", null, now - 60_000, now - 60_000);
    addTurnMessage(fixtureDb, "zc-work", {
      id: "msg-step-1",
      role: "assistant",
      at: now - 59_000,
      parts: [{ type: "step-start" }, { type: "tool", status: "completed" }, { type: "step-finish", reason: "tool-calls" }],
    });
    addTurnMessage(fixtureDb, "zc-work", {
      id: "msg-result",
      role: "user",
      at: now - 58_000,
      parts: [{ type: "text", text: "The edit was applied" }],
    });
    addTurnMessage(fixtureDb, "zc-work", {
      id: "msg-step-2",
      role: "assistant",
      at: now - 57_000,
      parts: [{ type: "step-start" }, { type: "reasoning" }, { type: "step-finish", reason: "tool-calls" }],
    });
    // A turn asked an instant ago: the assistant has not written its first step.
    addTurnMessage(fixtureDb, "zc-asked", {
      id: "msg-asked",
      role: "user",
      at: now - 500,
      parts: [{ type: "text", text: "Et pour les tailles XL ?" }],
    });
    fixtureDb.close();

    const adapter = new ZCodeAdapter({ dbPath });
    const rowOf = (rows: Awaited<ReturnType<typeof adapter.discoverSessions>>, id: string) =>
      rows.find((s) => s.nativeSessionId === id);
    const working = await adapter.discoverSessions();
    expect(rowOf(working, "zc-work")?.status).toBe("running");
    expect(rowOf(working, "zc-work")?.lastSummary).toBe("Ajoute le mode sombre aux réglages");
    expect(rowOf(working, "zc-work")?.observesWork).toBe(true);
    expect(rowOf(working, "zc-asked")?.status).toBe("running");
    expect(rowOf(working, "zc-asked")?.lastSummary).toBe("Outcome: completed");

    // The assistant answers: the step closes with "stop". A timeline may be written after it.
    const later = new Database(dbPath);
    addTurnMessage(later, "zc-work", {
      id: "msg-answer",
      role: "assistant",
      at: now - 1_000,
      parts: [{ type: "step-start" }, { type: "text", text: "C'est fait." }, { type: "step-finish", reason: "stop" }],
    });
    addTurnMessage(later, "zc-work", { id: "msg-timeline", role: "assistant", at: now - 900, parts: [{ type: "timeline" }] });
    later.exec(`UPDATE session SET time_updated = ${now - 900} WHERE id = 'zc-work'`);
    later.close();

    const rested = await adapter.discoverSessions();
    expect(rowOf(rested, "zc-work")?.status).toBe("completed");
    expect(rowOf(rested, "zc-work")?.lastSummary).toBe("Outcome: completed");
  });

  test("ZCodeAdapter does not hold for at work a session whose turn was stopped, that went quiet, or that is a subagent", async () => {
    const root = createTempDir();
    const now = Date.now();
    const dbPath = createZCodeTurnBase(root, [
      ["zc-stopped", "interrupted", now - 1_000],
      ["zc-quiet", "completed", now - 11 * 60_000],
      ["zc-child", "completed", now - 1_000, "zc-stopped"],
    ]);
    const fixtureDb = new Database(dbPath);
    // A turn the owner stopped: the answer being written is kept with its error.
    addTurnMessage(fixtureDb, "zc-stopped", {
      id: "m-stop-ask",
      role: "user",
      at: now - 30_000,
      parts: [{ type: "text", text: "Va jusqu'au bout" }],
    });
    addTurnMessage(fixtureDb, "zc-stopped", {
      id: "m-stop",
      role: "assistant",
      at: now - 2_000,
      error: { data: { message: "Request was aborted" } },
      parts: [{ type: "step-start" }, { type: "reasoning" }],
    });
    // A turn a process left open when it died: nothing written for eleven minutes.
    addTurnMessage(fixtureDb, "zc-quiet", {
      id: "m-quiet",
      role: "assistant",
      at: now - 11 * 60_000,
      parts: [{ type: "step-start" }, { type: "step-finish", reason: "tool-calls" }],
    });
    // A subagent at work lives inside its parent.
    addTurnMessage(fixtureDb, "zc-child", { id: "m-child", role: "assistant", at: now - 1_000, parts: [{ type: "step-start" }] });
    fixtureDb.close();

    const discovered = await new ZCodeAdapter({ dbPath }).discoverSessions();
    const rowOf = (id: string) => discovered.find((s) => s.nativeSessionId === id);
    expect(rowOf("zc-stopped")?.status).toBe("idle");
    expect(rowOf("zc-stopped")?.observesWork).toBe(true);
    expect(rowOf("zc-quiet")?.status).toBe("completed");
    expect(rowOf("zc-child")?.status).toBe("completed");
    expect(rowOf("zc-child")?.child).toBe(true);
    expect(rowOf("zc-child")?.observesWork).toBe(false);
  });

  test("ZCodeAdapter reads as before a base that keeps no transcript", async () => {
    // A base written by an older ZCode: the reading cannot say whether a turn runs.
    const root = createTempDir();
    const dbPath = createZCodeBase(root, [["zc-no-transcript", "completed"]]);
    const fixtureDb = new Database(dbPath);
    fixtureDb.exec(`UPDATE session SET time_updated = ${Date.now()} WHERE id = 'zc-no-transcript'`);
    fixtureDb.close();

    const row = (await new ZCodeAdapter({ dbPath }).discoverSessions())[0]!;
    expect(row.status).toBe("completed");
    expect(row.observesWork).toBe(false);
  });

  test("ZCodeAdapter loads the transcript of a session as ZCode shows it: the requests, the answers, the reasoning and the tool calls", async () => {
    const root = createTempDir();
    const now = Date.now();
    const dbPath = createZCodeTurnBase(root, [["zc-book", "completed", now - 1_000]]);
    const fixtureDb = new Database(dbPath);
    // Written for the model alone, as a request: a reminder, kept out of the transcript ZCode shows.
    addTurnMessage(fixtureDb, "zc-book", {
      id: "t-reminder",
      role: "user",
      at: now - 50_000,
      hidden: true,
      parts: [{ type: "text", text: "The TodoWrite tool has not been used recently", synthetic: true }],
    });
    addTurnMessage(fixtureDb, "zc-book", {
      id: "t-ask",
      role: "user",
      at: now - 49_000,
      parts: [{ type: "text", text: "Corrige le panier" }],
    });
    addTurnMessage(fixtureDb, "zc-book", {
      id: "t-step",
      role: "assistant",
      at: now - 48_000,
      // Numbered as ZCode numbers them: the tool call before the reasoning it follows, though it
      // was written after it.
      parts: [
        { type: "step-start" },
        {
          type: "tool",
          tool: "Read",
          callID: "call-1",
          status: "completed",
          input: { file_path: "src/Cart.tsx" },
          output: "export function Cart() {}",
          at: now - 47_000,
          start: now - 47_000,
          end: now - 46_800,
        },
        { type: "reasoning", text: "Le panier lit la longueur avant le sticky", at: now - 48_000, start: now - 48_000, end: now - 47_500 },
        { type: "text", text: "Je regarde le composant.", at: now - 46_900 },
        { type: "tool", tool: "Bash", callID: "call-2", status: "error", input: { command: "bun test" }, error: "Command failed", at: now - 46_000 },
        { type: "step-finish", reason: "stop" },
        { type: "compaction" },
      ],
    });
    fixtureDb.close();

    const messages = await new ZCodeAdapter({ dbPath }).loadDiscoveredMessages("zc-book", "/tmp/repo-z");
    expect(messages.map((m) => [m.role, m.kind ?? null])).toEqual([
      ["user", null],
      ["assistant", "thinking"],
      ["tool", "tool_call"],
      ["assistant", null],
      ["tool", "tool_call"],
    ]);
    expect(messages[0]!.content).toBe("Corrige le panier");
    expect(messages[0]!.createdAt).toBe(new Date(now - 49_000).toISOString());
    expect(messages[1]!.content).toBe("Le panier lit la longueur avant le sticky");
    expect(messages[1]!.durationMs).toBe(500);
    expect(messages[2]!.content).toBe("Tool: Read");
    expect(messages[2]).toMatchObject({
      toolName: "Read",
      toolStatus: "success",
      toolCallId: "call-1",
      toolOutput: "export function Cart() {}",
      filePaths: ["src/Cart.tsx"],
      durationMs: 200,
      createdAt: new Date(now - 47_000).toISOString(),
    });
    expect(JSON.parse(messages[2]!.toolInput!)).toEqual({ file_path: "src/Cart.tsx" });
    expect(messages[3]!.content).toBe("Je regarde le composant.");
    expect(messages[4]).toMatchObject({ toolName: "Bash", toolStatus: "failed", toolOutput: "Command failed", toolCallId: "call-2" });
    expect(messages.some((m) => m.content.includes("TodoWrite"))).toBe(false);

    // A session the base never heard of, and a base that keeps no transcript: nothing, not an error.
    expect(await new ZCodeAdapter({ dbPath }).loadDiscoveredMessages("zc-unknown", "/tmp/repo-z")).toEqual([]);
    const bare = createZCodeBase(createTempDir(), [["zc-bare", "completed"]]);
    expect(await new ZCodeAdapter({ dbPath: bare }).loadDiscoveredMessages("zc-bare", "/tmp/repo-z")).toEqual([]);
  });

  test("ZCodeAdapter says a tool call is still running only while the turn that made it is open", async () => {
    const root = createTempDir();
    const now = Date.now();
    const dbPath = createZCodeTurnBase(root, [
      ["zc-open", "completed", now - 1_000],
      ["zc-closed", "completed", now - 1_000],
    ]);
    const fixtureDb = new Database(dbPath);
    const call = { type: "tool", tool: "Write", callID: "call-w", status: "running", input: { file_path: "src/Cart.tsx" }, start: now - 2_000 };
    for (const [id, reason] of [
      ["zc-open", "tool-calls"],
      ["zc-closed", "stop"],
    ] as const) {
      addTurnMessage(fixtureDb, id, { id: `${id}-ask`, role: "user", at: now - 30_000, parts: [{ type: "text", text: "Va jusqu'au bout" }] });
      addTurnMessage(fixtureDb, id, {
        id: `${id}-step`,
        role: "assistant",
        at: now - 3_000,
        parts: [{ type: "step-start" }, call, { type: "step-finish", reason }],
      });
    }
    fixtureDb.close();

    const adapter = new ZCodeAdapter({ dbPath });
    const atWork = await adapter.loadDiscoveredMessages("zc-open", "/tmp/repo-z");
    expect(atWork.at(-1)).toMatchObject({ toolName: "Write", toolStatus: "running", durationMs: null });
    const over = await adapter.loadDiscoveredMessages("zc-closed", "/tmp/repo-z");
    expect(over.at(-1)).toMatchObject({ toolName: "Write", toolStatus: null });
  });

  test("ZCodeAdapter keeps the last two hundred entries of a long transcript", async () => {
    const root = createTempDir();
    const now = Date.now();
    const dbPath = createZCodeTurnBase(root, [["zc-long", "completed", now - 1_000]]);
    const fixtureDb = new Database(dbPath);
    // Three steps of a hundred tool calls each.
    for (let step = 0; step < 3; step += 1) {
      addTurnMessage(fixtureDb, "zc-long", {
        id: `t-step-${step}`,
        role: "assistant",
        at: now - 60_000 + step * 1_000,
        parts: [
          { type: "step-start" },
          ...Array.from({ length: 100 }, (_, index) => ({
            type: "tool",
            tool: "Read",
            callID: `call-${step}-${index}`,
            status: "completed",
            input: { file_path: `src/file-${step}-${index}.ts` },
            output: "ok",
          })),
          { type: "step-finish", reason: "tool-calls" },
        ],
      });
    }
    fixtureDb.close();

    const messages = await new ZCodeAdapter({ dbPath }).loadDiscoveredMessages("zc-long", "/tmp/repo-z");
    expect(messages.length).toBe(200);
    expect(messages[0]!.toolCallId).toBe("call-1-0");
    expect(messages.at(-1)!.toolCallId).toBe("call-2-99");
  });

  test("HermesAdapter reads state.db strictly read-only and handles missing DB gracefully", async () => {
    const root = createTempDir();
    const missingAdapter = new HermesAdapter({ dbPath: join(root, "missing.db") });
    expect(await missingAdapter.discoverSessions()).toEqual([]);

    const dbPath = join(root, "state.db");
    const fixtureDb = new Database(dbPath, { create: true });
    fixtureDb.exec(`
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        title TEXT,
        display_name TEXT,
        cwd TEXT,
        started_at TEXT,
        ended_at TEXT,
        end_reason TEXT,
        model TEXT
      );
    `);
    fixtureDb
      .query(`INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        "hermes-1",
        "Deploy worker",
        "Deploy",
        "/tmp/worker",
        "2026-12-01T11:00:00.000Z",
        "2026-12-01T11:05:00.000Z",
        "completed",
        "claude-sonnet",
      );
    fixtureDb.close();

    const adapter = new HermesAdapter({ dbPath });
    const discovered = await adapter.discoverSessions();
    expect(discovered.length).toBe(1);
    expect(discovered[0]!.nativeSessionId).toBe("hermes-1");
    expect(discovered[0]!.title).toBe("Deploy worker");
    expect(discovered[0]!.status).toBe("completed");
  });

  test("a session of Hermes with a parent is a subagent", async () => {
    const root = createTempDir();
    const dbPath = join(root, "state.db");
    const fixtureDb = new Database(dbPath, { create: true });
    fixtureDb.exec(`
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        title TEXT,
        display_name TEXT,
        cwd TEXT,
        started_at TEXT,
        ended_at TEXT,
        end_reason TEXT,
        model TEXT,
        parent_session_id TEXT
      );
    `);
    const insert = fixtureDb.query(`INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    insert.run(
      "h-child",
      "Read the logs",
      "Read",
      "/tmp/worker",
      "2026-12-01T11:02:00.000Z",
      "2026-12-01T11:04:00.000Z",
      "completed",
      "claude-sonnet",
      "h-mother",
    );
    insert.run(
      "h-mother",
      "Fix the worker",
      "Fix",
      "/tmp/worker",
      "2026-12-01T11:00:00.000Z",
      "2026-12-01T11:05:00.000Z",
      "completed",
      "claude-sonnet",
      null,
    );
    fixtureDb.close();

    const adapter = new HermesAdapter({ dbPath });
    const discovered = await adapter.discoverSessions();
    const byId = new Map(discovered.map((row) => [row.nativeSessionId, row]));
    expect(byId.get("h-child")?.child).toBe(true);
    expect(byId.get("h-child")?.parentNativeId).toBe("h-mother");
    expect(byId.get("h-mother")?.child).toBe(false);
    expect(byId.get("h-mother")?.parentNativeId).toBeNull();
    // Asked by id: the child names its mother, the mother no one.
    const parents = await adapter.readSessionParents!(["h-child", "h-mother"]);
    expect([...parents]).toEqual([["h-child", "h-mother"], ["h-mother", null]]);
  });

  test("a base of Hermes without the column reads every session as main", async () => {
    const root = createTempDir();
    const dbPath = join(root, "state.db");
    const fixtureDb = new Database(dbPath, { create: true });
    fixtureDb.exec(`
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        title TEXT,
        display_name TEXT,
        cwd TEXT,
        started_at TEXT,
        ended_at TEXT,
        end_reason TEXT,
        model TEXT
      );
    `);
    fixtureDb
      .query(`INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        "h-1",
        "Deploy worker",
        "Deploy",
        "/tmp/worker",
        "2026-12-01T11:00:00.000Z",
        "2026-12-01T11:05:00.000Z",
        "completed",
        "claude-sonnet",
      );
    fixtureDb.close();

    const adapter = new HermesAdapter({ dbPath });
    const discovered = await adapter.discoverSessions();
    expect(discovered.length).toBe(1);
    expect(discovered.every((row) => row.child === false)).toBe(true);
    expect(discovered.every((row) => row.parentNativeId === null)).toBe(true);
    // Asked by id on a base that keeps no parent: every session is a main one.
    const parents = await adapter.readSessionParents!(["h-1"]);
    expect([...parents]).toEqual([["h-1", null]]);
  });
});

describe("Binary lookup and version probe", () => {
  test("gives up on time, and stops for good a program that ignores TERM", async () => {
    const root = createTempDir();
    // Hermes was seen surviving the TERM sent when its version ran late: no caller may wait for that.
    const started = performance.now();
    const version = await readBinaryVersion(
      "/bin/sh",
      ["-c", 'trap "" TERM; cd "$1"; sleep 1; touch still-alive', "sh", root],
      200,
    );
    expect(version).toBeNull();
    expect(performance.now() - started).toBeLessThan(1500);
    // Had the program survived, it would have written that file a second after it began.
    await Bun.sleep(1600);
    expect(existsSync(join(root, "still-alive"))).toBe(false);
  });

  test("returns the first line of a program that answers, and null for one that fails", async () => {
    expect(await readBinaryVersion("/bin/echo", ["2.1.202 (Claude Code)"])).toBe("2.1.202 (Claude Code)");
    expect(await readBinaryVersion("/bin/sh", ["-c", "exit 3"])).toBeNull();
    // Not one absolute path: on Ubuntu /bin is a link to /usr/bin, so ls is
    // answered there as /usr/bin/ls. The name at the end and the file are
    // what holds on every machine.
    const lsPath = await resolveBinaryPath("ls");
    expect(lsPath).toMatch(/\/ls$/);
    expect(existsSync(lsPath ?? "/definitely-missing")).toBe(true);
    expect(await resolveBinaryPath("sh")).toMatch(/\/sh$/);
    expect(await resolveBinaryPath("definitely-not-a-binary-on-this-machine")).toBeNull();
  });
});
