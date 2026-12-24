import { describe, expect, test } from "bun:test";
import { LlmApiError, type LlmChatMessage } from "../src/llm-client";
import { contextWindowOf, estimateTokens, isContextOverflow, pruneToolOutputs } from "../src/thinny-agent/context";

describe("contextWindowOf", () => {
  test("claude models hold 200000 tokens", () => {
    expect(contextWindowOf("claude-sonnet-4-6")).toBe(200_000);
  });

  test("other models take the default window", () => {
    expect(contextWindowOf("glm-5.4")).toBe(128_000);
  });

  test("gemini models hold 1000000 tokens", () => {
    expect(contextWindowOf("gemini-2.5-pro")).toBe(1_000_000);
  });
});

describe("estimateTokens", () => {
  test("a fourth of the characters, eight tokens a message", () => {
    const messages: LlmChatMessage[] = [{ role: "user", content: "a".repeat(400) }];
    expect(estimateTokens(messages)).toBe(108);
  });
});

describe("pruneToolOutputs", () => {
  test("a long tool output is cut to its head and its tail", () => {
    const content = "H".repeat(5000) + "M".repeat(2000) + "T".repeat(2000);
    const messages: LlmChatMessage[] = [{ role: "tool", content, toolCallId: "call-1", toolName: "read" }];

    const pruned = pruneToolOutputs(messages);
    expect(pruned).toHaveLength(1);
    expect(pruned[0].role).toBe("tool");
    expect(pruned[0].content.length).toBeLessThanOrEqual(8000);
    expect(pruned[0].content.startsWith(content.slice(0, 3800))).toBe(true);
    expect(pruned[0].content.endsWith(content.slice(-4000))).toBe(true);
    expect(pruned[0].content).toContain("... 1200 characters cut ...");
  });

  test("a short tool output is the same message", () => {
    const message: LlmChatMessage = { role: "tool", content: "x".repeat(100) };
    const pruned = pruneToolOutputs([message]);
    expect(pruned).toHaveLength(1);
    expect(pruned[0]).toBe(message);
  });

  test("an assistant message is never cut", () => {
    const message: LlmChatMessage = { role: "assistant", content: "y".repeat(20000) };
    const pruned = pruneToolOutputs([message]);
    expect(pruned[0]).toBe(message);
    expect(pruned[0].content).toBe(message.content);
  });
});

describe("isContextOverflow", () => {
  test("an LlmApiError that names the context is an overflow", () => {
    expect(isContextOverflow(new LlmApiError("maximum context length exceeded", 400))).toBe(true);
  });

  test("a rate limit is never an overflow", () => {
    expect(isContextOverflow(new LlmApiError("rate limited", 429))).toBe(false);
  });

  test("a plain error that names the limit of the context is an overflow", () => {
    expect(isContextOverflow(new Error("HTTP 400: input length and max_tokens exceed context limit"))).toBe(true);
  });

  test("anything else is not an overflow", () => {
    expect(isContextOverflow(new LlmApiError("Network error: connection refused", null))).toBe(false);
    expect(isContextOverflow(undefined)).toBe(false);
  });
});
