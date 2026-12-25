import { describe, expect, test } from "bun:test";
import {
  ASSISTANT_NAME_MAX_LENGTH,
  buildSlimeState,
  computeSlimeMood,
  DEFAULT_ASSISTANT_NAME,
  DEFAULT_SETTINGS,
  isMissionActive,
  isSessionVisibleInSlime,
  normalizeAssistantName,
  routineRunOutcome,
  type ApprovalRequest,
  type HarnessFile,
  type HarnessInventory,
  type HarnessItem,
  type HarnessKind,
  type HarnessScope,
  type HarnessTool,
  type AssistantMission,
  type OrderBlockName,
  type ReadinessReport,
  type SubagentDefinition,
  type ScheduleRun,
  type ServerEvent,
  type SessionRecord,
  type SessionGoalInput,
  type SlimeRoutineItem,
  type SlimeRoutineOutcome,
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
    titleSource: "daemon",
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
    expect(buildSlimeState({ voiceState: "standby", sessions: [], approvals: [], subtitle: "hello Thinny" }).subtitle).toBe("hello Thinny");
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
      buildSlimeState({ voiceState: "standby", sessions: [], approvals: [], subtitle: "hello Thinny" }).status
    ).toBeNull();
  });

  test("carries the routines and the missions at work when the daemon gives them, and neither otherwise", () => {
    const bare = buildSlimeState({ voiceState: "idle", sessions: [], approvals: [] });
    expect("routines" in bare).toBe(false);
    expect("activeMissions" in bare).toBe(false);

    const routine: SlimeRoutineItem = {
      id: "sch-1",
      title: "Outlook",
      enabled: true,
      timing: { kind: "daily", time: "08:30" },
      nextRunAt: "2026-12-15T07:30:00.000Z",
      lastRunAt: null,
      runCount: 0,
      lastRun: null,
    };
    const mission = (status: AssistantMission["status"]): AssistantMission => ({
      id: `mis-${status}`,
      goal: "Trie mes messages",
      language: "fr",
      status,
      steps: [],
      summary: "",
      createdAt: "2026-12-14T07:00:00.000Z",
      updatedAt: "2026-12-14T07:00:00.000Z",
    });
    const statuses: AssistantMission["status"][] = ["running", "completed", "waiting_human", "failed", "planning", "stopped"];
    const state = buildSlimeState({
      voiceState: "idle",
      sessions: [],
      approvals: [],
      routines: [routine],
      missions: statuses.map(mission),
    });
    expect(state.routines).toEqual([routine]);
    expect(state.activeMissions?.map((item) => item.status)).toEqual(["running", "waiting_human", "planning"]);
    for (const status of statuses) {
      expect(isMissionActive(mission(status))).toBe(status === "running" || status === "waiting_human" || status === "planning");
    }
  });

  test("says of each session at work whether the daemon launched it, and when it entered its state", () => {
    const state = buildSlimeState({
      voiceState: "idle",
      sessions: [
        makeSession({ id: "mine", status: "error", origin: "managed", statusSince: "2026-12-14T15:00:00.000Z" }),
        makeSession({ id: "found", status: "running", origin: "discovered" }),
      ],
      approvals: [],
    });
    const byId = Object.fromEntries(state.activeSessions.map((item) => [item.id, item]));
    expect(byId.mine).toMatchObject({ origin: "managed", statusSince: "2026-12-14T15:00:00.000Z" });
    expect(byId.found).toMatchObject({ origin: "discovered", statusSince: null });
  });

  test("reads the end of a run from the session of that run, since a run is noted as delivered before its order is done", () => {
    const delivered: ScheduleRun = {
      id: "run-1",
      scheduleId: "sch-1",
      scheduledFor: "2026-12-14T07:26:00.000Z",
      sessionId: "s-1",
      status: "completed",
      error: null,
      createdAt: "2026-12-14T07:26:00.000Z",
    };
    const cases: Array<[SessionRecord["status"], SlimeRoutineOutcome]> = [
      ["running", "running"],
      ["waiting_approval", "waiting"],
      ["error", "failed"],
      ["completed", "done"],
      ["idle", "done"],
    ];
    for (const [status, outcome] of cases) {
      expect(routineRunOutcome(delivered, { status })).toBe(outcome);
    }
    // A session gone or never known: the run was delivered, and nothing more can be said of it.
    expect(routineRunOutcome(delivered, null)).toBe("done");
    const undelivered = { ...delivered, sessionId: null };
    expect(routineRunOutcome({ ...undelivered, status: "skipped", error: "Monthly spending limit reached." }, null)).toBe("skipped");
    expect(routineRunOutcome({ ...undelivered, status: "skipped", reason: "missed" }, null)).toBe("missed");
    expect(routineRunOutcome({ ...undelivered, status: "failed", error: "The folder of the task no longer exists." }, null)).toBe("failed");
  });
});

describe("the settings of the subagents", () => {
  test("the setting of the subagents in the lists is off by default", () => {
    expect(DEFAULT_SETTINGS.subagentsInLists).toBe(false);
  });
});

describe("the settings of the voice shortcuts", () => {
  test("the spoken local shortcuts are on by default", () => {
    expect(DEFAULT_SETTINGS.voiceLocalCommands).toBe(true);
  });
});

describe("the types of the inventory of the harness", () => {
  test("one item, one inventory and one file carry the fields of the brief", () => {
    const kinds: HarnessKind[] = ["skill", "subagent", "hook", "command", "plugin", "mcp"];
    const scopes: HarnessScope[] = ["user", "project", "plugin"];
    const tools: HarnessTool[] = ["claude", "zcode", "hermes", "thinnytt"];
    const item: HarnessItem = {
      kind: "skill",
      scope: "user",
      name: "figma",
      description: "Reads Figma frames.",
      path: "/home/user/.agents/skills/figma/SKILL.md",
      tools: ["claude", "zcode"],
      source: "market",
      detail: {
        model: "inherit",
        tools: ["Read", "Glob"],
        skills: ["code-review"],
        events: ["PreToolUse"],
        matcher: "Bash",
        argumentHint: "<file>",
        version: "1.0.0",
        servers: ["github"],
        marketplace: false,
        learned: false,
        specialist: false,
        counts: { skills: 2, subagents: 1, commands: 0, hooks: 0, plugins: 0 },
      },
      enabled: true,
    };
    const inventory: HarnessInventory = {
      generatedAt: new Date().toISOString(),
      items: [item],
      counts: { skill: 1, subagent: 0, hook: 0, command: 0, plugin: 0, mcp: 0 },
      warnings: [],
    };
    const file: HarnessFile = { path: item.path, content: "---\nname: figma\n---\n" };
    expect(kinds).toContain(item.kind);
    expect(scopes).toContain(item.scope);
    expect(tools).toEqual(expect.arrayContaining(item.tools));
    expect(inventory.counts[item.kind]).toBe(1);
    expect(inventory.items[0]?.detail?.counts?.skills).toBe(2);
    expect(file.content).toContain("figma");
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

describe("the contract of the guide, the clocks and the decider", () => {
  test("the default settings run Computer Use live and the decider on the model", () => {
    expect(DEFAULT_SETTINGS.computerUseMode).toBe("live");
    expect(DEFAULT_SETTINGS.deciderMode).toBe("model");
  });

  test("the server events of the round are part of the union", () => {
    const report: ReadinessReport = {
      checkedAt: "2026-12-24T08:00:00.000Z",
      ok: true,
      checks: [
        {
          id: "accessibility",
          state: "ok",
          fix: { kind: "system_settings", url: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility" },
        },
      ],
      shell: true,
    };
    // A type-level test: the union accepts the three new events with their payloads.
    const events: ServerEvent[] = [
      { type: "voice.shortcut", payload: { requestId: "r1", kind: "scroll_down", ok: true, at: 1 } },
      { type: "computer_use.ink", payload: { shapes: [], ttlMs: 0, clearAll: true } },
      { type: "readiness.updated", payload: report },
    ];
    expect(events.map((event) => event.type)).toEqual(["voice.shortcut", "computer_use.ink", "readiness.updated"]);
  });
});

test("the protocol carries subagent definitions and order blocks", () => {
  const now = new Date().toISOString();
  const definition: SubagentDefinition = {
    id: "fixture", slug: "review", name: "Review", description: "Review changes", instructions: "Read the patch",
    tools: ["Read"], skills: [], source: "by hand", model: "", available: true, retiredAt: null, createdAt: now, updatedAt: now,
  };
  const block: OrderBlockName = "subagent";
  expect(JSON.parse(JSON.stringify({ definition, block }))).toEqual({ definition, block });
});

test("objective limits are part of the shared contract", () => {
  const draft: SessionGoalInput = { objective: "Check records", verifyCommand: "fixture-check", maxCostUsd: 1, maxMinutes: 15 };
  expect(draft.verifyCommand).toBe("fixture-check");
  expect(DEFAULT_SETTINGS).toMatchObject({ goalMaxRounds: 10, goalMaxCostUsd: 5, goalMaxMinutes: 120 });
});
