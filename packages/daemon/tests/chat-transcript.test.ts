import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentAvailability, AgentType, ServerEvent, SessionMessage, TurnUsage } from "@thinnytt/shared";
import { DEFAULT_CAPABILITIES, MAX_GOAL_ROUNDS, type AgentCapabilities } from "@thinnytt/shared";
import { parseAcpUpdate } from "../src/adapters/acp-client";
import { ClaudeAdapter } from "../src/adapters/claude";
import {
  applyAgentLine,
  buildToolCallEvent,
  buildToolResultEvent,
  classifyAgentLine,
  createLegacyToolState,
  extractToolFilePaths,
  parseTurnUsage,
  type AgentAdapter,
  type StartTurnOptions,
  type TurnHandle,
  type TurnMessageEvent,
  type TurnResult,
} from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { isGoalReached, normalizeGoalMaxRounds, normalizeGoalObjective } from "../src/harness";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { isSpecialistNote, withoutSpecialistNotes } from "./support/brief";

/** Adapter whose stream is driven by the test: reasoning, text and tool events in any order. */
class ScriptedChatAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES };
  private callbacks: StartTurnOptions["callbacks"] | null = null;
  private finishFn: ((result: TurnResult) => void) | null = null;

  constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect(): Promise<AgentAvailability> {
    return {
      agentType: this.agentType,
      installed: true,
      binaryPath: `/mock/${this.agentType}`,
      acpAvailable: false,
      version: "1.0.0",
    };
  }

  public async discoverSessions() {
    return [];
  }

  public pushDelta(delta: string): void {
    this.callbacks?.onDelta?.(delta);
  }

  public pushThinking(delta: string): void {
    this.callbacks?.onThinkingDelta?.(delta);
  }

  public pushMessage(msg: TurnMessageEvent): void {
    this.callbacks?.onMessage?.(msg);
  }

  public pushUsage(usage: TurnUsage): void {
    this.callbacks?.onUsage?.(usage);
  }

  public completeTurn(result: TurnResult): void {
    this.finishFn?.(result);
  }

  public startOrContinueTurn(opts: StartTurnOptions): {
    handle: TurnHandle;
    resultPromise: Promise<TurnResult>;
  } {
    this.callbacks = opts.callbacks;
    const resultPromise = new Promise<TurnResult>((resolve) => {
      this.finishFn = resolve;
    });
    return {
      handle: {
        cancel: async () => {
          this.finishFn?.({
            ok: false,
            cancelled: true,
            nativeSessionId: opts.nativeSessionId,
            outputText: "",
            summary: "Cancelled",
          });
        },
      },
      resultPromise,
    };
  }
}

/** The other agents are scripted too: a real one is asked its version at every start of the orchestrator. */
function scriptedAdapters(
  primary: AgentType,
  adapter: ScriptedChatAdapter,
): Partial<Record<AgentType, AgentAdapter>> {
  const others = (["claude", "zcode", "hermes", "acp"] as AgentType[])
    .filter((agentType) => agentType !== primary)
    .map((agentType) => [agentType, new ScriptedChatAdapter(agentType)] as const);
  return Object.fromEntries([[primary, adapter], ...others]);
}

let orchestrator: ThinnyOrchestrator | null = null;
const tempDirs: string[] = [];

afterEach(async () => {
  if (orchestrator) {
    await orchestrator.shutdown();
    orchestrator = null;
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function summary(msg: SessionMessage): string {
  const parts: string[] = [msg.role, msg.kind ?? "text"];
  if (msg.toolName) parts.push(msg.toolName);
  if (msg.toolStatus) parts.push(msg.toolStatus);
  return parts.join("/");
}

describe("Session chat transcript ordering (thinking, text, tools, errors)", () => {
  test("writes reasoning, answer segments and tool cards in the order the agent produced them", async () => {
    const adapter = new ScriptedChatAdapter("claude");
    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, adapters: scriptedAdapters("claude", adapter) });
    await orchestrator.init();

    const messageEvents: SessionMessage[] = [];
    const thinkingDeltas: string[] = [];
    const resets: string[] = [];
    orchestrator.onEvent((ev: ServerEvent) => {
      if (ev.type === "session.message") messageEvents.push(ev.payload);
      if (ev.type === "session.stream_delta" && ev.payload.kind === "thinking" && !ev.payload.reset && !ev.payload.done) {
        thinkingDeltas.push(ev.payload.delta);
      }
      if (ev.type === "session.stream_delta" && ev.payload.reset) {
        resets.push(ev.payload.kind ?? "text");
      }
    });

    const created = await orchestrator.createSession({
      cwd: "/tmp/chat-demo",
      agentType: "claude",
      prompt: "Fix the failing test",
    });

    adapter.pushThinking("Let me look ");
    adapter.pushThinking("at the config.");
    adapter.pushDelta("I will read ");
    adapter.pushDelta("the config.");
    adapter.pushMessage(
      buildToolCallEvent({ toolName: "Read", toolInput: { file_path: "src/config.ts" }, toolCallId: "t1" }),
    );
    adapter.pushMessage(
      buildToolResultEvent({ toolName: "Read", toolCallId: "t1", output: "export const x = 1;", isError: false }),
    );
    adapter.pushDelta("Now running the tests.");
    adapter.pushMessage(
      buildToolCallEvent({ toolName: "Bash", toolInput: { command: "npm test" }, toolCallId: "t2" }),
    );
    adapter.pushMessage(
      buildToolResultEvent({ toolName: "Bash", toolCallId: "t2", output: "Error: 1 test failed", isError: true }),
    );
    adapter.pushDelta("The tests failed.");
    // A second reasoning block between two answers keeps them as two separate messages.
    adapter.pushThinking("Trying a fix.");
    adapter.pushDelta("Patching now.");
    adapter.pushMessage(
      buildToolCallEvent({ toolName: "Edit", toolInput: { file_path: "src/app.ts" }, toolCallId: "t3" }),
    );

    // While the turn runs the two finished tools already show their outcome and the third is live.
    const live = db.listMessages(created.session.id);
    expect(live.find((m) => m.toolCallId === "t1")?.toolStatus).toBe("success");
    expect(live.find((m) => m.toolCallId === "t2")?.toolStatus).toBe("failed");
    expect(live.find((m) => m.toolCallId === "t3")?.toolStatus).toBe("running");
    expect(thinkingDeltas.join("")).toBe("Let me look at the config.Trying a fix.");

    adapter.completeTurn({
      ok: false,
      nativeSessionId: "c-chat-1",
      outputText: "",
      summary: "Error: Claude exited with code 1",
      error: "Claude exited with code 1",
    });
    await created.turnPromise!;

    const messages = withoutSpecialistNotes(db.listMessages(created.session.id));
    expect(messages.map(summary)).toEqual([
      "user/text",
      "assistant/thinking",
      "assistant/text",
      "tool/tool_call/Read/success",
      "assistant/text",
      "tool/tool_call/Bash/failed",
      "assistant/text",
      "assistant/thinking",
      "assistant/text",
      "tool/tool_call/Edit/failed",
      "system/error",
    ]);

    expect(messages[1]!.content).toBe("Let me look at the config.");
    expect(messages[2]!.content).toBe("I will read the config.");
    expect(messages[3]).toMatchObject({
      toolStatus: "success",
      toolOutput: "export const x = 1;",
      toolCallId: "t1",
      filePaths: ["src/config.ts"],
    });
    expect(messages[5]).toMatchObject({ toolStatus: "failed", toolOutput: "Error: 1 test failed" });
    expect(messages[6]!.content).toBe("The tests failed.");
    expect(messages[7]!.content).toBe("Trying a fix.");
    expect(messages[8]!.content).toBe("Patching now.");
    expect(messages[9]).toMatchObject({
      toolStatus: "failed",
      toolInput: JSON.stringify({ file_path: "src/app.ts" }, null, 2),
      filePaths: ["src/app.ts"],
    });
    expect(messages[9]!.toolOutput).toContain("No result received");
    expect(messages[10]).toMatchObject({ role: "system", kind: "error", content: "Claude exited with code 1" });

    // A call and its result are one card: the second event reuses the id of the first.
    const readEvents = messageEvents.filter((m) => m.toolCallId === "t1");
    expect(readEvents.length).toBe(2);
    expect(new Set(readEvents.map((m) => m.id)).size).toBe(1);
    // Every persisted segment cleared its live buffer so nothing is shown twice.
    expect(resets).toContain("thinking");
    expect(resets.filter((kind) => kind === "text").length).toBe(4);
    expect(new Set(messages.map((m) => m.id)).size).toBe(messages.length);
  });

  test("measures how long a reasoning block and a tool call lasted", async () => {
    const adapter = new ScriptedChatAdapter("claude");
    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, adapters: scriptedAdapters("claude", adapter) });
    await orchestrator.init();

    const created = await orchestrator.createSession({
      cwd: "/tmp/chat-demo",
      agentType: "claude",
      prompt: "Take your time",
    });

    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    adapter.pushThinking("First thought.");
    await wait(40);
    // The answer text closes the reasoning block: its length is known from then on.
    adapter.pushDelta("Answer.");
    adapter.pushMessage(buildToolCallEvent({ toolName: "Bash", toolInput: { command: "sleep 0" }, toolCallId: "slow" }));
    await wait(40);
    adapter.pushMessage(buildToolResultEvent({ toolCallId: "slow", output: "done", isError: false }));
    // A call that never returns is closed with its elapsed time when the turn ends.
    adapter.pushMessage(buildToolCallEvent({ toolName: "Read", toolInput: { file_path: "a.ts" }, toolCallId: "dangling" }));
    await wait(20);

    adapter.completeTurn({ ok: true, nativeSessionId: "c-chat-timing", outputText: "Answer.", summary: "Done" });
    await created.turnPromise!;

    const stored = db.listMessages(created.session.id);
    const reasoning = stored.find((m) => m.kind === "thinking");
    const slow = stored.find((m) => m.toolCallId === "slow");
    const dangling = stored.find((m) => m.toolCallId === "dangling");
    expect(reasoning?.durationMs).toBeGreaterThanOrEqual(30);
    expect(slow?.durationMs).toBeGreaterThanOrEqual(30);
    expect(slow?.toolStatus).toBe("success");
    expect(dangling?.durationMs).toBeGreaterThanOrEqual(15);
    expect(dangling?.toolStatus).toBe("failed");
    // Plain answer text carries no duration.
    expect(stored.find((m) => m.role === "assistant" && !m.kind)?.durationMs).toBeUndefined();
  });

  test("keeps a long tool output whole and points the card at it", async () => {
    const adapter = new ScriptedChatAdapter("claude");
    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, adapters: scriptedAdapters("claude", adapter) });
    await orchestrator.init();
    const created = await orchestrator.createSession({ cwd: "/tmp/chat-demo", agentType: "claude", prompt: "Run the tests" });

    const log = "line\n".repeat(2000);
    adapter.pushMessage(buildToolCallEvent({ toolName: "Bash", toolInput: { command: "npm test" }, toolCallId: "long" }));
    adapter.pushMessage(buildToolResultEvent({ toolCallId: "long", output: log, isError: false }));
    // A result without a call of its own becomes its own card; a short one has nothing to keep.
    adapter.pushMessage(buildToolResultEvent({ toolCallId: null, toolName: "Read", output: "short", isError: false }));

    adapter.completeTurn({ ok: true, nativeSessionId: "c-spill", outputText: "Done", summary: "Done" });
    await created.turnPromise!;

    const messages = withoutSpecialistNotes(db.listMessages(created.session.id));
    const long = messages.find((m) => m.toolCallId === "long");
    expect(long?.toolOutput?.length).toBeLessThan(1500);
    expect(long?.spillBytes).toBe(Buffer.byteLength(log.trim()));
    expect(db.getSpill(created.session.id, long!.spillId!)?.content).toBe(log.trim());
    const short = messages.find((m) => m.toolName === "Read");
    expect(short?.toolOutput).toBe("short");
    expect(short?.spillId).toBeUndefined();
  });

  test("records the usage a turn reports and invents none otherwise", async () => {
    const adapter = new ScriptedChatAdapter("claude");
    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, adapters: scriptedAdapters("claude", adapter) });
    await orchestrator.init();

    const measured = await orchestrator.createSession({ cwd: "/tmp/chat-demo", agentType: "claude", prompt: "Look around" });
    adapter.pushUsage({ inputTokens: 1200, outputTokens: 300, cacheReadTokens: 8000, cacheWriteTokens: 400, costUsd: 0.01, model: "claude-sonnet-4-6" });
    adapter.completeTurn({ ok: true, nativeSessionId: "c-usage", outputText: "Done", summary: "Done" });
    await measured.turnPromise!;
    expect(db.listTurnUsage(measured.session.id)).toMatchObject([
      { inputTokens: 1200, outputTokens: 300, cacheReadTokens: 8000, cacheWriteTokens: 400, costUsd: 0.01, model: "claude-sonnet-4-6" },
    ]);

    const silent = await orchestrator.createSession({ cwd: "/tmp/chat-demo", agentType: "claude", prompt: "No usage here" });
    adapter.completeTurn({ ok: true, nativeSessionId: "c-silent", outputText: "Done", summary: "Done" });
    await silent.turnPromise!;
    expect(db.listTurnUsage(silent.session.id)).toEqual([]);
  });

  test("stores a late answer for agents that do not stream, as an error block when it is the failure", async () => {
    const adapter = new ScriptedChatAdapter("zcode");
    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, adapters: scriptedAdapters("zcode", adapter) });
    await orchestrator.init();

    const ok = await orchestrator.createSession({ cwd: "/tmp/chat-demo", agentType: "zcode", prompt: "Say hi" });
    adapter.completeTurn({ ok: true, nativeSessionId: "z1", outputText: "Hello there.", summary: "Hello there." });
    await ok.turnPromise!;
    const okMessages = withoutSpecialistNotes(db.listMessages(ok.session.id));
    expect(okMessages.map(summary)).toEqual(["user/text", "assistant/text"]);
    expect(okMessages[1]!.content).toBe("Hello there.");

    const failing = await orchestrator.createSession({
      cwd: "/tmp/chat-demo",
      agentType: "zcode",
      prompt: "Do something impossible",
    });
    adapter.completeTurn({
      ok: false,
      nativeSessionId: "z2",
      outputText: "Credit balance is too low",
      summary: "Error: Credit balance is too low",
      error: "Credit balance is too low",
    });
    await failing.turnPromise!;
    const failedMessages = withoutSpecialistNotes(db.listMessages(failing.session.id));
    expect(failedMessages.map(summary)).toEqual(["user/text", "assistant/error"]);
    expect(failedMessages[1]!.content).toBe("Credit balance is too low");
    expect(db.getSession(failing.session.id)!.status).toBe("error");
  });

  test("marks a tool that never returned as failed when the turn is cancelled", async () => {
    const adapter = new ScriptedChatAdapter("claude");
    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, adapters: scriptedAdapters("claude", adapter) });
    await orchestrator.init();

    const created = await orchestrator.createSession({ cwd: "/tmp/chat-demo", agentType: "claude", prompt: "Long job" });
    adapter.pushDelta("Starting.");
    adapter.pushMessage(buildToolCallEvent({ toolName: "Bash", toolInput: { command: "sleep 100" }, toolCallId: "t9" }));
    adapter.completeTurn({
      ok: false,
      cancelled: true,
      nativeSessionId: "c-cancel",
      outputText: "",
      summary: "Cancelled",
    });
    await created.turnPromise!;

    const messages = withoutSpecialistNotes(db.listMessages(created.session.id));
    expect(messages.map(summary)).toEqual(["user/text", "assistant/text", "tool/tool_call/Bash/failed"]);
    expect(messages[2]!.toolOutput).toContain("Cancelled");
    // A cancelled turn is not a failure: no error block is added.
    expect(messages.some((m) => m.kind === "error")).toBe(false);
  });
});

describe("Tool metadata helpers", () => {
  test("extracts the files a tool touched and ignores search scopes", () => {
    expect(extractToolFilePaths("Read", { file_path: "/abs/path/src/a.ts" })).toEqual(["/abs/path/src/a.ts"]);
    expect(extractToolFilePaths("Edit", { file_path: "src/b.tsx", old_string: "a", new_string: "b" })).toEqual(["src/b.tsx"]);
    expect(extractToolFilePaths("str_replace_editor", { command: "create", path: "lib/new.py" })).toEqual(["lib/new.py"]);
    expect(extractToolFilePaths("Grep", { pattern: "foo", path: "src/" })).toEqual([]);
    expect(extractToolFilePaths("Bash", { command: "cat src/a.ts", description: "show" })).toEqual([]);
    expect(extractToolFilePaths("WebFetch", { url: "https://example.com/a.ts", prompt: "x" })).toEqual([]);
    expect(
      extractToolFilePaths("apply_patch", {
        patch: "*** Begin Patch\n*** Update File: packages/ui/src/App.tsx\n@@\n-a\n+b\n*** Add File: docs/new.md\n*** End Patch",
      }),
    ).toEqual(["packages/ui/src/App.tsx", "docs/new.md"]);
    expect(extractToolFilePaths("Task", { description: "review", subagent_type: "Explore" })).toEqual([]);
    // Two keys naming the same file are reported once.
    expect(extractToolFilePaths("Read", { file_path: "src/a.ts", path: "src/a.ts" })).toEqual(["src/a.ts"]);
  });

  test("resolves transcript file links only inside the session directory", async () => {
    const adapter = new ScriptedChatAdapter("claude");
    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, adapters: scriptedAdapters("claude", adapter) });
    await orchestrator.init();
    const projectDir = mkdtempSync(join(tmpdir(), "thinny-reveal-"));
    tempDirs.push(projectDir);
    mkdirSync(join(projectDir, "src"), { recursive: true });
    writeFileSync(join(projectDir, "src", "a.ts"), "export {};");
    const created = await orchestrator.createSession({ cwd: projectDir, agentType: "claude", prompt: "work" });
    adapter.completeTurn({ ok: true, nativeSessionId: null, outputText: "", summary: "ok" });
    await created.turnPromise!;

    const core = orchestrator as unknown as {
      resolveSessionPath(id: string, rawPath: string): { path: string; existed: boolean } | null;
    };
    // macOS temp folders live behind a /var -> /private/var symlink: links resolve to the real path.
    const realProjectDir = realpathSync(projectDir);
    expect(core.resolveSessionPath(created.session.id, "`src/a.ts`")).toEqual({
      path: join(realProjectDir, "src", "a.ts"),
      existed: true,
    });
    // Sentence punctuation around a path is ignored.
    expect(core.resolveSessionPath(created.session.id, "src/a.ts.")).toMatchObject({ existed: true });
    // A deleted file falls back to its nearest existing folder, still inside the project.
    expect(core.resolveSessionPath(created.session.id, "src/gone.ts")).toEqual({
      path: join(realProjectDir, "src"),
      existed: false,
    });
    expect(core.resolveSessionPath("missing-session", "src/a.ts")).toBeNull();

    for (const outside of ["../../etc/hosts", "/etc/hosts", "https://example.com/x.ts", "", "a\nb"]) {
      expect(() => core.resolveSessionPath(created.session.id, outside)).toThrow();
    }
  });

  test("builds a running call and a result that share the tool call id", () => {
    const call = buildToolCallEvent({ toolName: "Write", toolInput: { file_path: "out.txt", content: "x" }, toolCallId: "call_1" });
    expect(call).toMatchObject({
      role: "tool",
      kind: "tool_call",
      toolStatus: "running",
      toolCallId: "call_1",
      filePaths: ["out.txt"],
    });
    expect(call.toolInput).toBe(JSON.stringify({ file_path: "out.txt", content: "x" }, null, 2));

    const result = buildToolResultEvent({ toolName: "Write", toolCallId: "call_1", output: ["plain", { text: "rich" }], isError: true });
    expect(result).toMatchObject({ kind: "tool_result", toolStatus: "failed", toolOutput: "plain\nrich", toolCallId: "call_1" });
  });

  test("truncates very long tool output while keeping both ends", () => {
    const long = `${"a".repeat(5000)}END`;
    const result = buildToolResultEvent({ toolCallId: "x", output: long });
    expect(result.toolOutput!.length).toBeLessThan(1300);
    expect(result.toolOutput!.startsWith("aaaa")).toBe(true);
    expect(result.toolOutput!.endsWith("aEND")).toBe(true);
  });
});

describe("Legacy JSON line and ACP classification", () => {
  test("classifies streamed JSON lines into text, thinking, tool call and tool result", () => {
    expect(classifyAgentLine({ type: "text_delta", delta: { text: "hello" } })).toEqual({ type: "text", delta: "hello" });
    expect(classifyAgentLine({ type: "thinking_delta", delta: { thinking: "hmm" } })).toEqual({ type: "thinking", delta: "hmm" });
    expect(classifyAgentLine({ type: "reasoning-delta", delta: "planning" })).toEqual({ type: "thinking", delta: "planning" });
    expect(classifyAgentLine({ type: "tool_use", id: "t1", name: "Read", input: { file_path: "a.ts" } })).toEqual({
      type: "tool_call",
      toolName: "Read",
      toolInput: { file_path: "a.ts" },
      toolCallId: "t1",
    });
    expect(classifyAgentLine({ toolCallId: "t1", output: "ok" })).toEqual({
      type: "tool_result",
      toolName: null,
      toolCallId: "t1",
      output: "ok",
      isError: false,
    });
    // A tool result's content is an output, never streamed as answer text.
    expect(classifyAgentLine({ type: "tool_result", tool_use_id: "t1", content: "boom", is_error: true })).toEqual({
      type: "tool_result",
      toolName: null,
      toolCallId: "t1",
      output: "boom",
      isError: true,
    });
    expect(classifyAgentLine({ type: "system", session_id: "s1" })).toEqual({ type: "none" });
  });

  test("pairs Hermes tool calls and results that carry no id, in order and by tool name", () => {
    const messages: TurnMessageEvent[] = [];
    const chunks: string[] = [];
    const callbacks = { onMessage: (msg: TurnMessageEvent) => messages.push(msg), onDelta: (d: string) => chunks.push(d) };
    const state = createLegacyToolState();
    const feed = (line: Record<string, unknown>) => applyAgentLine(classifyAgentLine(line), callbacks, chunks, state);

    // Lines as Hermes --format stream-json prints them (no tool id anywhere, output is a JSON document).
    feed({ type: "tool_use", name: "read_file", input: { path: "notes.txt" } });
    feed({
      type: "tool_result",
      name: "read_file",
      output: JSON.stringify({ content: "line 1\nline 2", total_lines: 2, truncated: true }),
      duration_ms: 12,
      is_error: false,
    });
    feed({ type: "tool_use", name: "search_files", input: { pattern: "x", path: ".", target: "files" } });
    feed({ type: "tool_use", name: "search_files", input: { pattern: "y", path: ".", target: "files" } });
    feed({ type: "tool_result", name: "search_files", output: JSON.stringify({ total_count: 1 }), is_error: false });
    feed({ type: "tool_result", name: "search_files", output: "raw failure text", is_error: true });
    feed({ type: "tool_result", name: "write_file", output: "orphan", is_error: false });
    // A failed read carries its reason in the "error" field of the same JSON envelope.
    feed({ type: "tool_use", name: "read_file", input: { path: "gone.txt" } });
    feed({
      type: "tool_result",
      name: "read_file",
      output: JSON.stringify({ content: "", total_lines: 0, error: "File not found: gone.txt", not_found: true }),
      is_error: true,
    });

    expect(messages.map((m) => `${m.kind}:${m.toolName}:${m.toolStatus}:${m.toolCallId}`)).toEqual([
      "tool_call:read_file:running:legacy-1",
      "tool_result:read_file:success:legacy-1",
      "tool_call:search_files:running:legacy-2",
      "tool_call:search_files:running:legacy-3",
      "tool_result:search_files:success:legacy-2",
      "tool_result:search_files:failed:legacy-3",
      "tool_result:write_file:success:null",
      "tool_call:read_file:running:legacy-4",
      "tool_result:read_file:failed:legacy-4",
    ]);
    // The JSON envelope is removed and the truncation is noted.
    expect(messages[1]!.toolOutput).toBe("line 1\nline 2\n[output truncated]");
    expect(messages[4]!.toolOutput).toBe('{"total_count":1}');
    expect(messages[5]!.toolOutput).toBe("raw failure text");
    expect(messages[8]!.toolOutput).toBe("File not found: gone.txt");
    expect(messages[0]).toMatchObject({ toolInput: JSON.stringify({ path: "notes.txt" }, null, 2), filePaths: ["notes.txt"] });
    expect(chunks).toEqual([]);
  });

  test("reads the usage of a turn whatever the key spelling and forwards it once", () => {
    expect(
      parseTurnUsage({
        usage: { input_tokens: 4, cache_creation_input_tokens: 351, cache_read_input_tokens: 12345, output_tokens: 50 },
        total_cost_usd: 0.0035,
        model: "claude-sonnet-4-6",
      }),
    ).toEqual({
      inputTokens: 4,
      outputTokens: 50,
      cacheReadTokens: 12345,
      cacheWriteTokens: 351,
      costUsd: 0.0035,
      model: "claude-sonnet-4-6",
    });
    expect(parseTurnUsage({ usage: { prompt_tokens: 10, completion_tokens: 2 } })).toMatchObject({
      inputTokens: 10,
      outputTokens: 2,
      cacheReadTokens: 0,
      costUsd: null,
      model: null,
    });
    expect(parseTurnUsage({ usage: { input_tokens: 0, output_tokens: 0 } })).toBeNull();
    expect(parseTurnUsage({ usage: "n/a" })).toBeNull();
    expect(parseTurnUsage({})).toBeNull();

    const seen: TurnUsage[] = [];
    const callbacks = { onUsage: (usage: TurnUsage) => seen.push(usage) };
    const state = createLegacyToolState();
    // The final record of a turn often carries the usage and nothing else to show.
    applyAgentLine(classifyAgentLine({ type: "result", usage: { input_tokens: 7, output_tokens: 3 } }), callbacks, [], state);
    // A text record that also carries a usage keeps its text.
    const chunks: string[] = [];
    applyAgentLine(
      classifyAgentLine({ type: "text", text: "Voici", usage: { input_tokens: 1, output_tokens: 1 } }),
      callbacks,
      chunks,
      state,
    );
    expect(chunks).toEqual(["Voici"]);
    expect(seen.map((usage) => usage.inputTokens)).toEqual([7, 1]);
    expect(classifyAgentLine({ type: "result" })).toEqual({ type: "none" });
  });

  test("parses ACP session updates including reasoning and tool status", () => {
    expect(parseAcpUpdate({ update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "hi" } } })).toEqual({
      type: "text",
      delta: "hi",
    });
    expect(parseAcpUpdate({ update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "let me see" } } })).toEqual({
      type: "thinking",
      delta: "let me see",
    });
    expect(
      parseAcpUpdate({
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId: "tc1",
          title: "Read src/a.ts",
          kind: "read",
          status: "completed",
          rawOutput: "file body",
        },
      }),
    ).toEqual({
      type: "tool_call",
      update: {
        toolCallId: "tc1",
        title: "Read src/a.ts",
        kind: "read",
        status: "completed",
        rawInput: null,
        rawOutput: "file body",
      },
    });
    expect(parseAcpUpdate({ update: { sessionUpdate: "plan", entries: [] } })).toEqual({ type: "none" });
  });
});

describe("Claude Code stream-json parsing", () => {
  const collect = () => {
    const adapter = new ClaudeAdapter({ projectsDir: "/nonexistent" });
    const text: string[] = [];
    const thinking: string[] = [];
    const messages: TurnMessageEvent[] = [];
    const usage: TurnUsage[] = [];
    const ctx = {
      chunks: [] as string[],
      onSessionId: () => undefined,
      onResult: () => undefined,
      toolNames: new Map<string, string>(),
      streamedThinking: false,
    };
    const opts = {
      callbacks: {
        onDelta: (delta: string) => text.push(delta),
        onThinkingDelta: (delta: string) => thinking.push(delta),
        onMessage: (msg: TurnMessageEvent) => messages.push(msg),
        onUsage: (reported: TurnUsage) => usage.push(reported),
      },
    } as unknown as StartTurnOptions;
    const feed = (obj: unknown) =>
      (adapter as unknown as { handleStreamLine(line: string, o: StartTurnOptions, c: typeof ctx): void }).handleStreamLine(
        JSON.stringify(obj),
        opts,
        ctx,
      );
    return { feed, text, thinking, messages, usage };
  };

  test("reports what the finished turn consumed and keeps a long tool output whole", () => {
    const run = collect();
    run.feed({
      type: "assistant",
      message: { content: [{ type: "tool_use", id: "toolu_20", name: "Bash", input: { command: "npm test" } }] },
    });
    const log = "ok\n".repeat(3000);
    run.feed({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_20", content: log }] } });
    run.feed({
      type: "result",
      subtype: "success",
      is_error: false,
      result: "Done.",
      model: "claude-sonnet-4-6",
      usage: { input_tokens: 4, cache_creation_input_tokens: 351, cache_read_input_tokens: 12345, output_tokens: 50 },
      total_cost_usd: 0.0035,
    });
    expect(run.usage).toEqual([
      { inputTokens: 4, outputTokens: 50, cacheReadTokens: 12345, cacheWriteTokens: 351, costUsd: 0.0035, model: "claude-sonnet-4-6" },
    ]);
    // The card shows a preview; the whole log stays available next to it.
    expect(run.messages[1]!.toolOutput!.length).toBeLessThan(1500);
    expect(run.messages[1]!.toolOutputFull).toBe(log.trim());
  });

  test("streams thinking separately and folds tool results into their call", () => {
    const run = collect();
    run.feed({ type: "stream_event", event: { type: "content_block_start", index: 0, content_block: { type: "thinking" } } });
    run.feed({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "Look " } } });
    run.feed({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "first." } } });
    run.feed({ type: "stream_event", event: { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Reading." } } });
    run.feed({
      type: "stream_event",
      event: { type: "content_block_start", index: 2, content_block: { type: "tool_use", id: "toolu_1", name: "Read", input: {} } },
    });
    run.feed({
      type: "assistant",
      message: {
        content: [
          { type: "thinking", thinking: "Look first." },
          { type: "text", text: "Reading." },
          { type: "tool_use", id: "toolu_1", name: "Read", input: { file_path: "src/a.ts" } },
        ],
      },
    });
    run.feed({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "body", is_error: false }] } });
    run.feed({ type: "result", subtype: "success", is_error: false, result: "Done." });

    expect(run.thinking.join("")).toBe("Look first.");
    expect(run.text.join("")).toBe("Reading.");
    expect(run.messages.map((m) => `${m.kind}:${m.toolStatus}`)).toEqual([
      "tool_call:running",
      "tool_call:running",
      "tool_result:success",
    ]);
    expect(run.messages[0]!.toolInput).toBe("{}");
    expect(run.messages[1]).toMatchObject({ toolCallId: "toolu_1", toolName: "Read", filePaths: ["src/a.ts"] });
    expect(run.messages[2]).toMatchObject({ toolCallId: "toolu_1", toolName: "Read", toolOutput: "body" });
  });

  test("keeps reasoning that arrives whole when partial messages were not streamed", () => {
    const run = collect();
    run.feed({ type: "assistant", message: { content: [{ type: "thinking", thinking: "Whole thought." }, { type: "text", text: "Answer." }] } });
    expect(run.messages.map((m) => `${m.kind}:${m.content}`)).toEqual(["thinking:Whole thought."]);
    expect(run.text.join("")).toBe("Answer.");
  });

  test("reports a failed tool result", () => {
    const run = collect();
    run.feed({ type: "assistant", message: { content: [{ type: "tool_use", id: "toolu_9", name: "Bash", input: { command: "npm test" } }] } });
    run.feed({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_9", content: "exit 1", is_error: true }] } });
    expect(run.messages[1]).toMatchObject({ kind: "tool_result", toolStatus: "failed", toolName: "Bash", toolOutput: "exit 1" });
  });
});

describe("Session objective", () => {
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const notesOf = (db: ThinnyDatabase, sessionId: string) =>
    db
      .listMessages(sessionId)
      .filter((m) => m.role === "system" && !isSpecialistNote(m.role, m.content))
      .map((m) => m.content);

  test("recognises the marker only on a line of its own and clamps the settings", () => {
    expect(isGoalReached("Done.\nOBJECTIF_ATTEINT")).toBe(true);
    expect(isGoalReached("OBJECTIF_ATTEINT.")).toBe(true);
    expect(isGoalReached("objectif_atteint")).toBe(false);
    expect(isGoalReached("The OBJECTIF_ATTEINT marker ends the loop.")).toBe(false);
    expect(isGoalReached("")).toBe(false);
    expect(normalizeGoalMaxRounds(undefined)).toBe(10);
    expect(normalizeGoalMaxRounds(0)).toBe(1);
    expect(normalizeGoalMaxRounds(999)).toBe(MAX_GOAL_ROUNDS);
    expect(normalizeGoalMaxRounds("7")).toBe(7);
    expect(normalizeGoalObjective("  Make\n  the tests  ")).toBe("Make the tests");
    expect(normalizeGoalObjective(42)).toBe("");
  });

  test("set during a turn, keeps opening rounds until the marker and then marks the objective reached", async () => {
    const adapter = new ScriptedChatAdapter("claude");
    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, adapters: scriptedAdapters("claude", adapter) });
    await orchestrator.init();
    const goalEvents: unknown[] = [];
    const watched: ThinnyOrchestrator = orchestrator;
    watched.onEvent((event) => {
      if (event.type === "session.goal.updated") goalEvents.push(event.payload.goal?.phase ?? "cleared");
    });

    const created = await orchestrator.createSession({ cwd: "/tmp/chat-demo", agentType: "claude", prompt: "Start" });
    const goal = orchestrator.setSessionGoal(created.session.id, { objective: "  Make the   tests pass ", maxRounds: 3 });
    expect(goal).toMatchObject({ objective: "Make the tests pass", phase: "active", roundsStarted: 0, maxRounds: 3 });
    // The turn is still running: nothing is started behind its back.
    expect(db.listMessages(created.session.id).filter((m) => m.role === "user").length).toBe(1);

    adapter.completeTurn({ ok: true, nativeSessionId: "g1", outputText: "Still working on it.", summary: "Working" });
    await created.turnPromise!;
    await wait(30);

    // The first continuation round opens by itself and tells the agent the rule.
    expect(db.getSession(created.session.id)?.status).toBe("running");
    expect(db.getSessionGoal(created.session.id)).toMatchObject({ phase: "active", roundsStarted: 1 });
    const orders = db.listMessages(created.session.id).filter((m) => m.role === "user").map((m) => m.content);
    expect(orders[1]).toContain("Session objective, set by the user: Make the tests pass");
    expect(orders[1]).toContain("continuation round 1 of at most 3");
    expect(orders[1]).toContain("OBJECTIF_ATTEINT");

    adapter.completeTurn({ ok: true, nativeSessionId: "g1", outputText: "Second attempt.", summary: "Working" });
    await wait(30);
    expect(db.getSessionGoal(created.session.id)).toMatchObject({ phase: "active", roundsStarted: 2 });

    adapter.completeTurn({ ok: true, nativeSessionId: "g1", outputText: "All green.\nOBJECTIF_ATTEINT\n", summary: "Done" });
    await wait(30);
    expect(db.getSessionGoal(created.session.id)).toMatchObject({ phase: "complete", roundsStarted: 2, blockedReason: null });
    expect(db.getSession(created.session.id)?.status).toBe("completed");
    expect(notesOf(db, created.session.id).slice(-1)).toEqual(["Session objective reached after 2 continuation rounds."]);
    expect(notesOf(db, created.session.id)[0]).toBe("Session objective set: Make the tests pass");
    expect(goalEvents).toEqual(["active", "active", "active", "complete"]);

    const detail = await orchestrator.getSessionDetail(created.session.id);
    expect(detail?.goal?.phase).toBe("complete");
    expect(detail?.usage).toMatchObject({ turns: 0, last: null });
  });

  test("opens the first round at once on a free session, blocks at the limit and resumes only with a higher one", async () => {
    const adapter = new ScriptedChatAdapter("claude");
    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, adapters: scriptedAdapters("claude", adapter) });
    await orchestrator.init();

    const created = await orchestrator.createSession({ cwd: "/tmp/chat-demo", agentType: "claude" });
    orchestrator.setSessionGoal(created.session.id, { objective: "Impossible task", maxRounds: 2 });
    expect(db.getSession(created.session.id)?.status).toBe("running");
    expect(db.getSessionGoal(created.session.id)?.roundsStarted).toBe(1);

    for (let round = 1; round <= 2; round++) {
      adapter.completeTurn({ ok: true, nativeSessionId: "g2", outputText: "Not yet.", summary: "Working" });
      await wait(30);
    }
    expect(db.getSessionGoal(created.session.id)).toMatchObject({
      phase: "blocked",
      roundsStarted: 2,
      blockedReason: { code: "round-cap" },
    });
    expect(db.getSession(created.session.id)?.status).toBe("completed");
    expect(notesOf(db, created.session.id).slice(-1)[0]).toContain("Raise the round limit to resume.");

    const active: ThinnyOrchestrator = orchestrator;
    expect(() => active.resumeSessionGoal(created.session.id)).toThrow("Raise the round limit");
    expect(active.resumeSessionGoal(created.session.id, 4)).toMatchObject({ phase: "active", maxRounds: 4, blockedReason: null });
    expect(db.getSession(created.session.id)?.status).toBe("running");
    expect(db.getSessionGoal(created.session.id)?.roundsStarted).toBe(3);
  });

  test("does not continue after a failed turn, pauses on demand and when the turn is stopped", async () => {
    const adapter = new ScriptedChatAdapter("claude");
    const db = new ThinnyDatabase(":memory:");
    orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false, adapters: scriptedAdapters("claude", adapter) });
    await orchestrator.init();
    const created = await orchestrator.createSession({ cwd: "/tmp/chat-demo", agentType: "claude" });

    orchestrator.setSessionGoal(created.session.id, { objective: "Fix the bug" });
    adapter.completeTurn({ ok: false, nativeSessionId: "g3", outputText: "", summary: "Error: agent down", error: "agent down" });
    await wait(30);
    // A failure is left for the user: the objective waits in the active state.
    expect(db.getSession(created.session.id)?.status).toBe("error");
    expect(db.getSessionGoal(created.session.id)).toMatchObject({ phase: "active", roundsStarted: 1 });

    expect(orchestrator.pauseSessionGoal(created.session.id)?.phase).toBe("paused");
    expect(orchestrator.resumeSessionGoal(created.session.id)).toMatchObject({ phase: "active", maxRounds: 10 });
    expect(db.getSession(created.session.id)?.status).toBe("running");

    await orchestrator.cancelSession(created.session.id);
    expect(db.getSession(created.session.id)?.status).toBe("idle");
    expect(db.getSessionGoal(created.session.id)?.phase).toBe("paused");

    // A side question answered while paused does not restart the loop.
    const side = orchestrator.sendMessageToSession(created.session.id, "Une question à part");
    adapter.completeTurn({ ok: true, nativeSessionId: "g3", outputText: "Réponse.", summary: "Réponse." });
    await side.turnPromise;
    await wait(30);
    expect(db.getSessionGoal(created.session.id)).toMatchObject({ phase: "paused", roundsStarted: 2 });
    expect(db.getSession(created.session.id)?.status).toBe("completed");

    expect(orchestrator.completeSessionGoal(created.session.id)?.phase).toBe("complete");
    expect(orchestrator.clearSessionGoal(created.session.id)).toBe(true);
    expect(db.getSessionGoal(created.session.id)).toBeNull();
    expect(orchestrator.clearSessionGoal(created.session.id)).toBe(false);
    expect((await orchestrator.getSessionDetail(created.session.id))?.goal).toBeNull();
  });
});
