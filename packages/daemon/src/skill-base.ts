import { lstatSync, accessSync, constants, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { BaseSkill, ProjectSkillScope, SkillMcpServer, SkillRequirement, SkillSourceInfo } from "@thinnytt/shared";
import {
  buildSkillIndex,
  expandRequest,
  foldText,
  MAX_SELECTED,
  selectSkills,
  skillMatchesQuery,
  type SelectedSkill,
  type SkillIndex,
} from "./skill-match";
import { readSkillHeader } from "./skills";
import { scopeIsOpen } from "./project-scope";

/** The first bundled source; the skills folder is looked for through it when it is not given. */
export const BUNDLED_BASE_ID = "ecc";
/** Written by scripts/sync-skill-sources.mjs: the proof of where each copy comes from. */
export const PROVENANCE_FILE = "SOURCE.json";
/** The MCP server a plugin declares for the agents, in the portable Agent Plugins form. */
const MCP_FILE = "mcp.json";
/** Only the head of a SKILL.md is read to know a skill. */
const HEADER_CHARS = 8192;
/** How many candidates the matcher ranks before the automatic choice keeps those it may call. */
const AUTO_CANDIDATES = 12;
/** Folders of the commands of the system: a tool met there under a name the system uses is not the tool. */
const SYSTEM_FOLDERS: ReadonlySet<string> = new Set(["/bin", "/sbin", "/usr/bin", "/usr/sbin"]);
/** Files a skill may ask the agent to run. Example sources are not scripts. */
const SCRIPT_EXTENSIONS: ReadonlySet<string> = new Set([
  ".sh", ".bash", ".zsh", ".py", ".js", ".mjs", ".cjs", ".rb", ".pl", ".ps1", ".lua",
]);

/** Start of the transcript note left when skills are briefed with an order, followed by their names. */
export const SKILL_NOTE_PREFIX = "Skills offered: ";

/** A candidate for an order: a skill of the base, marked when the order names it in full. */
export type SkillCandidate = BaseSkill & { named: boolean };

/**
 * What the agent receives before an order, with the skills that answer it. The tools a skill drives
 * and this machine lacks are named, so the agent applies what needs none instead of installing.
 */
export function buildSkillsBrief(
  skills: readonly BaseSkill[],
  order: string,
  missing: ReadonlyMap<string, readonly string[]> = new Map(),
  notes: Readonly<Record<string, string>> = {},
): string {
  const lines = skills.flatMap((skill, rank) => [
    `${rank + 1}. ${skill.name}: ${skill.description}`,
    `   SKILL.md: ${skill.file}`,
    ...(notes[skill.name] ? [`   For this project: ${notes[skill.name]}`] : []),
    ...(missing.has(skill.name) ? [`   Tools not found on this machine: ${(missing.get(skill.name) ?? []).join(", ")}`] : []),
  ]);
  const lacking = skills.filter((skill) => missing.has(skill.name));
  return [
    "[ThinnyTT skills]",
    "Candidate skills, best first:",
    ...lines,
    "Apply all matching skills, including the first unless it clearly does not apply.",
    "Read their full SKILL.md and referenced files in the skill folder. Follow the order if it conflicts.",
    ...(lacking.length > 0
      ? ["Do not install anything for a missing tool: apply what the skill teaches without it, and say what",
         "is missing when the order cannot be carried out without it."]
      : []),
    "[/ThinnyTT skills]",
    "",
    order,
  ].join("\n");
}

/**
 * Where the skills folder is looked for: the override, then next to the running daemon
 * (inside the app bundle), then the working directory and the repository (source checkout).
 */
export function resolveSkillBaseDir(
  environment: Readonly<Record<string, string | undefined>> = process.env,
  execPath: string = process.execPath,
): string {
  const override = environment.THINNY_SKILLS_DIR?.trim();
  if (override) return resolve(override);
  const candidates = [
    join(dirname(execPath), "skills"),
    join(dirname(execPath), "..", "Resources", "skills"),
    resolve(process.cwd(), "skills"),
    resolve(import.meta.dir, "..", "..", "..", "skills"),
  ];
  for (const candidate of candidates) {
    if (existsSync(join(candidate, BUNDLED_BASE_ID, PROVENANCE_FILE))) return candidate;
  }
  return "";
}

/** Where a command of a PATH is, or null. With `ignoreSystem`, a command met in the system folders does not count. */
export function findOnPath(command: string, path: string, ignoreSystem = false): string | null {
  for (const folder of path.split(":")) {
    if (!folder) continue;
    const dir = resolve(folder);
    if (ignoreSystem && SYSTEM_FOLDERS.has(dir)) continue;
    const candidate = join(dir, command);
    try {
      if (!statSync(candidate).isFile()) continue;
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Not here, or not runnable: the next folder of the PATH decides.
    }
  }
  return null;
}

/** True when the skills of a source may be called on their own: nothing is needed, or a tool of it is on the PATH. */
export function sourceReady(requirement: SkillRequirement | null, path: string): boolean {
  if (!requirement || requirement.optional) return true;
  return requirement.tools.some((tool) => findOnPath(tool, path, requirement.ignoreSystem === true) !== null);
}

function folderHoldsScripts(dir: string): boolean {
  let pending = [dir];
  while (pending.length > 0) {
    const current = pending.pop()!;
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) pending.push(full);
      else if (entry.isFile() && SCRIPT_EXTENSIONS.has(full.slice(full.lastIndexOf(".")))) return true;
    }
  }
  return false;
}

function readRequirement(value: unknown): SkillRequirement | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const tools = Array.isArray(record.tools) ? record.tools.filter((tool): tool is string => typeof tool === "string") : [];
  return {
    tools,
    install: typeof record.install === "string" && record.install.trim() ? record.install.trim() : null,
    optional: record.optional === true,
    ignoreSystem: record.ignoreSystem === true,
  };
}

type Provenance = Omit<SkillSourceInfo, "count" | "mcp" | "ready">;

/** Reads SOURCE.json. The folder gives the id and the name when the file holds neither. */
function readProvenance(file: string, folder: string): Provenance {
  const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  const text = (key: string): string | null => {
    const value = raw[key];
    return typeof value === "string" && value.trim() ? value.trim() : null;
  };
  const repository = text("repository") ?? `https://github.com/${folder}`;
  return {
    id: text("id") ?? folder,
    name: text("name") ?? folder,
    repository,
    license: text("license") ?? "unknown",
    version: text("version"),
    tag: text("tag"),
    commit: text("commit"),
    description: text("description"),
    requirement: readRequirement(raw.requirement),
  };
}

/** The first MCP server of the plugin manifest, its root placeholder replaced by the folder of the source. */
function readMcp(sourceDir: string): SkillMcpServer | null {
  const file = join(sourceDir, MCP_FILE);
  if (!existsSync(file)) return null;
  try {
    const servers = (JSON.parse(readFileSync(file, "utf8")) as { mcpServers?: Record<string, unknown> }).mcpServers;
    const first = servers && Object.values(servers)[0];
    if (!first || typeof first !== "object") return null;
    const server = first as Record<string, unknown>;
    const command = typeof server.command === "string" ? server.command : "";
    if (!command) return null;
    const args = (Array.isArray(server.args) ? server.args : []).map((arg) =>
      typeof arg === "string"
        ? arg.replaceAll("${PLUGIN_ROOT}", sourceDir).replaceAll("${CLAUDE_PLUGIN_ROOT}", sourceDir)
        : String(arg),
    );
    return { name: Object.keys(servers ?? {})[0] ?? "mcp", command, args };
  } catch {
    return null;
  }
}

/** The skills held directly under the folder of a source, by the name they give themselves. */
export function loadSourceSkills(sourceDir: string, source: string, folders?: readonly string[]): BaseSkill[] {
  const skills: BaseSkill[] = [];
  for (const entry of readdirSync(sourceDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    if (folders && !folders.includes(entry.name)) continue;
    const skillDir = join(sourceDir, entry.name);
    const file = join(skillDir, "SKILL.md");
    if (!existsSync(file) || !lstatSync(file).isFile()) continue;
    if (statSync(file).size > 512 * 1024) continue;
    const header = readSkillHeader(readFileSync(file, "utf8").slice(0, HEADER_CHARS));
    if (!header) continue;
    const description = (header.description ?? "")
      .replace(/[\u2013\u2014]/g, "-")
      .replace(/\s+/g, " ")
      .trim();
    skills.push({
      name: header.name ?? entry.name,
      description,
      source,
      dir: skillDir,
      file,
      hasScripts: folderHoldsScripts(skillDir),
    });
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name));
}

export interface SkillBaseSnapshot {
  /** The sources in alphabetical order, their requirement not yet checked. */
  sources: SkillSourceInfo[];
  skills: BaseSkill[];
}

export interface ExtraSkillSource {
  dir: string;
  id: string;
  name: string;
  description?: string;
  folders?: readonly string[];
}

/**
 * Every source of a skills folder: a subfolder holding a SOURCE.json. A name a previous skill holds
 * already is followed by its source (`open-design/frontend-slides`), so names stay unique.
 */
export function loadSkillBase(dir: string, extra: readonly ExtraSkillSource[] = []): SkillBaseSnapshot {
  const sources: SkillSourceInfo[] = [];
  const skills: BaseSkill[] = [];
  const held = new Set<string>();
  const folders = (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : [])
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .filter((name) => existsSync(join(dir, name, PROVENANCE_FILE)))
    .sort((left, right) => left.localeCompare(right));
  for (const folder of folders) {
    const sourceDir = join(dir, folder);
    let provenance: Provenance;
    try {
      provenance = readProvenance(join(sourceDir, PROVENANCE_FILE), folder);
    } catch {
      // A provenance file that cannot be read is not a source.
      continue;
    }
    const sourceSkills = loadSourceSkills(sourceDir, provenance.id);
    for (const skill of sourceSkills) {
      if (held.has(skill.name)) skill.name = `${skill.source}/${skill.name}`;
      skills.push(skill);
      held.add(skill.name);
    }
    sources.push({ ...provenance, count: sourceSkills.length, mcp: readMcp(sourceDir), ready: true });
  }
  for (const source of extra) {
    if (!existsSync(source.dir)) continue;
    const sourceSkills = loadSourceSkills(source.dir, source.id, source.folders);
    for (const skill of sourceSkills) {
      if (held.has(skill.name)) skill.name = `${skill.source}/${skill.name}`;
      if (held.has(skill.name)) continue;
      skills.push(skill);
      held.add(skill.name);
    }
    sources.push({
      id: source.id, name: source.name, repository: "", license: "unknown", count: sourceSkills.length,
      description: source.description ?? null, version: null, tag: null, commit: null,
      requirement: null, mcp: null, ready: true,
    });
  }
  return { sources, skills };
}

/** The bundled skills, read once and kept in memory, with the index that answers orders. */
export class SkillBase {
  public extraSources: (() => readonly ExtraSkillSource[]) | null = null;
  private snapshot: SkillBaseSnapshot | null = null;
  private index: SkillIndex | null = null;
  private byName = new Map<string, BaseSkill>();
  /** An index per closed scope of a project, built the first time an order comes with it. */
  private scopeIndexes = new Map<string, SkillIndex>();

  /** `path` gives the PATH the skills' tools are looked up in; the daemon's by default. */
  constructor(
    readonly dir: string,
    private readonly path: () => string = () => process.env.PATH ?? "",
  ) {}

  get available(): boolean {
    return this.load().sources.length > 0;
  }

  load(): SkillBaseSnapshot {
    if (!this.snapshot) {
      this.snapshot = loadSkillBase(this.dir, this.extraSources?.());
      this.byName = new Map(this.snapshot.skills.map((skill) => [skill.name, skill]));
      this.index = buildSkillIndex(this.snapshot.skills);
    }
    return this.snapshot;
  }

  /** Reads the folder again, for a base replaced while the daemon runs. */
  refresh(): SkillBaseSnapshot {
    this.snapshot = null;
    this.scopeIndexes.clear();
    return this.load();
  }

  list(): BaseSkill[] {
    return this.load().skills;
  }

  /** The sources of the base, their requirement checked against the PATH. */
  sources(): SkillSourceInfo[] {
    const path = this.path();
    return this.load().sources.map((source) => ({ ...source, ready: sourceReady(source.requirement, path) }));
  }

  find(name: string): BaseSkill | null {
    this.load();
    return this.byName.get(name.trim()) ?? null;
  }

  /** The skill called `name`, or the only one whose name starts with it. Null when none or several do. */
  resolve(name: string): BaseSkill | null {
    const exact = this.find(name);
    if (exact) return exact;
    const prefix = name.trim().toLowerCase();
    const candidates = this.list().filter((skill) => skill.name.toLowerCase().startsWith(prefix));
    return candidates.length === 1 ? candidates[0]! : null;
  }

  /**
   * The skills an order calls for, best first, at most twelve. Only the sources whose tools are
   * on the PATH, or that need none, are called on the words of the order; a skill the order names
   * in full goes whatever its source, and is marked as named. With the scope of a project, the
   * words of the order call on that scope alone; a skill named in full still goes, wherever it is.
   */
  candidates(order: string, scope?: ProjectSkillScope): SkillCandidate[] {
    this.load();
    const path = this.path();
    const callable = new Set(
      this.snapshot!.sources
        .filter((source) => sourceReady(source.requirement, path))
        .map((source) => source.id),
    );
    const whole = selectSkills(this.index!, order, { limit: AUTO_CANDIDATES });
    if (!scope || scopeIsOpen(scope)) return this.pick(whole, callable);
    const called = whole.filter((entry) => entry.named);
    const inside = selectSkills(this.indexFor(scope), order, { limit: AUTO_CANDIDATES });
    const held = new Set(called.map((entry) => entry.name));
    return this.pick([...called, ...inside.filter((entry) => !held.has(entry.name))], callable);
  }

  /** The candidates of a ranking a session may be briefed with: found in the base, and callable unless named. */
  private pick(ranked: readonly SelectedSkill[], callable: ReadonlySet<string>): SkillCandidate[] {
    const picked: SkillCandidate[] = [];
    for (const entry of ranked) {
      if (!entry.named && !callable.has(entry.source ?? "")) continue;
      const skill = this.byName.get(entry.name);
      if (skill) picked.push({ ...skill, named: entry.named });
    }
    return picked;
  }

  /**
   * The index of the skills a closed scope holds, its sources and its single skills: rarity is
   * read among them. Kept per scope, as the index of the whole base is.
   */
  private indexFor(scope: ProjectSkillScope): SkillIndex {
    const key = `${scope.sources.join("\u0001")}\u0002${scope.skills.join("\u0001")}`;
    let index = this.scopeIndexes.get(key);
    if (!index) {
      index = buildSkillIndex(
        this.load().skills.filter(
          (skill) => scope.sources.includes(skill.source) || scope.skills.includes(skill.name),
        ),
      );
      this.scopeIndexes.set(key, index);
    }
    return index;
  }

  /** The first skills that answer an order, in the order its words ranked them. */
  select(order: string, limit?: number, scope?: ProjectSkillScope): BaseSkill[] {
    const picked: BaseSkill[] = [];
    for (const entry of this.candidates(order, scope)) {
      if (picked.length >= (limit ?? MAX_SELECTED)) break;
      const skill = this.byName.get(entry.name);
      if (skill) picked.push(skill);
    }
    return picked;
  }

  /** The tools the given skills drive that are not on the PATH, by skill name. */
  missingTools(skills: readonly BaseSkill[]): Map<string, readonly string[]> {
    const missing = new Map<string, readonly string[]>();
    for (const [name, tools] of this.withNeeds(skills)) missing.set(name, tools);
    return missing;
  }

  /**
   * The tools the given skills drive that are not on the PATH, by skill name. Each skill is met
   * once: the PATH is read a single time for the whole list.
   */
  private withNeeds(skills: readonly BaseSkill[]): Map<string, readonly string[]> {
    const path = this.path();
    const lacking = new Map<string, readonly string[]>();
    for (const source of this.load().sources) {
      if (source.requirement && !sourceReady(source.requirement, path)) lacking.set(source.id, source.requirement.tools);
    }
    const missing = new Map<string, readonly string[]>();
    for (const skill of skills) {
      const tools = lacking.get(skill.source);
      if (tools) missing.set(skill.name, tools);
    }
    return missing;
  }

  /** The skills as the interface reads them: each one carries the tools it needs and the machine lacks. */
  present(skills: readonly BaseSkill[]): BaseSkill[] {
    const missing = this.withNeeds(skills);
    return skills.map((skill) => {
      const tools = missing.get(skill.name);
      return tools ? { ...skill, needs: [...tools] } : skill;
    });
  }

  /** The skills matching a search typed in the interface, those named after more of its words first; all of them when the search is empty. */
  search(query: string): BaseSkill[] {
    const skills = this.load().skills;
    if (!query.trim()) return skills;
    // The rank is the number of words of the search missing from the name.
    const rank = (skill: BaseSkill) => {
      const name = foldText(skill.name);
      return expandRequest(query).filter((source) => !source.some((token) => name.includes(token))).length;
    };
    return skills
      .filter((skill) => skillMatchesQuery(skill, query))
      .sort((left, right) => rank(left) - rank(right));
  }
}
