import { useEffect, useMemo, useSyncExternalStore } from "react";
import {
  CONSOLE_THEMES,
  DEFAULT_SETTINGS,
  consoleThemeMode,
  normalizeColorScheme,
  normalizeConsoleTheme,
  type ColorScheme,
  type ConsoleTheme,
  type ThinnySettings,
} from "@thinnytt/shared";
import { postNativeCommand } from "./api";

/**
 * The theme of the console: which palette the page is painted with.
 *
 * A theme is a block of themes.css under `data-theme="<id>"` on the page element: the same tokens
 * as the :root of console.css, on another ground. The settings keep a scheme (follow the Mac, stay
 * light, stay dark) and one theme for each appearance. The page element receives the resolved id
 * before its first paint (index.html reads what the shell or the browser kept), then again when the
 * settings arrive; the native shell is told the theme and its tokens, so the window, its title bar
 * and the quick view of the Slime follow.
 */

export interface ConsoleThemeInfo {
  id: ConsoleTheme;
  mode: "light" | "dark";
}

/** Every theme of the console, the dark ones first: the order of the galleries of the settings. */
export const CONSOLE_THEME_LIST: readonly ConsoleThemeInfo[] = CONSOLE_THEMES.map((id) => ({
  id,
  mode: consoleThemeMode(id),
}));

export const SCHEMES: readonly ColorScheme[] = ["auto", "light", "dark"];

/** What the settings say about the colours: a scheme, and a theme for each appearance. */
export interface AppearanceChoice {
  scheme: ColorScheme;
  light: ConsoleTheme;
  dark: ConsoleTheme;
}

/** The theme the page is painted with. */
export interface ResolvedConsoleTheme {
  theme: ConsoleTheme;
  mode: "light" | "dark";
}

/** The browser keeps the last appearance under this key: it has no shell to inject it at start. */
export const APPEARANCE_STORAGE_KEY = "thinnytt.appearance";

/** The event the shell sends when the appearance of the Mac changes under a running page. */
export const SYSTEM_APPEARANCE_EVENT = "thinny:system-appearance";

declare global {
  interface Window {
    /** The appearance the settings last kept, injected by the shell at the start of the document. */
    __THINNY_APPEARANCE__?: AppearanceChoice | null;
    /** Written by the shell at the start of the document: does the Mac look dark, whatever the window. */
    __THINNY_SYSTEM_DARK__?: boolean;
    /** Called by the shell when the appearance of the Mac changes. */
    __thinnySystemAppearance?: (dark: boolean) => void;
  }
}

function safeWindow(): Window | undefined {
  return typeof window === "undefined" ? undefined : window;
}

/** Whether the appearance of the system is dark: as the shell says it, else as the browser sees it. */
export function systemPrefersDark(): boolean {
  const host = safeWindow();
  if (!host) return true;
  if (typeof host.__THINNY_SYSTEM_DARK__ === "boolean") return host.__THINNY_SYSTEM_DARK__;
  return typeof host.matchMedia === "function" ? host.matchMedia("(prefers-color-scheme: dark)").matches : true;
}

/** The appearance the settings describe, each value put back on its feet when it is unknown. */
export function appearanceOf(settings: ThinnySettings): AppearanceChoice {
  const light = normalizeConsoleTheme(settings.themeLight, DEFAULT_SETTINGS.themeLight);
  const dark = normalizeConsoleTheme(settings.themeDark, DEFAULT_SETTINGS.themeDark);
  return {
    scheme: normalizeColorScheme(settings.colorScheme),
    // A theme of the other appearance would paint the console against the wish of the reader.
    light: consoleThemeMode(light) === "light" ? light : DEFAULT_SETTINGS.themeLight,
    dark: consoleThemeMode(dark) === "dark" ? dark : DEFAULT_SETTINGS.themeDark,
  };
}

/** One object per theme, so a reader can tell two themes apart by identity. */
const resolvedOf = (() => {
  const cache = new Map<ConsoleTheme, ResolvedConsoleTheme>();
  return (theme: ConsoleTheme): ResolvedConsoleTheme => {
    let resolved = cache.get(theme);
    if (!resolved) {
      resolved = { theme, mode: consoleThemeMode(theme) };
      cache.set(theme, resolved);
    }
    return resolved;
  };
})();

/** The theme of the appearance in use: the scheme decides, and "auto" leaves it to the system. */
export function resolveConsoleTheme(choice: AppearanceChoice, prefersDark: boolean): ResolvedConsoleTheme {
  const theme =
    choice.scheme === "light" ? choice.light : choice.scheme === "dark" ? choice.dark : prefersDark ? choice.dark : choice.light;
  return resolvedOf(theme);
}

/** The tokens the native shell paints with: the window, the quick view and its buttons. */
export const SHELL_TOKENS = [
  "--console-ground",
  "--console-surface",
  "--console-strip",
  "--console-strip-hover",
  "--console-raise",
  "--console-line",
  "--console-line-strong",
  "--console-text",
  "--console-text-muted",
  "--console-text-faint",
  "--signal-yellow",
  "--signal-yellow-hover",
  "--signal-yellow-pale",
  "--on-yellow",
  "--signal-green",
  "--signal-grey",
  "--signal-red",
  "--signal-red-text",
  "--signal-red-dim",
  "--signal-red-hover",
  "--mark-yellow",
  "--mark-green",
  "--mark-red",
  "--mark-grey",
] as const;

/** What the page keeps of the theme it was last painted with, for its next start. */
export function cacheAppearance(choice: AppearanceChoice): void {
  try {
    safeWindow()?.localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(choice));
  } catch {
    // A storage that refuses writes changes nothing: the page will be painted again from the settings.
  }
}

const listeners = new Set<() => void>();
let themeVersion = 0;
let current: ResolvedConsoleTheme | null = null;

/** Tells the frame of a report and the other readers of the tokens that the theme changed. */
function announceTheme(resolved: ResolvedConsoleTheme): void {
  current = resolved;
  themeVersion += 1;
  for (const listener of listeners) listener();
}

/** The theme the page is painted with: the last one published, else the one its start painted it with. */
function paintedTheme(): ResolvedConsoleTheme {
  if (current) return current;
  const painted = safeWindow()?.document?.documentElement?.getAttribute("data-theme");
  return resolvedOf(normalizeConsoleTheme(painted, DEFAULT_SETTINGS.themeDark));
}

/** The theme in use, for what shows which of the themes the console is painted with. */
export function useResolvedConsoleTheme(): ResolvedConsoleTheme {
  return useSyncExternalStore(subscribeConsoleTheme, paintedTheme, paintedTheme);
}

export function subscribeConsoleTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function consoleThemeVersion(): number {
  return themeVersion;
}

function readTokens(): Record<string, string> {
  const host = safeWindow();
  if (!host?.document?.documentElement) return {};
  const computed = host.getComputedStyle(host.document.documentElement);
  const tokens: Record<string, string> = {};
  for (const name of SHELL_TOKENS) tokens[name] = computed.getPropertyValue(name).trim();
  return tokens;
}

/**
 * Paints the page with a theme, keeps the browser chrome on its ground and tells the shell. The
 * shell keeps the appearance of the settings too: it gives it back to the page at its next start.
 */
export function publishConsoleTheme(resolved: ResolvedConsoleTheme, choice?: AppearanceChoice): void {
  const host = safeWindow();
  const root = host?.document?.documentElement;
  if (!host || !root) return;
  const changed = root.getAttribute("data-theme") !== resolved.theme;
  root.setAttribute("data-theme", resolved.theme);
  root.setAttribute("data-theme-mode", resolved.mode);
  const meta = host.document.querySelector('meta[name="theme-color"]');
  const ground = host.getComputedStyle(root).getPropertyValue("--console-ground").trim();
  if (meta && /^#[0-9a-f]{6}$/i.test(ground)) meta.setAttribute("content", ground);
  // The shell reads the tokens of the theme, never a palette of its own.
  postNativeCommand({
    action: "consoleTheme",
    theme: resolved.theme,
    mode: resolved.mode,
    tokens: readTokens(),
    appearance: choice ?? null,
  });
  if (changed) announceTheme(resolved);
  else current = resolved;
}

/** The way in for the shell: the appearance of the Mac changed while the page runs. */
export function installSystemAppearanceBridge(): void {
  const host = safeWindow();
  if (!host) return;
  host.__thinnySystemAppearance = (dark: boolean) => {
    host.__THINNY_SYSTEM_DARK__ = dark;
    host.dispatchEvent(new Event(SYSTEM_APPEARANCE_EVENT));
  };
}

/**
 * Paints the console with the theme of its settings and keeps it painted: on a change of settings,
 * on a change of the appearance of the Mac while the scheme follows it. Before the daemon answered,
 * the page keeps the theme it was painted with at its start.
 */
export function useConsoleTheme(settings: ThinnySettings): void {
  const choice = useMemo(() => appearanceOf(settings), [settings.colorScheme, settings.themeLight, settings.themeDark]);
  const known = settings !== DEFAULT_SETTINGS;
  useEffect(() => {
    if (!known) return;
    cacheAppearance(choice);
    const paint = () => publishConsoleTheme(resolveConsoleTheme(choice, systemPrefersDark()), choice);
    paint();
    const media = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    media?.addEventListener("change", paint);
    window.addEventListener(SYSTEM_APPEARANCE_EVENT, paint);
    return () => {
      media?.removeEventListener("change", paint);
      window.removeEventListener(SYSTEM_APPEARANCE_EVENT, paint);
    };
  }, [choice, known]);
}
