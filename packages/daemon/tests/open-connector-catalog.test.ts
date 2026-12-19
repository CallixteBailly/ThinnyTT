import { describe, expect, test } from "bun:test";
import {
  BUNDLED_NOTICE,
  BUNDLED_VERSION,
  bundledCatalog,
  bundledKnows,
  catalogServiceCount,
  folded,
  mergeServices,
  searchCatalog,
  wordsOfSearch,
  type CatalogQuery,
  type CatalogService,
} from "../src/openconnector-catalog";

const WHOLE: CatalogQuery = { q: "", way: "", scenario: "", offset: 0, limit: 60, connected: [] };
const asking = (patch: Partial<CatalogQuery> = {}): CatalogQuery => ({ ...WHOLE, ...patch });

/** Whether a text, folded for a search, holds every word of a query typed in English. */
const hasEvery = (text: string, q: string): boolean => {
  const needle = folded(text);
  return wordsOfSearch(q).every((word) => word.own.some((form) => needle.includes(form)));
};

/** The bundled row of a service, read by its id: a search that names a service the list does not hold says so. */
const bundled = (service: string): CatalogService => {
  const row = bundledCatalog().services.find((candidate) => candidate.service === service);
  if (!row) throw new Error(`the bundled list holds no service named ${service}`);
  return row;
};

describe("the list of the services of OpenConnector that travels in the app", () => {
  test("every service, named, with its scenario, its ways of connecting and the count of its actions", () => {
    const catalog = bundledCatalog();
    expect(BUNDLED_VERSION).toMatch(/^v\d+\.\d+\.\d+$/);
    expect(catalog.services.length).toBeGreaterThan(1700);
    expect(BUNDLED_NOTICE).toContain("OOMOL");
    expect(BUNDLED_NOTICE).toContain("License");
    const ways = ["no_auth", "api_key", "custom_credential", "oauth2"];
    let counted = 0;
    for (const service of catalog.services) {
      expect(service.service).toMatch(/^[a-z0-9_-]{1,100}$/);
      expect(service.displayName.length).toBeGreaterThan(0);
      expect(catalog.scenarios).toContain(service.scenario);
      for (const way of service.authTypes) expect(ways).toContain(way);
      expect(service.actionCount).not.toBeNull();
      counted += service.actionCount ?? 0;
      expect(service.reads + service.writes + service.destructive).toBeLessThanOrEqual(service.actionCount ?? 0);
      for (const [id, description, nature] of catalog.titles.get(service.service) ?? []) {
        expect(id.startsWith(`${service.service}.`)).toBe(true);
        expect(description.length).toBeGreaterThan(0);
        expect(["read", "write", "destructive", ""]).toContain(nature);
      }
    }
    expect(counted).toBeGreaterThan(20000);
    expect(new Set(catalog.services.map((service) => service.service)).size).toBe(catalog.services.length);
  });

  test("writes no em dash, in a name, a category or a title: the interface never shows one", () => {
    const catalog = bundledCatalog();
    const shown = [BUNDLED_NOTICE, ...catalog.scenarios];
    for (const service of catalog.services) {
      shown.push(service.displayName, service.scenario, ...service.categories);
      for (const [, description] of catalog.titles.get(service.service) ?? []) shown.push(description);
    }
    expect(shown.filter((text) => text.includes("\u2014"))).toEqual([]);
  });

  test("without a search the list is alphabetical by name, and comes by pages", () => {
    const all = bundledCatalog().services;
    const first = searchCatalog(null, asking());
    expect(first.source).toBe("bundled");
    expect(first.version).toBe(BUNDLED_VERSION);
    expect(first.notice).toBe(BUNDLED_NOTICE);
    expect(first.all).toBe(all.length);
    expect(first.total).toBe(all.length);
    expect(first.services).toHaveLength(60);
    expect(first.actionMatches).toEqual({});
    const byName = [...all].sort((a, b) => a.displayName.localeCompare(b.displayName) || a.service.localeCompare(b.service));
    expect(first.services.map((service) => service.service)).toEqual(byName.slice(0, 60).map((service) => service.service));

    const last = searchCatalog(null, asking({ offset: all.length - 5 }));
    expect(last.services).toHaveLength(5);
    expect(last.offset).toBe(all.length - 5);
    const beyond = searchCatalog(null, asking({ offset: all.length + 50 }));
    expect(beyond.services).toEqual([]);
    expect(beyond.total).toBe(all.length);
  });

  test("a search by name puts the service first, then the names that hold it, whatever the case or the accents", () => {
    const github = searchCatalog(null, asking({ q: "github" }));
    expect(github.services[0]).toMatchObject({ service: "github", displayName: "GitHub", homepageUrl: "https://github.com", scenario: "developer" });
    // Its count of actions is the one of the bundled list, and the catalog says of each one whether it modifies.
    expect(github.services[0]?.actionCount).toBe(bundled("github")?.actionCount);
    expect(github.services[0]?.actionCount).toBeGreaterThan(0);
    expect(github.services[0]?.categories).toEqual(bundled("github")?.categories);
    expect(bundled("github")?.categories.length).toBeGreaterThan(0);
    // GitHub is the only service named so; the others are reached through the titles of their actions, after it.
    expect(github.total).toBeGreaterThan(1);
    const firstByAction = github.services.findIndex((service) => github.actionMatches[service.service]);
    expect(firstByAction).toBeGreaterThan(0);
    for (const [index, service] of github.services.entries()) {
      const byAction = Boolean(github.actionMatches[service.service]);
      expect(byAction).toBe(index >= firstByAction);
      if (!byAction) expect(service.service.includes("github") || service.displayName.toLowerCase().includes("github")).toBe(true);
      else expect(hasEvery(github.actionMatches[service.service]![0]!, "github")).toBe(true);
    }
    expect(searchCatalog(null, asking({ q: "GITHUB" })).services[0]?.service).toBe("github");
    expect(searchCatalog(null, asking({ q: "tave" })).services[0]?.displayName).toBe("Táve");
    expect(searchCatalog(null, asking({ q: "Hacker  News!" })).services[0]?.service).toBe("hackernews");
    expect(searchCatalog(null, asking({ q: "zzqqq wxkvv" })).total).toBe(0);
    // Every word somewhere in the name, the id or a category: a search on two words that never sit together.
    expect(searchCatalog(null, asking({ q: "github tools" })).services[0]?.service).toBe("github");
    const tools = searchCatalog(null, asking({ q: "developer tools" }));
    expect(tools.total).toBeGreaterThan(200);
    expect(tools.total).toBeLessThan(tools.all);
    for (const service of tools.services) expect(service.categories).toContain("Developer Tools");
  });
});

describe("a search by what a service does", () => {
  test("finds a service through the titles of its actions, and says which ones answered", () => {
    const sent = searchCatalog(null, asking({ q: "send an email" }));
    expect(sent.services.map((service) => service.service)).toContain("gmail");
    expect(sent.actionMatches.gmail?.[0]).toMatch(/^Send an email/);
    for (const service of sent.services) {
      const matches = sent.actionMatches[service.service];
      expect(matches?.length ?? 0).toBeGreaterThan(0);
      expect(matches!.length).toBeLessThanOrEqual(3);
      for (const title of matches!) expect(hasEvery(title, "send an email")).toBe(true);
    }
  });

  test("reads a search typed in French, for actions titled in English", () => {
    // A word reads as itself or as its English: the owner types in French, the catalog is in English.
    expect(wordsOfSearch("envoyer un email")).toEqual([
      { own: ["envoyer"], english: ["send", "post"] },
      { own: ["email"], english: [] },
    ]);
    expect(wordsOfSearch("les")).toEqual([]);
    expect(wordsOfSearch("the a an of to")).toEqual([]);
    expect(wordsOfSearch("courriels")).toEqual([{ own: ["courriels", "courriel"], english: ["email", "mail", "message"] }]);
    expect(wordsOfSearch("日本語")).toEqual([]);
    expect(wordsOfSearch("mettre à jour la page")).toEqual([
      { own: ["mettre a jour"], english: ["update"] },
      { own: ["page"], english: [] },
    ]);
    // A plural reads with its singular, in English too, and a word of the catalog gains nothing.
    expect(wordsOfSearch("list all users")).toEqual([
      { own: ["list"], english: ["list"] },
      { own: ["users", "user"], english: [] },
    ]);
    expect(wordsOfSearch("Envoyer  des EMAILS !")).toEqual([
      { own: ["envoyer"], english: ["send", "post"] },
      { own: ["emails", "email"], english: [] },
    ]);

    const typed = (text: string): CatalogQuery => ({ ...WHOLE, q: text });
    const french = searchCatalog(null, typed("envoyer un email"));
    expect(french.services.map((service) => service.service)).toContain("gmail");
    expect(french.total).toBeGreaterThan(10);
    // The plural, the case and the signs change nothing.
    expect(searchCatalog(null, typed("Envoyer des emails !")).total).toBe(french.total);
    // What answered is said in English, and holds what the words mean.
    for (const service of french.services) {
      for (const title of french.actionMatches[service.service] ?? []) {
        expect(/send|post/.test(folded(title))).toBe(true);
        expect(folded(title)).toContain("email");
      }
    }
    // A title that begins with the words of the search, with room for its small words, comes before one that only holds them.
    const first = folded(french.actionMatches[french.services[0]!.service]![0]!);
    expect(first).toMatch(/^(send|post)(?: [a-z]{1,3})* emails?/);

    const files = searchCatalog(null, typed("lister les fichiers"));
    expect(files.total).toBeGreaterThan(0);
    for (const service of files.services.slice(0, 20)) {
      expect((files.actionMatches[service.service] ?? []).map(folded).some((title) => /list/.test(title) && /file/.test(title))).toBe(true);
    }
    const tickets = searchCatalog(null, typed("créer un ticket"));
    expect(tickets.total).toBeGreaterThan(0);
    expect(tickets.actionMatches[tickets.services[0]!.service]?.length ?? 0).toBeGreaterThan(0);
    for (const service of tickets.services.slice(0, 20)) {
      expect((tickets.actionMatches[service.service] ?? []).map(folded).some((title) => /create|add/.test(title) && /issue|ticket/.test(title))).toBe(true);
    }
    // A short English reading is read as a whole word: "obtenir" never answers for a title that only holds "target".
    const target = searchCatalog(null, typed("obtenir campagne"));
    expect(target.total).toBeGreaterThan(0);
    for (const service of target.services) {
      for (const title of target.actionMatches[service.service] ?? []) {
        const needle = folded(title);
        expect(needle.split(" ").includes("get") || /fetch|retrieve/.test(needle)).toBe(true);
        expect(needle).toContain("campaign");
      }
    }
    // A French word reaches an English category too, and what answers keeps the order of the list.
    const development = searchCatalog(null, typed("développement"));
    expect(development.total).toBeGreaterThan(100);
    expect(development.actionMatches).toEqual({});
    const inTheOrderOfTheList = searchCatalog(null, asking({ limit: 200 })).services.filter((service) => folded([service.displayName, ...service.categories, service.scenario].join(" ")).includes("develop"));
    expect(inTheOrderOfTheList.length).toBeGreaterThan(development.services.length);
    expect(development.services.map((service) => service.service)).toEqual(inTheOrderOfTheList.slice(0, development.services.length).map((service) => service.service));
  });

  test("finds nothing for a search made of signs, or of words that carry nothing", () => {
    for (const nothing of ["!!!", "日本語", "почта", "   un les   "]) {
      const page = searchCatalog(null, asking({ q: nothing }));
      expect(page.total).toBe(0);
      expect(page.services).toEqual([]);
      expect(page.all).toBeGreaterThan(0);
    }
  });

  test("keeps the order: a name before an action, an action that begins with the words before one that holds them, more actions before fewer", () => {
    const slack = searchCatalog(null, asking({ q: "slack" }));
    // The services named so come first, in the order of the list; then the ones reached through the titles of their actions.
    const byName = slack.services.filter((service) => slack.actionMatches[service.service] === undefined);
    const byAction = slack.services.filter((service) => slack.actionMatches[service.service] !== undefined);
    expect(byName.length).toBeGreaterThanOrEqual(2);
    expect(slack.services).toEqual([...byName, ...byAction]);
    expect(byAction.length).toBeGreaterThan(0);
    for (const service of byName) expect(folded(`${service.service} ${service.displayName}`)).toContain("slack");
    for (const service of byAction) expect(slack.actionMatches[service.service]!.every((title) => hasEvery(title, "slack"))).toBe(true);

    const sent = searchCatalog(null, asking({ q: "send an email", limit: 200 }));
    // Begins with the words of the search: "Send an email", "Send email", never "Forward an email by sending it".
    const begins = (title: string): boolean => /^(send)(?: [a-z]{1,3})* emails?\b/.test(folded(title));
    const startsFirst = (service: CatalogService): number => (sent.actionMatches[service.service]?.some(begins) ? 1 : 0);
    for (let index = 1; index < sent.services.length; index += 1) {
      const before = sent.services[index - 1];
      const after = sent.services[index];
      expect(startsFirst(before)).toBeGreaterThanOrEqual(startsFirst(after));
    }
    expect(sent.services.some((service) => startsFirst(service) === 1)).toBe(true);
    expect(sent.services.some((service) => startsFirst(service) === 0)).toBe(true);
    // The titles that begin with the words come first among those shown for a service.
    for (const titles of Object.values(sent.actionMatches)) {
      const ranks = titles.map((title) => (begins(title) ? 1 : 0));
      expect(ranks).toEqual([...ranks].sort((a, b) => b - a));
    }
  });

  test("asks every word of the query to sit in one action: words that never meet find nothing", () => {
    const none = searchCatalog(null, asking({ q: "delete repository send birthday cake" }));
    expect(none.total).toBe(0);
    expect(none.services).toEqual([]);
    expect(none.actionMatches).toEqual({});
    expect(none.all).toBeGreaterThan(1700);
  });
});

describe("the filters of the list", () => {
  const every = (page: ReturnType<typeof searchCatalog>, check: (service: CatalogService) => boolean) => {
    expect(page.services.length).toBeGreaterThan(0);
    for (const service of page.services) expect(check(service)).toBe(true);
  };

  test("by the way a service connects", () => {
    const all = searchCatalog(null, asking()).all;
    const oauth = searchCatalog(null, asking({ way: "oauth2" }));
    every(oauth, (service) => service.authTypes.includes("oauth2"));
    expect(oauth.total).toBeLessThan(all);
    every(searchCatalog(null, asking({ way: "api_key" })), (service) => service.authTypes.includes("api_key"));
    const free = searchCatalog(null, asking({ way: "no_auth" }));
    every(free, (service) => service.authTypes.includes("no_auth"));
    expect(free.services.find((service) => service.service === "hackernews")?.authTypes).toContain("no_auth");

    const connected = searchCatalog(null, asking({ way: "connected", connected: ["github", "hackernews", "not-a-service!"] }));
    expect(connected.total).toBe(2);
    expect(connected.services.map((service) => service.service)).toEqual(["github", "hackernews"]);
    expect(searchCatalog(null, asking({ way: "connected" })).total).toBe(0);
  });

  test("by the services the owner added: each row says whether it is one, and the filter keeps them alone, in their order", () => {
    expect(bundledKnows("github")).toBe(true);
    expect(bundledKnows("GitHub")).toBe(false);
    expect(bundledKnows("no_such_service")).toBe(false);

    // Without a mark, no row is one.
    expect(searchCatalog(null, asking()).services.every((service) => service.added === false)).toBe(true);
    expect(searchCatalog(null, asking({ way: "added" })).total).toBe(0);

    // The filter keeps the added services, in the order they were added; what is not an id is not read.
    const added = ["slack", "github", "not an id!", "hackernews"];
    const kept = searchCatalog(null, asking({ way: "added", added }));
    expect(kept.total).toBe(3);
    expect(kept.services.map((service) => service.service)).toEqual(["slack", "github", "hackernews"]);
    expect(kept.services.every((service) => service.added)).toBe(true);

    // A page cut keeps the order of the marks, not that of the names.
    const cut = searchCatalog(null, asking({ way: "added", added: ["slack", "github"], offset: 1, limit: 1 }));
    expect(cut.services.map((service) => service.service)).toEqual(["github"]);

    // Every other list says the same of its rows, and a search still goes by how close a row is.
    const named = searchCatalog(null, asking({ q: "hub", added }));
    expect(named.total).toBeGreaterThan(1);
    expect(named.services.find((service) => service.service === "github")?.added).toBe(true);
    expect(named.services.filter((service) => service.added).map((service) => service.service)).toEqual(["github"]);
    const found = searchCatalog(null, asking({ q: "github", added }));
    expect(found.services[0]).toMatchObject({ service: "github", added: true });
    // Under the filter of the added services, a search still goes by how close a row is; two rows as
    // close follow the order of the marks.
    const close = ["gitlab", "github", "hackernews"];
    expect(searchCatalog(null, asking({ q: "git", way: "added", added: close })).services.slice(0, 2).map((service) => service.service)).toEqual(["gitlab", "github"]);
    expect(searchCatalog(null, asking({ q: "git", way: "added", added: [...close].reverse() })).services.slice(0, 2).map((service) => service.service)).toEqual(["github", "gitlab"]);
    expect(searchCatalog(null, asking({ q: "github", way: "added", added: close })).services.map((service) => service.service)).toEqual(["github"]);
    expect(searchCatalog(null, asking({ q: "news", way: "added", added: close })).services.map((service) => service.service)).toEqual(["hackernews"]);
  });

  test("by scenario, and together with a search", () => {
    const developers = searchCatalog(null, asking({ scenario: "developer" }));
    every(developers, (service) => service.scenario === "developer");
    expect(developers.total).toBeGreaterThan(developers.services.length);
    expect(searchCatalog(null, asking({ q: "github", scenario: "developer" })).services[0]?.service).toBe("github");
    const talking = searchCatalog(null, asking({ q: "github", scenario: "communication" }));
    expect(talking.services.map((service) => service.service)).not.toContain("github");
    for (const service of talking.services) {
      expect(service.scenario).toBe("communication");
      expect(talking.actionMatches[service.service]?.length ?? 0).toBeGreaterThan(0);
    }

    const sent = searchCatalog(null, asking({ q: "send an email", limit: 200 }));
    const both = searchCatalog(null, asking({ q: "send an email", way: "oauth2", limit: 200 }));
    expect(both.total).toBeLessThan(sent.total);
    expect(both.total).toBeGreaterThan(0);
    expect(both.services.map((service) => service.service).sort()).toEqual(sent.services.filter((service) => service.authTypes.includes("oauth2")).map((service) => service.service).sort());
    // The scenario narrows the same answer: what is left is what it held of that scenario.
    const narrow = searchCatalog(null, asking({ q: "send an email", way: "oauth2", scenario: "communication" }));
    expect(narrow.services.map((service) => service.service)).toEqual(both.services.filter((service) => service.scenario === "communication").map((service) => service.service));
    expect(narrow.services.map((service) => service.service)).toContain("gmail");
    expect(narrow.total).toBeLessThan(both.total);
  });

  test("a value the list does not know changes nothing, and the search stays within bounds", () => {
    const all = searchCatalog(null, asking()).all;
    expect(searchCatalog(null, asking({ way: "ftp", scenario: "nothing such" })).total).toBe(all);
    expect(searchCatalog(null, asking({ way: "x".repeat(500), scenario: "y".repeat(500) })).total).toBe(all);
    expect(searchCatalog(null, asking({ q: "g".repeat(5000) })).total).toBe(0);
    // A search is read up to its two hundredth character, and no further.
    const room = " ".repeat(300);
    expect(searchCatalog(null, asking({ q: `github${room}zzz` })).services[0]?.service).toBe("github");
    expect(searchCatalog(null, asking({ q: `zzz${room}github` })).total).toBe(0);
    expect(searchCatalog(null, asking({ limit: 0 })).services).toHaveLength(60);
    expect(searchCatalog(null, asking({ limit: 100000 })).services).toHaveLength(200);
    expect(searchCatalog(null, asking({ offset: -50 })).services).toHaveLength(60);
  });
});

describe("the list of the runtime over the bundled one", () => {
  test("without a runtime the bundled list stands as it is", () => {
    const rows = mergeServices(null);
    expect(rows.length).toBe(bundledCatalog().services.length);
    expect(rows.every((row) => row.inRuntime)).toBe(true);
    expect(searchCatalog([], asking()).source).toBe("bundled");
    expect(catalogServiceCount(null)).toBe(rows.length);
    expect(catalogServiceCount([])).toBe(rows.length);
  });

  test("what the runtime says of a service wins on its name, its categories and its ways; its actions are kept", () => {
    const rows = mergeServices([
      { service: "github", displayName: "GitHub Enterprise", categories: ["Source"], scenario: "developer", authTypes: ["oauth2"], homepageUrl: "https://enterprise.github.com" },
      { service: "brandnew", displayName: "Brand New", categories: [], scenario: "other", authTypes: ["api_key"], homepageUrl: null },
    ]);
    const github = rows.find((row) => row.service === "github");
    expect(github).toMatchObject({ displayName: "GitHub Enterprise", categories: ["Source"], authTypes: ["oauth2"], inRuntime: true, homepageUrl: "https://enterprise.github.com" });
    // The actions stay those of the bundled list.
    expect(github?.actionCount).toBe(bundled("github")?.actionCount);
    // What the runtime leaves empty falls back on the bundled list: an empty name, no home page.
    const bare = mergeServices([{ service: "github", displayName: "", categories: [], scenario: "", authTypes: [], homepageUrl: null }]);
    expect(bare.find((row) => row.service === "github")).toMatchObject({
      displayName: "GitHub",
      categories: bundled("github")?.categories,
      authTypes: bundled("github")?.authTypes,
      scenario: "developer",
      homepageUrl: "https://github.com",
      actionCount: bundled("github")?.actionCount,
    });
    const brandNew = rows.find((row) => row.service === "brandnew");
    expect(brandNew).toMatchObject({ displayName: "Brand New", actionCount: null, reads: 0, writes: 0, destructive: 0, inRuntime: true });
    expect(rows.find((row) => row.service === "gmail")?.inRuntime).toBe(false);
    expect(rows.length).toBe(bundledCatalog().services.length + 1);
    // A runtime that names one service of the list does not make the list shrink to one.
    expect(catalogServiceCount([{ service: "github", displayName: "GitHub", categories: [], scenario: "developer", authTypes: ["oauth2"], homepageUrl: null }])).toBe(bundledCatalog().services.length);
    expect(catalogServiceCount([{ service: "brandnew", displayName: "Brand New", categories: [], scenario: "", authTypes: [], homepageUrl: null }, { service: "not an id!", displayName: "", categories: [], authTypes: [] }])).toBe(rows.length);
    // A service the runtime lists twice is one row, the first it listed, and is counted once.
    const twice = [
      { service: "brandnew", displayName: "Brand New", categories: [], scenario: "other", authTypes: ["api_key"], homepageUrl: null },
      { service: "brandnew", displayName: "Brand New Again", categories: [], scenario: "", authTypes: [], homepageUrl: null },
    ];
    expect(mergeServices(twice).filter((row) => row.service === "brandnew").map((row) => row.displayName)).toEqual(["Brand New"]);
    expect(catalogServiceCount(twice)).toBe(bundledCatalog().services.length + 1);
  });

  test("a runtime that lists every service leaves nothing out, and a name the runtime no longer gives falls back on the bundled one", () => {
    const runtime = bundledCatalog().services.map((row) => ({ service: row.service, displayName: row.displayName, categories: row.categories, scenario: row.scenario, authTypes: row.authTypes, homepageUrl: row.homepageUrl }));
    expect(mergeServices(runtime).every((row) => row.inRuntime)).toBe(true);
    const partial = mergeServices([{ service: "brandnew", displayName: "", categories: [], scenario: "", authTypes: [], homepageUrl: null }]);
    expect(partial.find((row) => row.service === "brandnew")?.displayName).toBe("brandnew");
    expect(partial.filter((row) => !row.inRuntime)).toHaveLength(bundledCatalog().services.length);
  });

  test("a service the runtime answers for comes first, the others stay to be found through their actions, and the page says that the runtime answered", () => {
    const runtime = [{ service: "github", displayName: "GitHub", categories: [], scenario: "developer", authTypes: ["oauth2", "api_key", "custom_credential"], homepageUrl: "https://github.com" }];
    const asked: CatalogQuery = { q: "github", way: "", scenario: "", offset: 0, limit: 60, connected: [] };
    const found = searchCatalog(runtime, asked);
    expect(found.source).toBe("runtime");
    expect(found.services[0]).toMatchObject({ service: "github", actionCount: bundled("github")?.actionCount, inRuntime: true });
    expect(found.total).toBeGreaterThan(1);
    for (const service of found.services.slice(1)) {
      expect(service.inRuntime).toBe(false);
      expect(found.actionMatches[service.service]?.length ?? 0).toBeGreaterThan(0);
    }
    expect(found.all).toBe(bundledCatalog().services.length);
  });
});

describe("a text folded for a search", () => {
  test("loses its case, its accents and its signs", () => {
    expect(folded("  Táve, l'électricien ! ")).toBe("tave l electricien");
    expect(folded("Hacker_News-x")).toBe("hacker news x");
    expect(folded("")).toBe("");
    expect(folded("a   b")).toBe("a b");
  });
});
