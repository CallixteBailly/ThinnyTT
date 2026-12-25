import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import {
  AVATARS,
  AVATAR_BLINK_SECONDS,
  AVATAR_BLINK_SOONEST,
  AVATAR_BLINK_SPREAD,
  AVATAR_IDS,
  AVATAR_IDLE_SOONEST,
  AVATAR_IDLE_SPREAD,
  AVATAR_MARK,
  AVATAR_MARK_MOVE,
  AVATAR_NAMES,
  AVATAR_PHRASES,
  AVATAR_PHRASE_LONGEST,
  AVATAR_REST_POSE,
  AVATAR_SAY_EVENT_LEAST,
  AVATAR_SAY_LEAST,
  AVATAR_SAY_MOST,
  AVATAR_SAY_SLEEP_EVERY,
  AVATAR_SAY_SOONEST,
  AVATAR_SAY_SPREAD,
  AVATAR_SHEET_FOOT,
  AVATAR_STATES,
  AVATAR_ZOOM_SECONDS,
  CLIP_NAMES,
  DEFAULT_SETTINGS,
  GESTURE_FACES,
  GESTURE_KEYS,
  GESTURE_SECONDS,
  avatarClipName,
  avatarClipSeconds,
  avatarEventBetween,
  avatarFidgetClip,
  avatarFidgetClips,
  avatarIdleClip,
  avatarMarkAnchor,
  avatarMarkFrame,
  avatarMarkOf,
  avatarName,
  avatarOccasionOf,
  avatarOccasionOfEvent,
  avatarPhrase,
  avatarPhraseAt,
  avatarPhraseOfTick,
  avatarPoseHidesFace,
  avatarRestScale,
  avatarSaySeconds,
  avatarSheet,
  avatarSheetCellRect,
  avatarSheetForClip,
  avatarSheetFrame,
  avatarSheetRole,
  avatarSheetScaleAt,
  avatarSheetStand,
  avatarSheets,
  avatarSpec,
  avatarStateFrame,
  avatarStateOf,
  consoleEase,
  gesturePose,
  normalizeAvatarId,
  AVATAR_FIDGET_MOODS,
  type AvatarCounts,
  type AvatarEvent,
  type AvatarOccasion,
  type GestureClip,
  type GestureKey,
  type SlimeMood,
} from "../src/index";

const EVENTS: readonly AvatarEvent[] = ["work", "done", "failed", "approval", "listening"];
const CHANNELS = ["dx", "dy", "sx", "sy", "rotate", "sway", "lid", "look"] as const;
const nearly = (a: number, b: number) => Math.abs(a - b) < 0.0005;
const EM_DASH = String.fromCharCode(0x2014);
const CURLY_APOSTROPHE = String.fromCharCode(0x2019);
// The eight values that move are those of rest.
const atRest = (key: GestureKey) => CHANNELS.every((channel) => nearly(key[channel], channel === "sx" || channel === "sy" ? 1 : 0));
const samePose = (a: GestureKey, b: GestureKey) => CHANNELS.every((channel) => nearly(a[channel], b[channel]));
const GESTURES = Object.keys(GESTURE_SECONDS) as GestureClip[];
const SPRITES = AVATARS.filter((avatar) => avatar.sheets);
const MOODS: readonly SlimeMood[] = ["idle", "working", "thinking", "speaking", "needs_approval", "error", "standby", "listening"];
/** The state of a mood read `seconds` after it began. */
const stateAt = (id: string, mood: SlimeMood, seconds: number) => avatarStateFrame(id, mood, 0, seconds * 1000);

describe("the chibis", () => {
  test("the Slime is the default, and the first of the list", () => {
    expect(DEFAULT_SETTINGS.avatar).toBe("slime");
    expect(AVATAR_IDS[0]).toBe("slime");
    expect(AVATARS.map((avatar) => avatar.id)).toEqual([...AVATAR_IDS]);
  });

  test("an unknown chibi falls back to the Slime", () => {
    expect(normalizeAvatarId("bunny")).toBe("bunny");
    for (const value of ["dragon", "", undefined, null, 7, {}, "SLIME", " slime "]) {
      expect(normalizeAvatarId(value), String(value)).toBe("slime");
    }
    expect(avatarSpec("robot").id).toBe("robot");
    expect(avatarSpec("later").id).toBe("slime");
    expect(avatarSpec(undefined).id).toBe("slime");
  });

  test("each chibi answers every event, and rests, with one of its own clips", () => {
    expect(AVATARS.length).toBeGreaterThanOrEqual(6);
    for (const avatar of AVATARS) {
      const known = new Set(avatar.clips);
      expect(new Set(avatar.clips).size, avatar.id).toBe(avatar.clips.length);
      expect(avatar.clips.length, avatar.id).toBeGreaterThanOrEqual(5);
      for (const event of EVENTS) {
        expect(known.has(avatar.events[event]), `${avatar.id} answers ${event}`).toBe(true);
      }
      expect(avatar.idle.length, avatar.id).toBeGreaterThan(0);
      for (const clip of avatar.idle) {
        expect(known.has(clip), `${avatar.id} rests with ${clip}`).toBe(true);
      }
    }
  });

  test("the chibis drawn in code share the ten gestures, the same length for each", () => {
    const drawn = AVATARS.filter((avatar) => !avatar.sheets);
    expect(drawn.length).toBe(5);
    for (const avatar of drawn) {
      expect([...avatar.clips]).toEqual(Object.keys(GESTURE_SECONDS));
      expect(avatar.idle).toEqual(["wiggle", "peek", "stretch", "turn", "bounce"]);
    }
  });

  test("a gesture is short: half a second at the least, a second and an eighth at the most", () => {
    for (const [clip, seconds] of Object.entries(GESTURE_SECONDS)) {
      expect(seconds, clip).toBeGreaterThanOrEqual(0.5);
      expect(seconds, clip).toBeLessThanOrEqual(1.25);
    }
  });

  test("the nine packs published under CC0 keep their sheets, five each but the flying eye, and play five gestures of their body over them", () => {
    expect(SPRITES.map((avatar) => avatar.id)).toEqual(["sprout", "mushroom", "king", "mech", "golem", "pix-goblin", "pix-mushroom", "pix-eye", "pix-skeleton"]);
    for (const avatar of SPRITES) {
      expect(avatar.clips, avatar.id).toEqual(["rest", "hop", "leap", "hurt", "sleep", "wiggle", "peek", "stretch", "turn", "bounce"]);
      // At rest a pack walks, attacks and stirs its body; the flying eye, whose walk is its flight, leaves the walk out.
      const idle = avatar.id === "pix-eye" ? ["leap", "wiggle", "peek", "stretch", "turn", "bounce"] : ["hop", "leap", "wiggle", "peek", "stretch", "turn", "bounce"];
      expect(avatar.idle, avatar.id).toEqual(idle);
      expect(avatar.idle, avatar.id).not.toContain("rest");
      expect(avatar.idle, avatar.id).not.toContain("hurt");
      expect(avatar.idle, avatar.id).not.toContain("sleep");
      expect(avatar.events, avatar.id).toEqual({ work: "hop", done: "leap", failed: "hurt", approval: "hop", listening: "rest" });
      const pack = avatar.pack!;
      expect(pack.sheets, avatar.id).toHaveLength(avatar.id === "pix-eye" ? 4 : 5);
      // Each sheet is a file of its folder, and each part one of its sheets.
      const names = new Set(pack.sheets.map((entry) => entry.sheet));
      for (const entry of pack.sheets) {
        expect(existsSync(new URL(`../../ui/public/chibis/${avatar.id}/${pack.file}-${entry.sheet}.png`, import.meta.url)), `${avatar.id} ${entry.sheet}`).toBe(true);
      }
      for (const role of ["rest", "move", "act", "pain", "end"] as const) {
        expect(names.has(avatarSheetRole(avatar.id, role)), `${avatar.id} ${role}`).toBe(true);
      }
      expect(avatarSheets(avatar.id)).toBe(pack.sheets);
      expect(avatarSheetForClip(avatar.id, "rest")).toBe(pack.roles.rest);
      expect(avatarSheetForClip(avatar.id, "hop")).toBe(pack.roles.move);
      expect(avatarSheetForClip(avatar.id, "leap")).toBe(pack.roles.act);
      expect(avatarSheetForClip(avatar.id, "hurt")).toBe(pack.roles.pain);
      expect(avatarSheetForClip(avatar.id, "sleep")).toBe(pack.roles.end);
      expect(avatarSheetForClip(avatar.id, "cheer")).toBe("");
      // The gestures of its body play no sheet: the sheet of the mood goes on under them.
      for (const gesture of ["wiggle", "peek", "stretch", "turn", "bounce"]) {
        expect(avatarSheetForClip(avatar.id, gesture), `${avatar.id} ${gesture}`).toBe("");
        expect(avatarClipSeconds(avatar.id, gesture), `${avatar.id} ${gesture}`).toBe(GESTURE_SECONDS[gesture as GestureClip]);
      }
    }
    // A chibi drawn in code has no sheet and no folder.
    expect(avatarSheets("cat")).toEqual([]);
    expect(avatarSheetRole("cat", "rest")).toBe("");
    expect(avatarSheetForClip("cat", "hop")).toBe("");
  });

  test("a gesture starts and ends at rest, and none of its moves lasts more than 200 ms", () => {
    expect(Object.keys(GESTURE_KEYS)).toEqual(Object.keys(GESTURE_SECONDS));
    for (const clip of GESTURES) {
      const keys = GESTURE_KEYS[clip];
      expect(keys.length, clip).toBeGreaterThanOrEqual(4);
      expect(keys[0]!.t, clip).toBe(0);
      expect(keys[keys.length - 1]!.t, clip).toBe(1);
      expect(atRest(keys[0]!), `${clip} starts at rest`).toBe(true);
      expect(atRest(keys[keys.length - 1]!), `${clip} ends at rest`).toBe(true);
      for (let index = 1; index < keys.length; index += 1) {
        const before = keys[index - 1]!;
        const held = keys[index]!;
        expect(held.t, `${clip} key ${index}`).toBeGreaterThan(before.t);
        if (samePose(before, held)) continue;
        expect((held.t - before.t) * GESTURE_SECONDS[clip], `${clip} move ${index}`).toBeLessThanOrEqual(0.2);
      }
      for (const key of keys) {
        expect(Math.abs(key.sway), `${clip} sway`).toBeLessThanOrEqual(1);
        expect(Math.abs(key.look), `${clip} look`).toBeLessThanOrEqual(1);
        expect(key.lid, `${clip} lid`).toBeGreaterThanOrEqual(0);
        expect(key.lid, `${clip} lid`).toBeLessThanOrEqual(1);
        expect(key.sx, `${clip} sx`).toBeGreaterThan(0);
        expect(key.sy, `${clip} sy`).toBeGreaterThan(0);
      }
      // A jump keeps the ears of the tallest chibi (75 points from its foot) inside the square.
      for (const key of keys) {
        expect(key.sy * 75 + key.dy, `${clip} at ${key.t}`).toBeLessThanOrEqual(89);
      }
      expect(["mood", "happy", "wide", "squint"]).toContain(GESTURE_FACES[clip]);
    }
    expect(GESTURE_FACES.cheer).toBe("happy");
    expect(GESTURE_FACES.startle).toBe("wide");
    expect(GESTURE_FACES.shake).toBe("squint");
  });

  test("the curve of the console starts at 0, ends at 1, rises all along and is fast at first", () => {
    expect(consoleEase(0)).toBeCloseTo(0, 9);
    expect(consoleEase(1)).toBeCloseTo(1, 9);
    expect(consoleEase(-1)).toBeCloseTo(0, 9);
    expect(consoleEase(2)).toBeCloseTo(1, 9);
    let previous = 0;
    for (let step = 1; step <= 20; step += 1) {
      const value = consoleEase(step / 20);
      expect(value).toBeGreaterThan(previous);
      previous = value;
    }
    expect(consoleEase(0.5)).toBeGreaterThan(0.75);
  });

  test("a clip of the pack lasts as long as its sheet, a gesture as its length, and a clip a chibi lacks nothing", () => {
    for (const clip of GESTURES) {
      expect(avatarClipSeconds("slime", clip), clip).toBe(GESTURE_SECONDS[clip]);
      expect(avatarClipSeconds("bunny", clip), clip).toBe(GESTURE_SECONDS[clip]);
    }
    expect(avatarClipSeconds("sprout", "hop")).toBe(1);
    expect(avatarClipSeconds("sprout", "leap")).toBe(21 / 16);
    expect(avatarClipSeconds("sprout", "hurt")).toBe(0.5);
    expect(avatarClipSeconds("sprout", "sleep")).toBe(1.5);
    expect(avatarClipSeconds("sprout", "rest")).toBe(35 / 8);
    expect(avatarClipSeconds("sprout", "cheer")).toBe(0);
    expect(avatarClipSeconds("cat", "leap")).toBe(0);
    expect(avatarClipSeconds("slime", "hop ")).toBe(0);
    expect(avatarClipSeconds("dragon", "hop")).toBe(0.84);
    // The other packs read their own sheets.
    expect(avatarClipSeconds("mushroom", "rest")).toBe(21 / 5);
    expect(avatarClipSeconds("king", "leap")).toBe(8 / 12);
    expect(avatarClipSeconds("mech", "hop")).toBe(8 / 10);
    expect(avatarClipSeconds("golem", "sleep")).toBe(24 / 15);
    expect(avatarClipSeconds("mech", "cheer")).toBe(0);
    // The packs in pixel art: four or eight frames, and the flying eye flies in place of a walk.
    expect(avatarClipSeconds("pix-goblin", "rest")).toBe(4 / 6);
    expect(avatarClipSeconds("pix-goblin", "leap")).toBe(8 / 12);
    expect(avatarClipSeconds("pix-mushroom", "hurt")).toBe(4 / 12);
    expect(avatarClipSeconds("pix-eye", "hop")).toBe(8 / 10);
    expect(avatarClipSeconds("pix-skeleton", "sleep")).toBe(4 / 8);
  });

  test("the four packs in pixel art are flagged for a drawing without smoothing, and each of their scales keeps a pixel of art whole", () => {
    const PIXEL = ["pix-goblin", "pix-mushroom", "pix-eye", "pix-skeleton"];
    for (const avatar of SPRITES) {
      expect(avatar.pack!.crisp, avatar.id).toBe(PIXEL.includes(avatar.id));
      if (!avatar.pack!.crisp) continue;
      // Cells of 150 x 150, the art in pixels of 2 x 2, the foot on the same line in every sheet.
      for (const entry of avatar.pack!.sheets) {
        expect(entry.cell, `${avatar.id} ${entry.sheet}`).toEqual([150, 150]);
        expect(entry.pivot[1], `${avatar.id} ${entry.sheet}`).toBe(101);
        expect(entry.frames, `${avatar.id} ${entry.sheet}`).toBeGreaterThanOrEqual(4);
        expect(entry.fps, `${avatar.id} ${entry.sheet}`).toBeGreaterThanOrEqual(6);
        // A pixel of the art (2 x 2 in its sheet) covers a whole number of pixels on a Retina screen
        // (two a point): four for each point of the scale.
        expect(Number.isInteger(entry.scale * 4), `${avatar.id} ${entry.sheet}`).toBe(true);
        expect(entry.scale, `${avatar.id} ${entry.sheet}`).toBeGreaterThanOrEqual(1);
      }
    }
    // The flying eye rests and works on its flight.
    expect(avatarSheetRole("pix-eye", "rest")).toBe("flight");
    expect(avatarSheetRole("pix-eye", "move")).toBe("flight");
    expect(avatarClipSeconds("pix-eye", "rest")).toBe(avatarClipSeconds("pix-eye", "hop"));
  });

  test("the sheets where a pack jumps are drawn smaller than the rest, and a sheet takes its size from the one shown before", () => {
    for (const avatar of SPRITES) {
      const sheets = avatarSheets(avatar.id);
      expect(sheets.map((entry) => entry.sheet), avatar.id).toEqual(avatar.pack!.sheets.map((entry) => entry.sheet));
      for (const entry of sheets) {
        // Eight frames at the least for the painted packs, four for those in pixel art.
        expect(entry.frames, `${avatar.id} ${entry.sheet}`).toBeGreaterThanOrEqual(avatar.pack!.crisp ? 4 : 8);
        expect(entry.fps, `${avatar.id} ${entry.sheet}`).toBeGreaterThanOrEqual(5);
        expect(entry.perRow, `${avatar.id} ${entry.sheet}`).toBe(8);
        // Small enough to stand inside the frame of the console, large enough to be seen.
        expect(entry.scale, `${avatar.id} ${entry.sheet}`).toBeGreaterThan(0.2);
        if (avatar.pack!.crisp) {
          // A pixel of art of 2 x 2, at the least two pixels of a Retina screen.
          expect(entry.scale, `${avatar.id} ${entry.sheet}`).toBeGreaterThanOrEqual(1);
        } else {
          expect(entry.scale, `${avatar.id} ${entry.sheet}`).toBeLessThanOrEqual(0.72);
        }
      }
      expect(avatarRestScale(avatar.id)).toBe(avatarSheet(avatar.id, avatarSheetRole(avatar.id, "rest")).scale);
      const move = avatarSheetRole(avatar.id, "move");
      const rest = avatarRestScale(avatar.id);
      const own = avatarSheet(avatar.id, move).scale;
      // From the size of rest when nothing was shown: that size at the start, the size of the sheet
      // at the end of the zoom, and it holds there.
      expect(avatarSheetScaleAt(avatar.id, move, 0), avatar.id).toBeCloseTo(rest, 9);
      if (own !== rest) {
        expect(avatarSheetScaleAt(avatar.id, move, 0.075), avatar.id).toBeGreaterThan(Math.min(own, rest));
        expect(avatarSheetScaleAt(avatar.id, move, 0.075), avatar.id).toBeLessThan(Math.max(own, rest));
      }
      expect(avatarSheetScaleAt(avatar.id, move, AVATAR_ZOOM_SECONDS), avatar.id).toBeCloseTo(own, 9);
      expect(avatarSheetScaleAt(avatar.id, move, 5), avatar.id).toBeCloseTo(own, 9);
      // From the size of another sheet: that size gives way to it, and nothing pops in between.
      expect(avatarSheetScaleAt(avatar.id, move, 0, 0.4), avatar.id).toBeCloseTo(0.4, 9);
      if (own !== 0.4) {
        expect(avatarSheetScaleAt(avatar.id, move, 0.075, 0.4), avatar.id).toBeGreaterThan(Math.min(own, 0.4));
        expect(avatarSheetScaleAt(avatar.id, move, 0.075, 0.4), avatar.id).toBeLessThan(Math.max(own, 0.4));
      }
      expect(avatarSheetScaleAt(avatar.id, move, 1, 0.4), avatar.id).toBeCloseTo(own, 9);
      // A sheet a chibi does not have is its first one, at the size of rest.
      expect(avatarSheetScaleAt(avatar.id, "later", 1), avatar.id).toBeCloseTo(rest, 9);
    }
    // The Slime Pousse jumps at 0.52 from a rest at 0.65, and keeps that size as long as it jumps.
    expect(avatarRestScale("sprout")).toBe(0.65);
    expect(avatarSheetScaleAt("sprout", "walk", 0.5)).toBeCloseTo(0.52, 9);
    expect(avatarSheetScaleAt("sprout", "walk", 0.9)).toBeCloseTo(0.52, 9);
    expect(avatarSheetScaleAt("sprout", "idle", 2)).toBeCloseTo(0.65, 9);
  });

  test("the foot of every pack stands where the drawn chibis stand, whatever the scale", () => {
    const [footX, footY] = [64, 36];
    for (const avatar of SPRITES) {
      for (const entry of avatar.pack!.sheets) {
        for (const scale of [entry.scale, 0.66]) {
          const cell = avatarSheetCellRect(avatar.id, entry.sheet, scale);
          expect(cell.x + entry.pivot[0] * scale, `${avatar.id} ${entry.sheet}`).toBeCloseTo(footX, 6);
          // The pivot is counted from the top of the cell, the view from its bottom.
          expect(cell.y + cell.height - entry.pivot[1] * scale, `${avatar.id} ${entry.sheet}`).toBeCloseTo(footY, 6);
          expect(cell.width).toBeCloseTo(entry.cell[0] * scale, 6);
          expect(cell.height).toBeCloseTo(entry.cell[1] * scale, 6);
        }
        expect(avatarSheetCellRect(avatar.id, entry.sheet).width).toBeCloseTo(avatarSheetCellRect(avatar.id, entry.sheet, entry.scale).width, 6);
      }
    }
  });

  test("a pose stands on its keys, and between two it follows the curve of the console; outside its clip it rests", () => {
    for (const clip of GESTURES) {
      const keys = GESTURE_KEYS[clip];
      const seconds = GESTURE_SECONDS[clip];
      for (const elapsed of [-1, 0, seconds, seconds + 0.01, 99]) {
        expect(gesturePose(clip, elapsed), `${clip} at ${elapsed}`).toEqual(AVATAR_REST_POSE);
      }
      for (const key of keys.slice(1, -1)) {
        const pose = gesturePose(clip, key.t * seconds);
        for (const channel of CHANNELS) {
          expect(pose[channel], `${clip} key ${key.t} ${channel}`).toBeCloseTo(key[channel], 6);
        }
        expect(pose.face, `${clip} key ${key.t}`).toBe(GESTURE_FACES[clip]);
      }
      // Halfway between two keys the pose is past the middle of the move: the curve is fast at first.
      const [first, second] = keys;
      const between = gesturePose(clip, ((first!.t + second!.t) / 2) * seconds);
      for (const channel of CHANNELS) {
        if (nearly(first![channel], second![channel])) continue;
        const place = (between[channel]! - first![channel]) / (second![channel] - first![channel]);
        expect(place, `${clip} ${channel}`).toBeGreaterThan(0.5);
        expect(place, `${clip} ${channel}`).toBeLessThan(1);
      }
    }
    // A clip that does not exist rests, with the face of its mood.
    expect(gesturePose("later", 0.4)).toEqual(AVATAR_REST_POSE);
    expect(gesturePose("hop ", 0.4)).toEqual(AVATAR_REST_POSE);
  });

  test("seen edge-on, a body hides its face; at rest and in the other gestures it shows it", () => {
    expect(avatarPoseHidesFace(AVATAR_REST_POSE)).toBe(false);
    expect(avatarPoseHidesFace(gesturePose("turn", GESTURE_SECONDS.turn * 0.5))).toBe(true);
    for (const clip of GESTURES) {
      if (clip === "turn") continue;
      for (const moment of [0.25, 0.5, 0.75]) {
        expect(avatarPoseHidesFace(gesturePose(clip, GESTURE_SECONDS[clip] * moment)), `${clip} at ${moment}`).toBe(false);
      }
    }
    // A third of its width is the line.
    expect(avatarPoseHidesFace({ ...AVATAR_REST_POSE, sx: 0.36 })).toBe(false);
    expect(avatarPoseHidesFace({ ...AVATAR_REST_POSE, sx: 0.34 })).toBe(true);
  });

  test("the frame of a sheet passes at the rate of the sheet: a loop starts again, a clip holds its last", () => {
    for (const avatar of SPRITES) {
      for (const entry of avatar.pack!.sheets) {
        const lap = entry.frames / entry.fps;
        expect(avatarSheetFrame(avatar.id, entry.sheet, 0, true), entry.sheet).toBe(0);
        expect(avatarSheetFrame(avatar.id, entry.sheet, -1, false), entry.sheet).toBe(0);
        expect(avatarSheetFrame(avatar.id, entry.sheet, 0.5 / entry.fps, true), entry.sheet).toBe(0);
        expect(avatarSheetFrame(avatar.id, entry.sheet, 1.5 / entry.fps, true), entry.sheet).toBe(1);
        expect(avatarSheetFrame(avatar.id, entry.sheet, lap - 0.5 / entry.fps, false), entry.sheet).toBe(entry.frames - 1);
        // A whole lap brings the first frame again to a loop, and leaves the last to a clip.
        expect(avatarSheetFrame(avatar.id, entry.sheet, lap, true), entry.sheet).toBe(0);
        expect(avatarSheetFrame(avatar.id, entry.sheet, lap, false), entry.sheet).toBe(entry.frames - 1);
        expect(avatarSheetFrame(avatar.id, entry.sheet, 3 * lap, true), entry.sheet).toBe(0);
        expect(avatarSheetFrame(avatar.id, entry.sheet, 99, false), entry.sheet).toBe(entry.frames - 1);
      }
      // A sheet a chibi does not have is its first one.
      expect(avatarSheetFrame(avatar.id, "later", 3, false), avatar.id).toBe(avatarSheetFrame(avatar.id, avatar.pack!.sheets[0]!.sheet, 3, false));
    }
    expect(avatarSheetFrame("cat", "idle", 3, true)).toBe(0);
    expect(avatarSheetFrame("slime", "", 3, false)).toBe(0);
  });

  test("every mood has its state: a sheet, a rate, and what is drawn over it", () => {
    expect(Object.keys(AVATAR_STATES).sort()).toEqual([...MOODS].sort());
    expect(AVATAR_STATES.idle).toEqual({ sheet: "rest", rate: 1, replay: 0, mark: "none" });
    expect(AVATAR_STATES.working).toEqual({ sheet: "move", rate: 1, replay: 0, mark: "none" });
    expect(AVATAR_STATES.thinking).toEqual({ sheet: "rest", rate: 0.5, replay: 0, mark: "think" });
    expect(AVATAR_STATES.speaking).toEqual({ sheet: "rest", rate: 1, replay: 0, mark: "speak" });
    expect(AVATAR_STATES.needs_approval).toEqual({ sheet: "rest", rate: 1, replay: 0, mark: "ask" });
    expect(AVATAR_STATES.error).toEqual({ sheet: "pain", rate: 1, replay: 1.4, mark: "error" });
    expect(AVATAR_STATES.standby).toEqual({ sheet: "end", rate: 1, replay: 0, mark: "sleep" });
    expect(AVATAR_STATES.listening).toEqual({ sheet: "rest", rate: 1, replay: 0, mark: "none" });
    for (const mood of MOODS) {
      expect(avatarStateOf(mood)).toBe(AVATAR_STATES[mood]);
      for (const avatar of SPRITES) {
        expect(avatarMarkOf(avatar.id, mood), `${avatar.id} ${mood}`).toBe(AVATAR_STATES[mood].mark);
      }
      // A chibi drawn in code says its state with its face: only the letters of sleep are drawn over it.
      expect(avatarMarkOf("slime", mood)).toBe(mood === "standby" ? "sleep" : "none");
      expect(avatarMarkOf("bunny", mood)).toBe(mood === "standby" ? "sleep" : "none");
    }
    expect(avatarStateOf("later" as SlimeMood)).toBe(AVATAR_STATES.idle);
  });

  test("in a mood that rests or works the sheet of the state loops from its first frame; thinking reads it at half its rate", () => {
    for (const avatar of SPRITES) {
      for (const mood of ["idle", "working", "speaking", "needs_approval", "listening"] as const) {
        const name = avatarSheetRole(avatar.id, avatarStateOf(mood).sheet);
        const entry = avatarSheet(avatar.id, name);
        // The mood begins at the size of rest and reaches the size of its sheet over the motion of the console.
        expect(stateAt(avatar.id, mood, 0), `${avatar.id} ${mood}`).toEqual({ sheet: name, frame: 0, scale: avatarRestScale(avatar.id) });
        expect(stateAt(avatar.id, mood, 1).scale, `${avatar.id} ${mood}`).toBe(entry.scale);
        expect(stateAt(avatar.id, mood, 0.5 / entry.fps).frame, `${avatar.id} ${mood}`).toBe(0);
        expect(stateAt(avatar.id, mood, 1.5 / entry.fps).frame, `${avatar.id} ${mood}`).toBe(1);
        expect(stateAt(avatar.id, mood, (entry.frames + 0.5) / entry.fps).frame, `${avatar.id} ${mood}`).toBe(0);
        expect(stateAt(avatar.id, mood, 400).frame, `${avatar.id} ${mood} far on`).toBeGreaterThanOrEqual(0);
        expect(stateAt(avatar.id, mood, 400).frame, `${avatar.id} ${mood} far on`).toBeLessThan(entry.frames);
      }
      const think = avatarSheet(avatar.id, avatarSheetRole(avatar.id, "rest"));
      expect(stateAt(avatar.id, "thinking", 0).frame).toBe(0);
      expect(stateAt(avatar.id, "thinking", 1.9 / think.fps).frame).toBe(0);
      expect(stateAt(avatar.id, "thinking", 2.1 / think.fps).frame).toBe(1);
      // The sheet of a move is the sheet of its hop.
      expect(stateAt(avatar.id, "working", 0).sheet).toBe(avatarSheetForClip(avatar.id, "hop"));
    }
    // A mood that began before the clock is read from its first frame.
    expect(avatarStateFrame("sprout", "idle", 5000, 1000).frame).toBe(0);
  });

  test("a sheet drawn at another size than the one shown before is reached over the motion of the console, never at once", () => {
    // From the size of rest when nothing tells the size shown before.
    expect(stateAt("sprout", "working", 0).scale).toBe(0.65);
    expect(stateAt("sprout", "working", 0.075).scale).toBeGreaterThan(0.52);
    expect(stateAt("sprout", "working", 0.075).scale).toBeLessThan(0.65);
    expect(stateAt("sprout", "working", 0.15).scale).toBe(0.52);
    // From the size it showed: a hop that ends small leads to a rest that grows back.
    const rest = (seconds: number) => avatarStateFrame("sprout", "idle", 0, seconds * 1000, 0.52).scale;
    expect(rest(0)).toBe(0.52);
    expect(rest(0.075)).toBeGreaterThan(0.52);
    expect(rest(0.075)).toBeLessThan(0.65);
    expect(rest(0.15)).toBe(0.65);
    expect(rest(40)).toBe(0.65);
    // A sheet that plays again keeps the size it reached.
    const hurt = avatarSheet("golem", "hurt").scale;
    const again = (seconds: number) => avatarStateFrame("golem", "error", 0, seconds * 1000, 0.31).scale;
    expect(again(0)).toBe(0.31);
    expect(again(0.15)).toBe(hurt);
    expect(again(10)).toBe(hurt);
  });

  test("an error plays its sheet once, holds it, then plays it again; standby plays its sheet once and keeps its last frame", () => {
    for (const avatar of SPRITES) {
      const pain = avatarSheet(avatar.id, avatarSheetRole(avatar.id, "pain"));
      const played = pain.frames / pain.fps;
      expect(stateAt(avatar.id, "error", 0).frame).toBe(0);
      expect(stateAt(avatar.id, "error", played - 0.01).frame).toBe(pain.frames - 1);
      expect(stateAt(avatar.id, "error", played + 0.5).frame).toBe(pain.frames - 1);
      expect(stateAt(avatar.id, "error", played + 1.39).frame).toBe(pain.frames - 1);
      // After its wait of 1.4 seconds the sheet starts again.
      expect(stateAt(avatar.id, "error", played + 1.41).frame).toBe(0);
      expect(stateAt(avatar.id, "error", played + 1.4 + 1.5 / pain.fps).frame).toBe(1);
      expect(stateAt(avatar.id, "error", 60).frame).toBeGreaterThanOrEqual(0);

      const end = avatarSheet(avatar.id, avatarSheetRole(avatar.id, "end"));
      expect(stateAt(avatar.id, "standby", 0).frame).toBe(0);
      expect(stateAt(avatar.id, "standby", 0.5 / end.fps).frame).toBe(0);
      expect(stateAt(avatar.id, "standby", (end.frames - 0.5) / end.fps).frame).toBe(end.frames - 1);
      expect(stateAt(avatar.id, "standby", 400)).toEqual({ sheet: end.sheet, frame: end.frames - 1, scale: end.scale });
    }
  });

  test("the marks move in steps of 150 ms and rest between two, and stand inside the frame of every pack", () => {
    const move = AVATAR_MARK_MOVE;
    expect(move).toBeLessThanOrEqual(0.2);
    const near = (values: readonly number[], expected: readonly number[]) => {
      expect(values.length).toBe(expected.length);
      values.forEach((value, index) => expect(value, String(value)).toBeCloseTo(expected[index]!, 9));
    };
    const { least, most } = AVATAR_MARK.bars;
    const height = (share: number) => least + (most - least) * share;

    // A thought: three faint dots, lit one after the other a fifth of a second apart, out together after a second.
    expect(avatarMarkFrame("think", 0).dots).toEqual([0.2, 0.2, 0.2]);
    expect(avatarMarkFrame("think", move / 2).dots[0]).toBeGreaterThan(0.8);
    near(avatarMarkFrame("think", move).dots, [1, 0.2, 0.2]);
    near(avatarMarkFrame("think", 0.2 + move).dots, [1, 1, 0.2]);
    near(avatarMarkFrame("think", 0.4 + move).dots, [1, 1, 1]);
    near(avatarMarkFrame("think", 0.95).dots, [1, 1, 1]);
    near(avatarMarkFrame("think", 1 + move).dots, [0.2, 0.2, 0.2]);
    expect(avatarMarkFrame("think", 1.39).dots).toEqual([0.2, 0.2, 0.2]);
    expect(avatarMarkFrame("think", 1.4).dots).toEqual([0.2, 0.2, 0.2]);
    expect(avatarMarkFrame("think", 1.4 + move).dots[0]).toBeCloseTo(1, 9);

    // A word: three bars, each reaching a new height in a move, holding it, a tenth of a second after the one before.
    expect(avatarMarkFrame("speak", 0).bars).toEqual([height(0.9), height(0.3), height(0.6)]);
    expect(avatarMarkFrame("speak", move).bars[0]).toBeCloseTo(height(0.4), 9);
    expect(avatarMarkFrame("speak", 0.1 + move).bars[1]).toBeCloseTo(height(0.8), 9);
    expect(avatarMarkFrame("speak", 0.2 + move).bars[2]).toBeCloseTo(height(0.3), 9);
    for (let index = 0; index < 3; index += 1) {
      for (let step = 0; step < 8; step += 1) {
        const at = index * 0.1 + step * 0.3;
        const held = avatarMarkFrame("speak", at + move).bars[index]!;
        expect(held).toBeGreaterThanOrEqual(least);
        expect(held).toBeLessThanOrEqual(most);
        // Still through the rest of its step, then somewhere else at the next one.
        expect(avatarMarkFrame("speak", at + 0.29).bars[index]).toBe(held);
        const next = avatarMarkFrame("speak", at + 0.3 + move).bars[index]!;
        expect(Math.abs(next - held), `bar ${index} step ${step}`).toBeGreaterThan(0.5);
      }
    }

    // A question that hops once in a lap of 1.4 seconds, and stands still the rest of it.
    expect(avatarMarkFrame("ask", 0).lift).toBe(0);
    expect(avatarMarkFrame("ask", move / 2).lift).toBeCloseTo(1.6, 9);
    expect(avatarMarkFrame("ask", move).lift).toBe(0);
    expect(avatarMarkFrame("ask", 0.8).lift).toBe(0);
    expect(avatarMarkFrame("ask", 1.4 + move / 2).lift).toBeCloseTo(1.6, 9);

    // An exclamation that blinks twice a second.
    expect(avatarMarkFrame("error", 0).shown).toBe(true);
    expect(avatarMarkFrame("error", 0.49).shown).toBe(true);
    expect(avatarMarkFrame("error", 0.51).shown).toBe(false);
    expect(avatarMarkFrame("error", 0.99).shown).toBe(false);
    expect(avatarMarkFrame("error", 1).shown).toBe(true);

    // Sleep: three letters seated apart, each one whole a quarter of a second after the one before, all gone after 1.5 s.
    const { seats, size, grow } = AVATAR_MARK.sleep;
    const ink = (seconds: number) => avatarMarkFrame("sleep", seconds).letters.map((letter) => letter.alpha);
    expect(ink(0)).toEqual([0, 0, 0]);
    near(ink(move), [1, 0, 0]);
    near(ink(0.25 + move), [1, 1, 0]);
    near(ink(0.5 + move), [1, 1, 1]);
    near(ink(1.5 + move), [0, 0, 0]);
    const letters = avatarMarkFrame("sleep", 1).letters;
    letters.forEach((letter, index) => {
      expect([letter.x, letter.y]).toEqual([...seats[index]!]);
      expect(letter.size).toBe(size + grow * index);
    });

    // Nothing over a mood that has no mark.
    expect(avatarMarkFrame("none", 3)).toEqual({ dots: [0, 0, 0], bars: [], lift: 0, shown: false, letters: [] });

    // Under Reduce Motion every sign is whole and still.
    expect(avatarMarkFrame("think", -1).dots).toEqual([1, 1, 1]);
    for (const held of avatarMarkFrame("speak", -1).bars) expect(held).toBeGreaterThanOrEqual(least);
    for (const held of avatarMarkFrame("speak", -1).bars) expect(held).toBeLessThanOrEqual(most);
    expect(avatarMarkFrame("ask", -1)).toMatchObject({ lift: 0, shown: true });
    expect(avatarMarkFrame("error", -1).shown).toBe(true);
    expect(avatarMarkFrame("sleep", -1).letters.map((letter) => letter.alpha)).toEqual([1, 1, 1]);
    expect(avatarMarkFrame("none", -1).shown).toBe(false);

    // The bubble and the letters of every pack stand on the upper right, inside the frame of the console.
    for (const avatar of SPRITES) {
      const [x, y] = avatarMarkAnchor(avatar.id);
      expect(x - AVATAR_MARK.bubble.rx, avatar.id).toBeGreaterThan(64);
      expect(x + AVATAR_MARK.bubble.rx, avatar.id).toBeLessThanOrEqual(112);
      expect(y - AVATAR_MARK.bubble.ry, avatar.id).toBeGreaterThan(64);
      expect(y + AVATAR_MARK.bubble.ry, avatar.id).toBeLessThanOrEqual(114);
      for (const letter of avatarMarkFrame("sleep", -1).letters) {
        expect(x + letter.x + (letter.size * AVATAR_MARK.sleep.width) / 2, avatar.id).toBeLessThanOrEqual(112);
        expect(y + letter.y + letter.size / 2, avatar.id).toBeLessThanOrEqual(114);
      }
    }
    expect(avatarMarkAnchor("cat")).toEqual([88, 104]);
  });

  test("between two states the chibi reads a failure first, then a decision asked, the end of a work, a work that starts", () => {
    const counts = (running: number, errors: number, approvals: number, sessions: ReadonlyArray<{ status: string }> = []): AvatarCounts => ({
      runningCount: running,
      errorCount: errors,
      pendingApprovalCount: approvals,
      activeSessions: sessions,
    });
    // Nothing is read before a first state, nor without a change.
    expect(avatarEventBetween(null, counts(1, 0, 0))).toBeNull();
    expect(avatarEventBetween(counts(0, 0, 0), undefined)).toBeNull();
    expect(avatarEventBetween(counts(0, 0, 0), counts(0, 0, 0))).toBeNull();
    expect(avatarEventBetween(counts(2, 0, 0), counts(1, 0, 0))).toBeNull();
    expect(avatarEventBetween(counts(0, 1, 0), counts(0, 1, 0))).toBeNull();
    expect(avatarEventBetween(counts(0, 0, 0), counts(1, 0, 0))).toBe("work");
    expect(avatarEventBetween(counts(1, 0, 0), counts(2, 0, 0))).toBe("work");
    expect(avatarEventBetween(counts(1, 0, 0), counts(0, 0, 0))).toBe("done");
    expect(avatarEventBetween(counts(0, 0, 0), counts(0, 1, 0))).toBe("failed");
    expect(avatarEventBetween(counts(0, 0, 0), counts(0, 0, 1))).toBe("approval");
    // The order holds when several happen in one step.
    expect(avatarEventBetween(counts(0, 0, 0), counts(1, 1, 1))).toBe("failed");
    expect(avatarEventBetween(counts(1, 0, 0), counts(0, 1, 0))).toBe("failed");
    expect(avatarEventBetween(counts(1, 0, 0), counts(0, 0, 1))).toBe("approval");
    // A session at work or in error counts as much as the totals.
    expect(avatarEventBetween(counts(0, 0, 0, [{ status: "running" }]), counts(0, 0, 0))).toBe("done");
    expect(avatarEventBetween(counts(0, 0, 0), counts(0, 0, 0, [{ status: "running" }]))).toBe("work");
    expect(avatarEventBetween(counts(0, 0, 0), counts(0, 0, 0, [{ status: "error" }]))).toBe("failed");
    expect(avatarEventBetween(counts(0, 0, 0), counts(0, 0, 0, [{ status: "idle" }]))).toBeNull();
    expect(avatarEventBetween(counts(1, 0, 0), counts(1, 0, 0, [{ status: "running" }]))).toBeNull();
  });

  test("left alone, a chibi plays one of its idle clips, and never the last one twice", () => {
    for (const avatar of AVATARS) {
      const idle = avatar.idle;
      expect(avatarIdleClip(avatar.id, null, () => 0), avatar.id).toBe(idle[0]);
      expect(avatarIdleClip(avatar.id, idle[0], () => 0), avatar.id).not.toBe(idle[0]);
      expect(idle, avatar.id).toContain(avatarIdleClip(avatar.id, idle[idle.length - 1], () => 0.5) ?? "");
      // A pick of one stays on the last clip, a last clip it does not have leaves it the whole choice.
      expect(avatarIdleClip(avatar.id, null, () => 1), avatar.id).toBe(idle[idle.length - 1]);
      expect(avatarIdleClip(avatar.id, "not-a-clip", () => 0.999), avatar.id).toBe(idle[idle.length - 1]);
      expect(idle, avatar.id).toContain(avatarIdleClip(avatar.id, null) ?? "");
    }
    expect(avatarIdleClip("dragon", null, () => 0)).toBe(avatarSpec("slime").idle[0]);
  });

  test("left alone, a chibi keeps stirring while it works or thinks: a pack with the gestures of its body over its sheet, never a sheet that would stop its walk", () => {
    expect([...AVATAR_FIDGET_MOODS]).toEqual(["idle", "working", "thinking"]);
    for (const avatar of AVATARS) {
      expect(avatarFidgetClips(avatar.id, "idle"), avatar.id).toEqual([...avatar.idle]);
      const over = avatar.idle.filter((clip) => avatarSheetForClip(avatar.id, clip) === "");
      expect(avatarFidgetClips(avatar.id, "working"), avatar.id).toEqual(over);
      expect(avatarFidgetClips(avatar.id, "thinking"), avatar.id).toEqual(over);
      // Never over a failure, a decision asked of the owner, a sleep, a microphone or a reply being read.
      for (const mood of ["error", "needs_approval", "standby", "listening", "speaking"] as const) {
        expect(avatarFidgetClips(avatar.id, mood), `${avatar.id} ${mood}`).toEqual([]);
        expect(avatarFidgetClip(avatar.id, mood, null), `${avatar.id} ${mood}`).toBeNull();
      }
      // A chibi drawn in code plays all its idle clips while it works; a pack keeps at least five of them there.
      if (avatar.sheets) expect(over.length, avatar.id).toBe(5);
      else expect(over, avatar.id).toEqual([...avatar.idle]);
      expect(over.length, avatar.id).toBeGreaterThanOrEqual(5);
      // The last clip played is left out, whatever the mood.
      for (const mood of AVATAR_FIDGET_MOODS) {
        const every = avatarFidgetClips(avatar.id, mood);
        expect(avatarFidgetClip(avatar.id, mood, every[0]!, () => 0), `${avatar.id} ${mood}`).not.toBe(every[0]);
        expect(every, `${avatar.id} ${mood}`).toContain(avatarFidgetClip(avatar.id, mood, null, () => 0.999) ?? "");
      }
    }
    expect(avatarFidgetClip("dragon", "working", null, () => 0)).toBe(avatarSpec("slime").idle[0]);
  });

  test("a sheet stands in a pose about its foot: the foot stays where it is, and a scale and a turn read as one matrix", () => {
    const [fx, fy] = AVATAR_SHEET_FOOT;
    const apply = (m: readonly number[], x: number, y: number): [number, number] => [m[0]! * x + m[2]! * y + m[4]!, m[1]! * x + m[3]! * y + m[5]!];
    const rest = avatarSheetStand(AVATAR_REST_POSE);
    [1, 0, 0, 1, 0, 0].forEach((value, index) => expect(rest[index]).toBeCloseTo(value!, 12));
    for (const clip of Object.keys(GESTURE_SECONDS) as GestureClip[]) {
      const seconds = GESTURE_SECONDS[clip];
      for (let step = 0; step <= 20; step += 1) {
        const pose = gesturePose(clip, (seconds * step) / 20);
        const stand = avatarSheetStand(pose);
        // Scaled about the line of the foot and turned about the foot: the foot itself never moves but by dx and dy.
        const [x, y] = apply(stand, fx, fy);
        expect(Math.abs(x - (fx + pose.dx)), `${clip} ${step}`).toBeLessThan(1e-9);
        expect(Math.abs(y - (fy + pose.dy)), `${clip} ${step}`).toBeLessThan(1e-9);
        // A point above the foot is drawn out by sy and swung round by the turn, counter-clockwise.
        const height = 40;
        const [topX, topY] = apply(stand, fx, fy + height);
        const radians = (pose.rotate * Math.PI) / 180;
        expect(Math.abs(topX - (fx + pose.dx - Math.sin(radians) * height * pose.sy)), `${clip} ${step}`).toBeLessThan(1e-9);
        expect(Math.abs(topY - (fy + pose.dy + Math.cos(radians) * height * pose.sy)), `${clip} ${step}`).toBeLessThan(1e-9);
      }
    }
  });

  test("a chibi speaks according to its mood and to what happens, in short phrases that fit the bubble, never the same twice running", () => {
    const moods: readonly SlimeMood[] = ["idle", "working", "thinking", "needs_approval", "error", "standby", "listening"];
    for (const mood of moods) expect(avatarOccasionOf(mood) as string, mood).toBe(mood);
    // The assistant is the one speaking: the chibi keeps quiet.
    expect(avatarOccasionOf("speaking")).toBeNull();
    expect(avatarOccasionOfEvent("work")).toBe("working");
    expect(avatarOccasionOfEvent("done")).toBe("done");
    expect(avatarOccasionOfEvent("failed")).toBe("error");
    expect(avatarOccasionOfEvent("approval")).toBe("needs_approval");
    expect(avatarOccasionOfEvent("listening")).toBe("listening");
    for (const lang of ["fr", "en"] as const) {
      for (const occasion of Object.keys(AVATAR_PHRASES) as AvatarOccasion[]) {
        const pool = AVATAR_PHRASES[occasion][lang];
        expect(pool.length, `${occasion} ${lang}`).toBeGreaterThanOrEqual(5);
        expect(new Set(pool).size, `${occasion} ${lang}`).toBe(pool.length);
        for (const phrase of pool) {
          // Short enough for two lines of the bubble, in plain text: no dash, no emoji, no figure nor name.
          expect(phrase.length, `${occasion} ${lang} ${phrase}`).toBeLessThanOrEqual(40);
          expect(phrase, phrase).not.toContain(EM_DASH);
          expect(phrase, phrase).not.toMatch(/\d/);
          expect(phrase, phrase).not.toMatch(/\p{Extended_Pictographic}/u);
          expect(phrase.trim(), phrase).toBe(phrase);
        }
        // Every phrase comes with the first pick, and never the one just said.
        const drawn = new Set(pool.map((_, index) => avatarPhrase(occasion, lang, null, () => (index + 0.5) / pool.length)));
        expect(drawn.size, `${occasion} ${lang}`).toBe(pool.length);
        expect(avatarPhrase(occasion, lang, pool[0]!, () => 0), `${occasion} ${lang}`).not.toBe(pool[0]);
        expect(avatarPhraseAt(occasion, lang, pool.length + 2), `${occasion} ${lang}`).toBe(pool[0]);
      }
      // Two languages as long as the other: what one says, the other can say.
      for (const occasion of Object.keys(AVATAR_PHRASES) as AvatarOccasion[]) {
        expect(AVATAR_PHRASES[occasion].en.length, `${occasion} ${lang}`).toBe(AVATAR_PHRASES[occasion].fr.length);
      }
    }
    // The phrase of a tick comes from the tick alone, and no tick repeats the tick before.
    for (const lang of ["fr", "en"] as const) {
      for (const occasion of Object.keys(AVATAR_PHRASES) as AvatarOccasion[]) {
        let previous: string | null = null;
        const seen = new Set<string>();
        for (let tick = 0; tick < 200; tick += 1) {
          const phrase = avatarPhraseOfTick(occasion, lang, tick);
          expect(AVATAR_PHRASES[occasion][lang], `${occasion} ${lang}`).toContain(phrase);
          expect(phrase, `${occasion} ${lang} ${tick}`).not.toBe(previous);
          expect(avatarPhraseOfTick(occasion, lang, tick)).toBe(phrase);
          previous = phrase;
          seen.add(phrase);
        }
        expect([...seen].sort(), `${occasion} ${lang}`).toEqual([...AVATAR_PHRASES[occasion][lang]].sort());
      }
    }
  });

  test("a phrase comes every 26 to 56 seconds, lasts long enough to be read, and in standby only every fourth call", () => {
    expect(AVATAR_SAY_SOONEST).toBeGreaterThan(AVATAR_SAY_MOST);
    expect(AVATAR_SAY_SOONEST + AVATAR_SAY_SPREAD).toBeLessThanOrEqual(60);
    expect(AVATAR_SAY_EVENT_LEAST).toBeGreaterThan(AVATAR_SAY_MOST - AVATAR_SAY_LEAST);
    expect(AVATAR_SAY_SLEEP_EVERY).toBe(4);
    for (const lang of ["fr", "en"] as const) {
      for (const pool of Object.values(AVATAR_PHRASES)) {
        for (const phrase of [...pool.fr, ...pool.en]) {
          const seconds = avatarSaySeconds(phrase);
          expect(seconds, phrase).toBeGreaterThanOrEqual(AVATAR_SAY_LEAST);
          expect(seconds, phrase).toBeLessThanOrEqual(AVATAR_SAY_MOST);
          // A phrase reads at 55 ms a character from a base of 1.6 s, inside those two bounds.
          expect(seconds, phrase).toBe(Math.min(AVATAR_SAY_MOST, Math.max(AVATAR_SAY_LEAST, 1.6 + 0.055 * phrase.length)));
          expect(avatarSaySeconds(phrase), phrase).toBe(seconds);
        }
      }
    }
    expect(avatarSaySeconds("")).toBe(AVATAR_SAY_LEAST);
    expect(avatarSaySeconds("x".repeat(400))).toBe(AVATAR_SAY_MOST);
    expect(AVATAR_PHRASE_LONGEST).toBe(Math.max(...Object.values(AVATAR_PHRASES).flatMap((pool) => [...pool.fr, ...pool.en].map((phrase) => phrase.length))));
    expect(AVATAR_PHRASE_LONGEST).toBeLessThanOrEqual(40);
  });

  test("each chibi and each clip is named in the two languages of the interface, in plain words", () => {
    expect(Object.keys(AVATAR_NAMES)).toEqual([...AVATAR_IDS]);
    for (const lang of ["fr", "en"] as const) {
      const names = AVATARS.map((avatar) => avatarName(avatar.id, lang));
      expect(names.every((name) => name.length > 0), lang).toBe(true);
      expect(new Set(names).size, lang).toBe(AVATARS.length);
      const clips = new Set(AVATARS.flatMap((avatar) => avatar.clips));
      expect(Object.keys(CLIP_NAMES).sort()).toEqual([...clips].sort());
      const clipNames = [...clips].map((clip) => avatarClipName(clip, lang));
      expect(clipNames.every((name) => name.length > 0), lang).toBe(true);
      for (const name of [...names, ...clipNames]) {
        expect(name, name).not.toContain(EM_DASH);
        expect(name, name).not.toContain(CURLY_APOSTROPHE);
      }
    }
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
    expect(avatarName("dragon", "en")).toBe("Slime");
    expect(avatarName(undefined, "fr")).toBe("Slime");
    expect(avatarClipName("stretch", "fr")).toBe("S'étire");
    expect(avatarClipName("peek", "en")).toBe("Look around");
    // A clip without a name of its own, even one named like a property of an object, is named by its identifier.
    expect(avatarClipName("later", "fr")).toBe("later");
    expect(avatarClipName("constructor", "fr")).toBe("constructor");
    expect(avatarClipName("toString", "en")).toBe("toString");
    // A pack names its clips after its own sheets, when its sheets say more than a hop.
    expect(avatarClipName("hop", "fr", "mech")).toBe("Marche");
    expect(avatarClipName("leap", "en", "king")).toBe("Split");
    expect(avatarClipName("hurt", "fr", "king")).toBe("Tape");
    expect(avatarClipName("sleep", "en", "mech")).toBe("Shutdown");
    expect(avatarClipName("hop", "fr", "mushroom")).toBe("Trot");
    expect(avatarClipName("leap", "fr", "golem")).toBe("Attaque");
    // The packs in pixel art name their sheets: a run, a walk, a flight, an attack, a hit taken.
    expect(avatarClipName("hop", "fr", "pix-goblin")).toBe("Course");
    expect(avatarClipName("hop", "en", "pix-eye")).toBe("Flight");
    expect(avatarClipName("hop", "fr", "pix-skeleton")).toBe("Marche");
    expect(avatarClipName("leap", "en", "pix-mushroom")).toBe("Attack");
    expect(avatarClipName("hurt", "fr", "pix-skeleton")).toBe("Coup reçu");
    expect(avatarClipName("hurt", "en", "pix-eye")).toBe("Take hit");
    expect(avatarClipName("rest", "fr", "pix-goblin")).toBe("Repos");
    expect(avatarClipName("sleep", "en", "pix-skeleton")).toBe("Sleep");
    // The Slime Pousse and the chibis drawn in code read the common words.
    expect(avatarClipName("hop", "fr", "sprout")).toBe(avatarClipName("hop", "fr"));
    expect(avatarClipName("sleep", "en", "golem")).toBe(avatarClipName("sleep", "en"));
    expect(avatarClipName("hop", "fr", "cat")).toBe(avatarClipName("hop", "fr"));
    for (const lang of ["fr", "en"] as const) {
      for (const avatar of SPRITES) {
        for (const clip of avatar.clips) {
          const name = avatarClipName(clip, lang, avatar.id);
          expect(name.length, `${avatar.id} ${clip}`).toBeGreaterThan(0);
          expect(name).not.toContain(EM_DASH);
          expect(name).not.toContain(CURLY_APOSTROPHE);
        }
      }
    }
  });

  test("the chibi blinks briefly and often, and stirs seldom while it rests", () => {
    expect(AVATAR_BLINK_SECONDS).toBeLessThan(0.2);
    expect(AVATAR_BLINK_SOONEST).toBeGreaterThan(AVATAR_BLINK_SECONDS);
    expect(AVATAR_BLINK_SOONEST + AVATAR_BLINK_SPREAD).toBeLessThanOrEqual(6);
    expect(AVATAR_IDLE_SOONEST).toBeGreaterThan(AVATAR_BLINK_SOONEST + AVATAR_BLINK_SPREAD);
    expect(AVATAR_IDLE_SOONEST + AVATAR_IDLE_SPREAD).toBe(30);
  });
});
