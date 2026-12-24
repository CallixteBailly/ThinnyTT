import { describe, expect, test } from "bun:test";
import {
  AVATARS,
  AVATAR_BLINK_SECONDS,
  AVATAR_BLINK_SOONEST,
  AVATAR_BLINK_SPREAD,
  AVATAR_IDS,
  AVATAR_IDLE_SOONEST,
  AVATAR_IDLE_SPREAD,
  AVATAR_NAMES,
  AVATAR_REST_POSE,
  AVATAR_SHEETS,
  CLIP_NAMES,
  DEFAULT_SETTINGS,
  GESTURE_FACES,
  GESTURE_KEYS,
  GESTURE_SECONDS,
  avatarClipName,
  avatarClipSeconds,
  avatarEventBetween,
  avatarIdleClip,
  avatarName,
  avatarPoseHidesFace,
  avatarRestScale,
  avatarSheetCellRect,
  avatarSheetFrame,
  avatarSheetScaleAt,
  avatarSpec,
  consoleEase,
  gesturePose,
  normalizeAvatarId,
  type AvatarCounts,
  type AvatarEvent,
  type GestureClip,
  type GestureKey,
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

  test("the pack published under CC0 keeps its five sheets, and rests with two of them", () => {
    const sprout = avatarSpec("sprout");
    expect(sprout.sheets).toBe(true);
    expect(sprout.clips).toEqual(["rest", "hop", "leap", "hurt", "sleep"]);
    expect(sprout.idle).toEqual(["rest", "hop"]);
    expect(sprout.events).toEqual({ work: "hop", done: "leap", failed: "hurt", approval: "hop", listening: "rest" });
    expect(AVATARS.filter((avatar) => avatar.sheets).length).toBe(1);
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
  });

  test("the sheets where the slime jumps are drawn smaller than the rest, and reached through a zoom", () => {
    expect(AVATAR_SHEETS.map((entry) => entry.sheet)).toEqual(["idle", "walk", "attack", "hurt", "death"]);
    for (const entry of AVATAR_SHEETS) {
      expect(entry.scale, entry.sheet).toBeGreaterThan(0.5);
      expect(entry.scale, entry.sheet).toBeLessThanOrEqual(0.72);
    }
    expect(avatarRestScale()).toBe(0.65);
    expect(avatarSheetScaleAt("walk", 0, 1)).toBeCloseTo(0.65, 9);
    expect(avatarSheetScaleAt("walk", 0.075, 1)).toBeLessThan(0.6);
    expect(avatarSheetScaleAt("walk", 0.5, 1)).toBeCloseTo(0.52, 9);
    expect(avatarSheetScaleAt("walk", 1, 1)).toBeCloseTo(0.65, 9);
    expect(avatarSheetScaleAt("idle", 2, 4.375)).toBeCloseTo(0.65, 9);
    expect(avatarSheetScaleAt("later", 0, 1)).toBeCloseTo(0.65, 9);
  });

  test("the foot of the pack stands where the drawn chibis stand, whatever the scale", () => {
    const [footX, footY] = [64, 36];
    for (const entry of AVATAR_SHEETS) {
      for (const scale of [entry.scale, 0.66]) {
        const cell = avatarSheetCellRect(entry.sheet, scale);
        expect(cell.x + entry.pivot[0] * scale, entry.sheet).toBeCloseTo(footX, 6);
        // The pivot is counted from the top of the cell, the view from its bottom.
        expect(cell.y + cell.height - entry.pivot[1] * scale, entry.sheet).toBeCloseTo(footY, 6);
        expect(cell.width).toBeCloseTo(entry.cell[0] * scale, 6);
      }
      expect(avatarSheetCellRect(entry.sheet).width).toBeCloseTo(avatarSheetCellRect(entry.sheet, entry.scale).width, 6);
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
    for (const entry of AVATAR_SHEETS) {
      const lap = entry.frames / entry.fps;
      expect(avatarSheetFrame(entry.sheet, 0, true), entry.sheet).toBe(0);
      expect(avatarSheetFrame(entry.sheet, -1, false), entry.sheet).toBe(0);
      expect(avatarSheetFrame(entry.sheet, 0.5 / entry.fps, true), entry.sheet).toBe(0);
      expect(avatarSheetFrame(entry.sheet, 1.5 / entry.fps, true), entry.sheet).toBe(1);
      expect(avatarSheetFrame(entry.sheet, lap - 0.5 / entry.fps, false), entry.sheet).toBe(entry.frames - 1);
      // A whole lap brings the first frame again to a loop, and leaves the last to a clip.
      expect(avatarSheetFrame(entry.sheet, lap, true), entry.sheet).toBe(0);
      expect(avatarSheetFrame(entry.sheet, lap, false), entry.sheet).toBe(entry.frames - 1);
      expect(avatarSheetFrame(entry.sheet, 3 * lap, true), entry.sheet).toBe(0);
      expect(avatarSheetFrame(entry.sheet, 99, false), entry.sheet).toBe(entry.frames - 1);
    }
    expect(avatarSheetFrame("later", 3, true)).toBe(0);
    expect(avatarSheetFrame("", 3, false)).toBe(0);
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
    expect(AVATARS.map((avatar) => avatarName(avatar.id, "fr"))).toEqual(["Slime", "Slime Pousse", "Chat", "Robot", "Fantôme", "Lapin"]);
    expect(AVATARS.map((avatar) => avatarName(avatar.id, "en"))).toEqual(["Slime", "Sprout Slime", "Cat", "Robot", "Ghost", "Bunny"]);
    expect(avatarName("dragon", "en")).toBe("Slime");
    expect(avatarName(undefined, "fr")).toBe("Slime");
    expect(avatarClipName("stretch", "fr")).toBe("S'étire");
    expect(avatarClipName("peek", "en")).toBe("Look around");
    // A clip without a name of its own, even one named like a property of an object, is named by its identifier.
    expect(avatarClipName("later", "fr")).toBe("later");
    expect(avatarClipName("constructor", "fr")).toBe("constructor");
    expect(avatarClipName("toString", "en")).toBe("toString");
  });

  test("the chibi blinks briefly and often, and stirs seldom while it rests", () => {
    expect(AVATAR_BLINK_SECONDS).toBeLessThan(0.2);
    expect(AVATAR_BLINK_SOONEST).toBeGreaterThan(AVATAR_BLINK_SECONDS);
    expect(AVATAR_BLINK_SOONEST + AVATAR_BLINK_SPREAD).toBeLessThanOrEqual(6);
    expect(AVATAR_IDLE_SOONEST).toBeGreaterThan(AVATAR_BLINK_SOONEST + AVATAR_BLINK_SPREAD);
    expect(AVATAR_IDLE_SOONEST + AVATAR_IDLE_SPREAD).toBe(30);
  });
});
