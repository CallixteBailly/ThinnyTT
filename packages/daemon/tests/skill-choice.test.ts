import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ASSISTANT_KEY_VAR, DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { AssistantSupervisor } from "../src/assistant";
import { ThinnyOrchestrator } from "../src/orchestrator";
import {
  SKILL_CHOICE_PROMPT,
  chosenSkills,
  parseSkillChoice,
  skillChoiceRequest,
} from "../src/skill-choice";
import { SKILL_NOTE_PREFIX, SkillBase, type SkillCandidate } from "../src/skill-base";
import { withoutSpecialist } from "./support/brief";

const candidate = (name: string, named = false): SkillCandidate => ({
  name,
  description: `About ${name}`,
  source: "ecc",
  dir: `/base/${name}`,
  file: `/base/${name}/SKILL.md`,
  hasScripts: false,
  named,
});

// What the words of an order preselected, best first; the last one is named in the order in full.
const CANDIDATES = [
  candidate("security-review"),
  candidate("tdd-workflow"),
  candidate("redis-patterns"),
  candidate("kb-search", true),
];

describe("the choice of the skills of an order, read from what the model answered", () => {
  test("reads the names it chose, in its order, among the candidates only", () => {
    expect(parseSkillChoice('["redis-patterns", "tdd-workflow"]', CANDIDATES)).toEqual([
      "redis-patterns",
      "tdd-workflow",
    ]);
    // In prose or a fence, capitals aside, with doubles and strangers left out.
    expect(parseSkillChoice('Voici :\n```json\n["Redis-Patterns", "redis-patterns", "nope"]\n```', CANDIDATES)).toEqual([
      "redis-patterns",
    ]);
    expect(parseSkillChoice('["nope", "still-nope"]', CANDIDATES)).toEqual([]);
    expect(parseSkillChoice("[]", CANDIDATES)).toEqual([]);
    expect(parseSkillChoice("", CANDIDATES)).toEqual([]);
    // A bare list, as small models answer.
    expect(parseSkillChoice("1. security-review\n2. tdd-workflow", CANDIDATES)).toEqual([
      "security-review",
      "tdd-workflow",
    ]);
  });

  test("a choice keeps first the candidates the order names in full, three at most", () => {
    expect(chosenSkills(CANDIDATES, ["redis-patterns"])).toEqual(["kb-search", "redis-patterns"]);
    // The one named in full takes the room of the third chosen.
    expect(chosenSkills(CANDIDATES, ["security-review", "tdd-workflow", "redis-patterns"])).toEqual([
      "kb-search",
      "security-review",
      "tdd-workflow",
    ]);
  });

  test("without a choice, the order of the preselection stands", () => {
    const lexical = ["security-review", "tdd-workflow", "redis-patterns"];
    expect(chosenSkills(CANDIDATES, null)).toEqual(lexical);
    expect(chosenSkills(CANDIDATES, [])).toEqual(lexical);
    expect(chosenSkills([], ["security-review"])).toEqual([]);
  });

  test("the request gives the order and its candidates, and asks for a JSON array of names", () => {
    const request = skillChoiceRequest("Fais une revue de sécurité", CANDIDATES);
    expect(request).toContain("Order: Fais une revue de sécurité");
    expect(request).toContain("1. security-review: About security-review");
    expect(request).toContain("4. kb-search: About kb-search");
    expect(SKILL_CHOICE_PROMPT).toContain("JSON array");
    expect(SKILL_CHOICE_PROMPT).toContain("[]");
    expect(SKILL_CHOICE_PROMPT).not.toContain("\u2014");
  });
});

/** Adapter whose turn stays open until the test ends it. */
class HeldAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES };
  public readonly prompts: string[] = [];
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

  public finish(outputText: string): void {
    this.settle?.({ ok: true, nativeSessionId: null, outputText, summary: outputText });
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    this.prompts.push(opts.prompt);
    let resolveResult: ((result: TurnResult) => void) | null = null;
    const resultPromise = new Promise<TurnResult>((resolve) => {
      resolveResult = resolve;
    });
    this.settle = (result) => {
      if (!resolveResult) return;
      resolveResult(result);
      resolveResult = null;
      this.settle = null;
    };
    return {
      handle: {
        cancel: async () =>
          this.settle?.({ ok: false, cancelled: true, nativeSessionId: opts.nativeSessionId, outputText: "", summary: "Cancelled" }),
      },
      resultPromise,
    };
  }
}

let orchestrator: ThinnyOrchestrator | null = null;
let baseDir = "";

afterEach(async () => {
  if (orchestrator) {
    await orchestrator.shutdown();
    orchestrator = null;
  }
  if (baseDir) {
    rmSync(baseDir, { recursive: true, force: true });
    baseDir = "";
  }
});

/** Two sources: four skills of ECC, and a plugin holding a skill named like one of them. All ready. */
function writeBase(): string {
  baseDir = mkdtempSync(join(tmpdir(), "thinny-skill-choice-"));
  const write = (source: string, skills: Record<string, string>) => {
    const base = join(baseDir, source);
    for (const [name, description] of Object.entries(skills)) {
      mkdirSync(join(base, name), { recursive: true });
      writeFileSync(join(base, name, "SKILL.md"), `---\nname: ${name}\ndescription: "${description}"\n---\n\n# ${name}\n`);
    }
    writeFileSync(
      join(base, "SOURCE.json"),
      JSON.stringify({ id: source, name: source, repository: `https://example.invalid/${source}`, license: "MIT", version: "1.0.0", requirement: null }),
    );
  };
  write("ecc", {
    "tdd-workflow":
      "Test-driven development workflow: write a failing test first, implement the smallest change to green, then refactor. Use when writing a new feature or fixing a bug.",
    "security-review":
      "Security review of a diff or a whole module: authentication, authorization, injection, secrets, dependencies.",
    "redis-patterns": "Redis data structure patterns, caching strategies, distributed locks, rate limiting, pub/sub, and connection pooling.",
    "kb-search": "Search and chat over a knowledge base of documents through the kb CLI: collections, search, chat, sessions.",
  });
  write("plug", {
    "redis-patterns": "Redis caching strategies for the plugin: locks, rate limiting, connection pooling.",
  });
  return baseDir;
}

async function start() {
  const db = new ThinnyDatabase(":memory:");
  const adapter = new HeldAdapter("claude");
  orchestrator = new ThinnyOrchestrator({
    db,
    autoDiscoverOnInit: false,
    adapters: { claude: adapter },
    skillBase: new SkillBase(writeBase()),
  });
  await orchestrator.init();
  return { db, adapter, orchestrator };
}

/** What the chooser was asked, and what it answers. */
function chooserOf(answer: string[] | null) {
  const asked: { order: string; candidates: string[] }[] = [];
  const choose = async (order: string, candidates: readonly SkillCandidate[]) => {
    asked.push({ order, candidates: candidates.map((skill) => skill.name) });
    return answer;
  };
  return { asked, choose };
}

// An order that two near-twin skills answer: the words of the order cannot tell them apart.
const ORDER = "Ajoute un cache Redis";
const TWINS = ["plug/redis-patterns", "redis-patterns"];
/** The last note of the session, the one of the order just sent. */
const note = (db: ThinnyDatabase, sessionId: string) =>
  db
    .listMessages(sessionId)
    .filter((message) => message.content.startsWith(SKILL_NOTE_PREFIX))
    .map((message) => message.content)
    .at(-1) ?? "";

describe("the orchestrator and a model that chooses the skills", () => {
  test("the base preselects up to twelve candidates, marking those the order names in full", async () => {
    const { orchestrator } = await start();
    expect(orchestrator.skillBase.candidates(ORDER).map((skill) => [skill.name, skill.named])).toEqual([
      ["plug/redis-patterns", false],
      ["redis-patterns", false],
    ]);
    expect(orchestrator.skillBase.candidates("applique la compétence kb-search aux specs").map((skill) => [skill.name, skill.named])).toEqual([
      ["kb-search", true],
    ]);
    expect(orchestrator.skillBase.candidates("Bonjour, quel est le statut ?")).toEqual([]);
  });

  test("the model chooses among what the words of the order preselected", async () => {
    const { db, adapter, orchestrator } = await start();
    const { asked, choose } = chooserOf(["redis-patterns"]);
    orchestrator.skillChooser = choose;
    const { session } = await orchestrator.createSession({ cwd: "/tmp/skill-demo", agentType: "claude", prompt: ORDER });

    // Asked once, with the order and its candidates as the base ranked them.
    expect(asked).toEqual([{ order: ORDER, candidates: TWINS }]);
    // The order goes to a specialist first: its block is set aside to read what the skills say.
    expect(withoutSpecialist(adapter.prompts[0]!).startsWith("[ThinnyTT skills]")).toBe(true);
    expect(adapter.prompts[0]).toContain("1. redis-patterns: ");
    expect(adapter.prompts[0]).not.toContain("plug/redis-patterns");
    expect(note(db, session.id)).toBe(`${SKILL_NOTE_PREFIX}redis-patterns`);
    adapter.finish("Done");
  });

  test("without a model, or when it did not choose, the order of the words of the order stands", async () => {
    const { db, adapter, orchestrator } = await start();
    const { session } = await orchestrator.createSession({ cwd: "/tmp/skill-demo", agentType: "claude", prompt: ORDER });
    expect(adapter.prompts[0]).toMatch(/1\. plug\/redis-patterns: [\s\S]*2\. redis-patterns: /);
    expect(note(db, session.id)).toBe(`${SKILL_NOTE_PREFIX}${TWINS.join(", ")}`);
    adapter.finish("Done");

    // A model that failed, or answered nothing that could be read.
    const { asked, choose } = chooserOf(null);
    orchestrator.skillChooser = choose;
    orchestrator.sendMessageToSession(session.id, ORDER, { skills: await orchestrator.skillsForOrder([], ORDER, true, []) });
    expect(asked).toHaveLength(1);
    expect(note(db, session.id)).toBe(`${SKILL_NOTE_PREFIX}${TWINS.join(", ")}`);
    adapter.finish("Done");
  });

  test("a skill the order names in full goes whatever the model chose, and one set aside stays out", async () => {
    const { db, adapter, orchestrator } = await start();
    const named = "applique la compétence kb-search, puis fais une revue de sécurité";
    // The model keeps the review only: the skill named in full goes first anyway.
    const { choose } = chooserOf(["security-review"]);
    orchestrator.skillChooser = choose;
    const { session } = await orchestrator.createSession({ cwd: "/tmp/skill-demo", agentType: "claude", prompt: named });
    expect(note(db, session.id)).toBe(`${SKILL_NOTE_PREFIX}kb-search, security-review`);
    adapter.finish("Done");

    // The interface sets the review aside: the skill named in full is all that goes.
    orchestrator.sendMessageToSession(session.id, named, {
      skipSkills: ["security-review"],
      skills: await orchestrator.skillsForOrder([], named, true, ["security-review"]),
    });
    expect(note(db, session.id)).toBe(`${SKILL_NOTE_PREFIX}kb-search`);
    adapter.finish("Done");
  });

  test("asks nothing when the setting is off, or when there is nothing to choose", async () => {
    const { db, adapter, orchestrator } = await start();
    const { asked, choose } = chooserOf(["redis-patterns"]);
    orchestrator.skillChooser = choose;
    db.updateSettings({ skillModelChoice: false });
    await orchestrator.createSession({ cwd: "/tmp/skill-demo", agentType: "claude", prompt: ORDER });
    expect(asked).toEqual([]);
    expect(note(db, db.listSessions()[0]!.id)).toBe(`${SKILL_NOTE_PREFIX}${TWINS.join(", ")}`);
    adapter.finish("Done");

    db.updateSettings({ skillModelChoice: true });
    // One candidate is not a choice.
    await orchestrator.createSession({ cwd: "/tmp/skill-demo", agentType: "claude", prompt: "Fais une revue de sécurité" });
    expect(asked).toEqual([]);
    adapter.finish("Done");
    // Neither is the automatic selection switched off.
    db.updateSettings({ skillAutoSelect: false });
    await orchestrator.createSession({ cwd: "/tmp/skill-demo", agentType: "claude", prompt: ORDER });
    expect(asked).toEqual([]);
    adapter.finish("Done");
  });
});

describe("the assistant choosing the skills with its model", () => {
  // An invented key: the requests of these tests stop at the stand-in below.
  const SAVED = "fake-saved-key-for-tests";
  const KEY_VARS = [
    "THINNY_LLM_API_KEY",
    "ZAI_API_KEY",
    "OPENROUTER_API_KEY",
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "THINNY_LLM_BASE_URL",
    ASSISTANT_KEY_VAR,
  ] as const;

  async function withoutKeyVariables<T>(run: () => Promise<T>): Promise<T> {
    const backup = KEY_VARS.map((name) => [name, process.env[name]] as const);
    for (const name of KEY_VARS) delete process.env[name];
    try {
      return await run();
    } finally {
      for (const [name, value] of backup) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  }

  type Request = { model: string; max_tokens: number; messages: Array<{ role: string; content: unknown }> };

  function modelServer(
    answer: (request: Request, call: number) => string | null,
    status: number | ((call: number) => number) = 200,
  ): { requests: Request[]; restore: () => void } {
    const real = globalThis.fetch;
    const requests: Request[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Request;
      requests.push(body);
      const call = requests.length - 1;
      const content = answer(body, call);
      const code = typeof status === "function" ? status(call) : status;
      return content === null
        ? new Response("refused", { status: code })
        : new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
            status: code,
            headers: { "content-type": "application/json" },
          });
    }) as typeof fetch;
    return { requests, restore: () => void (globalThis.fetch = real) };
  }

  test("asks its model which candidates answer the order, and gives the names it chose", async () => {
    await withoutKeyVariables(async () => {
      process.env[ASSISTANT_KEY_VAR] = SAVED;
      const model = modelServer(() => 'Voici :\n```json\n["redis-patterns"]\n```');
      try {
        const { orchestrator, db } = await start();
        db.updateSettings({ assistantProvider: "auto", language: "fr", assistantModel: "glm-5.3-flash" });
        const assistant = new AssistantSupervisor(orchestrator, { skillChoiceTimeoutMs: 5000 });
        orchestrator.skillChooser = (order, candidates) => assistant.chooseSkills(order, candidates);
        await orchestrator.createSession({ cwd: "/tmp/skill-demo", agentType: "claude", prompt: ORDER });

        // One request, apart from any turn: the rule in the system message, the order and its candidates.
        expect(model.requests).toHaveLength(1);
        const request = model.requests[0]!;
        expect(request.messages.map((message) => message.role)).toEqual(["system", "user"]);
        expect(request.messages[0]!.content).toBe(SKILL_CHOICE_PROMPT);
        expect(String(request.messages[1]!.content)).toContain(`Order: ${ORDER}`);
        expect(String(request.messages[1]!.content)).toContain("1. plug/redis-patterns: Redis caching strategies for the plugin");
        expect(String(request.messages[1]!.content)).toContain("2. redis-patterns: Redis data structure patterns");
        expect(request.max_tokens).toBeLessThanOrEqual(600);
        expect(note(db, db.listSessions()[0]!.id)).toBe(`${SKILL_NOTE_PREFIX}redis-patterns`);
      } finally {
        model.restore();
      }
    });
  });

  test("asks Z.ai without its reasoning: a short structured answer must not be cut by it", async () => {
    await withoutKeyVariables(async () => {
      process.env[ASSISTANT_KEY_VAR] = SAVED;
      const model = modelServer(() => '["redis-patterns"]');
      try {
        const { orchestrator, db } = await start();
        db.updateSettings({
          assistantProvider: "openai-compatible",
          assistantBaseUrl: "https://api.z.ai/api/coding/paas/v4",
          language: "fr",
          assistantModel: "glm-5.3-flash",
        });
        const assistant = new AssistantSupervisor(orchestrator, { skillChoiceTimeoutMs: 5000 });
        orchestrator.skillChooser = (order, candidates) => assistant.chooseSkills(order, candidates);
        await orchestrator.createSession({ cwd: "/tmp/skill-demo", agentType: "claude", prompt: ORDER });

        expect(model.requests).toHaveLength(1);
        expect((model.requests[0] as { thinking?: unknown }).thinking).toEqual({ type: "disabled" });
      } finally {
        model.restore();
      }
    });
  });

  test("chooses nothing when the model fails, stays silent too long, or is not configured", async () => {
    await withoutKeyVariables(async () => {
      const candidates = [CANDIDATES[2]!, candidate("plug/redis-patterns")];
      // No key: no request at all.
      const silent = modelServer(() => '["redis-patterns"]');
      try {
        const { orchestrator } = await start();
        const keyless = new AssistantSupervisor(orchestrator, { skillChoiceTimeoutMs: 5000 });
        expect(await keyless.chooseSkills(ORDER, candidates)).toBeNull();
        expect(silent.requests).toHaveLength(0);
      } finally {
        silent.restore();
      }

      process.env[ASSISTANT_KEY_VAR] = SAVED;
      const failing = modelServer(() => '["redis-patterns"]', 500);
      try {
        const { orchestrator } = await start();
        const assistant = new AssistantSupervisor(orchestrator, { skillChoiceTimeoutMs: 5000 });
        expect(await assistant.chooseSkills(ORDER, candidates)).toBeNull();
      } finally {
        failing.restore();
      }

      // A model that never answers: the order does not wait for it.
      const real = globalThis.fetch;
      let calls = 0;
      globalThis.fetch = (async () => {
        calls += 1;
        return new Promise<Response>(() => undefined);
      }) as unknown as typeof fetch;
      try {
        const { orchestrator } = await start();
        const impatient = new AssistantSupervisor(orchestrator, { skillChoiceTimeoutMs: 40 });
        const before = Date.now();
        expect(await impatient.chooseSkills(ORDER, candidates)).toBeNull();
        expect(Date.now() - before).toBeLessThan(2000);
        expect(calls).toBe(1);
      } finally {
        globalThis.fetch = real;
      }
    });
  });
});
