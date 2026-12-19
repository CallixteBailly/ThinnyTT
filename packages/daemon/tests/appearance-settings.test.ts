import { afterEach, describe, expect, test } from "bun:test";
import type { ThinnySettings } from "@thinnytt/shared";
import { ThinnyDatabase } from "../src/db";

let db: ThinnyDatabase | null = null;

afterEach(() => {
  db?.close();
  db = null;
});

describe("the appearance the daemon keeps for the console", () => {
  test("starts on the look of the Mac, with Sombre in the dark and Clair in the light", () => {
    db = new ThinnyDatabase(":memory:");
    expect(db.getSettings()).toMatchObject({ colorScheme: "auto", themeDark: "dark", themeLight: "light" });
  });

  test("keeps the scheme and the two themes the reader chose", () => {
    db = new ThinnyDatabase(":memory:");
    db.updateSettings({ colorScheme: "light", themeLight: "sepia", themeDark: "night" });
    expect(db.getSettings()).toMatchObject({ colorScheme: "light", themeLight: "sepia", themeDark: "night" });
    // A change of another setting leaves the appearance where it stands.
    db.updateSettings({ language: "en" });
    expect(db.getSettings()).toMatchObject({ language: "en", colorScheme: "light", themeLight: "sepia", themeDark: "night" });
  });

  test("refuses a theme of the other appearance, and an unknown one: the default takes its place", () => {
    db = new ThinnyDatabase(":memory:");
    const wrong = { themeLight: "night", themeDark: "sepia" } as unknown as Partial<ThinnySettings>;
    db.updateSettings(wrong);
    expect(db.getSettings()).toMatchObject({ themeLight: "light", themeDark: "dark" });
    const unknown = { themeLight: "sunset", themeDark: 7 } as unknown as Partial<ThinnySettings>;
    db.updateSettings(unknown);
    expect(db.getSettings()).toMatchObject({ themeLight: "light", themeDark: "dark" });
  });

  test("puts an unknown scheme back on automatic, and keeps a scheme it knows", () => {
    db = new ThinnyDatabase(":memory:");
    db.updateSettings({ colorScheme: "sunset" as never });
    expect(db.getSettings().colorScheme).toBe("auto");
    db.updateSettings({ colorScheme: "dark" });
    expect(db.getSettings().colorScheme).toBe("dark");
  });
});
