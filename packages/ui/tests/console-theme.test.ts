import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { consoleThemeMode, DEFAULT_SETTINGS, type ConsoleTheme, type ThinnySettings } from "@thinnytt/shared";
import {
  APPEARANCE_STORAGE_KEY,
  CONSOLE_THEME_LIST,
  SCHEMES,
  SHELL_TOKENS,
  SYSTEM_APPEARANCE_EVENT,
  appearanceOf,
  cacheAppearance,
  consoleThemeVersion,
  installSystemAppearanceBridge,
  publishConsoleTheme,
  resolveConsoleTheme,
  subscribeConsoleTheme,
  systemPrefersDark,
  type AppearanceChoice,
} from "../src/theme";
import { consoleThemeName } from "../src/themeNames";

/**
 * The theme of the console: which theme the settings paint the page with, how the page is painted
 * and how the shell is told, and the script that paints the page before its first render.
 */

const uiRoot = new URL("..", import.meta.url).pathname;
const read = (relative: string) => readFileSync(join(uiRoot, relative), "utf8");

const settings = (patch: Partial<ThinnySettings>): ThinnySettings => ({ ...DEFAULT_SETTINGS, ...patch });

describe("The theme the console is painted with", () => {
  const choice = appearanceOf(settings({ themeLight: "sepia", themeDark: "night" }));

  test("follows the scheme, and lets the Mac decide when the scheme is automatic", () => {
    expect(choice).toEqual({ scheme: "auto", light: "sepia", dark: "night" });
    expect(resolveConsoleTheme(choice, true)).toEqual({ theme: "night", mode: "dark" });
    expect(resolveConsoleTheme(choice, false)).toEqual({ theme: "sepia", mode: "light" });
    expect(resolveConsoleTheme({ ...choice, scheme: "light" }, true)).toEqual({ theme: "sepia", mode: "light" });
    expect(resolveConsoleTheme({ ...choice, scheme: "dark" }, false)).toEqual({ theme: "night", mode: "dark" });
    expect(SCHEMES).toEqual(["auto", "light", "dark"]);
  });

  test("is one object per theme, so a reader tells a change by identity", () => {
    expect(resolveConsoleTheme(choice, true)).toBe(resolveConsoleTheme({ ...choice, light: "mint" }, true));
    expect(resolveConsoleTheme(choice, true)).not.toBe(resolveConsoleTheme(choice, false));
  });

  test("puts an unknown value back on the default of its appearance", () => {
    const unknown = { colorScheme: "sunset", themeLight: "night", themeDark: "sepia" } as unknown as Partial<ThinnySettings>;
    // A theme of the other appearance would paint the console against the wish of the reader.
    expect(appearanceOf(settings(unknown))).toEqual(appearanceOf(settings({})));
    const broken = { themeLight: "sunset", themeDark: 7 } as unknown as Partial<ThinnySettings>;
    expect(appearanceOf(settings(broken))).toEqual(appearanceOf(settings({})));
  });
});

describe("The themes of the console", () => {
  test("are nine: four for the light appearance and five for the dark, each once", () => {
    const ids = CONSOLE_THEME_LIST.map((info) => info.id);
    expect(ids).toHaveLength(9);
    expect(new Set(ids).size).toBe(ids.length);
    expect(CONSOLE_THEME_LIST.filter((info) => info.mode === "light").map((info) => info.id)).toEqual([
      "light",
      "sepia",
      "glacier",
      "mint",
    ]);
    expect(CONSOLE_THEME_LIST.filter((info) => info.mode === "dark").map((info) => info.id)).toEqual([
      "dark",
      "night",
      "slate",
      "forest",
      "plum",
    ]);
  });

  test("have a name in both languages, and never the same one twice", () => {
    for (const { id } of CONSOLE_THEME_LIST) {
      expect(consoleThemeName(id, "fr").trim().length, id + " in French").toBeGreaterThan(0);
      expect(consoleThemeName(id, "en").trim().length, id + " in English").toBeGreaterThan(0);
    }
    const french = CONSOLE_THEME_LIST.map((info) => consoleThemeName(info.id as ConsoleTheme, "fr"));
    expect(new Set(french).size).toBe(french.length);
    expect(consoleThemeName("sepia", "fr")).toBe("Sépia");
    expect(consoleThemeName("forest", "en")).toBe("Forest");
  });

  test("give the shell tokens the console declares", () => {
    // A token spelled another way would reach the shell empty, and the window would keep the
    // colour of the theme before.
    const declared = new Set<string>();
    for (const sheet of [read("src/console.css"), read("src/themes.css")]) {
      for (const match of sheet.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gm)) declared.add(match[1]!);
    }
    expect(SHELL_TOKENS.length).toBeGreaterThan(0);
    expect(new Set(SHELL_TOKENS).size).toBe(SHELL_TOKENS.length);
    for (const name of SHELL_TOKENS) expect(declared.has(name), name + " is declared").toBe(true);
    for (const name of ["--console-ground", "--console-text", "--signal-yellow", "--mark-yellow", "--signal-yellow-pale"]) {
      expect(SHELL_TOKENS).toContain(name);
    }
  });
});

interface Page {
  attributes: Record<string, string>;
  posted: Array<Record<string, unknown>>;
  stored: Record<string, string>;
  meta: { content: string };
  mediaDark: boolean;
  __THINNY_SYSTEM_DARK__?: boolean;
  __thinnySystemAppearance?: (dark: boolean) => void;
}

/** A page without a browser: it records what is set on it and what is posted to the shell. */
function fakePage(tokens: Record<string, string>): Page & Record<string, unknown> {
  const attributes: Record<string, string> = {};
  const posted: Array<Record<string, unknown>> = [];
  const stored: Record<string, string> = {};
  const meta = {
    content: "",
    setAttribute(_name: string, value: string) {
      meta.content = value;
    },
  };
  const listeners = new Map<string, () => void>();
  const page = {
    attributes,
    posted,
    stored,
    meta,
    mediaDark: false,
    localStorage: {
      setItem(key: string, value: string) {
        stored[key] = value;
      },
    },
    getComputedStyle: () => ({ getPropertyValue: (name: string) => tokens[name] ?? "" }),
    addEventListener: (type: string, listener: () => void) => {
      listeners.set(type, listener);
    },
    removeEventListener: (type: string) => {
      listeners.delete(type);
    },
    dispatchEvent: (event: { type: string }) => {
      listeners.get(event.type)?.();
      return true;
    },
    matchMedia: () => ({
      get matches() {
        return page.mediaDark;
      },
      addEventListener() {},
      removeEventListener() {},
    }),
    document: {
      documentElement: {
        setAttribute(name: string, value: string) {
          attributes[name] = value;
        },
        getAttribute(name: string) {
          return attributes[name] ?? null;
        },
      },
      querySelector: (selector: string) => (selector === 'meta[name="theme-color"]' ? meta : null),
    },
    webkit: {
      messageHandlers: { thinnyNative: { postMessage: (payload: Record<string, unknown>) => void posted.push(payload) } },
    },
  };
  return page;
}

const TOKENS: Record<string, string> = {
  "--console-ground": "#181e2a",
  "--console-text": "#eef1f7",
  "--signal-yellow": "#f2b705",
  "--mark-yellow": "#f2b705",
};

describe("Painting the page", () => {
  let page: Page & Record<string, unknown>;
  beforeEach(() => {
    page = fakePage(TOKENS);
    Object.assign(globalThis, { window: page, document: page.document });
  });
  afterEach(() => {
    for (const name of ["window", "document"]) Reflect.deleteProperty(globalThis, name);
  });

  test("sets the theme on the page element, the colour of the browser chrome, and tells the shell", () => {
    const choice = appearanceOf(settings({ colorScheme: "dark", themeDark: "night" }));
    publishConsoleTheme(resolveConsoleTheme(choice, false), choice);
    expect(page.attributes).toEqual({ "data-theme": "night", "data-theme-mode": "dark" });
    expect(page.meta.content).toBe("#181e2a");
    expect(page.posted).toHaveLength(1);
    expect(page.posted[0]).toMatchObject({
      action: "consoleTheme",
      theme: "night",
      mode: "dark",
      appearance: choice,
      tokens: { "--console-ground": "#181e2a", "--console-text": "#eef1f7", "--mark-yellow": "#f2b705" },
    });
    // The shell reads every token it paints with from the page, never a palette of its own.
    expect(Object.keys(page.posted[0]!.tokens as object).sort()).toEqual([...SHELL_TOKENS].sort());
  });

  test("leaves the colour of the browser chrome alone when the ground is not a plain colour", () => {
    page.getComputedStyle = () => ({ getPropertyValue: () => "" });
    publishConsoleTheme(resolveConsoleTheme(appearanceOf(settings({})), true));
    expect(page.attributes["data-theme"]).toBe("dark");
    expect(page.meta.content).toBe("");
    expect(page.posted[0]).toMatchObject({ tokens: { "--console-ground": "" } });
  });

  test("announces a change of theme once, and nothing when the same theme is painted again", () => {
    let changes = 0;
    const release = subscribeConsoleTheme(() => {
      changes += 1;
    });
    const before = consoleThemeVersion();
    const sepia = resolveConsoleTheme(appearanceOf(settings({ themeLight: "sepia" })), false);
    const night = resolveConsoleTheme(appearanceOf(settings({ themeDark: "night" })), true);
    publishConsoleTheme(sepia);
    publishConsoleTheme(sepia);
    expect(changes).toBe(1);
    publishConsoleTheme(night);
    expect(changes).toBe(2);
    expect(consoleThemeVersion()).toBe(before + 2);
    release();
    publishConsoleTheme(sepia);
    expect(changes).toBe(2);
  });

  test("keeps the appearance for the next start of the page, under the key its first paint reads", () => {
    const choice = appearanceOf(settings({ colorScheme: "light", themeLight: "glacier" }));
    cacheAppearance(choice);
    expect(page.stored[APPEARANCE_STORAGE_KEY]).toBe(JSON.stringify(choice));
    expect(read("index.html")).toContain('"' + APPEARANCE_STORAGE_KEY + '"');
  });

  test("follows the Mac when the shell says nothing, and the shell when it speaks", () => {
    page.mediaDark = false;
    expect(systemPrefersDark()).toBe(false);
    page.mediaDark = true;
    expect(systemPrefersDark()).toBe(true);
    page.__THINNY_SYSTEM_DARK__ = false;
    expect(systemPrefersDark()).toBe(false);
  });

  test("hears the shell when the look of the Mac changes under the page", () => {
    installSystemAppearanceBridge();
    let heard = 0;
    page.addEventListener(SYSTEM_APPEARANCE_EVENT, () => {
      heard += 1;
    });
    expect(page.__THINNY_SYSTEM_DARK__).toBeUndefined();
    page.__thinnySystemAppearance?.(true);
    expect(page.__THINNY_SYSTEM_DARK__).toBe(true);
    expect(heard).toBe(1);
    expect(systemPrefersDark()).toBe(true);
    page.__thinnySystemAppearance?.(false);
    expect(systemPrefersDark()).toBe(false);
    expect(heard).toBe(2);
  });
});

/** Runs the script index.html holds in its head on a page that records what it sets. */
function firstPaint(window: Record<string, unknown>): Record<string, string> {
  const source = read("index.html").match(/<script>\s*([\s\S]*?)<\/script>/)?.[1];
  expect(source, "index.html paints the theme before its first render").toBeDefined();
  const attributes: Record<string, string> = {};
  const document = {
    documentElement: {
      setAttribute(name: string, value: string) {
        attributes[name] = value;
      },
    },
  };
  new Function("window", "document", source!)(window, document);
  return attributes;
}

describe("The first paint of the page", () => {
  const choice: AppearanceChoice = { scheme: "auto", light: "sepia", dark: "night" };

  test("resolves the theme the way the page resolves it once its settings arrive", () => {
    const appearances: readonly AppearanceChoice[] = [
      { scheme: "auto", light: "light", dark: "dark" },
      { scheme: "auto", light: "glacier", dark: "plum" },
      { scheme: "light", light: "sepia", dark: "dark" },
      { scheme: "dark", light: "light", dark: "night" },
    ];
    for (const appearance of appearances) {
      for (const systemDark of [true, false]) {
        const painted = firstPaint({ __THINNY_APPEARANCE__: appearance, __THINNY_SYSTEM_DARK__: systemDark });
        const theme = resolveConsoleTheme(appearance, systemDark).theme;
        // The ground of the theme is written from its name, once and for all: what depends on it waits for nothing.
        expect(painted, JSON.stringify([appearance, systemDark])).toEqual({ "data-theme": theme, "data-theme-mode": consoleThemeMode(theme) });
      }
    }
  });

  test("asks the browser when the shell is absent: its storage, then the look of the Mac", () => {
    const browser = (stored: string | null, dark: boolean) => ({
      localStorage: { getItem: () => stored },
      matchMedia: () => ({ matches: dark }),
    });
    const kept = JSON.stringify({ ...choice, light: "glacier", dark: "plum" });
    expect(firstPaint(browser(kept, true))["data-theme"]).toBe("plum");
    expect(firstPaint(browser(JSON.stringify(choice), false))["data-theme"]).toBe("sepia");
  });

  test("leaves the page to its root, a dark theme, when nothing is known, or what is known is broken", () => {
    const browser = (stored: () => string | null) => ({
      localStorage: { getItem: stored },
      matchMedia: () => ({ matches: false }),
    });
    // No theme is named: the root paints. Its ground is said all the same, for what depends on it.
    const root = { "data-theme-mode": "dark" };
    expect(firstPaint(browser(() => null))).toEqual(root);
    expect(firstPaint(browser(() => "{not json"))).toEqual(root);
    expect(firstPaint(browser(() => { throw new Error("refused"); }))).toEqual(root);
    expect(firstPaint({ matchMedia: () => ({ matches: false }) })).toEqual(root);
    expect(firstPaint({ __THINNY_APPEARANCE__: { scheme: "auto", light: 4 }, __THINNY_SYSTEM_DARK__: true })).toEqual(root);
  });
});
