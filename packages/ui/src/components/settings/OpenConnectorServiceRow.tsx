import React from "react";
import { openExternalUrl, type OpenConnectorServicePayload } from "../../api";
import { useLang } from "../../i18n";
import { itr } from "../../integrationsStrings";
import { OpenConnectorLogo } from "./OpenConnectorLogo";
import { SettingRow } from "./primitives";

/** How a service of the catalog connects from here: a sign-in, a key, or neither of the two. */
export function openConnectorWays(service: Pick<OpenConnectorServicePayload, "authTypes">): { signIn: boolean; apiKey: boolean; noAuth: boolean } {
  const types = service.authTypes.map((type) => type.toLowerCase());
  return {
    signIn: types.includes("oauth2"),
    apiKey: types.includes("api_key") || types.includes("apikey"),
    noAuth: types.includes("no_auth") || types.includes("none"),
  };
}

/**
 * One service of the catalog, as the list of the settings shows it: "Ajouter" stands on a service
 * the owner did not add yet, and "Ajouté" with "Retirer" on one they did. What connects it stands
 * next to them once the service is added, or when an account of it is already there (a sign-in,
 * or its key sent once to the runtime), and the row says how it ended. The list adds what it knows
 * of the service: how many actions it has, the titles that answered a search, and its site, which
 * its name opens in the browser. Its logo stands at the left of its name.
 */
export const OpenConnectorServiceRow: React.FC<{
  service: OpenConnectorServicePayload;
  /** What the list adds after the categories: how many actions the service has. */
  facts?: readonly string[];
  /** Titles of actions that answered a search, one under the other. */
  titles?: readonly string[];
  /** The site of the service: its name opens it in the browser. Only an http or https address. */
  homepageUrl?: string | null;
  connected: boolean;
  /** True when the owner added this service from the settings: a mark the assistant is told of. */
  added: boolean;
  /** False until the token of the runtime is in place: nothing can be asked of it yet. */
  configured: boolean;
  busy: boolean;
  /** A sign-in of another service is being followed: one at a time. */
  waiting: boolean;
  /** True when the field of the key of this service is open. */
  keyOpen: boolean;
  keyValue: string;
  note?: string;
  /**
   * Where the row stands: the list of the services, or the block of those the owner added. A
   * service can stand in both; the field of its key keeps an id of its own on each.
   */
  scope?: "list" | "added";
  /** Given where the row can be added from: the list. */
  onAdd?: () => void;
  /** Given where the row can be taken out from: the list and the block of the added services. */
  onRemove?: () => void;
  onSignIn: () => void;
  onToggleKey: () => void;
  onKeyChange: (value: string) => void;
  onSendKey: () => void;
}> = ({
  service,
  facts,
  titles,
  homepageUrl,
  connected,
  added,
  configured,
  busy,
  waiting,
  keyOpen,
  keyValue,
  note,
  scope = "list",
  onAdd,
  onRemove,
  onSignIn,
  onToggleKey,
  onKeyChange,
  onSendKey,
}) => {
  const lang = useLang();
  const ways = openConnectorWays(service);
  const name = service.displayName || service.service;
  const keyId = `set-openconnector-key-${scope}-${service.service}`;
  // The ways to connect an account stand on a row once the service is added, or once an account of it is there.
  const waysOpen = added || connected;
  const text = [
    service.categories.length ? service.categories.join(", ") : "",
    ...(facts ?? []),
    ways.noAuth ? itr(lang, "ocNoAuth") : "",
    connected ? itr(lang, "statusConnected") : "",
  ]
    .filter(Boolean)
    .join(", ");
  // The site opens in the browser, never in the console: only an http or https address, and only
  // while the label does not stand for the field of the key.
  const site = !keyOpen && homepageUrl && /^https?:\/\/\S+$/i.test(homepageUrl) ? homepageUrl : null;
  const lines = [text, ...(titles ?? [])].filter(Boolean);
  return (
    <SettingRow
      labelClassName="oc-service-head"
      label={
        <>
          <OpenConnectorLogo service={service.service} name={name} />
          {site ? (
            <a
              className="oc-service-name"
              href={site}
              title={itr(lang, "ocCatalogSite", { service: name })}
              onClick={(event) => {
                event.preventDefault();
                openExternalUrl(site);
              }}
              // A click on the wheel opens the address nowhere: the site opens from the name alone.
              onAuxClick={(event) => event.preventDefault()}
            >
              {name}
            </a>
          ) : (
            name
          )}
        </>
      }
      htmlFor={keyOpen ? keyId : undefined}
      description={
        lines.length > 1 ? (
          <>
            {lines.map((line, index) => (
              <React.Fragment key={line}>
                {index > 0 && <br />}
                <span className={index > 0 ? "oc-service-title" : undefined}>{line}</span>
              </React.Fragment>
            ))}
          </>
        ) : (
          lines[0]
        )
      }
      note={note || (ways.noAuth || ways.signIn || ways.apiKey ? "" : itr(lang, "ocOtherAuth"))}
      live
      wide={keyOpen}
    >
      <div className="set-control">
        {added ? (
          <>
            <span className="oc-added-mark">{itr(lang, "ocAddedMark")}</span>
            <button type="button" className="btn btn-sm" disabled={busy} aria-label={itr(lang, "ocRemoveNamed", { service: name })} onClick={onRemove}>
              {itr(lang, "ocRemove")}
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-sm" disabled={busy} aria-label={itr(lang, "ocAddNamed", { service: name })} onClick={onAdd}>
            {itr(lang, "ocAdd")}
          </button>
        )}
        {waysOpen && ways.signIn && (
          <button type="button" className="btn btn-sm" disabled={busy || waiting || !configured} onClick={onSignIn}>
            {itr(lang, "connectService", { service: name })}
          </button>
        )}
        {waysOpen && ways.apiKey && (
          <button type="button" className="btn btn-sm" disabled={busy || !configured} onClick={onToggleKey}>
            {itr(lang, keyOpen ? "ocKeyHide" : "ocKeyToggle")}
          </button>
        )}
        {waysOpen && keyOpen && (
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
        {waysOpen && keyOpen && (
          <button type="button" className="btn btn-sm" disabled={busy || keyValue.trim().length === 0} onClick={onSendKey}>
            {itr(lang, "ocSendKey")}
          </button>
        )}
      </div>
    </SettingRow>
  );
};
