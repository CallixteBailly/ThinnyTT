import type { SessionDiagnosis, SessionFailureKind, SessionRecord } from "@thinnytt/shared";
import { tr, type TKey, type UiLang } from "./i18n";

const CAUSE: Record<SessionFailureKind, TKey> = {
  sleep: "causeSleep",
  network: "causeNetwork",
  quota: "causeQuota",
  model: "causeModel",
  protocol: "causeProtocol",
  silent: "causeSilent",
  restart: "causeRestart",
};

const RETRY: Record<NonNullable<SessionDiagnosis["retry"]>, TKey> = {
  soon: "retrySoon",
  awake: "retryAwake",
  reset: "retryReset",
};

type Diagnosed = Pick<SessionRecord, "status" | "diagnosis">;

/** The words the daemon writes in the transcript for a cause, by the key that says them again. */
const DAEMON_CAUSE: Record<string, TKey> = {
  "the Mac went to sleep during the turn": "causeSleep",
  "the network failed": "causeNetwork",
  "the usage limit of the plan was reached": "causeQuota",
  "the model stopped answering": "causeModel",
  "the agent closed its connection": "causeProtocol",
  "the agent wrote nothing for a long while": "causeSilent",
  "ThinnyTT was restarted": "causeRestart",
};

/** The promise the daemon writes after a cause, by the key that says it again. */
const DAEMON_PROMISE: Record<string, TKey> = {
  "ThinnyTT will run the order again by itself in a moment": "retrySoon",
  "ThinnyTT will run the order again by itself once the Mac is awake for good": "retryAwake",
  "ThinnyTT will run the order again by itself when the limit of the plan comes back": "retryReset",
};

function clock(instant: number, lang: UiLang): string {
  return new Date(instant).toLocaleTimeString(lang === "fr" ? "fr-FR" : "en-US", { hour: "2-digit", minute: "2-digit" });
}

/**
 * What a row says of a session in error: its cause, then the hour the limit of the plan comes
 * back and the promise of ThinnyTT to run the order again. Null when the session is not in error,
 * or when the daemon could not read its cause: the words of the agent are then shown as they are.
 */
export function failureLine(session: Diagnosed, lang: UiLang, now: number = Date.now()): string | null {
  const diagnosis: SessionDiagnosis | null | undefined = session.diagnosis;
  if (session.status !== "error" || !diagnosis) return null;
  const parts = [tr(lang, CAUSE[diagnosis.kind])];
  if (diagnosis.kind === "quota" && diagnosis.resetAt !== null && diagnosis.resetAt > now) {
    parts.push(tr(lang, "causeQuotaBack", { time: clock(diagnosis.resetAt, lang) }));
  }
  if (diagnosis.retry) parts.push(tr(lang, RETRY[diagnosis.retry]));
  return parts.length > 1 ? `${parts.join(". ")}.` : (parts[0] ?? null);
}

/**
 * A note of the daemon about an order it runs again, said in the language of the console. Null
 * for any other note: that one is shown as the daemon wrote it.
 */
export function recoveryNote(text: string, lang: UiLang): string | null {
  const cut = text.match(/^Turn cut: (.+)\. (ThinnyTT will run the order again by itself .+)\.$/);
  if (cut) {
    const cause = DAEMON_CAUSE[cut[1] ?? ""];
    const promise = DAEMON_PROMISE[cut[2] ?? ""];
    if (cause && promise) return `${tr(lang, "noteTurnCut", { cause: tr(lang, cause) })}. ${tr(lang, promise)}.`;
  }
  const again = text.match(/^Order run again by ThinnyTT: (.+)\.$/);
  const cause = DAEMON_CAUSE[again?.[1] ?? ""];
  return cause ? `${tr(lang, "noteOrderAgain", { cause: tr(lang, cause) })}.` : null;
}
