import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_SETTINGS, type ByokProviderStatus, type ByokProvidersPayload, type ThinnySettings } from "@thinnytt/shared";
import { ByokPane } from "../src/components/settings/ByokPane";
import { CustomProviderSheet, byokCustomFailure, modelsOfText, modelsReadInput } from "../src/components/settings/CustomProviderSheet";
import { SETTINGS_GROUPS, SETTINGS_TABS, SettingsPanel, tabAttention } from "../src/components/SettingsPanel";
import { SettingsProvider, type SettingsBag } from "../src/components/settings/primitives";
import { searchSettings } from "../src/components/settings/settingsNav";
import { LangProvider, type UiLang } from "../src/i18n";
import { str } from "../src/settingsStrings";

// Rendered once, without a browser: the daemon is never asked, so what shows is what shows first.
// No emoji, no pictograph, no arrow: the words carry the meaning alone.
const NO_PICTOGRAPH = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;

const OPENAI_KEY = "sk-openai-key-for-render-0001";

/** The eight providers of the page, as the daemon answers them. */
const PAGE_PROVIDERS: ByokProviderStatus[] = [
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
  ...["mistral", "groq", "openrouter", "xai", "deepseek"].map(
    (id): ByokProviderStatus => ({
      id,
      label: id === "mistral" ? "Mistral" : id === "groq" ? "Groq" : id === "openrouter" ? "OpenRouter" : id === "xai" ? "xAI" : "DeepSeek",
      apiStyle: "openai-chat",
      keyEnvVars: [`${id.toUpperCase()}_API_KEY`],
      envKey: false,
      keySaved: false,
      models: [],
      defaultModels: { flash: `flash-${id}`, deep: `deep-${id}` },
    }),
  ),
];

/** The file of the logo of each provider of the page, under openconnector-logos/. */
const LOGO_FILES: ReadonlyArray<[string, string]> = [
  ["openai", "openai.svg"],
  ["anthropic", "anthropic.svg"],
  ["google", "gemini.svg"],
  ["mistral", "mistral_ai.svg"],
  ["groq", "groqcloud.svg"],
  ["openrouter", "openrouter.svg"],
  ["xai", "x_ai.svg"],
  ["deepseek", "deepseek.svg"],
];

/** Two providers the owner added: one with a key and its models, one bare. */
const OWN_PROVIDERS: ByokProviderStatus[] = [
  {
    id: "custom",
    label: "Ollama",
    apiStyle: "openai-chat",
    keyEnvVars: ["THINNY_CUSTOM_LLM_API_KEY"],
    envKey: false,
    keySaved: true,
    models: ["qwen3:14b", "llama3.1:8b"],
    defaultModels: { flash: "qwen3:14b", deep: "qwen3:14b" },
    custom: true,
    name: "Ollama",
    baseUrl: "http://localhost:11434/v1",
  },
  {
    id: "custom-2",
    label: "Gateway",
    apiStyle: "openai-chat",
    keyEnvVars: [],
    envKey: false,
    keySaved: false,
    models: [],
    defaultModels: { flash: "", deep: "" },
    custom: true,
    name: "Gateway",
    baseUrl: "https://gateway.example.com/v1",
  },
];

const payload: ByokProvidersPayload = {
  providers: [...PAGE_PROVIDERS, ...OWN_PROVIDERS],
  customBaseUrl: "http://localhost:11434/v1",
  anyKeyConfigured: true,
};

const settings: ThinnySettings = {
  ...DEFAULT_SETTINGS,
  byokEnabled: true,
  byokFlash: { providerId: "openai", model: "gpt-4o-mini" },
  byokDeep: { providerId: "anthropic", model: "" },
};

function makeBag(patch: Partial<ThinnySettings> = {}, byok: ByokProvidersPayload = payload): SettingsBag {
  return {
    settings: { ...settings, ...patch },
    agents: [],
    change: async () => true,
    status: { catalog: null, assistantKeySaved: false, computerUse: null, byok },
    setAssistantKeySaved: () => undefined,
    setComputerUse: () => undefined,
    setByok: () => undefined,
  };
}

function render(lang: UiLang, node: ReactNode): string {
  return renderToStaticMarkup(createElement(LangProvider, { lang }, node)).replaceAll("&#x27;", "'");
}

function renderPane(lang: UiLang = "fr", patch: Partial<ThinnySettings> = {}, byok: ByokProvidersPayload = payload): string {
  return render(lang, createElement(SettingsProvider, { value: makeBag(patch, byok) }, createElement(ByokPane)));
}

function renderSheet(lang: UiLang, provider: ByokProviderStatus | null): string {
  const el = createElement(CustomProviderSheet, { provider, onClose: () => undefined, onSaved: () => undefined });
  return render(lang, el);
}

describe("the keys of the providers", () => {
  test("names the eight providers of the page under their logos, and shows one field for each key, never in clear", () => {
    const html = renderPane();
    for (const provider of PAGE_PROVIDERS) {
      expect(html).toContain(provider.label);
      expect(html).toContain(`id="set-byok-key-${provider.id}"`);
    }
    // Each logo comes with the interface, at the left of its name, and says nothing to a reader of the screen.
    for (const [, file] of LOGO_FILES) {
      expect(html).toContain(`<img class="oc-logo" src="openconnector-logos/${file}" alt="" width="20" height="20"/>`);
    }
    // Eight on the rows of the keys, and the two the lanes read (OpenAI and Anthropic here).
    expect(html.match(/<img class="oc-logo" src="openconnector-logos\//g)!.length).toBe(10);
    // Eight keys at most, and never one shown in clear.
    expect(html.match(/type="password"/g)!.length).toBe(8);
    expect(html).not.toContain(OPENAI_KEY);
    expect(html).not.toMatch(/type="text"[^>]*value="[^"]+"/);
    // A test of a key stands beside each field.
    expect(html.match(/>Tester la clé</g)!.length).toBe(8);
    // A provider added by hand has no row here: its key is written in its sheet.
    expect(html).not.toContain('id="set-byok-key-custom"');
    expect(html).not.toContain('id="set-byok-custom-url"');
  });

  test("says what each key is: saved, in the environment, or missing", () => {
    const html = renderPane();
    expect(html).toContain("clé enregistrée dans le Trousseau");
    // The name of the variable is a name of the machine: the mono type, on a chip.
    expect(html).toContain("clé dans l'environnement (<code class=\"is-code\">GEMINI_API_KEY</code>)");
    expect(html).toContain("aucune clé");
    // The field of a provider with a key asks to keep the one that is there.
    expect(html).toContain("Clé enregistrée, laisse vide pour la garder");
  });

  test("has the same in English", () => {
    const html = renderPane("en");
    expect(html).toContain("key saved in the Keychain");
    expect(html).toContain("key in the environment (<code class=\"is-code\">GEMINI_API_KEY</code>)");
    expect(html.match(/>Test the key</g)!.length).toBe(8);
    expect(html).not.toMatch(NO_PICTOGRAPH);
  });

  test("names the provider of a lane under its logo, and shows the two lanes once BYOK is on", () => {
    const html = renderPane();
    expect(html).toContain("Modèle rapide");
    expect(html).toContain("Modèle de raisonnement");
    // The fast lane reads OpenAI here: its selector names it under its mark, and its model is the preset one.
    expect(html).toContain('id="set-byok-flash-provider"');
    expect(html).toContain(
      '<span class="cselect-label has-leading"><img class="oc-logo" src="openconnector-logos/openai.svg" alt="" width="20" height="20"/><span class="cselect-text">OpenAI</span></span>',
    );
    expect(html).toContain('id="set-byok-flash-model"');
    expect(html).toContain('id="set-byok-deep-provider"');
    expect(html).toContain('<span class="cselect-text">Anthropic</span>');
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

describe("the providers the owner adds by hand", () => {
  test("stand in a group of their own, with their address, their models, their key, and what can be done to them", () => {
    const html = renderPane();
    expect(html).toContain("Fournisseurs personnalisés");
    // The address is an identifier: the mono type. The models are counted, the key says where it is.
    expect(html).toContain(
      '<span class="is-code">http://localhost:11434/v1</span> · 2 modèles · clé enregistrée dans le Trousseau',
    );
    expect(html).toContain('<span class="is-code">https://gateway.example.com/v1</span> · aucun modèle · aucune clé');
    // A provider added has no mark of its own: the first letter of its name stands on a chip.
    expect(html).toContain('<span class="oc-logo oc-logo-initial" aria-hidden="true">O</span>');
    expect(html).toContain('<span class="oc-logo oc-logo-initial" aria-hidden="true">G</span>');
    // One model reads in the singular, in each language.
    const one = { ...OWN_PROVIDERS[1]!, models: ["model-a"] };
    expect(renderPane("fr", {}, { ...payload, providers: [...PAGE_PROVIDERS, OWN_PROVIDERS[0]!, one] })).toContain(
      " · 1 modèle · ",
    );
    expect(renderPane("en", {}, { ...payload, providers: [...PAGE_PROVIDERS, OWN_PROVIDERS[0]!, one] })).toContain(
      " · 1 model · ",
    );
  });

  test("are changed in a sheet and erased in two clicks: nothing is armed before a click", () => {
    const html = renderPane();
    expect(html.match(/>Modifier</g)!.length).toBe(2);
    expect(html.match(/>Supprimer</g)!.length).toBe(2);
    expect(html).not.toContain("Confirmer la suppression");
    expect(html).not.toContain("btn-danger");
    expect(html).toContain(">Ajouter un fournisseur</button>");
    // The action that destroys stands apart from its neighbour.
    expect(html.match(/btn btn-sm is-destructive/g)!.length).toBe(2);
  });

  test("say so when there is none, and take the name of the page when one has no name", () => {
    const bare = { ...payload, providers: PAGE_PROVIDERS, customBaseUrl: "" };
    expect(renderPane("fr", {}, bare)).toContain("Aucun fournisseur ajouté pour l'instant.");
    expect(renderPane("en", {}, bare)).toContain("No provider added yet.");
    expect(renderPane("fr", {}, bare)).toContain(">Ajouter un fournisseur</button>");
    const unnamed: ByokProviderStatus = { ...OWN_PROVIDERS[0]!, name: "", label: "Custom endpoint" };
    const html = renderPane("en", {}, { ...payload, providers: [...PAGE_PROVIDERS, unnamed] });
    expect(html).toContain("Custom provider");
    expect(html).not.toContain("Custom endpoint");
    expect(html).not.toContain('id="set-byok-custom-url"');
  });

  test("have the same in English", () => {
    const html = renderPane("en");
    expect(html).toContain("Custom providers");
    expect(html).toContain('<span class="is-code">https://gateway.example.com/v1</span> · no model · no key');
    expect(html.match(/>Edit</g)!.length).toBe(2);
    expect(html.match(/>Delete</g)!.length).toBe(2);
    expect(html).toContain(">Add a provider</button>");
    expect(html).not.toMatch(NO_PICTOGRAPH);
    expect(html).not.toContain(String.fromCharCode(0x2014));
  });

  test("are found by the search of the column", () => {
    for (const query of ["ollama", "fournisseur personnalisé", "passerelle", "custom provider", "lm studio"]) {
      expect((searchSettings(query, "fr") ?? []).some((found) => found.tab === "providers"), query).toBe(true);
    }
  });
});

describe("the sheet of a provider added by hand", () => {
  test("asks for a name, an address, a key and the models, and saves nothing before Enregistrer", () => {
    const html = renderSheet("fr", null);
    expect(html).toContain('role="dialog"');
    expect(html).toContain("Ajouter un fournisseur");
    for (const id of ["byok-custom-name", "byok-custom-address", "byok-custom-key", "byok-custom-models"]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('type="url"');
    // The key is a field of a password, empty, and nothing in the sheet is filled from a key.
    expect(html.match(/type="password"/g)!.length).toBe(1);
    expect(html).not.toContain(OPENAI_KEY);
    expect(html).not.toMatch(/value="[^"]+"/);
    // Nothing written yet: the command that reads the models and the one that saves wait.
    expect(html).toMatch(/<button[^>]*class="btn btn-sm"[^>]*disabled=""[^>]*>Lire les modèles<\/button>/);
    expect(html).toMatch(/<button[^>]*class="btn btn-go"[^>]*disabled=""[^>]*>Enregistrer<\/button>/);
    expect(html).toContain("Annuler");
    expect(html).toContain('aria-label="Fermer la fenêtre"');
    expect(html).not.toMatch(NO_PICTOGRAPH);
    expect(html).not.toContain(String.fromCharCode(0x2014));
  });

  test("opens on a provider with what the daemon knows of it, and never its key", () => {
    const html = renderSheet("fr", OWN_PROVIDERS[0]!);
    expect(html).toContain("Modifier un fournisseur");
    expect(html).toContain('value="Ollama"');
    expect(html).toContain('value="http://localhost:11434/v1"');
    // The models are the text of the area, one per line.
    expect(html).toContain("qwen3:14b\nllama3.1:8b");
    expect(html).toContain("Clé enregistrée, laisse vide pour la garder");
    expect(html.match(/<input[^>]*type="password"[^>]*>/)![0]).not.toMatch(/value="[^"]+"/);
    expect(html).not.toContain(OPENAI_KEY);
    // A complete provider can be saved at once.
    expect(html).toMatch(/<button[^>]*class="btn btn-go"[^>]*>Enregistrer<\/button>/);
  });

  test("says the rule of the address under the field", () => {
    expect(renderSheet("en", null)).toContain("http for this machine alone (localhost), https elsewhere.");
    expect(renderSheet("fr", null)).toContain("http pour cette machine seule (localhost), https ailleurs.");
  });

  test("has the same in English", () => {
    const html = renderSheet("en", null);
    expect(html).toContain("Add a provider");
    expect(html).toContain("API address");
    expect(html).toContain("API key");
    expect(html).toContain("Models");
    expect(html).toContain("Read the models");
    expect(html).toContain("Cancel");
    expect(html).toContain(">Save</button>");
  });
});

describe("the words of the sheet", () => {
  test("say the refusal of the daemon in the words of the page", () => {
    const s = (key: Parameters<typeof str>[1], vars?: Record<string, string | number>) => str("fr", key, vars);
    expect(byokCustomFailure("Too many providers", s)).toBe(
      "Douze fournisseurs ajoutés au plus. Supprime-en un avant d'en ajouter un autre.",
    );
    expect(byokCustomFailure("Unknown provider", s)).toBe("Ce fournisseur n'existe plus.");
    expect(byokCustomFailure("Key refused", s)).toContain("Clé refusée");
    expect(byokCustomFailure("Keychain unavailable", s)).toBe("Le Trousseau n'a pas gardé la clé.");
    expect(byokCustomFailure("Name required", s)).toBe("Écris un nom pour ce fournisseur.");
    expect(byokCustomFailure("Endpoint refused", s)).toContain("Adresse refusée");
    // A message the page has no words for is said as it came.
    expect(byokCustomFailure("HTTP 502", s)).toBe("HTTP 502");
    expect(byokCustomFailure("", s)).toBe("Le démon n'a pas gardé le fournisseur.");
  });

  test("read the models of a text one per line or parted by a comma, each once", () => {
    expect(modelsOfText("model-a\nmodel-b, model-a\n\n model-c ")).toEqual(["model-a", "model-b", "model-c"]);
    expect(modelsOfText("")).toEqual([]);
  });

  test("ask the models of a provider written by its id alone while its address is its own, and of any other address by that address", () => {
    const written = { id: "custom", baseUrl: "https://gateway.example.com/v1" };
    // The address of the provider, as it is saved: the daemon may use the key it saved for it.
    expect(modelsReadInput(written, "https://gateway.example.com/v1", "")).toEqual({ providerId: "custom" });
    expect(modelsReadInput(written, "https://gateway.example.com/v1", " own-key ")).toEqual({
      providerId: "custom",
      value: "own-key",
    });
    // Another address, a provider not written yet, a provider without an address: the address
    // alone, and the key typed alone with it.
    expect(modelsReadInput(written, "https://gateway.example.com/other/v1", "")).toEqual({
      baseUrl: "https://gateway.example.com/other/v1",
    });
    expect(modelsReadInput(written, "https://gateway.example.com/other/v1", "own-key")).toEqual({
      baseUrl: "https://gateway.example.com/other/v1",
      value: "own-key",
    });
    expect(modelsReadInput(null, "http://localhost:11434/v1", "")).toEqual({ baseUrl: "http://localhost:11434/v1" });
    expect(modelsReadInput({ id: "custom-2" }, "http://localhost:11434/v1", "")).toEqual({ baseUrl: "http://localhost:11434/v1" });
  });
});

describe("the column of the settings", () => {
  test("has the keys of the providers on the page Fournisseurs, which opens the group Agents", () => {
    const group = SETTINGS_GROUPS.find((found) => found.pages.includes("providers"));
    expect(group?.id).toBe("agents");
    expect(group?.pages[0]).toBe("providers");
    // No page of the keys on its own: they sit with the model and the key of the assistant.
    expect(SETTINGS_TABS).toHaveLength(19);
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
    const bag = makeBag({ assistantProvider: "anthropic" });
    const el: ReactElement = createElement(SettingsPanel, {
      settings: bag.settings,
      agents: [],
      status: { byok: payload },
      tab: "providers",
      onTabChange: () => undefined,
      onUpdateSettings: async () => undefined,
    });
    const html = renderToStaticMarkup(createElement(LangProvider, { lang: "fr" }, el)).replaceAll("&#x27;", "'");
    expect(html).toContain("Fournisseurs");
    expect(html).toContain("Clés API");
    expect(html).toContain("Fournisseurs personnalisés");
    expect(html).toContain("Utiliser mes clés (BYOK)");
    expect(html).not.toContain(OPENAI_KEY);
    // The provider of the assistant wears the mark of its provider: beside the one of its row of
    // key and the one of the lane that reads it here.
    expect(html).toContain('id="set-provider"');
    expect(html.match(/<img class="oc-logo" src="openconnector-logos\/anthropic\.svg"/g)!.length).toBe(3);
  });
});
