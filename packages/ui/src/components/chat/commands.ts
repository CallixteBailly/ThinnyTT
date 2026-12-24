import { resolveCommand } from "@thinnytt/shared";
import type { ComposerCommand, SessionCommandDescriptor } from "../../api";

/**
 * Slash commands in the composer. The daemon runs them and decides which ones it knows;
 * these helpers only tell a command from an order and list the suggestions.
 */

export function sessionCommands(commands: readonly ComposerCommand[], projectId: string | null) {
  const available = commands.filter(command => !("custom" in command) ||
    (command.enabled && (!command.projectId || command.projectId === projectId)));
  const goal = available.find(item => item.name === "goal");
  if (goal && !available.some(item => item.name === "loop")) {
    available.push({ ...goal, name: "loop", usage: goal.usage.replace("/goal", "/loop") });
  }
  return available;
}

export function previewCommand(text: string, commands: readonly ComposerCommand[]): string | null {
  const parts = text.trim().match(/^\/([\w-]+)(?:\s+([\s\S]*))?$/);
  if (!parts) return null;
  const found = commands.find(item => item.name === parts[1]!.toLowerCase());
  return found && "custom" in found && found.enabled ? resolveCommand(found.template, parts[2] ?? "") : null;
}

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
  const match = text.match(/^\s*\/([A-Za-z0-9-]*)$/);
  if (!match) return [];
  const query = match[1]!.toLowerCase();
  if (commands.some(command => command.name === query)) return [];
  return commands.filter(command => command.name.startsWith(query));
}
