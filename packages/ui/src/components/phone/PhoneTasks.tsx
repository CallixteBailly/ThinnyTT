import React, { useEffect, useState } from "react";
import type { AssistantMission, MissionStatus, ScheduleRecord } from "@thinnytt/shared";
import type { UiSession } from "../../api";
import { labelColon, useLang, useT, type TKey } from "../../i18n";
import { describeNextRun } from "../../scheduleLabels";
import { formatRelativeTime, statusLabel } from "../../projectUtils";
import { sessionState, type SessionState } from "../../sessionsSection";

/**
 * The tab Tâches of the console of a phone: the scheduled tasks with their next run and the state
 * of their last run, then the missions of the assistant with their state. A tap on a task opens
 * the whole panel of the tasks as a page, where the task is changed, run and deleted.
 */

/** The mark of a session state, the dots the console already draws. */
const DOT: Record<SessionState, string> = {
  running: "dot-running",
  waiting: "dot-waiting",
  error: "dot-error",
  done: "dot-completed",
};

/** The mark of a mission, from its status. */
const MISSION_DOT: Record<MissionStatus, string> = {
  planning: "dot-running",
  running: "dot-running",
  waiting_human: "dot-waiting",
  completed: "dot-completed",
  failed: "dot-error",
  stopped: "dot-idle",
};

/** The word of a mission, in the words the thread of the assistant uses. */
const MISSION_STATE: Record<MissionStatus, TKey> = {
  planning: "planning",
  running: "running",
  waiting_human: "waiting_human",
  completed: "completed",
  failed: "failed",
  stopped: "stopped",
};

export interface PhoneTasksProps {
  schedules: readonly ScheduleRecord[];
  /** The sessions of the console: the state of the last run of a task is the state of its session. */
  sessions: readonly UiSession[];
  missions: readonly AssistantMission[];
  /** The instant the times are read at; the panel keeps its own clock when none is given. */
  nowMs?: number;
  /** Opens the panel of the scheduled tasks as a page. */
  onOpenTasks: () => void;
}

export const PhoneTasks: React.FC<PhoneTasksProps> = ({
  schedules,
  sessions,
  missions,
  nowMs,
  onOpenTasks,
}) => {
  const t = useT();
  const lang = useLang();
  const [tick, setTick] = useState<number>(() => Date.now());
  const now = nowMs ?? tick;
  useEffect(() => {
    if (nowMs !== undefined) return;
    const timer = window.setInterval(() => setTick(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [nowMs]);

  const lastSessionOf = (schedule: ScheduleRecord): UiSession | null => {
    const id = schedule.lastSessionId ?? schedule.sessionId;
    return id ? (sessions.find((session) => session.id === id) ?? null) : null;
  };

  return (
    <div className="phone-sections">
      <section className="phone-group" aria-label={t("schedules")}>
        <h2 className="phone-group-head">
          {t("schedules")}
          <span className="phone-group-count">{schedules.length}</span>
        </h2>
        {schedules.length === 0 ? (
          <p className="phone-empty">{t("schedulesEmpty")}</p>
        ) : (
          <ul className="phone-list">
            {schedules.map((schedule) => {
              const lastSession = lastSessionOf(schedule);
              const lastState = lastSession ? sessionState(lastSession) : null;
              return (
                <li key={schedule.id} className="phone-row">
                  {/* A tap opens the task: its panel as a page holds every control of it. */}
                  <button type="button" className="phone-row-main" onClick={onOpenTasks}>
                    <i
                      className={`dot ${lastState ? DOT[lastState] : "dot-idle"}`}
                      aria-hidden="true"
                    />
                    <span className="phone-row-text">
                      <span className="phone-row-title">{schedule.title}</span>
                      <span className="phone-row-meta">
                        {describeNextRun(schedule, lang, now)}
                        {schedule.lastRunAt && (
                          <>
                            {" · "}
                            {t("scheduleLast")}
                            {labelColon(lang)}
                            {formatRelativeTime(schedule.lastRunAt, lang, now)}
                          </>
                        )}
                        {lastSession && (
                          <>
                            {" · "}
                            {statusLabel(lang, lastSession.status)}
                          </>
                        )}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="phone-group" aria-label={t("activeMissions")}>
        <h2 className="phone-group-head">
          {t("activeMissions")}
          <span className="phone-group-count">{missions.length}</span>
        </h2>
        {missions.length === 0 ? (
          <p className="phone-empty">{t("phoneNoMissions")}</p>
        ) : (
          <ul className="phone-list">
            {missions.map((mission) => (
              <li key={mission.id} className="phone-row" data-mission={mission.id}>
                {/* A mission opens nowhere: the row is said, never pressed (is-static). */}
                <div className="phone-row-main is-static">
                  <i className={`dot ${MISSION_DOT[mission.status]}`} aria-hidden="true" />
                  <span className="phone-row-text">
                    <span className="phone-row-title">{mission.goal}</span>
                    <span className="phone-row-meta">
                      {t(MISSION_STATE[mission.status])}
                      {mission.summary ? ` · ${mission.summary}` : ""}
                    </span>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};
