import { describe, expect, test } from "bun:test";
import { detectStage, normalizeStageModels, parseStageTag, pickTurnModel, stageHintOf, stageModelsFor } from "../src/stages";

describe("the stage of an order", () => {
  test("reads the tag at its head, in French or in English, and takes it off the order", () => {
    expect(parseStageTag("#revue Lis le diff de la branche")).toEqual({ stage: "review", order: "Lis le diff de la branche" });
    expect(parseStageTag("#Planification : découpe le travail")).toEqual({ stage: "plan", order: "découpe le travail" });
    expect(parseStageTag("#tests\nVérifie le journal.")).toEqual({ stage: "tests", order: "Vérifie le journal." });
    expect(parseStageTag("#docs README")).toEqual({ stage: "docs", order: "README" });
    expect(parseStageTag("#impl: ajoute la route")).toEqual({ stage: "implementation", order: "ajoute la route" });
    expect(parseStageTag("#docs. README")).toEqual({ stage: "docs", order: "README" });
    expect(parseStageTag("#revue ! Lis le diff.")).toEqual({ stage: "review", order: "Lis le diff." });
  });

  test("leaves a tag that names no stage, and one that would leave the order empty", () => {
    expect(parseStageTag("#bugfix Corrige le fil")).toEqual({ stage: null, order: "#bugfix Corrige le fil" });
    expect(parseStageTag("#tests")).toEqual({ stage: null, order: "#tests" });
    expect(parseStageTag("Fais #revue après")).toEqual({ stage: null, order: "Fais #revue après" });
    expect(parseStageTag("#tests.")).toEqual({ stage: null, order: "#tests." });
  });

  test("without a tag, reads the stage in the first words: review, tests, documentation, planning, else implementation", () => {
    expect(detectStage("Fais la revue de code de la branche")).toBe("review");
    expect(detectStage("Review the pull request")).toBe("review");
    expect(detectStage("Écris les tests du journal")).toBe("tests");
    expect(detectStage("Mets la documentation à jour")).toBe("docs");
    expect(detectStage("Planifie les étapes de la refonte")).toBe("plan");
    // The word alone does not name planning: a bug fixed at a step of a flow is still a fix.
    expect(detectStage("Corrige le bug à la première étape du parcours")).toBe("implementation");
    expect(detectStage("Fais-le par étapes")).toBe("implementation");
    expect(detectStage("Ajoute un bouton dans la barre")).toBe("implementation");
    expect(detectStage("Corrige le test qui échoue, puis fais la revue")).toBe("review");
    expect(detectStage("Signe l'attestation")).toBe("implementation");
    expect(detectStage(`${"Ajoute un bouton. ".repeat(30)}Puis écris les tests.`)).toBe("implementation");
  });
});

describe("the models by stage", () => {
  test("keeps a model only for a tool and a stage that exist, trimmed, and nothing else", () => {
    expect(normalizeStageModels({ claude: { review: " opus ", tests: "" }, zcode: { nope: "x" }, acp: { plan: 7 }, nope: { plan: "x" } })).toEqual({ claude: { review: "opus" } });
    expect(normalizeStageModels("not json")).toEqual({});
    expect(normalizeStageModels(JSON.stringify({ claude: { review: "opus" }, zcode: { plan: 7 } }))).toEqual({ claude: { review: "opus" } });
    expect(normalizeStageModels(null)).toEqual({});
    expect(stageModelsFor({ stageModels: { zcode: { plan: "glm-5.4" } } })).toEqual({ zcode: { plan: "glm-5.4" } });
    expect(stageModelsFor(null)).toEqual({});
  });

  test("keeps twenty models at the most and cuts a name at eighty characters", () => {
    const countModels = (input: unknown): number =>
      Object.values(normalizeStageModels(input)).reduce((total, byStage) => total + Object.keys(byStage ?? {}).length, 0);
    const tools = ["claude", "zcode", "hermes", "acp"];
    const stages = ["plan", "implementation", "tests", "review", "docs"];
    // Twenty-five turns of the loop over the four tools and the five stages: a pair comes back
    // after twenty, so the input holds twenty distinct entries, and all twenty are kept.
    const grid: Record<string, Record<string, string>> = {};
    for (let i = 0; i < 25; i++) {
      (grid[tools[i % 4]] ??= {})[stages[i % 5]] = `model-${i}`;
    }
    expect(countModels(grid)).toBe(20);
    expect(normalizeStageModels({ claude: { plan: "m".repeat(120) } }).claude?.plan).toBe("m".repeat(80));
    // Five entries of a tool that does not exist stand before the grid and take no slot.
    const mixed: Record<string, Record<string, string>> = { nope: {} };
    for (const stage of stages) mixed.nope[stage] = "x";
    for (let i = 0; i < 25; i++) {
      (mixed[tools[i % 4]] ??= {})[stages[i % 5]] = `model-${i}`;
    }
    expect(countModels(mixed)).toBe(20);
  });

  test("the model of a turn: the stage, else the specialist, else the session, else the setting of the tool, else the default", () => {
    expect(pickTurnModel({ stageModel: "opus", specialistModel: "sonnet", sessionModel: "haiku", toolModel: "glm" })).toEqual({ model: "opus", from: "stage" });
    expect(pickTurnModel({ specialistModel: "sonnet", sessionModel: "haiku", toolModel: "glm" })).toEqual({ model: "sonnet", from: "specialist" });
    expect(pickTurnModel({ sessionModel: "haiku", toolModel: "glm" })).toEqual({ model: "haiku", from: "session" });
    expect(pickTurnModel({ stageModel: "  ", toolModel: "glm" })).toEqual({ model: "glm", from: "setting" });
    expect(pickTurnModel({})).toEqual({ model: null, from: null });
  });

  test("the hint of the composer names the stage of the order being typed and the model it will run with", () => {
    expect(stageHintOf("   ", { agentType: "claude" })).toBeNull();
    expect(stageHintOf("#revue le diff", { agentType: "claude", sessionModel: "haiku", toolModel: "glm", stageModels: { claude: { review: "opus" } } })).toEqual({ stage: "review", model: "opus", fromStage: true });
    expect(stageHintOf("Écris les tests", { agentType: "claude", sessionModel: "haiku", toolModel: "glm", stageModels: { claude: { review: "opus" } } })).toEqual({ stage: "tests", model: "haiku", fromStage: false });
    expect(stageHintOf("Ajoute un bouton", { agentType: "zcode", toolModel: "glm-5.4" })).toEqual({ stage: "implementation", model: "glm-5.4", fromStage: false });
    expect(stageHintOf("Ajoute un bouton", { agentType: "zcode" })).toEqual({ stage: "implementation", model: null, fromStage: false });
  });
});
