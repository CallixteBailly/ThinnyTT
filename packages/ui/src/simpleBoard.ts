import type { UiSession } from "./api";
import { getSessionActivityMs } from "./projectUtils";
import type { Translate, UiLang } from "./i18n";

/** The three states that give a session a row of its own in the Simple list. */
export type BandState = "waiting" | "failed" | "running";

export interface Band {
  session: UiSession;
  state: BandState;
}

const STATE_RANK: Record<BandState, number> = { waiting: 0, failed: 1, running: 2 };

export function bandStateOf(session: UiSession): BandState | null {
  if (session.status === "waiting_approval") return "waiting";
  if (session.status === "error") return "failed";
  if (session.status === "running") return "running";
  return null;
}

/** When the state of a session began: the date the daemon keeps, else its last activity. */
export function stateStartMs(session: UiSession): number {
  const iso = session.statusSince || session.lastActivityAt || session.updatedAt || session.createdAt;
  const ms = Date.parse(iso ?? "");
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Whether the page of the session has to read its transcript again while it is open: the session
 * works in its own agent (ZCode, Claude Code), which sends nothing to ThinnyTT, so what it writes
 * is only in the log of that agent.
 */
export function worksOutside(session: UiSession): boolean {
  return session.origin === "discovered" && session.status === "running";
}

/** How long a session has been in its state, in one short figure; a dash when no date lets it be counted. */
export function elapsedText(session: UiSession, now: number, lang: UiLang, t: Translate): string {
  const start = stateStartMs(session);
  return start > 0 ? formatElapsed(now - start, lang, t) : "-";
}

/** The rows of the Simple list: what waits for the reader, then the failures, then what runs; the most recent first. */
export function orderBands(sessions: UiSession[]): Band[] {
  return sessions
    .map((session) => ({ session, state: bandStateOf(session) }))
    .filter((band): band is Band => band.state !== null)
    .sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state] || stateStartMs(b.session) - stateStartMs(a.session));
}

/** The other open sessions, finished or idle, listed under one quiet line, the latest first. */
export function foldedSessions(sessions: UiSession[]): UiSession[] {
  return sessions
    .filter((session) => bandStateOf(session) === null)
    .sort((a, b) => getSessionActivityMs(b) - getSessionActivityMs(a));
}

/** How long a state has lasted, in one short figure: "20 s", "4 min", "3 h", "2 j". */
export function formatElapsed(ms: number, _lang: UiLang, t: Translate): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return t("elapsedSeconds", { n: seconds });
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return t("elapsedMinutes", { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("elapsedHours", { n: hours });
  return t("elapsedDays", { n: Math.floor(hours / 24) });
}
