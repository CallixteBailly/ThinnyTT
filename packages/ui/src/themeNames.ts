import type { ConsoleTheme } from "@thinnytt/shared";
import type { UiLang } from "./i18n";

/** The names of the themes, in the language of the interface: the labels of the galleries of the settings. */
const NAMES: Record<UiLang, Record<ConsoleTheme, string>> = {
  fr: {
    dark: "Sombre",
    night: "Nuit",
    slate: "Ardoise",
    forest: "Forêt",
    plum: "Prune",
    light: "Clair",
    sepia: "Sépia",
    glacier: "Glacier",
    mint: "Menthe",
  },
  en: {
    dark: "Dark",
    night: "Night",
    slate: "Slate",
    forest: "Forest",
    plum: "Plum",
    light: "Light",
    sepia: "Sepia",
    glacier: "Glacier",
    mint: "Mint",
  },
};

export function consoleThemeName(theme: ConsoleTheme, lang: UiLang): string {
  return NAMES[lang][theme];
}
