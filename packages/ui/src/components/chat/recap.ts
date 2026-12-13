import { RECAP_BULLET, sanitizeReportHtml, splitTaskOutput } from "@thinnytt/shared";
import type { SessionMessage } from "@thinnytt/shared";
import { turnText, type AgentTurn, type TranscriptTurn } from "./transcript";

/** The recap of the last finished turn of a session, when its agent wrote one. */
export interface SessionRecap {
  /** The lines of the recap, as the agent wrote them. */
  recap: string;
  /** The order that led to it, as typed or planned. */
  orderText: string;
}

/** A finished turn of a session that carries a report page or a recap. */
export interface ReportRun {
  /** Index of its agent turn in the transcript. */
  turnIndex: number;
  /** Id of its agent turn. */
  turnId: string;
  /** Time of the first message of the turn. */
  startedAt: string;
  /** Time of the last message of the turn: when it ended. */
  endedAt: string;
  /** The order that led to it, as typed or planned. Empty without one. */
  orderText: string;
  /** The lines of the recap, as the agent wrote them. Empty when the turn wrote none. */
  recap: string;
  /** The report page, rebuilt from the allowlist. Empty when the turn wrote none. */
  reportHtml: string;
  /** The text of the turn without its two blocks. */
  answer: string;
  /** The tool calls of the turn, for the duration band. */
  calls: SessionMessage[];
}

/** What an agent turn wrote for its report, once its two blocks are read apart. */
interface TurnWriting {
  /** The lines of the recap, as the agent wrote them. Empty when the turn wrote none. */
  recap: string;
  /** The report page, rebuilt from the allowlist. Empty when the turn wrote none. */
  reportHtml: string;
  /** The text of the turn without its two blocks. */
  answer: string;
  /** The tool calls of the turn, for the duration band. */
  calls: SessionMessage[];
}

/**
 * What each turn wrote, kept by the signature of its text. The transcript is rebuilt at every
 * piece of stream while a turn runs, and the turns before it never change: without this, their
 * pages would be parsed and rebuilt anew at each piece.
 */
const writings = new Map<string, TurnWriting | null>();
const WRITINGS_MAX = 400;

/** A turn told from another of the same name by its text: its length, and samples of each part. */
function textSignature(turn: AgentTurn): string {
  let count = 0;
  let length = 0;
  let samples = "";
  for (const part of turn.parts) {
    if (part.type !== "text") continue;
    count += 1;
    length += part.text.length;
    const step = Math.max(1, Math.floor(part.text.length / 16));
    for (let index = 0; index < part.text.length; index += step) samples += part.text.charCodeAt(index).toString(16) + ",";
  }
  return `${turn.id}|${count}|${length}|${samples}`;
}

/** What a turn wrote for its report, or null when it wrote neither block. */
function writingOf(turn: AgentTurn): TurnWriting | null {
  const signature = textSignature(turn);
  const kept = writings.get(signature);
  if (kept !== undefined) return kept;
  const { report, recap, details } = splitTaskOutput(turnText(turn));
  const writing: TurnWriting | null =
    report === null && recap === null
      ? null
      : {
          recap: recap ?? "",
          reportHtml: report === null ? "" : sanitizeReportHtml(report),
          answer: details,
          calls: turn.parts.flatMap((part) => (part.type === "tools" ? part.calls : [])),
        };
  // The map is let go whole once full: the turns of a session are few, and the oldest are done with.
  if (writings.size >= WRITINGS_MAX) writings.clear();
  writings.set(signature, writing);
  return writing;
}

/**
 * The finished turns of a session that carry a report page or a recap, in the order of the
 * transcript: one entry per run of a task that reuses its session. `active` is true while the
 * session runs or sits on an error: its last turn then counts for nothing.
 */
export function reportRuns(turns: TranscriptTurn[], active: boolean): ReportRun[] {
  // From this index on nothing counts: the last agent turn while the session is active.
  let firstSkipped = turns.length;
  if (active) {
    for (let index = turns.length - 1; index >= 0; index -= 1) {
      if (turns[index]?.type === "agent") {
        firstSkipped = index;
        break;
      }
    }
  }
  const runs: ReportRun[] = [];
  let orderText = "";
  turns.forEach((turn, index) => {
    if (turn.type === "user") {
      orderText = turn.text;
      return;
    }
    if (turn.type !== "agent" || index >= firstSkipped) return;
    const writing = writingOf(turn);
    if (!writing) return;
    runs.push({
      turnIndex: index,
      turnId: turn.id,
      startedAt: turn.createdAt,
      endedAt: turn.endedAt,
      orderText,
      ...writing,
    });
  });
  return runs;
}

/** The run of the last turn of the transcript, when that turn carried something. */
function lastTurnRun(turns: TranscriptTurn[], active: boolean): ReportRun | null {
  const runs = reportRuns(turns, active);
  const last = runs[runs.length - 1];
  return last && last.turnIndex === turns.length - 1 ? last : null;
}

/**
 * Reads the recap of the last turn. `active` is true while the session runs (its turn is not
 * finished) or sits on an error (it opens on its error, as today): no recap then.
 */
export function recapOfTranscript(turns: TranscriptTurn[], active: boolean): SessionRecap | null {
  const run = lastTurnRun(turns, active);
  return run && run.recap !== "" ? { recap: run.recap, orderText: run.orderText } : null;
}

/**
 * The report page of the last finished turn of a session, rebuilt from the allowlist of a report.
 * Empty while the session runs, when its last turn wrote none, or when nothing of it survived.
 */
export function reportOfTranscript(turns: TranscriptTurn[], active: boolean): string {
  return lastTurnRun(turns, active)?.reportHtml ?? "";
}

/** The last order the person sent, as typed or planned. Empty without one. */
export function lastOrderText(turns: TranscriptTurn[]): string {
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index];
    if (turn && turn.type === "user") return turn.text;
  }
  return "";
}

/**
 * The run a launch of a task asks for, found by the time it was launched: the run that answers
 * the first order sent at or after that time, and nothing later. Minus one when the transcript
 * holds no such run (the run wrote no page, or its messages are gone): the last run shows instead.
 */
export function reportRunIndex(
  turns: TranscriptTurn[],
  runs: ReportRun[],
  launchedAt: string | null | undefined
): number {
  if (!launchedAt) return -1;
  const launched = Date.parse(launchedAt);
  if (Number.isNaN(launched)) return -1;
  for (let index = 0; index < turns.length; index += 1) {
    const turn = turns[index];
    if (turn.type !== "user") continue;
    const sent = Date.parse(turn.createdAt);
    if (Number.isNaN(sent) || sent < launched) continue;
    // Only the turns up to the next order belong to that launch.
    let nextOrder = turns.length;
    for (let after = index + 1; after < turns.length; after += 1) {
      if (turns[after]?.type === "user") {
        nextOrder = after;
        break;
      }
    }
    return runs.findIndex((run) => run.turnIndex > index && run.turnIndex < nextOrder);
  }
  return -1;
}

/** The lines of a recap as they read: trimmed, without their bullets, no empty line. */
export function recapLines(recap: string): string[] {
  return recap
    .split("\n")
    .map((line) => line.replace(RECAP_BULLET, "").trim())
    .filter((line) => line.length > 0);
}
