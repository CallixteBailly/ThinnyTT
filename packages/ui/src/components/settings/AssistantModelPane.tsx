import React, { useState } from "react";
import { PROVIDER_MODEL_PRESETS, type AssistantProvider, type ThinnySettings } from "@thinnytt/shared";
import { api } from "../../api";
import { useT, type TKey } from "../../i18n";
import { SelectRow, SettingGroup, SettingRow, TextField, keyMissing, useSettings, useStr } from "./primitives";
import { ProviderLogo, ProviderLogoSlot } from "./ProviderLogo";

/** Value of the model selector that leaves its list: an exact id typed in the field below. */
const CUSTOM_MODEL_SENTINEL = "__custom__";

/** The providers of the assistant. The two that have a mark wear it; the others keep its room. */
const PROVIDER_OPTIONS: ReadonlyArray<{ value: AssistantProvider; labelKey: TKey; logo?: string }> = [
  { value: "auto", labelKey: "langAuto" },
  { value: "anthropic", labelKey: "providerAnthropic", logo: "anthropic" },
  { value: "openai", labelKey: "providerOpenai", logo: "openai" },
  { value: "openai-compatible", labelKey: "providerOpenaiCompatible" },
  { value: "local-cli", labelKey: "localCli" },
  { value: "deterministic", labelKey: "deterministic" },
];

/**
 * The model and the key of the assistant: the first block of the page Fournisseurs, where the
 * keys of the other providers stand (as T3 Code and Paseo keep each key with its provider).
 */
export const AssistantModelPane: React.FC = () => {
  const t = useT();
  const s = useStr();
  const { settings, change, status, setAssistantKeySaved } = useSettings();
  const provider = settings.assistantProvider;
  const model = settings.assistantModel;
  const [assistantKey, setAssistantKey] = useState("");
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyMessage, setKeyMessage] = useState("");

  const presets = status.catalog?.providers?.[provider] ?? PROVIDER_MODEL_PRESETS[provider] ?? [];
  const showsModel = provider !== "deterministic";
  const showsKey = provider !== "deterministic" && provider !== "local-cli";
  const missing = keyMissing(provider, status.catalog, status.assistantKeySaved);
  const env = status.catalog?.configuredEnvKeys;
  const fromEnv = Boolean(
    (provider === "anthropic" && env?.anthropic) ||
      (provider === "openai" && env?.openai) ||
      (provider === "openai-compatible" && env?.openaiCompatible) ||
      (provider === "auto" && (env?.anthropic || env?.openaiCompatible)),
  );
  const envName = provider === "anthropic" ? "ANTHROPIC_API_KEY" : provider === "openai" ? "OPENAI_API_KEY" : "";
  // Said as it is: the state of the key, and what to do when there is none.
  const keyLine = !showsKey
    ? ""
    : missing
      ? envName
        ? s("keyMissingProvider", { provider: provider === "anthropic" ? "Anthropic" : "OpenAI", env: envName })
        : provider === "openai-compatible"
          ? s("keyMissingCompat")
          : s("keyMissingAuto")
      : fromEnv
        ? t("envKeyDetected")
        : s("keyKeptDesc");

  const modelOptions = [
    ...presets.map((preset) => ({ value: preset, label: preset })),
    { value: CUSTOM_MODEL_SENTINEL, label: t("customModel") },
  ];
  const modelValue = presets.includes(model) ? model : CUSTOM_MODEL_SENTINEL;

  const handleProvider = (next: string) => {
    const nextProvider = next as AssistantProvider;
    const nextPresets =
      status.catalog?.providers?.[nextProvider] ?? PROVIDER_MODEL_PRESETS[nextProvider] ?? [];
    const patch: Partial<ThinnySettings> = { assistantProvider: nextProvider };
    if (nextPresets.length > 0 && !nextPresets.includes(model)) patch.assistantModel = nextPresets[0]!;
    void change(patch);
  };

  const handleModelPreset = (next: string) => {
    if (next !== CUSTOM_MODEL_SENTINEL) void change({ assistantModel: next });
    else if (presets.includes(model)) void change({ assistantModel: "" });
  };

  // The key goes to the Keychain of the Mac through the daemon. The interface keeps nothing of it.
  const handleSaveKey = async () => {
    setKeyBusy(true);
    setKeyMessage("");
    try {
      await api.saveAssistantKey(assistantKey.trim());
      setAssistantKey("");
      setAssistantKeySaved(true);
      setKeyMessage(t("assistantKeySaved"));
    } catch (err) {
      const reason = err instanceof Error ? err.message : "";
      setKeyMessage(
        reason === "Key refused"
          ? t("assistantKeyInvalid")
          : reason === "Keychain unavailable" || reason === ""
            ? t("assistantKeyFailed")
            : reason,
      );
    } finally {
      setKeyBusy(false);
    }
  };

  const handleClearKey = async () => {
    setKeyBusy(true);
    setKeyMessage("");
    try {
      await api.clearAssistantKey();
      setAssistantKeySaved(false);
      setKeyMessage(t("assistantKeyCleared"));
    } catch (err) {
      setKeyMessage(err instanceof Error && err.message ? err.message : t("assistantKeyFailed"));
    } finally {
      setKeyBusy(false);
    }
  };

  return (
    <div className="settings-column">
      <SettingGroup title={s("groupModel")} hint={s("groupModelHint")}>
        <SelectRow
          id="set-provider"
          label={t("provider")}
          description={s("providerDesc")}
          value={provider}
          options={PROVIDER_OPTIONS.map((option) => ({
            value: option.value,
            label: t(option.labelKey),
            leading: option.logo ? (
              <ProviderLogo providerId={option.logo} name={t(option.labelKey)} />
            ) : (
              <ProviderLogoSlot />
            ),
          }))}
          onChange={handleProvider}
        />
        {showsModel && (
          <SelectRow
            id="set-model-preset"
            label={t("modelPreset")}
            description={s("modelPresetDesc")}
            value={modelValue}
            options={modelOptions}
            onChange={handleModelPreset}
          />
        )}
        {/* The exact id has its row only outside the list: a known model needs no second line */}
        {showsModel && modelValue === CUSTOM_MODEL_SENTINEL && (
          <TextField
            id="set-model"
            label={t("customModelPlaceholder")}
            description={s("modelExactDesc")}
            value={model}
            placeholder={presets[0] ?? "claude-sonnet-4-6"}
            mono
            onCommit={(next) => change({ assistantModel: next.trim() || settings.assistantModel })}
          />
        )}
        {provider === "openai-compatible" && (
          <TextField
            id="set-base-url"
            label={t("assistantBaseUrl")}
            description={t("assistantBaseUrlHint")}
            type="url"
            value={settings.assistantBaseUrl ?? ""}
            placeholder={t("assistantBaseUrlPlaceholder")}
            onCommit={(next) => change({ assistantBaseUrl: next.trim() })}
          />
        )}
        {showsKey && (
          <SettingRow
            label={t("assistantKeyLabel")}
            htmlFor="set-assistant-key"
            description={keyLine}
            note={keyMessage}
            live
            wide
          >
            <div className="set-control">
              <input
                id="set-assistant-key"
                className="field"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={assistantKey}
                placeholder={status.assistantKeySaved ? s("keyKeptPlaceholder") : t("assistantKeyPlaceholder")}
                onChange={(event) => setAssistantKey(event.target.value)}
                // Enter saves the key alone.
                onKeyDown={(event) => {
                  if (event.key === "Enter" && assistantKey.trim()) {
                    event.preventDefault();
                    void handleSaveKey();
                  }
                }}
              />
              <button
                type="button"
                className="btn btn-sm"
                disabled={keyBusy || assistantKey.trim().length === 0}
                onClick={() => void handleSaveKey()}
              >
                {t("save")}
              </button>
              {status.assistantKeySaved && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={keyBusy}
                  onClick={() => void handleClearKey()}
                >
                  {t("assistantKeyClear")}
                </button>
              )}
            </div>
          </SettingRow>
        )}
      </SettingGroup>
    </div>
  );
};
