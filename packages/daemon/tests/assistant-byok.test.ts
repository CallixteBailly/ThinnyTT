import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnResult } from "../src/adapters/types";
import { MemoryByokKeyStore } from "../src/byok";
import { ThinnyDatabase } from "../src/db";
import { AssistantSupervisor } from "../src/assistant";
import { ThinnyOrchestrator } from "../src/orchestrator";

class QuietAdapter implements AgentAdapter {
  public readonly agentType: AgentType;
  public readonly capabilities: AgentCapabilities = { ...DEFAULT_CAPABILITIES };

  constructor(agentType: AgentType) {
    this.agentType = agentType;
  }

  public async detect(): Promise<AgentAvailability> {
    return {
      agentType: this.agentType,
      installed: false,
      binaryPath: null,
      acpAvailable: false,
      version: "none",
    };
  }

  public async discoverSessions() {
    return [];
  }

  public startOrContinueTurn(_opts: StartTurnOptions): {
    handle: { cancel: () => Promise<void> };
    resultPromise: Promise<TurnResult>;
  } {
    const resultPromise = Promise.resolve<TurnResult>({
      ok: false,
      nativeSessionId: null,
      outputText: "",
      summary: "",
      error: "not started in this test",
    });
    return { handle: { cancel: async () => undefined }, resultPromise };
  }
}

// Invented keys: these tests go as far as the request, which never leaves.
const OPENAI_KEY = "sk-openai-key-for-tests-0001";
const ANTHROPIC_KEY = "sk-ant-key-for-tests-0002";
const GROQ_KEY = "gsk-key-for-tests-0003";

const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";

/** A long briefing: more than the two hundred forty characters that send a turn to the deep model. */
const LONG_BRIEF =
  "Explique-moi en detail comment reorganiser larchitecture du module de routage du demon, " +
  "les invariants a garder, les etapes de la migration, les risques de regression sur les " +
  "commandes existantes, et ce quil faut tester avant de fusionner la branche.";

// The keys of the machine running the tests must not decide what these tests see.
const KEY_VARS = [
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "GEMINI_API_KEY",
  "GROQ_API_KEY",
  "DEEPSEEK_API_KEY",
  "MISTRAL_API_KEY",
  "OPENROUTER_API_KEY",
  "XAI_API_KEY",
  "THINNY_CUSTOM_LLM_API_KEY",
  "THINNY_ASSISTANT_KEY",
] as const;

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

let orchestrator: ThinnyOrchestrator | null = null;

afterEach(() => {
  orchestrator = null;
});

beforeEach(() => {
  // The stand-in of the model is put back between two tests.
  globalThis.fetch = realFetch;
});

const realFetch = globalThis.fetch;

interface ModelCall {
  url: string;
  authorization: string | null;
  xApiKey: string | null;
  model: string;
}

interface ModelStandIn {
  calls: ModelCall[];
  restore: () => void;
}

/**
 * Stands in for the providers: each host answers with its own sentence, or refuses with its own
 * status. Anthropic answers in its dialect, the OpenAI-compatible ones in theirs.
 */
function modelStandIn(
  plan: Record<string, { content?: string; status?: number }>,
): ModelStandIn {
  const calls: ModelCall[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
    const headers = new Headers(init?.headers);
    calls.push({
      url,
      authorization: headers.get("authorization"),
      xApiKey: headers.get("x-api-key"),
      model: body.model ?? "",
    });
    const host = Object.keys(plan).find((one) => url.startsWith(one));
    const answer = host ? plan[host] : undefined;
    if (!answer || answer.status !== undefined) {
      return new Response("refused", { status: answer?.status ?? 500 });
    }
    if (url.startsWith(ANTHROPIC_URL)) {
      return new Response(JSON.stringify({ content: [{ type: "text", text: answer.content }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: answer.content } }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { calls, restore: () => void (globalThis.fetch = realFetch) };
}

async function start(
  patch: Parameters<ThinnyDatabase["updateSettings"]>[0],
  keys: Record<string, string>,
): Promise<{ db: ThinnyDatabase; assistant: AssistantSupervisor; byokKeys: MemoryByokKeyStore }> {
  const db = new ThinnyDatabase(":memory:");
  db.updateSettings({ language: "fr", assistantModel: "glm-5.3-flash", ...patch });
  orchestrator = new ThinnyOrchestrator({
    db,
    autoDiscoverOnInit: false,
    adapters: { claude: new QuietAdapter("claude"), hermes: new QuietAdapter("hermes") },
  });
  await orchestrator.init();
  const byokKeys = new MemoryByokKeyStore();
  for (const [providerId, key] of Object.entries(keys)) await byokKeys.set(providerId, key);
  return { db, assistant: new AssistantSupervisor(orchestrator, { byokKeys }), byokKeys };
}

describe("the two lanes of a turn with keys BYOK", () => {
  test("the short order goes to the flash provider, the reasoning to the deep one", async () => {
    await withoutKeyVariables(async () => {
      const model = modelStandIn({
        [OPENAI_URL]: { content: "Ça va très bien, merci !" },
        [ANTHROPIC_URL]: { content: "Voici comment je réorganiserais le routage." },
      });
      try {
        const { assistant } = await start(
          {
            byokEnabled: true,
            byokFlash: { providerId: "openai", model: "gpt-4o-mini" },
            byokDeep: { providerId: "anthropic", model: "claude-sonnet-4-6" },
          },
          { openai: OPENAI_KEY, anthropic: ANTHROPIC_KEY },
        );

        const short = await assistant.handleMessage({ text: "Comment ça va ?", source: "text", language: "fr" });
        expect(short.replyText).toBe("Ça va très bien, merci !");
        expect(model.calls).toHaveLength(1);
        expect(model.calls[0]).toMatchObject({ url: OPENAI_URL, model: "gpt-4o-mini" });
        expect(model.calls[0]!.authorization).toBe(`Bearer ${OPENAI_KEY}`);

        const deep = await assistant.handleMessage({ text: LONG_BRIEF, source: "text", language: "fr" });
        expect(deep.replyText).toBe("Voici comment je réorganiserais le routage.");
        expect(model.calls).toHaveLength(2);
        expect(model.calls[1]).toMatchObject({ url: ANTHROPIC_URL, model: "claude-sonnet-4-6" });
        expect(model.calls[1]!.xApiKey).toBe(ANTHROPIC_KEY);
        expect(model.calls[1]!.authorization).toBeNull();
      } finally {
        model.restore();
      }
    });
  });

  test("a provider whose key is refused hands the turn to the next one configured", async () => {
    await withoutKeyVariables(async () => {
      const model = modelStandIn({
        [OPENAI_URL]: { status: 401 },
        [GROQ_URL]: { content: "Répondu par le fournisseur de secours." },
      });
      try {
        const { assistant } = await start(
          {
            byokEnabled: true,
            byokFlash: { providerId: "openai", model: "gpt-4o-mini" },
            byokDeep: { providerId: "anthropic", model: "" },
          },
          { openai: OPENAI_KEY, groq: GROQ_KEY },
        );

        const reply = await assistant.handleMessage({ text: "Comment ça va ?", source: "text", language: "fr" });
        expect(reply.replyText).toBe("Répondu par le fournisseur de secours.");
        // Two calls: the primary refused, the fallback answered with its own model.
        expect(model.calls).toHaveLength(2);
        expect(model.calls[0]).toMatchObject({ url: OPENAI_URL, model: "gpt-4o-mini" });
        expect(model.calls[1]).toMatchObject({ url: GROQ_URL, model: "llama-3.3-70b-versatile" });
        expect(model.calls[1]!.authorization).toBe(`Bearer ${GROQ_KEY}`);
      } finally {
        model.restore();
      }
    });
  });

  test("a binding left on auto takes the provider the chat settings chose", async () => {
    await withoutKeyVariables(async () => {
      const model = modelStandIn({ [OPENAI_URL]: { content: "Dit par OpenAI." } });
      try {
        const { assistant } = await start(
          {
            assistantProvider: "openai",
            byokEnabled: true,
            byokFlash: { providerId: "auto", model: "" },
            byokDeep: { providerId: "auto", model: "" },
          },
          { openai: OPENAI_KEY, anthropic: ANTHROPIC_KEY },
        );

        const reply = await assistant.handleMessage({ text: "Bonjour !", source: "text", language: "fr" });
        expect(reply.replyText).toBe("Dit par OpenAI.");
        expect(model.calls).toHaveLength(1);
        expect(model.calls[0]).toMatchObject({ url: OPENAI_URL, model: "gpt-4o-mini" });
      } finally {
        model.restore();
      }
    });
  });

  test("no key at all leaves the turn without a model, and asks none", async () => {
    await withoutKeyVariables(async () => {
      const model = modelStandIn({});
      try {
        const { assistant } = await start(
          {
            assistantProvider: "openai",
            byokEnabled: true,
            byokFlash: { providerId: "openai", model: "gpt-4o-mini" },
            byokDeep: { providerId: "anthropic", model: "" },
          },
          {},
        );
        const reply = await assistant.handleMessage({ text: "Comment ça va ?", source: "text", language: "fr" });
        // No provider to go to: the assistant says it cannot chat, and no request left.
        expect(model.calls).toHaveLength(0);
        expect(reply.replyText.length).toBeGreaterThan(0);
      } finally {
        model.restore();
      }
    });
  });

  test("BYOK off keeps the turn on the provider of the settings, as before", async () => {
    await withoutKeyVariables(async () => {
      // The old way reads its key in the environment, which the BYOK way does not.
      process.env.OPENAI_API_KEY = OPENAI_KEY;
      const model = modelStandIn({ [OPENAI_URL]: { content: "Le chemin d'avant." } });
      try {
        const { assistant } = await start(
          {
            assistantProvider: "openai",
            byokEnabled: false,
            byokFlash: { providerId: "openai", model: "gpt-4o-mini" },
          },
          { openai: OPENAI_KEY },
        );
        const reply = await assistant.handleMessage({ text: "Bonjour !", source: "text", language: "fr" });
        expect(reply.replyText).toBe("Le chemin d'avant.");
        expect(model.calls).toHaveLength(1);
        // The settings name the model, and the fast lane keeps the light model of the provider.
        expect(model.calls[0]!.model).toBe("gpt-4o-mini");
      } finally {
        model.restore();
      }
    });
  });
});
