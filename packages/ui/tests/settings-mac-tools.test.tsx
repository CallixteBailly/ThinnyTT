import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_SETTINGS } from "@thinnytt/shared";
import type { IsolatedBrowserStatusPayload, VaultStatePayload } from "../src/api";
import { IsolatedBrowserGroupBody, VaultGroupBody } from "../src/components/settings/MacTools";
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

const bagWithoutComputerUse: SettingsBag = {
  ...bag,
  settings: { ...DEFAULT_SETTINGS, computerUseEnabled: false },
};

function renderBrowser(
  browser: IsolatedBrowserStatusPayload | null,
  withBag: SettingsBag = bag,
): string {
  const el: ReactElement = createElement(IsolatedBrowserGroupBody, {
    browser,
    reload: async () => undefined,
  });
  return renderToStaticMarkup(
    createElement(LangProvider, { lang: "fr" }, createElement(SettingsProvider, { value: withBag }, el)),
  ).replaceAll("&#x27;", "'");
}

function renderVault(vault: VaultStatePayload | null, withBag: SettingsBag = bag): string {
  const el: ReactElement = createElement(VaultGroupBody, {
    vault,
    readVault: async () => undefined,
    reloadServices: async () => undefined,
  });
  return renderToStaticMarkup(
    createElement(LangProvider, { lang: "fr" }, createElement(SettingsProvider, { value: withBag }, el)),
  ).replaceAll("&#x27;", "'");
}

describe("the isolated browser group", () => {
  test("stays off until the owner switches it on, and says it comes in addition", () => {
    const html = renderBrowser(null);
    expect(html).toContain("Navigateur isolé");
    expect(html).toContain("Donner un navigateur isolé à l'assistant");
    expect(html).not.toMatch(/id="set-isolated-browser"[^>]*checked=""/);
    expect(html).toContain("en plus de Computer Use");
    expect(html).toContain("Sites publics seulement : rien sur ton réseau local.");
    expect(html).toContain("Ce qui le lance");
    // The console select shows the runner chosen: a Chromium of this Mac, by default.
    expect(html).toContain('id="set-browser-runner"');
    expect(html).toContain("Un Chromium de ce Mac");
    // Nothing is known yet: no availability line, no session, and the close button waits.
    expect(html).not.toContain("Disponible");
    expect(html).not.toContain("Aucun Chromium trouvé sur ce Mac.");
    expect(html).not.toContain("Aucune session ouverte.");
    expect(html).toMatch(/disabled=""[^>]*>Fermer la session/);
  });

  test("says what runs it and that a session is open, with its close button ready", () => {
    const html = renderBrowser({
      available: true,
      runner: "chrome",
      binaryPath: "/usr/bin/chromium",
      running: true,
      currentUrl: "https://example.com",
      lastError: null,
      enabled: true,
    });
    // The state is its word, then what runs the browser in the mono type, on the line under it.
    expect(html).toContain('<strong class="t-completed">Disponible</strong>');
    expect(html).toContain('<span class="is-code is-line">/usr/<wbr/>bin/<wbr/>chromium</span>');
    expect(html).toContain("Session ouverte : https://example.com");
    expect(html).not.toMatch(/disabled=""[^>]*>Fermer la session</);
    expect(html).toContain(">Fermer la session</button>");
  });

  test("says so when no Chromium is found, and reports the last error", () => {
    const html = renderBrowser({
      available: false,
      runner: "docker",
      binaryPath: null,
      running: false,
      currentUrl: null,
      lastError: "the container did not start",
      enabled: true,
    });
    expect(html).toContain("Aucun Chromium trouvé sur ce Mac.");
    expect(html).toContain("the container did not start");
    expect(html).toMatch(/disabled=""[^>]*>Fermer la session</);
  });
});

describe("the vault group", () => {
  test("takes a new entry, and waits before the buttons that act", () => {
    const html = renderVault(null);
    for (const id of ["set-vault-entry-title", "set-vault-url", "set-vault-username", "set-vault-secret"]) {
      expect(html).toContain(`id="${id}"`);
    }
    // The password of the entry is the only field in clear-proof style here.
    expect(html.match(/type="password"/g)).toHaveLength(1);
    expect(html).not.toMatch(/type="text"[^>]*value="[^"]+"/);
    expect(html).toContain('placeholder="https://"');
    // Nothing typed yet: the add button waits. The vault was not read yet: it says nothing.
    expect(html).toMatch(/<button[^>]*type="button"[^>]*disabled=""[^>]*>Ajouter<\/button>/);
    expect(html).not.toMatch(/<button[^>]*type="submit"/);
    expect(html).not.toContain("Aucune entrée.");
    expect(html).toContain("la saisie part après 5 secondes");
    // Once read and found empty, it says so.
    const empty = renderVault({ entries: [], filling: null, lastFill: null });
    expect(empty).toContain("Aucune entrée.");
  });

  test("says so when Computer Use is off, for a fill needs it", () => {
    const html = renderVault(null, bagWithoutComputerUse);
    expect(html).toContain(
      "Computer Use est éteint dans les réglages : allume-le pour remplir sur ton bureau.",
    );
    const on = renderVault(null);
    expect(on).not.toContain("Computer Use est éteint dans les réglages");
  });

  test("lists the entries kept, with fill and remove buttons beside each", () => {
    const html = renderVault({
      entries: [
        {
          id: "e1",
          title: "GitHub",
          url: "https://github.com",
          username: "ada",
          createdAt: "2026-12-13T10:00:00.000Z",
          updatedAt: "2026-12-13T10:00:00.000Z",
          lastUsedAt: null,
        },
        {
          id: "e2",
          title: "Sans identifiant",
          url: "",
          username: "",
          createdAt: "2026-12-13T10:00:00.000Z",
          updatedAt: "2026-12-13T10:00:00.000Z",
          lastUsedAt: "2026-12-14T09:00:00.000Z",
        },
      ],
      filling: null,
      lastFill: null,
    });
    // An entry is a row: its name, its site, then its username and when it was last used.
    expect(html).toContain("GitHub");
    expect(html).toContain("https://github.com");
    expect(html).toContain("ada · Jamais utilisée");
    expect(html).toContain("Utilisée le 14 déc.");
    expect(html).not.toContain("Sans identifiant · ");
    expect(html).toContain("Sans site inscrit : remplissable depuis ici seulement");
    expect(html.match(/<li class="set-row is-wide"/g)).toHaveLength(2);
    // No box around the entries: the hairline separates them, as the other rows.
    expect(html).not.toContain("memory-facts");
    expect(html.match(/>Remplir le mot de passe</g)?.length).toBe(2);
    expect(html.match(/>Remplir l'identifiant</g)?.length).toBe(1);
    expect(html.match(/class="btn btn-sm btn-danger"[^>]*>Supprimer</g)?.length).toBe(2);
  });

  test("offers to cancel a fill while the daemon waits on the desktop", () => {
    const html = renderVault({
      entries: [
        {
          id: "e1",
          title: "GitHub",
          url: "https://github.com",
          username: "ada",
          createdAt: "2026-12-13T10:00:00.000Z",
          updatedAt: "2026-12-13T10:00:00.000Z",
          lastUsedAt: null,
        },
      ],
      filling: { entryId: "e1", field: "secret", until: "2026-12-14T12:00:05.000Z" },
      lastFill: null,
    });
    expect(html).toContain("Annuler la saisie");
    // While a fill waits, the buttons that would start another one are out of reach.
    expect(html).toMatch(/disabled=""[^>]*>Remplir le mot de passe</);
    expect(html).toMatch(/disabled=""[^>]*>Supprimer</);
  });

  test("keeps the words plain: no pictograph, no em dash, no gradient or blur", () => {
    const browserHtml = renderBrowser(null);
    const vaultHtml = renderVault(null);
    for (const html of [browserHtml, vaultHtml]) {
      expect(html).not.toMatch(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{FE0F}]/u);
      expect(html).not.toContain(String.fromCharCode(0x2014));
      expect(html).not.toContain("backdrop-filter");
      expect(html).not.toContain("linear-gradient");
    }
    // The buttons are there to be seen, not to appear on hover.
    expect(browserHtml.match(/<button[^>]*class="btn btn-sm"/g)!.length).toBeGreaterThan(0);
    expect(vaultHtml.match(/<button[^>]*class="btn btn-sm"/g)!.length).toBeGreaterThan(0);
  });
});
