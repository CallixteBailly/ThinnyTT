// Generator of the theme blocks of ThinnyTT (theme round of 2026-12-18). Read-only: prints CSS
// text on stdout, or the calibration of the incumbent palette when ASK=analyze. Nothing is written.
//   ASK=css bun scripts/gen-themes.ts      the eight blocks of packages/ui/src/themes.css, after a check
//   ASK=verify bun scripts/gen-themes.ts   the contrasts and the ladders of the eight palettes
//   ASK=analyze bun scripts/gen-themes.ts  the incumbent palette read in OKLCH
// Sombre stays the root block of console.css. A theme added here needs its id in CONSOLE_THEMES
// (packages/shared), its name in packages/ui/src/themeNames.ts and its block in themes.css.
// --signal-yellow-pale is set by hand on each block: the generator does not produce it.
type RGB = [number, number, number];

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function hexToLinear(hex: string): RGB {
  const n = parseInt(hex.slice(1), 16);
  const channel = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return [channel((n >> 16) & 255), channel((n >> 8) & 255), channel(n & 255)];
}

function linearToHex(rgb: RGB): string {
  const channel = (c: number) => {
    const v = clamp01(c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
    return Math.round(v * 255).toString(16).padStart(2, "0");
  };
  return "#" + rgb.map(channel).join("");
}

function linearToOklab([r, g, b]: RGB): [number, number, number] {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325369 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToLinear([L, a, b]: [number, number, number]): RGB {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const inGamut = (rgb: RGB) => rgb.every((v) => v >= -0.0005 && v <= 1.0005);

/** A colour of the OKLCH space as a hex value; a chroma out of the sRGB gamut is brought back. */
function oklch(L: number, C: number, H: number): string {
  const rad = (H * Math.PI) / 180;
  let lo = 0;
  let hi = C;
  if (!inGamut(oklabToLinear([L, C * Math.cos(rad), C * Math.sin(rad)]))) {
    for (let i = 0; i < 24; i += 1) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklabToLinear([L, mid * Math.cos(rad), mid * Math.sin(rad)]))) lo = mid;
      else hi = mid;
    }
    return linearToHex(oklabToLinear([L, lo * Math.cos(rad), lo * Math.sin(rad)]));
  }
  return linearToHex(oklabToLinear([L, C * Math.cos(rad), C * Math.sin(rad)]));
}

function toOklch(hex: string): [number, number, number] {
  const [L, a, b] = linearToOklab(hexToLinear(hex));
  return [L, Math.hypot(a, b), ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360];
}

function luminance(hex: string): number {
  const [r, g, b] = hexToLinear(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const INCUMBENT: ReadonlyArray<readonly [string, string]> = [
  ["--console-modal-ground", "#161514"],
  ["--console-well", "#1a1917"],
  ["--console-ground", "#1f1e1c"],
  ["--console-surface", "#262522"],
  ["--console-strip", "#2e2d29"],
  ["--console-strip-hover", "#35342f"],
  ["--console-strip-active", "#3b3a35"],
  ["--console-raise", "#45443e"],
  ["--console-raise-hover", "#504f48"],
  ["--console-line", "#3a3934"],
  ["--console-line-strong", "#4a4943"],
  ["--console-text", "#f3f1ea"],
  ["--console-text-muted", "#b9b6ac"],
  ["--console-text-faint", "#a3a096"],
  ["--signal-yellow", "#f2b705"],
  ["--signal-green", "#4cc38a"],
  ["--signal-red", "#f06a6f"],
  ["--signal-red-text", "#f4a3a6"],
  ["--signal-yellow-text", "#f2d27a"],
  ["--signal-green-text", "#8fd9b6"],
  ["--signal-grey", "#827f76"],
  ["--signal-yellow-dim", "#3f3208"],
  ["--signal-green-dim", "#16352a"],
  ["--signal-red-dim", "#3c1a1d"],
  ["--on-yellow", "#1b1d21"],
];

if (process.env.ASK === "analyze") {
  for (const [name, hex] of INCUMBENT) {
    const [L, C, H] = toOklch(hex);
    console.log(name.padEnd(26), hex, "L " + L.toFixed(3), "C " + C.toFixed(4), "H " + H.toFixed(1), "Y " + luminance(hex).toFixed(4));
  }
}

// ---- The steps of a ladder: a lightness and a chroma relative to the chroma of the theme ----
interface Step {
  L: number;
  c: number;
}

// The profile of the incumbent, read in OKLCH: nine surfaces climbing from the modal ground.
const DARK_STEPS: ReadonlyArray<readonly [string, Step]> = [
  ["--console-modal-ground", { L: 0.196, c: 0.36 }],
  ["--console-well", { L: 0.214, c: 0.58 }],
  ["--console-ground", { L: 0.235, c: 0.57 }],
  ["--console-surface", { L: 0.264, c: 0.79 }],
  ["--console-strip", { L: 0.297, c: 1.0 }],
  ["--console-strip-hover", { L: 0.324, c: 1.21 }],
  ["--console-strip-active", { L: 0.348, c: 1.19 }],
  ["--console-raise", { L: 0.386, c: 1.39 }],
  ["--console-raise-hover", { L: 0.426, c: 1.58 }],
  ["--console-line", { L: 0.344, c: 1.19 }],
  ["--console-line-strong", { L: 0.404, c: 1.39 }],
];
const DARK_INKS: ReadonlyArray<readonly [string, number]> = [
  ["--console-text", 0.66],
  ["--console-text-muted", 1.0],
  ["--console-text-faint", 1.02],
];

// The light ladder: the centre is the lightest surface, and what comes forward takes more shade.
const LIGHT_STEPS: ReadonlyArray<readonly [string, Step]> = [
  ["--console-modal-ground", { L: 0.72, c: 0.6 }],
  ["--console-raise-hover", { L: 0.778, c: 0.75 }],
  ["--console-raise", { L: 0.82, c: 0.85 }],
  ["--console-strip-active", { L: 0.862, c: 0.95 }],
  ["--console-strip-hover", { L: 0.893, c: 1.0 }],
  ["--console-well", { L: 0.912, c: 0.8 }],
  ["--console-strip", { L: 0.938, c: 1.0 }],
  ["--console-ground", { L: 0.952, c: 0.9 }],
  ["--console-surface", { L: 0.977, c: 0.75 }],
  ["--console-line", { L: 0.8, c: 0.8 }],
  ["--console-line-strong", { L: 0.7, c: 0.6 }],
];
const LIGHT_INKS: ReadonlyArray<readonly [string, number]> = [
  ["--console-text", 0.6],
  ["--console-text-muted", 1.0],
  ["--console-text-faint", 0.9],
];

const DARK_SIGNALS: ReadonlyArray<readonly [string, string]> = INCUMBENT.filter(([name]) => name.startsWith("--signal") || name === "--on-yellow");
const DARK_MARKS: ReadonlyArray<readonly [string, string]> = [
  ["--mark-yellow", "#f2b705"],
  ["--mark-green", "#4cc38a"],
  ["--mark-red", "#f06a6f"],
  ["--mark-grey", "#827f76"],
];
const DARK_SHADOWS: ReadonlyArray<readonly [string, string]> = [
  ["--shadow-1", "0 1px 2px rgba(0, 0, 0, 0.24)"],
  ["--shadow-2", "0 4px 12px rgba(0, 0, 0, 0.3)"],
  ["--shadow-3", "0 12px 32px rgba(0, 0, 0, 0.44), 0 2px 8px rgba(0, 0, 0, 0.28)"],
];

// On a light ground the fills stay the yellow, the green and the red of the console; the marks
// (dots, glyphs, state words, the focus ring) and the words on the dim tones go dark to be read.
const LIGHT_SIGNALS: ReadonlyArray<readonly [string, string]> = [
  ["--signal-yellow", "#f2b705"],
  ["--signal-yellow-hover", "#dda100"],
  ["--signal-green", "#4cc38a"],
  ["--signal-red", "#f06a6f"],
  ["--signal-red-text", oklch(0.4, 0.15, 20)],
  ["--signal-yellow-text", oklch(0.4, 0.11, 80)],
  ["--signal-green-text", oklch(0.38, 0.1, 155)],
  ["--signal-grey", "#827f76"],
  ["--signal-yellow-dim", oklch(0.93, 0.06, 85)],
  ["--signal-green-dim", oklch(0.93, 0.05, 155)],
  ["--signal-red-dim", oklch(0.91, 0.04, 20)],
  ["--signal-red-hover", oklch(0.87, 0.05, 15)],
  ["--on-yellow", "#1b1d21"],
];
const LIGHT_MARKS: ReadonlyArray<readonly [string, string]> = [
  ["--mark-yellow", oklch(0.4, 0.11, 80)],
  ["--mark-green", oklch(0.4, 0.11, 155)],
  ["--mark-red", oklch(0.4, 0.15, 20)],
  ["--mark-grey", oklch(0.5, 0.012, 90)],
];
const LIGHT_SHADOWS: ReadonlyArray<readonly [string, string]> = [
  ["--shadow-1", "0 1px 2px rgba(40, 36, 24, 0.08)"],
  ["--shadow-2", "0 4px 12px rgba(40, 36, 24, 0.1)"],
  ["--shadow-3", "0 12px 32px rgba(40, 36, 24, 0.16), 0 2px 8px rgba(40, 36, 24, 0.08)"],
];

interface ThemeSpec {
  id: string;
  mode: "dark" | "light";
  hue: number;
  chroma: number;
  inkChroma: number;
  /** A green ground is lighter than a warm one at the same lightness: its two top steps sit lower. */
  dimTop?: number;
}

const THEMES: ReadonlyArray<ThemeSpec> = [
  { id: "night", mode: "dark", hue: 262, chroma: 0.042, inkChroma: 0.012 },
  { id: "slate", mode: "dark", hue: 245, chroma: 0.022, inkChroma: 0.008 },
  { id: "forest", mode: "dark", hue: 162, chroma: 0.022, inkChroma: 0.008, dimTop: 0.016 },
  { id: "plum", mode: "dark", hue: 320, chroma: 0.03, inkChroma: 0.012 },
  { id: "light", mode: "light", hue: 90, chroma: 0.012, inkChroma: 0.008 },
  { id: "sepia", mode: "light", hue: 72, chroma: 0.034, inkChroma: 0.02 },
  { id: "glacier", mode: "light", hue: 250, chroma: 0.014, inkChroma: 0.008 },
  { id: "mint", mode: "light", hue: 165, chroma: 0.02, inkChroma: 0.01 },
];

const ORDER: Record<"dark" | "light", readonly string[]> = {
  dark: [
    "--console-modal-ground",
    "--console-well",
    "--console-ground",
    "--console-surface",
    "--console-strip",
    "--console-strip-hover",
    "--console-strip-active",
    "--console-raise",
    "--console-raise-hover",
  ],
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

function paletteOf(spec: ThemeSpec): Map<string, string> {
  const values = new Map<string, string>();
  const steps = spec.mode === "dark" ? DARK_STEPS : LIGHT_STEPS;
  const inks = spec.mode === "dark" ? DARK_INKS : LIGHT_INKS;
  const inkLight: readonly [number, number, number] = spec.mode === "dark" ? [0.958, 0.776, 0.705] : [0.25, 0.42, 0.49];
  for (const [name, step] of steps) {
    const lower = name === "--console-raise" || name === "--console-raise-hover" ? spec.dimTop ?? 0 : 0;
    values.set(name, oklch(step.L - lower, spec.chroma * step.c, spec.hue));
  }
  inks.forEach(([name, c], index) => values.set(name, oklch(inkLight[index]!, spec.inkChroma * c, spec.hue)));
  const signals = spec.mode === "dark" ? DARK_SIGNALS : LIGHT_SIGNALS;
  for (const [name, hex] of signals) values.set(name, hex);
  for (const [name, hex] of spec.mode === "dark" ? DARK_MARKS : LIGHT_MARKS) values.set(name, hex);
  for (const [name, value] of spec.mode === "dark" ? DARK_SHADOWS : LIGHT_SHADOWS) values.set(name, value);
  return values;
}

const GROUND = ["--console-well", "--console-ground"];
const CARDS = ["--console-surface", "--console-strip", "--console-strip-hover"];
const RAISED = ["--console-strip-active", "--console-raise", "--console-raise-hover"];

/** The smallest contrasts of a palette; the test of the design system holds them on the sheet. */
function verify(spec: ThemeSpec, p: Map<string, string>): string[] {
  const problems: string[] = [];
  const need = (ink: string, surface: string, min: number) => {
    const c = contrast(p.get(ink)!, p.get(surface)!);
    if (c < min) problems.push(`${spec.id}: ${ink} on ${surface} = ${c.toFixed(2)} (< ${min})`);
  };
  const reach: ReadonlyArray<readonly [string, readonly string[]]> = [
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
  for (const [ink, surfaces] of reach) {
    for (const surface of surfaces) need(ink, surface, 4.5);
  }
  for (const mark of ["--mark-yellow", "--mark-green", "--mark-red", "--mark-grey"]) {
    for (const surface of CARDS) need(mark, surface, 3);
  }
  need("--on-yellow", "--signal-yellow", 4.5);
  if (p.has("--signal-yellow-hover")) need("--on-yellow", "--signal-yellow-hover", 4.5);
  const ladder = ORDER[spec.mode].map((n) => luminance(p.get(n)!));
  for (let i = 1; i < ladder.length; i += 1) {
    if (ladder[i]! <= ladder[i - 1]!) problems.push(`${spec.id}: ${ORDER[spec.mode][i]} is not above ${ORDER[spec.mode][i - 1]}`);
  }
  return problems;
}

if (process.env.ASK === "css" || process.env.ASK === "verify") {
  const all: string[] = [];
  for (const spec of THEMES) {
    const p = paletteOf(spec);
    all.push(...verify(spec, p));
  }
  if (all.length > 0) {
    console.log("PROBLEMS");
    for (const line of all) console.log("  " + line);
  } else {
    console.log("all contrasts and ladders verified");
  }
  if (process.env.ASK === "css") {
    for (const spec of THEMES) {
      const p = paletteOf(spec);
      console.log(`/* ${spec.id} ${spec.mode} */`);
      console.log(`[data-theme="${spec.id}"] {`);
      console.log(`  color-scheme: ${spec.mode};`);
      for (const [name, value] of p) console.log(`  ${name}: ${value};`);
      console.log("}");
    }
  }
}
