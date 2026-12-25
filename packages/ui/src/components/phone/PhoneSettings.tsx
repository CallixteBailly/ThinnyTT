import React from "react";
import { useT } from "../../i18n";

/**
 * The page Réglages of the console of a phone: the column of the settings of the console, on its
 * own, under a heading and its hint. The way back is the control of the head, drawn by the shell
 * while the page is shown.
 */

export interface PhoneSettingsProps {
  /** The column of the settings, as the App builds it for the shells of the Mac. */
  children: React.ReactNode;
}

export const PhoneSettings: React.FC<PhoneSettingsProps> = ({ children }) => {
  const t = useT();
  return (
    <div className="phone-settings">
      <h2 className="phone-page-title">{t("settings")}</h2>
      <p className="phone-page-hint">{t("settingsApplyAtOnce")}</p>
      {children}
    </div>
  );
};
