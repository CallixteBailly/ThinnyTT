import { describe, expect, test } from "bun:test";
import { withoutEmoji, withoutEmojiMarkdown } from "../src/index";
import { withoutEmojiEntities, withoutEmojiProse } from "../src/emoji";

const ANSWER = [
  "✅ **Ce qui est fait**",
  "",
  "- Le lecteur de sessions est réécrit.",
  "- 📁 Le rapport d'architecture est à jour (`docs/REPORT.md`).",
  "- ✅",
  "",
  "⚠️ **Ce qui attend**",
  "",
  "1️⃣ L'accord d'écrire dans `tests/zcode.test.ts`.",
  "2. La suite de bout en bout n'a pas été relancée.",
  "",
  "| Fichier | État |",
  "| --- | --- |",
  "| `adapters/zcode.ts` | ✅ Fait |",
  "",
  "```bash",
  "# 🚀 lance la suite",
  "echo '✅ done'",
  "```",
  "",
  "❌ **Un point bloquant** : deux fixtures.",
  "",
  "🚀",
  "",
  "Dis-moi si je donne l'accord. 🚀",
].join("\n");

describe("An emoji taken out of a text", () => {
  test("goes, with what completes it: the tone, the joiner, the flag, the cap", () => {
    expect(withoutEmoji("✅ Fait, ⚠️ en attente, ❌ échec, 🚀 lancé, 📁 dossier")).toBe(" Fait,  en attente,  échec,  lancé,  dossier");
    expect(withoutEmoji("👍🏽 ok")).toBe(" ok");
    expect(withoutEmoji("Une 👨‍👩‍👧 famille")).toBe("Une  famille");
    expect(withoutEmoji("🇫🇷 français")).toBe(" français");
    expect(withoutEmoji("1️⃣ premier")).toBe("1 premier");
  });

  test("leaves a digit, a letter, an arrow and the signs that are words", () => {
    expect(withoutEmoji("42 tests, #1, *deux*, → la suite, © 2026 Acme, ® marque, ™ déposé")).toBe(
      "42 tests, #1, *deux*, → la suite, © 2026 Acme, ® marque, ™ déposé",
    );
    expect(withoutEmoji("©️ 2026")).toBe("© 2026");
  });

  test("touches nothing else, and gives back the very text when it holds none", () => {
    const text = "Deux  espaces  et une fin. \n";
    expect(withoutEmoji(text)).toBe(text);
    const clean = "Rien à faire.";
    expect(withoutEmoji(clean)).toBe(clean);
  });
});

describe("An emoji taken out of a Markdown answer", () => {
  test("leaves the words of the answer in order", () => {
    expect(withoutEmojiMarkdown(ANSWER)).toBe(
      [
        "**Ce qui est fait**",
        "",
        "- Le lecteur de sessions est réécrit.",
        "- Le rapport d'architecture est à jour (`docs/REPORT.md`).",
        "",
        "**Ce qui attend**",
        "",
        "1 L'accord d'écrire dans `tests/zcode.test.ts`.",
        "2. La suite de bout en bout n'a pas été relancée.",
        "",
        "| Fichier | État |",
        "| --- | --- |",
        "| `adapters/zcode.ts` | Fait |",
        "",
        "```bash",
        "# 🚀 lance la suite",
        "echo '✅ done'",
        "```",
        "",
        "**Un point bloquant** : deux fixtures.",
        "",
        "Dis-moi si je donne l'accord.",
      ].join("\n"),
    );
  });

  test("keeps what is quoted as code, and a fence of tildes", () => {
    expect(withoutEmojiMarkdown("La commande `echo ✅` est passée.")).toBe("La commande `echo ✅` est passée.");
    expect(withoutEmojiMarkdown("~~~\n🎉\n~~~\n")).toBe("~~~\n🎉\n~~~\n");
  });

  test("keeps the indentation of a nested line and a closing backtick that never came", () => {
    expect(withoutEmojiMarkdown("- Père\n  - ✅ Enfant")).toBe("- Père\n  - Enfant");
    expect(withoutEmojiMarkdown("Un `code ✅ sans fin")).toBe("Un `code ✅ sans fin");
  });

  test("gives back the very text when nothing changed", () => {
    const clean = "## Titre\n\n- Un point  avec deux espaces. \n\n```js\nconst a = 1;\n```";
    expect(withoutEmojiMarkdown(clean)).toBe(clean);
  });
});

describe("An emoji in the HTML of a report page", () => {
  test("goes when a number entity writes it, and the other numbers stay", () => {
    expect(withoutEmojiEntities("a &#128512; b &#x1F680; c &#169; d &#8212; e &#x25CF; f")).toBe(
      "a  b  c &#169; d &#8212; e &#x25CF; f"
    );
    expect(withoutEmojiEntities("Sans entité")).toBe("Sans entité");
    expect(withoutEmojiEntities("&#x110000; hors du cadre")).toBe("&#x110000; hors du cadre");
  });

  test("leaves one space where one stood, and the ends of a line", () => {
    expect(withoutEmojiProse("<p>Fait ✅ en 2 h</p>\n  a   b")).toBe("<p>Fait en 2 h</p>\n  a   b");
    expect(withoutEmojiProse("<em>a</em> 🚀 <strong>b</strong>")).toBe("<em>a</em> <strong>b</strong>");
    expect(withoutEmojiProse("a  b")).toBe("a  b");
  });
});
