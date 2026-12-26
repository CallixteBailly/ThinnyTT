/**
 * ArtCraft in ThinnyTT: the catalog of the eighteen Craft apps of getartcraft.com, the flags
 * their helper takes, the guard on the paths of a call, and the settings that govern them.
 *
 * Every fact here was read on the real helpers on 2026-12-26, release by release, and not on
 * the wiki, which is wrong in four places. The paths are handled with plain strings and never
 * with the modules of Node: the console loads this file too.
 */

export type CraftRoots = "automation" | "read-write" | "none";
export type CraftMaturity = "alpha" | "development";
export type CraftPlatform = "macos" | "windows" | "linux" | "web";

/** What a tool of a Craft app does: read alone, modify, or destroy data. */
export type CraftOperation = "read" | "write" | "destructive";

export interface CraftApp {
  /** The id of the app, as its repository and its helper name it: `photocraft`, `craft-anything`. */
  id: string;
  name: string;
  /** Its line on the site, without its final stop. */
  tagline: string;
  category: string;
  maturity: CraftMaturity;
  platforms: readonly CraftPlatform[];
  /** Its repository, under the organization `storytold`. */
  repo: string;
  /** The family of the flags that confine its files. `none`: the app confines nothing. */
  roots: CraftRoots;
  /** True when its helper takes `--headless`, the mode that never opens a window. */
  headless: boolean;
  /** The flags it always starts with, after `mcp`: `--compact` for PdfCraft, `--restricted` for Craft Anything. */
  extra: readonly string[];
  /** The version of the helper on which its flags were read. */
  readOn: string;
}

const EVERYWHERE: readonly CraftPlatform[] = ["macos", "windows", "linux", "web"];
const THREE: readonly CraftPlatform[] = ["macos", "windows", "linux"];

/** The eighteen applications, in the order of the site. */
export const CRAFT_APPS: readonly CraftApp[] = [
  {
    id: "photocraft",
    name: "PhotoCraft",
    tagline: "The open-source image editor you already know how to use",
    category: "Image editor",
    maturity: "alpha",
    platforms: EVERYWHERE,
    repo: "photocraft",
    roots: "automation",
    headless: true,
    extra: [],
    readOn: "0.24.6",
  },
  {
    id: "vectorcraft",
    name: "VectorCraft",
    tagline: "Fast, open-source vector illustration, reimagined in pure Rust",
    category: "Vector illustration",
    maturity: "development",
    platforms: EVERYWHERE,
    repo: "vectorcraft",
    roots: "automation",
    headless: true,
    extra: [],
    readOn: "0.27.0",
  },
  {
    id: "filmcraft",
    name: "FilmCraft",
    tagline: "Professional, open-source video editing, rebuilt from scratch in Rust",
    category: "Video editor",
    maturity: "development",
    platforms: THREE,
    repo: "filmcraft",
    roots: "none",
    headless: false,
    extra: [],
    readOn: "0.21.1",
  },
  {
    id: "lightcraft",
    name: "LightCraft",
    tagline: "An open-source photo library and raw developer that runs on your machine",
    category: "Photo library & raw developer",
    maturity: "development",
    platforms: EVERYWHERE,
    repo: "lightcraft",
    roots: "none",
    headless: true,
    extra: [],
    readOn: "0.24.0",
  },
  {
    id: "pdfcraft",
    name: "PdfCraft",
    tagline: "The open-source PDF workbench: read, organize, combine, split and secure",
    category: "PDF workbench",
    maturity: "alpha",
    platforms: EVERYWHERE,
    repo: "pdfcraft",
    roots: "automation",
    headless: false,
    // Seventeen tools instead of 217: the others are reached by its own tool_search then tool_call.
    extra: ["--compact"],
    readOn: "0.23.2",
  },
  {
    id: "effectcraft",
    name: "EffectCraft",
    tagline: "Open-source motion graphics and visual effects, built in pure Rust",
    category: "Motion graphics & VFX",
    maturity: "development",
    platforms: EVERYWHERE,
    repo: "effectcraft",
    roots: "automation",
    headless: true,
    extra: [],
    readOn: "0.27.0",
  },
  {
    id: "anicraft",
    name: "AniCraft",
    tagline: "Open-source 2D vector animation, built in pure Rust",
    category: "2D vector animation",
    maturity: "alpha",
    platforms: EVERYWHERE,
    repo: "anicraft",
    roots: "automation",
    headless: false,
    extra: [],
    readOn: "0.3.0",
  },
  {
    id: "designcraft",
    name: "DesignCraft",
    tagline: "Open-source page layout and publishing, rebuilt in pure Rust",
    category: "Page layout & publishing",
    maturity: "development",
    platforms: EVERYWHERE,
    repo: "designcraft",
    roots: "automation",
    headless: true,
    extra: [],
    readOn: "0.23.0",
  },
  {
    id: "figcraft",
    name: "FigCraft",
    tagline: "Open-source interface design and prototyping, rebuilt in pure Rust",
    category: "Interface design",
    maturity: "alpha",
    platforms: EVERYWHERE,
    repo: "figcraft",
    roots: "automation",
    headless: true,
    extra: [],
    readOn: "0.21.0",
  },
  {
    id: "texturecraft",
    name: "TextureCraft",
    tagline: "Open-source 3D texture painting, rebuilt in pure Rust",
    category: "3D texture painting",
    maturity: "development",
    platforms: EVERYWHERE,
    repo: "texturecraft",
    roots: "read-write",
    headless: true,
    extra: [],
    readOn: "0.7.4",
  },
  {
    id: "materialcraft",
    name: "MaterialCraft",
    tagline: "Open-source, node-based procedural materials, built in pure Rust",
    category: "Procedural materials",
    maturity: "development",
    platforms: EVERYWHERE,
    repo: "materialcraft",
    roots: "read-write",
    headless: true,
    extra: [],
    readOn: "0.5.0",
  },
  {
    id: "soundcraft",
    name: "SoundCraft",
    tagline: "Professional audio recording, editing and mixing in pure Rust",
    category: "Digital audio workstation",
    maturity: "development",
    platforms: EVERYWHERE,
    repo: "soundcraft",
    roots: "automation",
    headless: false,
    extra: [],
    readOn: "0.21.0",
  },
  {
    id: "wordcraft",
    name: "WordCraft",
    tagline: "Fast, open-source word processing, rebuilt in pure Rust",
    category: "Word processing",
    maturity: "development",
    platforms: EVERYWHERE,
    repo: "wordcraft",
    roots: "automation",
    headless: true,
    extra: [],
    readOn: "0.22.0",
  },
  {
    id: "deckcraft",
    name: "DeckCraft",
    tagline: "Build and deliver dynamic slide presentations, in pure Rust",
    category: "Presentations & slide shows",
    maturity: "development",
    platforms: EVERYWHERE,
    repo: "deckcraft",
    roots: "automation",
    headless: true,
    extra: [],
    readOn: "0.21.0",
  },
  {
    id: "cadcraft",
    name: "CADCraft",
    tagline: "Fast, open-source computer-aided design and drafting in pure Rust",
    category: "Computer-aided design & drafting",
    maturity: "development",
    platforms: EVERYWHERE,
    repo: "cadcraft",
    roots: "automation",
    headless: true,
    extra: [],
    readOn: "0.22.1",
  },
  {
    id: "stencilcraft",
    name: "StencilCraft",
    tagline: "Open-source stencil and cut-preparation studio for laser, vinyl and blade cutters",
    category: "Stencil & cut preparation",
    maturity: "development",
    platforms: THREE,
    repo: "stencilcraft",
    roots: "none",
    headless: false,
    extra: [],
    readOn: "0.1.1",
  },
  {
    id: "gridcraft",
    name: "GridCraft",
    tagline: "Fast, open-source spreadsheets and data analysis, rebuilt in pure Rust",
    category: "Spreadsheets & data analysis",
    maturity: "development",
    platforms: EVERYWHERE,
    repo: "gridcraft",
    roots: "none",
    headless: false,
    extra: [],
    readOn: "0.20.0",
  },
  {
    id: "craft-anything",
    name: "Craft Anything",
    tagline: "Explore how software works and build your own version",
    category: "Software exploration & creation",
    maturity: "alpha",
    platforms: EVERYWHERE,
    repo: "craft-anything",
    roots: "none",
    headless: false,
    // Its tools that act on the machine, the web and the capture are off by its own flag.
    extra: ["--restricted"],
    readOn: "0.7.0",
  },
];

export const CRAFT_APP_IDS: readonly string[] = CRAFT_APPS.map((app) => app.id);

const CRAFT_BY_ID: ReadonlyMap<string, CraftApp> = new Map(CRAFT_APPS.map((app) => [app.id, app]));

/** The application of an id of the catalog, or null: an id is exact, in lower case. */
export function craftApp(id: string): CraftApp | null {
  return CRAFT_BY_ID.get(id) ?? null;
}

export function craftHelperName(id: string): string {
  return `${id}-cli`;
}

export function craftBundleId(id: string): string {
  return `ai.storyteller.${id}`;
}

/** The name of its bundle in `/Applications`: `PhotoCraft.app`, `Craft Anything.app`. */
export function craftAppBundle(id: string): string {
  const app = craftApp(id);
  return app ? `${app.name}.app` : `${id}.app`;
}

export function craftPageUrl(id: string): string {
  return `https://getartcraft.com/apps/${id}`;
}

export function craftReleasesUrl(id: string): string {
  return `https://github.com/storytold/${id}/releases`;
}

/**
 * The arguments that start the helper of an app: always headless when it can be, always in a
 * folder when it has one, never a bridge to an open window. The caller gives the folder for
 * working directory of the process.
 */
export function craftMcpArgs(app: CraftApp, root: string): string[] {
  const args = ["mcp", ...app.extra];
  if (app.headless) args.push("--headless");
  if (app.roots === "automation") args.push("--automation-read-root", root, "--automation-write-root", root);
  if (app.roots === "read-write") args.push("--read-root", root, "--write-root", root);
  return args;
}

/** The same by id: an id outside the catalog gives nothing. */
export function craftMcpArgsFor(id: string, root: string): string[] {
  const app = craftApp(id);
  return app ? craftMcpArgs(app, root) : [];
}

export const ARTCRAFT_LIST_APPS = "artcraft_list_apps";
export const ARTCRAFT_FIND_TOOLS = "artcraft_find_tools";
export const ARTCRAFT_DESCRIBE_TOOL = "artcraft_describe_tool";
export const ARTCRAFT_CALL_TOOL = "artcraft_call_tool";

/** True for one of the four tools of discovery the chat of the assistant receives. */
export function isArtCraftTool(toolName: string): boolean {
  return (
    toolName === ARTCRAFT_LIST_APPS ||
    toolName === ARTCRAFT_FIND_TOOLS ||
    toolName === ARTCRAFT_DESCRIBE_TOOL ||
    toolName === ARTCRAFT_CALL_TOOL
  );
}

/** The home of the owner when the runtime has one: the daemon does, a browser does not. */
function craftHome(): string {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return env?.HOME ?? "";
}

/** `~` and `~/...` against the home; anything else as it is. */
export function craftExpandHome(path: string, home: string = craftHome()): string {
  if (home && path === "~") return home;
  if (home && path.startsWith("~/")) return `${home}/${path.slice(2)}`;
  return path;
}

/** A path without its slashes in excess, its `.` and the parts a `..` takes back. */
export function craftNormalizePath(path: string): string {
  const absolute = path.startsWith("/");
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length > 0 && parts[parts.length - 1] !== "..") parts.pop();
      else if (!absolute) parts.push("..");
      continue;
    }
    parts.push(part);
  }
  return `${absolute ? "/" : ""}${parts.join("/")}`;
}

/** A path as the helper reads it: `~` against the home, a relative path against the folder of the call. */
export function craftResolvePath(root: string, path: string, home: string): string {
  const expanded = craftExpandHome(path, home);
  return craftNormalizePath(expanded.startsWith("/") ? expanded : `${root}/${expanded}`);
}

/** True when a path is the folder itself or lies inside it. */
export function craftPathInside(root: string, path: string): boolean {
  const base = root.length > 1 && root.endsWith("/") ? root.slice(0, -1) : root;
  return path === base || path.startsWith(`${base}/`);
}

/** The names of the arguments whose value is a path. */
export const CRAFT_PATH_KEYS: readonly string[] = [
  "path",
  "file",
  "out",
  "dir",
  "directory",
  "source",
  "folder",
  "output",
  "src",
  "destination",
  "out_dir",
  "output_dir",
  "input_dir",
  "image",
  "font_path",
];
/** And the names that end by one of these. */
export const CRAFT_PATH_SUFFIXES: readonly string[] = ["_path", "_file", "_dir", "_directory"];

const PATH_WALK_DEPTH = 12;
const CRAFT_PATH_MAX_CHARS = 4096;

/**
 * The names under which a value is a path only when it reads as one: these also name a choice
 * (`source: "url"`, `image: "selected"`, `output: "png"`).
 */
const CRAFT_PATH_WEAK_KEYS: ReadonlySet<string> = new Set(["source", "output", "image", "src", "destination"]);

/** The name of the paths a key of the arguments carries, in its singular form; null when it carries none. */
function pathKeyOf(name: string): string | null {
  const key = name.toLowerCase();
  if (CRAFT_PATH_KEYS.includes(key)) return key;
  if (CRAFT_PATH_SUFFIXES.some((suffix) => key.endsWith(suffix))) return "path";
  // A list under a plural: paths, files, sources, images, directories.
  const candidates = [key.replace(/s$/, ""), key.replace(/ies$/, "y"), key.replace(/es$/, "")];
  return candidates.find((candidate) => CRAFT_PATH_KEYS.includes(candidate)) ?? null;
}

/** Whether a value under a name that carries a path reads as a path. */
function readsAsPath(key: string | null, value: string): boolean {
  if (key === null) return false;
  if (!CRAFT_PATH_WEAK_KEYS.has(key)) return true;
  return value.includes("/") || value.startsWith("~") || /\.[A-Za-z0-9]{1,8}$/.test(value);
}

/**
 * Walks the arguments and hands every value that reads as a path to `visit`, which answers what
 * stands in its place. The arguments are never changed in place.
 */
function walkPathValues(args: unknown, visit: (value: string) => string): unknown {
  const walk = (node: unknown, key: string | null, depth: number): unknown => {
    if (typeof node === "string") {
      if (key === null || node.length === 0 || node.length > CRAFT_PATH_MAX_CHARS || !readsAsPath(key, node)) return node;
      return visit(node);
    }
    if (Array.isArray(node)) return node.map((item) => walk(item, key, depth + 1));
    if (typeof node !== "object" || node === null || depth > PATH_WALK_DEPTH) return node;
    const out: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(node as Record<string, unknown>)) {
      out[name] = walk(value, pathKeyOf(name), depth + 1);
    }
    return out;
  };
  return walk(args, null, 0);
}

/**
 * The path as it stands on the disk: its longest part that exists is resolved through the
 * links of the disk (`/var` gives `/private/var` on macOS), the rest is appended.
 */
export function craftRealPath(candidate: string, realPath: (p: string) => string): string {
  let current = candidate;
  const tail: string[] = [];
  for (let depth = 0; depth < 64; depth += 1) {
    let real = current;
    try {
      real = realPath(current);
    } catch {
      real = current;
    }
    if (real !== current) {
      return tail.length > 0 ? craftNormalizePath(`${real}/${tail.join("/")}`) : craftNormalizePath(real);
    }
    const slash = current.lastIndexOf("/");
    if (slash <= 0) return candidate;
    tail.unshift(current.slice(slash + 1));
    current = slash === 1 ? "/" : current.slice(0, slash);
  }
  return candidate;
}

/**
 * The values of the arguments that are paths outside the folder of a call, as they were given.
 * A net for the five apps that confine nothing, and not a wall: a tool that takes a path under
 * another name passes. `realPath` (the daemon gives it) follows the links of the disk.
 */
export function craftPathsOutsideRoot(
  args: unknown,
  root: string,
  home: string,
  realPath?: (p: string) => string,
): string[] {
  const base = craftNormalizePath(root);
  const realBase = realPath ? craftRealPath(base, realPath) : base;
  const outside: string[] = [];
  walkPathValues(args, (value) => {
    const resolved = craftResolvePath(base, value, home);
    const real = realPath ? craftRealPath(resolved, realPath) : resolved;
    if (!craftPathInside(realBase, real) && !outside.includes(value)) outside.push(value);
    return value;
  });
  return outside;
}

/**
 * The arguments of a call with every path made absolute against the folder of the call. A
 * helper is started without a working directory of its own, so a relative path must never
 * reach it: `out.png` leaves as `/the/folder/out.png`. What is not a path travels as written.
 */
export function craftAbsoluteArgs<T>(args: T, root: string, home: string): T {
  const base = craftNormalizePath(root);
  return walkPathValues(args, (value) => craftResolvePath(base, value, home)) as T;
}

/**
 * True when the schema of a tool declares an argument whose name surely carries a path: a tool
 * that takes one may write a file there, whatever its name reads like. A name that also names a
 * choice (`output: "png"`) says nothing here: the call itself is read, by `craftCarriesPath`.
 */
export function craftSchemaTakesPath(inputSchema: unknown): boolean {
  if (!inputSchema || typeof inputSchema !== "object" || Array.isArray(inputSchema)) return false;
  const properties = (inputSchema as Record<string, unknown>).properties;
  if (!properties || typeof properties !== "object" || Array.isArray(properties)) return false;
  return Object.keys(properties).some((name) => {
    const key = pathKeyOf(name);
    return key !== null && !CRAFT_PATH_WEAK_KEYS.has(key);
  });
}

/** True when an argument of a call carries a value that reads as a path, at any depth. */
export function craftCarriesPath(args: unknown): boolean {
  let carried = false;
  walkPathValues(args, (value) => {
    carried = true;
    return value;
  });
  return carried;
}

export const CRAFT_ROOTS_MAX = 12;
export const CRAFT_FOR_AGENTS_MAX = 5;
/** A helper that lists more tools than this does not ride with a session of the built-in agent: the chat alone reaches it. */
export const CRAFT_SESSION_TOOL_MAX = 80;

/** One absolute folder, `~` expanded, or null. */
function craftAbsoluteFolder(value: unknown, home: string): string | null {
  if (typeof value !== "string") return null;
  const path = craftNormalizePath(craftExpandHome(value.trim(), home));
  if (!path.startsWith("/") || path === "/" || path.length > CRAFT_PATH_MAX_CHARS) return null;
  return path;
}

/** The folders the apps may read and write: absolute, distinct, twelve at most. */
export function normalizeCraftRootsSetting(value: unknown, home: string = craftHome()): string[] {
  if (!Array.isArray(value)) return [];
  const kept: string[] = [];
  for (const entry of value) {
    const path = craftAbsoluteFolder(entry, home);
    if (path && !kept.includes(path)) kept.push(path);
    if (kept.length >= CRAFT_ROOTS_MAX) break;
  }
  return kept;
}

/** A helper the owner placed elsewhere, by the id of the catalog alone. */
export function normalizeCraftCliPathsSetting(value: unknown, home: string = craftHome()): Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const kept: Record<string, string> = {};
  for (const [id, path] of Object.entries(value as Record<string, unknown>)) {
    if (!craftApp(id)) continue;
    const absolute = craftAbsoluteFolder(path, home);
    if (absolute) kept[id] = absolute;
  }
  return kept;
}

/** The apps lent to the sessions of the built-in agent: ids of the catalog, distinct, five at most. */
export function normalizeCraftForAgentsSetting(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const kept: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string" || !craftApp(entry) || kept.includes(entry)) continue;
    kept.push(entry);
    if (kept.length >= CRAFT_FOR_AGENTS_MAX) break;
  }
  return kept;
}

/** What ThinnyTT says on the card that asks before a tool of a Craft app that modifies. */
export const ARTCRAFT_GATE_TEXT =
  "ThinnyTT asks before each ArtCraft tool that modifies (Settings, Plugins, ArtCraft)";
/** The same for a tool the helper itself says destroys data: not the same yes to give. */
export const ARTCRAFT_DESTRUCTIVE_TEXT =
  "ThinnyTT asks before each ArtCraft tool that destroys data (Settings, Plugins, ArtCraft)";

/** What a waiting call of a Craft app carries: the owner says yes to exactly this, and no less. */
export interface PendingArtCraftCall {
  /** The id of the app, when it is one of the catalog. */
  app: string | null;
  tool: string | null;
  /** The folder of the call, when the assistant named one. Null: the folder chosen by the daemon. */
  root: string | null;
  /** The input of the tool, as it will be sent. */
  input: unknown;
}

/** Where an app stands on this Mac. */
export type CraftAppState = "missing" | "app_only" | "found" | "ready" | "failed";

/** Why an install of a helper stopped. The console says each in its own words, then the cause. */
export type CraftInstallCode =
  | "not_macos"
  | "no_archive"
  | "no_checksum"
  | "checksum_mismatch"
  | "download_failed"
  | "bad_host"
  | "bad_shape"
  | "too_big"
  | "too_long"
  | "bad_archive"
  | "helper_missing";

/** An install of a helper in flight, failed a moment ago, or just finished. */
export type CraftInstallProgress =
  | { phase: "resolve" | "download" | "verify" | "extract" | "check"; received: number; total: number | null }
  | { phase: "failed"; code: CraftInstallCode; error: string }
  | { phase: "done"; version: string | null };

export type CraftHelperSource = "owner" | "installed" | "bundle" | "tools" | "path";

export interface CraftAppStatus {
  id: string;
  name: string;
  category: string;
  state: CraftAppState;
  /** The path of the helper found, when one stands. */
  helper: string | null;
  helperSource: CraftHelperSource | null;
  /** True when the helper found stands in the folder ThinnyTT installed. */
  installed: boolean;
  /** The path of the bundle in `/Applications`, when it stands. */
  bundle: string | null;
  version: string | null;
  /** The count of tools, once a handshake answered. */
  tools: number | null;
  /** The cause of a failure or of a refusal to install, in French. Null otherwise. */
  error: string | null;
  page: string;
  install: CraftInstallProgress | null;
}

export interface CraftStatus {
  /** False when the installer has no archive for this platform: the detection stays. */
  supported: boolean;
  roots: string[];
  forAgents: string[];
  mutatingAllowed: boolean;
  defaultRoot: string;
  readyCount: number;
  apps: CraftAppStatus[];
}
