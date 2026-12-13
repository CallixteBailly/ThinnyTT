import { describe, expect, test } from "bun:test";
import type { ScheduleRecord, SessionRecord, SessionUsageSummary } from "@thinnytt/shared";
import { reportFacts, reportSignature } from "../src/components/chat/reportFacts";

// Fixed now, so the relative times are deterministic: 10:00 UTC.
const NOW = new Date("2026-12-05T10:00:00.000Z").getTime();

const session: SessionRecord = {
  id: "s1",
  projectId: null,
  projectName: "ThinnyTT",
  agentType: "claude",
  nativeSessionId: null,
  cwd: "/tmp",
  worktreePath: null,
  title: "Test",
  status: "completed",
  origin: "managed",
  lastSummary: "",
  missionId: null,
  closedAt: null,
  archivedAt: null,
  createdAt: "2026-12-05T08:27:00.000Z",
  updatedAt: "2026-12-05T08:30:22.000Z",
  lastActivityAt: "2026-12-05T08:30:22.000Z",
  lastTurnMs: 203000,
  costUsd: null,
  recapAt: "2026-12-05T08:30:22.000Z",
};

const usage: SessionUsageSummary = {
  turns: 2,
  inputTokens: 1000,
  outputTokens: 500,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: 1.43,
  last: null,
};

const schedule: ScheduleRecord = {
  id: "sc1",
  title: "Test",
  prompt: "Résume mes mails",
  agentType: "claude",
  projectId: null,
  cwd: null,
  timing: { kind: "daily", time: "09:00" },
  target: "new",
  enabled: true,
  sessionId: null,
  lastRunAt: "2026-12-05T09:27:00.000Z",
  nextRunAt: null,
  runCount: 3,
  createdAt: "2026-12-04T08:00:00.000Z",
  updatedAt: "2026-12-04T08:00:00.000Z",
};

function factOf(facts: ReturnType<typeof reportFacts>, id: string) {
  const fact = facts.find((entry) => entry.id === id);
  expect(fact).toBeDefined();
  return fact!;
}

describe("The facts grid of a session report", () => {
  test("a scheduled task names the task, its rhythm and its last run", () => {
    const facts = reportFacts(session, usage, schedule, "fr", "Résume mes mails dans Outlook", NOW);
    expect(facts.map((fact) => fact.id)).toEqual([
      "order",
      "schedule",
      "last-run",
      "duration",
      "cost",
      "result",
    ]);
    expect(factOf(facts, "order").value).toBe("Résume mes mails dans Outlook");
    // The task on one line, its rhythm under it.
    expect(factOf(facts, "schedule").value).toBe("Test");
    expect(factOf(facts, "schedule").detail).toBe("Chaque jour à 09:00");
    expect(factOf(facts, "last-run").value).toBe("il y a 33 min");
    expect(factOf(facts, "duration").value).toBe("3 min 23");
    expect(factOf(facts, "cost").value).toBe("$1,43");
    expect(factOf(facts, "result").value).toBe("Terminé");
    expect(factOf(facts, "result").valueClass).toBe("t-completed");
  });

  test("a plain session dates its start and its last activity", () => {
    const facts = reportFacts(session, usage, null, "fr", "", NOW);
    expect(facts.map((fact) => fact.id)).toEqual([
      "started",
      "activity",
      "duration",
      "cost",
      "result",
    ]);
    // Both dates read the same way, as relative times.
    expect(factOf(facts, "started").value).toBe("il y a 1 h");
    expect(factOf(facts, "activity").value).toBe("il y a 1 h");
    expect(factOf(facts, "started").label).toBe("Début");
    expect(factOf(facts, "activity").label).toBe("Dernière activité");
  });

  test("unknown duration and cost read as a dash, never an invented number", () => {
    const bare = { ...session, lastTurnMs: null, costUsd: null };
    const facts = reportFacts(bare, undefined, null, "fr", "", NOW);
    expect(factOf(facts, "duration").value).toBe("-");
    expect(factOf(facts, "cost").value).toBe("-");
    // The stored session cost backs the summary of the Context tab when it gives none.
    const stored = { ...session, lastTurnMs: null, costUsd: 0.05 };
    const withStored = reportFacts(stored, undefined, null, "fr", "", NOW);
    expect(factOf(withStored, "cost").value).toBe("$0,0500");
    expect(factOf(withStored, "duration").value).toBe("-");
  });

  test("the result word wears the class of its state", () => {
    const failed = reportFacts({ ...session, status: "error" }, usage, null, "fr", "", NOW);
    expect(factOf(failed, "result").valueClass).toBe("t-error");
    const idle = reportFacts({ ...session, status: "idle" }, usage, null, "en", "", NOW);
    expect(factOf(idle, "result").valueClass).toBe("t-idle");
    expect(factOf(idle, "result").value).toBe("Idle");
  });

  test("an empty order leaves the order cell out", () => {
    const facts = reportFacts(session, usage, schedule, "fr", "   ", NOW);
    expect(facts.some((fact) => fact.id === "order")).toBe(false);
  });

  test("a run other than the last one says when it was launched, and nothing the figures of the session", () => {
    const past = { startedAt: "2026-12-04T09:03:00.000Z" };
    const facts = reportFacts(session, usage, schedule, "fr", "Résume mes mails dans Outlook", NOW, past);
    // The duration, the cost and the result belong to the last run: they would speak for the wrong one.
    expect(facts.map((fact) => fact.id)).toEqual(["order", "schedule", "last-run"]);
    expect(factOf(facts, "schedule").detail).toBe("Chaque jour à 09:00");
    expect(factOf(facts, "last-run").label).toBe("Lancer");
    expect(factOf(facts, "last-run").value).toBe("4 décembre 2026 à 09:03");
    // Without a task, the date of the launch stands alone.
    const plain = reportFacts(session, undefined, null, "en", "", NOW, past);
    expect(plain.map((fact) => fact.id)).toEqual(["last-run"]);
    expect(factOf(plain, "last-run").label).toBe("Run");
    expect(factOf(plain, "last-run").value).toBe("4 December 2026 at 09:03");
    // A date that cannot be read never invents one.
    const broken = reportFacts(session, undefined, null, "fr", "", NOW, { startedAt: "hier" });
    expect(factOf(broken, "last-run").value).toBe("- à -");
  });
});

describe("The signature of a session report", () => {
  test("names the agent and dates the recap", () => {
    const signature = reportSignature(session, usage, "fr");
    expect(signature.agentName).toBe("Claude");
    expect(signature.date).toBe("5 décembre 2026");
    expect(signature.time).toBe("08:30");
    expect(signature.duration).toBe("3 min 23");
    expect(signature.cost).toBe("$1,43");
  });

  test("signs a run other than the last one with the date of that run", () => {
    const signature = reportSignature(session, usage, "fr", "2026-12-04T09:03:00.000Z");
    expect(signature.date).toBe("4 décembre 2026");
    expect(signature.time).toBe("09:03");
  });

  test("falls back to the last activity when no recap is dated, in English", () => {
    const bare = { ...session, recapAt: null };
    const signature = reportSignature(bare, undefined, "en");
    expect(signature.date).toBe("5 December 2026");
    expect(signature.cost).toBe("-");
  });
});
