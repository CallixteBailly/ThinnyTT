import { AutomationDatabase } from "./automation-db";
import { MarketplaceDatabase } from "./marketplace-db";
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { AssistantFollowUp, AssistantFollowUpKind, AssistantFollowUpStatus } from "./assistant-followups";
import { FACT_TTL_MS, MAX_STORED_FACTS, foldFact, type FactUpdate } from "./assistant-memory";
import { LEGACY_MESSAGES_INDEX_DROP_SQL, LEGACY_MESSAGES_RENAME_SQL, LEGACY_MESSAGES_TABLE, LEGACY_REPLY_ROLE, renameLegacyAssistantSettings } from "./legacy-assistant-names";
import type { ImportedMessage } from "./adapters/types";
import { normalizeProjectSkills } from "./project-scope";
import { plainSnippet, plainText } from "./search-snippet";
import { readFailure } from "./turn-recovery";
import {
  AGENT_TIERS,
  normalizeSettings,
  type ActionStatus,
  type AgentTier,
  type AgentType,
  type ApprovalRequest,
  type ApprovalStatus,
  type AssistantFact,
  type AssistantRule,
  type AssistantActionResult,
  type AssistantMessage,
  type AssistantMission,
  type LearnedSkill,
  type LearnedSkillVersion,
  type MemoryArea,
  type MemoryStage,
  type MessageKind,
  type MessageRole,
  type MissionStatus,
  type MissionStep,
  type RemoteDevice,
  type SessionDiagnosis,
  normalizeMemoryArea,
  normalizeMemoryStage,
  normalizeRuleCategory,
  normalizeStageModels,
  normalizeProjectLinks,
  nextPosition,
  PROJECT_INSTRUCTIONS_MAX,
  PROJECT_KNOWLEDGE_MAX,
  type KnowledgePart,
  type ProjectAction,
  type ProjectRecord,
  type ProjectLink,
  type ProjectSkillScope,
  type ResolvedLanguage,
  type RoutinePending,
  type RoutineProposal,
  type RoutineProposalDraft,
  type RoutineProposalPatch,
  type RoutineProposalState,
  type RoutineRunEnd,
  type RuleCategory,
  type ScheduleRecord,
  type ScheduleRun,
  type ScheduleRunStatus,
  type ScheduleTarget,
  type ScheduleTiming,
  type SearchResult,
  type SessionGoal,
  type SessionGoalPhase,
  type SessionMessage,
  type SessionOrigin,
  type SessionRecord,
  type SessionStatus,
  type SessionTitleSource,
  type SpecialistAgent,
  type SubagentDefinition,
  type SubagentDraft,
  type SubagentPatch,
  type SpecialistState,
  type StageModels,
  type SubagentSummary,
  type ThinnyMcpServer,
  type ThinnySettings,
  type ToolStatus,
  type TtsDesignedVoice,
  type TurnUsage,
  type VaultEntry,
  type WorkStage,
} from "@thinnytt/shared";

export interface SessionListFilters {
  activeOnly?: boolean;
  archived?: boolean;
  projectId?: string;
  agentType?: AgentType;
  /** "hide" (the default): the main sessions alone. "show": the subagents too. */
  subagents?: "hide" | "show";
}

export interface UpsertDiscoveredSessionInput {
  projectId: string | null;
  projectName: string;
  agentType: AgentType;
  nativeSessionId: string;
  cwd: string;
  title: string;
  /** Who wrote the title the reading brings. Unknown, it is the start of the first message. */
  titleSource?: SessionTitleSource;
  status: SessionStatus;
  lastSummary: string;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  /** The session is a subagent of another one: it lives and ends inside its parent. */
  child?: boolean;
  /** The reading saw whether a turn of the session is running: its status is then the whole truth of its work. */
  workObserved?: boolean;
  /** The id of the session this one is a subagent of, in the store of its agent. */
  parentNativeId?: string | null;
  /** The definition the agent used to launch this subagent. */
  subagentType?: string | null;
  /** What the agent asked of this subagent, in its words. */
  subagentTask?: string | null;
}

interface ProjectRow {
  id: string;
  name: string;
  path: string;
  default_agent: string;
  git_branch: string | null;
  skills_json: string | null;
  production_branch: string | null;
  instructions: string;
  stage_models_json: string;
  business_logic?: string | null;
  data_schema?: string | null;
  /** A JSON list of the addresses of the project. Null, or absent from a base opened before them, when none was kept. */
  links_json?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectActionRow {
  id: string;
  project_id: string;
  title: string;
  details: string;
  status: string;
  stage: string | null;
  branch: string | null;
  session_id: string | null;
  position: number;
  created_at: string;
  updated_at: string;
  done_at: string | null;
}

export interface NewProjectActionInput {
  id?: string;
  projectId: string;
  title: string;
  details?: string;
  status?: ActionStatus;
  stage?: WorkStage | null;
  branch?: string | null;
  sessionId?: string | null;
  position?: number;
  createdAt?: string;
  doneAt?: string | null;
}

interface SessionRow {
  id: string;
  project_id: string | null;
  project_name: string;
  agent_type: string;
  model: string | null;
  native_session_id: string | null;
  cwd: string;
  worktree_path: string | null;
  title: string;
  title_source: string | null;
  status: string;
  origin: string;
  last_summary: string;
  progress_text: string | null;
  last_activity_at: string | null;
  status_since: string | null;
  last_turn_ms: number | null;
  cost_usd: number | null;
  recap_at: string | null;
  mission_id: string | null;
  closed_at: string | null;
  archived_at: string | null;
  pinned_skills: string | null;
  specialist_id: string | null;
  diagnosis_json: string | null;
  parent_native_id: string | null;
  parent_session_id: string | null;
  hook_depth: number;
  subagent_type: string | null;
  subagent_task: string | null;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: string;
  session_id: string;
  role: string;
  content: string;
  tool_name: string | null;
  tool_input: string | null;
  kind: string | null;
  tool_status: string | null;
  tool_output: string | null;
  tool_call_id: string | null;
  file_paths: string | null;
  duration_ms: number | null;
  spill_id: string | null;
  spill_bytes: number | null;
  child_native_id: string | null;
  created_at: string;
}

interface SpillRow {
  id: string;
  session_id: string;
  message_id: string | null;
  content: string;
  bytes: number;
  created_at: string;
}

interface SessionGoalRow {
  id: string;
  session_id: string;
  objective: string;
  phase: string;
  blocked_code: string | null;
  blocked_message: string | null;
  rounds_started: number;
  max_rounds: number;
  verify_command: string | null;
  max_cost_usd: number | null;
  max_minutes: number | null;
  started_at: string | null;
  requires_cost_telemetry: number;
  created_at: string;
  updated_at: string;
}

interface TurnUsageRow {
  id: string;
  session_id: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cost_usd: number | null;
  model: string | null;
  created_at: string;
}

interface ScheduleRow {
  id: string;
  title: string;
  prompt: string;
  agent_type: string;
  project_id: string | null;
  cwd: string | null;
  timing_json: string;
  goal_json: string | null;
  target: string;
  enabled: number;
  only_when_changed?: number | null;
  last_output_hash?: string | null;
  session_id: string | null;
  last_run_at: string | null;
  next_run_at: string | null;
  run_count: number;
  created_at: string;
  updated_at: string;
}

interface ScheduleRunRow {
  id: string;
  schedule_id: string;
  scheduled_for: string;
  session_id: string | null;
  status: string;
  reason: string | null;
  error: string | null;
  created_at: string;
  ended_at?: string | null;
  end?: string | null;
  report_html?: string | null;
  recap?: string | null;
  answer?: string | null;
  pending_json?: string | null;
  wakes?: number | null;
  unchanged?: number | null;
}

interface ScheduleProposalRow {
  id: string;
  schedule_id: string;
  run_id: string | null;
  source: string;
  title: string;
  why: string;
  order_text: string;
  acceptance_json: string;
  verify_command: string | null;
  patch_json: string | null;
  state: string;
  session_id: string | null;
  created_at: string;
  decided_at: string | null;
}

export interface RoutineWakeRow {
  schedule_id: string;
  run_id: string;
  session_id: string;
  at: string;
}

interface AssistantFactRow {
  id: string;
  /** The project this fact is about; null for a fact about the user. */
  project_id?: string | null;
  text: string;
  source: string;
  area?: string | null;
  stage?: string | null;
  expires_at?: string | null;
  archive_reason?: string | null;
  mention_count?: number | null;
  source_message_id?: string | null;
  source_excerpt?: string | null;
  created_at: string;
  updated_at: string;
}

interface AssistantRuleRow {
  id: string;
  text: string;
  category: string;
  enabled: number;
  created_at: string;
  updated_at: string;
}

interface LearnedSkillRow {
  id: string;
  name: string;
  description: string;
  body: string;
  version: number;
  history_json: string;
  stale: number;
  source_session_id: string | null;
  created_at: string;
  updated_at: string;
}

/** A turn and the session it was spent on. `sessionId` is null for a session the owner deleted: it then keeps its name and its agent. */
export interface TurnUsageJoinedRow {
  id: string;
  sessionId: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number | null;
  model: string | null;
  createdAt: string;
  sessionTitle: string;
  agentType: AgentType;
  sessionStatus: SessionStatus | "deleted";
  lastSummary: string;
  missionId: string | null;
}

interface ApprovalRow {
  id: string;
  session_id: string;
  agent_type: string;
  tool_name: string;
  description: string;
  payload_json: string;
  status: string;
  created_at: string;
  resolved_at: string | null;
}

interface MissionRow {
  id: string;
  goal: string;
  language: string;
  status: string;
  steps_json: string;
  summary: string;
  created_at: string;
  updated_at: string;
}

interface AssistantMessageRow {
  id: string;
  role: string;
  source: string;
  language: string;
  text: string;
  speech_text: string | null;
  actions_json: string;
  mission_id: string | null;
  created_at: string;
}

interface AssistantFollowUpRow {
  id: string;
  kind: string;
  question: string;
  language: string;
  status: string;
  session_id: string | null;
  order_sent: string | null;
  app: string | null;
  typed: string | null;
  created_at: string;
  updated_at: string;
}

interface ArchiveSnapshotRow {
  session_id: string;
  snapshot_json: string;
  archived_at: string;
}

export function getDefaultDbPath(): string {
  return join(homedir(), ".thinnytt", "thinnytt.sqlite");
}

/** The later of two moments written as ISO dates: the first when it parses and comes after the second. */
function laterIso(first: string | null, second: string): string {
  const a = first ? Date.parse(first) : Number.NaN;
  return !Number.isNaN(a) && a > Date.parse(second) ? first! : second;
}

function mapProjectRow(row: ProjectRow, lastSessionActivity: string | null): ProjectRecord {
  const stageModels = normalizeStageModels(row.stage_models_json);
  const links = normalizeProjectLinks(row.links_json);
  return {
    id: row.id,
    name: row.name,
    path: row.path,
    defaultAgent: row.default_agent as AgentType,
    gitBranch: row.git_branch,
    skills: normalizeProjectSkills(row.skills_json),
    productionBranch: row.production_branch ?? null,
    instructions: row.instructions,
    ...(Object.keys(stageModels).length > 0 ? { stageModels } : {}),
    // A text of knowledge stands on the record once written: a project without one reads as it read before.
    ...(row.business_logic ? { businessLogic: row.business_logic } : {}),
    ...(row.data_schema ? { dataSchema: row.data_schema } : {}),
    // The addresses stand on the record once one is kept: a project without one reads as it read before them.
    ...(links.length > 0 ? { links } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    // What happened last in the project: its last session that moved, else the last change of its record.
    lastActivityAt: laterIso(lastSessionActivity, row.updated_at),
  };
}

function mapActionRow(row: ProjectActionRow): ProjectAction {
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    details: row.details,
    status: row.status as ActionStatus,
    stage: row.stage ? (row.stage as WorkStage) : null,
    branch: row.branch,
    sessionId: row.session_id,
    position: row.position,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    doneAt: row.done_at,
  };
}

/** The skills pinned on a session are stored as a JSON array of names; anything else reads as none. */
function readPinnedSkills(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((name): name is string => typeof name === "string") : [];
  } catch {
    return [];
  }
}

/** The cause kept on a session in error, stored as JSON; anything else reads as none. */
function readDiagnosis(raw: string | null): SessionDiagnosis | null {
  if (!raw) return null;
  try {
    const parsed: Partial<SessionDiagnosis> = JSON.parse(raw);
    return typeof parsed.kind === "string"
      ? { kind: parsed.kind, resetAt: typeof parsed.resetAt === "number" ? parsed.resetAt : null, retry: parsed.retry ?? null }
      : null;
  } catch {
    return null;
  }
}

/** What an agent calls a session it was told nothing of, by agent. */
const DEFAULT_TITLE_NAME: Readonly<Record<string, string>> = {
  zcode: "ZCode",
  claude: "Claude session",
  hermes: "Hermes",
};

/**
 * Who wrote the title of a row written before the base kept it. A start of message cut short, a
 * default name or an empty title is a placeholder; a session ThinnyTT runs was named by the
 * daemon; any other title is taken for its agent's.
 */
export function legacyTitleSource(origin: string, agentType: string, title: string): SessionTitleSource {
  if (origin === "managed") return "daemon";
  const text = title.trim();
  const shortId = text.slice(text.lastIndexOf(" ") + 1);
  const defaultName = shortId.length === 8 && text === `${DEFAULT_TITLE_NAME[agentType] ?? agentType} ${shortId}`;
  const folderName = text.startsWith(`${agentType} (`) && text.endsWith(")");
  const placeholder =
    text.length === 0 || text === "Untitled session" || text.endsWith("...") || text.endsWith("…") || defaultName || folderName;
  return placeholder ? "placeholder" : "agent";
}

/**
 * Whether the title a session holds gives way to the one read now. A placeholder gives way to
 * any other, and one the model of ThinnyTT wrote gives way to the agent's and to the owner's. A
 * name of the owner, one its agent wrote and one the daemon gave never give way.
 */
function titleGivesWay(existing: SessionTitleSource, incoming: SessionTitleSource): boolean {
  if (incoming === "placeholder") return existing === "placeholder";
  if (existing === "owner") return false;
  return incoming === "owner" || incoming === "agent" || existing === "placeholder";
}

function mapSessionRow(row: SessionRow): SessionRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    projectName: row.project_name,
    agentType: row.agent_type as AgentType,
    model: row.model ?? null,
    nativeSessionId: row.native_session_id,
    cwd: row.cwd,
    worktreePath: row.worktree_path,
    title: row.title,
    titleSource: (row.title_source ?? "placeholder") as SessionTitleSource,
    status: row.status as SessionStatus,
    origin: row.origin as SessionOrigin,
    lastSummary: row.last_summary,
    progressText: row.progress_text ?? null,
    lastActivityAt: row.last_activity_at ?? null,
    statusSince: row.status_since ?? null,
    lastTurnMs: row.last_turn_ms ?? null,
    costUsd: row.cost_usd ?? null,
    recapAt: row.recap_at ?? null,
    missionId: row.mission_id,
    closedAt: row.closed_at,
    archivedAt: row.archived_at,
    pinnedSkills: readPinnedSkills(row.pinned_skills),
    specialistId: row.specialist_id ?? null,
    parentNativeId: row.parent_native_id ?? null,
    parentSessionId: row.parent_session_id ?? null,
    hookDepth: row.hook_depth ?? 0,
    subagentType: row.subagent_type ?? null,
    subagentTask: row.subagent_task ?? null,
    diagnosis: readDiagnosis(row.diagnosis_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** A message as the base holds it: the native id of a child it launched stays raw, for the orchestrator to resolve. */
export type StoredMessage = SessionMessage & { childNativeId?: string | null };

function mapMessageRow(row: MessageRow): StoredMessage {
  let filePaths: string[] | null = null;
  if (row.file_paths) {
    try {
      const parsed = JSON.parse(row.file_paths) as unknown;
      if (Array.isArray(parsed)) {
        filePaths = parsed.filter((p): p is string => typeof p === "string");
      }
    } catch {
      filePaths = null;
    }
  }
  const kind =
    row.kind === "thinking" ||
    row.kind === "tool_call" ||
    row.kind === "tool_result" ||
    row.kind === "error"
      ? row.kind
      : undefined;
  const toolStatus =
    row.tool_status === "running" || row.tool_status === "success" || row.tool_status === "failed"
      ? row.tool_status
      : null;
  return {
    id: row.id,
    sessionId: row.session_id,
    role: row.role as MessageRole,
    ...(kind ? { kind } : {}),
    content: row.content,
    toolName: row.tool_name,
    toolInput: row.tool_input,
    ...(toolStatus ? { toolStatus } : {}),
    ...(row.tool_output ? { toolOutput: row.tool_output } : {}),
    ...(row.tool_call_id ? { toolCallId: row.tool_call_id } : {}),
    ...(filePaths && filePaths.length > 0 ? { filePaths } : {}),
    ...(typeof row.duration_ms === "number" ? { durationMs: row.duration_ms } : {}),
    ...(row.spill_id ? { spillId: row.spill_id } : {}),
    ...(typeof row.spill_bytes === "number" ? { spillBytes: row.spill_bytes } : {}),
    ...(row.child_native_id ? { childNativeId: row.child_native_id } : {}),
    createdAt: row.created_at,
  };
}

/** The id of every message read from the log of an agent starts with this: the rest is ThinnyTT's own. */
const IMPORTED_MESSAGE_PREFIX = "imp_";

/** The most words a search of the durable memory keeps: the rest of the query is left out. */
const SEARCH_FACTS_MAX_WORDS = 8;

/** What an entry of a transcript says, apart from the session it was said in: two entries with the same words are twins. */
function importedEntryKey(message: ImportedMessage): string {
  return JSON.stringify([
    message.role,
    message.kind ?? null,
    message.content,
    message.toolName ?? null,
    message.toolInput ?? null,
    message.toolStatus ?? null,
    message.toolOutput ?? null,
    message.toolCallId ?? null,
    message.filePaths ?? null,
    message.durationMs ?? null,
    message.childNativeId ?? null,
    message.createdAt,
  ]);
}

/**
 * The entries of a reading with the id each keeps from one reading to the next, so that the page
 * of the session does not draw again what it already shows. The id follows what the entry says:
 * an entry the agent changed, as a tool call that got its answer, is another row.
 */
function importedRows(
  sessionId: string,
  messages: ImportedMessage[],
): Array<{ id: string; entry: ImportedMessage }> {
  const twins = new Map<string, number>();
  return messages.map((entry) => {
    const key = importedEntryKey(entry);
    const twin = twins.get(key) ?? 0;
    twins.set(key, twin + 1);
    const id = new Bun.CryptoHasher("sha256")
      .update(`${sessionId}\n${key}\n${twin}`)
      .digest("hex")
      .slice(0, 32);
    return { id: IMPORTED_MESSAGE_PREFIX + id, entry };
  });
}

/** Whether everything said in the session was read from the log of its agent: nothing there is ThinnyTT's own. */
export function holdsOnlyImportedMessages(messages: readonly SessionMessage[]): boolean {
  return (
    messages.length > 0 && messages.every((message) => message.id.startsWith(IMPORTED_MESSAGE_PREFIX))
  );
}

function mapGoalRow(row: SessionGoalRow): SessionGoal {
  return {
    id: row.id,
    sessionId: row.session_id,
    objective: row.objective,
    phase: row.phase as SessionGoalPhase,
    blockedReason:
      row.blocked_code && row.blocked_message ? { code: row.blocked_code, message: row.blocked_message } : null,
    roundsStarted: row.rounds_started,
    maxRounds: row.max_rounds,
    verifyCommand: row.verify_command,
    maxCostUsd: row.max_cost_usd,
    maxMinutes: row.max_minutes,
    startedAt: row.started_at,
    requiresCostTelemetry: row.requires_cost_telemetry === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapUsageRow(row: TurnUsageRow): TurnUsage {
  return {
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    cacheReadTokens: row.cache_read_tokens,
    cacheWriteTokens: row.cache_write_tokens,
    costUsd: row.cost_usd,
    model: row.model,
    createdAt: row.created_at,
  };
}

function mapScheduleRow(row: ScheduleRow): ScheduleRecord {
  let goal: ScheduleRecord["goal"] = null;
  try {
    if (row.goal_json) goal = JSON.parse(row.goal_json) as ScheduleRecord["goal"];
  } catch {
    // An older or invalid goal payload leaves the schedule available.
  }
  let timing: ScheduleTiming = { kind: "daily", time: "09:00" };
  try {
    timing = JSON.parse(row.timing_json) as ScheduleTiming;
  } catch {
    timing = { kind: "daily", time: "09:00" };
  }
  return {
    id: row.id,
    title: row.title,
    prompt: row.prompt,
    agentType: row.agent_type as AgentType,
    projectId: row.project_id,
    cwd: row.cwd,
    timing,
    ...(goal ? { goal } : {}),
    target: row.target === "new" ? "new" : "reuse",
    enabled: row.enabled === 1,
    ...(row.only_when_changed === 1 ? { onlyWhenChanged: true } : {}),
    ...(row.last_output_hash ? { lastOutputHash: row.last_output_hash } : {}),
    sessionId: row.session_id,
    lastRunAt: row.last_run_at,
    nextRunAt: row.next_run_at,
    runCount: row.run_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Reads a column of JSON kept on a run or a proposal: null when it is empty or cannot be read. */
function readJson<T>(text: string | null | undefined): T | null {
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function mapScheduleProposalRow(row: ScheduleProposalRow): RoutineProposal {
  const acceptance = readJson<unknown>(row.acceptance_json);
  const patch = readJson<RoutineProposalPatch>(row.patch_json);
  return {
    id: row.id,
    scheduleId: row.schedule_id,
    runId: row.run_id,
    source: row.source === "daemon" ? "daemon" : "agent",
    title: row.title,
    why: row.why,
    order: row.order_text,
    acceptance: Array.isArray(acceptance) ? acceptance.filter((item): item is string => typeof item === "string") : [],
    verifyCommand: row.verify_command,
    patch: patch && typeof patch === "object" ? patch : null,
    state: row.state as RoutineProposalState,
    sessionId: row.session_id,
    createdAt: row.created_at,
    decidedAt: row.decided_at,
  };
}

function mapScheduleRunRow(row: ScheduleRunRow): ScheduleRun {
  const wakes = row.wakes ?? 0;
  const pending = readJson<RoutinePending>(row.pending_json);
  return {
    id: row.id,
    scheduleId: row.schedule_id,
    scheduledFor: row.scheduled_for,
    sessionId: row.session_id,
    status: row.status as ScheduleRunStatus,
    ...(row.reason === "missed" ? { reason: "missed" as const } : row.reason === "manual" ? { reason: "manual" as const } : {}),
    error: row.error,
    createdAt: row.created_at,
    ...(row.ended_at ? { endedAt: row.ended_at } : {}),
    ...(row.end ? { end: row.end as RoutineRunEnd } : {}),
    ...(row.report_html ? { reportHtml: row.report_html } : {}),
    ...(row.recap ? { recap: row.recap } : {}),
    ...(row.answer ? { answer: row.answer } : {}),
    ...(pending ? { pending } : {}),
    ...(wakes > 0 ? { wakes } : {}),
    ...(row.unchanged === 1 ? { unchanged: true } : {}),
  };
}

/**
 * The key a fact is kept under, that makes it one row: its folded text, preceded by its project
 * when it is about one. The same sentence about the user and about a project is two facts.
 */
function factKey(projectId: string | null | undefined, text: string): string {
  const folded = foldFact(text);
  return projectId ? `p:${projectId}:${folded}` : folded;
}

function mapAssistantFactRow(row: AssistantFactRow): AssistantFact {
  const source: "auto" | "user" = row.source === "user" ? "user" : "auto";
  const defaultStage: MemoryStage = source === "user" ? "stated" : "observed";
  return {
    id: row.id,
    projectId: row.project_id ?? null,
    text: row.text,
    source,
    area: normalizeMemoryArea(row.area),
    stage: normalizeMemoryStage(row.stage, defaultStage),
    expiresAt: row.expires_at ?? null,
    archiveReason: row.archive_reason ?? null,
    mentionCount: typeof row.mention_count === "number" && row.mention_count > 0 ? row.mention_count : 1,
    sourceMessageId: row.source_message_id ?? null,
    sourceExcerpt: row.source_excerpt ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface VaultEntryRow {
  id: string;
  title: string;
  url: string;
  username: string;
  created_at: string;
  updated_at: string;
  last_used_at: string | null;
}

/**
 * The site of a vault entry as it is kept: scheme and host (and port when it is not the default
 * one) of an http or https address. Anything else, or an address that does not parse, gives an
 * empty string: an entry without a site can then be filled nowhere but by its owner.
 */
export function vaultOrigin(raw: string): string {
  const trimmed = raw.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    if (parsed.username || parsed.password) return "";
    return parsed.origin.toLowerCase();
  } catch {
    return "";
  }
}

function mapVaultEntryRow(row: VaultEntryRow): VaultEntry {
  return {
    id: row.id,
    title: row.title,
    url: row.url,
    username: row.username,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastUsedAt: row.last_used_at,
  };
}

function mapAssistantRuleRow(row: AssistantRuleRow): AssistantRule {
  return {
    id: row.id,
    text: row.text,
    category: normalizeRuleCategory(row.category),
    enabled: row.enabled === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapLearnedSkillRow(row: LearnedSkillRow): LearnedSkill {
  let history: LearnedSkillVersion[] = [];
  try {
    const parsed = JSON.parse(row.history_json);
    if (Array.isArray(parsed)) history = parsed as LearnedSkillVersion[];
  } catch {
    history = [];
  }
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    body: row.body,
    version: row.version,
    history,
    stale: row.stale === 1,
    sourceSessionId: row.source_session_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapApprovalRow(row: ApprovalRow): ApprovalRequest {
  return {
    id: row.id,
    sessionId: row.session_id,
    agentType: row.agent_type as AgentType,
    toolName: row.tool_name,
    description: row.description,
    payloadJson: row.payload_json,
    status: row.status as ApprovalStatus,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  };
}

function mapMissionRow(row: MissionRow): AssistantMission {
  let steps: MissionStep[] = [];
  try {
    const parsed = JSON.parse(row.steps_json);
    if (Array.isArray(parsed)) {
      steps = parsed as MissionStep[];
    }
  } catch {
    steps = [];
  }
  return {
    id: row.id,
    goal: row.goal,
    language: (row.language === "en" ? "en" : "fr") as ResolvedLanguage,
    status: row.status as MissionStatus,
    steps,
    summary: row.summary,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapAssistantFollowUpRow(row: AssistantFollowUpRow): AssistantFollowUp {
  return {
    id: row.id,
    kind: row.kind as AssistantFollowUpKind,
    question: row.question,
    language: (row.language === "en" ? "en" : "fr") as ResolvedLanguage,
    status: row.status as AssistantFollowUpStatus,
    sessionId: row.session_id,
    orderSent: row.order_sent,
    app: row.app,
    typed: row.typed,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapAssistantMessageRow(row: AssistantMessageRow): AssistantMessage {
  let actions: AssistantActionResult[] = [];
  try {
    const parsed = JSON.parse(row.actions_json);
    if (Array.isArray(parsed)) {
      actions = parsed as AssistantActionResult[];
    }
  } catch {
    actions = [];
  }
  return {
    id: row.id,
    role: row.role as "user" | "assistant",
    source: row.source as "voice" | "text" | "autonomous",
    language: (row.language === "en" ? "en" : "fr") as ResolvedLanguage,
    text: row.text,
    speechText: row.speech_text,
    actions,
    missionId: row.mission_id,
    createdAt: row.created_at,
  };
}

const DISCOVERED_ACTIVE_WINDOW_MS = 12 * 60 * 60 * 1000;

/** Runs kept per schedule. */
export const SCHEDULE_RUNS_KEPT = 20;

/** How long after the row of a run its own order may have been stored, for a run read late. */
const OWN_ORDER_DELAY_MS = 2 * 60 * 1000;

/** Case folded and without diacritics, so "Resume" and "résumé" compare equal. */
export function foldSearchText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/**
 * Turns what a person typed into a full-text match expression: every word is a quoted
 * term, so the text is searched as data and never read as search syntax.
 */
export function buildSearchMatch(query: string): string | null {
  const terms = query
    .split(/\s+/)
    .slice(0, 8)
    .map((word) => word.replace(/"/g, "").replace(/^\W+|\W+$/g, ""))
    .filter((word) => word.length > 0)
    .map((word) => `"${word}"`);
  return terms.length > 0 ? terms.join(" ") : null;
}

/** Brings back the markers the interface highlights, then strips the Markdown marks:
    the stored answers of an agent are Markdown and SQLite only cut the excerpt. */
function cleanSnippet(snippet: string): string {
  return plainText(snippet.replace(/\u0001/g, "[[").replace(/\u0002/g, "]]"));
}

function shouldMarkDiscoveredClosed(status: SessionStatus, updatedAt: string): boolean {
  if (status === "running" || status === "waiting_approval") {
    return false;
  }
  if (status === "archived" || status === "completed") {
    return true;
  }
  const ts = Date.parse(updatedAt);
  if (!Number.isFinite(ts)) {
    return true;
  }
  return Date.now() - ts > DISCOVERED_ACTIVE_WINDOW_MS;
}

/**
 * Whether a session read again from its agent, still open, is closed by that reading. A subagent
 * ends inside its parent, whatever its state. A session found finished is closed as it is when
 * discovered finished. A failure or a session at rest is closed once its last change left the
 * active window, as it is when discovered that old.
 */
function closesOnReread(
  status: SessionStatus,
  previousStatus: SessionStatus,
  updatedAt: string,
  child: boolean,
): boolean {
  if (status === "running" || status === "waiting_approval") return false;
  if (child) return true;
  if (status === "completed" || status === "archived") return status !== previousStatus;
  return shouldMarkDiscoveredClosed(status, updatedAt);
}

interface SpecialistRow {
  id: string;
  slug: string;
  name: string;
  domain: string;
  mission: string;
  instructions: string;
  triggers_json: string;
  skills_json: string;
  runtime: string | null;
  model: string;
  tier: string;
  runs: number;
  failures: number;
  cost_usd: number;
  last_run_at: string | null;
  created_from: string;
  retired_at: string | null;
  created_at: string;
  updated_at: string;
}

/** A column of names stored as a JSON array; anything else reads as none. */
const readNameList = readPinnedSkills;

type SubagentRow = Omit<SubagentDefinition, "tools" | "skills" | "available" | "retiredAt" | "createdAt" | "updatedAt"> & {
  tools_json: string;
  skills_json: string;
  available: number;
  retired_at: string | null;
  created_at: string;
  updated_at: string;
};

function mapSubagentRow(row: SubagentRow): SubagentDefinition {
  const { tools_json, skills_json, available, retired_at, created_at, updated_at, ...definition } = row;
  return {
    ...definition,
    tools: JSON.parse(tools_json),
    skills: JSON.parse(skills_json),
    available: Boolean(available),
    retiredAt: retired_at,
    createdAt: created_at,
    updatedAt: updated_at,
  };
}

function mapSpecialistRow(row: SpecialistRow): SpecialistAgent {
  const tier = row.tier as AgentTier;
  return {
    id: row.id,
    name: row.name,
    domain: row.domain,
    mission: row.mission,
    instructions: row.instructions,
    triggers: readNameList(row.triggers_json),
    skills: readNameList(row.skills_json),
    runtime: row.runtime as AgentType | null,
    model: row.model,
    tier: AGENT_TIERS.includes(tier) ? tier : "balanced",
    state: row.retired_at ? "retired" : "standby",
    runs: row.runs,
    failures: row.failures,
    costUsd: row.cost_usd,
    lastRunAt: row.last_run_at,
    createdFrom: row.created_from,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** A specialist as its creation writes it: what it is, before any order. What is left out is empty. */
export interface NewSpecialistInput {
  slug: string;
  name: string;
  domain: string;
  mission?: string;
  instructions?: string;
  triggers?: readonly string[];
  skills?: readonly string[];
  runtime: AgentType | null;
  model?: string;
  tier: AgentTier;
  /** The order that caused it to be written. */
  createdFrom?: string;
  createdAt?: string;
}

export class ThinnyDatabase {
  private readonly db: Database;
  // The mothers whose child the write of an upsert linked again: remembered for the reading,
  // since linkSubagents answers nothing for a link it did not write itself.
  private readonly relinkedMothers = new Set<string>();
  public readonly dbPath: string;
  public readonly marketplace: MarketplaceDatabase;
  public readonly automations: AutomationDatabase;

  constructor(dbPath: string = getDefaultDbPath()) {
    this.dbPath = dbPath;
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new Database(dbPath, { create: true });
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA synchronous = NORMAL;");
    // Sixty-four megabytes of pages kept in memory. The two of the default hold a fraction of a
    // base that already weighs dozens: every listing read its pages back from the disk.
    this.db.exec("PRAGMA cache_size = -65536;");
    this.marketplace = new MarketplaceDatabase(this.db);
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.renameLegacyAssistantMessages();
    this.initSchema();
    this.initProjectColumns();
    this.initSubagentColumns();
    this.automations = new AutomationDatabase(this.db);
    this.initGoalColumns();
    this.initTurnUsageSurvivesDelete();
  }

  /**
   * The messages of the assistant changed table and name of role. A base written before gives its
   * table its name of today once and rewrites the role of each reply. It runs before the schema, so
   * that the schema creates nothing beside the table it renames.
   */
  private renameLegacyAssistantMessages(): void {
    const tables = new Set(
      this.db
        .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((row) => row.name),
    );
    if (!tables.has(LEGACY_MESSAGES_TABLE)) return;
    this.db.transaction(() => {
      // A table of today that holds nothing (an opening that created it before renaming) goes, so
      // that the old one takes its name. One that holds rows is kept: two builds wrote both, and
      // the rows of today win.
      if (tables.has("assistant_messages")) {
        const kept = this.db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM assistant_messages").get()?.n ?? 0;
        if (kept > 0) return;
        this.db.exec("DROP TABLE assistant_messages");
      }
      this.db.exec(LEGACY_MESSAGES_RENAME_SQL);
      this.db.exec(LEGACY_MESSAGES_INDEX_DROP_SQL);
      this.db.query("UPDATE assistant_messages SET role = 'assistant' WHERE role = ?").run(LEGACY_REPLY_ROLE);
    })();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE,
        default_agent TEXT NOT NULL,
        git_branch TEXT,
        skills_json TEXT NOT NULL DEFAULT '{"sources":[],"skills":[]}',
        instructions TEXT NOT NULL DEFAULT '',
        stage_models_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
        project_name TEXT NOT NULL,
        agent_type TEXT NOT NULL,
        model TEXT,
        native_session_id TEXT,
        cwd TEXT NOT NULL,
        worktree_path TEXT,
        title TEXT NOT NULL,
        status TEXT NOT NULL,
        origin TEXT NOT NULL,
        last_summary TEXT NOT NULL DEFAULT '',
        progress_text TEXT,
        last_activity_at TEXT,
        status_since TEXT,
        last_turn_ms INTEGER,
        cost_usd REAL,
        recap_at TEXT,
        mission_id TEXT,
        closed_at TEXT,
        archived_at TEXT,
        pinned_skills TEXT,
        specialist_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_sessions_native
        ON sessions (agent_type, native_session_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_updated
        ON sessions (updated_at DESC);

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        tool_name TEXT,
        tool_input TEXT,
        kind TEXT,
        tool_status TEXT,
        tool_output TEXT,
        tool_call_id TEXT,
        file_paths TEXT,
        duration_ms INTEGER,
        spill_id TEXT,
        spill_bytes INTEGER,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_messages_session_created
        ON messages (session_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS approvals (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        agent_type TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        description TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_approvals_status
        ON approvals (status, created_at DESC);

      CREATE TABLE IF NOT EXISTS missions (
        id TEXT PRIMARY KEY,
        goal TEXT NOT NULL,
        language TEXT NOT NULL,
        status TEXT NOT NULL,
        steps_json TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS assistant_messages (
        id TEXT PRIMARY KEY,
        role TEXT NOT NULL,
        source TEXT NOT NULL,
        language TEXT NOT NULL,
        text TEXT NOT NULL,
        speech_text TEXT,
        actions_json TEXT NOT NULL DEFAULT '[]',
        mission_id TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_assistant_messages_created
        ON assistant_messages (created_at ASC);

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS archive_snapshots (
        session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
        snapshot_json TEXT NOT NULL,
        archived_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS spills (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        message_id TEXT,
        content TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_spills_session
        ON spills (session_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS session_goals (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL UNIQUE REFERENCES sessions(id) ON DELETE CASCADE,
        objective TEXT NOT NULL,
        phase TEXT NOT NULL,
        blocked_code TEXT,
        blocked_message TEXT,
        rounds_started INTEGER NOT NULL DEFAULT 0,
        max_rounds INTEGER NOT NULL DEFAULT 10,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS turn_usage (
        id TEXT PRIMARY KEY,
        session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
        input_tokens INTEGER NOT NULL,
        output_tokens INTEGER NOT NULL,
        cache_read_tokens INTEGER NOT NULL DEFAULT 0,
        cache_write_tokens INTEGER NOT NULL DEFAULT 0,
        cost_usd REAL,
        model TEXT,
        created_at TEXT NOT NULL,
        deleted_title TEXT,
        deleted_agent_type TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_turn_usage_session
        ON turn_usage (session_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS session_tombstones (
        agent_type TEXT NOT NULL,
        native_session_id TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        deleted_at TEXT NOT NULL,
        PRIMARY KEY (agent_type, native_session_id)
      );

      CREATE TABLE IF NOT EXISTS schedules (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        prompt TEXT NOT NULL,
        agent_type TEXT NOT NULL,
        project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
        cwd TEXT,
        timing_json TEXT NOT NULL,
        target TEXT NOT NULL DEFAULT 'reuse',
        enabled INTEGER NOT NULL DEFAULT 1,
        only_when_changed INTEGER NOT NULL DEFAULT 0,
        last_output_hash TEXT,
        session_id TEXT,
        last_run_at TEXT,
        next_run_at TEXT,
        run_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS project_actions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        details TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'todo',
        stage TEXT,
        branch TEXT,
        session_id TEXT,
        position INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        done_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_project_actions_open ON project_actions (project_id, status, position);

      CREATE TABLE IF NOT EXISTS schedule_runs (
        id TEXT PRIMARY KEY,
        schedule_id TEXT NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
        scheduled_for TEXT NOT NULL,
        session_id TEXT,
        status TEXT NOT NULL,
        reason TEXT,
        error TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_schedule_runs_schedule
        ON schedule_runs (schedule_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS schedule_proposals (
        id TEXT PRIMARY KEY,
        schedule_id TEXT NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
        run_id TEXT,
        source TEXT NOT NULL,
        title TEXT NOT NULL,
        why TEXT NOT NULL DEFAULT '',
        order_text TEXT NOT NULL DEFAULT '',
        acceptance_json TEXT NOT NULL DEFAULT '[]',
        verify_command TEXT,
        patch_json TEXT,
        state TEXT NOT NULL,
        session_id TEXT,
        created_at TEXT NOT NULL,
        decided_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_schedule_proposals_schedule
        ON schedule_proposals (schedule_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS routine_wakes (
        run_id TEXT PRIMARY KEY,
        schedule_id TEXT NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
        session_id TEXT NOT NULL,
        at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_routine_wakes_schedule
        ON routine_wakes (schedule_id);

      CREATE TABLE IF NOT EXISTS schema_flags (
        flag TEXT PRIMARY KEY
      );

      CREATE TABLE IF NOT EXISTS assistant_facts (
        id TEXT PRIMARY KEY,
        project_id TEXT,
        text TEXT NOT NULL,
        folded TEXT NOT NULL UNIQUE,
        source TEXT NOT NULL,
        area TEXT NOT NULL DEFAULT 'about',
        stage TEXT NOT NULL DEFAULT 'observed',
        expires_at TEXT,
        archive_reason TEXT,
        mention_count INTEGER NOT NULL DEFAULT 1,
        source_message_id TEXT,
        source_excerpt TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS assistant_rules (
        id TEXT PRIMARY KEY,
        text TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'approval',
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS learned_skills (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        history_json TEXT NOT NULL DEFAULT '[]',
        stale INTEGER NOT NULL DEFAULT 0,
        source_session_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS vault_entries (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        url TEXT NOT NULL DEFAULT '',
        username TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_used_at TEXT
      );

      CREATE TABLE IF NOT EXISTS subagents (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        instructions TEXT NOT NULL DEFAULT '',
        tools_json TEXT NOT NULL DEFAULT '[]',
        model TEXT NOT NULL DEFAULT '',
        skills_json TEXT NOT NULL DEFAULT '[]',
        source TEXT NOT NULL DEFAULT '',
        available INTEGER NOT NULL DEFAULT 1,
        retired_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS specialists (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        domain TEXT NOT NULL,
        mission TEXT NOT NULL DEFAULT '',
        instructions TEXT NOT NULL DEFAULT '',
        triggers_json TEXT NOT NULL DEFAULT '[]',
        skills_json TEXT NOT NULL DEFAULT '[]',
        runtime TEXT,
        model TEXT NOT NULL DEFAULT '',
        tier TEXT NOT NULL DEFAULT 'balanced',
        runs INTEGER NOT NULL DEFAULT 0,
        failures INTEGER NOT NULL DEFAULT 0,
        cost_usd REAL NOT NULL DEFAULT 0,
        last_run_at TEXT,
        created_from TEXT NOT NULL DEFAULT '',
        retired_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_specialists_retired
        ON specialists (retired_at, last_run_at DESC);

      CREATE TABLE IF NOT EXISTS remote_devices (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        last_seen_at TEXT,
        revoked_at TEXT
      );

      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL REFERENCES remote_devices(id) ON DELETE CASCADE,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        created_at TEXT NOT NULL,
        last_success_at TEXT,
        last_failure_at TEXT
      );

      CREATE TABLE IF NOT EXISTS tts_voices (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        language TEXT NOT NULL,
        seed INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS assistant_followups (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        question TEXT NOT NULL,
        language TEXT NOT NULL,
        status TEXT NOT NULL,
        session_id TEXT,
        order_sent TEXT,
        app TEXT,
        typed TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
        content,
        content='messages',
        content_rowid='rowid',
        tokenize = 'unicode61 remove_diacritics 2'
      );

      CREATE TRIGGER IF NOT EXISTS messages_fts_insert AFTER INSERT ON messages BEGIN
        INSERT INTO messages_fts (rowid, content) VALUES (new.rowid, new.content);
      END;

      CREATE TRIGGER IF NOT EXISTS messages_fts_delete AFTER DELETE ON messages BEGIN
        INSERT INTO messages_fts (messages_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
      END;

      CREATE TRIGGER IF NOT EXISTS messages_fts_update AFTER UPDATE OF content ON messages BEGIN
        INSERT INTO messages_fts (messages_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
        INSERT INTO messages_fts (rowid, content) VALUES (new.rowid, new.content);
      END;
    `);

    // First opening with the full-text index: it indexes the transcripts already stored.
    // Later openings fail on the flag's primary key and leave the index to the triggers.
    try {
      this.db.query("INSERT INTO schema_flags (flag) VALUES ('messages_fts_built')").run();
      this.db.query("INSERT INTO messages_fts (messages_fts) VALUES ('rebuild')").run();
    } catch {
      // Index already built.
    }

    // First opening after the fix: a session of an agent that finished after it was discovered
    // stayed open for good. It is closed as it would have been. Later openings fail on the flag.
    try {
      this.db.query("INSERT INTO schema_flags (flag) VALUES ('discovered_finished_closed')").run();
      this.db
        .query(
          `UPDATE sessions
           SET closed_at = updated_at
           WHERE origin = 'discovered' AND closed_at IS NULL
             AND (status = 'completed' OR status = 'archived')`,
        )
        .run();
    } catch {
      // Already done.
    }

    // Safe additive migrations for existing databases
    const sessionMigrations = [
      "ALTER TABLE sessions ADD COLUMN progress_text TEXT",
      "ALTER TABLE sessions ADD COLUMN last_activity_at TEXT",
      "ALTER TABLE sessions ADD COLUMN status_since TEXT",
      "ALTER TABLE sessions ADD COLUMN last_turn_ms INTEGER",
      "ALTER TABLE sessions ADD COLUMN cost_usd REAL",
      "ALTER TABLE sessions ADD COLUMN recap_at TEXT",
      "ALTER TABLE sessions ADD COLUMN model TEXT",
      "ALTER TABLE sessions ADD COLUMN pinned_skills TEXT",
      "ALTER TABLE messages ADD COLUMN kind TEXT",
      "ALTER TABLE messages ADD COLUMN tool_status TEXT",
      "ALTER TABLE messages ADD COLUMN tool_output TEXT",
      "ALTER TABLE messages ADD COLUMN tool_call_id TEXT",
      "ALTER TABLE messages ADD COLUMN file_paths TEXT",
      "ALTER TABLE messages ADD COLUMN duration_ms INTEGER",
      "ALTER TABLE messages ADD COLUMN spill_id TEXT",
      "ALTER TABLE messages ADD COLUMN spill_bytes INTEGER",
      "ALTER TABLE schedule_runs ADD COLUMN reason TEXT",
      "ALTER TABLE assistant_facts ADD COLUMN area TEXT NOT NULL DEFAULT 'about'",
      "ALTER TABLE assistant_facts ADD COLUMN stage TEXT NOT NULL DEFAULT 'observed'",
      "ALTER TABLE assistant_facts ADD COLUMN expires_at TEXT",
      "ALTER TABLE assistant_facts ADD COLUMN archive_reason TEXT",
      "ALTER TABLE assistant_facts ADD COLUMN mention_count INTEGER NOT NULL DEFAULT 1",
      "ALTER TABLE assistant_facts ADD COLUMN source_message_id TEXT",
      "ALTER TABLE assistant_facts ADD COLUMN source_excerpt TEXT",
      "ALTER TABLE schedules ADD COLUMN only_when_changed INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE schedules ADD COLUMN last_output_hash TEXT",
      "ALTER TABLE sessions ADD COLUMN specialist_id TEXT",
      "ALTER TABLE sessions ADD COLUMN diagnosis_json TEXT",
      "ALTER TABLE sessions ADD COLUMN title_source TEXT",
      "ALTER TABLE schedule_runs ADD COLUMN ended_at TEXT",
      "ALTER TABLE schedule_runs ADD COLUMN end TEXT",
      "ALTER TABLE schedule_runs ADD COLUMN report_html TEXT",
      "ALTER TABLE schedule_runs ADD COLUMN recap TEXT",
      "ALTER TABLE schedule_runs ADD COLUMN answer TEXT",
      "ALTER TABLE schedule_runs ADD COLUMN pending_json TEXT",
      "ALTER TABLE schedule_runs ADD COLUMN wakes INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE schedule_runs ADD COLUMN unchanged INTEGER NOT NULL DEFAULT 0",
    ];
    for (const sql of sessionMigrations) {
      try {
        this.db.exec(sql);
      } catch {
        // Column already exists
      }
    }

    // First opening after the fix: each row written before says who wrote its title from the
    // shape of that title. Later openings fail on the flag.
    try {
      this.db.query(`INSERT INTO schema_flags (flag) VALUES ('session_title_source')`).run();
      const rows = this.db
        .query<Pick<SessionRow, "id" | "origin" | "agent_type" | "title">, []>(
          `SELECT id, origin, agent_type, title FROM sessions WHERE title_source IS NULL`,
        )
        .all();
      const write = this.db.query(`UPDATE sessions SET title_source = ? WHERE id = ?`);
      for (const row of rows) {
        const source = legacyTitleSource(row.origin, row.agent_type, row.title);
        write.run(source, row.id);
      }
    } catch {
      // Already done.
    }
  }

  /**
   * A row of usage went with its session (a cascade). It now stays when the owner deletes the
   * session, under the name the session had, so the figures of the usage do not fall. A base
   * written before has its table rebuilt once, rows kept.
   */
  private initTurnUsageSurvivesDelete(): void {
    const cascades = this.db
      .query<{ on_delete: string }, []>("PRAGMA foreign_key_list(turn_usage)")
      .all()
      .some((row) => row.on_delete === "CASCADE");
    if (cascades) {
      this.db.transaction(() => {
        this.db
          .query(
            "CREATE TABLE turn_usage_kept (id TEXT PRIMARY KEY, session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL, input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL, cache_read_tokens INTEGER NOT NULL DEFAULT 0, cache_write_tokens INTEGER NOT NULL DEFAULT 0, cost_usd REAL, model TEXT, created_at TEXT NOT NULL, deleted_title TEXT, deleted_agent_type TEXT)",
          )
          .run();
        this.db
          .query(
            "INSERT INTO turn_usage_kept (id, session_id, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, model, created_at) SELECT id, session_id, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, model, created_at FROM turn_usage",
          )
          .run();
        this.db.query("DROP TABLE turn_usage").run();
        this.db.query("ALTER TABLE turn_usage_kept RENAME TO turn_usage").run();
        this.db.query("CREATE INDEX IF NOT EXISTS idx_turn_usage_session ON turn_usage (session_id, created_at ASC)").run();
      })();
    }
    try {
      this.db.exec("ALTER TABLE turn_usage ADD COLUMN deleted_title TEXT");
    } catch {
      // Column already exists
    }
    try {
      this.db.exec("ALTER TABLE turn_usage ADD COLUMN deleted_agent_type TEXT");
    } catch {
      // Column already exists
    }
  }

  public close(): void {
    this.db.close();
  }

  /**
   * Columns added for the projects (`skills_json`, `production_branch`, `instructions`,
   * `stage_models_json`) and the project of a fact (`assistant_facts.project_id`). Each statement
   * is tried on its own, since it fails on a base that already holds the column; the index comes
   * last, once its column is there whoever added it.
   */
  private initProjectColumns(): void {
    try {
      this.db
        .query("ALTER TABLE projects ADD COLUMN skills_json TEXT NOT NULL DEFAULT '{\"sources\":[],\"skills\":[]}'")
        .run();
    } catch {
      // Column already exists
    }
    try {
      this.db.query("ALTER TABLE assistant_facts ADD COLUMN project_id TEXT").run();
    } catch {
      // Column already exists
    }
    try {
      this.db.query("ALTER TABLE projects ADD COLUMN production_branch TEXT").run();
    } catch {
      // Column already exists
    }
    try {
      this.db.query("ALTER TABLE projects ADD COLUMN instructions TEXT NOT NULL DEFAULT ''").run();
    } catch {
      // Column already exists
    }
    try {
      this.db.query("ALTER TABLE projects ADD COLUMN stage_models_json TEXT NOT NULL DEFAULT '{}'").run();
    } catch {
      // Column already exists
    }
    try {
      this.db.query("ALTER TABLE projects ADD COLUMN business_logic TEXT NOT NULL DEFAULT ''").run();
    } catch {
      // Column already exists
    }
    try {
      this.db.query("ALTER TABLE projects ADD COLUMN data_schema TEXT NOT NULL DEFAULT ''").run();
    } catch {
      // Column already exists
    }
    try {
      this.db.query("ALTER TABLE projects ADD COLUMN links_json TEXT").run();
    } catch {
      // Column already exists
    }
    this.db
      .query("CREATE INDEX IF NOT EXISTS idx_assistant_facts_project ON assistant_facts (project_id, updated_at DESC)")
      .run();
  }

  /** Adds the optional goal and schedule fields to existing databases. */
  private initGoalColumns(): void {
    const goals = new Set(this.db.query<{ name: string }, []>("PRAGMA table_info(session_goals)").all().map(({ name }) => name));
    if (!goals.has("verify_command")) this.db.exec("ALTER TABLE session_goals ADD COLUMN verify_command TEXT");
    if (!goals.has("max_cost_usd")) this.db.exec("ALTER TABLE session_goals ADD COLUMN max_cost_usd REAL");
    if (!goals.has("max_minutes")) this.db.exec("ALTER TABLE session_goals ADD COLUMN max_minutes INTEGER");
    if (!goals.has("started_at")) this.db.exec("ALTER TABLE session_goals ADD COLUMN started_at TEXT");
    if (!goals.has("requires_cost_telemetry")) this.db.exec("ALTER TABLE session_goals ADD COLUMN requires_cost_telemetry INTEGER NOT NULL DEFAULT 0");
    const schedules = this.db.query<{ name: string }, []>("PRAGMA table_info(schedules)").all();
    if (!schedules.some(({ name }) => name === "goal_json")) this.db.exec("ALTER TABLE schedules ADD COLUMN goal_json TEXT");
  }

  /**
   * The columns of the subagents: on a session the parent it names (`parent_native_id`), the
   * mother ThinnyTT knows (`parent_session_id`), the definition and the task of its launch, and on
   * a message the child it launched. Each statement is tried on its own, since it fails on a base
   * that already holds the column; the index comes last, once its column is there whoever added it.
   */
  private initSubagentColumns(): void {
    for (const sql of [
      "ALTER TABLE sessions ADD COLUMN parent_native_id TEXT",
      "ALTER TABLE sessions ADD COLUMN parent_session_id TEXT",
      "ALTER TABLE sessions ADD COLUMN subagent_type TEXT",
      "ALTER TABLE sessions ADD COLUMN subagent_task TEXT",
      "ALTER TABLE messages ADD COLUMN child_native_id TEXT",
    ]) {
      try {
        this.db.query(sql).run();
      } catch {
        // Column already exists
      }
    }
    // Nothing prunes this table: a row per mother ever read, her version replaced at each reading.
    this.db
      .query(
        "CREATE TABLE IF NOT EXISTS subagent_reads (agent_type TEXT NOT NULL, mother_native_id TEXT NOT NULL, read_version TEXT NOT NULL, PRIMARY KEY (agent_type, mother_native_id))",
      )
      .run();
    this.db.query("CREATE INDEX IF NOT EXISTS idx_sessions_parent ON sessions(parent_session_id)").run();
    // The last activity of a project is read from its sessions each time one of its records is read:
    // the index keeps that read to the sessions of the project alone, never the whole table.
    this.db.query("CREATE INDEX IF NOT EXISTS idx_sessions_project ON sessions(project_id)").run();
  }

  // Projects

  public listProjects(): ProjectRecord[] {
    const rows = this.db
      .query<ProjectRow, []>("SELECT * FROM projects ORDER BY updated_at DESC, name ASC")
      .all();
    // The last move of the sessions of each project that has some, read in one round for the list:
    // the moment a session last moved when it is known, else the last change of that session.
    const last = new Map<string, string>();
    const activity = this.db
      .query<{ project_id: string; last_at: string }, []>(
        "SELECT project_id, MAX(COALESCE(last_activity_at, updated_at, created_at)) AS last_at FROM sessions WHERE project_id IS NOT NULL GROUP BY project_id",
      )
      .all();
    for (const hit of activity) last.set(hit.project_id, hit.last_at);
    return rows.map((row) => mapProjectRow(row, last.get(row.id) ?? null));
  }

  /** The last move of the sessions of one project. Null when it has none. */
  private lastSessionActivity(projectId: string): string | null {
    const hit = this.db
      .query<{ last_at: string | null }, [string]>(
        "SELECT MAX(COALESCE(last_activity_at, updated_at, created_at)) AS last_at FROM sessions WHERE project_id = ?",
      )
      .get(projectId);
    return hit?.last_at ?? null;
  }

  public getProject(id: string): ProjectRecord | null {
    const row = this.db
      .query<ProjectRow, [string]>("SELECT * FROM projects WHERE id = ?")
      .get(id);
    return row ? mapProjectRow(row, this.lastSessionActivity(row.id)) : null;
  }

  public getProjectByPath(projectPath: string): ProjectRecord | null {
    const row = this.db
      .query<ProjectRow, [string]>("SELECT * FROM projects WHERE path = ?")
      .get(projectPath);
    return row ? mapProjectRow(row, this.lastSessionActivity(row.id)) : null;
  }

  public findProjectByNameOrPath(query: string): ProjectRecord | null {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return null;
    const all = this.listProjects();

    const normalize = (s: string) =>
      s
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "");

    const normQuery = normalize(trimmed);

    // Known French/English STT mishearings of "ThinnyTT"
    const thinnyAliases = new Set([
      "thinnytt",
      "thinny",
      "thinytt",
      "tinytt",
      "tinitt",
      "tinite",
      "tinity",
      "dignite",
      "trinite",
      "finitt",
      "tt",
    ]);
    if (thinnyAliases.has(normQuery)) {
      const thinny = all.find((p) => normalize(p.name) === "thinnytt");
      if (thinny) return thinny;
    }

    const exact = all.find(
      (p) =>
        p.name.toLowerCase() === trimmed ||
        p.path.toLowerCase() === trimmed ||
        normalize(p.name) === normQuery,
    );
    if (exact) return exact;
    return (
      all.find(
        (p) =>
          p.name.toLowerCase().includes(trimmed) ||
          trimmed.includes(p.name.toLowerCase()) ||
          (normQuery.length >= 2 && normalize(p.name).includes(normQuery)) ||
          p.path.toLowerCase().endsWith("/" + trimmed),
      ) ?? null
    );
  }

  public upsertProject(input: {
    id?: string;
    name: string;
    path: string;
    defaultAgent: AgentType;
    gitBranch: string | null;
  }): ProjectRecord {
    const existing = this.getProjectByPath(input.path);
    const now = new Date().toISOString();
    if (existing) {
      this.db
        .query(
          `UPDATE projects
           SET name = ?, default_agent = ?, git_branch = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(input.name, input.defaultAgent, input.gitBranch, now, existing.id);
      return this.getProject(existing.id)!;
    }

    const id = input.id ?? crypto.randomUUID();
    this.db
      .query(
        `INSERT INTO projects (id, name, path, default_agent, git_branch, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.name, input.path, input.defaultAgent, input.gitBranch, now, now);
    return this.getProject(id)!;
  }

  public deleteProject(id: string): boolean {
    // What was kept about the project goes with it: its facts are about nothing else.
    this.db.query("DELETE FROM assistant_facts WHERE project_id = ?").run(id);
    const result = this.db.query("DELETE FROM projects WHERE id = ?").run(id);
    return result.changes > 0;
  }

  /** Every action of a project, by column then place. */
  public listProjectActions(projectId: string): ProjectAction[] {
    const rows = this.db
      .query("SELECT * FROM project_actions WHERE project_id = ? ORDER BY CASE status WHEN 'todo' THEN 0 WHEN 'doing' THEN 1 WHEN 'review' THEN 2 ELSE 3 END, position")
      .all(projectId) as ProjectActionRow[];
    return rows.map(mapActionRow);
  }

  public getProjectAction(id: string): ProjectAction | null {
    const row = this.db.query("SELECT * FROM project_actions WHERE id = ?").get(id) as ProjectActionRow | null;
    return row ? mapActionRow(row) : null;
  }

  /** Creates an action at the end of its column. */
  public createProjectAction(input: NewProjectActionInput): ProjectAction {
    const at = new Date().toISOString();
    const id = input.id ?? crypto.randomUUID();
    const status = input.status ?? "todo";
    const position = input.position ?? nextPosition(this.listProjectActions(input.projectId), status);
    this.db
      .query(
        "INSERT INTO project_actions (id, project_id, title, details, status, stage, branch, session_id, position, created_at, updated_at, done_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(id, input.projectId, input.title, input.details ?? "", status, input.stage ?? null, input.branch ?? null, input.sessionId ?? null, position, input.createdAt ?? at, at, input.doneAt ?? null);
    return this.getProjectAction(id)!;
  }

  /** Changes what an action is: never its session nor its column. A key left out is left as it is. */
  public updateProjectAction(
    id: string,
    patch: { title?: string; details?: string; stage?: WorkStage | null | undefined; branch?: string | null | undefined },
  ): ProjectAction | null {
    const current = this.getProjectAction(id);
    if (!current) return null;
    this.db
      .query("UPDATE project_actions SET title = ?, details = ?, stage = ?, branch = ?, updated_at = ? WHERE id = ?")
      .run(
        patch.title ?? current.title,
        patch.details ?? current.details,
        patch.stage === undefined ? current.stage : patch.stage,
        patch.branch === undefined ? current.branch : patch.branch,
        new Date().toISOString(),
        id,
      );
    return this.getProjectAction(id);
  }

  /** Writes the actions an alignment or a move changed. */
  public saveProjectActions(actions: readonly ProjectAction[]): void {
    const write = this.db.query("UPDATE project_actions SET status = ?, position = ?, session_id = ?, done_at = ?, updated_at = ? WHERE id = ?");
    for (const action of actions) write.run(action.status, action.position, action.sessionId, action.doneAt, action.updatedAt, action.id);
  }

  public deleteProjectAction(id: string): boolean {
    return this.db.query("DELETE FROM project_actions WHERE id = ?").run(id).changes > 0;
  }

  /** Sets what a project works with in the skill base. Nothing chosen: the whole base. */
  public setProjectSkills(id: string, skills: ProjectSkillScope): ProjectRecord | null {
    const result = this.db
      .query("UPDATE projects SET skills_json = ?, updated_at = ? WHERE id = ?")
      .run(JSON.stringify(normalizeProjectSkills(skills)), new Date().toISOString(), id);
    return result.changes > 0 ? this.getProject(id) : null;
  }

  /** Fixes the reference of production of a project; null returns to the reference found by itself. */
  public setProjectProductionBranch(id: string, productionBranch: string | null): ProjectRecord | null {
    const result = this.db
      .query("UPDATE projects SET production_branch = ?, updated_at = ? WHERE id = ?")
      .run(productionBranch, new Date().toISOString(), id);
    return result.changes > 0 ? this.getProject(id) : null;
  }

  /** Writes what the owner wrote on how to work in the project. */
  public setProjectInstructions(id: string, instructions: string): ProjectRecord | null {
    // A slice in UTF-16 units can halve a character: the ceiling counts code points instead.
    this.db
      .query("UPDATE projects SET instructions = ?, updated_at = ? WHERE id = ?")
      .run(Array.from(instructions).slice(0, PROJECT_INSTRUCTIONS_MAX).join(""), new Date().toISOString(), id);
    return this.getProject(id);
  }

  /** Writes the model each tool starts with for each stage on the project. */
  public setProjectStageModels(id: string, models: StageModels): ProjectRecord | null {
    this.db
      .query("UPDATE projects SET stage_models_json = ?, updated_at = ? WHERE id = ?")
      .run(JSON.stringify(models), new Date().toISOString(), id);
    return this.getProject(id);
  }

  /** Writes the addresses the project is reached at. One without an id is given one before the write; none left, the column is emptied. */
  public setProjectLinks(id: string, links: readonly ProjectLink[]): ProjectRecord | null {
    const kept = links.map((link) => ({ ...link, id: link.id || crypto.randomUUID() }));
    this.db
      .query("UPDATE projects SET links_json = ?, updated_at = ? WHERE id = ?")
      .run(kept.length > 0 ? JSON.stringify(kept) : null, new Date().toISOString(), id);
    return this.getProject(id);
  }

  /** Writes what the project does (its business logic) or its schema. The column is part of one of two statements, never a value. */
  public setProjectKnowledge(id: string, part: KnowledgePart, text: string): ProjectRecord | null {
    // A slice in UTF-16 units can halve a character: the ceiling counts code points instead.
    const kept = Array.from(text).slice(0, PROJECT_KNOWLEDGE_MAX).join("");
    const at = new Date().toISOString();
    const write =
      part === "businessLogic"
        ? this.db.query("UPDATE projects SET business_logic = ?, updated_at = ? WHERE id = ?")
        : this.db.query("UPDATE projects SET data_schema = ?, updated_at = ? WHERE id = ?");
    write.run(kept, at, id);
    return this.getProject(id);
  }

  // Sessions

  public listSessions(filters: SessionListFilters = {}): SessionRecord[] {
    const conditions: string[] = [];
    const params: (string | number)[] = [];

    if (filters.activeOnly) {
      conditions.push("status != 'archived' AND archived_at IS NULL AND closed_at IS NULL");
    }
    if (filters.archived === true) {
      conditions.push("(status = 'archived' OR archived_at IS NOT NULL)");
    } else if (filters.archived === false) {
      conditions.push("status != 'archived' AND archived_at IS NULL");
    }
    if (filters.projectId) {
      conditions.push("project_id = ?");
      params.push(filters.projectId);
    }
    if (filters.agentType) {
      conditions.push("agent_type = ?");
      params.push(filters.agentType);
    }
    if (filters.subagents !== "show") {
      conditions.push("parent_native_id IS NULL");
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    // Sessions touched in the same millisecond are told apart by their row: the last one written comes first.
    const sql = `SELECT * FROM sessions ${whereClause} ORDER BY updated_at DESC, rowid DESC`;
    const rows = this.db.query<SessionRow, (string | number)[]>(sql).all(...params);
    // The subagents of each session, counted in one pass: a session without any reads 0.
    const counts = new Map(
      this.db
        .query<{ parent: string; total: number }, []>(
          "SELECT parent_session_id AS parent, COUNT(*) AS total FROM sessions WHERE parent_session_id IS NOT NULL GROUP BY parent_session_id",
        )
        .all()
        .map((row) => [row.parent, row.total] as const),
    );
    return rows.map((row) => {
      const record = mapSessionRow(row);
      return { ...record, subagentCount: counts.get(record.id) ?? 0 };
    });
  }

  /**
   * The main session that ended `completed` or `error` the most recently, or null. A narrow read:
   * the glance keeps one row and never loads the hundreds of closed sessions. The moment of the
   * end is the one the session entered its final state, as the Slime reads it.
   */
  public lastFinishedMainSession(): SessionRecord | null {
    const row = this.db
      .query<SessionRow, []>(
        "SELECT * FROM sessions WHERE status IN ('completed', 'error') AND parent_native_id IS NULL ORDER BY COALESCE(status_since, updated_at) DESC, rowid DESC LIMIT 1",
      )
      .get();
    return row ? mapSessionRow(row) : null;
  }

  /**
   * The sessions read from an agent that still carry a placeholder for a title, not archived and
   * changed since the given date, the newest first: the ones a title is written for. A subagent
   * is never asked for: its title is the brief its mother gave it.
   */
  public listSessionsToTitle(changedSince: string): SessionRecord[] {
    return this.db
      .query<SessionRow, [string]>(
        `SELECT * FROM sessions
         WHERE origin = 'discovered' AND title_source = 'placeholder' AND archived_at IS NULL AND parent_native_id IS NULL AND updated_at >= ?
         ORDER BY updated_at DESC, rowid DESC`,
      )
      .all(changedSince)
      .map(mapSessionRow);
  }

  /**
   * The record of a session with its subagents counted: one indexed count by the parent it names
   * (`idx_sessions_parent` covers it). A session without a child reads 0.
   */
  private readWithSubagentCount(record: SessionRecord): SessionRecord {
    const counted = this.db
      .query<{ total: number }, [string]>("SELECT COUNT(*) AS total FROM sessions WHERE parent_session_id = ?")
      .get(record.id);
    return { ...record, subagentCount: counted?.total ?? 0 };
  }

  public getSession(id: string): SessionRecord | null {
    const row = this.db
      .query<SessionRow, [string]>("SELECT * FROM sessions WHERE id = ?")
      .get(id);
    return row ? this.readWithSubagentCount(mapSessionRow(row)) : null;
  }

  public getSessionByNativeId(agentType: AgentType, nativeSessionId: string): SessionRecord | null {
    const row = this.db
      .query<SessionRow, [string, string]>(
        "SELECT * FROM sessions WHERE agent_type = ? AND native_session_id = ? LIMIT 1",
      )
      .get(agentType, nativeSessionId);
    return row ? this.readWithSubagentCount(mapSessionRow(row)) : null;
  }

  public createSession(input: {
    id?: string;
    projectId: string | null;
    projectName: string;
    agentType: AgentType;
    model?: string | null;
    nativeSessionId?: string | null;
    cwd: string;
    worktreePath?: string | null;
    title: string;
    /** Who wrote the title. Untold, the daemon wrote it for a session it runs, and an agent left a placeholder. */
    titleSource?: SessionTitleSource;
    status?: SessionStatus;
    origin?: SessionOrigin;
    lastSummary?: string;
    progressText?: string | null;
    lastActivityAt?: string | null;
    missionId?: string | null;
    closedAt?: string | null;
    archivedAt?: string | null;
    /** The id of the session this one is a subagent of, in the store of its agent. Null unless told. */
    parentNativeId?: string | null;
    /** The session this one is a subagent of, when ThinnyTT already knows it. Null unless told. */
    parentSessionId?: string | null;
    /** The definition the agent used to launch this subagent. */
    subagentType?: string | null;
    /** What the agent asked of this subagent, in its words. */
    subagentTask?: string | null;
    createdAt?: string;
    updatedAt?: string;
  }): SessionRecord {
    const now = new Date().toISOString();
    const id = input.id ?? crypto.randomUUID();
    const createdAt = input.createdAt ?? now;
    const updatedAt = input.updatedAt ?? now;
    const lastActivityAt = input.lastActivityAt !== undefined ? input.lastActivityAt : updatedAt;
    const titleSource = input.titleSource ?? (input.origin === "discovered" ? "placeholder" : "daemon");

    this.db
      .query(
        `INSERT INTO sessions (
          id, project_id, project_name, agent_type, model, native_session_id,
          cwd, worktree_path, title, title_source, status, origin,
          last_summary, progress_text, last_activity_at, status_since, mission_id, closed_at, archived_at,
          parent_native_id, parent_session_id, subagent_type, subagent_task,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.projectId,
        input.projectName,
        input.agentType,
        input.model ?? null,
        input.nativeSessionId ?? null,
        input.cwd,
        input.worktreePath ?? null,
        input.title,
        titleSource,
        input.status ?? "idle",
        input.origin ?? "managed",
        input.lastSummary ?? "",
        input.progressText ?? null,
        lastActivityAt,
        updatedAt,
        input.missionId ?? null,
        input.closedAt ?? null,
        input.archivedAt ?? null,
        input.parentNativeId ?? null,
        input.parentSessionId ?? null,
        input.subagentType ?? null,
        input.subagentTask ?? null,
        createdAt,
        updatedAt,
      );

    return this.getSession(id)!;
  }

  public upsertDiscoveredSession(input: UpsertDiscoveredSessionInput): SessionRecord {
    const existing = this.getSessionByNativeId(input.agentType, input.nativeSessionId);
    if (!existing) {
      const created = this.createSession({
        projectId: input.projectId,
        projectName: input.projectName,
        agentType: input.agentType,
        nativeSessionId: input.nativeSessionId,
        cwd: input.cwd,
        title: input.title,
        titleSource: input.titleSource,
        status: input.status,
        origin: "discovered",
        lastSummary: input.lastSummary,
        progressText: null,
        lastActivityAt: input.updatedAt,
        parentNativeId: input.parentNativeId ?? null,
        subagentType: input.subagentType ?? null,
        subagentTask: input.subagentTask ?? null,
        closedAt:
          closesOnReread(input.status, input.status, input.updatedAt, input.child === true) ||
          shouldMarkDiscoveredClosed(input.status, input.updatedAt)
            ? input.updatedAt
            : null,
        archivedAt: input.archivedAt,
        createdAt: input.createdAt,
        updatedAt: input.updatedAt,
      });
      // A session its agent left in error gets its cause read from the words of the agent.
      const diagnosis = input.status === "error" ? readFailure(input.lastSummary) : null;
      return diagnosis ? (this.setSessionDiagnosis(created.id, diagnosis) ?? created) : created;
    }

    // Preserve user archive choices. A state of work is kept against a reading that cannot see
    // one: only the reading of an agent that saw whether a turn runs may end it.
    const keepsItsWork =
      existing.status === "waiting_approval" ||
      (existing.status === "running" && input.workObserved !== true);
    // A failure ThinnyTT raised on a session it runs itself stays until the owner acts on it
    // (Retry, a new order): the reading of an agent that sees no state of work would wipe it
    // half a minute later, and the Retry action with it. A session found finished, archived, or
    // at work in its own agent moves on.
    const keepsFailure =
      existing.origin !== "discovered" && existing.status === "error" && input.status === "idle";
    const nextStatus =
      existing.status === "archived" || keepsItsWork || keepsFailure ? existing.status : input.status;
    // The date of the status moves when the status changes, and only then.
    const nextStatusSince =
      nextStatus !== existing.status ? new Date().toISOString() : (existing.statusSince ?? null);
    const nextArchivedAt = existing.archivedAt ?? input.archivedAt;
    const nextUpdatedAt = input.updatedAt > existing.updatedAt ? input.updatedAt : existing.updatedAt;
    // A session of an agent found at work is open again, whoever closed it: a session at work is
    // what its owner asked to see. Otherwise a session of an agent that the owner left open is
    // closed when the reading finds it finished, when it is a subagent, or when it left the active
    // window. A session ThinnyTT started itself waits for the owner.
    const atWork = input.workObserved === true && nextStatus === "running";
    const nextClosedAt = atWork
      ? null
      : existing.closedAt ??
        (existing.origin === "discovered" &&
        closesOnReread(nextStatus, existing.status, nextUpdatedAt, input.child === true)
          ? new Date().toISOString()
          : null);
    const nextLastActivityAt =
      !existing.lastActivityAt || nextUpdatedAt > existing.lastActivityAt
        ? nextUpdatedAt
        : existing.lastActivityAt;
    const nextSummary = input.lastSummary || existing.lastSummary;
    // The title follows what the reading brings when the one held gives way to it: a session
    // ThinnyTT runs keeps the title it was given, and so does a session its owner named since.
    const readSource: SessionTitleSource = input.titleSource ?? "placeholder";
    const keepsTitle = existing.origin !== "discovered" || !titleGivesWay(existing.titleSource, readSource);
    const nextTitle = keepsTitle ? existing.title : input.title;
    const nextTitleSource = keepsTitle ? existing.titleSource : readSource;
    // A session its agent left in error gets its cause read from the words of the agent, each time
    // it is read again; one that left its error loses it. A cause ThinnyTT read itself on a session
    // it runs stands.
    const nextDiagnosis =
      nextStatus !== "error"
        ? null
        : existing.origin === "discovered"
          ? readFailure(nextSummary)
          : (existing.diagnosis ?? null);

    // A reading that brings nothing new writes nothing. Twice a minute over thousands of sessions,
    // rewriting every row held the loop of the daemon for the best part of a second: the row is
    // left as it is when every value the UPDATE would write is already there. The link of a child
    // is the one value the write looks for by itself: the mother is read here to compare it.
    if (this.rereadIsQuiet(existing, input, nextDiagnosis, {
      title: nextTitle,
      titleSource: nextTitleSource,
      status: nextStatus,
      statusSince: nextStatusSince,
      lastSummary: nextSummary,
      lastActivityAt: nextLastActivityAt,
      closedAt: nextClosedAt,
      archivedAt: nextArchivedAt,
      updatedAt: nextUpdatedAt,
    })) {
      return existing;
    }

    this.db
      .query(
        `UPDATE sessions
         SET project_id = COALESCE(project_id, ?),
             project_name = CASE WHEN project_id IS NULL OR project_name = '' THEN ? ELSE project_name END,
             title = ?,
             title_source = ?,
             status = ?,
             status_since = ?,
             last_summary = ?,
             last_activity_at = ?,
             closed_at = ?,
             archived_at = ?,
             diagnosis_json = ?,
             parent_native_id = COALESCE(?, parent_native_id),
             parent_session_id = COALESCE((
               SELECT m.id FROM sessions m
               WHERE m.agent_type = ? AND m.native_session_id = COALESCE(?, parent_native_id) LIMIT 1), parent_session_id),
             subagent_type = COALESCE(?, subagent_type),
             subagent_task = COALESCE(?, subagent_task),
             updated_at = ?
         WHERE id = ?`,
      )
      .run(
        input.projectId,
        input.projectName,
        nextTitle,
        nextTitleSource,
        nextStatus,
        nextStatusSince,
        nextSummary,
        nextLastActivityAt,
        nextClosedAt,
        nextArchivedAt,
        nextDiagnosis ? JSON.stringify(nextDiagnosis) : null,
        input.parentNativeId ?? null,
        input.agentType,
        input.parentNativeId ?? null,
        input.subagentType ?? null,
        input.subagentTask ?? null,
        nextUpdatedAt,
        existing.id,
      );

    const updated = this.getSession(existing.id)!;
    // The write may have linked the child to its mother itself: remembered, so the reading can
    // announce her even when the link step finds nothing left to write.
    const linkedTo = updated.parentSessionId ?? null;
    if (linkedTo !== null && linkedTo !== (existing.parentSessionId ?? null)) {
      this.relinkedMothers.add(linkedTo);
    }
    return updated;
  }

  /**
   * Whether the write of a reading would leave a session the base already holds as it is. Each
   * test mirrors a line of the UPDATE of `upsertDiscoveredSession`, with the values that write
   * would bind: a field the reading leaves out binds NULL there, so it is read as null here.
   */
  private rereadIsQuiet(
    existing: SessionRecord,
    input: UpsertDiscoveredSessionInput,
    diagnosis: SessionDiagnosis | null,
    next: {
      title: string;
      titleSource: SessionTitleSource;
      status: SessionStatus;
      statusSince: string | null;
      lastSummary: string;
      lastActivityAt: string | null;
      closedAt: string | null;
      archivedAt: string | null;
      updatedAt: string;
    },
  ): boolean {
    const parentNativeId = input.parentNativeId ?? existing.parentNativeId ?? null;
    // The write links a child to the session that holds the native id of its mother, when the
    // base has her: a session without a mother to look for keeps the link it has.
    const mother =
      parentNativeId === null
        ? null
        : (this.db
            .query<{ id: string }, [string, string]>(
              "SELECT id FROM sessions WHERE agent_type = ? AND native_session_id = ? LIMIT 1",
            )
            .get(input.agentType, parentNativeId) ?? null);
    const heldDiagnosis = existing.diagnosis ? JSON.stringify(existing.diagnosis) : null;
    const writtenDiagnosis = diagnosis ? JSON.stringify(diagnosis) : null;
    const projectName = input.projectName ?? existing.projectName;
    return (
      (existing.projectId ?? input.projectId ?? null) === existing.projectId &&
      ((existing.projectId !== null && existing.projectName !== "") || existing.projectName === projectName) &&
      existing.title === next.title &&
      existing.titleSource === next.titleSource &&
      existing.status === next.status &&
      (existing.statusSince ?? null) === next.statusSince &&
      existing.lastSummary === next.lastSummary &&
      (existing.lastActivityAt ?? null) === next.lastActivityAt &&
      existing.closedAt === next.closedAt &&
      existing.archivedAt === next.archivedAt &&
      heldDiagnosis === writtenDiagnosis &&
      parentNativeId === (existing.parentNativeId ?? null) &&
      (mother ? mother.id : null) === (existing.parentSessionId ?? null) &&
      (input.subagentType ?? existing.subagentType ?? null) === (existing.subagentType ?? null) &&
      (input.subagentTask ?? existing.subagentTask ?? null) === (existing.subagentTask ?? null) &&
      existing.updatedAt === next.updatedAt
    );
  }

  /**
   * Writes the title of a session under the name of who gives it. It takes only when the title
   * held gives way to it; the session is left as it is otherwise, and null is answered. The
   * date of the session does not move: a title is not work.
   */
  public setSessionTitle(id: string, title: string, source: SessionTitleSource): SessionRecord | null {
    const text = title.trim();
    const existing = this.getSession(id);
    if (!existing || text.length === 0 || !titleGivesWay(existing.titleSource, source)) return null;
    const held = existing.titleSource;
    this.db.query(`UPDATE sessions SET title = ?, title_source = ? WHERE id = ? AND title_source = ?`).run(text, source, id, held);
    return this.getSession(id);
  }

  public updateSession(
    id: string,
    patch: Partial<
      Pick<
        SessionRecord,
        | "projectId"
        | "projectName"
        | "nativeSessionId"
        | "cwd"
        | "worktreePath"
        | "title"
        | "status"
        | "lastSummary"
        | "progressText"
        | "lastActivityAt"
        | "statusSince"
        | "lastTurnMs"
        | "costUsd"
        | "recapAt"
        | "missionId"
        | "diagnosis"
        | "closedAt"
        | "archivedAt"
      >
    >,
  ): SessionRecord | null {
    const existing = this.getSession(id);
    if (!existing) return null;

    const now = new Date().toISOString();
    // The date of the status moves when the status changes, and only then.
    const statusSince =
      patch.status !== undefined && patch.status !== existing.status
        ? now
        : patch.statusSince !== undefined
          ? patch.statusSince
          : (existing.statusSince ?? null);
    // A cause stays on a session only while it is in error: it leaves with the error.
    const nextStatus = patch.status !== undefined ? patch.status : existing.status;
    const diagnosis =
      patch.diagnosis !== undefined
        ? patch.diagnosis
        : nextStatus === "error"
          ? (existing.diagnosis ?? null)
          : null;
    this.db
      .query(
        `UPDATE sessions
         SET project_id = ?,
             project_name = ?,
             native_session_id = ?,
             cwd = ?,
             worktree_path = ?,
             title = ?,
             status = ?,
             last_summary = ?,
             progress_text = ?,
             last_activity_at = ?,
             status_since = ?,
             last_turn_ms = ?,
             cost_usd = ?,
             recap_at = ?,
             mission_id = ?,
             diagnosis_json = ?,
             closed_at = ?,
             archived_at = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.projectId !== undefined ? patch.projectId : existing.projectId,
        patch.projectName !== undefined ? patch.projectName : existing.projectName,
        patch.nativeSessionId !== undefined ? patch.nativeSessionId : existing.nativeSessionId,
        patch.cwd !== undefined ? patch.cwd : existing.cwd,
        patch.worktreePath !== undefined ? patch.worktreePath : existing.worktreePath,
        patch.title !== undefined ? patch.title : existing.title,
        patch.status !== undefined ? patch.status : existing.status,
        patch.lastSummary !== undefined ? patch.lastSummary : existing.lastSummary,
        patch.progressText !== undefined ? patch.progressText : (existing.progressText ?? null),
        patch.lastActivityAt !== undefined ? patch.lastActivityAt : now,
        statusSince,
        patch.lastTurnMs !== undefined ? patch.lastTurnMs : (existing.lastTurnMs ?? null),
        patch.costUsd !== undefined ? patch.costUsd : (existing.costUsd ?? null),
        patch.recapAt !== undefined ? patch.recapAt : (existing.recapAt ?? null),
        patch.missionId !== undefined ? patch.missionId : existing.missionId,
        diagnosis ? JSON.stringify(diagnosis) : null,
        patch.closedAt !== undefined ? patch.closedAt : existing.closedAt,
        patch.archivedAt !== undefined ? patch.archivedAt : existing.archivedAt,
        now,
        id,
      );

    return this.getSession(id);
  }

  /** Replaces the cause kept on a session in error. A cause is not activity: the session keeps its place in the lists. */
  public setSessionDiagnosis(id: string, diagnosis: SessionDiagnosis | null): SessionRecord | null {
    this.db
      .query("UPDATE sessions SET diagnosis_json = ? WHERE id = ?")
      .run(diagnosis ? JSON.stringify(diagnosis) : null, id);
    return this.getSession(id);
  }

  /** Replaces the skills pinned on a session. Pinning is not activity: the session keeps its place in the lists. */
  public setSessionPinnedSkills(id: string, names: readonly string[]): SessionRecord | null {
    this.db
      .query("UPDATE sessions SET pinned_skills = ? WHERE id = ?")
      .run(JSON.stringify(names), id);
    return this.getSession(id);
  }

  public closeSession(id: string): SessionRecord | null {
    const existing = this.getSession(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    const nextStatus: SessionStatus =
      existing.status === "running" || existing.status === "waiting_approval"
        ? "completed"
        : existing.status;
    return this.updateSession(id, {
      status: nextStatus,
      progressText: null,
      closedAt: now,
    });
  }

  public reopenSession(id: string): SessionRecord | null {
    const existing = this.getSession(id);
    if (!existing) return null;
    const nextStatus: SessionStatus = existing.status === "archived" ? "idle" : existing.status;
    return this.updateSession(id, {
      status: nextStatus,
      closedAt: null,
      archivedAt: null,
    });
  }

  public archiveSession(id: string, snapshotJson?: string): SessionRecord | null {
    const existing = this.getSession(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    const updated = this.updateSession(id, {
      status: "archived",
      progressText: null,
      closedAt: existing.closedAt ?? now,
      archivedAt: now,
    });
    if (updated) {
      const payload =
        snapshotJson ??
        JSON.stringify({
          session: updated,
          messages: this.listMessages(id),
          archivedAt: now,
        });
      this.db
        .query(
          `INSERT INTO archive_snapshots (session_id, snapshot_json, archived_at)
           VALUES (?, ?, ?)
           ON CONFLICT(session_id) DO UPDATE SET
             snapshot_json = excluded.snapshot_json,
             archived_at = excluded.archived_at`,
        )
        .run(id, payload, now);
    }
    return updated;
  }

  /** True when the owner deleted this session of this agent: a reading of the agent never brings it back. */
  public isSessionTombstoned(agentType: AgentType, nativeSessionId: string): boolean {
    return this.db.query("SELECT 1 FROM session_tombstones WHERE agent_type = ? AND native_session_id = ?").get(agentType, nativeSessionId) !== null;
  }

  /** The actions that carry a session. */
  public listActionsOfSession(sessionId: string): ProjectAction[] {
    return (this.db.query("SELECT * FROM project_actions WHERE session_id = ?").all(sessionId) as ProjectActionRow[]).map(mapActionRow);
  }

  /**
   * The ids of a session and of its subagents, the mother first: what a deletion takes, and what
   * it has to tell of before it takes it.
   */
  public listSessionFamily(id: string): string[] {
    // The mother at the root and four levels of subagents at most, so the collection stops even on
    // a link that would walk forever.
    return this.db
      .query<{ id: string }, [string]>(
        `WITH RECURSIVE family(id, depth) AS (
           SELECT id, 0 FROM sessions WHERE id = ?
           UNION ALL
           SELECT s.id, f.depth + 1 FROM sessions s JOIN family f ON s.parent_session_id = f.id WHERE f.depth < 4
         )
         SELECT id FROM family`,
      )
      .all(id)
      .map((row) => row.id);
  }

  /**
   * Deletes a session and its subagents, and what each holds: its messages, its permissions, its
   * goal. The tasks that reused it, their runs and the actions that carried it are unlinked, and
   * an agent that still holds a member of the family never brings it back. What each consumed
   * stays in the figures of the usage, under its name. The family is walked over
   * `parent_session_id`: a child never linked to its mother (an orphan) is not removed, and stays
   * hidden from the lists, found by the search alone. Answers the ids removed, the session and
   * its subagents; empty when the session is not there.
   */
  public deleteSession(id: string): string[] {
    const family = this.listSessionFamily(id);
    if (family.length === 0) return [];
    const members = family
      .map((memberId) => this.getSession(memberId))
      .filter((member): member is SessionRecord => member !== null);
    const now = new Date().toISOString();
    this.db.transaction(() => {
      // Each subagent goes before its mother, so no member is left behind on a gone parent.
      for (const member of [...members].reverse()) {
        if (member.nativeSessionId) {
          this.db
            .query("INSERT OR REPLACE INTO session_tombstones (agent_type, native_session_id, title, deleted_at) VALUES (?, ?, ?, ?)")
            .run(member.agentType, member.nativeSessionId, member.title, now);
        }
        this.db.query("UPDATE turn_usage SET deleted_title = ?, deleted_agent_type = ? WHERE session_id = ?").run(member.title, member.agentType, member.id);
        this.db.query("UPDATE schedules SET session_id = NULL WHERE session_id = ?").run(member.id);
        this.db.query("UPDATE schedule_runs SET session_id = NULL WHERE session_id = ?").run(member.id);
        this.db.query("UPDATE project_actions SET session_id = NULL WHERE session_id = ?").run(member.id);
        this.db.query("DELETE FROM sessions WHERE id = ?").run(member.id);
      }
    })();
    return members.map((member) => member.id);
  }

  /** The subagents of a session, the oldest first, as the page of the session shows them. */
  public listSessionChildren(id: string): SubagentSummary[] {
    return this.db
      .query<SessionRow, [string]>(
        "SELECT * FROM sessions WHERE parent_session_id = ? ORDER BY created_at ASC, rowid ASC",
      )
      .all(id)
      .map((row) => {
        const record = mapSessionRow(row);
        return {
          id: record.id,
          title: record.title,
          status: record.status,
          agentType: record.agentType,
          subagentType: record.subagentType ?? null,
          subagentTask: record.subagentTask ?? null,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
          costUsd: record.costUsd ?? 0,
          lastTurnMs: record.lastTurnMs ?? null,
          lastSummary: record.lastSummary,
        };
      });
  }

  /** The session this one is a subagent of, with the name it shows. Null for a main session or an orphan. */
  public getSessionParent(id: string): { id: string; title: string } | null {
    const child = this.getSession(id);
    if (!child?.parentSessionId) return null;
    const parent = this.getSession(child.parentSessionId);
    return parent ? { id: parent.id, title: parent.title } : null;
  }

  /**
   * Writes the parent the agent names for sessions already known, then links every subagent of
   * that agent. A null parent clears the link in the same write, so the session reads main again
   * and its old mother counts it no more. Answers the ids of the mothers whose children were
   * written.
   */
  public setSessionParents(agentType: AgentType, pairs: ReadonlyArray<readonly [string, string | null]>): string[] {
    const SLICE = 400;
    for (let start = 0; start < pairs.length; start += SLICE) {
      const slice = pairs.slice(start, start + SLICE).map(([nativeSessionId, parentNativeId]) => [nativeSessionId, parentNativeId] as const);
      this.db
        .query(
          `UPDATE sessions
           SET parent_native_id = json_extract(p.value, '$[1]'),
               parent_session_id = CASE
                 WHEN json_extract(p.value, '$[1]') IS NULL THEN NULL
                 ELSE parent_session_id
               END
           FROM (SELECT value FROM json_each(?)) AS p
           WHERE sessions.agent_type = ?
             AND sessions.native_session_id = json_extract(p.value, '$[0]')`,
        )
        .run(JSON.stringify(slice), agentType);
    }
    return this.linkSubagents();
  }

  /**
   * Links each subagent of the base to the session of its mother, when the mother is there, and
   * leaves alone a child already linked to the mother it names: a pass of reading rewrites
   * nothing of a family that stands. Answers the distinct ids of the mothers whose children were
   * written in the call, so a mother whose family changed reads her record again.
   */
  public linkSubagents(): string[] {
    const rows = this.db
      .query<{ parent_session_id: string }, []>(
        `UPDATE sessions
         SET parent_session_id = (
           SELECT m.id FROM sessions m
           WHERE m.agent_type = sessions.agent_type AND m.native_session_id = sessions.parent_native_id
         )
         WHERE parent_native_id IS NOT NULL
           AND parent_session_id IS NOT (
             SELECT m.id FROM sessions m
             WHERE m.agent_type = sessions.agent_type AND m.native_session_id = sessions.parent_native_id
           )
           AND EXISTS (
             SELECT 1 FROM sessions m
             WHERE m.agent_type = sessions.agent_type AND m.native_session_id = sessions.parent_native_id
           )
         RETURNING parent_session_id`,
      )
      .all();
    return [...new Set(rows.map((row) => row.parent_session_id))];
  }

  /**
   * The mothers whose child the write of an upsert linked again: their distinct ids, once each,
   * and the memory emptied. The reading calls it beside the link step, so a mother whose child
   * came back to her during a pass is announced like one linked by that step.
   */
  public takeRelinkedMothers(): string[] {
    const mothers = [...this.relinkedMothers];
    this.relinkedMothers.clear();
    return mothers;
  }

  /**
   * What the base holds of the subagents of an agent: the definition and the task of each child a
   * reading named, by the id the agent gave it, and for each mother the version of her record at
   * which a reading last went through her transcript. The reading hands both to the agent, which
   * answers a known child without reading her mother again.
   */
  public knownSubagents(agentType: AgentType): {
    tasks: Map<string, { type: string | null; task: string | null }>;
    readVersions: Map<string, string>;
  } {
    const tasks = new Map<string, { type: string | null; task: string | null }>();
    for (const row of this.db
      .query<{ native_session_id: string | null; subagent_type: string | null; subagent_task: string | null }, [string]>(
        `SELECT native_session_id, subagent_type, subagent_task FROM sessions
         WHERE agent_type = ? AND parent_native_id IS NOT NULL AND (subagent_type IS NOT NULL OR subagent_task IS NOT NULL)`,
      )
      .all(agentType)) {
      if (row.native_session_id) {
        tasks.set(row.native_session_id, { type: row.subagent_type, task: row.subagent_task });
      }
    }
    const readVersions = new Map<string, string>();
    for (const row of this.db
      .query<{ mother_native_id: string; read_version: string }, [string]>(
        "SELECT mother_native_id, read_version FROM subagent_reads WHERE agent_type = ?",
      )
      .all(agentType)) {
      readVersions.set(row.mother_native_id, row.read_version);
    }
    return { tasks, readVersions };
  }

  /**
   * The versions a reading went through the transcripts of mothers at, one row per mother, hers
   * replaced by the reading that follows. Written once the sessions of the reading are in the
   * base: a daemon that dies before leaves the next reading read those mothers again, not skip
   * them. Nothing writes on an empty reading.
   */
  public recordSubagentReads(agentType: AgentType, reads: Iterable<readonly [string, string]>): void {
    const pairs = [...reads];
    if (pairs.length === 0) return;
    const upsert = this.db.query(
      `INSERT INTO subagent_reads (agent_type, mother_native_id, read_version) VALUES (?, ?, ?)
       ON CONFLICT(agent_type, mother_native_id) DO UPDATE SET read_version = excluded.read_version`,
    );
    this.db.transaction(() => {
      for (const [motherNativeId, readVersion] of pairs) {
        upsert.run(agentType, motherNativeId, readVersion);
      }
    })();
  }

  /** The native ids of the sessions read from an agent, not deleted. */
  public listDiscoveredNativeIds(agentType: AgentType): string[] {
    return this.db
      .query<{ native_session_id: string | null }, [string]>(
        "SELECT native_session_id FROM sessions WHERE agent_type = ? AND origin = 'discovered'",
      )
      .all(agentType)
      .map((row) => row.native_session_id)
      .filter((nativeId): nativeId is string => typeof nativeId === "string");
  }

  /** Whether the base already went through the step the flag names. */
  public hasSchemaFlag(flag: string): boolean {
    return this.db.query("SELECT 1 FROM schema_flags WHERE flag = ?").get(flag) !== null;
  }

  /** Marks the step the flag names as done, once; writing it again leaves the base as it is. */
  public setSchemaFlag(flag: string): void {
    this.db.query("INSERT OR IGNORE INTO schema_flags (flag) VALUES (?)").run(flag);
  }

  public getArchiveSnapshot(sessionId: string): { snapshotJson: string; archivedAt: string } | null {
    const row = this.db
      .query<ArchiveSnapshotRow, [string]>(
        "SELECT session_id, snapshot_json, archived_at FROM archive_snapshots WHERE session_id = ?",
      )
      .get(sessionId);
    if (!row) return null;
    return {
      snapshotJson: row.snapshot_json,
      archivedAt: row.archived_at,
    };
  }

  // Messages

  public listMessages(sessionId: string, limit = 500): StoredMessage[] {
    const rows = this.db
      .query<MessageRow, [string, number]>(
        "SELECT * FROM messages WHERE session_id = ? ORDER BY created_at ASC LIMIT ?",
      )
      .all(sessionId, limit);
    return rows.map(mapMessageRow);
  }

  /**
   * The newest messages of a session, answered in ascending date like listMessages. Used by the
   * skill usage of a project, which reads the end of a long session instead of its beginning.
   */
  public listLastMessages(sessionId: string, limit = 500): StoredMessage[] {
    // Messages written in the same millisecond are told apart by their row, as listSessions tells its sessions apart.
    const rows = this.db
      .query<MessageRow, [string, number]>(
        "SELECT * FROM messages WHERE session_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?",
      )
      .all(sessionId, limit);
    return rows.reverse().map(mapMessageRow);
  }

  /** The last answer the agent wrote in a session, apart from its reasoning and its tool calls. Null when there is none. */
  public lastAssistantAnswer(sessionId: string): string | null {
    const row = this.db
      .query<{ content: string }, [string]>(
        "SELECT content FROM messages WHERE session_id = ? AND role = 'assistant' AND (kind IS NULL OR kind = 'text') ORDER BY created_at DESC, rowid DESC LIMIT 1",
      )
      .get(sessionId);
    return row?.content ?? null;
  }

  /** The last order the owner sent to a session. Null when it holds none. */
  public lastUserOrder(sessionId: string): string | null {
    const row = this.db
      .query<{ content: string }, [string]>(
        "SELECT content FROM messages WHERE session_id = ? AND role = 'user' ORDER BY created_at DESC, rowid DESC LIMIT 1",
      )
      .get(sessionId);
    return row?.content ?? null;
  }

  /** The sessions a list of messages belong to, by message id. A message the base does not hold is left out. */
  public sessionIdsOfMessages(messageIds: readonly string[]): Map<string, string> {
    const owners = new Map<string, string>();
    if (messageIds.length === 0) return owners;
    const rows = this.db
      .query<{ id: string; session_id: string }, [string]>(
        "SELECT id, session_id FROM messages WHERE id IN (SELECT value FROM json_each(?))",
      )
      .all(JSON.stringify(messageIds));
    for (const row of rows) owners.set(row.id, row.session_id);
    return owners;
  }

  public addMessage(input: {
    id?: string;
    sessionId: string;
    role: MessageRole;
    content: string;
    kind?: MessageKind;
    toolName?: string | null;
    toolInput?: string | null;
    toolStatus?: ToolStatus | null;
    toolOutput?: string | null;
    toolCallId?: string | null;
    filePaths?: string[] | null;
    durationMs?: number | null;
    spillId?: string | null;
    spillBytes?: number | null;
    /** The native id of a session this call launched as a subagent, when the transcript names one. */
    childNativeId?: string | null;
    createdAt?: string;
  }): StoredMessage {
    const id = input.id ?? crypto.randomUUID();
    const createdAt = input.createdAt ?? new Date().toISOString();
    const filePathsJson =
      Array.isArray(input.filePaths) && input.filePaths.length > 0
        ? JSON.stringify(input.filePaths.slice(0, 50))
        : null;
    const durationMs =
      typeof input.durationMs === "number" && input.durationMs >= 0
        ? Math.round(input.durationMs)
        : null;
    const spillBytes =
      typeof input.spillBytes === "number" && input.spillBytes >= 0 ? Math.round(input.spillBytes) : null;
    this.db
      .query(
        `INSERT INTO messages
           (id, session_id, role, content, tool_name, tool_input, kind, tool_status, tool_output, tool_call_id, file_paths, duration_ms, spill_id, spill_bytes, child_native_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.sessionId,
        input.role,
        input.content,
        input.toolName ?? null,
        input.toolInput ?? null,
        input.kind ?? null,
        input.toolStatus ?? null,
        input.toolOutput ?? null,
        input.toolCallId ?? null,
        filePathsJson,
        durationMs,
        input.spillId ?? null,
        spillBytes,
        input.childNativeId ?? null,
        createdAt,
      );
    const row = this.db
      .query<MessageRow, [string]>("SELECT * FROM messages WHERE id = ?")
      .get(id);
    return row
      ? mapMessageRow(row)
      : {
          id,
          sessionId: input.sessionId,
          role: input.role,
          content: input.content,
          toolName: input.toolName ?? null,
          toolInput: input.toolInput ?? null,
          createdAt,
        };
  }

  /**
   * Updates a tool_call row in place (same id) so the UI shows one invocation card
   * moving from running to success or failed. Null or omitted fields are left untouched.
   */
  public patchToolCall(messageId: string, patch: {
    toolName?: string | null;
    toolInput?: string | null;
    status?: ToolStatus | null;
    output?: string | null;
    filePaths?: string[] | null;
    durationMs?: number | null;
    spillId?: string | null;
    spillBytes?: number | null;
  }): SessionMessage | null {
    const existing = this.db
      .query<MessageRow, [string]>("SELECT * FROM messages WHERE id = ?")
      .get(messageId);
    if (!existing) return null;
    const incomingFiles =
      Array.isArray(patch.filePaths) && patch.filePaths.length > 0
        ? JSON.stringify(patch.filePaths.slice(0, 50))
        : null;
    const filePathsJson = incomingFiles ?? existing.file_paths;
    const durationMs =
      typeof patch.durationMs === "number" && patch.durationMs >= 0
        ? Math.round(patch.durationMs)
        : null;
    const spillBytes =
      typeof patch.spillBytes === "number" && patch.spillBytes >= 0 ? Math.round(patch.spillBytes) : null;
    this.db
      .query(
        `UPDATE messages
         SET kind = 'tool_call',
             tool_name = COALESCE(?, tool_name),
             tool_input = COALESCE(?, tool_input),
             tool_status = COALESCE(?, tool_status),
             tool_output = COALESCE(?, tool_output),
             file_paths = ?,
             duration_ms = COALESCE(?, duration_ms),
             spill_id = COALESCE(?, spill_id),
             spill_bytes = COALESCE(?, spill_bytes)
         WHERE id = ?`,
      )
      .run(
        patch.toolName ?? null,
        patch.toolInput ?? null,
        patch.status ?? null,
        patch.output ?? null,
        filePathsJson,
        durationMs,
        patch.spillId ?? null,
        spillBytes,
        messageId,
      );
    const row = this.db
      .query<MessageRow, [string]>("SELECT * FROM messages WHERE id = ?")
      .get(messageId);
    return row ? mapMessageRow(row) : null;
  }

  public seedMessagesIfEmpty(sessionId: string, messages: ImportedMessage[]): StoredMessage[] {
    const existing = this.listMessages(sessionId, 1);
    if (existing.length > 0 || messages.length === 0) {
      return this.listMessages(sessionId);
    }
    const tx = this.db.transaction(() => {
      for (const row of importedRows(sessionId, messages)) {
        this.addMessage({
          id: row.id,
          sessionId,
          role: row.entry.role,
          content: row.entry.content,
          kind: row.entry.kind,
          toolName: row.entry.toolName ?? null,
          toolInput: row.entry.toolInput ?? null,
          toolStatus: row.entry.toolStatus ?? null,
          toolOutput: row.entry.toolOutput ?? null,
          toolCallId: row.entry.toolCallId ?? null,
          filePaths: row.entry.filePaths ?? null,
          durationMs: row.entry.durationMs ?? null,
          childNativeId: row.entry.childNativeId ?? null,
          createdAt: row.entry.createdAt,
        });
      }
    });
    tx();
    return this.listMessages(sessionId);
  }

  /**
   * Brings the transcript read from the log of an agent to a newer reading of it: an entry the
   * agent wrote or changed since is written, one it no longer answers is dropped, the others keep
   * their rows. A session that holds a word of ThinnyTT's is left as it is: from then on that
   * transcript is ThinnyTT's. Nothing is written when the reading says what is already there.
   */
  public refreshImportedMessages(sessionId: string, messages: ImportedMessage[]): StoredMessage[] {
    const stored = this.listMessages(sessionId);
    if (stored.length === 0 || messages.length === 0 || !holdsOnlyImportedMessages(stored)) {
      return stored;
    }
    const rows = importedRows(sessionId, messages);
    const keptIds = new Set(stored.map((message) => message.id));
    const nextIds = new Set(rows.map((row) => row.id));
    if (keptIds.size === nextIds.size && rows.every((row) => keptIds.has(row.id))) {
      return stored;
    }
    this.db.transaction(() => {
      const drop = this.db.query("DELETE FROM messages WHERE id = ?");
      for (const id of keptIds) {
        if (!nextIds.has(id)) drop.run(id);
      }
      for (const row of rows) {
        if (keptIds.has(row.id)) continue;
        this.addMessage({
          id: row.id,
          sessionId,
          role: row.entry.role,
          content: row.entry.content,
          kind: row.entry.kind,
          toolName: row.entry.toolName ?? null,
          toolInput: row.entry.toolInput ?? null,
          toolStatus: row.entry.toolStatus ?? null,
          toolOutput: row.entry.toolOutput ?? null,
          toolCallId: row.entry.toolCallId ?? null,
          filePaths: row.entry.filePaths ?? null,
          durationMs: row.entry.durationMs ?? null,
          childNativeId: row.entry.childNativeId ?? null,
          createdAt: row.entry.createdAt,
        });
      }
    })();
    return this.listMessages(sessionId);
  }

  // Full tool output (kept apart from the transcript when the inline preview is clipped)

  public addSpill(input: {
    sessionId: string;
    messageId?: string | null;
    content: string;
  }): { id: string; bytes: number } {
    const id = crypto.randomUUID();
    const bytes = Buffer.byteLength(input.content, "utf8");
    this.db
      .query("INSERT INTO spills (id, session_id, message_id, content, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, input.sessionId, input.messageId ?? null, input.content, bytes, new Date().toISOString());
    return { id, bytes };
  }

  /** The spill is returned only when it belongs to the given session. */
  public getSpill(
    sessionId: string,
    id: string,
  ): { id: string; content: string; bytes: number; createdAt: string } | null {
    const row = this.db
      .query<SpillRow, [string, string]>("SELECT * FROM spills WHERE id = ? AND session_id = ?")
      .get(id, sessionId);
    return row
      ? { id: row.id, content: row.content, bytes: row.bytes, createdAt: row.created_at }
      : null;
  }

  // Session goal

  public getSessionGoal(sessionId: string): SessionGoal | null {
    const row = this.db
      .query<SessionGoalRow, [string]>("SELECT * FROM session_goals WHERE session_id = ?")
      .get(sessionId);
    return row ? mapGoalRow(row) : null;
  }

  /** Inserts the goal of a session, or replaces the one it already has. */
  public upsertSessionGoal(goal: SessionGoal): void {
    this.db
      .query(
        "INSERT INTO session_goals (id, session_id, objective, phase, blocked_code, blocked_message, rounds_started, max_rounds, verify_command, max_cost_usd, max_minutes, started_at, requires_cost_telemetry, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET objective = excluded.objective, phase = excluded.phase, blocked_code = excluded.blocked_code, blocked_message = excluded.blocked_message, rounds_started = excluded.rounds_started, max_rounds = excluded.max_rounds, verify_command = excluded.verify_command, max_cost_usd = excluded.max_cost_usd, max_minutes = excluded.max_minutes, started_at = excluded.started_at, requires_cost_telemetry = excluded.requires_cost_telemetry, updated_at = excluded.updated_at",
      )
      .run(
        goal.id,
        goal.sessionId,
        goal.objective,
        goal.phase,
        goal.blockedReason?.code ?? null,
        goal.blockedReason?.message ?? null,
        goal.roundsStarted,
        goal.maxRounds,
        goal.verifyCommand ?? null,
        goal.maxCostUsd ?? null,
        goal.maxMinutes ?? null,
        goal.startedAt ?? null,
        goal.requiresCostTelemetry ? 1 : 0,
        goal.createdAt,
        goal.updatedAt,
      );
  }

  public costUsdSince(sessionId: string, since: string): number {
    return this.db.query<{ cost: number }, [string, string]>(
      "SELECT ROUND(COALESCE(SUM(cost_usd), 0), 6) AS cost FROM turn_usage WHERE session_id = ? AND created_at >= ?",
    ).get(sessionId, since)?.cost ?? 0;
  }

  public deleteSessionGoal(sessionId: string): boolean {
    return this.db.query("DELETE FROM session_goals WHERE session_id = ?").run(sessionId).changes > 0;
  }

  // Usage reported by the agents

  public addTurnUsage(sessionId: string, usage: TurnUsage): void {
    this.db
      .query(
        "INSERT INTO turn_usage (id, session_id, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, model, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        crypto.randomUUID(),
        sessionId,
        Math.max(0, Math.round(usage.inputTokens)),
        Math.max(0, Math.round(usage.outputTokens)),
        Math.max(0, Math.round(usage.cacheReadTokens)),
        Math.max(0, Math.round(usage.cacheWriteTokens)),
        typeof usage.costUsd === "number" && usage.costUsd >= 0 ? usage.costUsd : null,
        usage.model ?? null,
        usage.createdAt ?? new Date().toISOString(),
      );
  }

  public listTurnUsage(sessionId: string): TurnUsage[] {
    return this.db
      .query<TurnUsageRow, [string]>("SELECT * FROM turn_usage WHERE session_id = ? ORDER BY created_at ASC")
      .all(sessionId)
      .map(mapUsageRow);
  }

  /** Turn usage rows within [startIso, endIso) joined with their session metadata. A session the owner deleted keeps its name and its agent. */
  public listTurnUsageWithSessions(startIso: string, endIso: string): TurnUsageJoinedRow[] {
    interface JoinedRow {
      id: string;
      session_id: string | null;
      input_tokens: number;
      output_tokens: number;
      cache_read_tokens: number;
      cache_write_tokens: number;
      cost_usd: number | null;
      model: string | null;
      created_at: string;
      session_title: string | null;
      deleted_title: string | null;
      agent_type: string | null;
      deleted_agent_type: string | null;
      session_status: string | null;
      last_summary: string | null;
      mission_id: string | null;
    }
    const rows = this.db
      .query<JoinedRow, [string, string]>(
        "SELECT u.id, u.session_id, u.input_tokens, u.output_tokens, u.cache_read_tokens, u.cache_write_tokens, u.cost_usd, u.model, u.created_at, s.title AS session_title, u.deleted_title, s.agent_type, u.deleted_agent_type, s.status AS session_status, s.last_summary, s.mission_id FROM turn_usage u LEFT JOIN sessions s ON s.id = u.session_id WHERE u.created_at >= ? AND u.created_at < ? ORDER BY u.created_at DESC",
      )
      .all(startIso, endIso);
    // A session the owner deleted is away from the join: the row then reads the name and the agent kept for it.
    return rows.map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      inputTokens: r.input_tokens,
      outputTokens: r.output_tokens,
      cacheReadTokens: r.cache_read_tokens,
      cacheWriteTokens: r.cache_write_tokens,
      costUsd: r.cost_usd,
      model: r.model,
      createdAt: r.created_at,
      sessionTitle: r.session_title ?? r.deleted_title ?? "",
      agentType: (r.agent_type ?? r.deleted_agent_type ?? "") as AgentType,
      sessionStatus: (r.session_status ?? "deleted") as SessionStatus | "deleted",
      lastSummary: r.last_summary ?? "",
      missionId: r.mission_id,
    }));
  }

  /** Sum of recorded USD costs within [startIso, endIso). */
  public sumTurnCostInRange(startIso: string, endIso: string): number {
    const row = this.db
      .query<{ total: number | null }, [string, string]>(
        "SELECT COALESCE(SUM(cost_usd), 0) AS total FROM turn_usage WHERE created_at >= ? AND created_at < ? AND cost_usd IS NOT NULL",
      )
      .get(startIso, endIso);
    return typeof row?.total === "number" && Number.isFinite(row.total) ? row.total : 0;
  }

  /** Average non-zero turn cost across recent turns, or null if none recorded. */
  public averageTurnCost(): number | null {
    const row = this.db
      .query<{ avg_cost: number | null }, []>(
        "SELECT AVG(cost_usd) AS avg_cost FROM (SELECT cost_usd FROM turn_usage WHERE cost_usd IS NOT NULL AND cost_usd > 0 ORDER BY created_at DESC LIMIT 50)",
      )
      .get();
    return typeof row?.avg_cost === "number" && Number.isFinite(row.avg_cost) && row.avg_cost > 0
      ? row.avg_cost
      : null;
  }

  /** User messages of the assistant within [startIso, endIso), newest first. */
  public listAssistantMessagesInRange(startIso: string, endIso: string): AssistantMessage[] {
    return this.db
      .query<AssistantMessageRow, [string, string]>(
        "SELECT * FROM assistant_messages WHERE created_at >= ? AND created_at < ? ORDER BY created_at DESC LIMIT 200",
      )
      .all(startIso, endIso)
      .map(mapAssistantMessageRow);
  }

  // Approvals

  public listApprovals(status?: ApprovalStatus): ApprovalRequest[] {
    if (status) {
      const rows = this.db
        .query<ApprovalRow, [string]>(
          "SELECT * FROM approvals WHERE status = ? ORDER BY created_at DESC",
        )
        .all(status);
      return rows.map(mapApprovalRow);
    }
    const rows = this.db
      .query<ApprovalRow, []>("SELECT * FROM approvals ORDER BY created_at DESC LIMIT 200")
      .all();
    return rows.map(mapApprovalRow);
  }

  public getApproval(id: string): ApprovalRequest | null {
    const row = this.db
      .query<ApprovalRow, [string]>("SELECT * FROM approvals WHERE id = ?")
      .get(id);
    return row ? mapApprovalRow(row) : null;
  }

  /** How many approvals wait for the owner. A narrow read: a COUNT, never the list. */
  public countPendingApprovals(): number {
    return this.db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM approvals WHERE status = 'pending'").get()?.n ?? 0;
  }

  public createApproval(input: {
    id?: string;
    sessionId: string;
    agentType: AgentType;
    toolName: string;
    description: string;
    payloadJson: string;
  }): ApprovalRequest {
    const id = input.id ?? crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .query(
        `INSERT INTO approvals (
          id, session_id, agent_type, tool_name, description, payload_json, status, created_at, resolved_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, NULL)`,
      )
      .run(id, input.sessionId, input.agentType, input.toolName, input.description, input.payloadJson, now);
    return this.getApproval(id)!;
  }

  public resolveApproval(id: string, status: "allowed" | "denied"): ApprovalRequest | null {
    const existing = this.getApproval(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    this.db
      .query("UPDATE approvals SET status = ?, resolved_at = ? WHERE id = ?")
      .run(status, now, id);
    return this.getApproval(id);
  }

  // Missions

  public listMissions(limit = 50): AssistantMission[] {
    const rows = this.db
      .query<MissionRow, [number]>("SELECT * FROM missions ORDER BY updated_at DESC LIMIT ?")
      .all(limit);
    return rows.map(mapMissionRow);
  }

  public getMission(id: string): AssistantMission | null {
    const row = this.db
      .query<MissionRow, [string]>("SELECT * FROM missions WHERE id = ?")
      .get(id);
    return row ? mapMissionRow(row) : null;
  }

  public upsertMission(mission: AssistantMission): AssistantMission {
    this.db
      .query(
        `INSERT INTO missions (id, goal, language, status, steps_json, summary, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           goal = excluded.goal,
           language = excluded.language,
           status = excluded.status,
           steps_json = excluded.steps_json,
           summary = excluded.summary,
           updated_at = excluded.updated_at`,
      )
      .run(
        mission.id,
        mission.goal,
        mission.language,
        mission.status,
        JSON.stringify(mission.steps),
        mission.summary,
        mission.createdAt,
        mission.updatedAt,
      );
    return this.getMission(mission.id)!;
  }

  // Messages of the assistant

  public listAssistantMessages(limit = 100): AssistantMessage[] {
    // The order of insertion breaks the ties of a date given to the millisecond: a reply that
    // lands in the same millisecond as its message stays after it.
    const rows = this.db
      .query<AssistantMessageRow, [number]>(
        "SELECT * FROM (SELECT rowid AS seq, * FROM assistant_messages ORDER BY created_at DESC, rowid DESC LIMIT ?) ORDER BY created_at ASC, seq ASC",
      )
      .all(limit);
    return rows.map(mapAssistantMessageRow);
  }

  public addAssistantMessage(input: {
    id?: string;
    role: "user" | "assistant";
    source: "voice" | "text" | "autonomous";
    language: ResolvedLanguage;
    text: string;
    speechText: string | null;
    actions?: AssistantActionResult[];
    missionId?: string | null;
    createdAt?: string;
  }): AssistantMessage {
    const id = input.id ?? crypto.randomUUID();
    const createdAt = input.createdAt ?? new Date().toISOString();
    const actions = input.actions ?? [];
    this.db
      .query(
        `INSERT INTO assistant_messages (
          id, role, source, language, text, speech_text, actions_json, mission_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.role,
        input.source,
        input.language,
        input.text,
        input.speechText,
        JSON.stringify(actions),
        input.missionId ?? null,
        createdAt,
      );

    return {
      id,
      role: input.role,
      source: input.source,
      language: input.language,
      text: input.text,
      speechText: input.speechText,
      actions,
      missionId: input.missionId ?? null,
      createdAt,
    };
  }

  /** Messages still in the conversation of the assistant. */
  public countAssistantMessages(): number {
    return this.db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM assistant_messages").get()?.n ?? 0;
  }

  /** Empties the conversation of the assistant, and returns how many messages went. */
  public clearAssistantMessages(): number {
    return this.db.query("DELETE FROM assistant_messages").run().changes;
  }

  // What a turn of the assistant leaves to be told

  /** What the assistant has to tell when work it launched ends, oldest first; only what still waits when asked so. */
  public listAssistantFollowUps(status?: AssistantFollowUpStatus): AssistantFollowUp[] {
    const rows = status
      ? this.db
          .query<AssistantFollowUpRow, [string]>(
            "SELECT * FROM assistant_followups WHERE status = ? ORDER BY created_at ASC, rowid ASC",
          )
          .all(status)
      : this.db
          .query<AssistantFollowUpRow, []>("SELECT * FROM assistant_followups ORDER BY created_at ASC, rowid ASC")
          .all();
    return rows.map(mapAssistantFollowUpRow);
  }

  /**
   * Keeps what a turn of the assistant launched, to tell when it ends. What was told or dropped
   * more than a month ago goes: nothing reads it again.
   */
  public addAssistantFollowUp(input: {
    id?: string;
    kind: AssistantFollowUpKind;
    question: string;
    language: ResolvedLanguage;
    sessionId?: string | null;
    orderSent?: string | null;
    app?: string | null;
    typed?: string | null;
    createdAt?: string;
    updatedAt?: string;
  }): AssistantFollowUp {
    const id = input.id ?? crypto.randomUUID();
    const createdAt = input.createdAt ?? new Date().toISOString();
    const updatedAt = input.updatedAt ?? createdAt;
    const toldBefore = new Date(Date.now() - 30 * 24 * 60 * 60_000).toISOString();
    this.db.query("DELETE FROM assistant_followups WHERE status != 'waiting' AND updated_at < ?").run(toldBefore);
    this.db
      .query(
        `INSERT INTO assistant_followups (
          id, kind, question, language, status, session_id, order_sent, app, typed, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'waiting', ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.kind,
        input.question,
        input.language,
        input.sessionId ?? null,
        input.orderSent ?? null,
        input.app ?? null,
        input.typed ?? null,
        createdAt,
        updatedAt,
      );

    return {
      id,
      kind: input.kind,
      question: input.question,
      language: input.language,
      status: "waiting",
      sessionId: input.sessionId ?? null,
      orderSent: input.orderSent ?? null,
      app: input.app ?? null,
      typed: input.typed ?? null,
      createdAt,
      updatedAt,
    };
  }

  /** How a follow-up ended: told as done or as failed, or dropped because nothing was left to tell. */
  public updateAssistantFollowUp(
    id: string,
    patch: { status: AssistantFollowUpStatus; updatedAt?: string },
  ): AssistantFollowUp | null {
    this.db
      .query("UPDATE assistant_followups SET status = ?, updated_at = ? WHERE id = ?")
      .run(patch.status, patch.updatedAt ?? new Date().toISOString(), id);
    const row = this.db.query<AssistantFollowUpRow, [string]>("SELECT * FROM assistant_followups WHERE id = ?").get(id);
    return row ? mapAssistantFollowUpRow(row) : null;
  }

  // Memory of the assistant

  /**
   * The facts kept about the user, the latest first, or those kept about one project when its id
   * is given. Excludes archived and expired by default.
   */
  public listAssistantFacts(
    limit = MAX_STORED_FACTS,
    options?: { includeArchived?: boolean; now?: Date; projectId?: string | null },
  ): AssistantFact[] {
    // `IS` is the only comparison that holds for a null project: it keeps the user's facts apart.
    const project = options?.projectId ?? null;
    if (options?.includeArchived) {
      return this.db
        .query<AssistantFactRow, [string | null, number]>(
          "SELECT * FROM assistant_facts WHERE project_id IS ? ORDER BY updated_at DESC, created_at DESC LIMIT ?",
        )
        .all(project, limit)
        .map(mapAssistantFactRow);
    }
    const nowIso = (options?.now ?? new Date()).toISOString();
    return this.db
      .query<AssistantFactRow, [string | null, string, number]>(
        `SELECT * FROM assistant_facts
          WHERE project_id IS ?
            AND COALESCE(stage, 'observed') != 'archived'
            AND (expires_at IS NULL OR expires_at > ?)
          ORDER BY updated_at DESC, created_at DESC LIMIT ?`,
      )
      .all(project, nowIso, limit)
      .map(mapAssistantFactRow);
  }

  /**
   * Searches the facts that still stand for words, over the facts of the owner and of every
   * project at once: every word must appear in the text, the newest first. Empty words match
   * nothing. The statement keeps one shape with eight bound slots; a missing word is bound as a
   * match-all parameter, never placed into the text of the statement.
   */
  public searchAssistantFacts(query: string, limit = 24): AssistantFact[] {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, SEARCH_FACTS_MAX_WORDS);
    if (words.length === 0) return [];
    const nowIso = new Date().toISOString();
    const params = Array.from({ length: SEARCH_FACTS_MAX_WORDS }, (_, i) => `%${words[i] ?? ""}%`);
    return this.db
      .query<AssistantFactRow, (string | number)[]>(
        `SELECT * FROM assistant_facts
          WHERE COALESCE(stage, 'observed') != 'archived'
            AND (expires_at IS NULL OR expires_at > ?)
            AND LOWER(text) LIKE ? AND LOWER(text) LIKE ? AND LOWER(text) LIKE ? AND LOWER(text) LIKE ?
            AND LOWER(text) LIKE ? AND LOWER(text) LIKE ? AND LOWER(text) LIKE ? AND LOWER(text) LIKE ?
          ORDER BY updated_at DESC, created_at DESC LIMIT ?`,
      )
      .all(nowIso, ...params, limit)
      .map(mapAssistantFactRow);
  }

  public getAssistantFact(id: string): AssistantFact | null {
    const row = this.db
      .query<AssistantFactRow, [string]>("SELECT * FROM assistant_facts WHERE id = ?")
      .get(id);
    return row ? mapAssistantFactRow(row) : null;
  }

  /**
   * Keeps facts about the user, or about one project when its id is given. A fact already kept
   * there, whatever its capitals or its accents, is not written twice: it becomes recent. Beyond
   * the agreed size for that scope the oldest facts read from conversations go; one written by
   * hand is never dropped.
   */
  public addAssistantFacts(
    texts: readonly string[],
    source: "auto" | "user",
    now: Date = new Date(),
    provenance?: { messageId?: string | null; excerpt?: string | null },
    projectId?: string | null,
  ): { added: number; touched: number } {
    const at = now.toISOString();
    const defaultStage: MemoryStage = source === "user" ? "stated" : "observed";
    const sourceMessageId = provenance?.messageId?.trim() || null;
    const sourceExcerpt = provenance?.excerpt?.trim()
      ? provenance.excerpt.trim().replace(/\s+/g, " ").slice(0, 180)
      : null;
    const find = this.db.query<{ id: string; stage: string | null }, [string]>(
      "SELECT id, stage FROM assistant_facts WHERE folded = ?",
    );
    const touch = this.db.query(
      "UPDATE assistant_facts SET updated_at = ?, mention_count = COALESCE(mention_count, 1) + 1, stage = ?, source_message_id = COALESCE(?, source_message_id), source_excerpt = COALESCE(?, source_excerpt) WHERE id = ?",
    );
    const insert = this.db.query(
      "INSERT INTO assistant_facts (id, project_id, text, folded, source, area, stage, expires_at, archive_reason, mention_count, source_message_id, source_excerpt, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'about', ?, NULL, NULL, 1, ?, ?, ?, ?)",
    );
    let added = 0;
    let touched = 0;
    for (const text of texts) {
      const clean = text.trim();
      const folded = factKey(projectId, clean);
      if (!folded) continue;
      const existing = find.get(folded);
      if (existing) {
        const nextStage =
          source === "user"
            ? "stated"
            : existing.stage === "tentative" || existing.stage === "archived"
              ? "observed"
              : (existing.stage ?? defaultStage);
        touch.run(at, nextStage, sourceMessageId, sourceExcerpt, existing.id);
        touched += 1;
      } else {
        insert.run(crypto.randomUUID(), projectId ?? null, clean, folded, source, defaultStage, sourceMessageId, sourceExcerpt, at, at);
        added += 1;
      }
    }
    if (added > 0) this.forgetOldestReadFacts(projectId ?? null);
    return { added, touched };
  }

  /** Adds or updates a single categorized memory with optional stage, expiry date, and provenance. */
  public addAssistantFactItem(
    input: {
      text: string;
      /** The project the fact is about; left out for a fact about the user. */
      projectId?: string | null;
      source?: "auto" | "user";
      area?: MemoryArea;
      stage?: MemoryStage;
      expiresAt?: string | null;
      sourceMessageId?: string | null;
      sourceExcerpt?: string | null;
    },
    now: Date = new Date(),
  ): AssistantFact | null {
    const clean = input.text.trim();
    const folded = factKey(input.projectId, clean);
    if (!folded) return null;
    const projectId = input.projectId ?? null;
    const at = now.toISOString();
    const source: "auto" | "user" = input.source ?? "user";
    const area = normalizeMemoryArea(input.area);
    const stage = normalizeMemoryStage(input.stage, source === "user" ? "stated" : "observed");
    const expiresAt = input.expiresAt && Number.isFinite(Date.parse(input.expiresAt)) ? input.expiresAt : null;
    const sourceMessageId = input.sourceMessageId?.trim() || null;
    const sourceExcerpt = input.sourceExcerpt?.trim()
      ? input.sourceExcerpt.trim().replace(/\s+/g, " ").slice(0, 180)
      : null;

    const existing = this.db
      .query<{ id: string }, [string]>("SELECT id FROM assistant_facts WHERE folded = ?")
      .get(folded);
    if (existing) {
      this.db
        .query(
          "UPDATE assistant_facts SET text = ?, area = ?, stage = ?, expires_at = ?, archive_reason = NULL, mention_count = COALESCE(mention_count, 1) + 1, source_message_id = COALESCE(?, source_message_id), source_excerpt = COALESCE(?, source_excerpt), updated_at = ? WHERE id = ?",
        )
        .run(clean, area, stage, expiresAt, sourceMessageId, sourceExcerpt, at, existing.id);
      return this.getAssistantFact(existing.id);
    }
    const id = crypto.randomUUID();
    this.db
      .query(
        "INSERT INTO assistant_facts (id, project_id, text, folded, source, area, stage, expires_at, archive_reason, mention_count, source_message_id, source_excerpt, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, ?, ?, ?, ?)",
      )
      .run(id, projectId, clean, folded, source, area, stage, expiresAt, sourceMessageId, sourceExcerpt, at, at);
    this.forgetOldestReadFacts(projectId);
    return this.getAssistantFact(id);
  }

  /**
   * The note already kept under this text, in this scope, that is not archived; null when there is
   * none. An import leaves such a note as it is.
   */
  public findActiveAssistantFact(text: string, projectId: string | null = null): AssistantFact | null {
    const folded = factKey(projectId, text.trim());
    if (!folded) return null;
    const row = this.db
      .query<{ id: string }, [string]>("SELECT id FROM assistant_facts WHERE folded = ? AND stage != 'archived'")
      .get(folded);
    return row ? this.getAssistantFact(row.id) : null;
  }

  /** Updates a saved memory's text, area, stage (including archive/restore), or expiry date. */
  public updateAssistantFact(
    id: string,
    patch: {
      text?: string;
      area?: MemoryArea;
      stage?: MemoryStage;
      expiresAt?: string | null;
      archiveReason?: string | null;
    },
    now: Date = new Date(),
  ): AssistantFact | null {
    const existing = this.getAssistantFact(id);
    if (!existing) return null;
    const at = now.toISOString();
    const nextText = typeof patch.text === "string" && patch.text.trim() ? patch.text.trim() : existing.text;
    if (!foldFact(nextText)) return null;
    // The key keeps the scope of the fact: it is edited where it stands, about the user or a project.
    const nextFolded = factKey(existing.projectId ?? null, nextText);
    const duplicate = this.db
      .query<{ id: string }, [string, string]>("SELECT id FROM assistant_facts WHERE folded = ? AND id != ?")
      .get(nextFolded, id);
    if (duplicate) return null;

    const nextArea = patch.area !== undefined ? normalizeMemoryArea(patch.area) : (existing.area ?? "about");
    const nextStage =
      patch.stage !== undefined
        ? normalizeMemoryStage(patch.stage, existing.stage ?? "observed")
        : (existing.stage ?? "observed");
    const nextExpires =
      patch.expiresAt === undefined
        ? (existing.expiresAt ?? null)
        : patch.expiresAt && Number.isFinite(Date.parse(patch.expiresAt))
          ? patch.expiresAt
          : null;
    const nextArchiveReason =
      nextStage === "archived"
        ? (patch.archiveReason ?? existing.archiveReason ?? null)
        : null;

    this.db
      .query(
        "UPDATE assistant_facts SET text = ?, folded = ?, area = ?, stage = ?, expires_at = ?, archive_reason = ?, updated_at = ? WHERE id = ?",
      )
      .run(nextText, nextFolded, nextArea, nextStage, nextExpires, nextArchiveReason, at, id);
    return this.getAssistantFact(id);
  }

  // Owner trust & autonomy rules

  public listRules(): AssistantRule[] {
    return this.db
      .query<AssistantRuleRow, []>("SELECT * FROM assistant_rules ORDER BY created_at DESC")
      .all()
      .map(mapAssistantRuleRow);
  }

  public addRule(input: { text: string; category?: RuleCategory }, now: Date = new Date()): AssistantRule | null {
    const clean = input.text.trim().slice(0, 300);
    if (!clean) return null;
    const id = crypto.randomUUID();
    const at = now.toISOString();
    const category = normalizeRuleCategory(input.category);
    this.db
      .query(
        "INSERT INTO assistant_rules (id, text, category, enabled, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)",
      )
      .run(id, clean, category, at, at);
    const row = this.db.query<AssistantRuleRow, [string]>("SELECT * FROM assistant_rules WHERE id = ?").get(id);
    return row ? mapAssistantRuleRow(row) : null;
  }

  public updateRule(
    id: string,
    patch: { text?: string; category?: RuleCategory; enabled?: boolean },
    now: Date = new Date(),
  ): AssistantRule | null {
    const row = this.db.query<AssistantRuleRow, [string]>("SELECT * FROM assistant_rules WHERE id = ?").get(id);
    if (!row) return null;
    const nextText = typeof patch.text === "string" && patch.text.trim() ? patch.text.trim().slice(0, 300) : row.text;
    const nextCat = patch.category !== undefined ? normalizeRuleCategory(patch.category) : normalizeRuleCategory(row.category);
    const nextEnabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : row.enabled;
    const at = now.toISOString();
    this.db
      .query("UPDATE assistant_rules SET text = ?, category = ?, enabled = ?, updated_at = ? WHERE id = ?")
      .run(nextText, nextCat, nextEnabled, at, id);
    const updated = this.db.query<AssistantRuleRow, [string]>("SELECT * FROM assistant_rules WHERE id = ?").get(id);
    return updated ? mapAssistantRuleRow(updated) : null;
  }

  public deleteRule(id: string): boolean {
    return this.db.query("DELETE FROM assistant_rules WHERE id = ?").run(id).changes > 0;
  }

  // Versioned learned skills / procedures

  public listLearnedSkills(): LearnedSkill[] {
    return this.db
      .query<LearnedSkillRow, []>("SELECT * FROM learned_skills ORDER BY updated_at DESC, name ASC")
      .all()
      .map(mapLearnedSkillRow);
  }

  public getLearnedSkill(id: string): LearnedSkill | null {
    const row = this.db.query<LearnedSkillRow, [string]>("SELECT * FROM learned_skills WHERE id = ?").get(id);
    return row ? mapLearnedSkillRow(row) : null;
  }

  /** Creates a new learned skill or appends a new version preserving prior body in history. */
  public upsertLearnedSkill(
    input: {
      id?: string;
      name: string;
      description?: string;
      body: string;
      note?: string;
      stale?: boolean;
      sourceSessionId?: string | null;
    },
    now: Date = new Date(),
  ): LearnedSkill | null {
    const name = input.name.trim().slice(0, 80);
    const body = input.body.trim().slice(0, 8000);
    if (!name || !body) return null;
    const description = (input.description ?? "").trim().slice(0, 240);
    const at = now.toISOString();

    const existingRow = input.id
      ? this.db.query<LearnedSkillRow, [string]>("SELECT * FROM learned_skills WHERE id = ?").get(input.id)
      : this.db.query<LearnedSkillRow, [string]>("SELECT * FROM learned_skills WHERE lower(name) = lower(?)").get(name);

    if (existingRow) {
      const existing = mapLearnedSkillRow(existingRow);
      const history = existing.history.slice(-9);
      if (existing.body !== body) {
        history.push({
          version: existing.version,
          body: existing.body,
          updatedAt: existing.updatedAt,
          ...(input.note ? { note: input.note } : {}),
        });
      }
      const nextVersion = existing.body !== body ? existing.version + 1 : existing.version;
      const stale = input.stale !== undefined ? (input.stale ? 1 : 0) : 0;
      this.db
        .query(
          "UPDATE learned_skills SET name = ?, description = ?, body = ?, version = ?, history_json = ?, stale = ?, updated_at = ? WHERE id = ?",
        )
        .run(name, description, body, nextVersion, JSON.stringify(history), stale, at, existing.id);
      return this.getLearnedSkill(existing.id);
    }

    const id = crypto.randomUUID();
    this.db
      .query(
        "INSERT INTO learned_skills (id, name, description, body, version, history_json, stale, source_session_id, created_at, updated_at) VALUES (?, ?, ?, ?, 1, '[]', 0, ?, ?, ?)",
      )
      .run(id, name, description, body, input.sourceSessionId ?? null, at, at);
    return this.getLearnedSkill(id);
  }

  /** Rolls a learned skill back to a previously recorded version, saving the current body into history. */
  public rollbackLearnedSkill(id: string, targetVersion: number, now: Date = new Date()): LearnedSkill | null {
    const existing = this.getLearnedSkill(id);
    if (!existing) return null;
    const snapshot = existing.history.find((v) => v.version === targetVersion);
    if (!snapshot) return null;
    const at = now.toISOString();
    const history = existing.history.slice(-9);
    history.push({
      version: existing.version,
      body: existing.body,
      updatedAt: existing.updatedAt,
      note: `Before rollback to v${targetVersion}`,
    });
    const nextVersion = existing.version + 1;
    this.db
      .query(
        "UPDATE learned_skills SET body = ?, version = ?, history_json = ?, stale = 0, updated_at = ? WHERE id = ?",
      )
      .run(snapshot.body, nextVersion, JSON.stringify(history), at, id);
    return this.getLearnedSkill(id);
  }

  public deleteLearnedSkill(id: string): boolean {
    return this.db.query("DELETE FROM learned_skills WHERE id = ?").run(id).changes > 0;
  }

  private forgetOldestReadFacts(projectId: string | null = null): void {
    // A scope is the user, or one project: each keeps its own size.
    const total = this.db
      .query<{ n: number }, [string | null]>("SELECT COUNT(*) AS n FROM assistant_facts WHERE project_id IS ?")
      .get(projectId)?.n ?? 0;
    const excess = total - MAX_STORED_FACTS;
    if (excess <= 0) return;
    this.db
      .query(
        "DELETE FROM assistant_facts WHERE id IN (SELECT id FROM assistant_facts WHERE project_id IS ? AND source = 'auto' ORDER BY updated_at ASC, created_at ASC LIMIT ?)",
      )
      .run(projectId, excess);
  }

  /**
   * Applies what an extraction answered, on one clock: the facts it proves false go, those it
   * says again are dated again, then the new ones are kept. Both lists name known facts, as a
   * title matches whatever its capitals and its accents. Only facts read from conversations are
   * concerned: on what the model says, one written by hand is neither forgotten nor dated again.
   * The facts are those of the user, or of one project when its id is given.
   */
  public applyFactUpdate(
    update: FactUpdate,
    now: Date = new Date(),
    provenance?: { messageId?: string | null; excerpt?: string | null },
    projectId?: string | null,
  ): { added: number; touched: number; forgotten: number } {
    const at = now.toISOString();
    const known = new Map(
      this.listAssistantFacts(MAX_STORED_FACTS, { projectId })
        .map((fact) => [foldFact(fact.text), fact] as const),
    );
    const touch = this.db.query("UPDATE assistant_facts SET updated_at = ? WHERE id = ?");
    let forgotten = 0;
    for (const text of update.forget) {
      const fact = known.get(foldFact(text));
      if (!fact || fact.source !== "auto") continue;
      if (this.deleteAssistantFact(fact.id)) forgotten += 1;
    }
    let touched = 0;
    for (const text of update.seen) {
      const fact = known.get(foldFact(text));
      if (!fact || fact.source !== "auto") continue;
      touch.run(at, fact.id);
      touched += 1;
    }
    const { added } = this.addAssistantFacts(update.add, "auto", now, provenance, projectId);
    return { added, touched, forgotten };
  }

  /**
   * Forgets the facts read from conversations that nothing said again for ninety days. One
   * written by hand is never forgotten this way. Returns how many went.
   */
  public forgetStaleFacts(now: Date = new Date()): number {
    const cutoff = new Date(now.getTime() - FACT_TTL_MS).toISOString();
    return this.db
      .query("DELETE FROM assistant_facts WHERE source = 'auto' AND updated_at <= ?")
      .run(cutoff).changes;
  }

  public deleteAssistantFact(id: string): boolean {
    return this.db.query("DELETE FROM assistant_facts WHERE id = ?").run(id).changes > 0;
  }

  /** Forgets every fact kept about the user, and returns how many went. The memory of a project stays. */
  public clearAssistantFacts(): number {
    return this.db.query("DELETE FROM assistant_facts WHERE project_id IS NULL").run().changes;
  }

  /** Forgets every fact kept about one project, and returns how many went. */
  public clearProjectFacts(projectId: string): number {
    return this.db.query("DELETE FROM assistant_facts WHERE project_id = ?").run(projectId).changes;
  }

  // Settings

  /** Archives one fact of the durable memory: the reason is kept on the row. */
  public archiveAssistantFact(id: string, reason: string): AssistantFact | null {
    return this.updateAssistantFact(id, { stage: "archived", archiveReason: reason });
  }

  /** Saves a whole patch of settings at once, as the console and the tools of the channel do. */
  public saveSettingsPatch(patch: Partial<ThinnySettings>): ThinnySettings {
    return this.updateSettings(patch);
  }

  /** Saves the servers of MCP of the built-in agent, after the normalizer has kept the whole ones. */
  public saveThinnyMcpServers(servers: ThinnyMcpServer[]): ThinnySettings {
    return this.updateSettings({ thinnyMcpServers: servers });
  }

  public getSettings(): ThinnySettings {
    const row = this.db
      .query<{ value_json: string }, [string]>("SELECT value_json FROM settings WHERE key = ?")
      .get("thinny_settings");
    if (!row) return normalizeSettings(null);
    try {
      const parsed = JSON.parse(row.value_json) as Record<string, unknown>;
      // A row written before the assistant lost its old name gives its settings their keys of today.
      renameLegacyAssistantSettings(parsed);
      return normalizeSettings(parsed);
    } catch {
      return normalizeSettings(null);
    }
  }

  public updateSettings(patch: Partial<ThinnySettings>): ThinnySettings {
    const current = this.getSettings();
    const merged: Record<string, unknown> = {
      ...current,
      ...patch,
      agentModels: {
        ...current.agentModels,
        ...(patch.agentModels ?? {}),
      },
      agentBinaries: {
        ...current.agentBinaries,
        ...(patch.agentBinaries ?? {}),
      },
      // An explicit null keeps the binding the settings already carry, as before.
      byokFlash: patch.byokFlash ?? current.byokFlash,
      byokDeep: patch.byokDeep ?? current.byokDeep,
    };
    // A patch that names an unknown mode changes nothing (D10, D16): the mode the settings
    // already carry stays, and the read maps a stored value of the wrong shape to the default.
    if (patch.subagentContextMode !== undefined && patch.subagentContextMode !== "all" && patch.subagentContextMode !== "delegated") merged.subagentContextMode = current.subagentContextMode;
    // The providers added by hand are kept as the page knows them. A patch that names them
    // replaces the list: the endpoint kept before the list existed must not bring its provider
    // back (the address of a provider is corrected through its own route). A patch that does not
    // name them keeps the list, and the endpoint kept before the list may still have its say.
    if (patch.byokCustomProviders !== undefined) delete merged.byokCustomBaseUrl;
    const updated = normalizeSettings(merged);
    this.db
      .query(
        `INSERT INTO settings (key, value_json) VALUES ('thinny_settings', ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
      )
      .run(JSON.stringify(updated));
    return updated;
  }

  // Vault
  // The database keeps what an entry is about; what it opens stays in the Keychain of the machine.

  public listVaultEntries(): VaultEntry[] {
    return this.db
      .query<VaultEntryRow, []>("SELECT * FROM vault_entries ORDER BY title COLLATE NOCASE ASC")
      .all()
      .map(mapVaultEntryRow);
  }

  public getVaultEntry(id: string): VaultEntry | null {
    const row = this.db.query<VaultEntryRow, [string]>("SELECT * FROM vault_entries WHERE id = ?").get(id);
    return row ? mapVaultEntryRow(row) : null;
  }

  /** Creates an entry, or changes the title, the site and the username of an existing one. */
  public upsertVaultEntry(
    input: { id?: string; title: string; url?: string; username?: string },
    now: Date = new Date(),
  ): VaultEntry | null {
    const title = input.title.trim().slice(0, 120);
    if (!title) return null;
    const url = vaultOrigin(input.url ?? "");
    const username = (input.username ?? "").trim().slice(0, 120);
    const at = now.toISOString();
    if (input.id) {
      if (!this.getVaultEntry(input.id)) return null;
      this.db
        .query("UPDATE vault_entries SET title = ?, url = ?, username = ?, updated_at = ? WHERE id = ?")
        .run(title, url, username, at, input.id);
      return this.getVaultEntry(input.id);
    }
    const id = crypto.randomUUID();
    this.db
      .query("INSERT INTO vault_entries (id, title, url, username, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, title, url, username, at, at);
    return this.getVaultEntry(id);
  }

  public deleteVaultEntry(id: string): boolean {
    return this.db.query("DELETE FROM vault_entries WHERE id = ?").run(id).changes > 0;
  }

  /** Notes that an entry was used: the review of the owner says when it last was. */
  public touchVaultEntry(id: string, now: Date = new Date()): void {
    this.db.query("UPDATE vault_entries SET last_used_at = ? WHERE id = ?").run(now.toISOString(), id);
  }

  // Schedules

  public listSchedules(): ScheduleRecord[] {
    return this.db.query<ScheduleRow, []>("SELECT * FROM schedules ORDER BY created_at ASC").all().map(mapScheduleRow);
  }

  public getSchedule(id: string): ScheduleRecord | null {
    const row = this.db.query<ScheduleRow, [string]>("SELECT * FROM schedules WHERE id = ?").get(id);
    return row ? mapScheduleRow(row) : null;
  }

  /** The enabled scheduled task that runs next, or null. A narrow read: one row, never the list. */
  public nextEnabledSchedule(): ScheduleRecord | null {
    const row = this.db
      .query<ScheduleRow, []>(
        "SELECT * FROM schedules WHERE enabled = 1 AND next_run_at IS NOT NULL ORDER BY next_run_at ASC LIMIT 1",
      )
      .get();
    return row ? mapScheduleRow(row) : null;
  }

  /** Inserts a schedule, or replaces every field of the one with the same id. */
  public upsertSchedule(schedule: ScheduleRecord): void {
    this.db
      .query(
        "INSERT INTO schedules (id, title, prompt, agent_type, project_id, cwd, timing_json, goal_json, target, enabled, only_when_changed, last_output_hash, session_id, last_run_at, next_run_at, run_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING",
      )
      .run(
        schedule.id,
        schedule.title,
        schedule.prompt,
        schedule.agentType,
        schedule.projectId,
        schedule.cwd,
        JSON.stringify(schedule.timing),
        schedule.goal ? JSON.stringify(schedule.goal) : null,
        schedule.target,
        schedule.enabled ? 1 : 0,
        schedule.onlyWhenChanged ? 1 : 0,
        schedule.lastOutputHash ?? null,
        schedule.sessionId,
        schedule.lastRunAt,
        schedule.nextRunAt,
        schedule.runCount,
        schedule.createdAt,
        schedule.updatedAt,
      );
    this.db
      .query(
        "UPDATE schedules SET title = ?, prompt = ?, agent_type = ?, project_id = ?, cwd = ?, timing_json = ?, goal_json = ?, target = ?, enabled = ?, only_when_changed = ?, last_output_hash = ?, session_id = ?, last_run_at = ?, next_run_at = ?, run_count = ?, updated_at = ? WHERE id = ?",
      )
      .run(
        schedule.title,
        schedule.prompt,
        schedule.agentType,
        schedule.projectId,
        schedule.cwd,
        JSON.stringify(schedule.timing),
        schedule.goal ? JSON.stringify(schedule.goal) : null,
        schedule.target,
        schedule.enabled ? 1 : 0,
        schedule.onlyWhenChanged ? 1 : 0,
        schedule.lastOutputHash ?? null,
        schedule.sessionId,
        schedule.lastRunAt,
        schedule.nextRunAt,
        schedule.runCount,
        schedule.updatedAt,
        schedule.id,
      );
  }

  public deleteSchedule(id: string): boolean {
    return this.db.query("DELETE FROM schedules WHERE id = ?").run(id).changes > 0;
  }

  /** Newest first; two runs of the same instant read by the order they came. */
  public listScheduleRuns(scheduleId: string, limit = SCHEDULE_RUNS_KEPT): ScheduleRun[] {
    return this.db
      .query<ScheduleRunRow, [string, number]>("SELECT * FROM schedule_runs WHERE schedule_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?")
      .all(scheduleId, limit)
      .map(mapScheduleRunRow);
  }

  public addScheduleRun(run: ScheduleRun): void {
    this.db
      .query("INSERT INTO schedule_runs (id, schedule_id, scheduled_for, session_id, status, reason, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(run.id, run.scheduleId, run.scheduledFor, run.sessionId, run.status, run.reason ?? null, run.error, run.createdAt);
    // Keep the history of each schedule bounded; two runs of the same instant are kept by the order they came.
    this.db
      .query("DELETE FROM schedule_runs WHERE schedule_id = ? AND id NOT IN (SELECT id FROM schedule_runs WHERE schedule_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)")
      .run(run.scheduleId, run.scheduleId, SCHEDULE_RUNS_KEPT);
  }

  public getScheduleRun(runId: string): ScheduleRun | null {
    const row = this.db.query<ScheduleRunRow, [string]>("SELECT * FROM schedule_runs WHERE id = ?").get(runId);
    return row ? mapScheduleRunRow(row) : null;
  }

  /** How the order of a run ended, kept on the run once its turn is over. False when the run is gone. */
  public setScheduleRunEnd(
    runId: string,
    end: {
      endedAt: string;
      end: RoutineRunEnd;
      reportHtml: string | null;
      recap: string | null;
      answer: string | null;
      pending: RoutinePending | null;
      unchanged: boolean;
      error?: string | null;
      /** How many wakes the run was sent, when that is known as it is read. */
      wakes?: number;
    }
  ): boolean {
    return (
      this.db
        .query(
          "UPDATE schedule_runs SET ended_at = ?, end = ?, report_html = ?, recap = ?, answer = ?, pending_json = ?, unchanged = ?, wakes = COALESCE(?, wakes), error = COALESCE(?, error) WHERE id = ?"
        )
        .run(
          end.endedAt,
          end.end,
          end.reportHtml,
          end.recap,
          end.answer,
          end.pending ? JSON.stringify(end.pending) : null,
          end.unchanged ? 1 : 0,
          end.wakes ?? null,
          end.error ?? null,
          runId
        ).changes > 0
    );
  }

  /**
   * The newest run of a schedule whose order a turn of the given session may still end: delivered,
   * and not over, or left waiting for work it left running, or ended without its page.
   */
  public latestOpenScheduleRun(scheduleId: string, sessionId: string): ScheduleRun | null {
    const row = this.db
      .query<ScheduleRunRow, [string, string]>(
        "SELECT * FROM schedule_runs WHERE schedule_id = ? AND session_id = ? AND status = 'completed' AND (end IS NULL OR end IN ('pending', 'silent', 'unfinished')) ORDER BY created_at DESC, rowid DESC LIMIT 1"
      )
      .get(scheduleId, sessionId);
    return row ? mapScheduleRunRow(row) : null;
  }

  /** Moves a run from an end that still waited to a final one, and says why. False when the run is gone. */
  public setScheduleRunEndState(runId: string, end: RoutineRunEnd, error: string | null): boolean {
    return this.db.query("UPDATE schedule_runs SET end = ?, error = ? WHERE id = ?").run(end, error, runId).changes > 0;
  }

  /** The newest run of a schedule delivered to the given session, ended or not. */
  public latestScheduleRunOfSession(scheduleId: string, sessionId: string): ScheduleRun | null {
    const row = this.db
      .query<ScheduleRunRow, [string, string]>(
        "SELECT * FROM schedule_runs WHERE schedule_id = ? AND session_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1"
      )
      .get(scheduleId, sessionId);
    return row ? mapScheduleRunRow(row) : null;
  }

  /** The runs delivered before their end was read: their turn is over, but nothing says how it ended. */
  public scheduleRunsWithoutEnd(): ScheduleRun[] {
    return this.db
      .query<ScheduleRunRow, []>("SELECT * FROM schedule_runs WHERE status = 'completed' AND end IS NULL ORDER BY created_at ASC")
      .all()
      .map(mapScheduleRunRow);
  }

  /** Counts one wake sent for a run. Answers how many were sent since the run was launched. */
  public addScheduleRunWake(runId: string): number {
    this.db.query("UPDATE schedule_runs SET wakes = wakes + 1 WHERE id = ?").run(runId);
    return this.db.query<{ wakes: number }, [string]>("SELECT wakes FROM schedule_runs WHERE id = ?").get(runId)?.wakes ?? 0;
  }

  /**
   * The last answer the agent wrote in a session from a time on, and before a time when one is
   * given. Null without one.
   */
  public answerSince(
    sessionId: string,
    fromIso: string,
    beforeIso: string | null = null
  ): { content: string; createdAt: string } | null {
    const row = this.db
      .query<{ content: string; created_at: string }, [string, string, string | null, string | null]>(
        "SELECT content, created_at FROM messages WHERE session_id = ? AND role = 'assistant' AND (kind IS NULL OR kind = 'text') AND created_at >= ? AND (? IS NULL OR created_at < ?) ORDER BY created_at DESC, rowid DESC LIMIT 1"
      )
      .get(sessionId, fromIso, beforeIso, beforeIso);
    return row ? { content: row.content, createdAt: row.created_at } : null;
  }

  /**
   * The stretch of the transcript where the answer of a run delivered before its end was kept
   * stands: from the order that started it until the next order sent to the session. The row of a
   * run carries the time of its tick, a moment before its order is stored (from a few
   * milliseconds to a few seconds on a real base), so the order of the run is the first one
   * stored at or after that time when it came soon; an order that came much later belongs to
   * another run and only ends the stretch.
   */
  public legacyRunWindow(sessionId: string, createdAt: string): { from: string; before: string | null } {
    const own = this.db
      .query<{ rowid: number; created_at: string }, [string, string]>(
        "SELECT rowid, created_at FROM messages WHERE session_id = ? AND role = 'user' AND created_at >= ? ORDER BY created_at ASC, rowid ASC LIMIT 1"
      )
      .get(sessionId, createdAt);
    if (!own) return { from: createdAt, before: null };
    if (Date.parse(own.created_at) - Date.parse(createdAt) > OWN_ORDER_DELAY_MS) {
      return { from: createdAt, before: own.created_at };
    }
    const next = this.db
      .query<{ created_at: string }, [string, number]>(
        "SELECT created_at FROM messages WHERE session_id = ? AND role = 'user' AND rowid > ? ORDER BY created_at ASC, rowid ASC LIMIT 1"
      )
      .get(sessionId, own.rowid);
    return { from: own.created_at, before: next?.created_at ?? null };
  }

  // The page of a scheduled task

  public listScheduleProposals(scheduleId: string): RoutineProposal[] {
    return this.db
      .query<ScheduleProposalRow, [string]>("SELECT * FROM schedule_proposals WHERE schedule_id = ? ORDER BY created_at ASC, rowid ASC")
      .all(scheduleId)
      .map(mapScheduleProposalRow);
  }

  public getScheduleProposal(id: string): RoutineProposal | null {
    const row = this.db.query<ScheduleProposalRow, [string]>("SELECT * FROM schedule_proposals WHERE id = ?").get(id);
    return row ? mapScheduleProposalRow(row) : null;
  }

  public addScheduleProposal(
    input: RoutineProposalDraft & {
      scheduleId: string;
      runId: string | null;
      source: RoutineProposal["source"];
      createdAt: string;
      id?: string;
    }
  ): RoutineProposal {
    const proposal: RoutineProposal = {
      id: input.id ?? crypto.randomUUID(),
      scheduleId: input.scheduleId,
      source: input.source,
      runId: input.runId,
      title: input.title,
      why: input.why,
      order: input.order,
      acceptance: input.acceptance,
      verifyCommand: input.verifyCommand,
      patch: input.patch,
      state: "proposed",
      sessionId: null,
      createdAt: input.createdAt,
      decidedAt: null,
    };
    this.db
      .query(
        "INSERT INTO schedule_proposals (id, schedule_id, run_id, source, title, why, order_text, acceptance_json, verify_command, patch_json, state, session_id, created_at, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      )
      .run(
        proposal.id,
        proposal.scheduleId,
        proposal.runId,
        proposal.source,
        proposal.title,
        proposal.why,
        proposal.order,
        JSON.stringify(proposal.acceptance),
        proposal.verifyCommand,
        proposal.patch ? JSON.stringify(proposal.patch) : null,
        proposal.state,
        proposal.sessionId,
        proposal.createdAt,
        proposal.decidedAt
      );
    return proposal;
  }

  /** Moves a proposal to a state: the session that builds it and when it was decided go with it. */
  public updateScheduleProposal(
    id: string,
    patch: { state: RoutineProposalState; sessionId?: string | null; decidedAt?: string | null }
  ): boolean {
    return (
      this.db
        .query("UPDATE schedule_proposals SET state = ?, session_id = COALESCE(?, session_id), decided_at = COALESCE(?, decided_at) WHERE id = ?")
        .run(patch.state, patch.sessionId ?? null, patch.decidedAt ?? null, id).changes > 0
    );
  }

  /** A proposal said accepted that could not be built goes back to waiting for a decision, as if none came. */
  public reopenScheduleProposal(id: string): boolean {
    return (
      this.db
        .query("UPDATE schedule_proposals SET state = 'proposed', session_id = NULL, decided_at = NULL WHERE id = ? AND state = 'accepted'")
        .run(id).changes > 0
    );
  }

  /**
   * A build stopped from outside the work goes back to waiting for a decision, as if none came.
   * The session that stopped stays on it, so the page can say why it came back.
   */
  public rewaitScheduleProposal(id: string): boolean {
    return (
      this.db
        .query("UPDATE schedule_proposals SET state = 'proposed', decided_at = NULL WHERE id = ? AND state = 'accepted'")
        .run(id).changes > 0
    );
  }

  /** The proposals a session builds: those validated and handed to it. */
  public scheduleProposalsOfSession(sessionId: string): RoutineProposal[] {
    return this.db
      .query<ScheduleProposalRow, [string]>("SELECT * FROM schedule_proposals WHERE session_id = ? AND state IN ('accepted', 'done', 'failed') ORDER BY created_at ASC")
      .all(sessionId)
      .map(mapScheduleProposalRow);
  }

  /** When a run that waits for its page is woken. One wait at the most per run. */
  public setRoutineWake(wake: RoutineWakeRow): void {
    this.db
      .query(
        "INSERT INTO routine_wakes (run_id, schedule_id, session_id, at) VALUES (?, ?, ?, ?) ON CONFLICT(run_id) DO UPDATE SET session_id = excluded.session_id, at = excluded.at"
      )
      .run(wake.run_id, wake.schedule_id, wake.session_id, wake.at);
  }

  /** Forgets the wake of one run, or of every run of a schedule. */
  public clearRoutineWake(scheduleId: string, runId?: string): void {
    if (runId === undefined) {
      this.db.query("DELETE FROM routine_wakes WHERE schedule_id = ?").run(scheduleId);
      return;
    }
    this.db.query("DELETE FROM routine_wakes WHERE schedule_id = ? AND run_id = ?").run(scheduleId, runId);
  }

  public listRoutineWakes(): RoutineWakeRow[] {
    return this.db.query<RoutineWakeRow, []>("SELECT * FROM routine_wakes ORDER BY at ASC").all();
  }

  // Search

  /**
   * Sessions whose title, summary or messages contain every word of the query. Message
   * matches come first with an extract around the match, most recent session first.
   */
  public searchSessions(query: string, limit = 30): SearchResult[] {
    const needle = query.trim();
    if (!needle) return [];
    const results = new Map<string, SearchResult>();

    const match = buildSearchMatch(needle);
    if (match) {
      const rows = this.db
        .query<{ session_id: string; snippet: string; created_at: string }, [string, number]>("SELECT m.session_id, snippet(messages_fts, 0, '\u0001', '\u0002', '...', 12) AS snippet, m.created_at FROM messages_fts JOIN messages m ON m.rowid = messages_fts.rowid WHERE messages_fts MATCH ? ORDER BY m.created_at DESC LIMIT ?")
        .all(match, 400);
      for (const row of rows) {
        if (results.has(row.session_id)) continue;
        const session = this.getSession(row.session_id);
        if (!session) continue;
        results.set(session.id, {
          sessionId: session.id,
          title: session.title,
          projectName: session.projectName,
          agentType: session.agentType,
          status: session.status,
          archivedAt: session.archivedAt,
          parentNativeId: session.parentNativeId ?? null,
          snippet: cleanSnippet(row.snippet),
          createdAt: session.createdAt,
          lastActivityAt: session.lastActivityAt ?? session.updatedAt,
        });
      }
    }

    const foldedNeedle = foldSearchText(needle);
    if (foldedNeedle) {
      // The search is not filtered: a subagent is found like any session, and says it is one.
      for (const session of this.listSessions({ subagents: "show" })) {
        if (results.has(session.id)) continue;
        const haystack = `${foldSearchText(session.title)} ${foldSearchText(session.lastSummary)}`;
        if (!haystack.includes(foldedNeedle)) continue;
        results.set(session.id, {
          sessionId: session.id,
          title: session.title,
          projectName: session.projectName,
          agentType: session.agentType,
          status: session.status,
          archivedAt: session.archivedAt,
          parentNativeId: session.parentNativeId ?? null,
          // The summary carries raw Markdown: the marks go before the interface shows it.
          snippet: plainSnippet(session.lastSummary || session.title, needle.split(/\s+/)),
          createdAt: session.createdAt,
          lastActivityAt: session.lastActivityAt ?? session.updatedAt,
        });
      }
    }

    return Array.from(results.values())
      .sort((a, b) => (b.lastActivityAt ?? "").localeCompare(a.lastActivityAt ?? ""))
      .slice(0, limit);
  }

  // Specialists
  // A specialist is a record: what it is lives here, and the orchestrator invokes it by briefing an order with it.

  /** The specialists, the most recently invoked first; the forgotten ones only when asked for. */
  public listSubagents(): SubagentDefinition[] {
    return this.db.query<SubagentRow, []>("SELECT * FROM subagents ORDER BY name COLLATE NOCASE, slug").all().map(mapSubagentRow);
  }

  public getSubagent(id: string): SubagentDefinition | null {
    const row = this.db.query<SubagentRow, [string]>("SELECT * FROM subagents WHERE id = ?").get(id);
    return row ? mapSubagentRow(row) : null;
  }

  public findSubagentBySlug(slug: string): SubagentDefinition | null {
    const row = this.db.query<SubagentRow, [string]>("SELECT * FROM subagents WHERE slug = ?").get(slug);
    return row ? mapSubagentRow(row) : null;
  }

  public createSubagent(input: SubagentDraft & { slug: string; source?: string }): SubagentDefinition {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db.query(`
      INSERT INTO subagents (id, slug, name, description, instructions, tools_json, model, skills_json, source, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, input.slug, input.name, input.description ?? "", input.instructions ?? "",
      JSON.stringify(input.tools ?? []), input.model ?? "", JSON.stringify(input.skills ?? []), input.source ?? "", now, now);
    return this.getSubagent(id)!;
  }

  public updateSubagent(id: string, patch: SubagentPatch): SubagentDefinition | null {
    return this.db.transaction(() => {
      const current = this.getSubagent(id);
      if (!current) return null;
      const next = { ...current, ...patch };
      const now = new Date().toISOString();
      const retiredAt = next.available ? null : current.retiredAt ?? now;
      this.db.query(`
        UPDATE subagents SET name = ?, description = ?, instructions = ?, tools_json = ?, model = ?,
          skills_json = ?, available = ?, retired_at = ?, updated_at = ? WHERE id = ?
      `).run(next.name, next.description, next.instructions, JSON.stringify(next.tools), next.model,
        JSON.stringify(next.skills), Number(next.available), retiredAt, now, id);
      return this.getSubagent(id);
    })();
  }

  public listSpecialists(includeRetired = false): SpecialistAgent[] {
    const rows = this.db
      .query<SpecialistRow, []>("SELECT * FROM specialists ORDER BY last_run_at DESC, created_at DESC")
      .all();
    const working = this.listWorkingSpecialistIds();
    return rows
      .filter((row) => includeRetired || row.retired_at === null)
      .map((row) => {
        const specialist = mapSpecialistRow(row);
        const state: SpecialistState =
          specialist.state === "standby" && working.includes(specialist.id) ? "working" : specialist.state;
        return state === specialist.state ? specialist : { ...specialist, state };
      });
  }

  public getSpecialist(id: string): SpecialistAgent | null {
    const row = this.db.query<SpecialistRow, [string]>("SELECT * FROM specialists WHERE id = ?").get(id);
    return row ? mapSpecialistRow(row) : null;
  }

  /** The specialist, forgotten or not, whose slug is this one. */
  public findSpecialistBySlug(slug: string): SpecialistAgent | null {
    const row = this.db.query<SpecialistRow, [string]>("SELECT * FROM specialists WHERE slug = ?").get(slug);
    return row ? mapSpecialistRow(row) : null;
  }

  public createSpecialist(input: NewSpecialistInput): SpecialistAgent {
    const at = input.createdAt ?? new Date().toISOString();
    const id = crypto.randomUUID();
    this.db
      .query(
        `INSERT INTO specialists (
          id, slug, name, domain, mission, instructions, triggers_json, skills_json, runtime, model, tier,
          created_from, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.slug,
        input.name,
        input.domain,
        input.mission ?? "",
        input.instructions ?? "",
        JSON.stringify(input.triggers ?? []),
        JSON.stringify(input.skills ?? []),
        input.runtime,
        input.model ?? "",
        input.tier,
        input.createdFrom ?? "",
        at,
        at,
      );
    return this.getSpecialist(id)!;
  }

  /**
   * Changes a specialist, most often by hand. A key left out is left as it is, and an empty
   * line of work means the name of the specialist: the name the patch carries when it carries
   * one, else the name stored.
   */
  public updateSpecialist(
    id: string,
    patch: {
      name?: string;
      model?: string;
      tier?: AgentTier;
      retiredAt?: string | null;
      domain?: string;
      mission?: string;
      instructions?: string;
      triggers?: readonly string[];
      skills?: readonly string[];
    },
  ): SpecialistAgent | null {
    const row = this.db.query<SpecialistRow, [string]>("SELECT * FROM specialists WHERE id = ?").get(id);
    if (!row) return null;
    // Forgetting dates the row; waking it clears the date. Untouched, the row keeps what it has.
    const retiredAt = patch.retiredAt === undefined ? row.retired_at : patch.retiredAt === null ? null : patch.retiredAt;
    const tier = patch.tier !== undefined && AGENT_TIERS.includes(patch.tier) ? patch.tier : row.tier;
    const name = patch.name?.trim() ? patch.name.trim().slice(0, 80) : row.name;
    const words = (value: readonly string[] | undefined, kept: string): string =>
      value === undefined ? kept : JSON.stringify(Array.from(new Set(value.map((item) => item.trim().slice(0, 80)).filter(Boolean))).slice(0, 20));
    this.db
      .query("UPDATE specialists SET name = ?, model = ?, tier = ?, retired_at = ?, domain = ?, mission = ?, instructions = ?, triggers_json = ?, skills_json = ?, updated_at = ? WHERE id = ?")
      .run(
        name,
        typeof patch.model === "string" ? patch.model.trim().slice(0, 80) : row.model,
        tier,
        retiredAt,
        patch.domain !== undefined ? patch.domain.trim().slice(0, 80) || name : row.domain,
        typeof patch.mission === "string" ? patch.mission.trim().slice(0, 2000) : row.mission,
        typeof patch.instructions === "string" ? patch.instructions.trim().slice(0, 8000) : row.instructions,
        words(patch.triggers, row.triggers_json),
        words(patch.skills, row.skills_json),
        new Date().toISOString(),
        id,
      );
    return this.getSpecialist(id);
  }

  /** Notes that the specialist was invoked: one more order and the date. A forgotten specialist wakes. */
  public recordSpecialistRun(id: string, at: string): void {
    this.db
      .query("UPDATE specialists SET runs = runs + 1, last_run_at = ?, retired_at = NULL, updated_at = ? WHERE id = ?")
      .run(at, at, id);
  }

  /** Notes how the turn of an order ended: one more failure when it failed, and its cost when it reported one. */
  public recordSpecialistOutcome(id: string, ok: boolean, costUsd: number, at: string): void {
    this.db
      .query("UPDATE specialists SET failures = failures + ?, cost_usd = cost_usd + ?, updated_at = ? WHERE id = ?")
      .run(ok ? 0 : 1, Number.isFinite(costUsd) && costUsd > 0 ? costUsd : 0, at, id);
  }

  /** The specialist a session is handed to. Later orders there are briefed with it. */
  public setSessionSpecialistId(sessionId: string, specialistId: string | null): SessionRecord | null {
    this.db.query("UPDATE sessions SET specialist_id = ? WHERE id = ?").run(specialistId, sessionId);
    return this.getSession(sessionId);
  }

  /** The specialists with a session working on an order. */
  public listWorkingSpecialistIds(): string[] {
    return this.db
      .query<{ specialist_id: string }, []>(
        "SELECT DISTINCT specialist_id FROM sessions WHERE specialist_id IS NOT NULL AND status IN ('running', 'waiting_approval')",
      )
      .all()
      .map((row) => row.specialist_id);
  }

  /** How much a project used each specialist: its sessions, and the latest of their dates, in one grouped read. */
  public specialistUseOf(projectId: string): Array<{ specialistId: string; sessions: number; lastAt: string | null }> {
    return this.db
      .query<{ specialist_id: string; sessions: number; last_at: string | null }, [string]>(
        "SELECT specialist_id, COUNT(*) AS sessions, MAX(COALESCE(last_activity_at, updated_at)) AS last_at FROM sessions WHERE project_id = ? AND specialist_id IS NOT NULL GROUP BY specialist_id",
      )
      .all(projectId)
      .map((row) => ({ specialistId: row.specialist_id, sessions: row.sessions, lastAt: row.last_at }));
  }

  /**
   * Forgets the specialists invoked least recently until no more than `keep` remain. One never
   * invoked counts by its creation, so the specialist just written is not the first forgotten.
   */
  public retireSpecialistsBeyond(keep: number, at: string): number {
    const rows = this.db
      .query<{ id: string }, []>(
        "SELECT id FROM specialists WHERE retired_at IS NULL ORDER BY coalesce(last_run_at, created_at) ASC, created_at ASC",
      )
      .all();
    let retired = 0;
    for (const row of rows.slice(0, Math.max(0, rows.length - keep))) {
      this.db.query("UPDATE specialists SET retired_at = ?, updated_at = ? WHERE id = ?").run(at, at, row.id);
      retired += 1;
    }
    return retired;
  }

  /** Links a phone. Its token is kept hashed: the daemon compares hashes and never reads it back. */
  public createRemoteDevice(input: { name: string; tokenHash: string; createdAt: string }): RemoteDevice {
    const id = crypto.randomUUID();
    this.db
      .query("INSERT INTO remote_devices (id, name, token_hash, created_at, last_seen_at, revoked_at) VALUES (?, ?, ?, ?, NULL, NULL)")
      .run(id, input.name, input.tokenHash, input.createdAt);
    return { id, name: input.name, createdAt: input.createdAt, lastSeenAt: null, revokedAt: null };
  }

  /** The phone that holds the token hashed this way, revoked or not: the caller tells the two apart. */
  public findRemoteDeviceByTokenHash(tokenHash: string): RemoteDevice | null {
    const row = this.db
      .query<RemoteDeviceRow, [string]>("SELECT id, name, created_at, last_seen_at, revoked_at FROM remote_devices WHERE token_hash = ?")
      .get(tokenHash);
    return row ? mapRemoteDevice(row) : null;
  }

  /** One phone by its id, or null: the first ear reads a phone again before it trusts the header of a device. */
  public findRemoteDeviceById(id: string): RemoteDevice | null {
    const row = this.db
      .query<RemoteDeviceRow, [string]>("SELECT id, name, created_at, last_seen_at, revoked_at FROM remote_devices WHERE id = ?")
      .get(id);
    return row ? mapRemoteDevice(row) : null;
  }

  /** The linked phones: those still accepted first, the latest linked first. */
  public listRemoteDevices(): RemoteDevice[] {
    return this.db
      .query<RemoteDeviceRow, []>(
        "SELECT id, name, created_at, last_seen_at, revoked_at FROM remote_devices ORDER BY revoked_at IS NOT NULL, created_at DESC",
      )
      .all()
      .map(mapRemoteDevice);
  }

  public touchRemoteDevice(id: string, at: string): void {
    this.db.query("UPDATE remote_devices SET last_seen_at = ? WHERE id = ?").run(at, id);
  }

  /** Revokes a phone. Answers true when it was still accepted: a phone revoked twice changes nothing. */
  public revokeRemoteDevice(id: string, at: string): boolean {
    const result = this.db.transaction(() => {
      const changed = this.db.query("UPDATE remote_devices SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").run(at, id);
      // A phone cut out cannot receive a push any more: its subscriptions leave with it.
      this.db.query("DELETE FROM push_subscriptions WHERE device_id = ?").run(id);
      return changed.changes > 0;
    })();
    return result;
  }

  /**
   * Keeps the push subscription of a phone, under its endpoint: the same endpoint written again
   * from the same phone replaces the old line, with its dates of success and failure. Answers the
   * row as the base holds it.
   */
  public keepPushSubscription(input: { deviceId: string; endpoint: string; p256dh: string; auth: string; createdAt: string }): PushSubscriptionRow {
    const id = crypto.randomUUID();
    this.db
      .query(
        `INSERT INTO push_subscriptions (id, device_id, endpoint, p256dh, auth, created_at, last_success_at, last_failure_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)
         ON CONFLICT(endpoint) DO UPDATE SET
           device_id = excluded.device_id,
           p256dh = excluded.p256dh,
           auth = excluded.auth,
           created_at = excluded.created_at,
           last_success_at = NULL,
           last_failure_at = NULL`,
      )
      .run(id, input.deviceId, input.endpoint, input.p256dh, input.auth, input.createdAt);
    const row = this.db.query<PushSubscriptionRow, [string]>("SELECT * FROM push_subscriptions WHERE id = ?").get(id);
    if (!row) {
      // The write hit an endpoint that another write replaced in the same instant: read the
      // winner back, it is the subscription of the phone from now on.
      const winner = this.db
        .query<PushSubscriptionRow, [string, string]>("SELECT * FROM push_subscriptions WHERE device_id = ? AND endpoint = ?")
        .get(input.deviceId, input.endpoint);
      if (!winner) throw new Error("the push subscription could not be kept");
      return winner;
    }
    return row;
  }

  /** Every push subscription, the oldest first. The keys stay in the daemon. */
  public listPushSubscriptions(): PushSubscriptionRow[] {
    return this.db
      .query<PushSubscriptionRow, []>("SELECT * FROM push_subscriptions ORDER BY created_at ASC")
      .all();
  }

  /** The subscriptions of one phone. */
  public listPushSubscriptionsOfDevice(deviceId: string): PushSubscriptionRow[] {
    return this.db
      .query<PushSubscriptionRow, [string]>("SELECT * FROM push_subscriptions WHERE device_id = ? ORDER BY created_at ASC")
      .all(deviceId);
  }

  /** Notes when a subscription last answered: a success or a failure, with the date of the send. */
  public markPushSubscription(id: string, success: boolean, at: string): boolean {
    const column = success ? "last_success_at" : "last_failure_at";
    const result = this.db.query(`UPDATE push_subscriptions SET ${column} = ? WHERE id = ?`).run(at, id);
    return result.changes > 0;
  }

  /** Forgets one subscription. Answers false when there was none. */
  public forgetPushSubscription(id: string): boolean {
    return this.db.query("DELETE FROM push_subscriptions WHERE id = ?").run(id).changes > 0;
  }

  /** Forgets every subscription of a phone: it asked for it, or it lost its browser key. */
  public forgetPushSubscriptionsOfDevice(deviceId: string): number {
    return this.db.query("DELETE FROM push_subscriptions WHERE device_id = ?").run(deviceId).changes;
  }

  /** Forgets every subscription, whoever holds it: the owner turned push off. */
  public forgetAllPushSubscriptions(): number {
    return this.db.query("DELETE FROM push_subscriptions").run().changes;
  }

  /** The voices created from a description, the newest first. */
  public listTtsVoices(): TtsDesignedVoice[] {
    return this.db
      .query<{ id: string; name: string; description: string; language: string; seed: number; created_at: string }, []>(
        "SELECT id, name, description, language, seed, created_at FROM tts_voices ORDER BY created_at DESC",
      )
      .all()
      .map((row) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        language: row.language === "en" ? "en" : "fr",
        seed: row.seed,
        createdAt: row.created_at,
      }));
  }

  public createTtsVoice(row: { id: string; name: string; description: string; language: "fr" | "en"; seed: number; createdAt: string }): TtsDesignedVoice {
    this.db
      .query("INSERT INTO tts_voices (id, name, description, language, seed, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(row.id, row.name, row.description, row.language, row.seed, row.createdAt);
    return { ...row };
  }

  public deleteTtsVoice(id: string): boolean {
    return this.db.query("DELETE FROM tts_voices WHERE id = ?").run(id).changes > 0;
  }
}

interface RemoteDeviceRow {
  id: string;
  name: string;
  created_at: string;
  last_seen_at: string | null;
  revoked_at: string | null;
}

/** A push subscription as the base holds it: the keys of the browser stay inside the daemon. */
export interface PushSubscriptionRow {
  id: string;
  device_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  created_at: string;
  last_success_at: string | null;
  last_failure_at: string | null;
}

function mapRemoteDevice(row: RemoteDeviceRow): RemoteDevice {
  return {
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    revokedAt: row.revoked_at,
  };
}
