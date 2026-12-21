import React, { useEffect, useId, useRef, useState } from "react";
import {
  BYOK_CUSTOM_NAME_MAX,
  normalizeByokCustomBaseUrl,
  type ByokCustomProvider,
  type ByokProviderStatus,
} from "@thinnytt/shared";
import { api } from "../../api";
import { useT } from "../../i18n";
import type { SettingsStringKey } from "../../settingsStrings";
import { IconClose } from "../Icons";
import { useStr } from "./primitives";

export interface CustomProviderSheetProps {
  /** The provider corrected, or null to add one. */
  provider: ByokProviderStatus | null;
  onClose: () => void;
  /** The daemon kept the provider, added or corrected: the page closes the sheet and reads the keys again. */
  onSaved: (provider: ByokCustomProvider) => void;
}

type Str = (key: SettingsStringKey, vars?: Record<string, string | number>) => string;

/** The refusal of the daemon in the words of the page; its message when it gave none of these. */
export function byokCustomFailure(reason: string, s: Str): string {
  switch (reason) {
    case "Too many providers":
      return s("byokCustomMax");
    case "Unknown provider":
      return s("byokCustomGone");
    case "Key refused":
      return s("byokKeyRefused");
    case "Keychain unavailable":
      return s("byokKeyFailed");
    case "Name required":
      return s("byokCustomNameNeeded");
    case "Endpoint refused":
      return s("byokCustomAddressRefused");
    default:
      return reason || s("byokCustomFailed");
  }
}

/** The ids of the models of a text, one per line or parted by a comma, each once. */
export function modelsOfText(text: string): string[] {
  const kept: string[] = [];
  for (const piece of text.split(/[\n,]+/)) {
    const model = piece.trim();
    if (model && !kept.includes(model)) kept.push(model);
  }
  return kept;
}

/**
 * What the daemon is asked when the models are read: the provider written already, when the address
 * is still its own (its saved key may serve then); else the address as it is being written, with
 * the key typed alone. A key never goes to an address the owner is still writing.
 */
export function modelsReadInput(
  provider: { id: string; baseUrl?: string } | null,
  endpoint: string,
  typedKey: string,
): { providerId?: string; baseUrl?: string; value?: string } {
  const sameAddress = provider !== null && provider.baseUrl !== undefined && endpoint === provider.baseUrl;
  const value = typedKey.trim();
  return {
    ...(sameAddress ? { providerId: provider.id } : { baseUrl: endpoint }),
    ...(value ? { value } : {}),
  };
}

/**
 * The sheet that adds a provider by hand or corrects one: its name, the address of its API, its
 * key, and its models, written one per line or read from the address. The key goes to the daemon
 * with the provider and is kept nowhere else; a blank key keeps the saved one. The models are read
 * by the daemon at the address, with the key typed, or with the key saved for that address alone,
 * and nothing is written before Enregistrer.
 */
export const CustomProviderSheet: React.FC<CustomProviderSheetProps> = ({ provider, onClose, onSaved }) => {
  const t = useT();
  const s = useStr();
  const titleId = useId();
  const [name, setName] = useState(provider?.name ?? "");
  const [address, setAddress] = useState(provider?.baseUrl ?? "");
  const [key, setKey] = useState("");
  const [models, setModels] = useState((provider?.models ?? []).join("\n"));
  const [saving, setSaving] = useState(false);
  const [reading, setReading] = useState(false);
  const [readNote, setReadNote] = useState("");
  const [error, setError] = useState("");
  const nameRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  // The address as the daemon keeps it, empty when it refuses it.
  const endpoint = normalizeByokCustomBaseUrl(address);
  const addressRefused = address.trim() !== "" && endpoint === "";
  const busy = saving || reading;
  const canSave = name.trim() !== "" && endpoint !== "" && !saving;

  const readModels = async () => {
    if (!endpoint) {
      setReadNote(s("byokCustomModelsNeedAddress"));
      return;
    }
    setReading(true);
    setReadNote("");
    try {
      // The address of the saved provider alone may use its saved key: a key never goes to an address
      // the owner is still writing.
      const res = await api.readByokCustomModels(modelsReadInput(provider, endpoint, key));
      if (!res.ok) {
        setReadNote(s("byokCustomModelsReadFailed", { error: res.error ?? "" }));
        return;
      }
      const list = res.models ?? [];
      setModels(list.join("\n"));
      setReadNote(
        list.length === 0
          ? s("byokCustomModelsReadNone")
          : list.length === 1
            ? s("byokCustomModelsReadOne")
            : s("byokCustomModelsReadMany", { count: list.length }),
      );
    } catch (err) {
      setReadNote(byokCustomFailure(err instanceof Error ? err.message : "", s));
    } finally {
      setReading(false);
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSave) return;
    setSaving(true);
    setError("");
    const written = {
      name: name.trim(),
      baseUrl: endpoint,
      models: modelsOfText(models),
      ...(key.trim() ? { apiKey: key.trim() } : {}),
    };
    try {
      const res = provider
        ? await api.updateByokCustomProvider(provider.id, written)
        : await api.addByokCustomProvider(written);
      // The provider is kept: the sheet closes at once, and the keys are read again by the page.
      setKey("");
      onSaved(res.provider);
    } catch (err) {
      setError(byokCustomFailure(err instanceof Error ? err.message : "", s));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="modal-ground"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="modal">
        <div className="panel-head">
          <h2 id={titleId}>{provider !== null ? s("byokCustomSheetEdit") : s("byokCustomSheetAdd")}</h2>
          <button type="button" className="btn btn-sm" onClick={onClose} aria-label={t("closeDialog")}>
            <IconClose size={14} />
          </button>
        </div>

        <form className="modal-form" onSubmit={(event) => void handleSubmit(event)}>
          <div className="form-row">
            <label htmlFor="byok-custom-name">{s("byokCustomNameLabel")}</label>
            <input
              ref={nameRef}
              id="byok-custom-name"
              className="field"
              type="text"
              maxLength={BYOK_CUSTOM_NAME_MAX}
              value={name}
              placeholder={s("byokCustomNamePlaceholder")}
              onChange={(event) => setName(event.target.value)}
            />
          </div>

          <div className="form-row">
            <label htmlFor="byok-custom-address">{s("byokCustomLabel")}</label>
            <input
              id="byok-custom-address"
              className="field is-code"
              type="url"
              spellCheck={false}
              value={address}
              placeholder="https://api.example.com/v1"
              aria-invalid={addressRefused || undefined}
              aria-describedby="byok-custom-address-help"
              onChange={(event) => setAddress(event.target.value)}
            />
            <p id="byok-custom-address-help" className="field-hint">
              {addressRefused ? s("byokCustomAddressRefused") : s("byokCustomAddressDesc")}
            </p>
          </div>

          <div className="form-row">
            <label htmlFor="byok-custom-key">{s("byokCustomKeyLabel")}</label>
            <input
              id="byok-custom-key"
              className="field"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={key}
              placeholder={provider?.keySaved ? s("byokKeyKeptPlaceholder") : s("byokCustomKeyPlaceholder")}
              onChange={(event) => setKey(event.target.value)}
            />
          </div>

          <div className="form-row">
            <div className="form-row-head">
              <label htmlFor="byok-custom-models">{s("byokCustomModelsLabel")}</label>
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy || !endpoint}
                onClick={() => void readModels()}
              >
                {reading ? s("byokCustomModelsReading") : s("byokCustomModelsRead")}
              </button>
            </div>
            <textarea
              id="byok-custom-models"
              className="field is-code"
              rows={5}
              spellCheck={false}
              value={models}
              placeholder={s("byokCustomModelsPlaceholder")}
              onChange={(event) => setModels(event.target.value)}
            />
            <p className="field-hint" role="status">
              {readNote}
            </p>
          </div>

          {error && (
            <div className="notice notice-err" role="alert">
              {error}
            </div>
          )}

          <div className="modal-actions">
            <button type="button" className="btn" onClick={onClose}>
              {t("cancel")}
            </button>
            <button type="submit" className="btn btn-go" disabled={!canSave}>
              {s("byokKeySave")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
