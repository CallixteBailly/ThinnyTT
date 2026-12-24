import { goalFromFields, type GoalFormFields } from "./goalForm";
import type { ScheduleTiming, SessionGoalInput } from "@thinnytt/shared";

/** The rhythm form of a scheduled task, turned into what the daemon stores. Pure functions. */

/** Reads a datetime-local field as an ISO date; null when the browser has nothing complete yet. */
export function localInputToIso(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export interface TimingFormFields {
  everyMinutes: string;
  time: string;
  onceAt: string;
  weekdays: number[];
}

/** Builds the timing sent to the daemon; null when a field of the chosen rhythm is still empty. */
export function timingFromForm(kind: ScheduleTiming["kind"], fields: TimingFormFields): ScheduleTiming | null {
  switch (kind) {
    case "once": {
      const at = localInputToIso(fields.onceAt);
      return at === null ? null : { kind: "once", at };
    }
    case "every":
      return fields.everyMinutes.trim() === "" ? null : { kind: "every", everyMinutes: Number(fields.everyMinutes) };
    case "daily":
      return fields.time === "" ? null : { kind: "daily", time: fields.time };
    case "weekly":
      return fields.time === "" || fields.weekdays.length === 0
        ? null
        : { kind: "weekly", weekdays: [...fields.weekdays].sort((a, b) => a - b), time: fields.time };
  }
}


export function goalFromForm(input: GoalFormFields & { enabled: boolean; objective: string }): SessionGoalInput | null {
  return input.enabled && input.objective.trim() ? goalFromFields(input.objective, input) : null;
}
