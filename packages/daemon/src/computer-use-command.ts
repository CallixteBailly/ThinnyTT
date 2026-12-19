/**
 * A command run in a terminal through Computer Use, and how its end is known.
 *
 * On 2026-12-18 the assistant opened Terminal, typed a command and could not say what it printed:
 * the key that runs it was refused, the text of the window was cut at 200 characters, and it
 * answered "Actions executed." A command is now typed with a line that prints the status the
 * shell gives it, the text of the window is read whole, and what came after the line is returned.
 */

/** What closes a command: the shell prints it with the status it gave the command. */
export const END_MARKER = " thinny:end:";

/** Characters of a command at most: the action that types cuts a line at 500, the closing line included. */
export const COMMAND_MAX_CHARS = 400;

/** What a command printed that goes to the model: the rest is said to be cut. */
export const OUTPUT_MAX_CHARS = 8000;

/** Why a command cannot be typed alone, or null. */
export function commandProblem(command: string): string | null {
  if (!command.trim()) return "A command is required.";
  if (/[\r\n\0]/.test(command)) {
    return "The command must be on one line: a new line would run it before its end.";
  }
  if (/\\\s*$/.test(command)) {
    return "The command ends with a backslash: the shell would wait for its next line.";
  }
  if (command.trim().length > COMMAND_MAX_CHARS) {
    return `The command is too long (${COMMAND_MAX_CHARS} characters at most): put it in a script and run the script.`;
  }
  return null;
}

/**
 * The line typed for a command. One that can take it is closed by an echo of the marker with the
 * status of the shell; one started in the background, or left open by a pipe, is typed as it is.
 *
 * The line starts with a space. A shell that completes from its history (zsh-autosuggestions) then
 * has nothing to suggest. Without it, the first letters of a command can be the beginning of an old
 * line of the history, and the rest of that line is shown under the prompt, where it stays once the
 * suggestion is gone. On 2026-12-19 the output of `echo thinny-rehearsal-ok` was read as
 * "thinny-rehearsal-oky the following UI components:": the end of a line of March 2026 that began
 * with `echo `.
 */
export function commandLine(command: string): { line: string; marked: boolean } {
  const trimmed = ` ${command.trim()}`;
  if (/[&|]$/.test(trimmed)) return { line: trimmed, marked: false };
  return { line: `${trimmed.replace(/;\s*$/, "")}; echo "${END_MARKER}$?"`, marked: true };
}

/** The command as the user reads it: without the space it was typed with, nor the line that marks its end. */
export function shownCommand(line: string): string {
  const closing = `; echo "${END_MARKER}$?"`;
  return (line.endsWith(closing) ? line.slice(0, -closing.length) : line).trim();
}

/**
 * The text that appeared in the window since the command was typed. The text read before is its
 * start when the window still holds it; otherwise the line that was typed is looked for.
 */
export function freshText(text: string, before: string, line: string): string {
  if (before && text.startsWith(before)) return text.slice(before.length);
  const at = echoStart(text, line, true);
  return at >= 0 ? text.slice(at) : text;
}

/** Where the line that was typed starts in the text, or -1 when it is no longer there. */
function echoStart(text: string, line: string, last = false): number {
  // The space the line starts with is left out of what is looked for: the prompt ends with one, and
  // a window may show only one of the two. It is given back when the text holds it.
  const head = line.trimStart().slice(0, 12);
  if (!head) return -1;
  const at = last ? text.lastIndexOf(head) : text.indexOf(head);
  return at > 0 && line.startsWith(" ") && text[at - 1] === " " ? at - 1 : at;
}

/** Whether the line that was typed is still in the text of a window. */
export function lineShown(fresh: string, line: string): boolean {
  return echoStart(fresh, line) >= 0;
}

/** The first line break after the line that was typed, which the width of a window may wrap. */
function afterEcho(rest: string, line: string): number {
  const tail = line.slice(-8);
  const echoEnd = tail ? rest.indexOf(tail) : -1;
  const newline = echoEnd >= 0 ? rest.indexOf("\n", echoEnd + tail.length) : rest.indexOf("\n");
  return newline >= 0 ? newline + 1 : -1;
}

/**
 * The end of a command, in the text that appeared since its line: what it printed and the status
 * the shell gave it. Null while it runs, and when its line is no longer in the text.
 */
export function commandEnd(fresh: string, line: string): { output: string; exitCode: number | null } | null {
  const start = echoStart(fresh, line);
  if (start < 0) return null;
  const rest = fresh.slice(start);
  // The typed line holds the marker unexpanded (`$?`): it is never the end of anything.
  const ends = rest.match(/ thinny:end:([^\s"$]+)[ \t]*(?=\r?\n|$)/g);
  if (!ends) return null;
  const last = ends[ends.length - 1]!;
  const status = last.slice(END_MARKER.length).trim();
  const outputStart = afterEcho(rest, line);
  const output = rest
    .slice(outputStart >= 0 ? outputStart : 0, rest.lastIndexOf(last))
    .replace(/^\n+/, "")
    .replace(/\s+$/, "");
  return { output, exitCode: /^\d+$/.test(status) ? Number(status) : null };
}

/** What came after the line that was typed, while the command runs or when nothing marks its end. */
export function afterLine(fresh: string, line: string): string {
  const start = echoStart(fresh, line);
  if (start < 0) return fresh.trim();
  const rest = fresh.slice(start);
  const outputStart = afterEcho(rest, line);
  return (outputStart >= 0 ? rest.slice(outputStart) : "").replace(/\s+$/, "");
}

/** The text of a window as the helper read it: the text areas whole, else what the tree holds of them. */
export function textOfTree(tree: Record<string, unknown>): string {
  const whole = Array.isArray(tree.texts) ? tree.texts.filter((text): text is string => typeof text === "string") : [];
  if (whole.length > 0) return whole.join("\n");
  const nodes = Array.isArray(tree.nodes) ? (tree.nodes as unknown[]) : [];
  return nodes
    .filter(
      (node): node is { role?: unknown; value?: unknown } =>
        !!node && typeof node === "object" && (node as { role?: unknown }).role === "AXTextArea",
    )
    .map((node) => (typeof node.value === "string" ? node.value : ""))
    .filter((value) => value.length > 0)
    .join("\n");
}

/** What a command printed, cut for the model and said to be. */
export function capOutput(output: string): { output: string; truncated: boolean; totalChars: number } {
  if (output.length <= OUTPUT_MAX_CHARS) return { output, truncated: false, totalChars: output.length };
  return { output: output.slice(0, OUTPUT_MAX_CHARS), truncated: true, totalChars: output.length };
}
