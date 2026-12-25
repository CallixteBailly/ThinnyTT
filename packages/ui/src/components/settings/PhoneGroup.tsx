import React, { useCallback, useEffect, useState } from "react";
import type { RemoteAccessPayload, RemoteDevice } from "@thinnytt/shared";
import { api } from "../../api";
import { useLang, type UiLang } from "../../i18n";
import { formatRelativeTime } from "../../projectUtils";
import type { SettingsStringKey } from "../../settingsStrings";
import {
  SettingGroup,
  SettingItem,
  SettingList,
  SettingNote,
  SettingRow,
  SwitchRow,
  TextField,
  useSettings,
  useStr,
} from "./primitives";

/**
 * The group From your phone of the tab Général: the switch that opens the second ear of the
 * daemon, the two files of a certificate that turn it to HTTPS, the address to open on a phone,
 * the code that links one, and the phones linked.
 *
 * The two fields of the certificate are settings: they show whatever the position of the switch,
 * since the paths are named before the ear opens, not after. The group reads its state from the
 * daemon itself, and again while a code waits, so that the list shows a phone as it links. A
 * state given in place of that reading shows as it is: the first paint of a test.
 */

/** How often the state is read again while a code waits. */
const REFRESH_MS = 5000;

type Say = (key: SettingsStringKey, vars?: Record<string, string | number>) => string;

/** When a phone was linked, and when it last came back. */
function whenText(device: RemoteDevice, s: Say, lang: UiLang): string {
  const linked = s("phoneDeviceLinked", { when: formatRelativeTime(device.createdAt, lang) });
  if (!device.lastSeenAt) return `${linked}, ${s("phoneDeviceNeverSeen")}`;
  return s("phoneDeviceSeen", { when: formatRelativeTime(device.lastSeenAt, lang) });
}

export const PhoneGroup: React.FC<{ state?: RemoteAccessPayload | null }> = ({ state: given }) => {
  const s = useStr();
  const lang = useLang();
  const { settings, change } = useSettings();
  const owns = given === undefined;
  const [read, setRead] = useState<RemoteAccessPayload | null>(null);
  const [unread, setUnread] = useState(false);

  const load = useCallback(async () => {
    try {
      setRead(await api.getRemoteAccess());
      setUnread(false);
    } catch {
      setUnread(true);
    }
  }, []);

  const state = owns ? read : given;
  const codeWaiting = owns && !!state?.pairing;

  useEffect(() => {
    if (!owns) return;
    void load();
    if (!codeWaiting) return;
    // A code waits: the state is read again until a phone links or the code dies.
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [owns, load, codeWaiting]);

  const askCode = async () => {
    try {
      setRead(await api.askPairingCode());
      setUnread(false);
    } catch {
      setUnread(true);
    }
  };

  const revoke = async (id: string) => {
    try {
      setRead(await api.revokeRemoteDevice(id));
    } catch {
      // Refused: the phone stays in the list as it was.
    }
  };

  const enabled = settings.remoteAccessEnabled === true;
  const devices = state?.devices ?? [];
  const linked = devices.filter((device) => !device.revokedAt);
  const revoked = devices.filter((device) => device.revokedAt);
  // Why the ear is closed, in one sentence: the reason it met, or the port taken by another
  // program when no reason of its own was kept.
  const closedReason =
    state?.problem === "tls_unreadable"
      ? s("phoneTlsUnreadable")
      : state?.problem === "tls_rejected"
        ? s("phoneTlsRejected")
        : s("phoneNotListening");

  return (
    <SettingGroup title={s("groupPhone")} hint={s("phoneHint")}>
      <SwitchRow
        id="set-phone-access"
        label={s("phoneEnabledLabel")}
        description={s("phoneEnabledDesc")}
        checked={enabled}
        onChange={(checked) => void change({ remoteAccessEnabled: checked })}
      />
      <SwitchRow
        id="set-push-notifications"
        label={s("pushNotificationsLabel")}
        description={s("pushNotificationsDesc")}
        checked={settings.pushNotificationsEnabled === true}
        onChange={(checked) => void change({ pushNotificationsEnabled: checked })}
      />
      {enabled && unread && <SettingNote live>{s("phoneUnread")}</SettingNote>}
      {enabled && !unread && state &&
        (state.enabled ? (
          <SettingNote>{state.secure ? s("phoneLineSecure") : s("phoneLinePlain")}</SettingNote>
        ) : (
          // Nothing listens: the reason stands alone. No row of addresses here, since none is
          // served and a second sentence would read like a second cause.
          <SettingNote live>{closedReason}</SettingNote>
        ))}
      <TextField
        id="set-phone-tls-cert"
        label={s("phoneTlsCertLabel")}
        description={s("phoneTlsDesc")}
        value={settings.remoteAccessTlsCert ?? ""}
        placeholder="/etc/thinny/cert.pem"
        mono
        spellCheck={false}
        onCommit={(next) => change({ remoteAccessTlsCert: next.trim() })}
      />
      <TextField
        id="set-phone-tls-key"
        label={s("phoneTlsKeyLabel")}
        value={settings.remoteAccessTlsKey ?? ""}
        placeholder="/etc/thinny/key.pem"
        mono
        spellCheck={false}
        onCommit={(next) => change({ remoteAccessTlsKey: next.trim() })}
      />
      {enabled && !unread && state && (
        <>
          {state.enabled && (
            <SettingRow
              label={s("phoneAddressLabel")}
              description={state.addresses.length > 0 ? s("phoneAddressDesc") : s("phoneNoAddress")}
            >
              {state.addresses.map((address) => (
                <code key={address} className="phone-address">
                  {address}
                </code>
              ))}
            </SettingRow>
          )}
          <SettingRow label={s("phonePairLabel")} description={s("phonePairDesc")}>
            <button type="button" className="btn btn-sm" onClick={() => void askCode()} disabled={!state.enabled}>
              {s("phonePairButton")}
            </button>
          </SettingRow>
          {state.pairing && (
            <div className="phone-code" role="status">
              <span className="phone-code-digits">{state.pairing.code}</span>
              <span className="phone-code-note">{s("phoneCodeValid")}</span>
            </div>
          )}
          {linked.length === 0 ? (
            <SettingNote>{s("phoneDevicesEmpty")}</SettingNote>
          ) : (
            <SettingList label={s("phoneDevicesLabel")}>
              {linked.map((device) => (
                <SettingItem key={device.id} label={device.name} description={whenText(device, s, lang)}>
                  <button type="button" className="btn btn-sm" onClick={() => void revoke(device.id)}>
                    {s("phoneRevoke")}
                  </button>
                </SettingItem>
              ))}
            </SettingList>
          )}
          {revoked.length > 0 && (
            <SettingList label={s("phoneRevokedList")}>
              {revoked.map((device) => (
                <SettingItem
                  key={device.id}
                  label={device.name}
                  description={<span className="t-idle">{s("phoneRevoked")}</span>}
                />
              ))}
            </SettingList>
          )}
        </>
      )}
    </SettingGroup>
  );
};
