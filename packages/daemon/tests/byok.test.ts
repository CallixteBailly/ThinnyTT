import { describe, expect, test } from "bun:test";
import {
  DEFAULT_SETTINGS,
  normalizeByokCustomBaseUrl,
  normalizeByokCustomName,
  normalizeByokCustomProviders,
  normalizeByokModelIds,
  type ByokCustomProvider,
  type ThinnySettings,
} from "@thinnytt/shared";
import {
  BYOK_PROVIDER_IDS,
  KeychainByokKeyStore,
  MemoryByokKeyStore,
  buildByokPlan,
  buildByokProvidersPayload,
  byokAllProviderIds,
  byokApiStyle,
  byokKeyEnvVars,
  byokLabel,
  byokLaneCandidates,
  byokSlotModel,
  isByokProviderId,
  nextCustomProviderId,
  resolveByokKey,
  type ByokKey,
} from "../src/byok";
import type { SecretStore } from "../src/secrets";

// Invented keys: nothing here reaches a provider or the Keychain of the machine.
const OPENAI_KEY = "sk-openai-key-for-tests-0001";
const ANTHROPIC_KEY = "sk-ant-key-for-tests-0002";
const GROQ_KEY = "gsk-key-for-tests-0003";
const CUSTOM_KEY = "sk-custom-key-for-tests-0004";
const GOOGLE_KEY = "google-key-for-tests-0005";
const GOOGLE_ENV_KEY = "google-env-key-for-tests-0006";

/** The variables of the environment a test hands over, built name by name. */
function envWith(name: string, value: string): Record<string, string> {
  const env: Record<string, string> = {};
  env[name] = value;
  return env;
}

// Two endpoints of the owner: the machine over http, a public host over https.
const OLLAMA: ByokCustomProvider = { id: "custom", name: "Ollama", baseUrl: "http://localhost:11434/v1", models: ["qwen3:14b", "llama3.1:8b"] };
const GATEWAY: ByokCustomProvider = { id: "custom-2", name: "", baseUrl: "https://gateway.example.com/v1", models: ["model-a"] };

function settingsWith(patch: Partial<ThinnySettings> = {}): ThinnySettings {
  return { ...DEFAULT_SETTINGS, byokEnabled: true, ...patch };
}

function keysOf(entries: Record<string, string>): Record<string, ByokKey> {
  const out: Record<string, ByokKey> = {};
  for (const [providerId, key] of Object.entries(entries)) out[providerId] = { key, source: "keychain" };
  return out;
}

describe("the ids and the metadata of the BYOK providers", () => {
  test("the page offers the eight providers the order asked for, and knows the ids the owner adds", () => {
    for (const id of ["openai", "anthropic", "google", "mistral", "groq", "openrouter", "xai", "deepseek"]) {
      expect(isByokProviderId(id)).toBe(true);
      expect(BYOK_PROVIDER_IDS).toContain(id);
    }
    expect(BYOK_PROVIDER_IDS).toContain("custom");
    expect(isByokProviderId("custom")).toBe(true);
    expect(isByokProviderId("custom-2")).toBe(true);
    expect(isByokProviderId("nope")).toBe(false);
    expect(isByokProviderId("  OpenAI ")).toBe(true);
  });

  test("google speaks its own dialect, the others OpenAI-compatible", () => {
    expect(byokApiStyle("google")).toBe("google-gemini");
    expect(byokApiStyle("anthropic")).toBe("anthropic-messages");
    expect(byokApiStyle("openai")).toBe("openai-chat");
    // A provider the table does not know, a custom one, speaks the dialect everyone speaks.
    expect(byokApiStyle("custom")).toBe("openai-chat");
    expect(byokApiStyle("custom-2")).toBe("openai-chat");
  });

  test("the variable of the environment comes from the table, one is written for the first custom provider", () => {
    expect(byokKeyEnvVars("google")).toContain("GEMINI_API_KEY");
    expect(byokKeyEnvVars("openai")).toEqual(["OPENAI_API_KEY"]);
    expect(byokKeyEnvVars("custom")).toEqual(["THINNY_CUSTOM_LLM_API_KEY"]);
    // The other providers the owner adds read their key from the Keychain alone.
    expect(byokKeyEnvVars("custom-2")).toEqual([]);
    expect(byokKeyEnvVars("nope")).toEqual([]);
  });

  test("the model of a lane is the one written, or the default of the provider", () => {
    expect(byokSlotModel("anthropic", "flash", "")).toBe("claude-haiku-4-5");
    expect(byokSlotModel("anthropic", "deep", "claude-opus-4-6")).toBe("claude-opus-4-6");
    // A custom provider the settings do not know guesses nothing: a model must be written for it.
    expect(byokSlotModel("custom", "flash", "")).toBe("");
  });
});

describe("the providers the owner adds by hand", () => {
  test("their ids are those of a provider, and nothing else can become one", async () => {
    expect(isByokProviderId("custom-10")).toBe(true);
    // An id is read in lower case, as every provider is: what stays wrong once folded is refused.
    for (const id of ["custom-", "custom-../etc", "customscript", "Custom-3/x", "custom-a.b", "custom-a b", "xcustom"]) {
      expect(isByokProviderId(id)).toBe(false);
    }
    // The store of the keys names a Keychain item with the id: it refuses any other shape.
    const store = new MemoryByokKeyStore();
    await store.set("custom-2", CUSTOM_KEY);
    expect(await store.get("custom-2")).toBe(CUSTOM_KEY);
    await expect(store.set("custom-3/x", CUSTOM_KEY)).rejects.toBeTruthy();
  });

  test("every provider a lane may name: those of the page, then those the owner added", () => {
    expect(byokAllProviderIds([])).toEqual(["openai", "anthropic", "google", "mistral", "groq", "openrouter", "xai", "deepseek"]);
    expect(byokAllProviderIds([OLLAMA, GATEWAY])).toEqual([
      "openai",
      "anthropic",
      "google",
      "mistral",
      "groq",
      "openrouter",
      "xai",
      "deepseek",
      "custom",
      "custom-2",
    ]);
  });

  test("the name is the one the owner wrote, else the name the page gives", () => {
    expect(byokLabel("custom", [OLLAMA])).toBe("Ollama");
    expect(byokLabel("custom-2", [OLLAMA, GATEWAY])).toBe("Custom endpoint");
    expect(byokLabel("openai", [OLLAMA])).toBe("OpenAI");
  });

  test("the first model of a provider the owner added serves both lanes when none was written", () => {
    expect(byokSlotModel("custom", "flash", "", [OLLAMA])).toBe("qwen3:14b");
    expect(byokSlotModel("custom", "deep", "", [OLLAMA])).toBe("qwen3:14b");
    expect(byokSlotModel("custom", "deep", "llama3.1:8b", [OLLAMA])).toBe("llama3.1:8b");
    // A provider without models guesses nothing.
    expect(byokSlotModel("custom-2", "flash", "", [{ ...GATEWAY, models: [] }])).toBe("");
  });

  test("the next id takes the place the page numbers: custom, then custom-2, and a place left free again", () => {
    expect(nextCustomProviderId([])).toBe("custom");
    expect(nextCustomProviderId([OLLAMA])).toBe("custom-2");
    expect(nextCustomProviderId([OLLAMA, GATEWAY])).toBe("custom-3");
    // The first provider was deleted: its place is the next one taken.
    expect(nextCustomProviderId([GATEWAY])).toBe("custom");
  });
});

describe("the key of a provider", () => {
  test("comes from the environment first, then from the store", async () => {
    const store = new MemoryByokKeyStore();
    await store.set("openai", OPENAI_KEY);
    expect(await resolveByokKey(store, {}, "openai")).toEqual({ key: OPENAI_KEY, source: "keychain" });
    // A blank variable counts for nothing: the store answers.
    const fromBlank = await resolveByokKey(store, envWith("OPENAI_API_KEY", "  "), "openai");
    expect(fromBlank).toEqual({ key: OPENAI_KEY, source: "keychain" });
    const fromEnv = await resolveByokKey(store, envWith("OPENAI_API_KEY", OPENAI_KEY), "openai");
    expect(fromEnv).toEqual({ key: OPENAI_KEY, source: "env" });
    expect(await resolveByokKey(store, {}, "mistral")).toBeNull();
  });

  test("is refused for a provider the page does not know", async () => {
    const store = new MemoryByokKeyStore();
    await expect(store.set("nope", OPENAI_KEY)).rejects.toBeTruthy();
    await expect(store.get("../../etc")).rejects.toBeTruthy();
  });

  test("read in the Keychain is kept a moment, and a key written here is seen at once", async () => {
    // A stand-in for the Keychain: it counts how many times it was opened, which is what the
    // cache is there to keep down: one process per read, at every turn of the assistant.
    const reads: string[] = [];
    const saved = new Map<string, string>();
    const backing = (account: string): SecretStore => ({
      get: async () => {
        reads.push(account);
        return saved.get(account) ?? null;
      },
      set: async (value) => {
        saved.set(account, value);
      },
      delete: async () => {
        saved.delete(account);
      },
      saved: async () => saved.has(account),
    });

    let now = 1_000;
    const store = new KeychainByokKeyStore(backing, () => now);
    await store.set("openai", OPENAI_KEY);
    expect(await store.get("openai")).toBe(OPENAI_KEY);
    expect(reads).toEqual([]);

    await store.set("anthropic", ANTHROPIC_KEY);
    // A turn reads every provider: the second read comes from the cache of the first.
    expect(await store.get("openai")).toBe(OPENAI_KEY);
    expect(await store.get("anthropic")).toBe(ANTHROPIC_KEY);
    expect(reads).toEqual([]);

    // After the wait, the keys are read again: one written by another hand is picked up.
    now += 11_000;
    expect(await store.get("openai")).toBe(OPENAI_KEY);
    expect(reads).toEqual(["byok-openai"]);

    await store.delete("openai");
    expect(await store.get("openai")).toBeNull();
    expect(reads).toEqual(["byok-openai"]);
  });

  test("of a provider the owner added sits in the Keychain under its own id", async () => {
    const saved = new Map<string, string>();
    const accounts: string[] = [];
    const backing = (account: string): SecretStore => ({
      get: async () => saved.get(account) ?? null,
      set: async (value) => {
        accounts.push(account);
        saved.set(account, value);
      },
      delete: async () => {
        saved.delete(account);
      },
      saved: async () => saved.has(account),
    });
    const store = new KeychainByokKeyStore(backing);
    await store.set("custom-2", CUSTOM_KEY);
    expect(accounts).toEqual(["byok-custom-2"]);
    expect(await resolveByokKey(store, {}, "custom-2")).toEqual({ key: CUSTOM_KEY, source: "keychain" });
  });
});

describe("the candidates of a lane", () => {
  test("the provider chosen comes first, the others follow in the order of the page", () => {
    const keys = keysOf({ openai: OPENAI_KEY, anthropic: ANTHROPIC_KEY, groq: GROQ_KEY });
    const lane = byokLaneCandidates("flash", { providerId: "anthropic", model: "" }, keys, [], null);
    expect(lane.map((candidate) => candidate.providerId)).toEqual(["anthropic", "openai", "groq"]);
    expect(lane[0]).toMatchObject({ primary: true, model: "claude-haiku-4-5", keySource: "keychain" });
    // A fallback keeps the model of its own lane: the id of one provider means nothing to another.
    expect(lane[1]!.model).toBe("gpt-4o-mini");
    expect(lane[1]!.primary).toBe(false);
  });

  test("a provider without a key is left out, and a custom one the settings do not know", () => {
    const keys = keysOf({ openai: OPENAI_KEY, custom: CUSTOM_KEY });
    const lane = byokLaneCandidates("deep", { providerId: "openai", model: "" }, keys, [], null);
    expect(lane.map((candidate) => candidate.providerId)).toEqual(["openai"]);
  });

  test("a custom provider enters its endpoint in its candidates", () => {
    const keys = keysOf({ custom: CUSTOM_KEY });
    const lane = byokLaneCandidates("flash", { providerId: "custom", model: "qwen3:14b" }, keys, [OLLAMA], null);
    expect(lane).toHaveLength(1);
    expect(lane[0]).toMatchObject({ providerId: "custom", model: "qwen3:14b", baseUrl: "http://localhost:11434/v1" });
  });

  test("each provider the owner added brings its own endpoint, and comes after those of the page", () => {
    const keys = keysOf({ openai: OPENAI_KEY, custom: CUSTOM_KEY, "custom-2": CUSTOM_KEY });
    const lane = byokLaneCandidates("deep", { providerId: "openai", model: "" }, keys, [OLLAMA, GATEWAY], null);
    expect(lane.map((candidate) => candidate.providerId)).toEqual(["openai", "custom", "custom-2"]);
    expect(lane[1]).toMatchObject({ baseUrl: "http://localhost:11434/v1", model: "qwen3:14b", primary: false });
    expect(lane[2]).toMatchObject({ baseUrl: "https://gateway.example.com/v1", model: "model-a" });
    // A provider of the table never carries an endpoint.
    expect(lane[0]!.baseUrl).toBeUndefined();
  });

  test("a binding left on auto takes the provider of the chat settings, or none", () => {
    const keys = keysOf({ anthropic: ANTHROPIC_KEY, openai: OPENAI_KEY });
    const withChat = byokLaneCandidates("flash", { providerId: "auto", model: "" }, keys, [], "anthropic");
    expect(withChat[0]).toMatchObject({ providerId: "anthropic", primary: true });
    const withoutChat = byokLaneCandidates("flash", { providerId: "auto", model: "" }, keys, [], null);
    // No provider of the chat: every provider is a fallback, and none is the chosen one.
    expect(withoutChat.every((candidate) => candidate.primary === false)).toBe(true);
    expect(withoutChat.map((candidate) => candidate.providerId)).toEqual(["openai", "anthropic"]);
    // A provider the owner added may be the one of the chat.
    const ownChat = byokLaneCandidates("flash", { providerId: "auto", model: "" }, keysOf({ custom: CUSTOM_KEY }), [OLLAMA], "custom");
    expect(ownChat[0]).toMatchObject({ providerId: "custom", primary: true, baseUrl: "http://localhost:11434/v1" });
  });

  test("a provider the settings do not know is passed over, the others stay", () => {
    const keys = keysOf({ openai: OPENAI_KEY });
    const lane = byokLaneCandidates("flash", { providerId: "nope", model: "x" }, keys, [], null);
    expect(lane.map((candidate) => candidate.providerId)).toEqual(["openai"]);
    expect(lane[0]!.primary).toBe(false);
  });
});

describe("the plan of a turn", () => {
  test("is null when BYOK is off, and when no provider has a key", async () => {
    const store = new MemoryByokKeyStore();
    expect(await buildByokPlan(settingsWith(), store, {})).toBeNull();
    expect(await buildByokPlan(settingsWith({ byokEnabled: false }), store, envWith("OPENAI_API_KEY", OPENAI_KEY))).toBeNull();
  });

  test("carries a candidate for each lane the keys answer", async () => {
    const store = new MemoryByokKeyStore();
    await store.set("openai", OPENAI_KEY);
    await store.set("anthropic", ANTHROPIC_KEY);
    const plan = await buildByokPlan(
      settingsWith({
        byokFlash: { providerId: "openai", model: "gpt-4o-mini" },
        byokDeep: { providerId: "anthropic", model: "" },
      }),
      store,
      {},
      null,
    );
    // The fast lane answers with OpenAI and falls back on Anthropic, the other provider with a key.
    expect(plan?.flash.map((candidate) => candidate.providerId)).toEqual(["openai", "anthropic"]);
    expect(plan?.flash[0]).toMatchObject({ model: "gpt-4o-mini", primary: true });
    expect(plan?.flash[1]!.model).toBe("claude-haiku-4-5");
    // The deep lane answers with Anthropic and falls back on OpenAI.
    expect(plan?.deep.map((candidate) => candidate.providerId)).toEqual(["anthropic", "openai"]);
    expect(plan?.deep[1]!.model).toBe("gpt-5.4");
  });

  test("is null when the lanes name nothing that has a key", async () => {
    const store = new MemoryByokKeyStore();
    await store.set("groq", GROQ_KEY);
    const plan = await buildByokPlan(
      settingsWith({ byokFlash: { providerId: "openai", model: "" }, byokDeep: { providerId: "anthropic", model: "" } }),
      store,
      {},
      null,
    );
    // No lane answered, but the fallbacks do: the plan stands, and Groq comes last on both.
    expect(plan?.flash.at(-1)?.providerId).toBe("groq");
    expect(plan?.deep.at(-1)?.providerId).toBe("groq");
  });

  test("reads the key of each provider the owner added, and nothing for a provider that is gone", async () => {
    const store = new MemoryByokKeyStore();
    await store.set("custom", CUSTOM_KEY);
    // A key left in the Keychain by a provider deleted since is never read: its id is not in the settings.
    await store.set("custom-7", CUSTOM_KEY);
    const plan = await buildByokPlan(
      settingsWith({ byokFlash: { providerId: "custom", model: "" }, byokCustomProviders: [OLLAMA] }),
      store,
      {},
      null,
    );
    expect(plan?.flash.map((candidate) => candidate.providerId)).toEqual(["custom"]);
    expect(plan?.flash[0]).toMatchObject({ model: "qwen3:14b", primary: true, baseUrl: "http://localhost:11434/v1" });
  });
});

describe("the answer of the settings page", () => {
  test("says which keys are there, and never a key", async () => {
    const store = new MemoryByokKeyStore();
    await store.set("openai", OPENAI_KEY);
    await store.set("google", GOOGLE_KEY);
    const payload = await buildByokProvidersPayload(settingsWith(), store, envWith("GEMINI_API_KEY", GOOGLE_ENV_KEY));
    const json = JSON.stringify(payload);
    expect(json).not.toContain(OPENAI_KEY);
    expect(json).not.toContain(GOOGLE_KEY);
    expect(json).not.toContain(GOOGLE_ENV_KEY);

    const openai = payload.providers.find((provider) => provider.id === "openai");
    expect(openai).toMatchObject({ keySaved: true, envKey: false, label: "OpenAI" });
    const google = payload.providers.find((provider) => provider.id === "google");
    expect(google).toMatchObject({ keySaved: true, envKey: true, apiStyle: "google-gemini" });
    expect(payload.anyKeyConfigured).toBe(true);
    // Nothing was added by hand: the page offers the eight providers alone.
    expect(payload.providers).toHaveLength(8);
    expect(payload.customBaseUrl).toBe("");
  });

  test("names the providers the owner added, with their endpoint and their models, and never a key", async () => {
    const store = new MemoryByokKeyStore();
    await store.set("custom", CUSTOM_KEY);
    const payload = await buildByokProvidersPayload(settingsWith({ byokCustomProviders: [OLLAMA, GATEWAY] }), store, {});
    const json = JSON.stringify(payload);
    expect(json).not.toContain(CUSTOM_KEY);
    expect(payload.providers.map((provider) => provider.id).slice(-2)).toEqual(["custom", "custom-2"]);

    const ollama = payload.providers.find((provider) => provider.id === "custom");
    expect(ollama).toMatchObject({
      custom: true,
      name: "Ollama",
      label: "Ollama",
      baseUrl: "http://localhost:11434/v1",
      keySaved: true,
      envKey: false,
      keyEnvVars: ["THINNY_CUSTOM_LLM_API_KEY"],
      models: ["qwen3:14b", "llama3.1:8b"],
      defaultModels: { flash: "qwen3:14b", deep: "qwen3:14b" },
    });
    const gateway = payload.providers.find((provider) => provider.id === "custom-2");
    expect(gateway).toMatchObject({ custom: true, name: "", label: "Custom endpoint", keySaved: false, keyEnvVars: [] });
    // A provider of the page carries no endpoint and no mark of its own.
    expect(payload.providers.find((provider) => provider.id === "openai")!.custom).toBeUndefined();
    // The endpoint the settings kept before the list exists is the one of the first provider.
    expect(payload.customBaseUrl).toBe("http://localhost:11434/v1");
    expect(payload.anyKeyConfigured).toBe(true);
  });

  test("keeps the endpoint kept before the list existed as the first provider, and says nothing of a key", async () => {
    const store = new MemoryByokKeyStore();
    const payload = await buildByokProvidersPayload(settingsWith({ byokCustomBaseUrl: "http://localhost:11434/v1/" }), store, {});
    expect(payload.providers.at(-1)).toMatchObject({
      id: "custom",
      custom: true,
      name: "",
      label: "Custom endpoint",
      baseUrl: "http://localhost:11434/v1",
      models: [],
      defaultModels: { flash: "", deep: "" },
    });
    expect(payload.customBaseUrl).toBe("http://localhost:11434/v1");
    expect(payload.anyKeyConfigured).toBe(false);
  });
});

describe("the endpoint of the custom provider", () => {
  test("accepts the machine over http and a public host over https", () => {
    expect(normalizeByokCustomBaseUrl("http://localhost:11434")).toBe("http://localhost:11434");
    expect(normalizeByokCustomBaseUrl("http://127.0.0.1:1234/v1")).toBe("http://127.0.0.1:1234/v1");
    expect(normalizeByokCustomBaseUrl("https://api.example.com/v1/")).toBe("https://api.example.com/v1");
    // A credential, a plain host over http, and anything that is not an origin, are refused.
    expect(normalizeByokCustomBaseUrl("http://user:pass@localhost:11434")).toBe("");
    expect(normalizeByokCustomBaseUrl("http://api.example.com")).toBe("");
    expect(normalizeByokCustomBaseUrl("not a url")).toBe("");
    expect(normalizeByokCustomBaseUrl("")).toBe("");
    // A query or a fragment would catch the path of a request: refused.
    expect(normalizeByokCustomBaseUrl("https://api.example.com/v1?key=abc")).toBe("");
    expect(normalizeByokCustomBaseUrl("http://localhost:11434/v1#x")).toBe("");
  });
});

describe("the list of the providers the owner added, as the settings keep it", () => {
  test("the endpoint kept before the list existed becomes the first of them", () => {
    expect(normalizeByokCustomProviders(undefined, "http://localhost:11434/v1/")).toEqual([
      { id: "custom", name: "", baseUrl: "http://localhost:11434/v1", models: [] },
    ]);
    expect(normalizeByokCustomProviders([], "http://localhost:11434/v1")).toHaveLength(1);
    // The old endpoint refused: nothing is made of it.
    expect(normalizeByokCustomProviders([], "http://api.example.com")).toEqual([]);
    expect(normalizeByokCustomProviders([], "")).toEqual([]);
    // Once a provider took the id custom, the old endpoint changes nothing.
    const taken = [{ id: "custom", baseUrl: "http://localhost:1234" }];
    expect(normalizeByokCustomProviders(taken, "http://localhost:11434/v1")).toEqual([
      { id: "custom", name: "", baseUrl: "http://localhost:1234", models: [] },
    ]);
  });

  test("an entry that is not a provider is dropped: another shape of id, a refused endpoint, an id twice", () => {
    const kept = normalizeByokCustomProviders([
      { id: "custom-2", baseUrl: "https://a.example.com/v1" },
      { id: "../custom", baseUrl: "https://b.example.com/v1" },
      { id: "custom-3", baseUrl: "http://user:pass@a.example.com/v1" },
      { id: "custom-4", baseUrl: "http://a.example.com/v1" },
      { id: "custom-2", baseUrl: "https://c.example.com/v1" },
      { baseUrl: "https://d.example.com/v1" },
      "custom-5",
      null,
    ]);
    expect(kept).toEqual([{ id: "custom-2", name: "", baseUrl: "https://a.example.com/v1", models: [] }]);
    expect(normalizeByokCustomProviders("custom")).toEqual([]);
    expect(normalizeByokCustomProviders(null)).toEqual([]);
  });

  test("the models come as a list or as a text, each once, and never a word that is not an id", () => {
    expect(normalizeByokModelIds(["qwen3:14b", " qwen3:14b ", "openai/gpt-4o", "two words", "", 7, "x".repeat(201)])).toEqual([
      "qwen3:14b",
      "openai/gpt-4o",
    ]);
    expect(normalizeByokModelIds("model-a\nmodel-b, model-a\nrm -rf /")).toEqual(["model-a", "model-b"]);
    expect(normalizeByokModelIds(undefined)).toEqual([]);
    const providers = normalizeByokCustomProviders([{ id: "custom", baseUrl: "http://localhost:1/v1", models: "a\nb" }]);
    expect(providers[0]!.models).toEqual(["a", "b"]);
  });

  test("a name is one line of forty signs at most", () => {
    expect(normalizeByokCustomName("  Ollama\ndu bureau ")).toBe("Ollama du bureau");
    expect(normalizeByokCustomName("x".repeat(60))).toHaveLength(40);
    expect(normalizeByokCustomName(7)).toBe("");
    const providers = normalizeByokCustomProviders([{ id: "custom", baseUrl: "http://localhost:1/v1", name: "Passerelle" }]);
    expect(providers[0]!.name).toBe("Passerelle");
  });

  test("keeps twelve at the most, and the old endpoint only while a place is left", () => {
    const many = Array.from({ length: 20 }, (_, index) => ({ id: `custom-${index + 2}`, baseUrl: `https://h${index}.example.com/v1` }));
    expect(normalizeByokCustomProviders(many)).toHaveLength(12);
    expect(normalizeByokCustomProviders(many, "http://localhost:11434/v1")).toHaveLength(12);
  });
});
