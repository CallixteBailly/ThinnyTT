import { describe, expect, test } from "bun:test";
import type { SessionStatus } from "@thinnytt/shared";
import type { UiSession } from "../src/api";
import { buildProjectGroups } from "../src/projectUtils";

function session(id: string, status: SessionStatus, overrides: Partial<UiSession> = {}): UiSession {
  return {
    id,
    projectId: "p1",
    projectName: "ThinnyTT",
    agentType: "claude",
    nativeSessionId: null,
    cwd: "/tmp/thinny",
    worktreePath: null,
    title: id,
    status,
    origin: "managed",
    lastSummary: "",
    missionId: null,
    closedAt: null,
    archivedAt: null,
    createdAt: "2026-12-05T08:00:00.000Z",
    updatedAt: "2026-12-05T09:00:00.000Z",
    lastActivityAt: "2026-12-05T09:00:00.000Z",
    statusSince: "2026-12-05T08:30:00.000Z",
    ...overrides,
  };
}

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

describe("The order of the open sessions inside a project group", () => {
  test("running first, then waiting for approval, then error, then the rest, by activity", () => {
    const projects = [
      {
        id: "p1",
        name: "ThinnyTT",
        path: "/tmp/thinny",
        defaultAgent: "claude" as const,
        gitBranch: "main",
        createdAt: "2026-12-05T08:00:00.000Z",
        updatedAt: "2026-12-05T08:00:00.000Z",
      },
    ];
    const groups = buildProjectGroups(projects, [
      session("done", "completed", { lastActivityAt: hoursAgo(1) }),
      session("failed", "error", { lastActivityAt: hoursAgo(2) }),
      session("waiting", "waiting_approval", { lastActivityAt: hoursAgo(3) }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].openSessions.map((s) => s.id)).toEqual(["waiting", "failed", "done"]);
  });

  test("a running session stays first even when it is the oldest", () => {
    const projects = [
      {
        id: "p1",
        name: "ThinnyTT",
        path: "/tmp/thinny",
        defaultAgent: "claude" as const,
        gitBranch: "main",
        createdAt: "2026-12-05T08:00:00.000Z",
        updatedAt: "2026-12-05T08:00:00.000Z",
      },
    ];
    const groups = buildProjectGroups(projects, [
      session("done", "completed", { lastActivityAt: hoursAgo(1) }),
      session("run", "running", { lastActivityAt: hoursAgo(4) }),
    ]);
    expect(groups[0].openSessions.map((s) => s.id)).toEqual(["run", "done"]);
  });
});
