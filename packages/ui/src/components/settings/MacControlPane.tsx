import React, { useState } from "react";
import type { ComputerUseMode, ComputerUseStatus } from "@thinnytt/shared";
import { api } from "../../api";
import { useT } from "../../i18n";
import {
  SettingBlock,
  SettingGroup,
  SettingNote,
  SettingRow,
  SwitchRow,
  useSettings,
  useStr,
} from "./primitives";
import type { SettingsStringKey } from "../../settingsStrings";

/** The three modes of Computer Use, in the order of the control (D10). */
const COMPUTER_USE_MODE_OPTIONS: ReadonlyArray<{ mode: ComputerUseMode; labelKey: SettingsStringKey }> = [
  { mode: "live", labelKey: "computerUseModeLive" },
  { mode: "dry_run", labelKey: "computerUseModeDryRun" },
  { mode: "guide", labelKey: "computerUseModeGuide" },
];

/**
 * The page Contrôle du Mac: Computer Use, through which the assistant acts on the screen of this
 * Mac. The isolated browser and the passwords have their own pages (Navigateur, Coffre-fort), as
 * T3 Code sets Browser and Secrets apart.
 */
export const MacControlPane: React.FC = () => {
  const t = useT();
  const s = useStr();
  const { settings, change, status, setComputerUse } = useSettings();
  const cua = status.computerUse;
  const enabled = settings.computerUseEnabled ?? true;
  const mode: ComputerUseMode = settings.computerUseMode ?? "live";
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  // Each command answers with what the Mac allows now: the tab wears its dot from the same answer.
  const act = async (request: () => Promise<ComputerUseStatus>) => {
    setBusy(true);
    setMessage("");
    try {
      setComputerUse(await request());
    } catch (err) {
      setMessage(err instanceof Error ? err.message : t("helperMissing"));
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async () => {
    setBusy(true);
    setMessage("");
    try {
      const res = await api.runComputerUseAction({ action: "list_apps" });
      if (res.ok && res.data && typeof res.data === "object") {
        const apps = ((res.data as { apps?: Array<{ name: string }> }).apps ?? []).slice(0, 6);
        setMessage(
          t("openAppsResult", {
            n: apps.length,
            names: apps.map((app) => app.name).join(", "),
          }),
        );
      } else {
        setMessage(res.error || t("helperMissing"));
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : t("helperMissing"));
    } finally {
      setBusy(false);
    }
  };

  // The word of a permission: granted, required, or still being read.
  const word = (granted: boolean | undefined) =>
    cua ? (
      <span className={granted ? "t-completed" : "t-running"}>{granted ? t("granted") : t("required")}</span>
    ) : (
      <span className="t-idle">{s("reading")}</span>
    );

  return (
    <div className="settings-column">
      <SettingGroup title={t("computerUseSection")}>
        <SwitchRow
          id="set-computer-use"
          label={t("enableComputerUse")}
          description={s("computerUseDesc")}
          checked={enabled}
          onChange={(value) => void change({ computerUseEnabled: value })}
        />
        <SettingRow label={s("computerUseModeLabel")} description={s("computerUseModeDesc")}>
          <div className="seg" role="group" aria-label={s("computerUseModeLabel")}>
            {COMPUTER_USE_MODE_OPTIONS.map((option) => (
              <button
                key={option.mode}
                type="button"
                className={`seg-btn${mode === option.mode ? " is-on" : ""}`}
                aria-pressed={mode === option.mode}
                onClick={() => void change({ computerUseMode: option.mode })}
              >
                {s(option.labelKey)}
              </button>
            ))}
          </div>
        </SettingRow>
        <SettingNote>{s("computerUseTargetNote")}</SettingNote>
        <SwitchRow
          id="set-computer-use-approval"
          label={t("computerUseRequireApproval")}
          description={s("requireApprovalDesc")}
          checked={settings.computerUseRequireApproval ?? false}
          disabled={!enabled}
          onChange={(value) => void change({ computerUseRequireApproval: value })}
        />
        <SettingRow label={t("accessibilityPermission")} description={s("permissionDesc")}>
          {word(cua?.accessibility)}
        </SettingRow>
        <SettingRow label={t("screenRecordingPermission")}>
          {word(cua?.screenRecording)}
          {cua && cua.screenWidth > 0 && (
            <span className="t-idle">
              {cua.screenWidth} × {cua.screenHeight}
            </span>
          )}
        </SettingRow>
        <SettingBlock>
          <div className="cua-actions">
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => void act(() => api.getComputerUseStatus())}
            >
              {t("checkPermissions")}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => void act(() => api.requestComputerUsePermissions())}
            >
              {t("requestPermissions")}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() => void handleTest()}
            >
              {t("testComputerUse")}
            </button>
          </div>
          <SettingNote live>{message}</SettingNote>
        </SettingBlock>
      </SettingGroup>
    </div>
  );
};
