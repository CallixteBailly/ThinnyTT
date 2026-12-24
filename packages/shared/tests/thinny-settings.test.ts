import { describe, expect, test } from "bun:test";
import { AGENT_MODEL_PRESETS, DEFAULT_SETTINGS, TIER_MODELS, normalizeThinnyApprovals } from "../src";

describe("the settings of the built-in agent", () => {
  test("asks before it leaves the project, and names no model of its own", () => {
    expect(DEFAULT_SETTINGS.thinnyApprovals).toBe("ask");
    expect(DEFAULT_SETTINGS.thinnyModel).toBe("");
  });
  test("only the two words are kept, anything else asks", () => {
    expect(normalizeThinnyApprovals("never")).toBe("never");
    expect(normalizeThinnyApprovals("ask")).toBe("ask");
    expect(normalizeThinnyApprovals("yolo")).toBe("ask");
    expect(normalizeThinnyApprovals(undefined)).toBe("ask");
  });
  test("every table by agent has its line for thinny", () => {
    expect(AGENT_MODEL_PRESETS.thinny).toEqual([]);
    expect(TIER_MODELS.thinny).toEqual({ fast: "", balanced: "", powerful: "" });
  });
});
