/**
 * The loop and the prompt of the built-in agent, against a model and tools
 * written in the test: what a turn sends to the model, what it reports to the
 * callbacks, how it ends, and how it writes the transcript.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  CompactionReport,
  ContextGauge,
  TurnApprovalRequest,
  TurnCallbacks,
  TurnMessageEvent,
} from "../src/adapters/types";
import type { LlmChatRequest, LlmChatResult } from "../src/llm-client";
import type { OpenAiToolCall } from "../src/model-stream";
import { COMPACTION_PROMPT } from "../src/thinny-agent/context";
import {
  AGENT_STEP_MAX_TOKENS,
  MAX_STEPS_PER_TURN,
  runAgentTurn,
  type AgentTurnInput,
} from "../src/thinny-agent/loop";
import { buildSystemPrompt } from "../src/thinny-agent/prompt";
import { openTranscript } from "../src/thinny-agent/transcript";
import type {
  AgentModelClient,
  AgentModelRoute,
  AgentTool,
  AgentToolContext,
  AgentToolDecision,
  AgentToolResult,
} from "../src/thinny-agent/types";

// ---------------------------------------------------------------------------
// The model written in the test, and the stand-ins around it.
// ---------------------------------------------------------------------------

type ScriptedReply = {
  content?: string;
  toolCalls?: OpenAiToolCall[];
  error?: Error;
  /** Pieces of text the model gives away before it answers. */
  deltas?: string[];
};

class ScriptedModel implements AgentModelClient {
  public readonly requests: LlmChatRequest[] = [];
  /** Called with each request, for checks that must read the disk mid-flight. */
  public onRequest?: (request: LlmChatRequest) => void;

  public constructor(private readonly replies: ScriptedReply[]) {}

  public async chat(request: LlmChatRequest): Promise<LlmChatResult> {
    this.requests.push(request);
    this.onRequest?.(request);
    const reply = this.replies[this.requests.length - 1];
    if (!reply) throw new Error("the scripted model has no reply left");
    if (reply.error) throw reply.error;
    for (const delta of reply.deltas ?? []) request.onDelta?.(delta);
    return { content: reply.content ?? "", toolCalls: reply.toolCalls ?? [], latencyMs: 1 };
  }
}

/** A model that never answers before its request is aborted, the way a compliant client behaves. */
class HangingModel implements AgentModelClient {
  public readonly requests: LlmChatRequest[] = [];

  public async chat(request: LlmChatRequest): Promise<LlmChatResult> {
    this.requests.push(request);
    // A compliant client gives up at once on a signal that is already aborted.
    if (request.signal?.aborted) {
      throw new Error("The operation was aborted");
    }
    return await new Promise<LlmChatResult>((_, reject) => {
      request.signal?.addEventListener("abort", () => reject(new Error("The operation was aborted")), {
        once: true,
      });
    });
  }
}

function toolCall(name: string, args: Record<string, unknown>, id = "call-1"): OpenAiToolCall {
  return { id, type: "function", function: { name, arguments: JSON.stringify(args) } };
}

interface RecordedRun {
  args: Record<string, unknown>;
  approved: boolean | undefined;
}

/** A tool of test that records what it was given when it ran. */
function makeTool(
  name: string,
  overrides: Partial<Pick<AgentTool, "decide" | "run">> = {},
): AgentTool & { runs: RecordedRun[] } {
  const runs: RecordedRun[] = [];
  return {
    name,
    description: `A test tool named ${name}.`,
    parameters: { type: "object", properties: {} },
    decide: overrides.decide ?? (() => ({ decision: "run", reason: `Runs ${name} on its own.` })),
    run:
      overrides.run ??
      (async (args: Record<string, unknown>, _ctx: AgentToolContext, approved?: boolean) => {
        runs.push({ args, approved });
        const result: AgentToolResult = {
          ok: true,
          output: "ok output",
          summary: `${name} ran`,
          filePaths: [`/tmp/${name}.txt`],
        };
        return result;
      }),
    runs,
  };
}

interface CallbackRecord {
  events: TurnMessageEvent[];
  deltas: string[];
  compacted: CompactionReport[];
  gauges: ContextGauge[];
  nativeIds: string[];
}

function turnCallbacks(overrides: Partial<TurnCallbacks> = {}): TurnCallbacks & CallbackRecord {
  const events: TurnMessageEvent[] = [];
  const deltas: string[] = [];
  const compacted: CompactionReport[] = [];
  const gauges: ContextGauge[] = [];
  const nativeIds: string[] = [];
  const watched: TurnCallbacks = {
    onDelta: (delta) => {
      deltas.push(delta);
    },
    onMessage: (event) => {
      events.push(event);
    },
    onContextUsage: (gauge) => {
      gauges.push(gauge);
    },
    onCompacted: (report) => {
      compacted.push(report);
    },
    onNativeSessionId: (id) => {
      nativeIds.push(id);
    },
  };
  return { ...watched, ...overrides, events, deltas, compacted, gauges, nativeIds };
}

// ---------------------------------------------------------------------------
// The inputs of a turn, and the folders of test.
// ---------------------------------------------------------------------------

/** The key of the route of the tests, built from pieces at run time: it is not a secret. */
const ROUTE_KEY = ["test", "-", "key", "-", "never", "-", "logged"].join("");

const ROUTE: AgentModelRoute = {
  providerId: "test-provider",
  apiKey: ROUTE_KEY,
  model: "test-model",
  label: "Test model",
};

const SESSION_ID = "9a1b2c3d-4e5f-4a6b-8c7d-1e2f3a4b5c6d";

const tempParents: string[] = [];

afterEach(() => {
  while (tempParents.length > 0) {
    rmSync(tempParents.pop()!, { recursive: true, force: true });
  }
});

function sessionsDir(): string {
  const parent = mkdtempSync(join(tmpdir(), "thinny-loop-"));
  tempParents.push(parent);
  return join(parent, "sessions");
}

function turnInput(overrides: Partial<AgentTurnInput>): AgentTurnInput {
  const base: AgentTurnInput = {
    route: ROUTE,
    client: new ScriptedModel([]),
    tools: [],
    nativeSessionId: null,
    cwd: "/tmp/proj",
    prompt: "Do the thing.",
    model: "",
    autoCompactPercent: null,
    approvals: "ask",
    deniedTools: undefined,
    callbacks: {},
    signal: undefined,
    sessionsDir: sessionsDir(),
    home: "/tmp/home",
  };
  return { ...base, ...overrides };
}

function transcriptLines(dir: string, sessionId: string): Array<Record<string, unknown>> {
  const text = readFileSync(join(dir, `${sessionId}.jsonl`), "utf8").trim();
  if (text.length === 0) return [];
  return text.split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
}

// ---------------------------------------------------------------------------
// The table of the plan.
// ---------------------------------------------------------------------------

describe("runAgentTurn", () => {
  test("a tool call then the answer: two requests, the result logged, matching events", async () => {
    const readFile = makeTool("read_file");
    const model = new ScriptedModel([
      { toolCalls: [toolCall("read_file", { path: "a.txt" }, "call_1")] },
      { content: "Done." },
    ]);
    const hooks = turnCallbacks();
    const outcome = await runAgentTurn(
      turnInput({ client: model, tools: [readFile], callbacks: hooks }),
    );
    const requests = model.requests;
    expect(requests).toHaveLength(2);

    const first = requests[0]!;
    expect(first.model).toBe("test-model");
    expect(first.maxTokens).toBe(AGENT_STEP_MAX_TOKENS);
    expect(first.stream).toBe(true);
    expect(first.messages[0]!.role).toBe("system");
    expect(first.messages[0]!.content).toContain("/tmp/proj");
    expect(first.messages[1]).toEqual({ role: "user", content: "Do the thing." });
    expect(first.tools?.map((tool) => tool.name)).toEqual(["read_file"]);
    expect(first.tools?.[0]!.description).toBe(readFile.description);
    expect(first.tools?.[0]!.parameters).toEqual(readFile.parameters);

    const second = requests[1]!;
    expect(second.messages).toHaveLength(4);
    expect(second.messages[2]!.role).toBe("assistant");
    expect(second.messages[2]!.toolCalls).toEqual([toolCall("read_file", { path: "a.txt" }, "call_1")]);
    expect(second.messages[3]).toEqual({
      role: "tool",
      toolCallId: "call_1",
      toolName: "read_file",
      content: "ok output",
    });

    expect(outcome.result.ok).toBe(true);
    expect(outcome.result.outputText).toBe("Done.");
    expect(outcome.result.summary).toBe("Done.");
    expect(outcome.result.nativeSessionId).toBe(outcome.nativeSessionId);

    const callEvent = hooks.events.find((event) => event.kind === "tool_call");
    const resultEvent = hooks.events.find((event) => event.kind === "tool_result");
    expect(callEvent?.toolCallId).toBe("call_1");
    expect(resultEvent?.toolCallId).toBe("call_1");
    expect(resultEvent?.toolStatus).toBe("success");

    // A call the decision let run on its own reaches run with approved false.
    expect(readFile.runs).toHaveLength(1);
    expect(readFile.runs[0]!.approved).toBe(false);
  });

  test("the deltas of the model reach onDelta in order", async () => {
    const model = new ScriptedModel([{ content: "Done.", deltas: ["Do", "ne."] }]);
    const hooks = turnCallbacks();
    const outcome = await runAgentTurn(turnInput({ client: model, callbacks: hooks }));
    expect(outcome.result.ok).toBe(true);
    expect(hooks.deltas).toEqual(["Do", "ne."]);
  });

  test("an ask call the owner allows runs once, with approved true", async () => {
    const bash = makeTool("bash", {
      decide: () => ({ decision: "ask", reason: `Asks: the command "ls -la" leaves the folder of work.` }),
    });
    const model = new ScriptedModel([
      { toolCalls: [toolCall("bash", { command: "ls -la" })] },
      { content: "Done." },
    ]);
    const approvals: TurnApprovalRequest[] = [];
    const hooks = turnCallbacks({
      onApprovalRequest: async (request) => {
        approvals.push(request);
        return "allow";
      },
    });
    const outcome = await runAgentTurn(turnInput({ client: model, tools: [bash], callbacks: hooks }));
    expect(approvals).toHaveLength(1);
    expect(approvals[0]!.toolName).toBe("bash");
    expect(approvals[0]!.description).toContain("ls -la");
    expect(approvals[0]!.payload).toEqual({ command: "ls -la" });
    expect(bash.runs).toHaveLength(1);
    expect(bash.runs[0]!.approved).toBe(true);
    expect(outcome.result.ok).toBe(true);
    expect(outcome.result.outputText).toBe("Done.");
  });

  test("an ask call the owner denies is refused to the model and does not run", async () => {
    const bash = makeTool("bash", {
      decide: () => ({ decision: "ask", reason: "Asks: outside the folder of work." }),
    });
    const model = new ScriptedModel([
      { toolCalls: [toolCall("bash", { command: "git push" })] },
      { content: "Done." },
    ]);
    const hooks = turnCallbacks({ onApprovalRequest: async () => "deny" });
    const outcome = await runAgentTurn(turnInput({ client: model, tools: [bash], callbacks: hooks }));
    expect(bash.runs).toHaveLength(0);
    const toolMessage = model.requests[1]!.messages.at(-1);
    expect(toolMessage?.role).toBe("tool");
    expect(toolMessage?.content).toContain("Refused by the owner");
    expect(outcome.result.ok).toBe(true);
    expect(outcome.result.outputText).toBe("Done.");
  });

  test("an ask call with no approval callback is refused", async () => {
    const bash = makeTool("bash", {
      decide: () => ({ decision: "ask", reason: "Asks: outside the folder of work." }),
    });
    const model = new ScriptedModel([
      { toolCalls: [toolCall("bash", { command: "git push" })] },
      { content: "Done." },
    ]);
    const hooks = turnCallbacks();
    const outcome = await runAgentTurn(turnInput({ client: model, tools: [bash], callbacks: hooks }));
    expect(bash.runs).toHaveLength(0);
    const toolMessage = model.requests[1]!.messages.at(-1);
    expect(toolMessage?.content).toContain("Refused by the owner");
    expect(outcome.result.ok).toBe(true);
  });

  test("approvals never runs an ask call on its own with approved true, without asking", async () => {
    const bash = makeTool("bash", {
      decide: () => ({ decision: "ask", reason: "Asks: outside the folder of work." }),
    });
    const model = new ScriptedModel([
      { toolCalls: [toolCall("bash", { command: "git push" })] },
      { content: "Done." },
    ]);
    const approvals: TurnApprovalRequest[] = [];
    const hooks = turnCallbacks({
      onApprovalRequest: async (request) => {
        approvals.push(request);
        return "deny";
      },
    });
    const outcome = await runAgentTurn(
      turnInput({ client: model, tools: [bash], approvals: "never", callbacks: hooks }),
    );
    expect(bash.runs).toHaveLength(1);
    expect(bash.runs[0]!.approved).toBe(true);
    expect(approvals).toHaveLength(0);
    expect(outcome.result.ok).toBe(true);
    expect(outcome.result.outputText).toBe("Done.");
  });

  test("an approval callback that throws refuses the call with the exact sentence", async () => {
    const bash = makeTool("bash", {
      decide: () => ({ decision: "ask", reason: "Asks: outside the folder of work." }),
    });
    const model = new ScriptedModel([
      { toolCalls: [toolCall("bash", { command: "git push" })] },
      { content: "Done." },
    ]);
    const hooks = turnCallbacks({
      onApprovalRequest: async () => {
        throw new Error("the card broke");
      },
    });
    const outcome = await runAgentTurn(turnInput({ client: model, tools: [bash], callbacks: hooks }));
    expect(bash.runs).toHaveLength(0);
    const toolMessage = model.requests[1]!.messages.at(-1);
    expect(toolMessage?.role).toBe("tool");
    expect(toolMessage?.content).toBe("Refused by the owner");
    expect(outcome.result.ok).toBe(true);
    expect(outcome.result.outputText).toBe("Done.");
  });

  test("a deny decision refuses with its reason and never asks the owner", async () => {
    const secret = makeTool("read_secret", {
      decide: (): AgentToolDecision => ({ decision: "deny", reason: "A file of secrets is refused." }),
    });
    const model = new ScriptedModel([
      { toolCalls: [toolCall("read_secret", { path: ".env" })] },
      { content: "Done." },
    ]);
    const approvals: TurnApprovalRequest[] = [];
    const hooks = turnCallbacks({
      onApprovalRequest: async (request) => {
        approvals.push(request);
        return "allow";
      },
    });
    const outcome = await runAgentTurn(turnInput({ client: model, tools: [secret], callbacks: hooks }));
    expect(approvals).toHaveLength(0);
    expect(secret.runs).toHaveLength(0);
    const toolMessage = model.requests[1]!.messages.at(-1);
    expect(toolMessage?.content).toContain("A file of secrets is refused.");
    expect(outcome.result.ok).toBe(true);
    expect(outcome.result.outputText).toBe("Done.");
  });

  test("a tool that answers ok false gives a failed tool_result and the loop goes on", async () => {
    const broken = makeTool("broken", {
      run: async () => ({ ok: false, output: "it broke", summary: "it broke" }),
    });
    const model = new ScriptedModel([{ toolCalls: [toolCall("broken", {})] }, { content: "Done." }]);
    const hooks = turnCallbacks();
    const outcome = await runAgentTurn(turnInput({ client: model, tools: [broken], callbacks: hooks }));
    expect(outcome.result.ok).toBe(true);
    expect(outcome.result.outputText).toBe("Done.");
    const resultEvent = hooks.events.find((event) => event.kind === "tool_result");
    expect(resultEvent?.toolStatus).toBe("failed");
    const toolMessage = model.requests[1]!.messages.at(-1);
    expect(toolMessage?.content).toBe("it broke");
  });

  test("a tool that throws is a failure with the message of the error, and the loop does not break", async () => {
    const throwing = makeTool("throwing", {
      run: async () => {
        throw new Error("boom");
      },
    });
    const model = new ScriptedModel([{ toolCalls: [toolCall("throwing", {})] }, { content: "Done." }]);
    const hooks = turnCallbacks();
    const outcome = await runAgentTurn(turnInput({ client: model, tools: [throwing], callbacks: hooks }));
    expect(outcome.result.ok).toBe(true);
    expect(outcome.result.outputText).toBe("Done.");
    const resultEvent = hooks.events.find((event) => event.kind === "tool_result");
    expect(resultEvent?.toolStatus).toBe("failed");
    const toolMessage = model.requests[1]!.messages.at(-1);
    expect(toolMessage?.content).toContain("boom");
  });

  test("a cancellation while the model answers ends the turn as cancelled", async () => {
    const model = new HangingModel();
    const external = new AbortController();
    const hooks = turnCallbacks();
    const pending = runAgentTurn(
      turnInput({ client: model, callbacks: hooks, signal: external.signal }),
    );
    setTimeout(() => external.abort(), 50);
    const outcome = await pending;
    expect(outcome.result.ok).toBe(false);
    expect(outcome.result.cancelled).toBe(true);
  });

  test("a cancellation while the compaction call waits ends the turn as cancelled", async () => {
    const dir = sessionsDir();
    const prior = openTranscript(dir, SESSION_ID);
    prior.append({ role: "user", content: "earlier" });
    prior.append({
      role: "tool",
      content: "A".repeat(300_000),
      toolCallId: "call_big",
      toolName: "read_file",
    });
    const model = new HangingModel();
    const external = new AbortController();
    const hooks = turnCallbacks();
    const pending = runAgentTurn(
      turnInput({
        client: model,
        nativeSessionId: SESSION_ID,
        sessionsDir: dir,
        autoCompactPercent: 1,
        callbacks: hooks,
        signal: external.signal,
      }),
    );
    setTimeout(() => external.abort(), 50);
    const outcome = await pending;
    expect(outcome.result.ok).toBe(false);
    expect(outcome.result.cancelled).toBe(true);
    // The only request is the compaction one, without tools: the turn did not
    // go on with a step after the abort.
    expect(model.requests).toHaveLength(1);
    expect(model.requests[0]!.tools).toBeUndefined();
    expect(hooks.gauges).toHaveLength(0);
    expect(hooks.compacted).toHaveLength(1);
  });

  test("a signal already aborted before the turn ends it at once", async () => {
    // A request would make the scripted model throw: any attempt is loud.
    const model = new ScriptedModel([]);
    const external = new AbortController();
    external.abort();
    const hooks = turnCallbacks();
    const outcome = await runAgentTurn(
      turnInput({ client: model, callbacks: hooks, signal: external.signal }),
    );
    expect(outcome.result.ok).toBe(false);
    expect(outcome.result.cancelled).toBe(true);
    expect(model.requests).toHaveLength(0);
    expect(hooks.gauges).toHaveLength(0);
  });

  test("a cancellation while an approval is pending ends the turn as cancelled", async () => {
    const bash = makeTool("bash", {
      decide: () => ({ decision: "ask", reason: "Asks: outside the folder of work." }),
    });
    const model = new ScriptedModel([
      { toolCalls: [toolCall("bash", { command: "git push" })] },
      { content: "Done." },
    ]);
    const external = new AbortController();
    const hooks = turnCallbacks({
      onApprovalRequest: () =>
        new Promise<"allow">((resolve) => {
          external.signal.addEventListener("abort", () => resolve("allow"), { once: true });
        }),
    });
    const pending = runAgentTurn(
      turnInput({ client: model, tools: [bash], callbacks: hooks, signal: external.signal }),
    );
    setTimeout(() => external.abort(), 50);
    const outcome = await pending;
    expect(outcome.result.ok).toBe(false);
    expect(outcome.result.cancelled).toBe(true);
    expect(bash.runs).toHaveLength(0);
    expect(model.requests).toHaveLength(1);
  });

  test("a cancellation during the calls of a step stops the calls that follow", async () => {
    const dir = sessionsDir();
    const external = new AbortController();
    const hammer = makeTool("hammer");
    const innerRun = hammer.run;
    hammer.run = async (args, ctx, approved) => {
      // The first call aborts the turn in the middle of the step.
      external.abort();
      return await innerRun(args, ctx, approved);
    };
    const model = new ScriptedModel([
      {
        toolCalls: [
          toolCall("hammer", { n: 1 }, "c_a"),
          toolCall("hammer", { n: 2 }, "c_b"),
          toolCall("hammer", { n: 3 }, "c_c"),
        ],
      },
      { content: "Done." },
    ]);
    const hooks = turnCallbacks();
    const outcome = await runAgentTurn(
      turnInput({
        client: model,
        tools: [hammer],
        sessionsDir: dir,
        callbacks: hooks,
        signal: external.signal,
      }),
    );
    expect(outcome.result.ok).toBe(false);
    expect(outcome.result.cancelled).toBe(true);
    // The first call ran; the two that follow never did.
    expect(hammer.runs).toHaveLength(1);
    expect(model.requests).toHaveLength(1);
    // The stopped calls show their two events, and the transcript keeps one
    // tool message per call of the assistant message.
    const stopResults = hooks.events.filter(
      (event) => event.kind === "tool_result" && event.toolOutput?.includes("stopped before"),
    );
    expect(stopResults.map((event) => event.toolCallId)).toEqual(["c_b", "c_c"]);
    for (const event of stopResults) {
      expect(event.toolStatus).toBe("failed");
    }
    const transcript = openTranscript(dir, outcome.nativeSessionId).messages();
    expect(transcript).toHaveLength(5);
    expect(transcript[2]!.content).not.toContain("stopped before");
    expect(transcript[3]!.content).toContain("stopped before");
    expect(transcript[4]!.content).toContain("stopped before");
  });

  test("repeated identical calls are blocked by the guard, and the reason reaches the model", async () => {
    const hammer = makeTool("hammer");
    const same = toolCall("hammer", { target: "nail" });
    const model = new ScriptedModel([
      { toolCalls: [same] },
      { toolCalls: [same] },
      { toolCalls: [same] },
      { toolCalls: [same] },
      { content: "Done." },
    ]);
    const hooks = turnCallbacks();
    const outcome = await runAgentTurn(turnInput({ client: model, tools: [hammer], callbacks: hooks }));
    // The guard allows MAX_IDENTICAL_ACTION_CALLS identical calls of an action
    // tool and refuses the one after: three runs, the fourth blocked.
    expect(hammer.runs).toHaveLength(3);
    expect(model.requests).toHaveLength(5);
    const toolMessage = model.requests[4]!.messages.at(-1);
    expect(toolMessage?.role).toBe("tool");
    expect(toolMessage?.content).toContain("already called");
    expect(outcome.result.ok).toBe(true);
    expect(outcome.result.outputText).toBe("Done.");
  });

  test("a model that always asks for a tool stops at the cap of 150 steps", async () => {
    const echo = makeTool("echo");
    const replies: ScriptedReply[] = [];
    for (let index = 0; index < MAX_STEPS_PER_TURN; index += 1) {
      replies.push({ toolCalls: [toolCall("echo", { n: index }, `call_${index}`)] });
    }
    const model = new ScriptedModel(replies);
    const outcome = await runAgentTurn(turnInput({ client: model, tools: [echo] }));
    expect(model.requests).toHaveLength(MAX_STEPS_PER_TURN);
    expect(outcome.result.ok).toBe(false);
    expect(outcome.result.error).toContain("150");
  });

  test("an overflow error compacts with force and runs the step again", async () => {
    const dir = sessionsDir();
    const prior = openTranscript(dir, SESSION_ID);
    prior.append({ role: "user", content: "Earlier work" });
    prior.append({ role: "assistant", content: "It is done." });
    const model = new ScriptedModel([
      { error: new Error("context length exceeded") },
      { content: "the summary of earlier work" },
      { content: "Done." },
    ]);
    const hooks = turnCallbacks();
    const outcome = await runAgentTurn(
      turnInput({ client: model, nativeSessionId: SESSION_ID, sessionsDir: dir, callbacks: hooks }),
    );
    expect(model.requests).toHaveLength(3);
    const compactionRequest = model.requests[1]!;
    expect(compactionRequest.tools).toBeUndefined();
    expect(compactionRequest.maxTokens).toBe(2000);
    expect(compactionRequest.messages[0]).toEqual({ role: "system", content: COMPACTION_PROMPT });
    expect(compactionRequest.messages[1]!.role).toBe("user");
    expect(compactionRequest.messages[1]!.content).toContain("Earlier work");
    const kinds = transcriptLines(dir, SESSION_ID).map((line) => line.kind);
    expect(kinds).toContain("compaction");
    expect(hooks.compacted).toHaveLength(1);
    expect(hooks.compacted[0]!.error).toBeNull();
    expect(outcome.result.ok).toBe(true);
    expect(outcome.result.outputText).toBe("Done.");
  });

  test("a continued session carries its history and the order is logged before the request", async () => {
    const dir = sessionsDir();
    const prior = openTranscript(dir, SESSION_ID);
    prior.append({ role: "user", content: "first question" });
    prior.append({ role: "assistant", content: "first answer" });
    const model = new ScriptedModel([{ content: "second answer." }]);
    const hooks = turnCallbacks();
    let linesAtRequest = -1;
    model.onRequest = () => {
      const text = readFileSync(join(dir, `${SESSION_ID}.jsonl`), "utf8").trim();
      linesAtRequest = text.length === 0 ? 0 : text.split("\n").length;
    };
    const outcome = await runAgentTurn(
      turnInput({ client: model, nativeSessionId: SESSION_ID, sessionsDir: dir, callbacks: hooks }),
    );
    expect(model.requests).toHaveLength(1);
    const sent = model.requests[0]!.messages;
    expect(sent).toHaveLength(4);
    expect(sent[0]!.role).toBe("system");
    expect(sent.slice(1)).toEqual([
      { role: "user", content: "first question" },
      { role: "assistant", content: "first answer" },
      { role: "user", content: "Do the thing." },
    ]);
    // The two messages of the history plus the order: the order was written
    // before the model was asked.
    expect(linesAtRequest).toBe(3);
    expect(hooks.nativeIds).toHaveLength(0);
    const after = openTranscript(dir, SESSION_ID);
    expect(after.messages()).toHaveLength(4);
    expect(outcome.nativeSessionId).toBe(SESSION_ID);
  });

  test("deniedTools are not offered to the model", async () => {
    const readFile = makeTool("read_file");
    const bash = makeTool("bash");
    const model = new ScriptedModel([{ content: "Done." }]);
    const hooks = turnCallbacks();
    await runAgentTurn(
      turnInput({
        client: model,
        tools: [readFile, bash],
        deniedTools: ["bash"],
        callbacks: hooks,
      }),
    );
    const names = model.requests[0]!.tools?.map((tool) => tool.name) ?? [];
    expect(names).toEqual(["read_file"]);
  });

  test("a call of a tool the list does not hold is answered Unknown tool", async () => {
    const model = new ScriptedModel([
      { toolCalls: [toolCall("nope", {}, "call_x")] },
      { content: "Done." },
    ]);
    const hooks = turnCallbacks();
    const outcome = await runAgentTurn(turnInput({ client: model, callbacks: hooks }));
    const toolMessage = model.requests[1]!.messages.at(-1);
    expect(toolMessage?.role).toBe("tool");
    expect(toolMessage?.content).toContain("Unknown tool");
    const callEvent = hooks.events.find((event) => event.kind === "tool_call");
    const resultEvent = hooks.events.find((event) => event.kind === "tool_result");
    expect(callEvent?.toolCallId).toBe("call_x");
    expect(resultEvent?.toolCallId).toBe("call_x");
    expect(resultEvent?.toolStatus).toBe("failed");
    expect(outcome.result.ok).toBe(true);
    expect(outcome.result.outputText).toBe("Done.");
  });

  test("a call without readable arguments runs the tool with none", async () => {
    const echo = makeTool("echo");
    const blank: OpenAiToolCall = {
      id: "call_blank",
      type: "function",
      function: { name: "echo", arguments: "" },
    };
    const whitespace: OpenAiToolCall = {
      id: "call_ws",
      type: "function",
      function: { name: "echo", arguments: "   " },
    };
    const missing: OpenAiToolCall = {
      id: "call_missing",
      type: "function",
      function: { name: "echo", arguments: undefined as unknown as string },
    };
    const model = new ScriptedModel([{ toolCalls: [blank, whitespace, missing] }, { content: "Done." }]);
    const hooks = turnCallbacks();
    const outcome = await runAgentTurn(turnInput({ client: model, tools: [echo], callbacks: hooks }));
    expect(outcome.result.ok).toBe(true);
    expect(outcome.result.outputText).toBe("Done.");
    expect(echo.runs).toHaveLength(3);
    for (const run of echo.runs) {
      expect(run.args).toEqual({});
    }
    // One tool message per call of the assistant message: the transcript stays valid.
    const second = model.requests[1]!.messages;
    expect(second).toHaveLength(6);
    expect(second[2]!.toolCalls).toHaveLength(3);
    for (const message of second.slice(3)) {
      expect(message.role).toBe("tool");
    }
    const failed = hooks.events.filter(
      (event) => event.kind === "tool_result" && event.toolStatus === "failed",
    );
    expect(failed).toHaveLength(0);
  });

  test("arguments that are not an object refuse the call, the text cut to 80 characters", async () => {
    const hammer = makeTool("hammer");
    const notJson: OpenAiToolCall = {
      id: "call_bad",
      type: "function",
      function: { name: "hammer", arguments: "x".repeat(200) },
    };
    const arrayArgs: OpenAiToolCall = {
      id: "call_arr",
      type: "function",
      function: { name: "hammer", arguments: "[1,2]" },
    };
    const nullArgs: OpenAiToolCall = {
      id: "call_null",
      type: "function",
      function: { name: "hammer", arguments: "null" },
    };
    const model = new ScriptedModel([{ toolCalls: [notJson, arrayArgs, nullArgs] }, { content: "Done." }]);
    const hooks = turnCallbacks();
    const outcome = await runAgentTurn(turnInput({ client: model, tools: [hammer], callbacks: hooks }));
    expect(hammer.runs).toHaveLength(0);
    const toolMessages = model.requests[1]!.messages.slice(3);
    expect(toolMessages).toHaveLength(3);
    for (const message of toolMessages) {
      expect(message.role).toBe("tool");
      expect(message.content).toContain("not an object");
    }
    // The refused text is named, but never past 80 characters.
    const cutMessage = toolMessages[0]!.content;
    expect(cutMessage).toContain("x".repeat(80));
    expect(cutMessage).not.toContain("x".repeat(81));
    expect(toolMessages[1]!.content).toContain("[1,2]");
    expect(toolMessages[2]!.content).toContain("null");
    const failed = hooks.events.filter((event) => event.kind === "tool_result");
    expect(failed).toHaveLength(3);
    for (const event of failed) {
      expect(event.toolStatus).toBe("failed");
    }
    expect(outcome.result.ok).toBe(true);
    expect(outcome.result.outputText).toBe("Done.");
  });

  test("the card of a call refused for its arguments carries the text the model sent", async () => {
    const hammer = makeTool("hammer");
    const badText = `${"y".repeat(200)} and no JSON at all`;
    const notJson: OpenAiToolCall = {
      id: "call_bad",
      type: "function",
      function: { name: "hammer", arguments: badText },
    };
    const model = new ScriptedModel([{ toolCalls: [notJson] }, { content: "Done." }]);
    const hooks = turnCallbacks();
    await runAgentTurn(turnInput({ client: model, tools: [hammer], callbacks: hooks }));
    expect(hammer.runs).toHaveLength(0);
    const callCards = hooks.events.filter((event) => event.kind === "tool_call");
    expect(callCards).toHaveLength(1);
    // The card shows what the model sent, cut to the same 80 characters the refusal shows,
    // never the bare `{}`.
    const cardInput = callCards[0]!.toolInput ?? "";
    expect(cardInput).toContain("y".repeat(80));
    expect(cardInput).not.toContain("y".repeat(81));
    expect(cardInput).not.toBe("{}");
  });

  test("a call with object arguments keeps them on its card beside the refused one", async () => {
    const hammer = makeTool("hammer");
    const good: OpenAiToolCall = {
      id: "call_good",
      type: "function",
      function: { name: "hammer", arguments: JSON.stringify({ nail: "iron" }) },
    };
    const model = new ScriptedModel([{ toolCalls: [good] }, { content: "Done." }]);
    const hooks = turnCallbacks();
    await runAgentTurn(turnInput({ client: model, tools: [hammer], callbacks: hooks }));
    const callCards = hooks.events.filter((event) => event.kind === "tool_call");
    expect(callCards).toHaveLength(1);
    expect(callCards[0]!.toolInput).toContain('"nail"');
    expect(callCards[0]!.toolInput).toContain('"iron"');
  });

  test("a prompt that is not a string ends the turn with a clear error, no request and no file", async () => {
    const model = new ScriptedModel([{ content: "No." }]);
    const hooks = turnCallbacks();
    const dir = sessionsDir();
    const outcome = await runAgentTurn(
      turnInput({ client: model, callbacks: hooks, prompt: 42 as unknown as string }),
    );
    expect(outcome.result.ok).toBe(false);
    expect(outcome.result.error).toBe(
      "The order of the turn is not a text: the turn ends before any request to the model.",
    );
    expect(outcome.result.outputText).toBe("");
    // No step ran and no request left: the model saw nothing.
    expect(model.requests).toHaveLength(0);
    expect(hooks.events).toHaveLength(0);
    expect(hooks.nativeIds).toHaveLength(0);
    // No transcript was opened for a turn that never started.
    expect(existsSync(join(dir, `${outcome.nativeSessionId}.jsonl`))).toBe(false);
  });

  test("a big transcript compacts by pressure before the first step", async () => {
    const dir = sessionsDir();
    const prior = openTranscript(dir, SESSION_ID);
    prior.append({ role: "user", content: "earlier" });
    prior.append({
      role: "tool",
      content: "A".repeat(300_000),
      toolCallId: "call_big",
      toolName: "read_file",
    });
    const model = new ScriptedModel([{ content: "SUMMARY OF EARLIER WORK" }, { content: "Done." }]);
    const hooks = turnCallbacks();
    const outcome = await runAgentTurn(
      turnInput({
        client: model,
        nativeSessionId: SESSION_ID,
        sessionsDir: dir,
        autoCompactPercent: 1,
        callbacks: hooks,
      }),
    );
    expect(model.requests).toHaveLength(2);
    const compactionRequest = model.requests[0]!;
    expect(compactionRequest.tools).toBeUndefined();
    expect(compactionRequest.maxTokens).toBe(2000);
    expect(compactionRequest.messages[0]).toEqual({ role: "system", content: COMPACTION_PROMPT });
    expect(compactionRequest.messages[1]!.role).toBe("user");
    expect(compactionRequest.messages[1]!.content).toContain("A".repeat(1000));
    const stepRequest = model.requests[1]!;
    expect(stepRequest.messages[1]!.content).toContain("<summary_of_earlier_work>");
    expect(hooks.gauges.length).toBeGreaterThan(0);
    for (const gauge of hooks.gauges) {
      expect(gauge.size).toBe(128_000);
    }
    expect(hooks.compacted).toHaveLength(1);
    expect(hooks.compacted[0]!.error).toBeNull();
    const compactionLine = transcriptLines(dir, SESSION_ID).find(
      (line) => line.kind === "compaction",
    );
    expect(compactionLine?.note).toBe("pressure");
    expect(outcome.result.ok).toBe(true);
    expect(outcome.result.outputText).toBe("Done.");
  });
});

// ---------------------------------------------------------------------------
// The prompt, and the rules that bind around it.
// ---------------------------------------------------------------------------

describe("buildSystemPrompt", () => {
  test("it fills the folder and the date and carries the rules of the plan", () => {
    const text = buildSystemPrompt({ cwd: "/tmp/proj", today: "2026-12-24" });
    expect(text).toBe(
      "You are the coding agent built into ThinnyTT. You work in the folder: /tmp/proj. Today is 2026-12-24.\n" +
        "\n" +
        "Rules:\n" +
        "- Read a file before you change it. Change it with edit_file when you can; write_file is for a new file or a full rewrite.\n" +
        "- Stay inside the folder of work. A command that leaves it, that pushes or that publishes asks the owner first: it is normal, wait for the answer.\n" +
        "- Run the tests and the checks of the project with its own tools (read its package.json, Makefile, or the like) before you say you are done.\n" +
        "- Never commit nor push unless the order asks for it.\n" +
        "- Never print, copy or send a key, a token or a password. A file of secrets is refused: say so instead.\n" +
        "- A tool that answers with an error says why: read it, and do not repeat the same call.\n" +
        "- Finish with a short answer in the language of the order: what was done, what was not, what is left. No preamble, no list of the steps.",
    );
  });
});

describe("the key of the route", () => {
  test("it reaches the model client alone, in a plain turn and in a reported error", async () => {
    const readFile = makeTool("read_file");
    const model = new ScriptedModel([
      { toolCalls: [toolCall("read_file", { path: "a.txt" })] },
      { error: new Error("Request failed (401) the provider refused") },
    ]);
    const hooks = turnCallbacks();
    const outcome = await runAgentTurn(
      turnInput({ client: model, tools: [readFile], callbacks: hooks }),
    );
    const seen = JSON.stringify([model.requests, outcome, hooks.events]);
    expect(seen).not.toContain(ROUTE.apiKey);
    expect(outcome.result.ok).toBe(false);
    expect(outcome.result.error).toContain("the provider refused");
  });
});

describe("a message the model saw", () => {
  test("is in the transcript before the next request, on a fresh session too", async () => {
    const dir = sessionsDir();
    const model = new ScriptedModel([
      { toolCalls: [toolCall("read_file", { path: "a.txt" }, "call_1")] },
      { content: "Done." },
    ]);
    const readFile = makeTool("read_file");
    const hooks = turnCallbacks();
    let linesAtSecondRequest = -1;
    model.onRequest = () => {
      if (model.requests.length === 2) {
        // The id was announced at the start of the turn, so the file is known here.
        linesAtSecondRequest = transcriptLines(dir, hooks.nativeIds[0]!).length;
      }
    };
    const outcome = await runAgentTurn(
      turnInput({ client: model, tools: [readFile], sessionsDir: dir, callbacks: hooks }),
    );
    expect(outcome.result.ok).toBe(true);
    expect(hooks.nativeIds).toHaveLength(1);
    // At the second request the order, the assistant call and the tool result
    // were already written: three lines.
    expect(linesAtSecondRequest).toBe(3);
    // The turn is over: the order, the assistant call, the tool result and the
    // answer are the four lines of the file.
    expect(transcriptLines(dir, outcome.nativeSessionId)).toHaveLength(4);
  });
});
