import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { isSubagent } from "@thinnytt/shared";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType, type SessionRecord, type ServerEvent, type SessionTitleSource } from "@thinnytt/shared";
import { ClaudeAdapter } from "../src/adapters/claude";
import { HermesAdapter } from "../src/adapters/hermes";
import { ZCodeAdapter } from "../src/adapters/zcode";
import type {
  AgentAdapter,
  DiscoveredSession,
  SessionOpening,
  StartTurnOptions,
  TurnHandle,
  TurnResult,
} from "../src/adapters/types";
import { ThinnyDatabase, legacyTitleSource, type UpsertDiscoveredSessionInput } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { SessionTitler, TITLE_MAX, cleanTitle, titleRequest } from "../src/session-titles";

const tempDirs: string[] = [];
let orchestrator: ThinnyOrchestrator | null = null;

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "thinny-session-titles-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  if (orchestrator) {
    await orchestrator.shutdown();
    orchestrator = null;
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
/** The opening of a brief given to a helper agent, as its controller writes it. */
const BRIEF =
  "You are the reviewer of Task 8 of an implementation plan, under subagent-driven development. Read the whole change before you say a word of it.";
const START_OF_A_BRIEF = "You are reviewing one round of work in the repository at /Users/x/repo. Read-only ...";

interface ZCodeSeed {
  id: string;
  title: string;
  source?: string | null;
  parent?: string | null;
}

/** A base of ZCode, holding the given sessions: as written today, or as an older one writes it. */
function zcodeBase(root: string, seeds: ZCodeSeed[], options: { sourceColumn?: boolean; transcript?: boolean } = {}): string {
  const dbPath = join(root, "db.sqlite");
  const sourceColumn = options.sourceColumn ?? true;
  const fixture = new Database(dbPath, { create: true });
  if (sourceColumn) {
    fixture.exec(`
      CREATE TABLE session (
        id TEXT PRIMARY KEY, directory TEXT, title TEXT, title_source TEXT, parent_id TEXT,
        time_created INTEGER, time_updated INTEGER, time_archived INTEGER, time_deleted INTEGER, last_outcome TEXT
      );
    `);
  } else {
    fixture.exec(`
      CREATE TABLE session (
        id TEXT PRIMARY KEY, directory TEXT, title TEXT, parent_id TEXT,
        time_created INTEGER, time_updated INTEGER, time_archived INTEGER, time_deleted INTEGER, last_outcome TEXT
      );
    `);
  }
  if (options.transcript ?? true) {
    fixture.exec(`
      CREATE TABLE message (
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL,
        data TEXT NOT NULL, sequence INTEGER
      );
      CREATE TABLE part (
        id TEXT PRIMARY KEY, message_id TEXT NOT NULL, session_id TEXT NOT NULL, time_created INTEGER NOT NULL,
        time_updated INTEGER NOT NULL, data TEXT NOT NULL, sequence INTEGER
      );
    `);
  }
  if (sourceColumn) {
    const head = fixture.query(
      "INSERT INTO session (id, directory, title, title_source, parent_id, time_created, time_updated, time_archived, time_deleted, last_outcome) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    seeds.forEach((seed, index) => {
      head.run(seed.id, "/tmp/repo-z", seed.title, seed.source ?? "first_input", seed.parent ?? null, 1764580000000 + index, 1764580500000 + index, null, null, "completed");
    });
  } else {
    const head = fixture.query(
      "INSERT INTO session (id, directory, title, parent_id, time_created, time_updated, time_archived, time_deleted, last_outcome) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    seeds.forEach((seed, index) => {
      head.run(seed.id, "/tmp/repo-z", seed.title, seed.parent ?? null, 1764580000000 + index, 1764580500000 + index, null, null, "completed");
    });
  }
  fixture.close();
  return dbPath;
}

/** A message of a session of ZCode, with the text parts written in it. */
function zcodeMessage(
  dbPath: string,
  row: { id: string; session: string; role: string; seq: number; synthetic?: boolean; texts: string[] },
): void {
  const fixture = new Database(dbPath);
  fixture
    .query("INSERT INTO message VALUES (?, ?, ?, ?, ?, ?)")
    .run(row.id, row.session, 1764580000000 + row.seq, 1764580000000 + row.seq, JSON.stringify({ role: row.role, ...(row.synthetic ? { synthetic: true } : {}) }), row.seq);
  const part = fixture.query("INSERT INTO part VALUES (?, ?, ?, ?, ?, ?, ?)");
  row.texts.forEach((text, index) =>
    part.run(`${row.id}-p${index}`, row.id, row.session, 1764580000001 + row.seq, 1764580000001 + row.seq, JSON.stringify({ type: "text", text }), index),
  );
  fixture.close();
}

interface HermesSeed {
  id: string;
  title?: string | null;
  source?: string | null;
  parent?: string | null;
  first?: string;
}

/** A base of Hermes, holding the given sessions and, for some, their first message. */
function hermesBase(root: string, seeds: HermesSeed[], options: { sourceColumn?: boolean } = {}): string {
  const dbPath = join(root, "state.db");
  const sourceColumn = options.sourceColumn ?? true;
  const fixture = new Database(dbPath, { create: true });
  if (sourceColumn) {
    fixture.exec(`
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY, title TEXT, display_name TEXT, title_source TEXT, parent_session_id TEXT,
        cwd TEXT, source TEXT, started_at REAL, ended_at REAL, end_reason TEXT, model TEXT
      );
      CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT, timestamp REAL NOT NULL);
    `);
  } else {
    fixture.exec(`
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY, title TEXT, display_name TEXT, parent_session_id TEXT,
        cwd TEXT, source TEXT, started_at REAL, ended_at REAL, end_reason TEXT, model TEXT
      );
      CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT, timestamp REAL NOT NULL);
    `);
  }
  if (sourceColumn) {
    const head = fixture.query(
      "INSERT INTO sessions (id, title, display_name, title_source, parent_session_id, cwd, source, started_at, ended_at, end_reason, model) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    seeds.forEach((seed, index) => {
      const at = 1797700000 + index * 3600;
      head.run(seed.id, seed.title ?? null, null, seed.source ?? null, seed.parent ?? null, "/tmp/repo-h", "cron", at, at + 60, "completed", "glm");
      if (seed.first) fixture.query("INSERT INTO messages (session_id, role, content, timestamp) VALUES (?, ?, ?, ?)").run(seed.id, "user", seed.first, at + 1);
    });
  } else {
    const head = fixture.query(
      "INSERT INTO sessions (id, title, display_name, parent_session_id, cwd, source, started_at, ended_at, end_reason, model) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    seeds.forEach((seed, index) => {
      const at = 1797700000 + index * 3600;
      head.run(seed.id, seed.title ?? null, null, seed.parent ?? null, "/tmp/repo-h", "cron", at, at + 60, "completed", "glm");
    });
  }
  fixture.close();
  return dbPath;
}

/** What the adapter of an agent answers, changed by the test between two readings. */
class ReadingAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  /** Asked for its sessions: these tests drive the walks of discovery. */
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES, discovery: true };
  public items: DiscoveredSession[] = [];
  public openings = new Map<string, SessionOpening | null>();

  constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect(): Promise<AgentAvailability> {
    return { agentType: this.agentType, installed: true, binaryPath: `/mock/${this.agentType}`, acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions(): Promise<DiscoveredSession[]> {
    return this.items;
  }

  public async readSessionOpening(nativeSessionId: string): Promise<SessionOpening | null> {
    return this.openings.get(nativeSessionId) ?? null;
  }

  public startOrContinueTurn(_opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    return { handle: { cancel: async () => undefined }, resultPromise: new Promise<TurnResult>(() => undefined) };
  }
}

/** The model of the assistant, as the naming sees it: it answers what the test gives it, or fails. */
class FakeModel {
  public asked: Array<{ system: string; user: string; maxTokens: number }> = [];
  public failing = false;
  private answers: string[];

  constructor(answers: string[] = []) {
    this.answers = answers;
  }

  public ask = async (system: string, user: string, maxTokens: number): Promise<string | null> => {
    this.asked.push({ system, user, maxTokens });
    if (this.failing) return null;
    return this.answers.shift() ?? "Revue de la tâche 8 : contexte et modèles";
  };
}

/** A session read from an agent, as the orchestrator hands it to the base. */
function discoveredRow(nativeId: string, minutesAgo = 10, over: Partial<UpsertDiscoveredSessionInput> = {}): UpsertDiscoveredSessionInput {
  return {
    projectId: null,
    projectName: "No project",
    agentType: "zcode",
    nativeSessionId: nativeId,
    cwd: "/tmp/repo-z",
    title: START_OF_A_BRIEF,
    status: "completed",
    lastSummary: "Outcome: completed",
    createdAt: new Date(Date.now() - (minutesAgo + 30) * MINUTE).toISOString(),
    updatedAt: new Date(Date.now() - minutesAgo * MINUTE).toISOString(),
    archivedAt: null,
    ...over,
  };
}

function sourceOf(db: ThinnyDatabase, nativeId: string): string | undefined {
  return db.getSessionByNativeId("zcode", nativeId)?.titleSource;
}

interface TitlerHarness {
  titler: SessionTitler;
  titled: SessionRecord[];
  pauses: number[];
}

/** A naming queue on a real base, whose waits are written down instead of being waited. */
function harness(
  db: ThinnyDatabase,
  options: {
    model?: FakeModel | null;
    openings?: Record<string, SessionOpening | null>;
    askTimeoutMs?: number;
    now?: () => number;
  } = {},
): TitlerHarness {
  const titled: SessionRecord[] = [];
  const pauses: number[] = [];
  const titler = new SessionTitler(db, {
    readOpening: async (session) => {
      const openings = options.openings ?? {};
      const nativeId = session.nativeSessionId ?? "";
      // A session the test names is answered as it says, nothing included; any other gets a brief.
      return Object.hasOwn(openings, nativeId) ? (openings[nativeId] ?? null) : { text: BRIEF, parentTitle: null };
    },
    onTitled: (session) => titled.push(session),
    askTimeoutMs: options.askTimeoutMs,
    now: options.now,
  });
  titler.pause = async (ms) => {
    pauses.push(ms);
  };
  titler.ask = options.model === null ? null : (options.model ?? new FakeModel()).ask;
  return { titler, titled, pauses };
}

describe("the source of a title, read from the base of its agent", () => {
  test("ZCode: a title its model wrote is the agent's, one typed by the owner is the owner's, the start of the first message is a placeholder", async () => {
    const dbPath = zcodeBase(createTempDir(), [
      { id: "gen", title: "Refonte CMS type Figma avec édition en preview", source: "generated" },
      { id: "own", title: "Compte rendu du lundi", source: "custom" },
      { id: "raw", title: "You are reviewing an UNCOMMITTED working tree. Read-only ...", source: "first_input" },
    ]);

    const found = new Map((await new ZCodeAdapter({ dbPath }).discoverSessions()).map((item) => [item.nativeSessionId, item]));

    expect(found.get("gen")?.titleSource).toBe("agent");
    expect(found.get("own")?.titleSource).toBe("owner");
    expect(found.get("raw")?.titleSource).toBe("placeholder");
  });

  test("a base written by an older ZCode keeps no source: its sessions are still read, each with a placeholder", async () => {
    const dbPath = zcodeBase(createTempDir(), [{ id: "old", title: "Refactor auth" }], { sourceColumn: false });

    const found = await new ZCodeAdapter({ dbPath }).discoverSessions();

    expect(found.map((item) => item.nativeSessionId)).toEqual(["old"]);
    expect(found[0]?.titleSource).toBe("placeholder");
  });

  test("Hermes: a name typed by the owner is the owner's, one its model wrote is the agent's, no title is a placeholder", async () => {
    const dbPath = hermesBase(createTempDir(), [
      { id: "h-own", title: "[bot:scout] Veille arXiv · Dec 19 15:48", source: "user" },
      { id: "h-llm", title: "Digest du matin", source: "llm" },
      { id: "h-derived", title: "Résumé de la semaine", source: "derived" },
      { id: "h-none", title: null },
    ]);

    const found = new Map((await new HermesAdapter({ dbPath }).discoverSessions()).map((item) => [item.nativeSessionId, item]));

    expect(found.get("h-own")?.titleSource).toBe("owner");
    expect(found.get("h-llm")?.titleSource).toBe("agent");
    expect(found.get("h-derived")?.titleSource).toBe("agent");
    expect(found.get("h-none")?.titleSource).toBe("placeholder");
  });

  test("a base written by an older Hermes keeps no source: its sessions are still read", async () => {
    const dbPath = hermesBase(createTempDir(), [{ id: "h-old", title: "Digest du matin" }], { sourceColumn: false });

    const found = await new HermesAdapter({ dbPath }).discoverSessions();

    expect(found.map((item) => item.nativeSessionId)).toEqual(["h-old"]);
    expect(found[0]?.titleSource).toBe("placeholder");
  });

  test("Claude Code writes no title: the start of the first message is a placeholder", async () => {
    const root = createTempDir();
    const projectDir = join(root, "projects", "-tmp-demo-project");
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(
      join(projectDir, "claude-sess-1.jsonl"),
      `${JSON.stringify({ type: "user", sessionId: "claude-sess-1", cwd: "/tmp/demo-project", message: { content: "Add dark mode support" } })}\n`,
    );

    const found = await new ClaudeAdapter({ projectsDir: join(root, "projects") }).discoverSessions();

    expect(found[0]?.title).toContain("Add dark mode support");
    expect(found[0]?.titleSource).toBe("placeholder");
  });
});

describe("the first message of a session, read when a title has to be written", () => {
  test("ZCode: the first request, not what was written for the model alone, and the title of the session it is a subagent of", async () => {
    const dbPath = zcodeBase(createTempDir(), [
      { id: "parent", title: "Intégrer open-connector dans services externes" },
      { id: "child", title: "You are the reviewer of Task 8 of an implementation pl...", parent: "parent" },
    ]);
    zcodeMessage(dbPath, { id: "m0", session: "child", role: "assistant", seq: 0, texts: [] });
    zcodeMessage(dbPath, { id: "m1", session: "child", role: "user", seq: 1, synthetic: true, texts: ["Environment: macOS"] });
    zcodeMessage(dbPath, { id: "m2", session: "child", role: "user", seq: 2, texts: ["", BRIEF] });

    expect(await new ZCodeAdapter({ dbPath }).readSessionOpening!("child")).toEqual({
      text: BRIEF,
      parentTitle: "Intégrer open-connector dans services externes",
    });
  });

  test("ZCode: a session nobody works under has no parent, and one gone from the base answers nothing", async () => {
    const dbPath = zcodeBase(createTempDir(), [{ id: "main", title: "Extraire les liens d'un thread X" }]);
    zcodeMessage(dbPath, { id: "m0", session: "main", role: "user", seq: 0, texts: ["Extraire les liens d'un thread X et les mettre dans un tableau."] });

    const adapter = new ZCodeAdapter({ dbPath });

    expect(await adapter.readSessionOpening!("main")).toEqual({
      text: "Extraire les liens d'un thread X et les mettre dans un tableau.",
      parentTitle: null,
    });
    expect(await adapter.readSessionOpening!("gone")).toBeNull();
  });

  test("ZCode: a base written before its transcript answers nothing, and leaves the session as it is", async () => {
    const dbPath = zcodeBase(createTempDir(), [{ id: "old", title: "Refactor auth" }], { transcript: false });

    expect(await new ZCodeAdapter({ dbPath }).readSessionOpening!("old")).toBeNull();
  });

  test("Hermes: the first message of the session and the title of its parent", async () => {
    const dbPath = hermesBase(createTempDir(), [
      { id: "h-parent", title: "Veille du matin" },
      {
        id: "h-child",
        parent: "h-parent",
        first: "[IMPORTANT: You are running as a scheduled cron job.] Fais le point sur les dépôts.",
      },
    ]);

    const adapter = new HermesAdapter({ dbPath });

    expect(await adapter.readSessionOpening!("h-child")).toEqual({
      text: "[IMPORTANT: You are running as a scheduled cron job.] Fais le point sur les dépôts.",
      parentTitle: "Veille du matin",
    });
    expect(await adapter.readSessionOpening!("h-gone")).toBeNull();
  });

  test("Claude Code: the first message of its record, and nothing for a session it no longer holds", async () => {
    const root = createTempDir();
    const projectDir = join(root, "projects", "-tmp-demo-project");
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(
      join(projectDir, "claude-sess-1.jsonl"),
      [
        JSON.stringify({ type: "user", sessionId: "claude-sess-1", cwd: "/tmp/demo-project", message: { content: "Add dark mode support" } }),
        JSON.stringify({ type: "assistant", sessionId: "claude-sess-1", message: { content: [{ type: "text", text: "Done." }] } }),
      ].join("\n") + "\n",
    );

    const adapter = new ClaudeAdapter({ projectsDir: join(root, "projects") });

    expect(await adapter.readSessionOpening!("claude-sess-1")).toEqual({ text: "Add dark mode support", parentTitle: null });
    expect(await adapter.readSessionOpening!("claude-gone")).toBeNull();
  });
});

describe("the title of a session in the base", () => {
  test("follows its agent once the agent names the session: the start of its first message does not stay for good", () => {
    const db = new ThinnyDatabase(":memory:");

    db.upsertDiscoveredSession(discoveredRow("n1", 10, { titleSource: "placeholder" }));
    expect(db.getSessionByNativeId("zcode", "n1")?.title).toBe(START_OF_A_BRIEF);

    db.upsertDiscoveredSession(discoveredRow("n1", 5, { title: "Refonte CMS type Figma avec édition en preview", titleSource: "agent" }));

    const after = db.getSessionByNativeId("zcode", "n1");
    expect(after?.title).toBe("Refonte CMS type Figma avec édition en preview");
    expect(after?.titleSource).toBe("agent");
  });

  test("a name typed by the owner in its agent is kept against anything read afterwards", () => {
    const db = new ThinnyDatabase(":memory:");
    db.upsertDiscoveredSession(discoveredRow("n1", 10, { title: "Compte rendu du lundi", titleSource: "owner" }));

    db.upsertDiscoveredSession(discoveredRow("n1", 5, { title: START_OF_A_BRIEF, titleSource: "placeholder" }));
    db.upsertDiscoveredSession(discoveredRow("n1", 2, { title: "Un nom écrit par le modèle de l'agent", titleSource: "agent" }));

    const after = db.getSessionByNativeId("zcode", "n1");
    expect(after?.title).toBe("Compte rendu du lundi");
    expect(after?.titleSource).toBe("owner");
  });

  test("a title written by ThinnyTT stands against a reading that brings the start of the first message again, and gives way to one its agent wrote", () => {
    const db = new ThinnyDatabase(":memory:");
    db.upsertDiscoveredSession(discoveredRow("n1", 10));
    const written = db.setSessionTitle(db.getSessionByNativeId("zcode", "n1")!.id, "Revue de la tâche 8 : contexte et modèles", "model");
    expect(written?.title).toBe("Revue de la tâche 8 : contexte et modèles");
    expect(written?.titleSource).toBe("model");

    db.upsertDiscoveredSession(discoveredRow("n1", 5, { title: START_OF_A_BRIEF, titleSource: "placeholder" }));
    expect(sourceOf(db, "n1")).toBe("model");
    expect(db.getSessionByNativeId("zcode", "n1")?.title).toBe("Revue de la tâche 8 : contexte et modèles");

    db.upsertDiscoveredSession(discoveredRow("n1", 2, { title: "Revue de la tâche 8 du plan", titleSource: "agent" }));
    const after = db.getSessionByNativeId("zcode", "n1");
    expect(after?.title).toBe("Revue de la tâche 8 du plan");
    expect(after?.titleSource).toBe("agent");
  });

  test("a title its agent wrote stands against a reading that brings the start of the first message again", () => {
    const db = new ThinnyDatabase(":memory:");
    db.upsertDiscoveredSession(discoveredRow("n1", 10, { title: "Refonte CMS type Figma", titleSource: "agent" }));

    db.upsertDiscoveredSession(discoveredRow("n1", 5, { title: START_OF_A_BRIEF, titleSource: "placeholder" }));

    expect(db.getSessionByNativeId("zcode", "n1")?.title).toBe("Refonte CMS type Figma");
    expect(sourceOf(db, "n1")).toBe("agent");
  });

  test("a title written by ThinnyTT replaces a placeholder only: one that arrived from the agent since is kept", () => {
    const db = new ThinnyDatabase(":memory:");
    db.upsertDiscoveredSession(discoveredRow("n1", 10));
    db.upsertDiscoveredSession(discoveredRow("n2", 10, { title: "Un nom de l'agent", titleSource: "agent" }));

    expect(db.setSessionTitle(db.getSessionByNativeId("zcode", "n1")!.id, "Revue de la tâche 8", "model")?.titleSource).toBe("model");
    expect(db.setSessionTitle(db.getSessionByNativeId("zcode", "n2")!.id, "Trop tard", "model")).toBeNull();
    expect(db.getSessionByNativeId("zcode", "n2")?.title).toBe("Un nom de l'agent");
  });

  test("a session ThinnyTT runs keeps the title it was given, whatever a reading brings", () => {
    const db = new ThinnyDatabase(":memory:");
    const own = db.createSession({
      projectId: null,
      projectName: "No project",
      agentType: "zcode",
      nativeSessionId: "n-own",
      cwd: "/tmp/repo-z",
      title: "Briefing quotidien",
      status: "completed",
    });

    db.upsertDiscoveredSession(
      discoveredRow("n-own", 5, { title: "ZCode 1a2b3c4d", titleSource: "placeholder", createdAt: own.createdAt, updatedAt: own.updatedAt }),
    );
    db.upsertDiscoveredSession(
      discoveredRow("n-own", 2, { title: "Un nom écrit par la suite", titleSource: "agent", createdAt: own.createdAt, updatedAt: own.updatedAt }),
    );

    const after = db.getSession(own.id);
    expect(after?.title).toBe("Briefing quotidien");
    expect(after?.titleSource).toBe("daemon");
  });

  test("a reading that says nothing of its source is taken for a placeholder", () => {
    const db = new ThinnyDatabase(":memory:");
    db.upsertDiscoveredSession({ ...discoveredRow("n1", 10), titleSource: undefined });

    expect(sourceOf(db, "n1")).toBe("placeholder");

    db.upsertDiscoveredSession({ ...discoveredRow("n1", 5), title: "Autre début de message encore plus long", titleSource: undefined });
    expect(db.getSessionByNativeId("zcode", "n1")?.title).toBe("Autre début de message encore plus long");
  });

  test("the sessions still waiting for a title are the ones read from an agent, not archived, changed since the given date, the newest first", () => {
    const db = new ThinnyDatabase(":memory:");
    db.upsertDiscoveredSession(discoveredRow("n-old", 40 * 24 * 60));
    db.upsertDiscoveredSession(discoveredRow("n-recent", 30));
    db.upsertDiscoveredSession(discoveredRow("n-named", 10, { title: "Un nom de l'agent", titleSource: "agent" }));
    db.upsertDiscoveredSession(discoveredRow("n-archived", 15, { archivedAt: new Date(Date.now() - MINUTE).toISOString() }));
    db.createSession({
      projectId: null,
      projectName: "No project",
      agentType: "zcode",
      nativeSessionId: "n-own",
      cwd: "/tmp/repo-z",
      title: "Briefing quotidien",
      status: "completed",
      updatedAt: new Date(Date.now() - MINUTE).toISOString(),
    });

    const waiting = db.listSessionsToTitle(new Date(Date.now() - 30 * DAY).toISOString());

    expect(waiting.map((session) => session.nativeSessionId)).toEqual(["n-recent"]);
  });
});

describe("a base written before the source of a title was kept", () => {
  test("says it from the shape of each title when it is opened again", () => {
    const dir = createTempDir();
    const path = join(dir, "base.sqlite");
    const before = new ThinnyDatabase(path);
    const seed = (nativeId: string, origin: "managed" | "discovered", agentType: AgentType, title: string) =>
      before.createSession({ projectId: null, projectName: "No project", agentType, nativeSessionId: nativeId, cwd: "/tmp/repo", title, status: "completed", origin });
    seed("n-cut", "discovered", "zcode", "You are reviewing one round of work in the repo...");
    seed("n-untitled", "discovered", "zcode", "Untitled session");
    seed("n-default", "discovered", "hermes", "Hermes cron_fbe");
    seed("n-hook", "discovered", "claude", "claude (ThinnyTT)");
    seed("n-named", "discovered", "zcode", "Intégrer open-connector dans services externes");
    seed("n-own", "managed", "claude", "Briefing quotidien");
    before.close();

    // A base of before holds neither the column nor the mark of the repair.
    const raw = new Database(path);
    raw.exec("ALTER TABLE sessions DROP COLUMN title_source");
    raw.query("DELETE FROM schema_flags WHERE flag = ?").run("session_title_source");
    raw.close();

    const db = new ThinnyDatabase(path);
    try {
      expect(sourceOf(db, "n-cut")).toBe("placeholder");
      expect(sourceOf(db, "n-untitled")).toBe("placeholder");
      expect(db.getSessionByNativeId("hermes", "n-default")?.titleSource).toBe("placeholder");
      expect(db.getSessionByNativeId("claude", "n-hook")?.titleSource).toBe("placeholder");
      expect(sourceOf(db, "n-named")).toBe("agent");
      expect(db.getSessionByNativeId("claude", "n-own")?.titleSource).toBe("daemon");
    } finally {
      db.close();
    }

    // Reopened again, a base already read is left as it is.
    const again = new ThinnyDatabase(path);
    try {
      expect(sourceOf(again, "n-named")).toBe("agent");
    } finally {
      again.close();
    }
  });

  test("the shape alone says it: a start cut short, a default name or an empty title is a placeholder, any other title is its agent's", () => {
    const named: SessionTitleSource = legacyTitleSource("discovered", "zcode", "Refonte CMS type Figma");
    expect(named).toBe("agent");
    expect(legacyTitleSource("discovered", "zcode", "You are reviewing a change set in the reposit...")).toBe("placeholder");
    expect(legacyTitleSource("discovered", "zcode", "ZCode 1a2b3c4d")).toBe("placeholder");
    expect(legacyTitleSource("discovered", "claude", "Claude session 1a2b3c4d")).toBe("placeholder");
    expect(legacyTitleSource("discovered", "hermes", "Hermes cron_fbe")).toBe("placeholder");
    expect(legacyTitleSource("discovered", "claude", "claude (ThinnyTT)")).toBe("placeholder");
    expect(legacyTitleSource("discovered", "zcode", "Untitled session")).toBe("placeholder");
    expect(legacyTitleSource("discovered", "zcode", "")).toBe("placeholder");
    expect(legacyTitleSource("managed", "zcode", "")).toBe("daemon");
  });
});

describe("the title the model writes", () => {
  test("keeps one line, without quotes, label or markdown, and without its last period", () => {
    expect(cleanTitle("« Refonte CMS type Figma »", BRIEF)).toBe("Refonte CMS type Figma");
    expect(cleanTitle("Titre : Relecture de sécurité du site Majo\nLe reste est une explication.", BRIEF)).toBe(
      "Relecture de sécurité du site Majo",
    );
    expect(cleanTitle("**Revue de la tâche 8**.", BRIEF)).toBe("Revue de la tâche 8");
    expect(cleanTitle('"Désactiver le mode Expert"', BRIEF)).toBe("Désactiver le mode Expert");
  });

  test("is cut at a word when it is too long", () => {
    const long = "Relecture complète de tout ce qui a été écrit pendant la nuit pour le rapport de suivi du projet ThinnyTT";
    const title = cleanTitle(long, BRIEF)!;

    expect(title.length).toBeLessThanOrEqual(TITLE_MAX);
    expect(long.startsWith(title)).toBe(true);
    expect(title.endsWith(" ")).toBe(false);
  });

  test("loses the word of liaison a cut leaves last", () => {
    // What follows the cut is lost: a word that only tied it to the rest would hang at the end.
    expect(cleanTitle("Revue de l'affichage des sessions projet avec statut et couleurs", BRIEF)).toBe(
      "Revue de l'affichage des sessions projet avec statut",
    );
    expect(cleanTitle("Align the ledger page copy of the site with the truth of the product", BRIEF)).toBe(
      "Align the ledger page copy of the site with the truth",
    );
    // Nothing is cut, nothing is lost: a short title stands as it came, its last word with it.
    expect(cleanTitle("Palette et thème", BRIEF)).toBe("Palette et thème");
  });

  test("refuses an answer that gives the role again, repeats the message or says nothing", () => {
    expect(cleanTitle("You are the reviewer of Task 8 of an implementation plan", BRIEF)).toBeNull();
    expect(cleanTitle("Tu es relecteur de conformité, en lecture seule", BRIEF)).toBeNull();
    expect(cleanTitle("", BRIEF)).toBeNull();
    expect(cleanTitle("   \n  ", BRIEF)).toBeNull();
    expect(cleanTitle("ok", BRIEF)).toBeNull();
    expect(cleanTitle(BRIEF.slice(0, 30), BRIEF)).toBeNull();
    // The start of a message that is no role, given back as it is.
    expect(cleanTitle("Relecture de sécurité, en LECTURE SEULE", "Relecture de sécurité, en LECTURE SEULE, du site « Majo »")).toBeNull();
  });

  test("is asked with the session, its parent, and the start and the end of a long first message", () => {
    const opening = `${BRIEF}\n\n${"Détail de la tâche. ".repeat(400)}Signale ce que tu as laissé de côté.`;
    const short = titleRequest({ opening: BRIEF, parentTitle: null, project: "ThinnyTT", agent: "ZCode" });
    const long = titleRequest({ opening, parentTitle: "Intégrer open-connector dans services externes", project: "ThinnyTT", agent: "ZCode" });

    expect(short).toContain('Session of: ZCode in the project "ThinnyTT"');
    expect(short).toContain(BRIEF);
    expect(short).not.toContain("Subagent");
    expect(short).not.toContain("left out");
    expect(long).toContain('Subagent of the session: "Intégrer open-connector dans services externes"');
    expect(long).toContain(BRIEF);
    expect(long).toContain("Signale ce que tu as laissé de côté.");
    expect(long).toContain("left out");
  });
});

describe("the queue that names the sessions", () => {
  test("writes the title the model gives on a session still named by its first message, and hands it back to be announced", async () => {
    const db = new ThinnyDatabase(":memory:");
    const row = discoveredRow("n1", 10);
    db.upsertDiscoveredSession(row);
    const model = new FakeModel(["Revue de la tâche 8 : contexte et modèles"]);
    const { titler, titled } = harness(db, { model });

    titler.kick();
    await titler.settle();

    const after = db.getSessionByNativeId("zcode", "n1");
    if (!after) throw new Error("The session is gone.");
    expect(after.title).toBe("Revue de la tâche 8 : contexte et modèles");
    expect(after.titleSource).toBe("model");
    expect(after.updatedAt).toBe(row.updatedAt);
    expect(titled).toHaveLength(1);
    expect(titled[0]?.id).toBe(after.id);
    expect(model.asked).toHaveLength(1);
    expect(model.asked[0]?.maxTokens).toBeGreaterThan(20);
  });

  test("gives the model the first message read from the agent, with the parent of a subagent", async () => {
    const db = new ThinnyDatabase(":memory:");
    db.upsertDiscoveredSession(discoveredRow("n1", 10, { projectName: "ThinnyTT" }));
    const model = new FakeModel();
    const { titler } = harness(db, { model, openings: { n1: { text: BRIEF, parentTitle: "Intégrer open-connector dans services externes" } } });

    titler.kick();
    await titler.settle();

    expect(model.asked[0]?.user).toContain('Subagent of the session: "Intégrer open-connector dans services externes"');
    expect(model.asked[0]?.user).toContain(BRIEF);
    expect(model.asked[0]?.system).toContain("ONLY the title");
  });

  test("asks nothing for a session that is no longer a placeholder, nor for one ThinnyTT runs", async () => {
    const db = new ThinnyDatabase(":memory:");
    db.upsertDiscoveredSession(discoveredRow("n-named", 10, { title: "Un nom de l'agent", titleSource: "agent" }));
    db.createSession({ projectId: null, projectName: "No project", agentType: "zcode", nativeSessionId: "n-own", cwd: "/tmp/repo", title: "Briefing quotidien", status: "completed" });
    const model = new FakeModel();
    const { titler } = harness(db, { model });

    titler.kick();
    await titler.settle();

    expect(model.asked).toHaveLength(0);
  });

  test("a subagent is never asked to the model", async () => {
    const db = new ThinnyDatabase(":memory:");
    const child = db.upsertDiscoveredSession(discoveredRow("n-child", 10, { child: true, parentNativeId: "native-m", titleSource: "placeholder" }));
    const model = new FakeModel();
    const { titler } = harness(db, { model });
    expect(isSubagent(db.getSession(child.id)!)).toBe(true);

    // The reading leaves a subagent out of the queue; should something slip one in all the same, the run skips it.
    (titler as unknown as { queue: string[] }).queue.push(child.id);
    await (titler as unknown as { run: () => Promise<void> }).run();

    expect(model.asked).toHaveLength(0);
    expect(db.getSessionByNativeId("zcode", "n-child")?.titleSource).toBe("placeholder");
  });

  test("waits four seconds between two sessions of the day and ten between the older ones", async () => {
    const db = new ThinnyDatabase(":memory:");
    db.upsertDiscoveredSession(discoveredRow("n-old", 3 * 24 * 60));
    db.upsertDiscoveredSession(discoveredRow("n-b", 20));
    db.upsertDiscoveredSession(discoveredRow("n-a", 10));
    const model = new FakeModel();
    const { titler, pauses } = harness(db, { model });

    titler.kick();
    await titler.settle();

    // The newest first.
    expect(model.asked).toHaveLength(3);
    expect(pauses).toEqual([4000, 4000, 10000]);
  });

  test("names next a session that begins while old ones are still waiting", async () => {
    const db = new ThinnyDatabase(":memory:");
    db.upsertDiscoveredSession(discoveredRow("n-older", 3 * 24 * 60));
    db.upsertDiscoveredSession(discoveredRow("n-old", 2 * 24 * 60));
    const model = new FakeModel();
    const answer = model.ask;
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let first = true;
    model.ask = async (system, user, maxTokens) => {
      const reply = await answer(system, user, maxTokens);
      if (first) {
        first = false;
        await held;
      }
      return reply;
    };
    const { titler } = harness(db, {
      model,
      openings: {
        "n-older": { text: "Brief of the older one", parentTitle: null },
        "n-old": { text: "Brief of the old one", parentTitle: null },
        "n-new": { text: "Brief of the new one", parentTitle: null },
      },
    });
    const nameOf = (call: { user: string }): string => (call.user.includes("older one") ? "older" : call.user.includes("old one") ? "old" : "new");

    titler.kick();
    // While the first old one is being named, a session begins: the next reading sees it.
    db.upsertDiscoveredSession(discoveredRow("n-new", 0));
    titler.kick();
    release();
    await titler.settle();

    // It is named right after the one in hand, not once the stock is through.
    expect(model.asked.map(nameOf)).toEqual(["old", "new", "older"]);
  });

  test("leaves alone a session whose request fails again and again", async () => {
    let clock = Date.now();
    const db = new ThinnyDatabase(":memory:");
    db.upsertDiscoveredSession(discoveredRow("n1", 10));
    const model = new FakeModel();
    model.failing = true;
    const { titler } = harness(db, { model, now: () => clock });

    for (let round = 0; round < 4; round += 1) {
      titler.kick();
      await titler.settle();
      clock += 15 * MINUTE + 1;
    }

    expect(model.asked).toHaveLength(3);
    expect(sourceOf(db, "n1")).toBe("placeholder");
    titler.stop();
  });

  test("leaves alone a session whose first message cannot be read, and does not ask again for it", async () => {
    const db = new ThinnyDatabase(":memory:");
    db.upsertDiscoveredSession(discoveredRow("n1", 10));
    const model = new FakeModel();
    const { titler } = harness(db, { model, openings: { n1: null } });

    titler.kick();
    await titler.settle();
    titler.kick();
    await titler.settle();

    expect(model.asked).toHaveLength(0);
    expect(sourceOf(db, "n1")).toBe("placeholder");
  });

  test("keeps the title when the answer cannot be used, and asks twice at the most for one session", async () => {
    const db = new ThinnyDatabase(":memory:");
    db.upsertDiscoveredSession(discoveredRow("n1", 10));
    const model = new FakeModel(["You are the reviewer of Task 8", "You are the reviewer of Task 8", "Revue de la tâche 8"]);
    const { titler } = harness(db, { model });

    titler.kick();
    await titler.settle();
    titler.kick();
    await titler.settle();
    titler.kick();
    await titler.settle();

    expect(model.asked).toHaveLength(2);
    expect(db.getSessionByNativeId("zcode", "n1")?.title).toBe(START_OF_A_BRIEF);
  });

  test("stops asking for a quarter of an hour when the model fails twice in a row, and takes the sessions back once it ended", async () => {
    let clock = Date.now();
    const db = new ThinnyDatabase(":memory:");
    ["9", "8", "7"].forEach((minutes, index) => db.upsertDiscoveredSession(discoveredRow(`n${index + 1}`, Number(minutes))));
    const model = new FakeModel();
    model.failing = true;
    const { titler } = harness(db, { model, now: () => clock });

    titler.kick();
    await titler.settle();
    expect(model.asked).toHaveLength(2);
    expect(titler.pausedUntil).toBe(clock + 15 * MINUTE);

    // Before the end of the pause, a new reading asks nothing more.
    model.failing = false;
    titler.kick();
    await titler.settle();
    expect(model.asked).toHaveLength(2);

    // Once it ended, the two that failed and the third one are named.
    clock += 15 * MINUTE + 1;
    titler.kick();
    await titler.settle();
    expect(model.asked).toHaveLength(5);
    expect(db.listSessionsToTitle(new Date(clock - 30 * DAY).toISOString())).toHaveLength(0);
    titler.stop();
  });

  test("gives up on a model that answers nothing in time, as on one that fails", async () => {
    const db = new ThinnyDatabase(":memory:");
    db.upsertDiscoveredSession(discoveredRow("n1", 10));
    db.upsertDiscoveredSession(discoveredRow("n2", 20));
    const { titler } = harness(db, { askTimeoutMs: 20 });

    titler.ask = () => new Promise<string | null>(() => undefined);
    titler.kick();
    await titler.settle();

    expect(sourceOf(db, "n1")).toBe("placeholder");
    expect(sourceOf(db, "n2")).toBe("placeholder");
    expect(titler.pausedUntil).toBeGreaterThan(Date.now());
    titler.stop();
  });

  test("asks nothing while there is no model, and names what waited once there is one", async () => {
    const db = new ThinnyDatabase(":memory:");
    db.upsertDiscoveredSession(discoveredRow("n1", 10));
    const { titler } = harness(db, { model: null });

    titler.kick();
    await titler.settle();
    expect(sourceOf(db, "n1")).toBe("placeholder");

    const model = new FakeModel(["Revue de la tâche 8"]);
    titler.ask = model.ask;
    titler.available = () => false;
    titler.kick();
    await titler.settle();
    expect(model.asked).toHaveLength(0);

    titler.available = () => true;
    titler.kick();
    await titler.settle();
    expect(db.getSessionByNativeId("zcode", "n1")?.title).toBe("Revue de la tâche 8");
  });
});

describe("the orchestrator", () => {
  function item(nativeId: string, title: string, titleSource: SessionTitleSource, minutesAgo = 10): DiscoveredSession {
    return {
      agentType: "zcode",
      nativeSessionId: nativeId,
      cwd: homedir(),
      title,
      titleSource,
      status: "completed",
      lastSummary: "Outcome: completed",
      createdAt: new Date(Date.now() - (minutesAgo + 30) * MINUTE).toISOString(),
      updatedAt: new Date(Date.now() - minutesAgo * MINUTE).toISOString(),
      archivedAt: null,
      child: true,
    };
  }

  test("shows a session under the name its agent gave it since the first reading", async () => {
    const zcode = new ReadingAdapter("zcode");
    zcode.items = [item("brief-1", "disable le mode expert ça ne sert a rien on va gardé que ...", "placeholder")];
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: false,
      adapters: { claude: new ReadingAdapter("claude"), zcode, hermes: new ReadingAdapter("hermes") },
    });
    await orchestrator.discoverExternalSessions();
    expect(orchestrator.db.getSessionByNativeId("zcode", "brief-1")?.title).toBe("disable le mode expert ça ne sert a rien on va gardé que ...");

    zcode.items = [item("brief-1", "Désactiver mode expert et détecter port local", "agent", 5)];
    await orchestrator.discoverExternalSessions();

    const after = orchestrator.db.getSessionByNativeId("zcode", "brief-1");
    expect(after?.title).toBe("Désactiver mode expert et détecter port local");
    expect(after?.titleSource).toBe("agent");
  });

  test("names a session read with the start of its first message, and announces the new title", async () => {
    const zcode = new ReadingAdapter("zcode");
    zcode.items = [item("brief-1", "You are the reviewer of Task 8 of an implementation pl...", "placeholder")];
    zcode.openings.set("brief-1", { text: BRIEF, parentTitle: "Intégrer open-connector dans services externes" });
    orchestrator = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: false,
      adapters: { claude: new ReadingAdapter("claude"), zcode, hermes: new ReadingAdapter("hermes") },
    });
    const model = new FakeModel(["Revue de la tâche 8 : contexte et modèles"]);
    orchestrator.sessionTitles.ask = model.ask;
    orchestrator.sessionTitles.pause = async () => undefined;
    const events: ServerEvent[] = [];
    orchestrator.onEvent((event) => events.push(event));

    await orchestrator.discoverExternalSessions();
    await orchestrator.sessionTitles.settle();

    const after = orchestrator.db.getSessionByNativeId("zcode", "brief-1");
    expect(after?.title).toBe("Revue de la tâche 8 : contexte et modèles");
    expect(after?.titleSource).toBe("model");
    expect(model.asked[0]?.user).toContain('Subagent of the session: "Intégrer open-connector dans services externes"');
    const announced = events.filter((event) => event.type === "session.updated").map((event) => (event.payload as SessionRecord).title);
    expect(announced).toContain("Revue de la tâche 8 : contexte et modèles");
  });
});
