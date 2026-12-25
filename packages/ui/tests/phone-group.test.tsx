import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_SETTINGS,
  type RemoteAccessPayload,
  type RemoteDevice,
  type ThinnySettings,
} from "@thinnytt/shared";
import { GeneralPane } from "../src/components/settings/GeneralPane";
import { PhoneGroup } from "../src/components/settings/PhoneGroup";
import { DevicesPane } from "../src/components/settings/SettingsPages";
import { SettingsProvider, type SettingsBag } from "../src/components/settings/primitives";
import { LangProvider, type UiLang } from "../src/i18n";

// Rendered without a browser: what shows is what shows first. The state of the daemon is given
// as it would answer it, since nothing is read at the first paint. The dates are counted from
// now: the console says when a phone came relative to the moment it is read.
const EM_DASH = String.fromCharCode(0x2014);
const CURLY_APOSTROPHE = String.fromCharCode(0x2019);
const HOUR = 3600_000;

function phone(patch: Partial<RemoteDevice> = {}): RemoteDevice {
  return {
    id: "phone-1",
    name: "iPhone d'Anthony",
    createdAt: new Date(Date.now() - 30 * HOUR).toISOString(),
    lastSeenAt: null,
    revokedAt: null,
    ...patch,
  };
}

function state(patch: Partial<RemoteAccessPayload> = {}): RemoteAccessPayload {
  return {
    enabled: true,
    port: 47322,
    addresses: ["http://192.168.1.12:47322/pair"],
    pairing: null,
    devices: [],
    ...patch,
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
  given: RemoteAccessPayload | null,
  lang: UiLang = "fr",
  settings: Partial<ThinnySettings> = { remoteAccessEnabled: true },
): string {
  // React writes the straight apostrophe as an entity: it is read back as the sign.
  return renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang },
      createElement(SettingsProvider, { value: bag(settings) }, createElement(PhoneGroup, { state: given })),
    ),
  ).replaceAll("&#x27;", "'");
}

describe("The group From your phone", () => {
  test("closed, shows the switch alone: no address, no code, no phone", () => {
    const html = renderGroup(state(), "fr", {});
    expect(html).toContain('id="set-phone-access"');
    expect(html).not.toMatch(/id="set-phone-access"[^>]*checked/);
    expect(html).not.toContain("192.168.1.12");
    expect(html).not.toContain("Afficher un code");
    expect(html).not.toContain('role="list"');
  });

  test("open, shows the address to open on the phone and the way to a code", () => {
    const html = renderGroup(state());
    expect(html).toMatch(/id="set-phone-access"[^>]*checked/);
    expect(html).toContain("http://192.168.1.12:47322/pair");
    expect(html).toContain("Tailscale");
    expect(html).toContain("Afficher un code");
    expect(html).toContain("Aucun téléphone relié pour l'instant.");
    expect(html).not.toContain("phone-code");
  });

  test("shows the switch of the push notifications, in French and in English", () => {
    // Off: the switch is there, unchecked, and says what it sends and what turning it off forgets.
    const off = renderGroup(state(), "fr", { remoteAccessEnabled: true });
    expect(off).toContain('id="set-push-notifications"');
    expect(off).not.toMatch(/id="set-push-notifications"[^>]*checked/);
    expect(off).toContain("Notifications push");
    expect(off).toContain("Éteindre oublie les abonnements du téléphone.");
    const on = renderGroup(state(), "en", { remoteAccessEnabled: true, pushNotificationsEnabled: true });
    expect(on).toMatch(/id="set-push-notifications"[^>]*checked/);
    expect(on).toContain("Push notifications");
    expect(on).toContain("Turning it off forgets the subscriptions of the phone.");
  });

  test("shows the six digits while a code waits", () => {
    const html = renderGroup(state({ pairing: { code: "048291", expiresAt: new Date(Date.now() + 120_000).toISOString() } }));
    expect(html).toContain(">048291<");
    expect(html).toContain("À entrer sur le téléphone dans les deux minutes.");
    expect(html).toContain('role="status"');
  });

  test("says so when the daemon could not open its second ear, and leaves no button to press", () => {
    const html = renderGroup(state({ enabled: false, addresses: [] }));
    expect(html).toContain("Le démon n'écoute pas : le port est sans doute pris par un autre programme.");
    expect(html).toContain("Aucune adresse trouvée pour ce Mac sur le réseau.");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Afficher un code<\/button>/);
  });

  test("lists the phones linked, each with the button that revokes it", () => {
    const seen = new Date(Date.now() - 2 * HOUR).toISOString();
    const html = renderGroup(
      state({
        devices: [
          phone({ id: "a", name: "iPad", createdAt: new Date(Date.now() - 26 * HOUR).toISOString(), lastSeenAt: seen }),
          phone({ id: "b", name: "iPhone" }),
        ],
      }),
    );
    expect(html.indexOf("iPad")).toBeLessThan(html.indexOf("iPhone"));
    expect(html).toContain("vu il y a 2 h");
    expect(html).toContain("relié il y a 1 j, pas encore revenu");
    expect((html.match(/>Révoquer</g) ?? []).length).toBe(2);
    expect(html).not.toContain("Aucun téléphone relié pour l'instant.");
  });

  test("keeps a revoked phone apart, without its button", () => {
    const html = renderGroup(
      state({
        devices: [
          phone({ id: "a", name: "iPhone", revokedAt: new Date(Date.now() - HOUR).toISOString() }),
          phone({ id: "b", name: "iPad" }),
        ],
      }),
    );
    expect(html).toContain("Téléphones révoqués");
    expect(html).toContain(">Révoqué<");
    expect((html.match(/>Révoquer</g) ?? []).length).toBe(1);
    expect(html.indexOf("iPad")).toBeLessThan(html.indexOf("Téléphones révoqués"));
  });

  test("says the same in English", () => {
    const html = renderGroup(
      state({ pairing: { code: "048291", expiresAt: new Date(Date.now() + 120_000).toISOString() }, devices: [phone()] }),
      "en",
    );
    expect(html).toContain("Link your phone once");
    expect(html).toContain("Show a code");
    expect(html).toContain("To enter on the phone within two minutes.");
    expect(html).toContain("Linked phones");
    expect(html).toContain(">Revoke<");
    expect(html).toContain("not back yet");
  });

  test("writes French with tu, the straight apostrophe and no em dash", () => {
    const html = renderGroup(
      state({
        pairing: { code: "048291", expiresAt: new Date(Date.now() + 120_000).toISOString() },
        devices: [phone({ id: "a", name: "Ancien", revokedAt: new Date(Date.now() - HOUR).toISOString() })],
      }),
    );
    expect(html).not.toContain(EM_DASH);
    expect(html).not.toContain(CURLY_APOSTROPHE);
    expect(html).toContain("Relie ton téléphone une fois");
    expect(html).toContain("Hors de chez toi, passe par un réseau privé");
  });
});

describe("The page Appareils", () => {
  test("holds the group of the phone alone: the language stays on Général, the agent with the agents", () => {
    const page = (pane: ReactElement, settings: Partial<ThinnySettings> = {}): string =>
      renderToStaticMarkup(
        createElement(
          LangProvider,
          { lang: "fr" },
          createElement(SettingsProvider, { value: bag(settings) }, pane),
        ),
      );
    const devices = page(createElement(DevicesPane), { remoteAccessEnabled: true });
    expect(devices).toContain('id="set-phone-access"');
    // Nothing is read at the first paint: the group says nothing before the daemon answers.
    expect(devices).not.toContain("192.168.1.12");
    expect(devices).not.toContain("Langue");
    expect(devices).not.toContain("Agent par défaut");
    expect(page(createElement(GeneralPane))).not.toContain('id="set-phone-access"');
  });
});
