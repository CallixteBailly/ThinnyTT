import React from "react";
import { useT } from "../../i18n";
import { IconChevron } from "../Icons";

/**
 * The page Réglages of the console of a phone: the column of the settings of the console, on its
 * own, under a heading and its hint, then a way into the views of the console that the three
 * tabs do not hold (the report of the usage, today). The way back is the control of the head,
 * drawn by the shell while the page is shown.
 */

export interface PhoneSettingsProps {
  /** The column of the settings, as the App builds it for the shells of the Mac. */
  children: React.ReactNode;
  /** Opens the report of the usage as a page of the phone. No row without it. */
  onOpenUsage?: () => void;
}

export const PhoneSettings: React.FC<PhoneSettingsProps> = ({ children, onOpenUsage }) => {
  const t = useT();
  return (
    <div className="phone-settings">
      <h2 className="phone-page-title">{t("settings")}</h2>
      <p className="phone-page-hint">{t("settingsApplyAtOnce")}</p>
      {children}
      {onOpenUsage && (
        <div className="phone-more">
          <h3 className="phone-more-title">{t("phoneMoreTitle")}</h3>
          <button type="button" className="phone-more-entry" onClick={onOpenUsage}>
            <span className="phone-more-entry-label">{t("usageTitle")}</span>
            <IconChevron size={14} />
          </button>
        </div>
      )}
    </div>
  );
};
