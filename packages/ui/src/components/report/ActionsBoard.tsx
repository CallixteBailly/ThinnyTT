import React, { useEffect, useState } from "react";
import { ACTION_STATUSES, isReadOnlyAgent, plainExcerpt, type ActionStatus, type ProjectAction, type ProjectActionsView, type SessionRecord, type WorkStage } from "@thinnytt/shared";
import type { UiSession } from "../../api";
import { failureLine } from "../../failureLine";
import { labelColon, useLang, useT, type TKey } from "../../i18n";
import { AGENT_LABELS, formatRelativeTime, sessionSummaryLine } from "../../projectUtils";
import { DRAG_TYPE, columnOf, readDraggedAction } from "../../actionsBoard";
import { BOARD_RESTING_SHOWN, sessionsOnBoard, sessionState, type SessionState } from "../../sessionsSection";
import { IconCheck, IconChevron } from "../Icons";
import { ConsoleSelect, type ConsoleSelectOption } from "../ConsoleSelect";

/** A drop: the column a card lands in, and the card it lands before (`null`: the end). The daemon places it. */
export interface DropTarget {
  status: ActionStatus;
  position: number | null;
}

const COLUMN_KEYS = {
  todo: "actionsColumnTodo",
  doing: "actionsColumnDoing",
  review: "actionsColumnReview",
  done: "actionsColumnDone",
} as const;
/** What an empty column says: one line by column, so an empty board still tells what goes where. */
const EMPTY_KEYS = {
  todo: "actionsEmptyTodo",
  doing: "actionsEmptyDoing",
  review: "actionsEmptyReview",
  done: "actionsEmptyDone",
} as const;
const STAGE_KEYS = {
  plan: "stagePlan",
  implementation: "stageImplementation",
  tests: "stageTests",
  review: "stageReview",
  docs: "stageDocs",
} as const;
/** The mark of a session at rest, as the journal draws it (`ProjectJournal.tsx`); any other state wears `dot-idle`. */
const RESTING_DOT: Record<string, string> = { completed: "dot-completed" };
const restingDotOf = (status: string): string => RESTING_DOT[status] ?? "dot-idle";
/** The mark and the word of a state, as the section Sessions says them. */
const DOT: Record<SessionState, string> = { running: "dot-running", waiting: "dot-waiting", error: "dot-error", done: "dot-completed" };
const STATE: Record<SessionState, TKey> = {
  running: "sessionStateRunning",
  waiting: "sessionStateWaiting",
  error: "sessionStateToResume",
  done: "sessionStateDone",
};
/** True while the turn of a session runs: the daemon refuses to delete it, and closing it would cut it. */
const atWork = (session: Pick<SessionRecord, "status">): boolean => session.status === "running" || session.status === "waiting_approval";

/**
 * The details of a card on two lines, never cut inside a word. WebKit breaks a line after the
 * apostrophe of a French elision (l'onglet) when the line is full, so the clamp would end on "l…":
 * a word joiner closes the elision, and the cut falls between two words.
 */
export const cardDetails = (details: string): string => details.replace(/'/g, "'\u2060");

export interface ActionEditorProps {
  action: Pick<ProjectAction, "title" | "details" | "stage" | "branch">;
  busy: boolean;
  onSave: (patch: { title: string; details: string; stage: WorkStage | null; branch: string | null }) => void;
  onCancel: () => void;
}

/** What an action is: its title, its details, its stage, its branch. */
export const ActionEditor: React.FC<ActionEditorProps> = ({ action, busy, onSave, onCancel }) => {
  const t = useT();
  const [title, setTitle] = useState(action.title);
  const [details, setDetails] = useState(action.details);
  const [stage, setStage] = useState<string>(action.stage ?? "");
  const [branch, setBranch] = useState<string>(action.branch ?? "");
  const stages: ConsoleSelectOption[] = [
    { value: "", label: t("actionNoStage") },
    ...(Object.keys(STAGE_KEYS) as WorkStage[]).map((id) => ({ value: id, label: t(STAGE_KEYS[id]) })),
  ];
  return (
    <form
      className="kedit"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && title.trim()) onSave({ title: title.trim(), details, stage: stage ? (stage as WorkStage) : null, branch: branch.trim() || null });
      }}
    >
      <label className="brs-field is-wide">
        <span>{t("actionTitleLabel")}</span>
        <input className="field" value={title} disabled={busy} onChange={(event) => setTitle(event.target.value)} />
      </label>
      <label className="brs-field is-wide">
        <span>{t("actionDetailsLabel")}</span>
        <textarea className="field" value={details} disabled={busy} rows={3} onChange={(event) => setDetails(event.target.value)} />
      </label>
      <label className="brs-field">
        <span>{t("actionStageLabel")}</span>
        <ConsoleSelect value={stage} options={stages} disabled={busy} ariaLabel={t("actionStageLabel")} onChange={setStage} />
      </label>
      <label className="brs-field">
        <span>{t("actionBranchLabel")}</span>
        <input className="field" value={branch} disabled={busy} onChange={(event) => setBranch(event.target.value)} />
      </label>
      <div className="kcard-actions">
        <button type="submit" className="btn btn-sm btn-go" disabled={busy || !title.trim()}>
          {t("actionSave")}
        </button>
        <button type="button" className="mini-btn" disabled={busy} onClick={onCancel}>
          {t("actionCancel")}
        </button>
      </div>
    </form>
  );
};

export interface ActionsBoardProps {
  view: ProjectActionsView;
  /** True draws the list instead of the board. */
  list: boolean;
  /** A write runs somewhere on the tab: every button of the board waits. */
  busyId: string | null;
  onDrop: (actionId: string, target: DropTarget) => void;
  onLaunch: (action: ProjectAction) => void;
  onOpen: (sessionId: string) => void;
  onEdit: (action: ProjectAction) => void;
  onDelete: (action: ProjectAction) => void;
  /** The sessions of the project, as the shell holds them: those at work stand in En cours, those at rest in En revue. Absent: the board draws its cards of actions alone. */
  sessions?: readonly UiSession[];
  /** The sessions whose last order runs again. */
  retryingSessions?: Readonly<Record<string, boolean>>;
  /** Runs the last order of a session to resume again. */
  onResumeSession?: (sessionId: string) => void;
  /** Closes a session at rest: it leaves the board, and can be opened again. */
  onCloseSession?: (sessionId: string) => void;
  /** Deletes a session of ThinnyTT. The agent that ran it is not touched. */
  onDeleteSession?: (sessionId: string) => void;
  /** Opens the list of the sessions of the project, where a full column shows them all. */
  onShowSessions?: () => void;
}

/**
 * The actions of a project on a board, with the sessions it did not plan: four columns of cards.
 * A session that runs, waits or stopped stands in En cours with its state in colour, whether or
 * not an action carries it; one at rest that stayed open stands in En revue until it is closed.
 * Or the actions alone in one table.
 */
export const ActionsBoard: React.FC<ActionsBoardProps> = ({
  view,
  list,
  busyId,
  onDrop,
  onLaunch,
  onOpen,
  onEdit,
  onDelete,
  sessions = [],
  retryingSessions = {},
  onResumeSession,
  onCloseSession,
  onDeleteSession,
  onShowSessions,
}) => {
  const t = useT();
  const lang = useLang();
  // The word of a time goes stale while nothing happens: the board reads the clock again as the section Sessions does.
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<ActionStatus | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  // A session comes from the shell first (it follows each event), else from the last read of the board.
  const sessionOf = new Map([...view.sessions, ...sessions].map((session) => [session.id, session]));
  const idle = busyId === null;
  const board = sessionsOnBoard(sessions, new Set(view.actions.flatMap((action) => (action.sessionId ? [action.sessionId] : []))));

  const stateChip = (state: SessionState) => (
    <>
      {/* The dot takes the base class `.dot` with it: the colour rules alone draw no shape. */}
      <span className={`kstate is-${state}`}>
        <i className={`dot ${DOT[state]}`} aria-hidden="true" />
        {t(STATE[state])}
      </span>
    </>
  );

  const moveMenu = (action: ProjectAction) => (
    <details className="kmenu">
      <summary>
        <IconChevron size={14} className="ptab-chevron" />
        {t("actionMore")}
      </summary>
      <div className="kmenu-panel">
        {ACTION_STATUSES.filter((status) => status !== action.status).map((status) => (
          <button key={status} type="button" className="mini-btn" disabled={!idle} onClick={() => onDrop(action.id, { status, position: null })}>
            {t("actionMoveTo")}
            {labelColon(lang)}
            {t(COLUMN_KEYS[status])}
          </button>
        ))}
        {action.status === "review" ? (
          <button type="button" className="mini-btn" disabled={!idle} onClick={() => onDrop(action.id, { status: "done", position: null })}>
            {t("actionMarkDone")}
          </button>
        ) : null}
        <button
          type="button"
          className={`mini-btn${confirm === action.id ? " btn-danger" : ""}`}
          disabled={!idle}
          onClick={() => (confirm === action.id ? onDelete(action) : setConfirm(action.id))}
        >
          {confirm === action.id ? t("actionConfirmDelete") : t("actionDelete")}
        </button>
      </div>
    </details>
  );

  const buttons = (action: ProjectAction) => (
    <div className="kcard-actions">
      <button type="button" className="mini-btn" disabled={!idle} onClick={() => onLaunch(action)}>
        {t("actionLaunch")}
      </button>
      {action.sessionId ? (
        <button type="button" className="mini-btn" disabled={!idle} onClick={() => onOpen(action.sessionId!)}>
          {t("actionOpen")}
        </button>
      ) : null}
      <button type="button" className="mini-btn" disabled={!idle} onClick={() => onEdit(action)}>
        {t("actionEdit")}
      </button>
      {moveMenu(action)}
    </div>
  );

  const meta = (action: ProjectAction) => {
    const session = action.sessionId ? sessionOf.get(action.sessionId) : undefined;
    const state = session ? sessionState(session) : null;
    return (
      <div className="kcard-meta">
        {action.stage ? <span className="kchip">{t(STAGE_KEYS[action.stage])}</span> : null}
        {action.branch ? <span className="kchip">{action.branch}</span> : null}
        {session ? (
          <>
            {/* At work or to resume, the card says it in colour, as a session of the board does; at rest it keeps its dot. */}
            {state === "running" || state === "waiting" || state === "error" ? (
              stateChip(state)
            ) : (
              <span className={`dot ${restingDotOf(session.status)}`} aria-hidden="true" />
            )}
            <span>{formatRelativeTime(session.lastActivityAt, lang, nowMs)}</span>
          </>
        ) : null}
      </div>
    );
  };

  /** A session of the project on the board: its state in colour, its title, what it says, and what can be done of it. It is not dragged: it stands where its state puts it. */
  const sessionCard = (session: UiSession) => {
    const state = sessionState(session);
    // The title is the words of an agent, drawn plain: no mark of Markdown, no emoji.
    const title = plainExcerpt(session.title) || t("journalSessionKind");
    // A session to resume says why it stopped, one at work says what it writes, one at rest its last summary.
    const cause = state === "error" ? failureLine(session, lang, nowMs) : null;
    const live = state === "running" ? plainExcerpt(session.progressText ?? "") : "";
    const shown = cause || live || sessionSummaryLine(session, lang);
    const retrying = retryingSessions[session.id] === true;
    const deletable = !atWork(session);
    return (
      <li className="kcard kcard-session">
        {/* The title is the first words of an order and takes the whole width: the chip would fold it in a narrow column. */}
        <div className="kcard-title">
          <span className="kcard-name" title={title}>
            {title}
          </span>
        </div>
        {shown ? (
          <div className="kcard-details">{shown}</div>
        ) : null}
        <div className="kcard-meta">
          {stateChip(state)}
          <span>{AGENT_LABELS[session.agentType]}</span>
          <span>{formatRelativeTime(session.lastActivityAt ?? session.updatedAt, lang, nowMs)}</span>
        </div>
        <div className="kcard-actions">
          <button type="button" className="mini-btn" disabled={!idle} onClick={() => onOpen(session.id)}>
            {t("open")}
          </button>
          {state === "error" && !isReadOnlyAgent(session.agentType) ? (
            <button type="button" className="mini-btn" disabled={!idle || retrying} onClick={() => onResumeSession?.(session.id)}>
              {retrying ? t("sessionResuming") : t("sessionResume")}
            </button>
          ) : null}
          {state === "done" ? (
            <button type="button" className="mini-btn" disabled={!idle} onClick={() => onCloseSession?.(session.id)}>
              {t("close")}
            </button>
          ) : null}
          <button
            type="button"
            className={`mini-btn${confirm === session.id ? " btn-danger" : ""}`}
            disabled={!idle || !deletable}
            aria-label={t("sessionDeleteOf", { title })}
            title={deletable ? undefined : t("sessionDeleteAfterTurn")}
            onClick={() => (confirm === session.id ? onDeleteSession?.(session.id) : setConfirm(session.id))}
          >
            {confirm === session.id ? t("sessionConfirmDelete") : t("actionDelete")}
          </button>
        </div>
      </li>
    );
  };

  if (list) {
    return (
      <table className="table">
        <thead>
          <tr>
            <th>{t("actionsColumnLabel")}</th>
            <th>{t("actionTitleLabel")}</th>
            <th>{t("actionStageLabel")}</th>
            <th>{t("actionBranchLabel")}</th>
            <th>{t("actionsHead")}</th>
          </tr>
        </thead>
        <tbody>
          {view.actions.length === 0 ? (
            <tr>
              <td className="kcol-empty" colSpan={5}>
                {t("actionsEmptyTodo")}
              </td>
            </tr>
          ) : null}
          {view.actions.map((action) => (
            <tr key={action.id}>
              <td>{t(COLUMN_KEYS[action.status])}</td>
              <td className="klist-title">{action.title}</td>
              <td>{action.stage ? t(STAGE_KEYS[action.stage]) : ""}</td>
              <td className="report-mono">{action.branch ?? ""}</td>
              <td>{buttons(action)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }

  return (
    <div
      className="kban-board"
      onDragLeave={(event) => {
        // A dragleave also rises from a card left for another one, which is not a departure: the
        // highlight goes only when what the pointer now covers is nothing inside the board.
        const next = event.relatedTarget;
        if (!(next instanceof Node) || !event.currentTarget.contains(next)) setOver(null);
      }}
    >
      {ACTION_STATUSES.map((status) => {
        const column = columnOf(view.actions, status);
        // The sessions stand after the cards of actions: what is at work in En cours, what ended in En revue.
        const standing = status === "doing" ? board.doing : status === "review" ? board.review : [];
        const shown = status === "review" ? standing.slice(0, BOARD_RESTING_SHOWN) : standing;
        const more = standing.length - shown.length;
        const count = column.length + standing.length + (status === "done" ? view.doneMore : 0);
        return (
          <section
            key={status}
            className={`kcol${over === status ? " is-over" : ""}`}
            aria-labelledby={`kcol-${status}`}
            onDragOver={(event) => {
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              // Only a drag of one of our cards lights the column, and the event repeats while the
              // pointer stays: set it only when it differs.
              if (dragging !== null && over !== status) setOver(status);
            }}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(null);
              setOver(null);
              const id = readDraggedAction(event);
              if (id) onDrop(id, { status, position: null });
            }}
          >
            <h2 id={`kcol-${status}`} className="kcol-head">
              {t(COLUMN_KEYS[status])}
              <span className="report-count">{count}</span>
            </h2>
            {column.length === 0 && shown.length === 0 ? <p className="kcol-empty">{t(EMPTY_KEYS[status])}</p> : null}
            <ul className="kcol-list">
              {column.map((action) => (
                <li
                  key={action.id}
                  className={`kcard${action.status === "done" ? " is-done" : ""}${dragging === action.id ? " is-dragging" : ""}`}
                  draggable={idle}
                  onDragStart={(event) => {
                    event.dataTransfer.setData(DRAG_TYPE, action.id);
                    event.dataTransfer.effectAllowed = "move";
                    setDragging(action.id);
                  }}
                  onDragEnd={() => {
                    setDragging(null);
                    setOver(null);
                  }}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    // On a card: before it. The column hears nothing of this drop.
                    event.preventDefault();
                    event.stopPropagation();
                    setDragging(null);
                    setOver(null);
                    const id = readDraggedAction(event);
                    if (id) onDrop(id, { status, position: action.position });
                  }}
                >
                  <div className="kcard-title">
                    {action.status === "done" ? <IconCheck size={14} className="kcard-check" /> : null}
                    {action.title}
                  </div>
                  {action.details ? <div className="kcard-details">{cardDetails(action.details)}</div> : null}
                  {meta(action)}
                  {buttons(action)}
                </li>
              ))}
              {shown.map((session) => (
                <React.Fragment key={session.id}>{sessionCard(session)}</React.Fragment>
              ))}
            </ul>
            {more > 0 ? (
              <p className="kcol-empty">
                {onShowSessions ? (
                  <button type="button" className="mini-btn" onClick={onShowSessions}>
                    {more === 1 ? t("boardSessionsMoreOne") : t("boardSessionsMoreMany", { n: more })}
                  </button>
                ) : more === 1 ? (
                  t("boardSessionsMoreOne")
                ) : (
                  t("boardSessionsMoreMany", { n: more })
                )}
              </p>
            ) : null}
            {status === "done" && view.doneMore > 0 ? <p className="kcol-empty">{t("actionsMoreDone", { n: view.doneMore })}</p> : null}
          </section>
        );
      })}
    </div>
  );
};
