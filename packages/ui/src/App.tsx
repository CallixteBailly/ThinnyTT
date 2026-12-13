import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_SETTINGS,
  buildSlimeState,
  type AgentAvailability,
  type AgentType,
  type ApprovalRequest,
  type BaseSkill,
  type ComputerUseStepEvent,
  type DaemonSnapshot,
  type JarvisMessage,
  type JarvisMission,
  type ProjectRecord,
  type ScheduleRecord,
  type SearchResult,
  type ServerEvent,
  type SessionGoal,
  type SessionMessage,
  type SessionStreamDelta,
  type SessionUsageSummary,
  type SkillSourceInfo,
  type SlimeStatePayload,
  type ThinnySettings,
} from "@thinnytt/shared";
import {
  api,
  connectDaemonEvents,
  getInitialSessionIdFromUrl,
  initSessionTokenFromUrl,
  isNativeShellAvailable,
  speakInBrowser,
  type CreateSessionInput,
  type ResumeMissionOptions,
  type SessionCommandDescriptor,
  type UiDaemonSnapshot,
  type UiSession,
} from "./api";
import { buildProjectGroups } from "./projectUtils";
import { LangProvider, resolveUiLang, tr, type TKey } from "./i18n";
import type { HeadView } from "./headSubtitle";
import { webSpeaksJarvisReplies } from "./voice-speak";
import { ConsoleShell } from "./components/ConsoleShell";
import { JarvisThread } from "./components/JarvisThread";
import { ProjectTable } from "./components/ProjectTable";
import { NewSessionPanel } from "./components/NewSessionPanel";
import { SchedulesPanel } from "./components/SchedulesPanel";
import { SettingsPanel } from "./components/SettingsPanel";
import type { GoalAction } from "./components/SessionPage";
import { looksLikeCommand } from "./components/chat/commands";
import { describeCommand } from "./components/chat/FollowUpComposer";

function upsertById<T extends { id: string }>(list: T[], item: T, prepend = false): T[] {
  const index = list.findIndex((existing) => existing.id === item.id);
  if (index >= 0) {
    const next = list.slice();
    next[index] = item;
    return next;
  }
  return prepend ? [item, ...list] : [...list, item];
}

function withoutKey(map: Record<string, string>, key: string): Record<string, string> {
  if (!(key in map)) return map;
  const next = { ...map };
  delete next[key];
  return next;
}

/** Upper bound for a live buffer, so a runaway agent cannot grow the console without limit. */
const LIVE_BUFFER_MAX_CHARS = 200_000;

/** The search waits for a pause in typing before asking the daemon. */
const SEARCH_DEBOUNCE_MS = 200;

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

type CentreView = "jarvis" | "session" | "project" | "schedules";

export const App: React.FC = () => {
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [sessions, setSessions] = useState<UiSession[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [missions, setMissions] = useState<JarvisMission[]>([]);
  const [jarvisMessages, setJarvisMessages] = useState<JarvisMessage[]>([]);
  const [settings, setSettings] = useState<ThinnySettings>(DEFAULT_SETTINGS);
  const [slimeState, setSlimeState] = useState<SlimeStatePayload>(INITIAL_SLIME_STATE);
  const [agents, setAgents] = useState<AgentAvailability[]>([]);
  const [computerUseSteps, setComputerUseSteps] = useState<ComputerUseStepEvent[]>([]);
  const [schedules, setSchedules] = useState<ScheduleRecord[]>([]);
  const [commands, setCommands] = useState<SessionCommandDescriptor[]>([]);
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

  const initialSessionId = getInitialSessionIdFromUrl();
  // The dashboard is the default view; a session named in the address opens on its page.
  const [selectedView, setSelectedView] = useState<CentreView>("session");
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(initialSessionId);
  const selectedSessionIdRef = useRef<string | null>(initialSessionId);
  selectedSessionIdRef.current = selectedSessionId;
  // The last view of the rail a session page was opened from (the schedules, the Jarvis thread,
  // a project): Retour brings the reader back there, else to the dashboard. A session opened from
  // the list while another page shows keeps it.
  const [returnView, setReturnView] = useState<Exclude<CentreView, "session"> | null>(null);
  const [selectedProjectKey, setSelectedProjectKey] = useState<string | null>(null);

  const [newSessionOpen, setNewSessionOpen] = useState(false);
  const [newSessionProjectId, setNewSessionProjectId] = useState<string | undefined>(undefined);
  const [newSessionInitialCwd, setNewSessionInitialCwd] = useState<string | undefined>(undefined);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [wsStatus, setWsStatus] = useState<"connecting" | "connected" | "disconnected">("connecting");
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [sendingJarvis, setSendingJarvis] = useState(false);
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
    setJarvisMessages(snapshot.jarvisMessages ?? []);
    if (snapshot.settings) setSettings(snapshot.settings);
    if (snapshot.slimeState) setSlimeState(snapshot.slimeState);
    if (snapshot.agents) setAgents(snapshot.agents);
    if (Array.isArray(snapshot.computerUseSteps)) {
      setComputerUseSteps(snapshot.computerUseSteps);
    }
    if (Array.isArray(snapshot.schedules)) {
      setSchedules(snapshot.schedules);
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
      setSchedules(await api.listSchedules());
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : trNow("daemonUnavailable"));
    }
  }, [trNow]);

  const fetchSessionDetail = useCallback(async (sessionId: string) => {
    try {
      const detail = await api.getSessionDetail(sessionId);
      setSessions((prev) => upsertById(prev, detail.session, true));
      setMessagesBySession((prev) => ({ ...prev, [sessionId]: detail.messages }));
      setDiffBySession((prev) => ({ ...prev, [sessionId]: detail.diff }));
      setBranchBySession((prev) => ({ ...prev, [sessionId]: detail.gitBranch }));
      setGoalBySession((prev) => ({ ...prev, [sessionId]: detail.goal }));
      setUsageBySession((prev) => ({ ...prev, [sessionId]: detail.usage }));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : trNow("sessionDetailFailed"));
    }
  }, [trNow]);

  useEffect(() => {
    initSessionTokenFromUrl();
    void fetchState();
    // The commands the daemon runs itself change only with the daemon: read them once.
    void api.listCommands().then(
      (list) => setCommands(list),
      () => undefined
    );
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
      },
      onEvent: (event: ServerEvent) => {
        switch (event.type) {
          case "snapshot":
            applySnapshot(event.payload);
            break;
          case "project.updated":
            setProjects((prev) => upsertById(prev, event.payload));
            break;
          case "project.deleted":
            setProjects((prev) => prev.filter((p) => p.id !== event.payload.id));
            break;
          case "session.updated": {
            const updated = event.payload as UiSession;
            setSessions((prev) => upsertById(prev, updated, true));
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
          case "session.goal.updated":
            setGoalBySession((prev) => ({ ...prev, [event.payload.sessionId]: event.payload.goal }));
            break;
          case "schedule.updated":
            setSchedules((prev) => upsertById(prev, event.payload));
            break;
          case "schedule.deleted":
            setSchedules((prev) => prev.filter((schedule) => schedule.id !== event.payload.id));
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
          case "jarvis.message":
            setJarvisMessages((prev) => upsertById(prev, event.payload));
            break;
          case "jarvis.mission_updated":
            setMissions((prev) => upsertById(prev, event.payload, true));
            break;
          case "jarvis.speak": {
            // In the native shell the shell itself speaks this event (once); the page only
            // speaks in a plain browser, where it is the only listener.
            const current = settingsRef.current;
            if (webSpeaksJarvisReplies(current, isNativeShellAvailable())) {
              speakInBrowser(event.payload.speechText || event.payload.text, event.payload.language);
            }
            break;
          }
          case "slime.state":
            setSlimeState(event.payload);
            break;
          case "settings.updated":
            setSettings(event.payload);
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
  }, [applySnapshot, fetchState, fetchSessionDetail]);

  useEffect(() => {
    if (selectedView === "session" && selectedSessionId) {
      void fetchSessionDetail(selectedSessionId);
    }
  }, [selectedView, selectedSessionId, fetchSessionDetail]);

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
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setNewSessionOpen(false);
        setSettingsOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const projectGroups = useMemo(
    () => buildProjectGroups(projects, sessions, branchBySession),
    [projects, sessions, branchBySession]
  );

  // A session opens on its page, which replaces the centre; the page keeps the view it came from.
  // A launch of a task opens it on the run of that launch.
  const [selectedRunAt, setSelectedRunAt] = useState<string | null>(null);
  const openSessionPage = (sessionId: string, launchedAt: string | null = null) => {
    if (selectedView !== "session") setReturnView(selectedView);
    setSelectedSessionId(sessionId);
    setSelectedRunAt(launchedAt);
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

  const handleBackFromSession = () => {
    setSelectedSessionId(null);
    setSelectedRunAt(null);
    setReturnView(null);
    if (returnView) setSelectedView(returnView);
  };

  // The logo of the rail comes back to the dashboard of the sessions, the default view of the
  // centre: no view of the rail, no project picked, no open session.
  const handleShowDashboard = () => {
    setSelectedSessionId(null);
    setSelectedRunAt(null);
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

  const handleDeleteProject = async (projectId: string) => {
    try {
      await api.deleteProject(projectId);
      setProjects((prev) => prev.filter((p) => p.id !== projectId));
      if (selectedProjectKey === projectId) {
        setSelectedProjectKey(null);
        if (selectedView === "project") showCentreView("jarvis");
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : trNow("deleteProjectFailed"));
    }
  };

  const handleSendSessionMessage = async (
    sessionId: string,
    text: string,
    options?: { skipSkills?: string[] }
  ) => {
    // A slash command goes to the daemon, which answers at once without a model turn.
    if (looksLikeCommand(text)) {
      try {
        const result = await api.runSessionCommand(sessionId, text);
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

  // Skills of the base: what an order calls for, what a search matches, and the ones pinned on the selected session.
  const handleMatchSkills = useCallback((order: string) => api.matchSkills(order), []);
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
          goal = (await api.setSessionGoal(sessionId, { objective: action.objective })).goal;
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
          goal = (await api.resumeSessionGoal(sessionId, current.maxRounds + 10)).goal;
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
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : trNow("goalChangeFailed"));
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

  const handleSendJarvisMessage = async (text: string, source: "voice" | "text") => {
    setSendingJarvis(true);
    try {
      const reply = await api.sendJarvisMessage({
        text,
        language: settings.language,
        source,
      });
      // The reply is spoken by the `jarvis.speak` event (shell or browser), never from here as
      // well: speaking twice made the shell cut its rendering and start the reply again.
      if (reply.message) {
        setJarvisMessages((prev) => upsertById(prev, reply.message!));
      } else {
        await fetchState();
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : trNow("jarvisRequestFailed", { name: settings.assistantName }));
    } finally {
      setSendingJarvis(false);
    }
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

  const activeProjectGroup =
    selectedProjectKey ? projectGroups.find((g) => g.key === selectedProjectKey) ?? null : null;

  const lastJarvisReply =
    jarvisMessages.length > 0
      ? jarvisMessages[jarvisMessages.length - 1]?.role === "jarvis"
        ? jarvisMessages[jarvisMessages.length - 1]?.speechText ??
          jarvisMessages[jarvisMessages.length - 1]?.text
        : null
      : null;

  // What a view of the rail shows in the centre: the Jarvis thread, the project table, or the
  // scheduled tasks. Without such a view the centre is the dashboard, or the page of the open session.
  const centreContent =
    selectedView === "project" && activeProjectGroup ? (
      <ProjectTable
        group={activeProjectGroup}
        streamBySession={streamBySession}
        retryingSessions={retryingSessions}
        onSelectSession={handleSelectSession}
        onNewSession={handleOpenNewSession}
        onRetrySession={(id) => handleRetrySession(id)}
        onCloseSession={handleCloseSession}
        onArchiveSession={handleArchiveSession}
        onReopenSession={handleReopenSession}
        onDeleteProject={handleDeleteProject}
      />
    ) : selectedView === "jarvis" ? (
      <JarvisThread
        slimeState={slimeState}
        settings={settings}
        messages={jarvisMessages}
        missions={missions}
        approvals={approvals}
        sending={sendingJarvis}
        resumingMissions={resumingMissions}
        onSendMessage={handleSendJarvisMessage}
        onStopMission={handleStopMission}
        onResumeMission={handleResumeMission}
        onResolveApproval={handleResolveApproval}
        onUpdateSettings={handleUpdateSettings}
        onOpenSettings={() => setSettingsOpen(true)}
        onSelectSession={handleSelectSession}
      />
    ) : selectedView === "schedules" ? (
      <SchedulesPanel
        schedules={schedules}
        projects={projects}
        defaultAgent={settings.defaultAgent}
        onChanged={refreshSchedules}
        onError={setErrorBanner}
        sessions={sessions}
        // A row of the history opens the report of its own run.
        onOpenSession={handleOpenSessionRun}
        // The creation form of a task opens on the project picked in the rail.
        railProjectId={activeProjectGroup?.project?.id ?? null}
      />
    ) : null;

  const centreTitle =
    selectedView === "project" && activeProjectGroup
      ? activeProjectGroup.project?.name ?? activeProjectGroup.name ?? t("projects")
      : selectedView === "jarvis"
        ? t("jarvisCommandCenter", { name: settings.assistantName })
        : selectedView === "schedules"
          ? t("schedules")
          : undefined;

  // What each centre view counts, for the subtitle of the header: the project its sessions,
  // the schedules their tasks, the Jarvis thread nothing.
  const centreHeadView: HeadView | undefined =
    selectedView === "project" && activeProjectGroup
      ? {
          kind: "project",
          open: activeProjectGroup.openSessions.length,
          total: activeProjectGroup.allSessions.length,
          running: activeProjectGroup.runningCount,
        }
      : selectedView === "jarvis"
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
  // The task that leads to the open session: the one it reuses, or the one of its last run.
  const selectedSchedule =
    selectedSession && selectedView === "session"
      ? (schedules.find(
          (schedule) => schedule.lastSessionId === selectedSession.id || schedule.sessionId === selectedSession.id
        ) ?? null)
      : null;

  return (
    <LangProvider lang={uiLang}>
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
        sendingJarvis={sendingJarvis}
        lang={uiLang}
        dashboardTheme={settings.dashboardTheme ?? "simple"}
        onDashboardTheme={(dashboardTheme) => void handleUpdateSettings({ dashboardTheme })}
        syncing={syncing}
        lastJarvisReply={lastJarvisReply}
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
        banner={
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
          )
        }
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
        onOpenSettings={() => setSettingsOpen(true)}
        onSelectJarvis={() => showCentreView("jarvis")}
        jarvisActive={selectedView === "jarvis"}
        onSelectSchedules={() => showCentreView("schedules")}
        schedulesActive={selectedView === "schedules"}
        searchQuery={searchQuery}
        searchResults={searchResults}
        onSearchChange={setSearchQuery}
        selectedGoal={selectedSession ? goalBySession[selectedSession.id] ?? null : null}
        selectedUsage={selectedSession ? usageBySession[selectedSession.id] : undefined}
        commands={commands}
        skills={
          skillBase.length > 0
            ? {
                base: skillBase,
                auto: settings.skillAutoSelect,
                onMatch: handleMatchSkills,
                onSearch: handleSearchSkills,
                onPin: selectedSession
                  ? (name: string) => applyPinnedSkills(selectedSession.id, { pin: [name] })
                  : async () => undefined,
                onUnpin: selectedSession
                  ? (name: string) => applyPinnedSkills(selectedSession.id, { unpin: [name] })
                  : async () => undefined,
              }
            : undefined
        }
        commandReply={commandReply && commandReply.sessionId === selectedSessionId ? commandReply.text : null}
        goalBusy={goalBusy}
        onLoadSpill={handleLoadSpill}
        onGoalAction={handleGoalAction}
        onSubmitJarvis={handleSendJarvisMessage}
        onDiscoverSessions={() => {
          void handleDiscoverSessions();
        }}
        onSendSessionMessage={handleSendSessionMessage}
        onRevealSessionPath={handleRevealSessionPath}
        sendingBySession={sendingBySession}
        onCreateProject={handleCreateProject}
      />

      {newSessionOpen && (
        <NewSessionPanel
          projects={projects}
          defaultAgent={settings.defaultAgent}
          agentModels={settings.agentModels}
          initialProjectId={newSessionProjectId}
          initialCwd={newSessionInitialCwd}
          onClose={() => setNewSessionOpen(false)}
          onCreate={handleCreateSession}
        />
      )}

      {settingsOpen && (
        <SettingsPanel
          settings={settings}
          agents={agents}
          projects={projects}
          skillBase={skillBase}
          skillSources={skillSources}
          onSearchSkills={handleSearchSkills}
          onClose={() => setSettingsOpen(false)}
          onSave={handleUpdateSettings}
        />
      )}
    </LangProvider>
  );
};
