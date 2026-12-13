/**
 * Static allowlist of public LLM API providers.
 *
 * The outbound request host is NEVER derived from user input: the user only picks a
 * provider `id`, and the exact origin + endpoint path come from this table.
 */
export const LLM_PROVIDERS: Readonly<
  Record<
    string,
    Readonly<{
      id: string;
      label: string;
      host: string;
      path: string;
      apiStyle: "openai-chat" | "anthropic-messages";
      /** Env var names that may hold the API key for this provider (checked in order). */
      keyEnvVars: readonly string[];
    }>
  >
> = {
  anthropic: {
    id: "anthropic",
    label: "Anthropic",
    host: "api.anthropic.com",
    path: "/v1/messages",
    apiStyle: "anthropic-messages",
    keyEnvVars: ["ANTHROPIC_API_KEY"],
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    host: "api.openai.com",
    path: "/v1/chat/completions",
    apiStyle: "openai-chat",
    keyEnvVars: ["OPENAI_API_KEY"],
  },
  zai: {
    id: "zai",
    label: "Z.ai",
    host: "api.z.ai",
    path: "/api/paas/v4/chat/completions",
    apiStyle: "openai-chat",
    keyEnvVars: ["ZAI_API_KEY", "JARVIS_LLM_API_KEY"],
  },
  "zai-coding-plan": {
    id: "zai-coding-plan",
    label: "Z.ai Coding Plan",
    host: "api.z.ai",
    path: "/api/coding/paas/v4/chat/completions",
    apiStyle: "openai-chat",
    keyEnvVars: ["ZAI_API_KEY", "JARVIS_LLM_API_KEY"],
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    host: "openrouter.ai",
    path: "/api/v1/chat/completions",
    apiStyle: "openai-chat",
    keyEnvVars: ["OPENROUTER_API_KEY", "JARVIS_LLM_API_KEY"],
  },
  mistral: {
    id: "mistral",
    label: "Mistral",
    host: "api.mistral.ai",
    path: "/v1/chat/completions",
    apiStyle: "openai-chat",
    keyEnvVars: ["MISTRAL_API_KEY", "JARVIS_LLM_API_KEY"],
  },
  groq: {
    id: "groq",
    label: "Groq",
    host: "api.groq.com",
    path: "/openai/v1/chat/completions",
    apiStyle: "openai-chat",
    keyEnvVars: ["GROQ_API_KEY", "JARVIS_LLM_API_KEY"],
  },
  deepseek: {
    id: "deepseek",
    label: "DeepSeek",
    host: "api.deepseek.com",
    path: "/chat/completions",
    apiStyle: "openai-chat",
    keyEnvVars: ["DEEPSEEK_API_KEY", "JARVIS_LLM_API_KEY"],
  },
  together: {
    id: "together",
    label: "Together AI",
    host: "api.together.xyz",
    path: "/v1/chat/completions",
    apiStyle: "openai-chat",
    keyEnvVars: ["TOGETHER_API_KEY", "JARVIS_LLM_API_KEY"],
  },
  xai: {
    id: "xai",
    label: "xAI",
    host: "api.x.ai",
    path: "/v1/chat/completions",
    apiStyle: "openai-chat",
    keyEnvVars: ["XAI_API_KEY", "JARVIS_LLM_API_KEY"],
  },
};

export type LlmProviderDefinition = (typeof LLM_PROVIDERS)[string];

export function getLlmProvider(id: string | null | undefined): LlmProviderDefinition | null {
  if (!id) return null;
  return LLM_PROVIDERS[id.trim().toLowerCase()] ?? null;
}

/** Lists provider ids that currently have an API key available in the environment. */
export function listProvidersWithEnvKey(): string[] {
  return Object.values(LLM_PROVIDERS)
    .filter((p) => p.keyEnvVars.some((name) => Boolean(process.env[name]?.trim())))
    .map((p) => p.id);
}

/**
 * Resolves the absolute HTTPS endpoint for a provider id from the static table.
 * The returned URL is built exclusively from trusted constants (never from user input).
 */
export function resolveProviderEndpoint(providerId: string): string {
  const provider = getLlmProvider(providerId);
  if (!provider) {
    throw new Error("Unknown LLM provider");
  }
  return `https://${provider.host}${provider.path}`;
}
