/**
 * The contract of the events the daemon sends as push messages to the paired phones: the wire
 * shape both sides must agree on, so the phone side reads it instead of restating it. The
 * payload is small and says nothing of the work: the phone shows its own words for it, and taps
 * into the session (or the task) the payload points at.
 */

/** The kind of a push the daemon raises itself: a turn that ended, an approval that waits, a task that failed. */
export type PushEventKind = "turn_ended" | "waiting" | "schedule_failed";

/** How the work the push is about stood when it was raised: it ended well, or it did not. */
export type PushEventState = "completed" | "error";

/** Characters of a title a push payload may carry. */
export const PUSH_TITLE_MAX = 80;

/** The title of a session or of a task, cut at the length a push payload may carry. */
export function clipPushTitle(title: string, max: number = PUSH_TITLE_MAX): string {
  return Array.from(title).slice(0, max).join("");
}

/**
 * What a push the daemon raises itself carries: small, and silent about the work. It holds no
 * message, no summary, no path, no project, no name of an agent. `sessionId` names the mother of
 * a subagent, never the subagent.
 *
 * A phone reads `type` first and renders from it, never from `state` alone: `waiting` arrives
 * with the state "error", since the payload knows only "the work completed" and "it did not".
 */
export interface PushEventPayload {
  type: PushEventKind;
  /** The session the event is about, when it is about a session. */
  sessionId?: string;
  /** The scheduled task the event is about, when it is about a task. */
  scheduleId?: string;
  /** The title of the session or of the task, cut at `PUSH_TITLE_MAX`. */
  title: string;
  state: PushEventState;
  /** The moment of the event, ISO 8601, on the clock of the daemon. */
  at: string;
}
