import { changes, summary } from "../scripts/scope";

try {
  const changed = summary(changes());
  if (changed) {
    console.log(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "SessionStart",
        additionalContext: `ThinnyTT · existing Git changes (${changed}). Preserve work in progress.`,
      },
    }));
  }
} catch {
  // A checkout without Git metadata should still open normally.
}
