import React, { useEffect, useState } from "react";
import { plainExcerpt, type JournalEntry, type JournalKind, type JournalSection, type JournalState, type ProjectJournal as ProjectJournalData } from "@thinnytt/shared";
import { labelColon, useLang, useT, type TKey, type UiLang } from "../i18n";
import { AGENT_LABELS, agentLine, formatRelativeTime } from "../projectUtils";

/** The journal of a project: three plain lists, one line for each thing done, running or waiting. */
export interface ProjectJournalProps {
  journal: ProjectJournalData;
  onSelectSession: (sessionId: string) => void;
  /** Shows every session of the project: the journal keeps the last lines of what is done only. */
  onShowAllSessions?: () => void;
  /** Opens the tab of the actions. With the counts, the journal says them at its head. */
  onOpenActions?: () => void;
}

type Translate = ReturnType<typeof useT>;

const SECTIONS: ReadonlyArray<{ key: JournalSection; label: TKey }> = [
  { key: "running", label: "journalRunning" },
  { key: "waiting", label: "journalWaiting" },
  { key: "done", label: "journalDone" },
];

/** The mark of each state, among those the console already draws. */
const DOT: Record<JournalState, string> = {
  running: "dot-running",
  waiting: "dot-waiting",
  failed: "dot-error",
  missed: "dot-idle",
  skipped: "dot-idle",
  paused: "dot-idle",
  next: "dot-idle",
  done: "dot-completed",
};

/** What a waiting thing waits for. What runs is said by its section, and so is what is done. */
const STATE: Partial<Record<JournalState, TKey>> = {
  waiting: "journalStateWaiting",
  failed: "journalStateFailed",
  missed: "journalStateMissed",
  skipped: "journalStateSkipped",
  paused: "journalStatePaused",
  next: "journalStateNext",
};

/** The word of a failure wears the colour of its red dot, as the sessions do. The other dots (a faint ring, an idle mark) keep the muted ink of their line, and a dot with no word (what runs, what is done) is said by its section. */
const TONE: Partial<Record<JournalState, string>> = { failed: "t-error" };

const KIND: Record<JournalKind, TKey> = {
  session: "journalSessionKind",
  schedule: "journalScheduleKind",
  mission: "journalMissionKind",
  git: "journalCommitKind",
};

/** A date to come, said whole: a relative time would call it now. */
function when(iso: string, lang: UiLang): string {
  return new Date(iso).toLocaleString(lang === "fr" ? "fr-FR" : "en-US", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * The title of a line. Git says its own: the working tree and its counts, or the commits to push.
 * `colon` is the colon of the page, with its spaces: " : " in French, ": " in English.
 */
export function journalTitle(entry: JournalEntry, t: Translate, colon = ""): string {
  const git = entry.git;
  if (git?.type === "changes") return t("journalGitChanges");
  if (git?.type === "ahead") return t("journalGitAhead", { colon, n: git.count });
  // The title is the words of an agent or of its owner, drawn plain: no mark of Markdown, no emoji.
  return plainExcerpt(entry.title) || t(KIND[entry.kind]);
}

/** What a line says under its title: the answer, the error, the author, or the files git counts. */
export function journalDetail(entry: JournalEntry, t: Translate, colon = "", lang?: UiLang): string | null {
  const git = entry.git;
  if (git?.type === "changes") {
    // The counts sit behind their labels, so no word has to agree with a number.
    const changed = t("journalGitChanged", {
      colon,
      modified: git.modified,
      added: git.added,
      deleted: git.deleted,
    });
    return git.branch ? `${changed} ${t("journalGitBranch", { branch: git.branch })}` : changed;
  }
  return entry.detail ? agentLine(entry.detail, lang) : null;
}

const JournalRow: React.FC<{
  entry: JournalEntry;
  nowMs: number;
  onSelectSession: (sessionId: string) => void;
}> = ({ entry, nowMs, onSelectSession }) => {
  const t = useT();
  const lang = useLang();
  // The colon of the page, spaces included: it stands between two words.
  const colon = labelColon(lang);
  const title = journalTitle(entry, t, colon);
  const detail = journalDetail(entry, t, colon, lang);
  const notes = entry.notes ?? [];

  const meta: string[] = [];
  if (entry.kind === "session" && entry.agentType) {
    meta.push(`${t(KIND.session)} ${AGENT_LABELS[entry.agentType]}`);
  } else {
    // Git says what it is: a commit, or the state of the folder.
    meta.push(entry.git && entry.git.type !== "commit" ? t("journalGitKind") : t(KIND[entry.kind]));
  }
  if (entry.state === "next" && entry.nextAt) {
    meta.push(t("journalNextRun", { colon, time: when(entry.nextAt, lang) }));
  }
  const stateWord = STATE[entry.state] ? t(STATE[entry.state]!) : null;

  return (
    <li className="jrow">
      <div className="jrow-main">
        <div className="jrow-top">
          <i className={`dot ${DOT[entry.state]}`} aria-hidden="true" />
          <div className="jrow-title" title={title}>
            {title}
          </div>
        </div>
        <div className="jrow-meta">
          {stateWord ? (
            <>
              {TONE[entry.state] ? <span className={TONE[entry.state]}>{stateWord}</span> : stateWord}
              {meta.length > 0 ? " · " : ""}
            </>
          ) : null}
          {meta.join(" · ")}
        </div>
        {detail && (
          <div className="jrow-detail" title={detail}>
            {detail}
          </div>
        )}
        {notes.length > 0 && (
          <ul className="jrow-notes">
            {notes.map((note, index) => (
              <li key={`${entry.id}-${index}`}>{plainExcerpt(note)}</li>
            ))}
          </ul>
        )}
      </div>
      <div className="jrow-tail">
        {entry.at && (
          <span className="jrow-time" title={new Date(entry.at).toLocaleString(lang)}>
            {formatRelativeTime(entry.at, lang, nowMs)}
          </span>
        )}
        {entry.sessionId && (
          <button
            type="button"
            className="mini-btn"
            onClick={() => {
              onSelectSession(entry.sessionId!);
            }}
          >
            {t("open")}
          </button>
        )}
      </div>
    </li>
  );
};

export const ProjectJournal: React.FC<ProjectJournalProps> = ({ journal, onSelectSession, onShowAllSessions, onOpenActions }) => {
  const t = useT();
  const lang = useLang();
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const colon = labelColon(lang);
  const empty = journal.running.length + journal.waiting.length + journal.done.length === 0;
  // The line tells the open actions alone: a project with none keeps its head clean, and an
  // empty board is reached by its tab.
  const openActions = journal.actions ? journal.actions.todo + journal.actions.doing + journal.actions.review : 0;

  return (
    <div className="journal">
      {journal.actions && onOpenActions && openActions > 0 ? (
        <p className="journal-actions">
          {t("journalActionsLine", { ...journal.actions })}
          <button type="button" className="mini-btn" onClick={onOpenActions}>
            {t("journalActionsOpen")}
          </button>
        </p>
      ) : null}
      {empty ? (
        <p className="journal-empty">{t("journalEmptyProject")}</p>
      ) : (
        SECTIONS.map((section) => {
          const entries = journal[section.key];
          return (
            <section key={section.key} className="journal-section" aria-labelledby={`journal-${section.key}`}>
              <h2 id={`journal-${section.key}`} className="journal-head">
                {t(section.label)}
                <span className="journal-count">{entries.length}</span>
              </h2>
              {entries.length === 0 ? (
                <p className="journal-empty">{t("journalEmpty")}</p>
              ) : (
                <ul className="journal-list">
                  {entries.map((entry) => (
                    <JournalRow key={entry.id} entry={entry} nowMs={nowMs} onSelectSession={onSelectSession} />
                  ))}
                </ul>
              )}
            </section>
          );
        })
      )}
      {(journal.moreDone > 0 || journal.memoryNotes > 0 || onShowAllSessions) && (
        <footer className="journal-foot">
          {journal.moreDone > 0 && <span>{t("journalMoreDone", { n: journal.moreDone })}</span>}
          {journal.memoryNotes > 0 && (
            <span>{journal.memoryNotes === 1 ? t("journalMemoryNotesOne", { colon }) : t("journalMemoryNotesMany", { colon, n: journal.memoryNotes })}</span>
          )}
          {onShowAllSessions && (
            <button type="button" className="mini-btn" onClick={onShowAllSessions}>
              {t("projectSessionsTableTab")}
            </button>
          )}
        </footer>
      )}
    </div>
  );
};
