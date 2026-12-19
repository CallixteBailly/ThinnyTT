import { writeFileSync } from "node:fs";

/**
 * Writes the stamp of a build: the commit the app was built from, when, from which folder, and
 * whether files were modified there. The daemon reads it at start (build-stamp.ts of the daemon).
 * Usage, from the root of the repository: bun scripts/build-stamp.ts <output.json> [version]
 */
function git(args: string[]): string {
  const proc = Bun.spawnSync(["git", ...args], { cwd: process.cwd(), stdout: "pipe", stderr: "pipe" });
  return proc.exitCode === 0 ? new TextDecoder().decode(proc.stdout).trim() : "";
}

const output = process.argv[2];
if (!output) {
  console.error("usage: bun scripts/build-stamp.ts <output.json> [version]");
  process.exit(1);
}
writeFileSync(
  output,
  JSON.stringify({
    commit: git(["rev-parse", "HEAD"]) || null,
    commitAt: git(["log", "-1", "--format=%cI"]) || null,
    builtAt: new Date().toISOString(),
    sourcePath: process.cwd(),
    version: process.argv[3] ?? null,
    dirty: git(["status", "--porcelain"]).length > 0,
  }),
);
