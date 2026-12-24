import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  AVATARS,
  AVATAR_SHEETS,
  AVATAR_SHEET_FOOT,
  DEFAULT_SETTINGS,
  avatarClipName,
  avatarEventBetween,
  avatarIdleClip,
  avatarName,
  avatarSheetCellRect,
  avatarSheetFrame,
  avatarSpec,
  gesturePose,
  type AvatarId,
  type SlimeMood,
  type ThinnySettings,
} from "@thinnytt/shared";
import { Chibi, AvatarProvider, ChibiStill, chibiCountsOf, chibiFrameOf } from "../src/components/Chibi";
import { CHIBI_VIEW, chibiPaint, chibiPaths, poseTransform, tritoneTables } from "../src/chibiArt";
import { readChibiLife, subscribeChibiLife } from "../src/chibiLife";
import { chibiMoodClass } from "../src/chibiMood";
import { AppearancePane } from "../src/components/settings/SettingsPages";
import { SettingsProvider, type SettingsBag } from "../src/components/settings/primitives";
import { LangProvider, type UiLang } from "../src/i18n";

/**
 * The chibis of the window: the same figures, the same palette and the same clips as the chibi of
 * the desktop. Rendered without a browser, a chibi shows its first frame; what moves is read from
 * the functions that decide it, as the decisions of the shell are read by its probe.
 */

const EM_DASH = String.fromCharCode(0x2014);
const CURLY_APOSTROPHE = String.fromCharCode(0x2019);
const uiRoot = new URL("..", import.meta.url).pathname;

const still = (props: Record<string, unknown>): string => renderToStaticMarkup(createElement(ChibiStill, props));
const drawn = (avatar: AvatarId, mood: SlimeMood = "idle", extra: Record<string, unknown> = {}): string =>
  still({ avatar, mood, ...extra });
/** The frame of a gesture at one of its moments. */
const gesture = (clip: string, at: number) => ({ pose: gesturePose(clip, at), phase: 0, breathe: 0, sheet: "idle", frame: 0, scale: undefined });
/** The open eyes of a figure at rest. */
const eyes = (html: string): number => (html.match(/rx="3.4" ry="4.1"/g) ?? []).length;

/** The first block of a sheet of the console: its tokens. The root is written with the dark theme. */
function rootTokens(sheet: string): Map<string, string> {
  const text = readFileSync(join(uiRoot, "src", sheet), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const block = text.match(/:root[^{]*\{([^}]*)\}/)?.[1] ?? "";
  return new Map([...block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map((match) => [match[1]!, match[2]!.trim()]));
}

const moods: ReadonlyArray<readonly [SlimeMood, string, string]> = [
  ["idle", "is-idle", "signal-grey"],
  ["standby", "is-idle", "signal-grey"],
  ["working", "is-running", "signal-yellow"],
  ["listening", "is-running", "signal-yellow"],
  ["speaking", "is-running", "signal-yellow"],
  // The thinking chibi takes the pale yellow: its own token, lighter on a light theme.
  ["thinking", "is-thinking", "signal-yellow-pale"],
  ["needs_approval", "is-waiting", "signal-yellow"],
  ["error", "is-error", "signal-red"],
];

describe("A chibi of the window wears the palette of the floating Slime", () => {
  test("one class and one token for a mood, the same in every place the window draws it", () => {
    for (const [mood, state, token] of moods) {
      expect(chibiMoodClass(mood), mood).toBe(state);
      expect(chibiPaint(mood).tone, mood).toBe(`var(--${token})`);
      expect(drawn("cat", mood), mood).toContain(`class="chibi ${state}"`);
      expect(drawn("cat", mood), mood).toContain(`fill="var(--${token})"`);
    }
  });

  test("a live microphone counts as at work, and never over what asks for the owner", () => {
    for (const mood of ["idle", "standby", "working", "speaking"] as const) {
      expect(chibiMoodClass(mood, true), mood).toBe("is-running");
      expect(chibiPaint(mood, true).tone, mood).toBe("var(--signal-yellow)");
    }
    expect(chibiMoodClass("error", true)).toBe("is-error");
    expect(chibiMoodClass("needs_approval", true)).toBe("is-waiting");
    // A reasoning in progress keeps its pale yellow while the microphone hears: the open mouth says it.
    expect(chibiMoodClass("thinking", true)).toBe("is-thinking");
    expect(chibiPaint("thinking", true).tone).toBe("var(--signal-yellow-pale)");
    expect(drawn("slime", "thinking", { listening: true })).toContain('rx="3.75" ry="2.5"');
  });

  test("the tokens it reads are those the console declares, and green is never one of them", () => {
    const tokens = rootTokens("console.css");
    expect(tokens.get("--signal-grey")).toBe("#827f76");
    expect(tokens.get("--signal-yellow")).toBe("#f2b705");
    // The pale yellow stands for the yellow of a reasoning text: the figure follows that indirection.
    expect(tokens.get("--signal-yellow-pale")).toBe("var(--signal-yellow-text)");
    expect(tokens.get("--signal-yellow-text")).toBe("#f2d27a");
    expect(tokens.get("--signal-red")).toBe("#f06a6f");
    // The eight other themes declare the signals again (the ninth is this root): the pack finds its tone under each.
    const themes = readFileSync(join(uiRoot, "src", "themes.css"), "utf8");
    for (const signal of ["--signal-grey", "--signal-yellow", "--signal-yellow-pale", "--signal-red"]) {
      expect(themes.match(new RegExp(signal + ":", "g")), signal).toHaveLength(8);
    }
    // The ink and the ivory of the figures are tokens too: no colour is painted outside them.
    expect(chibiPaint("working").ink).toBe("var(--slime-ink)");
    expect(chibiPaint("working").ivory).toBe("var(--slime-ivory)");
    expect(tokens.get("--slime-ink")).toBe("#1b1d21");
    expect(tokens.get("--slime-ivory")).toBe("#f3f1ea");
    for (const avatar of AVATARS) {
      for (const [mood] of moods) {
        expect(still({ avatar: avatar.id, mood }), avatar.id + " " + mood).not.toContain("signal-green");
      }
    }
  });

  test("the shades of a mood are its own tone, darker: the token stays the one colour", () => {
    const paint = chibiPaint("error");
    expect(paint.shade).toBe("color-mix(in srgb, var(--signal-red) 86%, black)");
    expect(paint.deep).toBe("color-mix(in srgb, var(--signal-red) 74%, black)");
  });
});

describe("The figures are those of the shell", () => {
  test("each chibi is told by its identifier, in a frame of 88 by 84 of the square of 128", () => {
    for (const avatar of AVATARS) {
      const html = still({ avatar: avatar.id, mood: "idle" });
      expect(html, avatar.id).toContain(`data-chibi="${avatar.id}"`);
      expect(html, avatar.id).toContain('viewBox="24 14 88 84"');
    }
    // 44 wide keeps the height of a round figure: 42.
    expect(still({ avatar: "slime", mood: "idle", size: 44 })).toContain('width="44" height="42"');
    // Decorative unless it is named.
    expect(still({ avatar: "slime", mood: "idle" })).toContain('aria-hidden="true"');
    const named = still({ avatar: "slime", mood: "idle", label: "Slime" });
    expect(named).toContain('role="img"');
    expect(named).toContain('aria-label="Slime"');
    expect(named).not.toContain('aria-hidden');
  });

  test("the body of the Slime is the drop of the shell, standing on the line 36 of its square", () => {
    const paths = chibiPaths("slime", 0, 0)!;
    // It starts at (64 - 35 x 0.72, 36): the foot of the drop, at the left, and rises to (64, 97).
    expect(paths.body).toBe("M38.8 36C26.9 42.6 30.4 93.4 64 97C97.6 93.4 101.1 42.6 89.2 36C75.9 30.5 52.1 30.5 38.8 36Z");
    expect(paths.baseY).toBe(36);
    expect(paths.crown).toEqual([]);
    expect(drawn("slime")).toContain(`<path d="${paths.body}" fill="var(--signal-grey)"></path>`);
  });

  test("the cat has two ears, a tail behind it, whiskers, a nose and two feet", () => {
    const paths = chibiPaths("cat", 0, 0)!;
    expect(paths.crown).toHaveLength(1);
    // The left ear: from its outer corner (49, 90.5) to its tip (55, 108), then its inner corner.
    expect(paths.crown[0]!.d.startsWith("M49 90.5L53.8 104.5Q55 108 56 105.16L60 93.8Z")).toBe(true);
    // The tail starts under the body, at (80, 42), and ends outside it.
    expect(paths.behind).toBe("M80 42Q108 34 104 51");
    expect(paths.over).toHaveLength(2);
    const html = drawn("cat", "working");
    // The tail is a line of the tone closed by ink: the ink first, wider.
    expect(html.indexOf('stroke-width="8.5"')).toBeLessThan(html.indexOf('stroke-width="4.5"'));
    expect(html).toContain('d="M61.4 61.4L66.6 61.4L64 58.8Z" fill="var(--slime-ink)"');
    // The inside of the ears and the line of the head at their root are cut to the crown.
    expect(html).toMatch(/id="chibi\w*-crown"/);
    expect(html).toMatch(/clip-path="url\(#chibi\w*-crown\)"/);
  });

  test("the ears of the cat lean with the sway, each about the root of its ear", () => {
    const tipOf = (sway: number): [number, number] => {
      const match = chibiPaths("cat", 0, sway)!.crown[0]!.d.match(/Q(\S+) (\S+) /)!;
      return [Number(match[1]), Number(match[2])];
    };
    const [restingX, restingY] = tipOf(0);
    expect([restingX, restingY]).toEqual([55, 108]);
    // The left ear turns outwards with a sway to the left, inwards with one to the right.
    expect(tipOf(-1)[0]).toBeLessThan(restingX);
    expect(tipOf(1)[0]).toBeGreaterThan(restingX);
    // A turn moves the tip sideways, hardly up or down.
    expect(tipOf(-1)[1]).toBeGreaterThan(107);
    expect(tipOf(-1)[1]).toBeLessThan(108.5);
  });

  test("the bunny stands two long ears on its head, turned outwards, and their inside is painted", () => {
    const paths = chibiPaths("bunny", 0, 0)!;
    expect(paths.crown.map((part) => part.transform)).toEqual(["translate(57.5 80) rotate(8)", "translate(70.5 80) rotate(-8)"]);
    // An ear is a capsule of 9 by 30 with round ends, standing on its root.
    expect(paths.crown[0]!.d).toBe(
      "M0 0L0 0A4.5 4.5 0 0 1 4.5 4.5L4.5 25.5A4.5 4.5 0 0 1 0 30L0 30A4.5 4.5 0 0 1 -4.5 25.5L-4.5 4.5A4.5 4.5 0 0 1 0 0Z",
    );
    expect(paths.insets[0]!.d).toBe("M0 5L0 5A2 2 0 0 1 2 7L2 24A2 2 0 0 1 0 26L0 26A2 2 0 0 1 -2 24L-2 7A2 2 0 0 1 0 5Z");
    // Its body is a drop two points lower than the others.
    expect(paths.baseY).toBe(37);
  });

  test("the robot is a rounded case with its cups behind, an antenna and its ball, a screen where its face is drawn", () => {
    const paths = chibiPaths("robot", 0, 0)!;
    expect(paths.baseY).toBe(36);
    expect(paths.crown[0]!.d).toBe("M60 104A4 4 0 1 1 68 104A4 4 0 1 1 60 104Z");
    expect(paths.lines).toBe("M64 90L64 104");
    expect(paths.over).toEqual(["M51 50L77 50A8 8 0 0 1 85 58L85 72A8 8 0 0 1 77 80L51 80A8 8 0 0 1 43 72L43 58A8 8 0 0 1 51 50Z"]);
    // The cups stand out of the case, seven points at the left and two at the right.
    expect(paths.behind!.startsWith("M32.5 54L34.5 54A3.5 3.5 0 0 1 38 57.5")).toBe(true);
    const html = drawn("robot", "working");
    // The screen is the tone twice darker, and the eyes are bars of ivory on it.
    expect(html).toContain('fill="color-mix(in srgb, var(--signal-yellow) 74%, black)"');
    expect(html).toContain('fill="var(--slime-ivory)"');
  });

  test("the ghost falls from a dome to a hem of four waves, whose depth turns with the sway", () => {
    const paths = chibiPaths("ghost", 0, 0)!;
    expect(paths.body.startsWith("M32 39L32 65C")).toBe(true);
    expect(paths.body.match(/Q/g)).toHaveLength(4);
    expect(paths.baseY).toBe(36.5);
    expect(chibiPaths("ghost", 0, 1)!.body).toContain("Q88 31.5 80 39Q72 36.5 64 39");
    expect(chibiPaths("ghost", 0, -1)!.body).toContain("Q88 36.5 80 39Q72 31.5 64 39");
  });

  test("a body breathes while it works: wider at most by a step, and lower", () => {
    const wide = chibiPaths("slime", 1.6, 0)!;
    expect(wide.body.startsWith("M38.28 36.4")).toBe(true);
    expect(chibiPaths("slime", 0, 0)!.body.startsWith("M38.8 36")).toBe(true);
  });
});

describe("The face of a mood", () => {
  test("open eyes and a smile at rest, and upper lids alone in standby", () => {
    const idle = drawn("slime", "idle");
    expect(eyes(idle)).toBe(2);
    expect(idle).toContain('d="M57.5 56.5Q64 50.5 70.5 56.5"');
    // The spark of the eye is ivory.
    expect(idle).toContain('fill="var(--slime-ivory)"');
    const standby = drawn("slime", "standby");
    expect(eyes(standby)).toBe(0);
    expect(standby.match(/A3.4 4.1 0 0 1/g)).toHaveLength(2);
  });

  test("at work a line and the dots under it, thinking three dots, speaking three bars", () => {
    const working = drawn("slime", "working");
    expect(working).toContain('d="M58.5 55L69.5 55"');
    expect(working.match(/r="1.4"/g)).toHaveLength(3);
    // The eyes of a body at work are shorter.
    expect(working.match(/rx="3.4" ry="3.2"/g)).toHaveLength(2);
    expect(drawn("slime", "thinking").match(/r="1.8"/g)).toHaveLength(3);
    // Three bars, each its own height while they move, rounded to their hundredth.
    const speaking = drawn("slime", "speaking", { frame: { ...gesture("hop", 99), phase: 0.4 } });
    const bars = [...speaking.matchAll(/<rect x="([^"]+)" y="([^"]+)" width="2\.6" height="([^"]+)"/g)];
    expect(bars).toHaveLength(3);
    expect(bars.map((bar) => [bar[1], bar[2], bar[3]])).toEqual([
      ["57.5", "51.75", "6.5"],
      ["62.7", "50.42", "9.17"],
      ["67.9", "49.41", "11.19"],
    ]);
  });

  test("raised brows and an O when the owner is asked for, knit brows and a frown on a failure", () => {
    const approval = drawn("slime", "needs_approval");
    expect(approval).toContain('d="M48 75.5L56 77M72 77L80 75.5"');
    expect(approval).toContain('rx="3.5" ry="3.5"');
    const error = drawn("slime", "error");
    expect(error).toContain('d="M48 74.5L56.5 77M71.5 77L80 74.5"');
    expect(error).toContain('d="M58 53Q64 59 70 53"');
  });

  test("the mouth opens when the microphone hears", () => {
    expect(drawn("slime", "idle", { listening: true })).toContain('rx="3.75" ry="2.5"');
  });
});

describe("The faces and the poses of the gestures", () => {
  test("a gesture stands the body about the line it stands on: moved, turned, scaled", () => {
    const paths = chibiPaths("slime", 0, 0)!;
    expect(poseTransform(paths, { dx: 0, dy: 9, sx: 1, sy: 1.01, rotate: 0 })).toBe("translate(64 45) rotate(0) scale(1 1.01) translate(-64 -36)");
    // Seen edge-on the body is never quite flat.
    expect(poseTransform(paths, gesturePose("turn", 0.4))).toContain("scale(0.06 1.08)");
  });

  test("joy shuts the eyes in arcs and opens the smile; a startle opens the eyes wide and rounds the mouth", () => {
    const cheer = drawn("slime", "working", { frame: gesture("cheer", 0.26), clip: "cheer" });
    expect(cheer).toContain('data-clip="cheer"');
    expect(cheer.match(/A4.2 4.2 0 0 1/g)).toHaveLength(2);
    expect(cheer).toContain('d="M57.5 56.5A6.5 6.5 0 0 0 70.5 56.5Z"');
    const startle = drawn("slime", "working", { frame: gesture("startle", 0.24) });
    expect(startle.match(/rx="4.3" ry="5.3"/g)).toHaveLength(2);
    expect(startle).toContain('rx="4.6" ry="4.6"');
  });

  test("a shake squeezes the eyes in chevrons, a stretch shuts them, a turn hides the face edge-on", () => {
    const shake = drawn("cat", "working", { frame: gesture("shake", 0.17) });
    expect(shake).toContain('d="M56.5 71.5L49.9 68L56.5 64.5"');
    expect(shake).toContain('d="M71.5 71.5L78.1 68L71.5 64.5"');
    expect(shake).toContain('rx="4" ry="2.2"');
    expect(eyes(drawn("cat", "working", { frame: gesture("stretch", 0.45) }))).toBe(0);
    // Seen edge-on: no face at all, neither its eyes nor a line of its mouth.
    const turned = drawn("cat", "working", { frame: gesture("turn", 0.4) });
    expect(turned).not.toContain('rx="3.4"');
    expect(turned).not.toContain('stroke-width="2.2"');
    expect(turned).toContain('scale(0.06 1.08)');
  });

  test("the blink shuts the eye by a lid that comes down, and lets it open again", () => {
    const shut = drawn("slime", "idle", { blink: 1 });
    expect(eyes(shut)).toBe(0);
    expect(shut.match(/d="M48.5 68L56.5 68"/g)).toHaveLength(1);
    // Halfway, the eye is half its height: still an eye, with its spark gone.
    const halfway = drawn("slime", "idle", { blink: 0.5 });
    expect(halfway.match(/rx="3.4" ry="2.05"/g)).toHaveLength(2);
    expect(halfway).not.toContain('r="1.1"');
    expect(eyes(drawn("slime", "idle", { blink: 0 }))).toBe(2);
  });
});

describe("The frame a chibi shows", () => {
  const rest = { dx: 0, dy: 0, sx: 1, sy: 1, rotate: 0, sway: 0, lid: 0, look: 0, face: "mood" } as const;

  test("a clip drawn in code stands its pose between its keys, and rests before and after", () => {
    expect(chibiFrameOf("slime", "working", null, 5000, false).pose).toEqual(rest);
    expect(chibiFrameOf("slime", "working", { clip: "hop", startedAt: 0 }, -10, false).pose).toEqual(rest);
    expect(chibiFrameOf("slime", "working", { clip: "hop", startedAt: 0 }, 420, false).pose.dy).toBeGreaterThan(8);
    expect(chibiFrameOf("slime", "working", { clip: "hop", startedAt: 0 }, 840, false).pose).toEqual(rest);
    // A clip the chibi does not have lasts nothing.
    expect(chibiFrameOf("bunny", "working", { clip: "leap", startedAt: 0 }, 10, false).pose).toEqual(rest);
  });

  test("the pack shows the sheet of its clip, its puddle in standby, its idle frames at work", () => {
    const leap = chibiFrameOf("sprout", "working", { clip: "leap", startedAt: 0 }, 625, false);
    expect(leap.sheet).toBe("attack");
    expect(leap.frame).toBe(10);
    // The sheets where it jumps are drawn smaller: reached over the zoom of the console.
    expect(leap.scale).toBe(0.52);
    const zooming = chibiFrameOf("sprout", "working", { clip: "leap", startedAt: 0 }, 50, false).scale!;
    expect(zooming).toBeGreaterThan(0.52);
    expect(zooming).toBeLessThan(0.65);
    expect(chibiFrameOf("sprout", "standby", null, 0, false)).toMatchObject({ sheet: "death", frame: 20 });
    expect(chibiFrameOf("sprout", "working", null, 1000, false).frame).toBe(8);
    expect(chibiFrameOf("sprout", "working", null, 1000, true).frame).toBe(0);
    expect(chibiFrameOf("sprout", "idle", null, 1000, false).frame).toBe(0);
  });

  test("the frames of a sheet pass at its rate: a loop starts again, a clip holds its last", () => {
    expect(avatarSheetFrame("idle", 0, false)).toBe(0);
    expect(avatarSheetFrame("idle", 4.4, true)).toBe(0);
    expect(avatarSheetFrame("idle", 4.4, false)).toBe(34);
    expect(avatarSheetFrame("walk", 1, true)).toBe(0);
    expect(avatarSheetFrame("walk", 0.99, true)).toBe(11);
    expect(avatarSheetFrame("attack", -1, true)).toBe(0);
  });

  test("a body that works breathes, unless the Mac asks for less movement", () => {
    expect(chibiFrameOf("slime", "working", null, 375, false).breathe).toBeCloseTo(1.6, 4);
    expect(chibiFrameOf("slime", "working", null, 375, true).breathe).toBe(0);
    expect(chibiFrameOf("slime", "idle", null, 375, false).breathe).toBe(0);
  });
});

describe("The Slime Pousse of the console", () => {
  const sheetFigure = (extra: Record<string, unknown> = {}): string => still({ avatar: "sprout", mood: "working", ...extra });

  test("reads its sheets from the folder of the interface, one cell of 178 by 164 pixels at a time", () => {
    const html = sheetFigure();
    expect(html).toContain('href="chibis/sprout/slime-idle.png"');
    expect(html).toContain('width="1424" height="820"');
    // The cell stands where the shell puts it: the foot of the character on (64, 36), at the scale of rest.
    expect(html).toContain('x="-3.6" y="28.85" width="115.7" height="106.6"');
    expect(html).toContain('viewBox="0 0 178 164"');
    // The tenth frame of the attack sheet is the third of the second row.
    const leap = sheetFigure({ frame: { pose: gesturePose("hop", 99), phase: 0, breathe: 0, sheet: "attack", frame: 10, scale: 0.52 } });
    expect(leap).toContain('href="chibis/sprout/slime-attack.png"');
    expect(leap).toContain('viewBox="356 164 178 164"');
  });

  // What a sheet draws at its widest, in pixels of the sheet, counted from the foot of the character:
  // to the left, to the right, above, below. Read on the five PNGs of the pack with Pillow (a pixel
  // counts from 25 of alpha) on 2026-12-24; the sheets are published unchanged. The probe of the shell
  // measures the same on the real pixels, frame by frame (`framefits`, in tests/native-chibi.test.ts):
  // that measure is the one to trust if the sheets were ever replaced.
  const SHEET_EXTENT: Record<string, readonly [number, number, number, number]> = {
    idle: [-50, 54, 115, 1],
    walk: [-52, 59, 146, 4],
    // The splat of the attack spreads far to the left: that side alone may pass the frame.
    attack: [-98, 64, 147, 5],
    hurt: [-47, 50, 111, 1],
    death: [-61, 68, 111, 2],
  };

  test("every frame of the pack stands inside the frame of the console, its head whole at rest", () => {
    const [footX, footY] = AVATAR_SHEET_FOOT;
    // The square is read from its bottom left corner; the frame of the console from its top left corner.
    const top = 128 - CHIBI_VIEW.y;
    const bottom = 128 - (CHIBI_VIEW.y + CHIBI_VIEW.height);
    for (const entry of AVATAR_SHEETS) {
      const [left, right, above, below] = SHEET_EXTENT[entry.sheet]!;
      const at = entry.scale;
      expect(footY + above * at, `${entry.sheet}: above`).toBeLessThanOrEqual(top);
      expect(footY - below * at, `${entry.sheet}: below`).toBeGreaterThanOrEqual(bottom);
      if (entry.sheet !== "attack") {
        expect(footX + left * at, `${entry.sheet}: left`).toBeGreaterThanOrEqual(CHIBI_VIEW.x);
      }
      expect(footX + right * at, `${entry.sheet}: right`).toBeLessThanOrEqual(CHIBI_VIEW.x + CHIBI_VIEW.width);
      // And the cell the sheet is read from follows that scale.
      expect(avatarSheetCellRect(entry.sheet).height).toBeCloseTo(entry.cell[1] * at, 6);
    }
  });

  test("is recoloured by the light of its pixels: three weights that sum to one at every step", () => {
    const html = sheetFigure();
    expect(html.match(/<feFuncA type="table"/g)).toHaveLength(3);
    // The colours are the tokens of the console, the weights follow the luminance of the tone.
    expect(html).toContain('style="flood-color:var(--signal-yellow)"');
    expect(html).toContain('style="flood-color:var(--slime-ink)"');
    expect(html).toContain('style="flood-color:var(--slime-ivory)"');
    for (const mid of [0.498, 0.716, 0.825, 0.529]) {
      const tables = tritoneTables(mid);
      const columns = [tables.ink, tables.tone, tables.ivory].map((table) => table.split(" ").map(Number));
      expect(columns[0]).toHaveLength(65);
      // Rounded to their hundredth, the three weights still make one, to a cent and a half.
      for (let step = 0; step < 65; step += 1) {
        const sum = columns[0][step]! + columns[1][step]! + columns[2][step]!;
        expect(sum, "light " + step).toBeGreaterThan(0.98);
        expect(sum, "light " + step).toBeLessThan(1.02);
      }
      // A dark pixel is ink, a light one ivory, a pixel of the tone's light is the tone itself.
      expect(columns[0][0]).toBe(1);
      expect(columns[2][64]).toBe(1);
      expect(columns[1][Math.round(mid * 64)], "tone at " + mid).toBeGreaterThan(0.97);
    }
  });
});

describe("What happens around a chibi", () => {
  const event = (before: SlimeMood, after: SlimeMood, listeningBefore = false, listeningAfter = false) =>
    avatarEventBetween(chibiCountsOf(before, listeningBefore), chibiCountsOf(after, listeningAfter));

  test("work that starts, the end of the last work, a failure, a decision asked of the owner", () => {
    expect(event("idle", "working")).toBe("work");
    expect(event("working", "idle")).toBe("done");
    expect(event("working", "standby")).toBe("done");
    expect(event("idle", "error")).toBe("failed");
    expect(event("working", "error")).toBe("failed");
    expect(event("idle", "needs_approval")).toBe("approval");
    // A decision asked while the last work ends outranks its end.
    expect(event("working", "needs_approval")).toBe("approval");
    expect(event("idle", "thinking")).toBeNull();
    expect(event("error", "error")).toBeNull();
    // The owner decided: the work that follows starts like any work.
    expect(event("needs_approval", "working")).toBe("work");
    // Nothing is read before a first state.
    expect(avatarEventBetween(null, chibiCountsOf("working"))).toBeNull();
    // A microphone that opens is work, and its end the end of a work.
    expect(event("idle", "idle", false, true)).toBe("work");
    expect(event("idle", "idle", true, false)).toBe("done");
  });

  test("every chibi answers each event by a clip of its own", () => {
    for (const avatar of AVATARS) {
      for (const clip of Object.values(avatar.events)) {
        expect(avatar.clips, avatar.id + " answers by " + clip).toContain(clip);
      }
      expect(avatar.idle.length, avatar.id).toBeGreaterThan(0);
      for (const clip of avatar.idle) expect(avatar.clips, avatar.id + " idles by " + clip).toContain(clip);
    }
    expect(avatarSpec("slime").events).toEqual({ work: "hop", done: "cheer", failed: "shake", approval: "startle", listening: "nod" });
    expect(avatarSpec("sprout").events.done).toBe("leap");
  });

  test("left alone, it plays a clip of its idle ones and never the same twice", () => {
    for (const avatar of AVATARS) {
      expect(avatarIdleClip(avatar.id, null, () => 0), avatar.id).toBe(avatar.idle[0]);
      expect(avatarIdleClip(avatar.id, avatar.idle[0], () => 0), avatar.id).not.toBe(avatar.idle[0]);
      expect(avatarIdleClip(avatar.id, "not-a-clip", () => 0.999), avatar.id).toBe(avatar.idle[avatar.idle.length - 1]);
    }
  });
});

describe("The names of the chibis and of their clips", () => {
  test("in French and in English, with the straight apostrophe and no em dash", () => {
    expect(AVATARS.map((avatar) => avatarName(avatar.id, "fr"))).toEqual(["Slime", "Slime Pousse", "Chat", "Robot", "Fantôme", "Lapin"]);
    expect(AVATARS.map((avatar) => avatarName(avatar.id, "en"))).toEqual(["Slime", "Sprout Slime", "Cat", "Robot", "Ghost", "Bunny"]);
    expect(avatarName("unknown", "fr")).toBe("Slime");
    for (const avatar of AVATARS) {
      for (const clip of avatar.clips) {
        for (const lang of ["fr", "en"] as const) {
          const name = avatarClipName(clip, lang);
          expect(name.length, clip).toBeGreaterThan(0);
          expect(name).not.toContain(EM_DASH);
          expect(name).not.toContain(CURLY_APOSTROPHE);
        }
      }
    }
    expect(avatarClipName("stretch", "fr")).toBe("S'étire");
    expect(avatarClipName("peek", "en")).toBe("Look around");
    expect(avatarClipName("sleep", "fr")).toBe("Sommeil");
    // A clip without a name of its own is named by its identifier.
    expect(avatarClipName("unknown", "fr")).toBe("unknown");
  });
});

describe("The chibi the owner chose", () => {
  test("is drawn everywhere the window draws one, unless a place names another", () => {
    const within = (avatar: unknown, element: ReactElement): string =>
      renderToStaticMarkup(createElement(AvatarProvider, { avatar }, element));
    expect(within("ghost", createElement(Chibi, { mood: "idle" }))).toContain('data-chibi="ghost"');
    // A place that names its chibi stands apart: the gallery shows the six.
    expect(within("ghost", createElement(ChibiStill, { avatar: "cat", mood: "idle" }))).toContain('data-chibi="cat"');
  });

  test("falls back to the Slime for a value the console does not know", () => {
    const within = (avatar: unknown): string =>
      renderToStaticMarkup(createElement(AvatarProvider, { avatar }, createElement(Chibi, { mood: "idle" })));
    expect(within("7")).toContain('data-chibi="slime"');
    expect(within(undefined)).toContain('data-chibi="slime"');
    expect(DEFAULT_SETTINGS.avatar).toBe("slime");
  });
});

describe("The clock of the chibis", () => {
  test("stands still where there is no page: nothing is scheduled, and nothing is said", () => {
    const seen: number[] = [];
    const leave = subscribeChibiLife(() => seen.push(1));
    expect(readChibiLife()).toEqual({ blinkAt: null, idleAt: null });
    expect(seen).toEqual([]);
    leave();
  });
});

describe("The gallery of the chibis on the page Apparence", () => {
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
    return renderToStaticMarkup(
      createElement(LangProvider, { lang }, createElement(SettingsProvider, { value: bag }, createElement(AppearancePane))),
    ).replaceAll("&#x27;", "'");
  }

  /** The card of a chibi, from the start of its button to its end. */
  function card(html: string, avatar: string): string {
    const start = html.indexOf(`data-chibi="${avatar}"`);
    expect(start, "a figure of " + avatar).toBeGreaterThan(-1);
    return html.slice(html.lastIndexOf("<button", start), html.indexOf("</button>", start));
  }

  /** The names on the buttons of the clips of the preview. */
  function clipButtons(html: string): string[] {
    const clips = html.slice(html.indexOf('class="chibi-clips"'));
    return [...clips.matchAll(/<button type="button" class="btn btn-sm">([^<]+)<\/button>/g)].map((match) => match[1]!);
  }

  test("offers the six chibis in the order of the registry, each by its figure and its name", () => {
    const html = render();
    const gallery = html.slice(html.indexOf(">Chibi</span>"), html.indexOf(">Animations</span>"));
    expect((gallery.match(/role="radio"/g) ?? []).length).toBe(6);
    for (const [index, name] of ["Slime", "Slime Pousse", "Chat", "Robot", "Fantôme", "Lapin"].entries()) {
      expect(card(html, AVATARS[index]!.id)).toContain(">" + name + "<");
    }
    expect(html.indexOf('data-chibi="slime"')).toBeLessThan(html.indexOf('data-chibi="sprout"'));
    expect(html.indexOf('data-chibi="sprout"')).toBeLessThan(html.indexOf('data-chibi="cat"'));
    expect(html.indexOf('data-chibi="cat"')).toBeLessThan(html.indexOf('data-chibi="bunny"'));
    // The figure is decorative, as the picture of a theme: the name under it is what the card is called.
    const cat = card(html, "cat");
    expect(cat).toContain('aria-hidden="true"');
    expect(cat).not.toContain("aria-label");
    expect(cat).toContain("chibi-card-picture");
    expect(cat).toContain('<span class="theme-card-name">Chat</span>');
  });

  test("marks the chosen chibi and no other, the Slime by default", () => {
    const html = render("fr", { avatar: "robot" });
    expect(card(html, "robot")).toMatch(/aria-checked="true"/);
    // The two themes and the chibi.
    expect((html.match(/aria-checked="true"/g) ?? []).length).toBe(3);
    expect(card(html, "robot")).toContain(">Choisi<");
    expect((html.match(/>Choisi</g) ?? []).length).toBe(1);
    // The preview draws the chosen one too.
    expect(html.slice(html.indexOf(">Animations</span>"))).toContain('data-chibi="robot"');
    const byDefault = render("fr");
    expect(card(byDefault, "slime")).toContain(">Choisi<");
    expect(card(byDefault, "cat")).not.toContain(">Choisi<");
  });

  test("gives the chosen chibi a button a clip, named in the language of the interface", () => {
    expect(clipButtons(render("fr", { avatar: "bunny" }))).toEqual([
      "Saut",
      "Joie",
      "Tremble",
      "Sursaut",
      "Acquiesce",
      "Ondule",
      "Regarde autour",
      "S'étire",
      "Tourne",
      "Rebond",
    ]);
    // The pack has the five clips of its sheets.
    expect(clipButtons(render("en", { avatar: "sprout" }))).toEqual(["Rest", "Hop", "Leap", "Hurt", "Sleep"]);
  });

  test("says what the setting does and credits the sprites of the pack", () => {
    const html = render();
    expect(html).toContain("Le personnage qui flotte sur le bureau et signe la fenêtre. Il se change aussi par un clic droit sur lui.");
    expect(html).toContain(
      "Un clic joue l'animation ici. Sur le bureau, elles se jouent depuis le menu de l'icône, et le chibi y répond seul à ce qui se passe.",
    );
    expect(html).toContain("Les sprites du Slime Pousse sont de SpriteCanvas (spritecanvas.com), sous licence CC0.");
    expect(html).toContain(">Animations<");
  });

  test("says the same in English", () => {
    const html = render("en", { avatar: "ghost" });
    expect(html).toContain("The character that floats on the desktop and signs the window. It can also be changed by a right click on it.");
    expect(html).toContain(">Chosen<");
    expect(html).toContain(">Animations<");
    for (const name of ["Slime", "Sprout Slime", "Cat", "Robot", "Ghost", "Bunny"]) expect(html).toContain(">" + name + "<");
    expect(card(html, "ghost")).toContain(">Chosen<");
  });

  test("writes plain French: no em dash, no curly apostrophe, no pictograph", () => {
    const html = render();
    expect(html).not.toContain(EM_DASH);
    expect(html).not.toContain(CURLY_APOSTROPHE);
    expect(html).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});
