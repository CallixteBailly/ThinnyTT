import { isSubagent } from "@thinnytt/shared";
import type { UiSession } from "./api";

/** The sessions the lists show: a subagent only when asked for. */
export function sessionsForLists(sessions: readonly UiSession[], show: boolean): UiSession[] {
  if (show) return [...sessions];
  return sessions.filter((session) => !isSubagent(session));
}
