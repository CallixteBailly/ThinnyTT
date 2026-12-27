/**
 * The dressing of an order: every block the daemon puts around it, in the order the agent reads
 * them. The turn and the preview call the same function, so that what the preview shows is what
 * leaves. Pure: the orchestrator decides the inputs.
 */
import type { BaseSkill, OrderBlock, SpecialistAgent } from "@thinnytt/shared";
import { buildComputerUseBrief } from "./computer-use-brief";
import { buildBusinessLogicBrief, buildDataSchemaBrief } from "./project-knowledge";
import { buildProjectInstructionsBrief, buildProjectMemoryBrief } from "./project-scope";
import { buildSkillsBrief } from "./skill-base";
import { buildSpecialistBrief } from "./specialist-design";
import { buildSubagentBrief, type SubagentBrief } from "./subagents";
import { withClosingNote } from "./task-recap";

export interface OrderInput {
  order: string;
  specialist: SpecialistAgent | null;
  subagent?: SubagentBrief | null;
  skills: readonly BaseSkill[];
  missing: ReadonlyMap<string, readonly string[]>;
  /** The notes of the owner on the skills, by name. */
  skillNotes: Readonly<Record<string, string>>;
  projectNotes: readonly string[];
  /** What the owner wrote on how to work in the project. */
  instructions: string;
  /** What the project does: its rules, its vocabulary. Absent or empty: the order goes without. */
  businessLogic?: string;
  /** The schema of the project. Absent or empty: the order goes without. */
  dataSchema?: string;
  computerUse: boolean;
  scheduled: boolean;
  /** The agent of the order refuses the tools ThinnyTT denies. False or absent: the browser MCP servers stay, and the brief says to leave them. */
  browserDenied?: boolean;
  taskRecap: boolean;
  /** The order is one of a scheduled task whose page follows its runs: the note asks for its waits and its proposals too. */
  routine?: boolean;
}

export interface BuiltOrder {
  prompt: string;
  blocks: OrderBlock[];
}

/** What one dressing adds, and on which side of the text it stands. Nothing added: no block. */
function measure(name: OrderBlock["name"], before: string, after: string): OrderBlock | null {
  if (after === before) return null;
  // The text a builder prepends is asked first: an order that begins with the words of a block
  // must not turn the block into one that follows, and an empty order ends every text.
  if (after.endsWith(before)) return { name, side: "before", chars: after.length - before.length };
  if (after.startsWith(before)) return { name, side: "after", chars: after.length - before.length };
  return { name, side: "alone", chars: after.length };
}

/** The prompt of an order and the blocks it is made of. */
export function buildOrder(input: OrderInput): BuiltOrder {
  // Each step dresses the text of the one before. A step that precedes puts its text before all
  // the text built before it: read, the blocks come in the reverse of the order of the steps, so
  // the block of Computer Use, written last, is the first one read, and the memory, what the
  // project does, its schema, the instructions, the skills and the specialist follow it in that order.
  const steps: Array<[OrderBlock["name"], (text: string) => string]> = [
    ["subagent", (text) => input.subagent ? buildSubagentBrief(input.subagent, text) : text],
    ["specialist", (text) => (!input.subagent && input.specialist ? buildSpecialistBrief(input.specialist, text) : text)],
    ["skills", (text) => (input.skills.length > 0 ? buildSkillsBrief(input.skills, text, input.missing, input.skillNotes) : text)],
    ["instructions", (text) => buildProjectInstructionsBrief(input.instructions, text)],
    ["schema", (text) => buildDataSchemaBrief(input.dataSchema ?? "", text)],
    ["business-logic", (text) => buildBusinessLogicBrief(input.businessLogic ?? "", text)],
    ["memory", (text) => buildProjectMemoryBrief(input.projectNotes, text)],
    ["computer-use", (text) => (input.computerUse ? buildComputerUseBrief(text, { scheduled: input.scheduled, browserDenied: input.browserDenied }) : text)],
    ["recap-note", (text) => (input.taskRecap ? withClosingNote(text, { routine: input.routine }) : text)],
  ];
  let prompt = input.order;
  const built: OrderBlock[] = [];
  for (const [name, step] of steps) {
    const next = step(prompt);
    const block = measure(name, prompt, next);
    if (block) built.push(block);
    prompt = next;
  }
  // The list answers the order the agent reads them: the blocks that precede the order first, the
  // last one built first; then the order; then the blocks that follow, a block alone (a builder
  // that wraps the text) going with those that follow. The prompt is untouched.
  const order: OrderBlock = { name: "order", side: "alone", chars: input.order.length };
  const before = built.filter((block) => block.side === "before").reverse();
  const after = built.filter((block) => block.side !== "before");
  return { prompt, blocks: [...before, order, ...after] };
}
