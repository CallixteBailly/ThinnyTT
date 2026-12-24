import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { SkillBase } from "../src/skill-base";

/** An agent that ends each turn at once and keeps what it was asked. */
class EchoAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES };
  public readonly prompts: string[] = [];

  constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect(): Promise<AgentAvailability> {
    return { agentType: this.agentType, installed: true, binaryPath: "/mock/agent", acpAvailable: false, version: "1.0.0" };
  }

  public async discoverSessions() {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    this.prompts.push(opts.prompt);
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({ ok: true, nativeSessionId: null, outputText: "Done.", summary: "Done." }),
    };
  }
}

let orchestrator: ThinnyOrchestrator | null = null;
let echo: EchoAdapter | null = null;
const dirs: string[] = [];

afterEach(async () => {
  if (orchestrator) {
    await orchestrator.shutdown();
    orchestrator = null;
    echo = null;
  }
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/** A base of two sources that an order about a cache answers from both. */
function twoSourceBase(): string {
  const dir = mkdtempSync(join(tmpdir(), "thinny-project-orders-"));
  dirs.push(dir);
  const write = (source: string, name: string, description: string) => {
    mkdirSync(join(dir, source, name), { recursive: true });
    writeFileSync(join(dir, source, name, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`);
  };
  for (const source of ["alpha", "beta"]) {
    mkdirSync(join(dir, source), { recursive: true });
    writeFileSync(join(dir, source, "SOURCE.json"), JSON.stringify({ id: source, name: source }));
  }
  write("alpha", "redis-caching", "Caching patterns with Redis for session storage and queues");
  write("alpha", "email-drafting", "Drafting, writing and replying to email and newsletters");
  write("beta", "redis-cluster", "Running a Redis Cluster with sentinel failover for session storage");
  write("beta", "react-testing", "Testing React components with a testing library and mocks");
  return dir;
}

/** A base of two skills, one by source, built as project-routes.test.ts builds one. */
function twoSkillBase(): string {
  const dir = mkdtempSync(join(tmpdir(), "thinny-project-orders-"));
  dirs.push(dir);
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

async function start(): Promise<{ db: ThinnyDatabase; alpha: string }> {
  const db = new ThinnyDatabase(":memory:");
  // The orders here are about the project alone: no specialist comes between.
  db.updateSettings({ specialistAgents: false });
  const alpha = db.upsertProject({ name: "alpha", path: "/tmp/projects/alpha", defaultAgent: "claude", gitBranch: null }).id;
  echo = new EchoAdapter("claude");
  orchestrator = new ThinnyOrchestrator({
    db,
    autoDiscoverOnInit: false,
    adapters: {
      claude: echo,
      zcode: new EchoAdapter("zcode"),
      hermes: new EchoAdapter("hermes"),
      acp: new EchoAdapter("acp"),
    },
    skillBase: new SkillBase(twoSourceBase(), () => "/usr/bin:/bin"),
  });
  await orchestrator.init();
  return { db, alpha };
}

/** An order that two skills answer with their words, and that names none of them. */
const ORDER = "configure sentinel failover for the session storage cache";

/** Sends the order in a new session, waits for its turn and its reading, and answers what the agent got. */
const send = async (projectId?: string): Promise<{ prompt: string; sessionId: string }> => {
  const before = echo!.prompts.length;
  const turn = await orchestrator!.createSession({ projectId, agentType: "claude", prompt: ORDER });
  await turn.turnPromise;
  await orchestrator!.projectMemory.idle();
  return { prompt: echo!.prompts.slice(before).at(-1)!, sessionId: turn.session.id };
};

describe("an order sent in a session of a project", () => {
  test("gets the whole base and no note when the project chose nothing", async () => {
    const { alpha } = await start();
    const { prompt } = await send(alpha);
    expect(prompt).toContain("redis-caching:");
    expect(prompt).toContain("redis-cluster:");
    expect(prompt).not.toContain("[ThinnyTT project memory]");
  });

  test("gets the skills of the scope of its project only, and its single skills whatever the order", async () => {
    const { db, alpha } = await start();
    db.setProjectSkills(alpha, { sources: ["alpha"], skills: ["react-testing"] });
    const { prompt } = await send(alpha);
    expect(prompt).toContain("redis-caching:");
    expect(prompt).toContain("react-testing:");
    expect(prompt).not.toContain("redis-cluster:");
  });

  test("gets what is kept about its project before the order, and the transcript says so", async () => {
    const { db, alpha } = await start();
    db.addAssistantFactItem({ text: "The project tests with Bun.", projectId: alpha });
    db.addAssistantFactItem({ text: "The user lives in Rennes." });
    const { prompt, sessionId } = await send(alpha);
    expect(prompt.startsWith("[ThinnyTT project memory]\n")).toBe(true);
    expect(prompt).toContain("- The project tests with Bun.");
    expect(prompt).not.toContain("Rennes");
    expect(prompt.endsWith(`\n\n${ORDER}`)).toBe(true);
    const notes = db
      .listMessages(sessionId)
      .filter((message) => message.role === "system")
      .map((message) => message.content);
    expect(notes).toContain("Project memory: 1 notes");
  });

  test("is read for its project once the turn ended", async () => {
    const { db, alpha } = await start();
    const asked: string[] = [];
    orchestrator!.projectMemory.ask = async (_system, user) => {
      asked.push(user);
      return JSON.stringify({ add: ["The owner wants short reports."], seen: [], forget: [] });
    };
    await send(alpha);
    expect(asked.length).toBe(1);
    expect(asked[0]).toContain(`Order: ${ORDER}`);
    expect(asked[0]).toContain("the turn ended well");
    expect(db.listAssistantFacts(20, { projectId: alpha }).map((fact) => fact.text).sort()).toEqual([
      "The owner wants short reports.",
    ]);
    expect(db.listAssistantFacts()).toEqual([]);
  });

  test("of no project gets neither the scope of one, nor its notes, nor a reading", async () => {
    const { db } = await start();
    const asked: string[] = [];
    orchestrator!.projectMemory.ask = async (_system, user) => {
      asked.push(user);
      return JSON.stringify({ add: [], seen: [], forget: [] });
    };
    const { prompt } = await send();
    expect(prompt).toContain("redis-cluster:");
    expect(prompt).not.toContain("[ThinnyTT project memory]");
    expect(asked).toEqual([]);
    expect(db.listProjects().length).toBe(1);
  });

  test("is shown, before it is sent, with the skills its project will get it", async () => {
    const { db, alpha } = await start();
    db.setProjectSkills(alpha, { sources: ["alpha"], skills: ["react-testing"] });
    // The single skill of the project first, then what the order calls for in the ticked source alone.
    expect(orchestrator!.matchSkills(ORDER, alpha).map((skill) => skill.name)).toEqual(["react-testing", "redis-caching"]);
    // With no project, a project that is not there, or a session of no project: the whole base.
    const whole = ["redis-caching", "redis-cluster"];
    expect(orchestrator!.matchSkills(ORDER).map((skill) => skill.name).sort()).toEqual(whole);
    expect(orchestrator!.matchSkills(ORDER, "no-such-project").map((skill) => skill.name).sort()).toEqual(whole);
    expect(orchestrator!.matchSkills(ORDER, null).map((skill) => skill.name).sort()).toEqual(whole);
  });
});

describe("a skill set aside for a project", () => {
  test("is not called on by the words of an order on the real path, nor in the preview, unless the order names it in full", async () => {
    const db = new ThinnyDatabase(":memory:");
    db.updateSettings({ specialistAgents: false });
    const alpha = db.upsertProject({ name: "alpha", path: "/tmp/projects/alpha", defaultAgent: "claude", gitBranch: null }).id;
    echo = new EchoAdapter("claude");
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: {
        claude: echo,
        zcode: new EchoAdapter("zcode"),
        hermes: new EchoAdapter("hermes"),
        acp: new EchoAdapter("acp"),
      },
      skillBase: new SkillBase(twoSkillBase(), () => "/usr/bin:/bin"),
    });
    await orchestrator.init();
    const { session } = await orchestrator.createSession({ projectId: alpha, agentType: "claude" });
    db.setProjectSkills(alpha, { sources: [], skills: [], excluded: ["redis-caching"] });
    // The orchestrator is driven directly, no server is built: the filter sits upstream of the
    // chooser in skillsForOrder, so a chooser never sees a skill set aside.
    expect((await orchestrator.orderSkills(session.id, "Redis session")).map((skill) => skill.name)).toEqual([]);
    expect((await orchestrator.orderSkills(session.id, "redis-caching Redis session")).map((skill) => skill.name)).toEqual(["redis-caching"]);
    // The preview of the interface answers the same names as the real path, for both orders.
    expect(orchestrator.matchSkills("Redis session", alpha).map((skill) => skill.name)).toEqual([]);
    expect(orchestrator.matchSkills("redis-caching Redis session", alpha).map((skill) => skill.name)).toEqual(["redis-caching"]);
  });
});
