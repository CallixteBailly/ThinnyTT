import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AVATARS,
  AVATAR_FIDGET_MOODS,
  AVATAR_MARK,
  AVATAR_MARK_MOVE,
  AVATAR_PHRASES,
  AVATAR_SAY_EVENT_LEAST,
  AVATAR_SAY_LEAST,
  AVATAR_SAY_MOST,
  AVATAR_SAY_SLEEP_EVERY,
  AVATAR_SAY_SOONEST,
  AVATAR_SAY_SPREAD,
  AVATAR_STATES,
  AVATAR_ZOOM_SECONDS,
  GESTURE_FACES,
  GESTURE_KEYS,
  GESTURE_SECONDS,
  avatarClipName,
  avatarClipSeconds,
  avatarEventBetween,
  avatarFidgetClips,
  avatarMarkAnchor,
  avatarMarkFrame,
  avatarMarkOf,
  avatarName,
  avatarOccasionOf,
  avatarOccasionOfEvent,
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
  avatarStateFrame,
  gesturePose,
  type AvatarCounts,
  type AvatarEvent,
  type AvatarMark,
  type AvatarOccasion,
  type GestureClip,
  type GestureFace,
  type SlimeMood,
} from "../packages/shared/src/index";

// What the chibis of the desktop decide and draw (ThinnyChibi.m, ThinnyChibiArt.m): the registry,
// the names, the keys of the gestures, the events they answer, the sheets of the nine packs, the
// eight states and the marks they wear, the pixels kept square for those drawn in pixel art, and
// what each chibi really covers in its square. Compiled
// with the compiler the app uses and driven line by line; the probe holds the checks written on the
// real geometry, so these tests read verdicts and not constants. Without clang (no command line
// tools) the shell could not be built either: the suite says so and moves on.
const SRC = join(import.meta.dir, "..", "macos", "ThinnyShell");
const PACKS = join(import.meta.dir, "..", "packages", "ui", "public", "chibis");
const compiled = spawnSync("clang", ["--version"], { encoding: "utf8" });
const available = compiled.error === undefined && compiled.status === 0;

const suite = available ? describe : describe.skip;

// The probe takes no argument: it reads its lines on stdin, and the folder of the packs (a folder a
// chibi) from its environment.
const PROBE_ARGS: string[] = [];
const PROBE_ENV = { ...process.env, THINNY_CHIBI_PACK: PACKS };

const EVENTS: readonly AvatarEvent[] = ["work", "done", "failed", "approval", "listening"];
const GESTURES = Object.keys(GESTURE_SECONDS) as GestureClip[];
const CHANNELS = ["dx", "dy", "sx", "sy", "rotate", "sway", "lid", "look"] as const;
const FACES: readonly GestureFace[] = ["mood", "happy", "wide", "squint"];
const MOODS: readonly SlimeMood[] = ["idle", "working", "thinking", "speaking", "needs_approval", "error", "standby", "listening"];
const ROLES = ["rest", "move", "act", "pain", "end"] as const;
const MARKS: readonly AvatarMark[] = ["none", "think", "speak", "ask", "error", "sleep"];
const SPRITES = AVATARS.filter((avatar) => avatar.sheets);
const DRAWN = AVATARS.filter((avatar) => !avatar.sheets);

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

const numbers = (line: string) => line.split(" ").map(Number);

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
        join(SRC, "src", "ThinnyChibiSpeech.m"),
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
    if (result.error) {
      throw new Error(`chibi probe could not be started: ${result.error}`);
    }
    if (result.status !== 0) {
      throw new Error(`chibi probe exited with ${result.status} (signal ${result.signal}, error ${result.error}): ${result.stderr}`);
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
    const pairs = AVATARS.flatMap((avatar) => avatar.clips.map((clip) => [avatar.id, clip] as const));
    const words = (lang: string) => {
      const lines = run([`lang\t${lang}`, ...ids.map((id) => `name\t${id}`), ...pairs.map(([id, clip]) => `clipname\t${id}\t${clip}`)]);
      return { names: lines.slice(0, ids.length), clips: lines.slice(ids.length) };
    };
    const french = words("fr");
    const english = words("en");
    expect(french.names).toEqual(["Slime", "Slime Pousse", "Champignon", "Slime Roi", "Mécha", "Golem", "Gobelin (pixel)", "Champignon (pixel)", "Œil volant (pixel)", "Squelette (pixel)", "Chat", "Robot", "Fantôme", "Lapin"]);
    expect(english.names).toEqual(["Slime", "Sprout Slime", "Mushroom", "King Slime", "Mech", "Golem", "Goblin (pixel)", "Mushroom (pixel)", "Flying eye (pixel)", "Skeleton (pixel)", "Cat", "Robot", "Ghost", "Bunny"]);
    // A clip is named by its own pack when its sheets say more than a hop.
    const word = (id: string, clip: string) => pairs.findIndex(([who, what]) => who === id && what === clip);
    expect(french.clips.slice(word("slime", "hop"), word("slime", "bounce") + 1)).toEqual([
      "Saut", "Joie", "Tremble", "Sursaut", "Acquiesce", "Ondule", "Regarde autour", "S'\u00e9tire", "Tourne", "Rebond",
    ]);
    expect(french.clips.slice(word("sprout", "rest"), word("sprout", "sleep") + 1)).toEqual(["Repos", "Saut", "Bond", "Blessure", "Sommeil"]);
    expect(english.clips.slice(word("sprout", "rest"), word("sprout", "sleep") + 1)).toEqual(["Rest", "Hop", "Leap", "Hurt", "Sleep"]);
    expect([
      french.clips[word("mushroom", "hop")], french.clips[word("mushroom", "leap")],
      french.clips[word("king", "hop")], french.clips[word("king", "leap")], french.clips[word("king", "hurt")],
      french.clips[word("mech", "hop")], french.clips[word("mech", "leap")], french.clips[word("mech", "hurt")], french.clips[word("mech", "sleep")],
      french.clips[word("golem", "hop")], french.clips[word("golem", "leap")],
    ]).toEqual(["Trot", "Attaque", "Bond", "Fente", "Tape", "Marche", "Tir", "Surchauffe", "Extinction", "Marche", "Attaque"]);
    expect([
      english.clips[word("mushroom", "hop")], english.clips[word("mushroom", "leap")],
      english.clips[word("king", "hop")], english.clips[word("king", "leap")], english.clips[word("king", "hurt")],
      english.clips[word("mech", "hop")], english.clips[word("mech", "leap")], english.clips[word("mech", "hurt")], english.clips[word("mech", "sleep")],
      english.clips[word("golem", "hop")], english.clips[word("golem", "leap")],
    ]).toEqual(["Trot", "Attack", "Hop", "Split", "Slam", "March", "Shot", "Overheat", "Shutdown", "Walk", "Attack"]);
    // The packs in pixel art name their sheets: a run, a flight, a walk, an attack, a hit taken.
    expect([
      french.clips[word("pix-goblin", "hop")], french.clips[word("pix-goblin", "leap")], french.clips[word("pix-goblin", "hurt")],
      french.clips[word("pix-eye", "hop")], french.clips[word("pix-skeleton", "hop")], english.clips[word("pix-skeleton", "hurt")],
    ]).toEqual(["Course", "Attaque", "Coup reçu", "Vol", "Marche", "Take hit"]);
    // And those are the words of the shared package, name by name.
    expect(french.names).toEqual(ids.map((id) => avatarName(id, "fr")));
    expect(english.names).toEqual(ids.map((id) => avatarName(id, "en")));
    pairs.forEach(([id, clip], index) => {
      expect(french.clips[index], `${id} ${clip}`).toBe(avatarClipName(clip, "fr", id));
      expect(english.clips[index], `${id} ${clip}`).toBe(avatarClipName(clip, "en", id));
    });
    expect(run(["word"])[0]).toBe("Chibi\tAnimation");
    expect(run(["id\tdragon", "id\tcat", "id\t-", "id\tsprout", "id\tgolem"])).toEqual(["slime", "cat", "slime", "sprout", "golem"]);
  });

  test("the shell reads the chibi from the settings of the daemon, and shows the Slime when it lacks one", () => {
    // A value that is not a word is read as written (the daemon never sends one); the view shows the Slime.
    expect(run(["settingsdefault", "settings\t{}", "settings\tnot json", 'settings\t{"avatar":"cat"}', 'settings\t{"avatar":7}', 'settings\t{"avatar":"king","language":"en"}'])).toEqual([
      "slime",
      "slime",
      "slime",
      "cat",
      "7",
      "king",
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
    // The hop of a pack walks (the Slime Pousse: 12 frames at 12 fps), the hop of the others jumps (0.84 s).
    const packHops = AVATARS.findIndex((avatar) => avatar.sheets) * universe.length + universe.indexOf("hop");
    expect(lines[packHops]).toBe("1.0000");
    expect(lines[universe.indexOf("hop")]).toBe("0.8400");
  });

  test("the gestures a chibi plays on its own are the same in the shell and in the page, mood by mood", () => {
    const over = ["wiggle", "peek", "stretch", "turn", "bounce"];
    const lines = run([
      ...MOODS.map((mood) => `fidgetsin\t${mood}`),
      ...AVATARS.flatMap((avatar) => MOODS.map((mood) => `fidgets\t${avatar.id}\t${mood}`)),
      "fidgets\tdragon\tidle",
      ...over.map((clip) => `duration\tsprout\t${clip}`),
    ]);
    expect(lines.slice(0, MOODS.length)).toEqual(MOODS.map((mood) => (AVATAR_FIDGET_MOODS.includes(mood) ? "1" : "0")));
    let index = MOODS.length;
    for (const avatar of AVATARS) {
      for (const mood of MOODS) {
        expect(lines[index++], `${avatar.id} ${mood}`).toBe(avatarFidgetClips(avatar.id, mood).join(" "));
      }
    }
    expect(lines[index++]).toBe(avatarFidgetClips("slime", "idle").join(" "));
    // The five gestures of the body of a pack last as the gesture drawn in code, in the shell as in the page.
    expect(lines.slice(index).map(Number)).toEqual(over.map((clip) => avatarClipSeconds("sprout", clip)));
  });

  test("a sheet stands in a pose by one reading in the shell and in the page: about the foot, turned the other way from the square", () => {
    const moments = GESTURES.flatMap((clip) => [0.1, 0.25, 0.5, 0.75, 0.9].map((share) => [clip, share * GESTURE_SECONDS[clip]] as const));
    const lines = run(moments.map(([clip, at]) => `stand\t${clip}\t${at}`));
    moments.forEach(([clip, at], index) => {
      const expected = avatarSheetStand(gesturePose(clip, at));
      numbers(lines[index]!).forEach((value, which) => expect(value, `${clip} ${at}`).toBeCloseTo(expected[which]!, 4));
    });
  });

  test("the phrases are the same in the shell and in the page, occasion by occasion and language by language, and so is their clock", () => {
    const occasions = Object.keys(AVATAR_PHRASES) as AvatarOccasion[];
    expect(run(["occasions"])[0]!.split(" ")).toEqual(occasions);
    expect(run(["phrases"])).toEqual(occasions.map((occasion) => `${occasion}\t${AVATAR_PHRASES[occasion].fr.length}\t${AVATAR_PHRASES[occasion].en.length}`));
    for (const lang of ["fr", "en"] as const) {
      const asks = occasions.flatMap((occasion) => AVATAR_PHRASES[occasion][lang].map((_, index) => `phrase\t${occasion}\t${index}`));
      // Beyond the last phrase of an occasion, the first one comes again.
      const beyond = occasions.map((occasion) => `phrase\t${occasion}\t${AVATAR_PHRASES[occasion][lang].length + 3}`);
      // The language of the interface is set by the command "lang", before the phrases are read.
      const lines = run([`lang\t${lang}`, ...asks, ...beyond]);
      expect(lines.slice(0, asks.length)).toEqual(occasions.flatMap((occasion) => AVATAR_PHRASES[occasion][lang]));
      expect(lines.slice(asks.length)).toEqual(occasions.map((occasion) => AVATAR_PHRASES[occasion][lang][0]));
    }
    // The occasion a mood speaks of on its own, and the one an event speaks of.
    expect(run(MOODS.map((mood) => `occasionof\t${mood}`))).toEqual(MOODS.map((mood) => avatarOccasionOf(mood) ?? "-"));
    expect(run([...EVENTS, "later"].map((event) => `occasionofevent\t${event}`))).toEqual([
      ...EVENTS.map((event) => avatarOccasionOfEvent(event)),
      avatarOccasionOfEvent("listening"),
    ]);
    // How long a phrase is said, and the clock of the phrases.
    const said = [...AVATAR_PHRASES.idle.fr, "", "x".repeat(90)];
    expect(run(said.map((phrase) => `sayseconds\t${phrase}`)).map(Number)).toEqual(said.map((phrase) => Number(avatarSaySeconds(phrase).toFixed(4))));
    expect(numbers(run(["sayevery"])[0]!)).toEqual([AVATAR_SAY_SOONEST, AVATAR_SAY_SPREAD, AVATAR_SAY_SLEEP_EVERY, AVATAR_SAY_EVENT_LEAST, AVATAR_SAY_LEAST, AVATAR_SAY_MOST]);
  });

  test("every gesture of the body keeps every pack inside its square, over every frame of the three moods where it plays", () => {
    const verdict = run(["fidgetfits"])[0]!;
    expect(verdict).toMatch(/^ok (\d+)$/);
    // Nine packs, three moods, five gestures, read every 20 ms over every frame of the sheet of the mood.
    expect(Number(verdict.split(" ")[1])).toBeGreaterThan(9000);
    // Nothing goes beyond a side: the room read for each gesture is nil on all four.
    const room = run(["fidgetroom\t1\t1\t1"]).map((line) => line.split("\t"));
    expect(room.map(([pack, gesture]) => `${pack} ${gesture}`)).toEqual(SPRITES.flatMap((avatar) => ["wiggle", "peek", "stretch", "turn", "bounce"].map((gesture) => `${avatar.id} ${gesture}`)));
    for (const [pack, gesture, left, right, bottom, top] of room) {
      expect([left, right, bottom, top].map(Number), `${pack} ${gesture}`).toEqual([0, 0, 0, 0]);
    }
  }, 30_000);

  test("the bubble of a phrase holds every phrase of both languages on two lines at the most, tail down or up", () => {
    const every = Object.values(AVATAR_PHRASES).flatMap((pool) => [...pool.fr, ...pool.en]);
    // 150 points of text, the padding of both sides, and the stroke; two lines of 15 points, the padding and the tail.
    const everySize = run(every.map((phrase) => `saysize\t${phrase}`)).map((line) => line.split(" ").map(Number));
    for (const [phrase, [width, height]] of every.map((phrase, index) => [phrase, everySize[index]!] as const)) {
      expect(width, phrase).toBeLessThanOrEqual(150 + 28 + 1);
      expect(width, phrase).toBeGreaterThanOrEqual(40);
      expect(height, phrase).toBeLessThanOrEqual(2 * 15 + 16 + 7 + 1);
      expect(height, phrase).toBeGreaterThanOrEqual(15 + 16 + 7 + 1);
    }
    // The longest phrases fold on a second line rather than run wide.
    expect(Math.max(...everySize.map(([, height]) => height!))).toBeGreaterThan(15 + 16 + 7 + 1);
    // A few are written as images of twice their size: the pixels of a Retina screen.
    const picked = [AVATAR_PHRASES.listening.fr[2]!, AVATAR_PHRASES.needs_approval.fr[3]!, AVATAR_PHRASES.error.en[4]!, AVATAR_PHRASES.standby.en[2]!];
    const asks = picked.flatMap((phrase, index) => [1, 0].map((down) => `sayimage\t${phrase}\t${down}\t${join(workDir, `speech-${index}-${down}.png`)}`));
    expect(run(asks)).toEqual(asks.map(() => "ok"));
    const sizes = run(picked.map((phrase) => `saysize\t${phrase}`));
    asks.forEach((_, which) => {
      const [phrase, index] = [picked[Math.floor(which / 2)]!, Math.floor(which / 2)];
      const [width, height] = sizes[index]!.split(" ").map(Number);
      expect(pngSize(join(workDir, `speech-${index}-${which % 2}.png`)), phrase).toEqual([Math.ceil(width! * 2), Math.ceil(height! * 2)]);
    });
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

  test("the nine packs are there, with the sheets of the shared package, and a frame is read where it stands", () => {
    // The packs come from the folder of the interface: a folder a chibi.
    expect(run([`packs\t${PACKS}`])[0]).toBe("loaded sprout mushroom king mech golem pix-goblin pix-mushroom pix-eye pix-skeleton missing ");
    const framesOf = (avatar: (typeof SPRITES)[number]) => avatarSheets(avatar.id).reduce((sum, entry) => sum + entry.frames, 0);
    for (const avatar of SPRITES) {
      const entries = avatarSheets(avatar.id);
      const clips = Object.keys(avatar.events).length > 0 ? avatar.clips : [];
      const lines = run([`sheets\t${avatar.id}`, ...clips.map((clip) => `sheetfor\t${avatar.id}\t${clip}`), `sheetfor\t${avatar.id}\tcheer`, `sheetfor\t${avatar.id}\thop `]);
      expect(lines).toHaveLength(entries.length + clips.length + 2);
      entries.forEach((entry, index) => {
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
      expect(lines.slice(entries.length, entries.length + clips.length)).toEqual(clips.map((clip) => avatarSheetForClip(avatar.id, clip) || "-"));
      // A clip of the drawing has no sheet in a pack, and neither has a clip that does not exist.
      expect(lines[lines.length - 2]).toBe("-");
      expect(lines[lines.length - 1]).toBe("-");
    }
    // The ninth frame is the first of the second row, the twenty first the fifth of the third; an
    // index past the end reads the last frame.
    expect(run(["framerect\tsprout\tidle\t9", "framerect\tsprout\tattack\t20", "framerect\tsprout\tdeath\t99"])).toEqual([
      "178.0000 164.0000 178.0000 164.0000",
      "712.0000 328.0000 178.0000 164.0000",
      "712.0000 328.0000 178.0000 164.0000",
    ]);
    // Every frame of every sheet is drawn at the same place, where the shared package puts it.
    const asks = SPRITES.flatMap((avatar) => avatarSheets(avatar.id).map((entry) => [avatar.id, entry.sheet] as const));
    run(asks.map(([id, sheet]) => `cellinview\t${id}\t${sheet}`)).forEach((line, index) => {
      const [id, sheet] = asks[index]!;
      const cell = avatarSheetCellRect(id, sheet);
      expect(line, `${id} ${sheet}`).toBe([cell.x, cell.y, cell.width, cell.height].map((value) => value.toFixed(4)).join(" "));
    });
    // A sheet that loops turns, a sheet that plays once holds its last frame.
    expect(run(["frame\tsprout\tidle\t0\t1", "frame\tsprout\tidle\t0.124\t1", "frame\tsprout\tidle\t0.125\t1", "frame\tsprout\tidle\t4.375\t1", "frame\tsprout\tdeath\t10\t0", "frame\tsprout\tdeath\t-1\t1"])).toEqual(["0", "0", "1", "0", "20", "0"]);
  });

  test("the packs in pixel art are drawn without smoothing: on a Retina screen every pixel of their sheets is square", () => {
    // The flag is the one of the shared package, pack by pack.
    expect(run(SPRITES.map((avatar) => `crisp\t${avatar.id}`))).toEqual(SPRITES.map((avatar) => (avatar.pack?.crisp ? "1" : "0")));
    // The first and the last frame of every sheet, drawn as the floating window draws them: every run
    // of one colour, along the rows and down the columns, is a whole number of pixels of the sheet,
    // and a pixel of the sheet covers, at the scale of the sheet on two pixels a point, a whole
    // number of pixels of the screen (three at 1.5, two at 1).
    const crisp = SPRITES.filter((avatar) => avatar.pack?.crisp);
    expect(crisp.map((avatar) => avatar.id)).toEqual(["pix-goblin", "pix-mushroom", "pix-eye", "pix-skeleton"]);
    const asks = crisp.flatMap((avatar) =>
      avatarSheets(avatar.id).flatMap((entry) => [0, entry.frames - 1].map((frame) => [avatar.id, entry.sheet, frame] as const)),
    );
    expect(asks.length).toBeGreaterThan(30);
    run(asks.map(([id, sheet, frame]) => `crispruns\t${id}\t${sheet}\t${frame}`)).forEach((line, index) => {
      const [id, sheet] = asks[index]!;
      expect(line, `${id} ${sheet}`).toBe(`ok ${Math.round(avatarSheet(id, sheet).scale * 2)}`);
    });
  }, 60_000);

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

    // A frame around the boundaries of the first frames, at a lap, past it, and before the start, in
    // every sheet of every pack. The probe reads six decimals: both sides are given that same number.
    const asks = SPRITES.flatMap((avatar) =>
      avatarSheets(avatar.id).flatMap((entry) => {
        const lap = entry.frames / entry.fps;
        const times = [-1, 0, 0.001, 0.5 / entry.fps, 1 / entry.fps, 1.5 / entry.fps, lap - 0.001, lap, lap + 0.001, 2 * lap + 0.5 / entry.fps, 99];
        return times.map((time) => Number(time.toFixed(6))).flatMap((elapsed) => [0, 1].map((looping) => ({ id: avatar.id, sheet: entry.sheet, elapsed, looping })));
      }),
    );
    const frames = run(asks.map((ask) => `frame\t${ask.id}\t${ask.sheet}\t${ask.elapsed.toFixed(6)}\t${ask.looping}`));
    asks.forEach((ask, at) => {
      expect(Number(frames[at]), `${ask.id} ${ask.sheet} at ${ask.elapsed} looping ${ask.looping}`).toBe(avatarSheetFrame(ask.id, ask.sheet, ask.elapsed, ask.looping === 1));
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

  test("the eight states are the same table in the shell and in the page: the sheet that plays, its rate, its wait, its mark", () => {
    const lines = run(["states"]);
    expect(lines).toHaveLength(MOODS.length);
    MOODS.forEach((mood, index) => {
      const state = AVATAR_STATES[mood];
      const [name, role, rate, replay, mark] = lines[index]!.split("\t");
      expect(name).toBe(mood);
      expect(Number(role)).toBe(ROLES.indexOf(state.sheet));
      expect(Number(rate)).toBe(state.rate);
      expect(Number(replay)).toBe(state.replay);
      expect(mark).toBe(state.mark);
    });
    // Every mood has its sheet and its mark in every pack, at the mark's own place.
    for (const avatar of SPRITES) {
      const read = run([...MOODS.map((mood) => `mark\t${avatar.id}\t${mood}`), `anchor\t${avatar.id}`]);
      MOODS.forEach((mood, index) => {
        expect(read[index], `${avatar.id} ${mood}`).toBe(avatarMarkOf(avatar.id, mood));
      });
      const [x, y] = avatarMarkAnchor(avatar.id);
      expect(numbers(read[MOODS.length]!)).toEqual([x, y]);
    }
    // A chibi drawn in code says its state with its face: the letters of sleep alone, at the place of the Slime.
    for (const avatar of DRAWN) {
      expect(run(MOODS.map((mood) => `mark\t${avatar.id}\t${mood}`))).toEqual(MOODS.map((mood) => avatarMarkOf(avatar.id, mood)));
      expect(numbers(run([`anchor\t${avatar.id}`])[0]!)).toEqual([88, 104]);
    }
    // On the desktop a bubble sits above the head, where neither the badge of the corner nor the first
    // dot of the sessions ever comes; only the letters of sleep go to the upper right, since nothing
    // runs in standby.
    for (const avatar of SPRITES) {
      const [x, y] = avatarMarkAnchor(avatar.id);
      const seats = run(["think", "speak", "ask", "error", "sleep", "none"].map((mark) => `seat\t${avatar.id}\t${mark}`)).map(numbers);
      expect(seats.slice(0, 4), avatar.id).toEqual([[66, 117], [66, 117], [66, 117], [66, 117]]);
      expect(seats[4], avatar.id).toEqual([x, y]);
      // Above the head and under the top of the square, with the hop of the question and the stroke.
      expect(117 + 7 + 1.6 + AVATAR_MARK.bubble.stroke).toBeLessThan(128);
      // Clear of the badge of the corner (its ring from 84) and of the first dot (its right edge at 47).
      expect(66 + 12 + AVATAR_MARK.bubble.stroke).toBeLessThan(84);
      expect(66 - 14.5 - 2.3 - AVATAR_MARK.bubble.stroke).toBeGreaterThan(47);
    }
    // And the geometry of the marks is the same, number by number.
    const mark = AVATAR_MARK;
    const expected = [
      mark.bubble.rx, mark.bubble.ry, mark.bubble.stroke, mark.tail.from, mark.tail.to, ...mark.tail.tip,
      mark.trail[0].x, mark.trail[0].y, mark.trail[0].r, mark.trail[1].x, mark.trail[1].y, mark.trail[1].r, mark.trailStroke,
      mark.dots.span, mark.dots.radius, mark.bars.span, mark.bars.width, mark.bars.least, mark.bars.most,
      ...mark.ask.arc, mark.ask.from, mark.ask.to, ...mark.ask.stem, ...mark.ask.dot, mark.ask.radius, mark.ask.stroke,
      ...mark.error.stem[0], ...mark.error.stem[1], ...mark.error.dot,
      ...mark.sleep.seats[0], ...mark.sleep.seats[1], ...mark.sleep.seats[2],
      mark.sleep.size, mark.sleep.grow, mark.sleep.width, mark.sleep.stroke, AVATAR_MARK_MOVE,
    ];
    const read = numbers(run(["markgeometry"])[0]!);
    expect(read).toHaveLength(expected.length);
    read.forEach((value, index) => expect(value, `number ${index}`).toBeCloseTo(expected[index]!, 4));
  });

  test("the frame of a state and the size of a sheet are read the same by the shell and by the page, over every pack, mood and moment", () => {
    // Around the boundaries of the first frames, at a lap, past it, and before the start; from the
    // size of rest, from another size, and from none.
    const into = [-0.5, 0, 0.001, 0.075, 0.15, 0.5, 0.9, 1.3, 1.9, 1.9001, 2.4, 3.8, 3.81, 5.7, 5.7001, 60];
    const origins = [undefined, 0.2, 0.65];
    const asks = SPRITES.flatMap((avatar) =>
      MOODS.flatMap((mood) => into.flatMap((seconds) => origins.map((from) => ({ id: avatar.id, mood, seconds, from })))),
    );
    const lines = run(asks.map((ask) => `stateframe\t${ask.id}\t${ask.mood}\t0\t${ask.seconds.toFixed(4)}\t${(ask.from ?? avatarRestScale(ask.id)).toFixed(4)}`));
    expect(lines).toHaveLength(asks.length);
    asks.forEach((ask, at) => {
      const shared = avatarStateFrame(ask.id, ask.mood, 0, ask.seconds * 1000, ask.from);
      const [sheet, frame, scale] = lines[at]!.split("\t");
      expect(sheet, `${ask.id} ${ask.mood} at ${ask.seconds}`).toBe(shared.sheet);
      expect(Number(frame), `${ask.id} ${ask.mood} at ${ask.seconds}`).toBe(shared.frame);
      expect(Number(scale), `${ask.id} ${ask.mood} at ${ask.seconds} from ${ask.from}`).toBeCloseTo(shared.scale, 4);
    });
    // The size of a sheet in a clip, from the size shown just before it.
    const sizes = SPRITES.flatMap((avatar) =>
      avatarSheets(avatar.id).flatMap((entry) =>
        [0, 0.075, 0.15, 0.5, 3].flatMap((elapsed) => [undefined, 0.31, 0.6].map((from) => ({ id: avatar.id, sheet: entry.sheet, elapsed, from }))),
      ),
    );
    const scales = run(sizes.map((ask) => `scale\t${ask.id}\t${ask.sheet}\t${ask.elapsed}\t${(ask.from ?? avatarRestScale(ask.id)).toFixed(4)}`));
    expect(scales).toHaveLength(sizes.length);
    sizes.forEach((ask, at) => {
      expect(Number(scales[at]), `${ask.id} ${ask.sheet} at ${ask.elapsed} from ${ask.from}`).toBeCloseTo(avatarSheetScaleAt(ask.id, ask.sheet, ask.elapsed, ask.from), 4);
    });
    // The Slime Pousse jumps at 0.52 from a rest at 0.65, over the zoom of the console.
    expect(run(["restscale\tsprout", `scale\tsprout\twalk\t0\t0.65`, `scale\tsprout\twalk\t${AVATAR_ZOOM_SECONDS}\t0.65`, `scale\tsprout\twalk\t5\t0.65`])).toEqual(["0.6500", "0.6500", "0.5200", "0.5200"]);
  });

  test("what a mark shows is the same in the shell and on the page, at every moment of its first seconds and at rest", () => {
    const seconds = [-1, 0, 0.001, 0.05, 0.075, 0.1, 0.15, 0.2, 0.25, 0.3, 0.45, 0.5, 0.6, 0.75, 0.9, 1.0, 1.05, 1.3, 1.4, 1.65, 1.9, 2.0, 2.5, 3.0, 3.7, 3.81, 5.0];
    const asks = MARKS.flatMap((mark) => seconds.map((at) => ({ mark, at })));
    const lines = run(asks.map((ask) => `markframe\t${ask.mark}\t${ask.at}`));
    expect(lines).toHaveLength(asks.length);
    asks.forEach((ask, at) => {
      const shared = avatarMarkFrame(ask.mark, ask.at);
      const [shown, lift, dots, barCount, bars, letterCount, letters] = lines[at]!.split("\t");
      const label = `${ask.mark} at ${ask.at}`;
      expect(Number(shown), `${label} shown`).toBe(shared.shown ? 1 : 0);
      expect(Number(lift), `${label} lift`).toBeCloseTo(shared.lift, 4);
      numbers(dots!).forEach((value, index) => expect(value, `${label} dot ${index}`).toBeCloseTo(shared.dots[index]!, 4));
      expect(Number(barCount), `${label} bars`).toBe(shared.bars.length);
      // The probe prints the three seats of the bars even when none is shown: those of the page alone are compared.
      numbers(bars!).slice(0, shared.bars.length).forEach((value, index) => expect(value, `${label} bar ${index}`).toBeCloseTo(shared.bars[index]!, 4));
      expect(Number(letterCount), `${label} letters`).toBe(shared.letters.length);
      const read = letters ? letters.split(";").map(numbers) : [];
      expect(read).toHaveLength(shared.letters.length);
      read.forEach((letter, index) => {
        ["x", "y", "size", "alpha"].forEach((field, place) => {
          expect(letter[place], `${label} letter ${index} ${field}`).toBeCloseTo(shared.letters[index]![field as "x"] as number, 4);
        });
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

  test("everything a chibi draws stays inside its square: the drawing, the nine packs, zoom included", () => {
    expect(run(["drawnfits"])[0]).toBe("ok");
    const frames = SPRITES.reduce((sum, avatar) => sum + avatarSheets(avatar.id).reduce((count, entry) => count + entry.frames, 0), 0);
    const [fits, read] = run(["packfits"])[0]!.split(" ");
    expect(fits).toBe("ok");
    expect(Number(read)).toBe(frames);
    const [zooms, moments] = run(["clipfits"])[0]!.split(" ");
    expect(zooms).toBe("ok");
    expect(Number(moments)).toBeGreaterThan(2000);
  }, 60_000);

  test("at rest every chibi stands inside the frame the console draws around it, the head of every pack whole", () => {
    // Measured by the probe on the real geometry: the five chibis drawn in code at three breaths,
    // then every frame of every sheet of the nine packs at its scale, the sheet of the attack alone
    // let pass.
    const [fits, checked] = run(["framefits"])[0]!.split(" ");
    expect(fits).toBe("ok");
    expect(Number(checked)).toBe(DRAWN.length * 3 + SPRITES.reduce((sum, avatar) => sum + avatarSheets(avatar.id).reduce((count, entry) => count + entry.frames, 0), 0));
  }, 60_000);

  test("every mark of every pack is drawn inside the square, and shows only in the moods that wear one", () => {
    const lines = run(["marks"]);
    expect(lines[lines.length - 1]).toBe("markverdict\tok");
    const shown = new Map(lines.slice(0, -1).map((line) => line.split("\t").slice(1)).map(([id, mood, count]) => [`${id} ${mood}`, Number(count)]));
    expect(shown.size).toBe(SPRITES.length * MOODS.length);
    for (const avatar of SPRITES) {
      for (const mood of MOODS) {
        const mark = avatarMarkOf(avatar.id, mood);
        // What the page would show at the eighty one moments the probe reads (every 0.05 s of the first four seconds).
        const visible = mark === "none"
          ? 0
          : Array.from({ length: 81 }, (_, step) => avatarMarkFrame(mark, step * 0.05)).filter((frame) => frame.shown && (mark !== "sleep" || frame.letters.some((letter) => letter.alpha > 0.01))).length;
        // A thought, a word and a question are always there; the exclamation blinks; the letters of sleep come and go.
        expect(shown.get(`${avatar.id} ${mood}`), `${avatar.id} ${mood}`).toBe(visible);
      }
    }
  }, 60_000);

  test("each chibi covers its square with its own figure in every mood, and melts rather than vanish in standby", () => {
    const lines = run(["inked"]);
    expect(lines[lines.length - 1]).toBe("inkedverdict\tok");
    const counts = new Map(lines.slice(0, -1).map((line) => line.split("\t").slice(1)).map(([id, mood, count]) => [`${id} ${mood}`, Number(count)]));
    expect(counts.size).toBe(AVATARS.length * MOODS.length);
    for (const avatar of AVATARS) {
      for (const mood of MOODS) {
        // The figures in pixel art are small, and lie flat when they end: a lower floor for them.
        expect(counts.get(`${avatar.id} ${mood}`), `${avatar.id} ${mood}`).toBeGreaterThan(avatar.pack?.crisp ? 400 : 1000);
      }
    }
  }, 60_000);

  test("the probe renders the chibis by mood, each gesture frame by frame, a sheet and the states of a pack", () => {
    if (!workDir) throw new Error("no work folder");
    const grid = join(workDir, "grid.png");
    const strips = join(workDir, "strips");
    const sheet = join(workDir, "sheet.png");
    const states = join(workDir, "states.png");
    const lines = run([`grid\t${grid}`, `strips\t${strips}`, `packstrip\tsprout\tattack\t${sheet}`, `statestrip\tsprout\t${states}`]);
    // The grid (a light wallpaper and a dark one), the ten gestures, the sheet, the states.
    expect(lines).toHaveLength(2 + GESTURES.length + 2);
    expect(lines.slice(0, 2 + GESTURES.length).every((line) => line.endsWith("\t1"))).toBe(true);
    expect(lines[lines.length - 1]).toBe(`${states} 1`);
    // The fourteen chibis by the eight moods.
    expect(pngSize(grid)).toEqual([96 + 128 * AVATARS.length, 20 + 128 * MOODS.length]);
    expect(existsSync(join(workDir, "grid-dark.png"))).toBe(true);
    for (const clip of GESTURES) {
      // Thirteen moments, a row a chibi drawn in code.
      expect(pngSize(join(strips, `${clip}.png`))).toEqual([64 + 128 * 13, 128 * DRAWN.length]);
    }
    // Twenty one frames, eight on a row.
    expect(lines[lines.length - 2]).toBe(`${sheet} 1`);
    expect(pngSize(sheet)).toEqual([128 * 8, 128 * 3]);
    // Eight states, twelve moments.
    expect(pngSize(states)).toEqual([112 + 128 * 12, 20 + 128 * MOODS.length]);
  }, 60_000);
});
