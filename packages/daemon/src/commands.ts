/**
 * Slash commands run by ThinnyTT itself, without a model turn. Anything after the name is
 * passed to the handler as typed.
 */
export interface CommandDescriptor {
  name: string;
  usage: string;
  description: string;
}

export const SESSION_COMMANDS: readonly CommandDescriptor[] = [
  {
    name: "goal",
    usage: "/goal <objective>",
    description: "Give the session an objective it keeps working on until it is reached.",
  },
  {
    name: "skill",
    usage: "/skill <name> | /skill off <name>",
    description: "Pin a skill of the base on the session, so every order is briefed with it, or release it.",
  },
  { name: "pause", usage: "/pause", description: "Pause the objective of the session." },
  { name: "resume", usage: "/resume", description: "Resume the objective of the session." },
  { name: "stop", usage: "/stop", description: "Stop the running turn." },
  {
    name: "retry",
    usage: "/retry [order]",
    description: "Retry the failed turn, with a new order when one is given.",
  },
  { name: "close", usage: "/close", description: "Close the session; it leaves the Slime." },
  { name: "archive", usage: "/archive", description: "Archive the session." },
  { name: "help", usage: "/help", description: "List the commands." },
];

export const COMMAND_NAME_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
export const BUILTIN_COMMAND_NAMES = new Set([...SESSION_COMMANDS.map(({ name }) => name), "loop"]);

export function normalizeCommandName(raw: string): string | null {
  const name = raw.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return COMMAND_NAME_PATTERN.test(name) ? name : null;
}

export interface ParsedCommand {
  /** Lowercase name, without the slash. */
  name: string;
  /** The text that followed the name, as typed. */
  rawInput: string;
}

const COMMAND_PATTERN = /^\/([^\s/]+)(?:\s+([\s\S]*))?$/;

/** `/name rest of the text`. Null for anything that is not a slash command. */
export function parseCommand(text: string): ParsedCommand | null {
  const match = text.trim().match(COMMAND_PATTERN);
  if (!match) return null;
  const name = match[1]!.toLowerCase();
  return { name: name === "loop" ? "goal" : name, rawInput: match[2] ?? "" };
}

export function isSessionCommand(text: string): boolean {
  const parsed = parseCommand(text);
  return parsed !== null && SESSION_COMMANDS.some((command) => command.name === parsed.name);
}

export interface SessionCommandResult {
  ok: boolean;
  name: string;
  /** Short outcome, for the interface. */
  text: string;
}
