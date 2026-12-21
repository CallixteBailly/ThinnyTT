/**
 * Bring Your Own Key: one key per provider, kept in the Keychain of the machine, and the two lanes
 * of the routing that read them. A lane takes the provider and the model the settings wrote, and
 * falls back on another provider configured when a key is missing or an API fails. The keys go to
 * the requests of the daemon and nowhere else: never in a log, never in an answer, never in the
 * database.
 *
 * The page offers the providers of the static table, and those the owner adds by hand: endpoints
 * that speak the dialect of OpenAI (Ollama, LM Studio, a gateway), each with its name and its
 * models in the settings, and its key in the Keychain under its id.
 */
import {
  isByokCustomProviderId,
  normalizeByokCustomBaseUrl,
  normalizeByokCustomProviders,
  type ByokCustomProvider,
  type ByokProviderStatus,
  type ByokProvidersPayload,
  type RouteSlot,
  type RouteSlotBinding,
  type ThinnySettings,
} from "@thinnytt/shared";
import { getLlmProvider } from "./llm-providers";
import type { SecretStore } from "./secrets";
import { isValidSecretValue } from "./secrets";

/** The providers the page offers by itself, in the order the page shows them. `custom` is the first one the owner may add by hand. */
export const BYOK_PROVIDER_IDS: readonly string[] = [
  "openai",
  "anthropic",
  "google",
  "mistral",
  "groq",
  "openrouter",
  "xai",
  "deepseek",
  "custom",
];

/** The labels of the page, in the language of no one: the names the providers are known by. */
const BYOK_LABELS: Readonly<Record<string, string>> = {
  custom: "Custom endpoint",
};

/** The model of each lane when none was written down: a light one and one that reasons. */
const BYOK_DEFAULT_MODELS: Readonly<Record<string, { flash: string; deep: string }>> = {
  openai: { flash: "gpt-4o-mini", deep: "gpt-5.4" },
  anthropic: { flash: "claude-haiku-4-5", deep: "claude-sonnet-4-6" },
  google: { flash: "gemini-2.5-flash", deep: "gemini-2.5-pro" },
  mistral: { flash: "mistral-small-latest", deep: "mistral-large-latest" },
  groq: { flash: "llama-3.3-70b-versatile", deep: "moonshotai/kimi-k2-instruct" },
  openrouter: { flash: "openai/gpt-4o-mini", deep: "anthropic/claude-sonnet-4.6" },
  xai: { flash: "grok-4-fast", deep: "grok-4" },
  deepseek: { flash: "deepseek-chat", deep: "deepseek-reasoner" },
};

/** The models the settings offer for a provider, its defaults first. */
const BYOK_MODEL_PRESETS: Readonly<Record<string, readonly string[]>> = {
  openai: ["gpt-4o-mini", "gpt-4o", "gpt-5.4", "o3-mini"],
  anthropic: ["claude-haiku-4-5", "claude-sonnet-4-6", "claude-opus-4-6"],
  google: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"],
  mistral: ["mistral-small-latest", "mistral-large-latest", "codestral-latest"],
  groq: ["llama-3.3-70b-versatile", "moonshotai/kimi-k2-instruct", "qwen/qwen3-32b"],
  openrouter: ["openai/gpt-4o-mini", "anthropic/claude-sonnet-4.6", "google/gemini-2.5-pro"],
  xai: ["grok-4-fast", "grok-4", "grok-3"],
  deepseek: ["deepseek-chat", "deepseek-reasoner"],
};

/**
 * The providers the owner added by hand, as the settings keep them. The endpoint the settings kept
 * before the list existed is still read, so a row written then keeps its provider.
 */
export function customProvidersOf(
  settings: Pick<ThinnySettings, "byokCustomProviders" | "byokCustomBaseUrl">,
): ByokCustomProvider[] {
  return normalizeByokCustomProviders(settings.byokCustomProviders, settings.byokCustomBaseUrl);
}

/** True when the id is one of the providers the page offers, or of one the owner added by hand. */
export function isByokProviderId(id: string): boolean {
  const canonical = id.trim().toLowerCase();
  return BYOK_PROVIDER_IDS.includes(canonical) || isByokCustomProviderId(canonical);
}

/** The provider the owner added that carries an id, or null when the settings know none such. */
export function byokCustomProvider(
  customProviders: readonly ByokCustomProvider[],
  providerId: string,
): ByokCustomProvider | null {
  const id = providerId.trim().toLowerCase();
  return customProviders.find((provider) => provider.id === id) ?? null;
}

/** Every provider a lane may name: those the page offers, then those the owner added, in the order the page shows them. */
export function byokAllProviderIds(customProviders: readonly ByokCustomProvider[]): string[] {
  const ids = BYOK_PROVIDER_IDS.filter((id) => id !== "custom" || byokCustomProvider(customProviders, id) !== null);
  for (const provider of customProviders) {
    if (!ids.includes(provider.id)) ids.push(provider.id);
  }
  return ids;
}

/** The id a provider added by hand takes next: `custom` while it is free, then the first number free. */
export function nextCustomProviderId(customProviders: readonly ByokCustomProvider[]): string {
  const taken = new Set(customProviders.map((provider) => provider.id));
  if (!taken.has("custom")) return "custom";
  for (let number = 2; number < 1000; number++) {
    const id = `custom-${number}`;
    if (!taken.has(id)) return id;
  }
  throw new Error("no id left for a custom provider");
}

/** The variables of the environment that may hold the key of a provider, in order. One is written for the first custom provider alone. */
export function byokKeyEnvVars(providerId: string): readonly string[] {
  const id = providerId.trim().toLowerCase();
  if (id === "custom") return ["THINNY_CUSTOM_LLM_API_KEY"];
  return getLlmProvider(id)?.keyEnvVars ?? [];
}

/** How the daemon speaks to a provider of the BYOK page. */
export function byokApiStyle(providerId: string): ByokProviderStatus["apiStyle"] {
  return getLlmProvider(providerId.trim().toLowerCase())?.apiStyle ?? "openai-chat";
}

/** The name of a provider on the page: the one the owner wrote, else the name the providers are known by. */
export function byokLabel(providerId: string, customProviders: readonly ByokCustomProvider[] = []): string {
  const id = providerId.trim().toLowerCase();
  const own = byokCustomProvider(customProviders, id);
  if (own) return own.name || BYOK_LABELS.custom || id;
  return BYOK_LABELS[id] ?? getLlmProvider(id)?.label ?? id;
}

/**
 * The model of a lane for a provider, the one the settings wrote or the default of the provider.
 * A provider added by hand knows no default of its own: its first model serves both lanes.
 */
export function byokSlotModel(
  providerId: string,
  slot: RouteSlot,
  model: string,
  customProviders: readonly ByokCustomProvider[] = [],
): string {
  const written = model.trim();
  if (written) return written;
  const own = byokCustomProvider(customProviders, providerId);
  if (own) return own.models[0] ?? "";
  return BYOK_DEFAULT_MODELS[providerId.trim().toLowerCase()]?.[slot] ?? "";
}

// The keys

/** The keys of the BYOK providers, one place each, read and written by the daemon alone. */
export interface ByokKeyStore {
  get(providerId: string): Promise<string | null>;
  set(providerId: string, value: string): Promise<void>;
  delete(providerId: string): Promise<void>;
  /** Says whether a key is saved, without reading it. */
  saved(providerId: string): Promise<boolean>;
}

/** The keys of a test or an isolated daemon: they live with the process and go with it. */
export class MemoryByokKeyStore implements ByokKeyStore {
  private readonly keys = new Map<string, string>();

  public async get(providerId: string): Promise<string | null> {
    return this.keys.get(canonicalProviderId(providerId)) ?? null;
  }

  public async set(providerId: string, value: string): Promise<void> {
    this.keys.set(canonicalProviderId(providerId), value);
  }

  public async delete(providerId: string): Promise<void> {
    this.keys.delete(canonicalProviderId(providerId));
  }

  public async saved(providerId: string): Promise<boolean> {
    return this.keys.has(canonicalProviderId(providerId));
  }
}

function canonicalProviderId(id: string): string {
  const canonical = id.trim().toLowerCase();
  // The id names an item of the Keychain: a provider the page does not know never gets one.
  if (!isByokProviderId(canonical)) throw new Error("unknown BYOK provider");
  return canonical;
}

/** One Keychain item per provider, under the service of the assistant, with the keys it read kept a moment. */
export class KeychainByokKeyStore implements ByokKeyStore {
  /**
   * The keys read lately, kept a moment: a turn reads the keys of every provider before it asks
   * one of them, and the Keychain costs one process per read. A key written here is picked up at
   * once, and one written by another hand after the wait is picked up too.
   */
  private readonly cache = new Map<string, { value: string | null; readAt: number }>();
  private static readonly CACHE_MS = 10_000;

  constructor(
    private readonly open: (account: string) => SecretStore,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private storeOf(providerId: string): SecretStore {
    return this.open(`byok-${canonicalProviderId(providerId)}`);
  }

  public async get(providerId: string): Promise<string | null> {
    const id = canonicalProviderId(providerId);
    const kept = this.cache.get(id);
    if (kept && this.now() - kept.readAt < KeychainByokKeyStore.CACHE_MS) {
      return kept.value;
    }
    const value = await this.storeOf(id).get();
    this.cache.set(id, { value, readAt: this.now() });
    return value;
  }

  public async set(providerId: string, value: string): Promise<void> {
    if (!isValidSecretValue(value)) throw new Error("invalid key");
    const id = canonicalProviderId(providerId);
    await this.storeOf(id).set(value);
    // What this process wrote, it knows: no read of the Keychain is needed to see it again.
    this.cache.set(id, { value, readAt: this.now() });
  }

  public async delete(providerId: string): Promise<void> {
    const id = canonicalProviderId(providerId);
    await this.storeOf(id).delete();
    this.cache.set(id, { value: null, readAt: this.now() });
  }

  public async saved(providerId: string): Promise<boolean> {
    return (await this.get(providerId)) !== null;
  }
}

/**
 * The keys in the Keychain of the machine, unless `THINNY_SECRETS_STORE=memory` asks for keys that
 * live with the process: an isolated daemon or a test must never read the keys of the machine.
 */
export function createByokKeyStore(createSecretStore: (account: string) => SecretStore): ByokKeyStore {
  if (process.env.THINNY_SECRETS_STORE === "memory" || process.platform !== "darwin") {
    return new MemoryByokKeyStore();
  }
  return new KeychainByokKeyStore(createSecretStore);
}

export interface ByokKey {
  key: string;
  /** Where the key came from: the environment of the daemon first, then the Keychain. */
  source: "env" | "keychain";
}

/**
 * The key of a provider, from its variable of the environment first, then from the Keychain. A
 * blank variable counts for nothing. Null when there is none.
 */
export async function resolveByokKey(
  store: ByokKeyStore,
  env: Record<string, string | undefined>,
  providerId: string,
): Promise<ByokKey | null> {
  for (const name of byokKeyEnvVars(providerId)) {
    const value = env[name]?.trim();
    if (value) return { key: value, source: "env" };
  }
  const saved = await store.get(providerId);
  return saved ? { key: saved, source: "keychain" } : null;
}

// The lanes

/** One provider a lane may go to: the one the settings chose, then the others that have a key. */
export interface ByokRouteCandidate {
  providerId: string;
  model: string;
  key: string;
  keySource: ByokKey["source"];
  /** True for the provider the settings chose, false for one that catches a failure. */
  primary: boolean;
  /** The endpoint of a provider the owner added, for those alone. */
  baseUrl?: string;
}

export interface ByokPlan {
  flash: ByokRouteCandidate[];
  deep: ByokRouteCandidate[];
}

/**
 * The providers a lane may go to, the chosen one first and the others in the order of the page. A
 * provider of a fallback keeps the model of its own lane: the id of a model means nothing to
 * another provider. A provider without a key is left out, and so is a provider the owner added
 * that a key remembers while the settings do not know it any more.
 */
export function byokLaneCandidates(
  slot: RouteSlot,
  binding: RouteSlotBinding,
  keys: Readonly<Record<string, ByokKey>>,
  /** The providers the owner added by hand, each with its endpoint. */
  customProviders: readonly ByokCustomProvider[],
  /** The provider the chat settings picked, for a binding left on "auto". */
  chatProviderId: string | null,
): ByokRouteCandidate[] {
  const chosen = binding.providerId.trim().toLowerCase();
  const primaryId = chosen === "auto" ? (chatProviderId ?? "") : chosen;
  const candidates: ByokRouteCandidate[] = [];

  const push = (providerId: string, key: ByokKey, model: string, primary: boolean): void => {
    const baseUrl = byokCustomProvider(customProviders, providerId)?.baseUrl;
    candidates.push({
      providerId,
      model,
      key: key.key,
      keySource: key.source,
      primary,
      ...(baseUrl ? { baseUrl } : {}),
    });
  };

  const keyOf = keys[primaryId];
  if (keyOf) push(primaryId, keyOf, byokSlotModel(primaryId, slot, binding.model, customProviders), true);

  for (const providerId of byokAllProviderIds(customProviders)) {
    if (providerId === primaryId) continue;
    const key = keys[providerId];
    if (!key) continue;
    push(providerId, key, byokSlotModel(providerId, slot, "", customProviders), false);
  }
  return candidates;
}

/**
 * The two lanes of a turn, read once: the keys of the providers, then the candidates of each lane.
 * Null when BYOK is off, and when not one provider answers: the turn then goes the old way.
 */
export async function buildByokPlan(
  settings: ThinnySettings,
  store: ByokKeyStore,
  env: Record<string, string | undefined> = process.env,
  chatProviderId: string | null = null,
): Promise<ByokPlan | null> {
  if (settings.byokEnabled !== true) return null;
  const customProviders = customProvidersOf(settings);
  const keys: Record<string, ByokKey> = {};
  for (const providerId of byokAllProviderIds(customProviders)) {
    const key = await resolveByokKey(store, env, providerId);
    if (key) keys[providerId] = key;
  }
  const plan: ByokPlan = {
    flash: byokLaneCandidates("flash", settings.byokFlash, keys, customProviders, chatProviderId),
    deep: byokLaneCandidates("deep", settings.byokDeep, keys, customProviders, chatProviderId),
  };
  if (plan.flash.length === 0 && plan.deep.length === 0) return null;
  return plan;
}

/** The state of the BYOK page: one line per provider, and never a key in it. */
export async function buildByokProvidersPayload(
  settings: ThinnySettings,
  store: ByokKeyStore,
  env: Record<string, string | undefined> = process.env,
): Promise<ByokProvidersPayload> {
  const providers: ByokProviderStatus[] = [];
  let anyKeyConfigured = false;
  const customProviders = customProvidersOf(settings);
  for (const providerId of byokAllProviderIds(customProviders)) {
    const key = await resolveByokKey(store, env, providerId);
    if (key) anyKeyConfigured = true;
    const own = byokCustomProvider(customProviders, providerId);
    // A provider the owner added knows its models alone: the first of them serves both lanes by default.
    const defaults = own
      ? { flash: own.models[0] ?? "", deep: own.models[0] ?? "" }
      : (BYOK_DEFAULT_MODELS[providerId] ?? { flash: "", deep: "" });
    providers.push({
      id: providerId,
      label: byokLabel(providerId, customProviders),
      apiStyle: byokApiStyle(providerId),
      keyEnvVars: [...byokKeyEnvVars(providerId)],
      envKey: key?.source === "env",
      keySaved: key !== null,
      models: own ? [...own.models] : [...(BYOK_MODEL_PRESETS[providerId] ?? [])],
      defaultModels: { ...defaults },
      ...(own ? { custom: true, name: own.name, baseUrl: own.baseUrl } : {}),
    });
  }
  return {
    providers,
    customBaseUrl: byokCustomProvider(customProviders, "custom")?.baseUrl ?? "",
    anyKeyConfigured,
  };
}
