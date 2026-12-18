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
      /** The path of a chat request, with `{model}` where the id of the model goes. */
      path: string;
      /** The path of a streamed chat request, when the provider streams on another endpoint. */
      streamPath?: string;
      apiStyle: "openai-chat" | "anthropic-messages" | "google-gemini";
      /** Env var names that may hold the API key for this provider (checked in order). */
      keyEnvVars: readonly string[];
      /** When false, the path never carries the id of the model: a template is not used. */
      pathTakesModel?: boolean;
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
  google: {
    id: "google",
    label: "Google Gemini",
    host: "generativelanguage.googleapis.com",
    path: "/v1beta/models/{model}:generateContent",
    streamPath: "/v1beta/models/{model}:streamGenerateContent?alt=sse",
    apiStyle: "google-gemini",
    keyEnvVars: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
    pathTakesModel: true,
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
 * Resolves the absolute HTTPS endpoint for a provider id from the static table. The returned URL
 * is built exclusively from trusted constants (never from user input) and, where the id of the
 * model takes place in the path, from a model id checked for its characters alone.
 */
export function resolveProviderEndpoint(
  providerId: string,
  options: { model?: string; stream?: boolean } = {},
): string {
  const provider = getLlmProvider(providerId);
  if (!provider) {
    throw new Error("Unknown LLM provider");
  }
  const template = options.stream ? (provider.streamPath ?? provider.path) : provider.path;
  if (!template.includes("{model}")) {
    return `https://${provider.host}${template}`;
  }
  const model = (options.model ?? "").trim();
  if (!model || !/^[A-Za-z0-9._\-:/]+$/.test(model)) {
    throw new Error("Model id missing or invalid for this provider");
  }
  return `https://${provider.host}${template.replace("{model}", encodeURIComponent(model))}`;
}
