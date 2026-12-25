/**
 * The mandatory ask of a decision (Ruling P3-g): under `thinnyApprovals:
 * "never"`, a decision `ask` that carries `mandatory: true` still stops the
 * turn for the approval of the owner, because the setting it serves
 * (`computerUseRequireApproval`) is the more specific word of the owner. A
 * plain `ask` still runs on its own under "never", as P2-r holds.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TurnApprovalRequest, TurnCallbacks } from "../src/adapters/types";
import type { LlmChatRequest, LlmChatResult } from "../src/llm-client";
import type { OpenAiToolCall } from "../src/model-stream";
import { runAgentTurn } from "../src/thinny-agent/loop";
import type {
  AgentModelClient,
  AgentModelRoute,
  AgentTool,
  AgentToolContext,
  AgentToolResult,
} from "../src/thinny-agent/types";

class ScriptedModel implements AgentModelClient {
  public readonly requests: LlmChatRequest[] = [];

  public constructor(private readonly replies: Array<{ content?: string; toolCalls?: OpenAiToolCall[] }>) {}

  public async chat(request: LlmChatRequest): Promise<LlmChatResult> {
    this.requests.push(request);
    const reply = this.replies[this.requests.length - 1];
    if (!reply) throw new Error("the scripted model has no reply left");
    return { content: reply.content ?? "", toolCalls: reply.toolCalls ?? [], latencyMs: 1 };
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
function makeTool(name: string, decide: AgentTool["decide"]): AgentTool & { runs: RecordedRun[] } {
  const runs: RecordedRun[] = [];
  return {
    name,
    description: `A test tool named ${name}.`,
    parameters: { type: "object", properties: {} },
    decide,
    run: async (args: Record<string, unknown>, _ctx: AgentToolContext, approved?: boolean) => {
      runs.push({ args, approved });
      const result: AgentToolResult = { ok: true, output: "ok output", summary: `${name} ran` };
      return result;
    },
    runs,
  };
}

/** The key of the route of the tests, built from pieces at run time: it is not a secret. */
const ROUTE_KEY = ["test", "-", "key", "-", "not", "-", "a", "-", "secret"].join("");

const ROUTE: AgentModelRoute = {
  providerId: "test-provider",
  apiKey: ROUTE_KEY,
  model: "test-model",
  label: "test-provider / test-model",
};

const tempParents: string[] = [];

afterEach(() => {
  while (tempParents.length > 0) {
    rmSync(tempParents.pop()!, { recursive: true, force: true });
  }
});

function sessionsDir(): string {
  const parent = mkdtempSync(join(tmpdir(), "thinny-loop-mandatory-"));
  tempParents.push(parent);
  return join(parent, "sessions");
}

describe("a mandatory ask under thinnyApprovals never (Ruling P3-g)", () => {
  const REASON = 'Asks: "computer_click" acts on your screen. You asked to be asked before each action.';

  test("the turn still stops for the approval, and an allow runs the tool once", async () => {
    const tool = makeTool("mcp__thinnytt__computer_click", () => ({
      decision: "ask",
      reason: REASON,
      mandatory: true,
    }));
    const model = new ScriptedModel([
      { toolCalls: [toolCall("mcp__thinnytt__computer_click", { x: 1, y: 2 })] },
      { content: "Done." },
    ]);
    const approvals: TurnApprovalRequest[] = [];
    const hooks: TurnCallbacks = {
      onApprovalRequest: async (request) => {
        approvals.push(request);
        return "allow";
      },
    };
    const outcome = await runAgentTurn({
      route: ROUTE,
      client: model,
      tools: [tool],
      nativeSessionId: null,
      cwd: "/tmp/proj",
      prompt: "p",
      model: "",
      autoCompactPercent: null,
      approvals: "never",
      deniedTools: undefined,
      callbacks: hooks,
      signal: undefined,
      sessionsDir: sessionsDir(),
      home: "/tmp/home",
    });
    // The question reached the owner even under "never", with the reason.
    expect(approvals).toHaveLength(1);
    expect(approvals[0]!.toolName).toBe("mcp__thinnytt__computer_click");
    expect(approvals[0]!.description).toBe(REASON);
    // Allowed, so the tool ran exactly once, with the approval given.
    expect(tool.runs).toHaveLength(1);
    expect(tool.runs[0]!.approved).toBe(true);
    expect(outcome.result.ok).toBe(true);
    expect(outcome.result.outputText).toBe("Done.");
  });

  test("the turn waits while the owner holds the card, and a refusal never runs the tool", async () => {
    const tool = makeTool("mcp__thinnytt__computer_click", () => ({
      decision: "ask",
      reason: REASON,
      mandatory: true,
    }));
    const model = new ScriptedModel([
      { toolCalls: [toolCall("mcp__thinnytt__computer_click", { x: 1, y: 2 })] },
      { content: "Done." },
    ]);
    let releaseApproval: ((answer: "allow" | "deny") => void) | null = null;
    const held = new Promise<"allow" | "deny">((resolve) => {
      releaseApproval = resolve;
    });
    const approvals: TurnApprovalRequest[] = [];
    const outcomePromise = runAgentTurn({
      route: ROUTE,
      client: model,
      tools: [tool],
      nativeSessionId: null,
      cwd: "/tmp/proj",
      prompt: "p",
      model: "",
      autoCompactPercent: null,
      approvals: "never",
      deniedTools: undefined,
      callbacks: {
        onApprovalRequest: (request) => {
          approvals.push(request);
          return held;
        },
      },
      signal: undefined,
      sessionsDir: sessionsDir(),
      home: "/tmp/home",
    });
    // The turn reached the ask and stays there under "never": the tool has not run.
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(approvals).toHaveLength(1);
    expect(tool.runs).toHaveLength(0);
    let settled = false;
    void outcomePromise.then(() => {
      settled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(settled).toBe(false);
    // Refused: the tool never runs, the model reads the refusal.
    releaseApproval!("deny");
    const outcome = await outcomePromise;
    expect(tool.runs).toHaveLength(0);
    const toolMessage = model.requests[1]!.messages.at(-1);
    expect(toolMessage?.content).toContain("Refused by the owner");
    expect(outcome.result.ok).toBe(true);
  });

  test("a mandatory ask with no approval callback is refused, never run", async () => {
    const tool = makeTool("mcp__thinnytt__computer_click", () => ({
      decision: "ask",
      reason: REASON,
      mandatory: true,
    }));
    const model = new ScriptedModel([
      { toolCalls: [toolCall("mcp__thinnytt__computer_click", { x: 1, y: 2 })] },
      { content: "Done." },
    ]);
    const outcome = await runAgentTurn({
      route: ROUTE,
      client: model,
      tools: [tool],
      nativeSessionId: null,
      cwd: "/tmp/proj",
      prompt: "p",
      model: "",
      autoCompactPercent: null,
      approvals: "never",
      deniedTools: undefined,
      callbacks: {},
      signal: undefined,
      sessionsDir: sessionsDir(),
      home: "/tmp/home",
    });
    expect(tool.runs).toHaveLength(0);
    const toolMessage = model.requests[1]!.messages.at(-1);
    expect(toolMessage?.content).toContain("Refused by the owner");
    expect(outcome.result.ok).toBe(true);
  });

  test("a plain ask still runs on its own under never (P2-r holds)", async () => {
    const tool = makeTool("bash", () => ({ decision: "ask", reason: "Asks: outside the folder of work." }));
    const model = new ScriptedModel([
      { toolCalls: [toolCall("bash", { command: "git push" })] },
      { content: "Done." },
    ]);
    const approvals: TurnApprovalRequest[] = [];
    const hooks: TurnCallbacks = {
      onApprovalRequest: async (request) => {
        approvals.push(request);
        return "deny";
      },
    };
    const outcome = await runAgentTurn({
      route: ROUTE,
      client: model,
      tools: [tool],
      nativeSessionId: null,
      cwd: "/tmp/proj",
      prompt: "p",
      model: "",
      autoCompactPercent: null,
      approvals: "never",
      deniedTools: undefined,
      callbacks: hooks,
      signal: undefined,
      sessionsDir: sessionsDir(),
      home: "/tmp/home",
    });
    expect(tool.runs).toHaveLength(1);
    expect(tool.runs[0]!.approved).toBe(true);
    expect(approvals).toHaveLength(0);
    expect(outcome.result.ok).toBe(true);
  });
});
