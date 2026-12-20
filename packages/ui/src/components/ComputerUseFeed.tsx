import React, { useEffect, useRef, useState } from "react";
import type { ComputerUseStepEvent } from "@thinnytt/shared";
import { useT } from "../i18n";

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

export const ComputerUseFeed: React.FC<ComputerUseFeedProps> = ({
  steps,
  onClear,
}) => {
  const t = useT();
  const [expanded, setExpanded] = useState(true);
  const listRef = useRef<HTMLDivElement | null>(null);

  const runningStep = steps.find((s) => s.status === "running") ?? null;
  const latestStep = steps.length > 0 ? steps[steps.length - 1]! : null;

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
                {step.detail && (
                  <span className="cua-live-detail" title={step.detail}>
                    {step.detail}
                  </span>
                )}
                {step.error && (
                  <span className="cua-live-err" title={step.error}>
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
        </div>
      )}
    </section>
  );
};
