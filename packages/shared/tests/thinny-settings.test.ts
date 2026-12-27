import { describe, expect, test } from "bun:test";
import { AGENT_MODEL_PRESETS, DEFAULT_SETTINGS, TIER_MODELS, normalizeAgentApprovals } from "../src";

describe("the settings of the built-in agent", () => {
  test("is allowed everything, and names no model of its own", () => {
    expect(DEFAULT_SETTINGS.agentApprovals).toBe("full");
    expect(DEFAULT_SETTINGS.thinnyModel).toBe("");
  });
  test("only the two words of the mode are kept, anything else allows everything", () => {
    expect(normalizeAgentApprovals("full")).toBe("full");
    expect(normalizeAgentApprovals("ask")).toBe("ask");
    // `never` is what the setting was called when it covered the built-in agent alone.
    expect(normalizeAgentApprovals("never")).toBe("full");
    expect(normalizeAgentApprovals("yolo")).toBe("full");
    expect(normalizeAgentApprovals(undefined)).toBe("full");
  });
  test("every table by agent has its line for thinny", () => {
    expect(AGENT_MODEL_PRESETS.thinny).toEqual([]);
    expect(TIER_MODELS.thinny).toEqual({ fast: "", balanced: "", powerful: "" });
  });
});
