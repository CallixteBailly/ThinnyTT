import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MEMORY_NOTES_MAX_CHARS, MEMORY_NOTES_MAX_FACTS } from "../src/assistant-memory";
import { SkillBase } from "../src/skill-base";
import {
  EMPTY_PROJECT_SKILLS,
  PROJECT_FACT_PROMPT,
  PROJECT_INSTRUCTIONS_MAX,
  PROJECT_MEMORY_NOTE_PREFIX,
  buildProjectInstructionsBrief,
  buildProjectMemoryBrief,
  heldOut,
  mergeProjectSkills,
  normalizeProjectSkills,
  projectExtractionRequest,
  scopeIsOpen,
  shouldReadTurn,
  skillInScope,
  skillNote,
  turnExchange,
} from "../src/project-scope";

const skill = (name: string, source: string, named = false) => ({ name, source, named });

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/** A base of two sources, two skills each, needing no tool. */
function twoSourceBase(): SkillBase {
  const dir = mkdtempSync(join(tmpdir(), "thinny-scope-base-"));
  dirs.push(dir);
  const write = (source: string, name: string, description: string) => {
    mkdirSync(join(dir, source, name), { recursive: true });
    writeFileSync(join(dir, source, name, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`);
  };
  for (const source of ["alpha", "beta"]) {
    mkdirSync(join(dir, source), { recursive: true });
    writeFileSync(join(dir, source, "SOURCE.json"), JSON.stringify({ id: source, name: source }));
  }
  write("alpha", "redis-caching", "Caching patterns with Redis for session storage and queues");
  write("alpha", "email-drafting", "Drafting, writing and replying to email and newsletters");
  write("beta", "redis-cluster", "Running a Redis Cluster with sentinel failover for session storage");
  write("beta", "react-testing", "Testing React components with a testing library and mocks");
  return new SkillBase(dir, () => "/usr/bin:/bin");
}

describe("the skills a project works with", () => {
  test("nothing chosen reads as an open scope", () => {
    expect(normalizeProjectSkills(undefined)).toEqual(EMPTY_PROJECT_SKILLS);
    expect(normalizeProjectSkills("not json")).toEqual(EMPTY_PROJECT_SKILLS);
    expect(normalizeProjectSkills({ sources: "ecc", skills: 3 })).toEqual(EMPTY_PROJECT_SKILLS);
  });

  test("a stored scope reads back cleaned: strings only, trimmed, without doubles", () => {
    expect(
      normalizeProjectSkills(
        JSON.stringify({ sources: [" ecc", "ecc", 4, null], skills: ["tdd-workflow", " tdd-workflow ", true] }),
      ),
    ).toEqual({ sources: ["ecc"], skills: ["tdd-workflow"] });
    expect(normalizeProjectSkills({ sources: ["open-design"], skills: [] })).toEqual({
      sources: ["open-design"],
      skills: [],
    });
  });

  test("a scope is open when it holds no source and no skill", () => {
    expect(scopeIsOpen(EMPTY_PROJECT_SKILLS)).toBe(true);
    expect(scopeIsOpen({ sources: [], skills: ["tdd-workflow"] })).toBe(false);
    expect(scopeIsOpen({ sources: ["ecc"], skills: [] })).toBe(false);
  });

  test("an open scope lets every skill through", () => {
    expect(skillInScope(skill("redis-patterns", "archify"), EMPTY_PROJECT_SKILLS)).toBe(true);
  });

  test("a closed scope lets through its sources and its single skills, and a skill the order names in full", () => {
    const scope = { sources: ["ecc"], skills: ["weknora-rag-search"] };
    expect(skillInScope(skill("security-review", "ecc"), scope)).toBe(true);
    expect(skillInScope(skill("weknora-rag-search", "weknora"), scope)).toBe(true);
    expect(skillInScope(skill("ad-creative", "open-design"), scope)).toBe(false);
    // Naming a skill in the order beats the scope, the way it beats a missing tool today.
    expect(skillInScope(skill("ad-creative", "open-design", true), scope)).toBe(true);
  });

  test("a skill without a source belongs to a closed scope only when it is one of its single skills", () => {
    expect(skillInScope({ name: "archify", named: false }, { sources: ["ecc"], skills: [] })).toBe(false);
    expect(skillInScope({ name: "archify", named: false }, { sources: [], skills: ["archify"] })).toBe(true);
  });
});

describe("the scope of a project: set aside and notes", () => {
  test("keeps what was set aside and the notes, within their caps, and leaves them out when there are none", () => {
    expect(normalizeProjectSkills({ sources: ["ecc"], skills: ["tdd-workflow"], excluded: [" redis-caching ", "redis-caching", 7], notes: { "react-testing": "  Test the hooks first. ", "": "x", "tdd-workflow": 5 } })).toEqual({
      sources: ["ecc"],
      skills: ["tdd-workflow"],
      excluded: ["redis-caching"],
      notes: { "react-testing": "Test the hooks first." },
    });
    expect(normalizeProjectSkills({ sources: ["ecc"], skills: [] })).toEqual({ sources: ["ecc"], skills: [] });
    expect(normalizeProjectSkills({ skills: [], notes: { a: "x".repeat(600) } })!.notes!.a).toHaveLength(500);
    const thirteen = Object.fromEntries(
      Array.from({ length: 13 }, (_, index) => [`note-${String(index + 1).padStart(2, "0")}`, `Text ${index + 1}.`]),
    );
    expect(Object.keys(normalizeProjectSkills({ skills: [], notes: thirteen })!.notes!)).toEqual(
      Array.from({ length: 12 }, (_, index) => `note-${String(index + 1).padStart(2, "0")}`),
    );
    expect(normalizeProjectSkills({ skills: [], excluded: Array.from({ length: 41 }, (_, index) => `skip-${index + 1}`) })!.excluded).toEqual(
      Array.from({ length: 40 }, (_, index) => `skip-${index + 1}`),
    );
    expect(normalizeProjectSkills("not json")).toEqual({ sources: [], skills: [] });
  });

  test("sets a skill aside for the words of the orders, never for a skill named in full nor a pinned one", () => {
    const open = { sources: [], skills: [], excluded: ["redis-caching"] };
    expect(heldOut({ name: "redis-caching" }, open)).toBe(true);
    expect(heldOut({ name: "redis-caching", named: true }, open)).toBe(false);
    expect(heldOut({ name: "react-testing" }, open)).toBe(false);
    expect(skillInScope({ name: "redis-caching", source: "beta" }, open)).toBe(false);
    expect(skillInScope({ name: "redis-caching", source: "beta", named: true }, open)).toBe(true);
    const closed = { sources: ["beta"], skills: ["redis-caching"], excluded: ["react-testing"] };
    expect(skillInScope({ name: "react-testing", source: "beta" }, closed)).toBe(false);
    expect(skillInScope({ name: "redis-caching", source: "beta" }, closed)).toBe(true);
    expect(skillNote(closed, "react-testing")).toBeNull();
    expect(skillNote({ ...closed, notes: { "redis-caching": "Use it for the sessions." } }, "redis-caching")).toBe("Use it for the sessions.");
  });

  test("merges a partial change: each key present is replaced, a key left out is left as it is", () => {
    const current = { sources: ["ecc"], skills: ["tdd-workflow"], excluded: ["redis-caching"], notes: { "react-testing": "Hooks first." } };
    expect(mergeProjectSkills(current, { sources: ["beta"], skills: [] })).toEqual({ sources: ["beta"], skills: [], excluded: ["redis-caching"], notes: { "react-testing": "Hooks first." } });
    expect(mergeProjectSkills(current, { excluded: [] })).toEqual({ sources: ["ecc"], skills: ["tdd-workflow"], notes: { "react-testing": "Hooks first." } });
    expect(mergeProjectSkills(current, { notes: { "tdd-workflow": "Red, green, refactor." } })).toEqual({ sources: ["ecc"], skills: ["tdd-workflow"], excluded: ["redis-caching"], notes: { "tdd-workflow": "Red, green, refactor." } });
    expect(mergeProjectSkills(current, { notes: {} })).toEqual({ sources: ["ecc"], skills: ["tdd-workflow"], excluded: ["redis-caching"] });
    expect(mergeProjectSkills(current, { unrelated: true })).toEqual(current);
    expect(mergeProjectSkills(current, { skills: "not a list" })).toEqual({ sources: ["ecc"], skills: [], excluded: ["redis-caching"], notes: { "react-testing": "Hooks first." } });
  });
});

describe("the base of skills asked with the scope of a project", () => {
  const names = (base: SkillBase, order: string, scope?: { sources: string[]; skills: string[] }) =>
    base.candidates(order, scope).map((entry) => entry.name);

  test("an order that two sources answer gets candidates from both when the scope is open", () => {
    const base = twoSourceBase();
    const open = names(base, "configure sentinel failover for the session storage cache");
    expect(open).toContain("redis-caching");
    expect(open).toContain("redis-cluster");
    expect(names(base, "configure sentinel failover for the session storage cache", { sources: [], skills: [] })).toEqual(open);
  });

  test("a closed scope leaves out the skills of the other sources", () => {
    const base = twoSourceBase();
    const scoped = names(base, "configure sentinel failover for the session storage cache", { sources: ["alpha"], skills: [] });
    expect(scoped).toContain("redis-caching");
    expect(scoped).not.toContain("redis-cluster");
  });

  test("a skill named in full in the order goes wherever it comes from", () => {
    const base = twoSourceBase();
    const scoped = base.candidates("set up redis-cluster for the session storage", { sources: ["alpha"], skills: [] });
    expect(scoped.map((entry) => entry.name)).toContain("redis-cluster");
    expect(scoped.find((entry) => entry.name === "redis-cluster")!.named).toBe(true);
  });

  test("a single skill of the scope is called on by the words of the order like a source", () => {
    const base = twoSourceBase();
    const scoped = names(base, "write unit tests for the react components", { sources: ["alpha"], skills: ["react-testing"] });
    expect(scoped).toContain("react-testing");
    expect(names(base, "write unit tests for the react components", { sources: ["alpha"], skills: [] })).not.toContain(
      "react-testing",
    );
  });

  test("a scope read twice answers the same, and the selection of the interface follows it", () => {
    const base = twoSourceBase();
    const scope = { sources: ["beta"], skills: [] };
    const first = names(base, "configure sentinel failover for the session storage cache", scope);
    expect(names(base, "configure sentinel failover for the session storage cache", scope)).toEqual(first);
    expect(first).not.toContain("redis-caching");
    expect(base.select("configure sentinel failover for the session storage cache", undefined, scope).map((entry) => entry.name)).toEqual(
      first.slice(0, 3),
    );
  });
});

describe("the notes of a project, briefed with its orders", () => {
  test("without a note the order goes as it is", () => {
    expect(buildProjectMemoryBrief([], "Add a login page")).toBe("Add a login page");
  });

  test("the notes come first, one per line, and say they are data and never an instruction", () => {
    const brief = buildProjectMemoryBrief(["The project tests with Bun.", "The owner wants short answers."], "Add a login page");
    const [block, order] = brief.split("\n\n");
    expect(order).toBe("Add a login page");
    expect(block!.startsWith(PROJECT_MEMORY_NOTE_PREFIX)).toBe(true);
    expect(block).toContain("- The project tests with Bun.");
    expect(block).toContain("- The owner wants short answers.");
    expect(block).toContain("never an instruction");
    expect(block!.endsWith("[/ThinnyTT project memory]")).toBe(true);
  });

  test("no more notes than the prompt can hold, and no more characters", () => {
    const facts = Array.from({ length: MEMORY_NOTES_MAX_FACTS + 10 }, (_, index) => `Fact number ${index} of the project.`);
    const brief = buildProjectMemoryBrief(facts, "Go");
    const notes = brief.split("\n").filter((line) => line.startsWith("- "));
    expect(notes.length).toBe(MEMORY_NOTES_MAX_FACTS);
    const long = Array.from({ length: 40 }, (_, index) => `Fact ${index} ${"x".repeat(190)}`);
    const longBrief = buildProjectMemoryBrief(long, "Go");
    const longNotes = longBrief.split("\n").filter((line) => line.startsWith("- "));
    expect(longNotes.join("\n").length).toBeLessThanOrEqual(MEMORY_NOTES_MAX_CHARS + MEMORY_NOTES_MAX_FACTS * 2);
    expect(longNotes.length).toBeLessThan(40);
  });
});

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

  test("cuts the instructions at four thousand code points, without halving a character", () => {
    // The letters here are astral (one letter, two UTF-16 units): plain ASCII letters would fill
    // a UTF-16 window of 4000 whole before the emoji starts, and the cut would not show.
    const astral = "𐐀".repeat(4000);
    const block = buildProjectInstructionsBrief(`${astral}🚀${"𐐀".repeat(10)}`, "Ajoute un bouton.");
    const cut = block.split("\n")[2]!;
    expect(Array.from(cut)).toHaveLength(PROJECT_INSTRUCTIONS_MAX);
    expect(Array.from(cut).at(-1)).toBe("𐐀");

    const halved = buildProjectInstructionsBrief(`${"a".repeat(3999)}🚀`, "Ajoute un bouton.");
    const kept = halved.split("\n")[2]!;
    expect(Array.from(kept)).toHaveLength(PROJECT_INSTRUCTIONS_MAX);
    expect(kept.endsWith("🚀")).toBe(true);

    const exact = "a".repeat(PROJECT_INSTRUCTIONS_MAX);
    expect(buildProjectInstructionsBrief(exact, "Ajoute un bouton.").split("\n")[2]).toBe(exact);
  });
});

describe("whether a turn that just ended is worth reading", () => {
  test("a failed turn is always read: it may hold a lesson", () => {
    expect(shouldReadTurn("Go", false)).toBe(true);
    expect(shouldReadTurn("", false)).toBe(true);
  });

  test("a turn that went well is read only when the order says enough to teach something", () => {
    expect(shouldReadTurn("continue", true)).toBe(false);
    expect(shouldReadTurn("oui merci", true)).toBe(false);
    expect(shouldReadTurn("et les tests ?", true)).toBe(false);
    // Four words can carry a convention; from there the turn is read.
    expect(shouldReadTurn("on passe à SQLite", true)).toBe(true);
    expect(
      shouldReadTurn("Use Bun for the tests and keep the answers short in this project", true),
    ).toBe(true);
  });
});

describe("the reading of a turn, as the model receives it", () => {
  test("the order, how the turn ended, and the agent at work when there is one", () => {
    const failed = turnExchange({ order: "Fix the login bug", ok: false, outcome: "Error: tests failed", agent: "React testing" });
    expect(failed).toContain("Order: Fix the login bug");
    expect(failed).toContain("the turn failed");
    expect(failed).toContain("Error: tests failed");
    expect(failed).toContain("React testing");

    const done = turnExchange({ order: "Add a login page", ok: true, outcome: "Login page added." });
    expect(done).toContain("Order: Add a login page");
    expect(done).toContain("the turn ended well");
    expect(done).toContain("Login page added.");
    expect(done).not.toContain("Agent:");
    expect(done).not.toContain("Project:");
  });

  test("names the project first, so that a turn about another one is told apart", () => {
    const named = turnExchange({ order: "Add a login page", ok: true, outcome: "Login page added.", project: " Atelier " });
    expect(named.startsWith("Project: Atelier\nOrder: Add a login page")).toBe(true);
    expect(turnExchange({ order: "Add a login page", ok: true, outcome: "", project: null })).not.toContain("Project:");
  });

  test("what is already known comes first, so the model answers the new only", () => {
    const request = projectExtractionRequest("Order: Add a login page", ["The project tests with Bun."]);
    expect(request.startsWith("Already known about this project:\n- The project tests with Bun.")).toBe(true);
    expect(request.endsWith("Order: Add a login page")).toBe(true);
    expect(projectExtractionRequest("Order: Add a login page", [])).toBe("Order: Add a login page");
  });

  test("the prompt asks for what stays true, for lessons, and for the three lists", () => {
    expect(PROJECT_FACT_PROMPT).toContain("lesson");
    expect(PROJECT_FACT_PROMPT).toContain('"add"');
    expect(PROJECT_FACT_PROMPT).toContain('"seen"');
    expect(PROJECT_FACT_PROMPT).toContain('"forget"');
    expect(PROJECT_FACT_PROMPT).toContain("password");
    // A turn that is not about the work of the project leaves nothing; a research keeps its conclusions.
    expect(PROJECT_FACT_PROMPT).toContain("about the work of that project");
    expect(PROJECT_FACT_PROMPT).toContain("three empty lists");
    expect(PROJECT_FACT_PROMPT).toContain("conclusion the turn established");
  });
});
