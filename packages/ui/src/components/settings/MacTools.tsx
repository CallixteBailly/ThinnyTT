import React, { useEffect, useState } from "react";
import { api, type IsolatedBrowserStatusPayload, type VaultStatePayload } from "../../api";
import { useLang } from "../../i18n";
import { itr } from "../../integrationsStrings";
import { PathText } from "../PathText";
import {
  SelectRow,
  SettingBlock,
  SettingGroup,
  SettingItem,
  SettingList,
  SettingNote,
  SettingRow,
  SwitchRow,
  useSettings,
} from "./primitives";
import { useServicesStatus } from "./useServicesStatus";

/**
 * Two groups of the tab Mac control: the isolated browser the assistant may use, and the vault
 * that holds the passwords it types on the desktop. Each group is one SettingGroup the pane
 * composes; each reads what it needs from the daemon when it opens.
 */

/** The delay the daemon leaves before a fill on the desktop, in seconds. */
const FILL_DELAY_SECONDS = 5;

function clockTime(lang: ReturnType<typeof useLang>, iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString(lang === "fr" ? "fr-FR" : "en-US", { hour: "2-digit", minute: "2-digit" });
}

function dateTime(lang: ReturnType<typeof useLang>, iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(lang === "fr" ? "fr-FR" : "en-US", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** The group of the isolated browser: read from the services status when the tab opens. */
export const IsolatedBrowserGroup: React.FC = () => {
  const { services, reload } = useServicesStatus();
  return <IsolatedBrowserGroupBody browser={services?.browser ?? null} reload={reload} />;
};

/** The rows of the isolated browser, with its state given from outside. */
export const IsolatedBrowserGroupBody: React.FC<{
  browser: IsolatedBrowserStatusPayload | null;
  reload: () => Promise<void>;
}> = ({ browser, reload }) => {
  const lang = useLang();
  const { settings, change } = useSettings();
  const [busy, setBusy] = useState(false);

  const closeBrowser = async () => {
    setBusy(true);
    try {
      await api.closeIsolatedBrowser();
      await reload();
    } catch {
      // The daemon says the failure itself: its last error is on the row below.
    } finally {
      setBusy(false);
    }
  };

  const sessionLine = browser
    ? browser.currentUrl
      ? itr(lang, "browserRunning", { url: browser.currentUrl })
      : itr(lang, "browserIdle")
    : undefined;

  return (
    <SettingGroup title={itr(lang, "browserTitle")} hint={itr(lang, "browserHint")}>
      <SwitchRow
        id="set-isolated-browser"
        label={itr(lang, "browserEnabledLabel")}
        checked={settings.isolatedBrowserEnabled ?? false}
        onChange={(enabled) => void change({ isolatedBrowserEnabled: enabled })}
      />
      <SelectRow
        id="set-browser-runner"
        label={itr(lang, "browserRunnerLabel")}
        value={settings.isolatedBrowserRunner ?? "chrome"}
        options={[
          { value: "chrome", label: itr(lang, "runnerChrome") },
          { value: "docker", label: itr(lang, "runnerDocker") },
        ]}
        onChange={(value) => void change({ isolatedBrowserRunner: value === "docker" ? "docker" : "chrome" })}
      />
      {/* The row says how the browser stands: the word of its state, then what runs it in the mono
          type on a line of its own. Nothing before the daemon answered. */}
      <SettingRow
        description={
          browser ? (
            <>
              <strong className={browser.available ? "t-completed" : settings.isolatedBrowserEnabled ? "t-error" : "t-idle"}>
                {browser.available ? itr(lang, "browserReady") : itr(lang, "browserUnavailable")}
              </strong>
              {browser.available && (browser.binaryPath || browser.runner) && (
                <span className="is-code is-line">
                  <PathText value={browser.binaryPath || browser.runner} />
                </span>
              )}
            </>
          ) : undefined
        }
        note={
          browser
            ? browser.lastError
              ? <>
                  {sessionLine}
                  <br />
                  {browser.lastError}
                </>
              : sessionLine
            : undefined
        }
      >
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy || !browser?.running}
          onClick={() => void closeBrowser()}
        >
          {itr(lang, "closeBrowser")}
        </button>
      </SettingRow>
    </SettingGroup>
  );
};

/** The group of the vault: read from the daemon when the tab opens, and again while a fill runs. */
export const VaultGroup: React.FC = () => {
  const { reload } = useServicesStatus();
  const [vault, setVault] = useState<VaultStatePayload | null>(null);

  useEffect(() => {
    let active = true;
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

  const readVault = async () => {
    setVault(await api.getVault());
  };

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

  return <VaultGroupBody vault={vault} readVault={readVault} reloadServices={reload} />;
};

/** The rows of the vault, with its state given from outside. */
export const VaultGroupBody: React.FC<{
  vault: VaultStatePayload | null;
  readVault: () => Promise<void>;
  reloadServices: () => Promise<void>;
}> = ({ vault, readVault, reloadServices }) => {
  const lang = useLang();
  const { settings } = useSettings();
  const [entryTitle, setEntryTitle] = useState("");
  const [entryUrl, setEntryUrl] = useState("");
  const [entryUsername, setEntryUsername] = useState("");
  const [entrySecret, setEntrySecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  // The outcome of a fill, said once per report.
  const [fillMessage, setFillMessage] = useState("");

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

  const run = async (action: () => Promise<string | void>) => {
    setBusy(true);
    setNotice("");
    try {
      const text = await action();
      if (text) setNotice(text);
    } catch (error) {
      setNotice(failureText(error));
    } finally {
      setBusy(false);
    }
  };

  const addEntry = async () => {
    const secret = entrySecret;
    setEntrySecret("");
    await api.createVaultEntry({ title: entryTitle, url: entryUrl, username: entryUsername, secret });
    setEntryTitle("");
    setEntryUrl("");
    setEntryUsername("");
    await readVault();
    await reloadServices();
  };

  const removeEntry = (id: string) => async () => {
    await api.deleteVaultEntry(id);
    await readVault();
  };

  const fillEntry = (id: string, field: "secret" | "username") => async () => {
    setFillMessage("");
    const { filling } = await api.fillVaultEntry(id, field);
    await readVault();
    return itr(lang, "fillPending", { time: clockTime(lang, filling.until) });
  };

  const cancelFill = async () => {
    await api.cancelVaultFill();
    await readVault();
    setNotice("");
  };

  const fillingNow = Boolean(vault?.filling);
  const entries = vault?.entries ?? [];

  return (
    <SettingGroup
      title={itr(lang, "vaultTitle")}
      hint={
        <>
          {itr(lang, "vaultHint", { seconds: FILL_DELAY_SECONDS })}
          {!settings.computerUseEnabled ? ` ${itr(lang, "computerUseOff")}` : null}
        </>
      }
    >
      <SettingRow label={itr(lang, "vaultTitleLabel")} htmlFor="set-vault-entry-title" wide>
        <div className="set-control">
          <input
            id="set-vault-entry-title"
            className="field"
            type="text"
            autoComplete="off"
            value={entryTitle}
            onChange={(event) => setEntryTitle(event.target.value)}
          />
        </div>
      </SettingRow>
      <SettingRow label={itr(lang, "vaultUrlLabel")} htmlFor="set-vault-url" wide>
        <div className="set-control">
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
      </SettingRow>
      <SettingRow label={itr(lang, "vaultUsernameLabel")} htmlFor="set-vault-username" wide>
        <div className="set-control">
          <input
            id="set-vault-username"
            className="field"
            type="text"
            autoComplete="off"
            value={entryUsername}
            onChange={(event) => setEntryUsername(event.target.value)}
          />
        </div>
      </SettingRow>
      <SettingRow label={itr(lang, "vaultSecretLabel")} htmlFor="set-vault-secret" note={notice} live wide>
        <div className="set-control">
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
                void run(addEntry);
              }
            }}
          />
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy || !entryTitle.trim() || !entrySecret}
            onClick={() => void run(addEntry)}
          >
            {itr(lang, "addEntry")}
          </button>
        </div>
      </SettingRow>
      {vault && entries.length === 0 && <SettingRow label={itr(lang, "vaultEmpty")} />}
      {entries.length > 0 && (
        <SettingList label={itr(lang, "vaultTitle")}>
          {entries.map((entry) => (
            <SettingItem
              key={entry.id}
              wide
              label={entry.title}
              description={
                <>
                  {entry.url || itr(lang, "noSite")}
                  <br />
                  {entry.username ? `${entry.username} · ` : ""}
                  {entry.lastUsedAt
                    ? itr(lang, "lastUsedAt", { when: dateTime(lang, entry.lastUsedAt) })
                    : itr(lang, "neverUsed")}
                </>
              }
            >
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy || fillingNow}
                onClick={() => void run(fillEntry(entry.id, "secret"))}
              >
                {itr(lang, "fillSecret")}
              </button>
              {entry.username && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy || fillingNow}
                  onClick={() => void run(fillEntry(entry.id, "username"))}
                >
                  {itr(lang, "fillUsername")}
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm btn-danger"
                disabled={busy || fillingNow}
                onClick={() => void run(removeEntry(entry.id))}
              >
                {itr(lang, "remove")}
              </button>
            </SettingItem>
          ))}
        </SettingList>
      )}
      <SettingBlock>
        <SettingNote live>{notice}</SettingNote>
        {fillingNow && (
          <div className="set-control">
            <button type="button" className="btn btn-sm" onClick={() => void cancelFill()}>
              {itr(lang, "cancelFill")}
            </button>
          </div>
        )}
        <SettingNote live>{fillMessage}</SettingNote>
      </SettingBlock>
    </SettingGroup>
  );
};
