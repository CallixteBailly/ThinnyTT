/**
 * Why a turn of an agent ended before its work was done, and what the daemon does about it. The
 * causes are read from the words of the error, as the agents, their models and ThinnyTT itself
 * write them; a turn is run again by the daemon once, when its cause can pass: the Mac wakes,
 * the network comes back, the limit of the plan resets. A turn that failed for another reason,
 * a scheduled task and a mission keep waiting for the owner, as before. Pure functions.
 */

import type { SessionDiagnosis, SessionFailureKind, SessionRetry } from "@thinnytt/shared";

export type FailureKind = SessionFailureKind | "other";

export interface FailureReading {
  kind: FailureKind;
  /** When the limit of the plan comes back, for a quota; null otherwise. Milliseconds since the epoch. */
  resetAt: number | null;
}

/** How long the daemon waits before it runs a turn again that can be run again at once. */
export const RECOVERY_SOON_MS = 30_000;
/** A limit that has just come back is left a minute, the time for the provider to count again. */
export const RECOVERY_RESET_GRACE_MS = 60_000;
/** A limit that comes back later than this is not waited for: the order is left to the owner. */
export const RECOVERY_RESET_MAX_MS = 8 * 3_600_000;
/** The clock of the provider that announces when its limit resets. */
const PROVIDER_CLOCK_OFFSET_HOURS = 8;

const QUOTA_WORDS = /\b1308\b|usage limit|rate.?limit|\b429\b/i;
const RESET_AT = /reset at (\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/i;
const NETWORK_WORDS =
  /ENOTFOUND|ECONNREFUSED|ECONNRESET|ECONNABORTED|EPIPE|ETIMEDOUT|EAI_AGAIN|ConnectionRefused|Connection error|Unable to connect|Cannot connect|Connect Timeout|getaddrinfo|network_error|Network connection failed|network error|No address associated/i;
const MODEL_WORDS =
  /stream stalled|no event received|request timed out|Model request failed|stream_idle_timeout|context.?length|context_exceeded|prompt is too long/i;
const PROTOCOL_WORDS = /Protocol client connection closed|ACP client|connection closed/i;
const SLEEP_WORDS = /the Mac went to sleep|machine slept/i;
const SILENT_WORDS = /wrote nothing for \d+ min/i;
const RESTART_WORDS = /ThinnyTT (was )?restarted/i;

/** When the provider says its limit resets, on the clock of this Mac; null when it said nothing usable. */
export function parseQuotaReset(error: string): number | null {
  const match = error.match(RESET_AT);
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  const at = Date.UTC(
    year ?? NaN,
    (month ?? NaN) - 1,
    day ?? NaN,
    (hour ?? NaN) - PROVIDER_CLOCK_OFFSET_HOURS,
    minute ?? NaN,
    second ?? NaN,
  );
  return Number.isFinite(at) ? at : null;
}

/**
 * The cause of a turn that ended before its work was done. What the daemon saw itself comes
 * first: a silent turn the Mac slept through was cut by the sleep, not by the agent.
 */
export function classifyFailure(input: { error: string; silent: boolean; sleptDuringTurn: boolean }): FailureReading {
  if (input.silent) {
    return { kind: input.sleptDuringTurn ? "sleep" : "silent", resetAt: null };
  }
  const error = input.error.trim();
  if (SLEEP_WORDS.test(error)) return { kind: "sleep", resetAt: null };
  if (QUOTA_WORDS.test(error)) return { kind: "quota", resetAt: parseQuotaReset(error) };
  if (NETWORK_WORDS.test(error)) return { kind: "network", resetAt: null };
  if (PROTOCOL_WORDS.test(error)) return { kind: "protocol", resetAt: null };
  if (MODEL_WORDS.test(error)) return { kind: "model", resetAt: null };
  if (SILENT_WORDS.test(error)) return { kind: input.sleptDuringTurn ? "sleep" : "silent", resetAt: null };
  if (RESTART_WORDS.test(error)) return { kind: "restart", resetAt: null };
  if (input.sleptDuringTurn) return { kind: "sleep", resetAt: null };
  return { kind: "other", resetAt: null };
}

/** The cause in a few words, as the transcript of the session says it. */
export const FAILURE_TEXT: Record<FailureKind, string> = {
  sleep: "the Mac went to sleep during the turn",
  network: "the network failed",
  quota: "the usage limit of the plan was reached",
  model: "the model stopped answering",
  protocol: "the agent closed its connection",
  silent: "the agent wrote nothing for a long while",
  restart: "ThinnyTT was restarted",
  other: "the turn failed",
};

/**
 * The cause of a failure read from the words a session was left with, when the daemon was not
 * there to see its turn: a session run in the app of its agent, or one that failed before the
 * daemon kept causes. Such a session is left to its owner. Null when the words say nothing the
 * daemon understands.
 */
export function readFailure(summary: string): SessionDiagnosis | null {
  const { kind, resetAt } = classifyFailure({ error: summary, silent: false, sleptDuringTurn: false });
  return kind === "other" ? null : { kind, resetAt, retry: null };
}

/** When the daemon runs a turn again: soon, at the first wake that lasts, or when the limit resets. */
export type RecoveryWhen = SessionRetry;

export interface RecoveryPlan {
  when: RecoveryWhen;
  /** The earliest instant of the retry, when there is one; null when a wake alone decides. */
  at: number | null;
  kind: FailureKind;
}

/** What is said in the transcript when the retry is promised, by when it will come. */
export const RECOVERY_PROMISE: Record<RecoveryWhen, string> = {
  soon: "ThinnyTT will run the order again by itself in a moment.",
  awake: "ThinnyTT will run the order again by itself once the Mac is awake for good.",
  reset: "ThinnyTT will run the order again by itself when the limit of the plan comes back.",
};

/**
 * Whether the daemon runs the turn again, and when. Never for a turn that failed for a reason it
 * cannot read, nor twice for one order, nor for a scheduled task (its next run will come) or a
 * mission (it retries its steps itself).
 */
export function recoveryPlan(input: {
  reading: FailureReading;
  /** The turn ran in the session of a scheduled task. */
  scheduled: boolean;
  /** The turn was a step of a mission. */
  mission: boolean;
  /** The daemon already ran the order of this session again. */
  alreadyRetried: boolean;
  enabled: boolean;
  now: number;
}): RecoveryPlan | null {
  if (!input.enabled || input.scheduled || input.mission || input.alreadyRetried) return null;
  const { kind, resetAt } = input.reading;
  if (kind === "sleep" || kind === "network") return { when: "awake", at: null, kind };
  if (kind === "quota") {
    if (resetAt === null || resetAt - input.now > RECOVERY_RESET_MAX_MS) return null;
    return { when: "reset", at: resetAt + RECOVERY_RESET_GRACE_MS, kind };
  }
  if (kind === "silent" || kind === "model" || kind === "protocol" || kind === "restart") {
    return { when: "soon", at: input.now + RECOVERY_SOON_MS, kind };
  }
  return null;
}

/**
 * The order as the daemon runs it again: a line says why it comes back and that the earlier work
 * stands, then the order as it was given.
 */
export function buildRecoveryOrder(order: string, kind: FailureKind): string {
  return [
    `[ThinnyTT: this order is run again because ${FAILURE_TEXT[kind]}. The earlier attempt of this session`,
    "stopped before it ended. Look at what was already done in this session and in the folder, do not",
    "redo it, and finish the order.]",
    "",
    order.trim(),
  ].join("\n");
}
