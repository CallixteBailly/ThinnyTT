import type { LanguageCode, SessionGoalInput } from "@thinnytt/shared";
import type { GoalDefaults } from "../goalForm";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  isReadOnlyAgent,
  isSessionVisibleInSlime,
  plainExcerpt,
  routineEntryOfTurn,
  type ApprovalRequest,
  type ScheduleRecord,
  type SessionGoal,
  type SessionMessage,
  type SessionStatus,
  type SessionUsageSummary,
  type SubagentSummary,
} from "@thinnytt/shared";
import type { SessionCommandDescriptor, UiSession } from "../api";
import { AGENT_LABELS } from "../projectUtils";
import { failureLine } from "../failureLine";
import { STATUS_LABELS, useLang, useT } from "../i18n";
import { ntr } from "../nodStrings";
import type { RoutinePageHost } from "../useRoutinePage";
import { IconArrowDown, IconChevronLeft } from "./Icons";
import { Chibi } from "./Chibi";
import { ApprovalCard } from "./ApprovalCard";
import { ChatActionsContext, type ChatActions } from "./chat/ChatActions";
import { ContextView } from "./chat/ContextView";
import { Deliverables, deliverablesOf } from "./chat/Deliverables";
import { ComposerSkills, FollowUpComposer, type ComposerStage } from "./chat/FollowUpComposer";
import { ReportView } from "./ReportView";
import { RoutinePage } from "./RoutinePage";
import { TasksView } from "./chat/TasksView";
import { TranscriptView } from "./chat/TranscriptView";
import { buildTranscript, formatClock, formatDay, isSameDay } from "./chat/transcript";
import { reportRunIndex, reportRuns } from "./chat/recap";
import { SubagentsStrip } from "./session/SubagentsStrip";

type SessionTab = "recap" | "transcript" | "tasks" | "diff" | "context";

/** What the objective card can ask for. `set` carries the objective, `more` raises the round limit. */
export type GoalAction =
  | { type: "set"; goal: SessionGoalInput }
  | { type: "pause" }
  | { type: "resume" }
  | { type: "complete" }
  | { type: "more" }
  | { type: "delete" };

export interface SessionPageProps {
  goalDefaults?: GoalDefaults;
  session: UiSession | null;
  messages: SessionMessage[];
  approvals: ApprovalRequest[];
  diff: string;
  /** Answer text streamed for the running turn and not yet stored as a message. */
  streamingText: string;
  /** Reasoning streamed for the running turn and not yet stored as a message. */
  streamingThinking?: string;
  goal?: SessionGoal | null;
  usage?: SessionUsageSummary;
  gitBranch?: string | null;
  /** Commands the daemon runs itself, suggested in the composer. */
  commands?: readonly SessionCommandDescriptor[];
  /** Short outcome of the last command typed in the composer, shown above it. */
  commandReply?: string | null;
  /** True while an action on the objective is on its way. */
  goalBusy?: boolean;
  retrying?: boolean;
  /** True while a follow-up message is being sent to this session. */
  sending?: boolean;
  /** Skills of the base, briefed with the orders and shown above the composer. */
  skills?: Omit<ComposerSkills, "pinned">;
  /** The stage of the order being typed, and the model it will run with. Null while nothing is typed. */
  stageOf?: (order: string) => ComposerStage | null;
  /** Leaves the page for the view it was opened from. No button without it. */
  onBack?: () => void;
  /** The phone alone hands it: the name of the project becomes a control that opens the project
   * as a page of the phone. Absent on the Mac, where the name stays plain text. */
  onOpenProject?: (projectId: string) => void;
  /** The scheduled task that leads to this session, when there is one. */
  schedule?: ScheduleRecord | null;
  /**
   * The time a launch of that task was run, when its page was asked for from the history of the
   * task: the report then shows the run of that launch. Null shows the latest run.
   */
  reportAt?: string | null;
  /**
   * The page of that scheduled task, as its file on the disk reads. Given with a task, the report
   * tab is that page: the page of its last run, what changed, its history and its proposals.
   */
  routine?: RoutinePageHost | null;
  /** True when the reader asked for the report tab of this session: it opens on it. */
  openOnReport?: boolean;
  onCancelSession: (sessionId: string) => void | Promise<void>;
  onRetrySession: (sessionId: string) => void | Promise<void>;
  onCloseSession: (sessionId: string) => void | Promise<void>;
  onReopenSession: (sessionId: string) => void | Promise<void>;
  onArchiveSession: (sessionId: string) => void | Promise<void>;
  onResolveApproval: (
    approvalId: string,
    decision: "allow" | "deny"
  ) => void | Promise<void>;
  /** Sends a follow-up order to the session's agent (continue the conversation). */
  onSendSessionMessage?: (
    sessionId: string,
    text: string,
    options?: { skipSkills?: string[] }
  ) => void | Promise<void>;
  /**
   * The language spoken to the microphone of the composer, as Discuter holds one. Absent, the
   * composer carries no microphone.
   */
  voiceLanguage?: LanguageCode;
  /** Shows a file linked in the transcript in Finder. */
  onRevealPath?: (sessionId: string, path: string) => void | Promise<void>;
  /** Loads the whole output of a tool call whose card only shows its beginning. */
  onLoadSpill?: (sessionId: string, spillId: string) => Promise<string>;
  /** Changes the objective of the session. */
  onGoalAction?: (sessionId: string, action: GoalAction) => boolean | void | Promise<boolean | void>;
  /** Turns this session into a recurring scheduled task. */
  onScheduleSession?: (session: UiSession) => void;
  /** The subagents this session launched, as the daemon answers them: the oldest first. */
  subagents?: readonly SubagentSummary[];
  /** The session this one is a subagent of, when ThinnyTT knows it. Null for a main session. */
  parent?: { id: string; title: string } | null;
  /** Opens the page of another session: one of the subagents, or the mother of this one. */
  onOpenSession?: (sessionId: string) => void;
}

const EMPTY_USAGE: SessionUsageSummary = {
  turns: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: null,
  last: null,
};

function statusToken(status: SessionStatus): string {
  switch (status) {
    case "running":
      return "running";
    case "waiting_approval":
      return "waiting";
    case "completed":
      return "completed";
    case "error":
      return "error";
    case "archived":
      return "archived";
    default:
      return "idle";
  }
}

function classifyDiffLine(line: string): string {
  if (
    line.startsWith("+++") ||
    line.startsWith("---") ||
    line.startsWith("diff --git")
  ) {
    return "diff-file";
  }
  if (line.startsWith("@@")) {
    return "diff-hunk";
  }
  if (line.startsWith("+")) {
    return "diff-add";
  }
  if (line.startsWith("-")) {
    return "diff-del";
  }
  return "";
}

/** The transcript only follows new content while the reader is this close to the bottom. */
const STICK_DISTANCE_PX = 64;

/**
 * A session as a full page in the centre of the console: a top bar, a tab row, a reading
 * column, and the follow-up composer under it. The report tab is the page the agent wrote for
 * the order when its last turn carried one, else a data sheet (ReportView).
 */
export const SessionPage: React.FC<SessionPageProps> = ({
  session,
  messages,
  approvals,
  diff,
  streamingText,
  streamingThinking = "",
  goal = null,
  usage = EMPTY_USAGE,
  gitBranch = null,
  commands,
  commandReply = null,
  goalBusy = false,
  goalDefaults,
  retrying = false,
  sending = false,
  skills,
  stageOf,
  voiceLanguage,
  onBack,
  onOpenProject,
  schedule = null,
  reportAt = null,
  routine = null,
  openOnReport = false,
  onCancelSession,
  onRetrySession,
  onCloseSession,
  onReopenSession,
  onArchiveSession,
  onResolveApproval,
  onSendSessionMessage,
  onRevealPath,
  onLoadSpill,
  onGoalAction,
  onScheduleSession,
  subagents = [],
  parent = null,
  onOpenSession,
}) => {
  const t = useT();
  const lang = useLang();
  const bodyRef = useRef<HTMLDivElement | null>(null);
  // `pinned` drives the jump button; the ref is read by the resize observer between renders.
  const [pinned, setPinned] = useState(true);
  const pinnedRef = useRef(true);

  const isRunning = session?.status === "running";
  const turns = useMemo(
    () => buildTranscript(messages, { thinking: streamingThinking, text: streamingText, running: isRunning }),
    [messages, streamingThinking, streamingText, isRunning]
  );
  // No report while the turn runs, and none for a session that sits on its error.
  const noRecap = isRunning || session?.status === "error";
  // Every finished run of the session that carries a report page or a recap: a task that reuses
  // its session writes one per run. The last one shows, unless the reader picks another or the
  // history of the task asks for the run of one launch.
  const runs = useMemo(() => reportRuns(turns, noRecap), [turns, noRecap]);
  // The turns whose page the report tab can draw: theirs alone offer to open it from the transcript.
  const reportTurnIds = useMemo(
    () => new Set(runs.filter((run) => run.reportHtml !== "").map((run) => run.turnId)),
    [runs]
  );
  const [pick, setPick] = useState<{
    sessionId: string | undefined;
    at: string | null | undefined;
    index: number;
  } | null>(null);
  const askedRun = useMemo(() => reportRunIndex(turns, runs, reportAt), [turns, runs, reportAt]);
  const chosenRun = pick && pick.sessionId === session?.id && pick.at === reportAt ? pick.index : askedRun;
  const shownIndex = chosenRun >= 0 && chosenRun < runs.length ? chosenRun : runs.length - 1;
  const shownRun = runs.length > 0 ? runs[shownIndex] : undefined;

  // The session belongs to a scheduled task whose page is read, or on its way: the report tab is
  // the page of the task. A page the daemon did not answer leaves the report of the turn.
  const routinePage = schedule !== null && routine !== null && (routine.model !== null || routine.error === null) ? routine : null;
  // A launch of the task asked for the run of that launch: that run shows in its history.
  const routineAsked = routinePage?.model
    ? (routinePage.model.entries.find((entry) => entry.launchedAt === reportAt) ?? null)
    : null;
  useEffect(() => {
    if (routinePage && routineAsked !== null && routinePage.pickedId === null) routinePage.pick(routineAsked.id);
  }, [routinePage, routineAsked]);

  // The record says that its last turn carried a recap before the messages come: the report
  // opens on the first frame, without a flash of an empty thread while they load.
  const reportExpected = Boolean(session?.recapAt) && !noRecap;
  const hasReport = routinePage !== null || runs.length > 0 || (reportExpected && messages.length === 0);
  // The tab opens by itself when the last turn carried something, when a launch asked for its run,
  // or when the task has a page or the words of its last answer.
  const turnOpens = (shownRun !== undefined && shownRun.turnIndex === turns.length - 1) || askedRun >= 0 || (reportExpected && messages.length === 0);
  const routineOpens =
    openOnReport ||
    routineAsked !== null ||
    (routinePage?.model?.current ?? null) !== null ||
    (routinePage?.model?.latestAnswer ?? null) !== null;
  const opensOnReport = routinePage ? routineOpens : turnOpens;

  // The report is the first tab: it opens by itself when the session carries one, and `tabAuto`
  // lets a recap that arrives later do the same until the reader chooses a tab.
  const [tab, setTab] = useState<SessionTab>(() => (opensOnReport ? "recap" : "transcript"));
  const [tabAuto, setTabAuto] = useState(
    () => !opensOnReport && session?.status !== "running" && session?.status !== "error"
  );
  // The page stays mounted from one session to the next: the tab follows the session shown,
  // reset during the render that shows it so that no other tab flashes first.
  const [tabSessionId, setTabSessionId] = useState(session?.id);
  if (tabSessionId !== session?.id) {
    setTabSessionId(session?.id);
    setTab(opensOnReport ? "recap" : "transcript");
    setTabAuto(!opensOnReport && session?.status !== "running" && session?.status !== "error");
    setPinned(true);
    pinnedRef.current = true;
    setPick(null);
  }

  // The recap opens by itself when the session has one, as long as the reader chose nothing.
  useEffect(() => {
    if (tabAuto && opensOnReport && tab === "transcript") {
      setTab("recap");
      setTabAuto(false);
    }
  }, [tabAuto, opensOnReport, tab]);

  // A turn that starts under the reader's eyes never pulls them away from the tab they read.
  useEffect(() => {
    if (noRecap) setTabAuto(false);
  }, [noRecap]);

  // A recap that disappears while its tab is open falls back to the transcript.
  useEffect(() => {
    if (tab === "recap" && !hasReport) setTab("transcript");
  }, [tab, hasReport]);

  const handleBodyScroll = useCallback((event: React.UIEvent<HTMLDivElement>) => {
    const element = event.currentTarget;
    const atBottom = element.scrollHeight - element.scrollTop - element.clientHeight < STICK_DISTANCE_PX;
    pinnedRef.current = atBottom;
    setPinned(atBottom);
  }, []);

  const jumpToLatest = useCallback(() => {
    const element = bodyRef.current;
    if (element) element.scrollTop = element.scrollHeight;
    pinnedRef.current = true;
    setPinned(true);
  }, []);

  useEffect(() => {
    if (tab !== "transcript" || !pinned) return;
    const element = bodyRef.current;
    if (!element) return;
    element.scrollTop = element.scrollHeight;
  }, [tab, pinned, turns, session?.id, session?.status]);

  // The report opens at its top: the transcript left the body scrolled to the bottom, and another
  // run of the session, or of its task, may have left it further down.
  useEffect(() => {
    if (tab !== "recap") return;
    const element = bodyRef.current;
    if (!element) return;
    element.scrollTop = 0;
  }, [tab, session?.id, shownIndex, routinePage?.pickedId]);

  // Content that grows after it was drawn (the Markdown engine arriving, a group opening) must
  // not pull the reader away from the bottom they were following.
  useEffect(() => {
    const element = bodyRef.current;
    if (tab !== "transcript" || !element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const body = bodyRef.current;
      if (body && pinnedRef.current) body.scrollTop = body.scrollHeight;
    });
    for (const child of Array.from(element.children)) observer.observe(child);
    return () => observer.disconnect();
  }, [tab, turns]);

  const chatActions = useMemo<ChatActions>(
    () => ({
      onOpenFile: (path: string) => {
        if (session && onRevealPath) {
          void onRevealPath(session.id, path);
        }
      },
      onLoadSpill: session && onLoadSpill ? (spillId) => onLoadSpill(session.id, spillId) : undefined,
      // The card of a turn opens the page that turn wrote, be it the last run or an earlier one.
      // Only a turn of `reportTurnIds` carries the card. On the page of a scheduled task, the
      // turn shows the run whose order opened it.
      onOpenTurnReport: (turnId) => {
        if (routinePage) {
          const turn = turns.find((entry) => entry.id === turnId);
          const run = routineEntryOfTurn(routinePage.model?.entries ?? [], {
            startedAt: turn?.createdAt,
            endedAt: turn && "endedAt" in turn ? turn.endedAt : null,
          });
          routinePage.pick(run?.id ?? null);
          setTabAuto(false);
          setTab("recap");
          return;
        }
        const index = runs.findIndex((run) => run.turnId === turnId);
        if (index < 0) return;
        setPick({ sessionId: session?.id, at: reportAt, index });
        setTabAuto(false);
        setTab("recap");
      },
      // The card of a call that launched a subagent opens the page of that subagent.
      onOpenSession,
    }),
    [session, onRevealPath, onLoadSpill, runs, reportAt, onOpenSession, routinePage, turns]
  );

  const goalAction = (action: GoalAction) => {
    if (session && onGoalAction) return onGoalAction(session.id, action);
  };

  const backButton = onBack ? (
    <button type="button" className="btn btn-sm session-back" onClick={onBack}>
      <IconChevronLeft size={12} />
      {t("back")}
    </button>
  ) : null;

  if (!session) {
    // The record is still on its way (a result of the search, a session named in the address):
    // the way back is already there.
    return (
      <section className="session-page" aria-label={t("sessionInspector")}>
        <header className="session-top">{backButton}</header>
        <div className="strips-empty">
          <Chibi mood="idle" />
          <p>{t("loadingDiff")}</p>
        </div>
      </section>
    );
  }

  const projectLabel = session.projectName?.trim() || t("noProject");
  const agentName = AGENT_LABELS[session.agentType];
  const startedAt = formatClock(session.createdAt);
  // The hour alone names a session of today; an older one says its day too.
  const startedLabel = startedAt
    ? isSameDay(session.createdAt, new Date())
      ? t("createdAt", { time: startedAt })
      : t("createdOn", { date: formatDay(session.createdAt, lang), time: startedAt })
    : "";
  const token = statusToken(session.status);
  const stateLabel = t(STATUS_LABELS[session.status]);
  const openInSlime = isSessionVisibleInSlime(session);
  // The title is read in plain words, as the rows of the lists read it: a link an agent left open
  // in a title kept short shows its words, not its address.
  const title = plainExcerpt(session.title ?? "") || t("untitledSession");
  const pendingApprovalList = approvals.filter(
    (a) => a.sessionId === session.id && a.status === "pending"
  );
  const diffLines = diff.trim() ? diff.split("\n") : [];

  const failed = session.status === "error";
  // Why the session is in error, when the daemon read its cause.
  const cause = failed ? failureLine(session, lang) : null;
  // A session of Codex is read from its app: no order, no stop, no retry and no schedule leaves from here.
  const readOnly = isReadOnlyAgent(session.agentType);
  const showComposer = Boolean(onSendSessionMessage) && session.status !== "archived" && !readOnly;
  const showJump = tab === "transcript" && !pinned;

  const tabs: { id: SessionTab; label: string }[] = [
    ...(hasReport ? [{ id: "recap" as const, label: t("report") }] : []),
    { id: "transcript", label: t("transcript") },
    { id: "tasks", label: t("tasks") },
    { id: "diff", label: t("diff") },
    { id: "context", label: t("contextTab") },
  ];

  const columnClass = tab === "diff" ? "session-col is-diff" : "session-col";

  return (
    <section className="session-page" aria-label={t("sessionInspector")}>
      <header className="session-top">
        {backButton}
        <div className="session-titlewrap">
          <h2 className="session-title" title={title}>
            {title}
          </h2>
          <p className="session-meta">
            <span className="session-meta-facts">
              {/* The phone hands onOpenProject: the project becomes a control that opens it as a
                  page. Without it, the Mac keeps the name as it has always read it. */}
              {onOpenProject && session.projectId ? (
                <button
                  type="button"
                  className="session-project"
                  title={t("phoneOpenProject")}
                  aria-label={`${t("phoneOpenProject")} : ${projectLabel}`}
                  onClick={() => onOpenProject(session.projectId!)}
                >
                  {projectLabel}
                </button>
              ) : (
                projectLabel
              )}{" "}
              · {agentName}
              {startedLabel ? ` · ${startedLabel}` : ""}
            </span>
            {/* A space that cannot collapse: at the head of its row, a plain one is dropped. */}
            <span className="session-meta-state">
              {"\u00a0· "}
              <span className={`t-${token}`}>{stateLabel}</span>
            </span>
          </p>
          {parent && (
            <p className="session-parent">
              {/* The title of the mother is the button; the sentence keeps its words without it. */}
              {t("subagentsOf", { title: "" })}
              {onOpenSession ? (
                <button type="button" className="btn btn-sm" onClick={() => onOpenSession(parent.id)}>
                  {parent.title}
                </button>
              ) : (
                parent.title
              )}
            </p>
          )}
          {cause && <p className="session-cause">{cause}</p>}
        </div>
        <div className="session-actions">
          {onScheduleSession && !readOnly && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onScheduleSession(session)}
            >
              {ntr(lang, "scheduleThisTask")}
            </button>
          )}
          {!showComposer && !readOnly && isRunning && (
            <button
              type="button"
              className="btn btn-sm btn-danger"
              onClick={() => {
                void onCancelSession(session.id);
              }}
            >
              {t("cancelTurn")}
            </button>
          )}
          {/* The head keeps the same actions on every tab: the error block of the transcript offers its own retry. */}
          {failed && !readOnly && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={retrying}
              onClick={() => {
                void onRetrySession(session.id);
              }}
            >
              {retrying ? t("retrying") : t("retry")}
            </button>
          )}
          {openInSlime ? (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                void onCloseSession(session.id);
              }}
            >
              {t("close")}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                void onReopenSession(session.id);
              }}
            >
              {t("reopen")}
            </button>
          )}
          {session.status !== "archived" && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                void onArchiveSession(session.id);
              }}
            >
              {t("archive")}
            </button>
          )}
        </div>
      </header>

      {/* The subagents of the session, folded under one line, on the transcript alone. */}
      {tab === "transcript" && subagents.length > 0 && (
        <SubagentsStrip subagents={subagents} onOpen={(id) => onOpenSession?.(id)} />
      )}

      <nav className="session-tabs" role="tablist">
        {tabs.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            aria-selected={tab === entry.id}
            className={`session-tab ${tab === entry.id ? "is-on" : ""}`}
            onClick={() => {
              setTabAuto(false);
              setTab(entry.id);
            }}
          >
            {entry.label}
          </button>
        ))}
      </nav>

      <ChatActionsContext.Provider value={chatActions}>
        <div className="session-scroll">
          <div
            ref={bodyRef}
            className="session-body"
            onScroll={tab === "transcript" ? handleBodyScroll : undefined}
            role={tab === "transcript" ? "log" : "region"}
            aria-label={
              tab === "recap"
                ? t("report")
                : tab === "transcript"
                  ? t("sessionTranscript")
                  : tab === "diff"
                    ? t("gitDiffOutput")
                    : tab === "tasks"
                      ? t("tasks")
                      : t("contextTab")
            }
          >
            {tab === "recap" ? (
              routinePage ? (
                // Keyed by task: a page never lingers over the facts of another one.
                routinePage.model ? (
                  <RoutinePage
                    key={schedule?.id ?? "routine"}
                    host={routinePage}
                    model={routinePage.model}
                    error={routinePage.error}
                    sessionId={session.id}
                    onOpenSession={onOpenSession}
                    onSeeDetail={() => setTab("transcript")}
                  />
                ) : (
                  // The page of the task is on its way.
                  <div className="session-col">
                    <p className="inspector-empty-note">{t("loadingDiff")}</p>
                  </div>
                )
              ) : shownRun ? (
                // Keyed by session: a page never lingers over the facts of the next session.
                <ReportView
                  key={session.id}
                  session={session}
                  usage={usage}
                  schedule={schedule}
                  run={shownRun}
                  runIndex={shownIndex}
                  isLastTurn={shownRun.turnIndex === turns.length - 1}
                  runs={runs}
                  onPickRun={(index) => {
                    setPick({ sessionId: session.id, at: reportAt, index });
                    setTabAuto(false);
                  }}
                  pendingApprovals={pendingApprovalList.length}
                  onSeeDetail={() => setTab("transcript")}
                />
              ) : (
                // The record announced a report and its messages are still on their way.
                <div className="session-col">
                  <p className="inspector-empty-note">{t("loadingDiff")}</p>
                </div>
              )
            ) : tab === "diff" ? (
              <div className={columnClass}>
                {/* An empty diff says it once, in the middle of the pane. */}
                {diffLines.length === 0 ? (
                  <p className="inspector-empty-note">{t("noDiff")}</p>
                ) : (
                  <>
                    <Deliverables summary={deliverablesOf(diff)} />
                    <div className="diff" role="region" aria-label={t("gitDiffOutput")}>
                      {diffLines.map((line, index) => (
                        <div key={`diff-${index}`} className={classifyDiffLine(line)}>
                          {line || " "}
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            ) : tab === "tasks" ? (
              <div className={columnClass}>
                <TasksView messages={messages} running={isRunning} />
              </div>
            ) : tab === "context" ? (
              <div className={columnClass}>
                <ContextView
                  session={session}
                  goal={goal}
                  usage={usage}
                  gitBranch={gitBranch}
                  busy={goalBusy}
                  goalDefaults={goalDefaults}
                  onSetGoal={(goal) => goalAction({ type: "set", goal })}
                  onPauseGoal={() => void goalAction({ type: "pause" })}
                  onResumeGoal={() => void goalAction({ type: "resume" })}
                  onCompleteGoal={() => void goalAction({ type: "complete" })}
                  onMoreRounds={() => void goalAction({ type: "more" })}
                  onDeleteGoal={() => void goalAction({ type: "delete" })}
                />
              </div>
            ) : turns.length === 0 && !isRunning ? (
              <div className={columnClass}>
                <p className="inspector-empty-note">{t("noMessages")}</p>
              </div>
            ) : (
              <div className={columnClass}>
                {pendingApprovalList.map((approval) => (
                  <ApprovalCard
                    key={approval.id}
                    toolName={approval.toolName}
                    description={approval.description}
                    onAllow={() => onResolveApproval(approval.id, "allow")}
                    onDeny={() => onResolveApproval(approval.id, "deny")}
                  />
                ))}
                <TranscriptView
                  turns={turns}
                  running={isRunning}
                  failed={failed}
                  cause={cause}
                  retrying={retrying}
                  onRetry={() => onRetrySession(session.id)}
                  reportTurnIds={reportTurnIds}
                />
              </div>
            )}
          </div>

          {showJump && (
            <div className="session-jump">
              <button type="button" className="jump-btn" onClick={jumpToLatest}>
                <IconArrowDown size={12} />
                <span>{t("scrollToLatest")}</span>
              </button>
            </div>
          )}
        </div>

        {readOnly && tab === "transcript" ? (
          <div className="session-foot">
            <div className="session-foot-inner">
              <p className="composer-reply" role="status">
                {ntr(lang, "codexReadOnlyNote")}
              </p>
            </div>
          </div>
        ) : (commandReply && tab === "transcript") || showComposer ? (
          <div className="session-foot">
            <div className="session-foot-inner">
              {commandReply && tab === "transcript" && (
                <p className="composer-reply" role="status">
                  {commandReply}
                </p>
              )}
              {showComposer && (
                <FollowUpComposer
                  agentName={agentName}
                  running={isRunning}
                  sending={sending}
                  commands={commands}
                  skills={skills ? { ...skills, pinned: session.pinnedSkills ?? [] } : undefined}
                  stageOf={stageOf}
                  voiceLanguage={voiceLanguage}
                  onSend={(text, options) => onSendSessionMessage!(session.id, text, options)}
                  onCancel={() => onCancelSession(session.id)}
                />
              )}
            </div>
          </div>
        ) : null}
      </ChatActionsContext.Provider>
    </section>
  );
};
