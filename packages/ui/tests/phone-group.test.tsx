import { afterAll, describe, expect, mock, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import * as qrcodeGeneratorModule from "qrcode-generator";
import {
  DEFAULT_SETTINGS,
  type PushSubscriptionView,
  type RemoteAccessPayload,
  type RemoteAccessProblem,
  type RemoteDeviceView,
  type ThinnySettings,
} from "@thinnytt/shared";
import { setStoredToken } from "../src/api";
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

/** One phone as the list of the Mac shows it, not linked; a patch turns it linked or revoked. */
function phone(patch: Partial<RemoteDeviceView> = {}): RemoteDeviceView {
  return {
    id: "phone-1",
    name: "Téléphone de test",
    createdAt: new Date(Date.now() - 30 * HOUR).toISOString(),
    lastSeenAt: null,
    revokedAt: null,
    connected: false,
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
    pairingLink: null,
    devices: [],
    ...patch,
  };
}

function bag(settings: Partial<ThinnySettings> = {}): SettingsBag {
  return {
    settings: { ...DEFAULT_SETTINGS, ...settings },
    agents: [],
    change: async () => true,
    status: { catalog: null, assistantKeySaved: false, computerUse: null, byok: null },
    setAssistantKeySaved: () => undefined,
    setComputerUse: () => undefined,
    setByok: () => undefined,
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
    createElement(LangProvider, {
      lang,
      children: createElement(SettingsProvider, {
        value: bag(settings),
        children: createElement(PhoneGroup, { state: given, subscriptions }),
      }),
    }),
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

// The clicks of the group mount on happy-dom, on the pattern of phone-app.test.tsx: the fetch of
// the daemon is held by the test, and the globals go back where they were once the file is read.
const globalAny = globalThis as unknown as Record<string, unknown>;
const GLOBAL_NAMES = ["window", "document", "navigator", "HTMLElement", "HTMLIFrameElement", "Element", "Node"];
const savedGlobals: Record<string, unknown> = {};
for (const name of GLOBAL_NAMES) savedGlobals[name] = globalAny[name];

afterAll(async () => {
  // The work React scheduled is let out before the globals go back.
  await new Promise((resolve) => setTimeout(resolve, 20));
  for (const name of GLOBAL_NAMES) {
    if (savedGlobals[name] === undefined) delete globalAny[name];
    else globalAny[name] = savedGlobals[name];
  }
});

const win = new Window({ url: "http://127.0.0.1:1/" });
const doc = win.document;
globalAny.window = win;
globalAny.document = doc;
globalAny.navigator = win.navigator;
globalAny.HTMLElement = win.HTMLElement;
globalAny.HTMLIFrameElement = win.HTMLIFrameElement;
globalAny.Element = win.Element;
globalAny.Node = win.Node;

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** One request the fetch stub was asked: the address, the method, the header and the body. */
interface AskedRequest {
  url: string;
  method: string;
  authorization: string | null;
  body: string | null;
}

/** Holds the fetch of the daemon: each call is written down, then answered by the test. */
function stubFetch(respond: (asked: AskedRequest) => Response | Promise<Response>): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const headers = new Headers(init?.headers);
    return respond({
      url,
      method: init?.method ?? "GET",
      authorization: headers.get("Authorization"),
      // The tests of this file send sentences alone: the body is read back as the text it is.
      body: (init?.body ?? null) as string | null,
    });
  }) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

function jsonOf(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** Mounts the group as the page does, with the state given in place of a reading of the daemon. */
async function mountGroup(
  given: RemoteAccessPayload,
  settings: Partial<ThinnySettings> = { remoteAccessEnabled: true },
  lang: UiLang = "fr",
): Promise<{ container: HTMLElement; root: Root }> {
  // The node comes from the document of happy-dom: it is read as the element the page types.
  const node = doc.createElement("div");
  const container = node as unknown as HTMLElement;
  doc.body.appendChild(node);
  const root = createRoot(container);
  root.render(
    createElement(LangProvider, {
      lang,
      children: createElement(SettingsProvider, {
        value: bag(settings),
        children: createElement(PhoneGroup, { state: given, subscriptions: null }),
      }),
    }),
  );
  await sleep(20);
  return { container, root };
}

async function closeGroup(root: Root, container: HTMLElement): Promise<void> {
  root.unmount();
  await sleep(20);
  container.remove();
}

function buttonOf(container: HTMLElement, label: string): HTMLElement | null {
  return Array.from(container.querySelectorAll("button")).find((button) => button.textContent === label) ?? null;
}

/** Waits until the page holds the sentence, on a bounded poll: never a fixed sleep. */
async function waitForNote(container: HTMLElement, sentence: string): Promise<string> {
  const deadline = Date.now() + 2000;
  for (;;) {
    const html = container.innerHTML;
    if (html.includes(sentence)) return html;
    if (Date.now() > deadline) throw new Error(`The sentence never reached the page: ${sentence}`);
    await sleep(20);
  }
}

/** The state the clicks read: a code waits, its link is drawn, one phone holds its link open. */
function liveState(): RemoteAccessPayload {
  return state({
    pairing: { code: "123456", expiresAt: "2099-01-01T00:02:00.000Z" },
    pairingLink: "thinnytt://pair?base=http%3A%2F%2F192.0.2.10%3A47322&code=123456",
    devices: [phoneView(true)],
  });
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
        createElement(LangProvider, {
          lang: "fr",
          children: createElement(SettingsProvider, { value: bag(settings), children: pane }),
        }),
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

describe("The clicks of the group of the phone", () => {
  test("the test message posts once, its body holds no token, the header alone carries it, and the answer is read", async () => {
    setStoredToken("token-of-test");
    const asked: AskedRequest[] = [];
    const restore = stubFetch((sent) => {
      asked.push(sent);
      return jsonOf({ sent: 1 });
    });
    const { container, root } = await mountGroup(liveState());
    try {
      const button = buttonOf(container, "Envoyer un message d'essai");
      expect(button).not.toBeNull();
      (button as HTMLElement).click();
      const html = await waitForNote(container, "Message envoyé à Telephone de test.");
      // One send, and one alone.
      expect(asked.length).toBe(1);
      expect(asked[0]!.method).toBe("POST");
      expect(asked[0]!.url).toContain("/api/remote/devices/d-1/notify");
      // The body holds the sentence of the console and nothing else: no token in it, none in the
      // address, and never the label of the button, which is an order to the reader of the page.
      expect(JSON.parse(asked[0]!.body ?? "")).toEqual({
        title: "ThinnyTT",
        body: "Message d'essai envoyé depuis la console.",
      });
      expect((JSON.parse(asked[0]!.body ?? "") as { body: string }).body).not.toContain("Envoyer un message d'essai");
      expect(asked[0]!.url).not.toContain("token");
      // The token travels in the header of Authorization, and nowhere else.
      expect(asked[0]!.authorization).toBe("Bearer token-of-test");
      expect(html).toContain("Message envoyé à Telephone de test.");
    } finally {
      restore();
      await closeGroup(root, container);
    }
  });

  test("a phone that holds no link open says so, the push being on: the answer is read all the same", async () => {
    setStoredToken("token-of-test");
    const restore = stubFetch(() => jsonOf({ sent: 0 }));
    const { container, root } = await mountGroup(liveState(), { remoteAccessEnabled: true, pushNotificationsEnabled: true });
    try {
      (buttonOf(container, "Envoyer un message d'essai") as HTMLElement).click();
      const html = await waitForNote(container, "Telephone de test n'a pas la liaison ouverte.");
      expect(html).not.toContain("Message envoyé à");
    } finally {
      restore();
      await closeGroup(root, container);
    }
  });

  test("a refusal of the daemon is said, and nothing breaks, in French and in English", async () => {
    setStoredToken("token-of-test");
    const restore = stubFetch(() => jsonOf({ error: "gone" }, 404));
    const mounted = await mountGroup(liveState());
    try {
      (buttonOf(mounted.container, "Envoyer un message d'essai") as HTMLElement).click();
      const html = await waitForNote(mounted.container, "Le démon n'a pas reçu le message.");
      expect(html).toContain("Le démon n'a pas reçu le message.");
    } finally {
      await closeGroup(mounted.root, mounted.container);
    }
    // The word holds for a daemon that cannot be reached as well: the same sentence in English.
    const english = await mountGroup(liveState(), { remoteAccessEnabled: true }, "en");
    try {
      (buttonOf(english.container, "Send a test message") as HTMLElement).click();
      const html = await waitForNote(english.container, "The daemon did not receive the message.");
      expect(html).toContain("The daemon did not receive the message.");
    } finally {
      restore();
      await closeGroup(english.root, english.container);
    }
  });

  test("the button waits while its message is on its way, and a second click sends nothing", async () => {
    setStoredToken("token-of-test");
    const asked: AskedRequest[] = [];
    // No initializer: the answer of the gate is written from its callback, and the reading of
    // the variable must not be narrowed to nothing before it.
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const restore = stubFetch((sent) => {
      asked.push(sent);
      return gate.then(() => jsonOf({ sent: 1 }));
    });
    const { container, root } = await mountGroup(liveState());
    try {
      const button = buttonOf(container, "Envoyer un message d'essai") as HTMLElement;
      button.click();
      // The row waits: the button holds the wait of its own request alone.
      const deadline = Date.now() + 2000;
      while (!(button as HTMLButtonElement).disabled && Date.now() < deadline) await sleep(20);
      expect((button as HTMLButtonElement).disabled).toBe(true);
      button.click();
      await sleep(20);
      // The second click sent nothing: the first request still runs.
      expect(asked.length).toBe(1);
      release?.();
      await waitForNote(container, "Message envoyé à Telephone de test.");
      expect(asked.length).toBe(1);
    } finally {
      restore();
      await closeGroup(root, container);
    }
  });

  test("the copy of the link says what the clipboard answered", async () => {
    setStoredToken("token-of-test");
    let refuse = false;
    Object.defineProperty(win.navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async () => {
          if (refuse) throw new Error("The clipboard refused");
        },
      },
    });
    // The way out of the clipboard refuses too: the answer of the helper alone decides the note.
    Object.defineProperty(win.Document.prototype, "execCommand", {
      configurable: true,
      value: () => false,
    });
    const { container, root } = await mountGroup(liveState());
    try {
      (buttonOf(container, "Copier le lien") as HTMLElement).click();
      await waitForNote(container, "Lien copié.");
      refuse = true;
      (buttonOf(container, "Copier le lien") as HTMLElement).click();
      await waitForNote(container, "Le lien n'a pas pu être copié.");
    } finally {
      await closeGroup(root, container);
    }
  });

  test("a QR code that fails leaves the group standing: one line, and the link to copy", async () => {
    // The generator of the code, inside the module the group loads on demand, fails: what shows
    // is one line of words, and the copy of the link keeps its place. The mock is undone before
    // the test ends, so the other files read the real generator. React tells its recovery in the
    // log of the console: the spy holds it back, and the assertion keeps the proof that React
    // saw the error.
    mock.module("qrcode-generator", () => {
      const broken = (): never => {
        throw new Error("chunk not found");
      };
      return { default: broken };
    });
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    try {
      const { container, root } = await mountGroup(liveState());
      try {
        const html = await waitForNote(container, "Le QR code ne s'est pas affiché. Copiez le lien.");
        expect(quiet).toHaveBeenCalled();
        expect(html).toContain("Copier le lien");
        expect(html).not.toContain('aria-label="QR code"');
      } finally {
        await closeGroup(root, container);
      }
    } finally {
      quiet.mockRestore();
      mock.module("qrcode-generator", () => qrcodeGeneratorModule);
    }
  });
});
