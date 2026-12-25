import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * The assistant lost its former name. The name survives only where it is needed to read what was
 * written before (the legacy names of the daemon and their test) and here. It is built at run time
 * so that this file does not carry it either.
 */
const OLD_NAME = ["jar", "vis"].join("");
const ROOT = join(import.meta.dir, "..", "..", "..");

/**
 * The files of the project as git sees them: tracked, or new and not ignored. What git ignores
 * (dependencies, builds, logs, the state of the hooks) is not the project.
 */
function projectFiles(): string[] | null {
  const listed = spawnSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
    cwd: ROOT,
    maxBuffer: 256 * 1024 * 1024,
  });
  if (listed.status !== 0) return null;
  const out: string[] = [];
  for (const name of listed.stdout.toString("utf8").split("\0")) {
    if (!name) continue;
    // Git names a folder nothing tracks as a whole: its files are read with the walk.
    if (name.endsWith("/")) textFiles(join(ROOT, name), out);
    else out.push(join(ROOT, name));
  }
  return out;
}

/** Without git (the sources as an archive): the same walk, skipping what the project ignores. */
const IGNORED_FOLDERS = new Set([
  "node_modules",
  "dist",
  ".git",
  ".build",
  ".mimosa",
  ".playwright-mcp",
  ".superpowers",
  ".sdd-work",
  "coverage",
]);

const IGNORED_PATHS = new Set([join(ROOT, ".impeccable", "review"), join(ROOT, ".zcode", "plans")]);

/** Files that are not read: logs, and what is not text. */
const SKIPPED_EXTENSIONS = new Set([
  ".log",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".icns",
  ".ico",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".sqlite",
  ".db",
  ".zip",
  ".gz",
  ".tar",
  ".mp3",
  ".wav",
  ".mp4",
  ".pdf",
]);

/** Where the old name stays on purpose: to read what was written before, and to prove it. */
const ALLOWED = new Set([
  "packages/daemon/src/legacy-assistant-names.ts",
  "packages/daemon/tests/legacy-assistant-names.test.ts",
  "packages/shared/tests/no-old-assistant-name.test.ts",
]);

function textFiles(dir: string, out: string[] = []): string[] {
  if (IGNORED_PATHS.has(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!IGNORED_FOLDERS.has(entry.name)) textFiles(join(dir, entry.name), out);
      continue;
    }
    if (!entry.isFile()) continue;
    const dot = entry.name.lastIndexOf(".");
    const extension = dot < 0 ? "" : entry.name.slice(dot).toLowerCase();
    if (SKIPPED_EXTENSIONS.has(extension)) continue;
    out.push(join(dir, entry.name));
  }
  return out;
}

/** The line without the name of the third-party project that shares it (`open-` and the old name), which is not ours. */
function withoutThirdParty(line: string): string {
  return line
    .toLowerCase()
    .split("open-" + OLD_NAME)
    .join("")
    .split("open" + OLD_NAME)
    .join("");
}

describe("the former name of the assistant", () => {
  test("appears in no file of the project outside the legacy names and their tests", () => {
    const found: string[] = [];
    for (const path of projectFiles() ?? textFiles(ROOT)) {
      const name = relative(ROOT, path);
      // A file tracked but already removed is still listed until the commit, and a link to a folder
      // is read through the files of its target: neither is a file to read here.
      if (ALLOWED.has(name) || !statSync(path, { throwIfNoEntry: false })?.isFile()) continue;
      readFileSync(path, "utf8")
        .split("\n")
        .forEach((line, index) => {
          if (withoutThirdParty(line).includes(OLD_NAME)) found.push(`${name}:${index + 1}`);
        });
    }
    expect(found).toEqual([]);
  });
});
