import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_SETTINGS,
  LOCAL_COMMAND_GROUPS,
  type ThinnySettings,
} from "@thinnytt/shared";
import { VoicePaneBody } from "../src/components/settings/VoicePane";
import { SettingsProvider, type SettingsBag } from "../src/components/settings/primitives";
import { LangProvider, type UiLang } from "../src/i18n";

// The spoken shortcuts on the page Voix: the switch beside the one of the wake word, and the
// list of the phrases in the language of the console, closed until the reader asks for it.
// Rendered once, without a browser, as settings-pages.test.tsx renders its pages.

/** The title of each group of phrases, in the language of the console. */
const GROUP_TITLES: Record<string, Record<UiLang, string>> = {
  scroll: { fr: "Défilement", en: "Scrolling" },
  tabs: { fr: "Onglets", en: "Tabs" },
  navigation: { fr: "Navigation", en: "Navigation" },
  zoom: { fr: "Zoom", en: "Zoom" },
  apps: { fr: "Applications", en: "Apps" },
  text: { fr: "Texte", en: "Text" },
  keys: { fr: "Touches", en: "Keys" },
  pointer: { fr: "Pointeur", en: "Pointer" },
  mac: { fr: "Mac", en: "Mac" },
};

/** The tab Voix alone, with a settings bag that answers nothing. */
function renderVoice(options: { lang?: UiLang; settings?: Partial<ThinnySettings> } = {}): string {
  const bag: SettingsBag = {
    settings: { ...DEFAULT_SETTINGS, ...options.settings },
    agents: [],
    change: async () => true,
    status: { catalog: null, assistantKeySaved: false, computerUse: null, byok: null },
    setAssistantKeySaved: () => undefined,
    setComputerUse: () => undefined,
    setByok: () => undefined,
  };
  const element: ReactElement = createElement(VoicePaneBody, {
    status: null,
    reload: async () => {
      throw new Error("the static page never reloads the engine");
    },
  });
  return renderToStaticMarkup(
    createElement(LangProvider, { lang: options.lang ?? "fr" }, createElement(SettingsProvider, { value: bag }, element)),
  ).replaceAll("&#x27;", "'").replaceAll("&quot;", "\"");
}

describe("the spoken shortcuts on the page Voix", () => {
  test("are on by default, checked, with every phrase in French and in English on its line", () => {
    const html = renderVoice();
    expect(html).toMatch(/id="set-voice-local-commands"[^>]*checked=""/);
    // Both languages are matched whatever the setting (D5): every line carries the two.
    for (const group of LOCAL_COMMAND_GROUPS) {
      expect(html).toContain(GROUP_TITLES[group.id]!.fr);
      for (const phrase of group.phrases) expect(html).toContain(`${phrase.fr} / ${phrase.en}`);
    }
    // The list waits closed: the hint alone shows as its summary, and the phrases open on demand.
    expect(html).toContain("<details");
    expect(html).not.toMatch(/<details[^>]*open/);
    expect(html).toContain("Phrases reconnues sans passer par l'assistant.");
    // The spoken stop is a way in (D12): the page says what "stop" and "encore" do.
    expect(html).toContain("« Stop » arrête une séquence d'actions en cours ; « encore » répète le dernier défilement.");
  });

  test("keep both languages on their lines when the console is in English, the titles in the language of the console", () => {
    const html = renderVoice({ lang: "en" });
    for (const group of LOCAL_COMMAND_GROUPS) {
      const title = GROUP_TITLES[group.id]!;
      expect(html).toContain(title.en);
      // A title spelled the same in both languages ("Navigation") is its own neighbour.
      if (title.fr !== title.en) expect(html).not.toContain(title.fr);
      for (const phrase of group.phrases) expect(html).toContain(`${phrase.fr} / ${phrase.en}`);
    }
    expect(html).toContain('"Stop" stops a batch of actions in progress; "encore" repeats the last scroll.');
  });

  test("draw no list and no hint when the shortcuts are off", () => {
    const html = renderVoice({ settings: { voiceLocalCommands: false } });
    expect(html).toContain('id="set-voice-local-commands"');
    expect(html).not.toMatch(/id="set-voice-local-commands"[^>]*checked=""/);
    expect(html).not.toContain("<details");
    expect(html).not.toContain("Onglet suivant");
    expect(html).not.toContain("Défilement");
    expect(html).not.toContain("arrête une séquence d'actions");
  });
});
