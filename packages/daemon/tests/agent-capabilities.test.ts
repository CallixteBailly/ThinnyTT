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
import { findNameDecisions } from "./support/nameDecisionGuard";

// One flag, one line read in the source of its adapter (see the report beside this plan).
const expected: Record<string, AgentCapabilities> = {
  thinny: {
    ...DEFAULT_CAPABILITIES,
    // The built-in agent: it continues a session, streams, asks, gauges its context, takes the
    // MCP servers of a turn, honors the denied tools, runs unattended and needs no other tool.
    resume: true, streaming: true, approvals: true, contextGauge: true,
    mcpServers: true, deniedTools: true, unattended: true, selfSufficient: true,
  },
  claude: {
    ...DEFAULT_CAPABILITIES, discovery: true, resume: true, streaming: true, thinking: true,
    approvals: true, usage: true, mcpServers: true, deniedTools: true,
    skills: true, unattended: true,
    // No context gauge: the adapter never reports one (no onContextUsage in claude.ts).
  },
  zcode: {
    ...DEFAULT_CAPABILITIES, discovery: true, resume: true, streaming: true, thinking: true,
    approvals: true, contextGauge: true, mcpServers: true, skills: true, unattended: true,
    // No token usage: the bridge, the path a turn takes when it is there, forwards the gauge of
    // the context and not the tokens of the turn. The servers of a turn ride with the session the
    // bridge opens or loads. No denied tools: ZCode refuses a tool by its exact name, and
    // opts.deniedTools is never read.
  },
  hermes: {
    ...DEFAULT_CAPABILITIES, discovery: true, resume: true, streaming: true, thinking: true,
    approvals: true, contextGauge: true, usage: true, mcpServers: true, unattended: true,
    // On its bridge, the path of the variant under THINNY_HERMES_ACP=1 and of every turn that
    // carries MCP servers: it asks the owner and gauges its context. On its command line, the
    // other turns: it asks nothing, reports no gauge and takes no server. No denied tools, no skills.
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
    new ThinnyAdapter({
      resolveRoute: async () => null,
      getSettings: () => ({ agentApprovals: "ask", thinnyModel: "" }),
    }),
    new ClaudeAdapter({ getBinary: () => "claude" }),
    new ZCodeAdapter({ getNodeBinary: () => "node", getZCodeScript: () => "zcode" }),
    new HermesAdapter({ getBinary: () => "hermes" }),
    new AcpAgentAdapter({ getCommand: () => ["acp-agent"] }),
    new CodexAdapter({ codexHome: "/nonexistent", appPaths: [] }),
  ];
}

/** A decision taken on the name of an agent: the shapes are read in tests/support/nameDecisionGuard.ts. */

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
  {
    file: "marketplace-service.ts",
    comparison: '.includes("claude")',
    why: "the marketplace is the store of the plugins of Claude Code: a record keeps the tool it was installed for, and the service reads its own rows, as the inventory reads its folders",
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
      // could then be given to the agent). The built-in agent reads nothing alone (no discovery)
      // and runs unattended, so it never lands in the read-only shape.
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
        for (const decision of findNameDecisions(text)) {
          const key = `${basename(path)}: ${decision}`;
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

describe("the guard of the names", () => {
  test("catches a comparison of agentType in both operand orders, held and refused alike", () => {
    expect(findNameDecisions(`if (agentType === "codex") walk();`)).toContain(`agentType === "codex"`);
    // The reversed comparison, that the one-order guard let through.
    expect(findNameDecisions(`if ("codex" === agentType) walk();`)).toContain(`"codex" === agentType`);
    expect(findNameDecisions(`return wanted.agentType !== "claude";`)).toContain(`wanted.agentType !== "claude"`);
    expect(findNameDecisions(`return "claude" !== wanted.agentType;`)).toContain(`"claude" !== wanted.agentType`);
  });

  test("catches the comparison on the source of a hook in both orders", () => {
    expect(findNameDecisions(`if (source === "claude") route();`)).toContain(`source === "claude"`);
    expect(findNameDecisions(`if ("claude" === source) route();`)).toContain(`"claude" === source`);
  });

  test("catches a case on the name", () => {
    expect(findNameDecisions(`switch (type) { case "codex": read(); break; }`)).toContain(`case "codex":`);
  });

  test("catches a membership of the name", () => {
    expect(findNameDecisions(`const held = names.includes("codex");`)).toContain(`.includes("codex")`);
  });

  test("a source that decides on no name is clean", () => {
    // A literal passed to a call, a label, a word that only contains a name: none is a decision.
    expect(
      findNameDecisions(`start("claude"); const label = AGENT_LABELS[agent]; const json = text.includes("codex.json");`),
    ).toEqual([]);
  });
});

describe("the gates read the capabilities", () => {
  test("a gate method that doubles a flag says what its flag says, on every adapter", () => {
    for (const adapter of realAdapters()) {
      // The flags the turn options carry have no method beside them any more: the gates read
      // `capabilities` alone. If one comes back as a method, it must agree with its flag.
      if ("acceptsMcpServers" in adapter && adapter.acceptsMcpServers !== undefined) {
        expect(adapter.acceptsMcpServers).toBe(adapter.capabilities.mcpServers);
      }
      if ("acceptsDeniedTools" in adapter && adapter.acceptsDeniedTools !== undefined) {
        expect(adapter.acceptsDeniedTools).toBe(adapter.capabilities.deniedTools);
      }
    }
  });

  test("the gates on subagents and on the folders of plugins stay what the sources read", () => {
    for (const adapter of realAdapters()) {
      // The definitions of subagents travel by `--agents` of Claude Code alone (the lead of a
      // thirteenth capability the day the feature is reviewed).
      expect(adapter.acceptsInlineSubagents === true).toBe(adapter.agentType === "claude");
      // The folders of plugins the marketplace installs travel by `--plugin-dir` of Claude Code.
      expect(adapter.acceptsPluginDirs?.() === true).toBe(adapter.agentType === "claude");
      // The reduced server of authoring too: only Claude Code took the servers of a turn on
      // main before the merge, and the built-in agent takes the tools of authoring by no way
      // of a merge (Ruling R22-h).
      expect(adapter.acceptsAuthoringTools?.() === true).toBe(adapter.agentType === "claude");
    }
  });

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
