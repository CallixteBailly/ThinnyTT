import React, { useEffect, useMemo, useState } from "react";
import {
  AGENT_MODEL_PRESETS,
  ASSISTANT_NAME_MAX_LENGTH,
  DEFAULT_ASSISTANT_NAME,
  PROVIDER_MODEL_PRESETS,
  type AgentAvailability,
  type AgentModelMap,
  type AgentType,
  type AssistantMemoryPayload,
  type ComputerUseStatus,
  type JarvisProvider,
  type LanguageCode,
  type ModelsCatalogPayload,
  type ProjectRecord,
  type BaseSkill,
  type SkillSourceInfo,
  type SkillSummary,
  type ThinnySettings,
  type VoiceMode,
} from "@thinnytt/shared";
import { api, openExternalUrl, type OutlookStatusPayload, type TelegramStatusPayload } from "../api";
import { AGENT_LABELS, useT, type TKey } from "../i18n";
import { capSkills, sourceSummaryKey } from "../skillTools";
import { AssistantMemorySection } from "./AssistantMemorySection";
import { ConnectorsSection } from "./ConnectorsSection";
import { ConsoleSelect, type ConsoleSelectOption } from "./ConsoleSelect";
import { IconClose } from "./Icons";
import { IntegrationsSection } from "./IntegrationsSection";

export interface SettingsPanelProps {
  settings: ThinnySettings;
  agents: AgentAvailability[];
  /** Projects whose own skills can be listed. */
  projects?: ProjectRecord[];
  /** The skill base bundled with ThinnyTT, empty when it is not installed. */
  skillBase?: readonly BaseSkill[];
  /** The sources of that base, with what their skills need and whether this machine has it. */
  skillSources?: readonly SkillSourceInfo[];
  /** Searches the base through the daemon, so a French word finds an English skill. */
  onSearchSkills?: (query: string) => Promise<BaseSkill[]>;
  onClose: () => void;
  onSave: (patch: Partial<ThinnySettings>) => Promise<void>;
  /** Saves at once what the outside services change, without closing the panel. */
  onUpdateSettings?: (patch: Partial<ThinnySettings>) => Promise<unknown>;
}

const LANGUAGE_OPTIONS: ReadonlyArray<{ code: LanguageCode; labelKey: TKey }> = [
  { code: "fr", labelKey: "langFr" },
  { code: "en", labelKey: "langEn" },
  { code: "auto", labelKey: "langAuto" },
];

const VOICE_MODE_OPTIONS: ReadonlyArray<{ mode: VoiceMode; labelKey: TKey }> = [
  { mode: "local", labelKey: "localVoice" },
  { mode: "cloud", labelKey: "cloudVoice" },
];

const AGENT_TYPES: readonly AgentType[] = ["claude", "zcode", "hermes", "acp"];
const CUSTOM_MODEL_SENTINEL = "__custom__";
/** Value of the skills selector that leaves the project out: the user's skills only. */
const SKILLS_USER_ONLY = "__user__";
const SEARCH_DEBOUNCE_MS = 200;

export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  settings,
  agents,
  projects = [],
  skillBase = [],
  skillSources = [],
  onSearchSkills,
  onClose,
  onSave,
  onUpdateSettings,
}) => {
  const [language, setLanguage] = useState<LanguageCode>(settings.language);
  const [voiceMode, setVoiceMode] = useState<VoiceMode>(settings.voiceMode);
  const [ttsEnabled, setTtsEnabled] = useState<boolean>(settings.ttsEnabled);
  const [autoSpeakReplies, setAutoSpeakReplies] = useState<boolean>(settings.autoSpeakReplies);
  const [defaultAgent, setDefaultAgent] = useState<AgentType>(settings.defaultAgent);
  const [jarvisAutonomousEnabled, setJarvisAutonomousEnabled] = useState<boolean>(
    settings.jarvisAutonomousEnabled
  );
  const [jarvisMaxRetries, setJarvisMaxRetries] = useState<number>(settings.jarvisMaxRetries);
  const [jarvisProvider, setJarvisProvider] = useState<JarvisProvider>(settings.jarvisProvider);
  const [jarvisBaseUrl, setJarvisBaseUrl] = useState<string>(settings.jarvisBaseUrl ?? "");
  const [jarvisModel, setJarvisModel] = useState<string>(settings.jarvisModel);
  const [agentModels, setAgentModels] = useState<AgentModelMap>({
    claude: settings.agentModels?.claude ?? "",
    zcode: settings.agentModels?.zcode ?? "",
    hermes: settings.agentModels?.hermes ?? "",
    acp: settings.agentModels?.acp ?? "",
  });
  const [acpCommand, setAcpCommand] = useState<string>(settings.acpCommand ?? "");
  const [computerUseEnabled, setComputerUseEnabled] = useState<boolean>(
    settings.computerUseEnabled ?? true
  );
  const [computerUseRequireApproval, setComputerUseRequireApproval] = useState<boolean>(
    settings.computerUseRequireApproval ?? false
  );
  const [voiceHotkey, setVoiceHotkey] = useState<string>(settings.voiceHotkey);
  const [alwaysOnMicrophone, setAlwaysOnMicrophone] = useState<boolean>(
    settings.alwaysOnMicrophone
  );
  const [wakeWordEnabled, setWakeWordEnabled] = useState<boolean>(settings.wakeWordEnabled ?? true);
  const [assistantName, setAssistantName] = useState<string>(settings.assistantName ?? DEFAULT_ASSISTANT_NAME);
  const [skillAutoSelect, setSkillAutoSelect] = useState<boolean>(settings.skillAutoSelect ?? true);
  const [skillModelChoice, setSkillModelChoice] = useState<boolean>(settings.skillModelChoice ?? true);
  const [assistantMemory, setAssistantMemory] = useState<boolean>(settings.assistantMemory ?? true);
  const [telegramRecaps, setTelegramRecaps] = useState<boolean>(settings.telegramRecaps ?? false);
  // What the daemon keeps; null until it answered.
  const [memory, setMemory] = useState<AssistantMemoryPayload | null>(null);
  const [telegram, setTelegram] = useState<TelegramStatusPayload | null>(null);
  const [outlook, setOutlook] = useState<OutlookStatusPayload | null>(null);
  const [skillBaseQuery, setSkillBaseQuery] = useState("");

  const [catalog, setCatalog] = useState<ModelsCatalogPayload | null>(null);
  const [cuaStatus, setCuaStatus] = useState<ComputerUseStatus | null>(null);
  const [cuaMessage, setCuaMessage] = useState<string>("");
  const [cuaBusy, setCuaBusy] = useState<boolean>(false);
  const [assistantKey, setAssistantKey] = useState("");
  const [keySaved, setKeySaved] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyMessage, setKeyMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // The skills are read, never written: they follow the folder picked below.
  const [skillsFolder, setSkillsFolder] = useState<string>(SKILLS_USER_ONLY);
  const [skills, setSkills] = useState<SkillSummary[] | null>(null);
  // What the search of the base matched; null shows the whole base.
  const [baseResults, setBaseResults] = useState<BaseSkill[] | null>(null);
  const t = useT();

  useEffect(() => {
    const text = skillBaseQuery.trim();
    let active = true;
    if (!text || !onSearchSkills) {
      setBaseResults(null);
      return () => {
        active = false;
      };
    }
    const timer = setTimeout(() => {
      onSearchSkills(text).then(
        (found) => {
          if (active) setBaseResults(found);
        },
        () => {
          if (active) setBaseResults([]);
        }
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [skillBaseQuery, onSearchSkills]);
  const { shown: baseShown, hidden: baseHidden } = capSkills(baseResults ?? skillBase);

  useEffect(() => {
    let active = true;
    void api
      .getModelsCatalog()
      .then((res) => {
        if (active) {
          setCatalog(res);
          setKeySaved(res.assistantKeySaved ?? false);
        }
      })
      .catch(() => {});
    void api
      .getComputerUseStatus()
      .then((res) => {
        if (active) setCuaStatus(res);
      })
      .catch(() => {});
    void api
      .getAssistantMemory()
      .then((res) => {
        if (active) setMemory(res);
      })
      .catch(() => {});
    void api
      .getTelegramStatus()
      .then((res) => {
        if (active) setTelegram(res);
      })
      .catch(() => {});
    void api
      .getOutlookStatus()
      .then((res) => {
        if (active) setOutlook(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Poll Outlook status while device-code sign-in is waiting for browser confirmation.
  useEffect(() => {
    if (!outlook?.signingIn) return;
    let active = true;
    const timer = setInterval(() => {
      void api
        .getOutlookStatus()
        .then((res) => {
          if (active) setOutlook(res);
        })
        .catch(() => {});
    }, 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [outlook?.signingIn]);

  useEffect(() => {
    let active = true;
    const project = projects.find((item) => item.id === skillsFolder) ?? null;
    setSkills(null);
    api
      .listSkills(project?.path ?? null)
      .then((res) => {
        if (active) setSkills(res.skills);
      })
      .catch(() => {
        if (active) setSkills([]);
      });
    return () => {
      active = false;
    };
  }, [skillsFolder, projects]);

  const skillsOptions = useMemo<ConsoleSelectOption[]>(
    () => [
      { value: SKILLS_USER_ONLY, label: t("skillsUserOnly") },
      ...projects.map((project) => ({ value: project.id, label: project.name })),
    ],
    [projects, t]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const providerOptions: ConsoleSelectOption[] = useMemo(
    () => [
      { value: "auto", label: t("langAuto") },
      { value: "anthropic", label: t("providerAnthropic") },
      { value: "openai", label: t("providerOpenai") },
      { value: "openai-compatible", label: t("providerOpenaiCompatible") },
      { value: "local-cli", label: t("localCli") },
      { value: "deterministic", label: t("deterministic") },
    ],
    [t]
  );

  const agentOptions: ConsoleSelectOption[] = useMemo(
    () =>
      AGENT_TYPES.map((type) => ({
        value: type,
        label: type === "acp" ? t("acpCustomLabel") : AGENT_LABELS[type],
      })),
    [t]
  );

  const jarvisPresets = useMemo(() => {
    return catalog?.providers?.[jarvisProvider] ?? PROVIDER_MODEL_PRESETS[jarvisProvider] ?? [];
  }, [catalog, jarvisProvider]);

  const jarvisModelSelectOptions: ConsoleSelectOption[] = useMemo(() => {
    const opts: ConsoleSelectOption[] = jarvisPresets.map((m) => ({ value: m, label: m }));
    opts.push({ value: CUSTOM_MODEL_SENTINEL, label: t("customModel") });
    return opts;
  }, [jarvisPresets, t]);

  const jarvisModelSelectValue = jarvisPresets.includes(jarvisModel)
    ? jarvisModel
    : CUSTOM_MODEL_SENTINEL;

  const providerStatusHint = useMemo(() => {
    if (jarvisProvider === "local-cli") return t("localCliHint");
    if (jarvisProvider === "deterministic") return t("deterministicHint");
    if (jarvisProvider === "openai-compatible") return t("jarvisBaseUrlHint");
    if (!catalog) return "";
    if (jarvisProvider === "anthropic") {
      if (catalog.configuredEnvKeys.anthropic) return t("envKeyDetected");
      return keySaved ? t("assistantKeySavedHint") : t("envKeyMissing", { env: "ANTHROPIC_API_KEY" });
    }
    if (jarvisProvider === "openai") {
      if (catalog.configuredEnvKeys.openai) return t("envKeyDetected");
      return keySaved ? t("assistantKeySavedHint") : t("envKeyMissing", { env: "OPENAI_API_KEY" });
    }
    if (catalog.configuredEnvKeys.anthropic || catalog.configuredEnvKeys.openaiCompatible) {
      return t("envKeyDetected");
    }
    if (keySaved) return t("assistantKeySavedHint");
    // Said as it is: without a key the assistant cannot chat, whatever the provider line reads.
    return t("autoNoKeyHint");
  }, [jarvisProvider, catalog, keySaved, t]);

  const handleProviderChange = (next: string) => {
    const provider = next as JarvisProvider;
    setJarvisProvider(provider);
    const nextPresets = catalog?.providers?.[provider] ?? PROVIDER_MODEL_PRESETS[provider] ?? [];
    if (nextPresets.length > 0 && !nextPresets.includes(jarvisModel)) {
      setJarvisModel(nextPresets[0]!);
    }
  };

  // The key goes to the Keychain of the Mac through the daemon. The interface keeps nothing of it.
  const handleSaveKey = async () => {
    setKeyBusy(true);
    setKeyMessage("");
    try {
      await api.saveAssistantKey(assistantKey.trim());
      setAssistantKey("");
      setKeySaved(true);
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
      setKeySaved(false);
      setKeyMessage(t("assistantKeyCleared"));
    } catch (err) {
      setKeyMessage(err instanceof Error && err.message ? err.message : t("assistantKeyFailed"));
    } finally {
      setKeyBusy(false);
    }
  };

  // The memory of the assistant: each command reads the daemon again, so the list is what it keeps.
  const readMemory = async () => {
    setMemory(await api.getAssistantMemory());
  };

  const readTelegram = async () => {
    setTelegram(await api.getTelegramStatus());
  };

  const readOutlook = async () => {
    setOutlook(await api.getOutlookStatus());
  };

  const handleCheckCua = async () => {
    setCuaBusy(true);
    setCuaMessage("");
    try {
      const status = await api.getComputerUseStatus();
      setCuaStatus(status);
    } catch (err) {
      setCuaMessage(err instanceof Error ? err.message : t("helperMissing"));
    } finally {
      setCuaBusy(false);
    }
  };

  const handleRequestCua = async () => {
    setCuaBusy(true);
    setCuaMessage("");
    try {
      const status = await api.requestComputerUsePermissions();
      setCuaStatus(status);
    } catch (err) {
      setCuaMessage(err instanceof Error ? err.message : t("helperMissing"));
    } finally {
      setCuaBusy(false);
    }
  };

  const handleTestCua = async () => {
    setCuaBusy(true);
    setCuaMessage("");
    try {
      const res = await api.runComputerUseAction({ action: "list_apps" });
      if (res.ok && res.data && typeof res.data === "object") {
        const apps = ((res.data as { apps?: Array<{ name: string }> }).apps ?? []).slice(0, 6);
        setCuaMessage(
          t("openAppsResult", {
            n: apps.length,
            names: apps.map((a) => a.name).join(", "),
          })
        );
      } else {
        setCuaMessage(res.error || t("helperMissing"));
      }
    } catch (err) {
      setCuaMessage(err instanceof Error ? err.message : t("helperMissing"));
    } finally {
      setCuaBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSaving(true);
    try {
      await onSave({
        ...settings,
        language,
        voiceMode,
        ttsEnabled,
        autoSpeakReplies,
        defaultAgent,
        jarvisAutonomousEnabled,
        jarvisMaxRetries: Math.max(0, Math.min(5, Number(jarvisMaxRetries) || 0)),
        jarvisProvider,
        jarvisBaseUrl: jarvisBaseUrl.trim(),
        jarvisModel: jarvisModel.trim() || settings.jarvisModel,
        agentModels: {
          claude: agentModels.claude.trim(),
          zcode: agentModels.zcode.trim(),
          hermes: agentModels.hermes.trim(),
          acp: agentModels.acp.trim(),
        },
        acpCommand: acpCommand.trim(),
        computerUseEnabled,
        computerUseRequireApproval,
        skillAutoSelect,
        skillModelChoice,
        assistantMemory,
        telegramRecaps,
        voiceHotkey: voiceHotkey.trim() || settings.voiceHotkey,
        alwaysOnMicrophone,
        wakeWordEnabled,
        assistantName: assistantName.trim() || DEFAULT_ASSISTANT_NAME,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("saveSettingsFailed"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="modal-ground"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal">
        <div className="panel-head">
          <h2 id="settings-title">{t("settings")}</h2>
          <button
            type="button"
            className="btn btn-sm"
            onClick={onClose}
            aria-label={t("closeSettings")}
          >
            <IconClose size={14} />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          style={{ display: "flex", flexDirection: "column", gap: "var(--sp-4)" }}
        >
          <section className="panel-section">
            <h3>{t("language")}</h3>
            <div className="seg" role="group" aria-label={t("languageSelection")}>
              {LANGUAGE_OPTIONS.map((opt) => (
                <button
                  key={opt.code}
                  type="button"
                  className={`seg-btn ${language === opt.code ? "is-on" : ""}`}
                  onClick={() => setLanguage(opt.code)}
                >
                  {t(opt.labelKey)}
                </button>
              ))}
            </div>
          </section>

          <section className="panel-section">
            <h3>{t("voiceSection")}</h3>
            <div className="seg" role="group" aria-label={t("voiceMode")}>
              {VOICE_MODE_OPTIONS.map((opt) => (
                <button
                  key={opt.mode}
                  type="button"
                  className={`seg-btn ${voiceMode === opt.mode ? "is-on" : ""}`}
                  onClick={() => setVoiceMode(opt.mode)}
                >
                  {t(opt.labelKey)}
                </button>
              ))}
            </div>

            <label className="check">
              <input
                type="checkbox"
                checked={ttsEnabled}
                onChange={(e) => setTtsEnabled(e.target.checked)}
              />
              <span>{t("enableTts")}</span>
            </label>

            <label className="check">
              <input
                type="checkbox"
                checked={autoSpeakReplies}
                onChange={(e) => setAutoSpeakReplies(e.target.checked)}
              />
              <span>{t("autoSpeak")}</span>
            </label>
          </section>

          <section className="panel-section">
            <h3>{assistantName.trim() || DEFAULT_ASSISTANT_NAME}</h3>
            <div className="form-row">
              <label htmlFor="set-assistant-name">{t("assistantName")}</label>
              <input
                id="set-assistant-name"
                className="field"
                type="text"
                maxLength={ASSISTANT_NAME_MAX_LENGTH}
                value={assistantName}
                onChange={(e) => setAssistantName(e.target.value)}
              />
            </div>
            <p className="field-hint">{t("assistantNameHint")}</p>
            <label className="check">
              <input
                type="checkbox"
                checked={jarvisAutonomousEnabled}
                onChange={(e) => setJarvisAutonomousEnabled(e.target.checked)}
              />
              <span>{t("autonomousMode")}</span>
            </label>

            <div className="form-grid">
              <div className="form-row">
                <label htmlFor="set-retries">{t("maxRetries")}</label>
                <input
                  id="set-retries"
                  className="field"
                  type="number"
                  min={0}
                  max={5}
                  value={jarvisMaxRetries}
                  onChange={(e) => setJarvisMaxRetries(Number(e.target.value))}
                />
              </div>

              <div className="form-row">
                <label id="set-default-agent-label">{t("defaultAgent")}</label>
                <ConsoleSelect
                  id="set-default-agent"
                  value={defaultAgent}
                  options={agentOptions}
                  onChange={(val) => setDefaultAgent(val as AgentType)}
                  ariaLabelledBy="set-default-agent-label"
                />
              </div>
            </div>

            <div className="form-grid">
              <div className="form-row">
                <label id="set-provider-label">{t("provider")}</label>
                <ConsoleSelect
                  id="set-provider"
                  value={jarvisProvider}
                  options={providerOptions}
                  onChange={handleProviderChange}
                  ariaLabelledBy="set-provider-label"
                />
              </div>

              {jarvisProvider !== "deterministic" && (
                <div className="form-row">
                  <label id="set-model-preset-label">{t("modelPreset")}</label>
                  <ConsoleSelect
                    id="set-model-preset"
                    value={jarvisModelSelectValue}
                    options={jarvisModelSelectOptions}
                    onChange={(val) => {
                      if (val !== CUSTOM_MODEL_SENTINEL) {
                        setJarvisModel(val);
                      } else if (jarvisPresets.includes(jarvisModel)) {
                        setJarvisModel("");
                      }
                    }}
                    ariaLabelledBy="set-model-preset-label"
                  />
                </div>
              )}
            </div>

            {jarvisProvider !== "deterministic" && (
              <div className="form-row">
                <label htmlFor="set-model">{t("customModelPlaceholder")}</label>
                <input
                  id="set-model"
                  className="field"
                  type="text"
                  value={jarvisModel}
                  placeholder={jarvisPresets[0] ?? "claude-sonnet-4-6"}
                  onChange={(e) => setJarvisModel(e.target.value)}
                />
              </div>
            )}

            {jarvisProvider === "openai-compatible" && (
              <div className="form-row">
                <label htmlFor="set-base-url">{t("jarvisBaseUrl")}</label>
                <input
                  id="set-base-url"
                  className="field"
                  type="url"
                  value={jarvisBaseUrl}
                  placeholder={t("jarvisBaseUrlPlaceholder")}
                  onChange={(e) => setJarvisBaseUrl(e.target.value)}
                />
              </div>
            )}

            {jarvisProvider !== "deterministic" && jarvisProvider !== "local-cli" && (
              <div className="form-row">
                <label htmlFor="set-assistant-key">{t("assistantKeyLabel")}</label>
                <input
                  id="set-assistant-key"
                  className="field"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={assistantKey}
                  placeholder={keySaved ? t("assistantKeySavedPlaceholder") : t("assistantKeyPlaceholder")}
                  onChange={(e) => setAssistantKey(e.target.value)}
                  // Enter saves the key alone, not the whole form.
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && assistantKey.trim()) {
                      e.preventDefault();
                      void handleSaveKey();
                    }
                  }}
                />
              </div>
            )}

            {jarvisProvider !== "deterministic" && jarvisProvider !== "local-cli" && (
              <div className="cua-actions">
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={keyBusy || assistantKey.trim().length === 0}
                  onClick={() => void handleSaveKey()}
                >
                  {t("save")}
                </button>
                {keySaved && (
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
            )}

            {keyMessage && <p className="field-hint">{keyMessage}</p>}
            {providerStatusHint && <p className="field-hint">{providerStatusHint}</p>}
          </section>

          <AssistantMemorySection
            memory={memory}
            enabled={assistantMemory}
            onToggle={setAssistantMemory}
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

          <section className="panel-section">
            <h3>{t("agentModelsSection")}</h3>
            <div className="form-grid">
              {(["claude", "zcode", "hermes"] as const).map((agentKey) => {
                const presets = catalog?.agents?.[agentKey] ?? AGENT_MODEL_PRESETS[agentKey] ?? [];
                const opts: ConsoleSelectOption[] = [
                  { value: "", label: t("cliDefaultModel") },
                  ...presets.map((m) => ({ value: m, label: m })),
                ];
                const currentVal = agentModels[agentKey] ?? "";
                if (currentVal && !presets.includes(currentVal)) {
                  opts.push({ value: currentVal, label: currentVal });
                }
                return (
                  <div key={agentKey} className="form-row">
                    <label id={`set-agent-model-${agentKey}-label`}>{AGENT_LABELS[agentKey]}</label>
                    <ConsoleSelect
                      id={`set-agent-model-${agentKey}`}
                      value={currentVal}
                      options={opts}
                      onChange={(val) =>
                        setAgentModels((prev) => ({
                          ...prev,
                          [agentKey]: val,
                        }))
                      }
                      ariaLabelledBy={`set-agent-model-${agentKey}-label`}
                    />
                  </div>
                );
              })}

              <div className="form-row">
                <label htmlFor="set-acp-command">{t("acpCommandLabel")}</label>
                <input
                  id="set-acp-command"
                  className="field"
                  type="text"
                  value={acpCommand}
                  placeholder={t("acpCommandPlaceholder")}
                  onChange={(e) => setAcpCommand(e.target.value)}
                />
              </div>
            </div>
          </section>

          <section className="panel-section">
            <h3>{t("computerUseSection")}</h3>
            <label className="check">
              <input
                type="checkbox"
                checked={computerUseEnabled}
                onChange={(e) => setComputerUseEnabled(e.target.checked)}
              />
              <span>{t("enableComputerUse")}</span>
            </label>

            <label className="check">
              <input
                type="checkbox"
                checked={computerUseRequireApproval}
                onChange={(e) => setComputerUseRequireApproval(e.target.checked)}
              />
              <span>{t("computerUseRequireApproval")}</span>
            </label>

            <div className="cua-status-grid">
              <span>
                {t("accessibilityPermission")}:{" "}
                <strong className={cuaStatus?.accessibility ? "t-completed" : "t-running"}>
                  {cuaStatus?.accessibility ? t("granted") : t("required")}
                </strong>
              </span>
              <span>
                {t("screenRecordingPermission")}:{" "}
                <strong className={cuaStatus?.screenRecording ? "t-completed" : "t-running"}>
                  {cuaStatus?.screenRecording ? t("granted") : t("required")}
                </strong>
              </span>
              {cuaStatus && cuaStatus.screenWidth > 0 && (
                <span className="t-idle">
                  {cuaStatus.screenWidth}x{cuaStatus.screenHeight}
                </span>
              )}
            </div>

            <div className="cua-actions">
              <button
                type="button"
                className="btn btn-sm"
                disabled={cuaBusy}
                onClick={() => void handleCheckCua()}
              >
                {t("checkPermissions")}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={cuaBusy}
                onClick={() => void handleRequestCua()}
              >
                {t("requestPermissions")}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={cuaBusy}
                onClick={() => void handleTestCua()}
              >
                {t("testComputerUse")}
              </button>
            </div>

            {cuaMessage && <p className="field-hint">{cuaMessage}</p>}
          </section>

          <ConnectorsSection
            telegram={telegram}
            telegramRecaps={telegramRecaps}
            onToggleTelegramRecaps={setTelegramRecaps}
            onSaveTelegramToken={async (value) => {
              await api.saveTelegramToken(value);
              await readTelegram();
            }}
            onClearTelegramToken={async () => {
              await api.clearTelegramToken();
              await readTelegram();
            }}
            onAllowTelegramChat={async (chatId) => {
              await api.allowTelegramChat(chatId);
              await readTelegram();
            }}
            onRemoveTelegramChat={async (chatId) => {
              await api.removeTelegramChat(chatId);
              await readTelegram();
            }}
            outlook={outlook}
            onSaveOutlookClientId={async (value) => {
              await api.saveOutlookClientId(value);
              await readOutlook();
            }}
            onClearOutlookClientId={async () => {
              await api.clearOutlookClientId();
              await readOutlook();
            }}
            onStartOutlookSignIn={async () => {
              await api.startOutlookSignIn();
              await readOutlook();
            }}
            onDisconnectOutlook={async () => {
              await api.disconnectOutlook();
              await readOutlook();
            }}
            onRefreshOutlook={readOutlook}
          />

          {onUpdateSettings && (
            <IntegrationsSection settings={settings} onUpdateSettings={onUpdateSettings} />
          )}

          <section className="panel-section">
            <h3>{t("microphone")}</h3>
            <label className="check">
              <input
                type="checkbox"
                checked={alwaysOnMicrophone}
                onChange={(e) => setAlwaysOnMicrophone(e.target.checked)}
              />
              <span>{t("alwaysOnMic")}</span>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={wakeWordEnabled}
                disabled={!alwaysOnMicrophone}
                onChange={(e) => setWakeWordEnabled(e.target.checked)}
              />
              <span>{t("wakeWordEnabled", { name: assistantName.trim() || DEFAULT_ASSISTANT_NAME })}</span>
            </label>
            {alwaysOnMicrophone && <p className="field-hint">{t("wakeWordHint")}</p>}

            <div className="form-row">
              <label htmlFor="set-hotkey">{t("hotkey")}</label>
              <input
                id="set-hotkey"
                className="field"
                type="text"
                value={voiceHotkey}
                onChange={(e) => setVoiceHotkey(e.target.value)}
              />
            </div>
          </section>

          <section className="panel-section">
            <h3>{t("skillsSection")}</h3>

            <div className="skillbase-head">
              <div>
                <p className="skillbase-title">{t("skillBaseTitle")}</p>
                {skillBase.length > 0 ? (
                  <p className="field-hint">{t("skillBaseTotal", { count: skillBase.length, sources: skillSources.length })}</p>
                ) : (
                  <p className="field-hint">{t("skillBaseMissing")}</p>
                )}
              </div>
              <label className="check">
                <input
                  type="checkbox"
                  checked={skillAutoSelect}
                  onChange={(e) => setSkillAutoSelect(e.target.checked)}
                />
                <span>{t("skillAutoSelect")}</span>
              </label>
            </div>
            <label className="check">
              <input
                id="set-skill-model-choice"
                type="checkbox"
                checked={skillModelChoice}
                onChange={(e) => setSkillModelChoice(e.target.checked)}
              />
              <span>{t("skillModelChoice")}</span>
            </label>

            {skillSources.length > 0 && (
              <ul className="skill-sources" aria-label={t("skillBaseTitle")}>
                {skillSources.map((source) => {
                  const summaryKey = sourceSummaryKey(source.id);
                  const requirement = source.requirement;
                  // The release is named by its tag; the version of the manifest is added when it says more.
                  const tag = source.tag?.replace(/^v/, "") === source.version ? source.version : source.tag;
                  const release =
                    tag && source.version && tag !== source.version ? `${source.version} (${tag})` : (tag ?? source.version ?? "-");
                  const tools = requirement?.tools.join(", ") ?? "";
                  const commit = source.commit?.slice(0, 8) ?? "-";
                  const server = source.mcp ? [source.mcp.command, ...source.mcp.args].join(" ") : "";
                  return (
                    <li key={source.id} className="skill-source">
                      <div className="skill-source-head">
                        <a
                          className="skill-source-name"
                          href={source.repository}
                          title={source.repository}
                          onClick={(event) => {
                            // The console must never navigate away: links open in the default browser.
                            event.preventDefault();
                            openExternalUrl(source.repository);
                          }}
                        >
                          {source.name}
                        </a>
                        <span className="skill-source-meta">
                          {source.count === 1
                            ? t("skillSourceMetaOne", { version: release, license: source.license, commit })
                            : t("skillSourceMetaOther", {
                                version: release,
                                count: source.count,
                                license: source.license,
                                commit,
                              })}
                        </span>
                      </div>
                      {(summaryKey || source.description) && (
                        <p className="skill-source-desc">{summaryKey ? t(summaryKey) : source.description}</p>
                      )}
                      <p className={`skill-source-state ${source.ready ? "is-ready" : "is-missing"}`}>
                        {source.ready
                          ? t("skillSourceReady")
                          : requirement?.optional
                            ? t("skillSourceMissingOptional", { tools })
                            : `${t("skillSourceMissing", { tools })}. ${t("skillSourceNoCall")}`}
                      </p>
                      {requirement?.install && (
                        <p className="skill-source-line">
                          {t("skillSourceInstall")} <code>{requirement.install}</code>
                        </p>
                      )}
                      {server && (
                        <p className="skill-source-line" title={server}>
                          {t("skillSourceMcp")} <code>{server}</code>
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {skillBase.length > 0 && (
              <>
                <input
                  className="field"
                  type="text"
                  value={skillBaseQuery}
                  placeholder={t("skillBaseSearch")}
                  aria-label={t("skillBaseSearch")}
                  onChange={(e) => setSkillBaseQuery(e.target.value)}
                />
                {baseShown.length === 0 ? (
                  <p className="field-hint">{t("skillBaseNoMatch")}</p>
                ) : (
                  <ul className="skills">
                    {baseShown.map((skill) => (
                      <li key={skill.name} className="skill">
                        <div className="skill-head">
                          <span className="skill-name">{skill.name}</span>
                          <span className="skill-meta">
                            {skill.source} ·{" "}
                            {skill.needs
                              ? t("skillSourceMissing", { tools: skill.needs.join(", ") })
                              : skill.hasScripts
                                ? t("skillHasScripts")
                                : "SKILL.md"}
                          </span>
                        </div>
                        <p className="skill-desc">{skill.description}</p>
                      </li>
                    ))}
                  </ul>
                )}
                {baseHidden > 0 && (
                  <p className="field-hint">{t("skillBaseMore", { count: baseHidden })}</p>
                )}
              </>
            )}
            <p className="field-hint">{t("skillBaseHint")}</p>

            <p className="skillbase-title">{t("skillsInstalledTitle")}</p>
            <div className="form-row">
              <label id="set-skills-folder-label">{t("skillsFor")}</label>
              <ConsoleSelect
                value={skillsFolder}
                options={skillsOptions}
                onChange={setSkillsFolder}
                ariaLabelledBy="set-skills-folder-label"
              />
            </div>
            {skills === null ? (
              <p className="field-hint">{t("loadingDiff")}</p>
            ) : skills.length === 0 ? (
              <p className="field-hint">{t("skillsEmpty")}</p>
            ) : (
              <ul className="skills">
                {skills.map((skill) => (
                  <li key={skill.path} className="skill">
                    <div className="skill-head">
                      <span className="skill-name">{skill.name}</span>
                      <span className="skill-meta">
                        {skill.origin === "project" ? t("project") : t("skillOriginUser")} · {skill.scope}
                      </span>
                    </div>
                    {skill.description && <p className="skill-desc">{skill.description}</p>}
                    <span className="skill-path" title={skill.path}>
                      {skill.path}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className="field-hint">{t("skillsHint")}</p>
          </section>

          <section className="panel-section">
            <h3>{t("agentDetection")}</h3>
            <table className="table">
              <colgroup>
                <col style={{ width: "22%" }} />
                <col style={{ width: "22%" }} />
                <col style={{ width: "44%" }} />
                <col style={{ width: "12%" }} />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">{t("agent")}</th>
                  <th scope="col">{t("status")}</th>
                  <th scope="col">{t("binaryPath")}</th>
                  <th scope="col">{t("acpColumn")}</th>
                </tr>
              </thead>
              <tbody>
                {agents.length === 0 ? (
                  <tr>
                    <td>{t("none")}</td>
                    <td className="t-idle">{t("unknown")}</td>
                    <td className="t-idle">{t("noDetectionReport")}</td>
                    <td className="t-idle">{t("no")}</td>
                  </tr>
                ) : (
                  agents.map((agent) => {
                    const isUnconfiguredAcp =
                      agent.agentType === "acp" && !agent.installed && !acpCommand.trim();
                    return (
                      <tr key={agent.agentType}>
                        <td>
                          {agent.agentType === "acp"
                            ? t("acpCustomLabel")
                            : AGENT_LABELS[agent.agentType]}
                        </td>
                        <td>
                          <span
                            className={
                              agent.installed
                                ? "t-completed"
                                : isUnconfiguredAcp
                                ? "t-idle"
                                : "t-error"
                            }
                          >
                            {agent.installed
                              ? t("installed")
                              : isUnconfiguredAcp
                              ? t("notConfigured")
                              : t("missing")}
                          </span>
                        </td>
                        <td>
                          <div className="clip" title={agent.binaryPath ?? ""}>
                            {agent.binaryPath ||
                              (isUnconfiguredAcp ? t("notConfigured") : t("notFound"))}
                            {agent.version ? ` (${agent.version})` : ""}
                          </div>
                        </td>
                        <td>
                          <span className={agent.acpAvailable ? "t-completed" : "t-idle"}>
                            {agent.acpAvailable ? t("yes") : t("no")}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </section>

          {error && (
            <div className="notice notice-err" role="alert">
              {error}
            </div>
          )}

          <div className="modal-actions">
            <button type="button" className="btn" onClick={onClose}>
              {t("cancel")}
            </button>
            <button type="submit" className="btn btn-go" disabled={saving}>
              {saving ? t("saving") : t("save")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
