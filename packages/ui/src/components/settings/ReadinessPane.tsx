import React, { useEffect, useState, type ReactNode } from "react";
import {
  readinessSentence,
  readinessSettingsTab,
  readinessSettingsUrl,
  type ReadinessCheck,
  type ReadinessCheckId,
  type ReadinessCheckState,
  type ReadinessReport,
} from "@thinnytt/shared";
import { api, openSystemSettingsPage } from "../../api";
import { tr, useLang, type UiLang } from "../../i18n";
import { formatRelativeTime } from "../../projectUtils";
import { str, type SettingsStringKey } from "../../settingsStrings";
import { SettingGroup, SettingRow, useStr } from "./primitives";
import type { SettingsTab } from "./settingsNav";

/**
 * The page of readiness: the eight checks of the report of the daemon, the sentence of each
 * problem, and one button by problem that opens its fix. The same file holds the notice the two
 * consoles show at their top while a problem blocks the voice or Computer Use.
 *
 * The report arrives once through `GET /api/readiness`, then is kept current by the event
 * `readiness.updated` that App.tsx feeds into the store below (the only socket of the console),
 * and is read again every minute while a reader of it is mounted.
 */

/** How often a mounted reader reads the report again. */
const READINESS_REFRESH_MS = 60_000;

let currentReport: ReadinessReport | null = null;
const listeners = new Set<(report: ReadinessReport | null) => void>();

/** Feeds the store from the event `readiness.updated` (App.tsx, the only socket) or from a read. */
export function setReadinessReport(report: ReadinessReport | null): void {
  currentReport = report;
  for (const listener of listeners) listener(report);
}

function readReport(): void {
  // A daemon before this round has no route: the last report stands, without an error.
  void api.getReadiness().then(setReadinessReport, () => undefined);
}

/**
 * The report of readiness, or null before the first answer. Reads on mount, follows the event
 * `readiness.updated`, and reads again every 60 s while mounted.
 */
export function useReadiness(): ReadinessReport | null {
  const [report, setReport] = useState<ReadinessReport | null>(currentReport);
  useEffect(() => {
    const listener = (next: ReadinessReport | null) => setReport(next);
    listeners.add(listener);
    readReport();
    const timer = window.setInterval(readReport, READINESS_REFRESH_MS);
    return () => {
      listeners.delete(listener);
      window.clearInterval(timer);
    };
  }, []);
  return report;
}

/** The mark of the theme each state of a check wears: green when fine, red when a problem, grey when optional. */
const STATE_DOT: Record<ReadinessCheckState, string> = {
  ok: "dot-completed",
  problem: "dot-error",
  optional: "dot-signal-grey",
};

/** The name of each check, in the language of the console. */
const CHECK_NAME: Record<ReadinessCheckId, SettingsStringKey> = {
  screen_recording: "readinessCheckScreen",
  accessibility: "readinessCheckAccessibility",
  microphone: "readinessCheckMicrophone",
  speech_recognition: "readinessCheckSpeech",
  assistant_key: "readinessCheckAssistantKey",
  helper: "readinessCheckHelper",
  shell_link: "readinessCheckShellLink",
  way_to_talk: "readinessCheckWayToTalk",
};

/** The button of one problem: the page of System Settings through the shell, or the tab of the console. */
function fixButton(
  check: ReadinessCheck,
  lang: UiLang,
  onChangeTab?: (tab: SettingsTab) => void,
): ReactNode {
  if (readinessSettingsUrl(check.id)) {
    return (
      <button
        type="button"
        className="mini-btn"
        onClick={() => {
          openSystemSettingsPage(check.id);
        }}
      >
        {tr(lang, "readinessOpenSettings")}
      </button>
    );
  }
  const tab = readinessSettingsTab(check.id);
  if (tab) {
    return (
      <button
        type="button"
        className="mini-btn"
        onClick={() => {
          onChangeTab?.(tab);
        }}
      >
        {tr(lang, "open")}
      </button>
    );
  }
  return null;
}

export interface ReadinessPaneProps {
  /** Opens the tab of the console that fixes a problem which is not a page of System Settings. */
  onChangeTab?: (tab: SettingsTab) => void;
}

/** The page of readiness, as the settings draw a page: one group, one row by check. */
export const ReadinessPane: React.FC<ReadinessPaneProps> = ({ onChangeTab }) => {
  const lang = useLang();
  const s = useStr();
  const report = useReadiness();
  // Nothing is claimed before the daemon answered.
  if (!report) return null;
  const problems = report.checks.filter((check) => check.state === "problem");
  return (
    <>
      <SettingGroup title={s("tabReadiness")} hint={s("readinessHint")}>
        {report.checks.map((check) => (
          <SettingRow
            key={check.id}
            label={
              <span className="readiness-check">
                <i className={`dot ${STATE_DOT[check.state]}`} aria-hidden="true" />
                {str(lang, CHECK_NAME[check.id])}
              </span>
            }
            description={check.state === "problem" ? readinessSentence(check.id, lang) : undefined}
          >
            {check.state === "problem" ? fixButton(check, lang, onChangeTab) : null}
          </SettingRow>
        ))}
        {problems.length === 0 && <SettingRow label={s("readinessAllGood")} />}
      </SettingGroup>
      <p className="set-note">
        {str(lang, "readinessCheckedAt", { when: formatRelativeTime(report.checkedAt, lang) })}
      </p>
    </>
  );
};

/** The checks whose problem blocks the voice or Computer Use: the only ones a notice talks about. */
const BLOCKING: readonly ReadinessCheckId[] = [
  "microphone",
  "speech_recognition",
  "accessibility",
  "screen_recording",
  "helper",
];

/** The first check of the report whose problem blocks the voice or Computer Use, or null. */
export function firstBlockingProblem(report: ReadinessReport | null): ReadinessCheck | null {
  if (!report) return null;
  return (
    report.checks.find((check) => check.state === "problem" && BLOCKING.includes(check.id)) ?? null
  );
}

export interface ReadinessNoticeProps {
  lang: UiLang;
  /** Opens a page of the settings of the console: the page of readiness, or the tab of a fix. */
  onOpenSettingsTab?: (tab: SettingsTab) => void;
}

/** The notice of the two consoles, while a problem blocks the voice or Computer Use. */
export const ReadinessNotice: React.FC<ReadinessNoticeProps> = ({ lang, onOpenSettingsTab }) => {
  const problem = firstBlockingProblem(useReadiness());
  if (!problem) return null;
  const hasSystemPage = Boolean(readinessSettingsUrl(problem.id));
  const tab = readinessSettingsTab(problem.id);
  return (
    <div className="notice notice-warn" role="alert">
      <span>{readinessSentence(problem.id, lang)}</span>
      <button
        type="button"
        className="mini-btn"
        onClick={() => {
          if (hasSystemPage) {
            openSystemSettingsPage(problem.id);
            return;
          }
          if (tab) onOpenSettingsTab?.(tab);
        }}
      >
        {tr(lang, "readinessOpenSettings")}
      </button>
      <button type="button" className="mini-btn" onClick={() => onOpenSettingsTab?.("readiness")}>
        {tr(lang, "readinessSee")}
      </button>
    </div>
  );
};
