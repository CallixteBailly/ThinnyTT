/**
 * Routes an order to the specialist of its line of work. The words of the order are compared with
 * the triggers of every specialist, the way the skills are matched: a French order is first mapped
 * onto the English vocabulary, and every trigger is kept in that same vocabulary. Pure functions:
 * the registry holds the specialists.
 */
import type { SpecialistAgent } from "@thinnytt/shared";
import { ALTERNATIVE_GROUPS, foldText, requestTokens, stemWord } from "./skill-match";

/** A specialist answers an order that holds this many of its triggers, or one of its phrases. */
export const MIN_TRIGGER_HITS = 2;
/** Triggers kept on a specialist: enough to tell its line of work, few enough to stay specific. */
export const TRIGGERS_MAX = 12;

export interface SpecialistMatch {
  specialist: SpecialistAgent;
  /** How many of its triggers the order holds. */
  hits: number;
  /** The triggers the order holds. */
  matched: string[];
  /** True when the order holds one of its phrases, a trigger of several words. */
  phrase: boolean;
}

/**
 * The triggers as they are kept: each in the vocabulary of the orders (the French mapped onto the
 * English, the endings dropped, the empty words left out), without doubles.
 */
export function normalizeTriggers(triggers: readonly string[]): string[] {
  const held: string[] = [];
  for (const raw of triggers) {
    if (typeof raw !== "string") continue;
    const trigger = Array.from(new Set(requestTokens(raw))).join(" ").slice(0, 40);
    if (trigger.length >= 3 && !held.includes(trigger)) held.push(trigger);
    if (held.length >= TRIGGERS_MAX) break;
  }
  return held;
}

/** The words of a trigger, folded and reduced to their stem. */
function triggerWords(trigger: string): string[] {
  return foldText(trigger)
    .split(" ")
    .filter((word) => word.length >= 2)
    .map(stemWord);
}

/**
 * The words of the order a trigger is about, when they all stand for one of them: "summary
 * summarize" and "summary" are both "résumé". Null for a phrase of several words of the order.
 */
function wordGroupOf(words: readonly string[]): string | null {
  const [first, ...others] = words.map((word) => ALTERNATIVE_GROUPS.get(word) ?? []);
  if (!first) return null;
  if (others.length === 0) return first[0] ?? null;
  return first.find((group) => others.every((groups) => groups.includes(group))) ?? null;
}

/**
 * Whether an order is of a specialist's line of work: it holds two of its triggers, or one of its
 * phrases. One lone word says too little to hand an order over. The hits are counted by word of
 * the order: triggers that stand for the same word ("summary", "summarize") are one hit, never a
 * phrase.
 */
export function matchSpecialist(
  order: string,
  specialist: SpecialistAgent,
  orderTokens: readonly string[] = requestTokens(order),
): SpecialistMatch | null {
  if (orderTokens.length === 0 || specialist.triggers.length === 0) return null;
  const matched: string[] = [];
  const counted = new Set<string>();
  let phrase = false;
  for (const trigger of specialist.triggers) {
    const words = triggerWords(trigger);
    if (words.length === 0) continue;
    if (!words.every((word) => orderTokens.includes(word))) continue;
    const group = wordGroupOf(words);
    const key = group ?? trigger;
    if (counted.has(key)) continue;
    counted.add(key);
    matched.push(trigger);
    if (group === null && words.length > 1) phrase = true;
  }
  if (matched.length < MIN_TRIGGER_HITS && !phrase) return null;
  return { specialist, hits: matched.length, matched, phrase };
}

/**
 * The specialist an order goes to: the one whose triggers it holds the most. Between two that it
 * holds as much, the phrase wins, then the narrower one, then the one invoked last. Null when no
 * specialist answers it: one is then written for its line of work. A forgotten specialist is not
 * handed orders.
 */
export function routeOrder(order: string, specialists: readonly SpecialistAgent[]): SpecialistMatch | null {
  const tokens = requestTokens(order);
  let best: SpecialistMatch | null = null;
  for (const specialist of specialists) {
    if (specialist.state === "retired") continue;
    const match = matchSpecialist(order, specialist, tokens);
    if (!match) continue;
    if (
      best === null ||
      match.hits > best.hits ||
      (match.hits === best.hits &&
        (match.phrase !== best.phrase
          ? match.phrase
          : match.specialist.triggers.length !== best.specialist.triggers.length
            ? match.specialist.triggers.length < best.specialist.triggers.length
            : (match.specialist.lastRunAt ?? "") > (best.specialist.lastRunAt ?? "")))
    ) {
      best = match;
    }
  }
  return best;
}
