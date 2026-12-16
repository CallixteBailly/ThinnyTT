import { describe, expect, test } from "bun:test";
import type { SpecialistAgent } from "@thinnytt/shared";
import {
  matchSpecialist,
  MIN_TRIGGER_HITS,
  normalizeTriggers,
  routeOrder,
  TRIGGERS_MAX,
} from "../src/specialist-match";

function specialist(id: string, triggers: string[], overrides: Partial<SpecialistAgent> = {}): SpecialistAgent {
  return {
    id,
    name: id,
    domain: "A line of work",
    mission: "",
    instructions: "",
    triggers,
    skills: [],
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

describe("Specialist triggers", () => {
  test("a trigger is kept in the vocabulary of the orders, without doubles, and no more than agreed", () => {
    const triggers = normalizeTriggers([
      "email",
      "email",
      "draft a reply",
      ...Array.from({ length: 40 }, (_, rank) => `keyword${rank}`),
    ]);
    expect(triggers.filter((trigger) => trigger === "email")).toHaveLength(1);
    expect(triggers.length).toBe(TRIGGERS_MAX);
    for (const trigger of triggers) {
      expect(trigger.length).toBeGreaterThanOrEqual(3);
      expect(trigger.length).toBeLessThanOrEqual(40);
    }
  });

  test("an empty trigger gives nothing", () => {
    expect(normalizeTriggers(["", "   ", "a"])).toEqual([]);
  });
});

describe("Whether an order is of a specialist's line of work", () => {
  const mail = specialist("mail", ["email", "draft", "reply", "newsletter"]);

  test("two of its triggers answer for it", () => {
    const match = matchSpecialist("draft a reply to the newsletter", mail);
    expect(match?.hits).toBe(3);
    expect(match?.matched).toEqual(["draft", "reply", "newsletter"]);
    expect(match?.phrase).toBe(false);
  });

  test("one lone word says too little to hand an order over", () => {
    expect(matchSpecialist("draft a logo", mail)).toBeNull();
  });

  test("a phrase of its triggers answers for it on its own", () => {
    const tester = specialist("tester", ["unit test", "integration test"]);
    const match = matchSpecialist("add an integration test for the parser", tester);
    expect(match?.phrase).toBe(true);
    expect(match?.matched).toEqual(["integration test"]);
  });

  test("a phrase needs all of its words", () => {
    const tester = specialist("tester", ["write test"]);
    expect(matchSpecialist("write the documentation", tester)).toBeNull();
  });

  test("words that stand for one word of the order are that word met once, never a phrase: a coding order that says a summary is no morning briefing", () => {
    // The triggers a briefing specialist was written with: "résumé" gave both "summary" and "summarize".
    const briefing = specialist("briefing", [
      "brief matinal",
      "summary summarize",
      "cour",
      "point traiter aujourd hui",
      "priorite jour",
      "ligne",
      "daily",
      "brief",
      "prepare",
      "matinal",
      "summary",
      "summarize",
    ]);
    const coding =
      "Nouvelle fonctionnalité dans ThinnyTT : rapport et inspection de projet. Inspection d'un projet : " +
      "tous les skills liés au projet, tous les agents associés à ce projet, et un résumé du projet : " +
      "chemin, branche git, date de création, dernière mise à jour.";
    expect(matchSpecialist(coding, briefing)).toBeNull();

    const morning = "Prépare mon briefing matinal : résume mes projets ou tâches en cours et rappelle les points à traiter aujourd'hui.";
    expect(matchSpecialist(morning, briefing)?.phrase).toBe(true);
  });

  test("a French order meets English triggers", () => {
    const fixer = specialist("fixer", ["fix", "bug", "test"]);
    const match = matchSpecialist("corrige le test qui échoue", fixer);
    expect(match?.hits).toBeGreaterThanOrEqual(MIN_TRIGGER_HITS);
  });

  test("an order without words, or a specialist without triggers, matches nothing", () => {
    expect(matchSpecialist("??", mail)).toBeNull();
    expect(matchSpecialist("draft a reply", specialist("empty", []))).toBeNull();
  });
});

describe("The specialist an order goes to", () => {
  const mail = specialist("mail", ["email", "draft", "reply", "newsletter"]);
  const brand = specialist("brand", ["logo", "branding", "vector"]);
  const tester = specialist("tester", ["write test", "unit test", "coverage"]);

  test("the one whose triggers the order holds the most", () => {
    expect(routeOrder("draft a logo for the branding", [mail, brand])?.specialist.id).toBe("brand");
    expect(routeOrder("draft a reply to the newsletter", [mail, brand])?.specialist.id).toBe("mail");
  });

  test("a phrase wins between two held as much", () => {
    const withPhrase = specialist("with-phrase", ["deploy doc", "release", "changelog"]);
    const without = specialist("without", ["deploy", "doc", "release"]);
    const order = "deploy the doc and the changelog";
    expect(routeOrder(order, [withPhrase, without])?.specialist.id).toBe("with-phrase");
    // The order of the list does not decide.
    expect(routeOrder(order, [without, withPhrase])?.specialist.id).toBe("with-phrase");
  });

  test("between two equals, the narrower specialist wins, whoever comes first", () => {
    const narrow = specialist("narrow", ["unit test", "coverage"]);
    const wide = specialist("wide", ["unit test", "coverage", "mock", "assert", "suite"]);
    const order = "run the unit test coverage";
    expect(routeOrder(order, [wide, narrow])?.specialist.id).toBe("narrow");
    expect(routeOrder(order, [narrow, wide])?.specialist.id).toBe("narrow");
  });

  test("between two equals in every way, the one invoked last wins", () => {
    const old = specialist("old", ["unit test", "coverage"], { lastRunAt: "2026-12-01T00:00:00.000Z" });
    const recent = specialist("recent", ["unit test", "coverage"], { lastRunAt: "2026-12-14T00:00:00.000Z" });
    expect(routeOrder("run the unit test coverage", [old, recent])?.specialist.id).toBe("recent");
  });

  test("a forgotten specialist is handed nothing", () => {
    const forgotten = specialist("forgotten", ["unit test", "coverage"], { state: "retired" });
    expect(routeOrder("run the unit test coverage", [forgotten])).toBeNull();
    expect(routeOrder("run the unit test coverage", [forgotten, tester])?.specialist.id).toBe("tester");
  });

  test("an order of no known line of work goes to no one", () => {
    expect(routeOrder("book a table for two", [mail, brand, tester])).toBeNull();
    expect(routeOrder("book a table for two", [])).toBeNull();
  });
});
