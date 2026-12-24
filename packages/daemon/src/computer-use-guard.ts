import type {
  ComputerUseActionRequest,
  ComputerUseHandoverKind,
  ComputerUseStopReason,
} from "@thinnytt/shared";

/** What the command `activity` of the helper reads about the owner. */
export interface ActivityProbe {
  pointer: { x: number; y: number };
  /** Seconds since the last event of that kind, null when the system says nothing. */
  sinceKeyDown: number | null;
  sinceLeftMouseDown: number | null;
  sinceRightMouseDown: number | null;
  sinceScrollWheel: number | null;
}

/** Columns of the screen miniature (D10). */
export const SCREEN_COLUMNS = 64;
/** Rows of the screen miniature, row 0 at the top. */
export const SCREEN_ROWS = 36;
/** A cell changed when its mean luminance moved by more than this (of 255). */
export const SCREEN_CELL_DELTA = 8;
/** How far, in points, the pointer must move for the owner to hold it. */
export const POINTER_TOLERANCE = 10;
/** How much older than a reference an event may look and still be one of the agent. */
export const INPUT_MARGIN_MS = 150;

export type InputKind = "key" | "leftClick" | "rightClick" | "scroll";
/** What the owner took: the same kind the step results and events carry. */
export type HandoverKind = ComputerUseHandoverKind;

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** The JSON of `activity`, or null when the pointer is missing or not two finite numbers. */
export function parseActivity(raw: Record<string, unknown>): ActivityProbe | null {
  const pointer = raw.pointer;
  if (!pointer || typeof pointer !== "object" || Array.isArray(pointer)) return null;
  const record = pointer as Record<string, unknown>;
  const x = finiteNumber(record.x);
  const y = finiteNumber(record.y);
  if (x === null || y === null) return null;
  return {
    pointer: { x, y },
    sinceKeyDown: finiteNumber(raw.sinceKeyDown),
    sinceLeftMouseDown: finiteNumber(raw.sinceLeftMouseDown),
    sinceRightMouseDown: finiteNumber(raw.sinceRightMouseDown),
    sinceScrollWheel: finiteNumber(raw.sinceScrollWheel),
  };
}

/** The bytes of `cells`, or null when the base64 is not columns * rows bytes. */
export function decodeScreenSignature(raw: Record<string, unknown>): Uint8Array | null {
  const cells = raw.cells;
  if (typeof cells !== "string") return null;
  const bytes = Buffer.from(cells, "base64");
  if (bytes.length !== SCREEN_COLUMNS * SCREEN_ROWS) return null;
  return new Uint8Array(bytes);
}

/** How many cells moved by more than SCREEN_CELL_DELTA. */
export function changedCells(before: Uint8Array, after: Uint8Array): number {
  const common = Math.min(before.length, after.length);
  let changed = 0;
  for (let i = 0; i < common; i++) {
    if (Math.abs(after[i] - before[i]) > SCREEN_CELL_DELTA) changed++;
  }
  return changed;
}

/**
 * Watches the readings of `activity` around the steps of a batch and says when the owner took an
 * input or the pointer back (D7). The readings are in seconds and grow large when nothing of that
 * kind ever happened: that means "long ago", never a handover.
 */
export class TakeoverWatch {
  private readonly readNow: () => number;
  private startedAt = 0;
  private started = false;
  private readonly lastInput: Record<InputKind, number> = {
    key: Number.NEGATIVE_INFINITY,
    leftClick: Number.NEGATIVE_INFINITY,
    rightClick: Number.NEGATIVE_INFINITY,
    scroll: Number.NEGATIVE_INFINITY,
  };
  private pointer: { x: number; y: number } | null = null;

  constructor(options?: { now?: () => number }) {
    this.readNow = options?.now ?? Date.now;
  }

  /** The first reading, taken before the first step. */
  public start(probe: ActivityProbe): void {
    this.startedAt = this.readNow();
    this.started = true;
    this.lastInput.key = Number.NEGATIVE_INFINITY;
    this.lastInput.leftClick = Number.NEGATIVE_INFINITY;
    this.lastInput.rightClick = Number.NEGATIVE_INFINITY;
    this.lastInput.scroll = Number.NEGATIVE_INFINITY;
    this.pointer = { x: probe.pointer.x, y: probe.pointer.y };
  }

  /** The agent made an input of that kind; `at` is when its action ended. */
  public agentInput(kind: InputKind, at: number): void {
    this.lastInput[kind] = at;
  }

  /** The agent put the pointer there. */
  public agentPointer(x: number, y: number): void {
    this.pointer = { x, y };
  }

  /** What the owner took since the last input of the agent, or null. */
  public check(probe: ActivityProbe): HandoverKind | null {
    if (!this.started) return null;
    const readingAt = this.readNow();
    const took = (seconds: number | null, agentAt: number): boolean => {
      if (seconds === null) return false;
      const at = readingAt - seconds * 1000;
      // Without an input of the agent of that kind yet, any event at or after the start of the
      // batch is the owner's. After one, the event must come the margin after its end, so the
      // last events of the agent itself and the lag of the reading do not count as a handover.
      const threshold = agentAt === Number.NEGATIVE_INFINITY ? this.startedAt : agentAt + INPUT_MARGIN_MS;
      return at >= threshold;
    };
    if (took(probe.sinceKeyDown, this.lastInput.key)) return "keyboard";
    if (took(probe.sinceLeftMouseDown, this.lastInput.leftClick)) return "mouse";
    if (took(probe.sinceRightMouseDown, this.lastInput.rightClick)) return "mouse";
    if (took(probe.sinceScrollWheel, this.lastInput.scroll)) return "mouse";
    if (this.pointer) {
      const dx = probe.pointer.x - this.pointer.x;
      const dy = probe.pointer.y - this.pointer.y;
      if (Math.hypot(dx, dy) > POINTER_TOLERANCE) return "pointer";
    }
    return null;
  }
}

/** The modifier keys that make a shortcut: it changes nothing on screen by itself (D10). */
const COMMAND_MODIFIERS = new Set(["cmd", "command", "meta", "super", "ctrl", "control", "alt", "option", "opt"]);

function keyWithCommandModifier(req: ComputerUseActionRequest): boolean {
  if (req.action !== "key" || typeof req.combo !== "string") return false;
  return req.combo
    .split("+")
    .map((token) => token.trim().toLowerCase())
    .some((token) => COMMAND_MODIFIERS.has(token));
}

function typedCharacters(req: ComputerUseActionRequest): number {
  return typeof req.text === "string" ? req.text.length : 0;
}

/** The kind of input an action is, or null when it makes none. */
export function inputKindOf(req: ComputerUseActionRequest): InputKind | null {
  switch (req.action) {
    case "click":
      return req.button === "right" ? "rightClick" : "leftClick";
    case "click_element":
      return "leftClick";
    case "key":
    case "type":
      return "key";
    case "scroll":
      return "scroll";
    default:
      return null;
  }
}

/** Whether the action should change the screen (D10). */
export function shouldLookAtScreen(req: ComputerUseActionRequest): boolean {
  switch (req.action) {
    case "click":
    case "click_element":
    case "scroll":
    case "open_app":
    case "open_url":
      return true;
    case "key":
      return !keyWithCommandModifier(req);
    case "type":
      return typedCharacters(req) >= 3;
    default:
      return false;
  }
}

/** Whether a run of several steps stops when the action changed nothing (D10). */
export function stopsWhenNothingChanged(req: ComputerUseActionRequest): boolean {
  switch (req.action) {
    case "click":
    case "click_element":
      return true;
    case "key":
      return !keyWithCommandModifier(req);
    case "type":
      return typedCharacters(req) >= 3;
    default:
      return false;
  }
}

/** The unaccented French line the Slime shows for a run that stopped, or null when it did not. */
export function stoppedSubtitle(
  stopped: ComputerUseStopReason | null | undefined,
  handover: ComputerUseHandoverKind | null | undefined,
): string | null {
  if (!stopped) return null;
  if (stopped === "cancelled") return "Arrete : sur ta demande";
  if (stopped === "no_change") return "Arrete : rien n a change a l ecran";
  if (handover === "keyboard") return "Arrete : tu as repris la main (clavier)";
  if (handover === "mouse") return "Arrete : tu as repris la main (souris)";
  return "Arrete : tu as repris la main (pointeur)";
}
