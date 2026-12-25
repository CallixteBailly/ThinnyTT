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

/** The column of the pages alone: its search and its buttons, and nothing of the panes. */
function column(html: string): string {
  const found = html.match(/<nav class="settings-tabs[^"]*"[^>]*>[\s\S]*?<\/nav>/);
  if (!found) throw new Error("The page has no column of pages");
  return found[0];
}

/** The pane of a page alone, without the column and the other panes. */
function pane(html: string, tab: SettingsTab): string {
  const start = html.indexOf(`<section id="settings-pane-${tab}"`);
  const end = html.indexOf('<section id="settings-pane-', start + 1);
  return html.slice(start, end > start ? end : undefined);
}

function translator(lang: UiLang): Translate {
  return (key: TKey, vars?: Record<string, string | number>) => tr(lang, key, vars);
}

// What each page shows first is read in settings-pages.test.tsx, the column and its search in
// settings-nav.test.tsx.

describe("the settings page", () => {
  test("is a view with one page per job, not a box with a save button", () => {
    for (const tab of SETTINGS_TABS) {
      const html = render(tab);
      // A column of pages, as T3 Code and Paseo have theirs: not a row of tabs.
      expect(column(html).match(/<button /g)).toHaveLength(SETTINGS_TABS.length);
      if (tab === "marketplace") {
        expect(html.match(/<form class="mk-actions"/g)).toHaveLength(2);
      } else {
        expect(html).not.toContain("<form");
        expect(html).not.toContain('type="submit"');
      }
      expect(html).not.toContain("modal");
      expect(html).not.toContain('role="tablist"');
    }
  });

  test("is written in both languages", () => {
    const english = column(render("general", { lang: "en" }));
    expect(english).toContain('aria-label="Settings pages"');
    for (const word of [
      "General",
      "Readiness",
      "Appearance",
      "Voice",
      "Notifications",
      "Providers",
      "Assistant",
      "Agents",
      "Skills",
      "Inventory",
      "Marketplace",
      "Automations",
      "Projects",
      "Plugins",
      "Mac control",
      "Browser",
      "Secrets",
      "Devices",
      "Usage",
    ]) {
      expect(english).toContain(`<span>${word}</span>`);
    }
    expect(render("voice", { lang: "en" })).toContain("Option+Space");
    expect(render("voice")).toContain("Option+Espace");
  });

  test("claims nothing before the daemon answered: no dot, no state, no empty list", () => {
    for (const tab of SETTINGS_TABS) expect(column(render(tab))).not.toContain('class="dot');
    for (const tab of ["plugins", "notifications"] as const) {
      const page = pane(render(tab), tab);
      for (const word of ["Non configur", "Non connect", "Aucun outil prêté", "Pas encore de passage"]) {
        expect(page).not.toContain(word);
      }
    }
    expect(pane(render("notifications"), "notifications")).not.toContain("Aucune conversation autorisée");
    // The two permissions of Computer Use are being read: the page says that, and only that.
    expect(pane(render("mac"), "mac").match(/Lecture en cours…/g)).toHaveLength(2);
    // The isolated browser, on its own page now, says nothing before the daemon answered.
    expect(pane(render("browser"), "browser")).not.toContain("Lecture en cours");
    for (const tab of ["mac", "browser", "vault"] as const) {
      const page = pane(render(tab), tab);
      for (const word of ["Aucune session ouverte", "Aucune entrée", "Aucun Chromium trouvé"]) {
        expect(page).not.toContain(word);
      }
    }
  });
});

describe("what a tab holds that waits for the reader", () => {
  const nothing: SettingsStatus = { catalog: null, assistantKeySaved: false, computerUse: null };

  test("wears the red dot where a key or an agent is missing, the yellow one where a permission waits", () => {
    const key = column(render("general", { status: { catalog: catalog() } }));
    // The key of the assistant sits on the page of the providers, with the keys of the routing.
    expect(key).toMatch(
      /<button id="settings-tab-providers" type="button" class="settings-tab" tabindex="-1"[^>]*><i class="dot dot-error" aria-hidden="true"><\/i>/,
    );
    // The dot is read with its word: the reason is the tooltip of the page and its hidden name.
    expect(key).toContain(' title="clé API de l&#x27;assistant manquante"');
    expect(key).toContain(
      '<button id="settings-tab-assistant" type="button" class="settings-tab" tabindex="-1"><span>Assistant</span></button>',
    );
    expect(key).toContain("clé API de l&#x27;assistant manquante");
    expect(key.match(/class="dot /g)).toHaveLength(1);

    const permission = column(
      render("general", { status: { computerUse: computerUse({ screenRecording: false }) } }),
    );
    expect(permission).toMatch(/id="settings-tab-mac"[^>]*><i class="dot dot-running" aria-hidden="true"/);
    expect(permission).toContain("autorisation macOS requise");
    expect(permission.match(/class="dot /g)).toHaveLength(1);

    // Claude Code is the agent of a new session here, and it is not on this Mac.
    const missingAgent = column(
      render("general", {
        settings: { defaultAgent: "claude" },
        agents: [agent("zcode"), agent("hermes"), agent("claude", false)],
      }),
    );
    expect(missingAgent).toMatch(/id="settings-tab-agents"[^>]*><i class="dot dot-error" aria-hidden="true"/);
    expect(missingAgent).toContain("agent introuvable");
    expect(missingAgent.match(/class="dot /g)).toHaveLength(1);

    // The agent built into ThinnyTT is the one of a new session by default: a Mac without Claude
    // Code waits for nothing.
    const builtIn = column(render("general", { agents: [agent("zcode"), agent("hermes"), agent("claude", false)] }));
    expect(builtIn).not.toContain('class="dot ');

    const fine = column(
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
    // A tab that waits for nothing carries no tooltip: the tooltip names a reason, nothing else.
    expect(fine).not.toContain("title=");
  });

  test("says so in English too, to assistive technology alone", () => {
    const row = column(render("general", { lang: "en", status: { catalog: catalog() } }));
    expect(row).toMatch(/id="settings-tab-providers"[^>]*><i class="dot dot-error" aria-hidden="true"\/?/);
    expect(row).toContain('class="vh">assistant API key missing</span>');
  });

  test("claims nothing before the daemon answered", () => {
    for (const tab of SETTINGS_TABS) {
      expect(tabAttention(tab, DEFAULT_SETTINGS, [agent("claude")], nothing)).toBeNull();
    }
  });

  test("the providers wear it when the model of the assistant has no key, never for the two local providers", () => {
    const withKey: SettingsStatus = {
      catalog: catalog({ assistantKeySaved: true }),
      assistantKeySaved: true,
      computerUse: null,
      byok: null,
    };
    const envKeys = (configuredEnvKeys: ModelsCatalogPayload["configuredEnvKeys"]): SettingsStatus => ({
      ...nothing,
      catalog: catalog({ configuredEnvKeys }),
    });
    const missing = { kind: "missing", reason: "attentionKey" } as const;
    for (const assistantProvider of ["auto", "anthropic", "openai", "openai-compatible"] as const) {
      const settings = { ...DEFAULT_SETTINGS, assistantProvider };
      expect(tabAttention("providers", settings, [], { ...nothing, catalog: catalog() })).toEqual(missing);
      expect(tabAttention("providers", settings, [], withKey)).toBeNull();
    }
    // Each provider stands on its own key in the environment.
    expect(tabAttention("providers", { ...DEFAULT_SETTINGS, assistantProvider: "openai-compatible" }, [], envKeys({ anthropic: false, openai: false, openaiCompatible: true }))).toBeNull();
    expect(tabAttention("providers", { ...DEFAULT_SETTINGS, assistantProvider: "anthropic" }, [], envKeys({ anthropic: false, openai: true, openaiCompatible: true }))).toEqual(missing);
    // The provider "auto" stands on the Anthropic key or on the one of the compatible endpoint.
    expect(tabAttention("providers", DEFAULT_SETTINGS, [], envKeys({ anthropic: false, openai: false, openaiCompatible: true }))).toBeNull();
    expect(tabAttention("providers", DEFAULT_SETTINGS, [], envKeys({ anthropic: true, openai: false, openaiCompatible: false }))).toBeNull();
    expect(tabAttention("providers", DEFAULT_SETTINGS, [], envKeys({ anthropic: false, openai: true, openaiCompatible: false }))).toEqual(missing);
    for (const assistantProvider of ["deterministic", "local-cli"] as const) {
      const settings = { ...DEFAULT_SETTINGS, assistantProvider };
      expect(tabAttention("providers", settings, [], { ...nothing, catalog: catalog() })).toBeNull();
    }
    // The page of the assistant, which no longer holds the model, wears no dot for the key.
    expect(tabAttention("assistant", DEFAULT_SETTINGS, [], { ...nothing, catalog: catalog() })).toBeNull();
  });

  test("the providers wear it too while BYOK is asked for and no key answers it", () => {
    const answered = (anyKeyConfigured: boolean): SettingsStatus => ({
      ...nothing,
      byok: { providers: [], customBaseUrl: "", anyKeyConfigured },
    });
    const expected = { kind: "missing", reason: "attentionByok" } as const;
    const on = { ...DEFAULT_SETTINGS, byokEnabled: true };
    expect(tabAttention("providers", on, [], answered(false))).toEqual(expected);
    expect(tabAttention("providers", on, [], answered(true))).toBeNull();
    // BYOK off, or an answer that did not come: nothing waits.
    expect(tabAttention("providers", DEFAULT_SETTINGS, [], answered(false))).toBeNull();
    expect(tabAttention("providers", on, [], nothing)).toBeNull();
    // The key of the assistant comes first.
    const both = { ...answered(false), catalog: catalog() };
    expect(tabAttention("providers", DEFAULT_SETTINGS, [], both)).toEqual({ kind: "missing", reason: "attentionKey" });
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
    // Claude Code is the agent of a new session when it is chosen, and it is not on this Mac.
    const claude = { ...DEFAULT_SETTINGS, defaultAgent: "claude" as const };
    expect(tabAttention("agents", claude, [agent("zcode"), agent("hermes"), agent("claude", false)], nothing)).toEqual({
      kind: "missing",
      reason: "attentionAgent",
    });
    // The agent built into ThinnyTT is the one of a new session by default: it is always there.
    expect(DEFAULT_SETTINGS.defaultAgent).toBe("thinny");
    expect(tabAttention("agents", DEFAULT_SETTINGS, [agent("thinny"), agent("claude", false)], nothing)).toBeNull();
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

// The keys of the column are read in settings-nav.test.tsx.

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

  test("say what the switch of confirmation waits for, in both languages", () => {
    // The switch of Computer Use commands two rules: what the decider judges risky (the
    // assistant and the sessions of the other tools), and each action of the built-in agent
    // on the screen. A refusal is never run.
    expect(SETTINGS_STRINGS.fr.requireApprovalDesc).toBe(
      "Les actions jug\u00e9es risqu\u00e9es (envoi, suppression, paiement, identifiant) attendent ton accord, et chaque action de l'agent int\u00e9gr\u00e9 sur l'\u00e9cran aussi (ouvrir, cliquer, d\u00e9placer, d\u00e9filer, taper, appuyer sur une touche). Un refus n'est jamais ex\u00e9cut\u00e9.",
    );
    expect(SETTINGS_STRINGS.en.requireApprovalDesc).toBe(
      "Actions judged risky (send, delete, payment, sign-in) wait for your agreement, and so does each action on the screen of the built-in agent (open, click, move, scroll, type, press a key). A refusal is never run.",
    );
    // The name of the switch does not move.
    expect(tr("fr", "computerUseRequireApproval")).toBe("Demander confirmation avant les actions interactives");
    expect(tr("en", "computerUseRequireApproval")).toBe("Require confirmation before interactive actions");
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
            assistantMessages: [],
            schedules: [],
            computerUseSteps: [],
            pendingProposal: null,
            usageReport: null,
            sendingAssistant: false,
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
            onSendAssistant: async () => undefined,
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
  test("offers the key field, and its button, on the page of the providers, for the providers that need a key", () => {
    for (const assistantProvider of ["auto", "anthropic", "openai", "openai-compatible"] as const) {
      const html = render("providers", { settings: { assistantProvider } });
      expect(html).toContain('id="set-assistant-key"');
      expect(html).toContain('type="password"');
      // Rendered once, the apostrophe of the label comes as an HTML entity.
      expect(html).toContain("Clé API de l&#x27;assistant");
      // The button is there from the start, and waits for something to be typed.
      expect(html).toMatch(/<button[^>]*type="button"[^>]*disabled=""[^>]*>Enregistrer<\/button>/);
      // The page of the assistant keeps the name and the behaviour, not the model.
      const assistant = pane(render("assistant", { settings: { assistantProvider } }), "assistant");
      expect(assistant).toContain('id="set-assistant-name"');
      expect(assistant).not.toContain('id="set-provider"');
    }
  });

  test("hides the field for the command router and the local agent, which need no key", () => {
    for (const assistantProvider of ["deterministic", "local-cli"] as const) {
      const html = render("providers", { settings: { assistantProvider } });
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
    expect(tr("fr", "cuaStepsCountMany", { n: 3 })).toBe("3 étapes récentes");
    expect(tr("fr", "cuaStepsCountOne")).toBe("1 étape récente");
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
    expect(html).toContain("2 faits retenus, 6 messages dans la conversation");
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
    expect(tr("fr", "memoryFactMany", { n: 2 })).toBe("2 faits retenus");
    expect(tr("fr", "memoryFactOne")).toBe("1 fait retenu");
    expect(tr("fr", "memoryMessageMany", { n: 6 })).toBe("6 messages");
    expect(tr("fr", "memorySummaryTail")).toBe(" dans la conversation");
    expect(tr("en", "memorySection")).toBe("Assistant memory");
    expect(tr("en", "memoryFactOne")).toBe("1 fact kept");
    expect(tr("en", "memoryMessageMany", { n: 0 })).toBe("0 messages");
    expect(tr("en", "memorySummaryTail")).toBe(" in the conversation");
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
  test("gives Telegram and WhatsApp their rows in the page Notifications, and Outlook its own in Plugins", () => {
    const notifications = pane(render("notifications"), "notifications");
    expect(notifications).toContain("Telegram");
    expect(notifications).toContain("WhatsApp");
    expect(notifications).toContain('id="set-telegram-token"');
    expect(notifications).toContain('id="set-telegram-recaps"');
    expect(notifications).toContain('id="set-whatsapp-key"');
    expect(notifications).not.toContain('id="set-outlook-client-id"');
    const plugins = pane(render("plugins"), "plugins");
    expect(plugins).toContain("Outlook (Microsoft Graph)");
    expect(plugins).toContain('id="set-outlook-client-id"');
    expect(plugins).toContain('id="set-automatic-preparation"');
    expect(plugins).not.toContain("Telegram");
    expect(plugins).not.toContain("WhatsApp");
  });

  test("keeps Computer Use in its own page, without the browser and the passwords", () => {
    expect(render("notifications")).not.toContain("Computer Use (macOS)");
    const mac = pane(render("mac"), "mac");
    expect(mac).toContain("Computer Use (macOS)");
    expect(mac).not.toContain("Navigateur isolé");
    expect(mac).not.toContain("Coffre-fort");
  });
});

describe("settings page and the agents detected", () => {
  test("says built into the daemon for an agent installed without a binary, and keeps the word of absence for the others", () => {
    // The built-in agent is its own program: installed, no path, and that is no defect.
    const page = pane(
      render("agents", { agents: [{ ...agent("thinny"), binaryPath: null }, agent("hermes", false)] }),
      "agents",
    );
    expect(page).toContain("Intégré au démon");
    // An agent the daemon did not find keeps the word it showed before.
    expect(page).toContain("Introuvable");
    expect(page).not.toContain("Introuvable (");
    // The word exists in the language of the other page too.
    expect(SETTINGS_STRINGS.en.agentBinaryBuiltIn).toBe("Built into the daemon");
  });
});
