import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  AGENT_MODEL_PRESETS,
  PROVIDER_MODEL_PRESETS,
  type AgentType,
  type JarvisProvider,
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

function readClaudeLocalModels(): string[] {
  const models: string[] = [];
  try {
    const path = join(homedir(), ".claude", "settings.json");
    if (!existsSync(path)) return models;
    const data = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    if (typeof data.model === "string") models.push(data.model);
    const envObj = data.env as Record<string, unknown> | undefined;
    if (envObj && typeof envObj === "object") {
      for (const k of [
        "ANTHROPIC_MODEL",
        "ANTHROPIC_DEFAULT_SONNET_MODEL",
        "ANTHROPIC_DEFAULT_OPUS_MODEL",
        "ANTHROPIC_DEFAULT_HAIKU_MODEL",
      ]) {
        const val = envObj[k];
        if (typeof val === "string" && val.trim()) {
          models.push(val);
        }
      }
    }
  } catch {
    // Ignore unreadable local config
  }
  return models;
}

function readZCodeLocalModels(): string[] {
  const models: string[] = [];
  try {
    const path = join(homedir(), ".zcode", "v2", "config.json");
    if (!existsSync(path)) return models;
    const data = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    // Read only model identifiers, never tokens or API keys
    if (typeof data.defaultModel === "string") models.push(data.defaultModel);
    if (typeof data.model === "string") models.push(data.model);
    const providers = data.providers as Record<string, unknown> | undefined;
    if (providers && typeof providers === "object") {
      for (const entry of Object.values(providers)) {
        if (!entry || typeof entry !== "object") continue;
        const obj = entry as Record<string, unknown>;
        if (Array.isArray(obj.models)) {
          for (const m of obj.models) {
            if (typeof m === "string") models.push(m);
            else if (m && typeof m === "object" && typeof (m as Record<string, unknown>).id === "string") {
              models.push(String((m as Record<string, unknown>).id));
            }
          }
        }
      }
    }
  } catch {
    // Ignore unreadable local config
  }
  return models;
}

function readHermesLocalModels(): string[] {
  const models: string[] = [];
  try {
    const path = join(homedir(), ".hermes", "config.yaml");
    if (!existsSync(path)) return models;
    const lines = readFileSync(path, "utf8").split(/\r?\n/);
    let inTopLevelModel = false;
    for (const line of lines) {
      if (/^model\s*:\s*$/.test(line)) {
        inTopLevelModel = true;
        continue;
      }
      const inlineMatch = line.match(/^model\s*:\s*["']?([A-Za-z0-9._:/-]+)["']?\s*$/);
      if (inlineMatch && inlineMatch[1] && !inlineMatch[1].endsWith(":")) {
        models.push(inlineMatch[1]);
        inTopLevelModel = false;
        continue;
      }
      if (inTopLevelModel) {
        if (/^\S/.test(line) && line.trim().length > 0 && !line.trim().startsWith("#")) {
          inTopLevelModel = false;
          continue;
        }
        const defMatch = line.match(/^\s+default\s*:\s*["']?([A-Za-z0-9._:/-]+)["']?\s*$/);
        if (defMatch && defMatch[1] && !defMatch[1].endsWith(":")) {
          models.push(defMatch[1]);
        }
      }
    }
  } catch {
    // Ignore unreadable local config
  }
  return models;
}

export function buildModelsCatalog(assistantKeySaved: boolean, builtinModels: readonly string[] = []): ModelsCatalogPayload {
  const claudeLocal = readClaudeLocalModels();
  const zcodeLocal = readZCodeLocalModels();
  const hermesLocal = readHermesLocalModels();

  const agents: Record<AgentType, string[]> = {
    // The models of the built-in agent come from the route the daemon computed, not from presets.
    thinny: dedupeStrings([...builtinModels]),
    claude: dedupeStrings([...claudeLocal, ...AGENT_MODEL_PRESETS.claude]),
    zcode: dedupeStrings([...zcodeLocal, ...AGENT_MODEL_PRESETS.zcode]),
    hermes: dedupeStrings([...hermesLocal, ...AGENT_MODEL_PRESETS.hermes]),
    acp: [...AGENT_MODEL_PRESETS.acp],
    codex: [...AGENT_MODEL_PRESETS.codex],
  };

  const providers: Record<JarvisProvider, string[]> = {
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
        process.env.JARVIS_LLM_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim(),
      ),
    },
    assistantKeySaved,
  };
}
