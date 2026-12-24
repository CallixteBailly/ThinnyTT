import type { ReactElement } from "react";
import { useT } from "../i18n";
import { defaultGoalLimits, type GoalDefaults, type GoalFormFields } from "../goalForm";

interface GoalFieldsProps {
  fields: GoalFormFields;
  defaults?: GoalDefaults;
  onChange: (fields: GoalFormFields) => void;
}

export function GoalFields({ fields, defaults = defaultGoalLimits, onChange }: GoalFieldsProps): ReactElement {
  const t = useT();
  const caps = [
    { field: "maxRounds", label: t("goalRoundsField"), value: defaults.goalMaxRounds, step: 1 },
    { field: "maxCostUsd", label: t("goalCostField"), value: defaults.goalMaxCostUsd, step: 0.01 },
    { field: "maxMinutes", label: t("goalMinutesField"), value: defaults.goalMaxMinutes, step: 1 },
  ] as const;
  return (
    <>
      <label className="form-row">
        <span>{t("goalVerifierField")}</span>
        <input
          className="field is-code"
          value={fields.verifyCommand}
          onChange={(event) => onChange({ ...fields, verifyCommand: event.currentTarget.value })}
          maxLength={400}
        />
        <small className="task-hint">{t("goalVerifierHint")}</small>
      </label>
      <div className="form-grid goal-cap-fields">
        {caps.map(({ field, label, value, step }) => (
          <label className="form-row" key={field}>
            <span>{label}</span>
            <input
              className="field"
              type="number"
              min={step}
              step={step}
              value={fields[field]}
              placeholder={String(value)}
              onChange={(event) => onChange({ ...fields, [field]: event.currentTarget.value })}
            />
          </label>
        ))}
      </div>
      <p className="task-hint">{t("goalCapsEmpty")}</p>
    </>
  );
}
