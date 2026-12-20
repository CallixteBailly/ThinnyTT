/**
 * No emoji in what the console shows: a state is told by the dot and the word of the console, an
 * action by its drawn icon. A model writes some all the same, and a vendor list carries a few, so
 * every text of the interface passes here before it is drawn. Code is never touched: an emoji in a
 * command, a fixture or a diff belongs to what is shown as it is.
 */

// An emoji with everything that completes it (skin tone, joiner, keycap, selector) and the
// flags. A digit, # or * counts only as the base of a keycap, so a number is never touched.
const EMOJI_SOURCE = String.raw`[0-9#*]\uFE0F?\u20E3|[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u200D\u20E3\uFE0F]+`;

/** True when a text holds anything that could be an emoji. A cheap look before the real work. */
const MAYBE_EMOJI = new RegExp(
  String.raw`\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|[\u{E0020}-\u{E007F}\u200D\u20E3\uFE0F]`,
  "u",
);

/** The signs that are pictographs too: they are words, and they stay. */
const SIGN = /^[\u00A9\u00AE\u2122\uFE0F]+$/u;

/** A keycap emoji: its digit is a number, so only the cap goes. */
const KEYCAP = /^[0-9#*]\uFE0F?\u20E3$/u;

/** The runs of backticks at the start of a text: its length tells a quoted code. */
const TICKS = /^`+/;

/**
 * The text without its emojis. Nothing else is touched, not a space: the caller knows whether the
 * text is prose, Markdown or a title. The signs (c), (r) and (tm) stay, without their selector.
 */
export function withoutEmoji(text: string): string {
  if (!MAYBE_EMOJI.test(text)) return text;
  return text.replace(new RegExp(EMOJI_SOURCE, "gu"), (found) => {
    if (KEYCAP.test(found)) return found[0]!;
    return SIGN.test(found) ? found.replace(/\uFE0F/gu, "") : "";
  });
}

/** A fence of code: three backticks or three tildes, at most three spaces from the edge. */
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** A list item or a heading left without a word once its emoji is gone. */
const BARE_MARK = /^ {0,3}(?:[-*+]|\d{1,9}[.)]|#{1,6})\s*$/;

/** The emoji of one line, outside the code it quotes (`code`, ``code``). */
function outsideCode(line: string): { text: string; changed: boolean } {
  let out = "";
  let at = 0;
  let changed = false;
  while (at < line.length) {
    const open = line.indexOf("`", at);
    if (open < 0) {
      const part = withoutEmoji(line.slice(at));
      changed ||= part !== line.slice(at);
      out += part;
      break;
    }
    const before = withoutEmoji(line.slice(at, open));
    changed ||= before !== line.slice(at, open);
    out += before;
    const marks = line.slice(open).match(TICKS)![0].length;
    let close = -1;
    // The code ends at the next run of exactly the same length.
    for (let i = line.indexOf("`", open + marks); i >= 0; ) {
      const run = line.slice(i).match(TICKS)![0].length;
      if (run === marks) {
        close = i;
        break;
      }
      i = line.indexOf("`", i + run);
    }
    if (close < 0) {
      // Never closed: the backticks are letters.
      out += line.slice(open);
      break;
    }
    out += line.slice(open, close + marks);
    at = close + marks;
  }
  return { text: out, changed };
}

/**
 * The spaces an emoji leaves behind: the line keeps the indentation it had (a nested line of a
 * list), a doubled space where the emoji stood becomes one, the ends are clean. A line left
 * without a word, a list item or a heading without a word, goes.
 */
function tidy(was: string, line: string): string {
  const body = line.trimStart().replace(/[ \t]{2,}/g, " ").replace(/[ \t]+$/, "");
  if (!body.trim() || BARE_MARK.test(line)) return "";
  return was.match(/^[ \t]*/)![0] + body;
}

/**
 * A Markdown text without its emojis, ready to be drawn. Fenced code and quoted code keep every
 * character. A line that held an emoji is put back in order: the space it left goes, a list item
 * or a heading that has no word any more goes with it, and the blank lines they leave collapse.
 */
export function withoutEmojiMarkdown(markdown: string): string {
  if (!MAYBE_EMOJI.test(markdown)) return markdown;
  const lines: string[] = [];
  let fence: string | null = null;
  let changed = false;
  for (const line of markdown.split("\n")) {
    const mark = line.match(FENCE);
    if (fence || mark) {
      if (mark) fence = fence && !mark[1].startsWith(fence) ? fence : fence ? null : mark[1].slice(0, 3);
      lines.push(line);
      continue;
    }
    const result = outsideCode(line);
    if (!result.changed) {
      lines.push(line);
      continue;
    }
    changed = true;
    lines.push(tidy(line, result.text));
  }
  if (!changed) return markdown;
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").replace(/\n+$/, "");
}

/** An emoji a page of HTML writes as a number entity, decimal or hexadecimal. */
const EMOJI_ENTITY = /&#(?:(x[0-9a-f]{1,6})|([0-9]{1,7}));/gi;

/** The text without the emojis written as number entities: the number is read as a character. */
export function withoutEmojiEntities(text: string): string {
  if (!text.includes("&#")) return text;
  return text.replace(EMOJI_ENTITY, (entity, hex: string | undefined, dec: string | undefined) => {
    const code = Number.parseInt(hex ? hex.slice(1) : dec ?? "", hex ? 16 : 10);
    return code <= 0x10ffff && withoutEmoji(String.fromCodePoint(code)) === "" ? "" : entity;
  });
}

/**
 * The prose of a page without its emojis, line by line: where one stood between two spaces, one
 * remains. The ends of a line are kept: in HTML, they separate two tags. A line that held none is
 * given back as it is, the aligned spaces of a table included.
 */
export function withoutEmojiProse(text: string): string {
  if (!MAYBE_EMOJI.test(text)) return text;
  let changed = false;
  const lines = text.split("\n").map((line) => {
    const clean = withoutEmoji(line);
    if (clean === line) return line;
    changed = true;
    return clean.replace(/[ \t]{2,}/g, " ");
  });
  return changed ? lines.join("\n") : text;
}
