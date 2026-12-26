/**
 * The report page an agent wrote for an order launched without the user: a fenced block whose
 * language is `report`, holding HTML built for that order. It sits in the final answer beside the
 * `recap` block. Nothing of that HTML is drawn as it came: `sanitizeReportHtml` rebuilds it from an
 * allowlist of tags, attributes and classes, so a page can carry neither script, style, image nor
 * form. Nor emoji: a text and an attribute lose them, the character or the number entity that
 * writes one.
 */

import { withoutEmoji, withoutEmojiEntities, withoutEmojiProse } from "./emoji";

/** Largest report page read from an answer; the rest of the block is cut. */
export const REPORT_MAX_CHARS = 120_000;
/** Longest title of a report page kept for a summary. */
export const REPORT_TITLE_MAX_CHARS = 140;

/** The bullet or number that opens a line of a recap, removed when the lines read. */
export const RECAP_BULLET = /^\s*(?:[-*+]|\d+[.)])\s+/;
export const RECAP_HEADLINE_MAX_CHARS = 140;

/** What the closing note of a task names to the agent. The allowlist of the sanitizer is wider. */
export const REPORT_VOCABULARY = {
  tags: [
    "h1", "h2", "h3", "p", "ul", "ol", "li", "dl", "dt", "dd",
    "table", "thead", "tbody", "tr", "th", "td",
    "strong", "em", "code", "pre", "blockquote", "a",
    "details", "summary", "aside", "div", "section", "footer", "span",
    "hr", "br", "time", "small",
  ],
  /** Layout classes: an opening paragraph, figures, check lists, steps, two columns, a note. */
  layouts: ["r-lead", "r-kpis", "r-todo", "r-steps", "r-grid", "r-note"],
  /** State classes: on a list item, on an aside, on a span, a cell or a figure. */
  states: ["is-done", "is-todo", "is-failed", "is-skipped", "is-good", "is-warn", "is-bad"],
} as const;

/**
 * The fence that opens a block of the answer: three backticks or more, at the start of their own
 * line. A report is also written as `rapport` by a French answer.
 */
const OPENING_FENCE = /^[ \t]{0,3}`{3,}[ \t]*(report|rapport|recap|proposals|propositions|pending)[ \t]*$/i;
/** The fence that closes a block: backticks alone on their line, as in the answer drawn. */
const CLOSING_FENCE = /^[ \t]{0,3}`{3,}[ \t]*$/;

/** What a finished answer holds once its report page and its recap are taken out. */
export interface TaskOutput {
  /** The HTML of the report page, or null when the text carries none. */
  report: string | null;
  /** The lines of the recap, or null when the text carries none. */
  recap: string | null;
  /** The first line of the recap without its bullet, cut short, or null. */
  headline: string | null;
  /** The text without its blocks. */
  details: string;
}

/** The kinds of block an agent closes its answer with. */
export type ClosingBlockKind = "report" | "recap" | "proposals" | "pending";

/** Every closing block of an answer, each read once at the most. */
export type ClosingBlocks = Record<ClosingBlockKind, string | null>;

/** What a finished answer holds once every closing block is taken out. */
export interface ClosingOutput extends TaskOutput {
  /** The improvements the agent proposes for its routine, or null when it wrote none. */
  proposals: string | null;
  /** The work the agent left running when it ended, or null when it left none. */
  pending: string | null;
}

interface OpenBlock {
  kind: ClosingBlockKind;
  /** The line of the fence that opened it, put back in the text when it never closes. */
  fence: string;
  body: string[];
}

/** The language of a fence as a kind of block: `rapport` and `propositions` are the French names. */
function blockKind(language: string): ClosingBlockKind {
  const lower = language.toLowerCase();
  if (lower === "recap") return "recap";
  if (lower === "proposals" || lower === "propositions") return "proposals";
  if (lower === "pending") return "pending";
  return "report";
}

/** Keeps the body of a block that closed, when it is the first of its kind and says something. */
function keepBlock(open: OpenBlock, kept: ClosingBlocks): void {
  const body = open.body.join("\n").trim();
  if (body !== "" && kept[open.kind] === null) kept[open.kind] = body;
}

/** The recap of a closed answer, read from its blocks: its lines and its point. */
function recapOf(recap: string | null): { headline: string | null } {
  if (recap === null) return { headline: null };
  const firstLine = recap.split("\n").map((line) => line.trim()).find((line) => line.length > 0) ?? "";
  const words = firstLine.replace(RECAP_BULLET, "").trim();
  return { headline: words ? Array.from(words).slice(0, RECAP_HEADLINE_MAX_CHARS).join("") : null };
}

/**
 * Reads every closing block an agent wrote for someone who was away: fenced blocks whose languages
 * are `report` (or `rapport`), `recap`, `proposals` (or `propositions`) and `pending`. The first
 * block of each kind is kept, in the order of the text; a block that never closes is not read. A
 * fence that opens a block ends the one being read, so a report left open does not swallow the
 * recap that follows it.
 */
export function splitClosingBlocks(text: string): ClosingOutput {
  const details: string[] = [];
  const kept: ClosingBlocks = { report: null, recap: null, proposals: null, pending: null };
  let block: OpenBlock | null = null;

  // A block that ends leaves a blank line in its place, so what precedes and what follows stay apart.
  for (const raw of text.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (block && CLOSING_FENCE.test(line)) {
      keepBlock(block, kept);
      details.push("");
      block = null;
      continue;
    }
    const opening = line.match(OPENING_FENCE);
    if (opening) {
      if (block) {
        keepBlock(block, kept);
        details.push("");
      }
      block = { kind: blockKind(opening[1]!), fence: line, body: [] };
      continue;
    }
    if (block) block.body.push(line);
    else details.push(line);
  }
  if (block) details.push(block.fence, ...block.body);

  const { headline } = recapOf(kept.recap);
  return {
    report: kept.report,
    recap: kept.recap,
    headline,
    proposals: kept.proposals,
    pending: kept.pending,
    details: details.join("\n").replace(/\n{3,}/g, "\n\n").trim(),
  };
}

/** The report page and the recap of a closed answer, without the blocks a routine alone reads. */
export function splitTaskOutput(text: string): TaskOutput {
  const { report, recap, headline, details } = splitClosingBlocks(text);
  return { report, recap, headline, details };
}

const ALLOWED_TAGS = new Set<string>([
  ...REPORT_VOCABULARY.tags,
  "h4", "b", "i", "tfoot", "caption", "article", "header", "figure", "figcaption",
  "abbr", "kbd", "mark", "sub", "sup",
]);
const VOID_TAGS = new Set(["br", "hr"]);
/** Elements whose whole content is dropped: raw text, foreign content, or inert markup. */
const OPAQUE_TAGS = new Set([
  "script", "style", "textarea", "title", "xmp", "iframe", "noembed", "noframes", "noscript",
  "svg", "math", "template", "frameset",
]);
/** Foreign elements alone honour a self-closing tag. */
const FOREIGN_TAGS = new Set(["svg", "math"]);
const ALLOWED_CLASSES = new Set<string>([...REPORT_VOCABULARY.layouts, ...REPORT_VOCABULARY.states]);
/** Only what the console knows how to open: a page of the web. A mail address stays plain text. */
const SAFE_URL = /^https?:\/\//i;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const LIMITS = { href: 2000, title: 300 };

const SPACE_CHARS = new Set([0x20, 0x09, 0x0a, 0x0c, 0x0d]);
const GT = 0x3e;
const SLASH = 0x2f;
const EQUALS = 0x3d;

interface RawAttr {
  name: string;
  /** The value without its quotes, or null when the attribute has none. */
  value: string | null;
}

interface RawTag {
  name: string;
  /** Index just after the closing `>`. */
  end: number;
  closing: boolean;
  selfClosing: boolean;
  attrs: RawAttr[];
}

function isLetter(code: number): boolean {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
}

function skipSpaces(text: string, from: number): number {
  let index = from;
  while (SPACE_CHARS.has(text.charCodeAt(index))) index += 1;
  return index;
}

/**
 * Reads the tag that opens at `start`, attributes included, the way a browser does: a `>` inside a
 * quoted value does not close it. Null when the text ends inside the tag: a browser drops it.
 */
function readTag(text: string, start: number): RawTag | null {
  let index = start + 1;
  let closing = false;
  if (text.charCodeAt(index) === SLASH) {
    closing = true;
    index += 1;
  }
  if (!isLetter(text.charCodeAt(index))) return null;
  const nameStart = index;
  index += 1;
  for (let code = text.charCodeAt(index); isLetter(code) || (code >= 0x30 && code <= 0x39) || code === 0x2d; code = text.charCodeAt(index)) {
    index += 1;
  }
  const name = text.slice(nameStart, index).toLowerCase();
  const attrs: RawAttr[] = [];
  let selfClosing = false;
  for (;;) {
    index = skipSpaces(text, index);
    const code = text.charCodeAt(index);
    if (Number.isNaN(code)) return null;
    if (code === GT) break;
    if (code === SLASH) {
      if (text.charCodeAt(index + 1) === GT) {
        selfClosing = true;
        index += 1;
        break;
      }
      // A slash that closes nothing is stepped over; the browser reads on.
      index += 1;
      continue;
    }
    const attrStart = index;
    for (;;) {
      const next = text.charCodeAt(index);
      if (Number.isNaN(next) || SPACE_CHARS.has(next) || next === EQUALS || next === GT || next === SLASH) break;
      index += 1;
    }
    const attrName = text.slice(attrStart, index).toLowerCase();
    let value: string | null = null;
    index = skipSpaces(text, index);
    if (text.charCodeAt(index) === EQUALS) {
      index = skipSpaces(text, index + 1);
      const quote = text.charCodeAt(index);
      if (quote === 0x22 || quote === 0x27) {
        index += 1;
        const valueStart = index;
        while (text.charCodeAt(index) !== quote) {
          if (Number.isNaN(text.charCodeAt(index))) return null;
          index += 1;
        }
        value = text.slice(valueStart, index);
        index += 1;
      } else if (Number.isNaN(quote)) {
        return null;
      } else if (quote === GT) {
        value = "";
      } else {
        const valueStart = index;
        for (let next = text.charCodeAt(index); !Number.isNaN(next) && !SPACE_CHARS.has(next) && next !== GT; next = text.charCodeAt(index)) {
          index += 1;
        }
        value = text.slice(valueStart, index);
      }
    }
    if (index === attrStart) {
      index += 1;
      continue;
    }
    attrs.push({ name: attrName, value });
  }
  return { name, end: index + 1, closing, selfClosing, attrs };
}

/** Whether a tag opens at `index`: `<` then a letter, or `</` then a letter. */
function opensTag(text: string, index: number): boolean {
  const after = text.charCodeAt(index + 1);
  if (isLetter(after)) return true;
  return after === SLASH && isLetter(text.charCodeAt(index + 2));
}

/** Index just after the comment that opens at `index`; the end of the text when it never closes. */
function afterComment(text: string, index: number): number {
  if (text.startsWith("<!-->", index)) return index + 5;
  if (text.startsWith("<!--->", index)) return index + 6;
  const plainEnd = text.indexOf("-->", index + 4);
  const bangEnd = text.indexOf("--!>", index + 4);
  if (plainEnd < 0 && bangEnd < 0) return text.length;
  return bangEnd < 0 || (plainEnd >= 0 && plainEnd < bangEnd) ? plainEnd + 3 : bangEnd + 4;
}

/** Index just after the `>` of a doctype, a CDATA section or a processing instruction. */
function afterDeclaration(text: string, index: number): number {
  const close = text.indexOf(">", index + 2);
  return close < 0 ? text.length : close + 1;
}

type Mark =
  /** A `<` that opens no tag: a character at `start`. */
  | { kind: "character"; start: number; plainFrom: number }
  /** A tag from `start` to `end`, attributes included. */
  | { kind: "tag"; start: number; end: number; tag: RawTag; plainFrom: number }
  /** No tag follows: the text is plain from `plainFrom` to its end. */
  | { kind: "text"; plainFrom: number }
  /** A comment or a tag that the text ends inside: the rest is taken away, as in a browser. */
  | { kind: "cut" };

/**
 * What the text holds after `from`, a `<` included: the first tag or the first `<` that opens
 * nothing, comments and declarations stepped over. `plainFrom` is where the text between the last
 * of them and what follows begins, so nothing of that stretch is lost.
 */
function nextMark(text: string, from: number): Mark {
  let index = from;
  // The text between the last comment or declaration and what follows begins here.
  let plainFrom = from;
  for (;;) {
    const bracket = text.indexOf("<", index);
    if (bracket < 0) return { kind: "text", plainFrom };
    index = bracket;
    if (text.startsWith("<!--", index)) {
      const end = afterComment(text, index);
      if (end >= text.length) return { kind: "cut" };
      index = end;
      plainFrom = end;
      continue;
    }
    if (text.startsWith("<!", index) || text.startsWith("<?", index)) {
      const end = afterDeclaration(text, index);
      if (end >= text.length) return { kind: "cut" };
      index = end;
      plainFrom = end;
      continue;
    }
    if (!opensTag(text, index)) return { kind: "character", start: index, plainFrom };
    const tag = readTag(text, index);
    return tag ? { kind: "tag", start: index, end: tag.end, tag, plainFrom } : { kind: "cut" };
  }
}

/** Index just after the content of the element `name` that opens at `from`, nested tags counted. */
function skipElement(text: string, from: number, name: string): number {
  let depth = 1;
  let index = from;
  while (depth > 0) {
    const next = text.indexOf("<", index);
    if (next < 0) return text.length;
    // A `<` that opens no tag is a character of the content; so is a tag the text ends inside,
    // which is never the closing tag looked for.
    if (!opensTag(text, next)) {
      index = next + 1;
      continue;
    }
    const tag = readTag(text, next);
    if (!tag) {
      index = next + 1;
      continue;
    }
    if (tag.name === name) {
      if (tag.closing || tag.selfClosing) depth -= 1;
      else depth += 1;
    }
    index = tag.end;
  }
  return index;
}

function escapeText(text: string): string {
  return withoutEmojiProse(withoutEmojiEntities(text))
    .replace(/\u0000/g, "\ufffd")
    .replace(/\u2014/g, "-")
    .replace(/&(?:mdash|#8212|#x2014);/gi, "-")
    .replace(/&(?![a-zA-Z][a-zA-Z0-9]{1,31};|#(?:[0-9]{1,7};|[xX][0-9a-fA-F]{1,6};))/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeAttribute(text: string): string {
  return escapeText(text).replace(/"/g, "&quot;");
}

/** The value of an attribute that survives, or null when it is dropped. */
function cleanAttribute(element: string, attr: RawAttr): string | null {
  const raw = attr.value;
  switch (attr.name) {
    case "class": {
      if (raw === null) return null;
      const kept = raw.split(/\s+/).filter((token) => ALLOWED_CLASSES.has(token));
      return kept.length > 0 ? kept.join(" ") : null;
    }
    case "href": {
      if (raw === null) return null;
      const href = raw.trim();
      return href.length <= LIMITS.href && SAFE_URL.test(href) && !CONTROL_CHARS.test(href) ? href : null;
    }
    case "title":
      return raw === null ? "" : Array.from(raw).slice(0, LIMITS.title).join("");
    case "open":
      return element === "details" ? "" : null;
    case "colspan":
    case "rowspan": {
      if ((element !== "td" && element !== "th") || raw === null || !/^\d{1,4}$/.test(raw)) return null;
      return String(Math.min(Math.max(Number(raw), 1), 1000));
    }
    case "start":
      return element === "ol" && raw !== null && /^-?\d{1,7}$/.test(raw) ? raw : null;
    case "datetime":
      return element === "time" && raw !== null && /^[\da-zA-Z:+.\- ]{1,64}$/.test(raw) ? raw : null;
    case "lang":
      return raw !== null && /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{1,8})*$/.test(raw) ? raw : null;
    case "dir":
      return raw === "ltr" || raw === "rtl" || raw === "auto" ? raw : null;
    default:
      return null;
  }
}

function startTag(tag: RawTag): string {
  const parts = [`<${tag.name}`];
  const seen = new Set<string>();
  for (const attr of tag.attrs) {
    // A repeated attribute loses to its first occurrence, as in a browser.
    if (seen.has(attr.name)) continue;
    seen.add(attr.name);
    const value = cleanAttribute(tag.name, attr);
    if (value !== null) parts.push(` ${attr.name}="${escapeAttribute(value)}"`);
  }
  parts.push(">");
  return parts.join("");
}

/**
 * Rebuilds the HTML of a report page from what it may contain: the tags, the layout and state
 * classes, and the attributes named above. Everything else goes, with the content of a script, a
 * style or a foreign element. Text is escaped on the way out and an em dash becomes a hyphen, so
 * the result is markup the reader can trust whatever the agent wrote.
 */
export function sanitizeReportHtml(html: string): string {
  const text = html.length > REPORT_MAX_CHARS ? html.slice(0, REPORT_MAX_CHARS) : html;
  const out: string[] = [];
  const open: string[] = [];
  const length = text.length;
  let index = 0;
  while (index < length) {
    const bracket = text.indexOf("<", index);
    if (bracket < 0) {
      out.push(escapeText(text.slice(index)));
      break;
    }
    if (bracket > index) out.push(escapeText(text.slice(index, bracket)));
    index = bracket;

    const mark = nextMark(text, index);
    // A comment or a tag that the text ends inside takes the rest away, as in a browser.
    if (mark.kind === "cut") break;
    // What a comment or a declaration leaves before what follows is plain text.
    const stop = mark.kind === "text" ? text.length : mark.start;
    if (stop > mark.plainFrom) out.push(escapeText(text.slice(mark.plainFrom, stop)));
    // No tag follows: the rest has just been read.
    if (mark.kind === "text") break;
    // A `<` that opens no tag is a character, `</>` and `</ ` alike: the rest of the page stays.
    if (mark.kind === "character") {
      out.push("&lt;");
      index = mark.start + 1;
      continue;
    }
    index = mark.end;
    const { tag } = mark;
    if (tag.closing) {
      const at = open.lastIndexOf(tag.name);
      if (at >= 0) {
        while (open.length > at) out.push(`</${open.pop()}>`);
      }
      continue;
    }
    // Everything after `plaintext` is text, to the end.
    if (tag.name === "plaintext") {
      out.push(escapeText(text.slice(index)));
      break;
    }
    // An element that hides its content takes it away, opened or self-closed alike, except a
    // foreign element that closes at once.
    if (OPAQUE_TAGS.has(tag.name) && !(tag.selfClosing && FOREIGN_TAGS.has(tag.name))) {
      index = skipElement(text, index, tag.name);
      continue;
    }
    if (ALLOWED_TAGS.has(tag.name)) {
      out.push(startTag(tag));
      if (!VOID_TAGS.has(tag.name)) open.push(tag.name);
    }
  }
  while (open.length > 0) out.push(`</${open.pop()}>`);
  return out.join("").trim();
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", laquo: "«", raquo: "»",
  hellip: "…", ndash: "–", mdash: "-", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“",
  eacute: "é", egrave: "è", agrave: "à", ccedil: "ç", uacute: "ú", euro: "€",
};

/** Reads the entities of a text: the names it knows, and every number. The others stay as written. */
function decodeEntities(text: string): string {
  return text.replace(/&([a-zA-Z][a-zA-Z0-9]{1,31}|#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6});/g, (whole, name: string) => {
    if (name[0] === "#") {
      const code = name[1]!.toLowerCase() === "x" ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/** The elements whose end starts a new line in the words of a page. */
const BLOCK_TAGS = new Set([
  "h1", "h2", "h3", "h4", "h5", "h6", "p", "li", "tr", "div", "section", "article", "aside", "header",
  "footer", "blockquote", "pre", "table", "ul", "ol", "dl", "dd", "dt", "figcaption", "summary", "details",
]);

/**
 * The words of an HTML fragment: no tag, entities read, one block on each line. One pass from left
 * to right, so a page reads as fast rebuilt as raw, whatever its shape.
 */
function plainText(html: string): string {
  const out: string[] = [];
  let index = 0;
  for (;;) {
    const bracket = html.indexOf("<", index);
    if (bracket < 0) {
      out.push(html.slice(index));
      break;
    }
    if (bracket > index) out.push(html.slice(index, bracket));
    const mark = nextMark(html, bracket);
    // A comment or a tag that the text ends inside takes the rest away, as in a browser.
    if (mark.kind === "cut") break;
    // What a comment or a declaration leaves before what follows is plain text.
    const stop = mark.kind === "text" ? html.length : mark.start;
    if (stop > mark.plainFrom) out.push(html.slice(mark.plainFrom, stop));
    // No tag follows: the rest has just been read.
    if (mark.kind === "text") break;
    if (mark.kind === "character") {
      out.push("<");
      index = mark.start + 1;
      continue;
    }
    index = mark.end;
    const { tag } = mark;
    if (tag.name === "br") {
      out.push("\n");
    } else if (tag.closing) {
      if (BLOCK_TAGS.has(tag.name)) out.push("\n");
    } else if (tag.name === "plaintext") {
      // Everything after `plaintext` is text, to the end.
      out.push(html.slice(index));
      break;
    } else if (OPAQUE_TAGS.has(tag.name) && !(tag.selfClosing && FOREIGN_TAGS.has(tag.name))) {
      // An element that hides its content brings no word.
      index = skipElement(html, index, tag.name);
    }
  }
  return decodeEntities(out.join(""))
    .split("\n")
    .map((line) => withoutEmoji(line).replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n");
}

/**
 * The title of a report page: the words of its first `h1` that says something, cut short. Null
 * without one. Read in one pass, quote by quote, from a page rebuilt or not: a heading hidden in
 * a script or in an attribute is never the title.
 */
export function reportTitle(html: string): string | null {
  const text = html.length > REPORT_MAX_CHARS ? html.slice(0, REPORT_MAX_CHARS) : html;
  let index = 0;
  for (;;) {
    const bracket = text.indexOf("<", index);
    if (bracket < 0) return null;
    const mark = nextMark(text, bracket);
    // Nothing that could be a heading follows.
    if (mark.kind === "text" || mark.kind === "cut") return null;
    if (mark.kind === "character") {
      index = mark.start + 1;
      continue;
    }
    index = mark.end;
    const { tag } = mark;
    if (tag.closing) continue;
    // Everything after `plaintext` is text: no title follows it.
    if (tag.name === "plaintext") return null;
    if (tag.name === "h1") {
      const end = skipElement(text, index, "h1");
      const words = plainText(text.slice(index, end)).replace(/\n/g, " ").trim();
      if (words) return Array.from(words).slice(0, REPORT_TITLE_MAX_CHARS).join("");
      // Empty: the reading goes on after it.
      index = end;
      continue;
    }
    // An element that hides its content takes it away: a heading inside it is not a title.
    if (OPAQUE_TAGS.has(tag.name) && !(tag.selfClosing && FOREIGN_TAGS.has(tag.name))) {
      index = skipElement(text, index, tag.name);
    }
  }
}

/** The words of a report page, block by block, for the clipboard. */
export function reportText(html: string): string {
  return plainText(html);
}
