import { LOCAL_OUTPUT_TAIL, runLocalCommand, type LocalCommandResult } from "./local-command";
import { commandProblem } from "./computer-use-command";

export const GOAL_VERIFY_TIMEOUT_MS = 120_000;
export const GOAL_VERIFY_OUTPUT_TAIL = LOCAL_OUTPUT_TAIL;
export type GoalVerifyResult = LocalCommandResult;

export type GoalVerifyRunner = (
  command: string, cwd: string, timeoutMs: number, signal?: AbortSignal,
) => Promise<GoalVerifyResult>;

export async function runGoalVerifier(
  command: string,
  cwd: string,
  options: { timeoutMs?: number; run?: GoalVerifyRunner; signal?: AbortSignal } = {},
): Promise<GoalVerifyResult & { error: string | null }> {
  const problem = commandProblem(command);
  if (problem || !cwd || options.signal?.aborted) {
    return { code: null, output: "", timedOut: false, error: problem ?? "The verifier has no active folder or run." };
  }
  const requested = Number.isFinite(options.timeoutMs) ? options.timeoutMs! : GOAL_VERIFY_TIMEOUT_MS;
  const timeoutMs = Math.max(1000, Math.min(GOAL_VERIFY_TIMEOUT_MS, Math.round(requested)));
  try {
    const result = await (options.run ?? runLocalCommand)(command, cwd, timeoutMs, options.signal);
    return { ...result, output: result.output.slice(-GOAL_VERIFY_OUTPUT_TAIL), error: null };
  } catch (error) {
    return { code: null, output: "", timedOut: false, error: error instanceof Error ? error.message : String(error) };
  }
}
