import type { AgentModelRoute } from "./types";

/**
 * The model the built-in agent starts with on a provider: the one that reasons. The chat of the
 * assistant takes a light model, made for the voice: the agent does not follow it there.
 *
 * A provider left out (`together`, a custom one) has no model the daemon knows: the agent then
 * takes the model of the route, which is the one the chat uses on that provider.
 */
export const STRONG_MODELS: Readonly<Record<string, string>> = {
  anthropic: "claude-sonnet-4-6",
  openai: "gpt-5.4",
  google: "gemini-2.5-pro",
  deepseek: "deepseek-reasoner",
  mistral: "mistral-large-latest",
  groq: "moonshotai/kimi-k2-instruct",
  openrouter: "anthropic/claude-sonnet-4.6",
  xai: "grok-4",
  zai: "glm-5.4",
  "zai-coding-plan": "glm-5.4",
};

/** The model of a turn: what the session asks for, else the setting, else the strong model of the provider. */
export function builtinModel(route: AgentModelRoute, thinnyModel: string, sessionModel = ""): string {
  const asked = sessionModel.trim();
  if (asked) return asked;
  const chosen = thinnyModel.trim();
  if (chosen) return chosen;
  return STRONG_MODELS[route.providerId] ?? route.model;
}
