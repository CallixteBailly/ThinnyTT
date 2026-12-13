import { describe, expect, test } from "bun:test";
import {
  ASSISTANT_NAME_MAX_LENGTH,
  buildSlimeState,
  computeSlimeMood,
  DEFAULT_ASSISTANT_NAME,
  isSessionVisibleInSlime,
  normalizeAssistantName,
  type ApprovalRequest,
  type SessionRecord,
} from "../src/index";

function makeSession(overrides: Partial<SessionRecord> = {}): SessionRecord {
  const now = new Date().toISOString();
  return {
    id: "sess-1",
    projectId: "proj-1",
    projectName: "ThinnyTT",
    agentType: "claude",
    nativeSessionId: null,
    cwd: "/tmp/project",
    worktreePath: null,
    title: "Test Session",
    status: "idle",
    origin: "managed",
    lastSummary: "",
    missionId: null,
    closedAt: null,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("shared slime protocol helpers", () => {
  test("shows open and unclosed sessions in Slime, hides closed and archived", () => {
    expect(isSessionVisibleInSlime(makeSession({ status: "running" }))).toBe(true);
    expect(isSessionVisibleInSlime(makeSession({ status: "completed", closedAt: null }))).toBe(true);
    expect(isSessionVisibleInSlime(makeSession({ status: "completed", closedAt: "2026-12-01T00:00:00Z" }))).toBe(false);
    expect(isSessionVisibleInSlime(makeSession({ status: "archived", archivedAt: "2026-12-01T00:00:00Z" }))).toBe(false);
  });

  test("prioritizes voice state over approvals, errors, and running", () => {
    const approval: ApprovalRequest = {
      id: "apr-1",
      sessionId: "sess-1",
      agentType: "claude",
      toolName: "Bash",
      description: "Run tests",
      payloadJson: "{}",
      status: "pending",
      createdAt: new Date().toISOString(),
      resolvedAt: null,
    };

    expect(
      computeSlimeMood({
        voiceState: "listening",
        sessions: [makeSession({ status: "error" })],
        pendingApprovals: [approval],
      })
    ).toBe("listening");

    expect(
      computeSlimeMood({
        voiceState: "idle",
        sessions: [makeSession({ status: "running" })],
        pendingApprovals: [approval],
      })
    ).toBe("needs_approval");

    const state = buildSlimeState({
      voiceState: "idle",
      sessions: [
        makeSession({ id: "s1", status: "running" }),
        makeSession({ id: "s2", status: "completed", closedAt: null }),
        makeSession({ id: "s3", status: "archived", archivedAt: "2026-12-01T00:00:00Z" }),
      ],
      approvals: [],
    });

    expect(state.mood).toBe("working");
    expect(state.activeSessionCount).toBe(2);
    expect(state.runningCount).toBe(1);
    expect(state.activeSessions.map((s) => s.id)).toEqual(["s1", "s2"]);
  });

  test("standby is the calmest armed state: it yields to anything that needs the reader", () => {
    expect(computeSlimeMood({ voiceState: "standby", sessions: [], pendingApprovals: [] })).toBe("standby");
    expect(computeSlimeMood({ voiceState: "standby", sessions: [makeSession({ status: "running" })], pendingApprovals: [] })).toBe("working");
    expect(computeSlimeMood({ voiceState: "standby", sessions: [makeSession({ status: "error" })], pendingApprovals: [] })).toBe("error");

    const standby = buildSlimeState({ voiceState: "standby", sessions: [], approvals: [] });
    expect(standby.mood).toBe("standby");
    // No line of its own: like idle, standby shows nothing that would sit under the slime for hours.
    expect(standby.subtitle).toBe("Ready");
    // A line given by the shell (the wake word test result) is shown as is.
    expect(buildSlimeState({ voiceState: "standby", sessions: [], approvals: [], subtitle: "hello Jarvis" }).subtitle).toBe("hello Jarvis");
    // Default subtitles no longer name the assistant: the name is a setting.
    expect(buildSlimeState({ voiceState: "speaking", sessions: [], approvals: [] }).subtitle).toBe("Speaking...");
  });

  test("says what its subtitle means as a status, and null for a free text", () => {
    const approval: ApprovalRequest = {
      id: "apr-2",
      sessionId: "sess-1",
      agentType: "claude",
      toolName: "Edit",
      description: "edit a file",
      payloadJson: "{}",
      status: "pending",
      createdAt: new Date().toISOString(),
      resolvedAt: null,
    };
    const state = buildSlimeState({
      voiceState: "idle",
      sessions: [makeSession({ status: "waiting_approval" })],
      approvals: [approval],
    });
    // The English subtitle stays as it is; the status lets the interface say it in its own language.
    expect(state.subtitle).toBe("1 approval waiting");
    expect(state.status).toEqual({ kind: "approvals", count: 1 });
    // A line that came from the daemon or from the voice is free text: no status behind it.
    expect(
      buildSlimeState({ voiceState: "standby", sessions: [], approvals: [], subtitle: "hello Jarvis" }).status
    ).toBeNull();
  });
});

describe("assistant name", () => {
  test("keeps letters, digits, spaces, apostrophes, hyphens and periods, on one line of 24 characters", () => {
    expect(normalizeAssistantName("  Alfred   Pennyworth ")).toBe("Alfred Pennyworth");
    expect(normalizeAssistantName("C-3PO")).toBe("C-3PO");
    expect(normalizeAssistantName("Zoé")).toBe("Zoé");
    expect(normalizeAssistantName("Ada\nLovelace\tjunior")).toBe("Ada Lovelace junior");
    expect(normalizeAssistantName("A<b>ria</b>")).toBe("A b ria b");
    expect(Array.from(normalizeAssistantName("abcdefghijklmnopqrstuvwxyz")).length).toBe(ASSISTANT_NAME_MAX_LENGTH);
  });

  test("falls back to the default for anything that is not a usable name", () => {
    expect(normalizeAssistantName("")).toBe(DEFAULT_ASSISTANT_NAME);
    expect(normalizeAssistantName("   ")).toBe(DEFAULT_ASSISTANT_NAME);
    expect(normalizeAssistantName("___")).toBe(DEFAULT_ASSISTANT_NAME);
    expect(normalizeAssistantName(undefined)).toBe(DEFAULT_ASSISTANT_NAME);
    expect(normalizeAssistantName(42)).toBe(DEFAULT_ASSISTANT_NAME);
    expect(normalizeAssistantName({ name: "Aria" })).toBe(DEFAULT_ASSISTANT_NAME);
  });
});
