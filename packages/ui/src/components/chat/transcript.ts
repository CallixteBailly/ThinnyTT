import type { SessionMessage } from "@thinnytt/shared";
import type { Translate, UiLang } from "../../i18n";

/**
 * Transcript view model: the stored messages of a session grouped the way a chat thread shows
 * them. One user message is a turn; everything the agent produced until the next user message
 * (reasoning, tool calls, answer text, failure) is one agent turn whose parts keep the order
 * the agent produced them in. Pure functions, so they stay easy to test.
 */

export type TranscriptPart =
  | { type: "reasoning"; id: string; text: string; durationMs: number | null; live?: boolean }
  | { type: "tools"; id: string; calls: SessionMessage[] }
  | { type: "text"; id: string; text: string; streaming?: boolean }
  | { type: "error"; id: string; text: string }
  | { type: "note"; id: string; text: string };

export interface AgentTurn {
  type: "agent";
  id: string;
  createdAt: string;
  /** Time of the last message of the turn: when it ended, for the reports of its runs. */
  endedAt: string;
  parts: TranscriptPart[];
}

export type TranscriptTurn =
  | { type: "user"; id: string; text: string; createdAt: string }
  | AgentTurn
  | { type: "note"; id: string; text: string; createdAt: string };

export interface LiveBuffers {
  /** Reasoning streamed for the running turn and not yet stored as a message. */
  thinking?: string;
  /** Answer text streamed for the running turn and not yet stored as a message. */
  text?: string;
  /** True while the turn runs: the turn then exists even before its first content. */
  running?: boolean;
}

/**
 * Errors used to be stored as plain system notes starting with a fixed prefix and a colon. A
 * message that merely begins with one of these words ("Turn timed out after 10 min ...") is a
 * sentence of the daemon: it stays whole.
 */
const LEGACY_ERROR_PREFIX = /^(?:unexpected error|error|turn timed out):\s*/i;

export function isToolMessage(message: SessionMessage): boolean {
  return (
    message.kind === "tool_call" ||
    message.kind === "tool_result" ||
    message.role === "tool" ||
    Boolean(message.toolName)
  );
}

/** Error text of a message, with the legacy prefix removed. */
export function errorText(content: string): string {
  const text = content.trim();
  return LEGACY_ERROR_PREFIX.test(text) ? text.replace(LEGACY_ERROR_PREFIX, "") || text : text;
}

function liveText(buffer: string | undefined): string {
  return (buffer ?? "").replace(/\s+$/, "");
}

export function buildTranscript(messages: SessionMessage[], live: LiveBuffers = {}): TranscriptTurn[] {
  const turns: TranscriptTurn[] = [];
  // Held in an object: the current turn is opened and closed from inside the loop's closures.
  const state: { agent: AgentTurn | null } = { agent: null };

  const openAgent = (createdAt: string): AgentTurn => {
    if (!state.agent) {
      state.agent = { type: "agent", id: `turn-${turns.length}-${createdAt}`, createdAt, endedAt: createdAt, parts: [] };
      turns.push(state.agent);
    }
    // The turn ends with its last message. What the running turn streams carries no date of its own:
    // opening the stream must not erase when the stored messages were last written.
    if (isDated(createdAt)) state.agent.endedAt = createdAt;
    return state.agent;
  };
  const closeAgent = () => {
    state.agent = null;
  };

  for (const message of messages) {
    if (message.role === "user") {
      closeAgent();
      turns.push({ type: "user", id: message.id, text: message.content, createdAt: message.createdAt });
      continue;
    }

    // A failed turn is stored as an error block whatever its role (system rows carry it too).
    if (message.kind === "error") {
      openAgent(message.createdAt).parts.push({ type: "error", id: message.id, text: errorText(message.content) });
      continue;
    }

    if (message.role === "system") {
      const text = message.content.trim();
      if (LEGACY_ERROR_PREFIX.test(text)) {
        openAgent(message.createdAt).parts.push({ type: "error", id: message.id, text: errorText(text) });
      } else if (state.agent) {
        // A note inside a turn keeps its place in the sequence.
        state.agent.parts.push({ type: "note", id: message.id, text: message.content });
      } else {
        turns.push({ type: "note", id: message.id, text: message.content, createdAt: message.createdAt });
      }
      continue;
    }

    if (message.kind === "thinking") {
      openAgent(message.createdAt).parts.push({
        type: "reasoning",
        id: message.id,
        text: message.content,
        durationMs: typeof message.durationMs === "number" ? message.durationMs : null,
      });
      continue;
    }

    if (isToolMessage(message)) {
      const turn = openAgent(message.createdAt);
      const last = turn.parts[turn.parts.length - 1];
      // Consecutive calls share one group; anything the agent wrote between them splits it.
      if (last && last.type === "tools") last.calls.push(message);
      else turn.parts.push({ type: "tools", id: `tools-${message.id}`, calls: [message] });
      continue;
    }

    if (!message.content.trim()) continue;
    openAgent(message.createdAt).parts.push({ type: "text", id: message.id, text: message.content });
  }

  // What the running turn is streaming right now follows the stored messages. The turn opens as
  // soon as the agent runs, even before its first content, so the thread can say it is working.
  const thinking = liveText(live.thinking);
  const text = liveText(live.text);
  if (thinking || text || live.running) {
    const turn = openAgent(new Date(0).toISOString());
    if (thinking) {
      turn.parts.push({ type: "reasoning", id: "live-reasoning", text: thinking, durationMs: null, live: true });
    }
    if (text) turn.parts.push({ type: "text", id: "live-text", text, streaming: true });
  }

  return turns;
}

/** Whether a time of the transcript is a real one: the turn a running session opens before its first content carries an empty date. */
function isDated(iso: string): boolean {
  const ms = Date.parse(iso);
  return !Number.isNaN(ms) && ms > 0;
}

/**
 * When something was last written at a turn: the time of its last entry or, for a turn that has
 * written nothing yet, that of the nearest entry before it. Null when nothing is dated.
 */
export function lastHeardAt(turns: readonly TranscriptTurn[], index: number): string | null {
  for (let i = index; i >= 0; i -= 1) {
    const turn = turns[i];
    if (!turn) continue;
    const at = turn.type === "agent" ? turn.endedAt : turn.createdAt;
    if (isDated(at)) return at;
  }
  return null;
}

/** Answer text of an agent turn, as the reader would copy it. */
export function turnText(turn: AgentTurn): string {
  return turn.parts
    .filter((part) => part.type === "text")
    .map((part) => (part as { text: string }).text.trim())
    .filter(Boolean)
    .join("\n\n");
}

/** "21:04" for a timestamp, or an empty string when it cannot be read. */
export function formatClock(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}

/** The day of a time, short: "2 déc. 2026", in the language of the interface. */
export function formatDay(iso: string | null | undefined, lang: UiLang): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(lang === "fr" ? "fr-FR" : "en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** Whether a time falls on the same day as another, by the clock of the machine. */
export function isSameDay(iso: string | null | undefined, other: Date): boolean {
  if (!iso) return true;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return true;
  return date.getFullYear() === other.getFullYear() && date.getMonth() === other.getMonth() && date.getDate() === other.getDate();
}

/** A measured duration the way a chat thread shows it: "4 s", "1,2 s", "2 min 05", "1 h 03". */
export function formatDuration(ms: number, lang: UiLang, t: Translate): string {
  if (!(ms > 0) || ms < 1000) return t("durationUnderSecond");
  const seconds = ms / 1000;
  const decimal = lang === "fr" ? "," : ".";
  if (seconds < 10) {
    const tenths = (Math.floor(seconds * 10) / 10).toFixed(1).replace(".", decimal);
    return t("durationTenth", { n: tenths });
  }
  if (seconds < 60) return t("durationSeconds", { n: Math.floor(seconds) });
  const total = Math.floor(seconds);
  if (total < 3600) {
    return t("durationMinutes", { m: Math.floor(total / 60), s: String(total % 60).padStart(2, "0") });
  }
  return t("durationHours", {
    h: Math.floor(total / 3600),
    m: String(Math.floor((total % 3600) / 60)).padStart(2, "0"),
  });
}
