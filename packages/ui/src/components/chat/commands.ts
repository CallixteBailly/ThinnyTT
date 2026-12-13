import type { SessionCommandDescriptor } from "../../api";

/**
 * Slash commands in the composer. The daemon runs them and decides which ones it knows;
 * these helpers only tell a command from an order and list the suggestions.
 */

const COMMAND = /^\s*\/[^\s/]+(?:\s[\s\S]*)?$/;

/** True for "/pause", "/goal fix the bug"; false for "/a/b" or "look at /tmp". */
export function looksLikeCommand(text: string): boolean {
  return COMMAND.test(text);
}

/**
 * The commands whose name starts with the word being typed after the slash. A fully typed
 * name closes the list, so Enter runs the command instead of completing it again.
 */
export function commandMatches(
  text: string,
  commands: readonly SessionCommandDescriptor[]
): SessionCommandDescriptor[] {
  const match = text.match(/^\s*\/([A-Za-z]*)$/);
  if (!match) return [];
  const query = match[1]!.toLowerCase();
  return commands.filter((command) => command.name.startsWith(query) && command.name !== query);
}
