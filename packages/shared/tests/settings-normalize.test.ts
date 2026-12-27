import { describe, expect, test } from "bun:test";
import type { ThinnySettings } from "../src";
import { DEFAULT_SETTINGS, normalizeSettings, settingsPatchRefusal } from "../src";

describe("normalizeSettings", () => {
  test("an empty raw answers the defaults, with fresh copies", () => {
    const settings = normalizeSettings({});
    expect(settings).toEqual(DEFAULT_SETTINGS);
    expect(settings).not.toBe(DEFAULT_SETTINGS);
    expect(settings.telegramChats).not.toBe(DEFAULT_SETTINGS.telegramChats);
    expect(settings.agentModels).not.toBe(DEFAULT_SETTINGS.agentModels);
    expect(settings.agentBinaries).not.toBe(DEFAULT_SETTINGS.agentBinaries);
    expect(settings.byokFlash).not.toBe(DEFAULT_SETTINGS.byokFlash);
    expect(settings.thinnyMcpServers).not.toBe(DEFAULT_SETTINGS.thinnyMcpServers);
    expect(settings.openConnectorAdded).not.toBe(DEFAULT_SETTINGS.openConnectorAdded);
  });

  test("no raw at all, or a raw that is not an object, answers the defaults", () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings(42)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings("no")).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings([])).toEqual(DEFAULT_SETTINGS);
  });

  test("an unknown key is dropped", () => {
    const settings = normalizeSettings({ bogusSetting: 1, language: "en" }) as unknown as Record<string, unknown>;
    expect(settings.bogusSetting).toBeUndefined();
    expect(settings.language).toBe("en");
    expect(Object.keys(settings).sort()).toEqual(Object.keys(DEFAULT_SETTINGS).sort());
  });

  test("a wrong type falls back to the default where the settings coerce today", () => {
    const wrong: Record<string, unknown> = {
      avatar: 42,
      computerUseMode: "turbo",
      deciderMode: 9,
      dashboardTheme: 1,
      experienceMode: 2,
      colorScheme: "sunset",
      themeDark: "sepia",
      themeLight: "night",
      hooksEnabled: "off",
      autoRetryFailedTurns: 0,
      projectMemory: "no",
      byokEnabled: "yes",
      quietHoursEnabled: null,
      whatsappRecaps: "x",
      openConnectorMutatingAllowed: 5,
      isolatedBrowserEnabled: [],
      automaticPreparation: "y",
      remoteAccessEnabled: "z",
      assistantName: 42,
      agentApprovals: 3,
      thinnyModel: 7,
      thinnyMcpServers: "no",
      telegramChats: "no",
      openConnectorAdded: 4,
      byokFlash: "oops",
      byokDeep: 8,
      byokCustomProviders: "no",
      quietHoursStart: 7,
      quietHoursEnd: "24:00",
      standingInstruction: 42,
      writingStyle: 7,
      whatsappPhoneNumberId: 42,
      whatsappRecipient: 9,
      n8nBaseUrl: 3,
      openConnectorOrigin: 4,
      isolatedBrowserRunner: 5,
      remoteAccessPort: "abc",
      autoCompactPercent: "abc",
      turnIdleTimeoutMinutes: "abc",
      goalMaxRounds: "x",
      goalMaxCostUsd: "x",
      goalMaxMinutes: "x",
      monthlyBudgetUsd: "abc",
      taskCheckInUsd: "abc",
      subagentContextMode: 6,
      pushNotificationsEnabled: "z",
    };
    const settings = normalizeSettings(wrong);
    expect(settings).toEqual(DEFAULT_SETTINGS);
  });

  test("push notifications answer off unless the owner switched them on", () => {
    // Off by default: no key is made and no subscription is kept while the setting is off.
    expect(normalizeSettings({}).pushNotificationsEnabled).toBe(false);
    expect(normalizeSettings({ pushNotificationsEnabled: true }).pushNotificationsEnabled).toBe(true);
    expect(normalizeSettings({ pushNotificationsEnabled: false }).pushNotificationsEnabled).toBe(false);
    expect(normalizeSettings({ pushNotificationsEnabled: 1 }).pushNotificationsEnabled).toBe(false);
  });

  test("the two specialists switches answer on unless the owner set them to true", () => {
    // A value that is not true switches them off, as the settings have always done; absent takes
    // the default, which is on.
    const settings = normalizeSettings({ specialistAgents: "w", specialistModelChoice: 0 });
    expect(settings.specialistAgents).toBe(false);
    expect(settings.specialistModelChoice).toBe(false);
    const kept = normalizeSettings({ specialistAgents: true, specialistModelChoice: true });
    expect(kept.specialistAgents).toBe(true);
    expect(kept.specialistModelChoice).toBe(true);
    const absent = normalizeSettings({});
    expect(absent.specialistAgents).toBe(DEFAULT_SETTINGS.specialistAgents);
    expect(absent.specialistModelChoice).toBe(DEFAULT_SETTINGS.specialistModelChoice);
  });

  test("the skills of a project are linked into its folder unless the owner switched that off", () => {
    // On by default: a project added holds its skills from the first day.
    expect(DEFAULT_SETTINGS.projectSkillsInFolder).toBe(true);
    expect(normalizeSettings({}).projectSkillsInFolder).toBe(true);
    expect(normalizeSettings({ projectSkillsInFolder: false }).projectSkillsInFolder).toBe(false);
    expect(normalizeSettings({ projectSkillsInFolder: true }).projectSkillsInFolder).toBe(true);
    expect(settingsPatchRefusal({ projectSkillsInFolder: "no" })).toBe("projectSkillsInFolder must be a boolean");
  });

  test("a number out of its bounds is clamped, or falls back as today decides", () => {
    // Clamped at both ends.
    expect(normalizeSettings({ goalMaxRounds: 0 }).goalMaxRounds).toBe(1);
    expect(normalizeSettings({ goalMaxRounds: 51 }).goalMaxRounds).toBe(50);
    expect(normalizeSettings({ goalMaxCostUsd: 2000000 }).goalMaxCostUsd).toBe(1000000);
    // Below the floor, or past the ceiling: the default of today.
    expect(normalizeSettings({ autoCompactPercent: 95 }).autoCompactPercent).toBe(DEFAULT_SETTINGS.autoCompactPercent);
    expect(normalizeSettings({ turnIdleTimeoutMinutes: 2000 }).turnIdleTimeoutMinutes).toBe(
      DEFAULT_SETTINGS.turnIdleTimeoutMinutes,
    );
    expect(normalizeSettings({ remoteAccessPort: 80 }).remoteAccessPort).toBe(DEFAULT_SETTINGS.remoteAccessPort);
    // The exact bounds are kept.
    expect(normalizeSettings({ autoCompactPercent: 1 }).autoCompactPercent).toBe(1);
    expect(normalizeSettings({ autoCompactPercent: 90 }).autoCompactPercent).toBe(90);
    expect(normalizeSettings({ autoCompactPercent: 0 }).autoCompactPercent).toBe(0);
    expect(normalizeSettings({ turnIdleTimeoutMinutes: 0 }).turnIdleTimeoutMinutes).toBe(0);
    expect(normalizeSettings({ remoteAccessPort: 1024 }).remoteAccessPort).toBe(1024);
    expect(normalizeSettings({ remoteAccessPort: 65535 }).remoteAccessPort).toBe(65535);
  });

  test("a setting absent from raw takes its default, and a good value is kept", () => {
    const settings = normalizeSettings({ language: "en", avatar: "cat", goalMaxRounds: 20, hooksEnabled: false });
    expect(settings.language).toBe("en");
    expect(settings.avatar).toBe("cat");
    expect(settings.goalMaxRounds).toBe(20);
    expect(settings.hooksEnabled).toBe(false);
    expect(settings.voiceMode).toBe(DEFAULT_SETTINGS.voiceMode);
    expect(settings.assistantMemory).toBe(DEFAULT_SETTINGS.assistantMemory);
    expect(settings.telegramRecaps).toBe(DEFAULT_SETTINGS.telegramRecaps);
  });

  test("the two files of the certificate are present, trimmed, and empty when absent", () => {
    const named = normalizeSettings({ remoteAccessTlsCert: " /p/cert.pem ", remoteAccessTlsKey: " /p/key.pem " });
    expect(named.remoteAccessTlsCert).toBe("/p/cert.pem");
    expect(named.remoteAccessTlsKey).toBe("/p/key.pem");
    expect(DEFAULT_SETTINGS.remoteAccessTlsCert).toBe("");
    expect(DEFAULT_SETTINGS.remoteAccessTlsKey).toBe("");
    const absent = normalizeSettings({});
    expect(absent.remoteAccessTlsCert).toBe("");
    expect(absent.remoteAccessTlsKey).toBe("");
    // A value that is not a text falls back to empty, as any string setting that coerces.
    const wrong = normalizeSettings({ remoteAccessTlsCert: 42, remoteAccessTlsKey: null });
    expect(wrong.remoteAccessTlsCert).toBe("");
    expect(wrong.remoteAccessTlsKey).toBe("");
    // A path that starts with ~ is kept as typed: it is expanded where it is read for use.
    const home = normalizeSettings({ remoteAccessTlsCert: "~/certs/cert.pem" });
    expect(home.remoteAccessTlsCert).toBe("~/certs/cert.pem");
  });

  test("the settings today keeps raw stay raw, whatever their type", () => {
    // Today the write and the read keep these settings as they came; the characterization table
    // pins that, so the function keeps it too (each is listed in the task report for the owner).
    const raw = { language: 42, ttsEnabled: "yes", assistantMaxRetries: "abc", voiceMode: 7, ttsVoice: 42 };
    const settings = normalizeSettings(raw) as unknown as Record<string, unknown>;
    expect(settings.language).toBe(42);
    expect(settings.ttsEnabled).toBe("yes");
    expect(settings.assistantMaxRetries).toBe("abc");
    expect(settings.voiceMode).toBe(7);
    expect(settings.ttsVoice).toBe(42);
  });

  test("a partial map of agents merges over the defaults", () => {
    const settings = normalizeSettings({ agentModels: { claude: "claude-x" }, agentBinaries: { node: "/usr/bin/node" } });
    expect(settings.agentModels).toEqual({ ...DEFAULT_SETTINGS.agentModels, claude: "claude-x" });
    expect(settings.agentBinaries).toEqual({ ...DEFAULT_SETTINGS.agentBinaries, node: "/usr/bin/node" });
  });

  test("the endpoint kept before the list existed brings its provider back, and follows it", () => {
    const settings = normalizeSettings({ byokCustomBaseUrl: "http://localhost:11434" });
    expect(settings.byokCustomProviders).toEqual([
      { id: "custom", name: "", baseUrl: "http://localhost:11434", models: [] },
    ]);
    expect(settings.byokCustomBaseUrl).toBe("http://localhost:11434");
  });

  test("a call changes nothing: the function is pure, and its input is left as it came", () => {
    const raw = { language: "en", telegramChats: [1, "x", 2], agentModels: { claude: "c" } };
    const snapshot = JSON.stringify(raw);
    const first = normalizeSettings(raw);
    const second = normalizeSettings(raw);
    expect(first).toEqual(second);
    expect(JSON.stringify(raw)).toBe(snapshot);
    expect(first.telegramChats).toEqual([1, 2]);
    expect(raw.telegramChats).toEqual([1, "x", 2]);
  });
});

describe("settingsPatchRefusal", () => {
  test("a valid patch of any kind of value is accepted", () => {
    expect(settingsPatchRefusal({ language: "en", hooksEnabled: false })).toBeNull();
    expect(settingsPatchRefusal({ monthlyBudgetUsd: null })).toBeNull();
    expect(settingsPatchRefusal({ monthlyBudgetUsd: 12.5 })).toBeNull();
    expect(settingsPatchRefusal({ computerUseMode: "turbo", deciderMode: "magic" })).toBeNull();
    expect(settingsPatchRefusal({})).toBeNull();
    expect(settingsPatchRefusal({ agentModels: { claude: 42 } })).toBeNull();
  });

  test("an unknown key is refused, with its name", () => {
    expect(settingsPatchRefusal({ notASetting: 1 })).toBe("Unknown setting: notASetting");
    expect(settingsPatchRefusal({ language: "en", notASetting: 1, hooksEnabled: "off" })).toBe(
      "Unknown setting: notASetting",
    );
  });

  test("a value of the wrong kind is refused, with the name of the setting", () => {
    expect(settingsPatchRefusal({ hooksEnabled: "off" })).toBe("hooksEnabled must be a boolean");
    expect(settingsPatchRefusal({ language: 42 })).toBe("language must be a text");
    expect(settingsPatchRefusal({ remoteAccessPort: "high" })).toBe("remoteAccessPort must be a number");
    expect(settingsPatchRefusal({ telegramChats: "no" })).toBe("telegramChats must be a list");
    expect(settingsPatchRefusal({ agentModels: "no" })).toBe("agentModels must be an object");
    expect(settingsPatchRefusal({ avatar: null })).toBe("avatar must be a text");
    expect(settingsPatchRefusal(null)).toBe("The patch of settings must be an object");
    expect(settingsPatchRefusal([1])).toBe("The patch of settings must be an object");
  });

  test("the two enums the route has always refused are refused by value", () => {
    expect(settingsPatchRefusal({ subagentContextMode: "invalid" })).toBe("subagentContextMode must be all or delegated");
    expect(settingsPatchRefusal({ voiceMode: "shout" })).toBe("voiceMode must be local, qwen or cloud");
    expect(settingsPatchRefusal({ subagentContextMode: "delegated" })).toBeNull();
    expect(settingsPatchRefusal({ voiceMode: "qwen" })).toBeNull();
  });

  test("the mode of authorization of the agents is refused outside its two words", () => {
    expect(settingsPatchRefusal({ agentApprovals: "never" })).toBe("agentApprovals must be full or ask");
    expect(settingsPatchRefusal({ agentApprovals: "ask" })).toBeNull();
    expect(settingsPatchRefusal({ agentApprovals: "full" })).toBeNull();
    // The name the setting wore before the mode covered every agent is no setting any more.
    expect(settingsPatchRefusal({ thinnyApprovals: "never" })).toBe("Unknown setting: thinnyApprovals");
  });

  test("the agents are allowed everything unless the owner asks to be asked", () => {
    expect(DEFAULT_SETTINGS.agentApprovals).toBe("full");
    expect(normalizeSettings({}).agentApprovals).toBe("full");
    expect(normalizeSettings({ agentApprovals: "ask" }).agentApprovals).toBe("ask");
    // Anything else, and a value of the wrong kind, allows everything.
    expect(normalizeSettings({ agentApprovals: "yolo" }).agentApprovals).toBe("full");
    expect(normalizeSettings({ agentApprovals: 3 }).agentApprovals).toBe("full");
  });

  test("a row written under the name of the built-in agent alone keeps its word", () => {
    // `never` was the word of the old setting: it allows everything.
    expect(normalizeSettings({ thinnyApprovals: "never" }).agentApprovals).toBe("full");
    expect(normalizeSettings({ thinnyApprovals: "ask" }).agentApprovals).toBe("ask");
    // The new name wins when a row carries both.
    expect(normalizeSettings({ agentApprovals: "ask", thinnyApprovals: "never" }).agentApprovals).toBe("ask");
    expect(normalizeSettings({ agentApprovals: "full", thinnyApprovals: "ask" }).agentApprovals).toBe("full");
    // The old name is not a setting any more: it is read once and dropped.
    const settings = normalizeSettings({ thinnyApprovals: "ask" }) as unknown as Record<string, unknown>;
    expect(settings.thinnyApprovals).toBeUndefined();
  });

  test("the first refused setting is the one named, in the order of the settings", () => {
    expect(settingsPatchRefusal({ ttsEnabled: "yes", hooksEnabled: "off" })).toBe("ttsEnabled must be a boolean");
  });

  test("the keys of the kind table are the keys of the settings", () => {
    // The table is checked against the type at compile time; this test keeps the refusal aware of
    // every key: a patch carrying any default key must never answer Unknown setting.
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      const patch = { [key]: Array.isArray(DEFAULT_SETTINGS[key as keyof ThinnySettings]) ? [] : 0 };
      const refusal = settingsPatchRefusal(patch as Record<string, unknown>);
      expect(refusal, key).not.toBe(`Unknown setting: ${key}`);
    }
  });
});
