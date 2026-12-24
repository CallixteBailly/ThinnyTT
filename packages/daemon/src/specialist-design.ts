/**
 * The profile of a specialist, as it is written the first time an order needs one. A model reads
 * the order and the skills preselected for it and answers with a JSON object; without a model, or
 * when it answers nothing usable in time, the words of the order alone write a plain profile. Pure
 * functions, on the model of skill-choice.ts: the registry holds the specialists, the supervisor
 * asks its model, the orchestrator briefs the orders.
 */
import {
  AGENT_MODEL_PRESETS,
  AGENT_TIERS,
  type AgentTier,
  type AgentType,
  type BaseSkill,
  type SpecialistAgent,
  TIER_MODELS,
} from "@thinnytt/shared";
import { requestTokens } from "./skill-match";
import { normalizeTriggers } from "./specialist-match";
import type { SkillCandidate } from "./skill-base";

/** How long the writing of a profile may take before the words of the order write it alone. */
export const SPECIALIST_DESIGN_TIMEOUT_MS = 12000;
/** Room for a JSON object of a few short fields, and for the reasoning a model writes first. */
export const SPECIALIST_DESIGN_MAX_TOKENS = 4000;
/** Characters kept from an order handed to the model. */
const ORDER_MAX_CHARS = 2000;

export const SPECIALIST_NAME_MAX = 60;
export const SPECIALIST_DOMAIN_MAX = 160;
export const SPECIALIST_MISSION_MAX = 400;
export const SPECIALIST_INSTRUCTIONS_MAX = 1200;
/** Skills a specialist works with, at the most. */
export const SPECIALIST_SKILLS_MAX = 5;
/** Skills briefed with an order once those of its specialist and those of the order are joined. */
export const BRIEFED_SKILLS_MAX = 5;

export const SPECIALIST_DESIGN_PROMPT = [
  "You write the profile of a specialist for a line of work, from the first order that needs it.",
  "Answer with ONLY a JSON object with these keys:",
  '"name": a short name for the specialist, at most 5 words, naming the line of work (for example "Email drafting", "React testing");',
  '"domain": one sentence saying what line of work it covers;',
  '"mission": one or two sentences on what it does with an order, and what it leaves to other specialists;',
  '"instructions": at most 8 short imperative lines, separated by newlines, on how an expert of this line works:',
  "what to check first, what to produce, what to avoid. No markdown, no numbering;",
  '"triggers": 5 to 10 short English keywords or phrases that an order of this line holds and an order of another line does not',
  '(for example ["email", "draft", "reply", "newsletter"]);',
  '"skills": the names, copied exactly, of the skills among the preselected ones that belong to this line of work, 5 at the most; [] when none does;',
  '"tier": "fast" for mechanical work (formatting, renaming, a short summary), "powerful" for work that needs the strongest model of the tool',
  '(architecture, a subtle bug, security), and "balanced" for everything else.',
].join(" ");

/** What a profile says, before it becomes a record. */
export interface SpecialistDesign {
  name: string;
  domain: string;
  mission: string;
  instructions: string;
  triggers: string[];
  skills: string[];
  tier: AgentTier;
}

/** The request of a writing: the order, then the skills the words of the order preselected. */
export function specialistDesignRequest(order: string, candidates: readonly SkillCandidate[]): string {
  const lines = candidates.map((skill, rank) => `${rank + 1}. ${skill.name}: ${skill.description}`);
  return `Order: ${order.trim().slice(0, ORDER_MAX_CHARS)}\n\nSkills preselected for it:\n${lines.join("\n")}`;
}

function clip(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/**
 * The profile the model wrote, or null when its answer says nothing usable: no JSON object, no
 * name, or skills it was not offered. A tier it did not name is the usual one.
 */
export function parseSpecialistDesign(
  modelOutput: string,
  candidates: readonly SkillCandidate[],
): SpecialistDesign | null {
  const text = (modelOutput ?? "").trim();
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(match[0]);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const record = parsed as Record<string, unknown>;
  const name = clip(record.name, SPECIALIST_NAME_MAX);
  if (name.length < 2) return null;
  const askedTier = typeof record.tier === "string" ? record.tier.trim().toLowerCase() : "";
  const offered = new Set(candidates.map((skill) => skill.name));
  const skills: string[] = [];
  if (Array.isArray(record.skills)) {
    for (const item of record.skills) {
      const skillName = clip(item, 200);
      if (offered.has(skillName) && !skills.includes(skillName)) skills.push(skillName);
      if (skills.length >= SPECIALIST_SKILLS_MAX) break;
    }
  }
  const triggers = Array.isArray(record.triggers)
    ? record.triggers.filter((item): item is string => typeof item === "string")
    : [];
  return {
    name,
    domain: clip(record.domain, SPECIALIST_DOMAIN_MAX) || name,
    mission: clip(record.mission, SPECIALIST_MISSION_MAX),
    instructions: clip(record.instructions, SPECIALIST_INSTRUCTIONS_MAX),
    triggers,
    skills,
    tier: (AGENT_TIERS as readonly string[]).includes(askedTier) ? (askedTier as AgentTier) : "balanced",
  };
}

/**
 * The profile the words of the order write alone: named after its first words. It carries no skill
 * of its own, so the skills of each of its orders keep being chosen as they were, order by order.
 * It is written without a model, or when the model gave nothing usable.
 */
export function lexicalSpecialist(order: string, _candidates: readonly SkillCandidate[]): SpecialistDesign {
  const head = order.trim().split(/\s+/).slice(0, 6).join(" ");
  const name = (head ? head.charAt(0).toUpperCase() + head.slice(1) : "General work").slice(0, SPECIALIST_NAME_MAX);
  return {
    name,
    domain: clip(order, SPECIALIST_DOMAIN_MAX) || name,
    mission: "",
    instructions: "",
    triggers: [],
    skills: [],
    tier: "balanced",
  };
}

/**
 * The triggers of a profile as they are kept: the phrases it names, then the words of its name and
 * of the order, each a trigger of its own, so that a later order meets them two by two.
 */
export function triggersOf(design: SpecialistDesign, order: string): string[] {
  const words = (text: string): string[] => requestTokens(text).filter((token) => token.length >= 3);
  return normalizeTriggers([...design.triggers, ...words(design.name), ...words(order)]);
}

/** The slug of a profile: the words of its name, joined, short enough to be unique and readable. A specialist written by hand is named the same way, so a later order of its line of work meets it instead of writing a twin. */
export function slugOf(name: string): string {
  const slug = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return slug || "work";
}

/** What the specialist receives before the order it is invoked for. */
export function buildSpecialistBrief(specialist: SpecialistAgent, order: string): string {
  const lines = specialist.instructions
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
    .filter((line) => line.length > 0);
  return [
    "[ThinnyTT specialist]",
    `You are invoked as "${specialist.name}", the specialist of: ${specialist.domain}.`,
    ...(specialist.mission ? [`Your mission: ${specialist.mission}`] : []),
    ...(lines.length > 0 ? ["How you work:", ...lines.map((line) => `- ${line}`)] : []),
    "Do the order below as this specialist. Stay on your line of work: where the order asks for another",
    "one, do your part and say what you left.",
    "The order has the last word: where it differs from the above, do what the order asks.",
    "[/ThinnyTT specialist]",
    "",
    order,
  ].join("\n");
}

/**
 * The skills an order is briefed with once its specialist is invoked: the specialist's first, then
 * those of the order. A skill the owner set aside for this order stays out, whoever carries it.
 */
export function mergeSpecialistSkills(
  specialist: SpecialistAgent,
  attached: readonly BaseSkill[],
  find: (name: string) => BaseSkill | undefined,
  skip: readonly string[] = [],
): BaseSkill[] {
  const held = new Map<string, BaseSkill>();
  for (const name of specialist.skills) {
    if (skip.includes(name)) continue;
    const skill = find(name);
    if (skill) held.set(skill.name, skill);
  }
  for (const skill of attached) {
    if (!held.has(skill.name)) held.set(skill.name, skill);
  }
  return Array.from(held.values()).slice(0, BRIEFED_SKILLS_MAX);
}

/**
 * The models the console offers for a tool: the aliases Claude Code maps onto the models of its
 * configuration, then the presets of the tool. The list of the custom ACP agent is empty: its
 * command takes the model it is given.
 */
export function toolModels(agentType: AgentType): readonly string[] {
  if (agentType === "claude") return [...CLAUDE_CODE_ALIASES, ...AGENT_MODEL_PRESETS.claude];
  return AGENT_MODEL_PRESETS[agentType] ?? [];
}

const CLAUDE_CODE_ALIASES = ["haiku", "sonnet", "opus"];
const TOOLS: readonly AgentType[] = ["thinny", "claude", "zcode", "hermes", "acp"];

/**
 * The model a specialist starts a tool with: the one chosen for it by hand, else the one its tier
 * asks of that tool. Null when the tool takes no model (the custom ACP agent).
 *
 * A model chosen by hand goes to the tools that know it. One known of another tool only is not
 * passed to this one, since a tool refuses what it does not know: the tier then decides. A model no
 * tool is known to take goes as it is.
 */
export function modelForSpecialist(specialist: SpecialistAgent, agentType: AgentType): string | null {
  const fixed = specialist.model.trim();
  if (fixed) {
    const knownHere = toolModels(agentType).includes(fixed);
    const knownElsewhere = TOOLS.some((tool) => tool !== agentType && toolModels(tool).includes(fixed));
    if (knownHere || !knownElsewhere) return fixed;
  }
  return TIER_MODELS[agentType]?.[specialist.tier] || null;
}
