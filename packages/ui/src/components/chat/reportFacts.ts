import type {
  ScheduleRecord,
  SessionRecord,
  SessionStatus,
  SessionUsageSummary,
} from "@thinnytt/shared";
import { AGENT_LABELS, tr, type UiLang } from "../../i18n";
import { formatRelativeTime } from "../../projectUtils";
import { describeTiming } from "../../scheduleLabels";
import { formatCost } from "./ContextView";
import { formatClock, formatDuration } from "./transcript";

/**
 * The facts grid and the signature of a session report: what a reader needs at a glance, with
 * or without the scheduled task that led to the session. Pure functions over the records, in
 * the interface language, so they stay easy to test (the pattern of scheduleLabels.ts).
 */

/** The text classes that carry a state colour, as the console names them. */
const STATE_CLASSES: Record<SessionStatus, string> = {
  running: "t-running",
  waiting_approval: "t-waiting",
  error: "t-error",
  completed: "t-completed",
  idle: "t-idle",
  archived: "t-archived",
};

/** One cell of the facts grid: a faint label over a value. */
export interface ReportFact {
  id: "order" | "schedule" | "started" | "last-run" | "activity" | "duration" | "cost" | "result";
  label: string;
  value: string;
  /** A fainter line under the value: the rhythm of a task under its title. */
  detail?: string;
  /** Class of the value element: a state colour for the result, else empty. */
  valueClass: string;
}

/** The duration of the last turn as the interface shows it, or a dash when it is unknown. */
function durationOf(session: SessionRecord, lang: UiLang): string {
  const ms = session.lastTurnMs;
  if (typeof ms !== "number" || !(ms > 0)) return "-";
  return formatDuration(ms, lang, (key, vars) => tr(lang, key, vars));
}

/** The cost the Context tab would show, with the stored session cost as fallback. */
function costOf(session: SessionRecord, usage: SessionUsageSummary | undefined, lang: UiLang): string {
  return formatCost(usage?.costUsd ?? session.costUsd ?? null, lang) ?? "-";
}

function localLocale(lang: UiLang): string {
  return lang === "fr" ? "fr-FR" : "en-GB";
}

/** When a past run was launched: its date and its time, as the signature writes them. */
function runStamp(iso: string, lang: UiLang): string {
  const date = new Date(iso);
  const valid = date && !Number.isNaN(date.getTime()) ? date : null;
  return tr(lang, "reportRunStamp", {
    date: valid ? valid.toLocaleDateString(localLocale(lang), { day: "numeric", month: "long", year: "numeric" }) : "-",
    time: formatClock(iso) || "-",
  });
}

/**
 * The facts of a session report, in the order the grid shows them. `orderText` is the order
 * that led to the recap; `nowMs` dates the relative times (tests pass a fixed one). `past` names
 * a run other than the last one: the figures of the session then say nothing about it, so only
 * what that run itself says is shown.
 */
export function reportFacts(
  session: SessionRecord,
  usage: SessionUsageSummary | undefined,
  schedule: ScheduleRecord | null | undefined,
  lang: UiLang,
  orderText: string,
  nowMs = Date.now(),
  past: { startedAt: string } | null = null
): ReportFact[] {
  const facts: ReportFact[] = [];
  const order = orderText.trim();
  if (order) {
    facts.push({ id: "order", label: tr(lang, "recapOrder"), value: order, valueClass: "" });
  }

  if (past) {
    if (schedule) {
      facts.push({
        id: "schedule",
        label: tr(lang, "reportFactSchedule"),
        value: schedule.title,
        detail: describeTiming(schedule.timing, lang),
        valueClass: "",
      });
    }
    facts.push({ id: "last-run", label: tr(lang, "reportFactRun"), value: runStamp(past.startedAt, lang), valueClass: "" });
    return facts;
  }

  if (schedule) {
    facts.push({
      id: "schedule",
      label: tr(lang, "reportFactSchedule"),
      value: schedule.title,
      detail: describeTiming(schedule.timing, lang),
      valueClass: "",
    });
    facts.push({
      id: "last-run",
      label: tr(lang, "reportFactLastRun"),
      value: schedule.lastRunAt ? formatRelativeTime(schedule.lastRunAt, lang, nowMs) : "-",
      valueClass: "",
    });
  } else {
    // Both dates read the same way, as the schedules and the strips write them.
    facts.push({
      id: "started",
      label: tr(lang, "reportFactStarted"),
      value: session.createdAt ? formatRelativeTime(session.createdAt, lang, nowMs) : "-",
      valueClass: "",
    });
    facts.push({
      id: "activity",
      label: tr(lang, "reportFactActivity"),
      value: session.lastActivityAt ? formatRelativeTime(session.lastActivityAt, lang, nowMs) : "-",
      valueClass: "",
    });
  }

  facts.push({ id: "duration", label: tr(lang, "reportFactDuration"), value: durationOf(session, lang), valueClass: "" });
  facts.push({ id: "cost", label: tr(lang, "usageCost"), value: costOf(session, usage, lang), valueClass: "" });
  // The result reads through the same status labels as the rest of the console (STATUS_LABELS
  // maps a status to its key, so the key is the status itself).
  facts.push({
    id: "result",
    label: tr(lang, "reportFactResult"),
    value: tr(lang, session.status),
    valueClass: STATE_CLASSES[session.status],
  });
  return facts;
}

/** What the signature at the foot of the report reads. */
export interface ReportSignature {
  /** The agent that wrote the report. */
  agentName: string;
  date: string;
  time: string;
  /** Duration of the last turn, or a dash when unknown. */
  duration: string;
  /** Cost of the session, or a dash when unknown. */
  cost: string;
}

/**
 * The signature line of a report, dated from its recap (else its last activity), or from the
 * time `stampIso` gives for a run that is not the last one.
 */
export function reportSignature(
  session: SessionRecord,
  usage: SessionUsageSummary | undefined,
  lang: UiLang,
  stampIso?: string | null
): ReportSignature {
  const stamp = stampIso ?? session.recapAt ?? session.lastActivityAt ?? session.updatedAt ?? session.createdAt;
  const date = stamp ? new Date(stamp) : null;
  const valid = date && !Number.isNaN(date.getTime()) ? date : null;
  return {
    agentName: AGENT_LABELS[session.agentType],
    date: valid
      ? valid.toLocaleDateString(localLocale(lang), { day: "numeric", month: "long", year: "numeric" })
      : "-",
    time: formatClock(stamp),
    duration: durationOf(session, lang),
    cost: costOf(session, usage, lang),
  };
}
