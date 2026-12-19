import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { isPrivateOrReservedAddress } from "../packages/daemon/src/net-guard";

/**
 * Writes the logos of the services of OpenConnector that travel in the interface: one file by a
 * service under `openconnector-logos/`, and the index the interface reads them through.
 *
 * The repository of OpenConnector keeps none: its console, and the directory of OOMOL, show the
 * marks OOMOL keeps for each of its apps. For each service of the bundled list, the page of that
 * service in the directory is read (`https://oomol.com/integrations/<service>/`), which names its
 * logo on the CDN of OOMOL (`https://static.oomol.com/logo/third-party/...`). Each logo is read
 * once: a vector is kept as it is once made harmless, an image becomes a PNG of 64 points at most.
 * The pages and the logos are written by others, so a page is asked for on one fixed host, a logo
 * is read from one fixed host over https, each under a ceiling of bytes, and the name of a file
 * written here comes from the id of a service and never from an address.
 *
 * Usage, from the root of the repository:
 *   bun scripts/gen-openconnector-logos.ts [catalog.json] [output dir] [index out] [cache dir]
 *
 * The cache keeps what was read (the address of each logo, and its bytes), so that the script can be
 * run again without asking the directory for everything a second time. It is the user's own (its
 * folder is created for the user alone), and what it holds is checked again at each run as what is
 * read for the first time. The images are converted by the image tools of the machine, which read
 * bytes written by others: the script is run where a fault of theirs harms nothing.
 */
const PAGE_ORIGIN = "https://oomol.com";
const PAGE_HOSTS: ReadonlySet<string> = new Set(["oomol.com", "static.oomol.com"]);
const LOGO_HOST = "static.oomol.com";
/** A service as the runtime names it: lower case letters, digits, "_" and "-". */
const SERVICE = /^[a-z0-9_-]{1,100}$/;
/** A file this script writes: the id of a service, and one of its two forms. */
const LOGO_FILE = /^[a-z0-9_-]{1,100}\.(?:svg|png)$/;
/** The forms a logo is read in. */
const KINDS = /^(?:svg|png|jpg|gif|webp)$/;
const AGENT = "ThinnyTT-catalog-builder/0.1 (a personal app; the logos of the services, read once)";
const PAGE_MAX_BYTES = 3_000_000;
const LOGO_MAX_BYTES = 600_000;
const SVG_MAX_BYTES = 200_000;
/** How long the answer about a host stays good: the request is made right after it. */
const HOST_CHECK_MS = 60_000;
/** The longest side of an image once written: a logo stands at 20 points, twice or three times that on a dense screen. */
const RASTER_MAX_SIDE = 64;
/** The longest side of an image this script reads itself: a larger one is written by the image tools of the machine. */
const READ_MAX_SIDE = 1024;
/** What a vector may hold to be shown: a logo of a few hundred elements at most, nested a few levels deep. */
const TAGS_AT_MOST = 2_000;
const DEPTH_AT_MOST = 50;
const USES_AT_MOST = 32;
const NOTICE =
  "Logos of the services read from the directory of OOMOL (https://oomol.com/integrations), which shows " +
  "the marks OOMOL keeps for the apps that OpenConnector names. The names and marks of the providers remain " +
  "the property of their owners: they are shown to identify the services only.";

/** A logo drawn in one tone alone: inverted where that tone would vanish. */
export type LogoTone = "ink" | "paper";

const args = process.argv.slice(2);
const [catalogFile, outputDir, indexFile, cacheDir] = [
  args[0] ?? "packages/daemon/src/data/openconnector-catalog.json",
  args[1] ?? "packages/ui/public/openconnector-logos",
  args[2] ?? "packages/ui/src/openConnectorLogos.ts",
  args[3] ?? join(homedir(), ".cache", "thinnytt-openconnector-logos"),
];

// The making harmless of a vector.

/** An element as a drawing software may have written it: under a prefix or under none. */
const ELEMENT = "(?:[A-Za-z_][\\w.-]*:)?";
/** What goes with what it holds: what runs, plays or loads from elsewhere, and what paints nothing (the metadata of a drawing software, a title, a description). */
const DROPPED_ELEMENTS =
  "script|foreignObject|iframe|object|embed|audio|video|canvas|feImage|handler|annotation-xml|animate|animateMotion|animateTransform|mpath|set|metadata|title|desc";
const DROPPED_WITH_CONTENT = new RegExp(`<(${ELEMENT}(?:${DROPPED_ELEMENTS}))\\b[^>]*>[\\s\\S]*?<\\/\\1\\s*>`, "gi");
const DROPPED_SELF_CLOSING = new RegExp(`<(${ELEMENT}(?:${DROPPED_ELEMENTS}))\\b[^>]*\\/>`, "gi");
const DROPPED_LEFT = new RegExp(`<\\s*(?:${ELEMENT}(?:${DROPPED_ELEMENTS}))\\b`, "i");
/** What any element may point at: a part of the logo. */
const LOCAL_FRAGMENT = /^\s*#[^\s"']*\s*$/i;
/** What an image of the logo carries, in its address: the one place an image inside a vector is read from. */
const CARRIED_DATA = /^\s*data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+\s*$/i;
const NAMESPACE = /^xmlns(?::xlink)?\s*=\s*["']http:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink)["']$/i;
const REMOTE_OR_SCRIPT = /javascript\s*:|vbscript\s*:|data\s*:\s*text\/html|https?:|file:|\\\\|\/\//i;
const REMOTE_ADDRESS = /https?:\/\/(?!(?:www\.w3\.org\/(?:2000\/svg|1999\/xlink))["'])/i;
/** An image a vector carries, written in its address: drawing software folds the text over several lines. */
const CARRIED_IMAGE = /\b(?:xlink:)?href\s*=\s*["']data:image\/(?:png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)["']/i;
/** The same, to find every image a vector carries. */
const CARRIED_IMAGES = /\b(?:xlink:)?href\s*=\s*["']data:image\/(?:png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)["']/gi;
/** The bytes of a carried image, from what its address holds. */
function carriedBytes(encoded: string): Uint8Array {
  return new Uint8Array(Buffer.from(encoded.replace(/\s+/g, ""), "base64"));
}
/** The references to a line break or a tabulation of an address, as a reader of XML unfolds them. */
function unfolded(source: string): string {
  return source.replace(/&#(?:x0*9|x0*a|x0*d|0*9|0*10|0*13);/gi, "\n");
}
/** What paints in a vector drawing: a logo that holds none of it shows nothing. */
const DRAWS = /<(?:path|rect|circle|ellipse|line|polyline|polygon|text|use|image)\b/i;

/** What a rule of a logo may say: how it paints, and nothing that loads, runs, or depends on the screen. */
const CSS_PROPERTIES: ReadonlySet<string> = new Set([
  "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "stroke-dashoffset", "stroke-opacity", "stroke-miterlimit",
  "fill-opacity", "fill-rule", "clip-rule", "opacity", "color", "stop-color", "stop-opacity", "display", "visibility", "isolation", "clip-path", "mask",
  "mask-type", "transform", "transform-origin", "paint-order", "font-family", "font-size", "font-weight", "font-style", "text-anchor", "letter-spacing",
  "dominant-baseline", "alignment-baseline", "baseline-shift", "pointer-events", "mix-blend-mode", "filter",
]);
/** A color a rule defines for the rest of the logo. */
const CSS_CUSTOM = /^--[a-z][a-z0-9-]*$/;
/** A value made of colors, numbers and names, of a part of the logo, and of a color defined in the logo: no quotes, no escape, no other function. */
const CSS_VALUE = /^(?:#[0-9a-f]{3,8}|[a-z][a-z0-9-]*|rgba?\([\d\s,.%\/]*\)|hsla?\([\d\s,.%\/]*\)|url\(#[\w-]+\)|var\(--[a-z][a-z0-9-]*\)|[-+*/,.\d%\s])+$/i;
/** A rule of a logo names what it paints by its tag, its class or its id, alone or in a short chain. */
const CSS_SELECTOR = /^[.#]?[-\w]+(?:\s*[>,]\s*[.#]?[-\w]+)*$/;

/** The declarations of a rule, or of a style attribute: those that paint, as they were written. */
function cleanDeclarations(body: string): string {
  const kept: string[] = [];
  for (const declaration of body.split(";")) {
    const colon = declaration.indexOf(":");
    if (colon < 0) continue;
    const property = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration.slice(colon + 1).trim().replace(/\s*!important\s*$/i, "").trim();
    if ((CSS_PROPERTIES.has(property) || CSS_CUSTOM.test(property)) && value && CSS_VALUE.test(value)) kept.push(`${property}:${value}`);
  }
  return kept.join(";");
}

/**
 * The style sheet of a logo, written again from what it says that paints: no rule of anything else is
 * kept, and no rule at all (a sheet that follows the screen, an animation, a font of elsewhere).
 */
function cleanCss(css: string): string {
  const kept: string[] = [];
  let rest = css.replace(/\/\*[\s\S]*?\*\//g, " ");
  for (;;) {
    const open = rest.indexOf("{");
    if (open < 0) return kept.join("");
    const selector = rest.slice(0, open).trim();
    let depth = 1;
    let end = open + 1;
    for (; end < rest.length && depth > 0; end += 1) {
      if (rest[end] === "{") depth += 1;
      else if (rest[end] === "}") depth -= 1;
    }
    const declarations = cleanDeclarations(rest.slice(open + 1, end - 1));
    rest = rest.slice(end);
    if (!selector.startsWith("@") && CSS_SELECTOR.test(selector) && declarations) kept.push(`${selector}{${declarations}}`);
  }
}

/**
 * True when every image a vector carries can be read as a reader of images reads one: a PNG whole
 * enough to be drawn. What this script does not read itself (a depth, a palette of 16 bits, a
 * side) is left to the browser, and only the tone of that image stays unknown.
 */
export function carriedImagesRead(svg: string): boolean {
  for (const found of svg.matchAll(CARRIED_IMAGES)) {
    const bytes = carriedBytes(found[1]!);
    const kind = kindOfLogo(bytes);
    if (!kind || kind === "svg" || (kind === "png" && !pngIsWhole(bytes))) return false;
  }
  return true;
}

/** True when the bytes hold a PNG whole: one head to start, data, an end to finish, and no chunk cut. */
export function pngIsWhole(bytes: Uint8Array): boolean {
  if (bytes.length < 45) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let type = "";
  let data = 0;
  for (let offset = 8; offset + 12 <= bytes.length; ) {
    const length = view.getUint32(offset);
    if (offset + 12 + length > bytes.length) return false;
    type = String.fromCharCode(bytes[offset + 4]!, bytes[offset + 5]!, bytes[offset + 6]!, bytes[offset + 7]!);
    if (offset === 8 && (type !== "IHDR" || length !== 13)) return false;
    if (type === "IDAT") data += 1;
    offset += 12 + length;
  }
  return type === "IEND" && data > 0;
}

/** The tag an attribute sits in, read from the text before it. */
function tagBefore(svg: string, offset: number): string {
  return svg.slice(svg.lastIndexOf("<", offset)).match(/^<[A-Za-z][\w:.-]*/)?.[0].toLowerCase() ?? "";
}

/** True when a tag gives a value without quotes: no reader of XML would read it, and nothing here is written to. */
function unquotedValue(tag: string): boolean {
  let quote = "";
  for (let index = 0; index < tag.length; index += 1) {
    const sign = tag[index];
    if (quote) {
      if (sign === quote) quote = "";
    } else if (sign === '"' || sign === "'") quote = sign;
    else if (sign === "=" && !/^\s*["']/.test(tag.slice(index + 1))) return true;
  }
  return false;
}

/** True when a tag still names a handler of events, outside what is written between quotes. */
function handlerLeft(tag: string): boolean {
  let quote = "";
  for (let index = 0; index < tag.length; index += 1) {
    const sign = tag[index];
    if (quote) {
      if (sign === quote) quote = "";
    } else if (sign === '"' || sign === "'") quote = sign;
    else if ((sign === " " || sign === "/" || sign === "\t" || sign === "\n") && /^[\s/]+on[a-z]+(?=\s*=|[\s/>]|$)/i.test(tag.slice(index))) return true;
  }
  return false;
}

/**
 * The logo as a file the interface can show anywhere: no script, no handler, nothing that loads
 * from elsewhere, no foreign content. Null when anything of that could not be taken out, or when
 * the file is not a vector drawing.
 */
export function sanitizeSvg(source: string): string | null {
  if (Buffer.byteLength(source) > SVG_MAX_BYTES) return null;
  // A logo holds a few hundred tags: what holds more is not read further, nor shown.
  if ((source.match(/<[A-Za-z]/g)?.length ?? 0) > TAGS_AT_MOST) return null;
  let svg = unfolded(source).replace(/^\uFEFF/, "");
  svg = svg
    .replace(/<\?[\s\S]*?\?>/g, " ")
    .replace(/<!doctype[^>]*>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<!\[CDATA\[/g, " ")
    .replace(/\]\]>/g, " ");
  if (!/^\s*<svg[\s>]/i.test(svg)) return null;
  const end = svg.toLowerCase().lastIndexOf("</svg>");
  if (end < 0) return null;
  svg = svg.slice(0, end + "</svg>".length);

  // What runs, plays or loads from elsewhere goes with what it holds; an image stays when the logo carries it.
  svg = svg.replace(DROPPED_WITH_CONTENT, "").replace(DROPPED_SELF_CLOSING, "");
  svg = svg.replace(/<image\b[^>]*>/gi, (tag) => (CARRIED_IMAGE.test(tag) ? tag : ""));
  // Namespaces: the two of a vector drawing stay, the others of drawing software go.
  svg = svg.replace(/\sxmlns:[A-Za-z0-9]+\s*=\s*("[^"]*"|'[^']*')/g, (attribute) => (NAMESPACE.test(attribute.trim()) ? attribute : ""));
  svg = svg.replace(/\sxmlns\s*=\s*("[^"]*"|'[^']*')/gi, (attribute) => (NAMESPACE.test(attribute.trim()) ? attribute : ""));
  // What a drawing software wrote under a namespace of its own goes with it: its elements, its attributes.
  svg = svg.replace(/<([A-Za-z_][\w.-]*:[\w:.-]+)\b[^>]*>[\s\S]*?<\/\1\s*>/g, "").replace(/<[A-Za-z_][\w.-]*:[\w:.-]+\b[^>]*\/>/g, "");
  svg = svg.replace(/\s(?!xlink:|xml:)[A-Za-z_][\w.-]*:[\w:.-]*\s*=\s*("[^"]*"|'[^']*')/g, "");
  // A handler written right after the name of a tag, behind a solidus, is a handler all the same.
  svg = svg.replace(/(<[A-Za-z][\w:.-]*)\s*\/(?!\s*>)/g, "$1 ");
  // The handlers of events go, with or without a value; what is written between quotes is a value, and stays.
  svg = svg
    .replace(/("[^"]*"|'[^']*')|(\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))/gi, (_whole: string, quoted?: string) => quoted ?? "")
    .replace(/("[^"]*"|'[^']*')|(\s+on[a-z]+(?=[\s>/]))/gi, (_whole: string, quoted?: string) => quoted ?? "");
  // An address points at the logo itself, or it goes; the image of a logo is the one other thing it may hold.
  const keptAddress = (svg: string, quoted: string, offset: number) =>
    LOCAL_FRAGMENT.test(quoted.slice(1, -1)) || (tagBefore(svg, offset) === "<image" && CARRIED_DATA.test(quoted.slice(1, -1)));
  svg = svg.replace(/\s(?:xlink:href|href|src|poster|data)\s*=\s*("[^"]*"|'[^']*')/gi, (attribute, quoted: string, offset: number) =>
    keptAddress(svg, quoted, offset) ? attribute : "",
  );
  // A style attribute is written again from what it says that paints, and goes when it says nothing left.
  svg = svg.replace(/\sstyle\s*=\s*("[^"]*"|'[^']*')/gi, (_attribute, quoted: string) => {
    const declarations = cleanDeclarations(quoted.slice(1, -1));
    return declarations ? ` style=${quoted[0]}${declarations}${quoted[0]}` : "";
  });
  svg = svg.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)/gi, (_whole, open: string, css: string, close: string) => `${open}${cleanCss(css)}${close}`);
  // Any other attribute that holds a script or a remote address goes, but for one that points at the logo itself.
  svg = svg.replace(/\s[A-Za-z_:][\w:.-]*\s*=\s*("[^"]*"|'[^']*')/g, (attribute, quoted: string, offset: number) =>
    REMOTE_OR_SCRIPT.test(quoted) && !NAMESPACE.test(attribute.trim()) && !keptAddress(svg, quoted, offset) ? "" : attribute,
  );
  if (!/\sxmlns\s*=/.test(svg)) svg = svg.replace(/<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  // A drawing that writes xlink without saying what it is would not be read: it is said here.
  if (/\bxlink:/.test(svg) && !/xmlns:xlink\s*=/.test(svg)) svg = svg.replace(/<svg/i, '<svg xmlns:xlink="http://www.w3.org/1999/xlink"');

  // Read again: anything left of all that refuses the logo.
  if (DROPPED_LEFT.test(svg)) return null;
  if (/javascript\s*:|vbscript\s*:|data\s*:\s*text\/html|expression\s*\(|@import|<!|<\?/i.test(svg)) return null;
  if (REMOTE_ADDRESS.test(svg)) return null;
  if (/url\(\s*["']?(?!#)/i.test(svg)) return null;
  // An element under a prefix that stayed is of no namespace a browser draws.
  if (/<[A-Za-z_][\w.-]*:[\w:.-]*[\s>/]/.test(svg)) return null;
  // No tag keeps a handler of events, and none gives a value without quotes.
  for (const tag of svg.matchAll(/<[A-Za-z][^>]*>/g)) if (handlerLeft(tag[0]) || unquotedValue(tag[0])) return null;
  if (!/^\s*<svg[\s>]/i.test(svg) || !/<\/svg\s*>\s*$/i.test(svg)) return null;
  // Taking parts out with patterns cannot see what they held open: what is left must still close as it opens, and stay small.
  if (!tagsBalance(svg) || !drawingWithinLimits(svg)) return null;
  return svg.trim();
}

/** True when every tag of a drawing closes in the order it opened. */
export function tagsBalance(svg: string): boolean {
  const open: string[] = [];
  for (const found of svg.matchAll(/<(\/?)([A-Za-z][\w:.-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g)) {
    if (found[1]) {
      if (open.pop() !== found[2]) return false;
    } else if (!found[4]) open.push(found[2]!);
  }
  return open.length === 0;
}

/** True when a drawing stays small enough to be shown anywhere: in what it holds, in what it repeats, and in how deep it nests. */
export function drawingWithinLimits(svg: string): boolean {
  if ((svg.match(/<use\b/gi)?.length ?? 0) > USES_AT_MOST) return false;
  let depth = 0;
  let deepest = 0;
  let tags = 0;
  for (const found of svg.matchAll(/<(\/?)([A-Za-z][\w:.-]*)(?:"[^"]*"|'[^']*'|[^>"'])*?(\/?)>/g)) {
    if (found[1]) depth -= 1;
    else if (!found[3]) {
      tags += 1;
      deepest = Math.max(deepest, (depth += 1));
    }
  }
  return depth === 0 && tags <= TAGS_AT_MOST && deepest <= DEPTH_AT_MOST;
}

// The tone a logo is drawn in.

/** The colors named in a file of a vector drawing, for those met the most; any other name counts as a color of its own. */
const NAMED_COLORS: Readonly<Record<string, readonly [number, number, number]>> = {
  black: [0, 0, 0],
  white: [255, 255, 255],
  gray: [128, 128, 128],
  grey: [128, 128, 128],
  silver: [192, 192, 192],
  lightgray: [211, 211, 211],
  lightgrey: [211, 211, 211],
  darkgray: [169, 169, 169],
  darkgrey: [169, 169, 169],
  dimgray: [105, 105, 105],
  dimgrey: [105, 105, 105],
  gainsboro: [220, 220, 220],
  whitesmoke: [245, 245, 245],
  red: [255, 0, 0],
  darkred: [139, 0, 0],
  maroon: [128, 0, 0],
  crimson: [220, 20, 60],
  firebrick: [178, 34, 34],
  navy: [0, 0, 128],
  midnightblue: [25, 25, 112],
  darkblue: [0, 0, 139],
  blue: [0, 0, 255],
  mediumblue: [0, 0, 205],
  royalblue: [65, 105, 225],
  steelblue: [70, 130, 180],
  slategray: [112, 128, 144],
  slategrey: [112, 128, 144],
  darkslategray: [47, 79, 79],
  darkslategrey: [47, 79, 79],
  darkgreen: [0, 100, 0],
  green: [0, 128, 0],
  forestgreen: [34, 139, 34],
  teal: [0, 128, 128],
  darkcyan: [0, 139, 139],
  purple: [128, 0, 128],
  indigo: [75, 0, 130],
  darkviolet: [148, 0, 211],
  darkmagenta: [139, 0, 139],
  orange: [255, 165, 0],
  darkorange: [255, 140, 0],
  gold: [255, 215, 0],
  yellow: [255, 255, 0],
  olive: [128, 128, 0],
  brown: [165, 42, 42],
  saddlebrown: [139, 69, 19],
};

type Ink = "current" | "dark" | "light" | "other";

/**
 * Dark and light are read on luma alone: a dark teal vanishes on a dark theme as surely as black,
 * a pale yellow on a light theme as surely as white. The inversion of the interface keeps the hue
 * of what it turns, so a mark keeps its colour in another shade.
 */
function inkOf(red: number, green: number, blue: number): Ink {
  const luma = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
  if (luma <= 0.28) return "dark";
  if (luma >= 0.85) return "light";
  return "other";
}

/** One color as a file writes it. What is not understood counts as a color of its own, never as ink. */
function inkOfColor(value: string): Ink | null {
  const color = value.replace(/!important/i, "").trim().toLowerCase();
  if (color === "" || color === "none" || color === "transparent" || color.startsWith("url(")) return null;
  if (color === "currentcolor") return "current";
  const hex = color.match(/^#([0-9a-f]+)$/);
  if (hex) {
    const digits = hex[1]!;
    const full = digits.length <= 4 ? [...digits].map((sign) => sign + sign).join("") : digits;
    if (full.length !== 6 && full.length !== 8) return "other";
    return inkOf(parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16));
  }
  const numbers = color.match(/^(?:rgb|rgba|hsl|hsla)?\(\s*([\d.]+)(%)?\s*[, ]\s*([\d.]+)(%)?\s*[, ]\s*([\d.]+)(%)?/);
  if (numbers) {
    const [first, second, third] = [Number(numbers[1]), Number(numbers[3]), Number(numbers[5])];
    if (color.startsWith("hsl")) {
      const [red, green, blue] = hslToRgb(first, second / 100, third / 100);
      return inkOf(Math.round(red * 255), Math.round(green * 255), Math.round(blue * 255));
    }
    // A channel given in percent is on a scale of 255.
    const scale = numbers[2] ? 2.55 : 1;
    return inkOf(first * scale, second * scale, third * scale);
  }
  const named = NAMED_COLORS[color];
  return named ? inkOf(named[0], named[1], named[2]) : "other";
}

function hslToRgb(hue: number, saturation: number, lightness: number): [number, number, number] {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const second = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const shift = lightness - chroma / 2;
  const band = Math.floor(hue / 60) % 6;
  const [red, green, blue] =
    band === 0 ? [chroma, second, 0] : band === 1 ? [second, chroma, 0] : band === 2 ? [0, chroma, second] : band === 3 ? [0, second, chroma] : band === 4 ? [second, 0, chroma] : [chroma, 0, second];
  return [red + shift, green + shift, blue + shift];
}

function toneOfInks(inks: readonly Ink[]): LogoTone | null {
  if (inks.includes("other")) return null;
  const dark = inks.some((ink) => ink === "dark" || ink === "current");
  const light = inks.includes("light");
  // A drawing that paints nothing, as a line without a stroke, has no tone to vanish with.
  if (!inks.length) return null;
  if (dark && !light) return "ink";
  if (light && !dark) return "paper";
  return null;
}

/** The pixels of the image a tag carries, when it carries one and it can be read. */
async function toneOfCarriedImage(tag: string): Promise<LogoTone | null> {
  const carried = tag.match(CARRIED_IMAGE);
  const image = carried ? await decodePng(carriedBytes(carried[1]!)) : null;
  return image ? logoToneOfPixels(image) : null;
}

type Paint = { fill: string; stroke: string; color: string };
type Painting = { color: string; variables: ReadonlyMap<string, string>; svg: string };
type Rules = { ids: Map<string, Map<string, string>>; classes: Map<string, Map<string, string>>; tags: Map<string, Map<string, string>>; variables: Map<string, string> };
type Held = { paint: Paint; hidden: boolean; unpainted: boolean };

/** What a drawing fills with and draws its lines with when nothing says otherwise: black, and no line. */
const ROOT: Paint = { fill: "black", stroke: "none", color: "black" };
const DRAWINGS = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "use", "image"]);
/** What paints by itself, as a shape: what a drawing used again can be judged by. */
const SHAPES = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "image"]);
/** What holds definitions and cuts: it paints nothing until a drawing points at it. */
const UNPAINTED = new Set(["defs", "clipPath", "mask", "symbol", "marker", "pattern"]);

/** An id as a pattern asks for it: none of its signs is read as a sign of a pattern. */
function escaped(id: string): string {
  return id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The declarations of a style, by property. */
function declarationsOf(style: string): Map<string, string> {
  const declarations = new Map<string, string>();
  for (const found of style.matchAll(/([-\w]+)\s*:\s*([^;{}]+)/g)) declarations.set(found[1]!.toLowerCase(), found[2]!.trim());
  return declarations;
}

/** The attributes of a tag, by name. */
function attributesOf(tag: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const found of tag.matchAll(/\s([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attributes.set(found[1]!.toLowerCase(), (found[2] ?? found[3] ?? "").trim());
  return attributes;
}

/** The rules of the style sheets of a drawing, as far as its tone needs them: what an id, a class and a tag say, and the custom properties declared anywhere. */
function rulesOf(svg: string): Rules {
  const rules: Rules = { ids: new Map(), classes: new Map(), tags: new Map(), variables: new Map() };
  for (const sheet of svg.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    for (const found of sheet[1]!.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const declarations = declarationsOf(found[2]!);
      for (const [property, value] of declarations) if (property.startsWith("--") && !rules.variables.has(property)) rules.variables.set(property, value);
      // An id alone, a class alone and a tag alone are read; a state, a parent, anything more precise is not.
      for (const selector of found[1]!.split(",")) {
        const chosen = selector.trim().toLowerCase();
        if (!/^[.#]?[-\w]+$/.test(chosen)) continue;
        const target = chosen.startsWith("#") ? rules.ids : chosen.startsWith(".") ? rules.classes : rules.tags;
        const name = chosen.replace(/^[.#]/, "");
        const known = target.get(name) ?? new Map<string, string>();
        for (const [property, value] of declarations) known.set(property, value);
        target.set(name, known);
      }
    }
  }
  return rules;
}

/** The colors of the stops of a gradient a drawing points at: what each stop says of its own, and what cannot be seen where it says nothing (a reader takes it then from what holds the gradient). */
function inksOfGradient(id: string, painting: Painting): Ink[] {
  const gradient = painting.svg.match(
    new RegExp(`<(?:linearGradient|radialGradient)\\b[^>]*\\bid=["']${escaped(id)}["'][^>]*>([\\s\\S]*?)</(?:linearGradient|radialGradient)\\s*>`, "i"),
  );
  if (!gradient) return ["other"];
  const inks: Ink[] = [];
  for (const stop of gradient[1]!.matchAll(/<stop\b[^>]*>/gi)) {
    const attributes = attributesOf(stop[0]);
    const own = attributes.get("stop-color") ?? declarationsOf(attributes.get("style") ?? "").get("stop-color");
    inks.push(own ? (inkOfColor(own) ?? "other") : "other");
  }
  return inks.length > 0 ? inks : ["other"];
}

/** A color as its value says it: without the weight given it, in lower case, and trimmed. */
function colorOf(value: string): string {
  return value.replace(/!important/gi, "").trim().toLowerCase();
}

/**
 * The inks of what a drawing paints with: its own color, the color it names as the current one, the
 * color a custom property keeps for it, or the stops of a gradient it points at. What turns on
 * itself is not followed past a few turns: it counts as a color of its own.
 */
function inksOfPaint(value: string, painting: Painting, depth = 0): Ink[] {
  if (depth > 8) return ["other"];
  const color = colorOf(value);
  if (color === "" || color === "none" || color === "transparent") return [];
  if (color === "currentcolor") return colorOf(painting.color) === "currentcolor" ? ["other"] : inksOfPaint(painting.color, painting, depth + 1);
  const variable = color.match(/^var\(\s*(--[\w-]+)\s*\)$/);
  if (variable) return depth > 4 ? ["other"] : (painting.variables.get(variable[1]!) ? inksOfPaint(painting.variables.get(variable[1]!)!, painting, depth + 1) : ["other"]);
  const gradient = color.match(/^url\(\s*["']?#([^"'\s)]+)["']?\s*\)$/);
  if (gradient) return inksOfGradient(gradient[1]!, painting);
  const ink = inkOfColor(color);
  return ink ? [ink] : [];
}

/**
 * The inks a vector logo paints with, read element by element: each drawing takes its fill and its
 * stroke from what it says of itself, then from what was said of its class and of its tag, then from
 * what holds it. A drawing hidden, or inside a definition, a cut or a mask, paints nothing. An image
 * is judged on its pixels; a drawing used again paints with what it says of itself.
 */
async function inksOfSvg(svg: string): Promise<Ink[]> {
  const rules = rulesOf(svg);
  const inks: Ink[] = [];
  const held: Held[] = [];
  let paint = ROOT;
  let hidden = 0;
  let unpainted = 0;
  // What was said of an id outweighs what was said of a class, which outweighs what was said of a tag; what the element
  // says in its own style outweighs the three. Read for a drawing met, and for a drawing met again through a use.
  const whatIsSaid = (tag: string, attributes: Map<string, string>): Map<string, string> => {
    const style = declarationsOf(attributes.get("style") ?? "");
    for (const [property, value] of style) if (property.startsWith("--") && !rules.variables.has(property)) rules.variables.set(property, value);
    const said = new Map(rules.tags.get(tag) ?? []);
    for (const [property, value] of rules.ids.get(attributes.get("id") ?? "") ?? []) said.set(property, value);
    for (const className of (attributes.get("class") ?? "").toLowerCase().split(/\s+/)) for (const [property, value] of rules.classes.get(className) ?? []) said.set(property, value);
    for (const [property, value] of style) said.set(property, value);
    return said;
  };
  for (const found of svg.matchAll(/<(\/?)([A-Za-z][\w:.-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g)) {
    const name = found[2]!.toLowerCase();
    if (found[1]) {
      const closed = held.pop();
      if (!closed) continue;
      hidden -= closed.hidden ? 1 : 0;
      unpainted -= closed.unpainted ? 1 : 0;
      paint = held.at(-1)?.paint ?? ROOT;
      continue;
    }
    const attributes = attributesOf(found[0]!);
    const said = whatIsSaid(name, attributes);
    const of = (property: string): string | undefined => said.get(property) ?? attributes.get(property);
    // A color that names the current color says nothing of its own: what holds it keeps its say.
    const saidColor = of("color");
    const next: Paint = { fill: of("fill") ?? paint.fill, stroke: of("stroke") ?? paint.stroke, color: saidColor && colorOf(saidColor) !== "currentcolor" ? saidColor : paint.color };
    const saidOf = (property: string): string => colorOf(of(property) ?? "");
    const concealed = saidOf("display") === "none" || saidOf("visibility") === "hidden" || /^0(?:\.0+)?%?$/.test(saidOf("opacity"));
    if (!concealed && hidden === 0 && unpainted === 0 && DRAWINGS.has(name)) {
      if (name === "image") {
        const carried = await toneOfCarriedImage(found[0]!);
        inks.push(carried === "ink" ? "dark" : carried === "paper" ? "light" : "other");
      } else {
        const reference = (attributes.get("href") ?? attributes.get("xlink:href") ?? "").replace(/^#/, "");
        const used = name === "use" && reference ? svg.match(new RegExp(`<([a-z][\\w:-]*)\\b[^>]*\\bid=["']${escaped(reference)}["'][^>]*>`, "i")) : undefined;
        // A shape used again paints with what it says of itself; a group used again paints with what it holds, which is not read here.
        if (name === "use" && !(used && SHAPES.has(used[1]!.toLowerCase()))) {
          if (used) inks.push("other");
        } else {
          const ownAttributes = used ? attributesOf(used[0]) : new Map<string, string>();
          const ownSaid = used ? whatIsSaid(used[1]!.toLowerCase(), ownAttributes) : new Map<string, string>();
          const own = (property: string): string | undefined => ownSaid.get(property) ?? ownAttributes.get(property);
          const painting: Painting = { color: next.color, variables: rules.variables, svg };
          if (name !== "line" && Number(saidOf("fill-opacity") || 1) !== 0) inks.push(...inksOfPaint(own("fill") ?? next.fill, painting));
          if (Number(saidOf("stroke-opacity") || 1) !== 0) inks.push(...inksOfPaint(own("stroke") ?? next.stroke, painting));
        }
      }
    }
    if (!found[4]) {
      held.push({ paint: next, hidden: concealed, unpainted: UNPAINTED.has(name) });
      paint = next;
      if (concealed) hidden += 1;
      if (UNPAINTED.has(name)) unpainted += 1;
    }
  }
  return inks;
}

/**
 * The tone a vector logo is drawn in, from the colors it paints with: a logo in dark ink alone would
 * vanish on a dark theme, one in white alone on a light theme.
 */
export async function logoToneOfSvg(svg: string): Promise<LogoTone | null> {
  if (!DRAWS.test(svg)) return null;
  return toneOfInks(await inksOfSvg(svg));
}

/**
 * The pixels of a PNG of 8 or 16 bits, interlaced or not: what an image of a logo is written as,
 * and what the image tools of the machine write from one. Null for what is not an image and for
 * what is cut, and for what this script leaves to the image tools of the machine: a depth under
 * 8 bits, a palette of 16 bits, a side over READ_MAX_SIDE.
 */
export async function decodePng(bytes: Uint8Array): Promise<{ width: number; height: number; rgba: Uint8Array } | null> {
  if (typeof DecompressionStream === "undefined") throw new Error("this runtime has no DecompressionStream: no image can be read here");
  try {
    return await decodePngOf(bytes);
  } catch {
    // What cannot be read to its end is not the data of an image.
    return null;
  }
}

/** The bytes a stream of a PNG inflates to, under a ceiling: what an image of a logo needs, never what a hostile file would push past it. */
async function inflated(data: Uint8Array[], atMost: number): Promise<Uint8Array | null> {
  let stream: ReadableStream<Uint8Array>;
  try {
    stream = new Blob(data as BlobPart[]).stream().pipeThrough(new DecompressionStream("deflate"));
  } catch {
    return null;
  }
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > atMost) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.byteLength;
  }
  return bytes;
}

async function decodePngOf(bytes: Uint8Array): Promise<{ width: number; height: number; rgba: Uint8Array } | null> {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 45 || signature.some((sign, index) => bytes[index] !== sign)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0;
  let height = 0;
  let depth = 0;
  let color = 0;
  let interlaced = 0;
  let palette: Uint8Array | null = null;
  let transparency: Uint8Array | null = null;
  const data: Uint8Array[] = [];
  for (let offset = 8; offset + 12 <= bytes.length; ) {
    const length = view.getUint32(offset);
    // A chunk cut by the end of the file ends the reading.
    if (offset + 12 + length > bytes.length) break;
    const type = String.fromCharCode(bytes[offset + 4]!, bytes[offset + 5]!, bytes[offset + 6]!, bytes[offset + 7]!);
    const body = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      if (length < 13) return null;
      width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);
      depth = bytes[offset + 16]!;
      color = bytes[offset + 17]!;
      interlaced = bytes[offset + 20]!;
    } else if (type === "PLTE") palette = body;
    else if (type === "tRNS") transparency = body;
    else if (type === "IDAT") data.push(body);
    else if (type === "IEND") break;
    offset += 12 + length;
  }
  const channels = [1, 0, 3, 1, 2, 0, 4][color] ?? 0;
  // The image tools of the machine keep a drawing that came interlaced interlaced, and one of 16 bits at 16 bits.
  const sample = depth === 8 ? 1 : depth === 16 ? 2 : 0;
  if (!width || !height || width > READ_MAX_SIDE || height > READ_MAX_SIDE || !sample || !channels || interlaced > 1 || data.length === 0) return null;
  if (color === 3 && (!palette || sample !== 1)) return null;
  const perPixel = channels * sample;
  // The seven passes of an interlaced drawing, each as where it starts and by how many pixels it moves. One pass for any other.
  const passes: ReadonlyArray<readonly [number, number, number, number]> = interlaced === 1
    ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]]
    : [[0, 0, 1, 1]];
  const widest = Math.max(...passes.map(([columnStart, , columnStep]) => Math.ceil((width - columnStart) / columnStep)));
  // What the data of the image inflates to at most: the line of each row of each pass, with its byte of filter.
  const atMost = passes.reduce((sum, [columnStart, rowStart, columnStep, rowStep]) => {
    const columns = Math.ceil((width - columnStart) / columnStep);
    const rows = Math.ceil((height - rowStart) / rowStep);
    return columns > 0 && rows > 0 ? sum + (columns * perPixel + 1) * rows : sum;
  }, 0);
  const raw = await inflated(data, atMost);
  if (!raw) return null;
  const lines = new Uint8Array(widest * perPixel * height);
  const rgba = new Uint8Array(width * height * 4);
  /** Whether a sample of a pixel is the one the file names as transparent, byte for byte. */
  const named = (index: number, channel: number): boolean => {
    if (transparency === null || transparency.length < (channel + 1) * sample) return false;
    for (let byte = 0; byte < sample; byte += 1) if (transparency[channel * sample + byte] !== lines[index + channel * sample + byte]) return false;
    return true;
  };
  let at = 0;
  for (const [columnStart, rowStart, columnStep, rowStep] of passes) {
    const passWidth = Math.ceil((width - columnStart) / columnStep);
    const passHeight = Math.ceil((height - rowStart) / rowStep);
    if (passWidth <= 0 || passHeight <= 0) continue;
    const stride = passWidth * perPixel;
    if (raw.length < at + (stride + 1) * passHeight) return null;
    for (let row = 0; row < passHeight; row += 1) {
      const filter = raw[at + row * (stride + 1)]!;
      if (filter > 4) return null;
      const line = raw.subarray(at + row * (stride + 1) + 1, at + (row + 1) * (stride + 1));
      const out = lines.subarray(row * stride, (row + 1) * stride);
      const prior = row > 0 ? lines.subarray((row - 1) * stride, row * stride) : null;
      for (let index = 0; index < stride; index += 1) {
        const left = index >= perPixel ? out[index - perPixel]! : 0;
        const above = prior ? prior[index]! : 0;
        const corner = prior && index >= perPixel ? prior[index - perPixel]! : 0;
        let value = line[index]!;
        if (filter === 1) value += left;
        else if (filter === 2) value += above;
        else if (filter === 3) value += (left + above) >> 1;
        else if (filter === 4) {
          const estimate = left + above - corner;
          const toLeft = Math.abs(estimate - left);
          const toAbove = Math.abs(estimate - above);
          const toCorner = Math.abs(estimate - corner);
          value += toLeft <= toAbove && toLeft <= toCorner ? left : toAbove <= toCorner ? above : corner;
        }
        out[index] = value & 255;
      }
    }
    at += (stride + 1) * passHeight;
    for (let row = 0; row < passHeight; row += 1) {
      for (let column = 0; column < passWidth; column += 1) {
        const index = row * stride + column * perPixel;
        const red = ((rowStart + row * rowStep) * width + columnStart + column * columnStep) * 4;
        if (color === 3) {
          const entry = lines[index]! * 3;
          if (entry + 2 >= palette!.length) return null;
          rgba[red] = palette![entry]!;
          rgba[red + 1] = palette![entry + 1]!;
          rgba[red + 2] = palette![entry + 2]!;
          rgba[red + 3] = transparency && lines[index]! < transparency.length ? transparency[lines[index]!]! : 255;
          continue;
        }
        // A sample of 16 bits is read by its high byte, the first of its two. A grey sample paints the three channels.
        const sampleAt = (channel: number) => lines[index + channel * sample]!;
        if (color === 4) {
          rgba[red] = sampleAt(0);
          rgba[red + 1] = sampleAt(0);
          rgba[red + 2] = sampleAt(0);
          rgba[red + 3] = sampleAt(1);
        } else {
          rgba[red] = sampleAt(0);
          rgba[red + 1] = color === 0 ? sampleAt(0) : sampleAt(1);
          rgba[red + 2] = color === 0 ? sampleAt(0) : sampleAt(2);
          // What the file names as transparent is transparent; the rest of an image without alpha is opaque.
          rgba[red + 3] = color === 6 ? sampleAt(3) : color === 0 ? (named(index, 0) ? 0 : 255) : named(index, 0) && named(index, 1) && named(index, 2) ? 0 : 255;
        }
      }
    }
  }
  return { width, height, rgba };
}

/** The share of the box around a logo that a tile of its own covers. */
const TILE_COVER = 0.85;

/**
 * What can be seen of a logo, by tone: its pixels that are dark (a luma of 0.28 at most), faint (to
 * 0.5), clear (to 0.85) and light (0.85 and over), and the area of the box around them.
 */
export type Seen = { seen: number; dark: number; faint: number; clear: number; light: number; frame: number };

const NOTHING_SEEN: Seen = { seen: 0, dark: 0, faint: 0, clear: 0, light: 0, frame: 0 };

/**
 * The tone of a logo from what can be seen of it: in one tone alone, or not. A few pixels may fall
 * between tones where a drawing was cut down: a twentieth of what is seen does not turn it. A mark
 * painted on a tile of its own has no tone to turn: the tile fades with the theme, and what is
 * drawn on it stays for what it is. What is faint on a dark tile (dots a shade off its ground) is
 * not a drawing; anything at all that is not light counts on a light one.
 */
export function toneOfSeen(seen: Seen): LogoTone | null {
  if (seen.seen < 4) return null;
  const tolerance = Math.max(1, Math.floor(seen.seen / 20));
  // The smallest drawing on a tile that counts as one: half a percent, and four pixels at least.
  const drawing = Math.max(4, Math.floor(seen.seen / 200));
  const onDarkTile = seen.frame > 0 && seen.dark / seen.frame >= TILE_COVER && seen.clear + seen.light >= drawing;
  const onLightTile = seen.frame > 0 && seen.light / seen.frame >= TILE_COVER && seen.seen - seen.light >= drawing;
  if (seen.dark >= seen.seen - tolerance && !onDarkTile) return "ink";
  if (seen.light >= seen.seen - tolerance && !onLightTile) return "paper";
  return null;
}

/** What can be seen of an image, pixel by pixel. The box is read only where the size of the image is given. */
export function seenOfPixels(image: { rgba: Uint8Array; width?: number; height?: number }): Seen {
  const seen: Seen = { ...NOTHING_SEEN };
  let left = Infinity;
  let top = Infinity;
  let right = -1;
  let bottom = -1;
  const width = image.width ?? 0;
  for (let pixel = 0; pixel + 3 < image.rgba.length; pixel += 4) {
    if (image.rgba[pixel + 3]! < 40) continue;
    seen.seen += 1;
    if (width > 0) {
      const column = (pixel / 4) % width;
      const row = Math.floor(pixel / 4 / width);
      left = Math.min(left, column);
      top = Math.min(top, row);
      right = Math.max(right, column);
      bottom = Math.max(bottom, row);
    }
    const luma = (0.2126 * image.rgba[pixel]! + 0.7152 * image.rgba[pixel + 1]! + 0.0722 * image.rgba[pixel + 2]!) / 255;
    if (luma <= 0.28) seen.dark += 1;
    else if (luma < 0.5) seen.faint += 1;
    else if (luma < 0.85) seen.clear += 1;
    else seen.light += 1;
  }
  seen.frame = right >= left ? (right - left + 1) * (bottom - top + 1) : 0;
  return seen;
}

/** The tone an image is drawn in, from its pixels that can be seen. */
export function logoToneOfPixels(image: { rgba: Uint8Array; width?: number; height?: number }): LogoTone | null {
  return toneOfSeen(seenOfPixels(image));
}

// The reading.

function pageOf(service: string): URL {
  if (!SERVICE.test(service)) throw new Error(`a service is not named as the runtime names it: ${service}`);
  return new URL(`/integrations/${service}/`, PAGE_ORIGIN);
}

/**
 * The address of a logo this script reads, or null for anything else: one host, over https, under
 * its folder of logos, with neither a port nor credentials. Read again from the cache at each run.
 */
export function logoAddress(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.hostname !== LOGO_HOST || !url.pathname.startsWith("/logo/") || url.port || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** The address a page gives for the logo of its app, when the page is the one of the service and the address is one this script reads. */
export function logoAddressOfPage(html: string, service: string): string | null {
  const canonical = html.match(/<link\s+rel="canonical"\s+href="([^"]*)"/i);
  if (!canonical || canonical[1]!.replaceAll("&amp;", "&") !== pageOf(service).toString()) return null;
  const named = html.match(/data-app-icon-fallback="([^"]*)"/);
  return named ? logoAddress(named[1]!.replaceAll("&amp;", "&")) : null;
}

/** What a logo is, read from its first bytes rather than from what the server says of it. */
export function kindOfLogo(bytes: Uint8Array): "svg" | "png" | "jpg" | "webp" | "gif" | null {
  // A vector drawing opens with its declaration, comments and a doctype before its first tag.
  const head = new TextDecoder()
    .decode(bytes.subarray(0, 1024))
    .replace(/^\uFEFF/, "")
    .replace(/^\s*<\?xml[^>]*>\s*/i, "")
    .replace(/^\s*(?:<!--[\s\S]*?-->\s*)*/g, "")
    .replace(/^\s*<!doctype[^>]*>\s*/i, "")
    .trimStart();
  if (/^<svg[\s>]/i.test(head)) return "svg";
  if (bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71) return "png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "jpg";
  if (bytes[0] === 71 && bytes[1] === 73 && bytes[2] === 70 && bytes[3] === 56) return "gif";
  if (bytes[0] === 82 && bytes[1] === 73 && bytes[2] === 70 && bytes[3] === 70 && bytes[8] === 87 && bytes[9] === 69 && bytes[10] === 66 && bytes[11] === 80) return "webp";
  return null;
}

/** When each host was last resolved to public addresses only: the answer is trusted for a minute, the time of a run. */
const checkedHosts = new Map<string, number>();

/**
 * The check every connector makes before it sends anything to a host: the name is resolved, and
 * refused when it lands anywhere but on public addresses, or when it does not resolve. The two
 * names this script reads from are fixed: this is what a name server says of them on this machine.
 */
export async function assertPublicHost(
  host: string,
  resolveName: (host: string) => Promise<{ address: string }[]> = (name) => lookup(name, { all: true }),
  now: () => number = Date.now,
): Promise<void> {
  const name = host.toLowerCase();
  const checkedAt = checkedHosts.get(name);
  if (checkedAt !== undefined && now() - checkedAt < HOST_CHECK_MS) return;
  const records = await resolveName(name);
  if (!records.length || records.some((record) => isPrivateOrReservedAddress(record.address))) throw new Error(`the host does not resolve to public addresses only: ${host}`);
  checkedHosts.set(name, now());
}

/** The body of an answer under a ceiling of bytes: what declares more is not read, what goes past it is left. */
async function bodyOf(answer: Response, maxBytes: number): Promise<Uint8Array | null> {
  const declared = Number(answer.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await answer.body?.cancel();
    return null;
  }
  const reader = answer.body?.getReader();
  if (!reader) return new Uint8Array(await answer.arrayBuffer());
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.byteLength;
  }
  return bytes;
}

/** What was read from an address, under a ceiling of bytes; null when nothing could be read within it. The host is checked before anything is sent. */
async function read(url: URL, maxBytes: number, accept: string): Promise<{ status: number; type: string; bytes: Uint8Array } | null> {
  if (!PAGE_HOSTS.has(url.hostname)) throw new Error(`this script reads from two hosts only, not from ${url.hostname}`);
  await assertPublicHost(url.hostname);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (attempt > 0) await Bun.sleep(500 * attempt);
    try {
      const answer = await fetch(url, { headers: { "user-agent": AGENT, accept }, redirect: "error", signal: AbortSignal.timeout(25_000) });
      if (answer.status === 404 || answer.status === 410) {
        await answer.body?.cancel();
        return { status: answer.status, type: "", bytes: new Uint8Array() };
      }
      if (answer.status !== 200) continue;
      const bytes = await bodyOf(answer, maxBytes);
      if (!bytes) return null;
      return { status: 200, type: (answer.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase(), bytes };
    } catch {
      // Asked again.
    }
  }
  return null;
}

async function inTurn<T, R>(items: readonly T[], atOnce: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(atOnce, items.length) }, async () => {
      while (next < items.length) {
        const index = next;
        next += 1;
        out[index] = await work(items[index]!);
      }
    }),
  );
  return out;
}

/** How long an image tool of the machine is left to answer. */
const TOOL_TIMEOUT_MS = 60_000;

/** How a tool of the machine is run: by its name and its arguments, as a list, with no shell, nothing written out, and a minute at most. */
const TOOL = { stdin: "ignore", stdout: "ignore", stderr: "ignore", timeout: TOOL_TIMEOUT_MS } as const;

/** Whether a tool of the machine is installed. */
const hasTool = (name: "sips" | "dwebp" | "qlmanage"): boolean => Bun.which(name) !== null;

/** `sips`, the image tools of macOS: an image written as a PNG whose longest side is the one of a logo. */
async function sips(source: string, output: string): Promise<boolean> {
  if (!hasTool("sips")) return false;
  return (await Bun.spawn(["sips", "-s", "format", "png", "-Z", String(RASTER_MAX_SIDE), source, "--out", output], TOOL).exited) === 0;
}

/** `dwebp`, where libwebp is installed: a WebP written as a PNG. */
async function dwebp(source: string, output: string): Promise<boolean> {
  if (!hasTool("dwebp")) return false;
  return (await Bun.spawn(["dwebp", source, "-o", output], TOOL).exited) === 0;
}

/** What an image becomes by the image tools of macOS, and by libwebp when it is there. */
async function imageTool(input: string, output: string): Promise<boolean> {
  if (input.endsWith(".webp")) {
    // libwebp reads a still image only: for an animated one the image tools of macOS read the first frame.
    const decoded = `${input}.png`;
    return ((await dwebp(input, decoded)) && (await sips(decoded, output))) || sips(input, output);
  }
  return sips(input, output);
}

// The tone of a vector as a browser draws it.

/** The browser the vectors are drawn with: the one named in CHROME, else the first of those installed. */
export function browserPath(): string | null {
  const named = process.env.CHROME;
  if (named && existsSync(named)) return named;
  const installed = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].find((path) => existsSync(path));
  return installed ?? Bun.which("google-chrome") ?? Bun.which("chromium") ?? null;
}

/** How long the browser is given to draw and measure every vector: in virtual time, which passes faster than a clock. */
const MEASURE_BUDGET_MS = 120_000;
/** How long the browser is left to answer, on the clock. */
const MEASURE_TIMEOUT_MS = 180_000;

/**
 * The page the browser draws every vector on: each one on a canvas, where what can be seen of it is
 * counted by tone, and the counts written in the document for the script to read back.
 */
const MEASURE_PAGE = `<!doctype html><html><body><pre id="out">pending</pre><script>
const logos = LOGOS;
window.addEventListener("load", () => {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const lines = [];
  let at = 0;
  const next = () => {
    if (at >= logos.length) {
      document.getElementById("out").textContent = lines.join("\\n");
      document.querySelector("script").remove();
      return;
    }
    const [service, source] = logos[at];
    at += 1;
    const image = new Image();
    image.onload = () => {
      context.clearRect(0, 0, 64, 64);
      context.drawImage(image, 0, 0, 64, 64);
      const data = context.getImageData(0, 0, 64, 64).data;
      let seen = 0, dark = 0, faint = 0, clear = 0, light = 0, left = 64, top = 64, right = -1, bottom = -1;
      for (let pixel = 0; pixel < 4096; pixel += 1) {
        if (data[pixel * 4 + 3] < 40) continue;
        const luma = (0.2126 * data[pixel * 4] + 0.7152 * data[pixel * 4 + 1] + 0.0722 * data[pixel * 4 + 2]) / 255;
        seen += 1;
        if (luma <= 0.28) dark += 1;
        else if (luma < 0.5) faint += 1;
        else if (luma < 0.85) clear += 1;
        else light += 1;
        const column = pixel % 64, row = (pixel - column) / 64;
        left = Math.min(left, column);
        top = Math.min(top, row);
        right = Math.max(right, column);
        bottom = Math.max(bottom, row);
      }
      lines.push([service, seen, dark, faint, clear, light, right < left ? 0 : (right - left + 1) * (bottom - top + 1)].join(" "));
      next();
    };
    image.onerror = () => {
      lines.push(service + " 0 0 0 0 0 0");
      next();
    };
    image.src = source;
  };
  next();
});
</script></body></html>`;

/**
 * What can be seen of every vector once a browser has drawn it, by service: the counts a tone is
 * read on, the same as for an image. The colors a drawing declares say nothing of how much of the
 * logo each one covers (a thin outline all around a shape in one color, a tile under a mark in
 * another); its pixels do. Nothing is measured where no browser is installed or the page could not
 * be read, and the colors of the drawing are read instead.
 */
export async function tonesAsDrawn(logos: ReadonlyArray<{ service: string; svg: string }>, work: string): Promise<Map<string, Seen>> {
  const drawn = new Map<string, Seen>();
  const browser = browserPath();
  if (!browser || logos.length === 0) return drawn;
  const page = join(work, "measure.html");
  const sources = logos.map(({ service, svg }) => [service, `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`]);
  await Bun.write(page, MEASURE_PAGE.replace("LOGOS", JSON.stringify(sources)));
  // The browser is run by `env`, alone, on a profile of its own under the cache, without its first run, its extensions or a window.
  const profile = join(work, "browser");
  const budget = String(MEASURE_BUDGET_MS);
  const address = new URL(`file://${page}`).href;
  const run = Bun.spawn(
    ["/usr/bin/env", browser, "--headless=new", "--user-data-dir=" + profile, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-gpu", "--hide-scrollbars", "--mute-audio", "--virtual-time-budget=" + budget, "--dump-dom", address],
    { ...TOOL, timeout: MEASURE_TIMEOUT_MS, stdout: "pipe" },
  );
  const dom = await new Response(run.stdout).text();
  const exit = await run.exited;
  try {
    unlinkSync(page);
  } catch {
    // Nothing to erase.
  }
  const out = dom.match(/<pre id="out">([^<]*)<\/pre>/)?.[1];
  if (exit !== 0 || !out || out === "pending") return drawn;
  for (const line of out.split("\n")) {
    const [service, seen, dark, faint, clear, light, frame] = line.split(" ");
    if (!service || seen === undefined || dark === undefined || faint === undefined || clear === undefined || light === undefined || frame === undefined) continue;
    drawn.set(service, { seen: Number(seen), dark: Number(dark), faint: Number(faint), clear: Number(clear), light: Number(light), frame: Number(frame) });
  }
  return drawn;
}

/** A map of the cache as it was written; unreadable, it is an empty one, and it is said. */
function readMap(file: string): Map<string, string> {
  try {
    return new Map(Object.entries(JSON.parse(readFileSync(file, "utf8")) as Record<string, string>));
  } catch (error) {
    if (existsSync(file)) console.warn(`the cache ${file} could not be read (${error instanceof Error ? error.message : String(error)}): it starts over`);
    return new Map();
  }
}

function writeMap(file: string, map: Map<string, string>): void {
  writeFileSync(file, JSON.stringify(Object.fromEntries([...map].sort(([a], [b]) => (a < b ? -1 : 1))), null, 0));
}

/** What the cache keeps of a logo: the form it was read in, and the address it was read from. */
type Known = { kind: string; address: string };

/** The forms and addresses kept in the cache, as "<form> <address>" by service. */
function readKinds(file: string): Map<string, Known> {
  const known = new Map<string, Known>();
  for (const [service, value] of readMap(file)) {
    const [kind = "", address = ""] = value.split(" ");
    if (SERVICE.test(service) && (kind === "" || KINDS.test(kind))) known.set(service, { kind, address });
  }
  return known;
}

function writeKinds(file: string, kinds: ReadonlyMap<string, Known>): void {
  writeMap(file, new Map([...kinds].map(([service, { kind, address }]) => [service, [kind, address].filter(Boolean).join(" ")])));
}

type Written = { service: string; file: string; tone: LogoTone | null };

/** The files the index of a former run names: nothing else in the folder of the logos is ever erased. */
export function filesOfIndex(source: string): string[] {
  const from = source.indexOf("export const OPEN_CONNECTOR_LOGOS");
  const to = source.indexOf("export const OPEN_CONNECTOR_INK_LOGOS");
  const block = from >= 0 && to > from ? source.slice(from, to) : "";
  return [...block.matchAll(/^\s*"(?:[^"\\]|\\.)*"\s*:\s*"([^"\\]*)"\s*,?\s*$/gm)].map((found) => found[1]!).filter((file) => LOGO_FILE.test(file));
}

async function main(): Promise<void> {
  const services = (JSON.parse(readFileSync(catalogFile, "utf8")) as { services: Array<[string, string]> }).services.map((row) => row[0]);
  for (const service of services) {
    if (!SERVICE.test(service)) throw new Error(`a service of the list is not named as the runtime names it: ${service}`);
  }
  const cache = resolve(cacheDir);
  const rawDir = join(cache, "raw");
  const workDir = join(cache, "work");
  const pngDir = join(cache, "png");
  // The cache is the user's own: nothing in it is written for another account of the machine.
  for (const folder of [cache, rawDir, workDir, pngDir]) mkdirSync(folder, { recursive: true, mode: 0o700 });

  // 1. The address of each logo, read once from the page of its app. An address kept that is not one this script
  // reads (an empty one says that the page names no logo) goes: the page is asked for again.
  const addresses = new Map([...readMap(join(cache, "addresses.json"))].filter(([, address]) => address === "" || logoAddress(address) !== null));
  const toAsk = services.filter((service) => !addresses.has(service));
  const notAsked: string[] = [];
  if (toAsk.length > 0) {
    await inTurn(toAsk, 4, async (service) => {
      const page = await read(pageOf(service), PAGE_MAX_BYTES, "text/html");
      // A page that could not be read at all is not remembered: the next run asks for it again.
      if (page) addresses.set(service, page.status === 200 ? (logoAddressOfPage(new TextDecoder().decode(page.bytes), service) ?? "") : "");
      else notAsked.push(service);
    });
    writeMap(join(cache, "addresses.json"), addresses);
  }
  const named = services.filter((service) => addresses.get(service));
  console.log(`${services.length} services; a logo named for ${named.length}; none named for ${services.length - named.length - notAsked.length}; no page read for ${notAsked.length}${notAsked.length ? ` (${notAsked.join(", ")})` : ""}`);

  // 2. Each logo, read once; read again when its address changed since, since what was kept of it came from the former one.
  const kinds = readKinds(join(cache, "kinds.json"));
  const toRead = named.filter((service) => {
    const known = kinds.get(service);
    return !known || known.address !== addresses.get(service);
  });
  const notRead: string[] = [];
  if (toRead.length > 0) {
    await inTurn(toRead, 6, async (service) => {
      const address = logoAddress(addresses.get(service)!);
      const answer = address ? await read(new URL(address), LOGO_MAX_BYTES, "image/*") : null;
      // A logo that could not be read at all is not remembered: the next run asks for it again.
      if (!answer) {
        notRead.push(service);
        return;
      }
      const kind = answer.status === 200 ? kindOfLogo(answer.bytes) : null;
      if (kind) {
        writeFileSync(join(rawDir, `${service}.${kind}`), answer.bytes);
        kinds.set(service, { kind, address: address! });
      } else kinds.set(service, { kind: "", address: address! });
    });
    writeKinds(join(cache, "kinds.json"), kinds);
  }
  console.log(`a logo read for ${[...kinds.values()].filter((entry) => entry.kind).length}${toRead.length ? ` (${toRead.length} read this run)` : ""}${notRead.length ? `; no logo read for ${notRead.length} (${notRead.join(", ")})` : ""}`);

  // 3. Each logo, made harmless and written; its tone read. What fails here fails for one logo: the others are written all the same.
  mkdirSync(outputDir, { recursive: true });
  const written: Written[] = [];
  const vectors: Array<{ service: string; svg: string; tone: LogoTone | null }> = [];
  const refused: string[] = [];
  const unreadable: string[] = [];
  const failed: string[] = [];
  for (const service of named) {
    const kind = kinds.get(service)?.kind;
    if (!kind || !KINDS.test(kind)) continue;
    try {
      let form = kind;
      let raw: Uint8Array = new Uint8Array(readFileSync(join(rawDir, `${service}.${kind}`)));
      // A vector that draws nothing but an image it carries is that image.
      if (form === "svg") {
        const source = unfolded(new TextDecoder().decode(raw));
        const carried = source.match(CARRIED_IMAGE);
        if (carried && !/<(?:path|rect|circle|ellipse|line|polyline|polygon|text|use)\b/i.test(source)) {
          const inside = kindOfLogo(carriedBytes(carried[1]!));
          if (inside && inside !== "svg") {
            form = inside;
            raw = carriedBytes(carried[1]!);
          }
        }
      }
      if (form === "svg") {
        const svg = sanitizeSvg(new TextDecoder().decode(raw));
        // A logo left that paints nothing is refused as one that could not be made harmless, and one
        // that carries an image cut short.
        if (!svg || !DRAWS.test(svg) || !carriedImagesRead(svg)) {
          refused.push(service);
          continue;
        }
        writeFileSync(join(outputDir, `${service}.svg`), svg);
        vectors.push({ service, svg, tone: await logoToneOfSvg(svg) });
        continue;
      }
      if (form !== "png" && form !== "jpg" && form !== "webp" && form !== "gif") {
        refused.push(service);
        continue;
      }
      // An image already written as wanted is kept as it is; any other is written once by the tools of the
      // machine, and what they wrote stays in the cache under the mark of the bytes it came from: a later
      // run does not ask them again for the same bytes, and never gives the conversion of other bytes.
      const direct = form === "png" ? await decodePng(raw) : null;
      let png: Uint8Array | null = direct && Math.max(direct.width, direct.height) <= RASTER_MAX_SIDE ? raw : null;
      let image = direct && png ? direct : null;
      if (!png) {
        const mark = createHash("sha256").update(raw).digest("hex").slice(0, 16);
        const done = join(pngDir, `${service}.${mark}.png`);
        png = existsSync(done) ? new Uint8Array(readFileSync(done)) : null;
        image = png ? await decodePng(png) : null;
        if (image && Math.max(image.width, image.height) > RASTER_MAX_SIDE) image = null;
        if (!image) {
          const input = join(workDir, `${service}.${form}`);
          writeFileSync(input, raw);
          if (await imageTool(input, done)) {
            if (statSync(done).size > 0) {
              png = new Uint8Array(readFileSync(done));
              image = await decodePng(png);
            }
            for (const name of readdirSync(pngDir)) {
              if (name.startsWith(`${service}.`) && name.endsWith(".png") && name !== `${service}.${mark}.png`) unlinkSync(join(pngDir, name));
            }
          }
          try {
            unlinkSync(input);
            unlinkSync(`${input}.png`);
          } catch {
            // Nothing to erase.
          }
        }
      }
      if (!png || !image) {
        unreadable.push(service);
        continue;
      }
      writeFileSync(join(outputDir, `${service}.png`), png);
      written.push({ service, file: `${service}.png`, tone: logoToneOfPixels(image) });
    } catch (error) {
      failed.push(`${service} (${error instanceof Error ? error.message : String(error)})`);
    }
  }
  // The tone of every vector is read on what a browser draws of it, all at once; what no browser drew keeps the tone of its colors.
  const drawn = await tonesAsDrawn(vectors, workDir);
  for (const { service, svg, tone } of vectors) written.push({ service, file: `${service}.svg`, tone: toneOfSeen(drawn.get(service) ?? NOTHING_SEEN) ?? tone });

  // 4. Nothing stays of a former run that this one did not write; nothing else in the folder is touched.
  const kept = new Set(written.map((entry) => entry.file));
  const former = filesOfIndex(existsSync(indexFile) ? readFileSync(indexFile, "utf8") : "");
  for (const name of former) {
    if (!kept.has(name) && LOGO_FILE.test(name) && existsSync(join(outputDir, name))) unlinkSync(join(outputDir, name));
  }

  // 5. The index the interface reads, written whole or not at all.
  const byTone = (tone: LogoTone) => written.filter((entry) => entry.tone === tone).map((entry) => entry.service);
  const sorted = [...written].sort((a, b) => (a.service < b.service ? -1 : a.service > b.service ? 1 : 0));
  const lines = [
    "/* Generated by scripts/gen-openconnector-logos.ts: do not edit by hand. */",
    "",
    "/** Where the logos come from, and what they are for. */",
    "export const OPEN_CONNECTOR_LOGOS_SOURCE = {",
    `  directory: "${PAGE_ORIGIN}/integrations",`,
    `  readAt: "${new Date().toISOString().slice(0, 10)}",`,
    `  notice: ${JSON.stringify(NOTICE)},`,
    "} as const;",
    "",
    "/**",
    " * The logo of a service of OpenConnector: a file under openconnector-logos/ of the interface. A service",
    " * without an entry has none, and the interface shows the first letter of its name.",
    " */",
    "export const OPEN_CONNECTOR_LOGOS: Readonly<Record<string, string>> = {",
    ...sorted.map((entry) => `  ${JSON.stringify(entry.service)}: ${JSON.stringify(entry.file)},`),
    "};",
    "",
    "/** The logos drawn in dark colors alone, whatever their hue: on a dark theme they are inverted, where they would vanish. */",
    "export const OPEN_CONNECTOR_INK_LOGOS: ReadonlySet<string> = new Set([",
    ...byTone("ink").map((service) => `  ${JSON.stringify(service)},`),
    "]);",
    "",
    "/** The logos drawn in light colors alone, whatever their hue: on a light theme they are inverted, where they would vanish. */",
    "export const OPEN_CONNECTOR_PAPER_LOGOS: ReadonlySet<string> = new Set([",
    ...byTone("paper").map((service) => `  ${JSON.stringify(service)},`),
    "]);",
    "",
  ];
  mkdirSync(resolve(indexFile, ".."), { recursive: true });
  const temporary = `${indexFile}.${process.pid}.tmp`;
  writeFileSync(temporary, lines.join("\n"));
  renameSync(temporary, indexFile);

  const count = (what: (entry: Written) => boolean) => written.filter(what).length;
  const bytes = readdirSync(outputDir).reduce((sum, name) => sum + statSync(join(outputDir, name)).size, 0);
  console.log(
    `${written.length} logos written under ${outputDir}: ${count((entry) => entry.file.endsWith(".svg"))} vectors, ${count((entry) => entry.file.endsWith(".png"))} images, ` +
      `${(bytes / 1_000_000).toFixed(2)} MB; ${count((entry) => entry.tone === "ink")} in ink, ${count((entry) => entry.tone === "paper")} in white`,
  );
  if (refused.length) console.log(`${refused.length} vectors refused: ${refused.join(", ")}`);
  if (unreadable.length) console.log(`${unreadable.length} images unreadable: ${unreadable.join(", ")}`);
  if (failed.length) console.log(`${failed.length} logos failed on an error: ${failed.join(", ")}`);
  console.log(`index written to ${indexFile}`);
}

if (import.meta.main) {
  await main();
}
