# Capabilities of every agent: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every adapter declares in one object what it truly does, the daemon decides by that object instead of the name of an agent, and the console shows the matrix function by agent.

**Architecture:** `AgentCapabilities` (twelve booleans) lives in `@thinnytt/shared`, so the console reads it. It is a required field of `AgentAdapter` and replaces `acceptsMcpServers` and `acceptsDeniedTools`. The orchestrator exposes the matrix with what `detect()` says; the console draws it in Réglages > Agents.

**Tech Stack:** Bun 1.2+, TypeScript strict, `bun:test`, React, happy-dom for the test of the console.

**Spec:** `docs/superpowers/specs/2026-12-24-thinny-agent-design.md`, sections « 1. The capabilities » and « 5. The console ».

## Global Constraints

- Work in the worktree `/Users/anthonybailly/Projects/.sdd-work/wt-thinny-harness` (branch `feat/thinny-harness`) and nowhere else.
- Code, comments and tests in English. UI strings in French and in English, in `packages/ui/src/i18n.ts` (or `settingsStrings.ts` for the settings).
- Strict TypeScript, two spaces, double quotes, semicolons.
- No em dash (U+2014) anywhere. No Lucide, no emoji in a heading, a label or a button, no glassmorphism, neutral borders, transitions of 200 ms at most, no hover-only control.
- The implementer commits nothing: the controller commits after the review of each plan.
- Run a test from the folder of its package: `cd packages/daemon && bun test ./tests/<name>`.
- Rule of T3 Code, binding here: declare only what the adapter's code truly does. A flag is written in the adapter only after its source was read, and a test beside it says the line that does it.

---

### Task 1: `AgentCapabilities` in shared

**Files:**
- Modify: `packages/shared/src/index.ts` (after `AgentAvailability`, line 1566-1572)
- Test: `packages/shared/tests/agent-capabilities.test.ts` (new)

**Interfaces:**
- Produces:
  - `interface AgentCapabilities { discovery; resume; streaming; thinking; approvals; contextGauge; usage; mcpServers; deniedTools; skills; unattended; selfSufficient: boolean }`
  - `type CapabilityKey = keyof AgentCapabilities`
  - `const CAPABILITY_KEYS: readonly CapabilityKey[]` (twelve keys, in the order of the interface)
  - `const DEFAULT_CAPABILITIES: Readonly<AgentCapabilities>` (twelve `false`)
  - `interface AgentMatrixEntry extends AgentAvailability { capabilities: AgentCapabilities; reason: string | null }`
  - `interface AgentsPayload { agents: AgentMatrixEntry[] }`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, test } from "bun:test";
import { CAPABILITY_KEYS, DEFAULT_CAPABILITIES, type CapabilityKey } from "../src";

describe("the capabilities of an agent", () => {
  test("twelve keys, each a boolean, all false by default", () => {
    expect(CAPABILITY_KEYS).toEqual([
      "discovery", "resume", "streaming", "thinking", "approvals", "contextGauge",
      "usage", "mcpServers", "deniedTools", "skills", "unattended", "selfSufficient",
    ]);
    expect(Object.keys(DEFAULT_CAPABILITIES).sort()).toEqual([...CAPABILITY_KEYS].sort());
    for (const key of CAPABILITY_KEYS) expect(DEFAULT_CAPABILITIES[key]).toBe(false);
  });

  test("a flag declared is a key of the interface", () => {
    // A typo in a flag compiles nowhere: the type of the constant refuses it here.
    const all: Record<CapabilityKey, boolean> = { ...DEFAULT_CAPABILITIES, discovery: true };
    expect(all.discovery).toBe(true);
  });
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `cd packages/shared && bun test ./tests/agent-capabilities`
Expected: FAIL, `CAPABILITY_KEYS` is not exported.

- [ ] **Step 3: Write the types**

In `packages/shared/src/index.ts`, after `AgentAvailability`:

```ts
/**
 * What an agent truly does in ThinnyTT. Its adapter alone declares it, and nothing elsewhere
 * assumes it: a capability the adapter does not hold is a gate closed, never a feature faked.
 */
export interface AgentCapabilities {
  /** Finds in the store of its tool the sessions ThinnyTT did not start. */
  discovery: boolean;
  /** Continues a session its tool started before. */
  resume: boolean;
  /** Gives the text of its answer as it is written. */
  streaming: boolean;
  /** Gives the reasoning of its model apart from the answer. */
  thinking: boolean;
  /** Asks the owner through ThinnyTT before a sensitive action. */
  approvals: boolean;
  /** Says how much of its context window is used. */
  contextGauge: boolean;
  /** Says the tokens it used. */
  usage: boolean;
  /** Hands the MCP servers of a turn to the agent, by the way its protocol has. */
  mcpServers: boolean;
  /** Keeps from its model the tools ThinnyTT denies. */
  deniedTools: boolean;
  /** Loads the skills kept in the folders of its tool. */
  skills: boolean;
  /** Can be launched by a scheduled task with nobody watching. */
  unattended: boolean;
  /** Reads, searches and runs by itself: needs no other tool installed. */
  selfSufficient: boolean;
}

export type CapabilityKey = keyof AgentCapabilities;

/** The capabilities, in the order the matrix shows them. */
export const CAPABILITY_KEYS: readonly CapabilityKey[] = [
  "discovery", "resume", "streaming", "thinking", "approvals", "contextGauge",
  "usage", "mcpServers", "deniedTools", "skills", "unattended", "selfSufficient",
];

/** What an adapter that declares nothing holds: nothing. The adapters of tests start from it. */
export const DEFAULT_CAPABILITIES: Readonly<AgentCapabilities> = Object.freeze({
  discovery: false, resume: false, streaming: false, thinking: false, approvals: false,
  contextGauge: false, usage: false, mcpServers: false, deniedTools: false, skills: false,
  unattended: false, selfSufficient: false,
});

/** One agent in the matrix: what the daemon found of it, and what it declares. */
export interface AgentMatrixEntry extends AgentAvailability {
  capabilities: AgentCapabilities;
  /** Why the agent is not available, in words, when it is not. Null when nothing is wrong. */
  reason: string | null;
}

export interface AgentsPayload {
  agents: AgentMatrixEntry[];
}
```

- [ ] **Step 4: Run the tests of shared**

Run: `cd packages/shared && bun test`
Expected: PASS, one test file more than before.

### Task 2: `capabilities` on every adapter, and the gates that read it

**Files:**
- Modify: `packages/daemon/src/adapters/types.ts:286-310`
- Modify: `packages/daemon/src/adapters/claude.ts` (near 158), `zcode.ts`, `hermes.ts`, `acp.ts` (the class `AcpAgentAdapter`)
- Modify: `packages/daemon/src/orchestrator.ts` (1572-1582, 1626-1634, 1826-1836, 2376-2384, 3254-3272, 3752-3760, and `listAgents` at 582)
- Modify: `packages/daemon/src/schedule.ts:107-110` and where its store is built
- Modify: `packages/daemon/src/server.ts` (the map `agentTools` at 1368; a route `GET /api/agents`)
- Modify: `packages/daemon/tests/support/quietServer.ts:14`, `tests/computer-use-sessions.test.ts:549`, `tests/task-recap.test.ts:57`
- Test: `packages/daemon/tests/agent-capabilities.test.ts` (new)

**Interfaces:**
- Consumes: `AgentCapabilities`, `DEFAULT_CAPABILITIES`, `AgentMatrixEntry`, `AgentsPayload` (Task 1).
- Produces:
  - `AgentAdapter.capabilities: AgentCapabilities` (required). `acceptsMcpServers` and `acceptsDeniedTools` are gone.
  - `ThinnyOrchestrator.agentTypes(): AgentType[]` (the keys of its adapters).
  - `ThinnyOrchestrator.adapter(type: AgentType): AgentAdapter`.
  - `ThinnyOrchestrator.agentMatrix(refresh = false): Promise<AgentMatrixEntry[]>` (`listAgents(refresh)` plus `capabilities` of the adapter and `reason: null`).
  - `GET /api/agents` answers `AgentsPayload` (200).
  - `agentTypeOrThrow(value, unattended: readonly string[])` in `schedule.ts`: the list of the agents a scheduled task may run, given by the orchestrator (`agentTypes().filter((type) => adapter(type).capabilities.unattended)`).
  - `startQuietServer({ capabilities })`: a partial `AgentCapabilities` merged into both quiet adapters.

- [ ] **Step 1: Read each adapter and write its twelve flags**

For each adapter, read its source and answer each flag by a line of its code. Write the object with one comment a flag, naming the line. The expected truth, to confirm or correct by the reading (a difference with this table goes in the report, with the line that proves it):

| flag | claude | zcode | hermes | acp |
|---|---|---|---|---|
| discovery | true (`~/.claude/projects`) | true (the base of ZCode) | true (`~/.hermes/state.db`) | false |
| resume | true (`--resume`) | true | true | true (`session/load`) |
| streaming | true | true | true | true |
| thinking | true | true | true only if `stream-json` gives its reasoning (read) | false |
| approvals | true (events of hooks) | false unless its hooks do (read) | false | true (`request_permission`) |
| contextGauge | true if it reports one (read) | true | false | false |
| usage | true (`parseTurnUsage`) | true | true if reported (read) | false |
| mcpServers | true (`--mcp-config`) | false | false | false in this plan (plan 3 turns it true) |
| deniedTools | true (`--disallowedTools`) | false | false | false |
| skills | true | true | false | false |
| unattended | true | true | true | true |
| selfSufficient | false | false | false | false |

- [ ] **Step 2: Write the failing test**

`packages/daemon/tests/agent-capabilities.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CAPABILITY_KEYS, DEFAULT_CAPABILITIES, type AgentCapabilities, type AgentsPayload } from "@thinnytt/shared";
import { AcpAgentAdapter } from "../src/adapters/acp";
import { ClaudeAdapter } from "../src/adapters/claude";
import { HermesAdapter } from "../src/adapters/hermes";
import { ZCodeAdapter } from "../src/adapters/zcode";
import type { AgentAdapter } from "../src/adapters/types";
import { startQuietServer } from "./support/quietServer";

const expected: Record<string, AgentCapabilities> = {
  claude: {
    ...DEFAULT_CAPABILITIES, discovery: true, resume: true, streaming: true, thinking: true,
    approvals: true, contextGauge: true, usage: true, mcpServers: true, deniedTools: true,
    skills: true, unattended: true,
  },
  // The flags of zcode, hermes and acp, as read in Step 1.
};

function realAdapters(): AgentAdapter[] {
  return [
    new ClaudeAdapter({ getBinary: () => "claude" }),
    new ZCodeAdapter({ getNodeBinary: () => "node", getZCodeScript: () => "zcode" }),
    new HermesAdapter({ getBinary: () => "hermes" }),
    new AcpAgentAdapter({ getCommand: () => ["acp-agent"] }),
  ];
}

describe("the capabilities declared by the adapters", () => {
  for (const adapter of realAdapters()) {
    test(`${adapter.agentType} declares the twelve flags, as read in its source`, () => {
      expect(Object.keys(adapter.capabilities).sort()).toEqual([...CAPABILITY_KEYS].sort());
      for (const key of CAPABILITY_KEYS) expect(typeof adapter.capabilities[key]).toBe("boolean");
      expect(adapter.capabilities).toEqual(expected[adapter.agentType]);
    });
  }

  test("no file outside adapters/ reads the old flags", () => {
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== "adapters") walk(path);
          continue;
        }
        if (path.endsWith(".ts") && /acceptsMcpServers|acceptsDeniedTools/.test(readFileSync(path, "utf8"))) {
          offenders.push(path);
        }
      }
    };
    walk(join(import.meta.dir, "..", "src"));
    expect(offenders).toEqual([]);
  });
});

describe("the gates read the capabilities", () => {
  test("GET /api/agents gives each agent its capabilities", async () => {
    const server = await startQuietServer();
    try {
      const res = await server.call("GET", "/api/agents");
      expect(res.status).toBe(200);
      const body = (await res.json()) as AgentsPayload;
      expect(body.agents.map((agent) => agent.agentType).sort()).toEqual(["claude", "hermes"]);
      expect(body.agents.every((agent) => agent.reason === null && agent.installed)).toBe(true);
      expect(Object.keys(body.agents[0]!.capabilities).sort()).toEqual([...CAPABILITY_KEYS].sort());
    } finally {
      await server.stop();
    }
  });

  test("a scheduled task refuses an agent that is not unattended", async () => {
    const server = await startQuietServer({ capabilities: { unattended: false } });
    try {
      const res = await server.call("POST", "/api/schedules", {
        title: "Night run", agentType: "hermes", prompt: "bun test", cwd: "/tmp", timing: { kind: "every", minutes: 60 },
      });
      expect(res.status).toBe(400);
    } finally {
      await server.stop();
    }
  });
});
```

Complete `expected` for `zcode`, `hermes` and `acp` with the values of Step 1. Read `schedule.ts` for the exact shape of `timing` and use a valid one.

- [ ] **Step 3: Run it and see it fail**

Run: `cd packages/daemon && bun test ./tests/agent-capabilities`
Expected: FAIL (TypeScript: `capabilities` missing on the adapters).

- [ ] **Step 4: Change the interface and the adapters**

`packages/daemon/src/adapters/types.ts`: import `AgentCapabilities`; add to `AgentAdapter`, right after `agentType`:

```ts
  /** What this agent truly does. Declared here alone; read by everything that decides a feature. */
  readonly capabilities: AgentCapabilities;
```

Delete `acceptsMcpServers` and `acceptsDeniedTools`. Give each adapter its `public readonly capabilities: AgentCapabilities = { ... }` and delete the two old flags of `claude.ts`.

- [ ] **Step 5: Make the gates read the capabilities**

In `orchestrator.ts`:

```ts
  /** The agents this daemon holds. */
  public agentTypes(): AgentType[] {
    return Object.keys(this.adapters) as AgentType[];
  }

  public adapter(type: AgentType): AgentAdapter {
    return this.adapters[type];
  }

  /** The matrix: what the daemon found of each agent, and what its adapter declares. */
  public async agentMatrix(refresh = false): Promise<AgentMatrixEntry[]> {
    const found = await this.listAgents(refresh);
    return found.map((entry) => ({
      ...entry,
      capabilities: { ...this.adapters[entry.agentType].capabilities },
      reason: null,
    }));
  }
```

- `computerUseFor` (1579): `this.adapters[agentType].capabilities.mcpServers`.
- The two `acceptsDeniedTools` (2381, 3757): `capabilities.deniedTools`.
- `discoverExternalSessions` (1630): `const adapterList = Object.values(this.adapters).filter((adapter) => adapter.capabilities.discovery);` (keep the order of the keys: claude, zcode, hermes).
- `backfillSubagentLinks` (1831): `Object.values(this.adapters).filter((adapter) => adapter.readSessionParents && adapter.capabilities.discovery)`.
- `ingestHookEvent` (3264-3267): replace the four names by `(this.agentTypes() as string[]).includes(String(payload.agentType))`.
- `listAgents` (582): read it; it must walk `Object.values(this.adapters)`, not a list of names.

In `schedule.ts`: `agentTypeOrThrow(value: unknown, unattended: readonly string[])` throws `ScheduleValidationError(\`agentType must be one of: ${unattended.join(", ")}\`)`. Find where the schedule store is built (`server.ts` or `orchestrator.ts`) and pass the list `agentTypes().filter((type) => adapter(type).capabilities.unattended)`.

In `server.ts` (1368): `const agentTools = Object.fromEntries(this.orchestrator.agentTypes().map((type) => [type, type]))`. Add the route beside the other GET routes, before the fall-through:

```ts
  if (method === "GET" && pathname === "/api/agents") {
    return json(res, 200, { agents: await orchestrator.agentMatrix() } satisfies AgentsPayload);
  }
```

(`json` stands for the helper the file already uses to answer: read its name at the neighbouring routes.)

- [ ] **Step 6: Give the adapters of tests their capabilities**

- `tests/support/quietServer.ts`: `public readonly capabilities: AgentCapabilities;` built in the constructor from `{ ...DEFAULT_CAPABILITIES, unattended: true, ...overrides }`. `startQuietServer` takes `capabilities?: Partial<AgentCapabilities>` and passes it to both quiet adapters.
- `tests/computer-use-sessions.test.ts` (549) and `tests/task-recap.test.ts` (57): the flags they took become `capabilities: { ...DEFAULT_CAPABILITIES, mcpServers, deniedTools: acceptsMcpServers }`. Adapt their assertions (464, 502) to `new ClaudeAdapter().capabilities.mcpServers`.

- [ ] **Step 7: Run the tests of the daemon and the typecheck**

Run: `cd /Users/anthonybailly/Projects/.sdd-work/wt-thinny-harness && bun run typecheck && cd packages/daemon && bun test`
Expected: 0 error of types; every test green. A slice that crosses 20 s under load is run alone.

### Task 3: The matrix in Réglages > Agents

**Files:**
- Create: `packages/ui/src/components/settings/CapabilityMatrix.tsx`
- Modify: `packages/ui/src/api.ts` (one method), `packages/ui/src/components/settings/AgentsPane.tsx`, `packages/ui/src/i18n.ts`, `packages/ui/src/settingsStrings.ts`, and the stylesheet the settings use
- Test: `packages/ui/tests/capability-matrix.test.tsx` (new)

**Interfaces:**
- Consumes: `AgentsPayload`, `AgentMatrixEntry`, `CAPABILITY_KEYS` (Task 1), `GET /api/agents` (Task 2).
- Produces: `api.getAgents(): Promise<AgentMatrixEntry[]>`; `CapabilityMatrix: React.FC<{ agents: AgentMatrixEntry[]; lang: UiLang }>`; the strings `capDiscovery`, `capResume`, `capStreaming`, `capThinking`, `capApprovals`, `capContextGauge`, `capUsage`, `capMcpServers`, `capDeniedTools`, `capSkills`, `capUnattended`, `capSelfSufficient`, `capYes`, `capNo` (FR and EN), and for the settings `agentMatrixSection` and `agentMatrixDesc` (FR and EN).

- [ ] **Step 1: Write the strings**

| key | en | fr |
|---|---|---|
| capDiscovery | Finds the sessions of its own tool | Trouve les sessions de son propre outil |
| capResume | Continues an earlier session | Reprend une session déjà commencée |
| capStreaming | Streams its answer | Donne le texte de sa réponse au fil de l'eau |
| capThinking | Shows its reasoning | Montre son raisonnement |
| capApprovals | Asks before a sensitive action | Demande avant une action sensible |
| capContextGauge | Reports its context use | Dit l'usage de son contexte |
| capUsage | Reports its tokens | Dit les jetons utilisés |
| capMcpServers | Takes the tools of ThinnyTT | Prend les outils de ThinnyTT |
| capDeniedTools | Honors the tools denied | Respecte les outils refusés |
| capSkills | Loads its own skills | Charge ses propres compétences |
| capUnattended | Runs a scheduled task alone | Lance seule une tâche planifiée |
| capSelfSufficient | Needs no other tool installed | Ne demande aucun autre outil installé |
| capYes | yes | oui |
| capNo | no | non |
| agentMatrixSection | What each agent does | Ce que fait chaque agent |
| agentMatrixDesc | Read from what each adapter declares. A dash is a gate closed, not a promise. | Lu depuis ce que chaque adaptateur déclare. Un tiret est une porte fermée, pas une promesse. |

- [ ] **Step 2: Write the failing test**

Follow the pattern of `packages/ui/tests/settings-byok.test.tsx` for the render.

```tsx
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_CAPABILITIES, type AgentMatrixEntry } from "@thinnytt/shared";
import { CapabilityMatrix } from "../src/components/settings/CapabilityMatrix";

const claude: AgentMatrixEntry = {
  agentType: "claude", installed: true, binaryPath: "/usr/bin/claude", acpAvailable: false, version: "2.1", reason: null,
  capabilities: { ...DEFAULT_CAPABILITIES, streaming: true, mcpServers: true },
};
const hermes: AgentMatrixEntry = {
  agentType: "hermes", installed: false, binaryPath: null, acpAvailable: false, version: null, reason: null,
  capabilities: { ...DEFAULT_CAPABILITIES },
};

describe("the matrix of the capabilities", () => {
  test("one line by capability, a mark where the agent does it, a dash where it does not", () => {
    const html = renderToStaticMarkup(<CapabilityMatrix agents={[claude, hermes]} lang="en" />);
    expect((html.match(/<tr/g) ?? []).length).toBe(13); // the head, then twelve lines
    expect(html).toContain("Streams its answer");
    expect(html).toContain("Needs no other tool installed");
    expect(html).toContain("agent-matrix-missing"); // the agent not installed is named in grey
    expect(html).toContain("agent-matrix-yes");
    expect(html).toContain("agent-matrix-no");
  });

  test("twelve lines even for one agent, in French", () => {
    const html = renderToStaticMarkup(<CapabilityMatrix agents={[claude]} lang="fr" />);
    expect((html.match(/<tr/g) ?? []).length).toBe(13);
    expect(html).toContain("Donne le texte de sa réponse au fil de l'eau");
    expect(html).not.toContain("agent-matrix-missing");
  });
});
```

- [ ] **Step 3: Run it and see it fail**

Run: `cd packages/ui && bun test ./tests/capability-matrix`
Expected: FAIL, the module is not found.

- [ ] **Step 4: Write the component, the strings and the method of the API**

`packages/ui/src/api.ts` (read how the file performs a GET with the token and reuse its helper):

```ts
  async getAgents(): Promise<AgentMatrixEntry[]> {
    const payload = (await this.request("/api/agents")) as AgentsPayload;
    return payload.agents;
  },
```

`CapabilityMatrix.tsx`: a `<table className="agent-matrix">` with a head of the agents' labels (by `AGENT_LABELS`, and under one not installed a line `<span className="agent-matrix-missing">{label}</span>` saying it in the words of the page), then one `<tr>` by key of `CAPABILITY_KEYS`. A cell holds `<span className="agent-matrix-yes" aria-label={yes}>✓</span>` or `<span className="agent-matrix-no" aria-label={no}>-</span>`. The component takes `lang: UiLang` and reads its labels without a context, so it renders on the server as in the test. Styles in the stylesheet the settings already use (read the imports of `AgentsPane.tsx` to find it): flat, borders `1px solid` with the token of the border of the page, cells padded 8 px, no transition, no colour but the tokens of the text and of the success.

In `AgentsPane.tsx`: fetch with `api.getAgents()` in an effect, keep the result in a state, and draw after the group that lists the agents found:

```tsx
      <SettingGroup title={s("agentMatrixSection")} hint={s("agentMatrixDesc")}>
        {matrix.length > 0 ? <CapabilityMatrix agents={matrix} lang={lang} /> : null}
      </SettingGroup>
```

- [ ] **Step 5: Run the tests of the console and the typecheck**

Run: `cd /Users/anthonybailly/Projects/.sdd-work/wt-thinny-harness && bun run typecheck && cd packages/ui && bun test`
Expected: 0 error; every test green, one file more.
