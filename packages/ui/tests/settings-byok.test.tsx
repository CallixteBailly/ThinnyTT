import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_SETTINGS, type ByokProvidersPayload, type ThinnySettings } from "@thinnytt/shared";
import { ByokPane } from "../src/components/settings/ByokPane";
import { SETTINGS_GROUPS, SETTINGS_TABS, SettingsPanel, tabAttention } from "../src/components/SettingsPanel";
import { SettingsProvider, type SettingsBag } from "../src/components/settings/primitives";
import { LangProvider, type UiLang } from "../src/i18n";

// Rendered once, without a browser: the daemon is never asked, so what shows is what shows first.
// No emoji, no pictograph, no arrow: the words carry the meaning alone.
const NO_PICTOGRAPH = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;

const OPENAI_KEY = "sk-openai-key-for-render-0001";

const payload: ByokProvidersPayload = {
  providers: [
    {
      id: "openai",
      label: "OpenAI",
      apiStyle: "openai-chat",
      keyEnvVars: ["OPENAI_API_KEY"],
      envKey: false,
      keySaved: true,
      models: ["gpt-4o-mini", "gpt-4o"],
      defaultModels: { flash: "gpt-4o-mini", deep: "gpt-5.4" },
    },
    {
      id: "anthropic",
      label: "Anthropic",
      apiStyle: "anthropic-messages",
      keyEnvVars: ["ANTHROPIC_API_KEY"],
      envKey: false,
      keySaved: false,
      models: ["claude-haiku-4-5", "claude-sonnet-4-6"],
      defaultModels: { flash: "claude-haiku-4-5", deep: "claude-sonnet-4-6" },
    },
    {
      id: "google",
      label: "Google Gemini",
      apiStyle: "google-gemini",
      keyEnvVars: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
      envKey: true,
      keySaved: false,
      models: ["gemini-2.5-flash", "gemini-2.5-pro"],
      defaultModels: { flash: "gemini-2.5-flash", deep: "gemini-2.5-pro" },
    },
    ...["mistral", "groq", "openrouter", "xai", "deepseek"].map((id) => ({
      id,
      label: id === "mistral" ? "Mistral" : id === "groq" ? "Groq" : id === "openrouter" ? "OpenRouter" : id === "xai" ? "xAI" : "DeepSeek",
      apiStyle: "openai-chat" as const,
      keyEnvVars: [`${id.toUpperCase()}_API_KEY`],
      envKey: false,
      keySaved: false,
      models: [],
      defaultModels: { flash: `flash-${id}`, deep: `deep-${id}` },
    })),
    {
      id: "custom",
      label: "Custom endpoint",
      apiStyle: "openai-chat",
      keyEnvVars: ["THINNY_CUSTOM_LLM_API_KEY"],
      envKey: false,
      keySaved: false,
      models: [],
      defaultModels: { flash: "", deep: "" },
    },
  ],
  customBaseUrl: "http://localhost:11434/v1",
  anyKeyConfigured: true,
};

const settings: ThinnySettings = {
  ...DEFAULT_SETTINGS,
  byokEnabled: true,
  byokFlash: { providerId: "openai", model: "gpt-4o-mini" },
  byokDeep: { providerId: "anthropic", model: "" },
};

function makeBag(patch: Partial<ThinnySettings> = {}): SettingsBag {
  return {
    settings: { ...settings, ...patch },
    agents: [],
    change: async () => true,
    status: { catalog: null, assistantKeySaved: false, computerUse: null, byok: payload },
    setAssistantKeySaved: () => undefined,
    setComputerUse: () => undefined,
    setByok: () => undefined,
  };
}

function renderPane(lang: UiLang = "fr", patch: Partial<ThinnySettings> = {}): string {
  const el = createElement(ByokPane);
  return renderToStaticMarkup(
    createElement(LangProvider, { lang }, createElement(SettingsProvider, { value: makeBag(patch) }, el)),
  ).replaceAll("&#x27;", "'");
}

describe("the API keys tab", () => {
  test("names the nine providers and shows one field for each key, never in clear", () => {
    const html = renderPane();
    for (const label of ["OpenAI", "Anthropic", "Google Gemini", "Mistral", "Groq", "OpenRouter", "xAI", "DeepSeek", "Custom endpoint"]) {
      expect(html).toContain(label);
    }
    // Nine keys at most, and never one shown in clear.
    expect(html.match(/type="password"/g)!.length).toBe(9);
    expect(html).not.toContain(OPENAI_KEY);
    expect(html).not.toMatch(/type="text"[^>]*value="[^"]+"/);
    for (const id of ["openai", "anthropic", "google", "mistral", "groq", "openrouter", "xai", "deepseek", "custom"]) {
      expect(html).toContain(`id="set-byok-key-${id}"`);
    }
    // A test of a key stands beside each field.
    expect(html.match(/>Tester la clé</g)!.length).toBe(9);
  });

  test("says what each key is: saved, in the environment, or missing", () => {
    const html = renderPane();
    expect(html).toContain("clé enregistrée dans le Trousseau");
    // The name of the variable is a name of the machine: the mono type, on a chip.
    expect(html).toContain(
      "clé dans l&#x27;environnement (<code class=\"is-code\">GEMINI_API_KEY</code>)".replaceAll("&#x27;", "'"),
    );
    expect(html).toContain("aucune clé");
    // The field of a provider with a key asks to keep the one that is there.
    expect(html).toContain("Clé enregistrée, laisse vide pour la garder");
  });

  test("has the same in English", () => {
    const html = renderPane("en");
    expect(html).toContain("key saved in the Keychain");
    expect(html).toContain("key in the environment (<code class=\"is-code\">GEMINI_API_KEY</code>)");
    expect(html.match(/>Test the key</g)!.length).toBe(9);
    expect(html).not.toMatch(NO_PICTOGRAPH);
  });

  test("shows the endpoint of the custom provider, and the two lanes once BYOK is on", () => {
    const html = renderPane();
    expect(html).toContain("id=\"set-byok-custom-url\"");
    expect(html).toContain("Modèle rapide");
    expect(html).toContain("Modèle de raisonnement");
    // The fast lane reads OpenAI here: its selector names it, and its model is the preset one.
    expect(html).toContain('id="set-byok-flash-provider"');
    expect(html).toContain('<span class="cselect-label">OpenAI</span>');
    expect(html).toContain('id="set-byok-flash-model"');
    expect(html).toContain('id="set-byok-deep-provider"');
    expect(html).toContain('<span class="cselect-label">Anthropic</span>');
    // A lane that names a provider of no preset keeps a field for the exact id.
    expect(html).toContain('id="set-byok-deep-model-exact"');
    expect(html).toContain("Laisse vide pour le modèle par défaut du fournisseur (claude-sonnet-4-6)");
  });

  test("hides the lanes while BYOK is off, and keeps the keys readable anyway", () => {
    const html = renderPane("fr", { byokEnabled: false });
    expect(html).not.toContain('id="set-byok-flash-provider"');
    expect(html).toContain('id="set-byok-key-openai"');
  });

  test("keeps the words plain: no pictograph, no em dash, no gradient or blur", () => {
    for (const lang of ["fr", "en"] as const) {
      const html = renderPane(lang);
      expect(html).not.toMatch(NO_PICTOGRAPH);
      expect(html).not.toContain(String.fromCharCode(0x2014));
      expect(html).not.toContain("backdrop-filter");
      expect(html).not.toContain("linear-gradient");
    }
  });
});

describe("the column of the settings", () => {
  test("has the keys of the providers on the page Fournisseurs, which opens the group Agents", () => {
    const group = SETTINGS_GROUPS.find((found) => found.pages.includes("providers"));
    expect(group?.id).toBe("agents");
    expect(group?.pages[0]).toBe("providers");
    // No page of the keys on its own: they sit with the model and the key of the assistant.
    expect(SETTINGS_TABS).toHaveLength(15);
  });

  test("wears the dot while BYOK is asked for and no key answers it", () => {
    const emptyBag = { ...makeBag(), status: { ...makeBag().status, byok: { ...payload, anyKeyConfigured: false } } };
    expect(tabAttention("providers", emptyBag.settings, [], emptyBag.status)).toEqual({
      kind: "missing",
      reason: "attentionByok",
    });
    // A key somewhere, and the page says nothing.
    const withKey = makeBag();
    expect(tabAttention("providers", withKey.settings, [], withKey.status)).toBeNull();
    // BYOK off, and the page says nothing either.
    const off = makeBag({ byokEnabled: false });
    expect(tabAttention("providers", off.settings, [], off.status)).toBeNull();
    // Nothing is claimed before the daemon answered.
    const unknown = makeBag();
    unknown.status = { catalog: null, assistantKeySaved: false, computerUse: null, byok: null };
    expect(tabAttention("providers", unknown.settings, [], unknown.status)).toBeNull();
  });

  test("renders the whole page with the keys in it, and never a key", () => {
    const bag = makeBag();
    const el = createElement(SettingsPanel, {
      settings: bag.settings,
      agents: [],
      status: { byok: payload },
      tab: "providers",
      onTabChange: () => undefined,
      onUpdateSettings: async () => undefined,
    });
    const html = renderToStaticMarkup(
      createElement(LangProvider, { lang: "fr" }, el),
    ).replaceAll("&#x27;", "'");
    expect(html).toContain("Fournisseurs");
    expect(html).toContain("Clés API");
    expect(html).toContain("Utiliser mes clés (BYOK)");
    expect(html).not.toContain(OPENAI_KEY);
  });
});
