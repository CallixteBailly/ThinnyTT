import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ZCodeAdapter } from "../src/adapters/zcode";
import type { DiscoveredSession } from "../src/adapters/types";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "thinny-zcode-subagents-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A base of ZCode as today's one writes it: a session, its inputs and the transcript of its turns. */
function createZCodeBase(root: string, options: { parentColumn?: boolean } = {}): {
  dbPath: string;
  db: Database;
} {
  const dbPath = join(root, "db.sqlite");
  const db = new Database(dbPath, { create: true });
  const parentColumn = options.parentColumn ?? true;
  db.exec(`
    CREATE TABLE session (
      id TEXT PRIMARY KEY,
      directory TEXT,
      title TEXT,
      title_source TEXT,
      ${parentColumn ? "parent_id TEXT," : ""}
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
  return { dbPath, db };
}

/** A session of the base: a mother when no parent is given, a subagent otherwise. */
function addSession(
  db: Database,
  row: {
    id: string;
    title?: string | null;
    source?: string | null;
    parent?: string | null;
    updatedAt: number;
    outcome?: string | null;
  },
): void {
  const hasParent = db
    .query<{ name: string }, []>("PRAGMA table_info(session)")
    .all()
    .some((column) => column.name === "parent_id");
  db.query(
    `INSERT INTO session (id, directory, title, title_source, ${hasParent ? "parent_id, " : ""}time_created, time_updated, time_archived, time_deleted, last_outcome)
     VALUES (?, ?, ?, ?, ${hasParent ? "?, " : ""}?, ?, ?, ?, ?)`,
  ).run(
    row.id,
    "/tmp/repo-z",
    row.title ?? null,
    row.source ?? "first_input",
    ...(hasParent ? [row.parent ?? null] : []),
    row.updatedAt - 60_000,
    row.updatedAt,
    null,
    null,
    row.outcome ?? "completed",
  );
}

/** A message of a session holding the given parts in order, as ZCode writes a step of a turn. */
function addMessage(
  db: Database,
  message: {
    id: string;
    session: string;
    role: "user" | "assistant";
    at: number;
    parts: Array<Record<string, unknown>>;
  },
): void {
  db.query(`INSERT INTO message VALUES (?, ?, ?, ?, ?, ?)`).run(
    message.id,
    message.session,
    message.at,
    message.at,
    JSON.stringify({ role: message.role }),
    0,
  );
  const insertPart = db.query(`INSERT INTO part VALUES (?, ?, ?, ?, ?, ?, ?)`);
  message.parts.forEach((part, sequence) => {
    const writtenAt = message.at + sequence;
    insertPart.run(`${message.id}-${sequence}`, message.id, message.session, writtenAt, writtenAt, JSON.stringify(part), sequence);
  });
}

/** The tool part of the call that launched a subagent, as ZCode keeps it in the mother. */
function spawnPart(childId: string, task: string, type: string): Record<string, unknown> {
  return {
    type: "tool",
    tool: "Agent",
    metadata: { childSessionId: childId },
    state: { status: "completed", input: { description: task, subagent_type: type, prompt: "..." } },
  };
}

/** What the base would hold of the children a reading named: their type and task, by the id of the child. */
function tasksOf(rows: DiscoveredSession[]): Map<string, { type: string | null; task: string | null }> {
  return new Map(
    rows
      .filter((row) => row.child && (row.subagentType !== null || row.subagentTask !== null))
      .map((row) => [row.nativeSessionId, { type: row.subagentType ?? null, task: row.subagentTask ?? null }]),
  );
}

describe("ZCode subagent discovery", () => {
  test("the window counts main sessions and the children come with their mother", async () => {
    const { dbPath, db } = createZCodeBase(createTempDir());
    const now = Date.now();
    addSession(db, { id: "m-old-2", updatedAt: now - 30_000 });
    addSession(db, { id: "m-old-1", updatedAt: now - 20_000 });
    addSession(db, { id: "m-new", updatedAt: now - 1_000 });
    ["c1", "c2", "c3", "c4"].forEach((child, index) => {
      addSession(db, { id: child, parent: "m-new", updatedAt: now - 2_000 + index });
    });
    db.close();

    const found = await new ZCodeAdapter({ dbPath, recentLimit: 2 }).discoverSessions();
    const byId = new Map(found.map((row) => [row.nativeSessionId, row]));
    expect(found.length).toBe(6);
    // Only the two newest mothers stand in the window; their children come with them.
    expect(byId.get("m-old-2")).toBeUndefined();
    expect(byId.get("m-new")?.child).toBe(false);
    expect(byId.get("m-old-1")?.child).toBe(false);
    for (const child of ["c1", "c2", "c3", "c4"]) {
      expect(byId.get(child)?.child).toBe(true);
      expect(byId.get(child)?.parentNativeId).toBe("m-new");
    }
  });

  test("a mother has at most six hundred children read, and the cap says nothing", async () => {
    const { dbPath, db } = createZCodeBase(createTempDir());
    const now = Date.now();
    addSession(db, { id: "m1", updatedAt: now });
    for (let index = 0; index < 610; index += 1) {
      addSession(db, { id: `c-${index}`, parent: "m1", updatedAt: now - index });
    }
    db.close();

    // The discovery runs every thirty seconds: a capped mother may not flood the log.
    const warnings: string[] = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.join(" "));
    };
    let found: DiscoveredSession[] = [];
    try {
      found = await new ZCodeAdapter({ dbPath }).discoverSessions();
    } finally {
      console.warn = originalWarn;
    }
    const children = found.filter((row) => row.child);
    expect(children.length).toBe(600);
    expect(children.every((row) => row.parentNativeId === "m1")).toBe(true);
    // The newest are kept: the cap drops the oldest of the mother.
    expect(children.some((row) => row.nativeSessionId === "c-0")).toBe(true);
    expect(children.some((row) => row.nativeSessionId === "c-609")).toBe(false);
    expect(warnings).toEqual([]);
  });

  test("the type and the task of a child are read in the spawn of its mother", async () => {
    const { dbPath, db } = createZCodeBase(createTempDir());
    const now = Date.now();
    addSession(db, { id: "m1", updatedAt: now });
    addSession(db, { id: "c1", parent: "m1", title: "Session c1", updatedAt: now - 1_000 });
    addMessage(db, {
      id: "msg-spawn",
      session: "m1",
      role: "assistant",
      at: now - 2_000,
      parts: [{ type: "text", text: "Je lance une recherche." }, spawnPart("c1", "Research dashboard UX references", "general-purpose")],
    });
    db.close();

    const row = (await new ZCodeAdapter({ dbPath }).discoverSessions()).find((item) => item.nativeSessionId === "c1");
    expect(row?.subagentTask).toBe("Research dashboard UX references");
    expect(row?.subagentType).toBe("general-purpose");
    // The task is what names the child: the store holds only the start of its first message.
    expect(row?.title).toBe("Research dashboard UX references");
    expect(row?.titleSource).toBe("agent");
    expect(row?.parentNativeId).toBe("m1");
  });

  test("a child without a spawn read keeps the title of its store", async () => {
    const { dbPath, db } = createZCodeBase(createTempDir());
    const now = Date.now();
    addSession(db, { id: "m1", updatedAt: now });
    addSession(db, { id: "c1", parent: "m1", title: "Analyse du schéma", source: "generated", updatedAt: now - 1_000 });
    addSession(db, { id: "c2", parent: "m1", title: "Session c2", updatedAt: now - 2_000 });
    db.close();

    const found = await new ZCodeAdapter({ dbPath }).discoverSessions();
    const byId = new Map(found.map((row) => [row.nativeSessionId, row]));
    expect(byId.get("c1")?.title).toBe("Analyse du schéma");
    expect(byId.get("c1")?.titleSource).toBe("agent");
    expect(byId.get("c1")?.subagentType).toBeNull();
    expect(byId.get("c1")?.subagentTask).toBeNull();
    // Nothing names it in the store: the title stays a placeholder, as today.
    expect(byId.get("c2")?.title).toBe("Session c2");
    expect(byId.get("c2")?.titleSource).toBe("placeholder");
  });

  test("a mother that did not change is not read again", async () => {
    const { dbPath, db } = createZCodeBase(createTempDir());
    const now = Date.now();
    addSession(db, { id: "m1", updatedAt: now });
    addSession(db, { id: "c1", parent: "m1", updatedAt: now - 1_000 });
    addMessage(db, {
      id: "msg-spawn",
      session: "m1",
      role: "assistant",
      at: now - 2_000,
      parts: [spawnPart("c1", "Read the logs", "general-purpose")],
    });
    db.close();

    const adapter = new ZCodeAdapter({ dbPath });
    const first: string[] = [];
    await adapter.discoverSessions({ noteSpawnRead: (motherId) => { first.push(motherId); } });
    const second: string[] = [];
    await adapter.discoverSessions({ noteSpawnRead: (motherId) => { second.push(motherId); } });
    expect(first).toEqual(["m1"]);
    expect(second).toEqual([]);

    // The mother changed since: its spawns are read again.
    const later = new Database(dbPath);
    later.query("UPDATE session SET time_updated = ? WHERE id = ?").run(now + 5_000, "m1");
    later.close();
    const third: string[] = [];
    await adapter.discoverSessions({ noteSpawnRead: (motherId) => { third.push(motherId); } });
    expect(third).toEqual(["m1"]);
  });

  test("a mother is not read again once the base holds the task of its child", async () => {
    const { dbPath, db } = createZCodeBase(createTempDir());
    const now = Date.now();
    addSession(db, { id: "m1", updatedAt: now });
    addSession(db, { id: "c1", parent: "m1", updatedAt: now - 1_000 });
    addMessage(db, {
      id: "msg-spawn",
      session: "m1",
      role: "assistant",
      at: now - 2_000,
      parts: [spawnPart("c1", "Read the logs", "general-purpose")],
    });
    db.close();

    const noted: Array<[string, string]> = [];
    const first = await new ZCodeAdapter({ dbPath }).discoverSessions({
      noteSpawnRead: (motherId, motherUpdated) => { noted.push([motherId, motherUpdated]); },
    });
    const row = first.find((item) => item.nativeSessionId === "c1");
    expect(row?.subagentTask).toBe("Read the logs");
    expect(row?.subagentType).toBe("general-purpose");
    expect(row?.title).toBe("Read the logs");
    expect(noted.map(([motherId]) => motherId)).toEqual(["m1"]);

    // A daemon that restarted holds no cache: the base hands it what it holds of the reading.
    const notedAgain: Array<[string, string]> = [];
    const second = await new ZCodeAdapter({ dbPath }).discoverSessions({
      noteSpawnRead: (motherId, motherUpdated) => { notedAgain.push([motherId, motherUpdated]); },
      knownSubagents: { tasks: tasksOf(first), readVersions: new Map(noted) },
    });
    expect(notedAgain).toEqual([]);
    const again = second.find((item) => item.nativeSessionId === "c1");
    expect(again?.subagentTask).toBe("Read the logs");
    expect(again?.subagentType).toBe("general-purpose");
    expect(again?.title).toBe("Read the logs");
  });

  test("a child without a call does not make its mother read again", async () => {
    const { dbPath, db } = createZCodeBase(createTempDir());
    const now = Date.now();
    addSession(db, { id: "m1", updatedAt: now });
    addSession(db, { id: "c1", parent: "m1", updatedAt: now - 1_000 });
    addSession(db, { id: "c2", parent: "m1", title: "Session c2", updatedAt: now - 2_000 });
    addMessage(db, {
      id: "msg-spawn",
      session: "m1",
      role: "assistant",
      at: now - 3_000,
      parts: [spawnPart("c1", "Read the logs", "general-purpose")],
    });
    db.close();

    const noted: Array<[string, string]> = [];
    const first = await new ZCodeAdapter({ dbPath }).discoverSessions({
      noteSpawnRead: (motherId, motherUpdated) => { noted.push([motherId, motherUpdated]); },
    });
    expect(noted.map(([motherId]) => motherId)).toEqual(["m1"]);
    const byId = new Map(first.map((row) => [row.nativeSessionId, row]));
    expect(byId.get("c2")?.subagentTask).toBeNull();
    expect(byId.get("c2")?.title).toBe("Session c2");

    // The base remembers the reading at this version: the child without a call reads nothing again.
    const notedAgain: Array<[string, string]> = [];
    const second = await new ZCodeAdapter({ dbPath }).discoverSessions({
      noteSpawnRead: (motherId, motherUpdated) => { notedAgain.push([motherId, motherUpdated]); },
      knownSubagents: { tasks: tasksOf(first), readVersions: new Map(noted) },
    });
    expect(notedAgain).toEqual([]);
    const again = new Map(second.map((row) => [row.nativeSessionId, row]));
    expect(again.get("c2")?.subagentTask).toBeNull();
    expect(again.get("c2")?.title).toBe("Session c2");
  });

  test("a new child makes its mother read again", async () => {
    const { dbPath, db } = createZCodeBase(createTempDir());
    const now = Date.now();
    addSession(db, { id: "m1", updatedAt: now });
    addSession(db, { id: "c1", parent: "m1", updatedAt: now - 1_000 });
    addMessage(db, {
      id: "msg-spawn",
      session: "m1",
      role: "assistant",
      at: now - 2_000,
      parts: [spawnPart("c1", "Read the logs", "general-purpose")],
    });
    db.close();

    // The first reading names c1 and leaves its task to the base; it notes nothing (no note was asked of it).
    const first = await new ZCodeAdapter({ dbPath }).discoverSessions();
    const tasks = tasksOf(first);
    expect(tasks.has("c1")).toBe(true);

    // A new child and its call are written: the record of the mother is left alone.
    const later = new Database(dbPath);
    addSession(later, { id: "c3", parent: "m1", updatedAt: now - 500 });
    addMessage(later, {
      id: "msg-spawn-3",
      session: "m1",
      role: "assistant",
      at: now - 300,
      parts: [spawnPart("c3", "Summarize the run", "Explore")],
    });
    later.close();

    // Nothing accounts for c3: neither the base (no task of it), nor a remembered reading at this version.
    const noted: Array<[string, string]> = [];
    const second = await new ZCodeAdapter({ dbPath }).discoverSessions({
      noteSpawnRead: (motherId, motherUpdated) => { noted.push([motherId, motherUpdated]); },
      knownSubagents: { tasks, readVersions: new Map() },
    });
    expect(noted.map(([motherId]) => motherId)).toEqual(["m1"]);
    const child = second.find((item) => item.nativeSessionId === "c3");
    expect(child?.subagentTask).toBe("Summarize the run");
    expect(child?.subagentType).toBe("Explore");
    expect(child?.title).toBe("Summarize the run");
  });

  test("a mother whose record changed since the reading the base remembers is read again", async () => {
    const { dbPath, db } = createZCodeBase(createTempDir());
    const now = Date.now();
    addSession(db, { id: "m1", updatedAt: now });
    addSession(db, { id: "c1", parent: "m1", updatedAt: now - 1_000 });
    addSession(db, { id: "c2", parent: "m1", updatedAt: now - 2_000 });
    addMessage(db, {
      id: "msg-spawn",
      session: "m1",
      role: "assistant",
      at: now - 3_000,
      parts: [spawnPart("c1", "Read the logs", "general-purpose"), spawnPart("c2", "Summarize the run", "Explore")],
    });
    db.close();

    // The base holds the task of c1 and remembers a reading of m1 at an older version of her record.
    const noted: Array<[string, string]> = [];
    const found = await new ZCodeAdapter({ dbPath }).discoverSessions({
      noteSpawnRead: (motherId, motherUpdated) => { noted.push([motherId, motherUpdated]); },
      knownSubagents: {
        tasks: new Map([["c1", { type: "general-purpose", task: "Read the logs" }]]),
        readVersions: new Map([["m1", String(now - 5_000)]]),
      },
    });
    expect(noted.map(([motherId]) => motherId)).toEqual(["m1"]);
    const child = found.find((item) => item.nativeSessionId === "c2");
    expect(child?.subagentTask).toBe("Summarize the run");
    expect(child?.subagentType).toBe("Explore");
  });

  test("a mother without a child is never read", async () => {
    const { dbPath, db } = createZCodeBase(createTempDir());
    const now = Date.now();
    addSession(db, { id: "s1", updatedAt: now });
    addMessage(db, {
      id: "msg-step",
      session: "s1",
      role: "assistant",
      at: now - 1_000,
      parts: [{ type: "tool", tool: "Read", callID: "call-1", state: { status: "completed", input: { file_path: "README.md" }, output: "ok" } }],
    });
    db.close();

    const noted: string[] = [];
    const found = await new ZCodeAdapter({ dbPath }).discoverSessions({
      noteSpawnRead: (motherId) => { noted.push(motherId); },
    });
    expect(found.map((row) => row.nativeSessionId)).toEqual(["s1"]);
    expect(noted).toEqual([]);
  });

  test("a mother without a date is read, whatever the base remembers", async () => {
    const { dbPath, db } = createZCodeBase(createTempDir());
    const now = Date.now();
    addSession(db, { id: "m1", updatedAt: now });
    addSession(db, { id: "c1", parent: "m1", title: "Session c1", updatedAt: now - 1_000 });
    // The record of the mother holds no date: her version is the empty string.
    db.query("UPDATE session SET time_updated = NULL WHERE id = ?").run("m1");
    db.close();

    // The base remembers a reading at that empty version: it does not spare her transcript.
    const noted: Array<[string, string]> = [];
    const found = await new ZCodeAdapter({ dbPath }).discoverSessions({
      noteSpawnRead: (motherId, motherUpdated) => { noted.push([motherId, motherUpdated]); },
      knownSubagents: { tasks: new Map(), readVersions: new Map([["m1", ""]]) },
    });
    expect(noted).toEqual([["m1", ""]]);
    const child = found.find((row) => row.nativeSessionId === "c1");
    expect(child?.subagentTask).toBeNull();
    expect(child?.title).toBe("Session c1");
  });

  test("a failed read is not noted", async () => {
    const { dbPath, db } = createZCodeBase(createTempDir());
    const now = Date.now();
    addSession(db, { id: "m1", updatedAt: now });
    addSession(db, { id: "c1", parent: "m1", title: "Session c1", updatedAt: now - 1_000 });
    // A part whose data is not JSON: the query of the spawns throws on the whole mother.
    db.query("INSERT INTO part VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      "part-bad",
      "msg-bad",
      "m1",
      now - 2_000,
      now - 2_000,
      "not json",
      0,
    );
    db.close();

    const noted: string[] = [];
    const adapter = new ZCodeAdapter({ dbPath });
    const first = await adapter.discoverSessions({ noteSpawnRead: (motherId) => { noted.push(motherId); } });
    expect(noted).toEqual([]);
    expect(first.find((row) => row.nativeSessionId === "c1")?.subagentTask).toBeNull();

    // The part is repaired, the mother did not change: the next reading reads her and notes her once.
    const repair = new Database(dbPath);
    repair
      .query("UPDATE part SET data = ? WHERE id = ?")
      .run(JSON.stringify(spawnPart("c1", "Read the logs", "general-purpose")), "part-bad");
    repair.close();
    await adapter.discoverSessions({ noteSpawnRead: (motherId) => { noted.push(motherId); } });
    expect(noted).toEqual(["m1"]);
  });

  test("a failed read of the spawns is not cached", async () => {
    const { dbPath, db } = createZCodeBase(createTempDir());
    const now = Date.now();
    addSession(db, { id: "m1", updatedAt: now });
    addSession(db, { id: "c1", parent: "m1", title: "Session c1", updatedAt: now - 1_000 });
    // A part whose data is not JSON: the query of the spawns throws on the whole mother.
    db.query("INSERT INTO part VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      "part-bad",
      "msg-bad",
      "m1",
      now - 2_000,
      now - 2_000,
      "not json",
      0,
    );
    db.close();

    const adapter = new ZCodeAdapter({ dbPath });
    const found = await adapter.discoverSessions();
    // The children come without a task: the reading of the mother failed.
    expect(found.find((row) => row.nativeSessionId === "c1")?.subagentTask).toBeNull();

    // The part is repaired, the mother did not change: the next reading reads the tasks.
    const repair = new Database(dbPath);
    repair
      .query("UPDATE part SET data = ? WHERE id = ?")
      .run(JSON.stringify(spawnPart("c1", "Read the logs", "general-purpose")), "part-bad");
    repair.close();

    const again = await adapter.discoverSessions();
    const child = again.find((row) => row.nativeSessionId === "c1");
    expect(child?.subagentTask).toBe("Read the logs");
    expect(child?.subagentType).toBe("general-purpose");
  });

  test("the spawn of a transcript carries the id of its child", async () => {
    const { dbPath, db } = createZCodeBase(createTempDir());
    const now = Date.now();
    addSession(db, { id: "m1", updatedAt: now });
    addMessage(db, {
      id: "msg-step",
      session: "m1",
      role: "assistant",
      at: now - 2_000,
      parts: [
        { type: "tool", tool: "Read", callID: "call-1", state: { status: "completed", input: { file_path: "README.md" }, output: "ok" } },
        spawnPart("c1", "Research dashboard UX references", "general-purpose"),
      ],
    });
    db.close();

    const messages = await new ZCodeAdapter({ dbPath }).loadDiscoveredMessages("m1", "/tmp/repo-z");
    const spawn = messages.find((message) => message.toolName === "Agent");
    expect(spawn?.childNativeId).toBe("c1");
    // A tool that launches nothing names no child.
    expect(messages.find((message) => message.toolName === "Read")?.childNativeId ?? null).toBeNull();
  });

  test("a base without the column parent reads every session as main", async () => {
    const { dbPath, db } = createZCodeBase(createTempDir(), { parentColumn: false });
    const now = Date.now();
    addSession(db, { id: "s1", updatedAt: now });
    addSession(db, { id: "s2", updatedAt: now - 1_000 });
    db.close();

    const adapter = new ZCodeAdapter({ dbPath });
    const found = await adapter.discoverSessions();
    expect(found.length).toBe(2);
    expect(found.every((row) => row.child === false)).toBe(true);
    expect(found.every((row) => row.parentNativeId === null)).toBe(true);
    // Without the column nothing is a subagent, asked by id either.
    const parents = await adapter.readSessionParents!(["s1", "s2"]);
    expect([...parents]).toEqual([["s1", null], ["s2", null]]);
  });

  test("readSessionParents answers the parent of each session asked", async () => {
    const { dbPath, db } = createZCodeBase(createTempDir());
    const now = Date.now();
    addSession(db, { id: "m1", updatedAt: now });
    addSession(db, { id: "c1", parent: "m1", updatedAt: now - 1_000 });
    db.close();

    const parents = await new ZCodeAdapter({ dbPath }).readSessionParents!(["c1", "m1"]);
    expect([...parents]).toEqual([["c1", "m1"], ["m1", null]]);
  });

  test("a session asked about by id brings its children", async () => {
    const { dbPath, db } = createZCodeBase(createTempDir());
    const now = Date.now();
    addSession(db, { id: "m-new", updatedAt: now });
    addSession(db, { id: "m-old", updatedAt: now - 60_000 });
    addSession(db, { id: "c1", parent: "m-old", updatedAt: now - 61_000 });
    addSession(db, { id: "c2", parent: "m-old", updatedAt: now - 62_000 });
    db.close();

    const adapter = new ZCodeAdapter({ dbPath, recentLimit: 1 });
    const found = await adapter.discoverSessions({ refreshIds: ["m-old"] });
    expect(found.map((row) => row.nativeSessionId).sort()).toEqual(["c1", "c2", "m-new", "m-old"]);
    expect(found.find((row) => row.nativeSessionId === "c1")?.parentNativeId).toBe("m-old");
    expect(found.find((row) => row.nativeSessionId === "m-old")?.child).toBe(false);
  });

  test("a mother with two hundred parts is read in less than a second", async () => {
    const { dbPath, db } = createZCodeBase(createTempDir());
    const now = Date.now();
    addSession(db, { id: "m1", updatedAt: now });
    addSession(db, { id: "c1", parent: "m1", updatedAt: now - 1_000 });
    const parts: Array<Record<string, unknown>> = Array.from({ length: 199 }, (_, index) => ({
      type: "tool",
      tool: "Read",
      callID: `call-${index}`,
      state: { status: "completed", input: { file_path: `src/file-${index}.ts` }, output: "ok" },
    }));
    parts.push(spawnPart("c1", "Summarize the dashboard", "general-purpose"));
    addMessage(db, { id: "msg-step", session: "m1", role: "assistant", at: now - 2_000, parts });
    db.close();

    const started = performance.now();
    const found = await new ZCodeAdapter({ dbPath }).discoverSessions();
    const duration = performance.now() - started;
    expect(duration).toBeLessThan(1000);
    const child = found.find((row) => row.nativeSessionId === "c1");
    expect(child?.subagentTask).toBe("Summarize the dashboard");
    expect(child?.subagentType).toBe("general-purpose");
  });
});
