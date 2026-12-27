import { readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

// The three possible outcomes for a shell command before it runs.
export type CommandClass = "safe" | "ask" | "deny";

export interface CommandVerdict {
  decision: CommandClass;
  reason: string;
  /**
   * True when the ask was raised by a word, a redirect or an option that
   * names a file of credentials of another tool (the list their adapters
   * answer), alone or beside another question. The mode
   * `agentApprovals: "full"` turns away every other question; this one the
   * loop refuses, as the tools of files refuse the file.
   */
  agentKey?: true;
}

// The words `isSecretPath` writes for a file of credentials of another tool.
const OTHER_TOOL_KEY = "file of agent credentials";

/**
 * An ask, marked `agentKey` when a file of credentials of another tool raised
 * it: by the hit itself (a redirect says "a file of secrets" whatever the
 * kind) or by the words of its reason.
 */
function secretAsk(reason: string, hit?: { agent?: true }): CommandVerdict {
  return hit?.agent === true || reason.includes(OTHER_TOOL_KEY)
    ? { decision: "ask", reason, agentKey: true }
    : { decision: "ask", reason };
}

// ---------------------------------------------------------------------------
// Tokenizer: one pass over the string, emitting words, operators, redirects
// and sub-commands. Quotes: single quotes keep everything; double quotes keep
// spaces and operators; a backslash escapes the next character. A backtick or
// "$(" opens a sub-command that is cut out of the stream.
// ---------------------------------------------------------------------------

type RedirectOp = ">" | ">>" | "<>" | "<";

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
  | { kind: "heredoc" }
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
  const pendingHeredocs: Array<{ delimiter: string; dashes: boolean }> = [];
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
      // The bodies of the here-documents of the line are data, read past here.
      if (pendingHeredocs.length > 0) {
        i = consumeHeredocBodies(input, i + 1, pendingHeredocs);
        pendingHeredocs.length = 0;
      }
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
    if (c === "<") {
      flush();
      if (input[i + 1] === "<") {
        // Ruling P4-k: a here-document is data. Its delimiter is read (quoted
        // or not), its body is skipped to the line that holds the delimiter
        // alone, and only the marker is remembered: the body is never judged
        // as commands.
        i += 2;
        let dashes = false;
        if (input[i] === "-") {
          dashes = true;
          i += 1;
        }
        let delimiter = "";
        if (input[i] === "'" || input[i] === '"') {
          const quote = input[i];
          i += 1;
          const end = input.indexOf(quote, i);
          if (end < 0) {
            unreadable = true;
            break;
          }
          delimiter = input.slice(i, end);
          i = end + 1;
        } else {
          while (i < input.length && !isSpaceChar(input[i]) && input[i] !== "\n" && input[i] !== ";" && input[i] !== "&" && input[i] !== "<" && input[i] !== ">") {
            delimiter += input[i];
            i += 1;
          }
        }
        if (delimiter.length === 0) {
          unreadable = true;
          break;
        }
        pendingHeredocs.push({ delimiter, dashes });
        tokens.push({ kind: "heredoc" });
        continue;
      }
      if (input[i + 1] === ">") {
        tokens.push({ kind: "redir", op: "<>" });
        i += 2;
        continue;
      }
      // An input redirect: the target is read, never written.
      tokens.push({ kind: "redir", op: "<" });
      i += 1;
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

/**
 * Skips the bodies of the pending here-documents, each to the line that holds
 * its delimiter alone (leading tabs for `<<-`). The bodies are data. An
 * unterminated body runs to the end of the command. Returns the index the
 * tokenizer continues from.
 */
function consumeHeredocBodies(
  input: string,
  from: number,
  queue: Array<{ delimiter: string; dashes: boolean }>,
): number {
  let at = from;
  while (queue.length > 0 && at <= input.length) {
    const pending = queue[0];
    let body = at;
    let closed = false;
    while (body <= input.length) {
      const lineEnd = input.indexOf("\n", body);
      const line = lineEnd < 0 ? input.slice(body) : input.slice(body, lineEnd);
      const candidate = pending.dashes ? line.replace(/^\t+/, "") : line;
      if (candidate === pending.delimiter) {
        at = lineEnd < 0 ? input.length : lineEnd + 1;
        closed = true;
        break;
      }
      if (lineEnd < 0) {
        at = input.length;
        closed = true;
        break;
      }
      body = lineEnd + 1;
    }
    void closed;
    queue.shift();
  }
  return at;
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
  // True when the piece carries a here-document operator (P4-k).
  heredoc?: boolean;
  // True when the piece was closed by a `)` of no open parenthesis: a pattern
  // of a `case`, which is data, not a command (P4-m).
  casePattern?: boolean;
  // The operator that closed the piece (`|`, `&&`, `;`...): a `|` means the
  // next piece reads this one's output (P4-ac).
  terminatedBy?: string;
}

// One item of the stream of a command, in the order of the shell: a piece, or an
// operator. The operators stay in the stream because a bracket opens and closes
// a list of commands even when it closes no piece, and a pipe after a closing
// bracket feeds the next command (Ruling P4-ac).
type StreamItem = { kind: "piece"; piece: Piece } | { kind: "op"; text: string };

interface ParseResult {
  pieces: Piece[];
  stream: StreamItem[];
  subcommands: string[];
  malformed: boolean;
  unbalanced: boolean;
}

function parseTokens(tokens: Token[]): ParseResult {
  const pieces: Piece[] = [];
  const stream: StreamItem[] = [];
  const subcommands: string[] = [];
  let current: Piece = { words: [], redirects: [] };
  let pendingRedir: RedirectOp | null = null;
  let malformed = false;
  let depth = 0;

  const flushPiece = (asCasePattern = false, op?: string): void => {
    if (current.words.length > 0 || current.redirects.length > 0) {
      if (asCasePattern) current.casePattern = true;
      if (op !== undefined) current.terminatedBy = op;
      pieces.push(current);
      stream.push({ kind: "piece", piece: current });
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
    if (tok.kind === "heredoc") {
      // Ruling P4-k: the piece carries a here-document; its body was skipped.
      current.heredoc = true;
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
    const closingBareParen = tok.text === ")" && depth === 0;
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
    if (PIECE_OPS.has(tok.text)) {
      flushPiece(closingBareParen, tok.text);
      stream.push({ kind: "op", text: tok.text });
    }
  }
  if (pendingRedir !== null) malformed = true;
  flushPiece();
  return { pieces, stream, subcommands, malformed, unbalanced: depth !== 0 };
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
  "export", "local", "readonly", "read", "declare", "typeset",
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
// Ruling P4-y: the names of variables that make the shell or a program load
// or run something else REFUSE, whatever their value, folded to the upper
// case before the read (P4-v: zsh ties the lower-case forms to these).
const REFUSED_ASSIGNMENT_NAMES = new Set([
  "PATH", "LD_PRELOAD", "LD_LIBRARY_PATH", "LD_AUDIT", "DYLD_INSERT_LIBRARIES",
  "DYLD_FRAMEWORK_PATH", "DYLD_LIBRARY_PATH", "BASH_ENV", "PROMPT_COMMAND",
  "PYTHONPATH", "PYTHONSTARTUP", "PYTHONHOME", "PYTHONUSERBASE", "NODE_PATH",
  "GIT_SSH", "GIT_SSH_COMMAND", "GIT_EXTERNAL_DIFF", "GIT_CONFIG_PARAMETERS",
  "FPATH", "CDPATH", "PERL5LIB", "PERL5OPT", "RUBYLIB", "RUBYOPT", "CLASSPATH",
  "JAVA_TOOL_OPTIONS", "JDK_JAVA_OPTIONS", "_JAVA_OPTIONS", "SHELLOPTS",
  "BASHOPTS", "ZDOTDIR",
]);
// A name of this list ASKS whatever its value: it changes how the shell
// reads, it loads nothing.
const ASK_ASSIGNMENT_NAMES = new Set(["IFS"]);

// Ruling P4-l (d), completed by P4-ab: the names whose value may name a
// program or arguments (a space), or name a program by its path.
const PROGRAM_TAKING_NAMES = new Set([
  "ENV", "NODE_OPTIONS", "PAGER", "GIT_PAGER", "MANPAGER", "EDITOR", "VISUAL",
]);

// Ruling P4-y part B: the programs whose arguments are judged as assignments
// even when the word is quoted (the shell strips the quotes before env and
// the carriers read them).
const QUOTED_ASSIGNMENT_PROGRAMS = new Set([
  "env", "export", "local", "declare", "typeset", "readonly",
]);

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

// Ruling P4-m: the keywords of the shell are structure, not programs. The
// complete list the classifier skips when it looks for the program of a piece.
const SHELL_KEYWORDS = new Set([
  "if", "then", "elif", "else", "fi", "for", "while", "until", "do", "done",
  "case", "esac", "in", "function", "select",
]);

// The keywords that open a compound whose body starts later at a keyword of
// the body (`repeat` and `foreach` are the loops of zsh, the shell of the
// tool), those keywords of the body, and those that close the compound
// (Ruling P4-ac: what a pipe feeds inside a compound).
const COMPOUND_HEADS = new Set(["if", "while", "until", "for", "select", "repeat", "foreach"]);
const COMPOUND_BODY = new Set(["do", "then"]);
const COMPOUND_ENDS = new Set(["fi", "done"]);

// The carriers the shell lets stand before a command, a compound included
// (`time while ...; do ...; done`, with the options of `time`; zsh `coproc`
// and `noglob`). They hide nothing of what follows them (Ruling P4-ac), and
// a negation is never the program of a piece.
const PIPE_PREFIX_WORDS = new Set([
  "time", "!", "nohup", "nice", "command", "exec", "builtin", "coproc", "noglob", "nocorrect",
]);

/** Whether a piece holds only a carrier and its options (`time`, `time -p`, `!`): nothing to run by itself before a group or a subshell. */
function isCarrierOnly(words: Word[]): boolean {
  if (words.length === 0 || !PIPE_PREFIX_WORDS.has(words[0].text)) return false;
  let afterCarrier = true;
  for (const w of words) {
    if (PIPE_PREFIX_WORDS.has(w.text)) {
      afterCarrier = true;
    } else if (afterCarrier && w.text.startsWith("-")) {
      continue;
    } else {
      return false;
    }
  }
  return true;
}

// Ruling P4-k: a here-document fed to one of these runs its body as code, and
// asks like `-c` does. Anything else reads the body as data.
const HEREDOC_CODE_PROGRAMS = new Set([
  "sh", "bash", "zsh", "python", "python3", "node", "ruby", "perl", "lua", "php", "eval",
]);

// Ruling P4-ac: the interpreters that run the code they read from the
// standard input.
const STDIN_CODE_PROGRAMS = new Set(["node", "bun", "python", "python3", "perl", "ruby", "deno"]);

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
// Ruling P4-aa: the options that make a shell run a file at its start.
// ---------------------------------------------------------------------------

const SHELL_STARTUP_OPTIONS = new Set(["--rcfile", "--init-file", "--profile"]);
const SHELLS_WITH_STARTUP_FILES = new Set(["bash", "sh", "zsh"]);

/** The deny for a startup-file option of bash, sh or zsh, or null. */
function shellStartupOptionVerdict(args: Word[]): string | null {
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    if (!w.text.startsWith("-")) continue;
    const eq = w.text.indexOf("=");
    const option = eq > 0 ? w.text.slice(0, eq) : w.text;
    if (SHELL_STARTUP_OPTIONS.has(option)) {
      return `Refused: the option "${option}" makes the shell run a file at its start.`;
    }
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
    // A path after `<rev>:` is judged as a path, whatever stands around it
    // (Ruling P4-q): the case folds (a disk of this Mac is case-insensitive),
    // a variable cannot be read, a glob can name anything.
    const colon = w.text.indexOf(":");
    if (colon > 0 && colon < w.text.length - 1) {
      const path = w.text.slice(colon + 1);
      const name = basename(path);
      if (w.text.includes("$")) {
        return { decision: "ask", reason: `Asks: "git ${sub}" reads from the history through a variable that could not be read.` };
      }
      if (GLOB_CHARS_RE.test(path)) {
        return { decision: "ask", reason: `Asks: "git ${sub}" reads from the history through a pattern that could not be read.` };
      }
      const pathSegments = path.split("/");
      if (
        isSecretBasename(name) ||
        isSecretBasename(name.toLowerCase()) ||
        pathSegments.some((s) => SECRET_SEGMENTS.has(s) || SECRET_SEGMENTS.has(s.toLowerCase()))
      ) {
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

/**
 * Ruling P4-r: the head of git. The global options take their value in a
 * separate word, so the subcommand is the first word that is neither an
 * option nor the value of one. `-c` and `--config-env` with a name of
 * execution refuse; another `-c name=value` keeps the verdict of its
 * subcommand; `-C`, `--git-dir` and `--work-tree` are judged as paths;
 * `--exec-path` with a value refuses. A word read as the subcommand that is
 * not a known subcommand of git asks: the command could not be cut with
 * certainty. Then the subcommand is judged as it is.
 */
const GIT_GLOBAL_VALUE_OPTIONS = new Set([
  "-c", "-C", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env",
]);

// The subcommands of git the classifier knows; a word read as the subcommand
// beyond this list asks.
const GIT_KNOWN_SUBCOMMANDS = new Set([
  "add", "am", "apply", "archive", "bisect", "blame", "branch", "bundle", "checkout",
  "cherry", "cherry-pick", "clean", "clone", "commit", "config", "count-objects",
  "describe", "diff", "difftool", "fetch", "format-patch", "fsck", "gc", "grep",
  "cat-file", "help", "init", "log", "ls-files", "maintenance", "merge", "mergetool", "mv",
  "notes", "pull", "push", "range-diff", "rebase", "reflog", "remote", "repack",
  "replace", "request-pull", "reset", "restore", "rev-parse", "revert", "rm",
  "show", "show-branch", "sparse-checkout", "stage", "stash", "status", "switch",
  "tag", "update-index", "verify-commit", "verify-tag", "version", "whatchanged",
  "worktree",
]);

// The configuration names of git that make it run or load another program.
function gitExecutionConfigName(value: string): string | null {
  const name = (value.includes("=") ? value.slice(0, value.indexOf("=")) : value).toLowerCase();
  if (name.length === 0) return null;
  const exact = new Set([
    "core.sshcommand", "core.gitproxy", "core.pager", "core.editor", "core.askpass",
    "core.fsmonitor", "core.hookspath", "credential.helper", "diff.external",
    "sequence.editor", "sendemail.sendmail", "sendemail.sendmailcmd", "gpg.program",
    "interactive.difffilter", "web.browser", "help.browser",
  ]);
  if (exact.has(name)) return name;
  const parts = name.split(".");
  if (parts[0] === "filter" && ["clean", "smudge", "process"].includes(parts[parts.length - 1])) return name;
  if (parts[0] === "pager") return name;
  if (parts[0] === "diff" && parts[parts.length - 1] === "textconv") return name;
  if (parts[0] === "gpg" && parts[parts.length - 1] === "program") return name;
  return null;
}

/** The ask for a path option of git (`-C`, `--git-dir`, `--work-tree`): outside the project or a folder of secrets. */
function gitPathOptionAsk(
  option: string,
  value: string,
  folder: string,
  project: string,
  home: string,
  credentialFiles: readonly string[]
): CommandVerdict | null {
  const resolved = resolvePathWord(value, folder, home);
  const secret = isSecretPath(resolved, home, credentialFiles);
  if (secret.secret) {
    return secretAsk(`Asks: the command works in ${secret.reason.charAt(0).toLowerCase()}${secret.reason.slice(1)}`, secret);
  }
  if (!isInside(resolved, project)) {
    return { decision: "ask", reason: `Asks: "git ${option} ${value}" works outside the project.` };
  }
  return null;
}

function gitAskVerdict(
  args: Word[],
  folder: string,
  project: string,
  home: string,
  credentialFiles: readonly string[]
): CommandVerdict | null {
  let i = 0;
  let sub: string | null = null;
  let rest: Word[] = [];
  while (i < args.length) {
    const w = args[i];
    if (!w.text.startsWith("-")) {
      sub = w.text;
      rest = args.slice(i + 1);
      break;
    }
    const eq = w.text.indexOf("=");
    const option = eq > 0 ? w.text.slice(0, eq) : w.text;
    const attached = eq > 0 ? w.text.slice(eq + 1) : null;
    const valueOf = (): string | null => (attached !== null ? attached : args[i + 1]?.text ?? null);
    if (option === "--exec-path") {
      if (valueOf() !== null) {
        return { decision: "deny", reason: 'Refused: "--exec-path" makes git run its subcommands from a chosen folder.' };
      }
      i += 1;
      continue;
    }
    if (option === "-c" || option === "--config-env") {
      const value = valueOf();
      if (value === null) {
        i += 1;
        continue;
      }
      const execution = gitExecutionConfigName(value);
      if (execution !== null) {
        return { decision: "deny", reason: `Refused: the configuration "${execution}" makes git run another program.` };
      }
      i += attached !== null ? 1 : 2;
      continue;
    }
    if (option === "-C" || option === "--git-dir" || option === "--work-tree") {
      const value = valueOf();
      if (value !== null) {
        const askPath = gitPathOptionAsk(option, value, folder, project, home, credentialFiles);
        if (askPath !== null) return askPath;
      }
      i += attached !== null ? 1 : 2;
      continue;
    }
    if (option === "--namespace" || option === "--super-prefix") {
      i += attached !== null ? 1 : 2;
      continue;
    }
    // A flag without value: the subcommand follows.
    i += 1;
  }
  if (sub === null) return null;
  if (!GIT_KNOWN_SUBCOMMANDS.has(sub)) {
    return { decision: "ask", reason: `Asks: "${sub}" is not a known subcommand of git, so the command could not be read with certainty.` };
  }
  return gitSubVerdict(sub, rest);
}

function gitSubVerdict(
  sub: string,
  rest: Word[]
): CommandVerdict | null {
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
    // Ruling P4-t: apply writes the patch of a stash into the folder, like
    // pop, and asks with the reason of the patch. Drop keeps its verdict: it
    // deletes a stash inside the repository, it writes no patch out.
    if (name === "apply") {
      return ask('Asks: "git stash apply" writes the patch of the stash into the folder.');
    }
    if (name === "drop" || name === "clear" || name === "pop") {
      return ask(`Asks: "git stash ${name}" drops or restores stashed work.`);
    }
    // Ruling P4-q: the patch of a stash may hold a secrets file's content.
    if ((name === "show" || name === null) && (hasExactFlag(rest, ["-p"]) || hasLongFlag(rest, "--patch"))) {
      return ask('Asks: "git stash show -p" prints the patch of the stash, which may hold a file of secrets.');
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
// Ruling P4-z: the flag of inline code of each interpreter. A word holds the
// flag of code when it is the exact flag, when it is the long flag with its
// value attached, or when it is a cluster of short flags that holds the
// letter of code (node and bun: e or p; ruby: e only, never E; perl: e or E).
// For python, a word that starts with -c and is longer than two characters is
// -c with its code attached.
const INLINE_CODE_EXACT = new Set(["-e", "-p", "--eval", "--print"]);
const INLINE_CODE_LONG_ATTACHED = ["--eval", "--print"];

function inlineCodeWord(program: string, w: Word): boolean {
  const text = w.text;
  if (program === "python" || program === "python3") {
    return text.startsWith("-c") && text.length > 2;
  }
  if (program === "ruby") {
    if (text === "-e") return true;
    if (INLINE_CODE_LONG_ATTACHED.some((flag) => text === flag || text.startsWith(`${flag}=`))) return true;
    return /^-[a-zA-Z]*e/.test(text);
  }
  if (program === "perl") {
    if (text === "-e") return true;
    return /^-[a-zA-Z]*[eE]/.test(text);
  }
  // node and bun: the letters of code are e and p.
  if (text === "-e" || text === "-p") return true;
  if (INLINE_CODE_LONG_ATTACHED.some((flag) => text === flag || text.startsWith(`${flag}=`))) return true;
  return /^-[a-zA-Z]*[ep]/.test(text);
}

/** The arguments before the double dash: after it, every word is a file name (`node -- -e code` runs a file named "-e"). */
function argsBeforeSeparator(args: Word[]): Word[] {
  const index = args.findIndex((w) => w.text === "--");
  return index === -1 ? args : args.slice(0, index);
}

/** Whether the program, at these arguments, holds a flag of inline code, and the word to name in the reason. */
function inlineCodeAsk(program: string, args: Word[]): CommandVerdict | null {
  // The subcommand `eval` of deno runs its argument as code.
  if (program === "deno") {
    const sub = subcommandOf(args);
    if (sub === "eval") return { decision: "ask", reason: 'Asks: "deno eval" runs arbitrary code.' };
    return null;
  }
  // The flags of code of bun also stand after `bun run`.
  let words = argsBeforeSeparator(args);
  if (program === "bun" && args[0]?.text === "run") words = args.slice(1);
  for (const w of words) {
    if (!w.text.startsWith("-")) continue;
    if (inlineCodeWord(program, w)) {
      const named = INLINE_CODE_LONG_ATTACHED.find((flag) => w.text === flag || w.text.startsWith(`${flag}=`)) ?? w.text;
      return { decision: "ask", reason: `Asks: "${program} ${named}" runs arbitrary code.` };
    }
  }
  return null;
}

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
  home: string,
  credentialFiles: readonly string[]
): CommandVerdict | null {
  const always = ALWAYS_ASK.get(program);
  if (always !== undefined) return { decision: "ask", reason: always };
  if (program === "env" && envCommandWords(args).length === 0) {
    return { decision: "ask", reason: 'Asks: "env" alone may expose the environment.' };
  }
  if (program === "git") return gitAskVerdict(args, folder, project, home, credentialFiles);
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
    case "deno":
      return inlineCodeAsk(program, args);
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
    case "bun": {
      const inline = inlineCodeAsk(program, args);
      if (inline !== null) return inline;
      return bunAskVerdict(args);
    }
    case "node":
      return inlineCodeAsk(program, args);
    case "python":
    case "python3": {
      const flags = argsBeforeSeparator(args);
      if (hasExactFlag(flags, ["-c"])) {
        return { decision: "ask", reason: `Asks: "${program} -c" runs arbitrary code.` };
      }
      // Ruling P4-z: -c with its code attached in the same word.
      if (flags.some((w) => w.text.startsWith("-c") && w.text.length > 2)) {
        return { decision: "ask", reason: `Asks: "${program} -c" runs arbitrary code.` };
      }
      // A package added or removed through the pip module of a launcher.
      const pipSub = moduleSubcommand(args, "pip");
      if (pipSub === "install" || pipSub === "uninstall" || pipSub === "download") {
        return { decision: "ask", reason: `Asks: "${program} -m pip ${pipSub}" installs or removes software.` };
      }
      return null;
    }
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
    case "perl": {
      const flags = argsBeforeSeparator(args);
      if (hasExactFlag(flags, ["-e"])) {
        return { decision: "ask", reason: `Asks: "${program} -e" runs arbitrary code.` };
      }
      // Ruling P4-z: the letter of code with its code attached in the same word.
      if (flags.some((w) => inlineCodeWord(program, w))) {
        return { decision: "ask", reason: `Asks: "${program} -e" runs arbitrary code.` };
      }
      return null;
    }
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

// Ruling P4-ad: the null device keeps nothing, and the two streams are where
// the tool reads the output already. A redirect to one of them writes nowhere.
const NOWHERE_DEVICES = new Set(["/dev/null", "/dev/stdout", "/dev/stderr"]);

/** Whether a redirect of the piece writes to a place (the null device and the streams of the tool write nowhere). */
function hasWriteRedirect(redirects: Redirect[]): boolean {
  return redirects.some((r) => r.op !== "<" && !NOWHERE_DEVICES.has(r.target));
}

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
  // A "cd" that left the project makes every later piece that writes ask. A
  // file of secrets is judged before the place of the write: the question
  // names the file when there is one, and a file of credentials of another
  // tool keeps its mark whatever rule asked. The words are judged as rule 6
  // judges them, the targets of the redirects as the loop below does.
  if (escaped && (hasWriteRedirect(piece.redirects) || isWriter(program, args))) {
    const byWord = secretVerdict(piece.words, program, folder, home, credentialFiles);
    if (byWord !== null) return byWord;
    for (const redirect of piece.redirects) {
      if (redirect.target.includes("$")) continue;
      const resolved = resolvePathWord(redirect.target, folder, home);
      const hit = isSecretPath(resolved, home, credentialFiles);
      if (hit.secret) {
        return secretAsk(`Asks: the command touches a file of secrets: ${basename(resolved)}.`, hit);
      }
    }
    return { decision: "ask", reason: WRITES_OUTSIDE };
  }
  for (const redirect of piece.redirects) {
    if (redirect.op === "<") {
      // An input redirect is a read, never a write: judged as a path word.
      if (redirect.target.includes("$")) continue;
      const resolved = resolvePathWord(redirect.target, folder, home);
      const secret = isSecretPath(resolved, home, credentialFiles);
      if (secret.secret) {
        return secretAsk(`Asks: the command reads a file of secrets: ${basename(resolved)}.`, secret);
      }
      continue;
    }
    if (redirect.target.includes("$")) {
      return { decision: "ask", reason: UNKNOWN_LOCATION };
    }
    if (NOWHERE_DEVICES.has(redirect.target)) continue;
    const resolved = resolvePathWord(redirect.target, folder, home);
    const written = isSecretPath(resolved, home, credentialFiles);
    if (written.secret) {
      return secretAsk(`Asks: the command touches a file of secrets: ${basename(resolved)}.`, written);
    }
    if (!isInside(resolved, project)) {
      return { decision: "ask", reason: WRITES_OUTSIDE };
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

/** The ask reason for a hit of `isSecretPath`: the precise wording of the hit is kept (a folder of secrets, a file of secrets, a file of agent credentials). */
function secretHitReason(secret: { secret: boolean; reason: string }, fallbackName: string): string {
  void fallbackName;
  return `Asks: the command touches ${secret.reason.charAt(0).toLowerCase()}${secret.reason.slice(1)}`;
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
      // Ruling P4-n: a word that cannot be read is a question only when the
      // program reads, copies, sends, archives or writes what it names.
      const acts = program !== null && (SUB_READER_PROGRAMS.has(program) || WRITERS.has(program) || ARG_WRITERS.has(program));
      if (!printsOnly && acts) {
        return { decision: "ask", reason: UNCERTAIN_REASON };
      }
      continue;
    }
    const reason = wordSecretReason(w.text, folder, home, credentialFiles);
    if (reason !== null) return secretAsk(reason);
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
  // Same class: the later piece wins, and keeps the mark of the earlier one.
  return a.agentKey === true && b.agentKey !== true ? { ...b, agentKey: true } : b;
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

/**
 * Ruling P4-l: the verdict the assignment words of a piece add. A literal
 * value asks nothing (a); a value that is a substitution is judged by its
 * inner command, which the parser merged already (b); a dangerous name asks
 * whatever the value (c); a value that names a file of secrets is judged as
 * the letters of a command (f); a name that takes a program asks when the
 * value holds a space or is unknown (d); ENV asks when its value holds a
 * slash (e).
 */
function assignmentsVerdict(
  words: Word[],
  folder: string,
  home: string,
  credentialFiles: readonly string[],
  judgeQuoted = false
): CommandVerdict | null {
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    // Ruling P4-y part B: in the pieces of env and of the carriers, a word
    // whose quotes are removed has the shape of an assignment is judged as
    // one.
    if (!(isAssignmentWord(w) || (judgeQuoted && ASSIGNMENT_RE.test(w.text)))) continue;
    const eq = w.text.indexOf("=");
    // Ruling P4-v: the name is folded to its lower case before the tables are
    // read: zsh ties path to PATH, fpath to FPATH, cdpath to CDPATH, manpath
    // to MANPATH, mailpath to MAILPATH.
    const name = w.text.slice(0, eq);
    const folded = name.toLowerCase();
    const value = w.text.slice(eq + 1);
    const next = words[i + 1];
    const valueIsSubstitution = value.length === 0 && next !== undefined && next.text.startsWith("$(");
    // Ruling P4-y: a name that makes the shell or a program run or load
    // something else REFUSES, under neither setting is it lifted, with the
    // name as the model wrote it.
    if (REFUSED_ASSIGNMENT_NAMES.has(folded.toUpperCase()) || folded.toUpperCase().startsWith("GIT_CONFIG_")) {
      return {
        decision: "deny",
        reason: `Refused: the assignment of "${name}" changes what the shell runs or loads. Call the program by its path instead.`,
      };
    }
    // Ruling P4-y: IFS stays an ask whatever its value: it splits words, it
    // loads nothing.
    if (ASK_ASSIGNMENT_NAMES.has(folded.toUpperCase())) {
      return { decision: "ask", reason: `Asks: the assignment of "${name}" changes how words are split.` };
    }
    if (valueIsSubstitution) {
      if (PROGRAM_TAKING_NAMES.has(folded.toUpperCase())) {
        return {
          decision: "ask",
          reason: `Asks: the value of "${name}" is not known, and it may name a program or arguments.`,
        };
      }
      continue;
    }
    // (f) The value is judged as the letters of a command, word by word: a
    // value like "ssh -i ~/.ssh/id_ed25519" names a file of secrets.
    for (const part of value.split(/\s+/)) {
      const reason = part.length === 0 ? null : wordWithoutBracesReason(part, folder, home, credentialFiles);
      if (reason !== null) {
        return secretAsk(reason.replace(/^Asks: the command touches/, "Asks: the value of the assignment touches"));
      }
    }
    // Ruling P4-ab: a name that takes a program asks when the value holds a
    // space, or names a program by its path (a slash anywhere, or a first
    // character that is a dot, a tilde or a dollar).
    if (PROGRAM_TAKING_NAMES.has(folded.toUpperCase())) {
      if (/\s/.test(value)) {
        return { decision: "ask", reason: `Asks: the value of "${name}" names a program or arguments.` };
      }
      if (value.includes("/") || /^[.~$]/.test(value)) {
        return { decision: "ask", reason: `Asks: the value of "${name}" names a program by its path.` };
      }
    }
  }
  return null;
}

function classifyPiece(
  piece: Piece,
  project: string,
  folder: string,
  home: string,
  escaped: boolean,
  credentialFiles: readonly string[],
  pipedInto = false
): PieceOutcome {
  const words = piece.words;

  // Ruling P4-m: the keywords of the shell are structure, not programs. The
  // program of the piece is the first word that is neither an assignment nor
  // a keyword; a piece that holds only structure has nothing to run.
  if (piece.casePattern) {
    return { verdict: { decision: "safe", reason: "Safe: nothing to run." } };
  }
  let program: Word | null = null;
  let programIndex = -1;
  if (words[0]?.text === "case") {
    // The selector of a `case` is data: the word is matched, never run.
    return { verdict: { decision: "safe", reason: "Safe: nothing to run." } };
  }
  if (words[0]?.text === "for") {
    // The list of a `for`: its items are data. The commands of the body are
    // separate pieces, judged on their own.
    return { verdict: { decision: "safe", reason: "Safe: nothing to run." } };
  }
  if (
    (words[0]?.text === "repeat" && words.length === 2 && /^[0-9]+$/.test(words[1].text)) ||
    (words[0]?.text === "foreach" && words.length === 2)
  ) {
    // The count of a `repeat`, the variable of a `foreach` (zsh): data, like the list of a `for`.
    return { verdict: { decision: "safe", reason: "Safe: nothing to run." } };
  }
  for (let i = 0; i < words.length; i++) {
    // A negation is not the program either (Ruling P4-ac): what follows it is judged as the command it is.
    if (isAssignmentWord(words[i]) || SHELL_KEYWORDS.has(words[i].text) || words[i].text === "!") continue;
    // Ruling P4-y part B: a word whose text, quotes removed, has the shape of
    // an assignment is judged as one when the program carries assignments
    // (env, the carriers, xargs env); it stands before that program.
    if (ASSIGNMENT_RE.test(words[i].text)) continue;
    program = words[i];
    programIndex = i;
    break;
  }
  const args = programIndex >= 0 ? words.slice(programIndex + 1) : [];
  const programName = program !== null ? program.text : null;
  // The pieces where assignments are judged with their quotes removed: env,
  // the declaration carriers, and env reached through xargs.
  const judgeQuoted =
    programName !== null &&
    (QUOTED_ASSIGNMENT_PROGRAMS.has(programName) ||
      (programName === "xargs" && args.some((w) => w.text === "env")));

  // Rule 1: a wrapper classifies its held text alone, then merges.
  const wrapper = detectWrapper(programName, args, folder, home);
  let wrapperVerdict: CommandVerdict | null = null;
  if (wrapper !== null) {
    if (wrapper.text === null) {
      wrapperVerdict = { decision: "ask", reason: UNCERTAIN_REASON };
    } else {
      wrapperVerdict = classifyCommandIn(wrapper.text, project, wrapper.folder ?? folder, home, escaped, credentialFiles, pipedInto);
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
  // Ruling P4-aa: an option that makes a shell run a file at its start
  // refuses, whatever else the command holds.
  if ((ordered === null || ordered.decision !== "deny") && (programName === "bash" || programName === "sh" || programName === "zsh")) {
    const startup = shellStartupOptionVerdict(args);
    if (startup !== null) {
      const refuse = { decision: "deny" as const, reason: startup };
      ordered = ordered === null ? refuse : mergeVerdicts(ordered, refuse);
    }
  }
  // Ruling P4-f: a substitution is judged by what it can name. Merged, so a
  // refusal of the inner command or of this rule keeps its priority.
  const fromSubstitution = substitutionVerdict(words);
  if (fromSubstitution !== null) {
    ordered = ordered === null ? fromSubstitution : mergeVerdicts(ordered, fromSubstitution);
  }
  // Ruling P4-l: an assignment is not a question by itself. A literal value
  // asks nothing; a dangerous name, a value that names a program or a file of
  // secrets, asks. In the pieces of env and of the carriers, the quoted
  // assignments are judged too (P4-y part B).
  if (ordered === null) {
    ordered = assignmentsVerdict(words, folder, home, credentialFiles, judgeQuoted);
  }
  // Ruling P4-k: a here-document fed to a shell or an interpreter is code.
  if (ordered === null && piece.heredoc === true && programName !== null && HEREDOC_CODE_PROGRAMS.has(programName)) {
    ordered = { decision: "ask", reason: `Asks: "${programName} <<EOF" runs arbitrary code.` };
  }
  // Ruling P4-ac: an interpreter that reads its code from the standard input
  // (on the right of a pipe, or with the dash as its script) asks. An
  // interpreter with a script that is not the dash keeps its verdict.
  if (ordered === null && programName !== null && STDIN_CODE_PROGRAMS.has(programName)) {
    const piped = pipedInto === true;
    // `deno run -` reads its script from the standard input like `deno -`.
    const held = programName === "deno" && args[0]?.text === "run" ? args.slice(1) : args;
    // After a double dash every word is a file name: `node -- -e code` runs a file named "-e".
    const separator = held.findIndex((w) => w.text === "--");
    const options = argsBeforeSeparator(held);
    const named = separator === -1 ? [] : held.slice(separator + 1);
    const dash = options.some((w) => w.text === "-");
    const scripts = [...options.filter((w) => w.text !== "-" && !w.text.startsWith("-")), ...named];
    if ((piped || dash) && scripts.length === 0) {
      ordered = { decision: "ask", reason: `Asks: "${programName}" reads its code from the standard input.` };
    }
  }
  // Rule 4: the table of questions.
  if (ordered === null && programName !== null) {
    ordered = askVerdict(programName, args, folder, project, home, credentialFiles);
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
      // Ruling P4-l (b): a substitution that is the value of an assignment is
      // captured, not run; its inner command was judged and merged already.
      const programIsCapturedValue =
        program !== null &&
        program.text.startsWith("$(") &&
        programIndex > 0 &&
        isAssignmentWord(words[programIndex - 1]) &&
        words[programIndex - 1].text.endsWith("=");
      if (!programIsCapturedValue) {
        ordered = { decision: "ask", reason: `Asks: "${programName}" is not on the allowlist.` };
      }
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
  credentialFiles: readonly string[],
  // Ruling P4-ac: the command is held by a piece a pipe feeds (a carrier on the right of the
  // pipe hands its standard input to what it holds), so its first piece reads that input.
  piped = false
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
  // Ruling P4-ac: what a pipe feeds. The standard input of a command is the
  // output of the command before it when a pipe stands between them, else the
  // input of the list it stands in: the whole command, the body of a compound,
  // the inside of a group or of a subshell. A list that opens right after a
  // pipe is fed by it, and so is every command it holds that no pipe of the
  // list feeds something else. The stack holds the input of the lists open at
  // this point; `afterPipe` says that a pipe stands right before.
  const listInputs: boolean[] = [piped];
  const compounds: Array<{ input: boolean; body: boolean }> = [];
  let afterPipe = false;
  for (let index = 0; index < parsed.stream.length; index++) {
    const item = parsed.stream[index];
    if (item.kind === "op") {
      // The empty pair of a function without a name (zsh, `( ) { ...; }`) runs
      // nothing of its own: the pipe before it still feeds the body.
      const next = parsed.stream[index + 1];
      if (item.text === "(" && next !== undefined && next.kind === "op" && next.text === ")") {
        index += 1;
        continue;
      }
      if (item.text === "(" || item.text === "{") {
        listInputs.push(afterPipe || listInputs[listInputs.length - 1]);
      } else if ((item.text === ")" || item.text === "}") && listInputs.length > 1) {
        listInputs.pop();
      }
      afterPipe = item.text === "|";
      continue;
    }
    const piece = item.piece;
    // The keywords of a compound stand at the head of a piece (`do` before a
    // compound nested in a body, `else` before an `if`), behind the carriers
    // the shell lets stand there (`time while ...; do ...; done`). A head
    // remembers the input of its compound, read where the head stands; its
    // body opens a list that reads that input; its end closes the list. The
    // items of a `case` are a list at once.
    const inputHere = (): boolean => afterPipe || listInputs[listInputs.length - 1];
    let afterCarrier = false;
    let opensCompound = false;
    for (const w of piece.words) {
      if (PIPE_PREFIX_WORDS.has(w.text)) {
        afterCarrier = true;
        continue;
      }
      if (afterCarrier && w.text.startsWith("-")) continue;
      afterCarrier = false;
      if (COMPOUND_HEADS.has(w.text)) {
        compounds.push({ input: inputHere(), body: false });
        opensCompound = true;
      } else if (w.text === "case") {
        compounds.push({ input: inputHere(), body: true });
        listInputs.push(inputHere());
        opensCompound = true;
      } else if (COMPOUND_BODY.has(w.text)) {
        const compound = compounds[compounds.length - 1];
        if (compound !== undefined && !compound.body) {
          compound.body = true;
          listInputs.push(compound.input);
        }
      } else if (COMPOUND_ENDS.has(w.text) || w.text === "esac") {
        const compound = compounds.pop();
        if (compound !== undefined && compound.body && listInputs.length > 1) listInputs.pop();
      } else if (w.text !== "else" && w.text !== "elif") {
        break;
      }
    }
    // The piece ends where a group or a subshell opens.
    const beforeAList = piece.terminatedBy === "(" || piece.terminatedBy === "{";
    // A carrier alone (`time`, `time -p`) runs nothing of its own before that
    // group or subshell.
    if (isCarrierOnly(piece.words) && beforeAList) continue;
    // Read again after the keywords: the piece that opens a body stands in the list it opens.
    const outcome = classifyPiece(piece, project, currentFolder, home, currentEscaped, credentialFiles, inputHere());
    verdict = mergeVerdicts(verdict, outcome.verdict);
    // The pipe feeds the compound a head opens, and the list that opens right
    // after the head is its body (zsh: `repeat 3 { ...; }`, `foreach f ( ... ) do ...; done`).
    afterPipe = piece.terminatedBy === "|" || (afterPipe && opensCompound && beforeAList);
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
  "secret.json",
  "secret.yaml",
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
  "secret.json",
  "secret.yaml",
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

/** What `isSecretPath` answers: whether the path is a file of secrets, and why. */
export interface SecretHit {
  secret: boolean;
  reason: string;
  /** True when the hit is one of the files of credentials the adapters of the other tools answer. */
  agent?: true;
}

// True when the absolute path is a file of secrets. The generic secrets are judged here; the
// files of credentials of the tools come from the list their adapters answer. The reason names
// the file, never its content.
export function isSecretPath(
  absolutePath: string,
  home: string,
  credentialFiles: readonly string[] = []
): SecretHit {
  const normalized = normalizePosixPath(absolutePath);
  const name = basename(normalized);
  const secret = (why: string): SecretHit => ({ secret: true, reason: why });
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
      return { secret: true, reason: `A ${OTHER_TOOL_KEY}: ${name}.`, agent: true };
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
): SecretHit {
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
    // Ruling P4-p: the literal assignments the command itself sets are read
    // when a later word uses their variable.
    const literals = new Map<string, string>();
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
        // Ruling P4-o: the pattern operands of the programs that glob by
        // themselves (quoted or not) are judged on what they really name.
        const selfGlob = selfGlobVerdict(programName, piece.words.slice(programIndex + 1), current, home, credentialFiles, literals);
        if (selfGlob !== null) return selfGlob;
        for (const w of piece.words) {
          if (w.text.startsWith("-") || w.text.startsWith("$(")) continue;
          const homeExpanded = expandHomePrefix(w.text, home);
          let word = homeExpanded ?? w.text;
          // Ruling P4-p and P4-w: the substitution of the literals comes
          // before every gate: a variable the command set to a literal is
          // read as that literal, alone or inside a word; a variable that is
          // not known asks when the program acts on what it names.
          const fromVariable = word.includes("$");
          if (fromVariable) {
            const unknown = unknownNamedVariable(word, literals);
            if (unknown !== null) {
              const reason = `Asks: the word "${w.text}" holds a variable ("${unknown}") that could not be read, and ${programName ?? "the command"} would act on what it names.`;
              return { decision: "ask", reason };
            }
            word = substituteLiterals(word, literals) ?? word;
          }
          // Ruling P4-g: an unescaped wildcard word is judged on its
          // expansion. Ruling P4-p: a word a variable turned into a plain
          // path is judged on the path it names. An escaped or quoted star is
          // a literal name, judged by its letters alone.
          const isPattern = GLOB_CHARS_RE.test(word) && (w.hasUnquotedGlob || fromVariable);
          if (!isPattern) {
            if (fromVariable) {
              const plain = plainWordGate(w.text, word, current, home, credentialFiles);
              if (plain !== null) return plain;
            }
            continue;
          }
          const gate = wildcardWordGate(word, current, home, credentialFiles);
          if (gate !== null) return gate;
        }
      }
      // The folder a later piece resolves against follows a change of directory.
      if (programName === "cd" || programName === "pushd") {
        const rest = piece.words.slice(programIndex + 1);
        current = cdDestination(firstNonOptionArg(rest), current, project, home).to;
      }
      // Ruling P4-x: the assignments of the piece feed the words of the
      // pieces after it, but an assignment whose value holds a substitution,
      // a variable or a glob is not a literal: the variable stays unknown.
      for (let wi = 0; wi < piece.words.length; wi++) {
        const w = piece.words[wi];
        if (!isAssignmentWord(w)) continue;
        const eq = w.text.indexOf("=");
        const name = w.text.slice(0, eq);
        const value = w.text.slice(eq + 1);
        const valueIsSubstitution = value.length === 0 && piece.words[wi + 1]?.text.startsWith("$(");
        // A value holding a glob is registered as its literal text: the shell
        // assigns the literal, and P4-w judges the expansion of the pattern
        // the command built. A value that holds a substitution or a variable
        // is not registered (Ruling P4-x): the variable stays unknown.
        if (
          name.length > 0 &&
          value.length > 0 &&
          !valueIsSubstitution &&
          !value.includes("$") &&
          !value.includes("`") &&
          !value.includes("(")
        ) {
          literals.set(name, value);
        }
      }
    }
    return null;
  };
  return scan(parsed.pieces, parsed.subcommands, project);
}

/**
 * The first variable of the word that is neither a literal of the command nor
 * a special parameter of the shell (`$1`, `$@`, `$0`...): null when every
 * named variable is known. A named variable that is not known is the ask of
 * P4-p; a special parameter is the script's own and is judged as it stands.
 */
function unknownNamedVariable(word: string, literals: Map<string, string>): string | null {
  let i = 0;
  while (i < word.length) {
    if (word[i] !== "$") {
      i += 1;
      continue;
    }
    if (word.slice(i, i + 2) === "${") {
      const close = word.indexOf("}", i + 2);
      if (close < 0) return null;
      const name = word.slice(i + 2, close);
      if (literals.has(name)) {
        i = close + 1;
        continue;
      }
      if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && name !== "_") return name;
      i = close + 1;
      continue;
    }
    let j = i + 1;
    while (j < word.length && /[A-Za-z0-9_]/.test(word[j])) j += 1;
    const name = word.slice(i + 1, j);
    if (name.length === 0) {
      i += 1;
      continue;
    }
    if (literals.has(name)) {
      i = j;
      continue;
    }
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && name !== "_") return name;
    i = j;
  }
  return null;
}

/** Replaces every known `$NAME` and `${NAME}` of a word with its literal; a special parameter of the shell stays as it stands. */
function substituteLiterals(word: string, literals: Map<string, string>): string | null {
  let out = "";
  let i = 0;
  while (i < word.length) {
    const c = word[i];
    if (c === "$") {
      if (word.slice(i, i + 2) === "${") {
        const close = word.indexOf("}", i + 2);
        if (close < 0) return null;
        const name = word.slice(i + 2, close);
        if (literals.has(name)) {
          out += literals.get(name);
          i = close + 1;
          continue;
        }
        return null;
      }
      let j = i + 1;
      while (j < word.length && /[A-Za-z0-9_]/.test(word[j])) j += 1;
      const name = word.slice(i + 1, j);
      if (name.length === 0) {
        out += c;
        i += 1;
        continue;
      }
      if (literals.has(name)) {
        out += literals.get(name);
        i = j;
        continue;
      }
      return null;
    }
    out += c;
    i += 1;
  }
  return out;
}

// Ruling P4-o: the programs that glob their pattern operands by themselves,
// and the options that hold such a pattern. `--exclude` is not judged: it
// removes files from a search, it never reads them.
const SELF_GLOB_PROGRAMS = new Set(["find", "grep", "egrep", "fgrep", "rg", "ag"]);
const SELF_GLOB_BASENAME_OPTIONS = new Set(["-name", "-iname", "--include", "--glob", "-g"]);
const SELF_GLOB_PATH_OPTIONS = new Set(["-path", "-ipath", "-regex", "-iregex"]);

/** How one pattern option matches: basenames or paths, folded or not, glob or regular expression. */
interface PatternOperand {
  value: string;
  basename: boolean;
  fold: boolean;
  regex: boolean;
}

function patternOperandOf(option: string, value: string): PatternOperand | null {
  if (option === "-name") return { value, basename: true, fold: false, regex: false };
  if (option === "-iname") return { value, basename: true, fold: true, regex: false };
  if (option === "-path") return { value, basename: false, fold: false, regex: false };
  if (option === "-ipath") return { value, basename: false, fold: true, regex: false };
  if (option === "-regex") return { value, basename: false, fold: false, regex: true };
  if (option === "-iregex") return { value, basename: false, fold: true, regex: true };
  if (option === "--include" || option === "--glob" || option === "-g") {
    return { value, basename: true, fold: false, regex: false };
  }
  return null;
}

/** Whether a walked file is named by the operand. */
function operandMatches(operand: PatternOperand, root: string, path: string): boolean {
  const relative = path.startsWith(root) ? path.slice(root.length).replace(/^\//, "") : path;
  const target = operand.basename ? basename(path) : relative;
  const folded = operand.fold ? target.toLowerCase() : target;
  const value = operand.fold ? operand.value.toLowerCase() : operand.value;
  if (operand.regex) {
    try {
      return new RegExp(value).test(folded);
    } catch {
      return false;
    }
  }
  // A ripgrep glob matches a path too: `*.ts` names `src/a.ts` as find names
  // its basenames, so one matcher serves both.
  return globMatch(value, folded);
}

/**
 * Ruling P4-p: a word a variable turned into a plain path is judged on the
 * path each of its words names. Null when none is a file of secrets.
 */
function plainWordGate(
  shown: string,
  word: string,
  folder: string,
  home: string,
  credentialFiles: readonly string[]
): RuntimeGate | null {
  for (const part of word.split(/\s+/)) {
    if (part.length === 0 || part.startsWith("-")) continue;
    const expanded = expandTilde(part, folder);
    const combined = expanded.startsWith("/") ? expanded : join(folder, expanded);
    const details = resolvePathDetails(combined);
    if (isSecretRealPath(details.path, home, credentialFiles).secret) {
      const real = basename(details.path);
      return { decision: "refuse", reason: `Refused: "${shown}" names a file of secrets: ${real}.` };
    }
  }
  return null;
}

/**
 * Ruling P4-o, the run-time side: the pattern operands of find, grep and
 * their siblings are expanded against a bounded walk of the folder, and a
 * file of secrets among the names refuses the command.
 */
function selfGlobVerdict(
  program: string | null,
  args: Word[],
  folder: string,
  home: string,
  credentialFiles: readonly string[],
  literals: Map<string, string>
): RuntimeGate | null {
  if (program === null || !SELF_GLOB_PROGRAMS.has(program)) return null;
  const operands: PatternOperand[] = [];
  let startFolder: string | null = null;
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    if (w.text.startsWith("-")) {
      if (SELF_GLOB_BASENAME_OPTIONS.has(w.text) || SELF_GLOB_PATH_OPTIONS.has(w.text)) {
        const next = args[i + 1];
        if (next === undefined) return { decision: "ask", reason: UNCERTAIN_REASON };
        // Ruling P4-w: the literals of the command are substituted in the
        // pattern operand before the gate judges it; a variable that is not
        // known asks, whatever the quotes.
        if (next.text.includes("$")) {
          const unknown = unknownNamedVariable(next.text, literals);
          if (unknown !== null) {
            return {
              decision: "ask",
              reason: `Asks: the pattern "${next.text}" holds a variable ("${unknown}") that could not be read, and ${program} would act on what it names.`,
            };
          }
          const substituted = substituteLiterals(next.text, literals) ?? next.text;
          const operand = patternOperandOf(w.text, substituted);
          if (operand !== null) operands.push(operand);
          i += 1;
          continue;
        }
        const operand = patternOperandOf(w.text, next.text);
        if (operand !== null) operands.push(operand);
        i += 1;
        continue;
      }
      const eq = w.text.indexOf("=");
      if (w.text.startsWith("--") && eq > 0) {
        const option = w.text.slice(0, eq);
        if (SELF_GLOB_BASENAME_OPTIONS.has(option)) {
          let value = w.text.slice(eq + 1);
          if (value.includes("$")) {
            const unknown = unknownNamedVariable(value, literals);
            if (unknown !== null) {
              return {
                decision: "ask",
                reason: `Asks: the pattern "${w.text}" holds a variable ("${unknown}") that could not be read, and ${program} would act on what it names.`,
              };
            }
            value = substituteLiterals(value, literals) ?? value;
          }
          const operand = patternOperandOf(option, value);
          if (operand !== null) operands.push(operand);
        }
      }
      continue;
    }
    if (program === "find" && startFolder === null) {
      const resolved = resolvePathWord(w.text, folder, home);
      try {
        if (statSync(resolved).isDirectory()) startFolder = resolved;
      } catch {
        // A start that is not there names nothing.
      }
    }
  }
  if (operands.length === 0) return null;
  const root = startFolder ?? folder;
  const walked = walkUnder(root);
  for (const path of walked) {
    for (const operand of operands) {
      if (!operandMatches(operand, root, path)) continue;
      if (!isSecretRealPath(path, home, credentialFiles).secret) continue;
      const real = resolvePathDetails(path).path;
      return {
        decision: "refuse",
        reason: `Refused: the pattern "${operands[0].value}" names a file of secrets: ${basename(real)}.`,
      };
    }
  }
  return null;
}

/** A bounded recursive listing of a folder, hidden files included. */
function walkUnder(root: string): string[] {
  const out: string[] = [];
  const walk = (folder: string, depth: number): void => {
    if (depth > 4 || out.length >= 256) return;
    let entries: string[];
    try {
      entries = readdirSync(folder);
    } catch {
      return;
    }
    entries.sort();
    for (const name of entries) {
      if (out.length >= 256) return;
      const path = folder === "/" ? `/${name}` : join(folder, name);
      out.push(path);
      let info;
      try {
        info = statSync(path);
      } catch {
        continue;
      }
      if (info.isDirectory() && name !== "node_modules" && name !== ".git") {
        walk(path, depth + 1);
      }
    }
  };
  walk(root, 1);
  return out;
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
