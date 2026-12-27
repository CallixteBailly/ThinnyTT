import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

// Keep network-dependent tests visible when the host cannot bind even a local port.
const cwd = resolve(import.meta.dir, "../packages/daemon");
const full = process.argv.includes("--full");
const args = process.argv.slice(2).filter(arg => arg !== "--full");
const lane = args[0] ?? "all";
const names = args.slice(1);
const suites = readdirSync(join(cwd, "tests"), { recursive: true, encoding: "utf8" })
  .filter(name => /\.(?:test|spec)\.[jt]sx?$/.test(name)).sort();
const groups = ["offline", "loopback", "macos"] as const;
if (![...groups, "all"].includes(lane) || names.some(name => !suites.includes(name))) {
  console.error("Usage: bun run test:daemon [offline|loopback|macos|all] [file.test.ts ...] [--full]");
  process.exit(2);
}

function laneFor(name: string) {
  const source = readFileSync(join(cwd, "tests", name), "utf8");
  const declared = source.match(/^\/\/ @daemon-test (offline|loopback|macos)$/m);
  if (declared) return declared[1];
  return /\b(?:startQuietServer|createDaemonServer|RemoteAccess|Bun\.serve|Bun\.listen|new WebSocket)\b/.test(source)
    ? "loopback" : "offline";
}

function run(group: typeof groups[number], files: string[]) {
  // A short temporary path also leaves room for macOS Unix socket names.
  const temp = mkdtempSync(join(process.platform === "darwin" ? "/private/tmp" : tmpdir(), "tt-"));
  try {
    const home = join(temp, "home");
    mkdirSync(home);
    symlinkSync(process.execPath, join(home, "bun"));
    const node = Bun.which("node");
    if (node) symlinkSync(node, join(home, "node"));
    // The ripgrep of the machine too: the search tools of the built-in agent choose their engine
    // by the PATH, and without it their cases of ripgrep run the walk in JavaScript instead.
    const rg = Bun.which("rg");
    if (rg) symlinkSync(rg, join(home, "rg"));
    console.log(`Daemon ${group} · ${files.length} files`);
    const child = spawnSync(process.execPath, [
      "test", "--no-env-file", "--timeout", "20000", ...(full ? [] : ["--only-failures"]),
      "--preload", "./tests/support/isolated.ts", ...files.map(name => "./tests/" + name),
    ], {
      cwd,
      stdio: "inherit",
      env: {
        HOME: home, TMPDIR: temp, PATH: home + ":/usr/bin:/bin:/usr/sbin:/sbin",
        LANG: "en_US.UTF-8", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0",
        THINNY_TEST_LANE: group, THINNY_WRITE_DAEMON_JSON: "false",
        // Names the ripgrep exposed in the false home: a suite that depends on it checks it.
        ...(rg ? { THINNY_TEST_RG: join(home, "rg") } : {}),
        // The writer of the contract specimens asks for the rewrite through this variable alone.
        ...(process.env.THINNY_POCKET_FIXTURES ? { THINNY_POCKET_FIXTURES: process.env.THINNY_POCKET_FIXTURES } : {}),
        ...(group === "macos" && {
          THINNY_TEST_TTS_PYTHON: join(homedir(), ".thinnytt", "tts-engine", "venv", "bin", "python"),
          PYTHONDONTWRITEBYTECODE: "1", HF_HUB_OFFLINE: "1",
        }),
      },
    });
    if (child.error) throw child.error;
    return child.status ?? 1;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

const selected = names.length ? names : suites;
const lanes = new Map(selected.map(name => [name, laneFor(name)]));
let ran = false;
for (const group of groups) {
  if (lane !== "all" && lane !== group) continue;
  const files = selected.filter(name => lanes.get(name) === group);
  if (!files.length) continue;
  ran = true;
  const status = run(group, files);
  if (status) process.exit(status);
}
if (!ran) {
  console.error("No requested test belongs to this lane.");
  process.exit(2);
}
