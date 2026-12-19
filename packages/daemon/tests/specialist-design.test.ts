import { describe, expect, test } from "bun:test";
import type { BaseSkill, SpecialistAgent } from "@thinnytt/shared";
import type { SkillCandidate } from "../src/skill-base";
import {
  buildSpecialistBrief,
  lexicalSpecialist,
  mergeSpecialistSkills,
  modelForSpecialist,
  toolModels,
  parseSpecialistDesign,
  slugOf,
  SPECIALIST_DESIGN_PROMPT,
  specialistDesignRequest,
  triggersOf,
} from "../src/specialist-design";

function skill(name: string, description = `About ${name}`): SkillCandidate {
  return {
    name,
    description,
    source: "ecc",
    dir: `/skills/${name}`,
    file: `/skills/${name}/SKILL.md`,
    hasScripts: false,
    named: false,
  };
}

const candidates: SkillCandidate[] = [
  skill("email-drafting", "Write clear emails and replies"),
  skill("cold-email", "Cold outreach emails"),
  skill("react-testing", "Test React components"),
  skill("api-design", "Design HTTP APIs"),
];

function specialist(overrides: Partial<SpecialistAgent> = {}): SpecialistAgent {
  return {
    id: "s1",
    name: "Email drafting",
    domain: "Writing and answering email",
    mission: "Draft, reply, and shorten. Leaves scheduling to the calendar specialist.",
    instructions: "- Check the thread first\n- Keep it short\n* Name the ask",
    triggers: ["email", "draft", "reply"],
    skills: ["email-drafting", "cold-email"],
    runtime: null,
    model: "",
    tier: "balanced",
    state: "standby",
    runs: 0,
    failures: 0,
    costUsd: 0,
    lastRunAt: null,
    createdFrom: "",
    createdAt: "2026-12-15T00:00:00.000Z",
    updatedAt: "2026-12-15T00:00:00.000Z",
    ...overrides,
  };
}

describe("The profile the model writes", () => {
  test("a JSON object, fenced or bare, gives the profile", () => {
    const answer = [
      "```json",
      JSON.stringify({
        name: "Email drafting",
        domain: "Writing and answering email",
        mission: "Draft, reply, shorten.",
        instructions: "Check the thread first\nKeep it short",
        triggers: ["email", "draft", "reply"],
        skills: ["email-drafting", "cold-email"],
        tier: "fast",
      }),
      "```",
    ].join("\n");
    const design = parseSpecialistDesign(answer, candidates);
    expect(design?.name).toBe("Email drafting");
    expect(design?.domain).toBe("Writing and answering email");
    expect(design?.mission).toBe("Draft, reply, shorten.");
    expect(design?.instructions).toBe("Check the thread first\nKeep it short");
    expect(design?.triggers).toEqual(["email", "draft", "reply"]);
    expect(design?.skills).toEqual(["email-drafting", "cold-email"]);
    expect(design?.tier).toBe("fast");
  });

  test("a skill it was not offered is left out, and five are kept at the most", () => {
    const answer = JSON.stringify({
      name: "Testing",
      skills: ["react-testing", "invented-skill", "api-design", "react-testing"],
      triggers: ["test"],
    });
    expect(parseSpecialistDesign(answer, candidates)?.skills).toEqual(["react-testing", "api-design"]);
    const many = Array.from({ length: 9 }, (_, rank) => skill(`skill-${rank}`));
    const greedy = JSON.stringify({ name: "Many", skills: many.map((item) => item.name) });
    expect(parseSpecialistDesign(greedy, many)?.skills).toHaveLength(5);
  });

  test("what is missing is filled in plainly; without a name there is no profile", () => {
    const bare = JSON.stringify({ name: "Testing" });
    const design = parseSpecialistDesign(bare, candidates);
    expect(design?.domain).toBe("Testing");
    expect(design?.mission).toBe("");
    expect(design?.skills).toEqual([]);
    expect(design?.tier).toBe("balanced");
    expect(parseSpecialistDesign(JSON.stringify({ domain: "No name" }), candidates)).toBeNull();
  });

  test("a tier it did not name is the usual one", () => {
    const answer = JSON.stringify({ name: "Testing", tier: "turbo" });
    expect(parseSpecialistDesign(answer, candidates)?.tier).toBe("balanced");
  });

  test("an answer that is not a JSON object says nothing", () => {
    for (const answer of ["", "name: Testing", "[]", "{\"name\": \"cut\", ", "null"]) {
      expect(parseSpecialistDesign(answer, candidates)).toBeNull();
    }
  });

  test("fields are clipped to what a record keeps", () => {
    const answer = JSON.stringify({
      name: "  Testing  ",
      domain: "x".repeat(500),
      instructions: "y".repeat(3000),
    });
    const design = parseSpecialistDesign(answer, candidates);
    expect(design?.name).toBe("Testing");
    expect(design?.domain.length).toBe(160);
    expect(design?.instructions.length).toBe(1200);
  });

  test("the request carries the order and the candidates, and the prompt asks for a JSON object", () => {
    const request = specialistDesignRequest("Draft a reply to Paul", candidates);
    expect(request).toContain("Order: Draft a reply to Paul");
    expect(request).toContain("1. email-drafting: Write clear emails and replies");
    expect(SPECIALIST_DESIGN_PROMPT).toContain("ONLY a JSON object");
    expect(SPECIALIST_DESIGN_PROMPT).toContain('"tier"');
  });
});

describe("The profile the words of the order write alone", () => {
  test("it is named after the first words of the order, and carries no skill of its own", () => {
    const design = lexicalSpecialist("rédige  un  brouillon de mail pour Paul demain matin", candidates);
    expect(design.name).toBe("Rédige un brouillon de mail pour");
    // Without a model, the skills of each order keep being chosen as they were, order by order.
    expect(design.skills).toEqual([]);
    expect(design.tier).toBe("balanced");
    expect(design.mission).toBe("");
    expect(design.triggers).toEqual([]);
    expect(lexicalSpecialist("   ", []).name).toBe("General work");
  });

  test("its triggers are the phrases it names, then the words of its name and of the order, one word each", () => {
    const words = triggersOf(lexicalSpecialist("draft a reply to the newsletter", candidates), "draft a reply to the newsletter");
    expect(words).toContain("draft");
    expect(words).toContain("reply");
    expect(words).toContain("newsletter");
    expect(words.every((trigger) => !trigger.includes(" "))).toBe(true);

    const named = triggersOf(
      { ...lexicalSpecialist("draft a reply", candidates), triggers: ["email", "cold outreach"] },
      "draft a reply",
    );
    expect(named[0]).toBe("email");
    expect(named[1]).toBe("cold outreach");
  });

  test("a slug drops what is not a word", () => {
    expect(slugOf("Rédaction de mails")).toBe("redaction-de-mails");
    expect(slugOf("  React / testing!  ")).toBe("react-testing");
    expect(slugOf("???")).toBe("work");
  });
});

describe("What a specialist is briefed with", () => {
  test("its name, its line, its mission and its ways, then the order, which keeps the last word", () => {
    const brief = buildSpecialistBrief(specialist(), "Draft a reply to Paul");
    const lines = brief.split("\n");
    expect(lines[0]).toBe("[ThinnyTT specialist]");
    expect(lines.at(-1)).toBe("Draft a reply to Paul");
    expect(brief).toContain('invoked as "Email drafting", the specialist of: Writing and answering email.');
    expect(brief).toContain("Your mission: Draft, reply, and shorten.");
    expect(brief).toContain("- Check the thread first");
    expect(brief).toContain("- Keep it short");
    expect(brief).toContain("- Name the ask");
    expect(brief).toContain("The order has the last word");
  });

  test("without a mission or ways, only the name and the line are said", () => {
    const brief = buildSpecialistBrief(specialist({ mission: "", instructions: "" }), "Draft");
    expect(brief).not.toContain("Your mission");
    expect(brief).not.toContain("How you work");
    expect(brief).toContain("specialist of: Writing and answering email.");
  });
});

describe("The skills of an order once its specialist is invoked", () => {
  const base = (name: string): BaseSkill | undefined => candidates.find((item) => item.name === name);
  const named = (name: string): BaseSkill => skill(name);

  test("the specialist's go first, then those of the order, without doubles, five at the most", () => {
    const merged = mergeSpecialistSkills(
      specialist(),
      [named("react-testing"), named("email-drafting"), named("api-design"), named("one"), named("two")],
      base,
    );
    expect(merged.map((item) => item.name)).toEqual([
      "email-drafting",
      "cold-email",
      "react-testing",
      "api-design",
      "one",
    ]);
  });

  test("a skill the base no longer holds is not briefed", () => {
    const merged = mergeSpecialistSkills(specialist({ skills: ["gone-away", "cold-email"] }), [], base);
    expect(merged.map((item) => item.name)).toEqual(["cold-email"]);
  });

  test("a skill the owner set aside for the order stays out, even when the specialist carries it", () => {
    const merged = mergeSpecialistSkills(specialist(), [named("react-testing")], base, ["cold-email"]);
    expect(merged.map((item) => item.name)).toEqual(["email-drafting", "react-testing"]);
  });
});

describe("The model a specialist starts a tool with", () => {
  test("the one chosen for it by hand, else the one its tier asks of the tool", () => {
    expect(modelForSpecialist(specialist({ model: "glm-4.7" }), "zcode")).toBe("glm-4.7");
    expect(modelForSpecialist(specialist({ tier: "fast" }), "claude")).toBe("haiku");
    expect(modelForSpecialist(specialist({ tier: "fast" }), "zcode")).toBe("glm-4.5-air");
    expect(modelForSpecialist(specialist({ tier: "powerful" }), "hermes")).toBe("glm-5.4");
    expect(modelForSpecialist(specialist({ tier: "balanced" }), "acp")).toBeNull();
  });

  test("a model known of another tool only is not passed to this one: its tier decides", () => {
    expect(modelForSpecialist(specialist({ model: "opus", tier: "balanced" }), "claude")).toBe("opus");
    expect(modelForSpecialist(specialist({ model: "opus", tier: "balanced" }), "zcode")).toBe("glm-4.7");
    expect(modelForSpecialist(specialist({ model: "glm-4.7", tier: "powerful" }), "claude")).toBe("opus");
    // A model two tools share goes to both; one no tool is known to take goes as it is.
    expect(modelForSpecialist(specialist({ model: "glm-5.4" }), "zcode")).toBe("glm-5.4");
    expect(modelForSpecialist(specialist({ model: "glm-5.4" }), "hermes")).toBe("glm-5.4");
    expect(modelForSpecialist(specialist({ model: "my-own-model" }), "claude")).toBe("my-own-model");
    expect(modelForSpecialist(specialist({ model: "my-own-model" }), "acp")).toBe("my-own-model");
  });

  test("the list of a tool starts with the aliases of Claude Code and is empty for the custom agent", () => {
    expect(toolModels("claude").slice(0, 3)).toEqual(["haiku", "sonnet", "opus"]);
    expect(toolModels("zcode")).toContain("glm-5.4");
    expect(toolModels("acp")).toEqual([]);
  });
});
