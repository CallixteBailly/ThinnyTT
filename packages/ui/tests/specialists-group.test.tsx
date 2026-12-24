import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_SETTINGS,
  type SpecialistAgent,
  type SpecialistsOverview,
  type ThinnySettings,
} from "@thinnytt/shared";
import { AgentsPane } from "../src/components/settings/AgentsPane";
import { SpecialistsGroup, modelOptions } from "../src/components/settings/SpecialistsGroup";
import { SettingsProvider, type SettingsBag } from "../src/components/settings/primitives";
import { LangProvider, type UiLang } from "../src/i18n";

// Rendered without a browser: what shows is what shows first. The list is given as the daemon
// would answer it, since nothing is read at the first paint.
const EM_DASH = String.fromCharCode(0x2014);
const CURLY_APOSTROPHE = String.fromCharCode(0x2019);
const HOUR = 3600_000;

function specialist(patch: Partial<SpecialistAgent> = {}): SpecialistAgent {
  return {
    id: "sp-1",
    name: "Rédaction de mails",
    domain: "Courriels professionnels en français",
    mission: "",
    instructions: "",
    triggers: [],
    skills: ["email-drafting", "cold-email", "copy-editing"],
    runtime: null,
    model: "",
    tier: "balanced",
    state: "standby",
    runs: 12,
    failures: 0,
    costUsd: 0,
    lastRunAt: null,
    createdFrom: "",
    createdAt: "2026-12-15T10:00:00.000Z",
    updatedAt: "2026-12-15T10:00:00.000Z",
    ...patch,
  };
}

function overview(specialists: SpecialistAgent[]): SpecialistsOverview {
  return {
    specialists,
    enabled: true,
    modelChoice: true,
    models: {
      claude: ["haiku", "sonnet", "opus"],
      zcode: ["glm-5.4", "glm-4.7"],
      hermes: ["glm-5.4", "glm-5.3"],
      acp: [],
    },
  };
}

function bag(settings: Partial<ThinnySettings> = {}): SettingsBag {
  return {
    settings: { ...DEFAULT_SETTINGS, ...settings },
    agents: [],
    change: async () => true,
    status: { catalog: null, assistantKeySaved: false, computerUse: null },
    setAssistantKeySaved: () => undefined,
    setComputerUse: () => undefined,
  };
}

function renderGroup(
  list: SpecialistsOverview | null,
  lang: UiLang = "fr",
  settings: Partial<ThinnySettings> = {},
): string {
  // React writes the straight apostrophe as an entity: it is read back as the sign.
  return renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang },
      createElement(
        SettingsProvider,
        { value: bag(settings) },
        createElement(SpecialistsGroup, { overview: list }),
      ),
    ),
  ).replaceAll("&#x27;", "'");
}

describe("The group of the specialists", () => {
  test("says it is reading until the daemon answered", () => {
    expect(renderGroup(null)).toContain("Lecture en cours…");
  });

  test("says so when no specialist was written yet", () => {
    const html = renderGroup(overview([]));
    expect(html).toContain("Aucun spécialiste pour l'instant. Le premier ordre d'un domaine écrit le sien.");
    // No select, no small action on a line: nothing is there to change. The form stays closed,
    // and the button that opens it empty is there from the start.
    expect(html).not.toContain('role="combobox"');
    expect(html).not.toContain("mini-btn");
    expect(html).toContain("Nouvel agent");
  });

  test("shows a specialist on standby, with its facts, its tier and the model by tier", () => {
    const html = renderGroup(overview([specialist({ lastRunAt: new Date(Date.now() - 2 * HOUR).toISOString() })]));
    expect(html).toContain("Rédaction de mails");
    expect(html).toContain("Courriels professionnels en français");
    expect(html).toContain("En veille");
    expect(html).toContain("compétences : 3 · ordres : 12 · dernier appel : il y a 2 h");
    // No line of failures when there was none.
    expect(html).not.toContain("échecs");
    expect(html).toContain("Selon le niveau");
    expect(html).toContain(">Niveau<");
    expect(html).toContain(">Modèle<");
    expect(html).toContain(">Courant<");
    expect(html).toContain("Oublier");
    expect(html).not.toContain("Réveiller");
  });

  test("counts the failures, and leaves out the skills of one that has none", () => {
    const html = renderGroup(overview([specialist({ skills: [], runs: 3, failures: 1 })]));
    expect(html).toContain("ordres : 3 · échecs : 1 · dernier appel : jamais");
    expect(html).not.toContain("compétences");
  });

  test("names a specialist at work, and the model chosen for it by hand", () => {
    const html = renderGroup(overview([specialist({ state: "working", model: "opus" })]));
    expect(html).toContain("Au travail");
    expect(html).toContain("t-running");
    expect(html).toContain(">opus<");
  });

  test("puts the forgotten ones last with the button that wakes them, and counts those it leaves out", () => {
    const live = specialist({ id: "live", name: "Toujours là", lastRunAt: new Date().toISOString() });
    const forgotten = Array.from({ length: 7 }, (_, index) =>
      specialist({ id: `old-${index}`, name: `Ancien ${index}`, state: "retired" }),
    );
    const html = renderGroup(overview([...forgotten, live]));
    expect(html.indexOf("Toujours là")).toBeLessThan(html.indexOf("Ancien 0"));
    expect(html).toContain("Ancien 4");
    expect(html).not.toContain("Ancien 5");
    expect(html).toContain("autres spécialistes oubliés : 2");
    expect(html).toContain("Réveiller");
    expect(html).toContain("is-forgotten");
    // A forgotten specialist has no selects: nothing to change until it is woken.
    expect((html.match(/role="combobox"/g) ?? []).length).toBe(2);
  });

  test("follows the two switches of the settings", () => {
    const off = renderGroup(overview([]), "fr", { specialistAgents: false });
    expect(off).not.toMatch(/id="set-specialist-agents"[^>]*checked/);
    // The model by specialty has no hold once no order goes to a specialist.
    expect(off).toMatch(/id="set-specialist-model"[^>]*disabled/);
    const on = renderGroup(overview([]));
    expect(on).toMatch(/id="set-specialist-agents"[^>]*checked/);
    expect(on).toMatch(/id="set-specialist-model"[^>]*checked/);
    expect(on).not.toMatch(/id="set-specialist-model"[^>]*disabled/);
    const modelOff = renderGroup(overview([]), "fr", { specialistModelChoice: false });
    expect(modelOff).not.toMatch(/id="set-specialist-model"[^>]*checked/);
  });

  test("says the same in English", () => {
    const html = renderGroup(
      overview([specialist({ failures: 2, lastRunAt: new Date(Date.now() - 2 * HOUR).toISOString() })]),
      "en",
    );
    expect(html).toContain("Standby");
    expect(html).toContain("skills: 3 · orders: 12 · failed: 2 · last call: 2 h ago");
    expect(html).toContain("By tier");
    expect(html).toContain(">Balanced<");
    expect(html).toContain("Forget");
  });

  test("writes French with tu, the straight apostrophe and no em dash", () => {
    const html = renderGroup(overview([specialist(), specialist({ id: "sp-2", state: "retired", name: "Ancien" })]));
    expect(html).not.toContain(EM_DASH);
    expect(html).not.toContain(CURLY_APOSTROPHE);
    expect(html).toContain("Le modèle que tu as fixé pour un outil, ou pour une session, l'emporte toujours.");
  });
});

describe("The models offered for a specialist", () => {
  test("carry the name of each tool that takes them, a model two tools share only once", () => {
    const options = modelOptions({
      claude: ["haiku", "opus"],
      zcode: ["glm-5.4", "glm-4.7"],
      hermes: ["glm-5.4", "glm-5.3"],
      acp: [],
    });
    expect(options.map((option) => `${option.value} : ${option.hint}`)).toEqual([
      "haiku : Claude",
      "opus : Claude",
      "glm-5.4 : ZCode, Hermes",
      "glm-4.7 : ZCode",
      "glm-5.3 : Hermes",
    ]);
  });

  test("are none before the daemon answered: the choice by tier stays", () => {
    expect(modelOptions({ claude: [], zcode: [], hermes: [], acp: [] })).toEqual([]);
    const html = renderGroup(overview([specialist()]));
    expect(html).toContain("Selon le niveau");
  });
});

describe("The tab Agents", () => {
  test("holds the group of the specialists after what the daemon found", () => {
    const html = renderToStaticMarkup(
      createElement(
        LangProvider,
        { lang: "fr" },
        createElement(SettingsProvider, { value: bag() }, createElement(AgentsPane)),
      ),
    );
    expect(html).toContain('class="table set-table"');
    expect(html.indexOf("Spécialistes")).toBeGreaterThan(html.indexOf('class="table set-table"'));
    expect(html).toContain('id="set-specialist-agents"');
    expect(html).toContain('id="set-specialist-model"');
    expect(html).toContain("Définitions intégrées à Claude Code");
    expect(html).toContain("Toutes les sessions");
    expect(html).toContain("Les sessions ordinaires ne reçoivent aucune définition intégrée.");
    // Nothing is read at the first paint: the list says so.
    expect(html).toContain("Lecture en cours…");
  });
});
