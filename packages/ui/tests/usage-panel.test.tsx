import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { UsageLedgerEntry, UsageReport } from "@thinnytt/shared";
import { UsagePanel } from "../src/components/UsagePanel";

const AT = "2026-12-18T10:00:00.000Z";

const entry = (extra: Partial<UsageLedgerEntry>): UsageLedgerEntry => ({
  id: "u1",
  kind: "session",
  sessionId: "s1",
  title: "Cut order",
  agentType: "claude",
  costUsd: 0.5,
  inputTokens: 10,
  outputTokens: 5,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  model: "glm",
  status: "error",
  summary: "",
  createdAt: AT,
  day: "2026-12-18",
  ...extra,
});

const report = (entries: UsageLedgerEntry[]): UsageReport => ({
  month: "2026-12",
  monthlyBudgetUsd: null,
  taskCheckInUsd: null,
  spentUsd: 0.5,
  projectedMonthUsd: 0.5,
  remainingUsd: null,
  budgetReached: false,
  todayUsd: 0.5,
  totalTurns: entries.length,
  totalInputTokens: 10,
  totalOutputTokens: 5,
  daysElapsed: 18,
  daysInMonth: 31,
  dailySeries: [],
  entries,
});

const render = (lang: "fr" | "en", entries: UsageLedgerEntry[]) =>
  renderToStaticMarkup(createElement(UsagePanel, { lang, report: report(entries), loading: false, month: "2026-12" })).replaceAll("&#x27;", "'");

describe("a line of the usage whose session was deleted", () => {
  test("keeps its name, and says that its session is gone", () => {
    const html = render("fr", [entry({ sessionId: null, status: "deleted" })]);
    expect(html).toContain("Cut order");
    expect(html.match(/Session supprimée de ThinnyTT/g)?.length).toBe(1);
  });

  test("says nothing of the kind on a line whose session is still there", () => {
    expect(render("fr", [entry({})])).not.toContain("Session supprimée");
  });

  test("says the same in English", () => {
    expect(render("en", [entry({ sessionId: null, status: "deleted" })])).toContain("Session deleted from ThinnyTT");
  });
});

describe("the markers of the chart", () => {
  const point = (day: string, spentUsd: number, cumulativeUsd: number) => ({ day, spentUsd, cumulativeUsd, turns: 1 });

  test("sit on the days that spent, while every day keeps a target for the pointer", () => {
    const dailySeries = [point("2026-12-01", 0, 0), point("2026-12-02", 0.5, 0.5), point("2026-12-03", 0, 0.5), point("2026-12-04", 0.2, 0.7)];
    const html = renderToStaticMarkup(
      createElement(UsagePanel, { lang: "fr", report: { ...report([]), dailySeries, daysInMonth: 4 }, loading: false, month: "2026-12" }),
    );
    expect(html.match(/class="nod-chart-point/g)?.length).toBe(2);
    expect(html.match(/class="nod-chart-hit"/g)?.length).toBe(4);
  });
});
