/**
 * The architecture report of a project: what its folder holds, the stack it is written in, its
 * entities and how they relate, drawn as Mermaid, and what it works with in the skill base. It is
 * written at `docs/architecture/REPORT.md` of the project, once when the project is registered and
 * again each time the owner asks. The folder is read here; the skill base is read by the caller
 * and handed in, so this module holds no reference to the database or the orchestrator.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import type { Dirent } from "node:fs";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import type {
  BaseSkill,
  ProjectRecord,
  ProjectReportResult,
  ProjectReportStatus,
  ProjectSkillScope,
  SkillSourceInfo,
  SkillSummary,
} from "@thinnytt/shared";
import { scopeIsOpen, skillInScope } from "./project-scope";

/** The folder of the project the report is written to, from its root. */
export const PROJECT_REPORT_DIR = "docs/architecture";
/** The name of the report file in its folder. */
export const PROJECT_REPORT_FILE = "REPORT.md";
/** The title each report carries, so a reader knows what wrote it. */
export const PROJECT_REPORT_TITLE_PREFIX = "Rapport d'architecture";

/** Folders no report reads: dependencies, build output, caches, tool state. */
const IGNORED_DIRS = new Set([
  ".git", ".hg", ".svn", ".vscode", ".idea", ".claude", ".agents", ".zcode",
  "node_modules", "vendor", "Pods", "DerivedData", ".dart_tool", ".gradle",
  "dist", "build", "out", "target", "coverage", ".next", ".nuxt", ".svelte-kit", ".turbo",
  ".cache", ".venv", "venv", "__pycache__", ".pytest_cache", ".mypy_cache",
]);
/** Hidden folders that say something of the project (where its CI lives): every other hidden folder is the state of a tool. */
const VISIBLE_DOT_DIRS = new Set([".github", ".gitlab", ".circleci"]);
/** First-level folders that hold other folders and nothing of their own (a monorepo): under them the module is the folder below. */
const WORKSPACE_CONTAINERS = new Set(["packages", "apps", "libs", "modules", "crates", "plugins", "extensions", "services"]);
/** Workspace manifests the report reads, at the most. */
const WORKSPACES_MAX = 60;
/** How deep the tree of the report reads, and how many lines it holds. */
const TREE_MAX_DEPTH = 3;
const TREE_MAX_ENTRIES = 20;
const TREE_MAX_LINES = 140;
/** Source files the parser reads, at the most. */
const SCAN_MAX_FILES = 800;
/** Files longer than this are not read: a bundle is not an entity of the project. */
const SCAN_MAX_BYTES = 400_000;
/** Entities and relations the report lists, at the most. */
const ENTITIES_MAX = 40;
const RELATIONS_MAX = 40;
/** Skills the report lists one by one, at the most: the count is written whatever the cap. */
const SKILLS_LISTED_MAX = 40;

/** How extensions are read: the language a file is written in. */
const LANGUAGE_EXTENSIONS: Record<string, string> = {
  ts: "TypeScript", tsx: "TypeScript", mts: "TypeScript", cts: "TypeScript",
  js: "JavaScript", jsx: "JavaScript", mjs: "JavaScript", cjs: "JavaScript",
  py: "Python", swift: "Swift", m: "Objective-C", mm: "Objective-C",
  go: "Go", rs: "Rust", java: "Java", kt: "Kotlin", dart: "Dart",
  rb: "Ruby", php: "PHP", cs: "C#", c: "C", h: "C", cpp: "C++", cc: "C++", hpp: "C++",
  sh: "Shell", bash: "Shell", zsh: "Shell", sql: "SQL", r: "R", lua: "Lua",
  css: "CSS", scss: "SCSS", html: "HTML", vue: "Vue", svelte: "Svelte",
};

/** A dependency of a package.json read as the framework or the tool it names. */
const FRAMEWORK_PACKAGES: Record<string, string> = {
  react: "React", "react-dom": "React", vue: "Vue", svelte: "Svelte", preact: "Preact",
  "solid-js": "SolidJS", "@angular/core": "Angular", next: "Next.js", nuxt: "Nuxt",
  remix: "Remix", astro: "Astro", "@docusaurus/core": "Docusaurus", expo: "Expo",
  "react-native": "React Native", electron: "Electron", remotion: "Remotion",
  vite: "Vite", webpack: "Webpack", esbuild: "esbuild", rollup: "Rollup", parcel: "Parcel",
  typescript: "TypeScript", tailwindcss: "Tailwind CSS", sass: "Sass", less: "Less",
  express: "Express", fastify: "Fastify", hono: "Hono", koa: "Koa", "@nestjs/core": "NestJS",
  graphql: "GraphQL", "@apollo/server": "Apollo",
  prisma: "Prisma", "@prisma/client": "Prisma", "drizzle-orm": "Drizzle ORM",
  "better-sqlite3": "SQLite (better-sqlite3)", zod: "Zod", yup: "Yup", joi: "Joi",
  openai: "OpenAI SDK", "@anthropic-ai/sdk": "Anthropic SDK", anthropic: "Anthropic SDK",
  three: "Three.js", d3: "D3", "@react-three/fiber": "React Three Fiber",
  jest: "Jest", vitest: "Vitest", mocha: "Mocha", "@playwright/test": "Playwright",
};

/** What a marker file of a folder says the project is written with. */
const MARKER_TOOLS: ReadonlyArray<{ file: string; label: string; kind: string }> = [
  { file: "package.json", label: "Node.js (package.json)", kind: "runtime" },
  { file: "bun.lockb", label: "Bun (bun.lockb)", kind: "package manager" },
  { file: "bun.lock", label: "Bun (bun.lock)", kind: "package manager" },
  { file: "package-lock.json", label: "npm", kind: "package manager" },
  { file: "pnpm-lock.yaml", label: "pnpm", kind: "package manager" },
  { file: "yarn.lock", label: "Yarn", kind: "package manager" },
  { file: "tsconfig.json", label: "TypeScript (tsconfig.json)", kind: "tool" },
  { file: "pyproject.toml", label: "Python (pyproject.toml)", kind: "runtime" },
  { file: "requirements.txt", label: "Python (requirements.txt)", kind: "runtime" },
  { file: "Cargo.toml", label: "Rust (Cargo.toml)", kind: "runtime" },
  { file: "go.mod", label: "Go (go.mod)", kind: "runtime" },
  { file: "pubspec.yaml", label: "Dart / Flutter (pubspec.yaml)", kind: "runtime" },
  { file: "Gemfile", label: "Ruby (Gemfile)", kind: "runtime" },
  { file: "Package.swift", label: "Swift Package Manager", kind: "package manager" },
  { file: "composer.json", label: "PHP (composer.json)", kind: "runtime" },
  { file: "Dockerfile", label: "Docker", kind: "container" },
  { file: "docker-compose.yml", label: "Docker Compose", kind: "container" },
  { file: "Makefile", label: "Make", kind: "build" },
  { file: "CMakeLists.txt", label: "CMake", kind: "build" },
  { file: ".gitlab-ci.yml", label: "GitLab CI", kind: "CI" },
  { file: ".circleci/config.yml", label: "CircleCI", kind: "CI" },
];

/** The Python packages read as the frameworks they are. */
const PYTHON_FRAMEWORKS = ["fastapi", "django", "flask", "pydantic", "streamlit"];

export interface ReportStackItem {
  name: string;
  kind: string;
}

export interface ReportStack {
  /** Languages of the source files, the ones with the most files first. */
  languages: Array<{ language: string; files: number }>;
  /** Frameworks read from the dependencies, then the marker files. */
  tools: ReportStackItem[];
}

export interface ReportEntity {
  name: string;
  kind: "class" | "interface" | "type" | "enum" | "struct" | "protocol" | "table";
  file: string;
}

export interface ReportRelation {
  from: string;
  to: string;
  kind: "extends" | "implements" | "reference";
}

export interface ProjectReportBuild {
  markdown: string;
  stack: ReportStack;
  /** Modules of the project and the edges between them, as the diagram draws them. */
  modules: Array<{ name: string }>;
  edges: Array<{ from: string; to: string; weight: number }>;
  entities: ReportEntity[];
  relations: ReportRelation[];
}

export interface ProjectReportInput {
  project: ProjectRecord;
  /** How many sessions the project holds, for the summary of the report. */
  sessionCount?: number;
  /** The sources of the skill base, their readiness checked. Empty when no base is served. */
  baseSources?: SkillSourceInfo[];
  /** Every skill of the base. Empty when no base is served. */
  baseSkills?: BaseSkill[];
  /** The skills read in the folders of the project itself, the user ones included. */
  localSkills?: SkillSummary[];
}

/** The path of the report of a project, from its root. */
export function projectReportPath(projectPath: string): string {
  return join(projectPath, PROJECT_REPORT_DIR, PROJECT_REPORT_FILE);
}

/** What the daemon knows of the report of a project, without building one. */
export function readProjectReportStatus(projectPath: string): ProjectReportStatus {
  const file = projectReportPath(projectPath);
  try {
    const stat = statSync(file);
    return { present: true, file, generatedAt: stat.mtime.toISOString() };
  } catch {
    return { present: false, file: null, generatedAt: null };
  }
}

/** True when a folder holds nothing of the architecture: dependencies, output, and the state the tools keep in hidden folders. */
function isIgnoredDir(name: string): boolean {
  return IGNORED_DIRS.has(name) || (name.startsWith(".") && !VISIBLE_DOT_DIRS.has(name));
}

/** Whether a file is worth reading: its extension says what language it is, or it is a manifest. */
function isReadableFile(name: string): boolean {
  const ext = extname(name).slice(1).toLowerCase();
  return Boolean(LANGUAGE_EXTENSIONS[ext]) || /\.(json|toml|yaml|yml|md|txt|mod|lock)$/i.test(name);
}

/**
 * Walks the folder of the project and returns every file worth reading, folder by folder. The
 * folder the report itself is written to is left out, so a report never reads itself. Broken
 * links and unreadable folders are passed over; the walk stops at its cap.
 */
export function walkProjectFiles(projectPath: string, maxFiles = SCAN_MAX_FILES): string[] {
  const found: string[] = [];
  const walk = (dir: string, depth: number): void => {
    if (found.length >= maxFiles || depth > TREE_MAX_DEPTH + 3) return;
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    const dirs: string[] = [];
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (isIgnoredDir(entry.name) || relative(projectPath, full) === PROJECT_REPORT_DIR) continue;
        dirs.push(full);
        continue;
      }
      if (!entry.isFile() || !isReadableFile(entry.name)) continue;
      if (found.length >= maxFiles) return;
      found.push(full);
    }
    for (const dir of dirs) walk(dir, depth + 1);
  };
  walk(projectPath, 0);
  return found;
}

/** The tree of the report, as the text block draws it. A full folder is cut at its cap. */
export function buildProjectTree(projectPath: string): string {
  const lines: string[] = ["."];
  const walk = (dir: string, prefix: string, depth: number): void => {
    if (depth > TREE_MAX_DEPTH || lines.length >= TREE_MAX_LINES) return;
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    const visible = entries
      .filter((entry) =>
        entry.isDirectory()
          ? !isIgnoredDir(entry.name) && relative(projectPath, join(dir, entry.name)) !== PROJECT_REPORT_DIR
          : true,
      )
      .sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1));
    const shown = visible.slice(0, TREE_MAX_ENTRIES);
    shown.forEach((entry, index) => {
      if (lines.length >= TREE_MAX_LINES) return;
      const last = index === shown.length - 1;
      const branch = last ? "└── " : "├── ";
      lines.push(`${prefix}${branch}${entry.name}${entry.isDirectory() ? "/" : ""}`);
      if (entry.isDirectory()) walk(join(dir, entry.name), `${prefix}${last ? "    " : "│   "}`, depth + 1);
    });
    if (visible.length > TREE_MAX_ENTRIES && lines.length < TREE_MAX_LINES) {
      lines.push(`${prefix}└── … (${visible.length - TREE_MAX_ENTRIES} autres)`);
    }
  };
  walk(projectPath, "", 0);
  return lines.join("\n");
}

/**
 * The workspaces of a monorepo: each folder under a container of packages, with its manifest. Their
 * dependencies say what the project is written with, and the name of their manifest is what an
 * import from another package of the project says. Empty outside a monorepo.
 */
function workspaceManifests(projectPath: string): Array<{ module: string; manifest: string }> {
  const found: Array<{ module: string; manifest: string }> = [];
  for (const container of WORKSPACE_CONTAINERS) {
    const dir = join(projectPath, container);
    try {
      if (!statSync(dir).isDirectory()) continue;
      for (const entry of readdirSync(dir).sort().slice(0, WORKSPACES_MAX)) {
        found.push({ module: `${container}/${entry}`, manifest: join(dir, entry, "package.json") });
      }
    } catch {
      // No such folder at the root of the project.
    }
  }
  return found;
}

/** The stack of a project: the languages of its source files, then what its markers name. */
export function detectStack(projectPath: string, files: string[]): ReportStack {
  const byLanguage = new Map<string, number>();
  for (const file of files) {
    const ext = extname(file).slice(1).toLowerCase();
    const language = LANGUAGE_EXTENSIONS[ext];
    if (!language) continue;
    byLanguage.set(language, (byLanguage.get(language) ?? 0) + 1);
  }
  const languages = [...byLanguage.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([language, count]) => ({ language, files: count }));

  const tools = new Map<string, string>();
  const addTool = (name: string, kind: string): void => {
    if (!tools.has(name)) tools.set(name, kind);
  };

  // The dependencies of a package.json: what the project itself names, the strongest signal.
  const readManifest = (path: string): void => {
    try {
      const pkg = JSON.parse(readFileSync(path, "utf8")) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      for (const deps of [pkg.dependencies, pkg.devDependencies]) {
        for (const name of Object.keys(deps ?? {})) {
          const label = FRAMEWORK_PACKAGES[name];
          if (label) addTool(label, "framework");
        }
      }
    } catch {
      // No manifest there, or one that does not read: the markers below say what they can.
    }
  };
  readManifest(join(projectPath, "package.json"));

  // The manifests of the workspaces of a monorepo: its frameworks live in its packages, not at its root.
  for (const workspace of workspaceManifests(projectPath)) readManifest(workspace.manifest);

  for (const marker of MARKER_TOOLS) {
    if (existsSync(join(projectPath, marker.file))) addTool(marker.label, marker.kind);
  }

  // The frameworks a Python manifest names, read without a parser: the name on a line is enough.
  for (const manifest of ["pyproject.toml", "requirements.txt"]) {
    const path = join(projectPath, manifest);
    if (!existsSync(path)) continue;
    try {
      const text = readFileSync(path, "utf8").toLowerCase();
      for (const name of PYTHON_FRAMEWORKS) {
        if (text.includes(name)) addTool(name.charAt(0).toUpperCase() + name.slice(1), "framework Python");
      }
    } catch {
      // A manifest that does not read is passed over.
    }
  }

  // A workflow of GitHub Actions, read from the folder, not from a file.
  if (existsSync(join(projectPath, ".github", "workflows"))) addTool("GitHub Actions", "CI");

  return { languages, tools: [...tools.entries()].map(([name, kind]) => ({ name, kind })) };
}

/** The module a file belongs to, as the dependency diagram names it: its first folder from the root, or two under a folder of workspaces. A file at the very root belongs to none, and is drawn as the root itself. */
function moduleOf(projectPath: string, file: string): string {
  const segments = relative(projectPath, file).split(sep);
  if (segments.length <= 1) return "(racine)";
  const first = segments[0]!;
  const second = segments.length > 2 ? segments[1] : undefined;
  return second && WORKSPACE_CONTAINERS.has(first) ? `${first}/${second}` : first;
}

/** A name a Mermaid diagram can hold: letters, digits and underscores, never an empty one. */
function mermaidId(name: string): string {
  const id = name.replace(/[^\w]/g, "_");
  return /^\d/.test(id) ? `_${id}` : id || "unknown";
}

/** Where a dependency written in a source file points, from the file that imports it. */
function importTarget(importer: string, spec: string): string {
  return resolve(dirname(importer), spec);
}

/** One import of a TypeScript or a JavaScript file, as its line names it: by a relative path, or by the name of a package. */
const IMPORT_PATTERNS: RegExp[] = [
  /(?:import|export)[^'"`]*from\s+['"]([^'"]+)['"]/g,
  /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /require\(\s*['"]([^'"]+)['"]\s*\)/g,
  /import\s+['"]([^'"]+)['"]/g,
];

/** The package an import names: a scoped one keeps its scope, and a path below it is dropped. */
function packageNameOf(spec: string): string {
  const parts = spec.split("/");
  return spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!;
}

/** The workspaces of a monorepo by the name of their manifest: what an import of theirs says. */
function workspaceModules(projectPath: string): Map<string, string> {
  const byName = new Map<string, string>();
  for (const workspace of workspaceManifests(projectPath)) {
    try {
      const name = (JSON.parse(readFileSync(workspace.manifest, "utf8")) as { name?: string }).name;
      if (name) byName.set(name, workspace.module);
    } catch {
      // No manifest there, or one that does not read.
    }
  }
  return byName;
}

/** A file of tests, by its folder or by its name: its doubles stand in for the real classes. */
const TEST_FILE = /(?:^|\/)(?:tests?|__tests__|specs?)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/i;

/** The classes, interfaces, types and tables of the project, and how they relate. */
export function parseEntities(
  projectPath: string,
  files: string[],
): { entities: ReportEntity[]; relations: ReportRelation[] } {
  const entities: ReportEntity[] = [];
  const relations: ReportRelation[] = [];
  const seen = new Set<string>();
  const seenRelations = new Set<string>();
  const addEntity = (name: string, kind: ReportEntity["kind"], file: string): void => {
    if (!name || entities.length >= ENTITIES_MAX) return;
    const key = `${name}:${kind}`;
    if (seen.has(key)) return;
    seen.add(key);
    entities.push({ name, kind, file: relative(projectPath, file) });
  };
  const addRelation = (from: string, to: string, kind: ReportRelation["kind"]): void => {
    const key = `${from}>${to}>${kind}`;
    // Outside SQL a relation joins names of types: words of prose read by mistake start lower case.
    const named = kind === "reference" || (/^[A-Z]/.test(from) && /^[A-Z]/.test(to));
    if (!from || !to || from === to || !named || relations.length >= RELATIONS_MAX || seenRelations.has(key)) return;
    seenRelations.add(key);
    relations.push({ from, to, kind });
  };

  let read = 0;
  for (const file of files) {
    if (read >= SCAN_MAX_FILES) break;
    // A file of tests says nothing of the main entities: it is not read.
    if (TEST_FILE.test(relative(projectPath, file))) continue;
    const ext = extname(file).slice(1).toLowerCase();
    const language = LANGUAGE_EXTENSIONS[ext];
    if (!language && ext !== "sql") continue;
    let text: string;
    try {
      if (statSync(file).size > SCAN_MAX_BYTES) continue;
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    read += 1;

    if (language === "TypeScript" || language === "JavaScript") {
      for (const match of text.matchAll(/(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)([^{\n]*)/g)) {
        addEntity(match[1]!, "class", file);
        const rest = match[2] ?? "";
        const base = rest.match(/extends\s+([A-Za-z_$][\w$.]*)/)?.[1];
        if (base) addRelation(match[1]!, base.split(".")[0]!, "extends");
        const implemented = rest.match(/implements\s+([A-Za-z_$][\w$,\s]*)/)?.[1];
        for (const name of (implemented ?? "").split(",").map((part) => part.trim()).filter(Boolean).slice(0, 3)) {
          addRelation(match[1]!, name, "implements");
        }
      }
      for (const match of text.matchAll(/(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)([^{\n]*)/g)) {
        addEntity(match[1]!, "interface", file);
        const base = (match[2] ?? "").match(/extends\s+([A-Za-z_$][\w$]*)/)?.[1];
        if (base) addRelation(match[1]!, base, "extends");
      }
      for (const match of text.matchAll(/(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*(?:<[^=]*>)?\s*=/g)) {
        addEntity(match[1]!, "type", file);
      }
      for (const match of text.matchAll(/(?:export\s+)?enum\s+([A-Za-z_$][\w$]*)/g)) {
        addEntity(match[1]!, "enum", file);
      }
    } else if (language === "Python") {
      for (const match of text.matchAll(/^\s*class\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/gm)) {
        addEntity(match[1]!, "class", file);
        for (const base of (match[2] ?? "")
          .split(",")
          .map((part) => part.trim().split(".")[0]!)
          .filter((base) => base && base !== "object" && !base.startsWith("ABC"))
          .slice(0, 3)) {
          addRelation(match[1]!, base, "extends");
        }
      }
    } else if (language === "Swift") {
      for (const match of text.matchAll(/(?:^|\n)\s*(class|struct|protocol|enum)\s+([A-Za-z_]\w*)\s*(?::\s*([^{]+))?/g)) {
        addEntity(match[2]!, match[1] === "protocol" ? "protocol" : "class", file);
        for (const base of (match[3] ?? "")
          .split(",")
          .map((part) => part.trim().split(/[<:(]/)[0]!)
          .filter((base) => /^[A-Z]/.test(base))
          .slice(0, 3)) {
          addRelation(match[2]!, base, "extends");
        }
      }
    } else if (language === "Go") {
      for (const match of text.matchAll(/^type\s+([A-Za-z_]\w*)\s+(struct|interface)\b/gm)) {
        addEntity(match[1]!, match[2] === "struct" ? "struct" : "interface", file);
      }
    } else if (language === "Objective-C") {
      for (const match of text.matchAll(/@interface\s+([A-Za-z_]\w*)\s*:\s*([A-Za-z_]\w*)/g)) {
        addEntity(match[1]!, "interface", file);
        addRelation(match[1]!, match[2]!, "extends");
      }
    } else if (ext === "sql") {
      // One statement at a time: a REFERENCES belongs to the table its statement creates.
      for (const statement of text.split(";")) {
        const table = statement.match(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"[]?(\w+)/i)?.[1];
        if (!table) continue;
        addEntity(table, "table", file);
        for (const match of statement.matchAll(/REFERENCES\s+[`"[]?(\w+)/gi)) {
          addRelation(table, match[1]!, "reference");
        }
      }
    }
  }
  return { entities, relations };
}

/** The folders of the project and the edges between them, read from the imports of the source files. */
export function parseModuleEdges(
  projectPath: string,
  files: string[],
): { modules: Array<{ name: string }>; edges: Array<{ from: string; to: string; weight: number }> } {
  const weights = new Map<string, number>();
  const modules = new Set<string>();
  const workspaces = workspaceModules(projectPath);
  for (const file of files) {
    const ext = extname(file).slice(1).toLowerCase();
    const language = LANGUAGE_EXTENSIONS[ext];
    if (language !== "TypeScript" && language !== "JavaScript" && language !== "Vue" && language !== "Svelte") continue;
    let text: string;
    try {
      if (statSync(file).size > SCAN_MAX_BYTES) continue;
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const from = moduleOf(projectPath, file);
    modules.add(from);
    const specs = new Set<string>();
    for (const pattern of IMPORT_PATTERNS) {
      for (const match of text.matchAll(pattern)) specs.add(match[1]!);
    }
    for (const spec of specs) {
      // A relative path points at a file of the project; a name points at a package of its workspaces.
      const to = spec.startsWith(".")
        ? moduleOf(projectPath, importTarget(file, spec))
        : workspaces.get(packageNameOf(spec));
      if (!to || to === from) continue;
      modules.add(to);
      const key = `${from}>${to}`;
      weights.set(key, (weights.get(key) ?? 0) + 1);
    }
  }
  const edges = [...weights.entries()]
    .map(([key, weight]) => {
      const [from, to] = key.split(">");
      return { from: from!, to: to!, weight };
    })
    .sort((a, b) => b.weight - a.weight)
    .slice(0, RELATIONS_MAX);
  const kept = new Set(edges.flatMap((edge) => [edge.from, edge.to]));
  return { modules: [...modules].filter((name) => kept.has(name)).map((name) => ({ name })), edges };
}

/** The class diagram of the report: the entities and how they relate, in Mermaid. */
export function renderClassDiagram(entities: ReportEntity[], relations: ReportRelation[]): string {
  if (entities.length === 0) return "classDiagram\n  %% Aucune entité détectée";
  const lines = ["classDiagram"];
  for (const entity of entities) {
    if (entity.kind === "class") {
      lines.push(`  class ${mermaidId(entity.name)}`);
      continue;
    }
    // A kind other than class is drawn as a note inside the block of the entity.
    lines.push(`  class ${mermaidId(entity.name)} {`);
    lines.push(`    <<${entity.kind}>>`);
    lines.push(`  }`);
  }
  const arrows: Record<ReportRelation["kind"], string> = {
    extends: "--|>",
    implements: "..|>",
    reference: "--",
  };
  for (const relation of relations) {
    lines.push(`  ${mermaidId(relation.from)} ${arrows[relation.kind]} ${mermaidId(relation.to)} : ${relation.kind}`);
  }
  return lines.join("\n");
}

/** The module diagram of the report: who imports whom, in Mermaid. */
export function renderModuleDiagram(
  modules: Array<{ name: string }>,
  edges: Array<{ from: string; to: string; weight: number }>,
): string {
  if (modules.length === 0) return "graph LR\n  %% Aucun module détecté";
  const lines = ["graph LR"];
  for (const module of modules) lines.push(`  ${mermaidId(module.name)}["${module.name}"]`);
  for (const edge of edges) lines.push(`  ${mermaidId(edge.from)} --> ${mermaidId(edge.to)}`);
  return lines.join("\n");
}

/** The skills the orders of the project may call on, and the sources they come from. */
export function skillsOfProject(
  scope: ProjectSkillScope,
  baseSources: SkillSourceInfo[],
  baseSkills: BaseSkill[],
): {
  sources: SkillSourceInfo[];
  active: Array<{ name: string; description: string; source: string }>;
  total: number;
} {
  const scopeOpen = scopeIsOpen(scope);
  const sources = baseSources.filter((source) => scopeOpen || scope.sources.includes(source.id));
  const inScope = baseSkills.filter((skill) => skillInScope({ name: skill.name, source: skill.source }, scope));
  const active = inScope
    .slice(0, SKILLS_LISTED_MAX)
    .map((skill) => ({ name: skill.name, description: skill.description, source: skill.source }));
  return { sources, active, total: inScope.length };
}

/** A pipe inside a cell of a table breaks the table: it is escaped, and a line break is folded. */
function cell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\n/g, " ");
}

/** A table of Markdown: the titles of its columns, then one row of strings per line. */
function table(headers: string[], rows: Array<Array<string | undefined>>): string {
  const lines = [
    `| ${headers.join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
  ];
  for (const row of rows) {
    lines.push(`| ${headers.map((_, index) => cell(row[index] ?? "")).join(" | ")} |`);
  }
  return lines.join("\n");
}

/** The report of a project, whole, in Markdown. Nothing is written here. */
export function buildProjectReport(input: ProjectReportInput): ProjectReportBuild {
  const { project } = input;
  const projectPath = resolve(project.path);
  const root = existsSync(projectPath) ? projectPath : null;
  const files = root ? walkProjectFiles(root) : [];
  const stack = root ? detectStack(root, files) : { languages: [], tools: [] };
  const tree = root ? buildProjectTree(root) : "_(dossier absent)_";
  const { entities, relations } = root ? parseEntities(root, files) : { entities: [], relations: [] };
  const { modules, edges } = root ? parseModuleEdges(root, files) : { modules: [], edges: [] };
  const scope = project.skills ?? { sources: [], skills: [] };
  const scopeOpen = scopeIsOpen(scope);
  const skills = skillsOfProject(scope, input.baseSources ?? [], input.baseSkills ?? []);
  const generatedAt = new Date().toISOString();

  const head = [
    `# ${PROJECT_REPORT_TITLE_PREFIX} : ${project.name}`,
    "",
    `Rapport généré par ThinnyTT le ${generatedAt}.`,
    `Régénération : bouton « Régénérer le rapport » de l'inspection du projet, ou \`POST /api/projects/${project.id}/report\`.`,
    "",
    "## Résumé du projet",
    "",
    table(
      ["Champ", "Valeur"],
      [
        ["Chemin", `\`${cell(project.path)}\``],
        ["Branche git", project.gitBranch ? `\`${cell(project.gitBranch)}\`` : "_(aucune)_"],
        ["Agent par défaut", `\`${project.defaultAgent}\``],
        ["Créé le", project.createdAt],
        ["Dernière mise à jour", project.updatedAt],
        ["Dossier présent", root ? "oui" : "non"],
        ["Sessions enregistrées", String(input.sessionCount ?? 0)],
      ],
    ),
    "",
  ];

  const stackSection = [
    "## Stack détectée",
    "",
    "### Langages",
    "",
    stack.languages.length
      ? table(
          ["Langage", "Fichiers"],
          stack.languages.map((item) => [item.language, String(item.files)]),
        )
      : "_(aucun fichier source reconnu)_",
    "",
    "### Frameworks et outils",
    "",
    stack.tools.length
      ? table(["Nom", "Type"], stack.tools.map((item) => [item.name, item.kind]))
      : "_(aucun framework reconnu)_",
    "",
  ];

  const treeSection = ["## Arborescence du projet", "", "```text", tree, "```", ""];

  const moduleSection = [
    "## Dépendances entre modules",
    "",
    "Les flèches disent qui importe qui, d'un dossier du projet à l'autre.",
    "",
    "```mermaid",
    renderModuleDiagram(modules, edges),
    "```",
    "",
  ];

  const entitiesSection = [
    "## Entités principales",
    "",
    entities.length
      ? table(
          ["Entité", "Type", "Fichier"],
          entities.map((entity) => [entity.name, entity.kind, `\`${cell(entity.file)}\``]),
        )
      : "_(aucune entité reconnue)_",
    "",
    "## Diagramme de classes",
    "",
    "```mermaid",
    renderClassDiagram(entities, relations),
    "```",
    "",
    "## Relations des entités",
    "",
    relations.length
      ? table(
          ["De", "Relation", "Vers"],
          relations.map((relation) => [relation.from, relation.kind, relation.to]),
        )
      : "_(aucune relation reconnue)_",
    "",
  ];

  const localSkills = (input.localSkills ?? []).filter((skill) => skill.origin === "project");
  const skillsSection = [
    "## Compétences du projet",
    "",
    scopeOpen
      ? "Périmètre ouvert : les ordres du projet peuvent appeler toute la base de compétences."
      : `Périmètre restreint : ${scope.sources.length} source(s) et ${scope.skills.length} compétence(s) choisie(s).`,
    "",
    "### Sources de compétences",
    "",
    skills.sources.length
      ? table(
          ["Source", "Compétences", "Prête"],
          skills.sources.map((source) => [source.name, String(source.count), source.ready ? "oui" : "non"]),
        )
      : "_(aucune source de la base)_",
    "",
    `### Compétences actives (${skills.total})`,
    "",
    skills.active.length
      ? table(
          ["Compétence", "Description", "Source"],
          skills.active.map((skill) => [skill.name, skill.description, skill.source]),
        )
      : "_(aucune)_",
    "",
    "### Compétences du dossier du projet",
    "",
    localSkills.length
      ? table(["Compétence", "Description"], localSkills.map((skill) => [skill.name, skill.description ?? ""]))
      : "_(aucune)_",
    "",
  ];

  const markdown = [
    ...head,
    ...stackSection,
    ...treeSection,
    ...moduleSection,
    ...entitiesSection,
    ...skillsSection,
  ].join("\n");

  return { markdown, stack, modules, edges, entities, relations };
}

/**
 * Builds the report of a project and writes it at `docs/architecture/REPORT.md` of its folder.
 * A folder that does not exist is not written to: the result says so instead.
 */
export function writeProjectReport(input: ProjectReportInput): ProjectReportResult {
  const projectPath = resolve(input.project.path);
  if (!existsSync(projectPath)) {
    return { file: null, error: "Project folder does not exist" };
  }
  try {
    const { markdown } = buildProjectReport(input);
    const dir = join(projectPath, PROJECT_REPORT_DIR);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, PROJECT_REPORT_FILE);
    writeFileSync(file, markdown, "utf8");
    return { file, error: null };
  } catch (err) {
    return { file: null, error: err instanceof Error ? err.message : String(err) };
  }
}
