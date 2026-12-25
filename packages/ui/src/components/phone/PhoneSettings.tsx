import React, { useEffect, useState } from "react";
import { isPairedPhone } from "../../api";
import { useT, type TKey } from "../../i18n";
import {
  PushSubscribeError,
  pushBase,
  pushPublicKey,
  pushState,
  pushToken,
  subscribeToPush,
  unsubscribeFromPush,
  type PushState,
} from "../../push-client";
import { IconChevron } from "../Icons";

/**
 * The page Réglages of the console of a phone: the column of the settings of the console, on its
 * own, under a heading and its hint, then the row Notifications (where the push messages of this
 * phone stand), then a way into the views of the console that the three tabs do not hold (the
 * report of the usage, today). The way back is the control of the head, drawn by the shell while
 * the page is shown.
 */

/** The word of each push state: one sentence, and at most one action beside it. */
const SENTENCE: Record<PushState, TKey> = {
  unsupported: "pushStateUnsupported",
  insecure: "pushStateInsecure",
  denied: "pushStateDenied",
  off: "pushStateOff",
  off_for_the_phone: "pushStateOffPhone",
  on: "pushStateOn",
};

export interface PhoneSettingsProps {
  /** The column of the settings, as the App builds it for the shells of the Mac. */
  children: React.ReactNode;
  /** Opens the report of the usage as a page of the phone. No row without it. */
  onOpenUsage?: () => void;
  /**
   * The push state shown as it is, when the caller already read it (the first paint of a test).
   * Absent: the row reads the phone itself, and a paired phone alone shows the row: the console
   * of this Mac holds no subscription and registers no worker.
   */
  push?: PushState;
  /** True when the daemon did not answer: the row says so and offers nothing. */
  pushUnread?: boolean;
  /** True when the browser refused the subscription: the row names the browser, not the daemon. */
  pushBrowserRefused?: boolean;
  /** Given, the action of the row calls these instead of the client (a test holds the count). */
  onPushTurnOn?: () => void;
  onPushTurnOff?: () => void;
}

/** The row Notifications: one sentence on where the push stands, and the one action that fits. */
const PhonePushRow: React.FC<{
  given?: PushState;
  givenUnread?: boolean;
  givenBrowserRefused?: boolean;
  onTurnOn?: () => void;
  onTurnOff?: () => void;
}> = ({ given, givenUnread, givenBrowserRefused, onTurnOn, onTurnOff }) => {
  const t = useT();
  const [state, setState] = useState<PushState | null>(given ?? null);
  const [unread, setUnread] = useState(givenUnread === true);
  const [browserRefused, setBrowserRefused] = useState(givenBrowserRefused === true);
  const [busy, setBusy] = useState(false);
  // A state handed to the row is the truth it shows: it reads the phone only when none was given.
  const reads = given === undefined;

  useEffect(() => {
    if (!reads) return;
    let alive = true;
    void pushState()
      .then((next) => {
        if (!alive) return;
        setUnread(false);
        setState(next);
      })
      .catch(() => {
        if (alive) setUnread(true);
      });
    return () => {
      alive = false;
    };
  }, [reads]);

  const turnOn = async () => {
    if (onTurnOn) {
      onTurnOn();
      return;
    }
    setBusy(true);
    try {
      const publicKey = await pushPublicKey();
      if (!publicKey) {
        // Push is off on the Mac: the row says it, and no key is asked for.
        setUnread(false);
        setState("off");
        return;
      }
      setUnread(false);
      setState(await subscribeToPush(pushBase(), pushToken(), publicKey));
    } catch (err) {
      if (err instanceof PushSubscribeError && err.side === "browser") {
        // A private window, a worker that never came: the browser is named, not the daemon.
        setUnread(false);
        setBrowserRefused(true);
      } else {
        setUnread(true);
      }
    } finally {
      setBusy(false);
    }
  };

  const turnOff = async () => {
    if (onTurnOff) {
      onTurnOff();
      return;
    }
    setBusy(true);
    try {
      await unsubscribeFromPush();
      setUnread(false);
      setState(await pushState());
    } catch {
      setUnread(true);
    } finally {
      setBusy(false);
    }
  };

  const sentence = browserRefused
    ? t("pushBrowserRefused")
    : unread || state === null
      ? t("pushUnread")
      : t(SENTENCE[state]);
  // The one action the state allows: subscribe while the phone is not, unsubscribe while it is.
  // The other answers are fixed elsewhere (the browser, the address, the Mac, a daemon that did
  // not answer): no button here.
  const action =
    browserRefused || unread || state === null
      ? null
      : state === "off_for_the_phone"
        ? "on"
        : state === "on"
          ? "off"
          : null;

  return (
    <div className="phone-more">
      <h3 className="phone-more-title">{t("pushRowTitle")}</h3>
      <ul className="phone-list">
        <li className="phone-row phone-push-row">
          <div className="phone-row-main is-static">
            <span className="phone-row-text">
              <span className="phone-row-title">{sentence}</span>
            </span>
            {action && (
              <button
                type="button"
                className="btn btn-go btn-sm"
                disabled={busy}
                onClick={() => void (action === "on" ? turnOn() : turnOff())}
              >
                {action === "on" ? t("pushTurnOn") : t("pushTurnOff")}
              </button>
            )}
          </div>
        </li>
      </ul>
    </div>
  );
};

export const PhoneSettings: React.FC<PhoneSettingsProps> = ({
  children,
  onOpenUsage,
  push,
  pushUnread,
  pushBrowserRefused,
  onPushTurnOn,
  onPushTurnOff,
}) => {
  const t = useT();
  const rowShown = push !== undefined || pushUnread === true || isPairedPhone();
  return (
    <div className="phone-settings">
      <h2 className="phone-page-title">{t("settings")}</h2>
      <p className="phone-page-hint">{t("settingsApplyAtOnce")}</p>
      {children}
      {rowShown && (
        <PhonePushRow
          given={push}
          givenUnread={pushUnread}
          givenBrowserRefused={pushBrowserRefused}
          onTurnOn={onPushTurnOn}
          onTurnOff={onPushTurnOff}
        />
      )}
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
