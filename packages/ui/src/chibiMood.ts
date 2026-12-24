import type { SlimeMood } from "@thinnytt/shared";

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
