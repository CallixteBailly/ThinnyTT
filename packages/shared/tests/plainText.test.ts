import { describe, expect, test } from "bun:test";
import { plainExcerpt, stripMarkdown } from "../src/plainText";

describe("stripMarkdown", () => {
  test("keeps the words of bold, italics and code", () => {
    expect(stripMarkdown("**Ce qui est fait** et *à venir* dans `adapters/zcode.ts`")).toBe(
      "Ce qui est fait et à venir dans adapters/zcode.ts",
    );
    expect(stripMarkdown("Un __mot__ en _italique_ et un ~~mot~~ barré")).toBe("Un mot en italique et un mot barré");
  });

  test("keeps the words of a link and of an image, without their address", () => {
    expect(stripMarkdown("Voir [le rapport](https://example.com/a) et ![logo](a.png)")).toBe("Voir le rapport et logo");
  });

  test("takes the marks that open a line", () => {
    expect(stripMarkdown("## Titre\n\n- un point\n* deux\n> une citation\n1. premier")).toBe(
      "Titre ·\n\n· un point\n· deux\n· une citation\n1. premier",
    );
    // The mark of the first line goes alone: nothing precedes what it opened. A title keeps a
    // separator after it: its text follows.
    expect(stripMarkdown("- un point\n- deux")).toBe("un point\n· deux");
    expect(stripMarkdown("## Résumé\r\nLe script est nettoyé.")).toBe("Résumé ·\r\nLe script est nettoyé.");
  });

  test("takes the rule of a table and its separators", () => {
    expect(stripMarkdown("| Nom | État |\n| --- | :-: |\n| a | b |")).toBe("Nom État\n\na b");
  });

  test("takes a rule of the page, of three marks or more, apart or joined", () => {
    expect(stripMarkdown("Avant\n---\nAprès")).toBe("Avant\n\nAprès");
    expect(stripMarkdown("Avant\n****\n_ _ _\nAprès")).toBe("Avant\n\n\nAprès");
    // A line that says something else keeps its marks.
    expect(stripMarkdown("--- vu dans le journal")).toBe("--- vu dans le journal");
  });

  test("leaves a bar that is not the edge of a cell of a table", () => {
    expect(stripMarkdown("'+cmd|calc")).toBe("'+cmd|calc");
    expect(stripMarkdown("a | b")).toBe("a | b");
  });

  test("takes the fences of a block of code and keeps its lines", () => {
    expect(stripMarkdown("```ts\nconst a = 1;\n```")).toBe("const a = 1;\n");
  });

  test("leaves a word that carries an asterisk or an underscore on its own", () => {
    expect(stripMarkdown("a_b et 2 * 3")).toBe("a_b et 2 * 3");
  });
});

describe("plainExcerpt", () => {
  test("gives one plain line from Markdown with an emoji", () => {
    expect(plainExcerpt("✅ **Ce qui est fait** - Le lecteur de sessions `adapters/zcode.ts` est\nen place.")).toBe(
      "Ce qui est fait - Le lecteur de sessions adapters/zcode.ts est en place.",
    );
  });

  test("removes an emoji that carries no Markdown", () => {
    expect(plainExcerpt("Terminé 🎉 tout est bon")).toBe("Terminé tout est bon");
  });

  test("keeps a separator between a title and the items of its list, once the text reads on one line", () => {
    // The answer an agent wrote to the assistant: a title, an empty line, then a list whose items carry emoji.
    expect(
      plainExcerpt(
        "✅ **Ce qui est fait**\n\n- Le lecteur de sessions `adapters/zcode.ts` est réécrit.\n- 📁 Le rapport d'architecture est à jour (`docs/architecture/REPORT.md`).",
      ),
    ).toBe(
      "Ce qui est fait · Le lecteur de sessions adapters/zcode.ts est réécrit. · Le rapport d'architecture est à jour (docs/architecture/REPORT.md).",
    );
    // Several empty lines or items left empty give one separator, and none at the ends.
    expect(plainExcerpt("\n- Pommes\n\n- \n* Poires\n")).toBe("Pommes · Poires");
    // A title of the first line, then its text; two paragraphs; a line wrapped inside a sentence.
    expect(plainExcerpt("## Résumé\nLe script est nettoyé.")).toBe("Résumé · Le script est nettoyé.");
    expect(plainExcerpt("Premier paragraphe.\n\nSecond.")).toBe("Premier paragraphe. · Second.");
    expect(plainExcerpt("Intro\n## Titre\nTexte")).toBe("Intro · Titre · Texte");
    expect(plainExcerpt("Le lecteur `a.ts` est\nen place.")).toBe("Le lecteur a.ts est en place.");
  });

  test("leaves an empty text empty", () => {
    expect(plainExcerpt("   \n ")).toBe("");
  });

  test("keeps the words of a link cut before its end, as the title a session kept short can be", () => {
    // The first order of a session, cut where it was stored: the address of the link is not whole.
    expect(plainExcerpt("[$impeccable](/Users/anthonybailly/.zcode/skills/impeccab…")).toBe("$impeccable");
    expect(plainExcerpt("Voir [le rapport](https://example.com/a/ra")).toBe("Voir le rapport");
  });

  test("leaves the rest of a text of several lines when a link mark is left open on one of them", () => {
    // A line broken inside its sentence reads on one line; the mark stays, as before this rule.
    expect(plainExcerpt("Voir [doc](lien\nLa suite du texte.")).toBe("Voir [doc](lien La suite du texte.");
  });
});
