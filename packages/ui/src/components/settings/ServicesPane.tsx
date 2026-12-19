import React, { useEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import {
  api,
  openExternalUrl,
  type ComposioAccountPayload,
  type KeyServiceStatusPayload,
  type OpenConnectorAccountPayload,
  type OpenConnectorServicePayload,
  type OpenConnectorStatusPayload,
  type ServiceKeyName,
  type ServicesStatusPayload,
} from "../../api";
import { useLang, type UiLang } from "../../i18n";
import { itr, type IntKey } from "../../integrationsStrings";
import {
  openConnectorSignInPending,
  rememberOpenConnectorSignIn,
  refusedKeyError,
  watchOpenConnectorSignIn,
  type OpenConnectorWaiting,
} from "./openConnectorSignIn";
import { SettingGroup, SettingRow, SwitchRow } from "./primitives";
import { useServicesStatus } from "./useServicesStatus";

/**
 * The tab Services: what the daemon lends to the assistant outside of Computer Use. Linear,
 * Notion, n8n and Composio open with a key; Composio signs the Google accounts in; OpenConnector
 * opens with a token and lends the catalog of its runtime, account by account. Each change here
 * goes to the daemon at once, and the row it came from says how it ended.
 */

/** The Google services Composio connects, by the toolkit name Composio knows them. */
const TOOLKITS: ReadonlyArray<{ toolkit: string; labelKey: IntKey }> = [
  { toolkit: "gmail", labelKey: "toolkitGmail" },
  { toolkit: "googlecalendar", labelKey: "toolkitCalendar" },
  { toolkit: "googledrive", labelKey: "toolkitDrive" },
];

/** How many services of a search of the OpenConnector catalog are listed, at most. */
export const OC_RESULTS_SHOWN = 12;

/**
 * What the row of the runtime says of it, by what the daemon answered: the runtime in use when it
 * answers, the runtime declared when a token is there and nothing answers, and the runtime declared
 * while no token is there, since nothing was asked of it.
 */
export function openConnectorRuntimeLine(
  lang: UiLang,
  status: Pick<OpenConnectorStatusPayload, "connected" | "configured">,
  url: string
): string {
  return itr(
    lang,
    status.connected ? "ocRuntime" : status.configured ? "ocRuntimeUnreached" : "ocRuntimeDefault",
    { url }
  );
}

/** What the row of the search says under its field: nothing found, or more found than listed. */
export function openConnectorSearchNote(
  lang: UiLang,
  search: { services: OpenConnectorServicePayload[]; query: string } | null
): string {
  if (!search) return "";
  if (search.services.length === 0) return itr(lang, "ocSearchNone", { query: search.query });
  if (search.services.length > OC_RESULTS_SHOWN) {
    return itr(lang, "ocResultsCapped", { shown: OC_RESULTS_SHOWN, count: search.services.length });
  }
  return "";
}

function knownToolkit(toolkit: string): { toolkit: string; labelKey: IntKey } | undefined {
  return TOOLKITS.find((item) => item.toolkit === toolkit.toLowerCase());
}

function toolkitLabel(lang: UiLang, toolkit: string): string {
  const known = knownToolkit(toolkit);
  return known ? itr(lang, known.labelKey) : toolkit;
}

/** An account of the OpenConnector runtime on one line: its name, its service, whether it is the default. */
export function openConnectorAccountLine(lang: UiLang, account: OpenConnectorAccountPayload): string {
  if (!account.alias) return itr(lang, "ocAccountNameless", { service: account.service });
  return itr(lang, account.isDefault ? "ocAccountDefault" : "ocAccount", {
    alias: account.alias,
    service: account.service,
  });
}

/** How a service of the catalog connects from here: a sign-in, a key, or neither of the two. */
export function openConnectorWays(service: OpenConnectorServicePayload): { signIn: boolean; apiKey: boolean; noAuth: boolean } {
  const types = service.authTypes.map((type) => type.toLowerCase());
  return {
    signIn: types.includes("oauth2"),
    apiKey: types.includes("api_key") || types.includes("apikey"),
    noAuth: types.includes("no_auth") || types.includes("none"),
  };
}

/**
 * One service of the catalog, as a search of the settings lists it: what connects it stands on
 * the right (a sign-in, or its key sent once to the runtime), and the row says how it ended.
 */
export const OpenConnectorServiceRow: React.FC<{
  service: OpenConnectorServicePayload;
  connected: boolean;
  /** False until the token of the runtime is in place: nothing can be asked of it yet. */
  configured: boolean;
  busy: boolean;
  /** A sign-in of another service is being followed: one at a time. */
  waiting: boolean;
  /** True when the field of the key of this service is open. */
  keyOpen: boolean;
  keyValue: string;
  note?: string;
  onSignIn: () => void;
  onToggleKey: () => void;
  onKeyChange: (value: string) => void;
  onSendKey: () => void;
}> = ({
  service,
  connected,
  configured,
  busy,
  waiting,
  keyOpen,
  keyValue,
  note,
  onSignIn,
  onToggleKey,
  onKeyChange,
  onSendKey,
}) => {
  const lang = useLang();
  const ways = openConnectorWays(service);
  const name = service.displayName || service.service;
  const keyId = `set-openconnector-key-${service.service}`;
  const description = [
    service.categories.length ? service.categories.join(", ") : "",
    ways.noAuth ? itr(lang, "ocNoAuth") : "",
    connected ? itr(lang, "statusConnected") : "",
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <SettingRow
      label={name}
      htmlFor={keyOpen ? keyId : undefined}
      description={description || undefined}
      note={note || (ways.signIn || ways.apiKey ? "" : itr(lang, "ocOtherAuth"))}
      live
      wide={keyOpen}
    >
      <div className="set-control">
        {ways.signIn && (
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy || waiting || !configured}
            onClick={onSignIn}
          >
            {itr(lang, "connectService", { service: name })}
          </button>
        )}
        {ways.apiKey && (
          <button type="button" className="btn btn-sm" disabled={busy || !configured} onClick={onToggleKey}>
            {itr(lang, keyOpen ? "ocKeyHide" : "ocKeyToggle")}
          </button>
        )}
        {keyOpen && (
          <input
            id={keyId}
            className="field"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={keyValue}
            placeholder={itr(lang, "ocKeyPlaceholder", { service: name })}
            onChange={(event) => onKeyChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && keyValue.trim() && !busy) {
                event.preventDefault();
                onSendKey();
              }
            }}
          />
        )}
        {keyOpen && (
          <button type="button" className="btn btn-sm" disabled={busy || keyValue.trim().length === 0} onClick={onSendKey}>
            {itr(lang, "ocSendKey")}
          </button>
        )}
      </div>
    </SettingRow>
  );
};

/** What the row of a key reads of the status of its service: the rest of the status is not its business. */
export type KeyFieldStatus = Pick<KeyServiceStatusPayload, "connected" | "keySaved" | "keyFromEnv" | "lastError" | "viewer" | "botName">;

/**
 * The key of a service, on one row: its state on the left, the field and its buttons on the
 * right. The key goes to the Keychain of the Mac through the daemon; the interface keeps
 * nothing of it. Saving and forgetting keep their own buttons, and the outcome is said in the
 * note of the row.
 */
export const KeyField: React.FC<{
  /** Names the service: the field takes the id set-{name}-key, as before. */
  name: ServiceKeyName;
  /** What the daemon says of the key; null until it answered, and the row then says nothing. */
  status: KeyFieldStatus | null;
  labelKey: IntKey;
  busy: boolean;
  /** The outcome of the last command about this key; the last error of the daemon fills in. */
  note?: string;
  /** Buttons that come after the key buttons, on the same row (the check of Composio). */
  actions?: ReactNode;
  /**
   * A key that is kept and never tested from here (the administrator token of a runtime): its row
   * says only whether it is there.
   */
  untested?: boolean;
  onSave: (value: string) => Promise<void>;
  onClear: () => Promise<void>;
}> = ({ name, status, labelKey, busy, note = "", actions, untested = false, onSave, onClear }) => {
  const lang = useLang();
  const [value, setValue] = useState("");
  const inputId = `set-${name}-key`;
  const shown = status?.viewer?.name ?? status?.botName ?? null;
  const line = !status
    ? ""
    : untested
      ? status.keySaved
        ? itr(lang, "keySaved")
        : itr(lang, "statusNotConfigured")
      : status.connected
        ? shown
          ? itr(lang, "connectedAs", { name: shown })
          : itr(lang, "statusConnected")
        : status.keySaved
          ? itr(lang, "statusUnreachable")
          : itr(lang, "statusNotConfigured");
  const inPlace = Boolean(status && (status.connected || (untested && status.keySaved)));
  const submit = async () => {
    const trimmed = value.trim();
    if (!trimmed) return;
    await onSave(trimmed);
    setValue("");
  };
  return (
    <SettingRow
      label={itr(lang, labelKey)}
      htmlFor={inputId}
      description={
        status ? (
          <>
            <strong className={inPlace ? "t-completed" : "t-idle"}>{line}</strong>
            {status.keyFromEnv ? ` (${itr(lang, "keyFromEnv")})` : ""}
          </>
        ) : undefined
      }
      note={note || status?.lastError || ""}
      live
      wide
    >
      <div className="set-control">
        <input
          id={inputId}
          className="field"
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={value}
          placeholder={status?.keySaved ? itr(lang, "keySavedPlaceholder") : itr(lang, "keyPlaceholder")}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && value.trim()) {
              event.preventDefault();
              void submit();
            }
          }}
        />
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy || value.trim().length === 0}
          onClick={() => void submit()}
        >
          {itr(lang, "save")}
        </button>
        {status?.keySaved && !status.keyFromEnv && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void onClear()}>
            {itr(lang, "removeKey")}
          </button>
        )}
        {actions}
      </div>
    </SettingRow>
  );
};

/** The tab Services: reads its status from the daemon when it opens, then shows the rows. */
export const ServicesPane: React.FC = () => {
  const { services, setServices, reload } = useServicesStatus();
  return <ServicesPaneBody services={services} setServices={setServices} reload={reload} />;
};

/** The rows of the tab Services, with the status of the services given from outside. */
export const ServicesPaneBody: React.FC<{
  services: ServicesStatusPayload | null;
  setServices: Dispatch<SetStateAction<ServicesStatusPayload | null>>;
  reload: () => Promise<void>;
}> = ({ services, setServices, reload }) => {
  const lang = useLang();
  const [busy, setBusy] = useState(false);
  // The outcome of the last command, and the row it belongs to: "linear", "notion", "n8n-key",
  // "n8n-url", "composio", or "toolkit:gmail" and its like.
  const [notice, setNotice] = useState<{ area: string; text: string } | null>(null);
  const [n8nUrl, setN8nUrl] = useState("");
  // OpenConnector: the address of a runtime of the owner, the search of its catalog, the key of a
  // provider while it is typed (it leaves at once and is never kept), and the sign-in being followed.
  // A sign-in that was being followed when the tab closed is taken up again.
  const [ocOrigin, setOcOrigin] = useState("");
  const [ocQuery, setOcQuery] = useState("");
  const [ocSearched, setOcSearched] = useState("");
  const [ocResults, setOcResults] = useState<OpenConnectorServicePayload[] | null>(null);
  const [ocKeyFor, setOcKeyFor] = useState<string | null>(null);
  const [ocKey, setOcKey] = useState("");
  const [ocWaiting, setOcWaiting] = useState<OpenConnectorWaiting | null>(() => openConnectorSignInPending());
  // How the last sign-in ended. It has its own row: a new search replaces the rows of the services.
  const [ocOutcome, setOcOutcome] = useState<string | null>(null);

  const failureText = (error: unknown): string => {
    // What the daemon named by its code, in the words of the settings.
    const code = (error as { code?: unknown } | null)?.code;
    if (code === "admin_token_required") return itr(lang, "ocAdminNeeded");
    if (code === "admin_token_refused") return itr(lang, "ocAdminRefused");
    if (code === "runtime_token_refused") return itr(lang, "ocTokenRefused");
    const text = error instanceof Error && error.message ? error.message : itr(lang, "actionFailed");
    if (/ key refused$/.test(text)) return itr(lang, "keyRefused");
    return text;
  };

  const run = async (area: string, action: () => Promise<string | void>) => {
    setBusy(true);
    setNotice(null);
    try {
      const text = await action();
      if (text) setNotice({ area, text });
    } catch (error) {
      setNotice({ area, text: failureText(error) });
    } finally {
      setBusy(false);
    }
  };

  // Another token, or another runtime: what was searched, typed, or waited for on the one before
  // goes, so that nothing typed for it is ever sent to the next.
  const resetOcRuntime = () => {
    setOcResults(null);
    setOcSearched("");
    setOcKeyFor(null);
    setOcKey("");
    setOcWaiting(null);
    setOcOutcome(null);
    rememberOpenConnectorSignIn(null);
  };

  const saveKey = (name: ServiceKeyName) => async (value: string) => {
    await api.saveServiceKey(name, value);
    if (name === "openconnector") resetOcRuntime();
    await reload();
    setNotice({ area: name, text: itr(lang, "keySaved") });
  };

  const clearKey = (name: ServiceKeyName) => async () => {
    await api.clearServiceKey(name);
    if (name === "openconnector") resetOcRuntime();
    await reload();
    setNotice({ area: name, text: itr(lang, "keyCleared") });
  };

  const saveN8nUrl = async () => {
    const url = n8nUrl.trim();
    if (!url) return;
    const saved = await api.saveN8nUrl(url);
    setServices((previous) => (previous ? { ...previous, n8n: saved } : previous));
    setN8nUrl("");
    setNotice({ area: "n8n-url", text: itr(lang, "urlSaved", { url: saved.savedUrl ?? url }) });
  };

  const clearN8nUrl = async () => {
    const saved = await api.clearN8nUrl();
    setServices((previous) => (previous ? { ...previous, n8n: saved } : previous));
    setNotice({ area: "n8n-url", text: itr(lang, "urlCleared") });
  };

  const patchOpenConnector = (saved: ServicesStatusPayload["openconnector"]) => {
    setServices((previous) => (previous ? { ...previous, openconnector: saved } : previous));
  };

  const saveOcOrigin = async () => {
    const url = ocOrigin.trim();
    if (!url) return;
    const saved = await api.saveOpenConnectorOrigin(url);
    resetOcRuntime();
    patchOpenConnector(saved);
    setOcOrigin("");
    return itr(lang, "ocOriginSaved", { url: saved.savedOrigin || url });
  };

  const clearOcOrigin = async () => {
    const saved = await api.clearOpenConnectorOrigin();
    resetOcRuntime();
    patchOpenConnector(saved);
    return itr(lang, "ocOriginCleared");
  };

  const searchOcServices = async () => {
    const query = ocQuery.trim();
    if (!query) return;
    const { services: found } = await api.findOpenConnectorServices(query);
    setOcResults(found);
    setOcSearched(query);
    setOcKeyFor(null);
    setOcKey("");
  };

  // The sign-in of a service: the page of the provider opens in the browser, then the runtime is
  // asked where it stands until it ends. One sign-in is followed at a time.
  const signInOcService = (service: OpenConnectorServicePayload) => async () => {
    const started = await api.startOpenConnectorSignIn(service.service);
    const name = service.displayName || service.service;
    if (!openExternalUrl(started.authorizationUrl)) {
      // The runtime started a sign-in that nobody can sign here: it expires on its own.
      throw new Error(itr(lang, "ocSignInNoBrowser", { url: started.authorizationUrl }));
    }
    const waiting: OpenConnectorWaiting = {
      service: service.service,
      name,
      requestId: started.connectionRequestId,
      startedAt: Date.now(),
    };
    rememberOpenConnectorSignIn(waiting);
    setOcWaiting(waiting);
    setOcOutcome(null);
    return itr(lang, "ocSignInOpened", { service: name });
  };

  const sendOcKey = (service: OpenConnectorServicePayload) => async () => {
    const key = ocKey.trim();
    if (!key) return;
    const { connection } = await api.connectOpenConnectorWithKey(service.service, key).catch((error: unknown) => {
      // The provider refused the key: said in a sentence, with the service and its reason.
      throw refusedKeyError(lang, service.displayName || service.service, error, failureText(error));
    });
    setOcKey("");
    setOcKeyFor(null);
    await reload();
    return itr(lang, "ocKeyConnected", { alias: connection.alias || service.service, service: service.service });
  };

  const setOcMutating = async (allowed: boolean) => {
    patchOpenConnector(await api.allowOpenConnectorMutating(allowed));
    return itr(lang, "ocMutatingSaved");
  };

  // The watch reads the language and the reload of the moment it was started in, and is not
  // restarted by a render: only a new sign-in, or the tab closing, stops it.
  const latest = useRef({ reload });
  latest.current = { reload };
  useEffect(() => {
    if (!ocWaiting) return;
    return watchOpenConnectorSignIn({
      read: () => api.readOpenConnectorSignIn(ocWaiting.requestId),
      lang,
      service: ocWaiting.name,
      refused: failureText,
      settled: (text) => {
        rememberOpenConnectorSignIn(null);
        setOcWaiting(null);
        setOcOutcome(text);
        // An account may have just arrived: the status is read again, and a daemon out of reach is no news.
        latest.current.reload().catch(() => undefined);
      },
    });
    // The language is kept from the start of the watch on purpose: a sign-in is a moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ocWaiting]);

  const connectToolkit = (toolkit: string) => async () => {
    const link = await api.connectComposioToolkit(toolkit);
    openExternalUrl(link.redirectUrl);
    await reload();
    return itr(lang, "connectionOpened");
  };

  const forgetAccount = (account: ComposioAccountPayload) => async () => {
    const saved = await api.disconnectComposio(account.id);
    setServices((previous) => (previous ? { ...previous, composio: saved } : previous));
  };

  // The row an outcome about an account is said in: the row of its toolkit when it is one of
  // the Google services, the row of the account otherwise.
  const accountArea = (account: ComposioAccountPayload): string => {
    const known = knownToolkit(account.toolkit);
    return known ? `toolkit:${known.toolkit}` : `account:${account.id}`;
  };

  const noticeOf = (area: string): string => (notice?.area === area ? notice.text : "");
  const accounts = services?.composio.accounts ?? [];
  // OpenConnector, and the runtime it goes to: what the daemon says, else the saved address, else the gateway OOMOL hosts.
  const openconnector = services?.openconnector ?? null;
  const ocAccounts = openconnector?.accounts ?? null;
  const ocRuntime = openconnector?.origin || openconnector?.savedOrigin || "https://connector.oomol.com";
  const ocAccountText =
    !openconnector?.configured
      ? undefined
      : ocAccounts === null
        ? itr(lang, "ocAccountsUnread")
        : ocAccounts.length === 0
          ? itr(lang, "ocAccountsNone")
          : ocAccounts.map((account) => openConnectorAccountLine(lang, account)).join(", ");
  // The accounts of other services than the three Google ones have no row of their own above.
  const otherAccounts = accounts.filter((account) => !knownToolkit(account.toolkit));
  const composioCheck = (
    <button
      type="button"
      className="btn btn-sm"
      disabled={busy}
      onClick={() => void run("composio", reload)}
    >
      {itr(lang, "checkConnection")}
    </button>
  );
  const ocCheck = (
    <button
      type="button"
      className="btn btn-sm"
      disabled={busy}
      onClick={() => void run("openconnector", reload)}
    >
      {itr(lang, "checkConnection")}
    </button>
  );
  // The administrator token is kept and never tested from here: the row says whether it is there.
  const ocAdminStatus: KeyFieldStatus = {
    connected: false,
    keySaved: Boolean(openconnector?.adminKeySaved),
    keyFromEnv: Boolean(openconnector?.adminKeyFromEnv),
    lastError: null,
    viewer: null,
    botName: null,
  };
  // Its row stands only where it means something: a runtime the owner hosts, by its address.
  const ocAdminRow = Boolean(openconnector && (openconnector.originSaved || openconnector.originFromEnv || openconnector.adminKeySaved));
  const ocShown = (ocResults ?? []).slice(0, OC_RESULTS_SHOWN);

  return (
    <div className="settings-column">
      {/* The lead of the tab: how a service opens, then what it lends today */}
      <SettingGroup>
        <SettingRow
          description={itr(lang, "servicesHint")}
          note={
            services &&
            (services.tools.length > 0
              ? itr(lang, "toolsLent", { tools: services.tools.join(", ") })
              : itr(lang, "toolsNone"))
          }
          live
        />
      </SettingGroup>

      <SettingGroup title="Linear" hint={itr(lang, "linearHint")}>
        <KeyField
          name="linear"
          status={services?.linear ?? null}
          labelKey="keyLabel"
          busy={busy}
          note={noticeOf("linear")}
          onSave={(value) => run("linear", () => saveKey("linear")(value))}
          onClear={() => run("linear", clearKey("linear"))}
        />
      </SettingGroup>

      <SettingGroup title="Notion" hint={itr(lang, "notionHint")}>
        <KeyField
          name="notion"
          status={services?.notion ?? null}
          labelKey="tokenLabel"
          busy={busy}
          note={noticeOf("notion")}
          onSave={(value) => run("notion", () => saveKey("notion")(value))}
          onClear={() => run("notion", clearKey("notion"))}
        />
      </SettingGroup>

      <SettingGroup title="n8n" hint={itr(lang, "n8nHint")}>
        <KeyField
          name="n8n"
          status={services?.n8n ?? null}
          labelKey="keyLabel"
          busy={busy}
          note={noticeOf("n8n-key")}
          onSave={(value) => run("n8n-key", () => saveKey("n8n")(value))}
          onClear={() => run("n8n-key", clearKey("n8n"))}
        />
        <SettingRow
          label={itr(lang, "n8nUrlLabel")}
          htmlFor="set-n8n-url"
          note={noticeOf("n8n-url") || services?.n8n.lastError || ""}
          live
          wide
        >
          <div className="set-control">
            <input
              id="set-n8n-url"
              className="field"
              type="text"
              autoComplete="off"
              spellCheck={false}
              disabled={Boolean(services?.n8n.urlFromEnv)}
              value={n8nUrl}
              placeholder={itr(lang, "n8nUrlPlaceholder")}
              onChange={(event) => setN8nUrl(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && n8nUrl.trim()) {
                  event.preventDefault();
                  void run("n8n-url", saveN8nUrl);
                }
              }}
            />
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy || n8nUrl.trim().length === 0 || Boolean(services?.n8n.urlFromEnv)}
              onClick={() => void run("n8n-url", saveN8nUrl)}
            >
              {itr(lang, "save")}
            </button>
            {services?.n8n.urlSaved && !services.n8n.urlFromEnv && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() => void run("n8n-url", clearN8nUrl)}
              >
                {itr(lang, "removeUrl")}
              </button>
            )}
          </div>
        </SettingRow>
      </SettingGroup>

      <SettingGroup title="Composio" hint={itr(lang, "composioHint")}>
        <KeyField
          name="composio"
          status={services?.composio ?? null}
          labelKey="keyLabel"
          busy={busy}
          note={noticeOf("composio")}
          actions={composioCheck}
          onSave={(value) => run("composio", () => saveKey("composio")(value))}
          onClear={() => run("composio", clearKey("composio"))}
        />
        {TOOLKITS.map((item) => {
          const account = accounts.find((item2) => item2.toolkit.toLowerCase() === item.toolkit);
          const area = `toolkit:${item.toolkit}`;
          const service = itr(lang, item.labelKey);
          return (
            <SettingRow key={item.toolkit} label={service} description={account?.status} note={noticeOf(area)} live>
              <div className="set-control">
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy || !services?.composio.configured}
                  onClick={() => void run(area, connectToolkit(item.toolkit))}
                >
                  {itr(lang, "connectService", { service })}
                </button>
                {account && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busy}
                    onClick={() => void run(area, forgetAccount(account))}
                  >
                    {itr(lang, "forgetAccount")}
                  </button>
                )}
              </div>
            </SettingRow>
          );
        })}
        {otherAccounts.map((account) => (
          <SettingRow
            key={account.id}
            label={toolkitLabel(lang, account.toolkit)}
            description={account.status}
            note={noticeOf(accountArea(account))}
            live
          >
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => void run(accountArea(account), forgetAccount(account))}
            >
              {itr(lang, "forgetAccount")}
            </button>
          </SettingRow>
        ))}
      </SettingGroup>

      <SettingGroup title="OpenConnector" hint={itr(lang, "ocHint")}>
        <KeyField
          name="openconnector"
          status={openconnector}
          labelKey="ocTokenLabel"
          busy={busy}
          note={noticeOf("openconnector")}
          actions={ocCheck}
          onSave={(value) => run("openconnector", () => saveKey("openconnector")(value))}
          onClear={() => run("openconnector", clearKey("openconnector"))}
        />
        {ocAdminRow && (
          <KeyField
            name="openconnector-admin"
            status={ocAdminStatus}
            labelKey="ocAdminLabel"
            busy={busy}
            untested
            note={noticeOf("openconnector-admin") || itr(lang, "ocAdminHint")}
            onSave={(value) => run("openconnector-admin", () => saveKey("openconnector-admin")(value))}
            onClear={() => run("openconnector-admin", clearKey("openconnector-admin"))}
          />
        )}
        <SettingRow
          label={itr(lang, "ocOriginLabel")}
          htmlFor="set-openconnector-origin"
          description={
            openconnector && (
              <>
                <strong className={openconnector.connected ? "t-completed" : "t-idle"}>
                  {openConnectorRuntimeLine(lang, openconnector, ocRuntime)}
                </strong>
                {openconnector.serviceCount !== null && ` (${itr(lang, "ocServiceCount", { count: openconnector.serviceCount })})`}
                {openconnector.originFromEnv ? ` (${itr(lang, "keyFromEnv")})` : ""}
              </>
            )
          }
          note={noticeOf("oc-origin")}
          live
          wide
        >
          <div className="set-control">
            <input
              id="set-openconnector-origin"
              className="field"
              type="text"
              autoComplete="off"
              spellCheck={false}
              disabled={Boolean(openconnector?.originFromEnv)}
              value={ocOrigin}
              placeholder={itr(lang, "ocOriginPlaceholder")}
              onChange={(event) => setOcOrigin(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && ocOrigin.trim() && !busy) {
                  event.preventDefault();
                  void run("oc-origin", saveOcOrigin);
                }
              }}
            />
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy || ocOrigin.trim().length === 0 || Boolean(openconnector?.originFromEnv)}
              onClick={() => void run("oc-origin", saveOcOrigin)}
            >
              {itr(lang, "save")}
            </button>
            {openconnector?.originSaved && !openconnector.originFromEnv && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() => void run("oc-origin", clearOcOrigin)}
              >
                {itr(lang, "ocRemoveOrigin")}
              </button>
            )}
          </div>
        </SettingRow>
        <SettingRow
          label={itr(lang, "ocAccountsLabel")}
          description={ocAccountText}
          // Forgetting an account, or credentials proper to a service, stays in the console of the runtime.
          note={
            openconnector?.accountError ||
            (ocAccounts && ocAccounts.length > 0 ? itr(lang, "ocForgetting", { url: ocRuntime }) : "")
          }
          live
        />
        {ocOutcome && <SettingRow label={itr(lang, "ocLastSignIn")} description={ocOutcome} live />}
        <SettingRow
          label={itr(lang, "ocFindLabel")}
          htmlFor="set-openconnector-find"
          note={
            noticeOf("oc-search") ||
            openConnectorSearchNote(lang, ocResults ? { services: ocResults, query: ocSearched } : null)
          }
          live
          wide
        >
          <div className="set-control">
            <input
              id="set-openconnector-find"
              className="field"
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={ocQuery}
              placeholder={itr(lang, "ocFindPlaceholder")}
              onChange={(event) => setOcQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && ocQuery.trim() && !busy) {
                  event.preventDefault();
                  void run("oc-search", searchOcServices);
                }
              }}
            />
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy || ocQuery.trim().length === 0 || !openconnector?.configured}
              onClick={() => void run("oc-search", searchOcServices)}
            >
              {itr(lang, "ocSearch")}
            </button>
          </div>
        </SettingRow>
        {ocShown.map((service) => (
          <OpenConnectorServiceRow
            key={service.service}
            service={service}
            connected={Boolean(ocAccounts?.some((account) => account.service === service.service))}
            configured={Boolean(openconnector?.configured)}
            busy={busy}
            waiting={Boolean(ocWaiting)}
            keyOpen={ocKeyFor === service.service}
            keyValue={ocKey}
            note={
              noticeOf(`oc:${service.service}`) ||
              (ocWaiting?.service === service.service ? itr(lang, "ocSignInWaiting") : "")
            }
            onSignIn={() => void run(`oc:${service.service}`, signInOcService(service))}
            onToggleKey={() => {
              setOcKeyFor(ocKeyFor === service.service ? null : service.service);
              setOcKey("");
            }}
            onKeyChange={setOcKey}
            onSendKey={() => void run(`oc:${service.service}`, sendOcKey(service))}
          />
        ))}
        <SwitchRow
          id="set-openconnector-mutating"
          label={itr(lang, "ocMutatingLabel")}
          description={itr(lang, "ocMutatingHint")}
          note={noticeOf("oc-mutating")}
          live
          checked={Boolean(openconnector?.mutatingAllowed)}
          disabled={busy}
          onChange={(checked) => void run("oc-mutating", () => setOcMutating(checked))}
        />
      </SettingGroup>
    </div>
  );
};
