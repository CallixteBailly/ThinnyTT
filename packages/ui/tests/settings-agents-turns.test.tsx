import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_SETTINGS } from "@thinnytt/shared";
import { AgentsPane } from "../src/components/settings/AgentsPane";
import { SettingsProvider, type SettingsBag } from "../src/components/settings/primitives";
import { LangProvider } from "../src/i18n";

// Rendered once, without a browser: the daemon is never asked, so what shows is what shows first.
const bag: SettingsBag = {
  settings: { ...DEFAULT_SETTINGS },
  agents: [],
  change: async () => true,
  status: { catalog: null, assistantKeySaved: false, computerUse: null },
  setAssistantKeySaved: () => undefined,
  setComputerUse: () => undefined,
};

function render(lang: "fr" | "en", settings: SettingsBag["settings"] = bag.settings): string {
  const el: ReactElement = createElement(AgentsPane);
  return renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang },
      createElement(SettingsProvider, { value: { ...bag, settings } }, el),
    ),
  ).replaceAll("&#x27;", "'");
}

describe("the retry of a cut order in the settings of the agents", () => {
  test("is on by default, and says what it does and what it never does", () => {
    const html = render("fr");
    expect(html).toMatch(/id="set-auto-retry"[^>]*checked=""/);
    expect(html).toContain("Reprise d'un ordre coupé");
    expect(html).toContain("ThinnyTT relance l'ordre lui-même, une seule fois, quand la cause est passée.");
    expect(html).toContain("Jamais pour une tâche planifiée ni pour une mission.");
    // It sits with the line that ends a silent turn.
    expect(html.indexOf('id="set-turn-idle"')).toBeLessThan(html.indexOf('id="set-auto-retry"'));
    expect(html.indexOf('id="set-auto-retry"')).toBeLessThan(html.indexOf("Agents détectés"));
  });

  test("shows off when the owner switched it off", () => {
    const html = render("en", { ...DEFAULT_SETTINGS, autoRetryFailedTurns: false });
    expect(html).not.toMatch(/id="set-auto-retry"[^>]*checked=""/);
    expect(html).toContain("Retry of a cut order");
    expect(html).toContain("Never for a scheduled task or a mission.");
  });

  test("keeps the words plain: no pictograph, no em dash", () => {
    for (const lang of ["fr", "en"] as const) {
      const html = render(lang);
      expect(html).not.toMatch(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{FE0F}]/u);
      expect(html).not.toContain(String.fromCharCode(0x2014));
    }
  });
});

describe("the wake of the scheduled tasks in the settings of the agents", () => {
  test("is on by default, and says what it does and how often", () => {
    const html = render("fr");
    expect(html).toMatch(/id="set-routine-wakes"[^>]*checked=""/);
    expect(html).toContain("Relance des tâches planifiées");
    expect(html).toContain("ThinnyTT réveille la tâche pour lui demander la page de son exécution, six fois au plus.");
    expect(html).toContain("La page d'une exécution peut toujours être demandée à la main, depuis la page de la tâche.");
    // It sits right after the retry of a cut order.
    expect(html.indexOf('id="set-auto-retry"')).toBeLessThan(html.indexOf('id="set-routine-wakes"'));
    expect(html.indexOf('id="set-routine-wakes"')).toBeLessThan(html.indexOf("Agents détectés"));
  });

  test("shows off when the owner switched it off", () => {
    const html = render("en", { ...DEFAULT_SETTINGS, routineWakes: false });
    expect(html).not.toMatch(/id="set-routine-wakes"[^>]*checked=""/);
    expect(html).toContain("Wake of scheduled tasks");
    expect(html).toContain("The page of a run can always be asked for by hand, from the page of the task.");
  });
});
