import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ScheduleRecord, ScheduleRun, SessionRecord } from "@thinnytt/shared";
import { ScheduleRunLine, SchedulesPanel } from "../src/components/SchedulesPanel";
import { LangProvider } from "../src/i18n";

const run: ScheduleRun = {
  id: "run-1",
  scheduleId: "task-1",
  scheduledFor: "2026-12-05T06:26:00.000Z",
  sessionId: "s1",
  status: "completed",
  error: null,
  createdAt: "2026-12-05T06:26:00.000Z",
};

function renderRun(line: ScheduleRun, withSession: boolean): string {
  return renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang: "fr" },
      createElement(ScheduleRunLine, { run: line, onOpenSession: withSession ? () => undefined : undefined })
    )
  );
}

describe("A run in the history of a task", () => {
  test("opens the page of its session", () => {
    expect(renderRun(run, true)).toMatch(/<button[^>]*>Ouvrir<\/button>/);
    // The line gives the time of the run in the language of the interface.
    expect(renderRun(run, true)).toMatch(/sched-run-time">\d\d\/\d\d \d\d:\d\d</);
    expect(renderRun(run, true)).toContain("Exécutée");
  });

  test("has no button when the run had no session, or when nothing can open it", () => {
    expect(renderRun({ ...run, sessionId: null }, true)).not.toContain("<button");
    expect(renderRun(run, false)).not.toContain("<button");
  });
});

const schedule: ScheduleRecord = {
  id: "task-1",
  title: "Test",
  prompt: "Recap de mes emails dans Outlook",
  agentType: "claude",
  projectId: null,
  cwd: null,
  timing: { kind: "daily", time: "07:26" },
  target: "reuse",
  enabled: true,
  sessionId: "s1",
  lastSessionId: "s1",
  lastRunAt: "2026-12-05T08:26:59.000Z",
  nextRunAt: "2026-12-06T06:26:00.000Z",
  runCount: 8,
  createdAt: "2026-12-02T08:00:00.000Z",
  updatedAt: "2026-12-05T08:26:59.000Z",
};

const session: SessionRecord = {
  id: "s1",
  projectId: null,
  projectName: "No project",
  agentType: "claude",
  nativeSessionId: null,
  cwd: "/tmp",
  worktreePath: null,
  title: "Test",
  status: "completed",
  origin: "managed",
  lastSummary: "12 messages dans ta boîte, 3 à traiter aujourd’hui",
  missionId: null,
  closedAt: null,
  archivedAt: null,
  createdAt: "2026-12-02T08:00:00.000Z",
  updatedAt: "2026-12-05T08:30:22.000Z",
  recapAt: "2026-12-05T08:30:22.000Z",
};

function render(sessions: SessionRecord[]): string {
  return renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang: "fr" },
      createElement(SchedulesPanel, {
        schedules: [schedule],
        projects: [],
        defaultAgent: "claude",
        onChanged: async () => undefined,
        onError: () => undefined,
        sessions,
        onOpenSession: () => undefined,
      })
    )
  );
}

describe("The last report of a scheduled task", () => {
  test("is shown under the last run, with a button that opens the session on its report", () => {
    const html = render([session]);
    expect(html).toContain("Dernier rapport : 12 messages dans ta boîte, 3 à traiter aujourd’hui");
    expect(html).toMatch(/<button[^>]*>Ouvrir le rapport<\/button>/);
  });

  test("says last result when the agent wrote no report, and nothing without a session", () => {
    expect(render([{ ...session, recapAt: null }])).toContain("Dernier résultat : 12 messages dans ta boîte");
    expect(render([])).not.toContain("Dernier rapport");
    expect(render([{ ...session, lastSummary: "" }])).not.toContain("Dernier résultat");
  });
});
