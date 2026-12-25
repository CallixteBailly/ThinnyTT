/**
 * The contract of the events the daemon sends as push messages to the paired phones: the wire
 * shape both sides must agree on, so the phone side reads it instead of restating it. The
 * payload is small and says nothing of the work: the phone shows its own words for it, and taps
 * into the session (or the task) the payload points at.
 */

/**
 * The kind of a push that travels the wire: the three the daemon raises itself (a turn that
 * ended, an approval that waits, a task that failed), and the test the Mac sends from its
 * console to say the line works.
 */
export type PushEventKind = "turn_ended" | "waiting" | "schedule_failed" | "test";

/** The kinds the daemon raises itself, beside the test the Mac sends. */
export type PushSessionEventKind = Exclude<PushEventKind, "test">;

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
export interface PushSessionEventPayload {
  type: PushSessionEventKind;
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

/**
 * The test the Mac sends from its console ("Envoyer un essai"): it says the line works, and it
 * names no session and no task. The worker draws its own fixed line for it.
 */
export interface PushTestPayload {
  type: "test";
  title: string;
  state: PushEventState;
  /** The moment of the send, ISO 8601, on the clock of the daemon. */
  at: string;
}

/** Everything that may travel the wire to a phone: the events the daemon raises, and the test. */
export type PushEventPayload = PushSessionEventPayload | PushTestPayload;
