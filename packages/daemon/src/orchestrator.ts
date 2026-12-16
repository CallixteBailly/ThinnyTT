import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import {
  buildSlimeState,
  type AgentAvailability,
  type AgentType,
  type ApprovalRequest,
  type BaseSkill,
  type ComputerUseStepEvent,
  type DaemonSnapshot,
  type ProjectInspection,
  type ProjectInspectionSession,
  type ProjectRecord,
  type ProjectReportResult,
  type ProjectSkillScope,
  type ScheduleRecord,
  type ServerEvent,
  type SessionGoal,
  type SessionMessage,
  type SessionRecord,
  type SearchResult,
  type SessionUsageSummary,
  type SlimeStatePayload,
  type SpecialistAgent,
  type StreamChannel,
  type ThinnySettings,
} from "@thinnytt/shared";
import { AcpAgentAdapter } from "./adapters/acp-client";
import { ClaudeAdapter } from "./adapters/claude";
import { HermesAdapter } from "./adapters/hermes";
import {
  compactionNote,
  truncateSummary,
  type AgentAdapter,
  type DiscoveredSession,
  type McpServerSpec,
  type TurnHandle,
  type TurnMessageEvent,
  type TurnResult,
  withTurnActivity,
} from "./adapters/types";
import { ZCodeAdapter } from "./adapters/zcode";
import { buildComputerUseBrief, COMPUTER_USE_NOTE } from "./computer-use-brief";
import { ComputerUseService } from "./computer-use";
import { parseCommand, SESSION_COMMANDS } from "./commands";
import { getDefaultDbPath, holdsOnlyImportedMessages, ThinnyDatabase, type SessionListFilters, type UpsertDiscoveredSessionInput } from "./db";
import {
  buildGoalRoundPrompt,
  goalRoundCapMessage,
  isGoalReached,
  normalizeGoalMaxRounds,
  normalizeGoalObjective,
  summarizeUsage,
} from "./harness";
import {
  createGitWorktree,
  getGitBranch,
  getGitDiff,
  getGitRepoRoot,
  getGitStatus,
  readGitJournal,
  type GitStatusInfo,
} from "./git";
import { ScheduleRunner, type ScheduleDelivery, type ScheduleInput } from "./schedule";
import { SCHEDULE_DENIED_TOOLS, SCHEDULED_BROWSER_NOTE } from "./schedule-policy";
import { chosenSkills } from "./skill-choice";
import { SKILL_NOTE_PREFIX, SkillBase, buildSkillsBrief, type SkillCandidate } from "./skill-base";
import {
  buildSpecialistBrief,
  mergeSpecialistSkills,
  modelForSpecialist,
  type SpecialistDesign,
} from "./specialist-design";
import { SpecialistRegistry } from "./specialists";
import { MEMORY_NOTES_MAX_FACTS } from "./assistant-memory";
import { ProjectMemory } from "./project-memory";
import { buildProjectMemoryBrief, scopeIsOpen, skillInScope } from "./project-scope";
import { readProjectJournal } from "./project-journal";
import { projectReportPath, readProjectReportStatus, skillsOfProject, writeProjectReport } from "./project-report";
import { listSkills } from "./skills";
import { closesWithReport, withClosingNote } from "./task-recap";
import { isInQuietHours, isMonthlyBudgetReached, monthRange } from "./usage-report";
import { computeOutputFingerprint, evaluateOwnerPolicy } from "./policy-guard";

const PROGRESS_THROTTLE_MS = 500;
/** How many sessions per agent each discovery asks about by id, the most recent first. */
const DISCOVERY_REREAD_MAX = 200;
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

export interface OrchestratorOptions {
  db: ThinnyDatabase;
  adapters?: Partial<Record<AgentType, AgentAdapter>>;
  autoDiscoverOnInit?: boolean;
  /**
   * How often the sessions of the other agents are read again while the daemon runs, in
   * milliseconds. Off (0) unless the daemon turns it on.
   */
  discoverIntervalMs?: number;
  computerUse?: ComputerUseService;
  /** Clock used by the schedules, in milliseconds since the epoch. Defaults to the system clock. */
  now?: () => number;
  /** Starts the periodic check of the schedules with `init`. Off by default: the daemon turns it on. */
  scheduler?: boolean;
  /** Folder holding the skill bases. Empty by default (no base): the daemon passes the bundled one. */
  skillBaseDir?: string;
  /** The skill bases themselves, for a test that fixes the PATH their tools are looked up in. */
  skillBase?: SkillBase;
  /** For a test: the silence that ends a turn, in milliseconds, in place of the setting in minutes. */
  turnIdleTimeoutMs?: number;
}

export interface CreateSessionInput {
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
  gitDiff: string;
  gitStatus: GitStatusInfo;
  archiveSnapshot: { snapshotJson: string; archivedAt: string } | null;
  goal: SessionGoal | null;
  usage: SessionUsageSummary;
}

export class ThinnyOrchestrator {
  public readonly db: ThinnyDatabase;
  public readonly computerUse: ComputerUseService;
  /** Creates, changes and runs the scheduled tasks. */
  public readonly schedules: ScheduleRunner;
  /** The skills bundled with ThinnyTT, briefed to the agent with the orders they answer. */
  public readonly skillBase: SkillBase;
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
  /** The memory of the projects: reads the turns that end and keeps, per project, what stays true. */
  public readonly projectMemory: ProjectMemory;
  /** Called when a scheduled task starts a turn in a session, so a channel can send its recap once it finishes. */
  public onScheduledTurn: ((session: SessionRecord, schedule: ScheduleRecord) => void) | null = null;
  private readonly adapters: Record<AgentType, AgentAdapter>;
  private readonly listeners = new Set<(event: ServerEvent) => void>();
  private readonly activeTurns = new Map<string, TurnHandle>();
  private readonly pendingApprovalResolvers = new Map<string, (decision: "allow" | "deny") => void>();
  private readonly progressTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly turnTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly lastProgressEmitAt = new Map<string, number>();
  private readonly autoDiscoverOnInit: boolean;
  private readonly schedulerEnabled: boolean;
  private readonly now: () => number;
  private readonly turnIdleTimeoutMs: number | null;
  private readonly discoverIntervalMs: number;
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
  /** Sessions that belong to a scheduled task: every turn there reaches the web through Computer Use only. */
  private readonly scheduledSessions = new Set<string>();
  /** Maps an active scheduled turn's session id back to its owning schedule id for change detection. */
  private readonly scheduledRunScheduleId = new Map<string, string>();
  /** Sessions whose most recent scheduled turn matched the previous output hash (quiet suppression). */
  private readonly unchangedScheduledSessions = new Set<string>();
  /** When the running turn of a session started, to measure its duration when it ends. */
  private readonly turnStartedAt = new Map<string, number>();

  constructor(options: OrchestratorOptions) {
    this.db = options.db;
    this.autoDiscoverOnInit = options.autoDiscoverOnInit ?? true;
    this.schedulerEnabled = options.scheduler ?? false;
    this.discoverIntervalMs = options.discoverIntervalMs ?? 0;
    this.now = options.now ?? (() => Date.now());
    this.turnIdleTimeoutMs = options.turnIdleTimeoutMs ?? null;
    this.skillBase = options.skillBase ?? new SkillBase(options.skillBaseDir ?? "");
    this.specialists = new SpecialistRegistry(this.db, { now: () => this.now() });
    this.projectMemory = new ProjectMemory(this.db, { now: () => this.now() });
    // The model that writes a profile is the one the daemon gives; it may come after this build.
    this.specialists.designer = (order, candidates) =>
      this.specialistDesigner ? this.specialistDesigner(order, candidates) : Promise.resolve(null);
    this.computerUse =
      options.computerUse ??
      new ComputerUseService({
        getConfig: () => {
          const s = this.db.getSettings();
          return {
            enabled: s.computerUseEnabled,
            requireApproval: s.computerUseRequireApproval,
          };
        },
      });
    this.computerUse.onStep((step) => this.recordComputerUseStep(step));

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
    };

    this.adapters = {
      claude: options.adapters?.claude ?? defaults.claude,
      zcode: options.adapters?.zcode ?? defaults.zcode,
      hermes: options.adapters?.hermes ?? defaults.hermes,
      acp: options.adapters?.acp ?? defaults.acp,
    };

    this.schedules = new ScheduleRunner({
      db: this.db,
      now: () => new Date(this.now()),
      emit: (event) => this.emit(event),
      deliver: (schedule) => this.deliverSchedule(schedule),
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

  public async init(): Promise<void> {
    await this.listAgents(true);
    if (this.autoDiscoverOnInit) {
      await this.discoverExternalSessions();
      this.startDiscoveryRefresh();
    }
    this.closeStrandedSessions();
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
      .filter((session) => session.origin === "managed" && (session.status === "running" || session.status === "waiting_approval"));
    for (const session of stranded) {
      const updated =
        this.db.updateSession(session.id, {
          status: "error",
          progressText: null,
          lastSummary: "Interrupted: ThinnyTT restarted while the agent was working",
        }) ?? session;
      this.emit({ type: "session.updated", payload: updated });
      this.addSessionNote(
        session.id,
        "Turn interrupted: ThinnyTT was restarted while the agent was working. Send the order again, or use /retry.",
      );
    }
    if (stranded.length > 0) this.emitSlimeState();
  }

  public async listAgents(refresh = false): Promise<AgentAvailability[]> {
    if (!refresh && this.agentsCache.length > 0) {
      return this.agentsCache;
    }
    const types: AgentType[] = ["claude", "zcode", "hermes", "acp"];
    const detected = await Promise.all(
      types.map(async (t) => {
        try {
          return await this.adapters[t].detect();
        } catch {
          return {
            agentType: t,
            installed: false,
            binaryPath: null,
            acpAvailable: false,
            version: null,
          } satisfies AgentAvailability;
        }
      }),
    );
    this.agentsCache = detected;
    return detected;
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
      this.computerUseSubtitle = `${prefix}Erreur : ${step.error ?? step.label}`;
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
    // (closed / archived) sessions just to filter them out again on every event.
    const state = buildSlimeState({
      voiceState: this.voiceState,
      sessions: this.db.listSessions({ activeOnly: true }),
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
      now: new Date(this.now()),
    });
  }

  public emitSlimeState(): SlimeStatePayload {
    const state = this.getSlimeState();
    this.emit({ type: "slime.state", payload: state });
    return state;
  }

  public getSnapshot(): DaemonSnapshot {
    const sessions = this.db.listSessions();
    const approvals = this.db.listApprovals();
    const baseSlime = buildSlimeState({
      voiceState: this.voiceState,
      sessions,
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
      jarvisMessages: this.db.listJarvisMessages(),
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

  public setVoiceState(state: VoiceState, subtitle = ""): SlimeStatePayload {
    this.voiceState = state;
    this.voiceSubtitle = subtitle;
    return this.emitSlimeState();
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

    const project = this.db.upsertProject({
      name,
      path: absPath,
      defaultAgent,
      gitBranch,
    });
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
      localSkills: listSkills(project.path),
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
        local: listSkills(project.path).filter((skill) => skill.origin === "project"),
      },
      report: readProjectReportStatus(project.path),
    };
  }

  public deleteProject(id: string): boolean {
    const deleted = this.db.deleteProject(id);
    if (deleted) {
      this.emit({ type: "project.deleted", payload: { id } });
    }
    return deleted;
  }

  /** Gives the agents the Computer Use tools through the MCP server the daemon started. */
  public attachComputerUseMcp(server: McpServerSpec): void {
    this.computerUseMcp = server;
  }

  /** The Computer Use server of a turn: on, served, and accepted by the agent. Null when the agent gets none. */
  private computerUseFor(agentType: AgentType): McpServerSpec | null {
    return this.computerUseMcp && this.db.getSettings().computerUseEnabled && this.adapters[agentType].acceptsMcpServers
      ? this.computerUseMcp
      : null;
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
    const adapterList: AgentAdapter[] = [
      this.adapters.claude,
      this.adapters.zcode,
      this.adapters.hermes,
    ];

    // The sessions shown open or failed are asked about by id: an agent that reads only the recent
    // ones would else leave them as they were last seen.
    const readAgain = new Map<AgentType, string[]>();
    for (const session of this.db.listSessions({ archived: false })) {
      if (session.status === "completed" || !session.nativeSessionId) continue;
      const ids = readAgain.get(session.agentType) ?? [];
      if (ids.length < DISCOVERY_REREAD_MAX) {
        ids.push(session.nativeSessionId);
        readAgain.set(session.agentType, ids);
      }
    }

    const discoveredGroups = await Promise.all(
      adapterList.map(async (adapter) => {
        try {
          return await adapter.discoverSessions({ refreshIds: readAgain.get(adapter.agentType) });
        } catch {
          return [];
        }
      }),
    );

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
    const record = (input: UpsertDiscoveredSessionInput): SessionRecord => {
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
    const upsertProjectLess = (item: DiscoveredSession, absCwd: string): SessionRecord =>
      record({
        projectId: null,
        projectName: "No project",
        agentType: item.agentType,
        nativeSessionId: item.nativeSessionId,
        cwd: absCwd,
        title: item.title,
        status: item.status,
        lastSummary: item.lastSummary,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        archivedAt: item.archivedAt,
        child: item.child,
        workObserved: item.observesWork,
      });
    for (const group of discoveredGroups) {
      for (const item of group) {
        const absCwd = resolve(item.cwd);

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
          this.emit({ type: "project.updated", payload: project });
        }

        const session = record({
          projectId: project.id,
          projectName: project.name,
          agentType: item.agentType,
          nativeSessionId: item.nativeSessionId,
          cwd: absCwd,
          title: item.title,
          status: item.status,
          lastSummary: item.lastSummary,
          createdAt: item.createdAt,
          updatedAt: item.updatedAt,
          archivedAt: item.archivedAt,
          child: item.child,
          workObserved: item.observesWork,
        });
      }
    }

    if (changedSessions.length > 0) {
      this.emitSlimeState();
    }
    return updatedSessions;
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

    const agentType = input.agentType ?? project?.defaultAgent ?? this.db.getSettings().defaultAgent;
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
    const routed = await this.specialistForOrder(session, prompt);
    // A specialist the model just wrote comes with the skills it chose for this very order: the
    // choice of the skills is not asked of it a second time.
    const skills = await this.skillsForOrder(
      session.pinnedSkills ?? [],
      prompt,
      !routed.designed,
      options.skipSkills ?? [],
      this.scopeOf(session),
    );
    return {
      skills,
      specialist: routed.specialist,
      specialistNote: routed.changed ? (routed.created ? "written" : "invoked") : undefined,
    };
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
    if (!this.db.getSettings().specialistAgents) return none;
    const { specialist, created, designed } = await this.specialists.resolve(
      order,
      this.skillBase.candidates(order),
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
    session: SessionRecord,
    settings: ThinnySettings,
  ): string | null {
    if (!settings.specialistModelChoice) return null;
    if (session.model?.trim() || settings.agentModels[session.agentType]?.trim()) return null;
    return modelForSpecialist(specialist, session.agentType);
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
      autoSkills?: boolean;
      skipSkills?: readonly string[];
      skills?: readonly BaseSkill[];
      taskRecap?: boolean;
      /** The specialist the order is handed to. Left out: the one the session keeps. Null: none. */
      specialist?: SpecialistAgent | null;
      /** Leaves in the transcript that this order hands the session over, to a specialist just written or one known. */
      specialistNote?: "written" | "invoked";
    } = {},
  ): { session: SessionRecord; turnPromise: Promise<TurnResult> } {
    const existing = this.db.getSession(sessionId);
    if (!existing) {
      throw new Error(`Session not found: ${sessionId}`);
    }
    if (this.activeTurns.has(sessionId)) {
      throw new Error(`Session ${sessionId} already has an active turn running`);
    }

    // Reopen automatically when sending a new order to a closed or archived session
    let session = existing;
    if (session.closedAt !== null || session.archivedAt !== null || session.status === "archived") {
      session = this.db.reopenSession(sessionId) ?? session;
    }

    // The specialist of the order: the one handed over, else the one the session keeps. It is a
    // record, not a process: invoking it is briefing the order with it and counting one more run.
    const settings = this.db.getSettings();
    const specialist = !settings.specialistAgents
      ? null
      : options.specialist !== undefined
        ? options.specialist
        : session.specialistId
          ? this.db.getSpecialist(session.specialistId)
          : null;
    const withSpecialist = specialist ? buildSpecialistBrief(specialist, prompt) : prompt;
    const chosen =
      options.skills ??
      this.lexicalSkillsForOrder(
        session.pinnedSkills ?? [],
        prompt,
        options.autoSkills ?? true,
        options.skipSkills ?? [],
        this.scopeOf(session),
      );
    // The skills of the specialist go first among those briefed, while the owner leaves the calling
    // on. A skill the owner set aside for this order stays out.
    const attached =
      specialist && settings.skillAutoSelect
        ? mergeSpecialistSkills(
            specialist,
            chosen,
            (name) => this.skillBase.find(name) ?? undefined,
            options.skipSkills ?? [],
          )
        : chosen;
    const withSkills =
      attached.length > 0
        ? buildSkillsBrief(attached, withSpecialist, this.skillBase.missingTools(attached))
        : withSpecialist;
    // Every order in a project is briefed with what is kept about that project, before all the rest.
    const projectNotes = this.projectNotesOf(session);
    const withMemory = buildProjectMemoryBrief(projectNotes, withSkills);
    // The agent gets the Computer Use tools when they are on and it can start MCP servers. Jarvis
    // keeps its own access either way.
    const adapter = this.adapters[session.agentType];
    const computerUseMcp = this.computerUseFor(session.agentType);
    // A scheduled task reaches the web through Computer Use only, in the Chrome of the user with their
    // sessions. Its session keeps that rule on every turn, and the browser MCP servers stay refused
    // even when the agent got no tools to replace them.
    const scheduled = this.scheduledSessions.has(sessionId);
    const brief = computerUseMcp ? buildComputerUseBrief(withMemory, { scheduled }) : withMemory;
    // An order launched without the user ends with a recap for someone who was away.
    const effectivePrompt = options.taskRecap ? withClosingNote(brief) : brief;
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
    this.clearProgressThrottle(sessionId);
    // The run of the specialist is counted from here; how it ended and what it cost, when the turn ends.
    const invokedSpecialistId = specialist?.id ?? null;
    const costBeforeTurn = session.costUsd ?? 0;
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
    const specialistModel = specialist ? this.specialistModelFor(specialist, session, settings) : null;
    const effectiveModel =
      specialistModel || session.model?.trim() || settings.agentModels[session.agentType]?.trim() || null;

    let handle: TurnHandle;
    let resultPromise: Promise<TurnResult>;
    try {
      const started = adapter.startOrContinueTurn({
        sessionId,
        nativeSessionId: session.nativeSessionId,
        cwd: session.cwd,
        prompt: effectivePrompt,
        model: effectiveModel,
        mcpServers: computerUseMcp ? [computerUseMcp] : undefined,
        deniedTools: scheduled && adapter.acceptsDeniedTools ? SCHEDULE_DENIED_TOOLS : undefined,
        // The agents that take it compact the context of the session at this share of its window.
        autoCompactPercent: settings.autoCompactPercent,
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
            this.db.addTurnUsage(sessionId, usage);
          },
          onCompacted: (report) => {
            // Said apart from the stream: a compaction also runs after the turn, once its transcript is closed.
            this.addSessionNote(sessionId, compactionNote(report));
          },
          onApprovalRequest: async (req) => {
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

      const errored =
        this.db.updateSession(sessionId, {
          status: "error",
          progressText: null,
          lastSummary: truncateSummary(`Error: ${message}`),
          ...this.closeTurnFigures(sessionId, null),
        }) ?? session;
      this.emit({ type: "session.updated", payload: errored });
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
          this.emitSlimeState();
          return result;
        }

        const current = this.db.getSession(sessionId);
        if (current && current.status !== "archived") {
          this.recordScheduledTurnOutcome(sessionId, result.ok && !result.cancelled ? finalOutput : null);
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
          }
        }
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
          this.settleSessionGoal(sessionId, finalOutput);
        }
        this.emitSlimeState();
        return result;
      })
      .catch((err) => {
        turnFinished = true;
        this.activeTurns.delete(sessionId);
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

        const updated = this.db.updateSession(sessionId, {
          status: "error",
          progressText: null,
          lastSummary: truncateSummary(`Error: ${message}`),
          ...this.closeTurnFigures(sessionId, null),
        });
        if (updated) {
          this.emit({ type: "session.updated", payload: updated });
        }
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
      this.emit({ type: "session.updated", payload: updated });
      this.emitSlimeState();
    }
    // Stopping the turn also stops the objective loop; it is resumed from its card.
    const goal = this.db.getSessionGoal(sessionId);
    if (goal && goal.phase === "active") {
      this.putSessionGoal({ ...goal, phase: "paused", updatedAt: new Date().toISOString() });
    }
    return updated;
  }

  public async closeSession(sessionId: string): Promise<SessionRecord | null> {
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

  // Approvals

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

  // Hooks ingestion

  public async ingestHookEvent(
    source: "claude" | "agent",
    payload: Record<string, unknown>,
  ): Promise<{ session: SessionRecord; approval?: ApprovalRequest }> {
    const agentType: AgentType =
      source === "claude"
        ? "claude"
        : payload.agentType === "zcode" ||
            payload.agentType === "hermes" ||
            payload.agentType === "acp" ||
            payload.agentType === "claude"
          ? payload.agentType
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
    const candidates = this.skillBase.candidates(order, project);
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
      for (const selected of this.skillBase.select(order, undefined, project)) {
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
    return stored;
  }

  /** Defines or replaces the objective of a session, then starts working on it when the session is free. */
  public setSessionGoal(sessionId: string, input: { objective: unknown; maxRounds?: unknown }): SessionGoal {
    const session = this.db.getSession(sessionId);
    if (!session) throw new Error(`Session not found: ${sessionId}`);
    const objective = normalizeGoalObjective(input.objective);
    if (!objective) throw new Error("An objective is required");
    const existing = this.db.getSessionGoal(sessionId);
    const now = new Date().toISOString();
    const goal = this.putSessionGoal({
      id: existing?.id ?? crypto.randomUUID(),
      sessionId,
      objective,
      phase: "active",
      blockedReason: null,
      // The same objective keeps its round count; a new one starts from zero.
      roundsStarted: existing && existing.objective === objective ? existing.roundsStarted : 0,
      maxRounds: normalizeGoalMaxRounds(input.maxRounds ?? existing?.maxRounds),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
    if (!existing || existing.objective !== objective) {
      this.addSessionNote(sessionId, `Session objective set: ${objective}`);
    }
    this.startGoalRound(sessionId);
    return goal;
  }

  /** Opens the next continuation round when the objective is active and the session is free. */
  private startGoalRound(sessionId: string): boolean {
    const goal = this.db.getSessionGoal(sessionId);
    const session = this.db.getSession(sessionId);
    if (!goal || goal.phase !== "active" || !session) return false;
    if (session.archivedAt !== null || session.status === "archived") return false;
    if (this.activeTurns.has(sessionId) || session.status === "running" || session.status === "waiting_approval") {
      return false;
    }
    if (goal.roundsStarted >= goal.maxRounds) {
      this.blockSessionGoal(goal);
      return false;
    }
    const settings = this.db.getSettings();
    const monthSpend = this.currentMonthSpendUsd();
    if (isMonthlyBudgetReached(monthSpend, settings.monthlyBudgetUsd)) {
      const msg = `Monthly spending limit reached ($${monthSpend.toFixed(2)} / $${settings.monthlyBudgetUsd!.toFixed(2)}).`;
      this.putSessionGoal({
        ...goal,
        phase: "blocked",
        blockedReason: { code: "budget-limit", message: msg },
        updatedAt: new Date().toISOString(),
      });
      this.addSessionNote(goal.sessionId, `Session objective paused: ${msg}`);
      return false;
    }
    if (
      typeof settings.taskCheckInUsd === "number" &&
      settings.taskCheckInUsd > 0 &&
      typeof session.costUsd === "number" &&
      session.costUsd >= settings.taskCheckInUsd &&
      goal.roundsStarted > 0
    ) {
      const msg = `Task check-in reached ($${session.costUsd.toFixed(2)} >= $${settings.taskCheckInUsd.toFixed(2)}).`;
      this.putSessionGoal({
        ...goal,
        phase: "blocked",
        blockedReason: { code: "budget-check-in", message: msg },
        updatedAt: new Date().toISOString(),
      });
      this.addSessionNote(goal.sessionId, `Session objective paused for check-in: ${msg}`);
      return false;
    }
    const round = goal.roundsStarted + 1;
    const advanced = this.putSessionGoal({ ...goal, roundsStarted: round, updatedAt: new Date().toISOString() });
    try {
      // The turn records its own outcome; nothing else waits on it here.
      void this.sendMessageToSession(sessionId, buildGoalRoundPrompt(advanced, round), { autoSkills: false }).turnPromise.catch(
        () => undefined,
      );
    } catch {
      return false;
    }
    return true;
  }

  private blockSessionGoal(goal: SessionGoal): void {
    const reason = goalRoundCapMessage(goal);
    this.putSessionGoal({
      ...goal,
      phase: "blocked",
      blockedReason: { code: "round-cap", message: reason },
      updatedAt: new Date().toISOString(),
    });
    this.addSessionNote(goal.sessionId, `Session objective stopped: ${reason} Raise the round limit to resume.`);
  }

  /** After a successful turn: the objective is reached, exhausted, or gets another round. */
  private settleSessionGoal(sessionId: string, finalOutput: string): void {
    const goal = this.db.getSessionGoal(sessionId);
    if (!goal || goal.phase !== "active") return;
    if (!isGoalReached(finalOutput)) {
      this.startGoalRound(sessionId);
      return;
    }
    this.putSessionGoal({
      ...goal,
      phase: "complete",
      blockedReason: null,
      updatedAt: new Date().toISOString(),
    });
    this.addSessionNote(
      sessionId,
      `Session objective reached after ${goal.roundsStarted} continuation round${goal.roundsStarted === 1 ? "" : "s"}.`,
    );
  }

  public pauseSessionGoal(sessionId: string): SessionGoal | null {
    const goal = this.db.getSessionGoal(sessionId);
    if (!goal || goal.phase !== "active") return goal ?? null;
    return this.putSessionGoal({ ...goal, phase: "paused", updatedAt: new Date().toISOString() });
  }

  /** Resumes a paused or exhausted objective, with a new round limit when one is given. */
  public resumeSessionGoal(sessionId: string, maxRounds?: unknown): SessionGoal | null {
    const goal = this.db.getSessionGoal(sessionId);
    if (!goal || goal.phase === "complete") return goal ?? null;
    const resumed = this.putSessionGoal({
      ...goal,
      phase: "active",
      blockedReason: null,
      maxRounds: maxRounds === undefined ? goal.maxRounds : normalizeGoalMaxRounds(maxRounds),
      updatedAt: new Date().toISOString(),
    });
    if (resumed.roundsStarted >= resumed.maxRounds) {
      throw new Error("Raise the round limit to resume an exhausted objective");
    }
    this.startGoalRound(sessionId);
    return resumed;
  }

  public completeSessionGoal(sessionId: string): SessionGoal | null {
    const goal = this.db.getSessionGoal(sessionId);
    if (!goal || goal.phase === "complete") return goal ?? null;
    const done = this.putSessionGoal({
      ...goal,
      phase: "complete",
      blockedReason: null,
      updatedAt: new Date().toISOString(),
    });
    this.addSessionNote(sessionId, "Session objective marked as reached by the user.");
    return done;
  }

  public clearSessionGoal(sessionId: string): boolean {
    const removed = this.db.deleteSessionGoal(sessionId);
    if (removed) {
      this.emit({ type: "session.goal.updated", payload: { sessionId, goal: null } });
    }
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
        if (this.activeTurns.has(existing.id)) {
          return { skipped: "The session of the task is still working on its previous order." };
        }
        try {
          // Chosen before the session is marked: the choice may await a model.
          const ready = await this.prepareOrder(existing, schedule.prompt);
          this.startScheduledOrder(existing, schedule);
          this.sendMessageToSession(existing.id, schedule.prompt, { taskRecap: true, ...ready });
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
      this.startScheduledOrder(session, schedule);
      this.sendMessageToSession(session.id, schedule.prompt, { taskRecap: true, ...ready });
      return { sessionId: session.id };
    } catch (error) {
      return { failed: error instanceof Error ? error.message : String(error) };
    }
  }

  /**
   * Marks the session of a scheduled task, so each of its turns keeps away from the browser MCP servers,
   * and notes the run. When the agent got no Computer Use tools to reach the web instead, the transcript says so.
   */
  private startScheduledOrder(session: SessionRecord, schedule: ScheduleRecord): void {
    this.scheduledSessions.add(session.id);
    this.scheduledRunScheduleId.set(session.id, schedule.id);
    this.unchangedScheduledSessions.delete(session.id);
    this.onScheduledTurn?.(session, schedule);
    this.addSessionNote(session.id, `Scheduled task started: ${truncateSummary(schedule.title, SCHEDULE_TITLE_MAX_CHARS)}`);
    if (this.adapters[session.agentType].acceptsDeniedTools && !this.computerUseFor(session.agentType)) {
      this.addSessionNote(session.id, SCHEDULED_BROWSER_NOTE);
    }
  }

  /**
   * Compares a completed scheduled run's output against the schedule's stored fingerprint.
   * When `onlyWhenChanged` is enabled and the normalized hash matches, marks the turn as
   * unchanged so external recaps stay quiet; otherwise persists the new fingerprint.
   */
  private recordScheduledTurnOutcome(sessionId: string, finalOutput: string | null): void {
    const scheduleId = this.scheduledRunScheduleId.get(sessionId);
    if (!scheduleId) return;
    this.scheduledRunScheduleId.delete(sessionId);
    if (!finalOutput || !finalOutput.trim()) return;
    const schedule = this.db.getSchedule(scheduleId);
    if (!schedule) return;
    const hash = computeOutputFingerprint(finalOutput);
    if (schedule.onlyWhenChanged && schedule.lastOutputHash && schedule.lastOutputHash === hash) {
      this.unchangedScheduledSessions.add(sessionId);
      this.addSessionNote(
        sessionId,
        "Scheduled task output unchanged since last run; notification suppressed.",
      );
      return;
    }
    if (schedule.lastOutputHash !== hash) {
      const updated: ScheduleRecord = { ...schedule, lastOutputHash: hash };
      this.db.upsertSchedule(updated);
      this.emit({ type: "schedule.updated", payload: this.schedules.presented(updated) });
    }
  }

  /** Returns true if the session's last completed scheduled turn matched its prior fingerprint. */
  public isScheduledOutputUnchanged(sessionId: string): boolean {
    return this.unchangedScheduledSessions.has(sessionId);
  }

  /** Runs a slash command typed in the composer. Null when the text is not one of them. */
  public async runSessionCommand(
    sessionId: string,
    text: string,
  ): Promise<{ ok: boolean; name: string; text: string } | null> {
    const parsed = parseCommand(text);
    if (!parsed || !SESSION_COMMANDS.some((command) => command.name === parsed.name)) return null;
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
              : "No objective. Usage: /goal <objective>";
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

    return {
      session,
      messages,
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
    this.schedules.stop();
    this.projectMemory.stop();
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

    const cancellations = Array.from(this.activeTurns.values()).map((handle) =>
      handle.cancel().catch(() => undefined),
    );
    this.activeTurns.clear();
    await Promise.all(cancellations);

    for (const [id, resolver] of this.pendingApprovalResolvers.entries()) {
      resolver("deny");
      this.pendingApprovalResolvers.delete(id);
    }

    this.db.close();
  }
}
