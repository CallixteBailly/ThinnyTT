/**
 * The page of each scheduled task: the model built from its runs, and the files on the disk it is
 * written to. A task keeps one page for its whole life (`index.html`), written again at each of its
 * runs, and one page per run that wrote one (`runs/<run>.html`). The model is what the console
 * reads too: the file and the console are two drawings of the same figures.
 *
 * Nothing here reads an agent or starts a turn: the orchestrator keeps the runs up to date and
 * asks for a write. A write that fails is said and never thrown: the console still reads the model.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { lookup } from "node:dns/promises";
import { tmpdir } from "node:os";
import { isIP } from "node:net";
import { dirname, join, resolve } from "node:path";
import {
  buildRoutineEntryPageHtml,
  buildRoutinePageHtml,
  markRoutineLinks,
  pageLineChanges,
  routineEntryOutcome,
  routineHeadline,
  routineLinksOf,
  type RoutineEntry,
  type RoutineLang,
  type RoutineLinkCheck,
  type RoutineLinkState,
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

/** How long the reading of a link stands: a page written again asks later than that. */
export const ROUTINE_LINK_TTL_MS = 6 * 60 * 60_000;
/** The most links the pages of a task make the daemon read, those of its newest page first. */
export const ROUTINE_LINK_LIMIT = 60;
/** How many links are read at once. */
const LINK_READERS = 4;
/** How long one reading may take. */
const LINK_READ_MS = 8000;
/** How long a reading is kept when no page carries its link any more. */
const LINK_KEEP_MS = 30 * 24 * 60 * 60_000;
/** A site that refuses guests answers nothing worth reading: its links are never asked. */
const GUESTLESS_HOST = /(^|\.)linkedin\.com$/i;
const LINK_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

/** Asks a page whether it stands. Answers its status, null when the request failed or was not made. */
export type LinkReader = (url: string) => Promise<number | null>;

/**
 * True of an address no page is ever asked at: this machine, the networks behind the same box,
 * and what has no name on the public Internet. A report is written by an agent that read the web:
 * it never sends the daemon to call the box, or the daemon itself.
 */
export function localAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a = 0, b = 0] = address.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  // An IPv4 address written as IPv6 is read as what it is.
  const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return localAddress(mapped[1]!);
  const low = address.toLowerCase();
  return low === "::" || low === "::1" || /^f[cd]/.test(low) || /^fe[89ab]/.test(low);
}

/** The host of an address the daemon never asks, read from its name alone. */
function localHost(hostname: string): boolean {
  return (
    isIP(hostname) === 0 &&
    (hostname === "localhost" ||
      !hostname.includes(".") ||
      /\.(local|internal|localhost|home\.arpa)$/.test(hostname))
  );
}

/**
 * The reader of the daemon: the page is asked as a browser asks it, and its body is left unread.
 * A name is asked only once it is resolved, and only when none of its addresses is local: the
 * request is then made on the strength of that reading, as every link checker does.
 */
export const readLink: LinkReader = async (url) => {
  try {
    const { hostname } = new URL(url);
    if (localHost(hostname)) return null;
    const addresses =
      isIP(hostname) !== 0 ? [hostname] : (await lookup(hostname, { all: true })).map((entry) => entry.address);
    if (addresses.length === 0 || addresses.some(localAddress)) return null;
    const response = await fetch(url, {
      redirect: "follow",
      headers: { "User-Agent": LINK_USER_AGENT, Accept: "text/html,application/xhtml+xml" },
      signal: AbortSignal.timeout(LINK_READ_MS),
    });
    await response.body?.cancel().catch(() => undefined);
    return response.status;
  } catch {
    return null;
  }
};

/** What the daemon read of one link, and when: dead when its page is gone, unknown when nothing was learnt. */
interface LinkReading {
  state: RoutineLinkState;
  at: string;
}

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
  /** Reads the links of the pages. Null: the links are never asked, as in the tests. */
  fetchLink?: LinkReader | null;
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
  /** What was read of each link, by its address as it reads in a page, kept from one start to the next. */
  private readonly linkReadings = new Map<string, LinkReading>();
  /** The tasks whose links are being read: one reading at a time for each. */
  private readonly reading = new Set<string>();

  constructor(private readonly options: RoutinePagesOptions) {
    try {
      const kept = JSON.parse(readFileSync(this.linksFile(), "utf8")) as Record<string, LinkReading>;
      for (const [href, reading] of Object.entries(kept)) {
        if (reading && typeof reading.at === "string" && ["ok", "dead", "unknown"].includes(reading.state)) {
          this.linkReadings.set(href, reading);
        }
      }
    } catch {
      // Nothing was read yet, or the file cannot be read: the links are read again.
    }
  }

  private linksFile(): string {
    return join(this.options.dir, "links.json");
  }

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
    const currentHtml = currentPair?.run.reportHtml ?? "";
    const current: RoutinePageModel["current"] = currentPair
      ? {
          runId: currentPair.run.id,
          at: currentPair.entry.endedAt ?? currentPair.entry.launchedAt,
          // The page carries the marks of the links that did not answer; the changes are read on the report itself.
          reportHtml: this.marked(currentHtml),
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
      links: currentPair ? this.linksOf(currentHtml) : null,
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
      reportHtml: this.marked(run.reportHtml ?? ""),
      recap: run.recap ?? "",
      answer: run.answer ?? null,
      links: run.reportHtml ? this.linksOf(run.reportHtml) : null,
    };
  }

  /** The links of a page and which of them did not answer, from what the daemon read. A link never read is not said. */
  private linksOf(html: string): RoutineLinkCheck {
    const links = routineLinksOf(html);
    const state = (href: string) => this.linkReadings.get(href)?.state ?? "unknown";
    const read = links
      .map((href) => this.linkReadings.get(href))
      .filter((reading): reading is LinkReading => reading !== undefined);
    return {
      checkedAt: read.length === 0 ? null : (read.map((reading) => reading.at).sort().at(-1) ?? null),
      dead: links.filter((href) => state(href) === "dead"),
      unread: links.filter((href) => state(href) === "unknown").length,
      total: links.length,
    };
  }

  /** The page with its links that did not answer marked. */
  private marked(html: string): string {
    return markRoutineLinks(html, this.linksOf(html).dead, this.options.language());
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
            reportHtml: this.marked(run.reportHtml),
            recap: run.recap ?? "",
            answer: run.answer ?? null,
            links: this.linksOf(run.reportHtml),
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
    // The links are read after the page is written: the page never waits for them.
    void this.readLinks(scheduleId);
    return model;
  }

  /**
   * Reads the links of the pages of a task that were never read or read long ago, then writes its
   * page again with what was read. A site that refuses guests is not asked: its links stay unread
   * and unmarked. Nothing is asked when the daemon has no reader, and a task is read by one passage
   * at a time.
   */
  private async readLinks(scheduleId: string): Promise<void> {
    const reader = this.options.fetchLink;
    if (!reader || this.reading.has(scheduleId)) return;
    this.reading.add(scheduleId);
    try {
      const db = this.options.db;
      const now = this.options.now();
      const runs = db.listScheduleRuns(scheduleId);
      const pages = runs.map((run) => run.reportHtml ?? "").filter((html) => html !== "");
      const hrefs = routineLinksOf(pages.join("\n")).slice(0, ROUTINE_LINK_LIMIT);
      const due = hrefs.filter((href) => {
        const reading = this.linkReadings.get(href);
        return reading === undefined || now - Date.parse(reading.at) >= ROUTINE_LINK_TTL_MS;
      });
      if (due.length === 0) return;
      const queue = due.slice();
      const worker = async () => {
        for (let href = queue.shift(); href !== undefined; href = queue.shift()) {
          this.linkReadings.set(href, await this.readOne(href, reader));
        }
      };
      await Promise.all(Array.from({ length: Math.min(LINK_READERS, queue.length) }, () => worker()));
      this.saveLinks();
      if (db.getSchedule(scheduleId)) this.write(scheduleId);
    } catch (error) {
      this.options.onError?.(error);
    } finally {
      this.reading.delete(scheduleId);
    }
  }

  /** Reads one link: a page that is gone is dead, a page that answers stands, a failure says nothing. */
  private async readOne(href: string, reader: LinkReader): Promise<LinkReading> {
    const at = new Date(this.options.now()).toISOString();
    const url = href.replace(/&amp;/g, "&");
    try {
      if (GUESTLESS_HOST.test(new URL(url).hostname)) return { state: "unknown", at };
    } catch {
      return { state: "unknown", at };
    }
    const status = await reader(url);
    // Only a page that is served stands: an anti-robot challenge answers 202 with no page to read.
    const served = status === 200 || (status !== null && status >= 203 && status < 400);
    const state: RoutineLinkState = status === 404 || status === 410 ? "dead" : served ? "ok" : "unknown";
    return { state, at };
  }

  /** Keeps what was read on the disk, and forgets the readings no page has carried for a month. */
  private saveLinks(): void {
    try {
      const cutoff = this.options.now() - LINK_KEEP_MS;
      const kept: Record<string, LinkReading> = {};
      for (const [href, reading] of this.linkReadings) {
        if (Date.parse(reading.at) >= cutoff) kept[href] = reading;
      }
      this.linkReadings.clear();
      for (const [href, reading] of Object.entries(kept)) this.linkReadings.set(href, reading);
      mkdirSync(this.options.dir, { recursive: true });
      writeAtomic(this.linksFile(), JSON.stringify(kept));
    } catch (error) {
      this.options.onError?.(error);
    }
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
