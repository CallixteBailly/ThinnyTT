import React, { createElement, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_SETTINGS,
  EXPERT_MODE_AVAILABLE,
  buildSlimeState,
  nextExperienceMode,
  resolveExperienceMode,
  stageHintOf,
  type AgentAvailability,
  type AgentType,
  type ApprovalRequest,
  type AssistantFact,
  type AssistantRule,
  type BaseSkill,
  type ComputerUseStepEvent,
  type DaemonSnapshot,
  type ExperienceMode,
  type AssistantMessage,
  type AssistantMission,
  type LearnedSkill,
  type MemoryArea,
  type MemoryStage,
  type PendingProposal,
  type ProjectRecord,
  type RuleCategory,
  type ScheduleIdea,
  type ScheduleRecord,
  type SearchResult,
  type ServerEvent,
  type SessionGoal,
  type SessionMessage,
  type SessionStreamDelta,
  type SessionUsageSummary,
  type SkillSourceInfo,
  isSubagent,
  type SubagentSummary,
  type SlimeStatePayload,
  type ThinnySettings,
  type UsageReport,
} from "@thinnytt/shared";
import {
  api,
  connectDaemonEvents,
  getInitialSessionIdFromUrl,
  initSessionTokenFromUrl,
  isNativeShellAvailable,
  isPairedPhone,
  readConsoleAddress,
  type CreateSessionInput,
  type ResumeMissionOptions,
  type ComposerCommand,
  type UiDaemonSnapshot,
  type UiSession,
} from "./api";
import { registerPushWorker } from "./push-client";
import { buildProjectGroups } from "./projectUtils";
import { worksOutside } from "./simpleBoard";
import { sessionsForLists } from "./subagents";
import { useConsoleTheme } from "./theme";
import { LangProvider, resolveUiLang, tr, type TKey } from "./i18n";
import { ntr } from "./nodStrings";
import type { HeadView } from "./headSubtitle";
import { webSpeaksAssistantReplies } from "./voice-speak";
import { speakReplyInBrowser } from "./tts-client";
import { ConsoleShell } from "./components/ConsoleShell";
import { AssistantThread } from "./components/AssistantThread";
import { MemoryRulesPanel } from "./components/MemoryRulesPanel";
import { PhoneShell } from "./components/PhoneShell";
import { PhoneAssistant } from "./components/phone/PhoneAssistant";
import { PhoneSessions } from "./components/phone/PhoneSessions";
import { PhoneTasks } from "./components/phone/PhoneTasks";
import { PhoneSettings } from "./components/phone/PhoneSettings";
import { usePhoneLayout } from "./phoneLayout";
import { ProjectView } from "./components/ProjectView";
import { SimpleProjects } from "./components/SimpleProjects";
import { createThrottle } from "./journalRefresh";
import { useProjectJournal } from "./useProjectJournal";
import { useProjectServers } from "./useProjectServers";
import { useProjectFoundAddresses, useProjectListenings } from "./useProjectListenings";
import { scheduleOfSession, useRoutinePage } from "./useRoutinePage";
import { NewSessionPanel } from "./components/NewSessionPanel";
import { effectiveDefaultAgent } from "./agentDefaults";
import { SchedulesPanel, type SchedulePrefill } from "./components/SchedulesPanel";
import { SettingsPanel, type SettingsTab } from "./components/SettingsPanel";
import { setReadinessReport } from "./components/settings/ReadinessPane";
import { SessionPage, type GoalAction } from "./components/SessionPage";
import { SimpleWorkspace, type SimpleSection } from "./components/SimpleWorkspace";
import { AvatarProvider } from "./components/Chibi";
import { UsagePanel } from "./components/UsagePanel";
import { looksLikeCommand, sessionCommands } from "./components/chat/commands";
import { describeCommand } from "./components/chat/FollowUpComposer";

function currentMonthKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function upsertById<T extends { id: string }>(list: T[], item: T, prepend = false): T[] {
  const index = list.findIndex((existing) => existing.id === item.id);
  if (index >= 0) {
    const next = list.slice();
    next[index] = item;
    return next;
  }
  return prepend ? [item, ...list] : [...list, item];
}

function withoutKey<T>(map: Record<string, T>, key: string): Record<string, T> {
  if (!(key in map)) return map;
  const next = { ...map };
  delete next[key];
  return next;
}

/** Upper bound for a live buffer, so a runaway agent cannot grow the console without limit. */
const LIVE_BUFFER_MAX_CHARS = 200_000;

/** The search waits for a pause in typing before asking the daemon. */
const SEARCH_DEBOUNCE_MS = 200;
/** An open journal reads itself again at most this often, whatever comes from the daemon. */
const JOURNAL_REFRESH_MS = 3000;
/** The detail a child of the open session triggers is read again at most this often: a mother
 * with several children at work would else read her whole transcript at each change of each. */
const CHILD_DETAIL_READ_MS = 5000;

/** How often the open page of a session at work in its own agent reads its transcript again. */
const OUTSIDE_TRANSCRIPT_POLL_MS = 4000;

function applyStreamDelta(
  buffers: Record<string, string>,
  payload: SessionStreamDelta
): Record<string, string> {
  if (payload.done || payload.reset) {
    return withoutKey(buffers, payload.sessionId);
  }
  const current = buffers[payload.sessionId] ?? "";
  if (current.length >= LIVE_BUFFER_MAX_CHARS) return buffers;
  return { ...buffers, [payload.sessionId]: current + payload.delta };
}

const INITIAL_SLIME_STATE: SlimeStatePayload = buildSlimeState({
  voiceState: "idle",
  sessions: [],
  approvals: [],
});

type CentreView = "assistant" | "session" | "project" | "schedules" | "usage" | "memory" | "settings";

export const App: React.FC = () => {
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [sessions, setSessions] = useState<UiSession[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [missions, setMissions] = useState<AssistantMission[]>([]);
  const [assistantMessages, setAssistantMessages] = useState<AssistantMessage[]>([]);
  const [pendingProposal, setPendingProposal] = useState<PendingProposal | null>(null);
  const [assistantFacts, setAssistantFacts] = useState<AssistantFact[]>([]);
  const [rules, setRules] = useState<AssistantRule[]>([]);
  const [learnedSkills, setLearnedSkills] = useState<LearnedSkill[]>([]);
  const [importPrompt, setImportPrompt] = useState<string>("");
  const [usageMonth, setUsageMonth] = useState<string>(() => currentMonthKey());
  const [usageReport, setUsageReport] = useState<UsageReport | null>(null);
  const [usageLoading, setUsageLoading] = useState<boolean>(false);
  const [scheduleIdeas, setScheduleIdeas] = useState<ScheduleIdea[]>([]);
  const [schedulePrefill, setSchedulePrefill] = useState<SchedulePrefill | null>(null);
  // Moves each time the daemon writes the page of a scheduled task: the page of an open session then reads itself again.
  const [routineRevision, setRoutineRevision] = useState(0);
  // True when the reader asked for the page of a task: its session opens on the report tab.
  const [reportAsked, setReportAsked] = useState(false);
  // The task whose page was asked from the panel: several tasks may lead to one session.
  const [scheduleAskedId, setScheduleAskedId] = useState<string | null>(null);
  // A link of the app names what opens first (see `readConsoleAddress`): the page of a project, or
  // the page of a task on the report tab of its session once the tasks are read.
  const [startAddress] = useState(() => readConsoleAddress());
  const [simpleSection, setSimpleSection] = useState<SimpleSection>(() =>
    startAddress.project ? "projects" : "chat",
  );
  // The project whose journal is open in the Simple. The console of the Expert keeps its own.
  const [simpleProjectId, setSimpleProjectId] = useState<string | null>(startAddress.project);
  // The task whose page the address names, until the tasks are read and its session opens.
  const [reportAskedById, setReportAskedById] = useState<string | null>(startAddress.report);
  // True once the daemon answered its state: until then an empty list of tasks says nothing.
  const [schedulesRead, setSchedulesRead] = useState(false);
  // Moves each time a session, a task or a mission changed: an open journal then reads itself again.
  const [journalRefreshKey, setJournalRefreshKey] = useState(0);
  const refreshJournal = useMemo(
    () => createThrottle(JOURNAL_REFRESH_MS, () => setJournalRefreshKey((key) => key + 1)),
    []
  );
  const simpleJournal = useProjectJournal(
    simpleSection === "projects" ? simpleProjectId : null,
    journalRefreshKey
  );
  // What listens from the folder of the project the Simple has open, read again while it stays open.
  const simpleServers = useProjectServers(simpleSection === "projects" ? (simpleProjectId ?? "") : "");
  // What listens from the folder of every project, read again while the list of the projects is shown.
  const simpleListenings = useProjectListenings(simpleSection === "projects" && simpleProjectId === null);
  // The addresses the folder of the open project declares, read once when its page opens.
  const simpleFound = useProjectFoundAddresses(simpleSection === "projects" ? (simpleProjectId ?? "") : "", simpleSection === "projects" && simpleProjectId !== null);
  const [settings, setSettings] = useState<ThinnySettings>(DEFAULT_SETTINGS);
  // The console is painted with the theme of its settings; nothing moves before they arrive.
  useConsoleTheme(settings);
  const [slimeState, setSlimeState] = useState<SlimeStatePayload>(INITIAL_SLIME_STATE);
  const [agents, setAgents] = useState<AgentAvailability[]>([]);
  const [computerUseSteps, setComputerUseSteps] = useState<ComputerUseStepEvent[]>([]);
  const [schedules, setSchedules] = useState<ScheduleRecord[]>([]);
  const [catalog, setCommands] = useState<ComposerCommand[]>([]);
  const [hookRevision, setHookRevision] = useState(0);
  // The skill base comes with the daemon: read once, shown in the settings and above the composer.
  const [skillBase, setSkillBase] = useState<BaseSkill[]>([]);
  const [skillSources, setSkillSources] = useState<SkillSourceInfo[]>([]);

  const [messagesBySession, setMessagesBySession] = useState<Record<string, SessionMessage[]>>({});
  const [diffBySession, setDiffBySession] = useState<Record<string, string>>({});
  const [branchBySession, setBranchBySession] = useState<Record<string, string | null>>({});
  const [goalBySession, setGoalBySession] = useState<Record<string, SessionGoal | null>>({});
  const [usageBySession, setUsageBySession] = useState<Record<string, SessionUsageSummary>>({});
  const [streamBySession, setStreamBySession] = useState<Record<string, string>>({});
  const [thinkingBySession, setThinkingBySession] = useState<Record<string, string>>({});
  // The subagents of a session and its mother, as the detail of the session answers them: the page
  // of the session draws its strip and its line of the mother from here.
  const [subagentsBySession, setSubagentsBySession] = useState<Record<string, SubagentSummary[]>>({});
  const [parentBySession, setParentBySession] = useState<Record<string, { id: string; title: string } | null>>({});

  const initialSessionId = getInitialSessionIdFromUrl();
  // The dashboard is the default view; a session named in the address opens on its page.
  const [selectedView, setSelectedView] = useState<CentreView>("session");
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(initialSessionId);
  const selectedSessionIdRef = useRef<string | null>(initialSessionId);
  selectedSessionIdRef.current = selectedSessionId;
  // The last view of the rail a session page was opened from (the schedules, the assistant thread,
  // a project): Retour brings the reader back there, else to the dashboard. A session opened from
  // the list while another page shows keeps it.
  const [returnView, setReturnView] = useState<Exclude<CentreView, "session"> | null>(null);
  const [selectedProjectKey, setSelectedProjectKey] = useState<string | null>(null);

  const [newSessionOpen, setNewSessionOpen] = useState(false);
  const [newSessionProjectId, setNewSessionProjectId] = useState<string | undefined>(undefined);
  const [newSessionInitialCwd, setNewSessionInitialCwd] = useState<string | undefined>(undefined);
  // The open tab of the settings: the console keeps it, so they reopen where they were left.
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("general");
  // The console of a phone: the switch of its shell (see PhoneShell below the nodes), the page of
  // its tasks (the button Planifier of a session opens it with its prefill), the project that a
  // session opens as a page, and the report of the usage that the page of the settings opens.
  const phoneLayout = usePhoneLayout();
  const [phoneTasksOpen, setPhoneTasksOpen] = useState(false);
  const [phoneProjectKey, setPhoneProjectKey] = useState<string | null>(null);
  const [phoneUsageOpen, setPhoneUsageOpen] = useState(false);

  // The worker of the push messages is registered by the layout of the phone alone, and for a
  // paired phone alone: a narrow window on the Mac keeps its console without a worker. The
  // registration itself asks the two things again (a secure page, a window that holds a worker).
  useEffect(() => {
    if (phoneLayout && isPairedPhone()) registerPushWorker();
  }, [phoneLayout]);

  const [wsStatus, setWsStatus] = useState<"connecting" | "connected" | "disconnected">("connecting");
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [sendingAssistant, setSendingAssistant] = useState(false);
  const [sendingBySession, setSendingBySession] = useState<Record<string, boolean>>({});
  const [retryingSessions, setRetryingSessions] = useState<Record<string, boolean>>({});
  const [resumingMissions, setResumingMissions] = useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResult[] | null>(null);
  const [commandReply, setCommandReply] = useState<{ sessionId: string; text: string } | null>(null);
  const [goalBusy, setGoalBusy] = useState(false);
  const searchRequestRef = useRef(0);

  const settingsRef = useRef<ThinnySettings>(settings);
  settingsRef.current = settings;

  // The event of an update reaches the subagents of the day through this ref: the callback that
  // carries it is bound once, and a child of the open session then rereads the open page.
  const subagentsBySessionRef = useRef<Record<string, SubagentSummary[]>>({});
  subagentsBySessionRef.current = subagentsBySession;

  const uiLang = resolveUiLang(settings.language);
  // The language provider is rendered by this component: a context read here would get the
  // default language, so its own strings take the resolved language directly.
  const t = useCallback(
    (key: TKey, vars?: Record<string, string | number>): string => tr(uiLang, key, vars),
    [uiLang]
  );

  /** Translate outside of the render path (event handlers, async callbacks). */
  const trNow = useCallback(
    (key: TKey, vars?: Record<string, string | number>): string =>
      tr(resolveUiLang(settingsRef.current.language), key, vars),
    []
  );

  const applySnapshot = useCallback((snapshot: DaemonSnapshot | UiDaemonSnapshot) => {
    setProjects(snapshot.projects ?? []);
    setSessions((snapshot.sessions ?? []) as UiSession[]);
    setApprovals(snapshot.approvals ?? []);
    setMissions(snapshot.missions ?? []);
    setAssistantMessages(snapshot.assistantMessages ?? []);
    if (snapshot.settings) setSettings(snapshot.settings);
    if (snapshot.slimeState) setSlimeState(snapshot.slimeState);
    if (snapshot.agents) setAgents(snapshot.agents);
    if (Array.isArray(snapshot.computerUseSteps)) {
      setComputerUseSteps(snapshot.computerUseSteps);
    }
    if (Array.isArray(snapshot.schedules)) {
      setSchedules(snapshot.schedules);
      setSchedulesRead(true);
    }
    if ("pendingProposal" in snapshot) {
      setPendingProposal(snapshot.pendingProposal ?? null);
    }
    if (Array.isArray(snapshot.rules)) {
      setRules(snapshot.rules);
    }
    if (Array.isArray(snapshot.learnedSkills)) {
      setLearnedSkills(snapshot.learnedSkills);
    }
    setErrorBanner(null);
  }, []);

  const fetchState = useCallback(async () => {
    try {
      const snap = await api.getState();
      applySnapshot(snap);
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? `${trNow("daemonUnavailable")}: ${err.message}`
          : trNow("unableToConnect")
      );
    }
  }, [applySnapshot, trNow]);

  const refreshSchedules = useCallback(async () => {
    try {
      const [list, ideas] = await Promise.all([
        api.listSchedules(),
        api.listScheduleIdeas(resolveUiLang(settingsRef.current.language)).catch(() => []),
      ]);
      setSchedules(list);
      setScheduleIdeas(ideas);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : trNow("daemonUnavailable"));
    }
  }, [trNow]);

  const refreshUsage = useCallback(async (month: string) => {
    setUsageLoading(true);
    try {
      const report = await api.getUsageReport(month);
      setUsageReport(report);
    } catch {
      // Usage report is auxiliary; keep existing state on transient errors
    } finally {
      setUsageLoading(false);
    }
  }, []);

  const refreshMemory = useCallback(async () => {
    try {
      const data = await api.getFullAssistantMemory(true);
      setAssistantFacts(data.facts ?? []);
      if (Array.isArray(data.rules)) setRules(data.rules);
      if (Array.isArray(data.learnedSkills)) setLearnedSkills(data.learnedSkills);
      if (typeof data.importPrompt === "string") setImportPrompt(data.importPrompt);
    } catch {
      // Keep existing state on transient errors
    }
  }, []);

  const fetchSessionDetail = useCallback(async (sessionId: string) => {
    try {
      const detail = await api.getSessionDetail(sessionId);
      setSessions((prev) => upsertById(prev, detail.session, true));
      setMessagesBySession((prev) => ({ ...prev, [sessionId]: detail.messages }));
      setDiffBySession((prev) => ({ ...prev, [sessionId]: detail.diff }));
      setBranchBySession((prev) => ({ ...prev, [sessionId]: detail.gitBranch }));
      setGoalBySession((prev) => ({ ...prev, [sessionId]: detail.goal }));
      setUsageBySession((prev) => ({ ...prev, [sessionId]: detail.usage }));
      setSubagentsBySession((prev) => ({ ...prev, [sessionId]: detail.subagents ?? [] }));
      setParentBySession((prev) => ({ ...prev, [sessionId]: detail.parent ?? null }));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : trNow("sessionDetailFailed"));
    }
  }, [trNow]);

  // The detail a child of the open session triggers, bridled: one reading at most every five
  // seconds, and the last child that moved wins. The open session itself is read unbridled.
  const childDetailTargetRef = useRef<string | null>(null);
  const childDetailAsk = useMemo(
    () =>
      createThrottle(CHILD_DETAIL_READ_MS, () => {
        const openId = childDetailTargetRef.current;
        if (openId) void fetchSessionDetail(openId);
      }),
    [fetchSessionDetail]
  );
  // A session that is no longer open is read no more: the reading scheduled for the one before
  // is dropped when the open session changes, and when the component goes away.
  useEffect(() => {
    childDetailTargetRef.current = null;
    return () => {
      childDetailTargetRef.current = null;
    };
  }, [selectedSessionId]);

  useEffect(() => {
    initSessionTokenFromUrl();
    void fetchState();
    let commandRead = 0;
    const refreshCommands = () => {
      const current = ++commandRead;
      void api.listCommands().then(list => {
        if (commandRead === current) setCommands(list);
      }, () => undefined);
    };
    refreshCommands();
    void api.getSkillBase().then(
      (res) => {
        setSkillBase(res.skills ?? []);
        setSkillSources(res.sources ?? []);
      },
      () => undefined
    );

    const handle = connectDaemonEvents({
      onStatusChange: (status) => {
        setWsStatus(status);
        // Back on the line: the page of a task may have been written while the events were cut.
        if (status === "connected") setRoutineRevision((n) => n + 1);
      },
      onEvent: (event: ServerEvent) => {
        switch (event.type) {
          case "snapshot":
            applySnapshot(event.payload);
            refreshCommands();
            setHookRevision((revision) => revision + 1);
            break;
          case "project.updated":
            setProjects((prev) => upsertById(prev, event.payload));
            break;
          case "project.deleted":
            setProjects((prev) => prev.filter((p) => p.id !== event.payload.id));
            break;
          case "project_action.updated":
          case "project_action.deleted":
            // The journal counts the actions; the open board reads again through its refresh key.
            refreshJournal();
            break;
          case "session.updated": {
            const updated = event.payload as UiSession;
            // A subagent that no list holds yet stays out while the setting is off; one whose page
            // is open (its record is already in the state) keeps receiving its updates.
            setSessions((prev) =>
              isSubagent(updated) && !settingsRef.current.subagentsInLists && !prev.some((item) => item.id === updated.id)
                ? prev
                : upsertById(prev, updated, true)
            );
            refreshJournal();
            // A child of the open session changed: its strip follows the state of its children,
            // through the bridled reading.
            const openId = selectedSessionIdRef.current;
            if (openId && subagentsBySessionRef.current[openId]?.some((child) => child.id === updated.id)) {
              childDetailTargetRef.current = openId;
              childDetailAsk();
            }
            if (updated.status !== "running") {
              setStreamBySession((prev) => withoutKey(prev, updated.id));
              setThinkingBySession((prev) => withoutKey(prev, updated.id));
              // A turn that just ended wrote its consumption: read it back for the open session.
              if (updated.id === selectedSessionIdRef.current && updated.status !== "waiting_approval") {
                void fetchSessionDetail(updated.id);
              }
            }
            break;
          }
          case "session.deleted":
            // Deleted from this console or from another: every list drops it at once, and its page closes.
            forgetSession(event.payload.id);
            refreshJournal();
            break;
          case "session.goal.updated":
            setGoalBySession((prev) => ({ ...prev, [event.payload.sessionId]: event.payload.goal }));
            break;
          case "schedule.updated":
            setSchedules((prev) => upsertById(prev, event.payload));
            refreshJournal();
            break;
          case "schedule.page.updated":
            // The page of a task was written again: the page of an open session reads itself again.
            setRoutineRevision((n) => n + 1);
            break;
          case "schedule.deleted":
            setSchedules((prev) => prev.filter((schedule) => schedule.id !== event.payload.id));
            refreshJournal();
            break;
          case "session.message":
            setMessagesBySession((prev) => {
              const existing = prev[event.payload.sessionId] ?? [];
              return {
                ...prev,
                [event.payload.sessionId]: upsertById(existing, event.payload),
              };
            });
            break;
          case "session.stream_delta": {
            // Reasoning and answer text are buffered apart; a reset empties a buffer whose
            // content was just stored as a message so it is never shown twice.
            const setBuffer = event.payload.kind === "thinking" ? setThinkingBySession : setStreamBySession;
            setBuffer((prev) => applyStreamDelta(prev, event.payload));
            break;
          }
          case "approval.created":
          case "approval.resolved":
            setApprovals((prev) => upsertById(prev, event.payload, true));
            break;
          case "assistant.message":
            setAssistantMessages((prev) => upsertById(prev, event.payload));
            break;
          case "assistant.mission_updated":
            setMissions((prev) => upsertById(prev, event.payload, true));
            refreshJournal();
            break;
          case "assistant.proposal":
            setPendingProposal(event.payload);
            break;
          case "rules.updated":
            setRules(event.payload);
            break;
          case "learned_skills.updated":
            setLearnedSkills(event.payload);
            break;
          case "assistant.speak": {
            // In the native shell the shell itself speaks this event (once); the page only
            // speaks in a plain browser, where it is the only listener.
            const current = settingsRef.current;
            if (webSpeaksAssistantReplies(current, isNativeShellAvailable())) {
              void speakReplyInBrowser(
                event.payload.speechText || event.payload.text,
                event.payload.language,
                current.voiceMode,
              );
            }
            break;
          }
          case "slime.state":
            setSlimeState(event.payload);
            break;
          case "commands.updated":
            refreshCommands();
            break;
          case "hooks.updated":
            setHookRevision((revision) => revision + 1);
            break;
          case "settings.updated":
            setSettings(event.payload);
            break;
          case "readiness.updated":
            // The report of readiness goes to the store the page, the notice and the dot read.
            setReadinessReport(event.payload);
            break;
          case "computer_use.step":
            setComputerUseSteps((prev) => {
              const next = upsertById(prev, event.payload);
              return next.length > 60 ? next.slice(next.length - 60) : next;
            });
            break;
          case "computer_use.clear":
            setComputerUseSteps([]);
            break;
        }
      },
    });

    return () => {
      handle.close();
    };
  }, [applySnapshot, fetchState, fetchSessionDetail, refreshJournal]);

  useEffect(() => {
    if (selectedView === "session" && selectedSessionId) {
      void fetchSessionDetail(selectedSessionId);
    }
  }, [selectedView, selectedSessionId, fetchSessionDetail]);

  // A session at work in its own agent sends nothing to ThinnyTT: while its page is open, the
  // page reads its transcript again in the log of that agent.
  const followedOutsideId = useMemo(() => {
    const open = selectedSessionId ? sessions.find((item) => item.id === selectedSessionId) : undefined;
    return open && worksOutside(open) ? open.id : null;
  }, [sessions, selectedSessionId]);

  useEffect(() => {
    if (selectedView !== "session" || !followedOutsideId) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void fetchSessionDetail(followedOutsideId);
    }, OUTSIDE_TRANSCRIPT_POLL_MS);
    return () => window.clearInterval(timer);
  }, [selectedView, followedOutsideId, fetchSessionDetail]);

  // The search asks the daemon after a pause in typing; a slow answer to older words is dropped.
  useEffect(() => {
    const query = searchQuery.trim();
    if (!query) {
      setSearchResults(null);
      return;
    }
    const request = searchRequestRef.current + 1;
    searchRequestRef.current = request;
    const timer = window.setTimeout(() => {
      api.searchSessions(query).then(
        (results) => {
          if (searchRequestRef.current === request) setSearchResults(results);
        },
        () => {
          if (searchRequestRef.current === request) setSearchResults([]);
        }
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    void refreshUsage(usageMonth);
  }, [usageMonth, refreshUsage]);

  useEffect(() => {
    if (selectedView === "memory" || simpleSection === "memory") {
      void refreshMemory();
    }
  }, [selectedView, simpleSection, refreshMemory]);

  useEffect(() => {
    if (selectedView === "schedules" || simpleSection === "tasks") {
      void api.listScheduleIdeas(uiLang).then(
        (ideas) => setScheduleIdeas(ideas),
        () => undefined
      );
    }
  }, [selectedView, simpleSection, uiLang, schedules.length]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setNewSessionOpen(false);
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "e") {
        // Null while the Expert is closed: the key then leads nowhere.
        const nextMode = nextExperienceMode(resolveExperienceMode(settingsRef.current.experienceMode));
        if (nextMode) {
          e.preventDefault();
          setSettings((prev) => ({ ...prev, experienceMode: nextMode }));
          void api.updateSettings({ experienceMode: nextMode }).then(
            (res) => setSettings(res.settings),
            () => undefined
          );
        }
      } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key === ",") {
        // The settings, the shortcut of the macOS applications, in both shells. This handler is
        // the only one for that key: a second one on the same key would be skipped whenever
        // this one redraws the page between two listeners.
        e.preventDefault();
        if (resolveExperienceMode(settingsRef.current.experienceMode) === "simple") {
          setSelectedSessionId(null);
          setSelectedRunAt(null);
          setSimpleSection("settings");
        } else {
          showCentreView("settings");
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // The sessions the lists hold: a subagent only when the setting asks for it. A record that
  // arrived alone, through the detail of a page opened on a subagent, stays out of the lists the
  // same way; the lookups of the open session keep reading the whole state.
  const listed = useMemo(
    () => sessionsForLists(sessions, settings.subagentsInLists),
    [sessions, settings.subagentsInLists]
  );

  const projectGroups = useMemo(
    () => buildProjectGroups(projects, listed, branchBySession),
    [projects, listed, branchBySession]
  );

  // A session opens on its page, which replaces the centre; the page keeps the view it came from.
  // A launch of a task opens it on the run of that launch; the page of a task opens its session
  // on the report tab, which is that page.
  const [selectedRunAt, setSelectedRunAt] = useState<string | null>(null);
  const openSessionPage = (
    sessionId: string,
    launchedAt: string | null = null,
    report = false,
    scheduleId: string | null = null,
  ) => {
    if (selectedView !== "session") setReturnView(selectedView);
    setSelectedSessionId(sessionId);
    setSelectedRunAt(launchedAt);
    setReportAsked(report);
    setScheduleAskedId(scheduleId);
    setSelectedView("session");
  };

  const handleSelectSession = (sessionId: string) => {
    openSessionPage(sessionId);
    // A result of the search may be a session the list does not hold: its detail brings it.
    if (!sessions.some((session) => session.id === sessionId)) {
      void fetchSessionDetail(sessionId);
    }
  };

  // A run in the history of a task opens the report of that run in the page of its session.
  const handleOpenSessionRun = (sessionId: string, launchedAt?: string) => {
    openSessionPage(sessionId, launchedAt ?? null);
    if (!sessions.some((session) => session.id === sessionId)) {
      void fetchSessionDetail(sessionId);
    }
  };

  // The page of a task opens in the session of its last run, on the report tab. A task that never
  // reached a session has no page to open there: its button stays off.
  const handleOpenSchedulePage = (scheduleId: string) => {
    const schedule = schedules.find((item) => item.id === scheduleId);
    const sessionId = schedule?.lastSessionId ?? schedule?.sessionId ?? null;
    if (!sessionId) return;
    openSessionPage(sessionId, null, true, scheduleId);
    if (!sessions.some((session) => session.id === sessionId)) {
      void fetchSessionDetail(sessionId);
    }
  };

  // A link of the app named the page of a task: its session opens on the report tab as soon as the
  // tasks are read. A task the daemon no longer knows opens nothing, and the link is forgotten.
  // The handler of the day is reached through a ref, as the events of the daemon are.
  const openSchedulePageRef = useRef(handleOpenSchedulePage);
  openSchedulePageRef.current = handleOpenSchedulePage;
  useEffect(() => {
    if (reportAskedById === null || !schedulesRead) return;
    const asked = reportAskedById;
    setReportAskedById(null);
    if (schedules.some((schedule) => schedule.id === asked)) openSchedulePageRef.current(asked);
  }, [reportAskedById, schedulesRead, schedules]);

  const handleBackFromSession = () => {
    setSelectedSessionId(null);
    setSelectedRunAt(null);
    setReportAsked(false);
    setReturnView(null);
    if (returnView) setSelectedView(returnView);
  };
  // The events of the daemon arrive in a callback bound once: it reaches the handler of the day by this ref.
  const backFromSessionRef = useRef(handleBackFromSession);
  backFromSessionRef.current = handleBackFromSession;

  // The logo of the rail comes back to the dashboard of the sessions, the default view of the
  // centre: no view of the rail, no project picked, no open session.
  const handleShowDashboard = () => {
    setSelectedSessionId(null);
    setSelectedRunAt(null);
    setReportAsked(false);
    setReturnView(null);
    setSelectedProjectKey(null);
    setSelectedView("session");
  };

  // A view of the rail replaces the page of an open session: no session stays open behind it.
  const showCentreView = (view: Exclude<CentreView, "session">) => {
    setSelectedSessionId(null);
    setSelectedRunAt(null);
    setReturnView(null);
    setSelectedView(view);
  };

  const handleSelectProject = (projectKey: string) => {
    setSelectedProjectKey(projectKey);
    showCentreView("project");
  };

  /** Replaces a project in the list: the tab of the team draws it again with the scope the daemon answered. */
  const handleUpsertProject = (project: ProjectRecord) => {
    setProjects((prev) => upsertById(prev, project));
  };

  /** Opens the settings on a tab, in the shell of the mode the owner works in. */
  const openSettingsOn = (tab: SettingsTab) => {
    setSettingsTab(tab);
    if (resolveExperienceMode(settingsRef.current.experienceMode) === "simple") {
      setSelectedSessionId(null);
      setSelectedRunAt(null);
      setSimpleSection("settings");
    } else {
      showCentreView("settings");
    }
  };

  const handleOpenNewSession = (projectId?: string, initialCwd?: string) => {
    setNewSessionProjectId(projectId);
    setNewSessionInitialCwd(initialCwd);
    setNewSessionOpen(true);
  };

  const handleCreateSession = async (input: CreateSessionInput) => {
    const created = await api.createSession(input);
    setSessions((prev) => upsertById(prev, created, true));
    openSessionPage(created.id);
    void fetchSessionDetail(created.id);
  };

  const handleDiscoverSessions = async () => {
    setSyncing(true);
    try {
      await api.discoverSessions();
      await fetchState();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : trNow("discoveryFailed"));
    } finally {
      setSyncing(false);
    }
  };

  const handleCreateProject = async (input: {
    name?: string;
    path: string;
    defaultAgent?: AgentType;
  }) => {
    const created = await api.createProject({
      name: input.name ?? input.path.split("/").filter(Boolean).pop() ?? input.path,
      path: input.path,
      defaultAgent: input.defaultAgent ?? settingsRef.current.defaultAgent,
    });
    setProjects((prev) => upsertById(prev, created));
  };

  /** Folders added as projects from the view Projets: what the daemon kept stands in the list. */
  const handleAddProjects = async (paths: string[]) => {
    const result = await api.addProjects(paths);
    setProjects((prev) => result.added.reduce((list, project) => upsertById(list, project), prev));
    return result;
  };

  const handleDeleteProject = async (projectId: string) => {
    try {
      await api.deleteProject(projectId);
      setProjects((prev) => prev.filter((p) => p.id !== projectId));
      if (selectedProjectKey === projectId) {
        setSelectedProjectKey(null);
        if (selectedView === "project") showCentreView("assistant");
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : trNow("deleteProjectFailed"));
    }
  };

  // The same deletion from the Simple: the view says the refusal itself, so it is thrown back to it.
  const handleDeleteSimpleProject = async (projectId: string) => {
    await api.deleteProject(projectId);
    setProjects((prev) => prev.filter((p) => p.id !== projectId));
    if (simpleProjectId === projectId) setSimpleProjectId(null);
    if (selectedProjectKey === projectId) {
      setSelectedProjectKey(null);
      if (selectedView === "project") showCentreView("assistant");
    }
    refreshJournal();
  };

  /** Shows the folder of a project in the Finder. The refusal of the daemon goes back to the view, which says it. */
  const handleRevealProject = async (projectId: string) => {
    await api.revealProject(projectId);
  };

  const handleSendSessionMessage = async (
    sessionId: string,
    text: string,
    options?: { skipSkills?: string[] }
  ) => {
    // The daemon expands custom templates and handles built-ins locally.
    if (looksLikeCommand(text)) {
      try {
        const result = await api.runSessionCommand(sessionId, text, options?.skipSkills);
        if (result.handled) {
          // The list of commands is written here, in the language of the interface.
          const language = resolveUiLang(settingsRef.current.language);
          const text =
            result.ok && result.name === "help"
              ? commands
                  .map((command) => {
                    const described = describeCommand(command, (key) => tr(language, key));
                    return `${described.usage}: ${described.description}`;
                  })
                  .join("\n")
              : result.ok
                ? (result.text ?? "")
                : `${trNow("commandFailed")}: ${result.text ?? ""}`;
          setCommandReply({ sessionId, text });
          void fetchSessionDetail(sessionId);
          return;
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : trNow("sendMessageFailed"));
        return;
      }
    }
    setCommandReply(null);
    setSendingBySession((prev) => ({ ...prev, [sessionId]: true }));
    try {
      await api.sendSessionMessage(sessionId, text, options);
      void fetchSessionDetail(sessionId);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : trNow("sendMessageFailed"));
    } finally {
      setSendingBySession((prev) => {
        const next = { ...prev };
        delete next[sessionId];
        return next;
      });
    }
  };

  // Skills of the base: what a search matches, and the ones pinned on the selected session. What an
  // order calls for is asked with the project of the session, so it follows what that project works with.
  const handleSearchSkills = useCallback((query: string) => api.getSkillBase(query).then((res) => res.skills ?? []), []);

  const applyPinnedSkills = useCallback((sessionId: string, change: { pin?: string[]; unpin?: string[] }) => {
    return api.pinSessionSkills(sessionId, change).then((result) => {
      const pinnedSkills = result.session.pinnedSkills ?? [];
      setSessions((prev) => prev.map((item) => (item.id === sessionId ? { ...item, pinnedSkills } : item)));
    });
  }, []);

  const handleGoalAction = async (sessionId: string, action: GoalAction) => {
    setGoalBusy(true);
    try {
      let goal: SessionGoal | null = null;
      switch (action.type) {
        case "set":
          goal = (await api.setSessionGoal(sessionId, action.goal)).goal;
          break;
        case "pause":
          goal = (await api.pauseSessionGoal(sessionId)).goal;
          break;
        case "resume":
          // The daemon keeps the limit; it refuses, with a reason, when the rounds are used up.
          goal = (await api.resumeSessionGoal(sessionId)).goal;
          break;
        case "more": {
          const current = goalBySession[sessionId];
          if (!current) return;
          goal = (await api.resumeSessionGoal(sessionId, { maxRounds: current.maxRounds + 10 })).goal;
          break;
        }
        case "complete":
          goal = (await api.completeSessionGoal(sessionId)).goal;
          break;
        case "delete":
          await api.clearSessionGoal(sessionId);
          break;
      }
      setGoalBySession((prev) => ({ ...prev, [sessionId]: goal }));
      return true;
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : trNow("goalChangeFailed"));
      return false;
    } finally {
      setGoalBusy(false);
    }
  };

  const handleLoadSpill = async (sessionId: string, spillId: string): Promise<string> => {
    const spill = await api.getSessionSpill(sessionId, spillId);
    return spill.content;
  };

  const handleRetrySession = async (sessionId: string, prompt?: string) => {
    setRetryingSessions((prev) => ({ ...prev, [sessionId]: true }));
    try {
      const res = await api.retrySession(sessionId, prompt);
      if (res.session) {
        setSessions((prev) => upsertById(prev, res.session, true));
      }
      if (selectedView === "session" && selectedSessionId === sessionId) {
        void fetchSessionDetail(sessionId);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : trNow("retrySessionFailed"));
    } finally {
      setRetryingSessions((prev) => {
        const next = { ...prev };
        delete next[sessionId];
        return next;
      });
    }
  };

  const handleCancelSession = async (sessionId: string) => {
    try {
      await api.cancelSession(sessionId);
      void fetchSessionDetail(sessionId);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : trNow("cancelSessionFailed"));
    }
  };

  const handleRevealSessionPath = async (sessionId: string, path: string) => {
    try {
      await api.revealSessionPath(sessionId, path);
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      setErrorBanner(/outside/i.test(message) ? trNow("fileOutsideSession") : trNow("fileRevealFailed"));
    }
  };

  const handleCloseSession = async (sessionId: string) => {
    try {
      await api.closeSession(sessionId);
      await fetchState();
      // A session closed from its page leaves the centre: nothing stays open on a closed session.
      if (selectedSessionIdRef.current === sessionId) handleBackFromSession();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : trNow("closeSessionFailed"));
    }
  };

  const handleReopenSession = async (sessionId: string) => {
    try {
      await api.reopenSession(sessionId);
      await fetchState();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : trNow("reopenSessionFailed"));
    }
  };

  const handleArchiveSession = async (sessionId: string) => {
    try {
      await api.archiveSession(sessionId);
      await fetchState();
      if (selectedSessionIdRef.current === sessionId) handleBackFromSession();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : trNow("archiveSessionFailed"));
    }
  };

  /** A session the owner deleted: nothing of it stays in the shell, and its page closes. */
  const forgetSession = (sessionId: string) => {
    setSessions((prev) => prev.filter((session) => session.id !== sessionId));
    setMessagesBySession((prev) => withoutKey(prev, sessionId));
    setDiffBySession((prev) => withoutKey(prev, sessionId));
    setBranchBySession((prev) => withoutKey(prev, sessionId));
    setGoalBySession((prev) => withoutKey(prev, sessionId));
    setUsageBySession((prev) => withoutKey(prev, sessionId));
    setStreamBySession((prev) => withoutKey(prev, sessionId));
    setThinkingBySession((prev) => withoutKey(prev, sessionId));
    setRetryingSessions((prev) => withoutKey(prev, sessionId));
    if (selectedSessionIdRef.current === sessionId) backFromSessionRef.current();
  };

  // The tab that asked shows the reason of a refusal itself: the failure is thrown back to it.
  const handleDeleteSession = async (sessionId: string) => {
    await api.deleteSession(sessionId);
    forgetSession(sessionId);
    refreshJournal();
  };

  const handleResolveApproval = async (approvalId: string, decision: "allow" | "deny") => {
    try {
      await api.resolveApproval(approvalId, decision);
      setApprovals((prev) =>
        prev.map((a) =>
          a.id === approvalId
            ? { ...a, status: decision === "allow" ? "allowed" : "denied" }
            : a
        )
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : trNow("resolveApprovalFailed"));
    }
  };

  const handleSendAssistantMessage = async (text: string, source: "voice" | "text") => {
    setSendingAssistant(true);
    try {
      const reply = await api.sendAssistantMessage({
        text,
        language: settings.language,
        source,
      });
      if (text.trim().toLowerCase() === "/clear") {
        await fetchState();
      } else if (reply.message) {
        setAssistantMessages((prev) => upsertById(prev, reply.message!));
      } else {
        await fetchState();
      }
      void refreshUsage(usageMonth);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : trNow("assistantRequestFailed", { name: settings.assistantName }));
    } finally {
      setSendingAssistant(false);
    }
  };

  const handleDecideProposal = async (proposalId: string, accepted: boolean) => {
    try {
      const res = await api.decidePendingProposal(proposalId, accepted, settingsRef.current.language);
      setPendingProposal(res.proposal ?? null);
      if (res.reply?.message) {
        setAssistantMessages((prev) => upsertById(prev, res.reply.message!));
      } else {
        await fetchState();
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : trNow("assistantRequestFailed", { name: settings.assistantName }));
    }
  };

  const handleChangeExperienceMode = (mode: ExperienceMode) => {
    // The Expert is closed: no other experience is asked for.
    if (!EXPERT_MODE_AVAILABLE) return;
    setSettings((prev) => ({ ...prev, experienceMode: mode }));
    void handleUpdateSettings({ experienceMode: mode });
  };

  const handleScheduleSession = (session: UiSession) => {
    const msgs = messagesBySession[session.id] ?? [];
    const firstUserMsg = msgs.find((m) => m.role === "user" && m.content.trim().length > 0);
    const prompt = firstUserMsg?.content.trim() || session.title?.trim() || session.lastSummary?.trim() || "";
    setSchedulePrefill({
      title: session.title?.trim() || undefined,
      prompt,
      agentType: session.agentType,
      projectId: session.projectId ?? null,
      cwd: session.projectId ? null : session.cwd || null,
      timing: { kind: "daily", time: "09:00" },
      target: "reuse",
    });
    // The phone: the panel of the tasks opens as its page, with the prefill of this session; no
    // section of the Simple and no view of the rail is drawn there.
    if (phoneLayout) {
      setSelectedSessionId(null);
      setSelectedRunAt(null);
      setPhoneTasksOpen(true);
      return;
    }
    if (resolveExperienceMode(settingsRef.current.experienceMode) === "simple") {
      setSelectedSessionId(null);
      setSimpleSection("tasks");
    } else {
      showCentreView("schedules");
    }
  };

  const handleSaveUsageLimits = async (limits: {
    monthlyBudgetUsd: number | null;
    taskCheckInUsd: number | null;
  }) => {
    const res = await api.updateUsageLimits(limits);
    setSettings(res.settings);
    await refreshUsage(usageMonth);
  };

  const handleExportUsageCsv = async (month: string) => {
    try {
      const csv = await api.exportUsageCsv(month);
      downloadTextFile(`thinnytt-usage-${month}.csv`, csv, "text/csv;charset=utf-8");
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : trNow("daemonUnavailable"));
    }
  };

  const handleAddMemoryFact = async (input: { text: string; area: MemoryArea; expiresAt?: string | null }) => {
    const res = await api.addAssistantFactItem(input);
    setAssistantFacts((prev) => [res.fact, ...prev.filter((f) => f.id !== res.fact.id)]);
  };

  const handleUpdateMemoryFact = async (
    id: string,
    patch: { text?: string; area?: MemoryArea; stage?: MemoryStage; expiresAt?: string | null }
  ) => {
    const res = await api.updateAssistantFact(id, patch);
    setAssistantFacts((prev) => prev.map((f) => (f.id === id ? res.fact : f)));
  };

  const handleDeleteMemoryFact = async (id: string) => {
    await api.deleteAssistantFact(id);
    setAssistantFacts((prev) => prev.filter((f) => f.id !== id));
  };

  const handleImportMemoryFacts = async (rawText: string) => {
    const res = await api.importAssistantFacts(rawText);
    setAssistantFacts(res.facts);
    return { added: res.added, skipped: res.skipped, kept: res.kept, projects: res.projects };
  };

  const handleExportMemoryMarkdown = async () => {
    try {
      const md = await api.exportAssistantMemoryMarkdown(uiLang);
      downloadTextFile("thinnytt-memory.md", md, "text/markdown;charset=utf-8");
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : trNow("daemonUnavailable"));
    }
  };

  const handleAddRule = async (input: { text: string; category: RuleCategory }) => {
    const res = await api.addRule(input.text, input.category);
    setRules(res.rules);
  };

  const handleToggleRule = async (id: string, enabled: boolean) => {
    const res = await api.updateRule(id, { enabled });
    setRules(res.rules);
  };

  const handleDeleteRule = async (id: string) => {
    const res = await api.deleteRule(id);
    setRules(res.rules);
  };

  const handleSaveLearnedSkill = async (input: {
    id?: string;
    name: string;
    description: string;
    body: string;
    note?: string;
  }) => {
    const res = await api.saveLearnedSkill(input);
    setLearnedSkills(res.skills);
  };

  const handleRollbackLearnedSkill = async (id: string, version: number) => {
    const res = await api.rollbackLearnedSkill(id, version);
    setLearnedSkills(res.skills);
  };

  const handleDeleteLearnedSkill = async (id: string) => {
    const res = await api.deleteLearnedSkill(id);
    setLearnedSkills(res.skills);
  };

  const handleStopMission = async (missionId: string) => {
    try {
      await api.stopMission(missionId);
      await fetchState();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : trNow("stopMissionFailed"));
    }
  };

  const handleResumeMission = async (missionId: string, opts?: ResumeMissionOptions) => {
    setResumingMissions((prev) => ({ ...prev, [missionId]: true }));
    try {
      const res = await api.resumeMission(missionId, opts);
      if (res.mission) {
        setMissions((prev) => upsertById(prev, res.mission, true));
      } else {
        await fetchState();
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : trNow("resumeMissionFailed"));
    } finally {
      setResumingMissions((prev) => {
        const next = { ...prev };
        delete next[missionId];
        return next;
      });
    }
  };

  const handleUpdateSettings = async (patch: Partial<ThinnySettings>) => {
    const res = await api.updateSettings(patch);
    setSettings(res.settings);
    if (res.agents) {
      setAgents(res.agents);
    }
  };

  // The switch of the subagents: the setting is saved like any other, then the state is read again
  // so every list folds or unfolds its subagents at once.
  const handleShowSubagentsChange = (value: boolean) => {
    void handleUpdateSettings({ subagentsInLists: value }).then(() => fetchState());
  };

  const activeProjectGroup =
    selectedProjectKey ? projectGroups.find((g) => g.key === selectedProjectKey) ?? null : null;

  const lastAssistantReply =
    assistantMessages.length > 0
      ? assistantMessages[assistantMessages.length - 1]?.role === "assistant"
        ? assistantMessages[assistantMessages.length - 1]?.speechText ??
          assistantMessages[assistantMessages.length - 1]?.text
        : null
      : null;

  const schedulesPanelNode = (
    <SchedulesPanel
      goalDefaults={settings}
      schedules={schedules}
      projects={projects}
      defaultAgent={settings.defaultAgent}
      onChanged={refreshSchedules}
      onError={setErrorBanner}
      sessions={listed}
      onOpenSession={handleOpenSessionRun}
      onOpenPage={handleOpenSchedulePage}
      railProjectId={activeProjectGroup?.project?.id ?? null}
      ideas={scheduleIdeas}
      prefill={schedulePrefill}
      onClearPrefill={() => setSchedulePrefill(null)}
    />
  );

  const simpleProjectsNode = (
    <SimpleProjects
      lang={uiLang}
      projects={projects}
      sessions={listed}
      openProjectId={simpleSection === "projects" ? simpleProjectId : null}
      refreshKey={journalRefreshKey}
      journal={simpleJournal.journal}
      error={simpleJournal.error}
      servers={simpleServers}
      listenings={simpleListenings}
      found={simpleFound}
      schedules={schedules}
      onOpenSchedulePage={handleOpenSchedulePage}
      onOpenProject={setSimpleProjectId}
      onBack={() => setSimpleProjectId(null)}
      onSelectSession={(sessionId) => {
        setSelectedSessionId(sessionId);
        setSelectedRunAt(null);
        void fetchSessionDetail(sessionId);
      }}
      onProject={handleUpsertProject}
      agents={agents}
      agentModels={settings.agentModels}
      onOpenSettings={openSettingsOn}
      showSubagents={settings.subagentsInLists}
      onShowSubagentsChange={handleShowSubagentsChange}
      retryingSessions={retryingSessions}
      onResumeSession={handleRetrySession}
      onDeleteSession={handleDeleteSession}
      onCloseSession={handleCloseSession}
      onAddProjects={handleAddProjects}
      onDeleteProject={handleDeleteSimpleProject}
      onRevealProject={handleRevealProject}
    />
  );

  const usagePanelNode = (
    <UsagePanel
      lang={uiLang}
      report={usageReport}
      loading={usageLoading}
      month={usageMonth}
      onChangeMonth={setUsageMonth}
      onSaveLimits={handleSaveUsageLimits}
      onExportCsv={handleExportUsageCsv}
      onOpenSession={handleSelectSession}
    />
  );

  const memoryPanelNode = (
    <MemoryRulesPanel
      lang={uiLang}
      facts={assistantFacts}
      rules={rules}
      learnedSkills={learnedSkills}
      settings={settings}
      importPrompt={importPrompt}
      onAddFact={handleAddMemoryFact}
      onUpdateFact={handleUpdateMemoryFact}
      onDeleteFact={handleDeleteMemoryFact}
      onImportFacts={handleImportMemoryFacts}
      onExportMarkdown={handleExportMemoryMarkdown}
      onUpdateSettings={handleUpdateSettings}
      onAddRule={handleAddRule}
      onToggleRule={handleToggleRule}
      onDeleteRule={handleDeleteRule}
      onSaveLearnedSkill={handleSaveLearnedSkill}
      onRollbackLearnedSkill={handleRollbackLearnedSkill}
      onDeleteLearnedSkill={handleDeleteLearnedSkill}
      onJumpToChat={() => {
        setSelectedSessionId(null);
        setSelectedView("assistant");
        setSimpleSection("chat");
      }}
    />
  );

  const settingsPanelNode = (
    <SettingsPanel
      settings={settings}
      agents={agents}
      projects={projects}
      commandCatalog={catalog}
      hookRevision={hookRevision}
      skillBase={skillBase}
      skillSources={skillSources}
      onSearchSkills={handleSearchSkills}
      tab={settingsTab}
      onTabChange={setSettingsTab}
      onUpdateSettings={handleUpdateSettings}
    />
  );

  // What a view of the rail shows in the centre: the assistant thread, the project view (its journal,
  // then its sessions), scheduled tasks, usage & budget, memory & rules, or the settings.
  const centreContent =
    selectedView === "project" && activeProjectGroup ? (
      <ProjectView
        group={activeProjectGroup}
        refreshKey={journalRefreshKey}
        streamBySession={streamBySession}
        retryingSessions={retryingSessions}
        onSelectSession={handleSelectSession}
        onNewSession={handleOpenNewSession}
        onRetrySession={(id) => handleRetrySession(id)}
        onCloseSession={handleCloseSession}
        onArchiveSession={handleArchiveSession}
        onReopenSession={handleReopenSession}
        onDeleteSession={handleDeleteSession}
        onDeleteProject={handleDeleteProject}
        onProject={handleUpsertProject}
        agents={agents}
        agentModels={settings.agentModels}
        onOpenSettings={openSettingsOn}
        showSubagents={settings.subagentsInLists}
        onShowSubagentsChange={handleShowSubagentsChange}
      />
    ) : selectedView === "assistant" ? (
      <AssistantThread
        slimeState={slimeState}
        settings={settings}
        messages={assistantMessages}
        missions={missions}
        approvals={approvals}
        sending={sendingAssistant}
        resumingMissions={resumingMissions}
        onSendMessage={handleSendAssistantMessage}
        onStopMission={handleStopMission}
        onResumeMission={handleResumeMission}
        onResolveApproval={handleResolveApproval}
        onUpdateSettings={handleUpdateSettings}
        onOpenSettings={() => showCentreView("settings")}
        onSelectSession={handleSelectSession}
        pendingProposal={pendingProposal}
        onDecideProposal={handleDecideProposal}
      />
    ) : selectedView === "schedules" ? (
      schedulesPanelNode
    ) : selectedView === "usage" ? (
      usagePanelNode
    ) : selectedView === "memory" ? (
      memoryPanelNode
    ) : selectedView === "settings" ? (
      settingsPanelNode
    ) : null;

  const centreTitle =
    selectedView === "project" && activeProjectGroup
      ? activeProjectGroup.project?.name ?? activeProjectGroup.name ?? t("projects")
      : selectedView === "assistant"
        ? t("assistantCommandCenter", { name: settings.assistantName })
        : selectedView === "schedules"
          ? t("schedules")
          : selectedView === "usage"
            ? ntr(uiLang, "usageTitle")
            : selectedView === "memory"
              ? ntr(uiLang, "memoryTitle")
              : selectedView === "settings"
                ? t("settings")
                : undefined;

  // What each centre view counts, for the subtitle of the header: the project its sessions,
  // the schedules their tasks, other rail views nothing.
  const centreHeadView: HeadView | undefined =
    selectedView === "project" && activeProjectGroup
      ? {
          kind: "project",
          open: activeProjectGroup.openSessions.length,
          total: activeProjectGroup.allSessions.length,
          running: activeProjectGroup.runningCount,
        }
        : selectedView === "settings"
          ? { kind: "settings" }
          : selectedView === "assistant" || selectedView === "usage" || selectedView === "memory"
            ? { kind: "none" }
            : selectedView === "schedules"
          ? {
              kind: "schedules",
              total: schedules.length,
              active: schedules.filter((schedule) => schedule.enabled).length,
              paused: schedules.filter((schedule) => !schedule.enabled).length,
            }
          : undefined;

  const selectedSession =
    selectedSessionId ? sessions.find((session) => session.id === selectedSessionId) ?? null : null;
  const commands = sessionCommands(catalog, selectedSession?.projectId ?? null);
  // The task that leads to the open session: the one it reuses, or the one of its last run. The
  // one asked from the panel wins when several lead there.
  const selectedSchedule =
    selectedSession && selectedView === "session"
      ? scheduleOfSession(schedules, selectedSession.id, scheduleAskedId)
      : null;
  // The page of the task of the open session, read again each time the daemon writes it.
  const routine = useRoutinePage(selectedSchedule?.id ?? null, routineRevision, uiLang, setErrorBanner);

  // What the composer shows while an order is typed: the stage it names and the model it will run with.
  const stageOf = useMemo(() => {
    const session = selectedSession;
    if (!session) return undefined;
    const project = session.projectId ? (projects.find((item) => item.id === session.projectId) ?? null) : null;
    return (order: string) =>
      stageHintOf(order, {
        agentType: session.agentType,
        sessionModel: session.model ?? null,
        toolModel: settings.agentModels[session.agentType],
        stageModels: project?.stageModels ?? null,
      });
  }, [selectedSession, projects, settings]);

  const bannerNode =
    (errorBanner || wsStatus === "disconnected") && (
      <div className="conn-banner" role="alert">
        <span>{errorBanner ?? t("disconnectedBanner")}</span>
        <div className="conn-banner-actions">
          {errorBanner && wsStatus !== "disconnected" && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setErrorBanner(null)}
            >
              {t("dismiss")}
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              setErrorBanner(null);
              void fetchState();
            }}
          >
            {t("retry")}
          </button>
        </div>
      </div>
    );

  // The single skills of the project of the session: they go with every order of that project.
  const projectSkills = selectedSession?.projectId
    ? (projects.find((item) => item.id === selectedSession.projectId)?.skills?.skills ?? [])
    : [];
  const sessionSkillsProp =
    skillBase.length > 0
      ? {
          base: skillBase,
          auto: settings.skillAutoSelect,
          fromProject: projectSkills,
          // Asked with the project of the session: the answer follows what that project works with.
          onMatch: (order: string) => api.matchSkills(order, selectedSession?.projectId),
          onSearch: handleSearchSkills,
          onPin: selectedSession
            ? (name: string) => applyPinnedSkills(selectedSession.id, { pin: [name] })
            : async () => undefined,
          onUnpin: selectedSession
            ? (name: string) => applyPinnedSkills(selectedSession.id, { unpin: [name] })
            : async () => undefined,
        }
      : undefined;

  // The Simple alone while the Expert is closed, whatever was stored.
  const experienceMode: ExperienceMode = resolveExperienceMode(settings.experienceMode);

  // The page of a session, built once and handed to the Simple shell; the phone asks for it again
  // with the way into the project and without the second Retour (the head owns the way back).
  const sessionPageNode = (opts?: {
    onOpenProject?: (projectId: string) => void;
    withBack?: boolean;
  }) =>
    selectedSession ? (
      <SessionPage
        goalDefaults={settings}
        session={selectedSession}
        schedule={selectedSchedule}
        reportAt={selectedRunAt}
        routine={routine}
        openOnReport={reportAsked}
        onBack={opts?.withBack === false ? undefined : handleBackFromSession}
        onOpenProject={opts?.onOpenProject}
      messages={messagesBySession[selectedSession.id] ?? []}
      approvals={approvals}
      diff={diffBySession[selectedSession.id] ?? ""}
      streamingText={streamBySession[selectedSession.id] ?? ""}
      streamingThinking={thinkingBySession[selectedSession.id] ?? ""}
      retrying={Boolean(retryingSessions[selectedSession.id])}
      sending={Boolean(sendingBySession[selectedSession.id])}
        onSendSessionMessage={handleSendSessionMessage}
        // The microphone of the composer on the Mac alone: the console of the phone draws none.
        voiceLanguage={phoneLayout ? undefined : settings.language}
        onRevealPath={handleRevealSessionPath}
      onCancelSession={handleCancelSession}
      onRetrySession={handleRetrySession}
      onCloseSession={handleCloseSession}
      onReopenSession={handleReopenSession}
      onArchiveSession={handleArchiveSession}
      onResolveApproval={handleResolveApproval}
      goal={goalBySession[selectedSession.id] ?? null}
      usage={usageBySession[selectedSession.id]}
      gitBranch={branchBySession[selectedSession.id] ?? null}
      commands={commands}
      skills={sessionSkillsProp}
      stageOf={stageOf}
      commandReply={commandReply && commandReply.sessionId === selectedSessionId ? commandReply.text : null}
      goalBusy={goalBusy}
      onLoadSpill={handleLoadSpill}
      onGoalAction={handleGoalAction}
      onScheduleSession={handleScheduleSession}
      subagents={subagentsBySession[selectedSession.id] ?? []}
      parent={parentBySession[selectedSession.id] ?? null}
      onOpenSession={(id) => openSessionPage(id)}
        />
      ) : null;

  const simpleSessionContent = sessionPageNode({ withBack: true });

  // The console of a phone: one shell for both experiences, fed with the nodes the shells of the
  // Mac already hold. The pages stack: the project opens over the page of its session and the
  // session stays beneath, the usage opens over the settings. The back control of the head closes
  // the page on top alone; the button of the settings gives way to everything, since the shell
  // shows its own settings page under the `page` prop only when no page stands.
  const phoneClosePages = () => {
    setPhoneProjectKey(null);
    setSelectedSessionId(null);
    setSelectedRunAt(null);
    setPhoneUsageOpen(false);
    setPhoneTasksOpen(false);
  };
  const phoneClosePage = () => {
    if (phoneProjectKey) {
      // The page of the session stays beneath: it comes back when the project is closed.
      setPhoneProjectKey(null);
      return;
    }
    if (selectedSessionId) {
      setSelectedSessionId(null);
      setSelectedRunAt(null);
      return;
    }
    if (phoneUsageOpen) {
      setPhoneUsageOpen(false);
      return;
    }
    setPhoneTasksOpen(false);
  };
  const phoneOpenSession = (sessionId: string) => {
    setSelectedSessionId(sessionId);
    setSelectedRunAt(null);
    setPhoneProjectKey(null);
    void fetchSessionDetail(sessionId);
  };
  const phoneOpenProject = (projectId: string) => {
    setPhoneProjectKey(projectId);
  };
  // The nodes of the phone are built under the switch alone: a render of the Mac builds none of
  // them (the element trees and the search over the project groups stay out of its way).
  const phoneSessionContent = phoneLayout
    ? sessionPageNode({ onOpenProject: phoneOpenProject, withBack: false })
    : null;
  const phoneProjectGroup = phoneLayout && phoneProjectKey
    ? projectGroups.find((group) => group.project?.id === phoneProjectKey) ?? null
    : null;
  const phoneProjectNode = phoneLayout && phoneProjectGroup ? (
    <ProjectView
      group={phoneProjectGroup}
      refreshKey={journalRefreshKey}
      streamBySession={streamBySession}
      retryingSessions={retryingSessions}
      onSelectSession={phoneOpenSession}
      onNewSession={handleOpenNewSession}
      onRetrySession={(id) => handleRetrySession(id)}
      onCloseSession={handleCloseSession}
      onArchiveSession={handleArchiveSession}
      onReopenSession={handleReopenSession}
      onDeleteSession={handleDeleteSession}
      onDeleteProject={handleDeleteProject}
      onProject={handleUpsertProject}
      agents={agents}
      agentModels={settings.agentModels}
      showSubagents={settings.subagentsInLists}
      onShowSubagentsChange={handleShowSubagentsChange}
    />
  ) : null;
  const phonePage = phoneProjectGroup
    ? phoneProjectNode
    : selectedSessionId
      ? phoneSessionContent
      : phoneUsageOpen
        ? usagePanelNode
        : phoneTasksOpen
          ? schedulesPanelNode
          : null;
  // What the back control of the head returns to, said after its word: the page beneath the one
  // on top (the settings return to the tabs, the Assistant by default).
  const phoneBackLabel = phoneProjectGroup
    ? `${t("back")} : ${phoneProjectGroup.project?.name ?? phoneProjectGroup.name}`
    : selectedSessionId
      ? `${t("back")} : ${t("sessions")}`
      : phoneUsageOpen
        ? `${t("back")} : ${t("usageTitle")}`
        : phoneTasksOpen
          ? `${t("back")} : ${t("tasks")}`
          : `${t("back")} : ${t("assistant")}`;
  const phoneNode = phoneLayout ? (
    <PhoneShell
      title={phoneProjectGroup ? phoneProjectGroup.project?.name ?? phoneProjectGroup.name : t("appName")}
      slimeState={slimeState}
      assistant={
        <PhoneAssistant
          settings={settings}
          slimeState={slimeState}
          messages={assistantMessages}
          missions={missions}
          approvals={approvals}
          sending={sendingAssistant}
          resumingMissions={resumingMissions}
          pendingProposal={pendingProposal}
          onSend={handleSendAssistantMessage}
          onDecideProposal={handleDecideProposal}
          onResolveApproval={handleResolveApproval}
          onStopMission={handleStopMission}
          onResumeMission={handleResumeMission}
          onUpdateSettings={handleUpdateSettings}
          onOpenSession={phoneOpenSession}
        />
      }
      sessions={
        <PhoneSessions
          sessions={listed}
          approvals={approvals}
          onOpenSession={phoneOpenSession}
          onResolveApproval={handleResolveApproval}
        />
      }
      tasks={
        <PhoneTasks
          schedules={schedules}
          sessions={listed}
          missions={missions}
          onOpenTasks={() => setPhoneTasksOpen(true)}
        />
      }
      settings={
        <PhoneSettings onOpenUsage={() => setPhoneUsageOpen(true)}>{settingsPanelNode}</PhoneSettings>
      }
      // While a page or the settings is shown, the shell gives the body back through these: the
      // back control closes the page on top, the settings button makes room for its own page.
      onOpenSettings={phoneClosePages}
      page={phonePage}
      onClosePage={phoneClosePage}
      backLabel={phoneBackLabel}
      lang={uiLang}
    />
  ) : null;

  // Both shells draw the chibi the owner chose where they drew the Slime: one provider tells them which.
  return createElement(
    AvatarProvider,
    { avatar: settings.avatar },
    <LangProvider lang={uiLang}>
      {phoneNode ?? (experienceMode === "simple" ? (
        <SimpleWorkspace
          lang={uiLang}
          settings={settings}
          slimeState={slimeState}
          projects={projects}
          sessions={listed}
          approvals={approvals}
          missions={missions}
          assistantMessages={assistantMessages}
          schedules={schedules}
          computerUseSteps={computerUseSteps}
          pendingProposal={pendingProposal}
          usageReport={usageReport}
          sendingAssistant={sendingAssistant}
          resumingMissions={resumingMissions}
          section={simpleSection}
          selectedSessionId={selectedSessionId}
          banner={bannerNode}
          tasksContent={schedulesPanelNode}
          usageContent={usagePanelNode}
          memoryContent={memoryPanelNode}
          projectsContent={simpleProjectsNode}
          settingsContent={settingsPanelNode}
          sessionContent={simpleSessionContent}
          onChangeSection={(nextSection) => {
            setSelectedSessionId(null);
            setSelectedRunAt(null);
            // Another section of the Simple closes the journal that was open.
            setSimpleProjectId(null);
            setSimpleSection(nextSection);
          }}
          onChangeMode={handleChangeExperienceMode}
          onOpenSettingsTab={openSettingsOn}
          onToggleLanguage={(nextLang) => void handleUpdateSettings({ language: nextLang })}
          onChangeApprovals={(nextApprovals) => void handleUpdateSettings({ agentApprovals: nextApprovals })}
          onSendAssistant={handleSendAssistantMessage}
          onDecideProposal={handleDecideProposal}
          onResolveApproval={handleResolveApproval}
          onOpenSession={(sessionId) => {
            setSelectedSessionId(sessionId);
            setSelectedRunAt(null);
            void fetchSessionDetail(sessionId);
          }}
          onBackFromSession={() => {
            setSelectedSessionId(null);
            setSelectedRunAt(null);
          }}
          onCancelSession={handleCancelSession}
          onRetrySession={(id) => handleRetrySession(id)}
          onStopMission={handleStopMission}
          onResumeMission={handleResumeMission}
        />
      ) : (
        <ConsoleShell
          projectGroups={projectGroups}
          sessions={sessions}
          selectedProjectKey={selectedProjectKey}
          selectedSessionId={selectedSessionId}
          onBackFromSession={handleBackFromSession}
          onShowDashboard={handleShowDashboard}
          selectedSchedule={selectedSchedule}
          selectedRunAt={selectedRunAt}
          streamBySession={streamBySession}
          thinkingBySession={thinkingBySession}
          slimeState={slimeState}
          messagesBySession={messagesBySession}
          approvals={approvals}
          diffBySession={diffBySession}
          gitBranchBySession={branchBySession}
          retryingSessions={retryingSessions}
          sendingAssistant={sendingAssistant}
          lang={uiLang}
          dashboardTheme={settings.dashboardTheme ?? "simple"}
          onDashboardTheme={(dashboardTheme) => void handleUpdateSettings({ dashboardTheme })}
          experienceMode={experienceMode}
          onExperienceMode={EXPERT_MODE_AVAILABLE ? handleChangeExperienceMode : undefined}
          syncing={syncing}
          lastAssistantReply={lastAssistantReply}
          voiceLanguage={settings.language}
          assistantName={settings.assistantName}
          centreContent={centreContent}
          centreTitle={centreTitle}
          centreHeadView={centreHeadView}
          computerUseSteps={computerUseSteps}
          onClearComputerUseSteps={async () => {
            setComputerUseSteps([]);
            try {
              await api.clearComputerUseSteps();
            } catch {
              // Keep cleared locally
            }
          }}
          banner={bannerNode}
          onSelectProject={handleSelectProject}
          onSelectSession={handleSelectSession}
          onRetrySession={(id) => handleRetrySession(id)}
          onCloseSession={(id) => handleCloseSession(id)}
          onArchiveSession={(id) => handleArchiveSession(id)}
          onReopenSession={(id) => handleReopenSession(id)}
          onCancelSession={handleCancelSession}
          onResolveApproval={handleResolveApproval}
          onOpenNewSession={(projectId, initialCwd) =>
            handleOpenNewSession(projectId, initialCwd)
          }
          onSelectSettings={() => showCentreView("settings")}
          settingsActive={selectedView === "settings"}
          onOpenSettingsTab={openSettingsOn}
          onSelectAssistant={() => showCentreView("assistant")}
          assistantActive={selectedView === "assistant"}
          onSelectSchedules={() => showCentreView("schedules")}
          schedulesActive={selectedView === "schedules"}
          onSelectUsage={() => showCentreView("usage")}
          usageActive={selectedView === "usage"}
          onSelectMemory={() => showCentreView("memory")}
          memoryActive={selectedView === "memory"}
          onScheduleSession={handleScheduleSession}
          searchQuery={searchQuery}
          searchResults={searchResults}
          onSearchChange={setSearchQuery}
          selectedGoal={selectedSession ? goalBySession[selectedSession.id] ?? null : null}
          selectedUsage={selectedSession ? usageBySession[selectedSession.id] : undefined}
          commands={commands}
          skills={sessionSkillsProp}
          stageOf={stageOf}
          commandReply={commandReply && commandReply.sessionId === selectedSessionId ? commandReply.text : null}
          goalBusy={goalBusy}
          onLoadSpill={handleLoadSpill}
          onGoalAction={handleGoalAction}
          onSubmitAssistant={handleSendAssistantMessage}
          onDiscoverSessions={() => {
            void handleDiscoverSessions();
          }}
          onSendSessionMessage={handleSendSessionMessage}
          onRevealSessionPath={handleRevealSessionPath}
          sendingBySession={sendingBySession}
          onCreateProject={handleCreateProject}
        />
      ))}

      {newSessionOpen && (
        <NewSessionPanel
          projects={projects}
          // The default agent the daemon found: when it is missing and the built-in agent stands
          // ready, a new session starts with the built-in agent.
          defaultAgent={effectiveDefaultAgent(settings.defaultAgent, agents)}
          agentModels={settings.agentModels}
          initialProjectId={newSessionProjectId}
          initialCwd={newSessionInitialCwd}
          onClose={() => setNewSessionOpen(false)}
          onCreate={handleCreateSession}
          onOpenSettings={() => openSettingsOn("agents")}
        />
      )}
    </LangProvider>,
  );
};
