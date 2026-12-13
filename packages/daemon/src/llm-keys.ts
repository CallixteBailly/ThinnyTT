import { ASSISTANT_KEY_VAR } from "@thinnytt/shared";
import { LLM_PROVIDERS } from "./llm-providers";

/** Where the key of a compatible provider comes from, which says where it goes. */
export type CompatKeyOrigin = "jarvis" | "zai" | "openrouter" | "assistant" | "openai";

/**
 * Where the first key present comes from, in the order the requests read them: the variables
 * JARVIS_LLM_API_KEY, ZAI_API_KEY and OPENROUTER_API_KEY, the key saved in the app, then the
 * OpenAI variable. Null when there is none. A blank variable counts for nothing.
 */
export function compatKeyOrigin(env: Record<string, string | undefined>): CompatKeyOrigin | null {
  if (env.JARVIS_LLM_API_KEY?.trim()) return "jarvis";
  if (env.ZAI_API_KEY?.trim()) return "zai";
  if (env.OPENROUTER_API_KEY?.trim()) return "openrouter";
  if (env[ASSISTANT_KEY_VAR]?.trim()) return "assistant";
  if (env.OPENAI_API_KEY?.trim()) return "openai";
  return null;
}

/**
 * The provider of a compatible key when no URL names one: Z.ai for the key saved in the app or
 * given as a Z.ai variable (the coding plan, which is what a coding agent comes with), the
 * provider a variable is named after, and OpenAI for a key of no known provider, as before.
 */
export function defaultProviderForCompatKey(origin: CompatKeyOrigin | null): keyof typeof LLM_PROVIDERS {
  switch (origin) {
    case "zai":
    case "assistant":
      return "zai-coding-plan";
    case "openrouter":
      return "openrouter";
    default:
      return "openai";
  }
}
