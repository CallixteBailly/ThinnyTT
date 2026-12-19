import { describe, expect, test } from "bun:test";
import {
  AWAKE_BEAT_MS,
  AWAKE_GAP_MS,
  AWAKE_STEADY_MS,
  AwakeWatch,
  readMacPower,
  type PowerState,
} from "../src/machine-awake";

const T0 = Date.parse("2026-12-17T19:50:00.000Z");

/** A hardware that answers what it is told, and counts its questions. */
function hardware(answer: PowerState | null): { probe: () => Promise<PowerState | null>; asked: () => number } {
  let questions = 0;
  return {
    probe: async () => {
      questions += 1;
      return answer;
    },
    asked: () => questions,
  };
}

/** Beats every quarter of a minute from `from` to `to`, as a Mac that stays awake gets them. */
function beatAcross(watch: AwakeWatch, from: number, to: number): void {
  for (let at = from; at <= to; at += AWAKE_BEAT_MS) watch.beat(at);
}

const OPEN_ON_CHARGER: PowerState = { lidClosed: false, onBattery: false };
const CLOSED_ON_BATTERY: PowerState = { lidClosed: true, onBattery: true };

describe("Awake watch", () => {
  test("beats that come in turn leave one stretch of wake, from the first beat", () => {
    const power = hardware(OPEN_ON_CHARGER);
    const watch = new AwakeWatch(power.probe, 60, () => T0);
    expect(watch.awakeFrom()).toBeNull();
    beatAcross(watch, T0, T0 + 10 * AWAKE_BEAT_MS);
    expect(watch.awakeFrom()).toBe(T0);
    expect(watch.seenSleeps()).toEqual([]);
  });

  test("a beat that comes late means the machine slept: the wake starts again, and the sleep is kept", () => {
    const power = hardware(OPEN_ON_CHARGER);
    const watch = new AwakeWatch(power.probe, 60, () => T0);
    beatAcross(watch, T0, T0 + 3 * AWAKE_BEAT_MS);
    const last = T0 + 3 * AWAKE_BEAT_MS;
    const back = last + 19 * 60_000 + 30_000;
    watch.beat(back);
    expect(watch.seenSleeps()).toEqual([{ fellAsleepAt: last, wokeAt: back }]);
    expect(watch.awakeFrom()).toBe(back);
  });

  test("a beat a little late is a loaded machine, not a sleep", () => {
    const power = hardware(OPEN_ON_CHARGER);
    const watch = new AwakeWatch(power.probe, 60, () => T0);
    watch.beat(T0);
    watch.beat(T0 + AWAKE_GAP_MS);
    expect(watch.seenSleeps()).toEqual([]);
    expect(watch.awakeFrom()).toBe(T0);
  });

  test("the sleeps are kept in a bounded list: the oldest goes", () => {
    const power = hardware(OPEN_ON_CHARGER);
    const watch = new AwakeWatch(power.probe, 2, () => T0);
    for (let index = 0; index < 4; index += 1) {
      watch.beat(T0 + index * 10 * 60_000);
    }
    expect(watch.seenSleeps().length).toBe(2);
  });

  test("before its first beat nothing may start", async () => {
    const power = hardware(OPEN_ON_CHARGER);
    const watch = new AwakeWatch(power.probe, 60, () => T0);
    expect(await watch.mayStart(T0)).toEqual({ ok: false, reason: "starting" });
    expect(power.asked()).toBe(0);
  });

  test("right after a wake nothing may start: the machine must stay awake two minutes", async () => {
    const power = hardware(OPEN_ON_CHARGER);
    const watch = new AwakeWatch(power.probe, 60, () => T0);
    watch.beat(T0);
    expect(await watch.mayStart(T0 + AWAKE_STEADY_MS - 1)).toEqual({ ok: false, reason: "unsteady" });
    expect(await watch.mayStart(T0 + AWAKE_STEADY_MS)).toEqual({ ok: true, reason: null });
    expect(power.asked()).toBe(1);
  });

  test("a Mac closed on its battery holds every run, however long it has been awake", async () => {
    const power = hardware(CLOSED_ON_BATTERY);
    const watch = new AwakeWatch(power.probe, 60, () => T0);
    watch.beat(T0);
    expect(await watch.mayStart(T0 + 30 * 60_000)).toEqual({ ok: false, reason: "closed-on-battery" });
  });

  test("a Mac open on its battery, or closed on its charger, may run", async () => {
    for (const answer of [
      { lidClosed: false, onBattery: true },
      { lidClosed: true, onBattery: false },
      OPEN_ON_CHARGER,
    ]) {
      const power = hardware(answer);
      const watch = new AwakeWatch(power.probe, 60, () => T0);
      watch.beat(T0);
      expect(await watch.mayStart(T0 + AWAKE_STEADY_MS)).toEqual({ ok: true, reason: null });
    }
  });

  test("a machine that cannot be asked holds nothing but the steadiness", async () => {
    const power = hardware(null);
    const watch = new AwakeWatch(power.probe, 60, () => T0);
    watch.beat(T0);
    expect(await watch.mayStart(T0 + AWAKE_STEADY_MS)).toEqual({ ok: true, reason: null });
  });

  test("a run held by a short wake is held again at the next one", async () => {
    const power = hardware(CLOSED_ON_BATTERY);
    const watch = new AwakeWatch(power.probe, 60, () => T0);
    // A wake of 45 s, the sleep that follows, then the next wake: none of them lasts.
    watch.beat(T0);
    watch.beat(T0 + 45_000);
    watch.beat(T0 + 45_000 + 73_000);
    watch.beat(T0 + 45_000 + 73_000 + 45_000);
    expect(watch.seenSleeps().length).toBe(1);
    expect(await watch.mayStart(T0 + 45_000 + 73_000 + 45_000 + 10_000)).toEqual({ ok: false, reason: "unsteady" });
  });

  test("the hardware is asked once for questions that follow, and again later", async () => {
    const power = hardware(OPEN_ON_CHARGER);
    const watch = new AwakeWatch(power.probe, 60, () => T0);
    watch.beat(T0);
    await watch.mayStart(T0 + AWAKE_STEADY_MS);
    await watch.mayStart(T0 + AWAKE_STEADY_MS + 1_000);
    expect(power.asked()).toBe(1);
    await watch.mayStart(T0 + AWAKE_STEADY_MS + 30_000);
    expect(power.asked()).toBe(2);
  });

  test("a turn is cut by the sleep it ran across, not by one before or after it", () => {
    const power = hardware(OPEN_ON_CHARGER);
    const watch = new AwakeWatch(power.probe, 60, () => T0);
    watch.beat(T0);
    const sleepAt = T0 + 60_000;
    watch.beat(sleepAt + 10 * 60_000);
    const sleep = { fellAsleepAt: T0, wokeAt: sleepAt + 10 * 60_000 };
    // Started before the sleep, ended after it.
    expect(watch.sleptBetween(T0 - 60_000, sleepAt + 11 * 60_000)).toEqual(sleep);
    // Ended before the machine fell asleep.
    expect(watch.sleptBetween(T0 - 10 * 60_000, T0 - 1)).toBeNull();
    // Started after the machine woke.
    expect(watch.sleptBetween(sleepAt + 10 * 60_000 + 1, sleepAt + 20 * 60_000)).toBeNull();
  });

  test("the real question to a Mac answers two booleans", async () => {
    if (process.platform !== "darwin") return;
    const answer = await readMacPower();
    expect(answer === null || (typeof answer.lidClosed === "boolean" && typeof answer.onBattery === "boolean")).toBe(
      true,
    );
  });
});
