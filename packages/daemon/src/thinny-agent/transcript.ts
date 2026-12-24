/**
 * The memory of a session of the thinny agent: one append-only file of JSON
 * lines by session, never rewritten, read back in order. On a compaction the
 * messages before it give way to one summary; the answers of tools come back
 * pruned so an old session never weighs more than a fresh one.
 */
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { LlmChatMessage } from "../llm-client";
import { pruneToolOutputs } from "./context";

/** The version of the shape of the lines of the file. */
const FILE_VERSION = 1;

/** A session id is a UUID: anything else is refused before the disk is touched. */
const SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The tags the summary of the earlier work is wrapped in on the replay. */
const SUMMARY_OPEN = "<summary_of_earlier_work>";
const SUMMARY_CLOSE = "</summary_of_earlier_work>";

/** One line of the file of a session. */
type TranscriptLine =
  | { v: number; kind: "message"; at: string; message: unknown }
  | { v: number; kind: "compaction"; at: string; upTo: unknown; summary: unknown; note: unknown };

/** The memory of one session of the agent. */
export interface AgentTranscript {
  readonly sessionId: string;
  /** The file the session is kept in, `<sessionsDir>/<sessionId>.jsonl`. */
  readonly file: string;
  /** The messages of the session, compactions applied and tool outputs pruned. */
  messages(): LlmChatMessage[];
  /** Writes one message at the end of the file. */
  append(message: LlmChatMessage): void;
  /** Writes one compaction: the messages before `upTo` give way to `summary`. */
  compact(upTo: number, summary: string, note: string): void;
  /** The text of the first message of the user, null before one exists. */
  firstUserText(): string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** True for a value the shape of a chat message: a role and a text. */
function isChatMessage(value: unknown): value is LlmChatMessage {
  return isRecord(value) && typeof value.role === "string" && typeof value.content === "string";
}

/** The lines of the file in order, ignoring a line a torn write left half of. */
function readLines(file: string): TranscriptLine[] {
  if (!existsSync(file)) return [];
  const lines: TranscriptLine[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (isRecord(parsed) && (parsed.kind === "message" || parsed.kind === "compaction")) {
        lines.push(parsed as TranscriptLine);
      }
    } catch {
      // A torn write: the line is skipped, the others are read.
    }
  }
  return lines;
}

/** The session kept in one file of JSON lines. */
class FileTranscript implements AgentTranscript {
  readonly sessionId: string;
  readonly file: string;

  constructor(sessionsDir: string, sessionId: string) {
    this.sessionId = sessionId;
    this.file = join(sessionsDir, `${sessionId}.jsonl`);
    mkdirSync(sessionsDir, { recursive: true, mode: 0o700 });
    if (!existsSync(this.file)) {
      // Create the file itself with the mode of a secret before the first write.
      closeSync(openSync(this.file, "a", 0o600));
    }
  }

  messages(): LlmChatMessage[] {
    const replayed: LlmChatMessage[] = [];
    for (const line of readLines(this.file)) {
      if (line.kind === "message" && isChatMessage(line.message)) {
        replayed.push(line.message);
      } else if (line.kind === "compaction" && typeof line.upTo === "number" && typeof line.summary === "string") {
        const summary: LlmChatMessage = {
          role: "user",
          content: `${SUMMARY_OPEN}\n${line.summary}\n${SUMMARY_CLOSE}`,
        };
        replayed.splice(0, replayed.length, summary, ...replayed.slice(line.upTo));
      }
    }
    return pruneToolOutputs(replayed);
  }

  append(message: LlmChatMessage): void {
    const line: TranscriptLine = {
      v: FILE_VERSION,
      kind: "message",
      at: new Date().toISOString(),
      message,
    };
    appendFileSync(this.file, JSON.stringify(line) + "\n");
  }

  compact(upTo: number, summary: string, note: string): void {
    const line: TranscriptLine = {
      v: FILE_VERSION,
      kind: "compaction",
      at: new Date().toISOString(),
      upTo,
      summary,
      note,
    };
    appendFileSync(this.file, JSON.stringify(line) + "\n");
  }

  firstUserText(): string | null {
    for (const message of this.messages()) {
      if (message.role === "user") return message.content;
    }
    return null;
  }
}

/**
 * Opens the transcript of one session under `sessionsDir`, making the folder
 * and the file when they do not exist yet. The id must be a UUID, so a session
 * can never be written outside the folder.
 */
export function openTranscript(sessionsDir: string, sessionId: string): AgentTranscript {
  if (!SESSION_ID_PATTERN.test(sessionId)) {
    throw new Error(`Not a session id: ${sessionId}`);
  }
  return new FileTranscript(sessionsDir, sessionId);
}
