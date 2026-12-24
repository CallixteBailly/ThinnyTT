import { DEFAULT_SETTINGS, type SessionGoalInput, type ThinnySettings } from "@thinnytt/shared";

export type GoalDefaults = Pick<ThinnySettings, "goalMaxRounds" | "goalMaxCostUsd" | "goalMaxMinutes">;
export const defaultGoalLimits: GoalDefaults = DEFAULT_SETTINGS;

export interface GoalFormFields {
  verifyCommand: string;
  maxRounds: string;
  maxCostUsd: string;
  maxMinutes: string;
}

export function goalFields(goal?: SessionGoalInput | null): GoalFormFields {
  return {
    verifyCommand: goal?.verifyCommand ?? "",
    maxRounds: goal?.maxRounds == null ? "" : String(goal.maxRounds),
    maxCostUsd: goal?.maxCostUsd == null ? "" : String(goal.maxCostUsd),
    maxMinutes: goal?.maxMinutes == null ? "" : String(goal.maxMinutes),
  };
}

export function positiveNumber(value: string): number | null {
  const numeric = Number(value.trim().replace(",", "."));
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}

export function goalFromFields(objective: string, fields: GoalFormFields): SessionGoalInput {
  return {
    objective: objective.trim(),
    verifyCommand: fields.verifyCommand.trim() || null,
    maxRounds: positiveNumber(fields.maxRounds),
    maxCostUsd: positiveNumber(fields.maxCostUsd),
    maxMinutes: positiveNumber(fields.maxMinutes),
  };
}
