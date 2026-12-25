# Project steering, part 1: Rapport (the report drawn, the changelog, the branches, production) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Rapport tab on a project that draws its architecture report in the console, lists the commits of git as a clear changelog, and shows and manages its branches with what is in production.

**Architecture:** The daemon already builds a structured report and drops it to disk: it now answers it through one route, with the tree as nodes. Two pure modules of the shared package parse git (commits, branches) and hold the guards. `git.ts` stays the only file that runs git. The console draws the graphs with a layered layout of its own in SVG (no dependency), and two components hold the tabs of a project for both experiences.

**Tech Stack:** Bun, TypeScript, React 19, SQLite through `bun:sqlite`, git through `Bun.spawn` as today. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-16-project-steering-design.md` (read: Navigation, Rapport, Data, Routes, Rules, What a phone may do). The sibling plans are `2026-12-16-project-steering-2-actions.md`, `-3-skills-agents.md`, `-4-context.md`. This one comes first: it creates the tabs and the test server the others use.

## Global Constraints

- Never commit or push: the user commits himself (Mimosa commit gate). A task that ends leaves its change in the working tree.
- UI rules, binding (`~/.zcode/AGENTS.md`, guarded by `packages/ui/tests/design-system.test.ts`): no `lucide-react`, no gradient text, no emoji in headings, labels or buttons, opaque surfaces only, neutral borders only, transitions of 200 ms or less (the console uses `var(--speed)`), no badge above or beside a title, plain factual words, spacing only 4, 8, 16, 24, 32, 48 or 64 px (`--sp-1` to `--sp-16`), no scroll fade-in, the font stack of the project, no grain, **no em dash (U+2014) in any file, tests and plans included**, action buttons always visible at rest, no lift, scale or shadow on hover.
- Every colour is a token of `console.css` (`var(--console-...)`, `var(--signal-...)`), in the stylesheets and in the `.ts`/`.tsx` files alike: the guard refuses a raw colour outside the first `:root`. Use a token only after checking its name (`/usr/bin/grep -n -- "--name" packages/ui/src/console.css`). Every radius is `var(--radius...)`. The UI imports its types from `@thinnytt/shared` alone.
- Interface texts in French and English in `packages/ui/src/i18n.ts` (`dict.fr` lines 8 to 867, `dict.en` from 868): the same key in both. New lines are plain UTF-8, with "tu" and the straight apostrophe; no existing line is rewritten except the two named in Task 9.
- Another ZCode session edits the same tree: read a file again right before each edit, and keep each hunk small.
- Tests: one file with `bun test ./packages/<name>/tests/<file>.test.ts` from the repo root (a path that starts with `./` or `/`; never a bare relative path nor a pattern: a bare path keeps one descriptor open per folder and kills every test that launches a program). `bun run test` runs the three packages, `bun run typecheck` the types. Never a bare `bun test`.
- The Mimosa hook: keep every edit hunk away from the line `Bun.spawn(["git", ...args])` of `packages/daemon/src/git.ts` (append to the file, never edit across line 27); never write a key literal; every SQL value is a bound parameter. If the hook refuses the git helper of a test, write each git call of the fixture as its own `Bun.spawnSync` with literal arguments.
- The Fact-Forcing Gate denies the first edit or creation of every file once: state the facts it asks for in the text, then retry the identical call.
- A phone (`isRemotePathAllowed`, `packages/daemon/src/remote-access.ts:40`) never writes a branch, nor the settings of a project that this design adds (its production reference, later its instructions, its models and its skills).
- Build and relaunch the app in Task 12 alone, with its recipe.
- `grep` is ugrep on this machine: use `/usr/bin/grep` for a scan, and it is BSD (no `-P`).

## Files

| File | Does |
|---|---|
| `packages/shared/src/index.ts` | The types of the report view, `productionBranch` on a project, the exports of the two new modules. |
| `packages/shared/src/changelog.ts` (new), `branches.ts` (new) | Parse the commits and the branches of git; the production reference; the name of a branch; the sessions that keep a folder busy; the link of a pull request. |
| `packages/shared/tests/changelog.test.ts`, `branches.test.ts` (new) | Their tables of cases. |
| `packages/daemon/src/project-report.ts` | The tree as nodes, the renderer of the text, the signature, the counts of the walk. |
| `packages/daemon/src/git.ts` | Reads the changelog and the branches; the five writes. |
| `packages/daemon/src/build-stamp.ts` (new), `scripts/build-stamp.ts` (new) | Read and write the stamp of the build. |
| `packages/daemon/src/db.ts` | The column `production_branch`. |
| `packages/daemon/src/orchestrator.ts` | `projectReportOf`, `changelogOf`, `branchesOf`, the writes of the branches, `patchProject`, the stamp. |
| `packages/daemon/src/server.ts`, `remote-access.ts` | The routes; the refusals of the phone. |
| `packages/daemon/tests/support/quietServer.ts` (new) | A daemon of test with quiet agents, for every route of the four plans. |
| `packages/ui/src/reportGraph.ts`, `reportRules.ts`, `projectTabs.ts`, `useProjectRead.ts` (new) | The layered layout; the grouping of the commits; the tabs and their reset; one reading per tab. |
| `packages/ui/src/components/report/*.tsx` (new) | `ProjectTabBar`, `ProjectTabBody`, `ReportTab`, `ProjectSummary`, `LayeredGraph`, `ReportTree`, `SchemaView`, `ChangelogView`, `BranchesView`. |
| `packages/ui/src/components/ProjectView.tsx`, `SimpleProjects.tsx` | Wrap the tabs. |
| `packages/ui/src/components/ProjectInspect.tsx` | Deleted. |
| `packages/ui/src/api.ts`, `i18n.ts`, `nodStrings.ts`, `App.tsx`, `console.css` | The client, the strings, the wiring, the styles. |
| `scripts/build-app.sh` | Writes the stamp of the build. |

---

### Task 1: The report in shape: types, the tree as nodes, the signature

**Files:**
- Modify: `packages/shared/src/index.ts` (`ProjectRecord` near line 68; after `ProjectReportResult`, near line 187)
- Modify: `packages/daemon/src/project-report.ts` (types at 112-134, the tree at 218-250, the build near 619-760)
- Test: `packages/daemon/tests/project-report.test.ts` (append a `describe`)

**Interfaces:**
- Produces (shared): `ReportStackItem`, `ReportStack`, `ReportEntity`, `ReportRelation`, `ReportTreeNode`, `ProjectReportBuildView`, `ProjectReportView`; `ProjectRecord.productionBranch?: string | null`.
- Produces (daemon): `buildProjectTreeNodes(path): ReportTreeNode`; `renderProjectTree(root): string`; `reportSignature(markdown): string`; `readReportSignatureOnDisk(projectPath): string`; `ProjectReportBuild.scannedFiles` and `.capped`.

- [ ] **Step 1: Write the failing tests**

Append to `packages/daemon/tests/project-report.test.ts`. Add `buildProjectReport`, `buildProjectTreeNodes`, `readReportSignatureOnDisk`, `renderProjectTree`, `reportSignature` to its import of `../src/project-report`, the types `ProjectRecord` and `ReportTreeNode` to its import of `@thinnytt/shared`, and `mkdirSync`, `mkdtempSync`, `rmSync`, `writeFileSync`, `tmpdir` to its imports of `node:fs` and `node:os` where missing.

```ts
describe("the report as the console draws it", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  /** A folder five levels deep, with a folder of dependencies the tree passes over. */
  function sample(): string {
    const dir = mkdtempSync(join(tmpdir(), "thinny-report-view-"));
    dirs.push(dir);
    mkdirSync(join(dir, "src", "deep", "deeper", "deepest"), { recursive: true });
    mkdirSync(join(dir, "node_modules", "pkg"), { recursive: true });
    writeFileSync(join(dir, "src", "index.ts"), "export const a = 1;\n");
    writeFileSync(join(dir, "src", "deep", "deeper", "deepest", "leaf.ts"), "export const b = 2;\n");
    writeFileSync(join(dir, "node_modules", "pkg", "index.js"), "");
    return dir;
  }

  const at = (nodes: ReportTreeNode[], path: string[]): ReportTreeNode | undefined =>
    path.reduce<ReportTreeNode | undefined>((node, name) => node?.children?.find((child) => child.name === name), { name: ".", kind: "dir", children: nodes });

  test("knows the tree five levels deep, and passes over the dependencies", () => {
    const tree = buildProjectTreeNodes(sample());
    expect(at(tree.children ?? [], ["src", "deep", "deeper", "deepest", "leaf.ts"])).toEqual({ name: "leaf.ts", kind: "file" });
    expect(at(tree.children ?? [], ["node_modules"])).toBeUndefined();
  });

  test("passes over the files the system drops in a folder, in the tree and in the files read", () => {
    const dir = sample();
    writeFileSync(join(dir, ".DS_Store"), "");
    writeFileSync(join(dir, "src", "._index.ts"), "export const junk = 1;\n");
    const tree = buildProjectTreeNodes(dir);
    expect(at(tree.children ?? [], [".DS_Store"])).toBeUndefined();
    expect(at(tree.children ?? [], ["src", "._index.ts"])).toBeUndefined();
    expect(walkProjectFiles(dir).map((file) => file.slice(dir.length))).toEqual(["/src/index.ts", "/src/deep/deeper/deepest/leaf.ts"]);
  });

  test("counts what a folder holds beyond its cap, and cuts nothing before it", () => {
    const dir = sample();
    // 43 more files: the folder then holds 45 entries, 5 beyond the 40 kept.
    for (let index = 0; index < 43; index += 1) writeFileSync(join(dir, "src", `file-${String(index).padStart(2, "0")}.ts`), "");
    const src = at(buildProjectTreeNodes(dir).children ?? [], ["src"]);
    expect(src?.children?.length).toBe(40);
    expect(src?.more).toBe(5);
  });

  test("draws the same text as before: four levels of entries, dependencies left out", () => {
    // The file of today stops at the fourth level of entries (`TREE_MAX_DEPTH`): `leaf.ts` is not drawn.
    expect(renderProjectTree(buildProjectTreeNodes(sample()))).toBe(
      [".", "└── src/", "    ├── deep/", "    │   └── deeper/", "    │       └── deepest/", "    └── index.ts"].join("\n"),
    );
  });

  test("compares the architecture alone: the summary and its dates are left out", () => {
    const old = "# Rapport\n\nRapport généré par ThinnyTT le 2026-12-01T10:00:00.000Z.\n\n## Résumé du projet\n\n| 5 |\n\n## Stack détectée\n\nTypeScript";
    const fresh = "# Rapport\n\nRapport généré par ThinnyTT le 2026-12-16T10:00:00.000Z.\n\n## Résumé du projet\n\n| 9 |\n\n## Stack détectée\n\nTypeScript";
    expect(reportSignature(old)).toBe(reportSignature(fresh));
    expect(reportSignature("no head here")).toBe("no head here");
  });

  test("says how many files the walk read, whether it stopped at its cap, and reads the signature on disk", () => {
    const dir = sample();
    const built = buildProjectReport({ project: { id: "p", name: "p", path: dir, defaultAgent: "claude", gitBranch: null, createdAt: "", updatedAt: "" } as ProjectRecord });
    expect(built.scannedFiles).toBe(2);
    expect(built.capped).toBe(false);
    expect(readReportSignatureOnDisk(dir)).toBe("");
    mkdirSync(join(dir, "docs", "architecture"), { recursive: true });
    writeFileSync(join(dir, "docs", "architecture", "REPORT.md"), built.markdown);
    expect(readReportSignatureOnDisk(dir)).toBe(reportSignature(built.markdown));
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `bun test ./packages/daemon/tests/project-report.test.ts`
Expected: FAIL (`buildProjectTreeNodes is not a function`, or a missing export).

- [ ] **Step 3: Add the types to the shared package**

In `packages/shared/src/index.ts`, add to `ProjectRecord` after `skills?`:

```ts
  /** The reference of production fixed by hand (a branch, or origin/<branch>). Null or empty: found by itself. */
  productionBranch?: string | null;
```

After the interface `ProjectReportResult`, add:

```ts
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

/** A folder or a file of a project, as the tree of the report holds it. */
export interface ReportTreeNode {
  name: string;
  kind: "dir" | "file";
  children?: ReportTreeNode[];
  /** Entries of this folder the cap left out. */
  more?: number;
}

/** The report of a project in shape: everything the file holds, as the console draws it. */
export interface ProjectReportBuildView {
  stack: ReportStack;
  /** The root of the folder, named ".". */
  tree: ReportTreeNode;
  modules: Array<{ name: string }>;
  edges: Array<{ from: string; to: string; weight: number }>;
  entities: ReportEntity[];
  relations: ReportRelation[];
  /** Files the walk read, and whether it stopped at its cap. */
  scannedFiles: number;
  capped: boolean;
}

/** The report of a project as the console reads it: built from the folder now, beside the file on disk. */
export interface ProjectReportView {
  status: ProjectReportStatus;
  /** True when the file on disk no longer matches what the folder gives. */
  stale: boolean;
  /** Null when the folder of the project is gone. */
  build: ProjectReportBuildView | null;
}
```

- [ ] **Step 4: The daemon takes its types from the shared package**

In `packages/daemon/src/project-report.ts`, delete the four declarations `ReportStackItem`, `ReportStack`, `ReportEntity`, `ReportRelation` (lines 112-134). Add `type ReportEntity, type ReportRelation, type ReportStack, type ReportStackItem, type ReportTreeNode` to the import of `@thinnytt/shared`, and under the imports keep the names for the files that import them from here:

```ts
export type { ReportEntity, ReportRelation, ReportStack, ReportStackItem };
```

In the interface `ProjectReportBuild`, add two fields:

```ts
  /** Files the walk read, and whether it stopped at its cap. */
  scannedFiles: number;
  capped: boolean;
```

- [ ] **Step 5: The tree as nodes, the renderer, the signature**

In the same file, add `readFileSync` to the import of `node:fs`. Replace the function `buildProjectTree` (lines 218-250) by these five:

```ts
/** Depth the tree is known to, and entries kept per folder, for the console. The file shows less. */
export const TREE_VIEW_MAX_DEPTH = 5;
export const TREE_VIEW_MAX_ENTRIES = 40;

/**
 * The tree of the folder as nodes: the hidden folders of the tools and the dependencies are
 * passed over. A folder says in `more` how many of its entries the cap left out.
 */
export function buildProjectTreeNodes(projectPath: string): ReportTreeNode {
  const walk = (dir: string, depth: number): { nodes: ReportTreeNode[]; total: number } => {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return { nodes: [], total: 0 };
    }
    const visible = entries
      .filter((entry) =>
        entry.isDirectory()
          ? !isIgnoredDir(entry.name) && relative(projectPath, join(dir, entry.name)) !== PROJECT_REPORT_DIR
          : !isSystemFile(entry.name),
      )
      .sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1));
    const nodes = visible.slice(0, TREE_VIEW_MAX_ENTRIES).map((entry): ReportTreeNode => {
      if (!entry.isDirectory()) return { name: entry.name, kind: "file" };
      const node: ReportTreeNode = { name: entry.name, kind: "dir" };
      if (depth < TREE_VIEW_MAX_DEPTH) {
        const inner = walk(join(dir, entry.name), depth + 1);
        node.children = inner.nodes;
        if (inner.total > TREE_VIEW_MAX_ENTRIES) node.more = inner.total - TREE_VIEW_MAX_ENTRIES;
      }
      return node;
    });
    return { nodes, total: visible.length };
  };
  const root = walk(projectPath, 0);
  return root.total > TREE_VIEW_MAX_ENTRIES ? { name: ".", kind: "dir", children: root.nodes, more: root.total - TREE_VIEW_MAX_ENTRIES } : { name: ".", kind: "dir", children: root.nodes };
}

/** The tree of the report as text: the same lines as before, read from the nodes. */
export function buildProjectTree(projectPath: string): string {
  return renderProjectTree(buildProjectTreeNodes(projectPath));
}

export function renderProjectTree(root: ReportTreeNode): string {
  const lines: string[] = ["."];
  const walk = (node: ReportTreeNode, prefix: string, depth: number): void => {
    if (depth > TREE_MAX_DEPTH || lines.length >= TREE_MAX_LINES) return;
    const all = node.children ?? [];
    const shown = all.slice(0, TREE_MAX_ENTRIES);
    shown.forEach((child, index) => {
      if (lines.length >= TREE_MAX_LINES) return;
      const last = index === shown.length - 1;
      lines.push(`${prefix}${last ? "└── " : "├── "}${child.name}${child.kind === "dir" ? "/" : ""}`);
      if (child.kind === "dir") walk(child, `${prefix}${last ? "    " : "│   "}`, depth + 1);
    });
    const hidden = all.length - shown.length + (node.more ?? 0);
    if (hidden > 0 && lines.length < TREE_MAX_LINES) lines.push(`${prefix}└── … (${hidden} autres)`);
  };
  walk(root, "", 0);
  return lines.join("\n");
}

/** The line the architecture starts at. Before it stands the summary, which moves with the sessions. */
const ARCHITECTURE_HEAD = "## Stack détectée";

/** The architecture alone of a report: what tells whether the file on disk still matches the folder. */
export function reportSignature(markdown: string): string {
  const at = markdown.indexOf(ARCHITECTURE_HEAD);
  return at < 0 ? markdown : markdown.slice(at);
}

/** The architecture of the report on disk. Empty when there is none. */
export function readReportSignatureOnDisk(projectPath: string): string {
  try {
    return reportSignature(readFileSync(projectReportPath(projectPath), "utf8"));
  } catch {
    return "";
  }
}
```

The test "reads the tree shallow folders first, and leaves the dependencies out" (line 87 of the test file) pins the text of `buildProjectTree`: it must stay green without a change. That is the proof that the file on disk keeps its text.

The files the system drops in a folder are passed over, in the tree and in the files read (found in Task 12, Step 1: `.DS_Store` stood at the root of the tree of both real projects). Under `isIgnoredDir`, add:

```ts
/** Files the system drops in a folder (the view of the Finder, its copies on another disk): no report reads them. */
function isSystemFile(name: string): boolean {
  return name === ".DS_Store" || name.startsWith("._");
}
```

and in `walkProjectFiles` the line `if (!entry.isFile() || !isReadableFile(entry.name)) continue;` becomes `if (!entry.isFile() || isSystemFile(entry.name) || !isReadableFile(entry.name)) continue;`.

The reader of imports reads a statement where a line of the file starts with it (found in Task 12: the fixture of the test of the report holds a line of import inside a text, and the real project drew a false edge from `packages/daemon` to `packages/ui`). The first and the fourth pattern of `IMPORT_PATTERNS` become:

```ts
  /^[ \t]*(?:import|export)\b[^'"`]*from\s+['"]([^'"]+)['"]/gm,
  /^[ \t]*import\s+['"]([^'"]+)['"]/gm,
```

with this test in the file's first `describe`, after the one of the monorepo:

```ts
  test("reads an import where a line of the file starts with it, never inside a text of the file", () => {
    const dir = tempDir();
    for (const name of ["daemon", "ui"]) mkdirSync(join(dir, "packages", name, "src"), { recursive: true });
    // The first line holds an import inside a text (the fixture of a test does): it is not an import of the file.
    writeFileSync(
      join(dir, "packages", "daemon", "src", "fixture.ts"),
      'const text = \'import { View } from "../../ui/src/view";\\n\';\nexport { a } from "./a";\nimport {\n  b,\n} from "../../ui/src/b";\n',
    );
    writeFileSync(join(dir, "packages", "daemon", "src", "a.ts"), "export const a = 1;\n");
    writeFileSync(join(dir, "packages", "ui", "src", "view.ts"), "export const view = 1;\n");
    writeFileSync(join(dir, "packages", "ui", "src", "b.ts"), "export const b = 1;\n");
    const { edges } = parseModuleEdges(dir, walkProjectFiles(dir));
    expect(edges).toEqual([{ from: "packages/daemon", to: "packages/ui", weight: 1 }]);
  });
```

- [ ] **Step 6: Count the walk in the build**

In `buildProjectReport` (the same file), the object it returns gains two fields after `relations`:

```ts
    scannedFiles: files.length,
    capped: files.length >= SCAN_MAX_FILES,
```

(`files` is the list `walkProjectFiles` returned in that function; keep its name.)

- [ ] **Step 7: Run the tests**

Run: `bun test ./packages/daemon/tests/project-report.test.ts`
Expected: PASS (the former tests and the six new ones).
Run: `bun run typecheck`
Expected: clean. If a file imported one of the four types from `./project-report`, the re-export keeps it working.

---

### Task 2: The route of the report, and the quiet server of the tests

**Files:**
- Create: `packages/daemon/tests/support/quietServer.ts`
- Modify: `packages/daemon/src/orchestrator.ts` (after `regenerateProjectReport`, line 594)
- Modify: `packages/daemon/src/project-report.ts` (`writeProjectReport`, near line 799: the folder before the build)
- Modify: `packages/daemon/src/server.ts` (before the block of `POST .../report`, near line 716)
- Test: `packages/daemon/tests/project-report-routes.test.ts` (create)

**Interfaces:**
- Produces: `GET /api/projects/:id/report` answering `{ report: ProjectReportView }`, or 404 `{ error: "Project not found" }`; `orchestrator.projectReportOf(id): Promise<ProjectReportView | null>`.
- Produces (tests, reused by every plan): `startQuietServer(options?)` answering a `QuietServer` with `db`, `orchestrator`, `baseUrl`, `headers`, `call(method, path, body?)`, `project(name)`, `stop()`.

- [ ] **Step 1: Write the test server**

Create `packages/daemon/tests/support/quietServer.ts`, from the `QuietAdapter` and `startServer` of `packages/daemon/tests/project-routes.test.ts` (lines 13-35 and 67-92):

```ts
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentAvailability, AgentType, ProjectRecord } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../../src/adapters/types";
import { ThinnyDatabase } from "../../src/db";
import { AssistantSupervisor } from "../../src/assistant";
import { ThinnyOrchestrator } from "../../src/orchestrator";
import { createDaemonServer, type DaemonServerHandle } from "../../src/server";

/** An agent that ends each turn at once, and keeps what it was asked: nothing real is launched. */
export class QuietAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  /** Every prompt and every model this agent was started with, in order. */
  public readonly turns: Array<{ prompt: string; model: string | null }> = [];

  public constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect(): Promise<AgentAvailability> {
    return { agentType: this.agentType, installed: true, binaryPath: "/mock/agent", acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions() {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    this.turns.push({ prompt: opts.prompt, model: opts.model ?? null });
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({ ok: true, nativeSessionId: null, outputText: "Done.", summary: "Done." }),
    };
  }
}

export interface QuietServer {
  db: ThinnyDatabase;
  orchestrator: ThinnyOrchestrator;
  /** The quiet agents, by type: their `turns` say what was sent. */
  adapters: Partial<Record<AgentType, QuietAdapter>>;
  baseUrl: string;
  headers: Record<string, string>;
  /** Calls the API with the token of the daemon. */
  call(method: string, path: string, body?: unknown): Promise<Response>;
  /** Registers a project on a folder made for the test. */
  project(name: string): { record: ProjectRecord; path: string };
  stop(): Promise<void>;
}

/** A daemon on an empty base, with two quiet agents, on a port chosen by the system. */
export async function startQuietServer(options: { skillBaseDir?: string } = {}): Promise<QuietServer> {
  const db = new ThinnyDatabase(":memory:");
  const adapters = { claude: new QuietAdapter("claude"), hermes: new QuietAdapter("hermes") };
  const dirs: string[] = [];
  let orchestrator: ThinnyOrchestrator;
  if (options.skillBaseDir) {
    dirs.push(options.skillBaseDir);
    const { SkillBase } = await import("../../src/skill-base");
    orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, adapters, skillBase: new SkillBase(options.skillBaseDir) });
  } else {
    orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, adapters });
  }
  await orchestrator.init();
  const handle: DaemonServerHandle = await createDaemonServer({
    port: 0,
    writeDaemonJson: false,
    uiDir: "",
    orchestrator,
    assistant: new AssistantSupervisor(orchestrator, { memory: true }),
    computerUseSocket: false,
  });
  const headers = { Authorization: `Bearer ${handle.token}`, "Content-Type": "application/json" };
  return {
    db,
    orchestrator,
    adapters,
    baseUrl: handle.baseUrl,
    headers,
    call: (method, path, body) => fetch(`${handle.baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
    project: (name) => {
      const path = mkdtempSync(join(tmpdir(), `thinny-${name}-`));
      dirs.push(path);
      const record = db.upsertProject({ name, path, defaultAgent: "claude", gitBranch: null });
      return { record, path };
    },
    stop: async () => {
      await handle.stop();
      await orchestrator.shutdown();
      for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    },
  };
}
```

`adapters` in `OrchestratorOptions` is `Partial<Record<AgentType, AgentAdapter>>` (the test of today gives two agents): if the type demands a full record, give the four types the same class.

- [ ] **Step 2: Write the failing test of the route**

Create `packages/daemon/tests/project-report-routes.test.ts`:

```ts
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProjectReportView } from "@thinnytt/shared";
import { startQuietServer, type QuietServer } from "./support/quietServer";

describe("the route of the report, as the console draws it", () => {
  let server: QuietServer | null = null;
  afterEach(async () => {
    await server?.stop();
    server = null;
  });

  const read = async (id: string) => (await (await server!.call("GET", `/api/projects/${id}/report`)).json()) as { report: ProjectReportView };

  test("answers the report built from the folder, and says when the file on disk is old", async () => {
    server = await startQuietServer();
    const { record, path } = server.project("gamma");
    mkdirSync(join(path, "src"));
    writeFileSync(join(path, "src", "index.ts"), "export class Thing {}\n");

    const first = await server.call("GET", `/api/projects/${record.id}/report`);
    expect(first.status).toBe(200);
    const { report } = (await first.json()) as { report: ProjectReportView };
    expect(report.status.present).toBe(false);
    expect(report.stale).toBe(true);
    expect(report.build?.entities.map((entity) => entity.name)).toEqual(["Thing"]);
    expect(report.build?.tree.children?.map((node) => node.name)).toEqual(["src"]);

    expect((await server.call("POST", `/api/projects/${record.id}/report`)).status).toBe(200);
    expect((await read(record.id)).report.stale).toBe(false);

    writeFileSync(join(path, "src", "other.ts"), "export class Other {}\n");
    expect((await read(record.id)).report.stale).toBe(true);
    expect((await server.call("GET", "/api/projects/no-such-project/report")).status).toBe(404);
  });

  test("answers no build for a folder that is gone", async () => {
    server = await startQuietServer();
    const { record, path } = server.project("gone");
    rmSync(path, { recursive: true, force: true });
    expect((await read(record.id)).report.build).toBeNull();
  });
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `bun test ./packages/daemon/tests/project-report-routes.test.ts`
Expected: FAIL (the route answers nothing yet: the status is 404 where 200 is read).

- [ ] **Step 4: Build the view in the orchestrator**

In `packages/daemon/src/orchestrator.ts`, right after `regenerateProjectReport` (line 594):

```ts
  /**
   * The report of a project as the console draws it: built from the folder now, beside the file
   * on disk. Null when the project is not there; no build when its folder is gone.
   */
  public async projectReportOf(projectId: string): Promise<ProjectReportView | null> {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    const status = readProjectReportStatus(project.path);
    if (!existsSync(project.path)) return { status, stale: false, build: null };
    const sessions = this.db.listSessions({ projectId });
    const built = buildProjectReport(this.projectReportInput(await this.onItsBranchNow(project), sessions.length));
    return {
      status,
      stale: readReportSignatureOnDisk(project.path) !== reportSignature(built.markdown),
      build: {
        stack: built.stack,
        tree: buildProjectTreeNodes(project.path),
        modules: built.modules,
        edges: built.edges,
        entities: built.entities,
        relations: built.relations,
        scannedFiles: built.scannedFiles,
        capped: built.capped,
      },
    };
  }
```

Add to the imports of the file what is missing: `buildProjectReport`, `buildProjectTreeNodes`, `readReportSignatureOnDisk`, `reportSignature` from `./project-report`, and the type `ProjectReportView` from `@thinnytt/shared`.

A report just generated must read "à jour", as the test says. `writeProjectReport` (`packages/daemon/src/project-report.ts`, near line 799) builds before it creates `docs/architecture`: on a folder that has no `docs` folder, the file it writes shows a tree without `docs/`, and the build that follows, which sees the folder the write created, never matches it. The folder is created first, in `writeProjectReport`:

```ts
  try {
    // The folder is created before the build: the tree of the report shows the folder the report lives in, as every later build does.
    const dir = join(projectPath, PROJECT_REPORT_DIR);
    mkdirSync(dir, { recursive: true });
    const { markdown } = buildProjectReport(input);
    const file = join(dir, PROJECT_REPORT_FILE);
    writeFileSync(file, markdown, "utf8");
    return { file, error: null };
```

(Run `bun test ./packages/daemon/tests/project-report.test.ts` after it: the tests of Task 1 stay green, since they build and write on folders that have no `docs` folder and pin no tree text of a written file.)

- [ ] **Step 5: Add the route**

In `packages/daemon/src/server.ts`, right before the comment that introduces `POST .../report` (near line 716):

```ts
  // The report of a project as the console draws it: built from the folder now, and whether the
  // file on disk still matches it
  const projectReportViewMatch = pathname.match(/^\/api\/projects\/([^/]+)\/report$/);
  if (method === "GET" && projectReportViewMatch) {
    const report = await orchestrator.projectReportOf(decodeURIComponent(projectReportViewMatch[1]!));
    if (!report) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    return jsonResponse(req, { report });
  }
```

- [ ] **Step 6: Run the tests**

Run: `bun test ./packages/daemon/tests/project-report-routes.test.ts`
Expected: PASS (2 tests).
Run: `bun run typecheck`
Expected: clean.

---

### Task 3: The commits of git, typed (shared)

**Files:**
- Create: `packages/shared/src/changelog.ts`
- Modify: `packages/shared/src/index.ts` (after line 15, `export type { TaskOutput } from "./report";`)
- Test: `packages/shared/tests/changelog.test.ts` (create)

**Interfaces:**
- Produces: `CommitType`, `COMMIT_TYPES`, `CommitSubject`, `ChangelogCommit`, `parseCommitSubject(raw)`, `parseGitLogDetailed(stdout)`, `parseShortstat(stdout)`.

- [ ] **Step 1: Write the failing test**

Create `packages/shared/tests/changelog.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { COMMIT_TYPES, parseCommitSubject, parseGitLogDetailed, parseShortstat } from "../src/index";

describe("the subject of a commit", () => {
  test("gives its type, its scope and its subject without them", () => {
    expect(parseCommitSubject("feat(ui): add a tab")).toEqual({ type: "feat", scope: "ui", subject: "add a tab", breaking: false });
    expect(parseCommitSubject("fix!: stop the leak")).toEqual({ type: "fix", scope: null, subject: "stop the leak", breaking: true });
    expect(parseCommitSubject("  docs: explain ")).toEqual({ type: "docs", scope: null, subject: "explain", breaking: false });
  });
  test("leaves a subject that carries no known type whole", () => {
    expect(parseCommitSubject("Update readme")).toEqual({ type: null, scope: null, subject: "Update readme", breaking: false });
    expect(parseCommitSubject("Update: readme")).toEqual({ type: null, scope: null, subject: "Update: readme", breaking: false });
    expect(parseCommitSubject("Merge branch 'main'")).toEqual({ type: null, scope: null, subject: "Merge branch 'main'", breaking: false });
  });
  test("keeps an empty subject as it was written", () => {
    expect(parseCommitSubject("feat: ").subject).toBe("feat:");
    expect(COMMIT_TYPES).toContain("revert");
  });
});

describe("the log of git, read in detail", () => {
  const F = "\u001f";
  const R = "\u001e";
  const log = [
    `a1b2c3d${F}Ada${F}1700000100${F}feat(ui): add a tab${F}p0${F}Two lines\nof body\n${R}`,
    `\nc3d4e5f${F}Bob${F}1700000200${F}Merge branch 'main'${F}p1 p2${F}${R}`,
    `\ne5f6a7b${F}Bob${F}not-a-date${F}docs: explain${F}p2${F}${R}`,
  ].join("");

  test("splits the records and their fields, the latest first, as git printed them", () => {
    const commits = parseGitLogDetailed(log);
    expect(commits.map((commit) => commit.short)).toEqual(["a1b2c3d", "c3d4e5f", "e5f6a7b"]);
    expect(commits[0]).toMatchObject({
      type: "feat", scope: "ui", subject: "add a tab", author: "Ada",
      body: "Two lines\nof body", merge: false, unpushed: false, toShip: false,
      at: new Date(1700000100 * 1000).toISOString(),
    });
    expect(commits[1]).toMatchObject({ merge: true, type: null });
    expect(commits[2]?.at).toBe(new Date(0).toISOString());
  });
});

describe("the short statistics of a diff", () => {
  test("reads the files, the lines added and the lines removed", () => {
    expect(parseShortstat(" 3 files changed, 10 insertions(+), 2 deletions(-)\n")).toEqual({ files: 3, insertions: 10, deletions: 2 });
    expect(parseShortstat(" 1 file changed, 1 insertion(+)\n")).toEqual({ files: 1, insertions: 1, deletions: 0 });
    expect(parseShortstat("")).toBeNull();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test ./packages/shared/tests/changelog.test.ts`
Expected: FAIL (the module does not export `parseCommitSubject`).

- [ ] **Step 3: Write the module**

Create `packages/shared/src/changelog.ts`:

```ts
/**
 * The commits of git as a changelog reads them: their type when the subject carries one (the
 * conventional commits), their scope, their subject without them, and whether they merge. Pure
 * functions only: the daemon runs git, the console groups and shows.
 */

export const COMMIT_TYPES = ["feat", "fix", "docs", "refactor", "test", "chore", "perf", "build", "ci", "style", "revert"] as const;

export type CommitType = (typeof COMMIT_TYPES)[number];

/** The type, the scope and the subject of a commit, as its subject line gives them. */
export interface CommitSubject {
  type: CommitType | null;
  scope: string | null;
  /** The subject without its type and its scope; the whole line when it carries no known type. */
  subject: string;
  breaking: boolean;
}

export interface ChangelogCommit {
  hash: string;
  short: string;
  subject: string;
  rawSubject: string;
  type: CommitType | null;
  scope: string | null;
  breaking: boolean;
  author: string;
  at: string;
  body: string;
  merge: boolean;
  /** True when the commit is not on the remote its branch follows. Set by the daemon. */
  unpushed: boolean;
  /** True when the commit is not in production. Set by the daemon. */
  toShip: boolean;
}

const SUBJECT_LINE = /^\s*([A-Za-z]+)(?:\(([^)]*)\))?(!)?:\s*(.*)$/;

/** `feat(ui): add a tab`, `fix!: stop the leak`, `Update readme`. */
export function parseCommitSubject(raw: string): CommitSubject {
  const text = raw.trim();
  const match = text.match(SUBJECT_LINE);
  const word = match?.[1]?.toLowerCase() ?? "";
  if (!match || !(COMMIT_TYPES as readonly string[]).includes(word)) {
    return { type: null, scope: null, subject: text, breaking: false };
  }
  const subject = (match[4] ?? "").trim();
  return {
    type: word as CommitType,
    scope: match[2]?.trim() || null,
    subject: subject || text,
    breaking: match[3] === "!",
  };
}

/**
 * The records of `git log --format=%H%x1f%an%x1f%at%x1f%s%x1f%P%x1f%b%x1e`, in the order git
 * printed them. A commit is a merge when it has two parents or says so.
 */
export function parseGitLogDetailed(stdout: string): ChangelogCommit[] {
  const commits: ChangelogCommit[] = [];
  for (const record of stdout.split("\u001e")) {
    const text = record.replace(/^\n+/, "");
    if (!text.trim()) continue;
    const [hash, author, at, rawSubject, parents, ...body] = text.split("\u001f");
    if (!hash || !rawSubject) continue;
    const ms = Number(at) * 1000;
    const parsed = parseCommitSubject(rawSubject);
    commits.push({
      hash,
      short: hash.slice(0, 7),
      subject: parsed.subject,
      rawSubject: rawSubject.trim(),
      type: parsed.type,
      scope: parsed.scope,
      breaking: parsed.breaking,
      author: (author ?? "").trim(),
      at: new Date(Number.isFinite(ms) && ms > 0 ? ms : 0).toISOString(),
      body: body.join("\u001f").trim(),
      merge: (parents ?? "").trim().split(/\s+/).filter(Boolean).length > 1 || /^Merge\b/.test(rawSubject.trim()),
      unpushed: false,
      toShip: false,
    });
  }
  return commits;
}

/** The counts of `git diff --shortstat`. Null when nothing changed. */
export function parseShortstat(stdout: string): { files: number; insertions: number; deletions: number } | null {
  const text = stdout.trim();
  const files = text.match(/(\d+) files? changed/);
  if (!files) return null;
  const count = (word: string): number => Number(text.match(new RegExp(`(\\d+) ${word}`))?.[1] ?? 0);
  return { files: Number(files[1]), insertions: count("insertion"), deletions: count("deletion") };
}
```

- [ ] **Step 4: Export it**

In `packages/shared/src/index.ts`, right after the line `export type { TaskOutput } from "./report";`:

```ts
export * from "./changelog";
```

- [ ] **Step 5: Run the test**

Run: `bun test ./packages/shared/tests/changelog.test.ts`
Expected: PASS (5 tests).

---

### Task 4: The branches of git, parsed, and the guards (shared)

**Files:**
- Create: `packages/shared/src/branches.ts`
- Modify: `packages/shared/src/index.ts` (after the line added in Task 3)
- Test: `packages/shared/tests/branches.test.ts` (create)

**Interfaces:**
- Produces: `CommitRef`, `ProductionSource`, `BranchRef`, `BranchInfo`, `InServiceBuild`, `ProjectChangelog`, `ProjectBranches`; `parseUpstreamTrack(track)`; `parseGitForEachRef(stdout)`; `pickProductionRef({ setting, refs, remoteHead, current })`; `isValidBranchName(name)`; `SessionForGuard`; `branchBusySessions(sessions, project)`; `pullRequestUrl(remoteUrl, base, head)`.

- [ ] **Step 1: Write the failing test**

Create `packages/shared/tests/branches.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { branchBusySessions, isValidBranchName, parseGitForEachRef, pickProductionRef, pullRequestUrl } from "../src/index";

const F = "\u0001";

describe("the references of git, as for-each-ref prints them", () => {
  const out = [
    `refs/heads/feat/x${F}a1b2c3d4${F}1700000100${F}origin/feat/x${F}[ahead 2]${F}*${F}feat: add a tab`,
    `refs/heads/main${F}c3d4e5f6${F}1700000050${F}origin/main${F}${F} ${F}chore: first`,
    `refs/remotes/origin/HEAD${F}c3d4e5f6${F}1700000050${F}${F}${F} ${F}chore: first`,
    `refs/remotes/origin/feat/x${F}e5f6a7b8${F}1700000080${F}${F}${F} ${F}feat: before`,
    `refs/heads/old${F}e5f6a7b8${F}1700000080${F}origin/gone${F}[gone]${F} ${F}fix: old`,
    `refs/heads/wip${F}e5f6a7b8${F}1700000080${F}origin/wip${F}[behind 3, ahead 1]${F} ${F}fix: wip`,
    "",
  ].join("\n");

  test("gives each branch its head, the remote it follows, and how far it is from it", () => {
    const refs = parseGitForEachRef(out);
    expect(refs.map((ref) => ref.name)).toEqual(["feat/x", "main", "origin/feat/x", "old", "wip"]);
    expect(refs[0]).toMatchObject({
      isCurrent: true,
      upstream: "origin/feat/x",
      ahead: 2,
      behind: 0,
      head: { short: "a1b2c3d", subject: "feat: add a tab", at: new Date(1700000100 * 1000).toISOString() },
    });
    expect(refs[1]).toMatchObject({ isCurrent: false, ahead: 0, behind: 0 });
    expect(refs[2]).toMatchObject({ upstream: null, ahead: null, behind: null });
    expect(refs[3]).toMatchObject({ upstream: "origin/gone", ahead: null, behind: null });
    expect(refs[4]).toMatchObject({ ahead: 1, behind: 3 });
  });
});

describe("the reference of production", () => {
  const refs = parseGitForEachRef(
    [`refs/heads/feat/x${F}a${F}1${F}origin/feat/x${F}${F}*${F}s`, `refs/heads/main${F}b${F}1${F}${F}${F} ${F}s`, `refs/remotes/origin/main${F}b${F}1${F}${F}${F} ${F}s`, `refs/remotes/origin/trunk${F}c${F}1${F}${F}${F} ${F}s`, `refs/remotes/origin/feat/x${F}a${F}1${F}${F}${F} ${F}s`].join("\n"),
  );

  test("is the one fixed by hand when it exists", () => {
    expect(pickProductionRef({ setting: "origin/trunk", refs, remoteHead: "origin/trunk", current: "feat/x" })).toEqual({ ref: "origin/trunk", source: "setting" });
    expect(pickProductionRef({ setting: "nope", refs, remoteHead: null, current: "feat/x" })).toEqual({ ref: "origin/main", source: "main" });
  });
  test("is the head of the remote before main, then the remote the current branch follows", () => {
    expect(pickProductionRef({ setting: null, refs, remoteHead: "origin/trunk", current: "feat/x" })).toEqual({ ref: "origin/trunk", source: "remote-head" });
    const noMain = refs.filter((ref) => !ref.name.includes("main") && !ref.name.includes("trunk"));
    expect(pickProductionRef({ setting: null, refs: noMain, remoteHead: null, current: "feat/x" })).toEqual({ ref: "origin/feat/x", source: "upstream" });
    expect(pickProductionRef({ setting: null, refs: [refs[0]!], remoteHead: null, current: "feat/x" })).toEqual({ ref: null, source: null });
  });
});

describe("the name of a branch", () => {
  test("takes letters, digits, underscores, dots, slashes and dashes, and nothing git would read as an option or a range", () => {
    for (const name of ["feat/x", "fix_login-v2", "a", "release/1.0"]) expect(isValidBranchName(name)).toBe(true);
    for (const name of ["", "-force", "a..b", "a b", "x/", ".lock", "feat/@{x", "é"]) expect(isValidBranchName(name)).toBe(false);
  });
});

describe("the sessions that keep a folder on its branch", () => {
  const session = (id: string, status: string, extra: Record<string, unknown> = {}) => ({
    id,
    status,
    closedAt: null as string | null,
    archivedAt: null as string | null,
    worktreePath: null as string | null,
    projectId: null as string | null,
    cwd: "/p" as string | null,
    ...extra,
  });

  test("are those at work in the folder or below it, not those in a worktree nor those ended", () => {
    const busy = branchBusySessions(
      [
        session("a", "running"),
        session("b", "waiting_approval", { projectId: "p1", cwd: null }),
        session("c", "completed"),
        session("d", "running", { worktreePath: "/elsewhere" }),
        session("e", "running", { closedAt: "2026-12-16T10:00:00.000Z" }),
        session("f", "running", { cwd: "/other" }),
        session("g", "running", { cwd: "/p/sub" }),
      ],
      { id: "p1", path: "/p/" },
    );
    expect(busy.map((item) => item.id)).toEqual(["a", "b", "g"]);
  });
});

describe("the page of a pull request", () => {
  test("is the compare page on GitHub and the new merge request on GitLab; nothing elsewhere", () => {
    expect(pullRequestUrl("git@github.com:CallixteBailly/ThinnyTT.git", "main", "feat/x")).toBe("https://github.com/CallixteBailly/ThinnyTT/compare/main...feat/x?expand=1");
    expect(pullRequestUrl("https://github.com/CallixteBailly/ThinnyTT", "origin/main", "feat/x")).toBe("https://github.com/CallixteBailly/ThinnyTT/compare/main...feat/x?expand=1");
    expect(pullRequestUrl("https://gitlab.com/group/sub/repo.git", "main", "feat/x")).toBe("https://gitlab.com/group/sub/repo/-/merge_requests/new?merge_request[source_branch]=feat%2Fx&merge_request[target_branch]=main");
    expect(pullRequestUrl("/Users/me/repo", "main", "feat/x")).toBeNull();
    expect(pullRequestUrl(null, "main", "feat/x")).toBeNull();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test ./packages/shared/tests/branches.test.ts`
Expected: FAIL (no export `parseGitForEachRef`).

- [ ] **Step 3: Write the module**

Create `packages/shared/src/branches.ts`:

```ts
/**
 * The branches of a project as the console reads them, and what keeps a folder from changing
 * branch. Pure functions only: the daemon runs git, this reads what git printed.
 */
import type { ChangelogCommit } from "./changelog";

/** A commit as a list names it. */
export interface CommitRef {
  hash: string;
  short: string;
  subject: string;
  at: string;
}

/** Where the reference of production comes from. */
export type ProductionSource = "setting" | "remote-head" | "main" | "master" | "upstream";

/** A reference of the repository, local or on the remote. */
export interface BranchRef {
  /** `feat/x` for a local branch, `origin/feat/x` on the remote. */
  name: string;
  isCurrent: boolean;
  head: CommitRef | null;
  /** The reference it follows, when it follows one. */
  upstream: string | null;
  ahead: number | null;
  behind: number | null;
}

export interface BranchInfo extends BranchRef {
  isProduction: boolean;
  /** Local branches only: whether production already holds it. Null elsewhere. */
  merged: boolean | null;
}

/** What the app in service on this Mac was built from. */
export interface InServiceBuild {
  commit: string | null;
  commitAt: string | null;
  builtAt: string | null;
  dirty: boolean | null;
  commitsSince: number | null;
}

export interface ProjectChangelog {
  isRepo: boolean;
  branch: string | null;
  head: CommitRef | null;
  production: { ref: string; source: ProductionSource; head: CommitRef | null } | null;
  /** `origin/<branch>` when the current branch follows one. */
  upstream: string | null;
  /** Commits of the branch that are not in production. Null without a production reference. */
  toShip: number | null;
  /** Commits of production that are not in the branch. */
  behind: number | null;
  /** Commits of the branch that are not on its remote. Null when it follows none. */
  unpushed: number | null;
  diff: { files: number; insertions: number; deletions: number } | null;
  /** Commits on the branch, the ones listed aside. */
  total: number;
  commits: ChangelogCommit[];
}

export interface ProjectBranches {
  isRepo: boolean;
  current: string | null;
  dirty: { modified: number; added: number; deleted: number } | null;
  production: { ref: string | null; source: ProductionSource | null; explicit: boolean; head: CommitRef | null };
  local: BranchInfo[];
  /** The branches of `origin`, 60 at the most. */
  remote: BranchInfo[];
  /** The local branches production already holds. */
  merged: string[];
  remoteUrl: string | null;
  /** The compare page on GitHub or GitLab. Null elsewhere. */
  pullRequestUrl: string | null;
  /** For the project the running app was built from, alone. */
  inService: InServiceBuild | null;
  canSwitch: { ok: boolean; busySessions: number };
}

/** `[ahead 2, behind 1]`, `[gone]`, or nothing. Null counts when the remote is gone or there is none. */
export function parseUpstreamTrack(track: string): { ahead: number | null; behind: number | null } {
  if (!track.trim()) return { ahead: null, behind: null };
  const ahead = track.match(/\bahead (\d+)/);
  const behind = track.match(/\bbehind (\d+)/);
  if (!ahead && !behind) return { ahead: null, behind: null };
  return { ahead: Number(ahead?.[1] ?? 0), behind: Number(behind?.[1] ?? 0) };
}

/**
 * The output of
 * `git for-each-ref --format=%(refname)%01%(objectname)%01%(committerdate:unix)%01%(upstream:short)%01%(upstream:track)%01%(HEAD)%01%(contents:subject)`
 * over `refs/heads refs/remotes`. The symbolic head of the remote is left out.
 */
export function parseGitForEachRef(stdout: string): BranchRef[] {
  const refs: BranchRef[] = [];
  for (const line of stdout.split("\n")) {
    if (!line.trim()) continue;
    const [refname, hash, date, upstream, track, headMark, ...subject] = line.split("\u0001");
    if (!refname || !hash) continue;
    const name = refname.replace(/^refs\/(?:heads|remotes)\//, "");
    if (name.endsWith("/HEAD")) continue;
    const ms = Number(date) * 1000;
    const followed = upstream?.trim() || null;
    const gone = Boolean(track?.includes("gone"));
    const distance = followed && !gone ? parseUpstreamTrack(track ?? "") : { ahead: null, behind: null };
    refs.push({
      name,
      isCurrent: headMark === "*",
      head: {
        hash,
        short: hash.slice(0, 7),
        subject: subject.join("\u0001").trim(),
        at: new Date(Number.isFinite(ms) && ms > 0 ? ms : 0).toISOString(),
      },
      upstream: followed,
      // A branch that follows a remote in step gets no bracket from git: it differs by nothing.
      ahead: distance.ahead ?? (followed && !gone ? 0 : null),
      behind: distance.behind ?? (followed && !gone ? 0 : null),
    });
  }
  return refs;
}

/**
 * The reference of production: the one fixed by hand, the head of the remote, `origin/main` then
 * `main`, `origin/master` then `master`, the remote the current branch follows, none.
 */
export function pickProductionRef(input: {
  setting: string | null;
  refs: readonly BranchRef[];
  /** What `symbolic-ref --short refs/remotes/origin/HEAD` names, when it names something. */
  remoteHead: string | null;
  current: string | null;
}): { ref: string | null; source: ProductionSource | null } {
  const names = new Set(input.refs.map((ref) => ref.name));
  const first = (candidates: string[], source: ProductionSource): { ref: string; source: ProductionSource } | null => {
    const ref = candidates.find((name) => names.has(name));
    return ref ? { ref, source } : null;
  };
  const chosen =
    (input.setting && names.has(input.setting) ? { ref: input.setting, source: "setting" as const } : null) ??
    (input.remoteHead && names.has(input.remoteHead) ? { ref: input.remoteHead, source: "remote-head" as const } : null) ??
    first(["origin/main", "main"], "main") ??
    first(["origin/master", "master"], "master") ??
    input.refs.find((ref) => ref.name === input.current && ref.upstream && names.has(ref.upstream))?.upstream;
  if (!chosen) return { ref: null, source: null };
  return typeof chosen === "string" ? { ref: chosen, source: "upstream" } : chosen;
}

/** Whether a name can be given to a branch: no option, no range, no space, 80 characters at the most. */
export function isValidBranchName(name: string): boolean {
  const value = name.trim();
  if (!value || value.length > 80) return false;
  if (value.startsWith("-") || value.startsWith("/") || value.endsWith("/") || value.endsWith(".") || value.endsWith(".lock")) return false;
  if (value.includes("..") || value.includes("//") || value.includes("@{")) return false;
  return /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(value);
}

/** What a session needs to carry for the guard to read it. A SessionRecord does. */
export interface SessionForGuard {
  id?: string;
  status: string;
  closedAt: string | null;
  archivedAt: string | null;
  worktreePath: string | null;
  projectId: string | null;
  cwd: string | null;
}

/**
 * The sessions that keep a folder on its branch: at work (`running` or waiting for an approval),
 * neither closed nor archived, in the folder of the project or below it, not in a worktree.
 */
export function branchBusySessions<T extends SessionForGuard>(sessions: readonly T[], project: { id: string; path: string }): T[] {
  const base = project.path.replace(/\/+$/, "");
  return sessions.filter(
    (session) =>
      (session.status === "running" || session.status === "waiting_approval") &&
      session.closedAt === null &&
      session.archivedAt === null &&
      session.worktreePath === null &&
      (session.projectId === project.id || (typeof session.cwd === "string" && (session.cwd === base || session.cwd.startsWith(`${base}/`)))),
  );
}

const GITHUB_REMOTE = /^(?:git@github\.com:|ssh:\/\/git@github\.com\/|https?:\/\/github\.com\/)([^/]+)\/([^/]+?)(?:\.git)?\/?$/;
const GITLAB_REMOTE = /^(?:git@gitlab\.com:|https?:\/\/gitlab\.com\/)([^/]+)\/(.+?)(?:\.git)?\/?$/;

/** A reference as a page of the forge names it: `origin/x` is `x` there. */
const onForge = (ref: string): string => ref.replace(/^origin\//, "");

/** The compare page of GitHub, the new merge request of GitLab. Null for any other remote. */
export function pullRequestUrl(remoteUrl: string | null, base: string, head: string): string | null {
  if (!remoteUrl) return null;
  const github = remoteUrl.match(GITHUB_REMOTE);
  if (github) {
    const plain = (ref: string): string => encodeURIComponent(onForge(ref)).replace(/%2F/gi, "/");
    return `https://github.com/${github[1]}/${github[2]}/compare/${plain(base)}...${plain(head)}?expand=1`;
  }
  const gitlab = remoteUrl.match(GITLAB_REMOTE);
  if (gitlab) {
    return `https://gitlab.com/${gitlab[1]}/${gitlab[2]}/-/merge_requests/new?merge_request[source_branch]=${encodeURIComponent(onForge(head))}&merge_request[target_branch]=${encodeURIComponent(onForge(base))}`;
  }
  return null;
}
```

- [ ] **Step 4: Export it**

In `packages/shared/src/index.ts`, after the line added in Task 3:

```ts
export * from "./branches";
```

- [ ] **Step 5: Run the test**

Run: `bun test ./packages/shared/tests/branches.test.ts`
Expected: PASS (6 tests).

---

### Task 5: Git read: the changelog and the branches

**Files:**
- Modify: `packages/daemon/src/git.ts` (append at the end of the file)
- Test: `packages/daemon/tests/git-branches.test.ts` (create)

**Interfaces:**
- Consumes: `parseGitLogDetailed`, `parseShortstat` (Task 3); `parseGitForEachRef`, `pickProductionRef`, `pullRequestUrl` (Task 4); `parseGitStatusJournal` (`git.ts:161`).
- Produces: `readGitRefs(cwd)`; `readGitChangelog(cwd, setting)`; `readGitBranches(cwd, setting, builtCommit)`; the constants `GIT_CHANGELOG_COMMITS = 200`, `GIT_REMOTE_BRANCHES_MAX = 60`.

- [ ] **Step 1: Write the failing test**

Create `packages/daemon/tests/git-branches.test.ts`:

```ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readGitBranches, readGitChangelog } from "../src/git";

/** Git in a folder of the test: a fixed program and its arguments, nothing held in a variable. */
async function git(cwd: string, ...args: string[]): Promise<{ ok: boolean; out: string; err: string }> {
  const proc = Bun.spawn(
    ["git", "-c", "user.name=Thinny Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args],
    { cwd, stdout: "pipe", stderr: "pipe" },
  );
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  return { ok: code === 0, out: out.trim(), err: err.trim() };
}

async function commit(repo: string, file: string, message: string): Promise<void> {
  mkdirSync(join(repo, file, ".."), { recursive: true });
  writeFileSync(join(repo, file), `${message}\n`);
  const added = await git(repo, "add", "-A");
  if (!added.ok) throw new Error(added.err);
  const done = await git(repo, "commit", "-m", message);
  if (!done.ok) throw new Error(done.err);
}

/** A repository with three branches, a bare remote beside it, and one commit not pushed. */
async function makeRepo(): Promise<{ dir: string; repo: string }> {
  const dir = mkdtempSync(join(tmpdir(), "thinny-git-"));
  const repo = join(dir, "repo");
  const origin = join(dir, "origin.git");
  mkdirSync(repo);
  await git(repo, "init", "--initial-branch=main", repo);
  await git(repo, "init", "--bare", "--initial-branch=main", origin);
  await commit(repo, "README.md", "chore: first commit");
  await git(repo, "switch", "-c", "feat/x");
  await commit(repo, "src/tab.ts", "feat: add a tab");
  await commit(repo, "src/leak.ts", "fix(ui): stop the leak");
  await git(repo, "remote", "add", "origin", origin);
  await git(repo, "push", "-u", "origin", "main");
  await git(repo, "push", "-u", "origin", "feat/x");
  await commit(repo, "docs/notes.md", "docs: explain");
  // A local branch production already holds, which follows no remote.
  await git(repo, "branch", "old", "main");
  return { dir, repo };
}

describe("what git says of a repository, for the changelog and the branches", () => {
  let fixture: { dir: string; repo: string } | null = null;
  beforeAll(async () => {
    fixture = await makeRepo();
  });
  afterAll(() => {
    if (fixture) rmSync(fixture.dir, { recursive: true, force: true });
  });

  test("finds the production by itself: origin/main, the reference fixed by hand when it exists", async () => {
    expect((await readGitChangelog(fixture!.repo, null))?.production).toMatchObject({ ref: "origin/main", source: "main" });
    expect((await readGitChangelog(fixture!.repo, "feat/x"))?.production).toMatchObject({ ref: "feat/x", source: "setting" });
    expect((await readGitChangelog(fixture!.repo, "no-such-branch"))?.production).toMatchObject({ ref: "origin/main" });
  });

  test("reads the changelog: the types, what is left to ship, what is not pushed", async () => {
    const changelog = await readGitChangelog(fixture!.repo, null);
    expect(changelog?.branch).toBe("feat/x");
    expect(changelog?.total).toBe(4);
    expect(changelog?.toShip).toBe(3);
    expect(changelog?.behind).toBe(0);
    expect(changelog?.unpushed).toBe(1);
    expect(changelog?.commits.map((entry) => [entry.type, entry.scope, entry.subject, entry.unpushed, entry.toShip])).toEqual([
      ["docs", null, "explain", true, true],
      ["fix", "ui", "stop the leak", false, true],
      ["feat", null, "add a tab", false, true],
      ["chore", null, "first commit", false, false],
    ]);
    expect(changelog?.diff?.files).toBeGreaterThan(0);
  });

  test("reads the branches with the remote they follow and their distance; the production one is never merged", async () => {
    const branches = await readGitBranches(fixture!.repo, null, null);
    expect(branches?.isRepo).toBe(true);
    expect(branches?.current).toBe("feat/x");
    expect(branches?.local.map((branch) => [branch.name, branch.upstream, branch.ahead, branch.isProduction, branch.merged])).toEqual([
      ["feat/x", "origin/feat/x", 1, false, false],
      ["main", "origin/main", 0, true, false],
      ["old", null, null, false, true],
    ]);
    expect(branches?.remote.map((branch) => branch.name).sort()).toEqual(["origin/feat/x", "origin/main"]);
    expect(branches?.production.source).toBe("main");
    expect(branches?.merged).toEqual(["old"]);
    expect(branches?.pullRequestUrl).toBeNull();
    expect(branches?.remoteUrl).toContain("origin.git");
    expect(branches?.inService).toBeNull();
  });

  test("counts the commits since the one a build was made of", async () => {
    const log = await readGitChangelog(fixture!.repo, "origin/main");
    expect((await readGitBranches(fixture!.repo, null, log?.head?.hash ?? ""))?.inService?.commitsSince).toBe(0);
    expect((await readGitBranches(fixture!.repo, null, log?.commits.at(-1)?.hash ?? ""))?.inService?.commitsSince).toBe(3);
  });

  test("says null for a folder that is not a repository", async () => {
    const plain = mkdtempSync(join(tmpdir(), "thinny-no-git-"));
    expect(await readGitChangelog(plain, null)).toBeNull();
    expect(await readGitBranches(plain, null, null)).toBeNull();
    rmSync(plain, { recursive: true, force: true });
  });

  test("leaves out the branches of a remote other than origin", async () => {
    const dir = mkdtempSync(join(tmpdir(), "thinny-git-remotes-"));
    const repo = join(dir, "repo");
    const other = join(dir, "other.git");
    mkdirSync(repo);
    await git(repo, "init", "--initial-branch=main", repo);
    await git(repo, "init", "--bare", "--initial-branch=main", other);
    await commit(repo, "README.md", "chore: first commit");
    await git(repo, "remote", "add", "upstream", other);
    await git(repo, "push", "-u", "upstream", "main");
    const branches = await readGitBranches(repo, null, null);
    expect(branches?.local.map((branch) => branch.name)).toEqual(["main"]);
    expect(branches?.remote).toEqual([]);
    rmSync(dir, { recursive: true, force: true });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test ./packages/daemon/tests/git-branches.test.ts`
Expected: FAIL (no export `readGitBranches`).

- [ ] **Step 3: Write the reads**

Append to `packages/daemon/src/git.ts`, and add an import of `@thinnytt/shared` (the file imports only `node:fs` and `node:path` today): `parseGitForEachRef, parseGitLogDetailed, parseShortstat, pickProductionRef, pullRequestUrl, type BranchInfo, type BranchRef, type ProductionSource, type ProjectBranches, type ProjectChangelog`:

```ts
/** Commits the changelog reads, at the most. */
export const GIT_CHANGELOG_COMMITS = 200;
/** Branches of the remote the console lists, at the most. */
export const GIT_REMOTE_BRANCHES_MAX = 60;

async function gitText(cwd: string, args: string[], timeoutMs?: number): Promise<string | null> {
  const res = await runGit(cwd, args, timeoutMs);
  return res.ok ? res.stdout : null;
}

async function gitCount(cwd: string, args: string[]): Promise<number | null> {
  const out = await gitText(cwd, args);
  const count = Number((out ?? "").trim());
  return out !== null && Number.isFinite(count) ? count : null;
}

async function gitHashes(cwd: string, args: string[]): Promise<Set<string>> {
  const out = await gitText(cwd, args);
  return new Set((out ?? "").split("\n").map((line) => line.trim()).filter(Boolean));
}

const isHash = (value: string): boolean => /^[0-9a-f]{7,40}$/.test(value);

/** The references of a repository, local and on the remote, and what the head of the remote names. */
export async function readGitRefs(cwd: string): Promise<{ refs: BranchRef[]; remoteHead: string | null } | null> {
  const out = await gitText(cwd, [
    "for-each-ref",
    "--format=%(refname)%01%(objectname)%01%(committerdate:unix)%01%(upstream:short)%01%(upstream:track)%01%(HEAD)%01%(contents:subject)",
    "refs/heads",
    "refs/remotes",
  ]);
  if (out === null) return null;
  const head = await gitText(cwd, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
  return { refs: parseGitForEachRef(out), remoteHead: head?.trim() || null };
}

/** The reference of production of a repository and where it comes from. */
async function productionOf(cwd: string, setting: string | null): Promise<{ ref: string; source: ProductionSource; head: CommitRef | null } | null> {
  const read = await readGitRefs(cwd);
  if (!read) return null;
  const current = read.refs.find((ref) => ref.isCurrent)?.name ?? null;
  const picked = pickProductionRef({ setting, refs: read.refs, remoteHead: read.remoteHead, current });
  if (!picked.ref || !picked.source) return null;
  return { ref: picked.ref, source: picked.source, head: read.refs.find((ref) => ref.name === picked.ref)?.head ?? null };
}

/**
 * What git says of the commits of a branch: their types, what is left to ship to production and
 * what is not pushed. Null when the folder is not a repository.
 */
export async function readGitChangelog(cwd: string, setting: string | null): Promise<ProjectChangelog | null> {
  const branch = await gitText(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch === null) return null;
  const production = await productionOf(cwd, setting);
  const ref = production?.ref ?? null;
  const [log, total, upstream, ship, behind, notPushed, toShip, stat] = await Promise.all([
    gitText(cwd, ["log", `-${GIT_CHANGELOG_COMMITS}`, "--format=%H%x1f%an%x1f%at%x1f%s%x1f%P%x1f%b%x1e"]),
    gitCount(cwd, ["rev-list", "--count", "HEAD"]),
    gitText(cwd, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]),
    ref ? gitCount(cwd, ["rev-list", "--count", `${ref}..HEAD`]) : Promise.resolve(null),
    ref ? gitCount(cwd, ["rev-list", "--count", `HEAD..${ref}`]) : Promise.resolve(null),
    gitHashes(cwd, ["rev-list", "@{upstream}..HEAD"]),
    ref ? gitHashes(cwd, ["rev-list", `${ref}..HEAD`]) : Promise.resolve(new Set<string>()),
    ref ? gitText(cwd, ["diff", "--shortstat", `${ref}...HEAD`]) : Promise.resolve(null),
  ]);
  const commits = parseGitLogDetailed(log ?? "").map((commit) => ({ ...commit, unpushed: notPushed.has(commit.hash), toShip: toShip.has(commit.hash) }));
  const followed = upstream?.trim() || null;
  return {
    isRepo: true,
    branch: branch.trim() === "HEAD" ? null : branch.trim(),
    head: commits[0] ? { hash: commits[0].hash, short: commits[0].short, subject: commits[0].rawSubject, at: commits[0].at } : null,
    production,
    upstream: followed,
    toShip: ship,
    behind,
    unpushed: followed ? notPushed.size : null,
    diff: stat === null ? null : parseShortstat(stat),
    total: total ?? commits.length,
    commits,
  };
}

/**
 * The branches of a repository: what exists, which is current, which is production, what the
 * remote holds, and what the build in service is made of (`builtCommit`, for the project the app
 * was built from alone). Null when the folder is not a repository.
 */
export async function readGitBranches(cwd: string, setting: string | null, builtCommit: string | null): Promise<Omit<ProjectBranches, "canSwitch"> | null> {
  const read = await readGitRefs(cwd);
  if (!read) return null;
  const current = read.refs.find((ref) => ref.isCurrent)?.name ?? null;
  const production = await productionOf(cwd, setting);
  const ref = production?.ref ?? null;
  const [status, url, merged, since, remotes] = await Promise.all([
    gitText(cwd, ["status", "--porcelain=v1", "-b"]),
    gitText(cwd, ["remote", "get-url", "origin"]),
    ref ? gitText(cwd, ["branch", "--merged", ref, "--format=%(refname:short)"]) : Promise.resolve(null),
    builtCommit && isHash(builtCommit) ? gitCount(cwd, ["rev-list", "--count", `${builtCommit}..HEAD`]) : Promise.resolve(null),
    gitText(cwd, ["remote"]),
  ]);
  const mergedNames = new Set((merged ?? "").split("\n").map((line) => line.trim()).filter(Boolean));
  // The remote followed is origin alone. The branches of another remote belong to neither list:
  // shown as local, one of them could be pushed to origin under a name that is not a branch of this folder.
  const others = (remotes ?? "").split("\n").map((line) => line.trim()).filter((name) => name && name !== "origin");
  const ofOtherRemote = (branch: BranchRef): boolean => others.some((name) => branch.name.startsWith(`${name}/`));
  // A local branch is the production one when the reference names it, by itself or through origin/.
  const isProductionName = (name: string): boolean => name === ref || `origin/${name}` === ref;
  const decorate = (branch: BranchRef): BranchInfo => ({
    ...branch,
    isProduction: isProductionName(branch.name),
    // The production branch is never "merged": it is what the others are held against.
    merged: branch.name.startsWith("origin/") ? null : !isProductionName(branch.name) && mergedNames.has(branch.name),
  });
  const counts = status === null ? null : parseGitStatusJournal(status);
  return {
    isRepo: true,
    current,
    dirty: counts ? { modified: counts.modified, added: counts.added, deleted: counts.deleted } : null,
    production: { ref, source: production?.source ?? null, explicit: Boolean(setting), head: production?.head ?? null },
    local: read.refs.filter((branch) => !branch.name.startsWith("origin/") && !ofOtherRemote(branch)).map(decorate),
    remote: read.refs.filter((branch) => branch.name.startsWith("origin/")).slice(0, GIT_REMOTE_BRANCHES_MAX).map(decorate),
    merged: [...mergedNames].filter((name) => !isProductionName(name)),
    remoteUrl: url?.trim() || null,
    pullRequestUrl: ref && current ? pullRequestUrl(url?.trim() || null, ref, current) : null,
    inService: builtCommit && isHash(builtCommit) ? { commit: builtCommit, commitAt: null, builtAt: null, dirty: null, commitsSince: since } : null,
  };
}
```

Add `type CommitRef` to the import of `@thinnytt/shared`. `parseGitStatusJournal` (`git.ts:161`) returns the journal of a status: read its three counts under the names it gives (the code above reads `modified`, `added`, `deleted`; rename to its fields).

- [ ] **Step 4: Run the test**

Run: `bun test ./packages/daemon/tests/git-branches.test.ts`
Expected: PASS (6 tests; the sixth comes with Task 6, Step 0). The remote of the fixture is a bare folder: no network is used.
Run: `bun run typecheck`
Expected: clean.

---

### Task 6: Git written and guarded: the routes, the reference of production, the phone

**Files:**
- Modify: `packages/daemon/src/git.ts` (`readGitBranches` for the correction of Task 5, then append)
- Modify: `packages/daemon/src/db.ts` (`ProjectRow` near line 91, `mapProjectRow` near 314, `initProjectColumns` near 1210, after `setProjectSkills` near 1345)
- Modify: `packages/daemon/src/orchestrator.ts` (after `projectReportOf`)
- Modify: `packages/daemon/src/server.ts` (the block of the projects)
- Modify: `packages/daemon/src/remote-access.ts` (`isRemotePathAllowed`)
- Test: `packages/daemon/tests/project-branches-routes.test.ts` (create); `packages/daemon/tests/git-branches.test.ts` (one test added, Step 0); the test of `isRemotePathAllowed` (find it: `/usr/bin/grep -ln "isRemotePathAllowed" packages/daemon/tests/*.test.ts`)

**Interfaces:**
- Consumes: Tasks 4 and 5; `startQuietServer` (Task 2).
- Produces: `GitWriteResult`, `createGitBranch`, `switchGitBranch`, `trackGitBranch`, `pushGitBranch`, `deleteGitBranch`, `fetchGitRemote` (`git.ts`); `db.setProjectProductionBranch(id, value)`; `orchestrator.changelogOf(id)`, `branchesOf(id)`, `createProjectBranch`, `switchProjectBranch`, `pushProjectBranch`, `deleteProjectBranch`, `fetchProjectBranches`, `patchProject`; `BranchOutcome`; the routes `GET /api/projects/:id/changelog`, `GET|POST /api/projects/:id/branches`, `POST .../branches/switch`, `POST .../branches/push`, `POST .../branches/fetch`, `DELETE .../branches/:name`, `PATCH /api/projects/:id`.

- [ ] **Step 0: A correction of Task 5, found by its review**

The review of Task 5 found that the branches of a remote other than `origin` (a fork with `upstream`, a mirror on `gitlab`) fell into the list of the local branches: the view would then offer to push one of them, and git would push it to `origin` under a name that is not a branch of the folder. The remote followed is `origin` alone, so they belong to neither list.

Write first, in `packages/daemon/tests/git-branches.test.ts`, after its last test:

```ts
  test("leaves out the branches of a remote other than origin", async () => {
    const dir = mkdtempSync(join(tmpdir(), "thinny-git-remotes-"));
    const repo = join(dir, "repo");
    const other = join(dir, "other.git");
    mkdirSync(repo);
    await git(repo, "init", "--initial-branch=main", repo);
    await git(repo, "init", "--bare", "--initial-branch=main", other);
    await commit(repo, "README.md", "chore: first commit");
    await git(repo, "remote", "add", "upstream", other);
    await git(repo, "push", "-u", "upstream", "main");
    const branches = await readGitBranches(repo, null, null);
    expect(branches?.local.map((branch) => branch.name)).toEqual(["main"]);
    expect(branches?.remote).toEqual([]);
    rmSync(dir, { recursive: true, force: true });
  });
```

Run: `bun test --timeout 20000 ./packages/daemon/tests/git-branches.test.ts`
Expected: FAIL on that test alone (`local` holds `main` and `upstream/main`).

Then, in `packages/daemon/src/git.ts`, `readGitBranches`: the list of the remotes is read with the others, and the refs of another remote are left out.

```ts
  const [status, url, merged, since, remotes] = await Promise.all([
    gitText(cwd, ["status", "--porcelain=v1", "-b"]),
    gitText(cwd, ["remote", "get-url", "origin"]),
    ref ? gitText(cwd, ["branch", "--merged", ref, "--format=%(refname:short)"]) : Promise.resolve(null),
    builtCommit && isHash(builtCommit) ? gitCount(cwd, ["rev-list", "--count", `${builtCommit}..HEAD`]) : Promise.resolve(null),
    gitText(cwd, ["remote"]),
  ]);
  const mergedNames = new Set((merged ?? "").split("\n").map((line) => line.trim()).filter(Boolean));
  // The remote followed is origin alone. The branches of another remote belong to neither list:
  // shown as local, one of them could be pushed to origin under a name that is not a branch of this folder.
  const others = (remotes ?? "").split("\n").map((line) => line.trim()).filter((name) => name && name !== "origin");
  const ofOtherRemote = (branch: BranchRef): boolean => others.some((name) => branch.name.startsWith(`${name}/`));
```

and the line of the local branches becomes:

```ts
    local: read.refs.filter((branch) => !branch.name.startsWith("origin/") && !ofOtherRemote(branch)).map(decorate),
```

Run: `bun test --timeout 20000 ./packages/daemon/tests/git-branches.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 1: Write the failing test of the routes**

Create `packages/daemon/tests/project-branches-routes.test.ts`:

```ts
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProjectBranches, ProjectChangelog, ProjectRecord } from "@thinnytt/shared";
import { startQuietServer, type QuietServer } from "./support/quietServer";

async function git(cwd: string, ...args: string[]): Promise<void> {
  const proc = Bun.spawn(
    ["git", "-c", "user.name=Thinny Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args],
    { cwd, stdout: "pipe", stderr: "pipe" },
  );
  await proc.exited;
}

describe("the branches of a project, read and written through the routes", () => {
  let server: QuietServer | null = null;
  const origins: string[] = [];
  afterEach(async () => {
    await server?.stop();
    server = null;
    for (const origin of origins.splice(0)) rmSync(origin, { recursive: true, force: true });
  });

  /** A project on a repository of two branches, made for the test. */
  async function onRepo(): Promise<{ record: ProjectRecord; path: string }> {
    server = await startQuietServer();
    const made = server.project("delta");
    await git(made.path, "init", "--initial-branch=main", made.path);
    writeFileSync(join(made.path, "a.txt"), "a\n");
    await git(made.path, "add", "-A");
    await git(made.path, "commit", "-m", "feat: first");
    await git(made.path, "switch", "-c", "feat/two");
    writeFileSync(join(made.path, "b.txt"), "b\n");
    await git(made.path, "add", "-A");
    await git(made.path, "commit", "-m", "fix: second");
    return made;
  }

  const id = (): string => {
    const found = server!.db.listProjects()[0];
    if (!found) throw new Error("no project");
    return found.id;
  };
  const read = async (res: Response) => (await res.json()) as { branches?: ProjectBranches; error?: string };

  test("reads the branches, creates one, switches, and deletes the one that is merged", async () => {
    const { record } = await onRepo();
    const first = await read(await server!.call("GET", `/api/projects/${record.id}/branches`));
    expect(first.branches?.current).toBe("feat/two");
    expect(first.branches?.canSwitch).toEqual({ ok: true, busySessions: 0 });

    const created = await read(await server!.call("POST", `/api/projects/${record.id}/branches`, { name: "feat/three", from: "main" }));
    expect(created.branches?.current).toBe("feat/three");
    expect((await read(await server!.call("POST", `/api/projects/${record.id}/branches`, { name: "-bad" }))).error).toBeTruthy();

    const switched = await read(await server!.call("POST", `/api/projects/${record.id}/branches/switch`, { name: "feat/two" }));
    expect(switched.branches?.current).toBe("feat/two");

    const removed = await read(await server!.call("DELETE", `/api/projects/${record.id}/branches/feat%2Fthree`));
    expect(removed.branches?.local.map((branch) => branch.name).sort()).toEqual(["feat/two", "main"]);

    expect((await server!.call("DELETE", `/api/projects/${record.id}/branches/feat%2Ftwo`)).status).toBe(409);
    expect((await server!.call("DELETE", `/api/projects/${record.id}/branches/main`)).status).toBe(409);
    expect(id()).toBe(record.id);
  });

  test("refuses to switch while a session of the folder is at work, and allows it once ended", async () => {
    const { record, path } = await onRepo();
    const { session } = await server!.orchestrator.createSession({ projectId: record.id, cwd: path, agentType: "claude", title: "busy" });
    server!.db.updateSession(session.id, { status: "running" });
    const refused = await server!.call("POST", `/api/projects/${record.id}/branches/switch`, { name: "main" });
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: string }).error).toContain("at work");

    server!.db.updateSession(session.id, { status: "completed" });
    const allowed = await read(await server!.call("POST", `/api/projects/${record.id}/branches/switch`, { name: "main" }));
    expect(allowed.branches?.current).toBe("main");
  });

  test("fixes the reference of production by hand, and returns to the automatic one", async () => {
    const { record } = await onRepo();
    const fixed = (await (await server!.call("PATCH", `/api/projects/${record.id}`, { productionBranch: "feat/two" })).json()) as { project: ProjectRecord };
    expect(fixed.project.productionBranch).toBe("feat/two");
    expect((await read(await server!.call("GET", `/api/projects/${record.id}/branches`))).branches?.production).toMatchObject({ ref: "feat/two", source: "setting", explicit: true });

    expect((await server!.call("PATCH", `/api/projects/${record.id}`, { productionBranch: "a..b" })).status).toBe(400);
    // A value that is neither a name nor null is refused: it never clears the reference.
    expect((await server!.call("PATCH", `/api/projects/${record.id}`, { productionBranch: 42 })).status).toBe(400);
    expect((await server!.call("PATCH", `/api/projects/no-such-project`, { productionBranch: "main" })).status).toBe(404);

    const back = (await (await server!.call("PATCH", `/api/projects/${record.id}`, { productionBranch: null })).json()) as { project: ProjectRecord };
    expect(back.project.productionBranch).toBeNull();
    expect((await read(await server!.call("GET", `/api/projects/${record.id}/branches`))).branches?.production.source).toBe("main");
  });

  test("answers the changelog with its production", async () => {
    const { record } = await onRepo();
    const { changelog } = (await (await server!.call("GET", `/api/projects/${record.id}/changelog`)).json()) as { changelog: ProjectChangelog };
    expect(changelog.isRepo).toBe(true);
    expect(changelog.production?.ref).toBe("main");
    expect(changelog.toShip).toBe(1);
    expect(changelog.commits.map((entry) => entry.subject)).toEqual(["second", "first"]);
    expect((await server!.call("GET", "/api/projects/no-such-project/changelog")).status).toBe(404);
  });

  test("pushes to the bare remote of the test, and fetches from it", async () => {
    const { record, path } = await onRepo();
    const origin = mkdtempSync(join(tmpdir(), "thinny-origin-"));
    origins.push(origin);
    await git(path, "init", "--bare", "--initial-branch=main", origin);
    await git(path, "remote", "add", "origin", origin);
    const pushed = await read(await server!.call("POST", `/api/projects/${record.id}/branches/push`, { name: "feat/two" }));
    expect(pushed.branches?.local.find((branch) => branch.name === "feat/two")).toMatchObject({ upstream: "origin/feat/two", ahead: 0 });
    expect((await read(await server!.call("POST", `/api/projects/${record.id}/branches/fetch`))).branches?.isRepo).toBe(true);
  });

  test("says git's own words when git refuses", async () => {
    const { record } = await onRepo();
    const absent = await server!.call("POST", `/api/projects/${record.id}/branches/push`, { name: "no-such-branch" });
    expect(absent.status).toBe(502);
    expect(((await absent.json()) as { error: string }).error.length).toBeGreaterThan(0);
  });

  test("follows a branch of the remote, creates its local twin, and protects the branch whose remote is the reference", async () => {
    const { record, path } = await onRepo();
    const origin = mkdtempSync(join(tmpdir(), "thinny-origin-"));
    origins.push(origin);
    await git(path, "init", "--bare", "--initial-branch=main", origin);
    await git(path, "remote", "add", "origin", origin);
    await git(path, "push", "-q", "origin", "main", "feat/two");
    await git(path, "switch", "-q", "main");
    await git(path, "branch", "-D", "feat/two");

    // A local branch named like one of the remote could never be shown: the lists keep `origin/` for the remote.
    expect((await server!.call("POST", `/api/projects/${record.id}/branches`, { name: "origin/main" })).status).toBe(400);
    expect((await server!.call("POST", `/api/projects/${record.id}/branches/switch`, { name: "origin/HEAD" })).status).toBe(400);

    // A branch of the remote is followed: its local twin appears, and the folder is on it.
    const tracked = await read(await server!.call("POST", `/api/projects/${record.id}/branches/switch`, { name: "origin/feat/two" }));
    expect(tracked.branches?.current).toBe("feat/two");
    expect(tracked.branches?.local.map((branch) => branch.name).sort()).toEqual(["feat/two", "main"]);

    // The local branch whose remote is the reference of production is protected, like the current one.
    expect((await server!.call("PATCH", `/api/projects/${record.id}`, { productionBranch: "origin/feat/two" })).status).toBe(200);
    await server!.call("POST", `/api/projects/${record.id}/branches/switch`, { name: "main" });
    const kept = await server!.call("DELETE", `/api/projects/${record.id}/branches/feat%2Ftwo`);
    expect(kept.status).toBe(409);
    expect(((await kept.json()) as { error: string }).error).toBe("This branch is protected");
  });
});
```

`db.listProjects()` is the method the base already has to list the projects; if it is named otherwise, read the name in `db.ts`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test ./packages/daemon/tests/project-branches-routes.test.ts`
Expected: FAIL (the routes answer 404).

- [ ] **Step 3: Store the reference of production**

In `packages/daemon/src/db.ts`:

`ProjectRow` (near line 91) gains:

```ts
  production_branch: string | null;
```

`mapProjectRow` (near line 314) gains after `skills:`:

```ts
    productionBranch: row.production_branch ?? null,
```

`initProjectColumns` (near line 1210) gains a block after the last one, before its closing lines:

```ts
    try {
      this.db.query("ALTER TABLE projects ADD COLUMN production_branch TEXT").run();
    } catch {
      // Column already exists
    }
```

After `setProjectSkills` (near line 1345):

```ts
  /** Fixes the reference of production of a project; null returns to the reference found by itself. */
  public setProjectProductionBranch(id: string, productionBranch: string | null): ProjectRecord | null {
    const result = this.db
      .query("UPDATE projects SET production_branch = ?, updated_at = ? WHERE id = ?")
      .run(productionBranch, new Date().toISOString(), id);
    return result.changes > 0 ? this.getProject(id) : null;
  }
```

- [ ] **Step 4: Write the writes of git**

Append to `packages/daemon/src/git.ts`:

```ts
export interface GitWriteResult {
  ok: boolean;
  /** Why git refused, in its own words, cut short. Null when it did not. */
  error: string | null;
}

async function gitWrite(cwd: string, args: string[], timeoutMs = 20_000): Promise<GitWriteResult> {
  const res = await runGit(cwd, args, timeoutMs);
  if (res.ok) return { ok: true, error: null };
  return { ok: false, error: (res.stderr.trim() || res.stdout.trim() || `git ${args[0]} failed`).slice(0, 300) };
}

/** Creates a branch from a starting point and moves the folder on it. `name` was validated by the caller. */
export const createGitBranch = (cwd: string, name: string, from?: string): Promise<GitWriteResult> =>
  gitWrite(cwd, ["switch", "-c", name, ...(from ? [from] : [])]);

export const switchGitBranch = (cwd: string, name: string): Promise<GitWriteResult> => gitWrite(cwd, ["switch", name]);

/** Creates the local branch that follows a branch of the remote, and moves the folder on it. */
export const trackGitBranch = (cwd: string, remoteName: string): Promise<GitWriteResult> => gitWrite(cwd, ["switch", "--track", remoteName]);

export const pushGitBranch = (cwd: string, name: string): Promise<GitWriteResult> => gitWrite(cwd, ["push", "-u", "origin", name], 60_000);

/** Deletes a branch git holds as merged (`-d`): git itself refuses one that is not. */
export const deleteGitBranch = (cwd: string, name: string): Promise<GitWriteResult> => gitWrite(cwd, ["branch", "-d", name]);

export const fetchGitRemote = (cwd: string): Promise<GitWriteResult> => gitWrite(cwd, ["fetch", "origin"], 30_000);
```

- [ ] **Step 5: Add the methods of the orchestrator**

In `packages/daemon/src/orchestrator.ts`, after `projectReportOf`. At module level, above the class:

```ts
export type BranchOutcome = { ok: true; branches: ProjectBranches } | { ok: false; status: 400 | 404 | 409 | 502; error: string };

/** What is answered of a folder that holds no repository. */
function emptyChangelog(): ProjectChangelog {
  return { isRepo: false, branch: null, head: null, production: null, upstream: null, toShip: null, behind: null, unpushed: null, diff: null, total: 0, commits: [] };
}

/** What is answered of a folder that holds no repository. */
function emptyBranches(): Omit<ProjectBranches, "canSwitch"> {
  return {
    isRepo: false,
    current: null,
    dirty: null,
    production: { ref: null, source: null, explicit: false, head: null },
    local: [],
    remote: [],
    merged: [],
    remoteUrl: null,
    pullRequestUrl: null,
    inService: null,
  };
}
```

On the class. The build stamp arrives in Task 11; until then declare the field as written here and Task 11 replaces its type and its value:

```ts
  /** What the app in service was built from. Null in a test and in a binary built alone. */
  private buildStamp: { commit: string | null; commitAt: string | null; builtAt: string | null; sourcePath: string | null; dirty: boolean | null } | null = null;

  /** The sessions that keep the folder of a project on its branch. */
  private busySessionsOf(project: ProjectRecord): SessionRecord[] {
    return branchBusySessions(this.db.listSessions({ activeOnly: true }), project);
  }

  /** The commits of the branch of a project as a changelog; an empty one for a folder without git. Null when the project is not there. */
  public async changelogOf(projectId: string): Promise<ProjectChangelog | null> {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    return (await readGitChangelog(project.path, project.productionBranch ?? null)) ?? emptyChangelog();
  }

  /** The branches of a project, with what may be done with them. Null when the project is not there. */
  public async branchesOf(projectId: string): Promise<ProjectBranches | null> {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    const busy = this.busySessionsOf(project);
    const canSwitch = { ok: busy.length === 0, busySessions: busy.length };
    const stamp = this.buildStamp;
    const mine = Boolean(stamp?.commit && stamp.sourcePath && sameFolder(stamp.sourcePath, project.path));
    const branches = await readGitBranches(project.path, project.productionBranch ?? null, mine ? (stamp?.commit ?? null) : null);
    if (!branches) return { ...emptyBranches(), canSwitch };
    const inService =
      branches.inService && mine && stamp
        ? { ...branches.inService, commitAt: stamp.commitAt, builtAt: stamp.builtAt, dirty: stamp.dirty }
        : null;
    return { ...branches, inService, canSwitch };
  }

  /** The branches after a write, and the branch of the project told to the console when it moved. */
  private async branchDone(project: ProjectRecord, movedTo: string | null): Promise<BranchOutcome> {
    if (movedTo) this.emit({ type: "project.updated", payload: { ...project, gitBranch: movedTo } });
    const branches = await this.branchesOf(project.id);
    return branches ? { ok: true, branches } : { ok: false, status: 404, error: "Project not found" };
  }

  /** Creates a branch and moves the folder on it. Null when the project is not there. */
  public async createProjectBranch(projectId: string, input: { name: string; from?: string }): Promise<BranchOutcome | null> {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    const name = input.name.trim();
    if (!isValidBranchName(name)) return { ok: false, status: 400, error: "Not a valid branch name" };
    // A local branch named like one of the remote could never be shown: the lists keep `origin/` for the remote.
    if (name.startsWith("origin/")) return { ok: false, status: 400, error: "Not a valid branch name" };
    if (this.busySessionsOf(project).length > 0) return { ok: false, status: 409, error: "Sessions are at work in this folder" };
    if (input.from) {
      const read = await readGitRefs(project.path);
      if (!read) return { ok: false, status: 400, error: "Not a git repository" };
      if (!read.refs.some((ref) => !ref.name.startsWith("origin/") && ref.name === input.from)) {
        return { ok: false, status: 400, error: "Unknown starting branch" };
      }
    }
    const done = await createGitBranch(project.path, name, input.from);
    if (!done.ok) return { ok: false, status: 502, error: done.error ?? "git refused" };
    return this.branchDone(project, name);
  }

  /** Moves the folder on a branch; a branch of the remote is followed, its local twin created. */
  public async switchProjectBranch(projectId: string, name: string): Promise<BranchOutcome | null> {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    if (!isValidBranchName(name.replace(/^origin\//, ""))) return { ok: false, status: 400, error: "Not a valid branch name" };
    if (this.busySessionsOf(project).length > 0) return { ok: false, status: 409, error: "Sessions are at work in this folder" };
    const read = await readGitRefs(project.path);
    if (!read) return { ok: false, status: 400, error: "Not a git repository" };
    const onRemote = read.refs.some((ref) => ref.name === name && ref.name.startsWith("origin/"));
    // A name of the remote that is not one of its branches (`origin/HEAD`) would make a local branch nobody lists.
    if (name.startsWith("origin/") && !onRemote) return { ok: false, status: 400, error: "Not a valid branch name" };
    const done = onRemote ? await trackGitBranch(project.path, name) : await switchGitBranch(project.path, name);
    if (!done.ok) return { ok: false, status: 502, error: done.error ?? "git refused" };
    return this.branchDone(project, onRemote ? name.replace(/^origin\//, "") : name);
  }

  /** Pushes a branch to `origin`, which then becomes the one it follows. */
  public async pushProjectBranch(projectId: string, name: string): Promise<BranchOutcome | null> {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    if (!isValidBranchName(name)) return { ok: false, status: 400, error: "Not a valid branch name" };
    const done = await pushGitBranch(project.path, name);
    if (!done.ok) return { ok: false, status: 502, error: done.error ?? "git refused" };
    return this.branchDone(project, null);
  }

  /** Deletes a local branch production already holds. The current one and the production one are protected. */
  public async deleteProjectBranch(projectId: string, name: string): Promise<BranchOutcome | null> {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    if (!isValidBranchName(name)) return { ok: false, status: 400, error: "Not a valid branch name" };
    const branches = await this.branchesOf(projectId);
    if (!branches) return null;
    if (!branches.isRepo) return { ok: false, status: 400, error: "Not a git repository" };
    // The reference of production is often the remote of the branch: the local row wears the mark.
    const row = branches.local.find((branch) => branch.name === name);
    if (name === branches.current || row?.isProduction) return { ok: false, status: 409, error: "This branch is protected" };
    if (!branches.merged.includes(name)) return { ok: false, status: 409, error: "Branch not merged into production" };
    const done = await deleteGitBranch(project.path, name);
    if (!done.ok) return { ok: false, status: 502, error: done.error ?? "git refused" };
    return this.branchDone(project, null);
  }

  /** Reads the remote again: its branches are then those of now. */
  public async fetchProjectBranches(projectId: string): Promise<BranchOutcome | null> {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    const done = await fetchGitRemote(project.path);
    if (!done.ok) return { ok: false, status: 502, error: done.error ?? "git refused" };
    return this.branchDone(project, null);
  }

  /**
   * What the owner sets on a project itself. Each key present is written; a value refused names
   * its key. Null when the project is not there. The plans that follow add their keys here.
   */
  public patchProject(
    projectId: string,
    patch: Record<string, unknown>,
  ): { ok: true; project: ProjectRecord } | { ok: false; error: string } | null {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    if ("productionBranch" in patch) {
      const value = patch.productionBranch;
      // A reference is a name or nothing: any other value is refused, never read as "nothing".
      const name = typeof value === "string" ? value.trim() : "";
      const valid = value === null || (typeof value === "string" && (name === "" || isValidBranchName(name)));
      if (!valid) return { ok: false, error: "productionBranch is not a branch name" };
      const updated = this.db.setProjectProductionBranch(projectId, name || null);
      if (!updated) return null;
      return { ok: true, project: updated };
    }
    return { ok: true, project };
  }
```

Above the class, with `emptyBranches`:

```ts
/** Whether two paths name the same folder, through the links of the file system. */
function sameFolder(a: string, b: string): boolean {
  try {
    return realpathSync(resolve(a)) === realpathSync(resolve(b));
  } catch {
    return a === b;
  }
}
```

Add to the imports of `orchestrator.ts`: `branchBusySessions, isValidBranchName` and the types `ProjectBranches, ProjectChangelog` (`@thinnytt/shared`); `createGitBranch, deleteGitBranch, fetchGitRemote, pushGitBranch, readGitBranches, readGitChangelog, readGitRefs, switchGitBranch, trackGitBranch` (`./git`); `realpathSync` (`node:fs`) and `resolve` (`node:path`) where missing.

- [ ] **Step 6: Add the routes**

In `packages/daemon/src/server.ts`, after the block of `POST .../report` that writes the file, and before any route that would match the same paths with a broader pattern:

```ts
  // What the owner sets on a project itself
  const projectPatchMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
  if (method === "PATCH" && projectPatchMatch) {
    const outcome = orchestrator.patchProject(decodeURIComponent(projectPatchMatch[1]!), await parseJsonBody(req));
    if (!outcome) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    if (!outcome.ok) {
      return jsonResponse(req, { error: outcome.error }, 400);
    }
    orchestrator.emit({ type: "project.updated", payload: outcome.project });
    return jsonResponse(req, { project: outcome.project });
  }

  // The commits of the branch of a project, as a changelog
  const projectChangelogMatch = pathname.match(/^\/api\/projects\/([^/]+)\/changelog$/);
  if (method === "GET" && projectChangelogMatch) {
    const changelog = await orchestrator.changelogOf(decodeURIComponent(projectChangelogMatch[1]!));
    if (!changelog) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    return jsonResponse(req, { changelog });
  }

  // The branches of a project: read, or a branch created
  const projectBranchesMatch = pathname.match(/^\/api\/projects\/([^/]+)\/branches$/);
  if (projectBranchesMatch && (method === "GET" || method === "POST")) {
    const id = decodeURIComponent(projectBranchesMatch[1]!);
    if (method === "GET") {
      const branches = await orchestrator.branchesOf(id);
      if (!branches) {
        return jsonResponse(req, { error: "Project not found" }, 404);
      }
      return jsonResponse(req, { branches });
    }
    const body = await parseJsonBody(req);
    return branchAnswer(
      req,
      await orchestrator.createProjectBranch(id, {
        name: typeof body.name === "string" ? body.name : "",
        from: typeof body.from === "string" ? body.from : undefined,
      }),
    );
  }

  // A branch switched to (or followed from the remote), pushed, the remote read again
  const branchActionMatch = pathname.match(/^\/api\/projects\/([^/]+)\/branches\/(switch|push|fetch)$/);
  if (method === "POST" && branchActionMatch) {
    const id = decodeURIComponent(branchActionMatch[1]!);
    const body = await parseJsonBody(req);
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const outcome =
      branchActionMatch[2] === "switch"
        ? await orchestrator.switchProjectBranch(id, name)
        : branchActionMatch[2] === "push"
          ? await orchestrator.pushProjectBranch(id, name)
          : await orchestrator.fetchProjectBranches(id);
    return branchAnswer(req, outcome);
  }

  // A local branch deleted
  const branchDeleteMatch = pathname.match(/^\/api\/projects\/([^/]+)\/branches\/([^/]+)$/);
  if (method === "DELETE" && branchDeleteMatch) {
    return branchAnswer(
      req,
      await orchestrator.deleteProjectBranch(decodeURIComponent(branchDeleteMatch[1]!), decodeURIComponent(branchDeleteMatch[2]!)),
    );
  }
```

Near the other helpers of the file, after `parseJsonBody`:

```ts
/** The answer of a write on the branches: the branches when it went, its code and reason when it did not. */
function branchAnswer(
  req: Request,
  outcome: { ok: true; branches: ProjectBranches } | { ok: false; status: 400 | 404 | 409 | 502; error: string } | null,
): Response {
  if (!outcome) return jsonResponse(req, { error: "Project not found" }, 404);
  if (outcome.ok) return jsonResponse(req, { branches: outcome.branches });
  return jsonResponse(req, { error: outcome.error }, outcome.status);
}
```

Add `ProjectBranches` to the import of `@thinnytt/shared` in `server.ts` where missing. `parseJsonBody` answers a record with unknown values: if it is typed otherwise, read it with `as Record<string, unknown>`.

- [ ] **Step 7: Refuse the writes from a phone**

In `packages/daemon/src/remote-access.ts`, in `isRemotePathAllowed`, before its last `return`:

```ts
  // The branches and the settings of a project are changed from the Mac alone.
  const projectWrite = pathname.match(/^\/api\/projects\/([^/]+)(\/.*)?$/);
  if (method !== "GET" && projectWrite && (projectWrite[2] === undefined || projectWrite[2]?.startsWith("/branches"))) {
    return false;
  }
```

In the test of the function, add:

```ts
  test("refuses the branches and the project itself from a phone, and leaves the other writes to it", () => {
    expect(isRemotePathAllowed("POST", "/api/projects/p1/branches")).toBe(false);
    expect(isRemotePathAllowed("POST", "/api/projects/p1/branches/switch")).toBe(false);
    expect(isRemotePathAllowed("DELETE", "/api/projects/p1/branches/feat%2Fx")).toBe(false);
    expect(isRemotePathAllowed("PATCH", "/api/projects/p1")).toBe(false);
    expect(isRemotePathAllowed("GET", "/api/projects/p1/branches")).toBe(true);
    expect(isRemotePathAllowed("POST", "/api/projects/p1/report")).toBe(true);
  });
```

(`PATCH /api/projects/:id/skills` is refused today by another rule or left as it is: the test above does not speak of it. Read the function before adding the block, and keep its existing refusals.)

- [ ] **Step 8: Run the tests**

Run: `bun test ./packages/daemon/tests/project-branches-routes.test.ts ./packages/daemon/tests/project-routes.test.ts ./packages/daemon/tests/git-branches.test.ts`
Expected: PASS (7 new in the routes file, the former ones untouched).
Run: the test file of `isRemotePathAllowed` found in Step 7.
Expected: PASS.
Run: `bun run typecheck`
Expected: clean.

---

### Task 7: The layout of a graph (pure)

**Files:**
- Create: `packages/ui/src/reportGraph.ts`
- Test: `packages/ui/tests/report-graph.test.ts` (create)

**Interfaces:**
- Produces: `GraphKind`, `GraphNode`, `GraphEdge`, `LaidNode`, `LaidEdge`, `LaidGraph`, `LayoutOptions`, `layoutGraph(nodes, edges, options?)`.

- [ ] **Step 1: Write the failing test**

Create `packages/ui/tests/report-graph.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { layoutGraph } from "../src/reportGraph";

const N = (id: string) => ({ id, label: id });
const E = (from: string, to: string) => ({ from, to });

describe("the layered layout of a graph", () => {
  test("places a module after every module it depends on, left to right", () => {
    const laid = layoutGraph([N("ui"), N("daemon"), N("shared")], [E("ui", "shared"), E("daemon", "shared"), E("daemon", "ui")]);
    const x = Object.fromEntries(laid.nodes.map((node) => [node.id, node.x]));
    expect(x.shared!).toBeGreaterThan(x.ui!);
    expect(x.ui!).toBeGreaterThan(x.daemon!);
    expect(laid.width).toBeGreaterThan(x.shared!);
  });

  test("keeps every box inside the drawing, and every edge of a chain pointing one way", () => {
    const nodes = Array.from({ length: 12 }, (_, index) => N(`n${index}`));
    const edges = nodes.slice(1).map((node, index) => E(`n${index}`, node.id));
    const laid = layoutGraph(nodes, edges, { direction: "TB" });
    expect(laid.nodes).toHaveLength(12);
    for (const node of laid.nodes) {
      expect(node.x).toBeGreaterThanOrEqual(0);
      expect(node.y).toBeGreaterThanOrEqual(0);
      expect(node.x + node.width).toBeLessThanOrEqual(laid.width);
      expect(node.y + node.height).toBeLessThanOrEqual(laid.height);
    }
    for (const edge of laid.edges) {
      expect(edge.fromPoint[1]).toBeLessThanOrEqual(edge.toPoint[1]);
    }
  });

  test("draws an edge that names a node nobody declared, as a node of its own", () => {
    const laid = layoutGraph([N("Adapter")], [{ from: "Adapter", to: "Omit", kind: "implements" }]);
    expect(laid.nodes.map((node) => node.id)).toEqual(["Adapter", "Omit"]);
    expect(laid.nodes[1]?.implicit).toBe(true);
  });

  test("does not turn in a circle", () => {
    const laid = layoutGraph([N("a"), N("b"), N("c")], [E("a", "b"), E("b", "c"), E("c", "a")]);
    expect(laid.nodes).toHaveLength(3);
    expect(laid.edges).toHaveLength(3);
  });

  test("answers nothing for nothing", () => {
    expect(layoutGraph([], [])).toEqual({ width: 0, height: 0, nodes: [], edges: [] });
  });

  // The two proofs the spec asks of the layout: no two boxes on each other, and every arrow joined to its boxes.
  test("never lays two boxes on each other, and joins every arrow to the border of its boxes", () => {
    const laid = layoutGraph([N("a"), N("b"), N("c"), N("d"), N("e")], [E("a", "b"), E("a", "c"), E("b", "d"), E("c", "d"), E("e", "d"), E("d", "a")]);
    for (const [index, first] of laid.nodes.entries()) {
      for (const second of laid.nodes.slice(index + 1)) {
        const apart =
          first.x + first.width <= second.x || second.x + second.width <= first.x || first.y + first.height <= second.y || second.y + second.height <= first.y;
        expect(apart).toBe(true);
      }
    }
    const box = Object.fromEntries(laid.nodes.map((node) => [node.id, node]));
    expect(laid.edges).toHaveLength(6);
    for (const edge of laid.edges) {
      const from = box[edge.from]!;
      const to = box[edge.to]!;
      // Left to right: an arrow leaves by the middle of the right side and enters by the middle of the left side.
      expect(edge.fromPoint).toEqual([from.x + from.width, from.y + from.height / 2]);
      expect(edge.toPoint).toEqual([to.x, to.y + to.height / 2]);
    }
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test ./packages/ui/tests/report-graph.test.ts`
Expected: FAIL (cannot find `../src/reportGraph`).

- [ ] **Step 3: Write the layout**

Create `packages/ui/src/reportGraph.ts`:

```ts
/**
 * The layered layout of a small graph, drawn in SVG by the console: layers by longest path, the
 * order inside a layer by barycenter, boxes never one on another. Pure: the component draws.
 */

export type GraphKind = "dep" | "extends" | "implements" | "reference";

export interface GraphNode {
  id: string;
  label: string;
  /** A second line under the label (a kind, a role). */
  sub?: string;
}

export interface GraphEdge {
  from: string;
  to: string;
  kind?: GraphKind;
  weight?: number;
}

export interface LaidNode {
  id: string;
  label: string;
  sub?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** True for a node an edge named without a declaration. */
  implicit: boolean;
}

export interface LaidEdge {
  from: string;
  to: string;
  kind: GraphKind;
  weight: number;
  fromPoint: [number, number];
  toPoint: [number, number];
}

export interface LaidGraph {
  width: number;
  height: number;
  nodes: LaidNode[];
  edges: LaidEdge[];
}

export interface LayoutOptions {
  direction?: "LR" | "TB";
  nodeWidth?: number;
  nodeHeight?: number;
  gapX?: number;
  gapY?: number;
  padding?: number;
}

const SWEEPS = 4;
const UNIT = "\u0001";

export function layoutGraph(nodes: readonly GraphNode[], edges: readonly GraphEdge[], options: LayoutOptions = {}): LaidGraph {
  const horizontal = (options.direction ?? "LR") === "LR";
  const nodeWidth = options.nodeWidth ?? 168;
  const nodeHeight = options.nodeHeight ?? 44;
  const gapX = options.gapX ?? 48;
  const gapY = options.gapY ?? 16;
  const padding = options.padding ?? 16;
  if (nodes.length === 0) return { width: 0, height: 0, nodes: [], edges: [] };

  // Every node an edge names is a node, declared or not.
  const known = new Map<string, GraphNode>();
  for (const node of nodes) if (!known.has(node.id)) known.set(node.id, node);
  const implicit = new Set<string>();
  for (const edge of edges) {
    for (const id of [edge.from, edge.to]) {
      if (!known.has(id)) {
        known.set(id, { id, label: id });
        implicit.add(id);
      }
    }
  }

  // One edge between two nodes, with the first kind it was given.
  const seen = new Set<string>();
  const kept: Array<{ from: string; to: string; kind: GraphKind; weight: number }> = [];
  for (const edge of edges) {
    const key = `${edge.from}${UNIT}${edge.to}`;
    if (seen.has(key) || edge.from === edge.to) continue;
    seen.add(key);
    kept.push({ from: edge.from, to: edge.to, kind: edge.kind ?? "dep", weight: edge.weight ?? 1 });
  }
  const targets = new Map<string, string[]>();
  const sources = new Map<string, string[]>();
  for (const edge of kept) {
    targets.set(edge.from, [...(targets.get(edge.from) ?? []), edge.to]);
    sources.set(edge.to, [...(sources.get(edge.to) ?? []), edge.from]);
  }

  // The edges that close a circle are set aside for the layering, and drawn all the same.
  const back = new Set<string>();
  const state = new Map<string, 1 | 2>();
  const visit = (id: string): void => {
    state.set(id, 1);
    for (const next of targets.get(id) ?? []) {
      if (state.get(next) === 1) back.add(`${id}${UNIT}${next}`);
      else if (!state.has(next)) visit(next);
    }
    state.set(id, 2);
  };
  for (const id of known.keys()) if (!state.has(id)) visit(id);

  // The layer of a node: one past the last of the nodes it comes from, longest path first.
  const layer = new Map<string, number>();
  const depth = (id: string): number => {
    const done = layer.get(id);
    if (done !== undefined) return done;
    layer.set(id, 0);
    let best = 0;
    for (const source of sources.get(id) ?? []) {
      if (back.has(`${source}${UNIT}${id}`)) continue;
      best = Math.max(best, depth(source) + 1);
    }
    layer.set(id, best);
    return best;
  };
  for (const id of known.keys()) depth(id);

  const count = Math.max(0, ...layer.values()) + 1;
  const layers: string[][] = Array.from({ length: count }, () => []);
  for (const id of known.keys()) layers[layer.get(id) ?? 0]!.push(id);

  // The order inside a layer: towards the average place of its neighbours, sweep after sweep.
  const place = new Map<string, number>();
  const remember = (): void => layers.forEach((row) => row.forEach((id, index) => place.set(id, index)));
  remember();
  for (let sweep = 0; sweep < SWEEPS; sweep += 1) {
    const forward = sweep % 2 === 0;
    for (let step = 0; step < layers.length; step += 1) {
      const row = layers[forward ? step : layers.length - 1 - step]!;
      const neighbours = (id: string): string[] => (forward ? sources.get(id) : targets.get(id)) ?? [];
      const scored = row
        .map((id) => {
          const places = neighbours(id).map((other) => place.get(other)).filter((value): value is number => value !== undefined);
          return { id, score: places.length > 0 ? places.reduce((sum, value) => sum + value, 0) / places.length : place.get(id) ?? 0 };
        })
        .sort((a, b) => a.score - b.score);
      row.splice(0, row.length, ...scored.map((item) => item.id));
      remember();
    }
  }

  // The places: each layer centred across the drawing.
  const alongStep = (horizontal ? nodeWidth : nodeHeight) + (horizontal ? gapX : gapY);
  const acrossStep = (horizontal ? nodeHeight : nodeWidth) + (horizontal ? gapY : gapX);
  const spanOf = (length: number): number => length * (horizontal ? nodeHeight : nodeWidth) + Math.max(0, length - 1) * (horizontal ? gapY : gapX);
  const across = Math.max(1, ...layers.map((row) => row.length));
  const laidNodes: LaidNode[] = [];
  layers.forEach((row, index) => {
    const start = (spanOf(across) - spanOf(row.length)) / 2;
    row.forEach((id, rank) => {
      const node = known.get(id)!;
      const offset = padding + start + rank * acrossStep;
      const line = padding + index * alongStep;
      laidNodes.push({
        id,
        label: node.label,
        sub: node.sub,
        implicit: implicit.has(id),
        x: horizontal ? line : offset,
        y: horizontal ? offset : line,
        width: nodeWidth,
        height: nodeHeight,
      });
    });
  });
  const size = {
    width: padding * 2 + (horizontal ? layers.length * nodeWidth + Math.max(0, layers.length - 1) * gapX : spanOf(across)),
    height: padding * 2 + (horizontal ? spanOf(across) : layers.length * nodeHeight + Math.max(0, layers.length - 1) * gapY),
  };

  const box = new Map(laidNodes.map((node) => [node.id, node]));
  const laidEdges: LaidEdge[] = kept.map((edge) => {
    const from = box.get(edge.from)!;
    const to = box.get(edge.to)!;
    return {
      from: edge.from,
      to: edge.to,
      kind: edge.kind,
      weight: edge.weight,
      fromPoint: horizontal ? [from.x + from.width, from.y + from.height / 2] : [from.x + from.width / 2, from.y + from.height],
      toPoint: horizontal ? [to.x, to.y + to.height / 2] : [to.x + to.width / 2, to.y],
    };
  });

  return { width: size.width, height: size.height, nodes: laidNodes, edges: laidEdges };
}
```

- [ ] **Step 4: Run the test**

Run: `bun test ./packages/ui/tests/report-graph.test.ts`
Expected: PASS (6 tests).

---

### Task 8: The graph and the tree drawn

**Files:**
- Create: `packages/ui/src/components/report/LayeredGraph.tsx`, `ReportTree.tsx`
- Modify: `packages/ui/src/console.css` (a block at the end), `packages/ui/src/i18n.ts` (four keys)
- Test: `packages/ui/tests/report-graph-view.test.tsx` (create)

**Interfaces:**
- Consumes: `layoutGraph` (Task 7).
- Produces: `LayeredGraph` (`nodes`, `edges`, `direction?`, `ariaLabel`, `dependsOnText`, `usedByText`); `ReportTree` (`node`, `openDepth?`); `holds(node)`.

- [ ] **Step 1: Write the failing test**

Create `packages/ui/tests/report-graph-view.test.tsx`:

```tsx
import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReportTreeNode } from "@thinnytt/shared";
import { LangProvider } from "../src/i18n";
import { LayeredGraph } from "../src/components/report/LayeredGraph";
import { ReportTree } from "../src/components/report/ReportTree";

const render = (element: ReactElement) => renderToStaticMarkup(createElement(LangProvider, { lang: "fr" }, element));

describe("the layered graph, drawn", () => {
  test("draws a box by node and a path by edge, and names the graph", () => {
    const html = render(
      createElement(LayeredGraph, {
        nodes: [{ id: "ui", label: "packages/ui" }, { id: "shared", label: "packages/shared" }],
        edges: [{ from: "ui", to: "shared", weight: 3 }],
        ariaLabel: "Dépendances",
        dependsOnText: (names) => `Dépend de : ${names.join(", ")}`,
        usedByText: (names) => `Utilisé par : ${names.join(", ")}`,
      }),
    );
    expect(html).toContain('role="img"');
    expect(html).toContain("Dépendances");
    expect(html.match(/class="graph-node/g)?.length).toBe(2);
    expect(html.match(/class="graph-edge/g)?.length).toBe(1);
    expect(html).toContain("packages/shared");
  });
});

describe("the tree of the folder", () => {
  test("shows two levels open, and the third folded with what it holds", () => {
    const tree: ReportTreeNode = {
      name: ".",
      kind: "dir",
      children: [
        { name: "src", kind: "dir", children: [{ name: "deep", kind: "dir", more: 3, children: [{ name: "leaf.ts", kind: "file" }] }] },
        { name: "README.md", kind: "file" },
      ],
    };
    const html = render(createElement(ReportTree, { node: tree }));
    expect(html).toContain("README.md");
    expect(html).toContain("5 élément(s)");
    expect(html.match(/aria-expanded="true"/g)?.length).toBe(1);
    expect(html.match(/aria-expanded="false"/g)?.length).toBe(1);
  });
});
```

(`deep` holds `leaf.ts` and three more entries: four. The "5 élément(s)" the assertion reads is the count shown for `src`.)

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test ./packages/ui/tests/report-graph-view.test.tsx`
Expected: FAIL (cannot find the components).

- [ ] **Step 3: Write the component of the graph**

Create `packages/ui/src/components/report/LayeredGraph.tsx`:

```tsx
import React, { useId, useState } from "react";
import { layoutGraph, type GraphEdge, type GraphNode, type LaidEdge } from "../../reportGraph";

export interface LayeredGraphProps {
  nodes: readonly GraphNode[];
  edges: readonly GraphEdge[];
  direction?: "LR" | "TB";
  ariaLabel: string;
  /** The line under the drawing for the node that has the focus: what it depends on, what depends on it. */
  dependsOnText: (names: readonly string[]) => string;
  usedByText: (names: readonly string[]) => string;
}

/** Characters a line of a label holds: the box is 168 px wide, in monospace of 12 px. */
const LINE_CHARS = 21;
/** The two ends of an edge, as the drawing joins them. */
const keyOf = (edge: { from: string; to: string }): string => `${edge.from}\u0001${edge.to}`;

/** Splits a label in two lines at the most; a longer one is cut and keeps its whole name in a title. */
function labelLines(label: string): string[] {
  if (label.length <= LINE_CHARS) return [label];
  const rest = label.slice(LINE_CHARS);
  return [label.slice(0, LINE_CHARS), rest.length > LINE_CHARS ? `${rest.slice(0, LINE_CHARS - 1)}…` : rest];
}

/** The two handles of the curve between two boxes: each leaves its box straight. */
function handles(edge: LaidEdge, horizontal: boolean): string {
  if (horizontal) {
    const mid = (edge.fromPoint[0] + edge.toPoint[0]) / 2;
    return `${mid} ${edge.fromPoint[1]}, ${mid} ${edge.toPoint[1]},`;
  }
  const mid = (edge.fromPoint[1] + edge.toPoint[1]) / 2;
  return `${edge.fromPoint[0]} ${mid}, ${edge.toPoint[0]} ${mid},`;
}

/** A small graph drawn in layers: a box by node, a curve by edge. Nothing is loaded, nothing moves. */
export const LayeredGraph: React.FC<LayeredGraphProps> = ({ nodes, edges, direction = "LR", ariaLabel, dependsOnText, usedByText }) => {
  const marker = useId().replace(/[^A-Za-z0-9]/g, "");
  const [focus, setFocus] = useState<string | null>(null);
  const horizontal = direction === "LR";
  const laid = layoutGraph(nodes, edges, { direction });
  const touching = new Set<string>();
  if (focus) {
    for (const edge of laid.edges) if (edge.from === focus || edge.to === focus) touching.add(keyOf(edge));
  }
  const labelOf = new Map(laid.nodes.map((node) => [node.id, node.label]));
  const dependsOn = laid.edges.filter((edge) => edge.from === focus).map((edge) => labelOf.get(edge.to) ?? edge.to);
  const usedBy = laid.edges.filter((edge) => edge.to === focus).map((edge) => labelOf.get(edge.from) ?? edge.from);

  return (
    <div className="graph">
      <div className="graph-wrap">
        <svg className="graph-svg" viewBox={`0 0 ${laid.width} ${laid.height}`} role="img" aria-label={ariaLabel}>
          <defs>
            <marker id={`${marker}-arrow`} className="graph-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" />
            </marker>
          </defs>
          {laid.edges.map((edge) => {
            const dim = focus !== null && !touching.has(keyOf(edge));
            return (
              <path
                key={keyOf(edge)}
                className={`graph-edge is-${edge.kind}${dim ? " is-dim" : ""}`}
                style={{ strokeWidth: edge.kind === "dep" ? Math.min(4, edge.weight) : 1 }}
                markerEnd={edge.kind === "reference" ? undefined : `url(#${marker}-arrow)`}
                d={`M ${edge.fromPoint[0]} ${edge.fromPoint[1]} C ${handles(edge, horizontal)} ${edge.toPoint[0]} ${edge.toPoint[1]}`}
              />
            );
          })}
          {laid.nodes.map((node) => {
            const lines = labelLines(node.label);
            return (
              <g
                key={node.id}
                className={`graph-node${node.implicit ? " is-implicit" : ""}${focus === node.id ? " is-focus" : ""}`}
                role="button"
                tabIndex={0}
                aria-label={node.label}
                onMouseEnter={() => setFocus(node.id)}
                onMouseLeave={() => setFocus(null)}
                onFocus={() => setFocus(node.id)}
                onBlur={() => setFocus(null)}
                onClick={() => setFocus((current) => (current === node.id ? null : node.id))}
              >
                <title>{node.label}</title>
                <rect x={node.x} y={node.y} width={node.width} height={node.height} rx={8} ry={8} />
                {lines.map((line, index) => (
                  <text key={index} x={node.x + 12} y={node.y + 19 + index * 15}>
                    {line}
                  </text>
                ))}
                {node.sub && node.label.length <= LINE_CHARS ? (
                  <text className="graph-sub" x={node.x + 12} y={node.y + node.height - 7}>
                    {node.sub}
                  </text>
                ) : null}
              </g>
            );
          })}
        </svg>
      </div>
      {focus && (dependsOn.length > 0 || usedBy.length > 0) ? (
        <p className="graph-line">
          {[dependsOnText(dependsOn), usedByText(usedBy)].filter(Boolean).join(" · ")}
        </p>
      ) : null}
    </div>
  );
};
```

The condition on the `sub` line keeps a box whose label takes two lines from carrying a third: its kind is then read in the table under the drawing.

- [ ] **Step 4: Write the tree**

Create `packages/ui/src/components/report/ReportTree.tsx`:

```tsx
import React, { useState } from "react";
import type { ReportTreeNode } from "@thinnytt/shared";
import { useT } from "../../i18n";

/** What a folder holds, files and folders together, the entries its cap left out included. */
export const holds = (node: ReportTreeNode): number =>
  (node.children ?? []).reduce((sum, child) => sum + 1 + holds(child), 0) + (node.more ?? 0);

export interface ReportTreeProps {
  node: ReportTreeNode;
  /** Folders shown open from this node. Two at the root. */
  openDepth?: number;
}

/** The folder of a project as a tree: folders open two levels, each says what it holds. */
export const ReportTree: React.FC<ReportTreeProps> = ({ node, openDepth = 2 }) => {
  const t = useT();
  return (
    <ul className="rtree">
      {(node.children ?? []).map((child) =>
        child.kind === "file" ? (
          <li key={child.name} className="rtree-file">
            {child.name}
          </li>
        ) : (
          <TreeFolder key={child.name} node={child} openDepth={openDepth - 1} />
        ),
      )}
      {node.more ? <li className="rtree-more">{t("reportTreeMore", { n: node.more })}</li> : null}
    </ul>
  );
};

const TreeFolder: React.FC<{ node: ReportTreeNode; openDepth: number }> = ({ node, openDepth }) => {
  const t = useT();
  const [open, setOpen] = useState(openDepth > 0);
  return (
    <li className="rtree-dir">
      <button type="button" className="rtree-toggle" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <span className="rtree-name">{node.name}/</span>
        <span className="rtree-count">{t("reportTreeCount", { n: holds(node) })}</span>
      </button>
      {open ? <ReportTree node={node} openDepth={openDepth} /> : null}
    </li>
  );
};
```

- [ ] **Step 5: The strings and the styles**

In `packages/ui/src/i18n.ts`, `dict.fr` after `journalUnavailable` (line 388):

```ts
    reportDependsOn: "Dépend de : {names}",
    reportUsedBy: "Utilisé par : {names}",
    reportTreeCount: "{n} élément(s)",
    reportTreeMore: "et {n} autre(s)",
```

`dict.en` after `journalUnavailable` (line 1241):

```ts
    reportDependsOn: "Depends on: {names}",
    reportUsedBy: "Used by: {names}",
    reportTreeCount: "{n} item(s)",
    reportTreeMore: "and {n} more",
```

Append to `packages/ui/src/console.css`:

```css
/* ============ The report of a project, drawn: the graph and the tree ============ */
.graph { display: flex; flex-direction: column; gap: var(--sp-2); }
.graph-wrap {
  overflow: auto;
  border: 1px solid var(--console-line);
  border-radius: var(--radius-lg);
  background: var(--console-ground);
  max-height: 520px;
}
.graph-svg { display: block; width: 100%; min-width: 480px; }
.graph-node rect { fill: var(--console-strip); stroke: var(--console-line-strong); stroke-width: 1; }
.graph-node text { fill: var(--console-text); font-family: var(--font-mono); font-size: var(--fs-12); }
.graph-node .graph-sub { fill: var(--console-text-faint); font-size: var(--fs-11); }
.graph-node.is-implicit rect { stroke: var(--console-line); stroke-dasharray: 4 4; }
.graph-node:focus rect,
.graph-node.is-focus rect { stroke: var(--signal-yellow); }
.graph-edge { fill: none; stroke: var(--console-text-faint); stroke-width: 1; transition: opacity var(--speed) var(--ease); }
.graph-edge.is-implements { stroke-dasharray: 6 4; }
.graph-edge.is-dim { opacity: 0.25; }
.graph-arrow { fill: var(--console-text-faint); }
.graph-line { margin: 0; font-size: var(--fs-12); color: var(--console-text-muted); }
.rtree { list-style: none; margin: 0; padding-left: var(--sp-4); }
.rtree-dir > .rtree { padding-left: var(--sp-4); }
.rtree-toggle {
  display: flex;
  gap: var(--sp-2);
  align-items: baseline;
  padding: var(--sp-1) 0;
  background: transparent;
  border: 0;
  color: var(--console-text);
  cursor: pointer;
}
.rtree-toggle:hover { background: var(--console-strip); }
.rtree-name { font-family: var(--font-mono); font-size: var(--fs-12); font-weight: 600; }
.rtree-count { font-size: var(--fs-11); color: var(--console-text-faint); }
.rtree-file { padding: var(--sp-1) 0; font-family: var(--font-mono); font-size: var(--fs-12); color: var(--console-text-muted); }
.rtree-more { padding: var(--sp-1) 0; font-size: var(--fs-12); color: var(--console-text-faint); }
```

`--signal-yellow` stands for the token of the yellow of the console: write the name `console.css` holds.

- [ ] **Step 6: Run the tests**

Run: `bun test ./packages/ui/tests/report-graph-view.test.tsx ./packages/ui/tests/design-system.test.ts`
Expected: PASS.

---

### Task 9: The tabs of a project, and the tab Rapport

**Files:**
- Create: `packages/ui/src/projectTabs.ts`, `useProjectRead.ts`, `reportRules.ts`, `packages/ui/src/components/report/ProjectTabBar.tsx`, `ProjectTabBody.tsx`, `ReportTab.tsx`, `ProjectSummary.tsx`, `SchemaView.tsx`, `ChangelogView.tsx`
- Modify: `packages/ui/src/components/report/LayeredGraph.tsx` (the line under a focused module: Step 0), `packages/ui/src/components/ProjectView.tsx`, `SimpleProjects.tsx`, `packages/ui/src/App.tsx` (near line 1050), `api.ts` (after `regenerateProjectReport`), `i18n.ts`, `nodStrings.ts`, `console.css`
- Delete: `packages/ui/src/components/ProjectInspect.tsx`, `packages/ui/src/useProjectInspection.ts`
- Test: `packages/ui/tests/project-tabs.test.tsx`, `report-rules.test.ts`, `changelog-view.test.tsx` (create); `packages/ui/tests/project-journal-view.test.tsx` (its builder of the props of `SimpleProjects` gains `refreshKey: 0`)

**Interfaces:**
- Consumes: `LayeredGraph`, `ReportTree` (Task 8).
- Produces: `ProjectTab`, `PROJECT_TABS`, `tabForProject(last, projectId)`; `ProjectTabBar` (`tab`, `onChange`, `showSessions?`); `ProjectTabBody` (`tab`, `project`, `refreshKey`, `journal`, `journalError`, `onSelectSession`, `onShowAllSessions?`); `useProjectRead<T>(projectId, refreshKey, fetcher, options?)` answering `{ data, error, again }`; `commitBucket`, `visibleCommits`, `groupCommitsByDay`, `CommitFilter`, `CommitDay`; `api.getProjectReport`, `api.getProjectChangelog`; `ReportTab` (`project`, `refreshKey`).

- [ ] **Step 0: A correction of Task 8, found by its review**

The line under a focused module joins what it depends on and what uses it. A module that depends on nothing, or that nothing uses, gave a bare "Dépend de :  · Utilisé par : a, b" (a label with nothing after it, and the dot of the join); a module alone gave two empty labels. In `packages/ui/src/components/report/LayeredGraph.tsx`, the end of the component becomes:

```tsx
      {focus && (dependsOn.length > 0 || usedBy.length > 0) ? (
        <p className="graph-line">
          {[dependsOnText(dependsOn), usedByText(usedBy)].filter(Boolean).join(" · ")}
        </p>
      ) : null}
```

Run: `bun test --timeout 20000 ./packages/ui/tests/report-graph-view.test.tsx`
Expected: PASS (2 tests, unchanged: the line appears on focus alone, which a server rendering never sets).

- [ ] **Step 1: Write the failing tests**

Create `packages/ui/tests/project-tabs.test.tsx`:

```tsx
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LangProvider } from "../src/i18n";
import { ProjectTabBar } from "../src/components/report/ProjectTabBar";
import { PROJECT_TABS, tabForProject } from "../src/projectTabs";

describe("the tabs of a project", () => {
  test("are six in the Expert, five in the Simple", () => {
    expect(PROJECT_TABS).toEqual(["journal", "report", "actions", "team", "context", "sessions"]);
    const expert = renderToStaticMarkup(createElement(LangProvider, { lang: "fr" }, createElement(ProjectTabBar, { tab: "journal", onChange: () => undefined })));
    expect(expert.match(/class="seg-btn/g)?.length).toBe(6);
    const simple = renderToStaticMarkup(createElement(LangProvider, { lang: "en" }, createElement(ProjectTabBar, { tab: "report", onChange: () => undefined, showSessions: false })));
    expect(simple.match(/class="seg-btn/g)?.length).toBe(5);
    expect(simple).toContain("Report");
  });

  test("come back to the journal when the project changed under them", () => {
    expect(tabForProject({ id: "a", tab: "report" }, "a")).toBe("report");
    expect(tabForProject({ id: "a", tab: "report" }, "b")).toBe("journal");
  });
});
```

Create `packages/ui/tests/report-rules.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import type { ChangelogCommit } from "@thinnytt/shared";
import { commitBucket, groupCommitsByDay, visibleCommits } from "../src/reportRules";

const commit = (short: string, at: string, extra: Partial<ChangelogCommit> = {}): ChangelogCommit => ({
  hash: short.padEnd(7, "0"), short, subject: short, rawSubject: short, type: null, scope: null, breaking: false,
  author: "Ada", at, body: "", merge: false, unpushed: false, toShip: false, ...extra,
});

describe("the commits of the changelog, grouped and filtered", () => {
  const now = Date.parse("2026-12-16T15:00:00.000Z");
  const commits = [
    commit("today", "2026-12-16T09:00:00.000Z", { type: "feat", toShip: true }),
    commit("merged", "2026-12-16T08:00:00.000Z", { merge: true }),
    commit("yester", "2026-12-15T09:00:00.000Z", { type: "fix" }),
    commit("old", "2026-12-01T09:00:00.000Z"),
  ];

  test("group by day, the newest first, today and yesterday in words", () => {
    const groups = groupCommitsByDay(commits, "en", now);
    expect(groups.map((group) => group.label)).toEqual(["Today", "Yesterday", "December 1, 2026"]);
    expect(groups[0]?.commits.map((entry) => entry.short)).toEqual(["today", "merged"]);
    expect(groupCommitsByDay(commits, "fr", now).map((group) => group.label)).toEqual(["Aujourd'hui", "Hier", "1 décembre 2026"]);
  });

  test("hide the merges unless asked, keep the type asked for, and keep what is left to ship alone when asked", () => {
    expect(commitBucket(commit("a", "2026-12-16T09:00:00.000Z", { type: "chore" }))).toBe("other");
    expect(visibleCommits(commits, "all", false).map((entry) => entry.short)).toEqual(["today", "yester", "old"]);
    expect(visibleCommits(commits, "feat", false).map((entry) => entry.short)).toEqual(["today"]);
    expect(visibleCommits(commits, "other", true).map((entry) => entry.short)).toEqual(["merged", "old"]);
    expect(visibleCommits(commits, "all", false, true).map((entry) => entry.short)).toEqual(["today"]);
  });
});
```

Create `packages/ui/tests/changelog-view.test.tsx`:

```tsx
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ChangelogCommit, ProjectChangelog } from "@thinnytt/shared";
import { LangProvider } from "../src/i18n";
import { ChangelogView } from "../src/components/report/ChangelogView";

const entry = (short: string, subject: string, extra: Partial<ChangelogCommit> = {}): ChangelogCommit => ({
  hash: short.padEnd(7, "0"), short, subject, rawSubject: `feat: ${subject}`, type: "feat", scope: null, breaking: false,
  author: "Ada", at: "2026-12-16T09:00:00.000Z", body: "", merge: false, unpushed: false, toShip: true, ...extra,
});

const changelog: ProjectChangelog = {
  isRepo: true,
  branch: "feat/x",
  head: null,
  production: { ref: "origin/main", source: "main", head: null },
  upstream: "origin/feat/x",
  toShip: 2,
  behind: 0,
  unpushed: 1,
  diff: null,
  total: 2,
  commits: [entry("a1b2c3d", "add a tab", { unpushed: true }), entry("d4e5f6a", "stop the leak", { type: "fix", toShip: false })],
};

const render = (lang: "fr" | "en", data: ProjectChangelog | null) =>
  renderToStaticMarkup(createElement(LangProvider, { lang }, createElement(ChangelogView, { changelog: data, error: null }))).replaceAll("&#x27;", "'");

describe("the changelog of a project", () => {
  test("says what is left to ship and what is not pushed, then the commits by type", () => {
    const html = render("fr", changelog);
    expect(html).toContain("2 à mettre en production");
    expect(html).toContain("1 non poussé");
    expect(html).toContain("Ajout");
    expect(html).toContain("Correction");
    expect(html).toContain("add a tab");
    expect(html.match(/non poussé/g)?.length).toBe(2);
  });
  test("says when the folder holds no repository, and says nothing before the first answer", () => {
    expect(render("en", { ...changelog, isRepo: false })).toContain("not a git repository");
    expect(render("en", null)).not.toContain("not a git repository");
  });

  test("says when the changelog could not be read, and keeps the reason", () => {
    const html = renderToStaticMarkup(createElement(LangProvider, { lang: "en" }, createElement(ChangelogView, { changelog: null, error: "offline" }))).replaceAll("&#x27;", "'");
    expect(html).toContain("The changelog could not be read.");
    expect(html).toContain("offline");
  });
});
```

The last two lines read: without a repository the section says so; without an answer it says nothing yet (the read is in flight, the former answer stays).

- [ ] **Step 2: Run the tests to verify they fail**

Run: `bun test ./packages/ui/tests/project-tabs.test.tsx ./packages/ui/tests/report-rules.test.ts ./packages/ui/tests/changelog-view.test.tsx`
Expected: FAIL (the modules do not exist).

- [ ] **Step 3: Write the pure parts**

Create `packages/ui/src/projectTabs.ts`:

```ts
import type { TKey } from "./i18n";

/** The tabs of a project, in their order. `sessions` is shown in the Expert alone. */
export type ProjectTab = "journal" | "report" | "actions" | "team" | "context" | "sessions";
export const PROJECT_TABS: readonly ProjectTab[] = ["journal", "report", "actions", "team", "context", "sessions"];

export const TAB_KEYS = {
  journal: "projectJournalTab",
  report: "projectReportTab",
  actions: "projectActionsTab",
  team: "projectTeamTab",
  context: "projectContextTab",
  sessions: "projectSessionsTab",
} as const satisfies Record<ProjectTab, TKey>;

/** The tab to show: the one chosen while the project stayed, the journal again when it changed. */
export function tabForProject(last: { id: string; tab: ProjectTab }, projectId: string): ProjectTab {
  return last.id === projectId ? last.tab : "journal";
}
```

Create `packages/ui/src/useProjectRead.ts`:

```ts
import { useCallback, useEffect, useRef, useState } from "react";

export interface ProjectRead<T> {
  /** The last answer; null before the first one. The one shown stays while it is read again. */
  data: T | null;
  error: string | null;
  /** Reads again now. */
  again: () => void;
}

/**
 * One reading for the tab of a project that is shown: on its opening, each time `refreshKey`
 * moves (at most once in `minIntervalMs`, the rest on a trailing read), and on `again()`. Another
 * project, or no project, starts with a clean slate.
 */
export function useProjectRead<T>(
  projectId: string | null,
  refreshKey: number,
  fetcher: (id: string) => Promise<T>,
  options: { minIntervalMs?: number } = {},
): ProjectRead<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [bump, setBump] = useState(0);
  const lastAt = useRef(0);
  // `again()` is an explicit ask, never delayed by the interval. The mark goes when an answer
  // lands, not when the effect runs (React runs it twice in development).
  const asked = useRef(false);
  const again = useCallback(() => {
    asked.current = true;
    setBump((value) => value + 1);
  }, []);
  const minIntervalMs = options.minIntervalMs ?? 0;

  useEffect(() => {
    if (!projectId) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      lastAt.current = Date.now();
      fetcher(projectId).then(
        (value) => {
          if (!current) return;
          setData(value);
          setError(null);
          asked.current = false;
        },
        (err) => {
          asked.current = false;
          if (current) setError(err instanceof Error ? err.message : String(err));
        },
      );
    };
    const wait = asked.current ? 0 : minIntervalMs - (Date.now() - lastAt.current);
    if (wait > 0) timer = setTimeout(read, wait);
    else read();
    return () => {
      current = false;
      if (timer) clearTimeout(timer);
    };
  }, [projectId, refreshKey, bump, fetcher, minIntervalMs]);

  return { data, error, again };
}
```

The data is not cleared when the project changes on purpose: `tabForProject` sends back to the journal, and a tab is a component of its own, mounted for the project it reads. If a tab stays mounted across two projects, give it a `key={project.id}`.

Create `packages/ui/src/reportRules.ts`:

```ts
import type { ChangelogCommit } from "@thinnytt/shared";
import type { UiLang } from "./i18n";

/** The chips of the changelog. `other` holds the commits without a type and the minor types, the merges apart. */
export type CommitFilter = "all" | "feat" | "fix" | "docs" | "refactor" | "test" | "other";

const MINOR_TYPES = new Set(["chore", "perf", "build", "ci", "style", "revert"]);

/** The chip a commit answers to. */
export function commitBucket(commit: ChangelogCommit): CommitFilter {
  if (commit.type === null || MINOR_TYPES.has(commit.type)) return "other";
  // A type the set above did not hold is one of the major types the filter names.
  return commit.type as CommitFilter;
}

/** The commits a filter, the merges and the ship filter leave: the list is never reordered. */
export function visibleCommits(commits: readonly ChangelogCommit[], filter: CommitFilter, showMerges: boolean, toShipOnly = false): ChangelogCommit[] {
  return commits.filter((commit) => (showMerges || !commit.merge) && (filter === "all" || commitBucket(commit) === filter) && (!toShipOnly || commit.toShip));
}

export interface CommitDay {
  /** A day in words: Today, Yesterday, or its date. */
  label: string;
  commits: ChangelogCommit[];
}

const dayOf = (iso: string): string => new Date(iso).toISOString().slice(0, 10);

/** The commits by day, the newest first. `nowMs` is the clock of the page; the days are read in UTC. */
export function groupCommitsByDay(commits: readonly ChangelogCommit[], lang: UiLang, nowMs: number): CommitDay[] {
  const today = dayOf(new Date(nowMs).toISOString());
  const yesterday = dayOf(new Date(nowMs - 24 * 60 * 60 * 1000).toISOString());
  const days: CommitDay[] = [];
  for (const commit of commits) {
    const day = dayOf(commit.at);
    const last = days.at(-1);
    if (last && dayOf(last.commits[0]!.at) === day) last.commits.push(commit);
    else days.push({ label: lang === "fr" ? dayLabelFr(day, today, yesterday) : dayLabelEn(day, today, yesterday), commits: [commit] });
  }
  return days;
}

function dayLabelFr(day: string, today: string, yesterday: string): string {
  if (day === today) return "Aujourd'hui";
  if (day === yesterday) return "Hier";
  return new Date(`${day}T12:00:00.000Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

function dayLabelEn(day: string, today: string, yesterday: string): string {
  if (day === today) return "Today";
  if (day === yesterday) return "Yesterday";
  return new Date(`${day}T12:00:00.000Z`).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}
```

- [ ] **Step 4: The client functions and the strings**

In `packages/ui/src/api.ts`, after `regenerateProjectReport` (near line 539), with `ProjectChangelog, ProjectReportView` added to its import of `@thinnytt/shared`:

```ts
  /** The report of one project as the console draws it: built from its folder now. */
  async getProjectReport(id: string): Promise<{ report: ProjectReportView }> {
    return requestJson<{ report: ProjectReportView }>(`/api/projects/${encodeURIComponent(id)}/report`);
  },

  /** The commits of the branch of one project, as a changelog. */
  async getProjectChangelog(id: string): Promise<{ changelog: ProjectChangelog }> {
    return requestJson<{ changelog: ProjectChangelog }>(`/api/projects/${encodeURIComponent(id)}/changelog`);
  },
```

In `packages/ui/src/i18n.ts`, two existing lines change: `dict.en` line 1203 `projectJournalTab: "Changelog"` becomes `"Journal"`, and `dict.en` line 1241 `journalUnavailable` becomes `"The journal could not be read."`. In `dict.fr` (after line 388) and `dict.en` (after line 1241), the keys of Task 8, then these:

| key | fr | en |
|---|---|---|
| `projectReportTab` | Rapport | Report |
| `projectActionsTab` | Actions | Actions |
| `projectTeamTab` | Compétences et agents | Skills and agents |
| `projectContextTab` | Contexte | Context |
| `reportSubSchema` | Schéma | Schema |
| `reportSubChangelog` | Changelog | Changelog |
| `reportSubBranches` | Branches | Branches |
| `reportUpToDate` | à jour | up to date |
| `reportStale` | antérieur à l'état du dossier | older than the folder |
| `reportRefresh` | Actualiser | Refresh |
| `reportFileLabel` | Fichier | File |
| `reportUnavailable` | Le rapport n'a pas pu être lu. | The report could not be read. |
| `reportModulesHead` | Dépendances entre modules | Dependencies between modules |
| `reportNoModules` | Aucun module détecté. | No module detected. |
| `reportOneModule` | Un seul module détecté : rien à relier. | One module detected: nothing to link. |
| `reportStackHead` | Stack détectée | Detected stack |
| `reportLanguagesHead` | Langages | Languages |
| `reportToolsHead` | Frameworks et outils | Frameworks and tools |
| `reportKindLabel` | Type | Type |
| `reportFileCount` | {n} fichiers | {n} files |
| `reportNone` | Aucun. | None. |
| `reportCapped` | L'analyse s'est arrêtée à {n} fichiers : ces chiffres ne couvrent pas tout le dossier. | The analysis stopped at {n} files: these figures do not cover the whole folder. |
| `reportTreeHead` | Arborescence | Tree |
| `reportEntitiesHead` | Entités | Entities |
| `reportEntitiesCount` | {entities} entités, {relations} relations | {entities} entities, {relations} relations |
| `reportEntitySearch` | Chercher une entité | Search an entity |
| `reportKindAll` | Tout | All |
| `reportKindClass` | classe | class |
| `reportKindInterface` | interface | interface |
| `reportKindType` | type | type |
| `reportKindEnum` | énumération | enum |
| `reportKindStruct` | structure | struct |
| `reportKindProtocol` | protocole | protocol |
| `reportKindTable` | table | table |
| `changelogToShipOne` | à mettre en production | to ship |
| `changelogNotPushed` | non poussé | not pushed |
| `changelogNoCommits` | Aucun commit sur cette branche. | No commit on this branch. |
| `changelogCommits` | {n} commits | {n} commits |
| `changelogBranch` | Branche | Branch |
| `changelogProduction` | Production | Production |
| `changelogProductionNone` | Aucune branche de production | No production branch |
| `changelogChooseProduction` | En choisir une | Choose one |
| `changelogToShip` | {n} à mettre en production | {n} to ship |
| `changelogBehind` | la production a {n} commit(s) d'avance | production is {n} commit(s) ahead |
| `changelogUnpushed` | {n} non poussé(s) | {n} not pushed |
| `changelogMore` | et {n} autre(s) | and {n} more |
| `changelogMergesHidden` | {n} fusion(s) masquée(s) | {n} merge(s) hidden |
| `changelogMergesShown` | Masquer les {n} fusion(s) | Hide the {n} merge(s) |
| `changelogFilterOther` | Autres | Other |
| `commitTypeFeat` | Ajout | Added |
| `commitTypeFix` | Correction | Fixed |
| `commitTypeDocs` | Documentation | Documentation |
| `commitTypeRefactor` | Refonte | Refactor |
| `commitTypeTest` | Tests | Tests |
| `commitTypeChore` | Maintenance | Maintenance |
| `commitTypePerf` | Performances | Performance |
| `commitTypeBuild` | Intégration | Build |
| `commitTypeCi` | Intégration | CI |
| `commitTypeStyle` | Style | Style |
| `commitTypeRevert` | Annulation | Reverted |
| `commitTypeOther` | Autre | Other |
| `commitTypeMerge` | Fusion | Merge |
| `changelogAuthor` | Auteur | Author |
| `changelogScope` | Périmètre | Scope |

(`changelogNoRepo` and `changelogUnavailable` are not needed: the section says the folder holds no repository with `inspectFolderMissing`... no: add them.)

| key | fr | en |
|---|---|---|
| `changelogUnavailable` | Le changelog n'a pas pu être lu. | The changelog could not be read. |
| `changelogNoRepo` | Ce dossier n'est pas un dépôt git. | This folder is not a git repository. |

In `packages/ui/src/nodStrings.ts`, `NOD_DICT.en`: `projectsOpen: "Open the journal"`, `projectsUnreadable: "The journal could not be read: {reason}"`.

- [ ] **Step 5: The components of the tabs**

Create `packages/ui/src/components/report/ProjectTabBar.tsx`:

```tsx
import React from "react";
import { useT } from "../../i18n";
import { PROJECT_TABS, TAB_KEYS, type ProjectTab } from "../../projectTabs";

export interface ProjectTabBarProps {
  tab: ProjectTab;
  onChange: (tab: ProjectTab) => void;
  /** False in the Simple, which has no table of sessions. */
  showSessions?: boolean;
}

/** The tabs of a project, as a segmented row. */
export const ProjectTabBar: React.FC<ProjectTabBarProps> = ({ tab, onChange, showSessions = true }) => {
  const t = useT();
  return (
    <div className="seg" role="group" aria-label={t("projectViewSwitch")}>
      {PROJECT_TABS.filter((id) => id !== "sessions" || showSessions).map((id) => (
        <button key={id} type="button" className={`seg-btn${tab === id ? " is-on" : ""}`} aria-pressed={tab === id} onClick={() => onChange(id)}>
          {t(TAB_KEYS[id])}
        </button>
      ))}
    </div>
  );
};
```

Create `packages/ui/src/components/report/ProjectTabBody.tsx`:

```tsx
import React from "react";
import type { ProjectRecord } from "@thinnytt/shared";
import { useT } from "../../i18n";
import type { ProjectTab } from "../../projectTabs";
import { ProjectJournal as JournalLists } from "../ProjectJournal";
import { ReportTab } from "./ReportTab";

export interface ProjectTabBodyProps {
  tab: ProjectTab;
  project: ProjectRecord;
  /** Moves each time something of the project may have changed. */
  refreshKey: number;
  /** The journal of the project, read by the shell that shows it. */
  journal: ProjectJournal | null;
  journalError: string | null;
  onSelectSession: (sessionId: string) => void;
  /** Shows the table of the sessions (the Expert alone). */
  onShowAllSessions?: () => void;
}

/** What the tab shown holds. The journal comes from the shell; every other tab reads its own data, and only while it is shown. */
export const ProjectTabBody: React.FC<ProjectTabBodyProps> = (props) => {
  if (props.tab === "report") return <ReportTab key={props.project.id} project={props.project} refreshKey={props.refreshKey} />;
  if (props.tab === "journal") return <JournalTab {...props} />;
  // The table of the sessions is drawn by the Expert around the body: the body holds nothing for it.
  if (props.tab === "sessions") return null;
  return <PendingTab tab={props.tab} />;
};

const JournalTab: React.FC<ProjectTabBodyProps> = ({ journal, journalError, onSelectSession, onShowAllSessions }) => {
  const t = useT();
  if (journal) return <JournalLists journal={journal} onSelectSession={onSelectSession} onShowAllSessions={onShowAllSessions} />;
  if (journalError) {
    return (
      <div className="strips-empty">
        <strong>{t("journalUnavailable")}</strong>
        <span>{journalError}</span>
      </div>
    );
  }
  return null;
};

/** The place of a tab another plan fills: its name alone, until then. */
const PendingTab: React.FC<{ tab: Exclude<ProjectTab, "journal" | "report" | "sessions"> }> = ({ tab }) => {
  const t = useT();
  return <p className="journal-empty">{t(TAB_KEYS[tab])}</p>;
};
```

Add `TAB_KEYS` to the import of `../../projectTabs`. `PendingTab` leaves with Plan 2 (`actions`), Plan 3 (`team`) and Plan 4 (`context`).

Create `packages/ui/src/components/report/ReportTab.tsx`:

```tsx
import React, { useCallback, useState } from "react";
import type { ProjectRecord, ProjectReportView } from "@thinnytt/shared";
import { api } from "../../api";
import { labelColon, useLang, useT } from "../../i18n";
import { useProjectRead } from "../../useProjectRead";
import { ChangelogView } from "./ChangelogView";
import { BranchesView } from "./BranchesView";
import { ProjectSummary } from "./ProjectSummary";
import { SchemaView } from "./SchemaView";

type ReportSection = "schema" | "changelog" | "branches";
const SECTION_KEYS = { schema: "reportSubSchema", changelog: "reportSubChangelog", branches: "reportSubBranches" } as const;

/** The tab Rapport: the summary of the project, the state of its report, then one of its three sections. */
export const ReportTab: React.FC<{ project: ProjectRecord; refreshKey: number }> = ({ project, refreshKey }) => {
  const t = useT();
  const lang = useLang();
  const [section, setSection] = useState<ReportSection>("schema");
  const [regenerating, setRegenerating] = useState(false);
  const [writeError, setWriteError] = useState<string | null>(null);
  const readReport = useCallback((id: string) => api.getProjectReport(id).then((res) => res.report), []);
  // The report is built from the folder: it changes with its files, not with the sessions. The key
  // moves at best every three seconds while a session writes; the report follows it once a minute
  // at the most, and at once on ask (the button, a regeneration).
  const report = useProjectRead(project.id, refreshKey, readReport, { minIntervalMs: 60_000 });
  const readInspection = useCallback((id: string) => api.getProjectInspection(id).then((res) => res.inspection), []);
  const inspection = useProjectRead(project.id, refreshKey, readInspection);

  const regenerate = () => {
    if (regenerating) return;
    setRegenerating(true);
    setWriteError(null);
    api.regenerateProjectReport(project.id).then(
      (res) => {
        setRegenerating(false);
        if (res.report.error) setWriteError(res.report.error);
        else report.again();
      },
      (err) => {
        setRegenerating(false);
        setWriteError(err instanceof Error ? err.message : String(err));
      },
    );
  };

  const status = report.data?.status;
  const state = report.data
    ? status?.present
      ? `${t("inspectReportPresent", { date: status.generatedAt ? new Date(status.generatedAt).toLocaleString(lang === "fr" ? "fr-FR" : "en-US") : "" })} · ${report.data.stale ? t("reportStale") : t("reportUpToDate")}`
      : t("inspectReportMissing")
    : report.error
      ? t("reportUnavailable")
      : null;

  return (
    <div className="report-tab">
      {inspection.data ? <ProjectSummary inspection={inspection.data} /> : null}
      <div className="report-bar">
        <span className="report-state">{state}</span>
        <button type="button" className="btn btn-sm" disabled={regenerating} onClick={regenerate}>
          {regenerating ? t("inspectRegenerating") : t("inspectRegenerate")}
        </button>
        <button type="button" className="btn btn-sm" onClick={report.again}>
          {t("reportRefresh")}
        </button>
      </div>
      {writeError ? <p className="journal-empty t-error">{t("inspectReportFailed")}{labelColon(lang)}{writeError}</p> : null}
      {status?.file ? <p className="report-path">{status.file}</p> : null}
      <div className="seg" role="group" aria-label={t("inspectReportHead")}>
        {(["schema", "changelog", "branches"] as const).map((id) => (
          <button key={id} type="button" className={`seg-btn${section === id ? " is-on" : ""}`} aria-pressed={section === id} onClick={() => setSection(id)}>
            {t(SECTION_KEYS[id])}
          </button>
        ))}
      </div>
      {section === "schema" ? (
        report.data?.build ? (
          <SchemaView build={report.data.build} />
        ) : report.error ? (
          <div className="strips-empty">
            <strong>{t("reportUnavailable")}</strong>
            <span>{report.error}</span>
          </div>
        ) : report.data ? (
          <p className="journal-empty">{t("inspectFolderMissing")}</p>
        ) : null
      ) : section === "changelog" ? (
        <ChangelogSection project={project} refreshKey={refreshKey} onChooseProduction={() => setSection("branches")} />
      ) : (
        <BranchesSection project={project} refreshKey={refreshKey} />
      )}
    </div>
  );
};

const ChangelogSection: React.FC<{ project: ProjectRecord; refreshKey: number; onChooseProduction: () => void }> = ({ project, refreshKey, onChooseProduction }) => {
  const read = useCallback((id: string) => api.getProjectChangelog(id).then((res) => res.changelog), []);
  const { data, error } = useProjectRead(project.id, refreshKey, read, { minIntervalMs: 15_000 });
  return <ChangelogView changelog={data} error={error} onChooseProduction={onChooseProduction} />;
};

const BranchesSection: React.FC<{ project: ProjectRecord; refreshKey: number }> = ({ project, refreshKey }) => {
  const read = useCallback((id: string) => api.getProjectBranches(id).then((res) => res.branches), []);
  const { data, error, again } = useProjectRead(project.id, refreshKey, read, { minIntervalMs: 15_000 });
  return <BranchesView project={project} branches={data} error={error} onRefresh={again} />;
};
```

In Task 9, write the file without the import of `BranchesView`, without `BranchesSection`, and with the two last branches of the ternary both showing `ChangelogSection`: Task 10 adds the third section as written above.

Create `packages/ui/src/components/report/ProjectSummary.tsx` (the summary grid of the late `ProjectInspect`):

```tsx
import React from "react";
import type { ProjectInspection } from "@thinnytt/shared";
import { useLang, useT } from "../../i18n";
import { AGENT_LABELS } from "../../projectUtils";

const SummaryField: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="inspect-field">
    <span className="inspect-field-label">{label}</span>
    <span className="inspect-field-value">{value}</span>
  </div>
);

/** The summary of a project: its path, its branch, its agent, its dates and its sessions. */
export const ProjectSummary: React.FC<{ inspection: ProjectInspection }> = ({ inspection }) => {
  const t = useT();
  const lang = useLang();
  const when = (iso: string | null | undefined): string => (iso ? new Date(iso).toLocaleString(lang === "fr" ? "fr-FR" : "en-US") : "-");
  const { project } = inspection;
  return (
    <section className="journal-section" aria-labelledby="inspect-summary">
      <h2 id="inspect-summary" className="journal-head">{t("inspectSummaryHead")}</h2>
      <div className="inspect-grid">
        <SummaryField label={t("inspectFieldPath")} value={project.path} />
        <SummaryField label={t("inspectFieldBranch")} value={project.gitBranch ?? "-"} />
        <SummaryField label={t("inspectFieldAgent")} value={AGENT_LABELS[project.defaultAgent]} />
        <SummaryField label={t("inspectFieldCreated")} value={when(project.createdAt)} />
        <SummaryField label={t("inspectFieldUpdated")} value={when(project.updatedAt)} />
        <SummaryField label={t("inspectFieldSessions")} value={String(inspection.sessionsTotal)} />
      </div>
      {!inspection.folderExists ? <p className="journal-empty">{t("inspectFolderMissing")}</p> : null}
    </section>
  );
};
```

The classes `inspect-field`, `inspect-field-label`, `inspect-field-value`, `inspect-grid` and the two `journal-*` ones are those of the console today (they styled the late `ProjectInspect`): keep their rules in `console.css`.

Create `packages/ui/src/components/report/SchemaView.tsx`:

```tsx
import React, { useMemo, useState } from "react";
import type { ProjectReportBuildView, ReportEntity } from "@thinnytt/shared";
import { useT } from "../../i18n";
import { LayeredGraph } from "./LayeredGraph";
import { ReportTree } from "./ReportTree";

const KINDS: readonly ReportEntity["kind"][] = ["class", "interface", "type", "enum", "struct", "protocol", "table"];
const KIND_KEYS = {
  class: "reportKindClass",
  interface: "reportKindInterface",
  type: "reportKindType",
  enum: "reportKindEnum",
  struct: "reportKindStruct",
  protocol: "reportKindProtocol",
  table: "reportKindTable",
} as const;
/** Entities drawn and listed at the most: beyond, the search narrows. */
const SHOWN_MAX = 60;

/** The section Schéma: the dependencies, the stack, the tree and the entities of the report, drawn. */
export const SchemaView: React.FC<{ build: ProjectReportBuildView }> = ({ build }) => {
  const t = useT();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<ReportEntity["kind"] | "all">("all");

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return build.entities.filter((entity) => (kind === "all" || entity.kind === kind) && (!needle || entity.name.toLowerCase().includes(needle))).slice(0, SHOWN_MAX);
  }, [build.entities, query, kind]);
  const shownNames = new Set(shown.map((entity) => entity.name));
  const relations = build.relations.filter((relation) => shownNames.has(relation.from) && shownNames.has(relation.to));
  const mostFiles = Math.max(1, ...build.stack.languages.map((language) => language.files));
  const names = (list: readonly string[]) => list.join(", ");

  return (
    <div className="report-sections">
      <section className="journal-section" aria-labelledby="report-modules">
        <h2 id="report-modules" className="journal-head">{t("reportModulesHead")}</h2>
        {build.modules.length === 0 ? (
          <p className="journal-empty">{t("reportNoModules")}</p>
        ) : build.modules.length === 1 ? (
          <p className="journal-empty">{t("reportOneModule")}</p>
        ) : (
          <LayeredGraph
            nodes={build.modules.map((module) => ({ id: module.name, label: module.name }))}
            edges={build.edges}
            ariaLabel={t("reportModulesHead")}
            dependsOnText={(list) => t("reportDependsOn", { names: names(list) })}
            usedByText={(list) => t("reportUsedBy", { names: names(list) })}
          />
        )}
      </section>

      <section className="journal-section" aria-labelledby="report-stack">
        <h2 id="report-stack" className="journal-head">{t("reportStackHead")}</h2>
        {build.capped ? <p className="journal-empty">{t("reportCapped", { n: build.scannedFiles })}</p> : null}
        <div className="report-stack">
          <div>
            <h3 className="journal-subhead">{t("reportLanguagesHead")}</h3>
            {build.stack.languages.length === 0 ? (
              <p className="journal-empty">{t("reportNone")}</p>
            ) : (
              <ul className="stack-list">
                {build.stack.languages.map((language) => (
                  <li key={language.language} className="stack-row">
                    <span className="stack-name">{language.language}</span>
                    <span className="stack-track" aria-hidden="true">
                      <span className="stack-bar" style={{ width: `${Math.round((language.files / mostFiles) * 100)}%` }} />
                    </span>
                    <span className="stack-count">{t("reportFileCount", { n: language.files })}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <h3 className="journal-subhead">{t("reportToolsHead")}</h3>
            {build.stack.tools.length === 0 ? (
              <p className="journal-empty">{t("reportNone")}</p>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>{t("reportToolsHead")}</th>
                    <th>{t("reportKindLabel")}</th>
                  </tr>
                </thead>
                <tbody>
                  {build.stack.tools.map((tool) => (
                    <tr key={`${tool.kind}-${tool.name}`}>
                      <td>{tool.name}</td>
                      <td>{tool.kind}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </section>

      <section className="journal-section" aria-labelledby="report-tree">
        <h2 id="report-tree" className="journal-head">{t("reportTreeHead")}</h2>
        <ReportTree node={build.tree} />
      </section>

      <section className="journal-section" aria-labelledby="report-entities">
        <h2 id="report-entities" className="journal-head">
          {t("reportEntitiesHead")}
          <span className="report-count">{t("reportEntitiesCount", { entities: build.entities.length, relations: build.relations.length })}</span>
        </h2>
        <input
          type="search"
          className="report-search"
          value={query}
          placeholder={t("reportEntitySearch")}
          aria-label={t("reportEntitySearch")}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="report-filters" role="group" aria-label={t("reportEntitiesHead")}>
          <button type="button" className={`seg-btn${kind === "all" ? " is-on" : ""}`} aria-pressed={kind === "all"} onClick={() => setKind("all")}>
            {t("reportKindAll")}
          </button>
          {KINDS.map((id) => (
            <button key={id} type="button" className={`seg-btn${kind === id ? " is-on" : ""}`} aria-pressed={kind === id} onClick={() => setKind(id)}>
              {t(KIND_KEYS[id])}
            </button>
          ))}
        </div>
        {shown.length === 0 ? (
          <p className="journal-empty">{t("reportNone")}</p>
        ) : (
          <>
            <LayeredGraph
              nodes={shown.map((entity) => ({ id: entity.name, label: entity.name, sub: t(KIND_KEYS[entity.kind]) }))}
              edges={relations.map((relation) => ({ from: relation.from, to: relation.to, kind: relation.kind }))}
              direction="TB"
              ariaLabel={t("reportEntitiesHead")}
              dependsOnText={(list) => t("reportDependsOn", { names: names(list) })}
              usedByText={(list) => t("reportUsedBy", { names: names(list) })}
            />
            <table className="table">
              <thead>
                <tr>
                  <th>{t("reportEntitiesHead")}</th>
                  <th>{t("reportKindLabel")}</th>
                  <th>{t("reportFileLabel")}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((entity) => (
                  <tr key={entity.name}>
                    <td>{entity.name}</td>
                    <td>{t(KIND_KEYS[entity.kind])}</td>
                    <td className="report-mono">{entity.file}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>
    </div>
  );
};
```

Create `packages/ui/src/components/report/ChangelogView.tsx`:

```tsx
import React, { useState } from "react";
import type { ProjectChangelog } from "@thinnytt/shared";
import { labelColon, useLang, useT } from "../../i18n";
import { formatRelativeTime } from "../../projectUtils";
import { groupCommitsByDay, visibleCommits, type CommitFilter } from "../../reportRules";

const FILTERS: readonly CommitFilter[] = ["all", "feat", "fix", "docs", "refactor", "test", "other"];
const FILTER_KEYS = {
  all: "reportKindAll",
  feat: "commitTypeFeat",
  fix: "commitTypeFix",
  docs: "commitTypeDocs",
  refactor: "commitTypeRefactor",
  test: "commitTypeTest",
  other: "changelogFilterOther",
} as const;
const TYPE_KEYS = {
  feat: "commitTypeFeat",
  fix: "commitTypeFix",
  docs: "commitTypeDocs",
  refactor: "commitTypeRefactor",
  test: "commitTypeTest",
  chore: "commitTypeChore",
  perf: "commitTypePerf",
  build: "commitTypeBuild",
  ci: "commitTypeCi",
  style: "commitTypeStyle",
  revert: "commitTypeRevert",
} as const;

export interface ChangelogViewProps {
  changelog: ProjectChangelog | null;
  error: string | null;
  /** Opens the section where the reference of production is chosen. Optional. */
  onChooseProduction?: () => void;
}

/** The changelog of a project: the commits of its branch, typed and grouped by day. */
export const ChangelogView: React.FC<ChangelogViewProps> = ({ changelog, error, onChooseProduction }) => {
  const t = useT();
  const lang = useLang();
  const [filter, setFilter] = useState<CommitFilter>("all");
  const [showMerges, setShowMerges] = useState(false);
  // True after a click on what is left to ship: the list then holds those commits alone.
  const [toShipOnly, setToShipOnly] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const nowMs = Date.now();
  const locale = lang === "fr" ? "fr-FR" : "en-US";

  if (error) {
    return (
      <div className="strips-empty">
        <strong>{t("changelogUnavailable")}</strong>
        <span>{error}</span>
      </div>
    );
  }
  if (!changelog) return null;
  if (!changelog.isRepo) return <p className="journal-empty">{t("changelogNoRepo")}</p>;

  const merges = changelog.commits.filter((commit) => commit.merge).length;
  const shown = visibleCommits(changelog.commits, filter, showMerges, toShipOnly);
  const days = groupCommitsByDay(shown, lang, nowMs);
  const more = Math.max(0, changelog.total - changelog.commits.length);

  return (
    <div className="clog">
      <div className="clog-band">
        <span>
          {t("changelogBranch")}
          {labelColon(lang)}
          <b>{changelog.branch ?? "HEAD"}</b>
        </span>
        <span>{t("changelogCommits", { n: changelog.total })}</span>
        {changelog.production ? (
          <>
            <span>
              {t("changelogProduction")}
              {labelColon(lang)}
              <b>{changelog.production.ref}</b>
            </span>
            {changelog.toShip ? (
              <button
                type="button"
                className={`mini-btn${toShipOnly ? " is-on" : ""}`}
                aria-pressed={toShipOnly}
                onClick={() => setToShipOnly((previous) => !previous)}
              >
                {t("changelogToShip", { n: changelog.toShip })}
              </button>
            ) : null}
            {changelog.behind ? <span>{t("changelogBehind", { n: changelog.behind })}</span> : null}
          </>
        ) : (
          <span>
            {t("changelogProductionNone")}
            {onChooseProduction ? (
              <>
                {" · "}
                <button type="button" className="mini-btn" onClick={onChooseProduction}>
                  {t("changelogChooseProduction")}
                </button>
              </>
            ) : null}
          </span>
        )}
        {changelog.unpushed ? <span>{t("changelogUnpushed", { n: changelog.unpushed })}</span> : null}
      </div>
      <div className="clog-filters" role="group" aria-label={t("changelogCommits", { n: changelog.total })}>
        {FILTERS.map((id) => (
          <button key={id} type="button" className={`seg-btn${filter === id ? " is-on" : ""}`} aria-pressed={filter === id} onClick={() => setFilter(id)}>
            {t(FILTER_KEYS[id])}
          </button>
        ))}
        {merges > 0 ? (
          <button type="button" className={`seg-btn${showMerges ? " is-on" : ""}`} aria-pressed={showMerges} onClick={() => setShowMerges((value) => !value)}>
            {showMerges ? t("changelogMergesShown", { n: merges }) : t("changelogMergesHidden", { n: merges })}
          </button>
        ) : null}
      </div>
      {days.length === 0 ? <p className="journal-empty">{t("changelogNoCommits")}</p> : null}
      {days.map((day) => (
        <section key={day.label} className="clog-day">
          <h3 className="clog-day-label">{day.label}</h3>
          <ul className="clog-list">
            {day.commits.map((commit) => {
              const type = commit.merge ? t("commitTypeMerge") : commit.type ? t(TYPE_KEYS[commit.type]) : "";
              return (
                <li key={commit.hash} className="clog-item">
                  <button type="button" className="clog-line" aria-expanded={open === commit.hash} onClick={() => setOpen((current) => (current === commit.hash ? null : commit.hash))}>
                    <span className="clog-type">{type}</span>
                    <span className="clog-subject">{commit.subject}</span>
                    <span className="clog-meta">
                      {commit.toShip ? `${t("changelogToShipOne")} · ` : ""}
                      {commit.unpushed ? `${t("changelogNotPushed")} · ` : ""}
                      {commit.short} · {formatRelativeTime(commit.at, lang, nowMs)}
                    </span>
                  </button>
                  {open === commit.hash ? (
                    <div className="clog-detail">
                      <p>
                        {t("changelogAuthor")}
                        {labelColon(lang)}
                        {commit.author} · {new Date(commit.at).toLocaleString(locale)}
                      </p>
                      {commit.scope ? (
                        <p>
                          {t("changelogScope")}
                          {labelColon(lang)}
                          {commit.scope}
                        </p>
                      ) : null}
                      {commit.body ? <pre className="clog-body">{commit.body}</pre> : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {more > 0 ? <p className="report-count">{t("changelogMore", { n: more })}</p> : null}
    </div>
  );
};
```

- [ ] **Step 6: Wrap the tabs in the two shells**

`packages/ui/src/components/ProjectView.tsx`. Read the file, then:

1. Imports: remove the ones only `ProjectInspect` and the report needed (`useProjectInspection`, `ProjectInspect`, `api` if nothing else uses it, `ProjectChangelog` and the like). Add `import { ProjectTabBar } from "./report/ProjectTabBar";`, `import { ProjectTabBody } from "./report/ProjectTabBody";` and `import { tabForProject, type ProjectTab } from "../projectTabs";`.
2. Delete the type `ProjectTab` of the file (line 27): the one of `projectTabs.ts` replaces it.
3. Replace the state `useState<ProjectTab>("journal")` (line 40) and its `setTab` by:

```tsx
  const [last, setLast] = useState<{ id: string; tab: ProjectTab }>({ id: "", tab: "journal" });
  const tab = tabForProject(last, project?.id ?? "");
  const chooseTab = (next: ProjectTab) => {
    if (project) setLast({ id: project.id, tab: next });
  };
```

4. Remove `useProjectInspection` (its call spans lines 46 to 49), the `regenerate` function (lines 52-70) and what only they used: the report moved to `ReportTab`. Keep `useProjectJournal` (line 45): the journal stays read here.
5. Replace the block of the tabs in `div.seg` (lines 72-99) by `const tabs = project ? <ProjectTabBar tab={tab} onChange={chooseTab} /> : null;`, and give it to the table: `headExtra={tabs}`.
6. Replace the body shown for a tab other than the sessions (the panel and its `ProjectInspect`) by:

```tsx
    <div className="panel">
      <header className="panel-head">
        <div className="isub">
          <span title={group.path ?? ""}>{group.path || t("noDirectoryPath")}</span>
          {group.gitBranch ? (
            <>
              {" · "}
              <span>
                {t("branchLabel")}
                {labelColon(lang)}
                {group.gitBranch}
              </span>
            </>
          ) : null}
        </div>
        <div className="head-actions">
          {tabs}
          <button type="button" className="btn btn-sm" onClick={() => props.onNewSession(project.id, group.path ?? undefined)}>
            {t("newSessionInProject")}
          </button>
          <button type="button" className="btn btn-danger btn-sm" onClick={() => void props.onDeleteProject(project.id)}>
            {t("deleteProject")}
          </button>
        </div>
      </header>
      <ProjectTabBody
        tab={tab}
        project={project}
        refreshKey={refreshKey}
        journal={journal}
        journalError={error}
        onSelectSession={props.onSelectSession}
        onShowAllSessions={() => chooseTab("sessions")}
      />
    </div>
```

`journal` is the answer of `useProjectJournal(project?.id ?? null, refreshKey)` kept under that name; `refreshKey` is the prop the view already receives under its name in the file (read the props). Keep the header as the file writes it today if it differs in a detail: only the tabs and the body change.

`packages/ui/src/components/SimpleProjects.tsx`. Read the file, then: the props gain `refreshKey: number`; the imports gain `ProjectTabBar`, `ProjectTabBody` and `tabForProject, type ProjectTab`; in the component, the state of the tab as in `ProjectView`; and in the open project, between its header and the journal, the bar, then the body:

```tsx
      <ProjectTabBar tab={tab} onChange={(next) => setLast({ id: openProject.id, tab: next })} showSessions={false} />
      <ProjectTabBody
        tab={tab}
        project={openProject}
        refreshKey={refreshKey}
        journal={journal}
        journalError={error}
        onSelectSession={onSelectSession}
      />
```

The body replaces `<JournalLists journal={journal} ... />` and the line that said the journal unreadable (`projectsUnreadable`): `JournalTab` says it. `ProjectTab` here is `"journal" | "report" | "actions" | "team" | "context"`: cast with `as ProjectTab` in `setLast`, since the Simple never shows `sessions`.

Delete `packages/ui/src/components/ProjectInspect.tsx` and `packages/ui/src/components/useProjectInspection.ts` (the read moved to `ReportTab`). `/usr/bin/grep -rn "ProjectInspect\|useProjectInspection" packages/ui` must then find only `getProjectInspection` (the client function and its call in `ReportTab.tsx`, which stay) and no import of the two deleted files. No test of the inspection exists today: none is rewritten.

In `packages/ui/src/App.tsx`, `simpleProjectsNode` (near line 1050) gains `refreshKey={journalRefreshKey}`. In `packages/ui/tests/project-journal-view.test.tsx`, the builder of the props (near line 272) gains `refreshKey: 0`.

- [ ] **Step 7: The styles**

Append to `packages/ui/src/console.css` (skip a rule whose selector the file already holds):

```css
/* ============ The tab Rapport: the report drawn and the changelog ============ */
/* Its own name too: `.report` is the report of a session (session-page.css). */
.report-tab, .report-sections { display: flex; flex-direction: column; gap: var(--sp-4); }
/* Its own name: `.report-head` is the head of the report of a session (session-page.css), laid out in a column. */
.report-bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2) var(--sp-4); }
.report-state, .report-count { font-size: var(--fs-12); color: var(--console-text-muted); }
.report-count { margin-left: var(--sp-2); font-weight: 400; }
.report-path { margin: 0; font-family: var(--font-mono); font-size: var(--fs-11); color: var(--console-text-faint); word-break: break-all; }
.report-stack { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: var(--sp-6); }
.stack-list { list-style: none; margin: 0; padding: 0; }
.stack-row { display: grid; grid-template-columns: 120px minmax(0, 1fr) 72px; gap: var(--sp-2); align-items: center; padding: var(--sp-1) 0; font-size: var(--fs-12); }
.stack-name { color: var(--console-text); }
.stack-track { display: block; height: var(--sp-1); background: var(--console-well); border-radius: var(--radius-pill); overflow: hidden; }
.stack-bar { display: block; height: 100%; background: var(--console-raise); border-radius: var(--radius-pill); }
.stack-count { color: var(--console-text-faint); text-align: right; }
.report-search {
  width: 240px;
  height: 32px;
  margin-bottom: var(--sp-2);
  padding: 0 var(--sp-2);
  background: var(--console-well);
  border: 1px solid var(--console-line-strong);
  border-radius: var(--radius);
  color: var(--console-text);
}
.report-filters { display: flex; flex-wrap: wrap; gap: var(--sp-1); margin-bottom: var(--sp-2); }
.report-mono { font-family: var(--font-mono); font-size: var(--fs-11); color: var(--console-text-muted); }
.clog { display: flex; flex-direction: column; gap: var(--sp-2); }
.clog-band { display: flex; flex-wrap: wrap; gap: var(--sp-2) var(--sp-6); font-size: var(--fs-12); color: var(--console-text-muted); }
.clog-band b { margin-left: var(--sp-1); color: var(--console-text); font-weight: 600; }
.clog-band .mini-btn.is-on { background: var(--console-well); color: var(--console-text); border-color: var(--console-line-strong); }
.clog-filters { display: flex; flex-wrap: wrap; gap: var(--sp-1); }
.clog-list { list-style: none; margin: 0; padding: 0; }
.clog-item { border-bottom: 1px solid var(--console-line); }
.clog-line {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr) auto;
  gap: var(--sp-2);
  align-items: baseline;
  width: 100%;
  padding: var(--sp-2) 0;
  background: transparent;
  border: 0;
  color: var(--console-text);
  text-align: left;
  cursor: pointer;
}
.clog-line:hover { background: var(--console-strip); }
.clog-type { font-size: var(--fs-12); color: var(--console-text-muted); }
.clog-subject { font-size: var(--fs-14); }
.clog-meta { font-family: var(--font-mono); font-size: var(--fs-11); color: var(--console-text-faint); white-space: nowrap; }
.clog-day-label { margin: var(--sp-4) 0 0; font-size: var(--fs-12); font-weight: 600; color: var(--console-text-muted); }
.clog-detail { padding: 0 0 var(--sp-2) 96px; font-size: var(--fs-12); color: var(--console-text-muted); }
.clog-detail p { margin: 0 0 var(--sp-1); }
.clog-body { margin: var(--sp-2) 0 0; padding: var(--sp-2); background: var(--console-well); border-radius: var(--radius); white-space: pre-wrap; font-family: var(--font-mono); font-size: var(--fs-12); color: var(--console-text); }
```

- [ ] **Step 8: Run the tests**

Run: `bun test ./packages/ui/tests`
Expected: PASS. `design-system.test.ts` guards the rules; a failure names the file and the rule.
Run: `bun run typecheck`
Expected: clean.

---

### Task 10: The section Branches

**Files:**
- Create: `packages/ui/src/components/report/BranchesView.tsx`
- Modify: `packages/ui/src/api.ts` (after `getProjectChangelog`), `packages/ui/src/components/report/ReportTab.tsx` (its third section), `i18n.ts`, `console.css`; for Step 0: `i18n.ts` (one English word) and `packages/ui/tests/changelog-view.test.tsx` (one test)
- Test: `packages/ui/tests/branches-view.test.tsx` (create)

**Interfaces:**
- Consumes: `ProjectBranches` (Task 4), the routes (Task 6), `openExternalUrl` (`api.ts:148`), `ConsoleSelect`.
- Produces: `BranchesView` (`project`, `branches`, `error`, `onRefresh`); `sendBranchWrite(projectId, write)`; the client functions `getProjectBranches`, `createProjectBranch`, `switchProjectBranch`, `pushProjectBranch`, `deleteProjectBranch`, `fetchProjectBranches`, `updateProject`.

- [ ] **Step 0: Two corrections of Task 9, found by its review**

1. In `packages/ui/src/i18n.ts`, `dict.en`, the word of the type `ci` is one word, as the spec asks one word per type: `commitTypeCi: "CI",` (it read "Continuous integration"). The French stays "Intégration".
2. In `packages/ui/tests/changelog-view.test.tsx`, the second test is named "says when the folder holds no repository, and says nothing before the first answer" (it never reached the error), and a third test pins the error:

```tsx
  test("says when the changelog could not be read, and keeps the reason", () => {
    const html = renderToStaticMarkup(createElement(LangProvider, { lang: "en" }, createElement(ChangelogView, { changelog: null, error: "offline" }))).replaceAll("&#x27;", "'");
    expect(html).toContain("The changelog could not be read.");
    expect(html).toContain("offline");
  });
```

Run: `bun test --timeout 20000 ./packages/ui/tests/changelog-view.test.tsx`
Expected: PASS (3 tests). The file of Task 9 has the two first tests and its `render` helper; add the third at the end and rename the second.

- [ ] **Step 1: Write the failing test**

Create `packages/ui/tests/branches-view.test.tsx`:

```tsx
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { BranchInfo, ProjectBranches, ProjectRecord } from "@thinnytt/shared";
import { LangProvider } from "../src/i18n";
import { BranchesView } from "../src/components/report/BranchesView";

const branch = (name: string, extra: Partial<BranchInfo> = {}): BranchInfo => ({
  name, isCurrent: false, isProduction: false, head: null, upstream: null, ahead: null, behind: null, merged: null, ...extra,
});

const branches: ProjectBranches = {
  isRepo: true,
  current: "feat/x",
  dirty: null,
  production: { ref: "origin/main", source: "main", explicit: false, head: { hash: "c3d4e5f6", short: "c3d4e5", subject: "chore: first", at: "2026-12-01T10:00:00.000Z" } },
  local: [
    branch("feat/x", { isCurrent: true, upstream: "origin/feat/x", ahead: 2, behind: 0, merged: false }),
    branch("main", { isProduction: true, upstream: "origin/main", ahead: 0, behind: 0, merged: false }),
    branch("old", { merged: true }),
  ],
  remote: [branch("origin/main"), branch("origin/feat/x")],
  merged: ["old"],
  remoteUrl: "git@github.com:CallixteBailly/ThinnyTT.git",
  pullRequestUrl: "https://github.com/CallixteBailly/ThinnyTT/compare/main...feat/x?expand=1",
  inService: { commit: "dbaefa0", commitAt: null, builtAt: "2026-12-16T14:28:00.000Z", dirty: true, commitsSince: 1 },
  canSwitch: { ok: false, busySessions: 2 },
};

const project: ProjectRecord = { id: "p", name: "ThinnyTT", path: "/p", defaultAgent: "claude", gitBranch: "feat/x", createdAt: "", updatedAt: "" };

const render = (lang: "fr" | "en", data: ProjectBranches | null, error: string | null = null) =>
  renderToStaticMarkup(createElement(LangProvider, { lang }, createElement(BranchesView, { project, branches: data, error, onRefresh: () => undefined }))).replaceAll("&#x27;", "'");

describe("the section Branches", () => {
  test("names the production, the build in service, and each branch with what it may do", () => {
    const html = render("fr", branches);
    expect(html).toContain("origin/main");
    expect(html).toContain("En service sur ce Mac");
    expect(html).toContain("dbaefa0");
    expect(html).toContain("Pousser");
    expect(html).toContain("Demande de fusion");
    expect(html).toContain("2 session(s) au travail");
    expect(html).toContain("disabled");
    expect(html).toContain("Supprimer</button>");
  });
  test("says when the folder holds no repository, offers nothing then, and says git's words on a refusal", () => {
    expect(render("en", { ...branches, isRepo: false })).toContain("not a git repository");
    expect(render("en", { ...branches, isRepo: false })).not.toContain("Pousser");
    expect(render("en", null, "fatal: not a git repository")).toContain("fatal: not a git repository");
  });
  test("marks the production branch in lower case, and starts a new branch from the current one", () => {
    const html = render("fr", branches);
    expect(html).toContain(`cselect-label">Branche courante</span>`);
    expect(html).toContain(`<span class="brs-marks"> · production</span>`);
    expect(html).not.toContain("Production</span>");
    expect(render("en", branches)).toContain(`cselect-label">Current branch</span>`);
  });
});
```

In the first case, `old` is a branch production holds: its button "Supprimer" is shown. A session at work locks the switch and the creation, not the deletion. The production branch is never marked merged (the server rules so since the proof on the real folders: a branch is always held in itself), so `main` wears the mark "production" alone.

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test ./packages/ui/tests/branches-view.test.tsx`
Expected: FAIL (cannot find `BranchesView`).

- [ ] **Step 3: The client functions**

In `packages/ui/src/api.ts`, after `getProjectChangelog`, with `ProjectBranches` added to its import of `@thinnytt/shared`:

```ts
  /** The branches of one project, the reference of production, and what may be done. */
  async getProjectBranches(id: string): Promise<{ branches: ProjectBranches }> {
    return requestJson<{ branches: ProjectBranches }>(`/api/projects/${encodeURIComponent(id)}/branches`);
  },

  async createProjectBranch(id: string, input: { name: string; from?: string }): Promise<{ branches: ProjectBranches }> {
    return requestJson<{ branches: ProjectBranches }>(`/api/projects/${encodeURIComponent(id)}/branches`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  async switchProjectBranch(id: string, name: string): Promise<{ branches: ProjectBranches }> {
    return requestJson<{ branches: ProjectBranches }>(`/api/projects/${encodeURIComponent(id)}/branches/switch`, {
      method: "POST",
      body: JSON.stringify({ name }),
    });
  },

  async pushProjectBranch(id: string, name: string): Promise<{ branches: ProjectBranches }> {
    return requestJson<{ branches: ProjectBranches }>(`/api/projects/${encodeURIComponent(id)}/branches/push`, {
      method: "POST",
      body: JSON.stringify({ name }),
    });
  },

  async deleteProjectBranch(id: string, name: string): Promise<{ branches: ProjectBranches }> {
    return requestJson<{ branches: ProjectBranches }>(`/api/projects/${encodeURIComponent(id)}/branches/${encodeURIComponent(name)}`, {
      method: "DELETE",
    });
  },

  async fetchProjectBranches(id: string): Promise<{ branches: ProjectBranches }> {
    return requestJson<{ branches: ProjectBranches }>(`/api/projects/${encodeURIComponent(id)}/branches/fetch`, {
      method: "POST",
    });
  },

  /** Changes what the owner sets on a project itself. */
  async updateProject(id: string, patch: { productionBranch?: string | null }): Promise<{ project: ProjectRecord }> {
    return requestJson<{ project: ProjectRecord }>(`/api/projects/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },
```

- [ ] **Step 4: The section**

Create `packages/ui/src/components/report/BranchesView.tsx`:

```tsx
import React, { useEffect, useState } from "react";
import { isValidBranchName, type BranchInfo, type ProjectBranches, type ProductionSource, type ProjectRecord } from "@thinnytt/shared";
import { api, openExternalUrl } from "../../api";
import { labelColon, useLang, useT } from "../../i18n";
import { formatRelativeTime } from "../../projectUtils";
import { ConsoleSelect, type ConsoleSelectOption } from "../ConsoleSelect";

export interface BranchesViewProps {
  project: ProjectRecord;
  branches: ProjectBranches | null;
  error: string | null;
  /** Reads the branches again. */
  onRefresh: () => void;
}

export type BranchWrite =
  | { kind: "create"; name: string; from?: string }
  | { kind: "switch"; name: string }
  | { kind: "push"; name: string }
  | { kind: "delete"; name: string }
  | { kind: "fetch" };

/** Sends a write on the branches: the answer holds the branches as they are now, or git's words. */
export async function sendBranchWrite(projectId: string, write: BranchWrite): Promise<{ branches: ProjectBranches | null; error: string | null }> {
  try {
    const res =
      write.kind === "create"
        ? await api.createProjectBranch(projectId, { name: write.name, from: write.from })
        : write.kind === "switch"
          ? await api.switchProjectBranch(projectId, write.name)
          : write.kind === "push"
            ? await api.pushProjectBranch(projectId, write.name)
            : write.kind === "delete"
              ? await api.deleteProjectBranch(projectId, write.name)
              : await api.fetchProjectBranches(projectId);
    return { branches: res.branches, error: null };
  } catch (err) {
    return { branches: null, error: err instanceof Error ? err.message : String(err) };
  }
}

const SOURCE_KEYS = {
  setting: "branchesSourceSetting",
  "remote-head": "branchesSourceRemoteHead",
  main: "branchesSourceMain",
  master: "branchesSourceMain",
  upstream: "branchesSourceUpstream",
} as const satisfies Record<ProductionSource, string>;

/** The section Branches: the production, the build in service, the branches and their actions. */
export const BranchesView: React.FC<BranchesViewProps> = ({ project, branches, error, onRefresh }) => {
  const t = useT();
  const lang = useLang();
  const locale = lang === "fr" ? "fr-FR" : "en-US";
  const [busy, setBusy] = useState(false);
  const [patching, setPatching] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [shown, setShown] = useState<ProjectBranches | null>(null);
  const [name, setName] = useState("");
  const [from, setFrom] = useState("");
  const [confirm, setConfirm] = useState<string | null>(null);
  const data = shown ?? branches;

  // The answer of a write is shown at once, until the read it asks for lands.
  useEffect(() => {
    setShown(null);
  }, [branches]);

  const run = async (write: BranchWrite): Promise<void> => {
    setBusy(true);
    setFailure(null);
    const answer = await sendBranchWrite(project.id, write);
    setBusy(false);
    if (answer.error) setFailure(answer.error);
    // The branches answered are shown at once, until the read asked for below lands and replaces them.
    if (answer.branches) {
      setShown(answer.branches);
      setConfirm(null);
      onRefresh();
    }
  };

  if (error) {
    return (
      <div className="strips-empty">
        <strong>{t("branchesUnavailable")}</strong>
        <span>{error}</span>
      </div>
    );
  }
  if (!data) return null;
  if (!data.isRepo) return <p className="journal-empty">{t("changelogNoRepo")}</p>;

  const nowMs = Date.now();
  const everyName = [...data.local.map((branch) => branch.name), ...data.remote.map((branch) => branch.name)];
  const productionOptions: ConsoleSelectOption[] = [{ value: "", label: t("branchesProductionAuto") }, ...everyName.map((value) => ({ value, label: value }))];
  const fromOptions: ConsoleSelectOption[] = [{ value: "", label: t("branchesFromCurrent") }, ...data.local.map((branch) => ({ value: branch.name, label: branch.name }))];
  const nameInvalid = name.length > 0 && !isValidBranchName(name);
  const locked = busy || !data.canSwitch.ok;
  const inService = data.inService;

  return (
    <div className="brs">
      {failure ? <p className="journal-empty t-error">{failure}</p> : null}
      {data.canSwitch.ok ? null : <p className="journal-empty">{t("branchesBusy", { n: data.canSwitch.busySessions })}</p>}

      <section className="journal-section" aria-labelledby="brs-production">
        <h2 id="brs-production" className="journal-head">{t("branchesProductionHead")}</h2>
        <div className="brs-production">
          <p className="brs-line">
            {data.production.ref ? (
              <>
                <b>{data.production.ref}</b>
                {data.production.source ? ` · ${t(SOURCE_KEYS[data.production.source])}` : ""}
                {data.production.head ? ` · ${data.production.head.short} · ${formatRelativeTime(data.production.head.at, lang, nowMs)}` : ""}
              </>
            ) : (
              t("changelogProductionNone")
            )}
          </p>
          <div className="brs-set">
            <span>{t("branchesProductionSet")}</span>
            <ConsoleSelect
              value={project.productionBranch ?? ""}
              options={productionOptions}
              disabled={busy || patching}
              ariaLabel={t("branchesProductionSet")}
              onChange={(value) => {
                setPatching(true);
                void api
                  .updateProject(project.id, { productionBranch: value || null })
                  .then(
                    () => onRefresh(),
                    (err) => setFailure(err instanceof Error ? err.message : String(err)),
                  )
                  .finally(() => setPatching(false));
              }}
            />
          </div>
        </div>
        {inService ? (
          <p className="brs-service">
            {t("branchesInServiceHead")}
            {labelColon(lang)}
            {inService.builtAt ? t("branchesInServiceBuilt", { date: new Date(inService.builtAt).toLocaleString(locale) }) : ""}
            {inService.commit ? ` · ${t("branchesInServiceCommit", { commit: inService.commit.slice(0, 7) })}` : ""}
            {` · ${inService.dirty ? t("branchesInServiceDirty") : t("branchesInServiceClean")}`}
            {inService.commitsSince !== null ? ` · ${t("branchesInServiceSince", { n: inService.commitsSince })}` : ""}
          </p>
        ) : null}
      </section>

      <section className="journal-section" aria-labelledby="brs-new">
        <h2 id="brs-new" className="journal-head">{t("branchesNewHead")}</h2>
        <div className="brs-form">
          <label className="brs-field">
            <span>{t("branchesNameLabel")}</span>
            <input className="report-search" value={name} disabled={locked} aria-invalid={nameInvalid} onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="brs-field">
            <span>{t("branchesFromLabel")}</span>
            <ConsoleSelect value={from} options={fromOptions} disabled={busy} ariaLabel={t("branchesFromLabel")} onChange={setFrom} />
          </label>
          <button
            type="button"
            className="btn btn-sm"
            disabled={locked || nameInvalid || name.trim().length === 0}
            onClick={() => void run({ kind: "create", name: name.trim(), from: from || undefined }).then(() => setName(""))}
          >
            {t("branchesCreate")}
          </button>
          {nameInvalid ? <span className="brs-hint">{t("branchesNameInvalid")}</span> : null}
        </div>
        <button type="button" className="btn btn-sm brs-fetch" disabled={busy} onClick={() => void run({ kind: "fetch" })}>
          {t("branchesFetch")}
        </button>
      </section>

      <section className="journal-section" aria-labelledby="brs-local">
        <h2 id="brs-local" className="journal-head">
          {t("branchesLocalHead")}
          <span className="report-count">{data.local.length}</span>
        </h2>
        {data.local.length === 0 ? <p className="journal-empty">{t("reportNone")}</p> : null}
        <ul className="clog-list">
          {data.local.map((branch) => (
            <BranchRow
              key={branch.name}
              branch={branch}
              pullRequestUrl={branch.isCurrent ? data.pullRequestUrl : null}
              canSwitch={data.canSwitch.ok}
              busy={busy}
              confirm={confirm}
              nowMs={nowMs}
              onConfirm={setConfirm}
              onWrite={(write) => void run(write)}
            />
          ))}
        </ul>
      </section>

      {data.remote.length > 0 ? (
        <section className="journal-section" aria-labelledby="brs-remote">
          <h2 id="brs-remote" className="journal-head">{t("branchesRemoteHead")}</h2>
          <details>
            <summary className="brs-summary">{t("branchesRemoteShow", { n: data.remote.length })}</summary>
            <ul className="clog-list">
              {data.remote.map((branch) => (
                <li key={branch.name} className="clog-item">
                  <div className="brs-remote-row">
                    <span className="brs-name">{branch.name}</span>
                    <span className="clog-meta">{branch.head ? `${branch.head.short} · ${formatRelativeTime(branch.head.at, lang, nowMs)}` : ""}</span>
                    <button type="button" className="mini-btn" disabled={locked} onClick={() => void run({ kind: "switch", name: branch.name })}>
                      {t("branchesFollow")}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </details>
        </section>
      ) : null}
    </div>
  );
};

const BranchRow: React.FC<{
  branch: BranchInfo;
  pullRequestUrl: string | null;
  canSwitch: boolean;
  busy: boolean;
  confirm: string | null;
  nowMs: number;
  onConfirm: (name: string | null) => void;
  onWrite: (write: BranchWrite) => void;
}> = ({ branch, pullRequestUrl, canSwitch, busy, confirm, nowMs, onConfirm, onWrite }) => {
  const t = useT();
  const lang = useLang();
  const marks = [branch.isCurrent ? t("branchesCurrent") : null, branch.isProduction ? t("branchesProductionMark") : null, branch.merged ? t("branchesMerged") : null].filter(Boolean);
  const distance =
    branch.upstream && branch.ahead !== null && branch.behind !== null ? t("branchesDistance", { ahead: branch.ahead, behind: branch.behind, name: branch.upstream }) : t("branchesNoUpstream");
  const last = branch.head ? `${branch.head.short} · ${formatRelativeTime(branch.head.at, lang, nowMs)}` : "";
  const deletable = branch.merged === true && !branch.isCurrent && !branch.isProduction;

  return (
    <li className="clog-item">
      <div className="brs-row">
        <div className="brs-main">
          <div>
            <span className="brs-name">{branch.name}</span>
            {marks.length > 0 ? <span className="brs-marks"> · {marks.join(" · ")}</span> : null}
          </div>
          <div className="clog-meta">{[distance, last].filter(Boolean).join(" · ")}</div>
          {branch.head?.subject ? <div className="brs-subject">{branch.head.subject}</div> : null}
        </div>
        <div className="brs-actions">
          {pullRequestUrl ? (
            <button type="button" className="mini-btn" onClick={() => openExternalUrl(pullRequestUrl)}>
              {t("branchesPullRequest")}
            </button>
          ) : null}
          {!branch.isCurrent ? (
            <button type="button" className="mini-btn" disabled={busy || !canSwitch} onClick={() => onWrite({ kind: "switch", name: branch.name })}>
              {t("branchesActivate")}
            </button>
          ) : null}
          <button type="button" className="mini-btn" disabled={busy} onClick={() => onWrite({ kind: "push", name: branch.name })}>
            {t("branchesPush")}
          </button>
          {deletable ? (
            <button
              type="button"
              className={`mini-btn${confirm === branch.name ? " btn-danger" : ""}`}
              disabled={busy}
              onClick={() => (confirm === branch.name ? onWrite({ kind: "delete", name: branch.name }) : onConfirm(branch.name))}
            >
              {confirm === branch.name ? t("branchesConfirmDelete") : t("branchesDelete")}
            </button>
          ) : null}
        </div>
      </div>
    </li>
  );
};
```

In `ReportTab.tsx`, the third section becomes:

```tsx
      ) : section === "changelog" ? (
        <ChangelogSection project={project} refreshKey={refreshKey} onChooseProduction={() => setSection("branches")} />
      ) : (
        <BranchesSection project={project} refreshKey={refreshKey} />
      )}
```

with the import of `BranchesView`, and `BranchesSection` defined beside `ChangelogSection`:

```tsx
const BranchesSection: React.FC<{ project: ProjectRecord; refreshKey: number }> = ({ project, refreshKey }) => {
  const read = useCallback((id: string) => api.getProjectBranches(id).then((res) => res.branches), []);
  // Seven git commands a read: the branches follow the key five seconds apart at the least, and at once after a write.
  const { data, error, again } = useProjectRead(project.id, refreshKey, read, { minIntervalMs: 5_000 });
  return <BranchesView project={project} branches={data} error={error} onRefresh={again} />;
};
```

- [ ] **Step 5: The strings and the styles**

In `packages/ui/src/i18n.ts` (`dict.fr`, then `dict.en`):

| key | fr | en |
|---|---|---|
| `branchesUnavailable` | Les branches n'ont pas pu être lues. | The branches could not be read. |
| `branchesBusy` | {n} session(s) au travail dans ce dossier : attends leur fin pour changer de branche. | {n} session(s) at work in this folder: wait for them before switching. |
| `branchesProductionHead` | Production | Production |
| `branchesProductionSet` | Référence de production | Production reference |
| `branchesProductionAuto` | Automatique | Automatic |
| `branchesSourceSetting` | fixée par toi | set by you |
| `branchesSourceRemoteHead` | branche par défaut du dépôt distant | default branch of the remote |
| `branchesSourceMain` | branche principale | main branch |
| `branchesSourceUpstream` | branche suivie par la branche courante | remote followed by the current branch |
| `branchesInServiceHead` | En service sur ce Mac | In service on this Mac |
| `branchesInServiceBuilt` | Build du {date} | Built on {date} |
| `branchesInServiceCommit` | commit {commit} | commit {commit} |
| `branchesInServiceDirty` | fichiers modifiés au moment du build | files modified when built |
| `branchesInServiceClean` | arbres propres au moment du build | clean tree when built |
| `branchesInServiceSince` | {n} commit(s) depuis | {n} commit(s) since |
| `branchesNewHead` | Nouvelle branche | New branch |
| `branchesNameLabel` | Nom | Name |
| `branchesFromLabel` | Depuis | From |
| `branchesCreate` | Créer et activer | Create and switch |
| `branchesNameInvalid` | Ce nom n'est pas un nom de branche valide. | This name is not a valid branch name. |
| `branchesFetch` | Relire la distante | Fetch |
| `branchesLocalHead` | Branches locales | Local branches |
| `branchesRemoteHead` | Branches distantes | Remote branches |
| `branchesRemoteShow` | Afficher les {n} branches distantes | Show the {n} remote branches |
| `branchesFollow` | Suivre | Track |
| `branchesCurrent` | courante | current |
| `branchesMerged` | fusionnée dans la production | merged into production |
| `branchesDistance` | suit {name} : {ahead} en avance, {behind} en retard | follows {name}: {ahead} ahead, {behind} behind |
| `branchesNoUpstream` | aucune branche distante | no remote branch |
| `branchesActivate` | Activer | Switch |
| `branchesPush` | Pousser | Push |
| `branchesDelete` | Supprimer | Delete |
| `branchesConfirmDelete` | Confirmer la suppression | Confirm deletion |
| `branchesPullRequest` | Demande de fusion | Pull request |

Append to `packages/ui/src/console.css`:

```css
/* ============ The section Branches: the production and the branches of a project ============ */
.brs { display: flex; flex-direction: column; gap: var(--sp-2); }
.brs-production { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--sp-4); }
.brs-line { margin: 0; font-size: var(--fs-14); color: var(--console-text); }
.brs-line b { font-family: var(--font-mono); font-weight: 600; }
.brs-service { margin: var(--sp-2) 0 0; font-size: var(--fs-12); color: var(--console-text-muted); }
.brs-set { display: flex; align-items: center; gap: var(--sp-2); font-size: var(--fs-12); color: var(--console-text-muted); }
.brs-form { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--sp-4); margin-bottom: var(--sp-2); }
.brs-fetch { align-self: flex-start; }
.brs-field { display: flex; flex-direction: column; gap: var(--sp-1); font-size: var(--fs-12); color: var(--console-text-muted); }
.brs-hint { font-size: var(--fs-12); color: var(--console-text-muted); }
.brs-row { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: var(--sp-2) var(--sp-4); padding: var(--sp-2) 0; }
.brs-main { min-width: 0; }
.brs-name { font-family: var(--font-mono); font-size: var(--fs-14); font-weight: 600; color: var(--console-text); }
.brs-marks { font-size: var(--fs-12); color: var(--console-text-muted); }
.brs-subject { margin-top: var(--sp-1); font-size: var(--fs-12); color: var(--console-text); }
.brs-actions, .brs-remote-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-1); }
.brs-remote-row { justify-content: space-between; padding: var(--sp-2) 0; }
.brs-summary { cursor: pointer; font-size: var(--fs-12); color: var(--console-text-muted); }
```

- [ ] **Step 6: Run the tests**

Run: `bun test ./packages/ui/tests/branches-view.test.tsx ./packages/ui/tests/design-system.test.ts`
Expected: PASS.
Run: `bun run typecheck`
Expected: clean.

---

### Task 11: The stamp of the build

**Files:**
- Create: `scripts/build-stamp.ts`, `packages/daemon/src/build-stamp.ts`
- Modify: `scripts/build-app.sh` (after the block of the ACP bridge, line 129, before line 131), `packages/daemon/src/server.ts` (`VERSION` near line 101, `/health` near line 384), `packages/daemon/src/orchestrator.ts` (`OrchestratorOptions` near line 128, the constructor near line 231, the field of Task 6)

**Interfaces:**
- Produces: `BuildStamp`; `readBuildStamp(env?, execPath?): BuildStamp | null`; `/health` answers `build`; `OrchestratorOptions.buildStamp?: BuildStamp | null`.

- [ ] **Step 1: Write the failing test**

Create `packages/daemon/tests/build-stamp.test.ts`:

```ts
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readBuildStamp } from "../src/build-stamp";

describe("the stamp of a build", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  const stamp = (content: string): string => {
    const dir = mkdtempSync(join(tmpdir(), "thinny-stamp-"));
    dirs.push(dir);
    const file = join(dir, "build.json");
    writeFileSync(file, content);
    return file;
  };

  test("reads the commit, the dates, the folder and the state of the tree", () => {
    const file = stamp(JSON.stringify({ commit: "dbaefa0", commitAt: "2026-12-16T15:11:01+01:00", builtAt: "2026-12-16T14:28:35.467Z", sourcePath: "/Users/me/Projects/ThinnyTT", dirty: true, version: "0.1.0" }));
    expect(readBuildStamp({ THINNY_BUILD_STAMP: file }, "/nowhere/bin")).toEqual({
      commit: "dbaefa0",
      commitAt: "2026-12-16T15:11:01+01:00",
      builtAt: "2026-12-16T14:28:35.467Z",
      sourcePath: "/Users/me/Projects/ThinnyTT",
      dirty: true,
      version: "0.1.0",
    });
  });

  test("answers null for a file that is not there, and for one that is not JSON", () => {
    expect(readBuildStamp({ THINNY_BUILD_STAMP: "/nowhere/build.json" }, "/nowhere/bin")).toBeNull();
    expect(readBuildStamp({ THINNY_BUILD_STAMP: stamp("not json") }, "/nowhere/bin")).toBeNull();
    expect(readBuildStamp({}, "/nowhere/bin")).toBeNull();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test ./packages/daemon/tests/build-stamp.test.ts`
Expected: FAIL (cannot find `../src/build-stamp`).

- [ ] **Step 3: The reader and the writer**

Create `packages/daemon/src/build-stamp.ts`:

```ts
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** What the running app was built from, as scripts/build-stamp.ts wrote it beside the daemon. */
export interface BuildStamp {
  commit: string | null;
  commitAt: string | null;
  builtAt: string | null;
  /** The folder of the sources the build ran in. */
  sourcePath: string | null;
  /** Whether files were modified in that folder when the build ran. */
  dirty: boolean | null;
  version: string | null;
}

function readStampFile(file: string): BuildStamp | null {
  if (!existsSync(file)) return null;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);
    return {
      commit: text(raw.commit),
      commitAt: text(raw.commitAt),
      builtAt: text(raw.builtAt),
      sourcePath: text(raw.sourcePath),
      dirty: typeof raw.dirty === "boolean" ? raw.dirty : null,
      version: text(raw.version),
    };
  } catch {
    return null;
  }
}

/** The stamp of the build: where the override of a test names it, else beside the binary. */
export function readBuildStamp(env: Record<string, string | undefined> = process.env, execPath: string = process.execPath): BuildStamp | null {
  const override = env.THINNY_BUILD_STAMP;
  if (override) return readStampFile(override);
  return readStampFile(join(dirname(execPath), "build.json"));
}
```

Create `scripts/build-stamp.ts`:

```ts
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
```

with `import { writeFileSync } from "node:fs";` at the top.

- [ ] **Step 4: The stamp in the build, and in `/health`**

In `scripts/build-app.sh`, after the `fi` that closes the block of the ACP bridge (line 129) and before the line `echo "[ThinnyTT] Writing Contents/Info.plist..."`:

```bash
echo "[ThinnyTT] Writing the stamp of the build..."
(cd "$ROOT_DIR" && bun scripts/build-stamp.ts "$RESOURCES_DIR/build.json" 0.1.0)
```

In `packages/daemon/src/server.ts`, near `const VERSION = "0.1.0";` (line 101):

```ts
const BUILD = readBuildStamp();
```

with `import { readBuildStamp } from "./build-stamp";` at the top, and in the answer of `/health` (near line 386), after `agentsDetected: agents,`:

```ts
          build: BUILD,
```

In `packages/daemon/src/orchestrator.ts`: `OrchestratorOptions` (near line 128) gains:

```ts
  /** What the app in service was built from. Read beside the binary when not given. */
  buildStamp?: BuildStamp | null;
```

The field declared in Task 6 becomes, with the other readonly fields (near line 187):

```ts
  private readonly buildStamp: BuildStamp | null;
```

and in the constructor (near line 239), where `this.specialists` is set:

```ts
    this.buildStamp = options.buildStamp === undefined ? readBuildStamp() : options.buildStamp;
```

with `import { readBuildStamp, type BuildStamp } from "./build-stamp";`. The tests pass `buildStamp: null` in `startQuietServer` (add it to both constructor calls of `tests/support/quietServer.ts`) so that a stamp beside the test binary is never read.

- [ ] **Step 5: Run the tests**

Run: `bun test ./packages/daemon/tests/build-stamp.test.ts ./packages/daemon/tests/project-branches-routes.test.ts`
Expected: PASS.
Run: `bun run typecheck`
Expected: clean.

---

### Task 12: Real paths, bundle, deployment

**Files:** none created; the tree as the eleven tasks left it.

- [ ] **Step 1: Prove the builders on the real folders, read-only**

Run, from `packages/daemon` (the builders walk and parse, they write nothing):

```bash
cd /Users/anthonybailly/Projects/ThinnyTT/packages/daemon && bun -e '
import { buildProjectReport, buildProjectTreeNodes, readReportSignatureOnDisk, reportSignature } from "./src/project-report";
import { readGitBranches, readGitChangelog } from "./src/git";
const path = "/Users/anthonybailly/Projects/ThinnyTT";
const built = buildProjectReport({ project: { id: "x", name: "x", path, defaultAgent: "claude", gitBranch: null, createdAt: "", updatedAt: "" } });
const changelog = await readGitChangelog(path, null);
const branches = await readGitBranches(path, null, null);
console.log(JSON.stringify({
  modules: built.modules.map((m) => m.name), edges: built.edges.length, entities: built.entities.length, relations: built.relations.length,
  scanned: built.scannedFiles, capped: built.capped, root: buildProjectTreeNodes(path).children?.map((n) => n.name),
  stale: readReportSignatureOnDisk(path) !== reportSignature(built.markdown),
  production: changelog?.production, toShip: changelog?.toShip, unpushed: changelog?.unpushed, total: changelog?.total,
  local: branches?.local.map((b) => [b.name, b.ahead]), merged: branches?.merged,
}, null, 1));'
```

Expected: `production.ref` is `origin/feat/dsh-harness-features` with the source `upstream` (the repository has no `main`); `toShip` 2 (the two commits ahead of that remote branch, which is the production reference), `unpushed` 2, `total` 5; `modules` holds `packages/daemon`, `packages/shared`, `packages/ui`; `stale` is `true`; nothing throws. Add `/Users/anthonybailly/Projects/anyDash` and `/Users/anthonybailly/Projects/wag3s-b2b` when they exist: nothing may throw on a folder that is not a repository, nor on one without `main`.

- [ ] **Step 2: Run everything**

Run: `bun run typecheck`
Expected: clean on the three packages.
Run: `bun run test`
Expected: all green. If the single run dies at the swap limit of the Mac (`sysctl vm.swapusage`), run the packages apart: `bun test --timeout 20000 ./packages/shared/tests ./packages/ui/tests`, then the daemon by slices of files.
Run: `bun test /Users/anthonybailly/Projects/ThinnyTT/tests/e2e-bundle.test.ts`
Expected: 8 green (on the bundle in service, before the deployment).

- [ ] **Step 3: Build and rehearse**

Read `startedAt` in `~/.thinnytt/daemon.json` (through `jq 'del(.token, .hookSecret)'`) and the dates of `dist/ThinnyTT.app/Contents/Resources/thinny-daemon` and of `Contents/Resources/ui`: another session may have built since this plan began. If a build is newer than the edits of this plan, read what it holds before going on.

```bash
mkdir -p /tmp/thinny-steering-1 && cd /Users/anthonybailly/Projects/ThinnyTT && bun build --compile packages/daemon/src/index.ts --outfile /tmp/thinny-steering-1/thinny-daemon && bun run build:ui
```

Prove the new code is inside the binary:

```bash
/usr/bin/grep -a -c -F "ALTER TABLE projects ADD COLUMN production_branch" /tmp/thinny-steering-1/thinny-daemon
```

Expected: 1 or more (0 in the binary in service).

Rehearse on a fake home (an empty base; nothing of the user is read):

```bash
mkdir -p /tmp/thinny-steering-1/home && cd /Users/anthonybailly/Projects/ThinnyTT && env -i HOME=/tmp/thinny-steering-1/home PATH=/usr/bin:/bin THINNY_DB_PATH=/tmp/thinny-steering-1/x.sqlite THINNY_PORT=47999 THINNY_TOKEN=steering1-rehearsal THINNY_WRITE_DAEMON_JSON=false THINNY_UI_DIR=dist/ThinnyTT.app/Contents/Resources/ui /tmp/thinny-steering-1/thinny-daemon
```

in the background, then:

```bash
curl -s http://127.0.0.1:47999/health
curl -s -X POST -H "Authorization: Bearer steering1-rehearsal" -H "Content-Type: application/json" -d '{"path":"/Users/anthonybailly/Projects/ThinnyTT","name":"ThinnyTT"}' http://127.0.0.1:47999/api/projects
```

Read the id answered, then `GET /api/projects/<id>/report`, `/changelog` and `/branches` with the same header: each answers 200 with the figures of Step 1. `/health` answers `build: null` (the binary of the rehearsal stands alone, with no stamp beside it). Stop the rehearsal with the task stopper, then delete `/tmp/thinny-steering-1` at the end of the task.

- [ ] **Step 4: Deploy**

Only if no session driven by the daemon is running or waiting: `GET /api/sessions?activeOnly=true` on the live daemon (its token read by `$(jq -r '.token' ~/.thinnytt/daemon.json)`, never printed) lists the sessions that are not closed; a session with the origin `discovered` is the user's own and survives a relaunch.

1. `cd /Users/anthonybailly/Projects/ThinnyTT && ditto dist/ThinnyTT.app "dist/backup/ThinnyTT-before-steering-1-$(date +%Y-%m-%d-%H%M).app"`
2. Stop by pid: the `pid` of `daemon.json` is the daemon; its parent is the shell. `TERM` the shell, then the daemon a second later.
3. `cp /tmp/thinny-steering-1/thinny-daemon dist/ThinnyTT.app/Contents/Resources/thinny-daemon`
4. `rm -rf dist/ThinnyTT.app/Contents/Resources/ui && ditto packages/ui/dist dist/ThinnyTT.app/Contents/Resources/ui`
5. `cd /Users/anthonybailly/Projects/ThinnyTT && bun scripts/build-stamp.ts dist/ThinnyTT.app/Contents/Resources/build.json 0.1.0`
6. `codesign --force --deep --sign - --requirements '=designated => identifier "com.thinnytt.app"' dist/ThinnyTT.app`
7. `open dist/ThinnyTT.app`

- [ ] **Step 5: Verify what runs**

- `curl -s http://127.0.0.1:47321/health` answers `build.commit` (a hash), `build.dirty` and `build.builtAt` (within minutes).
- `/usr/bin/grep -c "Dépendances entre modules" packages/ui/dist/assets/*.js` finds the new strings in the script built.
- `bun test /Users/anthonybailly/Projects/ThinnyTT/tests/e2e-bundle.test.ts`: 8 green.
- In the console (a driven browser on the real console, the token never in a tool call: the relay of 2026-12-15 under `/tmp`): open a project, the tab Rapport: the graph of its modules, the tree, the entities; the section Changelog: for ThinnyTT, 5 commits, production `origin/feat/dsh-harness-features`, 2 not pushed; the section Branches: the same, and "En service sur ce Mac" with the commit and the date of the build. Nothing overflows at 1440, 1200 and 900 px.
- Delete the rehearsal folder and the compiled copy. Keep the backup until he has seen the tab.

- [ ] **Step 6: Tell him**

The report says: what was built, the figures read on his real folders, the decisions taken in his place (the spec lists nineteen; those of this part are the first six and the last two), what was not verified, and that nothing is committed.

---

### Task 13: What the final review found

**Context:** The final review of the plan (one reviewer, the fifty files read together) approved it with five minors and five nits, written after the deployment of Task 12. This task closes them. It ships with the deployment of the next plan.

**Files:**
- Modify: `packages/shared/src/branches.ts` (the types `ProjectChangelog`, `ProjectBranches`, `BranchInfo`; `pullRequestUrl`), `packages/daemon/src/git.ts` (the two readers, the rule of `merged`), `packages/daemon/src/orchestrator.ts` (`changelogOf`, `branchesOf`), `packages/daemon/src/project-report.ts` (the tree at its last depth), `packages/ui/src/components/report/BranchesView.tsx`, `ChangelogView.tsx`, `ReportTab.tsx`, `packages/ui/src/i18n.ts`, `packages/ui/src/console.css`
- Test: `packages/shared/tests/branches.test.ts`, `packages/daemon/tests/git-branches.test.ts`, `packages/daemon/tests/project-branches-routes.test.ts`, `packages/daemon/tests/project-report.test.ts`, `packages/ui/tests/branches-view.test.tsx`, `packages/ui/tests/changelog-view.test.tsx`

**Interfaces:**
- `ProjectChangelog` and `ProjectBranches` gain `readError: string | null`: the words of git, 300 characters at the most, when the folder is a repository and a read failed. Null otherwise. A folder without git keeps `isRepo: false` and no message.
- `ProjectBranches` gains `toShip: number | null` (the commits the current branch holds beyond the reference of production) and `behind: number | null` (the reverse).
- `canSwitch` gains `busy: string[]`: the titles of the sessions at work in the folder, five at the most.
- `merged` on a local branch means: production holds it, and `git branch -d` would delete it (it is held by its remote when it follows one, by HEAD otherwise).
- `pullRequestUrl(remoteUrl, ref, current)` answers null when the compare would set a branch against itself (`ref` is `current` or `origin/<current>`).

- [ ] **Step 1: A read of git that fails is not "not a repository"**

Write first, in `packages/daemon/tests/git-branches.test.ts`: on the fixture, make the head of the repository unreadable (`chmodSync(join(fixture.repo, ".git", "HEAD"), 0o000)`), read the changelog and the branches, expect `isRepo: true` and a `readError` that holds the words of git (match `/denied|not a git repository|fatal/i`), then give the mode back (`0o644`) in a `finally`. Run: the two tests fail.

Then in `packages/daemon/src/git.ts`: the first call of each reader is the one that tells a repository (`rev-parse --is-inside-work-tree`); it now goes through the helper that keeps the error of git (read `runGit`, line 30). A failure that says "not a git repository" answers null as before. Any other failure answers the shape of a repository with `readError` cut at 300 characters. A later command that answers null where the code expected text sets `readError` to `"Git did not answer."` when it is still null. `changelogOf` and `branchesOf` carry the field through; `emptyChangelog()` carries `readError: null`.

In the console: when `readError` is set, `ChangelogView` and `BranchesView` show the block they already show for a failed request (`changelogUnavailable` or `branchesUnavailable`, then the message), never the line of a folder without git. Test in `packages/ui/tests/branches-view.test.tsx` and `changelog-view.test.tsx`: a fixture with `readError: "fatal: unable to access '.git/HEAD'"` shows that text and not "not a git repository".

- [ ] **Step 2: The two figures of production in the section Branches**

In `readGitBranches`, the `Promise.all` reads two counts more: `rev-list --count <ref>..HEAD` (`toShip`) and `rev-list --count HEAD..<ref>` (`behind`), null when there is no reference. Tests in `git-branches.test.ts` (the fixture: `toShip` 3, `behind` 0; with the setting `"main"`: `toShip` 0, `behind` 0) and in `project-branches-routes.test.ts` where the shape is pinned.

In `BranchesView`, under the line of production, a second line holds two figures: `{n} à mettre en production` as a button (it asks the tab to show the changelog filtered on what is to ship) and `{n} en avance sur la branche` as text; each only when its count is not null. `BranchesView` gains a prop `onShowToShip: () => void`; `ReportTab` gives it a function that sets the section to `"changelog"` and passes `toShipFirst` to `ChangelogSection`, which gives it to `ChangelogView` as the first value of its state `toShipOnly` (the section is mounted again each time it is shown, so the first value is read then). Strings: `branchesToShip` ("{n} à mettre en production" / "{n} to ship"), `branchesBehind` ("{n} en avance sur la branche" / "{n} ahead of the branch"). Test in `branches-view.test.tsx`: the fixture (`toShip: 2`, `behind: 1`) shows both, and a fixture with nulls shows neither.

- [ ] **Step 3: The sessions at work are named**

In `branchesOf`, `canSwitch` gains `busy`: the titles of the sessions counted, five at the most. Test in `project-branches-routes.test.ts`, in the test that refuses the switch: `busy` holds the title of the session at work. In `BranchesView`, the line `branchesBusy` is followed by their names: `branchesBusyNames` ("En travail : {names}." / "At work: {names}."). Test in `branches-view.test.tsx`.

- [ ] **Step 4: The mark "fusionnée" promises only what git will do**

In `readGitBranches`, a local branch is `merged` when production holds it and git would delete it with `-d`: held by the remote it follows, or by HEAD when it follows none. Read the branches HEAD holds with one more `git branch --merged HEAD`; for a merged branch that follows a remote, one `merge-base --is-ancestor <branch> <remote>` (the merged branches are few). The list `merged` follows. Test in `git-branches.test.ts`: a branch held by production and by HEAD is marked; a branch held by production alone (create `side` from `main`, then move `main` forward in the fixture of that test alone) is not marked and shows no "Supprimer" (test in `branches-view.test.tsx` with `merged: false`).

- [ ] **Step 5: The nits**

1. `pullRequestUrl` answers null when the compare sets a branch against itself; test in `packages/shared/tests/branches.test.ts`. ThinnyTT today: the button "Demande de fusion" leaves its current row.
2. The input of the name of a branch gets its own class `brs-input` (the rule of `.report-search` is written for both selectors); its `aria-label` is `branchesNameLabel`.
3. The commits left out because their subject is empty are not counted in "et N autres": in `readGitChangelog`, `total` is the count of git less the records the parser left out (count the records of the log, cut at `0x1e`, against `commits.length`). Test in `git-branches.test.ts` with one commit whose subject is empty (`--allow-empty-message`).
4. A folder at the fifth depth of the tree (`TREE_VIEW_MAX_DEPTH`) says in `more` how many entries it holds instead of opening empty: read its count without walking it. Test in `project-report.test.ts`.
5. The dead keys `projectInspectTab` and `commitTypeOther` leave `i18n.ts` (the thirteen `inspect*` keys wait for the plan on skills, which may use them again).
6. A comment above `.clog-detail` says that its `padding-left: 96px` lines up with the column of the subject in `.clog-line`.

- [ ] **Step 6: Run the tests**

One file at a time, by its path: the six test files above, then `./packages/ui/tests/design-system.test.ts`, `./packages/ui/tests/project-journal-view.test.tsx`, `./packages/daemon/tests/project-report-routes.test.ts`, `./packages/daemon/tests/remote-access.test.ts`. Expected: all green.
Run: `bun run typecheck`. Expected: clean on the three packages.

As written (2026-12-17), after the review of the task; the tree is the truth:

- Git gives the same message ("not a git repository") for a plain folder and for a repository whose `.git` cannot be read (verified by hand). The probe answers null (no repository) only when the folder holds no `.git`, and when the folder no longer exists; with a `.git`, a failure answers the shape of a repository with the words of git (300 characters at the most) in `readError`. The match is made on the English words of git (the git of the Mac answers English under a French locale too).
- The figures 0 and 0 of step 2 hold in a repository of that test alone; on the shared fixture they are 3 and 0.
- The scenario of step 4 (a branch held by production alone) is built with main moved forward and pushed, and `side` created from the moved main.
- The mark "merged" follows `git branch -d` exactly: a branch its upstream holds; a branch HEAD holds when the reference of its upstream no longer exists (`rev-parse --verify --quiet` is asked first: a merge-base that fails on an upstream still there means the upstream does not hold the branch, and git then refuses the deletion); a branch HEAD holds when it follows no upstream. The production branch is never marked.
- The button "N à mettre en production" shows only above zero: at zero it opened a changelog filtered on nothing, with its toggle hidden.
- A repository without commits still answers null; a bare repository answers "Git did not answer.".
- The record separator of the count is written `String.fromCharCode(30)`.
- The tests hold: `branches.test.ts` 7, `git-branches.test.ts` 13, `project-branches-routes.test.ts` 7, `project-report.test.ts` 22, `branches-view.test.tsx` 10, `changelog-view.test.tsx` 5.
