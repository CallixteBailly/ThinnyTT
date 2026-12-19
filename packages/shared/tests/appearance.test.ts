import { describe, expect, test } from "bun:test";
import {
  CONSOLE_THEMES,
  DEFAULT_SETTINGS,
  consoleThemeMode,
  normalizeColorScheme,
  normalizeConsoleTheme,
} from "../src/index";

describe("the appearance of the console", () => {
  test("follows the look of the Mac by default, with Sombre in the dark and Clair in the light", () => {
    expect(DEFAULT_SETTINGS.colorScheme).toBe("auto");
    expect(DEFAULT_SETTINGS.themeDark).toBe("dark");
    expect(DEFAULT_SETTINGS.themeLight).toBe("light");
  });

  test("knows nine themes: four light and five dark", () => {
    expect(CONSOLE_THEMES).toHaveLength(9);
    expect(new Set(CONSOLE_THEMES).size).toBe(9);
    expect(CONSOLE_THEMES.filter((id) => consoleThemeMode(id) === "light")).toEqual(["light", "sepia", "glacier", "mint"]);
    expect(CONSOLE_THEMES.filter((id) => consoleThemeMode(id) === "dark")).toEqual(["dark", "night", "slate", "forest", "plum"]);
  });

  test("puts an unknown scheme back on automatic", () => {
    expect(normalizeColorScheme("light")).toBe("light");
    expect(normalizeColorScheme("dark")).toBe("dark");
    expect(normalizeColorScheme("auto")).toBe("auto");
    for (const value of ["", "sunset", "LIGHT", undefined, null, 1, {}]) {
      expect(normalizeColorScheme(value), String(value)).toBe("auto");
    }
  });

  test("keeps a theme only when the console knows it", () => {
    for (const id of CONSOLE_THEMES) expect(normalizeConsoleTheme(id, "dark")).toBe(id);
    expect(normalizeConsoleTheme("sunset", "night")).toBe("night");
    expect(normalizeConsoleTheme(undefined, "light")).toBe("light");
    expect(normalizeConsoleTheme("Dark", "light")).toBe("light");
    expect(normalizeConsoleTheme(["dark"], "sepia")).toBe("sepia");
  });

  test("tells the appearance of every theme, and never another one", () => {
    for (const id of CONSOLE_THEMES) expect(["light", "dark"]).toContain(consoleThemeMode(id));
    for (const id of ["light", "sepia", "glacier", "mint"] as const) expect(consoleThemeMode(id)).toBe("light");
    for (const id of ["dark", "night", "slate", "forest", "plum"] as const) expect(consoleThemeMode(id)).toBe("dark");
  });
});
