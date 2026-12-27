/**
 * The two tools of search for the thinny agent: grep and glob. They run the
 * ripgrep of the machine when there is one, and fall back to a walk in
 * JavaScript when there is not. They share the resolver of paths and the
 * guard of secrets with the tools of files, and none of them ever throws:
 * every failure is a result with `ok: false` and a line that says why.
 *
 * The small helpers at the top mirror the private helpers of tools/files.ts,
 * which does not export them; the folder names skipped by the walk are the
 * same list as the one of `list_files`.
 */
import { spawn } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, isAbsolute, join, relative } from "node:path";
import type { Dirent } from "node:fs";
import { isSecretRealPath, SECRET_FILE_GLOBS } from "../command-policy";
import { realRoots, resolveInWorkspace, underRoot } from "../paths";
import type { AgentTool, AgentToolContext, AgentToolDecision, AgentToolResult } from "../types";

/** The characters of one matched line that reach the model before it is cut. */
const LINE_CHARS = 400;
/** The lines shown by default, and the most that max_results allows. */
export const SEARCH_DEFAULT_LINES = 100;
export const SEARCH_MAX_LINES = 500;
/** A file bigger than this is not searched by the walk in JavaScript. */
const FILE_MAX_BYTES = 2 * 1024 * 1024;
/** The bytes inspected when a file is told apart from a binary file. */
const BINARY_PROBE_BYTES = 8_192;
/** The most files one walk gathers, so a huge folder cannot stall the turn. */
const WALK_MAX_FILES = 20_000;

/** The folders a search never enters: the same list as tools/files.ts. */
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

// ---------------------------------------------------------------------------
// Small helpers shared with the tools of files.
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

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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

/** The refusal of a call outside the project that no approval covers. */
function outsideRefusal(given: string): string {
  return `Refused: "${given}" is outside the project folder and the call was not approved.`;
}

// ---------------------------------------------------------------------------
// Arguments of the two tools.
// ---------------------------------------------------------------------------

/** The folder or file to search: the project by default, "" counts as the project. */
function pathArg(args: Record<string, unknown>): ArgResult<string> {
  const raw = args["path"];
  if (raw === undefined) return { ok: true, value: "." };
  if (typeof raw !== "string") {
    return { ok: false, why: `The argument "path" is not a string.` };
  }
  return { ok: true, value: raw.length === 0 ? "." : raw };
}

/** The filter of file names, when the argument is given. */
function globArg(args: Record<string, unknown>): ArgResult<string | undefined> {
  const raw = args["glob"];
  if (raw === undefined) return { ok: true, value: undefined };
  if (typeof raw !== "string" || raw.length === 0) {
    return { ok: false, why: `The argument "glob" is not a string.` };
  }
  return { ok: true, value: raw };
}

/** How many lines to show: 100 by default, at most 500. */
function maxResultsArg(args: Record<string, unknown>): ArgResult<number> {
  const raw = args["max_results"];
  if (raw === undefined) return { ok: true, value: SEARCH_DEFAULT_LINES };
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1) {
    return { ok: false, why: `The argument "max_results" is not a whole number of at least 1.` };
  }
  return { ok: true, value: Math.min(raw, SEARCH_MAX_LINES) };
}

// ---------------------------------------------------------------------------
// The walk in JavaScript.
// ---------------------------------------------------------------------------

/** A file of the walk: its path relative to the search root, and its real path. */
interface WalkedFile {
  rel: string;
  abs: string;
}

/**
 * Fills `out` with the files of the folder: the folders the listing skips
 * are never entered, hidden entries are skipped like ripgrep skips them,
 * and the walk stops at a bound so a huge tree cannot stall. True when the
 * bound was hit, so the caller can say the list is incomplete.
 */
function walkFolder(folder: string, prefix: string, out: WalkedFile[]): boolean {
  let entries: Dirent[];
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    return false; // A folder that cannot be opened is skipped.
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    if (out.length >= WALK_MAX_FILES) return true;
    if (SKIP_FOLDER_NAMES.has(entry.name) || entry.name.startsWith(".")) continue;
    if (entry.isDirectory()) {
      if (walkFolder(join(folder, entry.name), `${prefix}${entry.name}/`, out)) return true;
    } else if (entry.isFile()) {
      out.push({ rel: `${prefix}${entry.name}`, abs: join(folder, entry.name) });
    } else if (entry.isSymbolicLink()) {
      // Ruling P4-e, rule 5: a link is judged on the file it points to. A link
      // to a regular file is walked like that file, and the secret filter then
      // refuses it on its real path; a link to a folder is not followed, so
      // the walk stays bounded.
      try {
        if (statSync(join(folder, entry.name)).isFile()) {
          out.push({ rel: `${prefix}${entry.name}`, abs: join(folder, entry.name) });
        }
      } catch {
        // A broken link is skipped.
      }
    }
  }
  return false;
}

/** The line the walk adds when its bound cut the list, as list_files does. */
function walkCutNote(): string {
  return `(the walk was cut at ${WALK_MAX_FILES} files; the rest was not searched)`;
}

/**
 * The prefix the walk puts before the paths it shows, so it answers like
 * ripgrep does: the folder that was given, as it was given.
 */
function walkPrefix(given: string): string {
  if (given === "." || given === "./" || given.length === 0) return "";
  const cleaned = given.replace(/^\.\//, "").replace(/\/+$/, "");
  return cleaned.length > 0 ? `${cleaned}/` : "";
}

// ---------------------------------------------------------------------------
// Globs.
// ---------------------------------------------------------------------------

/** The index of the brace that closes the one at `start`, or -1. */
function matchingBrace(glob: string, start: number): number {
  let depth = 0;
  for (let i = start; i < glob.length; i++) {
    if (glob[i] === "{") depth += 1;
    else if (glob[i] === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** The alternatives of the inside of a group of braces, on commas at depth 0. */
function braceAlternatives(inner: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const c of inner) {
    if (c === "{") {
      depth += 1;
      current += c;
      continue;
    }
    if (c === "}") {
      depth -= 1;
      current += c;
      continue;
    }
    if (c === "," && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += c;
  }
  parts.push(current);
  return parts;
}

/** The regular-expression source of a glob, braces and stars included. */
function globSource(glob: string): string {
  let source = "";
  let i = 0;
  while (i < glob.length) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        if (glob[i + 2] === "/") {
          source += "(?:.*/)?";
          i += 3;
        } else {
          source += ".*";
          i += 2;
        }
        continue;
      }
      source += "[^/]*";
      i += 1;
      continue;
    }
    if (c === "?") {
      source += "[^/]";
      i += 1;
      continue;
    }
    if (c === "{") {
      const end = matchingBrace(glob, i);
      if (end === -1) {
        source += "\\{";
        i += 1;
        continue;
      }
      const parts = braceAlternatives(glob.slice(i + 1, end)).map((part) => globSource(part));
      source += `(?:${parts.join("|")})`;
      i = end + 1;
      continue;
    }
    source += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    i += 1;
  }
  return source;
}

/**
 * Turns a glob into a regular expression: a star matches a name, a double
 * star followed by a slash matches any depth, a question mark matches one
 * character, a group of braces matches one of its alternatives, the rest is
 * literal.
 */
function globToRegExp(glob: string): RegExp {
  return new RegExp(`^${globSource(glob)}$`);
}

/**
 * Says whether a relative path matches a glob. A glob without a slash is a
 * name: it matches the base name at any depth, like the globs of ripgrep.
 */
function globMatches(rel: string, glob: string): boolean {
  const re = globToRegExp(glob);
  return glob.includes("/") ? re.test(rel) : re.test(basename(rel));
}

// ---------------------------------------------------------------------------
// Running ripgrep.
// ---------------------------------------------------------------------------

interface ProcessOutcome {
  /** The exit code, or null when a signal stopped the process. */
  code: number | null;
  /** True when the signal of the context stopped the process. */
  killed: boolean;
  stdout: string;
  stderr: string;
}

/**
 * Runs a program and gathers both pipes. The signal of the context kills the
 * process, and the listener is always removed before the promise resolves.
 */
function runProcess(
  program: string,
  args: string[],
  cwd: string,
  signal: AbortSignal,
): Promise<ProcessOutcome> {
  return new Promise((resolve) => {
    let killed = false;
    let settled = false;
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let child: ReturnType<typeof spawn>;
    const onAbort = () => {
      killed = true;
      try {
        child.kill("SIGKILL");
      } catch {
        // Already gone.
      }
    };
    try {
      child = spawn(program, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    } catch {
      resolve({ code: -1, killed: false, stdout: "", stderr: "" });
      return;
    }
    child.stdout?.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr?.on("data", (chunk: Buffer) => err.push(chunk));
    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      resolve({
        code,
        killed,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
      });
    };
    if (signal.aborted) {
      onAbort();
    } else {
      signal.addEventListener("abort", onAbort, { once: true });
    }
    child.on("close", (code) => finish(code));
    child.on("error", () => finish(-1));
  });
}

/**
 * The ripgrep of the machine, or null when there is none: an explicit path
 * given by the caller wins, null means the walk in JavaScript.
 */
function findRg(explicit: string | null | undefined): string | null {
  if (explicit === null) return null;
  if (explicit !== undefined && explicit.length > 0) return explicit;
  try {
    return Bun.which("rg");
  } catch {
    return null;
  }
}

/** The lines of ripgrep, with the "./" of the project root taken off. */
function rgLines(stdout: string): string[] {
  return stdout
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => (line.startsWith("./") ? line.slice(2) : line));
}

/** The lines shown to the model, cut to max_results, with a note when cut. */
function cutLines(lines: string[], maxResults: number): string {
  if (lines.length === 0) return "(no match)";
  if (lines.length <= maxResults) return lines.join("\n");
  const shown = lines.slice(0, maxResults);
  return `${shown.join("\n")}\n(the first ${maxResults} matches are shown, ${lines.length - maxResults} more were cut)`;
}

/** The first useful line of a ripgrep error, for the message of a failure. */
function rgErrorLine(stderr: string): string {
  for (const line of stderr.split("\n")) {
    if (line.startsWith("error: ")) return line.slice("error: ".length);
    if (line.startsWith("rg: ")) return line.slice("rg: ".length);
  }
  return stderr.split("\n")[0] ?? "";
}

/** Pushes the negative globs of the files of secrets, after the glob of the caller. */
function secretGlobArgs(args: string[]): void {
  for (const secret of SECRET_FILE_GLOBS) args.push("--glob", `!${secret}`);
}

/** The line naming the error of ripgrep, for a result that keeps its matches. */
function rgErrorNote(stderr: string, what: string): string {
  return `(ripgrep ended with an error: ${rgErrorLine(stderr)}; ${what} above may be incomplete)`;
}

/**
 * Runs ripgrep for grep: the flags of the brief, the glob of the caller
 * first, then the exclusions of the files of secrets and of the folders of
 * no code, which win because ripgrep lets the last glob take precedence.
 */
async function grepWithRg(
  rgPath: string,
  pattern: string,
  given: string,
  glob: string | undefined,
  maxResults: number,
  ctx: AgentToolContext,
): Promise<AgentToolResult> {
  const args = [
    "--line-number",
    "--no-heading",
    "--color",
    "never",
    "--max-columns",
    String(LINE_CHARS),
    "--with-filename",
  ];
  if (glob !== undefined) args.push("--glob", glob);
  secretGlobArgs(args);
  for (const name of SKIP_FOLDER_NAMES) args.push("--glob", `!**/${name}`);
  args.push("--", pattern, given);
  const outcome = await runProcess(rgPath, args, ctx.cwd, ctx.signal);
  if (outcome.killed) {
    return failWhy("grep", "Cancelled: the turn was stopped before the search ended.");
  }
  if (outcome.code === -1) {
    return failWhy("grep", "The search failed: ripgrep could not be started.");
  }
  if (outcome.code === 2) {
    if (/regex|pattern/i.test(outcome.stderr)) {
      return failWhy("grep", `The pattern is not valid: ${rgErrorLine(outcome.stderr)}`);
    }
    // The matches of the files ripgrep could read stay; the error is named.
    const held = rgLines(outcome.stdout);
    return {
      ok: true,
      output: `${cutLines(held, maxResults)}\n${rgErrorNote(outcome.stderr, "the matches")}`,
      summary: `Grepped "${pattern}"`,
    };
  }
  const lines = outcome.code === 0 ? rgLines(outcome.stdout) : [];
  return { ok: true, output: cutLines(lines, maxResults), summary: `Grepped "${pattern}"` };
}

/**
 * Runs ripgrep for glob: the files of the project whose path matches. The
 * path goes after `--` so a folder named like a flag stays a path; the
 * exclusions of the files of secrets and of the folders of no code come
 * after the glob of the caller, which loses against them.
 */
async function globWithRg(
  rgPath: string,
  pattern: string,
  given: string,
  maxResults: number,
  ctx: AgentToolContext,
): Promise<AgentToolResult> {
  const args = ["--files", "--glob", pattern];
  secretGlobArgs(args);
  for (const name of SKIP_FOLDER_NAMES) args.push("--glob", `!**/${name}`);
  args.push("--", given);
  const outcome = await runProcess(rgPath, args, ctx.cwd, ctx.signal);
  if (outcome.killed) {
    return failWhy("glob", "Cancelled: the turn was stopped before the listing ended.");
  }
  if (outcome.code === -1) {
    return failWhy("glob", "The listing failed: ripgrep could not be started.");
  }
  if (outcome.code === 2) {
    const held = rgLines(outcome.stdout);
    if (held.length === 0) {
      return failWhy("glob", `The listing failed: ${rgErrorLine(outcome.stderr)}`);
    }
    // The paths ripgrep could list stay; the error is named.
    return {
      ok: true,
      output: `${cutLines(held, maxResults)}\n${rgErrorNote(outcome.stderr, "the list")}`,
      summary: `Found ${held.length} ${held.length === 1 ? "file" : "files"}`,
    };
  }
  const lines = outcome.code === 0 ? rgLines(outcome.stdout) : [];
  return {
    ok: true,
    output: cutLines(lines, maxResults),
    summary: `Found ${lines.length} ${lines.length === 1 ? "file" : "files"}`,
  };
}

// ---------------------------------------------------------------------------
// The tools.
// ---------------------------------------------------------------------------

function grepTool(rgPath: string | null, credentialFiles: readonly string[], readRoots: readonly string[]): AgentTool {
  return {
    name: "grep",
    description:
      "Searches the project for a text or a regular expression. Lines come as " +
      "path:line:text; at most 100 lines are shown, 500 with max_results. The " +
      "folders that hold no code are skipped.",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "The text or regular expression to find." },
        path: {
          type: "string",
          description: "The folder or file to search, relative to the project folder. The project by default.",
        },
        glob: {
          type: "string",
          description: 'Only the files whose name matches this pattern are searched, like "*.ts".',
        },
        max_results: {
          type: "number",
          description: "How many lines to show, 100 by default, at most 500.",
        },
      },
      required: ["pattern"],
    },
    decide(args, ctx) {
      const pattern = requiredString(args, "pattern", false);
      if (!pattern.ok) return { decision: "deny", reason: pattern.why };
      const glob = globArg(args);
      if (!glob.ok) return { decision: "deny", reason: glob.why };
      const given = pathArg(args);
      if (!given.ok) return { decision: "deny", reason: given.why };
      const resolved = resolveToolPath(given.value, ctx);
      const secret = secretReason(resolved, ctx, credentialFiles);
      if (secret !== null) return { decision: "deny", reason: secret };
      if (!resolved.inside) {
        // A folder ThinnyTT itself briefs the turn from (its base of skills) is searched without asking.
        if (underRoot(resolved.absolute, readRoots)) {
          return { decision: "run", reason: `Searches ${resolved.display} on its own: a folder of ThinnyTT.` };
        }
        return { decision: "ask", reason: `Asks: "${given.value}" searches outside the project folder.` };
      }
      return {
        decision: "run",
        reason: `Searches ${resolved.display === "." ? "the project" : resolved.display} on its own.`,
      };
    },
    async run(args, ctx, approved = false) {
      try {
        const pattern = requiredString(args, "pattern", false);
        if (!pattern.ok) return failWhy("grep", pattern.why);
        const glob = globArg(args);
        if (!glob.ok) return failWhy("grep", glob.why);
        const maxResults = maxResultsArg(args);
        if (!maxResults.ok) return failWhy("grep", maxResults.why);
        const given = pathArg(args);
        if (!given.ok) return failWhy("grep", given.why);
        const resolved = resolveToolPath(given.value, ctx);
        const secret = secretReason(resolved, ctx, credentialFiles);
        if (secret !== null) {
          return failPath("grep", resolved.display, `Refused: ${secret}`);
        }
        if (!resolved.inside && !approved && !underRoot(resolved.absolute, readRoots)) {
          return failPath("grep", resolved.display, outsideRefusal(given.value));
        }
        let stat;
        try {
          stat = statSync(resolved.absolute);
        } catch (error) {
          const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
          return failPath(
            "grep",
            resolved.display,
            missing ? `The folder is not there: ${given.value}.` : `The folder could not be opened: ${messageOf(error)}.`,
          );
        }
        if (!stat.isDirectory() && !stat.isFile()) {
          return failPath("grep", resolved.display, `${resolved.display} is not a folder or a file.`);
        }
        const rg = rgPath;
        if (rg !== null) {
          // Ruling P4-e, rule 5: a single file outside, resolved on its real
          // path, is given to ripgrep by that path, so a link to an ordinary
          // file is read like the file it points to (ripgrep skips a link
          // itself). A folder stays as it was given.
          const searchPath = stat.isFile() && !resolved.inside ? resolved.absolute : given.value;
          return await grepWithRg(rg, pattern.value, searchPath, glob.value, maxResults.value, ctx);
        }
        // The walk in JavaScript: a valid pattern first, then the files.
        let regex: RegExp;
        try {
          regex = new RegExp(pattern.value);
        } catch (error) {
          return failWhy("grep", `The pattern is not valid: ${messageOf(error)}`);
        }
        const files: WalkedFile[] = [];
        let walkCut = false;
        // A single file is shown as it was given; a folder is shown with the
        // path that was given, like ripgrep shows its matches.
        const shown = stat.isFile() ? "" : walkPrefix(given.value);
        if (stat.isFile()) {
          files.push({ rel: given.value, abs: resolved.absolute });
        } else {
          walkCut = walkFolder(resolved.absolute, "", files);
        }
        const lines: string[] = [];
        let stoppedEarly = false;
        for (const file of files) {
          if (lines.length >= maxResults.value) {
            stoppedEarly = true;
            break;
          }
          const rel = `${shown}${file.rel}`;
          if (glob.value !== undefined && !globMatches(rel, glob.value)) continue;
          if (isSecretRealPath(file.abs, ctx.home, credentialFiles).secret) continue;
          let buffer: Buffer;
          try {
            const info = statSync(file.abs);
            if (!info.isFile() || info.size >= FILE_MAX_BYTES) continue;
            buffer = readFileSync(file.abs);
          } catch {
            continue; // A file that cannot be read is skipped.
          }
          if (buffer.subarray(0, BINARY_PROBE_BYTES).includes(0)) continue;
          const rows = buffer.toString("utf8").split("\n");
          if (rows.length > 0 && rows[rows.length - 1] === "") rows.pop();
          for (let i = 0; i < rows.length && lines.length < maxResults.value; i++) {
            if (!regex.test(rows[i])) continue;
            const row = rows[i];
            lines.push(`${rel}:${i + 1}:${row.length > LINE_CHARS ? `${row.slice(0, LINE_CHARS)}...` : row}`);
          }
        }
        let output =
          lines.length === 0
            ? "(no match)"
            : stoppedEarly
              ? `${lines.join("\n")}\n(the first ${maxResults.value} matches are shown, more were cut)`
              : lines.join("\n");
        if (walkCut) output += `\n${walkCutNote()}`;
        return { ok: true, output, summary: `Grepped "${pattern.value}"` };
      } catch (error) {
        return failWhy("grep", `The search failed: ${messageOf(error)}.`);
      }
    },
  };
}

function globTool(rgPath: string | null, credentialFiles: readonly string[], readRoots: readonly string[]): AgentTool {
  return {
    name: "glob",
    description:
      "Lists the files of the project whose path matches a glob, like " +
      '"**/*.ts". A * matches a name, **/ any depth, ? one character. At most ' +
      "100 paths are shown, 500 with max_results.",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "The glob of the paths to list, like \"src/**/*.ts\"." },
        path: {
          type: "string",
          description: "The folder to list, relative to the project folder. The project by default.",
        },
        max_results: {
          type: "number",
          description: "How many paths to show, 100 by default, at most 500.",
        },
      },
      required: ["pattern"],
    },
    decide(args, ctx) {
      const pattern = requiredString(args, "pattern", false);
      if (!pattern.ok) return { decision: "deny", reason: pattern.why };
      const given = pathArg(args);
      if (!given.ok) return { decision: "deny", reason: given.why };
      const resolved = resolveToolPath(given.value, ctx);
      const secret = secretReason(resolved, ctx, credentialFiles);
      if (secret !== null) return { decision: "deny", reason: secret };
      if (!resolved.inside) {
        // A folder ThinnyTT itself briefs the turn from (its base of skills) is listed without asking.
        if (underRoot(resolved.absolute, readRoots)) {
          return { decision: "run", reason: `Lists the files of ${resolved.display} on its own: a folder of ThinnyTT.` };
        }
        return { decision: "ask", reason: `Asks: "${given.value}" lists outside the project folder.` };
      }
      return {
        decision: "run",
        reason: `Lists the files of ${resolved.display === "." ? "the project" : resolved.display} on its own.`,
      };
    },
    async run(args, ctx, approved = false) {
      try {
        const pattern = requiredString(args, "pattern", false);
        if (!pattern.ok) return failWhy("glob", pattern.why);
        const maxResults = maxResultsArg(args);
        if (!maxResults.ok) return failWhy("glob", maxResults.why);
        const given = pathArg(args);
        if (!given.ok) return failWhy("glob", given.why);
        const resolved = resolveToolPath(given.value, ctx);
        const secret = secretReason(resolved, ctx, credentialFiles);
        if (secret !== null) {
          return failPath("glob", resolved.display, `Refused: ${secret}`);
        }
        if (!resolved.inside && !approved && !underRoot(resolved.absolute, readRoots)) {
          return failPath("glob", resolved.display, outsideRefusal(given.value));
        }
        let stat;
        try {
          stat = statSync(resolved.absolute);
        } catch (error) {
          const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
          return failPath(
            "glob",
            resolved.display,
            missing ? `The folder is not there: ${given.value}.` : `The folder could not be opened: ${messageOf(error)}.`,
          );
        }
        if (!stat.isDirectory()) {
          return failPath("glob", resolved.display, `${resolved.display} is not a folder.`);
        }
        const rg = rgPath;
        if (rg !== null) {
          return await globWithRg(rg, pattern.value, given.value, maxResults.value, ctx);
        }
        const files: WalkedFile[] = [];
        const walkCut = walkFolder(resolved.absolute, "", files);
        // The paths are shown with the folder that was given, like ripgrep,
        // and the files of secrets stay out, like ripgrep leaves them out.
        const shown = walkPrefix(given.value);
        const lines = files
          .filter((file) => !isSecretRealPath(file.abs, ctx.home, credentialFiles).secret)
          .map((file) => `${shown}${file.rel}`)
          .filter((rel) => globMatches(rel, pattern.value));
        let output = cutLines(lines, maxResults.value);
        if (walkCut) output += `\n${walkCutNote()}`;
        return {
          ok: true,
          output,
          summary: `Found ${lines.length} ${lines.length === 1 ? "file" : "files"}`,
        };
      } catch (error) {
        return failWhy("glob", `The listing failed: ${messageOf(error)}.`);
      }
    },
  };
}

/**
 * The two tools of search: grep and glob. `credentialFiles` is the list of the files of
 * credentials the agents keep, answered by their adapters: a path on it is denied before any
 * question of the outside, so no approval can open it. `readRoots` names folders outside the
 * project that are searched without asking: those ThinnyTT itself briefs the turn from.
 */
export function createSearchTools(options: { rgPath?: string | null; credentialFiles?: readonly string[]; readRoots?: readonly string[] } = {}): AgentTool[] {
  const rgPath = findRg(options.rgPath);
  const credentialFiles = options.credentialFiles ?? [];
  const readRoots = realRoots(options.readRoots ?? []);
  return [grepTool(rgPath, credentialFiles, readRoots), globTool(rgPath, credentialFiles, readRoots)];
}
