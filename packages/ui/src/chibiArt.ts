import type { AvatarId, DrawnAvatarId, SlimeMood } from "@thinnytt/shared";

/**
 * The figures of the console, as paths for an SVG: the same chibis the shell draws in Core
 * Graphics (ThinnyChibiArt.m), with the same numbers. The shell counts its points in a square of
 * 128 from its bottom left corner; the SVG of the console turns its drawing over once
 * (`translate(0, 128) scale(1, -1)`), so every coordinate here is the coordinate of the shell.
 *
 * The rule of both is that the transform written last is applied first: a part turned about a
 * point is written `translate`, `rotate`, `translate` back, and it moves to its pivot, turns and
 * comes back.
 */

export type Point = readonly [number, number];

/** The frame the console draws around a figure: the width and height of the square it keeps. */
export const CHIBI_VIEW = { x: 24, y: 14, width: 88, height: 84 } as const;

/** What a figure is painted with. The tones are tokens of the console, so the figure follows the theme. */
export interface ChibiPaint {
  /** The tone of its mood. */
  tone: string;
  /** The same, 14% darker: the weight of a body, the inside of an ear. */
  shade: string;
  /** Darker still: the screen of the robot. */
  deep: string;
  ink: string;
  ivory: string;
}

export interface ChibiPart {
  d: string;
  /** The transform that stands the part on the body. */
  transform?: string;
}

/** The paths of a chibi drawn in code, for one frame. */
export interface ChibiPaths {
  id: DrawnAvatarId;
  /** The outline of the body. */
  body: string;
  /** What stands on the body: the ears, the antenna ball of the robot. */
  crown: ReadonlyArray<ChibiPart>;
  /** What is painted inside the crown. */
  insets: ReadonlyArray<ChibiPart>;
  /** What is drawn behind the body: the tail of the cat, the cups of the robot. */
  behind: string | null;
  /** Lines in ink: the whiskers of the cat, the stem of the antenna. */
  lines: string | null;
  /** What is drawn over the body: the feet, the screen of the robot. */
  over: ReadonlyArray<string>;
  /** The line the body stands on. */
  baseY: number;
  centre: Point;
}

const n = (value: number): string => String(Math.round(value * 100) / 100);
const at = (point: Point): string => `${n(point[0])} ${n(point[1])}`;

function lerp(from: Point, to: Point, t: number): Point {
  return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
}

/** A turn about a pivot, as a function of a point. */
function turnAbout(pivot: Point, degrees: number): (point: Point) => Point {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return ([x, y]) => {
    const dx = x - pivot[0];
    const dy = y - pivot[1];
    return [pivot[0] + dx * cos - dy * sin, pivot[1] + dx * sin + dy * cos];
  };
}

/** The drop: the body of the Slime, and of the cat and the bunny in other proportions. */
function drop(centre: Point, rx: number, ry: number, top: number): { d: string; baseY: number } {
  const baseY = centre[1] - ry + 2;
  const topY = centre[1] + top;
  const cx = centre[0];
  return {
    baseY,
    d:
      `M${at([cx - rx * 0.72, baseY])}` +
      `C${at([cx - rx * 1.06, baseY + ry * 0.22])} ${at([cx - rx * 0.96, topY - ry * 0.12])} ${at([cx, topY])}` +
      `C${at([cx + rx * 0.96, topY - ry * 0.12])} ${at([cx + rx * 1.06, baseY + ry * 0.22])} ${at([cx + rx * 0.72, baseY])}` +
      `C${at([cx + rx * 0.34, baseY - 5.5])} ${at([cx - rx * 0.34, baseY - 5.5])} ${at([cx - rx * 0.72, baseY])}Z`,
  };
}

/** An ellipse from the rect it is inscribed in. */
export function ellipsePath(x: number, y: number, width: number, height: number): string {
  const rx = width / 2;
  const ry = height / 2;
  const left = n(x);
  const right = n(x + width);
  const middle = n(y + ry);
  return `M${left} ${middle}A${n(rx)} ${n(ry)} 0 1 1 ${right} ${middle}A${n(rx)} ${n(ry)} 0 1 1 ${left} ${middle}Z`;
}

/** A rounded rect, by its corner radius. */
export function roundedRectPath(x: number, y: number, width: number, height: number, radius: number): string {
  const r = Math.min(radius, width / 2, height / 2);
  const left = n(x);
  const right = n(x + width);
  const bottom = n(y);
  const top = n(y + height);
  const inner = n(r);
  return (
    `M${n(x + r)} ${bottom}L${n(x + width - r)} ${bottom}A${inner} ${inner} 0 0 1 ${right} ${n(y + r)}` +
    `L${right} ${n(y + height - r)}A${inner} ${inner} 0 0 1 ${n(x + width - r)} ${top}` +
    `L${n(x + r)} ${top}A${inner} ${inner} 0 0 1 ${left} ${n(y + height - r)}` +
    `L${left} ${n(y + r)}A${inner} ${inner} 0 0 1 ${n(x + r)} ${bottom}Z`
  );
}

/** An ear with a rounded tip, from its outer corner on the head to its inner one. */
function ear(outer: Point, tip: Point, inner: Point): string {
  const a = lerp(outer, tip, 0.8);
  const b = lerp(inner, tip, 0.8);
  return `M${at(outer)}L${at(a)}Q${at(tip)} ${at(b)}L${at(inner)}Z`;
}

/** The ears of a cat, turned by the sway about the root of each ear: the outer corner, the tip and the inner corner. */
function catEarPoints(centre: Point, sway: number): Point[][] {
  return ([-1, 1] as const).map((side) => {
    const outer: Point = [centre[0] + side * 15, centre[1] + 26.5];
    const tip: Point = [centre[0] + side * 9, centre[1] + 44];
    const inner: Point = [centre[0] + side * 4, centre[1] + 29.8];
    const root: Point = [(outer[0] + inner[0]) / 2, (outer[1] + inner[1]) / 2];
    const lean = turnAbout(root, side * sway * 9);
    return [outer, tip, inner].map(lean);
  });
}

function catEars(centre: Point, sway: number): string {
  return catEarPoints(centre, sway).map(([outer, tip, inner]) => ear(outer, tip, inner)).join("");
}

/** The inside of the ears of a cat: the same ear, smaller, towards its root. */
function catInnerEars(centre: Point, sway: number): string {
  return catEarPoints(centre, sway)
    .map(([outer, tip, inner]) => {
      const heart: Point = [(outer[0] + tip[0] + inner[0]) / 3, (outer[1] + tip[1] + inner[1]) / 3 - 1.5];
      return ear(lerp(heart, outer, 0.5), lerp(heart, tip, 0.42), lerp(heart, inner, 0.5));
    })
    .join("");
}

/** A long ear of a bunny: a capsule turned about its root, outwards and with the sway, set on the head. */
function bunnyEars(centre: Point, sway: number, capsule: { x: number; y: number; width: number; height: number }): ChibiPart[] {
  return ([-1, 1] as const).map((side) => ({
    d: roundedRectPath(capsule.x, capsule.y, capsule.width, capsule.height, capsule.width / 2),
    transform: `translate(${n(centre[0] + side * 6.5)} ${n(centre[1] + 16)}) rotate(${n(side * (-8 + sway * 14))})`,
  }));
}

/** The robot: a rounded case that stands on its base. */
function robotCase(centre: Point, breathe: number): { x: number; y: number; width: number; height: number } {
  const width = 56 + breathe * 0.8;
  const height = 56 - breathe * 0.4;
  return { x: centre[0] - width / 2, y: centre[1] - 28, width, height };
}

/** The ghost: a dome that falls straight to a hem of four waves, whose depth turns with the sway. */
function ghostPath(centre: Point, breathe: number, sway: number): string {
  const rx = 32 + breathe * 0.45;
  const shoulder = centre[1] + 1;
  const top = centre[1] + 31 - breathe * 0.25;
  const hemY = centre[1] - 25;
  const k = 0.5523;
  const cx = centre[0];
  let d =
    `M${at([cx - rx, hemY])}L${at([cx - rx, shoulder])}` +
    `C${at([cx - rx, shoulder + (top - shoulder) * k])} ${at([cx - rx * k, top])} ${at([cx, top])}` +
    `C${at([cx + rx * k, top])} ${at([cx + rx, shoulder + (top - shoulder) * k])} ${at([cx + rx, shoulder])}` +
    `L${at([cx + rx, hemY])}`;
  const step = rx / 2;
  for (let index = 0; index < 4; index += 1) {
    const from = cx + rx - step * index;
    const depth = 5 + sway * 2.5 * (index % 2 === 0 ? 1 : -1);
    d += `Q${at([from - step / 2, hemY - depth])} ${at([from - step, hemY])}`;
  }
  return d + "Z";
}

/**
 * The paths of a chibi drawn in code. `breathe` is how much wider the body is at this frame;
 * `sway`, from -1 to 1, leans the parts that follow the body.
 */
export function chibiPaths(id: AvatarId, breathe: number, sway: number): ChibiPaths | null {
  const centre: Point = [64, 64];
  const b = breathe;
  if (id === "cat") {
    const body = drop(centre, 33 + b * 0.45, 30 - b * 0.25, 31 - b * 0.25);
    const [cx, cy] = centre;
    const baseY = body.baseY;
    return {
      id,
      body: body.d,
      crown: [{ d: catEars(centre, sway) }],
      insets: [{ d: catInnerEars(centre, sway) }],
      // The tail starts under the body, so that its root stays hidden.
      behind:
        `M${at([cx + 16, baseY + 6])}` +
        `Q${at([cx + 44 + sway * 3, baseY - 2])} ${at([cx + 40 + sway * 4, baseY + 15 + sway * 7])}`,
      lines: [-1, 1]
        .map((sign) => `M${at([cx + sign * 24, cy - 4])}L${at([cx + sign * 38, cy - 7])}M${at([cx + sign * 24, cy - 1])}L${at([cx + sign * 38, cy + 1])}`)
        .join(""),
      over: [
        ellipsePath(cx - 14 - 7.5, baseY - 3.5, 15, 7),
        ellipsePath(cx + 14 - 7.5, baseY - 3.5, 15, 7),
      ],
      baseY,
      centre,
    };
  }
  if (id === "bunny") {
    const bodyCentre: Point = [centre[0], centre[1] - 2];
    const ry = 27 - b * 0.25;
    const body = drop(bodyCentre, 30 + b * 0.4, ry, ry + 2);
    const [cx] = centre;
    const baseY = body.baseY;
    return {
      id,
      body: body.d,
      crown: bunnyEars(centre, sway, { x: -4.5, y: 0, width: 9, height: 30 }),
      insets: bunnyEars(centre, sway, { x: -2, y: 5, width: 4, height: 21 }),
      behind: null,
      lines: null,
      over: [ellipsePath(cx - 13 - 7, baseY - 3.5, 14, 7), ellipsePath(cx + 13 - 7, baseY - 3.5, 14, 7)],
      baseY,
      centre,
    };
  }
  if (id === "robot") {
    const body = robotCase(centre, b);
    const [cx, cy] = centre;
    const baseY = cy - 28;
    // The antenna leans with the sway; its ball is the crown the ring echoes.
    const ballX = cx + sway * 4;
    const ballY = body.y + body.height + 12;
    return {
      id,
      body: roundedRectPath(body.x, body.y, body.width, body.height, 15),
      crown: [{ d: ellipsePath(ballX - 4, ballY - 4, 8, 8) }],
      insets: [],
      behind:
        roundedRectPath(body.x - 7, cy - 10, 9, 20, 3.5) + roundedRectPath(body.x + body.width - 2, cy - 10, 9, 20, 3.5),
      lines: `M${at([cx, body.y + body.height - 2])}L${at([ballX, ballY])}`,
      over: [roundedRectPath(cx - 21, cy - 14, 42, 30, 8)],
      baseY,
      centre,
    };
  }
  if (id === "ghost") {
    return {
      id,
      body: ghostPath(centre, b, sway),
      crown: [],
      insets: [],
      behind: null,
      lines: null,
      over: [],
      baseY: centre[1] - 27.5,
      centre,
    };
  }
  const ry = 30 - b * 0.25;
  const body = drop(centre, 35 + b * 0.45, ry, ry + 3);
  return { id: "slime", body: body.d, crown: [], insets: [], behind: null, lines: null, over: [], baseY: body.baseY, centre };
}

/** The transform that stands a body in its pose: moved, then turned and scaled about the line it stands on. */
export function poseTransform(paths: ChibiPaths, pose: { dx: number; dy: number; sx: number; sy: number; rotate: number }): string {
  const [cx] = paths.centre;
  return (
    `translate(${n(cx + pose.dx)} ${n(paths.baseY + pose.dy)}) rotate(${n(pose.rotate)})` +
    ` scale(${n(Math.max(0.02, pose.sx))} ${n(pose.sy)}) translate(${n(-cx)} ${n(-paths.baseY)})`
  );
}

/** The token of the console that fills a Slime for a mood; the palette of the floating Slime. */
export function slimeToneToken(mood: SlimeMood, listening = false): string {
  if (mood === "error") return "signal-red";
  if (mood === "needs_approval") return "signal-yellow";
  if (mood === "thinking") return "signal-yellow-pale";
  if (mood === "working" || mood === "listening" || mood === "speaking" || listening) return "signal-yellow";
  return "signal-grey";
}

/** What a figure is painted with for a mood: the tones of the console, its ink and its ivory, all tokens. */
export function chibiPaint(mood: SlimeMood, listening = false): ChibiPaint {
  const tone = `var(--${slimeToneToken(mood, listening)})`;
  return {
    tone,
    shade: `color-mix(in srgb, ${tone} 86%, black)`,
    deep: `color-mix(in srgb, ${tone} 74%, black)`,
    ink: "var(--slime-ink)",
    ivory: "var(--slime-ivory)",
  };
}

/** A token that stands for another one, as `var(--yellow-text)`. */
const INDIRECT = /^var\(\s*(--[\w-]+)\s*\)$/;

const HEX = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;

/**
 * The luminance of the red, green and blue of a tone, on the values of sRGB: the light the shell
 * reads in a pixel (ThinnyChibiLuminance).
 */
export function luminance(red: number, green: number, blue: number): number {
  return (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
}

/** The luminance of the four signals on the dark theme, to the thousandth: what stands in where no page can be read. */
const DARK_SIGNAL_LIGHT: Readonly<Record<string, number>> = {
  "signal-red": 0.529,
  "signal-yellow": 0.716,
  "signal-yellow-pale": 0.825,
  "signal-grey": 0.498,
};

/**
 * The luminance of a token of the console as the page paints it, read from its sheet; the
 * luminance of the dark theme where no page can be read (a server, a test).
 */
export function signalLuminance(token: string): number {
  const root = globalThis.document?.documentElement;
  if (root) {
    const read = (name: string): string => globalThis.window?.getComputedStyle(root).getPropertyValue(name).trim() ?? "";
    let value = read(`--${token}`);
    const indirect = value.match(INDIRECT);
    if (indirect) value = read(indirect[1]!);
    const channels = value.match(HEX);
    if (channels) return luminance(parseInt(channels[1]!, 16), parseInt(channels[2]!, 16), parseInt(channels[3]!, 16));
  }
  return DARK_SIGNAL_LIGHT[token] ?? DARK_SIGNAL_LIGHT["signal-grey"]!;
}

const TINT_SAMPLES = 65;

/**
 * The three tables of alpha that recolour a sheet in the tones of the mood: the light of a pixel
 * weighs the ink, the tone and the ivory, as ThinnyChibiTintFor of the shell does. `mid` is the
 * luminance of the tone, where a pixel takes the tone itself; a tone without light goes from the
 * ink to the ivory in one straight step.
 */
export function tritoneTables(mid: number): { ink: string; tone: string; ivory: string } {
  const ink: string[] = [];
  const tone: string[] = [];
  const ivory: string[] = [];
  for (let sample = 0; sample < TINT_SAMPLES; sample += 1) {
    const light = sample / (TINT_SAMPLES - 1);
    if (mid < 0.02) {
      ink.push(n(1 - light));
      tone.push("0");
      ivory.push(n(light));
    } else if (light <= mid) {
      ink.push(n(1 - light / mid));
      tone.push(n(light / mid));
      ivory.push("0");
    } else {
      ink.push("0");
      tone.push(n(1 - (light - mid) / (1 - mid)));
      ivory.push(n((light - mid) / (1 - mid)));
    }
  }
  return { ink: ink.join(" "), tone: tone.join(" "), ivory: ivory.join(" ") };
}
