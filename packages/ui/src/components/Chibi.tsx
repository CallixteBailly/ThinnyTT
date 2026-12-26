import React, {
  createContext,
  createElement,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AVATAR_BLINK_SECONDS,
  AVATAR_MARK,
  AVATAR_REST_POSE,
  AVATAR_SAY_EVENT_LEAST,
  AVATAR_SAY_SLEEP_EVERY,
  AVATAR_SHEET_FOOT,
  avatarClipSeconds,
  avatarEventBetween,
  avatarFidgetClip,
  avatarMarkAnchor,
  avatarMarkFrame,
  avatarMarkOf,
  avatarOccasionOf,
  avatarOccasionOfEvent,
  avatarPhrase,
  avatarPhraseOfTick,
  avatarPoseHidesFace,
  avatarSaySeconds,
  avatarSheet,
  avatarSheetCellRect,
  avatarSheetForClip,
  avatarSheetFrame,
  avatarSheetRole,
  avatarSheetScaleAt,
  avatarSpec,
  avatarStateFrame,
  avatarStateOf,
  gesturePose,
  normalizeAvatarId,
  type AvatarCounts,
  type AvatarEvent,
  type AvatarId,
  type AvatarMark,
  type AvatarMarkFrame,
  type AvatarPose,
  type GestureFace,
  type SlimeMood,
} from "@thinnytt/shared";
import {
  CHIBI_VIEW,
  chibiPaint,
  chibiPaths,
  poseTransform,
  roundedRectPath,
  signalLuminance,
  slimeToneToken,
  tritoneTables,
  type ChibiPaint,
  type ChibiPaths,
} from "../chibiArt";
import { useChibiLife } from "../chibiLife";
import { useLang } from "../i18n";
import { prefersReducedMotion } from "../motion";
import { chibiMoodClass } from "../chibiMood";

/**
 * Where a sheet of a pack lives: a folder of the interface named after the chibi, read like its
 * other files (`chibis/<id>/<file>-<sheet>.png`).
 */
export const chibiSheetHref = (id: AvatarId, sheet: string): string => {
  const spec = avatarSpec(id);
  return `chibis/${spec.id}/${spec.pack?.file ?? "slime"}-${sheet}.png`;
};

/** Thirty frames a second while something moves, as the shell draws; nothing between. */
const FRAME_MS = 1000 / 30;

/** The phase of the mouth moves 4.2 a second: 0.14 at each of the thirty frames of the shell. */
const PHASE_PER_SECOND = 4.2;

/** A measure rounded to its hundredth: the markup of a moving face stays short. */
const hundredth = (value: number): number => Math.round(value * 100) / 100;
const n = (value: number): string => String(hundredth(value));

const AvatarContext = createContext<AvatarId>("slime");

/** Tells every chibi of the console which one the owner chose. A chibi drawn with its own `avatar` stands apart. */
export const AvatarProvider: React.FC<{ avatar: unknown; children?: ReactNode }> = ({ avatar, children }) =>
  createElement(AvatarContext.Provider, { value: normalizeAvatarId(avatar) }, children);

/**
 * What a chibi reads of a mood to know what happened around it, as the shell reads its state: a
 * mood that works counts one session at work, one that failed a session in error, one that waits
 * for the owner an approval.
 */
export function chibiCountsOf(mood: SlimeMood, listening = false): AvatarCounts {
  const asks = mood === "error" || mood === "needs_approval";
  return {
    runningCount: mood === "working" || mood === "speaking" || mood === "listening" || (listening && !asks) ? 1 : 0,
    errorCount: mood === "error" ? 1 : 0,
    pendingApprovalCount: mood === "needs_approval" ? 1 : 0,
    activeSessions: [],
  };
}

const LINE = { fill: "none", strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" } as const;

/** The face of a mood, or the face a gesture asks for, over the body. The same numbers as ThinnyChibiArtDrawFace. */
const Face: React.FC<{
  paths: ChibiPaths;
  paint: ChibiPaint;
  mood: SlimeMood;
  face: GestureFace;
  lid: number;
  blink: number;
  look: number;
  phase: number;
  hears: boolean;
}> = ({ paths, paint, mood, face, lid, blink, look, phase, hears }) => {
  // On the screen of the robot the face is drawn in ivory; elsewhere in ink.
  const robot = paths.id === "robot";
  const ink = robot ? paint.ivory : paint.ink;
  const spark = robot ? paint.ink : paint.ivory;
  const wide = face === "wide";
  const eyeWidth = wide ? 8.6 : 6.8;
  const eyeHeight = wide ? 10.6 : mood === "working" ? 6.4 : 8.2;
  const [cx, cy] = paths.centre;
  const turn = look * 3.5;
  const eyeY = cy + 4;
  const eyes = [cx - 11.5 + turn, cx + 11.5 + turn];
  // The eye is shut by the blink or by the gesture, whichever closes it more.
  const shut = Math.max(Math.min(1, Math.max(0, blink)), Math.min(1, Math.max(0, lid)));
  const open = 1 - shut;
  const line = { ...LINE, stroke: ink };

  const drawn = eyes.map((x, index) => {
    const side = index === 0 ? -1 : 1;
    // An arc the shape of a rainbow: the eye of a happy face, shut.
    if (face === "happy") {
      return <path key={index} d={`M${n(x + 4.2)} ${n(eyeY - 2)}A4.2 4.2 0 0 1 ${n(x - 4.2)} ${n(eyeY - 2)}`} {...line} />;
    }
    // An eye squeezed shut: a chevron turned outwards.
    if (face === "squint") {
      return (
        <path
          key={index}
          d={`M${n(x - side * 4)} ${n(eyeY + 3.5)}L${n(x + side * 2.6)} ${n(eyeY)}L${n(x - side * 4)} ${n(eyeY - 3.5)}`}
          {...line}
        />
      );
    }
    if (open <= 0.16) {
      return <path key={index} d={`M${n(x - 4)} ${n(eyeY)}L${n(x + 4)} ${n(eyeY)}`} {...line} />;
    }
    const height = eyeHeight * open;
    // The eyes of the robot are bars of light on its screen.
    if (robot) return <path key={index} d={roundedRectPath(x - eyeWidth / 2, eyeY - height / 2, eyeWidth, height, 2.6)} fill={ink} />;
    // In standby the upper half of the eye alone: the lid is down, the ear stays open.
    if (face === "mood" && mood === "standby" && shut <= 0) {
      return (
        <path
          key={index}
          d={`M${n(x - eyeWidth / 2)} ${n(eyeY)}A${n(eyeWidth / 2)} ${n(eyeHeight / 2)} 0 0 1 ${n(x + eyeWidth / 2)} ${n(eyeY)}Z`}
          fill={ink}
        />
      );
    }
    return (
      <g key={index}>
        <ellipse cx={hundredth(x)} cy={eyeY} rx={eyeWidth / 2} ry={hundredth(height / 2)} fill={ink} />
        {open > 0.5 && <circle cx={hundredth(x - 0.5)} cy={eyeY + 2.1} r={1.1} fill={spark} />}
      </g>
    );
  });

  const mouthX = cx + turn;
  const mouthY = cy - 9;
  const dot = robot ? paint.ivory : paint.ink;
  let mouth: ReactNode;
  if (face === "happy") {
    // An open smile.
    mouth = <path d={`M${n(mouthX - 6.5)} ${n(mouthY + 1.5)}A6.5 6.5 0 0 0 ${n(mouthX + 6.5)} ${n(mouthY + 1.5)}Z`} fill={ink} />;
  } else if (face === "wide") {
    mouth = <ellipse cx={hundredth(mouthX)} cy={mouthY} rx={4.6} ry={4.6} {...line} />;
  } else if (face === "squint") {
    mouth = <ellipse cx={hundredth(mouthX)} cy={mouthY} rx={4} ry={2.2} fill={ink} />;
  } else if (hears) {
    mouth = <ellipse cx={hundredth(mouthX)} cy={mouthY} rx={3.75} ry={2.5} fill={ink} />;
  } else if (mood === "speaking") {
    mouth = [-1, 0, 1].map((bar) => {
      const barHeight = 4 + Math.abs(Math.sin(phase * 1.9 + bar * 1.1)) * 7.5;
      return (
        <rect key={bar} x={hundredth(mouthX + bar * 5.2 - 1.3)} y={hundredth(mouthY - barHeight / 2)} width={2.6} height={hundredth(barHeight)} fill={ink} />
      );
    });
  } else if (mood === "thinking") {
    mouth = [-1, 0, 1].map((step) => {
      const lift = Math.sin(phase * 1.6 - step * 0.9) * 2;
      return <circle key={step} cx={hundredth(mouthX + step * 6)} cy={hundredth(mouthY + lift)} r={1.8} fill={ink} />;
    });
  } else if (mood === "working") {
    // A focused line, and under it the dots that say the work moves on.
    const active = Math.floor((((phase % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) / (2 * Math.PI) * 3) % 3;
    mouth = (
      <g>
        <path d={`M${n(mouthX - 5.5)} ${n(mouthY)}L${n(mouthX + 5.5)} ${n(mouthY)}`} {...line} />
        {[0, 1, 2].map((step) => (
          <circle key={step} cx={hundredth(mouthX - 7 + step * 6)} cy={hundredth(mouthY - 11.3)} r={1.4} fill={dot} fillOpacity={step === active ? 0.9 : 0.28} />
        ))}
      </g>
    );
  } else if (mood === "needs_approval") {
    mouth = <ellipse cx={hundredth(mouthX)} cy={mouthY} rx={3.5} ry={3.5} {...line} />;
  } else if (mood === "error") {
    mouth = <path d={`M${n(mouthX - 6)} ${n(mouthY - 2)}Q${n(mouthX)} ${n(mouthY + 4)} ${n(mouthX + 6)} ${n(mouthY - 2)}`} {...line} />;
  } else {
    mouth = <path d={`M${n(mouthX - 6.5)} ${n(mouthY + 1.5)}Q${n(mouthX)} ${n(mouthY - 4.5)} ${n(mouthX + 6.5)} ${n(mouthY + 1.5)}`} {...line} />;
  }

  return (
    <g>
      {drawn}
      {/* Raised brows when the owner is asked for, knit ones on a failure. */}
      {face === "mood" && mood === "needs_approval" && (
        <path
          d={`M${n(eyes[0]! - 4.5)} ${n(eyeY + 7.5)}L${n(eyes[0]! + 3.5)} ${n(eyeY + 9)}M${n(eyes[1]! - 3.5)} ${n(eyeY + 9)}L${n(eyes[1]! + 4.5)} ${n(eyeY + 7.5)}`}
          {...LINE}
          stroke={ink}
          strokeWidth={2}
        />
      )}
      {face === "mood" && mood === "error" && (
        <path
          d={`M${n(eyes[0]! - 4.5)} ${n(eyeY + 6.5)}L${n(eyes[0]! + 4)} ${n(eyeY + 9)}M${n(eyes[1]! - 4)} ${n(eyeY + 9)}L${n(eyes[1]! + 4.5)} ${n(eyeY + 6.5)}`}
          {...LINE}
          stroke={ink}
          strokeWidth={2}
        />
      )}
      {mouth}
    </g>
  );
};

/** A chibi drawn in code, stood in its pose. The drawing is turned over once, to the coordinates of the shell. */
const DrawnFigure: React.FC<{
  paths: ChibiPaths;
  paint: ChibiPaint;
  pose: AvatarPose;
  mood: SlimeMood;
  blink: number;
  phase: number;
  hears: boolean;
  ids: string;
}> = ({ paths, paint, pose, mood, blink, phase, hears, ids }) => {
  const { id } = paths;
  const robot = id === "robot";
  const ghost = id === "ghost";
  const [cx, cy] = paths.centre;
  const { baseY } = paths;
  const hasEars = id === "cat" || id === "bunny";
  const outlined = { fill: "none", stroke: paint.ink, strokeWidth: 2, strokeLinejoin: "round" } as const;
  // The lower part of the body rests in a deeper tone, over a soft edge.
  const edge = baseY + (ghost ? 14 : 9);
  return (
    <g>
      <defs>
        <clipPath id={`${ids}-body`}>
          <path d={paths.body} />
        </clipPath>
        {hasEars && (
          <clipPath id={`${ids}-crown`}>
            {paths.crown.map((part, index) => (
              <path key={index} d={part.d} transform={part.transform} />
            ))}
          </clipPath>
        )}
        <linearGradient id={`${ids}-fade`} gradientUnits="userSpaceOnUse" x1={0} y1={n(edge - 6)} x2={0} y2={n(edge + 6)}>
          <stop offset={0} style={{ stopColor: paint.shade, stopOpacity: 1 }} />
          <stop offset={1} style={{ stopColor: paint.shade, stopOpacity: 0 }} />
        </linearGradient>
      </defs>
      <g transform={poseTransform(paths, pose)}>
        {/* Behind: the tail of the cat as a line of the tone closed by ink, the cups of the robot in the shade. */}
        {paths.behind &&
          (id === "cat" ? (
            <g>
              <path d={paths.behind} fill="none" stroke={paint.ink} strokeWidth={8.5} strokeLinecap="round" />
              <path d={paths.behind} fill="none" stroke={paint.tone} strokeWidth={4.5} strokeLinecap="round" />
            </g>
          ) : (
            <path d={paths.behind} fill={paint.shade} stroke={paint.ink} strokeWidth={2} strokeLinejoin="round" />
          ))}
        {/* The crown: the ears wear the tone and the line of the head they stand on at their root. */}
        {robot && paths.lines && <path d={paths.lines} fill="none" stroke={paint.ink} strokeWidth={2.5} strokeLinecap="round" />}
        {paths.crown.length > 0 && (
          <g>
            {paths.crown.map((part, index) => (
              <path key={index} d={part.d} transform={part.transform} fill={paint.tone} />
            ))}
            {hasEars && (
              <g clipPath={`url(#${ids}-crown)`}>
                <rect x={cx - 64} y={baseY - 128} width={128} height={cy + 30 - (baseY - 128)} fill={paint.shade} />
              </g>
            )}
            {paths.crown.map((part, index) => (
              <path key={index} d={part.d} transform={part.transform} {...outlined} />
            ))}
            {paths.insets.map((part, index) => (
              <path key={index} d={part.d} transform={part.transform} fill={paint.shade} />
            ))}
          </g>
        )}
        {/* The body: its fill, the shade of its weight, one highlight, its outline. */}
        <path d={paths.body} fill={paint.tone} />
        <g clipPath={`url(#${ids}-body)`}>
          <rect x={cx - 128} y={baseY - 128} width={256} height={131} fill={paint.shade} />
          <rect x={cx - 128} y={baseY - 128} width={256} height={256} fill={`url(#${ids}-fade)`} />
        </g>
        <ellipse
          cx={0}
          cy={0}
          rx={7.5}
          ry={3}
          fill={paint.ivory}
          fillOpacity={0.26}
          transform={`translate(${n(cx - (robot ? 17 : 13))} ${n(cy + (robot ? 20 : 15))}) rotate(${n((0.35 * 180) / Math.PI)})`}
        />
        <path d={paths.body} {...outlined} />
        {/* Over the body: the feet, or the screen of the robot. */}
        {paths.over.map((d, index) =>
          robot ? (
            <path key={index} d={d} fill={paint.deep} />
          ) : (
            <path key={index} d={d} fill={paint.tone} stroke={paint.ink} strokeWidth={1.6} />
          ),
        )}
        {id === "cat" && paths.lines && (
          <g>
            <path d={paths.lines} fill="none" stroke={paint.ink} strokeWidth={1.3} strokeLinecap="round" />
            <path d={`M${n(cx - 2.6)} ${n(cy - 2.6)}L${n(cx + 2.6)} ${n(cy - 2.6)}L${n(cx)} ${n(cy - 5.2)}Z`} fill={paint.ink} />
          </g>
        )}
        {/* Seen edge-on (a turn), a body hides its face. */}
        {!avatarPoseHidesFace(pose) && (
          <Face paths={paths} paint={paint} mood={mood} face={pose.face} lid={pose.lid} blink={blink} look={pose.look} phase={phase} hears={hears} />
        )}
      </g>
    </g>
  );
};

/** Whether a pose stands a body otherwise than at rest: moved, scaled or turned. */
const stood = (pose: { dx: number; dy: number; sx: number; sy: number; rotate: number }): boolean =>
  pose.dx !== 0 || pose.dy !== 0 || pose.sx !== 1 || pose.sy !== 1 || pose.rotate !== 0;

/**
 * A chibi drawn from images: a frame of its sheet, recoloured in the tones of the mood as the shell
 * recolours it, stood in a pose when a gesture of its body plays over it. It stands outside the
 * group the page turns over, where an image lies upright.
 */
const SheetFigure: React.FC<{
  id: AvatarId;
  sheet: string;
  frame: number;
  scale: number | undefined;
  mood: SlimeMood;
  listening: boolean;
  ids: string;
  pose: AvatarPose;
}> = ({ id, sheet, frame, scale, mood, listening, ids, pose }) => {
  const entry = avatarSheet(id, sheet);
  const [cellWidth, cellHeight] = entry.cell;
  const rows = Math.ceil(entry.frames / entry.perRow);
  // A sheet is as wide as its frames: one of four frames holds four cells, not eight.
  const columns = Math.min(entry.frames, entry.perRow);
  const column = frame % entry.perRow;
  const row = Math.floor(frame / entry.perRow);
  const cell = avatarSheetCellRect(id, entry.sheet, scale);
  const token = slimeToneToken(mood, listening);
  // The weights are read again when the theme changes: a tone may wear another value on it.
  const theme = globalThis.document?.documentElement.getAttribute("data-theme") ?? "";
  const tables = useMemo(() => tritoneTables(signalLuminance(token)), [token, theme]);
  const filterId = `${ids}-tint`;
  // The pose stands the sheet about its foot, as the shell does (ThinnyChibiSheetStand), read here in the
  // coordinates of the page, where y grows downwards: a lean, a stretch, a turn, a bounce over the sheet of the mood.
  // The foot of the character in the coordinates of the page, where y grows downwards.
  const footX = AVATAR_SHEET_FOOT[0];
  const footY = 128 - AVATAR_SHEET_FOOT[1];
  const stand = stood(pose)
    ? `translate(${n(footX + pose.dx)} ${n(footY - pose.dy)}) rotate(${n(-pose.rotate)}) scale(${n(pose.sx)} ${n(pose.sy)}) translate(${n(-footX)} ${n(-footY)})`
    : undefined;
  return (
    <g transform={stand}>
      {/* Three layers weighed by the light of each pixel: the ink, the tone, the ivory. The colours are the tokens of the console. */}
      <filter
        id={filterId}
        filterUnits="userSpaceOnUse"
        x={n(column * cellWidth)}
        y={n(row * cellHeight)}
        width={cellWidth}
        height={cellHeight}
        colorInterpolationFilters="sRGB"
      >
        <feColorMatrix in="SourceGraphic" type="luminanceToAlpha" result="light" />
        <feComponentTransfer in="light" result="ink-weight">
          <feFuncA type="table" tableValues={tables.ink} />
        </feComponentTransfer>
        <feFlood style={{ floodColor: "var(--slime-ink)" }} result="ink-colour" />
        <feComposite in="ink-colour" in2="ink-weight" operator="in" result="ink-layer" />
        <feComponentTransfer in="light" result="tone-weight">
          <feFuncA type="table" tableValues={tables.tone} />
        </feComponentTransfer>
        <feFlood style={{ floodColor: `var(--${token})` }} result="tone-colour" />
        <feComposite in="tone-colour" in2="tone-weight" operator="in" result="tone-layer" />
        <feComponentTransfer in="light" result="ivory-weight">
          <feFuncA type="table" tableValues={tables.ivory} />
        </feComponentTransfer>
        <feFlood style={{ floodColor: "var(--slime-ivory)" }} result="ivory-colour" />
        <feComposite in="ivory-colour" in2="ivory-weight" operator="in" result="ivory-layer" />
        <feComposite in="ink-layer" in2="tone-layer" operator="arithmetic" k1={0} k2={1} k3={1} k4={0} result="lower" />
        <feComposite in="lower" in2="ivory-layer" operator="arithmetic" k1={0} k2={1} k3={1} k4={0} result="tinted" />
        <feComposite in="tinted" in2="SourceAlpha" operator="in" />
      </filter>
      {/* The cell stands where the shell puts it, in the coordinates of the page: the square of the
          shell counts its points from the bottom, and an image read here stands upright. Turned over
          with the figures drawn in code, it would lie on its head. */}
      <svg
        x={n(cell.x)}
        y={n(128 - cell.y - cell.height)}
        width={n(cell.width)}
        height={n(cell.height)}
        viewBox={`${n(column * cellWidth)} ${n(row * cellHeight)} ${cellWidth} ${cellHeight}`}
        preserveAspectRatio="none"
        overflow="hidden"
      >
        {/* A pack in pixel art is drawn without smoothing, as the shell draws it, so that its pixels stay square. */}
        <image
          href={chibiSheetHref(id, entry.sheet)}
          x={0}
          y={0}
          width={cellWidth * columns}
          height={cellHeight * rows}
          filter={`url(#${filterId})`}
          imageRendering={avatarSpec(id).pack?.crisp ? "pixelated" : "auto"}
        />
      </svg>
    </g>
  );
};

const IVORY = "var(--slime-ivory)";
const INK = "var(--slime-ink)";

/** The bubble of a phrase: 12 pixels of text, ivory closed by ink as the marks are, a tail that points at the head. Every number is in pixels of the page; beside the figure, the tail stands at `besideAt` pixels under the top of its frame. `most` is the width of a line over the head and `besideMost` the width of a line beside it: there the bubble starts 134 px from the left edge of the column of the sources (248 px wide) and keeps 8 px from its other edge, which leaves 106 px, 86 of words. Until 2026-12-26 the lines beside were cut at 150 like over the head, and the column cut the bubble. */
const SPEECH = { font: 12, lineHeight: 15, base: 12.2, padX: 10, padY: 6, radius: 8, tail: 6, tailHalf: 5, most: 150, besideMost: 86, gap: 2, besideAt: 14 } as const;

/** The width a character takes at 12 pixels of the type of the console, as a share of an em: an estimate, wide on purpose so that the bubble is never tight. */
const speechEm = (char: string): number => {
  if (char === " ") return 0.27;
  if ("iljtfrI.,;:'’!|()-".includes(char)) return 0.3;
  if ("mwMW".includes(char)) return 0.88;
  if ("ABCDEFGHKNPQRSTUVXYZ0123456789?&".includes(char)) return 0.66;
  return 0.56;
};

const speechWidth = (text: string): number => [...text].reduce((width, char) => width + speechEm(char), 0) * SPEECH.font;

/** The lines of a phrase in its bubble, cut at a space: a phrase is short, so it holds on two lines over the head (`most`) and on three at the most beside it (`besideMost`). */
export function speechLines(text: string, most: number = SPEECH.most): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const tried = line ? `${line} ${word}` : word;
    if (line && speechWidth(tried) > most) {
      lines.push(line);
      line = word;
    } else {
      line = tried;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** A rounded rectangle in the coordinates of the page, where y grows downwards. */
const speechBody = (x: number, y: number, width: number, height: number, radius: number): string => {
  const r = Math.min(radius, width / 2, height / 2);
  return (
    `M${n(x + r)} ${n(y)}H${n(x + width - r)}A${n(r)} ${n(r)} 0 0 1 ${n(x + width)} ${n(y + r)}` +
    `V${n(y + height - r)}A${n(r)} ${n(r)} 0 0 1 ${n(x + width - r)} ${n(y + height)}` +
    `H${n(x + r)}A${n(r)} ${n(r)} 0 0 1 ${n(x)} ${n(y + height - r)}V${n(y + r)}A${n(r)} ${n(r)} 0 0 1 ${n(x + r)} ${n(y)}Z`
  );
};

/** Where a chibi says its phrase: over its head, or beside it (to its right) where the top of the window leaves no room above. */
export type SpeechSide = "above" | "beside";

/**
 * The bubble of a phrase, centred on the chibi: over the frame of the figure, or beside it. It is
 * drawn in the square of the figure but outside the frame the console draws around it
 * (CHIBI_VIEW), which lets its overflow show, so nothing of the page is moved to make room. It is
 * the bubble of the shell (ThinnyChibiSpeech.m), in units of the figure: a pixel of the page is
 * CHIBI_VIEW.width / size of them.
 */
export const Speech: React.FC<{ text: string; size: number; leaving?: boolean; side?: SpeechSide }> = ({
  text,
  size,
  leaving = false,
  side = "above",
}) => {
  const beside = side === "beside";
  const lines = speechLines(text, beside ? SPEECH.besideMost : SPEECH.most);
  const unit = CHIBI_VIEW.width / size;
  // Every measure is taken in pixels of the page, from the corner of the frame, then carried to the figure.
  const at = (x: number, y: number): readonly [number, number] => [CHIBI_VIEW.x + x * unit, CHIBI_VIEW.y + y * unit];
  const path = (points: readonly (readonly [number, number])[], close: boolean): string =>
    points.map(([x, y], index) => `${index === 0 ? "M" : "L"}${n(x)} ${n(y)}`).join("") + (close ? "Z" : "");
  const width = Math.max(...lines.map(speechWidth)) + 2 * SPEECH.padX;
  const height = lines.length * SPEECH.lineHeight + 2 * SPEECH.padY;
  // The figure stands on the middle of its square (64), which the frame around it does not share.
  const centre = (64 - CHIBI_VIEW.x) / unit;
  // The tail reaches six pixels from the tip to the outer edge of the outline of the body: `reach`
  // from the tip to the middle of that outline. The tail is rooted across the outline (its fill
  // spans it) and the outline is drawn first: nothing crosses its root.
  const reach = SPEECH.tail + 0.5;
  const tip = beside ? at(size + SPEECH.gap, SPEECH.besideAt) : at(centre, -SPEECH.gap);
  const left = beside ? size + SPEECH.gap + reach : centre - width / 2;
  // Beside, the bubble is centred on its tail as high as two lines: a third goes on under them,
  // and the bubble still holds in the height of the row.
  const top = beside ? SPEECH.besideAt - Math.min(height, 2 * SPEECH.lineHeight + 2 * SPEECH.padY) / 2 : -SPEECH.gap - reach - height;
  const bottom = top + height;
  const rootA = beside ? at(left + 0.5, SPEECH.besideAt - SPEECH.tailHalf) : at(centre - SPEECH.tailHalf, bottom - 0.5);
  const rootB = beside ? at(left + 0.5, SPEECH.besideAt + SPEECH.tailHalf) : at(centre + SPEECH.tailHalf, bottom - 0.5);
  const corner = at(left, top);
  const body = speechBody(corner[0], corner[1], width * unit, height * unit, SPEECH.radius * unit);
  const textX = beside ? at(left + SPEECH.padX, 0)[0] : at(centre, 0)[0];
  const textY = (index: number): number => at(0, top + SPEECH.padY + SPEECH.base + index * SPEECH.lineHeight)[1];
  return (
    <g className={`chibi-speech${leaving ? " is-leaving" : ""}`} data-chibi-speech={text}>
      <path d={body} fill={IVORY} />
      <path d={body} fill="none" stroke={INK} strokeWidth={n(unit)} />
      <path d={path([rootA, tip, rootB], true)} fill={IVORY} />
      <path d={path([rootA, tip, rootB], false)} fill="none" stroke={INK} strokeWidth={n(unit)} strokeLinejoin="round" />
      <text x={n(textX)} fill={INK} fontSize={n(SPEECH.font * unit)} fontWeight={500} textAnchor={beside ? "start" : "middle"}>
        {lines.map((line, index) => (
          <tspan key={line} x={n(textX)} y={n(textY(index))}>
            {line}
          </tspan>
        ))}
      </text>
    </g>
  );
};

/** A point of the bubble, at an angle in degrees counted from its centre, y up. */
const onBubble = (x: number, y: number, degrees: number): [number, number] => {
  const radians = (degrees * Math.PI) / 180;
  return [x + AVATAR_MARK.bubble.rx * Math.cos(radians), y + AVATAR_MARK.bubble.ry * Math.sin(radians)];
};

/** A Z of sleep, as three strokes: the top bar, the slant, the bottom bar. */
const letterZ = (x: number, y: number, size: number): string => {
  const half = (size * AVATAR_MARK.sleep.width) / 2;
  return `M${n(x - half)} ${n(y + size / 2)}L${n(x + half)} ${n(y + size / 2)}L${n(x - half)} ${n(y - size / 2)}L${n(x + half)} ${n(y - size / 2)}`;
};

const STROKE = { fill: "none", strokeLinecap: "round", strokeLinejoin: "round" } as const;

/**
 * What a chibi drawn from images wears over its sprite to say its state, on the upper right of its
 * head: a bubble of ivory closed by ink, with the trailing circles of a thought or the tail of a
 * word, and what it holds; or the letters of sleep, each on a halo of ivory. The same drawing as
 * ThinnyChibiDrawMark of the shell.
 */
export const Mark: React.FC<{ mark: AvatarMark; frame: AvatarMarkFrame; anchor: readonly [number, number] }> = ({ mark, frame, anchor }) => {
  if (mark === "none" || !frame.shown) return null;
  const [x, bottom] = anchor;
  const y = bottom + frame.lift;
  const { bubble, tail, trail } = AVATAR_MARK;
  const edge = { fill: IVORY, stroke: INK, strokeWidth: bubble.stroke, strokeLinejoin: "round" } as const;
  if (mark === "sleep") {
    return (
      <g data-mark="sleep">
        {frame.letters.map(
          (letter, index) =>
            letter.alpha > 0.01 && (
              <g key={index} opacity={n(letter.alpha)}>
                {/* A halo of ivory under the letter: it reads on a surface of any theme. */}
                <path d={letterZ(x + letter.x, bottom + letter.y, letter.size)} {...STROKE} stroke={IVORY} strokeWidth={n(letter.size * AVATAR_MARK.sleep.stroke + 2.4)} />
                <path d={letterZ(x + letter.x, bottom + letter.y, letter.size)} {...STROKE} stroke={INK} strokeWidth={n(letter.size * AVATAR_MARK.sleep.stroke)} />
              </g>
            ),
        )}
      </g>
    );
  }
  // The bubble and the tail of a word are one outline: from one side of the tail, round the bubble, to its tip.
  const [fromX, fromY] = onBubble(x, y, tail.from);
  const [toX, toY] = onBubble(x, y, tail.to);
  const [tipX, tipY] = tail.tip;
  const { ask, error } = AVATAR_MARK;
  const [arcX, arcY, arcRadius] = ask.arc;
  return (
    <g data-mark={mark}>
      {mark === "think" ? (
        <>
          <ellipse cx={hundredth(x)} cy={hundredth(y)} rx={bubble.rx} ry={bubble.ry} {...edge} />
          {/* The circles that trail from a thought towards the head. */}
          {trail.map((seat, index) => (
            <circle key={index} cx={hundredth(x + seat.x)} cy={hundredth(y + seat.y)} r={seat.r} {...edge} strokeWidth={AVATAR_MARK.trailStroke} />
          ))}
        </>
      ) : (
        <path d={`M${n(fromX)} ${n(fromY)}A${n(bubble.rx)} ${n(bubble.ry)} 0 1 1 ${n(toX)} ${n(toY)}L${n(x + tipX)} ${n(y + tipY)}Z`} {...edge} />
      )}
      {mark === "think" &&
        frame.dots.map((dot, index) => (
          <circle key={index} cx={hundredth(x + (index - 1) * AVATAR_MARK.dots.span)} cy={hundredth(y)} r={AVATAR_MARK.dots.radius} fill={INK} opacity={n(dot)} />
        ))}
      {mark === "speak" &&
        frame.bars.map((height, index) => (
          <rect
            key={index}
            x={hundredth(x + (index - 1) * AVATAR_MARK.bars.span - AVATAR_MARK.bars.width / 2)}
            y={hundredth(y - height / 2)}
            width={AVATAR_MARK.bars.width}
            height={n(height)}
            rx={1.2}
            fill={INK}
          />
        ))}
      {mark === "ask" && (
        <>
          {/* The hook: an arc over the top and down the right side, curling back to the stem. */}
          <path
            d={`M${n(x + arcX + arcRadius * Math.cos((ask.from * Math.PI) / 180))} ${n(y + arcY + arcRadius * Math.sin((ask.from * Math.PI) / 180))}A${n(arcRadius)} ${n(arcRadius)} 0 1 0 ${n(x + arcX + arcRadius * Math.cos((ask.to * Math.PI) / 180))} ${n(y + arcY + arcRadius * Math.sin((ask.to * Math.PI) / 180))}L${n(x + ask.stem[0])} ${n(y + ask.stem[1])}`}
            {...STROKE}
            stroke={INK}
            strokeWidth={ask.stroke}
          />
          <circle cx={hundredth(x + ask.dot[0])} cy={hundredth(y + ask.dot[1])} r={ask.radius} fill={INK} />
        </>
      )}
      {mark === "error" && (
        <>
          <path d={`M${n(x + error.stem[0][0])} ${n(y + error.stem[0][1])}L${n(x + error.stem[1][0])} ${n(y + error.stem[1][1])}`} {...STROKE} stroke={INK} strokeWidth={error.stroke} />
          <circle cx={hundredth(x + error.dot[0])} cy={hundredth(y + error.dot[1])} r={error.radius} fill={INK} />
        </>
      )}
    </g>
  );
};

export interface ChibiProps {
  mood: SlimeMood;
  /** The microphone hears the owner: the mouth opens. */
  listening?: boolean;
  /** The chibi drawn; the one chosen in the settings when omitted. */
  avatar?: AvatarId;
  /** The width in pixels; the height follows the figure. */
  size?: number;
  className?: string;
  /** Names the figure for a reader of the screen; without it the figure is decorative. */
  label?: string;
  /**
   * A chibi that answers what happens around it and lives at rest (the brand, the band of the
   * assistant, the welcome). Off for a chibi that only fills an empty state.
   */
  live?: boolean;
  /**
   * Where its phrase is said: over its head, or beside it for a chibi set under the top of the
   * window, where nothing has room above.
   */
  sayWhere?: SpeechSide;
  /** Plays this clip when `play` changes, and nothing on its own: the preview of the settings. */
  clip?: string | null;
  play?: number;
  onClipEnd?: () => void;
}

interface Playing {
  clip: string;
  startedAt: number;
}

/** What a chibi shows for one frame. */
export interface ChibiFrame {
  pose: AvatarPose;
  /** The phase of the mouths that move, in the unit of the shell. */
  phase: number;
  /** How much wider the body is at this frame: it breathes while it works. */
  breathe: number;
  /** A chibi drawn from images: the sheet it shows, the frame of that sheet, and its scale. */
  sheet: string;
  frame: number;
  scale: number | undefined;
  /** What is drawn over the figure to say its state, and how many seconds into the mood (-1: whole and still). */
  mark: AvatarMark;
  markAt: number;
}

const REST_FRAME: ChibiFrame = { pose: AVATAR_REST_POSE, phase: 0, breathe: 0, sheet: "idle", frame: 0, scale: undefined, mark: "none", markAt: -1 };

/**
 * What a chibi shows at a moment. A chibi drawn from images plays the sheet of its mood from the
 * moment the mood began (`since`, on the clock of `now`), looping, playing again or holding its
 * last frame as its state says, and taking the size of that sheet from `from`, the size shown
 * just before; while a clip plays, it shows the clip, its sheet taking its size the same way, or,
 * for a gesture of its body, its sheet of the mood stood in the pose of the gesture. A chibi drawn
 * in code shows the frame of its clip, the breath of a body that works, and still otherwise. Under
 * Reduce Motion nothing moves: the first frame of rest, the last of the end in standby, the marks
 * whole. A function of the moment, so a test and a sheet of samples can read any frame.
 */
export function chibiFrameOf(id: AvatarId, mood: SlimeMood, playing: Playing | null, now: number, reduced: boolean, since = now, from?: number): ChibiFrame {
  const spec = avatarSpec(id);
  const phase = ((now % 1_000_000) / 1000) * PHASE_PER_SECOND;
  const busy = mood === "working" || mood === "thinking" || mood === "speaking";
  const mark = avatarMarkOf(id, mood);
  if (playing) {
    const seconds = avatarClipSeconds(id, playing.clip);
    const elapsed = (now - playing.startedAt) / 1000;
    if (elapsed < seconds) {
      if (!spec.sheets) return { ...REST_FRAME, phase, pose: gesturePose(playing.clip, elapsed) };
      const sheet = avatarSheetForClip(id, playing.clip);
      // A gesture of its body plays over the sheet of its mood: that sheet goes on playing under the pose.
      if (!sheet) return { ...chibiFrameOf(id, mood, null, now, reduced, since, from), pose: gesturePose(playing.clip, elapsed) };
      return { ...REST_FRAME, phase, sheet, scale: avatarSheetScaleAt(id, sheet, elapsed, from), frame: avatarSheetFrame(id, sheet, elapsed, false) };
    }
  }
  const into = Math.max(0, (now - since) / 1000);
  if (spec.sheets) {
    if (reduced) {
      // Under Reduce Motion the pack rests on a frame: the puddle of its end in standby, its rest otherwise.
      if (mood !== "standby") return { ...REST_FRAME, mark, markAt: -1 };
      const end = avatarSheetRole(id, "end");
      return { ...REST_FRAME, mark, markAt: -1, sheet: end, frame: avatarSheet(id, end).frames - 1 };
    }
    const state = avatarStateFrame(id, mood, since, now, from);
    return { ...REST_FRAME, phase, sheet: state.sheet, frame: state.frame, scale: state.scale, mark, markAt: into };
  }
  return { ...REST_FRAME, phase, breathe: busy && !reduced ? Math.sin(phase) * 1.6 : 0, mark, markAt: reduced ? -1 : into };
}

/**
 * Whether a clip of a chibi drawn from images is the first run of the sheet of a mood: the sheet of
 * a work is that of its hop, of a failure that of its hurt, of standby that of its sleep. The mood
 * goes on playing it when the clip ends, instead of starting it again. The same rule as the shell
 * (SlimeCanvasView, clipEndedAt).
 */
export const clipLeadsMood = (id: AvatarId, clip: string, mood: SlimeMood): boolean => {
  const sheet = avatarSheetForClip(id, clip);
  return sheet !== "" && sheet === avatarSheetRole(id, avatarStateOf(mood).sheet);
};

/** What tells two frames of a chibi drawn from images apart: the page is not drawn again while it holds. */
const frameKey = (frame: ChibiFrame): string => {
  // A gesture of the body moves the sheet at every frame: nothing holds then.
  if (stood(frame.pose)) return `pose|${[frame.pose.dx, frame.pose.dy, frame.pose.sx, frame.pose.sy, frame.pose.rotate].map(n).join(",")}`;
  if (frame.mark === "none") return `${frame.sheet}|${frame.frame}|${n(frame.scale ?? 0)}`;
  const mark = avatarMarkFrame(frame.mark, frame.markAt);
  return [
    frame.sheet,
    frame.frame,
    n(frame.scale ?? 0),
    mark.shown ? 1 : 0,
    n(mark.lift),
    mark.dots.map(n).join(","),
    mark.bars.map(n).join(","),
    mark.letters.map((letter) => n(letter.alpha)).join(","),
  ].join("|");
};

export interface ChibiStillProps {
  avatar: AvatarId;
  mood: SlimeMood;
  listening?: boolean;
  /** The frame to draw; the rest by default. */
  frame?: ChibiFrame;
  /** 0 for an open eye, 1 for a shut one. */
  blink?: number;
  size?: number;
  className?: string;
  /** Names the figure for a reader of the screen; without it the figure is decorative. */
  label?: string;
  /** The clip being shown, told to what reads the page. */
  clip?: string | null;
  /** The phrase being said, over the head of the figure or beside it; none while it keeps quiet. */
  say?: string | null;
  /** The phrase is on its way out: it fades and leaves. */
  sayLeaving?: boolean;
  /** Over the head of the figure, or beside it. */
  saySide?: SpeechSide;
}

/** A chibi for one frame, given in advance: what Chibi draws once it knows what to show. */
export const ChibiStill: React.FC<ChibiStillProps> = ({
  avatar,
  mood,
  listening = false,
  frame = REST_FRAME,
  blink = 0,
  size = 44,
  className,
  label,
  clip,
  say = null,
  sayLeaving = false,
  saySide = "above",
}) => {
  const id = normalizeAvatarId(avatar);
  // The clips of the drawing and the filter of a sheet are its own: two chibis in a page never share one.
  const ids = `chibi${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const paint = chibiPaint(mood, listening);
  const paths = avatarSpec(id).sheets ? null : chibiPaths(id, frame.breathe, frame.pose.sway);
  return (
    <svg
      className={`chibi ${chibiMoodClass(mood, listening)}${say ? " is-speaking" : ""}${className ? ` ${className}` : ""}`}
      data-chibi={id}
      data-clip={clip ?? undefined}
      viewBox={`${CHIBI_VIEW.x} ${CHIBI_VIEW.y} ${CHIBI_VIEW.width} ${CHIBI_VIEW.height}`}
      width={size}
      height={(size * CHIBI_VIEW.height) / CHIBI_VIEW.width}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : "true"}
      focusable="false"
      overflow="visible"
    >
      {paths ? (
        <g transform="translate(0 128) scale(1 -1)">
          <DrawnFigure paths={paths} paint={paint} pose={frame.pose} mood={mood} blink={blink} phase={frame.phase} hears={listening} ids={ids} />
        </g>
      ) : (
        <SheetFigure id={id} sheet={frame.sheet} frame={frame.frame} scale={frame.scale} mood={mood} listening={listening} ids={ids} pose={frame.pose} />
      )}
      {/* Over the figure, in the turned-over square: what says its state when its face cannot. */}
      <g transform="translate(0 128) scale(1 -1)">
        <Mark mark={frame.mark} frame={avatarMarkFrame(frame.mark, frame.markAt)} anchor={avatarMarkAnchor(id)} />
      </g>
      {/* Over its head or beside it, outside the frame: what it says. */}
      {say ? <Speech text={say} size={size} leaving={sayLeaving} side={saySide} /> : null}
    </svg>
  );
};

const nowMs = (): number => globalThis.window?.performance.now() ?? 0;

/**
 * The chibi in the window: the character the owner chose, wearing the tone of its mood and the
 * face that goes with it, as the chibi of the desktop (SlimeCanvasView). A live chibi answers
 * what happens around it with a clip and a phrase, blinks, plays a gesture of its own from time
 * to time at rest, at work or in thought, and says a phrase of its own in a bubble over its head,
 * on the clock of every chibi of the console. Each clip is a line of moves of 200 ms at the most
 * that starts and ends at rest. Under Reduce Motion nothing moves; a phrase still comes.
 */
export const Chibi: React.FC<ChibiProps> = ({
  mood,
  listening = false,
  avatar,
  size = 44,
  className,
  label,
  live = false,
  sayWhere = "above",
  clip,
  play = 0,
  onClipEnd,
}) => {
  const chosen = useContext(AvatarContext);
  return (
    <ChibiDrawing
      mood={mood}
      listening={listening}
      id={normalizeAvatarId(avatar ?? chosen)}
      size={size}
      className={className}
      label={label}
      live={live}
      sayWhere={sayWhere}
      clip={clip}
      play={play}
      onClipEnd={onClipEnd}
    />
  );
};

const ChibiDrawing: React.FC<Omit<ChibiProps, "avatar"> & { id: AvatarId }> = ({
  mood,
  listening = false,
  id,
  size = 44,
  className,
  label,
  live = false,
  sayWhere = "above",
  clip,
  play = 0,
  onClipEnd,
}) => {
  const spec = avatarSpec(id);
  const reduced = prefersReducedMotion();
  // A chibi told what to play reads nothing around it: no event, no clip of its own. It blinks with
  // the others all the same, so that the preview of the settings looks alive.
  const controlled = clip !== undefined;
  const lives = live && !controlled;
  const life = useChibiLife(lives || controlled);
  const lang = useLang();
  const [now, setNow] = useState(nowMs);
  const [playing, setPlaying] = useState<Playing | null>(null);
  const [blinkAt, setBlinkAt] = useState<number | null>(null);
  // The phrase being said, when it began, and whether it is on its way out.
  const [saying, setSaying] = useState<{ text: string; at: number } | null>(null);
  const [sayLeaving, setSayLeaving] = useState(false);
  const before = useRef<{ mood: SlimeMood; listening: boolean; avatar: AvatarId } | null>(null);
  const playingRef = useRef<Playing | null>(null);
  playingRef.current = playing;
  const lastIdle = useRef<string | null>(null);
  const seenIdle = useRef<number | null>(null);
  const seenBlink = useRef<number | null>(null);
  // The calls of the clock of the phrases already heard: a chibi shown late does not speak on appearing.
  const seenSay = useRef<number>(life.sayTick);
  const lastSaid = useRef<string | null>(null);
  const lastEventSay = useRef<number>(Number.NEGATIVE_INFINITY);
  // The callbacks are read through a ref: a new function from the parent never plays a clip again.
  const ended = useRef(onClipEnd);
  ended.current = onClipEnd;

  // A clip asked from outside: the preview of the settings. The token of play alone starts it
  // again, so the same clip can be asked twice in a row.
  useEffect(() => {
    if (!controlled || clip === null) return;
    if (reduced) {
      ended.current?.();
      return;
    }
    setPlaying({ clip, startedAt: nowMs() });
  }, [play, controlled, clip, reduced]);

  // What happened around it: work that starts or ends, a failure, a decision asked of the owner, the microphone
  // that opens. It answers with a clip, and says what happened: two phrases that answer an event are never nearer
  // than AVATAR_SAY_EVENT_LEAST, so that many sessions do not make a chatterbox. As the shell does (reactTo).
  useEffect(() => {
    const previous = before.current;
    before.current = { mood, listening, avatar: id };
    if (!lives || !previous) return;
    let asked: string | null = null;
    let event: AvatarEvent | null = null;
    if (listening && !previous.listening) {
      asked = spec.events.listening;
      event = "listening";
    } else if (previous.avatar !== id) {
      asked = spec.clips.includes("turn") ? "turn" : spec.clips.includes("rest") ? "rest" : null;
    } else {
      event = avatarEventBetween(chibiCountsOf(previous.mood, previous.listening), chibiCountsOf(mood, listening));
      if (event) asked = spec.events[event];
    }
    if (asked && !reduced) setPlaying({ clip: asked, startedAt: nowMs() });
    const at = nowMs();
    if (event && at - lastEventSay.current >= AVATAR_SAY_EVENT_LEAST * 1000) {
      lastEventSay.current = at;
      const text = avatarPhrase(avatarOccasionOfEvent(event), lang, lastSaid.current);
      lastSaid.current = text;
      setSayLeaving(false);
      setSaying({ text, at });
    }
  }, [mood, listening, id, lives, reduced, spec, lang]);

  // Left alone, at rest, at work or in thought, it plays a gesture of its own when the clock of the console calls
  // for one: every one of its gestures at rest; while it works or thinks, those that are no sheet.
  useEffect(() => {
    if (!lives || life.idleAt === null || seenIdle.current === life.idleAt) return;
    seenIdle.current = life.idleAt;
    if (reduced || playingRef.current !== null || listening) return;
    const idle = avatarFidgetClip(id, mood, lastIdle.current);
    if (!idle) return;
    lastIdle.current = idle;
    setPlaying({ clip: idle, startedAt: life.idleAt });
  }, [life, mood, listening, id, reduced, lives]);

  // It says a phrase of its own when the clock of the console calls for one, in the mood it is in: the same phrase
  // in every place it is shown, never the same twice running, and in standby on every fourth call only.
  useEffect(() => {
    if (!lives || life.sayAt === null || seenSay.current === life.sayTick) return;
    seenSay.current = life.sayTick;
    const occasion = avatarOccasionOf(mood);
    if (!occasion || (mood === "standby" && life.sayTick % AVATAR_SAY_SLEEP_EVERY !== 0)) return;
    const text = avatarPhraseOfTick(occasion, lang, life.sayTick);
    lastSaid.current = text;
    setSayLeaving(false);
    setSaying({ text, at: life.sayAt });
  }, [life, mood, lang, lives]);

  // The phrase leaves when it is said: it fades over its last 150 ms, then is gone.
  const saySeconds = saying ? avatarSaySeconds(saying.text) : 0;
  useEffect(() => {
    if (!saying) return;
    const view = globalThis.window;
    if (!view) return;
    const fade = reduced ? 0 : 150;
    const left = saying.at + saySeconds * 1000 - nowMs();
    const go = view.setTimeout(() => setSaying(null), Math.max(0, left));
    const leave = fade > 0 ? view.setTimeout(() => setSayLeaving(true), Math.max(0, left - fade)) : 0;
    return () => {
      view.clearTimeout(go);
      view.clearTimeout(leave);
    };
  }, [saying, saySeconds, reduced]);

  // The eyes close and open again with every chibi of the console.
  useEffect(() => {
    if (life.blinkAt === null || seenBlink.current === life.blinkAt) return;
    seenBlink.current = life.blinkAt;
    if (!reduced) setBlinkAt(life.blinkAt);
  }, [life, reduced]);

  const clipSeconds = playing ? avatarClipSeconds(id, playing.clip) : 0;
  const clipElapsed = playing ? (now - playing.startedAt) / 1000 : 0;
  const clipRunning = playing !== null && clipElapsed < clipSeconds;
  const blinkRunning = blinkAt !== null && now - blinkAt < AVATAR_BLINK_SECONDS * 1000;
  const busy = mood === "working" || mood === "thinking" || mood === "speaking";
  const shown = clipRunning ? playing : null;
  // The sheet of a mood starts from its first frame when the mood begins, or when a clip ends if that
  // is later, at the size shown just before: a chibi never passes from one sheet or one size to another at once.
  // A clip of the sheet of the mood is the first run of that sheet: the mood goes on playing it when
  // the clip ends, and the clock of the mood is that of the clip.
  const scaleShown = useRef<number | undefined>(undefined);
  const led = useRef(false);
  const start = useRef<{ mood: SlimeMood; at: number; from: number | undefined; clip: boolean }>({ mood, at: nowMs(), from: undefined, clip: false });
  if (shown) led.current = clipLeadsMood(id, shown.clip, mood);
  if (start.current.clip && !shown) {
    if (led.current) start.current.clip = false;
    else start.current = { mood, at: nowMs(), from: scaleShown.current, clip: false };
  }
  if (start.current.mood !== mood) start.current = { mood, at: nowMs(), from: scaleShown.current, clip: shown !== null };
  start.current.clip = shown !== null;
  // What the loop of frames reads between two draws.
  const context = useRef({ mood, playing: shown, key: "" });
  context.current.mood = mood;
  context.current.playing = shown;
  // A chibi drawn from images always moves: its sheet loops, plays again, or its mark moves. The letters of sleep move too.
  const steps = spec.sheets || avatarMarkOf(id, mood) !== "none";
  const animating = !reduced && (clipRunning || blinkRunning || busy || steps);
  // A loop of frames, open only while something moves: a clip, a blink, a mouth, the sheet of a pack.
  useEffect(() => {
    if (!animating) return;
    const view = globalThis.window;
    if (!view) return;
    let frame = 0;
    let painted = 0;
    const tick = (time: number) => {
      frame = view.requestAnimationFrame(tick);
      if (time - painted < FRAME_MS) return;
      painted = time;
        // The page is not drawn again while the picture holds: a sheet shows a new image at its own rate, a mark moves in steps.
        // A blink has no part in that picture: it is drawn while it runs.
        if (spec.sheets || (avatarMarkOf(id, mood) !== "none" && !blinkRunning)) {
          const { at, from } = start.current;
          const key = frameKey(chibiFrameOf(id, context.current.mood, context.current.playing, time, false, at, from));
          if (key === context.current.key) return;
          context.current.key = key;
        }
        setNow(time);
      };
      frame = view.requestAnimationFrame(tick);
      return () => view.cancelAnimationFrame(frame);
    }, [animating, id, spec.sheets, mood]);

  // The end of a clip and of a blink end their state, so the figure rests.
  useEffect(() => {
    if (playing && !clipRunning) {
      setPlaying(null);
      if (controlled) ended.current?.();
    }
    if (blinkAt !== null && !blinkRunning) setBlinkAt(null);
  }, [clipRunning, blinkRunning, playing, blinkAt, controlled]);

  // The lids close and open again over one blink.
  const blink = blinkRunning && blinkAt !== null ? Math.sin(Math.min(1, Math.max(0, (now - blinkAt) / (AVATAR_BLINK_SECONDS * 1000))) * Math.PI) : 0;
  const frame = chibiFrameOf(id, mood, shown, now, reduced, start.current.at, start.current.from);
  scaleShown.current = frame.scale;
  context.current.key = frameKey(frame);

  return (
    <ChibiStill
      avatar={id}
      mood={mood}
      listening={listening}
      frame={frame}
      blink={blink}
      size={size}
      className={className}
      label={label}
      clip={clipRunning ? playing?.clip : null}
      say={saying?.text ?? null}
      sayLeaving={sayLeaving}
      saySide={sayWhere}
    />
  );
};
