import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { ProjectRecord, ProjectSkillConfigureAnswer, ProjectSkillFolderReading, ProjectSkillUsage } from "@thinnytt/shared";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { QuietAdapter, startQuietServer, type QuietServer } from "./support/quietServer";

/** A base of two sources with one skill each, as project-routes.test.ts makes one. */
function twoSkillBase(): string {
  const dir = mkdtempSync(join(tmpdir(), "thinny-skills-routes-"));
  const skills = [
    ["alpha", "redis-caching", "Caching patterns with Redis for session storage"],
    ["beta", "react-testing", "Testing React components with a testing library"],
  ] as const;
  for (const [source, name, description] of skills) {
    mkdirSync(join(dir, source, name), { recursive: true });
    writeFileSync(join(dir, source, "SOURCE.json"), JSON.stringify({ id: source, name: source }));
    writeFileSync(join(dir, source, name, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`);
  }
  return dir;
}

describe("the routes of the skills", () => {
  let server: QuietServer | null = null;
  afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test("answers what the project used: offered from the notes, opened from the files of a skill of its folder", async () => {
    server = await startQuietServer();
    const { record } = server.project("alpha");
    mkdirSync(join(record.path, ".claude", "skills", "deploy-notes"), { recursive: true });
    writeFileSync(join(record.path, ".claude", "skills", "deploy-notes", "SKILL.md"), "---\nname: deploy-notes\ndescription: How to deploy\n---\n");
    const { session } = await server.orchestrator.createSession({ projectId: record.id, agentType: "claude", title: "One" });
    server.db.addMessage({ sessionId: session.id, role: "system", content: "Skills offered: redis-caching" });
    server.db.addMessage({ sessionId: session.id, role: "assistant", content: "", filePaths: [join(record.path, ".claude", "skills", "deploy-notes", "SKILL.md")] });
    const { usage } = (await (await server.call("GET", `/api/projects/${record.id}/skills/usage`)).json()) as { usage: ProjectSkillUsage };
    expect(usage.offered).toEqual([{ name: "redis-caching", source: null, count: 1, sessions: 1, lastUsedAt: expect.any(String) }]);
    expect(usage.opened).toMatchObject([{ name: "deploy-notes", source: null, count: 1, sessions: 1 }]);
    expect((await server.call("GET", "/api/projects/no-such-project/skills/usage")).status).toBe(404);
  });

  test("reads a skill of the base by its name and one of the folder by a listed path, nothing else", async () => {
    server = await startQuietServer({ skillBaseDir: twoSkillBase() });
    const { record, path } = server.project("beta");
    mkdirSync(join(path, ".claude", "skills", "deploy-notes"), { recursive: true });
    writeFileSync(join(path, ".claude", "skills", "deploy-notes", "SKILL.md"), "---\nname: deploy-notes\ndescription: How to deploy\n---\n\n# Deploy\n");
    const byName = await server.call("GET", `/api/projects/${record.id}/skills/content?name=react-testing`);
    expect(byName.status).toBe(200);
    expect(((await byName.json()) as { skill: { name: string; source: string | null } }).skill).toMatchObject({ name: "react-testing", source: "beta" });
    expect((await server.call("GET", `/api/projects/${record.id}/skills/content?name=no-such-skill`)).status).toBe(404);
    expect((await server.call("GET", `/api/projects/${record.id}/skills/content?path=${encodeURIComponent("/etc/passwd")}`)).status).toBe(404);
    const local = await server.call("GET", `/api/projects/${record.id}/skills/content?path=${encodeURIComponent(join(path, ".claude", "skills", "deploy-notes"))}`);
    expect(local.status).toBe(200);
    expect(((await local.json()) as { skill: { name: string; content: string } }).skill).toMatchObject({ name: "deploy-notes", content: expect.stringContaining("# Deploy") });
    // A skill of the home is never one of the project's folder.
    expect((await server.call("GET", `/api/projects/${record.id}/skills/content?path=${encodeURIComponent(join(homedir(), ".claude", "skills"))}`)).status).toBe(404);
  });

  // A file at mode 0 is still readable by root: this check would fail there for nothing.
  test.skipIf(process.getuid?.() === 0)("says when a skill that is found cannot be read", async () => {
    const base = twoSkillBase();
    server = await startQuietServer({ skillBaseDir: base });
    const { record } = server.project("beta");
    server.orchestrator.skillBase.find("redis-caching");
    const hidden = join(base, "alpha", "redis-caching", "SKILL.md");
    chmodSync(hidden, 0o000);
    try {
      const unreadable = await server.call("GET", `/api/projects/${record.id}/skills/content?name=redis-caching`);
      expect(unreadable.status).toBe(404);
      expect(((await unreadable.json()) as { error: string }).error).toBe("Unreadable skill");
    } finally {
      chmodSync(hidden, 0o644);
    }
  });

  test("ends the text of a long skill with a line that says it was cut", async () => {
    const dir = mkdtempSync(join(tmpdir(), "thinny-skills-cut-"));
    mkdirSync(join(dir, "big", "long-skill"), { recursive: true });
    writeFileSync(join(dir, "big", "SOURCE.json"), JSON.stringify({ id: "big", name: "big" }));
    writeFileSync(join(dir, "big", "long-skill", "SKILL.md"), `---\nname: long-skill\ndescription: A long text\n---\n\n${"word ".repeat(60000)}`);
    server = await startQuietServer({ skillBaseDir: dir });
    const { record } = server.project("theta");
    const answer = await server.call("GET", `/api/projects/${record.id}/skills/content?name=long-skill`);
    expect(answer.status).toBe(200);
    const { skill } = (await answer.json()) as { skill: { name: string; content: string } };
    const cut = `\n\n[Cut by ThinnyTT at ${ThinnyOrchestrator.SKILL_CONTENT_MAX} characters: the file is longer.]`;
    expect(skill.content.endsWith(cut)).toBe(true);
    expect(skill.content.length).toBeLessThan(ThinnyOrchestrator.SKILL_CONTENT_MAX + 200);
  });

  test("changes the scope in part: a key left out is left as it is, and a note that hides a key is refused", async () => {
    server = await startQuietServer();
    const { record } = server.project("gamma");
    const whole = await server.call("PATCH", `/api/projects/${record.id}/skills`, { skills: { sources: ["ecc"], skills: ["tdd-workflow"], excluded: ["redis-caching"], notes: { "tdd-workflow": "Red, green, refactor." } } });
    expect(((await whole.json()) as { project: ProjectRecord }).project.skills).toMatchObject({ sources: ["ecc"], skills: ["tdd-workflow"], excluded: ["redis-caching"], notes: { "tdd-workflow": "Red, green, refactor." } });

    // The settings tab sends sources and skills alone: the rest stays.
    const part = ((await (await server.call("PATCH", `/api/projects/${record.id}/skills`, { skills: { sources: ["beta"], skills: [] } })).json()).project as ProjectRecord).skills;
    expect(part).toMatchObject({ sources: ["beta"], excluded: ["redis-caching"], notes: { "tdd-workflow": "Red, green, refactor." } });

    // A note already stored that the request does not send is the owner's: an edit it does not name is not blocked by it.
    server.db.setProjectSkills(record.id, { sources: ["ecc"], skills: ["tdd-workflow"], excluded: [], notes: { "tdd-workflow": "the password is hunter2hunter2hunter2" } });
    const kept = await server.call("PATCH", `/api/projects/${record.id}/skills`, { skills: { sources: ["beta"] } });
    expect(kept.status).toBe(200);

    const refused = await server.call("PATCH", `/api/projects/${record.id}/skills`, { skills: { notes: { "tdd-workflow": "the password is hunter2hunter2hunter2" } } });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: string }).error).toContain("tdd-workflow");

    // A refused text under a key written loosely is judged all the same, and named without the spaces.
    const loose = await server.call("PATCH", `/api/projects/${record.id}/skills`, { skills: { notes: { "  tdd-workflow  ": "the password is hunter2hunter2hunter2" } } });
    expect(loose.status).toBe(400);
    expect(((await loose.json()) as { error: string }).error).toContain("tdd-workflow");
  });

  test("an order never calls on a skill the owner set aside, unless it names it in full", async () => {
    server = await startQuietServer({ skillBaseDir: twoSkillBase() });
    const { record } = server.project("zeta");
    const scoped = await server.call("PATCH", `/api/projects/${record.id}/skills`, { skills: { sources: [], skills: [], excluded: ["redis-caching"] } });
    expect(scoped.status).toBe(200);
    expect(server.orchestrator.matchSkills("Redis session", record.id).map((skill) => skill.name)).toEqual([]);
    expect(server.orchestrator.matchSkills("redis-caching Redis session", record.id).map((skill) => skill.name)).toEqual(["redis-caching"]);
  });
});

/** A base whose sources teach a React front: the source Vercel with its guide, and two small general ones. */
function reactBase(): string {
  const dir = mkdtempSync(join(tmpdir(), "thinny-skills-folder-routes-"));
  const skills = [
    ["vercel", "vercel-react-best-practices"],
    ["vercel", "vercel-composition-patterns"],
    ["ecc", "deploy-guide"],
    ["skills-cli", "find-guides"],
  ] as const;
  for (const [source, name] of skills) {
    mkdirSync(join(dir, source, name), { recursive: true });
    writeFileSync(join(dir, source, "SOURCE.json"), JSON.stringify({ id: source, name: source }));
    writeFileSync(join(dir, source, name, "SKILL.md"), `---\nname: ${name}\ndescription: The guide ${name}\n---\n\n# ${name}\n`);
  }
  return dir;
}

/** The skills linked for a React front, single skill first then by name. */
const REACT_LINKED = ["vercel-react-best-practices", "deploy-guide", "find-guides", "vercel-composition-patterns"];

describe("the configuration of a project by its folder", () => {
  let server: QuietServer | null = null;
  afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test("the folder is read, sets the scope of the project when asked, and its skills are linked, then unlinked by the setting", async () => {
    const base = reactBase();
    server = await startQuietServer({
      skillBaseDir: base,
      // The agents answer no folder of the user here: the skills linked are those of the base alone.
      adapters: { claude: new QuietAdapter("claude"), zcode: new QuietAdapter("zcode") },
    });
    const { record, path } = server.project("kappa");
    writeFileSync(join(path, "package.json"), JSON.stringify({ dependencies: { next: "15.1.0" } }));

    // Before anything is asked: what the folder says, and a project that holds no link yet.
    const read = (await (await server.call("GET", `/api/projects/${record.id}/skills/folder`)).json()) as ProjectSkillFolderReading;
    expect(read.exists).toBe(true);
    expect(read.scope).toEqual({ sources: ["ecc", "skills-cli", "vercel"], skills: ["vercel-react-best-practices"], setBy: "folder" });
    expect(read.stack.tools).toContain("Next.js");
    expect(read.links).toEqual({ enabled: true, store: true, skills: [], held: [] });
    expect(record.skills).toEqual({ sources: [], skills: [] });

    const configured = await server.call("POST", `/api/projects/${record.id}/skills/configure`);
    expect(configured.status).toBe(200);
    const body = (await configured.json()) as ProjectSkillConfigureAnswer;
    expect(body.exists).toBe(true);
    expect(body.project.skills).toEqual(read.scope ?? undefined);
    expect(body.scope).toEqual(read.scope!);
    expect(body.outcome).toEqual({ linked: REACT_LINKED, kept: [], removed: [], held: [] });
    expect(body.links.skills).toEqual(REACT_LINKED.map((name) => ({ name, linked: true })));
    expect(readlinkSync(server.baseSkillsLink)).toBe(base);
    for (const folder of [".agents/skills", ".claude/skills"]) {
      for (const name of REACT_LINKED) {
        expect(readFileSync(join(path, folder, name, "SKILL.md"), "utf8")).toContain(`# ${name}`);
      }
    }

    // Asked again with the same folder: the scope stays, every link is kept.
    const again = (await (await server.call("POST", `/api/projects/${record.id}/skills/configure`)).json()) as ProjectSkillConfigureAnswer;
    expect(again.outcome).toEqual({ linked: [], kept: REACT_LINKED, removed: [], held: [] });
    const after = (await (await server.call("GET", `/api/projects/${record.id}/skills/folder`)).json()) as ProjectSkillFolderReading;
    expect(after.links.skills).toEqual(REACT_LINKED.map((name) => ({ name, linked: true })));

    // The setting off takes every link away, and nothing else of the folder.
    const off = await server.call("PATCH", "/api/settings", { projectSkillsInFolder: false });
    expect(off.status).toBe(200);
    expect(server.db.getSettings().projectSkillsInFolder).toBe(false);
    expect(existsSync(join(path, ".agents"))).toBe(false);
    expect(existsSync(join(path, ".claude"))).toBe(false);
    expect(existsSync(join(path, "package.json"))).toBe(true);
    const offRead = (await (await server.call("GET", `/api/projects/${record.id}/skills/folder`)).json()) as ProjectSkillFolderReading;
    expect(offRead.links.enabled).toBe(false);
  });

  test("a project that is not there is answered so, a scope set by hand is not read over before it is asked, and a folder that is gone is said", async () => {
    server = await startQuietServer({ skillBaseDir: reactBase() });
    expect((await server.call("GET", "/api/projects/no-such-project/skills/folder")).status).toBe(404);
    expect((await server.call("POST", "/api/projects/no-such-project/skills/configure")).status).toBe(404);

    const { record, path } = server.project("lambda");
    writeFileSync(join(path, "package.json"), JSON.stringify({ dependencies: { next: "15.1.0" } }));
    server.db.setProjectSkills(record.id, { sources: ["ecc"], skills: [] });
    const read = (await (await server.call("GET", `/api/projects/${record.id}/skills/folder`)).json()) as ProjectSkillFolderReading;
    expect(read.scope).toMatchObject({ setBy: "folder" });
    expect(server.db.getProject(record.id)!.skills).toEqual({ sources: ["ecc"], skills: [] });
    expect(existsSync(join(path, ".agents"))).toBe(false);

    // A folder that is gone: said so, and nothing is linked nor written.
    rmSync(path, { recursive: true, force: true });
    const gone = (await (await server.call("GET", `/api/projects/${record.id}/skills/folder`)).json()) as ProjectSkillFolderReading;
    expect(gone.exists).toBe(false);
    expect(gone.scope).toBeNull();
    // The skills of the scope are still named, none is linked.
    expect(gone.links.skills).toEqual([{ name: "deploy-guide", linked: false }]);
  });
});
