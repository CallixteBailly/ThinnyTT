import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_SETTINGS,
  type AssistantMemoryPayload,
  type JarvisProvider,
  type ThinnySettings,
} from "@thinnytt/shared";
import { AssistantMemorySection } from "../src/components/AssistantMemorySection";
import { SettingsPanel } from "../src/components/SettingsPanel";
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
  });
});
