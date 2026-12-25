/**
 * The one way the daemon talks to a provider of the BYOK page, whatever its API: messages in, a
 * reply out, the pieces of text given away as they arrive, and the tool calls put back together
 * whole. An adapter carries the dialect of one family of APIs; the endpoint always comes from the
 * static table of the providers, or from the endpoint of the custom provider the settings keep.
 */
import { normalizeByokCustomBaseUrl, type ByokKeyTestResult } from "@thinnytt/shared";
import { getLlmProvider, resolveProviderEndpoint } from "./llm-providers";
import {
  readAnthropicContent,
  readOpenAiAssistantMessage,
  type OpenAiToolCall,
  type ReplyDeltaSink,
} from "./model-stream";

/** The three dialects an adapter speaks. */
export type LlmApiStyle = "openai-chat" | "anthropic-messages" | "google-gemini";

/** A message of a chat, in the one shape every adapter reads. */
export interface LlmChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  /** Only on an assistant message that asks for tools. */
  toolCalls?: OpenAiToolCall[];
  /** Only on a tool message: the id of the call it answers. */
  toolCallId?: string;
  /** Only on a tool message: the name of the tool, which Gemini wants back with the result. */
  toolName?: string;
}

/** A tool the model may call, in the one shape every adapter reads. */
export interface LlmToolSpec {
  name: string;
  description: string;
  /** A JSON schema of the arguments. */
  parameters: Record<string, unknown>;
}

export interface LlmChatRequest {
  model: string;
  messages: readonly LlmChatMessage[];
  tools?: readonly LlmToolSpec[];
  maxTokens: number;
  /** True for a reply the voice reads as it arrives. */
  stream?: boolean;
  onDelta?: ReplyDeltaSink;
  /**
   * True asks a provider that reasons before it answers to leave the reasoning out of the budget
   * of tokens. Only the dialect of OpenAI carries such a field; the others ignore it.
   */
  disableThinking?: boolean;
  /** Ends the request when it is told to, as the test of a key does after its timeout. */
  signal?: AbortSignal;
}

export interface LlmChatResult {
  content: string;
  toolCalls: OpenAiToolCall[];
  /** Why the provider stopped: "length" when the budget of tokens cut the answer or its tool calls. */
  finishReason?: string | null;
  /** What the request took, in milliseconds. */
  latencyMs: number;
}

export interface LlmClientSpec {
  providerId: string;
  apiKey: string;
  /** The endpoint of the custom provider, for the one provider the static table does not know. */
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export interface LlmProviderClient {
  readonly providerId: string;
  readonly apiStyle: LlmApiStyle;
  chat(request: LlmChatRequest): Promise<LlmChatResult>;
}

/** A failure of the request, carrying its status and never the key. */
export class LlmApiError extends Error {
  constructor(
    message: string,
    public readonly status: number | null,
  ) {
    super(message);
    this.name = "LlmApiError";
  }
}

/** The address of a provider the owner added, canonical and without the path of a request. */
function customBase(baseUrl: string | undefined): string {
  const canonical = normalizeByokCustomBaseUrl(baseUrl ?? "");
  if (!canonical) {
    throw new LlmApiError("No endpoint set for the custom provider", null);
  }
  // An address written whole, with the path of a request to the models or to a chat, is kept for what it names.
  return canonical.replace(/\/+$/, "").replace(/\/(chat\/completions|models)$/, "");
}

/**
 * The endpoint of a request to a provider the owner added: its address, then the path of the
 * request. The host of such an endpoint is the machine itself, or a public host over HTTPS.
 */
function resolveCustomEndpoint(baseUrl: string | undefined, path: "/chat/completions" | "/models"): string {
  return `${customBase(baseUrl)}${path}`;
}

/** The endpoint of a request, from the static table, or from the endpoint of the custom provider. */
function resolveEndpoint(spec: LlmClientSpec, model: string, stream: boolean): string {
  const provider = getLlmProvider(spec.providerId);
  if (!provider) {
    return resolveCustomEndpoint(spec.baseUrl, "/chat/completions");
  }
  return resolveProviderEndpoint(spec.providerId, { model, stream });
}

/** Quotes a failure of the provider in a sentence of the daemon, with the key taken out. */
export function describeProviderError(status: number | null, body: string, apiKey: string): string {
  let detail = "";
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown }; message?: unknown };
    const message = parsed.error?.message ?? parsed.message;
    if (typeof message === "string") detail = message.trim();
  } catch {
    detail = body.trim().slice(0, 160);
  }
  if (!detail) detail = status === null ? "the provider did not answer" : `the provider answered ${status}`;
  // The key is taken out of whatever the provider quoted, when there is one worth looking for.
  if (apiKey.length >= 4) {
    const escaped = apiKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    detail = detail.replace(new RegExp(escaped, "g"), "***");
  }
  const reason = status === 401 || status === 403 ? "Key refused" : status === 429 ? "Rate limited" : "Request failed";
  return `${reason} (${status ?? "network"}) ${detail}`.slice(0, 200);
}

/** Reads the body of a failed answer into an error that says nothing of the key. */
async function raiseForStatus(res: Response, apiKey: string): Promise<never> {
  let body = "";
  try {
    body = await res.text();
  } catch {
    body = "";
  }
  throw new LlmApiError(describeProviderError(res.status, body, apiKey), res.status);
}

// OpenAI-compatible chat: OpenAI, Mistral, Groq, OpenRouter, xAI, DeepSeek, Together, Z.ai, custom

function toOpenAiMessages(messages: readonly LlmChatMessage[]): Array<Record<string, unknown>> {
  return messages.map((message) => {
    if (message.role === "tool") {
      return {
        role: "tool",
        tool_call_id: message.toolCallId ?? "",
        content: message.content,
      };
    }
    if (message.role === "assistant" && message.toolCalls?.length) {
      return {
        role: "assistant",
        content: message.content,
        tool_calls: message.toolCalls,
      };
    }
    return { role: message.role, content: message.content };
  });
}

function toOpenAiTools(tools: readonly LlmToolSpec[]): Array<Record<string, unknown>> {
  return tools.map((tool) => ({
    type: "function",
    function: { name: tool.name, description: tool.description, parameters: tool.parameters },
  }));
}

// Anthropic messages: the system stands out of the messages, the results of the tools come back
// grouped in the user turn that follows the assistant that asked for them.

function toAnthropicSystem(messages: readonly LlmChatMessage[]): string {
  return messages
    .filter((message) => message.role === "system")
    .map((message) => message.content)
    .join("\n\n");
}

type AnthropicBlock = Record<string, unknown>;

function toAnthropicMessages(messages: readonly LlmChatMessage[]): Array<{ role: "user" | "assistant"; content: string | AnthropicBlock[] }> {
  const out: Array<{ role: "user" | "assistant"; content: string | AnthropicBlock[] }> = [];
  for (const message of messages) {
    if (message.role === "system") continue;
    if (message.role === "assistant") {
      const blocks: AnthropicBlock[] = [];
      if (message.content) blocks.push({ type: "text", text: message.content });
      for (const call of message.toolCalls ?? []) {
        let input: unknown = {};
        try {
          input = JSON.parse(call.function.arguments || "{}");
        } catch {
          input = {};
        }
        blocks.push({ type: "tool_use", id: call.id, name: call.function.name, input });
      }
      out.push({ role: "assistant", content: blocks.length > 0 ? blocks : [{ type: "text", text: "" }] });
      continue;
    }
    if (message.role === "tool") {
      // The results of a turn stand together in one user message, as the API asks.
      const last = out[out.length - 1];
      const block: AnthropicBlock = {
        type: "tool_result",
        tool_use_id: message.toolCallId ?? "",
        content: message.content,
      };
      if (last && last.role === "user" && Array.isArray(last.content)) {
        last.content.push(block);
      } else {
        out.push({ role: "user", content: [block] });
      }
      continue;
    }
    out.push({ role: "user", content: message.content });
  }
  return out;
}

/** The reply of an Anthropic turn, in the shape every adapter answers with. */
async function readAnthropicReply(res: Response, onDelta?: ReplyDeltaSink): Promise<{ content: string; toolCalls: OpenAiToolCall[] }> {
  const blocks = await readAnthropicContent(res, onDelta);
  let content = "";
  const toolCalls: OpenAiToolCall[] = [];
  for (const block of blocks) {
    if (block.type === "text" && typeof block.text === "string") {
      content += (content ? "\n" : "") + block.text;
      continue;
    }
    if (block.type === "tool_use") {
      toolCalls.push({
        id: String(block.id ?? ""),
        type: "function",
        function: {
          name: String(block.name ?? ""),
          arguments: JSON.stringify(block.input ?? {}),
        },
      });
    }
  }
  return { content, toolCalls };
}

// Google Gemini: the history is a list of contents, the tools are function declarations, and the
// model names its calls without giving them an id, so one is made up for the turn.

type GeminiPart = Record<string, unknown>;

function toGeminiContents(messages: readonly LlmChatMessage[]): { system: string; contents: Array<Record<string, unknown>> } {
  const systemParts: string[] = [];
  const contents: Array<Record<string, unknown>> = [];
  for (const message of messages) {
    if (message.role === "system") {
      systemParts.push(message.content);
      continue;
    }
    const role = message.role === "assistant" ? "model" : "user";
    const parts: GeminiPart[] = [];
    if (message.role === "tool") {
      let response: unknown = {};
      try {
        response = JSON.parse(message.content || "{}");
      } catch {
        response = { result: message.content };
      }
      parts.push({ functionResponse: { name: message.toolName ?? "", response } });
    } else if (message.role === "assistant" && message.toolCalls?.length) {
      if (message.content) parts.push({ text: message.content });
      for (const call of message.toolCalls) {
        let args: unknown = {};
        try {
          args = JSON.parse(call.function.arguments || "{}");
        } catch {
          args = {};
        }
        parts.push({ functionCall: { name: call.function.name, args } });
      }
    } else if (message.content) {
      parts.push({ text: message.content });
    }
    if (parts.length === 0) continue;
    const last = contents[contents.length - 1];
    if (last && last.role === role) {
      (last.parts as GeminiPart[]).push(...parts);
    } else {
      contents.push({ role, parts });
    }
  }
  return { system: systemParts.join("\n\n"), contents };
}

function toGeminiTools(tools: readonly LlmToolSpec[]): Array<Record<string, unknown>> {
  return [
    {
      functionDeclarations: tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      })),
    },
  ];
}

function emptyGeminiBody(): { content: string; toolCalls: OpenAiToolCall[] } {
  return { content: "", toolCalls: [] };
}

/** Reads the reply of a Gemini turn, streamed or not. */
async function readGeminiReply(res: Response, onDelta?: ReplyDeltaSink): Promise<{ content: string; toolCalls: OpenAiToolCall[] }> {
  const isEventStream = (res.headers.get("content-type") ?? "").includes("text/event-stream");
  const chunks: Array<Record<string, unknown>> = [];
  if (!isEventStream) {
    chunks.push((await res.json()) as Record<string, unknown>);
  } else {
    const reader = res.body?.getReader();
    if (!reader) return emptyGeminiBody();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, "").trim();
        buffer = buffer.slice(newline + 1);
        if (line.startsWith("data:")) {
          const payload = line.slice(5).trim();
          if (payload && payload !== "[DONE]") {
            try {
              chunks.push(JSON.parse(payload) as Record<string, unknown>);
            } catch {
              // A line that is not JSON says nothing.
            }
          }
        }
        newline = buffer.indexOf("\n");
      }
    }
  }

  let content = "";
  const toolCalls: OpenAiToolCall[] = [];
  for (const chunk of chunks) {
    const candidates = chunk.candidates;
    if (!Array.isArray(candidates)) continue;
    const first = candidates[0] as { content?: { parts?: GeminiPart[] } } | undefined;
    const parts = first?.content?.parts;
    if (!Array.isArray(parts)) continue;
    for (const part of parts) {
      if (typeof part.text === "string" && part.text) {
        content += part.text;
        onDelta?.(part.text);
        continue;
      }
      const call = part.functionCall as { name?: unknown; args?: unknown } | undefined;
      if (call && typeof call.name === "string") {
        toolCalls.push({
          id: `call_${toolCalls.length}`,
          type: "function",
          function: { name: call.name, arguments: JSON.stringify(call.args ?? {}) },
        });
      }
    }
  }
  return { content, toolCalls };
}

/**
 * The client of a provider: one `chat` for the three dialects, built from the static table of the
 * providers and the key given. Nothing here reads the environment or the settings.
 */
export function createLlmClient(spec: LlmClientSpec): LlmProviderClient {
  const doFetch = spec.fetchImpl ?? globalThis.fetch;
  const now = spec.now ?? (() => performance.now());
  const provider = getLlmProvider(spec.providerId);
  const apiStyle: LlmApiStyle = provider?.apiStyle ?? "openai-chat";
  // The key of a provider stands in a header of its own; it is read once, never logged.
  const apiKey = spec.apiKey;

  const send = async (
    url: string,
    headers: Record<string, string>,
    body: unknown,
    signal?: AbortSignal,
  ): Promise<Response> => {
    let res: Response;
    try {
      res = await doFetch(url, {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      throw new LlmApiError(
        `Network error: ${error instanceof Error ? error.message : "unknown"}`,
        null,
      );
    }
    if (!res.ok) await raiseForStatus(res, apiKey);
    return res;
  };

  return {
    providerId: spec.providerId,
    apiStyle,
    async chat(request: LlmChatRequest): Promise<LlmChatResult> {
      const started = now();
      const stream = request.stream === true;
      const result =
        apiStyle === "anthropic-messages"
          ? await chatAnthropic(request, stream, send, apiKey)
          : apiStyle === "google-gemini"
            ? await chatGemini(spec, request, stream, send, apiKey)
            : await chatOpenAi(spec, request, stream, send, apiKey);
      return { ...result, latencyMs: now() - started };
    },
  };
}

/** What one ask of a provider came back as, told apart by why it says nothing. */
export type LlmAskOutcome =
  | { kind: "answered"; text: string }
  | { kind: "empty" }
  | { kind: "refused"; status: number; message: string }
  | { kind: "unreachable"; message: string };

/**
 * One ask of a provider, without the tools: its answer, or its failure told apart by kind. A
 * refusal carries the status the provider answered with; a provider that cannot be reached
 * carries the reason of the network. Nothing here swallows a failure into a null.
 */
export async function askProviderOnce(client: LlmProviderClient, request: LlmChatRequest): Promise<LlmAskOutcome> {
  let reply: LlmChatResult;
  try {
    reply = await client.chat(request);
  } catch (error) {
    if (error instanceof LlmApiError && error.status !== null) {
      return { kind: "refused", status: error.status, message: error.message };
    }
    return { kind: "unreachable", message: error instanceof Error ? error.message : "unknown error" };
  }
  return reply.content.trim() === "" ? { kind: "empty" } : { kind: "answered", text: reply.content };
}

type Sender = (
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal?: AbortSignal,
) => Promise<Response>;

async function chatOpenAi(
  spec: LlmClientSpec,
  request: LlmChatRequest,
  stream: boolean,
  send: Sender,
  apiKey: string,
): Promise<Omit<LlmChatResult, "latencyMs">> {
  const url = resolveEndpoint(spec, request.model, stream);
  const body: Record<string, unknown> = {
    model: request.model,
    messages: toOpenAiMessages(request.messages),
    max_tokens: request.maxTokens,
    stream,
  };
  if (request.tools?.length) body.tools = toOpenAiTools(request.tools);
  if (request.tools?.length) body.tools = toOpenAiTools(request.tools);
  // The field of Z.ai that switches the reasoning off; no other dialect carries one.
  if (request.disableThinking) body.thinking = { type: "disabled" };
  const res = await send(url, { authorization: `Bearer ${apiKey}` }, body, request.signal);
  const message = await readOpenAiAssistantMessage(res, stream ? request.onDelta : undefined);
  return {
    content: message.content,
    toolCalls: message.tool_calls ?? [],
    finishReason: message.finish_reason ?? null,
  };
}

async function chatAnthropic(
  request: LlmChatRequest,
  stream: boolean,
  send: Sender,
  apiKey: string,
): Promise<Omit<LlmChatResult, "latencyMs">> {
  const url = resolveProviderEndpoint("anthropic", { stream });
  const body: Record<string, unknown> = {
    model: request.model,
    max_tokens: request.maxTokens,
    ...(toAnthropicSystem(request.messages) ? { system: toAnthropicSystem(request.messages) } : {}),
    messages: toAnthropicMessages(request.messages),
    stream,
  };
  if (request.tools?.length) {
    body.tools = request.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.parameters,
    }));
  }
  const res = await send(url, { "x-api-key": apiKey, "anthropic-version": "2023-06-01" }, body, request.signal);
  return readAnthropicReply(res, stream ? request.onDelta : undefined);
}

async function chatGemini(
  spec: LlmClientSpec,
  request: LlmChatRequest,
  stream: boolean,
  send: Sender,
  apiKey: string,
): Promise<Omit<LlmChatResult, "latencyMs">> {
  const url = resolveEndpoint(spec, request.model, stream);
  const { system, contents } = toGeminiContents(request.messages);
  const body: Record<string, unknown> = {
    contents,
    generationConfig: { maxOutputTokens: request.maxTokens },
  };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  if (request.tools?.length) body.tools = toGeminiTools(request.tools);
  const res = await send(url, { "x-goog-api-key": apiKey }, body, request.signal);
  return readGeminiReply(res, stream ? request.onDelta : undefined);
}

export interface LlmKeyTestOptions extends LlmClientSpec {
  /** The model the minimal request reads. Empty: the default of the provider is not known either. */
  model: string;
  /** How long the call may take. Default 15 seconds. */
  timeoutMs?: number;
}

/**
 * The minimal request a key of a provider is judged on: one word in, one token asked for, no tool.
 * The key goes to the provider and nowhere else, and what comes back says nothing of it.
 */
export async function testProviderKey(options: LlmKeyTestOptions): Promise<ByokKeyTestResult> {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  const client = createLlmClient({ ...options, fetchImpl: options.fetchImpl });
  const started = performance.now();
  // The request and its deadline run together: a transport that never answers cannot hold the
  // settings page past the deadline, whatever the `fetch` does with the signal.
  const attempt = client.chat({
    model: options.model,
    messages: [{ role: "user", content: "ping" }],
    maxTokens: 1,
    signal: controller.signal,
  });
  // The attempt is read once by the race below; when the deadline wins, its failure is not one
  // nobody looked at.
  attempt.catch(() => undefined);
  let alarm: ReturnType<typeof setTimeout> | null = null;
  const deadline = new Promise<never>((_, reject) => {
    alarm = setTimeout(() => reject(new LlmApiError("No answer in time", null)), timeoutMs);
    alarm.unref?.();
  });
  try {
    await Promise.race([attempt, deadline]);
    return { ok: true, status: 200, latencyMs: Math.round(performance.now() - started), error: null };
  } catch (error) {
    const status = error instanceof LlmApiError ? error.status : null;
    const message = error instanceof Error ? error.message : "unknown error";
    return {
      ok: false,
      status,
      latencyMs: Math.round(performance.now() - started),
      error: message.slice(0, 200),
    };
  } finally {
    clearTimeout(timer);
    if (alarm) clearTimeout(alarm);
  }
}

export interface CustomModelsOptions {
  /** The address of the provider the owner added. */
  baseUrl: string;
  /** The key of that endpoint, when it asks for one: it goes into the header of the request and nowhere else. */
  apiKey?: string;
  fetchImpl?: typeof fetch;
  /** How long the call may take. Default 15 seconds. */
  timeoutMs?: number;
}

/** How many ids of models a reading keeps, and how many bytes of an answer it reads: an endpoint that serves thousands says its first ones. */
const CUSTOM_MODELS_MAX = 500;
const CUSTOM_MODELS_BYTES_MAX = 2_000_000;

/**
 * The body of an answer as text, and no more than `maxBytes` of it: what comes past is neither
 * read nor kept, and the call is cut. A body may be long without saying how long it is.
 */
async function readBounded(res: Response, maxBytes: number): Promise<string> {
  const declared = Number(res.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new LlmApiError("The answer of the endpoint is too large", null);
  }
  if (!res.body) return await res.text();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > maxBytes) throw new LlmApiError("The answer of the endpoint is too large", null);
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    if (error instanceof LlmApiError) throw error;
    throw new LlmApiError(`Network error: ${error instanceof Error ? error.message : "unknown"}`, null);
  }
  const joined = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(joined);
}

/**
 * The ids of the models an endpoint that speaks the dialect of OpenAI serves (`GET /models`), in
 * the order it gives them. A failure is an `LlmApiError` that quotes nothing of the key.
 */
export async function listCustomModels(options: CustomModelsOptions): Promise<string[]> {
  const doFetch = options.fetchImpl ?? globalThis.fetch;
  const url = resolveCustomEndpoint(options.baseUrl, "/models");
  const apiKey = options.apiKey ?? "";
  const timeoutMs = options.timeoutMs ?? 15_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  const attempt = (async (): Promise<string> => {
    const res = await doFetch(url, {
      method: "GET",
      redirect: "error",
      ...(apiKey ? { headers: { authorization: `Bearer ${apiKey}` } } : {}),
      signal: controller.signal,
    });
    if (!res.ok) await raiseForStatus(res, apiKey);
    return await readBounded(res, CUSTOM_MODELS_BYTES_MAX);
  })();
  // The attempt is read once by the race below; when the deadline wins, its failure is not one
  // nobody looked at.
  attempt.catch(() => undefined);
  let alarm: ReturnType<typeof setTimeout> | null = null;
  const deadline = new Promise<never>((_, reject) => {
    alarm = setTimeout(() => reject(new LlmApiError("No answer in time", null)), timeoutMs);
    alarm.unref?.();
  });
  let text: string;
  try {
    text = await Promise.race([attempt, deadline]);
  } catch (error) {
    if (error instanceof LlmApiError) throw error;
    throw new LlmApiError(`Network error: ${error instanceof Error ? error.message : "unknown"}`, null);
  } finally {
    clearTimeout(timer);
    if (alarm) clearTimeout(alarm);
  }
  let body: unknown = null;
  try {
    body = JSON.parse(text) as unknown;
  } catch {
    // A body that is not a list says nothing worth quoting.
    throw new LlmApiError("The endpoint did not answer with a list of models", null);
  }
  const source = body && typeof body === "object" ? (body as { data?: unknown; models?: unknown }) : {};
  const list = Array.isArray(source.data) ? source.data : Array.isArray(source.models) ? source.models : [];
  const ids: string[] = [];
  for (const entry of list) {
    const id = typeof entry === "string" ? entry : entry && typeof entry === "object" ? String((entry as { id?: unknown }).id ?? "") : "";
    const trimmed = id.trim();
    if (trimmed && !ids.includes(trimmed)) ids.push(trimmed);
    if (ids.length >= CUSTOM_MODELS_MAX) break;
  }
  return ids;
}
