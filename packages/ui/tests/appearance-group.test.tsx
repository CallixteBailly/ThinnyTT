import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_SETTINGS, type ThinnySettings } from "@thinnytt/shared";
import { galleryStep } from "../src/components/settings/AppearanceGroup";
import { AppearancePane } from "../src/components/settings/SettingsPages";
import { SettingsProvider, type SettingsBag } from "../src/components/settings/primitives";
import { LangProvider, type UiLang } from "../src/i18n";

// Rendered without a browser: what shows is what shows first. The daemon is never asked.
const EM_DASH = String.fromCharCode(0x2014);
const CURLY_APOSTROPHE = String.fromCharCode(0x2019);

function render(lang: UiLang = "fr", settings: Partial<ThinnySettings> = {}): string {
  const bag: SettingsBag = {
    settings: { ...DEFAULT_SETTINGS, ...settings },
    agents: [],
    change: async () => true,
    status: { catalog: null, assistantKeySaved: false, computerUse: null, byok: null },
    setAssistantKeySaved: () => undefined,
    setComputerUse: () => undefined,
    setByok: () => undefined,
  };
  // React writes the straight apostrophe as an entity: it is read back as the sign.
  return renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang },
      createElement(SettingsProvider, { value: bag }, createElement(AppearancePane)),
    ),
  ).replaceAll("&#x27;", "'");
}

/** The card of a theme, from the start of its button to its end. */
function card(html: string, theme: string): string {
  const start = html.indexOf(`data-theme="${theme}"`);
  expect(start, "a picture of the theme " + theme).toBeGreaterThan(-1);
  return html.slice(html.lastIndexOf("<button", start), html.indexOf("</button>", start));
}

describe("The colours of the console on the page Apparence", () => {
  test("open the page alone, without the language and the agent, which have their own pages", () => {
    const html = render();
    expect(html.indexOf("Apparence")).toBeGreaterThan(-1);
    expect(html).not.toContain("Langue");
    expect(html).not.toContain("Agent par défaut");
    expect(html).toContain("Couleurs de la console. Auto suit l'apparence de ce Mac.");
  });

  test("offer the three schemes, and mark the one in force", () => {
    const html = render("fr", { colorScheme: "dark" });
    const group = html.slice(html.indexOf('aria-label="Apparence"'), html.indexOf("Thème en clair"));
    for (const scheme of ["Auto", "Clair", "Sombre"]) expect(group).toContain(">" + scheme + "<");
    expect((group.match(/aria-pressed="true"/g) ?? []).length).toBe(1);
    expect(html).toMatch(/aria-pressed="true">Sombre<\/button>/);
    const automatic = render("fr", {});
    expect(automatic).toMatch(/aria-pressed="true">Auto<\/button>/);
  });

  test("show the four light themes and the five dark ones, each by a picture of its own theme", () => {
    const html = render();
    // The themes alone: under them the fourteen chibis are radios of their own gallery.
    const themes = html.slice(0, html.indexOf(">Chibi<"));
    expect((themes.match(/role="radio"/g) ?? []).length).toBe(9);
    expect((themes.match(/role="radiogroup"/g) ?? []).length).toBe(2);
    const light = html.slice(html.indexOf("Thème en clair"), html.indexOf("Thème en sombre"));
    const dark = html.slice(html.indexOf("Thème en sombre"));
    for (const name of ["Clair", "Sépia", "Glacier", "Menthe"]) expect(light).toContain(">" + name + "<");
    for (const name of ["Sombre", "Nuit", "Ardoise", "Forêt", "Prune"]) expect(dark).toContain(">" + name + "<");
    // The picture is decorative and carries the theme it shows.
    for (const theme of ["light", "sepia", "glacier", "mint", "dark", "night", "slate", "forest", "plum"]) {
      const picture = card(html, theme);
      expect(picture).toContain('aria-hidden="true"');
      expect(picture).toContain("theme-card-picture");
      expect(picture).not.toContain("<svg");
    }
    // The pictures order the themes as the settings do.
    expect(html.indexOf('data-theme="light"')).toBeLessThan(html.indexOf('data-theme="sepia"'));
    expect(html.indexOf('data-theme="mint"')).toBeLessThan(html.indexOf('data-theme="dark"'));
    expect(html.indexOf('data-theme="dark"')).toBeLessThan(html.indexOf('data-theme="plum"'));
  });

  test("mark the chosen theme of each appearance, and the one the scheme in force wears", () => {
    const html = render("fr", { colorScheme: "dark", themeLight: "mint", themeDark: "night" });
    expect(card(html, "mint")).toMatch(/aria-checked="true"/);
    expect(card(html, "night")).toMatch(/aria-checked="true"/);
    // The two themes and the chibi: the Slime by default.
    expect((html.match(/aria-checked="true"/g) ?? []).length).toBe(3);
    // A fixed scheme wears the theme chosen for its appearance, and that one alone: the theme
    // of the page that renders is nothing to the reader.
    expect(card(html, "night")).toContain(">En usage<");
    expect(card(html, "mint")).not.toContain(">En usage<");
    expect(card(html, "dark")).not.toContain(">En usage<");
    expect((html.match(/>En usage</g) ?? []).length).toBe(1);
  });

  test("with the scheme Auto, the theme of each appearance is in use", () => {
    const html = render("fr", { colorScheme: "auto", themeLight: "mint", themeDark: "night" });
    expect(card(html, "mint")).toContain(">En usage<");
    expect(card(html, "night")).toContain(">En usage<");
    expect((html.match(/>En usage</g) ?? []).length).toBe(2);
    // A fixed scheme puts one alone in use.
    const light = render("fr", { colorScheme: "light", themeLight: "mint", themeDark: "night" });
    expect(card(light, "mint")).toContain(">En usage<");
    expect((light.match(/>En usage</g) ?? []).length).toBe(1);
  });

  test("name each gallery for what reads the page", () => {
    const html = render();
    // Two galleries of themes and one of chibis.
    expect((html.match(/role="radiogroup" aria-labelledby="/g) ?? []).length).toBe(3);
    expect(html).toContain(">Thème en clair<");
    expect(html).toContain(">Le thème de la console quand elle est en clair.<");
    expect(html).toContain(">Thème en sombre<");
    expect(html).toContain(">Le thème de la console quand elle est en sombre.<");
  });

  test("say the same in English", () => {
    const html = render("en", { colorScheme: "light", themeLight: "sepia" });
    expect(html).toContain(">Appearance<");
    expect(html).toContain("Colours of the console. Auto follows the look of this Mac.");
    expect(html).toContain(">Light theme<");
    expect(html).toContain(">Dark theme<");
    for (const name of ["Light", "Sepia", "Glacier", "Mint", "Dark", "Night", "Slate", "Forest", "Plum"]) {
      expect(html).toContain(">" + name + "<");
    }
    expect((html.match(/>In use</g) ?? []).length).toBe(1);
  });

  test("write French with the straight apostrophe and no em dash", () => {
    const html = render();
    expect(html).not.toContain(EM_DASH);
    expect(html).not.toContain(CURLY_APOSTROPHE);
    expect(html).toContain("l'apparence de ce Mac");
  });
});

describe("The arrows of a gallery", () => {
  const length = 4;

  test("move the choice to the next theme and the previous one, and wrap at both ends", () => {
    expect(galleryStep("ArrowRight", 1, length)).toBe(2);
    expect(galleryStep("ArrowDown", 1, length)).toBe(2);
    expect(galleryStep("ArrowLeft", 1, length)).toBe(0);
    expect(galleryStep("ArrowUp", 1, length)).toBe(0);
    expect(galleryStep("ArrowRight", 3, length)).toBe(0);
    expect(galleryStep("ArrowLeft", 0, length)).toBe(3);
  });

  test("reach the first and the last theme, and move nothing on another key", () => {
    expect(galleryStep("Home", 2, length)).toBe(0);
    expect(galleryStep("End", 2, length)).toBe(3);
    for (const key of ["Tab", "Enter", " ", "Escape", "a"]) expect(galleryStep(key, 2, length)).toBeNull();
  });
});
