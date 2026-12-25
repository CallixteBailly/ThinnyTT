import { afterEach, describe, expect, test } from "bun:test";
import { MemoryByokKeyStore } from "../src/byok";
import { builtinModel } from "../src/thinny-agent/model-route";
import { startQuietServer } from "./support/quietServer";

/**
 * The chat route reads the keys of the environment: the ones of this machine must not decide what
 * these tests see. Every variable the suite touches is saved, cleared, and given back.
 */
const KEY_VARS = [
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "THINNY_LLM_API_KEY",
  "ZAI_API_KEY",
  "OPENROUTER_API_KEY",
  "THINNY_LLM_BASE_URL",
  "THINNY_ASSISTANT_KEY",
] as const;
const KEY_BACKUP = KEY_VARS.map((name) => [name, process.env[name]] as const);
for (const name of KEY_VARS) delete process.env[name];
afterEach(() => {
  // A test that set a key and failed before its own finally ran leaves nothing behind.
  for (const [name, value] of KEY_BACKUP) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe("the route of the model of the built-in agent", () => {
  test("the lane deep of the BYOK page when it is on", async () => {
    const server = await startQuietServer({ ownAssistant: true });
    try {
      const store = new MemoryByokKeyStore();
      await store.set("deepseek", "test-key-not-a-secret");
      server.assistant.setByokKeysForTest(store);
      await server.db.updateSettings({ byokEnabled: true, byokDeep: { providerId: "deepseek", model: "deepseek-reasoner" } });
      const route = await server.assistant.chatModelRoute();
      expect(route).toEqual({ providerId: "deepseek", apiKey: "test-key-not-a-secret", model: "deepseek-reasoner", label: "deepseek / deepseek-reasoner" });
    } finally {
      await server.stop();
    }
  });

  test("the chat route of the settings otherwise, and null when none is configured", async () => {
    const server = await startQuietServer({ ownAssistant: true });
    try {
      expect(await server.assistant.chatModelRoute()).toBeNull();
      await server.db.updateSettings({ assistantProvider: "auto", assistantModel: "glm-5.3-flash" });
      process.env.THINNY_ASSISTANT_KEY = "test-key-not-a-secret";
      try {
        expect(await server.assistant.chatModelRoute()).toEqual({ providerId: "zai-coding-plan", apiKey: "test-key-not-a-secret", model: "glm-5.3-flash", label: "zai-coding-plan / glm-5.3-flash" });
      } finally {
        delete process.env.THINNY_ASSISTANT_KEY;
      }
    } finally {
      await server.stop();
    }
  });

  test("the strong model of the provider, not the light one of the chat", () => {
    const route = { providerId: "zai-coding-plan", apiKey: "test-key-not-a-secret", model: "glm-5.3-flash", label: "" };
    expect(builtinModel(route, "")).toBe("glm-5.4");
    expect(builtinModel(route, " glm-5.3 ")).toBe("glm-5.3");
    expect(builtinModel(route, "", "glm-4.7")).toBe("glm-4.7");
    expect(builtinModel({ ...route, providerId: "some-gateway" }, "")).toBe("glm-5.3-flash");
  });
});
