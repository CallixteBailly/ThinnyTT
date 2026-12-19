import { describe, expect, test } from "bun:test";
import type { BaseSkill, SpecialistAgent } from "@thinnytt/shared";
import { buildComputerUseBrief } from "../src/computer-use-brief";
import { buildOrder } from "../src/order-brief";
import { buildProjectInstructionsBrief, buildProjectMemoryBrief } from "../src/project-scope";
import { buildBusinessLogicBrief } from "../src/project-knowledge";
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

/** The order dressed as the daemon dressed it before this plan, the instructions of the plan in their place. */
function former(order: string, flags: { specialist?: boolean; skills?: boolean; instructions?: boolean; notes?: boolean; computer?: boolean; recap?: boolean }): string {
  let prompt = flags.specialist ? buildSpecialistBrief(specialist, order) : order;
  if (flags.skills) prompt = buildSkillsBrief(skills, prompt, none);
  if (flags.instructions) prompt = buildProjectInstructionsBrief("Lance les tests.", prompt);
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
    // The list is in the order the agent reads them: each block that precedes was built over the
    // one before, so the last one built opens the prompt.
    expect(built.blocks.map((block) => `${block.name}:${block.side}`)).toEqual(["computer-use:before", "memory:before", "instructions:before", "skills:before", "specialist:before", "order:alone", "recap-note:after"]);
    expect(built.blocks.find((block) => block.name === "order")).toEqual({ name: "order", side: "alone", chars: base.order.length });
    expect(built.blocks.find((block) => block.name === "recap-note")).toEqual({ name: "recap-note", side: "after", chars: withClosingNote("").length });
    expect(built.blocks.find((block) => block.name === "instructions")).toEqual({ name: "instructions", side: "before", chars: buildProjectInstructionsBrief("Lance les tests.", "").length });
    expect(built.prompt.startsWith("[ThinnyTT Computer Use]")).toBe(true);
    expect(built.prompt.indexOf("[ThinnyTT project memory]")).toBeLessThan(built.prompt.indexOf("[ThinnyTT project instructions]"));
    expect(built.prompt.indexOf("[ThinnyTT project instructions]")).toBeLessThan(built.prompt.indexOf("[ThinnyTT skills]"));
    expect(built.prompt.endsWith(withClosingNote(base.order))).toBe(true);
  });

  test("keeps its side when the order wears the words of a block, or is empty", () => {
    // The order is the text a builder prepends: the block it opens stands before it, not after it.
    const wearing = buildOrder({ ...base, order: "[ThinnyTT skills]", skills });
    expect(wearing.blocks.map((block) => `${block.name}:${block.side}`)).toEqual(["skills:before", "order:alone"]);
    // An empty order holds no character: its block stands between one before it and one after it.
    const empty = buildOrder({ ...base, order: "", projectNotes: notes, taskRecap: true });
    expect(empty.blocks.map((block) => `${block.name}:${block.side}`)).toEqual(["memory:before", "order:alone", "recap-note:after"]);
    expect(empty.blocks.find((block) => block.name === "order")).toEqual({ name: "order", side: "alone", chars: 0 });
  });

  test("answers the blocks in the order the agent reads them, and the same prompt as before", () => {
    // Every block precedes the order: the last one built, Computer Use, is the first one read.
    const full = buildOrder({ ...base, specialist, skills, projectNotes: notes, instructions: "Lance les tests.", computerUse: true, scheduled: true, taskRecap: true });
    expect(full.blocks.map((block) => `${block.name}:${block.side}`)).toEqual([
      "computer-use:before", "memory:before", "instructions:before", "skills:before", "specialist:before", "order:alone", "recap-note:after",
    ]);
    expect(full.prompt).toBe(former(base.order, { specialist: true, skills: true, instructions: true, notes: true, computer: true, recap: true }));
    // Two blocks precede the order: the one built over the other is read first.
    const two = buildOrder({ ...base, skills, computerUse: true, scheduled: true });
    expect(two.blocks.map((block) => `${block.name}:${block.side}`)).toEqual(["computer-use:before", "skills:before", "order:alone"]);
    expect(two.prompt).toBe(former(base.order, { skills: true, computer: true }));
    // Nothing precedes the order: the order alone.
    const none = buildOrder(base);
    expect(none.blocks).toEqual([{ name: "order", side: "alone", chars: base.order.length }]);
    expect(none.prompt).toBe(former(base.order, {}));
  });
});

describe("the knowledge of the project in the dressing of an order", () => {
  test("adds two blocks before the instructions once written, in the order the agent reads them", () => {
    const built = buildOrder({
      ...base,
      specialist,
      skills,
      projectNotes: notes,
      instructions: "Lance les tests.",
      businessLogic: "Un client commande.",
      dataSchema: "Invoice a des Lines.",
      computerUse: true,
      taskRecap: true,
    });
    expect(built.blocks.map((block) => `${block.name}:${block.side}`)).toEqual([
      "computer-use:before", "memory:before", "business-logic:before", "schema:before", "instructions:before", "skills:before", "specialist:before", "order:alone", "recap-note:after",
    ]);
    expect(built.blocks.find((block) => block.name === "business-logic")).toEqual({
      name: "business-logic",
      side: "before",
      chars: buildBusinessLogicBrief("Un client commande.", "").length,
    });
    expect(built.prompt.indexOf("[ThinnyTT project memory]")).toBeLessThan(built.prompt.indexOf("[ThinnyTT business logic]"));
    expect(built.prompt.indexOf("[ThinnyTT business logic]")).toBeLessThan(built.prompt.indexOf("[ThinnyTT project schema]"));
    expect(built.prompt.indexOf("[ThinnyTT project schema]")).toBeLessThan(built.prompt.indexOf("[ThinnyTT project instructions]"));
    expect(built.prompt.endsWith(withClosingNote(base.order))).toBe(true);
  });

  test("leaves the order as before when only one of the two is written", () => {
    const one = buildOrder({ ...base, businessLogic: "Un client commande.", dataSchema: "" });
    expect(one.blocks.map((block) => block.name)).toEqual(["business-logic", "order"]);
    expect(one.prompt).toBe(buildBusinessLogicBrief("Un client commande.", base.order));
  });
});
