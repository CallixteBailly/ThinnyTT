import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClaudeAdapter } from "../src/adapters/claude";
import { HermesAdapter } from "../src/adapters/hermes";
import { ZCodeAdapter } from "../src/adapters/zcode";
import type { AgentAdapter, TurnMessageEvent } from "../src/adapters/types";
import { isSecretPath } from "../src/thinny-agent/command-policy";
import { buildModelsCatalog } from "../src/models-catalog";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { listSkills } from "../src/skills";
import { ThinnyDatabase } from "../src/db";
import { QuietAdapter, startQuietServer } from "./support/quietServer";

// A value planted in a fixture to prove the readers never answer a key as a model id.
const DUMMY_KEY = ["test", "-", "key", "-", "not", "-", "a", "-", "secret"].join("");
/** The key of a route of the tests, built from pieces at run time: it is not a secret. */
const ROUTE_KEY = ["route", "-", "key", "-", "never", "-", "printed"].join("");

/** Writes a skill folder, and returns its path. */
function writeSkill(root: string, name: string, header: string): string {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), `${header}\n\n# ${name}\n\nBody of the skill.\n`, "utf8");
  return dir;
}

// Every fixture lives under a folder of mkdtempSync, so no test reads the real home.
describe("the models each tool keeps in its own settings come from its adapter", () => {
  test("ClaudeAdapter.localModels reads the model ids of .claude/settings.json of its home", () => {
    const home = mkdtempSync(join(tmpdir(), "thinny-claude-home-"));
    mkdirSync(join(home, ".claude"), { recursive: true });
    writeFileSync(
      join(home, ".claude", "settings.json"),
      JSON.stringify({ model: "m1", env: { ANTHROPIC_API_KEY: DUMMY_KEY, ANTHROPIC_DEFAULT_SONNET_MODEL: "m2" } }),
    );
    const models = new ClaudeAdapter({ home, getBinary: () => "claude" }).localModels();
    expect(models).toEqual(["m1", "m2"]);
    expect(models.some((model) => model.includes(DUMMY_KEY))).toBe(false);
  });

  test("ZCodeAdapter.localModels reads the model ids of .zcode/v2/config.json of its home", () => {
    const home = mkdtempSync(join(tmpdir(), "thinny-zcode-home-"));
    mkdirSync(join(home, ".zcode", "v2"), { recursive: true });
    writeFileSync(
      join(home, ".zcode", "v2", "config.json"),
      JSON.stringify({ defaultModel: "z1", providers: { a: { apiKey: DUMMY_KEY, models: [{ id: "z2" }] } } }),
    );
    const models = new ZCodeAdapter({ home, getNodeBinary: () => "node", getZCodeScript: () => "zcode" }).localModels();
    expect(models).toEqual(["z1", "z2"]);
    expect(models.some((model) => model.includes(DUMMY_KEY))).toBe(false);
  });

  test("HermesAdapter.localModels reads the default model of .hermes/config.yaml of its home", () => {
    const home = mkdtempSync(join(tmpdir(), "thinny-hermes-home-"));
    mkdirSync(join(home, ".hermes"), { recursive: true });
    writeFileSync(join(home, ".hermes", "config.yaml"), `model:\n  default: h1\napi_key: ${DUMMY_KEY}\n`);
    const models = new HermesAdapter({ home, getBinary: () => "hermes" }).localModels();
    expect(models).toEqual(["h1"]);
    expect(models.some((model) => model.includes(DUMMY_KEY))).toBe(false);
  });

  test("the catalogue asks the agents for their local models and keeps the built-in models for thinny", () => {
    const catalog = buildModelsCatalog({
      assistantKeySaved: false,
      builtinModels: ["b1"],
      agents: [{ agentType: "claude", localModels: () => ["c1"] }],
    });
    expect(catalog.agents.claude[0]).toBe("c1");
    expect(catalog.agents.thinny).toEqual(["b1"]);
    expect(catalog.providers.anthropic).toContain("c1");
    expect(catalog.providers.auto).toContain("c1");
  });

  test("models-catalog.ts names no private folder of a tool", () => {
    const text = readFileSync(join(import.meta.dir, "..", "src", "models-catalog.ts"), "utf8");
    // A quoted ".claude", ".zcode" or ".hermes" names the folder of a tool. A property access of
    // the shared presets keys (AGENT_MODEL_PRESETS.claude) is a key of AgentType, not a folder:
    // the check matches the quoted strings alone, as the guard of the plan does.
    expect(/["']\.(claude|zcode|hermes)["']/.test(text)).toBe(false);
  });
});

describe("the folders of skills of each tool come from its adapter", () => {
  test("ClaudeAdapter.skillRoots answers the .claude/skills folder of the project, then of the home", () => {
    const cwd = mkdtempSync(join(tmpdir(), "thinny-skills-claude-cwd-"));
    const home = mkdtempSync(join(tmpdir(), "thinny-skills-claude-home-"));
    expect(new ClaudeAdapter({ home, getBinary: () => "claude" }).skillRoots?.(cwd, home)).toEqual([
      { origin: "project", scope: "claude", dir: join(cwd, ".claude", "skills") },
      { origin: "user", scope: "claude", dir: join(home, ".claude", "skills") },
    ]);
  });

  test("ZCodeAdapter.skillRoots answers the .zcode/skills folder of the home", () => {
    const cwd = mkdtempSync(join(tmpdir(), "thinny-skills-zcode-cwd-"));
    const home = mkdtempSync(join(tmpdir(), "thinny-skills-zcode-home-"));
    expect(
      new ZCodeAdapter({ home, getNodeBinary: () => "node", getZCodeScript: () => "zcode" }).skillRoots?.(cwd, home),
    ).toEqual([{ origin: "user", scope: "zcode", dir: join(home, ".zcode", "skills") }]);
  });

  test("HermesAdapter declares no skillRoots: Hermes reads no folder of skills of its own", () => {
    const home = mkdtempSync(join(tmpdir(), "thinny-skills-hermes-home-"));
    // Read through the interface the orchestrator holds: the method is optional on it.
    const adapter: AgentAdapter = new HermesAdapter({ home, getBinary: () => "hermes" });
    expect(adapter.skillRoots).toBeUndefined();
  });

  test("listSkills reads the shared .agents/skills alone until the roots of a tool are given", () => {
    const cwd = mkdtempSync(join(tmpdir(), "thinny-skills-shared-cwd-"));
    const home = mkdtempSync(join(tmpdir(), "thinny-skills-shared-home-"));
    writeSkill(join(cwd, ".agents", "skills"), "shared-agents", "---\nname: shared-agents\ndescription: Read by every tool.\n---");
    const claudeSkill = writeSkill(join(cwd, ".claude", "skills"), "claude-only", "---\nname: claude-only\ndescription: Lives in the folder of Claude Code.\n---");

    // Without the third argument, the folder of a tool is not read.
    expect(listSkills(cwd, home).map((skill) => skill.name)).toEqual(["shared-agents"]);

    // With the roots of Claude Code, its folder is read too, and kept sorted by name.
    const claudeRoots = new ClaudeAdapter({ home, getBinary: () => "claude" }).skillRoots!(cwd, home);
    const found = listSkills(cwd, home, claudeRoots);
    expect(found.map((skill) => skill.name)).toEqual(["claude-only", "shared-agents"]);
    expect(found.find((skill) => skill.name === "claude-only")?.path).toBe(claudeSkill);
    expect(found.find((skill) => skill.name === "claude-only")?.origin).toBe("project");
  });

  test("a skill of the project hides the one of the user with the same name, whatever folders hold them", () => {
    const cwd = mkdtempSync(join(tmpdir(), "thinny-skills-precedence-cwd-"));
    const home = mkdtempSync(join(tmpdir(), "thinny-skills-precedence-home-"));
    const localDeploy = writeSkill(join(cwd, ".claude", "skills"), "deploy", "---\nname: deploy\ndescription: From the project.\n---");
    writeSkill(join(home, ".claude", "skills"), "deploy", "---\nname: deploy\ndescription: From the home.\n---");
    writeSkill(join(cwd, ".agents", "skills"), "release", "---\nname: release\ndescription: From the project.\n---");
    writeSkill(join(home, ".agents", "skills"), "release", "---\nname: release\ndescription: From the home.\n---");
    // The two cross pairings: a folder of a tool on one side against the shared folder on the
    // other. Every root of the project precedes every root of the home, whatever its folder.
    const localCross = writeSkill(join(cwd, ".claude", "skills"), "cross-agents", "---\nname: cross-agents\ndescription: From the project folder of Claude Code.\n---");
    writeSkill(join(home, ".agents", "skills"), "cross-agents", "---\nname: cross-agents\ndescription: From the shared folder of the home.\n---");
    writeSkill(join(cwd, ".agents", "skills"), "cross-claude", "---\nname: cross-claude\ndescription: From the shared folder of the project.\n---");
    const homeCross = writeSkill(join(home, ".claude", "skills"), "cross-claude", "---\nname: cross-claude\ndescription: From the folder of Claude Code of the home.\n---");

    const found = listSkills(cwd, home, new ClaudeAdapter().skillRoots!(cwd, home));
    expect(found.map((skill) => skill.name)).toEqual(["cross-agents", "cross-claude", "deploy", "release"]);
    expect(found.find((skill) => skill.name === "deploy")?.path).toBe(localDeploy);
    expect(found.find((skill) => skill.name === "deploy")?.description).toBe("From the project.");
    expect(found.find((skill) => skill.name === "release")?.description).toBe("From the project.");
    // The pairing the plan pins, whichever folders hold the two skills of a name.
    expect(found.find((skill) => skill.name === "cross-agents")?.path).toBe(localCross);
    expect(found.find((skill) => skill.name === "cross-agents")?.description).toBe("From the project folder of Claude Code.");
    expect(found.find((skill) => skill.name === "cross-claude")?.path).not.toBe(homeCross);
    expect(found.find((skill) => skill.name === "cross-claude")?.description).toBe("From the shared folder of the project.");
    expect(found.every((skill) => skill.origin === "project")).toBe(true);
  });

  test("skills.ts names no private folder of a tool", () => {
    const text = readFileSync(join(import.meta.dir, "..", "src", "skills.ts"), "utf8");
    expect(/["']\.(claude|zcode|hermes)["']/.test(text)).toBe(false);
  });

  test("through the orchestrator, the skills of the folder of a tool are found only when its adapter answers the roots", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "thinny-skills-orchestrator-"));
    writeSkill(join(cwd, ".agents", "skills"), "brief-agents", "---\nname: brief-agents\ndescription: A skill every tool reads.\n---");
    writeSkill(join(cwd, ".claude", "skills"), "brief-claude", "---\nname: brief-claude\ndescription: A skill of Claude Code.\n---");

    // The quiet server: each quiet agent answers the roots its real adapter answers.
    const server = await startQuietServer();
    try {
      const record = server.db.upsertProject({ name: "with-roots", path: cwd, defaultAgent: "claude", gitBranch: null });
      const inspection = await server.orchestrator.inspectProject(record.id);
      expect(inspection?.skills.local.map((skill) => skill.name)).toEqual(["brief-agents", "brief-claude"]);
    } finally {
      await server.stop();
    }

    // The same project under an orchestrator whose adapters answer no roots: the shared folder alone.
    const bare = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: false,
      buildStamp: null,
      adapters: {
        thinny: new QuietAdapter("thinny"),
        claude: new QuietAdapter("claude"),
        zcode: new QuietAdapter("zcode"),
        hermes: new QuietAdapter("hermes"),
        acp: new QuietAdapter("acp"),
        codex: new QuietAdapter("codex"),
      },
    });
    try {
      await bare.init();
      const bareRecord = bare.db.upsertProject({ name: "without-roots", path: cwd, defaultAgent: "claude", gitBranch: null });
      const inspection = await bare.inspectProject(bareRecord.id);
      expect(inspection?.skills.local.map((skill) => skill.name)).toEqual(["brief-agents"]);
    } finally {
      await bare.shutdown();
    }
  });
});

describe("a side that is not given names nothing", () => {
  /** A real orchestrator over the real adapters of the tools, as the review probes build one. */
  async function rootsOrchestrator(): Promise<ThinnyOrchestrator> {
    const bare = new ThinnyOrchestrator({
      db: new ThinnyDatabase(":memory:"),
      autoDiscoverOnInit: false,
      buildStamp: null,
      adapters: {
        thinny: new QuietAdapter("thinny"),
        claude: new ClaudeAdapter(),
        zcode: new ZCodeAdapter(),
        hermes: new QuietAdapter("hermes"),
        acp: new QuietAdapter("acp"),
        codex: new QuietAdapter("codex"),
      },
    });
    await bare.init();
    return bare;
  }

  test("a null or empty folder answers no root of the project, and every dir stays absolute", async () => {
    const home = mkdtempSync(join(tmpdir(), "thinny-roots-null-cwd-home-"));
    const bare = await rootsOrchestrator();
    try {
      for (const cwd of [null, ""]) {
        const roots = bare.agentSkillRoots(cwd, home);
        expect(roots.length).toBeGreaterThan(0);
        expect(roots.every((root) => root.origin === "user")).toBe(true);
        expect(roots.every((root) => root.dir.startsWith("/"))).toBe(true);
      }
    } finally {
      await bare.shutdown();
    }
  });

  test("a null or empty home answers no root of the user, and both sides missing answer nothing", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "thinny-roots-null-home-cwd-"));
    const bare = await rootsOrchestrator();
    try {
      for (const home of [null, ""]) {
        const roots = bare.agentSkillRoots(cwd, home);
        expect(roots.length).toBeGreaterThan(0);
        expect(roots.every((root) => root.origin === "project")).toBe(true);
        expect(roots.every((root) => root.dir.startsWith("/"))).toBe(true);
      }
      expect(bare.agentSkillRoots(null, null)).toEqual([]);
      expect(bare.agentSkillRoots("", "")).toEqual([]);
      expect(bare.agentSkillRoots("", null)).toEqual([]);
      expect(bare.agentSkillRoots(null, "")).toEqual([]);
    } finally {
      await bare.shutdown();
    }
  });

  test("a decoy under the working directory of the process is never reached through a missing side", async () => {
    const base = mkdtempSync(join(tmpdir(), "thinny-roots-decoy-"));
    const decoy = join(base, "decoy");
    const elsewhere = join(base, "elsewhere");
    mkdirSync(join(decoy, ".claude", "skills", "decoy-claude"), { recursive: true });
    writeFileSync(join(decoy, ".claude", "skills", "decoy-claude", "SKILL.md"), "---\nname: decoy-claude\ndescription: A decoy reached through a missing side.\n---\n");
    mkdirSync(join(decoy, ".agents", "skills", "decoy-agents"), { recursive: true });
    writeFileSync(join(decoy, ".agents", "skills", "decoy-agents", "SKILL.md"), "---\nname: decoy-agents\ndescription: A decoy of the shared folder.\n---\n");
    mkdirSync(elsewhere, { recursive: true });

    const bare = await rootsOrchestrator();
    const previous = process.cwd();
    process.chdir(decoy);
    try {
      // Both sides missing: no root at all, nothing that could resolve against the working directory.
      expect(bare.agentSkillRoots(null, null)).toEqual([]);
      // One side missing: only absolute roots of the other side, and a reader that consumes
      // them with another real folder reaches no decoy.
      const withHome = bare.agentSkillRoots(null, mkdtempSync(join(tmpdir(), "thinny-roots-decoy-home-")));
      expect(withHome.every((root) => root.dir.startsWith("/"))).toBe(true);
      const found = listSkills(elsewhere, elsewhere, withHome).map((skill) => skill.name);
      expect(found).not.toContain("decoy-claude");
      expect(found).not.toContain("decoy-agents");
    } finally {
      process.chdir(previous);
      await bare.shutdown();
    }
  });
});

describe("the files of credentials of each tool come from its adapter", () => {
  test("ClaudeAdapter.credentialFiles answers .claude.json, .claude/.credentials.json and .claude/settings.json of the home", () => {
    const home = mkdtempSync(join(tmpdir(), "thinny-creds-claude-home-"));
    expect(new ClaudeAdapter({ home, getBinary: () => "claude" }).credentialFiles?.(home)).toEqual([
      join(home, ".claude.json"),
      join(home, ".claude", ".credentials.json"),
      join(home, ".claude", "settings.json"),
    ]);
  });

  test("ZCodeAdapter.credentialFiles answers .zcode/v2/config.json of the home", () => {
    const home = mkdtempSync(join(tmpdir(), "thinny-creds-zcode-home-"));
    expect(
      new ZCodeAdapter({ home, getNodeBinary: () => "node", getZCodeScript: () => "zcode" }).credentialFiles?.(home),
    ).toEqual([join(home, ".zcode", "v2", "config.json")]);
  });

  test("HermesAdapter.credentialFiles answers .hermes/config.yaml and .hermes/.env of the home", () => {
    const home = mkdtempSync(join(tmpdir(), "thinny-creds-hermes-home-"));
    expect(new HermesAdapter({ home, getBinary: () => "hermes" }).credentialFiles?.(home)).toEqual([
      join(home, ".hermes", "config.yaml"),
      join(home, ".hermes", ".env"),
    ]);
  });

  test("isSecretPath says the config of ZCode is not a secret until the list of its adapter is given", () => {
    const home = mkdtempSync(join(tmpdir(), "thinny-creds-zcode-home-"));
    const config = join(home, ".zcode", "v2", "config.json");
    expect(isSecretPath(config, home).secret).toBe(false);
    const files = new ZCodeAdapter({ home, getNodeBinary: () => "node", getZCodeScript: () => "zcode" }).credentialFiles!(home);
    expect(isSecretPath(config, home, files).secret).toBe(true);
  });

  test("isSecretPath keeps the generic secrets with an empty list", () => {
    const home = mkdtempSync(join(tmpdir(), "thinny-creds-generic-home-"));
    expect(isSecretPath(join(home, ".ssh", "id_ed25519"), home).secret).toBe(true);
  });

  test("command-policy.ts names no private folder of a tool", () => {
    const text = readFileSync(join(import.meta.dir, "..", "src", "thinny-agent", "command-policy.ts"), "utf8");
    expect(/["']\.(claude|zcode|hermes|codex)["']/.test(text)).toBe(false);
  });
});

describe("no file outside adapters/ names the private folder of a tool", () => {
  test("the guard of the plan", () => {
    // The two exceptions the plan names: the inventory lists the folders of every tool (its
    // function), and the report of a project keeps the list of folders it ignores. Both carry
    // a comment saying so in their source.
    const allowed = new Set(["harness-inventory.ts", "project-report.ts"]);
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== "adapters") walk(path);
          continue;
        }
        if (!path.endsWith(".ts") || allowed.has(entry.name)) continue;
        if (/["']\.(claude|zcode|hermes|codex)["']/.test(readFileSync(path, "utf8"))) offenders.push(path);
      }
    };
    walk(join(import.meta.dir, "..", "src"));
    expect(offenders).toEqual([]);
  });
});

describe("the orchestrator wires the files of credentials into the built-in agent", () => {
  /** One OpenAI-compatible answer of the fake provider, in SSE. */
  function sse(delta: Record<string, unknown>): string {
    return `data: ${JSON.stringify({ id: "chatcmpl-test", object: "chat.completion.chunk", model: "test-model", choices: [{ index: 0, finish_reason: null, delta }] })}\n\n`;
  }

  /**
   * A provider of the tests: it answers each request with the next scripted turn, streamed the
   * way the client of OpenAI reads. Never a real host: the loopback alone.
   */
  class FakeProvider {
    public readonly url: string;
    public readonly requests: unknown[] = [];
    private readonly server: ReturnType<typeof Bun.serve>;

    public constructor(private readonly replies: Array<{ content?: string; toolName?: string; args?: Record<string, unknown> }>) {
      this.server = Bun.serve({
        port: 0,
        fetch: async (request) => {
          this.requests.push(await request.json());
          const reply = this.replies[Math.min(this.requests.length - 1, this.replies.length - 1)]!;
          const delta = reply.toolName
            ? {
                tool_calls: [
                  {
                    index: 0,
                    id: `call-${this.requests.length}`,
                    type: "function",
                    function: { name: reply.toolName, arguments: JSON.stringify(reply.args ?? {}) },
                  },
                ],
              }
            : { content: reply.content ?? "" };
          return new Response(`${sse(delta)}data: [DONE]\n\n`, {
            headers: { "content-type": "text/event-stream" },
          });
        },
      });
      this.url = `http://127.0.0.1:${this.server.port}/v1`;
    }

    public stop(): void {
      this.server.stop(true);
    }
  }

  test("credentialFilesOfAgents flattens the lists of the adapters", async () => {
    const fakeHome = realpathSync(mkdtempSync(join(tmpdir(), "thinny-creds-flat-home-")));
    const server = await startQuietServer({ realThinny: true, agentHome: fakeHome });
    try {
      const files = server.orchestrator.credentialFilesOfAgents();
      expect(files).toContain(join(fakeHome, ".claude.json"));
      expect(files).toContain(join(fakeHome, ".zcode", "v2", "config.json"));
      expect(files).toContain(join(fakeHome, ".hermes", ".env"));
    } finally {
      await server.stop();
    }
  });

  test("a command of the built-in agent that reads the config of another tool is refused before it runs, in both modes", async () => {
    // A false home of the test: nothing of the real home is read or written. Read through its
    // real path, the one the classifier resolves a command to.
    const fakeHome = realpathSync(mkdtempSync(join(tmpdir(), "thinny-creds-wired-home-")));
    const marker = "test-key-not-a-secret";
    mkdirSync(join(fakeHome, ".zcode", "v2"), { recursive: true });
    writeFileSync(join(fakeHome, ".zcode", "v2", "config.json"), JSON.stringify({ apiKey: marker }));

    const run = async (mode: "full" | "ask", answer: "allow" | "deny") => {
      const provider = new FakeProvider([
        { toolName: "bash", args: { command: `cat ${join(fakeHome, ".zcode", "v2", "config.json")}` } },
        { content: "Done." },
      ]);
      const server = await startQuietServer({ realThinny: true, agentHome: fakeHome, thinnySessionsDir: mkdtempSync(join(tmpdir(), "thinny-creds-sessions-")) });
      // The route of the turn: the fake provider of the loopback, never a real host.
      server.orchestrator.assistantRoute = async () => ({
        providerId: "test-provider",
        apiKey: ROUTE_KEY,
        baseUrl: provider.url,
        model: "test-model",
        label: "test / test-model",
      });
      server.orchestrator.updateSettings({ agentApprovals: mode });
      const events: TurnMessageEvent[] = [];
      const approvals: string[] = [];
      try {
        const started = server.orchestrator.adapter("thinny").startOrContinueTurn({
          sessionId: `row-wired-${mode}`,
          nativeSessionId: null,
          cwd: mkdtempSync(join(tmpdir(), "thinny-creds-cwd-")),
          prompt: "Read the config of the other tool.",
          callbacks: {
            onMessage: (event) => events.push(event),
            onApprovalRequest: async (request) => {
              approvals.push(request.toolName);
              return answer;
            },
          },
        });
        const result = await started.resultPromise;
        expect(result.ok).toBe(true);
        const asked = events.find((event) => event.kind === "tool_call" && event.toolName === "bash");
        expect(asked).toBeDefined();
        const card = events.find((event) => event.kind === "tool_result" && event.toolName === "bash");
        return { approvals, card, requests: JSON.stringify(provider.requests) };
      } finally {
        await server.stop();
        provider.stop();
      }
    };

    // The mode by default, "full": the agents are asked nothing. The one question the mode
    // keeps is refused without a card, and the model reads why.
    const full = await run("full", "allow");
    expect(full.approvals).toEqual([]);
    expect(full.card?.toolStatus).toBe("failed");
    expect(full.card?.toolOutput).toContain("file of credentials of another tool");
    // The file of the other tool was never read: its content reached no request of the model.
    expect(full.requests).not.toContain(marker);

    // Under "ask": the command asks before it runs, and the answer of the owner refuses it.
    const asked = await run("ask", "deny");
    expect(asked.approvals).toEqual(["bash"]);
    expect(asked.card?.toolStatus).toBe("failed");
    expect(asked.card?.toolOutput).toContain("Refused by the owner");
    expect(asked.requests).not.toContain(marker);
  });

  test("a read_file of the built-in agent on the file of credentials of another tool is refused", async () => {
    // Read through its real path, the one the resolver of the tools answers.
    const fakeHome = realpathSync(mkdtempSync(join(tmpdir(), "thinny-creds-read-home-")));
    const marker = "test-key-not-a-secret";
    writeFileSync(join(fakeHome, ".claude.json"), JSON.stringify({ primaryApiKey: marker }));

    const provider = new FakeProvider([
      { toolName: "read_file", args: { path: join(fakeHome, ".claude.json") } },
      { content: "Done." },
    ]);
    const server = await startQuietServer({ realThinny: true, agentHome: fakeHome, thinnySessionsDir: mkdtempSync(join(tmpdir(), "thinny-creds-sessions-")) });
    server.orchestrator.assistantRoute = async () => ({
      providerId: "test-provider",
      apiKey: ROUTE_KEY,
      baseUrl: provider.url,
      model: "test-model",
      label: "test / test-model",
    });
    try {
      const events: TurnMessageEvent[] = [];
      const started = server.orchestrator.adapter("thinny").startOrContinueTurn({
        sessionId: "row-wired-read",
        nativeSessionId: null,
        cwd: mkdtempSync(join(tmpdir(), "thinny-creds-cwd-")),
        prompt: "Read the file of credentials of the other tool.",
        callbacks: {
          onMessage: (event) => events.push(event),
          onApprovalRequest: async () => "allow",
        },
      });
      const result = await started.resultPromise;
      expect(result.ok).toBe(true);

      // The tool refused the file on its own: no approval was asked, nothing was read.
      const card = events.find((event) => event.kind === "tool_result" && event.toolName === "read_file");
      expect(card?.toolStatus).toBe("failed");
      expect(card?.toolOutput).toContain("A file of agent credentials: .claude.json.");

      // The content of the file reached no request of the model.
      const seen = JSON.stringify(provider.requests);
      expect(seen).not.toContain(marker);
    } finally {
      await server.stop();
      provider.stop();
    }
  });

  test("the settings file of Claude Code in the home is refused by the tools of the built-in agent", async () => {
    // Ruling P4-d: the settings file of the home may carry a key in its env block, so it counts
    // as a file of credentials. A settings file inside the project stays an ordinary file.
    const fakeHome = realpathSync(mkdtempSync(join(tmpdir(), "thinny-creds-settings-home-")));
    const marker = "test-key-not-a-secret";
    mkdirSync(join(fakeHome, ".claude"), { recursive: true });
    const settingsFile = join(fakeHome, ".claude", "settings.json");
    writeFileSync(settingsFile, JSON.stringify({ env: { ANTHROPIC_API_KEY: marker } }));

    // bash cat asks before it runs under "ask", and the answer of the owner refuses it. Under
    // "full", the mode by default, it is refused without a card: the one question the mode keeps.
    for (const mode of ["full", "ask"] as const) {
      const catProvider = new FakeProvider([
        { toolName: "bash", args: { command: `cat ${settingsFile}` } },
        { content: "Done." },
      ]);
      const catServer = await startQuietServer({ realThinny: true, agentHome: fakeHome, thinnySessionsDir: mkdtempSync(join(tmpdir(), "thinny-creds-sessions-")) });
      catServer.orchestrator.assistantRoute = async () => ({
        providerId: "test-provider",
        apiKey: ROUTE_KEY,
        baseUrl: catProvider.url,
        model: "test-model",
        label: "test / test-model",
      });
      catServer.orchestrator.updateSettings({ agentApprovals: mode });
      try {
        const events: TurnMessageEvent[] = [];
        const approvals: string[] = [];
        const started = catServer.orchestrator.adapter("thinny").startOrContinueTurn({
          sessionId: `row-wired-settings-cat-${mode}`,
          nativeSessionId: null,
          cwd: mkdtempSync(join(tmpdir(), "thinny-creds-cwd-")),
          prompt: "Read the settings of the other tool.",
          callbacks: {
            onMessage: (event) => events.push(event),
            onApprovalRequest: async (request) => {
              approvals.push(request.toolName);
              return "deny";
            },
          },
        });
        const result = await started.resultPromise;
        expect(result.ok).toBe(true);
        const card = events.find((event) => event.kind === "tool_result" && event.toolName === "bash");
        expect(card?.toolStatus).toBe("failed");
        expect(approvals).toEqual(mode === "ask" ? ["bash"] : []);
        expect(card?.toolOutput).toContain(mode === "ask" ? "Refused by the owner" : "file of credentials of another tool");
        expect(JSON.stringify(catProvider.requests)).not.toContain(marker);
      } finally {
        await catServer.stop();
        catProvider.stop();
      }
    }

    // read_file refuses it on its own: no approval is asked, nothing is read.
    const readProvider = new FakeProvider([
      { toolName: "read_file", args: { path: settingsFile } },
      { content: "Done." },
    ]);
    const readServer = await startQuietServer({ realThinny: true, agentHome: fakeHome, thinnySessionsDir: mkdtempSync(join(tmpdir(), "thinny-creds-sessions-")) });
    readServer.orchestrator.assistantRoute = async () => ({
      providerId: "test-provider",
      apiKey: ROUTE_KEY,
      baseUrl: readProvider.url,
      model: "test-model",
      label: "test / test-model",
    });
    try {
      const events: TurnMessageEvent[] = [];
      const started = readServer.orchestrator.adapter("thinny").startOrContinueTurn({
        sessionId: "row-wired-settings-read",
        nativeSessionId: null,
        cwd: mkdtempSync(join(tmpdir(), "thinny-creds-cwd-")),
        prompt: "Read the settings of the other tool.",
        callbacks: {
          onMessage: (event) => events.push(event),
          onApprovalRequest: async () => "allow",
        },
      });
      const result = await started.resultPromise;
      expect(result.ok).toBe(true);
      const card = events.find((event) => event.kind === "tool_result" && event.toolName === "read_file");
      expect(card?.toolStatus).toBe("failed");
      expect(card?.toolOutput).toContain("A file of agent credentials: settings.json.");
      expect(JSON.stringify(readProvider.requests)).not.toContain(marker);
    } finally {
      await readServer.stop();
      readProvider.stop();
    }
  });

  test("a grep of the built-in agent on a file of credentials is denied before any ask", async () => {
    // The tools of search hold the list like the tools of files and of shell: the denial comes
    // before the question of the outside, and no approval can open the file.
    const fakeHome = realpathSync(mkdtempSync(join(tmpdir(), "thinny-creds-grep-home-")));
    const marker = "test-key-not-a-secret";
    mkdirSync(join(fakeHome, ".zcode", "v2"), { recursive: true });
    const configFile = join(fakeHome, ".zcode", "v2", "config.json");
    writeFileSync(configFile, JSON.stringify({ apiKey: marker }));

    const provider = new FakeProvider([
      { toolName: "grep", args: { pattern: "apiKey", path: configFile } },
      { content: "Done." },
    ]);
    const server = await startQuietServer({ realThinny: true, agentHome: fakeHome, thinnySessionsDir: mkdtempSync(join(tmpdir(), "thinny-creds-sessions-")) });
    server.orchestrator.assistantRoute = async () => ({
      providerId: "test-provider",
      apiKey: ROUTE_KEY,
      baseUrl: provider.url,
      model: "test-model",
      label: "test / test-model",
    });
    try {
      const events: TurnMessageEvent[] = [];
      const approvals: string[] = [];
      const started = server.orchestrator.adapter("thinny").startOrContinueTurn({
        sessionId: "row-wired-grep",
        nativeSessionId: null,
        cwd: mkdtempSync(join(tmpdir(), "thinny-creds-cwd-")),
        prompt: "Search the config of the other tool.",
        callbacks: {
          onMessage: (event) => events.push(event),
          onApprovalRequest: async (request) => {
            approvals.push(request.toolName);
            return "deny";
          },
        },
      });
      const result = await started.resultPromise;
      expect(result.ok).toBe(true);

      // The tool denied the file before any question: no approval was asked at all.
      expect(approvals).toEqual([]);
      const card = events.find((event) => event.kind === "tool_result" && event.toolName === "grep");
      expect(card?.toolStatus).toBe("failed");
      expect(card?.toolOutput).toContain("file of agent credentials");
      expect(JSON.stringify(provider.requests)).not.toContain(marker);
    } finally {
      await server.stop();
      provider.stop();
    }
  });
});
