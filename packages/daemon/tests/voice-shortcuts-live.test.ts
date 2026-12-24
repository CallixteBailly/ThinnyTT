import { describe, expect, test } from "bun:test";
import { matchLocalCommand } from "@thinnytt/shared";
import { LiveShortcutTracker } from "../src/voice-shortcuts-live";

// The order of the existing table decides which kind a phrase is: the test reads it from the matcher.
const kindOf = (text: string) => matchLocalCommand(text)?.kind;

describe("LiveShortcutTracker", () => {
  test("a bare phrase waits one grace of 250 ms, then runs at the tick", () => {
    const tracker = new LiveShortcutTracker();
    expect(tracker.onPartial("recharge", 1000)).toEqual({ run: undefined, dueAt: 1250 });
    expect(tracker.onTick(1249)).toEqual({});
    const fired = tracker.onTick(1250);
    expect(fired.run?.kind).toBe(kindOf("recharge"));
    // The wait is cleared: nothing runs twice.
    expect(tracker.onTick(1300)).toEqual({});
  });

  test("a phrase that begins a longer phrase waits the long grace of 600 ms", () => {
    const tracker = new LiveShortcutTracker();
    expect(tracker.onPartial("descends", 1000)).toEqual({ run: undefined, dueAt: 1600 });
  });

  test("a partial that matches nothing cancels the wait", () => {
    const tracker = new LiveShortcutTracker();
    expect(tracker.onPartial("recharge", 1000)).toEqual({ run: undefined, dueAt: 1250 });
    expect(tracker.onPartial("recharge la page de", 1100)).toEqual({});
    expect(tracker.onTick(1300)).toEqual({});
  });

  test("a more precise phrase restarts the grace with it and runs that one", () => {
    const tracker = new LiveShortcutTracker();
    expect(tracker.onPartial("descends", 1000)).toEqual({ run: undefined, dueAt: 1600 });
    expect(tracker.onPartial("descends un peu", 1300)).toEqual({ run: undefined, dueAt: 1550 });
    const fired = tracker.onTick(1550);
    expect(fired.run).toEqual({ kind: "scroll_down", amount: "little" });
  });

  test("the same match again keeps the first grace", () => {
    const tracker = new LiveShortcutTracker();
    expect(tracker.onPartial("recharge", 1000)).toEqual({ run: undefined, dueAt: 1250 });
    expect(tracker.onPartial("recharge", 1100)).toEqual({ run: undefined, dueAt: 1250 });
  });

  test("only one run by request", () => {
    const tracker = new LiveShortcutTracker();
    expect(tracker.onPartial("recharge", 1000)).toEqual({ run: undefined, dueAt: 1250 });
    expect(tracker.onTick(1250).run?.kind).toBe(kindOf("recharge"));
    expect(tracker.onPartial("recharge", 1300)).toEqual({});
    expect(tracker.onTick(1600)).toEqual({});
  });

  test("the first run wins at the commit", () => {
    const tracker = new LiveShortcutTracker();
    expect(tracker.onPartial("descends", 1000)).toEqual({ run: undefined, dueAt: 1600 });
    expect(tracker.onTick(1600).run?.kind).toBe("scroll_down");
    expect(tracker.onFinal("descends un peu", 2000)).toEqual({ run: undefined, remainder: "" });
  });

  test("what follows the phrase already run is an order of its own", () => {
    const tracker = new LiveShortcutTracker();
    expect(tracker.onPartial("descends", 1000)).toEqual({ run: undefined, dueAt: 1600 });
    expect(tracker.onTick(1600).run?.kind).toBe("scroll_down");
    expect(tracker.onFinal("descends quel temps fera-t-il demain", 2000)).toEqual({
      run: undefined,
      remainder: "quel temps fera t il demain",
    });
  });

  test("without a live run, the final is matched at once", () => {
    const tracker = new LiveShortcutTracker();
    expect(tracker.onFinal("descends un peu", 2000)).toEqual({
      run: { kind: "scroll_down", amount: "little" },
      remainder: "",
    });
  });

  test("a final that is not a shortcut keeps the whole normalized order", () => {
    const tracker = new LiveShortcutTracker();
    expect(tracker.onFinal("quel temps fera-t-il demain", 2000)).toEqual({
      run: undefined,
      remainder: "quel temps fera t il demain",
    });
  });

  test("a final that is a whole phrase beginning with one already run gives no run and an empty remainder, even when the two build different matches", () => {
    const tracker = new LiveShortcutTracker();
    expect(tracker.onPartial("descends", 1000)).toEqual({ run: undefined, dueAt: 1600 });
    expect(tracker.onTick(1600).run).toEqual({ kind: "scroll_down", amount: "default" });
    // "descends beaucoup" builds another match (amount lot): dropped all the same.
    const final = tracker.onFinal("descends beaucoup", 2000);
    expect(final.run).toBeUndefined();
    expect(final.remainder).toBe("");
  });

  test("a final that begins with a phrase already run and goes on with words that are no phrase of the table keeps its tail", () => {
    const tracker = new LiveShortcutTracker();
    expect(tracker.onPartial("descends", 1000)).toEqual({ run: undefined, dueAt: 1600 });
    expect(tracker.onTick(1600).run?.kind).toBe("scroll_down");
    // The whole final is no phrase of the table: the ran phrase comes off, the tail stays.
    expect(tracker.onFinal("descends et monte", 2000)).toEqual({ run: undefined, remainder: "et monte" });
  });

  test("reset() drops the wait and the phrases run, for the next request", () => {
    const tracker = new LiveShortcutTracker();
    expect(tracker.onPartial("recharge", 1000)).toEqual({ run: undefined, dueAt: 1250 });
    tracker.reset();
    expect(tracker.onTick(1250)).toEqual({});
    // A fresh request: the same phrase may run again.
    expect(tracker.onPartial("recharge", 2000)).toEqual({ run: undefined, dueAt: 2250 });
    expect(tracker.onTick(2250).run?.kind).toBe(kindOf("recharge"));
    // The commit of the phrase that just ran is dropped: the first run wins, nothing leaks.
    expect(tracker.onFinal("recharge", 3000)).toEqual({ run: undefined, remainder: "" });
  });
});
