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
  // The note the daemon wrote at a restart before it ran orders again by itself: kept for the
  // sessions of that time. The advice stands only when the daemon wrote it.
  const interrupted = text.match(
    /^Turn interrupted: ThinnyTT was restarted while the agent was working\.( Send the order again, or use \/retry\.)?$/,
  );
  if (interrupted) {
    const advice = interrupted[1] ? ` ${tr(lang, "noteSendAgain")}.` : "";
    return `${tr(lang, "noteTurnCut", { cause: tr(lang, "causeRestart") })}.${advice}`;
  }
  const again = text.match(/^Order run again by ThinnyTT: (.+)\.$/);
  const cause = DAEMON_CAUSE[again?.[1] ?? ""];
  return cause ? `${tr(lang, "noteOrderAgain", { cause: tr(lang, cause) })}.` : null;
}

/** The head of the error the daemon writes when the ports of a project could not be read. */
const PORTS_UNREADABLE = /^The listening ports could not be read:\s*/;

/**
 * Why the ports of a project could not be read: in the language of the console when the daemon's
 * words are known (a tool absent, a tool that fails, a tool that stays silent), its words as it
 * wrote them otherwise, so that the cause never gets lost. The tool absent is said apart: it is
 * an identifier, drawn as one.
 */
export function serverCauseLine(error: string, lang: UiLang): { words: string; raw: boolean; tool?: string } {
  const cause = error.replace(PORTS_UNREADABLE, "").trim();
  const missing = cause.match(/^Executable not found in \$PATH: "?([^".]+)"?\.?$/);
  if (missing?.[1]) return { words: tr(lang, "serversToolMissing"), raw: false, tool: missing[1] };
  const ended = cause.match(/^lsof ended with (\d+)\.?$/);
  if (ended?.[1]) return { words: tr(lang, "serversToolEnded", { code: ended[1] }), raw: false };
  if (/^lsof did not answer\.?$/.test(cause)) return { words: tr(lang, "serversToolSilent"), raw: false };
  return { words: cause, raw: true };
}
