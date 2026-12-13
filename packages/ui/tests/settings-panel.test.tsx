import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_SETTINGS,
  type AssistantMemoryPayload,
  type BaseSkill,
  type JarvisProvider,
  type ThinnySettings,
} from "@thinnytt/shared";
import { AssistantMemorySection } from "../src/components/AssistantMemorySection";
import { ConnectorsSection } from "../src/components/ConnectorsSection";
import { SettingsPanel } from "../src/components/SettingsPanel";
import type { OutlookStatusPayload, TelegramStatusPayload } from "../src/api";
import { LangProvider, tr } from "../src/i18n";

// Rendered once, without a browser: the states that depend on an answer of the daemon are not seen here.
function render(provider: JarvisProvider): string {
  const settings: ThinnySettings = { ...DEFAULT_SETTINGS, jarvisProvider: provider };
  const panel: ReactElement = createElement(SettingsPanel, {
    settings,
    agents: [],
    onClose: () => undefined,
    onSave: async () => undefined,
  });
  return renderToStaticMarkup(createElement(LangProvider, { lang: "fr" }, panel));
}

describe("settings panel and the key of the assistant", () => {
  test("offers the key field, and its button, for the providers that need a key", () => {
    for (const provider of ["auto", "anthropic", "openai", "openai-compatible"] as const) {
      const html = render(provider);
      expect(html).toContain('id="set-assistant-key"');
      expect(html).toContain('type="password"');
      // Rendered once, the apostrophe of the label comes as an HTML entity.
      expect(html).toContain("Clé API de l&#x27;assistant");
      // The button is there from the start, and waits for something to be typed.
      expect(html).toMatch(/<button[^>]*type="button"[^>]*disabled=""[^>]*>Enregistrer<\/button>/);
    }
  });

  test("hides the field for the command router and the local agent, which need no key", () => {
    for (const provider of ["deterministic", "local-cli"] as const) {
      const html = render(provider);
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
});

describe("settings panel and the memory of the assistant", () => {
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

  test("the panel offers the memory of the assistant, on by default", () => {
    const html = render("auto");
    expect(html).toContain("Mémoire de l&#x27;assistant");
    expect(html).toMatch(/<input[^>]*id="set-memory"[^>]*type="checkbox"[^>]*checked=""/);
    // The commands of the section are there from the start, not revealed on hover.
    expect(html).toContain("Retenir un fait à la main");
    expect(html).toContain("Oublier la conversation");
    expect(html).toContain("Tout oublier");
  });

  test("shows what is kept: each fact, where it comes from, and the size of the conversation", () => {
    const html = renderMemory(kept);
    expect(html).toContain("The user lives in Rennes");
    expect(html).toContain("The user has a Mac");
    // Only a fact written by hand says so.
    expect(html.match(/écrit à la main/g)?.length).toBe(1);
    expect(html).toContain("2 fait(s) retenu(s), 6 message(s) dans la conversation");
    // Every fact has its own button, readable at rest.
    expect(html.match(/<button[^>]*>Oublier<\/button>/g)?.length).toBe(2);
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
    // Not a submit: the section sits inside the form of the settings, which it must not save.
    expect(html).toMatch(/<button[^>]*type="button"[^>]*disabled=""[^>]*>Retenir<\/button>/);
    expect(html).not.toMatch(/<button[^>]*type="submit"[^>]*>Retenir<\/button>/);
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

describe("settings panel and the choice of the skills", () => {
  const skill: BaseSkill = {
    name: "security-review",
    description: "Security review of a diff.",
    source: "ecc",
    dir: "/base/security-review",
    file: "/base/security-review/SKILL.md",
    hasScripts: false,
  };

  function renderWithBase(settings: Partial<ThinnySettings> = {}): string {
    const panel: ReactElement = createElement(SettingsPanel, {
      settings: { ...DEFAULT_SETTINGS, ...settings },
      agents: [],
      skillBase: [skill],
      onClose: () => undefined,
      onSave: async () => undefined,
    });
    return renderToStaticMarkup(createElement(LangProvider, { lang: "fr" }, panel));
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

describe("settings panel and the Telegram and Outlook connectors", () => {
  const noop = async () => undefined;

  function renderConnectors(
    telegram: TelegramStatusPayload | null,
    outlook: OutlookStatusPayload | null,
    telegramRecaps = false,
  ): string {
    const el: ReactElement = createElement(ConnectorsSection, {
      telegram,
      telegramRecaps,
      onToggleTelegramRecaps: () => undefined,
      onSaveTelegramToken: noop,
      onClearTelegramToken: noop,
      onAllowTelegramChat: noop,
      onRemoveTelegramChat: noop,
      outlook,
      onSaveOutlookClientId: noop,
      onClearOutlookClientId: noop,
      onStartOutlookSignIn: noop,
      onDisconnectOutlook: noop,
      onRefreshOutlook: noop,
    });
    return renderToStaticMarkup(createElement(LangProvider, { lang: "fr" }, el));
  }

  test("the panel shows Telegram and Outlook sections alongside Computer Use", () => {
    const html = render("auto");
    expect(html).toContain("Computer Use (macOS)");
    expect(html).toContain("Telegram");
    expect(html).toContain("Outlook (Microsoft Graph)");
    expect(html).toContain('id="set-telegram-token"');
    expect(html).toContain('id="set-telegram-recaps"');
    expect(html).toContain('id="set-outlook-client-id"');
  });

  test("renders Telegram connected status, allowed chats, pending unknown chats, and recaps toggle", () => {
    const html = renderConnectors(
      {
        tokenSaved: true,
        tokenFromEnv: false,
        connected: true,
        bot: { id: 77, name: "ThinnyBot" },
        polling: true,
        recaps: true,
        chats: [42],
        unknown: [{ id: 999, name: "Visiteur", at: "2026-12-13T10:00:00.000Z" }],
        lastError: null,
      },
      null,
      true,
    );
    expect(html).toContain("Connecté : ThinnyBot");
    expect(html).toContain("Effacer le jeton");
    expect(html).toMatch(/<input[^>]*id="set-telegram-recaps"[^>]*checked=""/);
    expect(html).toContain(">42<");
    expect(html).toContain("Retirer");
    expect(html).toContain("Visiteur (999)");
    expect(html).toContain("Autoriser");
  });

  test("renders Outlook device code prompt and setup guide, keeping Computer Use note clear", () => {
    const html = renderConnectors(null, {
      clientIdSaved: true,
      clientIdFromEnv: false,
      connected: false,
      signingIn: true,
      devicePrompt: {
        userCode: "ABCD-EFGH",
        verificationUri: "https://microsoft.com/devicelogin",
        message: "Open https://microsoft.com/devicelogin",
        expiresAt: "2026-12-13T10:15:00.000Z",
      },
      lastError: null,
    });
    expect(html).toContain("en plus de Computer Use");
    expect(html).toContain("Connexion en attente dans le navigateur");
    expect(html).toContain("ABCD-EFGH");
    expect(html).toContain("https://microsoft.com/devicelogin");
    expect(html).toContain("Ouvrir la page Microsoft");
    expect(html).toContain("Comment créer l&#x27;identifiant Microsoft (2 min)");
    expect(tr("en", "outlookSection")).toBe("Outlook (Microsoft Graph)");
    expect(tr("en", "telegramRecapsLabel")).toBe("Send scheduled task recaps on Telegram");
  });
});
