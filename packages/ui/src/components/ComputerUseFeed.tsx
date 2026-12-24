import React, { useEffect, useRef, useState } from "react";
import type { ComputerUseStepEvent } from "@thinnytt/shared";
import { useT } from "../i18n";
import { api } from "../api";
import { batchStillRunning, stoppedRunLine } from "../stoppedRun";
import type { SettingsStringKey } from "../settingsStrings";
import { useStr } from "./settings/primitives";

export interface ComputerUseFeedProps {
  steps: ComputerUseStepEvent[];
  onClear: () => void | Promise<void>;
}

function formatStepTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function stepDotClass(status: ComputerUseStepEvent["status"]): string {
  if (status === "running") return "dot dot-running";
  if (status === "error") return "dot dot-error";
  return "dot dot-completed";
}

/** What one click on the stop button does to the feed, as the answer of the daemon arrives. */
export interface StopBatchHooks {
  /** The request is sent: the button stops being usable. */
  begin: () => void;
  /** The daemon kept the stop: no line, the events of the daemon will say it. */
  kept: () => void;
  /** The daemon had nothing left to stop: the feed says so. */
  refused: () => void;
  /** The daemon did not answer: the feed says why it could not. */
  failed: (detail: string) => void;
  /** The answer arrived, kept or not: the button is usable again. */
  settle: () => void;
}

/** One click on the stop button: the answer of the daemon turns into the hooks the feed draws. */
export function requestStopBatch(cancel: () => Promise<{ cancelled: boolean }>, hooks: StopBatchHooks): void {
  hooks.begin();
  cancel()
    .then((res) => {
      if (res.cancelled) hooks.kept();
      else hooks.refused();
    })
    .catch((error: unknown) => {
      const detail = error instanceof Error && error.message ? error.message : String(error);
      hooks.failed(detail);
    })
    .finally(() => hooks.settle());
}

/** The stop button: drawn while a batch runs, disabled while its stop is in flight. A shell that reads another dictionary hands its own word. */
export const ComputerUseStopButton: React.FC<{
  batchRunning: boolean;
  stopping: boolean;
  onStop: () => void;
  /** The word of the button; by default, the one of the settings dictionary. */
  label?: string;
}> = ({ batchRunning, stopping, onStop, label }) => {
  const s = useStr();
  if (!batchRunning) return null;
  return (
    <button type="button" className="btn btn-sm" disabled={stopping} onClick={onStop}>
      {label ?? s("computerUseStop")}
    </button>
  );
};

/** The line of a stop that did not go through, at the end of the rows. Null draws nothing. */
export const ComputerUseStopNote: React.FC<{ note: string | null }> = ({ note }) => {
  if (!note) return null;
  return (
    <div className="cua-live-row is-error">
      <span className="cua-live-err">{note}</span>
    </div>
  );
};

/**
 * Why a run stopped on purpose, said in the language of the console: the short line the feed
 * draws where a failure would go. Null for a step that did not stop: an ordinary failure keeps
 * the text of the daemon as it is. One logic with the live line, in stoppedRun.ts.
 */
export function stoppedStepLine(
  stoppedStep: ComputerUseStepEvent,
  s: (key: SettingsStringKey, vars?: Record<string, string | number>) => string,
): string | null {
  return stoppedRunLine(stoppedStep.stopped, stoppedStep.handover, s);
}

export const ComputerUseFeed: React.FC<ComputerUseFeedProps> = ({
  steps,
  onClear,
}) => {
  const t = useT();
  const s = useStr();
  const [expanded, setExpanded] = useState(true);
  const listRef = useRef<HTMLDivElement | null>(null);
  // The stop of the batch: the request waits for its answer, and the button stays drawn meanwhile.
  const [stopping, setStopping] = useState(false);
  // What the daemon answered when the stop did not go through.
  const [stopNote, setStopNote] = useState<string | null>(null);

  const runningStep = steps.find((step) => step.status === "running") ?? null;
  // The same rule of two minutes as the live line, over every step: a stale running step left
  // by a hung batch must not hide the button of a batch that runs after it. The first running
  // step keeps the head label alone.
  const batchRunning = steps.some((step) => batchStillRunning(step, Date.now()));
  const latestStep = steps.length > 0 ? steps[steps.length - 1]! : null;

  const stopBatch = () => {
    if (stopping) return;
    requestStopBatch(() => api.cancelComputerUse(), {
      begin: () => {
        setStopping(true);
        setStopNote(null);
      },
      // A stop the daemon kept needs no line: the batch answers by itself, through the
      // events of the daemon, with the step that says why the run ended.
      kept: () => undefined,
      refused: () => setStopNote(s("computerUseStopRefused")),
      failed: (detail) => setStopNote(s("computerUseStopFailed", { detail })),
      settle: () => setStopping(false),
    });
  };

  // The note of a stop lives while the batch it tried to stop does: a new step running, none
  // running any more, or a new batch starting wipes it.
  const runningId = runningStep?.id ?? null;
  useEffect(() => {
    setStopNote(null);
  }, [runningId]);

  useEffect(() => {
    if (runningStep) {
      setExpanded(true);
    }
  }, [runningStep?.id]);

  useEffect(() => {
    if (expanded && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [steps.length, expanded]);

  if (steps.length === 0) {
    return null;
  }

  const recentSteps = steps.slice(-16);

  return (
    <section className="cua-live" aria-label={t("cuaLiveTitle")}>
      <div className="cua-live-head">
        <div className="cua-live-summary">
          <i
            className={stepDotClass(runningStep ? "running" : latestStep?.status ?? "ok")}
            aria-hidden="true"
          />
          <strong className="cua-live-title">{t("cuaLiveTitle")}</strong>
          <span className="cua-live-meta">
            {runningStep
              ? `${runningStep.stepIndex && runningStep.stepTotal ? `${runningStep.stepIndex}/${runningStep.stepTotal} - ` : ""}${runningStep.label}`
              : t(steps.length === 1 ? "cuaStepsCountOne" : "cuaStepsCountMany", { n: steps.length })}
          </span>
        </div>

        <div className="cua-live-actions">
          <ComputerUseStopButton batchRunning={batchRunning} stopping={stopping} onStop={stopBatch} />
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? t("cuaCollapse") : t("cuaExpand")}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              void onClear();
            }}
          >
            {t("cuaClear")}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="cua-live-list" ref={listRef}>
          {recentSteps.map((step) => {
            const stepTag =
              step.stepIndex && step.stepTotal
                ? `${step.stepIndex}/${step.stepTotal}`
                : null;
            // A run that stopped on purpose says why in the words of the console, and the text
            // written for the model keeps under the line, as a detail.
            const stoppedLine = stoppedStepLine(step, s);
            return (
              <div
                key={step.id}
                className={`cua-live-row ${step.status === "running" ? "is-running" : step.status === "error" ? "is-error" : ""}`}
              >
                <i className={stepDotClass(step.status)} aria-hidden="true" />
                <span className="cua-live-time">{formatStepTime(step.updatedAt)}</span>
                {stepTag && <span className="cua-live-idx">{stepTag}</span>}
                <span className="cua-live-label" title={step.detail || step.label}>
                  {step.label}
                </span>
                {/* A step of a mode that does not act says so; a step judged risky wears the pill (D16, D21) */}
                {step.mode && step.mode !== "live" && (
                  <span className="nod-live-step-mode">
                    {s(step.mode === "dry_run" ? "computerUseModeDryRun" : "computerUseModeGuide")}
                  </span>
                )}
                {step.risk?.answer === true && <span className="risk-pill">{s("computerUseRisky")}</span>}
                {step.detail && (
                  <span className="cua-live-detail" title={step.detail}>
                    {step.detail}
                  </span>
                )}
                {step.error && !stoppedLine && (
                  <span className="cua-live-err" title={step.error}>
                    {step.error}
                  </span>
                )}
                {stoppedLine && (
                  <span className="cua-live-err" title={stoppedLine}>
                    {stoppedLine}
                  </span>
                )}
                {stoppedLine && step.error && (
                  <span className="cua-live-detail" title={step.error}>
                    {step.error}
                  </span>
                )}
                <span className="cua-live-dur">
                  {step.status === "running"
                    ? t("cuaRunning")
                    : typeof step.durationMs === "number"
                      ? `${step.durationMs} ms`
                      : t("actionOk")}
                </span>
              </div>
            );
          })}
          <ComputerUseStopNote note={stopNote} />
        </div>
      )}
    </section>
  );
};
