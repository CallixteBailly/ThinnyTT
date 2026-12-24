# The knowledge of each tool behind its adapter: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** No file outside `adapters/` names a folder of a tool to decide a feature: the models, the folders of skills and the files of credentials of each tool come from its adapter, and a test keeps it so.

**Architecture:** Three optional methods on `AgentAdapter` (`localModels`, `skillRoots`, `credentialFiles`), each implemented by the adapters whose tool has the thing. The catalogue of models, the skills and the classifier of commands ask the adapters through the orchestrator. A guard test refuses a private folder named outside `adapters/`, with two named exceptions.

**Tech Stack:** Bun 1.2+, TypeScript strict, `bun:test`.

**Spec:** `docs/superpowers/specs/2026-12-24-thinny-agent-design.md`, section « 4. The knowledge of the tools behind the adapters ».

## Global Constraints

- Work in the worktree `/Users/anthonybailly/Projects/.sdd-work/wt-thinny-harness` (branch `feat/thinny-harness`) and nowhere else.
- Code, comments and tests in English. Strict TypeScript, two spaces, double quotes, semicolons. No em dash (U+2014).
- The implementer commits nothing.
- Read only model identifiers from the settings of a tool, never a token nor a key (the rule already written in `models-catalog.ts:57`).
- Run a test from the folder of its package: `cd packages/daemon && bun test ./tests/<name>`.
- The named exceptions of the guard: `harness-inventory.ts` (the inventory lists the folders of every tool: its function) and `project-report.ts` (its list of folders a report of a project ignores). Both carry a comment saying so.

---

### Task 1: The models of each tool come from its adapter

**Files:**
- Modify: `packages/daemon/src/adapters/types.ts` (one optional method), `claude.ts`, `zcode.ts`, `hermes.ts` (the three readers moved), `models-catalog.ts` (it reads no file of a tool), `server.ts` (`GET /api/models`), `orchestrator.ts` (one small public method)
- Test: `packages/daemon/tests/agent-knowledge.test.ts` (new)

**Interfaces:**
- Consumes: `buildModelsCatalog(assistantKeySaved, builtinModels)` (plan 2).
- Produces:
  - `AgentAdapter.localModels?(): string[]`: the model ids the tool keeps in its own settings, its default first; empty when it keeps none or is not installed.
  - `buildModelsCatalog(input: { assistantKeySaved: boolean; builtinModels: readonly string[]; agents: readonly Pick<AgentAdapter, "agentType" | "localModels">[] }): ModelsCatalogPayload`, where `claudeLocal`, `zcodeLocal` and `hermesLocal` are `localModels()` of the agent of that type (empty when the list holds none).
  - `ThinnyOrchestrator.adaptersForCatalog(): AgentAdapter[]`.

- [ ] **Step 1: Write the failing test**

| case | expected |
|---|---|
| a folder of a false home with `.claude/settings.json` holding `{"model":"m1","env":{"ANTHROPIC_DEFAULT_SONNET_MODEL":"m2"}}` | `new ClaudeAdapter({ home, ... }).localModels()` gives `["m1", "m2"]` |
| the same for `.zcode/v2/config.json` (`{"defaultModel":"z1","providers":{"a":{"models":[{"id":"z2"}]}}}`) | `["z1", "z2"]` |
| the same for `.hermes/config.yaml` (`model:` then `  default: h1`) | `["h1"]` |
| `buildModelsCatalog({ assistantKeySaved: false, builtinModels: ["b1"], agents: [{ agentType: "claude", localModels: () => ["c1"] }] })` | `agents.claude` starts with `c1`; `agents.thinny` is `["b1"]`; `providers.anthropic` holds `c1`; `providers.auto` holds `c1` |
| `models-catalog.ts` | contains none of the strings `".claude"`, `".zcode"`, `".hermes"` |

- [ ] **Step 2: Run it and see it fail**

- [ ] **Step 3: Implement**

- Move `readClaudeLocalModels`, `readZCodeLocalModels` and `readHermesLocalModels` from `models-catalog.ts` into the adapter of their tool, as `public localModels(): string[]`. Each adapter already has a way to be told where the home is, or reads `homedir()`: give the three a `home?: string` in their options (the default `homedir()`), which their tests fill.
- `models-catalog.ts` takes the list of agents and reads nothing on the disk.
- `server.ts` at `GET /api/models`: `buildModelsCatalog({ assistantKeySaved: await secrets.saved(), builtinModels, agents: orchestrator.adaptersForCatalog() })`, with `adaptersForCatalog()` giving `Object.values(this.adapters).filter(Boolean)`.

### Task 2: The folders of skills come from the adapters

**Files:**
- Modify: `packages/daemon/src/adapters/types.ts`, `claude.ts`, `zcode.ts`, `packages/daemon/src/skills.ts`, `packages/daemon/src/orchestrator.ts` (where `discoverSkills` is called)
- Test: `packages/daemon/tests/agent-knowledge.test.ts` (extend)

**Interfaces:**
- Produces:
  - `AgentAdapter.skillRoots?(cwd: string, home: string): AgentSkillRoot[]` with `AgentSkillRoot { origin: "project" | "user"; scope: string; dir: string }` (the `SkillRoot` of `skills.ts`, exported as `AgentSkillRoot`).
  - `discoverSkills(cwd: string | null, home: string | null, agentRoots: readonly AgentSkillRoot[] = [])`: the roots `.agents/skills` (the folder every tool reads) stay in the file; those of a tool come from the adapters.

- [ ] **Step 1: Write the failing test**

| case | expected |
|---|---|
| `ClaudeAdapter.skillRoots?.(cwd, home)` | `[{ origin: "project", scope: "claude", dir: join(cwd, ".claude", "skills") }, { origin: "user", scope: "claude", dir: join(home, ".claude", "skills") }]` |
| `ZCodeAdapter.skillRoots?.(cwd, home)` | `[{ origin: "user", scope: "zcode", dir: join(home, ".zcode", "skills") }]` |
| `HermesAdapter.skillRoots` | undefined |
| `discoverSkills(cwd, home)` with a skill in `.agents/skills` | found |
| `discoverSkills(cwd, home, claudeRoots)` with a skill in `.claude/skills` of the project | found; without the third argument, not found |
| `skills.ts` | contains none of the strings `".claude"`, `".zcode"` |

- [ ] **Step 2: Run it and see it fail**

- [ ] **Step 3: Implement**

- In `skills.ts`: `skillRoots` keeps the two `.agents` roots only; the third parameter is appended (the roots of a project before those of the home, so a skill of the project hides one of the user with the same name, as today).
- Every call of `discoverSkills(cwd, home)` in `orchestrator.ts` passes `this.agentSkillRoots(cwd, home)`, a private method that flattens `skillRoots?.(cwd, home)` of `Object.values(this.adapters)`.

### Task 3: The files of credentials come from the adapters

**Files:**
- Modify: `packages/daemon/src/adapters/types.ts`, `claude.ts`, `zcode.ts`, `hermes.ts`, `thinny.ts` (an option), `packages/daemon/src/thinny-agent/command-policy.ts` (`isSecretPath` takes the list), `packages/daemon/src/thinny-agent/tools/files.ts` and `tools/shell.ts` (they take the list), `packages/daemon/src/orchestrator.ts` (it gives the list)
- Test: `packages/daemon/tests/agent-knowledge.test.ts` (extend); `tests/thinny-command-policy.test.ts` (adapt the cases of the files of the agents)

**Interfaces:**
- Produces:
  - `AgentAdapter.credentialFiles?(home: string): string[]`: the absolute paths of the files where its tool keeps a key or a token.
  - `isSecretPath(absolutePath: string, home: string, credentialFiles: readonly string[] = []): { secret: boolean; reason: string }`: the generic secrets stay in the function; the files of the tools come from the list.
  - `classifyCommand(command, workspace, home?, credentialFiles?)`.
  - `createFileTools(options: { credentialFiles?: readonly string[] } = {})`, `createShellTool({ approvals, env?, credentialFiles? })`.
  - `ThinnyAdapterOptions.credentialFiles?: () => string[]`.
  - `ThinnyOrchestrator.credentialFilesOfAgents(): string[]`: the flattening of `credentialFiles?.(homedir())` over its adapters.

- [ ] **Step 1: Write the failing test**

| case | expected |
|---|---|
| `ClaudeAdapter.credentialFiles?.(home)` | `[join(home, ".claude.json"), join(home, ".claude", ".credentials.json")]` |
| `ZCodeAdapter.credentialFiles?.(home)` | `[join(home, ".zcode", "v2", "config.json")]` |
| `HermesAdapter.credentialFiles?.(home)` | `[join(home, ".hermes", "config.yaml"), join(home, ".hermes", ".env")]` |
| `isSecretPath(join(home, ".zcode", "v2", "config.json"), home)` with an empty list | `secret: false` |
| the same with the list of ZCode | `secret: true` |
| `isSecretPath(join(home, ".ssh", "id_ed25519"), home)` with an empty list | `secret: true` (the generic secrets stay) |
| `command-policy.ts` | contains none of the strings `".zcode"`, `".hermes"`, `".claude"` |

- [ ] **Step 2: Run it and see it fail**

- [ ] **Step 3: Implement**

- The list of the files of the agents leaves `isSecretPath` and goes into the three adapters.
- The orchestrator gives `credentialFiles: () => this.credentialFilesOfAgents()` to the built-in adapter; the adapter passes the list to `createFileTools` and `createShellTool` at each turn.

### Task 4: The guard

**Files:**
- Test: `packages/daemon/tests/agent-knowledge.test.ts` (extend)

- [ ] **Step 1: Write the test**

```ts
test("no file outside adapters/ names the private folder of a tool", () => {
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
```

- [ ] **Step 2: Run it until green, then the typecheck and the whole suite**

Run: `cd /Users/anthonybailly/Projects/.sdd-work/wt-thinny-harness && bun run typecheck && cd packages/daemon && bun test`
Expected: 0 error; every test green.
