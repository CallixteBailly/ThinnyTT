import { describe, expect, test } from "bun:test";
import type { ComputerUseActionName } from "@thinnytt/shared";
import { isMutatingComputerUseAction } from "../src/computer-use";
import { computerUseMcpToolMutates } from "../src/computer-use-mcp";
import { computerUseToolSchemas } from "../src/computer-use-tools";
import { THINNY_TOOL_SCHEMAS } from "../src/thinny-tools";

// The eight actions of the service that change the screen, and the ones that
// only read it. The truth of the classification is the set of the service
// (`MUTATING_ACTIONS` of computer-use.ts), not a list written by hand here.
const ACTING_ACTIONS: ComputerUseActionName[] = [
  "open_app",
  "open_url",
  "click",
  "click_element",
  "move",
  "scroll",
  "type",
  "key",
];

const READING_ACTIONS: ComputerUseActionName[] = [
  "status",
  "list_apps",
  "list_windows",
  "ax_tree",
  "find_elements",
  "screenshot",
  "wait",
];

describe("isMutatingComputerUseAction", () => {
  test("every action the service mutates the screen with acts", () => {
    for (const action of ACTING_ACTIONS) {
      expect(isMutatingComputerUseAction(action)).toBe(true);
    }
  });

  test("an action that only reads or waits does not act", () => {
    for (const action of READING_ACTIONS) {
      expect(isMutatingComputerUseAction(action)).toBe(false);
    }
  });
});

describe("computerUseMcpToolMutates", () => {
  test("names every tool the server of the daemon really exposes", () => {
    // The tools of the server are exactly those computerUseToolSchemas() holds
    // (computer-use-mcp.ts lists them without the command tool). The
    // classification must answer for every one of them without a guess.
    const names = computerUseToolSchemas().map((tool) => tool.name);
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      expect(typeof computerUseMcpToolMutates(name)).toBe("boolean");
    }
  });

  test("the tools that only read do not act", () => {
    for (const name of [
      "computer_status",
      "computer_list_apps",
      "computer_list_windows",
      "computer_read_ui",
      "computer_screenshot",
      "computer_find_elements",
    ]) {
      expect(computerUseMcpToolMutates(name)).toBe(false);
    }
  });

  test("the tools that open, click, type, press, scroll or move act", () => {
    for (const name of [
      "computer_open_app",
      "computer_open_url",
      "computer_click",
      "computer_click_element",
      "computer_type",
      "computer_key",
      "computer_scroll",
    ]) {
      expect(computerUseMcpToolMutates(name)).toBe(true);
    }
  });

  test("a batch acts, because one of its steps can act", () => {
    expect(computerUseMcpToolMutates("computer_batch")).toBe(true);
  });

  test("the tools of authoring do not act on the screen", () => {
    // The server handed over with `--thinny-only` holds these alone: they write skills,
    // definitions of subagents and commands, never the screen of the user.
    for (const schema of THINNY_TOOL_SCHEMAS) {
      expect(computerUseMcpToolMutates(schema.name)).toBe(false);
    }
  });

  test("a name the server does not expose does not act", () => {
    expect(computerUseMcpToolMutates("computer_run_command")).toBe(false);
    expect(computerUseMcpToolMutates("echo")).toBe(false);
    expect(computerUseMcpToolMutates("")).toBe(false);
  });
});
