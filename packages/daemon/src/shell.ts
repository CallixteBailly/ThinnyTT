/**
 * The shell of the machine, chosen once for both executors: the file named by
 * THINNY_SHELL when it exists and can be run, else the first of the usual
 * shells that exists. Each executor launches its commands through
 * `spawnShellCommand`, so no executor writes the name of a shell itself.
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
 * Spawns the shell `resolveShell` chose over the command: `-fc` for zsh and
 * bash (the `-f` of bash turns the globbing off), and for a POSIX sh, where
 * the `-f` flag is not guaranteed, the command starts with `set -f` on its
 * own line. The options go to the spawn untouched: the executors keep their
 * cwd, their detached group, their stdio pipes and their environment. The
 * shell is read from the environment of the daemon, not from the sanitized
 * environment a caller may hand the child.
 */
export function spawnShellCommand(command: string, options: SpawnOptions): ChildProcess {
  const shell = resolveShell(isRunnable);
  const name = basename(shell);
  if (name === "zsh" || name === "bash") {
    // The -f of bash stops the globbing. zsh has no flag of noglob: its -f
    // skips the rc files only, and the globbing of zsh stays on, as the
    // policy of the commands of the built-in agent is written on the
    // expansion (the gate of the bare wildcard reads what a star would
    // expand to). The flags stay the same on both shells.
    return spawn(shell, ["-fc", command], options);
  }
  return spawn(shell, ["-c", `set -f\n${command}`], options);
}
