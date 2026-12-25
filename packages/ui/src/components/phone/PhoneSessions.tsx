import React, { useEffect, useMemo, useState } from "react";
import { plainExcerpt, type ApprovalRequest } from "@thinnytt/shared";
import type { UiSession } from "../../api";
import { AGENT_LABELS, useLang, useT, type TKey } from "../../i18n";
import { SESSION_STATES, sessionsByState, type SessionState } from "../../sessionsSection";
import { elapsedText } from "../../simpleBoard";

/**
 * The tab Sessions of the console of a phone: the sessions in their four states, in the order the
 * console reads them, one inset card per state, its rows parted by a hairline. A row says the
 * state, the title, the agent and how long the state has lasted; a session that waits for the
 * owner holds its two controls under its title. A group shows eight rows, and the rest unfold
 * behind one control.
 */

/** The rows a group shows before the control unfolds the rest. */
const ROWS_SHOWN = 8;

/** The name of the group of each state, as the journal of a project names them. */
const GROUP: Record<SessionState, TKey> = {
  running: "sessionsGroupRunning",
  waiting: "sessionsGroupWaiting",
  error: "sessionsGroupToResume",
  done: "sessionsGroupDone",
};

/** The mark of each state, the dots the console already draws. */
const DOT: Record<SessionState, string> = {
  running: "dot-running",
  waiting: "dot-waiting",
  error: "dot-error",
  done: "dot-completed",
};

export interface PhoneSessionsProps {
  /** The sessions listed for the lists of the console: the archive keeps its own, apart. */
  sessions: readonly UiSession[];
  /** The approvals of the console: the rows that wait for the owner read theirs here. */
  approvals: readonly ApprovalRequest[];
  /** The instant the elapsed times are read at; the panel keeps its own clock when none is given. */
  nowMs?: number;
  onOpenSession: (sessionId: string) => void;
  onResolveApproval: (approvalId: string, decision: "allow" | "deny") => void | Promise<void>;
}

export const PhoneSessions: React.FC<PhoneSessionsProps> = ({
  sessions,
  approvals,
  nowMs,
  onOpenSession,
  onResolveApproval,
}) => {
  const t = useT();
  const lang = useLang();
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  // The elapsed times live: the panel reads the clock again every half minute, unless the caller
  // holds the instant (the tests do).
  const [tick, setTick] = useState<number>(() => Date.now());
  const now = nowMs ?? tick;
  useEffect(() => {
    if (nowMs !== undefined) return;
    const timer = window.setInterval(() => setTick(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [nowMs]);

  const byState = useMemo(() => sessionsByState(sessions), [sessions]);
  const pending = useMemo(() => approvals.filter((item) => item.status === "pending"), [approvals]);
  const pendingOf = (sessionId: string): ApprovalRequest[] =>
    pending.filter((item) => item.sessionId === sessionId);

  const toggle = (state: SessionState) => {
    setUnfolded((current) => {
      const next = new Set(current);
      if (next.has(state)) next.delete(state);
      else next.add(state);
      return next;
    });
  };

  if (sessions.length === 0) {
    return <p className="phone-empty">{t("noOpenSessions")}</p>;
  }

  return (
    <div className="phone-sections">
      {SESSION_STATES.map((state) => {
        const items = byState[state];
        if (items.length === 0) return null;
        const open = unfolded.has(state);
        const shown = open ? items : items.slice(0, ROWS_SHOWN);
        return (
          <section key={state} className="phone-group" aria-labelledby={`phone-group-${state}`}>
            <h2 id={`phone-group-${state}`} className="phone-group-head">
              <i className={`dot ${DOT[state]}`} aria-hidden="true" />
              {t(GROUP[state])}
              <span className="phone-group-count">{items.length}</span>
            </h2>
            <ul className="phone-list">
              {shown.map((session) => {
                const waiting = pendingOf(session.id);
                const title = plainExcerpt(session.title) || session.projectName;
                return (
                  <li key={session.id} className="phone-row">
                    <button
                      type="button"
                      className="phone-row-main"
                      title={title}
                      onClick={() => onOpenSession(session.id)}
                    >
                      <i className={`dot ${DOT[state]}`} aria-hidden="true" />
                      <span className="phone-row-text">
                        {/* The state first, for a reader who walks the buttons: the row says its
                            group by its word, not by its dot alone. */}
                        <span className="vh">{t(GROUP[state])}</span>
                        {/* The title and the line under it are the words of an agent: drawn plain. */}
                        <span className="phone-row-title">{title}</span>
                        <span className="phone-row-meta">
                          {AGENT_LABELS[session.agentType]} · {elapsedText(session, now, lang, t)}
                        </span>
                      </span>
                    </button>
                    {waiting.length > 0 && (
                      <div className="phone-row-actions">
                        {waiting.map((approval) => {
                          const descriptionId = `phone-approval-${approval.id}`;
                          return (
                            <div key={approval.id} className="phone-approval">
                              <span id={descriptionId} className="phone-approval-desc">
                                {approval.description || approval.toolName}
                              </span>
                              {/* The two controls are bound to their approval: the group names the
                                  tool and the session, the buttons point at their description. The
                                  pair is the one the cards of the console draw: Refuser, then
                                  Autoriser in the fill that goes. */}
                              <span
                                className="phone-approval-btns"
                                role="group"
                                aria-label={`${approval.toolName} · ${title}`}
                              >
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  aria-describedby={descriptionId}
                                  onClick={() => void onResolveApproval(approval.id, "deny")}
                                >
                                  {t("deny")}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-go btn-sm"
                                  aria-describedby={descriptionId}
                                  onClick={() => void onResolveApproval(approval.id, "allow")}
                                >
                                  {t("allow")}
                                </button>
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            {items.length > ROWS_SHOWN && (
              <button
                type="button"
                className="mini-btn phone-see-all"
                aria-expanded={open}
                onClick={() => toggle(state)}
              >
                {open ? t("sessionsFewer") : t("phoneSeeAll")}
              </button>
            )}
          </section>
        );
      })}
    </div>
  );
};
