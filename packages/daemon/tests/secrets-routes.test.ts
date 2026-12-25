import { afterEach, describe, expect, test } from "bun:test";
import { ASSISTANT_KEY_VAR, DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { ThinnyDatabase } from "../src/db";
import { AssistantSupervisor } from "../src/assistant";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { MemorySecretStore } from "../src/secrets";
import { createDaemonServer, type DaemonServerHandle } from "../src/server";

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
    handle: TurnHandle;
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

let handle: DaemonServerHandle | null = null;

afterEach(async () => {
  if (handle) {
    await handle.stop();
    handle = null;
  }
  // The key saved through the route went into the environment of this process.
  delete process.env[ASSISTANT_KEY_VAR];
});

// An invented key: nothing here reaches a model or the real Keychain.
const KEY = "fake-key-for-tests-only";
const KEY_VARS = [
  "THINNY_LLM_API_KEY",
  "ZAI_API_KEY",
  "OPENROUTER_API_KEY",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "THINNY_LLM_BASE_URL",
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

async function startServer() {
  const db = new ThinnyDatabase(":memory:");
  db.updateSettings({ assistantProvider: "auto", language: "fr", assistantModel: "glm-5.3-flash" });
  const orchestrator = new ThinnyOrchestrator({
    db,
    autoDiscoverOnInit: false,
    adapters: {
      claude: new QuietAdapter("claude"),
      zcode: new QuietAdapter("zcode"),
      hermes: new QuietAdapter("hermes"),
    },
  });
  const secrets = new MemorySecretStore();
  const assistant = new AssistantSupervisor(orchestrator);
  handle = await createDaemonServer({
    port: 0,
    writeDaemonJson: false,
    uiDir: "",
    orchestrator,
    assistant,
    secrets,
    computerUseSocket: false,
  });
  const headers = {
    Authorization: `Bearer ${handle.token}`,
    "Content-Type": "application/json",
  };
  return { baseUrl: handle.baseUrl, headers, secrets, assistant };
}

describe("API key of the assistant", () => {
  test("is saved, reported and deleted without ever being returned", async () => {
    const { baseUrl, headers, secrets } = await startServer();

    const before = await (await fetch(`${baseUrl}/api/models`, { headers })).json();
    expect(before.assistantKeySaved).toBe(false);

    const saved = await fetch(`${baseUrl}/api/assistant-key`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ value: KEY }),
    });
    expect(saved.status).toBe(200);
    const savedText = await saved.text();
    expect(savedText).not.toContain(KEY);
    expect(JSON.parse(savedText)).toEqual({ saved: true });
    expect(await secrets.get()).toBe(KEY);
    // The running daemon takes the key at once: no relaunch is needed.
    expect(process.env[ASSISTANT_KEY_VAR]).toBe(KEY);

    // A bad key changes nothing.
    const refused = await fetch(`${baseUrl}/api/assistant-key`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ value: "deux mots" }),
    });
    expect(refused.status).toBe(400);
    expect((await refused.json()).saved).toBe(false);
    expect(await secrets.get()).toBe(KEY);

    const after = await (await fetch(`${baseUrl}/api/models`, { headers })).json();
    expect(after.assistantKeySaved).toBe(true);
    expect(JSON.stringify(after)).not.toContain(KEY);

    const cleared = await fetch(`${baseUrl}/api/assistant-key`, { method: "DELETE", headers });
    expect(cleared.status).toBe(200);
    expect((await cleared.json()).saved).toBe(false);
    expect(await secrets.get()).toBeNull();
    expect(process.env[ASSISTANT_KEY_VAR]).toBeUndefined();
  });

  test("is neither saved nor deleted without the bearer token", async () => {
    const { baseUrl, secrets } = await startServer();
    const saved = await fetch(`${baseUrl}/api/assistant-key`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value: KEY }),
    });
    expect(saved.status).toBe(401);
    const cleared = await fetch(`${baseUrl}/api/assistant-key`, { method: "DELETE" });
    expect(cleared.status).toBe(401);
    expect(await secrets.get()).toBeNull();
  });

  test("makes the assistant answer through the model once saved", async () => {
    await withoutKeyVariables(async () => {
      const { baseUrl, headers, assistant } = await startServer();

      // No key: the assistant says it has no model.
      const first = await assistant.handleMessage({ text: "Comment ça va", source: "text", language: "fr" });
      expect(first.replyText).toContain("aucun modèle n'est configuré");

      // Saved through the route: the same assistant answers through the model.
      const saved = await fetch(`${baseUrl}/api/assistant-key`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ value: KEY }),
      });
      expect((await saved.json()).saved).toBe(true);

      const real = globalThis.fetch;
      const urls: string[] = [];
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        urls.push(String(input));
        return new Response(JSON.stringify({ choices: [{ message: { content: "Ça va bien." } }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }) as typeof fetch;
      try {
        const second = await assistant.handleMessage({ text: "Comment ça va", source: "text", language: "fr" });
        expect(second.replyText).toBe("Ça va bien.");
        expect(urls).toEqual(["https://api.z.ai/api/coding/paas/v4/chat/completions"]);
      } finally {
        globalThis.fetch = real;
      }
    });
  });
});
