/**
 * The titles ThinnyTT writes for the sessions an agent left with the start of their first message
 * as a title: the briefs given to helper agents, above all. The model of the assistant reads what
 * a session was given first and answers with one line. A queue names them one at a time, the
 * newest first, and slowly: each title is a request on the plan of the owner.
 */
import { isSubagent } from "@thinnytt/shared";
import type { SessionRecord } from "@thinnytt/shared";
import type { SessionOpening } from "./adapters/types";
import type { ThinnyDatabase } from "./db";

/** The most a title may be long, in characters. */
export const TITLE_MAX = 60;
/** Characters kept from the start of a first message handed to the model, then from its end. */
const OPENING_HEAD_CHARS = 1500;
const OPENING_TAIL_CHARS = 400;
/** Room for a line, and for the reasoning of a model that thinks before answering. */
const TITLE_MAX_TOKENS = 400;
/** How long a request of a title may take before it is given up. */
const ASK_TIMEOUT_MS = 20_000;
/** A session changed since then is one of the day: its title is waited for less. */
const RECENT_MS = 24 * 60 * 60 * 1000;
/** The wait between two titles: for a session of the day, and for one of the backlog. */
export const RECENT_GAP_MS = 4_000;
export const BACKLOG_GAP_MS = 10_000;
/** Only the sessions changed since then are named: the older ones keep their title. */
export const TITLE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
/** So many requests without an answer in a row stop the queue for a while: a quota spent, or a model down, is not hammered. */
const FAILURES_BEFORE_PAUSE = 2;
const PAUSE_MS = 15 * 60 * 1000;
/** How many answers that cannot be used one session is given its chance, while the daemon runs. */
const MAX_UNUSABLE_ANSWERS = 2;
const MAX_FAILED_ASKS = 3;

export const TITLE_PROMPT = [
  "You name a work session of a coding agent from the first message it was given.",
  `Answer with ONLY the title: one line, at most ${TITLE_MAX} characters, no quotes, no trailing period, no markdown.`,
  "Write it in the language of that message: French for a French message, English for an English one.",
  "Name the concrete subject: the project, the feature, the plan, the task, the bug, the document, the branch.",
  "When the message briefs a helper agent (a review, a research, a task to implement), say what it was asked to do and about what,",
  'for example "Revue de sécurité du site Majo", "Recherche d\'animations de référence", "Implémentation de la tâche 8 : contexte et modèles".',
  'Never start with the role it was given ("You are", "Tu es"): that says nothing of the work.',
  "Never restate its instructions. Use only what the message says; when its subject stays vague, name the kind of work.",
].join(" ");

/** How a brief opens by the role it gives: an answer that begins so named the role, not the work. */
const ROLE_OPENING = /^(?:you are|your (?:role|mission|task|job)\b|tu es|tu travailles|vous êtes|ton (?:rôle|travail|mission)\b)/i;
/** Pairs of quotes a model wraps a title in. */
const WRAPPING_QUOTES: ReadonlyArray<readonly [string, string]> = [
  ['"', '"'],
  ["'", "'"],
  ["«", "»"],
  ["“", "”"],
  ["‘", "’"],
  ["`", "`"],
];
/** Words that only tie two words of a title, in French and in English: never the last of a cut one. */
const DANGLING_WORDS: ReadonlySet<string> = new Set([
  "à", "au", "aux", "avec", "dans", "de", "des", "du", "en", "et", "la", "le", "les", "ou", "par", "pour", "sans", "sur", "un", "une",
  "a", "an", "and", "at", "by", "for", "from", "in", "of", "on", "or", "the", "to", "with",
]);

/**
 * The title in what the model answered, or null when it says nothing usable: no line, a line
 * too short to name anything, the role the message gave, or the start of the message itself.
 */
export function cleanTitle(modelOutput: string, opening: string): string | null {
  const line = modelOutput
    .split(/\r?\n/)
    .map((part) => part.trim())
    .find((part) => part.length > 0);
  if (!line) return null;
  let title = line
    .replace(/^[#>*_\s]+/, "")
    .replace(/[.。!！…]+$/, "")
    .replace(/[*_#]+$/, "")
    .trim();
  title = title.replace(/^(?:title|titre|nom)\s*[:：]\s*/i, "");
  for (const [open, close] of WRAPPING_QUOTES) {
    if (title.length >= 2 && title.startsWith(open) && title.endsWith(close)) {
      title = title.slice(open.length, title.length - close.length).trim();
    }
  }
  title = title.replace(/\s+/g, " ").replace(/[.。!！…]+$/, "").trim();
  if (title.length < 4 || ROLE_OPENING.test(title)) return null;
  // The start of the message, given back as it is: that is the title the session already had.
  const start = opening.trim().toLowerCase();
  if (title.length >= 12 && start.startsWith(title.toLowerCase())) return null;
  if (title.length > TITLE_MAX) {
    // Cut at a word: what follows is lost, and a word that only tied it to the rest goes with it.
    const cut = title.slice(0, TITLE_MAX);
    const lastSpace = cut.lastIndexOf(" ");
    let words = (lastSpace > TITLE_MAX / 2 ? cut.slice(0, lastSpace) : cut).trim().split(" ");
    while (words.length > 2 && DANGLING_WORDS.has(words[words.length - 1]!.toLowerCase())) words = words.slice(0, -1);
    title = words.join(" ");
  }
  return title.length >= 4 ? title : null;
}

/** The request of a naming: the session, the session it comes out of, and its first message. */
export function titleRequest(input: {
  opening: string;
  parentTitle: string | null;
  project: string | null;
  agent: string;
}): string {
  const opening = input.opening.trim();
  const cut = opening.length > OPENING_HEAD_CHARS + OPENING_TAIL_CHARS;
  const leftOut = opening.length - OPENING_HEAD_CHARS - OPENING_TAIL_CHARS;
  const message = cut
    ? `${opening.slice(0, OPENING_HEAD_CHARS)}\n[... ${leftOut} characters left out ...]\n${opening.slice(-OPENING_TAIL_CHARS)}`
    : opening;
  return [
    `Session of: ${input.agent}${input.project ? ` in the project "${input.project}"` : ""}`,
    input.parentTitle ? `Subagent of the session: "${input.parentTitle}"` : null,
    "",
    "First message of the session:",
    message,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
}

/** One request to the model of the assistant, without tools. Null when no model is configured or when the request failed. */
export type TitleAsk = (system: string, user: string, maxTokens: number) => Promise<string | null>;

export interface SessionTitlerOptions {
  /** What a session was given first, read in the base of its agent. Null when nothing is kept of it. */
  readOpening: (session: SessionRecord) => Promise<SessionOpening | null>;
  /** A session was named: the daemon announces it. */
  onTitled: (session: SessionRecord) => void;
  /** How long a request may take before it is given up. */
  askTimeoutMs?: number;
  /** The clock, given whole for the tests. */
  now?: () => number;
}

/** The queue that names the sessions an agent left with the start of their first message as a title. */
export class SessionTitler {
  /** One request to the model of the assistant. The daemon sets it; without it nothing is named. */
  public ask: TitleAsk | null = null;
  /** False while the assistant has no model to write with: nothing is asked, and the sessions wait. */
  public available: (() => boolean) | null = null;
  /** How the queue waits between two titles. A test writes the wait down instead. */
  public pause: (ms: number) => Promise<void> = async (ms) => {
    await Bun.sleep(ms);
  };

  /** The sessions waiting, by id, the newest first. */
  private queue: string[] = [];
  /** Answers that could not be used, by session. */
  private readonly unusable = new Map<string, number>();
  /** Requests that failed, by session: a model that fails is one thing, a session that fails again and again another. */
  private readonly failed = new Map<string, number>();
  /** The sessions nothing more is tried for, while the daemon runs. */
  private readonly leftAlone = new Set<string>();
  private worker: Promise<void> | null = null;
  private pausedAt = 0;
  private wakeTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  constructor(
    private readonly db: ThinnyDatabase,
    private readonly options: SessionTitlerOptions,
  ) {}

  /** When the queue asks the model again: a pause that runs stops it until then. Zero while none runs. */
  public get pausedUntil(): number {
    return this.pausedAt;
  }

  /**
   * Takes up the sessions still waiting for a title and names them while the model answers. A
   * reading calls it each time it ran, and each time the waiting line starts again from the
   * newest: a session that begins while old ones wait is named right after the one in hand.
   */
  public kick(): void {
    if (this.stopped || this.ask === null || this.now() < this.pausedAt) return;
    const order = new Map<string, number>();
    for (const session of this.db.listSessionsToTitle(new Date(this.now() - TITLE_WINDOW_MS).toISOString())) {
      order.set(session.id, Date.parse(session.updatedAt));
      const done = this.leftAlone.has(session.id);
      const askedInVain = (this.unusable.get(session.id) ?? 0) >= MAX_UNUSABLE_ANSWERS || (this.failed.get(session.id) ?? 0) >= MAX_FAILED_ASKS;
      if (done || askedInVain) continue;
      if (!this.queue.includes(session.id)) this.queue.push(session.id);
    }
    // Named since, archived or gone from the window: no longer waited for.
    this.queue = this.queue.filter((id) => order.has(id)).sort((a, b) => (order.get(b) ?? 0) - (order.get(a) ?? 0));
    if (this.queue.length === 0 || this.worker) return;
    this.worker = this.run().finally(() => {
      this.worker = null;
    });
  }

  /** Resolves when the queue has done what it can for now. */
  public async settle(): Promise<void> {
    await this.worker;
  }

  /** Ends the queue for good: a request in flight is left to end on its own. */
  public stop(): void {
    this.stopped = true;
    if (this.wakeTimer) clearTimeout(this.wakeTimer);
    this.wakeTimer = null;
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  private async run(): Promise<void> {
    let failures = 0;
    while (this.queue.length > 0 && !this.stopped) {
      if (this.available?.() === false) return;
      const session = this.db.getSession(this.queue.shift()!);
      // Named since, closed for good, or gone: nothing is asked for it. A subagent is never named
      // by the model: the reading leaves it out of the queue, and the run skips one that slipped in.
      if (!session || session.origin !== "discovered" || session.titleSource !== "placeholder" || isSubagent(session)) continue;
      const opening = await this.options.readOpening(session);
      // Nothing to read a title from: the session keeps the start of its first message.
      if (!opening?.text.trim()) {
        this.leftAlone.add(session.id);
        continue;
      }
      const answer = await this.askWithin(TITLE_PROMPT, titleRequest({
        opening: opening.text,
        parentTitle: opening.parentTitle,
        project: session.projectName === "No project" ? null : session.projectName,
        agent: session.agentType,
      }));
      const title = answer === null ? null : cleanTitle(answer, opening.text);
      if (title !== null) {
        const named = this.db.setSessionTitle(session.id, title, "model");
        if (named) this.options.onTitled(named);
      } else if (answer !== null) {
        // The model answered, and its answer says nothing of the work: one chance fewer.
        const count = (this.unusable.get(session.id) ?? 0) + 1;
        this.unusable.set(session.id, count);
        if (count >= MAX_UNUSABLE_ANSWERS) this.leftAlone.add(session.id);
      }
      if (answer === null) {
        const count = (this.failed.get(session.id) ?? 0) + 1;
        this.failed.set(session.id, count);
        if (count >= MAX_FAILED_ASKS) this.leftAlone.add(session.id);
        failures += 1;
        if (failures >= FAILURES_BEFORE_PAUSE) {
          this.pauseFor(PAUSE_MS);
          return;
        }
      } else {
        failures = 0;
      }
      await this.pause(this.now() - Date.parse(session.updatedAt) < RECENT_MS ? RECENT_GAP_MS : BACKLOG_GAP_MS);
    }
  }

  /** The answer of the model, or null when it fails, or when it says nothing in time. */
  private async askWithin(system: string, user: string): Promise<string | null> {
    const ask = this.ask;
    if (!ask) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), this.options.askTimeoutMs ?? ASK_TIMEOUT_MS);
      timer.unref?.();
    });
    try {
      return await Promise.race([ask(system, user, TITLE_MAX_TOKENS), timeout]);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private pauseFor(ms: number): void {
    this.pausedAt = this.now() + ms;
    if (this.wakeTimer) clearTimeout(this.wakeTimer);
    this.wakeTimer = setTimeout(() => {
      this.wakeTimer = null;
      this.kick();
    }, ms);
    this.wakeTimer.unref?.();
  }
}
