import { MarketplaceService } from "./marketplace-service";
import type { FetchImpl } from "./marketplace";
import type { WidgetGlanceWriter } from "./widget-glance";
import { closeSync, constants, fstatSync, existsSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  SUBAGENTS_INLINE_MAX,
  resolveCommand,
  type CommandRecord,
  type HookAction,
  type SubagentDefinition,
  type SubagentDraft,
  type SubagentPatch,
  type SubagentExportTool,
  ACTION_STATUSES,
  ACTIONS_DONE_SHOWN,
  CONTEXT_FILE_NAMES,
  STAGE_NOTE_PREFIX,
  WORK_STAGES,
  actionOrder,
  alignActions,
  countActions,
  detectStage,
  isSubagent,
  isValidBranchName,
  normalizeStageModels,
  readProjectLinks,
  branchBusySessions,
  buildGlance,
  buildSlimeState,
  foldRoutineTitle,
  pageLineChanges,
  parsePendingBlock,
  parseRoutineProposals,
  routineProposalOrder,
  routineRefusal,
  PROJECT_LINKS_MAX,
  ROUTINE_LIMITS,
  sanitizeReportHtml,
  splitClosingBlocks,
  parseStageTag,
  pickTurnModel,
  placeAction,
  PROJECT_INSTRUCTIONS_MAX,
  PROJECT_KNOWLEDGE_MAX,
  stageModelsFor,
  type ActionStatus,
  type AgentAvailability,
  type AgentMatrixEntry,
  type AgentType,
  type ApprovalRequest,
  type BaseSkill,
  type ComputerUseStepEvent,
  type ContextFileName,
  type DaemonSnapshot,
  type GlancePayload,
  type HarnessFile,
  type HarnessInventory,
  type KnowledgePart,
  type OrderPreview,
  type ProjectAction,
  type ProjectActionsView,
  type ProjectBranches,
  type ProjectChangelog,
  type ProjectContextFile,
  type ProjectInspection,
  type ProjectInspectionSession,
  type ProjectRecord,
  type ProjectReportResult,
  type ProjectReportView,
  type ProjectSkillScope,
  type ProjectSkillUsage,
  type RoutineLang,
  type RoutinePageModel,
  type RoutinePending,
  type RoutineProposal,
  type RoutineProposalPatch,
  type RoutineProposalState,
  type RoutineRefusal,
  type RoutineRunEnd,
  type ScheduleRecord,
  type ScheduleRun,
  type ServerEvent,
  type SessionGoal,
  type SessionMessage,
  type SessionRecord,
  type SearchResult,
  type SessionUsageSummary,
  type SlimeStatePayload,
  type SpecialistAgent,
  type SubagentSummary,
  type StreamChannel,
  type ThinnySettings,
  type DeciderVerdictDto,
  type VoiceClockName,
  type WorkStage,
} from "@thinnytt/shared";
import { AcpAgentAdapter } from "./adapters/acp-client";
import { ClaudeAdapter } from "./adapters/claude";
import { CodexAdapter } from "./adapters/codex";
import { ThinnyAdapter } from "./adapters/thinny";
import { HermesAdapter } from "./adapters/hermes";
import {
  compactionNote,
  truncateSummary,
  type AgentAdapter,
  type DiscoveryRequest,
  type DiscoveredSession,
  type McpServerSpec,
  type TurnHandle,
  type TurnMessageEvent,
  type TurnResult,
  withTurnActivity,
} from "./adapters/types";
import type { AgentModelRoute } from "./thinny-agent/types";
import { ZCodeAdapter } from "./adapters/zcode";
import { readBuildStamp, type BuildStamp } from "./build-stamp";
import { COMPUTER_USE_NOTE } from "./computer-use-brief";
import { ComputerUseService } from "./computer-use";
import { Decider, type DeciderKind } from "./decider";
import { HookRunner, type HookContext } from "./hooks";
import { commandDraft } from "./automations";
import { stoppedSubtitle } from "./computer-use-guard";
import { parseCommand, SESSION_COMMANDS } from "./commands";
import { getDefaultDbPath, holdsOnlyImportedMessages, ThinnyDatabase, type SessionListFilters, type UpsertDiscoveredSessionInput } from "./db";
import {
  buildGoalRoundPrompt,
  goalRoundCapMessage,
  isGoalReached,
  normalizeGoalCap,
  normalizeGoalMaxRounds,
  normalizeGoalVerifyCommand,
  normalizeGoalObjective,
  summarizeUsage,
} from "./harness";
import { runGoalVerifier, type GoalVerifyRunner } from "./goal-verifier";
import {
  createGitBranch,
  createGitWorktree,
  deleteGitBranch,
  fetchGitRemote,
  getGitBranch,
  getGitDiff,
  getGitRepoRoot,
  getGitStatus,
  pushGitBranch,
  readGitBranches,
  readGitChangelog,
  readGitJournal,
  readGitRefs,
  switchGitBranch,
  trackGitBranch,
  type GitStatusInfo,
} from "./git";
import { ScheduleRunner, type ScheduleDelivery, type ScheduleInput } from "./schedule";
import { VoiceClockRecorder } from "./voice-clocks";
import { ReadinessService } from "./readiness";
import { AWAKE_BEAT_MS, AwakeWatch, readMacPower, type PowerProbe } from "./machine-awake";
import {
  buildRecoveryOrder,
  classifyFailure,
  FAILURE_TEXT,
  readFailure,
  recoveryPlan,
  RECOVERY_PROMISE,
  RECOVERY_RESET_GRACE_MS,
  RECOVERY_SOON_MS,
  type FailureKind,
  type FailureReading,
  type RecoveryPlan,
} from "./turn-recovery";
import { SCHEDULE_DENIED_TOOLS, SCHEDULED_BROWSER_NOTE } from "./schedule-policy";
import { chosenSkills } from "./skill-choice";
import { SKILL_NOTE_PREFIX, SkillBase, type SkillCandidate } from "./skill-base";
import {
  mergeSpecialistSkills,
  modelForSpecialist,
  slugOf,
  type SpecialistDesign,
} from "./specialist-design";
import { SpecialistRegistry } from "./specialists";
import { givesAwaySecret, MEMORY_NOTES_MAX_FACTS } from "./assistant-memory";
import { ProjectMemory, type ProjectModelAsk } from "./project-memory";
import { clipPushTitle, type PushEventState, type PushSessionEventPayload } from "./push-notifier";
import { SessionTitler } from "./session-titles";
import { EMPTY_PROJECT_SKILLS, heldOut, scopeIsOpen, skillInScope } from "./project-scope";
import {
  ensureBaseStoreLink,
  folderStackOf,
  linkableSkills,
  reconcileSkillLinks,
  scopeFromFolder,
  skillLinksOf,
  type FolderStack,
  type LinkableSkill,
  type SkillLinksOutcome,
} from "./project-folder-skills";
import { MAX_SELECTED } from "./skill-match";
import { readProjectJournal } from "./project-journal";
import {
  buildProjectReport,
  buildProjectTreeNodes,
  projectReportPath,
  readProjectReportStatus,
  readReportSignatureOnDisk,
  reportSignature,
  skillsOfProject,
  writeProjectReport,
} from "./project-report";
import { listSkills, type AgentSkillRoot } from "./skills";
import { skillUsageOf as computeSkillUsage } from "./skill-usage";
import { buildWakeOrder, closesWithReport } from "./task-recap";
import { buildStoppedFromOutside, isOutsideFailure, routineRuleProposals } from "./routine-rules";
import { RoutinePages, readLink, routinesPathOf, type LinkReader, type RoutineRunDetail } from "./routine-pages";
import { buildOrder, type BuiltOrder } from "./order-brief";
import { givesAwayKey, knowledgeDraftRequest, readKnowledgeSources, trimDraft } from "./project-knowledge";
import {
  definitionFromFile,
  exportedToolsOf,
  isSubagentExportTool,
  nextSlug,
  normalizeSubagentPatch,
  removeSubagentExport,
  SUBAGENT_SKILLS_MAX,
  writeSubagentExport,
} from "./subagents";
import { savedSkillName, SAVE_SKILL_BODY_MAX, writeSavedSkill } from "./skill-writer";
import { buildHarnessInventory, maskSecrets, readFrontMatter, readHarnessFiles, thinnyHarnessItems } from "./harness-inventory";
import { isInQuietHours, isMonthlyBudgetReached, monthRange } from "./usage-report";
import { computeOutputFingerprint, evaluateOwnerPolicy } from "./policy-guard";

const PROGRESS_THROTTLE_MS = 500;
/** One push about a session a minute at the most: an end that repeats is told once. */
const PUSH_DEDUP_MS = 60_000;

/** The marker a Computer Use approval carries in place of a session of an agent (D16). */
const COMPUTER_USE_APPROVAL_SESSION = "computer-use";
/** How many sessions per agent each discovery asks about by id, the most recent first. */
const DISCOVERY_REREAD_MAX = 200;
/**
 * How long a reading of the sessions may write without a pause, in milliseconds. Past it, the
 * reading hands the loop back: the daemon serves its requests and its sockets, then goes on.
 */
const DISCOVERY_SLICE_MS = 12;
/** One turn of the event loop: what a long reading takes between two of its slices. */
const yieldToEventLoop = (): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, 0));
/** How many native ids the backfill of the parents asks about at once. */
const BACKFILL_SLICE = 400;
const PROGRESS_MAX_CHARS = 200;
const THINKING_MAX_CHARS = 20_000;
const SCHEDULE_TITLE_MAX_CHARS = 72;
const PINNED_SKILLS_MAX = 5;
/** Sessions of a project the inspection lists, at the most: the count is given whatever the cap. */
const PROJECT_INSPECTION_SESSIONS_MAX = 50;
/** Skills of the base the inspection lists, at the most: the count is given whatever the cap. */
const PROJECT_INSPECTION_SKILLS_MAX = 60;
/** Start of the transcript note left when an order hands a session over to a specialist. */
const SPECIALIST_NOTE_PREFIX = "Specialist invoked: ";
/** An inventory read stays current for a minute; beyond, the next ask reads the files again. */
const HARNESS_TTL_MS = 60_000;
/** The bytes read of a file of the inventory asked alone. */
const HARNESS_READ_BYTES = 65_536;
/**
 * A file of settings or of installs is never shown beyond the names its items carry: a masking by
 * pattern is no proof that a file of settings holds no secret left.
 */
const HARNESS_FILE_NAMES_REFUSED = new Set([
  ".mcp.json",
  "settings.json",
  "settings.local.json",
  "config.json",
  "config.yaml",
  "installed_plugins.json",
  "known_marketplaces.json",
]);

/**
 * The home a reading of the inventory looks into, taken at each reading: the HOME the process
 * holds (a test sets it to a folder of its own), else the one of the account.
 */
function harnessHome(): string | null {
  return process.env.HOME || homedir();
}

/** Whether two scopes choose the same sources and the same skills, in the same order. */
function sameScope(a: ProjectSkillScope, b: ProjectSkillScope): boolean {
  return (
    a.sources.length === b.sources.length &&
    a.skills.length === b.skills.length &&
    a.sources.every((source, index) => source === b.sources[index]) &&
    a.skills.every((skill, index) => skill === b.skills[index])
  );
}

function formatProgressText(raw: string, maxLen = PROGRESS_MAX_CHARS): string | null {
  const normalized = raw.replace(/\s+/g, " ").trim();
  if (!normalized) return null;
  if (normalized.length <= maxLen) return normalized;
  return normalized.slice(-maxLen).trim();
}

/** Keeps the beginning and the end of a long reasoning block. */
function clipMiddle(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  const head = Math.ceil(maxLen * 0.8);
  const tail = Math.floor(maxLen * 0.15);
  return `${text.slice(0, head)}\n...\n${text.slice(text.length - tail)}`;
}

/**
 * Where the sessions of no project run: the tasks about an application rather than a folder.
 * Next to the database, so that a daemon of a test has its own.
 */
export function workspacePathOf(dbPath: string): string {
  return dbPath && dbPath !== ":memory:"
    ? join(dirname(resolve(dbPath)), "workspace")
    : join(tmpdir(), "thinnytt", "workspace");
}

/** `standby`: the always-on microphone is armed and waits for its wake phrase. */
export type VoiceState = "idle" | "listening" | "thinking" | "speaking" | "standby";

type GoalInput = { objective: unknown; maxRounds?: unknown; maxCostUsd?: unknown; maxMinutes?: unknown; verifyCommand?: unknown };

/** The scheduled turn that just ended, when its session ran one: its task, whether its result repeated the run before, and which run is its own. */
interface ScheduledTurn {
  scheduleId: string | null;
  unchanged: boolean;
  /** The newest run of the session when the order was sent: the run of the turn is the row that came after it. */
  knownRunId: string | null;
  /** The run a wake completes, known before its order is sent. */
  runId: string | null;
}

/** How a turn ended, for the page of the scheduled task it belongs to. */
interface RoutineTurnEnd {
  ok: boolean;
  /** The owner cut the turn. */
  cancelled: boolean;
  output: string | null;
  error: string | null;
  /** An objective is at work on the session: it has the next turn, nothing is woken. */
  goalBound: boolean;
}

/** How long a wake waits when the session of its run is at work on another order. */
const WAKE_RETRY_MS = 5 * 60_000;

/** The words of an answer without its closing blocks, cut to what the page of a task keeps. Line breaks stay. */
function routineAnswer(text: string): string | null {
  const cleaned = text.replace(/\u0000/g, "").trim();
  return cleaned ? Array.from(cleaned).slice(0, ROUTINE_LIMITS.answerChars).join("") : null;
}

/** The change a validated proposal asks for the task itself, in the shape the scheduler reads. */
function patchOfRoutine(patch: RoutineProposalPatch): Record<string, unknown> {
  return {
    ...(patch.timing ? { timing: patch.timing } : {}),
    ...(patch.onlyWhenChanged !== undefined ? { onlyWhenChanged: patch.onlyWhenChanged } : {}),
    ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
  };
}

export interface OrchestratorOptions {
  verifyRunner?: GoalVerifyRunner;
  fetchImpl?: FetchImpl;
  db: ThinnyDatabase;
  adapters?: Partial<Record<AgentType, AgentAdapter>>;
  autoDiscoverOnInit?: boolean;
  /**
   * How often the sessions of the other agents are read again while the daemon runs, in
   * milliseconds. Off (0) unless the daemon turns it on.
   */
  discoverIntervalMs?: number;
  /**
   * For a test: how long a reading may write without a pause, in milliseconds, in place of the
   * twelve of the daemon. Zero hands the loop back before every session.
   */
  discoverSliceMs?: number;
  computerUse?: ComputerUseService;
  /** Clock used by the schedules, in milliseconds since the epoch. Defaults to the system clock. */
  now?: () => number;
  /** Starts the periodic check of the schedules with `init`. Off by default: the daemon turns it on. */
  scheduler?: boolean;
  /** Folder holding the skill bases. Empty by default (no base): the daemon passes the bundled one. */
  skillBaseDir?: string;
  /** The skill bases themselves, for a test that fixes the PATH their tools are looked up in. */
  skillBase?: SkillBase;
  /**
   * The link, in the folder of ThinnyTT, that the skills of a project point at (see
   * `project-folder-skills.ts`). Only the daemon passes it, as it alone writes the home: without
   * it no skill is ever linked into a project, and a daemon of a test that wants links gives a
   * path of its own.
   */
  baseSkillsLink?: string;
  /**
   * For a test: the folder the transcripts of the built-in agent live in, in place of the home
   * of the daemon. A turn of a test must write nothing to the real home.
   */
  thinnySessionsDir?: string;
  /** For a test: the silence that ends a turn, in milliseconds, in place of the setting in minutes. */
  turnIdleTimeoutMs?: number;
  /**
   * Where the pages of the scheduled tasks are written. Default: a folder `routines` beside the
   * database. A daemon of a test gives a folder of its own.
   */
  routinesDir?: string;
  /**
   * Reads the links of the pages of the scheduled tasks. The daemon reads them for real when it is
   * omitted; a daemon of a test gives null, so that no page is ever asked from a test.
   */
  linkFetch?: LinkReader | null;
  /**
   * The folder of the files of the voice clocks (D4). Defaults to the runs of the home the
   * process holds: a daemon of a test gives a folder of its own and never writes the home.
   */
  voiceRunsDir?: string;
  /**
   * The file of the readiness report (D7). Defaults to readiness.json in the .thinnytt folder of
   * the home the process holds; null writes nothing (a test). A daemon of a test gives a file of
   * its own and never writes the home.
   */
  readinessFilePath?: string | null;
  /** For a test: what the hardware answers of the lid and the power. The real Mac is asked otherwise. */
  powerProbe?: PowerProbe;
  /** What the app in service was built from. Read beside the binary when not given. */
  buildStamp?: BuildStamp | null;
  /**
   * The writer of the glance the widget of the Mac reads. The server hands one when it builds
   * the daemon for real; left out (a test, an orchestrator handed over) it stays null and no
   * glance is ever written to a home.
   */
  widgetGlance?: WidgetGlanceWriter | null;
  /** For a test: what shows a folder of the Mac in the Finder, so that no window is ever opened from a test. The Finder itself when it is omitted. */
  revealInFinder?: (path: string) => Promise<void>;
}

export interface CreateSessionInput {
  subagentSlug?: string;
  projectId?: string;
  cwd?: string;
  agentType?: AgentType;
  model?: string | null;
  title?: string;
  prompt?: string;
  useWorktree?: boolean;
  worktreeBranch?: string;
  missionId?: string | null;
}

export interface SessionDetail {
  session: SessionRecord;
  messages: SessionMessage[];
  /** The subagents of the session, the oldest first. */
  subagents: SubagentSummary[];
  /** The session this one is a subagent of, once ThinnyTT knows it. Null for a main session or an orphan. */
  parent: { id: string; title: string } | null;
  gitDiff: string;
  gitStatus: GitStatusInfo;
  archiveSnapshot: { snapshotJson: string; archivedAt: string } | null;
  goal: SessionGoal | null;
  usage: SessionUsageSummary;
}

/** How a write on the branches of a project answers: the branches, or its code and reason. */
export type BranchOutcome = { ok: true; branches: ProjectBranches } | { ok: false; status: 400 | 404 | 409 | 502; error: string };

/** An order the daemon promised to run again, and when. */
interface PendingRecovery {
  plan: RecoveryPlan;
  order: string;
}

/** A session cannot be deleted while its turn runs: its agent is alive and would write into a session that is no more. */
export class SessionBusyError extends Error {
  public readonly code = "session_running";

  constructor() {
    super("The session is at work. Stop its turn before deleting it.");
  }
}

/** An agent still tells of a session its owner deleted: there is nothing left to write of it. */
export class SessionDeletedError extends Error {
  public readonly code = "session_deleted";

  constructor() {
    super("The session was deleted, and stays so though its agent still speaks of it.");
  }
}

/** What is answered of a folder that holds no repository. */
function emptyChangelog(): ProjectChangelog {
  return { isRepo: false, branch: null, head: null, production: null, upstream: null, toShip: null, behind: null, unpushed: null, diff: null, total: 0, commits: [], readError: null };
}

/** What is answered of a folder that holds no repository. */
function emptyBranches(): Omit<ProjectBranches, "canSwitch"> {
  return {
    isRepo: false,
    current: null,
    dirty: null,
    production: { ref: null, source: null, explicit: false, head: null },
    local: [],
    remote: [],
    merged: [],
    remoteUrl: null,
    pullRequestUrl: null,
    inService: null,
    toShip: null,
    behind: null,
    readError: null,
  };
}

/** Whether two paths name the same folder, through the links of the file system. */
function sameFolder(a: string, b: string): boolean {
  try {
    return realpathSync(resolve(a)) === realpathSync(resolve(b));
  } catch {
    return a === b;
  }
}

/** Asks the Finder to show a folder, selected in its window. Does nothing on another system than macOS. */
async function showFolderInFinder(path: string): Promise<void> {
  if (process.platform !== "darwin") return;
  const proc = Bun.spawn(["open", "-R", path], { stdout: "ignore", stderr: "ignore" });
  await proc.exited;
}

export class ThinnyOrchestrator {
  public readonly db: ThinnyDatabase;
  public readonly marketplace: MarketplaceService;
  public readonly computerUse: ComputerUseService;
  /** The clocks of the voice (D4): one JSONL file by request, the percentiles of the folder. */
  public readonly voiceClocks: VoiceClockRecorder;
  /** The readiness of the Mac (D7): the eight checks, the shell posts, the helper probes. */
  public readonly readiness: ReadinessService;
  /** The four questions of the decider (D15): around the steps and before a turn of the voice. */
  public readonly decider: Decider;
  /**
   * The lane the decider asks its questions on: the server sets it once the assistant exists. Without
   * it (a test, a deterministic assistant) every verdict of the decider is local.
   */
  public deciderAsker: ((kind: DeciderKind, facts: string) => Promise<string | null>) | null = null;
  /**
   * What tells the readiness whether an assistant lane is configured: the server sets it once
   * the assistant exists. Null in a test without the assistant, and then only the providers that need no key
   * count as configured.
   */
  public assistantConfiguredProbe: (() => boolean) | null = null;
  /**
   * The sender of the push events (a turn that ended, an approval that waits, a task whose run
   * failed): the server sets it once its notifier exists, the way it sets the lane of the
   * decider. Null sends nothing, and so do the setting off and a base without a subscription.
   * The sender is called after the event is recorded, never awaited by what raised it.
   */
  public pushSender: ((payload: PushSessionEventPayload) => void) | null = null;
  /** Creates, changes and runs the scheduled tasks. */
  public readonly hooks: HookRunner;
  public readonly schedules: ScheduleRunner;
  /** The skills bundled with ThinnyTT, briefed to the agent with the orders they answer. */
  public readonly skillBase: SkillBase;
  /**
   * The link, in the folder of ThinnyTT, that the skills of a project point at (see
   * `project-folder-skills.ts`): the path the daemon gave, or null, and then nothing is linked.
   */
  private readonly baseSkillsLink: string | null;
  /**
   * Asks a model which candidates answer an order: the names it kept, or null when it could not
   * choose. The daemon sets it; without it the words of the order decide alone.
   */
  public skillChooser:
    | ((order: string, candidates: readonly SkillCandidate[]) => Promise<string[] | null>)
    | null = null;
  /** The specialists of the daemon: a record per line of work, invoked by the orders of that line. */
  public readonly specialists: SpecialistRegistry;
  /**
   * Asks a model to write the profile of a specialist the first time an order needs one. The daemon
   * sets it; without it the words of the order alone write the profile.
   */
  public specialistDesigner:
    | ((order: string, candidates: readonly SkillCandidate[]) => Promise<SpecialistDesign | null>)
    | null = null;
  /**
   * Reads the route of the model the assistant chats with, for the built-in agent: the provider,
   * the key, the model. The daemon sets it, since the assistant is built after the orchestrator;
   * null, or left unset, answers that no model is configured.
   */
  public assistantRoute: (() => Promise<AgentModelRoute | null>) | null = null;
  /** The memory of the projects: reads the turns that end and keeps, per project, what stays true. */
  public readonly projectMemory: ProjectMemory;
  /** Names the sessions an agent left with the start of their first message as a title. */
  public readonly sessionTitles: SessionTitler;
  /** Whether the Mac is awake for good, from its heartbeat: a scheduled run waits for a wake that lasts. */
  public readonly awake: AwakeWatch;
  private awakeTimer: ReturnType<typeof setInterval> | null = null;
  /** Called when a scheduled task starts a turn in a session, so a channel can send its recap once it finishes. */
  public onScheduledTurn: ((session: SessionRecord, schedule: ScheduleRecord) => void) | null = null;
  private readonly adapters: Record<AgentType, AgentAdapter>;
  private readonly listeners = new Set<(event: ServerEvent) => void>();
  private readonly activeTurns = new Map<string, TurnHandle>();
  /** Actions whose launch is under way, from the refusal checks to the order sent: one session per card. */
  private readonly launching = new Set<string>();
  private readonly pendingApprovalResolvers = new Map<string, (decision: "allow" | "deny") => void>();
  private readonly progressTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly turnTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly lastProgressEmitAt = new Map<string, number>();
  private readonly autoDiscoverOnInit: boolean;
  private readonly schedulerEnabled: boolean;
  private readonly now: () => number;
  private readonly turnIdleTimeoutMs: number | null;
  private readonly discoverIntervalMs: number;
  private readonly discoverSliceMs: number;
  /** What the app in service was built from. Null in a test and in a binary built alone. */
  private readonly buildStamp: BuildStamp | null;
  /** The glance of the widget of the Mac. Null in a test: nothing is written to a home then. */
  private readonly widgetGlance: WidgetGlanceWriter | null;
  private discoverTimer: ReturnType<typeof setInterval> | null = null;
  private discovering = false;
  private agentsCache: AgentAvailability[] = [];
  private voiceState: VoiceState = "idle";
  private voiceSubtitle = "";
  private computerUseSteps: ComputerUseStepEvent[] = [];
  private computerUseSubtitle = "";
  private computerUseActive = false;
  private computerUseClearTimer: ReturnType<typeof setTimeout> | null = null;
  /** The MCP server that gives an agent the Computer Use tools, once the daemon serves its socket. */
  private computerUseMcp: McpServerSpec | null = null;
  /** The helpers of ArtCraft a turn of the built-in agent rides with, read for each turn in the folder of its session. */
  private craftSpecsFor: ((cwd: string) => McpServerSpec[]) | null = null;
  /** Sessions that belong to a scheduled task: every turn there reaches the web through Computer Use only. */
  private readonly scheduledSessions = new Set<string>();
  /** Maps an active scheduled turn's session id back to its owning schedule id for change detection. */
  private readonly scheduledRunScheduleId = new Map<string, string>();
  /** Sessions whose most recent scheduled turn matched the previous output hash (quiet suppression). */
  private readonly unchangedScheduledSessions = new Set<string>();
  /** What shows a folder in the Finder: the Finder, or what a test gives. */
  private readonly revealInFinder: (path: string) => Promise<void>;
  /** The page of each scheduled task, written again at each of its runs. */
  public readonly routinePages: RoutinePages;
  /** How the turn of a scheduled run ended before the row of its run was written, by session: read when the row comes. */
  private readonly routineEndsWaiting = new Map<string, { scheduled: ScheduledTurn; end: RoutineTurnEnd }>();
  /** The tasks whose improvement is being launched, until its session is created: nothing else is launched meanwhile. */
  private readonly buildLaunching = new Set<string>();
  /** The run a scheduled order completes, by session: the one a wake was planned for, else the row that comes after the newest one the session has. */
  private readonly scheduledTurnLastRun = new Map<string, { knownRunId: string | null; runId: string | null }>();
  /** When the running turn of a session started, to measure its duration when it ends. */
  private readonly turnStartedAt = new Map<string, number>();
  /** When the running turn of a session opened, on the clock of the heartbeat: whether the Mac slept across it. */
  private readonly turnOpenedAt = new Map<string, number>();
  /** The automatic retries waiting for their moment, by session id. */
  private readonly recoveries = new Map<string, PendingRecovery>();
  /** The sessions whose last order the daemon already ran again: one automatic retry per order. */
  private readonly autoRetried = new Set<string>();
  /**
   * When a push was last sent for a key of a session (the turn that ended, the approval that
   * waits), so one event a minute at the most per session. Cleared of its stale entries as it
   * grows.
   */
  private readonly pushSentAt = new Map<string, number>();
  /** The inventories read, kept a minute: by id of project, or "" for the account. */
  private readonly harnessInventories = new Map<string, { at: number; inventory: HarnessInventory }>();
  private settling = false;

  private readonly verifyRunner?: GoalVerifyRunner;
  private readonly goalContinuations = new Map<string, AbortController>();
  private goalWorkStopping = false;

  constructor(options: OrchestratorOptions) {
    this.verifyRunner = options.verifyRunner;
    this.db = options.db;
    this.autoDiscoverOnInit = options.autoDiscoverOnInit ?? true;
    this.schedulerEnabled = options.scheduler ?? false;
    this.discoverIntervalMs = options.discoverIntervalMs ?? 0;
    this.discoverSliceMs = options.discoverSliceMs ?? DISCOVERY_SLICE_MS;
    this.now = options.now ?? (() => Date.now());
    this.turnIdleTimeoutMs = options.turnIdleTimeoutMs ?? null;
    this.skillBase = options.skillBase ?? new SkillBase(options.skillBaseDir ?? "");
    this.baseSkillsLink = options.baseSkillsLink ?? null;
    this.marketplace = new MarketplaceService(this.db.marketplace, harnessHome, () => {
      this.skillBase.refresh();
      this.harnessInventories.clear();
    }, options.fetchImpl);
    this.skillBase.extraSources = () => this.marketplace.extraSources();
    this.specialists = new SpecialistRegistry(this.db, { now: () => this.now() });
    this.buildStamp = options.buildStamp === undefined ? readBuildStamp() : options.buildStamp;
    this.widgetGlance = options.widgetGlance ?? null;
    this.revealInFinder = options.revealInFinder ?? showFolderInFinder;
    this.projectMemory = new ProjectMemory(this.db, { now: () => this.now() });
    this.awake = new AwakeWatch(options.powerProbe ?? readMacPower, 60, () => this.now());
    // The model that writes a profile is the one the daemon gives; it may come after this build.
    this.specialists.designer = (order, candidates) =>
      this.specialistDesigner ? this.specialistDesigner(order, candidates) : Promise.resolve(null);
    // D15: the decider is built before Computer Use so the service can ask it around the steps.
    // The lane of the assistant is attached later, when the server creates the assistant; until then,
    // and for a deterministic assistant, every verdict is local.
    this.decider = new Decider({
      getMode: () => this.db.getSettings().deciderMode ?? "model",
      askModel: (kind, facts) => (this.deciderAsker ? this.deciderAsker(kind, facts) : Promise.resolve(null)),
    });
    this.computerUse =
      options.computerUse ??
      new ComputerUseService({
        getConfig: () => {
          const s = this.db.getSettings();
          return {
            enabled: s.computerUseEnabled,
            requireApproval: s.computerUseRequireApproval,
            mode: s.computerUseMode ?? "live",
          };
        },
        // D7: before an acting run, the readiness asks the helper again (bounded below).
        onActingRunStart: () => this.refreshReadinessSoon(),
        // D12: the marks are drawn by the shell, through the event `computer_use.ink`.
        onInk: (event) => this.emit({ type: "computer_use.ink", payload: event }),
        // D4, D11: the clocks `pointer` and `action` of the voice request that is acting.
        onClock: (clock, at) => {
          if (this.activeVoiceRequestId) this.stampVoiceClock(this.activeVoiceRequestId, clock, at);
        },
        // D15, D16: the four questions around the steps, and the agreement of the owner on a
        // step judged risky, through the same approval card as a tool of an agent.
        decider: this.decider,
        confirm: (ask) => this.confirmRiskyStep(ask),
      });
    this.computerUse.onStep((step) => this.recordComputerUseStep(step));
    this.voiceClocks = new VoiceClockRecorder({
      dir: options.voiceRunsDir ?? join(process.env.HOME || homedir(), ".thinnytt", "runs"),
    });
    this.readiness = new ReadinessService({
      getSettings: () => this.db.getSettings(),
      // The helper is asked through the same runner Computer Use uses; the service guards the
      // cadence (at most once a minute, never while Computer Use is off).
      probeHelper: async () => {
        const status = await this.computerUse.getStatus();
        if (status.helperPath === null || status.available !== true) return null;
        return { accessibility: status.accessibility, screenRecording: status.screenRecording };
      },
      helperInstalled: () => this.computerUse.resolvedHelperPath() !== null,
      assistantConfigured: async () => {
        const provider = this.db.getSettings().assistantProvider;
        // A provider that needs no key is configured on its own.
        if (provider === "deterministic" || provider === "local-cli") return true;
        if (this.assistantConfiguredProbe?.()) return true;
        // The chat of the assistant knows only the keys of the environment; the route the
        // built-in agent uses also reads the providers of the page Fournisseurs, whose keys
        // live in the Keychain. One route is enough for the model to be there.
        try {
          const route = this.assistantRoute ? await this.assistantRoute() : null;
          return route !== null;
        } catch {
          return false;
        }
      },
      now: options.now,
      filePath:
        options.readinessFilePath === undefined
          ? join(process.env.HOME || homedir(), ".thinnytt", "readiness.json")
          : (options.readinessFilePath ?? undefined),
    });

    const defaults: Record<AgentType, AgentAdapter> = {
      claude: new ClaudeAdapter({
        getBinary: () => this.db.getSettings().agentBinaries.claude,
      }),
      zcode: new ZCodeAdapter({
        getNodeBinary: () => this.db.getSettings().agentBinaries.node,
        getZCodeScript: () => this.db.getSettings().agentBinaries.zcode,
      }),
      hermes: new HermesAdapter({
        getBinary: () => this.db.getSettings().agentBinaries.hermes,
      }),
      acp: new AcpAgentAdapter({
        getCommand: () => {
          const raw = (this.db.getSettings().acpCommand || process.env.THINNY_ACP_COMMAND || "").trim();
          return raw.length > 0 ? raw.split(/\s+/).filter(Boolean) : [];
        },
      }),
      // Read alone: ThinnyTT lists the sessions of Codex and starts no turn in it.
      codex: new CodexAdapter(),
      // The agent the daemon runs itself, on the route of the chat of the assistant. It is told
      // at each turn which files of credentials the other tools keep (Ruling P4-c): the adapter
      // asks this orchestrator, which asks each adapter. A test fixes the folder of transcripts.
      thinny: new ThinnyAdapter({
        resolveRoute: async () => (this.assistantRoute ? await this.assistantRoute() : null),
        getSettings: () => this.db.getSettings(),
        credentialFiles: () => this.credentialFilesOfAgents(),
        // The base of skills ThinnyTT briefs the orders from is the agent's to read without asking.
        readRoots: () => (this.skillBase.dir ? [this.skillBase.dir] : []),
        ...(options.thinnySessionsDir ? { sessionsDir: options.thinnySessionsDir } : {}),
      }),
    };

    this.adapters = {
      thinny: options.adapters?.thinny ?? defaults.thinny,
      claude: options.adapters?.claude ?? defaults.claude,
      zcode: options.adapters?.zcode ?? defaults.zcode,
      hermes: options.adapters?.hermes ?? defaults.hermes,
      acp: options.adapters?.acp ?? defaults.acp,
      codex: options.adapters?.codex ?? defaults.codex,
    };

    // The title of a session is written from what its agent kept of its first message.
    this.sessionTitles = new SessionTitler(this.db, {
      readOpening: async (session) => {
        if (!session.nativeSessionId) return null;
        return (await this.adapters[session.agentType].readSessionOpening?.(session.nativeSessionId)) ?? null;
      },
      onTitled: (session) => {
        this.emit({ type: "session.updated", payload: session });
        this.emitSlimeState();
      },
      now: () => this.now(),
    });

    this.db.automations.onCommandsChanged = () => this.emit({ type: "commands.updated", payload: null });
    this.db.automations.onHooksChanged = (hookId) => this.emit({ type: "hooks.updated", payload: { hookId } });
    this.hooks = new HookRunner({
      db: this.db, now: () => this.now(),
      workspace: () => {
        const path = workspacePathOf(this.db.dbPath);
        mkdirSync(path, { recursive: true });
        return path;
      },
      order: (action, context, title, active) => this.deliverHookOrder(action, context, title, active),
    });
    this.onEvent(event => this.hooks.onDaemonEvent(event));
    this.routinePages = new RoutinePages({
      db: this.db,
      dir: options.routinesDir ?? routinesPathOf(this.db.dbPath),
      now: () => this.now(),
      language: () => this.routineLanguage(),
      emit: (event) => this.emit(event),
      onError: (error) => console.error("[routines] the page of a task could not be written:", error),
      fetchLink: options.linkFetch === undefined ? readLink : options.linkFetch,
    });
    this.schedules = new ScheduleRunner({
      onRun: (schedule, run) => {
        this.hooks.scheduleEvent(schedule, run);
        this.routineLaunched(schedule, run);
        // Told on the link as it is recorded: a native application decides a notification on it.
        this.emit({ type: "schedule.run_recorded", payload: run });
      },
      // A run recorded as failed is told to the phone, when push is on and someone listens.
      onScheduleFailed: (schedule) => this.sendScheduleFailedPush(schedule),
      onChanged: (scheduleId) => void this.routinePages.write(scheduleId),
      onRemoved: (scheduleId) => this.routinePages.remove(scheduleId),
      db: this.db,
      now: () => new Date(this.now()),
      emit: (event) => this.emit(event),
      // Read late: the agents a task may run are those whose adapter declares itself unattended.
      unattendedAgents: () => this.unattendedAgents(),
      deliver: (schedule) => this.deliverSchedule(schedule),
      mayStart: () => this.awake.mayStart(this.now()),
      onError: (error) => {
        // A check that lands after the database closed, at shutdown, has nothing left to do.
        if (error instanceof RangeError && error.message.includes("closed database")) return;
        console.error("[schedules] check failed:", error);
      },
    });
  }

  public onEvent(listener: (event: ServerEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public emit(event: ServerEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Isolate listener failures
      }
    }
  }

  /**
   * D7: the readiness is asked again before a voice request and before a Computer Use run, but
   * the request never waits past 300 ms and a failure of the refresh never fails it.
   */
  public async refreshReadinessSoon(): Promise<void> {
    const timeout = new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 300);
      timer.unref?.();
    });
    try {
      await Promise.race([this.readiness.refresh(), timeout]);
    } catch {
      // The readiness never blocks a request.
    }
  }

  private initialization: Promise<void> | null = null;

  /** Shared by the owner and the HTTP server, including concurrent startup calls. */
  public init(): Promise<void> {
    return this.initialization ??= this.initialize().catch((error) => {
      if (this.awakeTimer) clearInterval(this.awakeTimer);
      this.awakeTimer = null;
      throw error;
    }).finally(() => {
      this.initialization = null;
    });
  }

  private startHeartbeat(): void {
    if (this.awakeTimer) return;
    // The heartbeat of the Mac starts first: a wake lasts two minutes before a scheduled run trusts it.
    // It also keeps the promises to run a cut order again.
    this.awake.beat();
    this.awakeTimer = setInterval(() => {
      this.awake.beat();
      // A check that lands after the database closed, at shutdown, has nothing left to do.
      // Any other failure is written, not left as a rejection nobody reads.
      void this.settleRecoveries().catch((error) => {
        if (error instanceof RangeError && error.message.includes("closed database")) return;
        console.error("[recoveries] check failed:", error);
      });
      // It also keeps the wakes of the scheduled tasks that left work running.
      void this.settleRoutineWakes().catch((error) => {
        if (error instanceof RangeError && error.message.includes("closed database")) return;
        console.error("[routines] a wake could not be checked:", error);
      });
    }, AWAKE_BEAT_MS);
    this.awakeTimer.unref?.();
  }

  private async initialize(): Promise<void> {
    this.startHeartbeat();
    await this.listAgents(true);
    if (this.autoDiscoverOnInit) {
      // The rows written before the daemon knew the parents are linked once, before the first
      // reading: a child of the base then meets the mother the reading brings.
      await this.backfillSubagentLinks();
      await this.discoverExternalSessions();
      this.startDiscoveryRefresh();
    }
    this.closeStrandedSessions();
    this.pickUpFailures();
    this.backfillRoutineEnds();
    // Last: the configuration of the projects by their folder, which must never hold the start back.
    this.configureProjectsQuietly();
    if (this.schedulerEnabled) {
      this.schedules.start();
    }
  }

  /**
   * A session ThinnyTT started that is still marked running was left so by the previous daemon
   * (restart, crash): its agent died with it and nothing will ever end that turn. It is closed as
   * failed, so the order can be sent again and a scheduled task that reuses it can run.
   */
  private closeStrandedSessions(): void {
    const stranded = this.db
      .listSessions()
      .filter((session) => session.origin === "managed" && !this.activeTurns.has(session.id) &&
        (session.status === "running" || session.status === "waiting_approval"));
    for (const session of stranded) {
      const updated =
        this.db.updateSession(session.id, {
          status: "error",
          progressText: null,
          lastSummary: "Interrupted: ThinnyTT restarted while the agent was working",
        }) ?? session;
      this.emit({ type: "session.updated", payload: updated });
      // The order is run again by the daemon once the Mac is awake for good, unless the owner gets there first.
      const promised = this.queueRecovery(
        session.id,
        { kind: "restart", resetAt: null },
        { mission: session.missionId !== null, scheduled: this.belongsToSchedule(session.id) },
        this.now(),
      );
      // The promise of the daemon says in the transcript what comes next. When the daemon makes
      // none, the owner is told what to do: the two sentences together would contradict each other.
      if (!promised) {
        this.addSessionNote(
          session.id,
          "Turn interrupted: ThinnyTT was restarted while the agent was working. Send the order again, or use /retry.",
        );
      }
    }
    if (stranded.length > 0) this.emitSlimeState();
  }

  /** The agents this daemon holds. */
  public agentTypes(): AgentType[] {
    return Object.keys(this.adapters) as AgentType[];
  }

  /**
   * The agents a task or an automation may run: those whose adapter can be launched with nobody
   * watching, the built-in agent among them. Read late, from the capabilities, never from a list
   * written by hand; the schedules and the automations validate against it.
   */
  public unattendedAgents(): AgentType[] {
    return this.agentTypes().filter((type) => this.adapter(type).capabilities.unattended);
  }

  /** The adapter of one agent. */
  public adapter(type: AgentType): AgentAdapter {
    return this.adapters[type];
  }

  /** The adapters the catalogue of models asks for the models each tool keeps in its own settings. */
  public adaptersForCatalog(): AgentAdapter[] {
    return Object.values(this.adapters).filter(Boolean);
  }

  /**
   * The roots of skills the agents read beside the shared `.agents/skills`, asked of each
   * adapter and flattened. No folder of a tool is named here: only its adapter knows it. A
   * side that is not given (null or empty) names nothing: no root of that origin leaves this
   * method, so the list can never carry a relative path. The adapters answer both sides of
   * one call; a missing side is asked with a folder that exists nowhere (never the empty
   * string, whose join is a relative path that resolves against the working directory), and
   * the roots built from it are dropped at once. An omitted home (the argument not given) is
   * the home of the daemon, as the route `/api/skills` reads it with one argument.
   */
  public agentSkillRoots(cwd: string | null, home: string | null = homedir()): AgentSkillRoot[] {
    const roots: AgentSkillRoot[] = [];
    const cwdDir = typeof cwd === "string" && cwd.length > 0 ? cwd : null;
    const homeDir = typeof home === "string" && home.length > 0 ? home : null;
    if (!cwdDir && !homeDir) return roots;
    const nowhere = "-"; // A folder of no name: joined roots like "-/.claude/skills", dropped below.
    for (const adapter of Object.values(this.adapters)) {
      for (const root of adapter.skillRoots?.(cwdDir ?? nowhere, homeDir ?? nowhere) ?? []) {
        if (root.origin === "project" && !cwdDir) continue;
        if (root.origin === "user" && !homeDir) continue;
        roots.push(root);
      }
    }
    return roots;
  }

  /**
   * The files of credentials the agents keep, asked of each adapter and flattened. No file of a
   * tool is named here: only its adapter knows it. The list goes to the tools of the built-in
   * agent, whose classifier refuses a command that touches one: without it the agent of a daemon
   * could read the keys of the other tools.
   */
  public credentialFilesOfAgents(): string[] {
    const files: string[] = [];
    const home = homedir();
    for (const adapter of Object.values(this.adapters)) {
      for (const file of adapter.credentialFiles?.(home) ?? []) files.push(file);
    }
    return files;
  }

  public async listAgents(refresh = false): Promise<AgentAvailability[]> {
    let detected: AgentAvailability[];
    if (!refresh && this.agentsCache.length > 0) {
      detected = this.agentsCache;
    } else {
      detected = await Promise.all(
        Object.values(this.adapters).map(async (adapter) => {
          try {
            return await adapter.detect();
          } catch {
            return {
              agentType: adapter.agentType,
              installed: false,
              binaryPath: null,
              acpAvailable: false,
              version: null,
            } satisfies AgentAvailability;
          }
        }),
      );
    }
    // The row of an adapter that declares `unavailableReason` is rebuilt at each read (Ruling
    // P2-v): its availability follows the settings and the keys, which any route may change,
    // while the probe of a binary is read once. The rebuilt row feeds the cache too, so the
    // snapshot and every answer that reads it follow the route as well.
    const rows = await Promise.all(
      detected.map(async (entry) => {
        const adapter = this.adapters[entry.agentType];
        if (!adapter.unavailableReason) return entry;
        try {
          return await adapter.detect();
        } catch {
          return { ...entry, installed: false };
        }
      }),
    );
    this.agentsCache = rows;
    return rows;
  }

  /** The matrix: what the daemon found of each agent, and what its adapter declares. */
  public async agentMatrix(refresh = false): Promise<AgentMatrixEntry[]> {
    const found = await this.listAgents(refresh);
    return Promise.all(
      found.map(async (entry) => ({
        ...entry,
        capabilities: { ...this.adapters[entry.agentType].capabilities },
        reason: (await this.adapters[entry.agentType].unavailableReason?.()) ?? null,
      })),
    );
  }

  private recordComputerUseStep(step: ComputerUseStepEvent): void {
    const idx = this.computerUseSteps.findIndex((item) => item.id === step.id);
    if (idx >= 0) {
      this.computerUseSteps[idx] = step;
    } else {
      this.computerUseSteps.push(step);
      if (this.computerUseSteps.length > 60) {
        this.computerUseSteps.splice(0, this.computerUseSteps.length - 60);
      }
    }

    if (this.computerUseClearTimer) {
      clearTimeout(this.computerUseClearTimer);
      this.computerUseClearTimer = null;
    }

    const prefix =
      step.stepIndex && step.stepTotal ? `${step.stepIndex}/${step.stepTotal} · ` : "";
    if (step.status === "running") {
      this.computerUseActive = true;
      this.computerUseSubtitle = `${prefix}${step.label}`;
    } else if (step.status === "ok") {
      this.computerUseActive = false;
      const ms = typeof step.durationMs === "number" ? ` (${step.durationMs} ms)` : "";
      this.computerUseSubtitle = `${prefix}${step.label}${ms}`;
      this.computerUseClearTimer = setTimeout(() => {
        this.computerUseSubtitle = "";
        this.computerUseClearTimer = null;
        this.emitSlimeState();
      }, 7000);
    } else {
      this.computerUseActive = false;
      // A run that stopped (D7, D10, D12) says so in its own words, without "Erreur :".
      const stoppedText = stoppedSubtitle(step.stopped, step.handover);
      this.computerUseSubtitle = `${prefix}${stoppedText ?? `Erreur : ${step.error ?? step.label}`}`;
      this.computerUseClearTimer = setTimeout(() => {
        this.computerUseSubtitle = "";
        this.computerUseClearTimer = null;
        this.emitSlimeState();
      }, 9000);
    }

    this.emit({ type: "computer_use.step", payload: step });
    this.emitSlimeState();
  }

  public listComputerUseSteps(): ComputerUseStepEvent[] {
    return this.computerUseSteps.slice();
  }

  public clearComputerUseSteps(): void {
    this.computerUseSteps = [];
    this.computerUseSubtitle = "";
    this.computerUseActive = false;
    if (this.computerUseClearTimer) {
      clearTimeout(this.computerUseClearTimer);
      this.computerUseClearTimer = null;
    }
    this.emit({ type: "computer_use.clear", payload: {} });
    this.emitSlimeState();
  }

  public getSlimeState(): SlimeStatePayload {
    // Only open sessions are visible on the Slime: never load the hundreds of historical
    // (closed / archived) sessions just to filter them out again on every event. The Slime counts
    // the main sessions alone: a subagent lives inside its mother, whatever the lists show.
    const state = buildSlimeState({
      voiceState: this.voiceState,
      sessions: this.db.listSessions({ activeOnly: true, subagents: "hide" }),
      approvals: this.db.listApprovals("pending"),
      subtitle: this.voiceSubtitle || this.computerUseSubtitle || undefined,
      routines: this.schedules.slimeRoutines(),
      missions: this.db.listMissions(),
    });
    if (this.computerUseActive && state.mood === "idle") {
      return { ...state, mood: "working" };
    }
    return state;
  }

  /**
   * The journal of a project: what runs, what waits for the owner, and what was done. Null when
   * the project is not there. The folder is asked to git on each call, so the interface asks
   * again when something changed, never on each event.
   */
  public async journalOf(projectId: string) {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    return readProjectJournal({
      project,
      db: this.db,
      routines: () => this.schedules.slimeRoutines(),
      git: readGitJournal,
      actions: () => countActions(this.alignedActions(project.id)),
      now: new Date(this.now()),
    });
  }

  /**
   * The glance a phone reads: the state of the Mac in one small read. It opens the same main
   * sessions the Slime opens, and never a message, a transcript, a summary or a setting: the
   * narrow reads of the base keep the session that ended, the pending approvals and the next
   * scheduled task to one row each.
   */
  public getGlance(): GlancePayload {
    const lastFinished = this.db.lastFinishedMainSession();
    return buildGlance(
      {
        openSessions: this.db.listSessions({ activeOnly: true, subagents: "hide" }),
        pendingApprovalCount: this.db.countPendingApprovals(),
        finished: lastFinished ? [lastFinished] : [],
        nextSchedule: this.db.nextEnabledSchedule(),
      },
      new Date(this.now()),
    );
  }

  public emitSlimeState(): SlimeStatePayload {
    const state = this.getSlimeState();
    this.emit({ type: "slime.state", payload: state });
    // The widget of the Mac reads the same state the Slime shows: the writer keeps its own
    // account of what changed and writes at most two seconds after the last change. The read
    // adds the four narrow queries of getGlance, no more.
    this.widgetGlance?.update(this.getGlance());
    return state;
  }

  public getSnapshot(): DaemonSnapshot {
    // The lists hold the main sessions alone, unless the owner asked to see the subagents. The
    // setting is read here, at each snapshot, so a change is answered at once.
    const sessions = this.db.listSessions(
      this.db.getSettings().subagentsInLists ? { subagents: "show" } : {},
    );
    const approvals = this.db.listApprovals();
    // The Slime counts the main sessions alone, whatever the lists show: a subagent lives inside
    // its mother, as getSlimeState() reads them.
    const baseSlime = buildSlimeState({
      voiceState: this.voiceState,
      sessions: this.db.listSessions({ activeOnly: true, subagents: "hide" }),
      approvals,
      subtitle: this.voiceSubtitle || this.computerUseSubtitle || undefined,
      routines: this.schedules.slimeRoutines(),
      missions: this.db.listMissions(),
    });
    return {
      projects: this.db.listProjects(),
      sessions,
      approvals,
      missions: this.db.listMissions(),
      assistantMessages: this.db.listAssistantMessages(),
      settings: this.db.getSettings(),
      slimeState:
        this.computerUseActive && baseSlime.mood === "idle"
          ? { ...baseSlime, mood: "working" }
          : baseSlime,
      agents: this.agentsCache,
      computerUseSteps: this.computerUseSteps.slice(),
      // Through the runner: each task comes with the state of its folder.
      schedules: this.schedules.list(),
      rules: this.db.listRules(),
      learnedSkills: this.db.listLearnedSkills(),
    };
  }

  /** Total USD spent during the current local calendar month. */
  public currentMonthSpendUsd(): number {
    const range = monthRange(null, new Date(this.now()));
    return this.db.sumTurnCostInRange(range.startIso, range.endIso);
  }

  /** The voice state as it was set, before the mood the sessions and the steps bend it into. */
  public getVoiceState(): VoiceState {
    return this.voiceState;
  }

  public setVoiceState(state: VoiceState, subtitle = ""): SlimeStatePayload {
    this.voiceState = state;
    this.voiceSubtitle = subtitle;
    return this.emitSlimeState();
  }

  /** Stamps one of the six clocks of a voice request (D4). The shell sends `feedback`; the
   * daemon stamps the others, and Task 6 stamps `pointer` and `action` for Computer Use. */
  public stampVoiceClock(requestId: string, clock: VoiceClockName, at?: number): void {
    this.voiceClocks.stamp(requestId, clock, at);
  }

  /**
   * The id of the voice request that committed and may still be acting (D4, D11): the assistant sets it
   * at the commit and clears it when the request ends, so the clocks of Computer Use land in the
   * file of that request.
   */
  private activeVoiceRequestId: string | null = null;

  public setActiveVoiceRequestId(requestId: string | null): void {
    this.activeVoiceRequestId = requestId;
  }

  // Projects

  /**
   * Registers a folder as a project. `report: false` is for a project that a session registers in
   * passing: its folder was chosen for a session, not for the report, so none is written there.
   */
  public async addProject(
    input: {
      name?: string;
      path: string;
      defaultAgent?: AgentType;
    },
    options: { report?: boolean } = {},
  ): Promise<ProjectRecord> {
    const absPath = resolve(input.path);
    const name = input.name?.trim() || basename(absPath) || absPath;
    const defaultAgent = input.defaultAgent ?? this.db.getSettings().defaultAgent;
    const gitBranch = await getGitBranch(absPath);
    const known = this.db.getProjectByPath(absPath);

    let project = this.db.upsertProject({
      name,
      path: absPath,
      defaultAgent,
      gitBranch,
    });
    // Every project is configured by its folder as it comes, in passing or by hand: what it works
    // with in the skill base when it chose nothing, and the links that make it readable from the
    // folder. It reads two manifests and costs a few milliseconds, where the report is left to
    // the background.
    this.configureProjectSkillsQuietly(project.id);
    project = this.db.getProject(project.id) ?? project;
    this.emit({ type: "project.updated", payload: project });
    // A project registered by hand has its architecture report written in the background, in the
    // limit where it has none: a big folder must not hold the answer of the daemon back, and a
    // report already there is kept. A session alone never causes a report to be written.
    if ((options.report ?? true) && (!known || !existsSync(projectReportPath(absPath)))) {
      void this.writeProjectReportQuietly(project);
    }
    return project;
  }

  /**
   * Writes the architecture report of a project at `docs/architecture/REPORT.md` of its folder,
   * without letting a failure rise: the report is an extra, never the reason a turn fails.
   */
  private async writeProjectReportQuietly(project: ProjectRecord, sessionCount?: number): Promise<void> {
    try {
      writeProjectReport(this.projectReportInput(project, sessionCount));
    } catch (error) {
      console.error("[project-report] failed:", error);
    }
  }

  /** What the report of a project is built from: its folder, and what the base serves it. */
  private projectReportInput(project: ProjectRecord, sessionCount?: number) {
    return {
      project,
      sessionCount,
      baseSources: this.skillBase.sources(),
      baseSkills: this.skillBase.list(),
      localSkills: listSkills(project.path, undefined, this.agentSkillRoots(project.path)),
    };
  }

  /**
   * The project as the daemon holds it, with the branch its folder is on now: the one read at its
   * registration may be old, or none. A folder that is gone keeps what was read last.
   */
  private async onItsBranchNow(project: ProjectRecord): Promise<ProjectRecord> {
    if (!existsSync(project.path)) return project;
    return { ...project, gitBranch: (await getGitBranch(project.path)) ?? project.gitBranch };
  }

  /**
   * The architecture report of a project, written again at the ask of the owner. Null when the
   * project is not there; an error of the write is said in the result instead of raised.
   */
  public async regenerateProjectReport(projectId: string): Promise<ProjectReportResult | null> {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    const sessions = this.db.listSessions({ projectId });
    return writeProjectReport(this.projectReportInput(await this.onItsBranchNow(project), sessions.length));
  }

  /**
   * The report of a project as the console draws it: built from the folder now, beside the file
   * on disk. Null when the project is not there; no build when its folder is gone.
   */
  public async projectReportOf(projectId: string): Promise<ProjectReportView | null> {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    const status = readProjectReportStatus(project.path);
    if (!existsSync(project.path)) return { status, stale: false, build: null };
    const sessions = this.db.listSessions({ projectId });
    const built = buildProjectReport(this.projectReportInput(await this.onItsBranchNow(project), sessions.length));
    return {
      status,
      stale: readReportSignatureOnDisk(project.path) !== reportSignature(built.markdown),
      build: {
        stack: built.stack,
        tree: buildProjectTreeNodes(project.path),
        modules: built.modules,
        edges: built.edges,
        entities: built.entities,
        relations: built.relations,
        scannedFiles: built.scannedFiles,
        capped: built.capped,
      },
    };
  }

  /** Sessions of a project whose transcripts are read for what it made of the skills. */
  private static readonly SKILL_USAGE_SESSIONS_MAX = 40;

  /**
   * What a project made of the skills: offered and opened, read from the transcripts of its last
   * sessions. Nothing is recorded: the history exists from the first day. Null when the project
   * is not there.
   */
  public skillUsageOf(projectId: string): ProjectSkillUsage | null {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    const messages = this.db
      .listSessions({ projectId })
      .slice(0, ThinnyOrchestrator.SKILL_USAGE_SESSIONS_MAX)
      .flatMap((session) =>
        // The tail of a long session is where the latest orders are; listMessages still serves the transcript.
        this.db.listLastMessages(session.id).map((message) => ({
          sessionId: session.id,
          role: message.role,
          content: message.content,
          filePaths: message.filePaths,
          createdAt: message.createdAt,
        })),
      );
    return computeSkillUsage({
      messages,
      base: this.skillBase.list().map((skill) => ({ name: skill.name, source: skill.source, dir: skill.dir })),
      // The skills of the folder alone: a null home reads none of the user's folders.
      local: listSkills(project.path, null, this.agentSkillRoots(project.path, null)).filter((skill) => skill.origin === "project").map((skill) => ({ name: skill.name, path: skill.path })),
      projectDir: project.path,
    });
  }

  /** Characters of a skill the console reads, at the most. */
  public static readonly SKILL_CONTENT_MAX = 262144;

  /**
   * The text of a skill for the owner: from the base by its name, or from the folder of the
   * project by a path the daemon listed. Never another path of the disk: the reasons are the
   * allow-list, and the route answers 404 with the one it gets. A folder of the skills of the
   * project that is a link is read through its link: a root of skills placed elsewhere is a
   * common setup, and planting a link takes a write access to the folder of the project that
   * the agents of the owner already have.
   */
  public skillContentOf(
    projectId: string,
    query: { name?: string; path?: string },
  ): { ok: true; skill: { name: string; source: string | null; path: string; content: string } } | { ok: false; reason: "Unknown skill" | "Unlisted path" | "Unreadable skill" } | null {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    const read = (target: string): string | null => {
      try {
        const file = statSync(target).isDirectory() ? join(target, "SKILL.md") : target;
        const text = readFileSync(file, "utf8");
        // Longer than the room the console reads: cut short, and said at the end.
        if (text.length <= ThinnyOrchestrator.SKILL_CONTENT_MAX) return text;
        return `${text.slice(0, ThinnyOrchestrator.SKILL_CONTENT_MAX)}\n\n[Cut by ThinnyTT at ${ThinnyOrchestrator.SKILL_CONTENT_MAX} characters: the file is longer.]`;
      } catch {
        return null;
      }
    };
    if (query.name) {
      const skill = this.skillBase.find(query.name);
      if (!skill) return { ok: false, reason: "Unknown skill" };
      const content = read(skill.file);
      return content === null ? { ok: false, reason: "Unreadable skill" } : { ok: true, skill: { name: skill.name, source: skill.source, path: skill.file, content } };
    }
    if (query.path) {
      // The home is not read (the second argument is null); the filter on the origin stays, in
      // case a home is given to listSkills again.
      const listed = listSkills(project.path, null, this.agentSkillRoots(project.path, null)).find((skill) => skill.origin === "project" && skill.path === query.path);
      if (!listed) return { ok: false, reason: "Unlisted path" };
      const content = read(listed.path);
      return content === null ? { ok: false, reason: "Unreadable skill" } : { ok: true, skill: { name: listed.name, source: null, path: listed.path, content } };
    }
    return { ok: false, reason: "Unknown skill" };
  }

  // The inventory of the tools of the agents: what Claude Code, ZCode, Hermes, the shared folder,
  // a project and ThinnyTT itself declare, kept a minute by project.

  /** The key of the cache entry of a reading: the id of the project, or "" for the account. An unknown project is refused. */
  private harnessKey(projectId?: string | null): string {
    if (!projectId) return "";
    if (!this.db.getProject(projectId)) {
      const error = new Error("Project not found") as Error & { status: number };
      error.status = 404;
      throw error;
    }
    return projectId;
  }

  /** Reads the files of the agents now, and adds what ThinnyTT holds in its own base. */
  private readHarnessNow(key: string): HarnessInventory {
    const project = key === "" ? null : this.db.getProject(key);
    // A project with no folder on record is read like the account.
    const read = readHarnessFiles({ home: harnessHome(), projectPath: project?.path || null });
    return buildHarnessInventory(
      {
        items: [
          ...read.items,
          ...thinnyHarnessItems({
            sources: this.skillBase.sources(),
            installed: this.db.marketplace.listInstalledExtensions("skill"),
            learned: this.db.listLearnedSkills(),
            specialists: this.specialists.list(),
            definitions: this.db.listSubagents(),
          }),
        ],
        warnings: read.warnings,
      },
      new Date(this.now()).toISOString(),
    );
  }

  /** The inventory of the account, or of a project chosen; read again when the last reading is older than a minute. */
  public harnessInventory(projectId?: string | null): HarnessInventory {
    const key = this.harnessKey(projectId);
    const held = this.harnessInventories.get(key);
    if (held && this.now() - held.at < HARNESS_TTL_MS) return held.inventory;
    const inventory = this.readHarnessNow(key);
    this.harnessInventories.set(key, { at: this.now(), inventory });
    return inventory;
  }

  /** The same, read again now. */
  public refreshHarnessInventory(projectId?: string | null): HarnessInventory {
    const key = this.harnessKey(projectId);
    const inventory = this.readHarnessNow(key);
    this.harnessInventories.set(key, { at: this.now(), inventory });
    return inventory;
  }

  /**
   * A file the inventory lists, read up to 64 KB; null for any other path. The account and every
   * project are read, and one of them must name the path asked, by real path: a file shown in the
   * section of a project opens too. A folder is never read as a file (a plugin holds one as its
   * path), and a file of settings or of installs is never shown.
   */
  public readHarnessFile(path: string): HarnessFile | null {
    const listed = this.listedHarnessFile(path);
    if (!listed) return null;
    const content = this.readListedHarnessFile(listed.path);
    return content === null ? null : { path: listed.path, content: maskSecrets(content) };
  }

  private listedHarnessFile(path: string) {
    if (!isAbsolute(path)) return null;
    let asked: string;
    try {
      asked = realpathSync(path);
    } catch {
      return null;
    }
    if (HARNESS_FILE_NAMES_REFUSED.has(basename(asked).toLowerCase())) return null;
    const home = harnessHome();
    const projects = [null, ...this.db.listProjects().filter((project) => project.path)];
    for (const project of projects) {
      const inventory = readHarnessFiles({ home, projectPath: project?.path ?? null });
      const item = inventory.items.find((candidate) => {
        if (!candidate.path) return false;
        try {
          return realpathSync(candidate.path) === asked;
        } catch {
          return false;
        }
      });
      if (item) return { path: asked, item, projectId: item.scope === "project" ? project?.id ?? null : null };
    }
    return null;
  }

  private readListedHarnessFile(path: string): string | null {
    let fd: number;
    try {
      fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    } catch {
      return null;
    }
    try {
      if (!fstatSync(fd).isFile()) return null;
      const buffer = Buffer.alloc(HARNESS_READ_BYTES);
      const bytes = readSync(fd, buffer, 0, HARNESS_READ_BYTES, 0);
      return buffer.toString("utf8", 0, bytes);
    } catch {
      return null;
    } finally {
      closeSync(fd);
    }
  }

  public saveSkill(input: Record<string, unknown>, promotedFrom?: string) {
    const name = typeof input.name === "string" ? savedSkillName(input.name) : null;
    if (!name) return { ok: false as const, error: "A valid skill name is required" };
    const body = typeof input.body === "string" ? input.body.trim().slice(0, SAVE_SKILL_BODY_MAX) : "";
    if (!body) return { ok: false as const, error: "A skill body is required" };
    const description = typeof input.description === "string" ? input.description : "";
    const home = harnessHome();
    if (!home) return { ok: false as const, error: "The skills store is unavailable" };
    if (this.db.marketplace.listInstalledExtensions("skill").some((skill) => skill.name.toLowerCase() === name.toLowerCase())) {
      return { ok: false as const, error: "A marketplace skill already uses this name" };
    }
    try {
      const saved = writeSavedSkill(home, { name, description, body, promotedFrom });
      this.skillBase.refresh();
      this.harnessInventories.clear();
      return { ok: true as const, saved };
    } catch {
      return { ok: false as const, error: "Could not write the skill in the ThinnyTT store" };
    }
  }

  public promoteLearnedSkill(idOrName: string) {
    const name = idOrName.trim().toLowerCase();
    const skills = this.db.listLearnedSkills();
    const skill = this.db.getLearnedSkill(idOrName) ?? skills.find((item) => item.name.toLowerCase() === name);
    if (!skill) {
      return { ok: false as const, notFound: true, error: `Learned skill not found. Available: ${skills.slice(0, 10).map((item) => item.name).join(", ") || "none"}.` };
    }
    const result = this.saveSkill({ name: skill.name, description: skill.description, body: skill.body }, skill.name);
    return result.ok ? { ...result, skill } : { ...result, notFound: false };
  }

  public createSubagentByHand(input: unknown) {
    try {
      const draft = this.validateSubagentPatch(input);
      if (!draft.name) throw new Error("A subagent name is required");
      return { ok: true as const, subagent: this.insertSubagent({ ...draft, name: draft.name }, "by hand") };
    } catch (error) {
      return { ok: false as const, error: (error as Error).message };
    }
  }

  public subagentFromSpecialist(id: string) {
    const specialist = this.db.getSpecialist(id);
    if (!specialist) return { ok: false as const, error: "Specialist not found" };
    const draft = normalizeSubagentPatch({
      name: specialist.name,
      description: specialist.domain,
      instructions: [specialist.mission, specialist.instructions].filter(Boolean).join("\n\n"),
      model: specialist.model,
      skills: specialist.skills,
    });
    return { ok: true as const, subagent: this.insertSubagent({ ...draft, name: draft.name! }, `specialist:${id}`) };
  }

  public updateSubagent(id: string, input: unknown) {
    const existing = this.db.getSubagent(id);
    if (!existing) return null;
    const subagent = this.db.updateSubagent(id, this.validateSubagentPatch(input, existing.skills));
    if (subagent) this.harnessInventories.clear();
    return subagent;
  }

  private validateSubagentPatch(input: unknown, existingSkills: readonly string[] = []): SubagentPatch {
    const draft = normalizeSubagentPatch(input);
    for (const name of draft.skills ?? []) {
      if (!existingSkills.includes(name) && !this.skillBase.find(name)) throw new Error(`Unknown skill: ${name}`);
    }
    if (draft.skills) draft.skills = draft.skills.slice(0, SUBAGENT_SKILLS_MAX);
    return draft;
  }

  private insertSubagent(draft: SubagentDraft, source: string): SubagentDefinition {
    const create = () => {
      const taken = new Set(this.db.listSubagents().map((definition) => definition.slug));
      const slug = nextSlug(slugOf(draft.name) || "subagent", taken);
      return this.db.createSubagent({ ...draft, slug, source });
    };
    let subagent: SubagentDefinition;
    try {
      subagent = create();
    } catch (error) {
      if (!(error as Error).message.includes("UNIQUE constraint failed: subagents.slug")) throw error;
      subagent = create();
    }
    this.harnessInventories.clear();
    return subagent;
  }

  public importSubagent(path: string) {
    const listed = this.listedHarnessFile(path);
    if (!listed) return { ok: false as const, error: "File not in the inventory" };
    const tool = listed.item.tools.find(isSubagentExportTool);
    if (listed.item.kind !== "subagent" || !tool) {
      return { ok: false as const, error: "Expected a Claude Code or ZCode definition" };
    }
    const content = this.readListedHarnessFile(listed.path);
    const draft = content === null ? null : definitionFromFile(basename(listed.path), content);
    if (!draft) return { ok: false as const, error: "The definition is empty or could not be read" };
    return { ok: true as const, subagent: this.insertSubagent(draft, `${tool}: ${path}`) };
  }

  public exportedToolsOf(subagent: SubagentDefinition) {
    return exportedToolsOf(subagent, harnessHome());
  }

  public exportSubagent(id: string, tool: SubagentExportTool) {
    const subagent = this.db.getSubagent(id);
    if (!subagent) return null;
    const conflict = writeSubagentExport(subagent, tool, harnessHome()) ? null : tool;
    if (!conflict) this.harnessInventories.clear();
    return { subagent, exported: this.exportedToolsOf(subagent), conflict };
  }

  public removeSubagentExport(id: string, tool: SubagentExportTool) {
    const subagent = this.db.getSubagent(id);
    if (!subagent) return null;
    const kept = removeSubagentExport(subagent, tool, harnessHome());
    this.harnessInventories.clear();
    return { subagent, exported: this.exportedToolsOf(subagent), kept };
  }

  private delegatedDefinition(session: SessionRecord): SubagentDefinition | null {
    if (!session.subagentType || isSubagent(session)) return null;
    const definition = this.db.findSubagentBySlug(session.subagentType);
    return definition?.available ? definition : null;
  }

  private inlineSubagents(mode: ThinnySettings["subagentContextMode"], delegated: SubagentDefinition | null) {
    const definitions = mode === "delegated"
      ? delegated ? [delegated] : []
      : this.db.listSubagents()
          .filter((item) => item.available)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .slice(0, SUBAGENTS_INLINE_MAX);
    return definitions.map((item) => ({
      slug: item.slug,
      name: item.name,
      description: item.description,
      prompt: item.instructions,
      tools: item.tools.length ? item.tools : undefined,
      model: item.model || undefined,
    }));
  }

  /** Characters of a context file the console reads, at the most. */
  public static readonly CONTEXT_FILE_MAX = 65536;

  /**
   * One preparation of the order: everything `buildOrder` takes for a session and an order,
   * gathered in a single step. The settings, the subagent, the specialist, the tagged order (an
   * order run again after a failure is told why it comes back, and that line travels inside the
   * order block of the prompt), the skills chosen and the ones the specialist adds, the project
   * notes, the scheduled context, and the recap note resolved once: on for an order of a scheduled
   * task, off for a typed one, unless the caller says otherwise. `previewOrder`, `prepareOrder` and
   * `sendMessageToSession` call it, so the preview shows what the turn sends. Read-only: nothing
   * is sent, created or written.
   */
  private dressedOrder(
    session: SessionRecord | null,
    project: ProjectRecord | null,
    order: string,
    options: {
      /** The tool the order goes to, when no session is there to decide. */
      agentType?: AgentType;
      /** The specialist chosen before the turn, as `prepareOrder` resolves it. Left out: the one the session keeps. */
      specialist?: SpecialistAgent | null;
      /** The skills chosen before the turn, as `skillsForOrder` resolves them. Left out: the lexical choice. */
      skills?: readonly BaseSkill[];
      autoSkills?: boolean;
      skipSkills?: readonly string[];
      /** Overrides the rule of the recap: on for a turn launched away from the screen, off for a typed one. */
      taskRecap?: boolean;
      /** The order belongs to a scheduled task whose page follows its runs: the note asks for its waits and its proposals too. */
      routine?: boolean;
      /** Set when the daemon itself runs a cut order again, with its cause. */
      recovery?: FailureKind;
    } = {},
  ): {
    built: BuiltOrder;
    /** The order without its tag of stage, as the transcript keeps it. */
    order: string;
    stage: WorkStage;
    subagent: SubagentDefinition | null;
    specialist: SpecialistAgent | null;
    /** The skills chosen for the order, before the ones of the specialist. */
    skills: BaseSkill[];
    /** The skills the order is briefed with, the ones of the specialist first. */
    attached: BaseSkill[];
    projectNotes: string[];
    computerUseMcp: McpServerSpec | null;
    scheduled: boolean;
  } {
    const settings = this.db.getSettings();
    // The tag of a stage at the head of the order is taken off before anything reads the order:
    // the agent never sees it, and the specialist and the skills are chosen on the order without
    // it. The transcript keeps the order as it was typed.
    const tagged = parseStageTag(order);
    const bare = tagged.order;
    const subagent = session ? this.delegatedDefinition(session) : null;
    // The specialist of the order: the one handed over, else the one the session keeps. It is a
    // record, not a process: invoking it is briefing the order with it and counting one more run.
    const specialist = subagent || !settings.specialistAgents
      ? null
      : options.specialist !== undefined
        ? options.specialist
        : session?.specialistId
          ? this.db.getSpecialist(session.specialistId) ?? null
          : null;
    const chosen = options.skills ??
      this.lexicalSkillsForOrder(
        session?.pinnedSkills ?? [],
        bare,
        options.autoSkills ?? true,
        options.skipSkills ?? [],
        session ? this.scopeOf(session) : project?.skills,
      );
    // The skills of the specialist go first among those briefed, while the owner leaves the calling
    // on. A skill the owner set aside for this order stays out.
    const attached =
      specialist && settings.skillAutoSelect
        ? mergeSpecialistSkills(specialist, chosen, (name) => this.skillBase.find(name) ?? undefined, options.skipSkills ?? [])
        : chosen;
    // Every order in a project is briefed with what is kept about that project and with what its
    // owner wrote on how to work in it, before all the rest. Without a session, the notes of the
    // project stand, as the preview answers before any session exists.
    const projectNotes = session
      ? this.projectNotesOf(session)
      : project
        ? this.db.listAssistantFacts(MEMORY_NOTES_MAX_FACTS, { projectId: project.id }).map((fact) => fact.text)
        : [];
    // A scheduled task reaches the web through Computer Use only, in the Chrome of the user with
    // their sessions. Its session keeps that rule on every turn, and the browser MCP servers stay
    // refused even when the agent got no tools to replace them. A session that is not there is not
    // scheduled.
    const scheduled = session !== null && this.scheduledSessions.has(session.id);
    const agentType = session?.agentType ?? options.agentType ?? project?.defaultAgent ?? settings.defaultAgent;
    // The agent gets the Computer Use tools when they are on and it can start MCP servers. The
    // assistant keeps its own access either way.
    const computerUseMcp = this.computerUseFor(agentType);
    // An order launched without the user ends with a recap for someone who was away. The rest of
    // the note, for a scheduled task whose page follows its runs, goes with it.
    const taskRecap = options.taskRecap ?? scheduled;
    const built = buildOrder({
      order: options.recovery ? buildRecoveryOrder(bare, options.recovery) : bare,
      subagent,
      specialist,
      skills: attached,
      missing: this.skillBase.missingTools(attached),
      skillNotes: project?.skills?.notes ?? {},
      projectNotes,
      instructions: project?.instructions ?? "",
      businessLogic: project?.businessLogic ?? "",
      dataSchema: project?.dataSchema ?? "",
      computerUse: computerUseMcp !== null,
      scheduled,
      browserDenied: this.adapters[agentType].capabilities.deniedTools,
      taskRecap,
      routine: options.routine ?? (taskRecap && scheduled),
    });
    return {
      built,
      order: bare,
      stage: tagged.stage ?? detectStage(bare),
      subagent,
      specialist,
      skills: [...chosen],
      attached: [...attached],
      projectNotes,
      computerUseMcp,
      scheduled,
    };
  }

  /**
   * An order as the agent will read it on this project. Nothing is sent, created or written: the
   * same step dresses it as the turn. Null when the project is not there.
   */
  public previewOrder(
    projectId: string,
    input: { order: string; sessionId?: string; agentType?: AgentType },
  ): OrderPreview | null {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    // A session of another project is not this order's: its specialist, its skills and its notes
    // would mix two projects. Without it, the preview answers as without a session.
    const found = input.sessionId ? this.db.getSession(input.sessionId) : null;
    const session = found && found.projectId === projectId ? found : null;
    const agentType = session?.agentType ?? input.agentType ?? project.defaultAgent;
    const settings = this.db.getSettings();
    const dressed = this.dressedOrder(session, project, input.order, { agentType: input.agentType });
    const specialistModel = dressed.specialist
      ? this.specialistModelFor(dressed.specialist, agentType, session?.model, settings)
      : null;
    const model = pickTurnModel({
      stageModel: stageModelsFor(project)[agentType]?.[dressed.stage] ?? null,
      specialistModel,
      sessionModel: session?.model,
      toolModel: settings.agentModels[agentType],
    });
    const folded = dressed.order.toLowerCase();
    return {
      order: dressed.order,
      stage: dressed.stage,
      model,
      specialist: dressed.specialist ? { name: dressed.specialist.name, domain: dressed.specialist.domain } : null,
      skills: dressed.attached.map((skill) => ({
        name: skill.name,
        reason: dressed.specialist?.skills.includes(skill.name)
          ? "specialist"
          : session?.pinnedSkills?.includes(skill.name)
            ? "session"
            : project.skills?.skills.includes(skill.name)
              ? "project"
              : folded.includes(skill.name.toLowerCase())
                ? "named"
                : "words",
      })),
      blocks: dressed.built.blocks,
      prompt: dressed.built.prompt,
    };
  }

  /** The context files of the folder of a project, each with its size and its date. Null without the project. */
  public contextFilesOf(projectId: string): ProjectContextFile[] | null {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    return CONTEXT_FILE_NAMES.map((name) => {
      const path = join(project.path, name);
      try {
        const stat = statSync(path);
        return { name, present: true, path, size: stat.size, modifiedAt: stat.mtime.toISOString() };
      } catch {
        return { name, present: false, path, size: null, modifiedAt: null };
      }
    });
  }

  /**
   * The text of a context file of a project. The name is one of the three: no other file of the
   * disk is read. Null without the project, or without the file.
   */
  public contextFileContentOf(projectId: string, name: string): { name: ContextFileName; content: string } | null {
    const project = this.db.getProject(projectId);
    const known = CONTEXT_FILE_NAMES.find((candidate) => candidate === name);
    if (!project || !known) return null;
    try {
      // The cap cuts in UTF-16 units: when it falls between the halves of an astral character,
      // the last unit kept is a lone high surrogate, seen as a broken glyph. Drop that unit, so
      // the cut never leaves half a character (cheaper than counting code points over 64 KB).
      const text = readFileSync(join(project.path, known), "utf8").slice(0, ThinnyOrchestrator.CONTEXT_FILE_MAX);
      const last = text.charCodeAt(text.length - 1);
      return { name: known, content: last >= 0xd800 && last <= 0xdbff ? text.slice(0, -1) : text };
    } catch {
      return null;
    }
  }

  /** The sessions that keep the folder of a project on its branch. */
  private busySessionsOf(project: ProjectRecord): SessionRecord[] {
    return branchBusySessions(this.db.listSessions({ activeOnly: true }), project);
  }

  /** The commits of the branch of a project as a changelog; an empty one for a folder without git. Null when the project is not there. */
  public async changelogOf(projectId: string): Promise<ProjectChangelog | null> {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    return (await readGitChangelog(project.path, project.productionBranch ?? null)) ?? emptyChangelog();
  }

  /** The branches of a project, with what may be done with them. Null when the project is not there. */
  public async branchesOf(projectId: string): Promise<ProjectBranches | null> {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    const busy = this.busySessionsOf(project);
    // The titles of the sessions at work, five at the most, for the console to name them.
    const canSwitch = { ok: busy.length === 0, busySessions: busy.length, busy: busy.slice(0, 5).map((session) => session.title) };
    const stamp = this.buildStamp;
    const mine = Boolean(stamp?.commit && stamp.sourcePath && sameFolder(stamp.sourcePath, project.path));
    const branches = await readGitBranches(project.path, project.productionBranch ?? null, mine ? (stamp?.commit ?? null) : null);
    if (!branches) return { ...emptyBranches(), canSwitch };
    const inService =
      branches.inService && mine && stamp
        ? { ...branches.inService, commitAt: stamp.commitAt, builtAt: stamp.builtAt, dirty: stamp.dirty }
        : null;
    return { ...branches, inService, canSwitch };
  }

  /** The branches after a write, and the branch of the project told to the console when it moved. */
  private async branchDone(project: ProjectRecord, movedTo: string | null): Promise<BranchOutcome> {
    if (movedTo) this.emit({ type: "project.updated", payload: { ...project, gitBranch: movedTo } });
    const branches = await this.branchesOf(project.id);
    return branches ? { ok: true, branches } : { ok: false, status: 404, error: "Project not found" };
  }

  /** Creates a branch and moves the folder on it. Null when the project is not there. */
  public async createProjectBranch(projectId: string, input: { name: string; from?: string }): Promise<BranchOutcome | null> {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    const name = input.name.trim();
    if (!isValidBranchName(name)) return { ok: false, status: 400, error: "Not a valid branch name" };
    // A local branch named like one of the remote could never be shown: the lists keep `origin/` for the remote.
    if (name.startsWith("origin/")) return { ok: false, status: 400, error: "Not a valid branch name" };
    if (this.busySessionsOf(project).length > 0) return { ok: false, status: 409, error: "Sessions are at work in this folder" };
    if (input.from) {
      const read = await readGitRefs(project.path);
      if (!read) return { ok: false, status: 400, error: "Not a git repository" };
      if (!read.refs.some((ref) => !ref.name.startsWith("origin/") && ref.name === input.from)) {
        return { ok: false, status: 400, error: "Unknown starting branch" };
      }
    }
    const done = await createGitBranch(project.path, name, input.from);
    if (!done.ok) return { ok: false, status: 502, error: done.error ?? "git refused" };
    return this.branchDone(project, name);
  }

  /** Moves the folder on a branch; a branch of the remote is followed, its local twin created. */
  public async switchProjectBranch(projectId: string, name: string): Promise<BranchOutcome | null> {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    if (!isValidBranchName(name.replace(/^origin\//, ""))) return { ok: false, status: 400, error: "Not a valid branch name" };
    if (this.busySessionsOf(project).length > 0) return { ok: false, status: 409, error: "Sessions are at work in this folder" };
    const read = await readGitRefs(project.path);
    if (!read) return { ok: false, status: 400, error: "Not a git repository" };
    const onRemote = read.refs.some((ref) => ref.name === name && ref.name.startsWith("origin/"));
    // A name of the remote that is not one of its branches (`origin/HEAD`) would make a local branch nobody lists.
    if (name.startsWith("origin/") && !onRemote) return { ok: false, status: 400, error: "Not a valid branch name" };
    const done = onRemote ? await trackGitBranch(project.path, name) : await switchGitBranch(project.path, name);
    if (!done.ok) return { ok: false, status: 502, error: done.error ?? "git refused" };
    return this.branchDone(project, onRemote ? name.replace(/^origin\//, "") : name);
  }

  /** Pushes a branch to `origin`, which then becomes the one it follows. */
  public async pushProjectBranch(projectId: string, name: string): Promise<BranchOutcome | null> {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    if (!isValidBranchName(name)) return { ok: false, status: 400, error: "Not a valid branch name" };
    const done = await pushGitBranch(project.path, name);
    if (!done.ok) return { ok: false, status: 502, error: done.error ?? "git refused" };
    return this.branchDone(project, null);
  }

  /** Deletes a local branch production already holds. The current one and the production one are protected. */
  public async deleteProjectBranch(projectId: string, name: string): Promise<BranchOutcome | null> {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    if (!isValidBranchName(name)) return { ok: false, status: 400, error: "Not a valid branch name" };
    const branches = await this.branchesOf(projectId);
    if (!branches) return null;
    if (!branches.isRepo) return { ok: false, status: 400, error: "Not a git repository" };
    // The reference of production is often the remote of the branch: the local row wears the mark.
    const row = branches.local.find((branch) => branch.name === name);
    if (name === branches.current || row?.isProduction) return { ok: false, status: 409, error: "This branch is protected" };
    if (!branches.merged.includes(name)) return { ok: false, status: 409, error: "Branch not merged into production" };
    const done = await deleteGitBranch(project.path, name);
    if (!done.ok) return { ok: false, status: 502, error: done.error ?? "git refused" };
    return this.branchDone(project, null);
  }

  /** Reads the remote again: its branches are then those of now. */
  public async fetchProjectBranches(projectId: string): Promise<BranchOutcome | null> {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    const done = await fetchGitRemote(project.path);
    if (!done.ok) return { ok: false, status: 502, error: done.error ?? "git refused" };
    return this.branchDone(project, null);
  }

  /**
   * What the owner sets on a project itself. Each key present is written; a value refused names
   * its key. Null when the project is not there.
   */
  public patchProject(
    projectId: string,
    patch: Record<string, unknown>,
  ): { ok: true; project: ProjectRecord } | { ok: false; error: string } | null {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    let updated: ProjectRecord | null = project;
    if ("productionBranch" in patch) {
      const value = patch.productionBranch;
      // A reference is a name or nothing: any other value is refused, never read as "nothing".
      const name = typeof value === "string" ? value.trim() : "";
      const valid = value === null || (typeof value === "string" && (name === "" || isValidBranchName(name)));
      if (!valid) return { ok: false, error: "productionBranch is not a branch name" };
      updated = this.db.setProjectProductionBranch(projectId, name || null);
      if (!updated) return null;
    }
    if ("instructions" in patch) {
      if (typeof patch.instructions !== "string") return { ok: false, error: "instructions must be a text" };
      // A slice in UTF-16 units can halve a character: the ceiling counts code points instead.
      const text = Array.from(patch.instructions.trim()).slice(0, PROJECT_INSTRUCTIONS_MAX).join("");
      if (text && givesAwaySecret(text)) return { ok: false, error: "The instructions are refused: they give away a key" };
      updated = this.db.setProjectInstructions(projectId, text);
      if (!updated) return null;
    }
    if ("stageModels" in patch) {
      updated = this.db.setProjectStageModels(projectId, normalizeStageModels(patch.stageModels));
      if (!updated) return null;
    }
    // What the project does and its schema are texts like the instructions, under a guard of their
    // own: a schema names its tables and its columns, and a long name is not a key there.
    for (const key of ["businessLogic", "dataSchema"] as const) {
      if (!(key in patch)) continue;
      if (typeof patch[key] !== "string") return { ok: false, error: `${key} must be a text` };
      // A slice in UTF-16 units can halve a character: the ceiling counts code points instead.
      const text = Array.from((patch[key] as string).trim()).slice(0, PROJECT_KNOWLEDGE_MAX).join("");
      if (text && givesAwayKey(text)) return { ok: false, error: `The ${key} is refused: it gives away a key` };
      updated = this.db.setProjectKnowledge(projectId, key, text);
      if (!updated) return null;
    }
    // The addresses the project is reached at: kept whole or not at all. One that is wrong refuses
    // the list and names itself; one that carries a key gives it away, since an address is written
    // in clear on the cards of the projects.
    if ("links" in patch) {
      const reading = readProjectLinks(patch.links);
      if (!reading.ok) {
        const error =
          reading.reason === "shape"
            ? "links must be a list of addresses"
            : reading.reason === "too_many"
              ? `a project keeps at most ${PROJECT_LINKS_MAX} addresses`
              : reading.reason === "label"
                ? `the label of address ${reading.index} is missing or too long`
                : `address ${reading.index} is not a web address (http or https)`;
        return { ok: false, error };
      }
      const withKey = reading.links.findIndex((link) => givesAwayKey(link.url) || givesAwayKey(link.label));
      if (withKey >= 0) return { ok: false, error: `address ${withKey + 1} gives away a key` };
      updated = this.db.setProjectLinks(projectId, reading.links);
      if (!updated) return null;
    }
    return { ok: true, project: updated };
  }

  /**
   * A draft of one of the two texts of knowledge of a project (what it does, how its data is
   * shaped), asked of the model of the assistant from what the folder says. Nothing is written: the
   * owner reads the draft and keeps it or not. Null when the project is not there; not ok when the
   * assistant has no model (`no_model`, and the folder is not read), or when its model answered
   * nothing (`failed`: a limit of use, a cut of the network, an empty answer).
   */
  public async draftProjectKnowledge(
    projectId: string,
    part: KnowledgePart,
    lang: string,
    hasModel: () => boolean,
    ask: ProjectModelAsk,
  ): Promise<{ ok: true; text: string } | { ok: false; reason: "no_model" | "failed" } | null> {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    if (!hasModel()) return { ok: false, reason: "no_model" };
    // The analysis of the report walks the folder: one that fails lends nothing.
    const sources = readKnowledgeSources(project, () => buildProjectReport(this.projectReportInput(project)));
    const request = knowledgeDraftRequest(part, sources, lang);
    const text = await ask(request.system, request.user, request.maxTokens);
    const draft = text === null ? "" : trimDraft(text);
    return draft ? { ok: true, text: draft } : { ok: false, reason: "failed" };
  }

  private actionEvent(action: ProjectAction): void {
    this.emit({ type: "project_action.updated", payload: action });
  }

  /**
   * The stamp of a hand move. The alignment moves an En cours card when its session came at rest
   * at or after the card stamp, so a move in the same millisecond as that rest would be undone at
   * once; the stamp is then one millisecond past the rest, and the hand wins.
   */
  private moveStamp(action: ProjectAction): string {
    const now = new Date(this.now()).toISOString();
    const session = action.sessionId ? this.db.getSession(action.sessionId) : null;
    const since = session?.statusSince ?? session?.lastActivityAt ?? null;
    return since !== null && now <= since ? new Date(Date.parse(since) + 1).toISOString() : now;
  }

  /**
   * The actions of a project, each aligned on its session and written back. Given as stored when
   * the project holds none: an empty board reads no session. No event is emitted here.
   */
  private alignedActions(projectId: string): ProjectAction[] {
    const all = this.db.listProjectActions(projectId);
    if (all.length === 0) return all;
    // A launch links a card to a session of its own project alone, and no other write changes that link.
    const changed = alignActions(all, this.db.listSessions({ projectId }), new Date(this.now()).toISOString());
    if (changed.length > 0) this.db.saveProjectActions(changed);
    return changed.length > 0 ? this.db.listProjectActions(projectId) : all;
  }

  /** The actions of a project, each aligned on its session first. Null when the project is not there. */
  public async actionsOf(projectId: string): Promise<ProjectActionsView | null> {
    if (!this.db.getProject(projectId)) return null;
    const actions = this.alignedActions(projectId);
    const done = actions.filter((item) => item.status === "done").sort((a, b) => (b.doneAt ?? "").localeCompare(a.doneAt ?? ""));
    return {
      actions: [...actions.filter((item) => item.status !== "done"), ...done.slice(0, ACTIONS_DONE_SHOWN)],
      doneMore: Math.max(0, done.length - ACTIONS_DONE_SHOWN),
      sessions: this.db
        .listSessions({ projectId })
        .map((session) => ({ id: session.id, status: session.status, lastActivityAt: session.lastActivityAt ?? null })),
    };
  }

  /** Creates an action, by hand or by voice. Nothing is launched. Null when the project is not there. */
  public createAction(
    projectId: string,
    input: { title: string; details?: string; stage?: WorkStage | null; branch?: string | null },
  ): { ok: true; action: ProjectAction } | { ok: false; error: string } | null {
    if (!this.db.getProject(projectId)) return null;
    const title = input.title.trim();
    if (!title) return { ok: false, error: "A title is needed" };
    // A stage that is nothing, trimmed or not, is written as nothing; one that names no stage is refused.
    const stage = input.stage?.trim() || null;
    if (stage !== null && !(WORK_STAGES as readonly string[]).includes(stage)) return { ok: false, error: "Unknown stage" };
    const action = this.db.createProjectAction({
      projectId,
      title,
      details: input.details?.trim() ?? "",
      stage: stage as WorkStage | null,
      branch: input.branch?.trim() || null,
    });
    this.actionEvent(action);
    return { ok: true, action };
  }

  /** Changes what an action is: its title, its details, its stage, its branch. Null when it is not there. */
  public updateAction(
    actionId: string,
    patch: { title?: string; details?: string; stage?: WorkStage | null; branch?: string | null },
  ): { ok: true; action: ProjectAction } | { ok: false; error: string } | null {
    const current = this.db.getProjectAction(actionId);
    if (!current) return null;
    // A stage that is nothing, trimmed or not, is written as nothing; one that names no stage is refused.
    const stage = patch.stage === undefined ? undefined : patch.stage?.trim() || null;
    if (stage !== undefined && stage !== null && !(WORK_STAGES as readonly string[]).includes(stage)) {
      return { ok: false, error: "Unknown stage" };
    }
    if (patch.title !== undefined && !patch.title.trim()) return { ok: false, error: "A title is needed" };
    const action = this.db.updateProjectAction(actionId, {
      title: patch.title?.trim(),
      details: patch.details?.trim(),
      stage: stage as WorkStage | null | undefined,
      branch: patch.branch === undefined ? undefined : patch.branch?.trim() || null,
    });
    if (!action) return null;
    this.actionEvent(action);
    return { ok: true, action };
  }

  /** Moves a card by hand: its column, and its place in it (`null`: the end). The move is stamped. */
  public async moveAction(
    actionId: string,
    status: string,
    position: number | null,
  ): Promise<{ ok: true; view: ProjectActionsView } | { ok: false; error: string } | null> {
    const action = this.db.getProjectAction(actionId);
    if (!action) return null;
    if (!(ACTION_STATUSES as readonly string[]).includes(status)) return { ok: false, error: "Unknown status" };
    const changed = placeAction(this.db.listProjectActions(action.projectId), actionId, status as ActionStatus, position, this.moveStamp(action));
    this.db.saveProjectActions(changed);
    for (const item of changed) this.actionEvent(item);
    return { ok: true, view: (await this.actionsOf(action.projectId))! };
  }

  public deleteAction(actionId: string): boolean {
    const action = this.db.getProjectAction(actionId);
    if (!action) return false;
    const deleted = this.db.deleteProjectAction(actionId);
    if (deleted) this.emit({ type: "project_action.deleted", payload: { id: actionId, projectId: action.projectId } });
    return deleted;
  }

  /**
   * Launches an action: its session is reused, or opened in its project; its order is sent; it
   * passes to En cours. A session at work is refused (409), as an action that is not there (404).
   */
  public async launchAction(
    actionId: string,
  ): Promise<{ ok: true; action: ProjectAction; session: SessionRecord } | { ok: false; status: 404 | 409; error: string }> {
    if (this.launching.has(actionId)) return { ok: false, status: 409, error: "Already launching" };
    const action = this.db.getProjectAction(actionId);
    if (!action) return { ok: false, status: 404, error: "Action not found" };
    const project = this.db.getProject(action.projectId);
    if (!project) return { ok: false, status: 404, error: "Project not found" };
    const kept = action.sessionId ? this.db.getSession(action.sessionId) : null;
    const live = kept && kept.closedAt === null && kept.archivedAt === null && kept.status !== "archived" ? kept : null;
    if (live && (live.status === "running" || live.status === "waiting_approval")) {
      return { ok: false, status: 409, error: "The session is at work" };
    }
    // Opening a session runs past its first await: without this set, a second launch of the same
    // card would read it before its stamp and open a second session with a second paying order.
    this.launching.add(actionId);
    try {
      const opened = live ? null : await this.createSession({ projectId: project.id, cwd: project.path, agentType: project.defaultAgent, title: action.title.slice(0, 80) });
      const session = live ?? opened!.session;

      // The card is stamped and placed before the order goes: the turn that ends must be this one.
      // The whole list is kept: the move renumbers the cards of both columns, and a failed send
      // restores all of them, or two cards would keep the same position.
      const before = this.db.listProjectActions(project.id);
      const moved = placeAction(before, actionId, "doing", null, new Date(this.now()).toISOString()).map((item) =>
        item.id === actionId ? { ...item, sessionId: session.id } : item,
      );
      this.db.saveProjectActions(moved);
      try {
        this.sendMessageToSession(session.id, actionOrder(action));
      } catch (error) {
        this.db.saveProjectActions(before);
        // A launch that opened its own session leaves it empty behind the failure: close it.
        // A reused session is never closed by a failure.
        if (opened) await this.closeSession(opened.session.id);
        return { ok: false, status: 409, error: error instanceof Error ? error.message : String(error) };
      }
      const launched = this.db.getProjectAction(actionId)!;
      this.actionEvent(launched);
      return { ok: true, action: launched, session };
    } finally {
      this.launching.delete(actionId);
    }
  }

  /** One session of a project, as the inspection of the project reads it. */
  private inspectionSession(session: SessionRecord): ProjectInspectionSession {
    return {
      id: session.id,
      title: session.title,
      agentType: session.agentType,
      model: session.model,
      status: session.status,
      origin: session.origin,
      projectId: session.projectId,
      closedAt: session.closedAt,
      archivedAt: session.archivedAt,
      costUsd: session.costUsd,
      lastActivityAt: session.lastActivityAt,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    };
  }

  /**
   * The inspection of a project: its summary (the branch read from its folder now), its sessions
   * (the archived ones included), what it works with in the skill base, and what the daemon knows
   * of its architecture report. Null when the project is not there.
   */
  public async inspectProject(projectId: string): Promise<ProjectInspection | null> {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    const sessions = this.db.listSessions({ projectId });
    const scope = project.skills ?? { sources: [], skills: [] };
    const baseSkills = this.skillBase.list();
    const inScope = baseSkills.filter((skill) => skillInScope({ name: skill.name, source: skill.source }, scope));
    return {
      project: await this.onItsBranchNow(project),
      folderExists: existsSync(project.path),
      sessionsTotal: sessions.length,
      sessions: sessions.slice(0, PROJECT_INSPECTION_SESSIONS_MAX).map((session) => this.inspectionSession(session)),
      skills: {
        scopeOpen: scopeIsOpen(scope),
        sources: skillsOfProject(scope, this.skillBase.sources(), baseSkills).sources,
        picked: scope.skills,
        active: inScope.slice(0, PROJECT_INSPECTION_SKILLS_MAX).map((skill) => ({
          name: skill.name,
          description: skill.description,
          source: skill.source,
        })),
        activeTotal: inScope.length,
        // Only the skills of the folders of the project: the ones of the user are not about it.
        local: listSkills(project.path, undefined, this.agentSkillRoots(project.path)).filter((skill) => skill.origin === "project"),
      },
      report: readProjectReportStatus(project.path),
    };
  }

  public deleteProject(id: string): boolean {
    const project = this.db.getProject(id);
    // What ThinnyTT linked into the folder goes with the project; the folder and its own skills stay.
    if (project && this.baseSkillsLink !== null) {
      try {
        reconcileSkillLinks({ projectPath: project.path, storeLink: this.baseSkillsLink, skills: [], enabled: false });
      } catch (error) {
        console.error(`[project-skills] the links of ${project.name} could not be removed:`, error);
      }
    }
    const deleted = this.db.deleteProject(id);
    if (deleted) {
      this.emit({ type: "project.deleted", payload: { id } });
    }
    return deleted;
  }

  // The configuration of a project that runs on its own

  /** What the folder of a project says it works with in the skill base; null when it names no framework the base teaches. */
  public folderScopeOf(projectPath: string): { stack: FolderStack; scope: ProjectSkillScope | null } {
    const stack = folderStackOf(projectPath);
    return {
      stack,
      scope: scopeFromFolder(stack, {
        sources: this.skillBase.sources().map((source) => source.id),
        has: (name) => this.skillBase.find(name) !== null,
      }),
    };
  }

  /**
   * Reads the folder of a project and sets what it works with. On its own, only a project that
   * chose nothing, or one whose scope its folder already set: a scope the owner set by hand is
   * never touched. By hand, whatever its scope: the owner asked for the folder, and the links
   * follow in the same call. A scope the folder set gives way to the whole base when its folder
   * names no framework the base teaches anymore.
   */
  public configureProjectSkills(
    id: string,
    options: { byHand?: boolean } = {},
  ): { project: ProjectRecord; stack: FolderStack; scope: ProjectSkillScope | null; links: SkillLinksOutcome | null } | null {
    const project = this.db.getProject(id);
    if (!project) return null;
    const nowhere: FolderStack = { tools: [], prismaMajor: null, taught: [] };
    const current = project.skills ?? EMPTY_PROJECT_SKILLS;
    const untouched = { project, stack: nowhere, scope: null, links: null };
    if (!options.byHand && current.setBy !== "folder" && !scopeIsOpen(current)) return untouched;
    if (!existsSync(project.path)) return untouched;
    const read = this.folderScopeOf(project.path);
    const scope =
      read.scope ?? (current.setBy === "folder" && !scopeIsOpen(current) ? { ...EMPTY_PROJECT_SKILLS, setBy: "folder" as const } : null);
    if (!scope) return { project, stack: read.stack, scope: null, links: null };
    if (current.setBy === "folder" && sameScope(current, scope)) {
      // The same scope reads nothing new: the record is left as it is, its date of change too.
      return { project, stack: read.stack, scope, links: options.byHand ? this.reconcileProjectSkillLinks(project) : null };
    }
    const saved = this.db.setProjectSkills(id, {
      ...scope,
      ...(current.excluded?.length ? { excluded: current.excluded } : {}),
      ...(current.notes ? { notes: current.notes } : {}),
    });
    if (!saved) return { project, stack: read.stack, scope, links: null };
    this.emit({ type: "project.updated", payload: saved });
    return { project: saved, stack: read.stack, scope, links: options.byHand ? this.reconcileProjectSkillLinks(saved) : null };
  }

  /** The skills of the base the agents already read at the level of the user, whatever the project. */
  private userReadableSkills(): Set<string> {
    // The home is given twice on purpose: an omitted one reads the account, not the home of the daemon.
    return new Set(listSkills(null, harnessHome(), this.agentSkillRoots(null, harnessHome())).map((skill) => skill.name));
  }

  /** The skills of the base the folder of a project may hold a link to. */
  private linkablesOf(project: ProjectRecord, readable: ReadonlySet<string>): LinkableSkill[] {
    const baseDir = this.skillBase.dir;
    const base = this.skillBase.list().map((skill) => ({
      name: skill.name,
      source: skill.source,
      dir: relative(baseDir, dirname(skill.file)),
    }));
    return linkableSkills(project.skills ?? EMPTY_PROJECT_SKILLS, base, readable);
  }

  /**
   * Makes the folder of a project hold the skills of its scope, as the setting says. An open
   * scope links nothing: the whole base would flood the folder.
   */
  public reconcileProjectSkillLinks(project: ProjectRecord, readable: ReadonlySet<string> = this.userReadableSkills()): SkillLinksOutcome {
    // Without a base nothing is touched (a bundle without its skills), and without the link to it
    // nothing is either: only the daemon gives it.
    const storeLink = this.baseSkillsLink;
    if (storeLink === null || !this.skillBase.available || this.skillBase.dir === "") {
      return { linked: [], kept: [], removed: [], held: [] };
    }
    const enabled = this.db.getSettings().projectSkillsInFolder;
    return reconcileSkillLinks({
      projectPath: project.path,
      storeLink,
      skills: enabled ? this.linkablesOf(project, readable) : [],
      enabled,
    });
  }

  public reconcileProjectSkillLinksQuietly(project: ProjectRecord): void {
    try {
      this.reconcileProjectSkillLinks(project);
    } catch (error) {
      console.error(`[project-skills] the links of ${project.name} could not be written:`, error);
    }
  }

  /** Configures a project by its folder on its own, then its links. A failure is said in the log, never thrown. */
  public configureProjectSkillsQuietly(id: string): void {
    try {
      const configured = this.configureProjectSkills(id);
      if (configured) this.reconcileProjectSkillLinksQuietly(configured.project);
    } catch (error) {
      console.error(`[project-skills] the project ${id} could not be configured by its folder:`, error);
    }
  }

  /** Every project at once: after the setting of the links changed. */
  public reconcileAllProjectSkillLinks(): void {
    const readable = this.userReadableSkills();
    for (const project of this.db.listProjects()) {
      try {
        this.reconcileProjectSkillLinks(project, readable);
      } catch (error) {
        console.error(`[project-skills] the links of ${project.name} could not be written:`, error);
      }
    }
  }

  /** What the folder of a project holds for its skills, as the tab of the project shows it. */
  public projectSkillLinksOf(
    id: string,
  ): { enabled: boolean; store: boolean; skills: Array<{ name: string; linked: boolean }>; held: string[] } | null {
    const project = this.db.getProject(id);
    if (!project) return null;
    const enabled = this.db.getSettings().projectSkillsInFolder;
    const storeLink = this.baseSkillsLink;
    // Without the link to the base (only the daemon has it) the skills are named, none is linked.
    if (storeLink === null || !this.skillBase.available || this.skillBase.dir === "") {
      return { enabled, store: false, skills: [], held: [] };
    }
    const names = enabled ? this.linkablesOf(project, this.userReadableSkills()).map((skill) => skill.name) : [];
    const links = skillLinksOf(project.path, storeLink, names);
    return {
      enabled,
      store: existsSync(storeLink),
      skills: names.map((name) => ({ name, linked: links.present.includes(name) })),
      held: links.held,
    };
  }

  /** The stable link to the base, written again when the bundle moved. False without a base, without the link, or when something else holds its name. */
  public writeBaseStoreLink(): boolean {
    if (this.baseSkillsLink === null || !this.skillBase.available || !this.skillBase.dir) return false;
    return ensureBaseStoreLink(this.baseSkillsLink, this.skillBase.dir);
  }

  /**
   * At each start: the link to the base is written again (the bundle may have moved), every
   * project whose folder can set its scope has it, and the links follow. Nothing here may hold
   * the start back or fail it.
   */
  private configureProjectsQuietly(): void {
    try {
      this.writeBaseStoreLink();
      for (const project of this.db.listProjects()) {
        this.configureProjectSkills(project.id);
      }
      this.reconcileAllProjectSkillLinks();
    } catch (error) {
      console.error("[project-skills] the configuration of the projects failed:", error);
    }
  }

  /** Gives the agents the Computer Use tools through the MCP server the daemon started. */
  public attachComputerUseMcp(server: McpServerSpec): void {
    this.computerUseMcp = server;
  }

  /**
   * Gives the built-in agent the helpers of ArtCraft the owner lent to the sessions. The source
   * is read for each turn, in the folder of its session: it answers the helpers that stand now.
   * Null detaches them all.
   */
  public attachCraftSpecs(source: ((cwd: string) => McpServerSpec[]) | null): void {
    this.craftSpecsFor = source;
  }

  /** The Computer Use server of a turn: on, served, and accepted by the agent. Null when the agent gets none. */
  private computerUseFor(agentType: AgentType): McpServerSpec | null {
    return this.computerUseMcp && this.db.getSettings().computerUseEnabled && this.adapters[agentType].capabilities.mcpServers
      ? this.computerUseMcp
      : null;
  }

  /**
   * The servers of MCP one turn rides with. The built-in agent carries the channel of the daemon
   * on every turn, Computer Use or not: its tools of authoring and the administration of the
   * daemon, and the tools of the screen as well when Computer Use is on. The sessions that use
   * Computer Use keep the server whole, the adapters that take the tools of authoring keep the
   * reduced one, and the servers of MCP of the settings and the helpers of ArtCraft ride with a
   * turn of the built-in agent alone. Undefined means no server at all.
   */
  private channelSpecsFor(adapter: AgentAdapter, computerUseMcp: McpServerSpec | null, settings: ThinnySettings, cwd?: string): McpServerSpec[] | undefined {
    const adminChannel = adapter.acceptsAdminChannel?.() === true;
    const specs: McpServerSpec[] = [];
    if (adminChannel && this.computerUseMcp) {
      specs.push({ ...this.computerUseMcp, args: [...this.computerUseMcp.args, computerUseMcp ? "--admin-cu" : "--admin"] });
    } else if (computerUseMcp) {
      specs.push(computerUseMcp);
    } else if (this.computerUseMcp && adapter.capabilities.mcpServers && adapter.acceptsAuthoringTools?.() === true) {
      specs.push({ ...this.computerUseMcp, args: [...this.computerUseMcp.args, "--thinny-only"] });
    }
    if (adminChannel) {
      specs.push(...settings.thinnyMcpServers.map((server) => ({ name: server.name, command: server.command, args: [...server.args] })));
      // The helpers of ArtCraft work in the folder of the session: Claude Code and the other
      // agents receive none, since nothing of ThinnyTT would ask before a tool that modifies.
      if (cwd && this.craftSpecsFor) specs.push(...this.craftSpecsFor(cwd).map((server) => ({ ...server })));
    }
    return specs.length > 0 ? specs : undefined;
  }

  private findExistingProjectByPath(projectPath: string): ProjectRecord | null {
    const direct = this.db.getProjectByPath(projectPath);
    if (direct) return direct;

    if (!existsSync(projectPath)) return null;
    let canonicalTarget = projectPath;
    try {
      canonicalTarget = realpathSync(projectPath);
    } catch {
      return null;
    }

    const byCanonical = this.db.getProjectByPath(canonicalTarget);
    if (byCanonical) return byCanonical;

    for (const candidate of this.db.listProjects()) {
      try {
        if (existsSync(candidate.path) && realpathSync(candidate.path) === canonicalTarget) {
          return candidate;
        }
      } catch {
        // Ignore broken paths
      }
    }
    return null;
  }

  private clearProgressThrottle(sessionId: string): void {
    const timer = this.progressTimers.get(sessionId);
    if (timer) {
      clearTimeout(timer);
      this.progressTimers.delete(sessionId);
    }
    this.lastProgressEmitAt.delete(sessionId);
    // Also drop the per-turn safety timeout: the turn is over, it must not fire later
    const turnTimer = this.turnTimers.get(sessionId);
    if (turnTimer) {
      clearTimeout(turnTimer);
      this.turnTimers.delete(sessionId);
    }
  }

  // Session discovery

  public async discoverExternalSessions(): Promise<SessionRecord[]> {
    // The agents whose adapter reads the sessions of its tool, in the order of the keys.
    const adapterList: AgentAdapter[] = Object.values(this.adapters).filter((adapter) => adapter.capabilities.discovery);

    // The sessions shown open or failed are asked about by id: an agent that reads only the recent
    // ones would else leave them as they were last seen. A subagent is handed through its mother:
    // the adapter reads a child with her (ZCode keeps the children out of its own re-read), so the
    // id handed over is always the one of a main session.
    const readAgain = new Map<AgentType, string[]>();
    for (const session of this.db.listSessions({ archived: false })) {
      if (session.status === "completed" || !session.nativeSessionId) continue;
      const nativeId = isSubagent(session) ? session.parentNativeId : session.nativeSessionId;
      if (!nativeId) continue;
      const ids = readAgain.get(session.agentType) ?? [];
      if (ids.length < DISCOVERY_REREAD_MAX && !ids.includes(nativeId)) {
        ids.push(nativeId);
        readAgain.set(session.agentType, ids);
      }
    }

    // What the reading of ZCode went through: the version of each mother whose transcript it read.
    // Only what its answer covers is kept of it (below), so a mother whose children the answer
    // holds is not read again at the next pass.
    const spawnReads = new Map<string, string>();
    let zcodeAnswer: DiscoveredSession[] = [];
    // One agent after the other, the loop of the daemon between two. Each reading opens with work
    // it does not hand back (it opens its store), and side by side those openings held the loop.
    const discoveredGroups: DiscoveredSession[][] = [];
    for (const adapter of adapterList) {
      await yieldToEventLoop();
      // The agent that reads a child through its mother is handed what the base holds of the
      // subagents, and notes the mothers whose transcript it went through.
      const request: DiscoveryRequest = { refreshIds: readAgain.get(adapter.agentType) };
      if (adapter.agentType === "zcode") {
        request.knownSubagents = this.db.knownSubagents("zcode");
        request.noteSpawnRead = (motherId, motherUpdated) => {
          spawnReads.set(motherId, motherUpdated);
        };
      }
      try {
        const items = await adapter.discoverSessions(request);
        if (adapter.agentType === "zcode") zcodeAnswer = items;
        discoveredGroups.push(items);
      } catch {
        discoveredGroups.push([]);
      }
    }

    const gitRootCache = new Map<string, string | null>();
    const resolveProjectPath = async (absCwd: string): Promise<string> => {
      if (gitRootCache.has(absCwd)) {
        return gitRootCache.get(absCwd) ?? absCwd;
      }
      const gitRoot = await getGitRepoRoot(absCwd);
      gitRootCache.set(absCwd, gitRoot);
      return gitRoot ?? absCwd;
    };

    const updatedSessions: SessionRecord[] = [];
    const changedSessions: SessionRecord[] = [];
    const homeDir = homedir();
    // The workspace of this daemon, and the one of the installed daemon: a session of either
    // belongs to no project, whichever daemon reads it.
    const workspaceDirs = new Set([workspacePathOf(this.db.dbPath), workspacePathOf(getDefaultDbPath())]);
    // A session is announced when the reading changed its record: a reading that changes nothing costs the web nothing.
    // Nothing is returned for a session the owner deleted while the reading waited on git: it stays deleted.
    const record = (input: UpsertDiscoveredSessionInput): SessionRecord | null => {
      if (this.db.isSessionTombstoned(input.agentType, input.nativeSessionId)) return null;
      const before = this.db.getSessionByNativeId(input.agentType, input.nativeSessionId);
      // A turn the daemon drives keeps its own state of work, approvals included: only a session
      // left to its agent is settled by what the reading saw of its work.
      const driven = before !== null && this.activeTurns.has(before.id);
      const session = this.db.upsertDiscoveredSession(driven ? { ...input, workObserved: false } : input);
      if (!before || JSON.stringify(before) !== JSON.stringify(session)) {
        changedSessions.push(session);
        this.emit({ type: "session.updated", payload: session });
      }
      updatedSessions.push(session);
      return session;
    };
    const upsertProjectLess = (item: DiscoveredSession, absCwd: string): SessionRecord | null =>
      record({
        projectId: null,
        projectName: "No project",
        agentType: item.agentType,
        nativeSessionId: item.nativeSessionId,
        cwd: absCwd,
        title: item.title,
        titleSource: item.titleSource,
        status: item.status,
        lastSummary: item.lastSummary,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        archivedAt: item.archivedAt,
        child: item.child,
        workObserved: item.observesWork,
        parentNativeId: item.parentNativeId ?? null,
        subagentType: item.subagentType ?? null,
        subagentTask: item.subagentTask ?? null,
      });
    // The writing goes by slices: past the length of one, the reading hands the loop back and the
    // daemon serves its requests and its sockets before the next session. A reading of thousands
    // of sessions never holds the loop for long, whatever it has to write.
    let sliceStartedAt = performance.now();
    const breathe = async (): Promise<void> => {
      if (performance.now() - sliceStartedAt < this.discoverSliceMs) return;
      await yieldToEventLoop();
      sliceStartedAt = performance.now();
    };
    for (const group of discoveredGroups) {
      // The mothers stand first in their group: a child written after its mother meets it in the
      // base at once, and the others wait for the link below.
      const mains = group.filter((item) => !item.parentNativeId);
      const children = group.filter((item) => item.parentNativeId);
      for (const item of [...mains, ...children]) {
        await breathe();
        const absCwd = resolve(item.cwd);
        // A session the owner deleted stays deleted, though its agent still holds it.
        if (this.db.isSessionTombstoned(item.agentType, item.nativeSessionId)) continue;

        // Sessions whose working directory is the home folder, the filesystem root or the
        // workspace of ThinnyTT are not tied to a project (general conversations, messaging, tasks
        // without a folder). They stay project-less so the Control Panel groups them under "No
        // project" instead of creating a fake project named after the user or after "workspace".
        const isNeutralCwd = absCwd === "/" || absCwd === resolve(homeDir) || workspaceDirs.has(absCwd);
        if (isNeutralCwd) {
          upsertProjectLess(item, absCwd);
          continue;
        }

        const projectPath = await resolveProjectPath(absCwd);
        let project = this.findExistingProjectByPath(projectPath);
        if (!project && !existsSync(projectPath)) {
          // A folder that is gone (a deleted checkout, a scratch directory) gets no project of
          // its own: its history stays readable under "No project" instead of an empty project
          // reappearing at every sync.
          upsertProjectLess(item, absCwd);
          continue;
        }
        if (!project) {
          const gitBranch = await getGitBranch(projectPath);
          project = this.db.upsertProject({
            name: basename(projectPath) || projectPath,
            path: projectPath,
            defaultAgent: item.agentType,
            gitBranch,
          });
          // Born from a session: configured by its folder at once, a few milliseconds, so that
          // the next session opened there finds its skills linked.
          this.configureProjectSkillsQuietly(project.id);
          project = this.db.getProject(project.id) ?? project;
          this.emit({ type: "project.updated", payload: project });
        }

        record({
          projectId: project.id,
          projectName: project.name,
          agentType: item.agentType,
          nativeSessionId: item.nativeSessionId,
          cwd: absCwd,
          title: item.title,
          titleSource: item.titleSource,
          status: item.status,
          lastSummary: item.lastSummary,
          createdAt: item.createdAt,
          updatedAt: item.updatedAt,
          archivedAt: item.archivedAt,
          child: item.child,
          workObserved: item.observesWork,
          parentNativeId: item.parentNativeId ?? null,
          subagentType: item.subagentType ?? null,
          subagentTask: item.subagentTask ?? null,
        });
      }
    }
    // The children whose mother only the reading brought, and the links the writes of the reading
    // made themselves: the groups are in, the base links each child that names a mother it holds,
    // and remembers the mothers its upserts linked. Each mother whose family changed reads her
    // record again, count included: her card follows without waiting for the next reading, even
    // when she stands outside the window of the re-reads.
    // A version is kept only for a mother whose children stand in the answer of the reading: a
    // reading that threw, or answered nothing, wrote no session of the mothers it went through,
    // so nothing of it is remembered, and nothing is written on a map left empty.
    const answeredMothers = new Set<string>();
    for (const item of zcodeAnswer) {
      if (item.child && item.parentNativeId) answeredMothers.add(item.parentNativeId);
    }
    for (const motherId of [...spawnReads.keys()]) {
      if (!answeredMothers.has(motherId)) spawnReads.delete(motherId);
    }
    this.db.recordSubagentReads("zcode", spawnReads);
    for (const id of new Set([...this.db.takeRelinkedMothers(), ...this.db.linkSubagents()])) {
      const mother = this.db.getSession(id);
      if (mother) this.emit({ type: "session.updated", payload: mother });
    }

    if (changedSessions.length > 0) {
      this.emitSlimeState();
    }
    // A reading is also what brings the sessions still waiting for a title.
    this.sessionTitles.kick();
    return updatedSessions;
  }

  /**
   * The rows written before the daemon knew the parents: the parents the agents still name are
   * read once for every session already discovered, in slices of four hundred, and the base links
   * each child to its mother. A main session needs no write: only the children are handed over.
   * It runs once, marked by the flag of the backfill; an agent without the reading, or a store
   * absent or unreadable, holds nothing back and never fails the start. The flag is written when
   * every pass completed: after a failed one the next start tries the agent again, or its old
   * children would stay unlinked, so as main sessions in every list, for good.
   */
  public async backfillSubagentLinks(): Promise<void> {
    if (this.db.hasSchemaFlag("subagent_backfill_done")) return;
    let completed = true;
    for (const adapter of Object.values(this.adapters).filter((candidate) => candidate.readSessionParents && candidate.capabilities.discovery)) {
      if (!adapter.readSessionParents) continue;
      try {
        const ids = this.db.listDiscoveredNativeIds(adapter.agentType);
        for (let start = 0; start < ids.length; start += BACKFILL_SLICE) {
          const slice = ids.slice(start, start + BACKFILL_SLICE);
          const parents = await adapter.readSessionParents(slice);
          const pairs: Array<readonly [string, string]> = [];
          for (const id of slice) {
            const parent = parents.get(id) ?? null;
            if (parent) pairs.push([id, parent]);
          }
          if (pairs.length > 0) this.db.setSessionParents(adapter.agentType, pairs);
        }
      } catch (error) {
        // A store absent or unreadable holds its children unlinked: the readings carry on.
        completed = false;
        console.error(`[discovery] backfill of the parents of ${adapter.agentType} failed:`, error);
      }
    }
    if (completed) this.db.setSchemaFlag("subagent_backfill_done");
  }

  /**
   * Reads the sessions of the other agents again from time to time, so that a session which
   * failed and then finished does not stay failed until a restart or a click.
   */
  private startDiscoveryRefresh(): void {
    if (this.discoverIntervalMs <= 0 || this.discoverTimer) return;
    this.discoverTimer = setInterval(() => {
      // A reading that runs late is skipped, not stacked on the one before it.
      if (this.discovering) return;
      this.discovering = true;
      void this.discoverExternalSessions()
        .catch(() => undefined)
        .finally(() => {
          this.discovering = false;
        });
    }, this.discoverIntervalMs);
  }

  /**
   * A tool output longer than its inline preview is kept whole in a spill the reader can
   * open. Returns the message fields that point at it, or nothing when there is nothing to keep.
   */
  private keepToolOutput(sessionId: string, msg: TurnMessageEvent): { spillId?: string; spillBytes?: number } {
    const full = msg.toolOutputFull;
    if (!full || full.length <= (msg.toolOutput?.length ?? 0)) return {};
    const spill = this.db.addSpill({ sessionId, content: full });
    return { spillId: spill.id, spillBytes: spill.bytes };
  }

  public listSessions(filters?: SessionListFilters): SessionRecord[] {
    return this.db.listSessions(filters);
  }

  /**
   * The agent a session with none asked for takes (Ruling P2-y). The one named is kept when it
   * is installed, and when the fallback is ambiguous: zero, or more than one adapter installed
   * that declares both `selfSufficient` and `unattended`. The detection is read through
   * `listAgents`, which answers from its cache when it holds one.
   */
  private async installedFallbackAgent(requested: AgentType): Promise<AgentType> {
    const rows = await this.listAgents();
    if (rows.find((row) => row.agentType === requested)?.installed) return requested;
    const flagged = new Set(
      Object.values(this.adapters)
        .filter((adapter) => adapter.capabilities.selfSufficient && adapter.capabilities.unattended)
        .map((adapter) => adapter.agentType),
    );
    const candidates = rows.filter((row) => row.installed && flagged.has(row.agentType));
    return candidates.length === 1 ? candidates[0]!.agentType : requested;
  }

  public async createSession(input: CreateSessionInput): Promise<{
    session: SessionRecord;
    turnPromise: Promise<TurnResult> | null;
  }> {
    let project: ProjectRecord | null = null;
    if (input.projectId) {
      project = this.db.getProject(input.projectId);
      if (!project) {
        throw new Error(`Project not found: ${input.projectId}`);
      }
    }

    const baseCwd = resolve(input.cwd ?? project?.path ?? process.cwd());
    // The workspace is not a project: its sessions are grouped under "No project".
    const inWorkspace = baseCwd === workspacePathOf(this.db.dbPath);
    if (inWorkspace) mkdirSync(baseCwd, { recursive: true });
    if (!project) {
      project = inWorkspace ? null : this.db.getProjectByPath(baseCwd);
      if (!project && input.cwd && !inWorkspace) {
        project = await this.addProject({ path: baseCwd, defaultAgent: input.agentType }, { report: false });
      }
    }

    let effectiveCwd = baseCwd;
    let worktreePath: string | null = null;
    if (input.useWorktree) {
      const branch = input.worktreeBranch?.trim() || `thinny/${Date.now()}`;
      const wt = await createGitWorktree(baseCwd, branch);
      worktreePath = wt.worktreePath;
      effectiveCwd = wt.worktreePath;
    }

    const wantedType = input.agentType ?? project?.defaultAgent ?? this.db.getSettings().defaultAgent;
    // Ruling P2-y: an agent asked for is honored as asked, installed or not. When no agent was
    // asked for and the one the settings name is not installed, the session takes the one
    // adapter installed that declares both selfSufficient and unattended, so its first turn
    // does not fail for want of a binary. From the flags, never from a name.
    const agentType = input.agentType !== undefined ? wantedType : await this.installedFallbackAgent(wantedType);
    const settings = this.db.getSettings();
    const resolvedModel = (input.model?.trim() || settings.agentModels[agentType]?.trim() || "") || null;
    const projectName = project?.name ?? (inWorkspace ? "No project" : basename(baseCwd) || baseCwd);
    const title =
      input.title?.trim() ||
      (input.prompt ? truncateSummary(input.prompt, 72) : `${agentType} on ${projectName}`);

    const session = this.db.createSession({
      projectId: project?.id ?? null,
      projectName,
      agentType,
      model: resolvedModel,
      cwd: effectiveCwd,
      worktreePath,
      title,
      status: "idle",
      origin: "managed",
      lastSummary: input.prompt ? "Starting turn..." : "Session ready",
      missionId: input.missionId ?? null,
      subagentType: input.subagentSlug ?? null,
    });

    this.emit({ type: "session.updated", payload: session });
    this.emitSlimeState();

    if (input.prompt && input.prompt.trim().length > 0) {
      const prompt = input.prompt.trim();
      const turn = await this.dispatchOrder(session.id, prompt);
      return { session: turn.session, turnPromise: turn.turnPromise };
    }

    return { session, turnPromise: null };
  }

  /**
   * Sends an order the way every path sends one: to the specialist of its line of work, briefed
   * with the skills that answer it. `skipSkills` sets skills of the base aside for this order, as
   * the interface asks; `taskRecap` ends the turn with a recap for someone who was away.
   */
  public async dispatchOrder(
    sessionId: string,
    prompt: string,
    options: { skipSkills?: readonly string[]; taskRecap?: boolean } = {},
  ): Promise<{
    session: SessionRecord;
    turnPromise: Promise<TurnResult>;
    specialist: SpecialistAgent | null;
  }> {
    const session = this.db.getSession(sessionId);
    if (!session) {
      throw new Error(`Session not found: ${sessionId}`);
    }
    const ready = await this.prepareOrder(session, prompt, options);
    const turn = this.sendMessageToSession(sessionId, prompt, { ...options, ...ready });
    return { ...turn, specialist: ready.specialist };
  }

  /**
   * What an order is sent with: its specialist and the skills that answer it. It may await a model,
   * so a path that marks its session before the turn (a scheduled task) prepares the order first.
   */
  public async prepareOrder(
    session: SessionRecord,
    prompt: string,
    options: { skipSkills?: readonly string[] } = {},
  ): Promise<{
    skills: BaseSkill[];
    specialist: SpecialistAgent | null;
    specialistNote?: "written" | "invoked";
  }> {
    // The tag of a stage at the head of the order is taken off before anything reads the order:
    // the specialist and the skills are chosen on the order without it. The transcript and the
    // summary keep the order as typed.
    const bare = parseStageTag(prompt).order;
    const routed = await this.specialistForOrder(session, bare);
    // A specialist the model just wrote comes with the skills it chose for this very order: the
    // choice of the skills is not asked of it a second time.
    const skills = await this.skillsForOrder(
      session.pinnedSkills ?? [],
      bare,
      !routed.designed,
      options.skipSkills ?? [],
      this.scopeOf(session),
    );
    // One step dresses the order: the routing hands over the specialist and the skills it chose,
    // and what comes back is what the turn will send, as the preview showed it.
    const dressed = this.dressedOrder(session, session.projectId ? this.db.getProject(session.projectId) : null, prompt, {
      specialist: routed.specialist,
      skills,
      skipSkills: options.skipSkills,
    });
    return {
      skills: dressed.skills,
      specialist: dressed.specialist,
      specialistNote: routed.changed ? (routed.created ? "written" : "invoked") : undefined,
    };
  }

  /**
   * A specialist written by hand: a name and at least one trigger are needed, and its skills
   * must be in the base. It is created on standby, with the tier and the model by default.
   */
  public createSpecialistByHand(input: {
    name: string;
    domain?: string;
    mission?: string;
    instructions?: string;
    triggers?: readonly string[];
    skills?: readonly string[];
  }): { ok: true; specialist: SpecialistAgent } | { ok: false; error: string } {
    const name = input.name.trim().slice(0, 80);
    if (!name) return { ok: false, error: "A name is needed" };
    const triggers = Array.from(new Set((input.triggers ?? []).map((trigger) => trigger.trim().slice(0, 80)).filter(Boolean)));
    if (triggers.length === 0) return { ok: false, error: "At least one trigger is needed" };
    const skills: string[] = [];
    for (const raw of input.skills ?? []) {
      const skill = this.skillBase.find(raw.trim());
      if (!skill) return { ok: false, error: `Unknown skill: ${raw.trim()}` };
      if (!skills.includes(skill.name)) skills.push(skill.name);
    }
    const base = slugOf(name);
    let slug = base;
    for (let attempt = 2; attempt < 20; attempt += 1) {
      try {
        const specialist = this.db.createSpecialist({
          slug,
          name,
          domain: input.domain?.trim().slice(0, 80) || name,
          mission: input.mission?.trim().slice(0, 2000),
          instructions: input.instructions?.trim().slice(0, 8000),
          triggers,
          skills,
          runtime: null,
          tier: "balanced",
          createdFrom: "by hand",
        });
        return { ok: true, specialist };
      } catch (error) {
        // The slug is taken: the next one is tried. Any other failure of the base is not a name to change.
        if (!(error instanceof Error) || !error.message.includes("UNIQUE constraint failed: specialists.slug")) throw error;
        slug = `${base}-${attempt}`;
      }
    }
    return { ok: false, error: "The specialist could not be created" };
  }

  /**
   * The specialist an order is handed to: the one whose line of work it belongs to, written on the
   * spot when none answers it yet. The session keeps it: its later orders are briefed with the same
   * one. `changed` says whether this order hands the session over, and `created` whether the
   * specialist was written for it, so its transcript says so once. A null specialist when the
   * settings keep orders from going to one.
   */
  public async specialistForOrder(
    session: SessionRecord,
    order: string,
  ): Promise<{
    specialist: SpecialistAgent | null;
    changed: boolean;
    created: boolean;
    designed: boolean;
  }> {
    const none = { specialist: null, changed: false, created: false, designed: false };
    if (!this.db.getSettings().specialistAgents || this.delegatedDefinition(session)) return none;
    // A specialist designed here is built on what the project of the session works with: a skill it
    // set aside is not offered, as skillsForOrder does. One already known keeps its own skills.
    const scope = this.scopeOf(session);
    const { specialist, created, designed } = await this.specialists.resolve(
      order,
      this.skillBase.candidates(order).filter((entry) => !scope || !heldOut(entry, scope)),
    );
    // The session may have ended while the profile was being written.
    if (!this.db.getSession(session.id)) return { ...none, created, designed };
    const changed = session.specialistId !== specialist.id;
    if (changed) this.db.setSessionSpecialistId(session.id, specialist.id);
    return { specialist, changed, created, designed };
  }

  /**
   * The model a specialist starts the tool of the session with, or null when the session or the
   * settings already chose one: the choices of the owner stand.
   */
  private specialistModelFor(
    specialist: SpecialistAgent,
    agentType: AgentType,
    sessionModel: string | null | undefined,
    settings: ThinnySettings,
  ): string | null {
    if (!settings.specialistModelChoice) return null;
    if (sessionModel?.trim() || settings.agentModels[agentType]?.trim()) return null;
    return modelForSpecialist(specialist, agentType);
  }

  /**
   * Sends an order to the agent of a session. The skills of the base that answer it are briefed first,
   * unless the interface sets them aside for this order with `skipSkills`. `skills` gives them
   * already chosen, as `skillsForOrder` does before the order is sent.
   */
  public sendMessageToSession(
    sessionId: string,
    prompt: string,
    options: {
      hookDepth?: number;
      autoSkills?: boolean;
      skipSkills?: readonly string[];
      skills?: readonly BaseSkill[];
      taskRecap?: boolean;
      routine?: boolean;
      goalTurn?: boolean;
      /** The specialist the order is handed to. Left out: the one the session keeps. Null: none. */
      specialist?: SpecialistAgent | null;
      /** Leaves in the transcript that this order hands the session over, to a specialist just written or one known. */
      specialistNote?: "written" | "invoked";
      /**
       * Set when the daemon itself runs a cut order again, with its cause: the agent is told why the
       * order comes back, while the transcript keeps the order as the owner gave it.
       */
      recovery?: FailureKind;
    } = {},
  ): { session: SessionRecord; turnPromise: Promise<TurnResult> } {
    const existing = this.db.getSession(sessionId);
    if (!existing) {
      throw new Error(`Session not found: ${sessionId}`);
    }
    if (this.activeTurns.has(sessionId)) {
      throw new Error(`Session ${sessionId} already has an active turn running`);
    }
    // A user turn supersedes a check of the previous turn's work.
    this.stopGoalContinuation(sessionId);
    const goalBound = options.goalTurn || this.db.getSessionGoal(sessionId)?.phase === "active";

    // An order that is not the daemon running a cut one again starts afresh: a promise made for
    // the order before is dropped, and this one may be run again once.
    if (!options.recovery) {
      this.recoveries.delete(sessionId);
      this.autoRetried.delete(sessionId);
    }

    // Reopen automatically when sending a new order to a closed or archived session
    let session = existing;
    if (session.closedAt !== null || session.archivedAt !== null || session.status === "archived") {
      session = this.db.reopenSession(sessionId) ?? session;
    }

    // One preparation gathers everything the order is sent with, the same step the preview reads.
    // A turn ends with the recap only when it is launched without the user: a typed conversation
    // keeps its direct answer, even in the session of a scheduled task.
    const settings = this.db.getSettings();
    const project = session.projectId ? this.db.getProject(session.projectId) : null;
    const dressed = this.dressedOrder(session, project, prompt, {
      specialist: options.specialist,
      skills: options.skills,
      autoSkills: options.autoSkills,
      skipSkills: options.skipSkills,
      taskRecap: options.taskRecap ?? false,
      routine: options.routine,
      recovery: options.recovery,
    });
    const { subagent, specialist, attached, projectNotes, computerUseMcp, scheduled } = dressed;
    const effectivePrompt = dressed.built.prompt;
    const adapter = this.adapters[session.agentType];
    const userMsg = this.db.addMessage({
      sessionId,
      role: "user",
      content: prompt,
    });
    this.emit({ type: "session.message", payload: userMsg });
    if (specialist && options.specialistNote) {
      const what =
        options.specialistNote === "written"
          ? "Specialist written for this line of work and invoked: "
          : SPECIALIST_NOTE_PREFIX;
      this.addSessionNote(sessionId, `${what}${specialist.name} (${specialist.domain})`);
    }
    if (attached.length > 0) {
      this.addSessionNote(sessionId, `${SKILL_NOTE_PREFIX}${attached.map((skill) => skill.name).join(", ")}`);
    }
    if (projectNotes.length > 0) {
      this.addSessionNote(sessionId, `Project memory: ${projectNotes.length} notes`);
    }
    // Said once per session, on its first turn; the tool cards then speak for themselves.
    if (computerUseMcp && !session.nativeSessionId) {
      this.addSessionNote(sessionId, COMPUTER_USE_NOTE);
    }

    this.turnStartedAt.set(sessionId, Date.now());
    this.turnOpenedAt.set(sessionId, this.now());
    this.clearProgressThrottle(sessionId);
    // The run of the specialist is counted from here; how it ended and what it cost, when the turn ends.
    const invokedSpecialistId = specialist?.id ?? null;
    const costBeforeTurn = session.costUsd ?? 0;
    const depth = options.hookDepth ?? (options.recovery || options.goalTurn ? session.hookDepth ?? 0 : 0);
    if ((session.hookDepth ?? 0) !== depth) this.db.automations.setDepth(sessionId, depth);
    if (specialist) this.db.recordSpecialistRun(specialist.id, new Date(this.now()).toISOString());
    session =
      this.db.updateSession(sessionId, {
        status: "running",
        progressText: null,
        lastSummary: truncateSummary(`Running: ${prompt}`, 140),
      }) ?? session;
    this.emit({ type: "session.updated", payload: session });
    this.emitSlimeState();

    const streamedChunks: string[] = [];
    let latestProgressText: string | null = null;
    let turnFinished = false;
    let meteredCost = false;
    let timedOut = false;
    // The last sign of life of the agent, and the approvals of the turn waiting for its owner.
    let lastActivityAt = Date.now();
    let approvalsWaiting = 0;
    const noteActivity = (): void => {
      lastActivityAt = Date.now();
    };
    let lastKnownNativeSessionId: string | null = session.nativeSessionId ?? null;

    // The transcript is written in order while the turn runs: each stretch of answer text is
    // persisted as its own assistant message before the next boundary (reasoning, tool call,
    // end of turn), so text, thinking and tool cards keep the order the agent produced them.
    let textSegment: string[] = [];
    let thinkingSegment: string[] = [];
    // First reasoning delta of the current block and call time of each pending tool, so the
    // transcript can show how long a reasoning block and a tool call lasted.
    let thinkingStartedAt: number | null = null;
    let persistedAssistantChars = 0;
    let transcriptClosed = false;
    const pendingToolCalls = new Map<string, { messageId: string; startedAt: number }>();

    const emitStreamReset = (kind: StreamChannel) => {
      this.emit({
        type: "session.stream_delta",
        payload: { sessionId, delta: "", done: false, kind, reset: true },
      });
    };

    const flushThinking = () => {
      if (thinkingSegment.length === 0) return;
      const content = thinkingSegment.join("").trim();
      const durationMs = thinkingStartedAt === null ? null : Date.now() - thinkingStartedAt;
      thinkingSegment = [];
      thinkingStartedAt = null;
      emitStreamReset("thinking");
      if (transcriptClosed || !content) return;
      const stored = this.db.addMessage({
        sessionId,
        role: "assistant",
        kind: "thinking",
        content: clipMiddle(content, THINKING_MAX_CHARS),
        durationMs,
      });
      this.emit({ type: "session.message", payload: stored });
    };

    const flushText = () => {
      if (textSegment.length === 0) return;
      const content = textSegment.join("").trim();
      textSegment = [];
      emitStreamReset("text");
      if (transcriptClosed || !content) return;
      persistedAssistantChars += content.length;
      const stored = this.db.addMessage({ sessionId, role: "assistant", content });
      this.emit({ type: "session.message", payload: stored });
    };

    const closePendingToolCalls = (note: string) => {
      const now = Date.now();
      for (const pending of pendingToolCalls.values()) {
        const updated = this.db.patchToolCall(pending.messageId, {
          status: "failed",
          output: note,
          durationMs: now - pending.startedAt,
        });
        if (updated) {
          this.emit({ type: "session.message", payload: updated });
        }
      }
      pendingToolCalls.clear();
    };

    /** Writes what is still buffered and stops accepting transcript events for this turn. */
    const finalizeTranscript = (toolNote: string) => {
      if (transcriptClosed) return;
      flushThinking();
      flushText();
      closePendingToolCalls(toolNote);
      transcriptClosed = true;
    };

    const flushProgress = () => {
      if (turnFinished || !latestProgressText) return;
      const current = this.db.getSession(sessionId);
      if (!current || current.status !== "running") return;
      const updated = this.db.updateSession(sessionId, {
        progressText: latestProgressText,
      });
      this.lastProgressEmitAt.set(sessionId, Date.now());
      if (updated) {
        this.emit({ type: "session.updated", payload: updated });
      }
    };

    // A specialist chooses the model of the tool it starts with, unless the owner chose one: for
    // the session, or for that tool in the settings.
    const specialistModel = specialist
      ? this.specialistModelFor(specialist, session.agentType, session.model, settings)
      : null;
    // The stage of the order may have chosen a model for this tool on this project: it goes first.
    // The stage is read on the order as the owner typed it: the brief of a recovered order speaks
    // of the plan that was cut, and its words name no stage of this one.
    const stage = dressed.stage;
    const stageModel = stageModelsFor(project)[session.agentType]?.[stage] ?? null;
    const effective = pickTurnModel({
      stageModel,
      specialistModel,
      sessionModel: session.model,
      toolModel: settings.agentModels[session.agentType],
    });
    const effectiveModel = effective.model;
    if (effective.from === "stage") {
      this.addSessionNote(sessionId, `${STAGE_NOTE_PREFIX}${stage}, model: ${effectiveModel}`);
    }

    let handle: TurnHandle;
    let resultPromise: Promise<TurnResult>;
    try {
      const started = adapter.startOrContinueTurn({
        sessionId,
        nativeSessionId: session.nativeSessionId,
        cwd: session.cwd,
        prompt: effectivePrompt,
        model: effectiveModel,
        // A session that uses Computer Use receives the server whole; the built-in agent carries
        // the channel of the daemon on every turn (administration, and the screen when Computer
        // Use is on); an adapter that takes the tools of authoring alone receives them reduced.
        mcpServers: this.channelSpecsFor(adapter, computerUseMcp, settings, session.cwd),
        subagents: adapter.acceptsInlineSubagents
          ? this.inlineSubagents(settings.subagentContextMode, session.origin === "managed" ? subagent : null)
          : undefined,
        deniedTools: scheduled && adapter.capabilities.deniedTools ? SCHEDULE_DENIED_TOOLS : undefined,
        pluginDirs: adapter.acceptsPluginDirs?.() ? this.marketplace.pluginDirs() : undefined,
        // The agents that take it compact the context of the session at this share of its window.
        autoCompactPercent: settings.autoCompactPercent,
        // The mode of authorization of the settings rides the turn: an adapter with modes of its
        // own tells its agent, and every request of an agent comes back to the callback below.
        approvals: settings.agentApprovals,
        callbacks: withTurnActivity({
          onNativeSessionId: (nativeSessionId) => {
            // The CLI repeats its session id on every output line (including hundreds of
            // system/thinking events per turn). Only the first sighting changes anything:
            // writing and broadcasting on every line flooded clients with thousands of updates.
            if (!nativeSessionId || nativeSessionId === lastKnownNativeSessionId) {
              return;
            }
            lastKnownNativeSessionId = nativeSessionId;
            const updated = this.db.updateSession(sessionId, { nativeSessionId });
            if (updated) {
              this.emit({ type: "session.updated", payload: updated });
            }
          },
          onDelta: (delta) => {
            // Reasoning shown above this answer text is stored first so the order stays true.
            flushThinking();
            streamedChunks.push(delta);
            textSegment.push(delta);
            this.emit({
              type: "session.stream_delta",
              payload: { sessionId, delta, done: false },
            });

            if (delta.trim().length === 0) return;
            const formatted = formatProgressText(streamedChunks.join(""), PROGRESS_MAX_CHARS);
            if (!formatted) return;
            latestProgressText = formatted;

            const now = Date.now();
            const lastEmit = this.lastProgressEmitAt.get(sessionId) ?? 0;
            const elapsed = now - lastEmit;

            if (elapsed >= PROGRESS_THROTTLE_MS) {
              const existingTimer = this.progressTimers.get(sessionId);
              if (existingTimer) {
                clearTimeout(existingTimer);
                this.progressTimers.delete(sessionId);
              }
              flushProgress();
            } else if (!this.progressTimers.has(sessionId)) {
              const waitMs = Math.max(1, PROGRESS_THROTTLE_MS - elapsed);
              const timer = setTimeout(() => {
                this.progressTimers.delete(sessionId);
                flushProgress();
              }, waitMs);
              this.progressTimers.set(sessionId, timer);
            }
          },
          onThinkingDelta: (delta) => {
            // Answer text streamed before this reasoning is stored first: each boundary
            // (text, reasoning, tool call) closes the block that precedes it.
            flushText();
            if (thinkingSegment.length === 0) thinkingStartedAt = Date.now();
            thinkingSegment.push(delta);
            this.emit({
              type: "session.stream_delta",
              payload: { sessionId, delta, done: false, kind: "thinking" },
            });
          },
          onMessage: (msg) => {
            flushThinking();
            flushText();
            if (transcriptClosed) return;

            const toolCallId = msg.toolCallId ?? null;
            const pending = toolCallId ? pendingToolCalls.get(toolCallId) : undefined;
            if (msg.kind === "tool_call" && pending) {
              // Same call seen again (name known when the block opens, input completed later).
              const refreshed = this.db.patchToolCall(pending.messageId, {
                toolName: msg.toolName,
                toolInput: msg.toolInput,
                status: msg.toolStatus,
                filePaths: msg.filePaths,
              });
              if (refreshed) {
                this.emit({ type: "session.message", payload: refreshed });
              }
              return;
            }
            if (msg.kind === "tool_result" && pending) {
              pendingToolCalls.delete(toolCallId!);
              const completed = this.db.patchToolCall(pending.messageId, {
                status: msg.toolStatus,
                output: msg.toolOutput,
                filePaths: msg.filePaths,
                durationMs: Date.now() - pending.startedAt,
                ...this.keepToolOutput(sessionId, msg),
              });
              if (completed) {
                this.emit({ type: "session.message", payload: completed });
              }
              return;
            }

            const stored = this.db.addMessage({
              sessionId,
              role: msg.role,
              kind: msg.kind,
              content: msg.content,
              toolName: msg.toolName ?? null,
              toolInput: msg.toolInput ?? null,
              toolStatus: msg.toolStatus ?? null,
              toolOutput: msg.toolOutput ?? null,
              toolCallId,
              filePaths: msg.filePaths ?? null,
              ...this.keepToolOutput(sessionId, msg),
            });
            if (msg.kind === "tool_call" && toolCallId) {
              pendingToolCalls.set(toolCallId, { messageId: stored.id, startedAt: Date.now() });
            }
            this.emit({ type: "session.message", payload: stored });
          },
          onUsage: (usage) => {
            meteredCost ||= typeof usage.costUsd === "number" && Number.isFinite(usage.costUsd) && usage.costUsd >= 0;
            this.db.addTurnUsage(sessionId, { ...usage, createdAt: usage.createdAt ?? new Date(this.now()).toISOString() });
          },
          onCompacted: (report) => {
            // Said apart from the stream: a compaction also runs after the turn, once its transcript is closed.
            this.addSessionNote(sessionId, compactionNote(report));
          },
          onApprovalRequest: async (req) => {
            // The mode "full" asks nothing: the request of the agent is allowed at once, no card
            // is made and the session never waits. What the agent then does stays in its
            // transcript, as every tool call of the turn.
            if (settings.agentApprovals === "full") return "allow";
            // An agent that waits for its owner is not silent: the clock of the silence starts
            // again once the owner answered.
            approvalsWaiting += 1;
            try {
              const { decisionPromise } = this.createApproval({
                sessionId,
                agentType: session.agentType,
                toolName: req.toolName,
                description: req.description,
                payload: req.payload,
              });
              return await decisionPromise;
            } finally {
              approvalsWaiting -= 1;
              noteActivity();
            }
          },
        }, noteActivity),
      });
      handle = started.handle;
      resultPromise = started.resultPromise;

      // Safety net: a turn must never keep a session stuck in "running" forever (hung CLI,
      // network stall, unexpected prompt). What betrays them is silence: an agent that keeps
      // writing works, however long its order takes, and one that waits for the approval of its
      // owner was asked a question. Past the set silence the turn is cancelled and the session
      // ends in a clean, retryable error.
      const idleTimeoutMs = this.turnIdleTimeoutMs ?? settings.turnIdleTimeoutMinutes * 60_000;
      if (idleTimeoutMs > 0) {
        const pollMs = Math.min(30_000, Math.max(10, Math.round(idleTimeoutMs / 4)));
        const timer = setInterval(() => {
          if (turnFinished || approvalsWaiting > 0) return;
          if (Date.now() - lastActivityAt < idleTimeoutMs) return;
          turnFinished = true;
          timedOut = true;
          this.turnTimers.delete(sessionId);
          clearInterval(timer);
          this.clearProgressThrottle(sessionId);
          const mins = Math.max(1, Math.round(idleTimeoutMs / 60000));
          const message = `The agent wrote nothing for ${mins} min and the turn was cancelled. Use Retry to run it again.`;
          void handle.cancel().catch(() => undefined);
          this.activeTurns.delete(sessionId);
          finalizeTranscript("Cancelled: nothing came from the agent");
          const sysMsg = this.db.addMessage({
            sessionId,
            role: "system",
            kind: "error",
            content: message,
          });
          this.emit({ type: "session.message", payload: sysMsg });
          const errored = this.db.updateSession(sessionId, {
            status: "error",
            progressText: null,
            lastSummary: truncateSummary(`Error: ${message}`),
            ...this.closeTurnFigures(sessionId, null),
          });
          if (errored) {
            this.emit({ type: "session.updated", payload: errored });
            this.hooks.sessionEvent("session.silent", errored);
            this.sendTurnEndedPush(errored, "error");
          }
          this.emit({ type: "session.stream_delta", payload: { sessionId, delta: "", done: true } });
          this.emit({
            type: "session.stream_delta",
            payload: { sessionId, delta: "", done: true, kind: "thinking", reset: true },
          });
          this.emitSlimeState();
        }, pollMs);
        timer.unref?.();
        this.turnTimers.set(sessionId, timer);
      }
    } catch (err) {
      turnFinished = true;
      this.clearProgressThrottle(sessionId);
      const message = err instanceof Error ? err.message : String(err);
      finalizeTranscript("Interrupted by an unexpected error");
      const sysMsg = this.db.addMessage({
        sessionId,
        role: "system",
        kind: "error",
        content: message,
      });
      this.emit({ type: "session.message", payload: sysMsg });

      const updated =
        this.db.updateSession(sessionId, {
          status: "error",
          progressText: null,
          lastSummary: truncateSummary(`Error: ${message}`),
          ...this.closeTurnFigures(sessionId, null),
        });
      const errored = updated ?? session;
      this.emit({ type: "session.updated", payload: errored });
      // A row that just vanished (deleted in the instant its turn was launching) is pushed for
      // no more: the id the stale record holds names nothing the base knows.
      if (updated) {
        this.sendTurnEndedPush(updated, "error");
      }
      this.emitSlimeState();
      if (invokedSpecialistId) {
        this.db.recordSpecialistOutcome(invokedSpecialistId, false, 0, new Date(this.now()).toISOString());
      }

      return {
        session: errored,
        turnPromise: Promise.resolve({
          ok: false,
          nativeSessionId: errored.nativeSessionId,
          outputText: "",
          summary: truncateSummary(`Error: ${message}`),
          error: message,
        } satisfies TurnResult),
      };
    }

    this.activeTurns.set(sessionId, handle);

    const wrappedPromise = resultPromise
      .then((result) => {
        turnFinished = true;
        this.activeTurns.delete(sessionId);
        this.clearProgressThrottle(sessionId);

        const finalOutput = (result.outputText || streamedChunks.join("")).trim();
        const errorText = !result.ok && result.error ? result.error.trim() : "";
        finalizeTranscript(
          result.cancelled ? "Cancelled before the tool returned" : "No result received",
        );

        // Agents that only report once at the end (no streaming) get their answer stored here.
        // When that answer is the failure itself, it is stored as an error block instead of prose.
        let errorStored = false;
        if (persistedAssistantChars === 0 && finalOutput.length > 0) {
          errorStored = errorText.length > 0 && errorText === finalOutput;
          const assistantMsg = this.db.addMessage({
            sessionId,
            role: "assistant",
            kind: errorStored ? "error" : undefined,
            content: finalOutput,
          });
          this.emit({ type: "session.message", payload: assistantMsg });
        }
        if (errorText && !errorStored) {
          const errMsg = this.db.addMessage({
            sessionId,
            role: "system",
            kind: "error",
            content: errorText,
          });
          this.emit({ type: "session.message", payload: errMsg });
        }

        this.emit({
          type: "session.stream_delta",
          payload: { sessionId, delta: "", done: true },
        });
        this.emit({
          type: "session.stream_delta",
          payload: { sessionId, delta: "", done: true, kind: "thinking", reset: true },
        });

        // How the run of the specialist ended is kept with it: a failure, and what the turn cost.
        if (invokedSpecialistId && timedOut) {
          this.db.recordSpecialistOutcome(invokedSpecialistId, false, 0, new Date(this.now()).toISOString());
        }
        // When the safety timeout already failed this turn, keep that clear, retryable error:
        // the cancelled turn resolves afterwards and must not overwrite it with "idle".
        if (timedOut) {
          this.settleRoutineTurn(sessionId, this.recordScheduledTurnOutcome(sessionId, null), {
            ok: false,
            cancelled: false,
            output: finalOutput,
            error: result.error ?? "The turn timed out.",
            goalBound,
          });
          if (goalBound) this.stopFailedGoalTurn(sessionId, "turn-timeout", "The objective turn timed out.");
          else this.offerRecovery(sessionId, result, true, session);
          this.emitSlimeState();
          return result;
        }

        const current = this.db.getSession(sessionId);
        let scheduledTurn: ScheduledTurn = { scheduleId: null, unchanged: false, knownRunId: null, runId: null };
        if (current && current.status !== "archived") {
          scheduledTurn = this.recordScheduledTurnOutcome(
            sessionId,
            result.ok && !result.cancelled ? finalOutput : null,
          );
          const nextStatus = result.cancelled ? "idle" : result.ok ? "completed" : "error";
          const updated = this.db.updateSession(sessionId, {
            nativeSessionId: result.nativeSessionId ?? current.nativeSessionId,
            status: nextStatus,
            progressText: null,
            lastSummary: result.summary || (result.ok ? "Turn completed" : result.error ?? "Turn failed"),
            ...this.closeTurnFigures(sessionId, finalOutput),
          });
          if (updated) {
            this.emit({ type: "session.updated", payload: updated });
            // A turn the owner cut went back to idle: not an end the phone is told of.
            if (nextStatus === "completed" || nextStatus === "error") {
              this.sendTurnEndedPush(updated, nextStatus);
            }
          }
          // A turn that ended before its work was done may be run again by the daemon, once, when
          // its cause can pass. One the owner cut is left alone.
          if (goalBound) {
            this.turnOpenedAt.delete(sessionId);
            if (!result.ok && !result.cancelled) this.stopFailedGoalTurn(sessionId, "turn-error", result.error ?? "The objective turn failed.");
          } else {
            this.offerRecovery(sessionId, result, false, session);
          }
        }
        // How the run of a scheduled task ended is kept on it, and its page written again: after
        // the session is at rest, so the page reads it so.
        const routineEnd: RoutineTurnEnd = {
          ok: result.ok && !result.cancelled,
          cancelled: Boolean(result.cancelled),
          output: finalOutput,
          error: result.ok ? null : (result.error ?? "Turn failed"),
          goalBound,
        };
        this.settleRoutineTurn(sessionId, scheduledTurn, routineEnd);
        if (invokedSpecialistId && !timedOut) {
          const costAfterTurn = this.db.getSession(sessionId)?.costUsd ?? costBeforeTurn;
          this.db.recordSpecialistOutcome(
            invokedSpecialistId,
            result.ok && !result.cancelled,
            Math.max(0, costAfterTurn - costBeforeTurn),
            new Date(this.now()).toISOString(),
          );
        }
        // A successful turn lets the objective of the session, if any, decide what happens next.
        if (result.ok && !result.cancelled) {
          this.settleSessionGoal(sessionId, finalOutput, meteredCost);
        }
        // An improvement validated on the page of a task is built by a session of its own: the
        // turn that ends says whether it was built, unless an objective still has to verify it.
        this.settleProposalTurn(sessionId, routineEnd);
        this.emitSlimeState();
        return result;
      })
      .catch((err) => {
        turnFinished = true;
        this.activeTurns.delete(sessionId);
        this.clearProgressThrottle(sessionId);
        const message = err instanceof Error ? err.message : String(err);
        finalizeTranscript("Interrupted by an unexpected error");
        this.settleRoutineTurn(sessionId, this.recordScheduledTurnOutcome(sessionId, null), {
          ok: false,
          cancelled: false,
          output: null,
          error: message,
          goalBound,
        });
        const sysMsg = this.db.addMessage({
          sessionId,
          role: "system",
          kind: "error",
          content: message,
        });
        this.emit({ type: "session.message", payload: sysMsg });

        const updated = this.db.updateSession(sessionId, {
          status: "error",
          progressText: null,
          lastSummary: truncateSummary(`Error: ${message}`),
          ...this.closeTurnFigures(sessionId, null),
        });
        if (updated) {
          this.emit({ type: "session.updated", payload: updated });
          this.sendTurnEndedPush(updated, "error");
        }
        if (goalBound) this.stopFailedGoalTurn(sessionId, "turn-error", message);
        this.emitSlimeState();
        if (invokedSpecialistId) {
          this.db.recordSpecialistOutcome(invokedSpecialistId, false, 0, new Date(this.now()).toISOString());
        }
        return {
          ok: false,
          nativeSessionId: session.nativeSessionId,
          outputText: "",
          summary: truncateSummary(`Error: ${message}`),
          error: message,
        } satisfies TurnResult;
      });

    // Once the turn ended, the memory of the project reads it: what stays true, and the lesson of a
    // failure. It reads in the background and never holds the turn.
    if (session.projectId) {
      const projectId = session.projectId;
      const agent = specialist ? `${specialist.name} (${specialist.domain})` : null;
      void wrappedPromise.then((result) => {
        // A turn the owner cut teaches nothing: it is left unread.
        if ("cancelled" in result && result.cancelled) return;
        void this.projectMemory.readTurn({
          projectId,
          order: prompt,
          ok: result.ok,
          outcome: result.ok ? result.outputText : (result.error ?? ""),
          agent,
          messageId: userMsg.id,
        });
      });
    }

    return { session, turnPromise: wrappedPromise };
  }

  /** What a finished turn leaves on its session: its duration, the cost so far, and whether a recap came. */
  private closeTurnFigures(sessionId: string, finalOutput: string | null): Partial<SessionRecord> {
    const startedAt = this.turnStartedAt.get(sessionId);
    this.turnStartedAt.delete(sessionId);
    const usage = summarizeUsage(this.db.listTurnUsage(sessionId));
    return {
      lastTurnMs: startedAt === undefined ? null : Date.now() - startedAt,
      costUsd: usage.costUsd,
      recapAt: finalOutput !== null && closesWithReport(finalOutput) ? new Date().toISOString() : null,
    };
  }

  /**
   * Puts a failed session back at rest without running anything: a mission about to send a step
   * its own order asks for this. Null when the session is unknown.
   */
  public resetFailedSession(sessionId: string): SessionRecord | null {
    const existing = this.db.getSession(sessionId);
    if (!existing) return null;
    if (existing.status !== "error") return existing;
    this.clearProgressThrottle(sessionId);
    const updated =
      this.db.updateSession(sessionId, {
        status: "idle",
        progressText: null,
        lastSummary: "Ready to retry",
      }) ?? existing;
    this.emit({ type: "session.updated", payload: updated });
    this.emitSlimeState();
    return updated;
  }

  /**
   * Reads why a turn ended before its work was done, and promises to run its order again when
   * the cause can pass. A turn the owner cut is not a failure to mend.
   */
  private offerRecovery(sessionId: string, result: TurnResult, silent: boolean, session: SessionRecord): void {
    if (result.ok || (!silent && result.cancelled)) {
      this.turnOpenedAt.delete(sessionId);
      return;
    }
    const now = this.now();
    const startedAt = this.turnOpenedAt.get(sessionId) ?? now;
    this.turnOpenedAt.delete(sessionId);
    const reading = classifyFailure({
      error: result.error ?? "",
      silent,
      sleptDuringTurn: this.awake.sleptBetween(startedAt, now) !== null,
    });
    this.queueRecovery(
      sessionId,
      reading,
      { mission: session.missionId !== null, scheduled: this.scheduledSessions.has(sessionId) },
      now,
    );
  }

  /**
   * Promises to run the last order of a session again, when its cause can pass and nothing stands
   * in the way. The session must have ended in error: one the owner already set right again is
   * left alone. One promise at the most per order, said in the transcript. Answers whether the
   * promise was made.
   */
  private queueRecovery(
    sessionId: string,
    reading: FailureReading,
    context: { mission: boolean; scheduled: boolean },
    now: number,
  ): boolean {
    const existing = this.db.getSession(sessionId);
    if (!existing || existing.status !== "error" || this.hasOpenGoal(sessionId)) return false;
    const plan = recoveryPlan({
      reading,
      scheduled: context.scheduled,
      mission: context.mission,
      alreadyRetried: this.autoRetried.has(sessionId),
      enabled: this.db.getSettings().autoRetryFailedTurns !== false,
      now,
    });
    // The cause is kept on the session, with the promise when there is one: the console says them
    // in the words of its reader. A cause the daemon cannot read leaves the words of the agent.
    if (reading.kind !== "other") {
      const updated = this.db.setSessionDiagnosis(sessionId, {
        kind: reading.kind,
        resetAt: reading.resetAt,
        retry: plan?.when ?? null,
      });
      if (updated) this.emit({ type: "session.updated", payload: updated });
    }
    const order = this.db.lastUserOrder(sessionId)?.trim() ?? "";
    if (!plan || order.length === 0) return false;
    this.autoRetried.add(sessionId);
    this.recoveries.set(sessionId, { plan, order });
    this.addSessionNote(sessionId, `Turn cut: ${FAILURE_TEXT[plan.kind]}. ${RECOVERY_PROMISE[plan.when]}`);
    return true;
  }

  private hasOpenGoal(sessionId: string): boolean {
    const goal = this.db.getSessionGoal(sessionId);
    return goal !== null && goal.phase !== "complete";
  }

  /**
   * When the daemon starts, the sessions already in error get their cause when they have none:
   * read from the words they were left with, since the daemon was not there to see their turn.
   * And a promise to run an order again, made by the daemon that stopped, is kept: the promise
   * the transcript holds still stands.
   */
  private pickUpFailures(): void {
    for (const session of this.db.listSessions()) {
      if (session.status !== "error" || session.archivedAt !== null || session.closedAt !== null || this.hasOpenGoal(session.id)) continue;
      const diagnosis = session.diagnosis ?? readFailure(session.lastSummary);
      if (!diagnosis) continue;
      if (!session.diagnosis) this.db.setSessionDiagnosis(session.id, diagnosis);
      const order = this.db.lastUserOrder(session.id)?.trim() ?? "";
      if (!diagnosis.retry || order.length === 0 || session.missionId !== null || this.belongsToSchedule(session.id)) {
        continue;
      }
      // A limit that came back long ago, or whose hour was never known, is not waited for any more.
      const resetAt = diagnosis.resetAt ?? 0;
      if (diagnosis.retry === "reset" && (diagnosis.resetAt === null || resetAt + RECOVERY_RESET_GRACE_MS < this.now())) {
        continue;
      }
      this.autoRetried.add(session.id);
      this.recoveries.set(session.id, {
        plan: {
          when: diagnosis.retry,
          at:
            diagnosis.retry === "awake"
              ? null
              : diagnosis.retry === "reset"
                ? resetAt + RECOVERY_RESET_GRACE_MS
                : this.now() + RECOVERY_SOON_MS,
          kind: diagnosis.kind,
        },
        order,
      });
    }
  }

  /**
   * Runs again the orders the daemon promised to run again, when their time has come and the Mac
   * is awake for good. Called by the heartbeat. Returns how many were started.
   */
  public async settleRecoveries(): Promise<number> {
    if (this.settling) return 0;
    this.settling = true;
    try {
      const now = this.now();
      let started = 0;
      // A promise holds while its session is there, failed, and not at work.
      const waiting = (sessionId: string): boolean => {
        const session = this.db.getSession(sessionId);
        return session !== null && session.status === "error" && session.closedAt === null
          && !this.activeTurns.has(sessionId) && !this.hasOpenGoal(sessionId);
      };
      for (const [sessionId, pending] of this.recoveries) {
        // The owner got there first, or the session is at work: the promise is dropped.
        if (!waiting(sessionId)) {
          this.recoveries.delete(sessionId);
          continue;
        }
        if (pending.plan.at !== null && now < pending.plan.at) continue;
        if (!(await this.awake.mayStart(now)).ok) return started;
        // The owner may have deleted the session while the Mac was asked: nothing is left to run again.
        if (!waiting(sessionId)) {
          this.recoveries.delete(sessionId);
          continue;
        }
        this.recoveries.delete(sessionId);
        this.resetFailedSession(sessionId);
        this.addSessionNote(sessionId, `Order run again by ThinnyTT: ${FAILURE_TEXT[pending.plan.kind]}.`);
        try {
          this.sendMessageToSession(sessionId, pending.order, { recovery: pending.plan.kind });
          started += 1;
        } catch (error) {
          this.addSessionNote(
            sessionId,
            `The order could not be run again: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      return started;
    } finally {
      this.settling = false;
    }
  }

  /**
   * Whether a session is the one of a scheduled task: its own when the task reuses a session, or
   * the one of one of its runs. Such a session is left to the next run of its task.
   */
  private belongsToSchedule(sessionId: string): boolean {
    return this.db
      .listSchedules()
      .some(
        (schedule) =>
          schedule.sessionId === sessionId ||
          this.db.listScheduleRuns(schedule.id).some((run) => run.sessionId === sessionId),
      );
  }

  /**
   * Runs a failed session again: with the prompt it is given, else with the last order of the
   * session, which is what the Retry action promises. A session that holds no order only goes
   * back at rest.
   */
  public retrySession(
    sessionId: string,
    prompt?: string,
  ): { session: SessionRecord; turnPromise: Promise<TurnResult> | null } | null {
    const existing = this.db.getSession(sessionId);
    if (!existing) return null;
    if (existing.status !== "error") {
      return { session: existing, turnPromise: null };
    }

    const updated = this.resetFailedSession(sessionId) ?? existing;
    // Without a prompt, the order that failed runs again.
    const trimmedPrompt = prompt?.trim();
    const order =
      trimmedPrompt && trimmedPrompt.length > 0 ? trimmedPrompt : (this.db.lastUserOrder(sessionId)?.trim() ?? "");
    if (order.length > 0) {
      const turn = this.sendMessageToSession(sessionId, order);
      return { session: turn.session, turnPromise: turn.turnPromise };
    }

    return { session: updated, turnPromise: null };
  }

  public async cancelSession(sessionId: string): Promise<SessionRecord | null> {
    this.pauseSessionGoal(sessionId);
    this.clearProgressThrottle(sessionId);
    const handle = this.activeTurns.get(sessionId);
    if (handle) {
      this.activeTurns.delete(sessionId);
      await handle.cancel();
    }
    const updated = this.db.updateSession(sessionId, {
      status: "idle",
      progressText: null,
      lastSummary: "Turn cancelled",
    });
    if (updated) {
      if (handle) this.hooks.sessionEvent("session.failed", updated);
      this.emit({ type: "session.updated", payload: updated });
      this.emitSlimeState();
    }
    return updated;
  }

  public async closeSession(sessionId: string): Promise<SessionRecord | null> {
    this.pauseSessionGoal(sessionId);
    this.clearProgressThrottle(sessionId);
    const handle = this.activeTurns.get(sessionId);
    if (handle) {
      this.activeTurns.delete(sessionId);
      await handle.cancel();
    }
    const updated = this.db.closeSession(sessionId);
    if (updated) {
      this.emit({ type: "session.updated", payload: updated });
      this.emitSlimeState();
    }
    return updated;
  }

  public reopenSession(sessionId: string): SessionRecord | null {
    const updated = this.db.reopenSession(sessionId);
    if (updated) {
      this.emit({ type: "session.updated", payload: updated });
      this.emitSlimeState();
    }
    return updated;
  }

  public async archiveSession(sessionId: string): Promise<SessionRecord | null> {
    this.pauseSessionGoal(sessionId);
    this.clearProgressThrottle(sessionId);
    const handle = this.activeTurns.get(sessionId);
    if (handle) {
      this.activeTurns.delete(sessionId);
      await handle.cancel();
    }
    const existing = this.db.getSession(sessionId);
    if (!existing) return null;

    const messages = this.db.listMessages(sessionId);
    const snapshotJson = JSON.stringify({
      session: existing,
      messages,
      archivedAt: new Date().toISOString(),
    });

    const updated = this.db.archiveSession(sessionId, snapshotJson);
    if (!updated) return null;

    // Best-effort native archive (e.g. Hermes)
    const adapter = this.adapters[existing.agentType];
    if (existing.nativeSessionId && typeof adapter.archiveNative === "function") {
      void adapter.archiveNative(existing.nativeSessionId).catch(() => false);
    }

    this.emit({ type: "session.updated", payload: updated });
    this.emitSlimeState();
    return updated;
  }

  /**
   * Deletes a session at the request of its owner. The agent that ran it is not touched: its own
   * transcript stays where its agent keeps it. Throws `SessionBusyError` while a turn runs. Null
   * when the session is not there; answers the session as it was.
   */
  public deleteSession(sessionId: string): SessionRecord | null {
    const existing = this.db.getSession(sessionId);
    if (!existing) return null;
    if (existing.status === "running" || existing.status === "waiting_approval" || this.activeTurns.has(sessionId)) {
      throw new SessionBusyError();
    }
    this.clearProgressThrottle(sessionId);
    this.recoveries.delete(sessionId);
    this.autoRetried.delete(sessionId);
    // The family is taken before the deletion: the tasks and the actions of every member are told
    // again once the deletion has unlinked them.
    const family = this.db.listSessionFamily(sessionId);
    for (const id of family) this.stopGoalContinuation(id);
    const familyIds = new Set(family);
    const schedules = this.db.listSchedules().filter((schedule) => schedule.sessionId !== null && familyIds.has(schedule.sessionId));
    const actions = family.flatMap((memberId) => this.db.listActionsOfSession(memberId));
    const removed = this.db.deleteSession(sessionId);
    if (removed.length === 0) return null;

    // The tasks and the actions each member carried are told again, unlinked.
    for (const { id } of schedules) {
      const unlinked = this.db.getSchedule(id);
      if (unlinked) this.emit({ type: "schedule.updated", payload: this.schedules.presented(unlinked) });
    }
    for (const { id } of actions) {
      const unlinked = this.db.getProjectAction(id);
      if (unlinked) this.actionEvent(unlinked);
    }
    // The whole family is announced: the console takes every member off its lists.
    for (const id of removed) {
      this.emit({ type: "session.deleted", payload: { id } });
    }
    // A child taken alone changes the count its mother carries: she reads her record again. A
    // mother taken with her family carries no parent, and announces nothing more.
    if (existing.parentSessionId) {
      const mother = this.db.getSession(existing.parentSessionId);
      if (mother) this.emit({ type: "session.updated", payload: mother });
    }
    this.emitSlimeState();
    return existing;
  }

  // Pushes to the phone: three events (a turn that ended, an approval that waits, a task whose
  // run failed), each raised after it is recorded, never awaited by what raised it, and silent
  // about the work (see PushSessionEventPayload in push-notifier.ts).

  /** Whether a push may leave now: a sender is wired, the setting is on, a subscription lives. */
  private pushReady(): boolean {
    if (!this.pushSender) return false;
    if (this.db.getSettings().pushNotificationsEnabled !== true) return false;
    return this.db.listPushSubscriptions().length > 0;
  }

  /**
   * Hands one push event to the sender, and nothing more. The setting and the subscriptions are
   * read first, one event a minute at the most per session and per kind, and a sender that
   * throws is written, never raised: the session keeps the state its turn gave it, whatever the
   * sender did. A send held back by the minute is said in the log, so a swallowed event is never
   * silent, and a sender that throws does not count as sent: the next event of the same session
   * within the minute is still told.
   */
  private sendPushEvent(payload: PushSessionEventPayload, dedupKey: string | null): void {
    let stamped: string | null = null;
    try {
      if (!this.pushReady()) return;
      const now = this.now();
      if (dedupKey) {
        const sentAt = this.pushSentAt.get(dedupKey);
        if (sentAt !== undefined && now - sentAt < PUSH_DEDUP_MS) {
          console.error(`[push] held back: a push (${dedupKey}) already went out less than a minute ago`);
          return;
        }
        if (this.pushSentAt.size > 512) {
          for (const [key, at] of this.pushSentAt) {
            if (now - at >= PUSH_DEDUP_MS) this.pushSentAt.delete(key);
          }
        }
        this.pushSentAt.set(dedupKey, now);
        stamped = dedupKey;
      }
      this.pushSender?.(payload);
    } catch (err) {
      if (stamped) this.pushSentAt.delete(stamped);
      console.error(`[push] the event could not be sent: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * The session a push names: the mother of a subagent (a subagent is never named), the session
   * itself otherwise. Null when the mother is unknown: an orphan subagent names nobody, and
   * sends nothing.
   */
  private pushNamedSession(session: SessionRecord): { id: string; title: string } | null {
    return isSubagent(session) ? this.db.getSessionParent(session.id) : { id: session.id, title: session.title };
  }

  /** The push of a turn of a session run by the daemon that ended in completed or in error. */
  private sendTurnEndedPush(session: SessionRecord, state: PushEventState): void {
    const named = this.pushNamedSession(session);
    if (!named) return;
    this.sendPushEvent(
      { type: "turn_ended", sessionId: named.id, title: clipPushTitle(named.title), state, at: new Date(this.now()).toISOString() },
      // The key is the session whose turn ended, not the one the payload names: the end of a
      // subagent must never hide, within the minute, the end of its mother.
      `turn:${session.id}`,
    );
  }

  /** The push of an approval that waits for the owner. */
  private sendWaitingPush(session: SessionRecord): void {
    const named = this.pushNamedSession(session);
    if (!named) return;
    this.sendPushEvent(
      // The work did not complete: it waits for the owner, which the state says with "error".
      { type: "waiting", sessionId: named.id, title: clipPushTitle(named.title), state: "error", at: new Date(this.now()).toISOString() },
      // The same keying as the turn's end: the session that waits is the one the minute counts.
      `waiting:${session.id}`,
    );
  }

  /** The push of a scheduled task whose run ended in error. Each failed run is told as it comes. */
  private sendScheduleFailedPush(schedule: ScheduleRecord): void {
    this.sendPushEvent(
      { type: "schedule_failed", scheduleId: schedule.id, title: clipPushTitle(schedule.title), state: "error", at: new Date(this.now()).toISOString() },
      null,
    );
  }

  // Approvals

  /**
   * D16: the agreement of the owner on a step of Computer Use that the decider judged risky.
   * The request is the same kind as the one a tool of an agent creates: `createApproval` makes
   * the card, the console answers it through the resolve route, and the step waits for the
   * decision. The approval names no session of an agent: it carries the marker "computer-use",
   * and the card shows the title and the judgment of the decider.
   */
  private async confirmRiskyStep(ask: { title: string; detail: string; risk: DeciderVerdictDto }): Promise<boolean> {
    const { decisionPromise } = this.createApproval({
      sessionId: COMPUTER_USE_APPROVAL_SESSION,
      agentType: this.db.getSettings().defaultAgent,
      toolName: "computer_use",
      description: ask.detail,
      payload: { title: ask.title, risk: ask.risk },
    });
    const decision = await decisionPromise;
    return decision === "allow";
  }

  public createApproval(input: {
    sessionId: string;
    agentType: AgentType;
    toolName: string;
    description: string;
    payload?: Record<string, unknown>;
  }): { approval: ApprovalRequest; decisionPromise: Promise<"allow" | "deny"> } {
    const approval = this.db.createApproval({
      sessionId: input.sessionId,
      agentType: input.agentType,
      toolName: input.toolName,
      description: input.description,
      payloadJson: JSON.stringify(input.payload ?? {}),
    });

    const updatedSession = this.db.updateSession(input.sessionId, {
      status: "waiting_approval",
      lastSummary: truncateSummary(`Approval needed: ${input.toolName}`),
    });

    this.emit({ type: "approval.created", payload: approval });
    if (updatedSession) {
      this.emit({ type: "session.updated", payload: updatedSession });
      // The approval of a risky Computer Use step names no session of an agent: updateSession
      // answers null for it, and no push is raised. A real session that waits is told.
      this.sendWaitingPush(updatedSession);
    }
    this.emitSlimeState();

    const decisionPromise = new Promise<"allow" | "deny">((resolveDecision) => {
      this.pendingApprovalResolvers.set(approval.id, resolveDecision);
    });

    return { approval, decisionPromise };
  }

  public resolveApproval(
    approvalId: string,
    decision: "allow" | "deny",
    note?: string,
  ): ApprovalRequest | null {
    const existing = this.db.getApproval(approvalId);
    if (!existing) return null;

    const resolvedStatus = decision === "allow" ? "allowed" : "denied";
    const resolved = this.db.resolveApproval(approvalId, resolvedStatus);
    if (!resolved) return null;

    const resolver = this.pendingApprovalResolvers.get(approvalId);
    if (resolver) {
      this.pendingApprovalResolvers.delete(approvalId);
      resolver(decision);
    }

    if (note && note.trim().length > 0) {
      const msg = this.db.addMessage({
        sessionId: existing.sessionId,
        role: "system",
        content: `Approval ${resolvedStatus} (${existing.toolName}): ${note.trim()}`,
      });
      this.emit({ type: "session.message", payload: msg });
    }

    const remainingPending = this.db
      .listApprovals("pending")
      .filter((a) => a.sessionId === existing.sessionId);

    const session = this.db.getSession(existing.sessionId);
    if (session && session.status === "waiting_approval" && remainingPending.length === 0) {
      const nextStatus = this.activeTurns.has(session.id) ? "running" : "idle";
      const updatedSession = this.db.updateSession(session.id, {
        status: nextStatus,
        lastSummary: `Approval ${resolvedStatus}: ${existing.toolName}`,
      });
      if (updatedSession) {
        this.emit({ type: "session.updated", payload: updatedSession });
      }
    }

    this.emit({ type: "approval.resolved", payload: resolved });
    this.emitSlimeState();
    return resolved;
  }

  /**
   * Resolves a file path linked in the transcript against the session's working directory
   * (or its worktree). Only paths inside those directories are accepted, so text pasted by an
   * agent cannot point elsewhere on the machine. Returns null when the session is unknown and
   * throws for a rejected path.
   */
  public resolveSessionPath(sessionId: string, rawPath: string): { path: string; existed: boolean } | null {
    const session = this.db.getSession(sessionId);
    if (!session) return null;

    const cleaned = rawPath
      .trim()
      .replace(/^[`"'([(<]+/, "")
      .replace(/[`"'`)>:,;.\]]+$/, "");
    if (!cleaned || cleaned.length > 1024 || /[\r\n\0]/.test(cleaned) || /^https?:/i.test(cleaned)) {
      throw new Error("Invalid file path");
    }

    const expanded = cleaned === "~" ? homedir() : cleaned.startsWith("~/") ? join(homedir(), cleaned.slice(2)) : cleaned;
    const roots = [session.cwd, session.worktreePath ?? session.cwd]
      .map((root) => {
        try {
          return realpathSync(root);
        } catch {
          return resolve(root);
        }
      })
      .filter((root): root is string => root.length > 0);

    // A file the agent has since deleted still resolves to its nearest existing folder.
    let target = isAbsolute(expanded) ? resolve(expanded) : resolve(session.cwd, expanded);
    let existed = true;
    for (let guard = 0; guard < 64; guard++) {
      try {
        target = realpathSync(target);
        break;
      } catch {
        existed = false;
        const parent = dirname(target);
        if (parent === target) break;
        target = parent;
      }
    }
    if (!roots.some((root) => target === root || target.startsWith(root.endsWith(sep) ? root : root + sep))) {
      throw new Error("File is outside the session directory");
    }
    return { path: target, existed };
  }

  /** Shows a transcript file link in Finder (see resolveSessionPath for the accepted paths). */
  public async revealSessionPath(
    sessionId: string,
    rawPath: string,
  ): Promise<{ path: string; existed: boolean } | null> {
    const resolved = this.resolveSessionPath(sessionId, rawPath);
    if (!resolved) return null;
    const proc = Bun.spawn(["open", "-R", resolved.path], { stdout: "ignore", stderr: "ignore" });
    await proc.exited;
    return resolved;
  }

  /**
   * Shows the folder of a project in the Finder. The folder is the one of its record: nothing of
   * the request reaches the disk. Null when the project is unknown; `existed` is false when its
   * folder is gone, and nothing is shown, since the Finder would open on the last folder it showed.
   */
  public async revealProjectPath(projectId: string): Promise<{ path: string; existed: boolean } | null> {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    const existed = existsSync(project.path);
    if (existed) await this.revealInFinder(project.path);
    return { path: project.path, existed };
  }

  // Hooks ingestion

  public async ingestHookEvent(
    source: "claude" | "agent",
    payload: Record<string, unknown>,
  ): Promise<{ session: SessionRecord; approval?: ApprovalRequest }> {
    const agentType: AgentType =
      source === "claude"
        ? "claude"
        : (this.agentTypes() as string[]).includes(String(payload.agentType))
          ? (payload.agentType as AgentType)
          : "claude";

    const nativeSessionId =
      typeof payload.session_id === "string"
        ? payload.session_id
        : typeof payload.sessionId === "string"
          ? payload.sessionId
          : null;

    const cwd = resolve(typeof payload.cwd === "string" && payload.cwd ? payload.cwd : process.cwd());
    const eventName = String(
      payload.hook_event_name ?? payload.event ?? payload.type ?? "notification",
    );

    let session: SessionRecord | null = null;
    if (typeof payload.thinnySessionId === "string") {
      session = this.db.getSession(payload.thinnySessionId);
    }
    if (!session && nativeSessionId) {
      session = this.db.getSessionByNativeId(agentType, nativeSessionId);
    }
    if (!session) {
      // A session the owner deleted is not brought back by what its agent still says of it.
      if (nativeSessionId && this.db.isSessionTombstoned(agentType, nativeSessionId)) throw new SessionDeletedError();
      const existingProject = this.db.getProjectByPath(cwd);
      session = this.db.createSession({
        projectId: existingProject?.id ?? null,
        projectName: existingProject?.name ?? (basename(cwd) || cwd),
        agentType,
        nativeSessionId,
        cwd,
        title:
          typeof payload.title === "string" && payload.title
            ? payload.title
            : `${agentType} (${basename(cwd) || "session"})`,
        // A hook says not who wrote the title it carries: the next reading of the agent decides.
        titleSource: "placeholder",
        status: "running",
        origin: "discovered",
        lastSummary: `Hook event: ${eventName}`,
      });
    }

    const lowerEvent = eventName.toLowerCase();
    let createdApproval: ApprovalRequest | undefined;

    if (lowerEvent.includes("permission") || lowerEvent === "approval_request") {
      const toolName = String(payload.tool_name ?? payload.toolName ?? "tool");
      const description = String(
        payload.message ?? payload.description ?? `${agentType} requested permission for ${toolName}`,
      );
      const { approval } = this.createApproval({
        sessionId: session.id,
        agentType,
        toolName,
        description,
        payload,
      });
      createdApproval = approval;
      session = this.db.getSession(session.id) ?? session;
    } else if (lowerEvent === "stop" || lowerEvent === "subagentstop" || lowerEvent === "completed") {
      const summary =
        typeof payload.summary === "string" && payload.summary
          ? payload.summary
          : typeof payload.message === "string" && payload.message
            ? payload.message
            : "Turn completed";
      session =
        this.db.updateSession(session.id, {
          status: "completed",
          progressText: null,
          lastSummary: truncateSummary(summary),
        }) ?? session;
      this.emit({ type: "session.updated", payload: session });
      this.emitSlimeState();
    } else if (lowerEvent.includes("error") || lowerEvent === "failed") {
      const summary = String(payload.error ?? payload.message ?? "Agent reported an error");
      session =
        this.db.updateSession(session.id, {
          status: "error",
          progressText: null,
          lastSummary: truncateSummary(summary),
        }) ?? session;
      this.emit({ type: "session.updated", payload: session });
      this.emitSlimeState();
    } else {
      const summary =
        typeof payload.message === "string" && payload.message
          ? payload.message
          : typeof payload.tool_name === "string"
            ? `Using ${payload.tool_name}`
            : `Event: ${eventName}`;
      session =
        this.db.updateSession(session.id, {
          status: session.status === "archived" ? "archived" : "running",
          lastSummary: truncateSummary(summary),
        }) ?? session;
      this.emit({ type: "session.updated", payload: session });
      this.emitSlimeState();
    }

    return { session, approval: createdApproval };
  }

  // Skills of the base: briefed with every order they answer, or pinned on a session

  /**
   * The skills an order will be briefed with: those pinned on the session, then those the order
   * calls for. A model chooses these among what the words of the order preselected, when one is
   * there to ask and the setting says so; without one, when it fails or answers nothing, the
   * order of that preselection stands.
   */
  public async skillsForOrder(
    pinned: readonly string[],
    order: string,
    autoSelect: boolean,
    skipped: readonly string[] = [],
    project?: ProjectSkillScope,
  ): Promise<BaseSkill[]> {
    const attached = new Map<string, BaseSkill>();
    // The single skills of the project of the session stand with those pinned on the session.
    for (const name of [...pinned, ...(project?.skills ?? [])]) {
      const skill = this.skillBase.find(name);
      if (skill) attached.set(skill.name, skill);
    }
    const settings = this.db.getSettings();
    if (!(autoSelect && settings.skillAutoSelect)) return Array.from(attached.values());

    // With the scope of a project, the words of the order call on that scope alone.
    // A skill set aside is as if absent for the words of an order, and the next candidate takes its place.
    const candidates = this.skillBase.candidates(order, project).filter((entry) => !project || !heldOut(entry, project));
    let chosen: string[] | null = null;
    // One candidate, or none, is not a choice to ask.
    if (settings.skillModelChoice && this.skillChooser && candidates.length > 1) {
      chosen = await this.skillChooser(order, candidates);
    }
    for (const name of chosenSkills(candidates, chosen)) {
      if (skipped.includes(name) || attached.has(name)) continue;
      const skill = this.skillBase.find(name);
      if (skill) attached.set(skill.name, skill);
    }
    return Array.from(attached.values());
  }

  /** The skills an order about to be sent to a session is briefed with, pinned ones included. */
  public async orderSkills(
    sessionId: string,
    order: string,
    skipped: readonly string[] = [],
  ): Promise<BaseSkill[]> {
    const session = this.db.getSession(sessionId);
    if (!session) throw new Error(`Session not found: ${sessionId}`);
    return this.skillsForOrder(session.pinnedSkills ?? [], order, true, skipped, this.scopeOf(session));
  }

  /** What the project of a session works with in the skill base; undefined for a session of no project. */
  private scopeOf(session: SessionRecord): ProjectSkillScope | undefined {
    return session.projectId ? this.db.getProject(session.projectId)?.skills : undefined;
  }

  /** What is kept about the project of a session, the latest first; nothing for a session of no project. */
  private projectNotesOf(session: SessionRecord): string[] {
    if (!session.projectId) return [];
    return this.db.listAssistantFacts(MEMORY_NOTES_MAX_FACTS, { projectId: session.projectId }).map((fact) => fact.text);
  }

  /** The same, on the words of the order alone: what the interface shows before an order is sent. */
  private lexicalSkillsForOrder(
    pinned: readonly string[],
    order: string,
    autoSelect: boolean,
    skipped: readonly string[] = [],
    project?: ProjectSkillScope,
  ): BaseSkill[] {
    const attached = new Map<string, BaseSkill>();
    for (const name of [...pinned, ...(project?.skills ?? [])]) {
      const skill = this.skillBase.find(name);
      if (skill) attached.set(skill.name, skill);
    }
    if (autoSelect && this.db.getSettings().skillAutoSelect) {
      // A skill the owner set aside for a project is never called on by the words of an order; named in full, it still goes.
      // The candidates are read, not the selection: alone they say whether the order named the skill. The set-aside ones
      // leave before the cap, so this preview and the real path in skillsForOrder offer the same skills, slot for slot.
      for (const selected of this.skillBase.candidates(order, project).filter((entry) => !project || !heldOut(entry, project)).slice(0, MAX_SELECTED)) {
        const skill = this.skillBase.find(selected.name);
        if (skill && !skipped.includes(skill.name)) attached.set(skill.name, skill);
      }
    }
    return Array.from(attached.values());
  }

  /**
   * The skills an order will be briefed with, as the interface shows it before sending: the single
   * skills of the project included, and the automatic choice narrowed to what the project works with.
   */
  public matchSkills(order: string, projectId?: string | null): BaseSkill[] {
    const project = projectId ? this.db.getProject(projectId) : undefined;
    return this.lexicalSkillsForOrder([], order, true, [], project?.skills);
  }

  /** Pins or unpins skills of the base on a session. Every later order there is briefed with the pinned ones. */
  public pinSessionSkills(
    sessionId: string,
    change: { pin?: readonly string[]; unpin?: readonly string[] },
  ): { session: SessionRecord; skills: BaseSkill[] } {
    const session = this.db.getSession(sessionId);
    if (!session) {
      throw new Error(`Session not found: ${sessionId}`);
    }
    const names = new Set(session.pinnedSkills ?? []);
    for (const raw of change.pin ?? []) {
      const skill = this.skillBase.resolve(raw);
      if (!skill) {
        throw new Error(this.skillBase.available ? `Unknown skill: ${raw}` : "The skill base is not installed");
      }
      names.add(skill.name);
    }
    for (const raw of change.unpin ?? []) {
      names.delete(this.skillBase.resolve(raw)?.name ?? raw);
    }
    if (names.size > PINNED_SKILLS_MAX) {
      throw new Error(`A session pins at most ${PINNED_SKILLS_MAX} skills.`);
    }
    const updated = this.db.setSessionPinnedSkills(sessionId, Array.from(names)) ?? session;
    this.emit({ type: "session.updated", payload: updated });
    return {
      session: updated,
      skills: Array.from(names)
        .map((name) => this.skillBase.find(name))
        .filter((skill): skill is BaseSkill => skill !== null),
    };
  }

  // Session goal: one objective the session keeps working on until it is reached

  private addSessionNote(sessionId: string, content: string): void {
    const note = this.db.addMessage({ sessionId, role: "system", content });
    this.emit({ type: "session.message", payload: note });
  }

  /** Persists the state of a goal and tells every client. */
  private putSessionGoal(goal: SessionGoal): SessionGoal {
    this.db.upsertSessionGoal(goal);
    const stored = this.db.getSessionGoal(goal.sessionId) ?? goal;
    this.emit({ type: "session.goal.updated", payload: { sessionId: goal.sessionId, goal: stored } });
    // An objective set for an improvement validated on the page of a task has the last word on
    // whether it was built, when it stops before its next round.
    if (stored.phase === "complete" || stored.phase === "blocked") {
      this.settleProposalsOfGoal(stored);
    }
    return stored;
  }

  /** Defines or replaces the objective, then starts it when the session is free. */
  public setSessionGoal(sessionId: string, input: GoalInput, options: { fresh?: boolean; deferStart?: boolean; scheduled?: boolean } = {}): SessionGoal {
    if (!this.db.getSession(sessionId)) throw new Error(`Session not found: ${sessionId}`);
    const objective = normalizeGoalObjective(input.objective);
    if (!objective) throw new Error("An objective is required");
    const existing = this.db.getSessionGoal(sessionId);
    const previous = !options.fresh && existing?.objective === objective ? existing : null;
    const now = new Date(this.now()).toISOString();
    const settings = this.db.getSettings();
    const goal: SessionGoal = {
      id: existing?.id ?? crypto.randomUUID(),
      sessionId,
      objective,
      phase: "active",
      blockedReason: null,
      roundsStarted: previous?.roundsStarted ?? 0,
      maxRounds: input.maxRounds == null
        ? (input.maxRounds === undefined ? previous?.maxRounds : undefined) ?? settings.goalMaxRounds
        : normalizeGoalMaxRounds(input.maxRounds),
      maxCostUsd: input.maxCostUsd === undefined ? previous?.maxCostUsd ?? null : normalizeGoalCap(input.maxCostUsd, 100),
      maxMinutes: input.maxMinutes === undefined ? previous?.maxMinutes ?? null : normalizeGoalCap(input.maxMinutes),
      verifyCommand: input.verifyCommand === undefined ? previous?.verifyCommand ?? null : normalizeGoalVerifyCommand(input.verifyCommand),
      startedAt: previous?.startedAt ?? now,
      requiresCostTelemetry: options.scheduled ?? previous?.requiresCostTelemetry ?? false,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.stopGoalContinuation(sessionId);
    const stored = this.putSessionGoal(goal);
    if (!previous) this.addSessionNote(sessionId, `Session objective set: ${objective}`);
    if (!options.deferStart) void this.continueGoal(sessionId);
    return this.db.getSessionGoal(sessionId) ?? stored;
  }

  private stopGoalContinuation(sessionId: string): void {
    this.goalContinuations.get(sessionId)?.abort();
    this.goalContinuations.delete(sessionId);
  }

  private blockSessionGoal(goal: SessionGoal, code: string, message: string): void {
    this.putSessionGoal({
      ...goal,
      phase: "blocked",
      blockedReason: { code, message },
      updatedAt: new Date(this.now()).toISOString(),
    });
    const next = code === "round-cap" ? " Raise the round limit to resume." : "";
    this.addSessionNote(goal.sessionId, `Session objective stopped: ${message}${next}`);
  }

  private stopFailedGoalTurn(sessionId: string, code: string, reason: string): void {
    this.turnOpenedAt.delete(sessionId);
    if (this.goalWorkStopping) return;
    const goal = this.db.getSessionGoal(sessionId);
    if (goal?.phase === "active" && (goal.verifyCommand || goal.requiresCostTelemetry)) this.blockSessionGoal(goal, code, reason);
  }

  private finishSessionGoal(goal: SessionGoal, note: string): SessionGoal {
    const done = this.putSessionGoal({
      ...goal, phase: "complete", blockedReason: null, updatedAt: new Date(this.now()).toISOString(),
    });
    this.addSessionNote(goal.sessionId, note);
    return done;
  }

  private goalSessionIsFree(session: SessionRecord | null): session is SessionRecord {
    return session !== null && session.archivedAt === null && session.closedAt === null
      && session.status !== "archived" && session.status !== "running" && session.status !== "waiting_approval"
      && !this.activeTurns.has(session.id);
  }

  private goalCapsAllow(goal: SessionGoal, session: SessionRecord, startedAt: string): boolean {
    const settings = this.db.getSettings();
    const costCap = goal.maxCostUsd ?? settings.goalMaxCostUsd;
    const spent = this.db.costUsdSince(session.id, startedAt);
    if (spent >= costCap) {
      this.blockSessionGoal(goal, "cost-cap", `Cost cap reached ($${spent.toFixed(2)} / $${costCap.toFixed(2)}).`);
      return false;
    }
    const minuteCap = goal.maxMinutes ?? settings.goalMaxMinutes;
    if (this.now() - Date.parse(startedAt) >= minuteCap * 60_000) {
      this.blockSessionGoal(goal, "time-cap", `Time cap reached (${minuteCap} minutes).`);
      return false;
    }
    const monthSpend = this.currentMonthSpendUsd();
    if (isMonthlyBudgetReached(monthSpend, settings.monthlyBudgetUsd)) {
      this.blockSessionGoal(goal, "budget-limit", `Monthly spending limit reached ($${monthSpend.toFixed(2)} / $${settings.monthlyBudgetUsd!.toFixed(2)}).`);
      return false;
    }
    const checkIn = settings.taskCheckInUsd;
    if (checkIn != null && checkIn > 0 && session.costUsd != null && session.costUsd >= checkIn && goal.roundsStarted > 0) {
      this.blockSessionGoal(goal, "budget-check-in", `Task check-in reached ($${session.costUsd.toFixed(2)} >= $${checkIn.toFixed(2)}).`);
      return false;
    }
    return true;
  }

  /** Opens a round after checking caps and, when configured, running the verifier. */
  private async continueGoal(sessionId: string, costUnknown = false): Promise<void> {
    if (this.goalWorkStopping) return;
    const stored = this.db.getSessionGoal(sessionId);
    const session = this.db.getSession(sessionId);
    if (!stored || stored.phase !== "active" || !this.goalSessionIsFree(session) || this.goalContinuations.has(sessionId)) return;
    const startedAt = stored.startedAt ?? new Date(this.now()).toISOString();
    const goal = stored.startedAt ? stored : this.putSessionGoal({ ...stored, startedAt });
    if (!this.goalCapsAllow(goal, session, startedAt)) return;

    let verifier: Awaited<ReturnType<typeof runGoalVerifier>> | undefined;
    if (goal.verifyCommand) {
      const controller = new AbortController();
      this.goalContinuations.set(sessionId, controller);
      try {
        verifier = await runGoalVerifier(goal.verifyCommand, session.cwd, {
          run: this.verifyRunner,
          signal: controller.signal,
        });
        if (controller.signal.aborted || !this.goalSessionIsFree(this.db.getSession(sessionId))) return;
      } finally {
        if (this.goalContinuations.get(sessionId) === controller) this.goalContinuations.delete(sessionId);
      }
      if (verifier.code === 0 && !verifier.timedOut && !verifier.error) {
        this.finishSessionGoal(goal, `Session objective met: the verifier exited 0 after ${goal.roundsStarted} rounds.`);
        return;
      }
      if (verifier.timedOut || verifier.error || verifier.code === null) {
        this.blockSessionGoal(goal, "verifier-error", verifier.timedOut ? "The objective verifier timed out." : verifier.error ?? "The objective verifier did not exit normally.");
        return;
      }
      if (!this.goalCapsAllow(goal, session, startedAt)) return;
    }
    if (goal.roundsStarted >= goal.maxRounds) {
      this.blockSessionGoal(goal, "round-cap", goalRoundCapMessage(goal));
      return;
    }
    // A scheduled goal must check in before spending again when its last turn had no price.
    if (costUnknown && goal.requiresCostTelemetry) {
      this.blockSessionGoal(goal, "cost-unavailable", "The scheduled objective paused because the last turn did not report its cost.");
      return;
    }
    const round = goal.roundsStarted + 1;
    const advanced = this.putSessionGoal({ ...goal, roundsStarted: round, updatedAt: new Date(this.now()).toISOString() });
    try {
      void this.sendMessageToSession(sessionId, buildGoalRoundPrompt(advanced, round, verifier), { autoSkills: false, goalTurn: true })
        .turnPromise.catch(() => undefined);
    } catch (error) {
      this.blockSessionGoal(advanced, "turn-error", error instanceof Error ? error.message : String(error));
    }
  }

  private settleSessionGoal(sessionId: string, finalOutput: string, meteredCost: boolean): void {
    if (this.goalWorkStopping) return;
    const goal = this.db.getSessionGoal(sessionId);
    if (!goal || goal.phase !== "active") return;
    if (goal.verifyCommand || !isGoalReached(finalOutput)) {
      void this.continueGoal(sessionId, !meteredCost);
      return;
    }
    this.finishSessionGoal(goal, `Session objective reached after ${goal.roundsStarted} continuation round${goal.roundsStarted === 1 ? "" : "s"}.`);
  }

  public pauseSessionGoal(sessionId: string): SessionGoal | null {
    this.stopGoalContinuation(sessionId);
    const goal = this.db.getSessionGoal(sessionId);
    if (!goal || goal.phase !== "active") return goal;
    return this.putSessionGoal({ ...goal, phase: "paused", updatedAt: new Date(this.now()).toISOString() });
  }

  /** Resumes an objective and lets the owner set a new budget window. */
  public resumeSessionGoal(sessionId: string, maxRounds?: unknown, limits: { maxCostUsd?: unknown; maxMinutes?: unknown } = {}): SessionGoal | null {
    const goal = this.db.getSessionGoal(sessionId);
    if (!goal || goal.phase === "complete") return goal;
    if (this.goalContinuations.has(sessionId) && maxRounds === undefined && limits.maxCostUsd === undefined && limits.maxMinutes === undefined) {
      return goal;
    }
    const settings = this.db.getSettings();
    const roundCap = maxRounds === undefined ? goal.maxRounds : maxRounds === null ? settings.goalMaxRounds : normalizeGoalMaxRounds(maxRounds);
    if (goal.roundsStarted >= roundCap && !goal.verifyCommand) {
      throw new Error("Raise the round limit to resume an exhausted objective");
    }
    this.stopGoalContinuation(sessionId);
    const now = new Date(this.now()).toISOString();
    const newWindow = goal.blockedReason?.code === "cost-cap" || goal.blockedReason?.code === "time-cap";
    const resumed = this.putSessionGoal({
      ...goal,
      phase: "active",
      blockedReason: null,
      maxRounds: roundCap,
      maxCostUsd: limits.maxCostUsd === undefined ? goal.maxCostUsd : normalizeGoalCap(limits.maxCostUsd, 100),
      maxMinutes: limits.maxMinutes === undefined ? goal.maxMinutes : normalizeGoalCap(limits.maxMinutes),
      startedAt: newWindow ? now : goal.startedAt,
      updatedAt: now,
    });
    void this.continueGoal(sessionId);
    return this.db.getSessionGoal(sessionId) ?? resumed;
  }

  public completeSessionGoal(sessionId: string): SessionGoal | null {
    this.stopGoalContinuation(sessionId);
    const goal = this.db.getSessionGoal(sessionId);
    if (!goal || goal.phase === "complete") return goal;
    return this.finishSessionGoal(goal, "Session objective marked as reached by the user.");
  }

  public clearSessionGoal(sessionId: string): boolean {
    this.stopGoalContinuation(sessionId);
    const removed = this.db.deleteSessionGoal(sessionId);
    if (removed) this.emit({ type: "session.goal.updated", payload: { sessionId, goal: null } });
    return removed;
  }

  /** The full output of a tool call, when the session owns it. */
  public getSessionSpill(sessionId: string, spillId: string): { id: string; content: string; bytes: number; createdAt: string } | null {
    return this.db.getSpill(sessionId, spillId);
  }

  public searchSessions(query: string): SearchResult[] {
    return this.db.searchSessions(query);
  }

  /**
   * Starts one run of a scheduled task: a session of its own, or an order to the session it reuses.
   * A task without project or folder runs in the workspace of ThinnyTT.
   */
  private async deliverSchedule(schedule: ScheduleRecord): Promise<ScheduleDelivery> {
    if (this.goalWorkStopping) return { skipped: "ThinnyTT is stopping." };
    const settings = this.db.getSettings();
    const policy = evaluateOwnerPolicy({
      toolName: "create_schedule",
      args: { title: schedule.title, prompt: schedule.prompt, project: schedule.projectId },
      rules: this.db.listRules(),
      standingInstruction: settings.standingInstruction,
    });
    if (policy.decision === "deny") {
      return { skipped: policy.reason };
    }
    if (isMonthlyBudgetReached(this.currentMonthSpendUsd(), settings.monthlyBudgetUsd)) {
      return { skipped: "Monthly spending limit reached." };
    }
    if (isInQuietHours(new Date(this.now()), settings)) {
      return { skipped: "Deferred during quiet hours." };
    }
    // The workspace is created on demand; a folder of the user's must still be there.
    const own = this.schedules.folderOf(schedule);
    if (own && !existsSync(own)) return { failed: "The folder of the task no longer exists." };
    const folder = own ?? workspacePathOf(this.db.dbPath);
    mkdirSync(folder, { recursive: true });
    if (schedule.target === "reuse" && schedule.sessionId) {
      const existing = this.db.getSession(schedule.sessionId);
      if (existing) {
        if (existing.archivedAt !== null || existing.status === "archived") {
          return { skipped: "The session of the task is archived." };
        }
        if (this.activeTurns.has(existing.id) || this.goalContinuations.has(existing.id)) {
          return { skipped: "The session of the task is still working on its previous order." };
        }
        try {
          // Chosen before the session is marked: the choice may await a model.
          const ready = await this.prepareOrder(existing, schedule.prompt);
          if (this.goalWorkStopping) return { skipped: "ThinnyTT is stopping." };
          const current = this.db.getSession(existing.id);
          if (!current || current.archivedAt !== null || current.closedAt !== existing.closedAt) {
            return { skipped: "The session of the task was closed or removed." };
          }
          if (this.activeTurns.has(existing.id) || this.goalContinuations.has(existing.id)) {
            return { skipped: "The session of the task started working on another order." };
          }
          this.startScheduledOrder(existing, schedule);
          if (schedule.goal) this.setSessionGoal(existing.id, schedule.goal, { fresh: true, deferStart: true, scheduled: true });
          this.sendMessageToSession(existing.id, schedule.prompt, { taskRecap: true, routine: true, goalTurn: Boolean(schedule.goal), ...ready });
          return { sessionId: existing.id };
        } catch (error) {
          return { failed: error instanceof Error ? error.message : String(error) };
        }
      }
    }
    try {
      const { session } = await this.createSession({
        projectId: schedule.projectId ?? undefined,
        cwd: folder,
        agentType: schedule.agentType,
        title: schedule.title,
      });
      const ready = await this.prepareOrder(session, schedule.prompt);
      if (this.goalWorkStopping) return { skipped: "ThinnyTT is stopping." };
      this.startScheduledOrder(session, schedule);
      if (schedule.goal) this.setSessionGoal(session.id, schedule.goal, { fresh: true, deferStart: true, scheduled: true });
      this.sendMessageToSession(session.id, schedule.prompt, { taskRecap: true, routine: true, goalTurn: Boolean(schedule.goal), ...ready });
      return { sessionId: session.id };
    } catch (error) {
      return { failed: error instanceof Error ? error.message : String(error) };
    }
  }

  /**
   * Marks the session of a scheduled task, so each of its turns keeps away from the browser MCP servers,
   * and notes the run. When the agent got no Computer Use tools to reach the web instead, the transcript says so.
   * A wake, given with the run it was planned for, is the daemon asking the session for the page of that run.
   */
  private startScheduledOrder(session: SessionRecord, schedule: ScheduleRecord, waking: ScheduleRun | null = null): void {
    this.scheduledSessions.add(session.id);
    this.scheduledRunScheduleId.set(session.id, schedule.id);
    // The run of this order is the row that comes after the newest one the session already has;
    // a wake, on the contrary, completes the run that waits for its page.
    this.scheduledTurnLastRun.set(
      session.id,
      waking
        ? { knownRunId: null, runId: waking.id }
        : { knownRunId: this.db.latestScheduleRunOfSession(schedule.id, session.id)?.id ?? null, runId: null },
    );
    this.unchangedScheduledSessions.delete(session.id);
    this.onScheduledTurn?.(session, schedule);
    this.addSessionNote(
      session.id,
      waking
        ? "Routine woken by ThinnyTT: it asks for the page of the work the last turn left running."
        : `Scheduled task started: ${truncateSummary(schedule.title, SCHEDULE_TITLE_MAX_CHARS)}`,
    );
    if (this.adapters[session.agentType].capabilities.deniedTools && !this.computerUseFor(session.agentType)) {
      this.addSessionNote(session.id, SCHEDULED_BROWSER_NOTE);
    }
  }

  /**
   * Compares a completed scheduled run's output against the schedule's stored fingerprint.
   * When `onlyWhenChanged` is enabled and the normalized hash matches, marks the turn as
   * unchanged so external recaps stay quiet; otherwise persists the new fingerprint.
   * Answers the task of the turn, for the page that follows its runs, and whether its result
   * repeated the run before.
   */
  private recordScheduledTurnOutcome(sessionId: string, finalOutput: string | null): ScheduledTurn {
    const scheduleId = this.scheduledRunScheduleId.get(sessionId);
    if (!scheduleId) return { scheduleId: null, unchanged: false, knownRunId: null, runId: null };
    this.scheduledRunScheduleId.delete(sessionId);
    const unchanged = this.noteScheduledOutput(scheduleId, sessionId, finalOutput);
    const known = this.scheduledTurnLastRun.get(sessionId) ?? { knownRunId: null, runId: null };
    this.scheduledTurnLastRun.delete(sessionId);
    return { scheduleId, unchanged, knownRunId: known.knownRunId, runId: known.runId };
  }

  /** Keeps the fingerprint of the output of a scheduled turn. True when it repeated the one before. */
  private noteScheduledOutput(scheduleId: string, sessionId: string, finalOutput: string | null): boolean {
    if (!finalOutput || !finalOutput.trim()) return false;
    const schedule = this.db.getSchedule(scheduleId);
    if (!schedule) return false;
    const hash = computeOutputFingerprint(finalOutput);
    const repeat = schedule.lastOutputHash === hash;
    if (schedule.onlyWhenChanged && repeat) {
      this.unchangedScheduledSessions.add(sessionId);
      this.addSessionNote(
        sessionId,
        "Scheduled task output unchanged since last run; notification suppressed.",
      );
      return true;
    }
    if (!repeat) {
      const updated: ScheduleRecord = { ...schedule, lastOutputHash: hash };
      this.db.upsertSchedule(updated);
      this.emit({ type: "schedule.updated", payload: this.schedules.presented(updated) });
    }
    return repeat;
  }

  /** Returns true if the session's last completed scheduled turn matched its prior fingerprint. */
  public isScheduledOutputUnchanged(sessionId: string): boolean {
    return this.unchangedScheduledSessions.has(sessionId);
  }

  // The page of a scheduled task: how each of its runs ended, its wakes, and its proposals

  /** The language of the settings, as the page of a task and the orders sent for it read it. */
  private routineLanguage(): RoutineLang {
    return this.db.getSettings().language === "en" ? "en" : "fr";
  }

  /** The page of a scheduled task as the console reads it: the same model its file is written from. */
  public routinePage(scheduleId: string): RoutinePageModel | null {
    return this.routinePages.model(scheduleId);
  }

  /** One run of a scheduled task with its page, its recap and the words of its answer. */
  public routineRun(scheduleId: string, runId: string): RoutineRunDetail | null {
    return this.routinePages.detail(scheduleId, runId);
  }

  /** Shows the page of a scheduled task in the Finder. False when the task is gone or its page was never written. */
  public async revealRoutinePage(scheduleId: string): Promise<boolean> {
    const path = this.routinePages.indexPathOf(scheduleId);
    if (!this.db.getSchedule(scheduleId) || !existsSync(path)) return false;
    const revealed = Bun.spawn(["open", "-R", path], { stdout: "ignore", stderr: "ignore" });
    await revealed.exited;
    return true;
  }

  /** Opens the page of a scheduled task in the browser by default. False when the task is gone or its page was never written. */
  public async openRoutinePage(scheduleId: string): Promise<boolean> {
    const path = this.routinePages.indexPathOf(scheduleId);
    if (!this.db.getSchedule(scheduleId) || !existsSync(path)) return false;
    const opened = Bun.spawn(["open", path], { stdout: "ignore", stderr: "ignore" });
    await opened.exited;
    return true;
  }

  /**
   * A run of a task was recorded: its page says so from now on. A run that starts in a session
   * takes over from the one before it that still waited for its page: nothing would end that one.
   */
  private routineLaunched(schedule: ScheduleRecord, run: ScheduleRun): void {
    if (run.status === "completed" && run.sessionId) {
      // A turn that ended before the row of its run came is read now.
      const waiting = this.routineEndsWaiting.get(run.sessionId);
      if (waiting && waiting.scheduled.scheduleId === schedule.id) {
        this.endRoutineRun(run.sessionId, waiting.scheduled, waiting.end);
      }
      for (const other of this.db.listScheduleRuns(schedule.id)) {
        if (other.id === run.id || other.sessionId !== run.sessionId) continue;
        if (other.end !== "pending" && other.end !== "silent" && other.end !== "unfinished") continue;
        this.db.setScheduleRunEndState(other.id, "unfinished", "A newer run of the task took over before its page came.");
        this.db.clearRoutineWake(schedule.id, other.id);
      }
    }
    this.routinePages.write(schedule.id);
  }

  /**
   * Keeps how the turn that just ended reads for the page of a scheduled task: the run the
   * session was sent, or an order typed in the session of a task. A failure here is written and
   * never fails the turn.
   */
  private settleRoutineTurn(sessionId: string, scheduled: ScheduledTurn, end: RoutineTurnEnd): void {
    try {
      if (scheduled.scheduleId) this.endRoutineRun(sessionId, scheduled, end);
      else this.noteRoutineOrder(sessionId, end);
    } catch (error) {
      console.error("[routines] the end of a turn could not be kept:", error);
    }
  }

  /**
   * Ends the run a scheduled turn belongs to. Its page, its recap and the words of its answer are
   * kept on it, with how it ended: done, without a page, waiting for work left running, cut, or
   * failed. A run that waits is woken later, as is a first turn that wrote nothing, once; an
   * objective at work on the session has the next turn, so nothing is woken then.
   */
  private endRoutineRun(sessionId: string, scheduled: ScheduledTurn, end: RoutineTurnEnd): void {
    const scheduleId = scheduled.scheduleId;
    if (scheduleId === null) return;
    // A wake completes the run it was planned for; the order of a run completes the row that came
    // after the ones the session already had.
    const run = scheduled.runId ? this.db.getScheduleRun(scheduled.runId) : this.db.latestOpenScheduleRun(scheduleId, sessionId);
    const schedule = this.db.getSchedule(scheduleId);
    if (!schedule) return;
    // The row of a run is written after its order is sent: a turn that ends before it comes is
    // kept, and read when the row is there.
    if (!run || run.id === scheduled.knownRunId) {
      this.routineEndsWaiting.set(sessionId, { scheduled, end });
      return;
    }
    this.routineEndsWaiting.delete(sessionId);
    const reading = end.ok && end.output ? splitClosingBlocks(end.output) : null;
    const reportHtml = reading?.report ? sanitizeReportHtml(reading.report) : null;
    const recap = reading?.recap ?? null;
    // The turn that ends the order of the run is its first; a wake that follows completes it.
    const first = run.end == null;
    if (reading) this.keepRoutineProposals(schedule, run.id, reading.proposals);
    let runEnd: RoutineRunEnd;
    let pending: RoutinePending | null = null;
    if (!end.ok) runEnd = end.cancelled ? "cancelled" : "failed";
    else if ((pending = parsePendingBlock(reading?.pending ?? "")) !== null) runEnd = "pending";
    else if (reportHtml !== null || recap !== null) runEnd = "done";
    else runEnd = "silent";
    // The result repeats the page before when the two read the same, line for line.
    const previous = this.db.listScheduleRuns(scheduleId).find((other) => other.id !== run.id && other.reportHtml);
    const samePage =
      reportHtml !== null && previous !== undefined
        ? (() => {
            const changes = pageLineChanges(previous.reportHtml ?? "", reportHtml);
            return changes.added.length === 0 && changes.removed.length === 0;
          })()
        : false;
    const unchanged = scheduled.unchanged || samePage;
    const wakes = run.wakes ?? 0;
    let wait: number | null = null;
    if (!end.goalBound && this.db.getSettings().routineWakes !== false) {
      if (runEnd === "pending") wait = pending?.minutes ?? ROUTINE_LIMITS.blindWakeMinutes;
      else if (runEnd === "silent" && first && !unchanged) wait = ROUTINE_LIMITS.blindWakeMinutes;
    }
    let error = end.ok ? null : end.error;
    if (wait !== null && wakes >= ROUTINE_LIMITS.wakeMaxRounds) {
      runEnd = "unfinished";
      wait = null;
      error = "ThinnyTT asked several times for the page of this run and got none.";
    }
    const now = this.now();
    this.db.setScheduleRunEnd(run.id, {
      endedAt: new Date(now).toISOString(),
      end: runEnd,
      reportHtml,
      recap,
      answer: reading ? routineAnswer(reading.details) : null,
      pending,
      unchanged,
      error,
    });
    if (wait !== null) {
      this.db.setRoutineWake({
        run_id: run.id,
        schedule_id: scheduleId,
        session_id: sessionId,
        at: new Date(now + wait * 60_000).toISOString(),
      });
      this.addSessionNote(
        sessionId,
        runEnd === "pending"
          ? `Work left running: ThinnyTT will wake this task in ${wait} minutes and ask for its page.`
          : `No page written: ThinnyTT will ask again for the page of this run in ${wait} minutes.`,
      );
    } else {
      this.db.clearRoutineWake(scheduleId, run.id);
    }
    this.proposeFromRoutineRules(schedule);
    this.routinePages.write(scheduleId);
  }

  /**
   * An order typed in the session of a scheduled task ended, or a round of its objective: when it
   * wrote a page, the page of the task follows it. The run that still waited for its page is the
   * one it ends; otherwise it stands in the history as an entry asked by hand.
   */
  private noteRoutineOrder(sessionId: string, end: RoutineTurnEnd): void {
    if (!end.ok || !end.output) return;
    const reading = splitClosingBlocks(end.output);
    const schedule = this.scheduleOfSession(sessionId);
    if (!schedule) return;
    this.keepRoutineProposals(schedule, null, reading.proposals);
    const reportHtml = reading.report ? sanitizeReportHtml(reading.report) : null;
    const recap = reading.recap;
    if (reportHtml === null && !recap) return;
    const nowIso = new Date(this.now()).toISOString();
    const kept = {
      endedAt: nowIso,
      end: "done" as const,
      reportHtml,
      recap,
      answer: routineAnswer(reading.details),
      pending: null,
      unchanged: false,
    };
    const last = this.db.latestScheduleRunOfSession(schedule.id, sessionId);
    const waited = last !== null && last.end != null && last.end !== "done" && !last.reportHtml;
    const round = this.db.getSessionGoal(sessionId)?.phase === "active";
    if (last && (waited || round)) {
      this.db.setScheduleRunEnd(last.id, kept);
      if (waited) this.db.clearRoutineWake(schedule.id, last.id);
    } else {
      // The entry comes after every run of the task, so the history reads it first.
      const latest = this.db.listScheduleRuns(schedule.id)[0];
      const at = Math.max(this.now(), latest ? Date.parse(latest.createdAt) + 1 : 0);
      const atIso = new Date(at).toISOString();
      this.db.addScheduleRun({
        id: crypto.randomUUID(),
        scheduleId: schedule.id,
        scheduledFor: atIso,
        sessionId,
        status: "completed",
        reason: "manual",
        error: null,
        createdAt: atIso,
      });
      const added = this.db.latestOpenScheduleRun(schedule.id, sessionId);
      if (added) this.db.setScheduleRunEnd(added.id, { ...kept, endedAt: atIso });
    }
    this.routinePages.write(schedule.id);
  }

  /** The task a session belongs to: the one that reuses it, else the one of one of its runs. Null for any other session. */
  private scheduleOfSession(sessionId: string): ScheduleRecord | null {
    const schedules = this.db.listSchedules();
    const reused = schedules.find((schedule) => schedule.target === "reuse" && schedule.sessionId === sessionId);
    if (reused) return reused;
    return (
      schedules.find((schedule) => this.db.listScheduleRuns(schedule.id).some((run) => run.sessionId === sessionId)) ?? null
    );
  }

  /** Keeps the proposals an agent wrote for its task, each once: one it already proposed is not asked again. */
  private keepRoutineProposals(schedule: ScheduleRecord, runId: string | null, block: string | null): void {
    const drafts = parseRoutineProposals(block ?? "");
    if (drafts.length === 0) return;
    const known = new Set(this.db.listScheduleProposals(schedule.id).map((proposal) => foldRoutineTitle(proposal.title)));
    const nowIso = new Date(this.now()).toISOString();
    for (const draft of drafts) {
      const key = foldRoutineTitle(draft.title);
      if (!key || known.has(key)) continue;
      known.add(key);
      this.db.addScheduleProposal({ ...draft, scheduleId: schedule.id, runId, source: "agent", createdAt: nowIso });
    }
  }

  /** Adds what the daemon itself read from the runs of a task: each of its rules speaks once. */
  private proposeFromRoutineRules(schedule: ScheduleRecord): void {
    const drafts = routineRuleProposals(
      schedule,
      this.db.listScheduleRuns(schedule.id),
      this.db.listScheduleProposals(schedule.id),
      this.routineLanguage(),
      (run) => {
        // A failure that came from outside the task is nothing to fix in its folder.
        const kind = run.sessionId ? this.db.getSession(run.sessionId)?.diagnosis?.kind : undefined;
        return kind !== undefined && isOutsideFailure(kind);
      },
    );
    if (drafts.length === 0) return;
    const nowIso = new Date(this.now()).toISOString();
    for (const draft of drafts) {
      this.db.addScheduleProposal({ ...draft, scheduleId: schedule.id, runId: null, source: "daemon", createdAt: nowIso });
    }
  }

  /**
   * Wakes the tasks whose wait is over: the session of the run is asked for its page. Called by
   * the heartbeat. A wake whose session is at work is asked again later; one whose run, task or
   * session is gone is forgotten. Returns how many wakes were sent.
   */
  public async settleRoutineWakes(): Promise<number> {
    const now = this.now();
    let started = 0;
    for (const wake of this.db.listRoutineWakes()) {
      if (now < Date.parse(wake.at)) continue;
      const schedule = this.db.getSchedule(wake.schedule_id);
      const run = this.db.getScheduleRun(wake.run_id);
      const session = this.db.getSession(wake.session_id);
      const waiting =
        run !== null &&
        (run.end == null || run.end === "pending" || run.end === "silent" || run.end === "unfinished");
      if (!schedule || !session || !waiting || run === null) {
        this.db.clearRoutineWake(wake.schedule_id, wake.run_id);
        continue;
      }
      if (session.status === "archived" || session.archivedAt !== null) {
        this.giveUpRoutineRun(schedule, run, "The session of the run was archived.");
        continue;
      }
      const folder = this.schedules.folderOf(schedule);
      if (folder !== null && !existsSync(folder)) {
        this.giveUpRoutineRun(schedule, run, "The folder of the task no longer exists.");
        continue;
      }
      if (this.goalWorkStopping) return started;
      const later = () => this.db.setRoutineWake({ ...wake, at: new Date(this.now() + WAKE_RETRY_MS).toISOString() });
      if (this.activeTurns.has(session.id) || this.goalContinuations.has(session.id)) {
        later();
        continue;
      }
      const settings = this.db.getSettings();
      if (isMonthlyBudgetReached(this.currentMonthSpendUsd(), settings.monthlyBudgetUsd)) {
        this.giveUpRoutineRun(schedule, run, "Monthly spending limit reached.");
        continue;
      }
      if (isInQuietHours(new Date(now), settings)) {
        this.db.setRoutineWake({
          ...wake,
          at: new Date(now + ROUTINE_LIMITS.blindWakeMinutes * 60_000).toISOString(),
        });
        continue;
      }
      if (!(await this.awake.mayStart(now)).ok) return started;
      const minutes = Math.max(1, Math.round((now - Date.parse(run.endedAt ?? run.createdAt)) / 60_000));
      const order = buildWakeOrder({ minutes, note: run.pending?.note ?? null }, this.routineLanguage());
      try {
        // A wake is the housekeeping of the daemon, not a line of work: no specialist is written or
        // invoked for it, and no skill is chosen again. The session keeps the specialist it has and
        // the skills pinned on it; the briefing of the order of the task sits in its transcript already.
        const skills = await this.skillsForOrder(session.pinnedSkills ?? [], order, false, [], this.scopeOf(session));
        if (this.goalWorkStopping) return started;
        if (this.activeTurns.has(session.id) || this.goalContinuations.has(session.id)) {
          later();
          continue;
        }
        this.db.clearRoutineWake(wake.schedule_id, wake.run_id);
        this.db.addScheduleRunWake(run.id);
        this.startScheduledOrder(session, schedule, run);
        this.sendMessageToSession(session.id, order, { taskRecap: true, routine: true, skills });
        started += 1;
      } catch (error) {
        this.giveUpRoutineRun(schedule, run, error instanceof Error ? error.message : String(error));
      }
    }
    return started;
  }

  /** Ends a run that waited for its page and will not be asked for it again on its own. The person may still ask. */
  private giveUpRoutineRun(schedule: ScheduleRecord, run: ScheduleRun, error: string): void {
    this.db.setScheduleRunEndState(run.id, "unfinished", error);
    this.db.clearRoutineWake(schedule.id, run.id);
    this.routinePages.write(schedule.id);
  }

  /**
   * Asks the page of a run that ended without one: the session of the run is woken now. A run
   * that wrote its page, or whose session is at work, refuses.
   */
  public askRoutinePage(scheduleId: string, runId: string): { ok: true } | { ok: false; error: string; code: RoutineRefusal } {
    const schedule = this.db.getSchedule(scheduleId);
    const run = this.db.getScheduleRun(runId);
    if (!schedule || !run || run.scheduleId !== scheduleId) return routineRefusal("run_unknown");
    if (run.status !== "completed" || !run.sessionId) return routineRefusal("run_not_delivered");
    if (run.reportHtml || run.end === "done") return routineRefusal("page_written");
    const session = this.db.getSession(run.sessionId);
    if (!session || session.status === "archived" || session.archivedAt !== null) {
      return routineRefusal("session_archived");
    }
    if (this.activeTurns.has(session.id) || this.goalContinuations.has(session.id)) {
      return routineRefusal("session_busy");
    }
    const folder = this.schedules.folderOf(schedule);
    if (folder !== null && !existsSync(folder)) return routineRefusal("folder_gone");
    this.db.setRoutineWake({
      run_id: run.id,
      schedule_id: scheduleId,
      session_id: session.id,
      at: new Date(this.now()).toISOString(),
    });
    this.routinePages.write(scheduleId);
    // The wake is due now: it is not left for the next heartbeat.
    void this.settleRoutineWakes().catch((error) => {
      console.error("[routines] the page asked for a run could not be requested:", error);
    });
    return { ok: true };
  }

  /**
   * Decides a proposal made for a scheduled task, from its page. Refused, it is kept as refused.
   * Validated, the change it asks for the task is applied, and when it asks for an improvement to
   * be built, a session of its own builds it in the folder of the task, with the tests it needs;
   * a command of verification becomes its objective. Nothing is sent before the person decides.
   * One whose build failed is decided again the same way: launched again, or given up.
   */
  public async decideRoutineProposal(
    id: string,
    decision: "accept" | "refuse",
  ): Promise<{ ok: true; proposal: RoutineProposal } | { ok: false; error: string; code?: RoutineRefusal }> {
    const proposal = this.db.getScheduleProposal(id);
    if (!proposal) return routineRefusal("proposal_unknown");
    if (proposal.state !== "proposed" && proposal.state !== "failed") return routineRefusal("proposal_decided");
    const schedule = this.db.getSchedule(proposal.scheduleId);
    if (!schedule) return routineRefusal("task_gone");
    const nowIso = new Date(this.now()).toISOString();
    const read = () => this.db.getScheduleProposal(id) ?? proposal;
    if (decision === "refuse") {
      this.db.updateScheduleProposal(id, { state: "refused", decidedAt: nowIso });
      this.routinePages.write(schedule.id);
      return { ok: true, proposal: read() };
    }
    const build = proposal.order.trim().length > 0;
    // Two agents in the folder of one task would work against each other: its improvements are
    // built one at a time. One being launched counts, and so does one whose session is at work.
    if (build && (this.buildLaunching.has(schedule.id) || this.buildAtWork(schedule.id))) {
      return routineRefusal("build_busy");
    }
    // Said at once, so a second click does not build the same improvement twice.
    this.db.updateScheduleProposal(id, { state: "accepted", decidedAt: nowIso });
    if (!build) {
      // A change to the task alone: it is applied, nothing is built.
      try {
        if (proposal.patch) this.schedules.update(schedule.id, patchOfRoutine(proposal.patch));
      } catch (error) {
        this.db.reopenScheduleProposal(id);
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
      this.db.updateScheduleProposal(id, { state: "done" });
      this.routinePages.write(schedule.id);
      return { ok: true, proposal: read() };
    }
    const folder = this.schedules.folderOf(schedule) ?? workspacePathOf(this.db.dbPath);
    if (this.schedules.folderOf(schedule) !== null && !existsSync(folder)) {
      this.db.reopenScheduleProposal(id);
      return routineRefusal("folder_gone");
    }
    this.buildLaunching.add(schedule.id);
    try {
      mkdirSync(folder, { recursive: true });
      const { session } = await this.createSession({
        projectId: schedule.projectId ?? undefined,
        cwd: folder,
        agentType: schedule.agentType,
        title: truncateSummary(`${schedule.title} : ${proposal.title}`, 120),
      });
      const order = routineProposalOrder(proposal, this.routineLanguage());
      // Chosen before the order is sent: the choice may await a model.
      const ready = await this.prepareOrder(session, order);
      if (proposal.verifyCommand) {
        this.setSessionGoal(
          session.id,
          { objective: proposal.title, verifyCommand: proposal.verifyCommand },
          { fresh: true, deferStart: true },
        );
      }
      if (proposal.patch) this.schedules.update(schedule.id, patchOfRoutine(proposal.patch));
      this.db.updateScheduleProposal(id, { state: "accepted", sessionId: session.id });
      this.sendMessageToSession(session.id, order, {
        taskRecap: true,
        goalTurn: Boolean(proposal.verifyCommand),
        ...ready,
      });
    } catch (error) {
      this.db.reopenScheduleProposal(id);
      this.routinePages.write(schedule.id);
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      this.buildLaunching.delete(schedule.id);
    }
    this.routinePages.write(schedule.id);
    return { ok: true, proposal: read() };
  }

  /** Whether a session is building an improvement of the task right now. */
  private buildAtWork(scheduleId: string): boolean {
    return this.db.listScheduleProposals(scheduleId).some((proposal) => {
      if (proposal.state !== "accepted" || proposal.sessionId === null) return false;
      const session = this.db.getSession(proposal.sessionId);
      if (session === null) return false;
      return session.status === "running" || session.status === "waiting_approval" || this.activeTurns.has(session.id);
    });
  }

  /**
   * The turn that ends says whether an improvement validated on the page of a task was built.
   * One that stopped from outside the work, or that the owner cut, sends its proposal back to waiting.
   */
  private settleProposalTurn(sessionId: string, end: RoutineTurnEnd): void {
    const goal = this.db.getSessionGoal(sessionId);
    // An objective at work on the session says later whether the improvement was built.
    if (goal && goal.phase !== "complete") return;
    this.markProposalsBuilt(sessionId, end.ok, end.cancelled || buildStoppedFromOutside(end.error));
  }

  /** The objective of a session stops, reached or blocked: it says whether the improvement was built. */
  private settleProposalsOfGoal(goal: SessionGoal): void {
    // Only the error of its turn says that a build stopped from outside: a cap or a verifier says it failed.
    const reason = goal.blockedReason;
    const stopped = reason !== null && reason.code === "turn-error" && buildStoppedFromOutside(reason.message);
    this.markProposalsBuilt(goal.sessionId, goal.phase === "complete", stopped);
  }

  private markProposalsBuilt(sessionId: string, built: boolean, stoppedFromOutside: boolean): void {
    for (const proposal of this.db.scheduleProposalsOfSession(sessionId)) {
      if (proposal.state !== "accepted" || proposal.sessionId !== sessionId) continue;
      // A build stopped from outside was not tried: the proposal waits again for a decision, and keeps
      // the session that stopped, so the page says why it came back.
      if (built) this.db.updateScheduleProposal(proposal.id, { state: "done" });
      else if (stoppedFromOutside) this.db.rewaitScheduleProposal(proposal.id);
      else this.db.updateScheduleProposal(proposal.id, { state: "failed" });
      this.routinePages.write(proposal.scheduleId);
    }
  }

  /**
   * The runs delivered before ThinnyTT kept how they ended are read once, in the transcript of
   * their session: the last answer of their order, before another order came. One whose session
   * is still at work waits. A run then read as ended without its page is not woken on its own:
   * what it asked is long over. The page of every task is written from what was read.
   */
  private backfillRoutineEnds(): void {
    for (const run of this.db.scheduleRunsWithoutEnd()) {
      if (!run.sessionId) continue;
      const session = this.db.getSession(run.sessionId);
      if (!session || session.status === "running" || session.status === "waiting_approval") continue;
      const window = this.db.legacyRunWindow(run.sessionId, run.createdAt);
      const answer = this.db.answerSince(run.sessionId, window.from, window.before);
      const reading = answer ? splitClosingBlocks(answer.content) : null;
      const reportHtml = reading?.report ? sanitizeReportHtml(reading.report) : null;
      const recap = reading?.recap ?? null;
      const schedule = this.db.getSchedule(run.scheduleId);
      if (schedule && reading) this.keepRoutineProposals(schedule, run.id, reading.proposals);
      this.db.setScheduleRunEnd(run.id, {
        endedAt: answer?.createdAt ?? run.createdAt,
        end: reportHtml !== null || recap !== null ? "done" : "silent",
        reportHtml,
        recap,
        answer: reading ? routineAnswer(reading.details) : null,
        pending: null,
        unchanged: false,
        // Its wakes are spent: the person may still ask for its page.
        wakes: ROUTINE_LIMITS.wakeMaxRounds,
      });
    }
    for (const schedule of this.db.listSchedules()) {
      this.proposeFromRoutineRules(schedule);
      this.routinePages.write(schedule.id);
    }
  }

  /** Runs a slash command typed in the composer. Null when the text is not one of them. */
  public saveCommandFromAgent(input: { name: string; description?: string; template: string }):
    { ok: true; command: CommandRecord } | { ok: false; error: string } {
    try {
      const { name, description, template } = input;
      const command = commandDraft(this.db, { name, description, template }, "agent", undefined, this.unattendedAgents());
      return { ok: true, command: this.db.automations.saveCommand(command) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "Invalid command" };
    }
  }

  public importCommand(path: string) {
    const listed = this.listedHarnessFile(path);
    if (!listed || listed.item.kind !== "command") return null;
    const tool = listed.item.tools.find(tool => tool === "claude" || tool === "zcode");
    if (!tool) return null;
    const raw = this.readListedHarnessFile(listed.path);
    if (raw === null) throw new Error("Cannot read the command file");
    const { fields, body } = readFrontMatter(raw);
    const command = commandDraft(this.db, {
      name: typeof fields.name === "string" ? fields.name : basename(listed.path, ".md"),
      description: fields.description,
      projectId: listed.projectId,
      template: body.replace(/\$ARGUMENTS/g, "{args}"),
    }, tool + ": " + listed.path, undefined, this.unattendedAgents());
    return this.db.automations.saveCommand(command);
  }

  private async deliverHookOrder(
    action: Extract<HookAction, { kind: "order" }>, context: HookContext, title: string, active: () => boolean,
  ) {
    const projectId = action.projectId ?? context.projectId;
    const project = projectId ? this.db.getProject(projectId) : null;
    if (projectId && !project) throw new Error("Project missing");
    const pinned = action.specialistId ? this.db.getSpecialist(action.specialistId) : null;
    if (action.specialistId && !pinned) throw new Error("Specialist missing");
    const session = action.target === "same" ? context.session : (await this.createSession({
      projectId: project?.id, cwd: project?.path ?? workspacePathOf(this.db.dbPath),
      agentType: action.agentType ?? this.db.getSettings().defaultAgent, title,
    })).session;
    if (!session || session.origin !== "managed" || this.activeTurns.has(session.id)) {
      throw new Error("No idle managed session");
    }
    const ready = await this.prepareOrder(session, action.order);
    if (!active()) throw new Error("Hook disabled");
    this.sendMessageToSession(session.id, action.order, {
      ...ready, ...(pinned && { specialist: pinned }), hookDepth: (context.session?.hookDepth ?? 0) + 1,
    });
    return session.id;
  }

  public async runSessionCommand(
    sessionId: string,
    text: string,
    skipSkills?: readonly string[],
  ): Promise<{ ok: boolean; name: string; text: string } | null> {
    const parsed = parseCommand(text);
    if (!parsed) return null;
    if (!SESSION_COMMANDS.some(command => command.name === parsed.name)) {
      const custom = this.db.automations.namedCommand(parsed.name);
      if (!custom?.enabled) return null;
      const session = this.db.getSession(sessionId);
      if (!session) throw new Error("Session not found");
      if (custom.projectId && custom.projectId !== session.projectId) throw new Error("Command belongs to another project");
      const expanded = resolveCommand(custom.template, parsed.rawInput);
      if (!expanded.trim()) throw new Error("Command needs arguments");
      const pinned = custom.specialistId ? this.db.getSpecialist(custom.specialistId) : null;
      if (custom.specialistId && !pinned) throw new Error("Specialist not found");
      const ready = await this.prepareOrder(session, expanded, { skipSkills });
      this.sendMessageToSession(session.id, expanded, { ...ready, ...(pinned && { specialist: pinned }) });
      this.addSessionNote(sessionId, `Command /${custom.name} expanded.`);
      return { ok: true, name: custom.name, text: `Command /${custom.name} sent.` };
    }
    if (!this.db.getSession(sessionId)) throw new Error(`Session not found: ${sessionId}`);
    let ok = true;
    let reply = "";
    try {
      switch (parsed.name) {
        case "goal": {
          if (normalizeGoalObjective(parsed.rawInput)) {
            const goal = this.setSessionGoal(sessionId, { objective: parsed.rawInput });
            reply = `Session objective set: ${goal.objective}`;
          } else {
            const current = this.db.getSessionGoal(sessionId);
            reply = current
              ? `Session objective (${current.phase}, ${current.roundsStarted}/${current.maxRounds} rounds): ${current.objective}`
              : "No objective. Usage: /goal <objective> or /loop <objective>";
          }
          break;
        }
        case "skill": {
          const rest = parsed.rawInput.trim();
          const turnedOff = rest.match(/^off\s+(\S+)$/);
          if (!rest) {
            const pinned = this.db.getSession(sessionId)?.pinnedSkills ?? [];
            reply = pinned.length > 0
              ? `Pinned skills: ${pinned.join(", ")}.`
              : "No pinned skill. Usage: /skill <name>, /skill off <name>";
          } else if (turnedOff) {
            this.pinSessionSkills(sessionId, { unpin: [turnedOff[1]!] });
            reply = `Skill unpinned: ${turnedOff[1]}.`;
          } else {
            const wanted = rest.split(/\s+/)[0]!;
            this.pinSessionSkills(sessionId, { pin: [wanted] });
            reply = `Skill pinned: ${this.skillBase.resolve(wanted)?.name ?? wanted}. Every order of this session is briefed with it.`;
          }
          break;
        }
        case "pause": {
          const goal = this.pauseSessionGoal(sessionId);
          reply = goal ? `Objective ${goal.phase}.` : "No objective.";
          break;
        }
        case "resume": {
          const goal = this.resumeSessionGoal(sessionId);
          reply = goal ? "Objective resumed." : "No objective.";
          break;
        }
        case "stop":
          await this.cancelSession(sessionId);
          reply = "Turn stopped.";
          break;
        case "retry": {
          const result = this.retrySession(sessionId, parsed.rawInput || undefined);
          reply = result?.turnPromise ? "Retry started." : "The session is not in error.";
          break;
        }
        case "close":
          await this.closeSession(sessionId);
          reply = "Session closed.";
          break;
        case "archive":
          await this.archiveSession(sessionId);
          reply = "Session archived.";
          break;
        default:
          reply = SESSION_COMMANDS.map((command) => `${command.usage}: ${command.description}`).join("\n");
      }
    } catch (err) {
      ok = false;
      reply = err instanceof Error ? err.message : String(err);
    }
    if (ok) {
      this.addSessionNote(sessionId, `Command /${parsed.name} run.`);
    }
    return { ok, name: parsed.name, text: reply };
  }

  // Session detail

  public async getSessionDetail(sessionId: string): Promise<SessionDetail | null> {
    const session = this.db.getSession(sessionId);
    if (!session) return null;

    let messages = this.db.listMessages(sessionId);
    // The transcript of a session lives in the log of its agent while the agent runs it by itself:
    // it is read there at each reading of its page, so that the page says what the agent writes.
    // A session ThinnyTT wrote in, or drives a turn of, keeps the transcript ThinnyTT wrote.
    const adapter = session.nativeSessionId ? this.adapters[session.agentType] : undefined;
    const leftToItsAgent = session.origin === "discovered" && !this.activeTurns.has(sessionId);
    const readsTheAgent =
      messages.length === 0 || (leftToItsAgent && holdsOnlyImportedMessages(messages));
    if (adapter && session.nativeSessionId && readsTheAgent && typeof adapter.loadDiscoveredMessages === "function") {
      try {
        const loaded = await adapter.loadDiscoveredMessages(session.nativeSessionId, session.cwd);
        if (loaded.length > 0) {
          messages =
            messages.length === 0
              ? this.db.seedMessagesIfEmpty(sessionId, loaded)
              : this.db.refreshImportedMessages(sessionId, loaded);
        }
      } catch {
        // Ignore discovery read errors
      }
    }

    const [gitDiff, gitStatus] = await Promise.all([
      getGitDiff(session.cwd),
      getGitStatus(session.cwd),
    ]);

    // The call that launched a subagent names it by its native id in the store of the agent: one
    // lookup by distinct native id, never one by message, keeps the reading of a page cheap. An
    // id the base does not know answers null.
    const childIds = new Map<string, string | null>();
    const withChildSessionId = messages.map((message) => {
      const childNativeId = message.childNativeId;
      if (!childNativeId) return message;
      if (!childIds.has(childNativeId)) {
        childIds.set(childNativeId, this.db.getSessionByNativeId(session.agentType, childNativeId)?.id ?? null);
      }
      return { ...message, childSessionId: childIds.get(childNativeId) ?? null };
    });

    return {
      session,
      messages: withChildSessionId,
      subagents: this.db.listSessionChildren(sessionId),
      parent: isSubagent(session) ? this.db.getSessionParent(sessionId) : null,
      gitDiff,
      gitStatus,
      archiveSnapshot: this.db.getArchiveSnapshot(sessionId),
      goal: this.db.getSessionGoal(sessionId),
      usage: summarizeUsage(this.db.listTurnUsage(sessionId)),
    };
  }

  // Settings

  public updateSettings(patch: Partial<ThinnySettings>): ThinnySettings {
    const updated = this.db.updateSettings(patch);
    this.emit({ type: "settings.updated", payload: updated });
    return updated;
  }

  // Shutdown

  public async shutdown(): Promise<void> {
    this.goalWorkStopping = true;
    for (const sessionId of this.goalContinuations.keys()) this.stopGoalContinuation(sessionId);
    this.schedules.stop();
    await this.hooks.stop();
    this.projectMemory.stop();
    this.sessionTitles.stop();
    if (this.awakeTimer) {
      clearInterval(this.awakeTimer);
      this.awakeTimer = null;
    }
    if (this.discoverTimer) {
      clearInterval(this.discoverTimer);
      this.discoverTimer = null;
    }
    this.computerUseMcp = null;
    for (const timer of this.progressTimers.values()) {
      clearTimeout(timer);
    }
    this.progressTimers.clear();
    this.lastProgressEmitAt.clear();
    for (const timer of this.turnTimers.values()) {
      clearTimeout(timer);
    }
    this.turnTimers.clear();
    // A step of Computer Use still shown on the Slime goes with the daemon: its timer would read
    // the base once it is closed.
    if (this.computerUseClearTimer) {
      clearTimeout(this.computerUseClearTimer);
      this.computerUseClearTimer = null;
    }

    const cancellations = Array.from(this.activeTurns.values()).map((handle) =>
      handle.cancel().catch(() => undefined),
    );
    this.activeTurns.clear();
    await Promise.all(cancellations);

    for (const [id, resolver] of this.pendingApprovalResolvers.entries()) {
      resolver("deny");
      this.pendingApprovalResolvers.delete(id);
    }

    // The glance waits on a timer of two seconds: a daemon that stops now writes what changed,
    // so the widget keeps the last state of the session until the daemon comes back.
    this.widgetGlance?.flush();

    this.db.close();
  }
}
