import type { AgentAdapter } from "./adapters/types";
import {
  AGENT_MODEL_PRESETS,
  PROVIDER_MODEL_PRESETS,
  type AgentType,
  type AssistantProvider,
  type ModelsCatalogPayload,
} from "@thinnytt/shared";

function dedupeStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const v = raw.trim();
    if (!v || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out;
}

/**
 * Builds the catalogue of models the Control Panel offers. The catalogue reads nothing of a tool
 * from the disk: the models each tool keeps in its own settings come from the `localModels` of
 * its adapter, given here through the orchestrator. The presets stay here.
 */
export function buildModelsCatalog(input: {
  assistantKeySaved: boolean;
  builtinModels: readonly string[];
  agents: readonly Pick<AgentAdapter, "agentType" | "localModels">[];
}): ModelsCatalogPayload {
  // The models a tool keeps in its own settings: its adapter answers, empty when it keeps none.
  const localOf = (type: AgentType): string[] =>
    input.agents.find((agent) => agent.agentType === type)?.localModels?.() ?? [];
  const claudeLocal = localOf("claude");
  const zcodeLocal = localOf("zcode");
  const hermesLocal = localOf("hermes");

  const agents: Record<AgentType, string[]> = {
    // The models of the built-in agent come from the route the daemon computed, not from presets.
    thinny: dedupeStrings([...input.builtinModels]),
    claude: dedupeStrings([...claudeLocal, ...AGENT_MODEL_PRESETS.claude]),
    zcode: dedupeStrings([...zcodeLocal, ...AGENT_MODEL_PRESETS.zcode]),
    hermes: dedupeStrings([...hermesLocal, ...AGENT_MODEL_PRESETS.hermes]),
    acp: [...AGENT_MODEL_PRESETS.acp],
    codex: [...AGENT_MODEL_PRESETS.codex],
  };

  const providers: Record<AssistantProvider, string[]> = {
    auto: dedupeStrings([...claudeLocal, ...zcodeLocal, ...PROVIDER_MODEL_PRESETS.auto]),
    anthropic: dedupeStrings([...claudeLocal, ...PROVIDER_MODEL_PRESETS.anthropic]),
    openai: [...PROVIDER_MODEL_PRESETS.openai],
    "openai-compatible": dedupeStrings([...zcodeLocal, ...hermesLocal, ...PROVIDER_MODEL_PRESETS["openai-compatible"]]),
    "local-cli": [...PROVIDER_MODEL_PRESETS["local-cli"]],
    deterministic: [],
  };

  return {
    providers,
    agents,
    configuredEnvKeys: {
      anthropic: Boolean(process.env.ANTHROPIC_API_KEY?.trim()),
      openai: Boolean(process.env.OPENAI_API_KEY?.trim()),
      openaiCompatible: Boolean(
        process.env.THINNY_LLM_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim(),
      ),
    },
    assistantKeySaved: input.assistantKeySaved,
  };
}
