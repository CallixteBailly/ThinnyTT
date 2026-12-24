import { DEFAULT_SETTINGS } from "@thinnytt/shared";
import { useT } from "../../i18n";
import { positiveNumber, type GoalDefaults } from "../../goalForm";
import { SettingRow, useDraft } from "./primitives";

type Field = keyof GoalDefaults;

function GoalCapRow({ field, label, step, value, onSave }: {
  field: Field;
  label: string;
  step: number;
  value: number;
  onSave: (patch: Partial<GoalDefaults>) => Promise<boolean>;
}) {
  const draft = useDraft(String(value), (text) => onSave({ [field]: positiveNumber(text) ?? DEFAULT_SETTINGS[field] }));
  return (
    <SettingRow label={label} htmlFor={field}>
      <input id={field} className="field set-number" type="number" min={step} step={step} placeholder={String(DEFAULT_SETTINGS[field])} {...draft} />
    </SettingRow>
  );
}

export function GoalCapsRows({ defaults, onSave }: {
  defaults: GoalDefaults;
  onSave: (patch: Partial<GoalDefaults>) => Promise<boolean>;
}) {
  const t = useT();
  return (
    <>
      <GoalCapRow field="goalMaxRounds" label={t("goalUsageRounds")} step={1} value={defaults.goalMaxRounds} onSave={onSave} />
      <GoalCapRow field="goalMaxCostUsd" label={t("goalUsageCost")} step={0.01} value={defaults.goalMaxCostUsd} onSave={onSave} />
      <GoalCapRow field="goalMaxMinutes" label={t("goalUsageMinutes")} step={1} value={defaults.goalMaxMinutes} onSave={onSave} />
    </>
  );
}
