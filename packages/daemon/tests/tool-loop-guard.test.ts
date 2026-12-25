import { afterEach, describe, expect, test } from "bun:test";
import { ASSISTANT_KEY_VAR, DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { AssistantSupervisor } from "../src/assistant";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { MAX_IDENTICAL_ACTION_CALLS, ORDER_TOOLS, ToolLoopGuard } from "../src/tool-loop-guard";

class RecordingAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES };
  /** Turns the assistant really started. */
  public started = 0;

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
    this.started += 1;
    const text = `Mock ${this.agentType} done: ${opts.prompt}`;
    opts.callbacks.onDelta?.(text);
    return {
      handle: { cancel: async () => undefined },
      resultPromise: Promise.resolve({
        ok: true,
        nativeSessionId: null,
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

describe("ToolLoopGuard", () => {
  test("never refuses a tool that only reads", () => {
    const guard = new ToolLoopGuard();
    // Asking again for a state that changes is how a model waits.
    for (let i = 0; i < 12; i += 1) {
      expect(guard.check("list_sessions", { activeOnly: true }).blocked).toBe(false);
      expect(guard.check("computer_screenshot", {}).blocked).toBe(false);
      expect(guard.check("list_actions", { project: "delta" }).blocked).toBe(false);
    }
    expect(guard.check("computer_status", {}).blocked).toBe(false);
    expect(guard.check("get_weather", { city: "Rennes" }).blocked).toBe(false);
  });

  test("refuses an order given twice to the same target, whatever the order of its arguments", () => {
    const guard = new ToolLoopGuard();
    expect(guard.check("continue_session", { session: "abc", prompt: "Continue" }).blocked).toBe(false);
    const second = guard.check("continue_session", { prompt: "Continue", session: "abc" });
    expect(second.blocked).toBe(true);
    expect(second.reason).toContain("continue_session");
    // The same order to another session is another call.
    expect(guard.check("continue_session", { session: "other", prompt: "Continue" }).blocked).toBe(false);
    // Creating the same card twice in one message is the model gone round in circles.
    expect(guard.check("create_action", { project: "delta", title: "Ajouter un onglet" }).blocked).toBe(false);
    expect(guard.check("create_action", { project: "delta", title: "Ajouter un onglet" }).blocked).toBe(true);
    // Every order tool is watched: starting a session twice is never wanted.
    expect(Object.keys(ORDER_TOOLS).length).toBeGreaterThan(3);
    for (const tool of Object.keys(ORDER_TOOLS)) {
      const fresh = new ToolLoopGuard();
      expect(fresh.check(tool, {}).blocked).toBe(false);
      expect(fresh.check(tool, {}).blocked).toBe(true);
    }
  });

  test("lets a screen action repeat a few times, and refuses the one after", () => {
    const guard = new ToolLoopGuard();
    for (let i = 0; i < MAX_IDENTICAL_ACTION_CALLS; i += 1) {
      expect(guard.check("computer_key", { combo: "Down" }).blocked).toBe(false);
    }
    const refused = guard.check("computer_key", { combo: "Down" });
    expect(refused.blocked).toBe(true);
    expect(refused.reason).toContain("computer_key");
    // Another key is another action.
    expect(guard.check("computer_key", { combo: "Return" }).blocked).toBe(false);
  });

  test("counts again from one message to the next", () => {
    const guard = new ToolLoopGuard();
    guard.check("create_session", { prompt: "Un" });
    guard.reset();
    expect(guard.check("create_session", { prompt: "Un" }).blocked).toBe(false);
    expect(guard.check("create_session", { prompt: "Un" }).blocked).toBe(true);
  });

  test("is not what stops a confirmation: the yes of the user is, and a proposal runs once anyway", () => {
    // A confirmation refused for lack of a yes keeps its own reason when the model asks again.
    expect(ORDER_TOOLS["confirm_action"]).toBeUndefined();
  });
});

describe("AssistantSupervisor and a model that repeats itself", () => {
  // An invented key: the requests of these tests stop at the stand-in below.
  const SAVED = "fake-saved-key-for-tests";
  const KEY_VARS = [
    "THINNY_LLM_API_KEY",
    "ZAI_API_KEY",
    "OPENROUTER_API_KEY",
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "THINNY_LLM_BASE_URL",
  ] as const;

  type Answer = { toolCalls: Array<{ name: string; arguments: string }> } | { text: string };

  // Stands in for the model: it answers from what the request holds, that is the number of tool
  // results the loop already gave it for the message being answered.
  function modelServer(answerFor: (toolResultsSoFar: number) => Answer): { restore: () => void } {
    const real = globalThis.fetch;
    let request = 0;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        messages: Array<{ role: string; content: unknown }>;
      };
      const answer = answerFor(body.messages.filter((message) => message.role === "tool").length);
      request += 1;
      const message =
        "toolCalls" in answer
          ? {
              role: "assistant",
              content: null,
              tool_calls: answer.toolCalls.map((item, index) => ({
                id: `call-${request}-${index}`,
                type: "function",
                function: item,
              })),
            }
          : { role: "assistant", content: answer.text };
      return new Response(JSON.stringify({ choices: [{ message }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    return { restore: () => void (globalThis.fetch = real) };
  }

  async function start(adapter: RecordingAdapter) {
    const db = new ThinnyDatabase(":memory:");
    db.updateSettings({ assistantProvider: "auto", language: "fr", assistantModel: "glm-5.3-flash" });
    orchestrator = new ThinnyOrchestrator({
      db,
      autoDiscoverOnInit: false,
      adapters: { claude: adapter, hermes: new RecordingAdapter("hermes") },
    });
    await orchestrator.init();
    return new AssistantSupervisor(orchestrator);
  }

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

  test("starts the session once, refuses the next starts, and tells the model why", async () => {
    await withoutKeyVariables(async () => {
      process.env[ASSISTANT_KEY_VAR] = SAVED;
      const create = {
        name: "create_session",
        arguments: JSON.stringify({ agentType: "claude", prompt: "Ajoute les tests" }),
      };
      // A model gone round in circles: it asks for the same session until it is answered.
      const model = modelServer((toolResults) =>
        toolResults < 3 ? { toolCalls: [create] } : { text: "C'est lance." },
      );
      try {
        const adapter = new RecordingAdapter("claude");
        const assistant = await start(adapter);
        const reply = await assistant.handleMessage({
          text: "Lance Claude pour ajouter les tests",
          source: "text",
          language: "fr",
        });
        expect(reply.replyText).toBe("C'est lance.");
        expect(adapter.started).toBe(1);
        const starts = reply.actions.filter((action) => action.tool === "create_session");
        expect(starts.map((action) => action.ok)).toEqual([true, false, false]);
        expect(starts[1]!.summary).toContain("Refused");
      } finally {
        model.restore();
      }
    });
  });

  test("counts again from one message to the next", async () => {
    await withoutKeyVariables(async () => {
      process.env[ASSISTANT_KEY_VAR] = SAVED;
      const create = { name: "create_session", arguments: JSON.stringify({ agentType: "claude", prompt: "Meme ordre" }) };
      // Each message starts its session, then the model answers.
      const model = modelServer((toolResults) => (toolResults === 0 ? { toolCalls: [create] } : { text: "Fait." }));
      try {
        const adapter = new RecordingAdapter("claude");
        const assistant = await start(adapter);
        await assistant.handleMessage({ text: "Un premier ordre", source: "text", language: "fr" });
        await assistant.handleMessage({ text: "Un second ordre", source: "text", language: "fr" });
        // The same order in two messages is two orders: each starts its session.
        expect(adapter.started).toBe(2);
      } finally {
        model.restore();
      }
    });
  });
});
