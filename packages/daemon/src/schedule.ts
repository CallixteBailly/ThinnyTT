import { existsSync } from "node:fs";
import {
  routineHeadline,
  routineRunOutcome,
  splitTaskOutput,
  type AgentType,
  type ScheduleRecord,
  type ScheduleRun,
  type ScheduleTiming,
  type SessionGoalInput,
  type ServerEvent,
  type SlimeRoutineItem,
} from "@thinnytt/shared";
import type { ThinnyDatabase } from "./db";
import { normalizeGoalCap, normalizeGoalMaxRounds, normalizeGoalObjective, normalizeGoalVerifyCommand } from "./harness";
import { AWAKE_BLOCK_TEXT, type AwakeBlock, type AwakeReading } from "./machine-awake";

/** How often the daemon looks for a schedule whose time has come. */
export const SCHEDULER_TICK_MS = 20_000;
/** Longest delay an occurrence may have and still be caught up: one hour. */
export const CATCH_UP_GRACE_MS = 60 * 60_000;
/** Longest accepted interval: thirty days. */
const EVERY_MAX_MINUTES = 24 * 60 * 30;
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export class ScheduleValidationError extends Error {}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** Monday is 1 and Sunday is 7, as in the ISO week. */
export function weekdayIso(date: Date): number {
  return ((date.getDay() + 6) % 7) + 1;
}

function localTime(value: unknown): string {
  const match = typeof value === "string" ? value.trim().match(/^(\d{1,2}):(\d{2})$/) : null;
  if (!match) throw new ScheduleValidationError("time must be written as HH:mm");
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) throw new ScheduleValidationError("time must be written as HH:mm");
  return `${pad2(hours)}:${pad2(minutes)}`;
}

/** Checks a timing and returns it in its stored form. The reason of a refusal is a short sentence. */
export function normalizeScheduleTiming(input: unknown, now: Date): ScheduleTiming {
  const record = input && typeof input === "object" ? (input as Record<string, unknown>) : null;
  if (!record) throw new ScheduleValidationError("timing is required");
  if (record.kind === "once") {
    const at = typeof record.at === "string" ? Date.parse(record.at) : Number.NaN;
    if (!Number.isFinite(at)) throw new ScheduleValidationError("at must be a date and time");
    if (at <= now.getTime()) throw new ScheduleValidationError("at must be in the future");
    return { kind: "once", at: new Date(at).toISOString() };
  }
  if (record.kind === "every") {
    const minutes = Number(record.everyMinutes);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > EVERY_MAX_MINUTES) {
      throw new ScheduleValidationError(`everyMinutes must be a whole number from 1 to ${EVERY_MAX_MINUTES}`);
    }
    return { kind: "every", everyMinutes: minutes };
  }
  if (record.kind === "daily") {
    return { kind: "daily", time: localTime(record.time) };
  }
  if (record.kind === "weekly") {
    const weekdays = Array.isArray(record.weekdays)
      ? Array.from(
          new Set(
            record.weekdays
              .map(Number)
              .filter((day) => Number.isInteger(day) && day >= 1 && day <= 7),
          ),
        ).sort((a, b) => a - b)
      : [];
    if (weekdays.length === 0) {
      throw new ScheduleValidationError(`weekdays must name days from 1 (${WEEKDAYS[0]}) to 7 (${WEEKDAYS[6]})`);
    }
    return { kind: "weekly", weekdays, time: localTime(record.time) };
  }
  throw new ScheduleValidationError("timing.kind must be once, every, daily or weekly");
}

/**
 * The first occurrence strictly after `after`. Intervals stay aligned on `anchor`, the
 * occurrence planned before; calendar rules use the local clock. Null when nothing follows.
 */
export function nextRunAt(timing: ScheduleTiming, after: Date, anchor: Date): Date | null {
  if (timing.kind === "once") {
    const at = Date.parse(timing.at);
    return at > after.getTime() ? new Date(at) : null;
  }
  if (timing.kind === "every") {
    const step = timing.everyMinutes * 60_000;
    const elapsed = after.getTime() - anchor.getTime();
    return new Date(anchor.getTime() + (Math.floor(elapsed / step) + 1) * step);
  }
  const [hours, minutes] = timing.time.split(":").map(Number);
  // Eight days cover a week from any starting day.
  for (let dayOffset = 0; dayOffset <= 8; dayOffset++) {
    const candidate = new Date(after);
    candidate.setDate(candidate.getDate() + dayOffset);
    candidate.setHours(hours ?? 0, minutes ?? 0, 0, 0);
    if (timing.kind === "weekly" && !timing.weekdays.includes(weekdayIso(candidate))) continue;
    if (candidate.getTime() > after.getTime()) return candidate;
  }
  return null;
}

/** Refuses a value that is not one of the agents a scheduled task may run, as the orchestrator gives them. */
function agentTypeOrThrow(value: unknown, unattended: readonly string[]): AgentType {
  if (typeof value === "string" && unattended.includes(value)) return value as AgentType;
  throw new ScheduleValidationError(`agentType must be one of: ${unattended.join(", ")}`);
}

function optionalText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** What starting a run led to. */
export type ScheduleDelivery =
  | { sessionId: string }
  | { skipped: string }
  | { failed: string };

export interface ScheduleRunnerHost {
  onRun?(schedule: ScheduleRecord, run: ScheduleRun): void;
  /** A task was created or changed: the page that follows it is written again. */
  onChanged?(scheduleId: string): void;
  /** A task was deleted, with the page that followed it. */
  onRemoved?(scheduleId: string): void;
  db: ThinnyDatabase;
  now(): Date;
  emit(event: ServerEvent): void;
  /** The agents a task may run: those whose adapter declares itself unattended. Read late, from the orchestrator. */
  unattendedAgents(): readonly string[];
  /** Starts the run: a new session, or an order sent to the reused session. */
  deliver(schedule: ScheduleRecord): Promise<ScheduleDelivery>;
  /**
   * A run that ended in error has just been recorded. The host may tell it (a push): called
   * after the run is in the base, never awaited, and the host holds its own failures.
   */
  onScheduleFailed?(schedule: ScheduleRecord, run: ScheduleRun): void;
  /** A periodic check that failed. It is reported, never thrown: it runs on a timer. */
  onError?(error: unknown): void;
  /**
   * Whether the Mac is awake for good, so a run may start. A laptop closed on its battery wakes
   * for a moment every few minutes, and a run started there is cut at the next sleep. Left out:
   * nothing holds a run.
   */
  mayStart?(): Promise<AwakeReading>;
}

/** Fields of a schedule as they arrive from the interface; every value is checked before use. */
export function normalizeScheduleGoal(input: unknown): SessionGoalInput | null {
  if (input == null) return null;
  if (typeof input !== "object" || Array.isArray(input)) throw new ScheduleValidationError("Invalid schedule goal.");
  const draft = input as Record<string, unknown>;
  const objective = normalizeGoalObjective(draft.objective);
  if (!objective) throw new ScheduleValidationError("A schedule goal requires an objective.");
  try {
    return {
      objective,
      verifyCommand: normalizeGoalVerifyCommand(draft.verifyCommand),
      maxRounds: draft.maxRounds == null ? null : normalizeGoalMaxRounds(draft.maxRounds),
      maxCostUsd: normalizeGoalCap(draft.maxCostUsd, 100),
      maxMinutes: normalizeGoalCap(draft.maxMinutes),
    };
  } catch (error) {
    throw new ScheduleValidationError(error instanceof Error ? error.message : String(error));
  }
}

export type ScheduleInput = Record<string, unknown>;

/**
 * Runs the schedules: a periodic check, one catch-up run per schedule after an interruption (only
 * for an occurrence less than an hour old: a stale one is noted as missed, never run), and a
 * bounded history of runs. The clock comes from the host so tests can move it.
 */
export class ScheduleRunner {
  private timer: ReturnType<typeof setInterval> | null = null;
  private startupTimer: ReturnType<typeof setTimeout> | null = null;
  private ticking = false;
  /** Why a due schedule was last held, by its id: the Mac was not awake for good. */
  private readonly held = new Map<string, AwakeBlock>();

  constructor(private readonly host: ScheduleRunnerHost) {}

  start(): void {
    if (this.timer) return;
    // Soon after launch, run what fell due while the daemon was closed.
    this.startupTimer = setTimeout(() => {
      if (this.timer) void this.tick();
    }, 1500);
    this.startupTimer.unref?.();
    this.timer = setInterval(() => void this.tick(), SCHEDULER_TICK_MS);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.startupTimer) clearTimeout(this.startupTimer);
    this.timer = null;
    this.startupTimer = null;
  }

  /** The schedules, each marked when the folder it runs in is gone. */
  list(): ScheduleRecord[] {
    return this.host.db.listSchedules().map((schedule) => this.presented(schedule));
  }

  /** Where a task runs: its folder, else its project's. Null when it runs in the workspace of ThinnyTT. */
  folderOf(schedule: ScheduleRecord): string | null {
    if (schedule.cwd) return schedule.cwd;
    const project = schedule.projectId ? this.host.db.getProject(schedule.projectId) : null;
    return project?.path ?? null;
  }

  /** The task as the interface reads it: with the state of its folder and the session of its last run. */
  presented(schedule: ScheduleRecord): ScheduleRecord {
    const folder = this.folderOf(schedule);
    // The reused session, else the session of the newest run.
    const lastSessionId =
      schedule.target === "reuse" && schedule.sessionId
        ? schedule.sessionId
        : (this.host.db.listScheduleRuns(schedule.id, 1)[0]?.sessionId ?? null);
    return {
      ...schedule,
      goal: schedule.goal ?? null,
      folderMissing: folder !== null && !existsSync(folder),
      lastSessionId,
    };
  }

  create(input: ScheduleInput): ScheduleRecord {
    const now = this.host.now();
    const prompt = optionalText(input.prompt);
    if (!prompt) throw new ScheduleValidationError("A prompt is required");
    const agentType = agentTypeOrThrow(input.agentType, this.host.unattendedAgents());
    const projectId = optionalText(input.projectId);
    const project = projectId ? this.host.db.getProject(projectId) : null;
    if (projectId && !project) throw new ScheduleValidationError("Project not found");
    // The folder is kept even for a project, so the task outlives the removal of the project.
    // A task with neither runs in the workspace of ThinnyTT: it is about an application, not a folder.
    const cwd = optionalText(input.cwd) ?? project?.path ?? null;
    const timing = normalizeScheduleTiming(input.timing, now);
    const createdAt = now.toISOString();
    const schedule: ScheduleRecord = {
      id: crypto.randomUUID(),
      title: optionalText(input.title) ?? prompt.slice(0, 60),
      prompt,
      agentType,
      projectId,
      cwd,
      timing,
      target: input.target === "new" ? "new" : "reuse",
      goal: normalizeScheduleGoal(input.goal),
      enabled: true,
      ...(input.onlyWhenChanged === true ? { onlyWhenChanged: true } : {}),
      sessionId: null,
      lastRunAt: null,
      nextRunAt: nextRunAt(timing, now, now)?.toISOString() ?? null,
      runCount: 0,
      createdAt,
      updatedAt: createdAt,
    };
    this.host.db.upsertSchedule(schedule);
    this.host.emit({ type: "schedule.updated", payload: this.presented(schedule) });
    this.host.onChanged?.(schedule.id);
    return this.presented(schedule);
  }

  /** Replaces the given fields. A new timing, or re-enabling, plans the next run from now. */
  update(id: string, patch: Record<string, unknown>): ScheduleRecord | null {
    const existing = this.host.db.getSchedule(id);
    if (!existing) return null;
    const now = this.host.now();
    const timing = patch.timing === undefined ? existing.timing : normalizeScheduleTiming(patch.timing, now);
    const prompt = patch.prompt === undefined ? existing.prompt : optionalText(patch.prompt);
    if (!prompt) throw new ScheduleValidationError("A prompt is required");
    const projectId = patch.projectId === undefined ? existing.projectId : optionalText(patch.projectId);
    const project = projectId ? this.host.db.getProject(projectId) : null;
    if (projectId && !project) throw new ScheduleValidationError("Project not found");
    const cwd =
      (patch.cwd === undefined ? existing.cwd : optionalText(patch.cwd)) ?? project?.path ?? null;
    const enabled = patch.enabled === undefined ? existing.enabled : patch.enabled === true;
    let planned = existing.nextRunAt;
    if (patch.timing !== undefined) {
      // A new rhythm starts from the change.
      planned = nextRunAt(timing, now, now)?.toISOString() ?? null;
    } else if (enabled && !existing.enabled && !planned) {
      throw new ScheduleValidationError("This schedule already ran; give it a new time to run again");
    }
    const target = patch.target === undefined ? existing.target : patch.target === "new" ? "new" : "reuse";
    const onlyWhenChanged =
      patch.onlyWhenChanged === undefined ? Boolean(existing.onlyWhenChanged) : patch.onlyWhenChanged === true;
    const updated: ScheduleRecord = {
      ...existing,
      title: patch.title === undefined ? existing.title : optionalText(patch.title) ?? prompt.slice(0, 60),
      prompt,
      agentType: patch.agentType === undefined ? existing.agentType : agentTypeOrThrow(patch.agentType, this.host.unattendedAgents()),
      projectId,
      cwd,
      timing,
      target,
      goal: patch.goal === undefined ? existing.goal : normalizeScheduleGoal(patch.goal),
      ...(onlyWhenChanged ? { onlyWhenChanged: true } : { onlyWhenChanged: false }),
      // Reset the comparison baseline when the prompt changes so the next run always notifies.
      ...(patch.prompt !== undefined && prompt !== existing.prompt
        ? { lastOutputHash: null }
        : existing.lastOutputHash
          ? { lastOutputHash: existing.lastOutputHash }
          : {}),
      // A schedule that creates a session each time has no session of its own.
      sessionId: target === "new" ? null : existing.sessionId,
      enabled,
      nextRunAt: planned,
      updatedAt: now.toISOString(),
    };
    this.host.db.upsertSchedule(updated);
    this.host.emit({ type: "schedule.updated", payload: this.presented(updated) });
    this.host.onChanged?.(id);
    return this.presented(updated);
  }

  delete(id: string): boolean {
    const removed = this.host.db.deleteSchedule(id);
    if (removed) {
      this.host.emit({ type: "schedule.deleted", payload: { id } });
      this.host.onRemoved?.(id);
    }
    return removed;
  }

  runs(id: string): ScheduleRun[] {
    return this.host.db.listScheduleRuns(id);
  }

  /**
   * The tasks as the Slime reads them: each with how its last run ended and, when the agent wrote
   * one, the recap of that run. The page of a run is kept with it; a run from before that is kept
   * is read in the last answer of the session of the run.
   */
  slimeRoutines(): SlimeRoutineItem[] {
    return this.host.db.listSchedules().map((schedule) => {
      let lastRun: SlimeRoutineItem["lastRun"] = null;
      const run = this.host.db.listScheduleRuns(schedule.id, 1)[0];
      if (run) {
        const session = run.sessionId ? this.host.db.getSession(run.sessionId) : null;
        const outcome = routineRunOutcome(run, session);
        // The end of the run is kept with it: a run that ended with its page or its recap carries
        // its report, and the Slime and the page of the task read the same lines.
        const kept = run.end != null;
        const hasReport = kept ? run.end === "done" : outcome === "done" && Boolean(session?.recapAt);
        let recap: string | null = null;
        let headline: string | null = null;
        if (kept && hasReport) {
          recap = run.recap ?? null;
          headline = routineHeadline(run.reportHtml ?? null, run.recap ?? null, run.answer ?? null);
        } else if (hasReport && run.sessionId) {
          // The session says whether its last answer closed with a report; that answer holds the recap.
          const answer = this.host.db.lastAssistantAnswer(run.sessionId);
          if (answer) ({ recap, headline } = splitTaskOutput(answer));
        }
        lastRun = {
          id: run.id,
          launchedAt: run.createdAt,
          outcome,
          error: run.error,
          sessionId: run.sessionId,
          hasReport,
          recap,
          headline,
          summary: recap === null ? (session?.lastSummary ?? null) : null,
        };
      }
      return {
        id: schedule.id,
        title: schedule.title,
        enabled: schedule.enabled,
        timing: schedule.timing,
        nextRunAt: schedule.nextRunAt,
        lastRunAt: schedule.lastRunAt,
        runCount: schedule.runCount,
        lastRun,
      };
    });
  }

  /** Runs a schedule now, without moving its planned occurrence. */
  async runNow(id: string): Promise<ScheduleRun | null> {
    const schedule = this.host.db.getSchedule(id);
    if (!schedule) return null;
    return this.fire(schedule, this.host.now(), true);
  }

  /** Runs every enabled schedule whose time has come. Returns how many ran. */
  async tick(): Promise<number> {
    // A check that overlaps the previous one would run the same schedule twice.
    if (this.ticking) return 0;
    this.ticking = true;
    let fired = 0;
    try {
      const now = this.host.now();
      for (const schedule of this.host.db.listSchedules()) {
        if (!schedule.enabled || !schedule.nextRunAt) continue;
        if (Date.parse(schedule.nextRunAt) > now.getTime()) continue;
        // An occurrence missed for longer than the grace window is stale: running it now would
        // start an agent turn for a moment long gone. Note it and move the rhythm on.
        if (now.getTime() - Date.parse(schedule.nextRunAt) > CATCH_UP_GRACE_MS) {
          this.skipMissed(schedule, now);
          continue;
        }
        // A run that starts while the Mac only wakes for a moment spends its first model calls
        // without a network and is cut at the next sleep. It waits for a wake that lasts; the
        // grace window goes on counting, so a long sleep ends in a missed occurrence, never a run.
        const gate = this.host.mayStart ? await this.host.mayStart() : null;
        if (gate && !gate.ok) {
          this.held.set(schedule.id, gate.reason ?? "unsteady");
          continue;
        }
        this.held.delete(schedule.id);
        await this.fire(schedule, now, false);
        fired += 1;
      }
    } catch (error) {
      this.host.onError?.(error);
    } finally {
      this.ticking = false;
    }
    return fired;
  }

  /** Notes an occurrence that fell out of the grace window, and moves the rhythm on without running anything. */
  private skipMissed(schedule: ScheduleRecord, now: Date): void {
    const planned = new Date(schedule.nextRunAt ?? now.toISOString());
    const heldBy = this.held.get(schedule.id) ?? null;
    this.held.delete(schedule.id);
    const run: ScheduleRun = {
      id: crypto.randomUUID(),
      scheduleId: schedule.id,
      scheduledFor: planned.toISOString(),
      sessionId: null,
      status: "skipped",
      reason: "missed",
      // ThinnyTT ran and saw the time come: the Mac slept through it, it was not closed.
      error: heldBy
        ? `Missed while the Mac was ${AWAKE_BLOCK_TEXT[heldBy]}: planned for ${planned.toISOString()}.`
        : `Missed while ThinnyTT was closed: planned for ${planned.toISOString()}.`,
      createdAt: now.toISOString(),
    };
    this.host.db.addScheduleRun(run);
    const once = schedule.timing.kind === "once";
    // The rhythm stays anchored on the occurrence that was planned, so the grid does not shift.
    const updated: ScheduleRecord = {
      ...schedule,
      nextRunAt: once ? null : nextRunAt(schedule.timing, now, planned)?.toISOString() ?? null,
      // A one-time schedule has lost its only occurrence; it stays listed, switched off.
      enabled: once ? false : schedule.enabled,
      updatedAt: now.toISOString(),
    };
    this.host.db.upsertSchedule(updated);
    this.host.emit({ type: "schedule.updated", payload: this.presented(updated) });
    this.host.onRun?.(schedule, run);
  }

  private async fire(schedule: ScheduleRecord, now: Date, manual: boolean): Promise<ScheduleRun> {
    let outcome: ScheduleDelivery;
    try {
      outcome = await this.host.deliver(schedule);
    } catch (error) {
      outcome = { failed: error instanceof Error ? error.message : String(error) };
    }
    const sessionId = "sessionId" in outcome ? outcome.sessionId : null;
    const run: ScheduleRun = {
      id: crypto.randomUUID(),
      scheduleId: schedule.id,
      scheduledFor: manual ? now.toISOString() : schedule.nextRunAt ?? now.toISOString(),
      sessionId,
      status: sessionId ? "completed" : "skipped" in outcome ? "skipped" : "failed",
      error: "skipped" in outcome ? outcome.skipped : "failed" in outcome ? outcome.failed : null,
      createdAt: now.toISOString(),
    };
    this.host.db.addScheduleRun(run);
    const once = schedule.timing.kind === "once";
    // The rhythm follows the occurrence that was planned, so a late run does not shift it.
    const previous = new Date(schedule.nextRunAt ?? now.toISOString());
    const next = manual
      ? schedule.nextRunAt
      : once
        ? null
        : nextRunAt(schedule.timing, now, previous)?.toISOString() ?? null;
    const latest = this.host.db.getSchedule(schedule.id);
    const updated: ScheduleRecord = {
      ...schedule,
      lastOutputHash: latest?.lastOutputHash ?? schedule.lastOutputHash ?? null,
      sessionId: schedule.target === "reuse" && sessionId ? sessionId : schedule.sessionId,
      lastRunAt: now.toISOString(),
      nextRunAt: next,
      runCount: schedule.runCount + 1,
      // A one-time schedule has done its only run; it stays listed, switched off.
      enabled: !manual && once ? false : schedule.enabled,
      updatedAt: now.toISOString(),
    };
    this.host.db.upsertSchedule(updated);
    this.host.emit({ type: "schedule.updated", payload: this.presented(updated) });
    this.host.onRun?.(schedule, run);
    // The run is recorded: only now may the failure be told outside (and it never holds the tick).
    if (run.status === "failed") {
      this.host.onScheduleFailed?.(schedule, run);
    }
    return run;
  }
}
