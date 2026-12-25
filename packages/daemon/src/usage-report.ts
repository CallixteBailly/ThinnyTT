/**
 * Monthly spending summary, daily cumulative series, linear forecast, quiet-hours check,
 * and CSV export for the Usage & Activity ledger (inspired by Nod's spending & activity model).
 */
import { plainExcerpt } from "@thinnytt/shared";
import type {
  AgentType,
  ScheduleTiming,
  ThinnySettings,
  UsageDailyPoint,
  UsageLedgerEntry,
  UsageReport,
} from "@thinnytt/shared";

/**
 * The first words of a text for a line of the journal: plain (no mark of Markdown, no emoji),
 * cut at a word when it is too long, and said then by an ellipsis.
 */
export function ledgerExcerpt(text: string, max: number): string {
  const plain = plainExcerpt(text);
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace >= max / 2 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

export interface UsageTurnInput {
  id: string;
  /** Null for a session the owner deleted: the row then keeps the name the session had. */
  sessionId: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number | null;
  model: string | null;
  createdAt: string;
  sessionTitle: string;
  agentType: AgentType;
  sessionStatus: string;
  lastSummary: string;
  isScheduled?: boolean;
}

export interface UsageAssistantInput {
  id: string;
  text: string;
  createdAt: string;
  actionCount: number;
}

/** Parses YYYY-MM (or defaults to the current local month) into UTC ISO bounds and calendar metadata. */
export function monthRange(
  monthParam: string | null | undefined,
  now: Date = new Date(),
): {
  month: string;
  startIso: string;
  endIso: string;
  daysInMonth: number;
  daysElapsed: number;
  todayDay: string;
} {
  let year = now.getFullYear();
  let monthIdx = now.getMonth();
  if (typeof monthParam === "string") {
    const match = monthParam.trim().match(/^(\d{4})-(\d{2})$/);
    if (match) {
      const y = Number(match[1]);
      const m = Number(match[2]);
      if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12) {
        year = y;
        monthIdx = m - 1;
      }
    }
  }
  const start = new Date(year, monthIdx, 1, 0, 0, 0, 0);
  const nextMonth = new Date(year, monthIdx + 1, 1, 0, 0, 0, 0);
  const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();
  const isCurrentMonth = year === now.getFullYear() && monthIdx === now.getMonth();
  const isPastMonth = year < now.getFullYear() || (year === now.getFullYear() && monthIdx < now.getMonth());
  const daysElapsed = isCurrentMonth ? Math.max(1, now.getDate()) : isPastMonth ? daysInMonth : 0;
  const pad2 = (n: number) => String(n).padStart(2, "0");
  const month = `${year}-${pad2(monthIdx + 1)}`;
  const todayDay = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  return {
    month,
    startIso: start.toISOString(),
    endIso: nextMonth.toISOString(),
    daysInMonth,
    daysElapsed,
    todayDay,
  };
}

function localDayOf(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  const pad2 = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function roundUsd(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/** True when a monthly spending limit is set and spentUsd has reached or passed it. */
export function isMonthlyBudgetReached(spentUsd: number, monthlyBudgetUsd: number | null | undefined): boolean {
  if (typeof monthlyBudgetUsd !== "number" || !Number.isFinite(monthlyBudgetUsd) || monthlyBudgetUsd <= 0) {
    return false;
  }
  return spentUsd >= monthlyBudgetUsd;
}

/** True when `now` falls inside the configured local quiet-hours window (supports overnight windows like 22:00-08:00). */
export function isInQuietHours(
  now: Date,
  settings: Pick<ThinnySettings, "quietHoursEnabled" | "quietHoursStart" | "quietHoursEnd">,
): boolean {
  if (!settings.quietHoursEnabled) return false;
  const toMinutes = (clock: string): number | null => {
    const match = clock.trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!match) return null;
    const h = Number(match[1]);
    const m = Number(match[2]);
    if (h > 23 || m > 59) return null;
    return h * 60 + m;
  };
  const startMin = toMinutes(settings.quietHoursStart);
  const endMin = toMinutes(settings.quietHoursEnd);
  if (startMin === null || endMin === null || startMin === endMin) return false;
  const currentMin = now.getHours() * 60 + now.getMinutes();
  if (startMin < endMin) {
    return currentMin >= startMin && currentMin < endMin;
  }
  return currentMin >= startMin || currentMin < endMin;
}

/** Rough count of runs in a 30-day month for a schedule timing (used for ideas & monthly projection). */
export function estimateMonthlyRuns(timing: ScheduleTiming): number {
  switch (timing.kind) {
    case "once":
      return 1;
    case "daily":
      return 30;
    case "weekly":
      return Math.max(1, Math.round((timing.weekdays.length * 30) / 7));
    case "every":
      return Math.max(1, Math.round((30 * 24 * 60) / Math.max(1, timing.everyMinutes)));
  }
}

/** Builds a complete monthly UsageReport from turn usage rows and optional messages of the assistant. */
export function buildUsageReport(params: {
  month?: string | null;
  turns: readonly UsageTurnInput[];
  assistantMessages?: readonly UsageAssistantInput[];
  monthlyBudgetUsd: number | null;
  taskCheckInUsd: number | null;
  now?: Date;
}): UsageReport {
  const now = params.now ?? new Date();
  const range = monthRange(params.month, now);
  const dailySpend = new Map<string, { spentUsd: number; turns: number }>();

  let spentUsd = 0;
  let todayUsd = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  const entries: UsageLedgerEntry[] = [];

  for (const row of params.turns) {
    const cost = typeof row.costUsd === "number" && Number.isFinite(row.costUsd) && row.costUsd > 0 ? row.costUsd : 0;
    const day = localDayOf(row.createdAt);
    spentUsd += cost;
    if (day === range.todayDay) todayUsd += cost;
    totalInputTokens += Math.max(0, row.inputTokens);
    totalOutputTokens += Math.max(0, row.outputTokens);

    const bucket = dailySpend.get(day) ?? { spentUsd: 0, turns: 0 };
    bucket.spentUsd += cost;
    bucket.turns += 1;
    dailySpend.set(day, bucket);

    entries.push({
      id: row.id,
      kind: row.isScheduled ? "schedule" : "session",
      sessionId: row.sessionId,
      // A session may be titled or summed up with the marks of Markdown and an emoji: the journal draws words.
      title: plainExcerpt(row.sessionTitle) || row.sessionTitle,
      agentType: row.agentType,
      costUsd: roundUsd(cost),
      inputTokens: Math.max(0, row.inputTokens),
      outputTokens: Math.max(0, row.outputTokens),
      cacheReadTokens: Math.max(0, row.cacheReadTokens),
      cacheWriteTokens: Math.max(0, row.cacheWriteTokens),
      model: row.model,
      status: row.sessionStatus,
      summary: plainExcerpt(row.lastSummary),
      createdAt: row.createdAt,
      day,
    });
  }

  for (const msg of params.assistantMessages ?? []) {
    const day = localDayOf(msg.createdAt);
    entries.push({
      id: `assistant-${msg.id}`,
      kind: "assistant",
      sessionId: null,
      title: ledgerExcerpt(msg.text, 72),
      agentType: "assistant",
      costUsd: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      model: null,
      status: "completed",
      // "1 action", "2 actions": the same word in French and in English, agreed.
      summary: msg.actionCount > 0 ? `${msg.actionCount} action${msg.actionCount > 1 ? "s" : ""}` : ledgerExcerpt(msg.text, 120),
      createdAt: msg.createdAt,
      day,
    });
  }

  entries.sort((a, b) => (b.createdAt > a.createdAt ? 1 : b.createdAt < a.createdAt ? -1 : 0));

  const [yearStr, monthStr] = range.month.split("-");
  const dailySeries: UsageDailyPoint[] = [];
  let cumulative = 0;
  const lastPlottedDay = Math.min(range.daysInMonth, Math.max(range.daysElapsed, 1));
  for (let d = 1; d <= lastPlottedDay; d += 1) {
    const dayKey = `${yearStr}-${monthStr}-${String(d).padStart(2, "0")}`;
    const bucket = dailySpend.get(dayKey) ?? { spentUsd: 0, turns: 0 };
    cumulative += bucket.spentUsd;
    dailySeries.push({
      day: dayKey,
      spentUsd: roundUsd(bucket.spentUsd),
      cumulativeUsd: roundUsd(cumulative),
      turns: bucket.turns,
    });
  }

  const projectedMonthUsd =
    range.daysElapsed > 0
      ? roundUsd((spentUsd / range.daysElapsed) * range.daysInMonth)
      : roundUsd(spentUsd);

  const budget =
    typeof params.monthlyBudgetUsd === "number" && Number.isFinite(params.monthlyBudgetUsd) && params.monthlyBudgetUsd > 0
      ? params.monthlyBudgetUsd
      : null;

  const remainingUsd = budget !== null ? roundUsd(Math.max(0, budget - spentUsd)) : null;

  return {
    month: range.month,
    monthlyBudgetUsd: budget,
    taskCheckInUsd:
      typeof params.taskCheckInUsd === "number" && Number.isFinite(params.taskCheckInUsd) && params.taskCheckInUsd > 0
        ? params.taskCheckInUsd
        : null,
    spentUsd: roundUsd(spentUsd),
    projectedMonthUsd,
    remainingUsd,
    budgetReached: isMonthlyBudgetReached(spentUsd, budget),
    todayUsd: roundUsd(todayUsd),
    totalTurns: params.turns.length,
    totalInputTokens,
    totalOutputTokens,
    daysElapsed: range.daysElapsed,
    daysInMonth: range.daysInMonth,
    dailySeries,
    entries,
  };
}

/** Escapes a single CSV cell per RFC-4180 and neutralizes spreadsheet formula prefixes. */
function csvCell(raw: string | number | null | undefined): string {
  const str = raw === null || raw === undefined ? "" : String(raw);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/** Serializes a UsageReport ledger to CSV. */
export function usageReportToCsv(report: UsageReport): string {
  const headers = [
    "date",
    "created_at",
    "kind",
    "title",
    "agent",
    "model",
    "status",
    "cost_usd",
    "input_tokens",
    "output_tokens",
    "cache_read_tokens",
    "cache_write_tokens",
    "summary",
  ];
  const lines = [headers.join(",")];
  for (const entry of report.entries) {
    lines.push(
      [
        csvCell(entry.day),
        csvCell(entry.createdAt),
        csvCell(entry.kind),
        csvCell(entry.title),
        csvCell(entry.agentType),
        csvCell(entry.model ?? ""),
        csvCell(entry.status),
        csvCell(entry.costUsd.toFixed(4)),
        csvCell(entry.inputTokens),
        csvCell(entry.outputTokens),
        csvCell(entry.cacheReadTokens),
        csvCell(entry.cacheWriteTokens),
        csvCell(entry.summary),
      ].join(","),
    );
  }
  return `${lines.join("\n")}\n`;
}
