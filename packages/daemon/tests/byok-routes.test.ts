import { afterEach, describe, expect, test } from "bun:test";
import { BYOK_CUSTOM_PROVIDERS_MAX, DEFAULT_CAPABILITIES, type AgentAvailability, type AgentCapabilities, type AgentType, type ThinnySettings } from "@thinnytt/shared";
import type { AgentAdapter, StartTurnOptions, TurnHandle, TurnResult } from "../src/adapters/types";
import { MemoryByokKeyStore, type ByokKeyStore } from "../src/byok";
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

async function startServer(settings: Partial<ThinnySettings> = {}, keyStore?: ByokKeyStore) {
  const db = new ThinnyDatabase(":memory:");
  db.updateSettings({
    language: "fr",
    byokEnabled: true,
    byokFlash: { providerId: "openai", model: "gpt-4o-mini" },
    byokDeep: { providerId: "anthropic", model: "" },
    ...settings,
  });
  const orchestrator = new ThinnyOrchestrator({ db, autoDiscoverOnInit: false });
  const byokKeys = keyStore ?? new MemoryByokKeyStore();
  const assistant = new AssistantSupervisor(orchestrator, { byokKeys });
  handle = await createDaemonServer({
    port: 0,
    writeDaemonJson: false,
    uiDir: "",
    orchestrator,
    assistant,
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
        providers: Array<{
          id: string;
          label: string;
          keySaved: boolean;
          envKey: boolean;
          models: string[];
          custom?: boolean;
          name?: string;
          baseUrl?: string;
        }>;
        anyKeyConfigured: boolean;
        customBaseUrl: string;
      };
      // Nothing added by hand: the eight providers of the page, and no custom row.
      expect(payload.providers.map((provider) => provider.id)).toEqual([
        "openai",
        "anthropic",
        "google",
        "mistral",
        "groq",
        "openrouter",
        "xai",
        "deepseek",
      ]);
      const openai = payload.providers.find((provider) => provider.id === "openai")!;
      expect(openai).toMatchObject({ keySaved: true, envKey: false, label: "OpenAI" });
      expect(openai.models.length).toBeGreaterThan(0);
      const google = payload.providers.find((provider) => provider.id === "google")!;
      expect(google.keySaved).toBe(false);
      expect(payload.anyKeyConfigured).toBe(true);
      expect(payload.customBaseUrl).toBe("");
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

// The providers the owner adds by hand: written, corrected, erased, read for their models.

// Invented keys for the providers the owner adds: nothing here reaches the Keychain of the machine.
const OWN_KEY = "own-key-of-the-gateway-0002";
const TYPED_KEY = "own-key-typed-in-the-sheet-0003";
const EIGHT_PROVIDERS = ["openai", "anthropic", "google", "mistral", "groq", "openrouter", "xai", "deepseek"];

async function callJson(
  origin: string,
  path: string,
  method: string,
  headers: Record<string, string>,
  body?: Record<string, unknown>,
): Promise<{ status: number; text: string; json: Record<string, unknown> }> {
  const res = await fetch(`${origin}${path}`, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  return { status: res.status, text, json: JSON.parse(text) as Record<string, unknown> };
}

async function readPage(origin: string, headers: Record<string, string>) {
  const res = await fetch(`${origin}/api/byok/providers`, { headers });
  return (await res.json()) as {
    providers: Array<{ id: string; label: string; keySaved: boolean; models: string[]; custom?: boolean; name?: string; baseUrl?: string }>;
    customBaseUrl: string;
  };
}

async function readSettings(origin: string, headers: Record<string, string>): Promise<ThinnySettings> {
  const res = await fetch(`${origin}/api/settings`, { headers });
  return ((await res.json()) as { settings: ThinnySettings }).settings;
}

// Stands in for the endpoints of the providers the owner adds; what the test asks its own daemon
// keeps going through the real fetch.
function standInEndpoints(run: (asked: Array<{ url: string; authorization: string | undefined }>, set: (reply: string, status: number) => void) => Promise<void>): Promise<void> {
  const realFetch = globalThis.fetch;
  const ENDPOINTS = ["https://gateway.example.com/", "http://localhost:11434/"];
  const asked: Array<{ url: string; authorization: string | undefined }> = [];
  let status = 200;
  let reply = JSON.stringify({ data: [{ id: "model-a" }, { id: "model-b" }, { id: "model-b" }, "model-c"] });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!ENDPOINTS.some((endpoint) => url.startsWith(endpoint))) {
      return realFetch(input, init);
    }
    asked.push({
      url,
      authorization: (init?.headers as Record<string, string> | undefined)?.authorization,
    });
    return new Response(reply, { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return run(asked, (next, nextStatus) => {
    reply = next;
    status = nextStatus;
  }).finally(() => {
    globalThis.fetch = realFetch;
  });
}

describe("the providers the owner adds by hand", () => {
  test("a provider is added with its name, its address, its models and its key, and the page lists it", async () => {
    await withoutKeyVariables(async () => {
      const { baseUrl, headers, byokKeys } = await startServer();

      const first = await callJson(baseUrl, "/api/byok/custom", "POST", headers, {
        name: "Ollama",
        baseUrl: "http://localhost:11434/v1/",
        apiKey: OWN_KEY,
      });
      expect(first.status).toBe(201);
      expect(first.text).not.toContain(OWN_KEY);
      expect(first.json).toEqual({
        provider: { id: "custom", name: "Ollama", baseUrl: "http://localhost:11434/v1", models: [] },
      });
      expect(await byokKeys.get("custom")).toBe(OWN_KEY);

      // The models come as a text too: a line or a comma ends each, each once.
      const second = await callJson(baseUrl, "/api/byok/custom", "POST", headers, {
        name: "Gateway",
        baseUrl: "https://gateway.example.com/v1",
        models: "model-a\nmodel-b, model-a",
      });
      expect(second.status).toBe(201);
      expect(second.json).toEqual({
        provider: { id: "custom-2", name: "Gateway", baseUrl: "https://gateway.example.com/v1", models: ["model-a", "model-b"] },
      });

      const page = await readPage(baseUrl, headers);
      expect(page.providers.map((provider) => provider.id)).toEqual([...EIGHT_PROVIDERS, "custom", "custom-2"]);
      expect(JSON.stringify(page)).not.toContain(OWN_KEY);
      expect(page.providers.find((provider) => provider.id === "custom")).toMatchObject({
        custom: true,
        label: "Ollama",
        name: "Ollama",
        baseUrl: "http://localhost:11434/v1",
        keySaved: true,
      });
      expect(page.providers.find((provider) => provider.id === "custom-2")).toMatchObject({
        custom: true,
        label: "Gateway",
        models: ["model-a", "model-b"],
        keySaved: false,
      });
      // The endpoint the settings kept before the list existed follows the first of them.
      expect(page.customBaseUrl).toBe("http://localhost:11434/v1");
    });
  });

  test("a provider refused writes nothing: no name, a refused address, a key that is not one, no place left", async () => {
    await withoutKeyVariables(async () => {
      const { baseUrl, headers, byokKeys } = await startServer();

      const unnamed = await callJson(baseUrl, "/api/byok/custom", "POST", headers, {
        name: "  ",
        baseUrl: "https://gateway.example.com/v1",
      });
      expect(unnamed.status).toBe(400);
      expect(unnamed.json).toEqual({ error: "Name required" });

      const plain = await callJson(baseUrl, "/api/byok/custom", "POST", headers, {
        name: "Gateway",
        baseUrl: "http://gateway.example.com/v1",
      });
      expect(plain.status).toBe(400);
      expect(plain.json).toEqual({ error: "Endpoint refused" });

      const queried = await callJson(baseUrl, "/api/byok/custom", "POST", headers, {
        name: "Gateway",
        baseUrl: "https://gateway.example.com/v1?key=abc",
      });
      expect(queried.status).toBe(400);
      expect(queried.json).toEqual({ error: "Endpoint refused" });

      const badKey = await callJson(baseUrl, "/api/byok/custom", "POST", headers, {
        name: "Gateway",
        baseUrl: "https://gateway.example.com/v1",
        apiKey: "deux mots",
      });
      expect(badKey.status).toBe(400);
      expect(badKey.json).toEqual({ error: "Key refused", saved: false });

      expect(await byokKeys.get("custom")).toBeNull();
      expect((await readPage(baseUrl, headers)).providers.map((provider) => provider.id)).toEqual(EIGHT_PROVIDERS);
    });
  });

  test("the thirteenth provider is refused while the settings hold twelve", async () => {
    await withoutKeyVariables(async () => {
      const { baseUrl, headers } = await startServer({
        byokCustomProviders: Array.from({ length: BYOK_CUSTOM_PROVIDERS_MAX }, (_, index) => ({
          id: index === 0 ? "custom" : `custom-${index + 1}`,
          name: `Provider ${index + 1}`,
          baseUrl: `https://host${index + 1}.example.com/v1`,
          models: [],
        })),
      });
      const thirteenth = await callJson(baseUrl, "/api/byok/custom", "POST", headers, {
        name: "One more",
        baseUrl: "https://gateway.example.com/v1",
      });
      expect(thirteenth.status).toBe(400);
      expect(thirteenth.json).toEqual({ error: "Too many providers" });
    });
  });

  test("a provider is corrected: what the request leaves out keeps its value, a blank key keeps the saved one", async () => {
    await withoutKeyVariables(async () => {
      const { baseUrl, headers, byokKeys } = await startServer();
      await callJson(baseUrl, "/api/byok/custom", "POST", headers, {
        name: "Ollama",
        baseUrl: "http://localhost:11434/v1",
        models: ["qwen3:14b"],
        apiKey: OWN_KEY,
      });

      const renamed = await callJson(baseUrl, "/api/byok/custom/custom", "PATCH", headers, { name: "Ollama local" });
      expect(renamed.status).toBe(200);
      expect(renamed.json).toEqual({
        provider: { id: "custom", name: "Ollama local", baseUrl: "http://localhost:11434/v1", models: ["qwen3:14b"] },
      });
      expect(await byokKeys.get("custom")).toBe(OWN_KEY);

      const moved = await callJson(baseUrl, "/api/byok/custom/custom", "PATCH", headers, {
        baseUrl: "http://localhost:1234/v1",
        models: "llama3.1:8b",
        apiKey: "",
      });
      expect(moved.status).toBe(200);
      expect(moved.json).toEqual({
        provider: { id: "custom", name: "Ollama local", baseUrl: "http://localhost:1234/v1", models: ["llama3.1:8b"] },
      });
      expect(await byokKeys.get("custom")).toBe(OWN_KEY);

      const rekeyed = await callJson(baseUrl, "/api/byok/custom/custom", "PATCH", headers, { apiKey: TYPED_KEY });
      expect(rekeyed.status).toBe(200);
      expect(rekeyed.text).not.toContain(TYPED_KEY);
      expect(await byokKeys.get("custom")).toBe(TYPED_KEY);

      // A refused address or an empty name changes nothing.
      const refused = await callJson(baseUrl, "/api/byok/custom/custom", "PATCH", headers, {
        baseUrl: "http://gateway.example.com/v1",
        name: "Changed",
      });
      expect(refused.status).toBe(400);
      const blank = await callJson(baseUrl, "/api/byok/custom/custom", "PATCH", headers, { name: " " });
      expect(blank.status).toBe(400);
      const settings = await readSettings(baseUrl, headers);
      expect(settings.byokCustomProviders).toEqual([
        { id: "custom", name: "Ollama local", baseUrl: "http://localhost:1234/v1", models: ["llama3.1:8b"] },
      ]);
      expect(settings.byokCustomBaseUrl).toBe("http://localhost:1234/v1");

      // A provider of the page is not corrected here, nor an id that is not one, nor one that is gone.
      expect((await callJson(baseUrl, "/api/byok/custom/openai", "PATCH", headers, { name: "x" })).status).toBe(404);
      expect((await callJson(baseUrl, "/api/byok/custom/not-an-id", "PATCH", headers, { name: "x" })).status).toBe(404);
      expect((await callJson(baseUrl, "/api/byok/custom/custom-7", "PATCH", headers, { name: "x" })).status).toBe(404);
      expect((await callJson(baseUrl, "/api/byok/custom", "GET", headers)).status).toBe(405);
    });
  });

  test("the models of a provider are read at its address, with the key typed or the saved one", async () => {
    await withoutKeyVariables(async () => {
      const { baseUrl, headers } = await startServer();
      await callJson(baseUrl, "/api/byok/custom", "POST", headers, {
        name: "Gateway",
        baseUrl: "https://gateway.example.com/v1",
        apiKey: OWN_KEY,
      });
      await callJson(baseUrl, "/api/byok/custom", "POST", headers, {
        name: "Ollama",
        baseUrl: "http://localhost:11434/v1",
      });

      await standInEndpoints(async (asked, set) => {
        const read = await callJson(baseUrl, "/api/byok/custom/custom/models", "POST", headers, {});
        expect(read.status).toBe(200);
        expect(read.text).not.toContain(OWN_KEY);
        // Nothing of the reading is kept: the sheet writes the models with the provider.
        expect(read.json).toEqual({ ok: true, models: ["model-a", "model-b", "model-c"] });
        expect(asked.at(-1)).toEqual({ url: "https://gateway.example.com/v1/models", authorization: `Bearer ${OWN_KEY}` });

        // A key typed in the sheet is the one the endpoint is asked with.
        await callJson(baseUrl, "/api/byok/custom/custom/models", "POST", headers, { value: TYPED_KEY });
        expect(asked.at(-1)!.authorization).toBe(`Bearer ${TYPED_KEY}`);

        // An endpoint that has no key asks for none.
        const local = await callJson(baseUrl, "/api/byok/custom/custom-2/models", "POST", headers, {});
        expect(local.json).toEqual({ ok: true, models: ["model-a", "model-b", "model-c"] });
        expect(asked.at(-1)).toEqual({ url: "http://localhost:11434/v1/models", authorization: undefined });

        // A provider not written yet gives its address, and the key typed with it.
        const unsaved = await callJson(baseUrl, "/api/byok/custom/models", "POST", headers, {
          baseUrl: "https://gateway.example.com/other/v1",
          value: TYPED_KEY,
        });
        expect(unsaved.status).toBe(200);
        expect(unsaved.json).toEqual({ ok: true, models: ["model-a", "model-b", "model-c"] });
        expect(asked.at(-1)).toEqual({
          url: "https://gateway.example.com/other/v1/models",
          authorization: `Bearer ${TYPED_KEY}`,
        });
        const refusedAddress = await callJson(baseUrl, "/api/byok/custom/models", "POST", headers, {
          baseUrl: "http://gateway.example.com/v1",
        });
        expect(refusedAddress.json).toEqual({ ok: false, error: "Endpoint refused" });
        // An address other than that of the provider is asked with the key typed alone: the key saved
        // for the provider never goes to an address the owner is still writing.
        const other = await callJson(baseUrl, "/api/byok/custom/custom/models", "POST", headers, {
          baseUrl: "https://gateway.example.com/same/v1",
        });
        expect(other.status).toBe(200);
        expect(other.json).toEqual({ ok: true, models: ["model-a", "model-b", "model-c"] });
        expect(asked.at(-1)).toEqual({ url: "https://gateway.example.com/same/v1/models", authorization: undefined });
        await callJson(baseUrl, "/api/byok/custom/custom/models", "POST", headers, {
          baseUrl: "https://gateway.example.com/same/v1",
          value: TYPED_KEY,
        });
        expect(asked.at(-1)).toEqual({
          url: "https://gateway.example.com/same/v1/models",
          authorization: `Bearer ${TYPED_KEY}`,
        });
        // The address of the provider written, given again as it is, is asked with its saved key.
        await callJson(baseUrl, "/api/byok/custom/custom/models", "POST", headers, {
          baseUrl: "https://gateway.example.com/v1/",
        });
        expect(asked.at(-1)).toEqual({ url: "https://gateway.example.com/v1/models", authorization: `Bearer ${OWN_KEY}` });
        // Nothing was written for a reading.
        expect((await readSettings(baseUrl, headers)).byokCustomProviders.map((provider) => provider.id)).toEqual([
          "custom",
          "custom-2",
        ]);

        // The endpoint refuses its key: the failure says the refusal, and never the key.
        set(JSON.stringify({ error: { message: `wrong key ${OWN_KEY}` } }), 401);
        const refused = await callJson(baseUrl, "/api/byok/custom/custom/models", "POST", headers, {});
        expect(refused.status).toBe(200);
        expect(refused.json.ok).toBe(false);
        expect(String(refused.json.error)).toContain("Key refused");
        expect(refused.text).not.toContain(OWN_KEY);
        expect((await readPage(baseUrl, headers)).providers.find((provider) => provider.id === "custom")!.models).toEqual([]);
      });

      expect((await callJson(baseUrl, "/api/byok/custom/custom-9/models", "POST", headers, {})).status).toBe(404);
    });
  });

  test("a key of a provider the owner added is judged at its own address", async () => {
    await withoutKeyVariables(async () => {
      const { baseUrl, headers } = await startServer();
      await callJson(baseUrl, "/api/byok/custom", "POST", headers, {
        name: "Gateway",
        baseUrl: "https://gateway.example.com/v1",
        models: ["model-a"],
        apiKey: OWN_KEY,
      });

      await standInEndpoints(async (asked, set) => {
        set(JSON.stringify({ choices: [{ message: { role: "assistant", content: "ok" } }] }), 200);
        const judged = await callJson(baseUrl, "/api/byok/keys/custom/test", "POST", headers, { model: "model-a" });
        expect(judged.text).not.toContain(OWN_KEY);
        expect(judged.json).toMatchObject({ ok: true, status: 200, error: null });
        expect(asked.at(-1)).toEqual({ url: "https://gateway.example.com/v1/chat/completions", authorization: `Bearer ${OWN_KEY}` });

        // A provider without a model is not asked: the test says what is missing.
        await callJson(baseUrl, "/api/byok/custom", "POST", headers, {
          name: "Other",
          baseUrl: "https://gateway.example.com/other",
        });
        const withoutModel = await callJson(baseUrl, "/api/byok/keys/custom-2/test", "POST", headers, { value: TYPED_KEY });
        expect(withoutModel.json).toMatchObject({ ok: false, error: "No model to test with" });
      });
    });
  });

  test("a provider erased takes its key with it, and the lanes that named it come back to auto", async () => {
    await withoutKeyVariables(async () => {
      const { baseUrl, headers, byokKeys } = await startServer();
      await callJson(baseUrl, "/api/byok/custom", "POST", headers, {
        name: "Ollama",
        baseUrl: "http://localhost:11434/v1",
        apiKey: OWN_KEY,
      });
      await callJson(baseUrl, "/api/byok/custom", "POST", headers, {
        name: "Gateway",
        baseUrl: "https://gateway.example.com/v1",
        models: ["model-a"],
        apiKey: TYPED_KEY,
      });

      // Without the bearer token, nothing is erased.
      const unauthenticated = await fetch(`${baseUrl}/api/byok/custom/custom-2`, { method: "DELETE" });
      expect(unauthenticated.status).toBe(401);
      expect(await byokKeys.get("custom-2")).toBe(TYPED_KEY);

      const bound = await callJson(baseUrl, "/api/settings", "PATCH", headers, {
        byokFlash: { providerId: "custom-2", model: "model-a" },
        byokDeep: { providerId: "custom", model: "" },
      });
      expect(bound.status).toBe(200);

      const erased = await callJson(baseUrl, "/api/byok/custom/custom-2", "DELETE", headers);
      expect(erased.status).toBe(200);
      expect(erased.json).toEqual({ removed: true });
      expect(await byokKeys.get("custom-2")).toBeNull();
      expect(await byokKeys.get("custom")).toBe(OWN_KEY);
      expect((await readPage(baseUrl, headers)).providers.map((provider) => provider.id)).toEqual([...EIGHT_PROVIDERS, "custom"]);

      const after = await readSettings(baseUrl, headers);
      expect(after.byokFlash).toEqual({ providerId: "auto", model: "" });
      expect(after.byokDeep).toEqual({ providerId: "custom", model: "" });

      // The first of them erased: the endpoint the settings kept before the list exists goes too.
      await callJson(baseUrl, "/api/byok/custom/custom", "DELETE", headers);
      const last = await readSettings(baseUrl, headers);
      expect(last.byokCustomProviders).toEqual([]);
      expect(last.byokCustomBaseUrl).toBe("");
      expect(last.byokDeep).toEqual({ providerId: "auto", model: "" });
      expect(await byokKeys.get("custom")).toBeNull();
      expect((await callJson(baseUrl, "/api/byok/custom/custom", "DELETE", headers)).status).toBe(404);
    });
  });

  test("two providers written at once are both kept, each with its own key", async () => {
    await withoutKeyVariables(async () => {
      const { baseUrl, headers, byokKeys } = await startServer();
      const [first, second] = await Promise.all([
        callJson(baseUrl, "/api/byok/custom", "POST", headers, {
          name: "Gateway",
          baseUrl: "https://gateway.example.com/v1",
          apiKey: OWN_KEY,
        }),
        callJson(baseUrl, "/api/byok/custom", "POST", headers, {
          name: "Ollama",
          baseUrl: "http://localhost:11434/v1",
          apiKey: TYPED_KEY,
        }),
      ]);
      expect([first.status, second.status]).toEqual([201, 201]);
      const providers = (await readSettings(baseUrl, headers)).byokCustomProviders;
      expect(providers.map((provider) => [provider.id, provider.name])).toEqual([
        ["custom", "Gateway"],
        ["custom-2", "Ollama"],
      ]);
      expect(await byokKeys.get("custom")).toBe(OWN_KEY);
      expect(await byokKeys.get("custom-2")).toBe(TYPED_KEY);
    });
  });

  test("a provider stays, with its key, when the key cannot be erased", async () => {
    await withoutKeyVariables(async () => {
      const kept = new MemoryByokKeyStore();
      const unreachable: ByokKeyStore = {
        get: (id) => kept.get(id),
        set: (id, value) => kept.set(id, value),
        saved: (id) => kept.saved(id),
        delete: async () => {
          throw new Error("Keychain unavailable");
        },
      };
      const { baseUrl, headers } = await startServer({}, unreachable);
      await callJson(baseUrl, "/api/byok/custom", "POST", headers, {
        name: "Gateway",
        baseUrl: "https://gateway.example.com/v1",
        apiKey: OWN_KEY,
      });

      // The key goes first: not taken, the provider is not erased, and no key is left with no row to name it.
      const erased = await callJson(baseUrl, "/api/byok/custom/custom", "DELETE", headers);
      expect(erased.status).toBe(500);
      expect(erased.text).not.toContain(OWN_KEY);
      expect((await readSettings(baseUrl, headers)).byokCustomProviders.map((provider) => provider.id)).toEqual(["custom"]);
      expect(await kept.get("custom")).toBe(OWN_KEY);
    });
  });
});
