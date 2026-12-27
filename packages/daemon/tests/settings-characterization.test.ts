import { afterEach, describe, expect, test } from "bun:test";
import type { ThinnySettings } from "@thinnytt/shared";
import { DEFAULT_SETTINGS } from "@thinnytt/shared";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ThinnyDatabase } from "../src/db";

/**
 * Characterization of the settings read and write as they answer TODAY (task D3).
 *
 * The table below was produced by running the current code (db.updateSettings then
 * db.getSettings, each case on a fresh base in a temporary folder) over a matrix that covers
 * every key of ThinnySettings with: the key absent, a good value, a value of the wrong type,
 * and a value at a limit. The expected values are captured facts, not wishes: the refactor that
 * moves the defaults and the coercions into shared normalizeSettings must make this exact table
 * pass without editing one expected value. Values of the wrong type that today go through raw
 * (language: 42, ttsEnabled: "yes", agentModels values of any kind) are today's behaviour on
 * purpose; they are listed in the task report for the owner to decide.
 */

const ABSENT = Symbol("absent");

type SettingsKey = keyof ThinnySettings & string;

type TestCase = { key: SettingsKey; input: unknown; expect: Record<string, unknown> };

const CASES: Array<TestCase> = [
  { key: "language", input: "en", expect: {"language":"en"} },
  { key: "language", input: 42, expect: {"language":42} },
  { key: "language", input: "klingon", expect: {"language":"klingon"} },
  { key: "language", input: ABSENT, expect: {} },
  { key: "voiceMode", input: "qwen", expect: {"voiceMode":"qwen"} },
  { key: "voiceMode", input: 7, expect: {"voiceMode":7} },
  { key: "voiceMode", input: "cloud", expect: {"voiceMode":"cloud"} },
  { key: "voiceMode", input: ABSENT, expect: {} },
  { key: "ttsVoice", input: "preset:ryan", expect: {"ttsVoice":"preset:ryan"} },
  { key: "ttsVoice", input: 42, expect: {"ttsVoice":42} },
  { key: "ttsVoice", input: "designed:abc-12", expect: {"ttsVoice":"designed:abc-12"} },
  { key: "ttsVoice", input: ABSENT, expect: {} },
  { key: "ttsInstruct", input: "Calme.", expect: {"ttsInstruct":"Calme."} },
  { key: "ttsInstruct", input: 7, expect: {"ttsInstruct":7} },
  { key: "ttsInstruct", input: ("x".repeat(250)), expect: {"ttsInstruct":("x".repeat(250))} },
  { key: "ttsInstruct", input: ABSENT, expect: {} },
  { key: "defaultAgent", input: "claude", expect: {"defaultAgent":"claude"} },
  { key: "defaultAgent", input: true, expect: {"defaultAgent":true} },
  { key: "defaultAgent", input: "zcode", expect: {"defaultAgent":"zcode"} },
  { key: "defaultAgent", input: ABSENT, expect: {} },
  { key: "assistantProvider", input: "openai", expect: {"assistantProvider":"openai"} },
  { key: "assistantProvider", input: [], expect: {"assistantProvider":[]} },
  { key: "assistantProvider", input: "anthropic", expect: {"assistantProvider":"anthropic"} },
  { key: "assistantProvider", input: ABSENT, expect: {} },
  { key: "assistantBaseUrl", input: "https://api.example.com/v1", expect: {"assistantBaseUrl":"https://api.example.com/v1"} },
  { key: "assistantBaseUrl", input: {}, expect: {"assistantBaseUrl":{}} },
  { key: "assistantBaseUrl", input: "", expect: {} },
  { key: "assistantBaseUrl", input: ABSENT, expect: {} },
  { key: "assistantModel", input: "glm-x", expect: {"assistantModel":"glm-x"} },
  { key: "assistantModel", input: false, expect: {"assistantModel":false} },
  { key: "assistantModel", input: "", expect: {"assistantModel":""} },
  { key: "assistantModel", input: ABSENT, expect: {} },
  { key: "acpCommand", input: "/bin/echo", expect: {"acpCommand":"/bin/echo"} },
  { key: "acpCommand", input: 9, expect: {"acpCommand":9} },
  { key: "acpCommand", input: "", expect: {} },
  { key: "acpCommand", input: ABSENT, expect: {} },
  { key: "voiceHotkey", input: "Ctrl+Space", expect: {"voiceHotkey":"Ctrl+Space"} },
  { key: "voiceHotkey", input: true, expect: {"voiceHotkey":true} },
  { key: "voiceHotkey", input: "", expect: {"voiceHotkey":""} },
  { key: "voiceHotkey", input: ABSENT, expect: {} },
  { key: "thinnyModel", input: "custom-model", expect: {"thinnyModel":"custom-model"} },
  { key: "thinnyModel", input: 7, expect: {} },
  { key: "thinnyModel", input: "", expect: {} },
  { key: "thinnyModel", input: ABSENT, expect: {} },
  { key: "quietHoursStart", input: "23:45", expect: {"quietHoursStart":"23:45"} },
  { key: "quietHoursStart", input: 7, expect: {} },
  { key: "quietHoursStart", input: "7:05", expect: {"quietHoursStart":"07:05"} },
  { key: "quietHoursStart", input: ABSENT, expect: {} },
  { key: "quietHoursEnd", input: "06:30", expect: {"quietHoursEnd":"06:30"} },
  { key: "quietHoursEnd", input: 8, expect: {} },
  { key: "quietHoursEnd", input: "24:00", expect: {} },
  { key: "quietHoursEnd", input: ABSENT, expect: {} },
  { key: "whatsappPhoneNumberId", input: "1234567890", expect: {"whatsappPhoneNumberId":"1234567890"} },
  { key: "whatsappPhoneNumberId", input: 42, expect: {} },
  { key: "whatsappPhoneNumberId", input: "abc-12", expect: {"whatsappPhoneNumberId":"12"} },
  { key: "whatsappPhoneNumberId", input: ABSENT, expect: {} },
  { key: "whatsappRecipient", input: "33612345678", expect: {"whatsappRecipient":"33612345678"} },
  { key: "whatsappRecipient", input: 9, expect: {} },
  { key: "whatsappRecipient", input: "3361234567890123456789012", expect: {"whatsappRecipient":"336123456789012"} },
  { key: "whatsappRecipient", input: ABSENT, expect: {} },
  { key: "isolatedBrowserRunner", input: "docker", expect: {"isolatedBrowserRunner":"docker"} },
  { key: "isolatedBrowserRunner", input: 5, expect: {} },
  { key: "isolatedBrowserRunner", input: "podman", expect: {} },
  { key: "isolatedBrowserRunner", input: ABSENT, expect: {} },
  { key: "computerUseMode", input: "guide", expect: {"computerUseMode":"guide"} },
  { key: "computerUseMode", input: 3, expect: {} },
  { key: "computerUseMode", input: "turbo", expect: {} },
  { key: "computerUseMode", input: ABSENT, expect: {} },
  { key: "deciderMode", input: "local", expect: {"deciderMode":"local"} },
  { key: "deciderMode", input: 9, expect: {} },
  { key: "deciderMode", input: "magic", expect: {} },
  { key: "deciderMode", input: ABSENT, expect: {} },
  { key: "subagentContextMode", input: "delegated", expect: {"subagentContextMode":"delegated"} },
  { key: "subagentContextMode", input: 6, expect: {} },
  { key: "subagentContextMode", input: "bogus", expect: {} },
  { key: "subagentContextMode", input: ABSENT, expect: {} },
  { key: "agentApprovals", input: "full", expect: {} },
  { key: "agentApprovals", input: 3, expect: {} },
  { key: "agentApprovals", input: "ask", expect: {"agentApprovals":"ask"} },
  { key: "agentApprovals", input: ABSENT, expect: {} },
  { key: "dashboardTheme", input: "advanced", expect: {"dashboardTheme":"advanced"} },
  { key: "dashboardTheme", input: 1, expect: {} },
  { key: "dashboardTheme", input: "simple", expect: {} },
  { key: "dashboardTheme", input: ABSENT, expect: {} },
  { key: "experienceMode", input: "expert", expect: {"experienceMode":"expert"} },
  { key: "experienceMode", input: 2, expect: {} },
  { key: "experienceMode", input: "simple", expect: {} },
  { key: "experienceMode", input: ABSENT, expect: {} },
  { key: "colorScheme", input: "dark", expect: {"colorScheme":"dark"} },
  { key: "colorScheme", input: 3, expect: {} },
  { key: "colorScheme", input: "sunset", expect: {} },
  { key: "colorScheme", input: ABSENT, expect: {} },
  { key: "ttsEnabled", input: false, expect: {"ttsEnabled":false} },
  { key: "ttsEnabled", input: "yes", expect: {"ttsEnabled":"yes"} },
  { key: "ttsEnabled", input: true, expect: {} },
  { key: "ttsEnabled", input: ABSENT, expect: {} },
  { key: "autoSpeakReplies", input: false, expect: {"autoSpeakReplies":false} },
  { key: "autoSpeakReplies", input: "yes", expect: {"autoSpeakReplies":"yes"} },
  { key: "autoSpeakReplies", input: true, expect: {} },
  { key: "autoSpeakReplies", input: ABSENT, expect: {} },
  { key: "assistantAutonomousEnabled", input: false, expect: {"assistantAutonomousEnabled":false} },
  { key: "assistantAutonomousEnabled", input: "yes", expect: {"assistantAutonomousEnabled":"yes"} },
  { key: "assistantAutonomousEnabled", input: true, expect: {} },
  { key: "assistantAutonomousEnabled", input: ABSENT, expect: {} },
  { key: "computerUseEnabled", input: false, expect: {"computerUseEnabled":false} },
  { key: "computerUseEnabled", input: "yes", expect: {"computerUseEnabled":"yes"} },
  { key: "computerUseEnabled", input: true, expect: {} },
  { key: "computerUseEnabled", input: ABSENT, expect: {} },
  { key: "computerUseRequireApproval", input: true, expect: {"computerUseRequireApproval":true} },
  { key: "computerUseRequireApproval", input: "yes", expect: {"computerUseRequireApproval":"yes"} },
  { key: "computerUseRequireApproval", input: false, expect: {} },
  { key: "computerUseRequireApproval", input: ABSENT, expect: {} },
  { key: "skillAutoSelect", input: false, expect: {"skillAutoSelect":false} },
  { key: "skillAutoSelect", input: "yes", expect: {"skillAutoSelect":"yes"} },
  { key: "skillAutoSelect", input: true, expect: {} },
  { key: "skillAutoSelect", input: ABSENT, expect: {} },
  { key: "skillModelChoice", input: false, expect: {"skillModelChoice":false} },
  { key: "skillModelChoice", input: "yes", expect: {"skillModelChoice":"yes"} },
  { key: "skillModelChoice", input: true, expect: {} },
  { key: "skillModelChoice", input: ABSENT, expect: {} },
  { key: "projectSkillsInFolder", input: false, expect: {"projectSkillsInFolder":false} },
  { key: "projectSkillsInFolder", input: "yes", expect: {"projectSkillsInFolder":"yes"} },
  { key: "projectSkillsInFolder", input: true, expect: {} },
  { key: "projectSkillsInFolder", input: ABSENT, expect: {} },
  { key: "slimeVisible", input: false, expect: {"slimeVisible":false} },
  { key: "slimeVisible", input: "yes", expect: {"slimeVisible":"yes"} },
  { key: "slimeVisible", input: true, expect: {} },
  { key: "slimeVisible", input: ABSENT, expect: {} },
  { key: "alwaysOnMicrophone", input: true, expect: {"alwaysOnMicrophone":true} },
  { key: "alwaysOnMicrophone", input: "yes", expect: {"alwaysOnMicrophone":"yes"} },
  { key: "alwaysOnMicrophone", input: false, expect: {} },
  { key: "alwaysOnMicrophone", input: ABSENT, expect: {} },
  { key: "wakeWordEnabled", input: false, expect: {"wakeWordEnabled":false} },
  { key: "wakeWordEnabled", input: "yes", expect: {"wakeWordEnabled":"yes"} },
  { key: "wakeWordEnabled", input: true, expect: {} },
  { key: "wakeWordEnabled", input: ABSENT, expect: {} },
  { key: "voiceLocalCommands", input: false, expect: {"voiceLocalCommands":false} },
  { key: "voiceLocalCommands", input: "yes", expect: {"voiceLocalCommands":"yes"} },
  { key: "voiceLocalCommands", input: true, expect: {} },
  { key: "voiceLocalCommands", input: ABSENT, expect: {} },
  { key: "assistantMemory", input: false, expect: {"assistantMemory":false} },
  { key: "assistantMemory", input: "yes", expect: {"assistantMemory":"yes"} },
  { key: "assistantMemory", input: true, expect: {} },
  { key: "assistantMemory", input: ABSENT, expect: {} },
  { key: "telegramRecaps", input: true, expect: {"telegramRecaps":true} },
  { key: "telegramRecaps", input: "yes", expect: {"telegramRecaps":"yes"} },
  { key: "telegramRecaps", input: false, expect: {} },
  { key: "telegramRecaps", input: ABSENT, expect: {} },
  { key: "subagentsInLists", input: true, expect: {"subagentsInLists":true} },
  { key: "subagentsInLists", input: "yes", expect: {"subagentsInLists":"yes"} },
  { key: "subagentsInLists", input: false, expect: {} },
  { key: "subagentsInLists", input: ABSENT, expect: {} },
  { key: "byokEnabled", input: true, expect: {"byokEnabled":true} },
  { key: "byokEnabled", input: "off", expect: {} },
  { key: "byokEnabled", input: 0, expect: {} },
  { key: "byokEnabled", input: false, expect: {} },
  { key: "byokEnabled", input: ABSENT, expect: {} },
  { key: "specialistAgents", input: false, expect: {"specialistAgents":false} },
  { key: "specialistAgents", input: "off", expect: {"specialistAgents":false} },
  { key: "specialistAgents", input: 0, expect: {"specialistAgents":false} },
  { key: "specialistAgents", input: true, expect: {} },
  { key: "specialistAgents", input: ABSENT, expect: {} },
  { key: "specialistModelChoice", input: false, expect: {"specialistModelChoice":false} },
  { key: "specialistModelChoice", input: "off", expect: {"specialistModelChoice":false} },
  { key: "specialistModelChoice", input: 0, expect: {"specialistModelChoice":false} },
  { key: "specialistModelChoice", input: true, expect: {} },
  { key: "specialistModelChoice", input: ABSENT, expect: {} },
  { key: "remoteAccessEnabled", input: true, expect: {"remoteAccessEnabled":true} },
  { key: "remoteAccessEnabled", input: "off", expect: {} },
  { key: "remoteAccessEnabled", input: 0, expect: {} },
  { key: "remoteAccessEnabled", input: false, expect: {} },
  { key: "remoteAccessEnabled", input: ABSENT, expect: {} },
  { key: "pushNotificationsEnabled", input: true, expect: {"pushNotificationsEnabled":true} },
  { key: "pushNotificationsEnabled", input: "off", expect: {} },
  { key: "pushNotificationsEnabled", input: 0, expect: {} },
  { key: "pushNotificationsEnabled", input: false, expect: {} },
  { key: "pushNotificationsEnabled", input: ABSENT, expect: {} },
  { key: "projectMemory", input: false, expect: {"projectMemory":false} },
  { key: "projectMemory", input: "off", expect: {} },
  { key: "projectMemory", input: 0, expect: {} },
  { key: "projectMemory", input: true, expect: {} },
  { key: "projectMemory", input: ABSENT, expect: {} },
  { key: "hooksEnabled", input: false, expect: {"hooksEnabled":false} },
  { key: "hooksEnabled", input: "off", expect: {} },
  { key: "hooksEnabled", input: 0, expect: {} },
  { key: "hooksEnabled", input: true, expect: {} },
  { key: "hooksEnabled", input: ABSENT, expect: {} },
  { key: "autoRetryFailedTurns", input: false, expect: {"autoRetryFailedTurns":false} },
  { key: "autoRetryFailedTurns", input: "off", expect: {} },
  { key: "autoRetryFailedTurns", input: 0, expect: {} },
  { key: "autoRetryFailedTurns", input: true, expect: {} },
  { key: "autoRetryFailedTurns", input: ABSENT, expect: {} },
  { key: "routineWakes", input: false, expect: {"routineWakes":false} },
  { key: "routineWakes", input: "off", expect: {} },
  { key: "routineWakes", input: 0, expect: {} },
  { key: "routineWakes", input: true, expect: {} },
  { key: "routineWakes", input: ABSENT, expect: {} },
  { key: "quietHoursEnabled", input: true, expect: {"quietHoursEnabled":true} },
  { key: "quietHoursEnabled", input: "off", expect: {} },
  { key: "quietHoursEnabled", input: 0, expect: {} },
  { key: "quietHoursEnabled", input: false, expect: {} },
  { key: "quietHoursEnabled", input: ABSENT, expect: {} },
  { key: "whatsappRecaps", input: true, expect: {"whatsappRecaps":true} },
  { key: "whatsappRecaps", input: "off", expect: {} },
  { key: "whatsappRecaps", input: 0, expect: {} },
  { key: "whatsappRecaps", input: false, expect: {} },
  { key: "whatsappRecaps", input: ABSENT, expect: {} },
  { key: "openConnectorMutatingAllowed", input: true, expect: {"openConnectorMutatingAllowed":true} },
  { key: "openConnectorMutatingAllowed", input: "off", expect: {} },
  { key: "openConnectorMutatingAllowed", input: 0, expect: {} },
  { key: "openConnectorMutatingAllowed", input: false, expect: {} },
  { key: "openConnectorMutatingAllowed", input: ABSENT, expect: {} },
  { key: "isolatedBrowserEnabled", input: true, expect: {"isolatedBrowserEnabled":true} },
  { key: "isolatedBrowserEnabled", input: "off", expect: {} },
  { key: "isolatedBrowserEnabled", input: 0, expect: {} },
  { key: "isolatedBrowserEnabled", input: false, expect: {} },
  { key: "isolatedBrowserEnabled", input: ABSENT, expect: {} },
  { key: "automaticPreparation", input: true, expect: {"automaticPreparation":true} },
  { key: "automaticPreparation", input: "off", expect: {} },
  { key: "automaticPreparation", input: 0, expect: {} },
  { key: "automaticPreparation", input: false, expect: {} },
  { key: "automaticPreparation", input: ABSENT, expect: {} },
  { key: "assistantMaxRetries", input: 5, expect: {"assistantMaxRetries":5} },
  { key: "assistantMaxRetries", input: "abc", expect: {"assistantMaxRetries":"abc"} },
  { key: "assistantMaxRetries", input: -1, expect: {"assistantMaxRetries":-1} },
  { key: "assistantMaxRetries", input: ABSENT, expect: {} },
  { key: "remoteAccessPort", input: 47400, expect: {"remoteAccessPort":47400} },
  { key: "remoteAccessPort", input: "abc", expect: {} },
  { key: "remoteAccessPort", input: 80, expect: {} },
  { key: "remoteAccessPort", input: 70000, expect: {} },
  { key: "remoteAccessPort", input: "8080", expect: {"remoteAccessPort":8080} },
  { key: "remoteAccessPort", input: ABSENT, expect: {} },
  { key: "remoteAccessTlsCert", input: " /p/cert.pem ", expect: {"remoteAccessTlsCert":"/p/cert.pem"} },
  { key: "remoteAccessTlsCert", input: "~/cert.pem", expect: {"remoteAccessTlsCert":"~/cert.pem"} },
  { key: "remoteAccessTlsCert", input: 42, expect: {} },
  { key: "remoteAccessTlsCert", input: ABSENT, expect: {} },
  { key: "remoteAccessTlsKey", input: " /p/key.pem ", expect: {"remoteAccessTlsKey":"/p/key.pem"} },
  { key: "remoteAccessTlsKey", input: 7, expect: {} },
  { key: "remoteAccessTlsKey", input: ABSENT, expect: {} },
  { key: "autoCompactPercent", input: 30, expect: {"autoCompactPercent":30} },
  { key: "autoCompactPercent", input: "abc", expect: {} },
  { key: "autoCompactPercent", input: 0, expect: {"autoCompactPercent":0} },
  { key: "autoCompactPercent", input: 95, expect: {} },
  { key: "autoCompactPercent", input: 1, expect: {"autoCompactPercent":1} },
  { key: "autoCompactPercent", input: 90, expect: {"autoCompactPercent":90} },
  { key: "autoCompactPercent", input: ABSENT, expect: {} },
  { key: "turnIdleTimeoutMinutes", input: 30, expect: {"turnIdleTimeoutMinutes":30} },
  { key: "turnIdleTimeoutMinutes", input: "abc", expect: {} },
  { key: "turnIdleTimeoutMinutes", input: 0, expect: {"turnIdleTimeoutMinutes":0} },
  { key: "turnIdleTimeoutMinutes", input: 2000, expect: {} },
  { key: "turnIdleTimeoutMinutes", input: 5, expect: {"turnIdleTimeoutMinutes":5} },
  { key: "turnIdleTimeoutMinutes", input: ABSENT, expect: {} },
  { key: "goalMaxRounds", input: 20, expect: {"goalMaxRounds":20} },
  { key: "goalMaxRounds", input: "x", expect: {} },
  { key: "goalMaxRounds", input: 0, expect: {"goalMaxRounds":1} },
  { key: "goalMaxRounds", input: 51, expect: {"goalMaxRounds":50} },
  { key: "goalMaxRounds", input: ABSENT, expect: {} },
  { key: "goalMaxCostUsd", input: 7.5, expect: {"goalMaxCostUsd":7.5} },
  { key: "goalMaxCostUsd", input: "x", expect: {} },
  { key: "goalMaxCostUsd", input: 0, expect: {} },
  { key: "goalMaxCostUsd", input: -1, expect: {} },
  { key: "goalMaxCostUsd", input: 2000000, expect: {"goalMaxCostUsd":1000000} },
  { key: "goalMaxCostUsd", input: 7.555, expect: {"goalMaxCostUsd":7.56} },
  { key: "goalMaxCostUsd", input: ABSENT, expect: {} },
  { key: "goalMaxMinutes", input: 200, expect: {"goalMaxMinutes":200} },
  { key: "goalMaxMinutes", input: "x", expect: {} },
  { key: "goalMaxMinutes", input: -1, expect: {} },
  { key: "goalMaxMinutes", input: 5000, expect: {"goalMaxMinutes":5000} },
  { key: "goalMaxMinutes", input: 90.5, expect: {"goalMaxMinutes":91} },
  { key: "goalMaxMinutes", input: ABSENT, expect: {} },
  { key: "monthlyBudgetUsd", input: 12.345, expect: {"monthlyBudgetUsd":12.35} },
  { key: "monthlyBudgetUsd", input: 100, expect: {"monthlyBudgetUsd":100} },
  { key: "monthlyBudgetUsd", input: "abc", expect: {} },
  { key: "monthlyBudgetUsd", input: 0, expect: {} },
  { key: "monthlyBudgetUsd", input: -5, expect: {} },
  { key: "monthlyBudgetUsd", input: ABSENT, expect: {} },
  { key: "taskCheckInUsd", input: 3.5, expect: {"taskCheckInUsd":3.5} },
  { key: "taskCheckInUsd", input: "abc", expect: {} },
  { key: "taskCheckInUsd", input: 0, expect: {} },
  { key: "taskCheckInUsd", input: -5, expect: {} },
  { key: "taskCheckInUsd", input: ABSENT, expect: {} },
  { key: "avatar", input: "cat", expect: {"avatar":"cat"} },
  { key: "avatar", input: 42, expect: {} },
  { key: "avatar", input: "dragon", expect: {} },
  { key: "avatar", input: ABSENT, expect: {} },
  { key: "assistantName", input: "  Alfred  ", expect: {"assistantName":"Alfred"} },
  { key: "assistantName", input: 42, expect: {} },
  { key: "assistantName", input: "B@b!", expect: {"assistantName":"B b"} },
  { key: "assistantName", input: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", expect: {"assistantName":"aaaaaaaaaaaaaaaaaaaaaaaa"} },
  { key: "assistantName", input: "", expect: {} },
  { key: "assistantName", input: ABSENT, expect: {} },
  { key: "standingInstruction", input: "Ne parle pas anglais.", expect: {"standingInstruction":"Ne parle pas anglais."} },
  { key: "standingInstruction", input: 42, expect: {} },
  { key: "standingInstruction", input: ("x".repeat(4500)), expect: {"standingInstruction":("x".repeat(4000))} },
  { key: "standingInstruction", input: "", expect: {} },
  { key: "standingInstruction", input: ABSENT, expect: {} },
  { key: "writingStyle", input: "Style direct. Mail bob@example.com et https://secret.example.test a eviter", expect: {"writingStyle":"Style direct. Mail et a eviter"} },
  { key: "writingStyle", input: 7, expect: {} },
  { key: "writingStyle", input: ("b".repeat(700)), expect: {"writingStyle":("b".repeat(600))} },
  { key: "writingStyle", input: ABSENT, expect: {} },
  { key: "themeDark", input: "night", expect: {"themeDark":"night"} },
  { key: "themeDark", input: 4, expect: {} },
  { key: "themeDark", input: "sepia", expect: {} },
  { key: "themeDark", input: "plum", expect: {"themeDark":"plum"} },
  { key: "themeDark", input: ABSENT, expect: {} },
  { key: "themeLight", input: "sepia", expect: {"themeLight":"sepia"} },
  { key: "themeLight", input: 5, expect: {} },
  { key: "themeLight", input: "night", expect: {} },
  { key: "themeLight", input: "mint", expect: {"themeLight":"mint"} },
  { key: "themeLight", input: ABSENT, expect: {} },
  { key: "n8nBaseUrl", input: "https://me.app.n8n.cloud", expect: {"n8nBaseUrl":"https://me.app.n8n.cloud"} },
  { key: "n8nBaseUrl", input: 3, expect: {} },
  { key: "n8nBaseUrl", input: "https://evil.example.com", expect: {} },
  { key: "n8nBaseUrl", input: "https://me.app.n8n.cloud/", expect: {"n8nBaseUrl":"https://me.app.n8n.cloud"} },
  { key: "n8nBaseUrl", input: ABSENT, expect: {} },
  { key: "openConnectorOrigin", input: "https://runtime.example.com", expect: {"openConnectorOrigin":"https://runtime.example.com"} },
  { key: "openConnectorOrigin", input: 4, expect: {} },
  { key: "openConnectorOrigin", input: "http://localhost:3000", expect: {} },
  { key: "openConnectorOrigin", input: ABSENT, expect: {} },
  { key: "byokCustomBaseUrl", input: "https://x.example.com/v1", expect: {"byokCustomBaseUrl":"https://x.example.com/v1","byokCustomProviders":[{"id":"custom","name":"","baseUrl":"https://x.example.com/v1","models":[]}]} },
  { key: "byokCustomBaseUrl", input: 3, expect: {} },
  { key: "byokCustomBaseUrl", input: "https://y.example.com", expect: {"byokCustomBaseUrl":"https://y.example.com","byokCustomProviders":[{"id":"custom","name":"","baseUrl":"https://y.example.com","models":[]}]} },
  { key: "byokCustomBaseUrl", input: ABSENT, expect: {} },
  { key: "byokFlash", input: {"providerId":"anthropic","model":"m1"}, expect: {"byokFlash":{"providerId":"anthropic","model":"m1"}} },
  { key: "byokFlash", input: "oops", expect: {} },
  { key: "byokFlash", input: {"providerId":"  ANTHROPIC ","model":5}, expect: {"byokFlash":{"providerId":"anthropic","model":""}} },
  { key: "byokFlash", input: {"providerId":"","model":"m"}, expect: {"byokFlash":{"providerId":"auto","model":"m"}} },
  { key: "byokFlash", input: {"providerId":"custom","model":("x".repeat(300))}, expect: {"byokFlash":{"providerId":"custom","model":("x".repeat(200))}} },
  { key: "byokFlash", input: ABSENT, expect: {} },
  { key: "byokDeep", input: {"providerId":"openai","model":"deep-model"}, expect: {"byokDeep":{"providerId":"openai","model":"deep-model"}} },
  { key: "byokDeep", input: 8, expect: {} },
  { key: "byokDeep", input: {"model":""}, expect: {} },
  { key: "byokDeep", input: ABSENT, expect: {} },
  { key: "byokCustomProviders", input: [{"id":"custom","name":"Local","baseUrl":"http://localhost:11434","models":["llama"]}], expect: {"byokCustomBaseUrl":"http://localhost:11434","byokCustomProviders":[{"id":"custom","name":"Local","baseUrl":"http://localhost:11434","models":["llama"]}]} },
  { key: "byokCustomProviders", input: "no", expect: {} },
  { key: "byokCustomProviders", input: [{"id":"custom-2","name":"Second","baseUrl":"https://second.example.com","models":["m",5]},{"id":"bogus","name":"Bad","baseUrl":"https://bad.example.com","models":[]}], expect: {"byokCustomProviders":[{"id":"custom-2","name":"Second","baseUrl":"https://second.example.com","models":["m"]}]} },
  { key: "byokCustomProviders", input: [], expect: {} },
  { key: "byokCustomProviders", input: ABSENT, expect: {} },
  { key: "agentModels", input: {"claude":"claude-x"}, expect: {"agentModels":{"claude":"claude-x","zcode":"","hermes":"","acp":"","codex":"","thinny":""}} },
  { key: "agentModels", input: "no", expect: {"agentModels":{"0":"n","1":"o","claude":"","zcode":"","hermes":"","acp":"","codex":"","thinny":""}} },
  { key: "agentModels", input: {"claude":42,"zcode":"glm-z"}, expect: {"agentModels":{"claude":42,"zcode":"glm-z","hermes":"","acp":"","codex":"","thinny":""}} },
  { key: "agentModels", input: ABSENT, expect: {} },
  { key: "agentBinaries", input: {"claude":"/usr/local/bin/claude"}, expect: {"agentBinaries":{"claude":"/usr/local/bin/claude","zcode":"/Applications/ZCode.app/Contents/Resources/glm/zcode.cjs","hermes":"hermes","node":"node"}} },
  { key: "agentBinaries", input: "no", expect: {"agentBinaries":{"0":"n","1":"o","claude":"claude","zcode":"/Applications/ZCode.app/Contents/Resources/glm/zcode.cjs","hermes":"hermes","node":"node"}} },
  { key: "agentBinaries", input: {"claude":42,"node":"/usr/bin/node"}, expect: {"agentBinaries":{"claude":42,"zcode":"/Applications/ZCode.app/Contents/Resources/glm/zcode.cjs","hermes":"hermes","node":"/usr/bin/node"}} },
  { key: "agentBinaries", input: ABSENT, expect: {} },
  { key: "telegramChats", input: [111,222], expect: {"telegramChats":[111,222]} },
  { key: "telegramChats", input: "no", expect: {} },
  { key: "telegramChats", input: [1,"x",2.5,3], expect: {"telegramChats":[1,3]} },
  { key: "telegramChats", input: [], expect: {} },
  { key: "telegramChats", input: ABSENT, expect: {} },
  { key: "thinnyMcpServers", input: [{"name":"fs","command":"/bin/echo","args":["hi"]}], expect: {"thinnyMcpServers":[{"name":"fs","command":"/bin/echo","args":["hi"]}]} },
  { key: "thinnyMcpServers", input: "no", expect: {} },
  { key: "thinnyMcpServers", input: [{"name":"a","command":"/bin/echo","args":["ok"]},{"name":"a","command":"/bin/echo","args":[]},{"name":"computer-use","command":"/bin/echo","args":[]},{"name":"bad name!","command":"/bin/echo","args":[]},"junk"], expect: {"thinnyMcpServers":[{"name":"a","command":"/bin/echo","args":["ok"]}]} },
  { key: "thinnyMcpServers", input: ABSENT, expect: {} },
  { key: "openConnectorAdded", input: ["slack","gmail"], expect: {"openConnectorAdded":["slack","gmail"]} },
  { key: "openConnectorAdded", input: "no", expect: {} },
  { key: "openConnectorAdded", input: ["slack","slack","SLACK",5,("a".repeat(101))], expect: {"openConnectorAdded":["slack"]} },
  { key: "openConnectorAdded", input: ABSENT, expect: {} },
  { key: "artcraftRoots", input: ["/a","/a","b"], expect: {"artcraftRoots":["/a"]} },
  { key: "artcraftRoots", input: "no", expect: {} },
  { key: "artcraftRoots", input: ABSENT, expect: {} },
  { key: "artcraftCliPaths", input: {"photocraft":"/opt/photocraft-cli","x":"/bin/sh"}, expect: {"artcraftCliPaths":{"photocraft":"/opt/photocraft-cli"}} },
  { key: "artcraftCliPaths", input: "no", expect: {} },
  { key: "artcraftCliPaths", input: ABSENT, expect: {} },
  { key: "artcraftForAgents", input: ["photocraft","nope","photocraft"], expect: {"artcraftForAgents":["photocraft"]} },
  { key: "artcraftForAgents", input: "no", expect: {} },
  { key: "artcraftForAgents", input: ABSENT, expect: {} },
  { key: "artcraftMutatingAllowed", input: true, expect: {"artcraftMutatingAllowed":true} },
  { key: "artcraftMutatingAllowed", input: "yes", expect: {} },
  { key: "artcraftMutatingAllowed", input: ABSENT, expect: {} },
];

/** Runs one case: a fresh base, the patch, the read, and the diff against the defaults. */
function runCase(db: ThinnyDatabase, item: TestCase): ThinnySettings {
  if (item.input !== ABSENT) {
    db.updateSettings({ [item.key]: item.input } as Partial<ThinnySettings>);
  }
  return db.getSettings();
}

function checkCase(db: ThinnyDatabase, item: TestCase): void {
  const settings = runCase(db, item);
  for (const [key, expected] of Object.entries(item.expect)) {
    expect(settings[key as SettingsKey] as unknown).toEqual(expected);
  }
  // Every key the case does not pin must keep the default of today.
  for (const key of Object.keys(DEFAULT_SETTINGS) as SettingsKey[]) {
    if (key in item.expect) continue;
    expect(settings[key], `${key} for ${item.key} (${String(item.input)})`).toEqual(DEFAULT_SETTINGS[key]);
  }
}

describe("the settings read and write as they answer today", () => {
  let dir = "";

  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = "";
  });

  // One test per key keeps each run short on a shared machine. The table is not edited.
  const byKey = new Map<SettingsKey, TestCase[]>();
  for (const item of CASES) {
    const list = byKey.get(item.key) ?? [];
    list.push(item);
    byKey.set(item.key, list);
  }

  test("the table covers every key of ThinnySettings", () => {
    expect(byKey.size).toBe(Object.keys(DEFAULT_SETTINGS).length);
    expect(CASES.length).toBe(371);
  });

  test("a base without a row reads the defaults", () => {
    dir = mkdtempSync(join(tmpdir(), "thinny-settings-char-"));
    const db = new ThinnyDatabase(join(dir, "empty.sqlite"));
    expect(db.getSettings()).toEqual(DEFAULT_SETTINGS);
    db.close();
  });

  for (const [key, list] of byKey) {
    test(`cycle: ${key}`, () => {
      dir = mkdtempSync(join(tmpdir(), "thinny-settings-char-"));
      list.forEach((item, index) => {
        const db = new ThinnyDatabase(join(dir, `case-${key}-${index}.sqlite`));
        checkCase(db, item);
        db.close();
      });
    });
  }

  test("a patch of several keys answers as the single-key cases do", () => {
    dir = mkdtempSync(join(tmpdir(), "thinny-settings-char-"));
    const db = new ThinnyDatabase(join(dir, "multi.sqlite"));
    const updated = db.updateSettings({
      themeLight: "mint",
      themeDark: "slate",
      goalMaxRounds: 30,
      agentModels: { claude: "claude-x" },
      telegramChats: [7, 8],
      byokCustomProviders: [{ id: "custom", name: "Local", baseUrl: "http://localhost:11434", models: [] }],
    } as unknown as Partial<ThinnySettings>);
    const settings = db.getSettings();
    expect(settings).toEqual(updated);
    expect(settings.themeLight).toBe("mint");
    expect(settings.themeDark).toBe("slate");
    expect(settings.goalMaxRounds).toBe(30);
    expect(settings.agentModels).toEqual({ ...DEFAULT_SETTINGS.agentModels, claude: "claude-x" });
    expect(settings.telegramChats).toEqual([7, 8]);
    expect(settings.byokCustomBaseUrl).toBe("http://localhost:11434");
    db.close();
  });

  test("the stored row holds exactly what the read answers for a valid patch", () => {
    dir = mkdtempSync(join(tmpdir(), "thinny-settings-char-"));
    const db = new ThinnyDatabase(join(dir, "stored.sqlite"));
    db.updateSettings({ language: "en", avatar: "cat", goalMaxRounds: 20 });
    const row = (
      db as unknown as { db: { query: (sql: string) => { get: (key: string) => { value_json: string } | null } } }
    )
      .db.query("SELECT value_json FROM settings WHERE key = ?")
      .get("thinny_settings");
    expect(row).not.toBeNull();
    expect(JSON.parse(row!.value_json)).toEqual(db.getSettings());
    db.close();
  });
});
