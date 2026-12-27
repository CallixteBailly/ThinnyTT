import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, sep } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType } from "@thinnytt/shared";
import type { AgentAdapter, DiscoveredSession, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import {
  ensureBaseStoreLink,
  folderStackOf,
  gitExcludeFileOf,
  linkableSkills,
  majorOf,
  reconcileSkillLinks,
  scopeFromFolder,
  skillLinksOf,
  taughtFrameworks,
  type LinkableSkill,
} from "../src/project-folder-skills";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { SkillBase } from "../src/skill-base";

/**
 * The configuration of a project that runs on its own: the scope its folder calls for, and the
 * links that make the skills of that scope readable from the folder by the agents launched
 * outside ThinnyTT.
 */

const dirs: string[] = [];
const temp = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};

const savedHome = process.env.HOME;
let orchestrator: ThinnyOrchestrator | null = null;

afterEach(async () => {
  if (orchestrator) {
    await orchestrator.shutdown();
    orchestrator = null;
  }
  process.env.HOME = savedHome;
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

afterAll(() => {
  // The link to the base belongs to the daemon alone: no test may leave one in the real home,
  // above all one pointing at a folder of test that is gone. `homedir()` reads the account, so
  // the check sees the real home whatever HOME a test set.
  let target: string | null = null;
  try {
    target = readlinkSync(join(homedir(), ".thinnytt", "base-skills"));
  } catch {
    target = null;
  }
  expect(target === null || !target.includes(`${sep}thinny-`)).toBe(true);
});

describe("the scope a folder calls for", () => {
  const base = {
    sources: ["archify", "ecc", "skills-cli", "vercel", "expo", "prisma"],
    has: (name: string) => name === "vercel-react-best-practices" || name === "vercel-react-native-skills",
  };

  test("a React front calls on the general sources, on Vercel and on its guide", () => {
    expect(scopeFromFolder({ tools: ["React", "Vite", "TypeScript"], prismaMajor: null }, base)).toEqual({
      sources: ["archify", "ecc", "skills-cli", "vercel"],
      skills: ["vercel-react-best-practices"],
      setBy: "folder",
    });
    expect(scopeFromFolder({ tools: ["Next.js"], prismaMajor: null }, base)!.sources).toContain("vercel");
  });

  test("a mobile app calls on Expo and on the guide of React Native, whatever else its folder names", () => {
    expect(scopeFromFolder({ tools: ["React", "Expo"], prismaMajor: null }, base)).toEqual({
      sources: ["archify", "ecc", "skills-cli", "expo", "vercel"],
      skills: ["vercel-react-native-skills"],
      setBy: "folder",
    });
  });

  test("Prisma is a source from version 7, the one its guides describe, and not before", () => {
    expect(scopeFromFolder({ tools: ["Next.js"], prismaMajor: 7 }, base)!.sources).toEqual([
      "archify",
      "ecc",
      "skills-cli",
      "vercel",
      "prisma",
    ]);
    expect(scopeFromFolder({ tools: ["Next.js"], prismaMajor: 6 }, base)!.sources).not.toContain("prisma");
    // Prisma alone, on a back end with no front: a source of the folder.
    expect(scopeFromFolder({ tools: ["Fastify"], prismaMajor: 7 }, base)!.sources).toContain("prisma");
  });

  test("a folder that names no framework the base teaches keeps the whole base", () => {
    expect(scopeFromFolder({ tools: ["Vue", "Docker", "Python (pyproject.toml)"], prismaMajor: null }, base)).toBeNull();
    expect(scopeFromFolder({ tools: [], prismaMajor: null }, base)).toBeNull();
    expect(scopeFromFolder({ tools: ["Next.js"], prismaMajor: 6 }, { sources: ["ecc"], has: () => true })).toBeNull();
  });

  test("a base without the guide keeps the sources and pins nothing", () => {
    const scope = scopeFromFolder({ tools: ["Next.js"], prismaMajor: null }, { sources: base.sources, has: () => false })!;
    expect(scope.skills).toEqual([]);
    expect(scope.setBy).toBe("folder");
  });
});

describe("the frameworks the line of a folder names", () => {
  test("names those that choose a source, and leaves the other tools of the folder out", () => {
    // A front on Next.js, React and Prisma 7, beside tools that choose nothing.
    expect(taughtFrameworks({ tools: ["Node.js (package.json)", "Next.js", "React", "Prisma", "Vite"], prismaMajor: 7 })).toEqual([
      "React",
      "Next.js",
      "Prisma 7",
    ]);
    // A mobile app, and a back end on Prisma alone: its version is named, whatever it is.
    expect(taughtFrameworks({ tools: ["React", "Expo"], prismaMajor: null })).toEqual(["React", "Expo"]);
    expect(taughtFrameworks({ tools: ["Fastify"], prismaMajor: 6 })).toEqual(["Prisma 6"]);
    // Prisma without a version that reads chooses no source, so it is not named.
    expect(taughtFrameworks({ tools: ["Prisma"], prismaMajor: null })).toEqual([]);
    expect(taughtFrameworks({ tools: ["Node.js (package.json)", "Vite"], prismaMajor: null })).toEqual([]);
  });
});

describe("the version a range starts with", () => {
  test("reads the major of a range, and nothing of what names none", () => {
    expect(majorOf("^6.19.0")).toBe(6);
    expect(majorOf("~7")).toBe(7);
    expect(majorOf("7.2.1")).toBe(7);
    expect(majorOf(">=8.0.0")).toBe(8);
    expect(majorOf("latest")).toBeNull();
    expect(majorOf("workspace:*")).toBeNull();
    expect(majorOf(undefined)).toBeNull();
  });
});

describe("the stack of a folder, read", () => {
  test("names the frameworks of its manifest and the major of Prisma, in a monorepo too", () => {
    const project = temp("thinny-folder-stack-");
    writeFileSync(
      join(project, "package.json"),
      JSON.stringify({ dependencies: { next: "15.1.0", "@prisma/client": "^6.19.0" } }),
    );
    const stack = folderStackOf(project);
    expect(stack.tools).toContain("Next.js");
    expect(stack.prismaMajor).toBe(6);
    expect(stack.taught).toEqual(["Next.js", "Prisma 6"]);

    const monorepo = temp("thinny-folder-monorepo-");
    writeFileSync(join(monorepo, "package.json"), JSON.stringify({ workspaces: ["apps/*"] }));
    mkdirSync(join(monorepo, "apps", "web"), { recursive: true });
    writeFileSync(
      join(monorepo, "apps", "web", "package.json"),
      JSON.stringify({ dependencies: { expo: "^52.0.0", prisma: "7.1.0" } }),
    );
    const read = folderStackOf(monorepo);
    expect(read.tools).toContain("Expo");
    expect(read.prismaMajor).toBe(7);
    expect(read.taught).toEqual(["Expo", "Prisma 7"]);
  });

  test("a folder that is nowhere reads an empty stack", () => {
    expect(folderStackOf(join(temp("thinny-folder-nowhere-"), "gone"))).toEqual({ tools: [], prismaMajor: null, taught: [] });
  });
});

describe("the skills the folder of a project may hold", () => {
  const skill = (source: string, name: string): LinkableSkill => ({ name, source, dir: `${source}/${name}` });
  const ecc = Array.from({ length: 17 }, (_, index) => skill("ecc", `ecc-skill-${index}`));
  const base: LinkableSkill[] = [
    skill("vercel", "vercel-react-best-practices"),
    skill("vercel", "vercel-composition-patterns"),
    skill("archify", "archify"),
    skill("skills-cli", "find-skills"),
    ...ecc,
  ];

  test("the single skills first, then the skills of the small sources; a giant source is never linked whole", () => {
    const names = linkableSkills({ sources: ["vercel", "ecc", "skills-cli"], skills: ["archify"] }, base, new Set());
    expect(names.map((entry) => entry.name)).toEqual([
      "archify",
      "find-skills",
      "vercel-composition-patterns",
      "vercel-react-best-practices",
    ]);
  });

  test("a skill the agents already read at the level of the user, or one set aside, is left out", () => {
    const scope = { sources: ["vercel"], skills: [], excluded: ["vercel-composition-patterns"] };
    expect(linkableSkills(scope, base, new Set(["vercel-react-best-practices"]))).toEqual([]);
  });

  test("nothing for an open scope: the whole base would flood the folder", () => {
    expect(linkableSkills({ sources: [], skills: [] }, base, new Set())).toEqual([]);
  });

  test("a name that cannot name a folder is left out", () => {
    expect(linkableSkills({ sources: [], skills: ["../elsewhere"] }, [skill("vercel", "../elsewhere")], new Set())).toEqual([]);
  });
});

describe("the links of a project", () => {
  const skill = (source: string, name: string): LinkableSkill => ({ name, source, dir: `${source}/${name}` });
  const nothing = { linked: [], kept: [], removed: [], held: [] };

  test("are written into both folders, point under the store, and are kept out of the status of the repository", () => {
    const project = temp("thinny-links-");
    mkdirSync(join(project, ".git", "info"), { recursive: true });
    const store = temp("thinny-store-");
    const guide = [skill("vercel", "vercel-react-best-practices")];
    const outcome = reconcileSkillLinks({ projectPath: project, storeLink: store, skills: guide, enabled: true });
    expect(outcome).toEqual({ linked: ["vercel-react-best-practices"], kept: [], removed: [], held: [] });
    for (const folder of [".agents/skills", ".claude/skills"]) {
      const link = join(project, folder, "vercel-react-best-practices");
      expect(lstatSync(link).isSymbolicLink()).toBe(true);
      expect(readlinkSync(link)).toBe(join(store, "vercel", "vercel-react-best-practices"));
    }
    const exclude = readFileSync(join(project, ".git", "info", "exclude"), "utf8");
    expect(exclude).toContain("/.agents/skills/vercel-react-best-practices\n");
    expect(exclude).toContain("/.claude/skills/vercel-react-best-practices\n");

    // Again with the same skills: nothing is written twice, the lines of the exclude file neither.
    expect(reconcileSkillLinks({ projectPath: project, storeLink: store, skills: guide, enabled: true })).toEqual({
      linked: [],
      kept: ["vercel-react-best-practices"],
      removed: [],
      held: [],
    });
    expect(readFileSync(join(project, ".git", "info", "exclude"), "utf8")).toBe(exclude);
  });

  test("a name held by a real folder of the project is never replaced", () => {
    const project = temp("thinny-links-held-");
    mkdirSync(join(project, ".agents", "skills", "vercel-react-best-practices"), { recursive: true });
    writeFileSync(join(project, ".agents", "skills", "vercel-react-best-practices", "SKILL.md"), "the project's own");
    const store = temp("thinny-store-");
    const outcome = reconcileSkillLinks({
      projectPath: project,
      storeLink: store,
      skills: [skill("vercel", "vercel-react-best-practices")],
      enabled: true,
    });
    expect(outcome.held).toEqual(["vercel-react-best-practices"]);
    expect(readFileSync(join(project, ".agents", "skills", "vercel-react-best-practices", "SKILL.md"), "utf8")).toBe("the project's own");
    // The other folder is free: the link is written there.
    expect(lstatSync(join(project, ".claude", "skills", "vercel-react-best-practices")).isSymbolicLink()).toBe(true);
  });

  test("a link that leaves the scope goes, and the switch off removes every link of ThinnyTT and nothing else", () => {
    const project = temp("thinny-links-remove-");
    const store = temp("thinny-store-");
    const skills = [skill("vercel", "vercel-react-best-practices"), skill("prisma", "prisma-cli")];
    reconcileSkillLinks({ projectPath: project, storeLink: store, skills, enabled: true });
    // A link of the owner's own, to a place that is not the store: never touched.
    symlinkSync(join(project, "elsewhere"), join(project, ".agents", "skills", "mine"));

    const narrowed = reconcileSkillLinks({ projectPath: project, storeLink: store, skills: [skills[0]!], enabled: true });
    expect(narrowed.removed).toEqual(["prisma-cli"]);
    expect(existsSync(join(project, ".agents", "skills", "prisma-cli"))).toBe(false);
    expect(existsSync(join(project, ".claude", "skills", "prisma-cli"))).toBe(false);

    const off = reconcileSkillLinks({ projectPath: project, storeLink: store, skills: [], enabled: false });
    expect(off.removed).toEqual(["vercel-react-best-practices"]);
    expect(existsSync(join(project, ".claude", "skills", "vercel-react-best-practices"))).toBe(false);
    expect(lstatSync(join(project, ".agents", "skills", "mine")).isSymbolicLink()).toBe(true);
    // The folder that held links of ThinnyTT alone goes, with its parent; the one that holds the link of the owner stays.
    expect(existsSync(join(project, ".claude"))).toBe(false);
    expect(existsSync(join(project, ".agents", "skills"))).toBe(true);
    // Read again: nothing of ThinnyTT is left, and the link of the owner is held.
    expect(skillLinksOf(project, store, ["vercel-react-best-practices", "mine"])).toEqual({ present: [], held: ["mine"] });
  });

  test("a folder that was empty before ThinnyTT came is never taken away", () => {
    const project = temp("thinny-links-kept-");
    mkdirSync(join(project, ".agents", "skills"), { recursive: true });
    mkdirSync(join(project, ".claude"), { recursive: true });
    const store = temp("thinny-store-");
    expect(reconcileSkillLinks({ projectPath: project, storeLink: store, skills: [], enabled: false })).toEqual(nothing);
    expect(lstatSync(join(project, ".agents", "skills")).isDirectory()).toBe(true);
    expect(lstatSync(join(project, ".claude")).isDirectory()).toBe(true);
  });

  test("a folder that is nowhere, or outside a repository, is left quiet", () => {
    const store = temp("thinny-store-");
    expect(reconcileSkillLinks({ projectPath: join(temp("thinny-links-"), "gone"), storeLink: store, skills: [], enabled: true })).toEqual(nothing);
    const loose = temp("thinny-links-loose-");
    reconcileSkillLinks({
      projectPath: loose,
      storeLink: store,
      skills: [skill("vercel", "vercel-react-best-practices")],
      enabled: true,
    });
    expect(existsSync(join(loose, ".git"))).toBe(false);
    expect(gitExcludeFileOf(loose)).toBeNull();
  });

  test("the exclude file of a worktree is the one of the common folder of its repository", () => {
    const root = temp("thinny-worktree-root-");
    const gitDir = join(root, ".git", "worktrees", "wt");
    mkdirSync(gitDir, { recursive: true });
    // What git writes in the folder of a worktree: the common folder, named from there.
    writeFileSync(join(gitDir, "commondir"), "../..\n");
    const worktree = temp("thinny-worktree-");
    writeFileSync(join(worktree, ".git"), `gitdir: ${gitDir}\n`);
    expect(gitExcludeFileOf(worktree)).toBe(join(root, ".git", "info", "exclude"));
    // A folder of repository of its own, with no common folder (a submodule): its own file.
    const alone = temp("thinny-gitdir-alone-");
    mkdirSync(alone, { recursive: true });
    const submodule = temp("thinny-submodule-");
    writeFileSync(join(submodule, ".git"), `gitdir: ${alone}\n`);
    expect(gitExcludeFileOf(submodule)).toBe(join(alone, "info", "exclude"));
  });

  test("in a worktree, the links stand and git does not list them", () => {
    const git = (cwd: string, ...args: string[]): string => {
      const run = spawnSync("git", ["-c", "user.name=ThinnyTT", "-c", "user.email=thinny@example.invalid", "-c", "commit.gpgsign=false", ...args], {
        cwd,
        encoding: "utf8",
        env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" },
      });
      if (run.status !== 0) throw new Error(`git ${args[0]} failed: ${run.stderr}`);
      return run.stdout.trim();
    };
    const root = temp("thinny-git-root-");
    git(root, "init", "-q");
    writeFileSync(join(root, "note.txt"), "one\n");
    git(root, "add", "note.txt");
    git(root, "commit", "-q", "-m", "one");
    const worktree = join(temp("thinny-git-worktrees-"), "side");
    git(root, "worktree", "add", "-q", worktree, "-b", "side");
    expect(realpathSync(gitExcludeFileOf(worktree)!)).toBe(realpathSync(join(root, ".git", "info", "exclude")));

    const store = temp("thinny-store-");
    reconcileSkillLinks({ projectPath: worktree, storeLink: store, skills: [skill("vercel", "vercel-react-best-practices")], enabled: true });
    // The link stands in the worktree; the status of the repository, read from the worktree, is silent.
    expect(lstatSync(join(worktree, ".agents", "skills", "vercel-react-best-practices")).isSymbolicLink()).toBe(true);
    expect(git(worktree, "status", "--porcelain")).toBe("");
  });
});

describe("the link to the base", () => {
  test("is written, left when it is right, and written again when the bundle moved", () => {
    const home = temp("thinny-home-");
    const storeLink = join(home, ".thinnytt", "base-skills");
    const first = join(temp("thinny-bundle-"), "Resources", "skills");
    mkdirSync(first, { recursive: true });
    expect(ensureBaseStoreLink(storeLink, first)).toBe(true);
    expect(readlinkSync(storeLink)).toBe(first);
    expect(ensureBaseStoreLink(storeLink, first)).toBe(true);

    const second = join(temp("thinny-bundle-"), "Resources", "skills");
    mkdirSync(second, { recursive: true });
    expect(ensureBaseStoreLink(storeLink, second)).toBe(true);
    expect(readlinkSync(storeLink)).toBe(second);
  });

  test("is not written over a real folder, nor over a link that is not a base of ThinnyTT", () => {
    const home = temp("thinny-home-");
    const real = join(home, ".thinnytt", "base-skills");
    mkdirSync(real, { recursive: true });
    expect(ensureBaseStoreLink(real, "/elsewhere/skills")).toBe(false);
    expect(lstatSync(real).isDirectory()).toBe(true);

    const other = join(temp("thinny-home-"), "base-skills");
    symlinkSync(home, other);
    expect(ensureBaseStoreLink(other, "/elsewhere/Resources/skills")).toBe(false);
    expect(readlinkSync(other)).toBe(home);
  });
});

/** An agent that ends each turn at once and discovers the sessions it is given: nothing real is launched here. */
class QuietAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES, discovery: true };
  private readonly sessions: DiscoveredSession[];

  public constructor(agentType: AgentType, sessions: DiscoveredSession[] = []) {
    this.agentType = agentType;
    this.sessions = sessions;
  }

  public async detect(): Promise<AgentAvailability> {
    return { agentType: this.agentType, installed: true, binaryPath: "/mock/agent", acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions() {
    return this.sessions;
  }

  public startOrContinueTurn(_opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({ ok: true, nativeSessionId: null, outputText: "Done.", summary: "Done." }),
    };
  }
}

/**
 * A quiet agent for every tool. The orchestrator builds the real adapter of a tool its options
 * leave out: a discovery through it reads the real sessions of this Mac, and the configuration
 * that follows would write into their real folders.
 */
function quietAll(zcode: DiscoveredSession[] = []): Record<AgentType, AgentAdapter> {
  return {
    thinny: new QuietAdapter("thinny"),
    claude: new QuietAdapter("claude"),
    zcode: new QuietAdapter("zcode", zcode),
    hermes: new QuietAdapter("hermes"),
    acp: new QuietAdapter("acp"),
    codex: new QuietAdapter("codex"),
  };
}

/** A base laid out as the bundled one: a file of source, a skill in its folder. */
function baseOf(skills: ReadonlyArray<readonly [source: string, name: string]>): string {
  const dir = temp("thinny-folder-base-");
  for (const [source, name] of skills) {
    mkdirSync(join(dir, source, name), { recursive: true });
    writeFileSync(join(dir, source, "SOURCE.json"), JSON.stringify({ id: source, name: source }));
    writeFileSync(join(dir, source, name, "SKILL.md"), `---\nname: ${name}\ndescription: The guide ${name}\n---\n\n# ${name}\n`);
  }
  return dir;
}

const GENERAL = ["archify", "ecc", "skills-cli"];
const BASE_SKILLS: ReadonlyArray<readonly [source: string, name: string]> = [
  ["archify", "archify"],
  ["ecc", "tdd"],
  ["skills-cli", "find-skills"],
  ["vercel", "vercel-react-best-practices"],
  ["vercel", "vercel-composition-patterns"],
  ["prisma", "prisma-cli"],
];
/** The skills linked for a folder on Next.js and Prisma 7, single skill first then by name. */
const LINKED = ["vercel-react-best-practices", "archify", "find-skills", "prisma-cli", "tdd", "vercel-composition-patterns"];

describe("a project configured by its folder", () => {
  async function start(skillBaseDir: string) {
    const home = temp("thinny-folder-home-");
    process.env.HOME = home;
    const storeLink = join(home, ".thinnytt", "base-skills");
    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: quietAll(),
      skillBase: new SkillBase(skillBaseDir),
      baseSkillsLink: storeLink,
    });
    await orchestrator.init();
    return { db, home, storeLink };
  }

  function projectFolder(prefix: string, pkg: Record<string, unknown>): string {
    const dir = temp(prefix);
    writeFileSync(join(dir, "package.json"), JSON.stringify(pkg));
    return dir;
  }

  test("a project added by hand is configured at once, and its folder holds the links of its skills", async () => {
    const skillBase = baseOf(BASE_SKILLS);
    const { storeLink } = await start(skillBase);
    const dir = projectFolder("thinny-project-next-", { dependencies: { next: "15.1.0", prisma: "^7.1.0" } });

    const project = await orchestrator!.addProject({ path: dir });
    expect(project.skills).toEqual({
      sources: [...GENERAL, "vercel", "prisma"],
      skills: ["vercel-react-best-practices"],
      setBy: "folder",
    });
    // The stable link to the base stands, and each link of the folder resolves to a skill of the base.
    expect(readlinkSync(storeLink)).toBe(skillBase);
    for (const name of LINKED) {
      expect(readFileSync(join(dir, ".agents", "skills", name, "SKILL.md"), "utf8")).toContain(`# ${name}`);
      expect(existsSync(join(dir, ".claude", "skills", name, "SKILL.md"))).toBe(true);
    }
    // Nothing else is written into the folder.
    expect(existsSync(join(dir, "AGENTS.md"))).toBe(false);

    const links = orchestrator!.projectSkillLinksOf(project.id)!;
    expect(links.enabled).toBe(true);
    expect(links.store).toBe(true);
    expect(links.skills).toEqual(LINKED.map((name) => ({ name, linked: true })));
    expect(links.held).toEqual([]);
    expect(orchestrator!.folderScopeOf(dir)).toEqual({
      stack: { tools: expect.arrayContaining(["Next.js", "Prisma"]), prismaMajor: 7, taught: ["Next.js", "Prisma 7"] },
      scope: project.skills!,
    });
  });

  test("a skill the agents already read at the level of the user is not linked twice", async () => {
    const skillBase = baseOf(BASE_SKILLS);
    const { home } = await start(skillBase);
    mkdirSync(join(home, ".agents", "skills", "archify"), { recursive: true });
    writeFileSync(join(home, ".agents", "skills", "archify", "SKILL.md"), "---\nname: archify\ndescription: His own\n---\n");
    const dir = projectFolder("thinny-project-react-", { dependencies: { react: "19.0.0" } });
    await orchestrator!.addProject({ path: dir });
    expect(existsSync(join(dir, ".agents", "skills", "archify"))).toBe(false);
    expect(existsSync(join(dir, ".agents", "skills", "vercel-react-best-practices"))).toBe(true);
  });

  test("a folder that names no framework the base teaches keeps the whole base, and its folder is left alone", async () => {
    await start(baseOf(BASE_SKILLS));
    const dir = projectFolder("thinny-project-vue-", { dependencies: { vue: "^3.5.0" } });
    const project = await orchestrator!.addProject({ path: dir });
    expect(project.skills).toEqual({ sources: [], skills: [] });
    expect(existsSync(join(dir, ".agents"))).toBe(false);
  });

  test("a scope the owner set by hand is never touched on its own, and the folder sets it again when asked", async () => {
    await start(baseOf(BASE_SKILLS));
    const dir = projectFolder("thinny-project-hand-", { dependencies: { next: "15.1.0" } });
    const project = await orchestrator!.addProject({ path: dir });
    expect(existsSync(join(dir, ".agents", "skills", "tdd"))).toBe(true);

    // The owner narrows the scope by hand, as the route does: the mark of the folder is gone, and the links follow.
    const owner = orchestrator!.db.setProjectSkills(project.id, {
      sources: ["vercel"],
      skills: [],
      notes: { "vercel-react-best-practices": "Read it for the hooks" },
    })!;
    orchestrator!.reconcileProjectSkillLinks(owner);
    expect(owner.skills).toEqual({ sources: ["vercel"], skills: [], notes: { "vercel-react-best-practices": "Read it for the hooks" } });
    expect(existsSync(join(dir, ".agents", "skills", "tdd"))).toBe(false);

    expect(orchestrator!.configureProjectSkills(project.id)).toMatchObject({ scope: null });
    expect(orchestrator!.db.getProject(project.id)!.skills).toEqual(owner.skills);

    // Asked by hand, the folder sets the scope again; the notes of the owner ride along.
    const byHand = orchestrator!.configureProjectSkills(project.id, { byHand: true })!;
    expect(byHand.scope).toEqual({ sources: [...GENERAL, "vercel"], skills: ["vercel-react-best-practices"], setBy: "folder" });
    expect(orchestrator!.db.getProject(project.id)!.skills).toEqual({
      sources: [...GENERAL, "vercel"],
      skills: ["vercel-react-best-practices"],
      notes: { "vercel-react-best-practices": "Read it for the hooks" },
      setBy: "folder",
    });
    expect(existsSync(join(dir, ".agents", "skills", "tdd"))).toBe(true);
  });

  test("a scope the folder set goes back to the whole base when its folder names no framework anymore", async () => {
    await start(baseOf(BASE_SKILLS));
    const dir = projectFolder("thinny-project-plain-", { dependencies: { next: "15.1.0" } });
    const project = await orchestrator!.addProject({ path: dir });
    expect(existsSync(join(dir, ".agents", "skills", "tdd"))).toBe(true);

    writeFileSync(join(dir, "package.json"), JSON.stringify({ dependencies: { vue: "^3.5.0" } }));
    const read = orchestrator!.configureProjectSkills(project.id, { byHand: true })!;
    expect(read.scope).toEqual({ sources: [], skills: [], setBy: "folder" });
    expect(read.project.skills).toEqual({ sources: [], skills: [], setBy: "folder" });
    expect(read.links).toEqual({ linked: [], kept: [], removed: expect.any(Array), held: [] });
    expect(existsSync(join(dir, ".agents", "skills", "tdd"))).toBe(false);
    expect(existsSync(join(dir, ".claude", "skills", "vercel-react-best-practices"))).toBe(false);

    // The framework comes back: the folder sets the scope again on its own, and the links follow.
    writeFileSync(join(dir, "package.json"), JSON.stringify({ dependencies: { next: "15.1.0" } }));
    const again = orchestrator!.configureProjectSkills(project.id)!;
    orchestrator!.reconcileProjectSkillLinksQuietly(again.project);
    expect(again.scope).toEqual({ sources: [...GENERAL, "vercel"], skills: ["vercel-react-best-practices"], setBy: "folder" });
    expect(existsSync(join(dir, ".agents", "skills", "tdd"))).toBe(true);
  });

  test("the switch off removes every link of ThinnyTT, and deleting the project removes them from its folder", async () => {
    await start(baseOf(BASE_SKILLS));
    const dir = projectFolder("thinny-project-expo-", { dependencies: { expo: "^52.0.0" } });
    const project = await orchestrator!.addProject({ path: dir });
    const link = join(dir, ".agents", "skills", "vercel-composition-patterns");
    expect(lstatSync(link).isSymbolicLink()).toBe(true);

    orchestrator!.updateSettings({ projectSkillsInFolder: false });
    orchestrator!.reconcileAllProjectSkillLinks();
    expect(existsSync(link)).toBe(false);
    expect(existsSync(join(dir, ".claude", "skills", "vercel-composition-patterns"))).toBe(false);
    // The folders ThinnyTT created for its links go with them.
    expect(existsSync(join(dir, ".agents"))).toBe(false);
    expect(existsSync(join(dir, ".claude"))).toBe(false);
    expect(orchestrator!.projectSkillLinksOf(project.id)).toEqual({ enabled: false, store: true, skills: [], held: [] });

    orchestrator!.updateSettings({ projectSkillsInFolder: true });
    orchestrator!.reconcileAllProjectSkillLinks();
    expect(lstatSync(link).isSymbolicLink()).toBe(true);

    expect(orchestrator!.deleteProject(project.id)).toBe(true);
    expect(existsSync(link)).toBe(false);
  });

  test("at each start, every project that chose nothing is configured by its folder", async () => {
    const skillBase = baseOf(BASE_SKILLS);
    const home = temp("thinny-folder-home-");
    process.env.HOME = home;
    const db = new ThinnyDatabase(":memory:");
    const dir = projectFolder("thinny-project-start-", { dependencies: { "react-dom": "19.0.0" } });
    // A project known before the daemon learned to read folders: it chose nothing.
    const project = db.upsertProject({ name: "start", path: dir, defaultAgent: "claude", gitBranch: null });
    expect(project.skills).toEqual({ sources: [], skills: [] });

    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: quietAll(),
      skillBase: new SkillBase(skillBase),
      baseSkillsLink: join(home, ".thinnytt", "base-skills"),
    });
    await orchestrator.init();
    expect(db.getProject(project.id)!.skills).toEqual({
      sources: [...GENERAL, "vercel"],
      skills: ["vercel-react-best-practices"],
      setBy: "folder",
    });
    expect(readlinkSync(join(home, ".thinnytt", "base-skills"))).toBe(skillBase);
    expect(existsSync(join(dir, ".agents", "skills", "vercel-react-best-practices", "SKILL.md"))).toBe(true);
  });

  test("without the link to the base, which only the daemon holds, a project is scoped and nothing is linked", async () => {
    const skillBase = baseOf(BASE_SKILLS);
    const home = temp("thinny-folder-home-");
    process.env.HOME = home;
    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: quietAll(),
      skillBase: new SkillBase(skillBase),
    });
    await orchestrator.init();
    const dir = projectFolder("thinny-project-nolink-", { dependencies: { next: "15.1.0" } });
    const project = await orchestrator!.addProject({ path: dir });
    expect(project.skills).toMatchObject({ sources: [...GENERAL, "vercel"], setBy: "folder" });
    expect(existsSync(join(dir, ".agents"))).toBe(false);
    expect(existsSync(join(home, ".thinnytt"))).toBe(false);
    expect(orchestrator!.projectSkillLinksOf(project.id)).toMatchObject({ enabled: true, store: false, skills: [] });
    expect(orchestrator!.writeBaseStoreLink()).toBe(false);
    expect(existsSync(join(home, ".thinnytt"))).toBe(false);
  });

  test("a project born from a session discovered in a folder is configured by its folder at once", async () => {
    const skillBase = baseOf(BASE_SKILLS);
    const home = temp("thinny-folder-home-");
    process.env.HOME = home;
    const db = new ThinnyDatabase(":memory:");
    const dir = projectFolder("thinny-project-born-", { dependencies: { next: "15.1.0" } });
    const now = new Date().toISOString();
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      // Every tool is quiet: one the set leaves out would be the real one, and a discovery would
      // read the real sessions of this Mac and configure their real folders.
      adapters: quietAll([
        { agentType: "zcode", nativeSessionId: "z-born-1", cwd: dir, title: "One", status: "idle", lastSummary: "Ready", createdAt: now, updatedAt: now, archivedAt: null },
      ]),
      skillBase: new SkillBase(skillBase),
      baseSkillsLink: join(home, ".thinnytt", "base-skills"),
    });
    await orchestrator.init();
    const discovered = await orchestrator.discoverExternalSessions();
    expect(discovered.length).toBe(1);
    const born = db.getProject(discovered[0]!.projectId!)!;
    expect(born.skills).toEqual({ sources: [...GENERAL, "vercel"], skills: ["vercel-react-best-practices"], setBy: "folder" });
    expect(existsSync(join(dir, ".agents", "skills", "vercel-react-best-practices", "SKILL.md"))).toBe(true);
  });
});
