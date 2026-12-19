import type { SlimeMood } from "@thinnytt/shared";

/** The classes of the web Slime for a mood: the palette of the floating Slime (DESIGN.md, The Slime).
 *  Grey at rest or in standby, pale yellow while it thinks, yellow at work, listening, speaking or
 *  waiting for the owner, red on failure. One rule for every place the window draws it. */
export function slimeBlobClass(mood: SlimeMood, listening = false): string {
  if (mood === "error") return "slime-blob is-error";
  if (mood === "needs_approval") return "slime-blob is-waiting";
  if (mood === "thinking") return "slime-blob is-thinking";
  if (mood === "working" || mood === "listening" || mood === "speaking" || listening) return "slime-blob is-running";
  return "slime-blob is-idle";
}
