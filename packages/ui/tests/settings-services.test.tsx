import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_SETTINGS } from "@thinnytt/shared";
import type { KeyServiceStatusPayload, ServicesStatusPayload } from "../src/api";
import { ServicesPaneBody } from "../src/components/settings/ServicesPane";
import { SettingsProvider, type SettingsBag } from "../src/components/settings/primitives";
import { LangProvider, type UiLang } from "../src/i18n";
import { itr } from "../src/integrationsStrings";

// Rendered once, without a browser: the daemon is never asked, so what shows is what shows first.
// No emoji, no pictograph, no arrow: the words carry the meaning alone.
const NO_PICTOGRAPH = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;

const bag: SettingsBag = {
  settings: { ...DEFAULT_SETTINGS },
  agents: [],
  change: async () => true,
  status: { catalog: null, assistantKeySaved: false, computerUse: null },
  setAssistantKeySaved: () => undefined,
  setComputerUse: () => undefined,
};

const keyless: KeyServiceStatusPayload = {
  name: "linear",
  configured: false,
  connected: false,
  lastError: null,
  keySaved: false,
  keyFromEnv: false,
};

function makeServices(patch: Partial<ServicesStatusPayload> = {}): ServicesStatusPayload {
  return {
    linear: keyless,
    notion: { ...keyless, name: "notion" },
    n8n: { ...keyless, name: "n8n" },
    composio: { ...keyless, name: "composio" },
    whatsapp: {
      ...keyless,
      name: "whatsapp",
      phoneNumberId: "",
      recipient: "",
      recaps: false,
      phoneNumberIdFromEnv: false,
    },
    browser: {
      available: false,
      runner: "chrome",
      binaryPath: null,
      running: false,
      currentUrl: null,
      lastError: null,
      enabled: false,
    },
    nudges: { enabled: false, lastRun: null },
    tools: [],
    ...patch,
  };
}

function renderBody(services: ServicesStatusPayload | null, lang: UiLang = "fr"): string {
  const el: ReactElement = createElement(ServicesPaneBody, {
    services,
    setServices: () => undefined,
    reload: async () => undefined,
  });
  return renderToStaticMarkup(
    createElement(LangProvider, { lang }, createElement(SettingsProvider, { value: bag }, el)),
  ).replaceAll("&#x27;", "'");
}

describe("the outside services tab", () => {
  test("shows each service with a field for its key, and says that nothing is lent yet", () => {
    const html = renderBody(makeServices());
    // The tab opens on its lead: how a service opens, then what it lends. The tab names itself.
    expect(html).toContain("Chaque service prête ses outils à l'assistant");
    expect(html).not.toContain("set-group-title\">Services externes");
    expect(html).toContain("Aucun outil prêté à l'assistant pour l'instant.");
    for (const id of ["set-linear-key", "set-notion-key", "set-n8n-key", "set-composio-key"]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('id="set-n8n-url"');
    expect(html).not.toMatch(/id="set-n8n-url"[^>]*disabled/);
    // Four keys: never shown in clear.
    expect(html.match(/type="password"/g)).toHaveLength(4);
    expect(html).not.toMatch(/type="text"[^>]*value="[^"]+"/);
    // The connect buttons wait for the key of Composio, in view.
    expect(html).toMatch(/disabled=""[^>]*>Connecter Gmail</);
    expect(html).toMatch(/disabled=""[^>]*>Connecter Agenda Google</);
    expect(html).toMatch(/disabled=""[^>]*>Connecter Drive Google</);
    expect(html).toContain("Vérifier");
  });

  test("has the same in English", () => {
    const html = renderBody(makeServices(), "en");
    expect(html).toContain("Each service lends its tools to the assistant");
    expect(html).toContain("No tool lent to the assistant yet.");
    expect(html.match(/type="password"/g)).toHaveLength(4);
  });

  test("keeps the words plain: no pictograph, no em dash, no gradient or blur", () => {
    for (const lang of ["fr", "en"] as const) {
      const html = renderBody(makeServices(), lang);
      expect(html).not.toMatch(NO_PICTOGRAPH);
      expect(html).not.toContain(String.fromCharCode(0x2014));
      expect(html).not.toContain("backdrop-filter");
      expect(html).not.toContain("linear-gradient");
      // The buttons are there to be seen, not to appear on hover.
      expect(html.match(/<button[^>]*class="btn btn-sm"/g)!.length).toBeGreaterThan(5);
    }
  });

  test("says the state of each service in the row of its key", () => {
    const html = renderBody(
      makeServices({
        linear: { ...keyless, connected: true, viewer: { name: "Linear Bot", email: "" } },
        notion: { ...keyless, name: "notion", keySaved: true },
        n8n: { ...keyless, name: "n8n", keySaved: true, keyFromEnv: true },
      }),
    );
    expect(html).toContain("Connecté : Linear Bot");
    expect(html).toContain("Clé enregistrée, service injoignable");
    // A key read from the environment says so, and offers no button to forget it.
    expect(html).toContain("(fournie au lancement)");
    expect(html.match(/>Oublier la clé</g)?.length).toBe(1);
    expect(html).toContain("Clé enregistrée, laisse vide pour la garder");
  });

  test("reports the last error of a service in the note of its key", () => {
    const html = renderBody(makeServices({ linear: { ...keyless, lastError: "linear is down" } }));
    expect(html).toContain("linear is down");
  });

  test("lends its tools once the daemon says so", () => {
    const html = renderBody(makeServices({ tools: ["linear_list_issues", "composio_gmail_list"] }));
    expect(html).toContain("Outils prêtés à l'assistant : linear_list_issues, composio_gmail_list");
  });

  test("offers the instance of n8n, and its button to forget it, once one is saved", () => {
    const saved = renderBody(makeServices({ n8n: { ...keyless, name: "n8n", urlSaved: true } }));
    expect(saved).toContain("Instance n8n Cloud");
    expect(saved).toContain("Oublier l'instance");
    const none = renderBody(makeServices());
    expect(none).not.toContain("Oublier l'instance");
    // An instance read from the environment cannot be changed here.
    const fromEnv = renderBody(
      makeServices({ n8n: { ...keyless, name: "n8n", urlSaved: true, urlFromEnv: true } }),
    );
    expect(fromEnv).toMatch(/id="set-n8n-url"[^>]*disabled/);
    expect(fromEnv).not.toContain("Oublier l'instance");
  });

  test("connects the Google services through Composio, and shows each account", () => {
    const html = renderBody(
      makeServices({
        composio: {
          ...keyless,
          name: "composio",
          configured: true,
          accounts: [
            { id: "a1", toolkit: "gmail", status: "ACTIVE", createdAt: null },
            { id: "a2", toolkit: "slacker", status: "INITIALIZING", createdAt: null },
          ],
        },
      }),
    );
    // With the key saved, the connect buttons stand ready.
    expect(html).not.toMatch(/disabled=""[^>]*>Connecter Gmail</);
    // The row of a Google toolkit says the state of its account, with its forget button beside it.
    expect(html).toMatch(/Gmail<\/span><p class="set-row-desc">ACTIVE</);
    // An account of another service has its own row under the three Google ones, named as
    // Composio names it, with its forget button.
    expect(html).toMatch(/slacker<\/span><p class="set-row-desc">INITIALIZING</);
    expect(html.match(/>Oublier</g)?.length).toBe(2);
    // Every row of the group is a row of the group: no list item outside a list.
    expect(html).not.toContain("<li");
  });
});

describe("the words of the outside services", () => {
  test("fill their placeholders and say the refusal of a key", () => {
    expect(itr("fr", "connectService", { service: "Gmail" })).toBe("Connecter Gmail");
    expect(itr("en", "browserAvailable", { path: "/usr/bin/chromium" })).toBe(
      "Available (/usr/bin/chromium)",
    );
    expect(itr("fr", "toolsLent", { tools: "linear_list_issues, composio_gmail_list" })).toBe(
      "Outils prêtés à l'assistant : linear_list_issues, composio_gmail_list",
    );
    expect(itr("fr", "keyRefused")).toBe("Clé refusée : une seule ligne, sans espace ni guillemet.");
    expect(itr("en", "vaultTitle")).toBe("Vault");
  });
});
