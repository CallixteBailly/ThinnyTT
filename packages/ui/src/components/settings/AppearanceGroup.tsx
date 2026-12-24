import React, { useId, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  AVATARS,
  avatarClipName,
  avatarName,
  avatarSpec,
  normalizeAvatarId,
  type AvatarId,
  type ColorScheme,
  type ConsoleTheme,
  type SlimeMood,
} from "@thinnytt/shared";
import { useLang, useT } from "../../i18n";
import type { SettingsStringKey } from "../../settingsStrings";
import { CONSOLE_THEME_LIST, SCHEMES, appearanceOf } from "../../theme";
import { consoleThemeName } from "../../themeNames";
import { CHIBI_STATES, chibiMoodKey } from "../../chibiMood";
import { Chibi } from "../Chibi";
import { SettingGroup, SettingRow, useSettings, useStr } from "./primitives";

/* The themes of each appearance, in the order of the galleries. */
const LIGHT_THEMES = CONSOLE_THEME_LIST.filter((info) => info.mode === "light").map((info) => info.id);
const DARK_THEMES = CONSOLE_THEME_LIST.filter((info) => info.mode === "dark").map((info) => info.id);

const SCHEME_LABELS: Record<ColorScheme, SettingsStringKey> = {
  auto: "schemeAuto",
  light: "schemeLight",
  dark: "schemeDark",
};

/**
 * The console at the scale of a stamp, drawn with the tokens of the theme it shows: the picture
 * carries the theme, so each colour is the one the console will have. Decorative: the card names
 * the theme.
 */
const ThemePicture: React.FC<{ theme: ConsoleTheme }> = ({ theme }) => (
  <span className="theme-card-frame">
    <span className="theme-card-picture" data-theme={theme} aria-hidden="true">
      <span className="tp-strip">
        <span className="tp-key is-live" />
        <span className="tp-key" />
        <span className="tp-key" />
      </span>
      <span className="tp-main">
        <span className="tp-title" />
        <span className="tp-row is-first">
          <span className="tp-dot is-running" />
          <span className="tp-bar" />
          <span className="tp-bar is-short" />
        </span>
        <span className="tp-row is-second">
          <span className="tp-dot is-done" />
          <span className="tp-bar" />
          <span className="tp-bar is-short" />
        </span>
        <span className="tp-composer">
          <span className="tp-send" />
        </span>
      </span>
    </span>
  </span>
);

interface GalleryProps {
  label: string;
  description: string;
  themes: readonly ConsoleTheme[];
  value: ConsoleTheme;
  /** The theme this appearance lends to the console under the scheme in force; null when the scheme wears the other appearance alone. */
  inUse: ConsoleTheme | null;
  onPick: (theme: ConsoleTheme) => void;
}

/**
 * The theme the arrows of a gallery reach: the next one, the previous one, the first or the last.
 * Null for a key that moves nothing. The list wraps at both ends, as a group of radios does.
 */
export function galleryStep(key: string, index: number, length: number): number | null {
  if (key === "ArrowRight" || key === "ArrowDown") return (index + 1) % length;
  if (key === "ArrowLeft" || key === "ArrowUp") return (index - 1 + length) % length;
  if (key === "Home") return 0;
  if (key === "End") return length - 1;
  return null;
}

/**
 * The themes of one appearance, one card each. The cards are radios: the arrows move the choice
 * and the focus together, as in a group of native radios, and Tab reaches the chosen card alone.
 */
const ThemeGallery: React.FC<GalleryProps> = ({ label, description, themes, value, inUse, onPick }) => {
  const s = useStr();
  const lang = useLang();
  const labelId = useId();
  const groupId = useId();

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const next = galleryStep(event.key, themes.indexOf(value), themes.length);
    if (next === null) return;
    event.preventDefault();
    onPick(themes[next]!);
    document.getElementById(`${groupId}-${themes[next]}`)?.focus();
  };

  return (
    <div className="set-row is-gallery">
      <div className="set-row-text">
        <span className="set-row-label" id={labelId}>
          {label}
        </span>
        <p className="set-row-desc">{description}</p>
      </div>
      <div className="theme-gallery" role="radiogroup" aria-labelledby={labelId} onKeyDown={onKeyDown}>
        {themes.map((theme) => {
          const selected = theme === value;
          return (
            <button
              key={theme}
              id={`${groupId}-${theme}`}
              type="button"
              role="radio"
              className="theme-card"
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => onPick(theme)}
            >
              <ThemePicture theme={theme} />
              <span className="theme-card-name">{consoleThemeName(theme, lang)}</span>
              <span className="theme-card-state">{theme === inUse ? s("themeInUse") : ""}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

/**
 * The chibis, one card each: the frame and the name are those of a theme (the same card, read the
 * same way), and the picture is the figure at rest on the surface of the console, decorative as
 * the picture of a theme. The cards are radios, as the themes are; the chosen one is said under
 * its name.
 */
const ChibiGallery: React.FC<{ value: AvatarId; onPick: (avatar: AvatarId) => void }> = ({ value, onPick }) => {
  const s = useStr();
  const lang = useLang();
  const labelId = useId();
  const groupId = useId();

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const next = galleryStep(event.key, AVATARS.findIndex((avatar) => avatar.id === value), AVATARS.length);
    if (next === null) return;
    event.preventDefault();
    const avatar = AVATARS[next]!;
    onPick(avatar.id);
    document.getElementById(`${groupId}-${avatar.id}`)?.focus();
  };

  return (
    <div className="set-row is-gallery">
      <div className="set-row-text">
        <span className="set-row-label" id={labelId}>
          {s("chibiLabel")}
        </span>
        <p className="set-row-desc">{s("chibiDesc")}</p>
        <p className="set-row-note">{s("chibiCredit")}</p>
      </div>
      <div className="theme-gallery" role="radiogroup" aria-labelledby={labelId} onKeyDown={onKeyDown}>
        {AVATARS.map((avatar) => {
          const selected = avatar.id === value;
          const name = avatarName(avatar.id, lang);
          return (
            <button
              key={avatar.id}
              id={`${groupId}-${avatar.id}`}
              type="button"
              role="radio"
              className="theme-card"
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => onPick(avatar.id)}
            >
              <span className="theme-card-frame">
                <span className="chibi-card-picture">
                  {/* Decorative as the picture of a theme: the name under it is what the card is called. */}
                  <Chibi avatar={avatar.id} mood="idle" size={64} />
                </span>
              </span>
              <span className="theme-card-name">{name}</span>
              <span className="theme-card-state">{selected ? s("chibiChosen") : ""}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

/**
 * The chibi chosen, at the size of a stamp: a button a state, which shows the chibi as it is in
 * that state, and a button a clip, which plays that gesture here. The same play on the desktop,
 * from the menu of the chibi and on their own as things happen. The buttons stand under the
 * description, the figure alone on the track of the row.
 */
const ChibiPreview: React.FC<{ avatar: AvatarId }> = ({ avatar }) => {
  const s = useStr();
  const lang = useLang();
  const t = useT();
  const { clips } = avatarSpec(avatar);
  const [shown, setShown] = useState<SlimeMood>("idle");
  // The clip asked for and a count of asks: the count changes at each click, so one clip can be
  // asked again as soon as it ended.
  const [asked, setAsked] = useState<{ clip: string; count: number } | null>(null);
  return (
    <SettingRow
      label={s("chibiAnimationsLabel")}
      description={s("chibiAnimationsDesc")}
      wide
      foot={
        <div className="chibi-play">
          <div className="seg chibi-states" role="group" aria-label={s("chibiStatesLabel")}>
            {CHIBI_STATES.map((mood) => (
              <button
                key={mood}
                type="button"
                className={`seg-btn${shown === mood ? " is-on" : ""}`}
                aria-pressed={shown === mood}
                onClick={() => setShown(mood)}
              >
                {t(chibiMoodKey[mood])}
              </button>
            ))}
          </div>
          <div className="chibi-clips" role="group" aria-label={s("chibiAnimationsLabel")}>
            {clips.map((clip) => (
              <button key={clip} type="button" className="btn btn-sm" onClick={() => setAsked({ clip, count: (asked?.count ?? 0) + 1 })}>
                {avatarClipName(clip, lang, avatar)}
              </button>
            ))}
          </div>
        </div>
      }
    >
      <Chibi
        avatar={avatar}
        mood={shown}
        size={88}
        label={avatarName(avatar, lang)}
        live
        clip={asked?.clip ?? null}
        play={asked?.count ?? 0}
        onClipEnd={() => setAsked(null)}
      />
    </SettingRow>
  );
};

/**
 * The colours of the console: a scheme (follow the Mac, stay light, stay dark) and one theme for
 * each appearance. Each theme is shown by a picture drawn with its own tokens, so the reader sees
 * the console as it will be. Then the chibi, the character of the desktop and of the window. A
 * change applies at once, to the whole page and to the chibi of the desktop.
 */
export const AppearanceGroup: React.FC = () => {
  const s = useStr();
  const { settings, change } = useSettings();
  const choice = appearanceOf(settings);
  // The scheme Auto follows the Mac: the theme of each appearance is in use, one by day and the
  // other by night, so each gallery says it. A fixed scheme puts one alone in use.
  const lightInUse = choice.scheme === "auto" || choice.scheme === "light" ? choice.light : null;
  const darkInUse = choice.scheme === "auto" || choice.scheme === "dark" ? choice.dark : null;

  return (
    <SettingGroup>
      <SettingRow label={s("appearanceLabel")} description={s("appearanceDesc")}>
        <div className="seg" role="group" aria-label={s("appearanceLabel")}>
          {SCHEMES.map((option) => (
            <button
              key={option}
              type="button"
              className={`seg-btn${choice.scheme === option ? " is-on" : ""}`}
              aria-pressed={choice.scheme === option}
              onClick={() => void change({ colorScheme: option })}
            >
              {s(SCHEME_LABELS[option])}
            </button>
          ))}
        </div>
      </SettingRow>
      <ThemeGallery
        label={s("themeLightLabel")}
        description={s("themeLightDesc")}
        themes={LIGHT_THEMES}
        value={choice.light}
        inUse={lightInUse}
        onPick={(theme) => void change({ themeLight: theme })}
      />
      <ThemeGallery
        label={s("themeDarkLabel")}
        description={s("themeDarkDesc")}
        themes={DARK_THEMES}
        value={choice.dark}
        inUse={darkInUse}
        onPick={(theme) => void change({ themeDark: theme })}
      />
      <ChibiGallery value={normalizeAvatarId(settings.avatar)} onPick={(avatar) => void change({ avatar })} />
      <ChibiPreview avatar={normalizeAvatarId(settings.avatar)} />
    </SettingGroup>
  );
};
