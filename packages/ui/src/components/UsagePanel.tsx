import React, { useMemo, useState } from "react";
import type { UsageDailyPoint, UsageLedgerEntry, UsageReport } from "@thinnytt/shared";
import { plainExcerpt } from "@thinnytt/shared";
import { AGENT_LABELS, labelColon, type UiLang } from "../i18n";
import { ntr } from "../nodStrings";
import { useTweenedNumber } from "../motion";
import { IconChevron, IconChevronLeft } from "./Icons";
import { IconDownload, IconEdit } from "./NodIcons";
import { formatClock } from "./chat/transcript";

export interface UsagePanelProps {
  lang: UiLang;
  report: UsageReport | null;
  loading?: boolean;
  month: string;
  onChangeMonth: (month: string) => void;
  onSaveLimits: (limits: { monthlyBudgetUsd: number | null; taskCheckInUsd: number | null }) => Promise<void>;
  onExportCsv: (month: string) => Promise<void>;
  onOpenSession?: (sessionId: string) => void;
}

export function formatUsd(amount: number, lang: UiLang): string {
  // Two decimals; under ten cents up to four, for the fractions of a cent a turn costs, and
  // never a trailing zero.
  const fixed =
    amount !== 0 && Math.abs(amount) < 0.1
      ? amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })
      : amount.toFixed(2);
  return lang === "fr" ? `$${fixed.replace(".", ",")}` : `$${fixed}`;
}

export function shiftMonth(month: string, delta: number): string {
  const match = month.match(/^(\d{4})-(\d{2})$/);
  const now = new Date();
  const year = match ? Number(match[1]) : now.getFullYear();
  const m = match ? Number(match[2]) - 1 : now.getMonth();
  const next = new Date(year, m + delta, 1);
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`;
}

function formatMonthLabel(month: string, lang: UiLang): string {
  const match = month.match(/^(\d{4})-(\d{2})$/);
  if (!match) return month;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, 1);
  return date.toLocaleDateString(lang === "fr" ? "fr-FR" : "en-US", {
    month: "long",
    year: "numeric",
  });
}

function formatDayHeading(day: string, lang: UiLang): string {
  const match = day.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return day;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.toLocaleDateString(lang === "fr" ? "fr-FR" : "en-US", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

/** Custom styled SVG cumulative spend & end-of-month forecast chart using console CSS tokens only. */
export const UsageSpendChart: React.FC<{
  report: UsageReport;
  lang: UiLang;
}> = ({ report, lang }) => {
  const [selectedDay, setSelectedDay] = useState<UsageDailyPoint | null>(null);

  const width = 640;
  const height = 188;
  const padLeft = 48;
  const padRight = 20;
  const padTop = 18;
  const padBottom = 28;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxY = Math.max(
    0.5,
    report.spentUsd * 1.15,
    report.projectedMonthUsd * 1.1,
    (report.monthlyBudgetUsd ?? 0) * 1.15,
  );
  const totalDays = Math.max(2, report.daysInMonth);
  const xForDay = (dayNumber: number) =>
    padLeft + ((Math.max(1, dayNumber) - 1) / (totalDays - 1)) * plotW;
  const yForVal = (val: number) => padTop + plotH - (Math.max(0, val) / maxY) * plotH;

  const actualPoints = report.dailySeries.map((pt, index) => ({
    pt,
    x: xForDay(index + 1),
    y: yForVal(pt.cumulativeUsd),
  }));

  const actualPath = actualPoints
    .map((p, idx) => `${idx === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");

  const lastActual = actualPoints[actualPoints.length - 1];
  const forecastEndX = xForDay(totalDays);
  const forecastEndY = yForVal(report.projectedMonthUsd);
  const showForecast =
    Boolean(lastActual) && report.daysElapsed > 0 && report.daysElapsed < report.daysInMonth;

  const budgetY =
    report.monthlyBudgetUsd !== null ? yForVal(report.monthlyBudgetUsd) : null;

  const yTicks = [0, maxY * 0.5, maxY];

  const chosen = selectedDay ? (actualPoints.find((p) => p.pt.day === selectedDay.day) ?? null) : null;

  return (
    <div className="nod-chart-card">
      <div className="nod-chart-head">
        <b>{ntr(lang, "usageChartTitle")}</b>
        <div className="nod-chart-legend">
          <span className="nod-legend-item">
            <i className="nod-legend-line is-actual" aria-hidden="true" />
            {ntr(lang, "usageChartActual")}
          </span>
          {showForecast && (
            <span className="nod-legend-item">
              <i className="nod-legend-line is-forecast" aria-hidden="true" />
              {ntr(lang, "usageChartForecast")}
            </span>
          )}
          {budgetY !== null && (
            <span className="nod-legend-item">
              <i className="nod-legend-line is-limit" aria-hidden="true" />
              {ntr(lang, "usageChartLimit")}
            </span>
          )}
        </div>
      </div>

      <svg
        className="nod-chart-svg"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={ntr(lang, "usageChartTitle")}
      >
        {yTicks.map((tick, idx) => {
          const y = yForVal(tick);
          return (
            <g key={idx}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                className="nod-chart-grid"
              />
              <text x={padLeft - 8} y={y + 4} textAnchor="end" className="nod-chart-axis">
                {formatUsd(tick, lang)}
              </text>
            </g>
          );
        })}

        {budgetY !== null && (
          <line
            x1={padLeft}
            y1={budgetY}
            x2={width - padRight}
            y2={budgetY}
            className="nod-chart-limit"
          />
        )}

        {showForecast && lastActual && (
          <line
            x1={lastActual.x}
            y1={lastActual.y}
            x2={forecastEndX}
            y2={forecastEndY}
            className="nod-chart-forecast"
          />
        )}

        {actualPath && <path d={actualPath} className="nod-chart-line" />}

        {actualPoints.map((p) => (
          <g key={p.pt.day}>
            {/* A marker only where it says something: a day that spent */}
            {p.pt.spentUsd > 0 && <circle cx={p.x} cy={p.y} r={3} className="nod-chart-point" />}
            {/* Every day keeps a target for a click, marker or not. A click alone chooses the day:
                the pointer passing over a day moves nothing, it only lights a faint disc. */}
            <circle
              cx={p.x}
              cy={p.y}
              r={8}
              className="nod-chart-hit"
              onClick={() => setSelectedDay(p.pt)}
            />
          </g>
        ))}

        {/* The chosen day, in yellow: one element from the first chosen day to the next, under a
            name of its own, so that every move travels along the curve. A choice that appears
            where there was none mounts a new element, which cannot come from anywhere. */}
        {chosen && (
          <circle
            key="chosen"
            r={4.5}
            className="nod-chart-point is-sel nod-chart-cursor"
            style={{ transform: `translate(${chosen.x}px, ${chosen.y}px)` }}
          />
        )}

        <text x={padLeft} y={height - 6} textAnchor="start" className="nod-chart-axis">
          1
        </text>
        <text
          x={xForDay(Math.round(totalDays / 2))}
          y={height - 6}
          textAnchor="middle"
          className="nod-chart-axis"
        >
          {Math.round(totalDays / 2)}
        </text>
        <text x={width - padRight} y={height - 6} textAnchor="end" className="nod-chart-axis">
          {totalDays}
        </text>
      </svg>

      {selectedDay && (
        <div className="nod-chart-readout">
          <span>{formatDayHeading(selectedDay.day, lang)}</span>
          <span>
            +{formatUsd(selectedDay.spentUsd, lang)} · {ntr(lang, "usageChartActual")}{" "}
            {formatUsd(selectedDay.cumulativeUsd, lang)} · {selectedDay.turns}{" "}
            {lang === "fr" ? "tour(s)" : "turn(s)"}
          </span>
        </div>
      )}
    </div>
  );
};

/**
 * Nod-inspired Usage, Budget & Activity Ledger page.
 * Works identically in Simple and Expert modes.
 */
export const UsagePanel: React.FC<UsagePanelProps> = ({
  lang,
  report,
  loading = false,
  month,
  onChangeMonth,
  onSaveLimits,
  onExportCsv,
  onOpenSession,
}) => {
  const [editingLimit, setEditingLimit] = useState(false);
  const [limitDraft, setLimitDraft] = useState("");
  const [checkInDraft, setCheckInDraft] = useState("");
  const [savingLimits, setSavingLimits] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  // The figures roll to their new value from the value they show; no limit set stays as it was.
  const todayUsd = useTweenedNumber(report?.todayUsd ?? null);
  const spentUsd = useTweenedNumber(report?.spentUsd ?? null);
  const projectedMonthUsd = useTweenedNumber(report?.projectedMonthUsd ?? null);
  const remainingUsd = useTweenedNumber(report?.remainingUsd ?? null);

  const openLimitEditor = () => {
    setLimitDraft(report?.monthlyBudgetUsd != null ? String(report.monthlyBudgetUsd) : "");
    setCheckInDraft(report?.taskCheckInUsd != null ? String(report.taskCheckInUsd) : "");
    setEditingLimit(true);
  };

  const submitLimits = async (event: React.FormEvent) => {
    event.preventDefault();
    const parseNum = (val: string): number | null => {
      const clean = val.trim().replace(",", ".");
      if (!clean) return null;
      const num = Number(clean);
      return Number.isFinite(num) && num > 0 ? num : null;
    };
    setSavingLimits(true);
    try {
      await onSaveLimits({
        monthlyBudgetUsd: parseNum(limitDraft),
        taskCheckInUsd: parseNum(checkInDraft),
      });
      setEditingLimit(false);
    } finally {
      setSavingLimits(false);
    }
  };

  const groupedDays = useMemo(() => {
    if (!report) return [] as Array<{ day: string; totalUsd: number; items: UsageLedgerEntry[] }>;
    const map = new Map<string, { day: string; totalUsd: number; items: UsageLedgerEntry[] }>();
    for (const entry of report.entries) {
      const group = map.get(entry.day) ?? { day: entry.day, totalUsd: 0, items: [] };
      group.totalUsd += entry.costUsd;
      group.items.push(entry);
      map.set(entry.day, group);
    }
    return Array.from(map.values()).sort((a, b) => (b.day > a.day ? 1 : -1));
  }, [report]);

  const summarySentence = report
    ? report.monthlyBudgetUsd !== null
      ? ntr(lang, "usageSummaryWithLimit", {
          spent: formatUsd(report.spentUsd, lang),
          projected: formatUsd(report.projectedMonthUsd, lang),
          limit: formatUsd(report.monthlyBudgetUsd, lang),
        })
      : ntr(lang, "usageSummaryNoLimit", {
          spent: formatUsd(report.spentUsd, lang),
          projected: formatUsd(report.projectedMonthUsd, lang),
        })
    : "";

  return (
    <div className="nod-page">
      <div className="nod-page-bar">
        <div className="nod-month-nav">
          <button
            type="button"
            className="btn btn-sm"
            aria-label={ntr(lang, "usagePrevMonth")}
            title={ntr(lang, "usagePrevMonth")}
            onClick={() => onChangeMonth(shiftMonth(month, -1))}
          >
            <IconChevronLeft size={12} />
          </button>
          <span className="nod-month-label">{formatMonthLabel(month, lang)}</span>
          <button
            type="button"
            className="btn btn-sm"
            aria-label={ntr(lang, "usageNextMonth")}
            title={ntr(lang, "usageNextMonth")}
            onClick={() => onChangeMonth(shiftMonth(month, 1))}
          >
            <IconChevron size={12} />
          </button>
        </div>

        <div className="nod-page-actions">
          <button type="button" className="btn btn-sm" onClick={openLimitEditor}>
            <IconEdit size={14} />
            <span>
              {report?.monthlyBudgetUsd != null
                ? ntr(lang, "usageEditLimit")
                : ntr(lang, "usageSetLimit")}
            </span>
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={!report || report.entries.length === 0}
            onClick={() => void onExportCsv(month)}
          >
            <IconDownload size={14} />
            <span>{ntr(lang, "usageExportCsv")}</span>
          </button>
        </div>
      </div>

      {report && (
        <section className="nod-summary-card">
          <p className="nod-summary-sentence">{summarySentence}</p>
          {report.budgetReached && (
            <p className="nod-budget-alert t-error" role="alert">
              {ntr(lang, "usageBudgetReached")}
            </p>
          )}

          {editingLimit && (
            <form className="nod-limit-form" onSubmit={submitLimits}>
              <label className="nod-limit-field">
                <span>{ntr(lang, "usageMonthlyLimitLabel")}</span>
                <input
                  className="field"
                  type="text"
                  inputMode="decimal"
                  value={limitDraft}
                  placeholder={ntr(lang, "usageMonthlyLimitPlaceholder")}
                  onChange={(e) => setLimitDraft(e.target.value)}
                />
              </label>
              <label className="nod-limit-field">
                <span>{ntr(lang, "usageCheckInLabel")}</span>
                <input
                  className="field"
                  type="text"
                  inputMode="decimal"
                  value={checkInDraft}
                  placeholder={ntr(lang, "usageCheckInPlaceholder")}
                  onChange={(e) => setCheckInDraft(e.target.value)}
                />
              </label>
              <div className="nod-limit-actions">
                <button type="submit" className="btn btn-go btn-sm" disabled={savingLimits}>
                  {lang === "fr" ? "Enregistrer" : "Save"}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setEditingLimit(false)}
                >
                  {lang === "fr" ? "Annuler" : "Cancel"}
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {loading && !report ? (
        <p className="field-hint">{ntr(lang, "usageLoading")}</p>
      ) : report ? (
        <>
          <div className="nod-kpi-grid">
            <div className="nod-kpi">
              <span>{ntr(lang, "usageToday")}</span>
              <b>{formatUsd(todayUsd ?? 0, lang)}</b>
            </div>
            <div className="nod-kpi">
              <span>{ntr(lang, "usageThisMonth")}</span>
              <b>{formatUsd(spentUsd ?? 0, lang)}</b>
            </div>
            <div className="nod-kpi">
              <span>{ntr(lang, "usageProjected")}</span>
              <b>{formatUsd(projectedMonthUsd ?? 0, lang)}</b>
            </div>
            <div className="nod-kpi">
              <span>{ntr(lang, "usageRemaining")}</span>
              <b>
                {remainingUsd !== null
                  ? formatUsd(remainingUsd, lang)
                  : ntr(lang, "usageUnlimited")}
              </b>
            </div>
          </div>

          <UsageSpendChart report={report} lang={lang} />

          <section className="nod-ledger" aria-label={ntr(lang, "usageLedgerTitle")}>
            <div className="nod-ledger-head">
              <h2>{ntr(lang, "usageLedgerTitle")}</h2>
              <span className="nod-ledger-meta">
                {ntr(lang, "usageTurns")}
                {labelColon(lang)}
                {report.totalTurns} · {ntr(lang, "usageTokens")}
                {labelColon(lang)}
                {(report.totalInputTokens + report.totalOutputTokens).toLocaleString(
                  lang === "fr" ? "fr-FR" : "en-US",
                )}
              </span>
            </div>

            {groupedDays.length === 0 ? (
              <p className="field-hint">{ntr(lang, "usageLedgerEmpty")}</p>
            ) : (
              groupedDays.map((dayGroup) => (
                <div key={dayGroup.day} className="nod-day-group">
                  <div className="nod-day-head">
                    <b>{formatDayHeading(dayGroup.day, lang)}</b>
                    <span>{formatUsd(dayGroup.totalUsd, lang)}</span>
                  </div>
                  <ul className="nod-day-list">
                    {dayGroup.items.map((entry) => {
                      const open = Boolean(expandedIds[entry.id]);
                      // The daemon sends plain words since this round; an older row, or a row of a
                      // session, may still carry the marks of an answer.
                      const title = plainExcerpt(entry.title) || entry.title;
                      const kindLabel =
                        entry.kind === "schedule"
                          ? ntr(lang, "usageKindSchedule")
                          : entry.kind === "assistant"
                            ? ntr(lang, "usageKindAssistant")
                            : ntr(lang, "usageKindSession");
                      const agentLabel =
                        entry.agentType === "assistant"
                          ? ntr(lang, "usageKindAssistant")
                          : AGENT_LABELS[entry.agentType];
                      return (
                        <li key={entry.id} className="nod-ledger-row">
                          {/* The time, then the title at one fixed edge: what sorts the row comes after the words */}
                          <div className="nod-ledger-main">
                            <span className="nod-ledger-time">{formatClock(entry.createdAt)}</span>
                            <span className="nod-ledger-title" title={title}>{title}</span>
                            <span className="nod-chip">{kindLabel}</span>
                            {/* Its cost stays in the figures; the session it was spent on is gone, so nothing opens. */}
                            {entry.status === "deleted" && <span className="nod-chip">{ntr(lang, "usageSessionDeleted")}</span>}
                            <span className="nod-ledger-agent">{agentLabel}</span>
                            {/* A turn that cost nothing says zero: a hyphen reads as a missing figure */}
                            <b className={`nod-ledger-cost${entry.costUsd > 0 ? "" : " is-zero"}`}>
                              {formatUsd(entry.costUsd, lang)}
                            </b>
                            <button
                              type="button"
                              className="mini-btn"
                              aria-expanded={open}
                              onClick={() =>
                                setExpandedIds((prev) => ({ ...prev, [entry.id]: !open }))
                              }
                            >
                              {ntr(lang, open ? "usageHideDetails" : "usageDetails")}
                              <IconChevron size={12} open={open} />
                            </button>
                          </div>

                          {open && (
                            <div className="nod-ledger-detail">
                              {/* The summary of a turn is Markdown: a line of the journal draws its words */}
                              {entry.summary && <p className="nod-ledger-summary">{plainExcerpt(entry.summary)}</p>}
                              <div className="nod-ledger-tokens">
                                {entry.model && <span className="is-code">{entry.model}</span>}
                                {entry.inputTokens > 0 && (
                                  <span>
                                    {ntr(lang, "usageTokensIn")}
                                    {labelColon(lang)}
                                    {entry.inputTokens.toLocaleString(lang === "fr" ? "fr-FR" : "en-US")} ·{" "}
                                    {ntr(lang, "usageTokensOut")}
                                    {labelColon(lang)}
                                    {entry.outputTokens.toLocaleString(lang === "fr" ? "fr-FR" : "en-US")}
                                  </span>
                                )}
                                {entry.cacheReadTokens > 0 && (
                                  <span>
                                    {ntr(lang, "usageTokensCache")}
                                    {labelColon(lang)}
                                    {entry.cacheReadTokens.toLocaleString(lang === "fr" ? "fr-FR" : "en-US")}
                                  </span>
                                )}
                                {entry.sessionId && onOpenSession && (
                                  <button
                                    type="button"
                                    className="mini-btn"
                                    onClick={() => onOpenSession(entry.sessionId!)}
                                  >
                                    {ntr(lang, "taskStackOpen")}
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))
            )}
          </section>
        </>
      ) : null}
    </div>
  );
};
