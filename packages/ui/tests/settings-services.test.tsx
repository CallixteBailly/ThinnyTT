import { describe, expect, test } from "bun:test";
import { createElement, type ComponentProps, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_SETTINGS } from "@thinnytt/shared";
import type { KeyServiceStatusPayload, OpenConnectorStatusPayload, ServicesStatusPayload } from "../src/api";
import {
  OpenConnectorServiceRow,
  ServicesPaneBody,
  openConnectorAccountLine,
  openConnectorListEpoch,
  openConnectorRuntimeLine,
  openConnectorWays,
} from "../src/components/settings/ServicesPane";
import { SettingsProvider, type SettingsBag } from "../src/components/settings/primitives";
import { LangProvider, type UiLang } from "../src/i18n";
import { INT_DICT, itr } from "../src/integrationsStrings";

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

const ocIdle: OpenConnectorStatusPayload = {
  name: "openconnector",
  configured: false,
  connected: false,
  lastError: null,
  keySaved: false,
  keyFromEnv: false,
  envVar: "THINNY_OPENCONNECTOR_TOKEN",
  origin: null,
  serviceCount: null,
  originSaved: false,
  originFromEnv: false,
  savedOrigin: "",
  adminKeySaved: false,
  adminKeyFromEnv: false,
  mutatingAllowed: false,
  added: [],
  accounts: null,
  accountError: null,
};

function makeServices(patch: Partial<ServicesStatusPayload> = {}): ServicesStatusPayload {
  return {
    linear: keyless,
    notion: { ...keyless, name: "notion" },
    n8n: { ...keyless, name: "n8n" },
    composio: { ...keyless, name: "composio" },
    openconnector: ocIdle,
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
    // Five keys, the token of OpenConnector among them: never shown in clear.
    expect(html.match(/type="password"/g)).toHaveLength(5);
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
    expect(html).toContain("OpenConnector lends the assistant the whole catalog of its runtime");
    expect(html).toContain(
      "Runtime declared: https://connector.oomol.com. Without an API token, nothing is asked for now."
    );
    expect(html).toContain("Run the actions that modify without asking");
    expect(html.match(/type="password"/g)).toHaveLength(5);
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
    // Each tool lent is a name of the assistant: the mono type, on a chip.
    expect(html).toContain(
      "Outils prêtés à l'assistant : <code class=\"is-code\">linear_list_issues</code>, <code class=\"is-code\">composio_gmail_list</code>",
    );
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

  test("gives OpenConnector its group: token, runtime in use, accounts, the list of its services, and a switch at rest", () => {
    const html = renderBody(makeServices());
    expect(html).toMatch(/set-group-title">OpenConnector</);
    expect(html).toContain("OpenConnector prête à l'assistant le catalogue entier de son runtime");
    for (const id of ["set-openconnector-key", "set-openconnector-origin", "set-openconnector-find", "set-openconnector-mutating"]) {
      expect(html).toContain(`id="${id}"`);
    }
    // Without a token, the runtime is the gateway OOMOL hosts, nothing was asked of it.
    expect(html).toContain(
      "Runtime déclaré : https://connector.oomol.com. Sans jeton API, rien n'est demandé pour l'instant."
    );
    // The list of the services is being read all the same: it is the one carried in the app, and
    // nothing on it needs the runtime. Its search has no button: it filters as it is typed.
    expect(html).toContain("Lecture de la liste des services…");
    expect(html).not.toContain(">Chercher<");
    expect(html).not.toContain(">Afficher plus de services<");
    // The switch rests off: an action that modifies waits for the owner.
    expect(html).toMatch(/id="set-openconnector-mutating"[^>]*role="switch"/);
    expect(html).not.toMatch(/id="set-openconnector-mutating"[^>]*checked/);
    expect(html).not.toContain("Oublier l'adresse");
    // Without a token, nothing is said of accounts. ("Sans compte" alone is the name of a filter.)
    expect(html).not.toContain("Aucun compte connecté");
    expect(html).not.toContain("Sans compte : utilisable");
    // No service was added: the block of the added services stands nowhere (the rows of the list, and
    // their "Ajouter", come once the list is read: a row of it is tested apart).
    expect(html).not.toContain("Services ajoutés");
  });

  test("reads the list again for the token, the address and the accounts, and never for a service added", () => {
    // A mark does not take the list back to its first page: only the block of the added services reads again for one.
    expect(openConnectorListEpoch({ ...ocIdle, added: ["github", "slack"] })).toBe(openConnectorListEpoch(ocIdle));
    expect(openConnectorListEpoch({ ...ocIdle, configured: true, keySaved: true })).not.toBe(openConnectorListEpoch(ocIdle));
    expect(openConnectorListEpoch({ ...ocIdle, savedOrigin: "https://runtime.example.org" })).not.toBe(openConnectorListEpoch(ocIdle));
    const account = { id: "c1", service: "github", alias: "work", status: "active", displayName: "GitHub", authType: "oauth2", isDefault: true };
    expect(openConnectorListEpoch({ ...ocIdle, accounts: [account] })).not.toBe(openConnectorListEpoch({ ...ocIdle, accounts: [] }));
    expect(openConnectorListEpoch(null)).toBe(openConnectorListEpoch(null));
  });

  test("stands the added services above the list, and says what is missing before the assistant can use them", () => {
    const html = renderBody(makeServices({ openconnector: { ...ocIdle, added: ["github", "slack", "hackernews"] } }));
    expect(html.indexOf("Services ajoutés")).toBeLessThan(html.indexOf('id="set-openconnector-find"'));
    expect(html).toContain("3 services ajoutés. L'assistant cherche d'abord parmi ces services.");
    expect(html).toContain("Le jeton d'OpenConnector n'est pas enregistré : l'assistant ne peut pas encore utiliser ces services.");
    // The rows of the block are read after the first drawing: the head says so meanwhile.
    expect(html.match(/Lecture des services ajoutés…/g)).toHaveLength(1);
    expect(html).not.toContain(">Retirer<");
    // With the token in place, nothing is said to be missing.
    const ready = renderBody(
      makeServices({ openconnector: { ...ocIdle, configured: true, keySaved: true, added: ["github", "slack", "hackernews"] } }),
    );
    expect(ready).toContain("3 services ajoutés.");
    expect(ready).not.toContain("n'est pas enregistré");
    expect(renderBody(makeServices({ openconnector: { ...ocIdle, added: ["github"] } }), "en")).toContain(
      "1 service added. The assistant looks among these services first.",
    );
  });

  test("says of OpenConnector which runtime it goes to, the size of its catalog, and each account on a line", () => {
    const html = renderBody(
      makeServices({
        openconnector: {
          ...ocIdle,
          configured: true,
          connected: true,
          keySaved: true,
          origin: "https://runtime.example.org",
          originSaved: true,
          savedOrigin: "https://runtime.example.org",
          serviceCount: 1791,
          mutatingAllowed: true,
          accounts: [
            { id: "c1", service: "github", alias: "work", status: "active", displayName: "GitHub", authType: "oauth2", isDefault: true },
            { id: "c2", service: "github", alias: "perso", status: "active", displayName: "GitHub", authType: "api_key", isDefault: false },
            { id: "c3", service: "gmail", alias: null, status: "active", displayName: "Gmail", authType: "oauth2", isDefault: false },
          ],
        },
      }),
    );
    expect(html).toContain("Runtime en cours : https://runtime.example.org");
    expect(html).toContain("1791 services au catalogue");
    expect(html).toContain("work (github), par défaut, perso (github), gmail");
    // With accounts, the way to forget them is named.
    expect(html).toContain("se fait dans la console du runtime : https://runtime.example.org");
    expect(html).toContain("Oublier l'adresse");
    // The switch says that the actions which modify go without asking.
    expect(html).toMatch(/id="set-openconnector-mutating"[^>]*checked=""/);
  });

  test("keeps an address of OpenConnector read from the launch, and says when its accounts cannot be read", () => {
    const fromEnv = renderBody(
      makeServices({
        openconnector: { ...ocIdle, originFromEnv: true, originSaved: true, savedOrigin: "https://env.example.org" },
      }),
    );
    expect(fromEnv).toMatch(/id="set-openconnector-origin"[^>]*disabled/);
    expect(fromEnv).not.toContain("Oublier l'adresse");
    expect(fromEnv).toContain("(fournie au lancement)");
    const unread = renderBody(
      makeServices({ openconnector: { ...ocIdle, configured: true, keySaved: true, accountError: "The accounts were refused" } }),
    );
    expect(unread).toContain("Les comptes n'ont pas pu être lus.");
    expect(unread).toContain("The accounts were refused");
    expect(unread).not.toContain("Aucun compte connecté");
    const empty = renderBody(
      makeServices({ openconnector: { ...ocIdle, configured: true, keySaved: true, accounts: [] } }),
    );
    expect(empty).toContain("Aucun compte connecté pour l'instant.");
    expect(empty).not.toContain("console du runtime");
  });

  test("gives the administrator token its row for a runtime of the owner only, and says whether it is there", () => {
    // The gateway OOMOL hosts takes one key for everything: no row for a second one.
    expect(renderBody(makeServices())).not.toContain('id="set-openconnector-admin-key"');
    const hosted = makeServices({
      openconnector: { ...ocIdle, originSaved: true, savedOrigin: "https://runtime.example.org", origin: "https://runtime.example.org" },
    });
    const none = renderBody(hosted);
    expect(none).toContain('id="set-openconnector-admin-key"');
    expect(none).toContain("Jeton administrateur");
    expect(none).toContain("Seul un runtime hébergé chez toi le demande, pour connecter des comptes depuis ici.");
    // Nothing is there, and nothing is claimed about a runtime that never tested it.
    expect(none).toMatch(/t-idle">Non configuré<\/strong>/);
    expect(none).not.toContain(">Oublier la clé<");
    expect(none.match(/type="password"/g)).toHaveLength(6);

    // Kept: the row says so, without saying that anything was reached, since nothing tests it from here.
    const saved = renderBody({ ...hosted, openconnector: { ...hosted.openconnector, adminKeySaved: true } });
    expect(saved).toMatch(/t-completed">Clé enregistrée\.<\/strong>/);
    expect(saved.match(/>Oublier la clé</g)?.length).toBe(1);
    expect(saved).not.toContain("injoignable");
    // Read from the launch: said, and not forgotten from here.
    const fromEnv = renderBody({ ...hosted, openconnector: { ...hosted.openconnector, adminKeySaved: true, adminKeyFromEnv: true } });
    expect(fromEnv.match(/\(fournie au lancement\)/g)?.length).toBe(1);
    expect(fromEnv).not.toContain(">Oublier la clé<");
    // A key kept for the hosted gateway keeps its row, so that it can be forgotten.
    expect(
      renderBody(makeServices({ openconnector: { ...ocIdle, adminKeySaved: true } }))
    ).toContain('id="set-openconnector-admin-key"');
    // In English.
    expect(renderBody(hosted, "en")).toContain("Administrator token");
  });

  test("names a runtime of OpenConnector by what the daemon could do with it", () => {
    const url = "https://runtime.example.org";
    expect(openConnectorRuntimeLine("fr", { connected: true, configured: true }, url)).toBe(`Runtime en cours : ${url}`);
    expect(openConnectorRuntimeLine("fr", { connected: false, configured: true }, url)).toBe(
      `Runtime déclaré : ${url}. Il ne répond pas pour l'instant.`
    );
    expect(openConnectorRuntimeLine("fr", { connected: false, configured: false }, url)).toBe(
      `Runtime déclaré : ${url}. Sans jeton API, rien n'est demandé pour l'instant.`
    );
    expect(openConnectorRuntimeLine("en", { connected: false, configured: true }, url)).toBe(
      `Runtime declared: ${url}. It does not answer for now.`
    );
    // A token is there and the runtime does not answer: the row still names the runtime it was told to talk to.
    const down = renderBody(
      makeServices({ openconnector: { ...ocIdle, configured: true, keySaved: true, origin: url, originSaved: true, savedOrigin: url, lastError: "refused" } })
    );
    expect(down).toContain(`Runtime déclaré : ${url}. Il ne répond pas pour l'instant.`);
  });
});

describe("a service of the OpenConnector catalog", () => {
  const GITHUB = { service: "github", displayName: "GitHub", categories: ["developer"], authTypes: ["oauth2", "api_key"] };
  const NEWS = { service: "hackernews", displayName: "Hacker News", categories: [], authTypes: ["no_auth"] };
  const ODD = { service: "odd", displayName: "Odd", categories: [], authTypes: ["custom"] };

  function renderRow(patch: Partial<ComponentProps<typeof OpenConnectorServiceRow>>, lang: UiLang = "fr"): string {
    const el: ReactElement = createElement(OpenConnectorServiceRow, {
      service: GITHUB,
      connected: false,
      // A service the owner added: what connects it stands on its row.
      added: true,
      configured: true,
      busy: false,
      waiting: false,
      keyOpen: false,
      keyValue: "",
      onRemove: () => undefined,
      onSignIn: () => undefined,
      onToggleKey: () => undefined,
      onSendKey: () => undefined,
      ...patch,
    });
    return renderToStaticMarkup(
      createElement(LangProvider, { lang }, createElement(SettingsProvider, { value: bag }, el)),
    ).replaceAll("&#x27;", "'");
  }

  test("offers Ajouter on a service not added yet, and what connects it once it is added", () => {
    const fresh = renderRow({ added: false });
    // One button alone: the ways to connect an account come with the mark. It names its service.
    expect(fresh.match(/<button/g)).toHaveLength(1);
    expect(fresh).toContain(">Ajouter<");
    expect(fresh).toContain('aria-label="Ajouter GitHub"');
    expect(fresh).not.toContain(">Connecter GitHub<");
    expect(fresh).not.toContain("Ajouté");
    // Added: the mark, the way to take it out, and the two ways to connect an account.
    const added = renderRow({});
    expect(added).toMatch(/<span class="oc-added-mark">Ajouté<\/span>/);
    expect(added.match(/>Retirer</g)).toHaveLength(1);
    expect(added).toContain('aria-label="Retirer GitHub"');
    expect(added).toContain(">Connecter GitHub<");
    expect(added).toContain(">Utiliser une clé API<");
    // Taken out, and added again: nothing waits for the runtime.
    expect(renderRow({ added: false, configured: false })).toMatch(/<button type="button" class="btn btn-sm"[^>]*>Ajouter</);
    // In English.
    const en = renderRow({}, "en");
    expect(en).toContain(">Added<");
    expect(en.match(/>Remove</g)).toHaveLength(1);
    expect(renderRow({ added: false }, "en")).toContain('aria-label="Add GitHub"');
    expect(renderRow({}, "en")).toContain('aria-label="Remove GitHub"');
    // The field of the key keeps an id of its own on the block of the added services, where the same service can stand too.
    expect(renderRow({ keyOpen: true, scope: "added" })).toContain('id="set-openconnector-key-added-github"');
    // A service without a way of its own is added all the same, and says where it connects from.
    const news = renderRow({ service: NEWS });
    expect(news).toContain(">Retirer<");
    expect(news).not.toContain(">Connecter");
    expect(renderRow({ service: ODD })).toContain("Ce service se connecte depuis la console du runtime.");
    // While something runs, or a sign-in is followed, the mark cannot be taken out.
    expect(renderRow({ busy: true })).toMatch(/<button type="button" class="btn btn-sm" disabled=""[^>]*>Retirer</);
  });

  test("offers a sign-in, or a key sent once, by what it accepts", () => {
    const closed = renderRow({});
    expect(closed).toContain(">Connecter GitHub<");
    // The button names what it does, and closes the field once it is open.
    expect(closed).toContain(">Utiliser une clé API<");
    // With the token in place, all three stand ready.
    expect(closed.match(/<button type="button" class="btn btn-sm" disabled=""[^>]*>(Connecter GitHub|Utiliser une clé API|Retirer)/g)).toBeNull();
    expect(closed).not.toContain('type="password"');
    expect(closed).not.toContain("console du runtime");

    const open = renderRow({ keyOpen: true });
    expect(open).toContain('id="set-openconnector-key-list-github"');
    expect(open).toContain(">Masquer la clé API<");
    expect(open).not.toContain(">Utiliser une clé API<");
    expect(open).toContain('placeholder="Colle la clé de GitHub ici"');
    expect(open).toContain(">Envoyer la clé<");
    // The key goes only once something was typed.
    expect(open).toMatch(/<button type="button" class="btn btn-sm" disabled=""[^>]*>Envoyer la clé</);

    // A service without an account needs none, and one with its own credentials goes through the console.
    const news = renderRow({ service: NEWS });
    expect(news).toContain("Sans compte : utilisable dès que le jeton du runtime est en place.");
    expect(news).not.toContain(">Connecter");
    const odd = renderRow({ service: ODD });
    expect(odd).toContain("Ce service se connecte depuis la console du runtime.");
    expect(odd).not.toContain(">Connecter");
  });

  test("waits for the token of the runtime, and follows one sign-in at a time", () => {
    expect(renderRow({ configured: false })).toMatch(/<button type="button" class="btn btn-sm" disabled=""[^>]*>Connecter GitHub</);
    expect(renderRow({ configured: false })).toMatch(/<button type="button" class="btn btn-sm" disabled=""[^>]*>Utiliser une clé API</);
    const waiting = renderRow({ waiting: true, note: "En attente de ta signature dans le navigateur" });
    expect(waiting).toMatch(/<button type="button" class="btn btn-sm" disabled=""[^>]*>Connecter GitHub</);
    expect(waiting).toContain("En attente de ta signature dans le navigateur");
    // A service that has an account says so.
    expect(renderRow({ connected: true })).toMatch(/developer, Connecté/);
    // In English, the same.
    expect(renderRow({}, "en")).toContain(">Connect GitHub<");
    expect(renderRow({ keyOpen: true }, "en")).toContain('placeholder="Paste the key of GitHub here"');
  });

  test("reads how a service connects, and names an account on one line", () => {
    expect(openConnectorWays(GITHUB)).toEqual({ signIn: true, apiKey: true, noAuth: false });
    expect(openConnectorWays(NEWS)).toEqual({ signIn: false, apiKey: false, noAuth: true });
    expect(openConnectorWays(ODD)).toEqual({ signIn: false, apiKey: false, noAuth: false });
    const base = { id: "c", service: "github", alias: "work", status: "active", displayName: "GitHub", authType: "oauth2", isDefault: false };
    expect(openConnectorAccountLine("fr", base)).toBe("work (github)");
    expect(openConnectorAccountLine("fr", { ...base, isDefault: true })).toBe("work (github), par défaut");
    expect(openConnectorAccountLine("fr", { ...base, alias: null })).toBe("github");
    expect(openConnectorAccountLine("en", { ...base, isDefault: true })).toBe("work (github), the default");
  });
});

describe("the words of the outside services", () => {
  test("say the same things in both languages", () => {
    expect(Object.keys(INT_DICT.en).sort()).toEqual(Object.keys(INT_DICT.fr).sort());
    for (const lang of ["fr", "en"] as const) {
      for (const text of Object.values(INT_DICT[lang])) {
        expect(text).not.toContain(String.fromCharCode(0x2014));
        expect(text).not.toMatch(NO_PICTOGRAPH);
      }
    }
    expect(itr("fr", "ocSignInConnected", { service: "GitHub" })).toBe("GitHub est connecté.");
    expect(itr("fr", "ocKeyConnected", { alias: "work", service: "github" })).toBe("Compte connecté : work (github).");
    expect(itr("en", "ocServiceCount", { count: 1791 })).toBe("1791 services in the catalog");
  });

  test("fill their placeholders and say the refusal of a key", () => {
    expect(itr("fr", "connectService", { service: "Gmail" })).toBe("Connecter Gmail");
    expect(itr("en", "browserReady")).toBe("Available");
    expect(itr("fr", "toolsLent", { tools: "linear_list_issues, composio_gmail_list" })).toBe(
      "Outils prêtés à l'assistant : linear_list_issues, composio_gmail_list",
    );
    expect(itr("fr", "keyRefused")).toBe("Clé refusée : une seule ligne, sans espace ni guillemet.");
    expect(itr("en", "vaultTitle")).toBe("Vault");
  });
});
