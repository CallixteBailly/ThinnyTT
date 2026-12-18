/**
 * Whether the Mac is awake for good. A laptop closed on its battery sleeps and only wakes for
 * some seconds every few minutes; the daemon runs in those short wakes, a timer fires there, and
 * a scheduled task that starts then loses its network at once and its agent at the next sleep.
 * So the daemon keeps a heartbeat: a gap between two beats means the machine slept, and a
 * scheduled run starts only once the machine has stayed awake for a while, with its lid open or
 * on its charger. The sleeps seen since the start are kept, to tell a turn cut by sleep from a
 * turn that failed while the machine was awake.
 */
import { settleWithin } from "./adapters/types";

/** A gap between two beats longer than this: the machine slept in between. */
export const AWAKE_GAP_MS = 45_000;
/** The machine must have stayed awake this long, without a break, before a scheduled run starts. */
export const AWAKE_STEADY_MS = 120_000;
/** How often the heartbeat beats. */
export const AWAKE_BEAT_MS = 15_000;
/** How long an answer of the hardware stands: two questions in a row do not ask it twice. */
export const POWER_ANSWER_TTL_MS = 10_000;
/** How long a question to the hardware may take. */
const POWER_QUESTION_MS = 3_000;

/** What the hardware says of the machine. */
export interface PowerState {
  lidClosed: boolean;
  onBattery: boolean;
}

/** Asks the machine. Null when it cannot be asked: another system, or a question that failed. */
export type PowerProbe = () => Promise<PowerState | null>;

/** Why a scheduled run does not start now. */
export type AwakeBlock = "starting" | "unsteady" | "closed-on-battery";

export interface AwakeReading {
  ok: boolean;
  /** Null when the run may start. */
  reason: AwakeBlock | null;
}

/** A time during which the machine slept, as the heartbeat saw it. */
export interface SleepStretch {
  fellAsleepAt: number;
  wokeAt: number;
}

/** The words of a reason, as the runs of the schedules say them after "the Mac was". */
export const AWAKE_BLOCK_TEXT: Record<AwakeBlock, string> = {
  starting: "not yet awake for long",
  unsteady: "waking up for a moment at a time",
  "closed-on-battery": "closed on its battery",
};

export class AwakeWatch {
  private lastBeat: number | null = null;
  private awakeSince: number | null = null;
  private readonly sleeps: SleepStretch[] = [];
  private asking: Promise<PowerState | null> | null = null;
  private askedAt: number | null = null;
  private answer: PowerState | null = null;

  constructor(
    private readonly probe: PowerProbe,
    private readonly keep = 60,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** One beat of the heartbeat. A beat that comes late, after a sleep, opens a new stretch of wake. */
  beat(at: number = this.now()): void {
    if (this.lastBeat !== null && at - this.lastBeat > AWAKE_GAP_MS) {
      this.sleeps.push({ fellAsleepAt: this.lastBeat, wokeAt: at });
      if (this.sleeps.length > this.keep) this.sleeps.shift();
      this.awakeSince = at;
    } else if (this.awakeSince === null) {
      this.awakeSince = at;
    }
    this.lastBeat = at;
  }

  /** When the machine has been awake without a break since the daemon started; null before the first beat. */
  awakeFrom(): number | null {
    return this.awakeSince;
  }

  /** The sleeps the heartbeat has seen so far. */
  seenSleeps(): readonly SleepStretch[] {
    return this.sleeps;
  }

  /** Whether the machine slept between two instants: a turn that ran then was cut by it. */
  sleptBetween(from: number, to: number): SleepStretch | null {
    for (const sleep of this.sleeps) {
      if (sleep.wokeAt > from && sleep.fellAsleepAt < to) return sleep;
    }
    return null;
  }

  /** Whether a scheduled run may start now, and why not. */
  async mayStart(at: number = this.now()): Promise<AwakeReading> {
    if (this.awakeSince === null) return { ok: false, reason: "starting" };
    if (at - this.awakeSince < AWAKE_STEADY_MS) return { ok: false, reason: "unsteady" };
    const power = await this.ask(at);
    // Closed on its battery, a Mac sleeps again as soon as it is left: whatever wakes it is a short one.
    if (power !== null && power.lidClosed && power.onBattery) return { ok: false, reason: "closed-on-battery" };
    return { ok: true, reason: null };
  }

  /** The last answer of the hardware, asked again when it is old. */
  private async ask(at: number): Promise<PowerState | null> {
    if (this.askedAt !== null && at - this.askedAt < POWER_ANSWER_TTL_MS) return this.answer;
    if (this.asking) return this.asking;
    this.asking = this.probe()
      .catch(() => null)
      .then((answer) => {
        this.answer = answer;
        this.askedAt = at;
        this.asking = null;
        return answer;
      });
    return this.asking;
  }
}

/** What a program wrote before its time ran out; null when it failed, or said nothing in time. */
async function settled(proc: {
  stdout: ReadableStream;
  exited: Promise<number>;
  kill(signal?: number | NodeJS.Signals): void;
}): Promise<string | null> {
  try {
    const answer = await settleWithin(
      proc,
      Promise.all([new Response(proc.stdout).text(), proc.exited]),
      POWER_QUESTION_MS,
    );
    if (!answer) return null;
    const [text, code] = answer;
    return code === 0 ? text : null;
  } catch {
    return null;
  }
}

/** Whether the lid of a Mac is closed. Null on another system. */
async function readLid(): Promise<string | null> {
  try {
    return await settled(
      Bun.spawn(["/usr/sbin/ioreg", "-r", "-k", "AppleClamshellState", "-d", "4"], { stdout: "pipe", stderr: "ignore" }),
    );
  } catch {
    return null;
  }
}

/** Whether a Mac draws from its battery. Null on another system. */
async function readBattery(): Promise<string | null> {
  try {
    return await settled(Bun.spawn(["/usr/bin/pmset", "-g", "batt"], { stdout: "pipe", stderr: "ignore" }));
  } catch {
    return null;
  }
}

/**
 * Asks a Mac whether its lid is closed and whether it runs on its battery. Null on another system:
 * nothing then holds a scheduled run but the steadiness of the wake.
 */
export const readMacPower: PowerProbe = async () => {
  const [lid, battery] = await Promise.all([readLid(), readBattery()]);
  if (lid === null && battery === null) return null;
  return {
    lidClosed: lid !== null && lid.includes('"AppleClamshellState" = Yes'),
    onBattery: battery !== null && battery.includes("Battery Power"),
  };
};
