import { describe, expect, test } from "bun:test";
import {
  LlmApiError,
  createLlmClient,
  describeProviderError,
  listCustomModels,
  testProviderKey,
  type LlmChatMessage,
  type LlmToolSpec,
} from "../src/llm-client";

// An invented key: nothing here reaches a provider. The tests of the error paths check that it
// never comes back in a message, however the provider quotes it.
const KEY = "sk-fake-key-for-tests-0001";

interface RecordedCall {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function recordedFetch(answer: (call: RecordedCall) => { status?: number; body: string; contentType?: string }) {
  const calls: RecordedCall[] = [];
  const impl = (async (input, init) => {
    const call: RecordedCall = {
      url: String(input),
      headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)),
      body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
    };
    calls.push(call);
    const reply = answer(call);
    return new Response(reply.body, {
      status: reply.status ?? 200,
      headers: { "content-type": reply.contentType ?? "application/json" },
    });
  }) as typeof fetch;
  return { calls, impl };
}

/** The body of a stream of server-sent events, line by line, as a provider would send it. */
function sse(events: string[]): string {
  return events.map((event) => `data: ${event}\n\n`).join("");
}

const TOOLS: LlmToolSpec[] = [
  {
    name: "open_project",
    description: "Open a project of the owner",
    parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
  },
];

describe("the OpenAI-compatible adapter", () => {
  test("speaks to the endpoint of the table and carries the messages", async () => {
    const { calls, impl } = recordedFetch(() => ({
      body: JSON.stringify({ choices: [{ message: { role: "assistant", content: "Bonjour." } }] }),
    }));
    const client = createLlmClient({ providerId: "mistral", apiKey: KEY, fetchImpl: impl });
    const messages: LlmChatMessage[] = [
      { role: "system", content: "You are the assistant." },
      { role: "user", content: "Bonjour" },
    ];
    const reply = await client.chat({ model: "mistral-small-latest", messages, maxTokens: 600, tools: TOOLS });

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://api.mistral.ai/v1/chat/completions");
    expect(calls[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(calls[0]!.body).toMatchObject({
      model: "mistral-small-latest",
      max_tokens: 600,
      stream: false,
    });
    expect(calls[0]!.body.messages).toEqual(messages.map(({ role, content }) => ({ role, content })));
    // The tools of the one shape become the tools of OpenAI.
    expect(calls[0]!.body.tools).toEqual([
      {
        type: "function",
        function: {
          name: "open_project",
          description: "Open a project of the owner",
          parameters: TOOLS[0]!.parameters,
        },
      },
    ]);
    expect(reply).toMatchObject({ content: "Bonjour.", toolCalls: [] });
    expect(reply.latencyMs).toBeGreaterThanOrEqual(0);
  });

  test("carries the results of the tools and the calls of an assistant turn", async () => {
    const { calls, impl } = recordedFetch(() => ({
      body: JSON.stringify({ choices: [{ message: { role: "assistant", content: "" } }] }),
    }));
    const client = createLlmClient({ providerId: "openai", apiKey: KEY, fetchImpl: impl });
    const messages: LlmChatMessage[] = [
      { role: "user", content: "Ouvre le projet" },
      {
        role: "assistant",
        content: "",
        toolCalls: [{ id: "call_1", type: "function", function: { name: "open_project", arguments: '{"name":"ThinnyTT"}' } }],
      },
      { role: "tool", toolCallId: "call_1", toolName: "open_project", content: '{"opened":true}' },
    ];
    await client.chat({ model: "gpt-4o-mini", messages, maxTokens: 600 });
    expect(calls[0]!.body.messages).toEqual([
      { role: "user", content: "Ouvre le projet" },
      {
        role: "assistant",
        content: "",
        tool_calls: [{ id: "call_1", type: "function", function: { name: "open_project", arguments: '{"name":"ThinnyTT"}' } }],
      },
      { role: "tool", tool_call_id: "call_1", content: '{"opened":true}' },
    ]);
  });

  test("gives the pieces of a streamed answer as they arrive, and the tool calls whole", async () => {
    const { calls, impl } = recordedFetch(() => ({
      contentType: "text/event-stream",
      body: sse([
        JSON.stringify({ choices: [{ delta: { content: "Bonde" } }] }),
        JSON.stringify({ choices: [{ delta: { content: "jour." } }] }),
        JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  { index: 0, id: "call_9", function: { name: "open_project", arguments: '{"name":' } },
                  { index: 0, function: { arguments: '"ThinnyTT"}' } },
                ],
              },
            },
          ],
        }),
        "[DONE]",
      ]),
    }));
    const client = createLlmClient({ providerId: "groq", apiKey: KEY, fetchImpl: impl });
    const pieces: string[] = [];
    const reply = await client.chat({
      model: "llama-3.3-70b-versatile",
      messages: [{ role: "user", content: "Ouvre" }],
      maxTokens: 600,
      stream: true,
      onDelta: (delta) => pieces.push(delta),
    });
    expect(calls[0]!.url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(calls[0]!.body.stream).toBe(true);
    expect(pieces).toEqual(["Bonde", "jour."]);
    expect(reply.content).toBe("Bondejour.");
    expect(reply.toolCalls).toEqual([
      { id: "call_9", type: "function", function: { name: "open_project", arguments: '{"name":"ThinnyTT"}' } },
    ]);
  });

  test("the endpoint of the custom provider is the one of the settings", async () => {
    const { calls, impl } = recordedFetch(() => ({
      body: JSON.stringify({ choices: [{ message: { role: "assistant", content: "ok" } }] }),
    }));
    const client = createLlmClient({
      providerId: "custom",
      apiKey: KEY,
      baseUrl: "http://localhost:11434/v1",
      fetchImpl: impl,
    });
    await client.chat({ model: "qwen3:14b", messages: [{ role: "user", content: "salut" }], maxTokens: 8 });
    expect(calls[0]!.url).toBe("http://localhost:11434/v1/chat/completions");
    expect(calls[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
  });

  test("a custom endpoint off the loopback over http, or missing, is refused before any request", async () => {
    const { calls, impl } = recordedFetch(() => ({ body: "{}" }));
    const client = createLlmClient({ providerId: "custom", apiKey: KEY, baseUrl: "http://lan-host:11434/v1", fetchImpl: impl });
    await expect(
      client.chat({ model: "qwen3:14b", messages: [{ role: "user", content: "salut" }], maxTokens: 8 }),
    ).rejects.toBeInstanceOf(LlmApiError);
    const withoutUrl = createLlmClient({ providerId: "custom", apiKey: KEY, fetchImpl: impl });
    await expect(
      withoutUrl.chat({ model: "qwen3:14b", messages: [{ role: "user", content: "salut" }], maxTokens: 8 }),
    ).rejects.toThrow("No endpoint set for the custom provider");
    expect(calls).toHaveLength(0);
  });
});

describe("the Anthropic adapter", () => {
  test("stands the system out, groups the results of the tools, and names the schema of each tool", async () => {
    const { calls, impl } = recordedFetch(() => ({
      body: JSON.stringify({ content: [{ type: "text", text: "Voila." }] }),
    }));
    const client = createLlmClient({ providerId: "anthropic", apiKey: KEY, fetchImpl: impl });
    const messages: LlmChatMessage[] = [
      { role: "system", content: "You are the assistant." },
      { role: "user", content: "Ouvre le projet" },
      {
        role: "assistant",
        content: "Je regarde.",
        toolCalls: [{ id: "tu_1", type: "function", function: { name: "open_project", arguments: '{"name":"ThinnyTT"}' } }],
      },
      { role: "tool", toolCallId: "tu_1", toolName: "open_project", content: '{"opened":true}' },
      { role: "tool", toolCallId: "tu_2", toolName: "open_project", content: '{"opened":false}' },
    ];
    const reply = await client.chat({ model: "claude-haiku-4-5", messages, maxTokens: 600, tools: TOOLS });

    expect(calls[0]!.url).toBe("https://api.anthropic.com/v1/messages");
    expect(calls[0]!.headers["x-api-key"]).toBe(KEY);
    expect(calls[0]!.headers["anthropic-version"]).toBe("2023-06-01");
    expect(calls[0]!.body).toMatchObject({ model: "claude-haiku-4-5", max_tokens: 600, system: "You are the assistant." });
    // The two results of the tools stand together in the user turn that follows the assistant.
    expect(calls[0]!.body.messages).toEqual([
      { role: "user", content: "Ouvre le projet" },
      {
        role: "assistant",
        content: [{ type: "text", text: "Je regarde." }, { type: "tool_use", id: "tu_1", name: "open_project", input: { name: "ThinnyTT" } }],
      },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "tu_1", content: '{"opened":true}' },
          { type: "tool_result", tool_use_id: "tu_2", content: '{"opened":false}' },
        ],
      },
    ]);
    expect(calls[0]!.body.tools).toEqual([
      { name: "open_project", description: "Open a project of the owner", input_schema: TOOLS[0]!.parameters },
    ]);
    expect(reply).toMatchObject({ content: "Voila.", toolCalls: [] });
  });

  test("reads a streamed turn and puts the input of a tool use back together", async () => {
    const { impl } = recordedFetch(() => ({
      contentType: "text/event-stream",
      body: sse([
        JSON.stringify({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }),
        JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Un " } }),
        JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "instant." } }),
        JSON.stringify({ type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "tu_7", name: "open_project" } }),
        JSON.stringify({ type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '{"name":' } }),
        JSON.stringify({ type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '"ThinnyTT"}' } }),
      ]),
    }));
    const client = createLlmClient({ providerId: "anthropic", apiKey: KEY, fetchImpl: impl });
    const pieces: string[] = [];
    const reply = await client.chat({
      model: "claude-haiku-4-5",
      messages: [{ role: "user", content: "Ouvre" }],
      maxTokens: 600,
      stream: true,
      onDelta: (delta) => pieces.push(delta),
    });
    expect(pieces).toEqual(["Un ", "instant."]);
    expect(reply.content).toBe("Un instant.");
    expect(reply.toolCalls).toEqual([
      { id: "tu_7", type: "function", function: { name: "open_project", arguments: '{"name":"ThinnyTT"}' } },
    ]);
  });
});

describe("the Gemini adapter", () => {
  test("speaks to the endpoint of the model and turns the history into contents", async () => {
    const { calls, impl } = recordedFetch(() => ({
      body: JSON.stringify({ candidates: [{ content: { parts: [{ text: "Voila." }] } }] }),
    }));
    const client = createLlmClient({ providerId: "google", apiKey: KEY, fetchImpl: impl });
    const messages: LlmChatMessage[] = [
      { role: "system", content: "You are the assistant." },
      { role: "user", content: "Ouvre le projet" },
      {
        role: "assistant",
        content: "",
        toolCalls: [{ id: "call_0", type: "function", function: { name: "open_project", arguments: '{"name":"ThinnyTT"}' } }],
      },
      { role: "tool", toolCallId: "call_0", toolName: "open_project", content: '{"opened":true}' },
    ];
    const reply = await client.chat({ model: "gemini-2.5-flash", messages, maxTokens: 600, tools: TOOLS });

    expect(calls[0]!.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
    );
    expect(calls[0]!.headers["x-goog-api-key"]).toBe(KEY);
    expect(calls[0]!.body.systemInstruction).toEqual({ parts: [{ text: "You are the assistant." }] });
    expect(calls[0]!.body.generationConfig).toEqual({ maxOutputTokens: 600 });
    expect(calls[0]!.body.tools).toEqual([
      {
        functionDeclarations: [
          { name: "open_project", description: "Open a project of the owner", parameters: TOOLS[0]!.parameters },
        ],
      },
    ]);
    expect(calls[0]!.body.contents).toEqual([
      { role: "user", parts: [{ text: "Ouvre le projet" }] },
      { role: "model", parts: [{ functionCall: { name: "open_project", args: { name: "ThinnyTT" } } }] },
      { role: "user", parts: [{ functionResponse: { name: "open_project", response: { opened: true } } }] },
    ]);
    expect(reply).toMatchObject({ content: "Voila.", toolCalls: [] });
  });

  test("streams, and gives a call that names no id one of its own", async () => {
    const { calls, impl } = recordedFetch(() => ({
      contentType: "text/event-stream",
      body: sse([
        JSON.stringify({ candidates: [{ content: { parts: [{ text: "Un " }] } }] }),
        JSON.stringify({ candidates: [{ content: { parts: [{ text: "instant." }] } }] }),
        JSON.stringify({ candidates: [{ content: { parts: [{ functionCall: { name: "open_project", args: { name: "ThinnyTT" } } }] } }] }),
      ]),
    }));
    const client = createLlmClient({ providerId: "google", apiKey: KEY, fetchImpl: impl });
    const pieces: string[] = [];
    const reply = await client.chat({
      model: "gemini-2.5-flash",
      messages: [{ role: "user", content: "Ouvre" }],
      maxTokens: 600,
      stream: true,
      onDelta: (delta) => pieces.push(delta),
    });
    expect(calls[0]!.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse",
    );
    expect(pieces).toEqual(["Un ", "instant."]);
    expect(reply.content).toBe("Un instant.");
    expect(reply.toolCalls).toEqual([
      { id: "call_0", type: "function", function: { name: "open_project", arguments: '{"name":"ThinnyTT"}' } },
    ]);
  });
});

describe("a failure of a provider", () => {
  test("is said without the key, however the provider quotes it", async () => {
    const { impl } = recordedFetch(() => ({
      status: 401,
      body: JSON.stringify({ error: { message: `Incorrect API key provided: ${KEY}. Keep it secret.` } }),
    }));
    const client = createLlmClient({ providerId: "openai", apiKey: KEY, fetchImpl: impl });
    let error: unknown = null;
    try {
      await client.chat({ model: "gpt-4o-mini", messages: [{ role: "user", content: "salut" }], maxTokens: 8 });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(LlmApiError);
    const message = (error as LlmApiError).message;
    expect((error as LlmApiError).status).toBe(401);
    expect(message).toContain("Key refused");
    expect(message).not.toContain(KEY);
  });

  test("a network error carries no status", async () => {
    const impl = (async () => {
      throw new Error("socket hang up");
    }) as unknown as typeof fetch;
    const client = createLlmClient({ providerId: "openai", apiKey: KEY, fetchImpl: impl });
    let error: unknown = null;
    try {
      await client.chat({ model: "gpt-4o-mini", messages: [{ role: "user", content: "salut" }], maxTokens: 8 });
    } catch (caught) {
      error = caught;
    }
    expect((error as LlmApiError).status).toBeNull();
    expect((error as LlmApiError).message).toContain("Network error");
  });

  test("describeProviderError takes the key out of any body, quoted or not", () => {
    const said = describeProviderError(429, `{"message":"slow down (${KEY})"}`, KEY);
    expect(said).toContain("Rate limited");
    expect(said).not.toContain(KEY);
    expect(describeProviderError(null, "<html>bad gateway</html>", KEY)).toContain("network");
  });
});

describe("the test of a key", () => {
  test("says a good key, and what a bad one is refused for", async () => {
    const good = recordedFetch(() => ({
      body: JSON.stringify({ choices: [{ message: { role: "assistant", content: "ok" } }] }),
    }));
    const ok = await testProviderKey({ providerId: "openai", apiKey: KEY, model: "gpt-4o-mini", fetchImpl: good.impl });
    expect(ok).toMatchObject({ ok: true, status: 200, error: null });
    // The minimal request: one word in, one token asked for, no tool.
    expect(good.calls[0]!.body).toMatchObject({ model: "gpt-4o-mini", max_tokens: 1, stream: false });
    expect(JSON.stringify(good.calls[0]!.body.tools ?? null)).toBe("null");

    const bad = recordedFetch(() => ({
      status: 401,
      body: JSON.stringify({ error: { message: `wrong key ${KEY}` } }),
    }));
    const refused = await testProviderKey({ providerId: "openai", apiKey: KEY, model: "gpt-4o-mini", fetchImpl: bad.impl });
    expect(refused).toMatchObject({ ok: false, status: 401 });
    expect(refused.error).toContain("Key refused");
    expect(refused.error).not.toContain(KEY);
    expect(refused.latencyMs).toBeGreaterThanOrEqual(0);
  });

  test("speaks the dialect of Anthropic and of Gemini as well", async () => {
    const anthropic = recordedFetch(() => ({ body: JSON.stringify({ content: [{ type: "text", text: "ok" }] }) }));
    const anthropicReply = await testProviderKey({
      providerId: "anthropic",
      apiKey: KEY,
      model: "claude-haiku-4-5",
      fetchImpl: anthropic.impl,
    });
    expect(anthropicReply.ok).toBe(true);
    expect(anthropic.calls[0]!.url).toBe("https://api.anthropic.com/v1/messages");

    const google = recordedFetch(() => ({
      body: JSON.stringify({ candidates: [{ content: { parts: [{ text: "ok" }] } }] }),
    }));
    const googleReply = await testProviderKey({
      providerId: "google",
      apiKey: KEY,
      model: "gemini-2.5-flash",
      fetchImpl: google.impl,
    });
    expect(googleReply.ok).toBe(true);
    expect(google.calls[0]!.url).toContain(":generateContent");
    expect(google.calls[0]!.body.generationConfig).toEqual({ maxOutputTokens: 1 });
  });

  test("comes back before its timeout when the provider never answers", async () => {
    const impl = (() => new Promise<Response>(() => undefined)) as unknown as typeof fetch;
    const started = performance.now();
    const hung = await testProviderKey({
      providerId: "openai",
      apiKey: KEY,
      model: "gpt-4o-mini",
      fetchImpl: impl,
      timeoutMs: 120,
    });
    expect(hung.ok).toBe(false);
    expect(hung.status).toBeNull();
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});

describe("the models of an endpoint the owner adds", () => {
  test("are read at the address of the endpoint, once each, with the key in the header alone", async () => {
    const good = recordedFetch(() => ({
      body: JSON.stringify({ data: [{ id: "model-a" }, { id: "model-b" }, { id: "model-b" }, "model-c", { name: "no id" }] }),
    }));
    const models = await listCustomModels({ baseUrl: "https://gateway.example.com/v1/", apiKey: KEY, fetchImpl: good.impl });
    expect(models).toEqual(["model-a", "model-b", "model-c"]);
    expect(good.calls[0]!.url).toBe("https://gateway.example.com/v1/models");
    expect(good.calls[0]!.headers.authorization).toBe(`Bearer ${KEY}`);

    // An address written whole, with the path of a request to the chats or to the models.
    const chat = recordedFetch(() => ({ body: JSON.stringify({ models: [{ id: "local-model" }] }) }));
    const fromChat = await listCustomModels({ baseUrl: "http://localhost:11434/v1/chat/completions", fetchImpl: chat.impl });
    expect(chat.calls[0]!.url).toBe("http://localhost:11434/v1/models");
    // An endpoint of the machine asks for no key when none is given.
    expect(chat.calls[0]!.headers.authorization).toBeUndefined();
    expect(fromChat).toEqual(["local-model"]);
    const modelsAddress = recordedFetch(() => ({ body: JSON.stringify({ data: ["m"] }) }));
    await listCustomModels({ baseUrl: "http://localhost:11434/v1/models", fetchImpl: modelsAddress.impl });
    expect(modelsAddress.calls[0]!.url).toBe("http://localhost:11434/v1/models");
  });

  test("say a refusal without the key, and nothing of a body that is not a list", async () => {
    const bad = recordedFetch(() => ({
      status: 401,
      body: JSON.stringify({ error: { message: `wrong key ${KEY}` } }),
    }));
    const refusal = await listCustomModels({ baseUrl: "https://gateway.example.com/v1", apiKey: KEY, fetchImpl: bad.impl }).catch(
      (error: unknown) => error,
    );
    expect(refusal).toBeInstanceOf(LlmApiError);
    expect((refusal as Error).message).toContain("Key refused");
    expect((refusal as Error).message).not.toContain(KEY);

    const html = recordedFetch(() => ({ body: `<html>${KEY}</html>`, contentType: "text/html" }));
    const notAList = await listCustomModels({ baseUrl: "https://gateway.example.com/v1", apiKey: KEY, fetchImpl: html.impl }).catch(
      (error: unknown) => error,
    );
    expect(notAList).toBeInstanceOf(LlmApiError);
    expect((notAList as Error).message).toBe("The endpoint did not answer with a list of models");

    const none = recordedFetch(() => ({ body: "{}" }));
    await expect(listCustomModels({ baseUrl: "", fetchImpl: none.impl })).rejects.toThrow("No endpoint set");
    await expect(
      listCustomModels({ baseUrl: "https://gateway.example.com/v1", fetchImpl: none.impl }),
    ).resolves.toEqual([]);
  });

  test("come back before their timeout when the endpoint never answers", async () => {
    const impl = (() => new Promise<Response>(() => undefined)) as unknown as typeof fetch;
    const started = performance.now();
    const hung = await listCustomModels({ baseUrl: "https://gateway.example.com/v1", fetchImpl: impl, timeoutMs: 120 }).catch(
      (error: unknown) => error,
    );
    expect((hung as Error).message).toBe("No answer in time");
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  test("an answer past its cap is cut, without being read whole", async () => {
    // An endpoint that answers without end: the reading stops past two megabytes, and says why.
    let cancelled = false;
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(1_000_000));
      },
      cancel() {
        cancelled = true;
      },
    });
    const streaming = (() => Promise.resolve(new Response(endless, { status: 200 }))) as unknown as typeof fetch;
    const cut = await listCustomModels({ baseUrl: "https://gateway.example.com/v1", fetchImpl: streaming }).catch(
      (error: unknown) => error,
    );
    expect((cut as Error).message).toBe("The answer of the endpoint is too large");
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThanOrEqual(6);

    // A size declared past the cap is refused before the body is asked for.
    let asked = 0;
    const announcing = (() =>
      Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ "content-length": "3000000" }),
        body: {
          getReader() {
            asked += 1;
            throw new Error("The body must not be read");
          },
        },
      }) as unknown as Response) as unknown as typeof fetch;
    await expect(listCustomModels({ baseUrl: "https://gateway.example.com/v1", fetchImpl: announcing })).rejects.toThrow("too large");
    expect(asked).toBe(0);
  });
});
