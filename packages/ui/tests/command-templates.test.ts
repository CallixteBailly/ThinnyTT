import { expect, test } from "bun:test";
import type { CustomCommandDescriptor } from "../src/api";
import { commandMatches, previewCommand, sessionCommands } from "../src/components/chat/commands";

const custom: CustomCommandDescriptor = {
  id: "c", custom: true, name: "check-2", usage: "/check-2", description: "Check changes",
  template: "Review {1}\nAll {args}", projectId: "p", agentType: null, specialistId: null,
  createdAt: "", updatedAt: "", enabled: true, createdFrom: "by hand",
};

test("custom suggestions follow the active project, switch, digits and hyphens", () => {
  const available = sessionCommands([custom, { ...custom, name: "inactive", enabled: false }], "p");
  expect(commandMatches("/check-", available)).toEqual([custom]);
  expect(commandMatches("/check-2", available)).toEqual([]);
  expect(sessionCommands([custom], "other")).toEqual([]);
  expect(previewCommand("/Check-2  $(date)  {1}", available)).toBe("Review $(date)\nAll $(date)  {1}");
  expect(previewCommand("/check", available)).toBeNull();
});

test("loop completes as an alias without changing the builtin catalog", () => {
  const builtin = [{ name: "goal", usage: "/goal <objective>", description: "Objective" }];
  expect(commandMatches("/lo", sessionCommands(builtin, null))[0]?.usage).toBe("/loop <objective>");
  expect(builtin).toHaveLength(1);
});
