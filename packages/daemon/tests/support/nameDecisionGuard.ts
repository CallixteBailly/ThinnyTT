/**
 * The shapes a decision on the name of an agent can take in TypeScript source, outside the
 * adapters. The guard of `tests/agent-capabilities.test.ts` scans the sources of `src/` with
 * these patterns, so a gate on a capability cannot come back as a test on a name in a form its
 * exceptions do not list: a reversed comparison, a switch case, or a membership check included.
 */

/** The six names of the agents a gate could decide on. */
export const AGENT_NAMES = ["claude", "zcode", "hermes", "acp", "codex", "thinny"] as const;

export type AgentName = (typeof AGENT_NAMES)[number];

const NAMES = AGENT_NAMES.join("|");

/** Reads a type of agent, with an optional prefix (adapter.agentType, wanted.agentType). */
const AGENT_TYPE = String.raw`\b(?:[\w]+\.)?agentType`;

/** A quoted name of an agent, as a literal holds it. */
const NAME_LITERAL = `["'](?:${NAMES})["']`;

/** One comparison on a quoted name, in both operand orders, held and refused alike. */
const eitherOrder = (variable: string): string =>
  `(?:${variable}\\s*[!=]==\\s*${NAME_LITERAL}|${NAME_LITERAL}\\s*[!=]==\\s*${variable})`;

/** One shape of decision, with the word that names it in the report of the guard. */
export interface NameDecisionPattern {
  shape: string;
  regex: RegExp;
}

export const NAME_DECISION_PATTERNS: readonly NameDecisionPattern[] = [
  {
    shape: "comparison of agentType",
    regex: new RegExp(eitherOrder(AGENT_TYPE), "g"),
  },
  {
    // The source of a hook: a word boundary before it, so mySource stays free.
    shape: "comparison of the source of a hook",
    regex: new RegExp(eitherOrder(String.raw`(?<=\b)source`), "g"),
  },
  {
    shape: "case on the name",
    regex: new RegExp(String.raw`\bcase\s*${NAME_LITERAL}\s*:`, "g"),
  },
  {
    // A literal name alone inside the call: a longer word in the same string is no membership.
    shape: "membership of the name",
    regex: new RegExp(String.raw`\.includes\(\s*${NAME_LITERAL}\s*\)`, "g"),
  },
];

/** Every snippet of the source that reads as a decision on the name of an agent. */
export function findNameDecisions(source: string): string[] {
  const found: string[] = [];
  for (const { regex } of NAME_DECISION_PATTERNS) {
    for (const match of source.matchAll(regex)) {
      found.push(match[0].replace(/\s+/g, " "));
    }
  }
  return found;
}
