import { readdir } from "node:fs/promises";
import type { Dirent } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import type { DetectedProject, DetectProjectsResult } from "@thinnytt/shared";

/**
 * What tells a folder is a project. A name is a file or a folder of the project; `*.ext` is any
 * name with that extension; `all` asks for every name to be there.
 */
interface Marker {
  kind: string;
  names: string[];
  all?: boolean;
}

const MARKERS: readonly Marker[] = [
  { kind: "git", names: [".git"] },
  { kind: "node", names: ["package.json"] },
  { kind: "deno", names: ["deno.json", "deno.jsonc"] },
  {
    kind: "python",
    names: ["pyproject.toml", "setup.py", "setup.cfg", "requirements.txt", "Pipfile", "poetry.lock", "uv.lock", "manage.py"],
  },
  { kind: "rust", names: ["Cargo.toml"] },
  { kind: "go", names: ["go.mod"] },
  { kind: "java", names: ["pom.xml", "build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts"] },
  { kind: "dotnet", names: ["*.sln", "*.csproj", "*.fsproj", "global.json"] },
  { kind: "swift", names: ["Package.swift", "Podfile", "project.yml", "*.xcodeproj", "*.xcworkspace"] },
  { kind: "dart", names: ["pubspec.yaml"] },
  { kind: "ruby", names: ["Gemfile"] },
  { kind: "php", names: ["composer.json"] },
  { kind: "elixir", names: ["mix.exs"] },
  { kind: "cpp", names: ["CMakeLists.txt", "meson.build"] },
  { kind: "zig", names: ["build.zig"] },
  { kind: "julia", names: ["Project.toml"] },
  { kind: "haskell", names: ["*.cabal", "stack.yaml"] },
  { kind: "scala", names: ["build.sbt"] },
  { kind: "nix", names: ["flake.nix"] },
  { kind: "godot", names: ["project.godot"] },
  { kind: "unity", names: ["Assets", "ProjectSettings"], all: true },
  { kind: "r", names: ["DESCRIPTION"] },
];

/** The extensions of the sources of a language, for a folder that holds no manifest: sources alone. */
const LOOSE_SOURCES: ReadonlyArray<readonly [kind: string, extensions: string[]]> = [
  ["python", [".py"]],
  ["typescript", [".ts", ".tsx", ".mts", ".cts"]],
  ["javascript", [".js", ".jsx", ".mjs", ".cjs"]],
  ["rust", [".rs"]],
  ["go", [".go"]],
  ["java", [".java"]],
  ["kotlin", [".kt", ".kts"]],
  ["swift", [".swift"]],
  ["csharp", [".cs"]],
  ["c", [".c", ".h"]],
  ["cpp", [".cpp", ".cc", ".cxx", ".hpp", ".hh"]],
  ["ruby", [".rb"]],
  ["php", [".php"]],
  ["dart", [".dart"]],
  ["elixir", [".ex", ".exs"]],
  ["scala", [".scala"]],
  ["haskell", [".hs"]],
  ["lua", [".lua"]],
  ["shell", [".sh"]],
];

/** How many sources of one language a folder needs to be read as a project of sources alone. */
const LOOSE_MIN_FILES = 3;

/**
 * How deep under the root a folder of sources alone still reads as a project. A folder of scripts
 * sits near the root; deeper, sources belong to something else (a `src/auth` of a snapshot).
 */
const LOOSE_MAX_DEPTH = 2;

/** What a project keeps of its dependencies: never read, wherever it sits. */
const DEPENDENCY_DIRS: ReadonlySet<string> = new Set([
  "node_modules",
  "bower_components",
  "vendor",
  "vendors",
  "Pods",
  "Carthage",
  "site-packages",
]);

/**
 * What a project generates, builds or keeps of its environment. Passed over under a project; read
 * under the root the owner chose, where `build`, `bin` or `target` can be the name of a project.
 */
const GENERATED_DIRS: ReadonlySet<string> = new Set([
  "DerivedData",
  "venv",
  "env",
  "virtualenv",
  "__pycache__",
  "dist",
  "build",
  "out",
  "output",
  "target",
  "bin",
  "obj",
  "coverage",
  "tmp",
  "temp",
  "cache",
  "logs",
]);

export interface DetectProjectsOptions {
  /** How deep the reading goes under the root. Default 8. */
  maxDepth?: number;
  /** How many folders are read at the most. Default 12 000. */
  maxDirs?: number;
  /** How long the reading may take, in milliseconds. Default 8 000. */
  budgetMs?: number;
}

/** The folder written by the owner, with its `~` read as the home: absolute, resolved. */
export function expandHomePath(input: string): string {
  const trimmed = input.trim();
  if (trimmed === "~") return homedir();
  if (trimmed.startsWith("~/")) return join(homedir(), trimmed.slice(2));
  return resolve(trimmed);
}

/** Whether the reading enters a folder `depth` levels under the root. */
function enters(name: string, depth: number): boolean {
  // A hidden folder holds what a tool keeps (a cache, a dependency), never a project to add.
  if (name.startsWith(".")) return false;
  if (DEPENDENCY_DIRS.has(name)) return false;
  if (depth === 0) return true;
  return !GENERATED_DIRS.has(name) && !name.startsWith("cmake-build-");
}

function matches(entryName: string, markerName: string): boolean {
  return markerName.startsWith("*.") ? entryName.endsWith(markerName.slice(1)) : entryName === markerName;
}

/** What the folder holds that tells it is a project, or null when nothing does. */
function projectOf(dir: string, entries: Dirent[], sourcesAlone: boolean): DetectedProject | null {
  // Sorted: a folder answers its names in the order of the file system, which is not one to show.
  const names = entries.map((entry) => entry.name).sort();
  const kinds: string[] = [];
  const markers: string[] = [];
  for (const marker of MARKERS) {
    const present = names.filter((name) => marker.names.some((markerName) => matches(name, markerName)));
    const found = marker.all ? present.length >= marker.names.length : present.length > 0;
    // The kind is said once, with the first of its names the folder holds.
    if (found && !kinds.includes(marker.kind)) {
      kinds.push(marker.kind);
      markers.push(...present);
    }
  }
  if (kinds.length > 0) return { path: dir, name: basename(dir) || dir, kinds, markers };

  // No manifest: sources of one language, enough of them, tell a project too (a folder of scripts),
  // near the root alone. Deeper, a folder of sources is part of something else (a `src/auth`).
  if (!sourcesAlone) return null;
  let best: DetectedProject | null = null;
  for (const [kind, extensions] of LOOSE_SOURCES) {
    const held = names.filter((name) => {
      const dot = name.lastIndexOf(".");
      return dot > 0 && extensions.includes(name.slice(dot));
    });
    if (held.length >= LOOSE_MIN_FILES && (best === null || held.length > best.markers.length)) {
      best = { path: dir, name: basename(dir) || dir, kinds: [kind], markers: held };
    }
  }
  return best;
}

/**
 * The projects a folder holds, read by what each of its folders holds: a repository, a manifest
 * of a language, or sources alone. A folder that is a project is not read further (what it holds
 * is its own), the root alone is: a repository read as the root is one project, and nothing under
 * it is read; a root that is a project by another sign lists itself and what it holds; a folder
 * of projects lists them. A symbolic link is never followed. The reading stops at its budget and
 * says so: what it found by then stands.
 */
export async function detectProjects(rootInput: string, options: DetectProjectsOptions = {}): Promise<DetectProjectsResult> {
  const root = expandHomePath(rootInput);
  const maxDepth = options.maxDepth ?? 8;
  const maxDirs = options.maxDirs ?? 12_000;
  const budgetMs = options.budgetMs ?? 8_000;
  const started = performance.now();

  const found: DetectedProject[] = [];
  let scanned = 0;
  let truncated = false;
  let level: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];

  while (level.length > 0) {
    if (scanned + level.length > maxDirs || performance.now() - started > budgetMs) {
      truncated = true;
      break;
    }
    const read = await Promise.all(
      level.map(async (item): Promise<{ dir: string; depth: number; entries: Dirent[] } | null> => {
        try {
          return { ...item, entries: await readdir(item.dir, { withFileTypes: true }) };
        } catch {
          // A folder the daemon may not read is passed over: it says nothing.
          return null;
        }
      }),
    );
    scanned += level.length;
    const next: Array<{ dir: string; depth: number }> = [];
    for (const item of read) {
      if (!item) continue;
      const project = projectOf(item.dir, item.entries, item.depth <= LOOSE_MAX_DEPTH);
      if (project) found.push(project);
      // A repository read as the root is one project, and nothing under it is read: what it holds
      // is its own, and reading a whole repository would only end at the budget.
      if (project && item.dir === root && project.kinds.includes("git")) {
        return { root, projects: [project], scanned, truncated: false };
      }
      if (project && item.dir !== root) continue;
      if (item.depth >= maxDepth) continue;
      for (const entry of item.entries) {
        // A symbolic link is not a folder for `readdir`: it is never followed.
        if (entry.isDirectory() && enters(entry.name, item.depth)) {
          next.push({ dir: join(item.dir, entry.name), depth: item.depth + 1 });
        }
      }
    }
    level = next;
  }

  found.sort((a, b) => a.path.localeCompare(b.path, "en", { sensitivity: "base", numeric: true }));

  return { root, projects: found, scanned, truncated };
}
