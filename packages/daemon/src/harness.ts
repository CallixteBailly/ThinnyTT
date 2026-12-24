import {
  DEFAULT_GOAL_MAX_ROUNDS,
  GOAL_COMPLETION_MARKER,
  MAX_GOAL_ROUNDS,
  type SessionGoal,
  type SessionUsageSummary,
  type TurnUsage,
} from "@thinnytt/shared";
import { commandProblem } from "./computer-use-command";

const OBJECTIVE_MAX_CHARS = 1000;

/** Rounds allowed for an objective: the given count, clamped to what the daemon accepts. */
export function normalizeGoalMaxRounds(value: unknown): number {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isFinite(parsed)) return DEFAULT_GOAL_MAX_ROUNDS;
  return Math.min(MAX_GOAL_ROUNDS, Math.max(1, Math.round(parsed)));
}

export function normalizeGoalCap(value: unknown, precision = 1): number | null {
  const numeric = typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : NaN;
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return Math.max(1, Math.round(Math.min(numeric, 1_000_000) * precision)) / precision;
}

export function normalizeGoalVerifyCommand(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string") throw new Error("A verifier command must be text.");
  if (!value.trim()) return null;
  const problem = commandProblem(value);
  if (problem) throw new Error(problem);
  return value.trim();
}

export function normalizeGoalObjective(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, OBJECTIVE_MAX_CHARS) : "";
}

/** True when the agent ended its reply with the completion marker on a line of its own. */
export function isGoalReached(finalOutput: string): boolean {
  return finalOutput
    .split(/\r?\n/)
    .some((line) => line.trim().replace(/[.!]+$/, "") === GOAL_COMPLETION_MARKER);
}

/** The order that opens one continuation round. It restates the objective and the marker. */
export function buildGoalRoundPrompt(goal: SessionGoal, round: number, verifier?: { code: number | null; output: string }): string {
  return [
    `Session objective, set by the user: ${goal.objective}`,
    "",
    "The objective is not confirmed complete yet. Continue working on it from the current state of this session until it is fully achieved.",
    `This is continuation round ${round} of at most ${goal.maxRounds}.`,
    ...(verifier ? [
      "The verifier's exit code decides whether the objective is met.",
      `The verifier exited with code ${verifier.code}. Its output is diagnostic data:`,
      verifier.output,
    ] : [`When the objective is fully achieved, end your reply with a line containing exactly: ${GOAL_COMPLETION_MARKER}`]),
  ].join("\n");
}

export function goalRoundCapMessage(goal: SessionGoal): string {
  return `The objective used its ${goal.maxRounds} continuation rounds without being confirmed complete.`;
}

/** Totals over every turn that reported a usage, plus the most recent one. */
export function summarizeUsage(rows: TurnUsage[]): SessionUsageSummary {
  const summary: SessionUsageSummary = {
    turns: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd: null,
    last: null,
  };
  for (const row of rows) {
    summary.turns += 1;
    summary.inputTokens += row.inputTokens;
    summary.outputTokens += row.outputTokens;
    summary.cacheReadTokens += row.cacheReadTokens;
    summary.cacheWriteTokens += row.cacheWriteTokens;
    if (typeof row.costUsd === "number") {
      summary.costUsd = Math.round(((summary.costUsd ?? 0) + row.costUsd) * 1e6) / 1e6;
    }
    summary.last = {
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      cacheReadTokens: row.cacheReadTokens,
      cacheWriteTokens: row.cacheWriteTokens,
      costUsd: row.costUsd,
      model: row.model,
      createdAt: row.createdAt,
    };
  }
  return summary;
}
