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
import { join } from "node:path";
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

  test("a program named bash receives -c alone: under bash, -f would mean noglob", async () => {
    const shell = fakeShell("bash");
    withShellEnv(shell);
    const child = spawnShellCommand("echo hello", { stdio: ["ignore", "pipe", "pipe"] });
    const out = await outputOf(child);
    expect(out).toBe("-c\necho hello\n");
  });

  test("a program named sh receives -c alone, with no set -f", async () => {
    const shell = fakeShell("sh");
    withShellEnv(shell);
    const child = spawnShellCommand("echo hello", { stdio: ["ignore", "pipe", "pipe"] });
    const out = await outputOf(child);
    expect(out).toBe("-c\necho hello\n");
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

  // Proven on this Mac in a temporary folder that holds one file:
  // /bin/zsh -fc 'echo *' prints the file (the -f of zsh only skips its
  // files of start), /bin/bash -fc 'echo *' prints the bare star (the -f of
  // bash means noglob), and /bin/bash -c 'echo *' and /bin/sh -c 'echo *'
  // both print the file. So every shell runs a command with its joker on,
  // zsh as well as bash and sh, as the policy of the commands of the
  // built-in agent is written on the expansion (the gate of the bare
  // wildcard reads what a star would expand to).
  test("echo * expands to the file of the folder through zsh, bash and sh", async () => {
    for (const shell of ["/bin/zsh", "/bin/bash", "/bin/sh"]) {
      if (!existsSync(shell)) continue;
      withShellEnv(shell);
      const result = await runLocalCommand("echo *", folderWithFile(), 5_000);
      expect(result.code).toBe(0);
      expect(result.output.trim()).toBe("note.txt");
    }
  });

  test("through the shell the machine resolves, the star expands as well", async () => {
    // The guard of the first review becomes an assertion for every shell: the
    // machine decides, the shell is resolved the way the helper resolves it,
    // on the real files, and the joker expands whatever shell it names, on
    // this Mac as on a machine with bash alone.
    withShellEnv(undefined);
    const result = await runLocalCommand("echo *", folderWithFile(), 5_000);
    expect(result.code).toBe(0);
    expect(result.output.trim()).toBe("note.txt");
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
