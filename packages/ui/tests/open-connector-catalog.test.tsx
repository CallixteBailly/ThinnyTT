import { describe, expect, test } from "bun:test";
import { createElement, type ComponentProps, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_SETTINGS } from "@thinnytt/shared";
import type { OpenConnectorCatalogPayload, OpenConnectorCatalogQuery, OpenConnectorStatusPayload } from "../src/api";
import {
  OpenConnectorAdded,
  OpenConnectorAddedBody,
  OpenConnectorCatalog,
  OpenConnectorCatalogBody,
} from "../src/components/settings/OpenConnectorCatalog";
import { OpenConnectorServiceRow } from "../src/components/settings/ServicesPane";
import { SettingsProvider, type SettingsBag } from "../src/components/settings/primitives";
import { LangProvider, type UiLang } from "../src/i18n";
import { itr } from "../src/integrationsStrings";
import {
  ADDED_PAGE,
  ADDED_VIEW_FIRST,
  CATALOG_DEBOUNCE_MS,
  CATALOG_FILTERS_NONE,
  CATALOG_PAGE,
  CATALOG_VIEW_FIRST,
  CATALOG_WAYS,
  addedHeadLine,
  addedNote,
  appendPage,
  catalogCountLine,
  catalogDelayMs,
  catalogQuery,
  catalogSourceLine,
  createAddedReader,
  createCatalogFeed,
  scenarioLabel,
  serviceFacts,
  type AddedView,
  type CatalogView,
} from "../src/openConnectorCatalog";

// No emoji, no pictograph, no arrow: the words carry the meaning alone.
const NO_PICTOGRAPH = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;
const EM_DASH = String.fromCharCode(0x2014);

const bag: SettingsBag = {
  settings: { ...DEFAULT_SETTINGS },
  agents: [],
  change: async () => true,
  status: { catalog: null, assistantKeySaved: false, computerUse: null },
  setAssistantKeySaved: () => undefined,
  setComputerUse: () => undefined,
};

const SCENARIOS = ["ai", "communication", "cross-border-ecommerce", "data-storage", "developer", "investment", "marketing", "other", "productivity"];

const GITHUB = {
  service: "github",
  displayName: "GitHub",
  categories: ["Developer Tools"],
  authTypes: ["oauth2", "api_key", "custom_credential"],
  homepageUrl: "https://github.com",
  scenario: "developer",
  actionCount: 147,
  reads: 81,
  writes: 36,
  destructive: 30,
  inRuntime: true,
  added: false,
};
const NEWS = {
  service: "hackernews",
  displayName: "Hacker News",
  categories: ["Social"],
  authTypes: ["no_auth"],
  homepageUrl: "https://news.ycombinator.com",
  scenario: "marketing",
  actionCount: 14,
  reads: 14,
  writes: 0,
  destructive: 0,
  inRuntime: true,
  added: false,
};
const FRESH = {
  service: "brandnew",
  displayName: "Brand New",
  categories: [],
  authTypes: ["api_key"],
  homepageUrl: null,
  scenario: "",
  actionCount: null,
  reads: 0,
  writes: 0,
  destructive: 0,
  inRuntime: true,
  added: false,
};
const GONE = { ...NEWS, service: "oldone", displayName: "Old One", inRuntime: false };

const NOTICE = "Catalog of OpenConnector v1.12.1 (https://github.com/oomol-lab/open-connector), under the OpenConnector License.";

function page(patch: Partial<OpenConnectorCatalogPayload> = {}): OpenConnectorCatalogPayload {
  return {
    source: "bundled",
    version: "v1.12.1",
    generatedAt: "2026-12-19",
    notice: NOTICE,
    all: 1788,
    total: 1788,
    offset: 0,
    limit: CATALOG_PAGE,
    scenarios: SCENARIOS,
    services: [GITHUB, NEWS],
    actionMatches: {},
    ...patch,
  };
}

function status(patch: Partial<OpenConnectorStatusPayload> = {}): OpenConnectorStatusPayload {
  return {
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
    ...patch,
  };
}

function renderList(view: CatalogView, patch: Partial<ComponentProps<typeof OpenConnectorCatalogBody>> = {}, lang: UiLang = "fr"): string {
  const el: ReactElement = createElement(OpenConnectorCatalogBody, {
    view,
    filters: CATALOG_FILTERS_NONE,
    scenarios: SCENARIOS,
    status: status(),
    busy: false,
    waiting: false,
    keyFor: null,
    keyValue: "",
    noticeOf: () => "",
    onFilters: () => undefined,
    onMore: () => undefined,
    onAdd: () => undefined,
    onRemove: () => undefined,
    onSignIn: () => undefined,
    onToggleKey: () => undefined,
    onKeyChange: () => undefined,
    onSendKey: () => undefined,
    ...patch,
  });
  return renderToStaticMarkup(
    createElement(LangProvider, { lang }, createElement(SettingsProvider, { value: bag }, el)),
  ).replaceAll("&#x27;", "'");
}

/** A promise settled by hand, for a daemon that answers when the test says so. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const settle = async () => {
  for (let turn = 0; turn < 6; turn += 1) await Promise.resolve();
};

describe("what the list asks the daemon", () => {
  test("asks a page of sixty rows from the start, with the search trimmed and the filters as they stand", () => {
    expect(CATALOG_PAGE).toBe(60);
    expect(catalogQuery({ q: "  github  ", way: "", scenario: "" }, 0)).toEqual({ q: "github", way: "", scenario: "", offset: 0, limit: 60 });
    expect(catalogQuery({ q: "mail", way: "oauth2", scenario: "communication" }, 120)).toEqual({
      q: "mail",
      way: "oauth2",
      scenario: "communication",
      offset: 120,
      limit: 60,
    });
  });

  test("names every way of connecting and every field, in both languages, and keeps a name it does not know", () => {
    expect(CATALOG_WAYS.map((item) => item.way)).toEqual(["", "no_auth", "api_key", "oauth2", "custom_credential", "connected"]);
    expect(scenarioLabel("fr", "")).toBe("Tous les domaines");
    expect(scenarioLabel("en", "")).toBe("Every field");
    expect(scenarioLabel("fr", "cross-border-ecommerce")).toBe("E-commerce transfrontalier");
    expect(scenarioLabel("en", "data-storage")).toBe("Data storage");
    expect(scenarioLabel("fr", "a-field-nobody-knows")).toBe("a-field-nobody-knows");
  });

  test("waits a stroke before asking for a search as it is typed, and asks at once for a filter or for a search emptied", () => {
    expect(CATALOG_DEBOUNCE_MS).toBeGreaterThan(0);
    expect(CATALOG_DEBOUNCE_MS).toBeLessThanOrEqual(200);
    expect(catalogDelayMs({ q: "git", way: "", scenario: "" })).toBe(CATALOG_DEBOUNCE_MS);
    expect(catalogDelayMs({ q: "  ", way: "oauth2", scenario: "ai" })).toBe(0);
    expect(catalogDelayMs(CATALOG_FILTERS_NONE)).toBe(0);
  });

  test("puts the page after the last one for the rest of the list: the rows follow, the totals are those of the last page", () => {
    const first = page({ total: 130, services: [GITHUB, NEWS], actionMatches: { github: ["Create an issue in a GitHub repository."] } });
    const next = page({ total: 130, offset: 2, services: [FRESH], actionMatches: { brandnew: ["Do a thing."] }, source: "runtime" });
    const whole = appendPage(first, next);
    expect(whole.services.map((service) => service.service)).toEqual(["github", "hackernews", "brandnew"]);
    expect(whole).toMatchObject({ total: 130, offset: 0, source: "runtime", notice: NOTICE });
    expect(whole.actionMatches).toEqual({ github: ["Create an issue in a GitHub repository."], brandnew: ["Do a thing."] });
    // The same row is not shown twice when the list moved between two pages.
    const again = appendPage(first, page({ total: 130, offset: 1, services: [NEWS, FRESH] }));
    expect(again.services.map((service) => service.service)).toEqual(["github", "hackernews", "brandnew"]);
  });
});

describe("what the list says of itself", () => {
  test("says where it comes from, and how many services it holds", () => {
    expect(catalogSourceLine("fr", page(), status())).toBe(
      "Liste embarquée d'OpenConnector v1.12.1 : 1788 services. Enregistre le jeton API ci-dessus pour connecter un compte."
    );
    expect(catalogSourceLine("en", page(), status())).toBe(
      "List carried in the app, from OpenConnector v1.12.1: 1788 services. Save the API token above to connect an account."
    );
    expect(catalogSourceLine("fr", page(), status({ configured: true }))).toBe(
      "Liste embarquée d'OpenConnector v1.12.1 : 1788 services. Le runtime n'a pas répondu."
    );
    expect(catalogSourceLine("fr", page({ source: "runtime", all: 1791 }), status({ configured: true, connected: true }))).toBe(
      "Liste du runtime : 1791 services."
    );
    expect(catalogSourceLine("en", page({ source: "runtime" }), status({ configured: true, connected: true }))).toBe("List of the runtime: 1788 services.");
  });

  test("counts the rows shown when the list is cut, and says nothing when everything is there", () => {
    expect(catalogCountLine("fr", page({ total: 2 }))).toBe("");
    const sixty = Array.from({ length: CATALOG_PAGE }, (_, index) => ({ ...GITHUB, service: `svc${index}` }));
    expect(catalogCountLine("fr", page({ total: 243, services: sixty }))).toBe("60 services affichés sur 243.");
    expect(catalogCountLine("en", page({ total: 243, services: sixty }))).toBe("60 of 243 services shown.");
    // What is shown is what the page holds, not its limit.
    expect(catalogCountLine("fr", page({ total: 3, services: [GITHUB], limit: 60 }))).toBe("1 service affiché sur 3.");
    expect(catalogCountLine("en", page({ total: 3, services: [GITHUB], limit: 60 }))).toBe("1 of 3 services shown.");
  });

  test("says of a service how many actions it has, what they do, and whether the runtime still lists it", () => {
    expect(serviceFacts("fr", GITHUB)).toEqual({ facts: ["147 actions"], note: "81 lectures, 36 écritures, 30 suppressions" });
    expect(serviceFacts("en", GITHUB)).toEqual({ facts: ["147 actions"], note: "81 reads, 36 writes, 30 deletions" });
    // One is said in the singular, and what is null is left out: never "1 écritures" nor "0 suppressions".
    expect(serviceFacts("fr", { ...NEWS, actionCount: 1, writes: 1, destructive: 1 })).toEqual({ facts: ["1 action"], note: "14 lectures, 1 écriture, 1 suppression" });
    expect(serviceFacts("en", { ...NEWS, writes: 1, destructive: 1 })).toEqual({ facts: ["14 actions"], note: "14 reads, 1 write, 1 deletion" });
    expect(serviceFacts("fr", { ...NEWS, writes: 2, destructive: 3 })).toEqual({ facts: ["14 actions"], note: "14 lectures, 2 écritures, 3 suppressions" });
    expect(serviceFacts("fr", FRESH)).toEqual({ facts: ["Nombre d'actions inconnu"], note: "" });
    expect(serviceFacts("fr", GONE)).toEqual({ facts: ["14 actions"], note: "Absent de la liste du runtime" });
    expect(serviceFacts("en", GONE).note).toBe("Not in the list of the runtime");
  });
});

describe("the reading of the list", () => {
  test("asks at once, and shows the page once it came", async () => {
    const answers: CatalogView[] = [];
    const first = deferred<OpenConnectorCatalogPayload>();
    const asked: unknown[] = [];
    const feed = createCatalogFeed(
      (query) => {
        asked.push(query);
        return first.promise;
      },
      (view) => answers.push(view),
    );
    expect(CATALOG_DEBOUNCE_MS).toBeLessThanOrEqual(200);
    feed.search({ q: "git", way: "", scenario: "" });
    expect(asked).toEqual([catalogQuery({ q: "git", way: "", scenario: "" }, 0)]);
    expect(answers).toEqual([{ page: null, state: "reading" }]);
    first.resolve(page({ total: 9 }));
    await settle();
    expect(answers.at(-1)).toEqual({ page: page({ total: 9 }), state: "ready" });
  });

  test("shows the answer of the last search alone: an earlier one that comes late is dropped", async () => {
    const answers: CatalogView[] = [];
    const slow = deferred<OpenConnectorCatalogPayload>();
    const quick = deferred<OpenConnectorCatalogPayload>();
    let calls = 0;
    const feed = createCatalogFeed(
      () => (++calls === 1 ? slow.promise : quick.promise),
      (view) => answers.push(view),
    );
    feed.search({ q: "g", way: "", scenario: "" });
    feed.search({ q: "github", way: "", scenario: "" });
    slow.resolve(page({ total: 400, services: [NEWS] }));
    await settle();
    expect(answers.at(-1)).toEqual({ page: null, state: "reading" });
    quick.resolve(page({ total: 9, services: [GITHUB] }));
    await settle();
    expect(answers.at(-1)).toEqual({ page: page({ total: 9, services: [GITHUB] }), state: "ready" });
  });

  test("reads the rest of the list from where it stopped, once, and stops at the end", async () => {
    const answers: CatalogView[] = [];
    const asked: unknown[] = [];
    const next = deferred<OpenConnectorCatalogPayload>();
    let calls = 0;
    const feed = createCatalogFeed(
      (query) => {
        asked.push(query);
        calls += 1;
        return calls === 1 ? Promise.resolve(page({ total: 130 })) : next.promise;
      },
      (view) => answers.push(view),
    );
    feed.search({ q: "git", way: "api_key", scenario: "" });
    await settle();
    // The list was cut at two rows and holds three.
    feed.more();
    feed.more();
    expect(asked.at(-1)).toEqual({ q: "git", way: "api_key", scenario: "", offset: 2, limit: 60 });
    expect(answers.at(-1)).toEqual({ page: page({ total: 130 }), state: "appending" });
    next.resolve(page({ total: 3, offset: 2, services: [FRESH] }));
    await settle();
    expect(answers.at(-1)).toMatchObject({ state: "ready", page: { total: 3, services: [GITHUB, NEWS, FRESH] } });
    // Everything is there: nothing more is asked.
    const before = asked.length;
    feed.more();
    expect(asked).toHaveLength(before);
  });

  test("keeps the list when its rest could not be read, and drops a rest that comes after a new search", async () => {
    const answers: CatalogView[] = [];
    const failing = deferred<OpenConnectorCatalogPayload>();
    const late = deferred<OpenConnectorCatalogPayload>();
    let calls = 0;
    const feed = createCatalogFeed(
      () => {
        calls += 1;
        if (calls === 1) return Promise.resolve(page({ total: 130 }));
        if (calls === 2) return failing.promise;
        if (calls === 3) return late.promise;
        return Promise.resolve(page({ total: 1, services: [FRESH] }));
      },
      (view) => answers.push(view),
    );
    feed.search({ q: "git", way: "", scenario: "" });
    await settle();
    feed.more();
    failing.reject(new Error("The daemon is gone"));
    await settle();
    expect(answers.at(-1)).toEqual({ page: page({ total: 130 }), state: "moreFailed" });

    feed.more();
    feed.search({ q: "news", way: "", scenario: "" });
    late.resolve(page({ total: 130, offset: 2, services: [GONE] }));
    await settle();
    expect(answers.at(-1)).toMatchObject({ state: "ready", page: { services: [FRESH] } });

    // A failed first page says so, and keeps nothing of the list before.
    const broken = deferred<OpenConnectorCatalogPayload>();
    let last = 0;
    const second = createCatalogFeed(
      () => (++last === 1 ? Promise.resolve(page()) : broken.promise),
      (view) => answers.push(view),
    );
    second.search({ q: "", way: "", scenario: "" });
    await settle();
    second.search({ q: "zz", way: "", scenario: "" });
    broken.reject(new Error("refused"));
    await settle();
    expect(answers.at(-1)).toEqual({ page: null, state: "failed" });
  });

  test("does not read the rest before the first page is there", () => {
    const answers: CatalogView[] = [];
    let asked = 0;
    const feed = createCatalogFeed(
      () => {
        asked += 1;
        return new Promise<OpenConnectorCatalogPayload>(() => undefined);
      },
      (view) => answers.push(view),
    );
    feed.more();
    expect(asked).toBe(0);
    expect(answers).toEqual([]);
    expect(CATALOG_VIEW_FIRST).toEqual({ page: null, state: "reading" });
  });

  test("keeps the rows read before while a new page is read, and drops them when it cannot be read", async () => {
    const answers: CatalogView[] = [];
    const next = deferred<OpenConnectorCatalogPayload>();
    let calls = 0;
    const feed = createCatalogFeed(
      () => (++calls === 1 ? Promise.resolve(page({ total: 2, services: [GITHUB, NEWS] })) : next.promise),
      (view) => answers.push(view),
    );
    feed.search({ q: "", way: "", scenario: "" });
    await settle();
    feed.search({ q: "git", way: "", scenario: "" });
    // The rows of before stay under the line that says the list is being read: a word typed does not empty the list.
    expect(answers.at(-1)).toEqual({ page: page({ total: 2, services: [GITHUB, NEWS] }), state: "reading" });
    // Their rest is not asked for meanwhile.
    feed.more();
    expect(calls).toBe(2);
    next.resolve(page({ total: 1, services: [GITHUB] }));
    await settle();
    expect(answers.at(-1)).toEqual({ page: page({ total: 1, services: [GITHUB] }), state: "ready" });

    // A page that cannot be read leaves nothing of the rows before: what is shown is what was answered.
    const broken = deferred<OpenConnectorCatalogPayload>();
    let again = 0;
    const second = createCatalogFeed(
      () => (++again === 1 ? Promise.resolve(page({ total: 2, services: [GITHUB, NEWS] })) : broken.promise),
      (view) => answers.push(view),
    );
    second.search({ q: "", way: "", scenario: "" });
    await settle();
    second.search({ q: "zz", way: "", scenario: "" });
    expect(answers.at(-1)).toMatchObject({ state: "reading", page: { total: 2 } });
    broken.reject(new Error("refused"));
    await settle();
    expect(answers.at(-1)).toEqual({ page: null, state: "failed" });
    // After a failure, nothing of before is kept either.
    second.search({ q: "zzz", way: "", scenario: "" });
    expect(answers.at(-1)).toEqual({ page: null, state: "reading" });
  });
});

describe("the list of the services in the settings", () => {
  test("opens on a search that filters as you type, with the ways of connecting and the fields", () => {
    const html = renderList(CATALOG_VIEW_FIRST);
    expect(html).toContain('id="set-openconnector-find"');
    expect(html).toContain('placeholder="Cherche un service ou ce qu\'il fait (github, envoyer un email)"');
    // No button to press: the list follows what is typed.
    expect(html).not.toContain(">Chercher<");
    expect(html).toMatch(/<div class="seg oc-catalog-ways" role="group" aria-label="Mode de connexion">/);
    for (const label of ["Tous", "Sans compte", "Clé API", "Signature", "Identifiants propres", "Connectés"]) {
      expect(html).toContain(`>${label}</button>`);
    }
    expect(html).toMatch(/aria-label="Mode de connexion"[\s\S]*?<button type="button" class="seg-btn is-on" aria-pressed="true">Tous</);
    expect(html).toMatch(/aria-label="Domaine"[\s\S]*?<option value="" selected="">Tous les domaines/);
    for (const field of SCENARIOS) expect(html).toContain(`<option value="${field}">`);
    // Nothing came yet: the list says it is being read, and shows no row and no way to ask for more.
    expect(html).toContain("Lecture de la liste des services…");
    expect(html).not.toContain("Afficher plus de services");
    expect(html).not.toContain("Connecter GitHub");
    expect(html).not.toContain("<li");
    expect(html).not.toContain(EM_DASH);
    expect(html).not.toMatch(NO_PICTOGRAPH);
    const en = renderList(CATALOG_VIEW_FIRST, {}, "en");
    expect(en).toContain("Reading the list of services…");
    expect(en).toContain('aria-label="Way of connecting"');
    expect(en).toContain(">Sign-in</button>");
  });

  test("shows the rows of a page with their actions, the way to read the rest, and the source of the list", () => {
    const html = renderList(
      { page: page({ total: 130, actionMatches: { github: ["Create an issue in a GitHub repository.", "List pull requests."] } }), state: "ready" },
      {
        status: status({ serviceCount: 1788 }),
        filters: { q: "issue", way: "", scenario: "" },
      },
    );
    // Where the list comes from, and how many rows are shown.
    expect(html).toContain(
      "Liste embarquée d'OpenConnector v1.12.1 : 1788 services. Enregistre le jeton API ci-dessus pour connecter un compte."
    );
    expect(html).toContain("2 services affichés sur 130.");
    expect(html).toContain(NOTICE);
    // A row: its name, a link to its site, its categories, its actions.
    expect(html).toContain('<a class="oc-service-name" href="https://github.com"');
    expect(html).toMatch(/Developer Tools, 147 actions/);
    expect(html).toContain("81 lectures, 36 écritures, 30 suppressions");
    expect(html).toContain("Create an issue in a GitHub repository.");
    expect(html).toContain("List pull requests.");
    expect(html).toContain("Social, 14 actions, Sans compte");
    expect(html).toMatch(/>Afficher plus de services</);
    // A service not added yet offers "Ajouter" alone: the ways to connect an account come with the mark.
    expect(html.match(/>Ajouter<\/button>/g)).toHaveLength(2);
    expect(html).not.toContain("Connecter GitHub");
    expect(html).not.toContain("Ajouté");
    // An added service: its mark, the way to take it out, and its ways to connect, waiting for the token in view.
    const added = renderList(
      { page: page({ total: 130, services: [{ ...GITHUB, added: true }, NEWS] }), state: "ready" },
      {
        status: status({ serviceCount: 1788, added: ["github"] }),
        filters: { q: "issue", way: "", scenario: "" },
        noticeOf: (area) => (area === "oc-add:github" ? "GitHub ajouté." : ""),
      },
    );
    expect(added).toMatch(/<span class="oc-added-mark">Ajouté<\/span>/);
    expect(added.match(/>Retirer<\/button>/g)).toHaveLength(1);
    expect(added).toMatch(/disabled=""[^>]*>Connecter GitHub</);
    expect(added).toMatch(/disabled=""[^>]*>Utiliser une clé API</);
    expect(added.match(/>Ajouter<\/button>/g)).toHaveLength(1);
    expect(added).toContain("GitHub ajouté.");
    // The field keeps what was typed.
    expect(html).toMatch(/id="set-openconnector-find"[^>]*value="issue"/);
  });

  test("names a service the runtime lists but no longer finds, and one it lists alone", () => {
    const html = renderList(
      { page: page({ source: "runtime", services: [GONE, FRESH], total: 2 }), state: "ready" },
      { status: status({ configured: true, connected: true, keySaved: true }), filters: { q: "", way: "connected", scenario: "" } },
    );
    expect(html).toContain("Liste du runtime : 1788 services.");
    expect(html).toContain("Absent de la liste du runtime");
    expect(html).toContain("Nombre d'actions inconnu");
    expect(html).not.toContain("Afficher plus de services");
    expect(html).toMatch(/aria-pressed="true">Connectés</);
    expect(html).not.toContain("Enregistre le jeton API");
  });

  test("says when nothing answers, when the list could not be read, and when the rest could not", () => {
    expect(renderList({ page: page({ total: 0, services: [] }), state: "ready" }, { filters: { q: "zzz", way: "", scenario: "" } })).toContain(
      "Aucun service ne répond à « zzz »."
    );
    expect(
      renderList({ page: page({ total: 0, services: [] }), state: "ready" }, { filters: { q: "", way: "oauth2", scenario: "ai" } }),
    ).toContain("Aucun service ne répond à ces filtres.");
    expect(renderList({ page: null, state: "failed" })).toContain("La liste des services n'a pas pu être lue.");
    expect(renderList({ page: page({ total: 130 }), state: "moreFailed" })).toContain("La suite de la liste n'a pas pu être lue. Réessaie.");
    expect(renderList({ page: page({ total: 130 }), state: "moreFailed" })).toContain(">Ajouter</button>");
    expect(renderList({ page: page({ total: 130 }), state: "appending" })).toContain("Lecture de la suite…");
    // While a new page is read, the rows read before stay, under the line that says so; their rest waits.
    const kept = renderList({ page: page({ total: 130 }), state: "reading" }, { filters: { q: "git", way: "", scenario: "" } });
    expect(kept).toContain("Lecture de la liste des services…");
    expect(kept).toContain(">Ajouter</button>");
    expect(kept).toMatch(/<button type="button" class="btn btn-sm" disabled="">Afficher plus de services</);
  });

  test("reads the mark of a service in the status, so that a service just added shows it before any page is read again", () => {
    const justAdded = renderList(
      { page: page({ total: 1, services: [GITHUB] }), state: "ready" },
      { status: status({ added: ["github"] }) },
    );
    expect(justAdded).toMatch(/<span class="oc-added-mark">Ajouté<\/span>/);
    expect(justAdded.match(/>Retirer</g)).toHaveLength(1);
    expect(justAdded).toMatch(/disabled=""[^>]*>Connecter GitHub</);
    // Taken out since the page was read: the status is read over the page.
    const gone = renderList({ page: page({ total: 1, services: [{ ...GITHUB, added: true }] }), state: "ready" });
    expect(gone.match(/>Ajouter<\/button>/g)).toHaveLength(1);
    expect(gone).not.toContain("Ajouté");
    expect(gone).not.toContain("Connecter GitHub");
  });

  test("waits, on its rows, for the token and for one sign-in at a time, as the search of before did", () => {
    const slack = { ...GITHUB, service: "slack", displayName: "Slack", categories: [], homepageUrl: null };
    const notion = { ...slack, service: "notion", displayName: "Notion", added: true };
    const html = renderList(
      { page: page({ total: 3, services: [GITHUB, slack, notion] }), state: "ready" },
      {
        status: status({
          configured: true,
          connected: true,
          added: ["notion"],
          accounts: [{ id: "c1", service: "github", alias: "work", status: "active", displayName: "Alex", authType: "oauth2", isDefault: true }],
        }),
        waiting: true,
        noticeOf: (area) => (area === "oc:slack" ? "En attente de ta signature dans le navigateur" : ""),
      },
    );
    // The account of GitHub is said on its row, and its ways to connect stand since an account is there.
    expect(html).toMatch(/Developer Tools, 147 actions, Connecté/);
    // Slack was not added: it offers "Ajouter" alone, and the sign-in being followed is said on its row all the same.
    expect(html).toContain("En attente de ta signature dans le navigateur");
    // A sign-in being followed stops the ways to connect of every row that has them.
    expect(html.match(/<button type="button" class="btn btn-sm" disabled=""[^>]*>Connecter (GitHub|Notion)</g)).toHaveLength(2);
    expect(html).not.toContain(">Connecter Slack<");
    expect(html.match(/>Ajouter<\/button>/g)).toHaveLength(2);
    expect(html.match(/>Retirer<\/button>/g)).toHaveLength(1);
    // With no token and nothing added, each row offers its "Ajouter", ready all the same: the mark needs no runtime.
    const locked = renderList({ page: page({ total: 2, services: [GITHUB, slack] }), state: "ready" });
    expect(locked.match(/<button type="button" class="btn btn-sm"[^>]*>Ajouter<\/button>/g)).toHaveLength(2);
    expect(locked).not.toContain("Connecter");
  });
});

describe("a row of the list", () => {
  const base: ComponentProps<typeof OpenConnectorServiceRow> = {
    service: { service: "github", displayName: "GitHub", categories: ["Developer Tools"], authTypes: ["oauth2", "api_key"] },
    connected: false,
    added: false,
    configured: true,
    busy: false,
    waiting: false,
    keyOpen: false,
    keyValue: "",
    onAdd: () => undefined,
    onRemove: () => undefined,
    onSignIn: () => undefined,
    onToggleKey: () => undefined,
    onKeyChange: () => undefined,
    onSendKey: () => undefined,
  };
  const renderRow = (patch: Partial<ComponentProps<typeof OpenConnectorServiceRow>>, lang: UiLang = "fr"): string =>
    renderToStaticMarkup(
      createElement(LangProvider, { lang }, createElement(SettingsProvider, { value: bag }, createElement(OpenConnectorServiceRow, { ...base, ...patch }))),
    ).replaceAll("&#x27;", "'");

  test("stays as it was without the new facts, and takes them when they come", () => {
    expect(renderRow({})).toContain("Developer Tools");
    expect(renderRow({})).not.toContain("actions");
    expect(renderRow({})).not.toContain("<a");
    // Not added: the row offers to add it, and nothing else.
    expect(renderRow({})).toContain(">Ajouter</button>");
    expect(renderRow({ added: true })).toContain(">Connecter GitHub<");
    const full = renderRow({
      facts: ["147 actions"],
      note: "81 lectures, 36 écritures, 30 suppressions",
      titles: ["Create an issue in a GitHub repository."],
      homepageUrl: "https://github.com",
    });
    expect(full).toContain("Developer Tools, 147 actions");
    expect(full).toContain("81 lectures, 36 écritures, 30 suppressions");
    expect(full).toContain("Create an issue in a GitHub repository.");
    // The name opens the site of the service in the browser, never in the console.
    expect(full).toMatch(/<a class="oc-service-name" href="https:\/\/github.com"/);
    expect(full).toContain("Site de GitHub");
    // A note of the moment (a sign-in being followed) is said before what the list knows.
    expect(renderRow({ note: "En attente de ta signature", facts: ["147 actions"] })).toContain("En attente de ta signature");
    // A home page that is not an http or https address opens nothing.
    expect(renderRow({ homepageUrl: "javascript:alert(1)" })).not.toContain("<a");
    expect(renderRow({ homepageUrl: "https://github.com" }, "en")).toContain("Site of GitHub");
  });

  test("shows the logo of a service at the left of its name, and the first letter of its name when the interface carries none", () => {
    // The GitHub mark is drawn in dark ink alone: the style inverts it on a dark theme. The file is asked for at once: sixty
    // of them make nothing next to the rest of the page, and a logo that arrives late moves every name under the eye.
    expect(renderRow({})).toContain('<span class="set-row-label oc-service-head"><img class="oc-logo is-ink" src="openconnector-logos/github.svg" alt="" width="20" height="20"/>GitHub</span>');
    // With a site, the name alone opens it: the logo stays outside the link.
    expect(renderRow({ homepageUrl: "https://github.com" })).toMatch(/<img class="oc-logo[^"]*" src="openconnector-logos\/github\.svg"[^>]*><a class="oc-service-name" href="https:\/\/github\.com"/);
    expect(renderRow({ service: { service: "brandnew", displayName: "Brand New", categories: [], authTypes: ["api_key"] } })).toContain('<span class="oc-logo oc-logo-initial" aria-hidden="true">B</span>Brand New');
    // The logo says nothing to a reader of the screen: the name stands next to it.
    expect(renderRow({}).match(/alt=""/g)).toHaveLength(1);
  });

  test("says of a service without an account that it needs none, once, and never that it connects from the console", () => {
    const free = { service: "hackernews", displayName: "Hacker News", categories: ["Social"], authTypes: ["no_auth"] };
    const html = renderRow({ service: free, added: true });
    expect(html.match(/Sans compte : utilisable dès que le jeton du runtime est en place\./g)).toHaveLength(1);
    expect(html).not.toContain("console du runtime");
    // Nothing to connect: the row offers only to take the service out.
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain(">Retirer</button>");
    // A service whose only way is neither a sign-in, a key nor the absence of an account is said so.
    expect(renderRow({ service: { ...free, authTypes: ["custom_credential"] }, added: true })).toContain("Ce service se connecte depuis la console du runtime.");
    expect(renderRow({ service: { ...free, service: "both", authTypes: ["no_auth", "oauth2"] }, added: true })).not.toContain("console du runtime");
  });
});

describe("the block of the added services", () => {
  test("is asked one page of the added services, is read again at each change, and keeps its rows when it cannot be read", async () => {
    const answers: AddedView[] = [];
    const asked: OpenConnectorCatalogQuery[] = [];
    const first = deferred<OpenConnectorCatalogPayload>();
    const reader = createAddedReader(
      (query) => {
        asked.push(query);
        return first.promise;
      },
      (view) => answers.push(view),
    );
    reader.load();
    expect(asked).toEqual([{ q: "", way: "added", scenario: "", offset: 0, limit: ADDED_PAGE }]);
    // The most the daemon answers, since the owner can add two hundred services.
    expect(ADDED_PAGE).toBe(200);
    expect(answers).toEqual([{ page: null, state: "reading", stale: false }]);
    const read = page({ total: 2, services: [{ ...GITHUB, added: true }, { ...NEWS, added: true }] });
    first.resolve(read);
    await settle();
    expect(answers[1]).toEqual({ page: read, state: "ready", stale: false });

    // Read again: the rows read before stay while the block is read, and an answer that comes after another reading is dropped.
    const second = deferred<OpenConnectorCatalogPayload>();
    const third = deferred<OpenConnectorCatalogPayload>();
    let turn = 0;
    const late = createAddedReader(
      () => (++turn === 1 ? second : third).promise,
      (view) => answers.push(view),
    );
    answers.length = 0;
    late.load();
    late.load();
    expect(answers).toEqual([
      { page: null, state: "reading", stale: false },
      { page: null, state: "reading", stale: false },
    ]);
    const last = page({ total: 1, services: [{ ...NEWS, added: true }] });
    third.resolve(last);
    await settle();
    second.resolve(read);
    await settle();
    expect(answers.slice(2)).toEqual([{ page: last, state: "ready", stale: false }]);

    // A reading that fails keeps the rows read before and says so; with nothing read before, it says that nothing could be.
    answers.length = 0;
    const broken = createAddedReader(
      async () => {
        throw new Error("down");
      },
      (view) => answers.push(view),
    );
    broken.load();
    await settle();
    expect(answers).toEqual([
      { page: null, state: "reading", stale: false },
      { page: null, state: "failed", stale: true },
    ]);
  });

  test("keeps its rows when a later reading fails", async () => {
    const answers: AddedView[] = [];
    let fail = false;
    const reader = createAddedReader(async () => {
      if (fail) throw new Error("down");
      return page({ total: 1, services: [{ ...GITHUB, added: true }] });
    }, (view) => answers.push(view));
    reader.load();
    await settle();
    fail = true;
    reader.load();
    await settle();
    expect(answers.slice(2)).toEqual([
      { page: page({ total: 1, services: [{ ...GITHUB, added: true }] }), state: "ready", stale: false },
      { page: page({ total: 1, services: [{ ...GITHUB, added: true }] }), state: "ready", stale: true },
    ]);
    // And clears when nothing is added any more.
    reader.clear();
    expect(answers.at(-1)).toEqual(ADDED_VIEW_FIRST);
  });

  test("says how many services were added, and what is missing for the assistant to use them", () => {
    expect(addedHeadLine("fr", 1)).toBe("1 service ajouté. L'assistant cherche d'abord parmi ces services.");
    expect(addedHeadLine("fr", 3)).toBe("3 services ajoutés. L'assistant cherche d'abord parmi ces services.");
    expect(addedHeadLine("en", 1)).toBe("1 service added. The assistant looks among these services first.");
    const one = { page: page({ total: 1, services: [{ ...GITHUB, added: true }] }), state: "ready" as const, stale: false };
    expect(addedNote("fr", one, { configured: false })).toBe(
      "Le jeton d'OpenConnector n'est pas enregistré : l'assistant ne peut pas encore utiliser ce service.",
    );
    expect(addedNote("fr", { ...one, page: page({ total: 2, services: [{ ...GITHUB, added: true }, { ...NEWS, added: true }] }) }, { configured: false })).toBe(
      "Le jeton d'OpenConnector n'est pas enregistré : l'assistant ne peut pas encore utiliser ces services.",
    );
    expect(addedNote("fr", one, { configured: true })).toBe("");
    expect(addedNote("fr", { ...one, stale: true }, { configured: true })).toBe(
      "La liste des services ajoutés n'a pas pu être lue. Elle se relit à la prochaine modification.",
    );
    expect(addedNote("en", { ...one, stale: true }, { configured: true })).toBe(
      "The list of the added services could not be read. It is read again at the next change.",
    );
  });

  const addedProps = (patch: Partial<ComponentProps<typeof OpenConnectorAddedBody>> = {}): ComponentProps<typeof OpenConnectorAddedBody> => ({
    view: ADDED_VIEW_FIRST,
    status: status(),
    busy: false,
    waiting: false,
    keyFor: null,
    keyValue: "",
    noticeOf: () => "",
    onRemove: () => undefined,
    onSignIn: () => undefined,
    onToggleKey: () => undefined,
    onKeyChange: () => undefined,
    onSendKey: () => undefined,
    ...patch,
  });
  const renderAdded = (patch: Partial<ComponentProps<typeof OpenConnectorAddedBody>>, lang: UiLang = "fr"): string =>
    renderToStaticMarkup(
      createElement(LangProvider, { lang }, createElement(SettingsProvider, { value: bag }, createElement(OpenConnectorAddedBody, addedProps(patch)))),
    ).replaceAll("&#x27;", "'");

  test("shows nothing while no service is added, then a head and, once read, each service with its way out", () => {
    expect(renderAdded({})).toBe("");
    // Added, not read yet: the head says how many, that the token is missing, and that the block is being read.
    const reading = renderAdded({ status: status({ added: ["github", "hackernews"] }) });
    expect(reading).toContain("Services ajoutés");
    expect(reading).toContain("2 services ajoutés. L'assistant cherche d'abord parmi ces services.");
    expect(reading).toContain("Le jeton d'OpenConnector n'est pas enregistré : l'assistant ne peut pas encore utiliser ces services.");
    expect(reading).toContain("Lecture des services ajoutés…");
    expect(reading).not.toContain("Retirer");

    // Read: each service with its facts, its mark and "Retirer"; with the token, nothing is said to be missing.
    const read = renderAdded({
      status: status({ added: ["github", "hackernews"], configured: true, keySaved: true }),
      view: { page: page({ total: 2, services: [{ ...GITHUB, added: true }, { ...NEWS, added: true }] }), state: "ready", stale: false },
    });
    expect(read).toContain("2 services ajoutés. L'assistant cherche d'abord parmi ces services.");
    expect(read.match(/>Retirer</g)).toHaveLength(2);
    expect(read).toMatch(/Developer Tools, 147 actions/);
    expect(read).toContain("Sans compte : utilisable dès que le jeton du runtime est en place.");
    expect(read.match(/<span class="oc-added-mark">Ajouté<\/span>/g)).toHaveLength(2);
    expect(read).not.toContain("n'est pas enregistré");
    expect(read).not.toContain("Lecture des");
    expect(read).not.toContain(">Ajouter</button>");
    expect(read).not.toContain(EM_DASH);
    expect(read).not.toMatch(NO_PICTOGRAPH);

    // Nothing could be read: said so, and no row.
    const failed = renderAdded({
      status: status({ added: ["github"], configured: true, keySaved: true }),
      view: { page: null, state: "failed", stale: true },
    });
    expect(failed).toContain("La liste des services ajoutés n'a pas pu être lue.");
    expect(failed).not.toContain("Lecture des");
    expect(failed).not.toContain("Retirer");

    // A service connected says so on its row, and a sign-in being followed is said too.
    const connected = renderAdded({
      status: status({
        added: ["github"],
        configured: true,
        connected: true,
        accounts: [{ id: "c1", service: "github", alias: "work", status: "active", displayName: "Alex", authType: "oauth2", isDefault: true }],
      }),
      view: { page: page({ total: 1, services: [{ ...GITHUB, added: true }] }), state: "ready", stale: false },
      noticeOf: (area) => (area === "oc:github" ? "En attente de ta signature dans le navigateur" : ""),
    });
    expect(connected).toMatch(/Developer Tools, 147 actions, Connecté/);
    expect(connected).toContain("En attente de ta signature dans le navigateur");
    // What came of an adding, of a removal or of a refused key is said on the row of the block, where
    // a service added usually stands alone: past the first page of the list it would be said nowhere.
    const blockOf = (noticeOf: (area: string) => string): string =>
      renderAdded({
        status: status({ added: ["github"], configured: true, keySaved: true }),
        view: { page: page({ total: 1, services: [{ ...GITHUB, added: true }] }), state: "ready", stale: false },
        noticeOf,
      });
    expect(blockOf((area) => (area === "oc-add:github" ? "GitHub ajouté." : ""))).toContain("GitHub ajouté.");
    expect(blockOf((area) => (area === "oc-add:github" ? "github refusé." : ""))).toContain("github refusé.");
    expect(blockOf((area) => (area === "oc:github" ? "Compte connecté : work (github)." : ""))).toContain("Compte connecté : work (github).");
    // The field of its key, open on the row of the block, keeps an id of its own.
    const keyed = renderAdded({
      status: status({ added: ["github"], configured: true, keySaved: true }),
      view: { page: page({ total: 1, services: [{ ...GITHUB, added: true }] }), state: "ready", stale: false },
      keyFor: "added:github",
      keyValue: "ghp_typed",
    });
    expect(keyed).toContain('id="set-openconnector-key-added-github"');
    expect(keyed).toContain(">Masquer la clé API<");
    expect(keyed).toContain(">Envoyer la clé<");
    // Open on the row of the list alone, the row of the block shows no field.
    const onList = renderAdded({
      status: status({ added: ["github"], configured: true, keySaved: true }),
      view: { page: page({ total: 1, services: [{ ...GITHUB, added: true }] }), state: "ready", stale: false },
      keyFor: "list:github",
    });
    expect(onList).not.toContain('type="password"');
    // What the daemon refuses is said in the words of the settings.
    expect(itr("fr", "ocAddUnknown")).toBe("Ce service n'est pas dans le catalogue d'OpenConnector.");
    expect(itr("en", "ocAddFull")).toBe("Two hundred added services at most. Remove one before adding another.");
    expect(itr("fr", "ocAddNamed", { service: "GitHub" })).toBe("Ajouter GitHub");
    expect(itr("fr", "ocRemoveNamed", { service: "GitHub" })).toBe("Retirer GitHub");

    // In English.
    const en = renderAdded(
      {
        status: status({ added: ["github"] }),
        view: { page: page({ total: 1, services: [{ ...GITHUB, added: true }] }), state: "ready", stale: false },
      },
      "en",
    );
    expect(en).toContain("Added services");
    expect(en).toContain("1 service added. The assistant looks among these services first.");
    expect(en).toContain("The OpenConnector token is not saved: the assistant cannot use this service yet.");
    expect(en).toMatch(/>Remove</);
    expect(en).toMatch(/>Added</);
  });

  // A daemon older than this part answers a status without the added services, as when an interface
  // is served to a daemon that was not restarted: the block stays out of the way, the list keeps its
  // rows, and the pane does not fall.
  test("stays up with a daemon that says nothing of the added services", () => {
    const older = { ...status(), added: undefined } as unknown as OpenConnectorStatusPayload;
    const none = () => undefined;
    const mounted = (el: ReactElement) =>
      renderToStaticMarkup(createElement(LangProvider, { lang: "fr" }, createElement(SettingsProvider, { value: bag }, el))).replaceAll(
        "&#x27;",
        "'",
      );
    const shared = {
      status: older,
      busy: false,
      waiting: false,
      keyFor: null,
      keyValue: "",
      noticeOf: () => "",
      onRemove: none,
      onSignIn: none,
      onToggleKey: none,
      onKeyChange: none,
      onSendKey: none,
    };
    expect(mounted(createElement(OpenConnectorAdded, { ...shared, epoch: "1" }))).toBe("");
    expect(mounted(createElement(OpenConnectorCatalog, { ...shared, epoch: "1", onAdd: none }))).not.toContain("Ajouté");
    // The list, once it has read its page, still offers "Ajouter" on each row and marks nothing.
    const list = renderList({ page: page(), state: "ready" }, { status: older });
    expect(list.match(/>Ajouter<\/button>/g)).toHaveLength(2);
    expect(list).not.toContain("Ajouté");
    expect(list).not.toContain("Retirer");
  });
});
