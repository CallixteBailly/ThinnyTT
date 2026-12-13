import { afterEach, describe, expect, test } from "bun:test";
import { DEFAULT_SETTINGS, isSessionVisibleInSlime } from "@thinnytt/shared";
import { ThinnyDatabase } from "../src/db";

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
    expect(second.title).toBe("Initial task");
  });

  test("manages messages, approvals, missions, jarvis messages, and settings merge", () => {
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

    db.addJarvisMessage({
      role: "jarvis",
      source: "voice",
      language: "fr",
      text: "Tout est pret.",
      speechText: "Tout est pret.",
      actions: [{ tool: "list_sessions", ok: true, summary: "0 active" }],
      missionId: null,
    });
    expect(db.listJarvisMessages().length).toBe(1);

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
