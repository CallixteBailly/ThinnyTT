import React, { useEffect, useRef, useState } from "react";
import {
  api,
  type OpenConnectorCatalogPayload,
  type OpenConnectorCatalogQuery,
  type OpenConnectorCatalogServicePayload,
  type OpenConnectorServicePayload,
  type OpenConnectorStatusPayload,
} from "../../api";
import { useLang } from "../../i18n";
import { itr } from "../../integrationsStrings";
import {
  ADDED_VIEW_FIRST,
  CATALOG_FILTERS_NONE,
  CATALOG_WAYS,
  addedHeadLine,
  addedNote,
  catalogCountLine,
  catalogDelayMs,
  catalogSourceLine,
  createAddedReader,
  createCatalogFeed,
  scenarioLabel,
  serviceFacts,
  type AddedView,
  type CatalogFilters,
  type CatalogView,
} from "../../openConnectorCatalog";
import { OpenConnectorServiceRow } from "./OpenConnectorServiceRow";
import { SettingRow } from "./primitives";

/**
 * The list of the services of OpenConnector, for the settings: a search that filters as it is
 * typed, a filter by the way a service connects and by its field of activity, and the rows by
 * pages. It shows every service before any token is in place, and each row keeps its way to
 * connect an account. The daemon says where the list comes from: the one carried in the app, or
 * the one of the runtime over it.
 */

/** The list as it stands: what was read, what is typed, and the rows with their ways to connect. */
export const OpenConnectorCatalogBody: React.FC<{
  view: CatalogView;
  filters: CatalogFilters;
  /** The fields of activity the list knows. */
  scenarios: readonly string[];
  status: OpenConnectorStatusPayload | null;
  busy: boolean;
  /** A sign-in of another service is being followed: one at a time. */
  waiting: boolean;
  keyFor: string | null;
  keyValue: string;
  noticeOf: (area: string) => string;
  onFilters: (filters: CatalogFilters) => void;
  onMore: () => void;
  onAdd: (service: OpenConnectorCatalogServicePayload) => void;
  onRemove: (service: OpenConnectorCatalogServicePayload) => void;
  onSignIn: (service: OpenConnectorCatalogServicePayload) => void;
  onToggleKey: (scope: "list" | "added", service: string) => void;
  onKeyChange: (value: string) => void;
  onSendKey: (service: OpenConnectorCatalogServicePayload) => void;
}> = ({
  view,
  filters,
  scenarios,
  status,
  busy,
  waiting,
  keyFor,
  keyValue,
  noticeOf,
  onFilters,
  onMore,
  onAdd,
  onRemove,
  onSignIn,
  onToggleKey,
  onKeyChange,
  onSendKey,
}) => {
  const lang = useLang();
  const page = view.page;
  const accounts = status?.accounts ?? null;
  // What the daemon says of the added services is fresher than the page: a row shows its mark at
  // once, and the page is read over only while no status came.
  const marks = status ? status.added : null;
  const typed = filters.q.trim();
  // What the head of the list says while nothing is shown, or when nothing answered.
  const said =
    view.state === "reading"
      ? itr(lang, "ocCatalogReading")
      : view.state === "failed"
        ? itr(lang, "ocCatalogFailed")
        : page && page.total === 0
          ? typed
            ? itr(lang, "ocCatalogNone", { query: typed })
            : itr(lang, "ocCatalogNoneFiltered")
          : "";
  const countLine = page ? catalogCountLine(lang, page) : "";
  const rest =
    page && page.services.length > 0 && page.services.length < page.total
      ? view.state === "moreFailed"
        ? itr(lang, "ocCatalogMoreFailed")
        : view.state === "appending"
          ? itr(lang, "ocCatalogMoreReading")
          : ""
      : "";
  // A field that was chosen stays in the list of the fields, even before the page that names it came.
  const fields = !filters.scenario || scenarios.includes(filters.scenario) ? scenarios : [filters.scenario, ...scenarios];
  return (
    <>
      <SettingRow label={itr(lang, "ocFindLabel")} htmlFor="set-openconnector-find" note={said} live wide>
        <div className="set-control">
          <input
            id="set-openconnector-find"
            className="field"
            type="text"
            autoComplete="off"
            spellCheck={false}
            value={filters.q}
            placeholder={itr(lang, "ocFindPlaceholder")}
            onChange={(event) => onFilters({ ...filters, q: event.target.value })}
          />
          <div className="seg oc-catalog-ways" role="group" aria-label={itr(lang, "ocWayGroup")}>
            {CATALOG_WAYS.map((item) => (
              <button
                key={item.way}
                type="button"
                className={`seg-btn${filters.way === item.way ? " is-on" : ""}`}
                aria-pressed={filters.way === item.way}
                onClick={() => onFilters({ ...filters, way: item.way })}
              >
                {itr(lang, item.labelKey)}
              </button>
            ))}
          </div>
          <select
            className="field oc-catalog-select"
            aria-label={itr(lang, "ocScenarioGroup")}
            value={filters.scenario}
            onChange={(event) => onFilters({ ...filters, scenario: event.target.value })}
          >
            <option value="">{itr(lang, "ocScenarioAll")}</option>
            {fields.map((field) => (
              <option key={field} value={field}>
                {scenarioLabel(lang, field)}
              </option>
            ))}
          </select>
        </div>
      </SettingRow>
      {page && page.services.length > 0 && (
        <SettingRow description={catalogSourceLine(lang, page, { configured: Boolean(status?.configured) })} note={countLine || undefined} />
      )}
      {page?.services.map((service) => {
        const id = service.service;
        const facts = serviceFacts(lang, service);
        return (
          <OpenConnectorServiceRow
            key={id}
            service={service}
            scope="list"
            facts={facts.facts}
            titles={page.actionMatches[id]}
            homepageUrl={service.homepageUrl}
            connected={Boolean(accounts?.some((account) => account.service === id))}
            added={marks ? marks.includes(id) : service.added}
            configured={Boolean(status?.configured)}
            busy={busy}
            waiting={waiting}
            keyOpen={keyFor === `list:${id}`}
            keyValue={keyValue}
            note={noticeOf(`oc:${id}`) || noticeOf(`oc-add:${id}`) || facts.note}
            onAdd={() => onAdd(service)}
            onRemove={() => onRemove(service)}
            onSignIn={() => onSignIn(service)}
            onToggleKey={() => onToggleKey("list", id)}
            onKeyChange={onKeyChange}
            onSendKey={() => onSendKey(service)}
          />
        );
      })}
      {page && page.services.length > 0 && page.services.length < page.total && (
        <SettingRow note={rest} live>
          <button type="button" className="btn btn-sm" disabled={view.state === "appending" || view.state === "reading"} onClick={onMore}>
            {itr(lang, "ocCatalogMore")}
          </button>
        </SettingRow>
      )}
      {page && <SettingRow note={page.notice} />}
    </>
  );
};

/**
 * The list with its reading. It waits a stroke before it asks for a search as it is typed, so that
 * a word typed in several does not ask a page each, and reads again when the token, the address or
 * the accounts changed: the filter of the accounts connected follows them. The rows read before
 * stay while a page is read.
 */
export const OpenConnectorCatalog: React.FC<{
  status: OpenConnectorStatusPayload | null;
  /** Changes each time the token, the address or the accounts were read again. */
  epoch: string;
  busy: boolean;
  waiting: boolean;
  keyFor: string | null;
  keyValue: string;
  noticeOf: (area: string) => string;
  onAdd: (service: OpenConnectorCatalogServicePayload) => void;
  onRemove: (service: OpenConnectorCatalogServicePayload) => void;
  onSignIn: (service: OpenConnectorCatalogServicePayload) => void;
  onToggleKey: (scope: "list" | "added", service: string) => void;
  onKeyChange: (value: string) => void;
  onSendKey: (service: OpenConnectorCatalogServicePayload) => void;
}> = ({ status, epoch, busy, waiting, keyFor, keyValue, noticeOf, onAdd, onRemove, onSignIn, onToggleKey, onKeyChange, onSendKey }) => {
  const [filters, setFilters] = useState<CatalogFilters>(CATALOG_FILTERS_NONE);
  const [view, setView] = useState<CatalogView>({ page: null, state: "reading" });
  const feed = useRef<ReturnType<typeof createCatalogFeed> | null>(null);
  if (!feed.current) feed.current = createCatalogFeed((query) => api.openConnectorCatalog(query), setView);
  useEffect(() => {
    const reader = feed.current!;
    const timer = setTimeout(() => reader.search(filters), catalogDelayMs(filters));
    return () => clearTimeout(timer);
    // The epoch is what makes the list read again when the token or the accounts changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, epoch]);
  return (
    <OpenConnectorCatalogBody
      view={view}
      filters={filters}
      scenarios={view.page?.scenarios ?? []}
      status={status}
      busy={busy}
      waiting={waiting}
      keyFor={keyFor}
      keyValue={keyValue}
      noticeOf={noticeOf}
      onFilters={setFilters}
      onMore={() => feed.current!.more()}
      onAdd={onAdd}
      onRemove={onRemove}
      onSignIn={onSignIn}
      onToggleKey={onToggleKey}
      onKeyChange={onKeyChange}
      onSendKey={onSendKey}
    />
  );
};

/** What the block of the added services takes, apart from what it shows. */
export interface OpenConnectorAddedProps {
  status: OpenConnectorStatusPayload | null;
  busy: boolean;
  waiting: boolean;
  keyFor: string | null;
  keyValue: string;
  noticeOf: (area: string) => string;
  onRemove: (service: OpenConnectorServicePayload) => void;
  onSignIn: (service: OpenConnectorCatalogServicePayload) => void;
  onToggleKey: (scope: "list" | "added", service: string) => void;
  onKeyChange: (value: string) => void;
  onSendKey: (service: OpenConnectorCatalogServicePayload) => void;
}

/**
 * The services the owner added, above the list, as it stands: a head that says how many there
 * are, then each with what connects it and "Retirer". Nothing while no service is added: the
 * "Ajouter" of each row of the list is the way in.
 */
export const OpenConnectorAddedBody: React.FC<OpenConnectorAddedProps & { view: AddedView }> = ({
  view,
  status,
  busy,
  waiting,
  keyFor,
  keyValue,
  noticeOf,
  onRemove,
  onSignIn,
  onToggleKey,
  onKeyChange,
  onSendKey,
}) => {
  const lang = useLang();
  const added = status?.added ?? [];
  if (added.length === 0) return null;
  const rows = view.page?.services ?? [];
  const note = addedNote(lang, view, { configured: Boolean(status?.configured) });
  return (
    <>
      <SettingRow label={itr(lang, "ocAddedLabel")} description={addedHeadLine(lang, added.length)} note={note || undefined} live />
      {rows.length === 0 && view.state === "reading" && <SettingRow description={itr(lang, "ocAddedReading")} live />}
      {rows.map((service) => {
        const id = service.service;
        const facts = serviceFacts(lang, service);
        return (
          <OpenConnectorServiceRow
            key={id}
            service={service}
            scope="added"
            facts={facts.facts}
            homepageUrl={service.homepageUrl}
            connected={Boolean(status?.accounts?.some((account) => account.service === id))}
            added={service.added}
            configured={Boolean(status?.configured)}
            busy={busy}
            waiting={waiting}
            keyOpen={keyFor === `added:${id}`}
            keyValue={keyValue}
            // What came of a connection, of an adding or of a removal is said here too: a service added
            // usually stands past the first page of the list, where it would be said nowhere.
            note={noticeOf(`oc:${id}`) || noticeOf(`oc-add:${id}`) || facts.note}
            onRemove={() => onRemove(service)}
            onSignIn={() => onSignIn(service)}
            onToggleKey={() => onToggleKey("added", id)}
            onKeyChange={onKeyChange}
            onSendKey={() => onSendKey(service)}
          />
        );
      })}
    </>
  );
};

/**
 * The block with its reading. It is read again each time the added services, the token or the
 * accounts changed, and asks nothing while no service is added or when the daemon is older than
 * this part. The list below does not read again for a mark: its rows read it in the status.
 */
export const OpenConnectorAdded: React.FC<
  OpenConnectorAddedProps & {
    /** Changes each time the added services, the token, the address or the accounts were read again. */
    epoch: string;
    /** Reads a page of the daemon. The daemon's when none is given. */
    read?: (query: OpenConnectorCatalogQuery) => Promise<OpenConnectorCatalogPayload>;
  }
> = ({ epoch, read, ...rest }) => {
  const [view, setView] = useState<AddedView>(ADDED_VIEW_FIRST);
  const reader = useRef<ReturnType<typeof createAddedReader> | null>(null);
  if (!reader.current) reader.current = createAddedReader(read ?? api.openConnectorCatalog, setView);
  // A daemon older than this part answers a status without the added services: nothing is added, then.
  const added = rest.status?.added ?? [];
  // The block reads again for the marks themselves, in their order, and not for how many there are:
  // a service replaced by another between two readings would keep the same count.
  const marks = added.join("|");
  useEffect(() => {
    if (added.length === 0) reader.current!.clear();
    else reader.current!.load();
    // The epoch is what makes the block read again when the token, the address or the accounts changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epoch, marks]);
  return <OpenConnectorAddedBody {...rest} view={view} />;
};
