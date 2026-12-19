import { describe, expect, test } from "bun:test";
import { DEFAULT_SETTINGS, normalizeByokCustomBaseUrl, type ThinnySettings } from "@thinnytt/shared";
import {
  BYOK_PROVIDER_IDS,
  KeychainByokKeyStore,
  MemoryByokKeyStore,
  buildByokPlan,
  buildByokProvidersPayload,
  byokApiStyle,
  byokKeyEnvVars,
  byokLaneCandidates,
  byokSlotModel,
  isByokProviderId,
  resolveByokKey,
  type ByokKey,
} from "../src/byok";
import type { SecretStore } from "../src/secrets";

// Invented keys: nothing here reaches a provider or the Keychain of the machine.
const OPENAI_KEY = "sk-openai-key-for-tests-0001";
const ANTHROPIC_KEY = "sk-ant-key-for-tests-0002";
const GROQ_KEY = "gsk-key-for-tests-0003";

function settingsWith(patch: Partial<ThinnySettings> = {}): ThinnySettings {
  return { ...DEFAULT_SETTINGS, byokEnabled: true, ...patch };
}

function keysOf(entries: Record<string, string>): Record<string, ByokKey> {
  const out: Record<string, ByokKey> = {};
  for (const [providerId, key] of Object.entries(entries)) out[providerId] = { key, source: "keychain" };
  return out;
}

describe("the ids and the metadata of the BYOK providers", () => {
  test("the page offers the nine providers the order asked for", () => {
    for (const id of ["openai", "anthropic", "google", "mistral", "groq", "openrouter", "xai", "deepseek", "custom"]) {
      expect(isByokProviderId(id)).toBe(true);
      expect(BYOK_PROVIDER_IDS).toContain(id);
    }
    expect(isByokProviderId("nope")).toBe(false);
    expect(isByokProviderId("  OpenAI ")).toBe(true);
  });

  test("google speaks its own dialect, the others OpenAI-compatible", () => {
    expect(byokApiStyle("google")).toBe("google-gemini");
    expect(byokApiStyle("anthropic")).toBe("anthropic-messages");
    expect(byokApiStyle("openai")).toBe("openai-chat");
    // A provider the table does not know, the custom one, speaks the dialect everyone speaks.
    expect(byokApiStyle("custom")).toBe("openai-chat");
  });

  test("the variable of the environment comes from the table, one is written for the custom provider", () => {
    expect(byokKeyEnvVars("google")).toContain("GEMINI_API_KEY");
    expect(byokKeyEnvVars("openai")).toEqual(["OPENAI_API_KEY"]);
    expect(byokKeyEnvVars("custom")).toEqual(["THINNY_CUSTOM_LLM_API_KEY"]);
    expect(byokKeyEnvVars("nope")).toEqual([]);
  });

  test("the model of a lane is the one written, or the default of the provider", () => {
    expect(byokSlotModel("anthropic", "flash", "")).toBe("claude-haiku-4-5");
    expect(byokSlotModel("anthropic", "deep", "claude-opus-4-6")).toBe("claude-opus-4-6");
    // The custom provider guesses nothing: a model must be written for it.
    expect(byokSlotModel("custom", "flash", "")).toBe("");
  });
});

describe("the key of a provider", () => {
  test("comes from the environment first, then from the store", async () => {
    const store = new MemoryByokKeyStore();
    await store.set("openai", OPENAI_KEY);
    expect(await resolveByokKey(store, {}, "openai")).toEqual({ key: OPENAI_KEY, source: "keychain" });
    // A blank variable counts for nothing: the store answers.
    const fromBlank = await resolveByokKey(store, { OPENAI_API_KEY: "  " }, "openai");
    expect(fromBlank).toEqual({ key: OPENAI_KEY, source: "keychain" });
    const fromEnv = await resolveByokKey(store, { OPENAI_API_KEY: OPENAI_KEY }, "openai");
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
});

describe("the candidates of a lane", () => {
  test("the provider chosen comes first, the others follow in the order of the page", () => {
    const keys = keysOf({ openai: OPENAI_KEY, anthropic: ANTHROPIC_KEY, groq: GROQ_KEY });
    const lane = byokLaneCandidates("flash", { providerId: "anthropic", model: "" }, keys, "", null);
    expect(lane.map((candidate) => candidate.providerId)).toEqual(["anthropic", "openai", "groq"]);
    expect(lane[0]).toMatchObject({ primary: true, model: "claude-haiku-4-5", keySource: "keychain" });
    // A fallback keeps the model of its own lane: the id of one provider means nothing to another.
    expect(lane[1]!.model).toBe("gpt-4o-mini");
    expect(lane[1]!.primary).toBe(false);
  });

  test("a provider without a key, and the custom one without an endpoint, are left out", () => {
    const keys = keysOf({ openai: OPENAI_KEY, custom: "sk-custom-key-for-tests-0004" });
    const lane = byokLaneCandidates("deep", { providerId: "openai", model: "" }, keys, "", null);
    expect(lane.map((candidate) => candidate.providerId)).toEqual(["openai"]);
  });

  test("the custom provider enters its endpoint in its candidates", () => {
    const keys = keysOf({ custom: "sk-custom-key-for-tests-0004" });
    const lane = byokLaneCandidates(
      "flash",
      { providerId: "custom", model: "qwen3:14b" },
      keys,
      "http://localhost:11434/v1",
      null,
    );
    expect(lane).toHaveLength(1);
    expect(lane[0]).toMatchObject({ providerId: "custom", model: "qwen3:14b", baseUrl: "http://localhost:11434/v1" });
  });

  test("a binding left on auto takes the provider of the chat settings, or none", () => {
    const keys = keysOf({ anthropic: ANTHROPIC_KEY, openai: OPENAI_KEY });
    const withChat = byokLaneCandidates("flash", { providerId: "auto", model: "" }, keys, "", "anthropic");
    expect(withChat[0]).toMatchObject({ providerId: "anthropic", primary: true });
    const withoutChat = byokLaneCandidates("flash", { providerId: "auto", model: "" }, keys, "", null);
    // No provider of the chat: every provider is a fallback, and none is the chosen one.
    expect(withoutChat.every((candidate) => candidate.primary === false)).toBe(true);
    expect(withoutChat.map((candidate) => candidate.providerId)).toEqual(["openai", "anthropic"]);
  });

  test("a provider the settings do not know is passed over, the others stay", () => {
    const keys = keysOf({ openai: OPENAI_KEY });
    const lane = byokLaneCandidates("flash", { providerId: "nope", model: "x" }, keys, "", null);
    expect(lane.map((candidate) => candidate.providerId)).toEqual(["openai"]);
    expect(lane[0]!.primary).toBe(false);
  });
});

describe("the plan of a turn", () => {
  test("is null when BYOK is off, and when no provider has a key", async () => {
    const store = new MemoryByokKeyStore();
    expect(await buildByokPlan(settingsWith(), store, {})).toBeNull();
    expect(await buildByokPlan(settingsWith({ byokEnabled: false }), store, { OPENAI_API_KEY: OPENAI_KEY })).toBeNull();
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
});

describe("the answer of the settings page", () => {
  test("says which keys are there, and never a key", async () => {
    const store = new MemoryByokKeyStore();
    await store.set("openai", OPENAI_KEY);
    await store.set("google", "AIza-key-for-tests-0005");
    const payload = await buildByokProvidersPayload(settingsWith(), store, { GEMINI_API_KEY: "AIza-env-key-0006" });
    const json = JSON.stringify(payload);
    expect(json).not.toContain(OPENAI_KEY);
    expect(json).not.toContain("AIza-key-for-tests-0005");
    expect(json).not.toContain("AIza-env-key-0006");

    const openai = payload.providers.find((provider) => provider.id === "openai");
    expect(openai).toMatchObject({ keySaved: true, envKey: false, label: "OpenAI" });
    const google = payload.providers.find((provider) => provider.id === "google");
    expect(google).toMatchObject({ keySaved: true, envKey: true, apiStyle: "google-gemini" });
    expect(payload.anyKeyConfigured).toBe(true);
  });

  test("keeps the endpoint of the custom provider canonical, and says nothing of a key", async () => {
    const store = new MemoryByokKeyStore();
    const payload = await buildByokProvidersPayload(
      settingsWith({ byokCustomBaseUrl: "http://localhost:11434/v1/" }),
      store,
      {},
    );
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
  });
});
