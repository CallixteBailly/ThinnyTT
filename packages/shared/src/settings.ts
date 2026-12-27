import type { ThinnySettings } from "./index";
import {
  DEFAULT_GOAL_MAX_COST_USD,
  DEFAULT_GOAL_MAX_MINUTES,
  DEFAULT_GOAL_MAX_ROUNDS,
  DEFAULT_SETTINGS,
  MAX_GOAL_ROUNDS,
  consoleThemeMode,
  normalizeAssistantName,
  normalizeAutoCompactPercent,
  normalizeAgentApprovals,
  normalizeAvatarId,
  normalizeByokCustomProviders,
  normalizeClockTime,
  normalizeColorScheme,
  normalizeConsoleTheme,
  normalizeCraftCliPathsSetting,
  normalizeCraftForAgentsSetting,
  normalizeCraftRootsSetting,
  normalizeDashboardTheme,
  normalizeDigitsSetting,
  normalizeExperienceMode,
  normalizeN8nBaseUrlSetting,
  normalizeOpenConnectorAddedSetting,
  normalizeOpenConnectorOriginSetting,
  normalizePortSetting,
  normalizeRouteSlotBinding,
  normalizeThinnyMcpServers,
  normalizeTurnIdleTimeoutMinutes,
  sanitizeWritingStyle,
} from "./index";

/**
 * The settings of ThinnyTT are normalized once, here.
 *
 * `normalizeSettings` holds the defaults and the coercions of every setting: the read
 * (`db.getSettings`), the write (`db.updateSettings`) and the route `PATCH /api/settings` all go
 * through it. A setting absent from `raw` takes its default; a value of a wrong type is coerced
 * or falls back, never thrown. The settings another part of the program adds later go through
 * this function alone.
 *
 * Numbers out of their bounds are clamped when today clamps them, and fall back to their default
 * when today does: the exact behaviour is the one the characterization table of
 * `packages/daemon/tests/settings-characterization.test.ts` pins. A few settings are kept raw on
 * purpose (the ones today stores as they came, whatever their type); each is marked below.
 */
export function normalizeSettings(raw: unknown): ThinnySettings {
  const input = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const fallback = DEFAULT_SETTINGS;
  // A value the settings keep as it came: whatever its type, it is stored and read back raw.
  const keep = <T>(value: unknown, fallbackValue: T): T => (value === undefined ? fallbackValue : (value as T));

  const providers = normalizeByokCustomProviders(input.byokCustomProviders, input.byokCustomBaseUrl);
  const agentModels = {
    ...fallback.agentModels,
    ...((input.agentModels ?? {}) as Record<string, unknown>),
  } as unknown as ThinnySettings["agentModels"];
  const agentBinaries = {
    ...fallback.agentBinaries,
    ...((input.agentBinaries ?? {}) as Record<string, unknown>),
  } as unknown as ThinnySettings["agentBinaries"];

  const budget = input.monthlyBudgetUsd;
  const taskCheckIn = input.taskCheckInUsd;

  const settings: ThinnySettings = {
    language: keep(input.language, fallback.language),
    voiceMode: keep(input.voiceMode, fallback.voiceMode),
    ttsEnabled: keep(input.ttsEnabled, fallback.ttsEnabled),
    autoSpeakReplies: keep(input.autoSpeakReplies, fallback.autoSpeakReplies),
    ttsVoice: keep(input.ttsVoice, fallback.ttsVoice),
    ttsInstruct: keep(input.ttsInstruct, fallback.ttsInstruct),
    defaultAgent: keep(input.defaultAgent, fallback.defaultAgent),
    assistantAutonomousEnabled: keep(input.assistantAutonomousEnabled, fallback.assistantAutonomousEnabled),
    assistantMaxRetries: keep(input.assistantMaxRetries, fallback.assistantMaxRetries),
    assistantProvider: keep(input.assistantProvider, fallback.assistantProvider),
    assistantBaseUrl: keep(input.assistantBaseUrl, fallback.assistantBaseUrl),
    assistantModel: keep(input.assistantModel, fallback.assistantModel),
    byokEnabled: input.byokEnabled === true,
    byokFlash: normalizeRouteSlotBinding(input.byokFlash, fallback.byokFlash),
    byokDeep: normalizeRouteSlotBinding(input.byokDeep, fallback.byokDeep),
    byokCustomProviders: providers,
    // The endpoint kept before the list existed follows its first provider.
    byokCustomBaseUrl: providers.find((provider) => provider.id === "custom")?.baseUrl ?? "",
    agentModels,
    acpCommand: keep(input.acpCommand, fallback.acpCommand),
    computerUseEnabled: keep(input.computerUseEnabled, fallback.computerUseEnabled),
    computerUseRequireApproval: keep(input.computerUseRequireApproval, fallback.computerUseRequireApproval),
    computerUseMode: normalizeComputerUseMode(input.computerUseMode),
    deciderMode: normalizeDeciderMode(input.deciderMode),
    skillAutoSelect: keep(input.skillAutoSelect, fallback.skillAutoSelect),
    skillModelChoice: keep(input.skillModelChoice, fallback.skillModelChoice),
    projectSkillsInFolder: keep(input.projectSkillsInFolder, fallback.projectSkillsInFolder),
    // These two answer true unless the owner switched them off: absent takes the default.
    specialistAgents: input.specialistAgents === undefined ? fallback.specialistAgents : input.specialistAgents === true,
    specialistModelChoice:
      input.specialistModelChoice === undefined ? fallback.specialistModelChoice : input.specialistModelChoice === true,
    remoteAccessEnabled: input.remoteAccessEnabled === true,
    remoteAccessPort: normalizePortSetting(input.remoteAccessPort, fallback.remoteAccessPort),
    remoteAccessTlsCert: normalizeFilePathSetting(input.remoteAccessTlsCert),
    remoteAccessTlsKey: normalizeFilePathSetting(input.remoteAccessTlsKey),
    // Push is off until the owner turns it on: no key made, no subscription kept, nothing sent.
    pushNotificationsEnabled: input.pushNotificationsEnabled === true,
    voiceHotkey: keep(input.voiceHotkey, fallback.voiceHotkey),
    slimeVisible: keep(input.slimeVisible, fallback.slimeVisible),
    avatar: normalizeAvatarId(input.avatar),
    alwaysOnMicrophone: keep(input.alwaysOnMicrophone, fallback.alwaysOnMicrophone),
    wakeWordEnabled: keep(input.wakeWordEnabled, fallback.wakeWordEnabled),
    voiceLocalCommands: keep(input.voiceLocalCommands, fallback.voiceLocalCommands),
    assistantName: normalizeAssistantName(input.assistantName),
    assistantMemory: keep(input.assistantMemory, fallback.assistantMemory),
    // On unless the owner switched it off.
    projectMemory: input.projectMemory !== false,
    autoCompactPercent: normalizeAutoCompactPercent(input.autoCompactPercent),
    // A row written before the mode covered every agent keeps its word under its old name.
    agentApprovals: normalizeAgentApprovals(input.agentApprovals ?? input.thinnyApprovals),
    thinnyModel: typeof input.thinnyModel === "string" ? input.thinnyModel : "",
    thinnyMcpServers: normalizeThinnyMcpServers(input.thinnyMcpServers),
    turnIdleTimeoutMinutes: normalizeTurnIdleTimeoutMinutes(input.turnIdleTimeoutMinutes),
    hooksEnabled: input.hooksEnabled !== false,
    autoRetryFailedTurns: input.autoRetryFailedTurns !== false,
    routineWakes: input.routineWakes !== false,
    dashboardTheme: normalizeDashboardTheme(input.dashboardTheme),
    experienceMode: normalizeExperienceMode(input.experienceMode),
    colorScheme: normalizeColorScheme(input.colorScheme),
    // A theme of the other appearance falls back to the default one of its scheme.
    themeDark: normalizeConsoleTheme(input.themeDark, fallback.themeDark),
    themeLight: normalizeConsoleTheme(input.themeLight, fallback.themeLight),
    monthlyBudgetUsd:
      typeof budget === "number" && Number.isFinite(budget) && budget > 0 ? Math.round(budget * 100) / 100 : null,
    taskCheckInUsd:
      typeof taskCheckIn === "number" && Number.isFinite(taskCheckIn) && taskCheckIn > 0
        ? Math.round(taskCheckIn * 100) / 100
        : null,
    goalMaxRounds: normalizeGoalMaxRounds(input.goalMaxRounds),
    goalMaxCostUsd: normalizeGoalCap(input.goalMaxCostUsd, 100) ?? DEFAULT_GOAL_MAX_COST_USD,
    goalMaxMinutes: normalizeGoalCap(input.goalMaxMinutes) ?? DEFAULT_GOAL_MAX_MINUTES,
    quietHoursEnabled: input.quietHoursEnabled === true,
    quietHoursStart: normalizeClockTime(input.quietHoursStart, fallback.quietHoursStart),
    quietHoursEnd: normalizeClockTime(input.quietHoursEnd, fallback.quietHoursEnd),
    standingInstruction: typeof input.standingInstruction === "string" ? input.standingInstruction.slice(0, 4000) : "",
    writingStyle: sanitizeWritingStyle(input.writingStyle),
    telegramRecaps: keep(input.telegramRecaps, fallback.telegramRecaps),
    telegramChats: Array.isArray(input.telegramChats)
      ? (input.telegramChats as unknown[]).filter((id): id is number => typeof id === "number" && Number.isInteger(id))
      : [...fallback.telegramChats],
    whatsappRecaps: input.whatsappRecaps === true,
    whatsappPhoneNumberId: normalizeDigitsSetting(input.whatsappPhoneNumberId, 30),
    whatsappRecipient: normalizeDigitsSetting(input.whatsappRecipient, 15),
    n8nBaseUrl: normalizeN8nBaseUrlSetting(input.n8nBaseUrl),
    openConnectorOrigin: normalizeOpenConnectorOriginSetting(input.openConnectorOrigin),
    openConnectorMutatingAllowed: input.openConnectorMutatingAllowed === true,
    openConnectorAdded: normalizeOpenConnectorAddedSetting(input.openConnectorAdded),
    artcraftRoots: normalizeCraftRootsSetting(input.artcraftRoots),
    artcraftCliPaths: normalizeCraftCliPathsSetting(input.artcraftCliPaths),
    artcraftForAgents: normalizeCraftForAgentsSetting(input.artcraftForAgents),
    artcraftMutatingAllowed: input.artcraftMutatingAllowed === true,
    isolatedBrowserEnabled: input.isolatedBrowserEnabled === true,
    isolatedBrowserRunner: input.isolatedBrowserRunner === "docker" ? "docker" : "chrome",
    automaticPreparation: input.automaticPreparation === true,
    subagentsInLists: keep(input.subagentsInLists, fallback.subagentsInLists),
    // A patch (or a row) that names an unknown mode answers the default (D10, D16).
    subagentContextMode: input.subagentContextMode === "delegated" ? "delegated" : "all",
    agentBinaries,
  };
  if (consoleThemeMode(settings.themeDark) !== "dark") settings.themeDark = fallback.themeDark;
  if (consoleThemeMode(settings.themeLight) !== "light") settings.themeLight = fallback.themeLight;
  return settings;
}

/**
 * A path held by a setting: a text, trimmed, empty when it is not one. A path that starts with
 * ~ is kept as typed: it is expanded against the home of the owner where it is read for use,
 * never here (the home of whoever normalizes must not freeze into the stored setting).
 */
function normalizeFilePathSetting(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** The modes of Computer Use (D10); anything else falls back to the default. */
export function normalizeComputerUseMode(value: unknown): ThinnySettings["computerUseMode"] {
  return value === "live" || value === "dry_run" || value === "guide" ? value : DEFAULT_SETTINGS.computerUseMode;
}

/** The decider of a voice order (D16): a model or the words alone; anything else falls back. */
export function normalizeDeciderMode(value: unknown): ThinnySettings["deciderMode"] {
  return value === "local" || value === "model" ? value : DEFAULT_SETTINGS.deciderMode;
}

/** Rounds allowed for an objective: the given count, clamped to what the daemon accepts. */
export function normalizeGoalMaxRounds(value: unknown): number {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isFinite(parsed)) return DEFAULT_GOAL_MAX_ROUNDS;
  return Math.min(MAX_GOAL_ROUNDS, Math.max(1, Math.round(parsed)));
}

/** A cap of a goal in dollars or minutes: a positive number, clamped, or null for no cap. */
export function normalizeGoalCap(value: unknown, precision = 1): number | null {
  const numeric = typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : NaN;
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return Math.max(1, Math.round(Math.min(numeric, 1_000_000) * precision)) / precision;
}

/**
 * The first setting a patch of the settings refuses, or null when every key it carries can be.
 *
 * The route `PATCH /api/settings` answers 400 with this sentence before it writes anything. A
 * patch refuses on an unknown key, on a value of the wrong kind (a text where a boolean is
 * wanted, a number out of its kind), and on the two enums the route has always refused by name
 * (`subagentContextMode`, `voiceMode`); the other value checks of the route (the base URL of the
 * assistant, the three settings of the voice, the two files of the certificate, which go
 * together) keep their own validators. The normalization never refuses: it coerces.
 */
export function settingsPatchRefusal(raw: unknown): string | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return "The patch of settings must be an object";
  }
  const input = raw as Record<string, unknown>;
  for (const key of Object.keys(input)) {
    if (!Object.hasOwn(DEFAULT_SETTINGS, key)) return `Unknown setting: ${key}`;
  }
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (key in input && !kindAllows(key, input[key])) {
      return refusalMessage(key);
    }
  }
  return null;
}

/** The kind a setting keeps, as the route checks a patch before it writes. */
const SETTING_KINDS: Readonly<Record<string, "boolean" | "number" | "string" | "list" | "object">> = {
  language: "string",
  voiceMode: "string",
  ttsEnabled: "boolean",
  autoSpeakReplies: "boolean",
  ttsVoice: "string",
  ttsInstruct: "string",
  defaultAgent: "string",
  assistantAutonomousEnabled: "boolean",
  assistantMaxRetries: "number",
  assistantProvider: "string",
  assistantBaseUrl: "string",
  assistantModel: "string",
  byokEnabled: "boolean",
  byokFlash: "object",
  byokDeep: "object",
  byokCustomBaseUrl: "string",
  byokCustomProviders: "list",
  agentModels: "object",
  acpCommand: "string",
  computerUseEnabled: "boolean",
  computerUseRequireApproval: "boolean",
  computerUseMode: "string",
  deciderMode: "string",
  skillAutoSelect: "boolean",
  skillModelChoice: "boolean",
  projectSkillsInFolder: "boolean",
  specialistAgents: "boolean",
  specialistModelChoice: "boolean",
  remoteAccessEnabled: "boolean",
  remoteAccessPort: "number",
  remoteAccessTlsCert: "string",
  remoteAccessTlsKey: "string",
  pushNotificationsEnabled: "boolean",
  voiceHotkey: "string",
  slimeVisible: "boolean",
  avatar: "string",
  alwaysOnMicrophone: "boolean",
  wakeWordEnabled: "boolean",
  voiceLocalCommands: "boolean",
  assistantName: "string",
  assistantMemory: "boolean",
  projectMemory: "boolean",
  autoCompactPercent: "number",
  agentApprovals: "string",
  thinnyModel: "string",
  thinnyMcpServers: "list",
  turnIdleTimeoutMinutes: "number",
  hooksEnabled: "boolean",
  autoRetryFailedTurns: "boolean",
  routineWakes: "boolean",
  dashboardTheme: "string",
  experienceMode: "string",
  colorScheme: "string",
  themeDark: "string",
  themeLight: "string",
  monthlyBudgetUsd: "number",
  taskCheckInUsd: "number",
  goalMaxRounds: "number",
  goalMaxCostUsd: "number",
  goalMaxMinutes: "number",
  quietHoursEnabled: "boolean",
  quietHoursStart: "string",
  quietHoursEnd: "string",
  standingInstruction: "string",
  writingStyle: "string",
  telegramRecaps: "boolean",
  telegramChats: "list",
  whatsappRecaps: "boolean",
  whatsappPhoneNumberId: "string",
  whatsappRecipient: "string",
  n8nBaseUrl: "string",
  openConnectorOrigin: "string",
  openConnectorMutatingAllowed: "boolean",
  openConnectorAdded: "list",
  artcraftRoots: "list",
  artcraftCliPaths: "object",
  artcraftForAgents: "list",
  artcraftMutatingAllowed: "boolean",
  isolatedBrowserEnabled: "boolean",
  isolatedBrowserRunner: "string",
  automaticPreparation: "boolean",
  subagentsInLists: "boolean",
  subagentContextMode: "string",
  agentBinaries: "object",
};

/** The settings that may hold null as their value: a monthly cap not set is null. */
const NULLABLE_SETTINGS = new Set(["monthlyBudgetUsd", "taskCheckInUsd"]);

/** The enums the route refuses by value: anything outside them answers 400. */
const ENUM_SETTINGS: Readonly<Record<string, readonly string[]>> = {
  voiceMode: ["local", "qwen", "cloud"],
  subagentContextMode: ["all", "delegated"],
  agentApprovals: ["full", "ask"],
};

function kindAllows(key: string, value: unknown): boolean {
  const kind = SETTING_KINDS[key];
  if (!kind) return false;
  if (value === null) return NULLABLE_SETTINGS.has(key);
  const members = ENUM_SETTINGS[key];
  if (members) return members.includes(value as string);
  switch (kind) {
    case "boolean":
      return typeof value === "boolean";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "string":
      return typeof value === "string";
    case "list":
      return Array.isArray(value);
    case "object":
      return typeof value === "object" && !Array.isArray(value);
  }
}

/** The sentence of the refusal: it names the setting the patch cannot carry. */
function refusalMessage(key: string): string {
  const members = ENUM_SETTINGS[key];
  if (members) {
    if (key === "voiceMode") return "voiceMode must be local, qwen or cloud";
    return `${key} must be ${members.join(" or ")}`;
  }
  switch (SETTING_KINDS[key]) {
    case "boolean":
      return `${key} must be a boolean`;
    case "number":
      return `${key} must be a number`;
    case "string":
      return `${key} must be a text`;
    case "list":
      return `${key} must be a list`;
    case "object":
      return `${key} must be an object`;
    default:
      return `Unknown setting: ${key}`;
  }
}
