import React, { useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import {
  api,
  openExternalUrl,
  type ComposioAccountPayload,
  type KeyServiceStatusPayload,
  type ServiceKeyName,
  type ServicesStatusPayload,
} from "../../api";
import { useLang, type UiLang } from "../../i18n";
import { itr, type IntKey } from "../../integrationsStrings";
import { SettingGroup, SettingRow } from "./primitives";
import { useServicesStatus } from "./useServicesStatus";

/**
 * The tab Services: what the daemon lends to the assistant outside of Computer Use. Linear,
 * Notion, n8n and Composio open with a key; Composio signs the Google accounts in. Each change
 * here goes to the daemon at once, and the row it came from says how it ended.
 */

/** The Google services Composio connects, by the toolkit name Composio knows them. */
const TOOLKITS: ReadonlyArray<{ toolkit: string; labelKey: IntKey }> = [
  { toolkit: "gmail", labelKey: "toolkitGmail" },
  { toolkit: "googlecalendar", labelKey: "toolkitCalendar" },
  { toolkit: "googledrive", labelKey: "toolkitDrive" },
];

function knownToolkit(toolkit: string): { toolkit: string; labelKey: IntKey } | undefined {
  return TOOLKITS.find((item) => item.toolkit === toolkit.toLowerCase());
}

function toolkitLabel(lang: UiLang, toolkit: string): string {
  const known = knownToolkit(toolkit);
  return known ? itr(lang, known.labelKey) : toolkit;
}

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
  status: KeyServiceStatusPayload | null;
  labelKey: IntKey;
  busy: boolean;
  /** The outcome of the last command about this key; the last error of the daemon fills in. */
  note?: string;
  /** Buttons that come after the key buttons, on the same row (the check of Composio). */
  actions?: ReactNode;
  onSave: (value: string) => Promise<void>;
  onClear: () => Promise<void>;
}> = ({ name, status, labelKey, busy, note = "", actions, onSave, onClear }) => {
  const lang = useLang();
  const [value, setValue] = useState("");
  const inputId = `set-${name}-key`;
  const shown = status?.viewer?.name ?? status?.botName ?? null;
  const line = !status
    ? ""
    : status.connected
      ? shown
        ? itr(lang, "connectedAs", { name: shown })
        : itr(lang, "statusConnected")
      : status.keySaved
        ? itr(lang, "statusUnreachable")
        : itr(lang, "statusNotConfigured");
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
            <strong className={status.connected ? "t-completed" : "t-idle"}>{line}</strong>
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

  const failureText = (error: unknown): string => {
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

  const saveKey = (name: ServiceKeyName) => async (value: string) => {
    await api.saveServiceKey(name, value);
    await reload();
    setNotice({ area: name, text: itr(lang, "keySaved") });
  };

  const clearKey = (name: ServiceKeyName) => async () => {
    await api.clearServiceKey(name);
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
    </div>
  );
};
