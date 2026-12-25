import { afterEach, describe, expect, test } from "bun:test";
import {
  ASSISTANT_KEY_VAR,
  DEFAULT_CAPABILITIES,
  type AgentAvailability,
  type AgentCapabilities,
  type AgentType,
  type AssistantProvider,
  type ThinnySettings,
} from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { MemoryByokKeyStore } from "../src/byok";
import { ThinnyDatabase } from "../src/db";
import { AssistantSupervisor } from "../src/assistant";
import { readOpenAiAssistantMessage } from "../src/model-stream";
import { ThinnyOrchestrator } from "../src/orchestrator";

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
// An invented key: these tests go as far as the request, which never leaves.
const SAVED = "fake-saved-key-for-tests";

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

async function start(
  options: { provider?: AssistantProvider; settings?: Partial<ThinnySettings>; byokKeys?: MemoryByokKeyStore } = {},
) {
  const db = new ThinnyDatabase(":memory:");
  db.updateSettings({
    assistantProvider: options.provider ?? "auto",
    language: "fr",
    assistantModel: "glm-5.3-flash",
    ...options.settings,
  });
  orchestrator = new ThinnyOrchestrator({
    db,
    autoDiscoverOnInit: false,
    adapters: { claude: new MockAdapter("claude"), hermes: new MockAdapter("hermes") },
  });
  await orchestrator.init();
  return { db, assistant: new AssistantSupervisor(orchestrator, { byokKeys: options.byokKeys }) };
}

/** What the model answered, turn by turn, as the provider gives a plain JSON body. */
type Answer = { content: string; finishReason?: string; toolCalls?: Array<{ name: string; arguments: string }> };

type ModelCall = {
  model: string;
  maxTokens: number;
  thinking: unknown;
  hasTools: boolean;
  messages: Array<{ role: string; content: unknown }>;
};

// Stands in for the model: each request gets the next answer of the script; a request past the
// last one gets it again. Records what each request asked.
function modelServer(script: readonly Answer[]): { calls: ModelCall[]; restore: () => void } {
  const real = globalThis.fetch;
  const calls: ModelCall[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    const answer = script[Math.min(calls.length, script.length - 1)]!;
    const anthropic = String(input).startsWith("https://api.anthropic.com/v1/messages");
    calls.push({
      model: String(body.model),
      maxTokens: Number(body.max_tokens),
      thinking: body.thinking ?? null,
      hasTools: Array.isArray(body.tools) && body.tools.length > 0,
      messages: (body.messages as Array<{ role: string; content: unknown }>).map((m) => ({
        role: m.role,
        content: m.content,
      })),
    });
    if (anthropic) {
      // The dialect of Anthropic: blocks of text or of tool use, and why it stopped.
      const blocks: unknown[] = [];
      if (answer.content) blocks.push({ type: "text", text: answer.content });
      for (const [index, call] of (answer.toolCalls ?? []).entries()) {
        let input: unknown = {};
        try {
          input = JSON.parse(call.arguments);
        } catch {
          input = {};
        }
        blocks.push({ type: "tool_use", id: `call-${calls.length - 1}-${index}`, name: call.name, input });
      }
      return new Response(
        JSON.stringify({ content: blocks, stop_reason: answer.toolCalls ? "tool_use" : answer.content ? "end_turn" : "max_tokens" }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response(
      JSON.stringify({
        choices: [
          {
            finish_reason: answer.finishReason ?? (answer.toolCalls ? "tool_calls" : "stop"),
            message: {
              role: "assistant",
              content: answer.content,
              ...(answer.toolCalls
                ? {
                    tool_calls: answer.toolCalls.map((call, index) => ({
                      id: `call-${calls.length - 1}-${index}`,
                      type: "function",
                      function: { name: call.name, arguments: call.arguments },
                    })),
                  }
                : {}),
            },
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;
  return { calls, restore: () => void (globalThis.fetch = real) };
}

const orderTool = (name: string, args: string, finishReason = "tool_calls"): Answer => ({
  content: "",
  finishReason,
  toolCalls: [{ name, arguments: args }],
});

describe("the end of a turn of the assistant", () => {
  test("an empty answer of the model is asked again, and the second answer is the reply", async () => {
    await withoutKeyVariables(async () => {
      process.env[ASSISTANT_KEY_VAR] = SAVED;
      // Seen on 2026-12-18 at 23:27: the reasoning of glm-4.5-air used the whole budget and the
      // answer came back empty (finish "length"), and the daemon answered "OK".
      const model = modelServer([
        { content: "", finishReason: "length" },
        { content: "Tes Documents ne font que 22 Go : les 203 Go sont ailleurs." },
      ]);
      try {
        const { assistant } = await start();
        const reply = await assistant.handleMessage({ text: "Voila la sortie du terminal", source: "text", language: "fr" });
        expect(reply.replyText).toBe("Tes Documents ne font que 22 Go : les 203 Go sont ailleurs.");
        expect(model.calls.length).toBe(2);
        // The second ask leaves the reasoning out and gives the answer room.
        expect(model.calls[1]!.thinking).toEqual({ type: "disabled" });
        expect(model.calls[1]!.hasTools).toBe(false);
        expect(model.calls[1]!.maxTokens).toBeGreaterThan(600);
        expect(model.calls[1]!.model).toBe(model.calls[0]!.model);
      } finally {
        model.restore();
      }
    });
  });

  test("an answer cut by the budget is asked again whole", async () => {
    await withoutKeyVariables(async () => {
      const model = modelServer([
        { content: "Les 203 Go viennent de", finishReason: "length" },
        { content: "Les 203 Go viennent de ton dossier Library." },
      ]);
      try {
        process.env[ASSISTANT_KEY_VAR] = SAVED;
        const { assistant } = await start();
        const reply = await assistant.handleMessage({ text: "Alors ?", source: "text", language: "fr" });
        expect(reply.replyText).toBe("Les 203 Go viennent de ton dossier Library.");
      } finally {
        model.restore();
      }
    });
  });

  test("when the model answers nothing twice, the reply says so and never OK", async () => {
    await withoutKeyVariables(async () => {
      const model = modelServer([{ content: "", finishReason: "length" }]);
      try {
        process.env[ASSISTANT_KEY_VAR] = SAVED;
        const { assistant } = await start();
        const reply = await assistant.handleMessage({ text: "Voila la sortie du terminal", source: "text", language: "fr" });
        expect(reply.replyText).not.toBe("OK");
        expect(reply.replyText).not.toContain("OK");
        expect(reply.replyText.length).toBeGreaterThan(40);
        expect(model.calls.length).toBe(2);
      } finally {
        model.restore();
      }
    });
  });

  test("a complete answer is given as it is, without a second ask", async () => {
    await withoutKeyVariables(async () => {
      const model = modelServer([{ content: "Tout va bien." }]);
      try {
        process.env[ASSISTANT_KEY_VAR] = SAVED;
        const { assistant } = await start();
        const reply = await assistant.handleMessage({ text: "Comment ça va ?", source: "text", language: "fr" });
        expect(reply.replyText).toBe("Tout va bien.");
        expect(model.calls.length).toBe(1);
      } finally {
        model.restore();
      }
    });
  });

  test("past its last tool turn, the model is asked once more to answer, without tools", async () => {
    await withoutKeyVariables(async () => {
      const script: Answer[] = Array.from({ length: 10 }, () => orderTool("list_projects", "{}"));
      script.push({ content: "J'ai lu tes projets dix fois : il y en a deux." });
      const model = modelServer(script);
      try {
        process.env[ASSISTANT_KEY_VAR] = SAVED;
        const { assistant } = await start();
        const reply = await assistant.handleMessage({ text: "Quels sont mes projets ?", source: "text", language: "fr" });
        expect(reply.replyText).toBe("J'ai lu tes projets dix fois : il y en a deux.");
        expect(model.calls.length).toBe(11);
        expect(model.calls[10]!.hasTools).toBe(false);
        expect(reply.actions.length).toBe(10);
      } finally {
        model.restore();
      }
    });
  });

  test("when the model keeps calling tools past its last turn, the reply says what failed", async () => {
    await withoutKeyVariables(async () => {
      const model = modelServer(Array.from({ length: 12 }, () => orderTool("list_projects", "{}")));
      try {
        process.env[ASSISTANT_KEY_VAR] = SAVED;
        const { assistant } = await start();
        const reply = await assistant.handleMessage({ text: "Quels sont mes projets ?", source: "text", language: "fr" });
        expect(reply.replyText).not.toContain("Actions executees.");
        // The last ask stays inside the budget of turns of tools.
        expect(model.calls.filter((call) => call.hasTools).length).toBe(10);
        // What was done is said, and that the turn ended without an answer.
        expect(reply.replyText).toContain("list_projects");
        expect(reply.speechText).not.toBe(reply.replyText);
        expect(reply.speechText.length).toBeGreaterThan(10);
      } finally {
        model.restore();
      }
    });
  });

  test("a tool refused at the last turns is named with its reason in the reply", async () => {
    await withoutKeyVariables(async () => {
      const model = modelServer(
        Array.from({ length: 12 }, () => orderTool("continue_session", '{"session":"aucune","prompt":"vas-y"}')),
      );
      try {
        process.env[ASSISTANT_KEY_VAR] = SAVED;
        const { assistant } = await start();
        const reply = await assistant.handleMessage({ text: "Continue la session aucune", source: "text", language: "fr" });
        expect(reply.replyText).toContain("continue_session");
        expect(reply.replyText).toMatch(/Session not found|Refused/);
        expect(reply.replyText).not.toContain("Actions executees.");
      } finally {
        model.restore();
      }
    });
  });
});

describe("the arguments of a tool call", () => {
  test("arguments that arrive cut are said to the model and never read as empty", async () => {
    await withoutKeyVariables(async () => {
      const model = modelServer([
        orderTool("continue_session", '{"session":"aucune","prompt":"va', "length"),
        { content: "Je n'ai pas pu envoyer l'ordre." },
      ]);
      try {
        process.env[ASSISTANT_KEY_VAR] = SAVED;
        const { assistant } = await start();
        const reply = await assistant.handleMessage({ text: "Continue la session aucune", source: "text", language: "fr" });
        expect(reply.replyText).toBe("Je n'ai pas pu envoyer l'ordre.");
        // The tool was not run on an empty request, and the model was told why it got nothing.
        expect(reply.actions).toHaveLength(1);
        expect(reply.actions[0]!.ok).toBe(false);
        expect(reply.actions[0]!.summary).toContain("cut");
        const toolMessage = model.calls[1]!.messages.find((message) => message.role === "tool");
        expect(toolMessage).toBeDefined();
        expect(String(toolMessage!.content)).toContain("cut");
        expect(String(toolMessage!.content)).not.toContain("Session not found");
      } finally {
        model.restore();
      }
    });
  });
});

describe("the budget of a turn", () => {
  test("the light lane leaves the reasoning out, the deep one keeps it", async () => {
    await withoutKeyVariables(async () => {
      const model = modelServer([{ content: "Réponse." }]);
      try {
        process.env[ASSISTANT_KEY_VAR] = SAVED;
        const { assistant } = await start();
        await assistant.handleMessage({ text: "Comment ça va ?", source: "text", language: "fr" });
        await assistant.handleMessage({
          text: "Analyse l'architecture du démon et propose une refonte",
          source: "text",
          language: "fr",
        });
        expect(model.calls.map((call) => call.model)).toEqual(["glm-4.5-air", "glm-5.3-flash"]);
        expect(model.calls[0]!.thinking).toEqual({ type: "disabled" });
        expect(model.calls[0]!.maxTokens).toBeGreaterThanOrEqual(2000);
        expect(model.calls[1]!.thinking).not.toEqual({ type: "disabled" });
        expect(model.calls[1]!.maxTokens).toBeGreaterThan(600);
      } finally {
        model.restore();
      }
    });
  });
});

describe("the reply of the model as it is read", () => {
  const events = (pieces: readonly unknown[], finish: string | null) => {
    const encoder = new TextEncoder();
    const lines = pieces.map((piece) => `data: ${JSON.stringify({ choices: [{ delta: piece }] })}\n\n`);
    if (finish) lines.push(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: finish }] })}\n\n`);
    lines.push("data: [DONE]\n\n");
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const line of lines) controller.enqueue(encoder.encode(line));
        controller.close();
      },
    });
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  };

  test("a streamed answer keeps the reason the provider stopped it", async () => {
    const cut = await readOpenAiAssistantMessage(events([{ content: "Les 203 Go vienn" }], "length"));
    expect(cut.content).toBe("Les 203 Go vienn");
    expect(cut.finish_reason).toBe("length");

    const whole = await readOpenAiAssistantMessage(events([{ content: "Une réponse entière." }], "stop"));
    expect(whole.finish_reason).toBe("stop");
  });

  test("an answer that is not a stream keeps its reason too", async () => {
    const res = new Response(
      JSON.stringify({ choices: [{ finish_reason: "length", message: { role: "assistant", content: "" } }] }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
    const msg = await readOpenAiAssistantMessage(res);
    expect(msg.content).toBe("");
    expect(msg.finish_reason).toBe("length");
  });
});

describe("the end of a turn on the other routes", () => {
  test("an empty Anthropic answer is asked again, without tools, and never given as OK", async () => {
    await withoutKeyVariables(async () => {
      const model = modelServer([{ content: "" }, { content: "Voila la reponse entiere." }]);
      try {
        process.env.ANTHROPIC_API_KEY = "fake-anthropic-key-for-tests";
        const { assistant } = await start({ provider: "anthropic" });
        const reply = await assistant.handleMessage({ text: "Alors ?", source: "text", language: "fr" });
        expect(reply.replyText).toBe("Voila la reponse entiere.");
        expect(model.calls.length).toBe(2);
        expect(model.calls[1]!.hasTools).toBe(false);
        expect(model.calls[1]!.maxTokens).toBeGreaterThan(600);
      } finally {
        model.restore();
      }
    });
  });

  test("an Anthropic model that answers nothing twice is said so, not OK", async () => {
    await withoutKeyVariables(async () => {
      const model = modelServer([{ content: "" }]);
      try {
        process.env.ANTHROPIC_API_KEY = "fake-anthropic-key-for-tests";
        const { assistant } = await start({ provider: "anthropic" });
        const reply = await assistant.handleMessage({ text: "Alors ?", source: "text", language: "fr" });
        expect(reply.replyText).not.toBe("OK");
        expect(reply.replyText.length).toBeGreaterThan(40);
      } finally {
        model.restore();
      }
    });
  });

  test("on a lane BYOK, an empty answer is asked again and never given as OK", async () => {
    await withoutKeyVariables(async () => {
      const model = modelServer([{ content: "" }, { content: "Reponse de la voie BYOK." }]);
      try {
        const byokKeys = new MemoryByokKeyStore();
        await byokKeys.set("openai", "sk-openai-key-for-tests-0001");
        const { assistant } = await start({
          settings: { byokEnabled: true, byokFlash: { providerId: "openai", model: "gpt-4o-mini" } },
          byokKeys,
        });
        const reply = await assistant.handleMessage({ text: "Comment ça va ?", source: "text", language: "fr" });
        expect(reply.replyText).toBe("Reponse de la voie BYOK.");
        expect(model.calls.length).toBe(2);
        expect(model.calls[1]!.hasTools).toBe(false);
        expect(model.calls[1]!.maxTokens).toBeGreaterThan(600);
      } finally {
        model.restore();
      }
    });
  });

  test("on a lane BYOK, a turn that ran out of tools does not end on a fixed sentence", async () => {
    await withoutKeyVariables(async () => {
      const model = modelServer(Array.from({ length: 12 }, () => orderTool("list_projects", "{}")));
      try {
        const byokKeys = new MemoryByokKeyStore();
        await byokKeys.set("openai", "sk-openai-key-for-tests-0001");
        const { assistant } = await start({
          settings: { byokEnabled: true, byokFlash: { providerId: "openai", model: "gpt-4o-mini" } },
          byokKeys,
        });
        const reply = await assistant.handleMessage({ text: "Quels sont mes projets ?", source: "text", language: "fr" });
        expect(reply.replyText).not.toContain("Actions executees.");
        expect(reply.replyText).toContain("list_projects");
        // The last ask carries no tool: the model can only answer.
        expect(model.calls.filter((call) => call.hasTools).length).toBe(10);
      } finally {
        model.restore();
      }
    });
  });
});
