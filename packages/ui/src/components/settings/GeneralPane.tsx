import React from "react";
import type { AgentType } from "@thinnytt/shared";
import { useT } from "../../i18n";
import { AppearanceGroup } from "./AppearanceGroup";
import { PhoneGroup } from "./PhoneGroup";
import {
  AGENT_TYPES,
  LANGUAGE_OPTIONS,
  SelectRow,
  SettingGroup,
  SettingRow,
  agentLabel,
  useSettings,
  useStr,
} from "./primitives";

/** The tab Général: the colours of the console, its language, the agent a new session starts with, and the phone. */
export const GeneralPane: React.FC = () => {
  const t = useT();
  const s = useStr();
  const { settings, change } = useSettings();

  return (
    <div className="settings-column">
      <AppearanceGroup />

      <SettingGroup>
        <SettingRow label={t("language")} description={s("langDesc")}>
          <div className="seg" role="group" aria-label={t("languageSelection")}>
            {LANGUAGE_OPTIONS.map((option) => (
              <button
                key={option.code}
                type="button"
                className={`seg-btn${settings.language === option.code ? " is-on" : ""}`}
                aria-pressed={settings.language === option.code}
                onClick={() => void change({ language: option.code })}
              >
                {t(option.labelKey)}
              </button>
            ))}
          </div>
        </SettingRow>
        <SelectRow
          id="set-default-agent"
          label={t("defaultAgent")}
          description={s("defaultAgentDesc")}
          value={settings.defaultAgent}
          options={AGENT_TYPES.map((type) => ({ value: type, label: agentLabel(type, t) }))}
          onChange={(value) => void change({ defaultAgent: value as AgentType })}
        />
      </SettingGroup>

      <PhoneGroup />
    </div>
  );
};
