import { describe, expect, test } from "bun:test";
import { isReadOnlyAgent, READ_ONLY_AGENTS } from "../src/index";

describe("the agents ThinnyTT reads alone", () => {
  test("Codex is one; the agents ThinnyTT drives are not", () => {
    expect(READ_ONLY_AGENTS).toEqual(["codex"]);
    expect(isReadOnlyAgent("codex")).toBe(true);
    for (const agentType of ["claude", "zcode", "hermes", "acp"] as const) {
      expect(isReadOnlyAgent(agentType)).toBe(false);
    }
  });
});
