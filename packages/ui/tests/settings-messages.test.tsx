import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_SETTINGS } from "@thinnytt/shared";
import type { NudgeRunPayload, OutlookStatusPayload, TelegramStatusPayload, WhatsAppStatusPayload } from "../src/api";
import { MessagesPaneBody } from "../src/components/settings/MessagesPane";
import { SettingsProvider, type SettingsBag } from "../src/components/settings/primitives";
import { LangProvider, tr, type UiLang } from "../src/i18n";

// Rendered once, without a browser: the daemon is never asked, so what shows is what shows first.
const bag: SettingsBag = {
  settings: { ...DEFAULT_SETTINGS },
  agents: [],
  change: async () => true,
  status: { catalog: null, assistantKeySaved: false, computerUse: null },
  setAssistantKeySaved: () => undefined,
  setComputerUse: () => undefined,
};

function renderBody(
  telegram: TelegramStatusPayload | null,
  outlook: OutlookStatusPayload | null,
  whatsapp: WhatsAppStatusPayload | null = null,
  // Null while the daemon has not answered: the tab then says nothing of the last check.
  nudges: { lastRun: NudgeRunPayload | null } | null = null,
  lang: UiLang = "fr",
  withBag: SettingsBag = bag,
): string {
  const el: ReactElement = createElement(MessagesPaneBody, {
    telegram,
    outlook,
    whatsapp,
    nudges,
    readTelegram: async () => undefined,
    readOutlook: async () => undefined,
    reloadServices: async () => undefined,
  });
  return renderToStaticMarkup(
    createElement(LangProvider, { lang }, createElement(SettingsProvider, { value: withBag }, el)),
  ).replaceAll("&#x27;", "'");
}

describe("the messages tab", () => {
  test("shows Telegram, Outlook, WhatsApp and the preparation, and claims no state before the daemon answers", () => {
    const html = renderBody(null, null);
    expect(html).toContain("Telegram");
    expect(html).toContain("Outlook (Microsoft Graph)");
    expect(html).toContain("WhatsApp");
    expect(html).toContain("Préparation automatique");
    for (const id of [
      "set-telegram-token",
      "set-telegram-recaps",
      "set-outlook-client-id",
      "set-whatsapp-key",
      "set-whatsapp-number-id",
      "set-whatsapp-recipient",
      "set-whatsapp-recaps",
      "set-automatic-preparation",
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    // The token of Telegram and the key of WhatsApp are never shown in clear; the client ID of
    // Outlook is not a secret.
    expect(html.match(/type="password"/g)).toHaveLength(2);
    expect(html).not.toMatch(/type="text"[^>]*value="[^"]+"/);
    // The buttons of the connectors are there from the start.
    expect(html).toMatch(/<button[^>]*type="button"[^>]*disabled=""[^>]*>Enregistrer<\/button>/);
    expect(html).not.toMatch(/<button[^>]*type="submit"/);
    // Nothing is known yet: the rows claim no state, and the preparation claims no round.
    expect(html).not.toContain("Non connecté");
    expect(html).not.toContain("Non configuré");
    expect(html).not.toContain("Pas encore de passage.");
    expect(html).not.toContain("Aucune conversation autorisée.");
    expect(html).not.toMatch(/id="set-telegram-recaps"[^>]*checked=""/);
  });

  test("says the state of each channel once the daemon answered", () => {
    const html = renderBody(
      { tokenSaved: false, tokenFromEnv: false, connected: false, bot: null, polling: false, recaps: false, chats: [], unknown: [], lastError: null },
      { clientIdSaved: false, clientIdFromEnv: false, connected: false, signingIn: false, devicePrompt: null, lastError: null },
      null,
      { lastRun: null },
    );
    expect(html.match(/>Non connecté</g)).toHaveLength(1);
    expect(html.match(/>Non configuré</g)).toHaveLength(1);
    expect(html).toContain("Pas encore de passage.");
    expect(html).toContain("Aucune conversation autorisée.");
  });

  test("renders Telegram connected status, allowed chats, pending unknown chats, and recaps toggle", () => {
    const html = renderBody(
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
      null,
      null,
      "fr",
      // The recaps of Telegram come from the settings: on here.
      { ...bag, settings: { ...DEFAULT_SETTINGS, telegramRecaps: true } },
    );
    expect(html).toContain("Connecté : ThinnyBot");
    expect(html).toContain("Effacer le jeton");
    expect(html).toMatch(/id="set-telegram-recaps"[^>]*checked=""/);
    expect(html).toContain("Conversations autorisées");
    expect(html).toContain(">42<");
    expect(html).toContain("Retirer");
    expect(html).toContain("Conversations en attente");
    expect(html).toContain("Visiteur (999)");
    expect(html).toContain("Autoriser");
  });

  test("renders Outlook device code prompt, sign-in and setup guide", () => {
    const html = renderBody(null, {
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
    expect(html).toContain("Se connecter avec Microsoft");
    expect(html).toContain("Actualiser");
    expect(html).toContain("Déconnecter");
    expect(html).toContain("Comment créer l'identifiant Microsoft (2 min)");
    // The guide opens with the chevron of the console, and the stylesheet hides the marker of
    // the browser that a summary carries on its own.
    expect(html).toMatch(
      /<summary><span>Comment créer l'identifiant Microsoft \(2 min\)<\/span><svg[^>]*class="disclosure-chevron"/,
    );
    const css = readFileSync(join(new URL("..", import.meta.url).pathname, "src/console.css"), "utf8");
    expect(css).toMatch(/\.connector-guide summary::-webkit-details-marker\s*\{\s*display: none;/);
    // A saved client ID offers to forget it.
    expect(html).toContain("Effacer l'identifiant");
  });

  test("renders WhatsApp with its numbers and its recap switch", () => {
    const html = renderBody(null, null, {
      name: "whatsapp",
      configured: true,
      connected: true,
      lastError: null,
      keySaved: true,
      keyFromEnv: false,
      viewer: { name: "WhatsApp Business", email: "" },
      phoneNumberId: "123456789012345",
      recipient: "33612345678",
      recaps: false,
      phoneNumberIdFromEnv: true,
    });
    expect(html).toContain("Connecté : WhatsApp Business");
    expect(html).toContain("Identifiant du numéro");
    expect(html).toContain('id="set-whatsapp-number-id"');
    expect(html).toContain('value="123456789012345"');
    expect(html).toContain("Ton numéro, avec l'indicatif pays");
    expect(html).toContain('value="33612345678"');
    // The identifier read from the environment cannot be changed here.
    expect(html).toMatch(/id="set-whatsapp-number-id"[^>]*disabled/);
    expect(html).not.toMatch(/id="set-whatsapp-recipient"[^>]*disabled/);
    expect(html).toContain("Récaps des tâches sur WhatsApp aussi");
    // The key of WhatsApp is a password field, with a button to forget it.
    expect(html).toContain("Oublier la clé");
  });

  test("says the last round of the preparation", () => {
    const html = renderBody(null, null, null, { lastRun: { kind: "announced", checked: 3 } });
    expect(html).toContain("Dernier passage : 3 messages signalés");
    const quiet = renderBody(null, null, null, { lastRun: { kind: "quiet", checked: 0 } });
    expect(quiet).toContain("Dernier passage : rien de nouveau");
    // The nudge line is the note of the switch, announced when it changes.
    expect(quiet).toMatch(/id="set-automatic-preparation"[^>]*role="switch"/);
    expect(quiet.match(/role="status"/g)?.length).toBeGreaterThan(0);
  });

  test("has the same in English", () => {
    const html = renderBody(null, null, null, null, "en");
    expect(tr("en", "outlookSection")).toBe("Outlook (Microsoft Graph)");
    expect(tr("en", "telegramRecapsLabel")).toBe("Send scheduled task recaps on Telegram");
    expect(tr("en", "outlookStatusNotConfigured")).toBe("Not configured");
    expect(html).toContain("Outlook (Microsoft Graph)");
    expect(html).toContain("Automatic preparation");
    expect(html.match(/type="password"/g)).toHaveLength(2);
  });
});
