import React, { useEffect, useRef, useState } from "react";
import type { ByokCustomProvider, ByokKeyTestResult, ByokProviderStatus, ThinnySettings } from "@thinnytt/shared";
import { api } from "../../api";
import { useT } from "../../i18n";
import { CustomProviderSheet, byokCustomFailure } from "./CustomProviderSheet";
import { ProviderLogo, ProviderLogoSlot } from "./ProviderLogo";
import {
  SelectRow,
  SettingBlock,
  SettingGroup,
  SettingNote,
  SettingRow,
  SwitchRow,
  TextField,
  useSettings,
  useStr,
} from "./primitives";

/** Value of a model selector that leaves its list: an exact id typed in the field below. */
const CUSTOM_MODEL_SENTINEL = "__custom__";
const AUTO_PROVIDER = "auto";
/** How long the delete of a provider waits for its second click. */
const CONFIRM_MS = 4000;

/**
 * The keys of the providers, on the page Fournisseurs: one key per provider of the page, each
 * under its logo; the providers the owner adds by hand, each with its address, its models and its
 * own key; and the two lanes of the routing, which name any of them.
 */
export const ByokPane: React.FC = () => {
  const t = useT();
  const s = useStr();
  const { settings, change, status, setByok } = useSettings();
  // What the daemon says of the keys: the console brought it, and this block says it again when one
  // is saved, cleared, or judged, so the page in the column follows at once.
  const payload = status.byok;
  // The key typed for each provider, before it is saved. The page keeps nothing else of a key.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [tests, setTests] = useState<Record<string, ByokKeyTestResult | undefined>>({});
  // The sheet of a provider added by hand: closed, open to add one, or open on the one corrected.
  const [sheet, setSheet] = useState<"add" | ByokProviderStatus | null>(null);
  // The provider whose delete waits for a second click.
  const [armedId, setArmedId] = useState<string | null>(null);
  const [customBusy, setCustomBusy] = useState(false);
  const [customNote, setCustomNote] = useState("");
  const confirmTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (status.byok) return;
    let active = true;
    void api.getByokProviders().then(
      (res) => {
        if (active) setByok(res);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [status.byok, setByok]);

  useEffect(
    () => () => {
      if (confirmTimer.current !== null) clearTimeout(confirmTimer.current);
    },
    [],
  );

  /** Reads the keys again, and says it to the column, which wears a dot on the page while no key is there. */
  const readAgain = async () => {
    setByok(await api.getByokProviders());
  };

  const say = (providerId: string, note: string) => {
    setNotes((prev) => ({ ...prev, [providerId]: note }));
  };

  const handleSave = async (provider: ByokProviderStatus) => {
    const value = (drafts[provider.id] ?? "").trim();
    if (!value) return;
    setBusy((prev) => ({ ...prev, [provider.id]: true }));
    say(provider.id, "");
    try {
      await api.saveByokKey(provider.id, value);
      setDrafts((prev) => ({ ...prev, [provider.id]: "" }));
      setTests((prev) => ({ ...prev, [provider.id]: undefined }));
      await readAgain();
      say(provider.id, s("byokKeySavedNote"));
    } catch (err) {
      const reason = err instanceof Error ? err.message : "";
      say(provider.id, reason === "Key refused" ? s("byokKeyRefused") : reason || s("byokKeyFailed"));
    } finally {
      setBusy((prev) => ({ ...prev, [provider.id]: false }));
    }
  };

  const handleClear = async (provider: ByokProviderStatus) => {
    setBusy((prev) => ({ ...prev, [provider.id]: true }));
    say(provider.id, "");
    try {
      await api.clearByokKey(provider.id);
      await readAgain();
      setTests((prev) => ({ ...prev, [provider.id]: undefined }));
      say(provider.id, s("byokKeyClearedNote"));
    } catch {
      say(provider.id, s("byokKeyFailed"));
    } finally {
      setBusy((prev) => ({ ...prev, [provider.id]: false }));
    }
  };

  /** The model a test is read on: the one the fast lane chose for this provider, or its default. */
  const testModel = (provider: ByokProviderStatus): string => {
    if (settings.byokFlash.providerId === provider.id && settings.byokFlash.model.trim()) {
      return settings.byokFlash.model.trim();
    }
    return provider.defaultModels.flash;
  };

  const handleTest = async (provider: ByokProviderStatus) => {
    const model = testModel(provider);
    const typed = (drafts[provider.id] ?? "").trim();
    if (!model) {
      say(provider.id, s("byokTestNoModel"));
      return;
    }
    setBusy((prev) => ({ ...prev, [provider.id]: true }));
    say(provider.id, s("byokKeyTesting"));
    try {
      const result = await api.testByokKey(provider.id, typed || undefined, model);
      setTests((prev) => ({ ...prev, [provider.id]: result }));
      await readAgain();
      say(provider.id, result.ok ? s("byokTestOk", { ms: result.latencyMs }) : s("byokTestKo", { error: result.error ?? "" }));
    } catch (err) {
      say(provider.id, err instanceof Error && err.message ? err.message : s("byokKeyFailed"));
    } finally {
      setBusy((prev) => ({ ...prev, [provider.id]: false }));
    }
  };

  const statusLine = (provider: ByokProviderStatus): string => {
    const test = tests[provider.id];
    if (test) return test.ok ? s("byokTestOk", { ms: test.latencyMs }) : s("byokTestKo", { error: test.error ?? "" });
    if (provider.envKey) return s("byokStatusEnv", { env: provider.keyEnvVars[0] ?? "" });
    if (provider.keySaved) return s("byokStatusSaved");
    return s("byokStatusMissing");
  };

  const providers = payload?.providers ?? [];
  const pageProviders = providers.filter((provider) => !provider.custom);
  const customProviders = providers.filter((provider) => provider.custom);
  /** The name of a provider as the page says it: one added without a name has the name of the page. */
  const shownName = (provider: ByokProviderStatus): string =>
    provider.custom && !provider.name ? s("byokCustomUntitled") : provider.label;

  /** The providers a lane may name: those of the page, then those the owner added, each under its logo. */
  const providerOptions = [
    { value: AUTO_PROVIDER, label: s("byokSlotAuto"), leading: <ProviderLogoSlot /> },
    ...providers.map((provider) => ({
      value: provider.id,
      label: shownName(provider),
      leading: <ProviderLogo providerId={provider.id} name={shownName(provider)} />,
    })),
  ];

  const disarm = () => {
    if (confirmTimer.current !== null) clearTimeout(confirmTimer.current);
    setArmedId(null);
  };

  const openSheet = (next: "add" | ByokProviderStatus) => {
    disarm();
    setCustomNote("");
    setSheet(next);
  };

  /** The daemon kept a provider added by hand: the sheet closes and the keys are read again. */
  const handleCustomSaved = (provider: ByokCustomProvider) => {
    setSheet(null);
    setCustomNote(s("byokCustomSavedNote", { name: provider.name }));
    void readAgain().catch(() => undefined);
  };

  // A first click arms the delete, a second one runs it. The provider goes with its key.
  const handleCustomDelete = async (provider: ByokProviderStatus) => {
    if (armedId !== provider.id) {
      disarm();
      setArmedId(provider.id);
      confirmTimer.current = setTimeout(() => setArmedId(null), CONFIRM_MS);
      return;
    }
    disarm();
    setCustomBusy(true);
    setCustomNote("");
    try {
      await api.deleteByokCustomProvider(provider.id);
      await readAgain();
      setCustomNote(s("byokCustomDeletedNote", { name: shownName(provider) }));
    } catch (err) {
      setCustomNote(byokCustomFailure(err instanceof Error ? err.message : "", s));
    } finally {
      setCustomBusy(false);
    }
  };

  const slot = (which: "flash" | "deep") => (which === "flash" ? settings.byokFlash : settings.byokDeep);
  const patchSlot = (which: "flash" | "deep", patch: Partial<ThinnySettings["byokFlash"]>): Partial<ThinnySettings> =>
    which === "flash" ? { byokFlash: { ...settings.byokFlash, ...patch } } : { byokDeep: { ...settings.byokDeep, ...patch } };

  const renderSlot = (which: "flash" | "deep") => {
    const binding = slot(which);
    const provider = payload?.providers.find((one) => one.id === binding.providerId);
    const defaults = provider?.defaultModels;
    const defaultModel = which === "flash" ? defaults?.flash : defaults?.deep;
    const presets = provider?.models ?? [];
    const modelIsPreset = Boolean(binding.model && presets.includes(binding.model));
    const modelValue = binding.model && (modelIsPreset || presets.length === 0) ? binding.model : CUSTOM_MODEL_SENTINEL;
    return (
      <>
        <SelectRow
          id={`set-byok-${which}-provider`}
          label={which === "flash" ? s("byokFlashLabel") : s("byokDeepLabel")}
          description={which === "flash" ? s("byokFlashDesc") : s("byokDeepDesc")}
          value={binding.providerId || AUTO_PROVIDER}
          options={providerOptions}
          onChange={(next) => void change(patchSlot(which, { providerId: next }))}
        />
        {binding.providerId !== AUTO_PROVIDER && presets.length > 0 && (
          <SelectRow
            id={`set-byok-${which}-model`}
            label={s("byokSlotModelLabel")}
            description={s("byokSlotModelDesc", { model: defaultModel ?? "" })}
            value={modelValue}
            options={[
              ...presets.map((preset) => ({ value: preset, label: preset })),
              { value: CUSTOM_MODEL_SENTINEL, label: t("customModel") },
            ]}
            onChange={(next) => {
              if (next === CUSTOM_MODEL_SENTINEL) void change(patchSlot(which, { model: "" }));
              else void change(patchSlot(which, { model: next }));
            }}
          />
        )}
        {binding.providerId !== AUTO_PROVIDER && (modelValue === CUSTOM_MODEL_SENTINEL || presets.length === 0) && (
          <TextField
            id={`set-byok-${which}-model-exact`}
            label={s("byokSlotModelLabel")}
            description={s("byokSlotModelDesc", { model: defaultModel ?? "" })}
            value={binding.model}
            placeholder={defaultModel || "model-id"}
            mono
            onCommit={(next) => void change(patchSlot(which, { model: next.trim() }))}
          />
        )}
      </>
    );
  };

  return (
    <div className="settings-column">
      <SettingGroup title={s("byokGroupRouting")} hint={s("byokIntro")}>
        <SwitchRow
          id="set-byok-enabled"
          label={s("byokEnabledLabel")}
          description={s("byokEnabledDesc")}
          checked={settings.byokEnabled === true}
          onChange={(enabled) => void change({ byokEnabled: enabled })}
        />
        {settings.byokEnabled === true && (
          <>
            {renderSlot("flash")}
            {renderSlot("deep")}
          </>
        )}
      </SettingGroup>

      <SettingGroup title={s("byokGroupKeys")}>
        {pageProviders.map((provider) => (
          <SettingRow
            key={provider.id}
            labelClassName="oc-service-head"
            label={
              <>
                <ProviderLogo providerId={provider.id} name={provider.label} />
                {provider.label}
              </>
            }
            htmlFor={`set-byok-key-${provider.id}`}
            description={statusLine(provider)}
            note={notes[provider.id] ?? ""}
            live
            wide
          >
            <div className="set-control">
              <input
                id={`set-byok-key-${provider.id}`}
                className="field"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={drafts[provider.id] ?? ""}
                placeholder={provider.keySaved ? s("byokKeyKeptPlaceholder") : s("byokKeyPlaceholder", { provider: provider.label })}
                onChange={(event) => setDrafts((prev) => ({ ...prev, [provider.id]: event.target.value }))}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && (drafts[provider.id] ?? "").trim()) {
                    event.preventDefault();
                    void handleSave(provider);
                  }
                }}
              />
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy[provider.id] === true || !(drafts[provider.id] ?? "").trim()}
                onClick={() => void handleSave(provider)}
              >
                {s("byokKeySave")}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy[provider.id] === true}
                onClick={() => void handleTest(provider)}
              >
                {s("byokKeyTest")}
              </button>
              {provider.keySaved && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy[provider.id] === true}
                  onClick={() => void handleClear(provider)}
                >
                  {s("byokKeyClear")}
                </button>
              )}
            </div>
          </SettingRow>
        ))}
      </SettingGroup>

      <SettingGroup title={s("byokGroupCustom")} hint={s("byokCustomIntro")}>
        {customProviders.length === 0 && <SettingRow label={s("byokCustomEmpty")} />}
        {customProviders.map((provider) => {
          const name = shownName(provider);
          const count =
            provider.models.length === 0
              ? s("byokCustomModelsNone")
              : provider.models.length === 1
                ? s("byokCustomModelsOne")
                : s("byokCustomModelsMany", { count: provider.models.length });
          const keyLine = provider.envKey
            ? s("byokStatusEnv", { env: provider.keyEnvVars[0] ?? "" })
            : provider.keySaved
              ? s("byokStatusSaved")
              : s("byokStatusMissing");
          const armed = armedId === provider.id;
          return (
            <SettingRow
              key={provider.id}
              labelClassName="oc-service-head"
              label={
                <>
                  <ProviderLogo providerId={provider.id} name={name} />
                  {name}
                </>
              }
              description={
                <>
                  <span className="is-code">{provider.baseUrl}</span>
                  {` · ${count} · ${keyLine}`}
                </>
              }
            >
              <div className="set-control">
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={customBusy}
                  onClick={() => openSheet(provider)}
                >
                  {t("actionEdit")}
                </button>
                <button
                  type="button"
                  className={`btn btn-sm is-destructive${armed ? " btn-danger" : ""}`}
                  disabled={customBusy}
                  onClick={() => void handleCustomDelete(provider)}
                >
                  {armed ? s("ttsDeleteConfirm") : t("delete")}
                </button>
              </div>
            </SettingRow>
          );
        })}
        <SettingBlock>
          <div className="cua-actions">
            <button type="button" className="btn btn-sm" disabled={customBusy} onClick={() => openSheet("add")}>
              {s("byokCustomAdd")}
            </button>
          </div>
          <SettingNote live>{customNote}</SettingNote>
        </SettingBlock>
      </SettingGroup>

      {sheet !== null && (
        <CustomProviderSheet
          provider={sheet === "add" ? null : sheet}
          onClose={() => setSheet(null)}
          onSaved={handleCustomSaved}
        />
      )}
    </div>
  );
};
