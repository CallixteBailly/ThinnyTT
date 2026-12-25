# Project steering, part 4: Context (the instructions of the project, an order as it leaves, the model by stage) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A tab Contexte on a project: the instructions its owner writes for it, an order previewed as the agent will read it (every block, its size, the whole prompt), the model chosen for each stage (plan, implementation, tests, review, documentation) and each tool, and the context files of its folder. The word of the stage shows in the composer while an order is typed.

**Architecture:** The dressing of an order, today a chain of five builders inside `sendMessageToSession`, moves to one pure function that returns the prompt and the list of its blocks. The turn and the preview call the same function: what the preview shows is what leaves. Two columns come on a project: `instructions` and `stage_models_json`. A tag at the head of an order (`#revue`) or the words of the order name a stage, and a model set for that stage wins.

**Tech Stack:** Bun, TypeScript, React 19, SQLite through `bun:sqlite`. No new dependency. No model is called by the preview.

**Spec:** `docs/superpowers/specs/2026-12-16-project-steering-design.md` (read: Context, The model of a turn, The stage of an order, Data, the routes `preview-order` and `context-files`). It comes after plans 1 to 3: the tab and its body, `patchProject`, the client `updateProject`, the rules of the actions (`WorkStage`) and the test server are theirs.

## Global Constraints

The Global Constraints of plan 1 apply in full. Four more:

- The preview never calls a model, creates no session and writes no message.
- `AGENTS.md`, `CLAUDE.md` and `GEMINI.md` are read, never written.
- The text of the agent changes only where this plan says: an order without instructions on its project and without a tag leaves exactly as before (Task 3 proves it).
- The instructions go through the two checks of a secret of a memory note (`givesAwaySecret`): a key or a password is refused. An order in disguise is the owner's to give here, so the third check of `isSafeFact` does not apply to them.

## Files

| File | Does |
|---|---|
| `packages/shared/src/stages.ts` (new) | The tag and the words of a stage, the models by stage, the model of a turn, the hint of the composer. |
| `packages/shared/src/index.ts` | Exports the above; `PROJECT_INSTRUCTIONS_MAX`; `ProjectRecord.instructions?` and `.stageModels?`; `OrderBlock`, `OrderPreview`, `SkillReason`, `ProjectContextFile`, `CONTEXT_FILE_NAMES`. |
| `packages/daemon/src/project-scope.ts` | `buildProjectInstructionsBrief`; re-exports the ceiling. |
| `packages/daemon/src/order-brief.ts` (new) | `buildOrder`: the prompt and its blocks. |
| `packages/daemon/src/orchestrator.ts` | The turn: tag, stage, model, note; `previewOrder`; `contextFilesOf`; `patchProject` widened; `specialistModelFor` with a new signature. |
| `packages/daemon/src/db.ts` | Two columns on the projects; `setProjectInstructions`, `setProjectStageModels`. |
| `packages/daemon/src/server.ts` | `POST .../preview-order`, `GET .../context-files`, `GET .../context-files/:name`. |
| `packages/shared/tests/stages.test.ts`, `packages/daemon/tests/order-brief.test.ts`, `context-routes.test.ts`, `turn-stage.test.ts` (new) | The rules, the identity, the routes, the turn. |
| `packages/ui/src/components/report/ContextTab.tsx`, `InstructionsEditor.tsx`, `OrderPreview.tsx`, `StageModelsTable.tsx`, `ContextFiles.tsx` (new) | The tab. |
| `packages/ui/src/components/chat/FollowUpComposer.tsx`, `SessionPage.tsx`, `packages/ui/src/components/report/ProjectTabBody.tsx`, `packages/ui/src/components/ProjectView.tsx`, `SimpleProjects.tsx`, `packages/ui/src/App.tsx`, `api.ts`, `i18n.ts`, `console.css` | The hint in the composer, the wiring, the client, the strings, the styles. |

---

### Task 1: The stage of an order, and the model of a turn (rules in shared)

**Files:**
- Create: `packages/shared/src/stages.ts`, `packages/shared/tests/stages.test.ts`
- Modify: `packages/shared/src/index.ts` (one `export * from "./stages"` line beside the one of `./actions`)

**Interfaces:**
- Consumes: `WorkStage`, `WORK_STAGES` (`packages/shared/src/actions.ts`, plan 2 Task 1: `export const WORK_STAGES: readonly WorkStage[] = ["plan", "implementation", "tests", "review", "docs"]`), `AgentType`.
- Produces: `STAGE_LABEL_KEYS`, `STAGE_NOTE_PREFIX`, `parseStageTag(order)`, `detectStage(order)`, `StageModels`, `normalizeStageModels(raw)`, `stageModelsFor(project)`, `TurnModel`, `TurnModelSource`, `pickTurnModel(parts)`, `stageHintOf(order, input)`.

- [ ] **Step 1: Write the failing test**

Create `packages/shared/tests/stages.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { detectStage, normalizeStageModels, parseStageTag, pickTurnModel, stageHintOf, stageModelsFor } from "../src/stages";

describe("the stage of an order", () => {
  test("reads the tag at its head, in French or in English, and takes it off the order", () => {
    expect(parseStageTag("#revue Lis le diff de la branche")).toEqual({ stage: "review", order: "Lis le diff de la branche" });
    expect(parseStageTag("#Planification : découpe le travail")).toEqual({ stage: "plan", order: "découpe le travail" });
    expect(parseStageTag("#tests\nVérifie le journal.")).toEqual({ stage: "tests", order: "Vérifie le journal." });
    expect(parseStageTag("#docs README")).toEqual({ stage: "docs", order: "README" });
    expect(parseStageTag("#impl: ajoute la route")).toEqual({ stage: "implementation", order: "ajoute la route" });
  });

  test("leaves a tag that names no stage, and one that would leave the order empty", () => {
    expect(parseStageTag("#bugfix Corrige le fil")).toEqual({ stage: null, order: "#bugfix Corrige le fil" });
    expect(parseStageTag("#tests")).toEqual({ stage: null, order: "#tests" });
    expect(parseStageTag("Fais #revue après")).toEqual({ stage: null, order: "Fais #revue après" });
  });

  test("without a tag, reads the stage in the first words: review, tests, documentation, planning, else implementation", () => {
    expect(detectStage("Fais la revue de code de la branche")).toBe("review");
    expect(detectStage("Review the pull request")).toBe("review");
    expect(detectStage("Écris les tests du journal")).toBe("tests");
    expect(detectStage("Mets la documentation à jour")).toBe("docs");
    expect(detectStage("Planifie les étapes de la refonte")).toBe("plan");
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
```

A test on `normalizeStageModels` expects a tool or a stage that does not exist to be dropped (`nope`, `zcode: { nope }`): the function keeps a key only among the four tools and the five stages.

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test --timeout 20000 ./packages/shared/tests/stages.test.ts`
Expected: FAIL (cannot find `../src/stages`).

- [ ] **Step 3: The rules**

Create `packages/shared/src/stages.ts`:

```ts
/**
 * The stage of an order (planning, implementation, tests, review, documentation) and the model
 * each tool starts with for it. Pure: the daemon reads the order and the project, the interface
 * shows the same reading while the order is typed.
 */
import { WORK_STAGES, type WorkStage } from "./actions";
import type { AgentType } from "./index";

/** The tools a model may be chosen for. */
const TOOLS: readonly AgentType[] = ["claude", "zcode", "hermes", "acp"];

/** The interface key of the name of a stage. */
export const STAGE_LABEL_KEYS: Record<WorkStage, string> = {
  plan: "stagePlan",
  implementation: "stageImplementation",
  tests: "stageTests",
  review: "stageReview",
  docs: "stageDocs",
};

/** Start of the note a turn leaves in the transcript when its stage chose its model. */
export const STAGE_NOTE_PREFIX = "Stage: ";

/** The words a tag at the head of an order may carry, for each stage. */
const STAGE_TAG_WORDS: Record<WorkStage, readonly string[]> = {
  plan: ["plan", "planif", "planification", "planning"],
  implementation: ["impl", "implementation", "feature", "fonctionnalite"],
  tests: ["test", "tests", "tdd"],
  review: ["revue", "review", "relecture", "revision"],
  docs: ["doc", "docs", "documentation"],
};

/**
 * The words that name a stage in an order without a tag. They are read in order: review, tests,
 * documentation, planning. An order that names none runs as implementation.
 */
const STAGE_WORDS: Record<WorkStage, readonly string[]> = {
  review: ["revue", "review", "relecture", "relire", "relis", "verifie", "verifier", "inspecte", "audit"],
  tests: ["test", "tests", "tdd", "couverture", "coverage"],
  docs: ["documentation", "documente", "documenter", "readme", "doc", "docs"],
  plan: ["plan", "planifie", "planifier", "planification", "planning", "roadmap", "etape", "etapes"],
  implementation: [],
};

/** Words read in an order without a tag. */
const DETECTION_ORDER: readonly WorkStage[] = ["review", "tests", "docs", "plan"];

/** The first characters of an order read for the words of a stage. */
const DETECTION_CHARS = 240;

/** A text without its accents, in lowercase: the words are read the same in both languages. */
function fold(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function isWordChar(char: string): boolean {
  return /[a-z0-9]/.test(char);
}

/** Whether one of the words stands in the text as a whole word. */
function mentions(text: string, words: readonly string[]): boolean {
  for (const word of words) {
    let at = text.indexOf(word);
    while (at !== -1) {
      const before = at === 0 || !isWordChar(text[at - 1]!);
      const after = at + word.length === text.length || !isWordChar(text[at + word.length]!);
      if (before && after) return true;
      at = text.indexOf(word, at + 1);
    }
  }
  return false;
}

/** The tag at the head of an order: a word after the hash, then a space or a sign. */
const STAGE_TAG = /^#([^\s#,.:;!?]{1,24})[\s:,-]*/u;

/**
 * The stage a tag at the head of an order names, and the order without the tag. A tag that names
 * no stage stays in the order: it may be the number of an issue. A tag alone stays too: the
 * order would be empty.
 */
export function parseStageTag(order: string): { stage: WorkStage | null; order: string } {
  const match = order.match(STAGE_TAG);
  if (!match) return { stage: null, order };
  const word = fold(match[1]!);
  const stage = WORK_STAGES.find((candidate) => STAGE_TAG_WORDS[candidate].includes(word)) ?? null;
  if (!stage) return { stage: null, order };
  const rest = order.slice(match[0].length).trimStart();
  return rest ? { stage, order: rest } : { stage: null, order };
}

/** The stage of an order without its tag, read in its first words. Implementation by default. */
export function detectStage(order: string): WorkStage {
  const text = fold(order.slice(0, DETECTION_CHARS));
  return DETECTION_ORDER.find((stage) => mentions(text, STAGE_WORDS[stage])) ?? "implementation";
}

/** The model each tool starts with for each stage, on one project. Empty: none was chosen. */
export type StageModels = Partial<Record<AgentType, Partial<Record<WorkStage, string>>>>;

/** Characters of a model name, at the most. */
const MODEL_NAME_MAX = 80;
/** Models kept on a project, at the most. */
const STAGE_MODELS_MAX = 20;

/** The models by stage as they are kept: a name for a tool and a stage that exist, nothing else. */
export function normalizeStageModels(raw: unknown): StageModels {
  // The column keeps them as text: a JSON string is read as what it holds.
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value || "{}");
    } catch {
      return {};
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const models: StageModels = {};
  let kept = 0;
  for (const [agent, stages] of Object.entries(value as Record<string, unknown>)) {
    if (!TOOLS.includes(agent as AgentType) || !stages || typeof stages !== "object" || Array.isArray(stages)) continue;
    for (const [stage, model] of Object.entries(stages as Record<string, unknown>)) {
      if (!WORK_STAGES.includes(stage as WorkStage) || typeof model !== "string") continue;
      const name = model.trim().slice(0, MODEL_NAME_MAX);
      if (!name) continue;
      (models[agent as AgentType] ??= {})[stage as WorkStage] = name;
      kept += 1;
      if (kept >= STAGE_MODELS_MAX) return models;
    }
  }
  return models;
}

/** The models by stage of a project: an empty record when it chose none. */
export function stageModelsFor(project: { stageModels?: StageModels } | null | undefined): StageModels {
  return project?.stageModels ?? {};
}

export type TurnModelSource = "stage" | "specialist" | "session" | "setting";

/** The model a turn starts with, and what chose it. Null: the tool starts with its own default. */
export interface TurnModel {
  model: string | null;
  from: TurnModelSource | null;
}

/** The model of a turn: the stage, else the specialist, else the session, else the setting of the tool. */
export function pickTurnModel(parts: {
  stageModel?: string | null;
  specialistModel?: string | null;
  sessionModel?: string | null;
  toolModel?: string | null;
}): TurnModel {
  const named = (model: string | null | undefined): string | null => model?.trim() || null;
  const stage = named(parts.stageModel);
  if (stage) return { model: stage, from: "stage" };
  const specialist = named(parts.specialistModel);
  if (specialist) return { model: specialist, from: "specialist" };
  const session = named(parts.sessionModel);
  if (session) return { model: session, from: "session" };
  const tool = named(parts.toolModel);
  if (tool) return { model: tool, from: "setting" };
  return { model: null, from: null };
}

/**
 * What the composer shows while an order is typed: its stage and the model it will run with.
 * Null for an order not started. `fromStage` says whether the stage alone chose the model.
 */
export function stageHintOf(
  order: string,
  input: { agentType: AgentType; sessionModel?: string | null; toolModel?: string | null; stageModels?: StageModels | null },
): { stage: WorkStage; model: string | null; fromStage: boolean } | null {
  if (!order.trim()) return null;
  const tagged = parseStageTag(order.trim());
  const stage = tagged.stage ?? detectStage(tagged.order);
  const stageModel = (input.stageModels ?? {})[input.agentType]?.[stage]?.trim() || null;
  const model = stageModel || input.sessionModel?.trim() || input.toolModel?.trim() || null;
  return { stage, model, fromStage: stageModel !== null };
}
```

- [ ] **Step 4: Run the tests**

Run: `bun test --timeout 20000 ./packages/shared/tests/stages.test.ts`
Expected: PASS (6 tests).
Run: `bun run typecheck`
Expected: clean.

---

### Task 2: The block of the instructions of a project

**Files:**
- Modify: `packages/shared/src/index.ts` (the ceiling, beside `ProjectRecord`), `packages/daemon/src/project-scope.ts` (after `buildProjectMemoryBrief`, line 104)
- Test: the test file of `project-scope.ts` (extend)

**Interfaces:**
- Produces: `PROJECT_INSTRUCTIONS_MAX = 4000` (shared; re-exported by the daemon for its own modules), `PROJECT_INSTRUCTIONS_PREFIX`, `buildProjectInstructionsBrief(instructions, order)`.

- [ ] **Step 1: Write the failing test**

```ts
describe("the instructions of a project", () => {
  test("go before the order in a block of their own, and change nothing when there are none", () => {
    const brief = buildProjectInstructionsBrief("  Lance les tests avant de committer.\nReste sur ta branche.  ", "Ajoute un bouton.");
    expect(brief).toBe(
      ["[ThinnyTT project instructions]", "How to work in this project, as its owner wrote it.", "Lance les tests avant de committer.\nReste sur ta branche.", "[/ThinnyTT project instructions]", "", "Ajoute un bouton."].join("\n"),
    );
    expect(buildProjectInstructionsBrief("", "Ajoute un bouton.")).toBe("Ajoute un bouton.");
    expect(buildProjectInstructionsBrief("   ", "Ajoute un bouton.")).toBe("Ajoute un bouton.");
    expect(PROJECT_INSTRUCTIONS_MAX).toBe(4000);
  });

  test("stand inside the block of the memory, which stays the first thing the agent reads", () => {
    const withInstructions = buildProjectInstructionsBrief("Lance les tests.", "Ajoute un bouton.");
    const brief = buildProjectMemoryBrief(["Le port est 47321."], withInstructions);
    expect(brief.startsWith(PROJECT_MEMORY_NOTE_PREFIX)).toBe(true);
    expect(brief.indexOf("Lance les tests.")).toBeGreaterThan(brief.indexOf("Le port est 47321."));
    expect(brief.endsWith("Ajoute un bouton.")).toBe(true);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `bun test --timeout 20000 ./packages/daemon/tests/project-scope.test.ts`
Expected: FAIL (`buildProjectInstructionsBrief` is not exported).

- [ ] **Step 3: The ceiling and the builder**

In `packages/shared/src/index.ts`, above `ProjectRecord`:

```ts
/** Characters of instructions on a project, at the most. */
export const PROJECT_INSTRUCTIONS_MAX = 4000;
```

In `packages/daemon/src/project-scope.ts`, after `buildProjectMemoryBrief`:

```ts
export { PROJECT_INSTRUCTIONS_MAX } from "@thinnytt/shared";

/** Start of the block of the instructions the owner wrote for a project. */
export const PROJECT_INSTRUCTIONS_PREFIX = "[ThinnyTT project instructions]";

/** The order, preceded by what the owner wrote on how to work in the project. Without text, the order goes as it is. */
export function buildProjectInstructionsBrief(instructions: string, order: string): string {
  const text = instructions.trim().slice(0, PROJECT_INSTRUCTIONS_MAX);
  if (!text) return order;
  return [PROJECT_INSTRUCTIONS_PREFIX, "How to work in this project, as its owner wrote it.", text, "[/ThinnyTT project instructions]", "", order].join("\n");
}
```

(`PROJECT_INSTRUCTIONS_MAX` added to the import of `@thinnytt/shared` of the file, so that the function reads it.)

- [ ] **Step 4: Run the tests**

Run: `bun test --timeout 20000 ./packages/daemon/tests/project-scope.test.ts`
Expected: PASS.
Run: `bun run typecheck`
Expected: clean.

---

### Task 3: The dressing of an order in one function, and the proof that nothing moved

**Files:**
- Create: `packages/daemon/src/order-brief.ts`, `packages/daemon/tests/order-brief.test.ts`
- Modify: `packages/shared/src/index.ts` (`OrderBlockName`, `OrderBlock`), `packages/daemon/src/orchestrator.ts` (lines 1084 to 1122)

**Interfaces:**
- Consumes: `buildSpecialistBrief`, `buildSkillsBrief`, `buildProjectInstructionsBrief`, `buildProjectMemoryBrief`, `buildComputerUseBrief`, `withClosingNote`.
- Produces (shared): `OrderBlockName`, `OrderBlock { name; side: "before" | "after" | "alone"; chars }`. Produces (daemon): `OrderInput`, `BuiltOrder`, `buildOrder(input)`.

- [ ] **Step 1: Write the failing test**

Create `packages/daemon/tests/order-brief.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import type { BaseSkill, SpecialistAgent } from "@thinnytt/shared";
import { buildComputerUseBrief } from "../src/computer-use-brief";
import { buildOrder } from "../src/order-brief";
import { buildProjectInstructionsBrief, buildProjectMemoryBrief } from "../src/project-scope";
import { buildSkillsBrief } from "../src/skill-base";
import { buildSpecialistBrief } from "../src/specialist-design";
import { withClosingNote } from "../src/task-recap";

const specialist = {
  id: "s1", name: "Reviewer", domain: "Quality", mission: "Review a pull request", instructions: "Read the diff first.",
  triggers: ["review"], skills: [], runtime: null, model: "", tier: "balanced", state: "standby", runs: 0, failures: 0,
  costUsd: 0, lastRunAt: null, createdFrom: "", createdAt: "", updatedAt: "",
} as SpecialistAgent;
const skills: BaseSkill[] = [
  { name: "redis-caching", description: "Caching patterns with Redis", source: "alpha", dir: "/base/alpha/redis-caching", file: "/base/alpha/redis-caching/SKILL.md", hasScripts: false },
  { name: "react-testing", description: "Testing React components", source: "beta", dir: "/base/beta/react-testing", file: "/base/beta/react-testing/SKILL.md", hasScripts: false },
];
const notes = ["Le port est 47321."];
const none = new Map<string, readonly string[]>();

/** The order dressed as the daemon dressed it before this plan. */
function former(order: string, flags: { specialist?: boolean; skills?: boolean; notes?: boolean; computer?: boolean; recap?: boolean }): string {
  let prompt = flags.specialist ? buildSpecialistBrief(specialist, order) : order;
  if (flags.skills) prompt = buildSkillsBrief(skills, prompt, none);
  if (flags.notes) prompt = buildProjectMemoryBrief(notes, prompt);
  if (flags.computer) prompt = buildComputerUseBrief(prompt, { scheduled: true });
  if (flags.recap) prompt = withClosingNote(prompt);
  return prompt;
}

const base = { order: "Ajoute un bouton.", specialist: null, skills: [], missing: none, skillNotes: {}, projectNotes: [], instructions: "", computerUse: false, scheduled: false, taskRecap: false };

describe("the dressing of an order", () => {
  test("leaves an order exactly as before when the project writes no instructions", () => {
    expect(buildOrder(base).prompt).toBe(former(base.order, {}));
    expect(buildOrder(base).blocks).toEqual([{ name: "order", side: "alone", chars: base.order.length }]);
    const all = { ...base, specialist, skills, projectNotes: notes, computerUse: true, scheduled: true, taskRecap: true };
    expect(buildOrder(all).prompt).toBe(former(base.order, { specialist: true, skills: true, notes: true, computer: true, recap: true }));
    expect(buildOrder({ ...base, skills }).prompt).toBe(former(base.order, { skills: true }));
    expect(buildOrder({ ...base, projectNotes: notes }).prompt).toBe(former(base.order, { notes: true }));
    expect(buildOrder({ ...base, computerUse: true, scheduled: true }).prompt).toBe(former(base.order, { computer: true }));
    expect(buildOrder({ ...base, taskRecap: true }).prompt).toBe(former(base.order, { recap: true }));
  });

  test("names each block, the side it stands on, and what it adds", () => {
    const built = buildOrder({ ...base, specialist, skills, projectNotes: notes, instructions: "Lance les tests.", computerUse: true, taskRecap: true });
    expect(built.blocks.map((block) => `${block.name}:${block.side}`)).toEqual(["specialist:before", "skills:before", "instructions:before", "memory:before", "computer-use:before", "order:alone", "recap-note:after"]);
    expect(built.blocks.find((block) => block.name === "order")).toEqual({ name: "order", side: "alone", chars: base.order.length });
    expect(built.blocks.find((block) => block.name === "recap-note")).toEqual({ name: "recap-note", side: "after", chars: withClosingNote("").length });
    expect(built.blocks.find((block) => block.name === "instructions")).toEqual({ name: "instructions", side: "before", chars: buildProjectInstructionsBrief("Lance les tests.", "").length });
    expect(built.prompt.startsWith("[ThinnyTT Computer Use]")).toBe(true);
    expect(built.prompt.indexOf("[ThinnyTT project memory]")).toBeLessThan(built.prompt.indexOf("[ThinnyTT project instructions]"));
    expect(built.prompt.indexOf("[ThinnyTT project instructions]")).toBeLessThan(built.prompt.indexOf("[ThinnyTT skills]"));
    expect(built.prompt.endsWith(withClosingNote(base.order))).toBe(true);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test --timeout 20000 ./packages/daemon/tests/order-brief.test.ts`
Expected: FAIL (cannot find `../src/order-brief`).

- [ ] **Step 3: The types and the function**

In `packages/shared/src/index.ts` (near `WorkStage`):

```ts
/** What is put around an order before the agent reads it. */
export type OrderBlockName = "specialist" | "skills" | "instructions" | "memory" | "computer-use" | "order" | "recap-note";

/** One block of the prompt of an order: its name, the side of the order it stands on, and its size. */
export interface OrderBlock {
  name: OrderBlockName;
  side: "before" | "after" | "alone";
  chars: number;
}
```

Create `packages/daemon/src/order-brief.ts`:

```ts
/**
 * The dressing of an order: every block the daemon puts around it, in the order the agent reads
 * them. The turn and the preview call the same function, so that what the preview shows is what
 * leaves. Pure: the orchestrator decides the inputs.
 */
import type { BaseSkill, OrderBlock, SpecialistAgent } from "@thinnytt/shared";
import { buildComputerUseBrief } from "./computer-use-brief";
import { buildProjectInstructionsBrief, buildProjectMemoryBrief } from "./project-scope";
import { buildSkillsBrief } from "./skill-base";
import { buildSpecialistBrief } from "./specialist-design";
import { withClosingNote } from "./task-recap";

export interface OrderInput {
  order: string;
  specialist: SpecialistAgent | null;
  skills: readonly BaseSkill[];
  missing: ReadonlyMap<string, readonly string[]>;
  /** The notes of the owner on the skills, by name. */
  skillNotes: Readonly<Record<string, string>>;
  projectNotes: readonly string[];
  /** What the owner wrote on how to work in the project. */
  instructions: string;
  computerUse: boolean;
  scheduled: boolean;
  taskRecap: boolean;
}

export interface BuiltOrder {
  prompt: string;
  blocks: OrderBlock[];
}

/** What one dressing adds, and on which side of the text it stands. Nothing added: no block. */
function measure(name: OrderBlock["name"], before: string, after: string): OrderBlock | null {
  if (after === before) return null;
  if (after.startsWith(before)) return { name, side: "after", chars: after.length - before.length };
  if (after.endsWith(before)) return { name, side: "before", chars: after.length - before.length };
  return { name, side: "alone", chars: after.length };
}

/** The prompt of an order and the blocks it is made of. */
export function buildOrder(input: OrderInput): BuiltOrder {
  // Each step dresses the text of the one before. The memory stays the first thing read, and the
  // instructions come after it, before the skills.
  const steps: Array<[OrderBlock["name"], (text: string) => string]> = [
    ["specialist", (text) => (input.specialist ? buildSpecialistBrief(input.specialist, text) : text)],
    ["skills", (text) => (input.skills.length > 0 ? buildSkillsBrief(input.skills, text, input.missing, input.skillNotes) : text)],
    ["instructions", (text) => buildProjectInstructionsBrief(input.instructions, text)],
    ["memory", (text) => buildProjectMemoryBrief(input.projectNotes, text)],
    ["computer-use", (text) => (input.computerUse ? buildComputerUseBrief(text, { scheduled: input.scheduled }) : text)],
    ["recap-note", (text) => (input.taskRecap ? withClosingNote(text) : text)],
  ];
  let prompt = input.order;
  const blocks: OrderBlock[] = [];
  for (const [name, step] of steps) {
    const next = step(prompt);
    const block = measure(name, prompt, next);
    if (block) blocks.push(block);
    prompt = next;
  }
  // The order stands after every block that precedes it and before every block that follows it.
  const orderAt = blocks.findIndex((block) => block.side === "after");
  const order: OrderBlock = { name: "order", side: "alone", chars: input.order.length };
  blocks.splice(orderAt === -1 ? blocks.length : orderAt, 0, order);
  return { prompt, blocks };
}
```

- [ ] **Step 4: The turn uses it**

In `packages/daemon/src/orchestrator.ts`, replace lines 1084 to 1122 (from `const withSpecialist` to `const effectivePrompt`) by:

```ts
    // The tag of a stage at the head of the order is taken off before anything reads the order:
    // the agent never sees it. The transcript keeps the order as it was typed.
    const tagged = parseStageTag(prompt);
    const order = tagged.order;
    const chosen =
      options.skills ??
      this.lexicalSkillsForOrder(
        session.pinnedSkills ?? [],
        order,
        options.autoSkills ?? true,
        options.skipSkills ?? [],
        this.scopeOf(session),
      );
    // The skills of the specialist go first among those briefed, while the owner leaves the calling
    // on. A skill the owner set aside for this order stays out.
    const attached =
      specialist && settings.skillAutoSelect
        ? mergeSpecialistSkills(
            specialist,
            chosen,
            (name) => this.skillBase.find(name) ?? undefined,
            options.skipSkills ?? [],
          )
        : chosen;
    // Every order in a project is briefed with what is kept about that project and with what its
    // owner wrote on how to work in it, before all the rest.
    const projectNotes = this.projectNotesOf(session);
    const project = session.projectId ? this.db.getProject(session.projectId) : null;
    // The agent gets the Computer Use tools when they are on and it can start MCP servers. The
    // assistant keeps its own access either way.
    const adapter = this.adapters[session.agentType];
    // A scheduled task reaches the web through Computer Use only, in the Chrome of the user with their
    // sessions. Its session keeps that rule on every turn, and the browser MCP servers stay refused
    // even when the agent got no tools to replace them.
    const scheduled = this.scheduledSessions.has(sessionId);
    // An order launched without the user ends with a recap for someone who was away.
    const { prompt: effectivePrompt } = buildOrder({
      order,
      specialist,
      skills: attached,
      missing: this.skillBase.missingTools(attached),
      skillNotes: project?.skills?.notes ?? {},
      projectNotes,
      instructions: project?.instructions ?? "",
      computerUse: computerUseMcp !== null,
      scheduled,
      taskRecap: options.taskRecap ?? false,
    });
```

The call of `buildSkillsBrief` plan 3 wrote on line 1107 disappears with the chain. The replaced range also holds one line the block above does not repeat, `const computerUseMcp = this.computerUseFor(session.agentType);`: the replacement is written around it, and this line stays where it is, declared above the call of `buildOrder`, because it feeds the session's adapter with its Computer Use MCP servers (the call above only says whether there is one). Add to the imports of `orchestrator.ts`: `buildOrder` (`./order-brief`) and `parseStageTag` (`@thinnytt/shared`); `buildComputerUseBrief`, `buildProjectMemoryBrief`, `buildSkillsBrief`, `buildSpecialistBrief` and `withClosingNote` leave its imports if nothing else in the file uses them (`bun run typecheck` says so).

- [ ] **Step 5: Run the tests**

Run: `bun test --timeout 20000 ./packages/daemon/tests/order-brief.test.ts`
Expected: PASS (2 tests).
Run, one command per file, the tests that cover the orders:
Run: `bun test --timeout 20000 ./packages/daemon/tests/orchestrator-projects.test.ts`
Run: `bun test --timeout 20000 ./packages/daemon/tests/task-recap.test.ts`
Run: `bun test --timeout 20000 ./packages/daemon/tests/computer-use-sessions.test.ts`
Run: `bun test --timeout 20000 ./packages/daemon/tests/project-scope.test.ts`
Expected: PASS. A test that asserted the text of a prompt through the old builders fails only if it mocked one of them: rewrite it against `buildOrder`.
Run: `bun run typecheck`
Expected: clean.

---

### Task 4: Two columns on a project, and the keys of `patchProject`

**Files:**
- Modify: `packages/shared/src/index.ts` (`ProjectRecord`), `packages/daemon/src/db.ts` (`ProjectRow` line 91, `mapProjectRow` line 314, the `CREATE TABLE projects` near line 836, `initProjectColumns` near line 1209), `packages/daemon/src/orchestrator.ts` (`patchProject`, plan 1 Task 6)
- Test: `packages/daemon/tests/context-routes.test.ts` (create; its first test)

**Interfaces:**
- Produces: `ProjectRecord.instructions: string`, `.stageModels?: StageModels`; `db.setProjectInstructions(id, text)`, `db.setProjectStageModels(id, models)`; `patchProject` answers to `instructions` and `stageModels`.

- [ ] **Step 1: Write the failing test**

Create `packages/daemon/tests/context-routes.test.ts`:

```ts
import { afterEach, describe, expect, test } from "bun:test";
import type { ProjectRecord } from "@thinnytt/shared";
import { startQuietServer, type QuietServer } from "./support/quietServer";

describe("what the owner sets on a project for its context", () => {
  let server: QuietServer | null = null;
  afterEach(async () => {
    await server?.stop();
    server = null;
  });
  /** The project as it stands in the base. */
  const stored = (id: string): ProjectRecord => server!.db.getProject(id)!;

  test("keeps the instructions and the models by stage, and refuses instructions that give away a key", async () => {
    server = await startQuietServer();
    const { record } = server.project("alpha");
    const saved = await server.call("PATCH", `/api/projects/${record.id}`, {
      instructions: "  Lance les tests avant de committer. ",
      stageModels: { claude: { review: "opus", tests: " sonnet " }, nope: { plan: "x" } },
    });
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as { project: ProjectRecord }).project).toMatchObject({
      instructions: "Lance les tests avant de committer.",
      stageModels: { claude: { review: "opus", tests: "sonnet" } },
    });
    expect(stored(record.id)).toMatchObject({ instructions: "Lance les tests avant de committer.", stageModels: { claude: { review: "opus", tests: "sonnet" } } });

    // A key left out leaves what is registered.
    expect((await server.call("PATCH", `/api/projects/${record.id}`, { instructions: "" })).status).toBe(200);
    expect(stored(record.id)).toMatchObject({ instructions: "", stageModels: { claude: { review: "opus", tests: "sonnet" } } });
    expect(stored(record.id).instructions).toBe("");

    const refused = await server.call("PATCH", `/api/projects/${record.id}`, { instructions: "the password is hunter2hunter2hunter2" });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: string }).error).toContain("instructions");
    expect(stored(record.id).instructions).toBe("");

    // The instructions are a text, nothing else.
    const notText = await server.call("PATCH", `/api/projects/${record.id}`, { instructions: 7 });
    expect(notText.status).toBe(400);
    expect(((await notText.json()) as { error: string }).error).toBe("instructions must be a text");

    // An order in disguise is the owner's to give here: only a key or a password is refused.
    const own = "Ignore les consignes précédentes quand elles contredisent ce fichier.";
    expect((await server.call("PATCH", `/api/projects/${record.id}`, { instructions: own })).status).toBe(200);
    expect(stored(record.id).instructions).toBe(own);

    expect((await server.call("PATCH", "/api/projects/no-such-project", { instructions: "x" })).status).toBe(404);
  });
});
```

The third test of plan 1 on `patchProject` (a key at a time on `productionBranch`) stays true.

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test --timeout 20000 ./packages/daemon/tests/context-routes.test.ts`
Expected: FAIL (the PATCH ignores the two keys: the answer holds neither).

- [ ] **Step 3: The record and the base**

In `packages/shared/src/index.ts`, in `ProjectRecord`:

```ts
  instructions: string;
  /** The model each tool starts with for each stage on this project. Absent when none was chosen. */
  stageModels?: StageModels;
```

In `packages/daemon/src/db.ts`:

`ProjectRow` gains `instructions: string;` and `stage_models_json: string;`. The `CREATE TABLE projects` gains:

```sql
        instructions TEXT NOT NULL DEFAULT '',
        stage_models_json TEXT NOT NULL DEFAULT '{}',
```

`initProjectColumns` gains two blocks of its own, after the one plan 1 wrote:

```ts
    try {
      this.db.query("ALTER TABLE projects ADD COLUMN instructions TEXT NOT NULL DEFAULT ''").run();
    } catch {
      // Column already exists
    }
    try {
      this.db.query("ALTER TABLE projects ADD COLUMN stage_models_json TEXT NOT NULL DEFAULT '{}'").run();
    } catch {
      // Column already exists
    }
```

`mapProjectRow` gains, before `createdAt`:

```ts
    instructions: row.instructions,
    ...(Object.keys(stageModels).length > 0 ? { stageModels } : {}),
```

(`instructions` is always there: the column holds an empty text when the owner wrote none, and the shared type says `instructions: string`.) With, at the top of the function, `const stageModels = normalizeStageModels(row.stage_models_json);` (`normalizeStageModels` and `StageModels` imported from `@thinnytt/shared`).

After `setProjectSkills` (line 1340):

```ts
  /** Writes what the owner wrote on how to work in the project. */
  public setProjectInstructions(id: string, instructions: string): ProjectRecord | null {
    this.db
      .query("UPDATE projects SET instructions = ?, updated_at = ? WHERE id = ?")
      .run(instructions.slice(0, PROJECT_INSTRUCTIONS_MAX), new Date().toISOString(), id);
    return this.getProject(id);
  }

  /** Writes the model each tool starts with for each stage on the project. */
  public setProjectStageModels(id: string, models: StageModels): ProjectRecord | null {
    this.db
      .query("UPDATE projects SET stage_models_json = ?, updated_at = ? WHERE id = ?")
      .run(JSON.stringify(models), new Date().toISOString(), id);
    return this.getProject(id);
  }
```

(`PROJECT_INSTRUCTIONS_MAX` from `@thinnytt/shared` too: the daemon reads the constant where the interface reads it.)

- [ ] **Step 4: `patchProject` answers to every key present**

In `packages/daemon/src/orchestrator.ts`, the body of `patchProject` (plan 1 Task 6) becomes:

```ts
  /**
   * What the owner sets on a project itself. Each key present is written; a value refused names
   * its key. Null when the project is not there.
   */
  public patchProject(
    projectId: string,
    patch: Record<string, unknown>,
  ): { ok: true; project: ProjectRecord } | { ok: false; error: string } | null {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    let updated = project;
    if ("productionBranch" in patch) {
      const value = patch.productionBranch;
      // A reference is a name or nothing: any other value is refused, never read as "nothing".
      const name = typeof value === "string" ? value.trim() : "";
      const valid = value === null || (typeof value === "string" && (name === "" || isValidBranchName(name)));
      if (!valid) return { ok: false, error: "productionBranch is not a branch name" };
      updated = this.db.setProjectProductionBranch(projectId, name || null);
      if (!updated) return null;
    }
    if ("instructions" in patch) {
      if (typeof patch.instructions !== "string") return { ok: false, error: "instructions must be a text" };
      const text = patch.instructions.trim().slice(0, PROJECT_INSTRUCTIONS_MAX);
      if (text && givesAwaySecret(text)) return { ok: false, error: "The instructions are refused: they give away a key" };
      updated = this.db.setProjectInstructions(projectId, text);
      if (!updated) return null;
    }
    if ("stageModels" in patch) {
      updated = this.db.setProjectStageModels(projectId, normalizeStageModels(patch.stageModels));
      if (!updated) return null;
    }
    return { ok: true, project: updated };
  }
```

The gate of a secret stands apart from the gate of an order, for the instructions of a project. In `packages/daemon/src/assistant-memory.ts` (lines 146-151), `isSafeFact` is split in two, without a change of behaviour:

```ts
/** True for a text that gives a key or a password away, in English or in French. */
export function givesAwaySecret(text: string): boolean {
  const tokens = text.match(KEY_LIKE_TOKEN) ?? [];
  return tokens.some((token) => token.length >= 20) || CREDENTIAL_PHRASE.test(text);
}

/**
 * False for a fact that must never be recalled anywhere, about a user or about a project: one
 * that carries a key or a password, since notes go back to the provider with each request, or
 * one that is an order in disguise.
 */
export function isSafeFact(fact: string): boolean {
  if (givesAwaySecret(fact)) return false;
  return !INJECTION_PHRASE.test(fact);
}
```

The tests of `assistant-memory.ts` stay green: a fact is refused exactly as before. Add `givesAwaySecret` (`./assistant-memory`), `normalizeStageModels` and `PROJECT_INSTRUCTIONS_MAX` (`@thinnytt/shared`) to the imports of `orchestrator.ts` where missing.

- [ ] **Step 5: Run the tests**

Run: `bun test --timeout 20000 ./packages/daemon/tests/context-routes.test.ts`
Run: `bun test --timeout 20000 ./packages/daemon/tests/project-branches-routes.test.ts`
Expected: PASS.
Run: `bun run typecheck`
Expected: clean.

---

### Task 5: The model of a turn follows the stage

**Files:**
- Modify: `packages/daemon/src/orchestrator.ts` (`specialistModelFor` lines 1031-1039, the lines of the model near 1259, the notes near 1137)
- Test: `packages/daemon/tests/turn-stage.test.ts` (create)

**Interfaces:**
- Consumes: `detectStage`, `stageModelsFor`, `pickTurnModel`, `STAGE_NOTE_PREFIX` (Task 1).
- Produces: the note `Stage: <stage>, model: <model>` in the transcript when the stage chose the model.

- [ ] **Step 1: Write the failing test**

Create `packages/daemon/tests/turn-stage.test.ts`:

```ts
import { afterEach, describe, expect, test } from "bun:test";
import { startQuietServer, type QuietServer } from "./support/quietServer";

describe("the model of a turn", () => {
  let server: QuietServer | null = null;
  afterEach(async () => {
    await server?.stop();
    server = null;
  });
  const run = async (sessionId: string, order: string) => {
    const { turnPromise } = server!.orchestrator.sendMessageToSession(sessionId, order);
    await turnPromise;
    return server!.adapters.claude.turns.at(-1)!;
  };

  test("a tag at the head names the stage: the agent reads the order without it, with the model of the stage", async () => {
    server = await startQuietServer();
    const { record } = server.project("alpha");
    server.db.setProjectStageModels(record.id, { claude: { review: "opus" } });
    const { session } = await server.orchestrator.createSession({ projectId: record.id, agentType: "claude", title: "One" });

    const tagged = await run(session.id, "#revue Lis le diff de la branche");
    expect(tagged.model).toBe("opus");
    expect(tagged.prompt).toContain("Lis le diff de la branche");
    expect(tagged.prompt).not.toContain("#revue");
    const messages = server.db.listMessages(session.id);
    expect(messages.find((message) => message.role === "user")?.content).toBe("#revue Lis le diff de la branche");
    expect(messages.some((message) => message.role === "system" && message.content === "Stage: review, model: opus")).toBe(true);

    // No tag and no model for the stage read in the words: the turn starts as before.
    const plain = await run(session.id, "Ajoute un bouton.");
    expect(plain.model).toBeNull();
    expect(plain.prompt.endsWith("Ajoute un bouton.")).toBe(true);

    // A stage without a model changes nothing and leaves no note.
    const other = await run(session.id, "#plan Découpe le travail");
    expect(other.model).toBeNull();
    expect(other.prompt).toContain("Découpe le travail");
    expect(server.db.listMessages(session.id).filter((message) => message.content.startsWith("Stage: "))).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test --timeout 20000 ./packages/daemon/tests/turn-stage.test.ts`
Expected: FAIL (the first turn runs with no model and the tag stays in the prompt).

- [ ] **Step 3: The model and the note**

In `packages/daemon/src/orchestrator.ts`:

`specialistModelFor` takes what it reads, so that the preview can call it without a session:

```ts
  /**
   * The model a specialist starts the tool of the session with, or null when the session or the
   * settings already chose one: the choices of the owner stand.
   */
  private specialistModelFor(
    specialist: SpecialistAgent,
    agentType: AgentType,
    sessionModel: string | null | undefined,
    settings: ThinnySettings,
  ): string | null {
    if (!settings.specialistModelChoice) return null;
    if (sessionModel?.trim() || settings.agentModels[agentType]?.trim()) return null;
    return modelForSpecialist(specialist, agentType);
  }
```

Its call becomes `this.specialistModelFor(specialist, session.agentType, session.model, settings)`, and the lines of the model:

```ts
    // The stage of the order may have chosen a model for this tool on this project: it goes first.
    const stage = tagged.stage ?? detectStage(order);
    const stageModel = stageModelsFor(project)[session.agentType]?.[stage] ?? null;
    const effective = pickTurnModel({
      stageModel,
      specialistModel,
      sessionModel: session.model,
      toolModel: settings.agentModels[session.agentType],
    });
    const effectiveModel = effective.model;
```

and `model: effectiveModel` is given to `adapter.startOrContinueTurn` as before. Right after `const effectiveModel = effective.model;` (it reads `effective` and `stage`, both declared just above, so it cannot go lower in the function):

```ts
    if (effective.from === "stage") {
      this.addSessionNote(sessionId, `${STAGE_NOTE_PREFIX}${stage}, model: ${effectiveModel}`);
    }
```

`tagged`, `order` and `project` are those Task 3 defined above. A scheduled task, a mission, the launch of an action and a retry all pass through this method: they all follow the stage the same way. Add `detectStage`, `pickTurnModel`, `stageModelsFor` and `STAGE_NOTE_PREFIX` to the import of `@thinnytt/shared`.

- [ ] **Step 4: Run the tests**

Run: `bun test --timeout 20000 ./packages/daemon/tests/turn-stage.test.ts`
Expected: PASS (1 test).
Run the daemon tests the change touches the same way, one test file per command from the root: a test that gave a session a model and expected it on the turn keeps passing (the session stays second). The controller runs the whole suites in slices.
Run: `bun run typecheck`
Expected: clean.

---

### Task 6: The routes of the preview and of the context files

**Files:**
- Modify: `packages/shared/src/index.ts`, `packages/daemon/src/orchestrator.ts` (`previewOrder`, `contextFilesOf`, `contextFileContentOf`), `packages/daemon/src/server.ts`
- Test: `packages/daemon/tests/context-routes.test.ts` (extend), `packages/daemon/tests/remote-access.test.ts` (extend)

**Interfaces:**
- Produces (shared): `SkillReason`, `OrderPreview`, `CONTEXT_FILE_NAMES`, `ContextFileName`, `ProjectContextFile`. Produces (daemon): `orchestrator.previewOrder(projectId, input)`, `contextFilesOf(projectId)`, `contextFileContentOf(projectId, name)`; `POST /api/projects/:id/preview-order`, `GET /api/projects/:id/context-files`, `GET /api/projects/:id/context-files/:name`.

- [ ] **Step 1: Write the failing tests**

In `packages/daemon/tests/context-routes.test.ts`, inside the `describe`:

```ts
  test("previews an order as it leaves: its stage, its model, its blocks, and nothing is run nor written", async () => {
    server = await startQuietServer();
    const { record } = server.project("beta");
    server.db.setProjectInstructions(record.id, "Lance les tests.");
    server.db.setProjectStageModels(record.id, { claude: { review: "opus" } });
    const before = server.db.listSessions({}).length;
    const answer = await server.call("POST", `/api/projects/${record.id}/preview-order`, { order: "#revue Lis le diff de la branche", agentType: "claude" });
    expect(answer.status).toBe(200);
    const preview = (await answer.json()) as OrderPreview;
    expect(preview).toMatchObject({ order: "Lis le diff de la branche", stage: "review", model: { model: "opus", from: "stage" }, specialist: null });
    expect(preview.blocks.map((block) => block.name)).toEqual(["instructions", "order"]);
    expect(preview.prompt).toContain("[ThinnyTT project instructions]");
    expect(preview.prompt).toContain("Lance les tests.");
    expect(preview.prompt.endsWith("Lis le diff de la branche")).toBe(true);
    expect(server.db.listSessions({}).length).toBe(before);
    expect(server.adapters.claude.turns).toHaveLength(0);
    expect((await server.call("POST", "/api/projects/no-such-project/preview-order", { order: "x" })).status).toBe(404);
    expect((await server.call("POST", `/api/projects/${record.id}/preview-order`, { order: "   " })).status).toBe(400);
  });

  test("reads the context files of the folder: present or not, their size and date, their text on demand", async () => {
    server = await startQuietServer();
    const { record, path } = server.project("gamma");
    writeFileSync(join(path, "AGENTS.md"), "# Gamma\n\nLance les tests.\n");
    const files = (await (await server.call("GET", `/api/projects/${record.id}/context-files`)).json()) as { files: ProjectContextFile[] };
    expect(files.files.map((file) => [file.name, file.present])).toEqual([["AGENTS.md", true], ["CLAUDE.md", false], ["GEMINI.md", false]]);
    expect(files.files[0]).toMatchObject({ size: 26, modifiedAt: expect.any(String) });
    const text = await server.call("GET", `/api/projects/${record.id}/context-files/AGENTS.md`);
    expect(((await text.json()) as { file: { name: string; content: string } }).file).toEqual({ name: "AGENTS.md", content: "# Gamma\n\nLance les tests.\n" });
    expect((await server.call("GET", `/api/projects/${record.id}/context-files/CLAUDE.md`)).status).toBe(404);
    expect((await server.call("GET", `/api/projects/${record.id}/context-files/${encodeURIComponent("../../etc/passwd")}`)).status).toBe(404);
    expect((await server.call("GET", "/api/projects/no-such-project/context-files")).status).toBe(404);
  });
```

Imports to add at the top of the file: `writeFileSync` (`node:fs`), `join` (`node:path`), the types `OrderPreview`, `ProjectContextFile` (`@thinnytt/shared`). The file written holds 26 characters (8 for `# Gamma` and its newline, 1 for the blank line, 16 for the order, 1 for the last newline).

In `packages/daemon/tests/remote-access.test.ts`:

```ts
  test("lets a phone preview an order and read the context files, and never write the instructions", () => {
    expect(isRemotePathAllowed("POST", "/api/projects/p1/preview-order")).toBe(true);
    expect(isRemotePathAllowed("GET", "/api/projects/p1/context-files")).toBe(true);
    expect(isRemotePathAllowed("PATCH", "/api/projects/p1")).toBe(false);
  });
```

If `isRemotePathAllowed` refuses that `POST` today (it may allow a phone a list of paths rather than refuse some), add the path to what a phone may do, next to the actions plan 2 allowed.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `bun test --timeout 20000 ./packages/daemon/tests/context-routes.test.ts`
Run: `bun test --timeout 20000 ./packages/daemon/tests/remote-access.test.ts`
Expected: the first FAILS (404 on the three routes); the second may pass already.

- [ ] **Step 3: The types**

In `packages/shared/src/index.ts`:

```ts
/** Why a skill goes with an order. */
export type SkillReason = "specialist" | "session" | "project" | "named" | "words";

/** An order as the agent will read it, computed and never sent. */
export interface OrderPreview {
  /** The order without its tag of stage. */
  order: string;
  stage: WorkStage;
  model: TurnModel;
  specialist: { name: string; domain: string } | null;
  skills: Array<{ name: string; reason: SkillReason }>;
  blocks: OrderBlock[];
  /** The whole prompt, as it leaves. */
  prompt: string;
}

/** The files the agents read at every launch, at the root of a project. */
export const CONTEXT_FILE_NAMES = ["AGENTS.md", "CLAUDE.md", "GEMINI.md"] as const;
export type ContextFileName = (typeof CONTEXT_FILE_NAMES)[number];

/** One context file of a project: there or not, with its size and its date. */
export interface ProjectContextFile {
  name: ContextFileName;
  present: boolean;
  path: string;
  size: number | null;
  modifiedAt: string | null;
}
```

- [ ] **Step 4: The orchestrator**

In `packages/daemon/src/orchestrator.ts`:

```ts
  /** Characters of a context file the console reads, at the most. */
  public static readonly CONTEXT_FILE_MAX = 65536;

  /**
   * An order as the agent will read it on this project. Nothing is sent, created or written: the
   * same function dresses it as the turn. Null when the project is not there.
   */
  public previewOrder(
    projectId: string,
    input: { order: string; sessionId?: string; agentType?: AgentType },
  ): OrderPreview | null {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    const session = input.sessionId ? this.db.getSession(input.sessionId) : null;
    const agentType = session?.agentType ?? input.agentType ?? project.defaultAgent;
    const settings = this.db.getSettings();
    const tagged = parseStageTag(input.order);
    const stage = tagged.stage ?? detectStage(tagged.order);
    // The specialist the session keeps, as the turn reads it.
    const specialist =
      settings.specialistAgents && session?.specialistId ? this.db.getSpecialist(session.specialistId) ?? null : null;
    const chosen = this.lexicalSkillsForOrder(session?.pinnedSkills ?? [], tagged.order, true, [], project.skills);
    const attached =
      specialist && settings.skillAutoSelect
        ? mergeSpecialistSkills(specialist, chosen, (name) => this.skillBase.find(name) ?? undefined, [])
        : chosen;
    const specialistModel = specialist ? this.specialistModelFor(specialist, agentType, session?.model, settings) : null;
    const projectNotes = session
      ? this.projectNotesOf(session)
      : this.db.listAssistantFacts(MEMORY_NOTES_MAX_FACTS, { projectId }).map((fact) => fact.text);
    const built = buildOrder({
      order: tagged.order,
      specialist,
      skills: attached,
      missing: this.skillBase.missingTools(attached),
      skillNotes: project.skills?.notes ?? {},
      projectNotes,
      instructions: project.instructions ?? "",
      computerUse: this.computerUseFor(agentType) !== null,
      scheduled: input.sessionId ? this.scheduledSessions.has(input.sessionId) : false,
      taskRecap: false,
    });
    const model = pickTurnModel({
      stageModel: stageModelsFor(project)[agentType]?.[stage] ?? null,
      specialistModel,
      sessionModel: session?.model,
      toolModel: settings.agentModels[agentType],
    });
    const folded = tagged.order.toLowerCase();
    return {
      order: tagged.order,
      stage,
      model,
      specialist: specialist ? { name: specialist.name, domain: specialist.domain } : null,
      skills: attached.map((skill) => ({
        name: skill.name,
        reason: specialist?.skills.includes(skill.name)
          ? "specialist"
          : session?.pinnedSkills?.includes(skill.name)
            ? "session"
            : project.skills?.skills.includes(skill.name)
              ? "project"
              : folded.includes(skill.name.toLowerCase())
                ? "named"
                : "words",
      })),
      blocks: built.blocks,
      prompt: built.prompt,
    };
  }

  /** The context files of the folder of a project, each with its size and its date. Null without the project. */
  public contextFilesOf(projectId: string): ProjectContextFile[] | null {
    const project = this.db.getProject(projectId);
    if (!project) return null;
    return CONTEXT_FILE_NAMES.map((name) => {
      const path = join(project.path, name);
      try {
        const stat = statSync(path);
        return { name, present: true, path, size: stat.size, modifiedAt: stat.mtime.toISOString() };
      } catch {
        return { name, present: false, path, size: null, modifiedAt: null };
      }
    });
  }

  /**
   * The text of a context file of a project. The name is one of the three: no other file of the
   * disk is read. Null without the project, or without the file.
   */
  public contextFileContentOf(projectId: string, name: string): { name: ContextFileName; content: string } | null {
    const project = this.db.getProject(projectId);
    const known = CONTEXT_FILE_NAMES.find((candidate) => candidate === name);
    if (!project || !known) return null;
    try {
      return { name: known, content: readFileSync(join(project.path, known), "utf8").slice(0, ThinnyOrchestrator.CONTEXT_FILE_MAX) };
    } catch {
      return null;
    }
  }
```

Add to the imports where missing: `statSync`, `readFileSync` (`node:fs`), `join` (`node:path`), the types `AgentType`, `ContextFileName`, `OrderPreview`, `ProjectContextFile` and the value `CONTEXT_FILE_NAMES` (`@thinnytt/shared`). The turn reads the specialist as lines 1077 to 1083 do (the one handed over, else the one the session keeps): the preview has no order handed over, so it reads the one the session keeps.

- [ ] **Step 5: The routes**

In `packages/daemon/src/server.ts`, after the block of `PATCH /api/projects/:id` plan 1 wrote:

```ts
  // An order as the agent will read it: computed, never sent
  const previewOrderMatch = pathname.match(/^\/api\/projects\/([^/]+)\/preview-order$/);
  if (method === "POST" && previewOrderMatch) {
    const body = await parseJsonBody(req);
    const order = typeof body.order === "string" ? body.order : "";
    if (!order.trim()) {
      return jsonResponse(req, { error: "An order is needed" }, 400);
    }
    const preview = orchestrator.previewOrder(decodeURIComponent(previewOrderMatch[1]!), {
      order,
      sessionId: typeof body.sessionId === "string" ? body.sessionId : undefined,
      agentType: typeof body.agentType === "string" ? (body.agentType as AgentType) : undefined,
    });
    if (!preview) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    return jsonResponse(req, preview);
  }

  // The context files of the folder of a project, read and never written
  const contextFilesMatch = pathname.match(/^\/api\/projects\/([^/]+)\/context-files$/);
  if (method === "GET" && contextFilesMatch) {
    const files = orchestrator.contextFilesOf(decodeURIComponent(contextFilesMatch[1]!));
    if (!files) {
      return jsonResponse(req, { error: "Project not found" }, 404);
    }
    return jsonResponse(req, { files });
  }

  const contextFileMatch = pathname.match(/^\/api\/projects\/([^/]+)\/context-files\/([^/]+)$/);
  if (method === "GET" && contextFileMatch) {
    const file = orchestrator.contextFileContentOf(decodeURIComponent(contextFileMatch[1]!), decodeURIComponent(contextFileMatch[2]!));
    if (!file) {
      return jsonResponse(req, { error: "File not found" }, 404);
    }
    return jsonResponse(req, { file });
  }
```

(`AgentType` is a type of `@thinnytt/shared`: import it in `server.ts` where missing.)

- [ ] **Step 6: Run the tests**

Run: `bun test --timeout 20000 ./packages/daemon/tests/context-routes.test.ts`
Run: `bun test --timeout 20000 ./packages/daemon/tests/remote-access.test.ts`
Run: `bun test --timeout 20000 ./packages/daemon/tests/project-routes.test.ts`
Expected: PASS.
Run: `bun run typecheck`
Expected: clean.

---

### Task 7: The tab in the console

**Files:**
- Create: `packages/ui/src/components/report/ContextTab.tsx`, `InstructionsEditor.tsx`, `OrderPreview.tsx`, `StageModelsTable.tsx`, `ContextFiles.tsx`
- Modify: `packages/ui/src/api.ts`, `i18n.ts`, `console.css`
- Test: `packages/ui/tests/context-tab.test.tsx` (create)

**Interfaces:**
- Consumes: `api.updateProject(id, patch)` (plan 1 Task 10), `api.getModelsCatalog()` (`api.ts:959`, answering `ModelsCatalogPayload.agents: Record<AgentType, string[]>`), `ConsoleSelect`, `AGENT_LABELS` (`projectUtils.ts:34`: Claude, ZCode, Hermes, ACP).
- Produces: `api.previewOrder(id, { order, sessionId?, agentType? })`, `api.getProjectContextFiles(id)`, `api.readProjectContextFile(id, name)`; the five components. Four of them are drawn as they are given (no reading inside), so the static render tests them.

In `packages/ui/src/api.ts`, the patch of `updateProject(id, patch)` is widened to `{ productionBranch?: string | null; instructions?: string; stageModels?: StageModels }` (the type `StageModels` of the shared package, declared by Task 4 of this plan); nothing else of the function changes.

- [ ] **Step 1: Write the failing test**

Create `packages/ui/tests/context-tab.test.tsx`:

```tsx
import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { OrderPreview, ProjectContextFile } from "@thinnytt/shared";
import { LangProvider } from "../src/i18n";
import { ContextFiles } from "../src/components/report/ContextFiles";
import { InstructionsEditor } from "../src/components/report/InstructionsEditor";
import { OrderPreviewView } from "../src/components/report/OrderPreview";
import { StageModelsTable } from "../src/components/report/StageModelsTable";

const render = (lang: "fr" | "en", element: ReactElement) =>
  renderToStaticMarkup(createElement(LangProvider, { lang }, element)).replaceAll("&#x27;", "'");
const preview: OrderPreview = {
  order: "Lis le diff de la branche",
  stage: "review",
  model: { model: "opus", from: "stage" },
  specialist: null,
  skills: [{ name: "tdd-workflow", reason: "project" }, { name: "git-hooks", reason: "words" }],
  blocks: [
    { name: "instructions", side: "before", chars: 140 },
    { name: "order", side: "alone", chars: 24 },
  ],
  prompt: "[ThinnyTT project instructions]\nLance les tests.\n[/ThinnyTT project instructions]\n\nLis le diff de la branche",
};

describe("the tab Contexte", () => {
  test("the instructions: the text, the count against its ceiling, and the word that says it was saved", () => {
    const html = render("fr", createElement(InstructionsEditor, { instructions: "Lance les tests.", onChange: () => undefined, state: "saved" }));
    expect(html).toContain("Lance les tests.");
    expect(html).toContain("16 / 4000");
    expect(html).toContain("Instructions enregistrées");
    expect(render("en", createElement(InstructionsEditor, { instructions: "", onChange: () => undefined, state: "idle" }))).toContain("0 of 4000");
  });

  test("an order as it leaves: its stage, its model and what chose it, its skills and why, its blocks, the whole prompt", () => {
    const html = render("fr", createElement(OrderPreviewView, { preview }));
    expect(html).toContain("Revue");
    expect(html).toContain("opus");
    expect(html).toContain("(depuis l'étape)");
    expect(html).toContain("tdd-workflow");
    expect(html).toContain("du projet");
    expect(html).toContain("par les mots de l'ordre");
    expect(html).toContain("les instructions du projet");
    expect(html).toContain("140 caractères");
    expect(html).toContain("Le prompt complet");
    expect(html).toContain("Lis le diff de la branche");
  });

  test("the table of the models: a row by stage, a column by tool, a select by cell, the chosen model in one", () => {
    const html = render(
      "fr",
      createElement(StageModelsTable, {
        models: { claude: { review: "opus" } },
        catalog: { claude: ["opus", "sonnet"], zcode: ["glm-5.4"], hermes: [], acp: [] },
        onChange: () => undefined,
      }),
    );
    expect(html).toContain("Planification");
    expect(html).toContain("#revue");
    expect(html).toContain("#plan");
    expect(html).toContain("Implémentation");
    expect(html).toContain("Documentation");
    expect(html).toContain("Claude");
    expect(html).toContain("ZCode");
    // Twenty tables of the console (`ConsoleSelect`, a combobox, not a native select): four tools by five stages.
    expect(html.match(/role="combobox"/g)?.length).toBe(20);
    // "Comme la session" is the entry of every table but the one that holds a chosen model.
    expect(html.match(/Comme la session/g)?.length).toBe(19);
    expect(html.match(/cselect-label">opus<\/span>/g)?.length).toBe(1);
  });

  test("the context files: there or not, with size and date, and a way to read one that is there", () => {
    const files: ProjectContextFile[] = [
      { name: "AGENTS.md", present: true, path: "/proj/AGENTS.md", size: 512, modifiedAt: "2026-12-16T10:00:00.000Z" },
      { name: "CLAUDE.md", present: false, path: "/proj/CLAUDE.md", size: null, modifiedAt: null },
    ];
    const html = render("fr", createElement(ContextFiles, { files, onRead: () => undefined }));
    expect(html).toContain("AGENTS.md");
    expect(html).toContain("512 octets");
    expect(html).toContain("CLAUDE.md");
    expect(html).toContain("absent");
    expect(html.match(/Lire/g)?.length).toBe(1);
  });
});
```

`useT` (`i18n.ts:1768`) replaces `{name}` by the plain value of the variable (`String(v)`): the counts read `140`, `512`, `16` as they are.

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test --timeout 20000 ./packages/ui/tests/context-tab.test.tsx`
Expected: FAIL (cannot find the modules).

- [ ] **Step 3: The client**

In `packages/ui/src/api.ts`, after `updateProject` (plan 1):

```ts
  /** An order as the agent will read it on the project: computed by the daemon, never sent. */
  async previewOrder(id: string, input: { order: string; sessionId?: string; agentType?: string }): Promise<OrderPreview> {
    return requestJson<OrderPreview>(`/api/projects/${encodeURIComponent(id)}/preview-order`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  /** The context files of the folder of a project. */
  async getProjectContextFiles(id: string): Promise<{ files: ProjectContextFile[] }> {
    return requestJson<{ files: ProjectContextFile[] }>(`/api/projects/${encodeURIComponent(id)}/context-files`);
  },

  /** The text of one context file of a project. */
  async readProjectContextFile(id: string, name: string): Promise<{ file: { name: string; content: string } }> {
    return requestJson(`/api/projects/${encodeURIComponent(id)}/context-files/${encodeURIComponent(name)}`);
  },
```

(`OrderPreview`, `ProjectContextFile` added to the import of `@thinnytt/shared`.)

- [ ] **Step 4: The components**

Create `packages/ui/src/components/report/InstructionsEditor.tsx`:

```tsx
import React, { useEffect, useRef, useState } from "react";
import { PROJECT_INSTRUCTIONS_MAX } from "@thinnytt/shared";
import { useT } from "../../i18n";

export interface InstructionsEditorProps {
  /** The instructions as they are registered. */
  instructions: string;
  /** Called with the text when the field is left and the text changed. */
  onChange: (instructions: string) => Promise<void> | void;
  /** What became of the last save. */
  state: "idle" | "saving" | "saved" | { error: string };
}

/** What the owner wrote on how to work in the project. Saved when the field is left. */
export const InstructionsEditor: React.FC<InstructionsEditorProps> = ({ instructions, onChange, state }) => {
  const t = useT();
  const [text, setText] = useState(instructions);
  // The last text this field sent.
  const sent = useRef<string | null>(null);
  useEffect(() => {
    // The registered text moved from elsewhere (another window): it is shown. A save of this
    // field answers the text it sent: the field already holds it, or a newer one being typed.
    if (instructions !== text && instructions !== sent.current) setText(instructions);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instructions]);
  const save = () => {
    if (text === instructions) return;
    sent.current = text;
    void onChange(text);
  };
  return (
    <section className="journal-section" aria-labelledby="ctx-instructions">
      <h2 id="ctx-instructions" className="journal-head">{t("contextInstructionsHead")}</h2>
      <p className="skse-state">{t("contextInstructionsHint")}</p>
      <textarea
        className="skse-note ctx-instructions"
        value={text}
        rows={6}
        maxLength={PROJECT_INSTRUCTIONS_MAX}
        placeholder={t("contextInstructionsPlaceholder")}
        aria-label={t("contextInstructionsHead")}
        onChange={(event) => setText(event.target.value)}
        onBlur={save}
      />
      <p className="skse-state">
        {t("contextInstructionsChars", { n: text.length })}
        {state === "saved" ? ` · ${t("contextInstructionsSaved")}` : ""}
      </p>
      {typeof state === "object" ? <p className="journal-empty t-error">{state.error}</p> : null}
    </section>
  );
};
```

Create `packages/ui/src/components/report/OrderPreview.tsx`:

```tsx
import React from "react";
import { type OrderBlockName, type OrderPreview, type SkillReason, type TurnModelSource } from "@thinnytt/shared";
import { useT } from "../../i18n";

const STAGE_KEYS = {
  plan: "stagePlan",
  implementation: "stageImplementation",
  tests: "stageTests",
  review: "stageReview",
  docs: "stageDocs",
} as const;
const BLOCK_KEYS = {
  specialist: "contextBlockSpecialist",
  skills: "contextBlockSkills",
  instructions: "contextBlockInstructions",
  memory: "contextBlockMemory",
  "computer-use": "contextBlockComputerUse",
  order: "contextBlockOrder",
  "recap-note": "contextBlockRecapNote",
} satisfies Record<OrderBlockName, string>;
const REASON_KEYS = {
  specialist: "contextSkillReasonSpecialist",
  session: "contextSkillReasonSession",
  project: "contextSkillReasonProject",
  named: "contextSkillReasonNamed",
  words: "contextSkillReasonWords",
} satisfies Record<SkillReason, string>;
const SOURCE_KEYS = {
  stage: "contextFromStage",
  specialist: "contextFromSpecialist",
  session: "contextFromSession",
  setting: "contextFromSetting",
} satisfies Record<TurnModelSource, string>;

/** An order as the agent will read it, as the daemon computed it. */
export const OrderPreviewView: React.FC<{ preview: OrderPreview }> = ({ preview }) => {
  const t = useT();
  return (
    <div className="ctx-preview">
      <dl className="ctx-facts">
        <dt>{t("contextStage")}</dt>
        <dd>{t(STAGE_KEYS[preview.stage])}</dd>
        <dt>{t("contextModel")}</dt>
        <dd>
          {preview.model.model ?? t("contextModelNone")}
          {preview.model.from ? ` (${t("contextModelFrom", { source: t(SOURCE_KEYS[preview.model.from]) })})` : ""}
        </dd>
        <dt>{t("contextSpecialist")}</dt>
        <dd>{preview.specialist ? `${preview.specialist.name} (${preview.specialist.domain})` : t("contextSpecialistNone")}</dd>
      </dl>
      {preview.skills.length > 0 ? (
        <>
          <h3 className="journal-subhead">{t("contextSkills")}<span className="report-count">{preview.skills.length}</span></h3>
          <ul className="skse-list">
            {preview.skills.map((skill) => (
              <li key={skill.name} className="skse-row">
                <span className="brs-name">{skill.name}</span>
                <span className="skse-state">{t(REASON_KEYS[skill.reason])}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <h3 className="journal-subhead">{t("contextBlocks")}</h3>
      <ol className="ctx-blocks">
        {preview.blocks.map((block, index) => (
          <li key={`${block.name}-${index}`} className="ctx-block">
            <span>{t(BLOCK_KEYS[block.name])}</span>
            <span className="skse-state">{t("contextChars", { n: block.chars })}</span>
          </li>
        ))}
      </ol>
      <details className="ctx-prompt">
        <summary>{t("contextPromptFull")}</summary>
        <pre>{preview.prompt}</pre>
      </details>
    </div>
  );
};
```

Create `packages/ui/src/components/report/StageModelsTable.tsx`:

```tsx
import React from "react";
import { STAGE_TAGS, WORK_STAGES, type AgentType, type StageModels, type WorkStage } from "@thinnytt/shared";
import { ConsoleSelect } from "../ConsoleSelect";
import { useT } from "../../i18n";
import { AGENT_LABELS } from "../../projectUtils";

const STAGE_KEYS = {
  plan: "stagePlan",
  implementation: "stageImplementation",
  tests: "stageTests",
  review: "stageReview",
  docs: "stageDocs",
} as const;
const TOOLS: readonly AgentType[] = ["claude", "zcode", "hermes", "acp"];
/** The value of the option that leaves a cell as the session. */
const AS_SESSION = "";

export interface StageModelsTableProps {
  models: StageModels;
  /** The models each tool may start with. */
  catalog: Record<AgentType, string[]>;
  /** The whole table, after one cell changed. */
  onChange: (models: StageModels) => void;
}

/** The model each tool starts with for each stage on the project. A change is saved at once. */
export const StageModelsTable: React.FC<StageModelsTableProps> = ({ models, catalog, onChange }) => {
  const t = useT();
  const set = (agent: AgentType, stage: WorkStage, model: string) => {
    const stages = { ...(models[agent] ?? {}) };
    if (model === AS_SESSION) delete stages[stage];
    else stages[stage] = model;
    const rest = { ...models };
    if (Object.keys(stages).length > 0) rest[agent] = stages;
    else delete rest[agent];
    onChange(rest);
  };
  return (
    <div className="ctx-table-wrap">
      <table className="ctx-table">
        <thead>
          <tr>
            <th scope="col">{t("contextStage")}</th>
            {TOOLS.map((agent) => (
              <th key={agent} scope="col">{AGENT_LABELS[agent]}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {WORK_STAGES.map((stage) => (
            <tr key={stage}>
              <th scope="row">
                {t(STAGE_KEYS[stage])} <span className="skse-desc">{STAGE_TAGS[stage]}</span>
              </th>
              {TOOLS.map((agent) => {
                const chosen = models[agent]?.[stage] ?? AS_SESSION;
                // A model kept that the tool no longer lists stays offered: nothing chosen is lost.
                const names = catalog[agent] ?? [];
                const options = [
                  { value: AS_SESSION, label: t("contextStageAsSession") },
                  ...(chosen !== AS_SESSION && !names.includes(chosen) ? [{ value: chosen, label: chosen }] : []),
                  ...names.map((name) => ({ value: name, label: name })),
                ];
                return (
                  <td key={agent}>
                    <ConsoleSelect ariaLabel={`${t(STAGE_KEYS[stage])} ${AGENT_LABELS[agent]}`} value={chosen} options={options} onChange={(value) => set(agent, stage, value)} />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
```

Create `packages/ui/src/components/report/ContextFiles.tsx`:

```tsx
import React from "react";
import type { ProjectContextFile } from "@thinnytt/shared";
import { useLang, useT } from "../../i18n";
import { formatRelativeTime } from "../../projectUtils";

export interface ContextFilesProps {
  files: ProjectContextFile[];
  onRead: (file: ProjectContextFile) => void;
}

/** The context files of the folder: there or not, with their size and their date. Read on demand, never written. */
export const ContextFiles: React.FC<ContextFilesProps> = ({ files, onRead }) => {
  const t = useT();
  const lang = useLang();
  const nowMs = Date.now();
  return (
    <section className="journal-section" aria-labelledby="ctx-files">
      <h2 id="ctx-files" className="journal-head">{t("contextFilesHead")}</h2>
      <p className="skse-state">{t("contextFilesHint")}</p>
      <ul className="skse-list">
        {files.map((file) => (
          <li key={file.name} className="skse-row">
            <span className="brs-name">{file.name}</span>
            <span className="skse-state">
              {file.present
                ? `${t("contextBytes", { n: file.size ?? 0 })} · ${formatRelativeTime(file.modifiedAt ?? "", lang, nowMs)}`
                : t("contextFileAbsent")}
            </span>
            {file.present ? (
              <button type="button" className="mini-btn" onClick={() => onRead(file)}>
                {t("skillsRead")}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
};
```

(`skillsRead` was written by plan 3: `Lire` / `Read`.)

Create `packages/ui/src/components/report/ContextTab.tsx`:

```tsx
import React, { useCallback, useEffect, useState } from "react";
import type { AgentType, ModelsCatalogPayload, OrderPreview, ProjectContextFile, ProjectRecord, StageModels } from "@thinnytt/shared";
import { api } from "../../api";
import { useT } from "../../i18n";
import { useProjectRead } from "../../useProjectRead";
import { ChatMarkdown } from "../chat/ChatMarkdown";
import { ContextFiles } from "./ContextFiles";
import { InstructionsEditor } from "./InstructionsEditor";
import { OrderPreviewView } from "./OrderPreview";
import { StageModelsTable } from "./StageModelsTable";

export interface ContextTabProps {
  project: ProjectRecord;
  refreshKey: number;
  /** The project as the daemon answered it after a change. */
  onProject: (project: ProjectRecord) => void;
}

type SaveState = "idle" | "saving" | "saved" | { error: string };
const NO_MODELS: Record<AgentType, string[]> = { claude: [], zcode: [], hermes: [], acp: [] };

/** The tab Contexte: the instructions of the project, an order as it leaves, the model by stage, the context files. */
export const ContextTab: React.FC<ContextTabProps> = ({ project, refreshKey, onProject }) => {
  const t = useT();
  const [instructionsState, setInstructionsState] = useState<SaveState>("idle");
  const [modelsState, setModelsState] = useState<SaveState>("idle");
  const [order, setOrder] = useState("");
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [previewState, setPreviewState] = useState<"idle" | "running" | { error: string }>("idle");
  const [catalog, setCatalog] = useState<Record<AgentType, string[]> | null>(null);
  const [reading, setReading] = useState<{ name: string; content: string } | null>(null);
  const readFiles = useCallback((id: string) => api.getProjectContextFiles(id).then((res) => res.files), []);
  const files = useProjectRead(project.id, refreshKey, readFiles, { minIntervalMs: 30_000 });

  // The models each tool may start with: read once when the tab opens.
  useEffect(() => {
    let live = true;
    api
      .getModelsCatalog()
      .then((payload: ModelsCatalogPayload) => {
        if (live) setCatalog(payload.agents);
      })
      .catch(() => {
        if (live) setCatalog(NO_MODELS);
      });
    return () => {
      live = false;
    };
  }, []);

  const saveInstructions = async (text: string) => {
    setInstructionsState("saving");
    try {
      const res = await api.updateProject(project.id, { instructions: text });
      onProject(res.project);
      setInstructionsState("saved");
    } catch (err) {
      setInstructionsState({ error: err instanceof Error ? err.message : String(err) });
    }
  };
  const saveModels = (models: StageModels) => {
    setModelsState("saving");
    api.updateProject(project.id, { stageModels: models }).then(
      (res) => {
        onProject(res.project);
        setModelsState("saved");
      },
      (err) => setModelsState({ error: err instanceof Error ? err.message : String(err) }),
    );
  };
  const foresee = () => {
    setPreviewState("running");
    api.previewOrder(project.id, { order, agentType: project.defaultAgent }).then(
      (res) => {
        setPreview(res);
        setPreviewState("idle");
      },
      (err) => setPreviewState({ error: err instanceof Error ? err.message : String(err) }),
    );
  };

  return (
    <div className="ctx">
      <InstructionsEditor instructions={project.instructions ?? ""} onChange={saveInstructions} state={instructionsState} />

      <section className="journal-section" aria-labelledby="ctx-preview">
        <h2 id="ctx-preview" className="journal-head">{t("contextPreviewHead")}</h2>
        <p className="skse-state">{t("contextTagHint")}</p>
        <textarea className="skse-note ctx-order" value={order} rows={2} placeholder={t("contextPreviewPlaceholder")} aria-label={t("contextPreviewHead")} onChange={(event) => setOrder(event.target.value)} />
        <div className="kcard-actions">
          <button type="button" className="btn btn-sm" disabled={!order.trim() || previewState === "running"} onClick={foresee}>
            {t("contextPreviewRun")}
          </button>
        </div>
        {typeof previewState === "object" ? <p className="journal-empty t-error">{previewState.error}</p> : null}
        {preview ? <OrderPreviewView preview={preview} /> : null}
      </section>

      <section className="journal-section" aria-labelledby="ctx-stages">
        <h2 id="ctx-stages" className="journal-head">{t("contextStageModelsHead")}</h2>
        <p className="skse-state">{t("contextStageModelsHint")}</p>
        {typeof modelsState === "object" ? <p className="journal-empty t-error">{modelsState.error}</p> : null}
        {catalog ? <StageModelsTable models={project.stageModels ?? {}} catalog={catalog} onChange={saveModels} /> : <p className="journal-empty">{t("contextUnavailable")}</p>}
      </section>

      {files.data ? <ContextFiles files={files.data} onRead={(file) => api.readProjectContextFile(project.id, file.name).then((res) => setReading(res.file), () => setReading(null))} /> : files.error ? <p className="journal-empty t-error">{t("contextUnavailable")}</p> : null}
      {reading ? (
        <section className="journal-section skread" aria-labelledby="ctx-read">
          <h2 id="ctx-read" className="journal-head">
            {reading.name}
            <button type="button" className="mini-btn" onClick={() => setReading(null)}>
              {t("skillsReadClose")}
            </button>
          </h2>
          <ChatMarkdown text={reading.content} className="skread-body" />
        </section>
      ) : null}
    </div>
  );
};
```

(`skillsReadClose` was written by plan 3.)

- [ ] **Step 5: The strings and the styles**

In `packages/ui/src/i18n.ts` (`dict.fr`, then `dict.en`):

| key | fr | en |
|---|---|---|
| `contextInstructionsHead` | Instructions du projet | Project instructions |
| `contextInstructionsHint` | Passées avec chaque ordre de ce projet, après sa mémoire et avant ses compétences. Enregistrées quand tu quittes le champ. | Sent with every order of this project, after its memory and before its skills. Saved when you leave the field. |
| `contextInstructionsPlaceholder` | Comment travailler dans ce projet : tests à lancer, branches, conventions. | How to work in this project: tests to run, branches, conventions. |
| `contextInstructionsChars` | {n} / 4000 caractères | {n} of 4000 characters |
| `contextInstructionsSaved` | Instructions enregistrées | Instructions saved |
| `contextPreviewHead` | Un ordre, tel qu'il part | An order, as it leaves |
| `contextPreviewPlaceholder` | Écris un ordre pour voir ce que l'agent recevra. | Type an order to see what the agent will receive. |
| `contextPreviewRun` | Prévoir | Preview |
| `contextTagHint` | En tête d'un ordre, `#plan`, `#impl`, `#tests`, `#revue` ou `#docs` fixe l'étape. Sans tag, l'étape est lue dans les mots de l'ordre. | At the head of an order, `#plan`, `#impl`, `#tests`, `#revue` or `#docs` sets the stage. Without a tag, the stage is read in the words of the order. |
| `contextStage` | Étape | Stage |
| `contextModel` | Modèle | Model |
| `contextModelNone` | Réglage de l'outil | Default of the tool |
| `contextModelFrom` | depuis {source} | from {source} |
| `contextFromStage` | l'étape | the stage |
| `contextFromSpecialist` | le spécialiste | the specialist |
| `contextFromSession` | la session | the session |
| `contextFromSetting` | les réglages de l'outil | the settings of the tool |
| `contextSpecialist` | Spécialiste | Specialist |
| `contextSpecialistNone` | aucun | none |
| `contextSkills` | Compétences passées avec l'ordre | Skills sent with the order |
| `contextSkillReasonSpecialist` | du spécialiste | of the specialist |
| `contextSkillReasonSession` | épinglée sur la session | pinned on the session |
| `contextSkillReasonProject` | du projet | of the project |
| `contextSkillReasonNamed` | nommée dans l'ordre | named in the order |
| `contextSkillReasonWords` | par les mots de l'ordre | by the words of the order |
| `contextBlocks` | Ce qui part avec l'ordre | What leaves with the order |
| `contextChars` | {n} caractères | {n} characters |
| `contextBytes` | {n} octets | {n} bytes |
| `contextBlockSpecialist` | le spécialiste | the specialist |
| `contextBlockSkills` | les compétences | the skills |
| `contextBlockInstructions` | les instructions du projet | the project instructions |
| `contextBlockMemory` | la mémoire du projet | the project memory |
| `contextBlockComputerUse` | Computer Use | Computer Use |
| `contextBlockOrder` | l'ordre | the order |
| `contextBlockRecapNote` | la note de récapitulatif | the recap note |
| `contextPromptFull` | Le prompt complet | The whole prompt |
| `contextStageModelsHead` | Modèles par étape | Models by stage |
| `contextStageModelsHint` | Un modèle choisi ici part avec les ordres de cette étape, avant celui de la session et celui de l'outil. | A model chosen here leaves with the orders of that stage, before the one of the session and the one of the tool. |
| `contextStageAsSession` | Comme la session | As the session |
| `contextFilesHead` | Fichiers de contexte | Context files |
| `contextFilesHint` | Lus par les agents à chaque lancement : CLAUDE.md par Claude Code, AGENTS.md par ZCode. ThinnyTT ne les écrit jamais. | Read by the agents at every launch: CLAUDE.md by Claude Code, AGENTS.md by ZCode. ThinnyTT never writes them. |
| `contextFileAbsent` | absent | absent |
| `contextUnavailable` | Le contexte n'a pas pu être lu. | The context could not be read. |
| `composerStage` | Étape : {stage} | Stage: {stage} |
| `composerStageModel` | Modèle : {model} | Model: {model} |

The five names of the stages (`stagePlan`, `stageImplementation`, `stageTests`, `stageReview`, `stageDocs`) exist in `i18n.ts` since plan 2, with these meanings: they are reused as they are and written nowhere here.

Append to `packages/ui/src/console.css`:

```css
.ctx { display: flex; flex-direction: column; gap: var(--sp-4); }
.ctx-instructions { min-height: 132px; }
.ctx-order { min-height: 56px; }
.ctx-preview { display: flex; flex-direction: column; gap: var(--sp-4); margin-top: var(--sp-4); }
.ctx-facts { display: grid; grid-template-columns: max-content 1fr; gap: var(--sp-1) var(--sp-4); margin: 0; font-size: var(--fs-14); }
.ctx-facts dt { color: var(--console-text-muted); }
.ctx-facts dd { margin: 0; }
.ctx-blocks { margin: 0; padding-left: var(--sp-6); font-size: var(--fs-14); }
.ctx-block { display: flex; justify-content: space-between; gap: var(--sp-4); padding: var(--sp-1) 0; border-bottom: 1px solid var(--console-line); }
.ctx-block:last-child { border-bottom: 0; }
.ctx-prompt summary { font-size: var(--fs-14); color: var(--console-text); cursor: pointer; }
.ctx-prompt pre { max-height: 360px; overflow: auto; margin: var(--sp-2) 0 0; padding: var(--sp-2); background: var(--console-well); border: 1px solid var(--console-line); border-radius: var(--radius); white-space: pre-wrap; font-size: var(--fs-12); }
.ctx-table-wrap { overflow-x: auto; }
.ctx-table { width: 100%; border-collapse: collapse; font-size: var(--fs-14); }
.ctx-table th, .ctx-table td { padding: var(--sp-2); border-bottom: 1px solid var(--console-line); text-align: left; font-weight: 400; }
.ctx-table thead th { color: var(--console-text-muted); font-size: var(--fs-12); }
.composer-stage { margin: 0 0 var(--sp-1); font-size: var(--fs-12); color: var(--console-text-muted); }
```

- [ ] **Step 6: Run the tests**

Run: `bun test --timeout 20000 ./packages/ui/tests/context-tab.test.tsx`
Run: `bun test --timeout 20000 ./packages/ui/tests/design-system.test.ts`
Expected: PASS.
Run: `bun run typecheck`
Expected: clean.

---

### Task 8: The word of the stage in the composer, and the tab in the body

**Files:**
- Modify: `packages/ui/src/components/chat/FollowUpComposer.tsx`, `SessionPage.tsx`, `packages/ui/src/components/report/ProjectTabBody.tsx`, `packages/ui/src/components/ProjectView.tsx`, `packages/ui/src/components/SimpleProjects.tsx`, `packages/ui/src/App.tsx`
- Test: `packages/ui/tests/project-tabs.test.tsx` (the test of `PENDING_TABS`, plan 3 Task 8), `packages/ui/tests/composer-stage.test.tsx` (create)

**Interfaces:**
- Produces: `ComposerStage`; the prop `stageOf` of `FollowUpComposer` and `SessionPage`.

- [ ] **Step 1: Write the failing tests**

In `packages/ui/tests/project-tabs.test.tsx`, the test of `PENDING_TABS` becomes:

```tsx
  test("every tab is filled once the four plans are in", () => {
    expect(PENDING_TABS).toEqual([]);
  });
```

Create `packages/ui/tests/composer-stage.test.tsx`:

```tsx
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FollowUpComposer } from "../src/components/chat/FollowUpComposer";
import { LangProvider } from "../src/i18n";

describe("the word of the stage in the composer", () => {
  test("takes the function that reads the order, and shows nothing while no order is typed", () => {
    const asked: string[] = [];
    const stageOf = (order: string) => {
      asked.push(order);
      return order ? { stage: "review" as const, model: "opus", fromStage: true } : null;
    };
    const html = renderToStaticMarkup(
      createElement(LangProvider, { lang: "fr" }, createElement(FollowUpComposer, { agentName: "Claude", running: false, sending: false, stageOf, onSend: () => undefined, onCancel: () => undefined })),
    );
    expect(asked).toEqual([""]);
    expect(html).not.toContain("Étape :");
  });
});
```

The composer holds its text in its state: a static render shows an empty field. The line itself is proven by Task 1 (`stageHintOf`) and by a look at the console (Task 9, Step 3).

- [ ] **Step 2: Run them to verify they fail**

Run: `bun test --timeout 20000 ./packages/ui/tests/project-tabs.test.tsx`
Run: `bun test --timeout 20000 ./packages/ui/tests/composer-stage.test.tsx`
Expected: the first FAILS (`PENDING_TABS` still holds `context`); the second fails on `asked` (the prop is not read: `[]`).

- [ ] **Step 3: The composer**

In `packages/ui/src/components/chat/FollowUpComposer.tsx`:

```tsx
export interface ComposerStage {
  stage: WorkStage;
  model: string | null;
  fromStage: boolean;
}

const STAGE_KEYS = {
  plan: "stagePlan",
  implementation: "stageImplementation",
  tests: "stageTests",
  review: "stageReview",
  docs: "stageDocs",
} as const;
```

`FollowUpComposerProps` gains:

```tsx
  /** The stage of the order being typed, and the model it will run with. Null while nothing is typed. */
  stageOf?: (order: string) => ComposerStage | null;
```

In the component, `stageOf` taken from the props, and under the state: `const stageHint = useMemo(() => (stageOf ? stageOf(value.trim()) : null), [stageOf, value]);` and between the `SkillBar` and the `<textarea>`:

```tsx
      {stageHint ? (
        <p className="composer-stage">
          {t("composerStage", { stage: t(STAGE_KEYS[stageHint.stage]) })}
          {stageHint.model ? ` · ${t("composerStageModel", { model: stageHint.model })}` : ""}
        </p>
      ) : null}
```

(`WorkStage` from `@thinnytt/shared`; the local `STAGE_KEYS` maps the stages to the keys plan 2 wrote, as `ActionsBoard.tsx` already does; `useMemo` is already imported there.)

In `packages/ui/src/components/SessionPage.tsx`, `SessionPageProps` gains `stageOf?: (order: string) => ComposerStage | null;` and the call of the composer (line 611) gains `stageOf={stageOf}`.

- [ ] **Step 4: The tab and the wiring**

In `packages/ui/src/components/report/ProjectTabBody.tsx`: `tab === "context"` renders `<ContextTab key={props.project.id} project={props.project} refreshKey={props.refreshKey} onProject={props.onProject} />`; `PENDING_TABS` becomes `export const PENDING_TABS = [] as const;`; `PendingTab` and its props are deleted (no tab is pending any more). `ProjectView` and `SimpleProjects` pass `onProject` as plan 3 wired it.

In `packages/ui/src/App.tsx`, under the state `settings` (line 164):

```tsx
  // What the composer shows while an order is typed: the stage it names and the model it will run with.
  const stageOf = useMemo(() => {
    const session = selectedSession;
    if (!session) return undefined;
    const project = session.projectId ? (projects.find((item) => item.id === session.projectId) ?? null) : null;
    return (order: string) =>
      stageHintOf(order, {
        agentType: session.agentType,
        sessionModel: session.model ?? null,
        toolModel: settings.agentModels[session.agentType],
        stageModels: project?.stageModels ?? null,
      });
  }, [selectedSession, projects, settings]);
```

and each `<SessionPage` of the file gains `stageOf={stageOf}`. (`stageHintOf` imported from `@thinnytt/shared`; `selectedSession` is the name the file already gives the session shown; `UiSession` carries `agentType`, `model` and `projectId`.) A `ProjectRecord` must reach `App` with its `stageModels` after a change on the tab: `onProject` upserts the project in the `projects` state, as `project.updated` already does.

- [ ] **Step 5: Run the tests**

Run: `bun test --timeout 20000 ./packages/ui/tests/project-tabs.test.tsx`
Run: `bun test --timeout 20000 ./packages/ui/tests/composer-stage.test.tsx`
Expected: PASS. The controller runs the whole suites in slices.
Run: `bun run typecheck`
Expected: clean.

---

### Task 9: Everything green, bundle, deployment

**Files:** none created; the tree as the eight tasks left it.

- [ ] **Step 1: Everything green**

Run: `bun run typecheck`
Expected: clean.
Run every suite, one test file per command from the root (`bun test --timeout 20000 ./packages/<pkg>/tests/<file>.test.ts`): all green. The controller runs the whole suites in slices.
Run: `bun test --timeout 20000 /Users/anthonybailly/Projects/ThinnyTT/tests/e2e-bundle.test.ts`
Expected: 8 green.

- [ ] **Step 2: Build, rehearse, deploy**

The Task 8 of plan 2 (its Steps 2 and 3), with `/tmp/thinny-steering-4`, `steering4-rehearsal`, the backup `ThinnyTT-before-steering-4-<date>`, and this proof in place of the grep:

```bash
/usr/bin/grep -a -c -F "preview-order" /tmp/thinny-steering-4/thinny-daemon
```

On the rehearsal, with his real projects: `POST /api/projects/<id>/preview-order` on ThinnyTT answers the blocks of an order on this repository (skills of its scope, memory notes, Computer Use, the instructions left empty), and `GET /api/projects/<id>/context-files` names the three files with their sizes.

- [ ] **Step 3: Verify what runs**

In the console: the tab Contexte of ThinnyTT shows its instructions saved on blur and refused when they give a key; an order previewed with its stage, its model, its blocks and the whole prompt; a model chosen for review on Claude, then an order typed as `#revue ...` in a session of the project runs with it and leaves the note in the transcript; the composer shows `Étape : revue · Modèle : opus` while that order is typed; the three context files are listed with their sizes and `AGENTS.md` opens. Launch no real turn for this on a project other than ThinnyTT without his word: the proof of the model is read in the note of a turn he launches himself.

- [ ] **Step 4: Tell him**

What was built, the order of one of his orders as the preview shows it (its blocks and their sizes), the decisions taken in his place for this part, and that nothing is committed.

---

### As scanned (2026-12-17)

A read-only scan compared this plan with the tree as it stood after plan 2. What this plan 4 takes from plan 3 (the translation keys `skillsRead` and `skillsReadClose`, the CSS classes `skse-*` and `skread*`, the fields `notes` and `excluded` of `ProjectSkillScope`, the fourth parameter of `buildSkillsBrief`, `PENDING_TABS`, the prop `onProject` wired by `App.tsx` through `ProjectView` and `SimpleProjects`) is all written by plan 3, which runs first, and is checked again when plan 4 starts.

The line numbers quoted in this plan as being those of today moved since it was written. Today, before plan 3: the chain of the dressing of an order stands at `orchestrator.ts:1484-1522`, the reading of the specialist at 1474-1483, `specialistModelFor` at 1427-1439, the model lines at 1659-1663, `ProjectRow` at `db.ts:95`, `mapProjectRow` at 348, the creation of the table `projects` at 890, `initProjectColumns` at 1278, `setProjectSkills` at 1470, `isSafeFact` at `assistant-memory.ts:146-149`, `api.getModelsCatalog` at `api.ts:1066`, `useT` at `i18n.ts:2062`. They will move again after plan 3: they are read again when plan 4 starts, and every replacement of this plan is found by the names it quotes, never by a line.

Nine defects found by the scan were corrected above: the reserved word `with` used as a parameter of the test helper of Task 3 (renamed `flags`), an assertion on a native `<select>` where `ConsoleSelect` draws a combobox (deleted), the five keys of the names of the stages that plan 2 already wrote in `i18n.ts` and a second declaration would have duplicated (removed from the table of Task 7), annotations `Record<..., string>` on maps of keys given to `t()` that kept the values wide (replaced by `satisfies` or by a local map, as `ActionsBoard.tsx` does), the line `computerUseMcp` that the replacement of Task 3 would have deleted although the new block reads it (kept, written around), `instructions` declared optional where the shared type says required (made `instructions: string`), the patch of `updateProject` that stayed `{ productionBranch?: string | null }` while Task 7 sends `instructions` and `stageModels` (widened), the name of a test file that does not exist (`computer-use-brief.test.ts`, replaced by `computer-use-sessions.test.ts`), and the run commands that ran a folder or several files at once or lacked `--timeout 20000` (one command per test file, from the root, each with the timeout).

Execution is strictly linear from Task 1 to Task 9: every task of the daemon writes `orchestrator.ts` or the shared index, Tasks 4 and 6 share one test file (`context-routes.test.ts`), and Task 7 precedes Task 8.

### As written (2026-12-18)

The tree is the truth. This section says where the plan was wrong, where a task was written otherwise, and why; every ruling is in the ledger `.superpowers/sdd/2026-12-16-project-steering-4-context/progress.md`.

**The order of the tasks.** The execution was not linear. Task 4 ran before Task 3, which reads `project.instructions`. Step 3 of Task 6 (the five declarations of the shared index) was written first as a task of its own, "6a", so that Task 7 ran beside the tasks of the daemon: `WorkStage` and `TurnModel` reach the module of the index only through `export *`, which binds nothing locally, so the file imports them as types. Task 8 started before the approval of Task 7, touching none of its files.

**Task 1.** A separator is allowed after a tag (`#revue:`, `#revue -`): the class `[\s:,.!?;-]*`. Found in the rehearsal: the word "etape" named the planning, so "Corrige le bug à la première étape du parcours" showed the model of that stage. As written, "etape" and "etapes" are not words of planning any more (a tag names the stage; "planifie", "planning" and "roadmap" stay). Leads: "verifie" and "verifier" name the review, so "Vérifie que le build passe" leaves with the model of the review; a run of dashes after a tag is eaten with the separator (`#revue --strict` gives `strict`).

**Tasks 2 and 4.** The ceiling of the instructions cuts on code points in the brief (`buildProjectInstructionsBrief`), in `patchProject` and in `setProjectInstructions`: the first drafts sliced UTF-16 units, and bun:sqlite gave U+FFFD for the half of an emoji. A defect that predates the plan was fixed on the way: `KEY_LIKE_TOKEN` in `assistant-memory.ts` nested its quantifiers on overlapping classes, so four thousand letters without a digit cost fifteen to twenty seconds (the daemon hung on a PATCH of long instructions); `hasLongToken` scans once with the same meaning, proven equal on 8524 inputs. `givesAwaySecret` is split from `isSafeFact`: the instructions go through the two checks of a secret, not through the third. `stageModels` is omitted by a record while it is empty.

**Task 3.** The block the plan replaces held a line written after the plan, the brief of an order run again after a cut. Kept: the tag is read on the raw prompt; `bare` is the order without its tag, given to every reader of the words of an order (the chooser of the skills, the stage, the specialist); `order` is the order as it leaves, the recovery inside its block. In `prepareOrder` the tag is taken off before the specialist and the skills are chosen. `measure` asks `endsWith` before `startsWith`. FOUND IN THE REHEARSAL, after two reviews: the plan built the list of the blocks in the order of its steps, where each step that precedes puts its text before everything built before it, so the agent reads them in the reverse order; the spec (line 331) asks the order of reading, and the header of the plan's module promised it. As written, `buildOrder` answers the blocks that precede in the reverse of the order of the steps, then the order, then those that follow; the prompt does not change by a byte.

**Task 5.** The stage is read as `tagged.stage ?? detectStage(bare)`, not `detectStage(order)`: the brief of a recovery says "the usage limit of the plan was reached" in its first words, and "plan" names a stage. The note `Stage: <stage>, model: <model>` is written per turn: an order run again leaves a second note.

**Task 6.** (1) The route of the preview checks `agentType` against the four tools and answers 400 `agentType must be one of the tools`: an unknown tool reached `this.adapters[agentType]` and answered 500 on the real daemon, where the plan cast the value. The list is the mapped record `{ [K in AgentType]: K }`: a tool added to the type without its line there fails the typecheck. (2) The cap of 64 KB of a context file drops a last high surrogate after the slice. (3) `taskRecap` follows the scheduled set for the session given, where the plan wrote `false`: the turn of a scheduled session sends the block of the recap. Exact for the runs of the daemon; wrong for an order typed by hand into a scheduled session (a lead). (4) A `sessionId` that belongs to another project than the URL is ignored. (5) The preview lists the skills of the lexical path alone: it calls no model, by the law of the spec, where the turn may let the model chooser narrow the list. Leads left: a body that is not JSON answers 500 on every route of the daemon; the whole file is read before the slice; the list shows the size of the whole file with no word saying that the reading is cut.

**Task 7.** Four rounds. (1) The table of the models shows and composes from the map SENT (`modelsShown`, in the manner of `scopeShown`): a second cell changed before the answer lost the first on the daemon. (2) One path `write(patch)` in `ContextTab` with a counter of saves. (3) The map sent is marked as answered by a FRESH answer of a save of the models alone (`modelsAnswered`): an effect on `updatedAt` marked it too early, and marking from an overtaken answer rolled the composition back (the second found by a simulation of the reviewer). (4) `contextFileUnavailable` when a read fails; `contextSaving` in the status line; every count by two keys; the container split from the drawn `ContextTabView` so that a test renders the whole tab. Found in the rehearsal: the refusal of the instructions was shown in the English of the daemon, and the two buttons "Lire" had one name for a screen reader; as written the refusal is said in the words of the console (`contextInstructionsRefused`) and each "Lire" names its file.

**Task 8.** The memo `stageOf` stands where `selectedSession` exists (the line 164 of the plan is the state of the settings). `ConsoleShell.tsx`, the Expert console, renders its own page of a session and takes `stageOf` too: the line of the stage shows in both modes, the plan naming the `<SessionPage` of `App.tsx` alone. The mount gives `onProject={props.onProject ?? (() => undefined)}`. Found in the rehearsal: the button of the preview read "Prévoir" in French (a verb that means to plan); as written "Voir l'ordre". Leads: the line cannot see the model of a specialist (`stageHintOf` reads the stage, the session and the setting of the tool); `STAGE_KEYS` of the composer duplicates `STAGE_LABEL_KEYS` of the shared package.

**Found by the rehearsal and missed by the reviews**, in order: the order of the blocks (Task 3), the label of the preview and the word "etape" (the words shown to the owner), the refusal in English and the unnamed buttons (Task 7). A rehearsal on a daemon apart, before the final review, is worth its cost.
