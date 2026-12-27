import { splitTaskOutput } from "./report";
import type { RoutinePending, RoutineRunEnd } from "./routine";

import type { StageModels, TurnModel } from "./stages";
import type { WorkStage } from "./actions";
import type { ReadinessReport } from "./readiness";
import type { LocalCommandKind } from "./local-commands";
import type { CraftOperation, PendingArtCraftCall } from "./artcraft";
import type { ProjectLink } from "./projectLinks";
import type { ProjectFoundAddress } from "./projectFoundAddresses";

import { DEFAULT_TTS_VOICE } from "./tts";

// The settings are normalized in their own module: the defaults and the coercions of every
// setting are written once, and the read, the write and the route of the settings go through it.
export { normalizeComputerUseMode, normalizeDeciderMode, normalizeGoalCap, normalizeGoalMaxRounds, normalizeSettings, settingsPatchRefusal } from "./settings";

// The report page of a task and its recap live in their own module.
export {
  REPORT_MAX_CHARS,
  REPORT_TITLE_MAX_CHARS,
  REPORT_VOCABULARY,
  RECAP_BULLET,
  RECAP_HEADLINE_MAX_CHARS,
  reportText,
  reportTitle,
  sanitizeReportHtml,
  splitClosingBlocks,
  splitTaskOutput,
} from "./report";
export type { ClosingBlockKind, ClosingBlocks, ClosingOutput, TaskOutput } from "./report";

// The page of a scheduled task: one model for its file on the disk and for the console.
export * from "./routine";

// What the console shows carries no emoji: prose and Markdown are freed of them, code is kept.
export { withoutEmoji, withoutEmojiMarkdown } from "./emoji";
// A line of a journal, a title, the excerpt of the quick view: the words without the marks.
export { plainExcerpt, stripMarkdown } from "./plainText";

// The contract of the push events the daemon sends to the paired phones: the wire shape both
// sides read, so the phone never restates it.
export { clipPushTitle, PUSH_TITLE_MAX } from "./push";
export type { PushEventKind, PushEventPayload, PushEventState, PushSessionEventPayload, PushTestPayload } from "./push";

// The links that open the app on a project or on the page of a task, launched or not, and the
// keys of the query of the address of the console that carry the same.
export * from "./links";

// The addresses a project is reached at besides its folder (its production, a staging): each one
// opens in the browser.
export * from "./projectLinks";
export * from "./projectFoundAddresses";

export * from "./changelog";

export * from "./branches";

// The eighteen Craft apps of getartcraft.com: their catalog, the flags of their helper, the guard
// on the paths of a call and the settings that govern them.
export * from "./artcraft";

export * from "./actions";

/** What is put around an order before the agent reads it. */
export type OrderBlockName = "specialist" | "subagent" | "skills" | "instructions" | "memory" | "computer-use" | "order" | "recap-note" | "business-logic" | "schema";

/** One block of the prompt of an order: its name, the side of the order it stands on, and its size. */
export interface OrderBlock {
  name: OrderBlockName;
  side: "before" | "after" | "alone";
  chars: number;
}

/** Why a skill goes with an order. */
export type SkillReason = "specialist" | "session" | "project" | "named" | "words";

/** An order as the agent will read it, computed and never sent. */
export interface OrderPreview {
  /** The order without its tag of stage. */
  order: string;
  stage: WorkStage;
  model: TurnModel;
  specialist: { name: string; domain: string } | null;
  skills: Array<{ name: string; reason: SkillReason }>;
  blocks: OrderBlock[];
  /** The whole prompt, as it leaves. */
  prompt: string;
}

/** The files the agents read at every launch, at the root of a project. */
export const CONTEXT_FILE_NAMES = ["AGENTS.md", "CLAUDE.md", "GEMINI.md"] as const;
export type ContextFileName = (typeof CONTEXT_FILE_NAMES)[number];

/** One context file of a project: there or not, with its size and its date. */
export interface ProjectContextFile {
  name: ContextFileName;
  present: boolean;
  path: string;
  size: number | null;
  modifiedAt: string | null;
}

export * from "./stages";

export * from "./tts";

// The spoken shortcuts that run on the Mac without going to a model: phrases and pure matcher.
export * from "./local-commands";

// The readiness of ThinnyTT on this Mac: the checks, their pages and their sentences.
export * from "./readiness";

/** The agents ThinnyTT knows. Thinny is the agent the daemon runs itself. Codex is read from its app: its sessions are listed, no turn is started in it. */
export type AgentType = "thinny" | "claude" | "zcode" | "hermes" | "acp" | "codex";

/**
 * The agents ThinnyTT reads without driving them: their sessions are listed and read again while
 * they work, and nothing starts in them. The console offers no order, no stop, no new attempt
 * and no schedule for a session of one of them.
 */
export const READ_ONLY_AGENTS: readonly AgentType[] = ["codex"];

/** True for an agent ThinnyTT reads alone (see READ_ONLY_AGENTS). */
export function isReadOnlyAgent(agentType: AgentType): boolean {
  return READ_ONLY_AGENTS.includes(agentType);
}

export type SessionStatus =
  | "idle"
  | "running"
  | "waiting_approval"
  | "completed"
  | "error"
  | "archived";

export type SessionOrigin = "managed" | "discovered";

/**
 * Who wrote the title of a session. A placeholder (the start of its first message, a default
 * name) gives way to any other; a title written by the model of ThinnyTT gives way to the agent
 * and to the owner; theirs never gives way.
 */
export type SessionTitleSource = "placeholder" | "model" | "agent" | "owner" | "daemon";

export type SlimeMood =
  | "idle"
  | "working"
  | "needs_approval"
  | "error"
  | "listening"
  | "thinking"
  | "speaking"
  | "standby";

/**
 * The chibi that floats on the desktop and stands in the window. `slime` is the Slime of the app
 * and the default, drawn in code with the Cat, the Robot, the Ghost and the Bunny. The others are
 * drawn from sprite sheets published under CC0: five painted the same way by SpriteCanvas (the Slime
 * Pousse, the Champignon, the Slime Roi, the Mécha and the Golem), then four in pixel art by LuizMelo
 * (the Gobelin, the Champignon, the Œil volant and the Squelette, each followed by "(pixel)").
 */
export const AVATAR_IDS = ["slime", "sprout", "mushroom", "king", "mech", "golem", "pix-goblin", "pix-mushroom", "pix-eye", "pix-skeleton", "cat", "robot", "ghost", "bunny"] as const;
export type AvatarId = (typeof AVATAR_IDS)[number];
/** The chibis drawn from image sheets. */
export type SpriteAvatarId = "sprout" | "mushroom" | "king" | "mech" | "golem" | "pix-goblin" | "pix-mushroom" | "pix-eye" | "pix-skeleton";
/** The chibis drawn in code. */
export type DrawnAvatarId = Exclude<AvatarId, SpriteAvatarId>;

/** Normalizes an unknown chibi back to the Slime. */
export function normalizeAvatarId(value: unknown): AvatarId {
  return (AVATAR_IDS as readonly unknown[]).includes(value) ? (value as AvatarId) : "slime";
}

/**
 * The gestures a chibi drawn in code can play. Each is a short sequence of moves of 200 ms at the
 * most that starts from rest and comes back to it, so one can follow or cut another. Their length
 * in seconds, for the console: the shell holds the same table (ThinnyChibi.m) and a test reads
 * that the two agree.
 */
export const GESTURE_SECONDS = {
  hop: 0.84,
  cheer: 0.96,
  shake: 0.6,
  startle: 0.56,
  nod: 0.56,
  wiggle: 0.8,
  peek: 1.04,
  stretch: 0.96,
  turn: 0.8,
  bounce: 0.64,
} as const;
export type GestureClip = keyof typeof GESTURE_SECONDS;

/** What happens around the chibi and makes it answer with one of its clips. */
export type AvatarEvent = "work" | "done" | "failed" | "approval" | "listening";

export interface AvatarSpec {
  readonly id: AvatarId;
  /** Its animations, in the order the gallery and the menu of the desktop list them. */
  readonly clips: readonly string[];
  /** Those it plays on its own, from time to time, while it rests; those that are no sheet also come while it works or thinks (avatarFidgetClips). */
  readonly idle: readonly string[];
  /** The clip that answers each event. */
  readonly events: Readonly<Record<AvatarEvent, string>>;
  /** True when the chibi is drawn from image sheets rather than in code. */
  readonly sheets: boolean;
  /** Its sheets, when it is drawn from images. */
  readonly pack?: AvatarPack;
}

/**
 * One sheet of a pack of sprites: its frames, their rate, the cell they share, the foot of the
 * character in its cell (in pixels), and its scale in the square of 128 points (in points a pixel):
 * the largest round rate at which every frame stands inside the frame the console draws around a
 * figure (24 to 112 across, 30 to 114 up, the foot on AVATAR_SHEET_FOOT), so that a chibi drawn
 * from images fills its place in the window as the chibis drawn in code do. The sheet of its attack
 * alone may pass the frame, never the square of 128 points: a sheet whose drawing runs wide, a slash
 * or a fall, takes the largest round rate that keeps it inside. A sheet drawn at another rate than
 * the rest is reached through a zoom (avatarSheetScaleAt). The shell holds the same tables
 * (ThinnyChibi.m) and the same readings.
 */
export interface AvatarSheet {
  /** The name of the sheet in its pack, and of its file after the dash. */
  readonly sheet: string;
  readonly frames: number;
  readonly fps: number;
  readonly cell: readonly [number, number];
  /** The frames on a row of the sheet. */
  readonly perRow: number;
  readonly pivot: readonly [number, number];
  readonly scale: number;
}

/** The part a sheet plays for a chibi drawn from images. */
export type AvatarSheetRole = "rest" | "move" | "act" | "pain" | "end";

/** The sheets of a chibi drawn from images. */
export interface AvatarPack {
  /** The first word of the file of each sheet, `<file>-<sheet>.png`; they live in `chibis/<id>/`. */
  readonly file: string;
  /** Five sheets, in the order of the clips: rest, hop, leap, hurt, sleep. */
  readonly sheets: readonly AvatarSheet[];
  /** The sheet that plays each part. */
  readonly roles: Readonly<Record<AvatarSheetRole, string>>;
  /** The centre of the mark of the chibi in the square of 128 points, on the upper right of its head, clear of its face. */
  readonly mark: readonly [number, number];
  /**
   * True for a pack drawn in pixel art, a pixel of its sheets the unit of its drawing: the shell and
   * the page draw it without smoothing while a pixel of the sheet covers a whole pixel of the
   * screen, so that its pixels stay square.
   */
  readonly crisp: boolean;
}

const sheet = (name: string, frames: number, fps: number, cell: readonly [number, number], pivot: readonly [number, number], scale: number): AvatarSheet =>
  ({ sheet: name, frames, fps, cell, perRow: 8, pivot, scale });

const SLIME_CELL: readonly [number, number] = [178, 164];
const SLIME_FOOT: readonly [number, number] = [104, 153];
const WIDE_CELL: readonly [number, number] = [256, 256];
const WIDE_FOOT: readonly [number, number] = [128, 224];
const MUSHROOM_CELL: readonly [number, number] = [221, 156];
const MUSHROOM_FOOT: readonly [number, number] = [102, 143];
const GOLEM_CELL: readonly [number, number] = [288, 301];
const GOLEM_FOOT: readonly [number, number] = [149, 271];
const PIX_CELL: readonly [number, number] = [150, 150];

/**
 * The nine packs, read on 2026-12-24. The scale of each sheet was read on its own frames, as the
 * largest round rate that keeps every one of them inside the frame of the console, and inside the
 * square of 128 points. The four packs in pixel art (LuizMelo, "Monsters Creatures Fantasy") take
 * no other rates than 1.5 and 1: a pixel of their sheets then covers exactly three and two pixels
 * of a Retina screen, and stays square.
 */
const PACKS: Readonly<Record<SpriteAvatarId, AvatarPack>> = {
  sprout: {
    file: "slime",
    sheets: [
      sheet("idle", 35, 8, SLIME_CELL, SLIME_FOOT, 0.65),
      sheet("walk", 12, 12, SLIME_CELL, SLIME_FOOT, 0.52),
      sheet("attack", 21, 16, SLIME_CELL, SLIME_FOOT, 0.52),
      sheet("hurt", 8, 16, SLIME_CELL, SLIME_FOOT, 0.65),
      sheet("death", 21, 14, SLIME_CELL, SLIME_FOOT, 0.65),
    ],
    roles: { rest: "idle", move: "walk", act: "attack", pain: "hurt", end: "death" },
    mark: [88, 104],
    crisp: false,
  },
  mushroom: {
    file: "mushroom",
    sheets: [
      sheet("idle", 21, 5, MUSHROOM_CELL, MUSHROOM_FOOT, 0.55),
      sheet("walk", 12, 12, MUSHROOM_CELL, MUSHROOM_FOOT, 0.55),
      sheet("attack", 19, 16, MUSHROOM_CELL, MUSHROOM_FOOT, 0.55),
      sheet("hurt", 11, 18, MUSHROOM_CELL, MUSHROOM_FOOT, 0.55),
      // Its cap falls to the right: the sheet of its end is drawn smaller, and it wilts away.
      sheet("death", 17, 16, MUSHROOM_CELL, MUSHROOM_FOOT, 0.42),
    ],
    roles: { rest: "idle", move: "walk", act: "attack", pain: "hurt", end: "death" },
    mark: [90, 106],
    crisp: false,
  },
  king: {
    file: "slime-boss",
    sheets: [
      sheet("idle", 10, 8, WIDE_CELL, WIDE_FOOT, 0.32),
      sheet("hop", 8, 12, WIDE_CELL, WIDE_FOOT, 0.32),
      sheet("split", 8, 12, WIDE_CELL, WIDE_FOOT, 0.32),
      sheet("slam", 10, 14, WIDE_CELL, WIDE_FOOT, 0.32),
      sheet("death", 10, 12, WIDE_CELL, WIDE_FOOT, 0.32),
    ],
    roles: { rest: "idle", move: "hop", act: "split", pain: "slam", end: "death" },
    mark: [92, 106],
    crisp: false,
  },
  mech: {
    file: "mech-bot",
    sheets: [
      sheet("idle", 10, 8, WIDE_CELL, WIDE_FOOT, 0.39),
      sheet("march", 8, 10, WIDE_CELL, WIDE_FOOT, 0.38),
      sheet("laser", 10, 14, WIDE_CELL, WIDE_FOOT, 0.38),
      sheet("overheat", 8, 12, WIDE_CELL, WIDE_FOOT, 0.39),
      sheet("shutdown", 10, 12, WIDE_CELL, WIDE_FOOT, 0.38),
    ],
    roles: { rest: "idle", move: "march", act: "laser", pain: "overheat", end: "shutdown" },
    mark: [98, 107],
    crisp: false,
  },
  golem: {
    file: "golem",
    sheets: [
      sheet("idle", 21, 5, GOLEM_CELL, GOLEM_FOOT, 0.35),
      sheet("walk", 20, 10, GOLEM_CELL, GOLEM_FOOT, 0.31),
      sheet("attack", 28, 15, GOLEM_CELL, GOLEM_FOOT, 0.25),
      sheet("hurt", 8, 15, GOLEM_CELL, GOLEM_FOOT, 0.33),
      // Its fall spreads to the left: drawn smaller, its rubble stays inside the frame of the console.
      sheet("death", 24, 15, GOLEM_CELL, GOLEM_FOOT, 0.27),
    ],
    roles: { rest: "idle", move: "walk", act: "attack", pain: "hurt", end: "death" },
    mark: [92, 107],
    crisp: false,
  },
  // The four monsters of LuizMelo, in cells of 150 x 150 and drawn to the pixel, four or eight frames
  // on their single row. At 1.5 a pixel of a sheet covers three pixels of a Retina screen, at 1 two.
  "pix-goblin": {
    file: "goblin",
    sheets: [
      sheet("idle", 4, 6, PIX_CELL, [75, 101], 1.5),
      sheet("run", 8, 12, PIX_CELL, [75, 101], 1.5),
      // Its slash runs from one edge of the square to the other, and it falls to the right when it
      // ends: those two sheets are drawn at 1, or the window would cut them.
      sheet("attack", 8, 12, PIX_CELL, [75, 101], 1),
      sheet("takehit", 4, 12, PIX_CELL, [75, 101], 1.5),
      sheet("death", 4, 8, PIX_CELL, [75, 101], 1),
    ],
    roles: { rest: "idle", move: "run", act: "attack", pain: "takehit", end: "death" },
    mark: [91, 100],
    crisp: true,
  },
  "pix-mushroom": {
    file: "mushroom",
    sheets: [
      sheet("idle", 4, 6, PIX_CELL, [76, 101], 1.5),
      sheet("run", 8, 12, PIX_CELL, [76, 101], 1.5),
      // Its sparks reach the right edge of the square.
      sheet("attack", 8, 12, PIX_CELL, [76, 101], 1.5),
      // It is knocked down to the left: at 1.5 it would pass the frame of the console.
      sheet("takehit", 4, 12, PIX_CELL, [76, 101], 1),
      sheet("death", 4, 8, PIX_CELL, [76, 101], 1.5),
    ],
    roles: { rest: "idle", move: "run", act: "attack", pain: "takehit", end: "death" },
    mark: [84, 102],
    crisp: true,
  },
  // The flying eye has no walk: it flies at rest as at work, eight pixels above the floor. Its four
  // sheets are drawn at the same rate: it never changes size.
  "pix-eye": {
    file: "eye",
    sheets: [
      sheet("flight", 8, 10, PIX_CELL, [76.5, 101], 1.5),
      sheet("attack", 8, 12, PIX_CELL, [76.5, 101], 1.5),
      sheet("takehit", 4, 12, PIX_CELL, [76.5, 101], 1.5),
      sheet("death", 4, 8, PIX_CELL, [76.5, 101], 1.5),
    ],
    roles: { rest: "flight", move: "flight", act: "attack", pain: "takehit", end: "death" },
    mark: [99, 106],
    crisp: true,
  },
  // The skeleton is the tallest of the four: drawn at 1.5, its raised sword reaches the top of the
  // frame. Its foot stands two pixels right of the middle of its figure, so that the whole of it,
  // the sword included, sits at the centre. Its slash is long, and it is knocked down and falls
  // wide: those three sheets are drawn at 1, or the window would cut them. Its mark sits under its
  // sword, at the right of its body: the upper right is the sword.
  "pix-skeleton": {
    file: "skeleton",
    sheets: [
      sheet("idle", 4, 6, PIX_CELL, [84, 101], 1.5),
      sheet("walk", 4, 8, PIX_CELL, [84, 101], 1.5),
      sheet("attack", 8, 12, PIX_CELL, [84, 101], 1),
      sheet("takehit", 4, 12, PIX_CELL, [84, 101], 1),
      sheet("death", 4, 8, PIX_CELL, [84, 101], 1),
    ],
    roles: { rest: "idle", move: "walk", act: "attack", pain: "takehit", end: "death" },
    mark: [97, 80],
    crisp: true,
  },
};

/**
 * The clips of a chibi drawn from images: a sheet each, in the order of its pack, then five gestures
 * its body plays over the sheet of its mood (it leans, looks around, stretches, turns, bounces)
 * without dropping the sheet it rests or walks on. A gesture whose name is a sheet keeps the sheet:
 * the hop of a pack walks.
 */
const PACK_CLIPS: readonly string[] = ["rest", "hop", "leap", "hurt", "sleep", "wiggle", "peek", "stretch", "turn", "bounce"];
/** The clips a pack plays on its own at rest: its walk, its attack, and the gestures of its body. */
const PACK_IDLE: readonly string[] = ["hop", "leap", "wiggle", "peek", "stretch", "turn", "bounce"];

function spriteAvatar(id: SpriteAvatarId): AvatarSpec {
  const pack = PACKS[id];
  // The sheet a clip of the pack plays, read from the pack itself: the registry is still being built here.
  const played = (clip: string): string =>
    clip === "rest" ? pack.roles.rest : clip === "hop" ? pack.roles.move : clip === "leap" ? pack.roles.act : clip === "hurt" ? pack.roles.pain : clip === "sleep" ? pack.roles.end : "";
  return {
    id,
    clips: PACK_CLIPS,
    // A clip that plays the very sheet of rest would change nothing: the flying eye has no walk apart from its flight.
    idle: PACK_IDLE.filter((clip) => played(clip) !== pack.roles.rest),
    events: { work: "hop", done: "leap", failed: "hurt", approval: "hop", listening: "rest" },
    sheets: true,
    pack,
  };
}

const GESTURES: readonly GestureClip[] = ["hop", "cheer", "shake", "startle", "nod", "wiggle", "peek", "stretch", "turn", "bounce"];
const GESTURE_EVENTS: Readonly<Record<AvatarEvent, GestureClip>> = {
  work: "hop",
  done: "cheer",
  failed: "shake",
  approval: "startle",
  listening: "nod",
};
const GESTURE_IDLE: readonly GestureClip[] = ["wiggle", "peek", "stretch", "turn", "bounce"];

function drawnAvatar(id: AvatarId): AvatarSpec {
  return { id, clips: GESTURES, idle: GESTURE_IDLE, events: GESTURE_EVENTS, sheets: false };
}

/** Every chibi, the default first, then those drawn from painted images, then those drawn in pixel art, then those drawn in code. The shell holds the same registry (ThinnyChibi.m). */
export const AVATARS: readonly AvatarSpec[] = [
  drawnAvatar("slime"),
  spriteAvatar("sprout"),
  spriteAvatar("mushroom"),
  spriteAvatar("king"),
  spriteAvatar("mech"),
  spriteAvatar("golem"),
  spriteAvatar("pix-goblin"),
  spriteAvatar("pix-mushroom"),
  spriteAvatar("pix-eye"),
  spriteAvatar("pix-skeleton"),
  drawnAvatar("cat"),
  drawnAvatar("robot"),
  drawnAvatar("ghost"),
  drawnAvatar("bunny"),
];

export function avatarSpec(id: unknown): AvatarSpec {
  return AVATARS.find((avatar) => avatar.id === id) ?? AVATARS[0]!;
}

/**
 * One key of a gesture drawn in code: the moment of the clip, as a share of its length, and the pose
 * held there. Between two keys every value follows the curve of the console. Up is positive for `dy`;
 * the scales are about the line the body stands on; `sway` carries the parts that follow the body
 * (the ears, the tail, the antenna, the hem), from -1 to 1. The same tables as ThinnyChibi.m of the
 * shell: a test reads that the two agree, key by key.
 */
export interface GestureKey {
  readonly t: number;
  readonly dx: number;
  readonly dy: number;
  readonly sx: number;
  readonly sy: number;
  readonly rotate: number;
  readonly sway: number;
  /** 0 for an open eye, 1 for a closed one. */
  readonly lid: number;
  /** -1 to 1: the eyes turn left or right. */
  readonly look: number;
}

/** The face a gesture asks for over the face of the mood. */
export type GestureFace = "mood" | "happy" | "wide" | "squint";

const key = (t: number, dx: number, dy: number, sx: number, sy: number, rotate: number, sway: number, lid: number, look: number): GestureKey => ({
  t, dx, dy, sx, sy, rotate, sway, lid, look,
});

/** The keys of each gesture, by increasing time. The first and the last are at rest. */
export const GESTURE_KEYS: Readonly<Record<GestureClip, readonly GestureKey[]>> = {
  hop: [
    key(0, 0, 0, 1, 1, 0, 0, 0, 0),
    key(0.14, 0, 0, 1.12, 0.86, 0, -0.85, 0, 0), // it crouches
    key(0.36, 0, 8, 0.92, 1.06, 0, 1, 0, 0), // it rises, drawn out
    key(0.57, 0, 9, 1, 1.01, 0, 0.4, 0, 0), // the top of the jump
    key(0.74, 0, 0, 1.16, 0.84, 0, -0.75, 0, 0), // it lands, wide and low
    key(0.93, 0, 0, 0.96, 1.04, 0, 0.3, 0, 0), // it springs back
    key(1, 0, 0, 1, 1, 0, 0, 0, 0),
  ],
  cheer: [
    key(0, 0, 0, 1, 1, 0, 0, 0, 0),
    key(0.1, 0, 0, 1.1, 0.88, 0, -0.75, 0, 0),
    key(0.27, 0, 8, 0.93, 1.06, -6, 0.9, 0, 0),
    key(0.44, 0, 0, 1.12, 0.88, 0, -0.6, 0, 0),
    key(0.56, 0, 0, 0.96, 1.05, 0, 0.5, 0, 0),
    key(0.71, 0, 6, 0.96, 1.07, 6, 0.75, 0, 0), // a second jump, to the other side
    key(0.88, 0, 0, 1.1, 0.9, 0, -0.5, 0, 0),
    key(1, 0, 0, 1, 1, 0, 0, 0, 0),
  ],
  shake: [
    key(0, 0, 0, 1, 1, 0, 0, 0, 0),
    key(0.12, -5, 0, 0.97, 1.03, -6, 0.6, 0, 0),
    key(0.28, 5, 0, 0.97, 1.03, 6, -0.6, 0, 0),
    key(0.44, -4, 0, 0.97, 1.03, -5, 0.5, 0, 0),
    key(0.6, 4, 0, 0.97, 1.03, 4, -0.5, 0, 0),
    key(0.76, -2, 0, 0.99, 1.01, -2, 0.25, 0, 0),
    key(0.88, 1, 0, 1, 1, 1, -0.1, 0, 0),
    key(1, 0, 0, 1, 1, 0, 0, 0, 0),
  ],
  startle: [
    key(0, 0, 0, 1, 1, 0, 0, 0, 0),
    key(0.14, 0, 0, 1.14, 0.84, 0, -1, 0, 0),
    key(0.43, 0, 10, 0.9, 1.04, 0, 1, 0, 0), // higher than a hop: it jumps
    key(0.71, 0, 0, 1.18, 0.82, 0, -0.85, 0, 0),
    key(0.86, 0, 0, 0.96, 1.04, 0, 0.4, 0, 0),
    key(1, 0, 0, 1, 1, 0, 0, 0, 0),
  ],
  nod: [
    key(0, 0, 0, 1, 1, 0, 0, 0, 0),
    key(0.18, 0, -2, 1.06, 0.94, 0, 0.5, 0, 0), // it dips forward
    key(0.36, 0, 1, 0.98, 1.02, 0, -0.35, 0, 0),
    key(0.54, 0, -2, 1.06, 0.94, 0, 0.5, 0, 0),
    key(0.75, 0, 0, 0.98, 1.02, 0, -0.25, 0, 0),
    key(1, 0, 0, 1, 1, 0, 0, 0, 0),
  ],
  wiggle: [
    key(0, 0, 0, 1, 1, 0, 0, 0, 0),
    key(0.16, 0, 0, 1, 1, -9, -1, 0, 0),
    key(0.38, 0, 0, 1, 1, 9, 1, 0, 0),
    key(0.6, 0, 0, 1, 1, -7, -0.75, 0, 0),
    key(0.8, 0, 0, 1, 1, 5, 0.55, 0, 0),
    key(1, 0, 0, 1, 1, 0, 0, 0, 0),
  ],
  peek: [
    key(0, 0, 0, 1, 1, 0, 0, 0, 0),
    key(0.12, -1, 0, 1, 1, -5, -0.5, 0, -1), // it looks to its left
    key(0.42, -1, 0, 1, 1, -5, -0.5, 0, -1),
    key(0.56, 1, 0, 1, 1, 5, 0.5, 0, 1), // then to its right
    key(0.9, 1, 0, 1, 1, 5, 0.5, 0, 1),
    key(1, 0, 0, 1, 1, 0, 0, 0, 0),
  ],
  stretch: [
    key(0, 0, 0, 1, 1, 0, 0, 0, 0),
    key(0.16, 0, 0, 1.1, 0.9, 0, -0.75, 0.2, 0),
    key(0.31, 0, 2, 0.99, 1.02, 0, 0, 0.6, 0),
    key(0.46, 0, 3, 0.9, 1.12, 0, 0.85, 1, 0), // drawn out, eyes shut
    key(0.66, 0, 3, 0.92, 1.1, 0, 0.6, 1, 0),
    key(0.84, 0, 0, 1.06, 0.95, 0, -0.35, 0, 0),
    key(1, 0, 0, 1, 1, 0, 0, 0, 0),
  ],
  turn: [
    key(0, 0, 0, 1, 1, 0, 0, 0, 0),
    key(0.12, 0, 0, 0.86, 1.03, -5, -0.5, 0, 0),
    key(0.25, 0, 0, 0.72, 1.05, -10, -0.85, 0, 0),
    key(0.37, 0, 0, 0.38, 1.07, -5, -0.45, 0, 0),
    key(0.5, 0, 0, 0.06, 1.08, 0, 0, 0, 0), // seen edge-on: it has turned
    key(0.62, 0, 0, 0.38, 1.07, 5, 0.45, 0, 0),
    key(0.75, 0, 0, 0.72, 1.05, 10, 0.85, 0, 0),
    key(0.87, 0, 0, 0.86, 1.03, 5, 0.5, 0, 0),
    key(1, 0, 0, 1, 1, 0, 0, 0, 0),
  ],
  bounce: [
    key(0, 0, 0, 1, 1, 0, 0, 0, 0),
    key(0.12, 0, 0, 1.08, 0.9, 0, -0.6, 0, 0),
    key(0.3, 0, 5, 0.96, 1.05, 0, 0.5, 0, 0), // each bounce is lower
    key(0.42, 0, 0, 1.08, 0.9, 0, -0.5, 0, 0),
    key(0.56, 0, 3, 0.98, 1.03, 0, 0.35, 0, 0),
    key(0.66, 0, 0, 1.06, 0.93, 0, -0.35, 0, 0),
    key(0.78, 0, 1.5, 1, 1.01, 0, 0.2, 0, 0),
    key(0.88, 0, 0, 1.03, 0.97, 0, -0.1, 0, 0),
    key(1, 0, 0, 1, 1, 0, 0, 0, 0),
  ],
};

export const GESTURE_FACES: Readonly<Record<GestureClip, GestureFace>> = {
  hop: "mood",
  cheer: "happy",
  shake: "squint",
  startle: "wide",
  nod: "mood",
  wiggle: "mood",
  peek: "mood",
  stretch: "mood",
  turn: "mood",
  bounce: "mood",
};

/**
 * One sheet of the CC0 pack: its frames, their rate, the cell they share, the foot of the character
 * in its cell (in pixels), and its scale in the square of 128 points (in points a pixel): the
 * largest at which every frame of the sheet stands inside the square. The sheets where the slime
 * jumps or lunges are drawn smaller than the others. The shell holds the same table (ThinnyChibi.m).
 */
export interface AvatarSheet {
  readonly sheet: string;
  readonly frames: number;
  readonly fps: number;
  readonly cell: readonly [number, number];
  readonly perRow: number;
  readonly pivot: readonly [number, number];
  readonly scale: number;
}

/** Where the foot of the character stands in the square of 128 points. */
export const AVATAR_SHEET_FOOT: readonly [number, number] = [64, 36];

/** The length of the zoom that carries a sheet from the size shown before it to its own. */
export const AVATAR_ZOOM_SECONDS = 0.15;

/** The sheets of a chibi drawn from images; empty for a chibi drawn in code. */
export function avatarSheets(id: unknown): readonly AvatarSheet[] {
  return avatarSpec(id).pack?.sheets ?? [];
}

/** One sheet of a chibi, by its name in its pack; the first of them when the name is not one of its sheets. */
export function avatarSheet(id: unknown, sheet: string): AvatarSheet {
  const sheets = avatarSheets(id);
  return sheets.find((entry) => entry.sheet === sheet) ?? sheets[0]!;
}

/** The sheet of a chibi that plays a part; empty for a chibi drawn in code. */
export function avatarSheetRole(id: unknown, role: AvatarSheetRole): string {
  return avatarSpec(id).pack?.roles[role] ?? "";
}

/** The scale of rest of a chibi drawn from images: that of the sheet it rests on. */
export function avatarRestScale(id: unknown): number {
  return avatarSheet(id, avatarSheetRole(id, "rest")).scale;
}

/**
 * The curve of the console, cubic-bezier(0.2, 0, 0, 1): the time of the point whose x is `t`, read
 * on y. Clamped to [0, 1].
 */
export function consoleEase(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  // Forty halvings: past them the ends come out exact to the double, a pose at rest the pose at rest.
  let low = 0;
  let high = 1;
  for (let step = 0; step < 40; step += 1) {
    const u = (low + high) / 2;
    const at = 0.6 * u * (1 - u) * (1 - u) + u * u * u;
    if (at < x) low = u;
    else high = u;
  }
  const u = (low + high) / 2;
  return 3 * (1 - u) * u * u + u * u * u;
}

// The size a sheet takes from the size shown just before it, over the motion of the console.
const scaleReached = (id: unknown, own: number, shown: number | undefined, elapsed: number): number => {
  const origin = shown ?? avatarRestScale(id);
  const place = consoleEase(Math.min(1, Math.max(0, elapsed) / AVATAR_ZOOM_SECONDS));
  return own + (origin - own) * (1 - place);
};

/**
 * The scale of a sheet `elapsed` seconds after it began while `from` was shown (a clip, or the sheet
 * of a mood that begins; the size of rest when omitted): the size shown gives way to the size of the
 * sheet over the motion of the console, then holds. The sheets where a character jumps are drawn
 * smaller than the rest, so a chibi never passes from one size to another at once. The same reading
 * as ThinnyChibiSheetScaleAt of the shell.
 */
export function avatarSheetScaleAt(id: unknown, sheet: string, elapsed: number, from?: number): number {
  return scaleReached(id, avatarSheet(id, sheet).scale, from, elapsed);
}

/**
 * Where a frame of a sheet is drawn in the square of 128 points, origin at the bottom left corner:
 * the sheet at `scale` (its own by default), the foot of the character on AVATAR_SHEET_FOOT.
 */
export function avatarSheetCellRect(id: unknown, sheet: string, scale?: number): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } {
  const entry = avatarSheet(id, sheet);
  const [cellWidth, cellHeight] = entry.cell;
  const [pivotX, pivotY] = entry.pivot;
  const at = scale ?? entry.scale;
  return {
    x: AVATAR_SHEET_FOOT[0] - pivotX * at,
    y: AVATAR_SHEET_FOOT[1] - (cellHeight - pivotY) * at,
    width: cellWidth * at,
    height: cellHeight * at,
  };
}

/** The part each clip of a chibi drawn from images plays. */
const CLIP_ROLE: Readonly<Record<string, AvatarSheetRole>> = { rest: "rest", hop: "move", leap: "act", hurt: "pain", sleep: "end" };

/** The sheet a clip of a chibi drawn from images plays; empty for any other chibi. */
export function avatarSheetForClip(id: unknown, clip: string): string {
  const role = Object.hasOwn(CLIP_ROLE, clip) ? CLIP_ROLE[clip] : undefined;
  return role ? avatarSheetRole(id, role) : "";
}

/** How long a clip of a chibi lasts, in seconds; 0 for a clip it does not have. A clip of a pack lasts as long as its sheet, a gesture of its body as long as the gesture drawn in code. */
export function avatarClipSeconds(id: unknown, clip: string): number {
  const avatar = avatarSpec(id);
  if (!avatar.clips.includes(clip)) return 0;
  const gesture = clip in GESTURE_SECONDS ? GESTURE_SECONDS[clip as GestureClip] : 0;
  if (avatar.sheets) {
    const sheet = avatarSheetForClip(avatar.id, clip);
    if (!sheet) return gesture;
    const entry = avatarSheet(id, sheet);
    return entry.frames / entry.fps;
  }
  return clip in GESTURE_SECONDS ? GESTURE_SECONDS[clip as GestureClip] : 0;
}

/** The names of the chibis in the two languages of the interface. The shell holds the same (ThinnyChibi.m). */
export const AVATAR_NAMES: Readonly<Record<AvatarId, { readonly fr: string; readonly en: string }>> = {
  slime: { fr: "Slime", en: "Slime" },
  sprout: { fr: "Slime Pousse", en: "Sprout Slime" },
  mushroom: { fr: "Champignon", en: "Mushroom" },
  king: { fr: "Slime Roi", en: "King Slime" },
  mech: { fr: "Mécha", en: "Mech" },
  golem: { fr: "Golem", en: "Golem" },
  "pix-goblin": { fr: "Gobelin (pixel)", en: "Goblin (pixel)" },
  "pix-mushroom": { fr: "Champignon (pixel)", en: "Mushroom (pixel)" },
  "pix-eye": { fr: "Œil volant (pixel)", en: "Flying eye (pixel)" },
  "pix-skeleton": { fr: "Squelette (pixel)", en: "Skeleton (pixel)" },
  cat: { fr: "Chat", en: "Cat" },
  robot: { fr: "Robot", en: "Robot" },
  ghost: { fr: "Fantôme", en: "Ghost" },
  bunny: { fr: "Lapin", en: "Bunny" },
};

/** The names of the clips, by their identifier, in the two languages of the interface. */
export const CLIP_NAMES: Readonly<Record<string, { readonly fr: string; readonly en: string }>> = {
  hop: { fr: "Saut", en: "Hop" },
  cheer: { fr: "Joie", en: "Cheer" },
  shake: { fr: "Tremble", en: "Shake" },
  startle: { fr: "Sursaut", en: "Startle" },
  nod: { fr: "Acquiesce", en: "Nod" },
  wiggle: { fr: "Ondule", en: "Wiggle" },
  peek: { fr: "Regarde autour", en: "Look around" },
  stretch: { fr: "S'étire", en: "Stretch" },
  turn: { fr: "Tourne", en: "Turn" },
  bounce: { fr: "Rebond", en: "Bounce" },
  rest: { fr: "Repos", en: "Rest" },
  leap: { fr: "Bond", en: "Leap" },
  hurt: { fr: "Blessure", en: "Hurt" },
  sleep: { fr: "Sommeil", en: "Sleep" },
};

export function avatarName(id: unknown, lang: ResolvedLanguage): string {
  const entry = AVATAR_NAMES[normalizeAvatarId(id)];
  return lang === "en" ? entry.en : entry.fr;
}

/** The words of the clips of the packs whose sheets have a name of their own; the others read CLIP_NAMES. */
const PACK_CLIP_NAMES: Readonly<Record<string, Readonly<Record<string, { readonly fr: string; readonly en: string }>>>> = {
  mushroom: { hop: { fr: "Trot", en: "Trot" }, leap: { fr: "Attaque", en: "Attack" } },
  king: { hop: { fr: "Bond", en: "Hop" }, leap: { fr: "Fente", en: "Split" }, hurt: { fr: "Tape", en: "Slam" } },
  mech: {
    hop: { fr: "Marche", en: "March" },
    leap: { fr: "Tir", en: "Shot" },
    hurt: { fr: "Surchauffe", en: "Overheat" },
    sleep: { fr: "Extinction", en: "Shutdown" },
  },
  golem: { hop: { fr: "Marche", en: "Walk" }, leap: { fr: "Attaque", en: "Attack" } },
  "pix-goblin": { hop: { fr: "Course", en: "Run" }, leap: { fr: "Attaque", en: "Attack" }, hurt: { fr: "Coup reçu", en: "Take hit" } },
  "pix-mushroom": { hop: { fr: "Course", en: "Run" }, leap: { fr: "Attaque", en: "Attack" }, hurt: { fr: "Coup reçu", en: "Take hit" } },
  "pix-eye": { hop: { fr: "Vol", en: "Flight" }, leap: { fr: "Attaque", en: "Attack" }, hurt: { fr: "Coup reçu", en: "Take hit" } },
  "pix-skeleton": { hop: { fr: "Marche", en: "Walk" }, leap: { fr: "Attaque", en: "Attack" }, hurt: { fr: "Coup reçu", en: "Take hit" } },
};

/** The name of a clip in a language; those of its own pack when `id` is given. */
export function avatarClipName(clip: string, lang: ResolvedLanguage, id?: unknown): string {
  const own = id === undefined ? undefined : PACK_CLIP_NAMES[avatarSpec(id).id]?.[clip];
  const entry = own ?? (Object.hasOwn(CLIP_NAMES, clip) ? CLIP_NAMES[clip] : undefined);
  if (!entry) return clip;
  return lang === "en" ? entry.en : entry.fr;
}

/** Where a chibi drawn in code stands for one frame: the values of a key of GESTURE_KEYS, and the face it asks for. */
export interface AvatarPose {
  readonly dx: number;
  readonly dy: number;
  readonly sx: number;
  readonly sy: number;
  readonly rotate: number;
  readonly sway: number;
  readonly lid: number;
  readonly look: number;
  readonly face: GestureFace;
}

export const AVATAR_REST_POSE: AvatarPose = { dx: 0, dy: 0, sx: 1, sy: 1, rotate: 0, sway: 0, lid: 0, look: 0, face: "mood" };

/**
 * The pose of a gesture `elapsed` seconds in: between two keys every value follows the curve of the
 * console. Before the start and after the end the chibi rests. The same reading as
 * ThinnyChibiGesturePose of the shell.
 */
export function gesturePose(clip: string, elapsed: number): AvatarPose {
  const keys = clip in GESTURE_KEYS ? GESTURE_KEYS[clip as GestureClip] : undefined;
  const seconds = clip in GESTURE_SECONDS ? GESTURE_SECONDS[clip as GestureClip] : 0;
  if (!keys || elapsed <= 0 || elapsed >= seconds) return AVATAR_REST_POSE;
  const moment = elapsed / seconds;
  let from = keys[0]!;
  let to = keys[keys.length - 1]!;
  for (let index = 1; index < keys.length; index += 1) {
    if (keys[index]!.t >= moment) {
      from = keys[index - 1]!;
      to = keys[index]!;
      break;
    }
  }
  const span = to.t - from.t;
  const place = span > 0.00001 ? consoleEase((moment - from.t) / span) : 1;
  const between = (start: number, end: number) => start + (end - start) * place;
  return {
    dx: between(from.dx, to.dx),
    dy: between(from.dy, to.dy),
    sx: between(from.sx, to.sx),
    sy: between(from.sy, to.sy),
    rotate: between(from.rotate, to.rotate),
    sway: between(from.sway, to.sway),
    lid: between(from.lid, to.lid),
    look: between(from.look, to.look),
    face: GESTURE_FACES[clip as GestureClip],
  };
}

/** True when a body seen edge-on hides its face. */
export function avatarPoseHidesFace(pose: AvatarPose): boolean {
  return pose.sx < 0.35;
}

/**
 * The frame of a sheet to show `elapsed` seconds into a clip: the frames pass at the rate of the
 * sheet, and the clip holds its last frame; a loop starts again. The same reading as
 * ThinnyChibiSheetFrame of the shell.
 */
export function avatarSheetFrame(id: unknown, sheet: string, elapsed: number, looping: boolean): number {
  const entry = avatarSheet(id, sheet);
  if (avatarSheets(id).length === 0 || elapsed < 0) return 0;
  const frame = Math.floor(elapsed * entry.fps);
  return looping ? frame % entry.frames : Math.min(entry.frames - 1, frame);
}

/** What is drawn over the sprite of a chibi to say its state. A chibi drawn in code says most of it with its face. */
export type AvatarMark = "none" | "think" | "speak" | "ask" | "error" | "sleep";

/**
 * What a chibi drawn from images shows in each mood: the sheet that plays, how fast (a share of the
 * rate of the sheet), how long it waits before it plays again when it plays once (0: it holds its
 * last frame), and the mark drawn over it. The sheet of rest and the sheet of a move loop; the three
 * others play once. The shell holds the same table (ThinnyChibi.m).
 */
export interface AvatarState {
  readonly sheet: AvatarSheetRole;
  readonly rate: number;
  readonly replay: number;
  readonly mark: AvatarMark;
}

export const AVATAR_STATES: Readonly<Record<SlimeMood, AvatarState>> = {
  idle: { sheet: "rest", rate: 1, replay: 0, mark: "none" },
  working: { sheet: "move", rate: 1, replay: 0, mark: "none" },
  thinking: { sheet: "rest", rate: 0.5, replay: 0, mark: "think" },
  speaking: { sheet: "rest", rate: 1, replay: 0, mark: "speak" },
  needs_approval: { sheet: "rest", rate: 1, replay: 0, mark: "ask" },
  error: { sheet: "pain", rate: 1, replay: 1.4, mark: "error" },
  standby: { sheet: "end", rate: 1, replay: 0, mark: "sleep" },
  listening: { sheet: "rest", rate: 1, replay: 0, mark: "none" },
};

/** The state a mood shows; that of rest for a mood the tables do not know. */
export function avatarStateOf(mood: SlimeMood): AvatarState {
  return AVATAR_STATES[mood] ?? AVATAR_STATES.idle;
}

/** The mark a chibi wears in a mood: those of its pack, or the letters of sleep alone when it is drawn in code. */
export function avatarMarkOf(id: unknown, mood: SlimeMood): AvatarMark {
  const mark = avatarStateOf(mood).mark;
  return avatarSpec(id).sheets ? mark : mark === "sleep" ? "sleep" : "none";
}

/** What a chibi drawn from images shows at a moment of a mood. */
export interface AvatarStateFrame {
  readonly sheet: string;
  readonly frame: number;
  readonly scale: number;
}

/**
 * The frame a chibi drawn from images shows `since` the mood began, `now` on the same clock (in
 * milliseconds): its sheet from its first frame, looping, playing again after its wait, or holding
 * its last frame. A sheet drawn at another size than `from`, the size shown just before the mood
 * began (the size of rest when omitted), is reached over the motion of the console, so that the
 * chibi never passes from one size to another at once. The same reading as ThinnyChibiStateFrame
 * of the shell.
 */
export function avatarStateFrame(id: unknown, mood: SlimeMood, since: number, now: number, from?: number): AvatarStateFrame {
  const state = avatarStateOf(mood);
  const name = avatarSheetRole(id, state.sheet);
  const entry = avatarSheet(id, name);
  const elapsed = Math.max(0, (now - since) / 1000);
  const fps = entry.fps * state.rate;
  const played = entry.frames / fps;
  const looping = state.sheet === "rest" || state.sheet === "move";
  let at = elapsed;
  let frame = entry.frames - 1;
  if (looping) {
    frame = Math.floor(elapsed * fps) % entry.frames;
  } else if (state.replay > 0) {
    at = elapsed % (played + state.replay);
    frame = at < played ? Math.floor(at * fps) % entry.frames : entry.frames - 1;
  } else {
    frame = Math.min(entry.frames - 1, Math.floor(elapsed * fps));
  }
  // The zoom belongs to the first run alone: a sheet that plays again keeps the size it reached.
  const scale = scaleReached(id, entry.scale, from, elapsed);
  return { sheet: name, frame, scale };
}

/**
 * The geometry of the marks, around the centre each pack gives them (AvatarPack.mark), in points
 * counted from that centre, y up: a bubble with a tail towards the head, and what it holds. The
 * shell holds the same numbers (ThinnyChibi.m).
 */
export const AVATAR_MARK = {
  bubble: { rx: 12, ry: 7, stroke: 1.5 },
  /** The tail of a word: the angles (in degrees, y up) where it leaves the bubble, and its tip, counted from the centre of the bubble. */
  tail: { from: 250, to: 195, tip: [-14, -11] },
  /** The two circles that trail from a thought towards the head: their centres from the centre of the bubble, and their radius. */
  trail: [{ x: -10.5, y: -8, r: 2.3 }, { x: -14.5, y: -12.5, r: 1.4 }],
  /** The outline of the two circles that trail, thinner than that of the bubble. */
  trailStroke: 1.3,
  /** The three dots of a thought: how far each one stands from the centre, and their radius. */
  dots: { span: 5.5, radius: 1.8 },
  /** The three bars of a word: how far each one stands from the centre, their width, their least and most height. */
  bars: { span: 4.8, width: 2.4, least: 3, most: 9 },
  /** The question mark: an arc of the circle (x, y, radius) from 165 degrees down to -75, the end of its stem, its dot. */
  ask: { arc: [-0.3, 1.9, 2.7], from: 165, to: -75, stem: [-0.4, -2.3], dot: [-0.5, -4.9], radius: 1.15, stroke: 1.9 },
  /** The exclamation mark: a stem and a dot. */
  error: { stem: [[0, 3.6], [0, -1.8]], dot: [0, -4.8], radius: 1.15, stroke: 1.9 },
  /** The letters of sleep: the centre of each one, the size of the first and how each one grows, a Z as wide as this share of its size and drawn this thick. */
  sleep: { seats: [[-10, -8], [-1.5, -2], [7, 4]], size: 3.2, grow: 1.2, width: 0.62, stroke: 0.36 },
} as const;

/** The centre of the marks of a chibi drawn from images, in the square of 128 points. */
export function avatarMarkAnchor(id: unknown): readonly [number, number] {
  return avatarSpec(id).pack?.mark ?? [88, 104];
}

/** The length of one move of a mark, in seconds: the motion of the console, and the longest it allows. */
export const AVATAR_MARK_MOVE = 0.15;

/** The heights of the three bars of a word, as a share of their range: one line a step of 0.3 seconds. */
const SPEAK_STEPS: readonly (readonly number[])[] = [
  [0.9, 0.3, 0.6],
  [0.4, 0.8, 0.3],
  [0.7, 0.3, 0.9],
  [0.3, 0.6, 0.5],
  [0.8, 0.9, 0.2],
  [0.5, 0.2, 0.8],
  [1, 0.5, 0.4],
  [0.2, 0.7, 1],
];
const SPEAK_STEP = 0.3;
const THINK_LAP = 1.4;
const ASK_LAP = 1.4;
const SLEEP_LAP = 1.9;

/** What a mark shows at a moment, around its centre. */
export interface AvatarMarkFrame {
  /** The three dots of a thought: their ink, 0 to 1. */
  readonly dots: readonly number[];
  /** The three bars of a word: their height in points. */
  readonly bars: readonly number[];
  /** How high the sign is lifted: the question hops. */
  readonly lift: number;
  /** Whether the bubble and its sign are shown at all: the exclamation blinks. */
  readonly shown: boolean;
  /** The letters of sleep: the centre of each one, its size and its ink, 0 to 1. */
  readonly letters: ReadonlyArray<{ readonly x: number; readonly y: number; readonly size: number; readonly alpha: number }>;
}

const NOTHING: AvatarMarkFrame = { dots: [0, 0, 0], bars: [], lift: 0, shown: false, letters: [] };

/** A move of a mark `seconds` in: 0 before it starts, 1 once it is over, the curve of the console between. */
const moved = (seconds: number): number => consoleEase(seconds / AVATAR_MARK_MOVE);

/** What a mark shows when nothing moves: every sign whole. */
const STILL: Readonly<Record<AvatarMark, AvatarMarkFrame>> = {
  none: NOTHING,
  think: { ...NOTHING, dots: [1, 1, 1], shown: true },
  speak: { ...NOTHING, bars: [0.8, 0.4, 0.65].map((share) => AVATAR_MARK.bars.least + (AVATAR_MARK.bars.most - AVATAR_MARK.bars.least) * share), shown: true },
  ask: { ...NOTHING, shown: true },
  error: { ...NOTHING, shown: true },
  sleep: {
    ...NOTHING,
    shown: true,
    letters: AVATAR_MARK.sleep.seats.map((seat, index) => ({ x: seat[0], y: seat[1], size: AVATAR_MARK.sleep.size + AVATAR_MARK.sleep.grow * index, alpha: 1 })),
  },
};

/**
 * What a mark draws `seconds` into the mood. Every move lasts AVATAR_MARK_MOVE and rests between
 * two: the dots light one after the other and go out together, the bars change height by steps,
 * the question hops once a lap, the exclamation blinks, the letters of sleep come one after the
 * other. A negative time is the mark at rest, whole, for Reduce Motion. The same reading as
 * ThinnyChibiMarkFrame of the shell.
 */
export function avatarMarkFrame(mark: AvatarMark, seconds: number): AvatarMarkFrame {
  if (seconds < 0) return STILL[mark];
  const at = seconds;
  if (mark === "think") {
    const lap = at % THINK_LAP;
    return {
      ...NOTHING,
      shown: true,
      dots: [0, 1, 2].map((index) => {
        const lit = moved(lap - 0.2 * index) * (1 - moved(lap - 1));
        return 0.2 + 0.8 * lit;
      }),
    };
  }
  if (mark === "speak") {
    const { least, most } = AVATAR_MARK.bars;
    const bars = [0, 1, 2].map((index) => {
      const local = Math.max(0, at - 0.1 * index);
      const step = Math.floor(local / SPEAK_STEP);
      const from = SPEAK_STEPS[step % SPEAK_STEPS.length]![index]!;
      const to = SPEAK_STEPS[(step + 1) % SPEAK_STEPS.length]![index]!;
      return least + (most - least) * (from + (to - from) * moved(local % SPEAK_STEP));
    });
    return { ...NOTHING, bars, shown: true };
  }
  if (mark === "ask") {
    const lap = at % ASK_LAP;
    return { ...NOTHING, shown: true, lift: lap < AVATAR_MARK_MOVE ? 1.6 * Math.sin((Math.PI * lap) / AVATAR_MARK_MOVE) : 0 };
  }
  if (mark === "error") return { ...NOTHING, shown: Math.floor(at * 2) % 2 === 0 };
  if (mark === "sleep") {
    const { seats, size, grow } = AVATAR_MARK.sleep;
    const lap = at % SLEEP_LAP;
    return {
      ...NOTHING,
      shown: true,
      letters: seats.map((seat, index) => {
        const seen = moved(lap - 0.25 * index) * (1 - moved(lap - 1.5));
        return { x: seat[0], y: seat[1], size: size + grow * index, alpha: seen };
      }),
    };
  }
  return NOTHING;
}

/** What the chibi reads of two states of the Slime to know what happened around it. */
export interface AvatarCounts {
  readonly runningCount: number;
  readonly errorCount: number;
  readonly pendingApprovalCount: number;
  readonly activeSessions: ReadonlyArray<{ readonly status: string }>;
}

function runningOf(state: AvatarCounts): number {
  return Math.max(state.runningCount, state.activeSessions.filter((session) => session.status === "running").length);
}

function failedOf(state: AvatarCounts): number {
  return Math.max(state.errorCount, state.activeSessions.filter((session) => session.status === "error").length);
}

/**
 * What happened between two states, in the order the shell reads it (ThinnyChibiEventBetween): a
 * session that failed, then one that waits for the owner, then the end of the last work that ran,
 * then work that starts. Null when nothing of these happened.
 */
export function avatarEventBetween(before: AvatarCounts | null | undefined, after: AvatarCounts | null | undefined): AvatarEvent | null {
  if (!before || !after) return null;
  if (failedOf(after) > failedOf(before)) return "failed";
  if (after.pendingApprovalCount > before.pendingApprovalCount) return "approval";
  if (runningOf(before) > 0 && runningOf(after) === 0) return "done";
  if (runningOf(after) > runningOf(before)) return "work";
  return null;
}

/** The moods in which a chibi left alone plays a clip of its own: the three that last, where nothing asks anything of it. */
export const AVATAR_FIDGET_MOODS: readonly SlimeMood[] = ["idle", "working", "thinking"];

/**
 * The clips a chibi plays on its own in a mood, as the shell does (ThinnyChibiFidgetClips). At rest,
 * every clip of its idle list. While it works or thinks, only the clips that are no sheet: a pack
 * keeps walking on the sheet of its mood while its body leans or bounces, and a chibi drawn in code
 * plays all its idle clips. In any other mood, nothing.
 */
export function avatarFidgetClips(id: unknown, mood: SlimeMood): readonly string[] {
  if (!AVATAR_FIDGET_MOODS.includes(mood)) return [];
  const avatar = avatarSpec(id);
  if (mood === "idle") return avatar.idle;
  return avatar.idle.filter((clip) => avatarSheetForClip(avatar.id, clip) === "");
}

/**
 * The clip a chibi plays on its own in a mood, as the shell does: another one than the last played
 * when it has several. Null in a mood where it plays none.
 */
export function avatarFidgetClip(id: unknown, mood: SlimeMood, last: string | null, pick: () => number = Math.random): string | null {
  const every = avatarFidgetClips(id, mood);
  if (every.length === 0) return null;
  const choices = every.filter((clip) => clip !== last);
  const pool = choices.length > 0 ? choices : every;
  return pool[Math.min(pool.length - 1, Math.floor(pick() * pool.length))] ?? null;
}

/** The clips a chibi plays on its own while it rests, as the shell does; the last one played is left out. */
export function avatarIdleClip(id: unknown, last: string | null, pick: () => number = Math.random): string | null {
  return avatarFidgetClip(id, "idle", last, pick);
}

/**
 * The transform that stands a sheet of a pack in a pose, in the square of the shell (y up): the
 * body moved, scaled about the line of its foot and turned about its foot, as the body of a chibi
 * drawn in code stands (poseTransform of the page). The six numbers of the matrix, in the order
 * a, b, c, d, tx, ty. The shell holds the same reading (ThinnyChibiSheetStand).
 */
export function avatarSheetStand(pose: { dx: number; dy: number; sx: number; sy: number; rotate: number }): readonly [number, number, number, number, number, number] {
  const [fx, fy] = AVATAR_SHEET_FOOT;
  const radians = (pose.rotate * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  // translate(fx + dx, fy + dy) . rotate . scale(sx, sy) . translate(-fx, -fy)
  const a = cos * pose.sx;
  const b = sin * pose.sx;
  const c = -sin * pose.sy;
  const d = cos * pose.sy;
  return [a, b, c, d, fx + pose.dx - (a * fx + c * fy), fy + pose.dy - (b * fx + d * fy)];
}

/** What a phrase speaks of: a mood, or the end of a work (the other events speak as the mood they bring). */
export type AvatarOccasion = "idle" | "working" | "thinking" | "needs_approval" | "error" | "standby" | "listening" | "done";

/**
 * The phrases of a chibi, by occasion and in the two languages of the interface: short, true of
 * their occasion alone (they never count nor name anything), and never longer than two lines of the
 * bubble. The shell holds the same lists (ThinnyChibiSpeech.m) and a test reads that the two agree.
 */
export const AVATAR_PHRASES: Readonly<Record<AvatarOccasion, { readonly fr: readonly string[]; readonly en: readonly string[] }>> = {
  idle: {
    fr: ["Rien en cours. Je suis là.", "Une tâche à me confier ?", "Tout est calme par ici.", "Je veille.", "Prêt quand vous l'êtes.", "Dites-moi si besoin.", "Les sessions sont au repos.", "Un mot et je m'en occupe."],
    en: ["Nothing running. I am here.", "A task for me?", "All quiet around here.", "I am keeping watch.", "Ready when you are.", "Tell me if you need anything.", "The sessions are at rest.", "One word and I am on it."],
  },
  working: {
    fr: ["Je travaille.", "C'est en cours.", "Ça avance.", "Encore un moment.", "Une session tourne.", "Je vous préviens quand c'est fini.", "Toujours au travail.", "Je reste dessus."],
    en: ["I am working.", "It is running.", "Making progress.", "One more moment.", "A session is running.", "I will tell you when it is done.", "Still at work.", "I am staying on it."],
  },
  thinking: {
    fr: ["Voyons voir…", "Hmm.", "Une idée en chemin.", "Je réfléchis.", "Un instant.", "Ça demande de la réflexion."],
    en: ["Let me see…", "Hmm.", "An idea is on its way.", "I am thinking.", "One moment.", "That one takes some thought."],
  },
  needs_approval: {
    fr: ["J'ai besoin de votre accord.", "Une validation attend.", "Je bloque sans vous.", "Dès que vous validez, je continue.", "À vous de décider."],
    en: ["I need your approval.", "A decision is waiting.", "I am stuck without you.", "Approve it and I go on.", "It is yours to decide."],
  },
  error: {
    fr: ["Oups, ça a échoué.", "Une session est en échec.", "Quelque chose a cassé.", "Il faut jeter un œil.", "Ça ne s'est pas passé comme prévu.", "Une erreur à regarder."],
    en: ["Oops, that failed.", "A session has failed.", "Something broke.", "It needs a look.", "That did not go as planned.", "An error to look at."],
  },
  standby: {
    fr: ["Je sommeille.", "Je reste à l'écoute.", "Réveillez-moi si besoin.", "Rien à l'horizon.", "Petit somme."],
    en: ["I am dozing.", "I am still listening.", "Wake me if you need me.", "Nothing on the horizon.", "A little nap."],
  },
  listening: {
    fr: ["Je vous écoute.", "Parlez, je suis là.", "Oui ?", "Je vous entends.", "Un ordre, une question ?"],
    en: ["I am listening.", "Speak, I am here.", "Yes?", "I can hear you.", "An order, a question?"],
  },
  done: {
    fr: ["C'est terminé.", "Voilà, c'est fini.", "Bon, terminé.", "Plus rien en cours.", "Le travail est fait.", "C'est dans la boîte."],
    en: ["All done.", "There, finished.", "Right, done.", "Nothing left running.", "The work is done.", "That is in the box."],
  },
};

/** The occasion a mood speaks of on its own; null for a mood that keeps quiet: speaking is the assistant's turn. */
export function avatarOccasionOf(mood: SlimeMood): AvatarOccasion | null {
  return mood === "speaking" ? null : mood;
}

/** The occasion an event speaks of: work that starts speaks as a work, a failure as an error, an approval as the wait for one. */
export function avatarOccasionOfEvent(event: AvatarEvent): AvatarOccasion {
  if (event === "work") return "working";
  if (event === "failed") return "error";
  if (event === "approval") return "needs_approval";
  return event;
}

/** The longest phrase of the two languages, in characters: the bubble is drawn for it. */
export const AVATAR_PHRASE_LONGEST = Math.max(...Object.values(AVATAR_PHRASES).flatMap((pool) => [...pool.fr, ...pool.en].map((phrase) => phrase.length)));

/** A phrase of an occasion in a language, another one than `last` when there are several. */
export function avatarPhrase(occasion: AvatarOccasion, lang: ResolvedLanguage, last: string | null = null, pick: () => number = Math.random): string {
  const every = AVATAR_PHRASES[occasion][lang];
  const choices = every.filter((phrase) => phrase !== last);
  const pool = choices.length > 0 ? choices : every;
  return pool[Math.min(pool.length - 1, Math.floor(pick() * pool.length))] ?? "";
}

/** The phrase at an index of its occasion in a language; the first one beyond the end. */
export function avatarPhraseAt(occasion: AvatarOccasion, lang: ResolvedLanguage, index: number): string {
  const pool = AVATAR_PHRASES[occasion][lang];
  return pool[index >= 0 && index < pool.length ? index : 0] ?? "";
}

/** One draw of a tick of the clock, between 0 and 1: the same in every place a chibi is shown. */
const drawOfTick = (tick: number): number => {
  let mixed = Math.imul(tick ^ 0x9e3779b9, 0x85ebca6b);
  mixed ^= mixed >>> 13;
  mixed = Math.imul(mixed, 0xc2b2ae35);
  mixed ^= mixed >>> 16;
  return (mixed >>> 0) / 4294967296;
};

/**
 * The phrase of one call of the clock, from the number of that call alone: a character shown in
 * several places of the console says the same thing everywhere, and never the same phrase twice
 * in a row.
 */
export function avatarPhraseOfTick(occasion: AvatarOccasion, lang: ResolvedLanguage, tick: number): string {
  const pool = AVATAR_PHRASES[occasion][lang];
  // What each call said since the first, so that none repeats the one before: a short walk, a call every half minute.
  let shown = -1;
  for (let at = 0; at <= tick; at += 1) {
    const raw = Math.min(pool.length - 1, Math.floor(drawOfTick(at) * pool.length));
    shown = pool.length > 1 && raw === shown ? (raw + 1) % pool.length : raw;
  }
  return pool[Math.max(0, shown)] ?? "";
}

/** How long a phrase is said, in seconds: long enough to be read at a glance, never more than five. */
export const AVATAR_SAY_LEAST = 2.2;
export const AVATAR_SAY_MOST = 5;
export function avatarSaySeconds(phrase: string): number {
  return Math.min(AVATAR_SAY_MOST, Math.max(AVATAR_SAY_LEAST, 1.6 + 0.055 * phrase.length));
}

/** Left alone, a chibi says a phrase every 26 to 56 seconds; in standby it speaks on every fourth call of the clock. */
export const AVATAR_SAY_SOONEST = 26;
export const AVATAR_SAY_SPREAD = 30;
export const AVATAR_SAY_SLEEP_EVERY = 4;
/** Two phrases that answer an event are never nearer than this, in seconds: many sessions must not make a chatterbox. */
export const AVATAR_SAY_EVENT_LEAST = 10;

/** How long the eyes of the chibi stay shut in a blink, in seconds. */
export const AVATAR_BLINK_SECONDS = 0.13;
/** A blink comes every 3.5 to 6 seconds. */
export const AVATAR_BLINK_SOONEST = 3.5;
export const AVATAR_BLINK_SPREAD = 2.5;
/** Left alone at rest, the chibi plays one of its idle clips every 14 to 30 seconds. */
export const AVATAR_IDLE_SOONEST = 14;
export const AVATAR_IDLE_SPREAD = 16;

export type LanguageCode = "fr" | "en" | "auto";
export type ResolvedLanguage = "fr" | "en";
/** `local`: the voice of macOS. `qwen`: the local engine Qwen3-TTS. `cloud`: a synthesis by key API. */
export type VoiceMode = "local" | "qwen" | "cloud";
export type AssistantProvider =
  | "auto"
  | "anthropic"
  | "openai"
  | "openai-compatible"
  | "local-cli"
  | "deterministic";

export interface AgentModelMap {
  claude: string;
  zcode: string;
  hermes: string;
  acp: string;
  /** Empty, always: no turn of Codex is started. */
  codex: string;
  /** Empty: the model of the built-in agent is read from `thinnyModel` instead. */
  thinny: string;
}

/**
 * What a project works with in the skill base bundled with ThinnyTT: whole sources (their id), and
 * single skills (their name). Empty: the whole base, as for a project that chose nothing.
 */
export interface ProjectSkillScope {
  /** Sources of the base whose skills the orders of the project may call on. */
  sources: string[];
  /** Skills briefed with every order of the project, whatever its words. */
  skills: string[];
  /** Skills its orders never call on by their words, though their source is chosen or the scope is open. */
  excluded?: string[];
  /** A note by skill name, briefed with the skill for this project. */
  notes?: Record<string, string>;
  /**
   * Who set the scope: "folder" when ThinnyTT read it from the folder of the project and may read it
   * again, "owner" when the owner chose it by hand and it is never touched. Absent: a scope set
   * before the field existed, which is the owner's.
   */
  setBy?: "folder" | "owner";
}

/** What writing the links of a project's skills into its folder did, as the daemon answers it. */
export interface ProjectSkillLinksOutcome {
  /** Skills linked now, by name. */
  linked: string[];
  /** Skills whose link was already there. */
  kept: string[];
  /** Links of ThinnyTT removed: out of the scope, or the setting switched off. */
  removed: string[];
  /** Names of the folder held by something else: a real folder, or a link elsewhere. Never replaced. */
  held: string[];
}

/** What the folder of a project holds for the skills of its scope. */
export interface ProjectSkillLinks {
  /** Whether the setting asks for the skills to be linked into the folder. */
  enabled: boolean;
  /** Whether the link to the base, in the folder of ThinnyTT, stands. */
  store: boolean;
  /** The skills of the scope, each with whether its link stands in the folder. */
  skills: Array<{ name: string; linked: boolean }>;
  /** Names of the folder held by something else: a real folder, or a link elsewhere. Never replaced. */
  held: string[];
}

/** The frameworks the folder of a project names, as far as the skill base teaches them. */
export interface ProjectSkillStack {
  /** Every framework its manifests and its markers name. */
  tools: string[];
  /** The major version of Prisma one of its manifests declares; null when none does or it does not read. */
  prismaMajor: number | null;
  /** The frameworks that choose a source in the base (Prisma with its version): the ones a line names. */
  taught: string[];
}

/** What the folder of a project says it works with, and what it holds for its skills. */
export interface ProjectSkillFolderReading {
  /** Whether the folder of the project is still there. */
  exists: boolean;
  links: ProjectSkillLinks;
  stack: ProjectSkillStack;
  /** The scope the folder calls for; null when it names no framework the base teaches. */
  scope: ProjectSkillScope | null;
}

/** The answer of a reading of the folder asked by hand: the scope is set, and the links follow. */
export interface ProjectSkillConfigureAnswer extends ProjectSkillFolderReading {
  project: ProjectRecord;
  /** What writing the links did; null when nothing was written. */
  outcome: ProjectSkillLinksOutcome | null;
}

/** How much a project used one skill. */
export interface SkillUseStat {
  name: string;
  /** Null for a skill of the folder of the project. */
  source: string | null;
  /** Where the skill of the folder stands. Absent for a skill of the base. */
  path?: string;
  count: number;
  sessions: number;
  lastUsedAt: string | null;
}

/** What a project made of the skills, read from its transcripts when the tab is shown. */
export interface ProjectSkillUsage {
  /** The skills briefed with its orders. */
  offered: SkillUseStat[];
  /** The skills whose files its agents opened. */
  opened: SkillUseStat[];
}

/** Characters of instructions on a project, at the most. */
export const PROJECT_INSTRUCTIONS_MAX = 4000;

/** The most a text of knowledge of a project holds (its business logic, its schema), in code points. */
export const PROJECT_KNOWLEDGE_MAX = 6000;

/** The two texts of knowledge of a project: what it does, and how its data is shaped. */
export type KnowledgePart = "businessLogic" | "dataSchema";
export const KNOWLEDGE_PARTS: readonly KnowledgePart[] = ["businessLogic", "dataSchema"];

export interface ProjectRecord {
  id: string;
  name: string;
  path: string;
  defaultAgent: AgentType;
  gitBranch: string | null;
  /** Skills of the base the project works with. Absent on a record read before the column existed. */
  skills?: ProjectSkillScope;
  /** The reference of production fixed by hand (a branch, or origin/<branch>). Null or empty: found by itself. */
  productionBranch?: string | null;
  /** How to work in this project, as its owner wrote it. Empty: none was written. */
  instructions: string;
  /** What the project does: its rules, its vocabulary, as its owner wrote or kept it. Empty or absent: none was written. */
  businessLogic?: string;
  /** The schema of the project: where its data lives, its main tables and their relations. Empty or absent: none was written. */
  dataSchema?: string;
  /** The model each tool starts with for each stage on this project. Absent when none was chosen. */
  stageModels?: StageModels;
  createdAt: string;
  updatedAt: string;
  /**
   * The last moment something happened in this project: the last move of one of its sessions, or
   * the last change of its record when none is later. The lists show it first. Absent on a record
   * read before the field existed.
   */
  lastActivityAt?: string;
  /**
   * The addresses the project is reached at besides its folder, as its owner kept them: its
   * production, a staging. Each one opens in the browser. Absent when none was kept, and on a
   * record read before the field existed.
   */
  links?: ProjectLink[];
}

/**
 * What tells a folder is a project, as the reading of a folder names it: a repository, a manifest
 * of a language, or sources alone.
 */
export const PROJECT_KINDS = [
  "git",
  "node",
  "deno",
  "python",
  "rust",
  "go",
  "java",
  "kotlin",
  "dotnet",
  "swift",
  "dart",
  "ruby",
  "php",
  "elixir",
  "cpp",
  "c",
  "csharp",
  "zig",
  "julia",
  "haskell",
  "scala",
  "nix",
  "godot",
  "unity",
  "r",
  "javascript",
  "typescript",
  "shell",
  "lua",
] as const;

/** A folder the daemon found to be a project, by what it holds. */
export interface DetectedProject {
  /** The absolute path of the folder. */
  path: string;
  /** The name of the folder. */
  name: string;
  /** What told the folder is a project, in the order found: ids of `PROJECT_KINDS`. */
  kinds: string[];
  /** The files and folders that told it (`package.json`, `.git`), or the extensions of its sources. */
  markers: string[];
}

/** How many projects one ask adds at the most. */
export const PROJECTS_BATCH_MAX = 100;

/** What the reading of a folder found. */
export interface DetectProjectsResult {
  /** The folder read, absolute. */
  root: string;
  /** The projects found, by path. */
  projects: DetectedProject[];
  /** How many folders were read. */
  scanned: number;
  /** True when the reading stopped at its budget (folders or time): there may be more, deeper. */
  truncated: boolean;
}

/** What the route answers: the reading, each project saying whether ThinnyTT knows it already. */
export interface DetectProjectsResponse extends DetectProjectsResult {
  projects: Array<DetectedProject & { known: boolean }>;
}

/** Why a turn ended before its work was done, as the daemon read it. */
export type SessionFailureKind = "sleep" | "network" | "quota" | "model" | "protocol" | "silent" | "restart";

/** When ThinnyTT runs a cut order again: soon, at the first wake that lasts, or when the limit of the plan comes back. */
export type SessionRetry = "soon" | "awake" | "reset";

/** Why a session is in error, and what ThinnyTT does about it. */
export interface SessionDiagnosis {
  kind: SessionFailureKind;
  /** When the limit of the plan comes back, for a quota. Null otherwise. Milliseconds since the epoch. */
  resetAt: number | null;
  /** How ThinnyTT runs the order again by itself. Null when it leaves the order to the owner. */
  retry: SessionRetry | null;
}

export interface SessionRecord {
  id: string;
  projectId: string | null;
  projectName: string;
  agentType: AgentType;
  model?: string | null;
  nativeSessionId: string | null;
  cwd: string;
  worktreePath: string | null;
  title: string;
  titleSource: SessionTitleSource;
  status: SessionStatus;
  origin: SessionOrigin;
  lastSummary: string;
  progressText?: string | null;
  lastActivityAt?: string | null;
  /** When the status last changed. Null for a session discovered without it. */
  statusSince?: string | null;
  /** Duration of the last turn, approvals included. */
  lastTurnMs?: number | null;
  /** Cost of the session since its turns that reported a usage. */
  costUsd?: number | null;
  /** When the last recap of a task was received. Null when the last turn carried none. */
  recapAt?: string | null;
  missionId: string | null;
  /** Why the session is in error, when the daemon could read it. It leaves with the error. */
  diagnosis?: SessionDiagnosis | null;
  closedAt: string | null;
  archivedAt: string | null;
  /** Skills of the base pinned on the session: every order sent here is briefed with them. */
  pinnedSkills?: string[];
  /** The specialist invoked for the last order of the session; its later orders are briefed with it. */
  specialistId?: string | null;
  /** The id of the session this one is a subagent of, in the store of its agent. Null for a main session. */
  parentNativeId?: string | null;
  /** The session this one is a subagent of, once ThinnyTT knows it. Null for a main session or an orphan. */
  parentSessionId?: string | null;
  hookDepth?: number;
  /** The definition the agent used to launch this subagent. */
  subagentType?: string | null;
  /** What the agent asked of this subagent, in its words. */
  subagentTask?: string | null;
  /** The subagents of this session ThinnyTT knows. On a main session alone. */
  subagentCount?: number;
  createdAt: string;
  updatedAt: string;
}

/** Whether the session was launched by the agent of another session. */
export function isSubagent(session: Pick<SessionRecord, "parentNativeId">): boolean {
  return session.parentNativeId != null;
}

/** What the page of a session says of one of its subagents. */
export const SUBAGENTS_INLINE_MAX = 25;

export interface SubagentDefinition {
  id: string;
  slug: string;
  name: string;
  description: string;
  instructions: string;
  tools: string[];
  model: string;
  skills: string[];
  source: string;
  exported?: string[];
  available: boolean;
  retiredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type SubagentExportTool = "claude" | "zcode";
export type SubagentDraft = Pick<SubagentDefinition, "name"> &
  Partial<Pick<SubagentDefinition, "description" | "instructions" | "tools" | "model" | "skills">>;
export type SubagentPatch = Partial<SubagentDraft> & { available?: boolean };

export interface SubagentExportResult {
  subagent: SubagentDefinition;
  exported: string[];
  conflict: string | null;
}

export interface SubagentRemovalResult {
  subagent: SubagentDefinition;
  exported: string[];
  kept: boolean;
}

export interface SubagentSummary {
  id: string;
  title: string;
  status: SessionStatus;
  agentType: AgentType;
  subagentType: string | null;
  subagentTask: string | null;
  createdAt: string;
  updatedAt: string;
  costUsd: number;
  lastTurnMs: number | null;
  lastSummary: string;
}

/** One session of a project, as the inspection of the project reads it. A thin SessionRecord. */
export interface ProjectInspectionSession {
  id: string;
  title: string;
  agentType: AgentType;
  model?: string | null;
  status: SessionStatus;
  origin: SessionOrigin;
  /** Null when the session runs with no project: it never belongs to a project here. */
  projectId: string | null;
  closedAt: string | null;
  archivedAt: string | null;
  costUsd?: number | null;
  lastActivityAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** One skill of the base the orders of the project may call on, as the inspection shows it. */
export interface ProjectInspectionSkill {
  name: string;
  description: string;
  /** The source of the base the skill belongs to. */
  source: string;
}

/** What the inspection of a project says about what it works with in the skill base. */
export interface ProjectInspectionSkills {
  /** True when the project narrowed nothing: the whole base is at its orders. */
  scopeOpen: boolean;
  /** Sources the project chose, empty when the scope is open or the base holds none of them. */
  sources: SkillSourceInfo[];
  /** Single skills the project chose, empty when the scope is open. */
  picked: string[];
  /** Every skill of the base the orders of the project may call on, within the cap. */
  active: ProjectInspectionSkill[];
  /** How many skills of the base the orders of the project may call on, cap aside. */
  activeTotal: number;
  /** The skills read in the folders of the project itself (`.claude`, `.agents`). */
  local: SkillSummary[];
}

/** What the daemon knows of the architecture report of a project. */
export interface ProjectReportStatus {
  /** True when the report file stands at docs/architecture/REPORT.md of the project. */
  present: boolean;
  /** The path the report was written to, null when none was written yet. */
  file: string | null;
  /** When the report on disk was last written. Null when it never was. */
  generatedAt: string | null;
}

/** What an inspection of a project holds: its summary, its sessions, its skills, its report. */
export interface ProjectInspection {
  /** The project as it is registered, its skill scope included. */
  project: ProjectRecord;
  /** True when the folder of the project is still there. */
  folderExists: boolean;
  /** Every session of the project, the archived ones included, the most recent first. */
  sessions: ProjectInspectionSession[];
  /** How many sessions the project holds, cap of the list aside. */
  sessionsTotal: number;
  /** What the project works with in the skill base. */
  skills: ProjectInspectionSkills;
  /** What the daemon knows of its architecture report. */
  report: ProjectReportStatus;
}

/** What a report of architecture written, or tried to. Null file when nothing was written. */
export interface ProjectReportResult {
  file: string | null;
  /** Why nothing was written. Null when the report is on disk. */
  error: string | null;
}

export interface ReportStackItem {
  name: string;
  kind: string;
}

export interface ReportStack {
  /** Languages of the source files, the ones with the most files first. */
  languages: Array<{ language: string; files: number }>;
  /** Frameworks read from the dependencies, then the marker files. */
  tools: ReportStackItem[];
}

export interface ReportEntity {
  name: string;
  kind: "class" | "interface" | "type" | "enum" | "struct" | "protocol" | "table";
  file: string;
}

export interface ReportRelation {
  from: string;
  to: string;
  kind: "extends" | "implements" | "reference";
}

/** A folder or a file of a project, as the tree of the report holds it. */
export interface ReportTreeNode {
  name: string;
  kind: "dir" | "file";
  children?: ReportTreeNode[];
  /** Entries of this folder the cap left out. */
  more?: number;
}

/** The report of a project in shape: everything the file holds, as the console draws it. */
export interface ProjectReportBuildView {
  stack: ReportStack;
  /** The root of the folder, named ".". */
  tree: ReportTreeNode;
  modules: Array<{ name: string }>;
  edges: Array<{ from: string; to: string; weight: number }>;
  entities: ReportEntity[];
  relations: ReportRelation[];
  /** Files the walk read, and whether it stopped at its cap. */
  scannedFiles: number;
  capped: boolean;
}

/** The report of a project as the console reads it: built from the folder now, beside the file on disk. */
export interface ProjectReportView {
  status: ProjectReportStatus;
  /** True when the file on disk no longer matches what the folder gives. */
  stale: boolean;
  /** Null when the folder of the project is gone. */
  build: ProjectReportBuildView | null;
}

export type MessageRole = "user" | "assistant" | "system" | "tool";

/**
 * Structural kind of a chat entry. "text" is the default for plain assistant or
 * user prose; the others let the UI render dedicated blocks (reasoning, tool
 * invocation, tool output, failure) instead of flat text.
 */
export type MessageKind = "text" | "thinking" | "tool_call" | "tool_result" | "error";

export type ToolStatus = "running" | "success" | "failed";

export interface SessionMessage {
  id: string;
  sessionId: string;
  role: MessageRole;
  /** Structural kind of the entry. Absent on legacy rows, which are plain text. */
  kind?: MessageKind;
  content: string;
  toolName?: string | null;
  toolInput?: string | null;
  /** Outcome of a tool_call / tool_result entry. */
  toolStatus?: ToolStatus | null;
  /** Short tool output or error message (truncated by the daemon). */
  toolOutput?: string | null;
  /** Unique id shared by a tool_call and its matching tool_result, so the UI can merge them. */
  toolCallId?: string | null;
  /** Files read, edited or written by this step (absolute or repo relative paths). */
  filePaths?: string[] | null;
  /**
   * Measured time in milliseconds: length of a reasoning block, or call to result for a tool
   * call. Null or absent when unknown (transcripts imported from an agent's own logs).
   */
  durationMs?: number | null;
  /** Full tool output kept apart from the transcript when the inline preview is clipped. */
  spillId?: string | null;
  /** Size in bytes of that full output. */
  spillBytes?: number | null;
  /** The session this call launched as a subagent, when ThinnyTT knows it. On the call that launches one. */
  childSessionId?: string | null;
  createdAt: string;
}

export type ApprovalStatus = "pending" | "allowed" | "denied";

export interface ApprovalRequest {
  id: string;
  sessionId: string;
  agentType: AgentType;
  toolName: string;
  description: string;
  payloadJson: string;
  status: ApprovalStatus;
  createdAt: string;
  resolvedAt: string | null;
}

export type MissionStatus = "planning" | "running" | "waiting_human" | "completed" | "failed" | "stopped";

export interface MissionStep {
  id: string;
  title: string;
  agentType: AgentType;
  projectPath: string;
  sessionId: string | null;
  status: "pending" | "running" | "completed" | "failed";
  attempts: number;
  lastOutput: string;
}

export interface AssistantMission {
  id: string;
  goal: string;
  language: ResolvedLanguage;
  status: MissionStatus;
  steps: MissionStep[];
  summary: string;
  createdAt: string;
  updatedAt: string;
}

export interface AssistantMessage {
  id: string;
  role: "user" | "assistant";
  source: "voice" | "text" | "autonomous";
  language: ResolvedLanguage;
  text: string;
  speechText: string | null;
  actions: AssistantActionResult[];
  missionId: string | null;
  createdAt: string;
}

export interface AssistantActionResult {
  tool: string;
  ok: boolean;
  summary: string;
  sessionId?: string;
  projectId?: string;
  /** Agent driven by this action, when it starts or continues a session. */
  agentType?: AgentType;
  /** For open_settings: the id of the readiness check whose page opens. */
  target?: string;
}

/** Semantic area of a saved memory, inspired by Nod's categorized memory view. */
export type MemoryArea = "about" | "preferences" | "people" | "routines" | "lessons";

/** Lifecycle stage of a saved memory. */
export type MemoryStage = "tentative" | "observed" | "stated" | "archived";

/**
 * A fact kept about the user, or about one project when `projectId` is set: read from a
 * conversation or from a turn that ended, or written by hand.
 */
export interface AssistantFact {
  id: string;
  /** The project this fact is about. Null or absent: the user. */
  projectId?: string | null;
  text: string;
  source: "auto" | "user";
  area?: MemoryArea;
  stage?: MemoryStage;
  expiresAt?: string | null;
  archiveReason?: string | null;
  mentionCount?: number;
  /** Origin chat message id when the fact was learned from a conversation. */
  sourceMessageId?: string | null;
  /** Short excerpt of the user's message where this fact originated. */
  sourceExcerpt?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** One entry of the credential vault, as the app and the assistant see it: the secret stays in the Keychain. */
export interface VaultEntry {
  id: string;
  title: string;
  /** The site the entry is for: scheme and host only. A fill goes only to a page of that origin. */
  url: string;
  username: string;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
}

/** Category of an owner trust or autonomy rule. */
export type RuleCategory = "approval" | "autonomy" | "preference";

/** A persistent rule authored by the user that guides the assistant's trust boundaries. */
export interface AssistantRule {
  id: string;
  text: string;
  category: RuleCategory;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

/** One historical snapshot of a learned skill before an edit. */
export interface LearnedSkillVersion {
  version: number;
  body: string;
  updatedAt: string;
  note?: string;
}

/** A reusable, versioned procedure learned from tasks or authored by the user. */
export interface LearnedSkill {
  id: string;
  name: string;
  description: string;
  body: string;
  version: number;
  history: LearnedSkillVersion[];
  stale: boolean;
  sourceSessionId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** What ThinnyTT says on the card that asks before an action of OpenConnector that modifies. */
export const OPEN_CONNECTOR_GATE_TEXT =
  "ThinnyTT asks before each OpenConnector action that modifies (Settings, Plugins, OpenConnector)";
/** The same for an action the catalog of the runtime says destroys data: not the same yes to give. */
export const OPEN_CONNECTOR_DESTRUCTIVE_TEXT =
  "ThinnyTT asks before each OpenConnector action that destroys data (Settings, Plugins, OpenConnector)";
/** The two sentences until 2026-12-19, when the services outside took the page Plugins: a card that waits since then still carries its own. */
export const OPEN_CONNECTOR_GATE_TEXT_BEFORE_PLUGINS =
  "ThinnyTT asks before each OpenConnector action that modifies (Settings, Services, OpenConnector)";
export const OPEN_CONNECTOR_DESTRUCTIVE_TEXT_BEFORE_PLUGINS =
  "ThinnyTT asks before each OpenConnector action that destroys data (Settings, Services, OpenConnector)";

/** What a waiting call of OpenConnector carries: the owner says yes to exactly this, and no less. */
export interface PendingOpenConnectorCall {
  /** The action of the catalog, as it will be run. Null when the call names none in a known shape. */
  actionId: string | null;
  /** The account the action runs on, when the assistant named one. Null runs the account by default. */
  connectionName: string | null;
  /** The input of the action, as it will be sent. */
  input: unknown;
}

/** A live action proposed by the assistant waiting for an interactive confirm/decline. */
export interface PendingProposal {
  id: string;
  kind: "create" | "delete" | "mission" | "tool";
  title: string;
  what: string;
  detail: string;
  timing?: ScheduleTiming;
  agentType?: AgentType;
  /** Owner rule that triggered server-side confirmation, when applicable. */
  ruleText?: string | null;
  /** For a waiting call of OpenConnector: the action, the account and the input, shown on the card. */
  openConnectorCall?: PendingOpenConnectorCall | null;
  /** For a waiting call on a Craft app of ArtCraft: the app, the tool, the folder and the input, shown on the card. */
  artcraftCall?: PendingArtCraftCall | null;
  /** What that call does, as judged when the card was drawn: the replay is judged the same. */
  artcraftOperation?: CraftOperation | null;
  proposedAt: number;
  expiresAt: number;
}

/** Daily cumulative spending point for the Usage chart. */
export interface UsageDailyPoint {
  day: string;
  spentUsd: number;
  cumulativeUsd: number;
  turns: number;
}

/** One row in the unified activity & spending ledger. */
export interface UsageLedgerEntry {
  id: string;
  kind: "session" | "schedule" | "assistant";
  sessionId: string | null;
  title: string;
  agentType: AgentType | "assistant";
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  model: string | null;
  status: string;
  summary: string;
  createdAt: string;
  day: string;
}

/** Monthly spending summary, daily series, forecast, and activity ledger. */
export interface UsageReport {
  month: string;
  monthlyBudgetUsd: number | null;
  taskCheckInUsd: number | null;
  spentUsd: number;
  projectedMonthUsd: number;
  remainingUsd: number | null;
  budgetReached: boolean;
  todayUsd: number;
  totalTurns: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  daysElapsed: number;
  daysInMonth: number;
  dailySeries: UsageDailyPoint[];
  entries: UsageLedgerEntry[];
}

/** A suggested scheduled task generated from projects, recent conversations, or curated presets. */
export interface ScheduleIdea {
  id: string;
  title: string;
  description: string;
  prompt: string;
  timing: ScheduleTiming;
  agentType: AgentType;
  projectId: string | null;
  source: "curated" | "conversation" | "project";
  estimatedMonthlyRuns: number;
  estimatedMonthlyCostUsd: number | null;
}

/** The memory of the assistant, as the settings and Memory panel read it. */
export interface AssistantMemoryPayload {
  enabled: boolean;
  /** The latest first. */
  facts: AssistantFact[];
  /** Messages still in the conversation of the assistant. */
  conversationMessages: number;
  /** Owner trust and autonomy rules. */
  rules?: AssistantRule[];
  /** Versioned learned procedures. */
  learnedSkills?: LearnedSkill[];
  /** Owner standing instructions injected with every assistant request. */
  standingInstruction?: string;
  /** Sanitized personal writing style description (tone/structure only, no personal data). */
  writingStyle?: string;
}

export type SessionGoalPhase = "active" | "paused" | "blocked" | "complete";

/** A line the agent ends its reply with once the session objective is fully met. */
export const GOAL_COMPLETION_MARKER = "OBJECTIF_ATTEINT";
export const DEFAULT_GOAL_MAX_ROUNDS = 10;
export const DEFAULT_GOAL_MAX_COST_USD = 5;
export const DEFAULT_GOAL_MAX_MINUTES = 120;
export const MAX_GOAL_ROUNDS = 50;

export interface GoalLimits {
  maxRounds?: number | null;
  maxCostUsd?: number | null;
  maxMinutes?: number | null;
}

export interface SessionGoalInput extends GoalLimits {
  objective: string;
  verifyCommand?: string | null;
}

export interface SessionGoal {
  id: string;
  sessionId: string;
  objective: string;
  phase: SessionGoalPhase;
  /** Present exactly while the phase is blocked. */
  blockedReason: { code: string; message: string } | null;
  /** Continuation rounds started for this objective. Human turns do not count. */
  roundsStarted: number;
  maxRounds: number;
  verifyCommand?: string | null;
  maxCostUsd?: number | null;
  maxMinutes?: number | null;
  startedAt?: string | null;
  /** Scheduled goals pause when a turn provides no price. */
  requiresCostTelemetry?: boolean;
  createdAt: string;
  updatedAt: string;
}

/** What one agent turn reported about its model usage. Every count is a token count. */
export interface TurnUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number | null;
  model: string | null;
  createdAt?: string;
}

export interface SessionUsageSummary {
  /** Turns that reported a usage. */
  turns: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number | null;
  /** Usage of the most recent turn that reported one. */
  last: TurnUsage | null;
}

export type HookEventName =
  | "session.started"
  | "session.waiting"
  | "session.completed"
  | "session.failed"
  | "session.silent"
  | "schedule.missed"
  | "schedule.done"
  | "subagent.done";

export const HOOK_EVENTS: readonly HookEventName[] = [
  "session.started", "session.waiting", "session.completed", "session.failed",
  "session.silent", "schedule.missed", "schedule.done", "subagent.done",
];

export interface HookConditions {
  projectId?: string | null;
  agentType?: AgentType | null;
  summaryContains?: string;
}

export type HookAction =
  | { kind: "notify"; text: string }
  | {
      kind: "order";
      target: "same" | "new";
      projectId?: string | null;
      agentType?: AgentType | null;
      specialistId?: string | null;
      order: string;
    }
  | { kind: "command"; command: string }
  | { kind: "note"; text: string };

export interface HookRecord {
  id: string;
  name: string;
  enabled: boolean;
  event: HookEventName;
  conditions: HookConditions;
  action: HookAction;
  firedCount: number;
  lastFiredAt: string | null;
  createdFrom: string;
  createdAt: string;
  updatedAt: string;
}

export interface HookFireOutcome {
  kind: HookAction["kind"];
  ok: boolean;
  detail?: string;
  sessionId?: string;
  exitCode?: number | null;
  output?: string;
}

export interface HookFireRecord {
  id: string;
  hookId: string;
  event: HookEventName;
  sessionId: string | null;
  outcome: HookFireOutcome;
  createdAt: string;
}

export interface CommandRecord {
  id: string;
  name: string;
  description: string;
  template: string;
  projectId: string | null;
  agentType: AgentType | null;
  specialistId: string | null;
  enabled: boolean;
  usage?: string;
  createdFrom: string;
  createdAt: string;
  updatedAt: string;
}

export type HookInput = Pick<HookRecord, "name" | "event" | "action"> & Partial<Pick<HookRecord, "conditions" | "enabled">>;
export type CommandInput = Pick<CommandRecord, "name" | "template"> &
  Partial<Pick<CommandRecord, "description" | "projectId" | "agentType" | "specialistId" | "enabled">>;

export function resolveCommand(template: string, rawArgs: string): string {
  const words = rawArgs.trim().split(/\s+/);
  return template.replace(/\{(args|[1-9])\}/g, (_, key: string) =>
    key === "args" ? rawArgs : words[Number(key) - 1] ?? "");
}

export type ScheduleTiming =
  /** One run at an ISO instant that must be in the future when the task is saved. */
  | { kind: "once"; at: string }
  /** A run every N minutes, aligned on the creation time. N is at least 1. */
  | { kind: "every"; everyMinutes: number }
  /** A run every day at a local time (HH:mm). */
  | { kind: "daily"; time: string }
  /** A run on the given ISO weekdays (1 is Monday, 7 is Sunday) at a local time (HH:mm). */
  | { kind: "weekly"; weekdays: number[]; time: string };

/** A new session per run, or one session reused by every run. */
export type ScheduleTarget = "new" | "reuse";

export type ScheduleRunStatus = "completed" | "failed" | "skipped";

export interface ScheduleRun {
  id: string;
  scheduleId: string;
  scheduledFor: string;
  sessionId: string | null;
  status: ScheduleRunStatus;
  /**
   * Set when the run was not delivered because its occurrence fell out of the catch-up window, or
   * `manual` for an entry born of an order typed in the session of the task.
   */
  reason?: "missed" | "manual";
  error: string | null;
  createdAt: string;
  /** When the order of the run ended, once it did. */
  endedAt?: string | null;
  /** How the order ended, once its turn is over. */
  end?: RoutineRunEnd | null;
  /** The page the agent wrote for this run, rebuilt from the allowlist. Null when it wrote none. */
  reportHtml?: string | null;
  /** The recap the agent wrote for this run. Null when it wrote none. */
  recap?: string | null;
  /** The words of its answer without its blocks, kept when the run wrote no page. */
  answer?: string | null;
  /** The work its agent left running when it ended, when it said so. */
  pending?: RoutinePending | null;
  /** Wake orders ThinnyTT already sent for this run. */
  wakes?: number;
  /** True when the answer of the run repeated the one of the run before. */
  unchanged?: boolean;
}

export interface ScheduleRecord {
  id: string;
  title: string;
  prompt: string;
  agentType: AgentType;
  projectId: string | null;
  cwd: string | null;
  timing: ScheduleTiming;
  target: ScheduleTarget;
  goal?: SessionGoalInput | null;
  enabled: boolean;
  /** When true, suppress external/noisy recap notifications if the run's output is unchanged. */
  onlyWhenChanged?: boolean;
  /** Normalized content hash of the last completed run's output for change detection. */
  lastOutputHash?: string | null;
  /** The reused session, once the first run created it. */
  sessionId: string | null;
  /** The session of the last run, once there was one. Computed, never stored. */
  lastSessionId?: string | null;
  lastRunAt: string | null;
  nextRunAt: string | null;
  runCount: number;
  createdAt: string;
  updatedAt: string;
  /** Set by the daemon when the folder the task runs in is gone. Computed, never stored. */
  folderMissing?: boolean;
}

/** How the last run of a scheduled task ended, as the Slime tells it. */
export type SlimeRoutineOutcome = "running" | "waiting" | "done" | "failed" | "skipped" | "missed";

/** A scheduled task as the Slime reads it: when it runs next, and how its last run ended. */
export interface SlimeRoutineItem {
  id: string;
  title: string;
  enabled: boolean;
  timing: ScheduleTiming;
  nextRunAt: string | null;
  lastRunAt: string | null;
  runCount: number;
  lastRun: {
    id: string;
    /** When the daemon launched the run. */
    launchedAt: string;
    outcome: SlimeRoutineOutcome;
    /** Why the run was not delivered, or what failed, in the words of the daemon. */
    error: string | null;
    sessionId: string | null;
    /** True when the answer of the run carries its report page or its recap. */
    hasReport: boolean;
    /** The recap the agent wrote for that run, or null when it wrote none. */
    recap: string | null;
    /** The first line of that recap without its bullet, cut short. */
    headline: string | null;
    /** The one-line summary of the session, when the run wrote no recap. */
    summary: string | null;
  } | null;
}

/**
 * How the last run of a scheduled task ended, as a reader sees it. A run is recorded as delivered
 * long before its order is done, so the session of the run has the last word: still working,
 * waiting for a permission, failed, or finished. The end of its order, once kept on the run, comes
 * first for a failure: the session may have run other orders since.
 */
export function routineRunOutcome(
  run: ScheduleRun,
  session: Pick<SessionRecord, "status"> | null
): SlimeRoutineOutcome {
  if (run.status !== "completed") {
    if (run.reason === "missed") return "missed";
    return run.status === "failed" ? "failed" : "skipped";
  }
  if (run.end === "failed" || run.end === "cancelled") return "failed";
  switch (session?.status) {
    case "running":
      return "running";
    case "waiting_approval":
      return "waiting";
    case "error":
      return "failed";
    default:
      return "done";
  }
}

/** What made an entry of the journal of a project. */
export type JournalKind = "session" | "schedule" | "mission" | "git";

/** The list an entry of the journal belongs to. */
export type JournalSection = "running" | "waiting" | "done";

/** How an entry stands: its dot and its word in the interface. */
export type JournalState = "running" | "waiting" | "failed" | "missed" | "skipped" | "paused" | "next" | "done";

/** What git says about the folder of a code project. */
export type JournalGit =
  | {
      /** Work that is not committed yet. */
      type: "changes";
      modified: number;
      added: number;
      deleted: number;
      branch: string | null;
    }
  | {
      /** Commits of the branch that were not pushed yet. */
      type: "ahead";
      count: number;
    }
  | {
      /** One commit. */
      type: "commit";
      hash: string;
      subject: string;
      author: string;
    };

/**
 * One line of the journal of a project: a session, a scheduled task, a mission of the assistant,
 * or what git says. The interface puts its state into words in its own language.
 */
export interface JournalEntry {
  id: string;
  kind: JournalKind;
  section: JournalSection;
  state: JournalState;
  title: string;
  /** The text the daemon has for it: the first line of an answer, the recap of a run, the reason of a failure. */
  detail: string | null;
  /** When it last moved. */
  at: string;
  agentType: AgentType | null;
  /** The session the entry opens on, when it has one. */
  sessionId: string | null;
  /** A scheduled task: when its next run is due. Null when none is planned. */
  nextAt: string | null;
  git?: JournalGit;
  /** What the memory of the project kept from the session of this entry. */
  notes?: string[];
}

/** The journal of a project: what runs, what waits for the owner, and what was done. */
export interface ProjectJournal {
  projectId: string;
  generatedAt: string;
  running: JournalEntry[];
  waiting: JournalEntry[];
  done: JournalEntry[];
  /** Entries done that the journal leaves out beyond the ones it lists. */
  moreDone: number;
  /** Notes kept in the memory of the project. */
  memoryNotes: number;
  /** How many actions the project holds in each column. Absent on a journal written before. */
  actions?: import("./actions").ActionCounts;
  /** True when the folder of the project is a git repository the journal could read. */
  git: boolean;
}

export interface SkillSummary {
  name: string;
  /** Null when the SKILL.md header gives none. */
  description: string | null;
  /** Project skills come from the working directory, user skills from the home directory. */
  origin: "project" | "user";
  /** Family of tools that reads this folder. */
  scope: "claude" | "agents" | "zcode";
  path: string;
}

/** A skill of a base bundled with ThinnyTT, read by the agent when an order matches it. */
export interface BaseSkill {
  /** The name the skill gives itself in its SKILL.md, followed by its source when another one holds the same name. */
  name: string;
  description: string;
  /** The plugin the skill comes from. */
  source: string;
  /** Folder holding SKILL.md and the files it refers to. */
  dir: string;
  /** Absolute path of SKILL.md. */
  file: string;
  /** True when the folder holds scripts the skill may ask the agent to run. */
  hasScripts: boolean;
  /** Tools the skill drives that were not found on the machine when the base was served; absent when all is there. */
  needs?: string[];
}

/** Where a bundled skill base comes from. */
export interface SkillBaseInfo {
  id: string;
  name: string;
  repository: string;
  license: string;
  version: string | null;
  tag: string | null;
  commit: string | null;
  count: number;
}

/** What the skills of a source drive, and how the source says to get it. */
export interface SkillRequirement {
  /** The commands the skills run. The source is ready when one of them is on the PATH. */
  tools: string[];
  /** How to get them, as the source writes it; null when there is nothing to install. */
  install: string | null;
  /** True when the skills stay useful without the tools: they then stay in the automatic choice. */
  optional: boolean;
  /** True for a command the system also ships (like `od`): one found in the system folders is not the tool. */
  ignoreSystem?: boolean;
}

/** The MCP server a plugin declares for the agents, when it declares one. */
export interface SkillMcpServer {
  name: string;
  command: string;
  args: string[];
}

/** One source of the skill base: a plugin whose skills are bundled, with what they need to work. */
export interface SkillSourceInfo extends SkillBaseInfo {
  /** The line the plugin gives itself in its manifest, when it has one. */
  description: string | null;
  requirement: SkillRequirement | null;
  mcp: SkillMcpServer | null;
  /** False when the requirement is not optional and none of its tools is on the PATH of the daemon. */
  ready: boolean;
}

export type HarnessKind = "skill" | "subagent" | "hook" | "command" | "plugin" | "mcp";
export type HarnessScope = "user" | "project" | "plugin";
export type HarnessTool = "claude" | "zcode" | "hermes" | "thinnytt";
export interface HarnessItem {
  kind: HarnessKind;
  scope: HarnessScope;
  name: string;
  description: string;
  /** The real path of the file that declares it; empty for what ThinnyTT holds in its base. */
  path: string;
  tools: HarnessTool[];
  /** The plugin or the marketplace that brought it. */
  source?: string;
  detail?: {
    model?: string;
    tools?: string[];
    skills?: string[];
    events?: string[];
    matcher?: string;
    argumentHint?: string;
    version?: string;
    servers?: string[];
    /** True for a marketplace, false for a plugin. */
    marketplace?: boolean;
    learned?: boolean;
    specialist?: boolean;
    counts?: { skills?: number; subagents?: number; commands?: number; hooks?: number; plugins?: number };
  };
  enabled?: boolean;
}
export interface HarnessInventory {
  generatedAt: string;
  items: HarnessItem[];
  counts: Record<HarnessKind, number>;
  warnings: string[];
}
export interface HarnessFile {
  path: string;
  content: string;
}

export interface SearchResult {
  sessionId: string;
  title: string;
  projectName: string;
  agentType: AgentType;
  status: SessionStatus;
  archivedAt: string | null;
  /** The session is a subagent of another one, named here by its native id. Null for a main session. */
  parentNativeId?: string | null;
  /** Text around the match, or the session summary when only the title matched. */
  snippet: string;
  createdAt: string;
  lastActivityAt: string | null;
}

export interface ThinnySettings {
  language: LanguageCode;
  voiceMode: VoiceMode;
  ttsEnabled: boolean;
  autoSpeakReplies: boolean;
  /** The current voice of Qwen3-TTS: `preset:<speaker>` or `designed:<id>`. */
  ttsVoice: string;
  /** An instruction of style for the preset voices of Qwen3-TTS (at most 200 characters, often empty). */
  ttsInstruct: string;
  defaultAgent: AgentType;
  assistantAutonomousEnabled: boolean;
  assistantMaxRetries: number;
  assistantProvider: AssistantProvider;
  assistantBaseUrl: string;
  assistantModel: string;
  /**
   * When true, each lane of the routing reads its provider and its model from the keys BYOK below,
   * and falls back on another provider configured when a key is missing or an API fails.
   */
  byokEnabled: boolean;
  /** The provider and the model that answer the short orders. */
  byokFlash: RouteSlotBinding;
  /** The provider and the model that answer the reasonings. */
  byokDeep: RouteSlotBinding;
  /**
   * Canonical origin of the OpenAI-compatible endpoint typed by hand (Ollama, LM Studio), as the
   * settings kept it before providers could be added one by one. It now follows the first of
   * them: the endpoint of the provider whose id is `custom`, or empty.
   */
  byokCustomBaseUrl: string;
  /** The providers the owner added by hand: an OpenAI-compatible endpoint, its name, its models. */
  byokCustomProviders: ByokCustomProvider[];
  agentModels: AgentModelMap;
  acpCommand: string;
  computerUseEnabled: boolean;
  computerUseRequireApproval: boolean;
  /** The mode of Computer Use: live acts, dry_run shows its target, guide never acts (D10). */
  computerUseMode: ComputerUseMode;
  /** Who answers the four short questions of the decider: the local rules or the model (D15). */
  deciderMode: "local" | "model";
  /** When true, each order is briefed with the skills of the base that answer it. */
  skillAutoSelect: boolean;
  /**
   * When true, a model chooses the skills among those the words of the order preselected. Without
   * a model, or when it fails, the order of that preselection stands.
   */
  skillModelChoice: boolean;
  /**
   * When true, the skills a closed scope lets a project call on are linked into its folder
   * (`.agents/skills` and `.claude/skills`), so the agents launched outside ThinnyTT read them too.
   */
  projectSkillsInFolder: boolean;
  /**
   * When true, every order goes to a specialist of its line of work: one is written on the spot
   * the first time an order needs it, then invoked for every later order of that line.
   */
  specialistAgents: boolean;
  /**
   * When true, the model a specialist starts its tool with follows what its orders ask. Off, or
   * when the settings give that tool a model, the tool keeps the model of the settings.
   */
  specialistModelChoice: boolean;
  /** When true, devices paired in the settings (a phone) reach this daemon over the network. */
  remoteAccessEnabled: boolean;
  /** Port of the listener paired devices reach. */
  remoteAccessPort: number;
  /**
  /**
   * Path of the certificate file that turns the second door of the daemon to HTTPS, empty for
   * plain HTTP. A path that starts with ~ is expanded against the home of the owner where it is
   * read, nowhere else: the setting keeps it as typed.
   */
  remoteAccessTlsCert: string;
  /** Path of the private key of that certificate. The two files go together, or neither. */
  remoteAccessTlsKey: string;
  /**
   * When true, a session that ends or waits, and a schedule that fails, send a Web Push message
   * to the subscriptions of the paired phones. Nothing is sent, no key is made and no
   * subscription is kept while it is off.
   */
  pushNotificationsEnabled: boolean;
  voiceHotkey: string;
  slimeVisible: boolean;
  /** The chibi that floats on the desktop and stands in the window (AVATAR_IDS). The Slime by default. */
  avatar: AvatarId;
  // When true the microphone stays armed between orders (no hotkey needed for each command)
  alwaysOnMicrophone: boolean;
  // When true, the always-on microphone only takes an order after the wake phrase ("hello <name>")
  wakeWordEnabled: boolean;
  /** When true, the spoken shortcuts (tabs, scroll, keys) run on the Mac without going to a model. */
  voiceLocalCommands: boolean;
  /** What the interface, the voice and the prompts call the assistant. */
  assistantName: string;
  /** When true the assistant recalls the conversation and what it learned about the user. */
  assistantMemory: boolean;
  /**
   * When true, after each order run in a project, the model of the assistant reads the turn and
   * keeps in the memory of that project what stays true: decisions, ways of doing, lessons.
   */
  projectMemory: boolean;
  /**
   * Share of its context window at which an agent compacts the context of a session on its own.
   * 0: the rule of the agent itself. Claude Code and ZCode follow it; Hermes keeps its own.
   */
  autoCompactPercent: number;
  /**
   * The mode of authorization of every agent ThinnyTT drives, read at the start of each turn.
   * `full`: nothing is asked, a request of an agent is allowed at once. `ask`: a card waits
   * for the owner before each sensitive action. A refusal that no approval lifts stays in
   * both (a file of credentials, a name that loads something else).
   */
  agentApprovals: AgentApprovals;
  /** The model of the built-in agent. Empty: the model of the chat of the assistant. */
  thinnyModel: string;
  /**
   * The servers of MCP the built-in agent carries on each of its turns, next to the channel of
   * the daemon: added by the agent itself or by hand, at most `THINNY_MCP_SERVERS_MAX`.
   */
  thinnyMcpServers: ThinnyMcpServer[];
  /**
   * Minutes an agent may write nothing during a turn before ThinnyTT cancels it: a hung tool, a
   * stalled network, an unexpected prompt. A turn that keeps writing runs as long as its order
   * needs, and an agent waiting for the approval of its owner is not silent. 0: never cancelled.
   */
  turnIdleTimeoutMinutes: number;
  hooksEnabled: boolean;
  /**
   * Whether ThinnyTT runs again by itself, once, an order whose turn ended before its work was
   * done for a cause that can pass: the Mac went to sleep, the network failed, the limit of the
   * plan was reached. Never for a scheduled task or a mission.
   */
  autoRetryFailedTurns: boolean;
  /**
   * Whether ThinnyTT wakes a scheduled task whose turn left work running in the background, and
   * one whose first turn wrote no page, to ask for the page of its run. On unless the owner
   * switched it off; the page of a run can still be asked for by hand.
   */
  routineWakes: boolean;
  /** Layout of the dashboard centre in Expert mode. */
  dashboardTheme: DashboardTheme;
  /** Workspace experience mode: playful chat-first Simple mode, or full Expert orchestrator console. */
  experienceMode: ExperienceMode;
  /** Colours of the console: "auto" follows the appearance of the Mac. */
  colorScheme: ColorScheme;
  /** The theme of the console on a dark appearance, and the one on a light appearance. */
  themeDark: ConsoleTheme;
  themeLight: ConsoleTheme;
  /** Optional monthly spending cap in USD. Null means no monthly cap. */
  monthlyBudgetUsd: number | null;
  /** Optional per-task cost check-in threshold in USD. Null means no check-in cap. */
  taskCheckInUsd: number | null;
  goalMaxRounds: number;
  goalMaxCostUsd: number;
  goalMaxMinutes: number;
  /** When true, recurring schedules defer execution during quiet hours. */
  quietHoursEnabled: boolean;
  /** Quiet hours start time (local HH:mm). */
  quietHoursStart: string;
  /** Quiet hours end time (local HH:mm). */
  quietHoursEnd: string;
  /** Persistent owner standing instructions injected alongside trust rules. */
  standingInstruction: string;
  /** Sanitized personal writing style (tone, length, greetings; no emails/URLs/numbers). */
  writingStyle: string;
  /** When true, the recap of a finished scheduled task goes to the allowed Telegram conversations. */
  telegramRecaps: boolean;
  /** Identifiers of the Telegram conversations allowed to talk to the assistant and receive recaps. */
  telegramChats: number[];
  /** When true, the recap of a finished scheduled task also goes to the owner's own WhatsApp number. */
  whatsappRecaps: boolean;
  /** Identifier Meta gives to the WhatsApp Business number that sends (digits only). Empty when not set. */
  whatsappPhoneNumberId: string;
  /** The owner's own number with its country code (digits only): the only recipient allowed. */
  whatsappRecipient: string;
  /** Canonical origin of the n8n instance. Only n8n Cloud from the settings; another public host only through the environment. */
  n8nBaseUrl: string;
  /** Canonical origin of the OpenConnector runtime, a public https origin. Empty means the gateway hosted by OOMOL. */
  openConnectorOrigin: string;
  /** When true, the assistant runs an action of OpenConnector that modifies without asking first. Off unless the owner allows it. */
  openConnectorMutatingAllowed: boolean;
  /**
   * The services of OpenConnector the owner added from the settings, by their id and in the order
   * they were added. A mark, and nothing more: the assistant is told these services and looks
   * there first; an account still connects as before.
   */
  openConnectorAdded: string[];
  /**
   * The folders the Craft apps of ArtCraft may read and write. The folder of every project is one
   * of them always; empty, the daemon lends a folder of its own.
   */
  artcraftRoots: string[];
  /** A helper the owner placed elsewhere, by the id of its app: an absolute path. */
  artcraftCliPaths: Record<string, string>;
  /** The Craft apps whose helper rides with the sessions of the built-in agent, by their id, five at most. */
  artcraftForAgents: string[];
  /** When true, the assistant runs a tool of a Craft app that modifies without asking first. Off unless the owner allows it. */
  artcraftMutatingAllowed: boolean;
  /** When true, the assistant gets an isolated browser (a throwaway profile) in addition to Computer Use. */
  isolatedBrowserEnabled: boolean;
  /** What runs the isolated browser: a Chromium of the machine, or a container. */
  isolatedBrowserRunner: "chrome" | "docker";
  /** When true, the assistant looks at the mailbox by itself and says what needs the owner. */
  automaticPreparation: boolean;
  /** When true, the lists of sessions show the subagents beside the main sessions. */
  subagentsInLists: boolean;
  /** Which ThinnyTT definitions are supplied inline to supported agent sessions. */
  subagentContextMode: "all" | "delegated";
  agentBinaries: {
    claude: string;
    zcode: string;
    hermes: string;
    node: string;
  };
}

/**
 * Variable of the daemon that holds the key of its assistant when one is saved in the settings:
 * filled from the macOS Keychain at start, never inherited by the agents the daemon starts.
 */
export const ASSISTANT_KEY_VAR = "THINNY_ASSISTANT_KEY";

export interface ModelsCatalogPayload {
  providers: Record<AssistantProvider, string[]>;
  agents: Record<AgentType, string[]>;
  configuredEnvKeys: {
    anthropic: boolean;
    openai: boolean;
    openaiCompatible: boolean;
  };
  /** Whether a key of the assistant is saved in the Keychain. Says nothing of the key. */
  assistantKeySaved: boolean;
}

/**
 * The two lanes of the assistant carry a key of their own (BYOK): one provider and one model per
 * lane, whatever provider it comes from.
 */
export type RouteSlot = "flash" | "deep";

/** The provider and the model a lane of the routing reads. */
export interface RouteSlotBinding {
  /**
   * An id of the BYOK providers, or "auto": the provider the chat settings picked answers both
   * lanes, as it did before the keys BYOK existed.
   */
  providerId: string;
  /** The exact id of the model. Empty: the light or the strong default of the provider. */
  model: string;
}

/** What a test of a key says. It never says the key, and never quotes it. */
export interface ByokKeyTestResult {
  /** True when the provider answered a minimal request with 200. */
  ok: boolean;
  /** The status the provider answered with, or null when the request never reached it. */
  status: number | null;
  /** What the call took, in milliseconds. */
  latencyMs: number;
  /** A sentence on the failure, in the words of the daemon: no body of the provider quoted whole. */
  error: string | null;
}

/** How many providers the owner may add by hand: past that, the page would not be read. */
export const BYOK_CUSTOM_PROVIDERS_MAX = 12;
/** The length of the name of a provider added by hand. */
export const BYOK_CUSTOM_NAME_MAX = 40;
/** The length of the id of a model, and how many a provider added by hand keeps. */
export const BYOK_MODEL_ID_MAX = 200;
export const BYOK_CUSTOM_MODELS_MAX = 200;

/** The id of a provider added by hand: `custom`, then `custom-2`, `custom-3`, as the page numbers them. */
const BYOK_CUSTOM_ID = /^custom(?:-[a-z0-9]{1,8})?$/;

/** True for the id of a provider added by hand. */
export function isByokCustomProviderId(value: unknown): value is string {
  return typeof value === "string" && BYOK_CUSTOM_ID.test(value.trim());
}

/**
 * A provider the owner added by hand: an endpoint that speaks the dialect of OpenAI (Ollama, LM
 * Studio, a gateway). Its key is not here: it sits in the Keychain of the machine, under its id.
 */
export interface ByokCustomProvider {
  id: string;
  /** As the owner wrote it: a provider written by the routes always has one. Empty only for the single endpoint an older settings kept, which the page names by default. */
  name: string;
  /** Canonical, as `normalizeByokCustomBaseUrl` keeps an endpoint: never a credential, never a space. */
  baseUrl: string;
  /** The ids of its models, in the order the page offers them. */
  models: string[];
}

/** One provider of the BYOK page, with the state of its key and never the key itself. */
export interface ByokProviderStatus {
  id: string;
  label: string;
  /** How the daemon speaks to this provider. */
  apiStyle: "openai-chat" | "anthropic-messages" | "google-gemini";
  /** True for a provider the owner added by hand, with its name (which may be empty) and its endpoint. */
  custom?: boolean;
  name?: string;
  baseUrl?: string;
  /** The variables of the environment read before the key saved in the app, in order. */
  keyEnvVars: string[];
  /** True when one of those variables holds a key in the environment of the daemon. */
  envKey: boolean;
  /** True when a key is saved in the Keychain for this provider. Says nothing of the key. */
  keySaved: boolean;
  /** The models offered by the settings, presets of the daemon first. */
  models: string[];
  /** The model of each lane when none was written down. */
  defaultModels: { flash: string; deep: string };
}

/** The whole BYOK page in one answer of the daemon. */
export interface ByokProvidersPayload {
  providers: ByokProviderStatus[];
  /** The endpoint typed by hand for the custom provider. Never a secret. */
  customBaseUrl: string;
  /** True when at least one provider of the list has a key. */
  anyKeyConfigured: boolean;
}

export interface ComputerUseStatus {
  available: boolean;
  helperPath: string | null;
  accessibility: boolean;
  screenRecording: boolean;
  screenWidth: number;
  screenHeight: number;
  enabled: boolean;
  requireApproval: boolean;
  error?: string;
}

export interface ComputerUseAppInfo {
  pid: number;
  name: string;
  bundleId: string | null;
  active: boolean;
}

export interface ComputerUseWindowInfo {
  windowId: number;
  pid: number;
  appName: string;
  title: string;
  bounds: { x: number; y: number; width: number; height: number };
}

export interface ComputerUseAxNode {
  role: string;
  title: string | null;
  value: string | null;
  description: string | null;
  enabled: boolean;
  focused: boolean;
  bounds: { x: number; y: number; width: number; height: number } | null;
  depth: number;
}

/** The mode of Computer Use: live acts, dry_run shows its target and posts nothing, guide never acts (D10). */
export type ComputerUseMode = "live" | "dry_run" | "guide";

/** The mark a guide action draws (D12). */
export type ComputerUseGuideInk = "point" | "circle" | "highlight" | "arrow" | "label" | "clear";

/** A rect in points of the screen, top-left origin. */
export interface ComputerUseRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ComputerUsePoint {
  x: number;
  y: number;
}

/** How a click by element was carried out (D18). */
export type ComputerUsePressedBy = "accessibility" | "mouse";

/** How the owner started a voice request (D3). */
export type VoiceStartedBy = "hotkey_tap" | "hotkey_hold" | "wake_word" | "always_on";

/** The six clocks of a voice request, in ms since the end of speech (D4). */
export type VoiceClockName = "endpoint" | "feedback" | "pointer" | "action" | "answer" | "done";

/** What the shell sends with each partial and with the order (D3). Every field is optional on the wire. */
export interface VoiceRequestMeta {
  requestId: string;
  speechEndedAt?: number;
  committedAt?: number;
  startedBy?: VoiceStartedBy;
  stt?: "local" | "cloud";
  wakeWord?: boolean;
}

export type VoiceLatencyGroupName = "shortcut_live" | "shortcut" | "turn";

export interface VoiceLatencyStat {
  p50: number;
  p95: number;
  n: number;
}

export interface VoiceLatencyGroup {
  group: VoiceLatencyGroupName;
  count: number;
  /** The time of the transcript is kept beside the six clocks and counted apart. */
  clocks: Partial<Record<VoiceClockName | "transcript", VoiceLatencyStat>>;
}

export interface VoiceLatencyReport {
  groups: VoiceLatencyGroup[];
  generatedAt: string;
  /** The orders dropped as not for him (D16). */
  ignored: number;
  /** When the oldest request kept started; null with no request. */
  since: string | null;
}

/** A verdict of the decider (D15). */
export interface DeciderVerdictDto {
  kind: "for_me" | "done" | "risky" | "stale";
  answer: boolean | null;
  confidence: number;
  reason: string;
  backend: "local" | "model";
  ms: number;
}

export type ComputerUseInkKind = "target" | "ring" | "point" | "circle" | "highlight" | "arrow" | "label";

export interface ComputerUseInkShape {
  id: string;
  kind: ComputerUseInkKind;
  /** The frame of a ring, a circle, a highlight and a label. */
  rect?: ComputerUseRect;
  /** The point of a target, a point and the tip of an arrow. */
  tip?: ComputerUsePoint;
  /** Where the tail of an arrow starts. */
  tail?: ComputerUsePoint;
  /** The words of a label, 60 characters at most. */
  text?: string;
}

/** What the daemon asks the shell to draw (D11, D12). */
export interface ComputerUseInkEvent {
  shapes: ComputerUseInkShape[];
  ttlMs: number;
  /** True to erase every mark before drawing the shapes. */
  clearAll: boolean;
}

export type ComputerUseActionName =
  | "status"
  | "request_permissions"
  | "list_apps"
  | "list_windows"
  | "ax_tree"
  | "find_elements"
  | "click_element"
  | "screenshot"
  | "open_app"
  | "open_url"
  | "click"
  | "move"
  | "scroll"
  | "type"
  | "key"
  | "wait"
  | "guide";

export interface ComputerUseActionRequest {
  action: ComputerUseActionName;
  app?: string;
  pid?: number;
  windowId?: number;
  url?: string;
  query?: string;
  role?: string;
  index?: number;
  x?: number;
  y?: number;
  button?: "left" | "right";
  clicks?: number;
  dx?: number;
  dy?: number;
  text?: string;
  clear?: boolean;
  pressEnter?: boolean;
  /** The text is typed as it is, a space first included: the line of a command starts with one. */
  keepSpaces?: boolean;
  combo?: string;
  delayMs?: number;
  maxDepth?: number;
  maxNodes?: number;
  label?: string;
  /** For guide: the mark to draw. */
  ink?: ComputerUseGuideInk;
  /** For guide: the rect the mark frames. */
  rect?: ComputerUseRect;
  /** For guide with ink arrow: where the tail starts. */
  fromX?: number;
  fromY?: number;
  /** For guide with ink label: the words, 60 characters at most. */
  caption?: string;
  /** For click_element: auto presses through Accessibility first, mouse clicks as before. */
  press?: "auto" | "mouse";
}

/** Why a run of Computer Use orders stopped before its end. */
export type ComputerUseStopReason = "owner" | "no_change" | "cancelled" | "stale";

/** What the owner took when a run stopped for a handover (D7). */
export type ComputerUseHandoverKind = "keyboard" | "mouse" | "pointer";

export interface ComputerUseActionResult {
  ok: boolean;
  action: ComputerUseActionName;
  data?: unknown;
  error?: string;
  durationMs?: number;
  stepId?: string;
  /** Why the helper stopped the run before its end, when it did; null while nothing stopped it. */
  stopped?: ComputerUseStopReason | null;
  /** What the owner took, when the run stopped for a handover; null while nothing stopped it. */
  handover?: ComputerUseHandoverKind | null;
  /** True when the screen visibly changed during the action. */
  visibleChange?: boolean;
  /** True when nothing was posted: the action ran in dry_run. */
  simulated?: boolean;
  /** What a simulated action would have touched. */
  target?: ComputerUseRect | ComputerUsePoint | null;
  summary?: string;
  /** True when the mode refused the action. */
  refused?: boolean;
  /** Why the action was refused, when it was. */
  reason?: string;
  pressedBy?: ComputerUsePressedBy;
  /** Whether the screen changed after a press: null without ScreenCaptureKit. */
  verified?: boolean | null;
  /** The judgment of the decider on this action, when it was asked. */
  risk?: DeciderVerdictDto;
  mode?: ComputerUseMode;
}

export interface ComputerUseBatchRequest {
  steps: ComputerUseActionRequest[];
  stopOnError?: boolean;
  defaultDelayMs?: number;
  title?: string;
}

export interface ComputerUseBatchResult {
  ok: boolean;
  batchId: string;
  completed: number;
  total: number;
  durationMs: number;
  results: ComputerUseActionResult[];
  error?: string;
  /** Why the helper stopped the batch before its end, when it did; null while nothing stopped it. */
  stopped?: ComputerUseStopReason | null;
  /** The judgment at the end of the batch, when it was asked; null when it timed out. */
  done?: DeciderVerdictDto | null;
  riskySteps?: number;
  mode?: ComputerUseMode;
}

export interface ComputerUseStepEvent {
  id: string;
  batchId?: string | null;
  stepIndex?: number;
  stepTotal?: number;
  action: ComputerUseActionName;
  label: string;
  detail?: string;
  status: "running" | "ok" | "error";
  durationMs?: number;
  error?: string;
  /** Why the helper stopped the run at this step, when it did; null while nothing stopped it. */
  stopped?: ComputerUseStopReason | null;
  /** What the owner took at this step, when the run stopped for a handover; null otherwise. */
  handover?: ComputerUseHandoverKind | null;
  mode?: ComputerUseMode;
  risk?: DeciderVerdictDto;
  createdAt: string;
  updatedAt: string;
}

/**
 * What the built subtitle of the slime says, so the interface can phrase it in its own
 * language. Null when the subtitle came in as free text (from the daemon or from the voice).
 */
export type SlimeStatus =
  | { kind: "listening" }
  | { kind: "thinking" }
  | { kind: "speaking" }
  | { kind: "approvals"; count: number }
  | { kind: "running"; count: number; total: number }
  | { kind: "open"; count: number }
  | { kind: "ready" };

export interface SlimeStatePayload {
  mood: SlimeMood;
  activeSessionCount: number;
  runningCount: number;
  pendingApprovalCount: number;
  errorCount: number;
  subtitle: string;
  status: SlimeStatus | null;
  activeSessions: Array<{
    id: string;
    title: string;
    projectName: string;
    agentType: AgentType;
    status: SessionStatus;
    lastSummary: string;
    progressText?: string | null;
    lastActivityAt?: string | null;
    /** When the session entered the state it is in: the quick view counts its time from there. */
    statusSince?: string | null;
    /** managed when the daemon launched it, discovered when it was found on the disk. */
    origin?: SessionRecord["origin"] | null;
    updatedAt: string;
  }>;
  pendingApprovals: ApprovalRequest[];
  /** The scheduled tasks, each with how its last run ended. */
  routines?: SlimeRoutineItem[];
  /** The missions of the assistant still at work: planning, running, or waiting for the owner. */
  activeMissions?: AssistantMission[];
}

export interface AgentAvailability {
  agentType: AgentType;
  installed: boolean;
  binaryPath: string | null;
  acpAvailable: boolean;
  version: string | null;
}

/**
 * What an agent truly does in ThinnyTT. Its adapter alone declares it, and nothing elsewhere
 * assumes it: a capability the adapter does not hold is a gate closed, never a feature faked.
 */
export interface AgentCapabilities {
  /** Finds in the store of its tool the sessions ThinnyTT did not start. */
  discovery: boolean;
  /** Continues a session its tool started before. */
  resume: boolean;
  /** Gives the text of its answer as it is written. */
  streaming: boolean;
  /** Gives the reasoning of its model apart from the answer. */
  thinking: boolean;
  /** Asks the owner through ThinnyTT before a sensitive action. */
  approvals: boolean;
  /** Says how much of its context window is used. */
  contextGauge: boolean;
  /** Says the tokens it used. */
  usage: boolean;
  /** Hands the MCP servers of a turn to the agent, by the way its protocol has. */
  mcpServers: boolean;
  /** Keeps from its model the tools ThinnyTT denies. */
  deniedTools: boolean;
  /** Loads the skills kept in the folders of its tool. */
  skills: boolean;
  /** Can be launched by a scheduled task with nobody watching. */
  unattended: boolean;
  /** Reads, searches and runs by itself: needs no other tool installed. */
  selfSufficient: boolean;
}

export type CapabilityKey = keyof AgentCapabilities;

/** The capabilities, in the order the matrix shows them. */
export const CAPABILITY_KEYS: readonly CapabilityKey[] = [
  "discovery", "resume", "streaming", "thinking", "approvals", "contextGauge",
  "usage", "mcpServers", "deniedTools", "skills", "unattended", "selfSufficient",
];

/** What an adapter that declares nothing holds: nothing. The adapters of tests start from it. */
export const DEFAULT_CAPABILITIES: Readonly<AgentCapabilities> = Object.freeze({
  discovery: false, resume: false, streaming: false, thinking: false, approvals: false,
  contextGauge: false, usage: false, mcpServers: false, deniedTools: false, skills: false,
  unattended: false, selfSufficient: false,
});

/** One agent in the matrix: what the daemon found of it, and what it declares. */
export interface AgentMatrixEntry extends AgentAvailability {
  capabilities: AgentCapabilities;
  /** Why the agent is not available, in words, when it is not. Null when nothing is wrong. */
  reason: string | null;
}

export interface AgentsPayload {
  agents: AgentMatrixEntry[];
}

export interface DaemonSnapshot {
  projects: ProjectRecord[];
  sessions: SessionRecord[];
  approvals: ApprovalRequest[];
  missions: AssistantMission[];
  assistantMessages: AssistantMessage[];
  settings: ThinnySettings;
  slimeState: SlimeStatePayload;
  agents: AgentAvailability[];
  computerUseSteps?: ComputerUseStepEvent[];
  schedules?: ScheduleRecord[];
  pendingProposal?: PendingProposal | null;
  rules?: AssistantRule[];
  learnedSkills?: LearnedSkill[];
}

/**
 * Speech payload emitted on `assistant.speak` WebSocket events.
 * Both the WebSocket event and the `POST /api/assistant/message` HTTP response
 * carry the identical `speakId` (fresh UUID per reply, independent of `messageId`)
 * so native shells can deduplicate spoken playback across channels.
 */
export interface AssistantSpeakPayload {
  speakId: string;
  text: string;
  speechText: string;
  language: ResolvedLanguage;
  messageId: string;
}

/**
 * A piece of the assistant's reply as it leaves the model, before the whole reply exists. The pieces of
 * one reply come in order, in the language of the reply; the `assistant.speak` event that follows
 * carries the whole speech text and stays the one the voice reads in full. `reset` says the
 * pieces sent before were the model talking to its tools, not the reply: the buffer starts over.
 */
export interface AssistantReplyDelta {
  delta: string;
  language: ResolvedLanguage;
  reset?: boolean;
}

export type StreamChannel = "text" | "thinking";

export interface SessionStreamDelta {
  sessionId: string;
  delta: string;
  /** True on the last event of a turn. */
  done: boolean;
  /** Which live buffer the delta belongs to. Missing means the answer text. */
  kind?: StreamChannel;
  /** Empties the live buffer of `kind` (after its content was persisted as a message). */
  reset?: boolean;
}

export type ServerEvent =
  | { type: "commands.updated"; payload: null }
  | { type: "hooks.updated"; payload: { hookId: string } }
  | { type: "snapshot"; payload: DaemonSnapshot }
  | { type: "project.updated"; payload: ProjectRecord }
  | { type: "project.deleted"; payload: { id: string } }
  /** An action of a project was created, changed, moved or launched. */
  | { type: "project_action.updated"; payload: import("./actions").ProjectAction }
  | { type: "project_action.deleted"; payload: { id: string; projectId: string } }
  | { type: "session.updated"; payload: SessionRecord }
  /** The owner deleted a session: it is gone from the base, and every list drops it. */
  | { type: "session.deleted"; payload: { id: string } }
  | { type: "session.message"; payload: SessionMessage }
  | { type: "session.stream_delta"; payload: SessionStreamDelta }
  /** The goal of a session changed, or was cleared (`goal` is then null). */
  | { type: "session.goal.updated"; payload: { sessionId: string; goal: SessionGoal | null } }
  | { type: "schedule.updated"; payload: ScheduleRecord }
  | { type: "schedule.deleted"; payload: { id: string } }
  /** A run of a scheduled task was just recorded: delivered, skipped, or failed to be delivered. */
  | { type: "schedule.run_recorded"; payload: ScheduleRun }
  /** A message the daemon sends to the sockets of one paired phone. */
  | { type: "notify"; payload: NotifyPayload }
  /** The page of a scheduled task was written again: a run ended, a proposal was decided. */
  | { type: "schedule.page.updated"; payload: { scheduleId: string } }
  | { type: "approval.created"; payload: ApprovalRequest }
  | { type: "approval.resolved"; payload: ApprovalRequest }
  | { type: "assistant.message"; payload: AssistantMessage }
  | { type: "assistant.mission_updated"; payload: AssistantMission }
  | { type: "assistant.proposal"; payload: PendingProposal | null }
  | { type: "rules.updated"; payload: AssistantRule[] }
  | { type: "learned_skills.updated"; payload: LearnedSkill[] }
  | {
      type: "assistant.speak";
      payload: AssistantSpeakPayload;
    }
  | { type: "assistant.reply_delta"; payload: AssistantReplyDelta }
  | { type: "slime.state"; payload: SlimeStatePayload }
  | { type: "settings.updated"; payload: ThinnySettings }
  | { type: "computer_use.step"; payload: ComputerUseStepEvent }
  | { type: "computer_use.clear"; payload: Record<string, never> }
  | { type: "voice.shortcut"; payload: { requestId: string; kind: LocalCommandKind; ok: boolean; at: number } }
  | { type: "computer_use.ink"; payload: ComputerUseInkEvent }
  | { type: "readiness.updated"; payload: ReadinessReport };

export function isSessionVisibleInSlime(session: Pick<SessionRecord, "status" | "closedAt" | "archivedAt">): boolean {
  return session.status !== "archived" && session.archivedAt === null && session.closedAt === null;
}

/** True while a mission of the assistant still has work: it plans, it runs, or it waits for the owner. */
export function isMissionActive(mission: Pick<AssistantMission, "status">): boolean {
  return mission.status === "planning" || mission.status === "running" || mission.status === "waiting_human";
}

/** The voice states the slime knows: `standby` is the always-on microphone waiting for its wake phrase. */
export type SlimeVoiceState = "idle" | "listening" | "thinking" | "speaking" | "standby";

export function computeSlimeMood(params: {
  voiceState: SlimeVoiceState;
  sessions: SessionRecord[];
  pendingApprovals: ApprovalRequest[];
}): SlimeMood {
  if (params.voiceState === "listening") return "listening";
  if (params.voiceState === "speaking") return "speaking";
  if (params.voiceState === "thinking") return "thinking";
  const openSessions = params.sessions.filter(isSessionVisibleInSlime);
  if (params.pendingApprovals.some((a) => a.status === "pending")) {
    return "needs_approval";
  }
  if (openSessions.some((s) => s.status === "waiting_approval")) {
    return "needs_approval";
  }
  if (openSessions.some((s) => s.status === "error")) {
    return "error";
  }
  if (openSessions.some((s) => s.status === "running")) {
    return "working";
  }
  // Waiting for the wake phrase is the calmest armed state: anything that needs the reader wins.
  if (params.voiceState === "standby") return "standby";
  return "idle";
}

export function buildSlimeState(params: {
  voiceState: SlimeVoiceState;
  sessions: SessionRecord[];
  approvals: ApprovalRequest[];
  subtitle?: string;
  routines?: SlimeRoutineItem[];
  missions?: AssistantMission[];
}): SlimeStatePayload {
  const openSessions = params.sessions.filter(isSessionVisibleInSlime);
  const pendingApprovals = params.approvals.filter((a) => a.status === "pending");
  const runningCount = openSessions.filter((s) => s.status === "running").length;
  const errorCount = openSessions.filter((s) => s.status === "error").length;
  const mood = computeSlimeMood({
    voiceState: params.voiceState,
    sessions: params.sessions,
    pendingApprovals,
  });

  let subtitle = params.subtitle ?? "";
  let status: SlimeStatus | null = null;
  if (!subtitle) {
    if (mood === "listening") {
      subtitle = "Listening...";
      status = { kind: "listening" };
    } else if (mood === "thinking") {
      subtitle = "Thinking...";
      status = { kind: "thinking" };
    } else if (mood === "speaking") {
      subtitle = "Speaking...";
      status = { kind: "speaking" };
    } else if (pendingApprovals.length > 0) {
      subtitle = `${pendingApprovals.length} approval waiting`;
      status = { kind: "approvals", count: pendingApprovals.length };
    } else if (runningCount > 0) {
      subtitle = `${runningCount} active / ${openSessions.length} open`;
      status = { kind: "running", count: runningCount, total: openSessions.length };
    } else if (openSessions.length > 0) {
      subtitle = `${openSessions.length} open session${openSessions.length > 1 ? "s" : ""}`;
      status = { kind: "open", count: openSessions.length };
    } else {
      subtitle = "Ready";
      status = { kind: "ready" };
    }
  }

  return {
    mood,
    activeSessionCount: openSessions.length,
    runningCount,
    pendingApprovalCount: pendingApprovals.length,
    errorCount,
    subtitle,
    status,
    activeSessions: openSessions.slice(0, 20).map((s) => ({
      id: s.id,
      title: s.title,
      projectName: s.projectName,
      agentType: s.agentType,
      status: s.status,
      lastSummary: s.lastSummary,
      progressText: s.progressText ?? null,
      lastActivityAt: s.lastActivityAt ?? null,
      statusSince: s.statusSince ?? null,
      origin: s.origin ?? null,
      updatedAt: s.updatedAt,
    })),
    pendingApprovals,
    ...(params.routines ? { routines: params.routines } : {}),
    ...(params.missions ? { activeMissions: params.missions.filter(isMissionActive) } : {}),
  };
}

/** At most eight running sessions on the glance: a phone reads a summary, never a wall. */
export const GLANCE_RUNNING_MAX = 8;

/**
 * What a glance answers: the state of the Mac in one small read. It holds records alone, never a
 * message, a transcript, a summary or a setting, so a phone may ask it through the second ear.
 */
export interface GlancePayload {
  generatedAt: string;
  /** The main sessions at work, the most recent activity first, at most eight. */
  running: Array<{
    id: string;
    title: string;
    agent: AgentType;
    projectName: string;
    /** When the session entered `running`, as the Slime reads it. Null when unknown. */
    since: string | null;
  }>;
  /** How many approvals wait for the owner. */
  waiting: number;
  /** How many open main sessions are in error. */
  failed: number;
  /** The main session that ended `completed` or `error` the most recently, or null when none did. */
  last: {
    id: string;
    title: string;
    agent: AgentType;
    state: "completed" | "error";
    /** When the session entered its final state. Null when unknown. */
    at: string | null;
  } | null;
  /** The enabled scheduled task that runs next, or null when none is planned. */
  nextRun: {
    id: string;
    title: string;
    at: string;
  } | null;
}

/**
 * Builds the glance from records alone. `openSessions` holds the main sessions still open, as the
 * Slime reads them; `finished` holds the sessions that ended `completed` or `error`, in any order;
 * `nextSchedule` holds the scheduled task planned next. A subagent is refused wherever it turns
 * up: it lives inside its mother and is never named. Pure: the clock comes in with `now`.
 */
export function buildGlance(
  params: {
    openSessions: SessionRecord[];
    pendingApprovalCount: number;
    finished: SessionRecord[];
    nextSchedule: ScheduleRecord | null;
  },
  now: Date,
): GlancePayload {
  const main = (session: Pick<SessionRecord, "parentNativeId">): boolean => !isSubagent(session);
  // The moment a session was last at work: the lists read the sessions the same way.
  const activityOf = (session: Pick<SessionRecord, "lastActivityAt" | "updatedAt">): string =>
    session.lastActivityAt ?? session.updatedAt;
  const running = params.openSessions
    .filter((session) => session.status === "running" && main(session))
    .sort((a, b) => Date.parse(activityOf(b)) - Date.parse(activityOf(a)))
    .slice(0, GLANCE_RUNNING_MAX)
    .map((session) => ({
      id: session.id,
      title: session.title,
      agent: session.agentType,
      projectName: session.projectName,
      since: session.statusSince ?? null,
    }));
  const failed = params.openSessions.filter((session) => session.status === "error" && main(session)).length;

  // The session that left its work the most recently: the one that entered its final state last.
  const endedOf = (session: Pick<SessionRecord, "statusSince" | "updatedAt">): string =>
    session.statusSince ?? session.updatedAt;
  const last = params.finished
    .filter(
      (session): session is SessionRecord & { status: "completed" | "error" } =>
        (session.status === "completed" || session.status === "error") && main(session),
    )
    .sort((a, b) => Date.parse(endedOf(b)) - Date.parse(endedOf(a)))[0] ?? null;

  const planned = params.nextSchedule;
  const nextRun = planned && planned.enabled && planned.nextRunAt
    ? { id: planned.id, title: planned.title, at: planned.nextRunAt }
    : null;

  return {
    generatedAt: now.toISOString(),
    running,
    waiting: params.pendingApprovalCount,
    failed,
    last: last
      ? {
          id: last.id,
          title: last.title,
          agent: last.agentType,
          state: last.status,
          at: last.statusSince ?? null,
        }
      : null,
    nextRun,
  };
}

export const DEFAULT_DAEMON_PORT = 47321;

export const PROVIDER_MODEL_PRESETS: Record<AssistantProvider, string[]> = {
  auto: [
    "claude-sonnet-4-6",
    "claude-sonnet-4-20250514",
    "gpt-5.4-mini",
    "gpt-4o-mini",
    "glm-5.4",
  ],
  anthropic: [
    "claude-sonnet-4-6",
    "claude-opus-4-6",
    "claude-haiku-4-5",
    "claude-sonnet-4-20250514",
  ],
  openai: [
    "gpt-5.4",
    "gpt-5.4-mini",
    "gpt-4o",
    "gpt-4o-mini",
    "o3-mini",
  ],
  "openai-compatible": [
    "glm-5.4",
    "glm-4.7",
    "deepseek-chat",
    "deepseek-reasoner",
    "qwen-2.5-coder-32b-instruct",
  ],
  "local-cli": [
    "claude",
    "zcode",
    "hermes",
  ],
  deterministic: [],
};

export const AGENT_MODEL_PRESETS: Record<AgentType, string[]> = {
  // The models of the built-in agent are not presets: they come from the catalogue of the daemon.
  thinny: [],
  claude: [
    "claude-sonnet-4-6",
    "claude-opus-4-6",
    "claude-haiku-4-5",
    "claude-sonnet-4-20250514",
  ],
  zcode: [
    "glm-5.4",
    "glm-4.7",
    "glm-4.5-air",
  ],
  hermes: [
    "glm-5.4",
    "glm-5.3",
    "claude-sonnet-4-6",
    "gpt-5.4",
  ],
  acp: [],
  codex: [],
};

/**
 * How much model a line of work needs, judged when its specialist is written: mechanical work,
 * usual work, or work that calls for the strongest model of the tool.
 */
export type AgentTier = "fast" | "balanced" | "powerful";

/** The tiers, from the lightest model to the strongest. */
export const AGENT_TIERS: readonly AgentTier[] = ["fast", "balanced", "powerful"];

/**
 * The model each tier starts a tool with. Claude Code keeps its aliases: the tool maps them onto
 * the models of its own configuration, so they stand whatever runs behind it.
 */
export const TIER_MODELS: Record<AgentType, Record<AgentTier, string>> = {
  // The model of the built-in agent is one route, not a tier: its setting names it, or the strong
  // model of the provider the route names.
  thinny: { fast: "", balanced: "", powerful: "" },
  claude: { fast: "haiku", balanced: "sonnet", powerful: "opus" },
  zcode: { fast: "glm-4.5-air", balanced: "glm-4.7", powerful: "glm-5.4" },
  hermes: { fast: "glm-5.3", balanced: "glm-5.4", powerful: "glm-5.4" },
  acp: { fast: "", balanced: "", powerful: "" },
  codex: { fast: "", balanced: "", powerful: "" },
};

/** A specialist at rest waits; invoked, it works in a session; forgotten, it is no longer called. */
export type SpecialistState = "standby" | "working" | "retired";

/**
 * A specialist: the profile written for a line of work the first time an order needs it, then
 * invoked for every later order of that line. It is a record, not a process: at rest it holds no
 * memory and costs nothing.
 */
export interface SpecialistAgent {
  id: string;
  /** Short name, written to be read in a list. */
  name: string;
  /** The line of work, in one sentence. */
  domain: string;
  /** What it does with an order, and what it leaves to other specialists. */
  mission: string;
  /** How it works: read before every order it is invoked for. */
  instructions: string;
  /** Words and phrases an order of its line holds. */
  triggers: string[];
  /** Skills of the base it works with. */
  skills: string[];
  /** The tool it asks for, or null to follow the session it is invoked in. */
  runtime: AgentType | null;
  /** The model it starts its tool with. Empty: the default of the tool, as the settings set it. */
  model: string;
  tier: AgentTier;
  state: SpecialistState;
  /** Orders it was invoked for, and those of them that ended in error. */
  runs: number;
  failures: number;
  /** Cost of its turns since those that reported a usage. */
  costUsd: number;
  lastRunAt: string | null;
  /** The order that caused it to be written. */
  createdFrom: string;
  createdAt: string;
  updatedAt: string;
}

/** What the daemon answers about its specialists: the list, and whether orders are routed. */
export interface SpecialistsOverview {
  specialists: SpecialistAgent[];
  /** Whether orders go to a specialist. */
  enabled: boolean;
  /** Whether the model of a specialist follows its line of work. */
  modelChoice: boolean;
  /** The models each tool can start with, as the settings of the console know them. */
  models: Record<AgentType, string[]>;
  /** How much the project named in the request used each specialist. Absent without a project. */
  use?: Array<{ specialistId: string; sessions: number; lastAt: string | null }>;
}

/** A phone paired with the daemon: it talks to its second ear with a token of its own, kept hashed. */
export interface RemoteDevice {
  id: string;
  name: string;
  createdAt: string;
  lastSeenAt: string | null;
  /** Set once the owner revoked the phone: its token opens nothing any more. */
  revokedAt: string | null;
}

/** A phone as the list of the Mac shows it: its card, and whether it holds a link open. */
export interface RemoteDeviceView extends RemoteDevice {
  /** True while a WebSocket of that phone is open on the daemon. */
  connected: boolean;
}

/** A message the daemon sends to the sockets of one paired phone: the test of its notifications. */
export interface NotifyPayload {
  title: string;
  body: string;
  at: string;
}

/** A code shown on the Mac that links a phone: six digits, two minutes, one use. */
export interface PairingCode {
  code: string;
  expiresAt: string;
}

/** Why the second ear could not start and stays closed. It keeps the last reason it met. */
export type RemoteAccessProblem = "tls_unreadable" | "tls_rejected" | "port_taken";

/** What the daemon answers about its second ear, the one the phone talks to. */
export interface RemoteAccessPayload {
  enabled: boolean;
  /** True only while the ear listens with its certificate: the phone talks to it over HTTPS. */
  secure: boolean;
  port: number;
  /**
   * The last reason the ear could not start; null while it listens or while it is off on
   * purpose. It is cleared the moment the ear starts.
   */
  problem: RemoteAccessProblem | null;
  /** The addresses a phone can open on the network of this machine, one per network interface. */
  addresses: string[];
  /** The code waiting to be entered on a phone; null when none was asked for, or once it was used. */
  pairing: PairingCode | null;
  /**
   * The link that pairs the application in one gesture: `thinnytt://pair?base=<base>&code=<code>`,
   * while a code waits and this machine has an address; null otherwise.
   */
  pairingLink: string | null;
  devices: RemoteDeviceView[];
}

/**
 * A push subscription as the Mac shows it: without the keys of the browser. The endpoint is cut
 * at its host, so the list says which service holds the subscription and never the path of the
 * device inside that service.
 */
export interface PushSubscriptionView {
  id: string;
  deviceId: string;
  /** The name of the paired phone the subscription came from; empty when the phone is gone. */
  device: string;
  /** The host of the endpoint of the push service, with its port when it is not 443. */
  endpointHost: string;
  createdAt: string;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
}

/** What one send to one subscription answered: sent, forgotten, held back, refused or failed. */
export type PushDeliveryResult = "sent" | "gone" | "limited" | "refused" | "failed";

/** The assistant's name when the setting is empty or invalid. */
export const DEFAULT_ASSISTANT_NAME = "Thinny";
/** Longest assistant name kept by `normalizeAssistantName`. */
export const ASSISTANT_NAME_MAX_LENGTH = 24;

/**
 * The assistant name as stored and shown: one line, 24 characters at most, letters, digits,
 * spaces, apostrophes, hyphens and periods only. Anything else falls back to the default.
 */
export function normalizeAssistantName(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_ASSISTANT_NAME;
  const folded = value.normalize("NFKC").replace(/[^\p{L}\p{N} '\-.]+/gu, " ").replace(/\s+/gu, " ").trim();
  const name = Array.from(folded).slice(0, ASSISTANT_NAME_MAX_LENGTH).join("").trim();
  return name.length > 0 ? name : DEFAULT_ASSISTANT_NAME;
}

/** What a finished answer splits into once its recap is taken out. */
export interface SplitRecap {
  /** The lines of the recap, or null when the text carries none. */
  recap: string | null;
  /** The text without the recap block. */
  details: string;
  /** The first line of the recap without its bullet, cut short, or null. */
  headline: string | null;
}

/**
 * The recap an agent wrote for someone who was away: a fenced block whose language is `recap`.
 * An answer without a closed block is returned as it is.
 */
export function splitRecap(text: string): SplitRecap {
  if (!text.includes("```")) return { recap: null, details: text, headline: null };
  const { recap, headline, details } = splitTaskOutput(text);
  return recap === null ? { recap: null, details: text, headline: null } : { recap, headline, details };
}

/** Layout of the dashboard centre: the sign bands of the Simple theme, or the mixing console. */
export type DashboardTheme = "simple" | "advanced";

/** One of the two themes; anything else is the default one. */
export function normalizeDashboardTheme(value: unknown): DashboardTheme {
  return value === "advanced" ? "advanced" : "simple";
}

/** Workspace experience mode: approachable chat-first Simple mode or full Expert console. */
export type ExperienceMode = "simple" | "expert";

/** Normalizes any unknown mode value back to "simple". */
export function normalizeExperienceMode(value: unknown): ExperienceMode {
  return value === "expert" ? "expert" : "simple";
}

/**
 * False: the Expert console is closed and the Simple is the whole experience. Its code stays in
 * place, and the stored choice of the owner with it: `true` opens it again.
 */
export const EXPERT_MODE_AVAILABLE = false;

/**
 * The experience the console works in. While the Expert is closed it is the Simple, whatever was
 * stored; `available` says whether the Expert is open (the flag, by default).
 */
export function resolveExperienceMode(stored: unknown, available: boolean = EXPERT_MODE_AVAILABLE): ExperienceMode {
  return available && stored === "expert" ? "expert" : "simple";
}

/**
 * The other experience, for Cmd+Shift+E. Null while the Expert is closed: the key then leads nowhere.
 */
export function nextExperienceMode(current: ExperienceMode, available: boolean = EXPERT_MODE_AVAILABLE): ExperienceMode | null {
  if (!available) return null;
  return current === "simple" ? "expert" : "simple";
}

/** Colours of the console: follow the appearance of the Mac, or stay light, or stay dark. */
export type ColorScheme = "auto" | "light" | "dark";

/** Normalizes any unknown scheme value back to "auto". */
export function normalizeColorScheme(value: unknown): ColorScheme {
  return value === "light" || value === "dark" ? value : "auto";
}

/** Every theme of the console (themes.css), the same tokens on another ground: dark ones first. */
export const CONSOLE_THEMES = [
  "dark",
  "night",
  "slate",
  "forest",
  "plum",
  "light",
  "sepia",
  "glacier",
  "mint",
] as const;
export type ConsoleTheme = (typeof CONSOLE_THEMES)[number];

/** Normalizes an unknown theme back to the one given, which belongs to the same scheme. */
export function normalizeConsoleTheme(value: unknown, fallback: ConsoleTheme): ConsoleTheme {
  return (CONSOLE_THEMES as readonly unknown[]).includes(value) ? (value as ConsoleTheme) : fallback;
}

/** The ground a theme is painted for: the appearance its windows, its scrolls and its fields take. */
export function consoleThemeMode(theme: ConsoleTheme): "light" | "dark" {
  return theme === "light" || theme === "sepia" || theme === "glacier" || theme === "mint" ? "light" : "dark";
}

const VALID_MEMORY_AREAS: readonly MemoryArea[] = ["about", "preferences", "people", "routines", "lessons"];

export function normalizeMemoryArea(value: unknown): MemoryArea {
  return typeof value === "string" && VALID_MEMORY_AREAS.includes(value as MemoryArea)
    ? (value as MemoryArea)
    : "about";
}

const VALID_MEMORY_STAGES: readonly MemoryStage[] = ["tentative", "observed", "stated", "archived"];

export function normalizeMemoryStage(value: unknown, fallback: MemoryStage = "observed"): MemoryStage {
  return typeof value === "string" && VALID_MEMORY_STAGES.includes(value as MemoryStage)
    ? (value as MemoryStage)
    : fallback;
}

const VALID_RULE_CATEGORIES: readonly RuleCategory[] = ["approval", "autonomy", "preference"];

export function normalizeRuleCategory(value: unknown): RuleCategory {
  return typeof value === "string" && VALID_RULE_CATEGORIES.includes(value as RuleCategory)
    ? (value as RuleCategory)
    : "approval";
}

/** Validates a local HH:mm time string, falling back when malformed. */
export function normalizeClockTime(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const match = value.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return fallback;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return fallback;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/**
 * Sanitizes a personal writing style description (Nod's "drafts that sound like you"):
 * keeps only tone, length, greeting and formatting habits by stripping emails, URLs,
 * phone/account numbers, and quoted reply blocks.
 */
export function sanitizeWritingStyle(value: unknown): string {
  if (typeof value !== "string") return "";
  let text = value.replace(/\r\n?/g, "\n");
  // Drop quoted reply tails or forwarded blocks
  text = text
    .split("\n")
    .filter((line) => !/^\s*>/.test(line))
    .join(" ");
  // Strip URLs, emails, and long numeric identifiers (phones, accounts, card-like digits)
  text = text
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "")
    .replace(/(?:\+?\d[\d\s().-]{5,}\d)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.slice(0, 600);
}

/** A number as the settings keep it: digits only, at most `max` of them, or empty. */
export function normalizeDigitsSetting(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/\D+/g, "").slice(0, max);
}

/** A port as the settings keep it: a whole number above the reserved ones, or the fallback. */
export function normalizePortSetting(value: unknown, fallback: number): number {
  const port = typeof value === "number" ? value : Number(value);
  return Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : fallback;
}

/**
 * The address of an n8n instance as the settings keep it: n8n Cloud only (`name.app.n8n.cloud` or
 * `name.n8n.run`), as an `https` origin without a path. Anything else, a local network address, another
 * host or another scheme, is refused here: another host goes through the environment of the daemon.
 */
export function normalizeN8nBaseUrlSetting(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  const match = trimmed.match(
    /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:app\.n8n\.cloud|n8n\.run)\/?$/i,
  );
  if (!match) return "";
  return `https://${trimmed.slice(8).replace(/\/+$/, "")}`.toLowerCase();
}

/**
 * The origin of an OpenConnector runtime as the settings keep it: an `https` origin, written as a
 * name with at least two labels, without a path, a query, credentials or a port. `localhost`, an IP
 * address and another scheme are refused here. Whether the name resolves to a public machine is
 * checked by the daemon before each request.
 */
export function normalizeOpenConnectorOriginSetting(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  const match = trimmed.match(/^(https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9])\/?$/i);
  if (!match) return "";
  const origin = match[1]!.toLowerCase();
  if (origin.endsWith(".localhost")) return "";
  return origin;
}

/** How many services of OpenConnector the owner can add: past that, the list of the settings would not be read. */
export const OPEN_CONNECTOR_ADDED_MAX = 200;

/**
 * The services of OpenConnector the owner added, as the settings keep them: the ids as the
 * catalog writes them (lower case letters, digits, "_" and "-", 100 signs at most), each once, in
 * the order they came, and two hundred at most. A raw patch of the settings can carry anything:
 * what is not such an id is dropped here, so no word of it ever enters a path, a request to the
 * runtime or the description of a tool.
 */
export function normalizeOpenConnectorAddedSetting(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const kept: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const id = entry.trim();
    if (!/^[a-z0-9_-]{1,100}$/.test(id) || kept.includes(id)) continue;
    kept.push(id);
    if (kept.length >= OPEN_CONNECTOR_ADDED_MAX) break;
  }
  return kept;
}

/** The share of the context window at which an agent compacts: a whole number from 1 to 90, 0 to leave the rule of the agent, else the default. */
/**
 * The endpoint of a provider added by hand, kept canonical: `http` only for the loopback of the
 * machine (Ollama, LM Studio), `https` anywhere else, never a credential, never a space, never a
 * query nor a fragment (the path of a request is appended to it). Anything else comes back empty.
 */
export function normalizeByokCustomBaseUrl(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return "";
  }
  if (parsed.search || parsed.hash) return "";
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const loopback = host === "localhost" || host === "127.0.0.1" || host === "::1";
  if (parsed.protocol === "https:" && !loopback) {
    if (parsed.username || parsed.password) return "";
    return trimmed.replace(/\/+$/, "");
  }
  if (parsed.protocol === "http:" && loopback) {
    if (parsed.username || parsed.password) return "";
    return trimmed.replace(/\/+$/, "");
  }
  return "";
}

/** The id of a model of a provider added by hand: letters, digits and the signs a model is named with, no space. */
const BYOK_MODEL_ID = /^[A-Za-z0-9._:/@-]{1,200}$/;

/**
 * The models of a provider added by hand, as the page and the routes hand them over: a list, or a
 * text where a line or a comma ends each. Each id once, in the order it came, whole: what is not
 * such an id is dropped.
 */
export function normalizeByokModelIds(value: unknown): string[] {
  const raw: unknown[] = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[\n,]+/) : [];
  const kept: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const id = entry.trim();
    if (!BYOK_MODEL_ID.test(id) || kept.includes(id)) continue;
    kept.push(id);
    if (kept.length >= BYOK_CUSTOM_MODELS_MAX) break;
  }
  return kept;
}

/** The name of a provider added by hand: one line of at most forty signs. Empty is allowed. */
export function normalizeByokCustomName(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, BYOK_CUSTOM_NAME_MAX);
}

/**
 * The providers the owner added by hand, as the settings keep them: each with the id of such a
 * provider, an endpoint kept canonical (so refused when it carries a credential or a plain host),
 * and its models. A raw patch of the settings can carry anything: what is not such a provider is
 * dropped here, so no word of it ever enters a request or the name of a Keychain item.
 * `legacyBaseUrl` is the endpoint the settings kept before the list existed: when it is set and
 * nothing took the id `custom`, it becomes the first of them.
 */
export function normalizeByokCustomProviders(value: unknown, legacyBaseUrl?: unknown): ByokCustomProvider[] {
  const kept: ByokCustomProvider[] = [];
  const take = (raw: unknown): void => {
    if (!raw || typeof raw !== "object") return;
    const entry = raw as Record<string, unknown>;
    if (!isByokCustomProviderId(entry.id)) return;
    const id = entry.id.trim();
    const baseUrl = normalizeByokCustomBaseUrl(entry.baseUrl);
    // An id twice, or an endpoint refused: the entry is not a provider.
    if (!baseUrl || kept.some((provider) => provider.id === id)) return;
    kept.push({ id, name: normalizeByokCustomName(entry.name), baseUrl, models: normalizeByokModelIds(entry.models) });
  };
  if (Array.isArray(value)) {
    for (const entry of value) {
      if (kept.length >= BYOK_CUSTOM_PROVIDERS_MAX) break;
      take(entry);
    }
  }
  const legacy = normalizeByokCustomBaseUrl(legacyBaseUrl);
  if (legacy && kept.length < BYOK_CUSTOM_PROVIDERS_MAX && !kept.some((provider) => provider.id === "custom")) {
    kept.unshift({ id: "custom", name: "", baseUrl: legacy, models: [] });
  }
  return kept;
}

/** The binding of a lane: a known provider id, an empty model, and nothing else kept. */
export function normalizeRouteSlotBinding(value: unknown, fallback: RouteSlotBinding): RouteSlotBinding {
  const raw = (value ?? {}) as Partial<RouteSlotBinding>;
  const providerId = typeof raw.providerId === "string" ? raw.providerId.trim().toLowerCase() : "";
  const model = typeof raw.model === "string" ? raw.model.trim().slice(0, 200) : "";
  return {
    providerId: providerId || fallback.providerId,
    model,
  };
}

/** The share of the context window at which an agent compacts: a whole number from 1 to 90, 0 to leave the rule of the agent, else the default. */
export function normalizeAutoCompactPercent(value: unknown): number {
  if (value === 0) return 0;
  const percent = typeof value === "number" ? value : Number(value);
  return Number.isFinite(percent) && percent >= 1 && percent <= 90 ? Math.round(percent) : DEFAULT_SETTINGS.autoCompactPercent;
}

/** The modes of authorization of the agents: `full` allows everything, `ask` waits for the owner. */
export type AgentApprovals = "full" | "ask";

/**
 * How far the agents may go. Only the two words are kept. `never` is the name the setting
 * `thinnyApprovals` of the built-in agent wore before the mode covered every agent: it means
 * `full`. Anything else, and an absent value, allows everything.
 */
export function normalizeAgentApprovals(value: unknown): AgentApprovals {
  return value === "ask" ? "ask" : "full";
}

/** The most servers of MCP a turn of the built-in agent may carry. */
export const THINNY_MCP_SERVERS_MAX = 8;
/** The most arguments of one server of MCP, and their longest text. */
const THINNY_MCP_ARGS_MAX = 24;
const THINNY_MCP_ARG_MAX_CHARS = 500;
/** A name of a server of MCP: short, without spaces at the ends, kept as it is typed. */
const THINNY_MCP_NAME = /^[\w.-]{1,64}$/;
/** A command of a server of MCP: a path or a program name, no shell, no metacharacter. */
const THINNY_MCP_COMMAND = /^[^\s;&|<>$`"']{1,500}$/;

/** One server of MCP the built-in agent carries on each of its turns: a program and its arguments. */
export interface ThinnyMcpServer {
  /** The name the tools of the server carry: the agent sees them as `mcp__<name>__<tool>`. */
  name: string;
  /** The program to start: an absolute path or a name found on the PATH. */
  command: string;
  /** The arguments of the program, in order. */
  args: string[];
}

/** The name of the server of Computer Use: no server of the settings may take it. */
export const THINNY_MCP_RESERVED_NAME = "computer-use";

/**
 * The servers of MCP of the built-in agent, read again on each read: a list that keeps only whole
 * entries with distinct names, at most `THINNY_MCP_SERVERS_MAX`, and never the name of the server
 * of Computer Use, which the daemon carries by another way.
 */
export function normalizeThinnyMcpServers(value: unknown): ThinnyMcpServer[] {
  if (!Array.isArray(value)) return [];
  const kept: ThinnyMcpServer[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) continue;
    const record = entry as Record<string, unknown>;
    const name = typeof record.name === "string" ? record.name.trim() : "";
    const command = typeof record.command === "string" ? record.command.trim() : "";
    if (!THINNY_MCP_NAME.test(name) || !THINNY_MCP_COMMAND.test(command)) continue;
    if (name === THINNY_MCP_RESERVED_NAME || seen.has(name)) continue;
    const args = (Array.isArray(record.args) ? record.args : [])
      .filter((arg): arg is string => typeof arg === "string" && arg.length <= THINNY_MCP_ARG_MAX_CHARS)
      .slice(0, THINNY_MCP_ARGS_MAX);
    kept.push({ name, command, args });
    seen.add(name);
    if (kept.length >= THINNY_MCP_SERVERS_MAX) break;
  }
  return kept;
}

/** The silences offered for the line that ends a turn, in minutes. */
export const TURN_IDLE_LINES: readonly number[] = [5, 10, 15, 20, 30, 60];

/** The silence that ends a turn: a whole number of minutes from 1 to 1440, 0 to never end one; anything else gives the default. */
export function normalizeTurnIdleTimeoutMinutes(value: unknown): number {
  if (value === 0) return 0;
  const minutes = typeof value === "number" ? value : Number(value);
  return Number.isFinite(minutes) && minutes >= 1 && minutes <= 1440
    ? Math.round(minutes)
    : DEFAULT_SETTINGS.turnIdleTimeoutMinutes;
}

export const DEFAULT_SETTINGS: ThinnySettings = {
  language: "fr",
  voiceMode: "local",
  ttsEnabled: true,
  autoSpeakReplies: true,
  ttsVoice: DEFAULT_TTS_VOICE,
  ttsInstruct: "",
  defaultAgent: "thinny",
  assistantAutonomousEnabled: true,
  assistantMaxRetries: 2,
  assistantProvider: "auto",
  assistantBaseUrl: "",
  assistantModel: "claude-sonnet-4-6",
  byokEnabled: false,
  byokFlash: { providerId: "auto", model: "" },
  byokDeep: { providerId: "auto", model: "" },
  byokCustomBaseUrl: "",
  byokCustomProviders: [],
  agentModels: {
    claude: "",
    zcode: "",
    hermes: "",
    acp: "",
    codex: "",
    thinny: "",
  },
  acpCommand: "",
  computerUseEnabled: true,
  computerUseRequireApproval: false,
  computerUseMode: "live",
  deciderMode: "model",
  skillAutoSelect: true,
  skillModelChoice: true,
  projectSkillsInFolder: true,
  specialistAgents: true,
  specialistModelChoice: true,
  remoteAccessEnabled: false,
  remoteAccessPort: 47322,
  remoteAccessTlsCert: "",
  remoteAccessTlsKey: "",
  pushNotificationsEnabled: false,
  voiceHotkey: "Option+Space",
  slimeVisible: true,
  avatar: "slime",
  alwaysOnMicrophone: false,
  wakeWordEnabled: true,
  voiceLocalCommands: true,
  assistantName: DEFAULT_ASSISTANT_NAME,
  assistantMemory: true,
  projectMemory: true,
  autoCompactPercent: 50,
  agentApprovals: "full",
  thinnyModel: "",
  thinnyMcpServers: [],
  turnIdleTimeoutMinutes: 15,
  hooksEnabled: true,
  autoRetryFailedTurns: true,
  routineWakes: true,
  dashboardTheme: "simple",
  experienceMode: "simple",
  colorScheme: "auto",
  themeDark: "dark",
  themeLight: "light",
  monthlyBudgetUsd: null,
  taskCheckInUsd: null,
  goalMaxRounds: DEFAULT_GOAL_MAX_ROUNDS,
  goalMaxCostUsd: DEFAULT_GOAL_MAX_COST_USD,
  goalMaxMinutes: DEFAULT_GOAL_MAX_MINUTES,
  quietHoursEnabled: false,
  quietHoursStart: "22:00",
  quietHoursEnd: "08:00",
  standingInstruction: "",
  writingStyle: "",
  telegramRecaps: false,
  telegramChats: [],
  whatsappRecaps: false,
  whatsappPhoneNumberId: "",
  whatsappRecipient: "",
  n8nBaseUrl: "",
  openConnectorOrigin: "",
  openConnectorMutatingAllowed: false,
  openConnectorAdded: [],
  artcraftRoots: [],
  artcraftCliPaths: {},
  artcraftForAgents: [],
  artcraftMutatingAllowed: false,
  isolatedBrowserEnabled: false,
  isolatedBrowserRunner: "chrome",
  automaticPreparation: false,
  subagentsInLists: false,
  subagentContextMode: "all",
  agentBinaries: {
    claude: "claude",
    zcode: "/Applications/ZCode.app/Contents/Resources/glm/zcode.cjs",
    hermes: "hermes",
    node: "node",
  },
};

/** A process listening on TCP from the folder of a project, or from below it. */
export interface ProjectLocalServer {
  port: number;
  /** What it listens on: "*" for every interface, or the one address it chose. */
  address: string;
  pid: number;
  /** The name of the process that listens. */
  process: string;
  /** True when ThinnyTT launched it during this run of the daemon: alone this one can stop it. */
  managed: boolean;
}

/** The ports a helper of a host application listens on from the folder of a project. A part of its application, never a server of the project: left out of its servers and said apart. */
export interface ProjectHostHelper {
  /** The name of the helper process, as `lsof` tells it. */
  process: string;
  /** How many ports it listens on from the folder. */
  portCount: number;
}

/** The tools ThinnyTT launches a project with. Nothing else is ever run. */
export const LAUNCH_TOOLS = ["bun", "pnpm", "yarn", "npm", "python3", "docker"] as const;
export type LaunchTool = (typeof LAUNCH_TOOLS)[number];

/** A command ThinnyTT may run in the folder of a project. `script` is its name in package.json; null for a command of its own. */
export interface ProjectLaunchOption {
  script: string | null;
  /** One of `LAUNCH_TOOLS`: the daemon writes it in full, and only what follows it varies. */
  tool: LaunchTool;
  /** What the tool is given after its name: "run" and the script, or a fixed line of its own. */
  args: string[];
  /** The command as the owner reads it: "pnpm run dev". */
  label: string;
}

/**
 * What ThinnyTT knows of launching a project. `main` is the command it proposes (the script `dev`,
 * else `start`, else `serve`); `others` are the scripts whose name begins with `dev`, to launch by
 * their name. A script is never taken by its prefix alone.
 */
export interface ProjectLaunchPlan {
  main: ProjectLaunchOption | null;
  others: ProjectLaunchOption[];
}

/** What became of the last server ThinnyTT launched for a project. */
export interface ProjectLaunchState {
  label: string;
  /** starting: nothing of it listens yet. running: a process of its group listens. exited: it ended by itself. */
  status: "starting" | "running" | "exited";
  startedAt: string;
  /** The code it ended with. Null while it runs, and when a signal ended it. */
  exitCode: number | null;
  /** The last lines it wrote. */
  output: string[];
}

/** What the page of a project shows of its local servers. */
export interface ProjectServersView {
  servers: ProjectLocalServer[];
  plan: ProjectLaunchPlan;
  /** Null when ThinnyTT launched nothing for this project that is worth telling. */
  launch: ProjectLaunchState | null;
  /** The helpers of a host application that listen from the folder, by their name. Absent from a daemon older than this field. */
  helpers?: ProjectHostHelper[];
}

/** What listens from the folder of each of the projects, read in one round for their list. */
export interface ProjectListenings {
  /** By id of the project: every project read is there, with an empty list when nothing of it listens. */
  servers: Record<string, ProjectLocalServer[]>;
  /**
   * By id of the project: the addresses its folder declares (its production, a staging), when it
   * declares any. Read alone. Absent from a daemon older than this field.
   */
  found?: Record<string, ProjectFoundAddress[]>;
}

/** Where a browser opens a local server: on localhost when it listens on every interface or on the loopback. */
export function localServerUrl(address: string, port: number): string {
  const onThisMachine = address === "*" || address === "0.0.0.0" || address === "127.0.0.1" || address === "::1";
  const host = onThisMachine ? "localhost" : address.includes(":") ? `[${address}]` : address;
  return `http://${host}:${port}`;
}

/** A skill skills.sh answered for a search. */
export interface MarketplaceSkillResult {
  /** The id skills.sh holds for its own list. */
  id: string;
  /** The repository that carries the skill: owner/repo. */
  source: string;
  skillId: string;
  name: string;
  installs: number;
}
/** How the manifest of a marketplace says a plugin is fetched. Any other form is listed as not supported. */
export type MarketplacePluginSource =
  | { kind: "path"; path: string }
  | { kind: "github"; repo: string }
  | { kind: "git-subdir"; repo: string; directory: string }
  | { kind: "url"; url: string };
/** A plugin listed by the manifest of a marketplace. */
export interface MarketplacePlugin {
  name: string;
  description: string;
  category: string;
  /** Null with `unsupported` true when the form of the source is not one of the four read. */
  source: MarketplacePluginSource | null;
  unsupported: boolean;
  homepage: string;
}
/** A marketplace of plugins the owner added, with its manifest read at a commit. */
export interface MarketplaceRecord {
  id: string;
  name: string;
  /** "owner/repo" or the https address the owner gave. */
  source: string;
  description: string;
  owner: string;
  commit: string;
  pluginCount: number;
  addedAt: string;
  updatedAt: string;
}
/** Something the marketplace installed: a skill or a plugin, with what ThinnyTT wrote. */
export interface InstalledExtension {
  id: string;
  kind: "skill" | "plugin";
  name: string;
  /** For a plugin: the marketplace it came from. Empty for a skill. */
  marketplace: string;
  /** owner/repo of a skill, the name of the marketplace of a plugin. */
  source: string;
  /** The folder of the repository the files came from, "" for a root. */
  pathInRepo: string;
  commit: string;
  /** The folder ThinnyTT wrote on the disk. */
  installedPath: string;
  /** For a skill: the agent tools asked at install. For a plugin: "claude" when « Charger dans les sessions Claude Code » is on. */
  targets: string[];
  /** The files written, relative to `installedPath`. */
  files: string[];
  installedAt: string;
  updatedAt: string;
  removedAt: string | null;
}
/** What the scan states. Facts alone: no verdict but the three words of `rank`. */
export interface MarketplaceScanResult {
  commands: string[];
  hosts: string[];
  outsideWrites: string[];
  secretReads: string[];
  allowedTools: string | null;
  hooks: Array<{ events: string[]; command: string }>;
  servers: Array<{ name: string; command: string }>;
  scripts: string[];
  files: number;
  bytes: number;
  rank: "clear" | "read" | "verify";
}
export interface MarketplaceItemInput {
  kind: "skill" | "plugin";
  /** owner/repo the files come from. */
  source: string;
  name: string;
  /** The folder of the repository, when the caller knows it; empty lets the read find it. */
  pathInRepo?: string;
  commit?: string;
  /** For a plugin: the marketplace it came from. */
  marketplace?: string;
  description?: string;
}
export interface MarketplaceInstallInput extends MarketplaceItemInput {
  /** The agent tools a skill is linked into, among claude, zcode, hermes. */
  targets?: string[];
}
export interface MarketplaceReadItem {
  /** The main file: the SKILL.md of a skill, the plugin manifest of a plugin (its JSON, or its description). */
  path: string;
  content: string;
}
