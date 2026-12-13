/** Search extracts: the daemon marks the matched words with [[ and ]]. */

export type SnippetPart = { type: "text"; value: string } | { type: "match"; value: string };

const MATCH = /\[\[([\s\S]*?)\]\]/g;

/** Splits an extract into plain and matched stretches. A lone marker stays as plain text. */
export function splitSnippet(snippet: string): SnippetPart[] {
  const parts: SnippetPart[] = [];
  let last = 0;
  for (const match of snippet.matchAll(MATCH)) {
    const index = match.index;
    if (index > last) parts.push({ type: "text", value: snippet.slice(last, index) });
    parts.push({ type: "match", value: match[1]! });
    last = index + match[0].length;
  }
  if (last < snippet.length) parts.push({ type: "text", value: snippet.slice(last) });
  return parts;
}
