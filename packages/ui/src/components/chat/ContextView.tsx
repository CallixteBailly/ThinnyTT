import React, { useState } from "react";
import type { SessionGoal, SessionGoalInput, SessionGoalPhase, SessionUsageSummary } from "@thinnytt/shared";
import type { UiSession } from "../../api";
import { useLang, useT, type TKey } from "../../i18n";
import { defaultGoalLimits, goalFields, goalFromFields, type GoalDefaults } from "../../goalForm";
import { GoalFields } from "../GoalFields";
import { PathText } from "../PathText";
import { CopyButton } from "./MessageActions";

export interface ContextViewProps {
  session: UiSession;
  goal: SessionGoal | null;
  usage: SessionUsageSummary;
  gitBranch: string | null;
  /** True while one of the objective actions is on its way. */
  busy?: boolean;
  goalDefaults?: GoalDefaults;
  onSetGoal: (goal: SessionGoalInput) => boolean | void | Promise<boolean | void>;
  onPauseGoal: () => void | Promise<void>;
  onResumeGoal: () => void | Promise<void>;
  onCompleteGoal: () => void | Promise<void>;
  /** Raises the round limit by ten, for an objective blocked at the limit. */
  onMoreRounds: () => void | Promise<void>;
  onDeleteGoal: () => void | Promise<void>;
}

const PHASE_CLASS: Record<SessionGoalPhase, string> = {
  active: "t-running",
  paused: "t-idle",
  blocked: "t-error",
  complete: "t-completed",
};

const PHASE_KEYS: Record<SessionGoalPhase, TKey> = {
  active: "goalPhaseActive",
  paused: "goalPhasePaused",
  blocked: "goalPhaseBlocked",
  complete: "goalPhaseComplete",
};

function localeOf(lang: string): string {
  return lang === "fr" ? "fr-FR" : "en-GB";
}

/** A token count as the interface shows it: thousands separated, never a float. */
export function formatTokens(count: number, lang: string): string {
  return Math.round(count).toLocaleString(localeOf(lang));
}

/** A cost in dollars with the precision its size calls for; null when the agent gave none. */
export function formatCost(costUsd: number | null, lang: string): string | null {
  if (costUsd === null || !Number.isFinite(costUsd)) return null;
  // Two decimals; under ten cents up to four, for the fractions of a cent a turn costs, and
  // never a trailing zero: a fifth of a cent reads $0,0123, five cents read $0,05.
  const digits = costUsd !== 0 && Math.abs(costUsd) < 0.1 ? 4 : 2;
  return `$${costUsd.toLocaleString(localeOf(lang), {
    minimumFractionDigits: 2,
    maximumFractionDigits: digits,
  })}`;
}

/** The objective of a session and what its turns consumed. */
export const ContextView: React.FC<ContextViewProps> = ({
  session,
  goal,
  usage,
  gitBranch,
  busy = false,
  goalDefaults = defaultGoalLimits,
  onSetGoal,
  onPauseGoal,
  onResumeGoal,
  onCompleteGoal,
  onMoreRounds,
  onDeleteGoal,
}) => {
  const t = useT();
  const lang = useLang();
  const [draft, setDraft] = useState("");
  const [fields, setFields] = useState(() => goalFields());
  const hasUsage = usage.turns > 0;
  const cost = formatCost(usage.costUsd, lang);
  const canSubmit = draft.trim().length > 0 && !busy;
  const blockedCode = goal?.blockedReason?.code;
  const reachedRoundCap = blockedCode === "round-cap";
  const canResume = goal?.phase === "paused" || (goal?.phase === "blocked" && !reachedRoundCap);
  const blockedHint = blockedCode === "cost-cap" ? t("goalBlockedCost")
    : blockedCode === "time-cap" ? t("goalBlockedTime")
    : reachedRoundCap ? t("goalBlockedHint") : goal?.blockedReason?.message;

  const submitGoal = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    if ((await onSetGoal(goalFromFields(draft, fields))) === false) return;
    setDraft("");
    setFields(goalFields());
  };

  return (
    <div className="context">
      <section className="taskblock" aria-label={t("goalTitle")}>
        <div className="taskblock-head">
          <h3>{t("goalTitle")}</h3>
          {goal && <span className={`taskblock-meta ${PHASE_CLASS[goal.phase]}`}>{t(PHASE_KEYS[goal.phase])}</span>}
        </div>

        {goal ? (
          <>
            <p className="goal-text">{goal.objective}</p>
            <p className="task-hint">
              {t(goal.roundsStarted === 1 ? "goalRoundsOne" : "goalRounds", {
                started: goal.roundsStarted,
                max: goal.maxRounds,
              })}
            </p>
            <p className="task-hint">
              {t("goalCapsLine", { cost: goal.maxCostUsd ?? goalDefaults.goalMaxCostUsd, minutes: goal.maxMinutes ?? goalDefaults.goalMaxMinutes })}
              {goal.verifyCommand && <> · {t("goalVerifierName")} <code className="is-code">{goal.verifyCommand}</code></>}
            </p>
            {blockedHint && <p className="task-hint t-error">{blockedHint}</p>}
            <div className="goal-actions">
              {canResume ? (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void onResumeGoal()}>
                  {t("goalResume")}
                </button>
              ) : goal.phase === "active" ? (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void onPauseGoal()}>
                  {t("goalPause")}
                </button>
              ) : null}
              {/* More rounds are offered when the limit blocks the work, or is about to. */}
              {(reachedRoundCap ||
                (goal.phase !== "complete" && goal.maxRounds - goal.roundsStarted <= 2)) && (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void onMoreRounds()}>
                  {t("goalMoreRounds")}
                </button>
              )}
              {goal.phase !== "complete" && (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void onCompleteGoal()}>
                  {t("goalComplete")}
                </button>
              )}
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void onDeleteGoal()}>
                {t("goalDelete")}
              </button>
            </div>
          </>
        ) : (
          <form className="goal-form" onSubmit={(event) => void submitGoal(event)}>
            <p className="task-hint">{t("goalNone")}</p>
            <textarea
              className="field"
              rows={3}
              value={draft}
              placeholder={t("goalPlaceholder")}
              aria-label={t("goalPlaceholder")}
              onChange={(event) => setDraft(event.target.value)}
            />
            <GoalFields fields={fields} defaults={goalDefaults} onChange={setFields} />
            <button type="submit" className="btn btn-sm btn-go" disabled={!canSubmit}>
              {t("goalSet")}
            </button>
          </form>
        )}
        {!goal?.verifyCommand && <p className="task-hint">
          {t("goalHintLead")} <code className="is-code">OBJECTIF_ATTEINT</code> {t("goalHintTail")}
        </p>}
      </section>

      <section className="taskblock" aria-label={t("usageTitle")}>
        <div className="taskblock-head">
          <h3>{t("usageTitle")}</h3>
        </div>
        {hasUsage ? (
          <table className="usage">
            <tbody>
              <tr>
                <th scope="row">{t("usageTurns")}</th>
                <td>{formatTokens(usage.turns, lang)}</td>
              </tr>
              <tr>
                <th scope="row">{t("usageInput")}</th>
                <td>{formatTokens(usage.inputTokens, lang)}</td>
              </tr>
              <tr>
                <th scope="row">{t("usageOutput")}</th>
                <td>{formatTokens(usage.outputTokens, lang)}</td>
              </tr>
              <tr>
                <th scope="row">{t("usageCacheRead")}</th>
                <td>{formatTokens(usage.cacheReadTokens, lang)}</td>
              </tr>
              <tr>
                <th scope="row">{t("usageCacheWrite")}</th>
                <td>{formatTokens(usage.cacheWriteTokens, lang)}</td>
              </tr>
              {cost !== null && (
                <tr>
                  <th scope="row">{t("usageCost")}</th>
                  <td>{cost}</td>
                </tr>
              )}
              {usage.last?.model && (
                <tr>
                  <th scope="row">{t("usageModel")}</th>
                  <td className="usage-model">{usage.last.model}</td>
                </tr>
              )}
            </tbody>
          </table>
        ) : (
          <p className="task-hint">{t("usageNone")}</p>
        )}
      </section>

      <section className="taskblock" aria-label={t("directory")}>
        <div className="taskblock-head">
          <h3>{t("directory")}</h3>
        </div>
        <div className="context-path-row">
          <p className="context-path" title={session.cwd}>
            <PathText value={session.cwd} />
          </p>
          <CopyButton text={session.cwd} label="copyPath" />
        </div>
        {gitBranch && (
          <p className="task-hint">
            {t("branchLineLead")} <code className="is-code">{gitBranch}</code>
          </p>
        )}
      </section>
    </div>
  );
};
