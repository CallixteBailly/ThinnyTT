/**
 * Why a run of Computer Use stopped on purpose, said in the language of the console: the one
 * logic the feed and the live line share. The strings live in the dictionary each shell reads
 * (settingsStrings.ts for the feed, nodStrings.ts for the live line) under these same key
 * names; this module holds only which key a stop reads, and what it carries.
 */
import type { ComputerUseStepEvent, ComputerUseStopReason } from "@thinnytt/shared";

/** The keys a stop reads, present in both dictionaries of the shells. */
export type StoppedRunKey =
  | "computerUseStoppedOwner"
  | "computerUseStoppedNoChange"
  | "computerUseStoppedCancelled"
  | "computerUseStoppedStale"
  | "computerUseHandoverKeyboard"
  | "computerUseHandoverMouse"
  | "computerUseHandoverPointer";

/** The reader of one dictionary, as `useStr` and `ntr` return them. */
export type StoppedRunTranslate = (
  key: StoppedRunKey,
  vars?: Record<string, string | number>,
) => string;

/** How long a stop stays on the line after it happened, so that it can be read. */
export const STOPPED_RUN_VISIBLE_MS = 9000;

/** How long a running step counts as a batch still running. Past it, the daemon is gone or a helper call hangs: a stop could only fail. */
export const BATCH_RUNNING_MAX_AGE_MS = 120000;

/** Whether a step counts as a batch still running: a running step inside its two minutes. */
export function batchStillRunning(step: ComputerUseStepEvent, now: number): boolean {
  return (
    step.status === "running" &&
    Boolean(step.batchId) &&
    now - Date.parse(step.updatedAt) < BATCH_RUNNING_MAX_AGE_MS
  );
}

/**
 * The short line a stopped run draws: what stopped it, said to the console. A run the owner
 * took back names what was taken; without a handover, or with an unknown one, the pointer.
 * A run stopped by the decider says the plan no longer matches the screen. Null for a step
 * that did not stop: an ordinary failure keeps the text of the daemon.
 */
export function stoppedRunLine(
  stopped: ComputerUseStopReason | null | undefined,
  handover: string | null | undefined,
  t: StoppedRunTranslate,
): string | null {
  if (!stopped) return null;
  if (stopped === "owner") {
    const what =
      handover === "keyboard"
        ? t("computerUseHandoverKeyboard")
        : handover === "mouse"
          ? t("computerUseHandoverMouse")
          : t("computerUseHandoverPointer");
    return t("computerUseStoppedOwner", { what });
  }
  if (stopped === "no_change") return t("computerUseStoppedNoChange");
  if (stopped === "stale") return t("computerUseStoppedStale");
  return t("computerUseStoppedCancelled");
}
