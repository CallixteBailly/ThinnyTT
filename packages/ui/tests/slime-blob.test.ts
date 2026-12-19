import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SlimeMood } from "@thinnytt/shared";
import { slimeBlobClass } from "../src/slimeBlob";

/**
 * The palette of the Slime of the window, the one of the floating Slime of the desktop: a class
 * for a mood, and the colour the stylesheet gives to that class. A class the sheet does not know
 * would fall back to the grey of the rest without a word, so both ends are read here.
 */

const uiRoot = new URL("..", import.meta.url).pathname;
const consoleSheet = readFileSync(join(uiRoot, "src/console.css"), "utf8");
const BACKGROUND = /(?:^|;)\s*background\s*:\s*([^;]+);?/;
const RULE = /([^{}]+)\{([^{}]*)\}/g;

/** The background the stylesheet gives to each selector it holds. */
function backgrounds(stylesheet: string): Map<string, string> {
  const out = new Map<string, string>();
  const source = stylesheet.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const rule of source.matchAll(RULE)) {
    const declaration = rule[2].match(BACKGROUND);
    if (!declaration) continue;
    for (const selector of rule[1].split(",").map((part) => part.trim())) {
      out.set(selector, declaration[1].trim());
    }
  }
  return out;
}

const fills = backgrounds(consoleSheet);
const fillOf = (className: string) => fills.get("." + className.split(" ").join("."));

const moods: ReadonlyArray<readonly [SlimeMood, string, string]> = [
  ["idle", "slime-blob is-idle", "var(--signal-grey)"],
  ["standby", "slime-blob is-idle", "var(--signal-grey)"],
  ["working", "slime-blob is-running", "var(--signal-yellow)"],
  ["listening", "slime-blob is-running", "var(--signal-yellow)"],
  ["speaking", "slime-blob is-running", "var(--signal-yellow)"],
  // The thinking Slime takes the pale yellow: its own token, lighter on a light theme.
  ["thinking", "slime-blob is-thinking", "var(--signal-yellow-pale)"],
  ["needs_approval", "slime-blob is-waiting", "var(--signal-yellow)"],
  ["error", "slime-blob is-error", "var(--signal-red)"],
];

describe("The Slime of the window wears the palette of the floating Slime", () => {
  test("one class for a mood, the same in every place the window draws it", () => {
    for (const [mood, className] of moods) {
      expect(slimeBlobClass(mood), mood).toBe(className);
    }
  });

  test("a live microphone counts as at work, and never over what asks for the owner", () => {
    expect(slimeBlobClass("idle", true)).toBe("slime-blob is-running");
    expect(slimeBlobClass("standby", true)).toBe("slime-blob is-running");
    expect(slimeBlobClass("error", true)).toBe("slime-blob is-error");
    expect(slimeBlobClass("needs_approval", true)).toBe("slime-blob is-waiting");
    expect(slimeBlobClass("thinking", true)).toBe("slime-blob is-thinking");
  });

  test("the stylesheet gives each class its colour of the console", () => {
    for (const [, className, fill] of moods) {
      expect(fillOf(className), className).toBe(fill);
    }
    // A blob without a modifier rests.
    expect(fillOf("slime-blob")).toBe("var(--signal-grey)");
  });

  test("green stays the state of a finished session: no Slime wears it", () => {
    const slimes = [...fills].filter(([selector]) => selector.includes(".slime-blob"));
    expect(slimes.length).toBeGreaterThan(0);
    for (const [selector, fill] of slimes) {
      expect(fill, selector).not.toContain("signal-green");
    }
  });
});
