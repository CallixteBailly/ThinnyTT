import React, { useMemo, useRef, useState } from "react";
import { useDotPulse } from "../elementMotion";
import {
  isSessionVisibleInSlime,
  type AgentType,
  type ApprovalRequest,
  type ComputerUseStepEvent,
  type DashboardTheme,
  type ExperienceMode,
  type LanguageCode,
  type SearchResult,
  type ScheduleRecord,
  type SessionGoal,
  type SessionMessage,
  type SessionStatus,
  type SessionUsageSummary,
  type SlimeStatePayload,
} from "@thinnytt/shared";
import type { SessionCommandDescriptor, UiSession } from "../api";
import {
  AGENT_LABELS,
  getSessionActivityMs,
  projectGroupDisplayName,
  statusLabel,
  type ProjectGroup,
} from "../projectUtils";
import { useT, type UiLang } from "../i18n";
import { ntr } from "../nodStrings";
import { headSubtitle, type HeadView } from "../headSubtitle";
import { splitSnippet } from "../searchHighlight";
import { ConsoleRail } from "./ConsoleRail";
import { ConsoleSelect } from "./ConsoleSelect";
import { FicheBoard } from "./FicheBoard";
import { ComputerUseFeed } from "./ComputerUseFeed";
import { SessionPage, type GoalAction } from "./SessionPage";
import { SimpleBoard } from "./SimpleBoard";
import { Chibi } from "./Chibi";
import { ReadinessNotice } from "./settings/ReadinessPane";
import type { SettingsTab } from "./settings/settingsNav";
import type { ComposerSkills, ComposerStage } from "./chat/FollowUpComposer";
import { AssistantBand } from "./AssistantBand";
import { IconPlus, IconRefresh, IconSearch } from "./Icons";

export interface ConsoleShellProps {
  projectGroups: ProjectGroup[];
  sessions: UiSession[];
  selectedProjectKey: string | null;
  /** The open session: its page replaces the dashboard in the centre. */
  selectedSessionId: string | null;
  /** Closes the page of the open session (its Retour button). */
  onBackFromSession?: () => void;
  /** The scheduled task that leads to the open session, for the facts of its report. */
  selectedSchedule?: ScheduleRecord | null;
  /** The launch of that task whose run the report shows, when the history asked for it. */
  selectedRunAt?: string | null;
  streamBySession: Record<string, string>;
  /** Reasoning streamed for running sessions, before it is stored as a message. */
  thinkingBySession?: Record<string, string>;
  slimeState: SlimeStatePayload;
  messagesBySession: Record<string, SessionMessage[]>;
  approvals: ApprovalRequest[];
  diffBySession: Record<string, string>;
  gitBranchBySession?: Record<string, string | null>;
  retryingSessions: Record<string, boolean>;
  sendingAssistant: boolean;
  lang: UiLang;
  syncing?: boolean;
  lastAssistantReply?: string | null;
  voiceLanguage?: LanguageCode;
  /** Name given to the assistant in the settings: rail entry and band. */
  assistantName?: string;
  banner?: React.ReactNode;
  onSelectProject: (groupKey: string) => void;
  onSelectSession: (sessionId: string) => void;
  onRetrySession: (sessionId: string) => void | Promise<void>;
  onCloseSession: (sessionId: string) => void | Promise<void>;
  onArchiveSession: (sessionId: string) => void | Promise<void>;
  onReopenSession: (sessionId: string) => void | Promise<void>;
  onCancelSession: (sessionId: string) => void | Promise<void>;
  onResolveApproval: (
    approvalId: string,
    decision: "allow" | "deny"
  ) => void | Promise<void>;
  onOpenNewSession: (projectId?: string, initialCwd?: string) => void;
  /** Opens the settings in the centre. */
  onSelectSettings?: () => void;
  /** True while the settings are the active centre view (lights the rail entry). */
  settingsActive?: boolean;
  /** Opens a page of the settings (the notice of readiness and its fixes go through it). */
  onOpenSettingsTab?: (tab: SettingsTab) => void;
  onSubmitAssistant: (text: string, source: "voice" | "text") => void | Promise<void>;
  onDiscoverSessions: () => void | Promise<void>;
  /** Opens the assistant conversation thread from the rail. */
  onSelectAssistant?: () => void;
  /** True while the assistant thread is the active centre view (lights the rail entry). */
  assistantActive?: boolean;
  /** Creates a project (name, path, default agent) from the session list header. */
  onCreateProject?: (input: { name?: string; path: string; defaultAgent?: AgentType }) => Promise<void>;
  /** Sends a follow-up order to a session's agent. */
  onSendSessionMessage?: (
    sessionId: string,
    text: string,
    options?: { skipSkills?: string[] }
  ) => void | Promise<void>;
  /** Shows a file linked in a session transcript in Finder. */
  onRevealSessionPath?: (sessionId: string, path: string) => void | Promise<void>;
  /** Per-session sending state for the follow-up composer. */
  sendingBySession?: Record<string, boolean>;
  /** When provided, replaces the dashboard in the centre (assistant thread or project table). */
  centreContent?: React.ReactNode;
  /** Title shown in the centre header when centreContent is provided. */
  centreTitle?: string;
  /** What the current centre view counts, for the subtitle of the header. */
  centreHeadView?: HeadView;
  /** Layout of the centre: the Simple list (default), or the Advanced fiches. */
  dashboardTheme?: DashboardTheme;
  /** Changes the layout of the centre; the daemon keeps the choice. */
  onDashboardTheme?: (theme: DashboardTheme) => void;
  /** Live Computer Use step events streamed from daemon. */
  computerUseSteps?: ComputerUseStepEvent[];
  onClearComputerUseSteps?: () => void | Promise<void>;
  /** Search over every session: the words typed, and what the daemon found (null when nothing is typed). */
  searchQuery?: string;
  searchResults?: SearchResult[] | null;
  onSearchChange?: (query: string) => void;
  /** Objective and consumption of the selected session. */
  selectedGoal?: SessionGoal | null;
  selectedUsage?: SessionUsageSummary;
  /** Commands the daemon runs itself, suggested in the composer. */
  commands?: readonly SessionCommandDescriptor[];
  /** Skills of the base, briefed with the orders of the selected session. */
  skills?: Omit<ComposerSkills, "pinned">;
  /** The stage of the order being typed, and the model it will run with. Null while nothing is typed. */
  stageOf?: (order: string) => ComposerStage | null;
  /** Short outcome of the last command typed in the composer. */
  commandReply?: string | null;
  goalBusy?: boolean;
  onLoadSpill?: (sessionId: string, spillId: string) => Promise<string>;
  onGoalAction?: (sessionId: string, action: GoalAction) => boolean | void | Promise<boolean | void>;
  /** Opens the scheduled tasks in the centre. */
  onSelectSchedules?: () => void;
  /** True while the scheduled tasks are the active centre view. */
  schedulesActive?: boolean;
  /** Opens Usage & Budget in the centre. */
  onSelectUsage?: () => void;
  usageActive?: boolean;
  /** Opens Memory & Rules in the centre. */
  onSelectMemory?: () => void;
  memoryActive?: boolean;
  /** Turns an open session into a recurring scheduled task. */
  onScheduleSession?: (session: UiSession) => void;
  /** Active workspace mode (Simple & Ludique vs Expert). */
  experienceMode?: ExperienceMode;
  onExperienceMode?: (mode: ExperienceMode) => void;
  /** Comes back to the dashboard of the sessions from the logo of the rail. */
  onShowDashboard?: () => void;
}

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

function sortByRunningThenActivity(list: UiSession[]): UiSession[] {
  return list.slice().sort((a, b) => {
    const aRunning = a.status === "running" ? 1 : 0;
    const bRunning = b.status === "running" ? 1 : 0;
    if (aRunning !== bRunning) return bRunning - aRunning;
    return getSessionActivityMs(b) - getSessionActivityMs(a);
  });
}

function capitalizeFirst(value: string): string {
  if (!value) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export const ConsoleShell: React.FC<ConsoleShellProps> = ({
  projectGroups,
  sessions,
  selectedProjectKey,
  selectedSessionId,
  onBackFromSession,
  selectedSchedule = null,
  selectedRunAt = null,
  streamBySession,
  thinkingBySession = {},
  slimeState,
  messagesBySession,
  approvals,
  diffBySession,
  gitBranchBySession = {},
  retryingSessions,
  sendingAssistant,
  lang,
  syncing = false,
  lastAssistantReply = null,
  voiceLanguage,
  assistantName,
  banner,
  onSelectProject,
  onSelectSession,
  onRetrySession,
  onCloseSession,
  onArchiveSession,
  onReopenSession,
  onCancelSession,
  onResolveApproval,
  onOpenNewSession,
  onSelectSettings,
  settingsActive = false,
  onOpenSettingsTab,
  onSubmitAssistant,
  onDiscoverSessions,
  onSendSessionMessage,
  onRevealSessionPath,
  sendingBySession,
  onCreateProject,
  onSelectAssistant,
  assistantActive = false,
  centreContent,
  centreTitle: centreContentTitle,
  centreHeadView,
  dashboardTheme = "simple",
  onDashboardTheme,
  computerUseSteps = [],
  onClearComputerUseSteps,
  searchQuery = "",
  searchResults = null,
  onSearchChange,
  selectedGoal = null,
  selectedUsage,
  commands,
  skills,
  stageOf,
  commandReply = null,
  goalBusy = false,
  onLoadSpill,
  onGoalAction,
  onSelectSchedules,
  schedulesActive = false,
  onSelectUsage,
  usageActive = false,
  onSelectMemory,
  memoryActive = false,
  onScheduleSession,
  experienceMode = "expert",
  onExperienceMode,
  onShowDashboard,
}) => {
  const t = useT();
  const [addProjectOpen, setAddProjectOpen] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [projectPath, setProjectPath] = useState("");
  const [projectAgent, setProjectAgent] = useState<AgentType>("claude");
  const searching = searchQuery.trim().length > 0;
  const listRef = useRef<HTMLElement | null>(null);

  // The dot of a row announces the change of state of its session.
  useDotPulse(listRef);

  const selectedGroup = useMemo(
    () =>
      selectedProjectKey
        ? projectGroups.find((g) => g.key === selectedProjectKey) ?? null
        : null,
    [projectGroups, selectedProjectKey]
  );

  const totalOpenCount = useMemo(() => {
    if (projectGroups.length > 0) {
      return projectGroups.reduce((sum, g) => sum + g.openSessions.length, 0);
    }
    return sessions.filter(isSessionVisibleInSlime).length;
  }, [projectGroups, sessions]);

  const stripSessions = useMemo(() => {
    if (selectedGroup) {
      return sortByRunningThenActivity(
        selectedGroup.openSessions.filter(isSessionVisibleInSlime)
      );
    }
    if (projectGroups.length > 0) {
      const ordered: UiSession[] = [];
      for (const group of projectGroups) {
        const groupOpen = sortByRunningThenActivity(
          group.openSessions.filter(isSessionVisibleInSlime)
        );
        ordered.push(...groupOpen);
      }
      return ordered;
    }
    return sortByRunningThenActivity(sessions.filter(isSessionVisibleInSlime));
  }, [selectedGroup, projectGroups, sessions]);

  const selectedSession = useMemo(
    () =>
      selectedSessionId
        ? sessions.find((s) => s.id === selectedSessionId) ?? null
        : null,
    [sessions, selectedSessionId]
  );

  // An open session takes the centre with its page; the dashboard shows only when none is open.
  const pageOpen = Boolean(selectedSessionId) && !centreContent;

  // What the centre shows. A change of view remounts its root with a short fade. The kind is
  // compared during the render, so the new view is mounted with its fade from its first frame;
  // the first view, on load, never fades. A view of the rail is told from another by its title.
  // The theme of the dashboard is no part of the kind: it reaches the shell once the settings
  // are read, and that arrival is not a change of view. Switching it swaps the two dashboards
  // under the same header, at once.
  const viewKind = pageOpen
    ? `page:${selectedSessionId}`
    : centreContent
      ? `view:${centreContentTitle ?? ""}`
      : "dashboard";
  const [view, setView] = useState({ kind: viewKind, seq: 0 });
  if (view.kind !== viewKind) {
    setView({ kind: viewKind, seq: view.seq + 1 });
  }

  const centreTitle = selectedGroup
    ? projectGroupDisplayName(selectedGroup, lang)
    : capitalizeFirst(t("openSessions"));

  // What the header says under its title: the view in the centre counts its own figures. On the
  // dashboard it names the open sessions alone: the states are counted by the headings of the
  // Simple list and by the filter chips of the Advanced fiches, right under the header.
  const centreHead = headSubtitle(
    centreContent
      ? centreHeadView ?? { kind: "none" }
      : { kind: "dashboard", open: stripSessions.length, running: 0, waiting: 0, failed: 0 },
    t
  );

  return (
    <div className="app-shell">
      {banner}
      <ReadinessNotice lang={lang} onOpenSettingsTab={onOpenSettingsTab} />

      <div className="console-main">
        <ConsoleRail
          projectGroups={projectGroups}
          selectedProjectKey={selectedProjectKey}
          lang={lang}
          assistantName={assistantName}
          onSelectProject={onSelectProject}
          onSelectSettings={onSelectSettings}
          settingsActive={settingsActive}
          onOpenNewSession={() =>
            onOpenNewSession(
              selectedGroup?.project?.id,
              selectedGroup?.path ?? undefined
            )
          }
          onSelectAssistant={onSelectAssistant}
          assistantActive={assistantActive}
          onSelectSchedules={onSelectSchedules}
          schedulesActive={schedulesActive}
          onSelectUsage={onSelectUsage}
          usageActive={usageActive}
          onSelectMemory={onSelectMemory}
          memoryActive={memoryActive}
          onShowDashboard={onShowDashboard}
          dashboardActive={!pageOpen && !centreContent}
        />

        <aside className="session-list" aria-label={t("sessionsByProject")} ref={listRef}>
          <div className="session-list-head">
            {/* The head shows the first word alone: beside the count and the add button, the rest
                of the name never fit whole. The label of the aside keeps the whole words. */}
            <b>{t("sessionsHead")}</b>
            <span className="session-list-head-right">
              <span>{totalOpenCount}</span>
              {onCreateProject && (
                <button
                  type="button"
                  className="mini-btn"
                  onClick={() => setAddProjectOpen((v) => !v)}
                  aria-expanded={addProjectOpen}
                >
                  {addProjectOpen ? t("cancel") : t("addProject")}
                </button>
              )}
            </span>
          </div>

          {onSearchChange && (
            <div className="session-search">
              <IconSearch size={14} />
              <input
                className="session-search-input"
                type="search"
                value={searchQuery}
                placeholder={t("searchPlaceholder")}
                aria-label={t("searchPlaceholder")}
                onChange={(event) => onSearchChange(event.target.value)}
              />
            </div>
          )}

          {addProjectOpen && onCreateProject && (
            <form
              className="add-project-form"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!projectPath.trim()) return;
                await onCreateProject({
                  name: projectName.trim() || undefined,
                  path: projectPath.trim(),
                  defaultAgent: projectAgent,
                });
                setProjectName("");
                setProjectPath("");
                setAddProjectOpen(false);
              }}
            >
              <input
                className="field"
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder={t("projectName")}
                aria-label={t("projectName")}
              />
              <input
                className="field"
                value={projectPath}
                onChange={(e) => setProjectPath(e.target.value)}
                placeholder={t("projectPath")}
                aria-label={t("projectPath")}
                required
              />
              <ConsoleSelect
                value={projectAgent}
                options={[
                  { value: "thinny", label: AGENT_LABELS.thinny },
                  { value: "claude", label: "Claude" },
                  { value: "zcode", label: "ZCode" },
                  { value: "hermes", label: "Hermes" },
                  { value: "acp", label: t("acpCustomLabel") },
                ]}
                onChange={(val) => setProjectAgent(val as AgentType)}
                ariaLabel={t("defaultAgent")}
              />
              <button type="submit" className="btn btn-go">
                {t("addProject")}
              </button>
            </form>
          )}

          <div className="session-list-body">
            {searching ? (
              searchResults === null ? (
                <p className="inspector-empty-note">{t("loadingDiff")}</p>
              ) : searchResults.length === 0 ? (
                <p className="inspector-empty-note">{t("searchNoResult")}</p>
              ) : (
                <div className="search-results" aria-label={t("searchPlaceholder")}>
                  {searchResults.map((result) => {
                    const token = statusToken(result.status);
                    // A subagent found by the search says so before its title, in one piece of text.
                    const title = result.title?.trim() || t("untitledSession");
                    const rowTitle = result.parentNativeId != null ? `${t("subagentMark")} ${title}` : title;
                    return (
                      <button
                        key={result.sessionId}
                        type="button"
                        className="search-row"
                        onClick={() => onSelectSession(result.sessionId)}
                      >
                        <span className="search-row-title">{rowTitle}</span>
                        <span className="search-row-meta">
                          {result.projectName?.trim() || t("noProject")} · {AGENT_LABELS[result.agentType]} ·{" "}
                          <span className={`t-${token}`}>{statusLabel(lang, result.status)}</span>
                        </span>
                        <span className="search-row-snippet">
                          {splitSnippet(result.snippet).map((part, index) =>
                            part.type === "match" ? (
                              <mark key={`${result.sessionId}-${index}`}>{part.value}</mark>
                            ) : (
                              <React.Fragment key={`${result.sessionId}-${index}`}>{part.value}</React.Fragment>
                            )
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )
            ) : projectGroups.length === 0 ? (
              <div className="strips-empty">
                <p>{t("noOpenSessions")}</p>
              </div>
            ) : (
              projectGroups.map((group) => {
                const groupName = projectGroupDisplayName(group, lang);
                const groupOpenSessions = group.openSessions.filter(
                  isSessionVisibleInSlime
                );
                return (
                  <div key={group.key}>
                    <div className={`session-group ${groupOpenSessions.length === 0 ? "is-empty" : ""}`}>
                      <button
                        type="button"
                        onClick={() => onSelectProject(group.key)}
                        title={groupName}
                      >
                        {groupName}
                      </button>
                      <span>{groupOpenSessions.length}</span>
                    </div>

                    {groupOpenSessions.map((session) => {
                      const token = statusToken(session.status);
                      const isSelected = session.id === selectedSessionId;
                      // The hover title carries the words the row shows, fallback included:
                      // at 280 px the column cuts long titles.
                      const rowTitle = session.title?.trim() || t("untitledSession");
                      return (
                        <button
                          key={session.id}
                          type="button"
                          className={`session-row ${isSelected ? "is-sel" : ""}`}
                          data-sid={session.id}
                          onClick={() => onSelectSession(session.id)}
                          aria-current={isSelected ? "true" : undefined}
                          title={rowTitle}
                        >
                          <i className={`dot dot-${token}`} aria-hidden="true" />
                          <span>{rowTitle}</span>
                          <em className={`t-${token}`}>
                            {statusLabel(lang, session.status)}
                          </em>
                        </button>
                      );
                    })}
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* An open session takes the centre with its page; otherwise the header and the dashboard.
            The root is keyed by the view, so a change of view mounts it with its fade. */}
        <section
          key={view.seq}
          className={`console-centre${pageOpen ? " is-page" : ""}${view.seq > 0 ? " is-fresh" : ""}`}
          aria-label={pageOpen ? undefined : centreTitle}
        >
          {!pageOpen && (
            <header className="console-centre-head">
              <div className="console-centre-title">
                <h1>{centreContentTitle ?? centreTitle}</h1>
                {centreHead ? <p>{centreHead}</p> : null}
              </div>

              <div className="head-actions">
                {onExperienceMode && (
                  <div className="nod-mode-switch" role="group" aria-label={ntr(lang, "modeSwitchLabel")}>
                    <button
                      type="button"
                      className={`nod-mode-btn${experienceMode === "simple" ? " is-on" : ""}`}
                      aria-pressed={experienceMode === "simple"}
                      onClick={() => onExperienceMode("simple")}
                    >
                      {ntr(lang, "modeSimple")}
                    </button>
                    <button
                      type="button"
                      className={`nod-mode-btn${experienceMode === "expert" ? " is-on" : ""}`}
                      aria-pressed={experienceMode === "expert"}
                      onClick={() => onExperienceMode("expert")}
                    >
                      {ntr(lang, "modeExpert")}
                    </button>
                  </div>
                )}
                {!centreContent && (
                  <div className="seg" role="group" aria-label={t("dashboardTheme")}>
                    {(["simple", "advanced"] as const).map((theme) => (
                      <button
                        key={theme}
                        type="button"
                        className={`seg-btn${dashboardTheme === theme ? " is-on" : ""}`}
                        aria-pressed={dashboardTheme === theme}
                        onClick={() => onDashboardTheme?.(theme)}
                      >
                        {theme === "simple" ? t("themeSimple") : t("themeAdvanced")}
                      </button>
                    ))}
                  </div>
                )}
                {/* On a narrow centre the label hides and the icon stays (container query in console.css):
                    the full name stays in the accessible name and the hover title. */}
                <button
                  type="button"
                  className="btn btn-go btn-sm"
                  aria-label={t("newSession")}
                  title={t("newSession")}
                  onClick={() =>
                    onOpenNewSession(
                      selectedGroup?.project?.id,
                      selectedGroup?.path ?? undefined
                    )
                  }
                >
                  <IconPlus size={12} className="head-btn-icon" />
                  <span className="head-btn-label">{t("newSession")}</span>
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={syncing}
                  aria-label={syncing ? t("syncing") : t("sync")}
                  title={syncing ? t("syncing") : t("sync")}
                  onClick={() => {
                    void onDiscoverSessions();
                  }}
                >
                  <IconRefresh size={12} className="head-btn-icon" />
                  <span className="head-btn-label">{syncing ? t("syncing") : t("sync")}</span>
                </button>
              </div>
            </header>
          )}

          {computerUseSteps.length > 0 && (
            <ComputerUseFeed
              steps={computerUseSteps}
              onClear={onClearComputerUseSteps ?? (() => {})}
            />
          )}

          {pageOpen ? (
            <SessionPage
              session={selectedSession}
              schedule={selectedSchedule}
              reportAt={selectedRunAt}
              onBack={onBackFromSession}
              messages={
                selectedSession ? messagesBySession[selectedSession.id] ?? [] : []
              }
              approvals={approvals}
              diff={selectedSession ? diffBySession[selectedSession.id] ?? "" : ""}
              streamingText={
                selectedSession ? streamBySession[selectedSession.id] ?? "" : ""
              }
              streamingThinking={
                selectedSession ? thinkingBySession[selectedSession.id] ?? "" : ""
              }
              retrying={
                selectedSession ? Boolean(retryingSessions[selectedSession.id]) : false
              }
              sending={selectedSession ? Boolean(sendingBySession?.[selectedSession.id]) : false}
              onSendSessionMessage={onSendSessionMessage}
              onRevealPath={onRevealSessionPath}
              onCancelSession={onCancelSession}
              onRetrySession={onRetrySession}
              onCloseSession={onCloseSession}
              onReopenSession={onReopenSession}
              onArchiveSession={onArchiveSession}
              onResolveApproval={onResolveApproval}
              goal={selectedGoal}
              usage={selectedUsage}
              gitBranch={selectedSession ? gitBranchBySession[selectedSession.id] ?? null : null}
              commands={commands}
              skills={skills}
              stageOf={stageOf}
              commandReply={commandReply}
              goalBusy={goalBusy}
              onLoadSpill={onLoadSpill}
              onGoalAction={onGoalAction}
              onScheduleSession={onScheduleSession}
            />
          ) : centreContent ? (
            centreContent
          ) : stripSessions.length === 0 ? (
            <div className="strips-empty">
              <Chibi mood="idle" />
              <p>{t("noOpenSessions")}</p>
            </div>
          ) : dashboardTheme === "simple" ? (
            <SimpleBoard
              sessions={stripSessions}
              approvals={approvals}
              lang={lang}
              retryingSessions={retryingSessions}
              onSelectSession={onSelectSession}
              onRetrySession={onRetrySession}
              onArchiveSession={onArchiveSession}
            />
          ) : (
            <FicheBoard
              sessions={stripSessions}
              projectGroups={selectedGroup ? [selectedGroup] : projectGroups}
              showProjectHeads={!selectedGroup}
              approvals={approvals}
              streamBySession={streamBySession}
              messagesBySession={messagesBySession}
              lang={lang}
              retryingSessions={retryingSessions}
              onSelectSession={onSelectSession}
              onRetrySession={onRetrySession}
              onCloseSession={onCloseSession}
              onArchiveSession={onArchiveSession}
            />
          )}
        </section>
      </div>

      <AssistantBand
        slimeState={slimeState}
        language={voiceLanguage ?? lang}
        assistantName={assistantName}
        sending={sendingAssistant}
        lastReply={lastAssistantReply}
        onSubmit={onSubmitAssistant}
      />
    </div>
  );
};
