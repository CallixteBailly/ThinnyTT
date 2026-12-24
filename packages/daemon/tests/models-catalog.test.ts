import { describe, expect, test } from "bun:test";
import { buildModelsCatalog } from "../src/models-catalog";

describe("the catalogue of models", () => {
  test("the built-in agent has the models it was given, and only those", () => {
    const catalog = buildModelsCatalog(false, ["glm-5.4", "glm-5.4", "gpt-5.4"]);
    expect(catalog.agents.thinny).toEqual(["glm-5.4", "gpt-5.4"]);
    expect(buildModelsCatalog(false).agents.thinny).toEqual([]);
  });
});
