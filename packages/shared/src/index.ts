import { splitTaskOutput } from "./report";

// The report page of a task and its recap live in their own module.
export {
  REPORT_MAX_CHARS,
  REPORT_TITLE_MAX_CHARS,
  REPORT_VOCABULARY,
  RECAP_BULLET,
  RECAP_HEADLINE_MAX_CHARS,
  reportText,
  reportTitle,
  sanitizeReportHtml,
  splitTaskOutput,
} from "./report";
export type { TaskOutput } from "./report";

export type AgentType = "claude" | "zcode" | "hermes" | "acp";

export type SessionStatus =
  | "idle"
  | "running"
  | "waiting_approval"
  | "completed"
  | "error"
  | "archived";

export type SessionOrigin = "managed" | "discovered";

export type SlimeMood =
  | "idle"
  | "working"
  | "needs_approval"
  | "error"
  | "listening"
  | "thinking"
  | "speaking"
  | "standby";

export type LanguageCode = "fr" | "en" | "auto";
export type ResolvedLanguage = "fr" | "en";
export type VoiceMode = "local" | "cloud";
export type JarvisProvider =
  | "auto"
  | "anthropic"
  | "openai"
  | "openai-compatible"
  | "local-cli"
  | "deterministic";

export interface AgentModelMap {
  claude: string;
  zcode: string;
  hermes: string;
  acp: string;
}

export interface ProjectRecord {
  id: string;
  name: string;
  path: string;
  defaultAgent: AgentType;
  gitBranch: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SessionRecord {
  id: string;
  projectId: string | null;
  projectName: string;
  agentType: AgentType;
  model?: string | null;
  nativeSessionId: string | null;
  cwd: string;
  worktreePath: string | null;
  title: string;
  status: SessionStatus;
  origin: SessionOrigin;
  lastSummary: string;
  progressText?: string | null;
  lastActivityAt?: string | null;
  /** When the status last changed. Null for a session discovered without it. */
  statusSince?: string | null;
  /** Duration of the last turn, approvals included. */
  lastTurnMs?: number | null;
  /** Cost of the session since its turns that reported a usage. */
  costUsd?: number | null;
  /** When the last recap of a task was received. Null when the last turn carried none. */
  recapAt?: string | null;
  missionId: string | null;
  closedAt: string | null;
  archivedAt: string | null;
  /** Skills of the base pinned on the session: every order sent here is briefed with them. */
  pinnedSkills?: string[];
  createdAt: string;
  updatedAt: string;
}

export type MessageRole = "user" | "assistant" | "system" | "tool";

/**
 * Structural kind of a chat entry. "text" is the default for plain assistant or
 * user prose; the others let the UI render dedicated blocks (reasoning, tool
 * invocation, tool output, failure) instead of flat text.
 */
export type MessageKind = "text" | "thinking" | "tool_call" | "tool_result" | "error";

export type ToolStatus = "running" | "success" | "failed";

export interface SessionMessage {
  id: string;
  sessionId: string;
  role: MessageRole;
  /** Structural kind of the entry. Absent on legacy rows, which are plain text. */
  kind?: MessageKind;
  content: string;
  toolName?: string | null;
  toolInput?: string | null;
  /** Outcome of a tool_call / tool_result entry. */
  toolStatus?: ToolStatus | null;
  /** Short tool output or error message (truncated by the daemon). */
  toolOutput?: string | null;
  /** Unique id shared by a tool_call and its matching tool_result, so the UI can merge them. */
  toolCallId?: string | null;
  /** Files read, edited or written by this step (absolute or repo relative paths). */
  filePaths?: string[] | null;
  /**
   * Measured time in milliseconds: length of a reasoning block, or call to result for a tool
   * call. Null or absent when unknown (transcripts imported from an agent's own logs).
   */
  durationMs?: number | null;
  /** Full tool output kept apart from the transcript when the inline preview is clipped. */
  spillId?: string | null;
  /** Size in bytes of that full output. */
  spillBytes?: number | null;
  createdAt: string;
}

export type ApprovalStatus = "pending" | "allowed" | "denied";

export interface ApprovalRequest {
  id: string;
  sessionId: string;
  agentType: AgentType;
  toolName: string;
  description: string;
  payloadJson: string;
  status: ApprovalStatus;
  createdAt: string;
  resolvedAt: string | null;
}

export type MissionStatus = "planning" | "running" | "waiting_human" | "completed" | "failed" | "stopped";

export interface MissionStep {
  id: string;
  title: string;
  agentType: AgentType;
  projectPath: string;
  sessionId: string | null;
  status: "pending" | "running" | "completed" | "failed";
  attempts: number;
  lastOutput: string;
}

export interface JarvisMission {
  id: string;
  goal: string;
  language: ResolvedLanguage;
  status: MissionStatus;
  steps: MissionStep[];
  summary: string;
  createdAt: string;
  updatedAt: string;
}

export interface JarvisMessage {
  id: string;
  role: "user" | "jarvis";
  source: "voice" | "text" | "autonomous";
  language: ResolvedLanguage;
  text: string;
  speechText: string | null;
  actions: JarvisActionResult[];
  missionId: string | null;
  createdAt: string;
}

export interface JarvisActionResult {
  tool: string;
  ok: boolean;
  summary: string;
  sessionId?: string;
  projectId?: string;
  /** Agent driven by this action, when it starts or continues a session. */
  agentType?: AgentType;
}

/** Semantic area of a saved memory, inspired by Nod's categorized memory view. */
export type MemoryArea = "about" | "preferences" | "people" | "routines" | "lessons";

/** Lifecycle stage of a saved memory. */
export type MemoryStage = "tentative" | "observed" | "stated" | "archived";

/** A fact the assistant keeps about the user: read from a conversation, or written by hand. */
export interface AssistantFact {
  id: string;
  text: string;
  source: "auto" | "user";
  area?: MemoryArea;
  stage?: MemoryStage;
  expiresAt?: string | null;
  archiveReason?: string | null;
  mentionCount?: number;
  /** Origin chat message id when the fact was learned from a conversation. */
  sourceMessageId?: string | null;
  /** Short excerpt of the user's message where this fact originated. */
  sourceExcerpt?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** One entry of the credential vault, as the app and the assistant see it: the secret stays in the Keychain. */
export interface VaultEntry {
  id: string;
  title: string;
  /** The site the entry is for: scheme and host only. A fill goes only to a page of that origin. */
  url: string;
  username: string;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
}

/** Category of an owner trust or autonomy rule. */
export type RuleCategory = "approval" | "autonomy" | "preference";

/** A persistent rule authored by the user that guides the assistant's trust boundaries. */
export interface AssistantRule {
  id: string;
  text: string;
  category: RuleCategory;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

/** One historical snapshot of a learned skill before an edit. */
export interface LearnedSkillVersion {
  version: number;
  body: string;
  updatedAt: string;
  note?: string;
}

/** A reusable, versioned procedure learned from tasks or authored by the user. */
export interface LearnedSkill {
  id: string;
  name: string;
  description: string;
  body: string;
  version: number;
  history: LearnedSkillVersion[];
  stale: boolean;
  sourceSessionId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A live action proposed by the assistant waiting for an interactive confirm/decline. */
export interface PendingProposal {
  id: string;
  kind: "create" | "delete" | "mission" | "tool";
  title: string;
  what: string;
  detail: string;
  timing?: ScheduleTiming;
  agentType?: AgentType;
  /** Owner rule that triggered server-side confirmation, when applicable. */
  ruleText?: string | null;
  proposedAt: number;
  expiresAt: number;
}

/** Daily cumulative spending point for the Usage chart. */
export interface UsageDailyPoint {
  day: string;
  spentUsd: number;
  cumulativeUsd: number;
  turns: number;
}

/** One row in the unified activity & spending ledger. */
export interface UsageLedgerEntry {
  id: string;
  kind: "session" | "schedule" | "jarvis";
  sessionId: string | null;
  title: string;
  agentType: AgentType | "jarvis";
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  model: string | null;
  status: string;
  summary: string;
  createdAt: string;
  day: string;
}

/** Monthly spending summary, daily series, forecast, and activity ledger. */
export interface UsageReport {
  month: string;
  monthlyBudgetUsd: number | null;
  taskCheckInUsd: number | null;
  spentUsd: number;
  projectedMonthUsd: number;
  remainingUsd: number | null;
  budgetReached: boolean;
  todayUsd: number;
  totalTurns: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  daysElapsed: number;
  daysInMonth: number;
  dailySeries: UsageDailyPoint[];
  entries: UsageLedgerEntry[];
}

/** A suggested scheduled task generated from projects, recent conversations, or curated presets. */
export interface ScheduleIdea {
  id: string;
  title: string;
  description: string;
  prompt: string;
  timing: ScheduleTiming;
  agentType: AgentType;
  projectId: string | null;
  source: "curated" | "conversation" | "project";
  estimatedMonthlyRuns: number;
  estimatedMonthlyCostUsd: number | null;
}

/** The memory of the assistant, as the settings and Memory panel read it. */
export interface AssistantMemoryPayload {
  enabled: boolean;
  /** The latest first. */
  facts: AssistantFact[];
  /** Messages still in the conversation of the assistant. */
  conversationMessages: number;
  /** Owner trust and autonomy rules. */
  rules?: AssistantRule[];
  /** Versioned learned procedures. */
  learnedSkills?: LearnedSkill[];
  /** Owner standing instructions injected with every assistant request. */
  standingInstruction?: string;
  /** Sanitized personal writing style description (tone/structure only, no personal data). */
  writingStyle?: string;
}

export type SessionGoalPhase = "active" | "paused" | "blocked" | "complete";

/** A line the agent ends its reply with once the session objective is fully met. */
export const GOAL_COMPLETION_MARKER = "OBJECTIF_ATTEINT";
export const DEFAULT_GOAL_MAX_ROUNDS = 10;
export const MAX_GOAL_ROUNDS = 50;

export interface SessionGoal {
  id: string;
  sessionId: string;
  objective: string;
  phase: SessionGoalPhase;
  /** Present exactly while the phase is blocked. */
  blockedReason: { code: string; message: string } | null;
  /** Continuation rounds started for this objective. Human turns do not count. */
  roundsStarted: number;
  maxRounds: number;
  createdAt: string;
  updatedAt: string;
}

/** What one agent turn reported about its model usage. Every count is a token count. */
export interface TurnUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number | null;
  model: string | null;
  createdAt?: string;
}

export interface SessionUsageSummary {
  /** Turns that reported a usage. */
  turns: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number | null;
  /** Usage of the most recent turn that reported one. */
  last: TurnUsage | null;
}

export type ScheduleTiming =
  /** One run at an ISO instant that must be in the future when the task is saved. */
  | { kind: "once"; at: string }
  /** A run every N minutes, aligned on the creation time. N is at least 1. */
  | { kind: "every"; everyMinutes: number }
  /** A run every day at a local time (HH:mm). */
  | { kind: "daily"; time: string }
  /** A run on the given ISO weekdays (1 is Monday, 7 is Sunday) at a local time (HH:mm). */
  | { kind: "weekly"; weekdays: number[]; time: string };

/** A new session per run, or one session reused by every run. */
export type ScheduleTarget = "new" | "reuse";

export type ScheduleRunStatus = "completed" | "failed" | "skipped";

export interface ScheduleRun {
  id: string;
  scheduleId: string;
  scheduledFor: string;
  sessionId: string | null;
  status: ScheduleRunStatus;
  /** Set when the run was not delivered because its occurrence fell out of the catch-up window. */
  reason?: "missed";
  error: string | null;
  createdAt: string;
}

export interface ScheduleRecord {
  id: string;
  title: string;
  prompt: string;
  agentType: AgentType;
  projectId: string | null;
  cwd: string | null;
  timing: ScheduleTiming;
  target: ScheduleTarget;
  enabled: boolean;
  /** When true, suppress external/noisy recap notifications if the run's output is unchanged. */
  onlyWhenChanged?: boolean;
  /** Normalized content hash of the last completed run's output for change detection. */
  lastOutputHash?: string | null;
  /** The reused session, once the first run created it. */
  sessionId: string | null;
  /** The session of the last run, once there was one. Computed, never stored. */
  lastSessionId?: string | null;
  lastRunAt: string | null;
  nextRunAt: string | null;
  runCount: number;
  createdAt: string;
  updatedAt: string;
  /** Set by the daemon when the folder the task runs in is gone. Computed, never stored. */
  folderMissing?: boolean;
}

export interface SkillSummary {
  name: string;
  /** Null when the SKILL.md header gives none. */
  description: string | null;
  /** Project skills come from the working directory, user skills from the home directory. */
  origin: "project" | "user";
  /** Family of tools that reads this folder. */
  scope: "claude" | "agents" | "zcode";
  path: string;
}

/** A skill of a base bundled with ThinnyTT, read by the agent when an order matches it. */
export interface BaseSkill {
  /** The name the skill gives itself in its SKILL.md, followed by its source when another one holds the same name. */
  name: string;
  description: string;
  /** The plugin the skill comes from. */
  source: string;
  /** Folder holding SKILL.md and the files it refers to. */
  dir: string;
  /** Absolute path of SKILL.md. */
  file: string;
  /** True when the folder holds scripts the skill may ask the agent to run. */
  hasScripts: boolean;
  /** Tools the skill drives that were not found on the machine when the base was served; absent when all is there. */
  needs?: string[];
}

/** Where a bundled skill base comes from. */
export interface SkillBaseInfo {
  id: string;
  name: string;
  repository: string;
  license: string;
  version: string | null;
  tag: string | null;
  commit: string | null;
  count: number;
}

/** What the skills of a source drive, and how the source says to get it. */
export interface SkillRequirement {
  /** The commands the skills run. The source is ready when one of them is on the PATH. */
  tools: string[];
  /** How to get them, as the source writes it; null when there is nothing to install. */
  install: string | null;
  /** True when the skills stay useful without the tools: they then stay in the automatic choice. */
  optional: boolean;
  /** True for a command the system also ships (like `od`): one found in the system folders is not the tool. */
  ignoreSystem?: boolean;
}

/** The MCP server a plugin declares for the agents, when it declares one. */
export interface SkillMcpServer {
  name: string;
  command: string;
  args: string[];
}

/** One source of the skill base: a plugin whose skills are bundled, with what they need to work. */
export interface SkillSourceInfo extends SkillBaseInfo {
  /** The line the plugin gives itself in its manifest, when it has one. */
  description: string | null;
  requirement: SkillRequirement | null;
  mcp: SkillMcpServer | null;
  /** False when the requirement is not optional and none of its tools is on the PATH of the daemon. */
  ready: boolean;
}

export interface SearchResult {
  sessionId: string;
  title: string;
  projectName: string;
  agentType: AgentType;
  status: SessionStatus;
  archivedAt: string | null;
  /** Text around the match, or the session summary when only the title matched. */
  snippet: string;
  createdAt: string;
  lastActivityAt: string | null;
}

export interface ThinnySettings {
  language: LanguageCode;
  voiceMode: VoiceMode;
  ttsEnabled: boolean;
  autoSpeakReplies: boolean;
  defaultAgent: AgentType;
  jarvisAutonomousEnabled: boolean;
  jarvisMaxRetries: number;
  jarvisProvider: JarvisProvider;
  jarvisBaseUrl: string;
  jarvisModel: string;
  agentModels: AgentModelMap;
  acpCommand: string;
  computerUseEnabled: boolean;
  computerUseRequireApproval: boolean;
  /** When true, each order is briefed with the skills of the base that answer it. */
  skillAutoSelect: boolean;
  /**
   * When true, a model chooses the skills among those the words of the order preselected. Without
   * a model, or when it fails, the order of that preselection stands.
   */
  skillModelChoice: boolean;
  voiceHotkey: string;
  slimeVisible: boolean;
  // When true the microphone stays armed between orders (no hotkey needed for each command)
  alwaysOnMicrophone: boolean;
  // When true, the always-on microphone only takes an order after the wake phrase ("hello <name>")
  wakeWordEnabled: boolean;
  /** What the interface, the voice and the prompts call the assistant. */
  assistantName: string;
  /** When true the assistant recalls the conversation and what it learned about the user. */
  assistantMemory: boolean;
  /** Layout of the dashboard centre in Expert mode. */
  dashboardTheme: DashboardTheme;
  /** Workspace experience mode: playful chat-first Simple mode, or full Expert orchestrator console. */
  experienceMode: ExperienceMode;
  /** Optional monthly spending cap in USD. Null means no monthly cap. */
  monthlyBudgetUsd: number | null;
  /** Optional per-task cost check-in threshold in USD. Null means no check-in cap. */
  taskCheckInUsd: number | null;
  /** When true, recurring schedules defer execution during quiet hours. */
  quietHoursEnabled: boolean;
  /** Quiet hours start time (local HH:mm). */
  quietHoursStart: string;
  /** Quiet hours end time (local HH:mm). */
  quietHoursEnd: string;
  /** Persistent owner standing instructions injected alongside trust rules. */
  standingInstruction: string;
  /** Sanitized personal writing style (tone, length, greetings; no emails/URLs/numbers). */
  writingStyle: string;
  /** When true, the recap of a finished scheduled task goes to the allowed Telegram conversations. */
  telegramRecaps: boolean;
  /** Identifiers of the Telegram conversations allowed to talk to the assistant and receive recaps. */
  telegramChats: number[];
  /** When true, the recap of a finished scheduled task also goes to the owner's own WhatsApp number. */
  whatsappRecaps: boolean;
  /** Identifier Meta gives to the WhatsApp Business number that sends (digits only). Empty when not set. */
  whatsappPhoneNumberId: string;
  /** The owner's own number with its country code (digits only): the only recipient allowed. */
  whatsappRecipient: string;
  /** Canonical origin of the n8n instance. Only n8n Cloud from the settings; another public host only through the environment. */
  n8nBaseUrl: string;
  /** When true, the assistant gets an isolated browser (a throwaway profile) in addition to Computer Use. */
  isolatedBrowserEnabled: boolean;
  /** What runs the isolated browser: a Chromium of the machine, or a container. */
  isolatedBrowserRunner: "chrome" | "docker";
  /** When true, the assistant looks at the mailbox by itself and says what needs the owner. */
  automaticPreparation: boolean;
  agentBinaries: {
    claude: string;
    zcode: string;
    hermes: string;
    node: string;
  };
}

/**
 * Variable of the daemon that holds the key of its assistant when one is saved in the settings:
 * filled from the macOS Keychain at start, never inherited by the agents the daemon starts.
 */
export const ASSISTANT_KEY_VAR = "THINNY_ASSISTANT_KEY";

export interface ModelsCatalogPayload {
  providers: Record<JarvisProvider, string[]>;
  agents: Record<AgentType, string[]>;
  configuredEnvKeys: {
    anthropic: boolean;
    openai: boolean;
    openaiCompatible: boolean;
  };
  /** Whether a key of the assistant is saved in the Keychain. Says nothing of the key. */
  assistantKeySaved: boolean;
}

export interface ComputerUseStatus {
  available: boolean;
  helperPath: string | null;
  accessibility: boolean;
  screenRecording: boolean;
  screenWidth: number;
  screenHeight: number;
  enabled: boolean;
  requireApproval: boolean;
  error?: string;
}

export interface ComputerUseAppInfo {
  pid: number;
  name: string;
  bundleId: string | null;
  active: boolean;
}

export interface ComputerUseWindowInfo {
  windowId: number;
  pid: number;
  appName: string;
  title: string;
  bounds: { x: number; y: number; width: number; height: number };
}

export interface ComputerUseAxNode {
  role: string;
  title: string | null;
  value: string | null;
  description: string | null;
  enabled: boolean;
  focused: boolean;
  bounds: { x: number; y: number; width: number; height: number } | null;
  depth: number;
}

export type ComputerUseActionName =
  | "status"
  | "request_permissions"
  | "list_apps"
  | "list_windows"
  | "ax_tree"
  | "find_elements"
  | "click_element"
  | "screenshot"
  | "open_app"
  | "open_url"
  | "click"
  | "move"
  | "scroll"
  | "type"
  | "key"
  | "wait";

export interface ComputerUseActionRequest {
  action: ComputerUseActionName;
  app?: string;
  pid?: number;
  windowId?: number;
  url?: string;
  query?: string;
  role?: string;
  index?: number;
  x?: number;
  y?: number;
  button?: "left" | "right";
  clicks?: number;
  dx?: number;
  dy?: number;
  text?: string;
  clear?: boolean;
  pressEnter?: boolean;
  combo?: string;
  delayMs?: number;
  maxDepth?: number;
  maxNodes?: number;
  label?: string;
}

export interface ComputerUseActionResult {
  ok: boolean;
  action: ComputerUseActionName;
  data?: unknown;
  error?: string;
  durationMs?: number;
  stepId?: string;
}

export interface ComputerUseBatchRequest {
  steps: ComputerUseActionRequest[];
  stopOnError?: boolean;
  defaultDelayMs?: number;
  title?: string;
}

export interface ComputerUseBatchResult {
  ok: boolean;
  batchId: string;
  completed: number;
  total: number;
  durationMs: number;
  results: ComputerUseActionResult[];
  error?: string;
}

export interface ComputerUseStepEvent {
  id: string;
  batchId?: string | null;
  stepIndex?: number;
  stepTotal?: number;
  action: ComputerUseActionName;
  label: string;
  detail?: string;
  status: "running" | "ok" | "error";
  durationMs?: number;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * What the built subtitle of the slime says, so the interface can phrase it in its own
 * language. Null when the subtitle came in as free text (from the daemon or from the voice).
 */
export type SlimeStatus =
  | { kind: "listening" }
  | { kind: "thinking" }
  | { kind: "speaking" }
  | { kind: "approvals"; count: number }
  | { kind: "running"; count: number; total: number }
  | { kind: "open"; count: number }
  | { kind: "ready" };

export interface SlimeStatePayload {
  mood: SlimeMood;
  activeSessionCount: number;
  runningCount: number;
  pendingApprovalCount: number;
  errorCount: number;
  subtitle: string;
  status: SlimeStatus | null;
  activeSessions: Array<{
    id: string;
    title: string;
    projectName: string;
    agentType: AgentType;
    status: SessionStatus;
    lastSummary: string;
    progressText?: string | null;
    lastActivityAt?: string | null;
    updatedAt: string;
  }>;
  pendingApprovals: ApprovalRequest[];
}

export interface AgentAvailability {
  agentType: AgentType;
  installed: boolean;
  binaryPath: string | null;
  acpAvailable: boolean;
  version: string | null;
}

export interface DaemonSnapshot {
  projects: ProjectRecord[];
  sessions: SessionRecord[];
  approvals: ApprovalRequest[];
  missions: JarvisMission[];
  jarvisMessages: JarvisMessage[];
  settings: ThinnySettings;
  slimeState: SlimeStatePayload;
  agents: AgentAvailability[];
  computerUseSteps?: ComputerUseStepEvent[];
  schedules?: ScheduleRecord[];
  pendingProposal?: PendingProposal | null;
  rules?: AssistantRule[];
  learnedSkills?: LearnedSkill[];
}

/**
 * Speech payload emitted on `jarvis.speak` WebSocket events.
 * Both the WebSocket event and the `POST /api/jarvis/message` HTTP response
 * carry the identical `speakId` (fresh UUID per reply, independent of `messageId`)
 * so native shells can deduplicate spoken playback across channels.
 */
export interface JarvisSpeakPayload {
  speakId: string;
  text: string;
  speechText: string;
  language: ResolvedLanguage;
  messageId: string;
}

export type StreamChannel = "text" | "thinking";

export interface SessionStreamDelta {
  sessionId: string;
  delta: string;
  /** True on the last event of a turn. */
  done: boolean;
  /** Which live buffer the delta belongs to. Missing means the answer text. */
  kind?: StreamChannel;
  /** Empties the live buffer of `kind` (after its content was persisted as a message). */
  reset?: boolean;
}

export type ServerEvent =
  | { type: "snapshot"; payload: DaemonSnapshot }
  | { type: "project.updated"; payload: ProjectRecord }
  | { type: "project.deleted"; payload: { id: string } }
  | { type: "session.updated"; payload: SessionRecord }
  | { type: "session.message"; payload: SessionMessage }
  | { type: "session.stream_delta"; payload: SessionStreamDelta }
  /** The goal of a session changed, or was cleared (`goal` is then null). */
  | { type: "session.goal.updated"; payload: { sessionId: string; goal: SessionGoal | null } }
  | { type: "schedule.updated"; payload: ScheduleRecord }
  | { type: "schedule.deleted"; payload: { id: string } }
  | { type: "approval.created"; payload: ApprovalRequest }
  | { type: "approval.resolved"; payload: ApprovalRequest }
  | { type: "jarvis.message"; payload: JarvisMessage }
  | { type: "jarvis.mission_updated"; payload: JarvisMission }
  | { type: "jarvis.proposal"; payload: PendingProposal | null }
  | { type: "rules.updated"; payload: AssistantRule[] }
  | { type: "learned_skills.updated"; payload: LearnedSkill[] }
  | {
      type: "jarvis.speak";
      payload: JarvisSpeakPayload;
    }
  | { type: "slime.state"; payload: SlimeStatePayload }
  | { type: "settings.updated"; payload: ThinnySettings }
  | { type: "computer_use.step"; payload: ComputerUseStepEvent }
  | { type: "computer_use.clear"; payload: Record<string, never> };

export function isSessionVisibleInSlime(session: Pick<SessionRecord, "status" | "closedAt" | "archivedAt">): boolean {
  return session.status !== "archived" && session.archivedAt === null && session.closedAt === null;
}

/** The voice states the slime knows: `standby` is the always-on microphone waiting for its wake phrase. */
export type SlimeVoiceState = "idle" | "listening" | "thinking" | "speaking" | "standby";

export function computeSlimeMood(params: {
  voiceState: SlimeVoiceState;
  sessions: SessionRecord[];
  pendingApprovals: ApprovalRequest[];
}): SlimeMood {
  if (params.voiceState === "listening") return "listening";
  if (params.voiceState === "speaking") return "speaking";
  if (params.voiceState === "thinking") return "thinking";
  const openSessions = params.sessions.filter(isSessionVisibleInSlime);
  if (params.pendingApprovals.some((a) => a.status === "pending")) {
    return "needs_approval";
  }
  if (openSessions.some((s) => s.status === "waiting_approval")) {
    return "needs_approval";
  }
  if (openSessions.some((s) => s.status === "error")) {
    return "error";
  }
  if (openSessions.some((s) => s.status === "running")) {
    return "working";
  }
  // Waiting for the wake phrase is the calmest armed state: anything that needs the reader wins.
  if (params.voiceState === "standby") return "standby";
  return "idle";
}

export function buildSlimeState(params: {
  voiceState: SlimeVoiceState;
  sessions: SessionRecord[];
  approvals: ApprovalRequest[];
  subtitle?: string;
}): SlimeStatePayload {
  const openSessions = params.sessions.filter(isSessionVisibleInSlime);
  const pendingApprovals = params.approvals.filter((a) => a.status === "pending");
  const runningCount = openSessions.filter((s) => s.status === "running").length;
  const errorCount = openSessions.filter((s) => s.status === "error").length;
  const mood = computeSlimeMood({
    voiceState: params.voiceState,
    sessions: params.sessions,
    pendingApprovals,
  });

  let subtitle = params.subtitle ?? "";
  let status: SlimeStatus | null = null;
  if (!subtitle) {
    if (mood === "listening") {
      subtitle = "Listening...";
      status = { kind: "listening" };
    } else if (mood === "thinking") {
      subtitle = "Thinking...";
      status = { kind: "thinking" };
    } else if (mood === "speaking") {
      subtitle = "Speaking...";
      status = { kind: "speaking" };
    } else if (pendingApprovals.length > 0) {
      subtitle = `${pendingApprovals.length} approval waiting`;
      status = { kind: "approvals", count: pendingApprovals.length };
    } else if (runningCount > 0) {
      subtitle = `${runningCount} active / ${openSessions.length} open`;
      status = { kind: "running", count: runningCount, total: openSessions.length };
    } else if (openSessions.length > 0) {
      subtitle = `${openSessions.length} open session${openSessions.length > 1 ? "s" : ""}`;
      status = { kind: "open", count: openSessions.length };
    } else {
      subtitle = "Ready";
      status = { kind: "ready" };
    }
  }

  return {
    mood,
    activeSessionCount: openSessions.length,
    runningCount,
    pendingApprovalCount: pendingApprovals.length,
    errorCount,
    subtitle,
    status,
    activeSessions: openSessions.slice(0, 20).map((s) => ({
      id: s.id,
      title: s.title,
      projectName: s.projectName,
      agentType: s.agentType,
      status: s.status,
      lastSummary: s.lastSummary,
      progressText: s.progressText ?? null,
      lastActivityAt: s.lastActivityAt ?? null,
      updatedAt: s.updatedAt,
    })),
    pendingApprovals,
  };
}

export const DEFAULT_DAEMON_PORT = 47321;

export const PROVIDER_MODEL_PRESETS: Record<JarvisProvider, string[]> = {
  auto: [
    "claude-sonnet-4-6",
    "claude-sonnet-4-20250514",
    "gpt-5.4-mini",
    "gpt-4o-mini",
    "glm-5.4",
  ],
  anthropic: [
    "claude-sonnet-4-6",
    "claude-opus-4-6",
    "claude-haiku-4-5",
    "claude-sonnet-4-20250514",
  ],
  openai: [
    "gpt-5.4",
    "gpt-5.4-mini",
    "gpt-4o",
    "gpt-4o-mini",
    "o3-mini",
  ],
  "openai-compatible": [
    "glm-5.4",
    "glm-4.7",
    "deepseek-chat",
    "deepseek-reasoner",
    "qwen-2.5-coder-32b-instruct",
  ],
  "local-cli": [
    "claude",
    "zcode",
    "hermes",
  ],
  deterministic: [],
};

export const AGENT_MODEL_PRESETS: Record<AgentType, string[]> = {
  claude: [
    "claude-sonnet-4-6",
    "claude-opus-4-6",
    "claude-haiku-4-5",
    "claude-sonnet-4-20250514",
  ],
  zcode: [
    "glm-5.4",
    "glm-4.7",
    "glm-4.5-air",
  ],
  hermes: [
    "glm-5.4",
    "glm-5.3",
    "claude-sonnet-4-6",
    "gpt-5.4",
  ],
  acp: [],
};

/** The assistant's name when the setting is empty or invalid. */
export const DEFAULT_ASSISTANT_NAME = "Jarvis";
/** Longest assistant name kept by `normalizeAssistantName`. */
export const ASSISTANT_NAME_MAX_LENGTH = 24;

/**
 * The assistant name as stored and shown: one line, 24 characters at most, letters, digits,
 * spaces, apostrophes, hyphens and periods only. Anything else falls back to the default.
 */
export function normalizeAssistantName(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_ASSISTANT_NAME;
  const folded = value.normalize("NFKC").replace(/[^\p{L}\p{N} '\-.]+/gu, " ").replace(/\s+/gu, " ").trim();
  const name = Array.from(folded).slice(0, ASSISTANT_NAME_MAX_LENGTH).join("").trim();
  return name.length > 0 ? name : DEFAULT_ASSISTANT_NAME;
}

/** What a finished answer splits into once its recap is taken out. */
export interface SplitRecap {
  /** The lines of the recap, or null when the text carries none. */
  recap: string | null;
  /** The text without the recap block. */
  details: string;
  /** The first line of the recap without its bullet, cut short, or null. */
  headline: string | null;
}

/**
 * The recap an agent wrote for someone who was away: a fenced block whose language is `recap`.
 * An answer without a closed block is returned as it is.
 */
export function splitRecap(text: string): SplitRecap {
  if (!text.includes("```")) return { recap: null, details: text, headline: null };
  const { recap, headline, details } = splitTaskOutput(text);
  return recap === null ? { recap: null, details: text, headline: null } : { recap, headline, details };
}

/** Layout of the dashboard centre: the sign bands of the Simple theme, or the mixing console. */
export type DashboardTheme = "simple" | "advanced";

/** One of the two themes; anything else is the default one. */
export function normalizeDashboardTheme(value: unknown): DashboardTheme {
  return value === "advanced" ? "advanced" : "simple";
}

/** Workspace experience mode: approachable chat-first Simple mode or full Expert console. */
export type ExperienceMode = "simple" | "expert";

/** Normalizes any unknown mode value back to "simple". */
export function normalizeExperienceMode(value: unknown): ExperienceMode {
  return value === "expert" ? "expert" : "simple";
}

const VALID_MEMORY_AREAS: readonly MemoryArea[] = ["about", "preferences", "people", "routines", "lessons"];

export function normalizeMemoryArea(value: unknown): MemoryArea {
  return typeof value === "string" && VALID_MEMORY_AREAS.includes(value as MemoryArea)
    ? (value as MemoryArea)
    : "about";
}

const VALID_MEMORY_STAGES: readonly MemoryStage[] = ["tentative", "observed", "stated", "archived"];

export function normalizeMemoryStage(value: unknown, fallback: MemoryStage = "observed"): MemoryStage {
  return typeof value === "string" && VALID_MEMORY_STAGES.includes(value as MemoryStage)
    ? (value as MemoryStage)
    : fallback;
}

const VALID_RULE_CATEGORIES: readonly RuleCategory[] = ["approval", "autonomy", "preference"];

export function normalizeRuleCategory(value: unknown): RuleCategory {
  return typeof value === "string" && VALID_RULE_CATEGORIES.includes(value as RuleCategory)
    ? (value as RuleCategory)
    : "approval";
}

/** Validates a local HH:mm time string, falling back when malformed. */
export function normalizeClockTime(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const match = value.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return fallback;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return fallback;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/**
 * Sanitizes a personal writing style description (Nod's "drafts that sound like you"):
 * keeps only tone, length, greeting and formatting habits by stripping emails, URLs,
 * phone/account numbers, and quoted reply blocks.
 */
export function sanitizeWritingStyle(value: unknown): string {
  if (typeof value !== "string") return "";
  let text = value.replace(/\r\n?/g, "\n");
  // Drop quoted reply tails or forwarded blocks
  text = text
    .split("\n")
    .filter((line) => !/^\s*>/.test(line))
    .join(" ");
  // Strip URLs, emails, and long numeric identifiers (phones, accounts, card-like digits)
  text = text
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "")
    .replace(/(?:\+?\d[\d\s().-]{5,}\d)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.slice(0, 600);
}

/** A number as the settings keep it: digits only, at most `max` of them, or empty. */
export function normalizeDigitsSetting(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/\D+/g, "").slice(0, max);
}

/**
 * The address of an n8n instance as the settings keep it: n8n Cloud only (`name.app.n8n.cloud` or
 * `name.n8n.run`), as an `https` origin without a path. Anything else, a local network address, another
 * host or another scheme, is refused here: another host goes through the environment of the daemon.
 */
export function normalizeN8nBaseUrlSetting(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  const match = trimmed.match(
    /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:app\.n8n\.cloud|n8n\.run)\/?$/i,
  );
  if (!match) return "";
  return `https://${trimmed.slice(8).replace(/\/+$/, "")}`.toLowerCase();
}

export const DEFAULT_SETTINGS: ThinnySettings = {
  language: "fr",
  voiceMode: "local",
  ttsEnabled: true,
  autoSpeakReplies: true,
  defaultAgent: "claude",
  jarvisAutonomousEnabled: true,
  jarvisMaxRetries: 2,
  jarvisProvider: "auto",
  jarvisBaseUrl: "",
  jarvisModel: "claude-sonnet-4-6",
  agentModels: {
    claude: "",
    zcode: "",
    hermes: "",
    acp: "",
  },
  acpCommand: "",
  computerUseEnabled: true,
  computerUseRequireApproval: false,
  skillAutoSelect: true,
  skillModelChoice: true,
  voiceHotkey: "Option+Space",
  slimeVisible: true,
  alwaysOnMicrophone: false,
  wakeWordEnabled: true,
  assistantName: DEFAULT_ASSISTANT_NAME,
  assistantMemory: true,
  dashboardTheme: "simple",
  experienceMode: "simple",
  monthlyBudgetUsd: null,
  taskCheckInUsd: null,
  quietHoursEnabled: false,
  quietHoursStart: "22:00",
  quietHoursEnd: "08:00",
  standingInstruction: "",
  writingStyle: "",
  telegramRecaps: false,
  telegramChats: [],
  whatsappRecaps: false,
  whatsappPhoneNumberId: "",
  whatsappRecipient: "",
  n8nBaseUrl: "",
  isolatedBrowserEnabled: false,
  isolatedBrowserRunner: "chrome",
  automaticPreparation: false,
  agentBinaries: {
    claude: "claude",
    zcode: "/Applications/ZCode.app/Contents/Resources/glm/zcode.cjs",
    hermes: "hermes",
    node: "node",
  },
};
