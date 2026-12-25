import { Database } from "bun:sqlite";
import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import type { SessionMessage, SessionStatus, ThinnySettings } from "@thinnytt/shared";
import { DEFAULT_SETTINGS, isSessionVisibleInSlime, normalizeSettings } from "@thinnytt/shared";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { holdsOnlyImportedMessages, ThinnyDatabase } from "../src/db";

let db: ThinnyDatabase | null = null;

afterEach(() => {
  db?.close();
  db = null;
});

describe("ThinnyDatabase", () => {
  test("manages projects CRUD and lookup by name or path", () => {
    db = new ThinnyDatabase(":memory:");
    const p1 = db.upsertProject({
      name: "ThinnyTT",
      path: "/tmp/projects/ThinnyTT",
      defaultAgent: "claude",
      gitBranch: "main",
    });
    expect(p1.name).toBe("ThinnyTT");
    expect(p1.gitBranch).toBe("main");

    // Upsert on same path updates existing row
    const updated = db.upsertProject({
      name: "ThinnyTT Core",
      path: "/tmp/projects/ThinnyTT",
      defaultAgent: "hermes",
      gitBranch: "feat/daemon",
    });
    expect(updated.id).toBe(p1.id);
    expect(updated.defaultAgent).toBe("hermes");
    expect(updated.gitBranch).toBe("feat/daemon");

    expect(db.findProjectByNameOrPath("thinnytt")?.id).toBe(p1.id);
    expect(db.listProjects().length).toBe(1);

    expect(db.deleteProject(p1.id)).toBe(true);
    expect(db.listProjects().length).toBe(0);
  });

  test("handles session lifecycle: create, close, reopen, archive, and Slime visibility", () => {
    db = new ThinnyDatabase(":memory:");
    const project = db.upsertProject({
      name: "DemoApp",
      path: "/tmp/demo",
      defaultAgent: "claude",
      gitBranch: "main",
    });

    const session = db.createSession({
      projectId: project.id,
      projectName: project.name,
      agentType: "claude",
      cwd: project.path,
      title: "Fix login bug",
      status: "running",
    });

    expect(isSessionVisibleInSlime(session)).toBe(true);
    expect(db.listSessions({ activeOnly: true }).length).toBe(1);

    // Close removes from Slime without archiving
    const closed = db.closeSession(session.id)!;
    expect(closed.closedAt).not.toBeNull();
    expect(closed.archivedAt).toBeNull();
    expect(closed.status).toBe("completed");
    expect(isSessionVisibleInSlime(closed)).toBe(false);
    expect(db.listSessions({ activeOnly: true }).length).toBe(0);
    expect(db.listSessions({ archived: true }).length).toBe(0);

    // Reopen puts it back on Slime
    const reopened = db.reopenSession(session.id)!;
    expect(reopened.closedAt).toBeNull();
    expect(isSessionVisibleInSlime(reopened)).toBe(true);

    // Archive stores snapshot and marks archived
    db.addMessage({ sessionId: session.id, role: "user", content: "Fix login" });
    db.addMessage({ sessionId: session.id, role: "assistant", content: "Fixed!" });
    const archived = db.archiveSession(session.id)!;
    expect(archived.status).toBe("archived");
    expect(archived.archivedAt).not.toBeNull();
    expect(isSessionVisibleInSlime(archived)).toBe(false);
    expect(db.listSessions({ archived: true }).length).toBe(1);

    const snap = db.getArchiveSnapshot(session.id);
    expect(snap).not.toBeNull();
    expect(snap!.snapshotJson).toContain("Fix login");
  });

  test("upserts discovered sessions without overwriting user close or running state", () => {
    db = new ThinnyDatabase(":memory:");
    const first = db.upsertDiscoveredSession({
      projectId: null,
      projectName: "RepoA",
      agentType: "zcode",
      nativeSessionId: "zc-123",
      cwd: "/tmp/repo-a",
      title: "Initial task",
      status: "idle",
      lastSummary: "Started",
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-01T10:05:00.000Z",
      archivedAt: null,
    });

    db.updateSession(first.id, { status: "running" });

    const second = db.upsertDiscoveredSession({
      projectId: null,
      projectName: "RepoA",
      agentType: "zcode",
      nativeSessionId: "zc-123",
      cwd: "/tmp/repo-a",
      title: "Different title",
      status: "completed",
      lastSummary: "Done externally",
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-01T10:10:00.000Z",
      archivedAt: null,
    });

    expect(second.id).toBe(first.id);
    expect(second.status).toBe("running");
    // A title that is only what a reading brought follows the next reading: nothing named it for good.
    expect(second.title).toBe("Different title");
  });

  test("closes a session of an agent found finished, a subagent once it is read, and a failure left alone past the active window", () => {
    db = new ThinnyDatabase(":memory:");
    const start = Date.now();
    setSystemTime(new Date(start));
    try {
      const read = (nativeSessionId: string, status: SessionStatus, updatedAt: string, child = false) =>
        db!.upsertDiscoveredSession({
          projectId: null,
          projectName: "RepoA",
          agentType: "zcode",
          nativeSessionId,
          cwd: "/tmp/repo-a",
          title: nativeSessionId,
          status,
          lastSummary: "Note",
          createdAt: updatedAt,
          updatedAt,
          archivedAt: null,
          child,
        });
      const ago = (ms: number) => new Date(start - ms).toISOString();

      // Open and working, then found finished: closed, as it is when discovered finished.
      expect(read("zc-finished", "idle", ago(60_000)).closedAt).toBeNull();
      const finished = read("zc-finished", "completed", ago(30_000));
      expect(finished.status).toBe("completed");
      expect(finished.closedAt).toBe(new Date(start).toISOString());

      // Reopened by hand, it stays open while nothing changes for it.
      db.reopenSession(finished.id);
      expect(read("zc-finished", "completed", ago(30_000)).closedAt).toBeNull();

      // A subagent ends inside its parent: read in any state, it is not left open.
      for (const status of ["idle", "completed", "error"] as const) {
        expect(read(`zc-child-${status}`, status, ago(60_000), true).closedAt).toBeTruthy();
      }

      // A failure, like a session at rest, stays open for the active window, then closes on its own.
      const failedAt = ago(60_000);
      const restingAt = ago(120_000);
      expect(read("zc-failure", "error", failedAt).closedAt).toBeNull();
      expect(read("zc-resting", "idle", restingAt).closedAt).toBeNull();
      expect(read("zc-failure", "error", failedAt).closedAt).toBeNull();
      setSystemTime(new Date(start + 13 * 60 * 60 * 1000));
      expect(read("zc-failure", "error", failedAt).closedAt).toBeTruthy();
      expect(read("zc-resting", "idle", restingAt).closedAt).toBeTruthy();

      // A session ThinnyTT started itself waits for the owner, however old.
      const own = db.createSession({
        projectId: null,
        projectName: "RepoA",
        origin: "managed",
        agentType: "zcode",
        nativeSessionId: "zc-own",
        cwd: "/tmp/repo-a",
        title: "Its own",
        status: "error",
        updatedAt: restingAt,
      });
      expect(read("zc-own", "error", restingAt).id).toBe(own.id);
      expect(db.getSession(own.id)?.closedAt).toBeNull();
    } finally {
      setSystemTime();
    }
  });

  test("opens again a session of an agent found at work, and closes it once a reading finds its turn over", () => {
    db = new ThinnyDatabase(":memory:");
    const start = Date.now();
    setSystemTime(new Date(start - 60 * 60 * 1000));
    try {
      const read = (nativeSessionId: string, status: SessionStatus, lastSummary: string) =>
        db!.upsertDiscoveredSession({
          projectId: null,
          projectName: "RepoA",
          agentType: "zcode",
          nativeSessionId,
          cwd: "/tmp/repo-a",
          title: nativeSessionId,
          status,
          lastSummary,
          createdAt: "2026-12-15T17:00:00.000Z",
          updatedAt: new Date().toISOString(),
          archivedAt: null,
          workObserved: true,
        });

      // Finished an hour ago, it was closed.
      expect(read("zc-at-work", "completed", "Outcome: completed").closedAt).not.toBeNull();

      // The owner asks it something else in its agent: at work, it is open again, whoever closed it.
      setSystemTime(new Date(start));
      const atWork = read("zc-at-work", "running", "POur les prestations il faut rajouter une taille");
      expect(atWork.status).toBe("running");
      expect(atWork.closedAt).toBeNull();
      expect(atWork.statusSince).toBe(new Date(start).toISOString());
      expect(atWork.lastSummary).toBe("POur les prestations il faut rajouter une taille");

      // Its turn over, it is closed as it is when a reading finds a session finished.
      setSystemTime(new Date(start + 5 * 60 * 1000));
      const over = read("zc-at-work", "completed", "Outcome: completed");
      expect(over.status).toBe("completed");
      expect(over.closedAt).toBe(new Date(start + 5 * 60 * 1000).toISOString());

      // A turn the owner stopped leaves it at rest, open for the active window.
      setSystemTime(new Date(start));
      expect(read("zc-stopped", "running", "Va jusqu'au bout").closedAt).toBeNull();
      setSystemTime(new Date(start + 60_000));
      const stopped = read("zc-stopped", "idle", "Outcome: interrupted");
      expect(stopped.status).toBe("idle");
      expect(stopped.closedAt).toBeNull();
    } finally {
      setSystemTime();
    }
  });

  test("keeps the transcript read from an agent up to date: written again from a newer reading, never over a word of ThinnyTT", () => {
    db = new ThinnyDatabase(":memory:");
    const session = db.createSession({
      projectId: null,
      projectName: "App",
      agentType: "zcode",
      cwd: "/tmp/app",
      title: "Fix the cart",
    });
    type Entry = Omit<SessionMessage, "id" | "sessionId">;
    const entry = (role: "user" | "assistant" | "tool", content: string, createdAt: string, more: Partial<Entry> = {}): Entry => ({
      role,
      content,
      toolName: null,
      toolInput: null,
      createdAt,
      ...more,
    });
    const ask = entry("user", "Corrige le panier", "2026-12-15T10:00:00.000Z");
    const call = entry("tool", "Tool: Read", "2026-12-15T10:00:02.000Z", {
      kind: "tool_call",
      toolName: "Read",
      toolStatus: "running",
      toolCallId: "call-1",
      filePaths: ["src/Cart.tsx"],
    });
    const answered = { ...call, toolStatus: "success" as const, toolOutput: "export function Cart() {}" };

    // Nothing of ThinnyTT's yet: the reading is stored as it came, under ids of its own.
    const seeded = db.seedMessagesIfEmpty(session.id, [ask, call]);
    expect(seeded.map((m) => [m.role, m.content, m.toolStatus ?? null])).toEqual([
      ["user", "Corrige le panier", null],
      ["tool", "Tool: Read", "running"],
    ]);
    expect(seeded[1]!.filePaths).toEqual(["src/Cart.tsx"]);
    expect(holdsOnlyImportedMessages(seeded)).toBe(true);

    // The tool answered: that entry alone is written again, the other keeps its row.
    let written = 0;
    const addMessage = db.addMessage.bind(db);
    db.addMessage = (input) => {
      written += 1;
      return addMessage(input);
    };
    const refreshed = db.refreshImportedMessages(session.id, [ask, answered]);
    expect(refreshed.map((m) => [m.content, m.toolStatus ?? null, m.toolOutput ?? null])).toEqual([
      ["Corrige le panier", null, null],
      ["Tool: Read", "success", "export function Cart() {}"],
    ]);
    expect(written).toBe(1);
    expect(refreshed[0]!.id).toBe(seeded[0]!.id);
    expect(refreshed[1]!.id).not.toBe(seeded[1]!.id);
    expect(db.listMessages(session.id).map((m) => m.id)).toEqual(refreshed.map((m) => m.id));

    // A reading that says the same thing writes nothing.
    written = 0;
    expect(db.refreshImportedMessages(session.id, [ask, answered]).map((m) => m.id)).toEqual(refreshed.map((m) => m.id));
    expect(written).toBe(0);

    // The agent dropped its oldest entries from what it answers: the rest stays, in its order.
    const more = entry("assistant", "C'est corrigé.", "2026-12-15T10:00:05.000Z");
    expect(db.refreshImportedMessages(session.id, [answered, more]).map((m) => m.content)).toEqual(["Tool: Read", "C'est corrigé."]);
    expect(db.listMessages(session.id).map((m) => m.content)).toEqual(["Tool: Read", "C'est corrigé."]);

    // A word of ThinnyTT's in the session: its transcript is never replaced.
    db.addMessage = addMessage;
    db.addMessage({ sessionId: session.id, role: "user", content: "Continue" });
    expect(holdsOnlyImportedMessages(db.listMessages(session.id))).toBe(false);
    const kept = db.refreshImportedMessages(session.id, [entry("user", "Tout autre chose", "2026-12-15T11:00:00.000Z")]);
    expect(kept.map((m) => m.content)).toEqual(["Tool: Read", "C'est corrigé.", "Continue"]);

    // An entry the agent writes twice is two rows.
    const twin = db.createSession({ projectId: null, projectName: "App", agentType: "zcode", cwd: "/tmp/app", title: "Twice" });
    const twice = db.seedMessagesIfEmpty(twin.id, [entry("assistant", "Bien reçu.", "2026-12-15T10:00:00.000Z"), entry("assistant", "Bien reçu.", "2026-12-15T10:00:00.000Z")]);
    expect(twice.length).toBe(2);
    expect(twice[0]!.id).not.toBe(twice[1]!.id);

    // A reading of nothing leaves what is there.
    expect(db.refreshImportedMessages(session.id, []).map((m) => m.content)).toEqual(kept.map((m) => m.content));
  });

  test("closes once, at the first opening, the sessions of the agents that finished while they stayed open", () => {
    const dir = mkdtempSync(join(tmpdir(), "thinny-db-test-"));
    const path = join(dir, "base.sqlite");
    try {
      const before = new ThinnyDatabase(path);
      const leftOpen = before.createSession({
        projectId: null,
        projectName: "RepoA",
        origin: "discovered",
        agentType: "zcode",
        cwd: "/tmp/repo-a",
        title: "Left open",
        status: "completed",
      });
      const own = before.createSession({
        projectId: null,
        projectName: "RepoA",
        origin: "managed",
        agentType: "claude",
        cwd: "/tmp/repo-a",
        title: "Its own",
        status: "completed",
      });
      before.close();
      // A base written before the repair holds no mark for it.
      const raw = new Database(path);
      raw.query("DELETE FROM schema_flags WHERE flag = ?").run("discovered_finished_closed");
      raw.close();

      db = new ThinnyDatabase(path);
      expect(db.getSession(leftOpen.id)?.closedAt).toBeTruthy();
      // A session ThinnyTT drives itself is not touched.
      expect(db.getSession(own.id)?.closedAt).toBeNull();
      // Reopened by hand afterwards, it is not closed again.
      db.reopenSession(leftOpen.id);
      db.close();
      db = new ThinnyDatabase(path);
      expect(db.getSession(leftOpen.id)?.closedAt).toBeNull();
    } finally {
      db?.close();
      db = null;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("manages messages, approvals, missions, assistant messages, and settings merge", () => {
    db = new ThinnyDatabase(":memory:");
    const session = db.createSession({
      projectId: null,
      projectName: "App",
      agentType: "hermes",
      cwd: "/tmp/app",
      title: "Build API",
    });

    db.addMessage({
      sessionId: session.id,
      role: "tool",
      content: "Ran bash",
      toolName: "bash",
      toolInput: '{"cmd":"bun test"}',
    });
    expect(db.listMessages(session.id).length).toBe(1);

    const approval = db.createApproval({
      sessionId: session.id,
      agentType: "hermes",
      toolName: "bash",
      description: "Run git push",
      payloadJson: '{"cmd":"git push"}',
    });
    expect(db.listApprovals("pending").length).toBe(1);
    const resolved = db.resolveApproval(approval.id, "allowed")!;
    expect(resolved.status).toBe("allowed");
    expect(resolved.resolvedAt).not.toBeNull();
    expect(db.listApprovals("pending").length).toBe(0);

    const mission = db.upsertMission({
      id: "m-1",
      goal: "Ship feature",
      language: "fr",
      status: "running",
      steps: [],
      summary: "In progress",
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-01T10:00:00.000Z",
    });
    expect(db.getMission(mission.id)?.goal).toBe("Ship feature");

    db.addAssistantMessage({
      role: "assistant",
      source: "voice",
      language: "fr",
      text: "Tout est pret.",
      speechText: "Tout est pret.",
      actions: [{ tool: "list_sessions", ok: true, summary: "0 active" }],
      missionId: null,
    });
    expect(db.listAssistantMessages().length).toBe(1);

    expect(db.getSettings().language).toBe(DEFAULT_SETTINGS.language);
    const updatedSettings = db.updateSettings({
      language: "en",
      agentBinaries: {
        ...DEFAULT_SETTINGS.agentBinaries,
        claude: "/usr/local/bin/claude",
      },
    });
    expect(updatedSettings.language).toBe("en");
    expect(updatedSettings.agentBinaries.claude).toBe("/usr/local/bin/claude");
    expect(updatedSettings.agentBinaries.hermes).toBe(DEFAULT_SETTINGS.agentBinaries.hermes);
    // The chibi is kept as it comes when the settings know it, and falls back to the Slime otherwise.
    expect(updatedSettings.avatar).toBe(DEFAULT_SETTINGS.avatar);
    expect(db.updateSettings({ avatar: "cat" }).avatar).toBe("cat");
    expect(db.getSettings().avatar).toBe("cat");
    expect(db.updateSettings({ avatar: "dragon" } as unknown as Partial<ThinnySettings>).avatar).toBe("slime");
  });

  test("reads a row of the wrong shape back to the defaults, and never throws", () => {
    db = new ThinnyDatabase(":memory:");
    const writeRow = (valueJson: string): void => {
      (db as unknown as { db: { query: (sql: string) => { run: (value: string) => void } } }).db
        .query(
          "INSERT INTO settings (key, value_json) VALUES ('thinny_settings', ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
        )
        .run(valueJson);
    };
    // Values of the wrong shape, on the keys the read normalizes, and on the rest.
    writeRow(
      JSON.stringify({
        computerUseMode: "turbo",
        deciderMode: 5,
        subagentContextMode: 7,
        telegramChats: "no",
        thinnyMcpServers: 4,
        thinnyModel: 9,
        thinnyApprovals: 1,
        byokFlash: "oops",
        byokDeep: [],
        byokCustomProviders: 3,
        openConnectorAdded: "no",
        avatar: "dragon",
        hooksEnabled: "off",
        remoteAccessPort: 80,
        quietHoursStart: "bad",
        assistantName: 42,
      }),
    );
    const settings = db.getSettings();
    expect(settings.computerUseMode).toBe(DEFAULT_SETTINGS.computerUseMode);
    expect(settings.deciderMode).toBe(DEFAULT_SETTINGS.deciderMode);
    expect(settings.subagentContextMode).toBe(DEFAULT_SETTINGS.subagentContextMode);
    expect(settings.telegramChats).toEqual(DEFAULT_SETTINGS.telegramChats);
    expect(settings.thinnyMcpServers).toEqual(DEFAULT_SETTINGS.thinnyMcpServers);
    expect(settings.thinnyModel).toBe(DEFAULT_SETTINGS.thinnyModel);
    expect(settings.thinnyApprovals).toBe(DEFAULT_SETTINGS.thinnyApprovals);
    expect(settings.byokFlash).toEqual(DEFAULT_SETTINGS.byokFlash);
    expect(settings.byokDeep).toEqual(DEFAULT_SETTINGS.byokDeep);
    expect(settings.byokCustomProviders).toEqual(DEFAULT_SETTINGS.byokCustomProviders);
    expect(settings.openConnectorAdded).toEqual(DEFAULT_SETTINGS.openConnectorAdded);
    expect(settings.avatar).toBe(DEFAULT_SETTINGS.avatar);
    expect(settings.hooksEnabled).toBe(DEFAULT_SETTINGS.hooksEnabled);
    expect(settings.remoteAccessPort).toBe(DEFAULT_SETTINGS.remoteAccessPort);
    expect(settings.quietHoursStart).toBe(DEFAULT_SETTINGS.quietHoursStart);
    expect(settings.assistantName).toBe(DEFAULT_SETTINGS.assistantName);
    // The keys the row did not carry keep their default.
    expect(settings.language).toBe(DEFAULT_SETTINGS.language);
  });

  test("reads a row that is not JSON back to the defaults", () => {
    db = new ThinnyDatabase(":memory:");
    (db as unknown as { db: { query: (sql: string) => { run: (value: string) => void } } }).db
      .query(
        "INSERT INTO settings (key, value_json) VALUES ('thinny_settings', ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
      )
      .run("{not json");
    expect(db.getSettings()).toEqual(DEFAULT_SETTINGS);
  });

  test("answers the same settings as the normalizer applied to the merged patch", () => {
    db = new ThinnyDatabase(":memory:");
    const before = db.getSettings();
    const patch = {
      language: "en",
      avatar: "cat",
      goalMaxRounds: 30,
      telegramChats: [7, 8, "x"],
      agentModels: { claude: "claude-x" },
      hooksEnabled: false,
      quietHoursStart: "23:30",
      writingStyle: "Concis. Mail bob@example.com",
    } as unknown as Partial<ThinnySettings>;
    const updated = db.updateSettings(patch);
    const after = db.getSettings();
    expect(after).toEqual(updated);
    const merged = {
      ...before,
      ...patch,
      agentModels: { ...before.agentModels, ...(patch.agentModels ?? {}) },
      agentBinaries: { ...before.agentBinaries, ...(patch.agentBinaries ?? {}) },
      byokFlash: patch.byokFlash ?? before.byokFlash,
      byokDeep: patch.byokDeep ?? before.byokDeep,
    };
    if (patch.byokCustomProviders !== undefined) delete (merged as Record<string, unknown>).byokCustomBaseUrl;
    expect(after).toEqual(normalizeSettings(merged));
    expect(after.telegramChats).toEqual([7, 8]);
    expect(after.writingStyle).toBe("Concis. Mail");
  });

  test("reads the last messages of a session, answered in ascending date", () => {
    db = new ThinnyDatabase(":memory:");
    const session = db.createSession({
      projectId: null,
      projectName: "App",
      agentType: "claude",
      cwd: "/tmp/app",
      title: "Long session",
    });
    for (let i = 1; i <= 5; i += 1) {
      db.addMessage({ sessionId: session.id, role: "user", content: `Message ${i}` });
    }
    // Five messages read with a limit of three answer the last three, oldest first.
    expect(db.listLastMessages(session.id, 3).map((m) => m.content)).toEqual(["Message 3", "Message 4", "Message 5"]);
    expect(db.listLastMessages(session.id).length).toBe(5);
    // A session that holds no message answers an empty list.
    const empty = db.createSession({
      projectId: null,
      projectName: "App",
      agentType: "claude",
      cwd: "/tmp/app",
      title: "Empty session",
    });
    expect(db.listLastMessages(empty.id)).toEqual([]);
  });

  test("reads messages written in the same millisecond in the order they were written", () => {
    db = new ThinnyDatabase(":memory:");
    const session = db.createSession({
      projectId: null,
      projectName: "App",
      agentType: "claude",
      cwd: "/tmp/app",
      title: "Same millisecond",
    });
    const at = "2026-12-15T10:00:00.000Z";
    for (let i = 1; i <= 3; i += 1) {
      db.addMessage({ sessionId: session.id, role: "user", content: `Message ${i}`, createdAt: at });
    }
    // Same date on the three rows: the row order, the order they were written in, answers them.
    expect(db.listLastMessages(session.id).map((m) => m.content)).toEqual(["Message 1", "Message 2", "Message 3"]);
  });

  test("counts how much a project used its specialists, in one grouped read", () => {
    const base = new ThinnyDatabase(":memory:");
    db = base;
    const specialist = base.createSpecialist({
      slug: "mail",
      name: "Email drafting",
      domain: "Email",
      triggers: ["email"],
      skills: [],
      runtime: null,
      model: "",
      tier: "balanced",
      createdFrom: "",
    });
    const project = base.upsertProject({ name: "alpha", path: "/tmp/alpha", defaultAgent: "claude", gitBranch: null });
    const other = base.upsertProject({ name: "beta", path: "/tmp/beta", defaultAgent: "claude", gitBranch: null });
    const session = (title: string, projectId: string | null, cwd: string) =>
      base.createSession({ projectId, projectName: "alpha", agentType: "claude", cwd, title });
    const one = session("One", project.id, "/tmp/alpha");
    db.setSessionSpecialistId(one.id, specialist.id);
    db.updateSession(one.id, { lastActivityAt: "2099-01-01T08:00:00.000Z" });
    const two = session("Two", project.id, "/tmp/alpha");
    db.setSessionSpecialistId(two.id, specialist.id);
    // A session of the project that keeps no specialist counts for none.
    session("Three", project.id, "/tmp/alpha");
    // A session of another project stays out of the counts of this one.
    const elsewhere = session("Elsewhere", other.id, "/tmp/beta");
    db.setSessionSpecialistId(elsewhere.id, specialist.id);
    // Two sessions handed to it, the latest of their dates: the activity one, later than any write.
    expect(db.specialistUseOf(project.id)).toEqual([
      { specialistId: specialist.id, sessions: 2, lastAt: "2099-01-01T08:00:00.000Z" },
    ]);
    expect(db.specialistUseOf(other.id)).toEqual([{ specialistId: specialist.id, sessions: 1, lastAt: expect.any(String) }]);
    expect(db.specialistUseOf("no-such-project")).toEqual([]);
  });

  test("search fallback snippets come without their Markdown marks", () => {
    db = new ThinnyDatabase(":memory:");
    const session = db.createSession({
      projectId: null,
      projectName: "App",
      agentType: "claude",
      cwd: "/tmp/app",
      title: "Réglages de voix",
    });
    db.updateSession(session.id, {
      lastSummary: "## Ce qui a été fait\n\n- Les réglages de voix sont regroupés\n- La table des thèmes est prête",
    });

    // No message holds the words: the row comes from the summary fallback of the search.
    const results = db.searchSessions("reglages");
    const row = results.find((result) => result.sessionId === session.id);
    expect(row).toBeDefined();
    expect(row!.snippet).not.toMatch(/##|^- /m);
    expect(row!.snippet).toContain("[[réglages]]");
    expect(row!.snippet).toContain("sont regroupés");
  });

  test("full text search snippets come without their Markdown marks either", () => {
    db = new ThinnyDatabase(":memory:");
    const session = db.createSession({
      projectId: null,
      projectName: "App",
      agentType: "claude",
      cwd: "/tmp/app",
      title: "Réglages de voix",
    });
    db.addMessage({
      sessionId: session.id,
      role: "assistant",
      content: "## Ce qui a été fait\n\n- Les réglages de voix sont regroupés\n- La table des thèmes est prête",
    });

    // The words sit in a message: the row comes from the full text search of SQLite,
    // whose excerpt SQLite flattened to one line.
    const results = db.searchSessions("réglages");
    const row = results.find((result) => result.sessionId === session.id);
    expect(row).toBeDefined();
    expect(row!.snippet).not.toMatch(/##|- Les/);
    expect(row!.snippet).toContain("[[réglages]]");
    expect(row!.snippet).toContain("sont regroupés");
  });
});
