import React, { useRef, useState } from "react";
import type { ApprovalRequest, AssistantMission, SessionStatus } from "@thinnytt/shared";
import type { UiSession } from "../api";
import { AGENT_LABELS, type UiLang } from "../i18n";
import { ntr } from "../nodStrings";
import { useDotPulse } from "../elementMotion";
import { formatRelativeTime, statusLabel } from "../projectUtils";
import { IconArrowRight, IconChevron, IconStop } from "./Icons";

export interface TaskStackProps {
  lang: UiLang;
  sessions: readonly UiSession[];
  approvals: readonly ApprovalRequest[];
  missions: readonly AssistantMission[];
  onOpenSession: (sessionId: string) => void;
  onCancelSession: (sessionId: string) => void | Promise<void>;
  onStopMission: (missionId: string) => void | Promise<void>;
  onViewAllTasks: () => void;
}

/**
 * Docked stacked tasks bar & popover card above the composer (inspired by Nod's TaskLine & TaskStackCard).
 */
export const TaskStack: React.FC<TaskStackProps> = ({
  lang,
  sessions,
  approvals,
  missions,
  onOpenSession,
  onCancelSession,
  onStopMission,
  onViewAllTasks,
}) => {
  const [open, setOpen] = useState(false);

  const running = sessions.filter((s) => s.status === "running");
  const waiting = sessions.filter((s) => s.status === "waiting_approval");
  const pendingApprovals = approvals.filter((a) => a.status === "pending");
  const activeMissions = missions.filter(
    (m) => m.status === "running" || m.status === "planning" || m.status === "waiting_human",
  );
  const recentDone = sessions
    .filter((s) => s.status === "completed" || s.status === "error")
    .slice(0, 3);

  const activeCount = running.length + activeMissions.length;
  const waitingCount = Math.max(waiting.length, pendingApprovals.length);
  const rootRef = useRef<HTMLDivElement | null>(null);
  // The dot of the bar, and the dot of a row of the popover, announce their change of state.
  useDotPulse(rootRef);

  if (activeCount === 0 && waitingCount === 0) return null;

  const summaryParts: string[] = [];
  if (activeCount > 0) {
    summaryParts.push(
      activeCount === 1
        ? ntr(lang, "taskStackRunningOne")
        : ntr(lang, "taskStackRunningMany", { n: activeCount }),
    );
  }
  if (waitingCount > 0) {
    summaryParts.push(
      waitingCount === 1
        ? ntr(lang, "taskStackWaitingOne")
        : ntr(lang, "taskStackWaitingMany", { n: waitingCount }),
    );
  }

  return (
    <div className="nod-task-stack" ref={rootRef}>
      {open && (
        <div className="nod-task-popover" role="region" aria-label={ntr(lang, "taskStackTitle")}>
          <div className="nod-task-popover-head">
            <b>{ntr(lang, "taskStackTitle")}</b>
            <button
              type="button"
              className="mini-btn"
              onClick={() => {
                setOpen(false);
                onViewAllTasks();
              }}
            >
              {ntr(lang, "taskStackViewAll")}
            </button>
          </div>

          <ul className="nod-task-list">
            {/* What waits for the owner comes first: a session stopped on an agreement, then an
                agreement whose session the list no longer carries; then what runs. */}
            {waiting.map((session) => (
              <li key={session.id} className="nod-task-item" data-session-id={session.id}>
                <i className="dot dot-waiting" aria-hidden="true" />
                <div className="nod-task-item-body">
                  <span className="nod-task-item-title" title={session.title || session.projectName}>
                    {session.title || session.projectName}
                  </span>
                  <span className="nod-task-item-meta">
                    {AGENT_LABELS[session.agentType]} · {ntr(lang, "approvalCardTitle")}
                  </span>
                </div>
                <div className="nod-task-item-actions">
                  <button
                    type="button"
                    className="mini-btn"
                    onClick={() => {
                      setOpen(false);
                      onOpenSession(session.id);
                    }}
                  >
                    {ntr(lang, "taskStackOpen")}
                  </button>
                </div>
              </li>
            ))}

            {pendingApprovals
              .filter((approval) => !waiting.some((session) => session.id === approval.sessionId))
              .map((approval) => (
                <li key={approval.id} className="nod-task-item" data-sid={`approval:${approval.id}`}>
                  <i className="dot dot-waiting" aria-hidden="true" />
                  <div className="nod-task-item-body">
                    <span className="nod-task-item-title" title={approval.description || approval.toolName}>
                      {approval.description || approval.toolName}
                    </span>
                    <span className="nod-task-item-meta">
                      {AGENT_LABELS[approval.agentType]} · {ntr(lang, "approvalCardTitle")}
                    </span>
                  </div>
                  <div className="nod-task-item-actions">
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => {
                        setOpen(false);
                        onOpenSession(approval.sessionId);
                      }}
                    >
                      {ntr(lang, "taskStackOpen")}
                    </button>
                  </div>
                </li>
              ))}

            {running.map((session) => (
              <li key={session.id} className="nod-task-item" data-session-id={session.id}>
                <i className="dot dot-running" aria-hidden="true" />
                <div className="nod-task-item-body">
                  <span className="nod-task-item-title" title={session.title || session.projectName}>
                    {session.title || session.projectName}
                  </span>
                  <span className="nod-task-item-meta">
                    {AGENT_LABELS[session.agentType]} ·{" "}
                    {session.progressText?.trim() || formatRelativeTime(session.updatedAt, lang)}
                  </span>
                </div>
                <div className="nod-task-item-actions">
                  <button
                    type="button"
                    className="mini-btn"
                    onClick={() => {
                      setOpen(false);
                      onOpenSession(session.id);
                    }}
                  >
                    {ntr(lang, "taskStackOpen")}
                  </button>
                  <button
                    type="button"
                    className="mini-btn btn-danger"
                    title={ntr(lang, "taskStackStop")}
                    aria-label={ntr(lang, "taskStackStop")}
                    onClick={() => void onCancelSession(session.id)}
                  >
                    <IconStop size={14} />
                  </button>
                </div>
              </li>
            ))}

            {activeMissions.map((mission) => (
              <li key={mission.id} className="nod-task-item" data-sid={`mission:${mission.id}`}>
                <i
                  className={`dot ${mission.status === "waiting_human" ? "dot-waiting" : "dot-running"}`}
                  aria-hidden="true"
                />
                <div className="nod-task-item-body">
                  <span className="nod-task-item-title" title={mission.goal}>{mission.goal}</span>
                  <span className="nod-task-item-meta">{mission.summary}</span>
                </div>
                <div className="nod-task-item-actions">
                  <button
                    type="button"
                    className="mini-btn btn-danger"
                    title={ntr(lang, "taskStackStop")}
                    aria-label={ntr(lang, "taskStackStop")}
                    onClick={() => void onStopMission(mission.id)}
                  >
                    <IconStop size={14} />
                  </button>
                </div>
              </li>
            ))}
          </ul>

          {recentDone.length > 0 && (
            <>
              <div className="nod-task-popover-sub">{ntr(lang, "taskStackRecent")}</div>
              <ul className="nod-task-list">
                {recentDone.map((session) => (
                  <li key={session.id} className="nod-task-item">
                    <i
                      className={`dot ${session.status === "error" ? "dot-error" : "dot-completed"}`}
                      aria-hidden="true"
                    />
                    <div className="nod-task-item-body">
                      <span className="nod-task-item-title" title={session.title || session.projectName}>
                        {session.title || session.projectName}
                      </span>
                      <span className="nod-task-item-meta">
                        {formatRelativeTime(session.lastActivityAt ?? session.updatedAt, lang)}
                        {" · "}
                        <span className={session.status === "error" ? "t-error" : "t-completed"}>
                          {statusLabel(lang, session.status)}
                        </span>
                      </span>
                    </div>
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => {
                        setOpen(false);
                        onOpenSession(session.id);
                      }}
                    >
                      {ntr(lang, "taskStackOpen")}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      <button
        type="button"
        className="nod-task-bar"
        data-sid="stack"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <i
          className={`dot ${waitingCount > 0 ? "dot-waiting" : "dot-running"}`}
          aria-hidden="true"
        />
        <span className="nod-task-bar-text">{summaryParts.join(" · ")}</span>
        <IconChevron size={12} open={open} />
      </button>
    </div>
  );
};

export type TaskChipState = "ok" | "error" | "running" | "waiting" | "idle";

export interface TaskChipProps {
  label: string;
  /** Whether the call went through, for a caller that knows no more. */
  ok?: boolean;
  /** What the dot tells: the state of the session the action opened, when it is known. */
  state?: TaskChipState;
  onClick: () => void;
}

const CHIP_DOT: Record<TaskChipState, string> = {
  ok: "dot-completed",
  error: "dot-error",
  running: "dot-running",
  waiting: "dot-waiting",
  idle: "dot-idle",
};

/** The dot of a chip that opens a session: the state of that session, as the lists draw it. */
export function taskChipState(status: SessionStatus): TaskChipState {
  if (status === "running") return "running";
  if (status === "waiting_approval") return "waiting";
  if (status === "completed") return "ok";
  if (status === "error") return "error";
  return "idle";
}

/**
 * Inline chip of a task the reply opened (inspired by Nod's TaskChip). Its dot tells the state of
 * that task today: a session that waits for an agreement wears the waiting dot, not the green of
 * a call that went through.
 */
export const TaskChip: React.FC<TaskChipProps> = ({ label, ok = true, state, onClick }) => (
  <button type="button" className="nod-task-chip" onClick={onClick}>
    <i className={`dot ${CHIP_DOT[state ?? (ok ? "ok" : "error")]}`} aria-hidden="true" />
    <span>{label}</span>
    <IconArrowRight size={12} />
  </button>
);
