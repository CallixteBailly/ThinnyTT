import React, { useEffect, useState } from "react";
import { isReadOnlyAgent, isSubagent, plainExcerpt, type SessionRecord } from "@thinnytt/shared";
import type { UiSession } from "../../api";
import { failureLine } from "../../failureLine";
import { useLang, useT, type TKey } from "../../i18n";
import { AGENT_LABELS, formatRelativeTime, sessionSummaryLine } from "../../projectUtils";
import { SESSIONS_DONE_SHOWN, SESSION_STATES, sessionsByState, type SessionState } from "../../sessionsSection";

/** The name of the group of each state. */
const GROUP: Record<SessionState, TKey> = {
  running: "sessionsGroupRunning",
  waiting: "sessionsGroupWaiting",
  error: "sessionsGroupToResume",
  done: "sessionsGroupDone",
};

/** What a row says of its own state. */
const STATE: Record<SessionState, TKey> = {
  running: "sessionStateRunning",
  waiting: "sessionStateWaiting",
  error: "sessionStateToResume",
  done: "sessionStateDone",
};

/** The mark of each state, as the journal draws it (`ProjectJournal.tsx`). */
const DOT: Record<SessionState, string> = { running: "dot-running", waiting: "dot-waiting", error: "dot-error", done: "dot-completed" };

/** True while the turn of a session runs: the daemon refuses to delete it. */
const atWork = (session: Pick<SessionRecord, "status">): boolean => session.status === "running" || session.status === "waiting_approval";

export interface SessionRowProps {
  state: SessionState;
  session: UiSession;
  nowMs: number;
  /** The owner asked to delete the session: the second click confirms. */
  confirm: boolean;
  /** A write runs on the tab: every button waits. */
  busy: boolean;
  /** The last order of the session is being run again. */
  retrying: boolean;
  onOpen: (sessionId: string) => void;
  onResume: (sessionId: string) => void;
  /** The delete button was clicked: a first click asks, the second deletes. */
  onDelete: (sessionId: string) => void;
  onCancelDelete: () => void;
}

/** One session of the project: its mark, its state in colour, its title, why it stopped, and what can be done of it. */
export const SessionRow: React.FC<SessionRowProps> = ({ state, session, nowMs, confirm, busy, retrying, onOpen, onResume, onDelete, onCancelDelete }) => {
  const t = useT();
  const lang = useLang();
  const agent = AGENT_LABELS[session.agentType];
  // A title and a summary are the words of an agent: drawn plain, without the marks of its Markdown nor its emoji.
  const title = plainExcerpt(session.title) || t("journalSessionKind");
  // A session in error says the cause the daemon read when it read one; a session at work says what it writes.
  const cause = state === "error" ? failureLine(session, lang, nowMs) : null;
  const live = state === "running" ? plainExcerpt(session.progressText ?? "") : "";
  const shown = cause || live || sessionSummaryLine(session, lang);
  const deletable = !atWork(session);

  const meta = [
    // The row of a child says what it is first, in this line alone: no chip posed beside its title.
    ...(isSubagent(session) ? [t("subagentMark")] : []),
    agent,
    formatRelativeTime(session.lastActivityAt ?? session.updatedAt, lang, nowMs),
  ];
  // A session its owner closed is away from the Slime: the row says it, since it is still listed.
  if (session.closedAt !== null) meta.push(t("sessionWasClosed"));
  if (!deletable) meta.push(t("sessionDeleteAfterTurn"));

  return (
    <li className="jrow">
      <div className="jrow-main">
        <div className="jrow-top">
          {/* The dot takes the base class `.dot` with it: the colour rules alone draw no shape. */}
          <i className={`dot ${DOT[state]}`} aria-hidden="true" />
          <span className={`kstate is-${state}`}>{t(STATE[state])}</span>
          <div className="jrow-title" title={title}>
            {title}
          </div>
        </div>
        <div className="jrow-meta">{meta.join(" · ")}</div>
        {shown ? (
          <div className="jrow-detail" title={shown}>
            {shown}
          </div>
        ) : null}
        {/* Told as it comes, so the ask is heard as well as seen. */}
        {confirm ? (
          <div className="jrow-detail" role="status">
            {t("sessionDeleteNote", { agent })}
          </div>
        ) : null}
      </div>
      <div className="jrow-tail">
        {confirm ? (
          <div className="kcard-actions">
            <button type="button" className="mini-btn btn-danger" disabled={busy} onClick={() => onDelete(session.id)}>
              {t("sessionConfirmDelete")}
            </button>
            <button type="button" className="mini-btn" disabled={busy} onClick={onCancelDelete}>
              {t("cancel")}
            </button>
          </div>
        ) : (
          <div className="kcard-actions">
            <button type="button" className="mini-btn" onClick={() => onOpen(session.id)}>
              {t("open")}
            </button>
            {/* A session of an agent ThinnyTT reads alone is not run again from here. */}
            {state === "error" && !isReadOnlyAgent(session.agentType) ? (
              <button type="button" className="mini-btn" disabled={busy || retrying} onClick={() => onResume(session.id)}>
                {retrying ? t("sessionResuming") : t("sessionResume")}
              </button>
            ) : null}
            <button
              type="button"
              className="mini-btn"
              disabled={busy || !deletable}
              aria-label={t("sessionDeleteOf", { title })}
              title={deletable ? undefined : t("sessionDeleteAfterTurn")}
              onClick={() => onDelete(session.id)}
            >
              {t("actionDelete")}
            </button>
          </div>
        )}
      </div>
    </li>
  );
};

export interface SessionsSectionProps {
  /** Every session of the project, as the shell holds them. The archived ones are left out here. */
  sessions: readonly UiSession[];
  /** The setting that shows the subagents in the lists: the switch at the head carries it. */
  showSubagents: boolean;
  /** Changes that setting: the shell saves it and reads the state again, so the lists follow. */
  onShowSubagentsChange: (value: boolean) => void;
  /** The sessions whose last order runs again. */
  retryingSessions: Readonly<Record<string, boolean>>;
  /** A write runs on the tab. */
  busy: boolean;
  /** Why the last write failed, said whole. Null when none did. */
  failure: string | null;
  onOpen: (sessionId: string) => void;
  onResume: (sessionId: string) => void;
  /** Deletes the session, once the owner confirmed. */
  onDelete: (sessionId: string) => void;
}

/**
 * The sessions of a project by state: what runs, what waits for the owner, what stopped and is to
 * resume, what is over. Each state has its colour, at the head and on every row. The switch at the
 * head asks to show the subagents the session of each row launched, as the daemon keeps them.
 */
export const SessionsSection: React.FC<SessionsSectionProps> = ({ sessions, showSubagents, onShowSubagentsChange, retryingSessions, busy, failure, onOpen, onResume, onDelete }) => {
  const t = useT();
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [confirm, setConfirm] = useState<string | null>(null);
  const [allDone, setAllDone] = useState(false);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const byState = sessionsByState(sessions);
  const listed = byState.running.length + byState.waiting.length + byState.error.length + byState.done.length;
  const askDelete = (sessionId: string) => (confirm === sessionId ? onDelete(sessionId) : setConfirm(sessionId));

  const row = (state: SessionState, session: UiSession) => (
    <SessionRow
      key={session.id}
      state={state}
      session={session}
      nowMs={nowMs}
      confirm={confirm === session.id}
      busy={busy}
      retrying={retryingSessions[session.id] === true}
      onOpen={onOpen}
      onResume={onResume}
      onDelete={askDelete}
      onCancelDelete={() => setConfirm(null)}
    />
  );

  return (
    <div className="ksess">
      {/* The switch of the subagents, drawn as the settings draw theirs: flat, at rest, no coloured edge */}
      <div className="ksess-subagents">
        <label htmlFor="ksess-show-subagents">{t("showSubagents")}</label>
        <input
          id="ksess-show-subagents"
          className="switch"
          type="checkbox"
          role="switch"
          checked={showSubagents}
          onChange={(event) => onShowSubagentsChange(event.target.checked)}
        />
      </div>
      <p className="ksess-legend" aria-label={t("sessionsLegendLabel")}>
        {SESSION_STATES.map((state) => (
          <span key={state} className={`kstate is-${state}${byState[state].length === 0 ? " is-zero" : ""}`}>
            <i className={`dot ${DOT[state]}`} aria-hidden="true" />
            {byState[state].length} {t(GROUP[state])}
          </span>
        ))}
      </p>
      {listed === 0 ? (
        <p className="journal-empty">{t("sessionsEmpty")}</p>
      ) : (
        SESSION_STATES.filter((state) => byState[state].length > 0).map((state) => {
          const items = byState[state];
          const shown = state === "done" && !allDone ? items.slice(0, SESSIONS_DONE_SHOWN) : items;
          const more = items.length - shown.length;
          return (
            <section key={state} className="journal-section" aria-labelledby={`ksess-${state}`}>
              <h2 id={`ksess-${state}`} className="journal-head">
                <i className={`dot ${DOT[state]}`} aria-hidden="true" />
                {t(GROUP[state])}
                <span className={`journal-count is-${state}`}>{items.length}</span>
              </h2>
              <ul className="journal-list">{shown.map((session) => row(state, session))}</ul>
              {state === "done" && (more > 0 || allDone) ? (
                <button type="button" className="mini-btn" onClick={() => setAllDone((value) => !value)}>
                  {more === 0 ? t("sessionsFewer") : more === 1 ? t("sessionsMoreOne") : t("sessionsMoreMany", { n: more })}
                </button>
              ) : null}
            </section>
          );
        })
      )}
      {failure ? <p className="journal-empty t-error">{failure}</p> : null}
    </div>
  );
};
