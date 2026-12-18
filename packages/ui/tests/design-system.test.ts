import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The style rules of the console, held once for every screen: the palette and its contrast, and
 * the rules of the interface that a machine can check (durations, hover, raw colours, typography).
 */

const uiRoot = new URL("..", import.meta.url).pathname;
const read = (relative: string) => readFileSync(join(uiRoot, relative), "utf8");
const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "");
const withoutUrls = (text: string) => text.replace(/url\("[^"]*"\)/g, "url()");

const consoleSheet = read("src/console.css");
const pageSheet = read("src/session-page.css");
const reportSheet = read("src/components/chat/report-document.css");
const tabsSheet = read("src/project-tabs.css");
const sheets: ReadonlyArray<readonly [string, string]> = [
  ["console.css", consoleSheet],
  ["session-page.css", pageSheet],
  ["report-document.css", reportSheet],
  ["project-tabs.css", tabsSheet],
];

/** The declarations of the first :root block of a sheet: the only place a raw colour is allowed. */
function rootValues(stylesheet: string): Map<string, string> {
  const source = withoutComments(stylesheet);
  const open = source.indexOf(":root");
  const block = source.slice(source.indexOf("{", open) + 1, source.indexOf("}", open));
  const values = new Map<string, string>();
  for (const statement of block.split(";")) {
    const colon = statement.indexOf(":");
    if (colon === -1) continue;
    values.set(statement.slice(0, colon).trim(), statement.slice(colon + 1).trim());
  }
  return values;
}

const tokens = rootValues(consoleSheet);

const HEX = /^#[0-9a-f]{6}$/i;
const ALIAS = /^var\((--[a-z0-9-]+)\)$/;

/** The plain colour a token names, through the aliases of one token to another. */
function colourOf(name: string): string {
  const value = tokens.get(name);
  if (value === undefined) throw new Error("The console declares no token " + name);
  if (HEX.test(value)) return value.toLowerCase();
  const alias = value.match(ALIAS);
  if (alias) return colourOf(alias[1]!);
  throw new Error("The token " + name + " is not a plain colour: " + value);
}

function luminance(hex: string): number {
  const [red, green, blue] = [1, 3, 5].map((offset) => {
    const scaled = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(first: string, second: string): number {
  const a = luminance(colourOf(first));
  const b = luminance(colourOf(second));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** The three depths of the console, from the tone the window shows to the tone of a chip on a card. */
const GROUND = ["--console-modal-ground", "--console-well", "--console-ground"];
const CARDS = ["--console-surface", "--console-strip", "--console-strip-hover"];
const RAISED = ["--console-strip-active", "--console-raise", "--console-raise-hover"];

describe("The palette of the console", () => {
  test("keeps every text at 4.5:1 or more on every surface it is painted on", () => {
    // Each line is the reach of one ink: the surfaces it may be painted on, and no other.
    const inks: ReadonlyArray<readonly [name: string, surfaces: readonly string[]]> = [
      ["--console-text", [...GROUND, ...CARDS, ...RAISED]],
      ["--console-text-muted", [...GROUND, ...CARDS, "--console-strip-active", "--console-raise"]],
      ["--console-text-faint", [...GROUND, ...CARDS]],
      ["--signal-yellow", [...GROUND, ...CARDS, ...RAISED, "--signal-yellow-dim"]],
      ["--signal-yellow-text", [...GROUND, ...CARDS, ...RAISED, "--signal-yellow-dim"]],
      ["--signal-green", [...GROUND, ...CARDS, "--console-strip-active", "--signal-green-dim"]],
      ["--signal-green-text", [...GROUND, ...CARDS, ...RAISED, "--signal-green-dim"]],
      ["--signal-red", [...GROUND, "--console-surface", "--console-strip", "--signal-red-dim"]],
      ["--signal-red-text", [...GROUND, ...CARDS, "--console-strip-active", "--console-raise", "--signal-red-dim"]],
    ];
    for (const [ink, surfaces] of inks) {
      for (const surface of surfaces) {
        expect(contrast(ink, surface), ink + " on " + surface).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  test("keeps the text on the yellow, and the ring of the focus, readable", () => {
    expect(contrast("--on-yellow", "--signal-yellow")).toBeGreaterThanOrEqual(4.5);
    expect(contrast("--on-yellow", "--signal-yellow-hover")).toBeGreaterThanOrEqual(4.5);
    for (const surface of [...GROUND, ...CARDS, ...RAISED]) {
      expect(contrast("--signal-yellow", surface), "the focus ring on " + surface).toBeGreaterThanOrEqual(3);
    }
  });

  test("keeps the mark of every state at 3:1 or more on a fiche, at rest and on hover", () => {
    for (const mark of ["--signal-yellow", "--signal-green", "--signal-red", "--signal-grey"]) {
      for (const surface of CARDS) {
        expect(contrast(mark, surface), mark + " on " + surface).toBeGreaterThanOrEqual(3);
      }
    }
  });

  test("lays its surfaces in steps, each one lighter than the one below it", () => {
    const ladder = ["--console-modal-ground", "--console-well", "--console-ground", ...CARDS, ...RAISED];
    for (let step = 1; step < ladder.length; step += 1) {
      const above = luminance(colourOf(ladder[step]!));
      const below = luminance(colourOf(ladder[step - 1]!));
      expect(above, ladder[step] + " lighter than " + ladder[step - 1]).toBeGreaterThan(below);
    }
  });
});

interface Rule {
  selector: string;
  declarations: Map<string, string>;
}

/** The rules of a sheet, its comments taken out and its nested blocks flattened. */
function rulesOf(stylesheet: string): Rule[] {
  const rules: Rule[] = [];
  for (const match of withoutComments(stylesheet).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = match[1]!.trim().split(/\s+/).join(" ");
    if (selector.startsWith("@")) continue;
    const declarations = new Map<string, string>();
    for (const statement of match[2]!.split(";")) {
      const colon = statement.indexOf(":");
      if (colon === -1) continue;
      declarations.set(statement.slice(0, colon).trim().toLowerCase(), statement.slice(colon + 1).trim());
    }
    rules.push({ selector, declarations });
  }
  return rules;
}

/** Every file under a folder of the package, the hidden folders left out. */
function filesUnder(root: string): string[] {
  const files: string[] = [];
  const walk = (relative: string) => {
    for (const entry of readdirSync(join(uiRoot, relative), { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const child = join(relative, entry.name);
      if (entry.isDirectory()) walk(child);
      else if (/\.(ts|tsx|css)$/.test(entry.name)) files.push(child);
    }
  };
  walk(root);
  return files;
}

// This file names what it forbids, so the rules it checks read the sources alone, never itself.
const sourceFiles = filesUnder("src");
const codeFiles = sourceFiles.filter((path) => !path.endsWith(".css"));
const milliseconds = (value: string) => parseFloat(value) * (value.endsWith("ms") ? 1 : 1000);

describe("The rules of the interface", () => {
  test("keep every raw colour inside the tokens", () => {
    const rawColour = /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i;
    for (const [name, sheet] of sheets) {
      // The page of a report borrows the tokens of the console and keeps a fallback for each.
      const body = withoutUrls(withoutComments(sheet))
        .replace(/:root\s*\{[^}]*\}/, "")
        .replace(/var\(--[a-z0-9-]+,\s*#[0-9a-f]{6}\)/g, "var(fallback)");
      expect(body.match(rawColour), name + " paints a colour outside its tokens").toBeNull();
    }
    for (const file of codeFiles) {
      expect(withoutUrls(read(file)).match(rawColour), file + " paints a colour of its own").toBeNull();
    }
  });

  test("keep every transition and animation under 200 ms", () => {
    const duration = /(\d*\.?\d+)(ms|s)\b/g;
    const limit = milliseconds(tokens.get("--speed")!);
    expect(limit).toBeGreaterThan(0);
    expect(limit).toBeLessThanOrEqual(200);
    for (const [name, sheet] of sheets) {
      for (const rule of rulesOf(sheet)) {
        for (const [property, value] of rule.declarations) {
          if (!/^(transition|animation)/.test(property)) continue;
          for (const match of value.matchAll(duration)) {
            expect(milliseconds(match[0]), rule.selector + " { " + property + ": " + value + " } (" + name + ")").toBeLessThanOrEqual(200);
          }
        }
      }
    }
    for (const file of codeFiles) {
      for (const match of read(file).matchAll(/\b(?:transition|animation)\s*:\s*["'`]([^"'`]+)["'`]/g)) {
        for (const time of match[1]!.matchAll(duration)) {
          expect(milliseconds(time[0]), file + ": " + match[0]).toBeLessThanOrEqual(200);
        }
      }
    }
  });

  test("never lift a control on hover, and never hide one until it is hovered", () => {
    const lifts = /^(transform|translate|scale|rotate|box-shadow)$/;
    for (const [name, sheet] of sheets) {
      const rules = rulesOf(sheet);
      for (const rule of rules) {
        if (!rule.selector.includes(":hover")) continue;
        for (const property of rule.declarations.keys()) {
          expect(lifts.test(property), rule.selector + " lifts on hover (" + name + ")").toBe(false);
        }
        for (const property of ["opacity", "visibility"]) {
          const shown = rule.declarations.get(property);
          if (shown === undefined || shown === "0" || shown === "hidden") continue;
          const atRest = rules.find((other) => other.selector === rule.selector.replace(/:hover/g, ""));
          const resting = atRest?.declarations.get(property);
          expect(
            resting === undefined || resting === "1" || resting === "visible",
            rule.selector + " is hidden at rest (" + name + ")"
          ).toBe(true);
        }
      }
    }
  });

  test("draw the edges of the controls in the neutral greys alone", () => {
    const edge = /^border$|^border-(top|right|bottom|left)(-color)?$|^border-color$/;
    // The greys of the lines and of the inks are all neutral; no signal colour ever draws an edge.
    const neutral =
      /^(transparent|none|currentcolor|var\(--(console-line|console-line-strong|console-text|console-text-muted|console-text-faint|rail-ring)(,[^)]*)?\))$/;
    for (const [name, sheet] of sheets) {
      for (const rule of rulesOf(sheet)) {
        // A border on a pseudo-element draws a glyph (the tick of a finished step), not an edge.
        if (rule.selector.includes("::")) continue;
        for (const [property, value] of rule.declarations) {
          if (!edge.test(property)) continue;
          const colour = value
            .replace(/#?\b[\d.]+(px|em|rem|%)\b/g, "")
            .replace(/\b(solid|dashed|dotted|double|groove|ridge|inset|outset)\b/g, "")
            .trim();
          // A width alone ("0") names no colour.
          if (!/[a-z]/i.test(colour)) continue;
          expect(neutral.test(colour), rule.selector + " { " + property + ": " + value + " } (" + name + ")").toBe(true);
        }
      }
    }
  });

  test("round every corner on the one scale: 6, 8, 12 and 16 px, and the pill", () => {
    // The tokens of the corners are the five of the scale and no other: a step of a retired
    // design survives a redesign easily, since a token declared nowhere in use still resolves.
    const scale = new Map<string, string>([
      ["--radius-sm", "6px"],
      ["--radius", "8px"],
      ["--radius-lg", "12px"],
      ["--radius-xl", "16px"],
      ["--radius-pill", "999px"],
    ]);
    for (const [name, value] of scale) {
      expect(tokens.get(name), name).toBe(value);
    }
    for (const name of tokens.keys()) {
      expect(name.startsWith("--radius") && !scale.has(name), name + " sits outside the scale").toBe(false);
    }
    const onScale = /^var\(--radius(-sm|-lg|-xl|-pill)?(,\s*[^),]+)?\)$|^50%$/;
    for (const [name, sheet] of sheets) {
      for (const rule of rulesOf(sheet)) {
        // The Slime is drawn, not built: the blob and its eyes take the radii of a drawing.
        if (rule.selector.includes(".slime-blob")) continue;
        for (const [property, value] of rule.declarations) {
          if (!/^(border-radius|border-(top|bottom)-(left|right)-radius)$/.test(property)) continue;
          expect(
            onScale.test(value),
            rule.selector + " { " + property + ": " + value + " } (" + name + ")"
          ).toBe(true);
        }
      }
    }
  });

  test("write no em dash, in the code or in the texts", () => {
    const dash = String.fromCharCode(0x2014);
    const escaped = ["\\", "u2014"].join("");
    for (const file of sourceFiles) {
      const source = read(file);
      expect(source.includes(dash), file + " holds an em dash").toBe(false);
      expect(source.includes(escaped), file + " holds an em dash as an escape").toBe(false);
    }
    // The tests are code too. A test may name the dash to guard against it, so only the
    // character itself is refused there, never its escape.
    for (const file of filesUnder("tests")) {
      expect(read(file).includes(dash), file + " holds an em dash").toBe(false);
    }
  });

  test("keep to the typography, the icons and the plain surfaces of the interface", () => {
    const banned: ReadonlyArray<readonly [RegExp, string]> = [
      [/lucide/i, "Lucide"],
      [/Space Grotesk/i, "Space Grotesk"],
      [/(?<!-)serif/, "a serif family"],
      [/backdrop-filter/, "a blur behind a surface"],
      [/background-clip:\s*text/, "a gradient clipped into text"],
      [/feTurbulence/, "a grain overlay"],
      [/IntersectionObserver|whileInView|data-animate/, "an appearance bound to the scroll"],
    ];
    for (const file of [...sourceFiles, "package.json"]) {
      const source = read(file);
      for (const [pattern, what] of banned) {
        expect(source.match(pattern), file + " uses " + what).toBeNull();
      }
    }
  });
});
