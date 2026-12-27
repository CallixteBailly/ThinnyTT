import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_SETTINGS, type ByokProvidersPayload, type ThinnySettings } from "@thinnytt/shared";
import { SETTINGS_TABS, SettingsPanel, type SettingsTab } from "../src/components/SettingsPanel";
import { withProgram } from "../src/components/settings/AgentsPane";
import { SkillsPane } from "../src/components/settings/SkillsPane";
import { SettingsProvider, type SettingsBag } from "../src/components/settings/primitives";
import { LangProvider, type UiLang } from "../src/i18n";

// The pages of the settings, one per subject as T3 Code and Paseo have them: what each shows
// first, and what no other page shows. Rendered once, without a browser: what shows is what
// shows first. The states that need an answer of the daemon are seen in the browser.

const EM_DASH = String.fromCharCode(0x2014);
const CURLY_APOSTROPHE = String.fromCharCode(0x2019);
const PAGES: readonly SettingsTab[] = SETTINGS_TABS;

/** What the daemon answers about the keys of the providers: which ones exist, never a key. */
const BYOK: ByokProvidersPayload = {
  providers: [
    {
      id: "openai",
      label: "OpenAI",
      apiStyle: "openai-chat",
      keyEnvVars: ["OPENAI_API_KEY"],
      envKey: false,
      keySaved: false,
      models: ["gpt-4o-mini"],
      defaultModels: { flash: "gpt-4o-mini", deep: "gpt-4o-mini" },
    },
    {
      id: "anthropic",
      label: "Anthropic",
      apiStyle: "anthropic-messages",
      keyEnvVars: ["ANTHROPIC_API_KEY"],
      envKey: false,
      keySaved: false,
      models: ["claude-haiku-4-5"],
      defaultModels: { flash: "claude-haiku-4-5", deep: "claude-haiku-4-5" },
    },
    {
      id: "google",
      label: "Google Gemini",
      apiStyle: "google-gemini",
      keyEnvVars: ["GEMINI_API_KEY"],
      envKey: false,
      keySaved: false,
      models: ["gemini-2.5-flash"],
      defaultModels: { flash: "gemini-2.5-flash", deep: "gemini-2.5-flash" },
    },
    {
      id: "deepseek",
      label: "DeepSeek",
      apiStyle: "openai-chat",
      keyEnvVars: ["DEEPSEEK_API_KEY"],
      envKey: false,
      keySaved: false,
      models: [],
      defaultModels: { flash: "deepseek-chat", deep: "deepseek-reasoner" },
    },
  ],
  customBaseUrl: "",
  anyKeyConfigured: false,
};

function render(
  tab: SettingsTab,
  options: { lang?: UiLang; settings?: Partial<ThinnySettings>; byok?: boolean } = {},
): string {
  const panel: ReactElement = createElement(SettingsPanel, {
    settings: { ...DEFAULT_SETTINGS, ...options.settings },
    agents: [],
    status: options.byok ? { byok: BYOK } : undefined,
    tab,
    onTabChange: () => undefined,
    onUpdateSettings: async () => undefined,
  });
  return renderToStaticMarkup(createElement(LangProvider, { lang: options.lang ?? "fr" }, panel));
}

/** The pane of a page alone, without the column and the other panes. */
function pane(html: string, tab: SettingsTab): string {
  const start = html.indexOf(`<section id="settings-pane-${tab}"`);
  const end = html.indexOf('<section id="settings-pane-', start + 1);
  return html.slice(start, end > start ? end : undefined);
}

/** What a page shows first, and what no other page shows. */
const OWN_ROWS: Record<SettingsTab, string[]> = {
  // Général, Apparence and Projets show no row of their own here: their words are read below,
  // and the rows of Projets need a project (settings-projects.test.tsx).
  general: [],
  // The page of readiness claims nothing before the daemon answered: the report arrives later.
  readiness: [],
  appearance: [],
  voice: ['id="set-tts"', 'id="set-auto-speak"', 'id="set-always-on-mic"', 'id="set-wake-word"'],
  notifications: [
    'id="set-telegram-token"',
    'id="set-telegram-recaps"',
    'id="set-whatsapp-key"',
    'id="set-whatsapp-recipient"',
  ],
  providers: [
    'id="set-provider"',
    'id="set-assistant-key"',
    'id="set-byok-enabled"',
    ">Ajouter un fournisseur</button>",
  ],
  assistant: [
    'id="set-assistant-name"',
    'id="set-assistant-autonomous"',
    'id="set-retries"',
    'id="set-memory"',
    'id="set-memory-fact"',
    'id="set-standing-instruction"',
    'id="set-writing-style"',
  ],
  agents: [
    'id="set-default-agent"',
    'id="set-acp-command"',
    'id="set-agent-binary-claude"',
    'id="set-specialist-agents"',
    'id="set-specialist-model"',
  ],
  skills: ['id="set-skill-auto"', 'id="set-skill-model-choice"'],
  inventory: [],
  marketplace: ['class="mk-actions"'],
  automations: ['id="set-hooks-enabled"'],
  projects: [],
  plugins: [
    'id="set-outlook-client-id"',
    'id="set-automatic-preparation"',
    'id="set-linear-key"',
    'id="set-notion-key"',
    'id="set-n8n-key"',
    'id="set-n8n-url"',
    'id="set-composio-key"',
  ],
  mac: ['id="set-computer-use"', 'id="set-computer-use-approval"'],
  browser: ['id="set-isolated-browser"', 'id="set-browser-runner"'],
  vault: ['id="set-vault-secret"'],
  devices: ['id="set-phone-access"'],
  usage: [
    'id="set-usage-budget"',
    'id="set-usage-check-in"',
    'id="set-quiet-hours"',
    'id="set-quiet-hours-start"',
    'id="set-quiet-hours-end"',
  ],
};

const EVERY_ROW = Object.values(OWN_ROWS).flat();

describe("the pages of the settings", () => {
  test("render every page without a global save form", () => {
    for (const tab of PAGES) {
      const html = render(tab);
      if (tab === "marketplace") {
        expect(html.match(/<form class="mk-actions"/g)).toHaveLength(2);
      } else {
        expect(html).not.toContain("<form");
        expect(html).not.toContain('type="submit"');
      }
      expect(html).not.toContain("modal");
      expect(html.match(/class="settings-pane"/g)).toHaveLength(PAGES.length);
    }
  });

  test("open one page and keep the others hidden and empty until opened", () => {
    for (const tab of PAGES) {
      const html = render(tab);
      expect(html).toContain(
        `<section id="settings-pane-${tab}" aria-labelledby="settings-tab-${tab}" class="settings-pane">`,
      );
      expect(html.match(/ hidden=""/g)).toHaveLength(PAGES.length - 1);
    }
  });

  test("mount the pane of the open page alone, and each page carries its own rows", () => {
    for (const tab of PAGES) {
      const html = render(tab);
      const own = pane(html, tab);
      for (const row of OWN_ROWS[tab]) expect(own).toContain(row);
      for (const row of EVERY_ROW) {
        if (!OWN_ROWS[tab].includes(row)) expect(own).not.toContain(row);
      }
      // The other panes are empty: nothing of any page is mounted outside its own.
      const others = html.replace(own, "");
      for (const row of EVERY_ROW) expect(others).not.toContain(row);
    }
  });

  test("keep their words plain in both languages: no pictograph, no em dash, no curly apostrophe", () => {
    const pictograph = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;
    for (const lang of ["fr", "en"] as const) {
      for (const tab of PAGES) {
        const html = render(tab, { lang });
        expect(html).not.toMatch(pictograph);
        expect(html).not.toContain(EM_DASH);
        expect(html).not.toContain(CURLY_APOSTROPHE);
        expect(html).not.toContain("backdrop-filter");
        expect(html).not.toContain("linear-gradient");
      }
    }
  });
});

describe("what each page holds", () => {
  test("Général holds the language alone: the agent a new session starts with sits with the agents", () => {
    const general = pane(render("general"), "general");
    expect(general).toContain("Langue");
    expect(general).not.toContain("Agent par défaut");
    expect(general).not.toContain("Apparence");
    expect(general).not.toContain("Depuis le téléphone");
  });

  test("Apparence holds the colours of the console, its two themes and its chibi", () => {
    const appearance = pane(render("appearance"), "appearance");
    expect(appearance).toContain("Apparence");
    expect(appearance).toContain("Thème en clair");
    expect(appearance).toContain("Thème en sombre");
    expect(appearance).not.toContain("Langue");
    // Nine themes and fourteen chibis, each chosen by a radio.
    expect(appearance.match(/role="radio"/g)).toHaveLength(23);
  });

  test("Notifications holds Telegram and WhatsApp, and leaves Outlook to Plugins", () => {
    const notifications = pane(render("notifications"), "notifications");
    expect(notifications).toContain("Telegram");
    expect(notifications).toContain("WhatsApp");
    expect(notifications).not.toContain("Outlook (Microsoft Graph)");
    expect(notifications).not.toContain("Préparation automatique");
  });

  test("Plugins holds Outlook, the automatic preparation, and the services outside", () => {
    const plugins = pane(render("plugins"), "plugins");
    expect(plugins).toContain("Outlook (Microsoft Graph)");
    expect(plugins).toContain("Préparation automatique");
    for (const name of ["Linear", "Notion", "n8n", "Composio", "OpenConnector"]) expect(plugins).toContain(name);
    expect(plugins).not.toContain("Telegram");
    expect(plugins).not.toContain("WhatsApp");
  });

  test("Fournisseurs holds the model and the key of the assistant with the keys of the providers", () => {
    // Before the daemon answered, the providers are still unknown: the page says its two parts.
    const waiting = pane(render("providers"), "providers");
    expect(waiting).toContain("Clé API de l&#x27;assistant");
    expect(waiting).toContain("Routage");
    // Once it answered, each provider has its field.
    const providers = pane(render("providers", { byok: true }), "providers");
    expect(providers).toContain("Clé API de l&#x27;assistant");
    expect(providers).toContain("Routage");
    for (const name of ["OpenAI", "Anthropic", "Google Gemini", "DeepSeek"]) expect(providers).toContain(name);
    for (const id of ["openai", "anthropic", "google", "deepseek"]) {
      expect(providers).toContain(`id="set-byok-key-${id}"`);
    }
    expect(providers).not.toContain("Nom de l&#x27;assistant");
    // The model of the assistant comes first on the page.
    expect(providers.indexOf("id=\"set-provider\"")).toBeLessThan(providers.indexOf("id=\"set-byok-enabled\""));
  });

  test("Assistant keeps its name, its behaviour and its memory, and no longer its model", () => {
    const assistant = pane(render("assistant"), "assistant");
    expect(assistant).toContain("Nom de l&#x27;assistant");
    expect(assistant).toContain("Supervision autonome");
    expect(assistant).toContain("Mémoire de l&#x27;assistant");
    expect(assistant).not.toContain("Clé API de l&#x27;assistant");
    expect(assistant.indexOf("Nom de l&#x27;assistant")).toBeLessThan(assistant.indexOf("Consignes permanentes"));
    expect(assistant.indexOf("Consignes permanentes")).toBeLessThan(assistant.indexOf("Mémoire de l&#x27;assistant"));
  });

  test("Agents starts with the agent a new session uses, then its models, its programs, what was detected", () => {
    const agents = pane(render("agents"), "agents");
    const order = ["Agent par défaut", "Modèles par agent", "Programmes", "Agents détectés", "Spécialistes"];
    const places = order.map((word) => agents.indexOf(word));
    for (const place of places) expect(place).toBeGreaterThanOrEqual(0);
    expect([...places].sort((a, b) => a - b)).toEqual(places);
  });

  test("Contrôle du Mac holds Computer Use alone; the browser and the passwords have their pages", () => {
    const mac = pane(render("mac"), "mac");
    expect(mac).toContain("Computer Use (macOS)");
    // The switch of the confirmations says what waits for the agreement, the actions the decider
    // judges risky and each action of the built-in agent, and that a refusal is never run.
    // Rendered once, the apostrophes come as HTML entities.
    expect(mac).toContain("attendent ton accord, et chaque action de l&#x27;agent intégré sur l&#x27;écran aussi");
    expect(mac).toContain("jamais exécuté");
    expect(mac).not.toContain("Navigateur isolé");
    expect(mac).not.toContain("Coffre-fort");
    expect(pane(render("browser"), "browser")).toContain("Navigateur isolé");
    expect(pane(render("vault"), "vault")).toContain("Coffre-fort");
    expect(pane(render("devices"), "devices")).toContain("Depuis le téléphone");
  });
});

describe("what could be set nowhere in the settings", () => {
  test("the programs that launch the agents: a field for each, with what the settings keep", () => {
    const agents = pane(
      render("agents", {
        settings: { agentBinaries: { claude: "/opt/bin/claude", zcode: "", hermes: "hermes", node: "node" } },
      }),
      "agents",
    );
    expect(agents).toContain('id="set-agent-binary-claude"');
    expect(agents).toContain('id="set-agent-binary-zcode"');
    expect(agents).toContain('id="set-agent-binary-hermes"');
    expect(agents).toContain('id="set-agent-binary-node"');
    expect(agents).toMatch(/id="set-agent-binary-claude"[^>]*value="\/opt\/bin\/claude"/);
    // A path left empty is kept as empty: the page does not invent one.
    expect(agents).toMatch(/id="set-agent-binary-zcode"[^>]*value=""/);
    for (const id of ["set-agent-binary-claude", "set-agent-binary-zcode", "set-agent-binary-hermes", "set-agent-binary-node"]) {
      expect(agents).toMatch(new RegExp(`id="${id}"[^>]*type="text"`));
    }
    // A program changed replaces the one that was there, and leaves the others as they are.
    const defaults = { ...DEFAULT_SETTINGS.agentBinaries };
    expect(withProgram(undefined, "claude", "/opt/bin/claude")).toEqual({ ...defaults, claude: "/opt/bin/claude" });
    const kept = { ...defaults, zcode: "/usr/local/bin/zcode" };
    expect(withProgram(kept, "hermes", "")).toEqual({ ...kept, hermes: "" });
  });

  test("the standing instructions and the writing style, kept in the settings as they are", () => {
    const assistant = pane(
      render("assistant", {
        settings: { standingInstruction: "Réponds court.", writingStyle: "Direct, sans jargon." },
      }),
      "assistant",
    );
    expect(assistant).toMatch(/<textarea[^>]*id="set-standing-instruction"[^>]*>Réponds court\.<\/textarea>/);
    expect(assistant).toMatch(/<textarea[^>]*id="set-writing-style"[^>]*>Direct, sans jargon\.<\/textarea>/);
    // Nothing of them is sent as a form: each text is kept when the field is left.
    expect(assistant).not.toContain("<form");
    expect(assistant).not.toContain('type="submit"');
  });

  test("the limits of spending: read from the daemon, said nothing of before it answered", () => {
    const usage = pane(render("usage"), "usage");
    expect(usage).toContain("Limite mensuelle (USD)");
    expect(usage).toContain("Alerte par tâche (USD)");
    expect(usage).toMatch(/id="set-usage-budget"[^>]*type="number"[^>]*value=""/);
    expect(usage).toMatch(/id="set-usage-check-in"[^>]*type="number"[^>]*value=""/);
    expect(usage).not.toContain("Illimité");
    expect(usage).not.toContain("Reste sur le budget");
  });

  test("the quiet hours, off by default, from ten in the evening to eight in the morning", () => {
    const usage = pane(render("usage"), "usage");
    expect(usage).toContain("Heures calmes");
    expect(usage).not.toMatch(/id="set-quiet-hours"[^>]*checked=""/);
    expect(usage).toMatch(/id="set-quiet-hours-start"[^>]*type="time"[^>]*value="22:00"/);
    expect(usage).toMatch(/id="set-quiet-hours-end"[^>]*type="time"[^>]*value="08:00"/);
    const on = pane(render("usage", { settings: { quietHoursEnabled: true, quietHoursStart: "21:30" } }), "usage");
    expect(on).toMatch(/id="set-quiet-hours"[^>]*checked=""/);
    expect(on).toMatch(/id="set-quiet-hours-start"[^>]*value="21:30"/);
  });

  test("say their words in English too", () => {
    const usage = pane(render("usage", { lang: "en" }), "usage");
    expect(usage).toContain("Monthly limit (USD)");
    expect(usage).toContain("Quiet hours");
    const assistant = pane(render("assistant", { lang: "en" }), "assistant");
    expect(assistant).toContain("Standing instructions");
    expect(assistant).toContain("Personal writing style");
    const agents = pane(render("agents", { lang: "en" }), "agents");
    expect(agents).toContain("Programs");
  });
});

describe("the page Compétences", () => {
  /** The pane alone, in the providers it needs: the language, and a settings bag that answers nothing. */
  function renderSkills(lang: UiLang): string {
    const bag: SettingsBag = {
      settings: { ...DEFAULT_SETTINGS },
      agents: [],
      change: async () => true,
      status: { catalog: null, assistantKeySaved: false, computerUse: null, byok: null },
      setAssistantKeySaved: () => undefined,
      setComputerUse: () => undefined,
      setByok: () => undefined,
    };
    const element: ReactElement = createElement(SkillsPane, {
      onOpenInventory: () => undefined,
    });
    return renderToStaticMarkup(
      createElement(LangProvider, { lang }, createElement(SettingsProvider, { value: bag }, element)),
    ).replaceAll("&#x27;", "'");
  }

  test("points to the inventory instead of the list of the installed", () => {
    const french = renderSkills("fr");
    expect(french).toContain(
      "Les compétences installées dans tes outils, celles de tes projets et de leurs dossiers sont dans l'inventaire.",
    );
    expect(french).toContain(">Ouvrir l'inventaire</button>");
    expect(french).not.toContain("Compétences installées");
    expect(french).not.toContain("Mes compétences");
    const english = renderSkills("en");
    expect(english).toContain(
      "The skills installed in your tools, those of your projects and of their folders are in the inventory.",
    );
    expect(english).toContain(">Open the inventory</button>");
    expect(english).not.toContain("Installed skills");
    expect(english).not.toContain("My skills only");
  });

  test("asks the daemon for no installed skill: its source holds no call of listSkills", () => {
    const uiRoot = new URL("..", import.meta.url).pathname;
    const source = readFileSync(join(uiRoot, "src/components/settings/SkillsPane.tsx"), "utf8");
    expect(source.includes("listSkills")).toBe(false);
  });

  test("offers the switch that links the skills into the folders of the projects, on by default", () => {
    const french = renderSkills("fr");
    expect(french).toContain("Lier les compétences dans le dossier des projets");
    expect(french).toMatch(/<input[^>]*id="set-project-skills-in-folder"[^>]*role="switch"[^>]*checked=""/);
    // The two folders are named as identifiers, never as plain words of a sentence.
    expect(french).toContain('<code class="is-code">.agents/skills</code>');
    expect(french).toContain('<code class="is-code">.claude/skills</code>');
    expect(french).toContain("où les agents lancés hors de ThinnyTT les lisent. Les liens restent hors du dépôt.");
    const english = renderSkills("en");
    expect(english).toContain("Link the skills into the folders of the projects");
    expect(english).toContain("where the agents launched outside ThinnyTT read them. The links stay out of the repository.");
  });
});
