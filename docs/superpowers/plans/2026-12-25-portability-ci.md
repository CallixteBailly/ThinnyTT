# Plan: portability and continuous integration

**Spec:** `docs/superpowers/specs/2026-12-25-portable-pocket-design.md` (Part B: D4, D5)

**Goal:** the daemon works on a machine without `zsh`, the container it ships can work, and a
workflow proves the Linux build on every push.

**Branch:** `feat/portability-ci`, from `main`.

## Global Constraints

- Same code style, hooks and suites as the plan of the architecture (strict TypeScript, no new
  dependency, tests in English, a "Fact-Forcing Gate" on the first edit of each file, a "Mimosa"
  hook against heredocs, credential literals, SQL by template, and hunks on a spawn: keep the
  hunks away from the lines that spawn). Never dispatch subagents. Never commit on `main`.
- Give a test file to `bun test` by path. Keep every run under `caffeinate -i`.
- A command is never built from an untrusted string: the shell helper receives the command of the
  policy, as today.
- No credential in the workflow: `permissions: contents: read` and nothing else.

## Context the implementer needs

- `/bin/zsh -fc` is written at `packages/daemon/src/local-command.ts:13` and
  `packages/daemon/src/thinny-agent/tools/shell.ts:151`. Corrected on 2026-12-25 by the
  implementer of Task 1, and kept as the rule of this plan: under zsh `-f` skips the files of
  start of the shell, it does not turn the joker off, and the policy of the commands of the
  built-in agent counts on the joker expanding as it does today. The behaviour of the Mac is
  kept as it is.
- Agents are found by spawning `which` in `resolveBinaryPath`
  (`packages/daemon/src/adapters/types.ts:435`); `Bun.which` is already used at
  `thinny-agent/tools/search.ts:392`.
- The container is `scripts/linux/Dockerfile` (debian bookworm-slim, the archive copied in, the
  daemon as entrypoint); `scripts/build-linux.sh` builds `dist/linux/thinnytt-linux-<arch>.tar.gz`
  with `bun build --compile`; `scripts/linux/README.md` and `thinnytt.service` are beside.
- Browsers of the isolated browser are looked up under `/Applications`
  (`packages/daemon/src/isolated-browser.ts:85-93`), with Docker as the Linux path.
- The repository is private: its minutes of Actions are the owner's, and a minute of macOS costs
  ten. The local Bun is 1.3.14.

## Task 1: a shell per machine, the agents found everywhere, the container able to work (D4)

**Files:** `packages/daemon/src/shell.ts` (new), `packages/daemon/src/local-command.ts`,
`packages/daemon/src/thinny-agent/tools/shell.ts`, `packages/daemon/src/adapters/types.ts`,
`packages/daemon/src/isolated-browser.ts`, `scripts/linux/Dockerfile`, `scripts/linux/README.md`,
`README.md` and `README.fr.md` (the Linux section, a line or two);
`packages/daemon/tests/shell.test.ts` (new), the tests of the two executors and of the adapters
(extended).

**Must:**
- `resolveShell()` answers the shell to launch: the file named by `THINNY_SHELL` when it exists
  and can be run, else the first of `/bin/zsh`, `/bin/bash`, `/bin/sh`, `/usr/bin/zsh`,
  `/usr/bin/bash`, `/usr/bin/sh` that exists. The lookup takes an `exists` function as a
  parameter, so a test chooses the machine.
- `spawnShellCommand(command, options)` launches that shell with the flags the two executors
  pass today: `-fc` for `zsh` and `bash`, so a command runs as it does on the Mac; for `sh`
  (POSIX, where `-f` is not guaranteed) the command becomes `set -f` on its own line before the
  command, so a machine without zsh nor bash runs with the joker off rather than not at all.
  It keeps the options the two executors pass today
  (`cwd`, `detached`, `stdio`, the environment). The two executors call it; the string
  `/bin/zsh` is written in the helper alone.
- `resolveBinaryPath` uses `Bun.which` and no longer spawns `which`; a command that contains a
  slash keeps today's rule (it must exist).
- The isolated browser also looks for `/usr/bin/google-chrome`, `/usr/bin/google-chrome-stable`,
  `/usr/bin/chromium`, `/usr/bin/chromium-browser` and `/snap/bin/chromium`.
- The Dockerfile installs `zsh`, `git` and `ca-certificates` with `apt-get` (no recommended
  packages, the lists removed after), before the archive is copied in. The README of Linux says
  what the image holds and names `THINNY_SHELL`.
- The commands of the built-in agent keep their policy: the classifier of `command-policy.ts`
  does not change.

**Tests (write first):**
- `resolveShell`: with none of the candidates present answers `sh` as the last resort; with
  `bash` alone answers bash; `THINNY_SHELL` wins when its file exists, and is ignored when it
  does not.
- The flags: `zsh` and `bash` receive `-fc`; `sh` receives `-c` and a command that starts with
  `set -f`.
- Real run on this Mac: through the helper with `THINNY_SHELL=/bin/sh`, in a folder that holds a
  file, `echo *` prints `*` (the joker is off under sh); through the default shell the same
  command prints the name of the file (the behaviour of today is kept).
- `resolveBinaryPath("sh")` answers a path; a name that does not exist answers `null`.
- The Dockerfile contains the three packages (a test reads the file, as the tests of styles read
  a stylesheet).

**Done when:** `git grep -n "/bin/zsh" packages/daemon/src` finds the string in the helper
alone; the tests pass; the three suites are green.

## Task 2: the workflow (D5)

**Files:** `.github/workflows/ci.yml` (new); `.gitignore` only if the artifact must be ignored.

**Must:**
- `name: ci`. Triggers: `push` on `main`, `pull_request` on `main`, `workflow_dispatch`.
- Job `linux` on `ubuntu-latest`: Bun 1.3.14 (`oven-sh/setup-bun`), `bun install --frozen-lockfile`,
  `bun run typecheck`, `bun run test`, `bash scripts/build-linux.sh x64`, the image
  (`docker build -f scripts/linux/Dockerfile --build-arg PACKAGE=thinnytt-linux-x64 -t thinnytt
  dist/linux`), the archive kept as an artifact with `actions/upload-artifact`.
- Job `macos` on `macos-latest`, only when the run is manual or the change touches `macos/`,
  `tests/native-*` or `scripts/build-app.sh`: Bun, install, `bun run typecheck`, `bun run test`,
  `bun run build:app && bun run test:e2e`.
- `permissions: contents: read` at the top; a `concurrency` group that cancels the run of a push
  replaced on the same branch; a timeout of 30 minutes on each job; cache of Bun.
- Timeouts of the suites: use the scripts of the root (`bun run test`), which already carry
  `--timeout 20000`.

**Done when:** the YAML parses (a test reads it: the two jobs, their conditions), and the
controller sees the job `linux` green on GitHub for the pull request of this branch.

## Task 3: green on Linux (D4, D5)

**Files:** whatever the first run of the job `linux` shows: tests that assume macOS, scripts
that call a tool of the Mac, a package that needs a library on Linux.

**Must:**
- A test that cannot run outside macOS says so with `test.skipIf(process.platform !== "darwin")`
  and a comment that names why (the Keychain, the Speech framework, a path of the Mac); it is
  never deleted. A test that can run everywhere is fixed.
- No behavior changes to please a runner: if the suite reveals a real defect of Linux, the defect
  is fixed and the test that caught it stays.

**Done when:** the job `linux` is green on GitHub on the pull request, and the job `macos` is
green once, launched by hand from the branch (the controller launches it: it costs about a
hundred minutes of the owner's quota).
