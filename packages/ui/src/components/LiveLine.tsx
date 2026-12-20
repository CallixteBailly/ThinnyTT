import React, { useEffect, useState } from "react";
import { plainExcerpt, type ComputerUseStepEvent, type JarvisMission } from "@thinnytt/shared";
import type { UiSession } from "../api";
import type { UiLang } from "../i18n";
import { LIVE_PHRASES, ntr } from "../nodStrings";
import { sessionSummaryLine } from "../projectUtils";
import { IconChevron } from "./Icons";

export interface LiveLineProps {
  active: boolean;
  lang: UiLang;
  sending: boolean;
  runningSessions: readonly UiSession[];
  activeMissions: readonly JarvisMission[];
  computerUseSteps: readonly ComputerUseStepEvent[];
  onOpenSession?: (sessionId: string) => void;
}

const ROTATE_MS = 3500;

/**
 * Playful live status line inspired by Nod's LiveLine: rotates friendly status phrases
 * while surfacing the real current activity step and an expandable trace of live work.
 */
export const LiveLine: React.FC<LiveLineProps> = ({
  active,
  lang,
  sending,
  runningSessions,
  activeMissions,
  computerUseSteps,
  onOpenSession,
}) => {
  const [phraseIdx, setPhraseIdx] = useState(0);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!active) {
      setPhraseIdx(0);
      return;
    }
    const timer = window.setInterval(() => {
      setPhraseIdx((idx) => (idx + 1) % LIVE_PHRASES[lang].length);
    }, ROTATE_MS);
    return () => window.clearInterval(timer);
  }, [active, lang]);

  if (!active) return null;

  const phrases = LIVE_PHRASES[lang];
  const currentPhrase = phrases[phraseIdx % phrases.length] ?? phrases[0]!;

  const items: Array<{ id: string; label: string; detail: string; sessionId?: string }> = [];
  for (const session of runningSessions.slice(0, 4)) {
    items.push({
      id: `s-${session.id}`,
      label: plainExcerpt(session.title || session.projectName),
      detail: plainExcerpt(session.progressText ?? "") || sessionSummaryLine(session, lang) || (lang === "fr" ? "En cours" : "Working"),
      sessionId: session.id,
    });
  }
  for (const mission of activeMissions.slice(0, 2)) {
    const runningStep = mission.steps.find((st) => st.status === "running");
    items.push({
      id: `m-${mission.id}`,
      label: mission.goal,
      detail: runningStep ? runningStep.title : mission.summary,
      sessionId: runningStep?.sessionId ?? undefined,
    });
  }
  for (const step of computerUseSteps.slice(-3).reverse()) {
    items.push({
      id: `c-${step.id}`,
      label: step.label,
      detail: step.detail || step.action,
    });
  }

  const headline = sending
    ? currentPhrase
    : items[0]
      ? `${currentPhrase} ${items[0].detail}`
      : currentPhrase;

  return (
    <div className="nod-live" role="status" aria-live="polite">
      <div className="nod-live-row">
        <i className="dot dot-running" aria-hidden="true" />
        <span className="nod-live-text">{headline}</span>
        {items.length > 0 && (
          <button
            type="button"
            className="nod-live-toggle"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
          >
            <span>{ntr(lang, expanded ? "liveDetailsHide" : "liveDetailsShow")}</span>
            <IconChevron size={12} open={expanded} />
          </button>
        )}
      </div>

      {expanded && items.length > 0 && (
        <ul className="nod-live-steps">
          {items.map((item) => (
            <li key={item.id} className="nod-live-step">
              <span className="nod-live-step-label">{item.label}</span>
              <span className="nod-live-step-detail">{item.detail}</span>
              {item.sessionId && onOpenSession && (
                <button
                  type="button"
                  className="mini-btn"
                  onClick={() => onOpenSession(item.sessionId!)}
                >
                  {ntr(lang, "taskStackOpen")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
