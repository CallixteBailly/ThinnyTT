import { describe, expect, test } from "bun:test";
import { plainSnippet, plainText } from "../src/search-snippet";

describe("plainSnippet", () => {
  test("strips the Markdown marks of an answer: heading, list, table, emphasis, links", () => {
    const text = [
      "## Ce qui a été fait",
      "",
      "- Les réglages de voix sont regroupés sous **Réglages**",
      "- Les thèmes se choisissent dans [le tableau de bord](https://example.com/theme)",
      "",
      "| Section | État |",
      "| --- | --- |",
      "| Voix | OK |",
    ].join("\n");
    const snippet = plainSnippet(text, ["reglages"]);
    expect(snippet).not.toMatch(/##|\*\*|\||- Les|https:/);
    expect(snippet).toContain("Ce qui a été fait");
    expect(snippet).toContain("Les thèmes se choisissent dans le tableau de bord");
    expect(snippet).toContain("Section État");
    expect(snippet).not.toContain("---");
    // The matched word carries the markers the interface highlights.
    expect(snippet).toContain("Les [[réglages]] de voix sont regroupés sous Réglages");
  });

  test("starts near the first term when the text is long, and cuts at word boundaries", () => {
    const head = "Un très long compte rendu de session qui parle d'abord du ";

    const padding = "plan puis des fichiers et de beaucoup d'autres sujets sans rapport, ";
    const text = head + padding + "avant d'aborder les réglages de voix et la suite du travail prévu.";
    const snippet = plainSnippet(text, ["reglages"], 140);
    expect(snippet.startsWith("\u2026")).toBe(true);
    const start = snippet.indexOf("r\u00e9glages");
    expect(start).toBeGreaterThan(0);
    expect(start).toBeLessThanOrEqual(60);
    // No cut inside a word: the window opens on a whole word of the original text.
    const body = snippet.slice(1);
    const firstWord = body.slice(0, body.indexOf(" "));
    expect(firstWord.length).toBeGreaterThan(0);
    expect(` ${text} `).toContain(` ${firstWord} `);
    expect(snippet).toContain("[[réglages]]");
    expect(snippet.length).toBeLessThanOrEqual(160);
  });

  test("finds an accented word from an unaccented query and wraps the original spelling", () => {
    const snippet = plainSnippet(
      "Les réglages de voix sont regroupés sous une seule section.",
      ["reglages"]
    );
    expect(snippet).toContain("Les [[réglages]] de voix");
  });

  test("keeps the start of the text when no term matches", () => {
    const text =
      "Le tableau de bord montre les sessions ouvertes, les échecs et les tâches planifiées du jour.";
    const snippet = plainSnippet(text, ["absent"]);
    expect(snippet.startsWith("Le tableau de bord")).toBe(true);
    expect(snippet).not.toContain("[[");
    expect(snippet).not.toContain("\u2026");
  });

  test("returns an empty string for an empty text", () => {
    expect(plainSnippet("", ["mot"])).toBe("");
    expect(plainSnippet("   \n  ", [])).toBe("");
  });

  test("keeps the code of a fenced block and drops the fence lines", () => {
    const text = ["Avant le bloc :", "```bash", "bun run test", "```", "Après le bloc."].join("\n");
    const snippet = plainSnippet(text, ["bloc"]);
    expect(snippet).toContain("Avant le");
    expect(snippet).toContain("bun run test");
    expect(snippet).toContain("Après le bloc.");
    expect(snippet).not.toContain("```");
  });
});

describe("plainText, the stripper the full text search snippets share", () => {
  test("strips a flattened excerpt: heading at the start, bullet mid line, marked word kept", () => {
    // SQLite flattened the line breaks of the answer to spaces before the excerpt.
    expect(plainText("## Ce qui a été fait - Les [[réglages]] de voix sont regroupés sous...")).toBe(
      "Ce qui a été fait Les [[réglages]] de voix sont regroupés sous..."
    );
  });

  test("keeps a marked word that sits right after a stripped mark", () => {
    expect(plainText("## [[Titre]]")).toBe("[[Titre]]");
    expect(plainText("- Les [[réglages]]")).toBe("Les [[réglages]]");
    expect(plainText("> [[Citation]]")).toBe("[[Citation]]");
  });

  test("strips a link and inline code around a marked word", () => {
    expect(plainText("[voir [[mot]] ici](https://example.com/theme)")).toBe("voir [[mot]] ici");
    expect(plainText("Voir `[[mot]]` dans le tableau.")).toBe("Voir [[mot]] dans le tableau.");
  });
});
