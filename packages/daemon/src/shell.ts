/**
 * The shell of the machine, chosen once for both executors: the file named by
 * THINNY_SHELL when it exists and can be run, else the first of the usual
 * shells that exists. Each executor launches its commands through
 * `spawnShellCommand`, so no executor writes the name of a shell itself.
 * Zsh alone receives `-fc`; every other shell receives `-c`, since under
 * bash the `-f` flag would mean noglob and the policy of the commands of
 * the built-in agent counts on the joker expanding.
 */
import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { statSync } from "node:fs";
import { basename } from "node:path";

/** The shells the daemon tries, in the order of the lookup. */
const SHELL_CANDIDATES = [
  "/bin/zsh",
  "/bin/bash",
  "/bin/sh",
  "/usr/bin/zsh",
  "/usr/bin/bash",
  "/usr/bin/sh",
] as const;

/** The shell of the last resort, when the lookup finds none of the candidates. */
const LAST_RESORT_SHELL = "/bin/sh";

/** The environment variable that names the shell of the daemon. */
const SHELL_ENV_VAR = "THINNY_SHELL";

/**
 * The file exists and can be run: a regular file that carries an execute bit.
 * This is the `exists` the real machine answers with, exported so a test can
 * pin the real choice; a test passes its own instead, and so chooses the
 * machine.
 */
export function isRunnable(path: string): boolean {
  try {
    const stat = statSync(path);
    return stat.isFile() && (stat.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

/**
 * The shell to launch: the file named by THINNY_SHELL in the environment when
 * it exists and can be run, else the first of the usual shells that exists,
 * else the shell of the last resort.
 */
export function resolveShell(
  exists: (path: string) => boolean,
  env: Record<string, string | undefined> = process.env,
): string {
  const named = env[SHELL_ENV_VAR]?.trim();
  if (named && exists(named)) {
    return named;
  }
  for (const candidate of SHELL_CANDIDATES) {
    if (exists(candidate)) return candidate;
  }
  return LAST_RESORT_SHELL;
}

/**
 * Spawns the shell `resolveShell` chose over the command: `-fc` for zsh alone
 * (there, `-f` only skips the rc files of zsh and the globbing stays on), and
 * plain `-c` for every other shell. No `set -f` is ever prepended: a command
 * runs with its joker on, on every machine, as it does on the Mac. The reason
 * is the policy of the commands of the built-in agent: it counts on the joker
 * expanding (the gate of the bare wildcard reads the names the star would
 * reach to decide), and under bash the `-f` flag means noglob, which would
 * turn the joker off and break every command with a star. The options go to
 * the spawn untouched: the executors keep their cwd, their detached group,
 * their stdio pipes and their environment. The shell is read from the
 * environment of the daemon, not from the sanitized environment a caller may
 * hand the child.
 */
export function spawnShellCommand(command: string, options: SpawnOptions): ChildProcess {
  const shell = resolveShell(isRunnable);
  const name = basename(shell);
  if (name === "zsh") {
    // zsh alone receives -f: there it skips its startup files only, and the
    // globbing stays on. Under bash the same letter would mean noglob.
    return spawn(shell, ["-fc", command], options);
  }
  return spawn(shell, ["-c", command], options);
}
