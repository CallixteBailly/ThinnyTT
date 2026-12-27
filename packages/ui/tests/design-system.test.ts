import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CONSOLE_THEMES, consoleThemeMode } from "@thinnytt/shared";

/**
 * The style rules of the console, held once for every screen: the palette of each theme and its
 * contrast, and the rules of the interface that a machine can check (durations, hover, raw
 * colours, typography).
 */

const uiRoot = new URL("..", import.meta.url).pathname;
const read = (relative: string) => readFileSync(join(uiRoot, relative), "utf8");
const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "");
const withoutUrls = (text: string) => text.replace(/url\("[^"]*"\)/g, "url()");

const consoleSheet = read("src/console.css");
const themesSheet = read("src/themes.css");
const pageSheet = read("src/session-page.css");
const reportSheet = read("src/components/chat/report-document.css");
const tabsSheet = read("src/project-tabs.css");
const macSheet = read("src/mac.css");
const phoneSheet = read("src/phone.css");
const sheets: ReadonlyArray<readonly [string, string]> = [
  ["console.css", consoleSheet],
  ["themes.css", themesSheet],
  ["session-page.css", pageSheet],
  ["report-document.css", reportSheet],
  ["project-tabs.css", tabsSheet],
  ["mac.css", macSheet],
  ["phone.css", phoneSheet],
];

/** The blocks that declare the tokens of a theme, and no rule besides: the only place a raw colour is allowed. */
const TOKEN_BLOCK = /^(?::root|\[data-theme="[a-z]+"\])(?:\s*,\s*(?::root|\[data-theme="[a-z]+"\]))*$/;
const THEME_OF = /\[data-theme="([a-z]+)"\]/g;

/** The declarations of one block of tokens. */
function blockValues(block: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const statement of block.split(";")) {
    const colon = statement.indexOf(":");
    if (colon === -1) continue;
    values.set(statement.slice(0, colon).trim(), statement.slice(colon + 1).trim());
  }
  return values;
}

/** The declarations of the first :root block of a sheet. */
function rootValues(stylesheet: string): Map<string, string> {
  const source = withoutComments(stylesheet);
  const open = source.indexOf(":root");
  return blockValues(source.slice(source.indexOf("{", open) + 1, source.indexOf("}", open)));
}

/** The blocks of the themes of a sheet, by the id of the theme. The root is the block of the theme dark. */
function themeBlocks(stylesheet: string): Map<string, Map<string, string>> {
  const blocks = new Map<string, Map<string, string>>();
  for (const match of withoutComments(stylesheet).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = match[1]!.trim();
    if (!TOKEN_BLOCK.test(selector)) continue;
    for (const theme of selector.matchAll(THEME_OF)) blocks.set(theme[1]!, blockValues(match[2]!));
  }
  return blocks;
}

const tokens = rootValues(consoleSheet);
const blocks = new Map([...themeBlocks(consoleSheet), ...themeBlocks(themesSheet)]);

const HEX = /^#[0-9a-f]{6}$/i;
const ALIAS = /^var\((--[a-z0-9-]+)\)$/;

function luminance(hex: string): number {
  const [red, green, blue] = [1, 3, 5].map((offset) => {
    const scaled = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

interface Palette {
  id: string;
  mode: "dark" | "light";
  /** The tokens the theme declares on its own; those it leaves to the root are left out. */
  declared: Map<string, string>;
  /** Every token the theme paints with: those of the root under those of its own block. */
  tokens: Map<string, string>;
  colourOf(name: string): string;
  contrast(first: string, second: string): number;
}

/** The palette of a theme: the root under the block that declares the theme. */
function paletteOf(id: string, declared: Map<string, string>): Palette {
  const merged = new Map(tokens);
  for (const [name, value] of declared) merged.set(name, value);
  const colourOf = (name: string): string => {
    const value = merged.get(name);
    if (value === undefined) throw new Error("The console declares no token " + name);
    if (HEX.test(value)) return value.toLowerCase();
    const alias = value.match(ALIAS);
    if (alias) return colourOf(alias[1]!);
    throw new Error("The token " + name + " is not a plain colour: " + value);
  };
  return {
    id,
    mode: merged.get("color-scheme") === "light" ? "light" : "dark",
    declared,
    tokens: merged,
    colourOf,
    contrast(first: string, second: string): number {
      const a = luminance(colourOf(first));
      const b = luminance(colourOf(second));
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    },
  };
}

const palettes = CONSOLE_THEMES.map((id) => paletteOf(id, blocks.get(id) ?? new Map()));

/** The three depths of the console, from the tone the window shows to the tone of a chip on a card. */
const GROUND = ["--console-modal-ground", "--console-well", "--console-ground"];
const CARDS = ["--console-surface", "--console-strip", "--console-strip-hover"];
const RAISED = ["--console-strip-active", "--console-raise", "--console-raise-hover"];

/**
 * Where an ink may be painted. The veil of a modal of a light theme is a shade thrown over the
 * page, and nothing is written on it: it is left out there, and kept for the dark themes.
 */
const groundsOf = (mode: "dark" | "light"): readonly string[] => (mode === "dark" ? GROUND : GROUND.slice(1));

/** The steps of a theme, from its darkest tone to its lightest. */
const LADDER: Record<"dark" | "light", readonly string[]> = {
  // A dark theme climbs from the veil of a modal toward the chip on a card.
  dark: ["--console-modal-ground", "--console-well", "--console-ground", ...CARDS, ...RAISED],
  // A light theme has its window as its lightest tone and steps down into shade: the field is
  // hollow, the chip stands out and the veil of a modal is the darkest.
  light: [
    "--console-modal-ground",
    "--console-raise-hover",
    "--console-raise",
    "--console-strip-active",
    "--console-strip-hover",
    "--console-well",
    "--console-strip",
    "--console-ground",
    "--console-surface",
  ],
};

/**
 * The reach of one ink: the surfaces it may be painted on, and no other. On a dark ground the
 * yellow, the green and the red are inks of their own; on a light one they are fills alone, and
 * their marks (--mark-*) carry the words, the glyphs and the strokes.
 */
function inksOf(mode: "dark" | "light"): ReadonlyArray<readonly [name: string, surfaces: readonly string[]]> {
  const GROUND = groundsOf(mode);
  const common: ReadonlyArray<readonly [string, readonly string[]]> = [
    ["--console-text", [...GROUND, ...CARDS, ...RAISED]],
    ["--console-text-muted", [...GROUND, ...CARDS, "--console-strip-active", "--console-raise"]],
    ["--console-text-faint", [...GROUND, ...CARDS]],
    ["--mark-yellow", [...GROUND, ...CARDS, ...RAISED, "--signal-yellow-dim"]],
    ["--signal-yellow-text", [...GROUND, ...CARDS, ...RAISED, "--signal-yellow-dim"]],
    ["--mark-green", [...GROUND, ...CARDS, "--console-strip-active", "--signal-green-dim"]],
    ["--signal-green-text", [...GROUND, ...CARDS, ...RAISED, "--signal-green-dim"]],
    ["--mark-red", [...GROUND, "--console-surface", "--console-strip", "--signal-red-dim"]],
    ["--signal-red-text", [...GROUND, ...CARDS, "--console-strip-active", "--console-raise", "--signal-red-dim"]],
  ];
  if (mode === "light") return common;
  return [
    ...common,
    ["--signal-yellow", [...GROUND, ...CARDS, ...RAISED, "--signal-yellow-dim"]],
    ["--signal-green", [...GROUND, ...CARDS, "--console-strip-active", "--signal-green-dim"]],
    ["--signal-red", [...GROUND, "--console-surface", "--console-strip", "--signal-red-dim"]],
  ];
}

describe("The palettes of the themes", () => {
  test("declare one block per theme of the console, and no other", () => {
    expect([...blocks.keys()].sort()).toEqual([...CONSOLE_THEMES].sort());
    // The page without a theme and the theme dark are one palette.
    expect(blocks.get("dark")).toEqual(tokens);
    for (const id of CONSOLE_THEMES) expect(blocks.get(id)!.get("color-scheme"), id).toBe(consoleThemeMode(id));
  });

  test("let the themes of one appearance change the same tokens", () => {
    // A token a theme leaves out is the one of the root, painted for the dark theme: a light theme
    // cannot leave one out, and two themes of one appearance cannot drift apart.
    for (const mode of ["light", "dark"] as const) {
      const ofMode = CONSOLE_THEMES.filter((id) => consoleThemeMode(id) === mode && id !== mode);
      const names = new Set(ofMode.flatMap((id) => [...blocks.get(id)!.keys()]));
      expect(names.size).toBeGreaterThan(0);
      for (const id of ofMode) {
        for (const name of names) expect(blocks.get(id)!.has(name), id + " declares " + name).toBe(true);
      }
    }
  });

  test("keep every text at 4.5:1 or more on every surface it is painted on", () => {
    for (const palette of palettes) {
      for (const [ink, surfaces] of inksOf(palette.mode)) {
        for (const surface of surfaces) {
          expect(palette.contrast(ink, surface), palette.id + ": " + ink + " on " + surface).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  test("keep the text on the yellow, and the ring of the focus, readable", () => {
    for (const palette of palettes) {
      expect(palette.contrast("--on-yellow", "--signal-yellow"), palette.id).toBeGreaterThanOrEqual(4.5);
      expect(palette.contrast("--on-yellow", "--signal-yellow-hover"), palette.id).toBeGreaterThanOrEqual(4.5);
      for (const surface of groundsOf(palette.mode).concat(CARDS, RAISED)) {
        expect(palette.contrast("--mark-yellow", surface), palette.id + ": the focus ring on " + surface).toBeGreaterThanOrEqual(3);
      }
    }
  });

  test("keep the mark of every state at 3:1 or more on a fiche, at rest and on hover", () => {
    for (const palette of palettes) {
      for (const mark of ["--mark-yellow", "--mark-green", "--mark-red", "--mark-grey"]) {
        for (const surface of CARDS) {
          expect(palette.contrast(mark, surface), palette.id + ": " + mark + " on " + surface).toBeGreaterThanOrEqual(3);
        }
      }
    }
  });

  test("lay their surfaces in steps, no two tones alike", () => {
    for (const palette of palettes) {
      const ladder = LADDER[palette.mode];
      for (let step = 1; step < ladder.length; step += 1) {
        const above = luminance(palette.colourOf(ladder[step]!));
        const below = luminance(palette.colourOf(ladder[step - 1]!));
        expect(above, palette.id + ": " + ladder[step] + " lighter than " + ladder[step - 1]).toBeGreaterThan(below);
      }
    }
  });

  test("name the light themes, and them alone, where a rule tells the light grounds apart", () => {
    // On a light ground one step of shade is too little to see a hover: the rule gives the rows two.
    const telling = rulesOf(themesSheet).filter((rule) => rule.selector.startsWith(":is([data-theme="));
    expect(telling.length).toBeGreaterThan(0);
    for (const rule of telling) {
      const group = rule.selector.slice(0, rule.selector.indexOf(")") + 1);
      const named = Array.from(group.matchAll(THEME_OF), (match) => match[1]).sort();
      expect(named).toEqual(CONSOLE_THEMES.filter((id) => consoleThemeMode(id) === "light").sort());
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

/** The text of one nested block of a sheet, from its prelude to its closing brace; null if absent. */
function blockOf(stylesheet: string, prelude: string): string | null {
  const text = withoutComments(stylesheet);
  const at = text.indexOf(prelude);
  if (at === -1) return null;
  let depth = 0;
  for (let i = text.indexOf("{", at); i < text.length; i += 1) {
    if (text[i] === "{") depth += 1;
    else if (text[i] === "}" && (depth -= 1) === 0) return text.slice(at, i + 1);
  }
  return null;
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
// The files that paint a colour of their own, each with its reason. A QR code keeps pure black
// on pure white whatever the theme: a scanner needs that contrast, not the palette of the page.
const COLOURS_OF_THEIR_OWN = new Set(["src/components/settings/QrCode.tsx"]);

describe("The rules of the interface", () => {
  test("keep every raw colour inside the tokens", () => {
    const rawColour = /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i;
    for (const [name, sheet] of sheets) {
      // The page of a report borrows the tokens of the console and keeps a fallback for each.
      const body = withoutUrls(withoutComments(sheet))
        .replace(/([^{}]+)\{([^{}]*)\}/g, (block: string, selector: string) =>
          TOKEN_BLOCK.test(selector.trim()) ? "" : block
        )
        .replace(/var\(--[a-z0-9-]+,\s*#[0-9a-f]{6}\)/g, "var(fallback)");
      expect(body.match(rawColour), name + " paints a colour outside its tokens").toBeNull();
    }
    for (const file of codeFiles) {
      if (COLOURS_OF_THEIR_OWN.has(file)) continue;
      expect(withoutUrls(read(file)).match(rawColour), file + " paints a colour of its own").toBeNull();
    }
  });

  test("load the themes after the root they override, at the weight of the root", () => {
    // A theme block has the weight of an attribute and the root the weight of a class: neither
    // wins by its selector, so the order of the sheets decides, and themes.css comes last.
    const main = read("src/main.tsx");
    const rootAt = main.indexOf('import "./console.css"');
    const themesAt = main.indexOf('import "./themes.css"');
    expect(rootAt).toBeGreaterThan(-1);
    expect(themesAt).toBeGreaterThan(rootAt);
    expect(
      withoutComments(consoleSheet).match(/:root\s*,\s*\[data-theme="dark"\]\s*\{/),
      "the root is the theme dark"
    ).not.toBeNull();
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

  test("give the press its two per cent only when the Mac allows animation", () => {
    expect(tokens.get("--press")).toBe("0.98");
    const speed = milliseconds(tokens.get("--speed-press")!);
    expect(speed).toBeGreaterThan(0);
    expect(speed).toBeLessThanOrEqual(200);
    const press = blockOf(consoleSheet, "@media (prefers-reduced-motion: no-preference)");
    expect(press, "the press is declared under no preference for reduced motion").not.toBeNull();
    const moving = rulesOf(press!);
    expect(moving.length).toBeGreaterThan(0);
    for (const rule of moving) {
      expect(rule.selector.includes(":active"), rule.selector + " moves without a press").toBe(true);
      expect(rule.selector.includes(":hover"), rule.selector + " moves on hover").toBe(false);
      expect([...rule.declarations.keys()], rule.selector).toEqual(["transform"]);
      expect(rule.declarations.get("transform")).toBe("scale(var(--press))");
    }
    const rest = withoutComments(consoleSheet).replace(press!, "");
    expect(rest).not.toContain("var(--press)");
  });

  test("answer the press wherever the pointer is answered", () => {
    // The filled buttons take the press through the class they share (.btn, .composer-btn); the
    // thumb of a scrollbar is drawn by WebKit; a switch answers by its state, never by its press;
    // a row of a plain table is not a control.
    const elsewhere = new Set([
      "btn-go",
      "btn-danger",
      "composer-send",
      "composer-stop",
      "*::-webkit-scrollbar-thumb",
      "switch",
      ".table tbody tr",
    ]);
    // A comma inside parentheses separates states of one selector, not two selectors.
    const splitSelectors = (selector: string) => {
      const parts: string[] = [];
      let depth = 0;
      let current = "";
      for (const ch of selector) {
        if (ch === "(") depth += 1;
        else if (ch === ")") depth -= 1;
        if (ch === "," && depth === 0) {
          parts.push(current.trim());
          current = "";
          continue;
        }
        current += ch;
      }
      if (current.trim()) parts.push(current.trim());
      return parts;
    };
    // A rule written for several subjects at once (:is(.a, .b)) is read as one rule per subject.
    const expand = (selector: string): string[] => {
      const group = /:(?:is|where)\(/.exec(selector);
      if (!group) return [selector];
      const open = group.index! + group[0].length - 1;
      let depth = 0;
      let close = open;
      for (let i = open; i < selector.length; i += 1) {
        if (selector[i] === "(") depth += 1;
        else if (selector[i] === ")" && (depth -= 1) === 0) {
          close = i;
          break;
        }
      }
      const inner = selector.slice(open + 1, close);
      return splitSelectors(inner).flatMap((alternative) =>
        expand(selector.slice(0, group.index) + alternative + selector.slice(close + 1)),
      );
    };
    const bare = (selector: string) => selector.replace(/:hover/g, "").replace(/:active/g, "").replace(/:not\([^)]*\)/g, "").trim();
    // What a rule is about: the classes of its subject, its state classes left out; without a
    // class, the selector itself.
    const subjectClasses = (selector: string): string[] | null => {
      let depth = 0;
      let start = 0;
      for (let i = 0; i < selector.length; i += 1) {
        const ch = selector[i]!;
        if (ch === "(") depth += 1;
        else if (ch === ")") depth -= 1;
        else if (depth === 0 && /[\s>+~]/.test(ch)) start = i + 1;
      }
      const classes = (selector.slice(start).match(/\.[a-z0-9_-]+/g) ?? [])
        .filter((name) => !name.startsWith(".is-"))
        .map((name) => name.slice(1));
      return classes.length > 0 ? classes : null;
    };
    const key = (selector: string) => subjectClasses(selector)?.join(" ") ?? selector;
    const consoleSheets = sheets.filter(([name]) => name !== "report-document.css");
    const pressedClasses: ReadonlyArray<ReadonlyArray<string>> = [];
    const pressedPlain = new Set<string>();
    const hovers: ReadonlyArray<readonly [string, string]> = [];
    for (const [name, sheet] of consoleSheets) {
      for (const rule of rulesOf(sheet)) {
        for (const part of splitSelectors(rule.selector)) {
          if (part.includes(":active")) {
            const classes = subjectClasses(bare(part));
            if (classes) pressedClasses.push(classes);
            else pressedPlain.add(bare(part));
          }
          if (part.includes(":hover")) for (const one of expand(part)) hovers.push([name, one]);
        }
      }
    }
    for (const [name, hover] of hovers) {
      const stripped = bare(hover);
      if (elsewhere.has(key(stripped))) continue;
      const classes = subjectClasses(stripped);
      // A button written with two classes (mini-btn btn-danger) is pressed through either of them.
      const answered = classes
        ? pressedClasses.some((pressed) => pressed.every((name) => classes.includes(name)))
        : pressedPlain.has(stripped);
      expect(answered, hover + " answers the pointer but not the press (" + name + ")").toBe(true);
    }
  });

  test("draw the approval, the journal and the chart without what says nothing", () => {
    const rules = rulesOf(consoleSheet);
    const declaring = (selector: string, property: string) =>
      rules.filter((rule) => rule.selector === selector && rule.declarations.has(property)).map((rule) => rule.declarations.get(property));
    // The buttons of an approval sit beside its text, and go below it in a narrow centre.
    expect(declaring(".approval", "display")).toEqual(["grid"]);
    expect(declaring(".approval-actions", "grid-column")).toContain("2");
    const narrow = blockOf(consoleSheet, "@container centre (max-width: 719px)");
    expect(narrow).not.toBeNull();
    const below = rulesOf(narrow!).find((rule) => rule.selector === ".approval-actions");
    expect(below?.declarations.get("grid-column")).toBe("1");
    // A row of the journal is a line: no edge, no box.
    expect(declaring(".nod-ledger-row", "border")).toEqual([]);
    expect(declaring(".nod-ledger-row", "background")).toEqual([]);
    // A day without a marker keeps a target for the pointer, and the marker names its state.
    expect(declaring(".nod-chart-hit", "pointer-events")).toEqual(["all"]);
    expect(declaring(".nod-chart-point.is-sel", "fill")).toEqual(["var(--mark-yellow)"]);
    const panel = read("src/components/UsagePanel.tsx");
    // A marker on a day that spent; the chosen day is one element that travels (the cursor).
    expect(panel).toContain('className="nod-chart-point"');
    expect(panel).toContain('className="nod-chart-point is-sel nod-chart-cursor"');
    expect(panel).toContain('className="nod-chart-hit"');
  });

  test("balance a title, and keep a short text from a last line of one word", () => {
    const rules = rulesOf(consoleSheet);
    const grouped = (value: string) => {
      const selectors = new Set<string>();
      for (const rule of rules) {
        if (rule.declarations.get("text-wrap-style") === value) for (const part of rule.selector.split(",")) selectors.add(part.trim());
      }
      return selectors;
    };
    expect(grouped("balance").has(".fiche-title"), "the title of a fiche is not balanced").toBe(true);
    const pretty = grouped("pretty");
    for (const selector of [".set-row-desc", ".set-row-note", ".set-group-hint", ".approval-desc", ".journal-empty", ".field-hint"]) {
      expect(pretty.has(selector), selector + " may end on one word").toBe(true);
    }
    // The shorthand would put the wrapping mode back to wrap: the title of the centre would
    // leave its single line, and the description of an approval would lose its line breaks.
    for (const [name, sheet] of sheets) {
      for (const rule of rulesOf(sheet)) expect(rule.declarations.has("text-wrap"), rule.selector + " (" + name + ")").toBe(false);
    }
    const kept = (selector: string, property: string) =>
      rules.some((rule) => rule.selector === selector && rule.declarations.get(property) === "nowrap");
    expect(kept(".console-centre-head h1", "white-space")).toBe(true);
    expect(kept(".console-centre-head p", "white-space")).toBe(true);
    expect(rules.some((rule) => rule.selector === ".approval-desc" && rule.declarations.get("white-space") === "pre-wrap")).toBe(true);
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

describe("the sheet of the application of the Mac", () => {
  test("keeps the tone of the primary and of the destructive action after its rule for every button", () => {
    // Two rules of one class: the last written wins. The rule for every button had left an action
    // enabled painted like any button, under a label written for its own tone, so that it read as
    // disabled, while the disabled one kept its tone.
    const source = withoutComments(macSheet);
    const every = source.indexOf("\n.btn {");
    expect(every).toBeGreaterThan(-1);
    const tones: ReadonlyArray<readonly [string, string]> = [
      [".btn-go", "var(--signal-yellow)"],
      [".btn-danger", "var(--signal-red-dim)"],
    ];
    for (const [selector, tone] of tones) {
      const at = source.indexOf(`\n${selector} {`, every);
      expect(at, `${selector} is drawn again after .btn`).toBeGreaterThan(every);
      const block = source.slice(at, source.indexOf("}", at));
      expect(block.includes(`background: ${tone};`), `${selector} keeps its tone`).toBe(true);
    }
    const go = source.indexOf("\n.btn-go {");
    expect(source.slice(go, source.indexOf("}", go)).includes("font-weight: 600;")).toBe(true);
  });
});

const settingsSheet = read("src/settings-nav.css");

/** The declarations of the first rule of a sheet whose selector is this one, written whole; null if absent. */
function firstRule(stylesheet: string, selector: string): Map<string, string> | null {
  const rule = rulesOf(stylesheet).find((candidate) => candidate.selector === selector);
  return rule ? rule.declarations : null;
}

/** The declarations of the first rule of a sheet whose list of selectors holds this one; null if absent. */
function listedRule(stylesheet: string, selector: string): Map<string, string> | null {
  const rule = rulesOf(stylesheet).find((candidate) =>
    candidate.selector.split(",").some((part) => part.trim() === selector),
  );
  return rule ? rule.declarations : null;
}

describe("the review of the console of 2026-12-26", () => {
  test("bind the height of every button to its token, in the sheet of the base and in the sheet of the Mac", () => {
    // The base of the console carried 32px, 28px and 24px, covered by the sheet of the Mac only by
    // the order of the cascade. A rule more specific than its base then gave a button back its old
    // height: 32px on the line of a field, beside a field of 24px.
    const heights: ReadonlyArray<readonly [string, string]> = [
      [".btn", "var(--h-control)"],
      [".btn-sm", "var(--h-control-sm)"],
      [".mini-btn", "var(--h-control-sm)"],
    ];
    for (const [selector, height] of heights) {
      expect(firstRule(consoleSheet, selector)?.get("height"), selector + " in console.css").toBe(height);
      expect(firstRule(macSheet, selector)?.get("height"), selector + " in mac.css").toBe(height);
    }
  });

  test("give no chip a height written in pixels", () => {
    // A chip is a small control, 20px, or a row of a menu, 28px. The shell of the phone frees its own.
    const heights = new Set(["var(--h-control-sm)", "var(--h-row)", "auto"]);
    for (const [name, sheet] of [...sheets, ["settings-nav.css", settingsSheet]]) {
      for (const { selector, declarations } of rulesOf(sheet)) {
        if (!selector.includes(".mini-btn")) continue;
        const height = declarations.get("height");
        if (height === undefined) continue;
        expect(heights.has(height), name + ": " + selector + " stands at " + height).toBe(true);
      }
    }
  });

  test("keep a control on the line of a field at the height of the field", () => {
    // A field stands at 24px. So do the buttons of its line, the filters, the searches of the tabs
    // and of the Marketplace, and the arrows of the month, which are square.
    const lines: ReadonlyArray<readonly [string, string]> = [
      [".nod-add-row > .btn", consoleSheet],
      [".nod-edit-inline-row > .btn", consoleSheet],
      [".nod-limit-actions > .btn", consoleSheet],
      [".set-control > .btn", consoleSheet],
      [".kban-add > .btn", consoleSheet],
      [".mk-actions > .btn", consoleSheet],
      [".report-search", tabsSheet],
      [".brs-input", tabsSheet],
    ];
    for (const [selector, sheet] of lines) {
      expect(listedRule(sheet, selector)?.get("height"), selector).toBe("var(--h-control)");
    }
    for (const selector of [".filter", ".nod-page .filter"]) {
      expect(firstRule(consoleSheet, selector)?.get("height"), selector).toBe("var(--h-control)");
    }
    // The actions of a routine are chips like the others, not controls of a line of a field.
    expect(firstRule(consoleSheet, ".sched-actions .mini-btn")?.get("height")).toBe("var(--h-control-sm)");
    expect(firstRule(tabsSheet, ".kmenu-panel .mini-btn")?.get("height")).toBe("var(--h-row)");
    const month = firstRule(consoleSheet, ".nod-month-nav > .btn");
    expect(month?.get("width")).toBe("var(--h-control)");
    expect(month?.get("padding")).toBe("0");
  });

  test("keep the room of the scrollbar, so that a column stays where it was laid", () => {
    // Without it a thread that overflowed stood half a scrollbar left of its composer, and the title
    // of a view moved by the width of a scrollbar from one view to the next.
    expect(firstRule(macSheet, ".nod-chat-scroll")?.get("scrollbar-gutter")).toBe("stable both-edges");
    expect(firstRule(macSheet, ".nod-section-scroll")?.get("scrollbar-gutter")).toBe("stable");
  });

  test("lead every heading at 1.2, and the pages of the settings at 1.5", () => {
    const headings: ReadonlyArray<readonly [string, string]> = [
      [".chat-h", consoleSheet],
      [".sched-title", consoleSheet],
      [".nod-section-header h1", consoleSheet],
      [":where(.nod-page, .nod-section-scroll, .nod-project) :where(h2)", consoleSheet],
      [":where(.nod-page, .nod-section-scroll, .nod-project) :where(h3, h4)", consoleSheet],
    ];
    for (const [selector, sheet] of headings) {
      expect(firstRule(sheet, selector)?.get("line-height"), selector).toBe("1.2");
    }
    expect(firstRule(macSheet, ".settings-pane")?.get("line-height")).toBe("1.5");
    expect(firstRule(settingsSheet, ".settings-nav-words")?.get("line-height")).toBe("1.45");
    for (const selector of [".skill-desc", ".skill-source-desc", ".set-row-label"]) {
      expect(firstRule(consoleSheet, selector)?.get("line-height"), selector).toBe("1.5");
    }
  });

  test("leave 16px under the bar of the sub-tabs, whatever the tab adds between its parts", () => {
    // A tab spaces its parts by 24px, and the bar kept 16px of its own: 40px of air under the bar
    // of the Contexte, 64 under the Rapport with the inset of its nested page. The four pages of a
    // tab of a project are named, so that a bar never keeps more than 16px.
    const bar = ":is(.report-tab, .kban, .skse, .report-sections, .ctx) > .ptabs";
    expect(firstRule(macSheet, bar)?.get("margin-bottom")).toBe("calc(var(--sp-4) - var(--sp-6))");
    const nested = ":is(.report-tab, .kban, .skse) > :is(.report-sections, .skse)";
    expect(firstRule(macSheet, nested)?.get("padding-top")).toBe("0");
  });

  test("lay the grid of the inspection on six tracks, then five, then as many as fit", () => {
    // Six named tracks at the width of the container. An empty seventh, left by auto-fit, drew a
    // stray hairline at the end of the grid.
    expect(firstRule(tabsSheet, ".inspect-grid")?.get("grid-template-columns")).toBe("repeat(6, minmax(0, 1fr))");
    const narrow = blockOf(tabsSheet, "@container tabs (max-width: 760px)");
    expect(narrow?.includes("repeat(5, minmax(0, 1fr))")).toBe(true);
    expect(narrow?.includes(".inspect-field.is-wide { grid-column: auto; }")).toBe(true);
    expect(blockOf(tabsSheet, "@container tabs (max-width: 600px)")?.includes("repeat(auto-fit, minmax(120px, 1fr))")).toBe(true);
  });

  test("open a row of a tool from the left edge of its summary, and give the Marketplace the rhythm of the settings", () => {
    expect(firstRule(consoleSheet, ".tool-row-summary > .disclosure-chevron")?.get("margin-left")).toBe("0");
    expect(firstRule(consoleSheet, ".automation-footer")?.get("padding")).toBe("var(--sp-4) 0");
    expect(firstRule(consoleSheet, ".mk-pane section")?.get("gap")).toBe("var(--sp-2)");
    expect(firstRule(consoleSheet, ".mk-pane h2")?.get("font-weight")).toBe("600");
    expect(firstRule(consoleSheet, ".mk-pane h2")?.get("font-size")).toBe("var(--fs-body)");
  });
});

describe("the chat of a session page, drawn as the chat of Discuter (2026-12-27)", () => {
  test("leave the classes of the transcript of before without a rule", () => {
    // The order of the owner and the foot of a reply wear the classes of the thread of Discuter
    // (`.nod-msg`): a rule of their own would let the two threads drift apart again.
    const sheet = withoutComments(consoleSheet);
    for (const gone of [".msg-user", ".msg-user-bubble", ".msg-time", ".msg-actions"]) {
      expect(sheet.includes(`${gone} {`), gone).toBe(false);
      expect(sheet.includes(`${gone},`), gone).toBe(false);
    }
  });

  test("keep the form of the composer a bare column around the field of Discuter", () => {
    // The shell of before (the strip tone, a hairline, a shadow) stood around the skills and the
    // text together; the field alone is drawn now, by the rules of `.nod-composer`.
    const form = firstRule(consoleSheet, ".composer");
    expect(form?.get("display")).toBe("flex");
    expect(form?.get("flex-direction")).toBe("column");
    for (const shell of ["background", "border", "border-radius", "box-shadow", "padding"]) {
      expect(form?.has(shell), shell).toBe(false);
    }
    expect(firstRule(consoleSheet, ".composer-input")?.get("min-height")).toBe("var(--h-control)");
  });

  test("give the way to send of a session the measure and the shape of the one of Discuter", () => {
    const way = firstRule(consoleSheet, ".composer-btn");
    const send = firstRule(macSheet, ".nod-composer-send");
    for (const property of ["width", "height", "border-radius"]) {
      expect(way?.get(property), property).toBe(send?.get(property));
    }
  });

  test("lay the column and the dock of a session on the axis of Discuter", () => {
    expect(firstRule(pageSheet, ".session-foot")?.get("padding")).toBe(firstRule(macSheet, ".nod-composer-dock")?.get("padding"));
    expect(firstRule(pageSheet, ".session-body")?.get("scrollbar-gutter")).toBe("stable both-edges");
  });
});
