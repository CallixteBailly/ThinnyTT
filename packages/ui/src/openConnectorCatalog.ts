import type { OpenConnectorCatalogPayload, OpenConnectorCatalogQuery, OpenConnectorCatalogServicePayload } from "./api";
import type { UiLang } from "./i18n";
import { itr, type IntKey } from "./integrationsStrings";

/**
 * The list of the services of OpenConnector in the settings, without its pixels: what a page is
 * asked, what the list says of itself and of a service, and the reading of its pages. The daemon
 * answers with the list carried in the app, over which the list of the runtime comes once it
 * answers (openconnector-catalog.ts, on its side).
 */

/** Rows of a page: how many come at a time when the rest of the list is asked. */
export const CATALOG_PAGE = 60;
/** How long the list waits after a stroke before it asks: a word is typed in several. */
export const CATALOG_DEBOUNCE_MS = 140;

export type CatalogWay = "" | "no_auth" | "api_key" | "oauth2" | "custom_credential" | "connected";

/** The ways of connecting, as the filter names them: every service first. */
export const CATALOG_WAYS: ReadonlyArray<{ way: CatalogWay; labelKey: IntKey }> = [
  { way: "", labelKey: "ocWayAll" },
  { way: "no_auth", labelKey: "ocWayNoAuth" },
  { way: "api_key", labelKey: "ocWayApiKey" },
  { way: "oauth2", labelKey: "ocWaySignIn" },
  { way: "custom_credential", labelKey: "ocWayCustom" },
  { way: "connected", labelKey: "ocWayConnected" },
];

export interface CatalogFilters {
  q: string;
  way: CatalogWay;
  /** Empty names every field of activity. */
  scenario: string;
}

export const CATALOG_FILTERS_NONE: CatalogFilters = { q: "", way: "", scenario: "" };

/** What is asked of the daemon for a page. */
export function catalogQuery(filters: CatalogFilters, offset: number): OpenConnectorCatalogQuery {
  return { q: filters.q.trim(), way: filters.way, scenario: filters.scenario, offset, limit: CATALOG_PAGE };
}

/**
 * How long the list waits before it asks for what changed: a stroke while a search is typed, since
 * a word comes in several, and nothing for a filter or for a search emptied.
 */
export function catalogDelayMs(filters: CatalogFilters): number {
  return filters.q.trim() ? CATALOG_DEBOUNCE_MS : 0;
}

const SCENARIO_KEYS: ReadonlyMap<string, IntKey> = new Map([
  ["ai", "ocScenario_ai"],
  ["communication", "ocScenario_communication"],
  ["cross-border-ecommerce", "ocScenario_cross_border_ecommerce"],
  ["data-storage", "ocScenario_data_storage"],
  ["developer", "ocScenario_developer"],
  ["investment", "ocScenario_investment"],
  ["marketing", "ocScenario_marketing"],
  ["other", "ocScenario_other"],
  ["productivity", "ocScenario_productivity"],
]);

/** The name of a field of activity in the words of the interface. A field it does not know keeps its own name. */
export function scenarioLabel(lang: UiLang, scenario: string): string {
  if (!scenario) return itr(lang, "ocScenarioAll");
  const key = SCENARIO_KEYS.get(scenario);
  return key ? itr(lang, key) : scenario;
}

/**
 * The page after the last one, for the rest of the list: the rows follow without a double, and
 * the totals are those of the page that came last.
 */
export function appendPage(previous: OpenConnectorCatalogPayload, next: OpenConnectorCatalogPayload): OpenConnectorCatalogPayload {
  const shown = new Set(previous.services.map((service) => service.service));
  const services = [...previous.services];
  for (const service of next.services) {
    if (shown.has(service.service)) continue;
    shown.add(service.service);
    services.push(service);
  }
  return { ...next, offset: previous.offset, services, actionMatches: { ...previous.actionMatches, ...next.actionMatches } };
}

/** Where the list comes from, and how many services it holds. */
export function catalogSourceLine(lang: UiLang, page: OpenConnectorCatalogPayload, status: { configured: boolean }): string {
  if (page.source === "runtime") return itr(lang, "ocCatalogRuntime", { count: page.all });
  if (status.configured) return itr(lang, "ocCatalogBundledUnreached", { version: page.version, count: page.all });
  return itr(lang, "ocCatalogBundled", { version: page.version, count: page.all });
}

/** How many rows are shown of how many, when the list is cut. Nothing once everything is there. */
export function catalogCountLine(lang: UiLang, page: OpenConnectorCatalogPayload): string {
  const shown = page.services.length;
  if (shown >= page.total) return "";
  return itr(lang, shown === 1 ? "ocCatalogShownOne" : "ocCatalogShown", { shown, total: page.total });
}

/** The count of what the actions of a service do: one in the singular, many in the plural, and nothing when there is none. */
function counted(lang: UiLang, count: number, one: IntKey, many: IntKey): string {
  if (count === 0) return "";
  return count === 1 ? itr(lang, one) : itr(lang, many, { count });
}

/** What the row of a service adds to its name: how many actions it has, what they do, whether the runtime still lists it. */
export function serviceFacts(lang: UiLang, service: OpenConnectorCatalogServicePayload): { facts: string[]; note: string } {
  const count = service.actionCount;
  const done = [
    counted(lang, service.reads, "ocReadsOne", "ocReadsMany"),
    counted(lang, service.writes, "ocWritesOne", "ocWritesMany"),
    counted(lang, service.destructive, "ocDestructiveOne", "ocDestructiveMany"),
  ].filter(Boolean);
  return {
    facts: [count === null ? itr(lang, "ocActionsUnknown") : count === 1 ? itr(lang, "ocActionsOne") : itr(lang, "ocActionsMany", { count })],
    note: !service.inRuntime ? itr(lang, "ocAwayFromRuntime") : count === null ? "" : done.join(", "),
  };
}

/** Where the reading stands: a page is being read, is there, could not be read, or its rest is. */
export type CatalogState = "reading" | "ready" | "failed" | "appending" | "moreFailed";

export interface CatalogView {
  page: OpenConnectorCatalogPayload | null;
  state: CatalogState;
}

/** The list before anything came. */
export const CATALOG_VIEW_FIRST: CatalogView = { page: null, state: "reading" };

/**
 * Reads the pages of the list for the settings. A new search drops what was asked before, and the
 * answer of an earlier search is never shown; the rows read before stay while the new page is
 * read, so that a word typed does not empty the list, and go when the page cannot be read. The
 * rest of the list is read from where it stopped, once at a time, and a rest that could not be
 * read leaves the rows in place.
 */
export function createCatalogFeed(
  ask: (query: OpenConnectorCatalogQuery) => Promise<OpenConnectorCatalogPayload>,
  publish: (view: CatalogView) => void,
): { search: (filters: CatalogFilters) => void; more: () => void } {
  let view: CatalogView = CATALOG_VIEW_FIRST;
  let filters: CatalogFilters = CATALOG_FILTERS_NONE;
  let searchId = 0;
  const emit = (next: CatalogView) => {
    view = next;
    publish(next);
  };

  return {
    search(next: CatalogFilters) {
      filters = next;
      const id = ++searchId;
      // What was read before stays while the new page is read, unless nothing could be read before.
      emit({ page: view.state === "failed" ? null : view.page, state: "reading" });
      ask(catalogQuery(next, 0)).then(
        (page) => {
          if (id === searchId) emit({ page, state: "ready" });
        },
        () => {
          if (id === searchId) emit({ page: null, state: "failed" });
        },
      );
    },
    more() {
      const page = view.page;
      // Nothing to add while a page is being read, or once everything is shown.
      if (!page || (view.state !== "ready" && view.state !== "moreFailed") || page.services.length >= page.total) return;
      const id = searchId;
      emit({ page, state: "appending" });
      ask(catalogQuery(filters, page.services.length)).then(
        (next) => {
          if (id === searchId) emit({ page: appendPage(page, next), state: "ready" });
        },
        () => {
          if (id === searchId) emit({ page, state: "moreFailed" });
        },
      );
    },
  };
}

/** Rows of the block of the added services: the most the daemon answers, since the owner can add two hundred. */
export const ADDED_PAGE = 200;

/** What is asked of the daemon for the block of the added services: one page, in the order they were added. */
export function addedQuery(): OpenConnectorCatalogQuery {
  return { q: "", way: "added", scenario: "", offset: 0, limit: ADDED_PAGE };
}

/** Where the reading of the block stands: being read, there, or that nothing could be read. */
export type AddedState = "reading" | "ready" | "failed";

export interface AddedView {
  page: OpenConnectorCatalogPayload | null;
  state: AddedState;
  /** True when the last reading failed: the rows read before stay, and the head of the block says so. */
  stale: boolean;
}

/** The block before anything came, and once no service is added. */
export const ADDED_VIEW_FIRST: AddedView = { page: null, state: "reading", stale: false };

/**
 * Reads the block of the services the owner added, above the list. It is read again each time the
 * added services, the token or the accounts changed; the rows read before stay while it is read
 * again and when it cannot be read, and the answer of a reading that another one followed is never
 * shown.
 */
export function createAddedReader(
  ask: (query: OpenConnectorCatalogQuery) => Promise<OpenConnectorCatalogPayload>,
  publish: (view: AddedView) => void,
): { load: () => void; clear: () => void } {
  let view: AddedView = ADDED_VIEW_FIRST;
  let reading = 0;
  const emit = (next: AddedView) => {
    view = next;
    publish(next);
  };
  return {
    load() {
      const id = ++reading;
      // What was read before stays while the block is read again.
      emit({ page: view.page, state: view.page ? "ready" : "reading", stale: false });
      ask(addedQuery()).then(
        (page) => {
          if (id === reading) emit({ page, state: "ready", stale: false });
        },
        () => {
          if (id === reading) emit({ page: view.page, state: view.page ? "ready" : "failed", stale: true });
        },
      );
    },
    clear() {
      reading += 1;
      emit(ADDED_VIEW_FIRST);
    },
  };
}

/** What the head of the block says under its title: how many services were added, and what the assistant does of it. */
export function addedHeadLine(lang: UiLang, count: number): string {
  const total = count === 1 ? itr(lang, "ocAddedOne") : itr(lang, "ocAddedMany", { count });
  return `${total}. ${itr(lang, "ocAddedHint")}`;
}

/**
 * What the head of the block says in its note, when something is missing: the token of the runtime
 * without which the assistant cannot use the services, or a reading that failed. Nothing otherwise.
 */
export function addedNote(lang: UiLang, view: AddedView, status: { configured: boolean }): string {
  const count = view.page?.services.length ?? 0;
  if (!status.configured) return itr(lang, count === 1 ? "ocAddedKeyNeededOne" : "ocAddedKeyNeededMany");
  return view.stale ? itr(lang, "ocAddedFailed") : "";
}
