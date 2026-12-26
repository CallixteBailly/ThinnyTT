/**
 * The page of a scheduled task. A task keeps one page for its whole life, written again by the
 * daemon at each of its runs: the page its last run produced, what changed since the page before,
 * the history of its runs, and the improvements proposed for it, which the owner validates or
 * refuses from that page. One model feeds the file on the disk (`buildRoutinePageHtml`) and the
 * console, so the two never disagree on a figure or a date.
 *
 * An agent closes the answer of a run with two more blocks beside its report and its recap:
 * `pending`, when it leaves work running and asks to be woken, and `proposals`, a JSON list of the
 * improvements it sees for a better follow-up of its routine.
 */

import { withoutEmoji } from "./emoji";
import { REPORT_TITLE_MAX_CHARS, reportText, reportTitle } from "./report";
import type { ScheduleRecord, ScheduleRun, ScheduleTiming, SessionFailureKind } from "./index";

/** The two languages of the page. */
export type RoutineLang = "fr" | "en";

/** What a routine may hold, and for how long. */
export const ROUTINE_LIMITS = {
  /** Proposals kept from one answer. */
  proposalsPerAnswer: 5,
  titleChars: 140,
  whyChars: 600,
  orderChars: 4000,
  criterionChars: 300,
  commandChars: 300,
  criteriaMax: 8,
  /** Longest wait an agent may ask for before ThinnyTT wakes its routine. */
  pendingMaxMinutes: 12 * 60,
  /** The wait before the wake of a run whose agent wrote nothing and asked for no wake. */
  blindWakeMinutes: 30,
  /** The shortest wait between two wakes of one run. */
  wakeMinMinutes: 1,
  /** Wake orders sent for one run, at the most. */
  wakeMaxRounds: 6,
  /** Words of an answer kept when its run wrote no page. */
  answerChars: 4000,
  /** Lines kept in each list of a difference between two pages. */
  changeLines: 60,
  /** Characters kept of one line of a difference. */
  changeLineChars: 240,
  /** Lines of each page read for a difference. */
  changeInputLines: 800,
} as const;

/**
 * How one run of a task reads on its page. The delivery of the run says whether its order left at
 * all (`status`, `reason`); once its turn is over, `end` says how the order ended.
 */
export type RoutineOutcome =
  /** Its order is at work. */
  | "running"
  /** Its order waits for a permission. */
  | "waiting"
  /** Its order ended and wrote a page. */
  | "done"
  /** Its order ended and wrote the page of the run before, word for word. */
  | "unchanged"
  /** Its order ended with work still running: a wake is planned or on its way. */
  | "pending"
  /** Its order ended without a page, and nothing is left to wait for. */
  | "silent"
  /** Every wake was sent and the work never reported back. */
  | "unfinished"
  /** Its order was not delivered, or its turn failed. */
  | "failed"
  /** The owner cut its turn. */
  | "cancelled"
  /** Its time came while the Mac slept or ThinnyTT was closed. */
  | "missed"
  /** ThinnyTT passed on it: quiet hours, a limit, a session still at work. */
  | "skipped";

/** How the order of a run ended, once its turn is over. Kept on the run. */
export type RoutineRunEnd = "done" | "pending" | "silent" | "failed" | "cancelled" | "unfinished";

/** Work an agent left running when it ended its turn. */
export interface RoutinePending {
  /** The minutes it asked to wait before ThinnyTT wakes its routine. */
  minutes: number;
  /** What it said about that work, as it wrote it. */
  note: string;
}

/** Why a run failed, as ThinnyTT read it on the session of the run. */
export interface RoutineCause {
  kind: SessionFailureKind;
  /** When the limit of the plan comes back, for a quota. Milliseconds since the epoch, null otherwise. */
  resetAt: number | null;
}

/** One run of the task as its page lists it. */
export interface RoutineEntry {
  id: string;
  /** When ThinnyTT launched the run. */
  launchedAt: string;
  /** When it was planned. The launch time itself for an order typed in the session. */
  scheduledFor: string;
  /** True for an order typed in the session of the task, which is not a planned run. */
  manual: boolean;
  /** When the order's turn ended, once it did. */
  endedAt: string | null;
  outcome: RoutineOutcome;
  /** Why the run was not delivered, or what failed, in the words of the daemon. */
  error: string | null;
  /** The cause ThinnyTT read on the session when the turn failed, when it read one. */
  cause: RoutineCause | null;
  sessionId: string | null;
  /** True when the answer of the run carries a report page. */
  hasPage: boolean;
  /** The title of its page, else the point of its recap, else the first words of its answer. */
  headline: string | null;
  /** Work left running at the end of the turn. */
  pending: RoutinePending | null;
  /** When the next wake is planned, when one is. */
  wakeAt: string | null;
  /** Wake orders ThinnyTT already sent for this run. */
  wakes: number;
}

/** The fields of a task that validating a proposal changes. */
export interface RoutineProposalPatch {
  timing?: ScheduleTiming;
  onlyWhenChanged?: boolean;
  enabled?: boolean;
}

/**
 * What the daemon read of a link of a page when it last asked it. A site that refuses guests
 * says nothing: its links are never read, and never marked.
 */
export type RoutineLinkState = "ok" | "dead" | "unknown";

export interface RoutineLinkCheck {
  /** When its links were last read; null before the first reading. */
  checkedAt: string | null;
  /** The links that did not answer, exactly as they read in the page. */
  dead: string[];
  /** The links that could not be read: a site that refuses guests, an address of this machine or its network, a request that failed. Never marked. */
  unread: number;
  /** Every link of the page, dead or not. */
  total: number;
}

/** The page of one run of a task, as the daemon keeps it for the file of that run and for the console. */
export interface RoutineRunDetail {
  entry: RoutineEntry;
  reportHtml: string;
  recap: string;
  answer: string | null;
  links: RoutineLinkCheck | null;
}

/**
 * Why the daemon refuses an action asked from the page of a routine: the page of a run asked for
 * by hand, or the decision on a proposal. Its routes answer the sentence of `refusal` in English
 * beside the code; the console says the code in its own language.
 */
export type RoutineRefusal =
  /** No run of the task carries that id. */
  | "run_unknown"
  /** The run was not delivered to a session. */
  | "run_not_delivered"
  /** The run already wrote its page. */
  | "page_written"
  /** The session of the run is archived. */
  | "session_archived"
  /** The session of the run is at work. */
  | "session_busy"
  /** The folder of the task is gone. */
  | "folder_gone"
  /** No proposal of the task carries that id. */
  | "proposal_unknown"
  /** The proposal was already validated or refused. */
  | "proposal_decided"
  /** Another improvement of the task is being built: two agents would work against each other. */
  | "build_busy"
  /** The task of the proposal was deleted. */
  | "task_gone"
  /** The file of the page was never written. */
  | "page_missing";

/** What the daemon answers when it refuses an action on the page of a routine. */
export function routineRefusal(code: RoutineRefusal): { ok: false; code: RoutineRefusal; error: string } {
  return { ok: false, code, error: ROUTINE_WORDS.en.refusal[code] };
}

export type RoutineProposalState = "proposed" | "accepted" | "done" | "failed" | "refused";

/** An improvement proposed for a routine. Validated, it changes the task and starts the session that builds it. */
export interface RoutineProposal {
  id: string;
  scheduleId: string;
  /** `agent`: written by the agent of a run. `daemon`: read by ThinnyTT from the runs of the task. */
  source: "agent" | "daemon";
  runId: string | null;
  title: string;
  /** What is wrong today, or what would read better. */
  why: string;
  /** The order the session that builds the improvement receives. Empty when the proposal only changes the task. */
  order: string;
  /** What the improvement must satisfy, each checked and said in the page of the session that builds it. */
  acceptance: string[];
  /** A command that proves the improvement, run as the verification of the objective of that session. */
  verifyCommand: string | null;
  patch: RoutineProposalPatch | null;
  state: RoutineProposalState;
  /** The session that builds the improvement, once the proposal is validated. */
  sessionId: string | null;
  createdAt: string;
  decidedAt: string | null;
}

/** A proposal as an agent writes it, before ThinnyTT keeps it. */
export type RoutineProposalDraft = Pick<
  RoutineProposal,
  "title" | "why" | "order" | "acceptance" | "verifyCommand" | "patch"
>;

/** What changed between the page of a run and the page of the run before it, line by line. */
export interface RoutineChanges {
  /** The run whose page came before. */
  previousRunId: string;
  previousAt: string;
  /** Lines of the new page that the one before did not hold. */
  added: string[];
  /** Lines of the page before that the new one dropped. */
  removed: string[];
}

/** How a whole task stands: the outcome of its latest run, or `never` before the first. */
export type RoutineStateKind = RoutineOutcome | "never";

/** The figures of a task, read from the runs its page keeps. */
export interface RoutineCounts {
  /** The runs its page keeps. */
  runs: number;
  pages: number;
  failed: number;
  missed: number;
  skipped: number;
}

/** The page shown: the newest entry that carries one. */
export interface RoutineCurrentPage {
  runId: string;
  /** When that run ended. */
  at: string;
  /** The page, rebuilt from the allowlist of a report. */
  reportHtml: string;
  /** The recap of the same answer, as written. Empty without one. */
  recap: string;
  headline: string | null;
}

/** Everything the page of a routine shows. Built by the daemon, read by the console and by the file. */
export interface RoutinePageModel {
  schedule: ScheduleRecord;
  /** The file of the page on the disk, and whether ThinnyTT wrote it. */
  file: { path: string; written: boolean };
  /** When the daemon last built the page. */
  updatedAt: string;
  state: RoutineStateKind;
  latest: RoutineEntry | null;
  counts: RoutineCounts;
  current: RoutineCurrentPage | null;
  changes: RoutineChanges | null;
  /** The words of the answer of the latest run, when it wrote no page. */
  latestAnswer: string | null;
  /** Newest first. */
  entries: RoutineEntry[];
  proposals: RoutineProposal[];
  /** True when the task ran more times than its page keeps. */
  truncated: boolean;
  /** The links of the page shown, and which of them did not answer when the daemon last read them. */
  links: RoutineLinkCheck | null;
}

/**
 * How a run reads. A run is recorded as delivered long before its order is done: until its turn
 * ends, the session of the run has the last word.
 */
export function routineEntryOutcome(run: ScheduleRun, session: { status?: string } | null): RoutineOutcome {
  if (run.status === "skipped") return run.reason === "missed" ? "missed" : "skipped";
  if (run.status === "failed") return "failed";
  switch (run.end) {
    case "pending":
      return "pending";
    case "unfinished":
      return "unfinished";
    case "silent":
      return "silent";
    case "failed":
      return "failed";
    case "cancelled":
      return "cancelled";
    case "done":
      return run.unchanged ? "unchanged" : "done";
    default:
      break;
  }
  switch (session?.status) {
    case "running":
      return "running";
    case "waiting_approval":
      return "waiting";
    case "error":
      return "failed";
    default:
      // The turn ended while ThinnyTT was not there to read it: nothing says it wrote a page.
      return "silent";
  }
}

/** The words of the page of a run: its title, else the point of its recap, else its first words. */
export function routineHeadline(reportHtml: string | null, recap: string | null, answer: string | null): string | null {
  const title = reportHtml ? reportTitle(reportHtml) : null;
  if (title) return title;
  const point = recap
    ? recap
        .split("\n")
        .map((line) => line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "").trim())
        .find((line) => line.length > 0)
    : null;
  if (point) return Array.from(point).slice(0, REPORT_TITLE_MAX_CHARS).join("");
  const words = (answer ?? "").replace(/\s+/g, " ").trim();
  return words ? Array.from(words).slice(0, REPORT_TITLE_MAX_CHARS).join("") : null;
}

/** The sentence the daemon writes when it passes on a run, by what the page says of it. */
const DAEMON_SKIP_REASONS: Record<string, keyof RoutineWords["skippedReason"]> = {
  "ThinnyTT is stopping.": "stopping",
  "Monthly spending limit reached.": "budget",
  "Deferred during quiet hours.": "quiet",
  "The session of the task is archived.": "archived",
  "The session of the task is still working on its previous order.": "busy",
  "The session of the task was closed or removed.": "closed",
  "The session of the task started working on another order.": "other",
};
const DAEMON_FOLDER_GONE = "The folder of the task no longer exists.";
/** How the daemon says the Mac was, when a run was missed for that, by what the page says of it. */
const DAEMON_MISSED_MAC: Record<string, keyof RoutineWords["missedWhy"]> = {
  "not yet awake for long": "starting",
  "waking up for a moment at a time": "unsteady",
  "closed on its battery": "battery",
};

/**
 * Why a run did not go as planned, in the words of the page. A sentence the daemon wrote that is
 * known is said again in the language of the reader, with the time the run was due; a failure
 * starts with its cause when ThinnyTT read one. Anything else stays as the daemon wrote it.
 */
export function routineEntryReason(
  entry: Pick<RoutineEntry, "outcome" | "error" | "cause" | "scheduledFor">,
  lang: RoutineLang,
  now: number = Date.now()
): string | null {
  const words = routineWords(lang);
  const error = (entry.error ?? "").trim();
  if (entry.outcome === "missed") {
    const planned = error.match(/planned for (\S+?)\.?$/)?.[1] ?? entry.scheduledFor;
    const mac = Object.entries(DAEMON_MISSED_MAC).find(([text]) => error.includes(`the Mac was ${text}`))?.[1];
    return routineFill(words.missedWhy[mac ?? "closed"], { when: routineWhen(planned, lang, now) });
  }
  if (entry.outcome === "skipped") {
    const known = DAEMON_SKIP_REASONS[error];
    return known ? words.skippedReason[known] : error || null;
  }
  if (entry.outcome === "failed") {
    if (error === DAEMON_FOLDER_GONE) return words.folderGone;
    const cause = entry.cause ? words.cause[entry.cause.kind] : null;
    if (!cause) return error || null;
    const back =
      entry.cause?.kind === "quota" && entry.cause.resetAt !== null && entry.cause.resetAt > now
        ? ` (${routineFill(words.quotaBack, { time: clockOf(new Date(entry.cause.resetAt)) })})`
        : "";
    // The cause is said in the language of the reader; the words of the failure follow, for what
    // they add.
    const said = `${cause.charAt(0).toUpperCase() + cause.slice(1)}${back}.`;
    return error && !said.includes(error) ? `${said} ${error}` : said;
  }
  return error || null;
}

/** A title as it is compared with another: lowercase, no accent, spaces and marks folded. */
export function foldRoutineTitle(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** A text as the page keeps it: no emoji, no em dash, one line, cut to `max` characters. */
export function cleanRoutineText(text: string, max: number): string {
  return Array.from(withoutEmoji(text).replace(/\u2014/g, "-").replace(/\s+/g, " ").trim())
    .slice(0, max)
    .join("");
}

function cut(text: string, max: number): string {
  return Array.from(text).slice(0, max).join("");
}

/**
 * The work an agent left running, read from its `pending` block: the first number of the block is
 * the wait, in minutes or in hours when the block says so, bounded; without one, the default
 * wait. The note is what the block says besides a number that opens it. Null when it says nothing.
 */
export function parsePendingBlock(text: string): RoutinePending | null {
  // "45 collecte...", "90 minutes : la collecte tourne", "2 heures de build".
  const LEADING_WAIT = /^\s*(\d+)\s*(h(?:eures?|ours?)?|min(?:utes?)?)?(?:\s*[,:.]?\s*)/i;
  // A number that opens the block is the wait itself: "45 minutes, la collecte tourne".
  const opening = text.match(LEADING_WAIT);
  const number = text.match(/\d+/);
  const note = cleanRoutineText(opening ? text.slice(opening[0].length) : text, ROUTINE_LIMITS.criterionChars);
  if (note === "" && number === null) return null;
  let minutes = number ? Number(number[0]) : ROUTINE_LIMITS.blindWakeMinutes;
  if (opening && /^h/i.test(opening[2] ?? "")) minutes *= 60;
  if (!Number.isFinite(minutes) || minutes < ROUTINE_LIMITS.wakeMinMinutes) minutes = ROUTINE_LIMITS.wakeMinMinutes;
  if (minutes > ROUTINE_LIMITS.pendingMaxMinutes) minutes = ROUTINE_LIMITS.pendingMaxMinutes;
  return { minutes, note };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

type LabelledProposal = Partial<Record<"title" | "why" | "order" | "verify", string>>;

/**
 * The items of a `proposals` block: a JSON list, an object holding one, a JSON object on each
 * line, or labelled lines (`Title:`, `Why:`, `Order:`, `Verify:`, also in French), one proposal
 * per block of lines.
 */
function proposalItems(text: string): unknown[] {
  const trimmed = text.trim();
  const whole = parseJson(trimmed);
  if (Array.isArray(whole)) return whole;
  if (whole && typeof whole === "object" && Array.isArray((whole as { proposals?: unknown }).proposals)) {
    return (whole as { proposals: unknown[] }).proposals;
  }
  const items: unknown[] = [];
  let labelled: LabelledProposal | null = null;
  const flush = () => {
    if (labelled && Object.keys(labelled).length > 0) items.push(labelled);
    labelled = null;
  };
  for (const raw of trimmed.split("\n")) {
    const line = raw.trim();
    if (line === "") {
      flush();
      continue;
    }
    if (line.startsWith("{")) {
      const item = parseJson(line);
      if (item !== undefined) {
        flush();
        items.push(item);
        continue;
      }
    }
    const labelledLine = line
      .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "")
      .match(/^([A-Za-z\u00c0-\u00ff ]{2,24})\s*:\s*(.*)$/);
    if (!labelledLine) continue;
    const key = labelledLine[1]!.trim().toLowerCase();
    const value = labelledLine[2]!.trim();
    const known =
      key === "title" || key === "titre"
        ? "title"
        : key === "why" || key === "pourquoi"
          ? "why"
          : key === "order" || key === "ordre"
            ? "order"
            : key === "verify" || key === "v\u00e9rification"
              ? "verify"
              : null;
    if (!known) continue;
    // A second title opens the next proposal.
    if (known === "title" && labelled?.title !== undefined) flush();
    labelled ??= {};
    labelled[known] = labelled[known] === undefined ? value : `${labelled[known]} ${value}`;
  }
  flush();
  return items;
}

function textOf(value: unknown, max: number): string {
  return typeof value === "string" ? cleanRoutineText(value, max) : "";
}

function stringList(value: unknown, maxItems: number, maxChars: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => textOf(item, maxChars))
    .filter((item) => item.length > 0)
    .slice(0, maxItems);
}

/** Whether a value is a timing as the daemon would keep it. The daemon checks it again when it applies it. */
function isTiming(value: unknown): value is ScheduleTiming {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  const clock = typeof record.time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(record.time);
  const days =
    Array.isArray(record.weekdays) &&
    record.weekdays.length > 0 &&
    record.weekdays.every((day) => Number.isInteger(day) && (day as number) >= 1 && (day as number) <= 7);
  if (record.kind === "once") return typeof record.at === "string" && Number.isFinite(Date.parse(record.at));
  if (record.kind === "every") return Number.isInteger(record.everyMinutes) && (record.everyMinutes as number) >= 1;
  if (record.kind === "daily") return clock;
  if (record.kind === "weekly") return clock && days;
  return false;
}

/** The change to the task a proposal asks for, or null when it asks for none ThinnyTT can read. */
export function routinePatchOf(value: unknown): RoutineProposalPatch | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const patch: RoutineProposalPatch = {};
  if (isTiming(record.timing)) patch.timing = record.timing;
  if (typeof record.onlyWhenChanged === "boolean") patch.onlyWhenChanged = record.onlyWhenChanged;
  if (typeof record.enabled === "boolean") patch.enabled = record.enabled;
  return Object.keys(patch).length > 0 ? patch : null;
}

/**
 * The proposals an agent wrote for its routine, read from its `proposals` block. A proposal needs
 * a title, and an order or a change to the task: one that has neither is dropped, as is one past
 * the limit. Nothing is trusted as it came: each text is cleaned and cut, a criterion is a short
 * line, and the change to the task is read field by field.
 */
export function parseRoutineProposals(text: string): RoutineProposalDraft[] {
  const drafts: RoutineProposalDraft[] = [];
  for (const item of proposalItems(text)) {
    if (drafts.length >= ROUTINE_LIMITS.proposalsPerAnswer) break;
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const title = textOf(record.title, ROUTINE_LIMITS.titleChars);
    if (title === "") continue;
    const patch = routinePatchOf(record.patch);
    const order = textOf(record.order, ROUTINE_LIMITS.orderChars);
    if (order === "" && patch === null) continue;
    const acceptance = stringList(
      record.acceptance ?? record.criteria,
      ROUTINE_LIMITS.criteriaMax,
      ROUTINE_LIMITS.criterionChars
    );
    const verify = textOf(record.verify ?? record.verifyCommand, ROUTINE_LIMITS.commandChars);
    drafts.push({
      title,
      why: textOf(record.why, ROUTINE_LIMITS.whyChars),
      order,
      acceptance,
      // A command is one plain line: one that reads a variable or escapes a quote is not kept.
      verifyCommand: verify.length > 0 && !/["$`\\]/.test(verify) ? verify : null,
      patch,
    });
  }
  return drafts;
}

/** Every word of the page, in French and in English. A `{name}` takes the value it is given. */
export interface RoutineWords {
  kicker: string;
  agent: string;
  order: string;
  lastRun: string;
  nextRun: string;
  noNextRun: string;
  paused: string;
  onceDone: string;
  targetNew: string;
  targetReuse: string;
  runs: string;
  pages: string;
  failed: string;
  missed: string;
  skipped: string;
  manual: string;
  truncated: string;
  page: string;
  entryPage: string;
  noPage: string;
  changes: string;
  changesNone: string;
  changesSame: string;
  added: string;
  removed: string;
  history: string;
  proposals: string;
  proposalsNone: string;
  onValidation: string;
  changesTask: string;
  criteria: string;
  verify: string;
  validateInApp: string;
  /** Why a proposal waits again after its build stopped from outside the work. */
  stoppedOutside: string;
  /** What a proposal whose build failed still offers. */
  failedAgain: string;
  /** Said beside a link of the page that did not answer. */
  linkDead: string;
  /** The opening of the line of the links, once the daemon read some. `{when}`. */
  linksChecked: string;
  /** The line of a page whose links were all read and all answered. `{when}`, `{total}`. */
  linksAll: string;
  /** The same for a page with one link. `{when}`. */
  linksAllOne: string;
  /** The part of the line for the links that did not answer. `{dead}`, `{total}`. */
  linksDeadPart: string;
  /** The same for one link. `{total}`. */
  linksDeadPartOne: string;
  /** The part of the line for the links that could not be read. `{unread}`. */
  linksUnreadPart: string;
  /** The same for one link. */
  linksUnreadPartOne: string;
  /** The line of a page whose links that could be read answered, the others being named after. `{when}`, `{part}`. */
  linksWithUnread: string;
  /** The line of a page not one of whose links could be read. `{part}`. */
  linksNoneRead: string;
  /** What separates the links that did not answer from those that could not be read, in the typographic use of the language. */
  linksJoin: string;
  decided: string;
  wakePlanned: string;
  noWake: string;
  today: string;
  yesterday: string;
  tomorrow: string;
  at: string;
  on: string;
  updated: string;
  recap: string;
  patchTiming: string;
  patchOnlyChangedOn: string;
  patchOnlyChangedOff: string;
  patchEnable: string;
  patchDisable: string;
  /** Why a run was missed, by what the daemon saw: ThinnyTT closed, or the Mac not awake for good. */
  missedWhy: Record<"closed" | "starting" | "unsteady" | "battery", string>;
  /** Why ThinnyTT passed on a run. */
  skippedReason: Record<"stopping" | "budget" | "quiet" | "archived" | "busy" | "closed" | "other", string>;
  folderGone: string;
  cause: Record<SessionFailureKind, string>;
  quotaBack: string;
  outcome: Record<RoutineOutcome, string>;
  state: Record<RoutineStateKind, string>;
  proposalState: Record<RoutineProposalState, string>;
  source: Record<RoutineProposal["source"], string>;
  /** The refusals of the daemon, in the words a reader gets. */
  refusal: Record<RoutineRefusal, string>;
}

export const ROUTINE_WORDS: Record<RoutineLang, RoutineWords> = {
  fr: {
    kicker: "Tâche planifiée",
    agent: "Agent",
    order: "Ordre de la tâche",
    lastRun: "Dernière exécution",
    nextRun: "Prochaine exécution",
    noNextRun: "Aucune exécution à venir",
    paused: "En pause",
    onceDone: "Exécutée une seule fois, comme demandé",
    targetNew: "une nouvelle session à chaque exécution",
    targetReuse: "une seule session pour toutes les exécutions",
    runs: "Exécutions",
    pages: "Pages écrites",
    failed: "Échecs",
    missed: "Manquées",
    skipped: "Passées",
    manual: "Demande dans la session",
    truncated: "sur les {n} dernières",
    page: "Page écrite {when}",
    entryPage: "Exécution {when}",
    noPage: "Cette exécution n'a écrit aucune page.",
    changes: "Par rapport à la page précédente ({when})",
    changesNone: "Aucun changement de ligne depuis la page précédente.",
    changesSame: "La page de cette exécution recopie celle de la précédente.",
    added: "lignes ajoutées",
    removed: "lignes retirées",
    history: "Historique des exécutions",
    proposals: "Améliorations proposées",
    proposalsNone: "Aucune amélioration en attente.",
    onValidation: "Si tu la valides",
    changesTask: "Change la tâche",
    criteria: "Critères d'acceptation",
    verify: "Commande de vérification",
    validateInApp: "Une proposition se valide ou se refuse dans ThinnyTT, sur la page de la routine.",
    stoppedOutside:
      "Le lancement de cette amélioration s'est arrêté avant son travail (limite du plan, réseau, sommeil du Mac ou arrêt). Elle attend une nouvelle décision.",
    failedAgain: "La session n'a pas construit cette amélioration. À valider de nouveau dans ThinnyTT, ou à refuser.",
    linkDead: "lien qui ne répond pas",
    linksChecked: "Liens vérifiés {when} : ",
    linksAll: "les {total} de cette page répondent.",
    linksAllOne: "Lien vérifié {when} : celui de cette page répond.",
    linksDeadPart: "{dead} sur {total} ne répondent pas, ils sont marqués",
    linksDeadPartOne: "1 sur {total} ne répond pas, il est marqué",
    linksUnreadPart: "{unread} ne peuvent pas être vérifiés",
    linksUnreadPartOne: "1 ne peut pas être vérifié",
    linksWithUnread: "les autres répondent ; {part}.",
    linksNoneRead: "Liens de cette page non vérifiés : {part}.",
    linksJoin: " ; ",
    decided: "Décidée {when}",
    wakePlanned: "Relance prévue {when}",
    noWake: "Travail en cours, aucune relance prévue",
    today: "aujourd'hui",
    yesterday: "hier",
    tomorrow: "demain",
    at: "à",
    on: "le",
    updated: "Mise à jour {when}",
    recap: "Résumé",
    patchTiming: "nouveau rythme :",
    patchOnlyChangedOn: "ne l'exécuter que si son résultat change",
    patchOnlyChangedOff: "l'exécuter à chaque fois",
    patchEnable: "réactiver la tâche",
    patchDisable: "mettre la tâche en pause",
    missedWhy: {
      closed: "Manquée pendant la fermeture de ThinnyTT (prévue {when}).",
      starting: "Manquée pendant que le Mac n'était pas encore réveillé depuis assez longtemps (prévue {when}).",
      unsteady: "Manquée pendant que le Mac se réveillait par instants (prévue {when}).",
      battery: "Manquée pendant que le Mac était fermé sur sa batterie (prévue {when}).",
    },
    skippedReason: {
      stopping: "Passée pendant l'arrêt de ThinnyTT.",
      budget: "Passée : la limite de dépense du mois est atteinte.",
      quiet: "Passée pendant les heures calmes.",
      archived: "Passée : la session de la tâche est archivée.",
      busy: "Passée : la session de la tâche travaillait encore sur l'ordre précédent.",
      closed: "Passée : la session de la tâche a été fermée ou supprimée.",
      other: "Passée : la session de la tâche a commencé un autre ordre.",
    },
    folderGone: "Le dossier de la tâche n'existe plus.",
    cause: {
      sleep: "le Mac s'est mis en veille pendant le travail",
      network: "le réseau est tombé pendant le travail",
      quota: "la limite du plan a été atteinte",
      model: "le modèle a cessé de répondre",
      protocol: "l'agent a fermé sa connexion",
      silent: "l'agent n'a rien écrit pendant longtemps",
      restart: "ThinnyTT a été relancé pendant le travail",
    },
    quotaBack: "elle revient à {time}",
    outcome: {
      running: "En cours",
      waiting: "Attend une permission",
      done: "À jour",
      unchanged: "Rien de nouveau",
      pending: "Travail en arrière-plan",
      silent: "Terminée sans page",
      unfinished: "Relances épuisées",
      failed: "Échec",
      cancelled: "Annulée",
      missed: "Manquée",
      skipped: "Passée",
    },
    state: {
      never: "Pas encore exécutée",
      running: "En cours",
      waiting: "Attend une permission",
      done: "À jour",
      unchanged: "Rien de nouveau depuis la dernière fois",
      pending: "Travail en arrière-plan",
      silent: "La dernière exécution n'a écrit aucune page",
      unfinished: "Le travail lancé n'a jamais rendu de compte",
      failed: "La dernière exécution a échoué",
      cancelled: "La dernière exécution a été annulée",
      missed: "La dernière exécution a été manquée",
      skipped: "La dernière exécution a été passée",
    },
    proposalState: { proposed: "Proposée", accepted: "Lancée", done: "Faite", failed: "Échouée", refused: "Refusée" },
    source: { agent: "Proposée par l'agent", daemon: "Constatée par ThinnyTT" },
    refusal: {
      run_unknown: "Exécution introuvable.",
      run_not_delivered: "Cette exécution n'a pas été remise à une session.",
      page_written: "Cette exécution a déjà écrit sa page.",
      session_archived: "La session de cette exécution est archivée.",
      session_busy: "La session de cette exécution est au travail.",
      folder_gone: "Le dossier de la tâche n'existe plus.",
      proposal_unknown: "Proposition introuvable.",
      proposal_decided: "Cette proposition a déjà été décidée.",
      build_busy: "Une autre amélioration de cette tâche se construit encore. Valide celle-ci quand elle est finie.",
      task_gone: "La tâche de cette proposition n'existe plus.",
      page_missing: "La page de cette tâche n'a pas encore été écrite.",
    },
  },
  en: {
    kicker: "Scheduled task",
    agent: "Agent",
    order: "Order of the task",
    lastRun: "Last run",
    nextRun: "Next run",
    noNextRun: "No run to come",
    paused: "Paused",
    onceDone: "Run once, as asked",
    targetNew: "a new session for each run",
    targetReuse: "one session for every run",
    runs: "Runs",
    pages: "Pages written",
    failed: "Failed",
    missed: "Missed",
    skipped: "Skipped",
    manual: "Asked in the session",
    truncated: "of the last {n}",
    page: "Page written {when}",
    entryPage: "Run {when}",
    noPage: "This run wrote no page.",
    changes: "Against the page before ({when})",
    changesNone: "No line changed since the page before.",
    changesSame: "The page of this run copies the one before.",
    added: "lines added",
    removed: "lines removed",
    history: "History of the runs",
    proposals: "Proposed improvements",
    proposalsNone: "No improvement waiting.",
    onValidation: "If you validate it",
    changesTask: "Changes the task",
    criteria: "Acceptance criteria",
    verify: "Verification command",
    validateInApp: "A proposal is validated or refused in ThinnyTT, on the page of its routine.",
    stoppedOutside:
      "The launch of this improvement stopped before its work (plan limit, network, Mac asleep, or stopped). It waits for a new decision.",
    failedAgain: "The session did not build this improvement. To be validated again in ThinnyTT, or refused.",
    linkDead: "link that does not answer",
    linksChecked: "Links checked {when}: ",
    linksAll: "all {total} on this page answer.",
    linksAllOne: "Link checked {when}: the one on this page answers.",
    linksDeadPart: "{dead} of {total} do not answer, they are marked",
    linksDeadPartOne: "1 of {total} does not answer, it is marked",
    linksUnreadPart: "{unread} cannot be checked",
    linksUnreadPartOne: "1 cannot be checked",
    linksWithUnread: "the others answer; {part}.",
    linksNoneRead: "Links on this page were not checked: {part}.",
    linksJoin: "; ",
    decided: "Decided {when}",
    wakePlanned: "Wake planned {when}",
    noWake: "Work running, no wake planned",
    today: "today",
    yesterday: "yesterday",
    tomorrow: "tomorrow",
    at: "at",
    on: "on",
    updated: "Updated {when}",
    recap: "Summary",
    patchTiming: "new rhythm:",
    patchOnlyChangedOn: "run it only when its result changes",
    patchOnlyChangedOff: "run it every time",
    patchEnable: "resume the task",
    patchDisable: "pause the task",
    missedWhy: {
      closed: "Missed while ThinnyTT was closed (planned for {when}).",
      starting: "Missed while the Mac was not yet awake for long (planned for {when}).",
      unsteady: "Missed while the Mac was waking up for a moment at a time (planned for {when}).",
      battery: "Missed while the Mac was closed on its battery (planned for {when}).",
    },
    skippedReason: {
      stopping: "Skipped while ThinnyTT was stopping.",
      budget: "Skipped: the spending limit of the month is reached.",
      quiet: "Skipped during quiet hours.",
      archived: "Skipped: the session of the task is archived.",
      busy: "Skipped: the session of the task was still working on its previous order.",
      closed: "Skipped: the session of the task was closed or removed.",
      other: "Skipped: the session of the task started working on another order.",
    },
    folderGone: "The folder of the task no longer exists.",
    cause: {
      sleep: "the Mac went to sleep during the work",
      network: "the network failed during the work",
      quota: "the usage limit of the plan was reached",
      model: "the model stopped answering",
      protocol: "the agent closed its connection",
      silent: "the agent wrote nothing for a long while",
      restart: "ThinnyTT was restarted during the work",
    },
    quotaBack: "it comes back at {time}",
    outcome: {
      running: "Running",
      waiting: "Waiting for a permission",
      done: "Up to date",
      unchanged: "Nothing new",
      pending: "Work in the background",
      silent: "Ended without a page",
      unfinished: "Wakes exhausted",
      failed: "Failed",
      cancelled: "Cancelled",
      missed: "Missed",
      skipped: "Skipped",
    },
    state: {
      never: "Not run yet",
      running: "Running",
      waiting: "Waiting for a permission",
      done: "Up to date",
      unchanged: "Nothing new since the last time",
      pending: "Work in the background",
      silent: "The last run wrote no page",
      unfinished: "The work it launched never reported back",
      failed: "The last run failed",
      cancelled: "The last run was cancelled",
      missed: "The last run was missed",
      skipped: "The last run was skipped",
    },
    proposalState: { proposed: "Proposed", accepted: "Started", done: "Done", failed: "Failed", refused: "Refused" },
    source: { agent: "Proposed by the agent", daemon: "Read by ThinnyTT" },
    refusal: {
      run_unknown: "Run not found.",
      run_not_delivered: "This run was not delivered to a session.",
      page_written: "This run already wrote its page.",
      session_archived: "The session of this run was archived.",
      session_busy: "The session of this run is at work.",
      folder_gone: "The folder of the task no longer exists.",
      proposal_unknown: "Proposal not found.",
      proposal_decided: "This proposal was already decided.",
      build_busy: "Another improvement of this task is still being built. Validate this one once that one is done.",
      task_gone: "The task of this proposal is gone.",
      page_missing: "The page of this task was not written yet.",
    },
  },
};

export function routineWords(lang: RoutineLang): RoutineWords {
  return lang === "en" ? ROUTINE_WORDS.en : ROUTINE_WORDS.fr;
}

/** A sentence of the page with its `{name}` filled. */
export function routineFill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in values ? String(values[name]) : whole));
}

/** What validating a proposal changes in the task, in words. */
export function routinePatchWords(patch: RoutineProposalPatch, lang: RoutineLang): string[] {
  const words = routineWords(lang);
  const lines: string[] = [];
  if (patch.timing) lines.push(`${words.patchTiming} ${routineRhythm(patch.timing, lang)}`);
  if (patch.onlyWhenChanged !== undefined) {
    lines.push(patch.onlyWhenChanged ? words.patchOnlyChangedOn : words.patchOnlyChangedOff);
  }
  if (patch.enabled !== undefined) lines.push(patch.enabled ? words.patchEnable : words.patchDisable);
  return lines;
}

/**
 * The order the session that builds an improvement receives: the improvement, what it must
 * satisfy, the tests it must write and run. The page of that session reports each criterion.
 */
export function routineProposalOrder(
  proposal: Pick<RoutineProposal, "title" | "why" | "order" | "acceptance">,
  lang: RoutineLang
): string {
  const fr = lang !== "en";
  const lines = [
    fr
      ? "Apporte cette amélioration à la tâche planifiée, pour un meilleur suivi de ses résultats."
      : "Bring this improvement to the scheduled task, for a better follow-up of its results.",
    "",
  ];
  if (proposal.why) {
    lines.push(fr ? `Constat : ${proposal.why}` : `What is wrong today: ${proposal.why}`, "");
  }
  lines.push(proposal.order, "");
  if (proposal.acceptance.length > 0) {
    lines.push(
      fr
        ? "Critères d'acceptation. Vérifie chacun et dis dans ta page de rapport comment il a été vérifié :"
        : "Acceptance criteria. Check each one and say in your report page how it was verified:"
    );
    proposal.acceptance.forEach((criterion, index) => lines.push(`${index + 1}. ${criterion}`));
    lines.push("");
  }
  lines.push(
    fr
      ? "Écris les tests nécessaires à cette amélioration (ou complète ceux du projet), lance la suite de tests du projet et donne son résultat dans ta page. Ne modifie rien en dehors de cette amélioration."
      : "Write the tests this improvement needs (or complete the ones of the project), run the test suite of the project and give its result in your page. Change nothing beyond this improvement."
  );
  return lines.join("\n");
}

function localeOf(lang: RoutineLang): string {
  return lang === "en" ? "en-GB" : "fr-FR";
}

const DAY_MS = 24 * 60 * 60_000;

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function clockOf(date: Date): string {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/**
 * When something happened, as a reader writes it: `aujourd'hui à 08:27`, `hier à 08:27`, `demain à
 * 08:00`, else the day. A date that cannot be read gives a dash.
 */
export function routineWhen(iso: string | null | undefined, lang: RoutineLang, now: number = Date.now()): string {
  if (!iso) return "-";
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "-";
  const date = new Date(time);
  const today = new Date(now);
  const words = routineWords(lang);
  if (sameDay(date, today)) return `${words.today} ${words.at} ${clockOf(date)}`;
  if (sameDay(date, new Date(today.getTime() - DAY_MS))) return `${words.yesterday} ${words.at} ${clockOf(date)}`;
  if (sameDay(date, new Date(today.getTime() + DAY_MS))) return `${words.tomorrow} ${words.at} ${clockOf(date)}`;
  const day = new Intl.DateTimeFormat(localeOf(lang), { day: "numeric", month: "short", year: "numeric" }).format(date);
  return lang === "en" ? `${day} ${words.at} ${clockOf(date)}` : `${words.on} ${day} ${words.at} ${clockOf(date)}`;
}

/** The rhythm of a task in words: `chaque jour à 08:00`, `toutes les 15 minutes`, `le lundi à 09:00`. */
export function routineRhythm(timing: ScheduleTiming, lang: RoutineLang): string {
  const fr = lang !== "en";
  const clock = (value: string) => value.slice(11, 16);
  if (timing.kind === "once") {
    const at = Date.parse(timing.at);
    const date = new Date(at);
    const day = Number.isFinite(at)
      ? new Intl.DateTimeFormat(localeOf(lang), { day: "numeric", month: "short", year: "numeric" }).format(date)
      : timing.at;
    const time = Number.isFinite(at) ? clockOf(date) : clock(timing.at);
    return fr ? `une fois, le ${day} à ${time}` : `once, on ${day} at ${time}`;
  }
  if (timing.kind === "every") {
    const minutes = timing.everyMinutes;
    if (minutes % 1440 === 0) {
      const days = minutes / 1440;
      return fr ? (days === 1 ? "tous les jours" : `tous les ${days} jours`) : days === 1 ? "every day" : `every ${days} days`;
    }
    if (minutes % 60 === 0) {
      const hours = minutes / 60;
      return fr ? (hours === 1 ? "toutes les heures" : `toutes les ${hours} heures`) : hours === 1 ? "every hour" : `every ${hours} hours`;
    }
    return fr
      ? minutes === 1 ? "toutes les minutes" : `toutes les ${minutes} minutes`
      : minutes === 1 ? "every minute" : `every ${minutes} minutes`;
  }
  if (timing.kind === "daily") return fr ? `chaque jour à ${timing.time}` : `every day at ${timing.time}`;
  // 1 January 2024 was a Monday: each weekday is read from its own date.
  const names = [...timing.weekdays]
    .sort((a, b) => a - b)
    .map((day) => {
      const name = new Intl.DateTimeFormat(localeOf(lang), { weekday: "long" }).format(new Date(2024, 0, day));
      return name.charAt(0).toUpperCase() + name.slice(1);
    });
  const list =
    names.length > 1
      ? `${names.slice(0, -1).join(fr ? ", le " : ", ")}${fr ? " et le " : " and "}${names[names.length - 1]}`
      : names[0];
  return fr ? `le ${list} à ${timing.time}` : `${names.length > 1 ? "on" : "every"} ${list} at ${timing.time}`;
}

export interface RoutineHeadInput {
  model: RoutinePageModel;
  lang: RoutineLang;
  /** Name of the agent as the interface writes it; its type when absent. */
  agentName?: string;
  now?: number;
}

/** The head of the page in words: its kicker, its state, when it runs next and its figures. */
export function routineHead({ model, lang, agentName, now = Date.now() }: RoutineHeadInput): {
  kicker: string;
  state: string;
  lastRun: string;
  nextRun: string;
  figures: Array<{ id: string; label: string; value: string }>;
} {
  const words = routineWords(lang);
  const { schedule, latest, counts, truncated } = model;
  const kicker = [
    words.kicker,
    routineRhythm(schedule.timing, lang),
    `${words.agent} ${agentName ?? schedule.agentType}`,
    schedule.target === "new" ? words.targetNew : words.targetReuse,
  ].join(" · ");
  const lastRun = latest ? `${words.lastRun} : ${routineWhen(latest.launchedAt, lang, now)}` : words.state.never;
  const nextRun = schedule.nextRunAt
    ? `${words.nextRun} : ${routineWhen(schedule.nextRunAt, lang, now)}`
    : schedule.enabled
      ? words.noNextRun
      : schedule.timing.kind === "once"
        ? words.onceDone
        : words.paused;
  // Every figure reads the runs the page keeps, the orders asked by hand included: they say so
  // when the history was cut.
  const scope = truncated ? ` (${routineFill(words.truncated, { n: counts.runs })})` : "";
  const figures = [
    { id: "runs", label: `${words.runs}${scope}`, value: String(counts.runs) },
    { id: "pages", label: `${words.pages}${scope}`, value: String(counts.pages) },
    { id: "failed", label: `${words.failed}${scope}`, value: String(counts.failed) },
    { id: "missed", label: `${words.missed}${scope}`, value: String(counts.missed) },
  ];
  return { kicker, state: words.state[model.state], lastRun, nextRun, figures };
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function paragraphLines(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

/**
 * The style of the page of a routine on the disk. It follows the system for light and dark, borrows
 * no colour of the console, and draws the vocabulary of a report as the console does.
 */
export const ROUTINE_PAGE_STYLE = `
:root{color-scheme:light dark;--ground:#ffffff;--card:#f5f5f4;--line:#e2e2df;--ink:#1c1c1a;--muted:#6b6b66;--faint:#a1a19a;--well:#efefec;--good:#1f7a4d;--bad:#b3261e;--warn:#8a6d00;--radius:10px}
@media (prefers-color-scheme:dark){:root{--ground:#1c1b19;--card:#262522;--line:#3a3934;--ink:#f0efe9;--muted:#a3a29a;--faint:#6e6d66;--well:#211f1d;--good:#8fd9b6;--bad:#f4a3a6;--warn:#f2d27a}}
*{box-sizing:border-box}
body{margin:0;background:var(--ground);color:var(--ink);font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;text-wrap:pretty}
.rt{max-width:880px;margin:0 auto;padding:32px 24px 64px}
.rt a{color:inherit}
.rt-head{padding-bottom:20px;border-bottom:1px solid var(--line)}
.rt-kicker,.rt-meta{margin:0;font-size:12px;color:var(--muted)}
.rt h1{margin:8px 0 4px;font-size:24px;line-height:1.2;letter-spacing:-.01em}
.rt-state{margin:0;font-size:14px;font-weight:600}
.rt-lines{margin:12px 0 0;padding:0;list-style:none;display:grid;gap:4px}
.rt-lines li{font-size:13px;color:var(--muted)}
.rt-kpis{margin:20px 0 0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px}
.rt-kpis div{background:var(--card);border-radius:var(--radius);padding:12px 14px}
.rt-kpis dt{font-size:12px;color:var(--muted)}
.rt-kpis dd{margin:2px 0 0;font-size:20px;font-weight:600;font-variant-numeric:tabular-nums}
.rt section{margin-top:28px}
.rt h2{margin:0 0 12px;font-size:16px}
.rt h3{margin:0;font-size:14px}
.rt-note{margin:16px 0 0;font-size:13px;color:var(--muted)}
.rt-link-dead{font-size:11px;color:var(--muted);white-space:nowrap}
a[data-link=dead]{color:var(--muted);text-decoration:line-through}
.rt-answer{white-space:pre-wrap;background:var(--well);border-radius:var(--radius);padding:16px;margin:0;font-size:14px}
.rt-list{margin:0;padding:0;list-style:none}
.rt-list li{display:flex;gap:12px;align-items:baseline;padding:8px 0;border-top:1px solid var(--line);font-size:13px}
.rt-list li:first-child{border-top:0}
.rt-criteria{margin:8px 0 0;padding-left:20px;font-size:14px}
.rt-criteria li{margin:2px 0}
.rt-mark{flex:0 0 8px;width:8px;height:8px;border-radius:50%;background:var(--faint);align-self:center}
.rt-mark.is-running{background:var(--warn)}
.rt-mark.is-waiting{background:transparent;box-shadow:inset 0 0 0 2px var(--warn)}
.rt-mark.is-done,.rt-mark.is-unchanged{background:var(--good)}
.rt-mark.is-failed,.rt-mark.is-missed,.rt-mark.is-unfinished{background:var(--bad)}
.rt-mark.is-pending{background:var(--warn);opacity:.6}
.rt-outcome{flex:0 0 auto;font-size:12px;font-weight:600;color:var(--muted)}
.rt-outcome.is-done,.rt-outcome.is-unchanged{color:var(--good)}
.rt-outcome.is-failed,.rt-outcome.is-missed,.rt-outcome.is-unfinished{color:var(--bad)}
.rt-outcome.is-running,.rt-outcome.is-pending,.rt-outcome.is-waiting{color:var(--warn)}
.rt-when{flex:0 0 auto;color:var(--muted);font-variant-numeric:tabular-nums}
.rt-line{flex:1 1 auto;min-width:0;overflow-wrap:anywhere}
.rt details{border-top:1px solid var(--line);padding:8px 0}
.rt summary{cursor:pointer;font-size:13px;font-weight:600}
.rt-card{background:var(--card);border-radius:var(--radius);padding:16px;margin:0 0 12px}
.rt-card p{margin:8px 0 0;font-size:14px}
.rt-card details{border-top:0;padding:0}
.rt-card .rt-list li{font-size:14px}
.rt-changes ul{margin:0;padding-left:4px;list-style:none;font-size:13px}
.rt-changes li{padding:4px 0}
.rt-changes li::before{content:"+ ";color:var(--good);font-weight:600}
.rt-changes li.is-removed::before{content:"- ";color:var(--bad)}
.rt pre{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;background:var(--well);border-radius:6px;padding:10px;overflow:auto;white-space:pre-wrap}
.rt-foot{margin-top:40px;padding-top:12px;border-top:1px solid var(--line);font-size:12px;color:var(--faint)}
.rt h1,h2,h3{letter-spacing:0}
.rt .r-lead{font-size:16px;color:var(--muted)}
.rt .r-kpis{margin:16px 0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px}
.rt .r-kpis div{background:var(--card);border-radius:8px;padding:12px 14px}
.rt .r-kpis dt{font-size:12px;color:var(--muted)}
.rt .r-kpis dd{margin:2px 0 0;font-size:20px;font-weight:600;font-variant-numeric:tabular-nums}
.rt table{width:100%;border-collapse:collapse;font-size:13px;margin:12px 0}
.rt th,.rt td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:top}
.rt th{font-size:12px;color:var(--muted);font-weight:600}
.rt .r-todo,.rt .r-steps{padding-left:0;list-style:none}
.rt .r-todo li,.rt .r-steps li{padding:6px 0 6px 28px;position:relative;border-top:1px solid var(--line)}
.rt .r-todo li::before,.rt .r-steps li::before{position:absolute;left:4px;top:6px;font-size:12px;font-weight:700;color:var(--faint)}
.rt .r-todo li.is-done::before,.rt .r-steps li.is-done::before{content:"\\2713";color:var(--good)}
.rt .r-todo li.is-todo::before{content:"\\25CB";color:var(--warn)}
.rt .r-steps li.is-skipped::before{content:"\\2013";color:var(--faint)}
.rt .r-todo li.is-failed::before,.rt .r-steps li.is-failed::before{content:"\\2715";color:var(--bad)}
.rt .r-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px}
.rt .r-note{background:var(--card);border-left:3px solid var(--faint);border-radius:6px;padding:12px 14px;margin:12px 0;font-size:14px}
.rt .r-note.is-good{border-left-color:var(--good)}
.rt .r-note.is-warn{border-left-color:var(--warn)}
.rt .r-note.is-bad{border-left-color:var(--bad)}
.rt .is-good{color:var(--good)}
.rt .is-warn{color:var(--warn)}
.rt .is-bad{color:var(--bad)}
`;

/** The document of a page of a routine on the disk: one inline style sheet, no script, no request. */
function pageDocument(lang: RoutineLang, title: string, body: string): string {
  return [
    "<!doctype html>",
    `<html lang="${lang}">`,
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>${ROUTINE_PAGE_STYLE}</style>`,
    "</head>",
    `<body><main class="rt">${body}</main></body>`,
    "</html>",
  ].join("");
}

function outcomeClass(outcome: RoutineOutcome | "never" | RoutineProposalState): string {
  return `is-${outcome}`;
}

function pageLines(html: string): string[] {
  return reportText(html)
    .split("\n")
    .map((line) => cut(line.trim(), ROUTINE_LIMITS.changeLineChars))
    .filter((line) => line.length > 0)
    .slice(0, ROUTINE_LIMITS.changeInputLines);
}

/**
 * What changed between two pages, line by line: the lines of the new page the one before did not
 * hold, and those it dropped. Two runs of a task often write the same page with a few lines apart,
 * and that is what a follow-up reads.
 */
export function pageLineChanges(previousHtml: string, currentHtml: string): { added: string[]; removed: string[] } {
  const before = pageLines(previousHtml);
  const after = pageLines(currentHtml);
  const limit = ROUTINE_LIMITS.changeLines;
  if (before.length === 0 || after.length === 0) {
    // A first page adds everything it holds; an emptied one drops everything the one before held.
    return { added: after.slice(0, limit), removed: before.slice(0, limit) };
  }
  const columns = after.length + 1;
  // The lengths of the longest common sequence, counted from the end of each list.
  const table = new Uint16Array((before.length + 1) * columns);
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      table[i * columns + j] =
        before[i] === after[j]
          ? table[(i + 1) * columns + j + 1]! + 1
          : Math.max(table[(i + 1) * columns + j]!, table[i * columns + j + 1]!);
    }
  }
  const added: string[] = [];
  const removed: string[] = [];
  let i = 0;
  let j = 0;
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
      i += 1;
      j += 1;
    } else if (table[(i + 1) * columns + j]! >= table[i * columns + j + 1]!) {
      removed.push(before[i]!);
      i += 1;
    } else {
      added.push(after[j]!);
      j += 1;
    }
  }
  while (i < before.length) removed.push(before[i++]!);
  while (j < after.length) added.push(after[j++]!);
  return { added: added.slice(0, limit), removed: removed.slice(0, limit) };
}

/** How the proposals of a page are ordered: the ones that wait first, then what was decided, newest first. */
const PROPOSAL_RANK: Record<RoutineProposalState, number> = {
  proposed: 0,
  accepted: 1,
  done: 2,
  failed: 3,
  refused: 4,
};

/** The proposals as the page lists them: those that wait first, then what was decided, newest first. */
export function sortedRoutineProposals(proposals: readonly RoutineProposal[]): RoutineProposal[] {
  return [...proposals].sort(
    (a, b) => PROPOSAL_RANK[a.state] - PROPOSAL_RANK[b.state] || Date.parse(b.createdAt) - Date.parse(a.createdAt)
  );
}

/**
 * What a run says on its line in the history of its task: the title of its page, else why it was
 * not delivered or what failed, else the first words of its answer, else what it left running.
 * The file on the disk and the console read the same line.
 */
export function routineEntryLine(entry: RoutineEntry, lang: RoutineLang, now: number = Date.now()): string {
  const words = routineWords(lang);
  if (entry.hasPage) return entry.headline ?? routineFill(words.entryPage, { when: routineWhen(entry.launchedAt, lang, now) });
  return (
    routineEntryReason(entry, lang, now) ??
    entry.headline ??
    entry.pending?.note ??
    (entry.manual ? words.manual : words.noPage)
  );
}

/** How long after the last message of a turn its typed order may have been kept, for a run read late. */
const TYPED_ORDER_DELAY_MS = 5 * 60 * 1000;

/**
 * The run of a task whose order opened a turn of its session. A planned run is launched before its
 * turn starts; an order typed in the session is kept when its turn ends, a moment after its last
 * message. The typed order kept inside the turn answers first, else the latest run launched before
 * it. Null when none does, or when the start of the turn cannot be read.
 */
export function routineEntryOfTurn(
  entries: readonly RoutineEntry[],
  turn: { startedAt: string | null | undefined; endedAt?: string | null }
): RoutineEntry | null {
  const start = turn.startedAt ? Date.parse(turn.startedAt) : Number.NaN;
  if (!Number.isFinite(start)) return null;
  const end = turn.endedAt ? Date.parse(turn.endedAt) + TYPED_ORDER_DELAY_MS : start + TYPED_ORDER_DELAY_MS;
  let typed: RoutineEntry | null = null;
  let typedAt = Infinity;
  let planned: RoutineEntry | null = null;
  let plannedAt = -Infinity;
  for (const entry of entries) {
    const launched = Date.parse(entry.launchedAt);
    if (entry.manual) {
      const ended = Date.parse(entry.endedAt ?? "");
      if (ended >= start && ended <= end && ended < typedAt) {
        typed = entry;
        typedAt = ended;
      }
    } else if (launched <= start && launched > plannedAt) {
      planned = entry;
      plannedAt = launched;
    }
  }
  return typed ?? planned;
}

function proposalHtml(proposal: RoutineProposal, lang: RoutineLang, now: number): string {
  const words = routineWords(lang);
  const parts = [
    `<article class="rt-card">`,
    `<h3>${escapeHtml(proposal.title)}</h3>`,
    `<p class="rt-meta">${escapeHtml(words.source[proposal.source])} · ${escapeHtml(routineWhen(proposal.createdAt, lang, now))} · <span class="rt-outcome ${outcomeClass(proposal.state)}">${escapeHtml(words.proposalState[proposal.state])}</span>${proposal.decidedAt ? ` · ${escapeHtml(routineFill(words.decided, { when: routineWhen(proposal.decidedAt, lang, now) }))}` : ""}</p>`,
  ];
  if (proposal.why) parts.push(`<p>${escapeHtml(proposal.why)}</p>`);
  if (proposal.order) {
    parts.push(
      `<details><summary>${escapeHtml(words.onValidation)}</summary><p class="rt-answer">${escapeHtml(proposal.order)}</p></details>`
    );
  }
  if (proposal.acceptance.length > 0) {
    parts.push(
      `<p class="rt-meta">${escapeHtml(words.criteria)}</p><ol class="rt-criteria">${proposal.acceptance
        .map((criterion) => `<li>${escapeHtml(criterion)}</li>`)
        .join("")}</ol>`
    );
  }
  if (proposal.verifyCommand) parts.push(`<p class="rt-meta">${escapeHtml(words.verify)}</p><pre>${escapeHtml(proposal.verifyCommand)}</pre>`);
  const patch = proposal.patch ? routinePatchWords(proposal.patch, lang) : [];
  if (patch.length > 0) {
    parts.push(
      `<p class="rt-meta">${escapeHtml(words.changesTask)}</p><ul class="rt-list">${patch
        .map((line) => `<li>${escapeHtml(line)}</li>`)
        .join("")}</ul>`
    );
  }
  // A proposal that waits again, though a session was launched for it, had its build stopped from
  // outside; one whose build failed is still decided again, in the application.
  if (proposal.state === "proposed" && proposal.sessionId !== null) parts.push(`<p class="rt-meta">${escapeHtml(words.stoppedOutside)}</p>`);
  else if (proposal.state === "failed") parts.push(`<p class="rt-meta">${escapeHtml(words.failedAgain)}</p>`);
  parts.push("</article>");
  return parts.join("");
}

function historyHtml(entries: readonly RoutineEntry[], lang: RoutineLang, now: number): string {
  const words = routineWords(lang);
  const items = entries.map((entry) => {
    const when = routineWhen(entry.launchedAt, lang, now);
    const text = entry.hasPage
      ? `<a href="runs/${entry.id}.html">${escapeHtml(entry.headline ?? routineFill(words.entryPage, { when }))}</a>`
      : escapeHtml(routineEntryLine(entry, lang, now));
    return (
      `<li><span class="rt-mark ${outcomeClass(entry.outcome)}" aria-hidden="true"></span>` +
      `<span class="rt-when">${escapeHtml(when)}</span>` +
      `<span class="rt-outcome ${outcomeClass(entry.outcome)}">${escapeHtml(words.outcome[entry.outcome])}</span>` +
      // The line of the run takes what is left: its page as a link, else its reason or its words.
      `<span class="rt-line">${entry.hasPage && entry.manual ? `${escapeHtml(words.manual)} · ` : ""}${text}</span></li>`
    );
  });
  return items.length > 0 ? `<ol class="rt-list">${items.join("")}</ol>` : "";
}

/** Every address a page links to, exactly as its anchors read it, each once, in the order of the page. */
export function routineLinksOf(html: string): string[] {
  const links: string[] = [];
  for (const match of html.matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)) {
    const href = match[1] ?? "";
    if (href !== "" && !links.includes(href)) links.push(href);
  }
  return links;
}

/**
 * Marks the links that did not answer when the daemon last read them. The anchor keeps its
 * address, since the reader may still open it, and says beside it that it did not answer.
 */
export function markRoutineLinks(html: string, dead: readonly string[], lang: RoutineLang): string {
  if (dead.length === 0 || !html.includes("<a")) return html;
  const note = escapeHtml(routineWords(lang).linkDead);
  return html.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/g, (anchor: string, attributes: string, text: string) => {
    const href = /\bhref="([^"]*)"/.exec(attributes)?.[1] ?? "";
    return dead.includes(href)
      ? `<a${attributes} data-link="dead">${text}</a><span class="rt-link-dead"> (${note})</span>`
      : anchor;
  });
}

/** The line a page draws under its report once the daemon read its links. Null when it read none, or the page has none. */
export function routineLinksLine(links: RoutineLinkCheck | null, lang: RoutineLang, now: number = Date.now()): string | null {
  if (!links || links.total === 0 || links.checkedAt === null) return null;
  const words = routineWords(lang);
  const { dead, unread, total } = links;
  // A link that could not be read is never counted among those that answer, and each count is written in its own number.
  const unreadPart = routineFill(unread === 1 ? words.linksUnreadPartOne : words.linksUnreadPart, { unread });
  if (unread >= total) return routineFill(words.linksNoneRead, { part: unreadPart });
  const head = routineFill(words.linksChecked, { when: routineWhen(links.checkedAt, lang, now) });
  if (dead.length === 0) {
    // Every link answered, or every link that could be read did.
    return unread === 0
      ? routineFill(total === 1 ? words.linksAllOne : head + words.linksAll, { when: routineWhen(links.checkedAt, lang, now), total })
      : head + routineFill(words.linksWithUnread, { part: unreadPart });
  }
  const deadPart = routineFill(dead.length === 1 ? words.linksDeadPartOne : words.linksDeadPart, { dead: dead.length, total });
  return head + deadPart + (unread === 0 ? "." : words.linksJoin + unreadPart + ".");
}

/** The page of one run on the disk: its head, the order of the task, its page and its recap. */
export function buildRoutineEntryPageHtml(input: {
  schedule: ScheduleRecord;
  entry: RoutineEntry;
  reportHtml: string;
  recap: string;
  answer: string | null;
  lang: RoutineLang;
  agentName?: string;
  now?: number;
  /** The links of that page and which of them did not answer; omitted when the daemon reads none. */
  links?: RoutineLinkCheck | null;
}): string {
  const { schedule, entry, reportHtml, recap, answer, lang, agentName, now = Date.now(), links = null } = input;
  const words = routineWords(lang);
  const when = routineWhen(entry.launchedAt, lang, now);
  const line = routineLinksLine(links, lang, now);
  const parts = [
    `<header class="rt-head">`,
    `<p class="rt-kicker"><a href="index.html">${escapeHtml(schedule.title)}</a> · ${escapeHtml(routineRhythm(schedule.timing, lang))} · ${escapeHtml(words.agent)} ${escapeHtml(agentName ?? schedule.agentType)}</p>`,
    `<h1>${escapeHtml(routineFill(words.entryPage, { when }))}</h1>`,
    `<p class="rt-state"><span class="rt-mark ${outcomeClass(entry.outcome)}" aria-hidden="true"></span> ${escapeHtml(words.outcome[entry.outcome])}</p>`,
    `</header>`,
    `<section><details><summary>${escapeHtml(words.order)}</summary><p class="rt-answer">${escapeHtml(schedule.prompt)}</p></details></section>`,
  ];
  if (reportHtml !== "") {
    parts.push(`<section>${reportHtml}${line ? `<p class="rt-meta">${escapeHtml(line)}</p>` : ""}</section>`);
    if (recap !== "") parts.push(`<section><details><summary>${escapeHtml(words.recap)}</summary>${paragraphLines(recap)}</details></section>`);
  } else if (recap !== "") {
    parts.push(`<section>${paragraphLines(recap)}</section>`);
  } else {
    parts.push(`<section><p class="rt-answer">${escapeHtml(answer ?? words.noPage)}</p></section>`);
  }
  if (routineEntryReason(entry, lang, now)) parts.push(`<section><p class="rt-answer is-bad">${escapeHtml(routineEntryReason(entry, lang, now) ?? "")}</p></section>`);
  return pageDocument(lang, `${schedule.title} · ${when}`, parts.join(""));
}

/**
 * The page of a routine on the disk, built from its model: the head, the page of its last run that
 * wrote one, what changed since the page before, the history of its runs, and its proposals. The
 * report of a run is already rebuilt from the allowlist; everything else is escaped on the way out.
 */
export function buildRoutinePageHtml(input: RoutineHeadInput): string {
  const { model, lang, agentName, now = Date.now() } = input;
  const words = routineWords(lang);
  const head = routineHead({ model, lang, agentName, now });
  const latest = model.latest;
  const parts = [
    `<header class="rt-head">`,
    `<p class="rt-kicker">${escapeHtml(head.kicker)}</p>`,
    `<h1>${escapeHtml(model.schedule.title)}</h1>`,
    `<p class="rt-state"><span class="rt-mark ${model.state === "never" ? "" : outcomeClass(model.state)}" aria-hidden="true"></span> ${escapeHtml(head.state)}</p>`,
    `<ul class="rt-lines"><li>${escapeHtml(head.lastRun)}</li><li>${escapeHtml(head.nextRun)}</li></ul>`,
    `<dl class="rt-kpis">${head.figures
      .map((figure) => `<div><dt>${escapeHtml(figure.label)}</dt><dd>${escapeHtml(figure.value)}</dd></div>`)
      .join("")}</dl>`,
    `</header>`,
  ];
  if (latest && (latest.outcome === "pending" || latest.outcome === "unfinished")) {
    const wake = latest.outcome === "unfinished" ? words.outcome.unfinished
      : latest.wakeAt ? routineFill(words.wakePlanned, { when: routineWhen(latest.wakeAt, lang, now) })
        : words.noWake;
    parts.push(
      `<section><p class="rt-note">${escapeHtml(wake)}${latest.pending?.note ? ` · ${escapeHtml(latest.pending.note)}` : ""}</p></section>`
    );
  }
  if (model.current) {
    // The links of the page were read by the daemon: the page says which of them did not answer.
    const line = routineLinksLine(model.links, lang, now);
    parts.push(
      `<section><h2>${escapeHtml(routineFill(words.page, { when: routineWhen(model.current.at, lang, now) }))}</h2>${model.current.reportHtml}${line ? `<p class="rt-meta">${escapeHtml(line)}</p>` : ""}</section>`
    );
    // The recap of that run stays closed, as the console keeps it.
    if (model.current.recap !== "") {
      parts.push(
        `<section><details><summary>${escapeHtml(words.recap)}</summary>${paragraphLines(model.current.recap)}</details></section>`
      );
    }
    if (model.changes) {
      const { added, removed } = model.changes;
      const title = escapeHtml(routineFill(words.changes, { when: routineWhen(model.changes.previousAt, lang, now) }));
      if (added.length === 0 && removed.length === 0) {
        parts.push(`<section><h2>${title}</h2><p class="rt-meta">${escapeHtml(latest?.outcome === "unchanged" ? words.changesSame : words.changesNone)}</p></section>`);
      } else {
        parts.push(
          `<section class="rt-changes"><h2>${title}</h2>`,
          `<p class="rt-meta">${added.length} ${escapeHtml(words.added)}, ${removed.length} ${escapeHtml(words.removed)}</p>`,
          added.length > 0
            ? `<details open><summary>${escapeHtml(words.added)}</summary><ul>${added.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul></details>`
            : "",
          removed.length > 0
            ? `<details><summary>${escapeHtml(words.removed)}</summary><ul>${removed.map((line) => `<li class="is-removed">${escapeHtml(line)}</li>`).join("")}</ul></details>`
            : "",
          `</section>`
        );
      }
    }
  } else if (latest && model.latestAnswer) {
    // No run wrote a page yet: the words of the last answer stand in.
    parts.push(`<section><p class="rt-answer">${escapeHtml(model.latestAnswer)}</p></section>`);
  }
  parts.push(`<section><h2>${escapeHtml(words.history)}</h2>${historyHtml(model.entries, lang, now)}</section>`);
  const proposals = sortedRoutineProposals(model.proposals);
  parts.push(
    `<section><h2>${escapeHtml(words.proposals)}</h2>`,
    proposals.length === 0
      ? `<p class="rt-note">${escapeHtml(words.proposalsNone)}</p>`
      : `${proposals.map((proposal) => proposalHtml(proposal, lang, now)).join("")}<p class="rt-note">${escapeHtml(words.validateInApp)}</p>`,
    `</section>`
  );
  parts.push(
    `<footer class="rt-foot">${escapeHtml(routineFill(words.updated, { when: routineWhen(model.updatedAt, lang, now) }))} · ThinnyTT<br>${escapeHtml(model.file.path)}</footer>`
  );
  return pageDocument(lang, `${model.schedule.title} · ${words.kicker}`, parts.join(""));
}
