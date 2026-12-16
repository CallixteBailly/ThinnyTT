/**
 * The memory of the projects. After each order the daemon ran in a session of a project, the
 * model of the assistant reads the turn and keeps in the memory of that project what stays true:
 * decisions, ways of doing, and the lessons of a turn that failed. The readings run one after the
 * other, in the background: none holds a turn, and one that fails writes nothing. Past a few
 * waiting, a turn is left unread. The base keeps the facts; this only reads and queues.
 */
import { MEMORY_NOTES_MAX_FACTS, isSafeFact, parseFactUpdate } from "./assistant-memory";
import type { ThinnyDatabase } from "./db";
import {
  PROJECT_FACT_MAX_TOKENS,
  PROJECT_FACT_PROMPT,
  projectExtractionRequest,
  shouldReadTurn,
  turnExchange,
} from "./project-scope";

/** One request to the model of the assistant for a job of the daemon that is not a reply. Null when it failed. */
export type ProjectModelAsk = (system: string, user: string, maxTokens: number) => Promise<string | null>;

/** Readings waiting at once, at most: beyond it a turn is left unread. */
export const PROJECT_MEMORY_MAX_PENDING = 3;

/** A turn that just ended, as the orchestrator hands it over. */
export interface EndedTurn {
  projectId: string;
  order: string;
  /** False when the turn ended in error or was cut: it is then read whatever its order. */
  ok: boolean;
  /** The error of a failed turn, or the last words of the agent. */
  outcome: string;
  /** The line of work of the agent at work, when a specialist took the order. */
  agent?: string | null;
  /** The message of the order in the transcript. */
  messageId?: string | null;
}

/** What a reading kept, as the base answers it. */
export interface ReadingOutcome {
  added: number;
  touched: number;
  forgotten: number;
}

const NOTHING_READ: ReadingOutcome = { added: 0, touched: 0, forgotten: 0 };

export interface ProjectMemoryOptions {
  now?: () => number;
  maxPending?: number;
}

export class ProjectMemory {
  /**
   * Asks the model of the assistant. The daemon sets it; without it no turn is read, and the notes
   * written by hand stand alone.
   */
  public ask: ProjectModelAsk | null = null;
  private readonly db: ThinnyDatabase;
  private readonly now: () => number;
  private readonly maxPending: number;
  private chain: Promise<unknown> = Promise.resolve();
  private pending = 0;
  private stopped = false;

  constructor(db: ThinnyDatabase, options: ProjectMemoryOptions = {}) {
    this.db = db;
    this.now = options.now ?? (() => Date.now());
    this.maxPending = options.maxPending ?? PROJECT_MEMORY_MAX_PENDING;
  }

  /** Whether a turn that just ended will be read: the setting is on, a model is there, and the turn can teach something. */
  public reads(turn: Pick<EndedTurn, "order" | "ok">): boolean {
    if (this.stopped || this.ask === null) return false;
    if (!this.db.getSettings().projectMemory) return false;
    return shouldReadTurn(turn.order, turn.ok);
  }

  /**
   * Queues the reading of a turn that just ended. False when it is left unread: the owner switched
   * the memory of the projects off, no model is there, the order says nothing, or too many readings
   * already wait.
   */
  public readTurn(turn: EndedTurn): boolean {
    if (!this.reads(turn)) return false;
    if (this.pending >= this.maxPending) return false;
    this.pending += 1;
    this.chain = this.chain
      .then(() => (this.stopped ? undefined : this.learn(turn)))
      .catch(() => undefined)
      .then(() => {
        this.pending -= 1;
      });
    return true;
  }

  /** Reads one turn now and keeps what the model answered. A failure writes nothing. */
  public async learn(turn: EndedTurn): Promise<ReadingOutcome> {
    const ask = this.ask;
    if (!ask) return NOTHING_READ;
    // The model is told which project it reads: a turn that is not about its work leaves nothing.
    const exchange = projectExtractionRequest(
      turnExchange({ ...turn, project: this.db.getProject(turn.projectId)?.name ?? null }),
      this.db.listAssistantFacts(MEMORY_NOTES_MAX_FACTS, { projectId: turn.projectId }).map((fact) => fact.text),
    );
    const text = await ask(PROJECT_FACT_PROMPT, exchange, PROJECT_FACT_MAX_TOKENS);
    if (text === null) return NOTHING_READ;
    // A note about a project may speak of its scheduled tasks: only a key, a password or an order
    // in disguise is refused there.
    const update = parseFactUpdate(text, isSafeFact);
    if (update.add.length === 0 && update.seen.length === 0 && update.forget.length === 0) return NOTHING_READ;
    return this.db.applyFactUpdate(
      update,
      new Date(this.now()),
      { messageId: turn.messageId ?? null, excerpt: turn.order },
      turn.projectId,
    );
  }

  /** Awaits the readings queued so far. */
  public async idle(): Promise<void> {
    await this.chain;
  }

  /** Reads no turn anymore: the daemon stops. */
  public stop(): void {
    this.stopped = true;
  }
}
