import type { SessionRecord } from "@thinnytt/shared";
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
