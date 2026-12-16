import React, { useState } from "react";
import type { ComputerUseStatus } from "@thinnytt/shared";
import { api } from "../../api";
import { useT } from "../../i18n";
import { IsolatedBrowserGroup, VaultGroup } from "./MacTools";
import {
  SettingBlock,
  SettingGroup,
  SettingNote,
  SettingRow,
  SwitchRow,
  useSettings,
  useStr,
} from "./primitives";

/**
 * The tab Contrôle du Mac: Computer Use, the isolated browser and the vault, everything through
 * which the assistant acts on this Mac.
 */
export const MacControlPane: React.FC = () => {
  const t = useT();
  const s = useStr();
  const { settings, change, status, setComputerUse } = useSettings();
  const cua = status.computerUse;
  const enabled = settings.computerUseEnabled ?? true;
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
              {cua.screenWidth}x{cua.screenHeight}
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

      <IsolatedBrowserGroup />

      <VaultGroup />
    </div>
  );
};
