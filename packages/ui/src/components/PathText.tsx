import React, { type ReactNode } from "react";

/**
 * A path as a line of the console reads it: the folder of the user is a tilde, as in a terminal.
 * The path itself is not changed anywhere else, and a title carries it whole.
 */
export function tildePath(value: string): string {
  return value.replace(/^(?:\/Users\/[^/]+|\/home\/[^/]+)(?=\/|$)/, "~");
}

/**
 * A path, or a command that holds one, that wraps after its slashes: never inside a word while a
 * slash can carry the break, and never before a slash, which would read as the start of another
 * path on the next line. The text is the same in the page and on the clipboard.
 */
export const PathText: React.FC<{ value: string }> = ({ value }) => {
  const parts = value.split("/");
  return (
    <>
      {parts.map((part, index) => (
        <React.Fragment key={index}>
          {index > 0 && "/"}
          {/* The root and its first name stay together: a lone slash never ends a line. */}
          {index > 1 && <wbr />}
          {part}
        </React.Fragment>
      ))}
    </>
  );
};

/** A run without a space that holds two slashes or more: a path, or a command that carries one. */
const PATH_TOKEN = /\S*\/\S*\/\S*/g;

/**
 * A text where a path may hide, as the error of an agent does: each path wraps after its
 * slashes, as a path does elsewhere in the console, so that a long one never leaves its last
 * characters alone on a line.
 */
export function withSlashBreaks(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (const match of text.matchAll(PATH_TOKEN)) {
    const at = match.index;
    if (at === undefined) continue;
    if (at > last) out.push(text.slice(last, at));
    const parts = match[0].split("/");
    parts.forEach((part, index) => {
      out.push(part);
      if (index < parts.length - 1) {
        out.push("/");
        out.push(<wbr key={`slash-${key++}`} />);
      }
    });
    last = at + match[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
