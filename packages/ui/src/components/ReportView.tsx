import React, { useEffect, useId, useRef, useState } from "react";
import {
  reportText,
  reportTitle,
  type ScheduleRecord,
  type SessionUsageSummary,
} from "@thinnytt/shared";
import { copyText, type UiSession } from "../api";
import { labelColon, useLang, useT, type UiLang } from "../i18n";
import { ConsoleSelect } from "./ConsoleSelect";
import { IconArrowRight, IconCheck, IconChevron, IconCopy } from "./Icons";
import { ChatMarkdown } from "./chat/ChatMarkdown";
import { recapLines, type ReportRun } from "./chat/recap";
import { ReportDocument } from "./chat/ReportDocument";
import { reportFacts, reportSignature } from "./chat/reportFacts";
import { segmentToneClass, turnDurationLegend, turnDurationSegments } from "./chat/turnDurations";
import { formatClock } from "./chat/transcript";

const COPY_RESET_MS = 1600;
const RUN_TITLE_CHARS = 60;

/** How a run reads in the picker: when it ended, then the title of its page or the point of its recap. */
function runOption(run: ReportRun, lang: UiLang): string {
  const date = new Date(run.endedAt);
  const day = Number.isNaN(date.getTime())
    ? "-"
    : date.toLocaleDateString(lang === "fr" ? "fr-FR" : "en-GB", { day: "numeric", month: "short", year: "numeric" });
  const title =
    (run.reportHtml !== "" ? reportTitle(run.reportHtml) : null) ?? recapLines(run.recap)[0] ?? run.orderText;
  const words = Array.from(title);
  const cut = words.slice(0, RUN_TITLE_CHARS).join("");
  return `${day} ${formatClock(run.endedAt)} · ${cut}${words.length > RUN_TITLE_CHARS ? "…" : ""}`;
}

interface ReportViewProps {
  session: UiSession;
  usage?: SessionUsageSummary;
  /** The scheduled task that leads to this session, when there is one. */
  schedule?: ScheduleRecord | null;
  /** The run the tab shows: the page, the recap, the order and the calls of one finished turn. */
  run: ReportRun;
  /** Its place among `runs`. */
  runIndex: number;
  /** True when that run is the last turn of the session: its figures are then the session's. */
  isLastTurn: boolean;
  /** Every finished run of the session that carries a report page or a recap. */
  runs: ReportRun[];
  /** Picks the run to show. Absent when the session holds a single run. */
  onPickRun?: (index: number) => void;
  /** Approvals of this session that wait for a decision. */
  pendingApprovals: number;
  /** Opens the transcript on the final answer. */
  onSeeDetail: () => void;
}

/**
 * The report of a session launched without the reader, run by run: a task that reuses its session
 * writes one page per run, and the tab shows the one picked, the last one by default. With a
 * report page, the tab is that page: a line of facts about the run, the order, then the page
 * itself, and under it the recap of the turn and the band of its duration, both closed. Without
 * one, a data sheet: the facts grid, the band, the recap points numbered in the margin, the answer
 * of the agent as a document, and a signature at the foot. The column carries no colour of its
 * own; a notice is its only coloured part.
 */
export const ReportView: React.FC<ReportViewProps> = ({
  session,
  usage,
  schedule = null,
  run,
  runIndex,
  isLastTurn,
  runs,
  onPickRun,
  pendingApprovals,
  onSeeDetail,
}) => {
  const t = useT();
  const lang = useLang();
  const pickLabelId = useId();
  const [copied, setCopied] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (resetTimer.current) clearTimeout(resetTimer.current);
    },
    []
  );

  const copy = async (text: string) => {
    if (!(await copyText(text))) return;
    setCopied(true);
    if (resetTimer.current) clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => setCopied(false), COPY_RESET_MS);
  };

  // The figures of the session (duration, cost, result) are those of its last turn: they say
  // nothing about a run that came before, which then shows only what it says itself.
  const past = isLastTurn ? null : { startedAt: run.startedAt };
  const facts = reportFacts(session, usage, schedule, lang, run.orderText, Date.now(), past);
  const segments = turnDurationSegments(run.calls, isLastTurn ? session.lastTurnMs : null, lang);
  const legend = turnDurationLegend(segments, lang);
  const signature = reportSignature(session, usage, lang, isLastTurn ? undefined : run.endedAt);
  // The duration and the cost follow the signature under their names, as on the strips.
  const extras = [
    signature.duration === "-" ? "" : t("lastTurnDuration", { d: signature.duration }),
    signature.cost === "-" ? "" : t("sessionCost", { c: signature.cost }),
  ].filter(Boolean);
  const signatureLine = (withExtras: boolean) => (
    <footer className="report-sign">
      {t("reportSignature", { agent: signature.agentName, date: signature.date, time: signature.time })}
      {withExtras && extras.length > 0 ? ` · ${extras.join(" · ")}` : ""}
    </footer>
  );

  const band =
    segments.length > 0 ? (
      <div className="report-band">
        <div className="report-band-bar" role="img" aria-label={t("reportFactDuration")}>
          {segments.map((segment, index) => (
            <i
              key={index}
              className={`report-band-seg ${segmentToneClass(segment.tone)}`}
              style={{ flexGrow: segment.grow }}
            />
          ))}
        </div>
        <div className="report-band-legend">
          {legend.map((entry, index) => (
            <span key={index} className="report-band-item">
              <i className={`report-band-swatch ${segmentToneClass(entry.tone)}`} aria-hidden="true" />
              <span className="report-band-item-label" title={entry.label}>
                {entry.label}
              </span>
              <span className="report-band-item-dur">{entry.duration}</span>
            </span>
          ))}
        </div>
      </div>
    ) : null;

  // An approval waits on the session, not on a run that is over.
  const notice =
    isLastTurn && pendingApprovals > 0 ? (
      <p className="report-notice" role="status">
        {t("approvalRequired", { n: pendingApprovals })}
      </p>
    ) : null;

  const detailButton = (
    <button type="button" className="btn btn-sm" onClick={onSeeDetail}>
      {t("recapSeeDetail")}
      <IconArrowRight size={12} />
    </button>
  );

  // A session that holds several runs names the one shown; the latest comes first.
  const options = runs
    .map((entry, index) => ({ value: String(index), label: runOption(entry, lang) }))
    .reverse();
  const picker =
    runs.length > 1 && onPickRun ? (
      <div className="report-runs">
        <span className="report-run-label" id={pickLabelId}>
          {t("reportRunShown")}
          {labelColon(lang).trimEnd()}
        </span>
        <ConsoleSelect
          ariaLabelledBy={pickLabelId}
          value={String(runIndex)}
          options={options}
          onChange={(value) => onPickRun(Number(value))}
        />
      </div>
    ) : null;

  const recap = recapLines(run.recap);

  if (run.reportHtml !== "") {
    // The facts of the run read on one line above the page; the order has a line of its own.
    const runline = facts.filter((fact) => fact.id !== "order");
    // A fact reads "name : value", as the schedules write it. In the run line the value follows
    // at the gap of the line, so the colon keeps its space before it and loses the one after.
    const nameOf = (label: string) => `${label}${labelColon(lang).trimEnd()}`;
    return (
      <div className="report is-page">
        {picker}
        <div className="report-runline">
          {runline.map((fact) => (
            <span key={fact.id} className="report-run-fact">
              <span className="report-run-label">{nameOf(fact.label)}</span>
              <span
                className={`report-run-value${fact.valueClass ? ` ${fact.valueClass}` : ""}`}
                title={fact.detail}
              >
                {fact.value}
              </span>
            </span>
          ))}
        </div>
        {run.orderText.trim() !== "" && (
          <p className="report-order" title={run.orderText}>
            <span className="report-run-label">{nameOf(t("recapOrder"))}</span>{" "}
            {run.orderText}
          </p>
        )}
        {notice}
        <ReportDocument html={run.reportHtml} title={t("report")} />
        <div className="report-foot">
          <div className="report-actions">
            {detailButton}
            <button type="button" className="btn btn-sm" onClick={() => void copy(reportText(run.reportHtml))}>
              {copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
              <span>{copied ? t("copied") : t("copyReport")}</span>
            </button>
          </div>
          {/* The recap of the same turn stays within reach, closed: the page says it in full. */}
          {run.recap.trim() !== "" && (
            <details className="report-annex">
              <summary>
                <IconChevron size={12} className="disclosure-chevron" />
                {t("recap")}
              </summary>
              <div className="report-recap-lines">
                {recap.map((line, index) => (
                  <p key={index}>{line}</p>
                ))}
              </div>
            </details>
          )}
          {band && (
            <details className="report-annex">
              <summary>
                <IconChevron size={12} className="disclosure-chevron" />
                {t("reportTimeline")}
              </summary>
              {band}
            </details>
          )}
        </div>
        {signatureLine(false)}
      </div>
    );
  }

  return (
    <div className="report">
      {picker}
      <div className="report-head">
        <div className="report-facts">
          {facts.map((fact) => (
            <div key={fact.id} className={`report-fact is-${fact.id}`}>
              <b>{fact.label}</b>
              <p className={`report-fact-value${fact.valueClass ? ` ${fact.valueClass}` : ""}`}>{fact.value}</p>
              {fact.detail && <p className="report-fact-detail">{fact.detail}</p>}
            </div>
          ))}
        </div>
        {band}
      </div>

      <div className="report-col">
        <h3 className="report-opener">{t("recap")}</h3>
        <div className="report-points">
          {recap.map((line, index) => (
            <div key={index} className="report-point">
              <span className="report-point-num" aria-hidden="true">
                {index + 1}
              </span>
              <p>{line}</p>
            </div>
          ))}
        </div>
        {notice}
        <div className="report-actions">
          {detailButton}
          <button type="button" className="btn btn-sm" onClick={() => void copy(run.recap)}>
            {copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
            <span>{copied ? t("copied") : t("copy")}</span>
          </button>
        </div>

        {run.answer.trim() && (
          <section className="report-answer">
            <h3 className="report-opener">{t("reportAnswer")}</h3>
            <div className="report-doc">
              <ChatMarkdown text={run.answer} />
            </div>
          </section>
        )}

        {signatureLine(isLastTurn)}
      </div>
    </div>
  );
};
