import { describe, expect, test } from "bun:test";
import { DEFAULT_SETTINGS, normalizeDashboardTheme, splitRecap } from "../src/index";

const ANSWER = [
  "## Récap de la boîte",
  "",
  "```recap",
  "- Ta boîte compte 12 messages ce matin.",
  "- Trois demandes sont à traiter aujourd'hui.",
  "```",
  "",
  "Détail : quatre appels d'outils.",
].join("\n");

describe("The recap block of a finished task", () => {
  test("is taken out of the answer, and its first line becomes the headline", () => {
    expect(splitRecap(ANSWER)).toEqual({
      recap: "- Ta boîte compte 12 messages ce matin.\n- Trois demandes sont à traiter aujourd'hui.",
      details: "## Récap de la boîte\n\nDétail : quatre appels d'outils.",
      headline: "Ta boîte compte 12 messages ce matin.",
    });
  });

  test("is found whatever the case of its language, with spaces after it", () => {
    expect(splitRecap("```RECAP \n- Fait.\n```").headline).toBe("Fait.");
  });

  test("keeps a numbered line and cuts a long one", () => {
    expect(splitRecap("```recap\n1. Premier point.\n```").headline).toBe("Premier point.");
    expect(splitRecap(`\`\`\`recap\n- ${"a".repeat(200)}\n\`\`\``).headline).toHaveLength(140);
  });

  test("is absent from a direct answer, or from a block left open", () => {
    expect(splitRecap("Réponse directe.")).toEqual({ recap: null, details: "Réponse directe.", headline: null });
    expect(splitRecap("```recap\n- En cours de rédaction").recap).toBeNull();
  });
});

describe("The theme of the dashboard", () => {
  test("is Simple by default, and one of the two known values only", () => {
    expect(DEFAULT_SETTINGS.dashboardTheme).toBe("simple");
    expect(normalizeDashboardTheme("advanced")).toBe("advanced");
    expect(normalizeDashboardTheme("simple")).toBe("simple");
    expect(normalizeDashboardTheme("dark")).toBe("simple");
    expect(normalizeDashboardTheme(undefined)).toBe("simple");
  });
});
