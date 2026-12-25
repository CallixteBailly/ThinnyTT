import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ASSISTANT_KEY_VAR, DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { AssistantSupervisor, type AskModelOutcome } from "../src/assistant";
import { ThinnyDatabase } from "../src/db";
import { LLM_PROVIDERS } from "../src/llm-providers";
import { ThinnyOrchestrator } from "../src/orchestrator";

// An invented key, built at run time: these tests go as far as the request, which never leaves.
const ANTHROPIC_KEY = ["fake", "anthropic", "key", "for", "tests"].join("-");

const KEY_VARS = [
  "THINNY_LLM_API_KEY",
  "ZAI_API_KEY",
  "OPENROUTER_API_KEY",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "THINNY_LLM_BASE_URL",
  "THINNY_FAST_MODEL",
  "THINNY_DEEP_MODEL",
  "THINNY_ROUTE_LLM_FALLBACK",
  ASSISTANT_KEY_VAR,
] as const;

// The keys of the machine running the tests must not decide what these tests see.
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

class MockAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES };

  constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect(): Promise<AgentAvailability> {
    return {
      agentType: this.agentType,
      installed: true,
      binaryPath: `/mock/bin/${this.agentType}`,
      acpAvailable: false,
      version: "1.0.0-mock",
    };
  }

  public async discoverSessions() {
    return [];
  }

  public startOrContinueTurn(opts: StartTurnOptions): { handle: TurnHandle; resultPromise: Promise<TurnResult> } {
    const text = `Mock ${this.agentType} completed: ${opts.prompt}`;
    opts.callbacks.onDelta?.(text);
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({
        ok: true,
        nativeSessionId: `${this.agentType}-native`,
        outputText: text,
        summary: text,
      }),
    };
  }
}

let orchestrator: ThinnyOrchestrator | null = null;

afterEach(async () => {
  if (orchestrator) {
    await orchestrator.shutdown();
    orchestrator = null;
  }
});

async function startAnthropic() {
  const db = new ThinnyDatabase(":memory:");
  db.updateSettings({ assistantProvider: "anthropic", language: "fr", assistantModel: "claude-sonnet-4-6" });
  orchestrator = new ThinnyOrchestrator({
    db,
    autoDiscoverOnInit: false,
    adapters: { claude: new MockAdapter("claude"), hermes: new MockAdapter("hermes") },
  });
  await orchestrator.init();
  return { db, assistant: new AssistantSupervisor(orchestrator) };
}

type AnthropicAnswer = {
  text?: string;
  toolUses?: Array<{ id: string; name: string; input?: Record<string, unknown> }>;
};

type AnthropicCall = {
  url: string;
  apiKey: string | null;
  system: string;
  model: string;
  maxTokens: number;
  tools: Array<{ name: string }> | null;
  messages: Array<{ role: string; content: unknown }>;
};

/** Stands in for Anthropic: each request gets the next answer of the script, and the last one again past its end. */
function anthropicServer(script: readonly AnthropicAnswer[]): { calls: AnthropicCall[]; restore: () => void } {
  const real = globalThis.fetch;
  const calls: AnthropicCall[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    const answer = script[Math.min(calls.length, script.length - 1)]!;
    calls.push({
      url: String(input),
      apiKey: new Headers(init?.headers).get("x-api-key"),
      system: String(body.system ?? ""),
      model: String(body.model),
      maxTokens: Number(body.max_tokens),
      tools: Array.isArray(body.tools) ? (body.tools as Array<{ name: string }>) : null,
      messages: body.messages as Array<{ role: string; content: unknown }>,
    });
    const blocks: unknown[] = [];
    if (answer.text) blocks.push({ type: "text", text: answer.text });
    for (const use of answer.toolUses ?? []) {
      blocks.push({ type: "tool_use", id: use.id, name: use.name, input: use.input ?? {} });
    }
    return new Response(JSON.stringify({ content: blocks }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { calls, restore: () => void (globalThis.fetch = real) };
}

/** Stands in for a provider that refuses: the same answer, with the status given. */
function refusingServer(status: number): { calls: number; restore: () => void } {
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response("refused", { status });
  }) as unknown as typeof fetch;
  return { get calls() { return calls; }, restore: () => void (globalThis.fetch = real) };
}

type AskModelFn = (system: string, user: string, maxTokens: number, modelOverride?: string) => Promise<AskModelOutcome>;

/** `askModel` is private: the pin reads it the way the turn does. */
function askModelOf(assistant: AssistantSupervisor): AskModelFn {
  return (assistant as unknown as { askModel: AskModelFn }).askModel.bind(assistant);
}

describe("one ask of the model of the assistant", () => {
  test("a provider that refuses says the refusal, with its status and without the key", async () => {
    await withoutKeyVariables(async () => {
      process.env.ANTHROPIC_API_KEY = ANTHROPIC_KEY;
      const model = refusingServer(401);
      try {
        const { assistant } = await startAnthropic();
        const outcome = await askModelOf(assistant)("You answer briefly.", "Bonjour ?", 300);
        expect(outcome.kind).toBe("refused");
        if (outcome.kind === "refused") {
          expect(outcome.status).toBe(401);
          expect(outcome.message).toContain("401");
          expect(outcome.message).not.toContain(ANTHROPIC_KEY);
        }
        // The callers that only need the text read null from a refusal.
        expect(await assistant.askModelText("You answer briefly.", "Bonjour ?", 300)).toBeNull();
        expect(model.calls).toBeGreaterThanOrEqual(1);
      } finally {
        model.restore();
      }
    });
  });

  test("a provider that answers without a word says an empty answer, not a failure", async () => {
    await withoutKeyVariables(async () => {
      process.env.ANTHROPIC_API_KEY = ANTHROPIC_KEY;
      const model = anthropicServer([{ }]);
      try {
        const { assistant } = await startAnthropic();
        const outcome = await askModelOf(assistant)("You answer briefly.", "Bonjour ?", 300);
        expect(outcome).toEqual({ kind: "empty" });
        // The callers that only need the text read the empty answer as it is.
        expect(await assistant.askModelText("You answer briefly.", "Bonjour ?", 300)).toBe("");
        // One ask from the outcome, one from the text read: neither carried a tool.
        expect(model.calls).toHaveLength(2);
        expect(model.calls[0]!.tools).toBeNull();
        expect(model.calls[1]!.tools).toBeNull();
      } finally {
        model.restore();
      }
    });
  });

  test("a provider that cannot be reached says a network failure, apart from a refusal", async () => {
    await withoutKeyVariables(async () => {
      process.env.ANTHROPIC_API_KEY = ANTHROPIC_KEY;
      const real = globalThis.fetch;
      globalThis.fetch = (async () => {
        throw new Error("socket hang up");
      }) as unknown as typeof fetch;
      try {
        const { assistant } = await startAnthropic();
        const outcome = await askModelOf(assistant)("You answer briefly.", "Bonjour ?", 300);
        expect(outcome.kind).toBe("unreachable");
        if (outcome.kind === "unreachable") {
          expect(outcome.message).toContain("Network error");
        }
        expect(await assistant.askModelText("You answer briefly.", "Bonjour ?", 300)).toBeNull();
      } finally {
        globalThis.fetch = real;
      }
    });
  });
});

describe("the tool loop of the assistant on the client", () => {
  test("two rounds on Anthropic: a tool call, then the final text, the loop the client carries", async () => {
    await withoutKeyVariables(async () => {
      process.env.ANTHROPIC_API_KEY = ANTHROPIC_KEY;
      const model = anthropicServer([
        { toolUses: [{ id: "tu-1", name: "list_projects", input: {} }] },
        { text: "Il y a deux projets." },
      ]);
      try {
        const { assistant } = await startAnthropic();
        const reply = await assistant.handleMessage({ text: "Quels sont mes projets ?", source: "text", language: "fr" });
        expect(reply.replyText).toBe("Il y a deux projets.");
        expect(reply.actions.map((action) => action.tool)).toEqual(["list_projects"]);
        expect(model.calls).toHaveLength(2);
        // The request goes to the endpoint of the table, with the key in its header alone.
        expect(model.calls[0]!.url).toBe("https://api.anthropic.com/v1/messages");
        expect(model.calls[0]!.apiKey).toBe(ANTHROPIC_KEY);
        expect(model.calls[0]!.tools).not.toBeNull();
        expect(model.calls[0]!.system.length).toBeGreaterThan(0);
        expect(model.calls[0]!.maxTokens).toBeGreaterThan(600);
        // The second round carries the turn that asked for the tool, then its result.
        const turns = model.calls[1]!.messages;
        expect(turns[turns.length - 2]).toEqual({
          role: "assistant",
          content: [{ type: "tool_use", id: "tu-1", name: "list_projects", input: {} }],
        });
        const results = turns[turns.length - 1]!.content as Array<Record<string, unknown>>;
        expect(results[0]!.type).toBe("tool_result");
        expect(results[0]!.tool_use_id).toBe("tu-1");
        expect(typeof results[0]!.content).toBe("string");
      } finally {
        model.restore();
      }
    });
  });
});

describe("the sources of the assistant", () => {
  test("hold no endpoint of a provider, and no table of endpoints of their own", () => {
    const source = readFileSync(join(import.meta.dir, "..", "src", "assistant.ts"), "utf8");
    expect(source).not.toContain("staticEndpointForProvider");
    // The endpoints of the providers live in the table of llm-providers alone.
    for (const provider of Object.values(LLM_PROVIDERS)) {
      expect(source).not.toContain(`https://${provider.host}`);
    }
  });
});
