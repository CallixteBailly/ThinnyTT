import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { CodexAdapter, copyKeyOf, copyOfBase, walBaseWithoutJournals } from "../src/adapters/codex";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "thinny-codex-adapter-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

/** The table of threads as the first bases kept it, before the subagents. */
const THREADS_OF_FIRST_BASE =
  "CREATE TABLE threads (" +
  "id TEXT PRIMARY KEY, " +
  "rollout_path TEXT NOT NULL, " +
  "created_at INTEGER NOT NULL, " +
  "updated_at INTEGER NOT NULL, " +
  "source TEXT NOT NULL, " +
  "cwd TEXT NOT NULL, " +
  "title TEXT NOT NULL DEFAULT '', " +
  "archived INTEGER NOT NULL DEFAULT 0" +
  ")";

/** The table of threads as the app writes it today (0.179). */
const THREADS_OF_TODAY =
  "CREATE TABLE threads (" +
  "id TEXT PRIMARY KEY, " +
  "rollout_path TEXT NOT NULL, " +
  "created_at INTEGER NOT NULL, " +
  "updated_at INTEGER NOT NULL, " +
  "source TEXT NOT NULL, " +
  "model_provider TEXT NOT NULL DEFAULT 'openai', " +
  "cwd TEXT NOT NULL, " +
  "title TEXT NOT NULL DEFAULT '', " +
  "tokens_used INTEGER NOT NULL DEFAULT 0, " +
  "has_user_event INTEGER NOT NULL DEFAULT 0, " +
  "archived INTEGER NOT NULL DEFAULT 0, " +
  "archived_at INTEGER, " +
  "cli_version TEXT NOT NULL DEFAULT '', " +
  "first_user_message TEXT NOT NULL DEFAULT '', " +
  "agent_nickname TEXT, " +
  "agent_role TEXT, " +
  "model TEXT, " +
  "agent_path TEXT, " +
  "created_at_ms INTEGER, " +
  "updated_at_ms INTEGER, " +
  "thread_source TEXT, " +
  "preview TEXT NOT NULL DEFAULT '', " +
  "originator TEXT, " +
  "attached_thread_parent_id TEXT" +
  ")";

interface CodexBase {
  home: string;
  db: Database;
  /** "today": every column the app writes now. "first": the columns of the bases before the subagents. */
  shape: "today" | "first";
}

/** A base of Codex as its app writes it: the base of state of one version. */
function createCodexBase(root: string, options: { version?: number; shape?: CodexBase["shape"] } = {}): CodexBase {
  const home = join(root, ".codex");
  mkdirSync(home, { recursive: true });
  const shape = options.shape ?? "today";
  const version = options.version ?? 5;
  const db = new Database(join(home, "state_" + version + ".sqlite"), { create: true });
  db.run(shape === "first" ? THREADS_OF_FIRST_BASE : THREADS_OF_TODAY);
  return { home, db, shape };
}

const START = Date.parse("2026-12-23T10:00:00.000Z");
const NOW = START + 24 * 60 * 60 * 1000;

const at = (minutes: number): string => new Date(START + minutes * 60_000).toISOString();
const seconds = (minutes: number): number => Math.floor((START + minutes * 60_000) / 1000);

function line(ordinal: number, type: string, payload: unknown, minutes = 0): Record<string, unknown> {
  return { timestamp: at(minutes), ordinal, type, payload };
}

/** The first line of a file of Codex, where it says whose child the thread is. */
const meta = (id: string, extra: Record<string, unknown> = {}): Record<string, unknown> =>
  line(0, "session_meta", {
    id,
    session_id: id,
    timestamp: at(0),
    cwd: "/repo",
    originator: "Codex Desktop",
    cli_version: "0.179.0",
    source: "vscode",
    thread_source: "user",
    base_instructions: { text: "You are Codex." },
    ...extra,
  });

const started = (ordinal: number, turn: string, minutes = 1): Record<string, unknown> =>
  line(ordinal, "event_msg", { type: "task_started", turn_id: turn, started_at: String(seconds(minutes)) }, minutes);

const complete = (
  ordinal: number,
  turn: string,
  answer: string | null,
  minutes = 6,
  error?: unknown,
): Record<string, unknown> =>
  line(
    ordinal,
    "event_msg",
    {
      type: "task_complete",
      turn_id: turn,
      last_agent_message: answer,
      completed_at: String(seconds(minutes)),
      ...(error === undefined ? {} : { error }),
    },
    minutes,
  );

const aborted = (ordinal: number, turn: string, minutes = 4): Record<string, unknown> =>
  line(ordinal, "event_msg", { type: "turn_aborted", turn_id: turn, reason: "interrupted" }, minutes);

const user = (ordinal: number, text: string, minutes = 1): Record<string, unknown> =>
  line(ordinal, "response_item", { type: "message", role: "user", content: [{ type: "input_text", text }] }, minutes);

const said = (ordinal: number, text: string, minutes = 3): Record<string, unknown> =>
  line(
    ordinal,
    "response_item",
    { type: "message", role: "assistant", content: [{ type: "output_text", text }] },
    minutes,
  );

/** A tool call as the app shows it: Codex ends each one with an item, where the call and its answer stand together. */
const item = (ordinal: number, value: Record<string, unknown>, turn: string, minutes = 2): Record<string, unknown> =>
  line(ordinal, "event_msg", { type: "item_completed", thread_id: "thread", turn_id: turn, item: value }, minutes);

/** A command Codex ran: the command is a list kept as text, the time an object. */
const COMMAND = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  type: "CommandExecution",
  id: "exec-1",
  status: "completed",
  command: JSON.stringify(["/bin/zsh", "-lc", "ls -la"]),
  cwd: "file:///repo",
  aggregated_output: "README.md\n",
  exit_code: 0,
  duration: { secs: 9, nanos: 700_000_000 },
  ...overrides,
});

const LIMIT_ERROR = "You’ve hit your usage limit. Try again at 8:56 PM.";

/** A conversation that ended well: one request, a reasoning, three tool calls, one answer. */
function conversation(id: string, request: string): Record<string, unknown>[] {
  return [
    meta(id),
    line(1, "event_msg", { type: "task_started", turn_id: "turn-1", started_at: String(seconds(1)) }, 1),
    line(2, "turn_context", { turn_id: "turn-1", cwd: "/repo", model: "gpt-6.1-sol" }, 1),
    line(
      3,
      "response_item",
      { type: "message", role: "developer", content: [{ type: "input_text", text: "You are Codex." }] },
      1,
    ),
    line(
      4,
      "response_item",
      {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: "# AGENTS.md instructions for /repo <INSTRUCTIONS> Be brief." }],
      },
      1,
    ),
    line(
      5,
      "response_item",
      { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context> cwd" }] },
      1,
    ),
    user(6, request),
    line(8, "response_item", { type: "reasoning", summary: [] }, 2),
    line(
      9,
      "response_item",
      { type: "reasoning", summary: [{ type: "summary_text", text: "List, then write." }] },
      2,
    ),
    said(10, "I will write it.", 2),
    item(11, COMMAND(), "turn-1"),
    item(
      12,
      {
        type: "FileChange",
        id: "exec-2",
        status: "completed",
        changes: JSON.stringify({ "/repo/AGENTS.md": { type: "add", unified_diff: "@@ -0,0 +1,1 @@\n+# Guide" } }),
      },
      "turn-1",
    ),
    item(
      13,
      {
        type: "McpToolCall",
        id: "exec-3",
        status: "failed",
        tool: "get_architecture",
        server: "codebase-memory-mcp",
        arguments: "{}",
        result: JSON.stringify({ error: "project not found" }),
      },
      "turn-1",
    ),
    said(20, "Done: the guide is written.", 5),
    line(21, "event_msg", { type: "token_count", info: { total_token_usage: {} } }, 6),
    complete(22, "turn-1", "Done: the guide is written."),
  ];
}

interface ThreadSpec {
  id: string;
  title?: string;
  first?: string;
  preview?: string;
  /** The document `source`, kept as text. */
  source?: string;
  threadSource?: string;
  cwd?: string;
  agentPath?: string;
  nickname?: string;
  createdAt?: number;
  updatedAt?: number;
  archived?: boolean;
  cliVersion?: string;
  /** The lines of the file of the thread. Absent: the file is gone, the row alone remains. */
  lines?: unknown[];
  /** When the file was last written, in ms. */
  writtenAt?: number;
}

/** A thread of the base, with its file when it has lines. */
function addThread(base: CodexBase, spec: ThreadSpec): string {
  const file = join(base.home, "sessions", "2026", "12", "23", "rollout-2026-12-23T10-00-00-" + spec.id + ".jsonl");
  const updatedAt = spec.updatedAt ?? (NOW - 30 * 60_000) / 1000;
  const createdAt = spec.createdAt ?? updatedAt - 600;
  const common = [spec.id, file, createdAt, updatedAt, spec.source ?? "vscode", spec.cwd ?? "/repo", spec.title ?? ""];
  if (base.shape === "first") {
    base.db
      .query(
        "INSERT INTO threads (id, rollout_path, created_at, updated_at, source, cwd, title, archived) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(...common, spec.archived ? 1 : 0);
  } else {
    base.db
      .query(
        `INSERT INTO threads (id, rollout_path, created_at, updated_at, source, cwd, title, archived, archived_at, cli_version, first_user_message,
           agent_nickname, model, agent_path, created_at_ms, updated_at_ms, thread_source, preview)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 'gpt-6.1-sol', ?, ?, ?, ?, ?)`,
      )
      .run(
        ...common,
        spec.archived ? 1 : 0,
        spec.cliVersion ?? "0.179.0",
        spec.first ?? "",
        spec.nickname ?? null,
        spec.agentPath ?? null,
        createdAt * 1000,
        updatedAt * 1000,
        spec.threadSource ?? "user",
        spec.preview ?? "",
      );
  }
  if (spec.lines) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${spec.lines.map((entry) => JSON.stringify(entry)).join("\n")}\n`);
    if (spec.writtenAt !== undefined) utimesSync(file, spec.writtenAt / 1000, spec.writtenAt / 1000);
  }
  return file;
}

/** The subagent a mother launched, as the base keeps it: the parent stands in the document `source`. */
const SPAWN_SOURCE = (parent: string, agentPath: string): string =>
  JSON.stringify({ subagent: { thread_spawn: { parent_thread_id: parent, depth: 1, agent_path: agentPath } } });

const GUARDIAN_SOURCE = JSON.stringify({ subagent: { other: "guardian" } });

describe("CodexAdapter.detect", () => {
  test("says installed, with the version of its newest thread, when the base exists", async () => {
    const base = createCodexBase(createTempDir());
    addThread(base, { id: "older", cliVersion: "0.150.0", lines: conversation("older", "First") });
    addThread(base, {
      id: "newest",
      cliVersion: "0.179.0",
      updatedAt: (NOW - 5 * 60_000) / 1000,
      lines: conversation("newest", "Second"),
    });
    base.db.close();

    // The program of Codex is looked for in the apps of this Mac: the test names none.
    const answer = await new CodexAdapter({ codexHome: base.home, appPaths: [] }).detect();

    expect(answer).toEqual({
      agentType: "codex",
      installed: true,
      binaryPath: null,
      acpAvailable: false,
      version: "0.179.0",
    });
  });

  test("says not installed without a base", async () => {
    const answer = await new CodexAdapter({
      codexHome: join(createTempDir(), ".codex"),
      appPaths: [],
    }).detect();

    expect(answer.installed).toBe(false);
    expect(answer.version).toBeNull();
  });

  test("names the program of Codex inside the app that ships it", async () => {
    const base = createCodexBase(createTempDir());
    base.db.close();
    const folder = join(
      createTempDir(),
      "ChatGPT.app",
      "Contents",
      "Resources",
      "codex-cli",
      "CodexCLI.app",
      "Contents",
      "MacOS",
    );
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "codex"), "#!/bin/sh\n");

    const answer = await new CodexAdapter({ codexHome: base.home, appPaths: [join(folder, "codex")] }).detect();

    expect(answer.installed).toBe(true);
    expect(answer.binaryPath).toBe(join(folder, "codex"));
  });
});

describe("CodexAdapter.discoverSessions", () => {
  test("answers nothing without a base", async () => {
    const answer = await new CodexAdapter({ codexHome: join(createTempDir(), ".codex") }).discoverSessions();

    expect(answer).toEqual([]);
  });

  test("lists a conversation by the name of the index, else by the start of its first message", async () => {
    const base = createCodexBase(createTempDir());
    addThread(base, {
      id: "named",
      title: "Generate a file named AGENTS.md that serves as a guide for",
      first: "Generate a file named AGENTS.md that serves as a guide for this repository.",
      lines: conversation("named", "Generate a file named AGENTS.md that serves as a guide for this repository."),
    });
    addThread(base, {
      id: "plain",
      title: "Resume moi le project",
      first: "Resume moi le project",
      lines: conversation("plain", "Resume moi le project"),
    });
    base.db.close();
    writeFileSync(
      join(base.home, "session_index.jsonl"),
      `${JSON.stringify({ id: "named", thread_name: "Create repository contributor guide", updated_at: at(0) })}\n`,
    );

    const answer = await new CodexAdapter({ codexHome: base.home, now: () => NOW }).discoverSessions();
    const named = answer.find((session) => session.nativeSessionId === "named");
    const plain = answer.find((session) => session.nativeSessionId === "plain");

    expect(answer).toHaveLength(2);
    expect(named?.title).toBe("Create repository contributor guide");
    expect(named?.titleSource).toBe("agent");
    expect(plain?.title).toBe("Resume moi le project");
    expect(plain?.titleSource).toBe("placeholder");
    expect(named?.agentType).toBe("codex");
    expect(named?.cwd).toBe("/repo");
    expect(named?.createdAt).toBe(new Date((NOW - 30 * 60_000) / 1000 * 1000 - 600_000).toISOString());
    expect(named?.status).toBe("completed");
    expect(named?.lastSummary).toBe("Done: the guide is written.");
    expect(named?.observesWork).toBe(true);
    expect(named?.child).toBe(false);
    expect(named?.parentNativeId).toBeNull();
  });

  test("leaves out the threads whose file is gone, though the base keeps their rows", async () => {
    const base = createCodexBase(createTempDir());
    // 3,451 rows of a script that asked "what is 2+2?" stand in a real base, without a file.
    for (let index = 0; index < 40; index++) {
      addThread(base, { id: "gone-" + index, title: "what is 2+2?", updatedAt: (NOW - 60 * 60_000) / 1000 });
    }
    addThread(base, { id: "kept", lines: conversation("kept", "Resume moi le project") });
    base.db.close();

    const answer = await new CodexAdapter({ codexHome: base.home, now: () => NOW }).discoverSessions();

    expect(answer.map((session) => session.nativeSessionId)).toEqual(["kept"]);
  });

  test("reads the last turn: failed with its cause, stopped by the owner, open and at work", async () => {
    const base = createCodexBase(createTempDir());
    addThread(base, {
      id: "failed",
      lines: [
        meta("failed"),
        started(1, "turn-1"),
        user(2, "First"),
        complete(3, "turn-1", "First answer."),
        started(4, "turn-2", 10),
        user(5, "Continue", 10),
        complete(6, "turn-2", null, 12, { message: LIMIT_ERROR }),
      ],
    });
    addThread(base, {
      id: "stopped",
      lines: [meta("stopped"), started(1, "turn-1"), user(2, "Continue"), said(3, "Working on it."), aborted(4, "turn-1")],
    });
    addThread(base, {
      id: "at-work",
      updatedAt: (NOW - 60_000) / 1000,
      writtenAt: NOW - 60_000,
      lines: [
        meta("at-work"),
        complete(1, "turn-1", "First answer."),
        started(2, "turn-2", 1),
        user(3, "Continue the work"),
        item(4, COMMAND(), "turn-2"),
      ],
    });
    base.db.close();

    const answer = await new CodexAdapter({ codexHome: base.home, now: () => NOW }).discoverSessions();
    const byId = new Map(answer.map((session) => [session.nativeSessionId, session]));

    expect(byId.get("failed")?.status).toBe("error");
    expect(byId.get("failed")?.lastSummary).toBe(`Error: ${LIMIT_ERROR}`);
    expect(byId.get("stopped")?.status).toBe("idle");
    expect(byId.get("stopped")?.lastSummary).toBe("Working on it.");
    expect(byId.get("at-work")?.status).toBe("running");
    expect(byId.get("at-work")?.lastSummary).toBe("Continue the work");
  });

  test("a session whose turn stayed open is not at work once nothing wrote to it for a while", async () => {
    const base = createCodexBase(createTempDir());
    addThread(base, {
      id: "stale",
      updatedAt: (NOW - 3_600_000) / 1000,
      writtenAt: NOW - 3_600_000,
      lines: [meta("stale"), started(1, "turn-1"), user(2, "Continue"), item(3, COMMAND(), "turn-1")],
    });
    base.db.close();

    const answer = await new CodexAdapter({ codexHome: base.home, now: () => NOW }).discoverSessions();

    expect(answer[0]?.status).toBe("idle");
  });

  test("a session that went on after its failed turn is not in error any more", async () => {
    const base = createCodexBase(createTempDir());
    addThread(base, {
      id: "moved-on",
      lines: [
        meta("moved-on"),
        started(1, "turn-1"),
        user(2, "First"),
        complete(3, "turn-1", null, 4, { message: "You’ve hit your usage limit." }),
        started(4, "turn-2", 10),
        user(5, "Continue", 10),
        complete(6, "turn-2", "All done.", 14),
      ],
    });
    base.db.close();

    const answer = await new CodexAdapter({ codexHome: base.home, now: () => NOW }).discoverSessions();

    expect(answer[0]?.status).toBe("completed");
    expect(answer[0]?.lastSummary).toBe("All done.");
  });

  test("keeps an archived thread as archived", async () => {
    const base = createCodexBase(createTempDir());
    addThread(base, { id: "archived", archived: true, lines: conversation("archived", "Old work") });
    base.db.query("UPDATE threads SET archived_at = ? WHERE id = 'archived'").run((NOW - 3_600_000) / 1000);
    base.db.close();

    const answer = await new CodexAdapter({ codexHome: base.home, now: () => NOW }).discoverSessions();

    expect(answer[0]?.status).toBe("archived");
    expect(answer[0]?.archivedAt).toBe(new Date(NOW - 3_600_000).toISOString());
  });

  test("hands a subagent and a review of the guardian back as children of their mother", async () => {
    const base = createCodexBase(createTempDir());
    addThread(base, {
      id: "mother",
      title: "Build the page",
      first: "Build the page",
      lines: conversation("mother", "Build the page"),
    });
    addThread(base, {
      id: "child-1",
      source: SPAWN_SOURCE("mother", "/root/reviewer"),
      threadSource: "subagent",
      agentPath: "/root/reviewer",
      nickname: "Avicenna",
      updatedAt: (NOW - 20 * 60_000) / 1000,
      lines: [
        meta("child-1", { parent_thread_id: "mother", agent_path: "/root/reviewer", agent_nickname: "Avicenna" }),
        started(1, "turn-1"),
        complete(2, "turn-1", "Reviewed: two points to fix."),
      ],
    });
    addThread(base, {
      id: "review-1",
      title: "Guardian review",
      preview: "Approval review",
      source: GUARDIAN_SOURCE,
      threadSource: "guardian_review",
      updatedAt: (NOW - 19 * 60_000) / 1000,
      lines: [
        meta("review-1", { parent_thread_id: "child-1", source: GUARDIAN_SOURCE, thread_source: "guardian_review" }),
        started(1, "turn-1"),
        user(2, "The following is the Codex agent history whose request action you are assessing."),
        user(3, "[2] assistant: I will read the file first.", 1),
        said(4, '{"risk_level":"low","outcome":"allow"}'),
        complete(5, "turn-1", '{"risk_level":"low","outcome":"allow"}'),
      ],
    });
    base.db.close();
    writeFileSync(
      join(base.home, "session_index.jsonl"),
      `${JSON.stringify({ id: "review-1", thread_name: "Guardian review", updated_at: at(0) })}\n`,
    );

    const answer = await new CodexAdapter({ codexHome: base.home, now: () => NOW }).discoverSessions();
    const byId = new Map(answer.map((session) => [session.nativeSessionId, session]));

    // The mother stands first; her children follow by age, so a child of a child meets its mother.
    expect(answer.map((session) => session.nativeSessionId)).toEqual(["mother", "child-1", "review-1"]);
    expect(byId.get("mother")?.child).toBe(false);
    expect(byId.get("child-1")?.child).toBe(true);
    expect(byId.get("child-1")?.parentNativeId).toBe("mother");
    expect(byId.get("child-1")?.subagentType).toBe("reviewer");
    expect(byId.get("child-1")?.subagentTask).toBeNull();
    expect(byId.get("child-1")?.title).toBe("reviewer");
    expect(byId.get("child-1")?.titleSource).toBe("agent");
    expect(byId.get("child-1")?.lastSummary).toBe("Reviewed: two points to fix.");
    expect(byId.get("child-1")?.observesWork).toBe(false);
    expect(byId.get("review-1")?.child).toBe(true);
    expect(byId.get("review-1")?.parentNativeId).toBe("child-1");
    expect(byId.get("review-1")?.subagentType).toBe("guardian");
    expect(byId.get("review-1")?.title).toBe("Guardian review");
  });

  test("reads no child of a mother outside the window, and a mother asked about by id with her children", async () => {
    const base = createCodexBase(createTempDir());
    addThread(base, {
      id: "mother-old",
      updatedAt: (NOW - 50 * 60_000) / 1000,
      lines: conversation("mother-old", "First page"),
    });
    addThread(base, {
      id: "child-old",
      source: SPAWN_SOURCE("mother-old", "/root/writer"),
      threadSource: "subagent",
      agentPath: "/root/writer",
      updatedAt: (NOW - 45 * 60_000) / 1000,
      lines: [meta("child-old", { parent_thread_id: "mother-old" }), started(1, "turn-1"), complete(2, "turn-1", "Written.")],
    });
    addThread(base, { id: "mother-new", lines: conversation("mother-new", "Second page") });
    base.db.close();
    const adapter = new CodexAdapter({ codexHome: base.home, now: () => NOW, recentLimit: 1 });

    const window = await adapter.discoverSessions();
    const asked = await adapter.discoverSessions({ refreshIds: ["mother-old"] });

    expect(window.map((session) => session.nativeSessionId)).toEqual(["mother-new"]);
    expect(asked.map((session) => session.nativeSessionId).sort()).toEqual(["child-old", "mother-new", "mother-old"]);
  });

  test("reads the base of the highest version", async () => {
    const root = createTempDir();
    const old = createCodexBase(root, { version: 1, shape: "first" });
    addThread(old, { id: "old-base", lines: conversation("old-base", "Old") });
    old.db.close();
    const newer = createCodexBase(root, { version: 6 });
    addThread(newer, { id: "new-base", lines: conversation("new-base", "New") });
    newer.db.close();

    const answer = await new CodexAdapter({ codexHome: newer.home, now: () => NOW }).discoverSessions();

    expect(answer.map((session) => session.nativeSessionId)).toEqual(["new-base"]);
  });

  test("still reads a base written before it kept the columns of the subagents", async () => {
    const base = createCodexBase(createTempDir(), { shape: "first" });
    addThread(base, { id: "first-base", lines: conversation("first-base", "Fait un plan") });
    base.db.close();

    const answer = await new CodexAdapter({ codexHome: base.home, now: () => NOW }).discoverSessions();

    expect(answer).toHaveLength(1);
    expect(answer[0]?.status).toBe("completed");
    expect(answer[0]?.title).toBe("Codex first-ba");
    expect(answer[0]?.titleSource).toBe("placeholder");
  });

  test("still reads a base of WAL mode once Codex checkpointed and let its files of journal go", async () => {
    const base = createCodexBase(createTempDir());
    addThread(base, { id: "checkpointed", lines: conversation("checkpointed", "Resume moi le project") });
    base.db.query("PRAGMA journal_mode = WAL").get();
    base.db.query("PRAGMA wal_checkpoint(TRUNCATE)").get();
    base.db.close();
    for (const suffix of ["-wal", "-shm"]) {
      rmSync(join(base.home, "state_5.sqlite" + suffix), { force: true });
    }

    const answer = await new CodexAdapter({ codexHome: base.home, now: () => NOW }).discoverSessions();

    expect(answer.map((session) => session.nativeSessionId)).toEqual(["checkpointed"]);
    expect(answer[0]?.status).toBe("completed");
    // Nothing was written beside the base.
    expect(existsSync(join(base.home, "state_5.sqlite-shm"))).toBe(false);
    expect(existsSync(join(base.home, "state_5.sqlite-wal"))).toBe(false);
  });

  // On a Mac, a plain reader alone is refused such a base (bun:sqlite holds
  // its word about the header of WAL): that is what the fallback to the
  // immutable read works around, and the test above proves the adapter
  // answers where a bare reader fails. On Linux the same plain reader opens
  // the base without a word, so the refusal is a case of the Mac alone. On
  // Linux it is not refused but it still writes the files of journal beside
  // the base: the adapter now goes to the immutable read first, which
  // writes nothing, so the promise holds on every machine.
  test.skipIf(process.platform !== "darwin")(
    "a plain reader alone is refused the checkpointed base of WAL mode",
    async () => {
      const base = createCodexBase(createTempDir());
      addThread(base, { id: "checkpointed", lines: conversation("checkpointed", "Resume moi le project") });
      base.db.query("PRAGMA journal_mode = WAL").get();
      base.db.query("PRAGMA wal_checkpoint(TRUNCATE)").get();
      base.db.close();
      for (const suffix of ["-wal", "-shm"]) {
        rmSync(join(base.home, "state_5.sqlite" + suffix), { force: true });
      }
      let refused = false;
      try {
        new Database(join(base.home, "state_5.sqlite"), { readonly: true }).query("SELECT count(*) FROM sqlite_master").get();
      } catch {
        refused = true;
      }
      expect(refused).toBe(true);
    },
  );
});

// ---------------------------------------------------------------------------
// The check of the header and the copies of the bases (review of the branch,
// Important 1): the header is read a hundred bytes at a time, never the whole
// base, and the copy of a base is kept from one discovery refresh to the next.
// ---------------------------------------------------------------------------

describe("the header of the base is read a hundred bytes at a time", () => {
  /** A checkpointed base in WAL mode whose files of journal are gone. */
  function checkpointedBase(): { home: string; path: string } {
    const base = createCodexBase(createTempDir());
    addThread(base, { id: "header", lines: conversation("header", "Un plan") });
    base.db.query("PRAGMA journal_mode = WAL").get();
    base.db.query("PRAGMA wal_checkpoint(TRUNCATE)").get();
    base.db.close();
    const path = join(base.home, "state_5.sqlite");
    for (const suffix of ["-wal", "-shm"]) {
      rmSync(path + suffix, { force: true });
    }
    return { home: base.home, path };
  }

  test("the check reads with a bounded read, never the whole base", () => {
    // The body of the check must open the file and read the header bytes
    // only: reading the whole base to look at two bytes would read a large
    // base whole on every open, on every machine.
    const source = readFileSync(join(import.meta.dir, "..", "src", "adapters", "codex.ts"), "utf8");
    const start = source.indexOf("export function walBaseWithoutJournals");
    const end = source.indexOf("export function copyKeyOf");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const body = source.slice(start, end);
    expect(body).toContain("openSync");
    expect(body).toContain("readSync");
    expect(body).toContain("SQLITE_HEADER_BYTES");
    expect(body).toContain("closeSync");
    expect(body).not.toContain("readFileSync");
  });

  test("a base with a large tail of waste is still judged by its head alone", () => {
    const base = checkpointedBase();
    // Two MB of nothing past the base: the check must not read them to say
    // WAL, and must survive them.
    appendFileSync(base.path, Buffer.alloc(2 * 1024 * 1024));
    expect(walBaseWithoutJournals(base.path)).toBe(true);
  });

  test("a base shorter than the header of SQLite is not a base in WAL mode", () => {
    const short = join(createTempDir(), "short.sqlite");
    writeFileSync(short, "not a base");
    expect(walBaseWithoutJournals(short)).toBe(false);
  });

  test("a base that is gone is not a base in WAL mode", () => {
    const base = checkpointedBase();
    rmSync(base.path, { force: true });
    expect(walBaseWithoutJournals(base.path)).toBe(false);
  });
});

describe("the copy of a base is kept from one refresh to the next", () => {
  test("a base that did not change is copied once, and recopied when it changed", () => {
    const base = createCodexBase(createTempDir());
    addThread(base, { id: "copied", lines: conversation("copied", "Un plan") });
    base.db.query("PRAGMA journal_mode = WAL").get();
    base.db.query("PRAGMA wal_checkpoint(TRUNCATE)").get();
    base.db.close();
    const path = join(base.home, "state_5.sqlite");
    for (const suffix of ["-wal", "-shm"]) {
      rmSync(path + suffix, { force: true });
    }
    const folder = join(tmpdir(), `thinnytt-codex-${process.pid}`);
    const key = copyKeyOf(path);
    const copy = join(folder, key + ".sqlite");
    const inodeOf = (at: string): string => {
      const stat = statSync(at);
      return `${stat.dev}:${stat.ino}`;
    };

    // First reading: the copy is made, named after the base.
    const first = copyOfBase(path);
    expect(first).toBe(copy);
    const firstInode = inodeOf(first);

    // Second reading, the base untouched: the same file is read again.
    const second = copyOfBase(path);
    expect(second).toBe(copy);
    expect(inodeOf(second)).toBe(firstInode);

    // The base changed (its time of modification moved): recopied over the
    // same name, the copy it replaces gone from the folder.
    const moved = new Date(Date.now() + 5_000);
    utimesSync(path, moved, moved);
    const third = copyOfBase(path);
    expect(third).toBe(copy);
    expect(inodeOf(third)).not.toBe(firstInode);
    expect(
      readdirSync(folder).filter((name) => name.startsWith(key)),
    ).toEqual([key + ".sqlite"]);
  });
});

describe("CodexAdapter.readSessionOpening", () => {
  test("reads the first request of a session and the title of its mother", async () => {
    const base = createCodexBase(createTempDir());
    addThread(base, {
      id: "mother",
      title: "Build the page",
      first: "Build the page",
      lines: conversation("mother", "Build the page"),
    });
    addThread(base, {
      id: "child",
      source: SPAWN_SOURCE("mother", "/root/reviewer"),
      threadSource: "subagent",
      agentPath: "/root/reviewer",
      lines: [meta("child", { parent_thread_id: "mother" }), started(1, "turn-1"), complete(2, "turn-1", "Reviewed.")],
    });
    base.db.close();

    const adapter = new CodexAdapter({ codexHome: base.home });

    expect(await adapter.readSessionOpening("mother")).toEqual({ text: "Build the page", parentTitle: null });
    expect(await adapter.readSessionOpening("child")).toBeNull();
  });

  test("reads the first request in the file when the base keeps none", async () => {
    const base = createCodexBase(createTempDir());
    addThread(base, { id: "no-column", lines: conversation("no-column", "Fait un plan de refonte") });
    base.db.query("UPDATE threads SET first_user_message = '' WHERE id = 'no-column'").run();
    base.db.close();

    const opening = await new CodexAdapter({ codexHome: base.home }).readSessionOpening("no-column");

    expect(opening?.text).toBe("Fait un plan de refonte");
  });

  test("answers null for a session the base does not hold", async () => {
    const base = createCodexBase(createTempDir());
    base.db.close();

    expect(await new CodexAdapter({ codexHome: base.home }).readSessionOpening("nobody")).toBeNull();
  });
});

describe("CodexAdapter.readSessionParents", () => {
  test("reads the parent of each session asked about", async () => {
    const base = createCodexBase(createTempDir());
    addThread(base, { id: "mother", lines: conversation("mother", "Build") });
    addThread(base, {
      id: "child",
      source: SPAWN_SOURCE("mother", "/root/writer"),
      threadSource: "subagent",
      agentPath: "/root/writer",
      lines: [meta("child", { parent_thread_id: "mother" })],
    });
    addThread(base, {
      id: "review",
      source: GUARDIAN_SOURCE,
      threadSource: "guardian_review",
      lines: [meta("review", { parent_thread_id: "child", thread_source: "guardian_review" })],
    });
    base.db.close();

    const parents = await new CodexAdapter({ codexHome: base.home }).readSessionParents([
      "mother",
      "child",
      "review",
      "nobody",
    ]);

    expect(parents.get("mother")).toBeNull();
    expect(parents.get("child")).toBe("mother");
    expect(parents.get("review")).toBe("child");
    expect(parents.get("nobody")).toBeNull();
  });
});

describe("CodexAdapter.loadDiscoveredMessages", () => {
  test("reads the end of the transcript: the requests, the answers, the reasoning and the tool calls", async () => {
    const base = createCodexBase(createTempDir());
    addThread(base, { id: "thread", lines: conversation("thread", "Generate a file named AGENTS.md") });
    base.db.close();

    const entries = await new CodexAdapter({ codexHome: base.home }).loadDiscoveredMessages("thread", "/repo");

    expect(entries.map((entry) => [entry.role, entry.kind ?? "text"])).toEqual([
      ["user", "text"],
      ["assistant", "thinking"],
      ["assistant", "text"],
      ["tool", "tool_call"],
      ["tool", "tool_call"],
      ["tool", "tool_call"],
      ["assistant", "text"],
    ]);
    const [request, thinking, , command, patch, lookup, answer] = entries;
    // What Codex wrote for the model alone (the instructions of the folder, the state of the machine,
    // the words of its developer) is left out: the request is the first entry.
    expect(request?.content).toBe("Generate a file named AGENTS.md");
    expect(request?.createdAt).toBe(at(1));
    expect(thinking?.content).toBe("List, then write.");
    expect(command).toMatchObject({
      toolName: "shell",
      toolStatus: "success",
      toolInput: "ls -la",
      toolOutput: "README.md",
      toolCallId: "exec-1",
      durationMs: 9700,
    });
    expect(patch).toMatchObject({ toolName: "apply_patch", toolStatus: "success", filePaths: ["/repo/AGENTS.md"] });
    expect(lookup).toMatchObject({
      toolName: "mcp__codebase-memory-mcp__get_architecture",
      toolStatus: "failed",
      toolOutput: '{"error":"project not found"}',
    });
    expect(answer?.content).toBe("Done: the guide is written.");
  });

  test("leaves out the directives the agent writes for a tool, and the same message told twice", async () => {
    const base = createCodexBase(createTempDir());
    addThread(base, {
      id: "thread",
      lines: [
        meta("thread"),
        started(1, "turn-1"),
        user(2, "Vérifie les écrans de réglages"),
        // A directive for the browser tool, in the commentary of the agent: for the tool alone.
        line(
          3,
          "response_item",
          {
            type: "message",
            role: "assistant",
            phase: "commentary",
            content: [{ type: "output_text", text: '::browser-complete{title="Vérifié les écrans de réglages"}\n' }],
          },
          3,
        ),
        // The same directive as an item of the events: never an answer either.
        line(
          4,
          "event_msg",
          {
            type: "item_completed",
            item: { type: "AgentMessage", id: "msg_1", phase: "commentary", content: [{ type: "Text", text: "::browser-init{}" }] },
          },
          4,
        ),
        said(5, "Les écrans sont vérifiés.", 5),
        complete(6, "turn-1", "Les écrans sont vérifiés."),
      ],
    });
    base.db.close();

    const entries = await new CodexAdapter({ codexHome: base.home }).loadDiscoveredMessages("thread", "/repo");

    expect(entries.map((entry) => [entry.role, entry.kind ?? "text", entry.content])).toEqual([
      ["user", "text", "Vérifie les écrans de réglages"],
      ["assistant", "text", "Les écrans sont vérifiés."],
    ]);
  });

  test("names the child a call launched, and tells a failed command from one that passed", async () => {
    const base = createCodexBase(createTempDir());
    addThread(base, {
      id: "mother",
      lines: [
        meta("mother"),
        started(1, "turn-1"),
        user(2, "Build"),
        item(
          3,
          {
            type: "SubAgentActivity",
            id: "call-1",
            kind: "started",
            agent_path: "/root/reviewer",
            agent_thread_id: "child-1",
            model: "gpt-6.1-sol",
          },
          "turn-1",
        ),
        item(
          4,
          {
            type: "CollabAgentToolCall",
            id: "call-2",
            status: "completed",
            tool: "wait",
            receiver_agents: ["/root/reviewer"],
            receiver_thread_ids: ["child-1"],
            sender_thread_id: "mother",
          },
          "turn-1",
        ),
        item(5, COMMAND({ id: "exec-9", status: "failed", exit_code: 1, aggregated_output: "cat: no such file" }), "turn-1"),
        complete(6, "turn-1", "Built."),
      ],
    });
    base.db.close();

    const entries = await new CodexAdapter({ codexHome: base.home }).loadDiscoveredMessages("mother", "/repo");
    const tools = entries.filter((entry) => entry.role === "tool");

    expect(tools.map((entry) => entry.toolName)).toEqual(["spawn_agent", "wait", "shell"]);
    expect(tools[0]?.childNativeId).toBe("child-1");
    expect(tools[0]?.toolStatus).toBeNull();
    expect(tools[2]?.toolStatus).toBe("failed");
    expect(tools[2]?.toolOutput).toBe("cat: no such file");
  });

  test("says what an agent told another without the header meant for the agents, and leaves out a reasoning Codex kept encrypted", async () => {
    const base = createCodexBase(createTempDir());
    addThread(base, {
      id: "child",
      source: SPAWN_SOURCE("mother", "/root/writer"),
      threadSource: "subagent",
      agentPath: "/root/writer",
      lines: [
        meta("child", { parent_thread_id: "mother" }),
        line(
          1,
          "response_item",
          {
            type: "agent_message",
            author: "/root",
            recipient: "/root/writer",
            content: [
              { type: "input_text", text: "Message Type: NEW_TASK\nTask name: /root/writer\nSender: /root\nPayload:" },
              { type: "encrypted_content", encrypted_content: "gAAAAABrKg" },
            ],
          },
          1,
        ),
        // A notice with no payload: the header alone is not read.
        line(
          2,
          "response_item",
          {
            type: "agent_message",
            author: "/root",
            recipient: "/root/writer",
            content: [{ type: "input_text", text: "Message Type: MESSAGE\nTask name: /root/writer\nSender: /root\nPayload:" }],
          },
          2,
        ),
        line(3, "response_item", { type: "reasoning", summary: [] }, 3),
        said(4, "Written.", 4),
        complete(5, "turn-1", "Written."),
        // The answer of the child to its mother: the payload follows the header on the next line.
        line(
          6,
          "response_item",
          {
            type: "agent_message",
            author: "/root/writer",
            recipient: "/root",
            content: [
              {
                type: "input_text",
                text: "Message Type: FINAL_ANSWER\nTask name: /root\nSender: /root/writer\nPayload:\nThe page is written.",
              },
            ],
          },
          6,
        ),
      ],
    });
    base.db.close();

    const entries = await new CodexAdapter({ codexHome: base.home }).loadDiscoveredMessages("child", "/repo");
    const notes = entries.filter((entry) => entry.role === "system").map((entry) => entry.content);

    expect(entries.map((entry) => entry.role)).toEqual(["system", "assistant", "system"]);
    expect(notes).toEqual(["Message from /root: NEW_TASK", "Message to /root: The page is written."]);
  });

  test("keeps of a notice between agents its error, and drops the notices that say nothing", async () => {
    const base = createCodexBase(createTempDir());
    const notice = (ordinal: number, author: string, text: string) =>
      line(
        ordinal,
        "response_item",
        {
          type: "agent_message",
          author,
          recipient: "/root",
          content: [{ type: "input_text", text }],
        },
        ordinal,
      );
    addThread(base, {
      id: "mother",
      agentPath: "/root",
      lines: [
        meta("mother"),
        started(1, "turn-1"),
        user(2, "Go on"),
        notice(
          3,
          "/root/marketplace",
          "Message Type: MESSAGE\nTask name: /root\nSender: /root/marketplace\nPayload:\nAgent errored: You've hit your usage limit.",
        ),
        notice(4, "/root/baseline", "Message Type: MESSAGE\nTask name: /root\nSender: /root/baseline\nPayload:"),
        // A message written without any header is read whole.
        notice(5, "/root/baseline", "Baseline finished."),
        complete(6, "turn-1", "Done."),
      ],
    });
    base.db.close();

    const entries = await new CodexAdapter({ codexHome: base.home }).loadDiscoveredMessages("mother", "/repo");

    expect(entries.filter((entry) => entry.role === "system").map((entry) => entry.content)).toEqual([
      "Message from /root/marketplace: Agent errored: You've hit your usage limit.",
      "Message from /root/baseline: Baseline finished.",
    ]);
  });

  test("reads the end of a file too large to be read whole, and at most two hundred entries", async () => {
    const base = createCodexBase(createTempDir());
    const calls = Array.from({ length: 500 }, (_, index) =>
      item(index + 10, COMMAND({ id: "exec-" + index }), "turn-1", 2),
    );
    addThread(base, {
      id: "large",
      lines: [
        line(0, "world_state", { state: "x".repeat(9_000_000) }),
        meta("large"),
        started(1, "turn-1"),
        user(2, "Go on"),
        ...calls,
        said(1000, "Done.", 6),
        complete(1001, "turn-1", "Done."),
      ],
    });
    base.db.close();

    const entries = await new CodexAdapter({ codexHome: base.home }).loadDiscoveredMessages("large", "/repo");

    expect(entries).toHaveLength(200);
    expect(entries[0]?.toolCallId).toBe("exec-301");
    expect(entries.at(-1)?.content).toBe("Done.");
  });

  test("reads a file whose size falls just above a doubling of the window", async () => {
    const base = createCodexBase(createTempDir());
    // 600 KB that say nothing, then a conversation: the first window stops inside the long line, the
    // next one would start before the first byte of the file if it doubled past its size.
    addThread(base, {
      id: "awkward",
      lines: [line(0, "world_state", { state: "x".repeat(600 * 1024) }), ...conversation("awkward", "Resume moi le project")],
    });
    base.db.close();

    const entries = await new CodexAdapter({ codexHome: base.home }).loadDiscoveredMessages("awkward", "/repo");

    expect(entries.map((entry) => [entry.role, entry.kind ?? "text"])).toEqual([
      ["user", "text"],
      ["assistant", "thinking"],
      ["assistant", "text"],
      ["tool", "tool_call"],
      ["tool", "tool_call"],
      ["tool", "tool_call"],
      ["assistant", "text"],
    ]);
    expect(entries[0]?.content).toBe("Resume moi le project");
  });

  test("answers nothing for a session the base does not hold, or whose file is gone", async () => {
    const base = createCodexBase(createTempDir());
    addThread(base, { id: "gone", title: "what is 2+2?" });
    base.db.close();
    const adapter = new CodexAdapter({ codexHome: base.home });

    expect(await adapter.loadDiscoveredMessages("gone", "/")).toEqual([]);
    expect(await adapter.loadDiscoveredMessages("nobody", "/")).toEqual([]);
  });
});

describe("CodexAdapter.startOrContinueTurn", () => {
  test("refuses to start a turn, and says that Codex is read from its app", async () => {
    const base = createCodexBase(createTempDir());
    base.db.close();

    const { handle, resultPromise } = new CodexAdapter({ codexHome: base.home }).startOrContinueTurn({
      sessionId: "session-1",
      nativeSessionId: "thread",
      cwd: "/repo",
      prompt: "Go on",
      callbacks: {},
    });
    const result = await resultPromise;
    await handle.cancel();

    const why = "Codex is read from its app: ThinnyTT cannot start a turn in it.";
    expect(result.ok).toBe(false);
    expect(result.nativeSessionId).toBe("thread");
    expect(result.outputText).toBe("");
    expect(result.error).toBe(why);
    expect(result.summary).toBe(why);
  });
});
