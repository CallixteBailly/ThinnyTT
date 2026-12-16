import React, { useEffect, useState } from "react";
import {
  ASSISTANT_NAME_MAX_LENGTH,
  DEFAULT_ASSISTANT_NAME,
  PROVIDER_MODEL_PRESETS,
  type AssistantMemoryPayload,
  type JarvisProvider,
  type ThinnySettings,
} from "@thinnytt/shared";
import { api } from "../../api";
import { useT, type TKey } from "../../i18n";
import { AssistantMemorySection } from "../AssistantMemorySection";
import {
  SelectRow,
  SettingGroup,
  SettingRow,
  SwitchRow,
  TextField,
  keyMissing,
  useDraft,
  useSettings,
  useStr,
} from "./primitives";

/** Value of the model selector that leaves its list: an exact id typed in the field below. */
const CUSTOM_MODEL_SENTINEL = "__custom__";
const RETRIES_MAX = 5;

const PROVIDER_OPTIONS: ReadonlyArray<{ value: JarvisProvider; labelKey: TKey }> = [
  { value: "auto", labelKey: "langAuto" },
  { value: "anthropic", labelKey: "providerAnthropic" },
  { value: "openai", labelKey: "providerOpenai" },
  { value: "openai-compatible", labelKey: "providerOpenaiCompatible" },
  { value: "local-cli", labelKey: "localCli" },
  { value: "deterministic", labelKey: "deterministic" },
];

/** The tab Assistant: its name, the model that answers, how it behaves, and what it remembers. */
export const AssistantPane: React.FC = () => {
  const t = useT();
  const s = useStr();
  const { settings, change, status, setAssistantKeySaved } = useSettings();
  const provider = settings.jarvisProvider;
  const model = settings.jarvisModel;
  // What the daemon keeps; null until it answered.
  const [memory, setMemory] = useState<AssistantMemoryPayload | null>(null);
  const [assistantKey, setAssistantKey] = useState("");
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyMessage, setKeyMessage] = useState("");

  useEffect(() => {
    let active = true;
    void api.getAssistantMemory().then(
      (res) => {
        if (active) setMemory(res);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, []);

  const readMemory = async () => {
    setMemory(await api.getAssistantMemory());
  };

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
    const nextProvider = next as JarvisProvider;
    const nextPresets =
      status.catalog?.providers?.[nextProvider] ?? PROVIDER_MODEL_PRESETS[nextProvider] ?? [];
    const patch: Partial<ThinnySettings> = { jarvisProvider: nextProvider };
    if (nextPresets.length > 0 && !nextPresets.includes(model)) patch.jarvisModel = nextPresets[0]!;
    void change(patch);
  };

  const handleModelPreset = (next: string) => {
    if (next !== CUSTOM_MODEL_SENTINEL) void change({ jarvisModel: next });
    else if (presets.includes(model)) void change({ jarvisModel: "" });
  };

  const retries = useDraft(String(settings.jarvisMaxRetries ?? 0), (next) =>
    change({ jarvisMaxRetries: Math.max(0, Math.min(RETRIES_MAX, Number(next) || 0)) }),
  );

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
      <SettingGroup title={s("groupIdentity")}>
        <TextField
          id="set-assistant-name"
          label={t("assistantName")}
          description={t("assistantNameHint")}
          value={settings.assistantName ?? DEFAULT_ASSISTANT_NAME}
          maxLength={ASSISTANT_NAME_MAX_LENGTH}
          onCommit={(next) => change({ assistantName: next.trim() || DEFAULT_ASSISTANT_NAME })}
        />
      </SettingGroup>

      <SettingGroup title={s("groupModel")}>
        <SelectRow
          id="set-provider"
          label={t("provider")}
          description={s("providerDesc")}
          value={provider}
          options={PROVIDER_OPTIONS.map((option) => ({ value: option.value, label: t(option.labelKey) }))}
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
            onCommit={(next) => change({ jarvisModel: next.trim() || settings.jarvisModel })}
          />
        )}
        {provider === "openai-compatible" && (
          <TextField
            id="set-base-url"
            label={t("jarvisBaseUrl")}
            description={t("jarvisBaseUrlHint")}
            type="url"
            value={settings.jarvisBaseUrl ?? ""}
            placeholder={t("jarvisBaseUrlPlaceholder")}
            onCommit={(next) => change({ jarvisBaseUrl: next.trim() })}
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

      <SettingGroup title={s("groupBehaviour")}>
        <SwitchRow
          id="set-jarvis-autonomous"
          label={t("autonomousMode")}
          description={s("autonomousDesc")}
          checked={settings.jarvisAutonomousEnabled}
          onChange={(enabled) => void change({ jarvisAutonomousEnabled: enabled })}
        />
        <SettingRow label={t("maxRetries")} htmlFor="set-retries" description={s("retriesDesc")}>
          <input
            id="set-retries"
            className="field set-number"
            type="number"
            min={0}
            max={RETRIES_MAX}
            value={retries.value}
            onChange={retries.onChange}
            onBlur={retries.onBlur}
            onKeyDown={retries.onKeyDown}
          />
        </SettingRow>
      </SettingGroup>

      <AssistantMemorySection
        memory={memory}
        enabled={settings.assistantMemory ?? true}
        onToggle={(enabled) => void change({ assistantMemory: enabled })}
        onAdd={async (text) => {
          await api.addAssistantFact(text);
          await readMemory();
        }}
        onForget={async (id) => {
          await api.deleteAssistantFact(id);
          await readMemory();
        }}
        onForgetAll={async () => {
          await api.clearAssistantFacts();
          await readMemory();
        }}
        onForgetConversation={async () => {
          await api.forgetJarvisConversation();
          await readMemory();
        }}
      />
    </div>
  );
};
