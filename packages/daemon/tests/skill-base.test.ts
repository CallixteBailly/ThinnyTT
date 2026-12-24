import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType, type BaseSkill, type ServerEvent, type SkillSourceInfo } from "@thinnytt/shared";
import { type AgentAdapter, type StartTurnOptions, type TurnHandle, type TurnMessageEvent, type TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { createDaemonServer, type DaemonServerHandle } from "../src/server";
import { buildSkillsBrief, SKILL_NOTE_PREFIX, SkillBase } from "../src/skill-base";
import { withoutSpecialist, withoutSpecialistNotes } from "./support/brief";

/** Adapter whose turn stays open until the test ends it. */
class HeldAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES };
  public readonly prompts: string[] = [];
  private callbacks: StartTurnOptions["callbacks"] | null = null;
  private settle: ((result: TurnResult) => void) | null = null;

  constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect(): Promise<AgentAvailability> {
    return { agentType: this.agentType, installed: true, binaryPath: "/mock/claude", acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions() {
    return [];
  }

  public pushMessage(message: TurnMessageEvent): void {
    this.callbacks?.onMessage?.(message);
  }

  public finish(outputText: string): void {
    this.settle?.({ ok: true, nativeSessionId: null, outputText, summary: outputText });
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    // The block of the specialist the order goes to is set aside: these tests read the skills.
    this.prompts.push(withoutSpecialist(opts.prompt));
    this.callbacks = opts.callbacks;
    let resolveResult: ((result: TurnResult) => void) | null = null;
    const resultPromise = new Promise<TurnResult>((resolve) => {
      resolveResult = resolve;
    });
    const settle = (result: TurnResult) => {
      if (!resolveResult) return;
      const resolve = resolveResult;
      resolveResult = null;
      this.settle = null;
      resolve(result);
    };
    this.settle = settle;
    return {
      handle: {
        cancel: async () =>
          settle({ ok: false, cancelled: true, nativeSessionId: opts.nativeSessionId, outputText: "", summary: "Cancelled" }),
      },
      resultPromise,
    };
  }
}

let orchestrator: ThinnyOrchestrator | null = null;
let handle: DaemonServerHandle | null = null;
const tempDirs: string[] = [];

afterEach(async () => {
  if (handle) {
    await handle.stop();
    handle = null;
  }
  if (orchestrator) {
    await orchestrator.shutdown();
    orchestrator = null;
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

/** A tool nothing installs, so a source needing it is never ready unless a test puts it on the PATH. */
const MISSING_TOOL = "thinny-skill-demo-tool";

/** Two sources: three skills laid out the way scripts/sync-skill-sources.mjs writes them, and a plugin whose skills need a tool. */
function writeBase(): string {
  const dir = mkdtempSync(join(tmpdir(), "thinny-skills-"));
  tempDirs.push(dir);
  const base = join(dir, "ecc");
  const skills: Record<string, string> = {
    "tdd-workflow":
      "Test-driven development workflow: write a failing test first, implement the smallest change to green, then refactor. Use when writing a new feature or fixing a bug.",
    "security-review":
      "Security review of a diff or a whole module: authentication, authorization, injection, secrets, dependencies.",
    "redis-patterns": "Redis data structure patterns, caching strategies, distributed locks, rate limiting, pub/sub, and connection pooling.",
  };
  for (const [name, description] of Object.entries(skills)) {
    mkdirSync(join(base, name, "scripts"), { recursive: true });
    writeFileSync(join(base, name, "SKILL.md"), `---\nname: ${name}\ndescription: "${description}"\n---\n\n# ${name}\n`);
    if (name === "redis-patterns") writeFileSync(join(base, name, "scripts", "bench.py"), "print('bench')\n");
  }
  writeFileSync(
    join(base, "SOURCE.json"),
    JSON.stringify({ id: "ecc", name: "ECC", repository: "https://example.invalid/ecc", license: "MIT", version: "9.9.9", tag: "v9.9.9", commit: "a".repeat(40), count: 3, description: null, requirement: null }),
  );
  // The plugin holds a skill named like one of ECC, which the loader then qualifies with its source.
  const plug = join(dir, "plug");
  const pluginSkills: Record<string, string> = {
    "kb-search": "Search and chat over a knowledge base of documents through the kb CLI: collections, search, chat, sessions.",
    "redis-patterns": "Redis caching strategies for the plugin: locks, rate limiting, connection pooling.",
  };
  for (const [name, description] of Object.entries(pluginSkills)) {
    mkdirSync(join(plug, name), { recursive: true });
    writeFileSync(join(plug, name, "SKILL.md"), `---\nname: ${name}\ndescription: "${description}"\n---\n\n# ${name}\n`);
  }
  writeFileSync(
    join(plug, "SOURCE.json"),
    JSON.stringify({
      id: "plug",
      name: "Plug",
      repository: "https://example.invalid/plug",
      license: "Apache-2.0",
      version: "0.1.0",
      tag: null,
      commit: "b".repeat(40),
      count: 2,
      description: "A plugin of the tests.",
      requirement: { tools: [MISSING_TOOL], install: `${MISSING_TOOL} setup`, optional: false },
    }),
  );
  writeFileSync(
    join(plug, "mcp.json"),
    JSON.stringify({ mcpServers: { plug: { command: "node", args: ["${PLUGIN_ROOT}/servers/proxy.mjs"] } } }),
  );
  return dir;
}

/** A folder holding a runnable file named after the missing tool: the plugin is ready on this PATH. */
function writeTool(): string {
  const bin = mkdtempSync(join(tmpdir(), "thinny-skills-bin-"));
  tempDirs.push(bin);
  writeFileSync(join(bin, MISSING_TOOL), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  return bin;
}

async function start(skillBaseDir: string, path = "") {
  const db = new ThinnyDatabase(":memory:");
  const adapter = new HeldAdapter("claude");
  const skillBase = new SkillBase(skillBaseDir, () => path);
  orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, adapters: { claude: adapter }, skillBase });
  await orchestrator.init();
  return { db, adapter, orchestrator };
}

const entries = (db: ThinnyDatabase, sessionId: string) =>
  withoutSpecialistNotes(db.listMessages(sessionId)).map((message) => `${message.role}:${message.content}`);

describe("Skills of the base briefed with the orders", () => {
  test("the order is sent with the skills it calls for, and the transcript says which", async () => {
    const baseDir = writeBase();
    const { db, adapter, orchestrator } = await start(baseDir);
    const { session } = await orchestrator.createSession({ cwd: "/tmp/skill-demo", agentType: "claude", prompt: "Fais une revue de sécurité de ce module" });

    expect(adapter.prompts).toHaveLength(1);
    const prompt = adapter.prompts[0]!;
    expect(prompt.startsWith("[ThinnyTT skills]\n")).toBe(true);
    expect(prompt).toContain("1. security-review: ");
    expect(prompt).toContain(`SKILL.md: ${join(baseDir, "ecc", "security-review", "SKILL.md")}`);
    expect(prompt).not.toContain("tdd-workflow");
    expect(prompt.endsWith("\n\nFais une revue de sécurité de ce module")).toBe(true);
    expect(entries(db, session.id)).toEqual([
      "user:Fais une revue de sécurité de ce module",
      `system:${SKILL_NOTE_PREFIX}security-review`,
    ]);
    adapter.finish("Done");
    await Bun.sleep(30);
  });

  test("an order outside the base goes to the agent unchanged", async () => {
    const { db, adapter, orchestrator } = await start(writeBase());
    const { session } = await orchestrator.createSession({ cwd: "/tmp/skill-demo", agentType: "claude", prompt: "Bonjour, quel est le statut ?" });
    expect(adapter.prompts).toEqual(["Bonjour, quel est le statut ?"]);
    expect(entries(db, session.id)).toEqual(["user:Bonjour, quel est le statut ?"]);
    adapter.finish("Ok");
    await Bun.sleep(30);
  });

  test("the interface can set a skill aside for one order", async () => {
    const { adapter, orchestrator } = await start(writeBase());
    const { session } = await orchestrator.createSession({ cwd: "/tmp/skill-demo", agentType: "claude" });
    orchestrator.sendMessageToSession(session.id, "Fais une revue de sécurité", { skipSkills: ["security-review"] });
    expect(adapter.prompts).toEqual(["Fais une revue de sécurité"]);
    adapter.finish("Done");
    await Bun.sleep(30);
  });

  test("a pinned skill goes with every order, even when the automatic choice is off", async () => {
    const { db, adapter, orchestrator } = await start(writeBase());
    db.updateSettings({ skillAutoSelect: false });

    const { session } = await orchestrator.createSession({ cwd: "/tmp/skill-demo", agentType: "claude" });
    const pinned = orchestrator.pinSessionSkills(session.id, { pin: ["tdd"] });
    expect(pinned.session.pinnedSkills).toEqual(["tdd-workflow"]);
    expect(pinned.skills.map((skill) => skill.name)).toEqual(["tdd-workflow"]);
    expect(orchestrator.matchSkills("revue de sécurité")).toEqual([]);

    orchestrator.sendMessageToSession(session.id, "Ajoute un cache Redis");
    expect(adapter.prompts[0]!.startsWith("[ThinnyTT skills]")).toBe(true);
    expect(adapter.prompts[0]).toContain("1. tdd-workflow: ");
    expect(adapter.prompts[0]).not.toContain("redis-patterns");
    expect(entries(db, session.id)[1]).toBe(`system:${SKILL_NOTE_PREFIX}tdd-workflow`);
    adapter.finish("Done");
    await Bun.sleep(30);

    // With the automatic choice back on, the pinned skill comes first and the order's skill follows.
    db.updateSettings({ skillAutoSelect: true });
    orchestrator.sendMessageToSession(session.id, "Fais une revue de sécurité");
    expect(adapter.prompts[1]!).toMatch(/1\. tdd-workflow: [\s\S]*2\. security-review: /);
    adapter.finish("Done");
    await Bun.sleep(30);

    const released = orchestrator.pinSessionSkills(session.id, { unpin: ["tdd-workflow"] });
    expect(released.session.pinnedSkills).toEqual([]);
    expect(released.skills).toEqual([]);
  });

  test("pinning refuses what the base does not hold", async () => {
    const { adapter, orchestrator } = await start(writeBase());
    const { session } = await orchestrator.createSession({ cwd: "/tmp/skill-demo", agentType: "claude" });
    expect(() => orchestrator.pinSessionSkills(session.id, { pin: ["nope"] })).toThrow("Unknown skill: nope");
    expect(() => orchestrator.pinSessionSkills("missing", { pin: ["tdd-workflow"] })).toThrow("Session not found");
    expect(() => orchestrator.pinSessionSkills(session.id, { pin: ["tdd-workflow", "security", "redis-patterns"] })).not.toThrow();
    expect(adapter.prompts).toEqual([]);
  });

  test("a source whose tool is missing stays out of the automatic choice until the tool is on the PATH", async () => {
    const baseDir = writeBase();
    const { adapter, orchestrator } = await start(baseDir);
    expect(orchestrator.skillBase.sources().map((source) => [source.id, source.ready])).toEqual([
      ["ecc", true],
      ["plug", false],
    ]);
    // The order is about the knowledge base: nothing is briefed while the tool of the plugin is missing.
    expect(orchestrator.matchSkills("recherche dans la knowledge base des documents")).toEqual([]);

    const tooled = new SkillBase(baseDir, () => writeTool());
    expect(tooled.sources().map((source) => [source.id, source.ready])).toEqual([
      ["ecc", true],
      ["plug", true],
    ]);
    expect(tooled.select("recherche dans la knowledge base des documents").map((skill) => skill.name)).toEqual(["kb-search"]);
    expect(tooled.missingTools(tooled.select("recherche dans la knowledge base des documents"))).toEqual(new Map());
    adapter.finish("Ok");
  });

  test("a skill named in the order, or pinned, goes even when its tool is missing, and the brief names the tool", async () => {
    const { db, adapter, orchestrator } = await start(writeBase());
    const { session } = await orchestrator.createSession({
      cwd: "/tmp/skill-demo",
      agentType: "claude",
      prompt: "applique la compétence kb-search aux specs",
    });
    const prompt = adapter.prompts[0]!;
    expect(prompt).toContain("1. kb-search: ");
    expect(prompt).toContain(`   Tools not found on this machine: ${MISSING_TOOL}`);
    expect(prompt).toContain("Do not install anything for a missing tool");
    expect(prompt.endsWith("\n\napplique la compétence kb-search aux specs")).toBe(true);
    // The order is kept as typed; a ready skill would carry no such line.
    expect(entries(db, session.id)[0]).toBe("user:applique la compétence kb-search aux specs");
    adapter.finish("Done");
    await Bun.sleep(30);

    orchestrator.pinSessionSkills(session.id, { pin: ["kb-search"] });
    orchestrator.sendMessageToSession(session.id, "continue");
    expect(adapter.prompts[1]!.startsWith("[ThinnyTT skills]")).toBe(true);
    expect(adapter.prompts[1]).toContain("Tools not found on this machine");
    // The order is kept as typed, then the note that says which skills were offered.
    expect(entries(db, session.id).slice(-2)).toEqual(["user:continue", `system:${SKILL_NOTE_PREFIX}kb-search`]);
    adapter.finish("Done");
    await Bun.sleep(30);
  });

  test("a name two sources share is told apart by its source, for pinning as for the rest", async () => {
    const { orchestrator } = await start(writeBase());
    const { session } = await orchestrator.createSession({ cwd: "/tmp/skill-demo", agentType: "claude" });
    expect(orchestrator.skillBase.find("redis-patterns")?.source).toBe("ecc");
    expect(orchestrator.skillBase.find("plug/redis-patterns")).toMatchObject({ name: "plug/redis-patterns", source: "plug" });
    expect(orchestrator.skillBase.resolve("plug/redis")?.name).toBe("plug/redis-patterns");
    expect(orchestrator.pinSessionSkills(session.id, { pin: ["plug/redis-patterns"] }).session.pinnedSkills).toEqual(["plug/redis-patterns"]);
    expect((await orchestrator.runSessionCommand(session.id, "/skill redis-patterns"))?.ok).toBe(true);
    expect(orchestrator.pinSessionSkills(session.id, { unpin: ["redis-patterns"] }).session.pinnedSkills).toEqual(["plug/redis-patterns"]);
    expect(orchestrator.skillBase.search("redis").map((skill) => skill.name)).toEqual(["redis-patterns", "plug/redis-patterns"]);
  });

  test("a session without a base pins nothing and goes on working", async () => {
    const { adapter, orchestrator } = await start("");
    const { session } = await orchestrator.createSession({ cwd: "/tmp/skill-demo", agentType: "claude", prompt: "revue de sécurité" });
    expect(adapter.prompts).toEqual(["revue de sécurité"]);
    expect(() => orchestrator.pinSessionSkills(session.id, { pin: ["tdd-workflow"] })).toThrow("The skill base is not installed");
    expect(orchestrator.matchSkills("revue de sécurité")).toEqual([]);
    adapter.finish("Ok");
    await Bun.sleep(30);
  });

  test("/skill pins and releases a skill without a model turn", async () => {
    const { db, adapter, orchestrator } = await start(writeBase());
    const { session } = await orchestrator.createSession({ cwd: "/tmp/skill-demo", agentType: "claude" });

    expect((await orchestrator.runSessionCommand(session.id, "/skill"))?.text).toContain("No pinned skill");
    const pinned = await orchestrator.runSessionCommand(session.id, "/skill security");
    expect(pinned).toMatchObject({ ok: true, name: "skill" });
    expect(pinned?.text).toBe("Skill pinned: security-review. Every order of this session is briefed with it.");
    expect((await orchestrator.runSessionCommand(session.id, "/skill"))?.text).toBe("Pinned skills: security-review.");
    expect((await orchestrator.runSessionCommand(session.id, "/skill nope"))!.ok).toBe(false);
    expect((await orchestrator.runSessionCommand(session.id, "/skill off security-review"))?.text).toBe("Skill unpinned: security-review.");
    expect(db.getSession(session.id)?.pinnedSkills).toEqual([]);
    expect(adapter.prompts).toEqual([]);
  });

  test("the continuation of an objective keeps the pinned skills and skips the automatic choice", async () => {
    const { adapter, orchestrator } = await start(writeBase());
    const { session, turnPromise } = await orchestrator.createSession({
      cwd: "/tmp/skill-demo",
      agentType: "claude",
      prompt: "Ajoute un cache Redis",
    });
    orchestrator.pinSessionSkills(session.id, { pin: ["security-review"] });
    orchestrator.setSessionGoal(session.id, { objective: "Termine le travail", maxRounds: 2 });
    adapter.finish("Not done yet");
    await turnPromise;
    await Bun.sleep(60);

    // The first order was briefed before the pin: with what it called for.
    expect(adapter.prompts[0]!).toContain("1. redis-patterns: ");
    expect(adapter.prompts[0]!).not.toContain("security-review");
    // The continuation is worded by ThinnyTT: it carries the pinned skill and no automatic choice.
    expect(adapter.prompts).toHaveLength(2);
    expect(adapter.prompts[1]!).toContain("1. security-review: ");
    expect(adapter.prompts[1]!).not.toContain("redis-patterns");
    adapter.finish("OBJECTIF_ATTEINT");
    await Bun.sleep(80);
  });
});

describe("Skill routes", () => {
  const call = async (handle: DaemonServerHandle, path: string, init?: RequestInit) => {
    const res = await fetch(`${handle.baseUrl}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${handle.token}`, "Content-Type": "application/json", ...init?.headers },
    });
    return { status: res.status, body: (await res.json()) as T };
  };
  interface T {
    sources?: SkillSourceInfo[];
    skills?: BaseSkill[];
    session?: { pinnedSkills?: string[] };
  }

  test("the base, the match of an order and the skills pinned on a session are served", async () => {
    const skillBaseDir = writeBase();
    const db = new ThinnyDatabase(":memory:");
    const adapter = new HeldAdapter("claude");
    orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, adapters: { claude: adapter }, skillBaseDir });
    await orchestrator.init();
    handle = await createDaemonServer({ port: 0, writeDaemonJson: false, orchestrator });

    const base = await call(handle, "/api/skills/base");
    expect(base.status).toBe(200);
    expect(base.body.sources).toHaveLength(2);
    expect(base.body.sources?.[0]).toMatchObject({
      id: "ecc",
      name: "ECC",
      version: "9.9.9",
      license: "MIT",
      count: 3,
      requirement: null,
      mcp: null,
      ready: true,
    });
    // The plugin says what its skills need and which server it declares; the root placeholder is the folder.
    expect(base.body.sources?.[1]).toMatchObject({
      id: "plug",
      name: "Plug",
      license: "Apache-2.0",
      description: "A plugin of the tests.",
      requirement: { tools: [MISSING_TOOL], install: `${MISSING_TOOL} setup`, optional: false },
      mcp: { name: "plug", command: "node", args: [join(skillBaseDir, "plug", "servers", "proxy.mjs")] },
      ready: false,
    });
    expect(base.body.skills?.map((skill) => skill.name)).toEqual(["redis-patterns", "security-review", "tdd-workflow", "kb-search", "plug/redis-patterns"]);
    expect(base.body.skills?.find((skill) => skill.name === "redis-patterns")).toMatchObject({ source: "ecc", hasScripts: true });
    expect(base.body.skills?.find((skill) => skill.name === "plug/redis-patterns")).toMatchObject({ source: "plug", hasScripts: false });
    const searched = await call(handle, `/api/skills/base?q=${encodeURIComponent("revue")}`);
    expect(searched.body.skills?.map((skill) => skill.name)).toEqual(["security-review"]);
    expect(searched.body.sources?.[1]?.count).toBe(2);

    const matched = await call(handle, `/api/skills/match?q=${encodeURIComponent("revue de sécurité du module")}`);
    expect(matched.body.skills?.map((skill) => skill.name)).toEqual(["security-review"]);
    expect((await call(handle, "/api/skills/match?q=Bonjour")).body).toEqual({ skills: [] });

    const created = await orchestrator.createSession({ cwd: "/tmp/skill-demo", agentType: "claude" });
    const pinned = await call(handle, `/api/sessions/${created.session.id}/skills`, { method: "PATCH", body: JSON.stringify({ pin: ["security"] }) });
    expect(pinned.status).toBe(200);
    expect(pinned.body.session?.pinnedSkills).toEqual(["security-review"]);
    expect(pinned.body.skills?.map((skill) => skill.name)).toEqual(["security-review"]);
    expect(db.getSession(created.session.id)?.pinnedSkills).toEqual(["security-review"]);

    const events: ServerEvent[] = [];
    orchestrator.onEvent((event) => events.push(event));
    const released = await call(handle, `/api/sessions/${created.session.id}/skills`, {
      method: "PATCH",
      body: JSON.stringify({ unpin: ["security-review"] }),
    });
    expect(released.body.session?.pinnedSkills).toEqual([]);
    expect(events.some((event) => event.type === "session.updated")).toBe(true);

    expect((await call(handle, "/api/sessions/nope/skills", { method: "PATCH", body: "{}" })).status).toBe(404);
    expect(
      (await call(handle, `/api/sessions/${created.session.id}/skills`, { method: "PATCH", body: JSON.stringify({ pin: ["nope"] }) })).status,
    ).toBe(400);
    expect((await fetch(`${handle.baseUrl}/api/skills/base`)).status).toBe(401);
  });

  test("an order sent from the interface is briefed with the skills a model chose", async () => {
    const skillBaseDir = writeBase();
    const db = new ThinnyDatabase(":memory:");
    const adapter = new HeldAdapter("claude");
    // The tool of the plugin is on the PATH: its twin of redis-patterns is a candidate too.
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: adapter },
      skillBase: new SkillBase(skillBaseDir, () => writeTool()),
    });
    await orchestrator.init();
    handle = await createDaemonServer({ port: 0, writeDaemonJson: false, orchestrator });
    // The model keeps one of the two twins that the words of the order cannot tell apart.
    orchestrator.skillChooser = async () => ["redis-patterns"];

    const created = await orchestrator.createSession({ cwd: "/tmp/skill-demo", agentType: "claude" });
    const sent = await call(handle, `/api/sessions/${created.session.id}/messages`, {
      method: "POST",
      body: JSON.stringify({ prompt: "Ajoute un cache Redis" }),
    });
    expect(sent.status).toBe(202);
    expect(adapter.prompts[0]!.startsWith("[ThinnyTT skills]")).toBe(true);
    expect(adapter.prompts[0]).toContain("1. redis-patterns: ");
    expect(adapter.prompts[0]).not.toContain("plug/redis-patterns");
    adapter.finish("Done");
    await Bun.sleep(30);

    // A model that could not choose: both go, as on the words of the order alone.
    orchestrator.skillChooser = async () => null;
    const again = await call(handle, `/api/sessions/${created.session.id}/messages`, {
      method: "POST",
      body: JSON.stringify({ prompt: "Ajoute un cache Redis" }),
    });
    expect(again.status).toBe(202);
    expect(adapter.prompts[1]).toMatch(/1\. plug\/redis-patterns: [\s\S]*2\. redis-patterns: /);
    adapter.finish("Done");
    await Bun.sleep(30);

    // The interface still sets a skill aside, and an unknown session is refused as before.
    const skipped = await call(handle, `/api/sessions/${created.session.id}/messages`, {
      method: "POST",
      body: JSON.stringify({ prompt: "Ajoute un cache Redis", skipSkills: ["redis-patterns", "plug/redis-patterns"] }),
    });
    expect(skipped.status).toBe(202);
    expect(adapter.prompts[2]).toBe("Ajoute un cache Redis");
    adapter.finish("Done");
    await Bun.sleep(30);
    const unknown = await call(handle, "/api/sessions/nope/messages", { method: "POST", body: JSON.stringify({ prompt: "Bonjour" }) });
    expect(unknown.status).toBe(404);
  });
});

describe("the brief of the skills with the notes of a project", () => {
  test("briefs the note of the owner under the SKILL.md line of its skill, and nothing under the others", () => {
    const skills = [
      { name: "redis-caching", description: "Caching patterns with Redis", source: "alpha", dir: "/base/alpha/redis-caching", file: "/base/alpha/redis-caching/SKILL.md", hasScripts: false },
      { name: "react-testing", description: "Testing React components", source: "beta", dir: "/base/beta/react-testing", file: "/base/beta/react-testing/SKILL.md", hasScripts: false },
    ];
    const missing = new Map<string, readonly string[]>([["redis-caching", ["redis-cli"]]]);
    const brief = buildSkillsBrief(skills, "Add a cache.", missing, { "redis-caching": "Use it for the sessions." });
    const lines = brief.split("\n");
    const at = lines.findIndex((line) => line.includes("SKILL.md: /base/alpha/redis-caching/SKILL.md"));
    expect(lines.slice(at, at + 3)).toEqual([
      "   SKILL.md: /base/alpha/redis-caching/SKILL.md",
      "   For this project: Use it for the sessions.",
      "   Tools not found on this machine: redis-cli",
    ]);
    expect(brief.match(/For this project:/g)?.length).toBe(1);
    expect(buildSkillsBrief(skills, "Add a cache.", missing)).not.toContain("For this project:");
  });
});
