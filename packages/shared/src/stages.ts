/**
 * The stage of an order (planning, implementation, tests, review, documentation) and the model
 * each tool starts with for it. Pure: the daemon reads the order and the project, the interface
 * shows the same reading while the order is typed.
 */
import { WORK_STAGES, type WorkStage } from "./actions";
import type { AgentType } from "./index";

/** The tools a model may be chosen for. */
const TOOLS: readonly AgentType[] = ["thinny", "claude", "zcode", "hermes", "acp"];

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
 * documentation, planning. An order that names none runs as implementation. "etape" is not a word
 * of planning: "à la première étape" is an ordinary order (a tag names the stage when wanted).
 */
const STAGE_WORDS: Record<WorkStage, readonly string[]> = {
  review: ["revue", "review", "relecture", "relire", "relis", "verifie", "verifier", "inspecte", "audit"],
  tests: ["test", "tests", "tdd", "couverture", "coverage"],
  docs: ["documentation", "documente", "documenter", "readme", "doc", "docs"],
  plan: ["plan", "planifie", "planifier", "planification", "planning", "roadmap"],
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
const STAGE_TAG = /^#([^\s#,.:;!?]{1,24})[\s:,.!?;-]*/u;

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
