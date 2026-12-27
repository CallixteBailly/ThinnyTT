/**
 * The loop of the coding agent built into ThinnyTT: it walks the order of the
 * owner through the model, one step at a time, and runs the tools the model
 * asks for, each one behind its decision, the guard of loops and, when the
 * session asks for it, the approval of the owner. Everything the model sees
 * stands in the transcript of the session before the next request, and the
 * turn ends in every case: an answer, the cap of steps, a cancellation or an
 * error, never a wait left hanging.
 */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  buildToolCallEvent,
  buildToolResultEvent,
  type TurnCallbacks,
  type TurnMessageEvent,
  type TurnResult,
} from "../adapters/types";
import { ToolLoopGuard } from "../tool-loop-guard";
import type { LlmChatMessage, LlmChatResult, LlmToolSpec } from "../llm-client";
import type { OpenAiToolCall } from "../model-stream";
import {
  COMPACTION_PROMPT,
  contextWindowOf,
  estimateTokens,
  isContextOverflow,
  pruneToolOutputs,
} from "./context";
import { buildSystemPrompt } from "./prompt";
import { openTranscript } from "./transcript";
import type {
  AgentModelClient,
  AgentModelRoute,
  AgentTool,
  AgentToolContext,
  AgentToolDecision,
  AgentToolResult,
} from "./types";

/** The steps of the model a turn may take before it stops without an answer. */
export const MAX_STEPS_PER_TURN = 150;

/** The budget of tokens of one request to the model. */
export const AGENT_STEP_MAX_TOKENS = 16_000;

/** The budget of tokens of the one call that summarizes the earlier part. */
const COMPACTION_MAX_TOKENS = 2000;

/** The characters of unreadable arguments that are named to the model, no more. */
const ARGS_RECEIVED_MAX_CHARS = 80;

/**
 * The arguments of a call of the model. Missing, empty or blank means a call
 * without arguments; a JSON object is taken as it is; anything else is
 * refused before any tool runs, and the text that was received comes back so
 * the model can correct itself.
 */
function parseArguments(call: OpenAiToolCall): {
  args: Record<string, unknown>;
  unreadable: string | null;
} {
  const raw = call.function.arguments;
  if (typeof raw !== "string" || raw.trim() === "") {
    return { args: {}, unreadable: null };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { args: parsed as Record<string, unknown>, unreadable: null };
    }
    return { args: {}, unreadable: raw };
  } catch {
    return { args: {}, unreadable: raw };
  }
}

/** What a turn of the built-in agent is given. */
export interface AgentTurnInput {
  route: AgentModelRoute;
  client: AgentModelClient;
  tools: readonly AgentTool[];
  nativeSessionId: string | null;
  cwd: string;
  prompt: string;
  /** The model the session asks for. Empty: that of the route. */
  model: string;
  autoCompactPercent: number | null;
  approvals: "ask" | "never";
  /** The tools the session must not offer. */
  deniedTools: readonly string[] | undefined;
  callbacks: TurnCallbacks;
  signal: AbortSignal | undefined;
  sessionsDir: string;
  home: string;
}

/** What a turn of the built-in agent gives back. */
export interface AgentTurnOutcome {
  result: TurnResult;
  /** The id of the transcript: the native session id of the session. */
  nativeSessionId: string;
}

/** The message of a thrown value, whatever it is. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The first line of a text, for the summary of a turn. */
function firstLine(text: string): string {
  return text.split("\n")[0] ?? "";
}

/**
 * Where a compaction cuts: the oldest half of the conversation by characters,
 * with the kept part starting on a user message, and never on a tool message.
 * Returns the index of the first kept message, or null when nothing can be
 * folded away.
 */
function chooseCut(messages: readonly LlmChatMessage[]): number | null {
  if (messages.length < 2) return null;
  let total = 0;
  for (const message of messages) total += message.content.length;
  const half = total / 2;
  let upTo = 0;
  let seen = 0;
  // The last message, the current order, is never cut away.
  for (let index = 0; index < messages.length - 1; index += 1) {
    seen += messages[index]!.content.length;
    upTo = index + 1;
    if (seen >= half) break;
  }
  if (upTo < 1) return null;
  // Prefer the largest boundary at or below the half point that lands on a user message.
  let cut = upTo;
  while (cut > 1 && messages[cut]!.role !== "user") cut -= 1;
  if (messages[cut]!.role === "user") return cut;
  // No user boundary there: keep the half point, but never leave a tool message first.
  cut = upTo;
  while (cut > 1 && messages[cut]!.role === "tool") cut -= 1;
  if (messages[cut]!.role === "tool") return null;
  return cut;
}

/**
 * One turn of the agent: the order goes through the model, the tools the model
 * asks for run behind their decision and their guard, and the answer comes
 * back. The paths of the turn itself never throw: the model, the tools, the
 * approvals and the compaction are caught, and the turn ends in a result. Only
 * the opening of the transcript, before the turn starts, can reject.
 */
export async function runAgentTurn(input: AgentTurnInput): Promise<AgentTurnOutcome> {
  // The order is the one piece the turn cannot repair: a prompt that is not a
  // string ends the turn here, before any transcript is opened, any step is
  // counted or any request leaves for the model.
  if (typeof input.prompt !== "string") {
    const sessionId = input.nativeSessionId ?? randomUUID();
    return {
      result: {
        ok: false,
        nativeSessionId: sessionId,
        outputText: "",
        summary: "",
        error: "The order of the turn is not a text: the turn ends before any request to the model.",
      },
      nativeSessionId: sessionId,
    };
  }
  const sessionId = input.nativeSessionId ?? randomUUID();
  const transcriptFile = join(input.sessionsDir, `${sessionId}.jsonl`);
  const isNewSession = !existsSync(transcriptFile);
  const store = openTranscript(input.sessionsDir, sessionId);
  if (isNewSession) input.callbacks.onNativeSessionId?.(sessionId);

  const messages: LlmChatMessage[] = store.messages();
  const order: LlmChatMessage = { role: "user", content: input.prompt };
  store.append(order);
  messages.push(order);

  const controller = new AbortController();
  const onAbort = (): void => controller.abort();
  if (input.signal?.aborted) controller.abort();
  input.signal?.addEventListener("abort", onAbort, { once: true });

  const system: LlmChatMessage = {
    role: "system",
    content: buildSystemPrompt({ cwd: input.cwd, today: new Date().toISOString().slice(0, 10) }),
  };
  const model = input.model || input.route.model;
  const contextWindow = contextWindowOf(model);
  const limit = (contextWindow * (input.autoCompactPercent ?? 50)) / 100;
  const guard = new ToolLoopGuard();
  const ctx: AgentToolContext = {
    cwd: input.cwd,
    signal: controller.signal,
    readFiles: new Set<string>(),
    home: input.home,
  };
  const denied = input.deniedTools ?? [];
  const allowedTools = input.tools.filter((tool) => !denied.includes(tool.name));
  const toolSpecs: LlmToolSpec[] = allowedTools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  }));

  let outputText = "";
  let done = false;
  let cancelled = false;
  let error: string | undefined;
  let overflowRetried = false;

  const compact = async (force: boolean, note: "pressure" | "overflow"): Promise<void> => {
    const before = estimateTokens(messages);
    // The answers of tools that are too long to keep give way to their head and tail first.
    const pruned = pruneToolOutputs(messages);
    for (let index = 0; index < pruned.length; index += 1) messages[index] = pruned[index]!;
    if (!force && estimateTokens(messages) <= limit) return;

    const cut = chooseCut(messages);
    if (cut === null) {
      // Nothing can be folded: the gauge says so by staying where it was.
      input.callbacks.onCompacted?.({ before, after: estimateTokens(messages), error: null });
      return;
    }
    const removed = messages.slice(0, cut);
    const text = removed.map((message) => `${message.role}: ${message.content}`).join("\n\n");
    try {
      const reply = await input.client.chat({
        model,
        messages: [
          { role: "system", content: COMPACTION_PROMPT },
          { role: "user", content: text },
        ],
        maxTokens: COMPACTION_MAX_TOKENS,
        signal: controller.signal,
      });
      const summary = reply.content.trim() || "(the earlier part of the session was folded away)";
      store.compact(cut, summary, note);
      const fresh = store.messages();
      messages.length = 0;
      for (const message of fresh) messages.push(message);
      input.callbacks.onCompacted?.({ before, after: estimateTokens(messages), error: null });
    } catch (caught) {
      // The turn goes on with what it has: the pruning above already lightened it.
      input.callbacks.onCompacted?.({ before, after: before, error: messageOf(caught).slice(0, 200) });
    }
  };

  const askModel = (): Promise<LlmChatResult> =>
    input.client.chat({
      model,
      messages: [system, ...messages],
      tools: toolSpecs,
      maxTokens: AGENT_STEP_MAX_TOKENS,
      stream: true,
      onDelta: (delta) => input.callbacks.onDelta?.(delta),
      signal: controller.signal,
    });

  /**
   * Waits for the answer of the owner to a call that asks. The wait races the
   * signal of the turn: a cancellation ends it as a refusal, so a cancelled
   * turn never stays behind a question nobody will answer.
   */
  const waitApproval = async (request: {
    toolName: string;
    description: string;
    payload: Record<string, unknown>;
  }): Promise<"allow" | "deny"> => {
    const callback = input.callbacks.onApprovalRequest;
    if (!callback) return "deny";
    if (controller.signal.aborted) return "deny";
    let onAbort: (() => void) | null = null;
    const cancelled: Promise<"deny"> = new Promise((resolve) => {
      onAbort = () => resolve("deny");
      controller.signal.addEventListener("abort", onAbort, { once: true });
    });
    try {
      return await Promise.race([callback(request), cancelled]);
    } finally {
      if (onAbort) controller.signal.removeEventListener("abort", onAbort);
    }
  };

  /**
   * Ends a call the turn will not run because the turn was stopped: the two
   * events reach the page, and the transcript keeps one tool message per call
   * of the assistant message, so the conversation stays valid.
   */
  const stopOneCall = (call: OpenAiToolCall): LlmChatMessage => {
    const toolCallId = call.id;
    const toolName = call.function.name;
    const callEvent: TurnMessageEvent = buildToolCallEvent({
      toolName,
      toolInput: parseArguments(call).args,
      toolCallId,
    });
    input.callbacks.onMessage?.(callEvent);
    const content = "The turn was stopped before this call ran.";
    const resultEvent: TurnMessageEvent = {
      ...buildToolResultEvent({ toolName, toolCallId, output: content, isError: true }),
      filePaths: callEvent.filePaths ?? null,
    };
    input.callbacks.onMessage?.(resultEvent);
    return { role: "tool", toolCallId, toolName, content };
  };

  /** Processes one call of the model: decision, guard, approval, run, events. */
  const runOneCall = async (call: OpenAiToolCall): Promise<LlmChatMessage> => {
    const toolCallId = call.id;
    const toolName = call.function.name;
    const parsed = parseArguments(call);
    const args = parsed.args;
    // The text the model sent when it sent no object, cut for the card as the
    // refusal cuts it for the model.
    const received =
      parsed.unreadable === null
        ? null
        : parsed.unreadable.length > ARGS_RECEIVED_MAX_CHARS
          ? `${parsed.unreadable.slice(0, ARGS_RECEIVED_MAX_CHARS)}...`
          : parsed.unreadable;

    // The card of the call carries what the model sent: an object as it is, an
    // unreadable text named as such, never the bare `{}`.
    const callEvent: TurnMessageEvent = buildToolCallEvent({
      toolName,
      toolInput: received !== null ? { arguments_text: received } : args,
      toolCallId,
    });
    input.callbacks.onMessage?.(callEvent);

    // Ends a call: the event for the page, and the message the model reads.
    const finish = (content: string, isError: boolean, result?: AgentToolResult): LlmChatMessage => {
      const resultEvent: TurnMessageEvent = {
        ...buildToolResultEvent({
          toolName,
          toolCallId,
          output: result ? (result.outputFull ?? result.output) : content,
          isError,
        }),
        filePaths: result?.filePaths ?? callEvent.filePaths ?? null,
      };
      input.callbacks.onMessage?.(resultEvent);
      return { role: "tool", toolCallId, toolName, content };
    };

    if (parsed.unreadable !== null) {
      return finish(
        `Refused: the arguments of the call are not an object (received: ${received}). ` +
          "Give a JSON object of arguments.",
        true,
      );
    }

    const tool = allowedTools.find((candidate) => candidate.name === toolName);
    if (!tool) return finish(`Unknown tool: ${toolName}`, true);

    const verdict = guard.check(toolName, args);
    if (verdict.blocked) return finish(verdict.reason, true);

    let decision: AgentToolDecision;
    try {
      decision = tool.decide(args, ctx);
    } catch (caught) {
      return finish(messageOf(caught), true);
    }
    if (decision.decision === "deny") return finish(decision.reason, true);

    let approved = false;
    if (decision.decision === "ask") {
      if (decision.refusal !== undefined && input.approvals === "never") {
        // The mode that allows everything keeps one refusal: a file of
        // credentials of another tool. The question is not turned away, no
        // card is raised, and the model reads why.
        return finish(decision.refusal, true);
      }
      if (input.approvals === "never" && decision.mandatory !== true) {
        // The session never asks: the call runs on its own, as the shell tool
        // does. A mandatory ask (Ruling P3-g, computerUseRequireApproval) is
        // not turned away by "never": the more specific word of the owner wins.
        approved = true;
      } else if (!input.callbacks.onApprovalRequest) {
        return finish("Refused by the owner", true);
      } else {
        let answer: "allow" | "deny";
        try {
          answer = await waitApproval({
            toolName,
            description: decision.reason,
            payload: args,
          });
        } catch {
          return finish("Refused by the owner", true);
        }
        if (answer !== "allow") return finish("Refused by the owner", true);
        approved = true;
      }
    }

    let result: AgentToolResult;
    try {
      result = await tool.run(args, ctx, approved);
    } catch (caught) {
      const message = messageOf(caught);
      return finish(message, true, { ok: false, output: message, summary: message.slice(0, 120) });
    }
    return finish(result.output, !result.ok, result);
  };

  try {
    for (let step = 0; step < MAX_STEPS_PER_TURN; step += 1) {
      // A cancellation that arrived before the step ends the turn at once:
      // no request, no gauge.
      if (controller.signal.aborted) {
        cancelled = true;
        break;
      }
      if (estimateTokens(messages) > limit) {
        await compact(false, "pressure");
        if (controller.signal.aborted) {
          cancelled = true;
          break;
        }
      }
      input.callbacks.onContextUsage?.({ used: estimateTokens(messages), size: contextWindow });

      let reply: LlmChatResult | null = null;
      let failure: unknown = null;
      try {
        reply = await askModel();
      } catch (caught) {
        failure = caught;
      }

      if (reply === null && !controller.signal.aborted && !overflowRetried && isContextOverflow(failure)) {
        // One retry after the context was folded away with force.
        overflowRetried = true;
        await compact(true, "overflow");
        if (controller.signal.aborted) {
          cancelled = true;
          break;
        }
        try {
          reply = await askModel();
        } catch (caught) {
          failure = caught;
        }
      }

      if (reply === null) {
        if (controller.signal.aborted) {
          cancelled = true;
        } else {
          error = messageOf(failure).slice(0, 400);
        }
        break;
      }

      if (reply.toolCalls.length === 0) {
        // A step with no tool call is the answer.
        outputText = reply.content;
        const answer: LlmChatMessage = { role: "assistant", content: reply.content };
        store.append(answer);
        messages.push(answer);
        done = true;
        break;
      }

      const asking: LlmChatMessage = {
        role: "assistant",
        content: reply.content,
        toolCalls: reply.toolCalls,
      };
      store.append(asking);
      messages.push(asking);
      for (const call of reply.toolCalls) {
        // A call the turn will not run keeps its place in the transcript.
        const modelMessage = controller.signal.aborted
          ? stopOneCall(call)
          : await runOneCall(call);
        store.append(modelMessage);
        messages.push(modelMessage);
      }
      // The turn was cancelled while the tools ran or the owner was asked.
      if (controller.signal.aborted) {
        cancelled = true;
        break;
      }
    }
    if (!done && !cancelled && error === undefined) {
      error = `The turn stopped after ${MAX_STEPS_PER_TURN} steps without a final answer.`;
    }
  } finally {
    input.signal?.removeEventListener("abort", onAbort);
  }

  const result: TurnResult = {
    ok: done && !cancelled,
    nativeSessionId: sessionId,
    outputText,
    summary: firstLine(outputText).slice(0, 200),
  };
  if (cancelled) result.cancelled = true;
  if (error !== undefined) result.error = error;
  return { result, nativeSessionId: sessionId };
}
