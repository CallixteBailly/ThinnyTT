import React from "react";
import { useT } from "../../i18n";
import { LANGUAGE_OPTIONS, SettingGroup, SettingRow, useSettings, useStr } from "./primitives";

/**
 * The page Général: the language of the console. The colours have their page (Apparence), the
 * agent a new session starts with sits with the agents, the phone with the devices.
 */
export const GeneralPane: React.FC = () => {
  const t = useT();
  const s = useStr();
  const { settings, change } = useSettings();

  return (
    <div className="settings-column">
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
      </SettingGroup>
    </div>
  );
};
