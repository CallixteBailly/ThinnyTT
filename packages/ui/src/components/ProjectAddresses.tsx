import React, { useState } from "react";
import {
  PROJECT_LINK_LABEL_MAX,
  PROJECT_LINK_URL_MAX,
  readProjectLinks,
  type ProjectFoundAddress,
  type ProjectLink,
  type ProjectRecord,
  sameAddress,
} from "@thinnytt/shared";
import { api, openExternalUrl } from "../api";
import { tr, type UiLang } from "../i18n";
import { ntr } from "../nodStrings";
import { addressHost, foundAddressLabel } from "../projectDestinations";

/** What became of the last change of the addresses: nothing yet, a change waited for, or what the console says of it. */
export type AddressesState = "idle" | "saving" | "saved" | "removed" | { error: string };

/**
 * Why the console refuses an address before sending it, in its words: a name missing or too
 * long, an address a browser would not open, too many of them. Null when it sends it.
 */
export function addressRefusal(lang: UiLang, links: readonly ProjectLink[], label: string, url: string): string | null {
  const reading = readProjectLinks([...links, { label, url }]);
  if (reading.ok) return null;
  switch (reading.reason) {
    case "shape":
    case "label":
      return ntr(lang, "projectsAddressRefusedLabel");
    case "address":
      return ntr(lang, "projectsAddressRefusedAddress");
    case "too_many":
      return ntr(lang, "projectsAddressRefusedMany");
  }
}

/** The words of the console for a refusal of the daemon: one that names a key in the address is said in its words, any other gives its reason. */
export function addressSaveError(lang: UiLang, error: unknown): string {
  const reason = error instanceof Error ? error.message : String(error);
  return /gives away a key/.test(reason) ? ntr(lang, "projectsAddressRefusedSecret") : ntr(lang, "projectsAddressFailed", { reason });
}

export interface ProjectAddressesProps {
  lang: UiLang;
  project: ProjectRecord;
  /** The addresses the folder of the project declares. Absent: they are not read here. */
  found?: readonly ProjectFoundAddress[];
  /** The project as the daemon answered it after a change. Absent: the addresses are read alone, with no way to change them. */
  onProject?: (project: ProjectRecord) => void;
}

/**
 * The addresses a project is reached at besides its folder (its production, a staging), on one
 * line under its title: each one opens in the browser. One is added by its name and its address,
 * or removed. Then, read alone, the ones its folder declares, each with the file that declares it:
 * one of them is not said twice where an address is already kept at the same place. The servers
 * the folder itself runs are told apart by the bar of the servers.
 */
export const ProjectAddresses: React.FC<ProjectAddressesProps> = ({ lang, project, found = [], onProject }) => {
  const links = project.links ?? [];
  // What the folder declares beside what is kept: a kept address stands in for a found one.
  const declared = found.filter((address) => !links.some((link) => sameAddress(link.url, address.url)));
  const editable = Boolean(onProject);
  const [form, setForm] = useState(false);
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");
  const [state, setState] = useState<AddressesState>("idle");

  const closeForm = () => {
    setForm(false);
    setLabel("");
    setUrl("");
  };

  const add = async () => {
    if (!onProject) return;
    const name = label.trim();
    const address = url.trim();
    // Read by the console first: the words of the refusal are its own, and nothing is sent that it would refuse.
    const refused = addressRefusal(lang, links, name, address);
    if (refused) {
      setState({ error: refused });
      return;
    }
    setState("saving");
    try {
      const res = await api.updateProject(project.id, { links: [...links, { id: "", label: name, url: address }] });
      onProject(res.project);
      closeForm();
      setState("saved");
    } catch (err) {
      setState({ error: addressSaveError(lang, err) });
    }
  };

  const remove = async (id: string) => {
    if (!onProject) return;
    setState("saving");
    try {
      const res = await api.updateProject(project.id, { links: links.filter((link) => link.id !== id) });
      onProject(res.project);
      setState("removed");
    } catch (err) {
      setState({ error: addressSaveError(lang, err) });
    }
  };

  const waiting = state === "saving";
  return (
    <div className="pav" data-pav={links.length > 0 || declared.length > 0 ? "some" : "none"}>
      <span className="pav-label">{ntr(lang, "projectsAddresses")}</span>

      {links.map((link) => (
        <span className="pav-link" key={link.id}>
          <button
            type="button"
            className="nod-dest"
            data-pav-open={link.id}
            title={ntr(lang, "projectsOpenAddress", { url: link.url })}
            onClick={() => openExternalUrl(link.url)}
          >
            {link.label}
          </button>
          {editable && (
            <button
              type="button"
              className="mini-btn"
              data-pav-remove={link.id}
              disabled={waiting}
              title={ntr(lang, "projectsAddressRemoveOf", { label: link.label })}
              onClick={() => void remove(link.id)}
            >
              {ntr(lang, "projectsAddressRemove")}
            </button>
          )}
        </span>
      ))}

      {/* What the folder declares: read alone, with the file it comes from */}
      {declared.map((address) => (
        <span className="pav-link" key={`found:${address.url}`}>
          <button
            type="button"
            className="nod-dest"
            data-pav-found={address.url}
            aria-label={`${foundAddressLabel(lang, address.label)} ${addressHost(address.url)}`}
            title={ntr(lang, "projectsOpenAddress", { url: address.url })}
            onClick={() => openExternalUrl(address.url)}
          >
            <span className="nod-dest-kind">{foundAddressLabel(lang, address.label)}</span>
            {addressHost(address.url)}
          </button>
          <span className="pav-source is-code" title={ntr(lang, "projectsFoundSource", { file: address.source })}>
            {address.source}
          </span>
        </span>
      ))}

      {links.length === 0 && declared.length === 0 && !form && <span className="pav-note">{ntr(lang, "projectsAddressesNone")}</span>}
      {/* Told as it comes, so the change is heard as well as seen. */}
      {state === "saved" && (
        <span className="pav-note" role="status">
          {ntr(lang, "projectsAddressSaved")}
        </span>
      )}
      {state === "removed" && (
        <span className="pav-note" role="status">
          {ntr(lang, "projectsAddressRemoved")}
        </span>
      )}
      {typeof state === "object" && (
        <span className="pav-note pav-refusal" role="alert">
          {state.error}
        </span>
      )}

      {editable && !form && (
        <div className="pav-actions">
          <button
            type="button"
            className="mini-btn"
            disabled={waiting}
            onClick={() => {
              setState("idle");
              setForm(true);
            }}
          >
            {ntr(lang, "projectsAddressAdd")}
          </button>
        </div>
      )}

      {form && (
        <form
          className="pav-form"
          data-pav-form=""
          onSubmit={(event) => {
            event.preventDefault();
            void add();
          }}
        >
          <input
            className="field pav-name"
            type="text"
            aria-label={ntr(lang, "projectsAddressLabel")}
            placeholder={ntr(lang, "projectsAddressLabelPlaceholder")}
            value={label}
            maxLength={PROJECT_LINK_LABEL_MAX}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setLabel(event.target.value)}
          />
          <input
            className="field is-code pav-url"
            type="text"
            inputMode="url"
            aria-label={ntr(lang, "projectsAddressUrl")}
            placeholder="https://"
            value={url}
            maxLength={PROJECT_LINK_URL_MAX}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setUrl(event.target.value)}
          />
          <span className="pav-form-actions">
            <button type="submit" className="btn btn-sm btn-go" disabled={waiting || label.trim() === "" || url.trim() === ""}>
              {ntr(lang, "projectsAddressKeep")}
            </button>
            <button
              type="button"
              className="mini-btn"
              disabled={waiting}
              onClick={() => {
                closeForm();
                setState("idle");
              }}
            >
              {tr(lang, "cancel")}
            </button>
          </span>
        </form>
      )}
    </div>
  );
};
