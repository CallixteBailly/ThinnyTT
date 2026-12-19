import { isSessionVisibleInSlime, type SessionRecord } from "@thinnytt/shared";
import { getSessionActivityMs } from "./projectUtils";

/** How a session stands for its owner: what its colour and its group say. */
export type SessionState = "running" | "waiting" | "error" | "done";

/** The states in the order they are read: what runs, what waits for the owner, what stopped, what is over. */
export const SESSION_STATES: readonly SessionState[] = ["running", "waiting", "error", "done"];

/** Sessions over that the list shows. The rest are counted in one line. */
export const SESSIONS_DONE_SHOWN = 12;

/** The sessions the list draws: the archive keeps its own, apart. */
export function listedSessions<T extends Pick<SessionRecord, "archivedAt" | "status">>(sessions: readonly T[]): T[] {
  return sessions.filter((session) => session.status !== "archived" && session.archivedAt === null);
}

/**
 * The state of a session. A session at rest is over for its owner: it ended its turn, was
 * cancelled, or never began, and nothing waits in it.
 */
export function sessionState(session: Pick<SessionRecord, "status">): SessionState {
  switch (session.status) {
    case "running":
      return "running";
    case "waiting_approval":
      return "waiting";
    case "error":
      return "error";
    default:
      return "done";
  }
}

/** The sessions of a project by state, in the order of the states; the latest first in each. */
export function sessionsByState<T extends SessionRecord>(sessions: readonly T[]): Record<SessionState, T[]> {
  const byState: Record<SessionState, T[]> = { running: [], waiting: [], error: [], done: [] };
  for (const session of listedSessions(sessions)) byState[sessionState(session)].push(session);
  for (const state of SESSION_STATES) {
    byState[state].sort((a, b) => getSessionActivityMs(b) - getSessionActivityMs(a) || a.id.localeCompare(b.id));
  }
  return byState;
}

/** Sessions at rest that the board lists in En revue. The rest are counted in one line. */
export const BOARD_RESTING_SHOWN = 6;

/** The sessions the board draws, by the column they stand in. */
export interface BoardSessions<T> {
  /** What runs, waits for the owner or stopped: En cours. */
  doing: T[];
  /** What ended and stayed open: En revue, since its owner has not closed it. */
  review: T[];
}

const RANK: Record<SessionState, number> = { running: 0, waiting: 1, error: 2, done: 3 };
const byUrgency = <T extends SessionRecord>(a: T, b: T): number =>
  RANK[sessionState(a)] - RANK[sessionState(b)] || getSessionActivityMs(b) - getSessionActivityMs(a) || a.id.localeCompare(b.id);

/**
 * True for a session at rest that began: its last change of state came after it was opened. A
 * session opened and never used keeps the instant of its opening for both, since the daemon writes
 * the one at the creation of the other.
 */
export function sessionBegan(session: Pick<SessionRecord, "statusSince" | "createdAt">): boolean {
  if (session.statusSince == null) return false;
  return Date.parse(session.statusSince) > Date.parse(session.createdAt);
}

/**
 * The sessions a board draws beside its cards of actions. A session at work, waiting or to resume
 * stands in En cours; a session at rest stands in En revue once it began (a session opened and
 * never used is nothing to read). A closed or archived session is off the board, and so is one an
 * action carries: the card of that action says its state.
 */
export function sessionsOnBoard<T extends SessionRecord>(sessions: readonly T[], carried: ReadonlySet<string>): BoardSessions<T> {
  const doing: T[] = [];
  const review: T[] = [];
  for (const session of sessions) {
    if (!isSessionVisibleInSlime(session) || carried.has(session.id)) continue;
    if (sessionState(session) === "done") {
      if (sessionBegan(session)) review.push(session);
    } else {
      doing.push(session);
    }
  }
  doing.sort(byUrgency);
  review.sort((a, b) => getSessionActivityMs(b) - getSessionActivityMs(a) || a.id.localeCompare(b.id));
  return { doing, review };
}
