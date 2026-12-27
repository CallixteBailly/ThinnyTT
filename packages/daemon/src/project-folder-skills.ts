/**
 * The configuration of a project that runs on its own: what its folder says the project works
 * with in the skill base, and the links that make those skills readable by the agents launched
 * outside ThinnyTT. Pure rules and small reads of a folder: the orchestrator decides when they
 * run, the base keeps the scope, and nothing here asks a model.
 */
import {
  appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmdirSync, symlinkSync, unlinkSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import type { ProjectSkillLinksOutcome, ProjectSkillScope } from "@thinnytt/shared";
import { detectStack, workspaceManifests } from "./project-report";
import { PROJECT_SKILLS_MAX, PROJECT_SOURCES_MAX, heldOut, scopeIsOpen } from "./project-scope";

/**
 * Sources every configured project calls on, whatever its stack: the general ones of the base.
 * They are never linked into a folder (see LINK_SOURCE_MAX).
 */
export const FOLDER_GENERAL_SOURCES: readonly string[] = ["archify", "ecc", "skills-cli"];

/** The frameworks whose folder is a React front: the source `vercel` of the base teaches React. */
const REACT_TOOLS: readonly string[] = ["React", "Next.js", "Remix", "Preact"];
/** The frameworks whose folder is a mobile app: Expo teaches it, with the React Native guide of Vercel. */
const MOBILE_TOOLS: readonly string[] = ["Expo", "React Native"];

/** What the folder of a project says about its stack, and what chooses its scope. */
export interface FolderFacts {
  /** The frameworks its manifests and its markers name. */
  tools: string[];
  /** The major version of Prisma one of its manifests declares; null when none does or it does not read. */
  prismaMajor: number | null;
}

/** The stack of a folder as the routes answer it: what was read, and what it calls for in the base. */
export interface FolderStack extends FolderFacts {
  /** The frameworks the base teaches, as the line of a folder names them (see `taughtFrameworks`). */
  taught: string[];
}

/** The base, as far as the rules of this file read it. */
export interface FolderBase {
  sources: readonly string[];
  has: (skill: string) => boolean;
}

/**
 * The scope a stack calls for: the general sources, the sources of its framework and its guide.
 * Null when the folder names no framework the base teaches: the project then keeps the whole
 * base, the setting that cannot be wrong. The guides of Prisma describe version 7, so a folder on
 * version 6 or less does not call on its source.
 */
export function scopeFromFolder(stack: FolderFacts, base: FolderBase): ProjectSkillScope | null {
  const tools = new Set(stack.tools);
  const mobile = MOBILE_TOOLS.some((tool) => tools.has(tool));
  const web = !mobile && REACT_TOOLS.some((tool) => tools.has(tool));
  const frameworks: string[] = [];
  if (mobile) frameworks.push("expo", "vercel");
  else if (web) frameworks.push("vercel");
  if (stack.prismaMajor !== null && stack.prismaMajor >= 7) frameworks.push("prisma");
  if (!frameworks.some((source) => base.sources.includes(source))) return null;
  const sources: string[] = [];
  for (const source of [...FOLDER_GENERAL_SOURCES, ...frameworks]) {
    if (base.sources.includes(source) && !sources.includes(source)) sources.push(source);
  }
  const guides = mobile ? ["vercel-react-native-skills"] : web ? ["vercel-react-best-practices"] : [];
  return {
    sources: sources.slice(0, PROJECT_SOURCES_MAX),
    skills: guides.filter((name) => base.has(name)).slice(0, PROJECT_SKILLS_MAX),
    setBy: "folder",
  };
}

/**
 * The frameworks of a stack the base teaches, as the line of a folder names them: the React fronts,
 * the mobile apps, and Prisma with the major version its manifest declares. They are the ones that
 * choose a source. The other tools of a folder (Node.js, Vite, GitHub Actions) choose none, so
 * they are left out of the line.
 */
export function taughtFrameworks(stack: FolderFacts): string[] {
  const tools = new Set(stack.tools);
  const taught = [...REACT_TOOLS, ...MOBILE_TOOLS].filter((tool) => tools.has(tool));
  if (stack.prismaMajor !== null) taught.push(`Prisma ${stack.prismaMajor}`);
  return taught;
}

/** The major version a dependency range starts with ("^6.19.0", "~7", "7.2.1"): null when none reads. */
export function majorOf(range: unknown): number | null {
  if (typeof range !== "string") return null;
  const match = range.trim().match(/^[\^~=<>]*\s*(\d+)/);
  return match ? Number(match[1]) : null;
}

/** Reads the stack of a folder: its frameworks, and the major version of Prisma one of its manifests declares. */
export function folderStackOf(projectPath: string): FolderStack {
  const tools = detectStack(projectPath, []).tools.map((tool) => tool.name);
  let prismaMajor: number | null = null;
  const manifests = [join(projectPath, "package.json"), ...workspaceManifests(projectPath).map((workspace) => workspace.manifest)];
  for (const manifest of manifests) {
    let pkg: unknown;
    try {
      pkg = JSON.parse(readFileSync(manifest, "utf8"));
    } catch {
      continue;
    }
    const deps = pkg as { dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> } | null;
    const range =
      deps?.dependencies?.prisma ?? deps?.dependencies?.["@prisma/client"] ?? deps?.devDependencies?.prisma ?? deps?.devDependencies?.["@prisma/client"];
    const major = majorOf(range);
    if (major !== null) {
      prismaMajor = major;
      break;
    }
  }
  const facts = { tools, prismaMajor };
  return { ...facts, taught: taughtFrameworks(facts) };
}

// ---------- The links that make the skills readable from the folder ----------

/**
 * The folders of a project where its skills are linked: the shared one, which every tool reads,
 * and the one Claude Code reads beside it. ZCode keeps no skills of its own in a project.
 */
export const SKILL_LINK_FOLDERS: readonly string[] = [".agents/skills", ".claude/skills"];
/** A source is linked whole when it holds at most this many skills. `ecc` (293) and `open-design` (169) never are. */
export const LINK_SOURCE_MAX = 16;
/** Skills linked into one project, at the most. */
export const LINK_SKILLS_MAX = 24;
/** The marker of the lines added to the exclude file of the repository: the links are not to be committed. */
const EXCLUDE_MARK = "# ThinnyTT: skills linked from its base";
/** A name of a skill that can name a folder: letters, digits, dots, dashes and underscores. */
const NAME_OK = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** One skill of the base, as the links read it. */
export interface LinkableSkill {
  name: string;
  source: string | null;
  /** Its folder, relative to the folder of the base. */
  dir: string;
}

/**
 * The skills of a closed scope that are linked into the folder of a project: its single skills,
 * then those of its small sources; a skill set aside is left out, and one the agents already read
 * at the level of the user is not linked twice. Nothing for an open scope: the whole base would
 * flood the folder.
 */
export function linkableSkills(
  scope: ProjectSkillScope,
  base: readonly LinkableSkill[],
  readable: ReadonlySet<string>,
): LinkableSkill[] {
  if (scopeIsOpen(scope)) return [];
  const perSource = new Map<string, number>();
  for (const skill of base) perSource.set(skill.source ?? "", (perSource.get(skill.source ?? "") ?? 0) + 1);
  const chosen = base.filter((skill) => {
    if (!NAME_OK.test(skill.name) || readable.has(skill.name) || heldOut(skill, scope)) return false;
    if (scope.skills.includes(skill.name)) return true;
    return (
      skill.source !== null && scope.sources.includes(skill.source) && (perSource.get(skill.source) ?? 0) <= LINK_SOURCE_MAX
    );
  });
  const rank = (skill: LinkableSkill): number => (scope.skills.includes(skill.name) ? 0 : 1);
  return chosen.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)).slice(0, LINK_SKILLS_MAX);
}

/** What the reconciliation of the links of a project did: the shape the routes answer, kept with the interface. */
export type SkillLinksOutcome = ProjectSkillLinksOutcome;

function lstatOrNull(path: string) {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

/** Takes a folder away when it is empty. One that is not there, or that holds anything, stays. */
function removeIfEmpty(dir: string): void {
  try {
    if (readdirSync(dir).length === 0) rmdirSync(dir);
  } catch {
    // Not there, or filled again: left as it is.
  }
}

/** Whether an entry is a link of ThinnyTT into its store: it points at the store or below it. */
function isOurs(link: string, storeLink: string): boolean {
  if (!lstatOrNull(link)?.isSymbolicLink()) return false;
  try {
    const target = readlinkSync(link);
    return target === storeLink || target.startsWith(`${storeLink}${sep}`);
  } catch {
    return false;
  }
}

/**
 * Makes the folder of a project hold the skills it is given, and nothing else of ThinnyTT: a
 * missing link is written, a link of ThinnyTT that is no longer wanted is removed, and an entry
 * that is not a link of ThinnyTT is never touched. With the setting off, every link of ThinnyTT
 * of both folders goes.
 */
export function reconcileSkillLinks(input: {
  projectPath: string;
  /** Where the links point: the stable path of the base, outside the bundle. */
  storeLink: string;
  skills: readonly LinkableSkill[];
  enabled: boolean;
}): SkillLinksOutcome {
  const outcome: SkillLinksOutcome = { linked: [], kept: [], removed: [], held: [] };
  if (!existsSync(input.projectPath)) return outcome;
  const wanted = new Map<string, string>();
  for (const skill of input.skills) {
    if (NAME_OK.test(skill.name) && skill.dir && !skill.dir.startsWith("..")) wanted.set(skill.name, join(input.storeLink, skill.dir));
  }
  for (const folder of SKILL_LINK_FOLDERS) {
    const dir = join(input.projectPath, folder);
    let entries: string[] = [];
    try {
      entries = readdirSync(dir);
    } catch {
      entries = [];
    }
    let taken = 0;
    for (const name of entries) {
      const link = join(dir, name);
      if (wanted.has(name) || !isOurs(link, input.storeLink)) continue;
      try {
        unlinkSync(link);
        taken += 1;
        if (!outcome.removed.includes(name)) outcome.removed.push(name);
      } catch {
        // A link that does not go now is seen again at the next reconciliation.
      }
    }
    // A folder ThinnyTT has just emptied of its own links, and will fill no more (the scope
    // narrowed to nothing, or the setting went off), goes; its parent goes with it when it is
    // empty too. A folder that was empty before ThinnyTT came is never touched.
    if (taken > 0 && (!input.enabled || wanted.size === 0)) {
      removeIfEmpty(dir);
      removeIfEmpty(join(input.projectPath, dirname(folder)));
    }
    if (!input.enabled) continue;
    for (const [name, target] of wanted) {
      const link = join(dir, name);
      if (lstatOrNull(link) !== null) {
        if (isOurs(link, input.storeLink)) {
          if (!outcome.kept.includes(name)) outcome.kept.push(name);
        } else if (!outcome.held.includes(name)) {
          outcome.held.push(name);
        }
        continue;
      }
      try {
        mkdirSync(dir, { recursive: true });
        symlinkSync(target, link);
        if (!outcome.linked.includes(name)) outcome.linked.push(name);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST" && !outcome.held.includes(name)) outcome.held.push(name);
      }
    }
  }
  if (outcome.linked.length > 0) {
    excludeFromGit(
      input.projectPath,
      SKILL_LINK_FOLDERS.flatMap((folder) => outcome.linked.map((name) => `${folder}/${name}`)),
    );
  }
  return outcome;
}

/**
 * What the folder of a project holds for the skills it is given: those whose link of ThinnyTT
 * stands, and those whose name is held by something else. Read in the shared folder alone: the
 * two folders are written together.
 */
export function skillLinksOf(projectPath: string, storeLink: string, wanted: readonly string[]): { present: string[]; held: string[] } {
  const present: string[] = [];
  const held: string[] = [];
  const dir = join(projectPath, SKILL_LINK_FOLDERS[0]!);
  for (const name of wanted) {
    const link = join(dir, name);
    if (lstatOrNull(link) === null) continue;
    if (isOurs(link, storeLink)) present.push(name);
    else held.push(name);
  }
  return { present, held };
}

/**
 * The links are machine-specific: they are kept out of the status of the repository by its local
 * exclude file, never by a committed one. False when the folder is in no repository or the file
 * cannot be written: the links stand just the same.
 */
export function excludeFromGit(projectPath: string, relativePaths: readonly string[]): boolean {
  const exclude = gitExcludeFileOf(projectPath);
  if (!exclude) return false;
  let lines: string[] = [];
  try {
    lines = readFileSync(exclude, "utf8").split("\n");
  } catch {
    lines = [];
  }
  const missing = relativePaths.map((path) => `/${path}`).filter((line) => !lines.includes(line));
  if (missing.length === 0) return true;
  try {
    mkdirSync(dirname(exclude), { recursive: true });
    const lead = lines.length === 0 || lines[lines.length - 1] === "" ? "" : "\n";
    const mark = lines.includes(EXCLUDE_MARK) ? "" : `${EXCLUDE_MARK}\n`;
    appendFileSync(exclude, `${lead}${mark}${missing.join("\n")}\n`);
    return true;
  } catch {
    return false;
  }
}

/** The exclude file of the repository holding a folder, walked up to its root; null outside a repository. */
export function gitExcludeFileOf(projectPath: string): string | null {
  let dir = resolve(projectPath);
  for (let depth = 0; depth < 8; depth += 1) {
    const dotGit = join(dir, ".git");
    const stat = lstatOrNull(dotGit);
    if (stat?.isDirectory()) return join(dotGit, "info", "exclude");
    if (stat?.isFile()) {
      // A worktree keeps a file that names its folder of repository. Git never reads the exclude
      // file of that folder: it reads the one of the common folder of the repository, which the
      // worktree names in turn, and its patterns hold for every worktree.
      try {
        const match = readFileSync(dotGit, "utf8").match(/^gitdir:\s*(.+)$/m);
        if (!match?.[1]) return null;
        const gitDir = resolve(dir, match[1].trim());
        const commonFile = join(gitDir, "commondir");
        const common = lstatOrNull(commonFile)?.isFile() ? resolve(gitDir, readFileSync(commonFile, "utf8").trim()) : gitDir;
        return join(common, "info", "exclude");
      } catch {
        return null;
      }
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

/**
 * The stable path the links point at: a link, in the folder of ThinnyTT, to the folder of the base
 * inside the bundle. The bundle may be rebuilt elsewhere: the link is written again at each start.
 * False when something else holds the name: a real folder, or a link that is not a base of ThinnyTT.
 */
export function ensureBaseStoreLink(storeLink: string, baseDir: string): boolean {
  const stat = lstatOrNull(storeLink);
  if (stat?.isSymbolicLink()) {
    let target = "";
    try {
      target = readlinkSync(storeLink);
    } catch {
      return false;
    }
    if (target === baseDir) return true;
    // Ours and stale: it points into a bundle that went away, or nowhere.
    const stale = !existsSync(storeLink) || /(?:^|[\\/])Resources[\\/]skills$/.test(target);
    if (!stale) return false;
    try {
      unlinkSync(storeLink);
    } catch {
      return false;
    }
  } else if (stat) {
    return false;
  }
  try {
    mkdirSync(dirname(storeLink), { recursive: true });
    symlinkSync(baseDir, storeLink);
    return true;
  } catch {
    return false;
  }
}
