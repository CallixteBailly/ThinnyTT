/**
 * The four tools of files for the thinny agent: read_file, write_file,
 * edit_file and list_files. They share the resolver of paths and the guard of
 * secrets, and none of them ever throws: every failure is a result with
 * `ok: false` and a line that says why. The `decide` of a tool never touches
 * the disk beyond resolving the path and asking whether the file exists; the
 * checks that need the content of a file live in `run`.
 */
import { existsSync, mkdirSync, openSync, readFileSync, readSync, closeSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import type { Dirent, Stats } from "node:fs";
import { isSecretRealPath } from "../command-policy";
import { realRoots, resolveInWorkspace, underRoot } from "../paths";
import type { AgentTool, AgentToolContext, AgentToolDecision, AgentToolResult } from "../types";

export const MAX_WRITE_BYTES = 1_048_576;
export const READ_MAX_LINES = 2000;
export const READ_MAX_BYTES = 262_144;

/** The bytes inspected when a file is told apart from a binary file. */
const BINARY_PROBE_BYTES = 8_192;
/** The characters of one line that reach the model before the rest is cut. */
const MAX_LINE_CHARS = 2_000;
/** The folders a listing never enters. */
const SKIP_FOLDER_NAMES = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  ".turbo",
  ".cache",
  "coverage",
  "DerivedData",
  ".sdd-work",
]);
const LIST_MAX_DEPTH = 3;
const LIST_MAX_ENTRIES = 500;

// ---------------------------------------------------------------------------
// Small helpers shared by the four tools.
// ---------------------------------------------------------------------------

type ArgResult<T> = { ok: true; value: T } | { ok: false; why: string };

/** A required string argument. `allowEmpty` says whether "" is a value. */
function requiredString(args: Record<string, unknown>, key: string, allowEmpty: boolean): ArgResult<string> {
  const raw = args[key];
  if (raw === undefined) {
    return { ok: false, why: `The argument "${key}" is missing.` };
  }
  if (typeof raw !== "string") {
    return { ok: false, why: `The argument "${key}" is not a string.` };
  }
  if (!allowEmpty && raw.length === 0) {
    return { ok: false, why: `The argument "${key}" is empty.` };
  }
  return { ok: true, value: raw };
}

/** A whole number of at least 1, when the argument is given. */
function countArg(args: Record<string, unknown>, key: string): ArgResult<number | undefined> {
  const raw = args[key];
  if (raw === undefined) return { ok: true, value: undefined };
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1) {
    return { ok: false, why: `The argument "${key}" is not a whole number of at least 1.` };
  }
  return { ok: true, value: raw };
}

/** A boolean argument, false when the argument is not given. */
function booleanArg(args: Record<string, unknown>, key: string): ArgResult<boolean> {
  const raw = args[key];
  if (raw === undefined) return { ok: true, value: false };
  if (typeof raw !== "boolean") {
    return { ok: false, why: `The argument "${key}" is not a boolean.` };
  }
  return { ok: true, value: raw };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

/** The path shown on the card: relative when inside the project, absolute otherwise. */
function displayPath(absolute: string, workspace: string): string {
  const rel = relative(workspace, absolute);
  if (rel.length === 0) return ".";
  if (rel.startsWith("..") || isAbsolute(rel)) return absolute;
  return rel;
}

function failWhy(tool: string, why: string): AgentToolResult {
  return { ok: false, output: why, summary: `${tool}: ${why}` };
}

function failPath(tool: string, display: string, why: string): AgentToolResult {
  return { ok: false, output: why, summary: `${tool} ${display}: ${why}` };
}

/** A path resolved for a tool: absolute, shown on the card, and its place. */
interface ToolPath {
  absolute: string;
  display: string;
  inside: boolean;
}

function resolveToolPath(given: string, ctx: AgentToolContext): ToolPath {
  const resolved = resolveInWorkspace(ctx.cwd, given, ctx.home);
  return {
    absolute: resolved.absolute,
    display: displayPath(resolved.absolute, ctx.cwd),
    inside: resolved.inside,
  };
}

/** The reason a file of secrets is refused, or null when the path is clear. The test is made on the real path too, so a link of the project is judged on the file it points to (Ruling P4-e, rule 5). */
function secretReason(path: ToolPath, ctx: AgentToolContext, credentialFiles: readonly string[]): string | null {
  const secret = isSecretRealPath(path.absolute, ctx.home, credentialFiles);
  return secret.secret ? secret.reason : null;
}

/** The reason a file was not read in this turn, or null when it may be written. */
function unreadReason(path: ToolPath, ctx: AgentToolContext, verb: string): string | null {
  if (!existsSync(path.absolute) || ctx.readFiles.has(path.absolute)) return null;
  return `Read ${path.display} before ${verb} it: a file is written only after it was read.`;
}

/** The refusal of a call outside the project that no approval covers. */
function outsideRefusal(given: string): string {
  return `Refused: "${given}" is outside the project folder and the call was not approved.`;
}

/** A file that holds a NUL byte in its first 8 KiB is treated as binary. */
function isBinary(buffer: Buffer): boolean {
  return buffer.subarray(0, BINARY_PROBE_BYTES).includes(0);
}

// ---------------------------------------------------------------------------
// Reading: the head of a file by lines, without loading a whole large file.
// ---------------------------------------------------------------------------

/** Cuts a buffer just after its `maxLines`-th newline, or null when it holds fewer. */
function cutAfterLine(buffer: Buffer, maxLines: number): Buffer | null {
  let seen = 0;
  for (let i = 0; i < buffer.length; i++) {
    if (buffer[i] === 0x0a) {
      seen += 1;
      if (seen === maxLines) return buffer.subarray(0, i + 1);
    }
  }
  return null;
}

/**
 * The first `maxLines` lines of a file, read in chunks: the buffer ends just
 * after a newline, and `eof` says whether the whole file was held. One more
 * byte is read after the cut so a file that ends exactly there is not called
 * long.
 */
function readHead(absolute: string, maxLines: number): { buffer: Buffer; eof: boolean } {
  const byteCap = maxLines * 8_192 + 65_536;
  const handle = openSync(absolute, "r");
  try {
    const parts: Buffer[] = [];
    let total = 0;
    let newlines = 0;
    const scratch = Buffer.alloc(65_536);
    for (;;) {
      const read = readSync(handle, scratch, 0, scratch.length, null);
      if (read === 0) return { buffer: Buffer.concat(parts), eof: true };
      const chunk = Buffer.from(scratch.subarray(0, read));
      parts.push(chunk);
      total += read;
      for (let i = 0; i < chunk.length; i++) {
        if (chunk[i] === 0x0a) newlines += 1;
      }
      if (newlines >= maxLines || total >= byteCap) {
        const whole = Buffer.concat(parts);
        const cut = cutAfterLine(whole, maxLines);
        const peek = Buffer.alloc(1);
        const more = readSync(handle, peek, 0, 1, null);
        if (more === 0) return { buffer: whole, eof: true };
        return { buffer: cut ?? whole, eof: false };
      }
    }
  } finally {
    closeSync(handle);
  }
}

function formatLine(number: number, line: string): string {
  const shown =
    line.length > MAX_LINE_CHARS
      ? `${line.slice(0, MAX_LINE_CHARS)}... (${line.length - MAX_LINE_CHARS} characters cut)`
      : line;
  return `${String(number).padStart(6)}\t${shown}`;
}

function splitLines(text: string): string[] {
  const lines = text.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

// ---------------------------------------------------------------------------
// Listing: the walk of three levels.
// ---------------------------------------------------------------------------

/** Fills `out` with the entries of three levels; true when the list was cut. */
function walkFolder(folder: string, prefix: string, depth: number, out: string[]): boolean {
  let entries: Dirent[];
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    return false; // A folder that cannot be opened is skipped.
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    if (out.length >= LIST_MAX_ENTRIES) return true;
    if (SKIP_FOLDER_NAMES.has(entry.name)) continue;
    if (entry.isDirectory()) {
      out.push(`${prefix}${entry.name}/`);
      if (depth < LIST_MAX_DEPTH) {
        if (walkFolder(join(folder, entry.name), `${prefix}${entry.name}/`, depth + 1, out)) {
          return true;
        }
      }
    } else {
      out.push(`${prefix}${entry.name}`);
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// The tools.
// ---------------------------------------------------------------------------

function readFileTool(credentialFiles: readonly string[], readRoots: readonly string[]): AgentTool {
  return {
    name: "read_file",
    description:
      "Reads a text file of the project. Lines are numbered; at most 2000 lines " +
      "and 256 KiB are read, and the result says when the file continues.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "The file to read, relative to the project folder." },
        offset: { type: "number", description: "The first line to read, 1 by default." },
        limit: { type: "number", description: "How many lines to read, at most 2000." },
      },
      required: ["path"],
    },
    decide(args, ctx) {
      const path = requiredString(args, "path", false);
      if (!path.ok) return { decision: "deny", reason: path.why };
      const resolved = resolveToolPath(path.value, ctx);
      const secret = secretReason(resolved, ctx, credentialFiles);
      if (secret !== null) return { decision: "deny", reason: secret };
      if (!resolved.inside) {
        // A folder ThinnyTT itself briefs the turn from (its base of skills) is read without asking.
        if (underRoot(resolved.absolute, readRoots)) {
          return { decision: "run", reason: `Reads ${resolved.display} on its own: a folder of ThinnyTT.` };
        }
        return {
          decision: "ask",
          reason: `Asks: "${path.value}" reads outside the project folder: ${resolved.absolute}.`,
        };
      }
      return { decision: "run", reason: `Reads ${resolved.display} on its own.` };
    },
    async run(args, ctx, approved = false) {
      try {
        const path = requiredString(args, "path", false);
        if (!path.ok) return failWhy("read_file", path.why);
        const offsetArg = countArg(args, "offset");
        if (!offsetArg.ok) return failWhy("read_file", offsetArg.why);
        const limitArg = countArg(args, "limit");
        if (!limitArg.ok) return failWhy("read_file", limitArg.why);
        const resolved = resolveToolPath(path.value, ctx);
        const secret = secretReason(resolved, ctx, credentialFiles);
        if (secret !== null) {
          return failPath("read_file", resolved.display, `Refused: ${secret}`);
        }
        if (!resolved.inside && !approved && !underRoot(resolved.absolute, readRoots)) {
          return failPath("read_file", resolved.display, outsideRefusal(path.value));
        }
        let stat: Stats;
        try {
          stat = statSync(resolved.absolute);
        } catch (error) {
          if (isMissing(error)) {
            return failPath("read_file", resolved.display, `The file is not there: ${path.value}.`);
          }
          return failPath("read_file", resolved.display, `The file could not be opened: ${messageOf(error)}.`);
        }
        if (stat.isDirectory()) {
          return failPath("read_file", resolved.display, `${resolved.display} is a folder, not a file.`);
        }
        const start = offsetArg.value ?? 1;
        const limit = Math.min(limitArg.value ?? READ_MAX_LINES, READ_MAX_LINES);
        let buffer: Buffer;
        let complete: boolean;
        if (stat.size <= READ_MAX_BYTES) {
          buffer = readFileSync(resolved.absolute);
          complete = true;
        } else {
          const head = readHead(resolved.absolute, Math.min(start + limit - 1, READ_MAX_LINES));
          buffer = head.buffer;
          complete = head.eof;
        }
        if (isBinary(buffer)) {
          return failPath("read_file", resolved.display, `${resolved.display} is a binary file; only text is read.`);
        }
        const lines = splitLines(buffer.toString("utf8"));
        ctx.readFiles.add(resolved.absolute);
        if (lines.length === 0) {
          return {
            ok: true,
            output: "(the file is empty)",
            summary: `Read ${resolved.display} (empty)`,
            filePaths: [resolved.absolute],
          };
        }
        const window = lines.slice(start - 1, start - 1 + limit);
        if (window.length === 0) {
          const why = complete
            ? `No lines: the offset of ${start} is past the end of the file, which has ${lines.length} lines.`
            : `No lines: the offset of ${start} is beyond the lines read from a large file, which stop at line ${lines.length}.`;
          return failPath("read_file", resolved.display, why);
        }
        const numbered = window.map((line, index) => formatLine(start + index, line));
        const end = start + window.length - 1;
        const trailer =
          complete
            ? `(lines ${start}-${end} of ${lines.length})`
            : `(lines ${start}-${end} shown, the file is longer)`;
        return {
          ok: true,
          output: `${numbered.join("\n")}\n${trailer}`,
          summary: `Read ${resolved.display} (lines ${start}-${end}${
            complete ? ` of ${lines.length}` : ", the file is longer"
          })`,
          filePaths: [resolved.absolute],
        };
      } catch (error) {
        return failWhy("read_file", `The read failed: ${messageOf(error)}.`);
      }
    },
  };
}

function writeFileTool(credentialFiles: readonly string[]): AgentTool {
  return {
    name: "write_file",
    description:
      "Writes a whole file of the project, creating its folders. A file that " +
      "already exists must have been read in this turn before it is written.",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "The file to write, relative to the project folder. A new file is created, with its folders.",
        },
        content: { type: "string", description: "The whole content of the file." },
      },
      required: ["path", "content"],
    },
    decide(args, ctx) {
      const path = requiredString(args, "path", false);
      if (!path.ok) return { decision: "deny", reason: path.why };
      const content = requiredString(args, "content", true);
      if (!content.ok) return { decision: "deny", reason: content.why };
      const resolved = resolveToolPath(path.value, ctx);
      const secret = secretReason(resolved, ctx, credentialFiles);
      if (secret !== null) return { decision: "deny", reason: secret };
      const unread = unreadReason(resolved, ctx, "writing");
      if (unread !== null) return { decision: "deny", reason: unread };
      const bytes = Buffer.byteLength(content.value, "utf8");
      if (bytes > MAX_WRITE_BYTES) {
        return {
          decision: "deny",
          reason: `The content is ${bytes} bytes, over the limit of ${MAX_WRITE_BYTES}.`,
        };
      }
      if (!resolved.inside) {
        return {
          decision: "ask",
          reason: `Asks: "${path.value}" writes outside the project folder: ${resolved.absolute}.`,
        };
      }
      return { decision: "run", reason: `Writes ${resolved.display} on its own.` };
    },
    async run(args, ctx, approved = false) {
      try {
        const path = requiredString(args, "path", false);
        if (!path.ok) return failWhy("write_file", path.why);
        const content = requiredString(args, "content", true);
        if (!content.ok) return failWhy("write_file", content.why);
        const resolved = resolveToolPath(path.value, ctx);
        const secret = secretReason(resolved, ctx, credentialFiles);
        if (secret !== null) {
          return failPath("write_file", resolved.display, `Refused: ${secret}`);
        }
        const unread = unreadReason(resolved, ctx, "writing");
        if (unread !== null) {
          return failPath("write_file", resolved.display, `Refused: ${unread}`);
        }
        const bytes = Buffer.byteLength(content.value, "utf8");
        if (bytes > MAX_WRITE_BYTES) {
          return failPath(
            "write_file",
            resolved.display,
            `Refused: the content is ${bytes} bytes, over the limit of ${MAX_WRITE_BYTES}.`,
          );
        }
        if (!resolved.inside && !approved) {
          return failPath("write_file", resolved.display, outsideRefusal(path.value));
        }
        mkdirSync(dirname(resolved.absolute), { recursive: true });
        writeFileSync(resolved.absolute, content.value, { mode: 0o644 });
        ctx.readFiles.add(resolved.absolute);
        const noun = bytes === 1 ? "1 byte" : `${bytes} bytes`;
        return {
          ok: true,
          output: `Wrote ${resolved.display} (${noun}).`,
          summary: `Wrote ${resolved.display} (${noun})`,
          filePaths: [resolved.absolute],
        };
      } catch (error) {
        return failWhy("write_file", `The write failed: ${messageOf(error)}.`);
      }
    },
  };
}

function editFileTool(credentialFiles: readonly string[]): AgentTool {
  return {
    name: "edit_file",
    description:
      "Replaces an exact text in a file of the project. The text must appear " +
      "once, or replace_all must be true. The file must have been read in this turn.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "The file to edit, relative to the project folder." },
        old_string: {
          type: "string",
          description: "The exact text to replace. It must appear once in the file, or replace_all must be true.",
        },
        new_string: { type: "string", description: "The text that replaces it. An empty string deletes." },
        replace_all: { type: "boolean", description: "Replace every occurrence. False by default." },
      },
      required: ["path", "old_string", "new_string"],
    },
    decide(args, ctx) {
      const path = requiredString(args, "path", false);
      if (!path.ok) return { decision: "deny", reason: path.why };
      const old = requiredString(args, "old_string", false);
      if (!old.ok) return { decision: "deny", reason: old.why };
      const next = requiredString(args, "new_string", true);
      if (!next.ok) return { decision: "deny", reason: next.why };
      const replaceAll = booleanArg(args, "replace_all");
      if (!replaceAll.ok) return { decision: "deny", reason: replaceAll.why };
      const resolved = resolveToolPath(path.value, ctx);
      const secret = secretReason(resolved, ctx, credentialFiles);
      if (secret !== null) return { decision: "deny", reason: secret };
      const unread = unreadReason(resolved, ctx, "editing");
      if (unread !== null) return { decision: "deny", reason: unread };
      if (old.value === next.value) {
        return {
          decision: "deny",
          reason: "The new text is the same as the old text: the edit would change nothing.",
        };
      }
      if (!resolved.inside) {
        return {
          decision: "ask",
          reason: `Asks: "${path.value}" edits outside the project folder: ${resolved.absolute}.`,
        };
      }
      return { decision: "run", reason: `Edits ${resolved.display} on its own.` };
    },
    async run(args, ctx, approved = false) {
      try {
        const path = requiredString(args, "path", false);
        if (!path.ok) return failWhy("edit_file", path.why);
        const old = requiredString(args, "old_string", false);
        if (!old.ok) return failWhy("edit_file", old.why);
        const next = requiredString(args, "new_string", true);
        if (!next.ok) return failWhy("edit_file", next.why);
        const replaceAll = booleanArg(args, "replace_all");
        if (!replaceAll.ok) return failWhy("edit_file", replaceAll.why);
        const resolved = resolveToolPath(path.value, ctx);
        const secret = secretReason(resolved, ctx, credentialFiles);
        if (secret !== null) {
          return failPath("edit_file", resolved.display, `Refused: ${secret}`);
        }
        const unread = unreadReason(resolved, ctx, "editing");
        if (unread !== null) {
          return failPath("edit_file", resolved.display, `Refused: ${unread}`);
        }
        if (old.value === next.value) {
          return failPath("edit_file", resolved.display, "Refused: the new text is the same as the old text.");
        }
        if (!resolved.inside && !approved) {
          return failPath("edit_file", resolved.display, outsideRefusal(path.value));
        }
        let buffer: Buffer;
        try {
          buffer = readFileSync(resolved.absolute);
        } catch (error) {
          if (isMissing(error)) {
            return failPath("edit_file", resolved.display, `The file is not there: ${path.value}.`);
          }
          return failPath("edit_file", resolved.display, `The file could not be opened: ${messageOf(error)}.`);
        }
        if (isBinary(buffer)) {
          return failPath("edit_file", resolved.display, `${resolved.display} is a binary file; only text is edited.`);
        }
        const text = buffer.toString("utf8");
        const occurrences = text.split(old.value).length - 1;
        if (occurrences === 0) {
          return failPath("edit_file", resolved.display, `The text to replace was not found in ${resolved.display}.`);
        }
        if (occurrences > 1 && !replaceAll.value) {
          return failPath(
            "edit_file",
            resolved.display,
            `The text to replace is not unique: it appears ${occurrences} times in ${resolved.display}. ` +
              "Give a longer text, or pass replace_all: true.",
          );
        }
        const written = replaceAll.value
          ? text.split(old.value).join(next.value)
          : text.replace(old.value, () => next.value);
        writeFileSync(resolved.absolute, written);
        ctx.readFiles.add(resolved.absolute);
        const count = replaceAll.value ? occurrences : 1;
        const noun = count === 1 ? "1 replacement" : `${count} replacements`;
        return {
          ok: true,
          output: `Edited ${resolved.display}: ${noun}.`,
          summary: `Edited ${resolved.display} (${noun})`,
          filePaths: [resolved.absolute],
        };
      } catch (error) {
        return failWhy("edit_file", `The edit failed: ${messageOf(error)}.`);
      }
    },
  };
}

function listFilesTool(credentialFiles: readonly string[], readRoots: readonly string[]): AgentTool {
  return {
    name: "list_files",
    description:
      "Lists the files and folders of the project, three levels deep. The " +
      "folders that hold no code are skipped; a folder ends with a slash.",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "The folder to list, relative to the project folder. The project by default.",
        },
      },
    },
    decide(args, ctx) {
      const raw = args["path"];
      if (raw !== undefined && typeof raw !== "string") {
        return { decision: "deny", reason: `The argument "path" is not a string.` };
      }
      const given = typeof raw === "string" && raw.length > 0 ? raw : ".";
      const resolved = resolveToolPath(given, ctx);
      const secret = secretReason(resolved, ctx, credentialFiles);
      if (secret !== null) return { decision: "deny", reason: secret };
      if (!resolved.inside) {
        // A folder ThinnyTT itself briefs the turn from (its base of skills) is listed without asking.
        if (underRoot(resolved.absolute, readRoots)) {
          return { decision: "run", reason: `Lists ${resolved.display} on its own: a folder of ThinnyTT.` };
        }
        return {
          decision: "ask",
          reason: `Asks: "${given}" lists outside the project folder: ${resolved.absolute}.`,
        };
      }
      return {
        decision: "run",
        reason: `Lists ${resolved.display === "." ? "the project" : resolved.display} on its own.`,
      };
    },
    async run(args, ctx, approved = false) {
      try {
        const raw = args["path"];
        if (raw !== undefined && typeof raw !== "string") {
          return failWhy("list_files", `The argument "path" is not a string.`);
        }
        const given = typeof raw === "string" && raw.length > 0 ? raw : ".";
        const resolved = resolveToolPath(given, ctx);
        const secret = secretReason(resolved, ctx, credentialFiles);
        if (secret !== null) {
          return failPath("list_files", resolved.display, `Refused: ${secret}`);
        }
        if (!resolved.inside && !approved && !underRoot(resolved.absolute, readRoots)) {
          return failPath("list_files", resolved.display, outsideRefusal(given));
        }
        let stat: Stats;
        try {
          stat = statSync(resolved.absolute);
        } catch (error) {
          if (isMissing(error)) {
            return failPath("list_files", resolved.display, `The folder is not there: ${given}.`);
          }
          return failPath("list_files", resolved.display, `The folder could not be opened: ${messageOf(error)}.`);
        }
        if (!stat.isDirectory()) {
          return failPath("list_files", resolved.display, `${resolved.display} is not a folder.`);
        }
        const entries: string[] = [];
        const cut = walkFolder(resolved.absolute, "", 1, entries);
        let output = entries.length > 0 ? entries.join("\n") : "(the folder is empty)";
        if (cut) output += `\n(the list was cut at ${LIST_MAX_ENTRIES} entries)`;
        return {
          ok: true,
          output,
          summary: `Listed ${given === "." ? "the project" : resolved.display} (${entries.length} entries)`,
        };
      } catch (error) {
        return failWhy("list_files", `The listing failed: ${messageOf(error)}.`);
      }
    },
  };
}

/**
 * The four tools of files: read_file, write_file, edit_file and list_files. `credentialFiles`
 * is the list of the files of credentials the agents keep, answered by their adapters: a path
 * on it is refused as a file of secrets. Without it, only the generic secrets are refused.
 */
/**
 * The four tools of files. `readRoots` names folders outside the project that `read_file` and
 * `list_files` read without asking: those ThinnyTT itself briefs the turn from. A write in them
 * asks as any write outside the project does.
 */
export function createFileTools(options: { credentialFiles?: readonly string[]; readRoots?: readonly string[] } = {}): AgentTool[] {
  const credentialFiles = options.credentialFiles ?? [];
  const readRoots = realRoots(options.readRoots ?? []);
  return [readFileTool(credentialFiles, readRoots), writeFileTool(credentialFiles), editFileTool(credentialFiles), listFilesTool(credentialFiles, readRoots)];
}
