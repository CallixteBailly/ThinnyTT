import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  SETTINGS_GROUPS,
  SETTINGS_TABS,
  SettingsNav,
  type SettingsTab,
  tabForKey,
} from "../src/components/SettingsPanel";
import { searchSettings } from "../src/components/settings/settingsNav";
import { LangProvider, type UiLang } from "../src/i18n";

// The column of the settings: its groups, its pages, its search. Rendered without a browser:
// what shows is what shows first.

const PAGES: readonly SettingsTab[] = SETTINGS_TABS;

/** The column alone, with a request typed or not. */
function column(query = "", lang: UiLang = "fr", open: SettingsTab = "general"): string {
  return renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang },
      createElement(SettingsNav, {
        open,
        query,
        attention: () => null,
        onOpen: () => undefined,
        onQuery: () => undefined,
      }),
    ),
  );
}

function buttons(html: string): string[] {
  return Array.from(html.matchAll(/<button id="settings-tab-([a-z]+)"/g), (found) => found[1]!);
}

describe("the column of the settings", () => {
  test("holds nineteen pages in four groups, in the order the reader comes to them", () => {
    expect(SETTINGS_GROUPS.map((group) => [group.id, [...group.pages]])).toEqual([
      ["preferences", ["general", "readiness", "appearance", "voice", "notifications"]],
      ["agents", ["providers", "assistant", "agents", "skills", "inventory", "marketplace", "automations", "projects"]],
      ["connections", ["plugins", "mac", "browser", "vault", "devices"]],
      ["more", ["usage"]],
    ]);
    expect([...SETTINGS_TABS]).toEqual([
      "general",
      "readiness",
      "appearance",
      "voice",
      "notifications",
      "providers",
      "assistant",
      "agents",
      "skills",
      "inventory",
      "marketplace",
      "automations",
      "projects",
      "plugins",
      "mac",
      "browser",
      "vault",
      "devices",
      "usage",
    ]);
  });

  test("names its pages and its groups with the words of T3 Code and Paseo, in both languages", () => {
    const french = column();
    expect(french.match(/<span>[^<]+<\/span>/g)).toEqual([
      "<span>Général</span>",
      "<span>Préparation</span>",
      "<span>Apparence</span>",
      "<span>Voix</span>",
      "<span>Notifications</span>",
      "<span>Fournisseurs</span>",
      "<span>Assistant</span>",
      "<span>Agents</span>",
      "<span>Compétences</span>",
      "<span>Inventaire</span>",
      "<span>Marketplace</span>",
      "<span>Automatisations</span>",
      "<span>Projets</span>",
      "<span>Plugins</span>",
      "<span>Contrôle du Mac</span>",
      "<span>Navigateur</span>",
      "<span>Coffre-fort</span>",
      "<span>Appareils</span>",
      "<span>Usage</span>",
    ]);
    expect(
      Array.from(french.matchAll(/<p class="settings-nav-heading" id="settings-group-([a-z]+)">([^<]+)<\/p>/g), (found) => [
        found[1],
        found[2],
      ]),
    ).toEqual([
      ["preferences", "Préférences"],
      ["agents", "Agents"],
      ["connections", "Connexions"],
      ["more", "Plus"],
    ]);
    const english = column("", "en");
    expect(english.match(/<span>[^<]+<\/span>/g)).toEqual([
      "<span>General</span>",
      "<span>Readiness</span>",
      "<span>Appearance</span>",
      "<span>Voice</span>",
      "<span>Notifications</span>",
      "<span>Providers</span>",
      "<span>Assistant</span>",
      "<span>Agents</span>",
      "<span>Skills</span>",
      "<span>Inventory</span>",
      "<span>Marketplace</span>",
      "<span>Automations</span>",
      "<span>Projects</span>",
      "<span>Plugins</span>",
      "<span>Mac control</span>",
      "<span>Browser</span>",
      "<span>Secrets</span>",
      "<span>Devices</span>",
      "<span>Usage</span>",
    ]);
    expect(
      Array.from(english.matchAll(/<p class="settings-nav-heading" id="settings-group-([a-z]+)">([^<]+)<\/p>/g), (found) => [
        found[1],
        found[2],
      ]),
    ).toEqual([
      ["preferences", "Preferences"],
      ["agents", "Agents"],
      ["connections", "Connections"],
      ["more", "More"],
    ]);
  });

  test("opens one page, names the others, and keeps a single stop in the column", () => {
    for (const tab of PAGES) {
      const html = column("", "fr", tab);
      expect(html).toContain('<nav class="settings-tabs" aria-label="Pages des réglages">');
      expect(buttons(html)).toEqual([...PAGES]);
      expect(html.match(/aria-current="page"/g)).toHaveLength(1);
      expect(html).toContain(
        `<button id="settings-tab-${tab}" type="button" class="settings-tab is-on" aria-current="page" tabindex="0">`,
      );
      expect(html.match(/tabindex="0"/g)).toHaveLength(1);
      expect(html.match(/tabindex="-1"/g)).toHaveLength(PAGES.length - 1);
      // A page that waits for nothing says nothing: no dot, no tooltip.
      expect(html).not.toContain('class="dot');
      expect(html).not.toContain("title=");
    }
    expect(column("", "en").slice(0, 60)).toContain('<nav class="settings-tabs" aria-label="Settings pages">');
  });

  test("carries a search field at its top, named as T3 Code names it", () => {
    expect(column()).toContain(
      '<input class="field settings-nav-search" type="search" placeholder="Rechercher un réglage" aria-label="Rechercher un réglage" value=""/>',
    );
    expect(column("", "en")).toContain(
      '<input class="field settings-nav-search" type="search" placeholder="Search settings" aria-label="Search settings" value=""/>',
    );
    // The request is shown where it was typed.
    expect(column("telegram")).toContain('aria-label="Rechercher un réglage" value="telegram"/>');
  });

  test("shows only what a request finds, with the words that answered it, and keeps the open page lit", () => {
    const found = column("telegram", "fr", "appearance");
    expect(found).toContain('<nav class="settings-tabs is-searching"');
    expect(found).not.toContain("settings-nav-heading");
    expect(buttons(found)).toEqual(["notifications"]);
    expect(found).toContain(
      '<button id="settings-tab-notifications" type="button" class="settings-tab" tabindex="0"><span>Notifications</span><small class="settings-nav-words">Telegram</small></button>',
    );
    // The page that is open stays the one stop of the column while it is among the results.
    const both = column("agents", "fr", "agents");
    expect(buttons(both)).toContain("agents");
    expect(both).toContain('class="settings-tab is-on" aria-current="page"');
    expect(both.match(/tabindex="0"/g)).toHaveLength(1);
  });

  test("says so in the words of T3 Code when nothing answers a request", () => {
    const none = column("zzzz");
    expect(buttons(none)).toEqual([]);
    expect(none).toContain('<p class="settings-nav-empty">Aucun réglage trouvé</p>');
    expect(column("zzzz", "en")).toContain('<p class="settings-nav-empty">No settings found</p>');
  });
});

describe("the search of the settings", () => {
  const tabs = (query: string, lang: UiLang = "fr"): string[] =>
    (searchSettings(query, lang) ?? []).map((found) => found.tab);

  test("finds a page by its name or by what it holds, in either language", () => {
    expect(tabs("telegram")).toEqual(["notifications"]);
    expect(tabs("budget")).toEqual(["usage"]);
    expect(tabs("coffre")).toEqual(["vault"]);
    expect(tabs("linear")).toEqual(["plugins"]);
    // The wake word is asked on the page of the voice, and the readiness page holds the check
    // of the way to talk: both answer, in the order of the column.
    expect(tabs("wake")).toEqual(["readiness", "voice"]);
    expect(tabs("compactage")).toEqual(["agents"]);
    expect(tabs("plugins")).toEqual(["plugins", "inventory", "marketplace"]);
    expect(tabs("devices")).toEqual(["devices"]);
    expect(tabs("fournisseurs")).toEqual(["providers"]);
  });

  test("says which words answered, as they are written", () => {
    expect(searchSettings("telegram", "fr")).toEqual([{ tab: "notifications", words: ["Telegram"] }]);
    expect(searchSettings("cle api", "fr")).toEqual([
      { tab: "providers", words: ["clé", "clés", "API"] },
      { tab: "plugins", words: ["Clé API"] },
    ]);
    // A word carried by several names or languages is said once; four words at the most.
    expect(searchSettings("agents", "fr")).toEqual([
      { tab: "agents", words: ["Agents"] },
      { tab: "assistant", words: ["agents"] },
      { tab: "inventory", words: ["sous-agents"] },
    ]);
    expect(searchSettings("agent", "fr")?.[0]).toEqual({ tab: "agents", words: ["Agents", "agent par défaut", "default agent"] });
    for (const hit of searchSettings("re", "fr") ?? []) expect(hit.words.length).toBeLessThanOrEqual(4);
  });

  test("asks that every word of the request be found, and keeps the order of the column", () => {
    expect(tabs("budget mois")).toEqual(["usage"]);
    expect(tabs("telegram whatsapp")).toEqual(["notifications"]);
    expect(tabs("telegram budget")).toEqual([]);
    // A page whose name answers comes first, before a page that merely holds the word.
    expect(tabs("agents")).toEqual(["agents", "assistant", "inventory"]);
    expect(tabs("telegram", "en")).toEqual(["notifications"]);
  });

  test("reads by the beginning of a word: a word that merely holds the request does not answer", () => {
    // "rapide" holds "api" and says nothing about keys; "capital" holds "api" too.
    expect(searchSettings("api", "fr")).toEqual([
      { tab: "providers", words: ["API"] },
      { tab: "plugins", words: ["Clé API"] },
    ]);
    expect(tabs("rap")).toEqual(["providers"]);
    // The same beginning finds every word that carries it: Telegram and téléphone.
    expect(tabs("tel")).toEqual(["notifications", "devices"]);
    expect(tabs("cap")).toEqual(["mac"]);
  });

  test("ignores the case and the accents of the request, and answers nothing to a blank one", () => {
    expect(tabs("TÉLÉPHONE")).toEqual(["devices"]);
    expect(tabs("  ")).toEqual([]);
    expect(searchSettings("", "fr")).toBeNull();
    expect(searchSettings("   ", "en")).toBeNull();
  });

  test("reads an English request on the French page, and the other way round", () => {
    expect(tabs("password")).toEqual(["vault"]);
    expect(tabs("password", "en")).toEqual(["vault"]);
    expect(tabs("budget", "en")).toEqual(["usage"]);
  });
});

describe("the keys of the column", () => {
  const shown: readonly SettingsTab[] = ["general", "appearance", "voice"];

  test("walk the pages shown with the arrows, around the ends", () => {
    expect(tabForKey(shown, "appearance", "ArrowDown")).toBe("voice");
    expect(tabForKey(shown, "appearance", "ArrowRight")).toBe("voice");
    expect(tabForKey(shown, "appearance", "ArrowUp")).toBe("general");
    expect(tabForKey(shown, "appearance", "ArrowLeft")).toBe("general");
    expect(tabForKey(shown, "voice", "ArrowDown")).toBe("general");
    expect(tabForKey(shown, "general", "ArrowUp")).toBe("voice");
  });

  test("jump to the first and the last page shown, and leave the other keys alone", () => {
    expect(tabForKey(shown, "voice", "Home")).toBe("general");
    expect(tabForKey(shown, "general", "End")).toBe("voice");
    for (const key of ["Enter", " ", "Tab", "a", "Escape"]) {
      expect(tabForKey(shown, "general", key)).toBeNull();
    }
  });

  test("stay on the only page of a result, and go to it when the open page is not shown", () => {
    expect(tabForKey(["usage"], "usage", "ArrowDown")).toBe("usage");
    expect(tabForKey(["usage"], "general", "ArrowDown")).toBe("usage");
    expect(tabForKey([], "general", "Home")).toBeNull();
  });
});
