# The tools of ThinnyTT for every agent: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The MCP server of the daemon (Computer Use today) reaches every agent whose protocol can take it: the built-in agent through a client of MCP over stdio, and an ACP agent through `session/new`.

**Architecture:** One channel. The orchestrator already hands the server of the daemon to every adapter whose `capabilities.mcpServers` is true (plan 1). The built-in agent starts that server as a program, lists its tools and calls them over stdio, and wraps each as an `AgentTool`. The adapter ACP writes the servers into the request that opens a session.

**Tech Stack:** Bun 1.2+, TypeScript strict, JSON-RPC 2.0 over stdio (newline-delimited), `bun:test`.

**Spec:** `docs/superpowers/specs/2026-12-24-thinny-agent-design.md`, section « 3. The tools of ThinnyTT for every agent ».

## Global Constraints

- Work in the worktree `/Users/anthonybailly/Projects/.sdd-work/wt-thinny-harness` (branch `feat/thinny-harness`) and nowhere else.
- Code, comments and tests in English. Strict TypeScript, two spaces, double quotes, semicolons. No em dash (U+2014).
- The implementer commits nothing.
- A test never starts the real server of Computer Use nor the helper of the machine: it starts a server written for the test.
- A server started for a turn is closed at the end of the turn, on a cancellation, and on an error.
- Run a test from the folder of its package: `cd packages/daemon && bun test ./tests/<name>`.

---

### Task 1: The client of MCP over stdio

**Files:**
- Create: `packages/daemon/src/thinny-agent/mcp-client.ts`
- Create: `packages/daemon/tests/support/fakeMcpServer.ts` (the server of the tests: run by `bun`, speaking JSON-RPC on its stdio)
- Test: `packages/daemon/tests/thinny-mcp-client.test.ts` (new)

**Interfaces:**
- Consumes: `McpServerSpec { name; command; args }` and `AgentTool`, `AgentToolContext`, `AgentToolResult` (`packages/daemon/src/adapters/types.ts`, `packages/daemon/src/thinny-agent/types.ts`). The shapes the server of the daemon speaks: `packages/daemon/src/computer-use-mcp.ts` (`handleMcpMessage`, 79-114).
- Produces:

```ts
export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpCallOutcome {
  /** The text the tool answered, joined. */
  text: string;
  /** True when the tool answered with `isError`. */
  isError: boolean;
}

export interface McpClientOptions {
  /** Ends the waits and closes the server when it fires. */
  signal?: AbortSignal;
  /** The limit of a request, in milliseconds. 30000 by default. */
  timeoutMs?: number;
}

export class StdioMcpClient {
  /** Starts the server, shakes hands with it and lists its tools. */
  static async start(spec: McpServerSpec, options?: McpClientOptions): Promise<StdioMcpClient>;
  readonly tools: readonly McpToolDefinition[];
  callTool(name: string, args: Record<string, unknown>): Promise<McpCallOutcome>;
  close(): Promise<void>;
}

/** The name a tool of a server takes for the model: `mcp__<server>__<tool>`, as Claude Code writes it. */
export function mcpToolName(server: string, tool: string): string;

/** The tools of a client wrapped for the loop. `decide` is always `run`: the server says what it refuses. */
export function mcpToolsOf(server: string, client: StdioMcpClient): AgentTool[];
```

- [ ] **Step 1: Write the server of the tests**

`tests/support/fakeMcpServer.ts`: reads its stdin line by line; answers `initialize` with `{ protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "fake-mcp", version: "1.0.0" } }`; ignores `notifications/initialized`; answers `tools/list` with three tools: `echo` (`{ text: string }`, answers the text back), `fail` (answers `{ content: [{ type: "text", text: "broken" }], isError: true }`) and `slow` (waits 5 s, then answers `late`); answers `tools/call` with `{ content: [{ type: "text", text }] }`; answers an unknown method with an error `-32601`. A marker given as its first argument is never used by the server: it lets a test find its process.

- [ ] **Step 2: Write the failing test**

| case | expected |
|---|---|
| `StdioMcpClient.start({ name: "fake", command: process.execPath, args: [join(import.meta.dir, "support", "fakeMcpServer.ts")] })` | `tools` holds `echo`, `fail`, `slow` with their schemas |
| `callTool("echo", { text: "hi" })` | `{ text: "hi", isError: false }` |
| `callTool("fail", {})` | `{ text: "broken", isError: true }` |
| `callTool("nope", {})` | rejects with an error naming the method or the tool |
| `close()`, then `pgrep -f fakeMcpServer` with a marker in the args | no process left |
| a `signal` aborted after the start | `close()` ran by itself: the process is gone |
| `callTool("slow", {})` with `timeoutMs: 200` | rejects, saying it waited 0.2 s |
| a server whose program does not exist | `start` rejects with an error naming the program |
| `mcpToolName("thinnytt", "computer_screenshot")` | `mcp__thinnytt__computer_screenshot` |
| `mcpToolsOf("fake", client)` | three tools `mcp__fake__echo`, `mcp__fake__fail`, `mcp__fake__slow`; `decide` is `run`; `run` of `echo` gives `{ ok: true, output: "hi" }`; `run` of `fail` gives `ok: false` with `broken` |

- [ ] **Step 3: Run it and see it fail**

- [ ] **Step 4: Implement**

- `Bun.spawn([spec.command, ...spec.args], { stdin: "pipe", stdout: "pipe", stderr: "pipe" })`; a line of stdout is one message of JSON-RPC 2.0 (`jsonrpc: "2.0"`, `id`, `result` or `error`); the stderr is read and dropped (or kept for the error of a start that fails); the requests wait on a map of pending ids; `initialize`, then the notification `notifications/initialized`, then `tools/list`. Read `handleMcpMessage` in `computer-use-mcp.ts` for the version and the shapes it answers, and speak the same.
- The environment of the server: `shellEnvironment(process.env)` of `command-policy.ts` (plan 2), so that no key reaches it either.
- `close()`: `stdin.end()`, then `SIGTERM`, then `SIGKILL` two seconds later if it still stands.

### Task 2: The built-in agent takes the servers of its turn

**Files:**
- Modify: `packages/daemon/src/adapters/thinny.ts` (the turn)
- Test: `packages/daemon/tests/thinny-adapter-mcp.test.ts` (new)

**Interfaces:**
- Consumes: `StdioMcpClient`, `mcpToolsOf` (Task 1); `StartTurnOptions.mcpServers` (plan 1 gives it to the adapter once its `capabilities.mcpServers` is true).
- Produces: `capabilities.mcpServers` is `true` on the adapter of the built-in agent from this task on (it was `false` in plan 2: a capability is declared the day it works), and nothing new outside the adapter. The expected value in `tests/thinny-adapter.test.ts` is updated with it.

- [ ] **Step 1: Write the failing test**

With a `ScriptedModel` (as `tests/thinny-loop.test.ts` builds it) through `createClient`, and `mcpServers: [{ name: "fake", command: process.execPath, args: [<the server of the tests>, "marker-<unique>"] }]`:

| case | expected |
|---|---|
| the first request of the turn | carries `mcp__fake__echo` among its tools, beside the seven of the agent |
| a reply that calls `mcp__fake__echo` with `{ text: "ping" }` | the model's next request holds the result `ping`; the `tool_call` event names `mcp__fake__echo` |
| the end of the turn | no process of the server is left |
| a turn cancelled while a tool of the server runs (`slow`) | the result is `cancelled`, and no process is left |
| `mcpServers: []` or absent | no tool `mcp__` in the request, and no process started |
| a server that cannot start (a program that does not exist) | the turn goes on with the seven tools, and a `tool_result` event says the server could not start |
| `deniedTools` naming `mcp__fake__echo` | the request does not carry it |

- [ ] **Step 2: Run it and see it fail**

- [ ] **Step 3: Implement**

In the turn of the adapter: before `runAgentTurn`, for each server of `opts.mcpServers`, `StdioMcpClient.start(spec, { signal: controller.signal })` (a failure is caught: noted, and the turn goes on); the tools of `mcpToolsOf(spec.name, client)` are appended to the list; in a `finally`, every client is closed.

### Task 3: The adapter ACP hands the servers over

**Files:**
- Modify: `packages/daemon/src/adapters/acp-client.ts:196-212` (`newSession`, `loadSession`), `packages/daemon/src/adapters/acp.ts` (the turn: pass `opts.mcpServers`; the capabilities)
- Test: `packages/daemon/tests/acp-mcp-servers.test.ts` (new, or the file of the tests of the adapter ACP extended)

**Interfaces:**
- Consumes: `McpServerSpec` (name, command, args).
- Produces: the servers of a turn written in `session/new` and `session/load` as `{ name, command, args }` (the shape `StdioMcpServer` of the protocol ACP).

- [ ] **Step 1: Write the failing test**

With the fake agent ACP the tests of the adapter already use (read `tests/` for it; it records the requests it receives), a turn started with `mcpServers: [{ name: "thinnytt", command: "/bin/echo", args: ["--socket", "/tmp/x.sock"] }]`:

| case | expected |
|---|---|
| the request `session/new` | carries `mcpServers: [{ name: "thinnytt", command: "/bin/echo", args: ["--socket", "/tmp/x.sock"] }]` |
| a turn on a session known | the request `session/load` carries the same |
| a turn with no server | `mcpServers: []`, as today |
| `new AcpAgentAdapter(...).capabilities.mcpServers` | `true` |

- [ ] **Step 2: Run it and see it fail**

- [ ] **Step 3: Implement**

In `acp.ts`, where `newSession(cwd)` and `loadSession(id, cwd)` are called: pass `(opts.mcpServers ?? []).map((server) => ({ name: server.name, command: server.command, args: [...server.args] }))`. Set `mcpServers: true` in the capabilities of the adapter, and update the expected value in `tests/agent-capabilities.test.ts`.

### Task 4: ZCode: read what its bridge takes (the controller)

- [ ] **Step 1:** Start `zcode-acp-server` (the candidates of path are in `zcode.ts:259-265`), send `initialize`, and read `agentCapabilities`: a field `mcpCapabilities` says the agent takes servers of MCP. No session is opened.
- [ ] **Step 2:** If it takes them: Task 3 is repeated for the ACP path of `zcode.ts` and its `mcpServers` is true. If not: it stays false, and the report says so with the answer read.
