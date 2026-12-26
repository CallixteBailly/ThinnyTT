import { describe, expect, test } from "bun:test";
import {
  ARTCRAFT_CALL_TOOL,
  ARTCRAFT_DESCRIBE_TOOL,
  ARTCRAFT_DESTRUCTIVE_TEXT,
  ARTCRAFT_FIND_TOOLS,
  ARTCRAFT_GATE_TEXT,
  ARTCRAFT_LIST_APPS,
  CRAFT_APPS,
  CRAFT_FOR_AGENTS_MAX,
  CRAFT_PATH_KEYS,
  CRAFT_PATH_SUFFIXES,
  CRAFT_ROOTS_MAX,
  DEFAULT_SETTINGS,
  craftApp,
  craftAppBundle,
  craftAbsoluteArgs,
  craftBundleId,
  craftCarriesPath,
  craftSchemaTakesPath,
  craftHelperName,
  craftMcpArgs,
  craftMcpArgsFor,
  craftPageUrl,
  craftPathsOutsideRoot,
  craftReleasesUrl,
  normalizeCraftCliPathsSetting,
  normalizeCraftForAgentsSetting,
  normalizeCraftRootsSetting,
  normalizeSettings,
  settingsPatchRefusal,
  withoutEmoji,
} from "../src/index";

/** The eighteen applications in the order of the site getartcraft.com. */
const SITE_ORDER = [
  "PhotoCraft",
  "VectorCraft",
  "FilmCraft",
  "LightCraft",
  "PdfCraft",
  "EffectCraft",
  "AniCraft",
  "DesignCraft",
  "FigCraft",
  "TextureCraft",
  "MaterialCraft",
  "SoundCraft",
  "WordCraft",
  "DeckCraft",
  "CADCraft",
  "StencilCraft",
  "GridCraft",
  "Craft Anything",
];

const ROOT = "/Users/owner/Documents/projet";
const HOME = "/Users/owner";

describe("the catalog of the Craft apps", () => {
  test("holds the eighteen applications, in the order of the site", () => {
    expect(CRAFT_APPS.map((app) => app.name)).toEqual(SITE_ORDER);
  });

  test("gives each row an id, a repository, a category, a maturity and the version its flags were read on", () => {
    const ids = new Set<string>();
    for (const app of CRAFT_APPS) {
      expect(app.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(ids.has(app.id)).toBe(false);
      ids.add(app.id);
      expect(app.repo).toBe(app.id);
      expect(app.category.length).toBeGreaterThan(3);
      expect(["alpha", "development"]).toContain(app.maturity);
      expect(app.platforms.length).toBeGreaterThan(0);
      expect(app.readOn).toMatch(/^\d+\.\d+\.\d+$/);
      expect(app.tagline.length).toBeGreaterThan(10);
    }
    expect(craftApp("photocraft")?.name).toBe("PhotoCraft");
    expect(craftApp("craft-anything")?.name).toBe("Craft Anything");
    expect(craftApp("photoshop")).toBeNull();
    expect(craftApp("PhotoCraft")).toBeNull();
  });

  test("carries no em dash and no pictograph", () => {
    for (const app of CRAFT_APPS) {
      const words = [app.id, app.name, app.tagline, app.category, app.repo, ...app.platforms, ...app.extra];
      for (const word of words) {
        expect(word.includes("\u2014")).toBe(false);
        expect(withoutEmoji(word)).toBe(word);
      }
    }
    for (const text of [ARTCRAFT_GATE_TEXT, ARTCRAFT_DESTRUCTIVE_TEXT]) {
      expect(text.includes("\u2014")).toBe(false);
    }
  });

  test("derives the helper, the bundle and the pages from the id", () => {
    expect(craftHelperName("photocraft")).toBe("photocraft-cli");
    expect(craftHelperName("craft-anything")).toBe("craft-anything-cli");
    expect(craftBundleId("photocraft")).toBe("ai.storyteller.photocraft");
    expect(craftBundleId("craft-anything")).toBe("ai.storyteller.craft-anything");
    expect(craftAppBundle("photocraft")).toBe("PhotoCraft.app");
    expect(craftAppBundle("cadcraft")).toBe("CADCraft.app");
    expect(craftAppBundle("craft-anything")).toBe("Craft Anything.app");
    expect(craftPageUrl("pdfcraft")).toBe("https://getartcraft.com/apps/pdfcraft");
    expect(craftReleasesUrl("pdfcraft")).toBe("https://github.com/storytold/pdfcraft/releases");
  });
});

describe("the flags of mcp, as measured on the real helpers", () => {
  const R = ROOT;

  test("the eight apps of the automation roots start headless with the folder twice", () => {
    for (const id of ["photocraft", "vectorcraft", "effectcraft", "designcraft", "figcraft", "wordcraft", "deckcraft", "cadcraft"]) {
      expect(craftMcpArgsFor(id, R)).toEqual(["mcp", "--headless", "--automation-read-root", R, "--automation-write-root", R]);
    }
  });

  test("PdfCraft starts compact and without --headless; AniCraft and SoundCraft keep their roots alone", () => {
    expect(craftMcpArgsFor("pdfcraft", R)).toEqual(["mcp", "--compact", "--automation-read-root", R, "--automation-write-root", R]);
    for (const id of ["anicraft", "soundcraft"]) {
      expect(craftMcpArgsFor(id, R)).toEqual(["mcp", "--automation-read-root", R, "--automation-write-root", R]);
    }
  });

  test("TextureCraft and MaterialCraft take --read-root and --write-root", () => {
    for (const id of ["texturecraft", "materialcraft"]) {
      expect(craftMcpArgsFor(id, R)).toEqual(["mcp", "--headless", "--read-root", R, "--write-root", R]);
    }
  });

  test("LightCraft is headless without a folder; FilmCraft, StencilCraft and GridCraft take mcp alone", () => {
    expect(craftMcpArgsFor("lightcraft", R)).toEqual(["mcp", "--headless"]);
    for (const id of ["filmcraft", "stencilcraft", "gridcraft"]) {
      expect(craftMcpArgsFor(id, R)).toEqual(["mcp"]);
    }
  });

  test("Craft Anything starts restricted, never with --allow-run", () => {
    const args = craftMcpArgsFor("craft-anything", R);
    expect(args).toEqual(["mcp", "--restricted"]);
    expect(args.some((arg) => arg.startsWith("--allow"))).toBe(false);
  });

  test("never gives a bridge flag, and an id unknown gives nothing", () => {
    for (const app of CRAFT_APPS) {
      const args = craftMcpArgs(app, R);
      for (const refused of ["--when-closed", "--connect", "--bridge", "--attach", "--control"]) {
        expect(args).not.toContain(refused);
      }
    }
    expect(craftMcpArgsFor("nope", R)).toEqual([]);
    expect(craftMcpArgsFor("PhotoCraft", R)).toEqual([]);
  });
});

describe("the guard on the paths of a call", () => {
  test("knows the names that carry a path and the suffixes", () => {
    for (const key of ["path", "file", "out", "dir", "directory", "source", "folder", "output", "src", "destination", "out_dir", "output_dir", "input_dir", "image", "font_path"]) {
      expect(CRAFT_PATH_KEYS).toContain(key);
    }
    expect(CRAFT_PATH_SUFFIXES).toEqual(["_path", "_file", "_dir", "_directory"]);
  });

  test("refuses a path outside the folder under each name, whatever its case", () => {
    for (const key of CRAFT_PATH_KEYS) {
      expect(craftPathsOutsideRoot({ [key]: "/etc/hosts" }, ROOT, HOME)).toEqual(["/etc/hosts"]);
    }
    expect(craftPathsOutsideRoot({ PATH: "/etc/hosts" }, ROOT, HOME)).toEqual(["/etc/hosts"]);
  });

  test("refuses under a suffix, a list, and at depth", () => {
    expect(craftPathsOutsideRoot({ mask_path: "/tmp/a.png" }, ROOT, HOME)).toEqual(["/tmp/a.png"]);
    expect(craftPathsOutsideRoot({ font_file: "~/elsewhere/font.ttf" }, ROOT, HOME)).toEqual(["~/elsewhere/font.ttf"]);
    expect(craftPathsOutsideRoot({ paths: "kept" }, ROOT, HOME)).toEqual([]);
    expect(craftPathsOutsideRoot({ sources: ["/a.png", "inside.png", "/b.png"] }, ROOT, HOME)).toEqual(["/a.png", "/b.png"]);
    expect(craftPathsOutsideRoot({ layer: { effects: { third: { output_dir: "/tmp" } } } }, ROOT, HOME)).toEqual(["/tmp"]);
  });

  test("resolves ~ against the home and a relative path against the folder of the call", () => {
    expect(craftPathsOutsideRoot({ path: "~/.ssh/id_ed25519" }, ROOT, HOME)).toEqual(["~/.ssh/id_ed25519"]);
    expect(craftPathsOutsideRoot({ path: "../out/x.png" }, ROOT, HOME)).toEqual(["../out/x.png"]);
    expect(craftPathsOutsideRoot({ path: "../../.." }, ROOT, HOME)).toEqual(["../../.."]);
  });

  test("keeps what is inside the folder, and ignores what is not text", () => {
    expect(craftPathsOutsideRoot({ path: "inside.png" }, ROOT, HOME)).toEqual([]);
    expect(craftPathsOutsideRoot({ path: "sub/../../projet/a.png" }, ROOT, HOME)).toEqual([]);
    expect(craftPathsOutsideRoot({ path: `${ROOT}/sub/a.png` }, ROOT, HOME)).toEqual([]);
    expect(craftPathsOutsideRoot({ path: 7, file: null, dir: true, out: { nested: 3 } }, ROOT, HOME)).toEqual([]);
    expect(craftPathsOutsideRoot("a string", ROOT, HOME)).toEqual([]);
    expect(craftPathsOutsideRoot([{ file: "/tmp/x" }, "text"], ROOT, HOME)).toEqual(["/tmp/x"]);
  });

  test("follows a link of the folder that lands elsewhere when a resolver is given", () => {
    const real = (p: string): string => (p.endsWith("/link") ? "/private/elsewhere" : p);
    expect(craftPathsOutsideRoot({ path: "link/secret.txt" }, ROOT, HOME, real)).toEqual(["link/secret.txt"]);
    expect(craftPathsOutsideRoot({ path: "sub/a.png" }, ROOT, HOME, real)).toEqual([]);
  });
});

describe("the paths of a call made absolute before they leave", () => {
  test("resolves a relative path and ~ against the folder and the home", () => {
    expect(craftAbsoluteArgs({ path: "out.png", nested: { file: "~/Images/a.jpg" }, files: ["b.png", "/abs/c.png"] }, ROOT, HOME)).toEqual({
      path: `${ROOT}/out.png`,
      nested: { file: `${HOME}/Images/a.jpg` },
      files: [`${ROOT}/b.png`, "/abs/c.png"],
    });
  });

  test("leaves a choice alone under a name that also names one, and keeps what is not a path", () => {
    expect(craftAbsoluteArgs({ source: "url", image: "selected", output: "png", name: "out.png" }, ROOT, HOME)).toEqual({
      source: "url",
      image: "selected",
      output: "png",
      name: "out.png",
    });
    expect(craftAbsoluteArgs({ source: "dir/a.png", output: "sheet.pdf", image: "~/x.png" }, ROOT, HOME)).toEqual({
      source: `${ROOT}/dir/a.png`,
      output: `${ROOT}/sheet.pdf`,
      image: `${HOME}/x.png`,
    });
  });

  test("never changes the arguments it was given", () => {
    const args = { path: "a.png" };
    craftAbsoluteArgs(args, ROOT, HOME);
    expect(args).toEqual({ path: "a.png" });
  });
});

describe("a tool that may write a file", () => {
  test("is one whose schema declares an argument whose name carries a path", () => {
    expect(craftSchemaTakesPath({ type: "object", properties: { path: { type: "string" } } })).toBe(true);
    expect(craftSchemaTakesPath({ type: "object", properties: { window: { type: "number" }, out_file: { type: "string" } } })).toBe(true);
    // A name that also names a choice says nothing on its own, and a path nested deeper is not seen.
    expect(craftSchemaTakesPath({ type: "object", properties: { output: { type: "string" }, image: { type: "string" } } })).toBe(false);
    expect(craftSchemaTakesPath({ type: "object", properties: { steps: { type: "array", items: { type: "object", properties: { path: {} } } } } })).toBe(false);
    expect(craftSchemaTakesPath({ type: "object", properties: { width: { type: "number" } } })).toBe(false);
    for (const empty of [undefined, null, "path", {}, { properties: [] }, { properties: "path" }]) expect(craftSchemaTakesPath(empty)).toBe(false);
  });

  test("is one whose call carries a value that reads as a path", () => {
    expect(craftCarriesPath({ path: "a.png" })).toBe(true);
    expect(craftCarriesPath({ nested: [{ out: "~/elsewhere" }] })).toBe(true);
    // A choice is not a path until it reads as one.
    expect(craftCarriesPath({ output: "png", source: "url" })).toBe(false);
    expect(craftCarriesPath({ output: "out/main.png" })).toBe(true);
    expect(craftCarriesPath({ path: 4, other: "a.png" })).toBe(false);
    for (const empty of [undefined, null, "a.png", 4, []]) expect(craftCarriesPath(empty)).toBe(false);
  });
});

describe("the settings of ArtCraft as they are kept", () => {
  test("are empty and off by default", () => {
    expect(DEFAULT_SETTINGS.artcraftRoots).toEqual([]);
    expect(DEFAULT_SETTINGS.artcraftCliPaths).toEqual({});
    expect(DEFAULT_SETTINGS.artcraftForAgents).toEqual([]);
    expect(DEFAULT_SETTINGS.artcraftMutatingAllowed).toBe(false);
  });

  test("keeps the folders absolute, ~ expanded, distinct, twelve at most", () => {
    expect(normalizeCraftRootsSetting(["/Users/owner/Images", "~/Projets", "/Users/owner/Images", "relative", "/", "", 7, null], HOME)).toEqual([
      "/Users/owner/Images",
      `${HOME}/Projets`,
    ]);
    const many = Array.from({ length: 15 }, (_, index) => `/folders/${index}`);
    expect(normalizeCraftRootsSetting(many)).toHaveLength(CRAFT_ROOTS_MAX);
    expect(CRAFT_ROOTS_MAX).toBe(12);
    expect(normalizeCraftRootsSetting("x")).toEqual([]);
    expect(normalizeCraftRootsSetting(undefined)).toEqual([]);
  });

  test("keeps a path of a helper by the id of the catalog alone, absolute", () => {
    expect(
      normalizeCraftCliPathsSetting({ photocraft: "~/Tools/photocraft-cli", nope: "/bin/x", pdfcraft: "relative", vectorcraft: 3 }, HOME),
    ).toEqual({
      photocraft: `${HOME}/Tools/photocraft-cli`,
    });
    expect(normalizeCraftCliPathsSetting(["/bin/x"], HOME)).toEqual({});
    expect(normalizeCraftCliPathsSetting(null, HOME)).toEqual({});
  });

  test("keeps the apps lent to the sessions by their id, distinct, five at most", () => {
    expect(normalizeCraftForAgentsSetting(["photocraft", "photocraft", "pdfcraft", "Photoshop", "", 4])).toEqual(["photocraft", "pdfcraft"]);
    const many = CRAFT_APPS.map((app) => app.id);
    expect(normalizeCraftForAgentsSetting(many)).toHaveLength(CRAFT_FOR_AGENTS_MAX);
    expect(CRAFT_FOR_AGENTS_MAX).toBe(5);
    expect(normalizeCraftForAgentsSetting("photocraft")).toEqual([]);
  });

  test("normalizes a raw row and keeps a patch of the wrong kind out", () => {
    const settings = normalizeSettings({
      artcraftRoots: ["/a", "/a", "b"],
      artcraftCliPaths: { photocraft: "/opt/photocraft-cli", x: "/bin/sh" },
      artcraftForAgents: ["photocraft", "nope"],
      artcraftMutatingAllowed: true,
    });
    expect(settings.artcraftRoots).toEqual(["/a"]);
    expect(settings.artcraftCliPaths).toEqual({ photocraft: "/opt/photocraft-cli" });
    expect(settings.artcraftForAgents).toEqual(["photocraft"]);
    expect(settings.artcraftMutatingAllowed).toBe(true);
    expect(normalizeSettings({}).artcraftMutatingAllowed).toBe(false);

    expect(settingsPatchRefusal({ artcraftRoots: "/a" })).toBe("artcraftRoots must be a list");
    expect(settingsPatchRefusal({ artcraftCliPaths: [] })).toBe("artcraftCliPaths must be an object");
    expect(settingsPatchRefusal({ artcraftForAgents: "photocraft" })).toBe("artcraftForAgents must be a list");
    expect(settingsPatchRefusal({ artcraftMutatingAllowed: "yes" })).toBe("artcraftMutatingAllowed must be a boolean");
    expect(settingsPatchRefusal({ artcraftRoots: [], artcraftCliPaths: {}, artcraftForAgents: [], artcraftMutatingAllowed: true })).toBeNull();
  });

  test("names its four tools and its two sentences of gate", () => {
    expect([ARTCRAFT_LIST_APPS, ARTCRAFT_FIND_TOOLS, ARTCRAFT_DESCRIBE_TOOL, ARTCRAFT_CALL_TOOL]).toEqual([
      "artcraft_list_apps",
      "artcraft_find_tools",
      "artcraft_describe_tool",
      "artcraft_call_tool",
    ]);
    expect(ARTCRAFT_GATE_TEXT).toContain("ArtCraft tool that modifies");
    expect(ARTCRAFT_DESTRUCTIVE_TEXT).toContain("ArtCraft tool that destroys data");
  });
});
