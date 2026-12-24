import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { CAPABILITY_KEYS, DEFAULT_CAPABILITIES, READ_ONLY_AGENTS, isReadOnlyAgent, type AgentCapabilities, type AgentsPayload } from "@thinnytt/shared";
import { AcpAgentAdapter } from "../src/adapters/acp-client";
import { ClaudeAdapter } from "../src/adapters/claude";
import { CodexAdapter } from "../src/adapters/codex";
import { HermesAdapter } from "../src/adapters/hermes";
import { ThinnyAdapter } from "../src/adapters/thinny";
import { ZCodeAdapter } from "../src/adapters/zcode";
import type { AgentAdapter } from "../src/adapters/types";
import { startQuietServer } from "./support/quietServer";

// One flag, one line read in the source of its adapter (see the report beside this plan).
const expected: Record<string, AgentCapabilities> = {
  thinny: {
    ...DEFAULT_CAPABILITIES,
    // The skeleton only: the agent runs no turn in this build. Task 8 declares the real flags,
    // which include unattended; until then every flag stands down.
  },
  claude: {
    ...DEFAULT_CAPABILITIES, discovery: true, resume: true, streaming: true, thinking: true,
    approvals: true, usage: true, mcpServers: true, deniedTools: true,
    skills: true, unattended: true,
    // No context gauge: the adapter never reports one (no onContextUsage in claude.ts).
  },
  zcode: {
    ...DEFAULT_CAPABILITIES, discovery: true, resume: true, streaming: true, thinking: true,
    approvals: true, contextGauge: true, skills: true, unattended: true,
    // No token usage: the bridge, the path a turn takes when it is there, forwards the gauge of
    // the context and not the tokens of the turn. No MCP servers and no denied tools: opts.mcpServers
    // and opts.deniedTools are never read.
  },
  hermes: {
    ...DEFAULT_CAPABILITIES, discovery: true, resume: true, streaming: true, thinking: true,
    usage: true, unattended: true,
    // No approvals and no gauge by default: the variant that wires them runs only under
    // THINNY_HERMES_ACP=1. No MCP servers, no denied tools, no skills.
  },
  acp: {
    ...DEFAULT_CAPABILITIES, resume: true, streaming: true, thinking: true,
    approvals: true, contextGauge: true, mcpServers: true, unattended: true,
    // No discovery (answers an empty list), no token usage, no denied tools,
    // no skills.
  },
  codex: {
    ...DEFAULT_CAPABILITIES, discovery: true,
    // Read alone: its sessions are listed and read again, and no turn is started in it.
  },
};

function realAdapters(): AgentAdapter[] {
  return [
    new ThinnyAdapter(),
    new ClaudeAdapter({ getBinary: () => "claude" }),
    new ZCodeAdapter({ getNodeBinary: () => "node", getZCodeScript: () => "zcode" }),
    new HermesAdapter({ getBinary: () => "hermes" }),
    new AcpAgentAdapter({ getCommand: () => ["acp-agent"] }),
    new CodexAdapter({ codexHome: "/nonexistent", appPaths: [] }),
  ];
}

/** A decision taken on the name of an agent: the left side reads the type of an agent or the source of a hook. */
const NAME_COMPARISON = /\b(?:[\w]+\.)?agentType\s*[!=]==\s*["'](?:claude|zcode|hermes|acp|codex|thinny)["']|(?<=\b)source\s*[!=]==\s*["']claude["']/g;

/**
 * The comparisons on the name of an agent that remain outside the adapters, each with its reason.
 * A gate on a capability must not come back as a test on a name: an entry leaves this list the day
 * its reason is gone, and the test refuses an entry that nothing uses any more.
 */
const ALLOWED_NAME_COMPARISONS: readonly { file: string; comparison: string; why: string }[] = [
  {
    file: "orchestrator.ts",
    comparison: 'source === "claude"',
    why: "the hook of Claude Code calls the daemon by its own protocol",
  },
  {
    file: "orchestrator.ts",
    comparison: 'adapter.agentType === "zcode"',
    why: "the subagents of ZCode are read through their mothers: a knowledge of its store that belongs behind its adapter",
  },
  {
    file: "specialist-design.ts",
    comparison: 'agentType === "claude"',
    why: "the aliases of the models of Claude Code: the models of each tool belong behind its adapter",
  },
];

describe("the capabilities declared by the adapters", () => {
  for (const adapter of realAdapters()) {
    test(`${adapter.agentType} declares the twelve flags, as read in its source`, () => {
      expect(Object.keys(adapter.capabilities).sort()).toEqual([...CAPABILITY_KEYS].sort());
      for (const key of CAPABILITY_KEYS) expect(typeof adapter.capabilities[key]).toBe("boolean");
      expect(adapter.capabilities).toEqual(expected[adapter.agentType]);
    });
  }

  test("the agents read without driving them are those whose adapter declares nothing but discovery", () => {
    for (const adapter of realAdapters()) {
      // The read-only shape: discovery on, and nothing else, above all not unattended (a schedule
      // could then be given to the agent). The skeleton of thinny stands below it today (even its
      // discovery is off), and leaves it for good the day Task 8 turns its real flags on.
      const readsAlone =
        adapter.capabilities.discovery &&
        !adapter.capabilities.unattended &&
        CAPABILITY_KEYS.every((key) => key === "discovery" || key === "unattended" || !adapter.capabilities[key]);
      expect(isReadOnlyAgent(adapter.agentType)).toBe(readsAlone);
    }
    expect([...READ_ONLY_AGENTS].sort()).toEqual(["codex"]);
  });

  test("no file outside adapters/ reads the old flags nor decides on the name of an agent", () => {
    const offenders: string[] = [];
    const comparisons = new Set<string>();
    const allowed = new Set(ALLOWED_NAME_COMPARISONS.map((entry) => `${entry.file}: ${entry.comparison}`));
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== "adapters") walk(path);
          continue;
        }
        if (!/\.(ts|tsx|js|mjs)$/.test(path)) continue;
        const text = readFileSync(path, "utf8");
        if (/acceptsMcpServers|acceptsDeniedTools/.test(text)) offenders.push(path);
        for (const match of text.matchAll(NAME_COMPARISON)) {
          const key = `${basename(path)}: ${match[0].replace(/\s+/g, " ")}`;
          comparisons.add(key);
          if (!allowed.has(key)) offenders.push(key);
        }
      }
    };
    walk(join(import.meta.dir, "..", "src"));
    expect(offenders).toEqual([]);
    // An entry nothing uses any more leaves the list with its reason.
    const stale = [...allowed].filter((key) => !comparisons.has(key));
    expect(stale).toEqual([]);
  });
});

describe("the gates read the capabilities", () => {
  test("GET /api/agents gives each agent its capabilities", async () => {
    const server = await startQuietServer();
    try {
      const res = await server.call("GET", "/api/agents");
      expect(res.status).toBe(200);
      const body = (await res.json()) as AgentsPayload;
      // The quiet server holds the six agents, each quiet.
      expect(body.agents.map((agent) => agent.agentType).sort()).toEqual([
        "acp", "claude", "codex", "hermes", "thinny", "zcode",
      ]);
      // Every one of them answers installed, with nothing wrong, and a full line of flags.
      expect(body.agents.every((agent) => agent.reason === null && agent.installed)).toBe(true);
      expect(
        body.agents.every(
          (agent) => JSON.stringify(Object.keys(agent.capabilities).sort()) === JSON.stringify([...CAPABILITY_KEYS].sort()),
        ),
      ).toBe(true);
    } finally {
      await server.stop();
    }
  });

  test("a scheduled task refuses an agent that is not unattended", async () => {
    const server = await startQuietServer({ capabilities: { unattended: false } });
    try {
      const res = await server.call("POST", "/api/schedules", {
        title: "Night run", agentType: "hermes", prompt: "bun test", cwd: "/tmp", timing: { kind: "every", everyMinutes: 60 },
      });
      expect(res.status).toBe(400);
    } finally {
      await server.stop();
    }
  });
});
