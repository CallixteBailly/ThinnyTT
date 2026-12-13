import { describe, expect, test } from "bun:test";
import { DEFAULT_SETTINGS } from "@thinnytt/shared";
import { dict, type TKey } from "../src/i18n";
import { webSpeaksJarvisReplies } from "../src/voice-speak";

const translate = (lang: "fr" | "en", key: TKey, vars?: Record<string, string | number>) => {
  let text: string = dict[lang][key];
  for (const [name, value] of Object.entries(vars ?? {})) text = text.replace(`{${name}}`, String(value));
  return text;
};

describe("who speaks a Jarvis reply", () => {
  const on = { ttsEnabled: true, autoSpeakReplies: true };

  test("inside the native shell the page stays silent: the shell speaks the event itself", () => {
    expect(webSpeaksJarvisReplies(on, true)).toBe(false);
  });

  test("in a plain browser the page speaks, when the settings ask for it", () => {
    expect(webSpeaksJarvisReplies(on, false)).toBe(true);
    expect(webSpeaksJarvisReplies({ ttsEnabled: false, autoSpeakReplies: true }, false)).toBe(false);
    expect(webSpeaksJarvisReplies({ ttsEnabled: true, autoSpeakReplies: false }, false)).toBe(false);
  });
});

describe("assistant name in the interface", () => {
  test("the defaults keep Jarvis and the wake word on", () => {
    expect(DEFAULT_SETTINGS.assistantName).toBe("Jarvis");
    expect(DEFAULT_SETTINGS.wakeWordEnabled).toBe(true);
    expect(DEFAULT_SETTINGS.alwaysOnMicrophone).toBe(false);
  });

  test("texts take the name they are given", () => {
    expect(translate("fr", "jarvisCommandCenter", { name: "Alfred" })).toBe("Centre de commandement Alfred");
    expect(translate("en", "jarvisIsReady", { name: "Alfred" })).toBe("Your assistant Alfred is ready");
    expect(translate("fr", "jarvisPlaceholder", { name: "Alfred" })).toBe(
      "Donnez un ordre à Alfred en français ou en anglais…"
    );
    expect(translate("fr", "jarvisRequestFailed", { name: "Alfred" })).toBe("Échec de la requête à Alfred.");
    expect(translate("en", "jarvisConversation", { name: "Alfred" })).toBe("Alfred conversation");
    expect(translate("fr", "wakeWordEnabled", { name: DEFAULT_SETTINGS.assistantName })).toBe(
      "Réveiller par « hello Jarvis »"
    );
    expect(translate("en", "wakeWordEnabled", { name: "Alfred" })).toBe("Wake with “hello Alfred”");
    expect(translate("fr", "mood_standby")).toBe("En veille");
    expect(translate("en", "mood_standby")).toBe("Standing by");
  });

  test("no text still hardcodes the name, both languages hold the new keys, and none uses a long dash", () => {
    const newKeys: TKey[] = [
      "assistantName",
      "assistantNameHint",
      "wakeWordEnabled",
      "wakeWordHint",
      "mood_standby",
      "jarvisCommandCenter",
      "jarvisIsReady",
      "jarvisPlaceholder",
      "askJarvis",
      "jarvisRequestFailed",
      "jarvisConversation",
    ];
    for (const lang of ["fr", "en"] as const) {
      for (const value of Object.values(dict[lang])) {
        expect(value.includes("Jarvis"), `${lang}: ${value}`).toBe(false);
      }
      for (const key of newKeys) {
        expect(dict[lang][key], `${lang} ${key}`).toBeDefined();
        expect(dict[lang][key]).not.toMatch(/[\u2013\u2014]/);
      }
    }
    expect(dict.fr.jarvisProviderLabel).toBe("Fournisseur de l'assistant");
    expect(dict.en.jarvisModelLabel).toBe("Assistant model");
  });
});
