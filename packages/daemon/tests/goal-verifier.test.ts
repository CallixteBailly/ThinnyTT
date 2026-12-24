import { expect, test } from "bun:test";
import { GOAL_VERIFY_OUTPUT_TAIL, GOAL_VERIFY_TIMEOUT_MS, runGoalVerifier } from "../src/goal-verifier";

test("rejects a multiline verifier before invoking its runner", async () => {
  const result = await runGoalVerifier("exit 0\nexit 1", "/tmp", {
    run: async () => { throw new Error("Runner was invoked"); },
  });
  expect(result.error).toContain("one line");
});

test("clamps verifier time and keeps a bounded diagnostic tail", async () => {
  const result = await runGoalVerifier("fixture-check", "/tmp", {
    timeoutMs: 200_000,
    run: async (command, cwd, timeoutMs) => {
      expect(command).toBe("fixture-check");
      expect(cwd).toBe("/tmp");
      expect(timeoutMs).toBe(GOAL_VERIFY_TIMEOUT_MS);
      return { code: 1, output: "x".repeat(9000) + "last", timedOut: false };
    },
  });
  expect(result).toMatchObject({ code: 1, timedOut: false, error: null });
  expect(result.output).toHaveLength(GOAL_VERIFY_OUTPUT_TAIL);
  expect(result.output.endsWith("last")).toBe(true);
});
