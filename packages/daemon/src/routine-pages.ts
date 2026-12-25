/**
 * The page of each scheduled task: the model built from its runs, and the files on the disk it is
 * written to. A task keeps one page for its whole life (`index.html`), written again at each of its
 * runs, and one page per run that wrote one (`runs/<run>.html`). The model is what the console
 * reads too: the file and the console are two drawings of the same figures.
 *
 * Nothing here reads an agent or starts a turn: the orchestrator keeps the runs up to date and
 * asks for a write. A write that fails is said and never thrown: the console still reads the model.
 */
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  buildRoutineEntryPageHtml,
  buildRoutinePageHtml,
  pageLineChanges,
  routineEntryOutcome,
  routineHeadline,
  type RoutineEntry,
  type RoutineLang,
  type RoutinePageModel,
  type RoutineRunDetail,
  type ScheduleRun,
  type ServerEvent,
} from "@thinnytt/shared";
import { SCHEDULE_RUNS_KEPT, type RoutineWakeRow, type ThinnyDatabase } from "./db";

/** The names of the agents as the console writes them. */
const AGENT_NAMES: Record<string, string> = {
  thinny: "ThinnyTT",
  claude: "Claude",
  zcode: "ZCode",
  hermes: "Hermes",
  acp: "ACP",
  codex: "Codex",
};

/**
 * Where the pages of the scheduled tasks live: next to the database, so that a daemon of a test
 * has its own.
 */
export function routinesPathOf(dbPath: string): string {
  return dbPath && dbPath !== ":memory:"
    ? join(dirname(resolve(dbPath)), "routines")
    : join(tmpdir(), "thinnytt", "routines");
}

/** A name safe on every file system: letters, digits, the hyphen and the low line. */
function safeName(value: string): string {
  const safe = value.replace(/[^A-Za-z0-9_-]/g, "");
  return safe.length > 0 ? safe : "x";
}

export interface RoutinePagesOptions {
  db: ThinnyDatabase;
  /** The folder every page is written under. */
  dir: string;
  now: () => number;
  language: () => RoutineLang;
  emit: (event: ServerEvent) => void;
  /** A periodic write that failed. It is reported, never thrown. */
  onError?(error: unknown): void;
}

/** Writes a file whole: in a file beside it first, then moved over the page, so no reader sees a half of it. */
function writeAtomic(path: string, content: string): void {
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, content);
  renameSync(temporary, path);
}

// The shape of the page of one run is shared: the console reads it over HTTP as the daemon keeps it.
export type { RoutineRunDetail } from "@thinnytt/shared";

export class RoutinePages {
  constructor(private readonly options: RoutinePagesOptions) {}

  dirOf(scheduleId: string): string {
    return join(this.options.dir, safeName(scheduleId));
  }

  indexPathOf(scheduleId: string): string {
    return join(this.dirOf(scheduleId), "index.html");
  }

  /** The run as its page lists it. `wakes` are the wakes planned for its task, when one is for this run. */
  entryOf(run: ScheduleRun, wakes: readonly RoutineWakeRow[]): RoutineEntry {
    const session = run.sessionId ? this.options.db.getSession(run.sessionId) : null;
    const outcome = routineEntryOutcome(run, session);
    // The cause of a failure is the one the daemon read on the session, while the session sits on it.
    const cause =
      outcome === "failed" && session?.diagnosis
        ? { kind: session.diagnosis.kind, resetAt: session.diagnosis.resetAt }
        : null;
    return {
      id: run.id,
      launchedAt: run.createdAt,
      scheduledFor: run.scheduledFor,
      manual: run.reason === "manual",
      endedAt: run.endedAt ?? null,
      outcome,
      error: run.error,
      cause,
      sessionId: run.sessionId,
      hasPage: Boolean(run.reportHtml),
      headline: routineHeadline(run.reportHtml ?? null, run.recap ?? null, run.answer ?? null),
      pending: run.pending ?? null,
      wakeAt: wakes.find((wake) => wake.run_id === run.id)?.at ?? null,
      wakes: run.wakes ?? 0,
    };
  }

  private wakesOf(scheduleId: string): RoutineWakeRow[] {
    return this.options.db.listRoutineWakes().filter((wake) => wake.schedule_id === scheduleId);
  }

  /** The page of a task as the console and the file read it. Null when the task is gone. */
  model(scheduleId: string): RoutinePageModel | null {
    const db = this.options.db;
    const schedule = db.getSchedule(scheduleId);
    if (!schedule) return null;
    const wakes = this.wakesOf(scheduleId);
    const pairs = db.listScheduleRuns(scheduleId).map((run) => ({ run, entry: this.entryOf(run, wakes) }));
    const entries = pairs.map((pair) => pair.entry);
    const withPages = pairs.filter((pair) => Boolean(pair.run.reportHtml));
    const currentPair = withPages[0];
    const previousPair = withPages[1];
    const current: RoutinePageModel["current"] = currentPair
      ? {
          runId: currentPair.run.id,
          at: currentPair.entry.endedAt ?? currentPair.entry.launchedAt,
          reportHtml: currentPair.run.reportHtml ?? "",
          recap: currentPair.run.recap ?? "",
          headline: currentPair.entry.headline,
        }
      : null;
    const changes =
      currentPair && previousPair
        ? {
            previousRunId: previousPair.run.id,
            previousAt: previousPair.entry.endedAt ?? previousPair.entry.launchedAt,
            ...pageLineChanges(previousPair.run.reportHtml ?? "", currentPair.run.reportHtml ?? ""),
          }
        : null;
    const latest = entries[0] ?? null;
    const latestRun = pairs[0]?.run ?? null;
    const path = this.indexPathOf(scheduleId);
    return {
      schedule,
      file: { path, written: existsSync(path) },
      updatedAt: new Date(this.options.now()).toISOString(),
      state: latest?.outcome ?? "never",
      latest,
      counts: {
        runs: entries.length,
        pages: entries.filter((entry) => entry.hasPage).length,
        failed: entries.filter((entry) => entry.outcome === "failed").length,
        missed: entries.filter((entry) => entry.outcome === "missed").length,
        skipped: entries.filter((entry) => entry.outcome === "skipped").length,
      },
      current,
      changes,
      // The words of the last answer stand in while no run wrote a page.
      latestAnswer: latest && !latest.hasPage ? (latestRun?.answer ?? latestRun?.recap ?? null) : null,
      entries,
      proposals: db.listScheduleProposals(scheduleId),
      truncated: schedule.runCount > SCHEDULE_RUNS_KEPT,
    };
  }

  /** One run with its page, its recap and the words of its answer. Null when the run is not one of the task. */
  detail(scheduleId: string, runId: string): RoutineRunDetail | null {
    const run = this.options.db.getScheduleRun(runId);
    if (!run || run.scheduleId !== scheduleId) return null;
    return {
      entry: this.entryOf(run, this.wakesOf(scheduleId)),
      reportHtml: run.reportHtml ?? "",
      recap: run.recap ?? "",
      answer: run.answer ?? null,
    };
  }

  /**
   * Writes the page of a task again, and the page of each of its runs that wrote one; the pages
   * of runs the history no longer keeps go with them. The model is answered even when the disk
   * refused it: the console then says that no file is there.
   */
  write(scheduleId: string): RoutinePageModel | null {
    const db = this.options.db;
    const model = this.model(scheduleId);
    if (!model) return null;
    const lang = this.options.language();
    const now = this.options.now();
    const runsDir = join(this.dirOf(scheduleId), "runs");
    try {
      mkdirSync(runsDir, { recursive: true });
      const agentName = AGENT_NAMES[model.schedule.agentType] ?? model.schedule.agentType;
      const kept = new Set<string>();
      const wakes = this.wakesOf(scheduleId);
      for (const run of db.listScheduleRuns(scheduleId)) {
        if (!run.reportHtml) continue;
        const name = `${safeName(run.id)}.html`;
        kept.add(name);
        writeAtomic(
          join(runsDir, name),
          buildRoutineEntryPageHtml({
            schedule: model.schedule,
            entry: this.entryOf(run, wakes),
            reportHtml: run.reportHtml,
            recap: run.recap ?? "",
            answer: run.answer ?? null,
            lang,
            agentName,
            now,
          })
        );
      }
      for (const name of readdirSync(runsDir)) {
        if (!kept.has(name)) rmSync(join(runsDir, name));
      }
      writeAtomic(this.indexPathOf(scheduleId), buildRoutinePageHtml({ model, lang, agentName, now }));
      model.file.written = true;
    } catch (error) {
      this.options.onError?.(error);
    }
    this.options.emit({ type: "schedule.page.updated", payload: { scheduleId } });
    return model;
  }

  /** Removes the page of a task and the pages of its runs, when the task is deleted. */
  remove(scheduleId: string): void {
    try {
      rmSync(this.dirOf(scheduleId), { recursive: true, force: true });
    } catch (error) {
      this.options.onError?.(error);
    }
  }
}
