import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_SETTINGS, type ThinnySettings } from "@thinnytt/shared";
import { IntegrationsSection } from "../src/components/IntegrationsSection";
import { SettingsPanel } from "../src/components/SettingsPanel";
import { LangProvider, type UiLang } from "../src/i18n";
import { INT_DICT, itr } from "../src/integrationsStrings";

// Rendered once, without a browser: the daemon is never asked, so what shows is what shows first.
// No emoji, no pictograph, no arrow: the words carry the meaning alone.
const NO_PICTOGRAPH = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;

function renderSection(lang: UiLang): string {
  const settings: ThinnySettings = { ...DEFAULT_SETTINGS };
  const section: ReactElement = createElement(IntegrationsSection, {
    settings,
    onUpdateSettings: async () => undefined,
  });
  // The static renderer escapes a straight apostrophe as &#x27;: it is put back to compare words.
  return renderToStaticMarkup(createElement(LangProvider, { lang }, section)).replaceAll("&#x27;", "'");
}

function renderPanel(lang: UiLang, withSection: boolean): string {
  const settings: ThinnySettings = { ...DEFAULT_SETTINGS };
  const panel: ReactElement = createElement(SettingsPanel, {
    settings,
    agents: [],
    onClose: () => undefined,
    onSave: async () => undefined,
    ...(withSection ? { onUpdateSettings: async () => undefined } : {}),
  });
  return renderToStaticMarkup(createElement(LangProvider, { lang }, panel));
}

describe("the outside services in the settings", () => {
  test("shows each service with a field for its key, and says that nothing is lent yet", () => {
    const html = renderSection("fr");
    expect(html).toContain("Services externes");
    for (const id of ["linear", "notion", "n8n", "composio", "whatsapp", "browser", "nudges", "vault"]) {
      expect(html).toContain(`id="set-${id}-title"`);
    }
    expect(html).toContain("Navigateur isolé");
    expect(html).toContain("Préparation automatique");
    expect(html).toContain("Coffre-fort");
    expect(html).toContain("Aucun outil prêté à l'assistant pour l'instant.");
    // Five keys and the password of a vault entry: never shown in clear.
    expect(html.match(/type="password"/g)).toHaveLength(6);
    expect(html).not.toMatch(/type="text"[^>]*value="[^"]+"/);
    // The browser stays off until the owner switches it on, and it is said to come in addition.
    expect(html).toContain("Donner un navigateur isolé à l'assistant");
    expect(html).toContain("en plus de Computer Use");
    expect(html).toContain("Un Chromium de ce Mac");
    expect(html).toContain("Un conteneur Docker");
  });

  test("has the same in English", () => {
    const html = renderSection("en");
    expect(html).toContain("Outside services");
    expect(html).toContain("Isolated browser");
    expect(html).toContain("Automatic preparation");
    expect(html).toContain("Vault");
    expect(html).toContain("No tool lent to the assistant yet.");
    expect(html.match(/type="password"/g)).toHaveLength(6);
  });

  test("keeps the words plain: no pictograph, no em dash, no gradient or blur", () => {
    for (const lang of ["fr", "en"] as const) {
      const html = renderSection(lang);
      expect(html).not.toMatch(NO_PICTOGRAPH);
      expect(html).not.toContain("\u2014");
      expect(html).not.toContain("backdrop-filter");
      expect(html).not.toContain("linear-gradient");
      // The buttons are there to be seen, not to appear on hover.
      expect(html.match(/<button[^>]*class="btn btn-sm"/g)!.length).toBeGreaterThan(5);
    }
  });

  test("shows the section in the panel only when the panel can save at once", () => {
    expect(renderPanel("fr", true)).toContain('id="set-vault-title"');
    expect(renderPanel("fr", false)).not.toContain('id="set-vault-title"');
    expect(renderPanel("fr", false)).not.toContain("Services externes");
  });
});

describe("the words of the outside services", () => {
  test("say the same things in both languages, with nothing forbidden in them", () => {
    const french = Object.keys(INT_DICT.fr).sort();
    const english = Object.keys(INT_DICT.en).sort();
    expect(english).toEqual(french);
    for (const [key, text] of Object.entries(INT_DICT.fr)) {
      expect(typeof (INT_DICT.en as Record<string, string>)[key], key).toBe("string");
      expect(text).not.toMatch(NO_PICTOGRAPH);
      expect(text).not.toContain("\u2014");
      expect((INT_DICT.en as Record<string, string>)[key]).not.toContain("\u2014");
    }
  });

  test("fill their placeholders and fall back on French", () => {
    expect(itr("fr", "connectService", { service: "Gmail" })).toBe("Connecter Gmail");
    expect(itr("en", "browserAvailable", { path: "/usr/bin/chromium" })).toBe("Available (/usr/bin/chromium)");
    expect(itr("en", "nudgesRunAnnounced", { count: 3 })).toBe("3 messages reported");
    expect(itr("fr", "nudgesLast", { when: "10:00" })).toBe("Dernier passage : 10:00");
    expect(itr("fr", "toolsLent", { tools: "linear_list_issues, composio_gmail_list" })).toBe(
      "Outils prêtés à l'assistant : linear_list_issues, composio_gmail_list",
    );
    expect(itr("en", "vaultTitle")).toBe("Vault");
  });

  test("speak to the owner as the rest of the settings do, with a straight apostrophe", () => {
    // Telegram and Outlook, above in the same panel, say "tu": the new sections say it too.
    const formal = /\b(vous|votre|vos|collez|laissez|revenez|cliquez|allumez)\b/i;
    for (const [key, text] of Object.entries(INT_DICT.fr)) {
      expect(text, key).not.toContain("\u2019");
      expect(text, key).not.toMatch(formal);
    }
  });
});
