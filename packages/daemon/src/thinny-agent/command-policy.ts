import { realpathSync } from "node:fs";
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
  let inWord = false;
  let i = 0;
  let unreadable = false;

  const flush = (): void => {
    if (inWord) {
      tokens.push({ kind: "word", word: { text: word, hadUnquoted } });
      word = "";
      hadUnquoted = false;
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
      inWord = true;
      i += 1;
      continue;
    }
    word += c;
    hadUnquoted = true;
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
        current.words.push({ text: "$( ... )", hadUnquoted: true });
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

function denyVerdict(
  program: string,
  args: Word[],
  folder: string,
  project: string,
  home: string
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
  return null;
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
  if (sub === "config" && (hasLongFlag(rest, "--global") || hasLongFlag(rest, "--system"))) {
    return ask('Asks: "git config --global" changes global configuration.');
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
    case "uv":
      return subAskVerdict(program, args, ["add", "remove"]);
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
      return null;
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
        out.push({ text: w.text.slice(prefix.length), hadUnquoted: w.hadUnquoted });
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
      return { text: w.text.slice("--file=".length), hadUnquoted: w.hadUnquoted };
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

// Programs that only print: a bare variable is harmless there, since the
// environment of the shell is an allowlist without a key. The literal check
// still applies to them: printing a secret puts it in the output.
const PRINT_ONLY_PROGRAMS = new Set(["echo", "printf", "true", "false", "test", "["]);

// Rule 6: files of secrets. Every word is resolved against the folder of work
// and judged on the place it names: a bare relative word (`cat
// .zcode/v2/config.json` with the workspace at the home) lands on the file of
// the list as surely as an absolute one, and asks only when that place is one,
// so an ordinary name (README.md, package.json) keeps the verdict it had. A
// word holding a variable is judged on its literal text, without resolution:
// the literal text still says which file is meant, except a leading $HOME or
// ${HOME}, which is expanded first. A word that is a variable alone has no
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
    const expanded = expandHomePrefix(w.text, home);
    if (expanded !== null) {
      const resolved = resolvePathWord(expanded, folder, home);
      if (isSecretPath(resolved, home, credentialFiles).secret) {
        return {
          decision: "ask",
          reason: `Asks: the command touches a file of secrets: ${basename(resolved)}.`,
        };
      }
      continue;
    }
    if (w.text.includes("$")) {
      if (isSecretPath(w.text, home, credentialFiles).secret) {
        return {
          decision: "ask",
          reason: `Asks: the command touches a file of secrets: ${basename(w.text)}.`,
        };
      }
      continue;
    }
    const resolved = resolvePathWord(w.text, folder, home);
    if (isSecretPath(resolved, home, credentialFiles).secret) {
      return {
        decision: "ask",
        reason: `Asks: the command touches a file of secrets: ${basename(resolved)}.`,
      };
    }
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
    ordered = denyVerdict(programName, args, folder, project, home);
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
  if (segments.some((s) => SECRET_SEGMENTS.has(s))) {
    return secret(`A folder of secrets: ${name}.`);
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
