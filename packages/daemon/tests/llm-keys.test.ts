import { describe, expect, test } from "bun:test";
import { ASSISTANT_KEY_VAR } from "@thinnytt/shared";
import { compatKeyOrigin, defaultProviderForCompatKey, type CompatKeyOrigin } from "../src/llm-keys";

const VAR: Record<CompatKeyOrigin, string> = {
  jarvis: "JARVIS_LLM_API_KEY",
  zai: "ZAI_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
  assistant: ASSISTANT_KEY_VAR,
  openai: "OPENAI_API_KEY",
};

/** An environment where the named places hold an invented key, and the others a blank value. */
function environment(holding: CompatKeyOrigin[], blank: CompatKeyOrigin[] = []): Record<string, string> {
  const env: Record<string, string> = {};
  for (const origin of holding) env[VAR[origin]] = `fake-${origin}-key-for-tests`;
  for (const origin of blank) env[VAR[origin]] = "   ";
  return env;
}

describe("where the key of a compatible provider comes from", () => {
  test("nowhere without a key", () => {
    expect(compatKeyOrigin({})).toBeNull();
  });

  test("the variables in their order, then the key saved in the app, then the OpenAI variable", () => {
    // Each environment holds the keys of its list: the first is the one that counts.
    expect(compatKeyOrigin(environment(["openai"]))).toBe("openai");
    expect(compatKeyOrigin(environment(["assistant", "openai"]))).toBe("assistant");
    expect(compatKeyOrigin(environment(["openrouter", "assistant", "openai"]))).toBe("openrouter");
    expect(compatKeyOrigin(environment(["zai", "openrouter", "assistant", "openai"]))).toBe("zai");
    expect(compatKeyOrigin(environment(["jarvis", "zai", "openrouter", "assistant", "openai"]))).toBe(
      "jarvis",
    );
  });

  test("a blank variable counts for nothing", () => {
    expect(compatKeyOrigin(environment(["assistant"], ["zai"]))).toBe("assistant");
    expect(compatKeyOrigin(environment([], ["zai"]))).toBeNull();
  });
});

describe("provider of a key when no URL names one", () => {
  test("Z.ai for the key saved in the app and for a Z.ai variable", () => {
    expect(defaultProviderForCompatKey("assistant")).toBe("zai-coding-plan");
    expect(defaultProviderForCompatKey("zai")).toBe("zai-coding-plan");
  });

  test("the provider a variable is named after", () => {
    expect(defaultProviderForCompatKey("openrouter")).toBe("openrouter");
    expect(defaultProviderForCompatKey("openai")).toBe("openai");
  });

  test("OpenAI, where a key of no known provider always went", () => {
    expect(defaultProviderForCompatKey("jarvis")).toBe("openai");
    expect(defaultProviderForCompatKey(null)).toBe("openai");
  });
});
