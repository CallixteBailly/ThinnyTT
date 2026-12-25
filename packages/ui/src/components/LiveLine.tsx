import React, { useEffect, useRef, useState } from "react";
import { plainExcerpt, type ComputerUseMode, type ComputerUseStepEvent, type AssistantMission } from "@thinnytt/shared";
import { api, type UiSession } from "../api";
import type { UiLang } from "../i18n";
import { LIVE_PHRASES, ntr, type NodKey } from "../nodStrings";
import { sessionSummaryLine } from "../projectUtils";
import {
  STOPPED_RUN_VISIBLE_MS,
  batchStillRunning,
  stoppedRunLine,
  type StoppedRunTranslate,
} from "../stoppedRun";
import { ComputerUseStopButton, requestStopBatch } from "./ComputerUseFeed";
import { IconChevron } from "./Icons";

export interface LiveLineProps {
  active: boolean;
  lang: UiLang;
  sending: boolean;
  runningSessions: readonly UiSession[];
  activeMissions: readonly AssistantMission[];
  computerUseSteps: readonly ComputerUseStepEvent[];
  onOpenSession?: (sessionId: string) => void;
  /** The clock of the test: how fresh a stop is, seen from this instant. */
  now?: number;
}

const ROTATE_MS = 3500;

/** The word a step of a mode that does not act wears on the line (D21). */
const STEP_MODE_WORDS: Partial<Record<ComputerUseMode, NodKey>> = {
  dry_run: "liveModeDryRun",
  guide: "liveModeGuide",
};

/** What a step of Computer Use shows as its detail on the line: why it stopped, its error, or what it did. */
export function liveStepDetail(step: ComputerUseStepEvent, t: StoppedRunTranslate): string {
  return stoppedRunLine(step.stopped, step.handover, t) ?? (step.error ?? (step.detail || step.action));
}

/**
 * Playful live status line inspired by Nod's LiveLine: rotates friendly status phrases
 * while surfacing the real current activity step and an expandable trace of live work.
 * A batch of Computer Use wakes it on its own, and a run that stopped keeps the line
 * on its stopped line for nine seconds, so that the stop can be read.
 */
export const LiveLine: React.FC<LiveLineProps> = ({
  active,
  lang,
  sending,
  runningSessions,
  activeMissions,
  computerUseSteps,
  onOpenSession,
  now: nowProp,
}) => {
  const t: StoppedRunTranslate = (key: NodKey, vars?: Record<string, string | number>) => ntr(lang, key, vars);
  const now = nowProp ?? Date.now();

  // A batch runs, and a stop stays readable for its nine seconds. A running step older than
  // two minutes no longer counts: the daemon is gone, or a helper call hangs.
  const batchRunning = computerUseSteps.some((step) => batchStillRunning(step, now));
  const stoppedSteps = computerUseSteps.filter((step) => step.stopped);
  const lastStopped = stoppedSteps.length > 0 ? stoppedSteps[stoppedSteps.length - 1]! : null;
  const lastStopAt = lastStopped ? Date.parse(lastStopped.updatedAt) : null;
  const stopFresh =
    lastStopAt !== null && Number.isFinite(lastStopAt) && now - lastStopAt < STOPPED_RUN_VISIBLE_MS;
  const visible = active || batchRunning || stopFresh;

  const [phraseIdx, setPhraseIdx] = useState(0);
  // A batch or a stop opens the steps at once: the stop can be read without a click. The
  // initial state answers the mount; the effect answers a batch or a stop that arrives on a
  // line already mounted. A collapse of the owner holds until a stop or a batch changes:
  // the effect reads the timestamp and the batch of the latest stop, so a second stop inside
  // the nine seconds reopens the steps, on the line of the new stop.
  const [expanded, setExpanded] = useState(batchRunning || stopFresh);
  const lastStopBatchId = lastStopped?.batchId ?? null;
  useEffect(() => {
    if (batchRunning || stopFresh) {
      setExpanded(true);
    }
  }, [batchRunning, stopFresh, lastStopAt, lastStopBatchId]);
  // The stop of the batch: the request waits for its answer, and the button stays drawn meanwhile.
  const [stopping, setStopping] = useState(false);
  // What the daemon answered when the stop did not go through.
  const [stopNote, setStopNote] = useState<string | null>(null);
  // Re-renders once the nine seconds of a stop are over, so the line can go back to sleep.
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!visible) {
      setPhraseIdx(0);
      return;
    }
    const timer = window.setInterval(() => {
      setPhraseIdx((idx) => (idx + 1) % LIVE_PHRASES[lang].length);
    }, ROTATE_MS);
    return () => window.clearInterval(timer);
  }, [visible, lang]);

  useEffect(() => {
    if (!stopFresh || lastStopAt === null) return;
    // The wait reads the same clock as the freshness, and when it fires while the stop is
    // still fresh, it schedules again: a clock ahead of the console never freezes the line.
    const wait = Math.max(STOPPED_RUN_VISIBLE_MS - (now - lastStopAt) + 250, 250);
    const timer = window.setTimeout(() => setTick((v) => v + 1), wait);
    return () => window.clearTimeout(timer);
  }, [stopFresh, lastStopAt, now, tick]);

  // The note of a stop does not outlive its batch, as in the feed: a new running step, none
  // running any more, or a new batch starting wipes it.
  const runningId = computerUseSteps.find((step) => step.status === "running")?.id ?? null;
  const runningIdAtClick = useRef<string | null>(null);
  const runningIdNow = useRef<string | null>(runningId);
  runningIdNow.current = runningId;
  useEffect(() => {
    setStopNote(null);
  }, [runningId]);

  const stopBatch = () => {
    if (stopping) return;
    runningIdAtClick.current = runningId;
    requestStopBatch(() => api.cancelComputerUse(), {
      begin: () => {
        setStopping(true);
        setStopNote(null);
      },
      // A stop the daemon kept needs no line: the events of the daemon will say it.
      kept: () => undefined,
      // An answer that arrives after the batch ended says nothing: the line would carry a
      // note under a run that is over.
      refused: () => {
        if (runningIdAtClick.current === runningIdNow.current) setStopNote(ntr(lang, "liveStopRefused"));
      },
      failed: (detail) => {
        if (runningIdAtClick.current === runningIdNow.current) setStopNote(ntr(lang, "liveStopFailed", { detail }));
      },
      settle: () => setStopping(false),
    });
  };

  if (!visible) return null;

  const phrases = LIVE_PHRASES[lang];
  const currentPhrase = phrases[phraseIdx % phrases.length] ?? phrases[0]!;

  const items: Array<{
    id: string;
    label: string;
    detail: string;
    sessionId?: string;
    modeWord: string | null;
    risky: boolean;
  }> = [];
  for (const session of runningSessions.slice(0, 4)) {
    items.push({
      id: `s-${session.id}`,
      label: plainExcerpt(session.title || session.projectName),
      detail: plainExcerpt(session.progressText ?? "") || sessionSummaryLine(session, lang) || (lang === "fr" ? "En cours" : "Working"),
      sessionId: session.id,
      modeWord: null,
      risky: false,
    });
  }
  for (const mission of activeMissions.slice(0, 2)) {
    const runningStep = mission.steps.find((st) => st.status === "running");
    items.push({
      id: `m-${mission.id}`,
      label: mission.goal,
      detail: runningStep ? runningStep.title : mission.summary,
      sessionId: runningStep?.sessionId ?? undefined,
      modeWord: null,
      risky: false,
    });
  }
  for (const step of computerUseSteps.slice(-3).reverse()) {
    const modeKey = step.mode && step.mode !== "live" ? STEP_MODE_WORDS[step.mode] : undefined;
    items.push({
      id: `c-${step.id}`,
      label: step.label,
      detail: liveStepDetail(step, t),
      modeWord: modeKey ? ntr(lang, modeKey) : null,
      risky: step.risk?.answer === true,
    });
  }

  // A stop just happened: its line takes the place of the rotating phrase, for its nine seconds.
  const stoppedLine = lastStopped ? stoppedRunLine(lastStopped.stopped, lastStopped.handover, t) : null;
  const headline =
    stopFresh && stoppedLine
      ? stoppedLine
      : sending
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
        <ComputerUseStopButton
          batchRunning={batchRunning}
          stopping={stopping}
          onStop={stopBatch}
          label={ntr(lang, "liveStop")}
        />
      </div>

      {stopNote && (
        <div className="nod-live-step-detail" role="status">
          {stopNote}
        </div>
      )}

      {expanded && items.length > 0 && (
        <ul className="nod-live-steps">
          {items.map((item) => (
            <li key={item.id} className="nod-live-step">
              <span className="nod-live-step-label">{item.label}</span>
              {item.modeWord && <span className="nod-live-step-mode">{item.modeWord}</span>}
              {item.risky && <span className="risk-pill">{ntr(lang, "liveRisky")}</span>}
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
