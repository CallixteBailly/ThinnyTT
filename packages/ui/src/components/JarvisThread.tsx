import React, { useEffect, useRef } from "react";
import {
  readinessSettingsUrl,
  type ApprovalRequest,
  type JarvisActionResult,
  type JarvisMessage,
  type JarvisMission,
  type LanguageCode,
  type PendingProposal,
  type ReadinessCheckId,
  type ResolvedLanguage,
  type SlimeStatePayload,
  type ThinnySettings,
  type VoiceMode,
} from "@thinnytt/shared";
import { openSystemSettingsPage, speakViaShellOrBrowser, type ResumeMissionOptions } from "../api";
import { AGENT_LABELS, resolveUiLang, useT, type TKey } from "../i18n";
import { slimeBlobClass } from "../slimeBlob";
import { IconAlert, IconCheck, IconSpeaker } from "./Icons";
import { ApprovalCard } from "./ApprovalCard";
import { ProposalCard } from "./ProposalCard";
import { ChatMarkdown } from "./chat/ChatMarkdown";
import { CopyButton } from "./chat/MessageActions";
import { formatClock } from "./chat/transcript";
import { describeTool, type ToolCategory } from "./chat/toolPresentation";

export interface JarvisThreadProps {
  slimeState: SlimeStatePayload;
  settings: ThinnySettings;
  messages: JarvisMessage[];
  missions: JarvisMission[];
  approvals: ApprovalRequest[];
  sending: boolean;
  resumingMissions: Record<string, boolean>;
  onSendMessage: (text: string, source: "voice" | "text") => Promise<void>;
  onStopMission: (missionId: string) => Promise<void>;
  onResumeMission: (missionId: string, opts?: ResumeMissionOptions) => Promise<void>;
  onResolveApproval: (approvalId: string, decision: "allow" | "deny") => Promise<void>;
  onUpdateSettings: (patch: Partial<ThinnySettings>) => Promise<void>;
  onOpenSettings: () => void;
  onSelectSession: (sessionId: string) => void;
  pendingProposal?: PendingProposal | null;
  onDecideProposal?: (proposalId: string, accepted: boolean) => void | Promise<void>;
}

const MISSION_STATUS_KEYS: Record<JarvisMission["status"], TKey> = {
  planning: "planning",
  running: "running",
  waiting_human: "waiting_human",
  completed: "completed",
  failed: "failed",
  stopped: "stopped",
};

type MissionStep = JarvisMission["steps"][number];

const STEP_STATUS_KEYS: Record<MissionStep["status"], TKey> = {
  pending: "pending",
  running: "running",
  completed: "completed",
  failed: "failed",
};

const SOURCE_KEYS: Record<JarvisMessage["source"], TKey> = {
  voice: "voice",
  text: "text",
  autonomous: "autonomous",
};

const LANGUAGE_OPTIONS: ReadonlyArray<{ code: LanguageCode; labelKey: TKey }> = [
  { code: "fr", labelKey: "langFr" },
  { code: "en", labelKey: "langEn" },
  { code: "auto", labelKey: "langAuto" },
];

const VOICE_MODE_OPTIONS: ReadonlyArray<{ mode: VoiceMode; labelKey: TKey }> = [
  { mode: "local", labelKey: "localVoice" },
  { mode: "qwen", labelKey: "qwenVoice" },
  { mode: "cloud", labelKey: "cloudVoice" },
];

/**
 * What each tool of the Jarvis supervisor did, in the language of the interface. A tool the
 * supervisor does not know keeps its raw name (with spaces) in the action row.
 */
export const JARVIS_TOOL_KEYS: Record<string, TKey> = {
  list_projects: "jarvisToolListProjects",
  list_sessions: "jarvisToolListSessions",
  select_project: "jarvisToolProject",
  create_session: "jarvisToolCreate",
  open_session: "jarvisToolOpen",
  continue_session: "jarvisToolSend",
  send_order: "jarvisToolSend",
  send_message: "jarvisToolSend",
  read_session_progress: "jarvisToolStatus",
  session_status: "jarvisToolStatus",
  approve_request: "jarvisToolApprove",
  deny_request: "jarvisToolDeny",
  close_session: "jarvisToolClose",
  archive_session: "jarvisToolArchive",
  get_git_diff: "jarvisToolDiff",
  get_weather: "jarvisToolWeather",
  start_mission: "jarvisToolMission",
  mission_step: "jarvisToolStep",
  mission_escalate: "jarvisToolEscalate",
  // A tool that proposes and the one that runs the proposal: its summary says which it did.
  propose_mission: "jarvisToolMissionProposed",
  confirm_action: "jarvisToolConfirm",
  list_schedules: "jarvisToolSchedules",
  create_schedule: "jarvisToolSchedule",
  set_schedule_enabled: "jarvisToolSchedule",
  delete_schedule: "jarvisToolScheduleDelete",
  read_inbox: "jarvisToolInbox",
  list_rules: "jarvisToolRules",
  add_rule: "jarvisToolRules",
  delete_rule: "jarvisToolRules",
  list_learned_skills: "jarvisToolLearnedSkills",
  save_learned_skill: "jarvisToolLearnedSkills",
  get_usage_summary: "jarvisToolUsage",
  set_spending_limit: "jarvisToolBudget",
  ignored_echo: "jarvisToolEcho",
  computer_status: "jarvisToolComputerStatus",
  computer_batch: "jarvisToolComputerBatch",
  // A spoken shortcut the owner said, run without a model: its summary says what it did.
  local_command: "jarvisToolLocalCommand",
  computer_list_apps: "jarvisToolComputerListApps",
  computer_list_windows: "jarvisToolComputerListWindows",
  computer_read_ui: "jarvisToolComputerReadUi",
  computer_find_elements: "jarvisToolComputerFind",
  computer_click_element: "jarvisToolComputerClickElement",
  computer_screenshot: "jarvisToolComputerScreenshot",
  computer_open_app: "jarvisToolComputerOpenApp",
  computer_open_url: "jarvisToolComputerOpenUrl",
  computer_click: "jarvisToolComputerClick",
  computer_type: "jarvisToolComputerType",
  computer_key: "jarvisToolComputerKey",
  computer_scroll: "jarvisToolComputerScroll",
  // The guide action: the row reads what it shows, not the raw name (D21).
  computer_guide: "jarvisToolComputerGuide",
  linear_list_teams: "jarvisToolLinear",
  linear_list_issues: "jarvisToolLinearList",
  linear_create_issue: "jarvisToolLinearCreate",
  linear_update_issue: "jarvisToolLinearUpdate",
  linear_comment_issue: "jarvisToolLinearComment",
  notion_search: "jarvisToolNotionSearch",
  notion_read_page: "jarvisToolNotionRead",
  notion_create_page: "jarvisToolNotionCreate",
  notion_append: "jarvisToolNotionAppend",
  n8n_list_workflows: "jarvisToolN8nList",
  n8n_list_executions: "jarvisToolN8nExecutions",
  n8n_set_active: "jarvisToolN8nToggle",
  n8n_run_webhook: "jarvisToolN8nWebhook",
  composio_gmail_list: "jarvisToolGmailList",
  composio_gmail_read: "jarvisToolGmailRead",
  composio_send_email: "jarvisToolGmailSend",
  composio_calendar_events: "jarvisToolCalendar",
  composio_drive_search: "jarvisToolDrive",
  vault_list: "jarvisToolVaultList",
  vault_fill: "jarvisToolVaultFill",
  browser_open: "jarvisToolBrowserOpen",
  browser_read: "jarvisToolBrowserRead",
  browser_click: "jarvisToolBrowserClick",
  browser_type: "jarvisToolBrowserType",
  browser_screenshot: "jarvisToolBrowserScreenshot",
  browser_close: "jarvisToolBrowserClose",
};

function missionStatusTextClass(status: JarvisMission["status"]): string {
  switch (status) {
    case "planning":
    case "running":
      return "t-running";
    case "waiting_human":
      return "t-waiting";
    case "completed":
      return "t-completed";
    case "failed":
      return "t-error";
    default:
      return "t-idle";
  }
}

function stepStatusTextClass(status: MissionStep["status"]): string {
  switch (status) {
    case "running":
      return "t-running";
    case "completed":
      return "t-completed";
    case "failed":
      return "t-error";
    default:
      return "t-idle";
  }
}

const ACTION_CATEGORY_KEYS: Record<ToolCategory, TKey> = {
  read: "toolCatRead",
  edit: "toolCatEdit",
  write: "toolCatWrite",
  shell: "toolCatShell",
  search: "toolCatSearch",
  web: "toolCatWeb",
  agent: "toolCatAgent",
  todo: "toolCatTodo",
  mission: "toolCatMission",
  computer: "toolCatComputer",
  other: "toolCatOther",
};

/** One thing Jarvis did for an order: what kind of action, whether it worked, and where it led. */
const JarvisActionRow: React.FC<{
  action: JarvisActionResult;
  onSelectSession: (sessionId: string) => void;
}> = ({ action, onSelectSession }) => {
  const t = useT();
  const { category, name } = describeTool(action.tool);
  const mapped = JARVIS_TOOL_KEYS[action.tool];
  // The guide action shows without acting: its label reads the caption it drew, or the kind of
  // its mark when the summary carries none (D21).
  const label =
    action.tool === "computer_guide"
      ? t("jarvisToolComputerGuide", {
          target: action.summary.trim() || t("jarvisToolComputerGuideKind"),
        })
      : mapped
        ? t(mapped)
        : category === "other"
          ? name.replace(/[_-]+/g, " ")
          : `${t(ACTION_CATEGORY_KEYS[category])}${action.agentType ? ` ${AGENT_LABELS[action.agentType]}` : ""}`;
  const stateLabel = action.ok ? t("toolStateSuccess") : t("toolStateFailed");
  // The action open_settings opens the page of System Settings of its check of readiness: its
  // summary is the button. The checks without such a page keep their summary as text.
  const opensSettingsPage =
    action.tool === "open_settings" &&
    action.ok &&
    Boolean(action.target && readinessSettingsUrl(action.target as ReadinessCheckId));

  return (
    <div className={`action-row ${action.ok ? "is-ok" : "is-failed"}`}>
      <span className="action-glyph" aria-hidden="true">
        {action.ok ? <IconCheck size={12} /> : <IconAlert size={12} />}
      </span>
      <span className="action-label">{label}</span>
      {opensSettingsPage ? (
        <button
          type="button"
          className="mini-btn"
          title={action.summary}
          onClick={() => openSystemSettingsPage(action.target as ReadinessCheckId)}
        >
          {action.summary}
        </button>
      ) : (
        <span className="action-summary" title={action.summary}>
          {action.summary}
        </span>
      )}
      <span className={`action-state ${action.ok ? "t-completed" : "t-error"}`}>{stateLabel}</span>
      {action.sessionId && (
        <button
          type="button"
          className="mini-btn"
          onClick={() => onSelectSession(action.sessionId!)}
        >
          {t("actionSession")}
        </button>
      )}
    </div>
  );
};

export const JarvisThread: React.FC<JarvisThreadProps> = ({
  slimeState,
  settings,
  messages,
  missions,
  approvals,
  resumingMissions,
  onStopMission,
  onResumeMission,
  onResolveApproval,
  onUpdateSettings,
  onOpenSettings,
  onSelectSession,
  pendingProposal = null,
  onDecideProposal,
}) => {
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const t = useT();
  const uiLang = resolveUiLang(settings.language);

  const pendingApprovals = approvals.filter((a) => a.status === "pending");
  const activeMissions = missions.filter(
    (m) => m.status === "planning" || m.status === "running" || m.status === "waiting_human"
  );

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: "auto" });
  }, [messages.length]);

  const setLanguage = (language: LanguageCode) => {
    void onUpdateSettings({ language });
  };

  const setVoiceMode = (voiceMode: VoiceMode) => {
    void onUpdateSettings({ voiceMode });
  };

  const handleReplay = (speechText: string, language: ResolvedLanguage) => {
    speakViaShellOrBrowser(speechText, language);
  };

  return (
    <div className="panel">
      <header className="panel-head">
        <div>
          <div className="isub">{t("jarvisReadyHint")}</div>
        </div>

        <div className="head-actions">
          <div className="seg" role="group" aria-label={t("languageSelection")}>
            {LANGUAGE_OPTIONS.map((opt) => (
              <button
                key={opt.code}
                type="button"
                className={`seg-btn ${settings.language === opt.code ? "is-on" : ""}`}
                onClick={() => setLanguage(opt.code)}
              >
                {t(opt.labelKey)}
              </button>
            ))}
          </div>

          <div className="seg" role="group" aria-label={t("voiceMode")}>
            {VOICE_MODE_OPTIONS.map((opt) => (
              <button
                key={opt.mode}
                type="button"
                className={`seg-btn ${settings.voiceMode === opt.mode ? "is-on" : ""}`}
                onClick={() => setVoiceMode(opt.mode)}
              >
                {t(opt.labelKey)}
              </button>
            ))}
          </div>

          <button type="button" className="btn btn-sm" onClick={onOpenSettings}>
            {t("settings")}
          </button>
        </div>
      </header>

      {pendingProposal && onDecideProposal && (
        <section className="panel-section">
          <ProposalCard
            proposal={pendingProposal}
            lang={uiLang}
            onDecide={async (id, accepted) => {
              await onDecideProposal(id, accepted);
            }}
          />
        </section>
      )}

      {pendingApprovals.length > 0 && (
        <section className="panel-section" aria-label={t("pendingApprovals")}>
          <h3>{t("pendingApprovalsCount", { n: pendingApprovals.length })}</h3>
          {pendingApprovals.map((approval) => (
            <ApprovalCard
              key={approval.id}
              toolName={approval.toolName}
              description={approval.description}
              agentLabel={AGENT_LABELS[approval.agentType]}
              onAllow={() => onResolveApproval(approval.id, "allow")}
              onDeny={() => onResolveApproval(approval.id, "deny")}
            />
          ))}
        </section>
      )}

      {activeMissions.length > 0 && (
        <section className="panel-section" aria-label={t("activeMissions")}>
          <h3>{t("activeMissionsCount", { n: activeMissions.length })}</h3>
          {activeMissions.map((mission) => {
            const failedStep = mission.steps.find((s) => s.status === "failed");
            const isResuming = Boolean(resumingMissions[mission.id]);

            return (
              <div key={mission.id} className="mission">
                <div className="mission-head">
                  <strong>{mission.goal}</strong>
                  <div className="head-actions" style={{ alignItems: "center" }}>
                    <span
                      className={missionStatusTextClass(mission.status)}
                      style={{ fontSize: "var(--fs-small)", fontWeight: 600 }}
                    >
                      {t(MISSION_STATUS_KEYS[mission.status])}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        void onStopMission(mission.id);
                      }}
                    >
                      {t("stop")}
                    </button>
                  </div>
                </div>

                {mission.steps.length > 0 && (
                  <div className="mission-steps">
                    {mission.steps.map((step) => (
                      <div
                        key={step.id}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: "var(--sp-2)",
                        }}
                      >
                        <span title={step.lastOutput || step.title}>{step.title}</span>
                        <div className="head-actions" style={{ alignItems: "center", flex: "none" }}>
                          <span>{AGENT_LABELS[step.agentType]}</span>
                          <span className={stepStatusTextClass(step.status)}>
                            {t(STEP_STATUS_KEYS[step.status])}
                          </span>
                          {step.attempts > 0 && <span>{t("tryN", { n: step.attempts })}</span>}
                          {step.sessionId && (
                            <button
                              type="button"
                              className="mini-btn"
                              onClick={() => onSelectSession(step.sessionId!)}
                            >
                              {t("open")}
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {mission.status === "waiting_human" && (
                  <>
                    <div className="notice notice-warn" role="status">
                      {t("missionPaused")}
                      {failedStep ? ` - ${t("failedStep", { title: failedStep.title })}` : ""}
                    </div>
                    <div className="head-actions">
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={isResuming}
                        onClick={() => {
                          void onResumeMission(mission.id, { retryPrompt: "Continue" });
                        }}
                      >
                        {isResuming ? t("resuming") : t("retryStep")}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={isResuming}
                        onClick={() => {
                          void onResumeMission(mission.id, { skipFailedStep: true });
                        }}
                      >
                        {t("skipFailedStep")}
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </section>
      )}

      <div className="thread" role="log" aria-label={t("jarvisConversation", { name: settings.assistantName })}>
        {messages.length === 0 ? (
          <div className="thread-empty" style={{ alignItems: "center" }}>
            <div className={slimeBlobClass(slimeState.mood)} aria-hidden="true" />
            <span>{t("jarvisIsReady", { name: settings.assistantName })}</span>
          </div>
        ) : (
          messages.map((msg) => {
            const timeText = formatClock(msg.createdAt);
            const isUser = msg.role === "user";

            return (
              <article
                key={msg.id}
                className={`bubble ${isUser ? "bubble-user" : "bubble-jarvis"}`}
              >
                <div className="bubble-text">
                  {isUser ? <p className="chat-plain-inline">{msg.text}</p> : <ChatMarkdown text={msg.text} />}
                </div>

                {!isUser && msg.actions && msg.actions.length > 0 && (
                  <div className="bubble-actions">
                    {msg.actions.map((act, idx) => (
                      <JarvisActionRow
                        key={`${msg.id}-act-${idx}`}
                        action={act}
                        onSelectSession={onSelectSession}
                      />
                    ))}
                  </div>
                )}

                <div className="bubble-meta">
                  <span className="b-meta">
                    <span>{t(SOURCE_KEYS[msg.source])}</span>
                    {timeText && <time dateTime={msg.createdAt}>{timeText}</time>}
                  </span>
                  {!isUser && (
                    <span className="bubble-tools">
                      {msg.speechText && (
                        <button
                          type="button"
                          className="icon-btn"
                          title={t("replay")}
                          aria-label={t("replay")}
                          onClick={() => handleReplay(msg.speechText!, msg.language)}
                        >
                          <IconSpeaker size={14} />
                        </button>
                      )}
                      <CopyButton text={msg.text} />
                    </span>
                  )}
                </div>
              </article>
            );
          })
        )}
        <div ref={transcriptEndRef} />
      </div>
    </div>
  );
};
