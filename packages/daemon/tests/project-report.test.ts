import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BaseSkill, ProjectRecord, ReportTreeNode, SkillSourceInfo } from "@thinnytt/shared";
import {
  buildProjectReport,
  buildProjectTree,
  buildProjectTreeNodes,
  detectStack,
  parseEntities,
  parseModuleEdges,
  projectReportPath,
  readProjectReportStatus,
  readReportSignatureOnDisk,
  renderClassDiagram,
  renderModuleDiagram,
  renderProjectTree,
  reportSignature,
  skillsOfProject,
  walkProjectFiles,
  writeProjectReport,
} from "../src/project-report";

const AT = "2026-12-15T10:00:00.000Z";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "thinny-report-"));
  dirs.push(dir);
  return dir;
}

function projectRecord(path: string, skills: ProjectRecord["skills"] = { sources: [], skills: [] }): ProjectRecord {
  return {
    id: "p-atelier",
    name: "Atelier",
    path,
    defaultAgent: "claude",
    gitBranch: "main",
    skills,
    instructions: "",
    createdAt: AT,
    updatedAt: AT,
  };
}

/** A project of three kinds: an app of TypeScript, a model of Python, and a base of SQL. */
function writeSampleProject(dir: string): void {
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "atelier",
      dependencies: { react: "19.0.0", zod: "^3.0.0" },
      devDependencies: { typescript: "^5.0.0", vite: "^6.0.0" },
    }),
  );
  writeFileSync(join(dir, "bun.lock"), "{}");
  mkdirSync(join(dir, "core"), { recursive: true });
  mkdirSync(join(dir, "ui"), { recursive: true });
  writeFileSync(
    join(dir, "core", "engine.ts"),
    [
      "import { Widget } from \"../ui/widgets\";",
      "export interface Config {",
      "  name: string;",
      "}",
      "export class Engine implements Config {",
      "  name = \"engine\";",
      "  render(widget: Widget): string {",
      "    return widget.draw();",
      "  }",
      "}",
    ].join("\n"),
  );
  writeFileSync(join(dir, "ui", "widgets.ts"), "export class Widget {\n  draw(): string {\n    return \"\";\n  }\n}\n");
  writeFileSync(join(dir, "app.ts"), "import { Engine } from \"./core/engine\";\nexport const engine = new Engine();\n");
  mkdirSync(join(dir, "model"), { recursive: true });
  writeFileSync(join(dir, "model", "animal.py"), "class Animal:\n    legs = 4\n\n\nclass Dog(Animal):\n    pass\n");
  writeFileSync(
    join(dir, "model", "schema.sql"),
    "CREATE TABLE IF NOT EXISTS owners (id TEXT PRIMARY KEY);\nCREATE TABLE pets (id TEXT PRIMARY KEY, owner_id TEXT REFERENCES owners(id));\n",
  );
}

describe("what a folder of a project says", () => {
  test("reads the tree shallow folders first, and leaves the dependencies out", () => {
    const dir = tempDir();
    writeSampleProject(dir);
    mkdirSync(join(dir, "node_modules", "react"), { recursive: true });
    writeFileSync(join(dir, "node_modules", "react", "index.js"), "module.exports = {};");
    const tree = buildProjectTree(dir);
    expect(tree.split("\n")[0]).toBe(".");
    expect(tree).toContain("core/");
    expect(tree).toContain("package.json");
    expect(tree).not.toContain("node_modules");
  });

  test("detects the languages of the source files and what the markers name", () => {
    const dir = tempDir();
    writeSampleProject(dir);
    const files = [join(dir, "core", "engine.ts"), join(dir, "ui", "widgets.ts"), join(dir, "app.ts"), join(dir, "model", "animal.py")];
    const stack = detectStack(dir, files);
    expect(stack.languages[0]).toEqual({ language: "TypeScript", files: 3 });
    expect(stack.languages.find((item) => item.language === "Python")?.files).toBe(1);
    const names = stack.tools.map((item) => item.name);
    expect(names).toContain("React");
    expect(names).toContain("Vite");
    expect(names).toContain("TypeScript");
    expect(names).toContain("Bun (bun.lock)");
  });

  test("passes over the hidden folders the tools leave behind, and keeps the ones of the project", () => {
    const dir = tempDir();
    writeSampleProject(dir);
    mkdirSync(join(dir, ".mimosa", "history"), { recursive: true });
    writeFileSync(join(dir, ".mimosa", "history", "run.json"), "{}");
    mkdirSync(join(dir, ".superpowers", "sdd"), { recursive: true });
    writeFileSync(join(dir, ".superpowers", "sdd", "probe.ts"), "export const probe = 1;");
    mkdirSync(join(dir, ".github", "workflows"), { recursive: true });
    writeFileSync(join(dir, ".github", "workflows", "ci.yml"), "on: push");
    const tree = buildProjectTree(dir);
    expect(tree).toContain(".github/");
    expect(tree).not.toContain(".mimosa");
    expect(tree).not.toContain(".superpowers");
    expect(walkProjectFiles(dir)).not.toContain(join(dir, ".superpowers", "sdd", "probe.ts"));
  });

  test("names the modules of a monorepo by their package, and follows an import by the name of a package", () => {
    const dir = tempDir();
    for (const name of ["daemon", "shared", "ui"]) mkdirSync(join(dir, "packages", name, "src"), { recursive: true });
    writeFileSync(join(dir, "packages", "shared", "package.json"), JSON.stringify({ name: "@atelier/shared" }));
    writeFileSync(
      join(dir, "packages", "daemon", "src", "orchestrator.ts"),
      'import { db } from "@atelier/shared";\nimport { View } from "../../ui/src/view";\nimport { z } from "zod";\n',
    );
    writeFileSync(join(dir, "packages", "ui", "src", "view.tsx"), 'import { db } from "@atelier/shared/db";\n');
    writeFileSync(join(dir, "packages", "shared", "src", "db.ts"), "export const db = 1;\n");
    const { modules, edges } = parseModuleEdges(dir, walkProjectFiles(dir));
    // An outside package (zod) draws nothing: only the workspaces of the project are its modules.
    expect(modules.map((module) => module.name)).toEqual(["packages/daemon", "packages/shared", "packages/ui"]);
    expect(edges).toEqual([
      { from: "packages/daemon", to: "packages/shared", weight: 1 },
      { from: "packages/daemon", to: "packages/ui", weight: 1 },
      { from: "packages/ui", to: "packages/shared", weight: 1 },
    ]);
  });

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

  test("reads the frameworks of the packages of a monorepo, not only those of its root", () => {
    const dir = tempDir();
    writeSampleProject(dir);
    mkdirSync(join(dir, "packages", "ui"), { recursive: true });
    writeFileSync(
      join(dir, "packages", "ui", "package.json"),
      JSON.stringify({ name: "ui", dependencies: { next: "15.0.0" } }),
    );
    mkdirSync(join(dir, "apps", "api"), { recursive: true });
    writeFileSync(
      join(dir, "apps", "api", "package.json"),
      JSON.stringify({ name: "api", dependencies: { fastify: "^5.0.0" } }),
    );
    const kinds = new Map(detectStack(dir, walkProjectFiles(dir)).tools.map((item) => [item.name, item.kind]));
    expect(kinds.get("Next.js")).toBe("framework");
    expect(kinds.get("Fastify")).toBe("framework");
  });

  test("reads the entities of the source files, and how they relate", () => {
    const dir = tempDir();
    writeSampleProject(dir);
    const files = [join(dir, "core", "engine.ts"), join(dir, "ui", "widgets.ts"), join(dir, "model", "animal.py"), join(dir, "model", "schema.sql")];
    const { entities, relations } = parseEntities(dir, files);
    const byName = new Map(entities.map((entity) => [entity.name, entity]));
    expect(byName.get("Engine")?.kind).toBe("class");
    expect(byName.get("Config")?.kind).toBe("interface");
    expect(byName.get("Widget")?.kind).toBe("class");
    expect(byName.get("Dog")?.kind).toBe("class");
    expect(byName.get("pets")?.kind).toBe("table");
    expect(relations).toContainEqual({ from: "Engine", to: "Config", kind: "implements" });
    expect(relations).toContainEqual({ from: "Dog", to: "Animal", kind: "extends" });
    expect(relations).toContainEqual({ from: "pets", to: "owners", kind: "reference" });
  });

  test("leaves the files of tests out of the entities, and writes a relation once", () => {
    const dir = tempDir();
    writeSampleProject(dir);
    mkdirSync(join(dir, "tests"), { recursive: true });
    writeFileSync(join(dir, "tests", "engine.test.ts"), "class FakeEngine implements Config {}\n");
    writeFileSync(join(dir, "core", "helper.test.ts"), "export class Helper {}\n");
    // The same class met in two files: its relation is written once, not once per file.
    writeFileSync(join(dir, "core", "second.ts"), "export class Engine implements Config {}\n");
    const { entities, relations } = parseEntities(dir, walkProjectFiles(dir));
    const names = entities.map((entity) => entity.name);
    expect(names).toContain("Engine");
    expect(names).not.toContain("FakeEngine");
    expect(names).not.toContain("Helper");
    expect(relations.filter((relation) => relation.from === "Engine" && relation.to === "Config")).toEqual([
      { from: "Engine", to: "Config", kind: "implements" },
    ]);
  });

  test("writes no relation between words that are not names of types", () => {
    const dir = tempDir();
    writeSampleProject(dir);
    // A list of keywords and a line of prose, in strings: they read like declarations to a reader that does not know the language.
    writeFileSync(
      join(dir, "core", "words.ts"),
      [
        "const WORDS = \"interface enum record extends implements public static\";",
        "const BRIEF = \"class mode holds views and implements and depends on them\";",
        "",
      ].join("\n"),
    );
    const { relations } = parseEntities(dir, walkProjectFiles(dir));
    expect(relations).toEqual([
      { from: "Engine", to: "Config", kind: "implements" },
      { from: "Dog", to: "Animal", kind: "extends" },
      { from: "pets", to: "owners", kind: "reference" },
    ]);
  });

  test("reads who imports whom, from one folder of the project to another", () => {
    const dir = tempDir();
    writeSampleProject(dir);
    const files = [join(dir, "core", "engine.ts"), join(dir, "app.ts")];
    const { modules, edges } = parseModuleEdges(dir, files);
    const names = modules.map((module) => module.name);
    expect(names).toContain("core");
    expect(names).toContain("ui");
    expect(names).toContain("(racine)");
    expect(edges).toContainEqual({ from: "core", to: "ui", weight: 1 });
    expect(edges).toContainEqual({ from: "(racine)", to: "core", weight: 1 });
  });

  test("draws the class diagram and the module diagram as Mermaid", () => {
    const dir = tempDir();
    writeSampleProject(dir);
    const files = [join(dir, "core", "engine.ts"), join(dir, "ui", "widgets.ts"), join(dir, "model", "animal.py"), join(dir, "model", "schema.sql")];
    const { entities, relations } = parseEntities(dir, files);
    const classDiagram = renderClassDiagram(entities, relations);
    expect(classDiagram.startsWith("classDiagram")).toBe(true);
    expect(classDiagram).toContain("class Engine");
    expect(classDiagram).toContain("<<interface>>");
    expect(classDiagram).toContain("Engine ..|> Config : implements");

    const { modules, edges } = parseModuleEdges(dir, files);
    const moduleDiagram = renderModuleDiagram(modules, edges);
    expect(moduleDiagram.startsWith("graph LR")).toBe(true);
    expect(moduleDiagram).toContain('core["core"]');
    expect(moduleDiagram).toContain("core --> ui");

    // A name Mermaid cannot hold is rewritten, never dropped.
    expect(renderModuleDiagram([{ name: "my-folder" }], [{ from: "my-folder", to: "my folder 2", weight: 1 }])).toContain(
      "my_folder --> my_folder_2",
    );
  });

  test("keeps the skills the scope of the project opens, and closes them back", () => {
    const sources: SkillSourceInfo[] = [
      { id: "alpha", name: "Alpha", repository: "https://example.com/alpha", license: "MIT", version: "1.0.0", tag: null, commit: null, count: 2, description: null, requirement: null, mcp: null, ready: true },
      { id: "beta", name: "Beta", repository: "https://example.com/beta", license: "MIT", version: null, tag: null, commit: null, count: 1, description: null, requirement: null, mcp: null, ready: false },
    ];
    const skills: BaseSkill[] = [
      { name: "redis-caching", description: "Caching with Redis", source: "alpha", dir: "/s/alpha/a", file: "/s/alpha/a/SKILL.md", hasScripts: false },
      { name: "react-testing", description: "Testing React", source: "alpha", dir: "/s/alpha/b", file: "/s/alpha/b/SKILL.md", hasScripts: false },
      { name: "deploy", description: "Shipping", source: "beta", dir: "/s/beta/c", file: "/s/beta/c/SKILL.md", hasScripts: false },
    ];
    const open = skillsOfProject({ sources: [], skills: [] }, sources, skills);
    expect(open.total).toBe(3);
    expect(open.sources.map((source) => source.id)).toEqual(["alpha", "beta"]);

    const closed = skillsOfProject({ sources: ["beta"], skills: ["redis-caching"] }, sources, skills);
    expect(closed.total).toBe(2);
    expect(closed.sources.map((source) => source.id)).toEqual(["beta"]);
    expect(closed.active.map((skill) => skill.name)).toContain("redis-caching");
    expect(closed.active.map((skill) => skill.name)).not.toContain("react-testing");
  });
});

describe("the report of architecture of a project", () => {
  test("is written at docs/architecture/REPORT.md, and is not written in a folder that is gone", () => {
    const dir = tempDir();
    writeSampleProject(dir);
    const project = projectRecord(dir);
    const result = writeProjectReport({ project, sessionCount: 2 });
    expect(result.error).toBeNull();
    expect(result.file).toBe(projectReportPath(dir));
    expect(existsSync(result.file!)).toBe(true);
    expect(readProjectReportStatus(dir).present).toBe(true);

    const gone = writeProjectReport({ project: projectRecord(join(dir, "no-such-folder")) });
    expect(gone.file).toBeNull();
    expect(gone.error).toBeTruthy();
  });

  test("holds every section: the summary, the stack, the tree, the diagrams and the skills", () => {
    const dir = tempDir();
    writeSampleProject(dir);
    const { markdown } = buildProjectReport({ project: projectRecord(dir), sessionCount: 3 });
    expect(markdown).toContain("# Rapport d'architecture : Atelier");
    expect(markdown).toContain("## Résumé du projet");
    expect(markdown).toContain("| Chemin |");
    expect(markdown).toContain("| Sessions enregistrées | 3 |");
    expect(markdown).toContain("## Stack détectée");
    expect(markdown).toContain("| React | framework |");
    expect(markdown).toContain("## Arborescence du projet");
    expect(markdown).toContain("## Dépendances entre modules");
    expect(markdown).toContain("core --> ui");
    expect(markdown).toContain("## Diagramme de classes");
    expect(markdown).toContain("Engine ..|> Config");
    expect(markdown).toContain("## Compétences du projet");
    expect(markdown).toContain("Périmètre ouvert");
    // The report is written once more without reading itself: its folder stays out of the tree.
    writeProjectReport({ project: projectRecord(dir) });
    const tree = buildProjectTree(dir);
    expect(tree).not.toContain("architecture");
  });

  test("names the skills of a closed scope, and the sources they come from", () => {
    const dir = tempDir();
    writeSampleProject(dir);
    const sources: SkillSourceInfo[] = [
      { id: "alpha", name: "Alpha", repository: "https://example.com/alpha", license: "MIT", version: "1.0.0", tag: null, commit: null, count: 1, description: null, requirement: null, mcp: null, ready: true },
    ];
    const skills: BaseSkill[] = [
      { name: "redis-caching", description: "Caching with Redis", source: "alpha", dir: "/s/alpha/a", file: "/s/alpha/a/SKILL.md", hasScripts: false },
    ];
    const project = projectRecord(dir, { sources: ["alpha"], skills: [] });
    const { markdown } = buildProjectReport({ project, baseSources: sources, baseSkills: skills });
    expect(markdown).toContain("Périmètre restreint : 1 source(s) et 0 compétence(s) choisie(s).");
    expect(markdown).toContain("| Alpha | 1 | oui |");
    expect(markdown).toContain("redis-caching");
    expect(markdown).not.toContain("react-testing");
  });
});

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

  test("says what a folder at the last depth holds, instead of opening it empty", () => {
    const dir = sample();
    mkdirSync(join(dir, "src", "deep", "deeper", "deepest", "inner", "sub"), { recursive: true });
    writeFileSync(join(dir, "src", "deep", "deeper", "deepest", "inner", "sub", "leaf.ts"), "export const c = 3;\n");
    const tree = buildProjectTreeNodes(dir);
    const inner = at(tree.children ?? [], ["src", "deep", "deeper", "deepest", "inner"]);
    expect(inner?.children?.map((child) => child.name)).toEqual(["sub"]);
    const sub = at(tree.children ?? [], ["src", "deep", "deeper", "deepest", "inner", "sub"]);
    expect(sub).toEqual({ name: "sub", kind: "dir", more: 1 });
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
