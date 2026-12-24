import { describe, expect, test } from "bun:test";
import { buildModelsCatalog } from "../src/models-catalog";

describe("the catalogue of models", () => {
  test("the built-in agent has the models it was given, and only those", () => {
    const catalog = buildModelsCatalog({
      assistantKeySaved: false,
      builtinModels: ["glm-5.4", "glm-5.4", "gpt-5.4"],
      agents: [],
    });
    expect(catalog.agents.thinny).toEqual(["glm-5.4", "gpt-5.4"]);
    expect(
      buildModelsCatalog({ assistantKeySaved: false, builtinModels: [], agents: [] }).agents.thinny,
    ).toEqual([]);
  });
});
