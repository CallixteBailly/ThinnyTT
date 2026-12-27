import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_ASSISTANT_NAME,
  EXPERT_MODE_AVAILABLE,
  isReadOnlyAgent,
  isSessionVisibleInSlime,
  plainExcerpt,
  type ApprovalRequest,
  type ComputerUseStepEvent,
  type ExperienceMode,
  type AssistantMessage,
  type AssistantMission,
  type PendingProposal,
  type ProjectRecord,
  type ResolvedLanguage,
  type ScheduleRecord,
  type SlimeStatePayload,
  type ThinnySettings,
  type UsageReport,
  withoutEmojiMarkdown,
  type AgentApprovals,
} from "@thinnytt/shared";
import {
  speakViaShellOrBrowser,
  startVoiceCapture,
  stopSpeakingViaShellOrBrowser,
  type ResumeMissionOptions,
  type UiSession,
  type VoiceSessionController,
} from "../api";
import { AGENT_LABELS, statusLabel, formatRelativeTime, sessionSummaryLine } from "../projectUtils";
import { failureLine } from "../failureLine";
import { tr, type UiLang } from "../i18n";
import { Chibi } from "./Chibi";
import { ApprovalsModeSwitch } from "./ApprovalsModeSwitch";
import { batchStillRunning } from "../stoppedRun";
import { useDotPulse } from "../elementMotion";
import { buildStarterCards, chatSlashCommands, ntr } from "../nodStrings";
import { IconClock, IconFolder, IconMic, IconSend, IconSettings, IconSpeaker } from "./Icons";
import {
  IconChart,
  IconChat,
  IconMemory,
  IconSidebar,
  IconSliders,
  IconSpark,
} from "./NodIcons";
import { ChatMarkdown } from "./chat/ChatMarkdown";
import { CopyButton } from "./chat/MessageActions";
import { formatClock } from "./chat/transcript";
import { LiveLine } from "./LiveLine";
import { InlineApprovalCard, ProposalCard } from "./ProposalCard";
import { ReadinessNotice } from "./settings/ReadinessPane";
import type { SettingsTab } from "./settings/settingsNav";
import { TaskChip, TaskStack, taskChipState } from "./TaskStack";
import { formatUsd } from "./UsagePanel";

export type SimpleSection = "chat" | "projects" | "tasks" | "usage" | "memory" | "settings";

export interface SimpleWorkspaceProps {
  lang: UiLang;
  settings: ThinnySettings;
  slimeState: SlimeStatePayload;
  projects: readonly ProjectRecord[];
  sessions: readonly UiSession[];
  approvals: readonly ApprovalRequest[];
  missions: readonly AssistantMission[];
  assistantMessages: readonly AssistantMessage[];
  schedules: readonly ScheduleRecord[];
  computerUseSteps: readonly ComputerUseStepEvent[];
  pendingProposal: PendingProposal | null;
  usageReport: UsageReport | null;
  sendingAssistant: boolean;
  resumingMissions: Record<string, boolean>;
  section: SimpleSection;
  selectedSessionId: string | null;
  banner?: React.ReactNode;
  tasksContent: React.ReactNode;
  usageContent: React.ReactNode;
  memoryContent: React.ReactNode;
  /** The projects and the journal of the one that is open. */
  projectsContent: React.ReactNode;
  /** The settings of the console: the last section, the one the sidebar foot opens. */
  settingsContent: React.ReactNode;
  sessionContent: React.ReactNode;
  onChangeSection: (section: SimpleSection) => void;
  onChangeMode: (mode: ExperienceMode) => void;
  /** Opens a page of the settings (the notice of readiness and its fixes go through it). */
  onOpenSettingsTab?: (tab: SettingsTab) => void;
  /** Whether the Expert is open. While it is closed, the Simple draws neither its switch nor its Expert button. */
  expertModeAvailable?: boolean;
  onToggleLanguage: (lang: UiLang) => void;
  /** Changes the mode of authorization of the agents: one setting, read at the start of each turn. */
  onChangeApprovals: (mode: AgentApprovals) => void;
  onSendAssistant: (text: string, source: "voice" | "text") => Promise<void>;
  onDecideProposal: (id: string, accepted: boolean) => Promise<void>;
  onResolveApproval: (id: string, decision: "allow" | "deny") => Promise<void>;
  onOpenSession: (sessionId: string) => void;
  onBackFromSession: () => void;
  onCancelSession: (sessionId: string) => Promise<void>;
  onRetrySession: (sessionId: string) => Promise<void>;
  onStopMission: (missionId: string) => Promise<void>;
  onResumeMission: (missionId: string, opts?: ResumeMissionOptions) => Promise<void>;
}

/**
 * Simple & Ludique experience mode (inspired by Nod's calm, chat-first workspace):
 * friendly collapsible sidebar, Slime companion, clickable starter cards, playful LiveLine,
 * docked TaskStack bar, inline confirmation/approval cards, and slash autocomplete.
 */
export const SimpleWorkspace: React.FC<SimpleWorkspaceProps> = ({
  lang,
  settings,
  slimeState,
  projects,
  sessions,
  approvals,
  missions,
  assistantMessages,
  schedules,
  computerUseSteps,
  pendingProposal,
  usageReport,
  sendingAssistant,
  resumingMissions,
  section,
  selectedSessionId,
  banner,
  tasksContent,
  usageContent,
  memoryContent,
  projectsContent,
  settingsContent,
  sessionContent,
  onChangeSection,
  onChangeMode,
  onOpenSettingsTab,
  expertModeAvailable = EXPERT_MODE_AVAILABLE,
  onToggleLanguage,
  onChangeApprovals,
  onSendAssistant,
  onDecideProposal,
  onResolveApproval,
  onOpenSession,
  onBackFromSession,
  onCancelSession,
  onRetrySession,
  onStopMission,
  onResumeMission,
}) => {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [input, setInput] = useState("");
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const voiceRef = useRef<VoiceSessionController | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const openListRef = useRef<HTMLUListElement | null>(null);
  const threadRef = useRef<HTMLDivElement | null>(null);

  const assistantName = settings.assistantName || DEFAULT_ASSISTANT_NAME;

  const openSessions = useMemo(
    () => sessions.filter(isSessionVisibleInSlime),
    [sessions],
  );
  // In the view of the tasks, the dot of an open session announces its change of state.
  useDotPulse(openListRef);
  const runningSessions = useMemo(
    () => openSessions.filter((s) => s.status === "running"),
    [openSessions],
  );
  const pendingApprovals = useMemo(
    () => approvals.filter((a) => a.status === "pending"),
    [approvals],
  );
  const activeMissions = useMemo(
    () => missions.filter((m) => m.status === "running" || m.status === "planning" || m.status === "waiting_human"),
    [missions],
  );
  // In the thread, the dot of a mission card announces its change of state the same way.
  useDotPulse(threadRef);
  const starterCards = useMemo(
    () => buildStarterCards(lang, projects[0]?.name ?? null),
    [lang, projects],
  );

  const slashSuggestions = useMemo(() => {
    const trimmed = input.trim();
    if (!trimmed.startsWith("/")) return [];
    const lower = trimmed.toLowerCase();
    return chatSlashCommands(lang).filter((item) => item.command.startsWith(lower));
  }, [input, lang]);
  // The menu of the commands walks with the keyboard: up and down, Tab completes the name, Enter
  // runs a complete name, Escape closes it until the text changes.
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const slashOpen = slashSuggestions.length > 0 && !slashDismissed;
  const slashItem = slashOpen ? slashSuggestions[slashIndex] ?? slashSuggestions[0] : null;

  const slashKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!slashOpen || !slashItem) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSlashIndex((i) => (i + 1) % slashSuggestions.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSlashIndex((i) => (i - 1 + slashSuggestions.length) % slashSuggestions.length);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setSlashDismissed(true);
    } else if (e.key === "Tab" || e.key === "Enter") {
      e.preventDefault();
      if (e.key === "Enter" && input.trim().toLowerCase() === slashItem.command.toLowerCase()) {
        void sendText(slashItem.command, "text");
      } else {
        setInput(slashItem.command);
      }
    }
  };

  useEffect(() => {
    return () => {
      voiceRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    if (section === "chat" && !selectedSessionId) {
      endRef.current?.scrollIntoView({ behavior: "auto" });
    }
  }, [assistantMessages.length, pendingProposal?.id, section, selectedSessionId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
        if (e.key === "1") {
          e.preventDefault();
          onBackFromSession();
          onChangeSection("chat");
        } else if (e.key === "2") {
          e.preventDefault();
          onBackFromSession();
          onChangeSection("tasks");
        } else if (e.key === "3") {
          e.preventDefault();
          onBackFromSession();
          onChangeSection("usage");
        } else if (e.key === "4") {
          e.preventDefault();
          onBackFromSession();
          onChangeSection("memory");
        } else if (e.key.toLowerCase() === "b") {
          e.preventDefault();
          setSidebarCollapsed((v) => !v);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBackFromSession, onChangeSection]);

  const sendText = async (text: string, source: "voice" | "text" = "text") => {
    const clean = text.trim();
    if (!clean || sendingAssistant) return;
    setInput("");
    setVoiceError("");
    await onSendAssistant(clean, source);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendText(input, "text");
  };

  const toggleVoice = () => {
    if (listening) {
      voiceRef.current?.stop();
      voiceRef.current = null;
      setListening(false);
      setVoiceError("");
      return;
    }
    stopSpeakingViaShellOrBrowser();
    setVoiceError("");
    setListening(true);
    voiceRef.current = startVoiceCapture({
      language: settings.language,
      onPartial: (partial) => setInput(partial),
      onFinal: (finalText) => {
        setListening(false);
        voiceRef.current = null;
        void sendText(finalText, "voice");
      },
      onError: (msg) => {
        setVoiceError(msg);
        setListening(false);
        voiceRef.current = null;
      },
      onEnd: () => {
        setListening(false);
        voiceRef.current = null;
      },
    });
  };

  const tasksBadgeCount = runningSessions.length + pendingApprovals.length + activeMissions.length;
  // A batch of Computer Use runs: the live line wakes for it, even with no session of its own.
  // A running step older than two minutes no longer counts: the daemon is gone.
  const batchRunning = computerUseSteps.some((step) => batchStillRunning(step, Date.now()));
  const liveActive = sendingAssistant || runningSessions.length > 0 || activeMissions.length > 0 || batchRunning;
  const showSessionPage = Boolean(selectedSessionId);

  return (
    <div className="nod-shell">
      {banner}
      <ReadinessNotice lang={lang} onOpenSettingsTab={onOpenSettingsTab} />

      <div className={`nod-layout${sidebarCollapsed ? " is-collapsed" : ""}`}>
        {!sidebarCollapsed && (
          <aside className="nod-sidebar" aria-label={assistantName}>
            <div className="nod-sidebar-top">
              <div className="nod-brand">
                {/* Under the top of the window: it says its phrase beside itself, in the height of the row. */}
                <Chibi mood={slimeState.mood} listening={listening} live sayWhere="beside" />
                <div className="nod-brand-copy">
                  <b>{assistantName}</b>
                  {(() => {
                    const activeCount = schedules.filter((s) => s.enabled).length;
                    const unit =
                      lang === "fr"
                        ? activeCount === 1
                          ? "routine"
                          : "routines"
                        : activeCount === 1
                          ? "schedule"
                          : "schedules";
                    return <span>{activeCount} {unit}</span>;
                  })()}
                </div>
              </div>
              <button
                type="button"
                className="mini-btn"
                title={ntr(lang, "toggleSidebar")}
                aria-label={ntr(lang, "toggleSidebar")}
                onClick={() => setSidebarCollapsed(true)}
              >
                <IconSidebar size={14} />
              </button>
            </div>

            {expertModeAvailable && (
              <div className="seg nod-mode-switch" role="group" aria-label={ntr(lang, "modeSwitchLabel")}>
                <button
                  type="button"
                  className="seg-btn is-on"
                  aria-pressed="true"
                  onClick={() => onChangeMode("simple")}
                >
                  {ntr(lang, "modeSimple")}
                </button>
                <button
                  type="button"
                  className="seg-btn"
                  aria-pressed="false"
                  onClick={() => onChangeMode("expert")}
                >
                  {ntr(lang, "modeExpert")}
                </button>
              </div>
            )}

            <nav className="nod-nav">
              <button
                type="button"
                className={`nod-nav-btn${section === "chat" && !showSessionPage ? " is-on" : ""}`}
                aria-current={section === "chat" && !showSessionPage ? "page" : undefined}
                onClick={() => {
                  onBackFromSession();
                  onChangeSection("chat");
                }}
              >
                <IconChat size={16} />
                <span>{ntr(lang, "navChat")}</span>
              </button>

              {/* The source list names its groups, as the sidebar of every application of the system */}
              <span className="nod-nav-heading">{lang === "fr" ? "Travail" : "Work"}</span>

              <button
                type="button"
                className={`nod-nav-btn${section === "projects" && !showSessionPage ? " is-on" : ""}`}
                aria-current={section === "projects" && !showSessionPage ? "page" : undefined}
                onClick={() => {
                  onBackFromSession();
                  onChangeSection("projects");
                }}
              >
                <IconFolder size={16} />
                <span>{ntr(lang, "navProjects")}</span>
              </button>

              <button
                type="button"
                className={`nod-nav-btn${section === "tasks" && !showSessionPage ? " is-on" : ""}`}
                aria-current={section === "tasks" && !showSessionPage ? "page" : undefined}
                onClick={() => {
                  onBackFromSession();
                  onChangeSection("tasks");
                }}
              >
                <IconClock size={16} />
                <span>{ntr(lang, "navTasks")}</span>
                {tasksBadgeCount > 0 && <em className="nod-nav-count">{tasksBadgeCount}</em>}
              </button>

              <span className="nod-nav-heading">{lang === "fr" ? "Suivi" : "Follow-up"}</span>

              <button
                type="button"
                className={`nod-nav-btn${section === "usage" && !showSessionPage ? " is-on" : ""}`}
                aria-current={section === "usage" && !showSessionPage ? "page" : undefined}
                onClick={() => {
                  onBackFromSession();
                  onChangeSection("usage");
                }}
              >
                <IconChart size={16} />
                <span>{ntr(lang, "navUsage")}</span>
              </button>

              <button
                type="button"
                className={`nod-nav-btn${section === "memory" && !showSessionPage ? " is-on" : ""}`}
                aria-current={section === "memory" && !showSessionPage ? "page" : undefined}
                onClick={() => {
                  onBackFromSession();
                  onChangeSection("memory");
                }}
              >
                <IconMemory size={16} />
                <span>{ntr(lang, "navMemory")}</span>
              </button>
            </nav>

            <div className="nod-sidebar-spacer" />

            {usageReport && (
              <button
                type="button"
                className="nod-budget-pill"
                onClick={() => {
                  onBackFromSession();
                  onChangeSection("usage");
                }}
              >
                <span>{ntr(lang, "usageThisMonth")}</span>
                <b>
                  {formatUsd(usageReport.spentUsd, lang)}
                  {usageReport.monthlyBudgetUsd !== null
                    ? ` / ${formatUsd(usageReport.monthlyBudgetUsd, lang)}`
                    : ""}
                </b>
              </button>
            )}

            <div className="nod-sidebar-foot">
              <button
                type="button"
                className={`nod-nav-btn${section === "settings" && !showSessionPage ? " is-on" : ""}`}
                aria-current={section === "settings" && !showSessionPage ? "page" : undefined}
                onClick={() => {
                  onBackFromSession();
                  onChangeSection("settings");
                }}
              >
                <IconSettings size={16} />
                <span>{ntr(lang, "navSettings")}</span>
              </button>
              {/* The language is the segmented control of the console, not two chips at the two ends of a row */}
              <div className="seg nod-lang-row" role="group" aria-label={ntr(lang, "langSwitchLabel")}>
                <button
                  type="button"
                  className={`seg-btn${lang === "fr" ? " is-on" : ""}`}
                  aria-pressed={lang === "fr"}
                  onClick={() => onToggleLanguage("fr")}
                >
                  FR
                </button>
                <button
                  type="button"
                  className={`seg-btn${lang === "en" ? " is-on" : ""}`}
                  aria-pressed={lang === "en"}
                  onClick={() => onToggleLanguage("en")}
                >
                  EN
                </button>
              </div>
            </div>
          </aside>
        )}

        <main className="nod-main">
          {sidebarCollapsed && (
            <header className="nod-collapsed-bar">
              <button
                type="button"
                className="mini-btn"
                title={ntr(lang, "toggleSidebar")}
                aria-label={ntr(lang, "toggleSidebar")}
                onClick={() => setSidebarCollapsed(false)}
              >
                <IconSidebar size={14} />
              </button>
              <div className="nod-brand-inline">
                <Chibi mood={slimeState.mood} listening={listening} live sayWhere="beside" />
                <b>{assistantName}</b>
              </div>
              <div className="nod-collapsed-spacer" />
              {expertModeAvailable && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => onChangeMode("expert")}
                >
                  <IconSliders size={14} />
                  <span>{ntr(lang, "modeExpert")}</span>
                </button>
              )}
            </header>
          )}

          {showSessionPage ? (
            // The page of a session carries its own way back in its top bar: a second bar over
            // it said "Retour au chat" while it came back to Taches or to a project as well.
            <div className="nod-session-wrap">
              <div className="nod-session-body">{sessionContent}</div>
            </div>
          ) : section === "chat" ? (
            // The band of the window names the view, as the toolbar of a window of the system; the
            // page then is the thread and its composer.
            <div className="nod-chat-view">
              <div className="nod-windowbar">
                <span className="nod-windowbar-title">{ntr(lang, "navChat")}</span>
              </div>
              <div className="nod-chat-scroll">
                <div className="nod-chat-column">
                  {assistantMessages.length === 0 ? (
                    <section className="nod-welcome">
                      <div className="nod-welcome-orb">
                        <Chibi mood={slimeState.mood} listening={listening} live size={48} />
                      </div>
                      <h1>{ntr(lang, "welcomeTitle")}</h1>
                      <p className="nod-welcome-hint">
                        {ntr(lang, settings.agentApprovals === "ask" ? "welcomeHintAsk" : "welcomeHintFull")}
                      </p>

                      <div className="nod-starter-block">
                        <span className="nod-starter-heading">
                          <IconSpark size={12} />
                          {ntr(lang, "quickIdeasHeading")}
                        </span>
                        <div className="nod-starter-grid">
                          {starterCards.map((card) => (
                            <button
                              key={card.id}
                              type="button"
                              className="nod-starter-card"
                              onClick={() => void sendText(card.prompt, "text")}
                            >
                              <span className="nod-chip">{card.tag}</span>
                              <b>{card.title}</b>
                              <span>{card.subtitle}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    </section>
                  ) : (
                    <div className="nod-thread" ref={threadRef}>
                      {assistantMessages.map((msg) => {
                        const isUser = msg.role === "user";
                        const sessionActions = msg.actions.filter((a) => Boolean(a.sessionId));
                        // The grammar of the thread of DESIGN.md: your message is a bubble, the
                        // answer is plain text, and neither repeats a name. What asks for a
                        // decision below is the only thing drawn as a card.
                        return (
                          <article
                            key={msg.id}
                            className={`nod-msg ${isUser ? "is-user" : "is-assistant"}`}
                          >
                            <div className="nod-msg-body">
                              {isUser ? (
                                <p className="nod-msg-plain">{msg.text}</p>
                              ) : (
                                <ChatMarkdown text={msg.text} />
                              )}
                            </div>

                            {sessionActions.length > 0 && (
                              <div className="nod-msg-chips">
                                {sessionActions.map((act, idx) => {
                                  // The chip tells the state of the session the action opened as it
                                  // is today: its dot and its word, not the words the call left.
                                  const linked = sessions.find((s) => s.id === act.sessionId);
                                  return (
                                    <TaskChip
                                      key={`${msg.id}-act-${idx}`}
                                      label={
                                        linked
                                          ? `${linked.title || linked.projectName || act.summary} : ${statusLabel(lang, linked.status)}`
                                          : act.summary
                                      }
                                      ok={act.ok}
                                      state={linked ? taskChipState(linked.status) : undefined}
                                      onClick={() => onOpenSession(act.sessionId!)}
                                    />
                                  );
                                })}
                              </div>
                            )}

                            <div className="nod-msg-foot">
                              <span className="vh">{isUser ? (lang === "fr" ? "Vous" : "You") : assistantName}</span>
                              <time dateTime={msg.createdAt} className="nod-msg-time">
                                {formatClock(msg.createdAt)}
                              </time>
                              {!isUser && (
                                <>
                                  <CopyButton text={withoutEmojiMarkdown(msg.text)} />
                                  {msg.speechText && (
                                    <button
                                      type="button"
                                      className="icon-btn"
                                      title={ntr(lang, "msgReplay")}
                                      aria-label={ntr(lang, "msgReplay")}
                                      onClick={() =>
                                        speakViaShellOrBrowser(
                                          msg.speechText ?? msg.text,
                                          msg.language as ResolvedLanguage,
                                        )
                                      }
                                    >
                                      <IconSpeaker size={14} />
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}

                  {pendingProposal && (
                    <ProposalCard
                      proposal={pendingProposal}
                      lang={lang}
                      onDecide={onDecideProposal}
                    />
                  )}

                  {pendingApprovals.map((approval) => (
                    <InlineApprovalCard
                      key={approval.id}
                      approval={approval}
                      lang={lang}
                      onResolve={onResolveApproval}
                      onOpenSession={onOpenSession}
                    />
                  ))}

                  {activeMissions.map((mission) => (
                    <section key={mission.id} className="nod-action-card" data-sid={`mission:${mission.id}`}>
                      <div className="nod-action-card-head">
                        <i
                          className={`dot ${mission.status === "waiting_human" ? "dot-waiting" : "dot-running"}`}
                          aria-hidden="true"
                        />
                        <b>{mission.goal}</b>
                      </div>
                      <p className="nod-action-card-detail">{mission.summary}</p>
                      <div className="nod-action-card-foot">
                        {mission.status === "waiting_human" && (
                          <button
                            type="button"
                            className="btn btn-go btn-sm"
                            disabled={Boolean(resumingMissions[mission.id])}
                            onClick={() => void onResumeMission(mission.id)}
                          >
                            {lang === "fr" ? "Réessayer l'étape" : "Retry step"}
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => void onStopMission(mission.id)}
                        >
                          {ntr(lang, "taskStackStop")}
                        </button>
                      </div>
                    </section>
                  ))}

                  <LiveLine
                    active={liveActive}
                    lang={lang}
                    sending={sendingAssistant}
                    runningSessions={runningSessions}
                    activeMissions={activeMissions}
                    computerUseSteps={computerUseSteps}
                    onOpenSession={onOpenSession}
                  />

                  <div ref={endRef} />
                </div>
              </div>

              <div className="nod-composer-dock">
                <div className="nod-composer-inner">
                  <TaskStack
                    lang={lang}
                    sessions={openSessions}
                    approvals={approvals}
                    missions={missions}
                    onOpenSession={onOpenSession}
                    onCancelSession={onCancelSession}
                    onStopMission={onStopMission}
                    onViewAllTasks={() => onChangeSection("tasks")}
                  />

                  {slashOpen && (
                    <div className="nod-slash-menu" role="listbox" id="nod-slash-listbox" aria-label={ntr(lang, "composerCommands")}>
                      {slashSuggestions.map((item, i) => (
                        <button
                          key={item.command}
                          type="button"
                          role="option"
                          aria-selected={i === slashIndex}
                          id={`nod-slash-${i}`}
                          tabIndex={-1}
                          className={`nod-slash-item${i === slashIndex ? " is-on" : ""}`}
                          onMouseEnter={() => setSlashIndex(i)}
                          onClick={() => void sendText(item.command, "text")}
                        >
                          <b>{item.command}</b>
                          <span>{item.description}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {voiceError && <p className="field-hint t-error">{voiceError}</p>}

                  <form className="nod-composer" onSubmit={handleSubmit}>
                    <button
                      type="button"
                      className={`mic-btn${listening ? " is-live" : ""}`}
                      aria-label={ntr(lang, "composerMic")}
                      aria-pressed={listening}
                      title={ntr(lang, "composerMic")}
                      disabled={sendingAssistant}
                      onClick={toggleVoice}
                    >
                      <IconMic size={16} />
                    </button>

                    <input
                      type="text"
                      className="nod-composer-input"
                      role="combobox"
                      aria-expanded={slashOpen}
                      aria-controls="nod-slash-listbox"
                      aria-autocomplete="list"
                      aria-activedescendant={slashOpen && slashItem ? `nod-slash-${slashIndex}` : undefined}
                      aria-label={ntr(lang, "composerInputLabel")}
                      value={input}
                      placeholder={ntr(lang, "composerPlaceholder", { name: assistantName })}
                      disabled={sendingAssistant}
                      onChange={(e) => {
                        setInput(e.target.value);
                        setSlashIndex(0);
                        setSlashDismissed(false);
                      }}
                      onKeyDown={slashKeyDown}
                    />

                    <button
                      type="submit"
                      className="btn btn-go nod-composer-send"
                      disabled={sendingAssistant || !input.trim()}
                    >
                      <IconSend size={14} />
                      <span>{ntr(lang, "composerSend")}</span>
                    </button>
                  </form>

                  {/* The mode of authorization of the agents: the next turns run in the one chosen here */}
                  <div className="nod-composer-foot">
                    <span>{ntr(lang, "approvalsLabel")}</span>
                    <ApprovalsModeSwitch lang={lang} value={settings.agentApprovals} onChange={onChangeApprovals} />
                  </div>
                </div>
              </div>
            </div>
          ) : section === "projects" ? (
            <div className="nod-section-scroll">{projectsContent}</div>
          ) : section === "tasks" ? (
            <div className="nod-section-scroll">
              <header className="nod-section-header">
                <h1>{ntr(lang, "navTasks")}</h1>
                <p>{ntr(lang, "tasksSubtitle")}</p>
              </header>

              <section className="nod-tasks-active">
                <h2>
                  {ntr(lang, "simpleTasksRunningSection")}
                  {openSessions.length > 0 && (
                    <span className="nod-h-count" title={ntr(lang, "tasksSectionCount", { n: openSessions.length })}>
                      {openSessions.length}
                    </span>
                  )}
                </h2>
                {openSessions.length === 0 ? (
                  <p className="field-hint">{ntr(lang, "simpleTasksEmpty")}</p>
                ) : (
                  <>
                    <ul className="nod-card-list" ref={openListRef}>
                      {openSessions.slice(0, 8).map((session) => (
                        <li key={session.id} className="nod-item-card" data-session-id={session.id}>
                          <div className="nod-item-main">
                            <div className="nod-item-head">
                              <i
                                className={`dot dot-${session.status === "waiting_approval" ? "waiting" : session.status}`}
                                aria-hidden="true"
                              />
                              <b>{plainExcerpt(session.title) || session.projectName}</b>
                              <span className="nod-chip">{AGENT_LABELS[session.agentType]}</span>
                            </div>
                            {(session.lastSummary || failureLine(session, lang)) && (
                              <p className="nod-item-text">{failureLine(session, lang) ?? sessionSummaryLine(session, lang)}</p>
                            )}
                            <div className="nod-item-meta">
                              <span>{formatRelativeTime(session.lastActivityAt ?? session.updatedAt, lang)}</span>
                              <span aria-hidden="true">·</span>
                              {/* The word of the state wears the colour of its dot: a red dot with a grey word reads as two facts */}
                              <span className={session.status === "error" ? "t-error" : session.status === "completed" ? "t-completed" : undefined}>
                                {statusLabel(lang, session.status)}
                              </span>
                              {(session.subagentCount ?? 0) > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>
                                    {session.subagentCount === 1
                                      ? tr(lang, "subagentsOnCardOne", { count: 1 })
                                      : tr(lang, "subagentsOnCardMany", { count: session.subagentCount ?? 0 })}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                          <div className="nod-item-actions">
                            <button
                              type="button"
                              className="mini-btn"
                              onClick={() => onOpenSession(session.id)}
                            >
                              {ntr(lang, "taskStackOpen")}
                            </button>
                            {session.status === "error" && !isReadOnlyAgent(session.agentType) && (
                              <button
                                type="button"
                                className="mini-btn"
                                onClick={() => void onRetrySession(session.id)}
                              >
                                {lang === "fr" ? "Réessayer" : "Retry"}
                              </button>
                            )}
                            {session.status === "running" && !isReadOnlyAgent(session.agentType) && (
                              <button
                                type="button"
                                className="mini-btn"
                                onClick={() => void onCancelSession(session.id)}
                              >
                                {ntr(lang, "taskStackStop")}
                              </button>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                    {/* The list stops at eight rows: what it leaves out is counted, not hidden */}
                    {openSessions.length > 8 && (
                      <p className="field-hint nod-list-more">
                        {ntr(lang, openSessions.length - 8 === 1 ? "tasksMoreSessionsOne" : "tasksMoreSessionsMany", {
                          n: openSessions.length - 8,
                        })}
                      </p>
                    )}
                  </>
                )}
              </section>

              <section className="nod-tasks-schedules">
                <h2>{ntr(lang, "simpleTasksScheduledSection")}</h2>
                {tasksContent}
              </section>
            </div>
          ) : section === "usage" ? (
            <div className="nod-section-scroll">
              <header className="nod-section-header">
                <h1>{ntr(lang, "usageTitle")}</h1>
                <p>{ntr(lang, "usageSubtitle")}</p>
              </header>
              {usageContent}
            </div>
          ) : section === "settings" ? (
            <div className="nod-section-settings">
              <header className="nod-section-header">
                <h1>{ntr(lang, "navSettings")}</h1>
                <p>{tr(lang, "settingsApplyAtOnce")}</p>
              </header>
              {settingsContent}
            </div>
          ) : (
            <div className="nod-section-scroll">
              <header className="nod-section-header">
                <h1>{ntr(lang, "memoryTitle")}</h1>
                <p>{ntr(lang, "memorySubtitle")}</p>
              </header>
              {memoryContent}
            </div>
          )}
        </main>
      </div>
    </div>
  );
};
