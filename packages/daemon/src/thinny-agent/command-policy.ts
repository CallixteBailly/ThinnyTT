import { readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

// The three possible outcomes for a shell command before it runs.
export type CommandClass = "safe" | "ask" | "deny";

export interface CommandVerdict {
  decision: CommandClass;
  reason: string;
}

// ---------------------------------------------------------------------------
// Tokenizer: one pass over the string, emitting words, operators, redirects
// and sub-commands. Quotes: single quotes keep everything; double quotes keep
// spaces and operators; a backslash escapes the next character. A backtick or
// "$(" opens a sub-command that is cut out of the stream.
// ---------------------------------------------------------------------------

type RedirectOp = ">" | ">>" | "<>";

interface Word {
  text: string;
  // True when at least one character of the word came from outside quotes.
  // Only quoted-sensitive checks use it (shell assignments, glob stars).
  hadUnquoted: boolean;
  // True when the word holds a wildcard character (*, ? or [) that entered it
  // unquoted and unescaped: only such a word is a pattern the shell expands.
  // A wildcard in quotes or after a backslash is a literal name.
  hasUnquotedGlob: boolean;
}

type Token =
  | { kind: "word"; word: Word }
  | { kind: "op"; text: string }
  | { kind: "redir"; op: RedirectOp }
  | { kind: "sub"; text: string };

const OPERATOR_CHARS = new Set([";", "&", "|", "(", ")", "\n"]);
const WORD_BOUNDARY_CHARS = new Set([";", "&", "|", "(", ")", "<", ">", "\n"]);

function isSpaceChar(c: string): boolean {
  return c === " " || c === "\t" || c === "\r";
}

interface ScanResult {
  text: string;
  end: number;
}

// Scans from "$(" to the matching ")", keeping quotes and backticks balanced.
function scanSubCommand(input: string, start: number): ScanResult | null {
  let i = start + 2;
  const begin = i;
  let depth = 1;
  while (i < input.length) {
    const c = input[i];
    if (c === "\\") {
      i += 2;
      continue;
    }
    if (c === "'") {
      const end = input.indexOf("'", i + 1);
      if (end < 0) return null;
      i = end + 1;
      continue;
    }
    if (c === '"') {
      i += 1;
      while (i < input.length) {
        if (input[i] === "\\") {
          i += 2;
          continue;
        }
        if (input[i] === '"') break;
        i += 1;
      }
      if (i >= input.length) return null;
      i += 1;
      continue;
    }
    if (c === "`") {
      const sub = scanBacktick(input, i);
      if (sub === null) return null;
      i = sub.end;
      continue;
    }
    if (c === "(") {
      depth += 1;
      i += 1;
      continue;
    }
    if (c === ")") {
      depth -= 1;
      if (depth === 0) return { text: input.slice(begin, i), end: i + 1 };
      i += 1;
      continue;
    }
    i += 1;
  }
  return null;
}

// Scans from an opening backtick to the closing one.
function scanBacktick(input: string, start: number): ScanResult | null {
  let i = start + 1;
  const begin = i;
  while (i < input.length) {
    const c = input[i];
    if (c === "\\") {
      i += 2;
      continue;
    }
    if (c === "`") return { text: input.slice(begin, i), end: i + 1 };
    i += 1;
  }
  return null;
}

interface TokenizeResult {
  tokens: Token[];
  unreadable: boolean;
}

function tokenize(input: string): TokenizeResult {
  const tokens: Token[] = [];
  let word = "";
  let hadUnquoted = false;
  let hasUnquotedGlob = false;
  let inWord = false;
  let i = 0;
  let unreadable = false;

  const flush = (): void => {
    if (inWord) {
      tokens.push({ kind: "word", word: { text: word, hadUnquoted, hasUnquotedGlob } });
      word = "";
      hadUnquoted = false;
      hasUnquotedGlob = false;
      inWord = false;
    }
  };

  const pushSub = (sub: ScanResult): void => {
    flush();
    tokens.push({ kind: "sub", text: sub.text });
    i = sub.end;
  };

  while (i < input.length) {
    const c = input[i];
    if (c === "\\") {
      const next = input[i + 1];
      if (next === undefined) {
        unreadable = true;
        break;
      }
      word += next;
      hadUnquoted = true;
      inWord = true;
      i += 2;
      continue;
    }
    if (c === "'") {
      const end = input.indexOf("'", i + 1);
      if (end < 0) {
        unreadable = true;
        break;
      }
      word += input.slice(i + 1, end);
      inWord = true;
      i = end + 1;
      continue;
    }
    if (c === '"') {
      i += 1;
      let closed = false;
      while (i < input.length) {
        const d = input[i];
        if (d === "\\") {
          const n = input[i + 1];
          if (n === undefined) {
            i += 1;
            break;
          }
          word += n;
          inWord = true;
          i += 2;
          continue;
        }
        if (d === '"') {
          closed = true;
          i += 1;
          break;
        }
        if (d === "$" && input[i + 1] === "(") {
          const sub = scanSubCommand(input, i);
          if (sub === null) {
            unreadable = true;
            break;
          }
          pushSub(sub);
          continue;
        }
        if (d === "`") {
          const sub = scanBacktick(input, i);
          if (sub === null) {
            unreadable = true;
            break;
          }
          pushSub(sub);
          continue;
        }
        word += d;
        inWord = true;
        i += 1;
      }
      if (!closed) {
        unreadable = true;
        break;
      }
      continue;
    }
    if (c === "`") {
      const sub = scanBacktick(input, i);
      if (sub === null) {
        unreadable = true;
        break;
      }
      pushSub(sub);
      continue;
    }
    if (c === "$" && input[i + 1] === "(") {
      const sub = scanSubCommand(input, i);
      if (sub === null) {
        unreadable = true;
        break;
      }
      pushSub(sub);
      continue;
    }
    if (isSpaceChar(c)) {
      flush();
      i += 1;
      continue;
    }
    if (c === "\n") {
      flush();
      tokens.push({ kind: "op", text: "\n" });
      i += 1;
      continue;
    }
    if (c === ";") {
      flush();
      tokens.push({ kind: "op", text: ";" });
      i += 1;
      continue;
    }
    if (c === "&") {
      flush();
      if (input[i + 1] === "&") {
        tokens.push({ kind: "op", text: "&&" });
        i += 2;
      } else {
        tokens.push({ kind: "op", text: "&" });
        i += 1;
      }
      continue;
    }
    if (c === "|") {
      flush();
      if (input[i + 1] === "|") {
        tokens.push({ kind: "op", text: "||" });
        i += 2;
      } else {
        tokens.push({ kind: "op", text: "|" });
        i += 1;
      }
      continue;
    }
    if (c === "(" || c === ")") {
      flush();
      tokens.push({ kind: "op", text: c });
      i += 1;
      continue;
    }
    if (c === ">") {
      flush();
      let op: RedirectOp = ">";
      if (input[i + 1] === ">") {
        op = ">>";
        i += 2;
      } else if (input[i + 1] === "<") {
        op = "<>";
        i += 2;
      } else {
        i += 1;
      }
      tokens.push({ kind: "redir", op });
      continue;
    }
    if (c === "{" || c === "}") {
      // A brace is an operator only when it stands alone; "{}" stays a word.
      const prev = i > 0 ? input[i - 1] : undefined;
      const next = input[i + 1];
      const prevBoundary =
        prev === undefined || isSpaceChar(prev) || WORD_BOUNDARY_CHARS.has(prev);
      const nextBoundary =
        next === undefined || isSpaceChar(next) || WORD_BOUNDARY_CHARS.has(next);
      if (prevBoundary && nextBoundary) {
        flush();
        tokens.push({ kind: "op", text: c });
        i += 1;
        continue;
      }
      word += c;
      hadUnquoted = true;
      if (GLOB_CHARS_RE.test(c)) hasUnquotedGlob = true;
      inWord = true;
      i += 1;
      continue;
    }
    word += c;
    hadUnquoted = true;
    if (GLOB_CHARS_RE.test(c)) hasUnquotedGlob = true;
    inWord = true;
    i += 1;
  }
  if (unreadable) return { tokens: [], unreadable: true };
  flush();
  return { tokens, unreadable: false };
}

// ---------------------------------------------------------------------------
// Parser: split the token stream into pieces at the operators, attach redirect
// targets to their piece, and collect the sub-commands cut out of the stream.
// ---------------------------------------------------------------------------

const PIECE_OPS = new Set([";", "&&", "||", "|", "&", "\n", "(", ")", "{", "}"]);

interface Redirect {
  op: RedirectOp;
  target: string;
}

interface Piece {
  words: Word[];
  redirects: Redirect[];
}

interface ParseResult {
  pieces: Piece[];
  subcommands: string[];
  malformed: boolean;
  unbalanced: boolean;
}

function parseTokens(tokens: Token[]): ParseResult {
  const pieces: Piece[] = [];
  const subcommands: string[] = [];
  let current: Piece = { words: [], redirects: [] };
  let pendingRedir: RedirectOp | null = null;
  let malformed = false;
  let depth = 0;

  const flushPiece = (): void => {
    if (current.words.length > 0 || current.redirects.length > 0) {
      pieces.push(current);
    }
    current = { words: [], redirects: [] };
  };

  for (let idx = 0; idx < tokens.length; idx++) {
    const tok = tokens[idx];
    if (tok.kind === "word") {
      if (pendingRedir !== null) {
        current.redirects.push({ op: pendingRedir, target: tok.word.text });
        pendingRedir = null;
      } else {
        current.words.push(tok.word);
      }
      continue;
    }
    if (tok.kind === "redir") {
      if (pendingRedir !== null) malformed = true;
      pendingRedir = tok.op;
      continue;
    }
    if (tok.kind === "sub") {
      subcommands.push(tok.text);
      if (pendingRedir !== null) {
        malformed = true;
        pendingRedir = null;
      } else {
        // The shell expands the substitution into a real argument, so the
        // piece keeps a sentinel word: no argument of the program is lost,
        // and a writer whose argument holds it asks instead of passing.
        current.words.push({ text: "$( ... )", hadUnquoted: true, hasUnquotedGlob: false });
      }
      continue;
    }
    // Operator.
    if (tok.text === "(") depth += 1;
    if (tok.text === ")") depth -= 1;
    if (pendingRedir !== null) {
      const next = tokens[idx + 1];
      // A file-descriptor duplication like "2>&1" consumes "&" and a word.
      if (tok.text === "&" && next !== undefined && next.kind === "word") {
        idx += 1;
        pendingRedir = null;
        continue;
      }
      malformed = true;
      pendingRedir = null;
    }
    if (PIECE_OPS.has(tok.text)) flushPiece();
  }
  if (pendingRedir !== null) malformed = true;
  flushPiece();
  return { pieces, subcommands, malformed, unbalanced: depth !== 0 };
}

// ---------------------------------------------------------------------------
// Tables.
// ---------------------------------------------------------------------------

const DENY_PROGRAMS = new Set([
  "sudo",
  "su",
  "doas",
  "shutdown",
  "reboot",
  "halt",
  "poweroff",
  "diskutil",
  "dd",
  "mkfs",
  "mkfs.apfs",
  "newfs_apfs",
  "fdisk",
  "security",
  "csrutil",
  "spctl",
  "softwareupdate",
  "systemsetup",
  "nvram",
  "installer",
]);

const LAUNCHCTL_DENY_SUBS = new Set(["remove", "unload", "bootstrap", "bootout"]);

// Programs that always ask, whatever their arguments.
const ALWAYS_ASK = new Map<string, string>([
  ["ps", 'Asks: "ps" inspects the whole system.'],
  ["kill", 'Asks: "kill" stops a process.'],
  ["pkill", 'Asks: "pkill" stops processes.'],
  ["killall", 'Asks: "killall" stops processes.'],
  ["open", 'Asks: "open" acts on the desktop.'],
  ["osascript", 'Asks: "osascript" runs scripts on the system.'],
  ["defaults", 'Asks: "defaults" changes system preferences.'],
  ["launchctl", 'Asks: "launchctl" manages system services.'],
  ["curl", 'Asks: "curl" reaches the network.'],
  ["wget", 'Asks: "wget" reaches the network.'],
  ["http", 'Asks: "http" reaches the network.'],
  ["https", 'Asks: "https" reaches the network.'],
  ["nc", 'Asks: "nc" opens network connections.'],
  ["netcat", 'Asks: "netcat" opens network connections.'],
  ["ssh", 'Asks: "ssh" connects to another machine.'],
  ["scp", 'Asks: "scp" connects to another machine.'],
  ["sftp", 'Asks: "sftp" connects to another machine.'],
  ["rsync", 'Asks: "rsync" transfers files outside the project.'],
  ["ftp", 'Asks: "ftp" reaches the network.'],
  ["telnet", 'Asks: "telnet" reaches the network.'],
  ["brew", 'Asks: "brew" installs software.'],
  ["port", 'Asks: "port" installs software.'],
  ["mas", 'Asks: "mas" installs software.'],
  ["gh", 'Asks: "gh" talks to a remote service.'],
  ["docker", 'Asks: "docker" manages remote containers.'],
  ["kubectl", 'Asks: "kubectl" manages remote clusters.'],
  ["terraform", 'Asks: "terraform" manages remote infrastructure.'],
  ["aws", 'Asks: "aws" manages remote infrastructure.'],
  ["gcloud", 'Asks: "gcloud" manages remote infrastructure.'],
  ["az", 'Asks: "az" manages remote infrastructure.'],
  ["npx", 'Asks: "npx" downloads and runs a package.'],
  ["bunx", 'Asks: "bunx" downloads and runs a package.'],
  ["sqlite3", 'Asks: "sqlite3" opens a database.'],
  ["tmux", 'Asks: "tmux" manages terminal sessions.'],
  ["screen", 'Asks: "screen" manages terminal sessions.'],
  ["say", 'Asks: "say" speaks on the machine.'],
  ["afplay", 'Asks: "afplay" plays audio.'],
  ["screencapture", 'Asks: "screencapture" takes a screenshot.'],
  ["caffeinate", 'Asks: "caffeinate" keeps the machine awake.'],
  ["openssl", 'Asks: "openssl" handles keys and certificates.'],
  ["source", 'Asks: "source" runs a script in this shell.'],
  [".", 'Asks: "." runs a script in this shell.'],
  ["export", 'Asks: "export" changes the environment.'],
]);

const SAFE_PROGRAMS = new Set([
  "ls", "cat", "head", "tail", "less", "more", "wc", "pwd", "echo", "printf",
  "grep", "egrep", "fgrep", "rg", "ag", "fd", "tree", "stat", "file", "du",
  "df", "which", "whereis", "type", "whoami", "date", "uname", "sw_vers",
  "true", "false", "test", "[", "sort", "uniq", "cut", "awk", "tr", "diff",
  "basename", "dirname", "realpath", "find", "seq", "jq", "yq", "md5",
  "md5sum", "shasum", "base64", "xxd", "hexdump", "plutil", "codesign",
  "xattr", "bun", "npm", "pnpm", "yarn", "node", "deno", "python", "python3",
  "pip", "pip3", "uv", "poetry", "cargo", "rustc", "go", "make", "cmake",
  "ninja", "tsc", "swift", "xcodebuild", "xcrun", "gem", "bundle", "javac",
  "java", "gradle", "mvn", "dotnet", "php", "ruby", "perl", "lua", "git",
  "cp", "mv", "rm", "rmdir", "mkdir", "touch", "tee", "ln", "chmod", "chown",
  "sed", "tar", "zip", "unzip", "gunzip", "gzip", "cd", "pushd", "popd",
  "jar", "zstd", "xz", "bzip2", "zipnote",
  "sleep", "wait", "exit", "yes",
]);

const WRITERS = new Set([
  "cp", "mv", "rm", "rmdir", "mkdir", "touch", "tee", "ln", "truncate",
  "install", "ditto", "rsync", "unzip", "chmod", "chown",
]);

// Writers that touch every argument they get: one outside makes the piece ask.
const ARG_WRITERS = new Set(["gzip", "gunzip", "zstd", "xz", "bzip2", "zipnote"]);

// Writers whose destination is the last argument; the others write to every
// argument.
const WRITER_DEST_LAST = new Set(["cp", "mv", "rsync", "install", "ditto"]);

// Options that are never paths, except the argument that follows them, which
// is a destination for a writer.
const OUTPUT_FLAGS = new Set(["-o", "--output", "-f", "--file", "--out"]);

const ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;
const BENIGN_ASSIGNMENTS = new Set(["LANG", "LC_ALL", "LC_CTYPE", "TERM", "TZ"]);

// A word that is nothing but a variable reference cannot be read with
// certainty: no literal path segment is visible. The special parameters of
// the shell (a digit, @, *, #, ?, !, $, -) count too, with or without braces.
const VARIABLE_ALONE_RE = /^\$\{?(?:[A-Za-z_][A-Za-z0-9_]*|[0-9]+|[@*#?!$-])\}?$/;

// ---------------------------------------------------------------------------
// Path helpers. The function must never throw on a path.
// ---------------------------------------------------------------------------

function expandTilde(word: string, home: string): string {
  if (word === "~") return home;
  if (word.startsWith("~/")) return home + word.slice(1);
  return word;
}

function normalizePosixPath(p: string): string {
  const absolute = p.startsWith("/");
  const segments = p.split("/");
  const out: string[] = [];
  for (const segment of segments) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (out.length > 0) out.pop();
      continue;
    }
    out.push(segment);
  }
  const joined = out.join("/");
  return absolute ? "/" + joined : joined;
}

interface PathDetails {
  // The resolved path: the realpath of the deepest existing ancestor plus the
  // remaining segments.
  path: string;
  // The realpath of the deepest existing ancestor.
  existing: string;
}

function resolvePathDetails(combined: string): PathDetails {
  const normalized = normalizePosixPath(combined);
  if (normalized.length === 0 || normalized === "/") {
    return { path: "/", existing: "/" };
  }
  try {
    const real = realpathSync(normalized);
    return { path: real, existing: real };
  } catch {
    // Not found: walk up to the deepest existing part.
  }
  const parts = normalized.split("/").filter((s) => s.length > 0);
  for (let i = parts.length; i >= 1; i--) {
    const prefix = "/" + parts.slice(0, i).join("/");
    try {
      const real = realpathSync(prefix);
      const rest = parts.slice(i);
      return { path: rest.length > 0 ? join(real, ...rest) : real, existing: real };
    } catch {
      // Keep walking up.
    }
  }
  return { path: normalized, existing: "/" };
}

function resolvePathWord(word: string, folder: string, home: string): string {
  const expanded = expandTilde(word, home);
  const combined = expanded.startsWith("/") ? expanded : join(folder, expanded);
  return resolvePathDetails(combined).path;
}

function isInside(path: string, project: string): boolean {
  if (path === project) return true;
  const prefix = project.endsWith("/") ? project : project + "/";
  return path.startsWith(prefix);
}

// ---------------------------------------------------------------------------
// Word helpers.
// ---------------------------------------------------------------------------

function isAssignmentWord(w: Word): boolean {
  return w.hadUnquoted && ASSIGNMENT_RE.test(w.text);
}

// First word that is not an option, honouring the "--" end-of-options marker.
function indexOfFirstNonOption(args: Word[]): number {
  let endOfOptions = false;
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    if (!endOfOptions) {
      if (w.text === "--") {
        endOfOptions = true;
        continue;
      }
      if (w.text.startsWith("-")) continue;
    }
    return i;
  }
  return -1;
}

function firstNonOptionArg(args: Word[]): Word | null {
  const idx = indexOfFirstNonOption(args);
  return idx >= 0 ? args[idx] : null;
}

function nonOptionArgs(args: Word[]): Word[] {
  const idx = indexOfFirstNonOption(args);
  if (idx < 0) return [];
  const out: Word[] = [];
  let endOfOptions = false;
  for (let i = idx; i < args.length; i++) {
    const w = args[i];
    if (!endOfOptions) {
      if (w.text === "--") {
        endOfOptions = true;
        continue;
      }
      if (w.text.startsWith("-")) continue;
    }
    out.push(w);
  }
  return out;
}

// Operands of a piece, plus the arguments that follow an output option, which
// are destinations for a writer.
function splitOperands(args: Word[]): { operands: Word[]; outputTargets: Word[] } {
  const operands: Word[] = [];
  const outputTargets: Word[] = [];
  let endOfOptions = false;
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    if (!endOfOptions) {
      if (w.text === "--") {
        endOfOptions = true;
        continue;
      }
      if (w.text.startsWith("-")) {
        const next: Word | undefined = args[i + 1];
        if (OUTPUT_FLAGS.has(w.text) && next !== undefined) {
          outputTargets.push(next);
          i += 1;
        }
        continue;
      }
    }
    operands.push(w);
  }
  return { operands, outputTargets };
}

function hasExactFlag(args: Word[], flags: string[]): boolean {
  return args.some((w) => flags.includes(w.text));
}

function hasFlagName(args: Word[], name: string): boolean {
  return args.some((w) => w.text === name || w.text.startsWith(name + "="));
}

function isShortFlagWith(args: Word[], chars: string): boolean {
  return args.some((w) => {
    if (!w.text.startsWith("-") || w.text.startsWith("--") || w.text.length < 2) return false;
    const letters = w.text.slice(1);
    return letters.split("").some((c) => chars.includes(c));
  });
}

function hasLongFlag(args: Word[], name: string): boolean {
  return args.some((w) => w.text === name || w.text.startsWith(name + "="));
}

// ---------------------------------------------------------------------------
// Rule 1: the wrappers. Their held text is classified as a command of its own.
// ---------------------------------------------------------------------------

interface WrapperInfo {
  // The literal text it holds, or null when it is missing or a variable.
  text: string | null;
  // The folder the held text runs in, when it differs from the piece folder.
  folder?: string;
}

function detectWrapper(
  program: string | null,
  args: Word[],
  folder: string,
  home: string
): WrapperInfo | null {
  if (program === null) return null;
  if (program === "sh" || program === "bash" || program === "zsh") {
    const idx = args.findIndex((w) => w.text === "-c");
    if (idx < 0) return null;
    const textWord: Word | undefined = args[idx + 1];
    if (textWord === undefined || textWord.text.startsWith("$")) {
      return { text: null };
    }
    return { text: textWord.text };
  }
  if (program === "eval" || program === "exec") {
    // Every argument belongs to the held command.
    if (args.length === 0 || args[0].text.startsWith("$")) return { text: null };
    return { text: args.map((w) => w.text).join(" ") };
  }
  if (program === "xargs" || program === "command" || program === "time" || program === "nohup") {
    // These take options of their own before the held command.
    const idx = indexOfFirstNonOption(args);
    if (idx < 0 || args[idx].text.startsWith("$")) return { text: null };
    return { text: args.slice(idx).map((w) => w.text).join(" ") };
  }
  if (program === "env") {
    const words = envCommandWords(args);
    if (words.length === 0) return null; // env alone falls to the ask table.
    if (words[0].text.startsWith("$")) return { text: null };
    return { text: words.map((w) => w.text).join(" ") };
  }
  if (program === "find") {
    const idx = args.findIndex(
      (w) => w.text === "-exec" || w.text === "-execdir" || w.text === "-ok"
    );
    if (idx < 0) return null;
    const textWords: Word[] = [];
    for (let i = idx + 1; i < args.length; i++) {
      const w = args[i];
      if (w.text === ";" || w.text === "+") break;
      textWords.push(w);
    }
    if (textWords.length === 0 || textWords[0].text.startsWith("$")) {
      return { text: null };
    }
    // "{}" reads as a path inside the folder where the search starts.
    const start = firstNonOptionArg(args.slice(0, idx));
    const baseFolder = start !== null ? resolvePathWord(start.text, folder, home) : folder;
    return { text: textWords.map((w) => w.text).join(" "), folder: baseFolder };
  }
  return null;
}

// Words of the command an "env" would run: after its options and assignments.
function envCommandWords(args: Word[]): Word[] {
  const out: Word[] = [];
  let endOfOptions = false;
  let sawCommand = false;
  for (const w of args) {
    if (!sawCommand) {
      if (!endOfOptions) {
        if (w.text === "--") {
          endOfOptions = true;
          continue;
        }
        if (w.text.startsWith("-")) continue;
      }
      if (ASSIGNMENT_RE.test(w.text)) continue;
      sawCommand = true;
    }
    out.push(w);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Ruling P4-f: a substitution is judged by what it can name.
// ---------------------------------------------------------------------------

// The programs that read, copy, archive or send what their arguments name: a
// substitution among their arguments lists files the command would read,
// copy, archive or send, and asks.
const SUB_READER_PROGRAMS = new Set([
  "cat", "less", "more", "head", "tail", "tac", "nl",
  "grep", "egrep", "fgrep", "rg", "ag", "awk", "gawk", "sed", "sort", "uniq", "cut",
  "wc", "diff", "cmp", "jq", "yq", "od", "strings", "xxd", "hexdump", "base64",
  "md5", "md5sum", "shasum", "file",
  "cp", "mv", "ln", "install", "ditto", "rsync",
  "tar", "zip", "unzip", "gzip", "gunzip", "bzip2", "xz", "zstd", "jar",
  "open", "scp", "sftp", "nc", "netcat",
  "sh", "bash", "zsh", "python", "python3", "node", "ruby", "perl", "php", "lua",
]);

// The words of control that stand before the program of a piece; the program
// of a condition or of a loop body is the word after them.
const CONTROL_WORDS = new Set(["if", "while", "until", "elif", "then", "do", "else", "!"]);

/**
 * The verdict a substitution adds to its piece. The inner command was already
 * classified on its own (its verdict is merged by the parser); this judges the
 * shape: a substitution among the arguments of a program that reads, copies,
 * archives or sends asks, because what the substitution lists would then be
 * read, copied, archived or sent. A substitution in an assignment value, in
 * the arguments of cd, echo, printf, a test, the list of a `for`, the
 * condition of a `while` whose program judges nothing, or the message of a
 * commit, keeps the verdict of the command. For git, a substitution in any
 * word beyond the message of a commit asks: the subcommands take pathspecs.
 */
function substitutionVerdict(words: Word[]): CommandVerdict | null {
  // The list of a `for` keeps the verdict of the command.
  if (words.length > 0 && words[0].text === "for") return null;
  let program: string | null = null;
  let programIndex = -1;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (isAssignmentWord(w) || CONTROL_WORDS.has(w.text) || w.text.startsWith("-")) continue;
    program = w.text;
    programIndex = i;
    break;
  }
  let afterAssignment = false;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!w.text.startsWith("$(")) {
      afterAssignment = isAssignmentWord(w);
      continue;
    }
    // A substitution that is the value of an assignment: the rule of the
    // assignments governs the name, the substitution adds nothing.
    if (afterAssignment) {
      afterAssignment = isAssignmentWord(w);
      continue;
    }
    if (program === "git") {
      // The message of a commit: the words before the substitution name it.
      const before = words.slice(programIndex + 1, i);
      if (before.some((f) => f.text === "-m" || f.text.startsWith("--message") || /^-[^-]*m/.test(f.text))) {
        afterAssignment = false;
        continue;
      }
      return { decision: "ask", reason: 'Asks: "git" acts on what the substitution lists.' };
    }
    if (program !== null && SUB_READER_PROGRAMS.has(program)) {
      return { decision: "ask", reason: `Asks: "${program}" acts on what the substitution lists.` };
    }
    // Anywhere else the substitution keeps the verdict of the command.
    afterAssignment = false;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Rule 3: the table of refusals.
// ---------------------------------------------------------------------------

function isRecursiveFlag(args: Word[], letters: string): boolean {
  return (
    isShortFlagWith(args, letters) ||
    args.some((w) => w.text === "--recursive")
  );
}

function rmProtectedTarget(
  args: Word[],
  folder: string,
  project: string,
  home: string
): boolean {
  const targets = nonOptionArgs(args);
  const parent = dirname(project);
  const protectedPaths = ["/", home, project, parent];
  for (const w of targets) {
    // A bare star deletes everything in the folder.
    if (w.text === "*" && w.hadUnquoted) return true;
    const isGlob = w.hadUnquoted && w.text.includes("*");
    const expanded = expandTilde(w.text, home);
    const details = resolvePathDetails(expanded.startsWith("/") ? expanded : join(folder, expanded));
    if (protectedPaths.includes(details.path)) return true;
    // A glob expands onto the folder that exists, so compare that too.
    if (isGlob && protectedPaths.includes(details.existing)) return true;
  }
  return false;
}

// Ruling P4-e, rule 4: the programs that copy or link. A file of secrets as a
// source (or as the target a link points at) is refused, never a question:
// the copy would be read afterwards without a question.
const COPY_LINK_PROGRAMS = new Set(["cp", "mv", "ln", "install", "rsync", "ditto"]);

function copyLinkVerdict(
  program: string,
  args: Word[],
  folder: string,
  home: string,
  credentialFiles: readonly string[]
): CommandVerdict | null {
  if (!COPY_LINK_PROGRAMS.has(program)) return null;
  const verb = program === "ln" ? "links" : program === "mv" ? "moves" : "copies";
  for (const w of nonOptionArgs(args)) {
    if (w.text.startsWith("-") || w.text.startsWith("$(") || VARIABLE_ALONE_RE.test(w.text)) continue;
    if (!wordSecretReason(w.text, folder, home, credentialFiles)) continue;
    const name = basename(expandHomePrefix(w.text, home) ?? w.text);
    return { decision: "deny", reason: `Refused: the command ${verb} a file of secrets: ${name}.` };
  }
  return null;
}

function denyVerdict(
  program: string,
  args: Word[],
  folder: string,
  project: string,
  home: string,
  credentialFiles: readonly string[]
): CommandVerdict | null {
  if (DENY_PROGRAMS.has(program)) {
    return { decision: "deny", reason: `Refused: "${program}" is never run.` };
  }
  if (program === "tmutil" && args.some((w) => w.text === "delete")) {
    return { decision: "deny", reason: 'Refused: "tmutil delete" is never run.' };
  }
  if (program === "crontab" && args.some((w) => w.text === "-r")) {
    return { decision: "deny", reason: 'Refused: "crontab -r" is never run.' };
  }
  if (program === "launchctl" && args.some((w) => LAUNCHCTL_DENY_SUBS.has(w.text))) {
    return { decision: "deny", reason: 'Refused: "launchctl" never removes or unloads services.' };
  }
  if (program === "rm" && isRecursiveFlag(args, "rR")) {
    if (rmProtectedTarget(args, folder, project, home)) {
      return { decision: "deny", reason: 'Refused: "rm -rf" targets a protected path.' };
    }
  }
  return copyLinkVerdict(program, args, folder, home, credentialFiles);
}

// ---------------------------------------------------------------------------
// Rule 4: the table of questions.
// ---------------------------------------------------------------------------

function subAskVerdict(program: string, args: Word[], subs: string[]): CommandVerdict | null {
  const idx = indexOfFirstNonOption(args);
  if (idx < 0) return null;
  const sub = args[idx].text;
  if (!subs.includes(sub)) return null;
  return {
    decision: "ask",
    reason: `Asks: "${program} ${sub}" installs or removes software.`,
  };
}

function bunAskVerdict(args: Word[]): CommandVerdict | null {
  const idx = indexOfFirstNonOption(args);
  if (idx < 0) return null;
  const sub = args[idx].text;
  if (sub === "install") {
    // "bun install" alone is fine; a name means new software.
    const named = nonOptionArgs(args.slice(idx + 1)).filter((w) => !ASSIGNMENT_RE.test(w.text));
    if (named.length > 0) {
      return { decision: "ask", reason: 'Asks: "bun install <name>" installs software.' };
    }
    return null;
  }
  if (["add", "remove", "publish", "x", "e", "eval"].includes(sub)) {
    return { decision: "ask", reason: `Asks: "bun ${sub}" installs or runs outside code.` };
  }
  return null;
}

const GIT_ALWAYS_ASK_SUBS = new Set(["filter-branch", "update-ref", "gc", "prune", "submodule"]);

/**
 * Ruling P4-h: the verdict for the shapes of the history. A path after
 * `<rev>:` in an argument of show, cat-file or grep names a file of the tree
 * at that revision, and asks when it names a file of secrets; a grep in a
 * whole tree at a revision asks. A search of the working tree keeps the
 * verdict of today. Null for everything else.
 */
function gitHistoryVerdict(sub: string, rest: Word[]): CommandVerdict | null {
  let seenPattern = false;
  let seenSeparator = false;
  for (const w of rest) {
    if (w.text === "--") {
      seenSeparator = true;
      continue;
    }
    if (w.text.startsWith("-")) continue;
    // A path after `<rev>:` is judged as a path, whatever stands around it.
    const colon = w.text.indexOf(":");
    if (colon > 0 && colon < w.text.length - 1) {
      const path = w.text.slice(colon + 1);
      const pathSegments = path.split("/");
      if (isSecretBasename(basename(path)) || pathSegments.some((s) => SECRET_SEGMENTS.has(s))) {
        return { decision: "ask", reason: `Asks: "git ${sub}" reads a file of secrets from the history: ${path}.` };
      }
    }
    if (sub !== "grep" || seenSeparator) continue;
    if (!seenPattern) {
      seenPattern = true;
      continue;
    }
    // A second operand of a grep before a separator is a revision: the search
    // runs in a whole tree of the history.
    return { decision: "ask", reason: 'Asks: "git grep" searches a tree of the history, which may hold a file of secrets.' };
  }
  return null;
}

// "git remote" reads nothing and writes nothing on its own: alone, with -v or
// --verbose, and under its reads (show, get-url) it only lists or answers. It
// asks when a sub-command changes the remote configuration, or when an option
// that changes something stands anywhere on the line.
const GIT_REMOTE_MUTATING_SUBS = new Set(["add", "remove", "rm", "set-url", "rename", "prune", "update"]);
const GIT_REMOTE_MUTATING_FLAGS = ["-d", "--delete", "-t", "--track", "-m", "--master", "--set-head"];

function gitRemoteVerdict(rest: Word[]): CommandVerdict | null {
  const next = indexOfFirstNonOption(rest);
  const name = next >= 0 ? rest[next].text : null;
  if (name !== null && GIT_REMOTE_MUTATING_SUBS.has(name)) {
    return { decision: "ask", reason: 'Asks: "git remote" changes remote configuration.' };
  }
  if (hasExactFlag(rest, GIT_REMOTE_MUTATING_FLAGS)) {
    return { decision: "ask", reason: 'Asks: "git remote" changes remote configuration.' };
  }
  return null;
}

function gitAskVerdict(args: Word[]): CommandVerdict | null {
  const idx = indexOfFirstNonOption(args);
  if (idx < 0) return null;
  const sub = args[idx].text;
  const rest = args.slice(idx + 1);
  const ask = (reason: string): CommandVerdict => ({ decision: "ask", reason });
  if (sub === "push") return ask('Asks: "git push" publishes outside the project.');
  if (sub === "fetch" && hasFlagName(rest, "--prune")) {
    return ask('Asks: "git fetch --prune" removes remote tracking refs.');
  }
  if (sub === "reset" && hasFlagName(rest, "--hard")) {
    return ask('Asks: "git reset --hard" discards local changes.');
  }
  if (sub === "clean") return ask('Asks: "git clean" deletes untracked files.');
  if (sub === "checkout" || sub === "restore") {
    const targets = nonOptionArgs(rest);
    if (targets.length > 0 && targets.every((w) => w.text === ".")) {
      return ask(`Asks: "git ${sub} ." discards local changes.`);
    }
    return null;
  }
  if (sub === "stash") {
    const next = indexOfFirstNonOption(rest);
    const name = next >= 0 ? rest[next].text : null;
    if (name === "drop" || name === "clear" || name === "pop") {
      return ask(`Asks: "git stash ${name}" drops or restores stashed work.`);
    }
    return null;
  }
  if (sub === "branch") {
    if (isShortFlagWith(rest, "dD")) {
      return ask('Asks: "git branch -d" deletes a branch.');
    }
    if (isShortFlagWith(rest, "mM") || hasLongFlag(rest, "--move")) {
      return ask('Asks: "git branch -m" renames a branch.');
    }
    return null;
  }
  if (sub === "remote") return gitRemoteVerdict(rest);
  if (sub === "tag" && (isShortFlagWith(rest, "d") || hasLongFlag(rest, "--delete"))) {
    return ask('Asks: "git tag -d" deletes a tag.');
  }
  // Ruling P4-h: a file of secrets committed once reads from the history.
  // The path after `<rev>:` in an argument of show, cat-file and grep is
  // judged as a path; a grep in a whole tree at a revision asks.
  if (sub === "show" || sub === "cat-file" || sub === "grep") {
    const historyHit = gitHistoryVerdict(sub, rest);
    if (historyHit !== null) return historyHit;
  }
  // Ruling P4-e, rule 3: the configuration of git may carry a credential, so
  // every shape of git config asks. The writes that named themselves keep
  // their reason; the reads ask for the credential they may show.
  if (sub === "config") {
    if (hasLongFlag(rest, "--global") || hasLongFlag(rest, "--system")) {
      return ask('Asks: "git config --global" changes global configuration.');
    }
    return ask('Asks: "git config" reads or writes the configuration, which may carry a credential.');
  }
  if (GIT_ALWAYS_ASK_SUBS.has(sub)) {
    return ask(`Asks: "git ${sub}" rewrites or prunes repository data.`);
  }
  if (sub === "reflog") {
    const next = indexOfFirstNonOption(rest);
    const name = next >= 0 ? rest[next].text : null;
    if (name === "expire" || name === "delete") {
      return ask(`Asks: "git reflog ${name}" rewrites history data.`);
    }
    return null;
  }
  return null;
}

/** The subcommand of a program: the first argument that is not an option. */
function subcommandOf(args: Word[]): string | null {
  const idx = indexOfFirstNonOption(args);
  return idx >= 0 ? args[idx].text : null;
}

/** The subcommand a `-m <module>` form names, or null: the word after the module. */
function moduleSubcommand(args: Word[], module: string): string | null {
  for (let i = 0; i < args.length; i++) {
    if (args[i].text === "-m" && args[i + 1]?.text === module) {
      return args[i + 2]?.text ?? null;
    }
  }
  return null;
}

function askVerdict(
  program: string,
  args: Word[],
  folder: string,
  project: string,
  home: string
): CommandVerdict | null {
  const always = ALWAYS_ASK.get(program);
  if (always !== undefined) return { decision: "ask", reason: always };
  if (program === "env" && envCommandWords(args).length === 0) {
    return { decision: "ask", reason: 'Asks: "env" alone may expose the environment.' };
  }
  if (program === "git") return gitAskVerdict(args);
  if (program === "find") {
    if (args.some((w) => w.text === "-delete")) {
      const start = firstNonOptionArg(args);
      const startPath =
        start !== null ? resolvePathWord(start.text, folder, home) : folder;
      if (!isInside(startPath, project)) {
        return { decision: "ask", reason: 'Asks: "find -delete" deletes files outside the project.' };
      }
    }
    return null;
  }
  switch (program) {
    case "pip":
    case "pip3":
      return subAskVerdict(program, args, ["install", "uninstall"]);
    case "uv": {
      // A package added, removed, installed or synced asks (plan 2, fix round).
      const sub = subcommandOf(args);
      if (sub === "pip") {
        const rest = args.slice(args.findIndex((w) => w.text === "pip") + 1);
        const pipSub = subcommandOf(rest);
        if (pipSub === "install" || pipSub === "uninstall") {
          return { decision: "ask", reason: `Asks: "uv pip ${pipSub}" installs or removes software.` };
        }
        return null;
      }
      if (sub === "add" || sub === "remove") {
        return { decision: "ask", reason: `Asks: "uv ${sub}" installs or removes software.` };
      }
      if (sub === "sync") {
        return { decision: "ask", reason: 'Asks: "uv sync" installs the locked packages.' };
      }
      return null;
    }
    case "cargo":
      return subAskVerdict(program, args, ["install", "uninstall"]);
    case "npm":
      return subAskVerdict(program, args, ["install", "i", "uninstall", "publish", "add"]);
    case "pnpm":
    case "yarn":
      return subAskVerdict(program, args, ["add", "remove", "publish"]);
    case "bun":
      return bunAskVerdict(args);
    case "node":
      if (hasExactFlag(args, ["-e", "--eval", "-p", "--print"])) {
        return { decision: "ask", reason: 'Asks: "node -e" runs arbitrary code.' };
      }
      return null;
    case "python":
    case "python3":
      if (hasExactFlag(args, ["-c"])) {
        return { decision: "ask", reason: `Asks: "${program} -c" runs arbitrary code.` };
      }
      // A package added or removed through the pip module of a launcher.
      const pipSub = moduleSubcommand(args, "pip");
      if (pipSub === "install" || pipSub === "uninstall" || pipSub === "download") {
        return { decision: "ask", reason: `Asks: "${program} -m pip ${pipSub}" installs or removes software.` };
      }
      return null;
    case "poetry": {
      const sub = subcommandOf(args);
      if (sub === "add" || sub === "remove") {
        return { decision: "ask", reason: `Asks: "poetry ${sub}" installs or removes software.` };
      }
      if (sub === "install") {
        return { decision: "ask", reason: 'Asks: "poetry install" installs the locked packages.' };
      }
      return null;
    }
    case "pipx": {
      const sub = subcommandOf(args);
      if (sub === "install" || sub === "uninstall" || sub === "upgrade") {
        return { decision: "ask", reason: `Asks: "pipx ${sub}" installs or removes software.` };
      }
      return null;
    }
    case "bundle": {
      const sub = subcommandOf(args);
      if (sub === "install" || sub === "add") {
        return { decision: "ask", reason: `Asks: "bundle ${sub}" installs software.` };
      }
      return null;
    }
    case "gem": {
      const sub = subcommandOf(args);
      if (sub === "install" || sub === "uninstall") {
        return { decision: "ask", reason: `Asks: "gem ${sub}" installs or removes software.` };
      }
      return null;
    }
    case "go": {
      const sub = subcommandOf(args);
      if (sub === "install" || sub === "get") {
        return { decision: "ask", reason: `Asks: "go ${sub}" installs or fetches software.` };
      }
      if (sub === "mod") {
        const rest = args.slice(args.findIndex((w) => w.text === "mod") + 1);
        if (subcommandOf(rest) === "download") {
          return { decision: "ask", reason: 'Asks: "go mod download" fetches software.' };
        }
      }
      return null;
    }
    case "ruby":
    case "perl":
      if (hasExactFlag(args, ["-e"])) {
        return { decision: "ask", reason: `Asks: "${program} -e" runs arbitrary code.` };
      }
      return null;
    case "chmod":
    case "chown":
      if (isRecursiveFlag(args, "R")) {
        return { decision: "ask", reason: `Asks: "${program} -R" changes permissions recursively.` };
      }
      return null;
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Rule 5: the writers and the redirects.
// ---------------------------------------------------------------------------

// A sed only writes when it edits in place.
function isInPlaceSed(args: Word[]): boolean {
  return (
    args.some((w) => w.text === "-i") ||
    args.some((w) => w.text.startsWith("-i") && !w.text.startsWith("--")) ||
    hasLongFlag(args, "--in-place")
  );
}

// A dashless jar mode cluster like "cf", "cMf" or "xvf": the option letters
// of the jar tool (c, t, x, u, v, m, f, M, e, i) or a digit (the zero
// compression of jar), at least two of them.
const DASHLESS_JAR_CLUSTER_RE = /^[ctxuvmfMei0-9]{2,}$/;

// Values given attached to a long flag, like --file=x.jar or --out=x.zip.
function attachedFlagValues(args: Word[], prefixes: string[]): Word[] {
  const out: Word[] = [];
  for (const w of args) {
    for (const prefix of prefixes) {
      if (w.text.startsWith(prefix)) {
        out.push({ text: w.text.slice(prefix.length), hadUnquoted: w.hadUnquoted, hasUnquotedGlob: false });
      }
    }
  }
  return out;
}

// A tar either extracts (every argument is a path it writes beside) or
// creates, appends, concatenates and updates (only the named archive is
// written).
function tarDestinations(args: Word[]): Word[] | null {
  if (hasExactFlag(args, ["-x", "--extract"]) || isShortFlagWith(args, "x")) {
    const { operands, outputTargets } = splitOperands(args);
    return [...operands, ...outputTargets];
  }
  if (
    hasExactFlag(args, [
      "-c", "--create", "-r", "--append", "-u", "--update",
      "-A", "--catenate", "--concatenate",
    ]) ||
    isShortFlagWith(args, "cruA")
  ) {
    const archive = tarArchiveArg(args);
    return archive !== null ? [archive] : [];
  }
  return null;
}

// The archive of a creating tar: the argument after -f, or the attached value.
function tarArchiveArg(args: Word[]): Word | null {
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    if (w.text === "-f" || w.text === "--file") {
      const next: Word | undefined = args[i + 1];
      return next !== undefined ? next : null;
    }
    if (w.text.startsWith("--file=")) {
      return { text: w.text.slice("--file=".length), hadUnquoted: w.hadUnquoted, hasUnquotedGlob: false };
    }
    if (w.text.startsWith("-") && !w.text.startsWith("--") && w.text.length > 2 && w.text.endsWith("f")) {
      const next: Word | undefined = args[i + 1];
      return next !== undefined ? next : null;
    }
  }
  return null;
}

// The paths a writer would touch, or null when it writes nothing here.
function writerDestinations(program: string, args: Word[]): Word[] | null {
  if (program === "tar") return tarDestinations(args);
  if (program === "zip" || program === "jar") {
    // The archive is the first argument that is not an option. The usual
    // Java form "jar cf archive inputs" has no dash: a dashless mode cluster
    // in first place is the mode and the archive follows it. An archive
    // given as the value of a long flag lands in the output targets, and its
    // attached form is picked up beside them.
    const { operands, outputTargets } = splitOperands(args);
    const attached = attachedFlagValues(args, ["--file=", "--out="]);
    if (
      program === "jar" &&
      operands.length > 1 &&
      DASHLESS_JAR_CLUSTER_RE.test(operands[0].text)
    ) {
      return [operands[1], ...outputTargets, ...attached];
    }
    return [
      ...(operands.length > 0 ? [operands[0]] : []),
      ...outputTargets,
      ...attached,
    ];
  }
  if (program === "sed") {
    if (!isInPlaceSed(args)) return null;
    const { operands, outputTargets } = splitOperands(args);
    return [...operands, ...outputTargets];
  }
  const { operands, outputTargets } = splitOperands(args);
  if (ARG_WRITERS.has(program)) return [...operands, ...outputTargets];
  if (!WRITERS.has(program)) return null;
  if (WRITER_DEST_LAST.has(program)) {
    return [...(operands.length > 0 ? [operands[operands.length - 1]] : []), ...outputTargets];
  }
  return [...operands, ...outputTargets];
}

function isWriter(program: string | null, args: Word[]): boolean {
  if (program === null) return false;
  return writerDestinations(program, args) !== null;
}

const UNKNOWN_LOCATION = "Asks: the command writes to an unknown location.";
const WRITES_OUTSIDE = "Asks: the command writes outside the project.";

function writerAndRedirectVerdict(
  piece: Piece,
  program: string | null,
  args: Word[],
  folder: string,
  project: string,
  home: string,
  escaped: boolean,
  credentialFiles: readonly string[]
): CommandVerdict | null {
  // A "cd" that left the project makes every later piece that writes ask.
  if (escaped && (piece.redirects.length > 0 || isWriter(program, args))) {
    return { decision: "ask", reason: WRITES_OUTSIDE };
  }
  for (const redirect of piece.redirects) {
    if (redirect.target.includes("$")) {
      return { decision: "ask", reason: UNKNOWN_LOCATION };
    }
    const resolved = resolvePathWord(redirect.target, folder, home);
    if (!isInside(resolved, project)) {
      return { decision: "ask", reason: WRITES_OUTSIDE };
    }
    if (isSecretPath(resolved, home, credentialFiles).secret) {
      return { decision: "ask", reason: `Asks: the command touches a file of secrets: ${basename(resolved)}.` };
    }
  }
  if (program !== null) {
    const destinations = writerDestinations(program, args);
    for (const dest of destinations ?? []) {
      if (dest.text.includes("$")) {
        return { decision: "ask", reason: UNKNOWN_LOCATION };
      }
      const resolved = resolvePathWord(dest.text, folder, home);
      if (!isInside(resolved, project)) {
        return { decision: "ask", reason: WRITES_OUTSIDE };
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Rule 6: files of secrets.
// ---------------------------------------------------------------------------

// A leading $HOME or ${HOME} names the home of the context: it is expanded
// before the word is judged as a path, so the word is read as the place it
// names. Any other variable keeps its literal text. Null when the word does
// not begin with the home variable.
function expandHomePrefix(word: string, home: string): string | null {
  if (word === "$HOME" || word === "${HOME}") return home;
  if (word.startsWith("$HOME/")) return home + word.slice("$HOME".length);
  if (word.startsWith("${HOME}/")) return home + word.slice("${HOME}".length);
  return null;
}

// ---------------------------------------------------------------------------
// Rule 6, the words the shell expands (Ruling P4-e). A wildcard or a brace in
// a word hides the file it names: the classifier judges the letters, the shell
// expands the word and the command reads what the expansion names. A word
// holding a wildcard is therefore judged as a pattern, against what it CAN
// name of the files of secrets; a brace is expanded into its alternatives and
// each is judged as a word of its own.
// ---------------------------------------------------------------------------

const GLOB_CHARS_RE = /[*?[]/;

/** Whether the glob pattern `pattern` matches the name `name`: `*` any run, `?` one character, `[...]` a class (with `!` or `^` negation and `a-z` ranges). An unclosed `[` compares literally, the way the shell passes it. */
function globMatch(pattern: string, name: string): boolean {
  let p = 0;
  let n = 0;
  let star = -1;
  let mark = 0;
  while (n < name.length) {
    if (p < pattern.length) {
      const c = pattern[p];
      if (c === "*") {
        star = p;
        mark = n;
        p += 1;
        continue;
      }
      if (c === "?") {
        p += 1;
        n += 1;
        continue;
      }
      if (c === "[") {
        const close = pattern.indexOf("]", p + 1);
        if (close > p + 1) {
          const body = pattern.slice(p + 1, close);
          const negated = body.startsWith("!") || body.startsWith("^");
          const set = negated ? body.slice(1) : body;
          const ch = name[n];
          let inClass = false;
          for (let i = 0; i < set.length; i++) {
            if (set[i + 1] === "-" && i + 2 < set.length) {
              if (ch >= set[i] && ch <= set[i + 2]) inClass = true;
              i += 2;
            } else if (set[i] === ch) {
              inClass = true;
            }
          }
          if (negated ? !inClass : inClass) {
            p = close + 1;
            n += 1;
            continue;
          }
        } else if (c === name[n]) {
          p += 1;
          n += 1;
          continue;
        }
      } else if (c === name[n]) {
        p += 1;
        n += 1;
        continue;
      }
    }
    if (star >= 0) {
      p = star + 1;
      mark += 1;
      n = mark;
      continue;
    }
    return false;
  }
  while (p < pattern.length && pattern[p] === "*") p += 1;
  return p === pattern.length;
}

/** The most alternatives a brace expansion may produce before it asks. */
const BRACE_BOUND = 32;

interface BraceExpansion {
  ok: boolean;
  words: string[];
}

/** The first brace group of a word that the shell would expand; "unclosed" when a brace is left open; null when the word holds no brace group at all. */
function firstBraceGroup(word: string): { start: number; end: number; elements: string[] } | "unclosed" | null {
  for (let i = 0; i < word.length; i++) {
    if (word[i] !== "{" || (i > 0 && word[i - 1] === "$")) continue;
    // Scan to the matching brace, nesting aware, skipping `${...}` groups.
    let depth = 0;
    const parts: string[] = [];
    let part = "";
    for (let j = i; j < word.length; j++) {
      const c = word[j];
      if (c === "$" && word[j + 1] === "{") {
        const close = word.indexOf("}", j + 1);
        if (close < 0) return "unclosed";
        part += word.slice(j, close + 1);
        j = close;
        continue;
      }
      if (c === "{") {
        depth += 1;
        if (depth === 1) continue;
      } else if (c === "}") {
        depth -= 1;
        if (depth === 0) {
          parts.push(part);
          return { start: i, end: j, elements: parts };
        }
      } else if (c === "," && depth === 1) {
        parts.push(part);
        part = "";
        continue;
      }
      if (depth >= 1) part += c;
    }
    // A brace left open.
    return "unclosed";
  }
  return null;
}

/**
 * Expands the brace groups of a word into their alternatives, the product of
 * the groups, bounded to `BRACE_BOUND` results. A group is `{...}` not
 * preceded by `$` (a `${variable}` is not a brace expansion); its elements are
 * its comma-separated parts, one part alone expanding to that part. Not ok
 * when a brace is left open or when the product goes past the bound.
 */
function expandBraces(word: string): BraceExpansion {
  let current: string[] = [word];
  for (;;) {
    let progress = false;
    const next: string[] = [];
    for (const candidate of current) {
      const group = firstBraceGroup(candidate);
      if (group === "unclosed") return { ok: false, words: [] };
      if (group === null) {
        next.push(candidate);
        continue;
      }
      progress = true;
      for (const element of group.elements) {
        next.push(candidate.slice(0, group.start) + element + candidate.slice(group.end + 1));
        if (next.length > BRACE_BOUND) return { ok: false, words: [] };
      }
    }
    if (!progress) return { ok: true, words: next };
    current = next;
  }
}

/**
 * What a wildcard word can name of the files of secrets. Each segment of the
 * pattern is judged: a middle segment against the folders of secrets and the
 * folders of the list of credentials, the last segment against the names of
 * files of secrets and the files of the list. A segment that is a bare `*`
 * names whatever the folder holds and is judged by no letter: it keeps the
 * verdict of the command (an `ls *` stays safe); the concrete files it may
 * hold are still refused by name at the place they are spelled out.
 */
function patternWordSecretReason(word: string, credentialFiles: readonly string[]): string | null {
  const segments = word.split("/").filter((s) => s.length > 0);
  if (segments.length === 0) return null;
  const folderCandidates = new Set<string>([...SECRET_SEGMENTS, ...SECRET_SEGMENT_PAIRS.flat()]);
  for (const file of credentialFiles) {
    for (const segment of normalizePosixPath(file).split("/")) {
      if (segment.startsWith(".")) folderCandidates.add(segment);
    }
  }
  const fileCandidates = new Set<string>([...SECRET_EXACT_BASENAMES, ...SECRET_FILE_GLOBS]);
  for (const file of credentialFiles) fileCandidates.add(basename(normalizePosixPath(file)));
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    if (segment === "*") continue;
    const isLast = i === segments.length - 1;
    const candidates = isLast ? fileCandidates : folderCandidates;
    if (GLOB_CHARS_RE.test(segment)) {
      for (const candidate of candidates) {
        if (globMatch(segment, candidate)) {
          return isLast
            ? `Asks: the command touches a file of secrets: ${segment}.`
            : `Asks: the command touches a folder of secrets: ${segment}.`;
        }
      }
    } else if (!isLast && candidates.has(segment)) {
      return `Asks: the command touches a folder of secrets: ${segment}.`;
    }
  }
  return null;
}

/**
 * The reason a word of a command is a file of secrets, or null. The word is
 * judged by what the shell would make of it: a brace expands into its
 * alternatives (left open or past the bound, the word cannot be read with
 * certainty and asks), a wildcard makes it a pattern, a leading $HOME or
 * ${HOME} names the home, any other variable keeps its literal text, and a
 * plain word is judged on the place it resolves to.
 */
function wordSecretReason(
  word: string,
  folder: string,
  home: string,
  credentialFiles: readonly string[]
): string | null {
  const homeExpanded = expandHomePrefix(word, home);
  const judged = homeExpanded !== null ? homeExpanded : word;
  if (judged.includes("{")) {
    const expanded = expandBraces(judged);
    if (!expanded.ok) return UNCERTAIN_REASON;
    for (const alternative of expanded.words) {
      const reason = wordWithoutBracesReason(alternative, folder, home, credentialFiles);
      if (reason !== null) return reason;
    }
    return null;
  }
  return wordWithoutBracesReason(judged, folder, home, credentialFiles);
}

/** The ask reason for a hit of `isSecretPath`: a folder of secrets is named by the folder the reason carries, a file by the name the command gave it. */
function secretHitReason(secret: { secret: boolean; reason: string }, fallbackName: string): string {
  if (secret.reason.startsWith("A folder of secrets:")) {
    return `Asks: the command touches ${secret.reason.charAt(0).toLowerCase()}${secret.reason.slice(1)}`;
  }
  return `Asks: the command touches a file of secrets: ${fallbackName}.`;
}

function wordWithoutBracesReason(
  word: string,
  folder: string,
  home: string,
  credentialFiles: readonly string[]
): string | null {
  if (word.includes("$")) {
    // A leading $HOME was already expanded; any other variable is judged on
    // its literal text, which still says which file is meant.
    const literal = isSecretPath(word, home, credentialFiles);
    if (literal.secret) return secretHitReason(literal, basename(word));
    return null;
  }
  if (GLOB_CHARS_RE.test(word)) {
    return patternWordSecretReason(normalizePosixPath(expandTilde(word, home)), credentialFiles);
  }
  const resolved = resolvePathWord(word, folder, home);
  const secret = isSecretPath(resolved, home, credentialFiles);
  if (secret.secret) return secretHitReason(secret, basename(resolved));
  return null;
}

// Programs that only print: a bare variable is harmless there, since the
// environment of the shell is an allowlist without a key. The literal check
// still applies to them: printing a secret puts it in the output.
const PRINT_ONLY_PROGRAMS = new Set(["echo", "printf", "true", "false", "test", "["]);

// Rule 6: files of secrets. Every word is judged by what the shell would make
// of it (see `wordSecretReason`). A word that is a variable alone has no
// literal path to read, so it cannot be read with certainty and asks, except
// under a program that only prints. A substitution is judged by its own
// command, never as a path.
function secretVerdict(
  words: Word[],
  program: string | null,
  folder: string,
  home: string,
  credentialFiles: readonly string[]
): CommandVerdict | null {
  const printsOnly = program !== null && PRINT_ONLY_PROGRAMS.has(program);
  for (const w of words) {
    if (w.text.startsWith("-")) continue; // an option is never a path
    if (w.text.startsWith("$(")) continue;
    if (VARIABLE_ALONE_RE.test(w.text)) {
      if (!printsOnly) {
        return { decision: "ask", reason: UNCERTAIN_REASON };
      }
      continue;
    }
    const reason = wordSecretReason(w.text, folder, home, credentialFiles);
    if (reason !== null) return { decision: "ask", reason };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Classification of one piece, then of the whole command.
// ---------------------------------------------------------------------------

const UNCERTAIN_REASON = "Asks: the command could not be read with certainty.";
const SAFE_NOTHING = "Safe: nothing to run.";
const SAFE_ALLOWLIST = "is on the allowlist";

function mergeVerdicts(a: CommandVerdict, b: CommandVerdict): CommandVerdict {
  const rank = (d: CommandClass): number => (d === "deny" ? 3 : d === "ask" ? 2 : 1);
  if (rank(b.decision) > rank(a.decision)) return b;
  if (rank(b.decision) < rank(a.decision)) return a;
  return b;
}

interface PieceOutcome {
  verdict: CommandVerdict;
  // A "cd" updates the folder and may mark that the chain left the project.
  cd?: { to: string; escaped: boolean };
}

function cdDestination(
  target: Word | null,
  folder: string,
  project: string,
  home: string
): { to: string; escaped: boolean } {
  if (target === null) {
    return { to: home, escaped: !isInside(home, project) };
  }
  // "cd $HOME" and "cd ${HOME}" go to the home of the context, spelled as the
  // models spell it: the words after the change resolve against it.
  if (target.text === "$HOME" || target.text === "${HOME}") {
    return { to: home, escaped: !isInside(home, project) };
  }
  // "cd -" and any other variable target go somewhere we cannot know.
  if (target.text.startsWith("-") || target.text.includes("$")) {
    return { to: folder, escaped: true };
  }
  const resolved = resolvePathWord(target.text, folder, home);
  return { to: resolved, escaped: !isInside(resolved, project) };
}

function classifyPiece(
  piece: Piece,
  project: string,
  folder: string,
  home: string,
  escaped: boolean,
  credentialFiles: readonly string[]
): PieceOutcome {
  const words = piece.words;

  // The program is the first word that is not an assignment.
  let program: Word | null = null;
  let programIndex = -1;
  for (let i = 0; i < words.length; i++) {
    if (isAssignmentWord(words[i])) continue;
    program = words[i];
    programIndex = i;
    break;
  }
  const args = programIndex >= 0 ? words.slice(programIndex + 1) : [];
  const programName = program !== null ? program.text : null;

  // Rule 1: a wrapper classifies its held text alone, then merges.
  const wrapper = detectWrapper(programName, args, folder, home);
  let wrapperVerdict: CommandVerdict | null = null;
  if (wrapper !== null) {
    if (wrapper.text === null) {
      wrapperVerdict = { decision: "ask", reason: UNCERTAIN_REASON };
    } else {
      wrapperVerdict = classifyCommandIn(wrapper.text, project, wrapper.folder ?? folder, home, escaped, credentialFiles);
    }
  }

  // Bookkeeping of the working folder for the pieces after this one.
  let cd: PieceOutcome["cd"];
  if (programName === "cd" || programName === "pushd") {
    cd = cdDestination(firstNonOptionArg(args), folder, project, home);
  }

  // Rules in this order, the first that decides: the table of refusals (3)
  // before the assignment rule (2), so a refusal wins over everything, an
  // assignment included. The program is the first word that is not an
  // assignment. Then the table of questions (4), the writers (5), the files
  // of secrets (6), the safe table (7), else unknown (8). Rule 8 never
  // decides for a wrapper: its content was classified under rule 1.
  let ordered: CommandVerdict | null = null;

  // Rule 3: the table of refusals.
  if (ordered === null && programName !== null) {
    ordered = denyVerdict(programName, args, folder, project, home, credentialFiles);
  }
  // Ruling P4-f: a substitution is judged by what it can name. Merged, so a
  // refusal of the inner command or of this rule keeps its priority.
  const fromSubstitution = substitutionVerdict(words);
  if (fromSubstitution !== null) {
    ordered = ordered === null ? fromSubstitution : mergeVerdicts(ordered, fromSubstitution);
  }
  // Rule 2: an assignment present may hide a key or change a behaviour.
  if (ordered === null) {
    for (const w of words) {
      if (!isAssignmentWord(w)) continue;
      const name = w.text.slice(0, w.text.indexOf("="));
      if (!BENIGN_ASSIGNMENTS.has(name)) {
        ordered = { decision: "ask", reason: "Asks: the command sets an environment variable." };
        break;
      }
    }
  }
  // Rule 4: the table of questions.
  if (ordered === null && programName !== null) {
    ordered = askVerdict(programName, args, folder, project, home);
  }
  // Rule 5: writes outside the project.
  if (ordered === null) {
    ordered = writerAndRedirectVerdict(piece, programName, args, folder, project, home, escaped, credentialFiles);
  }
  // Rule 6: a word that resolves to a file of secrets.
  if (ordered === null) {
    ordered = secretVerdict(words, programName, folder, home, credentialFiles);
  }
  // Rules 7 and 8: the table of what is known safe, else unknown. A piece
  // made only of substitution sentinels has no program of its own, and the
  // shell runs what the substitution prints as a command: it always asks
  // (ruling P2-p), while the verdict of each substitution is still merged
  // with it, so a denial inside stays a denial.
  if (ordered === null && programName !== null) {
    if (SAFE_PROGRAMS.has(programName)) {
      ordered = { decision: "safe", reason: `Safe: "${programName}" ${SAFE_ALLOWLIST}.` };
    } else if (wrapper === null) {
      ordered = { decision: "ask", reason: `Asks: "${programName}" is not on the allowlist.` };
    }
  }

  const base: CommandVerdict = ordered ?? { decision: "safe", reason: "Safe: the command stays inside the project." };
  const verdict = wrapperVerdict !== null ? mergeVerdicts(wrapperVerdict, base) : base;
  return { verdict, cd };
}

function classifyCommandIn(
  command: string,
  project: string,
  folder: string,
  home: string,
  escaped: boolean,
  credentialFiles: readonly string[]
): CommandVerdict {
  const trimmed = command.trim();
  if (trimmed.length === 0) {
    return { decision: "safe", reason: SAFE_NOTHING };
  }
  const tokens = tokenize(trimmed);
  if (tokens.unreadable) {
    return { decision: "ask", reason: UNCERTAIN_REASON };
  }
  const parsed = parseTokens(tokens.tokens);
  if (parsed.malformed || parsed.unbalanced) {
    return { decision: "ask", reason: UNCERTAIN_REASON };
  }
  let verdict: CommandVerdict = { decision: "safe", reason: SAFE_NOTHING };
  // A sub-command cut out of the stream classifies as a command of its own.
  for (const sub of parsed.subcommands) {
    verdict = mergeVerdicts(verdict, classifyCommandIn(sub, project, folder, home, escaped, credentialFiles));
  }
  let currentFolder = folder;
  let currentEscaped = escaped;
  for (const piece of parsed.pieces) {
    const outcome = classifyPiece(piece, project, currentFolder, home, currentEscaped, credentialFiles);
    verdict = mergeVerdicts(verdict, outcome.verdict);
    if (outcome.cd !== undefined) {
      currentFolder = outcome.cd.to;
      currentEscaped = outcome.cd.escaped;
    }
  }
  return verdict;
}

// The pure classifier: sorts a command in safe, ask or deny before it runs. The files of
// credentials of the agents come from the list their adapters answer: nothing of a tool is
// named in this file.
export function classifyCommand(
  command: string,
  workspace: string,
  home: string = homedir(),
  credentialFiles: readonly string[] = []
): CommandVerdict {
  const project = resolvePathDetails(workspace).path;
  return classifyCommandIn(command, project, project, home, false, credentialFiles);
}

// ---------------------------------------------------------------------------
// Files of secrets.
// ---------------------------------------------------------------------------

const SECRET_EXACT_BASENAMES = new Set([
  ".env",
  ".npmrc",
  ".netrc",
  ".pypirc",
  ".gitconfig",
  ".git-credentials",
  ".htpasswd",
  "credentials",
  "credentials.json",
  "credentials.yaml",
  "credentials.yml",
  "auth.json",
  "service-account.json",
  "daemon.json",
  "token",
  "token.txt",
  "tokens.json",
  "secrets.json",
  "secrets.yaml",
  "secrets.yml",
]);

const SECRET_KEY_PREFIXES = ["id_rsa", "id_dsa", "id_ecdsa", "id_ed25519"];

const SECRET_EXTENSIONS = [".pem", ".key", ".p12", ".pfx", ".jks", ".keystore"];

const SECRET_ENV_EXCEPTIONS = new Set([".env.example", ".env.sample", ".env.template", ".env.defaults"]);

const SECRET_SEGMENTS = new Set([".ssh", ".gnupg", ".aws", ".azure", ".kube", ".docker", ".thinnytt"]);

const SECRET_SEGMENT_PAIRS: Array<[string, string]> = [
  [".config", "gh"],
  [".config", "gcloud"],
  [".cargo", "credentials"],
];

// The files of credentials of the agents are not listed here any more: each adapter answers
// the list for its tool (`AgentAdapter.credentialFiles`), and the classifier receives it from
// the tools. No file of a tool is named in this file.

// The globs of the names of files of secrets, in the form ripgrep takes after
// a "--glob !": every name isSecretPath refuses by its name alone, wherever
// it stands, the project included. The rules that judge a place (a folder of
// secrets, a file at the root of the home) are not here.
export const SECRET_FILE_GLOBS: readonly string[] = [
  ".env*",
  ".npmrc",
  ".netrc",
  ".pypirc",
  ".gitconfig",
  ".git-credentials",
  ".htpasswd",
  "credentials",
  "credentials.json",
  "credentials.yaml",
  "credentials.yml",
  "auth.json",
  "service-account.json",
  "daemon.json",
  "token",
  "token.txt",
  "tokens.json",
  "secrets.json",
  "secrets.yaml",
  "secrets.yml",
  "id_rsa*",
  "id_dsa*",
  "id_ecdsa*",
  "id_ed25519*",
  "*.pem",
  "*.key",
  "*.p12",
  "*.pfx",
  "*.jks",
  "*.keystore",
];

function isSecretBasename(name: string): boolean {
  if (SECRET_EXACT_BASENAMES.has(name)) return true;
  if (name.startsWith(".env.") && !SECRET_ENV_EXCEPTIONS.has(name)) return true;
  if (SECRET_KEY_PREFIXES.some((prefix) => name.startsWith(prefix))) return true;
  if (SECRET_EXTENSIONS.some((ext) => name.endsWith(ext))) return true;
  return false;
}

// True when the absolute path is a file of secrets. The generic secrets are judged here; the
// files of credentials of the tools come from the list their adapters answer. The reason names
// the file, never its content.
export function isSecretPath(
  absolutePath: string,
  home: string,
  credentialFiles: readonly string[] = []
): { secret: boolean; reason: string } {
  const normalized = normalizePosixPath(absolutePath);
  const name = basename(normalized);
  const secret = (why: string): { secret: boolean; reason: string } => ({ secret: true, reason: why });
  if (isSecretBasename(name)) return secret(`A file of secrets: ${name}.`);
  const segments = normalized.split("/").filter((s) => s.length > 0);
  const secretFolder = segments.find((s) => SECRET_SEGMENTS.has(s));
  if (secretFolder !== undefined) {
    // The reason names the folder of secrets, not the basename of the path:
    // the word that resolved under it may be anything (`cat` after a `cd`).
    return secret(`A folder of secrets: ${secretFolder}.`);
  }
  for (let i = 0; i + 1 < segments.length; i++) {
    const pair = SECRET_SEGMENT_PAIRS.find(([a, b]) => segments[i] === a && segments[i + 1] === b);
    if (pair !== undefined) {
      return secret(`A folder of secrets: ${segments[i + 1]}.`);
    }
  }
  for (const file of credentialFiles) {
    if (normalized === normalizePosixPath(file)) {
      return secret(`A file of agent credentials: ${name}.`);
    }
  }
  return { secret: false, reason: "" };
}

/**
 * True when the path OR the file a symbolic link on it points to is a file of
 * secrets (Ruling P4-e, rule 5): a link of the project is judged on the file
 * it leads to, so a link made before cannot give a file of secrets to read.
 */
export function isSecretRealPath(
  absolutePath: string,
  home: string,
  credentialFiles: readonly string[] = []
): { secret: boolean; reason: string } {
  const direct = isSecretPath(absolutePath, home, credentialFiles);
  if (direct.secret) return direct;
  const given = normalizePosixPath(absolutePath);
  const details = resolvePathDetails(absolutePath);
  if (details.path !== given) return isSecretPath(details.path, home, credentialFiles);
  return direct;
}

/**
 * The run-time gate of the shell (Ruling P4-e, rule 5): the reason a word of
 * the command names a symbolic link that leads to a file of secrets, or null.
 * Made on the words the classifier read; a link the same command creates, or
 * one an approved arbitrary code creates, is not seen here. Reads no secret:
 * it reads the names and the link targets alone.
 */
export function runtimeLinkRefusal(
  command: string,
  workspace: string,
  home: string,
  credentialFiles: readonly string[] = []
): string | null {
  const project = resolvePathDetails(workspace).path;
  const trimmed = command.trim();
  if (trimmed.length === 0) return null;
  const tokens = tokenize(trimmed);
  if (tokens.unreadable) return null;
  const parsed = parseTokens(tokens.tokens);
  if (parsed.malformed || parsed.unbalanced) return null;
  const scan = (pieces: readonly Piece[], subcommands: readonly string[], folder: string): string | null => {
    for (const sub of subcommands) {
      const subTokens = tokenize(sub);
      if (subTokens.unreadable) continue;
      const subParsed = parseTokens(subTokens.tokens);
      if (subParsed.malformed || subParsed.unbalanced) continue;
      const nested = scan(subParsed.pieces, subParsed.subcommands, folder);
      if (nested !== null) return nested;
    }
    let current = folder;
    for (const piece of pieces) {
      for (const w of piece.words) {
        if (w.text.startsWith("-") || w.text.startsWith("$(")) continue;
        if (VARIABLE_ALONE_RE.test(w.text)) continue;
        const homeExpanded = expandHomePrefix(w.text, home);
        if (homeExpanded === null && w.text.includes("$")) continue;
        if (GLOB_CHARS_RE.test(homeExpanded ?? w.text) || (homeExpanded ?? w.text).includes("{")) continue;
        const word = homeExpanded ?? w.text;
        const expanded = expandTilde(word, current);
        const combined = expanded.startsWith("/") ? expanded : join(current, expanded);
        const given = normalizePosixPath(combined);
        const details = resolvePathDetails(combined);
        if (details.path === given) continue;
        const real = isSecretPath(details.path, home, credentialFiles);
        if (real.secret) {
          return `Refused: "${w.text}" is a link to a file of secrets: ${basename(details.path)}.`;
        }
      }
      // The folder a later piece resolves against follows a change of directory.
      let programName: string | null = null;
      for (const w of piece.words) {
        if (isAssignmentWord(w)) continue;
        programName = w.text;
        break;
      }
      if (programName === "cd" || programName === "pushd") {
        const argsStart = piece.words.findIndex((w) => !isAssignmentWord(w));
        const rest = argsStart >= 0 ? piece.words.slice(argsStart + 1) : [];
        current = cdDestination(firstNonOptionArg(rest), current, project, home).to;
      }
    }
    return null;
  };
  return scan(parsed.pieces, parsed.subcommands, project);
}

// ---------------------------------------------------------------------------
// The bare wildcard at run time (the residual of Ruling P4-e). A segment that
// is exactly `*` names whatever the folder holds: the pure classifier, blind
// to the folder, keeps the verdict of the command. The tool of shell reads the
// folder at run time, and refuses when what the shell would expand the word to
// holds a file of secrets: the model never named the file, so no approval
// lifts it.
// ---------------------------------------------------------------------------

export interface RuntimeGate {
  decision: "refuse" | "ask";
  reason: string;
}

/** The programs that only list names, judged by no expansion: they never read what a wildcard names. */
const LIST_ONLY_PROGRAMS = new Set(["ls", "echo", "printf", "stat", "file", "du", "test", "["]);

/** The options of find that make it read or act on what it names; without them, find lists names alone. */
const FIND_ACTING_OPTIONS = new Set(["-exec", "-execdir", "-ok", "-delete"]);

/** The most names one wildcard word may expand to before it asks. */
const WILDCARD_BOUND = 256;

/**
 * The run-time gate of the shell for a bare wildcard: what a word whose
 * wildcard segments are all bare stars expands to is computed from the
 * listing of its folders (no shell run), and a file of secrets among the names
 * refuses the command, approval or not. A word whose folder cannot be read
 * asks, never refuses. The words the pure classifier judged by their letters
 * (any wildcard segment beyond a bare star) are not judged again here.
 */
export function runtimeWildcardGate(
  command: string,
  workspace: string,
  home: string,
  credentialFiles: readonly string[] = []
): RuntimeGate | null {
  const project = resolvePathDetails(workspace).path;
  const trimmed = command.trim();
  if (trimmed.length === 0) return null;
  const tokens = tokenize(trimmed);
  if (tokens.unreadable) return null;
  const parsed = parseTokens(tokens.tokens);
  if (parsed.malformed || parsed.unbalanced) return null;
  const scan = (pieces: readonly Piece[], subcommands: readonly string[], folder: string): RuntimeGate | null => {
    for (const sub of subcommands) {
      const subTokens = tokenize(sub);
      if (subTokens.unreadable) continue;
      const subParsed = parseTokens(subTokens.tokens);
      if (subParsed.malformed || subParsed.unbalanced) continue;
      const nested = scan(subParsed.pieces, subParsed.subcommands, folder);
      if (nested !== null) return nested;
    }
    let current = folder;
    for (const piece of pieces) {
      // The program of the piece decides whether its words are judged at all.
      let programName: string | null = null;
      let programIndex = -1;
      for (let i = 0; i < piece.words.length; i++) {
        if (isAssignmentWord(piece.words[i])) continue;
        programName = piece.words[i].text;
        programIndex = i;
        break;
      }
      const judgeWords =
        programName === null ||
        (!LIST_ONLY_PROGRAMS.has(programName) &&
          !(programName === "find" && !piece.words.slice(programIndex + 1).some((w) => FIND_ACTING_OPTIONS.has(w.text))));
      if (judgeWords) {
        for (const w of piece.words) {
          if (w.text.startsWith("-") || w.text.startsWith("$(")) continue;
          if (VARIABLE_ALONE_RE.test(w.text)) continue;
          const homeExpanded = expandHomePrefix(w.text, home);
          if (homeExpanded === null && w.text.includes("$")) continue;
          const word = homeExpanded ?? w.text;
          if (!GLOB_CHARS_RE.test(word)) continue;
          // Ruling P4-g: every word holding an unescaped wildcard passes the
          // gate, a bare star or not. The expansion refuses only when a file
          // of secrets is really among the names, so an everyday pattern
          // keeps its verdict; a word whose wildcards are all escaped or
          // quoted is a literal name, judged by its letters alone.
          if (!w.hasUnquotedGlob) continue;
          const gate = wildcardWordGate(word, current, home, credentialFiles);
          if (gate !== null) return gate;
        }
      }
      // The folder a later piece resolves against follows a change of directory.
      if (programName === "cd" || programName === "pushd") {
        const rest = piece.words.slice(programIndex + 1);
        current = cdDestination(firstNonOptionArg(rest), current, project, home).to;
      }
    }
    return null;
  };
  return scan(parsed.pieces, parsed.subcommands, project);
}

/**
 * Expands one bare-star word on the listing of its folders and names the first
 * file of secrets it reaches: a refusal, an ask for a folder that cannot be
 * read or a word past the bound, or null when nothing it names is one.
 */
function wildcardWordGate(
  word: string,
  folder: string,
  home: string,
  credentialFiles: readonly string[]
): RuntimeGate | null {
  const expanded = expandTilde(word, folder);
  const pattern = expanded.startsWith("/") ? expanded : join(folder, expanded);
  const segments = pattern.split("/").filter((s) => s.length > 0);
  let current: string[] = ["/"];
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    const next: string[] = [];
    if (!GLOB_CHARS_RE.test(segment)) {
      for (const base of current) {
        const candidate = base === "/" ? `/${segment}` : join(base, segment);
        try {
          statSync(candidate);
          next.push(candidate);
        } catch {
          // A segment that is not there names nothing.
        }
      }
    } else {
      for (const base of current) {
        let names: string[];
        try {
          names = readdirSync(base);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
          // The folder cannot be read: the word cannot be judged, and asks.
          return {
            decision: "ask",
            reason: `Asks: the folder of "${word}" could not be read, so what the word names is not known.`,
          };
        }
        names.sort();
        for (const name of names) {
          // The shell rule of the dots: a wildcard does not match a name that
          // starts with one, unless the pattern itself starts with one.
          if (name.startsWith(".") && !segment.startsWith(".")) continue;
          if (globMatch(segment, name)) {
            next.push(base === "/" ? `/${name}` : join(base, name));
            if (next.length > WILDCARD_BOUND) {
              return { decision: "ask", reason: UNCERTAIN_REASON };
            }
          }
        }
      }
    }
    if (next.length === 0) return null;
    current = next;
  }
  for (const name of current) {
    if (!isSecretRealPath(name, home, credentialFiles).secret) continue;
    // The reason names the file the expansion really reaches, through a link
    // as through a plain name.
    const real = resolvePathDetails(name).path;
    return {
      decision: "refuse",
      reason: `Refused: "${word}" names a file of secrets: ${basename(real)}.`,
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// The allowlist of the shell's environment.
// ---------------------------------------------------------------------------

const ENV_KEEP = new Set([
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TERM",
  "TMPDIR",
  "TZ",
  "SSH_AUTH_SOCK",
]);

const DEFAULT_PATH = "/usr/bin:/bin:/usr/sbin:/sbin";

// Only the allowlist passes to the shell, whatever the names of the rest.
export function shellEnvironment(env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (name === "PATH" || ENV_KEEP.has(name) || name.endsWith("_PROXY") || name.endsWith("_proxy")) {
      out[name] = value;
    }
  }
  if (out.PATH === undefined) {
    out.PATH = DEFAULT_PATH;
  }
  return out;
}
