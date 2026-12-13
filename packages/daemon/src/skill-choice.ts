/**
 * The choice of the skills an order is briefed with, on the model of the skill discovery of
 * OpenJarvis (`skills/manager.py`): the words of the order preselect a few candidates, then a
 * model reads the order and their descriptions and keeps those that fit. Pure functions only:
 * the orchestrator holds the candidates, the supervisor asks its model.
 */
import { MAX_SELECTED } from "./skill-match";
import type { SkillCandidate } from "./skill-base";

/** How long the choice of the model may take before the words of the order decide alone. */
export const SKILL_CHOICE_TIMEOUT_MS = 6000;
/** Room for an answer that holds little but a few names, thinking aside. */
export const SKILL_CHOICE_MAX_TOKENS = 500;
/** Characters kept from an order handed to the choice. */
const ORDER_MAX_CHARS = 2000;

/** What is asked of the model about an order and its candidates: a few names, in a JSON array. */
export const SKILL_CHOICE_PROMPT = [
  "You choose which skills of a base answer an order. The order comes with numbered candidates, each with its description.",
  "They were preselected on the words of the order, and not all of them fit.",
  "Keep the one to three that truly help carry out the order, best first. Leave out a candidate whose subject the order does not touch, even where a word matches.",
  "If none fits, answer [].",
  'Respond with ONLY a JSON array of the names you kept, copied exactly as they are written: ["name", "name"].',
].join(" ");

/** The request of a choice: the order, then its candidates as the words of the order ranked them. */
export function skillChoiceRequest(order: string, candidates: readonly SkillCandidate[]): string {
  const lines = candidates.map((skill, rank) => `${rank + 1}. ${skill.name}: ${skill.description}`);
  return `Order: ${order.trim().slice(0, ORDER_MAX_CHARS)}\n\nCandidates:\n${lines.join("\n")}`;
}

/** The strings of the JSON array a text holds, or null when it holds none that can be read. */
function arrayFromJson(text: string): string[] | null {
  const match = text.match(/\[[\s\S]*\]/);
  if (!match) return null;
  try {
    const parsed: unknown = JSON.parse(match[0]);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : null;
  } catch {
    // Not JSON: the lines are tried next.
    return null;
  }
}

/** The lines of an answer without JSON, their number or bullet and their quotes removed. */
function plainLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•>]|\d+[.)])\s*/, "").replace(/^["'`“”«]+|["'`“”»]+$/g, "").trim())
    .filter((line) => line.length > 0);
}

/**
 * The names the model kept, among the candidates only and with their own spelling, without
 * doubles. A JSON array, or a bare list: an answer that names no candidate gives nothing.
 */
export function parseSkillChoice(modelOutput: string, candidates: readonly SkillCandidate[]): string[] {
  const text = (modelOutput ?? "").trim();
  if (!text) return [];
  const spelled = new Map(candidates.map((skill) => [skill.name.toLowerCase(), skill.name]));
  const kept: string[] = [];
  for (const item of arrayFromJson(text) ?? plainLines(text)) {
    const name = spelled.get(item.trim().toLowerCase());
    if (!name || kept.includes(name)) continue;
    kept.push(name);
  }
  return kept;
}

/**
 * The names to brief, in order. A skill the order names in full always goes, first. Then those
 * the model kept, as it ranked them. Without a choice that names a candidate, the order in which
 * the words of the order ranked them stands. Never more than the agreed count.
 */
export function chosenSkills(candidates: readonly SkillCandidate[], chosen: readonly string[] | null): string[] {
  // Without a choice, the words of the order alone ranked them.
  if (chosen === null || chosen.length === 0) return candidates.slice(0, MAX_SELECTED).map((skill) => skill.name);
  const named = candidates.filter((skill) => skill.named).map((skill) => skill.name);
  const kept = chosen.filter((name) => candidates.some((skill) => skill.name === name));
  return Array.from(new Set([...named, ...kept])).slice(0, MAX_SELECTED);
}
