/**
 * The helpers of the context of the thinny agent: how many tokens a model can
 * hold, what a conversation is estimated to weigh, what to do with the answers
 * of tools too long to keep, and how to tell an overflow of context from any
 * other failure of a request. The store of the sessions reads them from here.
 */
import { LlmApiError, type LlmChatMessage } from "../llm-client";

/** The window of the models the table below does not describe better. */
export const DEFAULT_CONTEXT_WINDOW = 128_000;

/** The window of the Claude models. */
const CLAUDE_CONTEXT_WINDOW = 200_000;

/** The window of the Gemini models. */
const GEMINI_CONTEXT_WINDOW = 1_000_000;

/** The window of a model: a small table of the families, then the default. */
export function contextWindowOf(model: string): number {
  if (/claude-/.test(model)) return CLAUDE_CONTEXT_WINDOW;
  if (/gemini-/.test(model)) return GEMINI_CONTEXT_WINDOW;
  return DEFAULT_CONTEXT_WINDOW;
}

/** Roughly four characters of the languages the agent reads make one token. */
const CHARS_PER_TOKEN = 4;

/** The cost in tokens of a message beyond the characters of its text. */
const TOKENS_PER_MESSAGE = 8;

/**
 * An estimate of the tokens a conversation costs: a fourth of the characters of
 * the texts, and eight tokens a message for the envelope the model reads around
 * each of them.
 */
export function estimateTokens(messages: readonly LlmChatMessage[]): number {
  let characters = 0;
  for (const message of messages) {
    characters += message.content.length;
  }
  return Math.ceil(characters / CHARS_PER_TOKEN) + messages.length * TOKENS_PER_MESSAGE;
}

/** The size beyond which the answer of a tool is cut. */
export const TOOL_OUTPUT_PRUNE_CHARS = 8_000;

/**
 * The text of an answer too long to keep whole: the head, one line saying how
 * much was cut, the tail. At most `maxChars` characters all told.
 */
function pruneContent(content: string, maxChars: number): string {
  const head = content.slice(0, maxChars / 2 - 200);
  const tail = content.slice(-maxChars / 2);
  const cut = content.length - head.length - tail.length;
  return `${head}\n... ${cut} characters cut ...\n${tail}`;
}

/**
 * The messages back, with the answers of tools longer than `maxChars` replaced
 * by their head and their tail. The text of any other message is never cut.
 */
export function pruneToolOutputs(
  messages: readonly LlmChatMessage[],
  maxChars: number = TOOL_OUTPUT_PRUNE_CHARS,
): LlmChatMessage[] {
  return messages.map((message) => {
    if (message.role !== "tool" || message.content.length <= maxChars) {
      return message;
    }
    return { ...message, content: pruneContent(message.content, maxChars) };
  });
}

/**
 * The words of an overflow of context, whatever the dialect the provider wears
 * them in. Read whole for the errors that are not `LlmApiError`.
 */
const OVERFLOW_WORDS =
  /context (window|length)|maximum context|too many tokens|context limit|exceeds the model|input length|max_tokens/i;

/** The broad words an overflow of context may be phrased with. */
const OVERFLOW_BROAD = /context|token|length|too long|maximum|exceed/i;

/** A failure is only an overflow when it names the context or a limit of tokens. */
const NAMES_CONTEXT_OR_TOKENS = /context|token/i;

/**
 * True when an error of a request says the context is full. A limit of rate and
 * every other failure are not overflows: the status 429 is never one.
 */
export function isContextOverflow(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error instanceof LlmApiError) {
    if (error.status === 429) return false;
    if (!NAMES_CONTEXT_OR_TOKENS.test(error.message)) return false;
    return OVERFLOW_BROAD.test(error.message);
  }
  return OVERFLOW_WORDS.test(error.message);
}

/** What the model is asked for when it summarizes the earlier part of a session. */
export const COMPACTION_PROMPT =
  "You summarize the earlier part of a session of work for the model that continues it. " +
  "Keep: what was asked, what was done (files, commands, results), what was decided, what is left. " +
  "Names of files and commands exactly. At most 600 words. Answer with the summary alone.";
