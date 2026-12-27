import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_SETTINGS,
  type PushSubscriptionView,
  type RemoteAccessPayload,
  type RemoteAccessProblem,
  type RemoteDevice,
  type RemoteDeviceView,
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
// A port taken for the fixture alone: no test here ever binds or reaches one.
const PORT = 47512;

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
    secure: false,
    port: PORT,
    problem: null,
    addresses: [`http://192.168.1.12:${PORT}/pair`],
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
  subscriptions: PushSubscriptionView[] | null = null,
): string {
  // React writes the straight apostrophe as an entity: it is read back as the sign.
  return renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang },
      createElement(
        SettingsProvider,
        { value: bag(settings) },
        createElement(PhoneGroup, { state: given, subscriptions }),
      ),
    ),
  ).replaceAll("&#x27;", "'");
}

/** One subscription as the daemon answers it: a phone, the host of its push service, no dates. */
function subscription(patch: Partial<PushSubscriptionView> = {}): PushSubscriptionView {
  return {
    id: "sub-1",
    deviceId: "phone-1",
    device: "iPhone",
    endpointHost: "fcm.googleapis.com",
    createdAt: new Date(Date.now() - HOUR).toISOString(),
    lastSuccessAt: null,
    lastFailureAt: null,
    ...patch,
  };
}

/**
 * Renders twice with a wait between: the QR code comes from a module loaded on demand, and the
 * first paint shows nothing while the module is on its way. The second paint shows the group as
 * the page does once the module arrived.
 */
async function renderGroupSettled(given: RemoteAccessPayload, lang: UiLang = "fr"): Promise<string> {
  renderGroup(given, lang);
  await new Promise((resolve) => setTimeout(resolve, 0));
  return renderGroup(given, lang);
}

/** One phone as the list of the Mac shows it, with whether it holds a link open. */
function phoneView(connected: boolean): RemoteDeviceView {
  return {
    id: "d-1",
    name: "Telephone de test",
    createdAt: "2026-01-01T00:00:00.000Z",
    lastSeenAt: null,
    revokedAt: null,
    connected,
  };
}

describe("The group From your phone", () => {
  test("closed, shows the switch and the two fields, nothing else: no address, no code, no phone", () => {
    const html = renderGroup(state(), "fr", {});
    expect(html).toContain('id="set-phone-access"');
    expect(html).not.toMatch(/id="set-phone-access"[^>]*checked/);
    // The two paths are named before the ear opens: the fields are settings, they show off too.
    expect(html).toContain('id="set-phone-tls-cert"');
    expect(html).toContain('id="set-phone-tls-key"');
    expect(html).toContain("Les deux chemins ensemble, et la seconde porte parle HTTPS.");
    expect(html).not.toContain("192.168.1.12");
    expect(html).not.toContain("Afficher un code");
    expect(html).not.toContain('role="list"');
  });

  test("open, shows the address to open on the phone and the way to a code", () => {
    const html = renderGroup(state());
    expect(html).toMatch(/id="set-phone-access"[^>]*checked/);
    expect(html).toContain(`http://192.168.1.12:${PORT}/pair`);
    expect(html).toContain("Le téléphone parle à ce Mac en HTTP : la ligne est en clair sur le réseau.");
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

  test("with push on, the subscriptions show with the phone and its service, and their two buttons, in French and in English", () => {
    const subs = [
      subscription(),
      subscription({ id: "sub-2", deviceId: "phone-2", device: "iPad", endpointHost: "web.push.apple.com" }),
    ];
    const fr = renderGroup(state(), "fr", { remoteAccessEnabled: true, pushNotificationsEnabled: true }, subs);
    expect(fr).toContain("Abonnements push");
    expect(fr.indexOf("iPhone")).toBeLessThan(fr.indexOf("iPad"));
    expect(fr).toContain("fcm.googleapis.com");
    expect(fr).toContain("web.push.apple.com");
    expect(fr).toContain("Envoyer un essai");
    expect(fr).toContain("Retirer");
    const en = renderGroup(state(), "en", { remoteAccessEnabled: true, pushNotificationsEnabled: true }, subs);
    expect(en).toContain("Push subscriptions");
    expect(en).toContain("Send a test");
    expect(en).toContain("Remove");
  });

  test("with push on and no subscription, the empty list says so", () => {
    const html = renderGroup(state(), "fr", { remoteAccessEnabled: true, pushNotificationsEnabled: true }, []);
    expect(html).toContain("Aucun abonnement pour l'instant : le téléphone ne s'est pas encore abonné.");
  });

  test("with push off, no subscription shows: the daemon holds none while it is off", () => {
    const html = renderGroup(state(), "fr", { remoteAccessEnabled: true, pushNotificationsEnabled: false }, [subscription()]);
    expect(html).not.toContain("Abonnements push");
    expect(html).not.toContain("fcm.googleapis.com");
  });

  test("with the certificate on, the line says HTTPS and every address starts with https:", () => {
    const html = renderGroup(
      state({
        secure: true,
        addresses: [`https://mac.example.test:${PORT}/pair`, `https://192.168.1.12:${PORT}/pair`],
      }),
    );
    expect(html).toContain("Le téléphone parle à ce Mac en HTTPS : la ligne est chiffrée.");
    expect(html).toContain(`https://mac.example.test:${PORT}/pair`);
    expect(html).toContain(`https://192.168.1.12:${PORT}/pair`);
    expect(html).not.toContain(`http://192.168.1.12:${PORT}`);
  });

  test("the two files of the certificate are typed in fields of the console, saved beside the switch", () => {
    const html = renderGroup(state(), "fr", {
      remoteAccessEnabled: true,
      remoteAccessTlsCert: "/p/cert.pem",
      remoteAccessTlsKey: "~/k.pem",
    });
    expect(html).toContain('id="set-phone-tls-cert"');
    expect(html).toContain('id="set-phone-tls-key"');
    expect(html).toContain('value="/p/cert.pem"');
    expect(html).toContain('value="~/k.pem"');
    expect(html).toContain("Les deux chemins ensemble, et la seconde porte parle HTTPS.");
  });

  test("each reason the ear stayed closed has its sentence, in French and in English", () => {
    const sentences: Array<[RemoteAccessProblem, string, string]> = [
      ["tls_unreadable", "Le certificat n'a pas pu être lu", "The certificate could not be read"],
      ["tls_rejected", "Le certificat a été refusé", "The certificate was refused"],
      ["port_taken", "le port est sans doute pris", "the port is most likely taken"],
    ];
    for (const [problem, fr, en] of sentences) {
      expect(renderGroup(state({ enabled: false, addresses: [], problem }), "fr")).toContain(fr);
      expect(renderGroup(state({ enabled: false, addresses: [], problem }), "en")).toContain(en);
    }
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
    // The reason stands alone: no row of addresses, and no second sentence that reads like a
    // second cause.
    expect(html).not.toContain("Adresse à ouvrir sur le téléphone");
    expect(html).not.toContain("Aucune adresse trouvée pour ce Mac sur le réseau.");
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
    expect(html).toContain("l'une des adresses ci-dessous");
    expect(html).toContain("Sans certificat, hors de chez toi, passe par un réseau privé");
  });

  test("a waiting code shows its QR code, its link and a way to copy it; a live device shows its button", async () => {
    const markup = await renderGroupSettled(
      state({
        pairing: { code: "123456", expiresAt: "2099-01-01T00:02:00.000Z" },
        pairingLink: "thinnytt://pair?base=http%3A%2F%2F192.0.2.10%3A47322&code=123456",
        devices: [phoneView(true)],
      }),
    );
    expect(markup).toContain('aria-label="QR code"');
    expect(markup).toContain("thinnytt://pair?base=http%3A%2F%2F192.0.2.10%3A47322&amp;code=123456");
    expect(markup).toContain("Copier le lien");
    expect(markup).toContain("en direct");
    expect(markup).toContain("Envoyer un message d'essai");
  });

  test("a device with no link open shows neither the word nor the button", () => {
    const markup = renderGroup(
      state({
        pairing: null,
        pairingLink: null,
        devices: [phoneView(false)],
      }),
    );
    expect(markup).not.toContain("en direct");
    expect(markup).not.toContain("Envoyer un message d'essai");
    expect(markup).not.toContain('aria-label="QR code"');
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
