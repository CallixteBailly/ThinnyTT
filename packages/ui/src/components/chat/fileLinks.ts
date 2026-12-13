/**
 * Finds file paths in plain agent text so they can be shown as links. A path needs at least
 * one folder and a file extension: bare words such as "node.js" or "v1.2" are left alone,
 * and URLs are never cut into pieces.
 */

export type TextToken = { type: "text"; value: string } | { type: "file"; value: string };

const PATH_PATTERN =
  /(?:~\/|\.\.\/|\.\/|\/)?(?:[A-Za-z0-9_@+.~-]+\/)+[A-Za-z0-9_@+.~-]+\.[A-Za-z0-9]{1,8}(?:\.[A-Za-z0-9]{1,8})?/g;

/** Characters that may belong to a path on its left: when one precedes the match, the match is part of a larger word or URL. */
const GLUED_LEFT = /[A-Za-z0-9_@:/#.~-]/;
/** Characters right after the match that show it was cut: a longer name or a deeper folder. */
const GLUED_RIGHT = /[A-Za-z0-9_/-]/;
/** A first path segment that reads like a domain name: the text is a URL without its scheme. */
const DOMAIN_LIKE_FIRST_SEGMENT = /^[a-z0-9-]+\.[a-z]{2,4}$/i;
const TRAILING_PUNCTUATION = /[.,;:!?)\]'"]+$/;

export function tokenizeFileLinks(text: string): TextToken[] {
  const tokens: TextToken[] = [];
  let lastIndex = 0;
  for (const match of text.matchAll(PATH_PATTERN)) {
    const start = match.index ?? 0;
    let value = match[0];
    const end = start + value.length;

    const previous = start > 0 ? text[start - 1]! : "";
    const next = end < text.length ? text[end]! : "";
    const afterNext = end + 1 < text.length ? text[end + 1]! : "";
    const trimmed = value.replace(TRAILING_PUNCTUATION, "");
    // "a.tar.gz" or "file.ts.bak" continue; "src/a.ts." is a sentence ending.
    const dotContinues = next === "." && /[A-Za-z0-9]/.test(afterNext);
    const gluedLeft = previous !== "" && GLUED_LEFT.test(previous);
    const gluedRight = (next !== "" && GLUED_RIGHT.test(next)) || dotContinues || trimmed === "";
    const firstSegment = value.replace(/^\//, "").slice(0, Math.max(value.indexOf("/", 1), 0));
    const looksLikeUrl = !/^[~.]/.test(value) && DOMAIN_LIKE_FIRST_SEGMENT.test(firstSegment);
    if (gluedLeft || gluedRight || looksLikeUrl) {
      continue;
    }
    value = trimmed;

    if (start > lastIndex) {
      tokens.push({ type: "text", value: text.slice(lastIndex, start) });
    }
    tokens.push({ type: "file", value });
    lastIndex = start + value.length;
  }
  if (lastIndex < text.length) {
    tokens.push({ type: "text", value: text.slice(lastIndex) });
  }
  return tokens;
}

/**
 * Splits agent text into reasoning and answer sections. Agents that inline their reasoning
 * wrap it in <think>, <thinking> or <thought>; an unclosed tag means reasoning is still
 * streaming.
 */
export type ThinkingSection = { type: "thinking"; text: string } | { type: "text"; text: string };

const THINKING_TAG = /<(think|thinking|thought)\b[^>]*>([\s\S]*?)(?:<\/\1\s*>|$)/gi;

export function splitThinkingSections(text: string): ThinkingSection[] {
  const sections: ThinkingSection[] = [];
  let lastIndex = 0;
  for (const match of text.matchAll(THINKING_TAG)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    const before = text.slice(lastIndex, start);
    if (before.trim()) {
      sections.push({ type: "text", text: before.trim() });
    }
    const thought = match[2]?.trim() ?? "";
    if (thought) {
      sections.push({ type: "thinking", text: thought });
    }
    lastIndex = end;
  }
  const rest = text.slice(lastIndex);
  if (rest.trim()) {
    sections.push({ type: "text", text: rest.trim() });
  }
  return sections;
}
