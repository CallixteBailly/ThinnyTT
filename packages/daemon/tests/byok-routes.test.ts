import { afterEach, describe, expect, test } from "bun:test";
import type { AgentAvailability, AgentType } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { MemoryByokKeyStore } from "../src/byok";
import { ThinnyDatabase } from "../src/db";
import { JarvisSupervisor } from "../src/jarvis";
import { ThinnyOrchestrator } from "../src/orchestrator";
import { MemorySecretStore } from "../src/secrets";
import { createDaemonServer, type DaemonServerHandle } from "../src/server";

class QuietAdapter implements AgentAdapter {
  public readonly agentType: AgentType;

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
});

// An invented key: nothing here reaches a provider or the Keychain of the machine.
const KEY = "sk-openai-key-for-routes-0001";
// The keys of the machine running the tests must not decide what these tests see.
const KEY_VARS = [
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "MISTRAL_API_KEY",
  "GROQ_API_KEY",
  "OPENROUTER_API_KEY",
  "XAI_API_KEY",
  "DEEPSEEK_API_KEY",
  "THINNY_CUSTOM_LLM_API_KEY",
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

async function startServer() {
  const db = new ThinnyDatabase(":memory:");
  db.updateSettings({
    language: "fr",
    byokEnabled: true,
    byokFlash: { providerId: "openai", model: "gpt-4o-mini" },
    byokDeep: { providerId: "anthropic", model: "" },
  });
  const orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false });
  const byokKeys = new MemoryByokKeyStore();
  const jarvis = new JarvisSupervisor(orchestrator, { byokKeys });
  handle = await createDaemonServer({
    port: 0,
    writeDaemonJson: false,
    uiDir: "",
    orchestrator,
    jarvis,
    secrets: new MemorySecretStore(),
    byokKeys,
    computerUseSocket: false,
  });
  const headers = {
    Authorization: `Bearer ${handle.token}`,
    "Content-Type": "application/json",
  };
  return { baseUrl: handle.baseUrl, headers, byokKeys };
}

// The routes of the keys BYOK: what the settings page reads and writes, and what it is told.

describe("the routes of the keys BYOK", () => {
  test("the page says which keys are there, and never a key", async () => {
    await withoutKeyVariables(async () => {
      const { baseUrl, headers, byokKeys } = await startServer();
      await byokKeys.set("openai", KEY);

      const res = await fetch(`${baseUrl}/api/byok/providers`, { headers });
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).not.toContain(KEY);
      const payload = JSON.parse(text) as {
        providers: Array<{ id: string; label: string; keySaved: boolean; envKey: boolean; models: string[] }>;
        anyKeyConfigured: boolean;
        customBaseUrl: string;
      };
      expect(payload.providers.map((provider) => provider.id)).toEqual([
        "openai",
        "anthropic",
        "google",
        "mistral",
        "groq",
        "openrouter",
        "xai",
        "deepseek",
        "custom",
      ]);
      const openai = payload.providers.find((provider) => provider.id === "openai")!;
      expect(openai).toMatchObject({ keySaved: true, envKey: false, label: "OpenAI" });
      expect(openai.models.length).toBeGreaterThan(0);
      const google = payload.providers.find((provider) => provider.id === "google")!;
      expect(google.keySaved).toBe(false);
      expect(payload.anyKeyConfigured).toBe(true);
    });
  });

  test("a key is saved, refused, and cleared, and is never sent back", async () => {
    await withoutKeyVariables(async () => {
      const { baseUrl, headers, byokKeys } = await startServer();

      const saved = await fetch(`${baseUrl}/api/byok/keys/openai`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ value: KEY }),
      });
      expect(saved.status).toBe(200);
      const savedText = await saved.text();
      expect(savedText).not.toContain(KEY);
      expect(JSON.parse(savedText)).toEqual({ saved: true });
      expect(await byokKeys.get("openai")).toBe(KEY);

      const refused = await fetch(`${baseUrl}/api/byok/keys/openai`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ value: "deux mots" }),
      });
      expect(refused.status).toBe(400);
      expect((await refused.json()).saved).toBe(false);
      expect(await byokKeys.get("openai")).toBe(KEY);

      const unknown = await fetch(`${baseUrl}/api/byok/keys/nope`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ value: KEY }),
      });
      expect(unknown.status).toBe(404);

      const cleared = await fetch(`${baseUrl}/api/byok/keys/openai`, { method: "DELETE", headers });
      expect(cleared.status).toBe(200);
      expect((await cleared.json()).saved).toBe(false);
      expect(await byokKeys.get("openai")).toBeNull();
    });
  });

  test("a key is neither saved nor cleared without the bearer token", async () => {
    await withoutKeyVariables(async () => {
      const { baseUrl, byokKeys } = await startServer();
      const saved = await fetch(`${baseUrl}/api/byok/keys/openai`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value: KEY }),
      });
      expect(saved.status).toBe(401);
      expect(await byokKeys.get("openai")).toBeNull();
      const cleared = await fetch(`${baseUrl}/api/byok/keys/openai`, { method: "DELETE" });
      expect(cleared.status).toBe(401);
    });
  });

  test("the test asks the provider itself, and says its verdict without the key", async () => {
    await withoutKeyVariables(async () => {
      const { baseUrl, headers } = await startServer();
      const realFetch = globalThis.fetch;
      const asked: Array<{ url: string; authorization: string | undefined; body: Record<string, unknown> }> = [];
      let status = 200;
      // Only the hosts of the providers are stood in for: the requests of the test to the daemon
      // itself keep going through the real fetch.
      const PROVIDER_HOSTS = ["https://api.openai.com/", "https://api.anthropic.com/", "https://generativelanguage.googleapis.com/"];
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (!PROVIDER_HOSTS.some((host) => url.startsWith(host))) {
          return realFetch(input, init);
        }
        asked.push({
          url,
          authorization: (init?.headers as Record<string, string> | undefined)?.authorization,
          body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
        });
        return new Response(
          status === 200
            ? JSON.stringify({ choices: [{ message: { role: "assistant", content: "ok" } }] })
            : JSON.stringify({ error: { message: `bad key ${KEY}` } }),
          { status, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch;

      try {
        // No key typed and none saved: the test says so instead of asking.
        const withoutKey = await fetch(`${baseUrl}/api/byok/keys/openai/test`, {
          method: "POST",
          headers,
          body: JSON.stringify({ model: "gpt-4o-mini" }),
        });
        expect(await withoutKey.json()).toMatchObject({ ok: false, error: "No key to test" });

        // A key typed in the field is judged before it is saved.
        const typed = await fetch(`${baseUrl}/api/byok/keys/openai/test`, {
          method: "POST",
          headers,
          body: JSON.stringify({ value: KEY, model: "gpt-4o-mini" }),
        });
        const typedText = await typed.text();
        expect(JSON.parse(typedText)).toMatchObject({ ok: true, status: 200, error: null });
        expect(typedText).not.toContain(KEY);
        expect(asked.at(-1)).toMatchObject({ url: "https://api.openai.com/v1/chat/completions" });
        expect(asked.at(-1)!.authorization).toBe(`Bearer ${KEY}`);
        expect(asked.at(-1)!.body).toMatchObject({ model: "gpt-4o-mini", max_tokens: 1 });

        // A key the provider refuses: the verdict says the refusal, and never the key.
        status = 401;
        const refused = await fetch(`${baseUrl}/api/byok/keys/openai/test`, {
          method: "POST",
          headers,
          body: JSON.stringify({ value: KEY, model: "gpt-4o-mini" }),
        });
        const refusedText = await refused.text();
        const refusedBody = JSON.parse(refusedText) as { ok: boolean; status: number | null; error: string | null };
        expect(refusedBody).toMatchObject({ ok: false, status: 401 });
        expect(refusedBody.error).toContain("Key refused");
        expect(refusedText).not.toContain(KEY);

        // The saved key is judged when none is typed.
        await fetch(`${baseUrl}/api/byok/keys/openai`, { method: "PUT", headers, body: JSON.stringify({ value: KEY }) });
        status = 200;
        const saved = await fetch(`${baseUrl}/api/byok/keys/openai/test`, {
          method: "POST",
          headers,
          body: JSON.stringify({ model: "gpt-4o-mini" }),
        });
        expect((await saved.json())).toMatchObject({ ok: true });

        // A provider that needs a model the settings do not name: the test says what is missing.
        const withoutModel = await fetch(`${baseUrl}/api/byok/keys/anthropic/test`, {
          method: "POST",
          headers,
          body: JSON.stringify({ value: KEY }),
        });
        expect(await withoutModel.json()).toMatchObject({ ok: false, error: "No model to test with" });
      } finally {
        globalThis.fetch = realFetch;
      }
    });
  });
});
