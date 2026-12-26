import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  AVATARS,
  AVATAR_PHRASES,
  AVATAR_REST_POSE,
  AVATAR_SHEET_FOOT,
  DEFAULT_SETTINGS,
  avatarClipName,
  avatarClipSeconds,
  avatarEventBetween,
  avatarFidgetClips,
  avatarIdleClip,
  avatarMarkAnchor,
  avatarMarkFrame,
  avatarMarkOf,
  avatarName,
  avatarSheets,
  avatarSheet,
  avatarSheetCellRect,
  avatarSheetForClip,
  avatarSheetFrame,
  avatarSheetRole,
  avatarSpec,
  gesturePose,
  type AvatarId,
  type SlimeMood,
  type ThinnySettings,
} from "@thinnytt/shared";
import { Chibi, AvatarProvider, ChibiStill, chibiCountsOf, chibiFrameOf, chibiSheetHref, clipLeadsMood, speechLines } from "../src/components/Chibi";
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
const gesture = (clip: string, at: number) => ({ pose: gesturePose(clip, at), phase: 0, breathe: 0, sheet: "idle", frame: 0, scale: undefined, mark: "none", markAt: -1 });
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

  test("the pack shows the sheet of its clip while it plays, then the sheet of its state from its first frame", () => {
    const leap = chibiFrameOf("sprout", "working", { clip: "leap", startedAt: 0 }, 625, false);
    expect(leap).toMatchObject({ sheet: "attack", frame: 10, mark: "none" });
    // The sheets where it jumps are drawn smaller: reached over the zoom of the console.
    expect(leap.scale).toBe(0.52);
    const zooming = chibiFrameOf("sprout", "working", { clip: "leap", startedAt: 0 }, 50, false).scale!;
    expect(zooming).toBeGreaterThan(0.52);
    expect(zooming).toBeLessThan(0.65);
    // Standby: the sheet of its end from its first frame, to the puddle of its last.
    expect(chibiFrameOf("sprout", "standby", null, 0, false)).toMatchObject({ sheet: "death", frame: 0, mark: "sleep", markAt: 0 });
    expect(chibiFrameOf("sprout", "standby", null, 40000, false, 0)).toMatchObject({ sheet: "death", frame: 20, markAt: 40 });
    // At work the sheet of its move loops from the moment the work began.
    expect(chibiFrameOf("sprout", "working", null, 500, false, 0)).toMatchObject({ sheet: "walk", frame: 6, mark: "none" });
    expect(chibiFrameOf("sprout", "working", null, 500, false, 450)).toMatchObject({ sheet: "walk", frame: 0 });
    // Under Reduce Motion nothing moves: the first frame of rest, the last of the end in standby, the marks whole and still.
    expect(chibiFrameOf("sprout", "working", null, 500, true, 0)).toMatchObject({ sheet: "idle", frame: 0, markAt: -1 });
    expect(chibiFrameOf("sprout", "standby", null, 500, true, 0)).toMatchObject({ sheet: "death", frame: 20, mark: "sleep", markAt: -1 });
    // At rest the sheet of rest loops.
    expect(chibiFrameOf("sprout", "idle", null, 1000, false, 0).frame).toBe(8);
    expect(chibiFrameOf("sprout", "idle", null, 1000, false).frame).toBe(0);
  });

  test("a clip takes the size of its sheet from the one shown, and holds it to its end: the sheet that follows leaves that one", () => {
    // The Golem lunges at 0.25 from a rest at 0.35.
    const size = (elapsed: number, shown: number, clip = "leap") =>
      chibiFrameOf("golem", "idle", { clip, startedAt: 0 }, elapsed, false, 0, shown).scale!;
    expect(size(0, 0.35)).toBeCloseTo(0.35, 9);
    expect(size(75, 0.35)).toBeGreaterThan(0.25);
    expect(size(75, 0.35)).toBeLessThan(0.35);
    expect(size(150, 0.35)).toBeCloseTo(0.25, 9);
    // The size is held to the last frame of the clip: it is the sheet that follows which changes size.
    expect(size((avatarClipSeconds("golem", "leap") - 0.01) * 1000, 0.35)).toBeCloseTo(0.25, 9);
    // A clip that begins while another size is shown leaves that one, not the size of rest.
    expect(size(0, 0.31, "hop")).toBeCloseTo(0.31, 9);
    expect(size(150, 0.31, "hop")).toBeCloseTo(0.31, 9);
    // After a clip, the sheet of the mood takes its size from the one the clip left.
    expect(chibiFrameOf("golem", "idle", null, 500, false, 500, 0.25).scale).toBeCloseTo(0.25, 9);
    expect(chibiFrameOf("golem", "idle", null, 575, false, 500, 0.25).scale).toBeGreaterThan(0.25);
    expect(chibiFrameOf("golem", "idle", null, 575, false, 500, 0.25).scale).toBeLessThan(0.35);
    expect(chibiFrameOf("golem", "idle", null, 650, false, 500, 0.25).scale).toBeCloseTo(0.35, 9);
  });

  test("a clip of the sheet of the mood is the first run of that sheet: the mood goes on playing it", () => {
    // The hop of a work, the hurt of a failure, the sleep of a standby, and every rest.
    for (const avatar of AVATARS.filter((entry) => entry.sheets)) {
      expect(clipLeadsMood(avatar.id, "hop", "working"), avatar.id).toBe(true);
      expect(clipLeadsMood(avatar.id, "hurt", "error"), avatar.id).toBe(true);
      expect(clipLeadsMood(avatar.id, "sleep", "standby"), avatar.id).toBe(true);
      for (const mood of ["idle", "thinking", "speaking", "needs_approval", "listening"] as const) {
        expect(clipLeadsMood(avatar.id, "rest", mood), `${avatar.id} ${mood}`).toBe(true);
      }
      // The leap of a work that ends returns to rest, and the hop played at rest is only a visit; but
      // the flying eye rests and travels on one sheet, so its hop goes on as its rest.
      expect(clipLeadsMood(avatar.id, "leap", "idle"), avatar.id).toBe(false);
      expect(clipLeadsMood(avatar.id, "hop", "idle"), avatar.id).toBe(avatarSheetRole(avatar.id, "move") === avatarSheetRole(avatar.id, "rest"));
      expect(clipLeadsMood(avatar.id, "sleep", "idle"), avatar.id).toBe(false);
    }
    // A chibi drawn in code has no sheet.
    expect(clipLeadsMood("slime", "hop", "working")).toBe(false);
    expect(clipLeadsMood("sprout", "cheer", "idle")).toBe(false);
  });

  test("each mood has its sheet and its mark, for the nine packs alike", () => {
    for (const avatar of AVATARS.filter((entry) => entry.sheets)) {
      for (const mood of ["idle", "working", "thinking", "speaking", "needs_approval", "error", "standby", "listening"] as const) {
        const frame = chibiFrameOf(avatar.id, mood, null, 30000, false, 0);
        expect(frame.mark, `${avatar.id} ${mood}`).toBe(avatarMarkOf(avatar.id, mood));
        expect(avatarSheet(avatar.id, frame.sheet).sheet, `${avatar.id} ${mood} ${frame.sheet}`).toBe(frame.sheet);
      }
      expect(chibiFrameOf(avatar.id, "working", null, 0, false).sheet, avatar.id).toBe(avatarSheetRole(avatar.id, "move"));
      expect(chibiFrameOf(avatar.id, "standby", null, 0, false).sheet, avatar.id).toBe(avatarSheetRole(avatar.id, "end"));
      expect(chibiFrameOf(avatar.id, "error", null, 0, false).sheet, avatar.id).toBe(avatarSheetRole(avatar.id, "pain"));
    }
    // A chibi drawn in code wears the letters of sleep alone.
    expect(chibiFrameOf("slime", "standby", null, 1000, false, 0)).toMatchObject({ mark: "sleep", markAt: 1 });
    expect(chibiFrameOf("slime", "thinking", null, 1000, false, 0).mark).toBe("none");
    expect(chibiFrameOf("slime", "standby", null, 1000, true, 0).markAt).toBe(-1);
  });

  test("the frames of a sheet pass at its rate: a loop starts again, a clip holds its last", () => {
    expect(avatarSheetFrame("sprout", "idle", 0, false)).toBe(0);
    expect(avatarSheetFrame("sprout", "idle", 4.4, true)).toBe(0);
    expect(avatarSheetFrame("sprout", "idle", 4.4, false)).toBe(34);
    expect(avatarSheetFrame("sprout", "walk", 1, true)).toBe(0);
    expect(avatarSheetFrame("sprout", "walk", 0.99, true)).toBe(11);
    expect(avatarSheetFrame("sprout", "attack", -1, true)).toBe(0);
  });

  test("a body that works breathes, unless the Mac asks for less movement", () => {
    expect(chibiFrameOf("slime", "working", null, 375, false).breathe).toBeCloseTo(1.6, 4);
    expect(chibiFrameOf("slime", "working", null, 375, true).breathe).toBe(0);
    expect(chibiFrameOf("slime", "idle", null, 375, false).breathe).toBe(0);
  });
});

describe("The packs of the console", () => {
  const sheetFigure = (extra: Record<string, unknown> = {}): string => still({ avatar: "sprout", mood: "working", ...extra });

  test("read their sheets from a folder of the interface each, one cell at a time", () => {
    const html = sheetFigure();
    expect(html).toContain('href="chibis/sprout/slime-idle.png"');
    expect(html).toContain('width="1424" height="820"');
    // The cell stands where the shell puts it, read in the coordinates of the page (from the top): the
    // foot of the character on (64, 36) of the square, at the scale of rest, and the image upright.
    expect(html).toContain('x="-3.6" y="-7.45" width="115.7" height="106.6"');
    // Outside the group the page turns over: an image turned over with it would lie on its head.
    expect(html.indexOf('<svg x="-3.6"'), "the sheet before the turned-over group").toBeLessThan(html.indexOf('translate(0 128) scale(1 -1)'));
    expect(html).toContain('viewBox="0 0 178 164"');
    // The tenth frame of the attack sheet is the third of the second row.
    const leap = sheetFigure({ frame: { pose: gesturePose("hop", 99), phase: 0, breathe: 0, sheet: "attack", frame: 10, scale: 0.52, mark: "none", markAt: -1 } });
    expect(leap).toContain('href="chibis/sprout/slime-attack.png"');
    expect(leap).toContain('viewBox="356 164 178 164"');
  });

  test("each from its own folder, under the first word of its own files", () => {
    expect(chibiSheetHref("king", "hop")).toBe("chibis/king/slime-boss-hop.png");
    expect(chibiSheetHref("mech", "shutdown")).toBe("chibis/mech/mech-bot-shutdown.png");
    const expected: Record<string, string[]> = {
      sprout: ["slime-idle", "slime-walk", "slime-attack", "slime-hurt", "slime-death"],
      mushroom: ["mushroom-idle", "mushroom-walk", "mushroom-attack", "mushroom-hurt", "mushroom-death"],
      king: ["slime-boss-idle", "slime-boss-hop", "slime-boss-split", "slime-boss-slam", "slime-boss-death"],
      mech: ["mech-bot-idle", "mech-bot-march", "mech-bot-laser", "mech-bot-overheat", "mech-bot-shutdown"],
      golem: ["golem-idle", "golem-walk", "golem-attack", "golem-hurt", "golem-death"],
      "pix-goblin": ["goblin-idle", "goblin-run", "goblin-attack", "goblin-takehit", "goblin-death"],
      "pix-mushroom": ["mushroom-idle", "mushroom-run", "mushroom-attack", "mushroom-takehit", "mushroom-death"],
      "pix-eye": ["eye-flight", "eye-attack", "eye-takehit", "eye-death"],
      "pix-skeleton": ["skeleton-idle", "skeleton-walk", "skeleton-attack", "skeleton-takehit", "skeleton-death"],
    };
    for (const [id, files] of Object.entries(expected)) {
      for (const file of files) {
        // The file is there, beside its licence and its note.
        expect(existsSync(join(uiRoot, "public", "chibis", id, `${file}.png`)), `${id}/${file}`).toBe(true);
      }
      expect(existsSync(join(uiRoot, "public", "chibis", id, "LICENSE.txt")), id).toBe(true);
      expect(existsSync(join(uiRoot, "public", "chibis", id, "README.md")), id).toBe(true);
      // The first frame of its rest, in each mood that rests on it.
      const html = still({ avatar: id, mood: "idle" });
      expect(html, id).toContain(`href="chibis/${id}/${files[0]}.png"`);
    }
  });

  test("a pack in pixel art is drawn without smoothing, as the shell draws it; a painted pack keeps the smoothing of the browser", () => {
    // The cell of the goblin: 150 pixels at 1.5, its foot on (64, 36) of the square, read from the top.
    // Its sheet of rest holds four frames: the image is four cells wide, not the eight of a full row
    // (stretched to eight, the page showed half of a frame, and the card of the gallery stood empty).
    const goblin = still({ avatar: "pix-goblin", mood: "idle" });
    expect(goblin).toContain('href="chibis/pix-goblin/goblin-idle.png"');
    expect(goblin).toContain('x="-48.5" y="-59.5" width="225" height="225"');
    expect(goblin).toContain('width="600" height="150"');
    expect(goblin).toContain('image-rendering="pixelated"');
    // A sheet of eight frames is eight cells wide, as the painted packs always were.
    const running = still({ avatar: "pix-goblin", mood: "working", frame: chibiFrameOf("pix-goblin", "working", null, 1000, false, 0) });
    expect(running).toContain('href="chibis/pix-goblin/goblin-run.png"');
    expect(running).toContain('width="1200" height="150"');
    // The sheet of the end of the skeleton holds four frames too: four cells wide.
    const dead = still({ avatar: "pix-skeleton", mood: "standby", frame: chibiFrameOf("pix-skeleton", "standby", null, 2000, false, 0) });
    expect(dead).toContain('href="chibis/pix-skeleton/skeleton-death.png"');
    expect(dead).toContain('width="600" height="150"');
    expect(dead).toContain('image-rendering="pixelated"');
    expect(still({ avatar: "pix-eye", mood: "working" })).toContain('href="chibis/pix-eye/eye-flight.png"');
    expect(still({ avatar: "pix-skeleton", mood: "standby" })).toContain('image-rendering="pixelated"');
    expect(sheetFigure()).not.toContain('image-rendering="pixelated"');
    expect(still({ avatar: "golem", mood: "idle" })).not.toContain('image-rendering="pixelated"');
  });

  // What a sheet draws at its widest, in pixels of the sheet, counted from the foot of the character:
  // to the left, to the right, above, below. Read on the PNGs of each pack with Pillow (a pixel
  // counts from 25 of alpha) on 2026-12-24; the sheets are published unchanged. The probe of the shell
  // measures the same on the real pixels, frame by frame (`framefits`, in tests/native-chibi.test.ts):
  // that measure is the one to trust if the sheets were ever replaced.
  const PACK_EXTENT: Record<string, Record<string, readonly [number, number, number, number]>> = {
    sprout: {
      idle: [-50, 54, 115, 1],
      walk: [-52, 59, 146, 4],
      // The splat of the attack spreads far to the left: that side alone may pass the frame.
      attack: [-98, 64, 147, 5],
      hurt: [-47, 50, 111, 1],
      death: [-61, 68, 111, 2],
    },
    mushroom: { idle: [-70, 63, 134, 1], walk: [-64, 73, 136, 7], attack: [-96, 88, 127, 7], hurt: [-71, 78, 132, 1], death: [-70, 113, 137, 6] },
    king: { idle: [-119, 124, 216, 0], hop: [-124, 124, 212, 8], split: [-124, 124, 199, 28], slam: [-124, 124, 217, 15], death: [-122, 124, 205, 4] },
    mech: { idle: [-80, 57, 196, 0], march: [-91, 58, 201, 1], laser: [-124, 124, 199, 2], overheat: [-82, 57, 197, 0], shutdown: [-64, 57, 202, 0] },
    golem: { idle: [-103, 103, 221, 1], walk: [-126, 116, 229, 13], attack: [-115, 101, 265, 24], hurt: [-118, 95, 226, 1], death: [-143, 133, 223, 15] },
    // The four packs in pixel art, read the same way. The flying eye hovers: nothing below its foot.
    "pix-goblin": { idle: [-17, 16, 36, 0], run: [-19, 19, 38, 0], attack: [-44, 44, 46, 0], takehit: [-21, 21, 37, 0], death: [-18, 34, 39, 0] },
    "pix-mushroom": { idle: [-12, 11, 37, 0], run: [-14, 12, 39, 0], attack: [-25, 39, 45, 0], takehit: [-32, 11, 43, 0], death: [-12, 16, 37, 0] },
    "pix-eye": { flight: [-20.5, 21.5, 41, -8], attack: [-23.5, 21.5, 40, -9], takehit: [-19.5, 21.5, 40, -7], death: [-26.5, 29.5, 40, 0] },
    "pix-skeleton": { idle: [-24, 21, 51, 0], walk: [-24, 21, 51, 0], attack: [-31, 64, 57, 0], takehit: [-34, 21, 53, 0], death: [-32, 24, 51, 2] },
  };

  test("every frame of every pack stands inside the frame of the console, its head whole; the sheet of its attack alone may pass it", () => {
    const [footX, footY] = AVATAR_SHEET_FOOT;
    // The square is read from its bottom left corner; the frame of the console from its top left corner.
    const top = 128 - CHIBI_VIEW.y;
    const bottom = 128 - (CHIBI_VIEW.y + CHIBI_VIEW.height);
    for (const avatar of AVATARS.filter((entry) => entry.sheets)) {
      const attack = avatarSheetRole(avatar.id, "act");
      for (const entry of avatarSheets(avatar.id)) {
        const at = entry.scale;
        // And the cell the sheet is read from follows its scale.
        expect(avatarSheetCellRect(avatar.id, entry.sheet).height).toBeCloseTo(entry.cell[1] * at, 6);
        // The sheet of the attack alone may pass the frame: it is the one gesture of a pack that splashes.
        if (entry.sheet === attack) continue;
        const [left, right, above, below] = PACK_EXTENT[avatar.id]![entry.sheet]!;
        expect(footY + above * at, `${avatar.id} ${entry.sheet}: above`).toBeLessThanOrEqual(top);
        expect(footY - below * at, `${avatar.id} ${entry.sheet}: below`).toBeGreaterThanOrEqual(bottom);
        expect(footX + left * at, `${avatar.id} ${entry.sheet}: left`).toBeGreaterThanOrEqual(CHIBI_VIEW.x);
        expect(footX + right * at, `${avatar.id} ${entry.sheet}: right`).toBeLessThanOrEqual(CHIBI_VIEW.x + CHIBI_VIEW.width);
      }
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

describe("The marks a pack wears to say its state", () => {
  const IVORY = 'fill="var(--slime-ivory)" stroke="var(--slime-ink)" stroke-width="1.5" stroke-linejoin="round"';
  /** The figure in a mood, read `ms` into it. */
  const marked = (mood: SlimeMood, ms: number, avatar: AvatarId = "sprout"): string =>
    still({ avatar, mood, frame: chibiFrameOf(avatar, mood, null, ms, false, 0) });

  test("a thought: a bubble of ivory closed by ink, two circles that trail towards the head, three dots", () => {
    const html = marked("thinking", 600);
    expect(html).toContain(`<g data-mark="think"><ellipse cx="88" cy="104" rx="12" ry="7" ${IVORY}></ellipse>`);
    expect(html).toContain(`<circle cx="77.5" cy="96" r="2.3" ${IVORY.replace("1.5", "1.3")}></circle>`);
    expect(html).toContain(`<circle cx="73.5" cy="91.5" r="1.4" ${IVORY.replace("1.5", "1.3")}></circle>`);
    expect(html.match(/<circle cx="(82.5|88|93.5)" cy="104" r="1.8" fill="var\(--slime-ink\)" opacity="1"><\/circle>/g)).toHaveLength(3);
    // The dots light one after the other: a fifth of a second in, the first alone is whole.
    expect(marked("thinking", 200).match(/opacity="1"/g)).toHaveLength(1);
    // The mark stands on the upper right its pack gives it.
    expect(marked("thinking", 600, "mech")).toContain('<ellipse cx="98" cy="107" rx="12" ry="7"');
  });

  test("a word: a bubble with a tail towards the head, and three bars that change height", () => {
    const html = marked("speaking", 600);
    expect(html).toContain(`<g data-mark="speak"><path d="M83.9 97.42A12 7 0 1 1 76.41 102.19L74 93Z" ${IVORY}></path>`);
    expect(html.match(/<rect x="(82|86.8|91.6)" y="[0-9.]+" width="2.4" height="[0-9.]+" rx="1.2" fill="var\(--slime-ink\)"><\/rect>/g)).toHaveLength(3);
    expect(html).toContain('x="82" y="100.4" width="2.4" height="7.2"');
    expect(html).toContain('x="86.8" y="101.6" width="2.4" height="4.8"');
    // A step later, the bars stand at other heights.
    expect(marked("speaking", 1000)).not.toContain('height="7.2"');
    expect(marked("speaking", 1000)).not.toContain('height="4.83"');
  });

  test("a decision asked: the bubble and its tail, a question that hops", () => {
    const html = marked("needs_approval", 0);
    expect(html).toContain(`<g data-mark="ask"><path d="M83.9 97.42A12 7 0 1 1 76.41 102.19L74 93Z" ${IVORY}></path>`);
    expect(html).toContain('d="M85.09 106.6A2.7 2.7 0 1 0 88.4 103.29L87.6 101.7"');
    expect(html).toContain('<circle cx="87.5" cy="99.1" r="1.15" fill="var(--slime-ink)"></circle>');
    // Halfway through its hop the sign is lifted.
    expect(marked("needs_approval", 75)).toContain('d="M85.09 108.2A2.7 2.7 0 1 0 88.4 104.89L87.6 103.3"');
    expect(marked("needs_approval", 800)).toContain('d="M85.09 106.6A2.7 2.7 0 1 0 88.4 103.29L87.6 101.7"');
  });

  test("a failure: the bubble and its tail, an exclamation that blinks", () => {
    const shown = marked("error", 400);
    expect(shown).toContain(`<g data-mark="error"><path d="M83.9 97.42A12 7 0 1 1 76.41 102.19L74 93Z" ${IVORY}></path>`);
    expect(shown).toContain('d="M88 107.6L88 102.2"');
    expect(shown).toContain('<circle cx="88" cy="99.2" r="1.15" fill="var(--slime-ink)"></circle>');
    expect(marked("error", 600)).not.toContain("data-mark=");
    // The blink goes on: shown again before the second is over.
    expect(marked("error", 1000)).toContain('data-mark="error"');
  });

  test("standby: three letters of sleep on a halo of ivory, each on the upper right of the one before", () => {
    const html = marked("standby", 40800);
    expect(html).toContain('<g data-mark="sleep"><g opacity="1">');
    const letter =
      'fill="none" stroke-linecap="round" stroke-linejoin="round" stroke="var(--slime-ink)" stroke-width="1.15"></path>';
    expect(html).toContain('<path d="M77.01 97.6L78.99 97.6L77.01 94.4L78.99 94.4" ' + letter);
    expect(html).toContain('<path d="M85.14 104.2L87.86 104.2L85.14 99.8L87.86 99.8" ' + letter.replace("1.15", "1.58"));
    expect(html).toContain('<path d="M93.26 110.8L96.74 110.8L93.26 105.2L96.74 105.2" ' + letter.replace("1.15", "2.02"));
    // A halo under each: the same strokes in ivory, wider.
    expect(html.match(/stroke="var\(--slime-ivory\)" stroke-width="(3.55|3.98|4.42)"/g)).toHaveLength(3);
    // They come one after the other: a fifth of a second in, the first alone is drawn.
    const first = marked("standby", 24900);
    expect(first.match(/<g opacity="1">/g)).toHaveLength(1);
    expect(first.match(/stroke="var\(--slime-ivory\)"/g)).toHaveLength(1);
  });

  test("nothing over a mood that rests or works, and every sign whole under Reduce Motion", () => {
    for (const mood of ["idle", "working", "listening"] as const) expect(marked(mood, 600), mood).not.toContain("data-mark=");
    const still = (mood: SlimeMood): string => stillMarked(mood);
    function stillMarked(mood: SlimeMood): string {
      return drawn("sprout", mood, { frame: chibiFrameOf("sprout", mood, null, 200, true, 0) });
    }
    expect(still("thinking").match(/opacity="1"/g)).toHaveLength(3);
    expect(still("speaking").match(/<rect /g)).toHaveLength(3);
    expect(still("needs_approval")).toContain('cy="99.1"');
    expect(still("error")).toContain('data-mark="error"');
    expect(still("standby").match(/<g opacity="1">/g)).toHaveLength(3);
  });

  test("a chibi drawn in code wears the letters of sleep alone, in standby", () => {
    const sleeping = drawn("slime", "standby", { frame: chibiFrameOf("slime", "standby", null, 1000, false, 0) });
    expect(sleeping).toContain('data-mark="sleep"');
    for (const mood of ["idle", "working", "thinking", "speaking", "needs_approval", "error", "listening"] as const) {
      expect(drawn("cat", mood, { frame: chibiFrameOf("cat", mood, null, 1000, false, 0) }), mood).not.toContain("data-mark=");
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
    expect(AVATARS.map((avatar) => avatarName(avatar.id, "fr"))).toEqual([
      "Slime",
      "Slime Pousse",
      "Champignon",
      "Slime Roi",
      "Mécha",
      "Golem",
      "Gobelin (pixel)",
      "Champignon (pixel)",
      "Œil volant (pixel)",
      "Squelette (pixel)",
      "Chat",
      "Robot",
      "Fantôme",
      "Lapin",
    ]);
    expect(AVATARS.map((avatar) => avatarName(avatar.id, "en"))).toEqual([
      "Slime",
      "Sprout Slime",
      "Mushroom",
      "King Slime",
      "Mech",
      "Golem",
      "Goblin (pixel)",
      "Mushroom (pixel)",
      "Flying eye (pixel)",
      "Skeleton (pixel)",
      "Cat",
      "Robot",
      "Ghost",
      "Bunny",
    ]);
    expect(avatarName("unknown", "fr")).toBe("Slime");
    for (const avatar of AVATARS) {
      for (const clip of avatar.clips) {
        for (const lang of ["fr", "en"] as const) {
          const name = avatarClipName(clip, lang, avatar.id);
          expect(name.length, avatar.id + " " + clip).toBeGreaterThan(0);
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
    expect(readChibiLife()).toEqual({ blinkAt: null, idleAt: null, sayAt: null, sayTick: 0 });
    expect(seen).toEqual([]);
    leave();
  });
});

describe("The life of a chibi drawn from images", () => {
  /** A measure as the page writes it: rounded to its hundredth. */
  const n = (value: number): string => String(Math.round(value * 100) / 100);

  test("a gesture of its body stands the sheet of its mood in a pose, and that sheet goes on playing under it", () => {
    for (const avatar of AVATARS.filter((entry) => entry.sheets)) {
      for (const mood of ["idle", "working", "thinking"] as const) {
        // Without the gesture: the sheet of the mood from the moment it began.
        const plain = chibiFrameOf(avatar.id, mood, null, 900, false, 0);
        for (const clip of ["wiggle", "peek", "stretch", "turn", "bounce"]) {
          const frame = chibiFrameOf(avatar.id, mood, { clip, startedAt: 200 }, 900, false, 0);
          // The sheet, its frame and its size are those of the mood, untouched: the clock of the mood did not restart.
          expect([frame.sheet, frame.frame, frame.scale, frame.mark, frame.markAt], `${avatar.id} ${mood} ${clip}`).toEqual([plain.sheet, plain.frame, plain.scale, plain.mark, plain.markAt]);
          expect(frame.pose, `${avatar.id} ${mood} ${clip}`).toEqual(gesturePose(clip, 0.7));
          expect(avatarClipSeconds(avatar.id, clip)).toBe(avatarClipSeconds("slime", clip));
        }
        // A clip of a sheet replaces the sheet of the mood, stood as it is: no pose comes with a sheet.
        const walk = avatarSheetRole(avatar.id, "move");
        expect(chibiFrameOf(avatar.id, mood, { clip: "hop", startedAt: 700 }, 900, false, 0)).toMatchObject({ sheet: walk, pose: AVATAR_REST_POSE });
        // After the gesture, the mood again, exactly as if nothing had come.
        expect(chibiFrameOf(avatar.id, mood, { clip: "wiggle", startedAt: 0 }, 5000, false, 0)).toEqual(chibiFrameOf(avatar.id, mood, null, 5000, false, 0));
      }
      // Outside the three moods that last, nothing is played: the decision is read before anything is drawn.
      for (const mood of ["error", "needs_approval", "standby", "listening", "speaking"] as const) {
        expect(avatarFidgetClips(avatar.id, mood)).toEqual([]);
      }
    }
  });

  test("the pose of a gesture is written around the foot of the figure, the body turned the other way round from the square of the shell", () => {
    const footX = AVATAR_SHEET_FOOT[0];
    // The foot of the figure in the coordinates of the page, where y grows downwards.
    const footY = 128 - AVATAR_SHEET_FOOT[1];
    const stood = (avatar: string, clip: string, at: number): string =>
      renderToStaticMarkup(createElement(ChibiStill, { avatar: avatar as AvatarId, mood: "working", frame: chibiFrameOf(avatar as AvatarId, "working", { clip, startedAt: 0 }, at, false, 0) }));
    // The lean of a wiggle, 128 ms in: turned by the angle of the pose, negated because the page counts y downwards.
    const lean = gesturePose("wiggle", 0.128);
    expect(lean.rotate).toBeLessThan(0);
    expect(stood("sprout", "wiggle", 128)).toContain(`transform="translate(${n(footX + lean.dx)} ${n(footY - lean.dy)}) rotate(${n(-lean.rotate)}) scale(${n(lean.sx)} ${n(lean.sy)}) translate(${n(-footX)} ${n(-footY)})"`);
    // The crouch of a bounce, 76.8 ms in: the body low, wide and lifted.
    const low = gesturePose("bounce", 0.0768);
    expect(low.dy).toBe(0);
    expect(low.sx).toBeGreaterThan(1);
    expect(stood("pix-goblin", "bounce", 76.8)).toContain(`translate(${n(footX)} ${n(footY)}) rotate(0) scale(${n(low.sx)} ${n(low.sy)}) translate(${n(-footX)} ${n(-footY)})`);
    // A sheet of a clip, and the rest after a gesture: the sheet stands as it is, no transform on its group.
    expect(stood("sprout", "hop", 300)).toMatch(/<g><filter/);
    expect(stood("sprout", "wiggle", 900)).toMatch(/<g><filter/);
    expect(renderToStaticMarkup(createElement(ChibiStill, { avatar: "sprout", mood: "idle" }))).toMatch(/<g><filter/);
  });

  test("a phrase is said in a bubble over the head: ivory closed by ink, its tail pointing at the figure, two lines at the most", () => {
    for (const lang of ["fr", "en"] as const) {
      for (const pool of Object.values(AVATAR_PHRASES)) {
        for (const text of pool[lang]) {
          const lines = speechLines(text);
          expect(lines.length, `${lang} ${text}`).toBeGreaterThanOrEqual(1);
          expect(lines.length, `${lang} ${text}`).toBeLessThanOrEqual(2);
          expect(lines.join(" "), text).toBe(text);
          for (const size of [44, 48, 64]) {
            // The page writes an apostrophe as an entity: both sides are read as plain text.
            const plain = (props: Record<string, unknown>): string => drawn("slime", "idle", { ...props, size }).replaceAll("&#x27;", "'");
            const html = plain({ say: text });
            const start = html.lastIndexOf("<g ", html.indexOf('class="chibi-speech"'));
            expect(start, text).toBeGreaterThan(-1);
            const bubble = html.slice(start);
            expect(bubble, text).toMatch(new RegExp(`^<g class="chibi-speech" data-chibi-speech="${text.replaceAll("?", "\\?")}">`));
            // Ivory under ink, a hairline of ink around the body and the two sides of the tail, the words in ink.
            const ivory = [...bubble.matchAll(/fill="var\(--slime-ivory\)"/g)].map((found) => found.index);
            expect(ivory, text).toHaveLength(2);
            expect(bubble.match(/stroke="var\(--slime-ink\)"/g), text).toHaveLength(2);
            // The outline of the body is drawn before the tail, whose fill spans it: nothing crosses its root.
            const outline = bubble.indexOf('stroke="var(--slime-ink)"');
            expect(outline, text).toBeGreaterThan(ivory[0]!);
            expect(outline, text).toBeLessThan(ivory[1]!);
            expect(bubble, text).toContain(`fill="var(--slime-ink)" font-size="${n((12 * CHIBI_VIEW.width) / size)}" font-weight="500" text-anchor="middle"`);
            expect(bubble.match(/<tspan x="64" y="/g), text).toHaveLength(lines.length);
            for (const line of lines) expect(bubble, text).toContain(`>${line}</tspan>`);
            // The whole bubble stands above the frame of the figure, which lets its overflow show: its tail stops
            // two pixels short of the frame.
            const unit = CHIBI_VIEW.width / size;
            const drawing = bubble.slice(0, bubble.indexOf("<text"));
            for (const [, , y] of drawing.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)) {
              expect(Number(y), `${text} ${size}`).toBeLessThanOrEqual(CHIBI_VIEW.y - 2 * unit);
            }
            expect(drawing, text).toContain(`L64 ${n(CHIBI_VIEW.y - 2 * unit)}`);
            // The figure under it is the one it draws without a word, but for the mark of one that speaks.
            const quiet = html.replace(" is-speaking", "");
            const said = quiet.lastIndexOf("<g ", quiet.indexOf('class="chibi-speech"'));
            expect(quiet.slice(0, said) + quiet.slice(quiet.indexOf("</g>", said) + 4), text).toBe(plain({}));
          }
        }
      }
    }
    // A phrase on its way out is marked: the style fades it. A chibi that says nothing draws no bubble.
    expect(drawn("slime", "idle", { say: "Oui ?", sayLeaving: true })).toContain('class="chibi-speech is-leaving"');
    expect(drawn("sprout", "working")).not.toContain("chibi-speech");
    expect(drawn("slime", "idle", { say: null })).not.toContain("chibi-speech");
    // While it speaks, the figure stands over what follows it in the page: its bubble draws outside its box.
    expect(drawn("slime", "idle", { say: "Oui ?" })).toMatch(/^<svg class="chibi [^"]*is-speaking"/);
    expect(drawn("slime", "idle", { say: null })).not.toContain("is-speaking");
  });

  test("beside the figure, for a chibi set under the top of the window, the bubble holds in the height of its row", () => {
    const long = "Ça ne s'est pas passé comme prévu.";
    expect(speechLines(long)).toHaveLength(2);
    for (const size of [44, 48]) {
      const unit = CHIBI_VIEW.width / size;
      const drawingOf = (text: string): string => {
        const html = drawn("slime", "idle", { say: text, saySide: "beside", size }).replaceAll("&#x27;", "'");
        const start = html.lastIndexOf("<g ", html.indexOf('class="chibi-speech"'));
        return html.slice(start, html.indexOf("<text", start));
      };
      for (const text of ["Oui ?", long]) {
        const drawing = drawingOf(text);
        // Everything stands to the right of the frame, from two pixels of it.
        for (const [, x, y] of drawing.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)) {
          expect(Number(x), `${text} ${size}`).toBeGreaterThanOrEqual(CHIBI_VIEW.x + CHIBI_VIEW.width + 2 * unit - 0.01);
          // And within the height of the row of the brand (66 pixels), the figure 12 pixels under its top.
          expect(Number(y), `${text} ${size}`).toBeGreaterThanOrEqual(CHIBI_VIEW.y - 12 * unit);
          expect(Number(y), `${text} ${size}`).toBeLessThanOrEqual(CHIBI_VIEW.y + 54 * unit);
        }
        // The tip of the tail, at the height of the head.
        expect(drawing, text).toContain(`L${n(CHIBI_VIEW.x + CHIBI_VIEW.width + 2 * unit)} ${n(CHIBI_VIEW.y + 14 * unit)}`);
      }
      // The words begin after the padding of the body, on its left.
      const words = drawn("slime", "idle", { say: "Oui ?", saySide: "beside", size }).replaceAll("&#x27;", "'");
      expect(words).toContain('text-anchor="start"');
      expect(words).toContain(`<tspan x="${n(CHIBI_VIEW.x + CHIBI_VIEW.width + (2 + 6.5 + 10) * unit)}"`);
    }
  });

  test("beside the figure, every phrase holds in the width the column of the sources leaves: three lines of 86 px at the most, and the bubble inside its row", () => {
    // The column is 248 px wide; the bubble starts 134 px from its left edge and keeps 8 px from
    // the other: 106 px of bubble, 86 of words. Cut at 150 like over the head, it left the column.
    for (const pool of Object.values(AVATAR_PHRASES)) {
      for (const lang of ["fr", "en"] as const) {
        for (const text of pool[lang]) {
          const lines = speechLines(text, 86);
          expect(lines.join(" "), text).toBe(text);
          expect(lines.length, `${lang} ${text}`).toBeLessThanOrEqual(3);
          for (const size of [44, 48]) {
            const unit = CHIBI_VIEW.width / size;
            const html = drawn("slime", "idle", { say: text, saySide: "beside", size }).replaceAll("&#x27;", "'");
            const start = html.lastIndexOf("<g ", html.indexOf('class="chibi-speech"'));
            const drawing = html.slice(start, html.indexOf("<text", start));
            for (const [, x, y] of drawing.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)) {
              // Inside the column: the bubble ends where its 8 px of air begin.
              expect(Number(x), `${text} ${size}`).toBeLessThanOrEqual(CHIBI_VIEW.x + CHIBI_VIEW.width + (2 + 6.5 + 106) * unit + 0.01);
              // Inside its row: from 12 px above the figure to 54 px under it.
              expect(Number(y), `${text} ${size}`).toBeGreaterThanOrEqual(CHIBI_VIEW.y - 12 * unit);
              expect(Number(y), `${text} ${size}`).toBeLessThanOrEqual(CHIBI_VIEW.y + 54 * unit);
            }
          }
        }
      }
    }
  });

  test("the bubble comes and goes in 150 ms by opacity alone, and a Mac asked for less movement shows it at once", () => {
    const sheet = readFileSync(join(uiRoot, "src", "console.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    // It takes no click of its own, and the figure that speaks stands over what follows it.
    expect(sheet).toMatch(/\.chibi\.is-speaking\s*\{\s*position: relative;\s*z-index: 3;\s*\}/);
    expect(sheet).toMatch(/\.chibi-speech\s*\{\s*pointer-events: none;\s*animation: chibi-speech-in 150ms ease-out;\s*\}/);
    expect(sheet).toMatch(/\.chibi-speech\.is-leaving\s*\{\s*animation: chibi-speech-out 150ms ease-in forwards;\s*\}/);
    expect(sheet).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.chibi-speech,\s*\.chibi-speech\.is-leaving\s*\{\s*animation: none;\s*\}\s*\}/);
    const moves = sheet.matchAll(/@keyframes (chibi-speech-(?:in|out))\s*\{([\s\S]*?)\n\}/g);
    const names: string[] = [];
    for (const [, name, body] of moves) {
      names.push(name!);
      expect(body, name).not.toMatch(/transform|margin|top|left|width|height|color/);
      expect(body, name).toMatch(/opacity/);
    }
    expect(names.sort()).toEqual(["chibi-speech-in", "chibi-speech-out"]);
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

  /** The names on the buttons of the states of the preview, with the one that is on. */
  function stateButtons(html: string): { name: string; on: boolean }[] {
    const states = html.slice(html.indexOf('class="seg chibi-states"'), html.indexOf('class="chibi-clips"'));
    return [...states.matchAll(/<button type="button" class="seg-btn( is-on)?" aria-pressed="(true|false)">([^<]+)<\/button>/g)].map((match) => ({
      name: match[3]!,
      on: match[2] === "true",
    }));
  }

  test("offers the fourteen chibis in the order of the registry, each by its figure and its name", () => {
    const html = render();
    const gallery = html.slice(html.indexOf(">Chibi</span>"), html.indexOf(">Animations</span>"));
    expect((gallery.match(/role="radio"/g) ?? []).length).toBe(14);
    for (const [index, name] of [
      "Slime",
      "Slime Pousse",
      "Champignon",
      "Slime Roi",
      "Mécha",
      "Golem",
      "Gobelin (pixel)",
      "Champignon (pixel)",
      "Œil volant (pixel)",
      "Squelette (pixel)",
      "Chat",
      "Robot",
      "Fantôme",
      "Lapin",
    ].entries()) {
      expect(card(html, AVATARS[index]!.id)).toContain(">" + name + "<");
    }
    // The Slime first, the five painted packs, the four in pixel art, then the four others drawn in code.
    const place = (avatar: string): number => html.indexOf(`data-chibi="${avatar}"`);
    expect(place("slime")).toBeLessThan(place("sprout"));
    expect(place("sprout")).toBeLessThan(place("mushroom"));
    expect(place("mushroom")).toBeLessThan(place("king"));
    expect(place("king")).toBeLessThan(place("mech"));
    expect(place("mech")).toBeLessThan(place("golem"));
    expect(place("golem")).toBeLessThan(place("pix-goblin"));
    expect(place("pix-goblin")).toBeLessThan(place("pix-mushroom"));
    expect(place("pix-mushroom")).toBeLessThan(place("pix-eye"));
    expect(place("pix-eye")).toBeLessThan(place("pix-skeleton"));
    expect(place("pix-skeleton")).toBeLessThan(place("cat"));
    expect(place("cat")).toBeLessThan(place("bunny"));
    // The figure is decorative, as the picture of a theme: the name under it is what the card is called.
    const cat = card(html, "cat");
    expect(cat).toContain('aria-hidden="true"');
    expect(cat).not.toContain("aria-label");
    expect(cat).toContain("chibi-card-picture");
    expect(cat).toContain('<span class="theme-card-name">Chat</span>');
    // Each pack is drawn at rest from the first frame of its own rest.
    expect(card(html, "golem")).toContain('href="chibis/golem/golem-idle.png"');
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
    // The packs have the five clips of their sheets, named after them when they say more than a hop, then the
    // five gestures their body plays over the sheet of their mood.
    const gestures = (lang: UiLang): string[] => (lang === "fr" ? ["Ondule", "Regarde autour", "S'étire", "Tourne", "Rebond"] : ["Wiggle", "Look around", "Stretch", "Turn", "Bounce"]);
    // What follows the clips of the sheets of a pack: the flying eye has five clips of a sheet over four sheets.
    const afterSheets = (lang: UiLang, avatar: AvatarId): string[] =>
      clipButtons(render(lang, { avatar })).slice(avatarSpec(avatar).clips.filter((clip) => avatarSheetForClip(avatar, clip) !== "").length);
    expect(clipButtons(render("en", { avatar: "sprout" }))).toEqual(["Rest", "Hop", "Leap", "Hurt", "Sleep", ...gestures("en")]);
    expect(clipButtons(render("fr", { avatar: "mushroom" }))).toEqual(["Repos", "Trot", "Attaque", "Blessure", "Sommeil", ...gestures("fr")]);
    expect(clipButtons(render("fr", { avatar: "king" }))).toEqual(["Repos", "Bond", "Fente", "Tape", "Sommeil", ...gestures("fr")]);
    expect(clipButtons(render("fr", { avatar: "mech" }))).toEqual(["Repos", "Marche", "Tir", "Surchauffe", "Extinction", ...gestures("fr")]);
    expect(clipButtons(render("en", { avatar: "mech" }))).toEqual(["Rest", "March", "Shot", "Overheat", "Shutdown", ...gestures("en")]);
    expect(clipButtons(render("fr", { avatar: "golem" }))).toEqual(["Repos", "Marche", "Attaque", "Blessure", "Sommeil", ...gestures("fr")]);
    // The packs in pixel art: a run, a flight, a walk, an attack and a hit taken, named after their sheets.
    expect(clipButtons(render("fr", { avatar: "pix-goblin" }))).toEqual(["Repos", "Course", "Attaque", "Coup reçu", "Sommeil", ...gestures("fr")]);
    expect(clipButtons(render("en", { avatar: "pix-eye" }))).toEqual(["Rest", "Flight", "Attack", "Take hit", "Sleep", ...gestures("en")]);
    expect(clipButtons(render("fr", { avatar: "pix-skeleton" }))).toEqual(["Repos", "Marche", "Attaque", "Coup reçu", "Sommeil", ...gestures("fr")]);
    // Every pack has the same gestures after its own clips, in every language.
    for (const lang of ["fr", "en"] as const) {
      for (const avatar of ["sprout", "mushroom", "king", "mech", "golem", "pix-goblin", "pix-mushroom", "pix-eye", "pix-skeleton"]) {
        expect(afterSheets(lang, avatar), `${lang} ${avatar}`).toEqual(gestures(lang));
      }
    }
  });

  test("gives the chosen chibi a button a state, the eight of them in a known order, rest on by default", () => {
    const expected: [string, string][] = [
      ["Au repos", "Idle"],
      ["Au travail", "Working"],
      ["Réflexion", "Thinking"],
      ["Parle", "Speaking"],
      ["Validation requise", "Needs approval"],
      ["En échec", "Failed"],
      ["En veille", "Standing by"],
      ["À l'écoute", "Listening"],
    ];
    for (const lang of ["fr", "en"] as const) {
      const html = render(lang, { avatar: "golem" });
      const states = stateButtons(html);
      expect(states.map((state) => state.name)).toEqual(expected.map((name) => name[lang === "fr" ? 0 : 1]));
      expect(states.map((state) => state.on)).toEqual([true, false, false, false, false, false, false, false]);
      expect(html).toContain('aria-label="' + (lang === "fr" ? "États" : "States") + '"');
    }
  });

  test("says what the setting does and credits the sprites of the nine packs", () => {
    const html = render();
    expect(html).toContain("Le personnage qui flotte sur le bureau et signe la fenêtre. Il se change aussi par un clic droit sur lui.");
    expect(html).toContain("Un état montre le chibi tel qu'il est alors, une animation joue ce geste ici. Sur le bureau, tout cela se joue seul : il bouge de temps en temps et dit une phrase dans une bulle, selon ce qui se passe.");
    expect(html).toContain(
      "Les sprites des cinq packs peints (Slime Pousse, Champignon, Slime Roi, Mécha, Golem) sont de SpriteCanvas (spritecanvas.com), ceux des quatre en pixel art (Gobelin, Champignon, Œil volant, Squelette) de LuizMelo (luizmelo.itch.io), sous licence CC0.",
    );
    expect(html).toContain(">Animations<");
  });

  test("says the same in English", () => {
    const html = render("en", { avatar: "ghost" });
    expect(html).toContain("The character that floats on the desktop and signs the window. It can also be changed by a right click on it.");
    expect(html).toContain(">Chosen<");
    expect(html).toContain(">Animations<");
    for (const name of ["Slime", "Sprout Slime", "Mushroom", "King Slime", "Mech", "Golem", "Goblin (pixel)", "Mushroom (pixel)", "Flying eye (pixel)", "Skeleton (pixel)", "Cat", "Robot", "Ghost", "Bunny"]) {
      expect(html).toContain(">" + name + "<");
    }
    expect(html).toContain(
      "The sprites of the five painted packs (Sprout Slime, Mushroom, King Slime, Mech, Golem) are by SpriteCanvas (spritecanvas.com), those of the four in pixel art (Goblin, Mushroom, Flying eye, Skeleton) by LuizMelo (luizmelo.itch.io), under the CC0 licence.",
    );
    expect(card(html, "ghost")).toContain(">Chosen<");
  });

  test("writes plain French: no em dash, no curly apostrophe, no pictograph", () => {
    const html = render();
    expect(html).not.toContain(EM_DASH);
    expect(html).not.toContain(CURLY_APOSTROPHE);
    expect(html).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});
