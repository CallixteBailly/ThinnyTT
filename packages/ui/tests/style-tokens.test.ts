import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Every token a style sheet of the interface reads is declared somewhere: a custom property that
 * is read and declared nowhere has no value, and the whole declaration that reads it falls (a gap
 * of nothing, a padding of nothing) without a word from the browser. `--sp-3` was read for six days
 * while the scale of the console has no such step.
 */

const uiRoot = new URL("..", import.meta.url).pathname;
const src = join(uiRoot, "src");
const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "");

/** Every source file of the interface, by its path from `src` (never a build nor a review sheet). */
const files = (suffix: string): string[] =>
  readdirSync(src, { recursive: true })
    .map(String)
    .filter((entry) => entry.endsWith(suffix))
    .sort();

/** A custom property declared in a sheet: at the start of a line, or right after a brace or a sign. */
const DECLARED_IN_A_SHEET = /(?:^|[;{\s])(--[A-Za-z0-9_-]+)\s*:/g;
/** A custom property set from the code of a component: a key of a style object, or a `setProperty`. */
const DECLARED_IN_CODE = /["'`](--[A-Za-z0-9_-]+)["'`]\s*:|setProperty\(\s*["'`](--[A-Za-z0-9_-]+)["'`]/g;
/** A token read with nothing behind it: one read with a fallback keeps its declaration standing. */
const READ_WITHOUT_FALLBACK = /var\(\s*(--[A-Za-z0-9_-]+)\s*\)/g;

const names = (text: string, pattern: RegExp): string[] => [...text.matchAll(pattern)].flatMap((match) => match.slice(1).filter(Boolean));

describe("the tokens the style sheets read", () => {
  test("are all declared somewhere: none is read that no sheet and no component declares", () => {
    const sheets = files(".css");
    expect(sheets.length).toBeGreaterThan(1);

    const declared = new Set<string>();
    for (const sheet of sheets) {
      for (const name of names(withoutComments(readFileSync(join(src, sheet), "utf8")), DECLARED_IN_A_SHEET)) declared.add(name);
    }
    for (const file of files(".tsx")) {
      for (const name of names(readFileSync(join(src, file), "utf8"), DECLARED_IN_CODE)) declared.add(name);
    }

    const readNowhere: string[] = [];
    for (const sheet of sheets) {
      const text = withoutComments(readFileSync(join(src, sheet), "utf8"));
      for (const name of new Set(names(text, READ_WITHOUT_FALLBACK))) {
        if (!declared.has(name)) readNowhere.push(name + " in " + sheet);
      }
    }

    expect(readNowhere).toEqual([]);
  });
});
