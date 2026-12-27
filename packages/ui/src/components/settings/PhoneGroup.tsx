import React, { useCallback, useEffect, useState } from "react";
import type { PushSubscriptionView, RemoteAccessPayload, RemoteDevice, RemoteDeviceView } from "@thinnytt/shared";
import { api, copyText, type PushTestOutcome } from "../../api";
import { useLang, type UiLang } from "../../i18n";
import { formatRelativeTime } from "../../projectUtils";
import type { SettingsStringKey } from "../../settingsStrings";
import { QrCodeBoundary } from "./QrCodeBoundary";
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
 * the code that links one with the QR code of its link and the way to copy it, the phones
 * linked, the short message one can send one that holds its link open, and, under the switch
 * of the push notifications, the subscriptions the daemon keeps, with the way to send one a
 * test and to remove one.
 *
 * The two fields of the certificate are settings: they show whatever the position of the switch,
 * since the paths are named before the ear opens, not after. The group reads its state from the
 * daemon itself, and again while a code waits, so that the list shows a phone as it links. A
 * state given in place of that reading shows as it is: the first paint of a test. The same holds
 * for the subscriptions.
 */

/** How often the state is read again while a code waits. */
const REFRESH_MS = 5000;

/** The QR code of the link of pairing: a module of its own, loaded when a code waits. */
const QrCode = React.lazy(() => import("./QrCode"));

type Say = (key: SettingsStringKey, vars?: Record<string, string | number>) => string;

/** When a phone was linked, and when it last came back. */
function whenText(device: RemoteDevice, s: Say, lang: UiLang): string {
  const linked = s("phoneDeviceLinked", { when: formatRelativeTime(device.createdAt, lang) });
  if (!device.lastSeenAt) return `${linked}, ${s("phoneDeviceNeverSeen")}`;
  return s("phoneDeviceSeen", { when: formatRelativeTime(device.lastSeenAt, lang) });
}

/** What the daemon answered to a test send, in one sentence: the word first, the reason beside. */
function testSentence(outcome: PushTestOutcome, s: Say): string {
  switch (outcome.result) {
    case "sent":
      return s("pushTestSent");
    case "gone":
      return s("pushTestGone");
    case "limited":
      return s("pushTestLimited");
    case "refused":
      return s("pushTestRefused", { reason: outcome.reason ?? "" });
    default:
      return s("pushTestFailed", { reason: outcome.status !== undefined ? String(outcome.status) : outcome.reason ?? "" });
  }
}

export const PhoneGroup: React.FC<{
  state?: RemoteAccessPayload | null;
  /** The push subscriptions shown as they are, when the caller already read them (a test). */
  subscriptions?: PushSubscriptionView[] | null;
}> = ({ state: given, subscriptions: givenSubs }) => {
  const s = useStr();
  const lang = useLang();
  const { settings, change } = useSettings();
  const owns = given === undefined;
  const [read, setRead] = useState<RemoteAccessPayload | null>(null);
  const [unread, setUnread] = useState(false);
  const ownsSubs = givenSubs === undefined;
  const [subs, setSubs] = useState<PushSubscriptionView[] | null>(null);
  const [subsUnread, setSubsUnread] = useState(false);
  /** What the last action on a subscription answered, said once. */
  const [subNote, setSubNote] = useState<string | null>(null);
  /** The id a button is working on, so its row alone waits. */
  const [busySub, setBusySub] = useState<string | null>(null);
  /** What the copy of the link of pairing answered, said once. */
  const [linkNote, setLinkNote] = useState<string | null>(null);
  /** The id of the phone a test message is on its way to, so its row alone waits. */
  const [busyDevice, setBusyDevice] = useState<string | null>(null);
  /** What the last test message answered, said once, whatever the push holds. */
  const [notifyNote, setNotifyNote] = useState<string | null>(null);

  const pushOn = settings.pushNotificationsEnabled === true;

  const load = useCallback(async () => {
    try {
      setRead(await api.getRemoteAccess());
      setUnread(false);
    } catch {
      setUnread(true);
    }
  }, []);

  const loadSubs = useCallback(async () => {
    try {
      setSubs(await api.listPushSubscriptions());
      setSubsUnread(false);
    } catch {
      setSubsUnread(true);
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

  // The subscriptions live only while push is on: the daemon forgets them all when it turns off.
  useEffect(() => {
    if (!owns || !pushOn) return;
    void loadSubs();
  }, [owns, pushOn, loadSubs]);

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

  const copyLink = async (link: string) => {
    setLinkNote((await copyText(link)) ? s("phoneLinkCopied") : s("phoneLinkNotCopied"));
  };

  const notify = async (device: RemoteDeviceView) => {
    setBusyDevice(device.id);
    try {
      const answer = await api.notifyRemoteDevice(device.id, "ThinnyTT", s("phoneNotifyButton"));
      setNotifyNote(answer.sent > 0 ? s("phoneNotifySent", { name: device.name }) : s("phoneNotifyNone", { name: device.name }));
    } catch {
      setNotifyNote(s("phoneNotifyRefused"));
    } finally {
      setBusyDevice(null);
    }
  };

  const forgetSub = async (id: string) => {
    setBusySub(id);
    try {
      await api.forgetPushSubscription(id);
      setSubNote(s("pushSubsRemoveNote"));
      if (ownsSubs) void loadSubs();
    } catch {
      setSubNote(s("pushSubsUnread"));
    } finally {
      setBusySub(null);
    }
  };

  const testSub = async (id: string) => {
    setBusySub(id);
    try {
      setSubNote(testSentence(await api.testPushSubscription(id), s));
    } catch {
      setSubNote(s("pushSubsUnread"));
    } finally {
      setBusySub(null);
    }
  };

  const enabled = settings.remoteAccessEnabled === true;
  const devices = state?.devices ?? [];
  const linked = devices.filter((device) => !device.revokedAt);
  const revoked = devices.filter((device) => device.revokedAt);
  // The subscriptions shown: those the caller gave, or those the daemon answered. Nothing shows
  // while push is off: the daemon holds none then.
  const shownSubs = ownsSubs ? subs : givenSubs;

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
        checked={pushOn}
        onChange={(checked) => void change({ pushNotificationsEnabled: checked })}
      />
      {pushOn && ownsSubs && subsUnread && <SettingNote live>{s("pushSubsUnread")}</SettingNote>}
      {pushOn && shownSubs && shownSubs.length === 0 && <SettingNote>{s("pushSubsEmpty")}</SettingNote>}
      {pushOn && shownSubs && shownSubs.length > 0 && (
        <>
          <SettingList label={s("pushSubsLabel")}>
            {shownSubs.map((sub) => (
              <SettingItem key={sub.id} label={sub.device || sub.deviceId} description={sub.endpointHost || sub.id}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busySub === sub.id}
                  onClick={() => void testSub(sub.id)}
                >
                  {s("pushTestButton")}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busySub === sub.id}
                  onClick={() => void forgetSub(sub.id)}
                >
                  {s("pushSubsRemove")}
                </button>
              </SettingItem>
            ))}
          </SettingList>
          {subNote && <SettingNote live>{subNote}</SettingNote>}
        </>
      )}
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
          {state.pairing && state.pairingLink && (
            <>
              <SettingRow label={s("phoneQrLabel")} description={s("phoneQrDesc")}>
                <React.Suspense fallback={null}>
                  <QrCodeBoundary note={s("phoneQrUnavailable")}>
                    <QrCode value={state.pairingLink} label={s("phoneQrLabel")} />
                  </QrCodeBoundary>
                </React.Suspense>
              </SettingRow>
              <SettingRow label={s("phoneLinkCopy")} description={state.pairingLink}>
                <button type="button" className="btn btn-sm" onClick={() => void copyLink(state.pairingLink ?? "")}>
                  {s("phoneLinkCopy")}
                </button>
              </SettingRow>
              {linkNote && <SettingNote live>{linkNote}</SettingNote>}
            </>
          )}
          {linked.length === 0 ? (
            <SettingNote>{s("phoneDevicesEmpty")}</SettingNote>
          ) : (
            <SettingList label={s("phoneDevicesLabel")}>
              {linked.map((device) => (
                <SettingItem
                  key={device.id}
                  label={device.name}
                  description={
                    <>
                      {whenText(device, s, lang)}
                      {device.connected ? `, ${s("phoneDeviceLive")}` : ""}
                    </>
                  }
                >
                  {device.connected && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busyDevice === device.id}
                      onClick={() => void notify(device)}
                    >
                      {s("phoneNotifyButton")}
                    </button>
                  )}
                  <button type="button" className="btn btn-sm" onClick={() => void revoke(device.id)}>
                    {s("phoneRevoke")}
                  </button>
                </SettingItem>
              ))}
            </SettingList>
          )}
          {notifyNote && <SettingNote live>{notifyNote}</SettingNote>}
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
