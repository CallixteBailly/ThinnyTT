import { describe, expect, test } from "bun:test";
import {
  buildGlance,
  GLANCE_RUNNING_MAX,
  type ScheduleRecord,
  type SessionRecord,
} from "../src/index";

const BASE = "2026-12-25T10:00:00.000Z";

/** A session with only what the glance reads, and plain defaults for the rest. */
function session(overrides: Partial<SessionRecord> & Pick<SessionRecord, "id" | "status">): SessionRecord {
  return {
    projectId: null,
    projectName: "ThinnyTT",
    agentType: "claude",
    nativeSessionId: null,
    cwd: "/tmp/thing",
    worktreePath: null,
    title: `Session ${overrides.id}`,
    titleSource: "daemon",
    origin: "managed",
    lastSummary: "",
    missionId: null,
    closedAt: null,
    archivedAt: null,
    createdAt: BASE,
    updatedAt: BASE,
    parentNativeId: null,
    ...overrides,
  };
}

/** A scheduled task with plain defaults and only what the glance reads changed. */
function schedule(overrides: Partial<ScheduleRecord> & Pick<ScheduleRecord, "id">): ScheduleRecord {
  return {
    title: `Task ${overrides.id}`,
    prompt: "Say hello",
    agentType: "claude",
    projectId: null,
    cwd: null,
    timing: { kind: "once", at: "2099-01-01T08:00:00.000Z" },
    target: "new",
    enabled: true,
    sessionId: null,
    lastRunAt: null,
    nextRunAt: "2099-01-01T08:00:00.000Z",
    runCount: 0,
    createdAt: BASE,
    updatedAt: BASE,
    ...overrides,
  };
}

function glance(params?: Partial<Parameters<typeof buildGlance>[0]>): ReturnType<typeof buildGlance> {
  return buildGlance(
    {
      openSessions: [],
      pendingApprovalCount: 0,
      finished: [],
      nextSchedule: null,
      ...params,
    },
    new Date(BASE),
  );
}

describe("the glance a phone reads", () => {
  test("counts the running, the waiting and the failed, and names the last session that ended", () => {
    const result = glance({
      openSessions: [
        session({ id: "r1", status: "running", statusSince: "2026-12-25T09:55:00.000Z", updatedAt: "2026-12-25T09:55:00.000Z" }),
        session({ id: "w1", status: "waiting_approval" }),
        session({ id: "e1", status: "error", statusSince: "2026-12-25T09:30:00.000Z" }),
      ],
      pendingApprovalCount: 1,
      finished: [
        session({ id: "old", status: "error", statusSince: "2026-12-25T09:00:00.000Z" }),
        session({ id: "new", status: "completed", statusSince: "2026-12-25T09:40:00.000Z" }),
      ],
    });

    expect(result.generatedAt).toBe(BASE);
    expect(result.running).toEqual([
      { id: "r1", title: "Session r1", agent: "claude", projectName: "ThinnyTT", since: "2026-12-25T09:55:00.000Z" },
    ]);
    expect(result.waiting).toBe(1);
    expect(result.failed).toBe(1);
    expect(result.last).toEqual({
      id: "new",
      title: "Session new",
      agent: "claude",
      state: "completed",
      at: "2026-12-25T09:40:00.000Z",
    });
    expect(result.nextRun).toBeNull();
  });

  test("gives a null since when the moment the session entered its state is unknown", () => {
    const result = glance({
      openSessions: [session({ id: "r1", status: "running" })],
      finished: [session({ id: "f1", status: "completed" })],
    });
    expect(result.running[0]?.since).toBeNull();
    expect(result.last?.at).toBeNull();
  });

  test("never names a subagent, in the running list or in the counts or in last", () => {
    const result = glance({
      openSessions: [
        session({ id: "r1", status: "running" }),
        session({ id: "sub", status: "running", parentNativeId: "native-1" }),
        session({ id: "esub", status: "error", parentNativeId: "native-1" }),
      ],
      finished: [
        session({ id: "f1", status: "completed", statusSince: "2026-12-25T09:00:00.000Z" }),
        session({ id: "fsub", status: "completed", statusSince: "2026-12-25T09:59:00.000Z", parentNativeId: "native-1" }),
      ],
    });
    expect(result.running.map((item) => item.id)).toEqual(["r1"]);
    expect(result.failed).toBe(0);
    expect(result.last?.id).toBe("f1");
  });

  test("keeps eight running sessions at most, the most recent activity first", () => {
    const running = Array.from({ length: 11 }, (_, index) => {
      const minute = 59 - index;
      return session({
        id: `r${index}`,
        status: "running",
        lastActivityAt: `2026-12-25T09:${String(minute).padStart(2, "0")}:00.000Z`,
        updatedAt: `2026-12-25T09:${String(minute).padStart(2, "0")}:00.000Z`,
      });
    });
    const result = glance({ openSessions: running });

    expect(GLANCE_RUNNING_MAX).toBe(8);
    expect(result.running).toHaveLength(8);
    expect(result.running.map((item) => item.id)).toEqual([
      "r0", "r1", "r2", "r3", "r4", "r5", "r6", "r7",
    ]);
  });

  test("a disabled scheduled task is never the next run, and a task without a time neither", () => {
    expect(glance({ nextSchedule: schedule({ id: "off", enabled: false }) }).nextRun).toBeNull();
    expect(glance({ nextSchedule: schedule({ id: "unplanned", nextRunAt: null }) }).nextRun).toBeNull();
  });

  test("names the enabled task that runs next, and nothing when no task is planned", () => {
    const planned = schedule({ id: "soon", title: "Outlook", nextRunAt: "2099-01-01T08:00:00.000Z" });
    expect(glance({ nextSchedule: planned }).nextRun).toEqual({
      id: "soon",
      title: "Outlook",
      at: "2099-01-01T08:00:00.000Z",
    });
    expect(glance().nextRun).toBeNull();
    expect(glance().last).toBeNull();
  });
});
