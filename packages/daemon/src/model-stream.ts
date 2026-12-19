/**
 * The reply of a model as it streams out of the provider: the pieces of text are given away as
 * they arrive, so the voice can start before the sentence ends. A provider that answers with a
 * plain JSON body, and the stands-in of the tests, are read the old way.
 */

/** Where the pieces of a reply go. `reset` says the pieces before were not the reply. */
export type ReplyDeltaSink = (delta: string, reset?: boolean) => void;

/** The lines of a server-sent events body, one by one, as the chunks arrive. */
async function* sseLines(res: Response): AsyncGenerator<string> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const line = buffer.slice(0, newline).replace(/\r$/, "");
      buffer = buffer.slice(newline + 1);
      if (line) yield line;
      newline = buffer.indexOf("\n");
    }
  }
  buffer += decoder.decode();
  const rest = buffer.replace(/\r$/, "").trim();
  if (rest) yield rest;
}

function isEventStream(res: Response): boolean {
  return (res.headers.get("content-type") ?? "").includes("text/event-stream");
}

/** One `data:` payload of a line, or null when the line says nothing. */
function dataPayload(line: string): string | null {
  if (!line.startsWith("data:")) return null;
  return line.slice(5).trim();
}

export interface OpenAiToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface OpenAiAssistantMessage {
  role: "assistant";
  content: string;
  tool_calls?: OpenAiToolCall[];
  /** Why the provider stopped: "length" when the budget of tokens cut the answer or its tool calls. */
  finish_reason?: string | null;
}

/**
 * The assistant message of an OpenAI-compatible chat, streamed or not. Text pieces go to the
 * sink as they arrive; the tool calls, which the provider cuts in fragments, come back whole.
 */
export async function readOpenAiAssistantMessage(
  res: Response,
  onDelta?: ReplyDeltaSink,
): Promise<OpenAiAssistantMessage> {
  if (!isEventStream(res)) {
    const data = (await res.json()) as {
      choices?: Array<{
        finish_reason?: string | null;
        message?: { role?: string; content?: string | null; tool_calls?: OpenAiToolCall[] };
      }>;
    };
    const message = data.choices?.[0]?.message;
    return {
      role: "assistant",
      content: typeof message?.content === "string" ? message.content : "",
      ...(message?.tool_calls ? { tool_calls: message.tool_calls } : {}),
      ...(data.choices?.[0]?.finish_reason ? { finish_reason: data.choices[0].finish_reason } : {}),
    };
  }

  let content = "";
  const toolCalls = new Map<number, OpenAiToolCall>();
  let finishReason: string | null = null;
  for await (const line of sseLines(res)) {
    const payload = dataPayload(line);
    if (payload === null) continue;
    if (payload === "[DONE]") break;
    let chunk: {
      choices?: Array<{
        delta?: {
          content?: string | null;
          tool_calls?: Array<{
            index?: number;
            id?: string;
            function?: { name?: string; arguments?: string };
          }>;
        };
        finish_reason?: string | null;
      }>;
    };
    try {
      chunk = JSON.parse(payload) as typeof chunk;
    } catch {
      continue;
    }
    const delta = chunk.choices?.[0]?.delta;
    if (typeof chunk.choices?.[0]?.finish_reason === "string") {
      finishReason = chunk.choices[0].finish_reason;
    }
    if (typeof delta?.content === "string" && delta.content) {
      content += delta.content;
      onDelta?.(delta.content);
    }
    if (Array.isArray(delta?.tool_calls)) {
      for (const piece of delta.tool_calls) {
        const index = typeof piece.index === "number" ? piece.index : toolCalls.size;
        const call =
          toolCalls.get(index) ?? { id: "", type: "function" as const, function: { name: "", arguments: "" } };
        if (piece.id) call.id = piece.id;
        if (piece.function?.name) call.function.name = piece.function.name;
        if (typeof piece.function?.arguments === "string") call.function.arguments += piece.function.arguments;
        toolCalls.set(index, call);
      }
    }
  }

  const message: OpenAiAssistantMessage = { role: "assistant", content, finish_reason: finishReason };
  if (toolCalls.size > 0) {
    message.tool_calls = [...toolCalls.entries()].sort(([a], [b]) => a - b).map(([, call]) => call);
  }
  return message;
}

/**
 * The content blocks of an Anthropic message, streamed or not: the text blocks with their text
 * whole, the tool uses with their input parsed back together.
 */
export async function readAnthropicContent(
  res: Response,
  onDelta?: ReplyDeltaSink,
): Promise<Array<Record<string, unknown>>> {
  if (!isEventStream(res)) {
    const data = (await res.json()) as { content?: Array<Record<string, unknown>> };
    return Array.isArray(data.content) ? data.content : [];
  }

  const blocks: Array<Record<string, unknown>> = [];
  // The input of a tool use arrives as pieces of JSON, put back together at the end.
  const partialJson: string[] = [];
  for await (const line of sseLines(res)) {
    const payload = dataPayload(line);
    if (payload === null) continue;
    let chunk: {
      type?: string;
      index?: number;
      content_block?: { type?: string; id?: string; name?: string; text?: string };
      delta?: { type?: string; text?: string; partial_json?: string };
    };
    try {
      chunk = JSON.parse(payload) as typeof chunk;
    } catch {
      continue;
    }
    const index = typeof chunk.index === "number" ? chunk.index : blocks.length;
    if (chunk.type === "content_block_start") {
      const block = chunk.content_block ?? {};
      if (block.type === "tool_use") {
        blocks[index] = { type: "tool_use", id: block.id ?? "", name: block.name ?? "", input: {} };
        partialJson[index] = "";
      } else {
        blocks[index] = { type: "text", text: typeof block.text === "string" ? block.text : "" };
        partialJson[index] = "";
      }
    } else if (chunk.type === "content_block_delta") {
      const block = (blocks[index] ??= { type: "text", text: "" });
      if (chunk.delta?.type === "text_delta" && typeof chunk.delta.text === "string") {
        block.text = String(block.text ?? "") + chunk.delta.text;
        onDelta?.(chunk.delta.text);
      } else if (chunk.delta?.type === "input_json_delta" && typeof chunk.delta.partial_json === "string") {
        partialJson[index] = (partialJson[index] ?? "") + chunk.delta.partial_json;
      }
    }
  }

  return blocks.map((block, index) => {
    if (block.type === "tool_use") {
      try {
        return { ...block, input: partialJson[index] ? JSON.parse(partialJson[index]!) : {} };
      } catch {
        return { ...block, input: {} };
      }
    }
    return block;
  });
}
