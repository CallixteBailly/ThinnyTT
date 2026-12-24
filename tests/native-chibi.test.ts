import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AVATARS,
  AVATAR_SHEETS,
  AVATAR_SHEET_FOR_CLIP,
  GESTURE_FACES,
  GESTURE_KEYS,
  GESTURE_SECONDS,
  avatarClipName,
  avatarClipSeconds,
  avatarEventBetween,
  avatarName,
  avatarSheetCellRect,
  avatarSheetFrame,
  gesturePose,
  type AvatarCounts,
  type AvatarEvent,
  type GestureClip,
  type GestureFace,
} from "../packages/shared/src/index";

// What the chibis of the desktop decide and draw (ThinnyChibi.m, ThinnyChibiArt.m): the registry,
// the names, the keys of the gestures, the events they answer, the sheets of the pack, and what each
// chibi really covers in its square. Compiled with the compiler the app uses and driven line by line;
// the probe holds the checks written on the real geometry, so these tests read verdicts and not
// constants. Without clang (no command line tools) the shell could not be built either: the suite
// says so and moves on.
const SRC = join(import.meta.dir, "..", "macos", "ThinnyShell");
const PACK = join(import.meta.dir, "..", "packages", "ui", "public", "chibis", "sprout");
const compiled = spawnSync("clang", ["--version"], { encoding: "utf8" });
const available = compiled.error === undefined && compiled.status === 0;

const suite = available ? describe : describe.skip;

// The probe takes no argument: it reads its lines on stdin, and the folder of the pack from its environment.
const PROBE_ARGS: string[] = [];
const PROBE_ENV = { ...process.env, THINNY_CHIBI_PACK: PACK };

const EVENTS: readonly AvatarEvent[] = ["work", "done", "failed", "approval", "listening"];
const GESTURES = Object.keys(GESTURE_SECONDS) as GestureClip[];
const CHANNELS = ["dx", "dy", "sx", "sy", "rotate", "sway", "lid", "look"] as const;
const FACES: readonly GestureFace[] = ["mood", "happy", "wide", "squint"];
const MOODS = ["idle", "working", "thinking", "speaking", "needs_approval", "error", "standby", "listening"];

const session = (id: string, status: string) => ({
  id,
  title: id,
  projectName: "P",
  agentType: "claude",
  status,
  lastSummary: "",
  updatedAt: "2026-12-15T10:00:00.000Z",
});

const state = (running: number, errors: number, approvals: number) => ({
  mood: "idle",
  activeSessionCount: running,
  runningCount: running,
  pendingApprovalCount: approvals,
  errorCount: errors,
  subtitle: "",
  activeSessions: Array.from({ length: running }, (_, n) => session(`run-${n}`, "running")),
  pendingApprovals: Array.from({ length: approvals }, (_, n) => ({ id: `apr-${n}`, sessionId: "run-0", toolName: "Bash" })),
});

// The size read in the header of a PNG.
const pngSize = (path: string): readonly [number, number] => {
  const bytes = readFileSync(path);
  expect(bytes.subarray(1, 4).toString("latin1")).toBe("PNG");
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
};

suite("the chibis of the desktop", () => {
  let binary: string | null = null;
  let workDir = "";

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), "thinny-chibi-"));
    const out = join(workDir, "chibi");
    const build = spawnSync(
      "clang",
      [
        "-fobjc-arc",
        "-Wall",
        "-Wextra",
        "-Wno-unused-parameter",
        "-framework",
        "Cocoa",
        // The images the probe renders.
        "-framework",
        "ImageIO",
        "-I",
        join(SRC, "src"),
        "-o",
        out,
        join(SRC, "src", "ThinnyModels.m"),
        join(SRC, "src", "ThinnySlime.m"),
        join(SRC, "src", "ThinnyChibi.m"),
        join(SRC, "src", "ThinnyChibiArt.m"),
        join(SRC, "tests", "chibi-main.m"),
      ],
      { encoding: "utf8" },
    );
    if (build.status !== 0) {
      throw new Error(`clang failed:\n${build.stderr}`);
    }
    binary = out;
  }, 120_000);

  afterAll(() => {
    if (workDir) rmSync(workDir, { recursive: true, force: true });
  });

  const run = (lines: string[]): string[] => {
    if (!binary) throw new Error("chibi probe not compiled");
    const result = spawnSync(binary, PROBE_ARGS, { input: lines.join("\n") + "\n", encoding: "utf8", env: PROBE_ENV });
    if (result.status !== 0) {
      throw new Error(`chibi probe exited with ${result.status}: ${result.stderr}`);
    }
    return result.stdout.replace(/\n$/, "").split("\n");
  };

  test("the registry of the shell is the one of the shared package, chibi by chibi and clip by clip", () => {
    const lines = run(["registry"]);
    expect(lines).toHaveLength(AVATARS.length);
    AVATARS.forEach((avatar, index) => {
      const [id, sheets, clips, idle, events] = lines[index]!.split("\t");
      expect(id).toBe(avatar.id);
      expect(sheets).toBe(avatar.sheets ? "1" : "0");
      expect(clips).toBe(avatar.clips.join(" "));
      expect(idle).toBe(avatar.idle.join(" "));
      expect(events).toBe(EVENTS.map((event) => avatar.events[event]).join(" "));
    });
  });

  test("the names follow the language of the interface, and an unknown chibi is the Slime", () => {
    const ids = AVATARS.map((avatar) => avatar.id);
    const clips = [...new Set(AVATARS.flatMap((avatar) => avatar.clips))];
    const words = (lang: string) => run([`lang\t${lang}`, ...ids.map((id) => `name\t${id}`), ...clips.map((clip) => `clipname\t${clip}`)]);
    const [french, english] = [words("fr"), words("en")];
    expect(french.slice(0, ids.length)).toEqual(["Slime", "Slime Pousse", "Chat", "Robot", "Fant\u00f4me", "Lapin"]);
    expect(english.slice(0, ids.length)).toEqual(["Slime", "Sprout Slime", "Cat", "Robot", "Ghost", "Bunny"]);
    expect(french.slice(ids.length)).toEqual(["Saut", "Joie", "Tremble", "Sursaut", "Acquiesce", "Ondule", "Regarde autour", "S'\u00e9tire", "Tourne", "Rebond", "Repos", "Bond", "Blessure", "Sommeil"]);
    expect(english.slice(ids.length)).toEqual(["Hop", "Cheer", "Shake", "Startle", "Nod", "Wiggle", "Look around", "Stretch", "Turn", "Bounce", "Rest", "Leap", "Hurt", "Sleep"]);
    // And those are the words of the shared package, name by name.
    expect(french).toEqual([...ids.map((id) => avatarName(id, "fr")), ...clips.map((clip) => avatarClipName(clip, "fr"))]);
    expect(english).toEqual([...ids.map((id) => avatarName(id, "en")), ...clips.map((clip) => avatarClipName(clip, "en"))]);
    expect(run(["word"])[0]).toBe("Chibi\tAnimation");
    expect(run(["id\tdragon", "id\tcat", "id\t-", "id\tsprout"])).toEqual(["slime", "cat", "slime", "sprout"]);
  });

  test("the shell reads the chibi from the settings of the daemon, and shows the Slime when it lacks one", () => {
    // A value that is not a word is read as written (the daemon never sends one); the view shows the Slime.
    expect(run(["settingsdefault", "settings\t{}", "settings\tnot json", 'settings\t{"avatar":"cat"}', 'settings\t{"avatar":7}', 'settings\t{"avatar":"sprout","language":"en"}'])).toEqual([
      "slime",
      "slime",
      "slime",
      "cat",
      "7",
      "sprout",
    ]);
    // A chibi the shell does not know is shown as the Slime.
    expect(run(['settings\t{"avatar":"dragon"}', "id\tdragon", "id\t7"])).toEqual(["dragon", "slime", "slime"]);
  });

  test("a clip lasts as long as the shared package says, and a clip a chibi lacks plays nothing", () => {
    const universe = [...new Set(AVATARS.flatMap((avatar) => avatar.clips)), "later"];
    const lines = run(AVATARS.flatMap((avatar) => universe.map((clip) => `duration\t${avatar.id}\t${clip}`)));
    let index = 0;
    for (const avatar of AVATARS) {
      for (const clip of universe) {
        expect(Number(lines[index++]), `${avatar.id} ${clip}`).toBeCloseTo(avatarClipSeconds(avatar.id, clip), 4);
      }
    }
    // The hop of the pack walks (12 frames at 12 fps), the hop of the others jumps (0.84 s).
    const packHops = AVATARS.findIndex((avatar) => avatar.sheets) * universe.length + universe.indexOf("hop");
    expect(lines[packHops]).toBe("1.0000");
  });

  test("every gesture starts and ends at rest, and none of its moves lasts more than 200 ms", () => {
    expect(run(GESTURES.map((clip) => `keys\t${clip}`))).toEqual(GESTURES.map(() => "ok"));
    // Nothing moves before a gesture or after it.
    const rest = "0.0000 0.0000 1.0000 1.0000 0.0000 0.0000 0.0000 0.0000 0";
    expect(run(["pose\thop\t-0.5", `pose\thop\t${GESTURE_SECONDS.hop}`, "pose\tturn\t99", "pose\tlater\t0.2"])).toEqual([rest, rest, rest, rest]);
    // The body is seen edge-on in the middle of a turn.
    const turned = run(["pose\tturn\t0.4"])[0]!.split(" ").map(Number);
    expect(turned[2]).toBeLessThan(0.35);
  });

  test("the keys of the shell are those of the shared package, key by key", () => {
    const lines = run(GESTURES.map((clip) => `keyslist\t${clip}`));
    GESTURES.forEach((clip, at) => {
      const keys = lines[at]!.split(";").map((entry) => entry.split(" ").map(Number));
      const shared = GESTURE_KEYS[clip];
      expect(keys).toHaveLength(shared.length);
      shared.forEach((key, index) => {
        const [time, ...values] = keys[index]!;
        expect(time, `${clip} key ${index}`).toBeCloseTo(key.t * GESTURE_SECONDS[clip], 3);
        CHANNELS.forEach((channel, place) => {
          expect(values[place], `${clip} key ${index} ${channel}`).toBeCloseTo(key[channel], 3);
        });
        expect(values[8], `${clip} face`).toBe(FACES.indexOf(GESTURE_FACES[clip]));
      });
    });
  });

  test("a session that starts, ends, fails or waits makes the chibi answer, a failure first", () => {
    const event = (before: unknown, after: unknown) => run([`event\t${JSON.stringify(before)}\t${JSON.stringify(after)}`])[0];
    expect(event(state(0, 0, 0), state(1, 0, 0))).toBe("work");
    expect(event(state(1, 0, 0), state(0, 0, 0))).toBe("done");
    expect(event(state(1, 0, 0), state(2, 0, 0))).toBe("work");
    expect(event(state(1, 0, 0), state(1, 0, 0))).toBe("-");
    expect(event(state(2, 0, 0), state(1, 0, 0))).toBe("-");
    // A failure outranks an approval, which outranks the end of a work, which outranks its start.
    expect(event(state(1, 0, 0), state(0, 1, 0))).toBe("failed");
    expect(event(state(1, 0, 0), state(0, 0, 1))).toBe("approval");
    expect(event(state(0, 0, 0), state(1, 0, 1))).toBe("approval");
    expect(event(state(0, 0, 0), state(1, 1, 1))).toBe("failed");
    expect(event(state(0, 0, 0), state(0, 1, 1))).toBe("failed");
    // A daemon that counts nothing still lists them: its list is not contradicted.
    const listed = { ...state(1, 0, 0), runningCount: 0, activeSessionCount: 0 };
    expect(event(state(0, 0, 0), listed)).toBe("work");
    expect(event(listed, state(0, 0, 0))).toBe("done");
  });

  test("the sheets of the pack are those of the shared package, and a frame is read where it stands", () => {
    const clips = Object.keys(AVATAR_SHEET_FOR_CLIP);
    const lines = run(["sheets", ...clips.map((clip) => `sheetfor\t${clip}`), "sheetfor\tcheer"]);
    expect(lines).toHaveLength(AVATAR_SHEETS.length + clips.length + 1);
    AVATAR_SHEETS.forEach((entry, index) => {
      const [sheet, frames, fps, cell, perRow, size, pivot, scale] = lines[index]!.split("\t");
      expect(sheet).toBe(entry.sheet);
      expect(Number(frames)).toBe(entry.frames);
      expect(Number(fps)).toBe(entry.fps);
      expect(cell).toBe(entry.cell.join(" "));
      expect(Number(perRow)).toBe(entry.perRow);
      expect(size).toBe(`${entry.cell[0] * Math.min(entry.frames, entry.perRow)} ${entry.cell[1] * Math.ceil(entry.frames / entry.perRow)}`);
      expect(pivot).toBe(entry.pivot.join(" "));
      expect(Number(scale)).toBe(entry.scale);
    });
    expect(lines.slice(AVATAR_SHEETS.length, AVATAR_SHEETS.length + clips.length)).toEqual(clips.map((clip) => AVATAR_SHEET_FOR_CLIP[clip]));
    // The hop of the pack is a walk; a gesture drawn in code has no sheet.
    expect(lines[AVATAR_SHEETS.length + clips.indexOf("hop")]).toBe("walk");
    expect(lines[lines.length - 1]).toBe("-");
    // The ninth frame is the first of the second row, the twenty first the fifth of the third; an
    // index past the end reads the last frame.
    expect(run(["framerect\tidle\t9", "framerect\tattack\t20", "framerect\tdeath\t99"])).toEqual([
      "178.0000 164.0000 178.0000 164.0000",
      "712.0000 328.0000 178.0000 164.0000",
      "712.0000 328.0000 178.0000 164.0000",
    ]);
    // Every frame of a sheet is drawn at the same place, where the shared package puts it.
    run(AVATAR_SHEETS.map((entry) => `cellinview\t${entry.sheet}`)).forEach((line, index) => {
      const cell = avatarSheetCellRect(AVATAR_SHEETS[index]!.sheet);
      expect(line).toBe([cell.x, cell.y, cell.width, cell.height].map((value) => value.toFixed(4)).join(" "));
    });
    // A sheet that loops turns, a sheet that plays once holds its last frame.
    expect(run(["frame\tidle\t0\t1", "frame\tidle\t0.124\t1", "frame\tidle\t0.125\t1", "frame\tidle\t4.375\t1", "frame\tdeath\t10\t0", "frame\tdeath\t-1\t1"])).toEqual(["0", "0", "1", "0", "20", "0"]);
  });

  test("the pose, the frame and the event read by the shell are those of the shared package, over a grid of moments and of states", () => {
    // A pose at ten moments of each gesture, and on either side of its clip. The probe reads four
    // decimals of a second: both sides are given that same number.
    const moments = [-0.5, 0, 0.1, 0.25, 0.4, 0.5, 0.62, 0.75, 0.9, 1];
    const poseAsks = GESTURES.flatMap((clip) =>
      moments.map((moment) => ({ clip, moment, elapsed: Number((moment * GESTURE_SECONDS[clip]).toFixed(4)) })),
    );
    const poses = run(poseAsks.map((ask) => `pose\t${ask.clip}\t${ask.elapsed.toFixed(4)}`));
    poseAsks.forEach((ask, at) => {
      const values = poses[at]!.split(" ").map(Number);
      const pose = gesturePose(ask.clip, ask.elapsed);
      CHANNELS.forEach((channel, place) => {
        expect(values[place], `${ask.clip} at ${ask.moment} ${channel}`).toBeCloseTo(pose[channel], 3);
      });
      expect(values[8], `${ask.clip} at ${ask.moment} face`).toBe(FACES.indexOf(pose.face));
    });

    // A frame around the boundaries of the first frames, at a lap, past it, and before the start.
    const asks = AVATAR_SHEETS.flatMap((entry) => {
      const lap = entry.frames / entry.fps;
      const times = [-1, 0, 0.001, 0.5 / entry.fps, 1 / entry.fps, 1.5 / entry.fps, lap - 0.001, lap, lap + 0.001, 2 * lap + 0.5 / entry.fps, 99];
      // The probe reads six decimals: both sides are given that same number.
      return times.map((time) => Number(time.toFixed(6))).flatMap((elapsed) => [0, 1].map((looping) => ({ sheet: entry.sheet, elapsed, looping })));
    });
    const frames = run(asks.map((ask) => `frame\t${ask.sheet}\t${ask.elapsed.toFixed(6)}\t${ask.looping}`));
    asks.forEach((ask, at) => {
      expect(Number(frames[at]), `${ask.sheet} at ${ask.elapsed} looping ${ask.looping}`).toBe(avatarSheetFrame(ask.sheet, ask.elapsed, ask.looping === 1));
    });

    // An event between every pair of three levels of sessions at work, in error and waiting for the owner.
    const states: ReturnType<typeof state>[] = [];
    for (let running = 0; running <= 2; running += 1) {
      for (let errors = 0; errors <= 2; errors += 1) {
        for (let approvals = 0; approvals <= 2; approvals += 1) states.push(state(running, errors, approvals));
      }
    }
    const events = run(states.flatMap((before) => states.map((after) => `event\t${JSON.stringify(before)}\t${JSON.stringify(after)}`)));
    const counts = (value: ReturnType<typeof state>): AvatarCounts => ({
      runningCount: value.runningCount,
      errorCount: value.errorCount,
      pendingApprovalCount: value.pendingApprovalCount,
      activeSessions: value.activeSessions.map((session) => ({ status: session.status })),
    });
    states.forEach((before, from) => {
      states.forEach((after, to) => {
        const read = avatarEventBetween(counts(before), counts(after));
        expect(events[from * states.length + to], `${from} then ${to}`).toBe(read ?? "-");
      });
    });
  });

  test("the pack is recoloured in the tone of its mood: black goes to ink, white to ivory, the tone stays", () => {
    const entries = (tone: string) => Object.fromEntries(run([`tint\t${tone}`])[0]!.split(" ").map((entry) => entry.split(":")));
    for (const tone of ["f2b705", "f2d27a", "827f76", "f06a6f"]) {
      const tint = entries(tone);
      expect(tint["0"], tone).toBe("1b1d21");
      expect(tint["255"], tone).toBe("f3f1ea");
      // The luminance of the tone wears the tone itself, within the rounding of a table of 256.
      const [red, green, blue] = [0, 2, 4].map((at) => parseInt(tone.slice(at, at + 2), 16));
      const level = Math.round((0.2126 * red! + 0.7152 * green! + 0.0722 * blue!) / 255 * 255);
      const worn = tint[String(level)]!;
      [0, 2, 4].forEach((at) => {
        expect(Math.abs(parseInt(worn.slice(at, at + 2), 16) - parseInt(tone.slice(at, at + 2), 16)), `${tone} ${at}`).toBeLessThanOrEqual(1);
      });
    }
  });

  test("everything a chibi draws stays inside its square, and the pack too, zoom included", () => {
    expect(run(["drawnfits"])[0]).toBe("ok");
    const [fits, frames] = run(["packfits"])[0]!.split(" ");
    expect(fits).toBe("ok");
    expect(Number(frames)).toBe(AVATAR_SHEETS.reduce((sum, entry) => sum + entry.frames, 0));
    const [zooms, moments] = run(["zoomfits"])[0]!.split(" ");
    expect(zooms).toBe("ok");
    expect(Number(moments)).toBeGreaterThan(400);
  }, 60_000);

  test("at rest every chibi stands inside the frame the console draws around it, the head of the pack whole", () => {
    // Measured by the probe on the real geometry: the five chibis drawn in code at three breaths,
    // then every frame of every sheet of the pack at its scale.
    const [fits, checked] = run(["framefits"])[0]!.split(" ");
    expect(fits).toBe("ok");
    expect(Number(checked)).toBe(5 * 3 + AVATAR_SHEETS.reduce((sum, entry) => sum + entry.frames, 0));
  }, 60_000);

  test("each chibi covers its square with its own figure in every mood, and melts rather than vanish in standby", () => {
    const lines = run(["inked"]);
    expect(lines[lines.length - 1]).toBe("inkedverdict\tok");
    const counts = new Map(lines.slice(0, -1).map((line) => line.split("\t")).map(([, id, mood, count]) => [`${id} ${mood}`, Number(count)]));
    expect(counts.size).toBe(AVATARS.length * MOODS.length);
    for (const avatar of AVATARS) {
      for (const mood of MOODS) {
        expect(counts.get(`${avatar.id} ${mood}`), `${avatar.id} ${mood}`).toBeGreaterThan(1500);
      }
    }
  }, 60_000);

  test("the probe renders the chibis by mood and each gesture frame by frame", () => {
    if (!workDir) throw new Error("no work folder");
    const grid = join(workDir, "grid.png");
    const strips = join(workDir, "strips");
    const sheet = join(workDir, "sheet.png");
    const lines = run([`grid\t${grid}`, `strips\t${strips}`, `packstrip\tattack\t${sheet}`]);
    // The grid (a light wallpaper and a dark one), the ten gestures, the sheet.
    expect(lines).toHaveLength(2 + GESTURES.length + 1);
    expect(lines.slice(0, -1).every((line) => line.endsWith("\t1"))).toBe(true);
    expect(lines[lines.length - 1]).toBe(`${sheet} 1`);
    // The six chibis by the eight moods.
    expect(pngSize(grid)).toEqual([96 + 128 * AVATARS.length, 20 + 128 * MOODS.length]);
    expect(existsSync(join(workDir, "grid-dark.png"))).toBe(true);
    for (const clip of GESTURES) {
      // Thirteen moments, a row a chibi drawn in code.
      expect(pngSize(join(strips, `${clip}.png`))).toEqual([64 + 128 * 13, 128 * 5]);
    }
    // Twenty one frames, eight on a row.
    expect(pngSize(sheet)).toEqual([128 * 8, 128 * 3]);
  }, 60_000);
});
