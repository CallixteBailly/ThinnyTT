import { describe, expect, test } from "bun:test";
import { toSpeechText } from "../src/assistant";

// On 2026-12-16 the replies were cut at 220 characters before they reached the voice: a story of
// 1 259 characters was read as 201. The texts here are invented, of the same shape.
const STORY = Array.from(
  { length: 14 },
  (_, index) =>
    `Le soir venu, le lampadaire numéro ${index + 1} s'alluma seul au bord de la lande, et personne ne sut jamais pourquoi.`,
).join(" ");

describe("toSpeechText, the reply as it is read aloud", () => {
  test("a long reply is read to its end: whole, without an ellipsis added", () => {
    expect(STORY.length).toBeGreaterThan(1200);
    expect(toSpeechText(STORY)).toBe(STORY);
  });

  test("the opening of a story comes whole with its title, without its emoji", () => {
    expect(
      toSpeechText(
        "Avec plaisir ! Voici une petite histoire pour toi... ❄️\n\n**La Reine des Glaces et le Lampadaire**\n\nDans un royaume au nord de la Bretagne vivait Eira, la Reine des Glaces.",
      ),
    ).toBe(
      "Avec plaisir ! Voici une petite histoire pour toi... La Reine des Glaces et le Lampadaire Dans un royaume au nord de la Bretagne vivait Eira, la Reine des Glaces.",
    );
  });

  test("an emoji is left out of what is said, and the words around it stay", () => {
    expect(toSpeechText("Avec plaisir ! 😊 Si tu veux autre chose, je suis là.")).toBe(
      "Avec plaisir ! Si tu veux autre chose, je suis là.",
    );
    expect(toSpeechText("Ça va très bien, merci ! 😊 Et de ton côté ?")).toBe("Ça va très bien, merci ! Et de ton côté ?");
    expect(toSpeechText("C'est fait ✅.")).toBe("C'est fait.");
    expect(toSpeechText("🎉 Réglé.")).toBe("Réglé.");
    expect(toSpeechText("😀😃😄😁😆")).toBe("");
  });

  test("an emoji goes with what completes it: skin tone, joiner, keycap, flag, selector", () => {
    expect(toSpeechText("👍🏽 Bien reçu.")).toBe("Bien reçu.");
    expect(toSpeechText("👨‍👩‍👧 une famille")).toBe("une famille");
    expect(toSpeechText("1️⃣ Première étape.")).toBe("Première étape.");
    expect(toSpeechText("🇫🇷 Bonjour.")).toBe("Bonjour.");
    expect(toSpeechText("❤️ Merci.")).toBe("Merci.");
    expect(toSpeechText("☑️ Coché.")).toBe("Coché.");
  });

  test("what is not an emoji stays: numbers, a # or a * alone, accents, guillemets, signs read as words", () => {
    const text = "Il fait 10 °C (ressenti 7 °C), 3 * 4 font 12, dossier #12 : « ThinnyTT » © 2026, ® et ™.";
    expect(toSpeechText(text)).toBe(text);
    expect(toSpeechText("A → B, • une puce")).toBe("A → B, • une puce");
  });

  test("a link keeps its label: its address is never said", () => {
    expect(toSpeechText("Regarde [cela](https://example.com/page/42?q=a) maintenant.")).toBe("Regarde cela maintenant.");
    expect(toSpeechText("![le schéma](https://example.com/schema.png) le montre.")).toBe("le schéma le montre.");
  });

  test("a bare address is said by its name: no scheme, no path, no query", () => {
    expect(toSpeechText("Voici le lien : https://example.com/page/42?q=a.")).toBe("Voici le lien : example.com.");
    expect(toSpeechText("Va sur http://www.exemple.fr/x et dis-moi.")).toBe("Va sur exemple.fr et dis-moi.");
  });

  test("the marks of Markdown stay out, as before", () => {
    expect(toSpeechText("## Titre\n\n- **Un** point, du `code` et un *mot* en italique.")).toBe(
      "Titre Un point, du code et un mot en italique.",
    );
    expect(toSpeechText("Avant.\n```js\nconsole.log(1);\n```\nAprès.")).toBe("Avant. Après.");
  });

  test("a quote and a task box are not read as signs", () => {
    expect(toSpeechText("> Une citation\nLa suite.")).toBe("Une citation La suite.");
    expect(toSpeechText("- [ ] À faire\n- [x] Fait")).toBe("À faire Fait");
  });

  test("no space is left where an emoji stood", () => {
    expect(toSpeechText("Un (sourire 😊), puis la suite 😊 !")).toBe("Un (sourire), puis la suite !");
  });

  test("a second pass changes nothing: the reply is cleaned again where it is kept", () => {
    const once = toSpeechText(
      "Avec plaisir ! 😊 Voici [le lien](https://example.com/a?b=1) : https://exemple.fr/x.\n\n> Une note. 😊",
    );
    expect(once).toBe("Avec plaisir ! Voici le lien : exemple.fr. Une note.");
    expect(toSpeechText(once)).toBe(once);
  });
});
