import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_SETTINGS,
  buildSlimeState,
  type AgentAvailability,
  type AgentType,
  type AssistantMemoryPayload,
  type BaseSkill,
  type ComputerUseStatus,
  type ModelsCatalogPayload,
  type ThinnySettings,
} from "@thinnytt/shared";
import { AssistantMemorySection } from "../src/components/AssistantMemorySection";
import { ConsoleRail } from "../src/components/ConsoleRail";
import {
  SETTINGS_TABS,
  SettingsPanel,
  attentionDot,
  tabAttention,
  tabForKey,
  type SettingsTab,
} from "../src/components/SettingsPanel";
import type { SettingsStatus } from "../src/components/settings/primitives";
import { SimpleWorkspace } from "../src/components/SimpleWorkspace";
import { headSubtitle } from "../src/headSubtitle";
import { LangProvider, tr, type TKey, type Translate, type UiLang } from "../src/i18n";
import { SETTINGS_STRINGS } from "../src/settingsStrings";

// Rendered once, without a browser: what shows is what shows first. The states that need an
// answer of the daemon are given through `status`, or seen in the browser.
const EM_DASH = String.fromCharCode(0x2014);
const CURLY_APOSTROPHE = String.fromCharCode(0x2019);

function computerUse(patch: Partial<ComputerUseStatus> = {}): ComputerUseStatus {
  return {
    available: true,
    helperPath: "/Applications/ThinnyTT.app/Contents/Resources/helper",
    accessibility: true,
    screenRecording: true,
    screenWidth: 1440,
    screenHeight: 900,
    enabled: true,
    requireApproval: false,
    ...patch,
  };
}

function agent(agentType: AgentType, installed = true): AgentAvailability {
  return {
    agentType,
    installed,
    binaryPath: installed ? `/usr/local/bin/${agentType}` : null,
    acpAvailable: agentType === "acp",
    version: null,
  };
}

/** A catalog where no provider has a key, unless a test says otherwise. */
function catalog(patch: Partial<ModelsCatalogPayload> = {}): ModelsCatalogPayload {
  return {
    providers: {
      auto: [],
      anthropic: [],
      openai: [],
      "openai-compatible": [],
      deterministic: [],
      "local-cli": [],
    },
    agents: { claude: [], zcode: [], hermes: [], acp: [] },
    configuredEnvKeys: { anthropic: false, openai: false, openaiCompatible: false },
    assistantKeySaved: false,
    ...patch,
  };
}

interface RenderOptions {
  lang?: UiLang;
  settings?: Partial<ThinnySettings>;
  agents?: AgentAvailability[];
  status?: Partial<SettingsStatus>;
  skillBase?: BaseSkill[];
}

function render(tab: SettingsTab, options: RenderOptions = {}): string {
  const panel: ReactElement = createElement(SettingsPanel, {
    settings: { ...DEFAULT_SETTINGS, ...options.settings },
    agents: options.agents ?? [],
    skillBase: options.skillBase,
    status: options.status,
    tab,
    onTabChange: () => undefined,
    onUpdateSettings: async () => undefined,
  });
  return renderToStaticMarkup(createElement(LangProvider, { lang: options.lang ?? "fr" }, panel));
}

/** The tab row alone: its buttons, and nothing of the panes. */
function tablist(html: string): string {
  const found = html.match(/<div class="settings-tabs"[\s\S]*?<\/div>/);
  if (!found) throw new Error("The page has no tab row");
  return found[0];
}

/** The pane of a tab alone, without the tab row and the other panes. */
function pane(html: string, tab: SettingsTab): string {
  const start = html.indexOf(`<div id="settings-pane-${tab}"`);
  const end = html.indexOf('<div id="settings-pane-', start + 1);
  return html.slice(start, end > start ? end : undefined);
}

function translator(lang: UiLang): Translate {
  return (key: TKey, vars?: Record<string, string | number>) => tr(lang, key, vars);
}

/** What a tab shows first, and what no other tab shows. */
const OWN_ROWS: Record<SettingsTab, string[]> = {
  general: ['id="set-default-agent"', 'id="set-phone-access"'],
  assistant: [
    'id="set-assistant-name"',
    'id="set-provider"',
    'id="set-assistant-key"',
    'id="set-jarvis-autonomous"',
    'id="set-retries"',
    'id="set-memory"',
    'id="set-memory-fact"',
  ],
  byok: ['id="set-byok-enabled"', 'id="set-byok-custom-url"'],
  voice: ['id="set-tts"', 'id="set-auto-speak"', 'id="set-always-on-mic"', 'id="set-wake-word"'],
  agents: ['id="set-acp-command"', 'id="set-specialist-agents"', 'id="set-specialist-model"'],
  skills: ['id="set-skill-auto"', 'id="set-skill-model-choice"'],
  // The tab Projets says nothing of its own before a project is given: its rows are read in
  // settings-projects.test.tsx. Here it is checked against the rows of the other tabs.
  projects: [],
  mac: [
    'id="set-computer-use"',
    'id="set-computer-use-approval"',
    'id="set-isolated-browser"',
    'id="set-browser-runner"',
    'id="set-vault-secret"',
  ],
  messages: [
    'id="set-telegram-token"',
    'id="set-telegram-recaps"',
    'id="set-outlook-client-id"',
    'id="set-whatsapp-key"',
    'id="set-whatsapp-recipient"',
    'id="set-automatic-preparation"',
  ],
  services: [
    'id="set-linear-key"',
    'id="set-notion-key"',
    'id="set-n8n-key"',
    'id="set-n8n-url"',
    'id="set-composio-key"',
  ],
};

const EVERY_ROW = Object.values(OWN_ROWS).flat();

describe("the settings page", () => {
  test("is a view with one tab per job, not a box with a save button", () => {
    for (const tab of SETTINGS_TABS) {
      const html = render(tab);
      expect(tablist(html).match(/role="tab"/g)).toHaveLength(10);
      expect(html).not.toContain("<form");
      expect(html).not.toContain('type="submit"');
      expect(html).not.toContain("modal");
    }
    expect(tablist(render("general")).match(/<span>[^<]*<\/span>/g)).toEqual([
      "<span>Général</span>",
      "<span>Assistant</span>",
      "<span>Clés API</span>",
      "<span>Voix</span>",
      "<span>Agents</span>",
      "<span>Compétences</span>",
      "<span>Projets</span>",
      "<span>Contrôle du Mac</span>",
      "<span>Messages</span>",
      "<span>Services externes</span>",
    ]);
  });

  test("opens one tab, names the others, and keeps a single stop in the tab row", () => {
    for (const tab of SETTINGS_TABS) {
      const html = render(tab);
      const row = tablist(html);
      expect(row).toContain('role="tablist" aria-label="Catégories de réglages"');
      expect(row.match(/aria-selected="true"/g)).toHaveLength(1);
      expect(row).toContain(
        `<button id="settings-tab-${tab}" type="button" role="tab" class="settings-tab is-on" aria-selected="true" aria-controls="settings-pane-${tab}" tabindex="0">`,
      );
      expect(row.match(/tabindex="0"/g)).toHaveLength(1);
      expect(row.match(/tabindex="-1"/g)).toHaveLength(9);
      // Every pane has its container; the nine others stay hidden and empty until opened.
      expect(html.match(/role="tabpanel"/g)).toHaveLength(10);
      expect(html.match(/ hidden=""/g)).toHaveLength(9);
      expect(html).toContain(
        `<div id="settings-pane-${tab}" role="tabpanel" aria-labelledby="settings-tab-${tab}" class="settings-pane">`,
      );
    }
  });

  test("mounts the pane of the open tab alone, and each tab carries its own rows", () => {
    for (const tab of SETTINGS_TABS) {
      const html = render(tab);
      const own = pane(html, tab);
      for (const row of OWN_ROWS[tab]) expect(own).toContain(row);
      for (const row of EVERY_ROW) {
        if (!OWN_ROWS[tab].includes(row)) expect(own).not.toContain(row);
      }
      // The other panes are empty: nothing of any tab is mounted outside its own.
      const others = html.replace(own, "");
      for (const row of EVERY_ROW) expect(others).not.toContain(row);
    }
  });

  test("is written in both languages", () => {
    const english = tablist(render("general", { lang: "en" }));
    expect(english).toContain('aria-label="Setting categories"');
    for (const word of ["General", "Assistant", "Voice", "Agents", "Skills", "Projects", "Mac control", "Messages", "Outside services"]) {
      expect(english).toContain(`<span>${word}</span>`);
    }
    expect(render("voice", { lang: "en" })).toContain("Option+Space");
    expect(render("voice")).toContain("Option+Espace");
  });

  test("claims nothing before the daemon answered: no dot, no state, no empty list", () => {
    for (const tab of SETTINGS_TABS) expect(tablist(render(tab))).not.toContain('class="dot');
    const services = pane(render("services"), "services");
    expect(services).not.toContain("Non configur");
    expect(services).not.toContain("Aucun outil prêté");
    const messages = pane(render("messages"), "messages");
    expect(messages).not.toContain("Non configur");
    expect(messages).not.toContain("Non connect");
    expect(messages).not.toContain("Pas encore de passage");
    expect(messages).not.toContain("Aucune conversation autorisée");
    const mac = pane(render("mac"), "mac");
    expect(mac).not.toContain("Aucune session ouverte");
    expect(mac).not.toContain("Aucune entrée");
    expect(mac).not.toContain("Aucun Chromium trouvé");
    // A permission is being read: the page says that, and only that.
    expect(mac.match(/Lecture en cours…/g)).toHaveLength(2);
  });

  test("keeps its words plain: no pictograph, no em dash, no curly apostrophe", () => {
    const pictograph = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;
    for (const lang of ["fr", "en"] as const) {
      for (const tab of SETTINGS_TABS) {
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

describe("what a tab holds that waits for the reader", () => {
  const nothing: SettingsStatus = { catalog: null, assistantKeySaved: false, computerUse: null };

  test("wears the red dot where a key or an agent is missing, the yellow one where a permission waits", () => {
    const key = tablist(render("general", { status: { catalog: catalog() } }));
    expect(key).toContain(
      `<button id="settings-tab-assistant" type="button" role="tab" class="settings-tab" aria-selected="false" aria-controls="settings-pane-assistant" tabindex="-1"><i class="dot dot-error" aria-hidden="true"></i>`,
    );
    expect(key).toContain("clé API de l&#x27;assistant manquante");
    expect(key.match(/class="dot /g)).toHaveLength(1);

    const permission = tablist(
      render("general", { status: { computerUse: computerUse({ screenRecording: false }) } }),
    );
    expect(permission).toMatch(/id="settings-tab-mac"[^>]*><i class="dot dot-running" aria-hidden="true"/);
    expect(permission).toContain("autorisation macOS requise");
    expect(permission.match(/class="dot /g)).toHaveLength(1);

    const missingAgent = tablist(
      render("general", { agents: [agent("zcode"), agent("hermes"), agent("claude", false)] }),
    );
    expect(missingAgent).toMatch(/id="settings-tab-agents"[^>]*><i class="dot dot-error" aria-hidden="true"/);
    expect(missingAgent).toContain("agent introuvable");
    expect(missingAgent.match(/class="dot /g)).toHaveLength(1);

    const fine = tablist(
      render("general", {
        agents: [agent("claude"), agent("zcode"), agent("hermes"), agent("acp", false)],
        status: {
          catalog: catalog({
            configuredEnvKeys: { anthropic: true, openai: true, openaiCompatible: true },
            assistantKeySaved: true,
          }),
          computerUse: computerUse(),
        },
      }),
    );
    expect(fine).not.toContain('class="dot');
  });

  test("says so in English too, to assistive technology alone", () => {
    const row = tablist(render("general", { lang: "en", status: { catalog: catalog() } }));
    expect(row).toContain('class="vh">assistant API key missing</span>');
    expect(row).toContain('class="dot dot-error"');
  });

  test("claims nothing before the daemon answered", () => {
    for (const tab of SETTINGS_TABS) {
      expect(tabAttention(tab, DEFAULT_SETTINGS, [agent("claude")], nothing)).toBeNull();
    }
  });

  test("the assistant wears it when its provider has no key, never for the two local providers", () => {
    const withKey: SettingsStatus = {
      catalog: catalog({ assistantKeySaved: true }),
      assistantKeySaved: true,
      computerUse: null,
    };
    const envKeys = (configuredEnvKeys: ModelsCatalogPayload["configuredEnvKeys"]): SettingsStatus => ({
      ...nothing,
      catalog: catalog({ configuredEnvKeys }),
    });
    const missing = { kind: "missing", reason: "attentionKey" } as const;
    for (const jarvisProvider of ["auto", "anthropic", "openai", "openai-compatible"] as const) {
      const settings = { ...DEFAULT_SETTINGS, jarvisProvider };
      expect(tabAttention("assistant", settings, [], { ...nothing, catalog: catalog() })).toEqual(missing);
      expect(tabAttention("assistant", settings, [], withKey)).toBeNull();
    }
    // Each provider stands on its own key in the environment.
    expect(tabAttention("assistant", { ...DEFAULT_SETTINGS, jarvisProvider: "openai-compatible" }, [], envKeys({ anthropic: false, openai: false, openaiCompatible: true }))).toBeNull();
    expect(tabAttention("assistant", { ...DEFAULT_SETTINGS, jarvisProvider: "anthropic" }, [], envKeys({ anthropic: false, openai: true, openaiCompatible: true }))).toEqual(missing);
    // The provider "auto" stands on the Anthropic key or on the one of the compatible endpoint.
    expect(tabAttention("assistant", DEFAULT_SETTINGS, [], envKeys({ anthropic: false, openai: false, openaiCompatible: true }))).toBeNull();
    expect(tabAttention("assistant", DEFAULT_SETTINGS, [], envKeys({ anthropic: true, openai: false, openaiCompatible: false }))).toBeNull();
    expect(tabAttention("assistant", DEFAULT_SETTINGS, [], envKeys({ anthropic: false, openai: true, openaiCompatible: false }))).toEqual(missing);
    for (const jarvisProvider of ["deterministic", "local-cli"] as const) {
      const settings = { ...DEFAULT_SETTINGS, jarvisProvider };
      expect(tabAttention("assistant", settings, [], { ...nothing, catalog: catalog() })).toBeNull();
    }
    // No other tab wears a dot for the key.
    for (const tab of SETTINGS_TABS) {
      if (tab !== "assistant") expect(tabAttention(tab, DEFAULT_SETTINGS, [], { ...nothing, catalog: catalog() })).toBeNull();
    }
  });

  test("the Mac control wears it while a permission Computer Use needs is missing, only when Computer Use is on", () => {
    const of = (patch: Partial<ComputerUseStatus>): SettingsStatus => ({
      ...nothing,
      computerUse: computerUse(patch),
    });
    const expected = { kind: "to-configure", reason: "attentionPermission" } as const;
    expect(tabAttention("mac", DEFAULT_SETTINGS, [], of({}))).toBeNull();
    for (const status of [of({ accessibility: false }), of({ screenRecording: false })]) {
      expect(tabAttention("mac", DEFAULT_SETTINGS, [], status)).toEqual(expected);
      // Computer Use off: its permissions wait for nothing.
      expect(
        tabAttention("mac", { ...DEFAULT_SETTINGS, computerUseEnabled: false }, [], status),
      ).toBeNull();
    }
  });

  test("the agents wear it only when the agent of a new session is missing on this Mac", () => {
    expect(tabAttention("agents", DEFAULT_SETTINGS, [], nothing)).toBeNull();
    const installed = [agent("claude"), agent("zcode"), agent("hermes")];
    expect(tabAttention("agents", DEFAULT_SETTINGS, installed, nothing)).toBeNull();
    // Claude Code is the agent of a new session by default, and it is not on this Mac.
    expect(
      tabAttention("agents", DEFAULT_SETTINGS, [agent("zcode"), agent("hermes"), agent("claude", false)], nothing),
    ).toEqual({ kind: "missing", reason: "attentionAgent" });
    // An agent the daemon said nothing of is not known to be missing.
    expect(tabAttention("agents", DEFAULT_SETTINGS, [agent("zcode"), agent("hermes")], nothing)).toBeNull();
    expect(tabAttention("agents", DEFAULT_SETTINGS, [...installed, agent("hermes", false)], nothing)).toBeNull();
    // The custom ACP agent was never given a command: it is not installed, and not missing.
    const unconfigured = { ...DEFAULT_SETTINGS, defaultAgent: "acp" as const };
    expect(tabAttention("agents", unconfigured, [...installed, agent("acp", false)], nothing)).toBeNull();
    expect(
      tabAttention(
        "agents",
        { ...unconfigured, acpCommand: "my-agent acp" },
        [...installed, agent("acp", false)],
        nothing,
      ),
    ).toEqual({ kind: "missing", reason: "attentionAgent" });
  });

  test("names the dot of the console for each kind", () => {
    expect(attentionDot("missing")).toBe("dot-error");
    expect(attentionDot("to-configure")).toBe("dot-running");
  });
});

describe("the keys of the tab row", () => {
  test("walk the tabs with the arrows, around the ends", () => {
    expect(tabForKey("general", "ArrowRight")).toBe("assistant");
    expect(tabForKey("assistant", "ArrowRight")).toBe("byok");
    expect(tabForKey("byok", "ArrowRight")).toBe("voice");
    expect(tabForKey("byok", "ArrowLeft")).toBe("assistant");
    expect(tabForKey("services", "ArrowRight")).toBe("general");
    expect(tabForKey("general", "ArrowLeft")).toBe("services");
    expect(tabForKey("voice", "ArrowDown")).toBe("agents");
    expect(tabForKey("voice", "ArrowUp")).toBe("byok");
  });

  test("jump to the first and the last tab, and leave the other keys alone", () => {
    expect(tabForKey("mac", "Home")).toBe("general");
    expect(tabForKey("mac", "End")).toBe("services");
    for (const key of ["Enter", " ", "Tab", "a", "Escape"]) {
      expect(tabForKey("mac", key)).toBeNull();
    }
  });

  test("cover the ten tabs in the order the reader comes to them", () => {
    expect([...SETTINGS_TABS]).toEqual([
      "general",
      "assistant",
      "byok",
      "voice",
      "agents",
      "skills",
      "projects",
      "mac",
      "messages",
      "services",
    ]);
  });
});

describe("the words of the settings page", () => {
  test("have the same keys in both languages, and say them straight", () => {
    const fr = Object.keys(SETTINGS_STRINGS.fr).sort();
    expect(Object.keys(SETTINGS_STRINGS.en).sort()).toEqual(fr);
    for (const lang of ["fr", "en"] as const) {
      for (const text of Object.values(SETTINGS_STRINGS[lang])) {
        expect(text.length).toBeGreaterThan(0);
        expect(text).not.toContain(EM_DASH);
        expect(text).not.toContain(CURLY_APOSTROPHE);
        expect(text.trim()).toBe(text);
      }
    }
  });

  test("address the reader as tu, in French", () => {
    for (const text of Object.values(SETTINGS_STRINGS.fr)) {
      expect(text).not.toMatch(/\b(vous|votre|vos)\b/);
    }
    expect(SETTINGS_STRINGS.fr.keyKeptDesc).toContain("Laisse le champ vide");
  });

  test("say how the page saves, under the title of the view", () => {
    expect(tr("fr", "settingsApplyAtOnce")).toBe("Chaque réglage s'applique dès que tu le changes.");
    expect(tr("en", "settingsApplyAtOnce")).toBe("Each setting applies as soon as you change it.");
    expect(headSubtitle({ kind: "settings" }, translator("fr"))).toBe(
      "Chaque réglage s'applique dès que tu le changes.",
    );
    expect(headSubtitle({ kind: "settings" }, translator("en"))).toBe(
      "Each setting applies as soon as you change it.",
    );
  });
});

describe("the way to the settings", () => {
  test("gives the key of the settings one handler alone, which opens the section of the Simple shell", () => {
    // Two handlers on that key lose the second: the first redraws the page between the two
    // listeners, and the Simple shell then keeps its section. Seen on the demo daemon.
    const uiRoot = new URL("..", import.meta.url).pathname;
    const app = readFileSync(join(uiRoot, "src/App.tsx"), "utf8");
    const shell = readFileSync(join(uiRoot, "src/components/SimpleWorkspace.tsx"), "utf8");
    expect(app.match(/e\.key === ","/g)).toHaveLength(1);
    expect(shell).not.toContain('e.key === ","');
    // The handler of App opens the section of the Simple shell itself.
    expect(app).toMatch(/setSimpleSection\("settings"\)/);
  });

  test("the rail lights its entry while the view is open, and has none when the shell gives none", () => {
    const rail = (extra: Record<string, unknown>): string =>
      renderToStaticMarkup(
        createElement(
          LangProvider,
          { lang: "fr" },
          createElement(ConsoleRail, {
            projectGroups: [],
            selectedProjectKey: null,
            lang: "fr",
            onSelectProject: () => undefined,
            onOpenNewSession: () => undefined,
            ...extra,
          }),
        ),
      );
    expect(rail({ onSelectSettings: () => undefined, settingsActive: true })).toMatch(
      /<button type="button" class="rail-btn is-on" title="Réglages" aria-label="Réglages" aria-pressed="true"/,
    );
    expect(rail({ onSelectSettings: () => undefined, settingsActive: false })).toMatch(
      /<button type="button" class="rail-btn" title="Réglages" aria-label="Réglages" aria-pressed="false"/,
    );
    expect(rail({})).not.toContain("Réglages");
  });

  test("the Simple workspace opens the settings as its last section, under the same sentence", () => {
    const workspace = (section: string): string =>
      renderToStaticMarkup(
        createElement(
          LangProvider,
          { lang: "fr" },
          createElement(SimpleWorkspace, {
            lang: "fr",
            settings: { ...DEFAULT_SETTINGS, experienceMode: "simple" },
            slimeState: buildSlimeState({ voiceState: "idle", sessions: [], approvals: [] }),
            projects: [],
            sessions: [],
            approvals: [],
            missions: [],
            jarvisMessages: [],
            schedules: [],
            computerUseSteps: [],
            pendingProposal: null,
            usageReport: null,
            sendingJarvis: false,
            resumingMissions: {},
            section,
            selectedSessionId: null,
            tasksContent: null,
            usageContent: null,
            memoryContent: null,
            settingsContent: createElement("div", null, "SettingsSlot"),
            sessionContent: null,
            onChangeSection: () => undefined,
            onChangeMode: () => undefined,
            onToggleLanguage: () => undefined,
            onSendJarvis: async () => undefined,
            onDecideProposal: async () => undefined,
            onResolveApproval: async () => undefined,
            onOpenSession: () => undefined,
            onBackFromSession: () => undefined,
            onCancelSession: async () => undefined,
            onRetrySession: async () => undefined,
            onStopMission: async () => undefined,
            onResumeMission: async () => undefined,
          }),
        ),
      );
    const open = workspace("settings");
    expect(open).toContain("nod-section-settings");
    expect(open).toContain("SettingsSlot");
    expect(open).toContain("Chaque réglage s&#x27;applique dès que tu le changes.");
    expect(open).toMatch(/class="nod-nav-btn is-on" aria-current="page"[^>]*>(?:(?!<\/button>)[\s\S])*<span>Réglages<\/span>/);
    const chat = workspace("chat");
    expect(chat).not.toContain("SettingsSlot");
    expect(chat).not.toContain("nod-section-settings");
    // The entry stays in view at rest, lit or not.
    expect(chat.match(/<span>Réglages<\/span>/g)).toHaveLength(1);
  });
});

describe("settings page and the key of the assistant", () => {
  test("offers the key field, and its button, for the providers that need a key", () => {
    for (const jarvisProvider of ["auto", "anthropic", "openai", "openai-compatible"] as const) {
      const html = render("assistant", { settings: { jarvisProvider } });
      expect(html).toContain('id="set-assistant-key"');
      expect(html).toContain('type="password"');
      // Rendered once, the apostrophe of the label comes as an HTML entity.
      expect(html).toContain("Clé API de l&#x27;assistant");
      // The button is there from the start, and waits for something to be typed.
      expect(html).toMatch(/<button[^>]*type="button"[^>]*disabled=""[^>]*>Enregistrer<\/button>/);
    }
  });

  test("hides the field for the command router and the local agent, which need no key", () => {
    for (const jarvisProvider of ["deterministic", "local-cli"] as const) {
      const html = render("assistant", { settings: { jarvisProvider } });
      expect(html).not.toContain('id="set-assistant-key"');
      expect(html).not.toContain("Clé API de l&#x27;assistant");
    }
  });

  test("writes the model settings and the key sentences with their accents", () => {
    expect(tr("fr", "modelPreset")).toBe("Modèle");
    expect(tr("fr", "customModel")).toBe("Modèle personnalisé…");
    expect(tr("fr", "customModelPlaceholder")).toBe("Identifiant exact du modèle");
    expect(tr("fr", "cliDefaultModel")).toBe("Par défaut du CLI");
    expect(tr("fr", "agentModelsSection")).toBe("Modèles par agent");
    expect(tr("fr", "sessionModelLabel")).toBe("Modèle (facultatif)");
    expect(tr("fr", "deterministicHint")).toBe("Routeur de commandes local instantané, sans appel de modèle.");
    expect(tr("fr", "cuaStepsCount", { n: 3 })).toBe("3 étape(s) récentes");
    expect(tr("fr", "assistantKeyLabel")).toBe("Clé API de l'assistant");
    expect(tr("fr", "envKeyDetected")).toBe("Clé API détectée dans l'environnement");
    expect(tr("fr", "checkPermissions")).toBe("Vérifier");
    expect(tr("fr", "cuaLiveTitle")).toBe("Activité Computer Use");
  });

  test("keeps the memory of the assistant in the tab of the assistant, on by default", () => {
    const html = render("assistant");
    expect(html).toContain("Mémoire de l&#x27;assistant");
    expect(html).toMatch(/<input[^>]*id="set-memory"[^>]*type="checkbox"[^>]*checked=""/);
    // The commands of the section are there from the start, not revealed on hover.
    expect(html).toContain("Retenir un fait à la main");
    expect(html).toContain("Oublier la conversation");
    expect(html).toContain("Tout oublier");
    expect(render("general")).not.toContain("Mémoire de l&#x27;assistant");
  });
});

describe("settings page and the memory of the assistant", () => {
  const noop = async () => undefined;

  function renderMemory(memory: AssistantMemoryPayload | null, enabled = true): string {
    const section: ReactElement = createElement(AssistantMemorySection, {
      memory,
      enabled,
      onToggle: () => undefined,
      onAdd: noop,
      onForget: noop,
      onForgetAll: noop,
      onForgetConversation: noop,
    });
    return renderToStaticMarkup(createElement(LangProvider, { lang: "fr" }, section));
  }

  const kept: AssistantMemoryPayload = {
    enabled: true,
    facts: [
      {
        id: "f1",
        text: "The user lives in Rennes",
        source: "auto",
        createdAt: "2026-12-13T10:00:00.000Z",
        updatedAt: "2026-12-13T10:00:00.000Z",
      },
      {
        id: "f2",
        text: "The user has a Mac",
        source: "user",
        createdAt: "2026-12-13T11:00:00.000Z",
        updatedAt: "2026-12-13T11:00:00.000Z",
      },
    ],
    conversationMessages: 6,
  };

  test("shows what is kept: each fact, where it comes from, and the size of the conversation", () => {
    const html = renderMemory(kept);
    expect(html).toContain("The user lives in Rennes");
    expect(html).toContain("The user has a Mac");
    // Only a fact written by hand says so.
    expect(html.match(/écrit à la main/g)?.length).toBe(1);
    expect(html).toContain("2 fait(s) retenu(s), 6 message(s) dans la conversation");
    // Every fact has its own button, readable at rest, on the row of the fact.
    expect(html.match(/<button[^>]*>Oublier<\/button>/g)?.length).toBe(2);
    expect(html.match(/<li class="set-row"/g)).toHaveLength(2);
    expect(html).toContain('role="list"');
    // No box around the facts: the hairline separates them.
    expect(html).not.toContain("memory-facts");
  });

  test("says so when nothing is kept yet, and waits then before forgetting", () => {
    const html = renderMemory({ ...kept, facts: [], conversationMessages: 0 });
    expect(html).toContain("Rien de retenu pour l&#x27;instant.");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Oublier la conversation<\/button>/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Tout oublier<\/button>/);
  });

  test("dates each fact: the day it was learned, and the day it was last said again", () => {
    // Read on 1 September, said again on 14 December; the other written by hand on 13 December.
    const html = renderMemory({
      ...kept,
      facts: [
        { ...kept.facts[0]!, createdAt: "2026-09-01T12:00:00.000Z", updatedAt: "2026-12-14T12:00:00.000Z" },
        kept.facts[1]!,
      ],
    });
    expect(html).toMatch(/su depuis le 1 sept\. 2026/);
    expect(html).toMatch(/revu le 14 d[ée]c\. 2026/);
    // A fact written by hand was never read again: it has its first day only.
    expect(html).toMatch(/su depuis le 13 d[ée]c\. 2026/);
    expect(html.match(/revu le/g)?.length).toBe(1);
  });

  test("keeps a fact by hand through its button, which waits for a text", () => {
    const html = renderMemory(kept);
    expect(html).toContain('id="set-memory-fact"');
    // Not a submit: nothing in the settings is sent as a form.
    expect(html).toMatch(/<button[^>]*type="button"[^>]*disabled=""[^>]*>Retenir<\/button>/);
    expect(html).not.toMatch(/<button[^>]*type="submit"[^>]*>Retenir<\/button>/);
    expect(html).not.toContain("<form");
  });

  test("follows the switch of the memory and says what it does", () => {
    const off = renderMemory(kept, false);
    expect(off).not.toMatch(/id="set-memory"[^>]*checked=""/);
    // What is kept stays readable and forgettable with the memory off.
    expect(off).toContain("The user lives in Rennes");
    expect(off).toContain("Oublier");
  });

  test("writes its sentences with their accents, in both languages", () => {
    expect(tr("fr", "memorySection")).toBe("Mémoire de l'assistant");
    expect(tr("fr", "memoryEnabled")).toBe("Retenir la conversation et ce que l'assistant apprend");
    expect(tr("fr", "memoryEmpty")).toBe("Rien de retenu pour l'instant.");
    expect(tr("fr", "memoryForgetConversation")).toBe("Oublier la conversation");
    expect(tr("fr", "memoryForgetAll")).toBe("Tout oublier");
    expect(tr("fr", "memoryConfirm")).toBe("Confirmer ?");
    expect(tr("fr", "memorySummary", { facts: 2, messages: 6 })).toBe(
      "2 fait(s) retenu(s), 6 message(s) dans la conversation",
    );
    expect(tr("en", "memorySection")).toBe("Assistant memory");
    expect(tr("en", "memorySummary", { facts: 1, messages: 0 })).toBe(
      "1 fact(s) kept, 0 message(s) in the conversation",
    );
    expect(tr("en", "memoryForgetAll")).toBe("Forget everything");
    expect(tr("fr", "memoryFactSince", { date: "13 déc. 2026" })).toBe("su depuis le 13 déc. 2026");
    expect(tr("fr", "memoryFactSeen", { date: "14 déc. 2026" })).toBe("revu le 14 déc. 2026");
    expect(tr("en", "memoryFactSince", { date: "13 Dec 2026" })).toBe("known since 13 Dec 2026");
    expect(tr("en", "memoryFactSeen", { date: "14 Dec 2026" })).toBe("seen again 14 Dec 2026");
  });
});

describe("settings page and the choice of the skills", () => {
  const skill: BaseSkill = {
    name: "security-review",
    description: "Security review of a diff.",
    source: "ecc",
    dir: "/base/security-review",
    file: "/base/security-review/SKILL.md",
    hasScripts: false,
  };

  function renderWithBase(settings: Partial<ThinnySettings> = {}): string {
    return render("skills", { settings, skillBase: [skill] });
  }

  test("offers to let the model of the assistant choose the skills, on by default", () => {
    const html = renderWithBase();
    expect(html).toContain("Laisser le modèle de l&#x27;assistant choisir les compétences");
    expect(html).toMatch(/<input[^>]*id="set-skill-model-choice"[^>]*type="checkbox"[^>]*checked=""/);
    // Off in the settings: the box shows it, and the command stays in view.
    const off = renderWithBase({ skillModelChoice: false });
    expect(off).toContain('id="set-skill-model-choice"');
    expect(off).not.toMatch(/id="set-skill-model-choice"[^>]*checked=""/);
    expect(tr("en", "skillModelChoice")).toBe(
      "Let the model of the assistant choose the skills among those the order calls for",
    );
  });
});

describe("settings page and the channels", () => {
  test("gives Telegram, Outlook and WhatsApp their rows in the tab Messages", () => {
    const html = render("messages");
    expect(html).toContain("Telegram");
    expect(html).toContain("Outlook (Microsoft Graph)");
    expect(html).toContain("WhatsApp");
    expect(html).toContain('id="set-telegram-token"');
    expect(html).toContain('id="set-telegram-recaps"');
    expect(html).toContain('id="set-outlook-client-id"');
    expect(html).toContain('id="set-whatsapp-key"');
  });

  test("keeps Computer Use in its own tab", () => {
    expect(render("messages")).not.toContain("Computer Use (macOS)");
    expect(render("mac")).toContain("Computer Use (macOS)");
  });
});
