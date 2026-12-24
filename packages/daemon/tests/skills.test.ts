import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SkillSummary } from "@thinnytt/shared";
import { ClaudeAdapter } from "../src/adapters/claude";
import { ZCodeAdapter } from "../src/adapters/zcode";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { createDaemonServer, type DaemonServerHandle } from "../src/server";
import { listSkills, readSkillHeader, resolveSkillsFolder, type AgentSkillRoot } from "../src/skills";
import { ThinnyDatabase } from "../src/db";

let handle: DaemonServerHandle | null = null;
const tempDirs: string[] = [];

afterEach(async () => {
  if (handle) {
    await handle.stop();
    handle = null;
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

/** Writes a skill folder, and returns its path. */
function writeSkill(root: string, name: string, header: string): string {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), `${header}\n\n# ${name}\n\nBody of the skill.\n`, "utf8");
  return dir;
}

const outline = (skills: SkillSummary[]) => skills.map((skill) => [skill.name, skill.origin, skill.scope]);

/**
 * The roots of the tools, as their adapters answer them (the orchestrator flattens the same).
 * The discovery drops a root that does not apply: a null cwd or home ignores the roots of that
 * side, whatever folder the adapters were asked with.
 */
function agentRoots(cwd: string | null, home: string | null): AgentSkillRoot[] {
  const cwdDir = cwd ?? home ?? "";
  const homeDir = home ?? cwd ?? "";
  return [...new ClaudeAdapter().skillRoots!(cwdDir, homeDir), ...new ZCodeAdapter().skillRoots!(cwdDir, homeDir)];
}

describe("Skills", () => {
  test("reads the name and the description of a SKILL.md header", () => {
    expect(
      readSkillHeader(
        '---\nname: hallmark\ndescription: "Design skill for websites. Use when asked."\nargument-hint: "<prompt>"\nmetadata:\n  opencode/slash: "true"\n---\n\n# Hallmark\n',
      ),
    ).toEqual({ name: "hallmark", description: "Design skill for websites. Use when asked." });

    // A description folded over several lines is read as one sentence.
    expect(
      readSkillHeader(
        "---\nname: deploy\ndescription: >\n  Deploys the site\n  to the edge. Reads the\n  account from the environment.\nversion: 1.0\n---\n",
      ),
    ).toEqual({ name: "deploy", description: "Deploys the site to the edge. Reads the account from the environment." });
    expect(readSkillHeader("---\nname: notes\ndescription: |\n  First line.\n  Second line.\n---\n")).toEqual({
      name: "notes",
      description: "First line. Second line.",
    });
    expect(readSkillHeader("---\ndescription: No name given.\n---\n")).toEqual({ name: null, description: "No name given." });
    expect(readSkillHeader("---\nname: silent\n---\n")).toEqual({ name: "silent", description: null });
    expect(readSkillHeader("# No header\nname: ignored\n")).toBeNull();
    expect(readSkillHeader("")).toBeNull();
    expect(readSkillHeader("---\r\nname: crlf\r\ndescription: Windows lines.\r\n---\r\n")).toEqual({
      name: "crlf",
      description: "Windows lines.",
    });
  });

  test("lists the skills of a project and of the user, the project's hiding the user's", () => {
    const home = tempDir("thinny-skills-home-");
    const project = tempDir("thinny-skills-project-");

    const homeClaude = join(home, ".claude", "skills");
    const homeAgents = join(home, ".agents", "skills");
    const homeZcode = join(home, ".zcode", "skills");
    writeSkill(homeClaude, "deploy", "---\nname: deploy\ndescription: Deploys from the user's folder.\n---");
    const figma = writeSkill(homeAgents, "figma", "---\nname: figma\ndescription: Reads Figma frames.\n---");
    writeSkill(homeZcode, "ab-testing", "---\nname: ab-testing\ndescription: Plans an A/B test.\n---");
    // A folder without a SKILL.md, a hidden folder and a broken header are skipped or fall back.
    mkdirSync(join(homeClaude, "notes-only"), { recursive: true });
    writeSkill(homeClaude, ".draft", "---\nname: draft\ndescription: Hidden.\n---");
    const nameless = writeSkill(homeAgents, "unnamed-skill", "---\ndescription: Takes its name from its folder.\n---");
    writeSkill(homeAgents, "no-header", "Just a file.");
    writeSkill(homeAgents, "empty-header", "---\n---\n");

    // Without a project: the user's skills only.
    expect(outline(listSkills(null, home, agentRoots(null, home)))).toEqual([
      ["ab-testing", "user", "zcode"],
      ["deploy", "user", "claude"],
      ["figma", "user", "agents"],
      ["unnamed-skill", "user", "agents"],
    ]);
    expect(listSkills(null, home, agentRoots(null, home)).find((skill) => skill.name === "figma")?.path).toBe(figma);
    expect(listSkills(null, home, agentRoots(null, home)).find((skill) => skill.name === "unnamed-skill")).toMatchObject({
      description: "Takes its name from its folder.",
      path: nameless,
    });

    // A skill of the project with the same name hides the user's.
    const local = writeSkill(join(project, ".claude", "skills"), "deploy", "---\nname: deploy\ndescription: Deploys for this project only.\n---");
    writeSkill(join(project, ".agents", "skills"), "release", "---\nname: release\ndescription: Cuts a release of this project.\n---");
    expect(outline(listSkills(project, home, agentRoots(project, home)))).toEqual([
      ["ab-testing", "user", "zcode"],
      ["deploy", "project", "claude"],
      ["figma", "user", "agents"],
      ["release", "project", "agents"],
      ["unnamed-skill", "user", "agents"],
    ]);
    expect(listSkills(project, home, agentRoots(project, home)).find((skill) => skill.name === "deploy")?.path).toBe(local);

    // An empty home, or a folder without skills, lists nothing.
    expect(listSkills(join(project, "missing"), tempDir("thinny-skills-empty-"))).toEqual([]);
  });

  test("reads the skills of the project alone when the home is null", () => {
    const home = tempDir("thinny-skills-null-home-");
    const project = tempDir("thinny-skills-null-project-");
    writeSkill(join(home, ".zcode", "skills"), "home-only", "---\nname: home-only\ndescription: Lives in the home.\n---");
    writeSkill(join(project, ".claude", "skills"), "local-only", "---\nname: local-only\ndescription: Lives in the project.\n---");

    // A null home does not read the folders of the user at all; the skills of the project still are.
    expect(outline(listSkills(project, null, agentRoots(project, null)))).toEqual([["local-only", "project", "claude"]]);
  });

  test("only looks into a folder given as an absolute path", () => {
    expect(resolveSkillsFolder(undefined)).toBeNull();
    expect(resolveSkillsFolder("  ")).toBeNull();
    expect(resolveSkillsFolder("/tmp/somewhere")).toBe("/tmp/somewhere");
    expect(() => resolveSkillsFolder("relative/path")).toThrow("absolute");
    expect(() => resolveSkillsFolder("/tmp/a\0b")).toThrow("absolute");
  });

  test("exposes the skills over HTTP", async () => {
    const uiDir = tempDir("thinny-ui-test-");
    const db = new ThinnyDatabase(":memory:");
    const orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false });
    handle = await createDaemonServer({ port: 0, writeDaemonJson: false, uiDir, orchestrator });
    const headers = { Authorization: `Bearer ${handle.token}` };

    expect((await fetch(`${handle.baseUrl}/api/skills`)).status).toBe(401);

    const userOnly = (await (await fetch(`${handle.baseUrl}/api/skills`, { headers })).json()) as {
      cwd: string | null;
      skills: SkillSummary[];
    };
    expect(userOnly.cwd).toBeNull();
    expect(Array.isArray(userOnly.skills)).toBe(true);
    expect(userOnly.skills.every((skill) => skill.origin === "user")).toBe(true);
    expect(userOnly.skills.map((skill) => skill.name)).toEqual([...userOnly.skills.map((skill) => skill.name)].sort());

    const refused = await fetch(`${handle.baseUrl}/api/skills?cwd=relative`, { headers });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: string }).error).toContain("absolute");

    const ofFolder = (await (await fetch(`${handle.baseUrl}/api/skills?cwd=${encodeURIComponent("/tmp")}`, { headers })).json()) as {
      cwd: string;
      skills: SkillSummary[];
    };
    expect(ofFolder.cwd).toBe("/tmp");
    expect(ofFolder.skills.map((skill) => skill.name)).toEqual(userOnly.skills.map((skill) => skill.name));
  });
});
