import type { ScheduleRecord, ScheduleRun, ScheduleTiming } from "@thinnytt/shared";
import { formatRelativeTime } from "./projectUtils";
import { tr, type TKey, type UiLang } from "./i18n";

/** How a schedule and its runs are put into words. Pure functions, so they stay easy to test. */

const DAY_MINUTES = 24 * 60;

function localLocale(lang: UiLang): string {
  return lang === "fr" ? "fr-FR" : "en-GB";
}

function clockOf(date: Date, lang: UiLang): string {
  return date.toLocaleTimeString(localLocale(lang), { hour: "2-digit", minute: "2-digit", hour12: false });
}

/** A weekday written short in the interface language ("lun.", "Fri"). */
export function shortWeekday(isoDay: number, lang: UiLang): string {
  // 5 January 2026 is a Monday: the day offset from it gives every weekday.
  const date = new Date(Date.UTC(2026, 0, 4 + isoDay, 12));
  return date.toLocaleDateString(localLocale(lang), { weekday: "short", timeZone: "UTC" });
}

/** "Toutes les 30 min", "Chaque jour à 09:00", "Le lun. et ven. à 18:30", "Le 3 déc. à 18:30". */
export function describeTiming(timing: ScheduleTiming, lang: UiLang): string {
  switch (timing.kind) {
    case "once": {
      const at = new Date(timing.at);
      if (Number.isNaN(at.getTime())) return tr(lang, "scheduleOnce");
      return tr(lang, "scheduleOnceAt", {
        date: at.toLocaleDateString(localLocale(lang), { day: "numeric", month: "short" }),
        time: clockOf(at, lang),
      });
    }
    case "every": {
      const minutes = timing.everyMinutes;
      if (minutes % DAY_MINUTES === 0) {
        const days = minutes / DAY_MINUTES;
        return days === 1 ? tr(lang, "scheduleEveryDay") : tr(lang, "scheduleEveryDays", { n: days });
      }
      if (minutes % 60 === 0) return tr(lang, "scheduleEveryHours", { n: minutes / 60 });
      return tr(lang, "scheduleEveryMinutes", { n: minutes });
    }
    case "daily":
      return tr(lang, "scheduleDailyAt", { time: timing.time });
    case "weekly": {
      const days = timing.weekdays.map((day) => shortWeekday(day, lang)).join(` ${tr(lang, "scheduleAnd")} `);
      return tr(lang, "scheduleWeeklyAt", { days, time: timing.time });
    }
  }
}

/** When the next run is planned. Empty when nothing is planned. */
export function describeNextRun(schedule: ScheduleRecord, lang: UiLang, nowMs = Date.now()): string {
  if (!schedule.enabled) return tr(lang, "schedulePaused");
  const planned = schedule.nextRunAt ? new Date(schedule.nextRunAt) : null;
  if (!planned || Number.isNaN(planned.getTime())) return tr(lang, "scheduleNoNextRun");
  const clock = clockOf(planned, lang);
  const lateBy = nowMs - planned.getTime();
  // Less than a minute late is "now": the daemon checks every twenty seconds.
  if (lateBy >= 0) {
    return lateBy < 60_000
      ? tr(lang, "scheduleNextNow")
      : tr(lang, "scheduleNextOverdue", { when: formatRelativeTime(schedule.nextRunAt, lang, nowMs) });
  }
  if (-lateBy < 6 * 60 * 60_000) return tr(lang, "scheduleNextToday", { time: clock });
  const day = planned.toLocaleDateString(localLocale(lang), { weekday: "short", day: "numeric", month: "short" });
  return tr(lang, "scheduleNextOn", { day, time: clock });
}

export function describeTarget(target: ScheduleRecord["target"], lang: UiLang): string {
  return tr(lang, target === "new" ? "scheduleTargetNew" : "scheduleTargetReuse");
}

const RUN_LABELS: Record<ScheduleRun["status"], TKey> = {
  completed: "scheduleRunCompleted",
  skipped: "scheduleRunSkipped",
  failed: "scheduleRunFailed",
};

/** A run in a few words: what happened. */
export function describeRun(run: ScheduleRun, lang: UiLang): string {
  return tr(lang, run.reason === "missed" ? "scheduleRunMissed" : RUN_LABELS[run.status]);
}

/**
 * Why a run did not go as planned, for the line of its history. A run missed while the app was
 * closed is told in the words of the interface, with the time it was due; any other run shows
 * what the daemon said. Null when there is nothing to show.
 */
export function describeRunReason(run: ScheduleRun, lang: UiLang): string | null {
  if (run.reason === "missed") {
    const planned = new Date(run.scheduledFor);
    if (Number.isNaN(planned.getTime())) return tr(lang, "scheduleRunMissed");
    const when = planned.toLocaleString(localLocale(lang), {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
    return tr(lang, "scheduleRunMissedAt", { when });
  }
  return run.error;
}

export function runStatusClass(run: ScheduleRun): string {
  switch (run.status) {
    case "completed":
      return "t-completed";
    case "skipped":
      return "t-idle";
    default:
      return "t-error";
  }
}
