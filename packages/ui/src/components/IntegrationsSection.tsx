import React, { useEffect, useState } from "react";
import type { ThinnySettings } from "@thinnytt/shared";
import {
  api,
  openExternalUrl,
  type KeyServiceStatusPayload,
  type ServiceKeyName,
  type ServicesStatusPayload,
  type VaultStatePayload,
} from "../api";
import { useLang, type UiLang } from "../i18n";
import { itr, type IntKey } from "../integrationsStrings";

export interface IntegrationsSectionProps {
  settings: ThinnySettings;
  /** Saves at once what changes here; the rest of the panel keeps its Save button. */
  onUpdateSettings: (patch: Partial<ThinnySettings>) => Promise<unknown>;
}

/** The delay the daemon leaves before a fill on the desktop, in seconds. */
const FILL_DELAY_SECONDS = 5;

/** The Google services Composio connects, by the toolkit name Composio knows them. */
const TOOLKITS: ReadonlyArray<{ toolkit: string; labelKey: IntKey }> = [
  { toolkit: "gmail", labelKey: "toolkitGmail" },
  { toolkit: "googlecalendar", labelKey: "toolkitCalendar" },
  { toolkit: "googledrive", labelKey: "toolkitDrive" },
];

function clockTime(lang: UiLang, iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString(lang === "fr" ? "fr-FR" : "en-US", { hour: "2-digit", minute: "2-digit" });
}

function dateTime(lang: UiLang, iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(lang === "fr" ? "fr-FR" : "en-US", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function toolkitLabel(lang: UiLang, toolkit: string): string {
  const known = TOOLKITS.find((item) => item.toolkit === toolkit.toLowerCase());
  return known ? itr(lang, known.labelKey) : toolkit;
}

/** The key of a service: what the daemon says of it, where to enter it, how to forget it. */
const KeyBlock: React.FC<{
  lang: UiLang;
  name: ServiceKeyName;
  status: KeyServiceStatusPayload | null;
  labelKey: IntKey;
  busy: boolean;
  onSave: (value: string) => Promise<void>;
  onClear: () => Promise<void>;
}> = ({ lang, name, status, labelKey, busy, onSave, onClear }) => {
  const [value, setValue] = useState("");
  const inputId = `set-${name}-key`;
  const shown = status?.viewer?.name ?? status?.botName ?? null;
  const line = status?.connected
    ? shown
      ? itr(lang, "connectedAs", { name: shown })
      : itr(lang, "statusConnected")
    : status?.keySaved
      ? itr(lang, "statusUnreachable")
      : itr(lang, "statusNotConfigured");
  const submit = async () => {
    const trimmed = value.trim();
    if (!trimmed) return;
    await onSave(trimmed);
    setValue("");
  };
  return (
    <>
      <p className="field-hint">
        <strong className={status?.connected ? "t-completed" : "t-idle"}>{line}</strong>
        {status?.keyFromEnv ? ` (${itr(lang, "keyFromEnv")})` : ""}
      </p>
      <div className="form-row">
        <label htmlFor={inputId}>{itr(lang, labelKey)}</label>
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
      </div>
      <div className="cua-actions">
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
      </div>
      {status?.lastError && <p className="field-hint">{status.lastError}</p>}
    </>
  );
};

/** A number of the settings of WhatsApp: digits (a leading +, spaces and dots accepted), saved when the field is left. */
const NumberField: React.FC<{
  lang: UiLang;
  id: string;
  label: string;
  value: string;
  maxDigits: number;
  disabled: boolean;
  onSave: (digits: string) => Promise<void>;
}> = ({ lang, id, label, value, maxDigits, disabled, onSave }) => {
  const [draft, setDraft] = useState(value);
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    setDraft(value);
  }, [value]);
  const commit = async () => {
    const typed = draft.trim();
    const digits = typed.replace(/[+\s().-]/g, "");
    if (digits === value) return;
    if (/\D/.test(digits) || (digits.length > 0 && digits.length < 5)) {
      setRefused(true);
      return;
    }
    setRefused(false);
    await onSave(digits.slice(0, maxDigits));
  };
  return (
    <div className="form-row">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className="field"
        type="text"
        inputMode="tel"
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value);
          setRefused(false);
        }}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void commit();
          }
        }}
      />
      {refused && <p className="field-hint">{itr(lang, "numberRefused")}</p>}
    </div>
  );
};

/**
 * The outside services of the daemon in Settings: Linear, Notion, n8n, Composio, WhatsApp, the
 * isolated browser, the preparation and the vault. Each comes in addition to Computer Use.
 */
export const IntegrationsSection: React.FC<IntegrationsSectionProps> = ({ settings, onUpdateSettings }) => {
  const lang = useLang();
  const [services, setServices] = useState<ServicesStatusPayload | null>(null);
  const [vault, setVault] = useState<VaultStatePayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ scope: string; text: string } | null>(null);
  const [n8nUrl, setN8nUrl] = useState("");
  const [entryTitle, setEntryTitle] = useState("");
  const [entryUrl, setEntryUrl] = useState("");
  const [entryUsername, setEntryUsername] = useState("");
  const [entrySecret, setEntrySecret] = useState("");
  const [fillMessage, setFillMessage] = useState("");

  useEffect(() => {
    let active = true;
    api
      .getServicesStatus()
      .then((res) => {
        if (active) setServices(res);
      })
      .catch(() => {});
    api
      .getVault()
      .then((res) => {
        if (active) setVault(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // While a fill waits or runs on the desktop, the vault is read again to learn how it ended.
  const fillingNow = Boolean(vault?.filling);
  useEffect(() => {
    if (!fillingNow) return;
    let active = true;
    const timer = setInterval(() => {
      api
        .getVault()
        .then((res) => {
          if (active) setVault(res);
        })
        .catch(() => {});
    }, 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [fillingNow]);

  // The outcome of a fill, said once per report.
  const lastFillAt = vault?.lastFill?.at ?? null;
  useEffect(() => {
    const report = vault?.lastFill;
    if (!report) return;
    setFillMessage(
      report.ok
        ? itr(lang, "fillDone")
        : report.error === "Cancelled"
          ? itr(lang, "fillCancelled")
          : itr(lang, "fillFailed", { error: report.error ?? "" }),
    );
    // Only a new report speaks again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastFillAt]);

  const failureText = (error: unknown): string => {
    const text = error instanceof Error && error.message ? error.message : itr(lang, "actionFailed");
    if (/ key refused$/.test(text)) return itr(lang, "keyRefused");
    return text;
  };

  const run = async (scope: string, action: () => Promise<string | void>) => {
    setBusy(true);
    setNotice(null);
    try {
      const text = await action();
      if (text) setNotice({ scope, text });
    } catch (error) {
      setNotice({ scope, text: failureText(error) });
    } finally {
      setBusy(false);
    }
  };

  const saveSettings = async (patch: Partial<ThinnySettings>) => {
    try {
      await onUpdateSettings(patch);
    } catch (error) {
      setNotice({ scope: "services", text: failureText(error) });
    }
  };

  const readServices = async () => setServices(await api.getServicesStatus());

  const saveKey = (name: ServiceKeyName) => async (value: string) => {
    await api.saveServiceKey(name, value);
    await readServices();
    setNotice({ scope: name, text: itr(lang, "keySaved") });
  };

  const clearKey = (name: ServiceKeyName) => async () => {
    await api.clearServiceKey(name);
    await readServices();
    setNotice({ scope: name, text: itr(lang, "keyCleared") });
  };

  const saveN8nUrl = async () => {
    const url = n8nUrl.trim();
    if (!url) return;
    const saved = await api.saveN8nUrl(url);
    setServices((previous) => (previous ? { ...previous, n8n: saved } : previous));
    setN8nUrl("");
    setNotice({ scope: "n8n", text: itr(lang, "urlSaved", { url: saved.savedUrl ?? url }) });
  };

  const clearN8nUrl = async () => {
    const saved = await api.clearN8nUrl();
    setServices((previous) => (previous ? { ...previous, n8n: saved } : previous));
    setNotice({ scope: "n8n", text: itr(lang, "urlCleared") });
  };

  const connectToolkit = (toolkit: string) => async () => {
    const link = await api.connectComposioToolkit(toolkit);
    openExternalUrl(link.redirectUrl);
    setNotice({ scope: "composio", text: itr(lang, "connectionOpened") });
    await readServices();
  };

  const forgetAccount = (id: string) => async () => {
    const saved = await api.disconnectComposio(id);
    setServices((previous) => (previous ? { ...previous, composio: saved } : previous));
  };

  const addEntry = async () => {
    const secret = entrySecret;
    setEntrySecret("");
    await api.createVaultEntry({ title: entryTitle, url: entryUrl, username: entryUsername, secret });
    setEntryTitle("");
    setEntryUrl("");
    setEntryUsername("");
    setVault(await api.getVault());
    await readServices();
  };

  const removeEntry = (id: string) => async () => {
    await api.deleteVaultEntry(id);
    setVault(await api.getVault());
  };

  const fillEntry = (id: string, field: "secret" | "username") => async () => {
    setFillMessage("");
    const { filling } = await api.fillVaultEntry(id, field);
    setVault(await api.getVault());
    setNotice({ scope: "vault", text: itr(lang, "fillPending", { time: clockTime(lang, filling.until) }) });
  };

  const cancelFill = async () => {
    await api.cancelVaultFill();
    setVault(await api.getVault());
    setNotice(null);
  };

  const closeBrowser = async () => {
    await api.closeIsolatedBrowser();
    await readServices();
  };

  const browser = services?.browser ?? null;
  const whatsapp = services?.whatsapp ?? null;
  const nudgeRun = services?.nudges.lastRun ?? null;
  const nudgeLine = nudgeRun
    ? itr(lang, "nudgesLast", {
        when:
          nudgeRun.kind === "announced"
            ? itr(lang, "nudgesRunAnnounced", { count: nudgeRun.checked })
            : nudgeRun.kind === "quiet"
              ? itr(lang, "nudgesRunQuiet")
              : itr(lang, "nudgesRunSkipped", { reason: nudgeRun.reason }),
      })
    : itr(lang, "nudgesNever");
  const accounts = services?.composio.accounts ?? [];

  return (
    <>
      <section className="panel-section" aria-labelledby="set-services-title">
        <h3 id="set-services-title">{itr(lang, "servicesTitle")}</h3>
        <p className="field-hint">{itr(lang, "servicesHint")}</p>
        <p className="field-hint">
          {services && services.tools.length > 0
            ? itr(lang, "toolsLent", { tools: services.tools.join(", ") })
            : itr(lang, "toolsNone")}
        </p>
        {notice?.scope === "services" && (
          <p className="field-hint" role="status">
            {notice.text}
          </p>
        )}
      </section>

      <section className="panel-section" aria-labelledby="set-linear-title">
        <h3 id="set-linear-title">Linear</h3>
        <p className="field-hint">{itr(lang, "linearHint")}</p>
        <KeyBlock
          lang={lang}
          name="linear"
          status={services?.linear ?? null}
          labelKey="keyLabel"
          busy={busy}
          onSave={(value) => run("linear", () => saveKey("linear")(value))}
          onClear={() => run("linear", clearKey("linear"))}
        />
        {notice?.scope === "linear" && (
          <p className="field-hint" role="status">
            {notice.text}
          </p>
        )}
      </section>

      <section className="panel-section" aria-labelledby="set-notion-title">
        <h3 id="set-notion-title">Notion</h3>
        <p className="field-hint">{itr(lang, "notionHint")}</p>
        <KeyBlock
          lang={lang}
          name="notion"
          status={services?.notion ?? null}
          labelKey="tokenLabel"
          busy={busy}
          onSave={(value) => run("notion", () => saveKey("notion")(value))}
          onClear={() => run("notion", clearKey("notion"))}
        />
        {notice?.scope === "notion" && (
          <p className="field-hint" role="status">
            {notice.text}
          </p>
        )}
      </section>

      <section className="panel-section" aria-labelledby="set-n8n-title">
        <h3 id="set-n8n-title">n8n</h3>
        <p className="field-hint">{itr(lang, "n8nHint")}</p>
        <KeyBlock
          lang={lang}
          name="n8n"
          status={services?.n8n ?? null}
          labelKey="keyLabel"
          busy={busy}
          onSave={(value) => run("n8n", () => saveKey("n8n")(value))}
          onClear={() => run("n8n", clearKey("n8n"))}
        />
        <div className="form-row">
          <label htmlFor="set-n8n-url">{itr(lang, "n8nUrlLabel")}</label>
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
                void run("n8n", saveN8nUrl);
              }
            }}
          />
        </div>
        <div className="cua-actions">
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy || n8nUrl.trim().length === 0 || Boolean(services?.n8n.urlFromEnv)}
            onClick={() => void run("n8n", saveN8nUrl)}
          >
            {itr(lang, "save")}
          </button>
          {services?.n8n.urlSaved && !services.n8n.urlFromEnv && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => void run("n8n", clearN8nUrl)}
            >
              {itr(lang, "removeUrl")}
            </button>
          )}
        </div>
        {notice?.scope === "n8n" && (
          <p className="field-hint" role="status">
            {notice.text}
          </p>
        )}
      </section>

      <section className="panel-section" aria-labelledby="set-composio-title">
        <h3 id="set-composio-title">Composio</h3>
        <p className="field-hint">{itr(lang, "composioHint")}</p>
        <KeyBlock
          lang={lang}
          name="composio"
          status={services?.composio ?? null}
          labelKey="keyLabel"
          busy={busy}
          onSave={(value) => run("composio", () => saveKey("composio")(value))}
          onClear={() => run("composio", clearKey("composio"))}
        />
        <div className="cua-actions">
          {TOOLKITS.map((item) => (
            <button
              key={item.toolkit}
              type="button"
              className="btn btn-sm"
              disabled={busy || !services?.composio.configured}
              onClick={() => void run("composio", connectToolkit(item.toolkit))}
            >
              {itr(lang, "connectService", { service: itr(lang, item.labelKey) })}
            </button>
          ))}
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={() => void run("composio", readServices)}
          >
            {itr(lang, "checkConnection")}
          </button>
        </div>
        {accounts.length > 0 && (
          <ul className="memory-facts">
            {accounts.map((account) => (
              <li key={account.id} className="memory-fact">
                <span className="memory-fact-text">
                  {itr(lang, "accountStatus", {
                    service: toolkitLabel(lang, account.toolkit),
                    status: account.status,
                  })}
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => void run("composio", forgetAccount(account.id))}
                >
                  {itr(lang, "forgetAccount")}
                </button>
              </li>
            ))}
          </ul>
        )}
        {notice?.scope === "composio" && (
          <p className="field-hint" role="status">
            {notice.text}
          </p>
        )}
      </section>

      <section className="panel-section" aria-labelledby="set-whatsapp-title">
        <h3 id="set-whatsapp-title">WhatsApp</h3>
        <p className="field-hint">{itr(lang, "whatsappHint")}</p>
        <KeyBlock
          lang={lang}
          name="whatsapp"
          status={whatsapp}
          labelKey="tokenLabel"
          busy={busy}
          onSave={(value) => run("whatsapp", () => saveKey("whatsapp")(value))}
          onClear={() => run("whatsapp", clearKey("whatsapp"))}
        />
        <NumberField
          lang={lang}
          id="set-whatsapp-number-id"
          label={itr(lang, "phoneNumberIdLabel")}
          value={whatsapp?.phoneNumberId ?? ""}
          maxDigits={30}
          disabled={Boolean(whatsapp?.phoneNumberIdFromEnv)}
          onSave={(digits) => saveSettings({ whatsappPhoneNumberId: digits })}
        />
        <NumberField
          lang={lang}
          id="set-whatsapp-recipient"
          label={itr(lang, "recipientLabel")}
          value={whatsapp?.recipient ?? ""}
          maxDigits={15}
          disabled={false}
          onSave={(digits) => saveSettings({ whatsappRecipient: digits })}
        />
        <label className="check">
          <input
            id="set-whatsapp-recaps"
            type="checkbox"
            checked={settings.whatsappRecaps ?? false}
            onChange={(event) => void saveSettings({ whatsappRecaps: event.target.checked })}
          />
          <span>{itr(lang, "whatsappRecapsLabel")}</span>
        </label>
        {notice?.scope === "whatsapp" && (
          <p className="field-hint" role="status">
            {notice.text}
          </p>
        )}
      </section>

      <section className="panel-section" aria-labelledby="set-browser-title">
        <h3 id="set-browser-title">{itr(lang, "browserTitle")}</h3>
        <p className="field-hint">{itr(lang, "browserHint")}</p>
        <label className="check">
          <input
            id="set-isolated-browser"
            type="checkbox"
            checked={settings.isolatedBrowserEnabled ?? false}
            onChange={(event) => void saveSettings({ isolatedBrowserEnabled: event.target.checked })}
          />
          <span>{itr(lang, "browserEnabledLabel")}</span>
        </label>
        <div className="form-row">
          <label htmlFor="set-browser-runner">{itr(lang, "browserRunnerLabel")}</label>
          <select
            id="set-browser-runner"
            className="field"
            value={settings.isolatedBrowserRunner ?? "chrome"}
            onChange={(event) =>
              void saveSettings({ isolatedBrowserRunner: event.target.value === "docker" ? "docker" : "chrome" })
            }
          >
            <option value="chrome">{itr(lang, "runnerChrome")}</option>
            <option value="docker">{itr(lang, "runnerDocker")}</option>
          </select>
        </div>
        {browser && (
          <p className="field-hint">
            <strong className={browser.available ? "t-completed" : "t-idle"}>
              {browser.available
                ? itr(lang, "browserAvailable", { path: browser.binaryPath ?? browser.runner })
                : itr(lang, "browserUnavailable")}
            </strong>
          </p>
        )}
        <p className="field-hint">
          {browser?.currentUrl
            ? itr(lang, "browserRunning", { url: browser.currentUrl })
            : itr(lang, "browserIdle")}
        </p>
        {browser?.lastError && <p className="field-hint">{browser.lastError}</p>}
        <div className="cua-actions">
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy || !browser?.running}
            onClick={() => void run("browser", closeBrowser)}
          >
            {itr(lang, "closeBrowser")}
          </button>
        </div>
      </section>

      <section className="panel-section" aria-labelledby="set-nudges-title">
        <h3 id="set-nudges-title">{itr(lang, "nudgesTitle")}</h3>
        <p className="field-hint">{itr(lang, "nudgesHint")}</p>
        <label className="check">
          <input
            id="set-automatic-preparation"
            type="checkbox"
            checked={settings.automaticPreparation ?? false}
            onChange={(event) => void saveSettings({ automaticPreparation: event.target.checked })}
          />
          <span>{itr(lang, "nudgesEnabledLabel")}</span>
        </label>
        <p className="field-hint">{nudgeLine}</p>
      </section>

      <section className="panel-section" aria-labelledby="set-vault-title">
        <h3 id="set-vault-title">{itr(lang, "vaultTitle")}</h3>
        <p className="field-hint">{itr(lang, "vaultHint", { seconds: FILL_DELAY_SECONDS })}</p>
        {!settings.computerUseEnabled && <p className="field-hint">{itr(lang, "computerUseOff")}</p>}

        <div className="form-row">
          <label htmlFor="set-vault-entry-title">{itr(lang, "vaultTitleLabel")}</label>
          <input
            id="set-vault-entry-title"
            className="field"
            type="text"
            autoComplete="off"
            value={entryTitle}
            onChange={(event) => setEntryTitle(event.target.value)}
          />
        </div>
        <div className="form-row">
          <label htmlFor="set-vault-url">{itr(lang, "vaultUrlLabel")}</label>
          <input
            id="set-vault-url"
            className="field"
            type="text"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://"
            value={entryUrl}
            onChange={(event) => setEntryUrl(event.target.value)}
          />
        </div>
        <div className="form-row">
          <label htmlFor="set-vault-username">{itr(lang, "vaultUsernameLabel")}</label>
          <input
            id="set-vault-username"
            className="field"
            type="text"
            autoComplete="off"
            value={entryUsername}
            onChange={(event) => setEntryUsername(event.target.value)}
          />
        </div>
        <div className="form-row">
          <label htmlFor="set-vault-secret">{itr(lang, "vaultSecretLabel")}</label>
          <input
            id="set-vault-secret"
            className="field"
            type="password"
            autoComplete="off"
            value={entrySecret}
            onChange={(event) => setEntrySecret(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && entryTitle.trim() && entrySecret) {
                event.preventDefault();
                void run("vault", addEntry);
              }
            }}
          />
        </div>
        <div className="cua-actions">
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy || !entryTitle.trim() || !entrySecret}
            onClick={() => void run("vault", addEntry)}
          >
            {itr(lang, "addEntry")}
          </button>
        </div>

        {vault && vault.entries.length > 0 ? (
          <ul className="memory-facts">
            {vault.entries.map((entry) => (
              <li key={entry.id} className="memory-fact">
                <span className="memory-fact-text">
                  {entry.title}
                  {` (${entry.url || itr(lang, "noSite")})`}
                  {entry.username ? `, ${entry.username}` : ""}
                  {`, ${
                    entry.lastUsedAt
                      ? itr(lang, "lastUsedAt", { when: dateTime(lang, entry.lastUsedAt) })
                      : itr(lang, "neverUsed")
                  }`}
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy || fillingNow}
                  onClick={() => void run("vault", fillEntry(entry.id, "secret"))}
                >
                  {itr(lang, "fillSecret")}
                </button>
                {entry.username && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busy || fillingNow}
                    onClick={() => void run("vault", fillEntry(entry.id, "username"))}
                  >
                    {itr(lang, "fillUsername")}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  disabled={busy || fillingNow}
                  onClick={() => void run("vault", removeEntry(entry.id))}
                >
                  {itr(lang, "remove")}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="field-hint">{itr(lang, "vaultEmpty")}</p>
        )}

        {notice?.scope === "vault" && (
          <p className="field-hint" role="status">
            {notice.text}
          </p>
        )}
        {fillingNow && (
          <div className="cua-actions">
            <button type="button" className="btn btn-sm" onClick={() => void cancelFill()}>
              {itr(lang, "cancelFill")}
            </button>
          </div>
        )}
        {fillMessage && (
          <p className="field-hint" role="status">
            {fillMessage}
          </p>
        )}
      </section>
    </>
  );
};

export default IntegrationsSection;
