import type { SlimeMood } from "@thinnytt/shared";
import type { TKey } from "./i18n";

/**
 * The state class of a chibi of the window for a mood: the palette of the floating Slime of the
 * desktop (DESIGN.md, The Slime). Grey at rest or in standby, pale yellow while it thinks, yellow
 * at work, listening, speaking or waiting for the owner, red on failure. One rule for every place
 * the window draws it; the tone of each class is read by chibiPaint.
 */
export function chibiMoodClass(mood: SlimeMood, listening = false): "is-idle" | "is-running" | "is-thinking" | "is-waiting" | "is-error" {
  if (mood === "error") return "is-error";
  if (mood === "needs_approval") return "is-waiting";
  if (mood === "thinking") return "is-thinking";
  if (mood === "working" || mood === "listening" || mood === "speaking" || listening) return "is-running";
  return "is-idle";
}

/** The word of a mood in the language of the interface: the line under the name of the assistant, the button of a state. */
export const chibiMoodKey: Readonly<Record<SlimeMood, TKey>> = {
  idle: "mood_idle",
  working: "mood_working",
  needs_approval: "mood_needs_approval",
  error: "mood_error",
  listening: "mood_listening",
  thinking: "mood_thinking",
  speaking: "mood_speaking",
  standby: "mood_standby",
};

/** The eight states of a chibi, in the order they are shown: rest, work, a thought, a word, a decision asked, a failure, standby, an ear open. */
export const CHIBI_STATES: readonly SlimeMood[] = ["idle", "working", "thinking", "speaking", "needs_approval", "error", "standby", "listening"];
