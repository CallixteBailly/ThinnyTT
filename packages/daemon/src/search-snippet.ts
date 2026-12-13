/**
 * Snippets of the session search built from Markdown text: the marks go, the words stay.
 * Two paths serve the snippets: the full text search of SQLite (an excerpt the engine
 * already cut and flattened to one line) and the fallback rows (summary or title) that
 * carry raw Markdown. Both go through the same stripper, `plainText`; `plainSnippet`
 * adds the windowing around the first match.
 */

const ELLIPSIS = "\u2026";
const CONTEXT_BEFORE = 40;

/** Case folded and without diacritics, so "réglages" and "reglages" compare equal.
    Length preserving on Latin text: an index found here lands on the same span of the
    original string. */
function fold(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/** Removes the Markdown marks of a message: headings, bullets, quotes, emphasis, inline
    code, links and tables. Works on raw text with its line breaks as well as on an
    excerpt where SQLite already flattened them to spaces (the marks then follow a space
    instead of a line start). The [[ and ]] markers of the search interface pass through
    untouched; the words, the code and the table cells stay as text. */
export function plainText(text: string): string {
  let out = text;
  // Fenced code: the fence lines go, the code stays as text.
  out = out.replace(/^[ \t]*(```|~~~)[^\n]*$/gm, "");
  // Table separator rows (pipes, dashes, colons) carry no words: dropped.
  out = out.replace(/^[ \t]*\|?[ \t]*:?-+:?[ \t]*(\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/gm, "");
  // A run of dashes left over from a flattened separator carries no words either.
  out = out.replace(/(?:^|[ \t])-{3,}(?=[ \t]|$)/g, " ");
  // Every table row loses its pipes; the spaces around them keep the cells apart.
  out = out.replace(/\|/g, " ");
  // Heading marks, at a line start or after the space of a flattened break.
  out = out.replace(/(?:^|[ \t\n])#{1,6}[ \t]+/g, " ");
  // Dash and star bullets, same widths; the plus sign keeps its line-start meaning only,
  // so an addition in prose ("3 + 4") survives.
  out = out.replace(/(?:^|[ \t\n])[-*][ \t]+/g, " ");
  out = out.replace(/(?:^|\n)[ \t]*\+[ \t]+/g, " ");
  // Numbered list marks stay line anchored: "3." mid sentence is a figure, not a list.
  out = out.replace(/(?:^|\n)[ \t]*\d+[.)][ \t]+/g, " ");
  // Blockquote marks.
  out = out.replace(/(?:^|[ \t\n])>[ \t]?/g, " ");
  // Images and links: the label stays, the target goes; a marker may sit in the label.
  out = out.replace(/!\[([^\[\]]*(?:\[\[[^\]]*\]\][^\[\]]*)*)\]\([^)]*\)/g, "$1");
  out = out.replace(/\[([^\[\]]*(?:\[\[[^\]]*\]\][^\[\]]*)*)\]\([^)]*\)/g, "$1");
  // Emphasis around words, strong before italic.
  out = out.replace(/\*\*([^*]+)\*\*/g, "$1");
  out = out.replace(/__([^_]+)__/g, "$1");
  out = out.replace(/(^|[^\w*])\*([^*\n]+)\*(?=[^\w*]|$)/g, "$1$2");
  out = out.replace(/(^|[^\w_])_([^_\n]+)_(?=[^\w_]|$)/g, "$1$2");
  // Inline code backticks.
  out = out.replace(/`([^`]+)`/g, "$1");
  return out.replace(/\s+/g, " ").trim();
}

function wrapMatch(text: string, index: number, length: number): string {
  return `${text.slice(0, index)}[[${text.slice(index, index + length)}]]${text.slice(index + length)}`;
}

/** Text of a message without its Markdown marks, with at most `max` characters around the first match. */
export function plainSnippet(text: string, terms: string[], max = 140): string {
  const clean = plainText(text);
  if (!clean) return "";

  const folded = fold(clean);
  // The earliest match of any term in the cleaned text.
  let firstIndex = -1;
  let firstLength = 0;
  for (const term of terms) {
    const trimmed = term.trim();
    if (!trimmed) continue;
    const index = folded.indexOf(fold(trimmed));
    if (index === -1) continue;
    if (firstIndex === -1 || index < firstIndex) {
      firstIndex = index;
      firstLength = trimmed.length;
    }
  }

  // Short text: everything shows, only the first term gets its markers.
  if (clean.length <= max) {
    return firstIndex === -1 ? clean : wrapMatch(clean, firstIndex, firstLength);
  }

  // The window opens about 40 characters before the term, on the start of a word.
  let start = 0;
  if (firstIndex !== -1) {
    start = Math.max(0, firstIndex - CONTEXT_BEFORE);
    if (start > 0) {
      const boundary = clean.indexOf(" ", start + 1);
      if (boundary !== -1 && boundary < firstIndex) start = boundary + 1;
    }
  }
  let end = Math.min(clean.length, start + max);
  if (end < clean.length) {
    // Cut after the last whole word of the window (the term itself stays inside).
    const boundary = clean.lastIndexOf(" ", end);
    if (boundary > start && (firstIndex === -1 || boundary >= firstIndex + firstLength)) {
      end = boundary;
    }
  }
  const window = firstIndex === -1 ? clean.slice(start, end) : wrapMatch(clean.slice(start, end), firstIndex - start, firstLength);
  const lead = start > 0 ? ELLIPSIS : "";
  const tail = end < clean.length ? ELLIPSIS : "";
  return lead + window + tail;
}
