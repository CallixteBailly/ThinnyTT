import React from "react";
import { DEFAULT_ASSISTANT_NAME } from "@thinnytt/shared";
import { useT } from "../../i18n";
import {
  VOICE_MODE_OPTIONS,
  SettingGroup,
  SettingRow,
  SettingValue,
  SwitchRow,
  useSettings,
  useStr,
} from "./primitives";

/** The tab Voix: how the assistant listens and how it speaks. */
export const VoicePane: React.FC = () => {
  const t = useT();
  const s = useStr();
  const { settings, change } = useSettings();
  const alwaysOn = settings.alwaysOnMicrophone;
  const name = (settings.assistantName ?? DEFAULT_ASSISTANT_NAME).trim() || DEFAULT_ASSISTANT_NAME;

  return (
    <div className="settings-column">
      <SettingGroup>
        <SettingRow label={t("voiceMode")} description={s("voiceModeDesc")}>
          <div className="seg" role="group" aria-label={t("voiceMode")}>
            {VOICE_MODE_OPTIONS.map((option) => (
              <button
                key={option.mode}
                type="button"
                className={`seg-btn${settings.voiceMode === option.mode ? " is-on" : ""}`}
                aria-pressed={settings.voiceMode === option.mode}
                onClick={() => void change({ voiceMode: option.mode })}
              >
                {t(option.labelKey)}
              </button>
            ))}
          </div>
        </SettingRow>
        <SwitchRow
          id="set-tts"
          label={t("enableTts")}
          description={s("ttsDesc")}
          checked={settings.ttsEnabled}
          onChange={(enabled) => void change({ ttsEnabled: enabled })}
        />
        <SwitchRow
          id="set-auto-speak"
          label={t("autoSpeak")}
          description={s("autoSpeakDesc")}
          checked={settings.autoSpeakReplies}
          disabled={!settings.ttsEnabled}
          onChange={(enabled) => void change({ autoSpeakReplies: enabled })}
        />
      </SettingGroup>

      <SettingGroup title={t("microphone")}>
        <SwitchRow
          id="set-always-on-mic"
          label={t("alwaysOnMic")}
          description={s("alwaysOnDesc")}
          checked={alwaysOn}
          onChange={(enabled) => void change({ alwaysOnMicrophone: enabled })}
        />
        <SwitchRow
          id="set-wake-word"
          label={t("wakeWordEnabled", { name })}
          description={alwaysOn ? t("wakeWordHint") : undefined}
          checked={settings.wakeWordEnabled ?? true}
          disabled={!alwaysOn}
          onChange={(enabled) => void change({ wakeWordEnabled: enabled })}
        />
        <SettingRow label={t("hotkey")} description={s("hotkeyDesc")}>
          <SettingValue>{s("hotkeyValue")}</SettingValue>
        </SettingRow>
      </SettingGroup>
    </div>
  );
};
