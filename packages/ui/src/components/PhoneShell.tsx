import React, { useState } from "react";
import type { SlimeStatePayload } from "@thinnytt/shared";
import { tr, type TKey, type UiLang } from "../i18n";
import { IconChevronLeft, IconClock, IconProgress, IconSettings } from "./Icons";
import { IconChat } from "./NodIcons";

/**
 * The shell of the console of a phone.
 *
 * One column: a head of 48 px (plus the safe area of a notch) that names the console and holds
 * the three marks of the state and the way into the settings; a body that scrolls, showing the
 * panel of the chosen tab, or the page the caller gives alone over the three panels; a foot of
 * 56 px of tabs (plus the safe area of the home indicator). The measures and the tones are read
 * from the tokens of the console in phone.css, under a media query of its own, so the console of
 * the Mac never changes by one pixel.
 */

/** The three tabs of the foot, in the order they are drawn. */
export type PhoneTab = "assistant" | "sessions" | "tasks";

export interface PhoneShellProps {
  /** The name drawn in the head: the console, or the page shown alone. */
  title: string;
  /** The state of the console: the three marks of the head read their counts here. */
  slimeState: SlimeStatePayload;
  /** The panel of the Assistant tab. */
  assistant: React.ReactNode;
  /** The panel of the Sessions tab. */
  sessions: React.ReactNode;
  /** The panel of the Tasks tab. */
  tasks: React.ReactNode;
  /** The column of the settings, shown alone by the button of the head. */
  settings: React.ReactNode;
  /** Called when the button of the head opens the settings. */
  onOpenSettings?: () => void;
  /** A page shown alone over the three panels (a session, a task, ...). */
  page?: React.ReactNode;
  /** Called by the back control of the head while the page given is shown. */
  onClosePage?: () => void;
  /** What the back control returns to, said after its word ("Retour : Delta"). */
  backLabel?: string;
  /** The display language of the interface. */
  lang: UiLang;
}

/** The word of each tab, and its icon: the same figures the source list of the Mac uses. */
const TABS: ReadonlyArray<readonly [tab: PhoneTab, word: TKey]> = [
  ["assistant", "assistant"],
  ["sessions", "sessions"],
  ["tasks", "tasks"],
];

const TAB_ICONS: Record<PhoneTab, React.FC<{ size?: number }>> = {
  assistant: IconChat,
  sessions: IconProgress,
  tasks: IconClock,
};

/** One mark of the head: the state, its count, and the word a reader says. */
interface HeadMark {
  cls: string;
  count: number;
  label: string;
  /** True when the count asks for the owner: its figure reads in the red text tone. */
  attention?: boolean;
}

export const PhoneShell: React.FC<PhoneShellProps> = ({
  title,
  slimeState,
  assistant,
  sessions,
  tasks,
  settings,
  onOpenSettings,
  page,
  onClosePage,
  backLabel,
  lang,
}) => {
  const t = (key: TKey, vars?: Record<string, string | number>): string => tr(lang, key, vars);
  const [tab, setTab] = useState<PhoneTab>("assistant");
  const [settingsOpen, setSettingsOpen] = useState(false);

  // A page given by the caller takes the body alone; the settings of the head come under it.
  // Both are shown without the tab bar: the foot would point at panels that are not drawn.
  const pageOpen = page != null;
  const settingsShown = settingsOpen && !pageOpen;
  const alone = pageOpen || settingsShown;

  const panel = tab === "assistant" ? assistant : tab === "sessions" ? sessions : tasks;

  const marks: ReadonlyArray<HeadMark> = [
    {
      cls: "is-running",
      count: slimeState.runningCount,
      label: t("phoneMarkRunning", { n: slimeState.runningCount }),
    },
    {
      cls: "is-waiting",
      count: slimeState.pendingApprovalCount,
      label: t("phoneMarkWaiting", { n: slimeState.pendingApprovalCount }),
      attention: slimeState.pendingApprovalCount > 0,
    },
    {
      cls: "is-failed",
      count: slimeState.errorCount,
      label: t("phoneMarkFailed", { n: slimeState.errorCount }),
    },
  ];

  return (
    <div className="phone-shell">
      <header className="phone-head">
        {alone && (
          <button
            type="button"
            className="phone-head-btn phone-back"
            aria-label={backLabel ?? t("back")}
            onClick={() => {
              if (pageOpen) onClosePage?.();
              else setSettingsOpen(false);
            }}
          >
            <IconChevronLeft size={16} />
            <span>{t("back")}</span>
          </button>
        )}
        <h1 className="phone-title" title={title}>
          {title}
        </h1>
        <div className="phone-marks">
          {marks.map((mark) => (
            <span
              key={mark.cls}
              role="img"
              aria-label={mark.label}
              className={`phone-mark${mark.count === 0 ? " is-zero" : ""}${mark.attention ? " is-attention" : ""}`}
            >
              <i className={`phone-mark-dot ${mark.cls}`} aria-hidden="true" />
              <span className="phone-mark-count">{mark.count}</span>
            </span>
          ))}
        </div>
        {/* The count that asks for the owner is said when it appears or changes, politely, and
           stays silent while nothing waits; the whole bar never speaks */}
        <span className="vh" role="status">
          {slimeState.pendingApprovalCount > 0
            ? t("phoneMarkWaiting", { n: slimeState.pendingApprovalCount })
            : ""}
        </span>
        <button
          type="button"
          className="phone-head-btn phone-settings-btn"
          aria-label={t("settings")}
          title={t("settings")}
          onClick={() => {
            setSettingsOpen(true);
            onOpenSettings?.();
          }}
        >
          <IconSettings size={16} />
        </button>
      </header>

      <div className="phone-body">
        {pageOpen ? (
          <div className="phone-page">{page}</div>
        ) : settingsShown ? (
          <div className="phone-page">{settings}</div>
        ) : (
          <div
            className="phone-panel"
            role="tabpanel"
            id="phone-panel"
            aria-labelledby={`phone-tab-${tab}`}
          >
            {panel}
          </div>
        )}
      </div>

      {!alone && (
        <nav className="phone-foot" role="tablist" aria-label={t("phoneNavLabel")}>
          {TABS.map(([tabId, word]) => {
            const TabIcon = TAB_ICONS[tabId];
            const waiting = tabId === "sessions" ? slimeState.pendingApprovalCount : 0;
            return (
              <button
                key={tabId}
                type="button"
                role="tab"
                id={`phone-tab-${tabId}`}
                data-tab={tabId}
                aria-selected={tab === tabId}
                aria-controls="phone-panel"
                // The badge is a figure for the eye; the reader reads the count in the name of
                // the tab, as the console says a count in the row it belongs to.
                aria-label={waiting > 0 ? `${t(word)}, ${t("phoneMarkWaiting", { n: waiting })}` : undefined}
                className={`phone-tab${tab === tabId ? " is-on" : ""}`}
                onClick={() => setTab(tabId)}
              >
                <TabIcon size={16} />
                <span className="phone-tab-word">{t(word)}</span>
                {/* The mark of the tab chosen, beside the hue: a short bar under the word */}
                {tab === tabId && <i className="phone-tab-bar" aria-hidden="true" />}
                {waiting > 0 && (
                  <span className="phone-tab-badge" aria-hidden="true">
                    {waiting}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
};
