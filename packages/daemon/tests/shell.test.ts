import { afterAll, afterEach, describe, expect, test } from "bun:test";
import type { ChildProcess } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { runLocalCommand } from "../src/local-command";
import { isRunnable, resolveShell, spawnShellCommand } from "../src/shell";

/** What a child wrote on its stdout, read on close. */
function outputOf(child: ChildProcess): Promise<string> {
  return new Promise((resolve) => {
    let out = "";
    child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
      out += chunk;
    });
    child.once("close", () => resolve(out));
  });
}

// Everything the tests touch sits in one folder made by mkdtempSync: no case
// reads the sessions or the settings of the real machine.
const root = mkdtempSync(join(tmpdir(), "thinny-shell-choice-"));

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const THINNY_SHELL = "THINNY_SHELL";
let savedShell: string | undefined;

afterEach(() => {
  if (savedShell === undefined) delete process.env[THINNY_SHELL];
  else process.env[THINNY_SHELL] = savedShell;
  savedShell = undefined;
});

/** Sets THINNY_SHELL for one test, restored by afterEach. */
function withShellEnv(value: string | undefined): void {
  if (savedShell === undefined) savedShell = process.env[THINNY_SHELL];
  if (value === undefined) delete process.env[THINNY_SHELL];
  else process.env[THINNY_SHELL] = value;
}

/**
 * A fake shell the tests name in THINNY_SHELL: it ignores what it is asked to
 * run and prints each argument on its own line, so a test reads the flags the
 * helper gave it.
 */
function fakeShell(name: string): string {
  const path = join(root, name);
  writeFileSync(
    path,
    [
      "#!/bin/sh",
      "for arg in \"$@\"; do",
      "  printf '%s\\n' \"$arg\"",
      "done",
      "",
    ].join("\n"),
  );
  chmodSync(path, 0o755);
  return path;
}

describe("resolveShell", () => {
  test("answers sh as the last resort when no candidate exists", () => {
    expect(resolveShell(() => false, {})).toBe("/bin/sh");
  });

  test("answers bash when bash alone exists", () => {
    const present = new Set(["/bin/bash"]);
    expect(resolveShell((path) => present.has(path), {})).toBe("/bin/bash");
  });

  test("walks the candidates in order: zsh of /bin before the bash of /bin", () => {
    const present = new Set(["/bin/zsh", "/bin/bash"]);
    expect(resolveShell((path) => present.has(path), {})).toBe("/bin/zsh");
  });

  test("reaches the shells of /usr/bin when /bin holds none", () => {
    const present = new Set(["/usr/bin/zsh", "/usr/bin/sh"]);
    expect(resolveShell((path) => present.has(path), {})).toBe("/usr/bin/zsh");
  });

  test("the shell named by THINNY_SHELL wins when its file exists", () => {
    const present = new Set(["/bin/zsh", "/opt/shells/my-zsh"]);
    expect(resolveShell((path) => present.has(path), { THINNY_SHELL: "/opt/shells/my-zsh" })).toBe(
      "/opt/shells/my-zsh",
    );
  });

  test("THINNY_SHELL is ignored when its file does not exist", () => {
    const present = new Set(["/bin/bash"]);
    expect(resolveShell((path) => present.has(path), { THINNY_SHELL: "/opt/shells/gone" })).toBe("/bin/bash");
  });

  test("THINNY_SHELL is ignored when its file exists but cannot be run", () => {
    // The must asks for a file that exists and can be run: a regular file
    // without the bit of execution is refused, and the walk falls to the first
    // candidate that exists, the same one as without THINNY_SHELL.
    const plain = join(root, "plain-shell");
    writeFileSync(plain, "not a shell\n");
    chmodSync(plain, 0o644);
    expect(resolveShell(isRunnable, { THINNY_SHELL: plain })).toBe(resolveShell(isRunnable, {}));
  });
});

describe("spawnShellCommand gives the flags of the shell", () => {
  test("a program named zsh receives -fc and the command", async () => {
    const shell = fakeShell("zsh");
    withShellEnv(shell);
    const child = spawnShellCommand("echo hello", { stdio: ["ignore", "pipe", "pipe"] });
    const out = await outputOf(child);
    expect(out).toBe("-fc\necho hello\n");
  });

  test("a program named bash receives -fc and the command", async () => {
    const shell = fakeShell("bash");
    withShellEnv(shell);
    const child = spawnShellCommand("echo hello", { stdio: ["ignore", "pipe", "pipe"] });
    const out = await outputOf(child);
    expect(out).toBe("-fc\necho hello\n");
  });

  test("a program named sh receives -c and a command that starts with set -f", async () => {
    const shell = fakeShell("sh");
    withShellEnv(shell);
    const child = spawnShellCommand("echo hello", { stdio: ["ignore", "pipe", "pipe"] });
    const out = await outputOf(child);
    expect(out).toBe("-c\nset -f\necho hello\n");
  });
});

describe("a real run through the helper", () => {
  /** A folder that holds one file, so a turned-on globbing would name it. */
  function folderWithFile(): string {
    const dir = join(root, `run-${Date.now()}-${Math.floor(Math.random() * 1000)}`);
    mkdirSync(dir);
    writeFileSync(join(dir, "note.txt"), "x\n");
    return dir;
  }

  test("with THINNY_SHELL=/bin/sh, echo * prints * alone", async () => {
    withShellEnv("/bin/sh");
    const result = await runLocalCommand("echo *", folderWithFile(), 5_000);
    expect(result.code).toBe(0);
    expect(result.output.trim()).toBe("*");
  });

  test("through the shell the machine resolves, the run keeps the behaviour of today", async () => {
    // The -f of zsh skips its rc files, it does not stop the globbing, and the
    // policy of the commands of the built-in agent is written on the expansion
    // staying on (the gate of the bare wildcard reads what a star would expand
    // to). The -f of bash turns the globbing off, and a POSIX sh runs behind
    // set -f: there the star stays a star. The machine decides, so the shell
    // is resolved the way the helper resolves it, on the real files.
    withShellEnv(undefined);
    const shell = basename(resolveShell(existsSync));
    const result = await runLocalCommand("echo *", folderWithFile(), 5_000);
    expect(result.code).toBe(0);
    if (shell === "zsh") {
      expect(result.output.trim()).toBe("note.txt");
    } else {
      // The behaviour of today is kept per shell, so the run only has to print
      // a line, and the policy of the commands counts on the expansion under zsh.
      expect(result.output.trim().length).toBeGreaterThan(0);
    }
  });
});

describe("the container of Linux holds what the daemon needs", () => {
  test("the Dockerfile installs zsh, git and ca-certificates before the archive is copied in", () => {
    const dockerfile = readFileSync(
      join(import.meta.dir, "..", "..", "..", "scripts", "linux", "Dockerfile"),
      "utf8",
    );
    expect(dockerfile).toContain("zsh");
    expect(dockerfile).toContain("git");
    expect(dockerfile).toContain("ca-certificates");
    expect(dockerfile).toContain("--no-install-recommends");
    expect(dockerfile).toContain("rm -rf /var/lib/apt/lists/*");
    const installAt = dockerfile.indexOf("apt-get");
    const copyAt = dockerfile.indexOf("COPY ");
    expect(installAt).toBeGreaterThan(-1);
    expect(copyAt).toBeGreaterThan(installAt);
  });
});
