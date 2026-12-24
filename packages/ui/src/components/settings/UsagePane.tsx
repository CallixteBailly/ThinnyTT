import React, { useEffect, useState } from "react";
import { GoalCapsRows } from "./GoalCapsRows";
import { api } from "../../api";
import { useLang } from "../../i18n";
import { ntr } from "../../nodStrings";
import { SettingGroup, SettingRow, SwitchRow, useDraft, useSettings, useStr } from "./primitives";

interface Limits {
  monthlyBudgetUsd: number | null;
  taskCheckInUsd: number | null;
}

/** A limit as the daemon keeps it: nothing for none, and for a text that is not a positive number. */
const limitOf = (text: string): number | null => {
  const clean = text.trim().replace(",", ".");
  if (!clean) return null;
  const value = Number(clean);
  return Number.isFinite(value) && value > 0 ? value : null;
};

const textOf = (value: number | null | undefined): string => (value == null ? "" : String(value));

/**
 * The page Usage, as Paseo names it: what may be spent, and the hours when the routines wait.
 * The limits are the ones of the view Activité et budget (the same settings, a second door);
 * the quiet hours are the ones of Mémoire et règles.
 */
export const UsagePane: React.FC = () => {
  const lang = useLang();
  const s = useStr();
  const { settings, change } = useSettings();
  // What the daemon keeps; null until it answered, and the page says nothing of the limits then.
  const [limits, setLimits] = useState<Limits | null>(null);
  // What became of the last save, said under the row it came from.
  const [outcome, setOutcome] = useState<{ row: keyof Limits; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    void api.getUsageReport().then(
      (report) => {
        if (!active) return;
        setLimits({ monthlyBudgetUsd: report.monthlyBudgetUsd, taskCheckInUsd: report.taskCheckInUsd });
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, []);

  const save = async (row: keyof Limits, patch: Partial<Limits>): Promise<boolean> => {
    try {
      const res = await api.updateUsageLimits(patch);
      setLimits({
        monthlyBudgetUsd: res.settings.monthlyBudgetUsd ?? null,
        taskCheckInUsd: res.settings.taskCheckInUsd ?? null,
      });
      setOutcome({ row, text: s("usageSaved") });
      return true;
    } catch (error) {
      setOutcome({ row, text: error instanceof Error && error.message ? error.message : s("usageSaveFailed") });
      return false;
    }
  };

  const budget = useDraft(textOf(limits?.monthlyBudgetUsd), (next) =>
    save("monthlyBudgetUsd", { monthlyBudgetUsd: limitOf(next) }),
  );
  const checkIn = useDraft(textOf(limits?.taskCheckInUsd), (next) =>
    save("taskCheckInUsd", { taskCheckInUsd: limitOf(next) }),
  );
  // The number as the daemon kept it: a field left empty says none, never a zero.
  const noteOf = (row: keyof Limits): string | undefined => (outcome && outcome.row === row ? outcome.text : undefined);

  return (
    <div className="settings-column">
      <SettingGroup title={s("usageLimitsSection")} hint={s("usageLimitsHint")}>
        <SettingRow
          label={ntr(lang, "usageMonthlyLimitLabel")}
          htmlFor="set-usage-budget"
          description={s("usageLimitDesc")}
          note={noteOf("monthlyBudgetUsd")}
          live
        >
          <input
            id="set-usage-budget"
            className="field set-number"
            type="number"
            min="0"
            step="0.01"
            value={budget.value}
            placeholder={ntr(lang, "usageMonthlyLimitExample")}
            onChange={budget.onChange}
            onBlur={budget.onBlur}
            onKeyDown={budget.onKeyDown}
          />
        </SettingRow>
        <SettingRow
          label={ntr(lang, "usageCheckInLabel")}
          htmlFor="set-usage-check-in"
          description={s("usageCheckInDesc")}
          note={noteOf("taskCheckInUsd")}
        >
          <input
            id="set-usage-check-in"
            className="field set-number"
            type="number"
            min="0"
            step="0.01"
            value={checkIn.value}
            placeholder={ntr(lang, "usageCheckInExample")}
            onChange={checkIn.onChange}
            onBlur={checkIn.onBlur}
            onKeyDown={checkIn.onKeyDown}
          />
        </SettingRow>
        <GoalCapsRows defaults={settings} onSave={change} />
      </SettingGroup>

      <SettingGroup title={ntr(lang, "quietHoursTitle")} hint={ntr(lang, "quietHoursHint")}>
        <SwitchRow
          id="set-quiet-hours"
          label={ntr(lang, "quietHoursEnable")}
          checked={Boolean(settings.quietHoursEnabled)}
          onChange={(enabled) => void change({ quietHoursEnabled: enabled })}
        />
        <SettingRow
          label={s("quietHoursRange")}
          htmlFor="set-quiet-hours-start"
          description={s("quietHoursRangeDesc")}
        >
          <div className="set-time-range">
            <label className="set-time">
              <span>{ntr(lang, "quietHoursFrom")}</span>
              <input
                id="set-quiet-hours-start"
                className="field"
                type="time"
                value={settings.quietHoursStart || "22:00"}
                onChange={(event) => void change({ quietHoursStart: event.target.value })}
              />
            </label>
            <label className="set-time">
              <span>{ntr(lang, "quietHoursTo")}</span>
              <input
                id="set-quiet-hours-end"
                className="field"
                type="time"
                value={settings.quietHoursEnd || "08:00"}
                onChange={(event) => void change({ quietHoursEnd: event.target.value })}
              />
            </label>
          </div>
        </SettingRow>
      </SettingGroup>
    </div>
  );
};
